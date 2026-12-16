/**
 * Studio controller. Owns the document, the undo history and the storage adapters; exposes the trusted command
 * ids that uml-studio.page.json refers to and pushes small state slices to the tool renderer.
 *
 * What the Studio shows is data, not code:
 *   uml-studio.page.json        every control on the page
 *   diagram-rules.json          the palette (what a diagram type may contain) and what may connect to what
 *   element-defaults.json       what a new item looks like
 *   uml-element-forms.json      the property form of each kind (rendered by DynamicPageRenderer, mode: form)
 *   code-languages.json         the programming languages of the Code tab (uml/code/* does the converting)
 *   code-sync.page.json         the "write back to folder" preview dialog
 *   shape-library.page.json     the shape library dialog
 *   import-report.page.json     what an import of PlantUML / Mermaid files did
 *   stencils/basic.stencil.json the shapes the shape library starts with
 * The document itself goes to the canvas component directly (not through state bindings) — see PLAN.md §2.2.
 */
import { Notification } from '../../../lib/ui_components/common/index.js';
import { ModalPanel } from '../../../lib/ui_components/layout/Panel/ModalPanel.js';
import { DynamicPageRenderer } from '../../../lib/page-generator/index.js';
import {
    parseDocument, serializeDocument, getDiagram, createEmptyDocument, createIndex, touchModified, cloneJson, FORMAT, upgradeDocument,
} from '../uml/model/document.js';
import { validateDocument } from '../uml/model/validate.js';
import {
    paletteFor, updateItem, updateView, updateDiagram, addDiagram, removeDiagram, usedIds, orphanIds, EditError,
    familyOfDiagram, familyOfKind, diagramCatalog, foreignItems, convertDiagram,
    addLayer, removeLayer, updateLayer, moveLayer, layerItems, layerOf, isLayerBlocked,
} from '../uml/model/edit.js';
import { findText, replaceText, snippet } from '../uml/model/find.js';
import { validateShape, validateStencil, createStencil, mergeShapes, shapeIdFor, isStencilFormat } from '../uml/model/stencil.js';
import { captureShape } from '../uml/render/capture.js';
import { importDiagramText } from '../uml/import/index.js';
import { autoLayout, canAutoLayout } from '../uml/layout/auto-layout.js';
import { History } from './history.js';
import { LocalStorageAdapter, ApiStorageAdapter, StorageConflictError } from './storage.js';
import { fieldNamesFor, buildFormDefinition, readValues, buildPatches, applyDocumentPatch } from './form-codec.js';
import {
    normalizeExportOptions, imageOptions, downloadBlob, documentBlob, documentFileName, diagramFileName, copyImage, buildZip, printDiagram,
    canSaveToFile, pickSaveFile, writeDocumentTo, safeFileName,
} from './exporters.js';
import { createLanguage, languageIds } from '../uml/code/types.js';
import { specsFromModel, specsFromCode } from '../uml/code/spec.js';
import { emitFiles } from '../uml/code/emit.js';
import { parseFiles } from '../uml/code/parse.js';
import { importCode, arrangeImported } from '../uml/code/to-uml.js';
import { planSync } from '../uml/code/sync.js';
import { unifiedDiff, diffStat } from '../uml/code/diff.js';
import { tablesFromModel, emitSql, createDialect, dialectIds, parseSql, importSql, isSqlPath } from '../uml/sql/index.js';
import { normalizeCodeOptions, dominantLanguage, previewText } from './code-options.js';
import { readSourceFiles, canPickDirectory, pickDirectory, readDirectory, writeDirectory, sourceZip } from './code-io.js';
import { t, kindLabel, localize, storeLanguage, Locale } from './locale.js';

const SAMPLES = [
    'class-diagram', 'class-advanced', 'usecase-diagram', 'sequence-diagram', 'activity-diagram', 'state-machine', 'package-diagram',
    'object-diagram', 'component-diagram', 'deployment-diagram', 'composite-structure', 'communication-diagram', 'interaction-overview',
    'timing-diagram', 'activity-advanced', 'sequence-advanced', 'timing-advanced', 'class-connectors', 'deployment-shapes', 'er-diagram', 'er-chen', 'hierarchy', 'org-chart', 'logic-circuit', 'gantt',
    'flowchart', 'block-diagram', 'mindmap', 'timeline', 'kanban', 'network',
];
const LANGUAGES = [{ value: 'zh-TW', label: '繁體中文' }, { value: 'en', label: 'English' }];
const AUTOSAVE_DELAY_MS = 400;
const TOOL_SELECT = 'select';
const EXPORT_KEY = 'uml4agent.export';
const CODE_KEY = 'uml4agent.code';
const CLIPBOARD_KEY = 'uml4agent.clipboard';
const SHAPES_KEY = 'uml4agent.shapes';
// the Arrange menu: what it offers, in order (the labels are umlStudio.arrange.<value>)
const ARRANGE_ACTIONS = [
    'left', 'center', 'right', 'top', 'middle', 'bottom', 'horizontal', 'vertical',
    'front', 'forward', 'backward', 'back', 'group', 'ungroup', 'reverse', 'reset'
];
const ORDER_ACTIONS = new Set(['front', 'forward', 'backward', 'back']);
const FIND_LIMIT = 200;          // rows of the result list; the summary counts every match

/**
 * Studio notifications. The library default (top right, errors never time out) would cover the side panel's tabs
 * until dismissed, so they go to the bottom centre of the window, stay short and brief: a toast lies over the
 * drawing area, where it must not grow tall or linger. The full text of validation problems is in the Issues tab.
 */
const TOAST = { position: 'bottom-center' };
const brief = (message) => { const text = String(message ?? ''); return text.length > 220 ? `${text.slice(0, 217)}…` : text; };
const notify = {
    success: (message) => Notification.success(brief(message), { ...TOAST, duration: 2500 }),
    info: (message) => Notification.info(brief(message), { ...TOAST, duration: 3500 }),
    warning: (message) => Notification.warning(brief(message), { ...TOAST, duration: 6000 }),
    error: (message) => Notification.error(brief(message), { ...TOAST, duration: 8000 }),
};

function toolId(tool) {
    if (!tool || tool.type === 'select') return TOOL_SELECT;
    if (tool.type === 'connect') return `relation:${tool.kind}`;
    if (tool.type === 'message') return `message:${tool.messageKind}`;
    if (tool.kind === 'shape') return `shape:${tool.props?.shape ?? ''}`;
    return tool.kind;
}

