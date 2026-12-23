// uml/code/sync.js and diff.js: bringing existing source in line with the model without touching what it does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planSync, applyEdits } from '../../src/frontend/uml/code/sync.js';
import { diffLines, unifiedDiff, diffStat } from '../../src/frontend/uml/code/diff.js';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { sample } from './helpers.mjs';
import { LANGUAGES, language, fixtureSources, codeModel } from './code-helpers.mjs';

/** A document holding the given classifiers and relations (no layout needed: sync reads only the model). */
function model(elements, relations = []) {
    const doc = createEmptyDocument({});
    doc.model.elements = elements;
    doc.model.relations = relations;
    doc.diagrams[0].nodes = elements.map((e) => ({ ref: e.id, x: 0, y: 0 }));
    return doc;
}
const cls = (id, name, extra = {}) => ({ id, kind: 'class', name, ...extra });
const sync = (doc, files, id, extra = {}) => planSync(doc, files, { lang: language(id), ...extra });
const after = (plan, path) => plan.files.find((f) => f.path === path)?.after;
const status = (plan) => Object.fromEntries(plan.files.map((f) => [f.path, f.status]));

const ORDER_JAVA = `package shop;

import java.util.Date;

/** An order. */
@Entity
public class Order extends Base implements java.io.Serializable {
    // identity
    private final long id;
    private Date createdAt; // when

    /** Adds one item. */
    @Transactional
    public synchronized void add(Item item) throws ShopException {
        if (item == null) { throw new ShopException("no item }"); }
        items.add(item);
    }

    private int count() { return items.size(); }
}
`;

test('Java: only the declarations that differ are rewritten; bodies, comments, annotations and unknown modifiers stay', () => {
    const doc = model([
        cls('c_order', 'Order', {
            attributes: [
                { visibility: '-', name: 'id', type: 'long', isReadOnly: true },
                { visibility: '#', name: 'createdAt', type: 'Date' },
                { visibility: '-', name: 'tags', type: 'String', multiplicity: '*' },
            ],
            operations: [
                { visibility: '+', name: 'add', params: [{ name: 'item', type: 'Item' }, { name: 'qty', type: 'int' }], returnType: 'boolean' },
                { visibility: '#', name: 'count', params: [], returnType: 'int', isStatic: true },
                { visibility: '+', name: 'cancel', params: [{ name: 'reason', type: 'String' }] },
            ],
        }),
        cls('c_base', 'Base'),
        cls('c_audited', 'Audited'),
        { id: 'p_shop', kind: 'package', name: 'shop', members: ['c_order', 'c_base', 'c_audited'] },
    ], [
        { id: 'g_1', kind: 'generalization', source: 'c_order', target: 'c_audited' },
    ]);
    const plan = sync(doc, [{ path: 'src/shop/Order.java', text: ORDER_JAVA }, { path: 'src/shop/Base.java', text: 'package shop;\n\npublic class Base {\n}\n' }], 'java');
    assert.equal(after(plan, 'src/shop/Order.java'), `package shop;

import java.util.Date;
import java.util.List;

/** An order. */
@Entity
public class Order extends Audited implements java.io.Serializable {
    // identity
    private final long id;
    protected Date createdAt; // when
    private List<String> tags;

    /** Adds one item. */
    @Transactional
    public synchronized boolean add(Item item, int qty) throws ShopException {
        if (item == null) { throw new ShopException("no item }"); }
        items.add(item);
    }

    protected static int count() { return items.size(); }

    public void cancel(String reason) {
        throw new UnsupportedOperationException("Not implemented");
    }
}
`);
    assert.deepEqual(status(plan), { 'src/shop/Order.java': 'changed', 'src/shop/Base.java': 'same', 'src/shop/Audited.java': 'new' },
        'a class the code lacks becomes a file next to the others of its package');
    assert.equal(after(plan, 'src/shop/Audited.java'), 'package shop;\n\npublic class Audited {\n}\n');
    assert.deepEqual(plan.stats, { added: 2, updated: 4, removed: 0, created: 1 });
    assert.deepEqual(plan.notes, []);
    // applying the plan and planning again finds nothing left to do
    const again = sync(doc, plan.files.map((f) => ({ path: f.path, text: f.after })), 'java');
    assert.deepEqual(Object.values(status(again)), ['same', 'same', 'same']);
    assert.deepEqual(again.stats, { added: 0, updated: 0, removed: 0, created: 0 });
});

