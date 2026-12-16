/**
 * auto-layout.js — layered automatic arrangement of a diagram's nodes (pure, no DOM).
 *
 * A compact Sugiyama-style pass, enough to turn a pile of freshly added shapes into a readable diagram:
 *   1. measure every node with the normal layout (so sizes match what is drawn, labels and lollipops included);
 *   2. containers (diagram-rules.json `containers`, composite-state regions) are arranged inside-out: their members
 *      first, then the container is sized around them and placed as one box;
 *   3. each group is layered by longest path along its relations (cycles broken by DFS), ordered by barycentre
 *      sweeps and placed layer by layer; unconnected nodes are packed in rows after the graph;
 *   4. vertical activity partitions become swim lanes: one column per innermost partition, layers shared by all
 *      lanes; a partition holding partitions spans their columns under an extra header band;
 *   5. nodes that sit on a border (pins, ports, expansion nodes, entry / exit points) are not arranged: they are put
 *      back on the border of their owner once that is placed.
 * Directions, reversed relation kinds and gaps come from diagram-rules.json `autoLayout`.
 * Only node views are written (x, y, and w/h of containers); edge waypoints of the diagram are cleared.
 */
import { createIndex, getDiagram } from '../model/document.js';
import { layoutDiagram } from './layout.js';
import { layoutForest, layoutBalanced } from './tree-layout.js';
import { unionRects } from './geometry.js';

const DEFAULT_GAP = { layer: 70, node: 40, padding: 30, header: 40, origin: 40 };

export function canAutoLayout(diagram, rules) {
    if (!diagram) return false;
    return !(rules?.autoLayout?.semantic || ['sequence', 'timing']).includes(diagram.type);
}

const snapTo = (v, grid) => (grid > 0 ? Math.round(v / grid) * grid : Math.round(v));
const snapUp = (v, grid) => (grid > 0 ? Math.ceil(v / grid - 1e-9) * grid : Math.ceil(v));

/**
 * Arrange `ids` (boxes with w/h in `size`) along `edges` [[from, to], …].
 * @returns {{ pos: Map<string, {x,y}>, w: number, h: number }} positions relative to the group's top-left corner
 */
export function layoutGroup(ids, edges, size, { direction = 'TB', gap = DEFAULT_GAP } = {}) {
    const pos = new Map();
    if (!ids.length) return { pos, w: 0, h: 0 };
    const horizontal = direction === 'LR';
    // work in "TB" space: `along` runs across a layer, `across` from layer to layer
    const along = (id) => (horizontal ? size.get(id).h : size.get(id).w);
    const across = (id) => (horizontal ? size.get(id).w : size.get(id).h);
    const inGroup = new Set(ids);
    const out = new Map(ids.map((id) => [id, []]));
    const incoming = new Map(ids.map((id) => [id, []]));
    const seen = new Set();
    for (const [a, b] of edges) {
        if (a === b || !inGroup.has(a) || !inGroup.has(b) || seen.has(`${a}>${b}`)) continue;
        seen.add(`${a}>${b}`);
        out.get(a).push(b);
        incoming.get(b).push(a);
    }
    const connected = ids.filter((id) => out.get(id).length || incoming.get(id).length);
    const isolated = ids.filter((id) => !out.get(id).length && !incoming.get(id).length);

    // break cycles: an edge that reaches a node still on the DFS stack is turned around
    const state = new Map();
    const dag = new Map(connected.map((id) => [id, []]));
    const visit = (id) => {
        state.set(id, 1);
        for (const next of out.get(id)) {
            if (state.get(next) === 1) { dag.get(next).push(id); continue; }
            dag.get(id).push(next);
            if (!state.has(next)) visit(next);
        }
        state.set(id, 2);
    };
    for (const id of connected) if (!state.has(id) && !incoming.get(id).length) visit(id);
    for (const id of connected) if (!state.has(id)) visit(id);

    // longest-path layering
    const layerOf = new Map();
    const depth = (id, trail = new Set()) => {
        if (layerOf.has(id)) return layerOf.get(id);
        if (trail.has(id)) return 0;
        trail.add(id);
        let d = 0;
        for (const [from, targets] of dag) if (targets.includes(id)) d = Math.max(d, depth(from, trail) + 1);
        trail.delete(id);
        layerOf.set(id, d);
        return d;
    };
    for (const id of connected) depth(id);
    const layers = [];
    for (const id of connected) {
        const l = layerOf.get(id);
        (layers[l] = layers[l] || []).push(id);
    }

    // barycentre ordering sweeps
    const neighbours = new Map(connected.map((id) => [id, []]));
    for (const [from, targets] of dag) for (const to of targets) { neighbours.get(from).push(to); neighbours.get(to).push(from); }
    const rank = new Map();
    const rerank = () => layers.forEach((layer) => layer.forEach((id, i) => rank.set(id, i)));
    rerank();
    const sweep = (order) => {
        for (const li of order) {
            const layer = layers[li];
            const key = new Map(layer.map((id) => {
                const others = neighbours.get(id).filter((n) => layerOf.get(n) !== li);
                return [id, others.length ? others.reduce((sum, n) => sum + rank.get(n), 0) / others.length : rank.get(id)];
            }));
            layer.sort((a, b) => key.get(a) - key.get(b) || rank.get(a) - rank.get(b));
            layer.forEach((id, i) => rank.set(id, i));
        }
    };
    const down = layers.map((_, i) => i);
    for (let i = 0; i < 4; i += 1) { sweep(down); sweep([...down].reverse()); }

    // coordinates: each layer is centred on the barycentre of what it connects to in the layer before
    const centre = new Map();
    let offset = 0;
    let extent = 0;
    layers.forEach((layer, li) => {
        let cursor = 0;
        const starts = layer.map((id) => {
            const parents = neighbours.get(id).filter((n) => layerOf.get(n) < li && centre.has(n));
            const wanted = parents.length ? parents.reduce((s, n) => s + centre.get(n), 0) / parents.length - along(id) / 2 : cursor;
            const start = Math.max(cursor, wanted);
            cursor = start + along(id) + gap.node;
            return start;
        });
        const thickness = Math.max(...layer.map(across));
        layer.forEach((id, i) => {
            centre.set(id, starts[i] + along(id) / 2);
            const a = starts[i];
            const c = offset + (thickness - across(id)) / 2;
            pos.set(id, horizontal ? { x: c, y: a } : { x: a, y: c });
            extent = Math.max(extent, a + along(id));
        });
        offset += thickness + gap.layer;
    });
    if (layers.length) offset -= gap.layer;

    // unconnected nodes: rows after the graph, no wider than the graph (or a sensible minimum)
    if (isolated.length) {
        const limit = Math.max(extent, 640);
        let a = 0;
        let c = layers.length ? offset + gap.layer : 0;
        let rowThickness = 0;
        for (const id of isolated) {
            if (a > 0 && a + along(id) > limit) { a = 0; c += rowThickness + gap.node; rowThickness = 0; }
            pos.set(id, horizontal ? { x: c, y: a } : { x: a, y: c });
            extent = Math.max(extent, a + along(id));
            a += along(id) + gap.node;
            rowThickness = Math.max(rowThickness, across(id));
        }
        offset = c + rowThickness;
    }

    // normalise to the top-left corner
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [id, p] of pos) {
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x + size.get(id).w); maxY = Math.max(maxY, p.y + size.get(id).h);
    }
    for (const p of pos.values()) { p.x -= minX; p.y -= minY; }
    return { pos, w: maxX - minX, h: maxY - minY };
}

