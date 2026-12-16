// Advanced UML 2.0 notation: n-ary association, activity pins / regions / interrupting edges, sequence gates /
// continuations / coregions / time and duration constraints, timing value lifelines, nested lanes and fragments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram, zigzagPolyline } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { rectContains, expandRect, polylineLength } from '../../src/frontend/uml/layout/geometry.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { notation, rules, schema, measurer, sample, golden } from './helpers.mjs';

function load(name, diagramId) {
    const layout = layoutDiagram(sample(name), diagramId, { notation, rules, measurer });
    const plan = buildRenderPlan(layout, { notation });
    return {
        layout, plan,
        node: (id) => layout.nodes.find((n) => n.id === id),
        edge: (id) => layout.edges.find((e) => e.id === id),
        glyphs: (g) => plan.ops.filter((o) => o.glyph === g),
        ops: (flag) => plan.ops.filter((o) => o[flag] !== undefined),
        hit: (id) => plan.hits.find((h) => h.id === id),
    };
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const inside = (inner, outer) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
function matchesGolden(name, plan) {
    const { created, expected } = golden(`${name}.plan.json`, plan);
    if (created) console.log(`    (golden file created: tests/golden/${name}.plan.json)`);
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
}

// ───────────────────────── class: n-ary association ─────────────────────────
const cls = load('class-advanced', 'd_advanced');

test('CLS-18: an n-ary association is a diamond; every participant is tied to it by a plain line with its own end labels', () => {
    const diamond = cls.node('na_plays');
    assert.equal(diamond.content.kind, 'symbol');
    assert.equal(diamond.content.symbol, 'diamond');
    assert.deepEqual([diamond.rect.w, diamond.rect.h], [44, 28]);
    assert.equal(diamond.content.label.lines[0].text, 'plays in');
    assert.ok(diamond.content.label.bounds.y >= diamond.rect.h, 'the association name sits below the diamond');
    const cx = diamond.rect.x + 22, cy = diamond.rect.y + 14;
    for (const id of ['r_na_team', 'r_na_player', 'r_na_season']) {
        const e = cls.edge(id);
        assert.deepEqual(e.dash, []);
        assert.equal(e.sourceHead, 'none');
        assert.equal(e.targetHead, 'none');
        const p = e.points[0];
        assert.ok(near(Math.abs(p.x - cx) / 22 + Math.abs(p.y - cy) / 14, 1, 1e-6), `${id} starts on the diamond outline`);
    }
    assert.ok(cls.edge('r_na_player').labels.some((l) => l.text === 'goalie'));
    assert.ok(cls.edge('r_na_season').labels.some((l) => l.text === '0..1'));
});

// ───────────────────────── activity: pins, regions, interrupting edge, nested lanes ─────────────────────────
const act = load('activity-advanced', 'd_act2');

test('ACT-12: pins are small squares on the action border; object flows run between pins and expansion nodes', () => {
    const pin = act.node('pin_items');
    assert.equal(pin.content.symbol, 'square');
    assert.deepEqual([pin.rect.w, pin.rect.h], [12, 12]);
    assert.equal(pin.content.label.lines[0].text, 'items');
    assert.equal(act.glyphs('pin').length, 2);
    const host = act.node('act_receive').rect;
    assert.ok(near(pin.rect.y + 6, host.y + host.h), 'the output pin straddles the bottom border of its action');
    assert.equal(act.edge('of_01').targetHead, 'open');
    assert.equal(act.edge('of_01').relation.target, 'en_in');
});

test('ACT-13: an expansion region is a dashed rounded box with its mode keyword; expansion nodes are rows of cells on its border', () => {
    const region = act.node('er_1');
    assert.equal(region.content.kind, 'regionBox');
    assert.equal(region.content.lines[0].text, '«iterative»');
    assert.equal(region.isContainer, true, 'drawn behind what it contains');
    const op = act.plan.ops.find((o) => o.region === 'expansionRegion');
    assert.deepEqual([op.op, op.dash, op.fill], ['roundRect', [6, 4], null]);
    assert.equal(act.glyphs('expansionNode').length, 2);
    assert.equal(act.ops('expansionCell').length, 6, 'four cells need three dividers each');
    const top = act.node('en_in').rect, bottom = act.node('en_out').rect;
    assert.ok(near(top.y + top.h / 2, region.rect.y) && near(bottom.y + bottom.h / 2, region.rect.y + region.rect.h), 'input on the top border, output on the bottom');
    assert.ok(inside(act.node('act_pick').rect, region.rect));
});

test('ACT-14: a call behaviour action carries the rake symbol', () => {
    assert.equal(act.node('act_pick').content.icon, 'rake');
    assert.equal(act.node('act_receive').content.icon, null);
    const rake = act.glyphs('rake');
    assert.equal(rake.length, 1);
    const r = act.node('act_pick').rect;
    assert.ok(rake[0].x1 > r.x + r.w / 2 && rake[0].y1 > r.y + r.h / 2, 'in the lower right corner');
});

test('ACT-15: an interruptible region is dashed; the interrupting edge is a lightning bolt', () => {
    const op = act.plan.ops.find((o) => o.region === 'interruptibleRegion');
    assert.deepEqual([op.op, op.dash], ['roundRect', [6, 4]]);
    const edge = act.edge('cf_05');
    assert.equal(edge.interrupting, true);
    assert.equal(act.edge('cf_03').interrupting, undefined);
    const line = act.plan.ops.find((o) => o.interrupting);
    assert.equal(line.points.length, 6, 'start, where the bolt leaves the line, its two corners, where it rejoins, end');
    const [a, , b, c, , d] = line.points;
    const side = (p) => Math.sign((d.x - a.x) * (p.y - a.y) - (d.y - a.y) * (p.x - a.x));
    assert.equal(side(b) * side(c), -1, 'the bolt crosses the line it replaces');
    assert.ok(polylineLength(line.points) > polylineLength([a, d]));
    // short lines keep their shape rather than getting a cramped bolt
    const short = [{ x: 0, y: 0 }, { x: 20, y: 0 }];
    assert.equal(zigzagPolyline(short), short);
});

test('ACT-16: a partition that holds partitions shows as a header band over its sub-lanes', () => {
    const org = act.node('p_org'), wh = act.node('p_wh'), ship = act.node('p_ship');
    assert.ok(inside(wh.rect, org.rect) && inside(ship.rect, org.rect));
    assert.equal(wh.rect.y, org.rect.y + org.content.headerH, 'sub-lanes start under the parent header');
    const order = act.layout.nodes.map((n) => n.id);
    assert.ok(order.indexOf('p_org') < order.indexOf('p_wh'), 'the outer lane is painted first');
    assert.equal(org.content.lines[0].text, 'Fulfilment');
    assert.equal(act.layout.frame.tab.text, 'act Ship order');
    matchesGolden('activity-advanced', act.plan);
});

// ───────────────────────── sequence: gates, continuation, coregion, constraints, nesting ─────────────────────────
const seq = load('sequence-advanced', 'd_sd2');
const S = seq.layout.sequence;
const message = (id) => S.messages.find((m) => m.id === id);
const lifeline = (id) => S.lifelines.find((l) => l.id === id);

test('SD-15: a message through a gate ends exactly on the frame and carries no lost / found circle', () => {
    const frame = seq.layout.frame.rect;
    const incoming = message('g_in'), outgoing = message('g_out');
    assert.deepEqual(incoming.gate, { end: 'source', side: 'left' });
    assert.ok(near(incoming.points[0].x, frame.x), 'the incoming message starts on the frame');
    assert.ok(near(outgoing.points[1].x, frame.x), 'the outgoing message ends on the frame');
    assert.equal(incoming.sourceHead, 'none');
    assert.equal(incoming.targetHead, 'open');
    assert.ok(near(incoming.label.x, (incoming.points[0].x + incoming.points[1].x) / 2), 'the label is re-centred after the frame is known');
    assert.ok(!seq.plan.ops.some((o) => o.glyph === 'filledCircle'));
    const doc = sample('sequence-advanced');
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    delete doc.model.elements.find((e) => e.id === 'g_in').sourceGate;
    const { issues } = validateDocument(doc, { schema, rules });
    assert.ok(issues.some((i) => i.message.includes('neither "found" nor from a gate')), 'without the gate flag a null source is an error');
});

test('SD-16: a continuation is a rounded label across the lifelines it covers, ordered like a message', () => {
    assert.deepEqual(S.continuations.map((c) => c.label.text), ['granted', 'denied']);
    const ok = S.continuations[0];
    assert.ok(ok.rect.x < lifeline('ll_api').cx && ok.rect.x + ok.rect.w > lifeline('ll_auth').cx, 'spans both covered lifelines');
    assert.ok(ok.rect.y > message('m5').y && ok.rect.y < message('m6').y, 'sits between the messages around it');
    const op = seq.ops('continuation')[0];
    assert.equal(op.op, 'roundRect');
    assert.equal(op.radius, ok.rect.h / 2);
    assert.equal(seq.hit('c_ok').elementKind, 'continuation');
});

test('SD-17: a coregion is a pair of brackets on its lifeline instead of a par frame', () => {
    const co = S.fragments.find((f) => f.id === 'f_co');
    assert.equal(co.coregion, true);
    assert.equal(co.tab, null);
    assert.ok(near(co.rect.x + co.rect.w / 2, lifeline('ll_api').cx));
    assert.ok(co.rect.y < message('m7').y && co.rect.y + co.rect.h > message('m8').y, 'encloses both messages');
    const brackets = seq.ops('coregion');
    assert.equal(brackets.length, 2);
    assert.ok(brackets.every((b) => b.op === 'polyline' && b.points.length === 4));
    assert.ok(brackets[0].points[0].y > brackets[0].points[1].y && brackets[1].points[0].y < brackets[1].points[1].y, 'the brackets open towards each other');
    assert.ok(!seq.plan.ops.some((o) => o.fragment === 'f_co' || o.fragmentTab === 'f_co'));
});

test('SD-18: time constraint at the receiving end; duration constraint as a dimension line between two messages', () => {
    const reply = message('m9');
    assert.equal(reply.constraint.text, '{t..t+3}');
    assert.ok(reply.constraint.y > reply.y, 'below the message line');
    assert.equal(reply.constraint.align, 'left', 'reads away from the receiving lifeline');
    assert.ok(seq.ops('timeConstraint').length === 1);

    const [d] = S.durations;
    assert.deepEqual([d.y1, d.y2], [message('m1').y, reply.y]);
    assert.equal(d.side, -1, 'both messages leave to the right, so the dimension line stands on the left');
    assert.ok(d.x < lifeline('ll_client').cx);
    assert.equal(d.label.text, '{0..3s}');
    assert.equal(d.ticks.length, 2);
    assert.equal(seq.ops('duration').length, 1);
    assert.equal(seq.hit('dc_1').elementKind, 'durationConstraint');
});

test('SD-19: a fragment nested in an operand is drawn inside the outer frame, inset on both sides', () => {
    const alt = S.fragments.find((f) => f.id === 'f_alt'), loop = S.fragments.find((f) => f.id === 'f_loop');
    assert.equal(alt.depth, 0);
    assert.equal(loop.depth, 1);
    assert.ok(inside(loop.rect, alt.rect), 'the loop lies within the alt');
    assert.ok(loop.rect.y >= alt.rect.y + alt.tab.h, 'below the outer operator tab');
    assert.equal(alt.separators.length, 1);
    assert.ok(alt.separators[0].y > loop.rect.y + loop.rect.h, 'the else operand starts after the nested loop');
    assert.deepEqual(alt.guards.map((g) => g.text), ['[token valid]', '[else]']);
    assert.equal(seq.layout.frame.tab.text, 'sd Authorize');
    matchesGolden('sequence-advanced', seq.plan);
});

// ───────────────────────── timing: value lifeline, duration constraint ─────────────────────────
const tim = load('timing-advanced', 'd_tim2');
const T = tim.layout.timing;
const row = (id) => T.rows.find((r) => r.id === id);
const xOf = (t) => T.plot.x + t * 60;

test('TIM-06: a general value lifeline is one band whose edges cross at every change, with the value in between', () => {
    const bus = row('ll_bus');
    assert.ok(bus.value, 'the DataBus row is a value lifeline');
    assert.equal(row('ll_ctl').value, undefined, 'the Controller row stays a state timeline');
    assert.equal(bus.value.upper.length, 8, 'start, two points per crossing, end');
    assert.deepEqual(bus.value.labels.map((l) => l.text), ['0x00', '0x3F', '0xA2', '0x00']);
    const { band } = bus.value;
    for (const t of [2, 4.5, 7]) {
        const i = bus.value.upper.findIndex((p) => near(p.x, xOf(t) - 5));
        assert.ok(i > 0, `a crossing at t=${t}`);
        assert.notEqual(bus.value.upper[i].y, bus.value.upper[i + 1].y, 'the edge changes sides');
        assert.equal(bus.value.upper[i].y, bus.value.lower[i + 1].y, 'and meets the other edge');
    }
    assert.ok(near(bus.value.labels[1].x, (xOf(2) + xOf(4.5)) / 2), 'the value is centred between its crossings');
    assert.equal(tim.ops('valueLine').length, 2);
    assert.ok(!tim.plan.ops.some((o) => o.stateLine === 'll_bus'));
    assert.equal(band.h, 22);
    const write = T.messages.find((m) => m.id === 'm_tx');
    assert.ok(near(write.points[1].y, band.y + band.h / 2), 'messages attach to the middle of the band');
    assert.equal(tim.hit('tl_bus').shape, 'rect');
});

test('TIM-07: a duration constraint is a dimension line over the interval it limits', () => {
    const [d] = T.durations;
    assert.ok(near(d.x1, xOf(4)) && near(d.x2, xOf(7)));
    assert.ok(d.y > row('ll_ctl').rect.y && d.y < row('ll_ctl').rect.y + 16, 'in the top padding of its row');
    assert.equal(d.label.text, '{d..3*d}');
    assert.ok(near(d.label.x, (d.x1 + d.x2) / 2) && d.label.y < d.y, 'the constraint is centred above the line');
    assert.equal(tim.ops('duration').length, 1);
    assert.equal(tim.ops('durationTick').length, 2);
    const anchor = tim.edge('r_note');
    assert.ok(rectContains(expandRect(row('ll_bus').rect, 0.01), anchor.points[anchor.points.length - 1]));
    assert.equal(tim.layout.frame.tab.text, 'sd Bus write');
    matchesGolden('timing-advanced', tim.plan);
});
