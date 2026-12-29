// Studio logic that needs no DOM: undo history, storage adapters, property-form codecs, JSON definitions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../../src/frontend/studio/history.js';
import { LocalStorageAdapter, ApiStorageAdapter, StorageConflictError, StorageError } from '../../src/frontend/studio/storage.js';
import { CODECS, fieldNamesFor, buildFormDefinition, readValues, buildPatches, applyDocumentPatch } from '../../src/frontend/studio/form-codec.js';
import { EXPORT_DEFAULTS, normalizeExportOptions, imageOptions, safeFileName } from '../../src/frontend/studio/export-options.js';
import { addElement, updateItem, updateView, updateDiagram } from '../../src/frontend/uml/model/edit.js';
import { findText } from '../../src/frontend/uml/model/find.js';
import { createEmptyDocument, createIndex } from '../../src/frontend/uml/model/document.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { root, schema, rules, notation, defaults, readJson, sample, SAMPLE_NAMES } from './helpers.mjs';

const forms = readJson('src/frontend/studio/uml-element-forms.json');
const page = readJson('src/frontend/uml-studio.page.json');

/* ───────────────────────── history ───────────────────────── */

test('History: snapshot / undo / redo / discard, limit and redo invalidation', () => {
    const h = new History({ limit: 3 });
    let doc = { n: 0 };
    assert.equal(h.canUndo, false);
    assert.equal(h.undo(doc), null);
    for (let i = 1; i <= 5; i += 1) { h.snapshot(doc); doc = { n: i }; }
    assert.equal(h.size, 3, 'oldest snapshots fall off');
    assert.equal(h.snapshot(doc), true);
    assert.equal(h.snapshot(doc), false, 'an identical snapshot is not stored twice');
    assert.deepEqual(h.discard(), { n: 5 });
    doc = h.undo(doc);
    assert.deepEqual(doc, { n: 4 });
    assert.equal(h.canRedo, true);
    doc = h.redo(doc);
    assert.deepEqual(doc, { n: 5 });
    doc = h.undo(doc);
    h.snapshot(doc);
    assert.equal(h.canRedo, false, 'a new edit clears redo');
    h.clear();
    assert.equal(h.canUndo || h.canRedo, false);
});

test('History: an edit that was abandoned leaves undo and redo as they were', () => {
    const h = new History({ limit: 2 });
    h.snapshot({ n: 1 });
    h.snapshot({ n: 2 });
    let doc = h.undo({ n: 3 });
    assert.deepEqual([doc, h.size, h.canRedo], [{ n: 2 }, 1, true]);
    h.snapshot(doc);                                                  // an import that finds nothing it can add, for example
    assert.equal(h.canRedo, false);
    assert.deepEqual([h.discard(), h.size, h.canRedo], [{ n: 2 }, 1, true]);
    doc = h.redo(doc);
    assert.deepEqual(doc, { n: 3 });
    // the oldest snapshot that made room for it comes back too
    h.snapshot(doc);
    h.discard();
    assert.deepEqual([h.undo(doc), h.undo({ n: 2 }), h.undo({ n: 1 })], [{ n: 2 }, { n: 1 }, null]);
    // an edit that was accepted is not taken back by the next one that is abandoned
    const kept = new History();
    kept.snapshot({ n: 1 });
    kept.undo({ n: 2 });
    kept.snapshot({ n: 1 });
    kept.snapshot({ n: 5 });
    kept.discard();
    assert.equal(kept.canRedo, false);
});

/* ───────────────────────── storage ───────────────────────── */

function memoryStorage() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(k, String(v)); },
        removeItem: (k) => { map.delete(k); },
        get size() { return map.size; },
    };
}