/**
 * A tree diagram (hierarchy, organisation chart): every level on a line, children under their parent. The trees are
 * the ones the relation kinds of autoLayout.tree.relations make; what hangs on no tree (a note, a shape) is a tree of
 * one node and stands beside them. Waypoints are cleared, as in the layered layout.
 */
function autoLayoutTree(doc, diagram, { notation, rules, measurer, grid }) {
    const config = rules.autoLayout;
    const before = JSON.stringify([diagram.nodes, diagram.edges]);
    const layout = layoutDiagram(doc, diagram.id, { notation, rules, measurer, showFrame: false });
    const size = new Map();
    const inset = new Map();
    for (const n of layout.nodes) {
        const u = unionRects([n.rect, n.labelBounds, ...n.extraBounds, n.reserveBounds].filter(Boolean));
        size.set(n.id, { w: u.w, h: u.h });
        inset.set(n.id, { dx: n.rect.x - u.x, dy: n.rect.y - u.y });
    }
    const kinds = new Set(config.tree?.relations || []);
    const index = createIndex(doc);
    const edges = [];
    for (const view of diagram.edges || []) {
        const relation = index.relations.get(view.ref);
        if (relation && kinds.has(relation.kind) && size.has(relation.source) && size.has(relation.target)) edges.push([relation.source, relation.target]);
        delete view.waypoints;
    }
    const ids = diagram.nodes.map((view) => view.ref).filter((id) => size.has(id));
    const direction = config.direction?.[diagram.type] ?? config.direction?.default ?? 'TB';
    // a mind map grows to both sides of its root
    const balanced = (config.tree?.balanced || []).includes(diagram.type);
    const { pos } = balanced ? layoutBalanced(ids, edges, size, { gap: config.tree?.gap }) : layoutForest(ids, edges, size, { direction, gap: config.tree?.gap });
    const origin = { ...DEFAULT_GAP, ...(config.gap || {}) }.origin;
    for (const view of diagram.nodes) {
        const at = pos.get(view.ref);
        if (!at) continue;
        view.x = snapTo(origin + at.x + inset.get(view.ref).dx, grid);
        view.y = snapTo(origin + at.y + inset.get(view.ref).dy, grid);
    }
    return JSON.stringify([diagram.nodes, diagram.edges]) !== before;
}

