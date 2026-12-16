/**
 * timing.js — timing-diagram layout (layout/timing-layout.js) → drawing ops and hit regions.
 * Each lifeline is a band: name and state names in the label column, a stepped state line in the plot,
 * and a shared time axis with ticks underneath.
 */
import { arrowheadOp } from './arrowheads.js';

function labelOp(l, color, extra = {}) {
    return { op: 'text', x: l.x, y: l.y, text: l.text, font: l.font, color, align: l.align || 'left', baseline: 'top', underline: false, ...extra };
}

export function emitTiming(timing, { notation, style }) {
    const ops = [];
    const hits = [];
    const { stroke, fill, text, lineWidth } = style;
    const dotted = notation.lineStyles?.dotted || [2, 3];

    for (const row of timing.rows) {
        const r = row.rect;
        ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, stroke, fill, lineWidth, id: row.id, timingRow: true });
        ops.push({ op: 'line', x1: timing.plot.x, y1: r.y, x2: timing.plot.x, y2: r.y + r.h, stroke, lineWidth: 1 });
        ops.push(labelOp(row.name, text, { lifelineLabel: row.id }));
        for (const s of row.states) {
            ops.push(labelOp(s, text, { stateLabel: true }));
            ops.push({ op: 'line', x1: timing.plot.x, y1: s.lineY, x2: timing.plot.x + timing.plot.w, y2: s.lineY, stroke, lineWidth: 0.5, dash: dotted, stateGuide: true });
        }
        if (row.value) {
            // general value lifeline: two edges that cross at every change, the value between the crossings
            ops.push({ op: 'polyline', points: row.value.upper, stroke, lineWidth, join: 'miter', id: row.timeline?.id, valueLine: row.id });
            ops.push({ op: 'polyline', points: row.value.lower, stroke, lineWidth, join: 'miter', valueLine: row.id });
            for (const l of row.value.labels) ops.push(labelOp(l, text, { valueLabel: true }));
        } else {
            ops.push({ op: 'polyline', points: row.points, stroke, lineWidth: lineWidth + 0.5, id: row.timeline?.id, stateLine: row.id });
        }
        for (const e of row.events) ops.push(labelOp(e, text, { eventLabel: true }));
        hits.push({ kind: 'node', id: row.id, elementKind: 'lifeline', name: row.name.text, shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h });
        if (row.timeline && row.value) {
            const b = row.value.band;
            hits.push({ kind: 'node', id: row.timeline.id, elementKind: 'timeline', name: row.name.text, shape: 'rect', x: b.x, y: b.y, w: b.w, h: b.h });
        } else if (row.timeline) {
            hits.push({ kind: 'node', id: row.timeline.id, elementKind: 'timeline', name: row.name.text, shape: 'polyline', points: row.points, tolerance: 6 });
        }
    }

    const a = timing.axis;
    ops.push({ op: 'line', x1: a.x1, y1: a.y, x2: a.x2, y2: a.y, stroke, lineWidth, timeAxis: true });
    for (const t of a.ticks) {
        ops.push({ op: 'line', x1: t.x, y1: a.y, x2: t.x, y2: a.y + a.tick, stroke, lineWidth: 1, tick: true });
        ops.push(labelOp(t.label, text, { tickLabel: true }));
    }

    for (const m of timing.messages) {
        ops.push({ op: 'polyline', points: m.points, stroke, lineWidth, id: m.id, message: 'timing' });
        const head = arrowheadOp('open', m.points[1], m.angle, { notation, style, lineWidth });
        if (head) ops.push(head);
        if (m.label) ops.push(labelOp(m.label, text, { messageLabel: m.id }));
        hits.push({ kind: 'node', id: m.id, elementKind: 'message', name: m.label?.text ?? '', shape: 'polyline', points: m.points, tolerance: 6 });
    }
    for (const d of timing.durations || []) {
        ops.push({ op: 'line', x1: d.x1, y1: d.y, x2: d.x2, y2: d.y, stroke, lineWidth: 1, duration: d.id });
        for (const x of [d.x1, d.x2]) ops.push({ op: 'line', x1: x, y1: d.y - 4, x2: x, y2: d.y + 4, stroke, lineWidth: 1, durationTick: d.id });
        for (const [point, angle] of [[{ x: d.x1, y: d.y }, Math.PI], [{ x: d.x2, y: d.y }, 0]]) {
            const head = arrowheadOp('open', point, angle, { notation, style, lineWidth: 1 });
            if (head) ops.push({ ...head, scale: 0.7 });
        }
        if (d.label) ops.push(labelOp(d.label, text, { durationLabel: d.id }));
        const r = d.rect;
        hits.push({ kind: 'node', id: d.id, elementKind: 'durationConstraint', name: d.label?.text ?? '', shape: 'rect', x: r.x, y: r.y, w: r.w, h: r.h });
    }
    return { ops, hits };
}
