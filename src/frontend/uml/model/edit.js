/**
 * edit.js — document mutations for the Studio (pure data, no DOM).
 *
 * Every function mutates the document it is given and returns what it touched; undo is the caller's business
 * (JSON snapshots). Nothing here knows about pixels on screen beyond the x/y/w/h stored in the views.
 * What may be created, connected or nested is read from the JSON tables, never hard-coded:
 *   diagram-rules.json     diagrams (allowed kinds), relationEnds, selfRelations, messageEnds, placement, containers
 *   element-defaults.json  default name / size / props of new items
 * Rule violations throw EditError (code + message) so the UI can explain them.
 *
 * Besides the model (elements, relations) a diagram keeps how its items are arranged: the order they are drawn in
 * (the order of diagram.nodes / diagram.edges), its layers (diagram.layers, bottom to top) and its groups
 * (diagram.groups: nodes that are selected and moved as one). The document keeps the definitions of the custom
 * shapes it uses (document.shapes).
 */
import { createIndex, getDiagram, cloneJson, hasValue } from './document.js';
import { dayNumber, dateOf } from './dates.js';
import { taskRows, spanOf, leavesOf, ROW_KINDS } from './gantt.js';
import { freeInput, inputTaken, assignPins, pinAt, pinsOf, renamePins, endsWhereItStarts } from './logic.js';

export class EditError extends Error {
    constructor(code, message) {
        super(message || code);
        this.name = 'EditError';
        this.code = code;
    }
}

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const TIMELINE_KINDS = new Set(['message', 'interactionUse', 'stateInvariant', 'continuation']);
const ORDERED_COVERING_KINDS = new Set(['interactionUse', 'stateInvariant', 'continuation']);
const COVERING_KINDS = new Set(['timeline', 'interactionUse', 'stateInvariant', 'continuation', 'durationConstraint']);

const isNil = (v) => v === null || v === undefined;

function snap(value, grid) {
    return grid > 0 ? Math.round(value / grid) * grid : Math.round(value);
}

function requireDiagram(doc, diagramId) {
    const diagram = getDiagram(doc, diagramId);
    if (!diagram) throw new EditError('missing', `diagram "${diagramId}" not found`);
    return diagram;
}

/** A fresh id (`<base>_<n>`) that no element, relation or diagram uses. */
export function newId(doc, base) {
    const index = createIndex(doc);
    const taken = (id) => index.elements.has(id) || index.relations.has(id) || index.diagrams.has(id);
    let n = 1;
    while (taken(`${base}_${n}`)) n += 1;
    return `${base}_${n}`;
}

/* ───────────────────────── rule tables ───────────────────────── */

/** How a new element of `kind` enters a diagram: node | arranged | lifeline | message | timelineItem | fragment | span | task | none. */
export function placementOf(rules, diagramType, kind) {
    const table = rules?.placement || {};
    return table[diagramType]?.[kind] ?? table.default ?? 'node';
}

/** Whether the items of `kind` are placed by what they say in a diagram of this type (layout/charts), not by a point. */
export function isArranged(rules, diagramType, kind) {
    return !!kind && placementOf(rules, diagramType, kind) === 'arranged';
}

/** The relation that makes the tree of a diagram type (parent → child), or null when it has none. */
export function treeRelationOf(rules, diagramType) {
    return (rules?.autoLayout?.tree?.relations || []).find((kind) => rules?.diagrams?.[diagramType]?.relations.includes(kind)) || null;
}

/** Element kinds that own the nodes dropped inside them, for a diagram type. */
export function containerKinds(rules, diagramType) {
    const table = rules?.containers || {};
    return table[diagramType] ?? table.default ?? [];
}

/** Element kinds that own only what sits on their border (pins on an action …), for a diagram type. */
export function borderHostKinds(rules, diagramType) {
    return rules?.borderHosts?.[diagramType] ?? [];
}

export function messageKindsFor(rules, diagramType) {
    return rules?.messageEnds?.[diagramType]?.kinds ?? ['sync'];
}

/**
 * What the palette offers for a diagram type, straight from diagram-rules.json.
 * @returns {{ elements: { tool, kind, placement, messageKind? }[], relations: { tool, kind }[], library: string[] }}
 *          library = the kinds that are placed from a library of definitions (rules.libraryKinds: custom shapes)
 */
export function paletteFor(diagramType, { rules }) {
    const rule = rules?.diagrams?.[diagramType];
    if (!rule) return { elements: [], relations: [], library: [] };
    const fromLibrary = new Set(rules?.libraryKinds?.kinds || []);
    const elements = [];
    for (const kind of rule.elements) {
        if (fromLibrary.has(kind)) continue;
        const placement = placementOf(rules, diagramType, kind);
        if (placement === 'none') continue;
        if (placement === 'message') {
            for (const messageKind of messageKindsFor(rules, diagramType)) {
                elements.push({ tool: `message:${messageKind}`, kind, placement, messageKind });
            }
            continue;
        }
        // a kind that comes in types (the gates of a logic circuit): one tool for each, where the type means something
        const variants = rules?.variants?.[kind];
        if (variants?.property && variants.values?.length && (variants.diagrams?.includes(diagramType) ?? true)) {
            for (const value of variants.values) elements.push({ tool: `${kind}#${value}`, kind, placement, variant: { property: variants.property, value }, props: { [variants.property]: value } });
            continue;
        }
        elements.push({ tool: kind, kind, placement });
    }
    return {
        elements,
        relations: rule.relations.map((kind) => ({ tool: `relation:${kind}`, kind })),
        library: rule.elements.filter((kind) => fromLibrary.has(kind)),
    };
}

/* ───────────────────────── families and categories ───────────────────────── */

/** The notation family ('uml', 'er' …) a diagram type belongs to, or null. */
export function familyOfDiagram(rules, type) {
    const families = rules?.families || {};
    return (families.order || []).find((id) => (families[id]?.diagrams || []).includes(type)) || null;
}

/**
 * The family of an element / relation kind: the one that lists it; null for a generic kind (custom shape, plain
 * connector); for a kind every family has (a note, its anchor) the family of the diagram it is in (`type`); else UML.
 */
export function familyOfKind(rules, kind, type = null) {
    const families = rules?.families || {};
    const lists = (entry) => (entry?.elements || []).includes(kind) || (entry?.relations || []).includes(kind);
    for (const id of families.order || []) if (lists(families[id])) return id;
    if (lists(families.generic)) return null;
    const core = (families.order || []).includes('uml') ? 'uml' : null;
    if (lists(families.shared)) return (type && familyOfDiagram(rules, type)) || core;
    return core;
}

/**
 * The diagram types as they are offered: family by family, then category by category. A type of a family appears
 * under its family and under its category; groups without types are left out.
 * @returns {{ id: string, kind: 'family' | 'category', types: { type: string, family: string|null }[] }[]}
 */
export function diagramCatalog(rules) {
    const known = new Set(Object.keys(rules?.diagrams || {}));
    const entry = (type) => ({ type, family: familyOfDiagram(rules, type) });
    const groups = [];
    for (const id of rules?.families?.order || []) {
        const types = (rules.families[id]?.diagrams || []).filter((type) => known.has(type));
        if (types.length) groups.push({ id, kind: 'family', types: types.map(entry) });
    }
    for (const id of rules?.categories?.order || []) {
        const types = (rules.categories[id] || []).filter((type) => known.has(type));
        if (types.length) groups.push({ id, kind: 'category', types: types.map(entry) });
    }
    return groups;
}

/** How many nodes / edges of a diagram are of another family than the diagram itself (custom shapes, plain connectors …). */
export function foreignItems(doc, diagramId, rules) {
    const diagram = getDiagram(doc, diagramId);
    const family = diagram ? familyOfDiagram(rules, diagram.type) : null;
    if (!family) return 0;
    const index = createIndex(doc);
    let count = 0;
    for (const view of diagram.nodes || []) { const el = index.elements.get(view.ref); if (el && familyOfKind(rules, el.kind, diagram.type) !== family) count += 1; }
    for (const view of diagram.edges || []) { const rel = index.relations.get(view.ref); if (rel && familyOfKind(rules, rel.kind, diagram.type) !== family) count += 1; }
    return count;
}

/**
 * Draw a diagram in another notation of its family (ER: crow's foot ⇄ Chen). The model is not touched — the same
 * elements and relations, shown as another diagram type. Possible when both types are of one family and the new
 * type may show everything the diagram shows. The stored sizes of the family's own elements belong to the old
 * notation and are dropped; positions, routes and everything else stay.
 * Types of no family can be exchanged when both place their items by what these say (layout/charts): then no position
 * belongs to the old one (stages as a cycle ⇄ steps ⇄ a pyramid ⇄ a funnel).
 * @returns {boolean} whether anything changed
 */
export function convertDiagram(doc, diagramId, type, { rules = null } = {}) {
    const diagram = requireDiagram(doc, diagramId);
    if (diagram.type === type) return false;
    const rule = rules?.diagrams?.[type];
    const family = familyOfDiagram(rules, diagram.type);
    const laidOut = (t) => Object.values(rules?.placement?.[t] || {}).includes('arranged');
    if (!rule || familyOfDiagram(rules, type) !== family || (!family && !(laidOut(diagram.type) && laidOut(type)))) throw new EditError('type', `a ${diagram.type} diagram cannot become a ${type} diagram`);
    const index = createIndex(doc);
    for (const view of diagram.nodes || []) {
        const kind = index.elements.get(view.ref)?.kind;
        if (kind && !rule.elements.includes(kind)) throw new EditError('type', `a ${type} diagram cannot show ${kind}`);
    }
    for (const view of diagram.edges || []) {
        const kind = index.relations.get(view.ref)?.kind;
        if (kind && !rule.relations.includes(kind)) throw new EditError('type', `a ${type} diagram cannot show ${kind}`);
    }
    if ((diagram.lifelines || []).length || (diagram.messages || []).length || (diagram.fragments || []).length) throw new EditError('type', `a ${diagram.type} diagram cannot become a ${type} diagram`);
    diagram.type = type;
    const own = new Set(rules.families[family]?.elements || []);
    for (const view of diagram.nodes || []) {
        if (own.has(index.elements.get(view.ref)?.kind)) { delete view.w; delete view.h; }
    }
    return true;
}

/* ───────────────────────── what a diagram shows ───────────────────────── */

function lifelinesOf(doc, diagram, index = createIndex(doc)) {
    const ids = new Set((diagram.lifelines || []).map((v) => v.ref));
    if (diagram.type === 'communication') {
        for (const v of diagram.nodes || []) if (index.elements.get(v.ref)?.kind === 'lifeline') ids.add(v.ref);
    }
    return ids;
}

/** Ids of every element and relation a diagram shows, including what hangs on its lifelines. */
export function usedIds(doc, diagram) {
    const index = createIndex(doc);
    const ids = new Set();
    for (const key of ['nodes', 'edges', 'lifelines', 'fragments', 'messages']) {
        for (const view of diagram[key] || []) ids.add(view.ref);
    }
    const lifelines = lifelinesOf(doc, diagram, index);
    if (!lifelines.size) return ids;
    for (const el of doc.model.elements) {
        if (el.kind === 'message') {
            const ends = [el.source, el.target].filter((e) => !isNil(e));
            if (ends.length && ends.every((e) => lifelines.has(e))) ids.add(el.id);
        } else if (COVERING_KINDS.has(el.kind)) {
            if ((el.covered || []).some((c) => lifelines.has(c))) ids.add(el.id);
        }
    }
    for (const el of doc.model.elements) {
        if (el.kind !== 'fragment') continue;
        if ((el.operands || []).some((op) => (op.messages || []).some((m) => ids.has(m)))) ids.add(el.id);
    }
    return ids;
}

/** Sequence diagram: the items on the time axis (messages, interaction uses, state invariants), top to bottom. */
export function timelineOrder(doc, diagram) {
    const shown = new Set((diagram.lifelines || []).map((v) => v.ref));
    const items = [];
    doc.model.elements.forEach((el, i) => {
        if (el.kind === 'message') {
            const s = el.source ?? null, t = el.target ?? null;
            if (s === null && t === null) return;
            if ((s !== null && !shown.has(s)) || (t !== null && !shown.has(t))) return;
            items.push({ el, order: el.order ?? i, i });
        } else if (ORDERED_COVERING_KINDS.has(el.kind)) {
            if (!(el.covered || []).some((id) => shown.has(id))) return;
            items.push({ el, order: el.order ?? i, i });
        }
    });
    items.sort((a, b) => a.order - b.order || a.i - b.i);
    return items.map((it) => it.el);
}

