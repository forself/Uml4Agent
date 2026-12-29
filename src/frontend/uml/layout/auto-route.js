/**
 * auto-route.js — a right-angled path between two rectangles that goes around the others (pure geometry).
 *
 * The search runs on the sparse grid spanned by the outlines of every rectangle pushed out by a margin: a path that
 * follows those lines keeps that margin from everything. Shortest length wins, with a price on every bend so the
 * result has as few corners as a person would draw (Dijkstra over grid point × travel direction).
 *
 *   routeAround({ source, target, obstacles, sourceExit?, targetExit?, margin?, bend? }) → [{ x, y }, …] | null
 *
 * `source` / `target` are rectangles; a path leaves and enters at the middle of a side (or at `…Exit`:
 * { side, t } when that end is fixed). null means there is no way through — the caller falls back to a plain route.
 * A rectangle that is nowhere (a position or a size that is no number, as in a damaged document) has no way to it and
 * is in nobody's way: no length can be compared with one that is not a number, and the search would never end.
 */

const SIDES = ['top', 'right', 'bottom', 'left'];
const OUT = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
const HORIZONTAL = 1;
const VERTICAL = 2;

function sidePoint(rect, side, t) {
    if (side === 'top') return { x: rect.x + rect.w * t, y: rect.y };
    if (side === 'bottom') return { x: rect.x + rect.w * t, y: rect.y + rect.h };
    if (side === 'left') return { x: rect.x, y: rect.y + rect.h * t };
    return { x: rect.x + rect.w, y: rect.y + rect.h * t };
}

/** Ways out of a rectangle: the point on its outline and the point one margin further out, per allowed side. */
function exits(rect, fixed, margin) {
    const sides = fixed && SIDES.includes(fixed.side) ? [fixed.side] : SIDES;
    return sides.map((side) => {
        const border = sidePoint(rect, side, fixed && SIDES.includes(fixed.side) ? (fixed.t ?? 0.5) : 0.5);
        const [ox, oy] = OUT[side];
        return { side, border, stub: { x: border.x + ox * margin, y: border.y + oy * margin }, axis: ox ? HORIZONTAL : VERTICAL };
    });
}

/** A minimal binary heap on [cost, order, …] tuples: equal costs come out in the order they went in. */
class Heap {
    constructor() { this.items = []; }
    get size() { return this.items.length; }
    push(item) {
        const a = this.items;
        a.push(item);
        let i = a.length - 1;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (a[parent][0] < a[i][0] || (a[parent][0] === a[i][0] && a[parent][1] <= a[i][1])) break;
            [a[parent], a[i]] = [a[i], a[parent]];
            i = parent;
        }
    }
    pop() {
        const a = this.items;
        const top = a[0];
        const last = a.pop();
        if (a.length) {
            a[0] = last;
            let i = 0;
            for (;;) {
                const l = i * 2 + 1, r = l + 1;
                let best = i;
                const less = (p, q) => a[p][0] < a[q][0] || (a[p][0] === a[q][0] && a[p][1] < a[q][1]);
                if (l < a.length && less(l, best)) best = l;
                if (r < a.length && less(r, best)) best = r;
                if (best === i) break;
                [a[best], a[i]] = [a[i], a[best]];
                i = best;
            }
        }
        return top;
    }
}

function simplify(points) {
    const out = [];
    for (const p of points) {
        const n = out.length;
        if (n && out[n - 1].x === p.x && out[n - 1].y === p.y) continue;
        if (n >= 2) {
            const a = out[n - 2], b = out[n - 1];
            if ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) { out[n - 1] = p; continue; }
        }
        out.push(p);
    }
    return out;
}

const routeCache = new Map();
const ROUTE_CACHE_LIMIT = 4000;

/**
 * routeAround with a memory: the same two boxes among the same obstacles give the same path, and a layout is
 * recomputed after every edit — so only the edges near what moved are searched again.
 */
export function routeAround(args) {
    const key = JSON.stringify([args.source, args.target, args.obstacles || [], args.sourceExit || null, args.targetExit || null, args.margin ?? 14, args.bend ?? 30]);
    let path = routeCache.get(key);
    if (path === undefined) {
        path = searchRoute(args);
        if (routeCache.size >= ROUTE_CACHE_LIMIT) routeCache.clear();
        routeCache.set(key, path);
    }
    return path ? path.map((p) => ({ x: p.x, y: p.y })) : null;
}

