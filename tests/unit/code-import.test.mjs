// uml/code/to-uml.js: merging what source code declares into a document, and placing what the import added.
import test from 'node:test';
import assert from 'node:assert/strict';
import { importCode, arrangeImported } from '../../src/frontend/uml/code/to-uml.js';
import { specsFromModel } from '../../src/frontend/uml/code/spec.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { createEmptyDocument, cloneJson, createIndex, getDiagram } from '../../src/frontend/uml/model/document.js';
import { containerOf } from '../../src/frontend/uml/model/edit.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { sample, schema, rules, defaults, notation, measurer } from './helpers.mjs';
import { language, fixtureSources, readSpecs } from './code-helpers.mjs';

const options = (id, extra = {}) => ({ lang: language(id), rules, defaults, notation, ...extra });
const specsOf = (id, sources) => readSpecs(sources, language(id)).specs;
const java = (text, path = 'A.java') => ({ path, text });
const rectsIntersect = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const valid = (doc) => { const { valid: ok, issues } = validateDocument(doc, { schema, rules }); assert.ok(ok, JSON.stringify(issues.filter((i) => i.severity === 'error').slice(0, 3))); };
const el = (doc, name) => doc.model.elements.find((e) => e.name === name);
const rel = (doc, kind, from, to) => doc.model.relations.find((r) => r.kind === kind && r.source === el(doc, from)?.id && r.target === el(doc, to)?.id);

function imported(id, sources, into = createEmptyDocument({}), extra = {}) {
    const result = importCode(into, into.diagrams[0].id, specsOf(id, sources), options(id, extra));
    return { doc: into, result };
}

test('importing the fixtures gives a valid class model in every language', () => {
    const expected = {
        java: { types: 9, packages: ['com.example.shop'] },
        csharp: { types: 10, packages: ['Shop.Model'] },
        typescript: { types: 9, packages: ['Shop.Util'] },
        javascript: { types: 6, packages: [] },
    };
    for (const [id, want] of Object.entries(expected)) {
        const { doc, result } = imported(id, fixtureSources(id));
        valid(doc);
        const classifiers = doc.model.elements.filter((e) => e.kind !== 'package');
        assert.equal(classifiers.length, want.types, `${id}: ${classifiers.map((e) => e.name).join(', ')}`);
        assert.deepEqual(doc.model.elements.filter((e) => e.kind === 'package').map((e) => e.name), want.packages, id);
        assert.equal(result.created.length, want.types + want.packages.length);
        assert.equal(doc.diagrams[0].nodes.length, doc.model.elements.length, `${id}: everything imported is shown`);
        assert.ok(doc.diagrams[0].nodes.filter((v) => createIndex(doc).elements.get(v.ref).kind !== 'package').every((v) => v.w === undefined && v.h === undefined), `${id}: classes take the size of their content`);
        assert.equal(importCode(doc, doc.diagrams[0].id, specsOf(id, fixtureSources(id)), options(id)).changed, false, `${id}: importing the same code again changes nothing`);
    }
});

