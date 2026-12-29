/**
 * xy.js — the chart of bars, lines and areas: the values of one or more series over categories, on one axis.
 *
 * The bars of a category stand side by side, or on each other (chart.isStacked); a bar is as long as its value, so with
 * bars or areas the axis always has the zero on it. chart.isHorizontal turns the whole: the categories stand below each
 * other and the bars run to the right. Where a series has no value there is a gap, also in its line. The names of the
 * categories wrap; when there is no room for all of them, every second one is written, every third …
 *
 * Both directions are drawn by the same steps: `along` is a distance on the axis of the categories, `up` one on the axis
 * of the values, both from the corner where the axes begin (at() makes a point of them).
 */
import { numberText, beforeAlong } from './common.js';
import { boundsOfPoints, offsetPolyline } from '../geometry.js';
import { listOf, seriesOf, axisOf, washOf, dotOp, valuesToBegin, widestWord, onPlate, roomKeeper, legendOf, joinOutlines, behindItem, stepAmong } from './plot.js';

const GAP = 2;              // of ground between two bars
const ROUND = 4;            // the corners at the end of a bar
const REACH = 6;            // how far beside a line it can still be clicked
const MANY = 1500;          // so many numbers are never written: there is no room for them
const small = { size: -1 };

export function layoutXy(chart) {
    const { settings, config, origin } = chart;
    const { length = 300, room = [420, 960], bar = 24, dot = 4, nameWidth = 150 } = config;
    const flat = settings.isHorizontal === true;
    const stacked = settings.isStacked === true;
    const series = seriesOf(chart);
    const bars = series.filter((s) => s.type === 'bar');
    const areas = series.filter((s) => s.type === 'area');
    const names = listOf(settings.categories);
    const count = series.reduce((n, s) => Math.max(n, s.values.length), names.length);
    const line = chart.measure('0').h;

    // ── from where to where a value reaches: from the zero, or from the end of what it stands on ──
    const outer = { above: [], below: [] };         // the last bar of a stack, on either side of the zero
    for (const group of [bars, areas]) {
        const sums = { above: [], below: [] };
        group.forEach((s, slot) => {
            s.slot = slot;
            s.spans = Array.from({ length: count }, (_, i) => {
                const value = s.values[i] ?? null;
                if (value === null) return null;
                const side = value < 0 && s.type === 'bar' ? 'below' : 'above';     // (bars grow from the zero to both sides)
                const from = stacked ? sums[side][i] ?? 0 : 0;
                sums[side][i] = from + value;
                if (s.type === 'bar') outer[side][i] = s;
                return [from, from + value];
            });
        });
    }
    const measured = series.flatMap((s) => (s.spans ? s.spans.flatMap((span) => span || []) : s.values));
    const axis = axisOf(measured, { min: settings.min, max: settings.max, zero: bars.length + areas.length > 0 });

    // ── how much of its axis a category gets, and a bar of it ──
    const written = settings.values === true && series.reduce((n, s) => n + s.values.length, 0) <= MANY ? (value) => numberText(value, Math.max(2, axis.digits)) : null;
    const digit = chart.measure('0', small);
    const numberWidth = written ? digit.w * bars.reduce((n, s) => s.values.reduce((m, value) => Math.max(m, written(value).length), n), 0) : 0;
    const slots = stacked ? Math.min(1, bars.length) : bars.length;
    const wanted = Math.max(bar + GAP, written && !stacked && !flat ? numberWidth + 4 : 0);      // a bar with its number above it
    const beside = !written || !stacked || !bars.length ? 0 : flat ? digit.h + 2 : numberWidth + 6;     // the numbers of a stack stand beside it
    const nameSizes = names.map((name) => chart.measure(name, { width: flat ? nameWidth : 0 }));
    const nameRoom = nameSizes.reduce((n, size) => Math.max(n, flat ? size.h + 8 : Math.min(110, size.w) + 14), 0);
    const cluster = slots * wanted + beside;
    const natural = Math.max(slots ? cluster + Math.max(16, cluster * 0.4) : 56, nameRoom);
    const [least, most] = flat ? [Math.min(120, room[0]), room[1]] : room;
    const extent = Math.max(Math.min(most, Math.max(least, count * natural)), count * (slots * 4 + 3));
    const band = extent / Math.max(1, count);
    const pitch = Math.min(wanted, (band * 0.86) / Math.max(1, slots));
    const thick = Math.max(1, Math.min(bar, pitch - (pitch >= 8 ? GAP : 1)));
    const spare = band * 0.94 >= thick + beside ? beside : 0;
    /** Where the bar of a series begins along the axis, in the category i. */
    const barAt = (s, i) => i * band + (stacked ? (band - thick - spare) / 2 : (band - slots * pitch) / 2 + s.slot * pitch + (pitch - thick) / 2);

    // ── what stands around the chart: the list of the series, the titles of the axes, their ticks ──
    const tickSizes = axis.ticks.map((tick) => chart.measure(tick.text, small));
    const tickWidth = Math.max(0, ...tickSizes.map((size) => size.w));
    const sideWidth = flat ? Math.min(nameWidth, nameSizes.reduce((n, size) => Math.max(n, size.w), names.length ? 0 : tickWidth)) : tickWidth;
    const plot = { x: origin.x + sideWidth + 8, y: origin.y, w: flat ? room[0] : extent, h: flat ? extent : length };
    const across = plot.x + plot.w - origin.x;
    const [sideTitle, bottomTitle] = (flat ? [settings.xTitle, settings.yTitle] : [settings.yTitle, settings.xTitle]).map((title) => String(title ?? '').trim());
    const back = [];
    const named = series.filter((s) => s.name);
    // one series alone is named by the axis of its values, unless that has a title of its own
    const alone = series.length === 1 && named.length && [undefined, '', series[0].name].includes(settings.yTitle) && settings.legend !== true ? series[0] : null;
    let legend = null;
    if (named.length && !alone && settings.legend !== false) {
        legend = legendOf(chart, series.map((s) => ({ id: s.id, name: s.name, swatch: (x, y, w) => swatch(chart, s, x, y, w) })), { x: origin.x, y: plot.y, width: across });
        plot.y += legend.bounds.h + 12;
    }
    let aloneAt = null;
    const title = (text, box) => {
        const set = chart.text(text, { ...box, valign: 'top', bold: true });
        back.push(...set.ops);
        return set;
    };
    const aside = !flat && alone ? alone.name : sideTitle;
    if (aside) {
        const set = title(aside, { x: origin.x, y: plot.y, w: across, align: 'left' });
        if (alone && !flat) aloneAt = set.rect;
        plot.y += set.h + 6;
    }
    plot.y += flat ? 2 : written ? digit.h + 6 : digit.h / 2 + 2;       // (a number may stand on a bar that reaches the top)
    const at = (along, high) => (flat ? { x: plot.x + high, y: plot.y + along } : { x: plot.x + along, y: plot.y + plot.h - high });
    const reach = flat ? plot.w : plot.h;
    const up = (value) => axis.at(value) * reach;

    // ── the grid: a hairline at every tick, a stronger one where the bars begin ──
    const rule = (high, stroke) => { const a = at(0, high), b = at(extent, high); back.push({ op: 'line', x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke, lineWidth: 1 }); };
    const spacing = axis.ticks.length > 1 ? Math.abs(up(axis.ticks[1].value) - up(axis.ticks[0].value)) : reach;
    const every = Math.max(1, Math.ceil((flat ? tickWidth + 8 : digit.h) / Math.max(1, spacing)));
    axis.ticks.forEach((tick, i) => {
        rule(up(tick.value), '--cl-border');
        if (i % every) return;
        const p = at(0, up(tick.value));
        back.push(...chart.text(tick.text, flat ? { x: p.x, y: plot.y + plot.h + 6, valign: 'top', ...small } : { x: plot.x - 8, y: p.y, align: 'right', ...small }).ops);
    });
    const base = up(0);
    rule(base, '--cl-text-secondary');

    // ── the names of the categories: at the middle of the bars (the numbers of a stack stand beside it) ──
    const middleOf = (i) => (i + 0.5) * band - spare / 2;
    const nameOf = (i) => (names.length ? names[i] ?? '' : String(i + 1));
    /** Those that are written when it is every `step`th one; categories without names are counted: 5, 10, 15 … */
    const shown = (step) => { const list = []; for (let i = names.length ? 0 : step - 1; i < count; i += step) list.push(i); return list; };
    const fits = (step) => {
        const width = step * band - 8;
        if (flat) return width >= line - 6;
        return width >= 110 || shown(step).every((i) => widestWord(chart, nameOf(i)) <= width && chart.measure(nameOf(i), { width }).lines <= 3);
    };
    let step = 1;
    while (step < count && !fits(step)) step = names.length ? step + 1 : step * (String(step)[0] === '2' ? 2.5 : 2);
    const texts = roomKeeper();
    let below = flat ? tickSizes[0]?.h ?? 0 : 0;
    for (const i of shown(step)) {
        const p = at(middleOf(i), 0);
        const width = step * band - 8;
        const set = chart.text(nameOf(i), flat
            ? { x: origin.x, y: p.y, w: sideWidth, align: 'right', maxLines: Math.max(1, Math.floor((step * band - 2) / line)) }
            : { x: p.x - width / 2, y: p.y + 8, w: width, valign: 'top', maxLines: 3 });
        back.push(...set.ops);
        if (set.rect) texts.add(set.rect);
        if (!flat) below = Math.max(below, set.h);
    }
    const foot = flat && alone ? alone.name : bottomTitle;
    if (foot) {
        const set = title(foot, { x: plot.x, y: plot.y + plot.h + below + 18, w: plot.w });
        if (alone && flat) aloneAt = set.rect;
    }

    // ── the series ──
    const parts = new Map();
    const bodies = roomKeeper();
    const dots = roomKeeper();
    const numbers = [];         // what is written at a value, and where it could stand: { value, spots: [size → box] }
    /** The box of a text that stands at a point beyond a height (side 1) or before it (-1). */
    const beyond = (along, high, side, distance) => (size) => {
        const p = at(along, high + side * distance);
        return flat ? { x: side > 0 ? p.x : p.x - size.w, y: p.y - size.h / 2, ...size } : { x: p.x - size.w / 2, y: side > 0 ? p.y - size.h : p.y, ...size };
    };
    for (const s of series) {
        const own = chart.mark(s.item);
        const ops = [];
        const outlines = [];
        if (s.type === 'bar') {
            s.spans.forEach((span, i) => {
                if (!span) return;
                const side = span[1] < span[0] ? -1 : 1;
                const end = up(span[1]);
                let from = up(span[0]);
                if (span[0] !== 0 && Math.abs(end - from) > GAP + 1) from += side * GAP;
                const a = barAt(s, i);
                const last = !stacked || outer[side < 0 ? 'below' : 'above'][i] === s;
                if (Math.abs(end - from) > 0.01) ops.push({ op: 'polygon', points: barShape(a, a + thick, from, end, last ? ROUND : 0).map(([along, high]) => at(along, high)), stroke: null, fill: own, lineWidth: 0 });
                bodies.add(boundsOfPoints([at(a, from), at(a + thick, end)]));
                // (a bar of nothing can be clicked all the same)
                const [low, high] = Math.abs(end - from) < 4 ? [Math.min(from, end) - 3, Math.max(from, end) + 3] : [from, end];
                outlines.push([at(a, low), at(a, high), at(a + thick, high), at(a + thick, low)]);
                const middle = (from + end) / 2;
                const next = (size) => {
                    const p = at(a + thick, middle);
                    return flat ? { x: p.x - size.w / 2, y: p.y + 1, ...size } : { x: p.x + 4, y: p.y - size.h / 2, ...size };
                };
                // beyond the end of the bar, or where something else is there, just inside
                const ending = (way, distance) => beyond(a + thick / 2, end, way, distance);
                if (written) numbers.push({ value: s.values[i], spots: stacked ? [next] : [ending(side, flat ? 5 : 2), ending(-side, 6)], bar: true });
            });
        } else {
            const pieces = [];
            for (let i = 0; i < count; i += 1) {
                const value = s.spans ? s.spans[i]?.[1] ?? null : s.values[i] ?? null;
                if (value === null) continue;
                const point = { ...at((i + 0.5) * band, up(value)), i, foot: s.spans ? at((i + 0.5) * band, up(s.spans[i][0])) : null };
                if (i && pieces.length && pieces[pieces.length - 1].at(-1).i === i - 1) pieces[pieces.length - 1].push(point); else pieces.push([point]);
                if (written) {
                    // on the side its own line bends away from
                    const beforeIt = s.values[i - 1] ?? s.values[i], afterIt = s.values[i + 1] ?? s.values[i];
                    const side = s.values[i] * 2 >= beforeIt + afterIt ? 1 : -1;
                    numbers.push({ value: s.values[i], spots: [side, -side].map((way) => beyond((i + 0.5) * band, up(value), way, dot + 4)) });
                }
            }
            for (const piece of pieces) {
                const points = piece.map(({ x, y }) => ({ x, y }));
                const single = points.length === 1;
                if (s.type === 'area' && !single) {
                    const outline = [...points, ...piece.map((p) => p.foot).reverse()];
                    back.push({ op: 'polygon', points: outline, ...washOf(chart, s.item, stacked ? 1 : areas.length) });
                    if (!bars.length) outlines.push(outline);
                }
                if (!single) ops.push({ op: 'polyline', points, stroke: own, lineWidth: 2 });
                if (single) outlines.push(squareAt(points[0], dot + 3));
                else if (s.type === 'line' || bars.length) outlines.push([...offsetPolyline(points, REACH), ...offsetPolyline(points, -REACH).reverse()]);
                if (single || (s.type === 'line' && band >= dot * 2 + 6)) for (const p of points) { ops.push(dotOp(chart, p, dot, own)); dots.add(boundsOfPoints(squareAt(p, dot))); }
            }
        }
        const label = legend?.rects.get(s.id) || (s === alone ? aloneAt : null) || undefined;
        ops.push(...(legend?.ops.get(s.id) || []));
        if (outlines.length) {
            const polygon = joinOutlines(outlines);
            // lines lie over bars, whatever the order is; so does the edge of an area, whose wash is on the ground
            parts.set(s.id, { rect: boundsOfPoints(polygon), polygon, ops, label, behind: s.type === 'bar' || (s.type === 'area' && !bars.length) });
        } else if (label) parts.set(s.id, { rect: { ...label }, ops, label });
    }

    // ── the numbers: over everything, each where it touches no other ──
    const front = [];
    for (const { value, spots, bar: ofBar } of numbers) {
        const text = written(value);
        const size = chart.measure(text, small);
        const boxes = spots.map((spot) => spot({ w: size.w, h: size.h }));
        const free = boxes.filter((box) => texts.clear({ ...box, x: box.x - 3, w: box.w + 6 }) && dots.clear(box));
        // on a bar only when there is no other place, and not on the one beside the bar it belongs to
        const box = free.find((one) => bodies.clear(one)) || free.find((one) => (ofBar ? one === boxes[1] && one.w <= thick : one.w + 6 <= band));
        if (!box) continue;
        texts.add(box);
        front.push(...onPlate(chart, chart.text(text, { ...box, valign: 'top', ...small })));
    }

    // ── places in the order ──
    const groupOf = (type) => (type === 'bar' || (stacked && type === 'area') ? series.filter((s) => s.type === type) : null);
    const place = (p, { id }) => {
        const own = series.find((s) => s.id === id) || null;
        const begin = own ? {} : valuesToBegin(axis, count);
        if (legend?.holds(p)) return { before: legend.before(p, id), ...begin };
        const group = (groupOf(own ? own.type : 'bar') || []).filter((s) => s !== own);
        // a line has no place among the others but the one in the list: it keeps it
        if (!group.length) return { before: own ? behindItem(series, id) : null, ...begin };
        const along = flat ? p.y - plot.y : p.x - plot.x;
        const high = flat ? p.x - plot.x : plot.y + plot.h - p.y;
        const i = Math.max(0, Math.min(count - 1, Math.floor(along / band)));
        let before;
        if (stacked) {
            const side = high < base ? -1 : 1;
            before = beforeAlong(group.filter((s) => s.spans[i] && (s.spans[i][1] < s.spans[i][0] ? -1 : 1) === side), side * high, (s) => side * (up(s.spans[i][0]) + up(s.spans[i][1])) / 2);
        } else before = beforeAlong(group, along, (s) => barAt(s, i) + thick / 2);
        return { before: before ?? behindItem(series, group.at(-1).id, id), ...begin };
    };
    const nudge = (id, dx, dy) => {
        const group = groupOf(series.find((s) => s.id === id)?.type);
        return stepAmong(group || series, series, id, group && stacked && !flat ? dx - dy : dx + dy);
    };
    return { parts, back, front, bounds: plot, place, nudge };
}

