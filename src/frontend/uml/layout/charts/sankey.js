/**
 * sankey.js — the Sankey diagram: how much flows from where to where. A node is a bar as high as what comes in or what
 * goes out (the larger of the two); a flow (relation sankeyFlow) is a ribbon as thick as its value, in the colour of the
 * node it comes from. A flow without a value counts as 1.
 *
 * Columns  A node stands as many columns from the left as the longest way to it has flows. A flow that closes a loop
 *          does not count for that: it is led back to its target below everything else.
 * Order    The nodes of a column stand in the order of the diagram, unless another order lets less cross: each node is
 *          put to the middle of what it is joined to, to and fro through the columns, and the best order seen is kept.
 *          A flow over several columns has a place of its own in each of them, so it runs between the bars.
 */
import { arc, ease } from './common.js';
import { boundsOfPoints, pointAtLength, polylineLength } from '../geometry.js';
import { numberOf, amount, widestWord, onPlate, roomKeeper, joinOutlines, behindItem, stepAmong } from './plot.js';

const SWEEPS = 10;
const CROSSING = 4000;      // places kept free for flows that pass through a column; with more of them they run straight
const BEND = 6;             // the inner radius of the turns of a flow that leads back
const LINES = 6;            // a name longer than this many lines is cut

const sumOf = (list) => list.reduce((sum, flow) => sum + flow.value, 0);