test('LocalStorageAdapter: save / list / load / version conflict / remove / autosave', async () => {
    const store = new LocalStorageAdapter(memoryStorage());
    assert.equal(await store.available(), true);
    assert.deepEqual(await store.list(), []);
    const doc = sample('class-diagram');
    const a = await store.save({ name: 'Order', content: doc });
    assert.deepEqual([a.id, a.name, a.version], ['local-1', 'Order', 1]);
    const b = await store.save({ name: 'Other', content: sample('usecase-diagram') });
    assert.equal(b.id, 'local-2');
    assert.equal((await store.list()).length, 2);
    assert.deepEqual((await store.load('local-1')).content, doc);

    const a2 = await store.save({ id: a.id, name: 'Order v2', content: doc, version: 1 });
    assert.deepEqual([a2.version, a2.name], [2, 'Order v2']);
    await assert.rejects(store.save({ id: a.id, name: 'stale', content: doc, version: 1 }), StorageConflictError);
    await assert.rejects(store.save({ id: 'local-99', name: 'x', content: doc }), StorageError);
    await assert.rejects(store.load('local-99'), (e) => e instanceof StorageError && e.status === 404);

    await store.remove('local-1');
    assert.deepEqual((await store.list()).map((r) => r.id), ['local-2']);
    await assert.rejects(store.remove('local-1'), StorageError);
    assert.equal((await store.save({ name: 'New', content: doc })).id, 'local-3', 'ids are never reused while taken');

    assert.equal(store.readAutosave(), null);
    assert.equal(store.writeAutosave({ content: doc, recordId: 'local-2' }), true);
    assert.equal(store.readAutosave().recordId, 'local-2');
    store.clearAutosave();
    assert.equal(store.readAutosave(), null);
});

test('LocalStorageAdapter survives a corrupt index and a full storage', async () => {
    const raw = memoryStorage();
    raw.setItem('uml4agent.index', '{not json');
    const store = new LocalStorageAdapter(raw);
    assert.deepEqual(await store.list(), []);
    const full = { getItem: () => null, setItem: () => { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }, removeItem: () => {} };
    await assert.rejects(new LocalStorageAdapter(full).save({ name: 'x', content: {} }), /QuotaExceededError/);
    assert.equal(new LocalStorageAdapter(full).writeAutosave({ content: {} }), false);
});

test('ApiStorageAdapter speaks the backend contract (paths, verbs, 409, offline)', async () => {
    const calls = [];
    const db = new Map();
    let nextId = 1;
    const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
    const fetchStub = async (url, init = {}) => {
        const method = init.method || 'GET';
        calls.push(`${method} ${url}`);
        const body = init.body ? JSON.parse(init.body) : null;
        if (url === '/health') return json(200, { status: 'ok' });
        const m = /^\/api\/documents(?:\/(\d+))?$/.exec(url);
        if (!m) return json(404, null);
        const id = m[1] ? Number(m[1]) : null;
        if (method === 'GET' && id === null) return json(200, [...db.values()].map(({ content, ...rest }) => rest));
        if (method === 'POST') {
            const rec = { id: nextId, name: body.name, version: 1, updatedAt: '2026-11-18T00:00:00Z', content: body.content };
            db.set(nextId, rec); nextId += 1;
            return json(201, rec);
        }
        const rec = db.get(id);
        if (!rec) return json(404, null);
        if (method === 'GET') return json(200, rec);
        if (method === 'PUT') {
            if (body.version !== null && body.version !== rec.version) return json(409, { error: `Document version is ${rec.version}, request expected ${body.version}.` });
            rec.version += 1; rec.name = body.name; rec.content = body.content;
            return json(200, rec);
        }
        if (method === 'DELETE') { db.delete(id); return { status: 204, ok: true, json: async () => { throw new Error('no body'); } }; }
        return json(405, null);
    };
    const api = new ApiStorageAdapter({ fetch: fetchStub });
    assert.equal(await api.available(), true);
    const doc = sample('class-diagram');
    const a = await api.save({ name: 'Order', content: doc });
    assert.deepEqual([a.id, a.version], [1, 1]);
    assert.deepEqual((await api.list()).map((r) => r.name), ['Order']);
    assert.deepEqual((await api.load(1)).content, doc);
    assert.equal((await api.save({ id: 1, name: 'Order', content: doc, version: 1 })).version, 2);
    await assert.rejects(api.save({ id: 1, name: 'Order', content: doc, version: 1 }), (e) => e instanceof StorageConflictError && /version is 2/.test(e.message));
    await api.remove(1);
    await assert.rejects(api.load(1), (e) => e instanceof StorageError && e.status === 404);
    assert.deepEqual(calls, [
        'GET /health', 'POST /api/documents', 'GET /api/documents', 'GET /api/documents/1', 'PUT /api/documents/1',
        'PUT /api/documents/1', 'DELETE /api/documents/1', 'GET /api/documents/1',
    ]);

    const offline = new ApiStorageAdapter({ baseUrl: 'http://127.0.0.1:1/', fetch: async () => { throw new TypeError('fetch failed'); } });
    assert.equal(await offline.available(), false);
    await assert.rejects(offline.list(), /Backend unreachable/);
});