/**
 * Columns (a kanban board, a timeline): the containers of the diagram stand side by side, in the order they are in
 * from left to right; what each holds is stacked under its heading, in the order it is in from top to bottom, as wide
 * as the column; every column is as tall as the fullest. What is in no column goes in a row under them. The order
 * the members are stacked in is written back to their container, so the model says what the board shows.
 */
function autoLayoutStack(doc, diagram, { notation, rules, measurer, grid }) {
    const config = rules.autoLayout;
    const gap = { column: 20, item: 10, padding: 10, width: 180, minHeight: 120, ...(config.stack?.gap || {}) };
    const origin = { ...DEFAULT_GAP, ...(config.gap || {}) }.origin;
    const state = () => JSON.stringify([diagram.nodes, diagram.edges, doc.model.elements.map((el) => el.members || null)]);
    const before = state();
    const index = createIndex(doc);
    const table = rules.containers || {};
    const holders = new Set(table[diagram.type] ?? table.default ?? []);
    const viewOf = new Map(diagram.nodes.map((view) => [view.ref, view]));
    const isColumn = (view) => holders.has(index.elements.get(view.ref)?.kind);
    const columns = diagram.nodes.filter(isColumn).map((view, i) => ({ view, i }))
        .sort((a, b) => (a.view.x ?? 0) - (b.view.x ?? 0) || a.i - b.i).map((entry) => entry.view);
    const taken = new Set();
    const stacks = [];
    for (const view of columns) {
        const element = index.elements.get(view.ref);
        const members = (element.members || []).filter((id) => viewOf.has(id) && !taken.has(id) && !isColumn(viewOf.get(id)));
        const order = new Map(members.map((id, i) => [id, i]));
        members.sort((a, b) => (viewOf.get(a).y ?? 0) - (viewOf.get(b).y ?? 0) || order.get(a) - order.get(b));
        for (const id of members) {
            taken.add(id);
            viewOf.get(id).w = gap.width;
            delete viewOf.get(id).h;
        }
        if (element.members) element.members = [...members, ...element.members.filter((id) => !members.includes(id))];
        stacks.push({ view, members });
    }
    // the sizes, now that every item is as wide as its column
    const layout = layoutDiagram(doc, diagram.id, { notation, rules, measurer, showFrame: false });
    const nodeOf = new Map(layout.nodes.map((n) => [n.id, n]));
    // everything lands on the grid and the gaps are all the same: a card is as tall as the next grid line
    const headOf = (view) => snapUp((nodeOf.get(view.ref)?.content?.headerH ?? 28) + gap.padding, grid);
    const heightOf = (id) => snapUp(nodeOf.get(id).rect.h, grid);
    const tall = snapUp(Math.max(gap.minHeight, ...stacks.map(({ view, members }) => headOf(view) + gap.padding
        + members.reduce((sum, id) => sum + heightOf(id), 0) + gap.item * Math.max(0, members.length - 1))), grid);
    let x = origin;
    for (const { view, members } of stacks) {
        view.x = snapTo(x, grid);
        view.y = snapTo(origin, grid);
        view.w = snapUp(Math.max(gap.width, ...members.map((id) => nodeOf.get(id).rect.w)) + gap.padding * 2, grid);
        view.h = tall;
        let y = view.y + headOf(view);
        for (const id of members) {
            const member = viewOf.get(id);
            member.x = view.x + gap.padding;
            member.y = y;
            member.h = heightOf(id);
            y += member.h + gap.item;
        }
        x = view.x + view.w + gap.column;
    }
    let loose = origin;
    const under = snapTo(origin + (stacks.length ? tall + gap.column * 2 : 0), grid);
    for (const view of diagram.nodes) {
        const rect = nodeOf.get(view.ref)?.rect;
        if (!rect || isColumn(view) || taken.has(view.ref)) continue;
        view.x = snapTo(loose, grid);
        view.y = under;
        loose = view.x + rect.w + gap.column;
    }
    for (const view of diagram.edges || []) delete view.waypoints;
    return state() !== before;
}

const passes = (a, b, r) => {          // does segment a–b pass through rectangle r (Liang–Barsky)
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.w - a.x], [-dy, a.y - r.y], [dy, r.y + r.h - a.y]]) {
        if (p === 0) { if (q < 0) return false; continue; }
        const t = q / p;
        if (p < 0) { if (t > t1) return false; t0 = Math.max(t0, t); } else { if (t < t0) return false; t1 = Math.min(t1, t); }
    }
    return t1 - t0 > 1e-6;
};

/**
 * A straight or right-angled line that would run through another node is routed around the nodes instead (routing
 * "auto"). Nodes that hold one of its ends, or are held by one, are not in its way.
 * @returns {number} how many edges were rerouted
 */