function searchRoute({ source, target, obstacles = [], sourceExit = null, targetExit = null, margin = 14, bend = 30 }) {
    // everything the path must stay out of, pushed out by the margin; a point on such an outline is still free
    const wall = (r) => ({ x1: r.x - margin, y1: r.y - margin, x2: r.x + r.w + margin, y2: r.y + r.h + margin });
    const somewhere = (shape) => Object.values(shape).every(Number.isFinite);
    if (![source, target].every((r) => somewhere(wall(r)))) return null;
    const walls = [source, target, ...obstacles].map(wall).filter(somewhere);
    const inside = (p) => walls.some((w) => p.x > w.x1 && p.x < w.x2 && p.y > w.y1 && p.y < w.y2);
    const free = (e) => somewhere(e.stub) && somewhere(e.border) && !inside(e.stub);
    const starts = exits(source, sourceExit, margin).filter(free);
    const ends = exits(target, targetExit, margin).filter(free);
    if (!starts.length || !ends.length) return null;

    const xs = [...new Set([...walls.flatMap((w) => [w.x1, w.x2]), ...starts.map((e) => e.stub.x), ...ends.map((e) => e.stub.x)])].sort((a, b) => a - b);
    const ys = [...new Set([...walls.flatMap((w) => [w.y1, w.y2]), ...starts.map((e) => e.stub.y), ...ends.map((e) => e.stub.y)])].sort((a, b) => a - b);
    const nx = xs.length, ny = ys.length;
    const xi = new Map(xs.map((v, i) => [v, i]));
    const yi = new Map(ys.map((v, i) => [v, i]));
    // a move along a grid line is free unless it runs through the inside of a wall; the walls a line meets are looked for once
    const rows = [], columns = [];
    const crossesH = (iy, xa, xb) => (rows[iy] ||= walls.filter((w) => ys[iy] > w.y1 && ys[iy] < w.y2)).some((w) => Math.max(xa, xb) > w.x1 && Math.min(xa, xb) < w.x2);
    const crossesV = (ix, ya, yb) => (columns[ix] ||= walls.filter((w) => xs[ix] > w.x1 && xs[ix] < w.x2)).some((w) => Math.max(ya, yb) > w.y1 && Math.min(ya, yb) < w.y2);

    const key = (ix, iy, axis) => (iy * nx + ix) * 3 + axis;
    const best = new Map();
    const from = new Map();
    const heap = new Heap();
    let order = 0;
    const goal = new Map();     // grid point of a target stub → that exit
    for (const e of ends) goal.set(yi.get(e.stub.y) * nx + xi.get(e.stub.x), e);
    for (const e of starts) {
        const ix = xi.get(e.stub.x), iy = yi.get(e.stub.y);
        const k = key(ix, iy, e.axis);
        best.set(k, 0);
        from.set(k, { start: e });
        heap.push([0, order += 1, ix, iy, e.axis]);
    }
    let found = null;
    while (heap.size) {
        const [cost, , ix, iy, axis] = heap.pop();
        const k = key(ix, iy, axis);
        if (cost > best.get(k)) continue;
        const exit = goal.get(iy * nx + ix);
        if (exit) {
            // entering the target against the direction its side faces costs one more corner
            const total = cost + (exit.axis === axis ? 0 : bend);
            if (!found || total < found.cost) found = { cost: total, k, exit };
            if (found && heap.size && heap.items[0][0] >= found.cost) break;
        }
        const moves = [[ix - 1, iy, HORIZONTAL], [ix + 1, iy, HORIZONTAL], [ix, iy - 1, VERTICAL], [ix, iy + 1, VERTICAL]];
        for (const [jx, jy, dir] of moves) {
            if (jx < 0 || jy < 0 || jx >= nx || jy >= ny) continue;
            if (dir === HORIZONTAL ? crossesH(iy, xs[ix], xs[jx]) : crossesV(ix, ys[iy], ys[jy])) continue;
            const step = dir === HORIZONTAL ? Math.abs(xs[jx] - xs[ix]) : Math.abs(ys[jy] - ys[iy]);
            const next = cost + step + (dir === axis ? 0 : bend);
            const nk = key(jx, jy, dir);
            if (best.has(nk) && best.get(nk) <= next) continue;
            best.set(nk, next);
            from.set(nk, { k, ix, iy });
            heap.push([next, order += 1, jx, jy, dir]);
        }
    }
    if (!found) return null;

    // walk back from the target stub to the source stub
    const path = [found.exit.border, found.exit.stub];
    let cursor = from.get(found.k);
    while (cursor && !cursor.start) {
        path.push({ x: xs[cursor.ix], y: ys[cursor.iy] });
        cursor = from.get(cursor.k);
    }
    if (!cursor) return null;
    path.push(cursor.start.stub, cursor.start.border);
    return simplify(path.reverse());
}
