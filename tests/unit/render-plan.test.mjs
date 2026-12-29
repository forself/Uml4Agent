import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { collectTokens } from '../../src/frontend/uml/render/painter-canvas.js';
import { notation, rules, measurer, sample, golden, SAMPLE_NAMES } from './helpers.mjs';

const layout = layoutDiagram(sample('class-diagram'), 'd_domain', { notation, rules, measurer });
const plan = buildRenderPlan(layout, { notation });
const ops = (type) => plan.ops.filter((o) => o.op === type);
const heads = (name) => plan.ops.filter((o) => o.op === 'path' && o.head === name);

test('plan uses the documented op vocabulary and theme tokens only', () => {
    const kinds = new Set(plan.ops.map((o) => o.op));
    for (const k of ['rect', 'line', 'text', 'polyline', 'path', 'polygon']) assert.ok(kinds.has(k), k);
    for (const token of collectTokens(plan)) assert.match(token, /^--cl-/);
    for (const o of plan.ops) {
        for (const key of ['stroke', 'fill', 'color']) {
            if (o[key]) assert.match(o[key], /^(--cl-|#)/, `${o.op}.${key}`);
        }
    }
});

test('a rounded box says how round it is by the name the painter reads', () => {
    for (const name of SAMPLE_NAMES) for (const { id } of sample(name).diagrams) {
        const { ops: all } = buildRenderPlan(layoutDiagram(sample(name), id, { notation, rules, measurer }), { notation });
        for (const op of all) if (op.op === 'roundRect') assert.ok(!('r' in op) && (op.radius === undefined || op.radius >= 0), `${name}: ${JSON.stringify(op)}`);
    }
});

test('text ops carry UML text styling (bold names, italic abstract, underlined static)', () => {
    const order = ops('text').find((o) => o.text === 'Order');
    assert.equal(order.font.bold, true);
    assert.equal(order.align, 'center');
    const payment = ops('text').find((o) => o.text === 'Payment');
    assert.equal(payment.font.italic, true);
    const count = ops('text').find((o) => o.text === '-count : int');
    assert.equal(count.underline, true);
    assert.ok(ops('text').some((o) => o.text === '«interface»'));
});

test('arrowheads and line styles follow the notation table', () => {
    assert.equal(heads('hollowTriangle').length, 2, 'generalization + realization');
    assert.equal(heads('filledDiamond').length, 1, 'composition');
    assert.equal(heads('hollowDiamond').length, 1, 'shared aggregation');
    assert.equal(heads('cross').length, 2, 'two explicitly non-navigable ends');
    assert.ok(heads('open').length >= 4, 'navigable ends and dependency');
    for (const h of heads('hollowTriangle')) assert.equal(h.fill, '--cl-bg', 'hollow heads are filled with the background token');
    for (const h of heads('filledDiamond')) assert.equal(h.fill, '--cl-text');
    const dashed = ops('polyline').filter((o) => o.dash && o.dash.length);
    assert.equal(dashed.length, 3, 'realization, dependency and note anchor are dashed');
});

test('frame and hit regions', () => {
    assert.ok(plan.ops.some((o) => o.op === 'polygon' && o.frame), 'pentagon tab');
    assert.ok(plan.ops.some((o) => o.op === 'text' && o.text === 'class Domain Model'));
    assert.equal(plan.hits.length, layout.nodes.length + layout.edges.length);
    assert.ok(plan.hits.every((h) => h.shape === 'rect' || h.shape === 'polyline'));
});

test('golden render plan for the class diagram is stable', () => {
    const { created, expected } = golden('class-diagram.plan.json', plan);
    if (created) console.log('    (golden file created: tests/golden/class-diagram.plan.json)');
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
});
