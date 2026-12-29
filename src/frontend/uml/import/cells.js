/**
 * cells.js — places for nodes whose source says in which cell of a grid they stand (`at` in the IR of common.js).
 * Pure, no DOM.
 *
 * Every holder — the diagram, a container — has a grid of its own. A column is as wide as the widest node in it, a row
 * as high as its highest; a node that spans several shares out among them what it needs beyond that. The grid inside a
 * container is stretched when the container's own cell is larger than what it holds. Lines between nodes that face
 * each other run straight across. Once the others have been led round the shapes, tidyLines() leads them past the
 * names and the edges of the containers as well, spreads those that meet a node at one point, and puts their texts
 * where there is room.
 */
import { createIndex, getDiagram } from '../model/document.js';
import { routeAround } from '../layout/auto-route.js';
import { clamp, passesThrough, polylineLength, polylineMidpoint } from '../layout/geometry.js';
import { layoutDiagram } from '../layout/layout.js';
import { font } from '../layout/text.js';

const GAP = 20;                       // between two cells …
const JOINED = 40;                    // … and in a diagram with lines, which run there
const PADDING = 20;
const TEXT = { room: 40, most: 260 };           // what a line needs beside its text, and the widest gap a text can make
const BESIDE = 14;                    // between a line and the name of a container (the margin of auto-route.js) …
const CORNER = 10;                    // … and the corner of a node
const BEND = 30;                      // a bend in a line counts as so much of its length
const APART = 24;                     // between two lines that meet a side of a node, when there is room
const CELLS = 8;                      // the room of so many cells is kept for a space or a wide node; more only make the picture larger
/** What fills its cell: these in both directions, those only across. An ellipse or a diamond would be distorted. */
const FILLS = { box: 'both', rounded: 'both', cylinder: 'both', hexagon: 'across', arrowRight: 'across', arrowLeft: 'across' };

const up = (value) => Math.ceil(value / 10) * 10;
const sum = (list, from = 0, to = list.length) => { let total = 0; for (let i = from; i < to; i += 1) total += list[i]; return total; };

/**
 * The columns (or rows) of a grid. Cells between which nothing begins or ends are one band, at least as wide as so
 * many of the narrowest cells: a space of three cells, a node that is three cells wide.
 * @param {{ from: number, to: number, size: number }[]} items the cells each node takes, and the room it needs
 * @param {{ at: number, size: number }[]} texts where the gap before a cell has to hold a text of this size
 * @returns {{ total(): number, stretch(size): void, box(from, to): { at: number, size: number } }}
 */
function bandsOf(items, gap, texts) {
    const cuts = [...new Set(items.flatMap((item) => [item.from, item.to]))].sort((a, b) => a - b);
    const index = new Map(cuts.map((cut, i) => [cut, i]));
    const sizes = new Array(cuts.length - 1).fill(0);
    const gaps = new Array(sizes.length).fill(gap);                    // gaps[i] = before band i
    gaps[0] = 0;
    for (const { at, size } of texts) { const i = index.get(at); if (i > 0 && i < gaps.length) gaps[i] = Math.max(gaps[i], up(size)); }
    const spans = items.map(({ from, to, size }) => ({ from: index.get(from), to: index.get(to), size: up(size) })).sort((a, b) => (a.to - a.from) - (b.to - b.from));
    for (const { from, to, size } of spans) if (to - from === 1) sizes[from] = Math.max(sizes[from], size);
    const cells = sizes.map((size, i) => Math.min(CELLS, cuts[i + 1] - cuts[i]));
    const least = sizes.reduce((min, size, i) => (size && cells[i] === 1 ? Math.min(min, size) : min), Infinity);
    const any = sizes.reduce((min, size) => (size ? Math.min(min, size) : min), Infinity);
    sizes.forEach((size, i) => {
        if (least < Infinity) sizes[i] = Math.max(size, cells[i] * least + (cells[i] - 1) * gap);
        else if (!size && any < Infinity) sizes[i] = any;
    });
    const share = (from, to, extra) => {
        if (extra <= 0) return;
        const each = Math.floor(extra / (to - from) / 10) * 10;
        for (let i = from; i < to; i += 1) sizes[i] += each;
        sizes[to - 1] += extra - each * (to - from);
    };
    const across = (from, to) => sum(sizes, from, to) + sum(gaps, from + 1, to);
    for (const { from, to, size } of spans) share(from, to, size - across(from, to));
    return {
        total: () => across(0, sizes.length),
        stretch: (size) => share(0, sizes.length, size - across(0, sizes.length)),
        box: (from, to) => ({ at: sum(sizes, 0, index.get(from)) + sum(gaps, 0, index.get(from) + 1), size: across(index.get(from), index.get(to)) }),
    };
}

