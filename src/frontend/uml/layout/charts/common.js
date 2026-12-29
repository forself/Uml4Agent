/**
 * common.js — what the layouts of this folder share: text in a box, paints, circles and curves as points, number
 * scales, places in a list (pure, no DOM).
 *
 * Everything drawn is an op of render-plan.js in world coordinates. An outline that is round is handed on as a
 * polygon fine enough to look smooth: clicking, highlighting and measuring then work on it as they do on any other.
 */
import { font, wrapText } from '../text.js';
import { unionRects, boundsOfPoints } from '../geometry.js';

export const round1 = (v) => Math.round(v * 10) / 10;

/** The sizes of a chart: what the legend says, else `fallback`. They are written for a font size of 12 and grow with it. */
export const sizesOf = ({ config, style }, fallback) => Object.fromEntries(Object.entries(fallback).map(([name, value]) => [name, ((config[name] ?? value) * style.fontSize) / 12]));

/* ───────────────────────── text ───────────────────────── */

const cut = (measurer, line, f, width) => {
    let text = line;
    while (text.length > 1 && measurer.width(`${text}…`, f) > width) text = text.slice(0, -1).trimEnd();
    return `${text}…`;
};

/**
 * Text set into a box, or hung on a point.
 *   x, y, w, h      the box: the text is wrapped to `w` and stands in `h` as `align` / `valign` say. Without a width x
 *                   is where it hangs (its left end, middle or right end), without a height y is (top, middle, bottom)
 *   size            points added to the font size of the diagram
 *   maxLines        more lines than this are cut, the last one ends in …
 *   keep            the blanks a line begins with stay
 * @returns {{ ops: object[], w: number, h: number, lines: number, rect: object }} rect = what the text covers
 */
export function setText(measurer, style, value, {
    x, y, w = 0, h = 0, align = 'center', valign = 'middle', size = 0, bold = false, italic = false, color = null, maxLines = 0, underline = false, keep = false,
} = {}) {
    const text = String(value ?? '');
    const f = font(Math.max(6, style.fontSize + size), { bold, italic });
    const lh = measurer.lineHeight(f);
    if (!text) return { ops: [], w: 0, h: 0, lines: 0, rect: null };
    let lines = w > 0 ? wrapText(measurer, text, f, w, { keep }) : text.split(/\r?\n/);
    if (maxLines > 0 && lines.length > maxLines) {
        lines = lines.slice(0, maxLines);
        lines[maxLines - 1] = cut(measurer, lines[maxLines - 1], f, w || Infinity);
    }
    const height = lines.length * lh;
    const width = Math.max(...lines.map((line) => measurer.width(line, f)));
    const at = align === 'left' ? x : align === 'right' ? x + w : x + w / 2;
    const top = valign === 'top' ? y : valign === 'bottom' ? y + h - height : y + (h - height) / 2;
    const ops = lines.map((line, i) => ({
        op: 'text', x: round1(at), y: round1(top + i * lh), text: line, font: f, color: color || style.text, align, baseline: 'top', underline,
    }));
    return { ops, w: width, h: height, lines: lines.length, rect: { x: align === 'left' ? at : align === 'right' ? at - width : at - width / 2, y: top, w: width, h: height } };
}

/** How much room a text takes: { w, h, lines } — wrapped to `width` when one is given. */
export function measureText(measurer, style, value, { width = 0, size = 0, bold = false, italic = false, maxLines = 0, keep = false } = {}) {
    const f = font(Math.max(6, style.fontSize + size), { bold, italic });
    const text = String(value ?? '');
    if (!text) return { w: 0, h: 0, lines: 0 };
    let lines = width > 0 ? wrapText(measurer, text, f, width, { keep }) : text.split(/\r?\n/);
    if (maxLines > 0) lines = lines.slice(0, maxLines);
    return { w: Math.max(...lines.map((line) => measurer.width(line, f))), h: lines.length * measurer.lineHeight(f), lines: lines.length };
}