export function layoutSankey(chart) {
    const { config, origin, settings } = chart;
    const { height = 300, bar = 14, column = 150, gap = 12, nameWidth = 150 } = config;
    const line = chart.measure('0').h;
    const nodes = chart.of('sankeyNode').map((item, index) => ({ id: item.id, item, index, into: [], out: [], column: 0 }));
    const nodeOf = new Map(nodes.map((node) => [node.id, node]));
    const flows = [];
    for (const { id, kind, relation, source, target, view } of chart.relations) {
        if (kind !== 'sankeyFlow' || !nodeOf.has(source) || !nodeOf.has(target)) continue;
        const given = numberOf(relation.flowValue) > 0;
        const flow = { id, relation, view, source: nodeOf.get(source), target: nodeOf.get(target), given, value: given ? numberOf(relation.flowValue) : 1, back: false };
        flow.source.out.push(flow);
        flow.target.into.push(flow);
        flows.push(flow);
    }
    findLoops(nodes);
    const columns = columnsOf(nodes, flows);

    // ── how thick a flow is and how high a node: the fullest column has the height of the chart ──
    const fullest = Math.max(1, ...columns.map((boxes) => boxes.filter((box) => box.node).length));
    const most = Math.max(...columns.map((boxes) => boxes.reduce((sum, box) => sum + (box.node ? Math.max(sumOf(box.node.into), sumOf(box.node.out)) : box.flow.value), 0)), 0);
    const full = Math.min(height, fullest * 80);
    for (const flow of flows) flow.thick = Math.max(1, (flow.value / most) * full);
    const thickness = (list) => list.reduce((sum, flow) => sum + flow.thick, 0);
    const last = columns.length - 1;
    const between = Math.max(60, Math.min(column, 2400 / Math.max(1, last)));        // from one column to the next
    for (const boxes of columns) {
        for (const box of boxes) {
            const { node } = box;
            if (!node) { box.high = box.slot = box.flow.thick; continue; }
            node.total = Math.max(sumOf(node.into), sumOf(node.out));
            node.name = [String(node.item.element.name ?? '').trim(), settings.values === true && node.total ? `(${amount(node.total)})` : ''].filter(Boolean).join(' ');
            // (names stand beside the first and the last column, and between the others)
            node.wrap = node.column === 0 || node.column === last ? Math.max(nameWidth, Math.min(nameWidth * 2, widestWord(chart, node.name))) : Math.min(nameWidth, between - 14);
            node.high = box.high = node.total ? Math.max(3, thickness(node.into), thickness(node.out)) : line;
            box.slot = Math.max(box.high, chart.measure(node.name, { width: node.wrap, maxLines: LINES }).h);
        }
    }
    order(columns, gap);
    settle(columns, gap);

    // ── flows that lead back: lanes below everything, the shortest way nearest to it ──
    const top = Math.min(0, ...columns.flatMap((boxes) => boxes.slice(0, 1).map((box) => box.y)));
    let lane = Math.max(line, ...columns.flatMap((boxes) => boxes.slice(-1).map((box) => box.y + box.slot))) + 16;
    const loops = flows.filter((flow) => flow.back).sort((a, b) => (a.source.column - a.target.column) - (b.source.column - b.target.column));
    const outside = { right: columns.map(() => 0), left: columns.map(() => 0) };      // what they take beside a column
    for (const flow of loops) {
        flow.lane = lane + flow.thick / 2;
        lane += flow.thick + 8;
        const reach = (side, at) => { const from = outside[side][at]; outside[side][at] = Math.max(from + flow.thick + 6, flow.thick + BEND); return Math.max(from + flow.thick / 2 + 6, flow.thick / 2 + BEND); };
        flow.right = reach('right', flow.source.column);
        flow.left = reach('left', flow.target.column);
    }

    // ── where things are ──
    const leading = last > 0 ? nodes.reduce((w, node) => (node.column === 0 && node.name ? Math.max(w, chart.measure(node.name, { width: node.wrap, maxLines: LINES }).w + 8) : w), 0) : 0;
    const xs = [origin.x + leading + outside.left[0]];
    for (let c = 1; c <= last; c += 1) xs.push(xs[c - 1] + bar + Math.max(between, outside.right[c - 1] + outside.left[c] + 50));
    const dy = origin.y - top;
    for (const boxes of columns) {
        for (const box of boxes) {
            box.x = xs[box.column];
            box.top = box.y + dy + (box.slot - box.high) / 2;
            if (box.node) Object.assign(box.node, { x: box.x, y: box.top });
        }
    }
    // The ends of the flows at a node: from its top downwards in the order of what is at their other ends. Those that lead
    // back are at its bottom, the one with the lowest lane furthest up: it runs around the others.
    const level = (box) => box.top + box.high / 2;
    const attach = (node, list, end, side, other) => {
        let y = node.y;
        for (const flow of list.filter((f) => !f.back).sort((a, b) => level(other(a)) - level(other(b)) || a[side].index - b[side].index)) { flow[end] = y + flow.thick / 2; y += flow.thick; }
        y = node.y + node.high;
        for (const flow of list.filter((f) => f.back).sort((a, b) => a.lane - b.lane)) { flow[end] = y - flow.thick / 2; y -= flow.thick; }
    };
    for (const node of nodes) {
        attach(node, node.out, 'from', 'target', (flow) => flow.way[1]);
        attach(node, node.into, 'to', 'source', (flow) => flow.way.at(-2));
    }

    // ── the flows ──
    const links = new Map();
    for (const flow of flows) {
        const start = { x: flow.source.x + bar, y: flow.from };
        const end = { x: flow.target.x, y: flow.to };
        // (d = that far beside the middle of the ribbon)
        const line = flow.back ? (d) => ledBack(flow, start, end, flow.lane + dy, d) : (d) => ledOn(flow, start, end, bar, d);
        flow.points = line(0);
        const polygon = [...line(-flow.thick / 2), ...line(flow.thick / 2).reverse()];
        // (its edges are drawn only when they are given a width)
        const { stroke, lineWidth } = { ...flow.relation.style, ...flow.view?.style };
        const colour = stroke || chart.mark(flow.source.item);
        links.set(flow.id, {
            points: flow.points, polygon, label: false,
            ops: [{ op: 'polygon', points: polygon, stroke: lineWidth > 0 ? colour : null, fill: colour, fillAlpha: chart.notation.charts?.wash ?? 0.28, lineWidth: lineWidth > 0 ? lineWidth : 0 }],
        });
    }

    // ── the nodes, and over everything the names and the amounts ──
    const parts = new Map();
    const front = [];
    const texts = roomKeeper();
    for (const node of nodes) {
        const rect = { x: node.x, y: node.y, w: bar, h: node.high };
        // the first ones are named on their left, the others on their right, beside what leads back from there
        const leftwards = last > 0 && node.column === 0;
        const x = leftwards ? node.x - 8 - outside.left[0] - node.wrap : node.x + bar + 6 + (node.column === last ? outside.right[last] : 0);
        const text = chart.text(node.name, { x, y: node.y + node.high / 2, w: node.wrap, align: leftwards ? 'right' : 'left', maxLines: LINES });
        texts.add(rect);
        if (text.rect) texts.add(text.rect);
        front.push(...(node.column > 0 && node.column < last ? onPlate(chart, text) : text.ops));
        parts.set(node.id, {
            rect, label: text.rect || undefined,
            // (a bar may be very low: its name belongs to it)
            polygon: joinOutlines([aroundBox(rect, !leftwards), ...(text.rect ? [aroundBox(text.rect, leftwards)] : [])]),
            ops: [{ op: 'rect', ...rect, stroke: null, fill: chart.mark(node.item), lineWidth: 0 }],
        });
    }
    for (const flow of [...flows].sort((a, b) => b.thick - a.thick)) {
        const value = [String(flow.relation.name ?? '').trim(), flow.given ? amount(flow.value) : ''].filter(Boolean).join(' ');
        const size = chart.measure(value, { size: -1 });
        if (!size.w) continue;
        const length = polylineLength(flow.points);
        // in the middle of its way, or further on when another text is there
        const box = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74].map((part) => pointAtLength(flow.points, length * part).point)
            .map((p) => ({ x: p.x - size.w / 2, y: p.y - size.h / 2, w: size.w, h: size.h })).find((r) => texts.clear({ ...r, x: r.x - 3, w: r.w + 6 }));
        if (!box) continue;
        texts.add(box);
        const text = chart.text(value, { ...box, valign: 'top', size: -1 });
        front.push(...(flow.thick >= size.h ? text.ops : onPlate(chart, text)));
    }

    // ── places in the order ──
    const lists = columns.map((boxes) => boxes.filter((box) => box.node).map((box) => box.node));
    return {
        parts, links, front, back: [],
        bounds: links.size ? boundsOfPoints(flows.flatMap((flow) => boundsPoints(links.get(flow.id).polygon))) : null,
        place: (p, { id }) => {
            const c = xs.reduce((best, x, i) => (Math.abs(x + bar / 2 - p.x) < Math.abs(xs[best] + bar / 2 - p.x) ? i : best), 0);
            const list = (lists[c] || []).filter((node) => node.id !== id);
            const next = list.find((node) => node.y + node.high / 2 > p.y);
            return { before: next?.id ?? (list.length ? behindItem(chart.items, list.at(-1).id, id) : null) };
        },
        nudge: (id, dx, dy) => (dy ? stepAmong(lists[nodeOf.get(id).column], chart.items, id, dy) : null),
    };
}

