/**
 * edge-router.js — turns a relation view (routing, waypoints, anchors) into a polyline in world coordinates.
 *
 * routing: straight (one segment, or through the waypoints), orthogonal (right angles between the two nodes),
 * auto (right angles that go around the other nodes — auto-route.js), curved (a smooth curve that leaves both nodes
 * at a right angle, or passes through the waypoints). Waypoints set by hand always win.
 * An anchor ({ side, t }) fixes where an end meets its node; without one the router picks the point.
 *
 * A curve is handed on as a polyline fine enough to look smooth: everything that works on the path of an edge
 * (hit testing, labels, arrowheads, trimming) then works on a curve as it is. What the user edits — the ends and
 * the waypoints — is the `route`.
 */
import {
    rectCenter, rectBorderPoint, ellipseBorderPoint, polygonBorderPoint, diamondPoints, pentagonPoints, pointOnRectSide, dedupePoints, clamp,
    distance,
} from './geometry.js';
import { routeAround } from './auto-route.js';
import { heightsIn } from '../render/custom-shape.js';

const ROUND_SHAPES = new Set(['ellipse', 'filledCircle', 'hollowCircle', 'bullseye', 'circleCross', 'circleText', 'ball']);

/** The rectangle edges attach to: a symbol with its name below (actor, time event) includes that label. */
function anchorRect(node) {
    return node.anchorRect || node.rect;
}

/** The outline of a node that is a polygon: the one the layout gave it (an item of a chart, a drawing with its name below), else the (first) polygon of a drawn shape that says so — a parallelogram, a trapezoid, a block arrow — or null. */
function outlinePolygon(node) {
    if (node.polygon || node.outline) return node.polygon || node.outline;
    const definition = node.shape === 'polygon' ? node.content?.definition : null;
    const polygon = definition?.ops?.find((op) => op.op === 'polygon');
    if (!polygon) return null;
    const r = node.rect;
    const sx = r.w / definition.w, { at } = heightsIn(definition, r.h);
    return polygon.points.map((p) => (Array.isArray(p) ? { x: r.x + p[0] * sx, y: r.y + at(p[1]) } : { x: r.x + p.x * sx, y: r.y + at(p.y) }));
}

/**
 * The ends of a right-angled path are found on the boxes of its nodes; where a node is a polygon with slanting sides
 * the end is moved along its segment onto the outline, so the line neither stops short of the shape nor enters it.
 */
function ontoOutlines(points, sourceNode, targetNode) {
    if (points.length < 2) return points;
    const move = (node, at, next) => {
        const outline = node && outlinePolygon(node);
        if (!outline) return at;
        const level = Math.abs(at.y - next.y) < 0.01;          // the segment runs along x
        let best = null;
        for (let i = 0; i < outline.length; i += 1) {
            const a = outline[i], b = outline[(i + 1) % outline.length];
            const a1 = level ? a.y : a.x, b1 = level ? b.y : b.x, here = level ? at.y : at.x;
            if (a1 === b1 || (a1 - here) * (b1 - here) > 0) continue;
            const t = (here - a1) / (b1 - a1);
            const hit = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
            const d = Math.hypot(hit.x - at.x, hit.y - at.y);
            if (!best || d < best.d) best = { d, hit };
        }
        return best ? best.hit : at;
    };
    const out = points.map((p) => ({ ...p }));
    out[0] = move(sourceNode, out[0], out[1]);
    out[out.length - 1] = move(targetNode, out[out.length - 1], out[out.length - 2]);
    return out;
}

