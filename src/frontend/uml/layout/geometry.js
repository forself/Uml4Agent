/**
 * geometry.js — 2D helpers in world coordinates (y grows downward). Pure functions, no DOM.
 */
export const EPS = 1e-9;

export function clamp(v, min, max) { return Math.min(max, Math.max(min, v)); }

export function rectCenter(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }

export function rectContains(r, p, pad = 0) {
    return p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;
}

export function expandRect(r, pad) { return { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }; }

export function unionRects(rects) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const r of rects) {
        if (!r) continue;
        minX = Math.min(minX, r.x); minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h);
    }
    if (minX === Infinity) return null;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function boundsOfPoints(points) {
    if (!points || !points.length) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points) {
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function pointOnRectSide(r, side, t = 0.5) {
    const k = clamp(Number.isFinite(t) ? t : 0.5, 0, 1);
    switch (side) {
        case 'top': return { x: r.x + r.w * k, y: r.y };
        case 'bottom': return { x: r.x + r.w * k, y: r.y + r.h };
        case 'left': return { x: r.x, y: r.y + r.h * k };
        case 'right': return { x: r.x + r.w, y: r.y + r.h * k };
        default: return rectCenter(r);
    }
}

/** The side of a rectangle a point is on or lies beyond; null for a point inside it. */
export function sideOfRect(r, p, reach = 0.5) {
    if (p.x >= r.x + r.w - reach) return 'right';
    if (p.x <= r.x + reach) return 'left';
    if (p.y >= r.y + r.h - reach) return 'bottom';
    return p.y <= r.y + reach ? 'top' : null;
}

/** Intersection of the ray from the rect centre towards `toward` with the rect border. */
export function rectBorderPoint(r, toward) {
    const c = rectCenter(r);
    const dx = toward.x - c.x, dy = toward.y - c.y;
    if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return { x: r.x + r.w, y: c.y };
    const tx = Math.abs(dx) < EPS ? Infinity : (r.w / 2) / Math.abs(dx);
    const ty = Math.abs(dy) < EPS ? Infinity : (r.h / 2) / Math.abs(dy);
    const t = Math.min(tx, ty);
    return { x: c.x + dx * t, y: c.y + dy * t };
}

export function ellipseBorderPoint(r, toward) {
    const c = rectCenter(r);
    const rx = r.w / 2 || 1, ry = r.h / 2 || 1;
    const dx = toward.x - c.x, dy = toward.y - c.y;
    if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return { x: r.x + r.w, y: c.y };
    const a = Math.atan2(dy / ry, dx / rx);
    return { x: c.x + rx * Math.cos(a), y: c.y + ry * Math.sin(a) };
}

export function diamondPoints(r) {
    const c = rectCenter(r);
    return [{ x: c.x, y: r.y }, { x: r.x + r.w, y: c.y }, { x: c.x, y: r.y + r.h }, { x: r.x, y: c.y }];
}

function raySegment(o, d, a, b) {
    const ex = b.x - a.x, ey = b.y - a.y;
    const den = d.x * ey - d.y * ex;
    if (Math.abs(den) < EPS) return null;
    const ax = a.x - o.x, ay = a.y - o.y;
    const t = (ax * ey - ay * ex) / den;
    const u = (ax * d.y - ay * d.x) / den;
    if (t < 0 || u < -EPS || u > 1 + EPS) return null;
    return { t, point: { x: o.x + d.x * t, y: o.y + d.y * t } };
}

/** Nearest intersection of the ray centre→toward with a closed polygon. */
export function polygonBorderPoint(points, center, toward) {
    const d = { x: toward.x - center.x, y: toward.y - center.y };
    if (Math.abs(d.x) < EPS && Math.abs(d.y) < EPS) return { ...points[0] };
    let best = null;
    for (let i = 0; i < points.length; i += 1) {
        const hit = raySegment(center, d, points[i], points[(i + 1) % points.length]);
        if (hit && (best === null || hit.t < best.t)) best = hit;
    }
    return best ? best.point : { ...center };
}

/** Whether a point lies in a closed polygon (even-odd). */
export function polygonContains(points, p) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
        const a = points[i], b = points[j];
        if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
}

/** Whether the segment a–b passes through a rectangle (Liang–Barsky). */
export function passesThrough(a, b, r) {
    let t0 = 0, t1 = 1;
    const dx = b.x - a.x, dy = b.y - a.y;
    for (const [p, q] of [[-dx, a.x - r.x], [dx, r.x + r.w - a.x], [-dy, a.y - r.y], [dy, r.y + r.h - a.y]]) {
        if (p === 0) { if (q < 0) return false; continue; }
        const t = q / p;
        if (p < 0) { if (t > t1) return false; t0 = Math.max(t0, t); } else { if (t < t0) return false; t1 = Math.min(t1, t); }
    }
    return t1 - t0 > 1e-6;
}

export function distance(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }

export function distancePointToSegment(p, a, b) {
    const vx = b.x - a.x, vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    if (len2 < EPS) return distance(p, a);
    const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2, 0, 1);
    return distance(p, { x: a.x + vx * t, y: a.y + vy * t });
}

