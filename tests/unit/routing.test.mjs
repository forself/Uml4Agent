// Curved connectors and line jumps: both are geometry of the layout, drawn with the ops every edge is drawn with.
import test from 'node:test';
import assert from 'node:assert/strict';
import { routePath, routeEdge } from '../../src/frontend/uml/layout/edge-router.js';
import { jumpLine, applyLineJumps } from '../../src/frontend/uml/layout/line-jumps.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { polylineLength, distance, segmentAngle } from '../../src/frontend/uml/layout/geometry.js';
import { updateView, updateDiagram, setWaypoints, reorderItems } from '../../src/frontend/uml/model/edit.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { sample, schema, rules, notation, measurer } from './helpers.mjs';

const lay = (doc, id = doc.diagrams[0].id) => layoutDiagram(doc, id, { notation, rules, measurer, showFrame: false });
const valid = (doc) => { const { valid: ok, issues } = validateDocument(doc, { schema, rules }); assert.ok(ok, JSON.stringify(issues.filter((i) => i.severity === 'error').slice(0, 3))); };
const node = (x, y, w = 100, h = 60, shape = 'rect') => ({ rect: { x, y, w, h }, shape });
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;
/** Largest turn between two consecutive pieces of a polyline, in degrees. */
const sharpest = (points) => {
    let worst = 0;
    for (let i = 1; i < points.length - 1; i += 1) {
        let turn = Math.abs(segmentAngle(points[i], points[i + 1]) - segmentAngle(points[i - 1], points[i]));
        if (turn > Math.PI) turn = 2 * Math.PI - turn;
        worst = Math.max(worst, turn);
    }
    return (worst * 180) / Math.PI;
};

/* ───────────────────────── curved ───────────────────────── */

test('a curved edge leaves both nodes at a right angle and is smooth all the way', () => {
    const a = node(0, 0), b = node(300, 200);
    const path = routePath({ view: { routing: 'curved' }, sourceNode: a, targetNode: b });
    assert.equal(path.curved, true);
    assert.deepEqual(path.route, [{ x: 100, y: 30 }, { x: 300, y: 230 }], 'the route is just the two ends: the middle of the facing sides');
    assert.deepEqual([path.points[0], path.points[path.points.length - 1]], path.route);
    assert.ok(path.points.length >= 9 && path.points.length <= 49);
    assert.ok(near(path.points[1].y, 30, 0.6) && path.points[1].x > 100, 'it starts out along the normal of the side');
    assert.ok(near(path.points[path.points.length - 2].y, 230, 0.6));
    assert.ok(sharpest(path.points) < 12, `no kinks (${sharpest(path.points).toFixed(1)}°)`);
    assert.ok(polylineLength(path.points) > distance(path.route[0], path.route[1]), 'longer than the straight line');
    assert.equal(path.mids.length, 1);
    assert.ok(near(path.mids[0].x, 200, 0.5) && near(path.mids[0].y, 130, 0.5), 'the middle of an S between opposite sides is half way');
    // routeEdge keeps giving a polyline, for everything that only needs the line
    assert.deepEqual(routeEdge({ view: { routing: 'curved' }, sourceNode: a, targetNode: b }), path.points);

    // nodes above each other: the curve leaves through the bottom and enters through the top
    const below = routePath({ view: { routing: 'curved' }, sourceNode: a, targetNode: node(20, 300) });
    assert.deepEqual(below.route, [{ x: 50, y: 60 }, { x: 70, y: 300 }]);
    assert.ok(near(below.points[1].x, 50, 0.6) && below.points[1].y > 60);
    // an anchor fixes the side and the place on it
    const anchored = routePath({ view: { routing: 'curved', sourceAnchor: { side: 'bottom', t: 0.25 } }, sourceNode: a, targetNode: b });
    assert.deepEqual(anchored.route[0], { x: 25, y: 60 });
    assert.ok(anchored.points[1].y > 60 && near(anchored.points[1].x, 25, 0.6));
});