/* ───────────────────────── property forms ───────────────────────── */

test('uml-element-forms.json: every listed field exists, every kind is a real kind, every codec is implemented', () => {
    const elementKinds = new Set(schema.$defs.elementKind.enum);
    const relationKinds = new Set(schema.$defs.relationKind.enum);
    const diagramTypes = new Set(schema.$defs.diagramType.enum);
    const check = (table, kinds, label) => {
        for (const [key, names] of Object.entries(table)) {
            const [kind, type] = key.split('@');
            if (kind !== 'default') assert.ok(kinds.has(kind), `${label}: unknown kind "${kind}"`);
            if (type) assert.ok(diagramTypes.has(type), `${label}: unknown diagram type "${type}"`);
            for (const name of names) assert.ok(forms.fields[name], `${label}.${key}: unknown field "${name}"`);
            assert.equal(new Set(names).size, names.length, `${label}.${key}: duplicate field`);
        }
    };
    check(forms.elements, elementKinds, 'elements');
    check(forms.relations, relationKinds, 'relations');
    check(forms.diagram, diagramTypes, 'diagram');
    for (const [name, def] of Object.entries(forms.fields)) {
        assert.ok(['text', 'memo', 'select', 'toggle', 'number'].includes(def.fieldType), `${name}: fieldType ${def.fieldType}`);
        assert.ok(def.label?.startsWith('i18n:umlStudio.field.'), `${name}: label is an i18n key`);
        if (def.codec) assert.ok(CODECS[def.codec], `${name}: codec "${def.codec}" is implemented`);
        if (def.target) assert.ok(['item', 'view', 'diagram', 'document', 'export', 'code'].includes(def.target), `${name}: target`);
        if (def.fieldType === 'select') assert.ok(def.options.length >= 2, `${name}: select has options`);
        // (the scaffold's number field takes 0 … 100 where no limits are stated, and whole numbers only: other numbers are typed as text)
        if (def.fieldType === 'number') assert.ok(Number.isInteger(def.validation?.min) && Number.isInteger(def.validation?.max), `${name}: a number field states its limits`);
        if (def.codec === 'decimal') assert.equal(def.fieldType, 'text', `${name}: a number with decimals or of any size is typed as text`);
    }
    for (const list of ['export', 'code']) {
        for (const name of forms[list]) assert.equal(forms.fields[name]?.target, list, `${list}.${name} edits the ${list} settings`);
    }
    assert.deepEqual(forms.fields.operator.options.map((o) => o.value), schema.$defs.fragmentOperator.enum);
    assert.deepEqual(forms.fields.messageKind.options.map((o) => o.value), schema.$defs.messageKind.enum);
});

test('a number typed as text keeps to the limits of its field, also when it has only one of them; no choice is no number', () => {
    const { decimal, numberChoice } = CODECS;
    const typed = (text, range) => decimal.toModel(text, { range }).value;
    assert.deepEqual([typed('-5', [0, null]), typed('250.5', [0, null]), typed('7', [null, 5]), typed('-7', [null, 5]), typed('2', [0, 1]), typed('-2', [0, 1]), typed('0.25', [0, 1])], [0, 250.5, 5, -7, 1, 0, 0.25]);
    assert.equal(typed('-5', undefined), -5);
    assert.equal(decimal.toModel('many', { range: [0, null] }).bad[0].text, 'many');
    const none = decimal.toModel('', {}).value;
    assert.deepEqual([numberChoice.toModel('').value, numberChoice.toModel(null).value, numberChoice.toModel('3').value, numberChoice.toModel('0').value], [none, none, 3, 0]);
});

