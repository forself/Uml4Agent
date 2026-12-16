/**
 * document.js — UML document model helpers (pure data, no DOM).
 *
 * A document is the *.uml.json object: { format, formatVersion, meta, style, model: { elements, relations }, diagrams }.
 * This module never mutates the caller's object unless the function name says so (touchModified).
 */

export const FORMAT = 'uml4agent';
/** Format ids of documents written under the product's former name (UMLMaker): read, never written. */
export const LEGACY_FORMATS = Object.freeze(['umlmaker']);
export const FORMAT_VERSION = 1;

export const DEFAULT_STYLE = Object.freeze({
    fontSize: 12,
    lineWidth: 1.5,
    stroke: '--cl-text',
    fill: '--cl-bg',
    text: '--cl-text',
    background: '--cl-bg',
});

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

/** Deep clone JSON-compatible data (drops undefined, functions and prototypes). */
export function cloneJson(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/** Parse document text. Unsafe keys are dropped during parsing so they can never reach the model. */
export function parseDocument(text) {
    const doc = JSON.parse(String(text), (key, value) => (UNSAFE_KEYS.has(key) ? undefined : value));
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
        throw new TypeError('UML document must be a JSON object.');
    }
    return upgradeDocument(doc);
}

/**
 * A document written under a former format id is one of today's: its id becomes the current one (in place), so it is
 * saved under today's id from then on. Nothing else about it changes.
 */
export function upgradeDocument(doc) {
    if (doc && typeof doc === 'object' && LEGACY_FORMATS.includes(doc.format)) doc.format = FORMAT;
    return doc;
}

/** Serialize with stable 2-space indentation and a trailing newline (git-friendly). */
export function serializeDocument(doc, { pretty = true } = {}) {
    return `${JSON.stringify(doc, null, pretty ? 2 : 0)}\n`;
}

export function createEmptyDocument({ name = 'Untitled', diagramType = 'class', diagramName = 'Diagram 1' } = {}) {
    const now = new Date().toISOString();
    return {
        format: FORMAT,
        formatVersion: FORMAT_VERSION,
        meta: { name, created: now, modified: now },
        style: { ...DEFAULT_STYLE },
        model: { elements: [], relations: [] },
        diagrams: [{ id: 'd_1', type: diagramType, name: diagramName, editable: true, frame: { show: true }, nodes: [], edges: [] }],
    };
}

/** Build id → object maps for elements, relations and diagrams. */
export function createIndex(doc) {
    const elements = new Map();
    const relations = new Map();
    const diagrams = new Map();
    for (const el of doc?.model?.elements ?? []) if (el && typeof el.id === 'string') elements.set(el.id, el);
    for (const rel of doc?.model?.relations ?? []) if (rel && typeof rel.id === 'string') relations.set(rel.id, rel);
    for (const d of doc?.diagrams ?? []) if (d && typeof d.id === 'string') diagrams.set(d.id, d);
    return { elements, relations, diagrams };
}

export function getDiagram(doc, diagramId) {
    return (doc?.diagrams ?? []).find((d) => d && d.id === diagramId) || null;
}

/** Merge style layers left-to-right over DEFAULT_STYLE; null/undefined values never override. */
export function resolveStyle(...layers) {
    const out = { ...DEFAULT_STYLE };
    for (const layer of layers) {
        if (!layer || typeof layer !== 'object') continue;
        for (const [key, value] of Object.entries(layer)) {
            if (value !== undefined && value !== null && !UNSAFE_KEYS.has(key)) out[key] = value;
        }
    }
    return out;
}

/** Whether a diagram is interactive (decision D2: optional attribute, default true). */
export function isDiagramEditable(diagram) {
    return diagram?.editable !== false;
}

export function touchModified(doc) {
    doc.meta = doc.meta && typeof doc.meta === 'object' ? doc.meta : {};
    doc.meta.modified = new Date().toISOString();
    return doc;
}

/** Generate an id that does not collide with any existing element/relation/diagram id. */
export function nextId(doc, prefix) {
    const index = createIndex(doc);
    const taken = (id) => index.elements.has(id) || index.relations.has(id) || index.diagrams.has(id);
    let n = 1;
    while (taken(`${prefix}_${n}`)) n += 1;
    return `${prefix}_${n}`;
}
