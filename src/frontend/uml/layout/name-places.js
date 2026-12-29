/**
 * name-places.js — names that stand outside their shape or on a line, put where nothing is in the way (pure geometry).
 *
 * The name of an event or a gateway stands outside its shape, and lines meet the shape itself. So the name goes below as
 * long as nothing leaves there; else to the first of the other places that is free — above, beside the line, at a side.
 * Then the name on a line: in the middle as everywhere, or slid along the line until it is clear of shapes, of other
 * names and of the border of a pool or lane. Where nothing is free, the place with the least in it is taken.
 *
 * Only names with the label position "free" and names on relation kinds with `sides` (sides.js) are moved, and of these
 * only the ones the user has not moved.
 */
import { pointAtLength, polylineLength, boundsOfPoints, distance, clamp } from './geometry.js';
import { nameBand } from './sides.js';

const GAP = 4;
const ASIDE = 9;           // a name beside the line that leaves its shape: clear of a mark at the start of that line
const BESIDE = 6;
const STEP = 8;            // how far a name on a line is slid at a time …
const FROM_END = 16;       // … and how near it may come to an end
const CORNER = 4;          // it stands beside one piece of a line that turns, so far from the corners
const HEAD = { length: 12, half: 6 };

/** Whether the segment a–b comes into the rectangle. */
function touches(a, b, r) {
    let from = 0, to = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.w - a.x], [-dy, a.y - r.y], [dy, r.y + r.h - a.y]]) {
        if (p === 0) { if (q <= 0) return false; continue; }
        if (p < 0) from = Math.max(from, q / p); else to = Math.min(to, q / p);
        if (from >= to) return false;
    }
    return true;
}
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The room of an arrowhead at p on a line that comes from q. */
function headBox(p, q) {
    const angle = Math.atan2(q.y - p.y, q.x - p.x), c = Math.cos(angle), s = Math.sin(angle);
    return boundsOfPoints([[0, HEAD.half], [0, -HEAD.half], [HEAD.length, HEAD.half], [HEAD.length, -HEAD.half]].map(([along, off]) => ({ x: p.x + along * c - off * s, y: p.y + along * s + off * c })));
}

/** The places of a text of w × h around the rectangle r, best first: { x, y, align }. */
function around(r, w, h) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const below = r.y + r.h + GAP, above = r.y - GAP - h;
    return [
        { x: cx - w / 2, y: below, align: 'center' }, { x: cx - w / 2, y: above, align: 'center' },
        { x: cx + ASIDE, y: below, align: 'left' }, { x: cx - ASIDE - w, y: below, align: 'right' },
        { x: cx + ASIDE, y: above, align: 'left' }, { x: cx - ASIDE - w, y: above, align: 'right' },
        { x: r.x + r.w + BESIDE, y: cy - h / 2, align: 'left' }, { x: r.x - BESIDE - w, y: cy - h / 2, align: 'right' },
    ];
}

/** The points where a line begins, turns and ends. */
const cornersOf = (points) => points.filter((p, i) => {
    const a = points[i - 1], b = points[i + 1];
    return !a || !b || Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > 0.01;
});

/** The piece of a line that the point so far along it lies on. */
function pieceAt(points, d) {
    let i = 1;
    for (let left = d - distance(points[0], points[1]); left > 0 && i < points.length - 1; i += 1) left -= distance(points[i], points[i + 1]);
    return [points[i - 1], points[i]];
}

/** v, moved so that what reaches `half` to both sides of it stays between p and q — where these are far enough apart. */
const within = (v, p, q, half) => (Math.abs(p - q) < 2 * half ? v : clamp(v, Math.min(p, q) + half, Math.max(p, q) - half));

