/**
 * line-jumps.js — what an edge does where it crosses another one (diagram.lineJumps).
 *
 * The edge drawn later gives way: `arc` makes it hop over the other line in a small half circle, `gap` leaves a gap
 * in it. Which edge is drawn later is the drawing order (layers, then the order of diagram.edges), so "bring to
 * front" decides which of two crossing lines hops. A curved edge is crossed like any other but does not hop itself.
 * Works on what is drawn (drawPoints / segments); the path used for hit testing and labels stays as it is.
 */
import { distance } from './geometry.js';

const round2 = (v) => Math.round(v * 100) / 100;

/** Where segment a–b properly crosses c–d (not at an end of either): the distance from a, or null. */
function crossingAt(a, b, c, d) {
    const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
    const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
    if (t <= 1e-6 || t >= 1 - 1e-6 || u <= 1e-6 || u >= 1 - 1e-6) return null;
    return t * Math.hypot(rx, ry);
}

/**
 * One drawn polyline against the lines under it.
 * @returns {{ pieces: {x,y}[][], hops: number }} arc: one piece with the hops in it; gap: the pieces between the gaps
 */
export function jumpLine(line, under, { style = 'arc', radius = 5, steps = 8 } = {}) {
    const pieces = [];
    let current = [line[0]];
    let hops = 0;
    for (let i = 0; i < line.length - 1; i += 1) {
        const a = line[i], b = line[i + 1];
        const length = distance(a, b);
        const hits = [];
        if (length > 2 * (radius + 1)) {
            for (const other of under) {
                for (let j = 0; j < other.length - 1; j += 1) {
                    const at = crossingAt(a, b, other[j], other[j + 1]);
                    if (at !== null) hits.push(at);
                }
            }
        }
        if (hits.length) {
            hits.sort((p, q) => p - q);
            const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
            // a hop rises above a line that runs across the screen, and to the right of one that runs up or down
            let nx = uy, ny = -ux;
            if (ny > 1e-9 || (Math.abs(ny) <= 1e-9 && nx < 0)) { nx = -nx; ny = -ny; }
            let last = -Infinity;
            for (const at of hits) {
                // no room next to a corner or an end, or on top of the hop before it
                if (at < radius + 1 || at > length - radius - 1 || at - last < 2 * radius + 1) continue;
                last = at;
                hops += 1;
                const cx = a.x + ux * at, cy = a.y + uy * at;
                if (style === 'gap') {
                    current.push({ x: round2(cx - ux * radius), y: round2(cy - uy * radius) });
                    pieces.push(current);
                    current = [{ x: round2(cx + ux * radius), y: round2(cy + uy * radius) }];
                    continue;
                }
                for (let s = 0; s <= steps; s += 1) {
                    const angle = (Math.PI * s) / steps;
                    const along = -Math.cos(angle) * radius, up = Math.sin(angle) * radius;
                    current.push({ x: round2(cx + along * ux + up * nx), y: round2(cy + along * uy + up * ny) });
                }
            }
        }
        current.push(b);
    }
    pieces.push(current);
    return { pieces, hops };
}

/**
 * Give every edge its hops or gaps over the edges before it in the list (mutates drawPoints / segments).
 * @param {object[]} edges   laid-out edges in drawing order: { points, drawPoints, segments, curved }
 * @returns {number} how many crossings were marked
 */
export function applyLineJumps(edges, { style = 'none', radius = 5, steps = 8 } = {}) {
    if (style !== 'arc' && style !== 'gap') return 0;
    const under = [];
    let total = 0;
    for (const edge of edges) {
        if (!edge.curved && under.length) {
            const out = [];
            let hops = 0;
            for (const line of edge.segments || [edge.drawPoints]) {
                if (line.length < 2) { out.push(line); continue; }
                const result = jumpLine(line, under, { style, radius, steps });
                out.push(...result.pieces);
                hops += result.hops;
            }
            if (hops) {
                if (style === 'arc' && !edge.segments) edge.drawPoints = out[0]; else edge.segments = out;
                edge.jumps = hops;
                total += hops;
            }
        }
        under.push(edge.points);
    }
    return total;
}
