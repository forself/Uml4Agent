/**
 * timing-layout.js — semantic layout of a timing diagram (UML 2.0). Pure, no DOM.
 *
 * Time runs left to right along diagram.timeAxis { start, end, step, unit, pixelsPerUnit }.
 * Each lifeline listed in diagram.lifelines is a row; its `timeline` element (covered: [lifeline]) lists the
 * possible `states` and the `changes` [{ time, state, event }], drawn as a stepped state line — or, with
 * `display: "value"`, as a general value lifeline: one band whose two edges cross at every change, the value
 * written between the crossings.
 * Messages carrying `time` are drawn as vertical arrows between the two rows' state lines.
 * A duration constraint { covered, time, duration, condition } is a dimension line above its row's plot.
 * Spacing comes from notation.layout.timing.
 */
import { font } from './text.js';
import { unionRects, dedupePoints, segmentAngle } from './geometry.js';
import { formatInstanceName } from '../render/text-format.js';

const DEFAULTS = {
    originX: 40, originY: 50, labelWidth: 190, stateRowHeight: 26, rowPadding: 16, pixelsPerUnit: 40, axisHeight: 36, tick: 6,
    valueBandHeight: 22, valueSlant: 5, durationLift: 9,
};

function trimNumber(n) {
    return String(Math.round(n * 1000) / 1000);
}