/* ───────────────────────── outlines ───────────────────────── */

export const polar = (cx, cy, r, angle) => ({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });

/** The points of an arc from angle a0 to a1 (radians, y down: clockwise), both ends included. */
export function arc(cx, cy, r, a0, a1) {
    const steps = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 45)));
    return Array.from({ length: steps + 1 }, (_, i) => polar(cx, cy, r, a0 + ((a1 - a0) * i) / steps));
}

/** A slice of a ring (inner radius 0: of a disc) as a polygon. */
export function sector(cx, cy, inner, outer, a0, a1) {
    const out = arc(cx, cy, outer, a0, a1);
    if (inner <= 0) return Math.abs(a1 - a0) >= Math.PI * 2 - 1e-6 ? out : [...out, { x: cx, y: cy }];
    return [...out, ...arc(cx, cy, inner, a1, a0)];
}

/** A cubic curve as points. */
export function curve(p0, c0, c1, p1, steps = 18) {
    return Array.from({ length: steps + 1 }, (_, i) => {
        const t = i / steps, u = 1 - t;
        const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        return { x: a * p0.x + b * c0.x + c * c1.x + d * p1.x, y: a * p0.y + b * c0.y + c * c1.y + d * p1.y };
    });
}

/** The curve that leaves `from` and enters `to` level (axis 'x') or upright (axis 'y'). */
export function ease(from, to, axis = 'x', steps = 18) {
    if (axis === 'y') { const m = (from.y + to.y) / 2; return curve(from, { x: from.x, y: m }, { x: to.x, y: m }, to, steps); }
    const m = (from.x + to.x) / 2;
    return curve(from, { x: m, y: from.y }, { x: m, y: to.y }, to, steps);
}

/** A way of straight pieces with its corners rounded off, less where a piece is too short: two corners share it, at an end one has it alone. */
export function softCorners(points, radius) {
    const out = [points[0]];
    for (let i = 1; i < points.length - 1; i += 1) {
        const [before, at, after] = [points[i - 1], points[i], points[i + 1]];
        const [a, b] = [Math.hypot(before.x - at.x, before.y - at.y), Math.hypot(after.x - at.x, after.y - at.y)];
        const r = Math.min(radius, i > 1 ? a / 2 : a, i < points.length - 2 ? b / 2 : b);
        if (r < 0.5) { out.push(at); continue; }
        const from = { x: at.x + ((before.x - at.x) * r) / a, y: at.y + ((before.y - at.y) * r) / a };
        const to = { x: at.x + ((after.x - at.x) * r) / b, y: at.y + ((after.y - at.y) * r) / b };
        for (let k = 0; k <= 6; k += 1) {
            const t = k / 6, u = 1 - t;
            out.push({ x: u * u * from.x + 2 * u * t * at.x + t * t * to.x, y: u * u * from.y + 2 * u * t * at.y + t * t * to.y });
        }
    }
    return points.length > 1 ? [...out, points[points.length - 1]] : out;
}

/** A line of straight pieces with its corners rounded, all alike, as points; a short piece makes the corners smaller. */
export function rounded(points, radius) {
    const long = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
    const way = points.filter((p, i) => !i || long(p, points[i - 1]) > 0.01);
    const last = way.length - 1;
    // (a piece between two corners is shared by them)
    const r = Math.min(radius, ...way.slice(1).map((p, i) => long(p, way[i]) / (i > 0 && i < last - 1 ? 2 : 1)));
    const toward = (b, p, d) => ({ x: b.x + ((p.x - b.x) * d) / long(p, b), y: b.y + ((p.y - b.y) * d) / long(p, b) });
    return way.flatMap((b, i) => {
        if (!i || i === last) return [b];
        const [a, c] = [way[i - 1], way[i + 1]];
        return curve(toward(b, a, r), toward(b, a, r * 0.45), toward(b, c, r * 0.45), toward(b, c, r), 6);
    });
}

