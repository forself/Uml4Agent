// Interaction diagrams other than the sequence diagram: communication, interaction overview and timing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { polylineMidpoint, rectContains, expandRect } from '../../src/frontend/uml/layout/geometry.js';
import { notation, rules, measurer, sample, golden } from './helpers.mjs';

function load(name, diagramId) {
    const layout = layoutDiagram(sample(name), diagramId, { notation, rules, measurer });
    const plan = buildRenderPlan(layout, { notation });
    return {
        layout, plan,
        node: (id) => layout.nodes.find((n) => n.id === id),
        edge: (id) => layout.edges.find((e) => e.id === id),
        glyphs: (g) => plan.ops.filter((o) => o.glyph === g),
    };
}
const near = (a, b) => Math.abs(a - b) < 1e-6;
function matchesGolden(name, plan) {
    const { created, expected } = golden(`${name}.plan.json`, plan);
    if (created) console.log(`    (golden file created: tests/golden/${name}.plan.json)`);
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
}

// ───────────────────────── communication diagram ─────────────────────────
const com = load('communication-diagram', 'd_com');

test('COM-D-01: lifelines are free-standing nodes (no time axis); an actor keeps its stick figure', () => {
    assert.equal(com.layout.sequence, null, 'no sequence layout in a communication diagram');
    const actor = com.node('ll_c');
    assert.equal(actor.content.symbol, 'stickFigure');
    assert.equal(actor.content.label.lines.map((l) => l.text).join(' '), 'customer : Customer');
    const ui = com.node('ll_ui');
    assert.equal(ui.content.kind, 'labelBox');
    assert.equal(ui.content.lines[0].text, ':CheckoutPage');
    assert.equal(com.node('ll_svc').content.lines[0].text, 'svc : OrderService');
});

test('COM-D-02/03: numbered messages travel along links, each with an arrow in its direction', () => {
    const link = com.edge('lk_ui_svc');
    assert.deepEqual(link.dash, []);
    assert.deepEqual(link.messages.map((m) => m.text), ['1.1: submit(cart)', '1.2: confirmed(id)']);
    const [forward, back] = link.messages;
    assert.ok(Math.cos(forward.arrow.angle) > 0.9, 'submit points from UI to service');
    assert.ok(Math.cos(back.arrow.angle) < -0.9, 'confirmed points back');
    assert.ok(forward.y < back.y, 'first message is the upper row');
    assert.deepEqual(com.edge('lk_c_ui').messages.map((m) => m.text), ['1: placeOrder(cart)']);
    assert.deepEqual(com.edge('lk_svc_gw').messages.map((m) => m.text), ['1.1.1: authorize(total)']);
    assert.deepEqual(com.edge('lk_svc_repo').messages.map((m) => m.text), ['1.1.2: save(order)']);
});

test('message rows never cross the link they travel along, whatever its slope', () => {
    for (const e of com.layout.edges.filter((x) => x.kind === 'link')) {
        const [p, q] = [e.points[0], e.points[e.points.length - 1]];
        const side = (pt) => Math.sign((q.x - p.x) * (pt.y - p.y) - (q.y - p.y) * (pt.x - p.x));
        for (const m of e.messages) {
            const b = m.bounds;
            const corners = [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x, y: b.y + b.h }, { x: b.x + b.w, y: b.y + b.h }];
            const sides = new Set(corners.map(side));
            assert.equal(sides.size, 1, `${m.text}: all four corners lie on one side of ${e.id}`);
        }
    }
    assert.equal(com.plan.hits.filter((h) => h.elementKind === 'message').length, 5);
    assert.equal(com.plan.ops.filter((o) => o.messageArrow).length, 5);
    assert.equal(com.layout.frame.tab.text, 'sd Checkout');
    matchesGolden('communication-diagram', com.plan);
});

// ───────────────────────── interaction overview diagram ─────────────────────────
const io = load('interaction-overview', 'd_io');

test('IOD-01/02: interaction uses are ref frames; an inline interaction is an sd frame', () => {
    const login = io.node('iu_login');
    assert.equal(login.content.kind, 'frameBox');
    assert.equal(login.content.tab.text, 'ref');
    assert.equal(login.content.lines[0].text, 'Log In');
    assert.equal(io.node('iu_checkout').content.tab.text, 'sd', 'alternate form shows the interaction inline');
    assert.equal(io.glyphs('pentagonTab').length, 5);
});