export function layoutTiming(doc, diagram, { notation, style, measurer, index }) {
    const P = { ...DEFAULTS, ...(notation.layout?.timing || {}) };
    const axis = { start: 0, end: 10, step: 1, unit: '', ...(diagram.timeAxis || {}) };
    if (!(axis.end > axis.start)) axis.end = axis.start + 10;
    if (!(axis.step > 0)) axis.step = 1;
    const ppu = axis.pixelsPerUnit ?? P.pixelsPerUnit;
    const base = font(style.fontSize);
    const bold = font(style.fontSize, { bold: true });
    const lh = measurer.lineHeight(base);
    const plotX = P.originX + P.labelWidth;
    const plotW = (axis.end - axis.start) * ppu;
    const xOf = (t) => plotX + (Math.min(Math.max(t, axis.start), axis.end) - axis.start) * ppu;
    const timelines = doc.model.elements.filter((e) => e.kind === 'timeline');

    const rows = [];
    let y = P.originY;
    for (const view of diagram.lifelines || []) {
        const el = index.elements.get(view.ref);
        if (!el || el.kind !== 'lifeline') continue;
        const timeline = timelines.find((t) => (t.covered || []).includes(el.id)) || null;
        if (timeline?.display === 'value') {
            // general value lifeline: a band; its edges swap sides at each change, the value sits in between
            const h = P.valueBandHeight + P.rowPadding * 2;
            const cy = y + h / 2;
            const top = cy - P.valueBandHeight / 2, bottom = cy + P.valueBandHeight / 2;
            const all = (timeline.changes || []).slice().sort((a, b) => a.time - b.time);
            let current = String((timeline.states || [])[0] ?? '');
            for (const c of all) if (c.time <= axis.start) current = String(c.state);
            const inside = all.filter((c) => c.time > axis.start && c.time < axis.end);
            const upper = [{ x: plotX, y: top }];
            const lower = [{ x: plotX, y: bottom }];
            const segments = [];
            const events = [];
            let from = plotX;
            let flipped = false;
            for (const c of inside) {
                const x = xOf(c.time);
                const a = flipped ? bottom : top, b = flipped ? top : bottom;
                upper.push({ x: x - P.valueSlant, y: a }, { x: x + P.valueSlant, y: b });
                lower.push({ x: x - P.valueSlant, y: b }, { x: x + P.valueSlant, y: a });
                segments.push({ x1: from, x2: x, text: current });
                if (c.event) events.push({ text: String(c.event), font: base, x: x + 4, y: top - lh - 1, align: 'left' });
                current = String(c.state);
                from = x;
                flipped = !flipped;
            }
            upper.push({ x: plotX + plotW, y: flipped ? bottom : top });
            lower.push({ x: plotX + plotW, y: flipped ? top : bottom });
            segments.push({ x1: from, x2: plotX + plotW, text: current });
            rows.push({
                id: el.id, element: el, timeline,
                rect: { x: P.originX, y, w: P.labelWidth + plotW + 20, h },
                name: { text: formatInstanceName(el) || el.id, font: bold, x: P.originX + 8, y: y + 5, align: 'left' },
                states: [],
                points: [{ x: plotX, y: cy }, { x: plotX + plotW, y: cy }],
                events,
                value: {
                    band: { x: plotX, y: top, w: plotW, h: P.valueBandHeight }, upper, lower,
                    labels: segments.filter((s) => s.text && measurer.width(s.text, base) <= s.x2 - s.x1 - P.valueSlant * 2)
                        .map((s) => ({ text: s.text, font: base, x: (s.x1 + s.x2) / 2, y: cy - lh / 2, align: 'center' })),
                },
            });
            y += h;
            continue;
        }
        const states = timeline?.states?.length ? timeline.states.map(String) : [''];
        const h = states.length * P.stateRowHeight + P.rowPadding * 2;
        const stateY = new Map(states.map((s, i) => [s, y + P.rowPadding + i * P.stateRowHeight + P.stateRowHeight / 2]));
        const changes = (timeline?.changes || []).filter((c) => stateY.has(String(c.state))).slice().sort((a, b) => a.time - b.time);
        let cy = stateY.get(states[0]);
        const points = [{ x: plotX, y: cy }];
        const events = [];
        for (const c of changes) {
            const next = stateY.get(String(c.state));
            if (c.time <= axis.start) { cy = next; points[0] = { x: plotX, y: cy }; continue; }
            if (c.time > axis.end) break;
            const x = xOf(c.time);
            points.push({ x, y: cy });
            if (c.event) events.push({ text: String(c.event), font: base, x: x + 4, y: Math.min(cy, next) - lh - 1, align: 'left' });
            cy = next;
            points.push({ x, y: cy });
        }
        points.push({ x: plotX + plotW, y: cy });
        rows.push({
            id: el.id, element: el, timeline,
            rect: { x: P.originX, y, w: P.labelWidth + plotW + 20, h },
            name: { text: formatInstanceName(el) || el.id, font: bold, x: P.originX + 8, y: y + 5, align: 'left' },
            states: states.filter((s) => s !== '').map((s) => ({ text: s, font: base, x: plotX - 8, y: stateY.get(s) - lh / 2, align: 'right', lineY: stateY.get(s) })),
            points: dedupePoints(points),
            events,
        });
        y += h;
    }

    const axisY = y;
    const ticks = [];
    for (let t = axis.start; t <= axis.end + 1e-9; t += axis.step) {
        const x = xOf(t);
        ticks.push({ x, label: { text: `${trimNumber(t)}${axis.unit || ''}`, font: base, x, y: axisY + P.tick + 3, align: 'center' } });
    }

    const rowById = new Map(rows.map((r) => [r.id, r]));
    const lineYAt = (row, t) => {
        const x = xOf(t);
        let cy = row.points[0].y;
        for (let i = 1; i < row.points.length; i += 1) {
            if (row.points[i].x <= x + 1e-6) cy = row.points[i].y; else break;
        }
        return cy;
    };
    const messages = [];
    for (const el of doc.model.elements) {
        if (el.kind !== 'message' || typeof el.time !== 'number') continue;
        const from = rowById.get(el.source), to = rowById.get(el.target);
        if (!from || !to || from === to) continue;
        const x = xOf(el.time);
        const a = { x, y: lineYAt(from, el.time) };
        const b = { x, y: lineYAt(to, el.time) };
        const text = el.label ?? el.name ?? '';
        const tw = measurer.width(text, base);
        messages.push({
            id: el.id, element: el, points: [a, b], angle: segmentAngle(a, b),
            label: text ? { text, font: base, x: x + 6, y: (a.y + b.y) / 2 - lh / 2, align: 'left', bounds: { x: x + 6, y: (a.y + b.y) / 2 - lh / 2, w: tw, h: lh } } : null,
        });
    }

    // duration constraints: a dimension line in the top padding of the row, the constraint centred above it
    // (the space above the line is the bottom padding of the row before, so it never meets a state line or event)
    const durations = [];
    for (const el of doc.model.elements) {
        if (el.kind !== 'durationConstraint' || typeof el.time !== 'number' || typeof el.duration !== 'number') continue;
        const row = rowById.get((el.covered || []).find((id) => rowById.has(id)));
        if (!row || !(el.duration > 0)) continue;
        const x1 = xOf(el.time), x2 = xOf(el.time + el.duration);
        if (x2 - x1 < 4) continue;
        const yy = row.rect.y + P.durationLift;
        const text = String(el.condition ?? el.name ?? '');
        const tw = measurer.width(text, base);
        durations.push({
            id: el.id, element: el, lifelineId: row.id, x1, x2, y: yy,
            label: text ? { text, font: base, x: (x1 + x2) / 2, y: yy - lh - 3, align: 'center' } : null,
            rect: { x: Math.min(x1, (x1 + x2) / 2 - tw / 2), y: yy - (text ? lh + 3 : 4), w: Math.max(x2 - x1, tw), h: (text ? lh + 3 : 4) + 4 },
        });
    }

    const targets = new Map();
    const rects = [];
    for (const d of durations) { targets.set(d.id, { rect: d.rect }); rects.push(d.rect); }
    for (const r of rows) {
        targets.set(r.id, { rect: r.rect });
        if (r.timeline) targets.set(r.timeline.id, { rect: r.rect });
        rects.push(r.rect);
    }
    for (const m of messages) {
        targets.set(m.id, { point: { x: m.points[0].x, y: (m.points[0].y + m.points[1].y) / 2 } });
        if (m.label) rects.push(m.label.bounds);
    }
    rects.push({ x: plotX, y: axisY, w: plotW, h: P.axisHeight });
    return {
        rows, messages, durations,
        plot: { x: plotX, w: plotW },
        axis: { y: axisY, x1: plotX, x2: plotX + plotW, ticks, tick: P.tick },
        bounds: unionRects(rects),
        targets,
    };
}