test('Java fixture: classes, members, relations and the package come out as the diagram should show them', () => {
    const { doc, result } = imported('java', fixtureSources('java'));
    assert.deepEqual(result.notes, []);
    const order = el(doc, 'Order');
    assert.deepEqual(order.attributes.map((a) => a.name), ['MAX_ITEMS', 'count', 'created', 'id', 'note', 'index', 'status', 'brace', 'block'],
        '`items` and `customer` are classes of the model: they became association ends, not attributes');
    assert.deepEqual(order.attributes[0], { name: 'MAX_ITEMS', visibility: '+', type: 'int', default: '100', isStatic: true, isReadOnly: true });
    assert.deepEqual(order.attributes.find((a) => a.name === 'status'), { name: 'status', visibility: '~', type: 'OrderStatus', default: 'OrderStatus.OPEN' }, 'an enumeration-typed field stays an attribute');
    assert.deepEqual(order.operations.map((o) => o.name), ['Order', 'add', 'total', 'max', 'compareTo']);
    assert.deepEqual(order.operations[1], { name: 'add', params: [{ name: 'item', type: 'OrderItem' }, { name: 'quantities', type: 'int', multiplicity: '*' }], visibility: '+' });
    assert.deepEqual(rel(doc, 'association', 'Order', 'OrderItem').targetEnd, { role: 'items', navigable: true, multiplicity: '*' });
    assert.deepEqual(rel(doc, 'association', 'Order', 'Customer').targetEnd, { role: 'customer', navigable: true, visibility: '#' }, 'the visibility of the field, when it is not the private default');
    assert.ok(rel(doc, 'generalization', 'Order', 'BaseEntity') && rel(doc, 'realization', 'Order', 'Payable'));
    assert.equal(rel(doc, 'realization', 'Order', 'Comparable'), undefined, 'a base type the files do not declare is not invented');
    assert.ok(rel(doc, 'realization', 'Money', 'Payable') === undefined && el(doc, 'Money').stereotypes.includes('record'));
    assert.deepEqual([el(doc, 'Order.Builder').isAbstract, el(doc, 'Order.Builder').templateParams], [true, ['B extends Builder<B>']], 'a nested type is named Outer.Inner');
    assert.deepEqual(el(doc, 'Order.Priority').literals, ['LOW', 'HIGH']);
    assert.deepEqual(el(doc, 'OrderStatus').literals, ['OPEN', 'PAID', 'SHIPPED'], 'not the two literals a new enumeration starts with');
    const pkg = el(doc, 'com.example.shop');
    assert.deepEqual(new Set(pkg.members), new Set(doc.model.elements.filter((e) => e.kind !== 'package').map((e) => e.id)), 'every type sits in its package');
    assert.equal(doc.diagrams[0].edges.length, doc.model.relations.length);
});

test('C#: a partial class is one class; the base list is split into superclass and interfaces', () => {
    const { doc } = imported('csharp', fixtureSources('csharp'));
    assert.equal(doc.model.elements.filter((e) => e.name === 'Order').length, 1);
    const order = el(doc, 'Order');
    assert.ok(order.operations.some((o) => o.name === 'Cancel') && order.attributes.some((a) => a.name === 'reason'), 'members of both parts');
    assert.ok(rel(doc, 'generalization', 'Order', 'BaseEntity') && rel(doc, 'realization', 'Order', 'IPayable'));
    assert.equal(el(doc, 'Money').kind, 'datatype');
    assert.deepEqual(el(doc, 'Extensions').stereotypes, ['utility']);
    assert.deepEqual(order.operations.find((o) => o.name === 'TryGet').params.map((p) => p.direction || 'in'), ['in', 'out', 'inout']);
    assert.deepEqual(order.attributes.find((a) => a.name === 'Total'), { name: 'Total', visibility: '+', type: 'Money', isReadOnly: true, isDerived: true });
    assert.deepEqual(rel(doc, 'association', 'Order', 'Customer').targetEnd, { role: 'Customer', navigable: true, multiplicity: '0..1', visibility: '+' });
});

test('associations: off → every field is an attribute; a struct or enum type never becomes an association', () => {
    const sources = [java('class A { private B b; private java.util.List<B> many; private E e; private static B shared; }\nclass B { }\nenum E { X }')];
    const on = imported('java', sources).doc;
    assert.deepEqual(el(on, 'A').attributes.map((a) => a.name), ['e', 'shared'], 'a static field is not a navigable end');
    assert.deepEqual(on.model.relations.map((r) => [r.kind, r.targetEnd.role, r.targetEnd.multiplicity]), [['association', 'b', undefined], ['association', 'many', '*']]);
    const off = imported('java', sources, createEmptyDocument({}), { associations: false }).doc;
    assert.deepEqual(el(off, 'A').attributes.map((a) => [a.name, a.type, a.multiplicity]), [['b', 'B', undefined], ['many', 'B', '*'], ['e', 'E', undefined], ['shared', 'B', undefined]]);
    assert.deepEqual(off.model.relations, []);
    const self = imported('java', [java('class Node { private Node next; private java.util.List<Node> children; }')]).doc;
    assert.deepEqual(self.model.relations.map((r) => [r.source === r.target, r.targetEnd.role]), [[true, 'next'], [true, 'children']], 'a class may be associated with itself');
    valid(self);
});