/** The places of a text of w × h on a line: from its middle to its ends, above it (or below) where it is flat, else beside it. */
function* along(points, w, h) {
    const total = polylineLength(points), corners = cornersOf(points);
    for (let off = 0; off === 0 || off < total / 2 - FROM_END; off += STEP) {
        for (const d of off ? [total / 2 - off, total / 2 + off] : [total / 2]) {
            const { point, angle } = pointAtLength(points, d);
            const [a, b] = pieceAt(corners, d);
            if (Math.abs(Math.cos(angle)) >= 0.9) {
                const x = within(point.x, a.x, b.x, w / 2 + CORNER) - w / 2;
                yield* [{ x, y: point.y - BESIDE - h, align: 'center' }, { x, y: point.y + BESIDE, align: 'center' }];
            } else {
                const y = within(point.y, a.y, b.y, h / 2 + CORNER) - h / 2;
                yield* [{ x: point.x + BESIDE, y, align: 'left' }, { x: point.x - BESIDE - w, y, align: 'right' }];
            }
        }
    }
}

/** The rectangles an arrangement keeps free for a node whose outline is `rect`: that, its name below and, where flows run downwards, a free name beside what leaves there. */
export function roomOf({ labelBounds, content }, rect, downwards) {
    if (!labelBounds) return [rect];
    const { w, h } = labelBounds, x = rect.x + rect.w / 2, y = rect.y + rect.h + GAP;
    return [rect, { x: x - w / 2, y, w, h }, ...(downwards && content.labelPosition === 'free' ? [{ x: x + ASIDE, y, w, h }] : [])];
}

const anchorX = (place, w) => (place.align === 'center' ? place.x + w / 2 : place.align === 'left' ? place.x : place.x + w);

/** Put the free names of laid-out nodes and lines where they are read best: rewrites content.label, labelBounds and edge.labels. */
export function placeNames(nodes, edges) {
    const free = nodes.filter((node) => node.content.labelPosition === 'free' && node.content.label);
    const named = edges.filter((edge) => edge.spec.sides && edge.labels.length === 1 && !edge.view.labels?.[edge.labels[0].key]);
    if (!free.length && !named.length) return;
    const lines = [];
    for (const edge of edges) for (let i = 1; i < edge.points.length; i += 1) lines.push([edge.points[i - 1], edge.points[i]]);
    const solid = edges.flatMap(({ points, sourceHead, targetHead }) => [
        ...(sourceHead !== 'none' ? [headBox(points[0], points[1])] : []),
        ...(targetHead !== 'none' ? [headBox(points[points.length - 1], points[points.length - 2])] : []),
    ]);
    for (const node of nodes) {
        if (!node.isContainer) { solid.push(node.rect); continue; }
        const { x, y, w, h } = node.rect;                                   // of what holds others only the outline is in the way …
        const corners = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
        corners.forEach((corner, i) => lines.push([corner, corners[(i + 1) % 4]]));
        const band = nameBand(node);                                        // … and the band with its name
        if (band) solid.push(band);
    }
    const texts = edges.filter((edge) => !named.includes(edge)).flatMap((edge) => edge.labels.map((label) => label.bounds));
    const best = (places, w, h, own = null) => {
        let found = null;
        for (const place of places) {
            const box = { x: place.x - 3, y: place.y - 1, w: w + 6, h: h + 2 };
            const cost = solid.filter((r) => r !== own && overlap(r, box)).length * 4 + texts.filter((r) => overlap(r, box)).length * 3
                + lines.filter(([a, b]) => touches(a, b, box)).length * 2;
            if (!found || cost < found.cost) found = { ...place, cost };
            if (!cost) break;
        }
        texts.push({ x: found.x, y: found.y, w, h });
        return found;
    };
    for (const node of free) {
        const { w, h } = node.labelBounds;
        const { label } = node.content;
        const place = best(around(node.rect, w, h), w, h, node.rect);
        const y = place.y - node.rect.y;
        for (const line of label.lines) Object.assign(line, { x: anchorX(place, w) - node.rect.x, y: line.y + y - label.bounds.y, align: place.align });
        label.bounds = { x: place.x - node.rect.x, y, w, h };
        node.labelBounds = { x: place.x, y: place.y, w, h };
    }
    for (const edge of named) {
        const [label] = edge.labels;
        const place = best(along(edge.points, label.w, label.h), label.w, label.h);
        Object.assign(label, { x: anchorX(place, label.w), y: place.y, align: place.align, bounds: { x: place.x, y: place.y, w: label.w, h: label.h } });
    }
}
