/**
 * render-plan.js — LayoutResult → RenderPlan: a flat list of drawing ops plus hit regions.
 * Pure data; the painter (Canvas) and tests consume it. Colours are theme tokens (or user hex).
 *
 * Ops:
 *   rect      { x,y,w,h, stroke, fill, lineWidth, dash? }
 *   roundRect { x,y,w,h, radius, stroke, fill, lineWidth }
 *   ellipse   { cx,cy,rx,ry, stroke, fill, lineWidth, dash? }
 *   line      { x1,y1,x2,y2, stroke, lineWidth, dash? }
 *   polyline  { points, stroke, lineWidth, dash? }
 *   polygon   { points, stroke, fill, lineWidth }
 *   path      { d (path data, local coords), x, y, rotate, scale, stroke, fill, lineWidth }
 *             with sx, sy (a custom shape stretched to its node): the outline is scaled by sx / sy, the pen is not
 *   text      { x, y, text, font:{size,bold,italic,mono}, color, align, baseline:'top', underline, rotate? }
 *             rotate = turned by so many radians around (x, y): the name of a lane that runs upwards
 *   whatever is filled may name a fillAlpha (0…1): the fill is that much of a wash, the outline is not
 * Hits: { kind:'node'|'edge', id, shape:'rect'|'polyline'|'polygon', …, locked? } — locked = on a locked layer
 *
 * Drawing order: frame, sequence / timing parts, the ground of a chart, then layer by layer (bottom first) the nodes
 * of a layer and the edges of that layer, and what a chart draws over everything. Within a layer the layout's order
 * holds (containers behind what they hold).
 */
import { emitNode, socketPath } from './shapes.js';
import { emitSequence } from './sequence.js';
import { emitTiming } from './timing.js';
import { arrowheadOp } from './arrowheads.js';
import { emitGantt } from './gantt.js';
import { offsetPolyline, diamondPoints } from '../layout/geometry.js';