test('fieldNamesFor picks kind@diagramType, then kind, then default; the definition carries no Studio-only keys', () => {
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'message', diagramType: 'timing' }), ['label', 'time', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'message', diagramType: 'sequence' }),
        ['label', 'messageKind', 'sourceGate', 'targetGate', 'timeConstraint', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'durationConstraint', diagramType: 'timing' }), ['condition', 'time', 'duration', 'covered', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'durationConstraint', diagramType: 'sequence' }), ['condition', 'covered', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'package', diagramType: 'class' }), forms.elements.default);
    assert.deepEqual(fieldNamesFor(forms, { type: 'relation', kind: 'generalization', diagramType: 'class' }), forms.relations.default);
    assert.deepEqual(fieldNamesFor(forms, { type: 'diagram', diagramType: 'timing' }), forms.diagram.timing);
    assert.deepEqual(fieldNamesFor(forms, { type: 'diagram', diagramType: 'class' }), forms.diagram.default);

    const names = fieldNamesFor(forms, { type: 'relation', kind: 'association', diagramType: 'class' });
    const def = buildFormDefinition(forms, names);
    assert.equal(def.fields.length, names.length);
    def.fields.forEach((f, i) => {
        assert.equal(f.formRow, i + 1, 'one field per row');
        for (const key of ['path', 'codec', 'target', 'default']) assert.equal(key in f, false, `${f.fieldName} carries no "${key}"`);
        assert.ok(f.fieldName && f.fieldType && f.label);
    });
    assert.ok(buildFormDefinition(forms, names, { readonly: true }).fields.every((f) => f.isReadonly === true));
    // the form component of the scaffold has a Chinese placeholder for lists: every list brings one from the locale
    const everything = buildFormDefinition(forms, Object.keys(forms.fields)).fields.filter((f) => f.fieldType === 'select');
    assert.ok(everything.length > 30);
    for (const field of everything) assert.match(field.placeholder, /^i18n:umlStudio\./, field.fieldName);
});

test('reading every item of every sample and writing it back unchanged is a no-op', () => {
    for (const name of SAMPLE_NAMES) {
        const doc = sample(name);
        const diagram = doc.diagrams[0];
        const before = JSON.stringify(doc.model);
        const items = [
            ...doc.model.elements.map((item) => ({ item, type: 'element' })),
            ...doc.model.relations.map((item) => ({ item, type: 'relation' })),
        ];
        for (const { item, type } of items) {
            const names = fieldNamesFor(forms, { type, kind: item.kind, diagramType: diagram.type }).filter((n) => (forms.fields[n].target || 'item') === 'item');
            const sources = { item, view: null, diagram, document: doc };
            const { patches, errors } = buildPatches(forms, names, readValues(forms, names, sources), sources);
            assert.deepEqual(errors, [], `${name} ${item.id}`);
            assert.equal(updateItem(doc, item.id, patches.item), false, `${name} ${item.id}: round trip changes nothing (${JSON.stringify(patches.item)})`);
        }
        assert.equal(JSON.stringify(doc.model), before, name);
    }
});