const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

/**
 * Place the nodes of a diagram by their cells.
 * @param {{ id: string, at: { x, y, w?, h? }, parent: string|null }[]} nodes every node of the diagram; at = its column
 *   and row (from 0) in the grid of what holds it, and how many of each it takes (1)
 * @returns {boolean} false: two of them claim one cell, or one has none — nothing was placed
 */
export function placeInCells(doc, diagramId, nodes, { notation, rules, measurer }) {
    if (!nodes.length || nodes.some((node) => !node.at)) return false;
    const inside = new Map();                             // holder (null: the diagram) → its items
    const items = new Map();
    for (const { id, at, parent } of nodes) {
        const item = { id, parent, x: at.x, y: at.y, w: at.w ?? 1, h: at.h ?? 1 };
        items.set(id, item);
        if (!inside.has(parent)) inside.set(parent, []);
        inside.get(parent).push(item);
    }
    for (const list of inside.values()) if (list.some((a, i) => list.some((b, j) => j > i && !apart(a, b)))) return false;

    const diagram = getDiagram(doc, diagramId);
    const views = new Map(diagram.nodes.map((view) => [view.ref, view]));
    for (const id of items.keys()) { delete views.get(id).w; delete views.get(id).h; }      // each as large as its text asks for
    const layout = layoutDiagram(doc, diagramId, { notation, rules, measurer, showFrame: false });
    for (const { id, element, rect, content } of layout.nodes) {
        const item = items.get(id);
        if (!item) continue;
        const below = content.label?.bounds;              // a name that stands under the shape
        item.own = rect;
        item.fills = element.kind === 'block' ? FILLS[element.blockType || 'box'] : 'both';
        item.need = { w: Math.max(rect.w, below?.w ?? 0), h: rect.h + (below ? below.y + below.h - rect.h : 0) };
        item.head = inside.has(id) && element.name ? up(content.headerH) : 0;
    }

    // a line between two nodes that stand side by side needs room for its text
    const wayTo = (id) => { const way = []; for (let item = items.get(id); item && way.length < items.size; item = items.get(item.parent)) way.unshift(item); return way; };
    const { relations } = createIndex(doc);
    const lines = diagram.edges.map((view) => ({ view, relation: relations.get(view.ref) })).map((line) => ({ ...line, ways: [wayTo(line.relation.source), wayTo(line.relation.target)] }))
        .filter(({ ways }) => ways.every((way) => way.length));
    const texts = new Map([...inside.keys()].map((holder) => [holder, []]));
    for (const { relation, ways: [a, b] } of lines) {
        const level = a.findIndex((item, i) => item !== b[i]);
        if (!relation.name || level < 0 || !b[level]) continue;
        const [left, right] = a[level].x < b[level].x ? [a[level], b[level]] : [b[level], a[level]];
        if (left.x + left.w !== right.x || left.y >= right.y + right.h || right.y >= left.y + left.h) continue;
        texts.get(left.parent).push({ at: right.x, size: Math.min(TEXT.most, measurer.width(relation.name, font(layout.style.fontSize)) + TEXT.room) });
    }

    const gap = lines.length ? JOINED : GAP;
    const grids = new Map();
    /** The room the grid of a holder needs, from the innermost one outwards (limits.js bounds how deep they lie in each other). */
    const measure = (holder) => {
        const list = inside.get(holder);
        for (const item of list) {
            if (!inside.has(item.id)) continue;
            const { columns, rows } = measure(item.id);
            item.need = { w: Math.max(item.need.w, columns.total() + 2 * PADDING), h: rows.total() + 2 * PADDING + item.head };
        }
        const grid = {
            columns: bandsOf(list.map(({ x, w, need }) => ({ from: x, to: x + w, size: need.w })), gap, texts.get(holder)),
            rows: bandsOf(list.map(({ y, h, need }) => ({ from: y, to: y + h, size: need.h })), gap, []),
        };
        grids.set(holder, grid);
        return grid;
    };
    const place = (holder, left, top) => {
        const { columns, rows } = grids.get(holder);
        for (const item of inside.get(holder)) {
            const across = columns.box(item.x, item.x + item.w);
            const down = rows.box(item.y, item.y + item.h);
            const w = item.fills ? across.size : item.own.w;
            const h = item.fills === 'both' ? down.size : item.own.h;
            item.box = { x: Math.round(left + across.at + (across.size - w) / 2), y: Math.round(top + down.at + (item.fills === 'both' ? 0 : (down.size - item.need.h) / 2)), w, h };
            const view = views.get(item.id);
            Object.assign(view, { x: item.box.x, y: item.box.y }, item.fills ? { w, h } : {});
            if (!inside.has(item.id)) continue;
            grids.get(item.id).columns.stretch(across.size - 2 * PADDING);
            grids.get(item.id).rows.stretch(down.size - 2 * PADDING - item.head);
            place(item.id, item.box.x + PADDING, item.box.y + PADDING + item.head);
        }
    };
    measure(null);
    const origin = rules?.autoLayout?.gap?.origin ?? 40;
    place(null, origin, origin);
    straightAcross(lines, items);
    return true;
}

