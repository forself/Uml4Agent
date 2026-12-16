import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { notation, rules, measurer, sample, golden } from './helpers.mjs';

const layout = layoutDiagram(sample('state-machine'), 'd_stm', { notation, rules, measurer });
const plan = buildRenderPlan(layout, { notation });
const node = (id) => layout.nodes.find((n) => n.id === id);
const edge = (id) => layout.edges.find((e) => e.id === id);
const glyphs = (name) => plan.ops.filter((o) => o.glyph === name);

test('STM-01: simple states are rounded boxes with an internal-activities compartment only when needed', () => {
    const fresh = node('st_new');
    assert.equal(fresh.content.kind, 'compartmentBox');
    assert.equal(fresh.content.rounded, true);
    assert.deepEqual(fresh.content.compartments.map((c) => c.key), ['name', 'internalActivities']);
    assert.deepEqual(fresh.content.compartments[1].lines.map((l) => l.text), ['entry / assignId()']);
    const paid = node('st_paid');
    assert.deepEqual(paid.content.compartments[1].lines.map((l) => l.text), ['entry / notify()', 'query / reply()']);
    assert.deepEqual(node('st_pending').content.compartments[1].lines.map((l) => l.text), ['do / awaitPayment']);
    const packing = node('st_packing');
    assert.deepEqual(packing.content.compartments.map((c) => c.key), ['name'], 'no empty compartment');
    assert.ok(plan.ops.some((o) => o.op === 'roundRect' && o.id === 'st_packing'));
});

test('STM-02: composite state has a header, two orthogonal regions and a dashed separator between them', () => {
    const active = node('st_active');
    assert.equal(active.content.kind, 'compositeState');
    assert.deepEqual(active.content.lines.map((l) => l.text), ['Active', 'entry / startTimers()', 'exit / stopTimers()']);
    assert.equal(active.content.regions.length, 2);
    assert.equal(active.content.separators.length, 1);
    const sep = active.content.separators[0];
    assert.equal(sep.y1, sep.y2, 'regions are stacked, so the separator is horizontal');
    const paymentBottom = Math.max(...['st_pending', 'st_paid', 'dh_1'].map((id) => node(id).rect.y + node(id).rect.h));
    const fulfilmentTop = Math.min(...['st_packing', 'st_shipped'].map((id) => node(id).rect.y));
    assert.ok(sep.y1 > paymentBottom && sep.y1 < fulfilmentTop, 'separator lies between the two regions');
    assert.deepEqual(active.content.regionLabels.map((l) => l.text), ['payment', 'fulfilment']);
    const drawn = plan.ops.find((o) => o.regionSeparator);
    assert.deepEqual(drawn.dash, [6, 4]);
    assert.equal(layout.nodes[0].id, 'st_active', 'composite state is drawn behind its members');
    for (const id of ['st_pending', 'st_paid', 'st_packing', 'st_shipped']) {
        assert.ok(node(id).rect.y >= active.rect.y + active.content.headerH, `${id} is below the header`);
    }
});

test('STM-03: submachine state carries the spectacles marker', () => {
    assert.equal(node('st_review').content.submachine, true);
    assert.equal(glyphs('spectacles').length, 1);
});

test('STM-04/05/06/07: pseudostate symbols', () => {
    const expected = {
        i_top: 'filledCircle', i_pay: 'filledCircle', i_ful: 'filledCircle', f_1: 'bullseye', t_1: 'cross',
        c_valid: 'diamond', j_1: 'filledCircle', sh_1: 'circleText', dh_1: 'circleText', ep_resume: 'hollowCircle', xp_fraud: 'circleCross',
    };
    for (const [id, symbol] of Object.entries(expected)) assert.equal(node(id).content.symbol, symbol, id);
    assert.equal(node('sh_1').content.text, 'H');
    assert.equal(node('dh_1').content.text, 'H*');
    assert.ok(plan.ops.some((o) => o.op === 'text' && o.text === 'H*'));
    assert.deepEqual([node('j_1').rect.w, node('j_1').rect.h], [14, 14], 'junction is a small filled circle');
    for (const id of ['ep_resume', 'xp_fraud']) {
        const n = node(id);
        const active = node('st_active').rect;
        assert.ok(Math.abs(n.rect.x + n.rect.w / 2 - (active.x + active.w)) < 1e-6, `${id} sits on the border of Active`);
        assert.ok(n.content.label.bounds.x >= n.rect.w, `${id} label is beside the symbol`);
    }
});

test('STM-08: transitions are solid with open heads and labelled trigger [guard] / effect', () => {
    const labelOf = (id) => edge(id).labels.map((l) => l.text);
    assert.deepEqual(labelOf('t_06'), ['paid [ok] / receipt()']);
    assert.deepEqual(labelOf('t_03'), ['[valid]']);
    assert.deepEqual(labelOf('t_04'), ['[else] / logReject()']);
    assert.deepEqual(labelOf('t_02'), ['submit']);
    assert.deepEqual(labelOf('t_01'), [], 'no label when the transition has no trigger, guard or effect');
    for (const e of layout.edges.filter((x) => x.kind === 'transition')) {
        assert.deepEqual(e.dash, [], e.id);
        assert.equal(e.targetHead, 'open', e.id);
    }
});

test('transitions attach to round pseudostates on the circle', () => {
    const e = edge('t_01');
    const r = node('i_top').rect;
    const p = e.points[0];
    const d = Math.hypot(p.x - (r.x + r.w / 2), p.y - (r.y + r.h / 2));
    assert.ok(Math.abs(d - r.w / 2) < 1e-6);
});

test('STM-09: frame heading and golden plan', () => {
    assert.equal(layout.frame.tab.text, 'stm Order');
    const { created, expected } = golden('state-machine.plan.json', plan);
    if (created) console.log('    (golden file created: tests/golden/state-machine.plan.json)');
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
});