/** Put a timeline item before `beforeId` (null = at the end) and renumber `order` 1…n. */
export function moveTimelineItem(doc, diagramId, id, beforeId = null) {
    const diagram = requireDiagram(doc, diagramId);
    const list = timelineOrder(doc, diagram);
    const item = list.find((el) => el.id === id);
    if (!item) throw new EditError('missing', `"${id}" is not on the time axis of "${diagramId}"`);
    const rest = list.filter((el) => el !== item);
    const at = beforeId === null ? -1 : rest.findIndex((el) => el.id === beforeId);
    if (at < 0) rest.push(item); else rest.splice(at, 0, item);
    const changed = rest.some((el, i) => el !== list[i]) || rest.some((el, i) => el.order !== i + 1);
    rest.forEach((el, i) => { el.order = i + 1; });
    return changed;
}

/* ───────────────────────── creating ───────────────────────── */

function uniqueName(doc, kind, base, numbered) {
    if (!base) return undefined;
    if (numbered === false) return base;
    const used = new Set(doc.model.elements.filter((e) => e.kind === kind).map((e) => e.name));
    const sep = /\s/.test(base) ? ' ' : '';
    let n = 1;
    while (used.has(`${base}${sep}${n}`)) n += 1;
    return `${base}${sep}${n}`;
}

function assignProps(target, props) {
    for (const [key, value] of Object.entries(props || {})) {
        if (UNSAFE_KEYS.has(key) || key === 'id' || key === 'kind' || value === undefined) continue;
        target[key] = cloneJson(value);
    }
    return target;
}

function newElement(doc, kind, defaults, props) {
    const entry = defaults?.elements?.[kind] || {};
    const element = { id: newId(doc, kind), kind };
    // a kind that comes in types may be named after its type (nameBy = the property, names = a base for each value): R1, C1
    const base = entry.nameBy ? entry.names?.[props?.[entry.nameBy] ?? entry.props?.[entry.nameBy]] : entry.name;
    const name = uniqueName(doc, kind, base, entry.numbered);
    if (name !== undefined) element.name = name;
    assignProps(element, entry.props);
    return assignProps(element, props);
}

function naturalSize(element, defaults, notation, definition = null) {
    if (definition) return { w: definition.w, h: definition.h, stored: true };     // a custom shape: the size it was drawn at
    const size = defaults?.elements?.[element.kind]?.size;
    if (size) return { w: size.w, h: size.h, stored: true };
    const legend = notation?.elements?.[element.kind];
    const spec = legend?.size;
    if (typeof spec === 'number') return { w: spec, h: spec, stored: false };
    if (spec && typeof spec === 'object') return { w: spec.w, h: spec.h, stored: false };
    // a shape drawn from its legend entry: as large as the drawing of its kind, lying as it is turned
    const drawing = legend?.drawings?.[element[legend.by]] || legend?.drawing || Object.values(legend?.drawings || {})[0];
    if (drawing) {
        const { w, h } = drawing.size || drawing;
        return legend.rotateBy && Number(element[legend.rotateBy] || 0) % 180 ? { w: h, h: w, stored: false } : { w, h, stored: false };
    }
    return { w: 0, h: 0, stored: false };
}

/**
 * Create an element and show it in a diagram. `x`,`y` is where its centre should be (world coordinates).
 * timelineItem needs `covered` (lifeline ids) and takes `before` (timeline item id); fragment needs `messages`.
 * An arranged item has no centre: it takes `at`, the place it goes to (see placeItem).
 * @returns {{ id: string, created: string[] }}
 */
export function addElement(doc, diagramId, kind, opts = {}) {
    const { rules = null, defaults = null, notation = null, x = 0, y = 0, grid = 0, props = null } = opts;
    const diagram = requireDiagram(doc, diagramId);
    const rule = rules?.diagrams?.[diagram.type];
    if (rule && !rule.elements.includes(kind)) {
        throw new EditError('diagram-kind', `a ${diagram.type} diagram cannot show "${kind}"`);
    }
    const placement = placementOf(rules, diagram.type, kind);
    if (placement === 'none') throw new EditError('placement', `"${kind}" is not placed by hand in a ${diagram.type} diagram`);
    if (placement === 'message') return addMessage(doc, diagramId, { ...opts, ...(props || {}) });

    const index = createIndex(doc);
    const element = newElement(doc, kind, defaults, props);
    const created = [element.id];
    const definition = kind === 'shape' ? shapeOf(doc, element.shape) : null;
    if (kind === 'shape' && !definition) throw new EditError('shape', `shape "${element.shape ?? ''}" is not defined in this document`);

    if (placement === 'arranged') {
        doc.model.elements.push(element);
        diagram.nodes = diagram.nodes || [];
        diagram.nodes.push({ ref: element.id, x: 0, y: 0 });
        try {
            if (opts.at) created.push(...placeItem(doc, diagramId, element.id, opts.at, { rules, defaults }).created);
        } catch (error) {                                                // it cannot stand there: take back these two, and nothing else
            doc.model.elements.pop();
            diagram.nodes.pop();
            throw error;
        }
        return { id: element.id, created };
    }

    if (placement === 'lifeline') {
        doc.model.elements.push(element);
        diagram.lifelines = diagram.lifelines || [];
        const view = { ref: element.id };
        if (diagram.type === 'sequence') {
            const headW = notation?.elements?.lifeline?.head?.minW ?? 80;
            view.x = snap(x - headW / 2, grid);
        }
        diagram.lifelines.push(view);
        if (diagram.type === 'timing') {
            const timeline = newElement(doc, 'timeline', defaults, { covered: [element.id] });
            doc.model.elements.push(timeline);
            created.push(timeline.id);
        }
        return { id: element.id, created };
    }

    if (placement === 'timelineItem') {
        const shown = new Set((diagram.lifelines || []).map((v) => v.ref));
        const covered = [...new Set(opts.covered || [])].filter((id) => shown.has(id) && index.elements.get(id)?.kind === 'lifeline');
        if (!covered.length) throw new EditError('needs-lifeline', `"${kind}" must be placed on a lifeline`);
        element.covered = covered;
        doc.model.elements.push(element);
        moveTimelineItem(doc, diagramId, element.id, opts.before ?? null);
        return { id: element.id, created };
    }

    if (placement === 'task') {
        // a row of a Gantt chart: it starts where it was dropped (opts.start), else after everything else, else today
        const rows = taskRows(doc, diagram);
        const ends = rows.rows.map((row) => spanOf(row.id, index.elements, rows.childrenOf)).filter(Boolean).map((span) => span.end);
        const start = dayNumber(element.start) ?? dayNumber(opts.start) ?? (ends.length ? Math.max(...ends) + 1 : dayNumber(opts.today) ?? dayNumber(String(doc.meta?.created || '').slice(0, 10)) ?? 0);
        element.start = dateOf(start);
        if (kind === 'task') {
            const days = Math.max(1, Math.round(Number(defaults?.elements?.[kind]?.days) || 5));
            const end = dayNumber(element.end);
            element.end = dateOf(end !== null && end >= start ? end : start + days - 1);
        } else delete element.end;
        doc.model.elements.push(element);
        diagram.nodes = diagram.nodes || [];
        diagram.nodes.push({ ref: element.id, x: 0, y: 0 });
        if (opts.before && opts.before !== element.id) placeRow(doc, diagram, element.id, opts.before);
        return { id: element.id, created };
    }

    if (placement === 'span') {
        const shown = new Set((diagram.lifelines || []).map((v) => v.ref));
        const covered = (opts.covered || []).filter((id) => shown.has(id) && index.elements.get(id)?.kind === 'lifeline');
        if (!covered.length) throw new EditError('needs-lifeline', `"${kind}" must be placed on a lifeline`);
        element.covered = covered.slice(0, 1);
        if (diagram.type === 'timing') {
            const axis = { start: 0, end: 10, step: 1, ...(diagram.timeAxis || {}) };
            const time = Number.isFinite(opts.time) ? opts.time : axis.start;
            element.time = Math.min(Math.max(time, axis.start), axis.end);
            element.duration = Math.min(Number.isFinite(opts.duration) ? opts.duration : axis.step * 2, axis.end - element.time);
        } else {
            // the first and the last of the chosen messages, in time order
            const order = timelineOrder(doc, diagram).filter((el) => el.kind === 'message').map((el) => el.id);
            const chosen = order.filter((id) => (opts.messages || []).includes(id));
            if (chosen.length < 2) throw new EditError('needs-two-messages', 'a duration constraint spans two messages');
            element.source = chosen[0];
            element.target = chosen[chosen.length - 1];
        }
        doc.model.elements.push(element);
        return { id: element.id, created };
    }

    if (placement === 'fragment') {
        const onAxis = new Set(timelineOrder(doc, diagram).map((el) => el.id));
        const messages = (opts.messages || []).filter((id) => onAxis.has(id));
        if (!messages.length) throw new EditError('needs-messages', 'a combined fragment encloses at least one message');
        element.operands = [{ ...(element.operands?.[0] || {}), messages }];
        doc.model.elements.push(element);
        return { id: element.id, created };
    }

    const size = naturalSize(element, defaults, notation, definition);
    const view = { ref: element.id, x: snap(x - size.w / 2, grid), y: snap(y - size.h / 2, grid) };
    if (size.stored) { view.w = size.w; view.h = size.h; }
    doc.model.elements.push(element);
    diagram.nodes = diagram.nodes || [];
    diagram.nodes.push(view);
    return { id: element.id, created };
}

/**
 * Show an element that already exists in the model as a node of a diagram (top-left corner at `x`,`y`).
 * Returns the new view, or null when the diagram already shows it.
 */
export function showElement(doc, diagramId, id, { rules = null, x = 0, y = 0 } = {}) {
    const diagram = requireDiagram(doc, diagramId);
    const element = createIndex(doc).elements.get(id);
    if (!element) throw new EditError('missing', `"${id}" not found`);
    const rule = rules?.diagrams?.[diagram.type];
    if (rule && !rule.elements.includes(element.kind)) throw new EditError('diagram-kind', `a ${diagram.type} diagram cannot show "${element.kind}"`);
    const arranged = isArranged(rules, diagram.type, element.kind);
    if (!arranged && placementOf(rules, diagram.type, element.kind) !== 'node') throw new EditError('placement', `"${element.kind}" is not a node of a ${diagram.type} diagram`);
    diagram.nodes = diagram.nodes || [];
    if (diagram.nodes.some((view) => view.ref === id)) return null;
    const view = arranged ? { ref: id, x: 0, y: 0 } : { ref: id, x: Math.round(x), y: Math.round(y) };
    diagram.nodes.push(view);
    return view;
}

/** Show a relation of the model as an edge of a diagram that shows both its ends. Returns the view or null. */
export function showRelation(doc, diagramId, id, { routing = 'straight' } = {}) {
    const diagram = requireDiagram(doc, diagramId);
    const relation = createIndex(doc).relations.get(id);
    if (!relation) throw new EditError('missing', `"${id}" not found`);
    const shown = usedIds(doc, diagram);
    if (shown.has(id)) return null;
    if (!shown.has(relation.source) || !shown.has(relation.target)) throw new EditError('not-shown', 'both ends must be shown in this diagram');
    const view = { ref: id, routing };
    diagram.edges = diagram.edges || [];
    diagram.edges.push(view);
    return view;
}

/**
 * Create a message between two lifelines of the diagram (null source = found, null target = lost).
 * sequence: `before` positions it on the time axis; timing: `time`; communication: a link is created when missing.
 */