/** The outline of a bar as [along, up] pairs, round at the end away from where it begins. */
function barShape(a0, a1, from, end, round) {
    const side = end < from ? -1 : 1;
    const r = Math.min(round, (a1 - a0) / 2, Math.abs(end - from));
    const corner = (centre, start) => Array.from({ length: r > 0 ? 5 : 1 }, (_, i) => {
        const angle = start - (i * Math.PI) / 8;
        return r > 0 ? [centre + r * Math.cos(angle), end - side * r + side * r * Math.sin(angle)] : [centre, end];
    });
    return [[a0, from], ...corner(a0 + r, Math.PI), ...corner(a1 - r, Math.PI / 2), [a1, from]];
}

const squareAt = (p, r) => [{ x: p.x - r, y: p.y - r }, { x: p.x + r, y: p.y - r }, { x: p.x + r, y: p.y + r }, { x: p.x - r, y: p.y + r }];

/** The mark of a series in the list: what it is drawn with. */
function swatch(chart, s, x, y, w) {
    const own = chart.mark(s.item);
    if (s.type === 'line') return [{ op: 'line', x1: x, y1: y, x2: x + w, y2: y, stroke: own, lineWidth: 2 }, dotOp(chart, { x: x + w / 2, y }, 3, own)];
    if (s.type === 'area') return [{ op: 'rect', x: x + 1, y: y - 5, w: w - 2, h: 10, ...washOf(chart, s.item) }, { op: 'line', x1: x + 1, y1: y - 5, x2: x + w - 1, y2: y - 5, stroke: own, lineWidth: 2 }];
    return [{ op: 'roundRect', x: x + 1, y: y - 6, w: 12, h: 12, radius: 3, stroke: null, fill: own, lineWidth: 0 }];
}
