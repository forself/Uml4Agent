/**
 * build.js — a diagram description (the IR of common.js) → a new diagram of a document. Pure, no DOM.
 *
 * Everything is created through the edit API, so diagram-rules.json decides what an imported diagram may contain:
 * a node is created as the first of its candidate kinds the diagram type allows, a link as the first of its
 * candidate kinds that may join those two elements. What fits nowhere is reported as an issue, never forced in.
 * Most sources have no positions: node diagrams are arranged by the auto layout, sequence diagrams by their own
 * semantic layout, and the items of a chart by what they say (layout/charts). Where the source has them — it says in
 * which cell of a grid a node stands — they are kept (cells.js).
 */
import {
    EditError, addDiagram, addElement, addRelation, addMessage, canConnect, assignContainer, containerKinds, placementOf, defineShape, updateItem,
    updateDiagram, updateView,
} from '../model/edit.js';
import { getDiagram, createIndex } from '../model/document.js';
import { autoLayout, canAutoLayout, rerouteBlocked } from '../layout/auto-layout.js';
import { layoutDiagram } from '../layout/layout.js';
import { unionRects, expandRect } from '../layout/geometry.js';
import { parseTransitionLabel } from '../render/text-parse.js';
import { placeInCells, tidyLines } from './cells.js';
import { MAX_NAME, MAX_TEXT } from './common.js';
import { MAX_DATA } from './data-text.js';
import { LIMITS } from './limits.js';

const WITH_ENDS = new Set(['association', 'link', 'communicationPath']);
const NOTE_GAP = 16;
const NOTE_LEAD = 20;                 // a note beside the diagram begins so far above the middle of what it is about
const TEXT_ROOM = 24;                 // beside the text of a message, both sides together
const MOST_APART = 400;               // the widest text two lifelines make room for
const BY_HAND = new Set(['node', 'arranged', 'task']);          // how an imported node may enter a diagram (edit.js placementOf)
const SMALL_WORK = 1_000_000;         // up to here the search for ways round is not worth measuring (a hundredth of a second)

// how long a property may be that is more than a name
const LENGTHS = new Map([['text', MAX_TEXT], ['documentation', MAX_TEXT], ['description', MAX_TEXT], ['definition', MAX_TEXT], ['content', MAX_DATA]]);

/** What a node or a line says, as a document may hold it: without what is empty, and no longer than the schema allows. */
function clean(value, property = '') {
    if (typeof value === 'string') return value.slice(0, LENGTHS.get(property) ?? MAX_NAME);
    // (among numbers null is a place without one: taken out, the numbers behind it would stand in the wrong places)
    if (Array.isArray(value) && value.some((v) => typeof v === 'number')) return value;
    if (Array.isArray(value)) return value.map((v) => clean(v, property)).filter((v) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length));
    if (value && typeof value === 'object') {
        const out = {};
        for (const [key, v] of Object.entries(value)) {
            const c = clean(v, key);
            if (c !== undefined && c !== '' && !(Array.isArray(c) && !c.length) && !(c && typeof c === 'object' && !Array.isArray(c) && !Object.keys(c).length)) out[key] = c;
        }
        return out;
    }
    return value === null ? undefined : value;
}

/** Lifelines so far apart that the text of a message fits between the two it joins, unless it is very long. */
function setApart(doc, diagramId, { notation, rules, measurer }) {
    const { lifelines, messages } = layoutDiagram(doc, diagramId, { notation, rules, measurer, showFrame: false }).sequence;
    const place = new Map(lifelines.map((lifeline, i) => [lifeline.id, i]));
    const more = lifelines.map(() => 0);                                  // room to add before each of them
    for (const { element, label, self, points } of messages) {
        const [a, b] = [place.get(element.source), place.get(element.target)].sort((x, y) => x - y);
        const next = self ? a + 1 : b;
        if (!label || next !== a + 1 || next >= lifelines.length) continue;
        const room = self ? lifelines[next].cx - label.x - TEXT_ROOM / 2 : Math.abs(points[1].x - points[0].x) - TEXT_ROOM;
        more[next] = Math.max(more[next], Math.min(MOST_APART, label.w) - room);
    }
    const views = new Map(getDiagram(doc, diagramId).lifelines.map((view) => [view.ref, view]));
    let moved = 0;
    lifelines.forEach((lifeline, i) => { moved += more[i]; views.get(lifeline.id).x = Math.round(lifeline.cx - lifeline.w / 2 + moved); });
}