export function addMessage(doc, diagramId, opts = {}) {
    const { rules = null, defaults = null, source = null, target = null, messageKind = 'sync', before = null, time = null } = opts;
    const sourceGate = opts.sourceGate === true;
    const targetGate = opts.targetGate === true;
    const diagram = requireDiagram(doc, diagramId);
    const index = createIndex(doc);
    if (rules && !rules.messageEnds?.[diagram.type]) throw new EditError('diagram-kind', `a ${diagram.type} diagram has no messages`);
    if (!messageKindsFor(rules, diagram.type).includes(messageKind)) {
        throw new EditError('message-kind', `message kind "${messageKind}" is not used in a ${diagram.type} diagram`);
    }
    const lifelines = lifelinesOf(doc, diagram, index);
    for (const end of [source, target]) {
        if (end !== null && !lifelines.has(end)) throw new EditError('message-end', 'a message connects lifelines of this diagram');
    }
    if (source === null && target === null) throw new EditError('message-end', 'a message needs at least one lifeline');
    if ((sourceGate || targetGate) && diagram.type !== 'sequence') throw new EditError('message-end', 'gates belong to sequence diagrams');
    if (source === null && messageKind !== 'found' && !sourceGate) throw new EditError('message-end', 'only a found message, or one from a gate, has no sender');
    if (target === null && messageKind !== 'lost' && !targetGate) throw new EditError('message-end', 'only a lost message, or one to a gate, has no receiver');
    if ((sourceGate && source !== null) || (targetGate && target !== null)) throw new EditError('message-end', 'a gate replaces the lifeline at that end');

    const extra = {};
    for (const key of ['label', 'name']) if (opts[key] !== undefined) extra[key] = opts[key];
    if (sourceGate) extra.sourceGate = true;
    if (targetGate) extra.targetGate = true;
    const element = newElement(doc, 'message', defaults, { ...extra, messageKind, source, target });
    // null ends are meaningful for lost / found messages, so they are stored explicitly
    element.source = source;
    element.target = target;
    const created = [element.id];

    if (diagram.type === 'communication') {
        const shownEdges = new Set((diagram.edges || []).map((v) => v.ref));
        const joins = (r) => (r.source === source && r.target === target) || (r.source === target && r.target === source);
        let link = doc.model.relations.find((r) => r.kind === 'link' && joins(r) && shownEdges.has(r.id));
        if (!link) {
            link = { id: newId(doc, 'link'), kind: 'link', source, target };
            doc.model.relations.push(link);
            diagram.edges = diagram.edges || [];
            diagram.edges.push({ ref: link.id, routing: 'straight' });
            created.push(link.id);
        }
        const existing = doc.model.elements.filter((e) => e.kind === 'message' && lifelines.has(e.source) && lifelines.has(e.target));
        element.order = existing.reduce((max, e) => Math.max(max, e.order ?? 0), 0) + 1;
        element.sequenceNumber = String(existing.length + 1);
        doc.model.elements.push(element);
    } else if (diagram.type === 'timing') {
        element.time = Number.isFinite(time) ? time : (diagram.timeAxis?.start ?? 0);
        doc.model.elements.push(element);
    } else {
        doc.model.elements.push(element);
        moveTimelineItem(doc, diagramId, element.id, before);
    }
    return { id: element.id, created };
}

/**
 * Whether a relation of `kind` may run from `sourceId` to `targetId` in this diagram. `except`: the relation that is being led
 * there; `pins` = { sourcePin, targetPin }: the terminals chosen for a wire.
 */
export function canConnect(doc, diagramId, kind, sourceId, targetId, { rules = null, except = null, pins = {} } = {}) {
    const fail = (reason, message) => ({ ok: false, reason, message });
    const diagram = getDiagram(doc, diagramId);
    if (!diagram) return fail('missing', `diagram "${diagramId}" not found`);
    const rule = rules?.diagrams?.[diagram.type];
    if (rule && !rule.relations.includes(kind)) return fail('diagram-kind', `a ${diagram.type} diagram cannot show "${kind}"`);
    const index = createIndex(doc);
    const source = index.elements.get(sourceId);
    const target = index.elements.get(targetId);
    if (!source) return fail('missing', `"${sourceId}" is not an element`);
    if (!target && !(kind === 'anchor' && index.relations.has(targetId))) return fail('missing', `"${targetId}" cannot be a target`);
    const shown = usedIds(doc, diagram);
    if (!shown.has(sourceId) || !shown.has(targetId)) return fail('not-shown', 'both ends must be shown in this diagram');
    if (sourceId === targetId && !(rules?.selfRelations || []).includes(kind)) return fail('self', `"${kind}" cannot connect an element to itself`);
    const c = rules?.relationEnds?.[kind];
    if (c) {
        if ((c.source && !c.source.includes(source.kind)) || c.notSource?.includes(source.kind)) {
            return fail('source-kind', `"${kind}" cannot start at a ${source.kind}`);
        }
        if (target && ((c.target && !c.target.includes(target.kind)) || c.notTarget?.includes(target.kind))) {
            return fail('target-kind', `"${kind}" cannot end at a ${target.kind}`);
        }
        if (hasValue(source, c.notSourceWhere)) return fail('source-kind', `"${kind}" cannot start at such a ${source.kind}`);
        if (hasValue(target, c.notTargetWhere)) return fail('target-kind', `"${kind}" cannot end at such a ${target.kind}`);
        if (c.sameKind && target && source.kind !== target.kind) {
            return fail('same-kind', `"${kind}" connects two elements of the same kind`);
        }
        if (c.either && !c.either.includes(source.kind) && !(target && c.either.includes(target.kind))) {
            return fail('either-kind', `"${kind}" needs a ${c.either.length > 3 ? `${c.either.slice(0, 3).join(', ')} … (a kind of no notation family)` : c.either.join(' or ')} at one end`);
        }
        // a tree: one parent at most, and never round in a circle
        const same = (doc.model.relations || []).filter((r) => r.kind === kind && r.id !== except);
        if (c.singleParent && same.some((r) => r.target === targetId)) return fail('single-parent', `"${targetId}" already has a parent`);
        // a wire needs an input pin that no other wire ends in
        if (c.pins && target && !freeInput(doc, target, rules, except)) return fail('pins', `every input of "${targetId}" has a wire already`);
        if (c.pins && sourceId === targetId && endsWhereItStarts(source, pins, rules)) return fail('self', `"${kind}" cannot connect a terminal of "${targetId}" to itself`);
        if (c.acyclic) {
            // (where an item may have several sources — a merge — all of them are followed)
            const up = new Map();
            for (const r of same) { if (up.has(r.target)) up.get(r.target).push(r.source); else up.set(r.target, [r.source]); }
            const seen = new Set([sourceId]);
            for (const cursor of seen) {
                if (cursor === targetId) return fail('cycle', `"${kind}" would lead back to where it starts`);
                for (const source of up.get(cursor) || []) seen.add(source);
            }
        }
    }
    return { ok: true };
}

/** Create a relation and its edge view. Throws EditError when the rules forbid it. */
export function addRelation(doc, diagramId, kind, sourceId, targetId, { rules = null, defaults = null, props = null, routing = null } = {}) {
    const check = canConnect(doc, diagramId, kind, sourceId, targetId, { rules, pins: props || undefined });
    if (!check.ok) throw new EditError(check.reason, check.message);
    const diagram = requireDiagram(doc, diagramId);
    const relation = { id: newId(doc, kind), kind, source: sourceId, target: targetId };
    assignProps(relation, defaults?.relations?.[kind]?.props);
    assignProps(relation, props);
    relation.source = sourceId;
    relation.target = targetId;
    if (rules?.relationEnds?.[kind]?.pins) {
        const index = createIndex(doc);
        if (!assignPins(doc, relation, { source: index.elements.get(sourceId), target: index.elements.get(targetId) }, rules)) throw new EditError('pins', `every input of "${targetId}" has a wire already`);
    }
    doc.model.relations.push(relation);
    diagram.edges = diagram.edges || [];
    diagram.edges.push({ ref: relation.id, routing: routing || defaults?.diagrams?.[diagram.type]?.routing?.[kind] || defaults?.relations?.[kind]?.routing || 'straight' });
    return { id: relation.id, created: [relation.id] };
}

/**
 * A tree diagram grows from the keyboard: add an item under `nodeId` (or, with `sibling`, beside it under the same
 * parent), of the same kind, joined by the diagram's tree relation. It is put below its parent, to the right of the
 * children already there; the caller may tidy the whole tree afterwards.
 * @returns {{ id: string, created: string[] }}
 */
export function addBranch(doc, diagramId, nodeId, { rules = null, defaults = null, notation = null, grid = 0, sibling = false } = {}) {
    const diagram = requireDiagram(doc, diagramId);
    const kind = treeRelationOf(rules, diagram.type);
    if (rules?.autoLayout?.algorithm?.[diagram.type] !== 'tree' || !kind) throw new EditError('diagram-kind', `a ${diagram.type} diagram is not a tree`);
    const index = createIndex(doc);
    const node = index.elements.get(nodeId);
    const viewOf = (id) => (diagram.nodes || []).find((v) => v.ref === id) || null;
    if (!node || !viewOf(nodeId)) throw new EditError('missing', `"${nodeId}" is not a node of "${diagramId}"`);
    let parentId = nodeId;
    if (sibling) {
        const up = (doc.model.relations || []).find((r) => r.kind === kind && r.target === nodeId);
        if (!up || !viewOf(up.source)) throw new EditError('root', 'the top of a tree has nothing beside it');
        parentId = up.source;
    }
    const parent = viewOf(parentId);
    const sideways = (rules?.autoLayout?.direction?.[diagram.type] ?? rules?.autoLayout?.direction?.default) === 'LR';
    const gap = { level: 50, sibling: 24, ...(rules?.autoLayout?.tree?.gap || {}) };
    const kids = (doc.model.relations || []).filter((r) => r.kind === kind && r.source === parentId).map((r) => viewOf(r.target)).filter(Boolean);
    const far = (view, axis, fallback) => view[axis] + (view[axis === 'x' ? 'w' : 'h'] ?? fallback);
    const x = sideways ? far(parent, 'x', 120) + gap.level : (kids.length ? Math.max(...kids.map((v) => far(v, 'x', 120))) + gap.sibling : parent.x);
    const y = sideways ? (kids.length ? Math.max(...kids.map((v) => far(v, 'y', 40))) + gap.sibling : parent.y) : far(parent, 'y', 40) + gap.level;
    const made = addElement(doc, diagramId, node.kind, { rules, defaults, notation, x, y, grid });
    try {
        const joined = addRelation(doc, diagramId, kind, parentId, made.id, { rules, defaults });
        return { id: made.id, created: [made.id, joined.id] };
    } catch (error) {                                                    // nothing hangs under a note
        removeItems(doc, made.created);
        throw error;
    }
}

/* ───────────────────────── items placed by what they say ───────────────────────── */

/** `list` with `id` before `beforeId` (null, or one that is not in it: last), or null when it is there already. */
function movedBefore(list, id, beforeId) {
    const next = list.filter((entry) => entry !== id);
    const at = beforeId === null ? -1 : next.indexOf(beforeId);
    next.splice(at < 0 ? next.length : at, 0, id);
    return next.some((entry, i) => entry !== list[i]) ? next : null;
}

/** Put an arranged item before another one: among the arranged items of the diagram, and in the list of its container. */
function placeBefore(doc, diagram, id, beforeId, rules) {
    const index = createIndex(doc);
    const nodes = diagram.nodes || [];
    // what is not arranged (a note) keeps its place in the drawing order
    const slots = nodes.flatMap((view, i) => (!rules || isArranged(rules, diagram.type, index.elements.get(view.ref)?.kind) ? [i] : []));
    const order = movedBefore(slots.map((i) => nodes[i].ref), id, beforeId);
    if (order) {
        const views = new Map(nodes.map((view) => [view.ref, view]));
        order.forEach((ref, k) => { nodes[slots[k]] = views.get(ref); });
    }
    const owner = index.elements.get(containerOf(doc, id));
    if (!owner?.members?.includes(id)) return !!order;
    let next = beforeId;
    if (next !== null && !owner.members.includes(next)) {
        // before an item of another container: where the order of the diagram puts it among its own
        const rank = new Map(nodes.map((view, i) => [view.ref, i]));
        next = owner.members.find((member) => member !== id && rank.get(member) > rank.get(id)) ?? null;
    }
    const members = movedBefore(owner.members, id, next);
    if (members) owner.members = members;
    return !!order || !!members;
}

/** Whether a node or a line of a diagram is on a hidden layer: the picture is drawn as if it were not there. */
const isHidden = (doc, diagramId, ref) => layerOf(doc, diagramId, ref)?.visible === false;

