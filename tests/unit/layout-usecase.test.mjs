import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { polylineMidpoint } from '../../src/frontend/uml/layout/geometry.js';
import { notation, rules, measurer, sample, golden } from './helpers.mjs';

const layout = layoutDiagram(sample('usecase-diagram'), 'd_uc', { notation, rules, measurer });
const plan = buildRenderPlan(layout, { notation });
const node = (id) => layout.nodes.find((n) => n.id === id);
const edge = (id) => layout.edges.find((e) => e.id === id);

test('UC-01: actors are stick figures with the name below; the alternate form is an «actor» box', () => {
    const boxed = node('a_payment');
    assert.equal(boxed.content.kind, 'compartmentBox', 'variant: alternate');
    assert.deepEqual(boxed.content.compartments[0].lines.map((l) => l.text), ['«actor, external»', 'Payment Provider']);
    for (const id of ['a_customer', 'a_member', 'a_admin']) {
        const n = node(id);
        assert.equal(n.content.kind, 'symbol');
        assert.equal(n.content.symbol, 'stickFigure');
        assert.deepEqual([n.rect.w, n.rect.h], [36, 56]);
        assert.ok(n.content.label.lines.length >= 1);
        assert.ok(n.content.label.bounds.y >= n.rect.h, 'label sits below the figure');
    }
    assert.equal(plan.ops.filter((o) => o.glyph === 'stickFigure').length, 3);
    assert.ok(plan.ops.some((o) => o.op === 'text' && o.externalLabel && o.text === 'Customer'));
});

test('UC-02: use cases are ellipses; extension points get their own compartment; abstract is italic', () => {
    const browse = node('uc_browse');
    assert.equal(browse.shape, 'ellipse');
    assert.equal(browse.content.kind, 'labelBox');
    const order = node('uc_order');
    assert.equal(order.content.kind, 'usecase');
    assert.deepEqual(order.content.lines.map((l) => l.text), ['Place Order', 'extension points', 'apply coupon']);
    assert.equal(order.content.lines[1].font.bold, true);
    assert.ok(order.content.separatorY > order.content.lines[0].y && order.content.separatorY < order.content.lines[1].y + 1);
    assert.ok(plan.ops.some((o) => o.op === 'line' && o.extensionSeparator));
    assert.equal(node('uc_pay').content.lines[0].font.italic, true, 'abstract use case name is italic');
    assert.equal(plan.ops.filter((o) => o.op === 'ellipse' && !o.glyph).length, 7);
});

test('UC-03: the subject is a container drawn behind its use cases with the name at the top', () => {
    const subject = node('s_shop');
    assert.equal(subject.content.kind, 'container');
    assert.equal(subject.content.band, false);
    assert.equal(subject.content.lines[0].text, 'Online Shop');
    assert.equal(subject.content.lines[0].font.bold, true);
    assert.ok(subject.content.lines[0].y < 20);
    assert.equal(layout.nodes[0].id, 's_shop', 'container is first in z-order');
});

test('UC-04/05/06/07: association, include, extend and generalization notation', () => {
    const assoc = edge('r_cust_browse');
    assert.deepEqual(assoc.dash, []);
    assert.equal(assoc.sourceHead, 'none');
    assert.equal(assoc.targetHead, 'none');

    const include = edge('r_order_pay');
    assert.deepEqual(include.dash, [6, 4]);
    assert.equal(include.targetHead, 'open');
    assert.ok(include.labels.some((l) => l.text === '«include»'));

    const extend = edge('r_coupon_order');
    assert.deepEqual(extend.dash, [6, 4]);
    assert.equal(extend.targetHead, 'open');
    assert.equal(extend.relation.source, 'uc_coupon', 'extend points from the extension to the base use case');
    const texts = extend.labels.map((l) => l.text);
    assert.ok(texts.includes('«extend»'));
    assert.ok(texts.includes('apply coupon {coupon code entered}'));

    for (const id of ['r_member_gen', 'r_card_gen']) {
        assert.deepEqual(edge(id).dash, []);
        assert.equal(edge(id).targetHead, 'hollowTriangle');
    }
});

test('edges meet ellipses and stick figures on their outline; a note can anchor to a relation', () => {
    const assoc = edge('r_cust_order');
    const uc = node('uc_order').rect;
    const end = assoc.points[assoc.points.length - 1];
    const cx = uc.x + uc.w / 2, cy = uc.y + uc.h / 2;
    const onEllipse = ((end.x - cx) / (uc.w / 2)) ** 2 + ((end.y - cy) / (uc.h / 2)) ** 2;
    assert.ok(Math.abs(onEllipse - 1) < 1e-6, 'end point lies on the ellipse');

    const anchor = edge('r_note');
    const mid = polylineMidpoint(edge('r_coupon_order').points).point;
    const tip = anchor.points[anchor.points.length - 1];
    assert.ok(Math.abs(tip.x - mid.x) < 1e-6 && Math.abs(tip.y - mid.y) < 1e-6);
    assert.deepEqual(anchor.dash, [6, 4]);
});

test('UC-08: frame heading and golden plan', () => {
    assert.equal(layout.frame.tab.text, 'uc Shop');
    const { created, expected } = golden('usecase-diagram.plan.json', plan);
    if (created) console.log('    (golden file created: tests/golden/usecase-diagram.plan.json)');
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
});