function emitEdge(edge, { notation }) {
    const ops = [];
    const hits = [];
    const { style } = edge;
    const s = { stroke: style.stroke, lineWidth: edge.lineWidth };
    if (edge.halves) {
        // Chen relationship: each half of the line on its own — double where participation is total — and over
        // the middle the diamond with the name (double when it identifies a weak entity)
        for (const half of edge.halves) {
            if (half.points.length < 2) continue;
            if (half.double) {
                ops.push({ op: 'polyline', points: offsetPolyline(half.points, half.gap / 2), ...s, id: edge.id, participation: 'total' });
                ops.push({ op: 'polyline', points: offsetPolyline(half.points, -half.gap / 2), ...s, participation: 'total' });
            } else ops.push({ op: 'polyline', points: half.points, ...s, id: edge.id, participation: 'partial' });
        }
        const d = edge.diamond;
        ops.push({ op: 'polygon', points: diamondPoints(d.rect), ...s, fill: style.fill, diamond: edge.id });
        if (d.double) ops.push({ op: 'polygon', points: diamondPoints(d.inner), ...s, fill: null, identifying: edge.id });
        if (d.text) ops.push({ op: 'text', x: d.rect.x + d.rect.w / 2, y: d.textY, text: d.text, font: d.font, color: style.text, align: 'center', baseline: 'top', underline: false, diamondLabel: edge.id });
    } else if (edge.ops) {
        // a relation of a chart that is an area, not a line (a flow as wide as its value)
        edge.ops.forEach((op, i) => ops.push(i === 0 ? { ...op, id: edge.id } : op));
    } else {
        for (const points of edge.segments || [edge.drawPoints]) {
            ops.push({ op: 'polyline', points, ...s, dash: edge.dash, id: edge.id, ...(edge.interrupting ? { interrupting: true, join: 'miter' } : {}) });
        }
    }
    // logic circuit: a dot where the wires of one output part
    for (const at of edge.junctions?.points || []) {
        ops.push({ op: 'ellipse', cx: at.x, cy: at.y, rx: edge.junctions.radius, ry: edge.junctions.radius, ...s, fill: style.stroke, junction: edge.id });
    }
    if (edge.connector) {
        // assembly: the requiring end's socket cups the provider's ball
        const c = edge.connector;
        ops.push({ op: 'path', d: socketPath(c.socketRadius), x: c.center.x, y: c.center.y, rotate: c.angle, ...s, fill: null, join: 'round', glyph: 'socket', connector: edge.id });
        ops.push({ op: 'ellipse', cx: c.center.x, cy: c.center.y, rx: c.ballRadius, ry: c.ballRadius, ...s, fill: style.fill, glyph: 'ball', connector: edge.id });
    }
    if (edge.sourceHead && edge.sourceHead !== 'none') {
        const head = arrowheadOp(edge.sourceHead, edge.points[0], edge.sourceAngle, { notation, style, lineWidth: edge.lineWidth });
        if (head) ops.push(head);
    }
    if (edge.targetHead && edge.targetHead !== 'none') {
        const head = arrowheadOp(edge.targetHead, edge.points[edge.points.length - 1], edge.targetAngle, { notation, style, lineWidth: edge.lineWidth });
        if (head) ops.push(head);
    }
    for (const q of edge.qualifiers) {
        ops.push({ op: 'rect', x: q.rect.x, y: q.rect.y, w: q.rect.w, h: q.rect.h, ...s, fill: style.fill, qualifier: edge.id });
        ops.push({ op: 'text', x: q.rect.x + q.rect.w / 2, y: q.textY, text: q.text, font: q.font, color: style.text, align: 'center', baseline: 'top', underline: false });
    }
    if (edge.classLink) {
        ops.push({ op: 'polyline', points: edge.classLink.points, ...s, dash: edge.classLink.dash, associationClassLink: edge.id });
    }
    // an association that is an entity of its own: its class box (name, attributes, operations)
    if (edge.classBox) for (const op of emitNode(edge.classBox)) ops.push({ ...op, classBox: edge.id });
    for (const l of edge.labels) {
        ops.push({ op: 'text', x: l.x, y: l.y, text: l.text, font: l.font, color: style.text, align: l.align, baseline: 'top', underline: false, labelKey: l.key, edgeId: edge.id });
        if (l.pointer) ops.push({ op: 'polygon', points: l.pointer, fill: style.text, stroke: null, lineWidth: 0, reading: edge.id });
    }
    // communication diagram: numbered messages with a small direction arrow each
    for (const m of edge.messages) {
        const a = m.arrow;
        const dx = (Math.cos(a.angle) * a.length) / 2, dy = (Math.sin(a.angle) * a.length) / 2;
        const tip = { x: a.cx + dx, y: a.cy + dy };
        ops.push({ op: 'polyline', points: [{ x: a.cx - dx, y: a.cy - dy }, tip], stroke: style.stroke, lineWidth: 1, ...(a.dash.length ? { dash: a.dash } : {}), messageArrow: m.id });
        const head = arrowheadOp(a.head, tip, a.angle, { notation, style, lineWidth: 1 });
        if (head) ops.push({ ...head, scale: 0.6 });
        ops.push({ op: 'text', x: m.x, y: m.y, text: m.text, font: m.font, color: style.text, align: m.align, baseline: 'top', underline: false, messageLabel: m.id });
        hits.push({ kind: 'node', id: m.id, elementKind: 'message', name: m.text, shape: 'rect', x: m.bounds.x, y: m.bounds.y, w: m.bounds.w, h: m.bounds.h });
    }
    return { ops, hits };
}