test('what the model does not mention is left alone — unless a mirror is asked for', () => {
    const doc = model([cls('c_order', 'Order', { attributes: [{ visibility: '-', name: 'id', type: 'long', isReadOnly: true }] })]);
    const files = [{ path: 'Order.java', text: ORDER_JAVA }];
    const keep = sync(doc, files, 'java');
    assert.equal(after(keep, 'Order.java').includes('private Date createdAt; // when'), true);
    assert.equal(after(keep, 'Order.java').includes('public class Order extends Base implements java.io.Serializable'), true, 'Base is not a class of this model, so it is not the model\'s to remove');
    assert.equal(keep.files[0].status, 'same');

    const mirror = sync(doc, files, 'java', { removeMissing: true });
    assert.equal(after(mirror, 'Order.java'), `package shop;

import java.util.Date;

/** An order. */
@Entity
public class Order extends Base implements java.io.Serializable {
    // identity
    private final long id;
}
`, 'the members go with their comments and annotations, and no blank lines pile up');
    assert.deepEqual(mirror.stats, { added: 0, updated: 0, removed: 3, created: 0 });

    const withConstructor = 'public class A {\n    public A(int x) { }\n\n    public int getTotal() { return 1; }\n\n    void gone() { }\n}\n';
    const a = model([cls('c_a', 'A', { attributes: [{ name: 'total', type: 'int', isDerived: true }] })]);
    assert.equal(after(sync(a, [{ path: 'A.java', text: withConstructor }], 'java', { removeMissing: true }), 'A.java'),
        'public class A {\n    public A(int x) { }\n\n    public int getTotal() { return 1; }\n}\n',
        'a constructor is never deleted, nor the accessor that stands for a derived attribute');
});