export function rerouteBlocked(doc, diagramId, { notation, rules, measurer }) {
    const diagram = getDiagram(doc, diagramId);
    if (!diagram) return 0;
    const layout = layoutDiagram(doc, diagramId, { notation, rules, measurer, showFrame: false });
    const parent = new Map();         // who holds whom, read once (a diagram of hundreds of nodes asks this very often)
    for (const element of doc.model.elements) {
        for (const member of [...(element.members || []), ...(element.regions || []).flatMap((region) => region.members || [])]) if (!parent.has(member)) parent.set(member, element.id);
    }
    const chains = new Map();
    const lineage = (id) => {
        if (!chains.has(id)) { const chain = new Set(); for (let at = id, n = 0; at && n < 50; at = parent.get(at), n += 1) chain.add(at); chains.set(id, chain); }
        return chains.get(id);
    };
    const viewOf = new Map((diagram.edges || []).map((view) => [view.ref, view]));
    let rerouted = 0;
    for (const edge of layout.edges) {
        const source = edge.sourceNode?.id, target = edge.targetNode?.id;
        const view = viewOf.get(edge.id);
        if (!source || !target || source === target || !view || !['straight', 'orthogonal', undefined].includes(view.routing)) continue;
        const own = new Set([...lineage(source), ...lineage(target)]);
        const blocked = layout.nodes.some((node) => {
            if (own.has(node.id) || lineage(node.id).has(source) || lineage(node.id).has(target)) return false;
            const r = { x: node.rect.x + 2, y: node.rect.y + 2, w: Math.max(0, node.rect.w - 4), h: Math.max(0, node.rect.h - 4) };
            return edge.points.some((point, i) => i > 0 && passes(edge.points[i - 1], point, r));
        });
        if (!blocked) continue;
        view.routing = 'auto';
        delete view.waypoints;
        rerouted += 1;
    }
    return rerouted;
}

/**
 * A flowchart with lanes (a cross-functional flowchart): every step stands in the row that says how far along the
 * flow it is, and in the column of its lane; a lane is as long as the whole flow, and the lanes lie against each
 * other. Lanes that lie flat (orientation horizontal) are rows, and the flow runs from left to right. What is in
 * no lane stands beside the lanes; a box around some steps (a boundary) is drawn around them afterwards.
 */
