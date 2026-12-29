/**
 * labels.js — where text goes among things that stand where they stand (pure, no DOM): names beside round things
 * (quadrant chart, Wardley map), a name on a line. Nothing is written over anything else as long as there is room.
 */
import { clamp, boundsOfPoints, polylineLength, pointAtLength } from '../geometry.js';

export const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const grown = (r, by) => ({ x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 });

/** Whether the line from a to b runs through a rect. */
export function runsThrough([a, b], r) {
    let from = 0, to = 1;
    for (const [d, lo, hi] of [[b.x - a.x, r.x - a.x, r.x + r.w - a.x], [b.y - a.y, r.y - a.y, r.y + r.h - a.y]]) {
        if (Math.abs(d) < 1e-9) { if (lo > 0 || hi < 0) return false; continue; }
        from = Math.max(from, Math.min(lo / d, hi / d));
        to = Math.min(to, Math.max(lo / d, hi / d));
        if (from > to) return false;
    }
    return true;
}

/** Things with a box, in buckets: what lies near a rect is found without looking at all of them. */
function buckets(size = 60) {
    const held = new Map();
    const some = (r, test) => {
        for (let i = Math.floor(r.x / size); i <= Math.floor((r.x + r.w) / size); i += 1) {
            for (let j = Math.floor(r.y / size); j <= Math.floor((r.y + r.h) / size); j += 1) if (test(`${i} ${j}`)) return true;
        }
        return false;
    };
    return {
        add: (box, thing) => { some(box, (key) => { if (held.has(key)) held.get(key).push(thing); else held.set(key, [thing]); return false; }); },
        some: (box, test) => some(box, (key) => (held.get(key) || []).some(test)),
    };
}

// where a name may stand: beside its thing to the right or left, over or under it, at its corners; the first is best
const SIDES = [[1, 0, 0], [1, -1, 1], [1, 1, 1.2], [-1, 0, 1.4], [0, -1, 1.6], [0, 1, 1.8], [-1, -1, 2.2], [-1, 1, 2.4]];
const CROSSED = 3;                                                       // what a line under a name costs, in the same coin

/** Where the name of a thing stands when it is written on the side (sx, sy) of it, `d` away. */
function besideOf({ x, y, w, h }, sx, sy, d) {
    // at a corner the name moves in as far as the roundness of the thing lets it
    const k = sx && sy ? 0.72 : 1;
    return { x: x + sx * d * k + ((sx - 1) * w) / 2, y: y + sy * d * k + ((sy - 1) * h) / 2, w, h };
}

/** Whether a rect comes nearer to a round thing than `room`. */
export const touches = (rect, o, room) => Math.hypot(o.x - clamp(o.x, rect.x, rect.x + rect.w), o.y - clamp(o.y, rect.y, rect.y + rect.h)) < o.r + room;

/** The things around one that stand so close together that their names are in each other's way. */
function crowdOf(start, things) {
    const crowd = new Set([start]);
    for (const at of crowd) for (const o of things) if (!crowd.has(o) && Math.hypot(o.x - at.x, o.y - at.y) < o.r + at.r + 26) crowd.add(o);
    return [...crowd];
}

/**
 * The names of things on a plane: each beside its thing, none on another name, on a thing or on what is `taken`. Where
 * things crowd, their names stand in a column on each side of the crowd and a thin line leads to each.
 *   things   [{ id, x, y, r, w, h }]  a round thing of radius r and the size of its name
 *   taken    rects nothing may be written on;  lines  [[a, b] …] that are better not written on;  area  names stay inside
 *   anyhow   true: every name gets a place, even where its line runs over others
 * @returns {Map|null} id → { rect, align, leader }; null when there is not enough room for all of them
 */
