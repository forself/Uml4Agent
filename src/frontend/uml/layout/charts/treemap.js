/**
 * treemap.js — the tree map: a tree (relation parentOf) as rectangles in rectangles, each as large as its value.
 *
 * Values   An item with nothing below it has its own value; one that holds others is worth their sum. (The value it has
 *          itself only counts as long as nothing in it has one: an item keeps its size when the first one is put into it.)
 *          What has no value, or one too small to be seen, is drawn as small as can be seen (`least`).
 * Places   The rectangles of one level are as near to squares as they get, the largest first; the order of the diagram
 *          only decides between equal ones.
 * Colours  Every branch has one, and what it holds has it too. The branches are the items on the top level — or, where a
 *          single item holds everything, the ones below that.
 */
import { rectContains } from '../geometry.js';
import { numberOf, amount, widestWord } from './plot.js';

const LEAST_TEXT = 14;      // nothing is written where there is less room than this
const ROUNDS = 12;          // of making room for the thin ones

const sum = (list) => list.reduce((total, n) => total + n, 0);

export function layoutTreemap(chart) {
    const { config, origin } = chart;
    const { width = 720, height = 440, leaf = 2600, least = 18, padding = 4 } = config;
    const line = chart.measure('0').h;
    const heading = line + 6;

    // every item before what it holds
    const top = chart.roots().map((item) => ({ item, up: null, depth: 0 }));
    const nodes = [...top];
    for (const node of nodes) {
        node.held = chart.children(node.item.id).map((item) => ({ item, up: node, depth: node.depth + 1 }));
        nodes.push(...node.held);
    }

    // ── what they are worth, and the share they are drawn with ──
    const upwards = [...nodes].reverse();
    for (const node of upwards) {
        const own = numberOf(node.item.element.value);
        const known = node.held.map((n) => n.value).filter((value) => value !== null);
        node.value = known.length ? sum(known) : own >= 0 ? own : null;
        node.isSum = known.length > 0;
    }
    const total = sum(top.map((node) => node.value ?? 0));
    const area = Math.max(width * height, nodes.filter((node) => !node.held.length).length * leaf);
    for (const node of upwards) {
        const share = total > 0 ? (node.value ?? 0) / total : 0;
        node.share = node.held.length ? Math.max(sum(node.held.map((n) => n.share)), node.isSum ? 0 : share) : Math.max(share, (least * least) / area);
    }

    // ── the rectangles: with room for the headings of the deepest branch, and for a name in most of them ──
    const grown = Math.sqrt(area / (width * height));
    const deepest = nodes.reduce((n, node) => Math.max(n, node.depth), 0);
    const share = (list, rect) => {
        // what comes out thinner than can be seen gets more, at the cost of the others — unless there is no room at all
        for (let round = list.length * least * least * 2 > rect.w * rect.h ? ROUNDS : 0; ; round += 1) {
            const sorted = [...list].sort((a, b) => b.share - a.share || a.item.index - b.item.index);
            const thin = squarify(sorted.map((node) => node.share), rect).filter((r, i) => {
                const gap = Math.min(1, r.w / 4, r.h / 4);
                const node = sorted[i];
                node.rect = { x: r.x + gap, y: r.y + gap, w: r.w - gap * 2, h: r.h - gap * 2 };
                const short = Math.min(node.rect.w, node.rect.h);
                if (short >= least) return false;
                node.share *= Math.min(4, (least * 1.1) / Math.max(0.1, short));
                return true;
            });
            if (!thin.length || round >= ROUNDS) return;
        }
    };
    share(top, { x: origin.x, y: origin.y, w: width * grown + deepest * 2 * padding, h: height * grown + deepest * (heading + 2 * padding) });
    for (const { held, rect, ...node } of nodes) {
        if (!held.length) continue;
        const head = headed(rect, heading) ? heading : 0;
        const side = Math.min(padding, rect.w / 8, rect.h / 8);
        share(held, { x: rect.x + side, y: rect.y + head + (head ? 2 : side), w: rect.w - side * 2, h: rect.h - head - (head ? 2 : side) - side });
    }

    // ── the colours ──
    const frame = top.length === 1 && top[0].held.length ? top[0] : null;
    const branches = [...(frame ? frame.held : top)].sort((a, b) => chart.slot(a.item) - chart.slot(b.item));
    branches.forEach((node, i) => { node.colour = i; });
    for (const node of nodes) {
        if (node === frame) continue;
        const { view, element } = node.item;
        node.colour ??= node.up.colour;
        const own = view?.style?.fill || view?.style?.stroke || element.style?.fill || element.style?.stroke;
        node.paint = own || !node.up?.paint ? chart.paint(node.item, node.colour) : node.up.paint;
    }

    // ── the drawing ──
    const parts = new Map();
    for (const node of nodes) {
        const { rect, item, held } = node;
        const name = String(item.element.name ?? '').trim();
        const value = node.value === null ? '' : amount(node.value);
        if (!held.length) {
            const text = leafText(chart, rect, name, value, line);
            parts.set(item.id, { rect, ops: [{ op: 'rect', ...rect, ...node.paint, lineWidth: 1 }, ...text.ops], label: text.label });
            continue;
        }
        const paint = node.paint || { stroke: '--cl-text-secondary', fill: null };
        const ops = [{ op: 'rect', ...rect, stroke: paint.stroke, fill: null, lineWidth: 1 }];
        let label;
        if (headed(rect, heading)) {
            if (paint.fill) ops.unshift({ op: 'rect', x: rect.x, y: rect.y, w: rect.w, h: heading, stroke: null, fill: paint.fill, ...(paint.fillAlpha ? { fillAlpha: paint.fillAlpha } : {}), lineWidth: 0 });
            // the name, and what it is worth where that leaves room for the name
            const room = rect.w - 12;
            const wide = chart.measure(value).w + 12;
            const both = value && chart.measure(name, { bold: true }).w + wide <= room;
            const box = { x: rect.x + 6, y: rect.y, h: heading };
            const text = room >= LEAST_TEXT ? chart.text(name, { ...box, w: both ? room - wide : room, align: 'left', bold: true, maxLines: 1 }) : { ops: [] };
            ops.push(...text.ops, ...(both ? chart.text(value, { ...box, w: room, align: 'right' }).ops : []));
            label = text.rect || undefined;
        }
        parts.set(item.id, { rect, ops, label, behind: true });
    }

    // ── places ──
    const values = nodes.filter((node) => !node.held.length && node.value > 0).map((node) => node.value).sort((a, b) => a - b);
    const isIn = (node, id) => { for (let at = node; at; at = at.up) if (at.item.id === id) return true; return false; };
    return {
        parts,
        // where things are says what they belong to; only what is no part of the tree is a line (a second parent, a loop)
        links: new Map(chart.relations.filter((r) => r.kind === 'parentOf' && chart.parent(r.target) === r.source).map((r) => [r.id, null])),
        // into the innermost rectangle there. A new one is worth what the one it is put into was, else as much as most
        place: (p, { id }) => {
            const under = nodes.filter((node) => rectContains(node.rect, p) && !(id && isIn(node, id))).at(-1);
            const value = (under && !under.held.length && under.value) || values[values.length >> 1];
            return { parent: under?.item.id ?? null, ...(!id && value ? { props: { value } } : {}) };
        },
        nudge: () => null,
    };
}