/** What a list of ops covers, or null. Path data is not measured: whoever draws one says how large it is. */
export function opsBounds(ops, measurer) {
    const rects = [];
    for (const op of ops || []) {
        if (op.op === 'rect' || op.op === 'roundRect') rects.push({ x: op.x, y: op.y, w: op.w, h: op.h });
        else if (op.op === 'ellipse') rects.push({ x: op.cx - op.rx, y: op.cy - op.ry, w: op.rx * 2, h: op.ry * 2 });
        else if (op.op === 'line') rects.push(boundsOfPoints([{ x: op.x1, y: op.y1 }, { x: op.x2, y: op.y2 }]));
        else if (op.op === 'polyline' || op.op === 'polygon') { if (op.points.length) rects.push(boundsOfPoints(op.points)); }
        else if (op.op === 'text') {
            const w = measurer.width(op.text, op.font);
            rects.push({ x: op.align === 'center' ? op.x - w / 2 : op.align === 'right' ? op.x - w : op.x, y: op.y, w, h: measurer.lineHeight(op.font) });
        }
    }
    return unionRects(rects);
}

/* ───────────────────────── numbers ───────────────────────── */

/** A number as it is written in a chart: at most `digits` places, thousands apart: 1284.5 → 1,284.5 */
export function numberText(value, digits = 2) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '';
    const [whole, rest] = String(Number(Math.abs(n).toFixed(digits))).split('.');
    return `${n < 0 && Number(n.toFixed(digits)) !== 0 ? '-' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${rest ? `.${rest}` : ''}`;
}

/** Round numbers from `lo` to `hi` (both widened to them): { lo, hi, step, ticks }. An end that is `fixed` stays. */
export function niceScale(lo, hi, { count = 5, fixedLo = false, fixedHi = false } = {}) {
    let from = Number.isFinite(lo) ? lo : 0;
    let to = Number.isFinite(hi) ? hi : 1;
    if (to < from) [from, to] = [to, from];
    if (to - from < 1e-9) { if (fixedLo && !fixedHi) to = from + 1; else if (from > 0 && !fixedLo) from = 0; else to = from + 1; }
    const rough = (to - from) / Math.max(1, count);
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough - 1e-12) || 10 * power;
    const clean = (v) => Number(v.toPrecision(12));
    if (!fixedLo) from = clean(Math.floor(from / step + 1e-9) * step);
    if (!fixedHi) to = clean(Math.ceil(to / step - 1e-9) * step);
    const ticks = [];
    for (let i = Math.ceil(from / step - 1e-9); i * step <= to + step * 1e-9 && ticks.length < 200; i += 1) ticks.push(clean(i * step));
    return { lo: from, hi: to, step, ticks };
}

/* ───────────────────────── places in a list ───────────────────────── */

/** The first of `items` whose middle (centreOf(item)) lies beyond `value`: what a thing dropped there goes before; null = last. */
export function beforeAlong(items, value, centreOf, exceptId = null) {
    return items.find((item) => item.id !== exceptId && centreOf(item) > value)?.id ?? null;
}

/**
 * The track of a line that runs from `lo` to `hi` beside others: the first one on which it would not lie on another line —
 * unless the two may share one. `tracks` begins as []; the line ({ lo, hi, … }) is entered there.
 */
export function trackFor(tracks, line, share = () => false) {
    const meets = (other) => other.lo < line.hi && other.hi > line.lo && !share(other, line);
    let n = tracks.findIndex((track) => !track.some(meets));
    if (n < 0) n = tracks.push([]) - 1;
    tracks[n].push(line);
    return n;
}

/** Which of `items` a point is nearest to, by a distance function; null when there is none. */
export function nearest(items, distanceOf) {
    let best = null;
    for (const item of items) { const d = distanceOf(item); if (Number.isFinite(d) && (!best || d < best.d)) best = { item, d }; }
    return best?.item ?? null;
}