/** Hang an arranged item on another one in the tree of its diagram (null: on none). */
function placeUnder(doc, diagramId, id, parentId, { rules, defaults }) {
    const none = { changed: false, created: [] };
    const diagram = requireDiagram(doc, diagramId);
    const kind = treeRelationOf(rules, diagram.type);
    if (!kind) return none;
    // the tree is made of the lines this diagram shows (of two to one item the first that is seen, as in the picture); the model may hold others
    const lines = new Map((doc.model.relations || []).filter((r) => r.kind === kind).map((r) => [r.id, r]));
    const shown = (diagram.edges || []).flatMap((view) => lines.get(view.ref) || []);
    const up = new Map([...lines.values(), ...[...shown].reverse()].map((r) => [r.target, r]));
    const isCovered = (r) => isHidden(doc, diagramId, r.id) || isHidden(doc, diagramId, r.source);
    const joined = shown.find((r) => r.target === id && !isCovered(r)) || up.get(id) || null;
    const isShown = shown.includes(joined);
    // what is hung on an item is to be seen there: its line goes to the layer of the item when it is new here, or on a hidden one
    const layer = layerOf(doc, diagramId, id);
    const show = (line, isNew = false) => !!layer && (isNew || (layer.visible !== false && isHidden(doc, diagramId, line))) && setLayer(doc, diagramId, [line], layer.id).length > 0;
    if ((isShown ? joined.source : null) === parentId) return parentId === null ? none : { changed: show(joined.id), created: [] };
    if (parentId === null) {
        // what hangs on an item of a hidden layer only looks as if it began a tree
        if (isCovered(joined)) return none;
        return { changed: removeItems(doc, [joined.id]).length > 0, created: [] };
    }
    const seen = new Set();
    for (let at = parentId; at !== undefined && !seen.has(at); at = up.get(at)?.source) { if (at === id) return none; seen.add(at); }
    if (joined && !isShown) {
        const check = canConnect(doc, diagramId, kind, parentId, id, { rules, except: joined.id });
        if (!check.ok) throw new EditError(check.reason, check.message);
        diagram.edges = [...(diagram.edges || []), { ref: joined.id, routing: 'straight' }];
        show(joined.id, true);
        if (joined.source === parentId) return { changed: true, created: [] };
    }
    if (joined) { const turned = reconnectRelation(doc, diagramId, joined.id, 'source', parentId, { rules }); return { changed: show(joined.id) || turned, created: [] }; }
    const made = addRelation(doc, diagramId, kind, parentId, id, { rules, defaults }).id;
    show(made, true);
    return { changed: true, created: [made] };
}

/**
 * Give an arranged item another place. Where such an item is drawn follows from what it says, so its place is no point:
 *   container   the element that holds it (null = none)
 *   parent      the item it hangs on in the tree of the diagram (null = it begins one)
 *   before      the item it comes before (null = last)
 *   props       its properties that say where it is (a position from 0 to 1, a score …)
 * What is left out stays as it is. A place that cannot be — in itself, under one of its own branches — changes nothing,
 * and neither does one that is refused (EditError).
 * @returns {{ changed: boolean, created: string[] }} created = the ids of relations made for it
 */
export function placeItem(doc, diagramId, id, at = {}, { rules = null, defaults = null } = {}) {
    const diagram = requireDiagram(doc, diagramId);
    const index = createIndex(doc);
    if (!index.elements.has(id) || !diagram.nodes?.some((view) => view.ref === id)) throw new EditError('missing', `"${id}" is not a node of "${diagramId}"`);
    if (rules && !isArranged(rules, diagram.type, index.elements.get(id).kind)) throw new EditError('placement', `"${id}" is not placed by what it says`);
    let changed = false;
    const created = [];
    const { container, parent, before, props } = at || {};
    // (first of all what may be refused)
    if (parent === null || (index.elements.has(parent) && parent !== id)) {
        const hung = placeUnder(doc, diagramId, id, parent, { rules, defaults });
        changed = hung.changed || changed;
        created.push(...hung.created);
    }
    // (what a hidden element holds only looks as if nothing did)
    const isFree = container === null && !isHidden(doc, diagramId, containerOf(doc, id));
    if (isFree || (index.elements.has(container) && !descendantsOf(doc, [id]).has(container))) changed = assignContainer(doc, id, container) || changed;
    if (before !== undefined && before !== id) changed = placeBefore(doc, diagram, id, before, rules) || changed;
    if (props) changed = updateItem(doc, id, props) || changed;
    return { changed, created };
}

/* ───────────────────────── Gantt chart: rows, dates, levels ───────────────────────── */

/** The list a row is ordered in: the members of its summary task, or (top level) the nodes of the diagram. */
function rowList(doc, diagram, id) {
    const { parentOf } = taskRows(doc, diagram);
    const parent = parentOf.get(id) ?? null;
    if (parent) return { parent, list: createIndex(doc).elements.get(parent).members, key: (entry) => entry, make: (ref) => ref };
    return { parent: null, list: diagram.nodes, key: (entry) => entry.ref, make: (ref) => ({ ref, x: 0, y: 0 }) };
}

/** Put a row before another one — into the level that one is on. */
function placeRow(doc, diagram, id, beforeId) {
    const index = createIndex(doc);
    const from = rowList(doc, diagram, id);
    const to = rowList(doc, diagram, beforeId);
    if (from.parent !== to.parent) {
        if (from.parent) { const members = index.elements.get(from.parent).members; members.splice(members.indexOf(id), 1); if (!members.length) delete index.elements.get(from.parent).members; }
        if (to.parent) to.list.push(id);
    }
    const list = rowList(doc, diagram, id);
    const at = list.list.findIndex((entry) => list.key(entry) === id);
    const [moved] = list.list.splice(at, 1);
    const before = list.list.findIndex((entry) => list.key(entry) === beforeId);
    list.list.splice(before < 0 ? list.list.length : before, 0, moved);
}

/**
 * Move rows of a Gantt chart in time by whole days. A summary task takes everything under it along.
 * @returns {string[]} the ids of the rows whose dates changed
 */
export function shiftTasks(doc, diagramId, ids, days) {
    const diagram = requireDiagram(doc, diagramId);
    const delta = Math.round(Number(days) || 0);
    if (!delta) return [];
    const { childrenOf } = taskRows(doc, diagram);
    const index = createIndex(doc);
    const leaves = new Set();
    for (const id of ids) if (ROW_KINDS.has(index.elements.get(id)?.kind)) leavesOf(id, childrenOf, [], new Set()).forEach((leaf) => leaves.add(leaf));
    const moved = [];
    for (const id of leaves) {
        const element = index.elements.get(id);
        const start = dayNumber(element.start);
        if (start === null) continue;
        element.start = dateOf(start + delta);
        const end = dayNumber(element.end);
        if (element.kind === 'task' && end !== null) element.end = dateOf(end + delta);
        moved.push(id);
    }
    return moved;
}

/** Make a task longer or shorter at one edge ('start' | 'end') by whole days; it keeps at least one day. */
export function resizeTask(doc, id, edge, days) {
    const element = createIndex(doc).elements.get(id);
    if (element?.kind !== 'task') throw new EditError('task', `"${id}" is not a task`);
    if (element.members?.length) throw new EditError('task', 'a summary task is as long as what is under it');
    const start = dayNumber(element.start);
    const end = dayNumber(element.end);
    const delta = Math.round(Number(days) || 0);
    if (start === null || end === null || !delta) return false;
    if (edge === 'start') element.start = dateOf(Math.min(end, start + delta));
    else element.end = dateOf(Math.max(start, end + delta));
    return dayNumber(element.start) !== start || dayNumber(element.end) !== end;
}

/** Move a row one place up (-1) or down (+1) among the rows of its level. */
export function moveRow(doc, diagramId, id, step) {
    const diagram = requireDiagram(doc, diagramId);
    const { rows, parentOf } = taskRows(doc, diagram);
    if (!rows.some((row) => row.id === id)) throw new EditError('missing', `"${id}" is not a row of "${diagramId}"`);
    const siblings = rows.filter((row) => (parentOf.get(row.id) ?? null) === (parentOf.get(id) ?? null)).map((row) => row.id);
    const at = siblings.indexOf(id);
    const other = siblings[at + (step < 0 ? -1 : 1)];
    if (!other) return false;
    const { list, key } = rowList(doc, diagram, id);
    const a = list.findIndex((entry) => key(entry) === id);
    const b = list.findIndex((entry) => key(entry) === other);
    [list[a], list[b]] = [list[b], list[a]];
    return true;
}

/** Put a row under the task above it on the same level: that task becomes a summary task. */
export function indentRow(doc, diagramId, id) {
    const diagram = requireDiagram(doc, diagramId);
    const { rows, parentOf } = taskRows(doc, diagram);
    const siblings = rows.filter((row) => (parentOf.get(row.id) ?? null) === (parentOf.get(id) ?? null));
    const at = siblings.findIndex((row) => row.id === id);
    if (at < 0) throw new EditError('missing', `"${id}" is not a row of "${diagramId}"`);
    const above = siblings[at - 1];
    if (!above || above.element.kind !== 'task') throw new EditError('indent', 'there is no task above to put it under');
    const old = parentOf.get(id);
    const index = createIndex(doc);
    if (old) { const members = index.elements.get(old).members; members.splice(members.indexOf(id), 1); }
    above.element.members = [...(above.element.members || []), id];
    return true;
}

/** Take a row out from under its summary task: it becomes the row after that task, on that task's level. */
export function outdentRow(doc, diagramId, id) {
    const diagram = requireDiagram(doc, diagramId);
    const { parentOf } = taskRows(doc, diagram);
    const parent = parentOf.get(id);
    if (!parent) throw new EditError('indent', 'the row is on the top level already');
    const index = createIndex(doc);
    const element = index.elements.get(parent);
    element.members.splice(element.members.indexOf(id), 1);
    if (!element.members.length) delete element.members;
    const grand = parentOf.get(parent) ?? null;
    if (grand) {
        const members = index.elements.get(grand).members;
        members.splice(members.indexOf(parent) + 1, 0, id);
    } else {
        const nodes = diagram.nodes;
        const [view] = nodes.splice(nodes.findIndex((v) => v.ref === id), 1);
        nodes.splice(nodes.findIndex((v) => v.ref === parent) + 1, 0, view);
    }
    return true;
}

/* ───────────────────────── removing ───────────────────────── */

/**
 * Remove elements / relations from the model and from every diagram, with everything that cannot exist without
 * them: relations at a removed end, messages of a removed lifeline, notes' anchors, emptied fragments.
 * @returns {string[]} ids actually removed
 */
export function removeItems(doc, ids) {
    const index = createIndex(doc);
    const gone = new Set([...ids].filter((id) => index.elements.has(id) || index.relations.has(id)));
    if (!gone.size) return [];
    let grew = true;
    while (grew) {
        grew = false;
        const add = (id) => { if (!gone.has(id)) { gone.add(id); grew = true; } };
        for (const rel of doc.model.relations) {
            if (gone.has(rel.source) || gone.has(rel.target)) add(rel.id);
        }
        for (const el of doc.model.elements) {
            if (gone.has(el.id)) continue;
            if (el.kind === 'message') {
                if ((!isNil(el.source) && gone.has(el.source)) || (!isNil(el.target) && gone.has(el.target))) add(el.id);
            } else if (COVERING_KINDS.has(el.kind)) {
                const covered = el.covered || [];
                if (covered.length && covered.every((c) => gone.has(c))) add(el.id);
                // a duration constraint measures between two messages: it cannot outlive either of them
                else if (el.kind === 'durationConstraint' && [el.source, el.target].some((m) => !isNil(m) && gone.has(m))) add(el.id);
            } else if (el.kind === 'fragment') {
                const refs = (el.operands || []).flatMap((op) => op.messages || []);
                if (refs.length && refs.every((m) => gone.has(m))) add(el.id);
            }
        }
    }
    doc.model.elements = doc.model.elements.filter((el) => !gone.has(el.id));
    doc.model.relations = doc.model.relations.filter((rel) => !gone.has(rel.id));
    const keep = (list) => list.filter((id) => !gone.has(id));
    for (const el of doc.model.elements) {
        if (el.members) { el.members = keep(el.members); if (!el.members.length) delete el.members; }
        if (el.covered) el.covered = keep(el.covered);
        if (el.executions) el.executions = el.executions.filter((x) => !gone.has(x.from) && !(x.to !== undefined && gone.has(x.to)));
        if (el.regions) {
            for (const region of el.regions) region.members = keep(region.members || []);
            if (el.regions.every((region) => !region.members.length)) delete el.regions;
        }
        if (el.operands) {
            for (const op of el.operands) op.messages = keep(op.messages || []);
            el.operands = el.operands.filter((op) => op.messages.length);
        }
    }
    for (const rel of doc.model.relations) {
        if (rel.associationClass && gone.has(rel.associationClass)) delete rel.associationClass;
    }
    for (const diagram of doc.diagrams || []) {
        for (const key of ['nodes', 'edges', 'lifelines', 'messages', 'fragments']) {
            if (diagram[key]) diagram[key] = diagram[key].filter((view) => !gone.has(view.ref));
        }
        pruneGroups(diagram);
    }
    return [...gone];
}

