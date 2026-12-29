/**
 * document-views.js — what the Studio's lists say about a document (pure data and strings, no DOM).
 *
 *   familyMark(rules, family, before)      "UML", "ER" …, with something in front of it when there is one
 *   diagramRows(doc, rules, undrawn)       the diagram menu; undrawn = Map of diagram id → why it cannot be drawn
 *   layerRows(doc, diagram, activeId)      the Layers tab, front layer first
 *   outlineTree(doc)                       the Outline tab
 *   issueRows(issues)                      the Issues tab
 *   undrawnRows(doc, undrawn)              its first rows: the diagrams that cannot be drawn
 *   findRows(doc, matches, query, options) the result list of the Find tab
 *   refusalText(reason)                    why a document was not opened (a reason of document-check.js), in words
 *   refusalDetails(reason, issues, limit)  what is known beyond that, one per line: the validation errors, the error message
 *
 * The controller shows these on every refresh, and document-check.js builds all of them before a document is opened:
 * both use the same functions, so a document that would make one of the lists fail is found before it is on screen.
 */
import { createIndex } from '../uml/model/document.js';
import { familyOfDiagram, usedIds, orphanIds, layerItems } from '../uml/model/edit.js';
import { snippet } from '../uml/model/find.js';
import { t, kindLabel } from './locale.js';

export function familyMark(rules, family, before = '') {
    const mark = family ? rules?.families?.[family]?.mark : null;
    return mark ? `${before}${mark}` : '';
}

/** "Order · Class": how an element or a relation is listed. */
function itemLabel(item) {
    const text = item.name || item.label || item.condition || item.text || item.operator || '';
    const short = String(text).split('\n')[0].slice(0, 40);
    return short ? `${short} · ${kindLabel(item.kind)}` : `${kindLabel(item.kind)} · ${item.id}`;
}

export function diagramRows(doc, rules, undrawn = new Map()) {
    return (doc?.diagrams || []).map((d) => ({
        value: d.id,
        label: `${d.name || d.id} · ${t(`diagramType.${d.type}`)}${familyMark(rules, familyOfDiagram(rules, d.type), ' · ')}${undrawn.has(d.id) ? ` · ${t('issues.undrawnMark')}` : ''}`,
    }));
}

/** The list reads like the picture: what is in front is on top. */
export function layerRows(doc, diagram, activeId = null) {
    return (diagram?.layers || []).slice().reverse().map((layer) => {
        const tags = [t('layers.items', { count: layerItems(doc, diagram.id, layer.id).length })];
        if (layer.id === activeId) tags.unshift(t('layers.active'));
        if (layer.visible === false) tags.push(t('layers.hidden'));
        if (layer.locked === true) tags.push(t('layers.lockedTag'));
        return { id: layer.id, primary: layer.name || layer.id, secondary: tags.join(' · ') };
    });
}

export function outlineTree(doc) {
    const index = createIndex(doc);
    const itemNode = (id) => {
        const item = index.elements.get(id) || index.relations.get(id);
        return item ? { id: `i:${id}`, label: itemLabel(item) } : null;
    };
    const tree = (doc.diagrams || []).map((d) => {
        const shown = usedIds(doc, d);
        const nodesOf = (items) => items.filter((item) => shown.has(item.id)).map((item) => itemNode(item.id)).filter(Boolean);
        const elements = nodesOf(doc.model.elements);
        const relations = nodesOf(doc.model.relations);
        const children = [];
        if (elements.length) children.push({ id: `g:${d.id}:elements`, label: `${t('outline.elements')} (${elements.length})`, children: elements.map((n) => ({ ...n, id: `${n.id}@${d.id}` })) });
        if (relations.length) children.push({ id: `g:${d.id}:relations`, label: `${t('outline.relations')} (${relations.length})`, children: relations.map((n) => ({ ...n, id: `${n.id}@${d.id}` })) });
        return { id: `d:${d.id}`, label: `${d.name || d.id} · ${t(`diagramType.${d.type}`)}`, children };
    });
    const orphans = orphanIds(doc).map(itemNode).filter(Boolean);
    if (orphans.length) tree.push({ id: 'g:orphans', label: `${t('outline.orphans')} (${orphans.length})`, children: orphans });
    return tree;
}

export function issueRows(issues) {
    return issues.map((issue, i) => ({
        id: `issue-${i}`,
        severity: issue.severity === 'error' ? 'error' : 'warning',
        title: issue.path ? `${t('issues.schema')} ${issue.path}` : t('issues.semantic'),
        message: issue.message,
        meta: issue.id || '',
        source: { id: issue.id || null },
    }));
}

export function undrawnRows(doc, undrawn) {
    return (doc?.diagrams || []).filter((d) => undrawn.has(d.id)).map((d) => ({
        id: `undrawn-${d.id}`,
        severity: 'error',
        title: t('issues.undrawn', { name: d.name || d.id }),
        message: t('issues.undrawnWhy', { detail: undrawn.get(d.id) }),
        meta: d.id,
        source: { id: d.id },
    }));
}

/**
 * What a property is called in the property forms, without the hint in brackets. In the form of a kind it may have a name
 * of its own (forms: uml-element-forms.json): the `text` of a requirement is what it asks for, not the text of a note.
 * A chart has a field for each of its texts (path = where the text is: chart, xTitle), in the form of its type of diagram.
 */
function fieldLabel(path, kind = null, forms = null) {
    const isChart = path[0] === 'chart';
    const field = isChart ? path.slice(0, 2).join('.') : path[0];
    const names = (isChart ? [forms?.diagram] : [forms?.elements, forms?.relations]).find((table) => table && Object.hasOwn(table, String(kind)))?.[kind] || [];
    const own = names.find((name) => (forms.fields[name]?.path || name) === field && (forms.fields[name]?.target || 'item') === (isChart ? 'diagram' : 'item'));
    const key = `field.${own || (field === 'do' ? 'doActivity' : field)}`;
    const text = t(key);
    return text === `umlStudio.${key}` ? field : text.replace(/\s*[（(].*$/, '');
}

export function refusalText(reason) {
    const text = (group, code) => (code ? t(`refused.${group}.${code}`) : '');
    return t(`refused.reason.${reason.code === 'failed' && reason.diagram ? 'failedIn' : reason.code}`, {
        ...reason, found: text('found', reason.found), step: text('step', reason.step),
    });
}

export function refusalDetails(reason, issues = [], limit = 20) {
    const errors = issues.filter((issue) => issue.severity === 'error');
    const lines = errors.slice(0, limit).map((issue) => `${issue.path || ''} ${issue.message}`.trim());
    if (errors.length) lines.unshift(t('refused.issues', { count: errors.length }));
    if (errors.length > limit) lines.push(t('refused.more', { count: errors.length - limit }));
    if (reason.code === 'failed' && reason.detail) lines.push(t('refused.detail', { detail: reason.detail }));
    return lines.join('\n');
}

export function findRows(doc, matches, query, options = {}, forms = null) {
    const index = createIndex(doc);
    return matches.map((match, i) => {
        const item = index.elements.get(match.itemId) || index.relations.get(match.itemId);
        // (an item whose id is not a text is in no index: it is named by what the match says about it)
        const owner = match.itemType === 'diagram'
            ? `${t('find.diagram')} · ${index.diagrams.get(match.itemId)?.name || match.itemId}`
            : itemLabel(item || { kind: match.kind, id: match.itemId });
        return { id: `match-${i}`, primary: snippet(match.text, query, options), secondary: `${owner} · ${fieldLabel(match.path, item?.kind ?? match.kind, forms)}` };
    });
}