export function distancePointToPolyline(p, points) {
    if (!points || !points.length) return Infinity;
    if (points.length === 1) return distance(p, points[0]);
    let best = Infinity;
    for (let i = 0; i < points.length - 1; i += 1) best = Math.min(best, distancePointToSegment(p, points[i], points[i + 1]));
    return best;
}

/** Whether a point is on a hit region of a render plan: in a rect or a polygon, or within reach of a line. */
export function onHit(hit, p, reach) {
    if (hit.shape === 'rect') return rectContains(hit, p);
    if (hit.shape === 'polygon') return polygonContains(hit.points, p);
    return distancePointToPolyline(p, hit.points) <= reach;
}

export function segmentAngle(a, b) { return Math.atan2(b.y - a.y, b.x - a.x); }

export function pointAlong(a, b, d) {
    const len = distance(a, b);
    if (len < EPS) return { x: a.x, y: a.y };
    const k = d / len;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

export function polylineLength(points) {
    let len = 0;
    for (let i = 0; i < points.length - 1; i += 1) len += distance(points[i], points[i + 1]);
    return len;
}

/** Point and tangent angle at a distance along the polyline (clamped to its ends). */
export function pointAtLength(points, len) {
    if (points.length === 1) return { point: { ...points[0] }, angle: 0 };
    let remaining = Math.max(0, len);
    for (let i = 0; i < points.length - 1; i += 1) {
        const a = points[i], b = points[i + 1];
        const seg = distance(a, b);
        if (remaining <= seg || i === points.length - 2) {
            return { point: pointAlong(a, b, Math.min(remaining, seg)), angle: segmentAngle(a, b) };
        }
        remaining -= seg;
    }
    const last = points[points.length - 1];
    return { point: { ...last }, angle: segmentAngle(points[points.length - 2], last) };
}

export function polylineMidpoint(points) { return pointAtLength(points, polylineLength(points) / 2); }

/** Pull the first/last point inward so a line does not poke through hollow arrowheads. */
export function shortenPolyline(points, startInset = 0, endInset = 0) {
    const out = points.map((p) => ({ x: p.x, y: p.y }));
    if (out.length < 2) return out;
    if (startInset > 0) {
        const a = out[0], b = out[1];
        out[0] = pointAlong(a, b, clamp(startInset, 0, Math.max(0, distance(a, b) - 1)));
    }
    if (endInset > 0) {
        const n = out.length;
        const a = out[n - 1], b = out[n - 2];
        out[n - 1] = pointAlong(a, b, clamp(endInset, 0, Math.max(0, distance(a, b) - 1)));
    }
    return out;
}

/** Offset a point perpendicular to a direction; positive = clockwise side on screen (right of travel). */
export function normalOffset(p, angle, dist) {
    return { x: p.x - Math.sin(angle) * dist, y: p.y + Math.cos(angle) * dist };
}

export function dedupePoints(points) {
    const out = [];
    for (const p of points) {
        const last = out[out.length - 1];
        if (!last || Math.abs(last.x - p.x) > EPS || Math.abs(last.y - p.y) > EPS) out.push({ x: p.x, y: p.y });
    }
    return out;
}

/** Signal pentagons: convex = point on the right (send signal), concave = notch on the left (accept event). */
export function pentagonPoints(r, notch, convex) {
    if (convex) {
        return [
            { x: r.x, y: r.y }, { x: r.x + r.w - notch, y: r.y }, { x: r.x + r.w, y: r.y + r.h / 2 },
            { x: r.x + r.w - notch, y: r.y + r.h }, { x: r.x, y: r.y + r.h },
        ];
    }
    return [
        { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h },
        { x: r.x, y: r.y + r.h }, { x: r.x + notch, y: r.y + r.h / 2 },
    ];
}

/** The part of a polyline between two distances measured from its start. */
export function slicePolyline(points, fromLen, toLen) {
    const total = polylineLength(points);
    const a = clamp(fromLen, 0, total), b = clamp(toLen, 0, total);
    if (b <= a) return [];
    const out = [pointAtLength(points, a).point];
    let walked = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
        walked += distance(points[i], points[i + 1]);
        if (walked > a + EPS && walked < b - EPS) out.push({ x: points[i + 1].x, y: points[i + 1].y });
    }
    out.push(pointAtLength(points, b).point);
    return dedupePoints(out);
}

/** A polyline moved sideways by `d` (to the left of its direction of travel when d > 0); corners keep their shape. */
export function offsetPolyline(points, d) {
    const n = points.length;
    if (n < 2 || !d) return points.map((p) => ({ x: p.x, y: p.y }));
    const normals = [];
    for (let i = 0; i < n - 1; i += 1) {
        const dx = points[i + 1].x - points[i].x;
        const dy = points[i + 1].y - points[i].y;
        const len = Math.hypot(dx, dy) || 1;
        normals.push({ x: dy / len, y: -dx / len });
    }
    return points.map((p, i) => {
        const a = normals[Math.max(0, i - 1)];
        const b = normals[Math.min(n - 2, i)];
        let nx = a.x + b.x;
        let ny = a.y + b.y;
        const len = Math.hypot(nx, ny) || 1;
        nx /= len;
        ny /= len;
        const cos = Math.max(0.3, nx * a.x + ny * a.y);       // a sharp corner is not pushed out without limit
        return { x: p.x + (nx * d) / cos, y: p.y + (ny * d) / cos };
    });
}