export function createStudioController({
    notation, rules, schema, defaults, forms, languages = null, dialects = null, syncPage = null, libraryPage = null, importPage = null, stencil = null,
    baseUrl, storage = null,
}) {
    const root = document.documentElement;
    const local = new LocalStorageAdapter(storage);
    const api = new ApiStorageAdapter();
    const history = new History({ limit: 100 });

    let renderer = null;
    let canvas = null;
    let doc = null;
    let record = null;            // { kind, id, name, version } of the stored copy, when there is one
    let dirty = false;
    let selection = [];
    let apiOnline = false;
    let activeTab = 'props';
    let form = null;              // { key, page, names, sources }
    let formToken = 0;
    let autosaveTimer = null;
    let pendingStored = null;
    let editPushed = false;       // whether the edit in progress added an undo snapshot
    let editWasDirty = false;
    let editErrors = 0;           // validation errors the document had before the edit in progress
    let fileHandle = null;        // the file this document is saved to (File System Access API), once the user picked one
    let exportOptions = normalizeExportOptions((() => {
        try { return JSON.parse(storage?.getItem(EXPORT_KEY) || 'null'); } catch { return null; }
    })());
    const codeLanguageIds = languageIds(languages);
    const sqlDialectIds = dialectIds(dialects);
    let codeOptions = normalizeCodeOptions((() => {
        try { return JSON.parse(storage?.getItem(CODE_KEY) || 'null'); } catch { return null; }
    })(), codeLanguageIds, sqlDialectIds);
    let codeListMode = 'code';    // what the language list of the Code tab holds: programming languages, or SQL dialects
    let syncDialog = null;        // the open "write back" preview: { modal, pending, apply }
    // the shape library: what the palette offers under "custom shapes". Kept per browser; starts as the built-in stencil.
    const builtInShapes = (stencil?.shapes || []).filter((shape) => validateShape(shape, { schema }).length === 0);
    let shapeLibrary = (() => {
        try {
            const stored = JSON.parse(storage?.getItem(SHAPES_KEY) || 'null');
            if (Array.isArray(stored)) return stored.filter((shape) => validateShape(shape, { schema }).length === 0);
        } catch { /* unreadable: start from the built-in shapes */ }
        return builtInShapes.map(cloneJson);
    })();
    let libraryDialog = null;     // the open shape library: { modal, tool, commands, active() }
    let importDialog = null;      // the open import report: { modal, tool, commands, report }
    const activeLayers = new Map();   // diagram id → the layer new items go on
    let findMatches = [];         // what the Find tab lists

    const state = {
        uml: {
            docTitle: '',
            samples: SAMPLES.map((name) => ({ value: name, label: t(`sample.${name}`) })),
            diagrams: [],
            activeDiagram: null,
            // family by family (UML first), then by what a diagram is for; a type of a family is listed in both, with its mark
            diagramTypes: diagramCatalog(rules).flatMap((group) => group.types.map(({ type, family }) => ({
                value: `${group.id}/${type}`,
                label: group.kind === 'family'
                    ? `${t(`family.${group.id}`)} › ${t(`diagramType.${type}`)}`
                    : `${t(`category.${group.id}`)} › ${t(`diagramType.${type}`)}${family ? ` · ${rules.families[family].mark}` : ''}`,
            }))),
            languages: LANGUAGES,
            language: Locale.getLang(),
            showGrid: true,
            snap: true,
            showFrame: true,
            dark: root.getAttribute('data-theme') === 'dark',
            status: '',
            cannotUndo: true,
            cannotRedo: true,
            cannotDelete: true,
            cannotCopy: true,
            cannotPaste: true,
            arrangeActions: ARRANGE_ACTIONS.map((value) => ({ value, label: t(`arrange.${value}`) })),
            cannotLayout: true,
            stickyTool: false,
            paletteElements: [],
            paletteRelations: [],
            paletteShapes: [],
            layers: [],
            activeLayer: null,
            layerName: '',
            layerVisible: true,
            layerLocked: false,
            noLayer: true,
            layersHint: '',
            findResults: [],
            findActive: null,
            findSummary: t('find.empty'),
            findCase: false,
            findWord: false,
            findHere: false,
            cannotReplace: true,
            cannotReplaceAll: true,
            activeTool: TOOL_SELECT,
            propsTitle: '',
            propsHint: '',
            outline: [],
            outlineActive: null,
            jsonText: '',
            codeLanguages: codeLanguageIds.map((id) => ({ value: id, label: languages.languages[id].label })),
            codeLanguage: codeOptions.language,
            codeHint: '',
            codeText: '',
            issuesSummary: '',
            issues: [],
            storages: [{ value: 'local', label: t('docs.local') }, { value: 'api', label: t('docs.apiOffline') }],
            storage: 'local',
            docs: [],
            activeDoc: null,
        },
    };

    // The tool renderer works on its own copy of the state, so every write goes to both: `state` stays the
    // controller's view of what the page shows (getState), the renderer applies the bindings.
    const setState = (path, value) => {
        const keys = path.split('.');
        let cursor = state;
        for (const k of keys.slice(0, -1)) cursor = cursor[k];
        cursor[keys[keys.length - 1]] = value;
        if (renderer) renderer.setState(path, value);
    };
    const getState = (key) => state.uml[key];
    const adapter = () => (getState('storage') === 'api' && apiOnline ? api : local);
    const currentDiagram = () => getDiagram(doc, canvas?.getDiagramId());

    /* ───────────────────────── document lifecycle ───────────────────────── */

    function validate(candidate = doc) {
        return validateDocument(candidate, { schema, rules });
    }

    /** Replace the working document (open / new / import). Resets undo and selection. */
    function openDocument(nextDoc, { stored = null, markDirty = false, quiet = false } = {}) {
        upgradeDocument(nextDoc);          // a document of the product's former name
        const { valid, issues } = validate(nextDoc);
        if (!valid && !quiet) {
            const errors = issues.filter((i) => i.severity === 'error');
            notify.error(t('msg.invalidDoc', { count: errors.length, message: errors[0].message }));
        }
        doc = nextDoc;
        record = stored;
        fileHandle = null;
        dirty = markDirty;
        selection = [];
        history.clear();
        canvas.setDocument(doc);
        canvas.setSelection([], { silent: true });
        canvas.setTool({ type: 'select' }, { silent: true });
        setState('uml.activeTool', TOOL_SELECT);
        refreshAll();
    }

    /** Swap in another version of the same document (undo / redo / applied JSON); pan and zoom stay. */
    function replaceDocument(nextDoc) {
        doc = nextDoc;
        canvas.setDocument(doc, { keepView: true });
        selection = canvas.getSelection();
        setDirty(true);
        refreshAll();
    }

    function setDirty(value) {
        dirty = value;
        if (value) scheduleAutosave();
        refreshTitle();
    }

    function scheduleAutosave() {
        if (autosaveTimer) clearTimeout(autosaveTimer);
        autosaveTimer = setTimeout(flushAutosave, AUTOSAVE_DELAY_MS);
    }

    function flushAutosave() {
        if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
        if (doc) local.writeAutosave({ content: doc, record, dirty, diagramId: canvas?.getDiagramId() ?? null });
    }

    /** Called by the canvas after an edit (and by the commands below after theirs). */
    function afterEdit() {
        touchModified(doc);
        selection = canvas.getSelection();
        setDirty(true);
        refreshAll();
    }

    const errorsOf = (candidate = doc) => validate(candidate).issues.filter((i) => i.severity === 'error');

    /** Take the undo snapshot for an edit that is about to start. */
    function beginEdit() {
        editWasDirty = dirty;
        editErrors = errorsOf().length;
        editPushed = history.snapshot(doc);
    }

    /**
     * The rule every edit obeys, wherever it comes from (canvas, form, JSON, toolbar): the document is never left
     * with more validation errors than it had. An edit that would do so is rolled back and explained.
     */
    function acceptEdit() {
        const errors = errorsOf();
        if (errors.length <= editErrors) return true;
        rollbackEdit();
        notify.error(t('msg.invalidDoc', { count: errors.length, message: `${errors[0].path || ''} ${errors[0].message}`.trim() }));
        return false;
    }

    /**
     * Abandon the edit in progress: the document goes back to the snapshot taken by beginEdit().
     * (When that snapshot was already on top of the stack it was not pushed again, and it still is the right state.)
     */
    function rollbackEdit() {
        const previous = editPushed ? history.discard() : history.peek();
        editPushed = false;
        if (!previous) return;
        replaceDocument(previous);
        setDirty(editWasDirty);
    }

    /** Run an edit made outside the canvas (forms, diagrams, toolbar) under the same rule as canvas edits. */
    function edit(fn) {
        beginEdit();
        let changed = false;
        try {
            changed = fn() !== false;
        } catch (error) {
            rollbackEdit();
            if (error instanceof EditError) { reject(error); return false; }
            throw error;
        }
        if (!changed) {
            if (editPushed) history.discard();
            return false;
        }
        if (!acceptEdit()) return false;
        canvas.invalidate();
        afterEdit();
        return true;
    }

    function reject({ code, message }) {
        const key = `msg.reject.${code}`;
        const text = t(key);
        notify.warning(text === `umlStudio.${key}` ? message : text);
    }

    /* ───────────────────────── refresh ───────────────────────── */

    function refreshAll() {
        refreshTitle();
        refreshDiagrams();
        refreshPalette();
        refreshLayers();
        refreshOutline();
        refreshIssues();
        refreshStatus();
        refreshProps();
        if (activeTab === 'json') refreshJson();
        if (activeTab === 'code') refreshCode();
        if (activeTab === 'find') runFind({ keep: getState('findActive') });
    }

    function refreshTitle() {
        const name = doc?.meta?.name || t('untitled');
        setState('uml.docTitle', `${name}${dirty ? ' ●' : ''}`);
    }

    function refreshDiagrams() {
        const list = (doc?.diagrams || []).map((d) => ({ value: d.id, label: `${d.name || d.id} · ${t(`diagramType.${d.type}`)}${markOf(familyOfDiagram(rules, d.type), ' · ')}` }));
        setState('uml.diagrams', list);
        setState('uml.activeDiagram', canvas?.getDiagramId() ?? null);
        const d = currentDiagram();
        if (d) setState('uml.showFrame', d.frame?.show !== false && !!d.frame);
    }

    /** The mark of a notation family ("UML", "ER" …), with something in front of it when there is one. */
    const markOf = (family, before = '') => (family && rules.families?.[family]?.mark ? `${before}${rules.families[family].mark}` : '');
    /** The mark a palette entry carries: the family its kind belongs to (nothing for kinds that follow no standard). */
    const kindMark = (kind) => { const mark = markOf(familyOfKind(rules, kind, currentDiagram()?.type)); return mark ? { secondary: mark } : {}; };

    function refreshPalette() {
        const d = currentDiagram();
        refreshShapes();
        if (!d || !canvas.isEditable()) {
            setState('uml.paletteElements', [{ id: TOOL_SELECT, primary: t('palette.select'), secondary: d ? t('palette.readonly') : '' }]);
            setState('uml.paletteRelations', []);
            return;
        }
        const palette = paletteFor(d.type, { rules });
        const elements = [{ id: TOOL_SELECT, primary: t('palette.select') }];
        for (const entry of palette.elements) {
            const label = entry.messageKind ? t(`messageKind.${entry.messageKind}`) : entry.variant ? t(`variant.${entry.variant.property}.${entry.variant.value}`) : kindLabel(entry.kind);
            elements.push({ id: entry.tool, primary: label, ...kindMark(entry.kind) });
        }
        setState('uml.paletteElements', elements);
        setState('uml.paletteRelations', palette.relations.map((entry) => ({ id: entry.tool, primary: kindLabel(entry.kind), ...kindMark(entry.kind) })));
        refreshCodeLanguages();
    }

    /* ───────────────────────── custom shapes (palette) ───────────────────────── */

    /** The name a shape is listed under: the built-in ones are translated, the others keep the name they were given. */
    function shapeLabel(shape) {
        const builtIn = builtInShapes.find((s) => s.id === shape.id);
        if (builtIn && (shape.name || '') === (builtIn.name || '')) {
            const key = `shapeName.${shape.id}`;
            const text = t(key);
            if (text !== `umlStudio.${key}`) return text;
        }
        return shape.name || shape.id;
    }

    /** A definition by id: the library's, else the one the document carries. */
    function findShape(id) {
        return shapeLibrary.find((shape) => shape.id === id) || (doc?.shapes || []).find((shape) => shape.id === id) || null;
    }

    /** The palette's third list: the shapes of the library, then the shapes only this document has. */
    function refreshShapes() {
        const d = currentDiagram();
        if (!d || !canvas.isEditable() || !paletteFor(d.type, { rules }).library.includes('shape')) { setState('uml.paletteShapes', []); return; }
        const items = shapeLibrary.map((shape) => ({ id: `shape:${shape.id}`, primary: shapeLabel(shape) }));
        const listed = new Set(shapeLibrary.map((shape) => shape.id));
        for (const shape of doc.shapes || []) {
            if (!listed.has(shape.id)) items.push({ id: `shape:${shape.id}`, primary: shapeLabel(shape), secondary: t('shapes.inDocument') });
        }
        setState('uml.paletteShapes', items);
    }

    function saveLibrary(shapes) {
        shapeLibrary = shapes;
        try { storage?.setItem(SHAPES_KEY, JSON.stringify(shapeLibrary)); } catch { /* too large or blocked: the library lasts for this session */ }
        if (renderer) refreshShapes();
        return shapeLibrary;
    }

    /* ───────────────────────── layers ───────────────────────── */

    /** The layer new items go on: the one picked in the Layers tab, else the bottom one; null without layers. */
    function activeLayerId() {
        const d = currentDiagram();
        const layers = d?.layers || [];
        if (!layers.length) return null;
        const wanted = activeLayers.get(d.id);
        return layers.some((layer) => layer.id === wanted) ? wanted : layers[0].id;
    }

    function refreshLayers() {
        const d = currentDiagram();
        const layers = d?.layers || [];
        const active = activeLayerId();
        canvas?.setActiveLayer(active);
        // the list reads like the picture: what is in front is on top
        setState('uml.layers', layers.slice().reverse().map((layer) => {
            const tags = [t('layers.items', { count: layerItems(doc, d.id, layer.id).length })];
            if (layer.id === active) tags.unshift(t('layers.active'));
            if (layer.visible === false) tags.push(t('layers.hidden'));
            if (layer.locked === true) tags.push(t('layers.lockedTag'));
            return { id: layer.id, primary: layer.name || layer.id, secondary: tags.join(' · ') };
        }));
        const layer = layers.find((l) => l.id === active) || null;
        setState('uml.activeLayer', active);
        setState('uml.noLayer', !layer || !canvas.isEditable());
        setState('uml.layerName', layer?.name || '');
        setState('uml.layerVisible', layer ? layer.visible !== false : true);
        setState('uml.layerLocked', layer ? layer.locked === true : false);
        setState('uml.layersHint', layers.length ? t('layers.hint') : t('layers.hintNone'));
    }

    /** Change the layer in use (name, visible, locked) as one edit. */
    function patchLayer(patch) {
        const d = currentDiagram();
        const id = activeLayerId();
        if (!d || !id) return false;
        if (!canvas.isEditable()) { notify.warning(t('palette.readonly')); refreshLayers(); return false; }
        return edit(() => updateLayer(doc, d.id, id, patch));
    }

    function shiftLayer(delta) {
        const d = currentDiagram();
        const id = activeLayerId();
        if (!d || !id || !canvas.isEditable()) return false;
        return edit(() => moveLayer(doc, d.id, id, delta));
    }

    /* ───────────────────────── find and replace ───────────────────────── */

    const findOptions = () => ({
        caseSensitive: !!getState('findCase'), wholeWord: !!getState('findWord'), diagramId: getState('findHere') ? canvas?.getDiagramId() ?? null : null,
    });
    const findQuery = () => String(renderer?.getComponent('find-text')?.getValue?.() ?? '');

    function fieldLabel(field) {
        const key = `field.${field === 'do' ? 'doActivity' : field}`;
        const text = t(key);
        return text === `umlStudio.${key}` ? field : text.replace(/\s*[（(].*$/, '');
    }

    /** Search with what the Find tab says and list the result. `keep` = the row that stays chosen when it still exists. */
    function runFind({ keep = null } = {}) {
        const query = findQuery();
        const options = findOptions();
        findMatches = doc && query ? findText(doc, query, options) : [];
        const index = createIndex(doc || { model: { elements: [], relations: [] }, diagrams: [] });
        const rows = findMatches.slice(0, FIND_LIMIT).map((match, i) => {
            const owner = match.itemType === 'diagram'
                ? `${t('find.diagram')} · ${index.diagrams.get(match.itemId)?.name || match.itemId}`
                : itemLabel(index.elements.get(match.itemId) || index.relations.get(match.itemId));
            return { id: `match-${i}`, primary: snippet(match.text, query, options), secondary: `${owner} · ${fieldLabel(match.field)}` };
        });
        const count = findMatches.reduce((sum, match) => sum + match.count, 0);
        const items = new Set(findMatches.map((match) => match.itemId)).size;
        const active = rows.some((row) => row.id === keep) ? keep : null;
        setState('uml.findResults', rows);
        setState('uml.findActive', active);
        setState('uml.findSummary', !query ? t('find.empty') : !count ? t('find.none', { query })
            : rows.length < findMatches.length ? t('find.more', { count, items, shown: rows.length }) : t('find.summary', { count, items }));
        setState('uml.cannotReplace', !active);
        setState('uml.cannotReplaceAll', !count);
        return findMatches;
    }

    /** Replace in the given matches, as one edit (one undo step; rolled back when it would make the document invalid). */
    function replaceMatches(matches) {
        const query = findQuery();
        if (!doc || !query || !matches.length) return 0;
        if (!canvas.isEditable()) { notify.warning(t('palette.readonly')); return 0; }
        const replacement = String(renderer.getComponent('replace-text')?.getValue?.() ?? '');
        let result = { replaced: 0, items: [] };
        const ok = edit(() => {
            result = replaceText(doc, query, replacement, findOptions(), matches);
            return result.items.length > 0;
        });
        runFind();
        if (ok) notify.success(t('find.replaced', { count: result.replaced }));
        return ok ? result.replaced : 0;
    }

    function openFind() {
        renderer?.getComponent('side')?.activateTab?.('find');
        renderer?.getComponent('find-text')?.focus?.();
    }

    function itemLabel(item) {
        const text = item.name || item.label || item.condition || item.text || item.operator || '';
        const short = String(text).split('\n')[0].slice(0, 40);
        return short ? `${short} · ${kindLabel(item.kind)}` : `${kindLabel(item.kind)} · ${item.id}`;
    }

    function refreshOutline() {
        if (!doc) { setState('uml.outline', []); return; }
        const index = createIndex(doc);
        const itemNode = (id) => {
            const item = index.elements.get(id) || index.relations.get(id);
            return item ? { id: `i:${id}`, label: itemLabel(item) } : null;
        };
        const diagrams = (doc.diagrams || []).map((d) => {
            const shown = usedIds(doc, d);
            const elements = doc.model.elements.filter((e) => shown.has(e.id)).map((e) => itemNode(e.id));
            const relations = doc.model.relations.filter((r) => shown.has(r.id)).map((r) => itemNode(r.id));
            const children = [];
            if (elements.length) children.push({ id: `g:${d.id}:elements`, label: `${t('outline.elements')} (${elements.length})`, children: elements.map((n) => ({ ...n, id: `${n.id}@${d.id}` })) });
            if (relations.length) children.push({ id: `g:${d.id}:relations`, label: `${t('outline.relations')} (${relations.length})`, children: relations.map((n) => ({ ...n, id: `${n.id}@${d.id}` })) });
            return { id: `d:${d.id}`, label: `${d.name || d.id} · ${t(`diagramType.${d.type}`)}`, children };
        });
        const orphans = orphanIds(doc).map(itemNode).filter(Boolean);
        const tree = [...diagrams];
        if (orphans.length) tree.push({ id: 'g:orphans', label: `${t('outline.orphans')} (${orphans.length})`, children: orphans });
        setState('uml.outline', tree);
        const d = canvas?.getDiagramId();
        setState('uml.outlineActive', selection.length === 1 ? `i:${selection[0]}@${d}` : d ? `d:${d}` : null);
    }

    function refreshIssues() {
        const { issues } = doc ? validate() : { issues: [] };
        const errors = issues.filter((i) => i.severity === 'error').length;
        const warnings = issues.length - errors;
        setState('uml.issues', issues.map((issue, i) => ({
            id: `issue-${i}`,
            severity: issue.severity === 'error' ? 'error' : 'warning',
            title: issue.path ? `${t('issues.schema')} ${issue.path}` : t('issues.semantic'),
            message: issue.message,
            meta: issue.id || '',
            source: { id: issue.id || null },
        })));
        setState('uml.issuesSummary', issues.length ? t('issues.count', { errors, warnings }) : t('issues.none'));
        renderer?.getComponent('side')?.updateBadge?.('issues', issues.length);
    }

    function refreshStatus() {
        const editable = !!doc && canvas.isEditable();
        setState('uml.cannotUndo', !history.canUndo);
        setState('uml.cannotRedo', !history.canRedo);
        setState('uml.cannotDelete', !editable || selection.length === 0);
        const nodes = doc ? new Set((currentDiagram()?.nodes || []).map((view) => view.ref)) : new Set();
        setState('uml.cannotCopy', !selection.some((id) => nodes.has(id)));
        setState('uml.cannotPaste', !editable || !canvas.readClipboard());
        setState('uml.cannotLayout', !editable || !canAutoLayout(currentDiagram(), rules));
        if (!doc) { setState('uml.status', ''); return; }
        const parts = [t('status.summary', { elements: doc.model.elements.length, relations: doc.model.relations.length })];
        if (selection.length) parts.push(t('status.selected', { count: selection.length }));
        const family = familyOfDiagram(rules, currentDiagram()?.type);
        const foreign = family ? foreignItems(doc, canvas.getDiagramId(), rules) : 0;
        if (foreign) parts.push(t('status.extended', { mark: rules.families[family].mark, count: foreign }));
        if (!canvas.isEditable()) parts.push(t('status.readonly'));
        if (dirty) parts.push(t('status.dirty'));
        parts.push(t('status.zoom', { percent: Math.round(canvas.getView().scale * 100) }));
        setState('uml.status', parts.join(' · '));
    }

    function refreshJson() {
        setState('uml.jsonText', doc ? serializeDocument(doc) : '');
    }

    /* ───────────────────────── property form ───────────────────────── */

    function formTarget() {
        const diagram = currentDiagram();
        if (!doc || !diagram) return null;
        if (selection.length > 1) return { key: `many:${selection.length}`, many: true };
        if (selection.length === 1) {
            const index = createIndex(doc);
            const id = selection[0];
            const isRelation = index.relations.has(id);
            const item = index.elements.get(id) || index.relations.get(id);
            if (item) {
                const view = ['nodes', 'edges', 'lifelines', 'messages', 'fragments']
                    .map((key) => (diagram[key] || []).find((v) => v.ref === id)).find(Boolean) || null;
                let names = fieldNamesFor(forms, { type: isRelation ? 'relation' : 'element', kind: item.kind, diagramType: diagram.type });
                if (!view) names = names.filter((n) => forms.fields[n].target !== 'view');
                return {
                    key: `item:${diagram.id}:${id}:${item.kind}:${canvas.isEditable()}`, id, names,
                    title: t('props.element', { kind: kindLabel(item.kind), id }),
                    sources: { item, view, diagram, document: doc },
                    readonly: !canvas.isEditable(),
                };
            }
        }
        return {
            key: `diagram:${diagram.id}`, id: null,
            names: fieldNamesFor(forms, { type: 'diagram', diagramType: diagram.type }),
            title: t('props.none', { name: diagram.name || diagram.id }),
            sources: { item: null, view: null, diagram, document: doc },
            readonly: false,
        };
    }

    function destroyForm() {
        formToken += 1;
        if (form?.page) {
            try { form.page.destroy?.(); } catch (error) { console.error('[Uml4Agent] form destroy failed:', error); }
        }
        form = null;
        const host = renderer?.getHost('props-form');
        if (host) host.textContent = '';
    }

    function refreshProps() {
        return buildProps().catch((error) => console.error('[Uml4Agent] property form failed:', error));
    }

    async function buildProps() {
        const host = renderer?.getHost('props-form');
        if (!host) return;
        const target = formTarget();
        if (!target) { destroyForm(); setState('uml.propsTitle', ''); setState('uml.propsHint', ''); return; }
        if (target.many) {
            destroyForm();
            setState('uml.propsTitle', t('props.many', { count: selection.length }));
            setState('uml.propsHint', '');
            return;
        }
        setState('uml.propsTitle', target.title);
        setState('uml.propsHint', target.readonly ? t('palette.readonly') : t('props.hint'));
        const values = readValues(forms, target.names, target.sources);
        if (form && form.key === target.key) {
            // same selection: the values may have changed (undo, rename on the canvas, another form)
            form.sources = target.sources;
            form.page.getRenderer()?.setValues(values);
            return;
        }
        destroyForm();
        const token = formToken;
        const definition = localize(buildFormDefinition(forms, target.names, { readonly: target.readonly }));
        const page = new DynamicPageRenderer({
            mode: 'form',
            definition,
            data: values,
            onSave: target.readonly ? undefined : (formValues) => applyForm(formValues),
            onCancel: target.readonly ? undefined : () => refreshProps(),
        });
        await page.init();
        if (token !== formToken) { page.destroy?.(); return; }
        page.mount(host);
        form = { key: target.key, page, names: target.names, sources: target.sources, id: target.id };
    }

    function applyForm(values) {
        if (!form) return;
        const { patches, errors } = buildPatches(forms, form.names, values, form.sources);
        if (errors.length) {
            notify.error(t('props.invalid', { line: errors[0].line, text: errors[0].text }));
            return;
        }
        const diagramId = canvas.getDiagramId();
        const id = form.id;
        edit(() => {
            let changed = false;
            if (id) {
                changed = updateItem(doc, id, patches.item) || changed;
                if (form.sources.view && Object.keys(patches.view).length) changed = updateView(doc, diagramId, id, patches.view) || changed;
            }
            // the notation of a diagram is its type: another type of the same family draws the same model
            if (patches.diagram.type) {
                changed = convertDiagram(doc, diagramId, patches.diagram.type, { rules }) || changed;
                delete patches.diagram.type;
            }
            if (Object.keys(patches.diagram).length) changed = updateDiagram(doc, diagramId, patches.diagram) || changed;
            changed = applyDocumentPatch(doc, patches.document) || changed;
            return changed;
        });
    }

    /* ───────────────────────── storage ───────────────────────── */

    async function refreshDocs() {
        try {
            const rows = await adapter().list();
            const fmt = new Intl.DateTimeFormat(Locale.getLang(), { dateStyle: 'short', timeStyle: 'short' });
            setState('uml.docs', rows.map((r) => ({
                id: String(r.id),
                primary: r.name || t('untitled'),
                secondary: t('docs.version', { version: r.version, when: r.updatedAt ? fmt.format(new Date(r.updatedAt)) : '' }),
            })));
            setState('uml.activeDoc', record && record.kind === adapter().kind ? String(record.id) : null);
        } catch (error) {
            setState('uml.docs', []);
            notify.error(t('msg.loadFailed', { message: error.message }));
        }
    }

    async function probeBackend() {
        apiOnline = await api.available();
        setState('uml.storages', [
            { value: 'local', label: t('docs.local') },
            { value: 'api', label: apiOnline ? t('docs.api') : t('docs.apiOffline') },
        ]);
        return apiOnline;
    }

    async function save({ asNew = false } = {}) {
        if (!doc) return null;
        const target = adapter();
        const existing = !asNew && record && record.kind === target.kind ? record : null;
        try {
            const stored = await target.save({
                id: existing ? existing.id : null,
                name: doc.meta?.name || t('untitled'),
                content: cloneJson(doc),
                version: existing ? existing.version : null,
            });
            record = { kind: target.kind, id: stored.id, name: stored.name, version: stored.version };
            setDirty(false);
            flushAutosave();
            refreshStatus();
            notify.success(t('docs.saved', { name: stored.name }));
            await refreshDocs();
            return stored;
        } catch (error) {
            if (error instanceof StorageConflictError) notify.error(t('docs.conflict'));
            else notify.error(t('msg.loadFailed', { message: error.message }));
            return null;
        }
    }

    function setExportOptions(patch) {
        exportOptions = normalizeExportOptions({ ...exportOptions, ...patch });
        try { storage?.setItem(EXPORT_KEY, JSON.stringify(exportOptions)); } catch { /* the choice just does not persist */ }
        return { ...exportOptions };
    }

    /**
     * A settings dialog: a ModalPanel holding the form that uml-element-forms.json lists under `type`
     * (`export` = export options, `code` = code conversion options). `current` is what the form edits.
     */
    async function openOptionsDialog({ type, title, className, formName, current, save }) {
        const names = fieldNamesFor(forms, { type });
        const sources = { [type]: current };
        const host = document.createElement('div');
        host.className = className;
        const modal = new ModalPanel({ title, closable: true, destroyOnClose: true });
        const page = new DynamicPageRenderer({
            mode: 'form',
            definition: localize(buildFormDefinition(forms, names, { name: formName })),
            data: readValues(forms, names, sources),
            onSave: (values) => {
                const { patches } = buildPatches(forms, names, values, sources);
                save(patches[type]);
                modal.close();
            },
            onCancel: () => modal.close(),
        });
        await page.init();
        page.mount(host);
        modal.setContent(host);
        modal.mount();
        modal.open();
        return modal;
    }

    const openExportOptions = () => openOptionsDialog({
        type: 'export', title: t('export.title'), className: 'uml-export-options', formName: 'UmlExportOptionsForm', current: exportOptions,
        save: (patch) => { setExportOptions(patch); notify.success(t('export.saved')); },
    });

    /* ───────────────────────── code ⇄ model ───────────────────────── */

    const currentLanguage = () => createLanguage(languages, codeOptions.language);

    /** An ER diagram is written as SQL: the Code tab then offers SQL dialects instead of programming languages. */
    const sqlMode = () => sqlDialectIds.length > 0 && familyOfDiagram(rules, currentDiagram()?.type) === 'er';

    /** The language list of the Code tab follows the kind of the current diagram. */
    function refreshCodeLanguages() {
        const mode = sqlMode() ? 'sql' : 'code';
        if (mode !== codeListMode) {
            codeListMode = mode;
            setState('uml.codeLanguages', mode === 'sql'
                ? sqlDialectIds.map((id) => ({ value: id, label: dialects.dialects[id].label }))
                : codeLanguageIds.map((id) => ({ value: id, label: languages.languages[id].label })));
        }
        setState('uml.codeLanguage', mode === 'sql' ? codeOptions.dialect : codeOptions.language);
    }

    function setCodeOptions(patch) {
        codeOptions = normalizeCodeOptions({ ...codeOptions, ...patch }, codeLanguageIds, sqlDialectIds);
        try { storage?.setItem(CODE_KEY, JSON.stringify(codeOptions)); } catch { /* the choice just does not persist */ }
        setState('uml.codeLanguage', sqlMode() ? codeOptions.dialect : codeOptions.language);
        if (activeTab === 'code') refreshCode();
        return { ...codeOptions };
    }

    const openCodeOptions = () => openOptionsDialog({
        type: 'code', title: t('code.optionsTitle'), className: 'uml-code-options', formName: 'UmlCodeOptionsForm', current: codeOptions,
        save: (patch) => { setCodeOptions(patch); notify.success(t('code.optionsSaved')); },
    });

    /** The files the model turns into, for the chosen language and scope. */
    function generatedFiles() {
        const lang = currentLanguage();
        const all = specsFromModel(doc);
        const scoped = codeOptions.scope === 'diagram' ? specsFromModel(doc, { scope: 'diagram', diagramId: canvas.getDiagramId() }) : all;
        return { lang, all, files: emitFiles(scoped, lang, { all }) };
    }

    /** The Code tab: the file of the selected classifier, or every file when none is selected. */
    function refreshCode() {
        if (!codeLanguageIds.length) return;
        if (!doc) { setState('uml.codeText', ''); setState('uml.codeHint', ''); return; }
        if (sqlMode()) { refreshSql(); return; }
        const { lang, all, files } = generatedFiles();
        let chosen = [];
        if (selection.length === 1) {
            chosen = files.filter((file) => file.keys.includes(selection[0]));
            // a classifier outside the scope (shown in another diagram) still has code to look at
            if (!chosen.length && all.some((spec) => spec.id === selection[0])) chosen = emitFiles(all, lang).filter((file) => file.keys.includes(selection[0]));
        }
        const shown = chosen.length ? chosen : files;
        setState('uml.codeText', previewText(shown));
        setState('uml.codeHint', !shown.length ? t('code.empty')
            : chosen.length ? t('code.hintOne', { language: lang.label, path: chosen[0].path })
                : t('code.hintAll', { language: lang.label, count: files.length }));
    }

    /** The tables of the model as the chosen SQL dialect writes them; `only` = the id of one entity. */
    function generatedSql(only = null) {
        const dialect = createDialect(dialects, codeOptions.dialect);
        const model = tablesFromModel(doc, { scope: codeOptions.scope, diagramId: canvas.getDiagramId() });
        return { dialect, model, ...emitSql(model, dialect, { title: doc.meta?.name || '', only }) };
    }

    /** The Code tab of an ER diagram: the table of the selected entity, or the whole script. */
    function refreshSql() {
        const picked = selection.length === 1 ? selection[0] : null;
        let out = generatedSql(picked);
        const one = !!picked && out.tables === 1;
        if (!one) out = generatedSql();
        const notes = out.unwritten;
        setState('uml.codeText', out.text);
        setState('uml.codeHint', !out.model.tables.length ? t('sql.empty')
            : `${one ? t('sql.hintOne', { dialect: out.dialect.label }) : t('sql.hintAll', { dialect: out.dialect.label, count: out.model.tables.length })}${notes ? ` · ${t('sql.notes', { count: notes })}` : ''}`);
    }

    /**
     * Merge SQL files into the model: the tables of all the files together (a foreign key may refer to a table of
     * another file). Drawn into the current diagram when that is an editable ER diagram, else into a new ER diagram.
     * One edit: one undo step, rolled back when invalid.
     * @param {{ name: string, text: string }[]} sources
     */
    async function importSqlSources(sources) {
        if (!doc || !sources?.length) return null;
        const parsed = { tables: [], issues: [] };
        const seen = new Set();
        for (const source of sources) {
            const one = parseSql(source.text);
            for (const table of one.tables) {
                if (seen.has(table.name.toLowerCase())) { parsed.issues.push({ code: 'duplicate', line: table.line, detail: table.name, file: source.name }); continue; }
                seen.add(table.name.toLowerCase());
                parsed.tables.push(table);
            }
            parsed.issues.push(...one.issues.map((issue) => ({ ...issue, file: source.name })));
        }
        if (!parsed.tables.length) { notify.warning(t('sql.nothingFound')); return null; }
        let result = null;
        const here = canvas.isEditable() && familyOfDiagram(rules, currentDiagram()?.type) === 'er' ? canvas.getDiagramId() : null;
        const ok = edit(() => {
            result = importSql(doc, here, parsed, { rules, defaults, notation, name: sources.length === 1 ? sources[0].name.replace(/\.[^.]+$/, '') : null });
            if (!result.changed) return false;
            arrangeImported(doc, result, { notation, rules, measurer: canvas._measurer, grid: canvas.gridSize() || 10 });
            return true;
        });
        if (result) result.issues = [...parsed.issues, ...result.issues];
        if (!ok) {
            if (result && !result.changed) notify.info(t('sql.upToDate', { tables: parsed.tables.length }));
            return result;
        }
        if (result.diagramId !== canvas.getDiagramId()) switchDiagram(result.diagramId);
        if (result.wasEmpty || result.createdDiagram) canvas.fitToContent();
        else if (result.created.length) { canvas.setSelection(result.created); canvas.reveal(result.created[0]); }
        notify.success(t('sql.imported', { tables: parsed.tables.length, created: result.created.length, updated: result.updated.length, relations: result.relations.created.length }));
        const told = result.issues.filter((issue) => issue.code !== 'ignored');
        if (told.length) notify.warning(t('sql.importIssues', { count: told.length, first: `${importLabel('issue', told[0].code)}: ${told[0].detail}` }));
        return result;
    }

    /**
     * Merge source files into the model. The language is the one most of the files are in (the Code tab's when any
     * file is in it); the Code tab follows. Everything happens in one edit: one undo step, rolled back when invalid.
     * @param {{ path: string, text: string, language: string }[]} sources
     */
    async function importSources(sources) {
        if (!doc) return null;
        const id = dominantLanguage(sources || [], codeOptions.language);
        if (!id) { notify.warning(t('code.nothingFound')); return null; }
        const lang = createLanguage(languages, id);
        const { files } = parseFiles(sources.filter((source) => source.language === id), lang);
        const specs = specsFromCode(files, lang);
        if (!specs.length) { notify.warning(t('code.nothingFound')); return null; }
        let result = null;
        const here = canvas.isEditable() ? canvas.getDiagramId() : null;    // a read-only diagram is not drawn on
        const ok = edit(() => {
            result = importCode(doc, here, specs, { lang, rules, defaults, notation, associations: codeOptions.associations });
            if (!result.changed) return false;
            arrangeImported(doc, result, { notation, rules, measurer: canvas._measurer, grid: canvas.gridSize() || 10 });
            return true;
        });
        if (id !== codeOptions.language) setCodeOptions({ language: id });
        if (!ok) {
            if (result && !result.changed) notify.info(t('code.upToDate', { language: lang.label, types: specs.length }));
            return result;
        }
        if (result.diagramId !== canvas.getDiagramId()) switchDiagram(result.diagramId);
        const created = result.created.filter((item) => createIndex(doc).elements.get(item)?.kind !== 'package');
        if (result.wasEmpty || result.createdDiagram) canvas.fitToContent();
        else if (created.length) { canvas.setSelection(created); canvas.reveal(created[0]); }
        notify.success(t('code.imported', { language: lang.label, types: specs.length, created: created.length, updated: result.updated.length }));
        return result;
    }

    async function chooseFolder(mode) {
        if (!canPickDirectory()) { notify.warning(t('code.noFolderApi')); return null; }
        try {
            const handle = await pickDirectory(mode);
            const read = await readDirectory(handle, languages);
            if (read.truncated) notify.warning(t('code.truncated', { count: read.files.length }));
            return { handle, files: read.files };
        } catch (error) {
            if (error?.name !== 'AbortError') notify.error(t('code.folderFailed', { message: error.message }));   // AbortError = picker closed
            return null;
        }
    }

    /** Compare a folder of sources with the model and show what writing back would change. */
    async function syncFolder() {
        if (!doc) return null;
        const folder = await chooseFolder('readwrite');
        if (!folder) return null;
        const lang = currentLanguage();
        const plan = planSync(doc, folder.files.filter((file) => file.language === lang.id), {
            lang, scope: codeOptions.scope, diagramId: canvas.getDiagramId(), removeMissing: codeOptions.removeMissing,
        });
        const pending = plan.files.filter((file) => file.status !== 'same');
        if (!pending.length) { notify.info(t('code.inSync', { folder: folder.handle.name, language: lang.label })); return plan; }
        await openSyncDialog(plan, pending, folder.handle, lang);
        return plan;
    }

    /** The preview dialog (code-sync.page.json): changed and new files, the diff of the chosen one, Write / Cancel. */
    async function openSyncDialog(plan, pending, handle, lang) {
        const rows = pending.map((file, i) => {
            const stat = diffStat(file.before, file.after);
            return { id: `file-${i}`, primary: file.path, secondary: file.status === 'new' ? t('code.fileNew', { lines: stat.added }) : t('code.fileChanged', stat) };
        });
        const diffOf = (i) => (pending[i].status === 'new' ? pending[i].after : unifiedDiff(pending[i].before, pending[i].after, 3));
        const noteText = plan.notes.map((note) => t(`code.note.${note.code}`, { name: note.name || note.file || '', detail: note.detail || '' })).join('\n');
        const host = document.createElement('div');
        host.className = 'uml-sync';
        const modal = new ModalPanel({ title: t('code.syncTitle', { folder: handle.name, language: lang.label }), closable: true, destroyOnClose: true, onClose: () => { syncDialog = null; } });
        let tool = null;
        const registry = {
            'sync.pick-file': (_ctx, item) => {
                const i = rows.findIndex((row) => row.id === item?.id);
                if (i < 0) return;
                tool.setState('sync.active', rows[i].id);
                tool.setState('sync.diff', diffOf(i));
            },
            'sync.apply': async () => {
                try {
                    const written = await writeDirectory(handle, pending.map((file) => ({ path: file.path, text: file.after })));
                    modal.close();
                    notify.success(t('code.written', { count: written.length, folder: handle.name }));
                    return written;
                } catch (error) {
                    notify.error(t('code.folderFailed', { message: error.message }));
                    return null;
                }
            },
            'sync.cancel': () => modal.close(),
        };
        const page = new DynamicPageRenderer({
            definition: localize(syncPage),
            mode: 'tool',
            commandRegistry: registry,
            state: {
                sync: {
                    summary: t('code.syncSummary', { changed: pending.filter((f) => f.status === 'changed').length, created: plan.stats.created, added: plan.stats.added, updated: plan.stats.updated, removed: plan.stats.removed }),
                    files: rows, active: rows[0].id, diff: diffOf(0), notes: noteText,
                },
            },
        });
        await page.init();
        page.mount(host);
        tool = page.getRenderer();
        modal.setContent(host);
        modal.mount();
        modal.open();
        syncDialog = { modal, pending, apply: registry['sync.apply'] };
        return modal;
    }

    /* ───────────────────────── shape library dialog ───────────────────────── */

    /** A one-node document that shows a shape: the preview of the library dialog is drawn by the diagram component itself. */
    function previewDocument(shape) {
        return {
            format: FORMAT,
            formatVersion: 1,
            style: cloneJson(doc?.style || {}),
            shapes: [cloneJson(shape)],
            model: { elements: [{ id: 'preview', kind: 'shape', shape: shape.id, name: shapeLabel(shape) }], relations: [] },
            diagrams: [{ id: 'd_preview', type: 'class', editable: false, nodes: [{ ref: 'preview', x: 0, y: 0, w: shape.w, h: shape.h }], edges: [] }],
        };
    }

    /**
     * The shape library (shape-library.page.json): the shapes, a preview and the JSON definition of the chosen one,
     * and the commands that add, change, remove, import and export shapes.
     */
    async function openShapeLibrary() {
        if (libraryDialog) return libraryDialog.modal;
        if (!libraryPage) return null;
        const host = document.createElement('div');
        host.className = 'uml-lib';
        const modal = new ModalPanel({ title: t('shapes.title'), closable: true, destroyOnClose: true, onClose: () => { libraryDialog = null; } });
        let tool = null;
        let active = shapeLibrary[0]?.id ?? null;
        const rows = () => shapeLibrary.map((shape) => ({ id: shape.id, primary: shapeLabel(shape), secondary: `${shape.w} × ${shape.h}` }));
        const describe = (shape) => (shape ? t('shapes.status', { id: shape.id, w: shape.w, h: shape.h, ops: shape.ops.length }) : '');
        const show = (id, status = null) => {
            active = shapeLibrary.some((shape) => shape.id === id) ? id : (shapeLibrary[0]?.id ?? null);
            const shape = shapeLibrary.find((s) => s.id === active) || null;
            tool.setState('lib.shapes', rows());
            tool.setState('lib.active', active);
            tool.setState('lib.json', shape ? `${JSON.stringify(shape, null, 2)}\n` : '');
            tool.setState('lib.summary', t('shapes.summary', { count: shapeLibrary.length }));
            tool.setState('lib.status', status ?? describe(shape));
            const view = tool.getComponent('lib-preview');
            if (view) {
                view.setDocument(shape ? previewDocument(shape) : null);
                if (shape) view.fitToContent();
            }
        };
        const fail = (message) => { tool.setState('lib.status', message); notify.warning(message); return null; };
        /** Add definitions to the library (same id = replace), after checking each of them. */
        const accept = (shapes) => {
            for (const shape of shapes) {
                const problems = validateShape(shape, { schema });
                if (problems.length) return fail(t('shapes.invalid', { message: `${shape?.id ?? ''} ${problems[0].path} ${problems[0].message}`.trim() }));
            }
            const merged = mergeShapes(shapeLibrary, shapes);
            saveLibrary(merged.shapes);
            return merged;
        };
        const commands = {
            'lib.pick': (_ctx, item) => { if (item?.id) show(item.id); },
            'lib.capture': () => {
                const d = currentDiagram();
                const chosen = canvas.getSelection();
                const nodes = new Set((d?.nodes || []).map((view) => view.ref));
                const picked = chosen.filter((id) => nodes.has(id));
                if (!picked.length) return fail(t('shapes.nothingSelected'));
                const first = createIndex(doc).elements.get(picked[0]);
                const name = picked.length === 1 && first?.name ? first.name : t('shapes.newName');
                const id = shapeIdFor(name, [...shapeLibrary.map((shape) => shape.id), ...(doc.shapes || []).map((shape) => shape.id)]);
                const shape = captureShape(doc, d.id, picked, { notation, rules, measurer: canvas._measurer, id, name });
                if (!shape || !accept([shape])) return shape ? null : fail(t('shapes.nothingSelected'));
                show(shape.id, t('shapes.captured', { name, count: picked.length }));
                return shape;
            },
            'lib.new': () => {
                const name = t('shapes.newName');
                const id = shapeIdFor(name, shapeLibrary.map((shape) => shape.id));
                const shape = { id, name, w: 100, h: 60, label: 'center', ops: [{ op: 'roundRect', x: 0, y: 0, w: 100, h: 60, radius: 8, fill: '@fill' }] };
                if (!accept([shape])) return null;
                show(id, t('shapes.added', { name }));
                return shape;
            },
            'lib.apply': () => {
                let shape;
                try {
                    shape = parseDocument(tool.getComponent('lib-json')?.getValue?.() ?? '');
                } catch (error) {
                    return fail(t('shapes.parseError', { message: error.message }));
                }
                const merged = accept([shape]);
                if (!merged) return null;
                // the id in the definition decides: an id the library has is replaced, a new id is another shape
                show(shape.id, t(merged.added.length ? 'shapes.added' : 'shapes.applied', { name: shapeLabel(shape) }));
                return shape;
            },
            'lib.remove': () => {
                const shape = shapeLibrary.find((s) => s.id === active);
                if (!shape) return fail(t('shapes.pickFirst'));
                const name = shapeLabel(shape);
                ModalPanel.confirm({
                    message: t('shapes.confirmRemove', { name }),
                    onConfirm: () => {
                        saveLibrary(shapeLibrary.filter((s) => s.id !== shape.id));
                        show(null, t('shapes.removed', { name }));
                    },
                });
                return shape.id;
            },
            'lib.import': async (_ctx, files) => {
                const file = Array.isArray(files) ? files[0] : files;
                if (!file) return null;
                let parsed;
                try {
                    parsed = parseDocument(await file.text());
                } catch (error) {
                    return fail(t('shapes.parseError', { message: error.message }));
                }
                // a stencil file, or one definition on its own
                let shapes;
                if (Array.isArray(parsed.ops)) {
                    shapes = [parsed];
                } else {
                    const { valid, issues } = validateStencil(parsed, { schema });
                    if (!isStencilFormat(parsed.format)) return fail(t('shapes.notStencil'));
                    if (!valid) return fail(t('shapes.invalid', { message: `${issues[0].path} ${issues[0].message}` }));
                    shapes = parsed.shapes;
                }
                const merged = accept(shapes);
                if (!merged) return null;
                show(shapes[0]?.id ?? active, t('shapes.imported', { added: merged.added.length, replaced: merged.replaced.length }));
                return merged;
            },
            'lib.export': () => {
                const text = `${JSON.stringify(createStencil(doc?.meta?.name ? `${doc.meta.name} shapes` : 'Shapes', shapeLibrary), null, 2)}\n`;
                downloadBlob(new Blob([text], { type: 'application/json' }), 'uml4agent-shapes.stencil.json');
                tool.setState('lib.status', t('shapes.exported', { count: shapeLibrary.length }));
                return text;
            },
            'lib.reset': () => {
                ModalPanel.confirm({
                    message: t('shapes.confirmReset'),
                    onConfirm: () => {
                        saveLibrary(builtInShapes.map(cloneJson));
                        show(null, t('shapes.resetDone'));
                    },
                });
            },
            'lib.close': () => modal.close(),
        };
        const page = new DynamicPageRenderer({
            definition: localize(libraryPage),
            mode: 'tool',
            commandRegistry: commands,
            state: { lib: { summary: '', shapes: [], active: null, json: '', status: '' } },
        });
        await page.init();
        page.mount(host);
        tool = page.getRenderer();
        tool.getComponent('lib-preview')?.setNotation(notation);
        modal.setContent(host);
        modal.mount();
        modal.open();
        libraryDialog = { modal, tool, commands, active: () => active };
        show(active);
        return modal;
    }

    /* ───────────────────────── PlantUML / Mermaid import ───────────────────────── */

    const IMPORT_NOTE_LIMIT = 300;

    /**
     * Add the diagrams of PlantUML / Mermaid / Markdown files to the document, as one edit: one undo step, rolled
     * back when the result would not be valid. Then show the first new diagram and say what was left out.
     * @param {{ name: string, text: string }[]} sources
     */
    async function importDiagramFiles(sources) {
        if (!doc || !sources?.length) return null;
        const report = { files: sources.length, diagrams: [], skipped: [] };
        const ok = edit(() => {
            for (const source of sources) {
                const result = importDiagramText(doc, source.text, {
                    path: source.name, rules, defaults, notation, measurer: canvas._measurer, shapes: shapeLibrary, grid: 10,
                });
                report.diagrams.push(...result.diagrams.map((diagram) => ({ ...diagram, file: source.name })));
                report.skipped.push(...result.skipped.map((entry) => ({ ...entry, file: source.name })));
                if (!result.format) report.skipped.push({ file: source.name, reason: 'unrecognised', detail: '' });
            }
            return report.diagrams.length > 0;
        });
        if (!ok || !report.diagrams.length) {
            report.diagrams = [];
            notify.warning(t('import.nothing', { files: sources.length }));
            if (report.skipped.length) await openImportReport(report);
            return report;
        }
        switchDiagram(report.diagrams[0].diagramId);
        canvas.fitToContent();
        notify.success(t('import.done', { diagrams: report.diagrams.length, files: sources.length }));
        if (report.diagrams.length > 1 || report.skipped.length || report.diagrams.some((diagram) => diagram.issues.length)) await openImportReport(report);
        return report;
    }

    function importLabel(group, code) {
        const key = `import.${group}.${code}`;
        const text = t(key);
        return text === `umlStudio.${key}` ? code : text;
    }

    /** The report dialog (import-report.page.json): the diagrams that were added and, line by line, what was left out. */
    async function openImportReport(report) {
        if (!importPage) return null;
        importDialog?.modal.close();
        const rows = report.diagrams.map((diagram) => ({
            id: diagram.diagramId,
            primary: `${diagram.name || diagram.diagramId} · ${t(`diagramType.${diagram.type}`)}`,
            secondary: t('import.row', { file: diagram.file, nodes: diagram.nodes, links: diagram.links + diagram.messages, issues: diagram.issues.filter((issue) => issue.code !== 'note-detached').length }),
        }));
        const lines = [];
        for (const entry of report.skipped) lines.push(`${entry.file}: ${importLabel('skipped', entry.reason)}${entry.detail ? ` (${entry.detail})` : ''}`);
        for (const diagram of report.diagrams) {
            for (const issue of diagram.issues) lines.push(`${diagram.file}${issue.line ? `:${issue.line}` : ''}  ${importLabel('issue', issue.code)}${issue.detail ? ` — ${issue.detail}` : ''}`);
        }
        const notes = lines.length > IMPORT_NOTE_LIMIT ? [...lines.slice(0, IMPORT_NOTE_LIMIT), t('import.more', { count: lines.length - IMPORT_NOTE_LIMIT })] : lines;
        const host = document.createElement('div');
        host.className = 'uml-report';
        const modal = new ModalPanel({ title: t('import.title'), closable: true, destroyOnClose: true, onClose: () => { importDialog = null; } });
        let tool = null;
        const commands = {
            'report.pick': (_ctx, item) => {
                if (!item?.id || !getDiagram(doc, item.id)) return;
                switchDiagram(item.id);
                canvas.fitToContent();
                tool.setState('report.active', item.id);
            },
            'report.close': () => modal.close(),
        };
        const page = new DynamicPageRenderer({
            definition: localize(importPage),
            mode: 'tool',
            commandRegistry: commands,
            state: {
                report: {
                    summary: t('import.summary', { diagrams: report.diagrams.length, files: report.files, skipped: report.skipped.length, issues: lines.length - report.skipped.length }),
                    diagrams: rows, active: rows[0]?.id ?? null, notes: notes.length ? notes.join('\n') : t('import.clean'),
                },
            },
        });
        await page.init();
        page.mount(host);
        tool = page.getRenderer();
        modal.setContent(host);
        modal.mount();
        modal.open();
        importDialog = { modal, tool, commands, report };
        return modal;
    }

    function confirmDiscard(action) {
        if (!dirty) { action(); return; }
        ModalPanel.confirm({
            message: t('docs.unsaved'),
            confirmText: t('docs.discard'),
            cancelText: t('docs.keep'),
            onConfirm: () => action(),
        });
    }

    async function fetchText(relative) {
        const response = await fetch(new URL(relative, baseUrl));
        if (!response.ok) throw new Error(`${relative}: HTTP ${response.status}`);
        return response.text();
    }

    async function loadSample(name) {
        const entry = SAMPLES.includes(name) ? name : SAMPLES[0];
        try {
            openDocument(parseDocument(await fetchText(`./samples/${entry}.uml.json`)));
        } catch (error) {
            console.error('[Uml4Agent] load sample failed:', error);
            notify.error(t('msg.loadFailed', { message: error.message }));
        }
    }

    /* ───────────────────────── selection / navigation ───────────────────────── */

    function showItem(id, diagramId = null) {
        const here = currentDiagram();
        let target = diagramId ? getDiagram(doc, diagramId) : null;
        if (!target || !usedIds(doc, target).has(id)) {
            target = here && usedIds(doc, here).has(id) ? here : (doc.diagrams || []).find((d) => usedIds(doc, d).has(id)) || null;
        }
        if (!target) return false;
        if (target.id !== canvas.getDiagramId()) switchDiagram(target.id);
        if (isLayerBlocked(doc, target.id, id)) {
            // on a hidden or a locked layer: it cannot be selected, and saying nothing would look like a dead click
            notify.warning(t('layers.blockedItem', { name: layerOf(doc, target.id, id).name || '' }));
            return false;
        }
        canvas.setSelection([id]);
        canvas.reveal(id);
        return true;
    }

    function switchDiagram(id) {
        if (!id || !getDiagram(doc, id)) return;
        canvas.setDiagramId(id);
        canvas.setShowFrame(null);
        selection = [];
        refreshAll();
    }

    /* ───────────────────────── commands ───────────────────────── */

    const commands = {
        'uml.new-document': () => confirmDiscard(() => {
            openDocument(createEmptyDocument({ name: t('untitled'), diagramType: 'class', diagramName: defaults.diagrams.class.name }));
        }),
        'uml.import-file': async (_ctx, files) => {
            const file = Array.isArray(files) ? files[0] : files;
            if (!file) return;
            try {
                const parsed = parseDocument(await file.text());
                if (parsed.format !== FORMAT) { notify.error(t('msg.notUml')); return; }
                confirmDiscard(() => openDocument(parsed, { markDirty: false }));
            } catch (error) {
                notify.error(t('json.parseError', { message: error.message }));
            }
        },
        'uml.save': () => save(),
        'uml.save-as': () => save({ asNew: true }),
        // returns the load promise so scripted callers (browser smoke) can await it; the tool renderer ignores it
        'uml.open-sample': (ctx, value) => {
            if (!value) return undefined;
            ctx?.component?.setValue?.(null);
            return new Promise((resolve) => {
                if (!dirty) { loadSample(value).then(resolve); return; }
                ModalPanel.confirm({
                    message: t('docs.unsaved'), confirmText: t('docs.discard'), cancelText: t('docs.keep'),
                    onConfirm: () => loadSample(value).then(resolve),
                    onCancel: () => resolve(),
                });
            });
        },
        'uml.switch-diagram': (_ctx, value) => switchDiagram(value),
        'uml.add-diagram': (ctx, value) => {
            const type = String(value || '').split('/').pop();          // "family/type" or "category/type" from the menu, or a bare type
            if (!type || !doc) return;
            ctx?.component?.setValue?.(null);
            let created = null;
            const ok = edit(() => { created = addDiagram(doc, type, { rules, defaults }); });
            if (ok) {
                switchDiagram(created.id);
                notify.success(t('msg.diagramAdded', { name: getDiagram(doc, created.id).name }));
            }
        },
        'uml.remove-diagram': () => {
            const d = currentDiagram();
            if (!d) return;
            if (doc.diagrams.length <= 1) { notify.warning(t('msg.lastDiagram')); return; }
            ModalPanel.confirm({
                message: t('msg.confirmRemoveDiagram', { name: d.name || d.id }),
                onConfirm: () => {
                    if (edit(() => { removeDiagram(doc, d.id, { purge: true }); canvas.setDocument(doc, { keepView: true }); })) {
                        canvas.fitToContent();
                        refreshAll();
                    }
                },
            });
        },
        'uml.set-language': (_ctx, lang) => {
            if (!lang || lang === Locale.getLang()) return;
            storeLanguage(storage, lang);
            flushAutosave();
            window.location.reload();
        },

        'uml.undo': () => {
            const previous = history.undo(doc);
            if (previous) replaceDocument(previous);
        },
        'uml.redo': () => {
            const next = history.redo(doc);
            if (next) replaceDocument(next);
        },
        'uml.delete': () => canvas?.deleteSelection(),
        'uml.copy': () => {
            const clip = canvas?.copySelection();      // onCopy (below) says what was taken, for the button and Ctrl+C alike
            if (!clip) notify.warning(t('msg.nothingToCopy'));
            return clip;
        },
        'uml.cut': () => canvas?.cutSelection(),
        'uml.paste': () => {
            if (!canvas?.isEditable()) return null;
            if (!canvas.readClipboard()) { notify.warning(t('msg.nothingToPaste')); return null; }
            return canvas.paste();
        },
        'uml.duplicate': () => canvas?.duplicateSelection(),
        // the Arrange menu: align / distribute the selected nodes, or act on the selected connectors
        'uml.arrange': (ctx, how) => {
            if (!how || !canvas) return null;
            ctx?.component?.setValue?.(null);
            if (!canvas.isEditable()) { notify.warning(t('palette.readonly')); return null; }
            if (how === 'reverse' || how === 'reset') {
                if (!canvas.getSelection().some((id) => createIndex(doc).relations.has(id))) { notify.warning(t('msg.selectConnector')); return null; }
                return how === 'reverse' ? canvas.reverseEdges() : canvas.resetEdges();
            }
            if (ORDER_ACTIONS.has(how)) {
                if (!canvas.getSelection().length) { notify.warning(t('msg.selectFirst')); return null; }
                return canvas.reorder(how);
            }
            if (how === 'group' || how === 'ungroup') {
                const nodes = new Set((currentDiagram()?.nodes || []).map((view) => view.ref));
                const chosen = canvas.getSelection().filter((id) => nodes.has(id));
                if (!chosen.length) { notify.warning(t('msg.selectTwo')); return null; }
                if (how === 'group') {
                    const made = canvas.groupSelection();      // a refusal (one node, one group already) is explained by onReject
                    if (made) notify.success(t('msg.grouped', { count: canvas.getSelection().length }));
                    return made;
                }
                const gone = canvas.ungroupSelection();
                if (gone && gone.length) notify.info(t('msg.ungrouped')); else notify.warning(t('msg.notGrouped'));
                return gone;
            }
            const moved = canvas.arrange(how);
            if (moved === null) notify.warning(t(how === 'horizontal' || how === 'vertical' ? 'msg.selectThree' : 'msg.selectTwo'));
            return moved;
        },
        'uml.auto-layout': () => {
            const d = currentDiagram();
            if (!d || !canvas.isEditable()) return;
            if (!canAutoLayout(d, rules)) { notify.info(t('msg.layoutUnsupported')); return; }
            // auto layout moves every node: it must not move what a locked layer is meant to keep in place
            if ((d.layers || []).some((layer) => layer.locked === true && layerItems(doc, d.id, layer.id).length)) { notify.warning(t('layers.blockedLayout')); return; }
            if (edit(() => autoLayout(doc, d.id, { notation, rules, measurer: canvas._measurer, grid: canvas.gridSize() || 10 }))) {
                canvas.fitToContent();
                notify.success(t('msg.layoutDone'));
            }
        },
        'uml.fit': () => { canvas?.fitToContent(); refreshStatus(); },
        'uml.zoom-in': () => { canvas?.zoomBy(1.25); },
        'uml.zoom-out': () => { canvas?.zoomBy(1 / 1.25); },
        'uml.toggle-grid': (_ctx, checked) => { canvas?.setShowGrid(!!checked); setState('uml.showGrid', !!checked); },
        'uml.toggle-snap': (_ctx, checked) => { canvas?.setSnap(!!checked); setState('uml.snap', !!checked); },
        'uml.toggle-frame': (_ctx, checked) => {
            const d = currentDiagram();
            if (!d) return;
            if (!canvas.isEditable()) { canvas.setShowFrame(!!checked); setState('uml.showFrame', !!checked); return; }
            edit(() => updateDiagram(doc, d.id, { frame: { ...(d.frame || {}), show: !!checked } }));
        },
        'uml.toggle-dark': (_ctx, checked) => {
            root.setAttribute('data-theme', checked ? 'dark' : '');
            setState('uml.dark', !!checked);
        },
        'uml.toggle-sticky': (_ctx, checked) => {
            setState('uml.stickyTool', !!checked);
            const tool = canvas.getTool();
            if (tool.type !== 'select') canvas.setTool({ ...tool, sticky: !!checked }, { silent: true });
        },

        'uml.pick-tool': (_ctx, item) => {
            const id = item?.id;
            const d = currentDiagram();
            if (!id || !d) return;
            if (id === TOOL_SELECT || id === getState('activeTool') || !canvas.isEditable()) {
                canvas.setTool({ type: 'select' });
                return;
            }
            const sticky = getState('stickyTool');
            if (id.startsWith('shape:')) {
                // a custom shape: the tool carries its definition, which becomes part of the document when it is placed
                const definition = findShape(id.slice(6));
                if (definition) canvas.setTool({ type: 'add', kind: 'shape', placement: 'node', props: { shape: definition.id }, define: cloneJson(definition), sticky });
                return;
            }
            if (id.startsWith('relation:')) { canvas.setTool({ type: 'connect', kind: id.slice(9), sticky }); return; }
            if (id.startsWith('message:')) { canvas.setTool({ type: 'message', messageKind: id.slice(8), sticky }); return; }
            const entry = paletteFor(d.type, { rules }).elements.find((e) => e.tool === id);
            if (entry) canvas.setTool({ type: 'add', kind: entry.kind, placement: entry.placement, ...(entry.props ? { props: entry.props } : {}), sticky });
        },

        'uml.side-tab': (_ctx, tabId) => {
            activeTab = typeof tabId === 'string' ? tabId : (tabId?.tabId ?? activeTab);
            if (activeTab === 'json') refreshJson();
            if (activeTab === 'code') refreshCode();
            if (activeTab === 'docs') refreshDocs();
            if (activeTab === 'find') runFind({ keep: getState('findActive') });
        },

        // ── layers (the Layers tab) ──
        'uml.pick-layer': (_ctx, item) => {
            const d = currentDiagram();
            if (!d || !item?.id) return;
            activeLayers.set(d.id, item.id);
            refreshLayers();
        },
        'uml.add-layer': () => {
            const d = currentDiagram();
            if (!d) return null;
            if (!canvas.isEditable()) { notify.warning(t('palette.readonly')); return null; }
            let made = null;
            if (!edit(() => { made = addLayer(doc, d.id, { defaults }); })) return null;
            activeLayers.set(d.id, made.id);
            refreshLayers();
            notify.success(t('layers.added', { name: d.layers.find((layer) => layer.id === made.id)?.name || made.id }));
            return made.id;
        },
        'uml.remove-layer': () => {
            const d = currentDiagram();
            const id = activeLayerId();
            if (!d || !id || !canvas.isEditable()) return null;
            const name = d.layers.find((layer) => layer.id === id)?.name || id;
            let moved = [];
            if (!edit(() => { moved = removeLayer(doc, d.id, id); })) return null;
            activeLayers.delete(d.id);
            refreshLayers();
            notify.info(t('layers.removed', { name, count: moved.length }));
            return moved;
        },
        'uml.layer-up': () => shiftLayer(1),
        'uml.layer-down': () => shiftLayer(-1),
        'uml.toggle-layer-visible': (_ctx, checked) => patchLayer({ visible: !!checked }),
        'uml.toggle-layer-locked': (_ctx, checked) => patchLayer({ locked: !!checked }),
        'uml.rename-layer': () => patchLayer({ name: String(renderer.getComponent('layer-name')?.getValue?.() ?? '') }),
        'uml.assign-layer': () => {
            const d = currentDiagram();
            const id = activeLayerId();
            if (!d || !id || !canvas.isEditable()) return null;
            const name = d.layers.find((layer) => layer.id === id)?.name || id;
            if (!canvas.getSelection().length) { notify.warning(t('layers.nothingToAssign')); return null; }
            const changed = canvas.moveSelectionToLayer(id);        // a hidden / locked target is refused by the canvas (onReject)
            if (changed && changed.length) notify.success(t('layers.assigned', { count: changed.length, name }));
            else if (changed) notify.info(t('layers.alreadyThere', { name }));
            return changed;
        },
        'uml.select-layer': () => {
            const d = currentDiagram();
            const id = activeLayerId();
            if (!d || !id) return null;
            const layer = d.layers.find((l) => l.id === id);
            if (layer.visible === false || layer.locked === true) { notify.warning(t('layers.noneSelectable', { name: layer.name || id })); return null; }
            const ids = layerItems(doc, d.id, id);
            canvas.setSelection(ids);
            return ids;
        },

        // ── find and replace (the Find tab) ──
        'uml.find': () => runFind(),
        'uml.find-case': (_ctx, checked) => { setState('uml.findCase', !!checked); runFind(); },
        'uml.find-word': (_ctx, checked) => { setState('uml.findWord', !!checked); runFind(); },
        'uml.find-here': (_ctx, checked) => { setState('uml.findHere', !!checked); runFind(); },
        'uml.find-pick': (_ctx, row) => {
            const i = getState('findResults').findIndex((r) => r.id === row?.id);
            const match = i >= 0 ? findMatches[i] : null;
            if (!match) return false;
            setState('uml.findActive', row.id);
            setState('uml.cannotReplace', false);
            if (match.itemType === 'diagram') { switchDiagram(match.itemId); return true; }
            return showItem(match.itemId, getState('findHere') ? canvas.getDiagramId() : null);
        },
        'uml.replace-one': () => {
            const i = getState('findResults').findIndex((r) => r.id === getState('findActive'));
            if (i < 0 || !findMatches[i]) { notify.warning(t('find.pickFirst')); return 0; }
            return replaceMatches([findMatches[i]]);
        },
        'uml.replace-all': () => replaceMatches(findMatches),

        // ── the shape library ──
        'uml.shape-library': () => openShapeLibrary(),

        // ── PlantUML / Mermaid import ──
        'uml.import-diagrams': async (_ctx, files) => {
            const list = (Array.isArray(files) ? files : [files]).filter(Boolean);
            const sources = [];
            for (const file of list) {
                try { sources.push({ name: file.name, text: await file.text() }); } catch (error) { notify.error(t('msg.loadFailed', { message: error.message })); }
            }
            return importDiagramFiles(sources);
        },
        'uml.outline-select': (_ctx, node) => {
            const id = node?.id || '';
            if (id.startsWith('d:')) { switchDiagram(id.slice(2)); return; }
            if (!id.startsWith('i:')) return;
            const [itemId, diagramId] = id.slice(2).split('@');
            showItem(itemId, diagramId || null);
        },
        'uml.issue-select': (_ctx, issue) => {
            const id = issue?.source?.id;
            if (id) showItem(id);
        },
        'uml.refresh-json': () => refreshJson(),
        'uml.apply-json': () => {
            const text = renderer.getComponent('json-text')?.getValue?.() ?? '';
            let parsed;
            try {
                parsed = parseDocument(text);
            } catch (error) {
                notify.error(t('json.parseError', { message: error.message }));
                return false;
            }
            const { valid, issues } = validate(parsed);
            if (!valid) {
                const errors = issues.filter((i) => i.severity === 'error');
                notify.error(t('msg.invalidDoc', { count: errors.length, message: `${errors[0].path || ''} ${errors[0].message}`.trim() }));
                return false;
            }
            if (JSON.stringify(parsed) === JSON.stringify(doc)) return true;
            history.snapshot(doc);
            replaceDocument(parsed);
            notify.success(t('json.applied'));
            return true;
        },

        'uml.set-storage': async (_ctx, value) => {
            if (value === 'api' && !(await probeBackend())) {
                notify.warning(t('docs.offline'));
                setState('uml.storage', 'local');
            } else {
                setState('uml.storage', value === 'api' ? 'api' : 'local');
            }
            await refreshDocs();
        },
        'uml.refresh-docs': async () => { await probeBackend(); await refreshDocs(); },
        'uml.open-stored': (_ctx, item) => {
            if (!item?.id) return undefined;
            pendingStored = item.id;
            setState('uml.activeDoc', String(item.id));
            return new Promise((resolve) => {
                const load = async () => {
                    try {
                        const target = adapter();
                        const stored = await target.load(target.kind === 'api' ? Number(item.id) : item.id);
                        openDocument(parseDocument(JSON.stringify(stored.content)), {
                            stored: { kind: target.kind, id: stored.id, name: stored.name, version: stored.version },
                        });
                        notify.success(t('docs.loaded', { name: stored.name }));
                    } catch (error) {
                        notify.error(t('msg.loadFailed', { message: error.message }));
                    }
                    resolve();
                };
                if (!dirty) { load(); return; }
                ModalPanel.confirm({
                    message: t('docs.unsaved'), confirmText: t('docs.discard'), cancelText: t('docs.keep'),
                    onConfirm: load, onCancel: () => resolve(),
                });
            });
        },
        'uml.remove-stored': () => {
            const id = getState('activeDoc') ?? pendingStored;
            const row = getState('docs').find((r) => r.id === String(id));
            if (!row) return;
            ModalPanel.confirm({
                message: t('docs.confirmRemove', { name: row.primary }),
                onConfirm: async () => {
                    try {
                        const target = adapter();
                        await target.remove(target.kind === 'api' ? Number(row.id) : row.id);
                        if (record && record.kind === target.kind && String(record.id) === row.id) record = null;
                        notify.success(t('docs.removed', { name: row.primary }));
                    } catch (error) {
                        notify.error(t('msg.loadFailed', { message: error.message }));
                    }
                    await refreshDocs();
                },
            });
        },

        'uml.set-code-language': (ctx, value) => {
            const sql = sqlMode();
            if (!value) { ctx?.component?.setValue?.(sql ? codeOptions.dialect : codeOptions.language); return; }    // there is always a language
            if (sql) { if (sqlDialectIds.includes(value) && value !== codeOptions.dialect) setCodeOptions({ dialect: value }); return; }
            if (codeLanguageIds.includes(value) && value !== codeOptions.language) setCodeOptions({ language: value });
        },
        'uml.code-options': () => openCodeOptions(),
        'uml.export-code': async () => {
            if (!doc) return;
            if (sqlMode()) {
                const out = generatedSql();
                if (!out.model.tables.length) { notify.warning(t('sql.empty')); return; }
                downloadBlob(new Blob([out.text], { type: 'application/sql' }), `${safeFileName(doc.meta?.name, 'document')}-${out.dialect.id}.sql`);
                notify.success(t('msg.exported', { what: out.dialect.label }));
                return;
            }
            const { lang, files } = generatedFiles();
            if (!files.length) { notify.warning(t('code.empty')); return; }
            downloadBlob(await sourceZip(files), `${safeFileName(doc.meta?.name, 'document')}-${lang.id}.zip`);
            notify.success(t('msg.exported', { what: lang.label }));
        },
        'uml.import-code': async (_ctx, files) => {
            const list = (Array.isArray(files) ? files : [files]).filter(Boolean);
            const sql = list.filter((file) => isSqlPath(dialects, file.name));
            const others = list.filter((file) => !sql.includes(file));
            let result = null;
            if (sql.length) result = await importSqlSources(await Promise.all(sql.map(async (file) => ({ name: file.name, text: await file.text() }))));
            if (others.length || !sql.length) result = await importSources(await readSourceFiles(others, languages));
            return result;
        },
        'uml.import-code-folder': async () => {
            if (sqlMode()) { notify.info(t('sql.noFolder')); return null; }
            const folder = await chooseFolder('read');
            return folder ? importSources(folder.files) : null;
        },
        'uml.sync-code': () => {
            if (sqlMode()) { notify.info(t('sql.noFolder')); return null; }
            return syncFolder();
        },

        'uml.export-json': () => {
            if (!doc) return;
            downloadBlob(documentBlob(doc), documentFileName(doc));
            notify.success(t('msg.exported', { what: 'JSON' }));
        },
        'uml.export-options': () => openExportOptions(),
        'uml.save-file': async () => {
            if (!doc) return;
            if (!canSaveToFile()) {
                // no File System Access API here: the file goes to the downloads folder instead
                downloadBlob(documentBlob(doc), documentFileName(doc));
                notify.success(t('msg.exported', { what: 'JSON' }));
                return;
            }
            try {
                if (!fileHandle) fileHandle = await pickSaveFile(doc);
                await writeDocumentTo(fileHandle, doc);
                setDirty(false);
                flushAutosave();
                refreshStatus();
                notify.success(t('file.saved', { name: fileHandle.name }));
            } catch (error) {
                if (error?.name === 'AbortError') return;   // the user closed the picker
                fileHandle = null;
                notify.error(t('file.failed', { message: error.message }));
            }
        },
        'uml.export-png': async () => {
            const blob = doc ? await canvas.exportPNGBlob(imageOptions(exportOptions)) : null;
            if (!blob) { notify.warning(t('msg.nothingToExport')); return; }
            downloadBlob(blob, diagramFileName(doc, currentDiagram(), `@${exportOptions.scale}x.png`));
            notify.success(t('msg.exported', { what: 'PNG' }));
        },
        'uml.copy-png': async () => {
            const blob = doc ? await canvas.exportPNGBlob(imageOptions(exportOptions)) : null;
            if (!blob) { notify.warning(t('msg.nothingToExport')); return; }
            try {
                await copyImage(blob);
                notify.success(t('msg.copied'));
            } catch (error) {
                notify.error(t('msg.copyFailed', { message: error.message }));
            }
        },
        'uml.export-pdf': async () => {
            const d = currentDiagram();
            if (!d) { notify.warning(t('msg.nothingToExport')); return; }
            await printDiagram({
                canvas, doc, diagram: d, slot: renderer.getHost('print-slot'), options: exportOptions,
                subtitle: `${d.name || d.id} · ${t(`diagramType.${d.type}`)}`,
            });
        },
        'uml.export-zip': async () => {
            if (!doc) return;
            const blob = await buildZip(doc, canvas, exportOptions);
            downloadBlob(blob, documentFileName(doc).replace(/\.uml\.json$/, '.zip'));
            notify.success(t('msg.exported', { what: 'ZIP' }));
        },
    };

    /* ───────────────────────── keyboard (outside the canvas) ───────────────────────── */

    function onKeyDown(e) {
        if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
        const tag = e.target?.tagName;
        const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable;
        const key = e.key.toLowerCase();
        if (key === 's') { e.preventDefault(); commands['uml.save'](); return; }
        if (key === 'f' || key === 'h') { e.preventDefault(); openFind(); return; }      // find / replace: the Find tab
        if (typing) return;
        if (key === 'z' && !e.shiftKey) { e.preventDefault(); commands['uml.undo'](); }
        else if (key === 'y' || (key === 'z' && e.shiftKey)) { e.preventDefault(); commands['uml.redo'](); }
    }

    return {
        state,
        commands,
        async prepare() { return state; },
        async attachRenderer(toolRenderer) {
            renderer = toolRenderer;
            canvas = renderer.getComponent('canvas');
            if (!canvas) throw new Error('uml-studio.page.json must define the "canvas" UmlDiagram component.');
            canvas.setNotation(notation);
            Object.assign(canvas.options, {
                rules,
                defaults,
                onSelect: (ids) => {
                    selection = ids;
                    setState('uml.outlineActive', ids.length === 1 ? `i:${ids[0]}@${canvas.getDiagramId()}` : `d:${canvas.getDiagramId()}`);
                    refreshStatus();
                    refreshProps();
                    if (activeTab === 'code') refreshCode();
                },
                // copies are kept per browser, so they can be pasted into another document, tab or session
                clipboard: {
                    read: () => { try { return JSON.parse(storage?.getItem(CLIPBOARD_KEY) || 'null'); } catch { return null; } },
                    write: (clip) => { try { storage?.setItem(CLIPBOARD_KEY, JSON.stringify(clip)); } catch { /* too large or blocked: pasting still works here */ } },
                },
                onCopy: (clip) => { notify.info(t('msg.copiedItems', { count: clip.elements.length })); refreshStatus(); },
                onBeforeChange: () => beginEdit(),
                onChange: (_doc, change) => {
                    if (change?.type === 'cancel') { rollbackEdit(); return; }
                    // `amend` follows an edit that was already accepted (nesting a freshly added node)
                    if (change?.amend || acceptEdit()) afterEdit();
                },
                onReject: reject,
                onToolChange: (tool) => setState('uml.activeTool', toolId(tool)),
                onActivate: () => renderer.getComponent('side')?.activateTab?.('props'),
                onViewChange: () => refreshStatus(),
            });
            window.addEventListener('keydown', onKeyDown);
            window.addEventListener('beforeunload', flushAutosave);
            probeBackend().then((online) => { if (online) refreshDocs(); });

            const saved = local.readAutosave();
            // (what was being worked on before the rename is restored as well: upgradeDocument reads the former format id)
            if (saved?.content && upgradeDocument(saved.content).format === FORMAT) {
                openDocument(saved.content, { stored: saved.record || null, markDirty: !!saved.dirty, quiet: true });
                if (saved.diagramId && getDiagram(doc, saved.diagramId)) switchDiagram(saved.diagramId);
                if (saved.dirty) notify.info(t('docs.restored'));
                return;
            }
            await loadSample(SAMPLES[0]);
        },
        destroy() {
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('beforeunload', flushAutosave);
            if (autosaveTimer) clearTimeout(autosaveTimer);
            destroyForm();
        },
        getDocument() { return doc; },
        getCanvas() { return canvas; },
        /** Scripted use (tests): open a sample / document without the unsaved-changes prompt. */
        loadSample,
        openDocument,
        getSelection: () => [...selection],
        dismissNotifications: () => Notification.closeAll(),
        getExportOptions: () => ({ ...exportOptions }),
        setExportOptions,
        getCodeOptions: () => ({ ...codeOptions }),
        setCodeOptions,
        /** Scripted use (tests): merge [{ path, text, language }] into the model, as the import commands do. */
        importSources,
        getSyncDialog: () => syncDialog,
        /** Scripted use (tests): the shape library, the open library dialog, the Find tab's matches. */
        getShapeLibrary: () => shapeLibrary.map(cloneJson),
        setShapeLibrary: (shapes) => saveLibrary((shapes || []).map(cloneJson)),
        getLibraryDialog: () => libraryDialog,
        /** Scripted use (tests): import [{ name, text }] as the toolbar button does; the open report dialog. */
        importDiagramFiles,
        importSqlSources,
        getImportDialog: () => importDialog,
        openShapeLibrary,
        getFindMatches: () => findMatches.map((match) => ({ ...match })),
        runFind,
        getActiveLayer: () => activeLayerId(),
        getRecord: () => (record ? { ...record } : null),
        getHistory() { return history; },
        isDirty() { return dirty; },
        whenFormReady: () => refreshProps(),
    };
}
