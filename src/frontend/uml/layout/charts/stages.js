/**
 * stages.js — the same stages in four pictures: a cycle, steps, a pyramid, a funnel. Each follows the order of the diagram.
 *
 * cycle    boxes of one size on a ring, clockwise from the top, an arrow along the ring from each to the next. The boxes are
 *          at most `maxWidth` wide, wider only where they would be taller than that; the ring is as small as it can be with
 *          `gap` of every arrow in view (never smaller than `radius`).
 * steps    chevrons with the name inside and the text below, in rows of at most `rowWidth`; `point` = how far one reaches
 *          into the next, `gap` = the ground between them.
 * pyramid  layers of equal height, the first at the top; chart.isInverted: the pyramid stands on its tip.
 * funnel   bands whose upper edge is as wide as their value (without any values the funnel narrows evenly, to `taper` of
 *          its width); chart.values adds what is left of the first stage, in percent.
 * In the last two a name stands in its band where it fits, else beside it at the end of a line, as the text always does.
 */
import { arc, polar, numberText, beforeAlong } from './common.js';
import { block, captionOf, cutsWords } from './captions.js';
import { boundsOfPoints } from '../geometry.js';

const TURN = Math.PI * 2;
const TOP = -Math.PI / 2;
const LINE = '--cl-text-secondary';
const EMPTY = { stroke: LINE, fill: null, lineWidth: 1, dash: [4, 4] };
/** An angle within one turn. (What misses the start by a rounding error is the start, not the end.) */
const wrap = (angle) => (((angle + 1e-6) % TURN) + TURN) % TURN;

/* ───────────────────────── cycle ───────────────────────── */

export function layoutCycle(chart) {
    const { origin, config } = chart;
    const { radius = 105, minWidth = 90, maxWidth = 160, minHeight = 46, padding = 12, gap = 34 } = config;
    const stages = chart.of('stage');
    const written = (width) => stages.map((item) => block(chart, captionOf(item), width - padding * 2));
    let texts = written(maxWidth);
    for (let width = maxWidth; width < maxWidth * 1.5 && texts.some((text) => text.h > maxWidth * 0.7); width += 20) texts = written(width + 20);
    const w = Math.max(minWidth, ...texts.map((text) => Math.ceil(text.w) + padding * 2));
    const h = Math.max(minHeight, ...texts.map((text) => text.h + padding * 1.5));
    const turn = TURN / Math.max(1, stages.length);

    /** How far the ring runs, one way or the other, until it comes out of the box that stands on it at an angle. */
    const leave = (r, angle, way) => {
        const cuts = [1, -1].flatMap((side) => {
            const x = Math.cos(angle) + (side * (w / 2 + 6)) / r, y = Math.sin(angle) + (side * (h / 2 + 6)) / r;
            return [...(Math.abs(x) <= 1 ? [Math.acos(x), -Math.acos(x)] : []), ...(Math.abs(y) <= 1 ? [Math.asin(y), Math.PI - Math.asin(y)] : [])];
        });
        return Math.min(TURN, ...cuts.map((cut) => wrap((cut - angle) * way)));
    };
    const arrow = (r, i) => {
        const from = TOP + i * turn, to = from + turn;
        return { from: from + leave(r, from, 1), to: to - leave(r, to, -1) };
    };
    const tight = (r) => stages.some((_, i) => {
        const { from, to } = arrow(r, i);
        const [a, b] = [polar(0, 0, r, TOP + i * turn), polar(0, 0, r, TOP + (i + 1) * turn)];
        return (to - from) * r < gap || (stages.length > 1 && Math.abs(a.x - b.x) < w + 16 && Math.abs(a.y - b.y) < h + 16);
    });
    let r = radius;
    while (tight(r)) r *= 1.03;

    const centres = stages.map((_, i) => polar(0, 0, r, TOP + i * turn));
    const cx = origin.x + Math.max(r, ...centres.map((c) => w / 2 - c.x));
    const cy = origin.y + Math.max(r, ...centres.map((c) => h / 2 - c.y));
    const parts = new Map();
    stages.forEach((item, i) => {
        const rect = { x: cx + centres[i].x - w / 2, y: cy + centres[i].y - h / 2, w, h };
        const text = texts[i].put(rect.x + w / 2, rect.y + (h - texts[i].h) / 2);
        parts.set(item.id, { rect, ops: [{ op: 'roundRect', ...rect, radius: 10, ...chart.paint(item) }, ...text.ops], label: text.rects[0] });
    });
    const back = stages.flatMap((_, i) => {
        const { from, to } = arrow(r, i);
        const neck = to - 11 / r;
        return [
            { op: 'polyline', points: arc(cx, cy, r, from, neck), stroke: LINE, lineWidth: 2 },
            { op: 'polygon', points: [polar(cx, cy, r, to), polar(cx, cy, r + 5.5, neck), polar(cx, cy, r - 5.5, neck)], stroke: LINE, fill: LINE, lineWidth: 1 },
        ];
    });
    if (!stages.length) back.push({ op: 'ellipse', cx, cy, rx: r, ry: r, ...EMPTY });
    return {
        parts, back,
        place: (p, { id }) => ({ before: beforeAlong(stages, wrap(Math.atan2(p.y - cy, p.x - cx) - TOP), (item) => stages.indexOf(item) * turn, id) }),
    };
}

