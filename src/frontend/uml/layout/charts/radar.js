/**
 * radar.js — the radar chart: one axis for each of chart.categories, all from the middle outwards on one scale, and a
 * closed line for each series. The first axis points up, the others follow clockwise.
 *
 * chart.isPolygonGrid draws the rings as polygons instead of circles. A series that has no value on an axis is open
 * there. The chart grows with the number of its axes until their names are clear of each other; when there are still too
 * many, every second one is named, every third …
 */
import { polar } from './common.js';
import { boundsOfPoints, unionRects } from '../geometry.js';
import { listOf, seriesOf, axisOf, washOf, dotOp, valuesToBegin, onPlate, overlap, legendOf, joinOutlines, behindItem, stepAmong } from './plot.js';

const TURN = Math.PI * 2;
const TOP = -Math.PI / 2;
const LARGEST = 420;        // the radius the chart grows to before names are left out

export function layoutRadar(chart) {
    const { settings, config, origin } = chart;
    const { radius: least = 150, dot = 4, nameWidth = 130 } = config;
    const series = seriesOf(chart);
    const names = listOf(settings.categories);
    const count = series.reduce((n, s) => Math.max(n, s.values.length), names.length);
    const measured = series.flatMap((s) => s.values);
    // (from the zero, as long as nothing lies below it: a line twice as far out is twice as much)
    const axis = axisOf(measured, { min: settings.min, max: settings.max, zero: settings.min === undefined });
    const angleOf = (i) => TOP + (i * TURN) / Math.max(1, count);

    // ── the names around it: as large as it takes to keep them apart ──
    const around = (radius, step) => Array.from({ length: Math.ceil(count / step) }, (_, k) => {
        const i = k * step;
        const p = polar(0, 0, radius + 10, angleOf(i));
        const size = chart.measure(names.length ? names[i] ?? '' : String(i + 1), { width: nameWidth });
        const side = Math.abs(p.x) < 1 ? 0 : Math.sign(p.x);
        // beside its axis, and the lower the further down
        const y = p.y + ((p.y / (radius + 10)) - 1) * (size.h / 2);
        return { i, side, rect: { x: side > 0 ? p.x : side < 0 ? p.x - size.w : p.x - size.w / 2, y, w: size.w, h: size.h } };
    });
    const apart = (list) => list.every((name, k) => {
        const next = list[(k + 1) % list.length];
        return next === name || !overlap({ ...name.rect, x: name.rect.x - 3, w: name.rect.w + 6 }, next.rect);
    });
    let radius = least;
    let step = 1;
    while (!apart(around(radius, step))) { if (radius < LARGEST) radius += 30; else step += 1; if (step > count) break; }
    const labels = around(radius, step);
    const extent = unionRects([{ x: -radius, y: -radius, w: radius * 2, h: radius * 2 }, ...labels.map((name) => name.rect)]);
    const cx = origin.x - extent.x;
    const cy = origin.y - extent.y;
    const at = (i, value) => polar(cx, cy, axis.at(value) * radius, angleOf(i));

    // ── the ground: rings (the outermost one is always there), axes, names ──
    const back = [];
    const front = [];
    for (const r of new Set([...axis.ticks.map((tick) => axis.at(tick.value) * radius), radius])) {
        if (r < 0.5) continue;
        back.push(settings.isPolygonGrid === true && count > 2
            ? { op: 'polygon', points: Array.from({ length: count }, (_, i) => polar(cx, cy, r, angleOf(i))), stroke: '--cl-border', fill: null, lineWidth: 1 }
            : { op: 'ellipse', cx, cy, rx: r, ry: r, stroke: '--cl-border', fill: null, lineWidth: 1 });
    }
    for (const tick of axis.ticks) front.push(...onPlate(chart, chart.text(tick.text, { x: cx - 5, y: cy - axis.at(tick.value) * radius, align: 'right', size: -2 })));
    for (let i = 0; i < count; i += 1) {
        const end = polar(cx, cy, radius, angleOf(i));
        back.push({ op: 'line', x1: cx, y1: cy, x2: end.x, y2: end.y, stroke: '--cl-border', lineWidth: 1 });
    }
    for (const { i, side, rect } of labels) {
        back.push(...chart.text(names.length ? names[i] ?? '' : String(i + 1), { ...rect, x: rect.x + cx, y: rect.y + cy, w: rect.w + 1, align: side > 0 ? 'left' : side < 0 ? 'right' : 'center' }).ops);
    }

    // ── the list of the series, beside it: the only place their names have ──
    let legend = null;
    if (settings.legend !== false && series.some((s) => s.name)) {
        const width = series.reduce((w, s) => Math.max(w, chart.measure(s.name, { width: 180, maxLines: 2 }).w), 0) + 40;
        const columns = Math.ceil((series.length * (chart.measure('0').h + 5)) / Math.max(1, extent.h));
        const swatch = (s) => (x, y, w) => [{ op: 'line', x1: x, y1: y, x2: x + w, y2: y, stroke: chart.mark(s.item), lineWidth: 2 }, dotOp(chart, { x: x + w / 2, y }, 3, chart.mark(s.item))];
        legend = legendOf(chart, series.map((s) => ({ id: s.id, name: s.name, swatch: swatch(s) })), { x: origin.x + extent.w + 28, y: origin.y, width: width * columns, cell: width, nameWidth: 180 });
    }

    // ── the series ──
    const parts = new Map();
    for (const s of series) {
        const own = chart.mark(s.item);
        const has = (i) => (s.values[i] ?? null) !== null;
        const ops = [];
        const outlines = [];
        // the pieces between the axes without a value; with a value on every axis there is one, and it is closed
        const present = Array.from({ length: count }, (_, i) => i).filter(has);
        const closed = present.length === count && count > 2;
        const pieces = [];
        for (const i of present) { if (has(i - 1) && pieces.length) pieces.at(-1).push(i); else pieces.push([i]); }
        // (the last piece goes on over the first axis)
        if (!closed && pieces.length > 1 && has(0) && has(count - 1)) pieces[0].unshift(...pieces.pop());
        for (const piece of pieces) {
            const points = piece.map((i) => at(i, s.values[i]));
            const outline = closed ? points : [{ x: cx, y: cy }, ...points];
            if (outline.length > 2) {
                back.push({ op: 'polygon', points: outline, ...washOf(chart, s.item, series.length) });     // (below the lines of all)
                outlines.push(outline);
            }
            if (points.length > 1) ops.push({ op: closed ? 'polygon' : 'polyline', points, stroke: own, fill: null, lineWidth: 2 });
        }
        for (const i of present) {
            const p = at(i, s.values[i]);
            // (many axes: the dots would hide the line)
            if ((TURN * radius) / count > dot * 4 || present.length < 3) ops.push(dotOp(chart, p, dot, own));
            if (!outlines.length || !pieces.some((piece) => piece.length > 1 && piece.includes(i))) outlines.push([{ x: p.x - 7, y: p.y - 7 }, { x: p.x + 7, y: p.y - 7 }, { x: p.x + 7, y: p.y + 7 }, { x: p.x - 7, y: p.y + 7 }]);
        }
        const label = legend?.rects.get(s.id);
        ops.push(...(legend?.ops.get(s.id) || []));
        if (outlines.length) {
            const polygon = joinOutlines(outlines);
            parts.set(s.id, { rect: boundsOfPoints(polygon), polygon, ops, label, behind: true });     // (the smaller one lies on top)
        } else if (label) parts.set(s.id, { rect: { ...label }, ops, label });
    }
    return {
        parts, back, front, bounds: { x: cx - radius, y: cy - radius, w: radius * 2, h: radius * 2 },
        // the series lie on each other: their order is the one of the list, and dropping one on the chart leaves it there
        place: (p, { id }) => ({
            before: legend?.holds(p) ? legend.before(p, id) : series.some((s) => s.id === id) ? behindItem(series, id) : null,
            ...(id ? {} : valuesToBegin(axis, count)),
        }),
        nudge: (id, dx, dy) => stepAmong(series, series, id, dx + dy),
    };
}
