import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { notation, rules, measurer, sample, SAMPLE_NAMES } from './helpers.mjs';

const layout = layoutDiagram(sample('class-diagram'), 'd_domain', { notation, rules, measurer });
const node = (id) => layout.nodes.find((n) => n.id === id);
const edge = (id) => layout.edges.find((e) => e.id === id);
const texts = (lines) => lines.map((l) => l.text);

test('all nodes and edges of the class diagram are laid out', () => {
    assert.equal(layout.nodes.length, 9);
    assert.equal(layout.edges.length, 8);
    for (const n of layout.nodes) {
        assert.ok(n.rect.w > 0 && n.rect.h > 0, `${n.id} has a size`);
        assert.ok(n.rect.w >= (n.view.w ?? 0), `${n.id} is at least as wide as its view`);
        assert.ok(n.rect.h >= (n.view.h ?? 0), `${n.id} is at least as tall as its view`);
    }
});

test('CLS-01/02/03/04/05: class compartments, stereotype, abstract italics, static underline, derived, readOnly', () => {
    const order = node('c_order');
    assert.equal(order.content.kind, 'compartmentBox');
    assert.deepEqual(order.content.compartments.map((c) => c.key), ['name', 'attributes', 'operations']);
    const [nameComp, attrComp, opComp] = order.content.compartments;
    assert.deepEqual(texts(nameComp.lines), ['«entity»', 'Order']);
    assert.equal(nameComp.lines[1].font.bold, true);
    assert.equal(nameComp.lines[1].font.italic, false);
    assert.deepEqual(texts(attrComp.lines), [
        '-id : int', '-createdAt : Date', '+status : OrderStatus = OPEN', '-count : int', '+/total : Money {readOnly}',
    ]);
    assert.equal(attrComp.lines[3].underline, true, 'static attribute is underlined');
    assert.equal(attrComp.lines[0].underline, false);
    assert.deepEqual(texts(opComp.lines), [
        '+addItem(p : Product, qty : int = 1) : void', '+total() : Money {query}', '#validate() : boolean',
    ]);
    assert.ok(order.content.compartments.every((c, i) => i === 0 || c.top > 0));

    const payment = node('c_payment');
    assert.equal(payment.content.compartments[0].lines[0].font.italic, true, 'abstract class name is italic');
    assert.equal(payment.content.compartments[2].lines[0].font.italic, true, 'abstract operation is italic');
});

test('CLS-06/07: interface keyword without attribute compartment, enumeration literals', () => {
    const iface = node('i_discount');
    assert.deepEqual(iface.content.compartments.map((c) => c.key), ['name', 'operations']);
    assert.deepEqual(texts(iface.content.compartments[0].lines), ['«interface»', 'Discountable']);
    const en = node('e_status');
    assert.deepEqual(en.content.compartments.map((c) => c.key), ['name', 'literals']);
    assert.deepEqual(texts(en.content.compartments[1].lines), ['OPEN', 'PAID', 'SHIPPED', 'CANCELLED']);
});

test('COM-03: note is a folded corner with wrapped lines; anchor is dashed without heads', () => {
    const note = node('n_1');
    assert.equal(note.content.kind, 'note');
    assert.ok(note.content.lines.length >= 2);
    const anchor = edge('r_note');
    assert.deepEqual(anchor.dash, [6, 4]);
    assert.equal(anchor.sourceHead, 'none');
    assert.equal(anchor.targetHead, 'none');
});

test('CLS-08/09: association ends — aggregation diamonds, navigability heads, role and multiplicity labels', () => {
    const comp = edge('r_order_item');
    assert.equal(comp.sourceHead, 'filledDiamond');
    assert.equal(comp.targetHead, 'open');
    const compTexts = comp.labels.map((l) => l.text);
    assert.ok(compTexts.includes('1') && compTexts.includes('1..*') && compTexts.includes('items'));

    const shared = edge('r_customer_order');
    assert.equal(shared.sourceHead, 'hollowDiamond');
    assert.equal(shared.targetHead, 'open');
    const sharedTexts = shared.labels.map((l) => l.text);
    for (const t of ['places', 'buyer', 'orders', '*', '1']) assert.ok(sharedTexts.includes(t), `label ${t}`);
    assert.equal(shared.labels.find((l) => l.key === 'name').text, 'places');

    const plain = edge('r_item_product');
    assert.equal(plain.sourceHead, 'cross', 'explicitly non-navigable end shows ×');
    assert.equal(plain.targetHead, 'open');
    assert.deepEqual(plain.dash, []);
});

test('CLS-10/11/12: generalization, realization and dependency line styles and heads', () => {
    const gen = edge('r_card_gen');
    assert.deepEqual(gen.dash, []);
    assert.equal(gen.targetHead, 'hollowTriangle');
    assert.equal(gen.sourceHead, 'none');
    const real = edge('r_order_discount');
    assert.deepEqual(real.dash, [6, 4]);
    assert.equal(real.targetHead, 'hollowTriangle');
    const dep = edge('r_order_status');
    assert.deepEqual(dep.dash, [6, 4]);
    assert.equal(dep.targetHead, 'open');
    assert.ok(dep.labels.some((l) => l.text === '«use»'), 'dependency shows «use»');
    assert.ok(dep.drawPoints.length >= 2);
});

test('edges start and end on node borders; hollow heads pull the line back', () => {
    const gen = edge('r_card_gen');
    const srcRect = node('c_card').rect;
    const tgtRect = node('c_payment').rect;
    const first = gen.points[0], last = gen.points[gen.points.length - 1];
    assert.ok(Math.abs(first.y - srcRect.y) < 1e-6, 'starts on the top edge of CardPayment');
    assert.ok(Math.abs(last.y - (tgtRect.y + tgtRect.h)) < 1e-6, 'ends on the bottom edge of Payment');
    const drawLast = gen.drawPoints[gen.drawPoints.length - 1];
    assert.ok(drawLast.y > last.y, 'draw polyline stops before the hollow triangle tip');
});

test('COM-01: diagram frame carries the Annex A heading', () => {
    assert.ok(layout.frame);
    assert.equal(layout.frame.tab.text, 'class Domain Model');
    for (const n of layout.nodes) {
        assert.ok(n.rect.x >= layout.frame.rect.x && n.rect.y >= layout.frame.rect.y, `${n.id} inside frame`);
    }
    assert.ok(layout.bounds.w > 0 && layout.bounds.h > 0);
});

test('other Tier 1 samples lay out without throwing (generic fallbacks)', () => {
    for (const name of SAMPLE_NAMES) {
        const doc = sample(name);
        for (const d of doc.diagrams) {
            const result = layoutDiagram(doc, d.id, { notation, rules, measurer });
            assert.ok(result.bounds.w > 0, `${name}/${d.id}`);
        }
    }
});