/* ───────────────────────── steps ───────────────────────── */

export function layoutSteps(chart) {
    const { origin, config } = chart;
    const { rowWidth = 1000, minWidth = 130, maxWidth = 200, textWidth = 165, minHeight = 48, point = 18, gap = 5, rowGap = 30 } = config;
    const stages = chart.of('stage');
    const names = stages.map((item) => block(chart, captionOf(item).slice(0, 1), maxWidth - point * 2 - 8));
    const w = Math.max(stages.some((item) => item.element.text) ? textWidth : minWidth, ...names.map((name) => Math.ceil(name.w) + point * 2 + 8));
    const h = Math.max(minHeight, ...names.map((name) => name.h + 16));
    const pitch = w - point + gap;
    const texts = stages.map((item) => block(chart, captionOf(item).slice(1), pitch - 12));
    // as many rows as it takes, all about equally long: one step alone in the last row would look like an afterthought
    const most = Math.max(1, Math.floor((rowWidth - w) / pitch) + 1);
    const inRow = Math.max(1, Math.ceil(stages.length / Math.ceil(stages.length / most)) || 1);

    const parts = new Map();
    const steps = [];
    const rows = [];
    let y = origin.y;
    for (let from = 0; from < stages.length; from += inRow) {
        stages.slice(from, from + inRow).forEach((item, k) => {
            const i = from + k;
            const x = origin.x + k * pitch;
            const polygon = [{ x, y }, { x: x + w - point, y }, { x: x + w, y: y + h / 2 }, { x: x + w - point, y: y + h }, { x, y: y + h }, ...(i ? [{ x: x + point, y: y + h / 2 }] : [])];
            const name = names[i].put(x + (i ? w : w - point + 4) / 2, y + (h - names[i].h) / 2);
            const text = texts[i].put(x + 5, y + h + 8, 'left');
            parts.set(item.id, { rect: { x, y, w, h }, polygon, ops: [{ op: 'polygon', points: polygon, ...chart.paint(item) }, ...name.ops, ...text.ops], label: name.rects[0] });
            steps.push({ id: item.id, row: rows.length, x: x + w / 2 });
        });
        const below = Math.max(0, ...texts.slice(from, from + inRow).map((text) => (text.h ? text.h + 8 : 0)));
        y += h + below + rowGap;
        rows.push(y - rowGap / 2);
    }
    const back = stages.length ? [] : [{ op: 'polygon', points: [{ x: origin.x, y }, { x: origin.x + w - point, y }, { x: origin.x + w, y: y + h / 2 }, { x: origin.x + w - point, y: y + h }, { x: origin.x, y: y + h }], ...EMPTY }];
    return {
        parts, back,
        place: (p, { id }) => {
            const row = Math.max(0, rows.findIndex((end, i) => p.y < end || i === rows.length - 1));
            return { before: steps.find((step) => step.id !== id && (step.row > row || (step.row === row && step.x > p.x)))?.id ?? null };
        },
    };
}

/* ───────────────────────── pyramid, funnel ───────────────────────── */

/**
 * Bands of equal height, one under the other around a middle line.
 * @param {function} shapeOf  (height of a band) → { widest, half }: half(i, t) = how far the outline of the i-th band is from
 *                            the middle, t = 0 at its top … 1 at its end
 * @param {function} said     (item, i) → the texts that belong into its band, its name first
 */