function autoLayoutLanes(doc, diagram, laneKinds, { notation, rules, measurer, grid }) {
    const config = rules.autoLayout;
    const gap = { step: 30, row: 44, padding: 24, width: 170, box: 16, ...(config.lanes?.gap || {}) };
    const origin = { ...DEFAULT_GAP, ...(config.gap || {}) }.origin;
    const before = JSON.stringify([diagram.nodes, diagram.edges]);
    const index = createIndex(doc);
    const elementOf = (view) => index.elements.get(view.ref);
    const table = rules.containers || {};
    const holders = new Set(table[diagram.type] ?? table.default ?? []);
    const sideways = diagram.nodes.some((view) => laneKinds.has(elementOf(view)?.kind) && elementOf(view).orientation === 'horizontal');
    const axis = sideways ? 'y' : 'x';
    const lanes = diagram.nodes.filter((view) => laneKinds.has(elementOf(view)?.kind)).map((view, i) => ({ view, i }))
        .sort((a, b) => (a.view[axis] ?? 0) - (b.view[axis] ?? 0) || a.i - b.i).map((entry) => entry.view);
    const viewOf = new Map(diagram.nodes.map((view) => [view.ref, view]));
    // the lane of a step: the lane that holds it, or that holds the box it is in
    const holderOf = new Map();
    for (const view of diagram.nodes) for (const id of elementOf(view)?.members || []) if (!holderOf.has(id)) holderOf.set(id, view.ref);
    const laneIndex = new Map(lanes.map((view, column) => [view.ref, column]));
    const laneOf = (id) => {
        const seen = new Set();
        for (let cursor = holderOf.get(id); cursor !== undefined && !seen.has(cursor); cursor = holderOf.get(cursor)) {
            if (laneIndex.has(cursor)) return laneIndex.get(cursor);
            seen.add(cursor);
        }
        return lanes.length;
    };
    const layout = layoutDiagram(doc, diagram.id, { notation, rules, measurer, showFrame: false });
    const nodeOf = new Map(layout.nodes.map((n) => [n.id, n]));
    const isBox = (view) => holders.has(elementOf(view)?.kind) && !laneKinds.has(elementOf(view)?.kind);
    const steps = diagram.nodes.filter((view) => nodeOf.has(view.ref) && !laneKinds.has(elementOf(view)?.kind) && !(isBox(view) && elementOf(view).members?.length)).map((view) => view.ref);
    const known = new Set(steps);

    // rows: how far along the flow a step is (a line that leads back — a loop — does not count)
    const out = new Map(steps.map((id) => [id, []]));
    const entered = new Set();
    const beside = [];                 // [note, what it is anchored to]
    for (const view of diagram.edges || []) {
        delete view.waypoints;
        const relation = index.relations.get(view.ref);
        if (!relation || !known.has(relation.source) || !known.has(relation.target) || relation.source === relation.target) continue;
        if (relation.kind === 'anchor') { beside.push([relation.source, relation.target]); continue; }
        out.get(relation.source).push(relation.target);
        entered.add(relation.target);
    }
    const state = new Map();
    const forward = new Map(steps.map((id) => [id, []]));
    const visit = (id) => {
        state.set(id, 1);
        for (const to of out.get(id)) {
            if (state.get(to) === 1) continue;
            forward.get(id).push(to);
            if (!state.has(to)) visit(to);
        }
        state.set(id, 2);
    };
    for (const id of [...steps.filter((s) => !entered.has(s)), ...steps]) if (!state.has(id)) visit(id);
    const row = new Map(steps.map((id) => [id, 0]));
    const waiting = new Map(steps.map((id) => [id, 0]));
    for (const id of steps) for (const to of forward.get(id)) waiting.set(to, waiting.get(to) + 1);
    const ready = steps.filter((id) => !waiting.get(id));
    while (ready.length) {
        const id = ready.shift();
        for (const to of forward.get(id)) {
            row.set(to, Math.max(row.get(to), row.get(id) + 1));
            waiting.set(to, waiting.get(to) - 1);
            if (!waiting.get(to)) ready.push(to);
        }
    }
    for (const [note, target] of beside) if (!out.get(note).length && !entered.has(note)) row.set(note, row.get(target));

    const along = (id) => (sideways ? nodeOf.get(id).rect.h : nodeOf.get(id).rect.w);        // across the lanes
    const across = (id) => (sideways ? nodeOf.get(id).rect.w : nodeOf.get(id).rect.h);       // the way the flow runs
    const cells = new Map();           // "column:row" → ids
    const columnSize = new Array(lanes.length + 1).fill(0);
    const rowSize = [];
    for (const id of steps) {
        const key = `${laneOf(id)}:${row.get(id)}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(id);
        rowSize[row.get(id)] = Math.max(rowSize[row.get(id)] || 0, across(id));
    }
    const spanOf = (ids) => ids.reduce((sum, id) => sum + along(id), 0) + gap.step * (ids.length - 1);
    for (const [key, ids] of cells) {
        const column = Number(key.split(':')[0]);
        columnSize[column] = Math.max(columnSize[column], spanOf(ids));
    }
    for (let c = 0; c < lanes.length; c += 1) columnSize[c] = snapUp(Math.max(gap.width, columnSize[c]) + gap.padding * 2, grid);
    const head = Math.max(0, ...lanes.map((view) => (sideways ? nodeOf.get(view.ref)?.content?.headerW : nodeOf.get(view.ref)?.content?.headerH) ?? 28));
    const columnStart = [];
    columnSize.reduce((offset, size, c) => { columnStart[c] = offset + (c === lanes.length && lanes.length ? gap.padding * 2 : 0); return columnStart[c] + size; }, origin);
    const rowStart = [];
    let cursor = origin + head + gap.padding;
    for (let r = 0; r < rowSize.length; r += 1) { rowStart[r] = cursor; cursor += (rowSize[r] || 0) + gap.row; }
    const length = snapUp(Math.max(cursor - gap.row + gap.padding - origin, head + gap.padding * 2 + 60), grid);
    // on the grid: steps of one column may then be a few pixels out of line, and the router draws a line between
    // two nodes that stand almost in line straight
    const put = (view, a, b) => {
        if (sideways) { view.x = snapTo(b, grid); view.y = snapTo(a, grid); } else { view.x = snapTo(a, grid); view.y = snapTo(b, grid); }
    };
    for (const [key, ids] of cells) {
        const [column, r] = key.split(':').map(Number);
        let a = columnStart[column] + (columnSize[column] - spanOf(ids)) / 2;
        for (const id of ids) {
            put(viewOf.get(id), a, rowStart[r] + (rowSize[r] - across(id)) / 2);
            a += along(id) + gap.step;
        }
    }
    lanes.forEach((view, column) => {
        put(view, columnStart[column], origin);
        view[sideways ? 'h' : 'w'] = Math.round(columnSize[column]);
        view[sideways ? 'w' : 'h'] = Math.round(length);
    });
    // a box around some steps: around them, the innermost first
    const boxes = diagram.nodes.filter((view) => isBox(view) && elementOf(view).members?.length);
    const depthOf = (id) => { let d = 0; const seen = new Set(); for (let c = holderOf.get(id); c !== undefined && !seen.has(c); c = holderOf.get(c)) { seen.add(c); d += 1; } return d; };
    boxes.sort((a, b) => depthOf(b.ref) - depthOf(a.ref));
    const rectOfView = (view) => ({ x: view.x, y: view.y, w: view.w ?? nodeOf.get(view.ref)?.rect.w ?? 0, h: view.h ?? nodeOf.get(view.ref)?.rect.h ?? 0 });
    for (const view of boxes) {
        const inside = elementOf(view).members.map((id) => viewOf.get(id)).filter(Boolean).map(rectOfView);
        if (!inside.length) continue;
        const u = unionRects(inside);
        view.x = snapTo(u.x - gap.box - grid / 2, grid);
        view.y = snapTo(u.y - gap.box - 18 - grid / 2, grid);
        view.w = snapUp(u.x + u.w + gap.box - view.x, grid);
        view.h = snapUp(u.y + u.h + gap.box - view.y, grid);
    }
    // a flow that skips rows may meet a step on its way: it goes round
    rerouteBlocked(doc, diagram.id, { notation, rules, measurer });
    return JSON.stringify([diagram.nodes, diagram.edges]) !== before;
}

/**
 * Arrange the nodes of a diagram in place.
 * @returns {boolean} whether any view changed
 */
export function autoLayout(doc, diagramId, { notation, rules = null, measurer, grid = 10 } = {}) {
    const diagram = getDiagram(doc, diagramId);
    if (!diagram || !canAutoLayout(diagram, rules) || !(diagram.nodes || []).length) return false;
    const config = rules?.autoLayout || {};
    if (config.algorithm?.[diagram.type] === 'tree') return autoLayoutTree(doc, diagram, { notation, rules, measurer, grid });
    if (config.algorithm?.[diagram.type] === 'stack') return autoLayoutStack(doc, diagram, { notation, rules, measurer, grid });
    // a flowchart that has lanes is arranged by them
    const laneKinds = new Set(config.lanes?.kinds || []);
    if (laneKinds.size) {
        const elements = createIndex(doc).elements;
        if (diagram.nodes.some((view) => laneKinds.has(elements.get(view.ref)?.kind))) return autoLayoutLanes(doc, diagram, laneKinds, { notation, rules, measurer, grid });
    }
    // a diagram type may need more room between its nodes (Chen notation: a diamond sits on every relationship)
    const gap = { ...DEFAULT_GAP, ...(config.gap || {}), ...(config.gapByType?.[diagram.type] || {}) };
    const direction = config.direction?.[diagram.type] ?? config.direction?.default ?? 'TB';
    const reverse = new Set(config.reverse || []);
    const before = JSON.stringify([diagram.nodes, diagram.edges]);
    const index = createIndex(doc);
    const layout = layoutDiagram(doc, diagramId, { notation, rules, measurer, showFrame: false });
    const viewOf = new Map(diagram.nodes.map((v) => [v.ref, v]));
    const was = new Map(diagram.nodes.map((v) => [v.ref, { x: v.x, y: v.y }]));
    const nodeOf = new Map(layout.nodes.map((n) => [n.id, n]));
    const shown = new Set(nodeOf.keys());
    const onBorder = (id) => !!nodeOf.get(id)?.spec?.onBorder;

    // occupied box of every node: its rect plus external label and lollipops
    const size = new Map();
    for (const n of layout.nodes) {
        const u = unionRects([n.rect, n.labelBounds, ...n.extraBounds, n.reserveBounds].filter(Boolean));
        size.set(n.id, { w: u.w, h: u.h, dx: n.rect.x - u.x, dy: n.rect.y - u.y });
    }

    // containment tree restricted to what this diagram shows
    const parentOf = new Map();
    const membersOf = new Map();      // owner id → [[member ids] per region]
    for (const id of shown) {
        const el = index.elements.get(id);
        const groups = el.regions?.length ? el.regions.map((r) => r.members || []) : el.members?.length ? [el.members] : [];
        const kept = groups.map((g) => g.filter((m) => shown.has(m) && m !== id)).filter((g) => g.length);
        if (!kept.length) continue;
        membersOf.set(id, kept);
        for (const g of kept) for (const m of g) if (!parentOf.has(m)) parentOf.set(m, id);
    }
    // What an owner holds falls in two groups: nodes inside it (arranged, and the owner is sized around them) and
    // nodes on its border (pins, ports, expansion nodes, entry / exit points), which are put back on the border.
    const groupsOf = new Map();       // container id → [[inner member ids] per region]
    const borderOf = new Map();       // owner id → border member ids
    for (const [id, groups] of membersOf) {
        const mine = groups.map((g) => g.filter((m) => parentOf.get(m) === id));
        const border = mine.flat().filter(onBorder);
        const inner = mine.map((g) => g.filter((m) => !onBorder(m))).filter((g) => g.length);
        if (border.length) borderOf.set(id, border);
        if (inner.length) groupsOf.set(id, inner);
    }
    const ancestorIn = (id, group) => {
        let cursor = id;
        const guard = new Set();
        while (cursor !== undefined && !group.has(cursor) && !guard.has(cursor)) { guard.add(cursor); cursor = parentOf.get(cursor); }
        return cursor !== undefined && group.has(cursor) ? cursor : null;
    };
    const relations = (diagram.edges || []).map((v) => index.relations.get(v.ref)).filter(Boolean);
    const edgesFor = (ids) => {
        const group = new Set(ids);
        const list = [];
        for (const rel of relations) {
            const a = ancestorIn(rel.source, group), b = ancestorIn(rel.target, group);
            if (a && b && a !== b) list.push(reverse.has(rel.kind) ? [b, a] : [a, b]);
        }
        return list;
    };
    // keep the reading order the user already has (left to right, then top to bottom) as the tie-breaker
    const ordered = (ids) => [...ids].sort((a, b) => (was.get(a).x - was.get(b).x) || (was.get(a).y - was.get(b).y));

    const relative = new Map();       // id → position inside its parent (or the diagram)
    const exact = new Set();          // swim lanes: placed to the pixel so nested lanes tile without gaps
    const arrange = (id) => {
        const groups = groupsOf.get(id);
        if (!groups) return;
        for (const g of groups) for (const m of g) arrange(m);
        // regions are stacked and centred on one axis, so the renderer's separators come out horizontal
        const results = groups.map((g) => layoutGroup(ordered(g), edgesFor(g), size, { direction, gap }));
        const width = Math.max(...results.map((r) => r.w));
        let y = gap.header;
        for (const result of results) {
            const x0 = gap.padding + (width - result.w) / 2;
            for (const [m, p] of result.pos) relative.set(m, { x: x0 + p.x, y: y + p.y });
            y += result.h + gap.padding;
        }
        size.set(id, { w: Math.max(120, width + gap.padding * 2), h: Math.max(80, y), dx: 0, dy: 0, container: true });
    };

    /**
     * Border members of a placed owner. An owner that was re-sized gets them spread along its sides: those that
     * feed the inside on the entry side, those fed from the inside on the exit side, the rest on the far side.
     * An owner that kept its size (an action with pins) keeps them exactly where they were on it.
     */
    const placeBorder = (id) => {
        const border = borderOf.get(id);
        if (!border) return;
        const view = viewOf.get(id);
        if (!size.get(id).container) {
            for (const m of border) {
                const mv = viewOf.get(m);
                mv.x = was.get(m).x + (view.x - was.get(id).x);
                mv.y = was.get(m).y + (view.y - was.get(id).y);
            }
            return;
        }
        const inside = new Set((groupsOf.get(id) || []).flat());
        const role = (m) => {
            const feeds = relations.some((r) => r.source === m && ancestorIn(r.target, inside));
            const fed = relations.some((r) => r.target === m && ancestorIn(r.source, inside));
            return feeds && !fed ? 'entry' : fed && !feeds ? 'exit' : 'side';
        };
        const w = size.get(id).w, h = size.get(id).h;
        const horizontal = direction === 'LR';
        const sides = { entry: [], exit: [], side: [] };
        for (const m of ordered(border)) sides[role(m)].push(m);
        const spread = (list, at) => list.forEach((m, i) => {
            const s = nodeOf.get(m).rect;
            const t = (i + 1) / (list.length + 1);
            const p = at(t, s);
            const mv = viewOf.get(m);
            mv.x = snapTo(view.x + p.x - s.w / 2, 1);
            mv.y = snapTo(view.y + p.y - s.h / 2, 1);
        });
        if (horizontal) {
            spread(sides.entry, (t) => ({ x: 0, y: h * t }));
            spread(sides.exit, (t) => ({ x: w, y: h * t }));
            spread(sides.side, (t) => ({ x: w * t, y: h }));
        } else {
            spread(sides.entry, (t) => ({ x: w * t, y: 0 }));
            spread(sides.exit, (t) => ({ x: w * t, y: h }));
            spread(sides.side, (t) => ({ x: w, y: h * t }));
        }
    };

    const isLane = (id) => index.elements.get(id).kind === 'partition' && index.elements.get(id).orientation !== 'horizontal';
    const top = [...shown].filter((id) => !parentOf.has(id));
    const topLanes = top.filter(isLane);
    if (topLanes.length && diagram.type === 'activity') {
        // Swim lanes: one column per innermost partition, the rows (layers) shared by every lane. A partition that
        // holds partitions spans their columns and adds a header band above them.
        const childLanes = (id) => ordered((groupsOf.get(id) || []).flat().filter(isLane));
        const leaves = [];
        const laneDepth = new Map();
        const walk = (id, depth) => {
            laneDepth.set(id, depth);
            const children = childLanes(id);
            if (!children.length) { leaves.push(id); return; }
            for (const child of children) walk(child, depth + 1);
        };
        for (const lane of ordered(topLanes)) walk(lane, 0);
        const firstLeaf = (id) => { let cursor = id; while (childLanes(cursor).length) cursor = childLanes(cursor)[0]; return cursor; };
        const maxDepth = Math.max(...leaves.map((id) => laneDepth.get(id)));
        const header = notation?.elements?.partition?.header?.h ?? notation?.layout?.container?.headerHeight ?? 28;

        // what flows through the lanes: every node that sits directly in a lane (or in no lane at all)
        const flow = [...shown].filter((id) => !laneDepth.has(id) && !onBorder(id) && (!parentOf.has(id) || laneDepth.has(parentOf.get(id))));
        for (const id of flow) arrange(id);
        const column = new Map(flow.map((id) => [id, parentOf.has(id) ? leaves.indexOf(firstLeaf(parentOf.get(id))) : leaves.length]));
        const layered = layoutGroup(ordered(flow), edgesFor(flow), size, { direction: 'TB', gap });
        const rows = [...new Set([...layered.pos.values()].map((p) => Math.round(p.y)))].sort((a, b) => a - b);
        const rowOf = (id) => rows.indexOf(Math.round(layered.pos.get(id).y));
        const rowHeight = rows.map((_, row) => Math.max(...flow.filter((id) => rowOf(id) === row).map((id) => size.get(id).h)));
        const rowTop = [];
        rowHeight.reduce((acc, h, i) => { rowTop[i] = acc; return acc + h + gap.layer; }, (maxDepth + 1) * header + gap.padding);
        const columns = leaves.length + (flow.some((id) => column.get(id) === leaves.length) ? 1 : 0);
        const columnWidth = new Array(columns).fill(160);
        const cells = new Map();
        for (const id of flow) {
            const key = `${column.get(id)}|${rowOf(id)}`;
            if (!cells.has(key)) cells.set(key, []);
            cells.get(key).push(id);
        }
        const cellWidth = (ids) => ids.reduce((sum, id) => sum + size.get(id).w, 0) + gap.node * (ids.length - 1);
        for (const [key, ids] of cells) {
            ids.sort((a, b) => layered.pos.get(a).x - layered.pos.get(b).x);
            const col = Number(key.split('|')[0]);
            columnWidth[col] = Math.max(columnWidth[col], cellWidth(ids) + gap.padding * 2);
        }
        if (grid > 0) columnWidth.forEach((w, i) => { columnWidth[i] = Math.ceil(w / grid) * grid; });
        const columnX = [];
        columnWidth.reduce((acc, w, i) => { columnX[i] = acc; return acc + w + (i === leaves.length - 1 ? gap.node : 0); }, 0);
        const total = rowTop.length ? rowTop[rowTop.length - 1] + rowHeight[rowHeight.length - 1] + gap.padding : (maxDepth + 1) * header + gap.padding * 2;
        for (const [key, ids] of cells) {
            const [col, row] = key.split('|').map(Number);
            let x = columnX[col] + (columnWidth[col] - cellWidth(ids)) / 2;
            for (const id of ids) {
                relative.set(id, { x, y: rowTop[row] + (rowHeight[row] - size.get(id).h) / 2, absolute: true });
                x += size.get(id).w + gap.node;
            }
        }
        const leavesUnder = (id) => (childLanes(id).length ? childLanes(id).flatMap(leavesUnder) : [id]);
        for (const lane of laneDepth.keys()) {
            const cols = leavesUnder(lane).map((leaf) => leaves.indexOf(leaf));
            const x = Math.min(...cols.map((c) => columnX[c]));
            const right = Math.max(...cols.map((c) => columnX[c] + columnWidth[c]));
            const y = laneDepth.get(lane) * header;
            size.set(lane, { w: right - x, h: total - y, dx: 0, dy: 0, container: true });
            relative.set(lane, { x, y, absolute: true });
            exact.add(lane);
        }
    } else {
        for (const id of top) arrange(id);
        const result = layoutGroup(ordered(top), edgesFor(top), size, { direction, gap });
        for (const [id, p] of result.pos) relative.set(id, p);
    }

    // absolute positions, top-down
    const placed = new Set();
    const place = (id, ox, oy) => {
        const r = relative.get(id);
        if (!r || placed.has(id)) return;
        placed.add(id);
        const x = (r.absolute ? gap.origin : ox) + r.x;
        const y = (r.absolute ? gap.origin : oy) + r.y;
        const s = size.get(id);
        const view = viewOf.get(id);
        view.x = snapTo(x + s.dx, exact.has(id) ? 1 : grid);
        view.y = snapTo(y + s.dy, exact.has(id) ? 1 : grid);
        if (s.container) { view.w = Math.ceil(s.w); view.h = Math.ceil(s.h); }
        for (const g of groupsOf.get(id) || []) for (const m of g) if (!relative.get(m)?.absolute) place(m, view.x, view.y);
        placeBorder(id);
    };
    for (const id of shown) if (!parentOf.has(id) || relative.get(id)?.absolute) place(id, gap.origin, gap.origin);
    for (const view of diagram.edges || []) delete view.waypoints;
    return JSON.stringify([diagram.nodes, diagram.edges]) !== before;
}