/** Point on the node's outline, on the ray from its centre towards `toward`. */
export function nodeBorderPoint(node, toward) {
    const r = node.rect;
    if (node.outline) return polygonBorderPoint(node.outline, rectCenter(r), toward);
    if (ROUND_SHAPES.has(node.shape)) return ellipseBorderPoint(r, toward);
    switch (node.shape) {
        case 'diamond': return polygonBorderPoint(diamondPoints(r), rectCenter(r), toward);
        case 'polygon': {
            const outline = outlinePolygon(node);
            return outline ? polygonBorderPoint(outline, rectCenter(r), toward) : rectBorderPoint(anchorRect(node), toward);
        }
        case 'convexPentagon': return polygonBorderPoint(pentagonPoints(r, node.spec?.notch ?? 14, true), rectCenter(r), toward);
        case 'concavePentagon': return polygonBorderPoint(pentagonPoints(r, node.spec?.notch ?? 14, false), { x: r.x + r.w * 0.6, y: r.y + r.h / 2 }, toward);
        case 'bar': {
            // flows meet a fork / join bar perpendicularly, lined up with the node at the other end
            if (r.w >= r.h) return { x: clamp(toward.x, r.x + 4, r.x + r.w - 4), y: toward.y < r.y + r.h / 2 ? r.y : r.y + r.h };
            return { x: toward.x < r.x + r.w / 2 ? r.x : r.x + r.w, y: clamp(toward.y, r.y + 4, r.y + r.h - 4) };
        }
        default: return rectBorderPoint(anchorRect(node), toward);
    }
}

const RECT_OUTLINE = new Set([undefined, null, 'rect', 'compartmentBox', 'packageTab', 'foldedCorner', 'node3d', 'swimlane', 'regionBox', 'square', 'bar']);

/** The point an anchor names: on the side of the bounding box, brought onto the outline for shapes that are not boxes. */
export function anchorPoint(node, anchor) {
    const onBox = pointOnRectSide(anchorRect(node), anchor.side, anchor.t ?? 0.5);
    return !node.outline && (RECT_OUTLINE.has(node.shape) || node.anchorRect) ? onBox : nodeBorderPoint(node, onBox);
}

function anchorOrBorder(node, anchor, toward) {
    if (anchor && anchor.side && anchor.side !== 'auto') return anchorPoint(node, anchor);
    return nodeBorderPoint(node, toward);
}

function isHorizontal(side) { return side === 'left' || side === 'right'; }

/** The sides two nodes are joined at: the ones the anchors name, else the ones that face each other. */
function facingSides(sr, tr, view) {
    const sc = rectCenter(sr), tc = rectCenter(tr);
    const dx = tc.x - sc.x, dy = tc.y - sc.y;
    let sSide = view.sourceAnchor?.side;
    let tSide = view.targetAnchor?.side;
    const horizontal = sSide && sSide !== 'auto' ? isHorizontal(sSide) : Math.abs(dx) >= Math.abs(dy);
    if (!sSide || sSide === 'auto') sSide = horizontal ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top');
    if (!tSide || tSide === 'auto') tSide = horizontal ? (dx >= 0 ? 'left' : 'right') : (dy >= 0 ? 'top' : 'bottom');
    return { sSide, tSide };
}

const NEAR_IN_LINE = 6;

function orthogonal(sourceNode, targetNode, view) {
    const sr = anchorRect(sourceNode), tr = anchorRect(targetNode);
    const { sSide, tSide } = facingSides(sr, tr, view);
    const at = (node, side, t = 0.5) => (node.outline ? anchorPoint(node, { side, t }) : pointOnRectSide(anchorRect(node), side, t));
    const start = at(sourceNode, sSide, view.sourceAnchor?.t);
    const end = at(targetNode, tSide, view.targetAnchor?.t);
    const sH = isHorizontal(sSide), tH = isHorizontal(tSide);
    // two nodes that stand (almost) in line are joined by a straight line, without a jog of a pixel or two — unless
    // an end was fixed by hand (text is measured a little differently from one machine to the next, so what was
    // arranged in line on one may be a few pixels off on another)
    const free = !view.sourceAnchor && !view.targetAnchor;
    const turn = (a, b) => (view.turnAt && Math.abs(b - a) > view.turnAt * 2 ? a + Math.sign(b - a) * view.turnAt : (a + b) / 2);
    if (sH && tH) {
        if (free && Math.abs(start.y - end.y) <= NEAR_IN_LINE) return [start, { x: end.x, y: start.y }];
        const mx = turn(start.x, end.x);
        return dedupePoints([start, { x: mx, y: start.y }, { x: mx, y: end.y }, end]);
    }
    if (!sH && !tH) {
        if (free && Math.abs(start.x - end.x) <= NEAR_IN_LINE) return [start, { x: start.x, y: end.y }];
        const my = turn(start.y, end.y);
        return dedupePoints([start, { x: start.x, y: my }, { x: end.x, y: my }, end]);
    }
    if (sH) return dedupePoints([start, { x: end.x, y: start.y }, end]);
    return dedupePoints([start, { x: start.x, y: end.y }, end]);
}