test('editing through the form: members, association ends, view and diagram properties', () => {
    const doc = sample('class-diagram');
    const diagram = doc.diagrams[0];
    const index = () => createIndex(doc);
    const valid = () => {
        const { valid: v, issues } = validateDocument(doc, { schema, rules });
        assert.ok(v, issues.map((i) => `${i.path || ''} ${i.message}`).join('; '));
    };

    // class: attributes / operations as UML text, flags, csv
    let item = index().elements.get('c_order');
    let names = fieldNamesFor(forms, { type: 'element', kind: 'class', diagramType: 'class' });
    let sources = { item, view: diagram.nodes.find((n) => n.ref === 'c_order'), diagram, document: doc };
    let values = readValues(forms, names, sources);
    assert.equal(typeof values.attributes, 'string');
    values = { ...values, name: 'PurchaseOrder', isAbstract: true, stereotypes: 'entity, aggregate', attributes: '- id : UUID {readOnly}\n+ /total : Money = 0', operations: '+ submit() : void\n# validate(strict : Boolean = true) : Result {abstract}', fill: '--cl-primary-light' };
    let result = buildPatches(forms, names, values, sources);
    assert.deepEqual(result.errors, []);
    assert.equal(updateItem(doc, 'c_order', result.patches.item), true);
    item = index().elements.get('c_order');
    assert.deepEqual(item.stereotypes, ['entity', 'aggregate']);
    assert.deepEqual(item.attributes, [
        { visibility: '-', name: 'id', type: 'UUID', isReadOnly: true },
        { visibility: '+', isDerived: true, name: 'total', type: 'Money', default: '0' },
    ]);
    assert.equal(item.operations[1].isAbstract, true);
    assert.deepEqual(item.style, { fill: '--cl-primary-light' });
    valid();

    // clearing: empty text removes the property, 'default' paint removes the style object
    values = readValues(forms, names, { ...sources, item });
    result = buildPatches(forms, names, { ...values, stereotypes: '', isAbstract: false, fill: 'default', attributes: '' }, { ...sources, item });
    updateItem(doc, 'c_order', result.patches.item);
    item = index().elements.get('c_order');
    for (const key of ['stereotypes', 'isAbstract', 'style', 'attributes']) assert.equal(key in item, false, `${key} removed`);
    valid();

    // a line that does not parse is reported and nothing of that field is applied
    result = buildPatches(forms, names, { attributes: '- ok : int\n+ : broken', operations: '()' }, { ...sources, item });
    assert.deepEqual(result.errors.map((e) => [e.fieldName, e.line, e.text]), [['attributes', 2, '+ : broken'], ['operations', 1, '()']]);
    assert.equal('attributes' in result.patches.item, false);

    // association ends: nested paths patch the whole end object
    const rel = index().relations.get('r_order_item');
    names = fieldNamesFor(forms, { type: 'relation', kind: 'association', diagramType: 'class' });
    sources = { item: rel, view: diagram.edges.find((e) => e.ref === 'r_order_item'), diagram, document: doc };
    values = readValues(forms, names, sources);
    assert.equal(values.sourceAggregation, rel.sourceEnd?.aggregation || 'none');
    result = buildPatches(forms, names, { ...values, targetRole: 'lines', targetMultiplicity: '1..*', targetNavigable: 'true', sourceAggregation: 'composite', sourceNavigable: 'unset', routing: 'orthogonal' }, sources);
    updateItem(doc, rel.id, result.patches.item);
    updateView(doc, diagram.id, rel.id, result.patches.view);
    const after = index().relations.get('r_order_item');
    assert.equal(after.targetEnd.role, 'lines');
    assert.equal(after.targetEnd.navigable, true);
    assert.equal(after.sourceEnd.aggregation, 'composite');
    assert.equal('navigable' in after.sourceEnd, false);
    assert.equal(diagram.edges.find((e) => e.ref === rel.id).routing, 'orthogonal');
    valid();

    // interface: the alternate notation is a view property
    names = fieldNamesFor(forms, { type: 'element', kind: 'interface', diagramType: 'class' });
    sources = { item: index().elements.get('i_discount'), view: diagram.nodes.find((n) => n.ref === 'i_discount'), diagram, document: doc };
    result = buildPatches(forms, names, { ...readValues(forms, names, sources), variant: 'alternate' }, sources);
    updateView(doc, diagram.id, 'i_discount', result.patches.view);
    assert.equal(sources.view.variant, 'alternate');
    result = buildPatches(forms, names, { ...readValues(forms, names, sources), variant: 'default' }, sources);
    updateView(doc, diagram.id, 'i_discount', result.patches.view);
    assert.equal('variant' in sources.view, false);

    // diagram + document
    names = fieldNamesFor(forms, { type: 'diagram', diagramType: 'class' });
    sources = { item: null, view: null, diagram, document: doc };
    values = readValues(forms, names, sources);
    assert.deepEqual([values.diagramName, values.diagramEditable, values.frameShow, values.gridSize, values.docName], ['Domain Model', true, true, 10, doc.meta.name]);
    result = buildPatches(forms, names, { ...values, diagramName: 'Domain', diagramEditable: false, frameShow: false, gridSize: 20, docName: 'Shop', fontSize: 14 }, sources);
    assert.equal(updateDiagram(doc, diagram.id, result.patches.diagram), true);
    assert.equal(applyDocumentPatch(doc, result.patches.document), true);
    assert.deepEqual([diagram.name, diagram.editable, diagram.frame.show, diagram.canvas.grid, doc.meta.name, doc.style.fontSize], ['Domain', false, false, 20, 'Shop', 14]);
    assert.equal(applyDocumentPatch(doc, result.patches.document), false);
    valid();
});