/* ───────────────────────── updating ───────────────────────── */

/** Structural equality of JSON values; object key order does not matter. */
export function sameJson(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) return a.length === b.length && a.every((v, i) => sameJson(v, b[i]));
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameJson(a[k], b[k]));
}

function applyPatch(target, patch, { keepNull = [] } = {}) {
    let changed = false;
    for (const [key, value] of Object.entries(patch || {})) {
        if (UNSAFE_KEYS.has(key) || key === 'id' || key === 'kind') continue;
        const empty = value === undefined || value === '' || (value === null && !keepNull.includes(key))
            || (Array.isArray(value) && value.length === 0);
        if (empty) {
            // an explicit empty list already means "none": leaving it alone keeps a no-op edit a no-op
            const alreadyEmpty = Array.isArray(target[key]) && target[key].length === 0;
            if (key in target && !alreadyEmpty) { delete target[key]; changed = true; }
        } else if (!sameJson(target[key], value)) {
            target[key] = cloneJson(value);
            changed = true;
        }
    }
    return changed;
}

/** Set properties of an element or relation. Empty values ('' / null / []) remove the property. */
export function updateItem(doc, id, patch) {
    const index = createIndex(doc);
    const item = index.elements.get(id) || index.relations.get(id);
    if (!item) throw new EditError('missing', `"${id}" not found`);
    const before = item.rotation || 0;
    const pins = item.kind === 'logicBlock' ? pinsOf(item) : null;
    const changed = applyPatch(item, patch, { keepNull: item.kind === 'message' ? ['source', 'target'] : [] });
    if (changed && pins) renamePins(doc, item, pins);
    // turned by a quarter it is as wide as it was tall: a size it was given turns with it, around the middle
    if (changed && ((item.rotation || 0) - before) % 180 !== 0) {
        for (const view of doc.diagrams.flatMap((diagram) => (diagram.nodes || []).filter((v) => v.ref === id && v.w > 0 && v.h > 0))) {
            const { x, y, w, h } = view;
            Object.assign(view, { x: Math.round(x + (w - h) / 2), y: Math.round(y + (h - w) / 2), w: h, h: w });
        }
    }
    return changed;
}

/** Set properties of a diagram (name, editable, frame, canvas, timeAxis, messageSpacing, lineJumps, style). */
export function updateDiagram(doc, diagramId, patch) {
    const diagram = requireDiagram(doc, diagramId);
    const { nodes, edges, lifelines, messages, fragments, layers, groups, type, ...rest } = patch || {};
    return applyPatch(diagram, rest);
}

function viewOf(diagram, ref) {
    for (const key of ['nodes', 'edges', 'lifelines', 'messages', 'fragments']) {
        const view = (diagram[key] || []).find((v) => v.ref === ref);
        if (view) return view;
    }
    return null;
}

/** Set view properties of one node / edge / lifeline in a diagram (variant, routing, style …). */
export function updateView(doc, diagramId, ref, patch) {
    const view = viewOf(requireDiagram(doc, diagramId), ref);
    if (!view) throw new EditError('missing', `"${ref}" has no view in "${diagramId}"`);
    const { ref: ignored, ...rest } = patch || {};
    return applyPatch(view, rest);
}

/* ───────────────────────── geometry ───────────────────────── */

/** An element with everything nested in it (members and region members, transitively). */
export function descendantsOf(doc, ids) {
    const index = createIndex(doc);
    const all = new Set();
    const visit = (id) => {
        if (all.has(id)) return;
        all.add(id);
        const el = index.elements.get(id);
        if (!el) return;
        for (const m of el.members || []) visit(m);
        for (const region of el.regions || []) for (const m of region.members || []) visit(m);
    };
    for (const id of ids) visit(id);
    return all;
}

/** Move nodes (with what is nested in them) by dx/dy; waypoints of edges inside the moved group follow. */
export function moveNodes(doc, diagramId, ids, dx, dy) {
    const diagram = requireDiagram(doc, diagramId);
    if (!dx && !dy) return [];
    const moving = descendantsOf(doc, ids);
    const moved = [];
    for (const view of diagram.nodes || []) {
        if (!moving.has(view.ref)) continue;
        view.x += dx;
        view.y += dy;
        moved.push(view.ref);
    }
    const index = createIndex(doc);
    for (const view of diagram.edges || []) {
        if (!view.waypoints?.length) continue;
        const rel = index.relations.get(view.ref);
        if (rel && moving.has(rel.source) && moving.has(rel.target)) {
            for (const p of view.waypoints) { p.x += dx; p.y += dy; }
        }
    }
    return moved;
}

export function setNodeRect(doc, diagramId, id, rect) {
    const view = (requireDiagram(doc, diagramId).nodes || []).find((v) => v.ref === id);
    if (!view) throw new EditError('missing', `"${id}" is not a node of "${diagramId}"`);
    view.x = Math.round(rect.x);
    view.y = Math.round(rect.y);
    if (Number.isFinite(rect.w)) view.w = Math.max(0, Math.round(rect.w));
    if (Number.isFinite(rect.h)) view.h = Math.max(0, Math.round(rect.h));
    return view;
}

/** Replace the waypoints of an edge (none → the router's default path). */
export function setWaypoints(doc, diagramId, relationId, points) {
    const view = (requireDiagram(doc, diagramId).edges || []).find((v) => v.ref === relationId);
    if (!view) throw new EditError('missing', `"${relationId}" is not an edge of "${diagramId}"`);
    if (points && points.length) view.waypoints = points.slice(0, 64).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
    else delete view.waypoints;
    return view;
}

/** Sequence diagram: store the x of lifelines (auto-spaced ones get pinned before one of them is dragged). */
export function setLifelineX(doc, diagramId, positions) {
    const diagram = requireDiagram(doc, diagramId);
    let changed = false;
    for (const view of diagram.lifelines || []) {
        const x = positions[view.ref];
        if (!Number.isFinite(x) || view.x === Math.round(x)) continue;
        view.x = Math.round(x);
        changed = true;
    }
    if (changed) {
        // auto-spacing walks the array in order, so keep it sorted left to right
        diagram.lifelines.sort((a, b) => (a.x ?? Infinity) - (b.x ?? Infinity));
    }
    return changed;
}

/* ───────────────────────── nesting ───────────────────────── */

/** The element that lists `id` as a member (or region member), or null. */
export function containerOf(doc, id) {
    for (const el of doc.model.elements) {
        if (el.members?.includes(id)) return el.id;
        if (el.regions?.some((region) => (region.members || []).includes(id))) return el.id;
    }
    return null;
}

/** Nest `id` in `containerId` (null = top level). A state nests through its regions. */
export function assignContainer(doc, id, containerId = null, { region = 0 } = {}) {
    const index = createIndex(doc);
    if (containerId !== null) {
        for (const each of [containerId, id]) if (!index.elements.has(each)) throw new EditError('missing', `"${each}" not found`);
        if (descendantsOf(doc, [id]).has(containerId)) throw new EditError('inside-itself', 'an element cannot be nested in itself');
    }
    let changed = false;
    for (const el of doc.model.elements) {
        if (el.id === containerId) continue;
        if (el.members?.includes(id)) {
            el.members = el.members.filter((m) => m !== id);
            if (!el.members.length) delete el.members;
            changed = true;
        }
        if (el.regions?.some((r) => (r.members || []).includes(id))) {
            for (const r of el.regions) r.members = (r.members || []).filter((m) => m !== id);
            if (el.regions.every((r) => !r.members.length)) delete el.regions;
            changed = true;
        }
    }
    if (containerId === null) return changed;
    const container = index.elements.get(containerId);
    if (container.kind === 'state') {
        if (!container.regions?.length) container.regions = [{ members: [] }];
        if (!container.regions.some((r) => (r.members || []).includes(id))) {
            const target = container.regions[Math.min(region, container.regions.length - 1)];
            target.members = [...(target.members || []), id];
            changed = true;
        }
    } else if (!container.members?.includes(id)) {
        container.members = [...(container.members || []), id];
        changed = true;
    }
    return changed;
}

/* ───────────────────────── diagrams ───────────────────────── */

/**
 * Add an empty diagram. With `start` it begins with what the defaults give a new diagram of its type
 * (element-defaults.json diagrams.<type>.start: [{ kind, props?, members?: [the same …], children?: [the same …] }]) —
 * the four fields of a SWOT matrix, the main branch of a git graph; members are in it, children hang on it in the tree
 * of the diagram (the categories of a fishbone). An entry with `source` and `target` is a relation between two of the
 * elements before it, by their number in the order they are made (0 = the first): { kind, source, target, props? }.
 */
export function addDiagram(doc, type, { rules = null, defaults = null, name = null, start = false } = {}) {
    if (rules && !rules.diagrams?.[type]) throw new EditError('diagram-kind', `unknown diagram type "${type}"`);
    const entry = defaults?.diagrams?.[type] || {};
    const base = name || entry.name || type;
    const used = new Set((doc.diagrams || []).map((d) => d.name));
    let label = base;
    for (let n = 2; used.has(label); n += 1) label = `${base} ${n}`;
    const diagram = { id: newId(doc, 'd'), type, name: label, editable: true, frame: { show: true }, nodes: [], edges: [] };
    if (rules?.messageEnds?.[type] && type !== 'communication') diagram.lifelines = [];
    assignProps(diagram, entry.props);
    doc.diagrams = doc.diagrams || [];
    doc.diagrams.push(diagram);
    const made = [];
    const add = (items, { container = null, parent = null } = {}) => {
        for (const item of items || []) {
            if (item.source !== undefined) {
                addRelation(doc, diagram.id, item.kind, made[item.source], made[item.target], { rules, defaults, props: item.props || null });
                continue;
            }
            const { id } = addElement(doc, diagram.id, item.kind, { rules, defaults, props: item.props || null });
            made.push(id);
            if (container) assignContainer(doc, id, container);
            if (parent) addRelation(doc, diagram.id, treeRelationOf(rules, type), parent, id, { rules, defaults });
            add(item.members, { container: id });
            add(item.children, { parent: id });
        }
    };
    if (start) add(entry.start);
    return { id: diagram.id };
}

/** Remove a diagram; `purge` also removes the model items no other diagram shows. The last diagram stays. */
export function removeDiagram(doc, diagramId, { purge = true } = {}) {
    const diagram = requireDiagram(doc, diagramId);
    if (doc.diagrams.length <= 1) throw new EditError('last-diagram', 'a document keeps at least one diagram');
    const mine = usedIds(doc, diagram);
    doc.diagrams = doc.diagrams.filter((d) => d !== diagram);
    if (!purge) return [];
    const others = new Set();
    for (const d of doc.diagrams) for (const id of usedIds(doc, d)) others.add(id);
    return removeItems(doc, [...mine].filter((id) => !others.has(id)));
}

/** Model items that no diagram shows (left behind by imports or by removeDiagram without purge). */
export function orphanIds(doc) {
    const used = new Set();
    for (const d of doc.diagrams || []) for (const id of usedIds(doc, d)) used.add(id);
    const out = [];
    for (const el of doc.model.elements) if (!used.has(el.id)) out.push(el.id);
    for (const rel of doc.model.relations) if (!used.has(rel.id)) out.push(rel.id);
    return out;
}

/* ───────────────────────── clipboard ───────────────────────── */

export const CLIPBOARD_FORMAT = 'uml4agent-clipboard';
/** What was copied under the product's former name can still be pasted. */
export const LEGACY_CLIPBOARD_FORMATS = Object.freeze(['umlmaker-clipboard']);