function selfLoop(r) {
    const s = 24;
    return [
        { x: r.x + r.w - s, y: r.y },
        { x: r.x + r.w - s, y: r.y - s },
        { x: r.x + r.w + s, y: r.y - s },
        { x: r.x + r.w + s, y: r.y + s },
        { x: r.x + r.w, y: r.y + s },
    ];
}

/* ── curves ── */

const CURVE = { handle: 0.4, minHandle: 24, maxHandle: 140, step: 6 };
const OUTWARD = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const round2 = (v) => Math.round(v * 100) / 100;

function cubicAt(p0, c1, c2, p1, t) {
    const m = 1 - t;
    const a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t;
    return { x: round2(a * p0.x + b * c1.x + c * c2.x + d * p1.x), y: round2(a * p0.y + b * c1.y + c * c2.y + d * p1.y) };
}

/** The points of a cubic curve after its start: one piece per `step` of its length (8 … 48 pieces). */
function flattenCubic(p0, c1, c2, p1, step) {
    const pieces = clamp(Math.ceil((distance(p0, c1) + distance(c1, c2) + distance(c2, p1)) / step), 8, 48);
    const out = [];
    for (let i = 1; i <= pieces; i += 1) out.push(cubicAt(p0, c1, c2, p1, i / pieces));
    return out;
}

/** A smooth curve through the given points (Catmull-Rom): { points, mids } — mids = the middle of each span. */
function splineThrough(through, step) {
    const points = [{ x: through[0].x, y: through[0].y }];
    const mids = [];
    for (let i = 0; i < through.length - 1; i += 1) {
        const p0 = through[i - 1] || through[i], p1 = through[i], p2 = through[i + 1], p3 = through[i + 2] || through[i + 1];
        const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
        const c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
        points.push(...flattenCubic(p1, c1, c2, p2, step));
        mids.push(cubicAt(p1, c1, c2, p2, 0.5));
    }
    return { points: dedupePoints(points), mids };
}

/** Two nodes joined by one curve that leaves each of them at a right angle to the side it is on. */
function curveBetween(sourceNode, targetNode, view, options) {
    const { sSide, tSide } = facingSides(anchorRect(sourceNode), anchorRect(targetNode), view);
    const start = anchorPoint(sourceNode, { side: sSide, t: view.sourceAnchor?.t ?? 0.5 });
    const end = anchorPoint(targetNode, { side: tSide, t: view.targetAnchor?.t ?? 0.5 });
    const reach = clamp(distance(start, end) * options.handle, options.minHandle, options.maxHandle);
    const c1 = { x: start.x + OUTWARD[sSide].x * reach, y: start.y + OUTWARD[sSide].y * reach };
    const c2 = { x: end.x + OUTWARD[tSide].x * reach, y: end.y + OUTWARD[tSide].y * reach };
    return {
        points: dedupePoints([start, ...flattenCubic(start, c1, c2, end, options.step)]),
        route: [start, end],
        mids: [cubicAt(start, c1, c2, end, 0.5)],
        curved: true,
    };
}

/**
 * The path of an edge and what of it can be edited.
 * @returns {{ points: {x,y}[], route: {x,y}[], mids: {x,y}[]|null, curved: boolean }}
 *   points = the line as drawn; route = its ends and bends (the same list unless the edge is curved);
 *   mids = for a curve, the middle of each span of the route (where a new waypoint is picked up)
 */
