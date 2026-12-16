import test from 'node:test';
import assert from 'node:assert/strict';
import {
    rectBorderPoint, ellipseBorderPoint, polygonBorderPoint, diamondPoints, pointOnRectSide, distancePointToSegment,
    distancePointToPolyline, shortenPolyline, polylineMidpoint, normalOffset, unionRects, dedupePoints, rectCenter,
} from '../../src/frontend/uml/layout/geometry.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg ?? ''} expected ${b}, got ${a}`);
const nearPoint = (p, q, msg) => { near(p.x, q.x, `${msg} x`); near(p.y, q.y, `${msg} y`); };

test('rectBorderPoint hits the correct side', () => {
    const r = { x: 0, y: 0, w: 100, h: 50 };
    nearPoint(rectBorderPoint(r, { x: 300, y: 25 }), { x: 100, y: 25 }, 'right');
    nearPoint(rectBorderPoint(r, { x: 50, y: -100 }), { x: 50, y: 0 }, 'top');
    nearPoint(rectBorderPoint(r, { x: -10, y: 25 }), { x: 0, y: 25 }, 'left');
    nearPoint(rectBorderPoint(r, { x: 150, y: 125 }), { x: 75, y: 50 }, 'diagonal bottom');
    nearPoint(rectBorderPoint(r, rectCenter(r)), { x: 100, y: 25 }, 'degenerate');
});

test('ellipse and diamond border points', () => {
    const r = { x: 0, y: 0, w: 100, h: 50 };
    nearPoint(ellipseBorderPoint(r, { x: 300, y: 25 }), { x: 100, y: 25 }, 'ellipse right');
    nearPoint(ellipseBorderPoint(r, { x: 50, y: 300 }), { x: 50, y: 50 }, 'ellipse bottom');
    const d = diamondPoints(r);
    nearPoint(polygonBorderPoint(d, rectCenter(r), { x: 300, y: 25 }), { x: 100, y: 25 }, 'diamond right');
    nearPoint(polygonBorderPoint(d, rectCenter(r), { x: 50, y: -50 }), { x: 50, y: 0 }, 'diamond top');
});

test('pointOnRectSide and normalOffset', () => {
    const r = { x: 10, y: 20, w: 100, h: 50 };
    nearPoint(pointOnRectSide(r, 'top', 0.25), { x: 35, y: 20 }, 'top');
    nearPoint(pointOnRectSide(r, 'right', 0.5), { x: 110, y: 45 }, 'right');
    nearPoint(normalOffset({ x: 0, y: 0 }, 0, 10), { x: 0, y: 10 }, 'below horizontal line');
    nearPoint(normalOffset({ x: 0, y: 0 }, 0, -10), { x: 0, y: -10 }, 'above horizontal line');
});

test('distances', () => {
    near(distancePointToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
    near(distancePointToSegment({ x: 15, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
    near(distancePointToPolyline({ x: 10, y: 9 }, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 20 }]), 0);
});

test('shortenPolyline and midpoint', () => {
    const pts = shortenPolyline([{ x: 0, y: 0 }, { x: 100, y: 0 }], 10, 20);
    nearPoint(pts[0], { x: 10, y: 0 }, 'start inset');
    nearPoint(pts[1], { x: 80, y: 0 }, 'end inset');
    const mid = polylineMidpoint([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 300 }]);
    nearPoint(mid.point, { x: 100, y: 100 }, 'midpoint on the second segment');
    near(mid.angle, Math.PI / 2, 'angle of second segment');
    const bend = polylineMidpoint([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }]);
    nearPoint(bend.point, { x: 100, y: 0 }, 'midpoint exactly at the bend');
});

test('unionRects and dedupePoints', () => {
    assert.deepEqual(unionRects([{ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 20, h: 1 }]), { x: 0, y: 0, w: 25, h: 10 });
    assert.equal(unionRects([]), null);
    assert.equal(dedupePoints([{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 2 }]).length, 2);
});