function layoutBands(chart, { band, gap, textWidth }, shapeOf, said) {
    const { origin } = chart;
    const stages = chart.of('stage');
    const line = chart.measure('0').h;
    /** The texts written in a band, in as few lines as they fit in; null when they would touch its edges. */
    const within = (texts, i, h, half) => {
        for (let lines = texts.length; lines * line <= h - 6; lines += 1) {
            const reach = (lines * line) / 2 / h;
            const width = 2 * Math.min(half(i, 0.5 - reach), half(i, 0.5 + reach)) - 14;
            if (width < 20 || cutsWords(chart, texts, width)) return null;
            const written = block(chart, texts, width);
            if (written.h <= lines * line) return written;
        }
        return null;
    };
    const write = (h) => stages.map((item, i) => {
        const texts = said(item, i);
        const inside = within(texts.map((text) => ({ ...text, maxLines: 0 })), i, h, shapeOf(h).half);
        return { inside, beside: block(chart, [...(inside ? [] : texts), captionOf(item)[1]], textWidth) };
    });
    // the bands are as tall as the longest text beside one of them
    let h = Math.max(band, line * 3 + 8);
    let written = write(h);
    const tallest = Math.max(0, ...written.map(({ beside }) => beside.h + 12));
    if (tallest > h) { h = tallest; written = write(h); }

    const { widest, half } = shapeOf(h);
    const cx = origin.x + widest / 2;
    const column = cx + widest / 2 + gap;
    // (2 px of ground between the outlines of two bands; the first and the last go to the very end, a pyramid has its tip)
    const ground = 1 + chart.style.lineWidth / 2;
    const outline = (i) => {
        const [from, to] = [i > 0 ? ground / h : 0, i < stages.length - 1 ? 1 - ground / h : 1];
        const corner = (side, t) => ({ x: cx + side * half(i, t), y: origin.y + (i + t) * h });
        return [corner(-1, from), corner(1, from), corner(1, to), corner(-1, to)];
    };
    const parts = new Map();
    const middle = (item) => origin.y + (stages.indexOf(item) + 0.5) * h;
    stages.forEach((item, i) => {
        const polygon = outline(i);
        const y = middle(item);
        const { inside, beside } = written[i];
        const text = inside?.put(cx, y - inside.h / 2);
        const note = beside.put(column, y - beside.h / 2, 'left');
        const joined = beside.h ? [{ op: 'line', x1: cx + half(i, 0.5) + 4, y1: y, x2: column - 7, y2: y, stroke: LINE, lineWidth: 1 }] : [];
        parts.set(item.id, { rect: boundsOfPoints(polygon), polygon, ops: [{ op: 'polygon', points: polygon, ...chart.paint(item) }, ...joined, ...(text?.ops || []), ...note.ops], label: (text || note).rects[0] });
    });
    return {
        parts, back: stages.length ? [] : [{ op: 'polygon', points: outline(0), ...EMPTY }],
        place: (p, { id }) => ({ before: beforeAlong(stages, p.y, middle, id) }),
    };
}

export function layoutPyramid(chart) {
    const { minWidth = 340, maxWidth = 640, band = 56, minHeight = 150, gap = 26, textWidth = 240 } = chart.config;
    const count = Math.max(1, chart.of('stage').length);
    const upright = chart.settings.isInverted !== true;
    return layoutBands(chart, { band: Math.max(band, minHeight / count), gap, textWidth }, (h) => {
        const widest = Math.min(maxWidth, Math.max(minWidth, count * h * 1.15));
        return { widest, half: (i, t) => ((upright ? i + t : count - i - t) / count) * (widest / 2) };
    }, (item) => captionOf(item).slice(0, 1));
}

export function layoutFunnel(chart) {
    const { width = 380, taper = 0.3, band = 56, gap = 26, textWidth = 240 } = chart.config;
    const stages = chart.of('stage');
    const values = stages.map((item) => (Number.isFinite(item.element.value) ? Math.max(0, item.element.value) : null));
    const most = Math.max(0, ...values);
    // a stage that does not say how much it is stays as wide as the one before it
    const parts = [];
    values.forEach((value, i) => parts.push(!most ? 1 - ((1 - taper) * i) / stages.length : value === null ? parts[i - 1] ?? 1 : value / most));
    const end = (i) => parts[i + 1] ?? (most ? (parts[i] ?? 1) * 0.8 : taper);
    const half = (i, t) => Math.max(3, ((parts[i] ?? 1) + (end(i) - (parts[i] ?? 1)) * t) * (width / 2));
    return layoutBands(chart, { band, gap, textWidth }, () => ({ widest: width, half }), (item, i) => {
        const share = chart.settings.values === true && values[0] > 0 && values[i] !== null ? (values[i] / values[0]) * 100 : null;
        const number = [numberText(item.element.value ?? NaN), share === null ? '' : share > 0 && share < 0.1 ? '< 0.1%' : `${numberText(share, share < 10 ? 1 : 0)}%`].filter(Boolean).join(' · ');
        return [captionOf(item)[0], ...(number ? [{ value: number, whole: true }] : [])];
    });
}
