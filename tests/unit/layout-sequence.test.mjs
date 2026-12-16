import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { rectContains } from '../../src/frontend/uml/layout/geometry.js';
import { notation, rules, measurer, sample, golden } from './helpers.mjs';

const doc = sample('sequence-diagram');
const layout = layoutDiagram(doc, 'd_sd', { notation, rules, measurer });
const seq = layout.sequence;
const plan = buildRenderPlan(layout, { notation });
const lifeline = (id) => seq.lifelines.find((l) => l.id === id);
const message = (id) => seq.messages.find((m) => m.id === id);
const fragment = (id) => seq.fragments.find((f) => f.id === id);
const execs = (id) => seq.executions.filter((e) => e.lifelineId === id).sort((a, b) => a.y - b.y);
const near = (a, b) => Math.abs(a - b) < 1e-6;

test('SD-01: lifelines — head text name : Class, anonymous :Class, actor as stick figure, dashed tail', () => {
    assert.equal(seq.lifelines.length, 6);
    assert.equal(lifeline('ll_service').label.text, 'svc : OrderService');
    assert.equal(lifeline('ll_ui').label.text, ':CheckoutPage');
    const actor = lifeline('ll_customer');
    assert.equal(actor.isActor, true);
    assert.ok(actor.figureRect);
    assert.equal(plan.ops.filter((o) => o.glyph === 'stickFigure').length, 1);
    const tails = plan.ops.filter((o) => o.lifelineTail);
    assert.equal(tails.length, 6);
    for (const t of tails) assert.deepEqual(t.dash, [6, 4]);
    for (const l of seq.lifelines) assert.ok(near(l.cx, l.view.x + l.w / 2));
});

test('SD-14: timeline order — messages run top to bottom by `order`', () => {
    const ordered = doc.model.elements.filter((e) => e.kind === 'message').sort((a, b) => a.order - b.order);
    let previous = -Infinity;
    for (const el of ordered) {
        const m = message(el.id);
        assert.ok(m.y > previous, `${el.id} is below the previous message`);
        previous = m.y;
    }
    assert.ok(seq.interactionUses[0].rect.y + seq.interactionUses[0].rect.h < message('m01').y, 'interaction use (order 0) comes first');
});

test('SD-03/04/05: sync, async and reply notation', () => {
    const sync = message('m01');
    assert.deepEqual(sync.dash, []);
    assert.equal(sync.targetHead, 'filledTriangle');
    const async = message('m08');
    assert.deepEqual(async.dash, []);
    assert.equal(async.targetHead, 'open');
    const reply = message('m05');
    assert.deepEqual(reply.dash, [6, 4]);
    assert.equal(reply.targetHead, 'open');
    assert.ok(reply.points[0].x > reply.points[1].x, 'reply runs right-to-left back to the caller');
    assert.equal(sync.label.text, 'placeOrder(cart)');
    assert.ok(sync.label.y < sync.y, 'label sits above the line');
});

test('SD-06/07: create lowers the target head to the message; delete ends the lifeline with ×', () => {
    const create = message('m03');
    const order = lifeline('ll_order');
    assert.deepEqual(create.dash, [6, 4]);
    assert.equal(create.targetHead, 'open');
    assert.ok(near(order.headRect.y + order.headRect.h / 2, create.y), 'head is centred on the create message');
    assert.ok(near(create.points[1].x, order.headRect.x), 'arrow ends at the head box');
    assert.ok(order.headRect.y > lifeline('ll_service').headRect.y, 'created later, so its head is lower');

    const del = message('m11');
    assert.equal(del.targetHead, 'filledTriangle');
    assert.ok(order.destroy && near(order.destroy.y, del.y));
    assert.ok(near(order.tailBottom, del.y), 'tail stops at the destruction');
    assert.equal(plan.ops.filter((o) => o.destroy === 'll_order').length, 2);
});

test('SD-08/09: lost / found circles and the self-message loop', () => {
    const lost = message('m14');
    assert.equal(lost.targetHead, 'filledCircle');
    assert.ok(lost.points[1].x > lifeline('ll_gateway').cx, 'lost message ends in free space');
    const found = message('m15');
    assert.equal(found.sourceHead, 'filledCircle');
    assert.equal(found.targetHead, 'open');
    const self = message('m10');
    assert.equal(self.self, true);
    assert.equal(self.points.length, 4);
    assert.ok(self.points[3].y > self.points[0].y);
    assert.equal(self.label.align, 'left');
});