test('timing and sequence forms: changes, operands and covered lifelines', () => {
    const tim = sample('timing-diagram');
    let names = fieldNamesFor(forms, { type: 'element', kind: 'timeline', diagramType: 'timing' });
    let item = createIndex(tim).elements.get('tl_gw');
    let sources = { item, diagram: tim.diagrams[0], document: tim };
    let values = readValues(forms, names, sources);
    let result = buildPatches(forms, names, { ...values, states: 'Idle\nBusy\nDone', changes: '4: Busy / authorize\n9: Done' }, sources);
    assert.deepEqual(result.errors, []);
    updateItem(tim, 'tl_gw', result.patches.item);
    assert.deepEqual(createIndex(tim).elements.get('tl_gw').changes, [{ time: 4, state: 'Busy', event: 'authorize' }, { time: 9, state: 'Done' }]);
    assert.ok(validateDocument(tim, { schema, rules }).valid);
    result = buildPatches(forms, names, { changes: 'soon: Busy' }, sources);
    assert.equal(result.errors[0].fieldName, 'changes');

    const seq = sample('sequence-diagram');
    names = fieldNamesFor(forms, { type: 'element', kind: 'fragment', diagramType: 'sequence' });
    item = createIndex(seq).elements.get('f_alt');
    sources = { item, diagram: seq.diagrams[0], document: seq };
    values = readValues(forms, names, sources);
    assert.equal(values.operands, '[result.ok] m06, m07, m08, si_paid\n[else] m09');
    result = buildPatches(forms, names, { ...values, operator: 'par', operands: '[a] m06, m07\n[b] m08\n[c] m09', covered: 'll_ui, ll_service' }, sources);
    updateItem(seq, 'f_alt', result.patches.item);
    const f = createIndex(seq).elements.get('f_alt');
    assert.deepEqual([f.operator, f.operands.length, f.covered], ['par', 3, ['ll_ui', 'll_service']]);
    assert.ok(validateDocument(seq, { schema, rules }).valid);
});