test('an existing class is updated in place: what the code cannot say stays', () => {
    const doc = sample('class-diagram');
    const before = cloneJson(doc);
    const order = el(doc, 'Order');
    order.documentation = 'Kept.';
    order.style = { fill: '--cl-primary-light' };
    order.attributes.find((a) => a.name === 'id').properties = ['id'];
    const source = java(`
        public class Order implements Discountable {
            private long id;                       // type changed
            private java.util.Date createdAt;
            public OrderStatus status = OPEN;
            private java.util.List<OrderItem> items;
            private Customer buyer;
            private String note;                   // new
            public void addItem(Product p, int qty, boolean gift) { }   // a parameter more
            public Money total() { return null; }
            protected boolean validate() { return true; }
            public void cancel() { }               // new
        }`, 'Order.java');
    const { result } = imported('java', [source], doc);
    valid(doc);
    assert.deepEqual([result.created, result.updated], [[], ['c_order']]);
    assert.deepEqual([order.id, order.documentation, order.style, order.stereotypes], ['c_order', 'Kept.', { fill: '--cl-primary-light' }, ['entity']]);
    assert.deepEqual(order.attributes.map((a) => a.name), ['id', 'createdAt', 'status', 'total', 'note'],
        '`count` is gone from the code, `note` is new; the derived `total` stays because total() computes it');
    assert.deepEqual(order.attributes[0], { visibility: '-', name: 'id', type: 'long', properties: ['id'] }, 'the type follows the code, {id} is the model\'s own');
    assert.deepEqual(order.attributes[1], before.model.elements[0].attributes[1], 'java.util.Date is still Date: untouched');
    assert.deepEqual(order.operations.map((o) => `${o.name}/${o.params.length}`), ['addItem/3', 'total/0', 'validate/0', 'cancel/0'], 'model order first, new ones after');
    assert.equal(order.operations[1].isQuery, true, '{query} belongs to the model and stays');
    assert.deepEqual(order.operations[0].params[1], { name: 'qty', type: 'int', default: '1' }, 'the default argument Java cannot write survives');
    assert.deepEqual(order.operations[0].returnType, 'void', 'an explicit void in the model is not rewritten');
    const view = doc.diagrams[0].nodes.find((v) => v.ref === 'c_order');
    assert.deepEqual(view, before.diagrams[0].nodes.find((v) => v.ref === 'c_order'), 'position and size are the user\'s');
    // associations: items / buyer are still fields, `payment` is not
    const items = doc.model.relations.find((r) => r.id === 'r_order_item');
    assert.deepEqual(items.targetEnd, { role: 'items', multiplicity: '1..*', navigable: true, aggregation: 'none' }, 'List<OrderItem> does not contradict 1..*');
    assert.equal(items.sourceEnd.aggregation, 'composite', 'the diamond belongs to the model and stays');
    assert.equal(doc.model.relations.some((r) => r.id === 'r_order_payment'), false, 'the association whose field disappeared is removed');
    assert.equal(doc.diagrams[0].edges.some((v) => v.ref === 'r_order_payment'), false);
    assert.equal(el(doc, 'Product').attributes.length, 3, 'a type the files do not mention is left alone');
});

test('a bidirectional association loses only the end whose field is gone', () => {
    const doc = sample('class-diagram');
    const link = doc.model.relations.find((r) => r.id === 'r_customer_order');
    assert.deepEqual([link.sourceEnd.role, link.targetEnd.role], ['buyer', 'orders']);
    imported('java', [java('public class Customer { private String name; private String email; public Order placeOrder() { return null; } }', 'Customer.java')], doc);
    valid(doc);
    const after = doc.model.relations.find((r) => r.id === 'r_customer_order');
    assert.ok(after, 'Order still has `buyer`');
    assert.deepEqual([after.sourceEnd.role, after.targetEnd.role, after.targetEnd.multiplicity], ['buyer', undefined, undefined], 'Customer no longer has `orders`');
});