/** Two nodes that face each other with nothing between them are joined by a level or an upright line. */
function straightAcross(lines, items) {
    const pairs = new Map();
    for (const { view, relation, ways } of lines) {
        const [a, b] = ways.map((way) => way[way.length - 1]);
        if (ways[0].includes(b) || ways[1].includes(a)) continue;                          // one holds the other
        const key = [a.id, b.id].sort().join(' ');
        if (!pairs.has(key)) pairs.set(key, []);
        pairs.get(key).push({ view, relation, a, b, ways });
    }
    for (const pair of pairs.values()) {
        const { a, b, ways } = pair[0];
        for (const [along, size, over, height, before, after] of [['x', 'w', 'y', 'h', 'top', 'bottom'], ['y', 'h', 'x', 'w', 'left', 'right']]) {
            const lo = Math.max(a.box[along], b.box[along]);
            const hi = Math.min(a.box[along] + a.box[size], b.box[along] + b.box[size]);
            const [first, second] = a.box[over] < b.box[over] ? [a, b] : [b, a];
            const from = first.box[over] + first.box[height];
            if (hi - lo < 20 || from > second.box[over]) continue;
            const between = { [along]: lo, [size]: hi - lo, [over]: from, [height]: second.box[over] - from };
            if ([...items.values()].some((item) => !ways[0].includes(item) && !ways[1].includes(item) && item.parent !== a.id && item.parent !== b.id && !apart(item.box, between))) continue;
            const narrow = a.box[size] < b.box[size] ? a.box : b.box;
            const middle = narrow[along] + narrow[size] / 2;
            pair.forEach(({ view, relation }, i) => {
                const at = pair.length === 1 && middle >= lo && middle <= hi ? middle : lo + ((hi - lo) * (i + 1)) / (pair.length + 1);
                for (const [end, id] of [['sourceAnchor', relation.source], ['targetAnchor', relation.target]]) {
                    const node = items.get(id);
                    view[end] = { side: node === first ? after : before, t: (at - node.box[along]) / node.box[size] };
                }
            });
            break;
        }
    }
}

/** The side of a rectangle a point lies on, and where: { side, t }. */
function anchorAt(box, { x, y }) {
    const side = Object.entries({ top: y - box.y, bottom: y - box.y - box.h, left: x - box.x, right: x - box.x - box.w }).find(([, off]) => Math.abs(off) < 1)?.[0];
    return side && { side, t: side === 'left' || side === 'right' ? (y - box.y) / box.h : (x - box.x) / box.w };
}