test('with waypoints the curve passes through them; other routings are unchanged', () => {
    const a = node(0, 0), b = node(400, 0);
    const view = { routing: 'curved', waypoints: [{ x: 200, y: 160 }, { x: 300, y: 40 }] };
    const path = routePath({ view, sourceNode: a, targetNode: b });
    assert.equal(path.route.length, 4);
    assert.deepEqual(path.route.slice(1, 3), view.waypoints);
    for (const p of view.waypoints) assert.ok(path.points.some((q) => near(q.x, p.x) && near(q.y, p.y)), 'the path goes through each waypoint');
    assert.equal(path.mids.length, 3, 'one middle per span, where a new waypoint is picked up');
    assert.ok(sharpest(path.points) < 25);

    for (const routing of ['straight', 'orthogonal', 'auto']) {
        const plain = routePath({ view: { routing }, sourceNode: a, targetNode: b, obstacles: () => [] });
        assert.equal(plain.curved, false);
        assert.equal(plain.route, plain.points, 'the route is the path itself');
        assert.deepEqual(plain.points, routeEdge({ view: { routing }, sourceNode: a, targetNode: b, obstacles: () => [] }));
    }
    // a free end (a note anchored to a relation) with nothing to bend is a straight line
    const free = routePath({ view: { routing: 'curved' }, sourceNode: a, targetPoint: { x: 300, y: 300 } });
    assert.equal(free.curved, false);
    assert.equal(free.points.length, 2);
    // a loop back to the same node is rounded
    const loop = routePath({ view: { routing: 'curved' }, sourceNode: a, targetNode: a });
    assert.ok(loop.curved && loop.points.length > 20);
});

test('in a diagram a curved edge is drawn, hit, labelled and trimmed for its arrowhead like any other', () => {
    const doc = sample('class-diagram');
    const straight = lay(doc).edges.find((e) => e.id === 'r_card_gen');
    updateView(doc, 'd_domain', 'r_card_gen', { routing: 'curved' });
    updateView(doc, 'd_domain', 'r_order_item', { routing: 'curved' });
    valid(doc);
    const layout = lay(doc);
    const edge = layout.edges.find((e) => e.id === 'r_card_gen');
    assert.equal(edge.curved, true);
    assert.equal(edge.route.length, 2);
    // the hollow triangle of a generalization needs room: the drawn line stops short of the tip along the curve
    const inset = notation.arrowheads.hollowTriangle.lineInset;
    assert.ok(near(polylineLength(edge.points) - polylineLength(edge.drawPoints), inset, 0.05));
    assert.ok(near(edge.targetAngle, straight.targetAngle, 0.2), 'the arrowhead points the way the curve arrives');
    const plan = buildRenderPlan(layout, { notation });
    const line = plan.ops.find((op) => op.op === 'polyline' && op.id === 'r_card_gen');
    assert.equal(line.points, edge.drawPoints);
    assert.equal(plan.hits.find((h) => h.id === 'r_card_gen').points, edge.points, 'the whole curve can be clicked');
    // labels of an association ride the curve
    const assoc = layout.edges.find((e) => e.id === 'r_order_item');
    assert.ok(assoc.labels.length >= 2 && assoc.labels.every((l) => Number.isFinite(l.x) && Number.isFinite(l.y)));
    // bending it by hand: the waypoint is on the path and in the route
    setWaypoints(doc, 'd_domain', 'r_order_item', [{ x: 700, y: 40 }]);
    const bent = lay(doc).edges.find((e) => e.id === 'r_order_item');
    assert.deepEqual(bent.route[1], { x: 700, y: 40 });
    assert.ok(bent.points.some((q) => near(q.x, 700) && near(q.y, 40)));
    valid(doc);
});

/* ───────────────────────── line jumps ───────────────────────── */

test('a line hops over the lines under it: up over a level line, to the right over an upright one', () => {
    const level = [{ x: 0, y: 50 }, { x: 200, y: 50 }];
    const upright = [{ x: 100, y: 0 }, { x: 100, y: 100 }];
    const over = jumpLine(level, [upright], { style: 'arc', radius: 5, steps: 8 });
    assert.equal(over.hops, 1);
    assert.equal(over.pieces.length, 1);
    const hop = over.pieces[0];
    assert.equal(hop.length, 2 + 9, 'the two ends and the nine points of the half circle');
    assert.deepEqual([hop[0], hop[hop.length - 1]], level);
    assert.deepEqual([hop[1], hop[9]], [{ x: 95, y: 50 }, { x: 105, y: 50 }]);
    assert.deepEqual(hop[5], { x: 100, y: 45 }, 'the top of the hop is above the line');
    assert.ok(hop.slice(1, 10).every((p) => near(distance(p, { x: 100, y: 50 }), 5, 0.02)));
    // drawn right to left it still hops upwards
    assert.deepEqual(jumpLine([level[1], level[0]], [upright], { radius: 5, steps: 8 }).pieces[0][5], { x: 100, y: 45 });
    // an upright line hops to the right, whichever way it runs
    assert.deepEqual(jumpLine(upright, [level], { radius: 5, steps: 8 }).pieces[0][5], { x: 105, y: 50 });
    assert.deepEqual(jumpLine([upright[1], upright[0]], [level], { radius: 5, steps: 8 }).pieces[0][5], { x: 105, y: 50 });

    // gap: the line is cut in two around the crossing
    const gap = jumpLine(level, [upright], { style: 'gap', radius: 5 });
    assert.deepEqual(gap.pieces, [[{ x: 0, y: 50 }, { x: 95, y: 50 }], [{ x: 105, y: 50 }, { x: 200, y: 50 }]]);
    assert.equal(gap.hops, 1);
});