test('matching: by package and name; by name alone when that is unambiguous; otherwise a new class', () => {
    const doc = createEmptyDocument({});
    imported('java', [java('package a; public class Item { int x; }', 'a/Item.java')], doc);
    const first = el(doc, 'Item').id;
    imported('java', [java('package b; public class Item { int y; }', 'b/Item.java')], doc);
    assert.equal(doc.model.elements.filter((e) => e.name === 'Item').length, 1, 'the one Item moved to package b');
    assert.equal(el(doc, 'Item').id, first);
    assert.equal(containerOf(doc, first), el(doc, 'b').id);
    assert.deepEqual(el(doc, 'Item').attributes.map((a) => a.name), ['y']);
    imported('java', [java('package a; public class Item { int x; }', 'a/Item.java'), java('package b; public class Item { int y; }', 'b/Item.java')], doc);
    assert.equal(doc.model.elements.filter((e) => e.name === 'Item').length, 2, 'two Items in the code: the model gets the second');
    valid(doc);
    const kinds = imported('java', [java('public interface Order { }', 'Order.java')], sample('class-diagram'));
    assert.deepEqual(kinds.result.notes, [{ code: 'kind', name: 'Order', model: 'class', source: 'interface' }], 'a kind is not changed behind the user\'s back');
    assert.equal(el(kinds.doc, 'Order').kind, 'class');
});

test('generalization and realization follow the code', () => {
    const doc = createEmptyDocument({});
    imported('java', [java('interface Shape { } abstract class Base { } class Circle extends Base implements Shape { } interface Solid extends Shape { }')], doc);
    assert.ok(rel(doc, 'generalization', 'Circle', 'Base') && rel(doc, 'realization', 'Circle', 'Shape') && rel(doc, 'generalization', 'Solid', 'Shape'));
    assert.equal(el(doc, 'Base').isAbstract, true);
    imported('java', [java('class Circle implements Solid { }')], doc);
    valid(doc);
    assert.equal(rel(doc, 'generalization', 'Circle', 'Base'), undefined);
    assert.equal(rel(doc, 'realization', 'Circle', 'Shape'), undefined);
    assert.ok(rel(doc, 'realization', 'Circle', 'Solid'));
    assert.ok(rel(doc, 'generalization', 'Solid', 'Shape'), 'Solid was not in the second import: untouched');
});

test('the target diagram: the current class diagram, or a new one when the current diagram is something else', () => {
    const doc = sample('sequence-diagram');
    const result = importCode(doc, doc.diagrams[0].id, specsOf('java', [java('class A { }')]), options('java'));
    valid(doc);
    assert.equal(result.createdDiagram, true);
    assert.deepEqual(doc.diagrams.map((d) => d.type), ['sequence', 'class']);
    assert.deepEqual(getDiagram(doc, result.diagramId).nodes.map((v) => v.ref), result.created);
    const none = importCode(doc, null, [], options('java'));
    assert.deepEqual([none.changed, doc.diagrams.length], [false, 2], 'nothing to import: nothing created');
    // a class that exists in the model but is not shown in the target diagram is put on it
    const two = sample('class-diagram');
    two.diagrams.push({ id: 'd_two', type: 'class', name: 'Two', editable: true, nodes: [], edges: [] });
    const shown = importCode(two, 'd_two', specsOf('java', [java('public class Product { private String sku; private String name; private Money price; }')]), options('java'));
    assert.deepEqual([shown.created, shown.shown, two.diagrams[1].nodes.map((v) => v.ref)], [[], ['c_product'], ['c_product']]);
});

test('arrangeImported: an empty diagram is laid out; a drawn one keeps its arrangement and gets the new nodes below', () => {
    const lay = (doc, id) => layoutDiagram(doc, id, { notation, rules, measurer, showFrame: false }).nodes;
    // empty
    const fresh = imported('java', fixtureSources('java'));
    assert.equal(arrangeImported(fresh.doc, fresh.result, { notation, rules, measurer }), true);
    const index = createIndex(fresh.doc);
    const boxes = lay(fresh.doc, 'd_1').filter((n) => index.elements.get(n.id).kind !== 'package');
    for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) assert.equal(rectsIntersect(boxes[i].rect, boxes[j].rect), false, `${boxes[i].id} and ${boxes[j].id} overlap`);
    }
    const pkg = lay(fresh.doc, 'd_1').find((n) => index.elements.get(n.id).kind === 'package').rect;
    for (const box of boxes) assert.ok(box.rect.x >= pkg.x && box.rect.y >= pkg.y && box.rect.x + box.rect.w <= pkg.x + pkg.w && box.rect.y + box.rect.h <= pkg.y + pkg.h, `${box.id} lies inside its package`);
    valid(fresh.doc);

    // drawn: the sample keeps every position; the two new classes go below everything
    const doc = sample('class-diagram');
    const was = cloneJson(doc.diagrams[0].nodes);
    const result = importCode(doc, 'd_domain', specsOf('java', [java('class Refund extends Payment { private Order order; }\nclass Audit { }')]), options('java'));
    assert.equal(arrangeImported(doc, result, { notation, rules, measurer }), true);
    valid(doc);
    assert.deepEqual(doc.diagrams[0].nodes.slice(0, was.length), was, 'the existing arrangement is untouched');
    const all = lay(doc, 'd_domain');
    const bottom = Math.max(...all.filter((n) => !result.created.includes(n.id)).map((n) => n.rect.y + n.rect.h));
    const added = all.filter((n) => result.created.includes(n.id));
    assert.equal(added.length, 2);
    for (const n of added) assert.ok(n.rect.y >= bottom && n.rect.x % 10 === 0 && n.rect.y % 10 === 0, `${n.id} below the existing content, on the grid`);
    assert.equal(rectsIntersect(added[0].rect, added[1].rect), false);
});