test('SD-02: execution specifications are derived from sync messages and their replies', () => {
    const ui = execs('ll_ui');
    assert.ok(near(ui[0].y, message('m01').y) && near(ui[0].y + ui[0].h, message('m13').y), 'UI active from placeOrder to receipt');
    const service = execs('ll_service');
    assert.ok(near(service[0].y, message('m02').y) && near(service[0].y + service[0].h, message('m12').y));
    assert.equal(service.length, 2, 'outer activation plus the nested one for the self call');
    assert.equal(service[1].depth, 1);
    assert.ok(service[1].x > service[0].x, 'nested activation is offset to the right');
    const gateway = execs('ll_gateway');
    assert.ok(near(gateway[0].y, message('m04').y) && near(gateway[0].y + gateway[0].h, message('m05').y));
    const repo = execs('ll_repo');
    assert.ok(near(repo[0].y, message('m06').y) && near(repo[0].y + repo[0].h, message('m07').y));
    // arrows stop at the activation bar, not at the lifeline axis
    const m02 = message('m02');
    assert.ok(near(m02.points[1].x, service[0].x), 'sync arrow ends at the left edge of the bar');
});

test('SD-10/11: combined fragments enclose their messages; operator tab, guards and dashed operand separator', () => {
    const loop = fragment('f_loop');
    assert.equal(loop.tab.text, 'loop');
    assert.deepEqual(loop.guards.map((g) => g.text), ['[retry < 3]']);
    assert.equal(loop.separators.length, 0);
    for (const id of ['m04', 'm05']) assert.ok(rectContains(loop.rect, { x: message(id).points[0].x, y: message(id).y }), `${id} inside loop`);
    assert.ok(message('m03').y < loop.rect.y && message('m06').y > loop.rect.y + loop.rect.h, 'neighbours stay outside');

    const alt = fragment('f_alt');
    assert.equal(alt.tab.text, 'alt');
    assert.deepEqual(alt.guards.map((g) => g.text), ['[result.ok]', '[else]']);
    assert.equal(alt.separators.length, 1);
    const sepY = alt.separators[0].y;
    const invariant = seq.invariants[0];
    assert.ok(sepY > invariant.rect.y + invariant.rect.h && sepY < message('m09').y, 'separator between the two operands');
    for (const id of ['m06', 'm07', 'm08', 'm09']) assert.ok(message(id).y > alt.rect.y && message(id).y < alt.rect.y + alt.rect.h);
    assert.ok(message('m10').y > alt.rect.y + alt.rect.h);
    const drawn = plan.ops.filter((o) => o.operandSeparator === 'f_alt');
    assert.equal(drawn.length, 1);
    assert.deepEqual(drawn[0].dash, [6, 4]);
    assert.ok(notation.elements.fragment.operators.includes('alt') && notation.elements.fragment.operators.length === 12);
});

test('SD-12/13: interaction use (ref) and state invariant', () => {
    const use = seq.interactionUses[0];
    assert.equal(use.tab.text, 'ref');
    assert.equal(use.name.text, 'Authentication');
    assert.ok(use.rect.x < lifeline('ll_customer').cx && use.rect.x + use.rect.w > lifeline('ll_ui').cx, 'spans the covered lifelines');
    const inv = seq.invariants[0];
    assert.equal(inv.label.text, '{status == Paid}');
    assert.ok(near(inv.rect.x + inv.rect.w / 2, lifeline('ll_order').cx));
    assert.ok(inv.rect.y > message('m08').y && inv.rect.y + inv.rect.h < message('m09').y);
    assert.ok(plan.ops.some((o) => o.op === 'roundRect' && o.invariant === 'si_paid'));
});

test('a note can anchor to a combined fragment; hits cover lifelines, messages and fragments', () => {
    const anchor = layout.edges.find((e) => e.id === 'r_note');
    assert.ok(anchor, 'anchor edge exists');
    const loop = fragment('f_loop').rect;
    const tip = anchor.points[anchor.points.length - 1];
    assert.ok(near(tip.x, loop.x + loop.w) || near(tip.y, loop.y) || near(tip.y, loop.y + loop.h) || near(tip.x, loop.x), 'ends on the fragment border');
    const kinds = new Set(plan.hits.map((h) => h.elementKind));
    for (const k of ['lifeline', 'message', 'fragment', 'interactionUse', 'stateInvariant', 'note']) assert.ok(kinds.has(k), k);
    assert.equal(plan.hits.filter((h) => h.elementKind === 'message').length, 15);
});

test('frame heading and golden plan', () => {
    assert.equal(layout.frame.tab.text, 'sd Checkout');
    const { created, expected } = golden('sequence-diagram.plan.json', plan);
    if (created) console.log('    (golden file created: tests/golden/sequence-diagram.plan.json)');
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
});