export function namesBeside(things, { taken = [], lines = [], area, anyhow = false }) {
    const crowds = [];
    for (let tries = 0; tries < 20; tries += 1) {
        const { out, stuck } = tryNames(things, crowds, { taken, lines, area });
        if (out) return out;
        if (!stuck || crowds.some((crowd) => crowd.includes(stuck))) break;
        // the crowd it is in, together with every crowd that one runs into
        const crowd = new Set(crowdOf(stuck, things));
        for (let i = crowds.length - 1; i >= 0; i -= 1) if (crowds[i].some((thing) => crowd.has(thing))) crowds.splice(i, 1).flat().forEach((thing) => crowd.add(thing));
        crowds.push([...crowd]);
    }
    return anyhow ? tryNames(things, [], { taken, lines, area, anyhow }).out : null;
}

function tryNames(things, crowds, { taken, lines, area, anyhow = false }) {
    const rounds = buckets();
    const written = buckets();
    const spots = new Map();
    const spotOf = (thing) => {
        const key = `${thing.x} ${thing.y} ${thing.r}`;
        if (!spots.has(key)) spots.set(key, { count: 0, full: [] });
        return spots.get(key);
    };
    for (const thing of things) {
        // (of many things on one spot two are enough: what is clear of one of them is clear of all)
        if ((spotOf(thing).count += 1) <= 2) rounds.add({ x: thing.x - thing.r, y: thing.y - thing.r, w: thing.r * 2, h: thing.r * 2 }, thing);
    }
    for (const rect of taken) written.add(rect, rect);
    const inside = (r) => r.x >= area.x && r.y >= area.y && r.x + r.w <= area.x + area.w && r.y + r.h <= area.y + area.h;
    const free = (rect, thing) => inside(rect) && !rounds.some(grown(rect, 2), (o) => o !== thing && touches(rect, o, 2)) && !written.some(grown(rect, 2), (o) => overlap(grown(rect, 2), o));
    const out = new Map();
    const led = [];
    const keep = (thing, rect, sx, leader = null) => {
        written.add(rect, rect);
        if (leader) led.push(leader);
        out.set(thing.id, { rect, align: sx > 0 ? 'left' : sx < 0 ? 'right' : 'center', leader });
    };
    /** The line from the edge of a thing to a point. */
    const lead = (thing, end) => {
        const k = thing.r / (Math.hypot(end.x - thing.x, end.y - thing.y) || 1);
        return [{ x: thing.x + (end.x - thing.x) * k, y: thing.y + (end.y - thing.y) * k }, end];
    };

    /** Names one below the other on a side of a crowd, from `top` on, in the order of their things; null = no room. */
    const column = (list, sx, edge, top) => {
        const made = [];
        let y = top;
        for (const thing of list) {
            const at = () => ({ x: sx > 0 ? edge : edge - thing.w, y, w: thing.w, h: thing.h });
            while (y + thing.h <= area.y + area.h && !free(at(), null)) y += 5;
            const rect = at();
            const leader = lead(thing, { x: edge - sx * 3, y: y + thing.h / 2 });
            if (!free(rect, null) || written.some(boundsOfPoints(leader), (o) => runsThrough(leader, o))) return null;
            made.push({ thing, rect, leader, sx });
            y += thing.h + 4;
        }
        return made;
    };
    const fan = (crowd) => {
        const list = crowd.filter((thing) => thing.w > 0).sort((a, b) => a.x - b.x || a.y - b.y);
        const box = boundsOfPoints(crowd.flatMap((o) => [{ x: o.x - o.r, y: o.y - o.r }, { x: o.x + o.r, y: o.y + o.r }]));
        const side = (names, sx, away) => {
            const sorted = [...names].sort((a, b) => a.y - b.y);
            const high = sorted.reduce((sum, thing) => sum + thing.h + 4, -4);
            const edge = sx > 0 ? box.x + box.w + away : box.x - away;
            for (const top of [box.y + (box.h - high) / 2, area.y]) {
                const made = column(sorted, sx, edge, clamp(top, area.y, Math.max(area.y, area.y + area.h - high)));
                if (made) return made;
            }
            return null;
        };
        // half of them on each side if that can be done, else all on one
        for (const n of new Set([Math.floor(list.length / 2), 0, list.length])) {
            for (const away of [22, 10, 50, 90, 140, 200]) {
                const made = [side(list.slice(0, n), -1, away), side(list.slice(n), 1, away)];
                if (made[0] && made[1]) { for (const m of made.flat()) keep(m.thing, m.rect, m.sx, m.leader); return true; }
            }
        }
        return false;
    };
    for (const crowd of crowds) if (!fan(crowd)) return { out: null, stuck: null };

    /** Further and further out, all around, to the first place that is free. */
    const further = (thing) => {
        // from the same spot no name as large as an earlier one finds a place nearer than that one did
        const { full } = spotOf(thing);
        const from = Math.max(thing.r + 14, ...full.filter(({ w, h }) => w <= thing.w && h <= thing.h).map(({ d }) => d));
        for (let d = from; d < Math.hypot(area.w, area.h); d += 12) {
            const n = 8 + 2 * Math.round(d / 12);
            for (let k = 0; k < n; k += 1) {
                const angle = (k * 2 * Math.PI) / n;
                const c = Math.cos(angle), s = Math.sin(angle);
                const rect = { x: thing.x + c * d + ((c - 1) * thing.w) / 2, y: thing.y + s * d + ((s - 1) * thing.h) / 2, w: thing.w, h: thing.h };
                if (!free(rect, thing)) continue;
                const sx = c >= 0 ? 1 : -1;
                full.push({ w: thing.w, h: thing.h, d });
                keep(thing, rect, sx, lead(thing, { x: sx > 0 ? rect.x - 2 : rect.x + rect.w + 2, y: rect.y + rect.h / 2 }));
                return true;
            }
        }
        full.push({ w: thing.w, h: thing.h, d: Infinity });
        return false;
    };
    const sides = (thing) => SIDES.map(([sx, sy, price]) => ({ sx, price, rect: besideOf(thing, sx, sy, thing.r + 4) })).filter(({ rect }) => free(rect, thing));
    // those with the fewest places to choose from come first
    const order = things.filter((thing) => thing.w > 0 && !out.has(thing.id)).map((thing, i) => ({ thing, i, choice: sides(thing).length })).sort((a, b) => a.choice - b.choice || a.i - b.i);
    for (const { thing } of order) {
        const cost = ({ price, rect }) => price + CROSSED * [...lines, ...led].filter((l) => runsThrough(l, rect)).length;
        const best = sides(thing).map((side) => ({ ...side, cost: cost(side) })).sort((a, b) => a.cost - b.cost)[0];
        if (best) keep(thing, best.rect, best.sx);
        else if (!anyhow) return { out: null, stuck: thing };
        else further(thing);
    }
    return { out, stuck: null };
}