export function routePath(args) {
    const { view = {}, sourceNode, targetNode = null, targetPoint = null, curve = null } = args;
    if ((view.routing || 'straight') !== 'curved') {
        const points = routeEdge(args);
        return { points, route: points, mids: null, curved: false };
    }
    const options = { ...CURVE, ...(curve || {}) };
    const waypoints = Array.isArray(view.waypoints) ? view.waypoints.map((p) => ({ x: p.x, y: p.y })) : [];
    let through;
    if (targetPoint) {
        through = dedupePoints([anchorOrBorder(sourceNode, view.sourceAnchor, waypoints[0] || targetPoint), ...waypoints, targetPoint]);
    } else if (sourceNode === targetNode) {
        const loop = splineThrough(selfLoop(anchorRect(sourceNode)), options.step);
        return { points: loop.points, route: [loop.points[0], loop.points[loop.points.length - 1]], mids: null, curved: true };
    } else if (!waypoints.length) {
        return curveBetween(sourceNode, targetNode, view, options);
    } else {
        const start = anchorOrBorder(sourceNode, view.sourceAnchor, waypoints[0]);
        const end = anchorOrBorder(targetNode, view.targetAnchor, waypoints[waypoints.length - 1]);
        through = dedupePoints([start, ...waypoints, end]);
    }
    if (through.length < 3) return { points: through, route: through, mids: null, curved: false };      // nothing to bend
    const spline = splineThrough(through, options.step);
    return { points: spline.points, route: through, mids: spline.mids, curved: true };
}

/**
 * The path of an edge as a polyline (see routePath for the editable route of a curve).
 * @param {object} args
 * @param {object} args.view          edge view: { routing, waypoints, sourceAnchor, targetAnchor }
 * @param {object} args.sourceNode    laid-out node { rect, shape, anchorRect? }
 * @param {object} [args.targetNode]  laid-out node, or omitted when targetPoint is given
 * @param {object} [args.targetPoint] free end point (note anchored to a relation, lost message …)
 * @param {Function} [args.obstacles] () → rectangles an `auto` route goes around (asked for only when needed)
 */
export function routeEdge({ view = {}, sourceNode, targetNode = null, targetPoint = null, obstacles = null, curve = null }) {
    const routing = view.routing || 'straight';
    if (routing === 'curved') return routePath({ view, sourceNode, targetNode, targetPoint, curve }).points;
    const waypoints = Array.isArray(view.waypoints) ? view.waypoints.map((p) => ({ x: p.x, y: p.y })) : [];
    if (targetPoint) {
        const start = anchorOrBorder(sourceNode, view.sourceAnchor, waypoints[0] || targetPoint);
        return dedupePoints([start, ...waypoints, targetPoint]);
    }
    if (sourceNode === targetNode) return selfLoop(anchorRect(sourceNode));
    if (routing === 'auto' && waypoints.length === 0) {
        const fixed = (anchor) => (anchor && anchor.side && anchor.side !== 'auto' ? anchor : null);
        const path = routeAround({
            source: anchorRect(sourceNode), target: anchorRect(targetNode), obstacles: obstacles ? obstacles() : [],
            sourceExit: fixed(view.sourceAnchor), targetExit: fixed(view.targetAnchor),
        });
        return ontoOutlines(path || orthogonal(sourceNode, targetNode, view), sourceNode, targetNode);       // boxed in: the plain right-angled route
    }
    if (routing === 'orthogonal' && waypoints.length === 0) return ontoOutlines(orthogonal(sourceNode, targetNode, view), sourceNode, targetNode);
    const start = anchorOrBorder(sourceNode, view.sourceAnchor, waypoints[0] || rectCenter(anchorRect(targetNode)));
    const end = anchorOrBorder(targetNode, view.targetAnchor, waypoints[waypoints.length - 1] || rectCenter(anchorRect(sourceNode)));
    return dedupePoints([start, ...waypoints, end]);
}
