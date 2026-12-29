/**
 * plot.js — what the charts of numbers share (pure, no DOM): the numbers of a series and the axis they are measured on,
 * the list of what the colours mean, texts that keep clear of each other, places in the order of the items.
 */
import { niceScale, numberText } from './common.js';
import { expandRect, rectContains, unionRects } from '../geometry.js';

/** Far beyond what a chart is about. Numbers are cut there, so that a sum of them is always a number still. */
const HUGE = 1e100;
const SWATCH = 14;

/** A number as a chart can work with it, or null when there is none. */
export const numberOf = (value) => (Number.isFinite(value) ? Math.max(-HUGE, Math.min(HUGE, value)) : null);

/** A list of the document; an empty one when something else stands in its place (a file may be damaged). */
export const listOf = (value) => (Array.isArray(value) ? value : []);

/** An amount as it is written: two places behind the point, more for what is smaller than that. */
export const amount = (value) => numberText(value, Math.max(2, Math.min(12, 1 - Math.floor(Math.log10(Math.abs(value) || 1)))));

/** The series of a chart in their order: [{ id, item, name, type, values }], every value a number or null. */
export function seriesOf(chart) {
    return chart.of('series').map((item) => ({
        id: item.id, item, name: String(item.element.name ?? '').trim(), type: item.element.seriesType || 'bar',
        values: listOf(item.element.values).map(numberOf),
    }));
}

/**
 * The axis that numbers are measured on, in round steps. It begins at `min` and ends at `max` where they are given and
 * the numbers let it: nothing is drawn outside the chart. zero = it has the zero on it, whatever the numbers are.
 * @returns {{ ticks: { value, text }[], digits: number, at: (value) => number }}   digits = how many places behind the
 *          point it takes to tell the ticks apart; at = how far along the axis a value is, 0 … 1
 */
export function axisOf(values, { min, max, zero = false, count = 5 } = {}) {
    let lo = zero ? 0 : Infinity;
    let hi = zero ? 0 : -Infinity;
    for (const value of values) if (value !== null) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
    if (lo > hi) lo = hi = numberOf(min) ?? 0;
    const from = Math.min(lo, numberOf(min) ?? lo);
    const to = Math.max(hi, numberOf(max) ?? hi);
    const scale = niceScale(from, to, { count, fixedLo: from === numberOf(min), fixedHi: to === numberOf(max) });
    const span = scale.hi - scale.lo;
    const digits = Math.min(12, Math.max(0, 1 - Math.floor(Math.log10(scale.step))));
    return {
        digits,
        ticks: scale.ticks.map((value) => ({ value, text: numberText(value, digits) })),
        at: (value) => (span > 0 ? Math.max(0, Math.min(1, (value - scale.lo) / span)) : 0),
    };
}

/** The wash of an area that others lie on: always see-through, and the lighter the more of them there are. */
export function washOf(chart, item, layers = 1) {
    const { fill } = chart.paint(item);
    return { fill, fillAlpha: (chart.notation.charts?.wash ?? 0.28) * Math.min(1, 2 / layers), stroke: null, lineWidth: 0 };
}

/** A point of a line: a dot in a ring of the ground colour, so that it stands clear of the line and of what is behind it. */
export const dotOp = (chart, p, r, fill) => ({ op: 'ellipse', cx: p.x, cy: p.y, rx: r + 1, ry: r + 1, stroke: chart.style.background || '--cl-bg', fill, lineWidth: 2 });

/** What a new series begins with on a chart of `count` places: a number from the middle of its axis for each of them. */
export function valuesToBegin(axis, count) {
    return count ? { props: { values: new Array(count).fill(axis.ticks[axis.ticks.length >> 1]?.value ?? 1) } } : {};
}

/* ───────────────────────── texts ───────────────────────── */

/** How wide the widest word of a text is: narrower than that it would be broken in the middle. (Chinese breaks anywhere.) */
export function widestWord(chart, text, how) {
    const words = String(text ?? '').split(/\s+/).filter((word) => word && !/[\u2e80-\uffef]/.test(word));
    return words.reduce((width, word) => Math.max(width, chart.measure(word, how).w), 0);
}

/** A text (what chart.text gives) on a plate of the ground colour: it stays legible on lines and areas. */
export function onPlate(chart, text) {
    if (!text.rect) return [];
    return [{ op: 'rect', ...expandRect(text.rect, 1), stroke: null, fill: chart.style.background || '--cl-bg', fillAlpha: 0.8, lineWidth: 0 }, ...text.ops];
}