test('a derived attribute that an operation of the same name computes is that one operation, in updated code as in new code', () => {
    const doc = model([cls('c_a', 'A', { attributes: [{ name: 'total', type: 'int', isDerived: true }], operations: [{ visibility: '+', name: 'total', params: [], returnType: 'int' }] })]);
    const body = 'public class A {\n    public int total() {\n        throw new UnsupportedOperationException("Not implemented");\n    }\n}\n';
    assert.equal(after(sync(doc, [{ path: 'A.java', text: 'public class A {\n}\n' }], 'java'), 'A.java'), body, 'no getTotal() next to total()');
    assert.equal(after(sync(doc, [], 'java'), 'A.java'), body, 'the same text a new file gets');
    const alone = model([cls('c_a', 'A', { attributes: [{ name: 'total', type: 'int', isDerived: true }] })]);
    assert.match(after(sync(alone, [{ path: 'A.java', text: 'public class A {\n}\n' }], 'java'), 'A.java'), /public int getTotal\(\) \{/, 'without such an operation the attribute is its accessor');
});

test('abstract: added and removed on the class; a method that has a body is not made abstract behind the author\'s back', () => {
    const source = 'public class Shape {\n    public double area() {\n        return 0;\n    }\n\n    public abstract void draw();\n}\n';
    const doc = model([cls('c_shape', 'Shape', { operations: [
        { visibility: '+', name: 'area', params: [], returnType: 'double', isAbstract: true },
        { visibility: '+', name: 'draw', params: [] },
    ] })]);
    const plan = sync(doc, [{ path: 'Shape.java', text: source }], 'java');
    assert.equal(after(plan, 'Shape.java'), 'public abstract class Shape {\n    public double area() {\n        return 0;\n    }\n\n    public void draw() {\n        throw new UnsupportedOperationException("Not implemented");\n    }\n}\n',
        'the class is abstract because the model has an abstract operation; draw() gets a body');
    assert.deepEqual(plan.notes, [{ code: 'has-body', name: 'Shape.area', file: 'Shape.java' }]);
    const concrete = model([cls('c_shape', 'Shape', { operations: [{ visibility: '+', name: 'area', params: [], returnType: 'double' }, { visibility: '+', name: 'draw', params: [], isAbstract: true }] })]);
    const back = sync(concrete, [{ path: 'Shape.java', text: source.replace('public class', 'public abstract class') }], 'java');
    assert.equal(back.files[0].status, 'same', 'a class with an abstract method stays abstract');
});

test('C#: properties keep their accessors, namespaces their braces, and stubs bring `using System`', () => {
    const source = 'namespace Shop\n{\n    public partial class Order\n    {\n        public string Note { get; private set; } = "";\n        private int count;\n\n        public void Add(Item item) => items.Add(item);\n    }\n}\n';
    const doc = model([
        cls('c_order', 'Order', {
            attributes: [{ visibility: '~', name: 'Note', type: 'String', multiplicity: '0..1' }, { visibility: '-', name: 'count', type: 'long', isStatic: true }],
            operations: [{ visibility: '+', name: 'Add', params: [{ name: 'item', type: 'Item' }, { direction: 'out', name: 'ok', type: 'Boolean' }] }, { visibility: '+', name: 'Total', params: [], returnType: 'Money' }],
        }),
        { id: 'p', kind: 'package', name: 'Shop', members: ['c_order'] },
    ]);
    const plan = sync(doc, [{ path: 'Order.cs', text: source }], 'csharp');
    assert.equal(after(plan, 'Order.cs'), `using System;

namespace Shop
{
    public partial class Order
    {
        internal string? Note { get; private set; } = "";
        private static long count;

        public void Add(Item item, out bool ok) => items.Add(item);

        public Money Total()
        {
            throw new NotImplementedException();
        }
    }
}
`);
    assert.deepEqual(Object.values(status(sync(doc, plan.files.map((f) => ({ path: f.path, text: f.after })), 'csharp'))), ['same']);
});

test('C#: a partial class is compared as a whole; what is new goes into its first part', () => {
    const doc = model([
        cls('c_order', 'Order', { attributes: [{ visibility: '-', name: 'reason', type: 'String', multiplicity: '0..1' }], operations: [
            { visibility: '+', name: 'Cancel', params: [{ name: 'why', type: 'String' }] },
            { visibility: '+', name: 'Reopen', params: [] },
        ] }),
        { id: 'p', kind: 'package', name: 'Shop.Model', members: ['c_order'] },
    ]);
    const files = fixtureSources('csharp').map((f) => ({ path: f.path, text: f.text }));
    const plan = sync(doc, files, 'csharp');
    assert.equal(after(plan, 'Model/OrderParts.cs').includes('public void Cancel(string why)'), true, 'the part that declares a member is the one updated');
    assert.equal(after(plan, 'Model/OrderParts.cs').includes('Reopen'), false);
    assert.equal(after(plan, 'Model/Order.cs').match(/public void Reopen\(\)/g).length, 1, 'added once, to the first part');
    assert.equal(after(plan, 'Model/Order.cs').includes('reason'), false, '`reason` is declared in the other part: not added again');
});

test('TypeScript: annotations are replaced or inserted in place; imports follow the files', () => {
    const source = "import { Base } from '../base';\n\nexport class Order extends Base {\n  private id = 0\n  note: string\n\n  add(item) {\n    this.items.push(item)\n  }\n\n  abstract check(): void\n}\n";
    const doc = model([
        cls('c_order', 'Order', {
            attributes: [{ visibility: '-', name: 'id', type: 'Integer', isReadOnly: true }, { visibility: '+', name: 'note', type: 'String', multiplicity: '0..1' }, { visibility: '-', name: 'customer', type: 'Customer' }],
            operations: [{ visibility: '+', name: 'add', params: [{ name: 'item', type: 'Item' }], returnType: 'Boolean' }, { visibility: '#', name: 'check', params: [], isAbstract: true }],
        }),
        cls('c_customer', 'Customer'), cls('c_base', 'Base'), { id: 'i_pay', kind: 'interface', name: 'Payable' },
    ], [
        { id: 'g', kind: 'generalization', source: 'c_order', target: 'c_base' },
        { id: 'r', kind: 'realization', source: 'c_order', target: 'i_pay' },
    ]);
    const files = [{ path: 'src/model/order.ts', text: source }, { path: 'src/base.ts', text: 'export class Base {}\n' }, { path: 'src/model/customer.ts', text: 'export class Customer {}\n' }];
    const plan = sync(doc, files, 'typescript');
    assert.equal(after(plan, 'src/model/order.ts'), `import { Base } from '../base';
import { Customer } from './customer';
import { Payable } from './Payable';

export abstract class Order extends Base implements Payable {
  private readonly id = 0
  note: string | null
  private customer: Customer;

  add(item: Item): boolean {
    this.items.push(item)
  }

  protected abstract check(): void
}
`);
    assert.equal(after(plan, 'src/model/Payable.ts'), 'export interface Payable {\n}\n', 'a new file goes where the other files without a package are');
    assert.deepEqual(Object.values(status(sync(doc, plan.files.map((f) => ({ path: f.path, text: f.after })), 'typescript'))), ['same', 'same', 'same', 'same']);
});

test('JavaScript: nothing that lives in JSDoc is rewritten; members and the superclass are', () => {
    const source = "export class Order {\n  /** @type {string} */\n  note = '';\n\n  /** @param {Item} item */\n  add(item) { this.items.push(item); }\n}\n\nexport const Status = Object.freeze({\n  OPEN: 'OPEN',\n});\n";
    const doc = model([
        cls('c_order', 'Order', {
            isAbstract: true,
            attributes: [{ visibility: '-', name: 'note', type: 'Integer' }, { visibility: '#', name: 'tags', type: 'String', multiplicity: '*' }],
            operations: [{ visibility: '-', name: 'add', params: [{ name: 'item', type: 'Other' }, { name: 'qty', type: 'Integer', default: '1' }], returnType: 'Boolean', isStatic: true }],
        }),
        cls('c_base', 'Base'),
        { id: 'e', kind: 'enumeration', name: 'Status', literals: ['OPEN', 'PAID'] },
    ], [{ id: 'g', kind: 'generalization', source: 'c_order', target: 'c_base' }]);
    const plan = sync(doc, [{ path: 'order.js', text: source }], 'javascript');
    assert.equal(after(plan, 'order.js'), `import { Base } from './Base.js';

export class Order extends Base {
  /** @type {string} */
  note = '';

  /**
   * @type {string[]}
   * @protected
   */
  tags;

  /** @param {Item} item */
  static add(item, qty = 1) { this.items.push(item); }
}

export const Status = Object.freeze({
  OPEN: 'OPEN',
  PAID: 'PAID',
});
`, 'types and visibility are JSDoc\'s business there: only static, the parameter names and the superclass changed');
    assert.equal(after(plan, 'Base.js'), 'export class Base {\n}\n');
});

test('enumeration literals are appended after the last one, whatever follows it', () => {
    const doc = model([{ id: 'e', kind: 'enumeration', name: 'Status', literals: ['OPEN', 'PAID', 'SHIPPED'] }]);
    const cases = [
        ['java', 'Status.java', 'public enum Status { OPEN }\n', 'public enum Status { OPEN, PAID, SHIPPED }\n'],
        ['java', 'Status.java', 'public enum Status {\n    OPEN,\n    PAID;\n\n    boolean done() { return false; }\n}\n', 'public enum Status {\n    OPEN,\n    PAID,\n    SHIPPED;\n\n    boolean done() { return false; }\n}\n'],
        ['csharp', 'Status.cs', 'public enum Status\n{\n    OPEN = 1,\n}\n', 'public enum Status\n{\n    OPEN = 1,\n    PAID,\n    SHIPPED,\n}\n'],
        ['typescript', 'status.ts', 'export enum Status {\n}\n', 'export enum Status {\n  OPEN,\n  PAID,\n  SHIPPED\n}\n'],
    ];
    for (const [id, path, before, expected] of cases) assert.equal(after(sync(doc, [{ path, text: before }], id), path), expected, `${id}: ${JSON.stringify(before)}`);
});

test('layout of the result: CRLF files stay CRLF; an empty or one-line body is opened up; indentation follows the file', () => {
    const doc = model([cls('c_a', 'A', { attributes: [{ visibility: '-', name: 'x', type: 'int' }], operations: [{ visibility: '+', name: 'run', params: [] }] })]);
    const crlf = after(sync(doc, [{ path: 'A.java', text: 'public class A {\r\n}\r\n' }], 'java'), 'A.java');
    assert.equal(crlf, 'public class A {\r\n    private int x;\r\n\r\n    public void run() {\r\n        throw new UnsupportedOperationException("Not implemented");\r\n    }\r\n}\r\n');
    assert.equal(after(sync(doc, [{ path: 'A.java', text: 'public class A {}\n' }], 'java'), 'A.java'),
        'public class A {\n    private int x;\n\n    public void run() {\n        throw new UnsupportedOperationException("Not implemented");\n    }\n}\n');
    const tabs = after(sync(doc, [{ path: 'A.java', text: 'public class A {\n\tprivate int y;\n}\n' }], 'java'), 'A.java');
    assert.equal(tabs, 'public class A {\n\tprivate int y;\n\tprivate int x;\n\n\tpublic void run() {\n\t    throw new UnsupportedOperationException("Not implemented");\n\t}\n}\n', 'new members take the indentation of the existing ones');
    const methodsOnly = after(sync(doc, [{ path: 'A.java', text: 'public class A {\n    void other() { }\n}\n' }], 'java'), 'A.java');
    assert.equal(methodsOnly, 'public class A {\n    private int x;\n\n    void other() { }\n\n    public void run() {\n        throw new UnsupportedOperationException("Not implemented");\n    }\n}\n', 'fields before the first method');
});

test('nested types: inside the outer type in Java and C#, after it in TypeScript and JavaScript', () => {
    const doc = model([cls('c_o', 'Outer'), cls('c_i', 'Outer.Inner', { attributes: [{ visibility: '+', name: 'n', type: 'int' }] }), { id: 'e', kind: 'enumeration', name: 'Outer.Mode', literals: ['A'] }]);
    assert.equal(after(sync(doc, [{ path: 'Outer.java', text: 'public class Outer {\n}\n' }], 'java'), 'Outer.java'),
        'public class Outer {\n    public static class Inner {\n        public int n;\n    }\n\n    public enum Mode {\n        A\n    }\n}\n');
    assert.equal(after(sync(doc, [{ path: 'outer.ts', text: 'export class Outer {\n}\n' }], 'typescript'), 'outer.ts'),
        'export class Outer {\n}\n\nexport namespace Outer {\n  export class Inner {\n    n: number;\n  }\n}\n\nexport namespace Outer {\n  export enum Mode {\n    A,\n  }\n}\n');
    assert.equal(after(sync(doc, [{ path: 'outer.js', text: 'export class Outer {\n}\n' }], 'javascript'), 'outer.js'),
        "export class Outer {\n}\n\nOuter.Inner = class Inner {\n  /** @type {number} */\n  n;\n};\n\nOuter.Mode = Object.freeze({\n  A: 'A',\n});\n");
    for (const [id, path] of [['java', 'Outer.java'], ['typescript', 'outer.ts'], ['javascript', 'outer.js'], ['csharp', 'Outer.cs']]) {
        const first = sync(doc, [{ path, text: id === 'csharp' ? 'public class Outer\n{\n}\n' : 'export class Outer {\n}\n'.replace('export', id === 'java' ? 'public' : 'export') }], id);
        const second = sync(doc, first.files.map((f) => ({ path: f.path, text: f.after })), id);
        assert.deepEqual(second.files.map((f) => f.status), ['same'], `${id}: what was written is read back as the same nesting`);
    }
});

test('scope: only the classifiers of one diagram are written back', () => {
    const doc = sample('class-diagram');
    doc.diagrams.push({ id: 'd_small', type: 'class', name: 'Small', nodes: [{ ref: 'c_product', x: 0, y: 0 }], edges: [] });
    const all = sync(doc, [], 'java');
    const one = sync(doc, [], 'java', { scope: 'diagram', diagramId: 'd_small' });
    assert.equal(all.files.length, 8);
    assert.deepEqual(one.files.map((f) => [f.path, f.status]), [['Product.java', 'new']]);
});

test('the fixtures of every language: a model imported from them has nothing to write back', async () => {
    const { importCode } = await import('../../src/frontend/uml/code/to-uml.js');
    const { readSpecs } = await import('./code-helpers.mjs');
    const { rules, defaults, notation } = await import('./helpers.mjs');
    for (const id of LANGUAGES) {
        const lang = language(id);
        const sources = fixtureSources(id);
        const doc = createEmptyDocument({});
        importCode(doc, 'd_1', readSpecs(sources, lang).specs, { lang, rules, defaults, notation });
        const plan = planSync(doc, sources, { lang });
        const changed = plan.files.filter((f) => f.status !== 'same');
        assert.deepEqual(changed.map((f) => `${f.status} ${f.path}\n${unifiedDiff(f.before, f.after, 0)}`), [], `${id}: code → model → code is the identity`);
        assert.deepEqual(plan.stats, { added: 0, updated: 0, removed: 0, created: 0 });
    }
    // …and the model fixture written from nothing parses back to itself (emit tests) — here: new files only
    const fresh = planSync(codeModel(), [], { lang: language('java') });
    assert.ok(fresh.files.length === 7 && fresh.files.every((f) => f.status === 'new' && f.before === ''));
});

test('applyEdits: edits are applied by position; one that overlaps an earlier one is dropped and reported', () => {
    const notes = [];
    assert.equal(applyEdits('abcdef', [{ s: 4, e: 5, text: 'E' }, { s: 0, e: 1, text: 'A' }, { s: 2, e: 2, text: '-' }], notes), 'Ab-cdEf');
    assert.deepEqual(notes, []);
    assert.equal(applyEdits('abcdef', [{ s: 1, e: 4, text: 'X' }, { s: 2, e: 3, text: 'Y' }], notes), 'aXef');
    assert.deepEqual(notes, [{ code: 'overlap', at: 2 }]);
    assert.equal(applyEdits('ab', [{ s: 1, e: 1, text: '1' }, { s: 1, e: 1, text: '2' }]), 'a12b', 'insertions at one place keep their order');
});

test('diff: changed lines with context, and a count for the file list', () => {
    const a = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n';
    const b = 'one\ntwo\nTHREE\nfour\nfive\nsix\nseven\neight\n';
    assert.deepEqual(diffLines(a, b).filter((l) => l.op !== ' '), [{ op: '-', text: 'three' }, { op: '+', text: 'THREE' }, { op: '+', text: 'eight' }]);
    assert.deepEqual(diffStat(a, b), { added: 2, removed: 1 });
    assert.equal(unifiedDiff(a, b, 1), '@@ -2 +2 @@\n  two\n- three\n+ THREE\n  four\n@@ -7 +7 @@\n  seven\n+ eight');
    assert.equal(unifiedDiff(a, a), '');
    assert.deepEqual(diffStat('', 'x\ny\n'), { added: 2, removed: 0 });
    assert.deepEqual(diffLines('a\r\nb\r\n', 'a\nb\n').map((l) => l.op).join(''), '  ', 'line endings are not differences');
    const big = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
    const other = Array.from({ length: 3000 }, (_, i) => `row ${i}`).join('\n');
    assert.deepEqual(diffStat(big, other), { added: 3000, removed: 3000 }, 'a region too large to align is replaced as a whole');
});