/**
 * Who does a task is written behind its bar: the line of a note runs above these words and comes down on the bar. The
 * line of a note that had to stand lower, because of the ones above it, leaves it to the left, not through the others.
 */
function overTheWords(doc, diagramId, lines, { notation, rules, measurer }) {
    const { nodes, gantt } = layoutDiagram(doc, diagramId, { notation, rules, measurer, showFrame: false });
    const rects = new Map(nodes.map(({ id, rect }) => [id, rect]));
    const views = new Map(getDiagram(doc, diagramId).edges.map((view) => [view.ref, view]));
    for (const { line, note, bar } of lines) {
        const [from, to] = [rects.get(note), rects.get(bar)];
        const t = ((gantt.rowOf.get(bar).y + to.y) / 2 - from.y) / from.h;
        Object.assign(views.get(line), t > 0 && t < 1
            ? { routing: 'orthogonal', sourceAnchor: { side: 'left', t }, targetAnchor: { side: 'top', t: Math.max(0.5, 1 - 8 / to.w) } }
            : { sourceAnchor: { side: 'left', t: 0.5 } });
    }
}

/** The properties a relation of `kind` takes from a link of the description; styled = it chooses its own line and arrowheads. */
function relationProps(kind, link, styled) {
    const props = {};
    if (kind === 'transition') Object.assign(props, parseTransitionLabel(link.label || ''));
    else if (kind === 'controlFlow' || kind === 'objectFlow') { if (link.label) props.guard = link.label; }
    else if (kind === 'anchor' || kind === 'include') { /* drawn with their own keyword, no text of their own */ }
    else if (kind === 'extend') { if (link.label) props.condition = link.label; }
    else if (link.label) props.name = link.label;
    if (link.stereotypes?.length && !['transition', 'controlFlow', 'objectFlow', 'include', 'extend', 'anchor', 'connector'].includes(kind)) props.stereotypes = link.stereotypes;
    if (WITH_ENDS.has(kind)) {
        if (link.sourceEnd) props.sourceEnd = link.sourceEnd;
        if (link.targetEnd) props.targetEnd = link.targetEnd;
        if (kind === 'association' && props.name && link.nameDirection) props.nameDirection = link.nameDirection;
    }
    if (kind === 'relationship') {
        if (link.cardinality?.source) props.sourceCardinality = link.cardinality.source;
        if (link.cardinality?.target) props.targetCardinality = link.cardinality.target;
        if (link.dashed) props.isIdentifying = false;
    }
    if (styled && kind !== 'connector') {
        // a flow has an arrowhead at its target unless the source says otherwise (the caller takes it off for a plain line)
        if (link.dashed) props.lineStyle = 'dashed';
        if (typeof link.heads?.source === 'string') props.sourceHead = link.heads.source;
        if (typeof link.heads?.target === 'string') props.targetHead = link.heads.target;
    }
    if (kind === 'connector') {
        if (link.dashed) props.lineStyle = 'dashed';
        if (link.heads?.target !== false) props.targetHead = 'open';
        if (link.heads?.source) props.sourceHead = 'open';
    }
    return clean({ ...props, ...(link.props || {}) });
}

/** Properties that element-defaults.json gives a new element but the source did not state are taken off again. */
function withoutDefaults(doc, id, kind, given, defaults) {
    const patch = {};
    for (const key of Object.keys(defaults?.elements?.[kind]?.props || {})) if (!(key in given)) patch[key] = '';
    if (Object.keys(patch).length) updateItem(doc, id, patch);
}

/** How each line of a diagram is routed, to be handed to untangle: taken before the auto layout. */
export function routingsOf(diagram) {
    return new Map((diagram.edges || []).map((view) => [view.ref, view.routing]));
}