/** Whether a rectangle has room for a heading and something below it. */
const headed = (rect, heading) => rect.h >= heading * 2 && rect.w >= LEAST_TEXT * 2;

/** What is written in a rectangle that holds nothing: its name and its value, as far as there is room for them. */
function leafText(chart, rect, name, value, line) {
    const box = { x: rect.x + 6, y: rect.y + 4, w: rect.w - 12, align: 'left', valign: 'top' };
    const lines = Math.floor((rect.h - 8) / line);
    if (lines < 1 || box.w < LEAST_TEXT) return { ops: [] };
    // (a word that does not fit would be broken in the middle: rather one line that is cut)
    const most = widestWord(chart, name) <= box.w ? Math.max(1, value ? lines - 1 : lines) : 1;
    const text = chart.text(name, { ...box, maxLines: most });
    const below = value && text.lines < lines && chart.measure(value).w <= box.w ? chart.text(value, { ...box, y: box.y + text.h }).ops : [];
    return { ops: [...text.ops, ...below], label: text.rect || undefined };
}

/**
 * Rectangles that fill `rect`, as large as the shares say (largest first) and as near to squares as they get: they are
 * set in rows along the shorter side of what is left, and a row takes the next one as long as that makes it no flatter.
 */
function squarify(shares, rect) {
    const rects = [];
    let { x, y, w, h } = rect;
    let rest = sum(shares);
    while (rects.length < shares.length) {
        const first = rects.length;
        const side = Math.max(1e-6, Math.min(w, h));
        const unit = (Math.max(1e-6, w) * Math.max(1e-6, h)) / rest;       // the area of a share of 1
        const flat = (row, area) => { const thick = (row * unit) / side; return Math.max((shares[first] * unit) / (thick * thick), (thick * thick) / area); };
        let row = shares[first];
        let end = first + 1;
        while (end < shares.length && flat(row + shares[end], shares[end] * unit) <= flat(row, shares[end - 1] * unit)) { row += shares[end]; end += 1; }
        const thick = end === shares.length ? Math.max(w, h) : (row * unit) / side;       // (the last row takes all there is)
        let along = 0;
        for (let i = first; i < end; i += 1) {
            const long = (shares[i] / row) * side;
            rects.push(w >= h ? { x, y: y + along, w: thick, h: long } : { x: x + along, y, w: long, h: thick });
            along += long;
        }
        if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
        rest -= row;
    }
    return rects;
}
