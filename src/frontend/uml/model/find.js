/**
 * find.js — find and replace in the text of a document (pure data, no DOM).
 *
 * Text is whatever a person wrote: names, labels, note text, member names and types, roles, guards, stereotypes,
 * documentation … — every string of an element, a relation or a diagram except the ones that are identifiers or
 * choices from a fixed list (ids, kinds, references, enumerated properties, paints).
 * Replacing goes through the edit API (updateItem / updateDiagram), one top-level property at a time.
 */
import { createIndex, getDiagram, cloneJson } from './document.js';
import { updateItem, updateDiagram, usedIds } from './edit.js';

/** Properties that are not text: identifiers, references, choices, geometry, paints. */
const SKIP_KEYS = new Set([
    'id', 'kind', 'source', 'target', 'members', 'covered', 'messages', 'associationClass', 'style', 'extensions', 'shape',
    'messageKind', 'operator', 'visibility', 'aggregation', 'orientation', 'mode', 'display', 'direction', 'lineStyle',
    'sourceHead', 'targetHead', 'type', 'keys', 'sourceCardinality', 'targetCardinality', 'foreignKey', 'executions', 'sourcePin', 'targetPin',
    'chartDirection',
]);
/** `type` is a choice on a diagram but the type name of an attribute or a parameter. */
const TYPED_PARENTS = new Set(['attributes', 'params', 'slots', 'templateParams']);
const DIAGRAM_KEYS = ['name', 'documentation', 'frame', 'chart'];
const NONE = new Set();

/**
 * The properties of elements and relations that hold a value of a fixed list (the kind of a gate, of a step …), by the
 * schema: given as options.choices they are not taken for text, so a replacement cannot turn one into a value that is none.
 */
export function choiceKeys(schema) {
    const out = new Set();
    const listed = (definition) => !!definition && (Array.isArray(definition.enum) || (typeof definition.$ref === 'string' && Array.isArray(schema.$defs[definition.$ref.split('/').pop()]?.enum)));
    for (const holder of ['element', 'relation']) {
        for (const [name, definition] of Object.entries(schema?.$defs?.[holder]?.properties || {})) if (listed(definition) || listed(definition.items)) out.add(name);
    }
    return out;
}

function walk(value, path, visit) {
    if (typeof value === 'string') { visit(path, value); return; }
    if (Array.isArray(value)) { value.forEach((item, i) => walk(item, [...path, i], visit)); return; }
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
        if (SKIP_KEYS.has(key) && !(key === 'type' && path.some((p) => TYPED_PARENTS.has(p)))) continue;
        walk(child, [...path, key], visit);
    }
}