/** The outline around some rects together: the thing and its name are picked as one. */
export function around(rects) {
    const points = rects.flatMap((r) => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }])
        .sort((a, b) => a.x - b.x || a.y - b.y);
    const turn = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const half = (list) => {
        const out = [];
        for (const p of list) {
            while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
            out.push(p);
        }
        return out.slice(0, -1);
    };
    return [...half(points), ...half([...points].reverse())];
}

/**
 * The box of a name on a line: in its middle, else further along where it is `clear`. Beside the middle when the line is
 * too short to be seen on both sides of the name.
 */
export function labelOn(points, { w, h }, clear) {
    const length = polylineLength(points);
    const at = (t, dx = 0, dy = 0) => { const { point, angle } = pointAtLength(points, length * t); return { x: point.x - w / 2 + dx, y: point.y - h / 2 + dy, w, h, angle }; };
    const on = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].map((t) => at(t))
        .filter(({ angle }, i) => length * (i ? 0.4 : 1) > Math.abs(Math.cos(angle)) * w + Math.abs(Math.sin(angle)) * h + (i ? 0 : 30));
    const beside = Math.abs(Math.sin(at(0.5).angle)) > 0.7 ? [at(0.5, w / 2 + 5), at(0.5, -w / 2 - 5)] : [];
    const over = Array.from({ length: 12 }, (_, i) => at(0.5, 0, (i % 2 ? 1 : -1) * (h / 2 + 8 + Math.floor(i / 2) * 14)));
    const { angle, ...box } = [...on, ...beside, ...over].find(clear) || at(0.5);
    return box;
}