/** The outline of a box, from the middle of its right or its left side round to it again. */
function aroundBox({ x, y, w, h }, fromRight) {
    const [near, far] = fromRight ? [x + w, x] : [x, x + w];
    return [{ x: near, y: y + h / 2 }, { x: near, y }, { x: far, y }, { x: far, y: y + h }, { x: near, y: y + h }];
}

const boundsPoints = (points) => { const r = boundsOfPoints(points); return [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y + r.h }]; };

/** Marks the flows that close a loop (flow.back): followed without them, no way leads back to where it began. */
function findLoops(nodes) {
    const seen = new Map();          // 1 = on the way that is being followed, 2 = done
    for (const start of [...nodes.filter((node) => !node.into.length), ...nodes]) {
        if (seen.has(start)) continue;
        const way = [{ node: start, next: 0 }];
        seen.set(start, 1);
        while (way.length) {
            const at = way[way.length - 1];
            const flow = at.node.out[at.next];
            at.next += 1;
            if (!flow) { seen.set(at.node, 2); way.pop(); }
            else if (seen.get(flow.target) === 1) flow.back = true;
            else if (!seen.has(flow.target)) { seen.set(flow.target, 1); way.push({ node: flow.target, next: 0 }); }
        }
    }
}

/**
 * The columns, from left to right: lists of boxes { column, index, node | flow, before, after }. A box is a node or the
 * place of a flow that passes through; before / after = [{ box, value }] what it is joined to in the columns beside it.
 * Every flow gets its `way`: the boxes it leads through.
 */
function columnsOf(nodes, flows) {
    const open = new Map(nodes.map((node) => [node, node.into.filter((flow) => !flow.back).length]));
    const ready = nodes.filter((node) => !open.get(node));
    for (let i = 0; i < ready.length; i += 1) {
        for (const { back, target } of ready[i].out) {
            if (back) continue;
            target.column = Math.max(target.column, ready[i].column + 1);
            open.set(target, open.get(target) - 1);
            if (!open.get(target)) ready.push(target);
        }
    }
    const columns = Array.from({ length: nodes.reduce((n, node) => Math.max(n, node.column + 1), 1) }, () => []);
    const boxOf = new Map();
    const make = (box) => { const made = { ...box, before: [], after: [] }; columns[box.column].push(made); return made; };
    for (const node of nodes) boxOf.set(node, make({ column: node.column, index: node.index, node }));
    const onward = flows.filter((flow) => !flow.back);
    const passing = onward.reduce((n, flow) => n + flow.target.column - flow.source.column - 1, 0) <= CROSSING;
    for (const flow of flows) {
        const way = [boxOf.get(flow.source)];
        if (!flow.back && passing) for (let c = flow.source.column + 1; c < flow.target.column; c += 1) way.push(make({ column: c, index: flow.target.index, flow }));
        way.push(boxOf.get(flow.target));
        flow.way = way;
        if (!flow.back) for (let i = 1; i < way.length; i += 1) { way[i - 1].after.push({ box: way[i], value: flow.value }); way[i].before.push({ box: way[i - 1], value: flow.value }); }
    }
    for (const boxes of columns) boxes.sort((a, b) => a.index - b.index);
    return columns;
}