/** Whether the way from a to b, level or upright, runs on an edge of the rectangle for a while. */
function runsAlong(a, b, r) {
    const on = (at, lo, size) => Math.min(Math.abs(at - lo), Math.abs(at - lo - size)) < 4;
    const shared = (from, to, lo, size) => Math.min(Math.max(from, to), lo + size) - Math.max(Math.min(from, to), lo) > 8;
    return (Math.abs(a.x - b.x) < 1 && on(a.x, r.x, r.w) && shared(a.y, b.y, r.y, r.h)) || (Math.abs(a.y - b.y) < 1 && on(a.y, r.y, r.h) && shared(a.x, b.x, r.x, r.w));
}

/**
 * The name of a container stands in the middle under its upper edge, just where a line from above comes in. Lines that
 * run through one, or on an edge, take another way: by the routing "auto", which knows neither names nor edges, when
 * its way between the same two points is clear, or else with bends of their own.
 * @returns {number} how much of the budget the search took
 */
function pastNames(measured, views, measurer, budget) {
    const { nodes, edges } = measured();
    const holderOf = new Map(nodes.flatMap(({ id, element }) => (element.members || []).map((member) => [member, id])));
    const wayUp = (id) => { const way = []; for (let at = id; at && way.length < nodes.length; at = holderOf.get(at)) way.push(at); return way; };
    const names = new Map();
    for (const { id, element, rect, content } of nodes) {
        if (!element.name || !element.members?.length || !content.headerH) continue;
        const w = Math.min(rect.w, measurer.width(element.name, content.lines[0].font));
        names.set(id, { x: rect.x + (rect.w - w) / 2, y: rect.y, w, h: content.headerH });
    }
    const frames = nodes.filter((node) => node.isContainer).map(({ rect }) => rect);
    const clear = (points) => !points.some((p, i) => i > 0 && ([...names.values()].some((name) => passesThrough(points[i - 1], p, name)) || frames.some((frame) => runsAlong(points[i - 1], p, frame))));
    const lines = edges.filter(({ points, sourceNode, targetNode }) => targetNode && targetNode !== sourceNode && !clear(points));
    const work = lines.length * 5 * 4 * nodes.length ** 3;
    if (!work || work > budget) return 0;

    const boxOf = (node) => node.anchorRect || node.rect;
    const paths = new Map();
    for (const { id, sourceNode, targetNode } of lines) {
        const ways = [wayUp(sourceNode.id), wayUp(targetNode.id)];
        const around = new Set(ways.flat());
        const over = [...around].filter((at) => names.has(at)).map((at) => names.get(at));
        const obstacles = nodes.filter((node) => !around.has(node.id) && !wayUp(node.id).some((at) => at === sourceNode.id || at === targetNode.id)).map(boxOf);
        const [source, target] = [boxOf(sourceNode), boxOf(targetNode)];
        // where a line may come down: on the lower one, beside the names, or past it, to its left or its right side
        const [upper, lower, ends] = source.y < target.y ? [source, target, ['sourceExit', 'targetExit']] : [target, source, ['targetExit', 'sourceExit']];
        let free = [[lower.x + CORNER, lower.x + lower.w - CORNER]];
        for (const { x, w } of over) free = free.flatMap(([lo, hi]) => [[lo, Math.min(hi, x - BESIDE)], [Math.max(lo, x + w + BESIDE), hi]]).filter(([lo, hi]) => lo <= hi);
        const down = [
            ...free.map(([lo, hi]) => clamp(lower.x + lower.w / 2, lo, hi)).map((x) => [x, { side: 'top', t: (x - lower.x) / lower.w }]),
            [lower.x - BESIDE, { side: 'left', t: 0.5 }], [lower.x + lower.w + BESIDE, { side: 'right', t: 0.5 }],
        ];
        // … straight from the upper one when it reaches that far
        const exits = down.map(([x, exit]) => ({ [ends[1]]: exit, ...(x >= upper.x + CORNER && x <= upper.x + upper.w - CORNER ? { [ends[0]]: { side: 'bottom', t: (x - upper.x) / upper.w } } : {}) }));
        const costOf = (path) => polylineLength(path) + BEND * path.length + (clear(path) ? 0 : 1e6);
        const [path] = [{}, ...exits].map((exit) => routeAround({ source, target, obstacles: [...obstacles, ...over], ...exit })).filter(Boolean).sort((a, b) => costOf(a) - costOf(b));
        if (!path) continue;
        paths.set(id, path);
        delete views.get(id).waypoints;
        Object.assign(views.get(id), { routing: 'auto', sourceAnchor: anchorAt(source, path[0]), targetAnchor: anchorAt(target, path[path.length - 1]) });
    }
    for (const { id, points } of measured().edges) {
        if (paths.has(id) && !clear(points)) Object.assign(views.get(id), { routing: 'orthogonal', waypoints: paths.get(id).slice(1, -1) });
    }
    return work;
}