test('export options: the form edits the settings; stored settings are normalised to the known choices', () => {
    const names = fieldNamesFor(forms, { type: 'export' });
    assert.deepEqual(names, ['pngScale', 'pngBounds', 'exportTheme', 'pdfPageSize', 'pdfOrientation', 'pdfMargin']);
    const sources = { export: { ...EXPORT_DEFAULTS } };
    const values = readValues(forms, names, sources);
    assert.deepEqual(values, { pngScale: '2', pngBounds: 'document', exportTheme: 'light', pdfPageSize: 'A4', pdfOrientation: 'auto', pdfMargin: '10mm' });
    for (const name of names) {
        const wanted = values[name];
        assert.ok(forms.fields[name].options.some((o) => o.value === wanted), `${name}: the default is one of the offered options`);
    }
    const { patches, errors } = buildPatches(forms, names, { ...values, pngScale: '3', pdfPageSize: 'A3', pdfOrientation: 'landscape' }, sources);
    assert.deepEqual(errors, []);
    assert.deepEqual(patches.export, { scale: 3, pageSize: 'A3', orientation: 'landscape' }, 'only what changed, with the scale as a number');
    assert.deepEqual(buildPatches(forms, names, values, sources).patches.export, {}, 'an untouched form changes nothing');

    assert.deepEqual(normalizeExportOptions(null), EXPORT_DEFAULTS);
    assert.deepEqual(normalizeExportOptions({ scale: 3, bounds: 'viewport', theme: 'current', pageSize: 'Letter', orientation: 'portrait', margin: '0' }),
        { scale: 3, bounds: 'viewport', theme: 'current', pageSize: 'Letter', orientation: 'portrait', margin: '0' });
    assert.deepEqual(normalizeExportOptions({ scale: 99, bounds: 'moon', theme: 7, pageSize: 'A0', junk: true }), EXPORT_DEFAULTS, 'unknown values fall back');
    assert.deepEqual(imageOptions({ ...EXPORT_DEFAULTS, bounds: 'viewport' }), { scale: 2, bounds: 'viewport', theme: 'light' });
    assert.deepEqual(imageOptions({ ...EXPORT_DEFAULTS, bounds: 'viewport' }, { whole: true }), { scale: 2, bounds: 'document', theme: 'light' }, 'PDF and ZIP always take the whole diagram');
    assert.equal(safeFileName('Order System: v2/final?'), 'Order_System_v2_final');
    assert.equal(safeFileName('   '), 'diagram');
});

test('the result of a search names a property as the form of that kind does', async () => {
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const { findRows } = await import('../../src/frontend/studio/document-views.js');
    const doc = createEmptyDocument({ diagramType: 'requirement' });
    const id = doc.diagrams[0].id;
    addElement(doc, id, 'requirement', { rules, defaults, notation, props: { name: 'Opening hours', text: 'The desk is open at noon.' } });
    addElement(doc, id, 'note', { rules, defaults, notation, props: { text: 'Ask at noon.' } });
    const said = (query) => findRows(doc, findText(doc, query), query, {}, forms).map((row) => row.secondary.split(' · ').pop());
    const before = Locale.getLang();
    try {
        Locale.setLang('zh-TW');
        assert.deepEqual([...said('noon'), ...said('Opening')], ['需求內容', '便條內容', '名稱']);
        Locale.setLang('en');
        assert.deepEqual([...said('noon'), ...said('Opening')], ['Requirement text', 'Note text', 'Name']);
        // the texts of a chart are fields of the form of its type of diagram: the same place is an axis here, a category there
        const inChart = (type, chart) => {
            const made = createEmptyDocument({ diagramType: type });
            made.diagrams[0].chart = chart;
            return findRows(made, findText(made, 'noon'), 'noon', {}, forms).map((row) => row.secondary.split(' · ').pop());
        };
        assert.deepEqual([...inChart('radar', { categories: ['noon'] }), ...inChart('xyChart', { categories: ['noon'], yTitle: 'at noon' }), ...inChart('matrix', { rowTitles: ['noon'] })],
            ['Axes', 'Categories', 'Title of the value axis', 'Titles left of the rows']);
    } finally {
        Locale.setLang(before);
    }
});

test('every i18n key of the page and form definitions, and every kind, has a zh-TW and an English string', async () => {
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    await import('../../src/frontend/uml/components/UmlDiagram/locale.js');
    // Locale.t falls back to zh-TW, which would hide a missing English string: look the key up in each table
    const lookup = (lang, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), Locale._strings[lang]);
    const keys = new Set([...JSON.stringify(page).matchAll(/"i18n:([A-Za-z0-9_.-]+)"/g), ...JSON.stringify(forms).matchAll(/"i18n:([A-Za-z0-9_.-]+)"/g)].map((m) => m[1]));
    for (const kind of [...schema.$defs.elementKind.enum, ...schema.$defs.relationKind.enum]) keys.add(`umlDiagram.kind.${kind}`);
    for (const type of schema.$defs.diagramType.enum) keys.add(`umlStudio.diagramType.${type}`);
    for (const kind of schema.$defs.messageKind.enum) keys.add(`umlStudio.messageKind.${kind}`);
    for (const name of SAMPLE_NAMES) keys.add(`umlStudio.sample.${name}`);
    assert.ok(keys.size > 150, `${keys.size} keys checked`);
    for (const lang of ['zh-TW', 'en']) {
        const missing = [...keys].filter((key) => typeof lookup(lang, key) !== 'string' || !lookup(lang, key));
        assert.deepEqual(missing, [], `${lang}: missing strings`);
    }
});

