/**
 * venn.js — the Venn diagram: sets as translucent discs, and what several of them share written where just these overlap.
 *
 * Two sets lie side by side, three and more on a ring, clockwise from the top: each disc reaches over the common middle by
 * `depth` (a part of the smallest radius), so up to five have a part that all of them share. The areas follow the sizes of the
 * sets when every set has one. Four discs cannot show all sixteen combinations: what two opposite ones alone share does not
 * exist, so its text stands beside the discs, at the end of a line, with the sets it belongs to. So does a text that is too
 * long for its place.
 * The discs grow from `radius` to `maxRadius` until every text has room where it belongs. Where in a region that is — as
 * far from its edges as possible — is found by trying points.
 */
import { polar, beforeAlong } from './common.js';
import { block, captionOf, cutsWords } from './captions.js';
import { clamp, expandRect, rectContains, unionRects } from '../geometry.js';

const TURN = Math.PI * 2;
const LINE = '--cl-text-secondary';
const PAD = 5;             // ground between a text and the edge of its region
const GRID = 40;           // points tried across a region, each way

/** How far a point is from a box (0 inside). */
const away = (x, y, box) => Math.hypot(Math.max(box.x - x, 0, x - box.x - box.w), Math.max(box.y - y, 0, y - box.y - box.h));
/** Whether the line from a to b runs through a box (tried along the way: enough to tell one way from another). */
const crosses = (a, b, box) => Array.from({ length: 41 }, (_, i) => i / 40).some((t) => away(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, box) === 0);

/** The discs for a largest radius of 1, the common middle at 0, 0: { item, id, x, y, r, mid } — mid = the angle from the first. */
function discsOf(sets, depth) {
    const sizes = sets.map((item) => Number(item.element.value));
    const most = Math.max(...sizes);
    const radii = sizes.map((size) => (sizes.every((other) => other > 0) ? clamp(Math.sqrt(size / most), 0.15, 1) : 1));
    const over = depth * Math.min(...radii);
    // more than five: so far apart that each keeps a part of its own
    const ring = sets.length > 5 ? 0.75 / (2 * Math.sin(Math.PI / sets.length)) : 0;
    const first = sets.length === 2 ? Math.PI : -Math.PI / 2;
    return sets.map((item, i) => {
        const mid = (i * TURN) / sets.length;
        return { item, id: item.id, r: radii[i], mid, ...polar(0, 0, sets.length > 1 ? Math.max(radii[i] - over, ring) : 0, first + mid) };
    });
}

/**
 * The best point for a text that belongs to the discs `within` and to no other: as far as can be from every edge (and from
 * the boxes of `avoid`). When there is no such region, a point in as few others as possible.
 * @returns {{ x, y, room, others, near }|null} others = how many other discs it lies in; null = `within` have nothing in common
 */
function pointIn(discs, within, avoid = []) {
    if (!within.length) return null;
    const lo = { x: Math.max(...within.map((d) => d.x - d.r)), y: Math.max(...within.map((d) => d.y - d.r)) };
    const hi = { x: Math.min(...within.map((d) => d.x + d.r)), y: Math.min(...within.map((d) => d.y + d.r)) };
    if (hi.x <= lo.x || hi.y <= lo.y) return null;
    const near = discs.filter((d) => !within.includes(d) && d.x - d.r < hi.x && d.x + d.r > lo.x && d.y - d.r < hi.y && d.y + d.r > lo.y);
    const at = (x, y) => {
        let room = Infinity;
        let others = 0;
        for (const d of within) {
            const inside = d.r - Math.hypot(x - d.x, y - d.y);
            if (inside <= 0) return null;
            room = Math.min(room, inside);
        }
        for (const d of near) {
            const inside = d.r - Math.hypot(x - d.x, y - d.y);
            if (inside > 0) others += 1;
            room = Math.min(room, Math.abs(inside));
        }
        for (const box of avoid) room = Math.min(room, away(x, y, box));
        return { x, y, room, others };
    };
    const better = (a, b) => (a && (!b || a.others < b.others || (a.others === b.others && a.room > b.room + 1e-9)) ? a : b);
    let best = null;
    for (let i = 0; i <= GRID; i += 1) {
        for (let k = 0; k <= GRID; k += 1) best = better(at(lo.x + ((hi.x - lo.x) * i) / GRID, lo.y + ((hi.y - lo.y) * k) / GRID), best);
    }
    // from the best of these on in ever smaller steps
    for (let step = Math.max(hi.x - lo.x, hi.y - lo.y) / GRID; best && step > 1e-4; step /= 2) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) best = better(at(best.x + dx * step, best.y + dy * step), best);
    }
    return best && { ...best, near };
}

