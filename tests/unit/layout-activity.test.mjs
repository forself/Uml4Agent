import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { notation, rules, measurer, sample, golden } from './helpers.mjs';

const layout = layoutDiagram(sample('activity-diagram'), 'd_act', { notation, rules, measurer });
const plan = buildRenderPlan(layout, { notation });
const node = (id) => layout.nodes.find((n) => n.id === id);
const edge = (id) => layout.edges.find((e) => e.id === id);
const glyphs = (name) => plan.ops.filter((o) => o.glyph === name);

test('ACT-01/02/03: initial, activity final and flow final symbols', () => {
    assert.equal(node('i_1').content.symbol, 'filledCircle');
    assert.equal(glyphs('filledCircle')[0].fill, '--cl-text', 'initial node is filled with the stroke colour');
    assert.equal(node('af_1').content.symbol, 'bullseye');
    assert.equal(node('ff_1').content.symbol, 'circleCross');
    assert.equal(glyphs('bullseye').length, 1);
    assert.equal(glyphs('circleCross').length, 1);
});

test('ACT-04/07/08: actions are rounded, object nodes rectangular, signals are pentagons, time event is an hourglass', () => {
    assert.equal(node('act_pay').shape, 'roundRect');
    assert.ok(plan.ops.some((o) => o.op === 'roundRect' && o.id === 'act_pay'));
    assert.equal(node('on_order').shape, 'rect');
    assert.equal(node('on_order').content.lines[0].text, 'Order [confirmed]');
    const send = glyphs('convexPentagon')[0];
    const accept = glyphs('concavePentagon')[0];
    assert.equal(send.points.length, 5);
    assert.equal(accept.points.length, 5);
    const sendRect = node('ss_pay').rect;
    assert.equal(send.points[2].x, sendRect.x + sendRect.w, 'convex point is on the right');
    const acceptRect = node('ae_approved').rect;
    assert.ok(accept.points[4].x > acceptRect.x, 'concave notch cuts into the left side');
    const time = node('te_1');
    assert.equal(time.content.symbol, 'hourglass');
    assert.equal(time.content.label.lines.map((l) => l.text).join(' '), '24h without approval', 'label wraps at the external-label width');
    assert.ok(time.content.label.bounds.y >= time.rect.h);
});

test('ACT-05/06: decision / merge diamonds and fork / join bars', () => {
    assert.equal(node('d_1').content.symbol, 'diamond');
    assert.equal(node('mg_1').content.symbol, 'diamond');
    assert.equal(node('d_1').content.label, null, 'a decision shows no name; guards carry the meaning');
    for (const id of ['f_1', 'j_1']) {
        const n = node(id);
        assert.equal(n.content.symbol, 'bar');
        assert.ok(n.rect.w > n.rect.h * 10, 'horizontal bar');
    }
    assert.equal(glyphs('bar').every((o) => o.fill === '--cl-text'), true);
    const d = node('d_1').rect;
    const out = edge('cf_03').points[0];
    assert.ok(Math.abs(out.x - (d.x + d.w)) < 1e-6 && Math.abs(out.y - (d.y + d.h / 2)) < 1e-6, 'flow leaves the diamond at its right corner');
});

test('ACT-09: control and object flows are solid with open heads; guards are bracketed', () => {
    for (const id of ['cf_01', 'cf_10', 'of_01', 'of_02']) {
        assert.deepEqual(edge(id).dash, [], id);
        assert.equal(edge(id).targetHead, 'open', id);
        assert.equal(edge(id).sourceHead, 'none', id);
    }
    assert.ok(edge('cf_03').labels.some((l) => l.text === '[cart empty]'));
    assert.ok(edge('cf_04').labels.some((l) => l.text === '[else]'));
});

test('ACT-10: partitions are swimlanes with a header band, drawn behind their members', () => {
    const lanes = ['p_customer', 'p_system'].map(node);
    for (const lane of lanes) {
        assert.equal(lane.content.kind, 'container');
        assert.equal(lane.content.band, true);
        assert.equal(lane.content.headerH, 28);
        assert.equal(lane.content.lines[0].font.bold, true);
    }
    assert.deepEqual(layout.nodes.slice(0, 2).map((n) => n.id).sort(), ['p_customer', 'p_system']);
    const customer = node('p_customer').rect;
    for (const id of sample('activity-diagram').model.elements.find((e) => e.id === 'p_customer').members) {
        const r = node(id).rect;
        assert.ok(r.x >= customer.x && r.x + r.w <= customer.x + customer.w, `${id} lies inside the Customer lane`);
    }
});

test('ACT-11: frame heading and golden plan', () => {
    assert.equal(layout.frame.tab.text, 'act Fulfil order');
    const { created, expected } = golden('activity-diagram.plan.json', plan);
    if (created) console.log('    (golden file created: tests/golden/activity-diagram.plan.json)');
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
});