export const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Rects that keep clear of each other: clear(rect) = it touches none of those that were added. */
export function roomKeeper(cell = 80) {
    const all = [];
    const large = [];           // what covers too many cells to be entered in each of them (a font size without a limit)
    const cells = new Map();
    const cellsOf = (r) => {
        const [left, right, top, bottom] = [r.x, r.x + r.w, r.y, r.y + r.h].map((v) => Math.floor(v / cell));
        if (!((right - left + 1) * (bottom - top + 1) <= 400)) return null;
        const keys = [];
        for (let i = left; i <= right; i += 1) for (let j = top; j <= bottom; j += 1) keys.push(`${i} ${j}`);
        return keys;
    };
    return {
        add: (r) => {
            const keys = cellsOf(r);
            all.push(r);
            if (!keys) large.push(r);
            else for (const key of keys) { if (cells.has(key)) cells.get(key).push(r); else cells.set(key, [r]); }
        },
        clear: (r) => {
            const keys = cellsOf(r);
            const touches = (other) => overlap(r, other);
            return !(keys ? large.some(touches) || keys.some((key) => cells.get(key)?.some(touches)) : all.some(touches));
        },
    };
}

/**
 * The list of what the colours mean: a mark and a name for each entry, in rows as wide as `width`. With a `cell` every
 * entry is as wide as that: the list stands in columns.
 * @param {{ id, name, swatch: (x, y) => object[] }[]} entries   swatch = its mark: SWATCH wide from x, around the height y
 * @returns {{ ops: Map, rects: Map, bounds: object|null, holds: (p) => boolean, before: (p, id) => string|null }}
 *          ops / rects = the drawing of an entry and where its name stands, by id; before = what the entry `id` (null: a
 *          new one) goes before when it is dropped at p: on another entry it takes the place of that one, whichever way
 *          it came, else it goes between the two that p lies between
 */
export function legendOf(chart, entries, { x, y, width, cell = 0, nameWidth = 220 }) {
    const line = chart.measure('0').h;
    const ops = new Map();
    const rects = new Map();
    const boxes = [];
    let at = { x, y, h: line };
    for (const entry of entries) {
        const size = chart.measure(entry.name, { width: nameWidth, maxLines: 2 });
        const w = SWATCH + 6 + size.w;
        if (at.x > x && at.x + w > x + width) at = { x, y: at.y + at.h + 5, h: line };
        const text = chart.text(entry.name, { x: at.x + SWATCH + 6, y: at.y, w: nameWidth, align: 'left', valign: 'top', maxLines: 2 });
        ops.set(entry.id, [...entry.swatch(at.x, at.y + line / 2, SWATCH), ...text.ops]);
        rects.set(entry.id, text.rect || { x: at.x + SWATCH + 6, y: at.y, w: 1, h: line });
        at.h = Math.max(at.h, size.h);
        boxes.push({ id: entry.id, x: at.x, y: at.y, w, h: Math.max(line, size.h) });
        at.x += cell || w + 18;
    }
    const bounds = unionRects(boxes);
    return {
        ops, rects, bounds,
        holds: (p) => !!bounds && rectContains(bounds, p, 6),
        before: (p, id = null) => {
            const [own, on] = [boxes.findIndex((box) => box.id === id), boxes.findIndex((box) => rectContains(box, p))];
            if (own >= 0 && on >= own) return behindItem(boxes, boxes[on].id);
            if (own >= 0 && on >= 0) return boxes[on].id;
            return boxes.find((box) => box.id !== id && (p.y < box.y || (p.y <= box.y + box.h && p.x < box.x + box.w / 2)))?.id ?? null;
        },
    };
}

/* ───────────────────────── outlines ───────────────────────── */

/** One outline of several closed ones. The way from one to the next is gone there and back, so it encloses nothing. */
export function joinOutlines(outlines) {
    const starts = outlines.map((points) => points[0]);
    return [...outlines.flatMap((points) => [...points, points[0]]), ...starts.slice(1, -1).reverse()];
}

/* ───────────────────────── places in the order ───────────────────────── */

/** What goes before which item, for a thing that is to stand right behind the item `id`: null = it is the last one. */
export function behindItem(items, id, exceptId = null) {
    return items.slice(items.findIndex((item) => item.id === id) + 1).find((item) => item.id !== exceptId)?.id ?? null;
}

/** The place one further (step 1) or one back (-1) among `group`, the items seen in one line; null at its ends. */
export function stepAmong(group, items, id, step) {
    const from = group.findIndex((item) => item.id === id);
    const next = from < 0 ? null : group[from + step];
    if (!next) return null;
    return { before: step < 0 ? next.id : behindItem(items, next.id, id) };
}