/**
 * After the auto layout: a line that would run through another node goes round (see rerouteBlocked).
 *
 * The way round is searched on a grid of the outlines of all shapes near the line, whenever the diagram is laid out:
 * the 500 lines of a star with 500 points would keep the tab busy for ten seconds and more. So the lines that have the
 * fewest shapes near them go round, as many as `limits.routeWork` allows, and the others keep the routing they had
 * before (they then run through a shape, which is reported).
 * @param {object} options { notation, rules, measurer, before: see routingsOf, limits }
 * @returns {{ rerouted: number, straight: number, work: number }} how many lines go round, how many should but do
 *          not, and how much of limits.routeWork the search takes
 */
export function untangle(doc, diagramId, { notation, rules, measurer, before = new Map(), limits = LIMITS }) {
    const edges = getDiagram(doc, diagramId).edges || [];
    const takeBack = (views) => { for (const view of views) { const was = before.get(view.ref); view.routing = was && was !== 'auto' ? was : 'straight'; } };
    takeBack(edges.filter((view) => view.routing === 'auto'));            // the layout of a flowchart with lanes looks for them as well
    rerouteBlocked(doc, diagramId, { notation, rules, measurer });
    const round = edges.filter((view) => view.routing === 'auto');
    const most = 4 * getDiagram(doc, diagramId).nodes.length ** 3;        // every shape has two outlines each way
    if (round.length * most <= Math.min(SMALL_WORK, limits.routeWork)) return { rerouted: round.length, straight: 0, work: round.length * most };

    takeBack(round);
    const layout = layoutDiagram(doc, diagramId, { notation, rules, measurer, showFrame: false });
    const rects = new Map(layout.nodes.map((node) => [node.id, node.anchorRect || node.rect]));
    const all = [...rects.values()];
    const nearOf = (edge) => {                                            // the shapes the router of layout.js would look at
        const ends = [rects.get(edge.sourceNode.id), rects.get(edge.targetNode.id)];
        const span = unionRects(ends);
        const region = expandRect(span, Math.max(160, (span.w + span.h) / 4));
        return all.filter((r) => r.x < region.x + region.w && region.x < r.x + r.w && r.y < region.y + region.h && region.y < r.y + r.h);
    };
    const wanted = new Map(round.map((view) => [view.ref, view]));
    const lines = layout.edges.filter((edge) => wanted.has(edge.id)).map((edge) => ({ edge, near: nearOf(edge).length })).sort((a, b) => a.near - b.near);
    let work = 0;
    let rerouted = 0;
    for (const { edge } of lines) {
        const near = nearOf(edge);
        const more = new Set(near.flatMap((r) => [r.x, r.x + r.w])).size * new Set(near.flatMap((r) => [r.y, r.y + r.h])).size * near.length;
        if (work + more > limits.routeWork) break;
        work += more;
        wanted.get(edge.id).routing = 'auto';
        rerouted += 1;
    }
    return { rerouted, straight: round.length - rerouted, work };
}

/**
 * Add the described diagram to the document.
 * @param {object} options { rules, defaults, notation, measurer, shapes: shape definitions the nodes may use, grid, name, limits }
 * @returns {{ diagramId, type, name, nodes, links, messages, notes, rerouted?, routeWork?, issues: { code, line, detail }[] }}
 */
