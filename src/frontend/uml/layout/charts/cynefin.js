/**
 * cynefin.js — the Cynefin framework: what one has to deal with, as cards in five domains.
 *
 * The four domains lie around the fifth, confusion, where a card stands as long as nobody knows where it belongs (also
 * when nothing is said). The borders between them are soft, not the axes of a chart: they mean that things move over.
 * The domains grow with their cards, which stand in rows from the top; under the name of each is the usual way to act in
 * it (from the legend). A move is a dashed arrow from card to card, around the cards that are in its way.
 */
import { round1, softCorners } from './common.js';
import { labelOn, overlap, runsThrough } from './labels.js';
import { routeAround } from '../auto-route.js';
import { arrowheadOp } from '../../render/arrowheads.js';
import { polygonBorderPoint, rectCenter, expandRect, polygonContains, segmentAngle, shortenPolyline, clamp, normalOffset } from '../geometry.js';

const NONE = 'confusion';
/** The four domains around the middle: how they lie, and the colour each has. */
const FIELDS = [['complex', 'complicated'], ['chaotic', 'clear']];
const COLOURS = { complex: 4, complicated: 0, clear: 7, chaotic: 1 };
const BEND = 10;                                                         // how far a border swings to a side
const ROUND = 4;                                                         // the middle is a superellipse of this power …
const HELD = 0.5 ** (1 / ROUND);                                         // … a box of this share of its size fits into it

const cornersOf = (r) => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];

/**
 * The way from one card to another: straight up, down or across where they face each other, else straight from middle to
 * middle, else around what is in the way. `aside` keeps two moves between the same cards apart.
 */
function wayBetween(from, to, obstacles, aside, margin) {
    const [a, b] = [rectCenter(from), rectCenter(to)];
    const facing = (at, size) => {
        const lo = Math.max(from[at], to[at]) + 12, hi = Math.min(from[at] + from[size], to[at] + to[size]) - 12;
        const steps = lo > hi ? [] : Array.from({ length: 13 }, (_, i) => (lo + hi) / 2 + aside + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 10);
        return steps.filter((v) => v >= lo && v <= hi);
    };
    const ways = [
        ...facing('x', 'w').map((x) => (b.y > a.y ? [{ x, y: from.y + from.h }, { x, y: to.y }] : [{ x, y: from.y }, { x, y: to.y + to.h }])),
        ...facing('y', 'h').map((y) => (b.x > a.x ? [{ x: from.x + from.w, y }, { x: to.x, y }] : [{ x: from.x, y }, { x: to.x + to.w, y }])),
    ];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const [p, q] = [normalOffset(a, angle, aside), normalOffset(b, angle, aside)];
    const straight = [polygonBorderPoint(cornersOf(from), p, q), polygonBorderPoint(cornersOf(to), q, p)];
    return [...ways, straight].find((way) => !obstacles.some((rect) => runsThrough(way, expandRect(rect, 2)))) || routeAround({ source: from, target: to, obstacles, margin }) || straight;
}