test('no hop where there is no room or no real crossing', () => {
    const level = [{ x: 0, y: 50 }, { x: 200, y: 50 }];
    const none = (under) => jumpLine(level, under, { radius: 5 });
    assert.equal(none([[{ x: 0, y: 0 }, { x: 200, y: 0 }]]).hops, 0, 'parallel');
    assert.equal(none([[{ x: 100, y: 0 }, { x: 100, y: 50 }]]).hops, 0, 'a line that ends on it only touches it');
    assert.equal(none([[{ x: 3, y: 0 }, { x: 3, y: 100 }]]).hops, 0, 'too close to the end of the line');
    assert.equal(none([[{ x: 100, y: 0 }, { x: 100, y: 100 }], [{ x: 106, y: 0 }, { x: 106, y: 100 }]]).hops, 1, 'two crossings closer than a hop is wide share one');
    assert.equal(none([[{ x: 60, y: 0 }, { x: 60, y: 100 }], [{ x: 140, y: 0 }, { x: 140, y: 100 }]]).hops, 2);
    assert.deepEqual(none([]).pieces, [level], 'nothing under it: the line as it was');
    // a bent line: each piece is looked at on its own, the corner stays a corner
    const bent = jumpLine([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], [[{ x: 50, y: -50 }, { x: 50, y: 50 }], [{ x: 50, y: 60 }, { x: 150, y: 60 }]], { radius: 5, steps: 8 });
    assert.equal(bent.hops, 2);
    assert.ok(bent.pieces[0].some((p) => p.x === 100 && p.y === 0));
});

test('diagram.lineJumps: the edge drawn later gives way, and bringing an edge to the front swaps the roles', () => {
    const doc = sample('class-diagram');
    // two associations that cross: Customer → Payment (down right) and Order → Status (down left)
    const base = lay(doc);
    const a = base.edges.find((e) => e.id === 'r_order_status');
    updateView(doc, 'd_domain', 'r_order_status', { routing: 'straight', sourceAnchor: null, targetAnchor: null });
    doc.model.relations.push({ id: 'x_cross', kind: 'dependency', source: 'c_customer', target: 'c_payment' });
    doc.diagrams[0].edges.push({ ref: 'x_cross', routing: 'straight' });
    valid(doc);
    assert.ok(a);
    const plain = lay(doc);
    assert.ok(plain.edges.every((e) => !e.jumps), 'off by default');
    assert.equal(updateDiagram(doc, 'd_domain', { lineJumps: 'arc' }), true);
    valid(doc);
    const hopped = lay(doc);
    const cross = hopped.edges.find((e) => e.id === 'x_cross');
    const under = hopped.edges.find((e) => e.id === 'r_order_status');
    assert.equal(cross.jumps, 1, 'the dependency was added last, so it is the one that hops');
    assert.equal(under.jumps, undefined);
    assert.equal(cross.drawPoints.length, 2 + 9);
    assert.equal(cross.points.length, 2, 'the path that is clicked and labelled stays the straight line');
    const op = buildRenderPlan(hopped, { notation }).ops.find((o) => o.op === 'polyline' && o.id === 'x_cross');
    assert.equal(op.points.length, 11);
    assert.deepEqual(op.dash, notation.lineStyles.dashed, 'a dashed line hops as a dashed line');

    reorderItems(doc, 'd_domain', ['r_order_status'], 'front');
    const swapped = lay(doc);
    assert.equal(swapped.edges.find((e) => e.id === 'r_order_status').jumps, 1);
    assert.equal(swapped.edges.find((e) => e.id === 'x_cross').jumps, undefined);

    updateDiagram(doc, 'd_domain', { lineJumps: 'gap' });
    const gapped = lay(doc).edges.find((e) => e.id === 'r_order_status');
    assert.equal(gapped.segments.length, 2, 'a gap splits the drawn line');
    assert.equal(buildRenderPlan(lay(doc), { notation }).ops.filter((o) => o.op === 'polyline' && o.id === 'r_order_status').length, 2);

    // a curved edge is crossed but does not hop itself
    updateDiagram(doc, 'd_domain', { lineJumps: 'arc' });
    updateView(doc, 'd_domain', 'r_order_status', { routing: 'curved' });
    assert.equal(lay(doc).edges.find((e) => e.id === 'r_order_status').jumps, undefined);
    reorderItems(doc, 'd_domain', ['x_cross'], 'front');
    assert.equal(lay(doc).edges.find((e) => e.id === 'x_cross').jumps, 1, 'the straight one hops over the curve');
    assert.equal(applyLineJumps([{ points: [], drawPoints: [] }], { style: 'none' }), 0);
    valid(doc);
});