/** Every text of an item: [{ path: (string | number)[], text }]; choices = the properties that hold none (choiceKeys). */
export function textsOf(item, { diagram = false, choices = NONE } = {}) {
    const out = [];
    if (diagram) {
        for (const key of DIAGRAM_KEYS) if (item[key] !== undefined) walk(item[key], [key], (path, text) => out.push({ path, text }));
        return out;
    }
    walk(item, [], (path, text) => { if (!choices.has(path[0])) out.push({ path, text }); });
    return out;
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The matcher for a query: a global regular expression, or null for an empty query. */
export function queryPattern(query, { caseSensitive = false, wholeWord = false } = {}) {
    const text = String(query ?? '');
    if (!text) return null;
    const core = escapeRegExp(text);
    // a "word" ends where letters, digits and underscores end — also next to CJK text, which \b does not see
    const source = wholeWord ? `(?<![\\p{L}\\p{N}_])${core}(?![\\p{L}\\p{N}_])` : core;
    return new RegExp(source, caseSensitive ? 'gu' : 'giu');
}

function countMatches(pattern, text) {
    pattern.lastIndex = 0;
    let n = 0;
    while (pattern.exec(text)) n += 1;
    return n;
}

/**
 * Where a query occurs.
 * @param {object} options  { caseSensitive, wholeWord, diagramId, choices } — diagramId limits the search to what that diagram
 *                         shows; choices = properties that are no text (choiceKeys)
 * @returns {{ itemId, itemType: 'element'|'relation'|'diagram', kind, path, field, text, count }[]} one entry per text
 */
export function findText(doc, query, options = {}) {
    const pattern = queryPattern(query, options);
    if (!pattern || !doc) return [];
    const scope = options.diagramId ? getDiagram(doc, options.diagramId) : null;
    const shown = scope ? usedIds(doc, scope) : null;
    const matches = [];
    const collect = (item, itemType, extra = {}) => {
        for (const { path, text } of textsOf(item, { choices: options.choices, ...extra })) {
            const count = countMatches(pattern, text);
            if (count) matches.push({ itemId: item.id, itemType, kind: itemType === 'diagram' ? item.type : item.kind, path, field: String(path[0]), text, count });
        }
    };
    for (const element of doc.model?.elements || []) if (!shown || shown.has(element.id)) collect(element, 'element');
    for (const relation of doc.model?.relations || []) if (!shown || shown.has(relation.id)) collect(relation, 'relation');
    for (const diagram of doc.diagrams || []) if (!scope || diagram === scope) collect(diagram, 'diagram', { diagram: true });
    return matches;
}

function setAt(root, path, value) {
    let cursor = root;
    for (const key of path.slice(0, -1)) cursor = cursor[key];
    cursor[path[path.length - 1]] = value;
}

/**
 * Replace the query in the given matches (default: everywhere findText finds it).
 * A text that the document has changed since the match was made is left alone.
 * @returns {{ replaced: number, items: string[] }} occurrences replaced and the ids of the items that changed
 */
export function replaceText(doc, query, replacement, options = {}, matches = null) {
    const pattern = queryPattern(query, options);
    if (!pattern || !doc) return { replaced: 0, items: [] };
    const list = matches || findText(doc, query, options);
    const index = createIndex(doc);
    const substitute = String(replacement ?? '');
    // one patch per item and top-level property, so several matches inside one member list are applied together
    const pending = new Map();
    let replaced = 0;
    for (const match of list) {
        const item = match.itemType === 'diagram' ? index.diagrams.get(match.itemId) : index.elements.get(match.itemId) || index.relations.get(match.itemId);
        if (!item) continue;
        const key = `${match.itemType}|${match.itemId}|${match.path[0]}`;
        if (!pending.has(key)) pending.set(key, { item, match, top: match.path[0], value: cloneJson(item[match.path[0]]) });
        const entry = pending.get(key);
        let current = entry.value;
        for (const step of match.path.slice(1)) current = current?.[step];
        if (typeof current !== 'string') continue;
        const count = countMatches(pattern, current);
        if (!count) continue;
        pattern.lastIndex = 0;
        const next = current.replace(pattern, () => substitute);
        if (match.path.length === 1) entry.value = next; else setAt(entry.value, match.path.slice(1), next);
        replaced += count;
    }
    const items = new Set();
    for (const { item, match, top, value } of pending.values()) {
        const changed = match.itemType === 'diagram' ? updateDiagram(doc, item.id, { [top]: value }) : updateItem(doc, item.id, { [top]: value });
        if (changed) items.add(item.id);
    }
    return { replaced: items.size ? replaced : 0, items: [...items] };
}

/** A short piece of a text around the first match, for a result list. */
export function snippet(text, query, options = {}, width = 48) {
    const pattern = queryPattern(query, options);
    const flat = String(text).replace(/\s+/g, ' ');
    if (!pattern) return flat.slice(0, width);
    pattern.lastIndex = 0;
    const hit = pattern.exec(flat);
    if (!hit || flat.length <= width) return flat.slice(0, width) + (flat.length > width ? '…' : '');
    const start = Math.max(0, Math.min(hit.index - Math.floor((width - hit[0].length) / 2), flat.length - width));
    return `${start > 0 ? '…' : ''}${flat.slice(start, start + width)}${start + width < flat.length ? '…' : ''}`;
}