export function layoutCynefin(chart) {
    const { origin, config, style, notation } = chart;
    const { cardWidth = 150, padding = 18, minHeight = 190, domains = {} } = config;
    // the cards stand further apart when there are arrows to go between them
    const gap = chart.relations.some(({ kind }) => kind === 'cynefinMove') ? config.gapWithMoves ?? 26 : config.gap ?? 10;
    const items = chart.of('cynefinItem');
    const domainOf = (item) => (Object.hasOwn(COLOURS, item.element.domain) ? item.element.domain : NONE);
    const cardsOf = (domain) => items.filter((item) => domainOf(item) === domain);
    const heights = new Map(items.map((item) => [item, Math.max(30, chart.measure(item.element.name, { width: cardWidth - 16 }).h + 12)]));
    const heightOf = (item) => heights.get(item);
    const fields = FIELDS.flat();

    // ── the middle: its name and its cards, in as many columns as make it wider than high ──
    const lost = cardsOf(NONE);
    const across = Math.max(1, Math.round(Math.sqrt(lost.length / 2.5)));
    const nameHeight = chart.measure('0', { bold: true, size: 1 }).h;
    const lostRows = [];
    for (let i = 0; i < lost.length; i += across) { const row = lost.slice(i, i + across); lostRows.push({ row, h: Math.max(...row.map(heightOf)) }); }
    const lostWidth = Math.max(chart.measure(domains[NONE]?.name, { bold: true, size: 1 }).w + 24, lost.length ? Math.min(across, lost.length) * (cardWidth + gap) - gap : 0);
    const lostHeight = nameHeight + lostRows.reduce((sum, { h }) => sum + gap + h, 0);
    const a = lostWidth / 2 / HELD + 8;
    const b = Math.max(40, lostHeight / 2 / HELD + 8);

    // ── the four around it: columns of cards, of which the outer one always goes past the middle ──
    const most = Math.max(...fields.map((domain) => cardsOf(domain).length));
    const columns = Math.min(8, Math.max(2, Math.ceil(Math.sqrt(most / 4))));
    const half = Math.max(columns * (cardWidth + gap) - gap + padding * 2, a + cardWidth + padding * 2);
    const left = origin.x, middle = left + half, right = middle + half, top = origin.y;
    const heads = Object.fromEntries(fields.map((domain) => {
        const width = Math.max(cardWidth, half - a - padding * 2);
        const name = chart.measure(domains[domain]?.name, { width, bold: true, size: 2 });
        return [domain, { width, name, h: name.h + chart.measure(domains[domain]?.way, { width, size: -1 }).h }];
    }));
    /** The cards of a domain in rows below its heading, clear of the middle (which reaches b up and down from `centre`). */
    const fill = (domain, onRight, from, centre) => {
        const cards = cardsOf(domain);
        const rows = [];
        const xOf = (c) => (onRight ? right - padding - cardWidth - c * (cardWidth + gap) : left + padding + c * (cardWidth + gap));
        let y = from + padding + heads[domain].h + gap;
        for (let i = 0; i < cards.length;) {
            for (let n = Math.min(columns, cards.length - i); n > 0; n -= 1) {
                const row = cards.slice(i, i + n);
                const h = Math.max(...row.map(heightOf));
                const free = Array.from({ length: columns }, (_, c) => ({ x: xOf(c), y, w: cardWidth, h }))
                    .filter((box, c) => c === 0 || !overlap(expandRect(box, gap), { x: middle - a, y: centre - b, w: a * 2, h: b * 2 }));
                if (free.length < n && n > 1) continue;
                rows.push(...free.slice(0, n).sort((one, other) => one.x - other.x).map((box, k) => ({ item: row[k], box })));
                i += n;
                y += h + gap;
                break;
            }
        }
        return { cards: rows, bottom: y - gap + padding };
    };
    // the upper two are as high as they need: how many columns there are lower down follows from how high that is
    const least = top + Math.max(minHeight, b + 20);
    const enough = (steps) => FIELDS[0].every((domain, i) => fill(domain, i === 1, top, least + steps * 16).bottom <= least + steps * 16);
    let [few, steps] = [-1, 0];
    while (!enough(steps)) [few, steps] = [steps, steps * 2 || 1];
    while (steps - few > 1) { const half = (few + steps) >> 1; if (enough(half)) steps = half; else few = half; }
    const centre = least + steps * 16;
    const laid = Object.fromEntries([...FIELDS[0].map((domain, i) => [domain, fill(domain, i === 1, top, centre)]), ...FIELDS[1].map((domain, i) => [domain, fill(domain, i === 1, centre, centre)])]);
    const bottom = Math.max(centre + Math.max(minHeight, b + 20), ...FIELDS[1].map((domain) => laid[domain].bottom));
    let y = centre - lostHeight / 2 + nameHeight;
    laid[NONE] = { cards: lostRows.flatMap(({ row, h }) => {
        y += gap + h;
        return row.map((item, k) => ({ item, box: { x: middle - (row.length * (cardWidth + gap) - gap) / 2 + k * (cardWidth + gap), y: y - h, w: cardWidth, h } }));
    }) };

    // ── the ground: four fields with soft borders, the middle over them ──
    const swing = (from, to, sign) => Array.from({ length: 25 }, (_, i) => {
        const t = i / 24, off = sign * BEND * Math.sin(Math.PI * t);
        return from.x === to.x ? { x: from.x + off, y: from.y + (to.y - from.y) * t } : { x: from.x + (to.x - from.x) * t, y: from.y + off };
    });
    const heart = { x: middle, y: centre };
    const up = swing({ x: middle, y: top }, heart, 1), down = swing({ x: middle, y: bottom }, heart, -1);
    const west = swing({ x: left, y: centre }, heart, -1), east = swing({ x: right, y: centre }, heart, 1);
    const outlines = {
        complex: [{ x: left, y: top }, ...up, ...[...west].reverse()], complicated: [{ x: right, y: top }, ...up, ...[...east].reverse()],
        chaotic: [{ x: left, y: bottom }, ...down, ...[...west].reverse()], clear: [{ x: right, y: bottom }, ...down, ...[...east].reverse()],
    };
    const blob = Array.from({ length: 72 }, (_, i) => {
        const c = Math.cos((i * Math.PI) / 36), s = Math.sin((i * Math.PI) / 36);
        return { x: middle + a * Math.sign(c) * Math.abs(c) ** (2 / ROUND), y: centre + b * Math.sign(s) * Math.abs(s) ** (2 / ROUND) };
    });
    const ground = style.background || '--cl-bg';
    const back = fields.map((domain) => ({ op: 'polygon', points: outlines[domain], stroke: null, fill: chart.color(COLOURS[domain]), fillAlpha: 0.16, lineWidth: 0 }));
    for (const border of [up, down, west, east]) back.push({ op: 'polyline', points: border, stroke: ground, lineWidth: 3 });
    back.push({ op: 'polygon', points: blob, stroke: '--cl-border', fill: ground, lineWidth: 1 });
    const titles = FIELDS.flatMap((row, i) => row.flatMap((domain, k) => {
        const { width, name } = heads[domain];
        const box = { x: k ? right - padding - width : left + padding, y: (i ? centre : top) + padding, w: width, align: k ? 'right' : 'left', valign: 'top' };
        return [chart.text(domains[domain]?.name, { ...box, bold: true, size: 2 }), chart.text(domains[domain]?.way, { ...box, y: box.y + name.h, size: -1 })];
    }));
    titles.push(chart.text(domains[NONE]?.name, { x: middle, y: centre - lostHeight / 2, valign: 'top', bold: true, size: 1 }));
    back.push(...titles.flatMap(({ ops }) => ops));

    // ── the cards ──
    const parts = new Map();
    for (const { item, box } of Object.values(laid).flatMap(({ cards }) => cards)) {
        const { stroke, fill: own, lineWidth } = item.style;
        parts.set(item.id, { rect: box, label: { x: box.x + 8, y: box.y + 6, w: box.w - 16, h: box.h - 12 }, ops: [{ op: 'roundRect', ...box, radius: 5, stroke, fill: own, lineWidth }, ...chart.text(item.element.name, { x: box.x + 8, y: box.y, w: box.w - 16, h: box.h }).ops] });
    }

    // ── the moves: straight where nothing is in the way ──
    const links = new Map();
    const front = [];                                                    // their names: no other move runs over one
    const boxes = [...[...parts].map(([id, { rect }]) => ({ id, rect })), ...titles.filter(({ rect }) => rect).map(({ rect }) => ({ id: null, rect }))];
    const taken = boxes.map(({ rect }) => rect);
    const moves = chart.relations.filter(({ kind, source, target }) => kind === 'cynefinMove' && source !== target);
    const pairs = new Map();
    for (const { id, source, target } of moves) { const pair = [source, target].sort().join(' '); pairs.set(pair, [...(pairs.get(pair) || []), id]); }
    for (const { id, source, target, relation, style: own } of moves) {
        const from = parts.get(source).rect, to = parts.get(target).rect;
        const same = pairs.get([source, target].sort().join(' '));
        // (the middle is in the way of a move between two of the others)
        const heartland = [source, target].some((end) => domainOf(chart.item(end)) === NONE) ? [] : [{ x: middle - a, y: centre - b, w: a * 2, h: b * 2 }];
        const obstacles = [...boxes.filter((box) => box.id !== source && box.id !== target).map((box) => box.rect), ...heartland];
        const aside = clamp((same.indexOf(id) - (same.length - 1) / 2) * 14, -40, 40) * (source < target ? 1 : -1);
        const points = softCorners(wayBetween(from, to, obstacles, aside, gap / 2), 8);
        const last = points.length - 1;
        const head = arrowheadOp('open', points[last], segmentAngle(points[last - 1], points[last]), { notation, style: own, lineWidth: own.lineWidth });
        const ops = [{ op: 'polyline', points: shortenPolyline(points, 0, 1), stroke: own.stroke, lineWidth: own.lineWidth, dash: notation.lineStyles?.dashed || [6, 4] }, ...(head ? [head] : [])];
        const size = chart.measure(relation.name, { width: cardWidth * 0.8, maxLines: 2 });
        if (size.w) {
            const label = labelOn(points, { w: Math.ceil(size.w) + 8, h: size.h + 2 }, (r) => ![...taken, ...heartland].some((rect) => overlap(r, expandRect(rect, 2))));
            taken.push(label);
            front.push({ op: 'roundRect', ...label, radius: 3, stroke: null, fill: ground, lineWidth: 0 }, ...chart.text(relation.name, { ...label, maxLines: 2 }).ops);
        }
        links.set(id, { points: points.map((p) => ({ x: round1(p.x), y: round1(p.y) })), ops, label: false });
    }

    // ── the domain under a point, and the card there that comes after it ──
    const domainAt = (p) => (polygonContains(blob, p) ? NONE : fields.find((domain) => polygonContains(outlines[domain], p)) || FIELDS[p.y < centre ? 0 : 1][p.x < middle ? 0 : 1]);
    const others = (domain, id) => laid[domain].cards.filter(({ item }) => item.id !== id);
    return {
        parts, back, front, links, bounds: { x: left, y: top, w: right - left, h: bottom - top },
        place: (p, { id }) => {
            const domain = domainAt(p);
            const after = others(domain, id).find(({ box }) => p.y < box.y - gap / 2 || (p.y <= box.y + box.h + gap / 2 && p.x < box.x + box.w / 2));
            return { props: { domain }, before: after?.item.id ?? null };
        },
        nudge: (id, dx, dy) => {
            const domain = domainOf(chart.item(id));
            const to = laid[domain].cards.findIndex(({ item }) => item.id === id) + dy;
            if (dy && to >= 0 && to < laid[domain].cards.length) return { props: { domain }, before: others(domain, id)[to]?.item.id ?? null };
            // over the border: into the domain that lies that way
            const row = FIELDS.findIndex((list) => list.includes(domain));
            const next = row < 0 ? FIELDS[dy > 0 ? 1 : 0][dx > 0 ? 1 : 0] : FIELDS[row + dy]?.[FIELDS[row].indexOf(domain) + dx];
            return next ? { props: { domain: next }, before: null } : null;
        },
    };
}
