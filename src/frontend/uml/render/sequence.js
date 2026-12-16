/**
 * sequence.js — sequence-diagram layout (layout/sequence-layout.js) → drawing ops and hit regions.
 * Draw order: lifeline tails, execution bars, fragment frames, interaction uses, heads, destroy marks,
 * state invariants, messages (so message lines and labels are never covered).
 */
import { arrowheadOp } from './arrowheads.js';
import { stickFigureOps, tabPoints } from './shapes.js';

function labelOp(l, color, extra = {}) {
    return { op: 'text', x: l.x, y: l.y, text: l.text, font: l.font, color, align: l.align || 'left', baseline: 'top', underline: false, ...extra };
}

export function emitSequence(seq, { notation, style }) {
    const ops = [];
    const hits = [];
    const { stroke, fill, text, lineWidth } = style;
    const dashed = notation.lineStyles?.dashed || [6, 4];

    // 1. lifeline tails
    for (const l of seq.lifelines) {
        ops.push({ op: 'line', x1: l.cx, y1: l.tailTop, x2: l.cx, y2: l.tailBottom, stroke, lineWidth, dash: seq.tailDash, lifelineTail: l.id });
    }
    // 2. execution specifications
    for (const e of seq.executions) {
        ops.push({ op: 'rect', x: e.x, y: e.y, w: e.w, h: e.h, stroke, fill, lineWidth, execution: e.lifelineId });
    }
    // 3. combined fragments (outer first)
    for (const f of seq.fragments) {
        const r = f.rect;
        if (f.coregion) {
            // coregion: square brackets that open towards each other on the lifeline
            const arm = 7;
            const top = [{ x: r.x, y: r.y + arm }, { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + arm }];
            const bottom = top.map((p) => ({ x: p.x, y: r.y + r.h - (p.y - r.y) }));
            ops.push({ op: 'polyline', points: top, stroke, lineWidth, join: 'miter', coregion: f.id });
            ops.push({ op: 'polyline', points: bottom, stroke, lineWidth, join: 'miter', coregion: f.id });
            hits.push({ kind: 'node', id: f.id, elementKind: 'fragment', name: 'coregion', shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h });
            continue;
        }
        ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, stroke, fill: null, lineWidth, fragment: f.id });
        ops.push({ op: 'polygon', points: tabPoints(r.x, r.y, f.tab), stroke, fill, lineWidth, fragmentTab: f.id });
        ops.push({ op: 'text', x: r.x + f.tab.padding, y: r.y + f.tab.padding / 2, text: f.tab.text, font: f.tab.font, color: text, align: 'left', baseline: 'top', underline: false, fragmentOperator: f.id });
        for (const s of f.separators) {
            ops.push({ op: 'line', x1: r.x, y1: s.y, x2: r.x + r.w, y2: s.y, stroke, lineWidth, dash: dashed, operandSeparator: f.id });
        }
        for (const g of f.guards) ops.push(labelOp(g, text, { guard: f.id }));
        hits.push({ kind: 'node', id: f.id, elementKind: 'fragment', name: f.operator || '', shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h });
    }
    // 4. interaction uses (opaque: they cover the lifelines they span)
    for (const u of seq.interactionUses) {
        const r = u.rect;
        ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, stroke, fill, lineWidth, interactionUse: u.id });
        ops.push({ op: 'polygon', points: tabPoints(r.x, r.y, u.tab), stroke, fill, lineWidth });
        ops.push({ op: 'text', x: r.x + u.tab.padding, y: r.y + u.tab.padding / 2, text: u.tab.text, font: u.tab.font, color: text, align: 'left', baseline: 'top', underline: false });
        ops.push(labelOp(u.name, text));
        hits.push({ kind: 'node', id: u.id, elementKind: 'interactionUse', name: u.name.text, shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h });
    }
    // 5. lifeline heads and destroy marks
    for (const l of seq.lifelines) {
        if (l.isActor) {
            ops.push(...stickFigureOps(l.figureRect, style, l.id));
        } else {
            const r = l.headRect;
            ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, stroke, fill, lineWidth, id: l.id, lifelineHead: true });
        }
        ops.push(labelOp(l.label, text, { lifelineLabel: l.id }));
        if (l.destroy) {
            const d = l.destroy, k = d.size / 2;
            ops.push({ op: 'line', x1: d.x - k, y1: d.y - k, x2: d.x + k, y2: d.y + k, stroke, lineWidth, destroy: l.id });
            ops.push({ op: 'line', x1: d.x - k, y1: d.y + k, x2: d.x + k, y2: d.y - k, stroke, lineWidth, destroy: l.id });
        }
        const r = l.headRect;
        hits.push({ kind: 'node', id: l.id, elementKind: 'lifeline', name: l.text, shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h });
    }
    // 6. state invariants
    for (const v of seq.invariants) {
        const r = v.rect;
        ops.push({ op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: r.h / 2, stroke, fill, lineWidth, invariant: v.id });
        ops.push(labelOp(v.label, text));
        hits.push({ kind: 'node', id: v.id, elementKind: 'stateInvariant', name: v.label.text, shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h });
    }
    for (const c of seq.continuations || []) {
        const r = c.rect;
        ops.push({ op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: r.h / 2, stroke, fill, lineWidth, continuation: c.id });
        ops.push(labelOp(c.label, text));
        hits.push({ kind: 'node', id: c.id, elementKind: 'continuation', name: c.label.text, shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h });
    }
    // 7. messages
    for (const m of seq.messages) {
        ops.push({ op: 'polyline', points: m.drawPoints, stroke, lineWidth, dash: m.dash, id: m.id, message: m.messageKind });
        if (m.sourceHead !== 'none') {
            const head = arrowheadOp(m.sourceHead, m.points[0], m.sourceAngle, { notation, style, lineWidth });
            if (head) ops.push(head);
        }
        if (m.targetHead !== 'none') {
            const head = arrowheadOp(m.targetHead, m.points[m.points.length - 1], m.targetAngle, { notation, style, lineWidth });
            if (head) ops.push(head);
        }
        if (m.label) ops.push(labelOp(m.label, text, { messageLabel: m.id }));
        if (m.constraint) ops.push(labelOp(m.constraint, text, { timeConstraint: m.id }));
        hits.push({ kind: 'node', id: m.id, elementKind: 'message', name: m.label?.text ?? '', shape: 'polyline', points: m.points, tolerance: 6 });
    }
    // 8. duration constraints: witness ticks, a double-headed dimension line and the constraint text
    for (const d of seq.durations || []) {
        for (const t of d.ticks) ops.push({ op: 'line', x1: t.x1, y1: t.y, x2: t.x2, y2: t.y, stroke, lineWidth: 1, durationTick: d.id });
        ops.push({ op: 'line', x1: d.x, y1: d.y1, x2: d.x, y2: d.y2, stroke, lineWidth: 1, duration: d.id });
        for (const [point, angle] of [[{ x: d.x, y: d.y1 }, -Math.PI / 2], [{ x: d.x, y: d.y2 }, Math.PI / 2]]) {
            const head = arrowheadOp('open', point, angle, { notation, style, lineWidth: 1 });
            if (head) ops.push({ ...head, scale: 0.7 });
        }
        if (d.label) ops.push(labelOp(d.label, text, { durationLabel: d.id }));
        const r = d.rect;
        hits.push({ kind: 'node', id: d.id, elementKind: 'durationConstraint', name: d.label?.text ?? '', shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h });
    }
    return { ops, hits };
}