/**
 * What a copy takes along: the chosen nodes with everything nested in them, and every relation of the diagram that
 * runs between two copied elements (plus a note's anchor to a copied relation). Plain JSON, independent of the document.
 * @returns {object|null} null when none of the ids is a node of the diagram
 */
export function copyItems(doc, diagramId, ids) {
    const diagram = requireDiagram(doc, diagramId);
    const nodeViews = new Map((diagram.nodes || []).map((v) => [v.ref, v]));
    const edgeViews = new Map((diagram.edges || []).map((v) => [v.ref, v]));
    const wanted = descendantsOf(doc, [...ids].filter((id) => nodeViews.has(id)));
    const elements = doc.model.elements.filter((el) => wanted.has(el.id) && nodeViews.has(el.id));
    if (!elements.length) return null;
    const taken = new Set(elements.map((el) => el.id));
    const relations = doc.model.relations.filter((rel) => edgeViews.has(rel.id) && taken.has(rel.source) && taken.has(rel.target));
    const lines = new Set(relations.map((rel) => rel.id));
    for (const rel of doc.model.relations) {
        if (rel.kind === 'anchor' && edgeViews.has(rel.id) && taken.has(rel.source) && lines.has(rel.target)) relations.push(rel);
    }
    const clip = {
        format: CLIPBOARD_FORMAT,
        version: 1,
        diagramType: diagram.type,
        elements: elements.map(cloneJson),
        relations: relations.map(cloneJson),
        nodes: elements.map((el) => cloneJson(nodeViews.get(el.id))),
        edges: relations.map((rel) => cloneJson(edgeViews.get(rel.id))),
    };
    // groups that were copied whole, and the definitions of the custom shapes among the copied elements
    const groups = groupsOf(diagram).filter((g) => groupNodeIds(diagram, g.id).every((id) => taken.has(id)));
    if (groups.length) clip.groups = groups.map(cloneJson);
    const shapes = [...new Set(elements.filter((el) => el.kind === 'shape').map((el) => el.shape))].map((id) => shapeOf(doc, id)).filter(Boolean);
    if (shapes.length) clip.shapes = shapes.map(cloneJson);
    return clip;
}

/**
 * Add what copyItems took as new items of a diagram, moved by dx / dy. Every item gets a fresh id and the references
 * between the pasted items follow. Kinds the diagram type cannot show are left out (with the relations at them).
 * Copied groups stay groups; the pasted items land on the bottom layer (the caller moves them to the layer in use).
 * The clipboard is what the browser's storage holds, so it is not trusted: a node without a position is put at 0, and
 * a bend of a line that is no point is left out.
 * @returns {{ ids: string[], elements: string[], relations: string[], roots: string[] }} roots = pasted nodes that are
 *          not nested in another pasted node (the caller decides which container they land in)
 */
export function pasteItems(doc, diagramId, clip, { rules = null, dx = 0, dy = 0 } = {}) {
    if (!clip || !(clip.format === CLIPBOARD_FORMAT || LEGACY_CLIPBOARD_FORMATS.includes(clip.format)) || !Array.isArray(clip.elements)) throw new EditError('clipboard', 'there is nothing to paste');
    const diagram = requireDiagram(doc, diagramId);
    const rule = rules?.diagrams?.[diagram.type];
    const arranged = (el) => isArranged(rules, diagram.type, el.kind);
    const fits = (el) => !rule || (rule.elements.includes(el.kind) && (arranged(el) || placementOf(rules, diagram.type, el.kind) === 'node'));
    const elements = clip.elements.filter(fits);
    if (!elements.length) throw new EditError('diagram-kind', `a ${diagram.type} diagram cannot show what was copied`);

    const index = createIndex(doc);
    const taken = new Set([...index.elements.keys(), ...index.relations.keys(), ...index.diagrams.keys()]);
    const fresh = (base) => {
        let n = 1;
        while (taken.has(`${base}_${n}`)) n += 1;
        taken.add(`${base}_${n}`);
        return `${base}_${n}`;
    };
    const map = new Map();
    for (const el of elements) map.set(el.id, fresh(el.kind));
    const relations = [];
    for (const rel of clip.relations || []) {
        if (rule && !rule.relations.includes(rel.kind)) continue;
        if (map.has(rel.source) && map.has(rel.target)) { relations.push(rel); map.set(rel.id, fresh(rel.kind)); }
    }
    for (const rel of clip.relations || []) {      // anchors to relations that made it
        if (map.has(rel.id) || rel.kind !== 'anchor' || (rule && !rule.relations.includes('anchor'))) continue;
        if (map.has(rel.source) && map.has(rel.target)) { relations.push(rel); map.set(rel.id, fresh(rel.kind)); }
    }
    const follow = (list) => (list || []).map((id) => map.get(id)).filter(Boolean);
    const nested = new Set();
    const shapeIds = new Map();      // a shape definition the document lacks comes along (under a new id when the id is taken)
    for (const def of clip.shapes || []) if (def && typeof def.id === 'string') shapeIds.set(def.id, defineShape(doc, def));
    for (const el of elements) {
        const copy = cloneJson(el);
        copy.id = map.get(el.id);
        if (copy.kind === 'shape' && shapeIds.has(copy.shape)) copy.shape = shapeIds.get(copy.shape);
        if (copy.members) { copy.members = follow(copy.members); for (const m of copy.members) nested.add(m); if (!copy.members.length) delete copy.members; }
        if (copy.regions) {
            for (const region of copy.regions) { region.members = follow(region.members); for (const m of region.members) nested.add(m); }
            if (copy.regions.every((region) => !region.members.length)) delete copy.regions;
        }
        delete copy.executions;      // they name messages, and messages are not copied
        // what it is common to: the copies where these were copied too, else what it named, if that was in this document
        if (copy.covered) {
            copy.covered = [...new Set([].concat(copy.covered).filter((id) => map.has(id) || index.elements.has(id)).map((id) => map.get(id) ?? id))];
            if (!copy.covered.length) delete copy.covered;
        }
        doc.model.elements.push(copy);
    }
    for (const rel of relations) {
        const copy = cloneJson(rel);
        copy.id = map.get(rel.id);
        copy.source = map.get(rel.source);
        copy.target = map.get(rel.target);
        if (copy.associationClass) { if (map.has(copy.associationClass)) copy.associationClass = map.get(copy.associationClass); else delete copy.associationClass; }
        doc.model.relations.push(copy);
    }
    diagram.nodes = diagram.nodes || [];
    const at = (value, by) => Math.round((Number.isFinite(value) ? value : 0) + by);
    const byContent = new Set(elements.filter(arranged).map((el) => el.id));
    for (const view of clip.nodes || []) {
        if (!view || !map.has(view.ref)) continue;
        const copy = { ...cloneJson(view), ref: map.get(view.ref), x: at(view.x, dx), y: at(view.y, dy) };
        if (byContent.has(view.ref)) { copy.x = 0; copy.y = 0; delete copy.w; delete copy.h; }
        delete copy.layer;
        diagram.nodes.push(copy);
    }
    diagram.edges = diagram.edges || [];
    relations.forEach((rel) => {
        const view = (clip.edges || []).find((v) => v && v.ref === rel.id) || { ref: rel.id, routing: 'straight' };
        const copy = { ...cloneJson(view), ref: map.get(rel.id) };
        delete copy.layer;
        if (copy.waypoints) copy.waypoints = (Array.isArray(copy.waypoints) ? copy.waypoints : []).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)).map((p) => ({ x: at(p.x, dx), y: at(p.y, dy) }));
        diagram.edges.push(copy);
    });
    if (Array.isArray(clip.groups) && clip.groups.length) {
        const groupIds = new Map();
        for (const group of clip.groups) groupIds.set(group.id, newGroupId(doc, [...groupIds.values()]));
        const copies = clip.groups.map((group) => {
            const copy = { id: groupIds.get(group.id), members: (group.members || []).map((m) => map.get(m) || groupIds.get(m)).filter(Boolean) };
            if (group.name) copy.name = group.name;
            return copy;
        });
        diagram.groups = [...groupsOf(diagram), ...copies];
        pruneGroups(diagram);
    }
    // an arranged item comes to stand after the one it was copied from — in its container, under its parent — when that is there
    const own = new Set(diagram.nodes.map((view) => view.ref));
    const tree = treeRelationOf(rules, diagram.type);
    const joined = [];
    for (const el of elements) {
        const id = map.get(el.id);
        if (!byContent.has(el.id) || nested.has(id) || !own.has(el.id) || !index.elements.has(el.id)) continue;
        const parent = tree ? (doc.model.relations || []).find((r) => r.kind === tree && r.target === el.id)?.source : null;
        const hangs = (doc.model.relations || []).some((r) => r.kind === tree && r.target === id);
        joined.push(...placeItem(doc, diagramId, id, { container: containerOf(doc, el.id), ...(parent && !hangs && own.has(parent) ? { parent } : {}) }, { rules }).created);
    }
    const newElements = elements.map((el) => map.get(el.id));
    const newRelations = [...relations.map((rel) => map.get(rel.id)), ...joined];
    return { ids: [...newElements, ...newRelations], elements: newElements, relations: newRelations, roots: newElements.filter((id) => !nested.has(id)) };
}

/* ───────────────────────── arranging ───────────────────────── */

/** Of the given nodes, those that are not nested in another of them (moving a container moves what it holds). */
function outermost(doc, ids) {
    const all = new Set(ids);
    return ids.filter((id) => {
        const guard = new Set();
        let owner = containerOf(doc, id);
        while (owner && !guard.has(owner)) {
            if (all.has(owner)) return false;
            guard.add(owner);
            owner = containerOf(doc, owner);
        }
        return true;
    });
}

const ALIGNMENTS = {
    left: (box, r) => [box.x - r.x, 0],
    center: (box, r) => [box.x + box.w / 2 - (r.x + r.w / 2), 0],
    right: (box, r) => [box.x + box.w - (r.x + r.w), 0],
    top: (box, r) => [0, box.y - r.y],
    middle: (box, r) => [0, box.y + box.h / 2 - (r.y + r.h / 2)],
    bottom: (box, r) => [0, box.y + box.h - (r.y + r.h)],
};

function boxOf(list) {
    const x = Math.min(...list.map((r) => r.x)), y = Math.min(...list.map((r) => r.y));
    return { x, y, w: Math.max(...list.map((r) => r.x + r.w)) - x, h: Math.max(...list.map((r) => r.y + r.h)) - y };
}

/**
 * What aligning and distributing treat as one piece: a node, or — when every node of a group is among the chosen
 * ones — the group, with the box around it.
 * @returns {{ ids: string[], rect: {x,y,w,h} }[]}
 */
function arrangeUnits(doc, diagramId, chosen, rects) {
    const diagram = requireDiagram(doc, diagramId);
    const picked = new Set(chosen);
    const units = [];
    const used = new Set();
    for (const id of chosen) {
        if (used.has(id)) continue;
        const top = topGroupOf(diagram, id);
        const nodes = top ? groupNodeIds(diagram, top.id).filter((n) => rects.has(n)) : [];
        const whole = nodes.length > 1 && nodes.every((n) => picked.has(n));
        const ids = whole ? nodes : [id];
        for (const n of ids) used.add(n);
        units.push({ ids, rect: boxOf(ids.map((n) => rects.get(n))) });
    }
    return units;
}

/**
 * Line nodes up on one edge or centre line of the box around them.
 * @param {Map<string, {x,y,w,h}>} rects  the laid-out rectangle of each node (sizes are not always stored)
 * @param {'left'|'center'|'right'|'top'|'middle'|'bottom'} mode
 * @returns {string[]} ids that moved
 */
export function alignNodes(doc, diagramId, ids, mode, rects) {
    if (!ALIGNMENTS[mode]) throw new EditError('arrange', `unknown alignment "${mode}"`);
    const units = arrangeUnits(doc, diagramId, outermost(doc, ids.filter((id) => rects.has(id))), rects);
    if (units.length < 2) return [];
    const box = boxOf(units.map((u) => u.rect));
    const moved = [];
    for (const unit of units) {
        const [dx, dy] = ALIGNMENTS[mode](box, unit.rect).map(Math.round);
        if (!dx && !dy) continue;
        moveNodes(doc, diagramId, unit.ids, dx, dy);
        moved.push(...unit.ids);
    }
    return moved;
}