function emitFrame(frame, style) {
    const { rect: r, tab } = frame;
    return [
        { op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, stroke: style.stroke, fill: null, lineWidth: frame.lineWidth, frame: true },
        {
            op: 'polygon',
            points: [
                { x: tab.x, y: tab.y }, { x: tab.x + tab.w, y: tab.y }, { x: tab.x + tab.w, y: tab.y + tab.h - tab.cut },
                { x: tab.x + tab.w - tab.cut, y: tab.y + tab.h }, { x: tab.x, y: tab.y + tab.h },
            ],
            stroke: style.stroke, fill: null, lineWidth: frame.lineWidth, frame: true,
        },
        { op: 'text', x: tab.x + tab.padding, y: tab.y + tab.padding / 2, text: tab.text, font: tab.font, color: style.text, align: 'left', baseline: 'top', underline: false, frame: true },
    ];
}

export function buildRenderPlan(layout, { notation }) {
    const ops = [];
    const hits = [];
    if (layout.frame) ops.push(...emitFrame(layout.frame, layout.style));
    if (layout.sequence) {
        const seq = emitSequence(layout.sequence, { notation, style: layout.style });
        ops.push(...seq.ops);
        hits.push(...seq.hits);
    }
    if (layout.timing) {
        const timing = emitTiming(layout.timing, { notation, style: layout.style });
        ops.push(...timing.ops);
        hits.push(...timing.hits);
    }
    if (layout.gantt) {
        // the calendar and the names behind the bars
        const background = emitGantt(layout.gantt, { style: layout.style });
        ops.push(...background.ops);
        hits.push(...background.hits);
    }
    if (layout.chart) ops.push(...layout.chart.back);
    const layers = [...new Set([...layout.nodes, ...layout.edges].map((item) => item.layer ?? 0))].sort((a, b) => a - b);
    const addNodes = (layer, over) => {
        for (const node of layout.nodes) {
            if ((node.layer ?? 0) !== layer || !!node.spec?.over !== over) continue;
            const locked = node.locked ? { locked: true } : {};
            ops.push(...emitNode(node));
            const box = { x: node.rect.x, y: node.rect.y, w: node.rect.w, h: node.rect.h };
            hits.push({ kind: 'node', id: node.id, elementKind: node.kind, name: node.element.name ?? '', ...(node.polygon ? { shape: 'polygon', points: node.polygon } : { shape: 'rect' }), ...box, ...locked });
            // what is drawn around a node belongs to it: clicking an attribute ellipse picks its entity
            for (const b of node.content.satellites ? node.extraBounds : []) {
                hits.push({ kind: 'node', id: node.id, elementKind: node.kind, name: node.element.name ?? '', shape: 'rect', x: b.x, y: b.y, w: b.w, h: b.h, part: 'attribute', ...locked });
            }
        }
    };
    for (const layer of layers.length ? layers : [0]) {
        addNodes(layer, false);
        for (const edge of layout.edges) {
            if ((edge.layer ?? 0) !== layer) continue;
            const locked = edge.locked ? { locked: true } : {};
            const e = emitEdge(edge, { notation });
            ops.push(...e.ops);
            const way = edge.polygon ? { shape: 'polygon', points: edge.polygon } : { shape: 'polyline', points: edge.points, tolerance: 6 };
            hits.push({ kind: 'edge', id: edge.id, relationKind: edge.kind, name: edge.relation.name ?? '', ...way, ...locked });
            if (edge.diamond) {
                const r = edge.diamond.rect;
                hits.push({ kind: 'edge', id: edge.id, relationKind: edge.kind, name: edge.relation.name ?? '', shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, part: 'diamond', ...locked });
            }
            if (edge.classBox) {
                const r = edge.classBox.rect;
                hits.push({ kind: 'edge', id: edge.id, relationKind: edge.kind, name: edge.relation.name ?? '', shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, part: 'classBox', ...locked });
            }
            hits.push(...e.hits);
        }
        addNodes(layer, true);           // the dot that lines end in lies over them: a click on it means the dot
    }
    if (layout.chart) ops.push(...layout.chart.front);
    return { ops, hits, bounds: layout.bounds, frame: layout.frame, style: layout.style };
}