export function layoutVenn(chart) {
    const { origin, config } = chart;
    const { radius = 130, maxRadius = 230, depth = 0.4, textWidth = 170, gap = 30 } = config;
    const discs = discsOf(chart.of('vennSet'), depth);
    const overlaps = chart.of('vennOverlap');

    // ── what is to be written where: the name of a set where only that set is, what sets share where just these overlap ──
    const regions = new Map();
    const beside = [];
    const put = (within, item, texts) => {
        if (!within.length) { beside.push({ item, texts, within }); return; }
        const key = within.map((d) => d.id).join(' ');
        if (!regions.has(key)) regions.set(key, { within, at: pointIn(discs, within), cells: [] });
        regions.get(key).cells.push({ item, texts, within });
    };
    for (const d of discs) put([d], d.item, captionOf(d.item, { size: 1 }));
    for (const item of overlaps) put(discs.filter((d) => (item.element.covered || []).includes(d.id)), item, captionOf(item, { bold: !!item.element.text }));

    /** The texts of a region wrapped to each width that cuts no word, the widest first: { blocks, w, h }. */
    const settings = (cells) => {
        const out = [];
        for (let width = textWidth; width >= 40 && !cells.some((cell) => cutsWords(chart, cell.texts, width)); width -= 13) {
            const blocks = cells.map((cell) => block(chart, cell.texts, width));
            out.push({ blocks, w: Math.max(...blocks.map((b) => b.w)), h: blocks.reduce((sum, b) => sum + b.h, (blocks.length - 1) * 5) });
        }
        return out;
    };
    /** Whether a text of w × h around the point of a region keeps clear of its edges when the largest disc has the radius r. */
    const fits = ({ within, at }, { w, h }, r) => within.every((d) => Math.hypot(Math.abs(at.x - d.x) * r + w / 2, Math.abs(at.y - d.y) * r + h / 2) <= d.r * r - PAD)
        && at.near.every((d) => Math.hypot(Math.max(0, Math.abs(at.x - d.x) * r - w / 2), Math.max(0, Math.abs(at.y - d.y) * r - h / 2)) >= d.r * r + PAD);
    const hold = (region, cells) => {
        region.set = region.at?.others === 0 && cells.length ? settings(cells) : [];
        return region.set.some((set) => fits(region, set, maxRadius));
    };
    let r = radius;
    for (const region of regions.values()) {
        // the last texts of a region that is too small, or not there at all, go beside the discs
        const { cells } = region;
        if (!hold(region, cells)) {
            let n = 0;
            while (n < cells.length && hold(region, cells.slice(0, n + 1))) n += 1;
            beside.push(...cells.splice(n).reverse());
            hold(region, cells);
        }
        while (region.cells.length && !region.set.some((set) => fits(region, set, r))) r = Math.min(maxRadius, r + 5);
    }

    // ── the texts in the discs (still around 0, 0) ──
    const written = new Map();
    for (const region of regions.values()) {
        const { at, cells } = region;
        if (!cells.length) continue;
        const { blocks, h } = region.set.find((set) => fits(region, set, r));
        let y = at.y * r - h / 2;
        cells.forEach((cell, i) => { written.set(cell.item.id, { x: at.x * r, y, text: blocks[i] }); y += blocks[i].h + 5; });
    }

    // ── the texts beside them, each where its line is short and crosses no other text ──
    const all = unionRects(discs.map((d) => ({ x: (d.x - d.r) * r, y: (d.y - d.r) * r, w: d.r * r * 2, h: d.r * r * 2 }))) || { x: -r, y: -r, w: r * 2, h: r * 2 };
    const taken = [...written.values()].map(({ x, y, text }) => ({ x: x - text.w / 2, y, w: text.w, h: text.h }));
    const placed = [];
    const many = beside.length > 12;        // (then simply one below the other)
    const avoid = taken.map((box) => ({ x: box.x / r, y: box.y / r, w: box.w / r, h: box.h / r }));
    const points = new Map();               // where the lines begin, by the sets
    let foot = many ? all.y : all.y + all.h;
    for (const { item, texts, within } of beside) {
        const key = within.map((d) => d.id).join(' ');
        if (!points.has(key)) points.set(key, pointIn(discs, within, avoid));
        const from = points.get(key);
        // a region that is not there: the line leads to where others are too, so the sets are named
        const sets = within.length && within[0].item !== item && from?.others !== 0 ? within.map((d) => d.item.element.name || '…').join(' ∩ ') : '';
        const text = block(chart, [...texts, { value: sets, size: -1, maxLines: 3 }], textWidth);
        const start = from && { x: from.x * r, y: from.y * r };
        let best = null;
        for (const side of many ? [1] : [1, -1]) {
            const x = side > 0 ? all.x + all.w + gap : all.x - gap;
            // at the foot, under all the others, there is always room
            for (let y = many ? foot : all.y; y !== null; y = y < foot ? Math.min(foot, y + 12) : null) {
                if (placed.some((box) => box.side === side && y < box.y + box.h + 12 && box.y < y + text.h + 12)) continue;
                const to = { x: x - side * 7, y: y + chart.measure('0').h / 2 };
                const cost = start ? taken.filter((box) => crosses(start, to, expandRect(box, 3))).length * 1000 + Math.hypot(to.x - start.x, to.y - start.y) : y - all.y + (side > 0 ? 0 : 1);
                if (!best || cost < best.cost) best = { cost, side, x, y, w: text.w, h: text.h, to };
            }
        }
        placed.push(best);
        foot = Math.max(foot, best.y + best.h + 12);
        written.set(item.id, { x: best.x, y: best.y, side: best.side, text, line: start && [start, best.to] });
    }

    // ── drawing, moved to where the chart begins ──
    const cx = origin.x - Math.min(all.x, ...placed.map((box) => (box.side < 0 ? box.x - box.w : box.x))), cy = origin.y - all.y;
    const parts = new Map();
    const write = (item) => {
        const { x, y, side = 0, text, line } = written.get(item.id);
        const { ops, rects } = text.put(cx + x, cy + y, side ? (side > 0 ? 'left' : 'right') : 'center');
        const way = (line || []).map((p) => ({ x: cx + p.x, y: cy + p.y }));
        const lead = way.length ? [{ op: 'polyline', points: way, stroke: LINE, lineWidth: 1 }, { op: 'ellipse', cx: way[0].x, cy: way[0].y, rx: 2.5, ry: 2.5, stroke: LINE, fill: LINE, lineWidth: 1 }] : [];
        return { lead, ops, label: rects[0], covered: unionRects(rects.filter(Boolean)) || { x: cx + x, y: cy + y, w: 1, h: 1 } };
    };
    for (const d of discs) {
        const size = d.r * r;
        const rect = { x: cx + d.x * r - size, y: cy + d.y * r - size, w: size * 2, h: size * 2 };
        const { lead, ops, label } = write(d.item);
        parts.set(d.id, { rect, round: true, behind: true, ops: [{ op: 'ellipse', cx: rect.x + size, cy: rect.y + size, rx: size, ry: size, ...chart.paint(d.item) }, ...lead, ...ops], label });
    }
    for (const item of overlaps) {
        const { lead, ops, label, covered } = write(item);
        const rect = expandRect(covered, 5);
        // an overlap has no area of its own to paint: a colour it was given lies under its text
        const own = { ...item.element.style, ...item.view.style };
        const plate = own.fill || own.stroke ? [{ op: 'roundRect', ...rect, radius: 5, stroke: own.stroke || null, fill: own.fill || null, lineWidth: item.style.lineWidth }] : [];
        parts.set(item.id, { rect, ops: [...lead, ...plate, ...ops], label });
    }
    const back = discs.length ? [] : [{ op: 'ellipse', cx, cy, rx: r, ry: r, stroke: LINE, fill: null, lineWidth: 1, dash: [4, 4] }];
    return {
        parts, back,
        place: (p, { kind, id }) => {
            const x = (p.x - cx) / r, y = (p.y - cy) / r;
            if (kind === 'vennSet') {
                // clockwise from the first (what misses it by a rounding error is the first, not the last)
                const angle = Math.atan2(y, x) - (discs.length ? Math.atan2(discs[0].y, discs[0].x) : 0);
                return { before: beforeAlong(discs, (((angle + 1e-6) % TURN) + TURN) % TURN, (d) => d.mid, id) };
            }
            const now = chart.item(id)?.element.covered || [];
            const under = discs.filter((d) => Math.hypot(x - d.x, y - d.y) <= d.r).map((d) => d.id);
            // where it is written — that may be beside the discs — it is what it is
            const same = (id && rectContains(parts.get(id).rect, p)) || (now.length === under.length && under.every((set) => now.includes(set)));
            return { props: { covered: same ? now : under } };
        },
    };
}