/* ───────────────────────── page definition ───────────────────────── */

test('no text is written twice under one key: the second would hide the first without a word', () => {
    /** Keys that stand twice in one pair of braces. */
    const twice = (source) => {
        const tokens = source.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`|[\w$]+|\S/g).filter((token) => !/^\/[/*]/.test(token));
        const open = [], found = [];
        tokens.forEach((token, i) => {
            if (token === '{') open.push(new Set());
            else if (token === '}') open.pop();
            else if (tokens[i + 1] === ':' && (tokens[i - 1] === '{' || tokens[i - 1] === ',') && open.length) {
                const key = token.replace(/^['"]|['"]$/g, '');
                if (open.at(-1).has(key)) found.push(key);
                open.at(-1).add(key);
            }
        });
        return found;
    };
    assert.deepEqual(twice("const a = { b: 1, c: { b: 'x, b: 2' }, 'b': 3 };  // b: 4"), ['b'], 'the check itself');
    for (const file of ['src/frontend/studio/locale.js', 'src/frontend/uml/components/UmlDiagram/locale.js']) assert.deepEqual(twice(readFileSync(path.join(root, file), 'utf8')), [], file);
});

test('uml-studio.page.json: commands, bindings and i18n keys are well-formed; the canvas and form slot exist', () => {
    const nodes = [];
    const walk = (node) => {
        nodes.push(node);
        for (const child of node.children || []) walk(child);
        for (const tab of node.tabs || []) walk(tab.content);
    };
    walk(page.root);
    const ids = nodes.map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length, 'node ids are unique');
    for (const id of ids) assert.match(id, /^[a-z][a-z0-9_-]*$/);
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    assert.equal(byId.canvas.component, 'UmlDiagram');
    assert.equal(byId['props-form'].type, 'slot');
    assert.equal(byId['print-slot'].type, 'slot');
    assert.equal(nodes.filter((n) => n.type === 'tabs').length, 1);
    const commands = new Set();
    for (const node of nodes) {
        for (const [event, command] of Object.entries(node.events || {})) {
            assert.ok(['onClick', 'onChange', 'onInput', 'onSelect', 'onItemClick', 'onTabChange'].includes(event), `${node.id}: event ${event}`);
            assert.match(command, /^uml\.[a-z][a-z0-9-]*$/, `${node.id}: command id`);
            commands.add(command);
        }
        for (const path of Object.values(node.bindings || {})) assert.match(path, /^uml\.[A-Za-z][A-Za-z0-9]*$/, `${node.id}: binding path`);
    }
    for (const needed of ['uml.undo', 'uml.redo', 'uml.delete', 'uml.pick-tool', 'uml.save', 'uml.save-file', 'uml.export-json', 'uml.export-png', 'uml.copy-png', 'uml.export-pdf', 'uml.export-zip', 'uml.export-options', 'uml.apply-json', 'uml.add-diagram']) {
        assert.ok(commands.has(needed), `page wires ${needed}`);
    }
    const text = JSON.stringify(page);
    const keys = [...text.matchAll(/"i18n:([A-Za-z0-9_.]+)"/g)].map((m) => m[1]);
    assert.ok(keys.length > 20, 'the page uses i18n keys rather than literal strings');
    for (const key of keys) assert.match(key, /^umlStudio\./);
    assert.ok(notation.elements, 'tables load');
});
