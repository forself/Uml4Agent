/**
 * sides.js — on which side of a node something sits or a line ends (pure geometry, no DOM).
 *
 * A relation kind may say in its legend entry which sides it keeps to (`sides`); the router of edge-router.js then gets
 * them as anchors, and the bends of a line that has to find its way between other shapes. An end the user fixed, a line
 * with bends of its own and a line that is not right-angled stay as they are.
 *
 *   sides: "flow"    a flow that runs on in the direction of the diagram: it leaves ahead and enters from behind as long as
 *                    there is room between the two, and turns in a gap between the shapes on its way. A diamond (a gateway,
 *                    a decision) that several flows leave sends the ones that are not level with it out at its two other
 *                    corners, and takes several in likewise, so its branches fan out with one bend each. From a node on the
 *                    border of another a flow leaves outwards.
 *   sides: "across"  a line between things that lie one after the other across that direction (a message between two pools):
 *                    it leaves and enters on the sides that face each other, straight across where both ends allow it, else
 *                    through a gap beside what is in the way; several of them on one side of a node spread over it.
 */
import { rectCenter, clamp } from './geometry.js';

const ROOM = 10;           // what a line needs beside a shape
const OFF = 14;            // so far from a shape a line bends (its arrowhead ends before), and from a line beside it
const FAR = 200;           // so far to the side of its two ends a line looks for a gap

/** Whether an element may sit on the border of another: always (a pin, a port), or for some values of one of its properties (an event that waits). */
export function sitsOnBorder(spec, element) {
    const rule = spec?.onBorder;
    return rule && typeof rule === 'object' ? !!rule.values?.includes(element?.[rule.property]) : !!rule;
}

/** The side of `owner` that a node lies across, or null when it is wholly inside or away from it. Rectangles. */
export function borderSide(node, owner) {
    const c = rectCenter(node);
    const inwards = { bottom: owner.y + owner.h - c.y, top: c.y - owner.y, right: owner.x + owner.w - c.x, left: c.x - owner.x };
    const reach = { bottom: node.h / 2, top: node.h / 2, right: node.w / 2, left: node.w / 2 };
    if (Object.keys(inwards).some((side) => inwards[side] < -reach[side] - 1)) return null;
    const near = Object.keys(inwards).filter((side) => Math.abs(inwards[side]) <= reach[side] + 1);
    return near.sort((a, b) => Math.abs(inwards[a]) - Math.abs(inwards[b]))[0] ?? null;
}

/** The band with the name of a pool or lane: nothing else belongs there. */
export function nameBand({ rect: { x, y, w, h }, content }) {
    return content.headerW ? { x, y, w: content.headerW, h } : content.headerH ? { x, y, w, h: content.headerH } : null;
}

/**
 * Whether the flow of a diagram runs from left to right: the way its first pool or lane lies that has a step in it (the
 * first of all, if none has) — first in the document, not by its size, which an arrangement changes; without pools and
 * lanes, as autoLayout.direction says. `nodeById` = the nodes of its layout.
 */
export function runsSideways(diagram, nodeById, rules) {
    const isBand = (node) => node?.shape === 'swimlane';
    const bands = (diagram.nodes || []).map((view) => nodeById.get(view.ref)).filter(isBand);
    const band = bands.find(({ element }) => element.members?.some((id) => nodeById.has(id) && !isBand(nodeById.get(id)))) || bands[0];
    return band ? band.content.horizontal : (rules?.autoLayout?.direction?.[diagram.type] ?? rules?.autoLayout?.direction?.default) === 'LR';
}

const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
const TURN = { top: 'left', left: 'top', bottom: 'right', right: 'bottom' };             // the diagram read with x and y exchanged
const turned = (r) => ({ x: r.y, y: r.x, w: r.h, h: r.w });

const crossed = (solids, x0, x1, y0, y1) => solids.filter((r) => r.x < x1 && r.x + r.w > x0 && r.y < y1 && r.y + r.h > y0);

/** The two sides of a flow from s to t (rectangles of a diagram that runs from left to right), or null: the ones that face each other. */
function flowSides(s, t, { sourceFan, targetFan, outward, solids }) {
    const a = rectCenter(s), b = rectCenter(t);
    const below = b.y > a.y;
    // whether a line that turns once, at (x, y), is free
    const isFree = (x, y) => !crossed(solids, x, x, Math.min(a.y, b.y), Math.max(a.y, b.y)).length && !crossed(solids, Math.min(a.x, b.x), Math.max(a.x, b.x), y, y).length;
    if (outward === 'top' || outward === 'bottom') {
        if ((outward === 'bottom' ? b.y - (s.y + s.h) : s.y - b.y) <= ROOM) return null;
        return [outward, t.x > a.x + ROOM ? 'left' : t.x + t.w < a.x - ROOM ? 'right' : OPPOSITE[outward]];
    }
    if (outward) return (outward === 'right' ? t.x - (s.x + s.w) : s.x - (t.x + t.w)) > ROOM ? [outward, OPPOSITE[outward]] : null;
    if (sourceFan && Math.abs(b.y - a.y) > s.h / 2 + ROOM && isFree(a.x, b.y)) {
        if (t.x > a.x + ROOM) return [below ? 'bottom' : 'top', 'left'];
        if (t.x + t.w < a.x - ROOM) return [below ? 'bottom' : 'top', 'right'];
    }
    if (targetFan && Math.abs(b.y - a.y) > t.h / 2 + ROOM && isFree(b.x, a.y)) {
        if (s.x + s.w < b.x - ROOM) return ['right', below ? 'top' : 'bottom'];
        if (s.x > b.x + ROOM) return ['left', below ? 'top' : 'bottom'];
    }
    // (two that are almost level are left to the router, which draws a straight line)
    return t.x >= s.x + s.w + ROOM && Math.abs(b.y - a.y) > ROOM ? ['right', 'left'] : null;
}