test('arrangeImported: a new class goes inside its package when that is already drawn, and the package grows; a class that outgrew its box grows', () => {
    const doc = createEmptyDocument({});
    const first = importCode(doc, 'd_1', specsOf('java', [java('package shop; public class A { }', 'shop/A.java')]), options('java'));
    arrangeImported(doc, first, { notation, rules, measurer });
    const pkgView = () => doc.diagrams[0].nodes.find((v) => v.ref === doc.model.elements.find((e) => e.kind === 'package').id);
    const before = { ...pkgView() };
    const aView = { ...doc.diagrams[0].nodes.find((v) => v.ref === first.created[0]) };
    const second = importCode(doc, 'd_1', specsOf('java', [java('package shop; public class B { private A a; public void longOperationName(String first, String second, String third) { } }', 'shop/B.java')]), options('java'));
    assert.equal(arrangeImported(doc, second, { notation, rules, measurer }), true);
    valid(doc);
    const nodes = layoutDiagram(doc, 'd_1', { notation, rules, measurer, showFrame: false }).nodes;
    const rectOf = (id) => nodes.find((n) => n.id === id).rect;
    const pkg = rectOf(pkgView().ref);
    const b = rectOf(second.created[0]);
    assert.deepEqual(doc.diagrams[0].nodes.find((v) => v.ref === first.created[0]), aView, 'A stays where it was');
    assert.ok(b.y >= rectOf(first.created[0]).y + rectOf(first.created[0]).h, 'B is placed under A');
    assert.ok(b.x >= pkg.x && b.x + b.w <= pkg.x + pkg.w && b.y + b.h <= pkg.y + pkg.h, 'inside the package');
    assert.ok(pkg.h > before.h && pkg.x === before.x && pkg.y === before.y, 'the package grew downwards');

    // a class with a stored size that its new content does not fit
    const sized = sample('class-diagram');
    const view = sized.diagrams[0].nodes.find((v) => v.ref === 'c_product');
    const was = { ...view };
    const many = Array.from({ length: 12 }, (_, i) => `private String field${i};`).join(' ');
    const result = importCode(sized, 'd_domain', specsOf('java', [java(`public class Product { ${many} }`)]), options('java'));
    arrangeImported(sized, result, { notation, rules, measurer });
    assert.ok(view.h > was.h && view.h % 10 === 0, `taller than ${was.h}: ${view.h}`);
    assert.deepEqual([view.x, view.y, view.w], [was.x, was.y, was.w], 'only as much as needed');
});

test('importCode never leaves a document that fails validation, whatever the fixtures of the four languages hold', () => {
    for (const id of ['java', 'csharp', 'typescript', 'javascript']) {
        for (const base of ['class-diagram', 'class-advanced', 'package-diagram', 'component-diagram']) {
            const doc = sample(base);
            const result = importCode(doc, doc.diagrams[0].id, specsOf(id, fixtureSources(id)), options(id));
            arrangeImported(doc, result, { notation, rules, measurer });
            valid(doc);
            assert.equal(specsFromModel(doc).filter((s) => s.name === 'Order' && !s.outer).length, 1, `${id} into ${base}: one Order`);
        }
    }
});