/** Give three or more nodes equal gaps along an axis; the outer two stay where they are. */
export function distributeNodes(doc, diagramId, ids, axis, rects) {
    if (axis !== 'horizontal' && axis !== 'vertical') throw new EditError('arrange', `unknown axis "${axis}"`);
    const units = arrangeUnits(doc, diagramId, outermost(doc, ids.filter((id) => rects.has(id))), rects);
    if (units.length < 3) return [];
    const [pos, size] = axis === 'horizontal' ? ['x', 'w'] : ['y', 'h'];
    const order = units.slice().sort((a, b) => a.rect[pos] - b.rect[pos]);
    const first = order[0].rect;
    const last = order[order.length - 1].rect;
    const occupied = order.reduce((sum, unit) => sum + unit.rect[size], 0);
    const gap = (last[pos] + last[size] - first[pos] - occupied) / (order.length - 1);
    const moved = [];
    let cursor = first[pos];
    for (const unit of order) {
        const delta = Math.round(cursor - unit.rect[pos]);
        if (delta) { moveNodes(doc, diagramId, unit.ids, axis === 'horizontal' ? delta : 0, axis === 'horizontal' ? 0 : delta); moved.push(...unit.ids); }
        cursor += unit.rect[size] + gap;
    }
    return moved;
}

/* ───────────────────────── connectors ───────────────────────── */

export const EDGE_LABEL_KEYS = ['name', 'stereotype', 'guard', 'sourceRole', 'sourceMultiplicity', 'targetRole', 'targetMultiplicity', 'classBox'];
const ANCHOR_SIDES = new Set(['top', 'right', 'bottom', 'left']);

function edgeViewOf(doc, diagramId, relationId) {
    const view = (requireDiagram(doc, diagramId).edges || []).find((v) => v.ref === relationId);
    if (!view) throw new EditError('missing', `"${relationId}" is not an edge of "${diagramId}"`);
    return view;
}

/** Where a label of an edge sits relative to its automatic place ({ dx: 0, dy: 0 } / null = back to automatic). */
export function setLabelOffset(doc, diagramId, relationId, key, offset) {
    if (!EDGE_LABEL_KEYS.includes(key)) throw new EditError('label', `an edge has no "${key}" label`);
    const view = edgeViewOf(doc, diagramId, relationId);
    const dx = Math.round(offset?.dx || 0), dy = Math.round(offset?.dy || 0);
    const labels = { ...(view.labels || {}) };
    if (!dx && !dy) delete labels[key]; else labels[key] = { dx, dy };
    const changed = !sameJson(labels, view.labels || {});
    if (Object.keys(labels).length) view.labels = labels; else delete view.labels;
    return changed;
}

/**
 * Fix an end of an edge to a point of its node's outline: side + position along it (0…1). null or side 'auto'
 * gives the end back to the router.
 * An end of a wire is not free to slide: it sits on a pin. Moving it along the side picks the pin there (an input
 * that another wire already uses is not taken). A part with terminals lets it choose any: `anchor.pin`.
 * @param {'source'|'target'} end
 */
export function setAnchor(doc, diagramId, relationId, end, anchor, { rules = null } = {}) {
    if (end !== 'source' && end !== 'target') throw new EditError('anchor', `an edge has no "${end}" end`);
    const view = edgeViewOf(doc, diagramId, relationId);
    const relation = createIndex(doc).relations.get(relationId);
    if (relation && rules?.relationEnds?.[relation.kind]?.pins) {
        if (!anchor) return false;
        const element = createIndex(doc).elements.get(relation[end]);
        const terminals = pinsOf(element, rules)?.shared ? pinsOf(element, rules).inputs : null;
        const pin = terminals ? terminals.find((name) => name === anchor.pin) : pinAt(element, rules, end, anchor.t);
        if (!pin || relation[`${end}Pin`] === pin) return false;
        const next = { ...relation, [`${end}Pin`]: pin };
        if (terminals ? relation.source === relation.target && endsWhereItStarts(element, next, rules) : end === 'target' && inputTaken(doc, element.id, pin, relationId)) return false;
        relation[`${end}Pin`] = pin;
        return true;
    }
    const key = `${end}Anchor`;
    const before = JSON.stringify(view[key] ?? null);
    if (!anchor || !ANCHOR_SIDES.has(anchor.side)) delete view[key];
    else view[key] = { side: anchor.side, t: Math.round(Math.min(1, Math.max(0, anchor.t ?? 0.5)) * 100) / 100 };
    return JSON.stringify(view[key] ?? null) !== before;
}

/**
 * Attach an end of a relation to another node. The rules decide, exactly as for a new relation. A wire goes to the
 * terminal `pin` of the node; where that says nothing it keeps the names of its pins as far as they fit there.
 * Another diagram that shows the relation, but not what it leads to now, no longer shows it.
 */
export function reconnectRelation(doc, diagramId, relationId, end, nodeId, { rules = null, pin = null } = {}) {
    if (end !== 'source' && end !== 'target') throw new EditError('anchor', `an edge has no "${end}" end`);
    const view = edgeViewOf(doc, diagramId, relationId);
    const relation = createIndex(doc).relations.get(relationId);
    if (!relation) throw new EditError('missing', `"${relationId}" not found`);
    if (relation[end] === nodeId) return false;
    // a communication link carries the messages of its two lifelines: it cannot be led elsewhere
    if (relation.kind === 'link' && doc.model.elements.some((el) => el.kind === 'message')) throw new EditError('reconnect', 'a link with messages stays between its lifelines');
    const source = end === 'source' ? nodeId : relation.source;
    const target = end === 'target' ? nodeId : relation.target;
    const { sourcePin, targetPin } = relation;
    const pins = pin ? { sourcePin, targetPin, [`${end}Pin`]: pin } : undefined;
    const check = canConnect(doc, diagramId, relation.kind, source, target, { rules, except: relationId, pins });
    if (!check.ok) throw new EditError(check.reason, check.message);
    relation.source = source;
    relation.target = target;
    if (rules?.relationEnds?.[relation.kind]?.pins) {
        Object.assign(relation, pins);
        const index = createIndex(doc);
        assignPins(doc, relation, { source: index.elements.get(source), target: index.elements.get(target) }, rules);
    }
    delete view[`${end}Anchor`];
    const { relations } = createIndex(doc);
    for (const other of doc.diagrams) {
        if (other.id === diagramId || !other.edges?.some((edge) => edge.ref === relationId)) continue;
        for (let before = -1; before !== other.edges.length;) {          // (again, for the line from a note to that line)
            before = other.edges.length;
            const shown = usedIds(doc, other);
            other.edges = other.edges.filter((edge) => { const r = relations.get(edge.ref); return !r || (shown.has(r.source) && shown.has(r.target)); });
        }
    }
    return true;
}

/** Turn a relation around: ends, end properties, anchors and path swap places, in every diagram that shows it. */
export function reverseRelation(doc, diagramId, relationId, { rules = null } = {}) {
    edgeViewOf(doc, diagramId, relationId);
    const relation = createIndex(doc).relations.get(relationId);
    if (!relation) throw new EditError('missing', `"${relationId}" not found`);
    if (relation.source !== relation.target) {
        const check = canConnect(doc, diagramId, relation.kind, relation.target, relation.source, { rules, except: relationId });
        if (!check.ok) throw new EditError(check.reason, check.message);
    }
    [relation.source, relation.target] = [relation.target, relation.source];
    if (rules?.relationEnds?.[relation.kind]?.pins) {
        // a wire between terminals is the same wire read from its other end; one of a logic circuit runs from an output to an input
        const index = createIndex(doc);
        const [source, target] = [index.elements.get(relation.source), index.elements.get(relation.target)];
        if (pinsOf(source, rules)?.shared && pinsOf(target, rules)?.shared) [relation.sourcePin, relation.targetPin] = [relation.targetPin, relation.sourcePin];
        else assignPins(doc, relation, { source, target }, rules);
    }
    const { sourceEnd, targetEnd } = relation;
    delete relation.sourceEnd;
    delete relation.targetEnd;
    if (targetEnd) relation.sourceEnd = targetEnd;
    if (sourceEnd) relation.targetEnd = sourceEnd;
    for (const view of doc.diagrams.flatMap((diagram) => (diagram.edges || []).filter((edge) => edge.ref === relationId))) reverseView(view);
    return true;
}

/** The place of a line in a diagram, read from its other end. */
function reverseView(view) {
    const { sourceAnchor, targetAnchor } = view;
    delete view.sourceAnchor;
    delete view.targetAnchor;
    if (targetAnchor) view.sourceAnchor = targetAnchor;
    if (sourceAnchor) view.targetAnchor = sourceAnchor;
    if (view.waypoints) view.waypoints.reverse();
    if (view.labels) {
        const swapped = {};
        for (const [key, value] of Object.entries(view.labels)) {
            swapped[key.startsWith('source') ? key.replace('source', 'target') : key.startsWith('target') ? key.replace('target', 'source') : key] = value;
        }
        view.labels = swapped;
    }
}

/** Give an edge back to the automatic layout: no bends, no fixed ends, labels where they fall. */
export function resetEdge(doc, diagramId, relationId) {
    const view = edgeViewOf(doc, diagramId, relationId);
    let changed = false;
    for (const key of ['waypoints', 'sourceAnchor', 'targetAnchor', 'labels']) {
        if (key in view) { delete view[key]; changed = true; }
    }
    return changed;
}

/* ───────────────────────── custom shapes ───────────────────────── */

/** The definition of a custom shape of the document, or null. */
export function shapeOf(doc, id) {
    return (doc?.shapes || []).find((shape) => shape && shape.id === id) || null;
}

/**
 * Make a shape definition part of the document. A definition the document already has is not added twice; a
 * different one under an id that is taken gets a new id.
 * @returns {string} the id the definition has in the document
 */
export function defineShape(doc, definition) {
    if (!definition || typeof definition.id !== 'string' || !Array.isArray(definition.ops)) throw new EditError('shape', 'not a shape definition');
    doc.shapes = doc.shapes || [];
    const same = doc.shapes.find((shape) => sameJson(shape, definition));
    if (same) return same.id;
    const taken = new Set(doc.shapes.map((shape) => shape.id));
    let id = definition.id;
    for (let n = 2; taken.has(id); n += 1) id = `${definition.id}_${n}`;
    doc.shapes.push({ ...cloneJson(definition), id });
    return id;
}

/** Drop the shape definitions no element uses. @returns {string[]} their ids */
export function removeUnusedShapes(doc) {
    const used = new Set(doc.model.elements.filter((el) => el.kind === 'shape').map((el) => el.shape));
    const gone = (doc.shapes || []).filter((shape) => !used.has(shape.id)).map((shape) => shape.id);
    if (!gone.length) return [];
    doc.shapes = doc.shapes.filter((shape) => used.has(shape.id));
    if (!doc.shapes.length) delete doc.shapes;
    return gone;
}

/* ───────────────────────── groups ───────────────────────── */

function groupsOf(diagram) {
    return diagram?.groups || [];
}

function parentGroup(diagram, id) {
    return groupsOf(diagram).find((group) => group.members.includes(id)) || null;
}

/** The outermost group a node belongs to (through the groups it is nested in), or null. */
export function topGroupOf(diagram, id) {
    let group = parentGroup(diagram, id);
    const guard = new Set();
    while (group && !guard.has(group.id)) {
        guard.add(group.id);
        const outer = parentGroup(diagram, group.id);
        if (!outer) break;
        group = outer;
    }
    return group;
}

/** Every node of a group, through the groups nested in it. */
export function groupNodeIds(diagram, groupId) {
    const byId = new Map(groupsOf(diagram).map((group) => [group.id, group]));
    const out = [];
    const seen = new Set();
    const visit = (id) => {
        if (seen.has(id)) return;
        seen.add(id);
        const group = byId.get(id);
        if (group) group.members.forEach(visit); else out.push(id);
    };
    visit(groupId);
    return out;
}

/** The ids, and for each of them that is in a group every node of its outermost group: what a click selects. */
export function expandGroups(doc, diagramId, ids) {
    const diagram = getDiagram(doc, diagramId);
    if (!groupsOf(diagram).length) return [...ids];
    const out = [];
    const seen = new Set();
    const add = (id) => { if (!seen.has(id)) { seen.add(id); out.push(id); } };
    for (const id of ids) {
        add(id);
        const top = topGroupOf(diagram, id);
        if (top) groupNodeIds(diagram, top.id).forEach(add);
    }
    return out;
}