/** The stretches between x0 and x1 where a line can run from y0 to y1 without touching one of the rectangles. */
function gapsIn(solids, x0, x1, y0, y1) {
    const cuts = crossed(solids, x0, x1, y0, y1).map((r) => [r.x, r.x + r.w]).sort((a, b) => a[0] - b[0]);
    const out = [];
    let at = x0;
    for (const [from, to] of [...cuts, [x1, x1]]) {
        if (from - at >= ROOM * 2) out.push([at, from]);
        at = Math.max(at, to);
    }
    return out;
}

/**
 * What the legend entries say about the ends and the bends of the relations of a diagram.
 * @param {object[]} views  the edges of the diagram
 * @param {object} options  { relationOf: view → relation or null, specOf: kind → legend entry, nodes, nodeById, ownerOf: id →
 *                          id of what holds it, sideways: the diagram runs from left to right }
 * @returns {Map<string, { sourceAnchor?, targetAnchor?, waypoints?, routing? }>} by relation id, for the router only: nothing is stored
 */
export function sidesFor(views, { relationOf, specOf, nodes, nodeById, ownerOf, sideways }) {
    const out = new Map();
    // everything is reckoned as if the diagram ran from left to right; else x and y are exchanged
    const read = sideways ? (r) => r : turned;
    const name = (side) => (sideways ? side : TURN[side]);
    const bends = (points) => points.map(([x, y]) => (sideways ? { x, y } : { x: y, y: x }));
    const holds = (outer, id) => { for (let at = ownerOf.get(id), n = 0; at !== undefined && n < 50; at = ownerOf.get(at), n += 1) if (at === outer) return true; return false; };
    const bands = nodes.filter((node) => node.spec.crossable).map(nameBand).filter(Boolean).map(read);
    const between = (source, target) => [...bands, ...nodes.filter((node) => !node.spec.crossable && node !== source && node !== target
        && !holds(node.id, source.id) && !holds(node.id, target.id)).map((node) => read(node.rect))];
    // the best place in some gaps for the upright part of a line from y0 to y1: together with a line that has an end in
    // common with it, in the middle, near one of the sides where the gap is wide, or beside what already runs there.
    // blocks(x) = how much would be in the way of the rest of the line, away(x) = how far x is from where it is wanted
    const uprights = [];
    const placeIn = (gaps, y0, y1, ends, away, blocks = () => 0) => {
        const isRelated = (line) => line.ends.some((id) => ends.includes(id));
        let best = null;
        for (const [from, to] of gaps) {
            const isOpen = (x) => x >= from + ROOM && x <= to - ROOM && !uprights.some((line) => Math.abs(line.x - x) < OFF && line.y0 < y1 && line.y1 > y0 && !isRelated(line));
            const middle = (from + to) / 2;
            const starts = to - from > OFF * 4 ? [middle, from + OFF * 2, to - OFF * 2] : [middle];
            for (const [x, cost] of [
                ...uprights.filter((line) => isRelated(line) && isOpen(line.x)).map(({ x }) => [x, -1]),
                ...starts.map((start) => [0, OFF, -OFF, OFF * 2, -OFF * 2].map((d) => start + d).find(isOpen) ?? start).map((x) => [x, away(x)]),
            ]) if (!best || blocks(x) * 1e4 + cost < best.cost) best = { x, cost: blocks(x) * 1e4 + cost };
        }
        if (best) uprights.push({ x: best.x, y0, y1, ends });
        return best?.x;
    };

    const lines = [];
    const leaving = new Map(), entering = new Map();         // how many flows leave and enter a node
    for (const view of views) {
        const relation = relationOf(view);
        const rule = relation && specOf(relation.kind).sides;
        const source = rule && nodeById.get(relation.source), target = rule && nodeById.get(relation.target);
        if (!source || !target || source === target) continue;
        if (rule === 'flow') { leaving.set(source, (leaving.get(source) || 0) + 1); entering.set(target, (entering.get(target) || 0) + 1); }
        if (view.sourceAnchor || view.targetAnchor || view.waypoints?.length || !['orthogonal', 'auto'].includes(view.routing)) continue;
        lines.push({ id: relation.id, rule, source, target, s: read(source.rect), t: read(target.rect), routed: view.routing === 'auto' });
    }

    for (const { id, source, target, s, t, routed } of lines.filter((line) => line.rule === 'flow')) {
        const owner = sitsOnBorder(source.spec, source.element) ? nodeById.get(ownerOf.get(source.id)) : null;
        const edge = owner && owner !== target ? borderSide(source.rect, owner.rect) : null;
        const outward = edge && (sideways ? edge : TURN[edge]);
        const solids = between(source, target);
        const pair = routed ? null : flowSides(s, t, {
            solids, outward,
            sourceFan: source.shape === 'diamond' && leaving.get(source) > 1, targetFan: target.shape === 'diamond' && entering.get(target) > 1,
        });
        // a line that goes round other nodes finds its own way, but never leads through what its source sits on
        if (!pair && outward) out.set(id, { sourceAnchor: { side: edge, t: 0.5 }, routing: 'auto' });
        if (!pair) continue;
        const found = { sourceAnchor: { side: name(pair[0]), t: 0.5 }, targetAnchor: { side: name(pair[1]), t: 0.5 } };
        if (pair[0] === 'right' && pair[1] === 'left') {
            const from = s.x + s.w, to = t.x, a = rectCenter(s).y, b = rectCenter(t).y, y0 = Math.min(a, b), y1 = Math.max(a, b);
            const inTheWay = (x) => crossed(solids, from, x, a, a).length + crossed(solids, x, to, b, b).length;
            const x = placeIn(gapsIn(solids, from, to, y0, y1), y0, y1, [source.id, target.id], (at) => Math.abs(at - (from + to) / 2), inTheWay);
            if (x !== undefined) found.waypoints = bends([[x, a], [x, b]]);
        }
        out.set(id, found);
    }

    const across = lines.filter(({ rule, s, t }) => rule === 'across' && (t.y >= s.y + s.h || s.y >= t.y + t.h));
    // the ends that meet one side of a node: spread over it, in the order of what they come from
    const slots = new Map();
    for (const line of across) {
        line.down = line.t.y > line.s.y;
        for (const [end, node, own, other] of [['a', line.source, line.s, line.t], ['b', line.target, line.t, line.s]]) {
            const key = `${node.id}|${(end === 'a') === line.down}`;
            slots.set(key, [...(slots.get(key) || []), { line, end, own, at: clamp(rectCenter(other).x, own.x, own.x + own.w) }]);
        }
    }
    for (const list of slots.values()) list.sort((p, q) => p.at - q.at).forEach(({ line, end, own }, i) => { line[end] = own.x + own.w * (i + 1) / (list.length + 1); });
    for (const line of across) {
        const { s, t, source, target, down } = line;
        // straight across where that is possible: at the place of the narrower end, if it lies within the other one
        const [lead, other] = s.w <= t.w ? [line.a, t] : [line.b, s];
        if (lead < other.x + ROOM / 2 || lead > other.x + other.w - ROOM / 2) continue;
        const [y0, y1] = down ? [s.y + s.h, t.y] : [t.y + t.h, s.y];
        const solids = line.routed ? [] : between(source, target);
        if (crossed(solids, lead, lead, y0, y1).length) line.past = { lead, other, y0, y1, solids };
        else { line.a = lead; line.b = lead; uprights.push({ x: lead, y0, y1, ends: [source.id, target.id] }); }
    }
    for (const line of across) {
        const { s, t, down, past } = line;
        if (past) {
            // something stands in the way: out of the narrower end, aside, and on through the nearest gap
            const { lead, other, y0, y1, solids } = past;
            const x = placeIn(gapsIn(solids, Math.min(s.x, t.x) - FAR, Math.max(s.x + s.w, t.x + t.w) + FAR, y0, y1), y0, y1, [], (at) => Math.abs(at - lead));
            const fromSource = other === t;
            const [near, far] = fromSource === down ? [y0 + OFF, y1 - OFF] : [y1 - OFF, y0 + OFF];
            const points = [[lead, near], [x, near]];
            if (x >= other.x + ROOM && x <= other.x + other.w - ROOM) line[fromSource ? 'b' : 'a'] = x;
            else points.push([x, far], [fromSource ? line.b : line.a, far]);
            if (x !== undefined) line.waypoints = bends(fromSource ? points : points.reverse());
        }
        out.set(line.id, {
            sourceAnchor: { side: name(down ? 'bottom' : 'top'), t: (line.a - s.x) / (s.w || 1) },
            targetAnchor: { side: name(down ? 'top' : 'bottom'), t: (line.b - t.x) / (t.w || 1) },
            ...(line.waypoints ? { waypoints: line.waypoints } : {}),
        });
    }
    return out;
}