/**
 * The lines that meet a node at one point — a way round always ends in the middle of a side — are spread along that
 * side, in the order of where they come from. A line that runs straight across keeps its place, and the others stand
 * on the side of it they come from. Lines of which none has an arrowhead there only part from each other, and may.
 */
function spreadEnds(measured, views) {
    const meets = new Map();
    for (const { id, points, sourceNode, targetNode, sourceHead, targetHead } of measured().edges) {
        const ends = [['sourceAnchor', sourceNode, targetNode, points[0], sourceHead], ['targetAnchor', targetNode, sourceNode, points[points.length - 1], targetHead]];
        for (const [end, node, other, at, head] of ends) {
            if (!node || !other) continue;
            const key = `${node.id} ${Math.round(at.x)} ${Math.round(at.y)}`;
            if (!meets.has(key)) meets.set(key, []);
            meets.get(key).push({ view: views.get(id), end, box: node.anchorRect || node.rect, other: other.rect, at, head: !!head && head !== 'none' });
        }
    }
    for (const ends of meets.values()) {
        const free = ends.filter(({ view }) => view.routing === 'auto');
        if (ends.length < 2 || !free.length || !ends.some(({ head }) => head)) continue;
        const { box, at } = ends[0];
        const side = anchorAt(box, at)?.side;
        if (!side) continue;
        const upright = side === 'left' || side === 'right';
        const middleOf = (rect) => (upright ? rect.y + rect.h / 2 : rect.x + rect.w / 2);
        free.sort((a, b) => middleOf(a.other) - middleOf(b.other));
        const [size, met] = upright ? [box.h, at.y - box.y] : [box.w, at.x - box.x];
        const step = Math.min(APART, size / (ends.length + 1));
        const straight = free.length < ends.length;
        const before = straight ? free.filter(({ other }) => middleOf(other) < middleOf(box)).length : (free.length - 1) / 2;
        free.forEach(({ view, end }, i) => {
            const place = met + step * (i - before + (straight && i >= before ? 1 : 0));
            view[end] = { side, t: clamp(place, step / 2, size - step / 2) / size };
        });
    }
}

/** A text that would lie on the edge of a shape its line runs close to is written on the other side of the line. */
function turnTexts(measured, views) {
    const { nodes, edges } = measured();
    const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
    const blocked = (text) => nodes.some(({ rect, isContainer }) => !apart(rect, text) && !(isContainer && inside(text, rect)));
    for (const { id, points, labels } of edges) {
        const text = labels.find(({ key }) => key === 'name')?.bounds;
        if (!text || !blocked(text)) continue;
        const { point } = polylineMidpoint(points);
        const [dx, dy] = [2 * (point.x - text.x - text.w / 2), 2 * (point.y - text.y - text.h / 2)];
        if (!blocked({ ...text, x: text.x + dx, y: text.y + dy })) views.get(id).labels = { name: { dx, dy } };
    }
}

/**
 * The last touch for the lines of a diagram whose nodes stand in their cells.
 * @param {number} options.budget how much may be spent on the search for ways past the names (counted as in untangle of build.js)
 * @returns {number} how much it took
 */
export function tidyLines(doc, diagramId, { notation, rules, measurer, budget }) {
    const views = new Map(getDiagram(doc, diagramId).edges.map((view) => [view.ref, view]));
    const measured = () => layoutDiagram(doc, diagramId, { notation, rules, measurer, showFrame: false });
    const work = pastNames(measured, views, measurer, budget);
    spreadEnds(measured, views);
    const again = pastNames(measured, views, measurer, budget - work);                       // a line that was moved may meet a name
    turnTexts(measured, views);
    return work + again;
}