test('IOD-03: control nodes and flows are the activity-diagram ones', () => {
    assert.equal(io.node('i_1').content.symbol, 'filledCircle');
    assert.equal(io.node('d_1').content.symbol, 'diamond');
    assert.equal(io.node('f_1').content.symbol, 'bar');
    assert.equal(io.node('af_1').content.symbol, 'bullseye');
    assert.ok(io.edge('cf_03').labels.some((l) => l.text === '[just looking]'));
    assert.ok(io.edge('cf_04').labels.some((l) => l.text === '[cart not empty]'));
    for (const e of io.layout.edges.filter((x) => x.kind === 'controlFlow')) assert.equal(e.targetHead, 'open');
    assert.equal(io.layout.frame.tab.text, 'sd Shopping');
    matchesGolden('interaction-overview', io.plan);
});

// ───────────────────────── timing diagram ─────────────────────────
const tim = load('timing-diagram', 'd_tim');
const timing = tim.layout.timing;
const row = (id) => timing.rows.find((r) => r.id === id);
const xOf = (t) => timing.plot.x + t * 50;

test('TIM-01: each lifeline is a band listing its states', () => {
    assert.equal(timing.rows.length, 2);
    const ui = row('ll_ui');
    assert.equal(ui.name.text, ':CheckoutPage');
    assert.deepEqual(ui.states.map((s) => s.text), ['Idle', 'Validating', 'Waiting', 'Done']);
    assert.equal(ui.rect.h, 4 * 26 + 32);
    assert.equal(row('ll_gw').rect.h, 2 * 26 + 32);
    assert.ok(near(row('ll_gw').rect.y, ui.rect.y + ui.rect.h), 'bands are stacked');
});

test('TIM-02: the state line steps at each change; events label the steps', () => {
    const ui = row('ll_ui');
    const y = Object.fromEntries(ui.states.map((s) => [s.text, s.lineY]));
    const expected = [
        [xOf(0), y.Idle], [xOf(2), y.Idle], [xOf(2), y.Validating], [xOf(4), y.Validating],
        [xOf(4), y.Waiting], [xOf(9), y.Waiting], [xOf(9), y.Done], [xOf(12), y.Done],
    ];
    assert.equal(ui.points.length, expected.length);
    ui.points.forEach((p, i) => assert.ok(near(p.x, expected[i][0]) && near(p.y, expected[i][1]), `point ${i}`));
    assert.deepEqual(ui.events.map((e) => e.text), ['placeOrder', 'result']);
    assert.ok(tim.plan.ops.some((o) => o.stateLine === 'll_ui'));
});

test('TIM-03: the time axis has a tick per step with unit labels', () => {
    assert.equal(timing.axis.ticks.length, 13);
    assert.deepEqual(timing.axis.ticks.slice(0, 3).map((t) => t.label.text), ['0s', '1s', '2s']);
    assert.equal(timing.axis.ticks[12].label.text, '12s');
    assert.ok(near(timing.axis.ticks[1].x - timing.axis.ticks[0].x, 50));
    assert.ok(timing.axis.y >= row('ll_gw').rect.y + row('ll_gw').rect.h);
});

test('TIM-04: messages are vertical arrows between the state lines at their time', () => {
    const auth = timing.messages.find((m) => m.id === 'm_auth');
    const ui = row('ll_ui'), gw = row('ll_gw');
    assert.ok(near(auth.points[0].x, xOf(4)) && near(auth.points[1].x, xOf(4)));
    assert.ok(near(auth.points[0].y, ui.states.find((s) => s.text === 'Waiting').lineY), 'leaves the UI line in its new state');
    assert.ok(near(auth.points[1].y, gw.states.find((s) => s.text === 'Authorizing').lineY));
    const res = timing.messages.find((m) => m.id === 'm_res');
    assert.ok(res.points[0].y > res.points[1].y, 'the reply points upward');
    assert.equal(tim.plan.ops.filter((o) => o.message === 'timing').length, 2);
});

test('a note can anchor to a timeline; frame heading and golden plan', () => {
    const anchor = tim.edge('r_note');
    const target = expandRect(row('ll_gw').rect, 0.01);
    assert.ok(rectContains(target, anchor.points[anchor.points.length - 1]), 'ends on the gateway band');
    assert.equal(tim.layout.frame.tab.text, 'sd Authorize payment');
    matchesGolden('timing-diagram', tim.plan);
});