/** The outermost groups all of whose nodes are among `ids`: [{ id, name, nodes }]. */
export function groupsWithin(doc, diagramId, ids) {
    const diagram = getDiagram(doc, diagramId);
    const chosen = new Set(ids);
    const out = [];
    for (const group of groupsOf(diagram)) {
        if (parentGroup(diagram, group.id)) continue;
        const nodes = groupNodeIds(diagram, group.id);
        if (nodes.length && nodes.every((id) => chosen.has(id))) out.push({ id: group.id, name: group.name || '', nodes });
    }
    return out;
}

function newGroupId(doc, reserved = []) {
    const index = createIndex(doc);
    const taken = new Set([...index.elements.keys(), ...index.relations.keys(), ...index.diagrams.keys(), ...reserved]);
    for (const diagram of doc.diagrams || []) for (const group of groupsOf(diagram)) taken.add(group.id);
    let n = 1;
    while (taken.has(`group_${n}`)) n += 1;
    return `group_${n}`;
}

/**
 * Make one group of the given nodes. A group one of them is already in goes into the new group whole (a group
 * inside a group). @returns {{ id: string, members: string[] }}
 */
export function groupNodes(doc, diagramId, ids, { name = null } = {}) {
    const diagram = requireDiagram(doc, diagramId);
    const shown = new Set((diagram.nodes || []).map((view) => view.ref));
    const members = [];
    for (const id of ids) {
        if (!shown.has(id)) continue;
        const top = topGroupOf(diagram, id);
        const member = top ? top.id : id;
        if (!members.includes(member)) members.push(member);
    }
    if (members.length < 2) throw new EditError('group', 'a group needs two or more nodes that are not one group already');
    const group = { id: newGroupId(doc), members };
    if (name) group.name = String(name).slice(0, 512);
    diagram.groups = [...groupsOf(diagram), group];
    return { id: group.id, members: [...members] };
}

/** Dissolve the outermost groups the given nodes are in; a group nested in one becomes a group of its own. */
export function ungroupNodes(doc, diagramId, ids) {
    const diagram = requireDiagram(doc, diagramId);
    const gone = new Set();
    for (const id of ids) {
        const top = topGroupOf(diagram, id);
        if (top) gone.add(top.id);
    }
    if (!gone.size) return [];
    diagram.groups = groupsOf(diagram).filter((group) => !gone.has(group.id));
    if (!diagram.groups.length) delete diagram.groups;
    return [...gone];
}

/** Drop members that are gone; a group left with fewer than two members dissolves (its member moves up a level). */
function pruneGroups(diagram) {
    if (!diagram.groups) return;
    const shown = new Set((diagram.nodes || []).map((view) => view.ref));
    for (let changed = true; changed;) {
        changed = false;
        const ids = new Set(diagram.groups.map((group) => group.id));
        for (const group of diagram.groups) {
            const kept = group.members.filter((member) => shown.has(member) || ids.has(member));
            if (kept.length !== group.members.length) { group.members = kept; changed = true; }
        }
        const small = diagram.groups.find((group) => group.members.length < 2);
        if (small) {
            const outer = diagram.groups.find((group) => group.members.includes(small.id));
            if (outer) outer.members = outer.members.flatMap((member) => (member === small.id ? small.members : [member]));
            diagram.groups = diagram.groups.filter((group) => group !== small);
            changed = true;
        }
    }
    if (!diagram.groups.length) delete diagram.groups;
}

/* ───────────────────────── layers ───────────────────────── */

const LAYER_VIEWS = ['nodes', 'edges'];
const MAX_LAYERS = 64;

/** The layer a node / edge view is on: the one it names, else the bottom one. null when the diagram has no layers. */
export function layerOfView(diagram, view) {
    const layers = diagram?.layers || [];
    if (!layers.length) return null;
    return layers.find((layer) => layer.id === view?.layer) || layers[0];
}

/** The layer an item of a diagram is on; null without layers or for what is not a node or an edge (lifelines, messages). */
export function layerOf(doc, diagramId, ref) {
    const diagram = getDiagram(doc, diagramId);
    if (!diagram?.layers?.length) return null;
    for (const key of LAYER_VIEWS) {
        const view = (diagram[key] || []).find((v) => v.ref === ref);
        if (view) return layerOfView(diagram, view);
    }
    return null;
}

/** Whether an item cannot be worked on in the canvas because its layer is hidden or locked. */
export function isLayerBlocked(doc, diagramId, ref) {
    const layer = layerOf(doc, diagramId, ref);
    return !!layer && (layer.visible === false || layer.locked === true);
}

/** Refs of the nodes and edges on a layer. */
export function layerItems(doc, diagramId, layerId) {
    const diagram = requireDiagram(doc, diagramId);
    const out = [];
    for (const key of LAYER_VIEWS) for (const view of diagram[key] || []) if (layerOfView(diagram, view)?.id === layerId) out.push(view.ref);
    return out;
}

function requireLayer(diagram, layerId) {
    const layer = (diagram.layers || []).find((l) => l.id === layerId);
    if (!layer) throw new EditError('layer', `layer "${layerId}" not found`);
    return layer;
}

function newLayerId(diagram) {
    const taken = new Set((diagram.layers || []).map((layer) => layer.id));
    let n = 1;
    while (taken.has(`layer_${n}`)) n += 1;
    return `layer_${n}`;
}

/**
 * Add a layer on top. A diagram without layers first gets its bottom layer, which holds everything drawn so far.
 * Names come from element-defaults.json (layers.base / layers.name) unless one is given.
 * @returns {{ id: string }}
 */
export function addLayer(doc, diagramId, { name = null, defaults = null } = {}) {
    const diagram = requireDiagram(doc, diagramId);
    const names = defaults?.layers || {};
    diagram.layers = diagram.layers || [];
    if (diagram.layers.length >= MAX_LAYERS) throw new EditError('layer', `a diagram has at most ${MAX_LAYERS} layers`);
    if (!diagram.layers.length) diagram.layers.push({ id: newLayerId(diagram), name: names.base || 'Base' });
    const used = new Set(diagram.layers.map((layer) => layer.name));
    let label = name ? String(name).trim().slice(0, 512) : '';
    for (let n = diagram.layers.length; !label || used.has(label); n += 1) label = `${names.name || 'Layer'} ${n}`;
    const layer = { id: newLayerId(diagram), name: label };
    diagram.layers.push(layer);
    return { id: layer.id };
}

/** Rename a layer, show / hide it, lock / unlock it. @param {{ name?, visible?, locked? }} patch */
export function updateLayer(doc, diagramId, layerId, patch) {
    const layer = requireLayer(requireDiagram(doc, diagramId), layerId);
    let changed = false;
    if (patch && 'name' in patch) {
        const name = String(patch.name ?? '').trim().slice(0, 512);
        if (name && name !== layer.name) { layer.name = name; changed = true; }
    }
    for (const [key, normal] of [['visible', true], ['locked', false]]) {
        if (!patch || !(key in patch)) continue;
        const value = !!patch[key];
        if (value === (layer[key] === undefined ? normal : layer[key])) continue;
        if (value === normal) delete layer[key]; else layer[key] = value;
        changed = true;
    }
    return changed;
}

/** Remove a layer; what was on it goes to the bottom layer that remains. @returns {string[]} the refs that moved */
export function removeLayer(doc, diagramId, layerId) {
    const diagram = requireDiagram(doc, diagramId);
    requireLayer(diagram, layerId);
    const layers = diagram.layers;
    const wasBottom = layers[0].id === layerId;
    const nextBottom = wasBottom ? layers[1] || null : layers[0];
    const moved = [];
    for (const key of LAYER_VIEWS) {
        for (const view of diagram[key] || []) {
            if (layerOfView(diagram, view).id === layerId) { delete view.layer; moved.push(view.ref); }
            else if (wasBottom && nextBottom && view.layer === nextBottom.id) delete view.layer;      // the bottom layer is not named
        }
    }
    diagram.layers = layers.filter((layer) => layer.id !== layerId);
    if (!diagram.layers.length) delete diagram.layers;
    return moved;
}

/** Move a layer one step towards the front (delta > 0) or the back (delta < 0). */
export function moveLayer(doc, diagramId, layerId, delta) {
    const diagram = requireDiagram(doc, diagramId);
    requireLayer(diagram, layerId);
    const layers = diagram.layers;
    const from = layers.findIndex((layer) => layer.id === layerId);
    const to = Math.max(0, Math.min(layers.length - 1, from + (delta > 0 ? 1 : -1)));
    if (to === from) return false;
    // "no layer named" means the bottom layer: name it while the order changes, un-name what ends up at the bottom
    const views = LAYER_VIEWS.flatMap((key) => diagram[key] || []);
    const oldBottom = layers[0].id;
    for (const view of views) if (layerOfView(diagram, view).id === oldBottom) view.layer = oldBottom;
    layers.splice(to, 0, layers.splice(from, 1)[0]);
    for (const view of views) if (view.layer === layers[0].id) delete view.layer;
    return true;
}

/** Put nodes / edges on a layer. @returns {string[]} the refs that changed layer */
export function setLayer(doc, diagramId, ids, layerId) {
    const diagram = requireDiagram(doc, diagramId);
    const layer = requireLayer(diagram, layerId);
    const wanted = new Set(ids);
    const changed = [];
    for (const key of LAYER_VIEWS) {
        for (const view of diagram[key] || []) {
            if (!wanted.has(view.ref) || layerOfView(diagram, view) === layer) continue;
            if (layer === diagram.layers[0]) delete view.layer; else view.layer = layer.id;
            changed.push(view.ref);
        }
    }
    return changed;
}

/* ───────────────────────── drawing order ───────────────────────── */

export const ORDER_ACTIONS = ['front', 'forward', 'backward', 'back'];

/**
 * Change what is drawn over what among the nodes, and among the edges, of a diagram: front / back = all the way,
 * forward / backward = past the next item of the same layer. The order is the order of diagram.nodes and
 * diagram.edges; explicit z values are folded into it. (A container always stays behind what it holds.)
 * @returns {string[]} the refs whose place changed
 */
export function reorderItems(doc, diagramId, ids, how) {
    if (!ORDER_ACTIONS.includes(how)) throw new EditError('order', `unknown order "${how}"`);
    const diagram = requireDiagram(doc, diagramId);
    const chosen = new Set(ids);
    const isChosen = (view) => chosen.has(view.ref);
    const layerKey = (view) => layerOfView(diagram, view)?.id ?? '';
    const moved = [];
    for (const key of LAYER_VIEWS) {
        const list = diagram[key] || [];
        if (!list.some(isChosen)) continue;
        const order = list.map((view, i) => ({ view, i })).sort((a, b) => ((a.view.z ?? 0) - (b.view.z ?? 0)) || (a.i - b.i)).map((entry) => entry.view);
        let next = order.slice();
        if (how === 'front') next = [...order.filter((v) => !isChosen(v)), ...order.filter(isChosen)];
        else if (how === 'back') next = [...order.filter(isChosen), ...order.filter((v) => !isChosen(v))];
        else if (how === 'forward') {
            for (let i = next.length - 2; i >= 0; i -= 1) {
                if (!isChosen(next[i])) continue;
                let j = i + 1;
                while (j < next.length && layerKey(next[j]) !== layerKey(next[i])) j += 1;
                if (j >= next.length || isChosen(next[j])) continue;
                next.splice(j, 0, next.splice(i, 1)[0]);
            }
        } else {
            for (let i = 1; i < next.length; i += 1) {
                if (!isChosen(next[i])) continue;
                let j = i - 1;
                while (j >= 0 && layerKey(next[j]) !== layerKey(next[i])) j -= 1;
                if (j < 0 || isChosen(next[j])) continue;
                next.splice(j, 0, next.splice(i, 1)[0]);
            }
        }
        const changed = next.filter((view, i) => view !== order[i]);
        if (!changed.length) continue;
        for (const view of next) delete view.z;
        diagram[key] = next;
        moved.push(...changed.filter(isChosen).map((view) => view.ref));
    }
    return moved;
}

export const TIMELINE_ITEM_KINDS = TIMELINE_KINDS;