export function buildDiagram(doc, ir, { rules, defaults, notation, measurer, shapes = [], grid = 10, name = null, limits = LIMITS } = {}) {
    const issues = [];
    const issue = (code, line, detail = '') => issues.push({ code, line: line || 0, detail: String(detail).slice(0, 160) });
    const tables = { rules, defaults, notation };
    const { id: diagramId } = addDiagram(doc, ir.type, { rules, defaults, name: clean(name || ir.name || '') || null });
    const diagram = getDiagram(doc, diagramId);
    const result = { diagramId, type: ir.type, name: diagram.name, nodes: 0, links: 0, messages: 0, notes: 0, issues };
    const guarded = (line, fn, code = 'refused') => {
        try { return fn(); } catch (error) { if (!(error instanceof EditError)) throw error; issue(code, line, error.message); return null; }
    };

    /**
     * The notes of a diagram that lays itself out, in a column beside it, each at the height of the element it is about
     * (aboutOf: note → its id) when the ones above leave room: { texts: how many, made: [{ id, note }] }.
     */
    const notesBeside = (notes, aboutOf = () => null) => {
        const texts = notes.filter((note) => note.text);
        const placed = [];
        if (!texts.length) return { texts: 0, made: placed };
        const measured = () => layoutDiagram(doc, diagramId, { notation, rules, measurer, showFrame: false });
        const box = measured().content;
        for (const note of texts) {
            const made = guarded(0, () => addElement(doc, diagramId, 'note', { ...tables, x: 0, y: 0, grid, props: clean({ text: note.text }) }));
            if (made) placed.push({ id: made.id, note });
        }
        const rects = new Map(measured().nodes.map((node) => [node.id, node.rect]));          // a long text makes a note higher
        const views = new Map(diagram.nodes.map((view) => [view.ref, view]));
        let y = box.y;
        for (const { id, note } of placed) {
            const { h } = rects.get(id);
            const about = rects.get(aboutOf(note));
            if (about) y = Math.max(y, about.y + about.h / 2 - NOTE_LEAD);
            Object.assign(views.get(id), { x: Math.round(box.x + box.w + 40), y: Math.round(y) });
            y += h + NOTE_GAP;
        }
        result.notes += placed.length;
        return { texts: texts.length, made: placed };
    };

    const place = ir.type === 'gantt' ? 'gantt' : 'chart';
    if (Object.keys(ir.settings || {}).length) updateDiagram(doc, diagramId, { [place]: clean({ ...(diagram[place] || {}), ...ir.settings }) });

    if (ir.type === 'sequence') {
        const ids = new Map();
        for (const lifeline of ir.lifelines) {
            const props = clean(lifeline.props);
            const made = guarded(0, () => addElement(doc, diagramId, 'lifeline', { ...tables, x: 0, y: 0, grid, props }));
            if (!made) continue;
            withoutDefaults(doc, made.id, 'lifeline', props, defaults);
            ids.set(lifeline.key, made.id);
        }
        for (const view of diagram.lifelines || []) delete view.x;            // spaced by the layout
        const open = [];              // fragments being read: { operator, operands: [{ guard, items }], line }
        const record = (itemId) => { for (const fragment of open) fragment.operands[fragment.operands.length - 1].items.push(itemId); };
        const active = new Map();     // lifeline key → its executions { from, to } in the order they began; one without `to` is still open
        let latest = null;            // the message above the line being read
        for (const entry of ir.timeline) {
            if (entry.t === 'message') {
                const source = entry.from === null ? null : ids.get(entry.from);
                const target = entry.to === null ? null : ids.get(entry.to);
                if (source === undefined || target === undefined) { issue('link-skipped', entry.line, entry.label); continue; }
                const made = guarded(entry.line, () => addMessage(doc, diagramId, {
                    rules, defaults, source, target, messageKind: entry.kind, label: clean(entry.label || ''),
                    sourceGate: source === null && entry.kind !== 'found', targetGate: target === null && entry.kind !== 'lost',
                }));
                if (!made) continue;
                if (!entry.label) updateItem(doc, made.id, { label: '' });
                record(made.id);
                latest = made.id;
                result.messages += 1;
            } else if (entry.t === 'activate' || entry.t === 'deactivate') {
                if (!ids.has(entry.key) || !latest) continue;
                if (!active.has(entry.key)) active.set(entry.key, []);
                const list = active.get(entry.key);
                if (entry.t === 'activate') list.push({ from: latest });
                else { const last = list.findLast((x) => !x.to); if (last) last.to = latest; }
            } else if (entry.t === 'open') {
                open.push({ operator: entry.operator, operands: [{ guard: entry.guard, items: [] }], line: entry.line });
            } else if (entry.t === 'else') {
                if (open.length) open[open.length - 1].operands.push({ guard: entry.guard, items: [] });
            } else if (entry.t === 'close') {
                const fragment = open.pop();
                if (!fragment) continue;
                const operands = fragment.operands.filter((operand) => operand.items.length);
                if (!operands.length) { issue('empty-fragment', fragment.line, fragment.operator); continue; }
                const made = guarded(fragment.line, () => addElement(doc, diagramId, 'fragment', {
                    ...tables, messages: operands.flatMap((operand) => operand.items), props: { operator: fragment.operator },
                }));
                if (made) updateItem(doc, made.id, { operands: operands.map((operand) => clean({ guard: operand.guard, messages: operand.items })) });
            } else if (entry.t === 'ref') {
                const covered = entry.covered.map((key) => ids.get(key)).filter(Boolean);
                const made = covered.length ? guarded(entry.line, () => addElement(doc, diagramId, 'interactionUse', { ...tables, covered, before: null, props: clean({ name: entry.name }) })) : null;
                if (made) record(made.id);
            }
        }
        for (const [key, executions] of active) if (executions.length) updateItem(doc, ids.get(key), { executions });
        result.nodes = ids.size;
        if (ir.spread && ids.size) setApart(doc, diagramId, { notation, rules, measurer });
        // notes have no place on the time axis here
        const { texts } = notesBeside(ir.notes);
        if (texts) issue('note-detached', 0, String(texts));          // how many; the message says the rest
        return result;
    }

    const allowed = new Set(rules?.diagrams?.[ir.type]?.elements || []);
    const styled = new Set(rules?.styledLines || []);
    const holders = new Set(containerKinds(rules, ir.type));
    const stencil = new Map(shapes.map((shape) => [shape.id, shape]));
    const ids = new Map();
    const kindOf = new Map();
    for (const node of ir.nodes) {
        const kind = node.kinds.find((k) => allowed.has(k) && BY_HAND.has(placementOf(rules, ir.type, k)) && (k !== 'shape' || stencil.has(node.shape)));
        if (!kind) { issue('node-skipped', node.line, `${node.props?.name || node.key} (${node.kinds.join(' / ')})`); continue; }
        const props = clean(node.props || {});
        if (kind === 'shape') props.shape = defineShape(doc, stencil.get(node.shape));
        else if (node.plainStereotype) props.stereotypes = [...(props.stereotypes || []), node.plainStereotype];
        if (kind === 'enumeration' && props.attributes) { props.literals = [...(props.literals || []), ...props.attributes.map((a) => a.name)]; delete props.attributes; delete props.operations; }
        const made = guarded(node.line, () => addElement(doc, diagramId, kind, { ...tables, x: 0, y: 0, grid, props }));
        if (!made) continue;
        withoutDefaults(doc, made.id, kind, props, defaults);
        if (!('name' in props) && defaults?.elements?.[kind]?.name) updateItem(doc, made.id, { name: '' });      // no invented names
        ids.set(node.key, made.id);
        kindOf.set(node.key, kind);
        result.nodes += 1;
    }
    // nesting: a container of the diagram type owns what was declared inside it
    const regions = new Map();
    for (const node of ir.nodes) if (node.parent && node.region > 0 && ids.has(node.parent)) regions.set(node.parent, Math.max(regions.get(node.parent) || 0, node.region));
    for (const [key, last] of regions) if (kindOf.get(key) === 'state') updateItem(doc, ids.get(key), { regions: Array.from({ length: last + 1 }, () => ({ members: [] })) });
    for (const node of ir.nodes) {
        if (!node.parent || !ids.has(node.key) || !ids.has(node.parent)) continue;
        if (!holders.has(kindOf.get(node.parent))) continue;
        guarded(node.line, () => assignContainer(doc, ids.get(node.key), ids.get(node.parent), { region: node.region || 0 }), 'contain-refused');
    }
    // what an item says about others by name: the sets an overlap is of, … (node.refs: property → keys)
    for (const node of ir.nodes) {
        if (!node.refs || !ids.has(node.key)) continue;
        updateItem(doc, ids.get(node.key), Object.fromEntries(Object.entries(node.refs).map(([property, keys]) => [property, [...new Set(keys.map((key) => ids.get(key)).filter(Boolean))]])));
    }
    const index = createIndex(doc);
    for (const key of regions.keys()) {
        const element = index.elements.get(ids.get(key));
        if (element?.regions) updateItem(doc, element.id, { regions: element.regions.filter((region) => region.members.length) });
    }
    // UML draws no name on a decision: the question a flowchart asks there goes into the guards of the flows that
    // leave it ("In stock? yes"), and stays on the decision as its name in the model
    const asked = new Map(ir.nodes.filter((node) => kindOf.get(node.key) === 'decision' && node.props?.name).map((node) => [node.key, node.props.name]));
    const answered = new Set(ir.links.filter((link) => asked.has(link.from) && link.label).map((link) => link.from));
    const labelled = (link) => {
        if (!asked.has(link.from)) return link;
        if (link.label) return { ...link, label: `${asked.get(link.from)} ${link.label}` };
        return answered.has(link.from) ? link : { ...link, label: asked.get(link.from) };
    };
    for (const raw of ir.links) {
        const link = labelled(raw);
        const source = ids.get(link.from);
        const target = ids.get(link.to);
        if (!source || !target) { issue('link-skipped', link.line, link.label || `${link.from} → ${link.to}`); continue; }
        const kind = link.kinds.find((k) => canConnect(doc, diagramId, k, source, target, { rules }).ok);
        if (!kind) { issue('link-refused', link.line, `${link.kinds[0]}: ${link.from} → ${link.to}`); continue; }
        const made = guarded(link.line, () => addRelation(doc, diagramId, kind, source, target, { rules, defaults, props: relationProps(kind, link, styled.has(kind)) }));
        if (!made) continue;
        result.links += 1;
        if (kind === 'controlFlow' && notation?.lineStyles?.[link.lineStyle]?.length) updateView(doc, diagramId, made.id, { style: { dash: [...notation.lineStyles[link.lineStyle]] } });
        if (styled.has(kind) && kind !== 'connector' && link.heads && link.heads.target === false && defaults?.relations?.[kind]?.props?.targetHead) updateItem(doc, made.id, { targetHead: null });       // a plain line
        if (kind === 'relationship') {
            // what an end does not say stays unsaid: the cardinality a new relationship starts with is taken off again
            const unsaid = ['source', 'target'].filter((end) => !link.cardinality?.[end]).map((end) => [`${end}Cardinality`, null]);
            if (unsaid.length) updateItem(doc, made.id, Object.fromEntries(unsaid));
        }
    }
    // nothing is left to arrange but the notes when the diagram lays itself out, or the source says where its nodes are
    const free = canAutoLayout(diagram, rules);
    const placed = free && placeInCells(doc, diagramId, ir.nodes.filter((node) => ids.has(node.key)).map((node) => ({
        id: ids.get(node.key), at: node.at, parent: holders.has(kindOf.get(node.parent)) ? ids.get(node.parent) : null,
    })), { notation, rules, measurer });
    if (!free || placed) {
        const aboutOf = (note) => (note.target ? ids.get(note.target) : null);
        const lines = [];
        for (const { id, note } of notesBeside(ir.notes, aboutOf).made) {
            const target = aboutOf(note);
            const line = target && guarded(0, () => addRelation(doc, diagramId, 'anchor', id, target, { rules, defaults }));
            if (line) lines.push({ line: line.id, note: id, bar: target });
        }
        if (ir.type === 'gantt' && lines.length) overTheWords(doc, diagramId, lines, { notation, rules, measurer });
        if (!free) return { ...result, rerouted: 0, routeWork: 0 };
    }
    for (const note of placed ? [] : ir.notes) {
        if (!note.text) continue;
        const made = guarded(0, () => addElement(doc, diagramId, 'note', { ...tables, x: 0, y: 0, grid, props: clean({ text: note.text }) }));
        if (!made) continue;
        result.notes += 1;
        const target = note.target ? ids.get(note.target) : null;
        if (target) guarded(0, () => addRelation(doc, diagramId, 'anchor', made.id, target, { rules, defaults }));
    }
    // the direction the source asked for, for this layout only
    const layoutRules = ir.direction && rules?.autoLayout
        ? { ...rules, autoLayout: { ...rules.autoLayout, direction: { ...(rules.autoLayout.direction || {}), [ir.type]: ir.direction } } } : rules;
    const before = routingsOf(diagram);
    const order = ir.nodes.map((node) => ids.get(node.key)).filter(Boolean);
    if (!placed) autoLayout(doc, diagramId, { notation, rules: layoutRules, measurer, grid, order });
    const { rerouted, straight, work } = untangle(doc, diagramId, { notation, rules, measurer, before, limits });
    result.rerouted = rerouted;
    result.routeWork = work + (placed ? tidyLines(doc, diagramId, { notation, rules, measurer, budget: limits.routeWork - work }) : 0);
    if (straight) issue('straight-lines', 0, String(straight));
    return result;
}