const middle = (box) => box.y + box.slot / 2;
/** Where a box would stand level with what it is joined to on a side; where it is, when that is nothing. */
function wishOf(box, side) {
    let sum = 0, weight = 0;
    for (const { box: other, value } of box[side]) { sum += middle(other) * value; weight += value; }
    return weight > 0 ? sum / weight : middle(box);
}

/** The order of the boxes in each column. Changes `columns`: the order with the least crossings that was seen. */
function order(columns, gap) {
    const stack = (boxes) => {
        let y = -(boxes.reduce((sum, box) => sum + box.slot + gap, 0) - gap) / 2;
        boxes.forEach((box, i) => { box.y = y; box.at = i; y += box.slot + gap; });
    };
    const sweep = (boxes, side) => {
        const wish = new Map(boxes.map((box) => [box, Math.round(wishOf(box, side))]));
        boxes.sort((a, b) => wish.get(a) - wish.get(b) || a.index - b.index);
        stack(boxes);
    };
    columns.forEach(stack);
    let best = { crossed: crossings(columns), order: columns.map((boxes) => [...boxes]) };
    for (let round = 0; round < SWEEPS && best.crossed > 0; round += 1) {
        if (round % 2) for (let c = columns.length - 2; c >= 0; c -= 1) sweep(columns[c], 'after');
        else for (let c = 1; c < columns.length; c += 1) sweep(columns[c], 'before');
        const crossed = crossings(columns);
        if (crossed < best.crossed * (1 - 1e-9)) best = { crossed, order: columns.map((boxes) => [...boxes]) };
    }
    best.order.forEach((boxes, c) => { columns[c] = boxes; stack(boxes); });
}

/** How much crosses between the columns: for every two flows that cross, the product of what they carry. */
function crossings(columns) {
    let crossed = 0;
    for (let c = 0; c + 1 < columns.length; c += 1) {
        // what arrives at the places of the next column so far, from the boxes further up (a tree of sums, by place)
        const size = columns[c + 1].length;
        const sums = new Array(size + 1).fill(0);
        let all = 0;
        for (const { after } of columns[c]) {
            for (const { box, value } of after) {
                let above = 0;
                for (let i = box.at + 1; i > 0; i -= i & -i) above += sums[i];
                crossed += value * Math.max(0, all - above);
            }
            for (const { box, value } of after) {
                all += value;
                for (let i = box.at + 1; i <= size; i += i & -i) sums[i] += value;
            }
        }
    }
    return crossed;
}

/** The heights: every box as near as the others let it to the middle of what it is joined to, in the order they have. */
function settle(columns, gap) {
    const place = (boxes, side) => {
        // the nearest places that keep the order: boxes that would meet stand together, around the mean of their wishes
        const groups = [];
        let offset = 0;
        for (const box of boxes) {
            const weight = box.high + 1;
            let group = { boxes: [{ box, offset }], sum: (wishOf(box, side) - box.slot / 2 - offset) * weight, weight };
            offset += box.slot + gap;
            while (groups.length && groups.at(-1).sum / groups.at(-1).weight >= group.sum / group.weight) {
                const above = groups.pop();
                above.boxes.push(...group.boxes);
                group = { boxes: above.boxes, sum: above.sum + group.sum, weight: above.weight + group.weight };
            }
            groups.push(group);
        }
        for (const group of groups) for (const { box, offset: down } of group.boxes) box.y = group.sum / group.weight + down;
    };
    for (let round = 0; round < 6; round += 1) {
        for (let c = 1; c < columns.length; c += 1) place(columns[c], 'before');
        for (let c = columns.length - 2; c >= 0; c -= 1) place(columns[c], 'after');
    }
}

/** The way of a flow to a later column: a curve from box to box, level where it passes a column. */
function ledOn(flow, start, end, bar, d) {
    const points = [];
    let from = { x: start.x, y: start.y + d };
    for (const box of flow.way.slice(1, -1)) {
        const y = box.top + box.high / 2 + d;
        points.push(...ease(from, { x: box.x, y }));
        from = { x: box.x + bar, y };
    }
    return [...points, ...ease(from, { x: end.x, y: end.y + d })];
}

/** The way of a flow that leads back: out to the right, down, along its lane, up and into its target from the left. */
function ledBack(flow, start, end, lane, d) {
    const r = flow.thick / 2 + BEND;
    const right = start.x + flow.right - r, left = end.x - flow.left + r;
    const turn = (x, y, quarter) => arc(x, y, r + d, (quarter * Math.PI) / 2, ((quarter + 1) * Math.PI) / 2);
    return [
        { x: start.x, y: start.y - d }, ...turn(right, start.y + r, -1), ...turn(right, lane - r, 0),
        ...turn(left, lane - r, 1), ...turn(left, end.y + r, 2), { x: end.x, y: end.y - d },
    ];
}
