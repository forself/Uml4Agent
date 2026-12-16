// uml/code tokenizer and declaration parsers: what is code and what is not, and what each language's source declares.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, Cursor } from '../../src/frontend/uml/code/tokenizer.js';
import { parseSource } from '../../src/frontend/uml/code/parse.js';
import { parseJsDoc, normalizeDocType, jsDocBlock } from '../../src/frontend/uml/code/jsdoc.js';
import { simpleLiteral } from '../../src/frontend/uml/code/spec.js';
import { language, fixtureSources, readSpecs, describeSpecs, goldenText } from './code-helpers.mjs';

const values = (source, dialect) => tokenize(source, dialect).map((t) => t.v);
const kinds = (source, dialect) => tokenize(source, dialect).map((t) => `${t.k}:${t.v}`);

/* ───────────────────────── tokenizer ───────────────────────── */

test('tokenizer: comments and literals are never code, whatever they contain', () => {
    assert.deepEqual(values('a /* { */ b // }\nc', 'java'), ['a', 'b', 'c']);
    assert.deepEqual(kinds('s = "a \\" { b"; c = \'{\';', 'java'), ['id:s', 'op:=', 'str:"a \\" { b"', 'op:;', 'id:c', 'op:=', "str:'{'", 'op:;']);
    assert.deepEqual(values('x = """\n  { "quoted" }\n  """; y', 'java'), ['x', '=', '"""\n  { "quoted" }\n  """', ';', 'y'], 'text block');
    // C#: verbatim, interpolated (with a string inside the hole), raw
    assert.deepEqual(values('a = @"C:\\dir\\{x}""q"""; b', 'csharp'), ['a', '=', '@"C:\\dir\\{x}""q"""', ';', 'b']);
    assert.deepEqual(values('a = $"x {d["k"]} {{ y }}"; b', 'csharp'), ['a', '=', '$"x {d["k"]} {{ y }}"', ';', 'b']);
    assert.deepEqual(values('a = $@"{(f ? "}" : "{")}"; b', 'csharp'), ['a', '=', '$@"{(f ? "}" : "{")}"', ';', 'b']);
    assert.deepEqual(values('a = """ { " } """; b', 'csharp'), ['a', '=', '""" { " } """', ';', 'b']);
    assert.deepEqual(values('#if DEBUG\nint a;\n#endif\n#region x }\nint b;', 'csharp'), ['int', 'a', ';', 'int', 'b', ';'], 'preprocessor lines');
    assert.deepEqual(kinds('@class x', 'csharp'), ['id:@class', 'id:x'], 'verbatim identifier');
    // JavaScript / TypeScript: template literals nest, regular expressions are told from division
    assert.deepEqual(values('a = `x ${ f(`y ${z} }`) } {`; b', 'javascript'), ['a', '=', '`x ${ f(`y ${z} }`) } {`', ';', 'b']);
    assert.deepEqual(values('a = /[/{]+\\//g; b = c / d / e; f = (g) / 2', 'javascript'), ['a', '=', '/[/{]+\\//g', ';', 'b', '=', 'c', '/', 'd', '/', 'e', ';', 'f', '=', '(', 'g', ')', '/', '2']);
    assert.deepEqual(values('return /}/.test(x)', 'typescript'), ['return', '/}/', '.', 'test', '(', 'x', ')']);
    assert.deepEqual(kinds('#secret = 1', 'javascript'), ['id:#secret', 'op:=', 'num:1'], 'private name');
    assert.deepEqual(values('#!/usr/bin/env node\nclass A {}', 'javascript'), ['class', 'A', '{', '}']);
    assert.deepEqual(kinds('1_000.5e-3 0x1F .5 1..2', 'java').slice(0, 3), ['num:1_000.5e-3', 'num:0x1F', 'num:.5']);
    assert.deepEqual(values('名稱 = 值', 'java'), ['名稱', '=', '值'], 'identifiers in any script');
    assert.doesNotThrow(() => tokenize('"unterminated\nclass A { \'x', 'java'));
    assert.doesNotThrow(() => tokenize('`never closed ${', 'typescript'));
});

test('tokenizer: a comment block right above a token is attached to it; a blank line detaches it', () => {
    const source = '/* header */\n\n/** doc */\n// note\nint a; // trailing\n/** next */ int b;\n\n// loose\n\nint c;';
    const tokens = tokenize(source, 'java');
    const first = (name) => tokens[tokens.findIndex((t) => t.v === name) - 1];
    assert.equal(source.slice(first('a').lead, first('a').s), '/** doc */\n// note\n', 'the doc comment and the line under it, not the file header');
    assert.equal(first('a').doc, '/** doc */');
    assert.equal(source.slice(first('b').lead, first('b').s), '/** next */ ', 'not the trailing comment of the line above');
    assert.equal(first('b').doc, '/** next */');
    assert.equal(first('c').lead, -1);
    assert.equal(first('c').doc, null);
    assert.equal(first('b').nl, true);
    assert.equal(tokens[1].nl, false);
});

test('Cursor: brackets and type-argument lists are stepped over as a whole', () => {
    const cursor = (source, dialect = 'java') => new Cursor(source, tokenize(source, dialect));
    let c = cursor('{ a(b[1]) { } } next');
    c.skipBalanced();
    assert.equal(c.peek().v, 'next');
    c = cursor('<K, V extends Map<K, List<V>>> after');
    c.skipAngles();
    assert.equal(c.peek().v, 'after', '>> closes two levels');
    c = cursor('<T, (a: T) => void> after', 'typescript');
    c.skipAngles();
    assert.equal(c.peek().v, 'after', 'the > of an arrow is not a closer');
    c = cursor('a + f(x; y) ; z');
    assert.equal(c.skipUntil((t) => t.v === ';').s, 12, 'a semicolon inside brackets does not count');
    c = cursor('a b ) c');
    assert.equal(c.skipUntil((t) => t.v === 'zzz'), null, 'stops at the end of the enclosing bracket');
    assert.equal(c.peek().v, ')');
    c = cursor('x => y');
    c.p = 1;
    assert.equal(c.isArrow(), true);
    assert.equal(cursor('x = > y').isArrow(1), false, 'only when adjacent');
});

/* ───────────────────────── declarations ───────────────────────── */

for (const id of ['java', 'csharp', 'typescript', 'javascript']) {
    test(`${id}: the fixture sources read as the expected classifiers (golden)`, () => {
        const { specs, failed } = readSpecs(fixtureSources(id), language(id));
        assert.deepEqual(failed, []);
        const dump = describeSpecs(specs);
        assert.equal(dump, goldenText(`parse/${id}.txt`, dump));
    });
}

const byName = (specs) => Object.fromEntries(specs.map((s) => [[s.outer, s.name].filter(Boolean).join('.'), s]));
const names = (list) => list.map((m) => m.name);

test('Java: what the fixture must be understood as', () => {
    const types = byName(readSpecs(fixtureSources('java'), language('java')).specs);
    const order = types.Order;
    assert.equal(order.package, 'com.example.shop');
    assert.deepEqual([order.supers, order.interfaces], [['BaseEntity'], ['Payable', 'Comparable']]);
    assert.deepEqual(names(order.attributes), ['MAX_ITEMS', 'count', 'created', 'id', 'note', 'items', 'index', 'customer', 'status', 'brace', 'block'],
        'two declarators in one statement are two attributes; strings, a char and a text block full of braces do not derail the parser');
    const attr = Object.fromEntries(order.attributes.map((a) => [a.name, a]));
    assert.deepEqual([attr.MAX_ITEMS.visibility, attr.MAX_ITEMS.isStatic, attr.MAX_ITEMS.isReadOnly, attr.MAX_ITEMS.default], ['+', true, true, '100']);
    assert.deepEqual([attr.items.type, attr.items.card], ['OrderItem', 'many'], 'List<OrderItem> is OrderItem [*]');
    assert.equal(attr.index.type, 'Map<String, List<Integer>>', 'the comma inside the type arguments is not a second declarator');
    assert.equal(attr.status.visibility, '~', 'no modifier is package visibility');
    assert.equal(attr.note.default, '"say \\"hi\\" { not a brace }"');
    assert.equal(attr.items.default, undefined, 'an initialiser that is not a literal is not shown as a default');
    assert.deepEqual(names(order.operations), ['Order', 'add', 'total', 'max', 'compareTo'], 'the static initialiser is not a member');
    const add = order.operations[1];
    assert.deepEqual(add.params.map((p) => [p.name, p.type, p.card]), [['item', 'OrderItem', 'one'], ['quantities', 'int', 'many']], 'final is dropped, varargs are [*]');
    assert.equal(order.operations[0].isConstructor, true);
    assert.deepEqual([types['Order.Builder'].isAbstract, types['Order.Builder'].templateParams], [true, ['B extends Builder<B>']]);
    assert.deepEqual(types['Order.Priority'].literals, ['LOW', 'HIGH'], 'constructor arguments and a constant body belong to the constant');
    assert.deepEqual(names(types.Payable.operations), ['total', 'isFree', 'none']);
    assert.deepEqual([types.Payable.attributes[0].isStatic, types.Payable.attributes[0].visibility, types.Payable.attributes[0].default], [false, '+', '3'],
        'an interface field is public; that it is static and final is how Java spells an interface attribute, not a choice');
    assert.deepEqual(types.Money.stereotypes, ['record']);
    assert.deepEqual(names(types.Money.attributes), ['cents', 'currency', 'ZERO'], 'record components are attributes; the compact constructor is not a member');
    assert.deepEqual(types.OrderStatus.literals, ['OPEN', 'PAID', 'SHIPPED']);
    assert.equal(types.Audited, undefined, 'annotation types are not modelled');
    assert.deepEqual([types.Customer.attributes[1].type, types.Customer.attributes[1].card], ['String', 'optional'], 'Optional<String> is String [0..1]');
});

test('C#: what the fixture must be understood as', () => {
    const { specs } = readSpecs(fixtureSources('csharp'), language('csharp'));
    const parts = specs.filter((s) => s.name === 'Order' && !s.outer);
    assert.equal(parts.length, 2, 'a partial class is declared twice');
    assert.deepEqual(parts.map((s) => s.package), ['Shop.Model', 'Shop.Model'], 'block and file-scoped namespaces');
    const order = parts[0];
    assert.deepEqual([order.supers, order.interfaces], [['BaseEntity'], ['IPayable', 'IComparable']], 'the base list is split by what the names are');
    const attr = Object.fromEntries(order.attributes.map((a) => [a.name, a]));
    assert.deepEqual(Object.keys(attr), ['MaxItems', 'count', 'id', 'items', 'index', 'Note', 'Path', 'Customer', 'Total', 'Status', 'Weight', 'debug'],
        'fields and properties; the event and the indexer are skipped; interpolated and verbatim strings do not derail the parser');
    assert.deepEqual([attr.MaxItems.isStatic, attr.MaxItems.isReadOnly], [true, true], 'const');
    assert.deepEqual([attr.Path.isReadOnly, attr.Path.isDerived], [true, false], 'get-only auto property');
    assert.deepEqual([attr.Total.isReadOnly, attr.Total.isDerived], [true, true], 'expression-bodied property is derived');
    assert.deepEqual([attr.Customer.type, attr.Customer.card], ['Customer', 'optional']);
    assert.deepEqual([attr.Status.visibility, attr.Weight.visibility, attr.count.visibility], ['~', '#', '-'], 'internal, protected internal, no modifier');
    assert.deepEqual(names(order.operations), ['Order', 'Add', 'TryGet', 'Max', 'CompareTo'], 'no static constructor, finalizer, operators or delegate');
    const tryGet = order.operations[2];
    assert.deepEqual(tryGet.params.map((p) => [p.name, p.direction, p.card]), [['index', 'in', 'one'], ['item', 'out', 'optional'], ['hits', 'inout', 'one']]);
    assert.deepEqual(order.operations[1].params[1], { name: 'quantities', type: 'int', card: 'many', direction: 'in', default: undefined }, 'params int[]');
    const types = byName(specs.filter((s) => s !== parts[1]));
    assert.equal(types.Money.kind, 'datatype', 'a struct');
    assert.deepEqual([types.Customer.stereotypes, names(types.Customer.attributes)], [['record'], ['Name', 'Email']]);
    assert.deepEqual(types.Extensions.stereotypes, ['utility'], 'a static class');
    assert.equal(types.IPayable.kind, 'interface');
    assert.deepEqual(types['Order.Priority'].literals, ['Low', 'High']);
    assert.deepEqual(names(parts[1].operations), ['Cancel']);
});

test('TypeScript: what the fixture must be understood as', () => {
    const types = byName(readSpecs(fixtureSources('typescript'), language('typescript')).specs);
    const order = types.Order;
    assert.deepEqual([order.isAbstract, order.supers, order.interfaces], [true, ['BaseEntity'], ['Payable', 'Comparable']]);
    const attr = Object.fromEntries(order.attributes.map((a) => [a.name, a]));
    assert.deepEqual(Object.keys(attr), ['MAX_ITEMS', 'count', 'id', 'items', 'customer', 'note', 'status', 'index', 'secret', 'handler', 'pattern', 'meta', 'callback', 'repo', 'label', 'total', 'name'],
        'fields without semicolons, a template literal and a regular expression full of braces, an index signature and a computed member do not derail the parser');
    assert.deepEqual([attr.items.type, attr.items.card, attr.items.visibility], ['T', 'many', '-']);
    assert.deepEqual([attr.customer.card, attr.note.card], ['optional', 'optional'], '`?` and `| null`');
    assert.deepEqual([attr.secret.visibility, attr.id.visibility, attr.customer.visibility], ['-', '+', '#'], '#name is private, no modifier is public');
    assert.deepEqual([attr.count.type, attr.index.type, attr.pattern.type], ['number', 'Map<string, number[]>', 'RegExp'], 'types inferred from initialisers');
    assert.deepEqual([attr.repo.visibility, attr.repo.isReadOnly, attr.label.type], ['-', true, 'string'], 'parameter properties are attributes');
    assert.deepEqual([attr.total.isDerived, attr.name.isDerived], [true, false], 'a lone getter is derived, a get / set pair is a plain attribute');
    assert.equal(attr.callback.type, '(item: T, done: (ok: boolean) => void) => void');
    const ops = order.operations.map((o) => `${o.name}/${o.params.length}`);
    assert.deepEqual(ops, ['Order/3', 'add/2', 'add/2', 'validate/0', 'create/1', 'load/0', 'isItem/1'], 'overload signatures stand for the method; the implementation behind them is left out');
    assert.equal(order.operations.find((o) => o.name === 'isItem').returnType, 'boolean', 'a type predicate');
    assert.equal(order.operations.find((o) => o.name === 'validate').isAbstract, true);
    assert.deepEqual(order.operations.find((o) => o.name === 'create').params.map((p) => p.name), ['data'], 'the `this` pseudo-parameter is not a parameter');
    assert.deepEqual([types.Payable.kind, types.Payable.supers, names(types.Payable.attributes), names(types.Payable.operations)],
        ['interface', ['Identified', 'Timestamped'], ['total', 'note'], ['pay']], 'call and construct signatures are skipped');
    assert.deepEqual([types.OrderStatus.literals, types.Flag.literals], [['Open', 'Paid', 'Shipped'], ['A', 'B']]);
    assert.equal(types.Helper.package, 'Shop.Util', 'a namespace is a package');
    assert.equal(types.Hidden, undefined, 'a class inside a function is not part of the model');
    assert.equal(types.Money, undefined, 'a type alias is not a classifier');
    assert.deepEqual(types.SpecialOrder.supers, ['Order'], 'an unnamed default export is named after its file');
});

test('JavaScript: types and intent come from JSDoc and from the constructor', () => {
    const types = byName(readSpecs(fixtureSources('javascript'), language('javascript')).specs);
    const order = types.Order;
    assert.deepEqual([order.supers, order.interfaces, order.templateParams], [['Base'], ['Payable'], ['T']]);
    const attr = Object.fromEntries(order.attributes.map((a) => [a.name, a]));
    assert.deepEqual(Object.keys(attr), ['count', 'items', 'customer', 'note', 'pattern', 'id', 'createdAt', 'empty', 'total']);
    assert.deepEqual([attr.items.type, attr.items.card, attr.items.visibility], ['OrderItem', 'many', '-']);
    assert.deepEqual([attr.customer.type, attr.customer.card], ['Customer', 'optional'], '?Customer');
    assert.deepEqual([attr.id.type, attr.createdAt.type, attr.empty.type], ['number', 'Date', 'boolean'], '`this.x = …` in the constructor: from JSDoc, from `new`, from a literal');
    assert.equal(attr.id.default, undefined, 'a parameter is not a default value');
    assert.equal(attr.customer.source.implicit, false, 'a declared field wins over the assignment in the constructor');
    const ops = Object.fromEntries(order.operations.map((o) => [o.name, o]));
    assert.deepEqual(ops.add.params.map((p) => [p.name, p.type, p.default]), [['item', 'OrderItem', undefined], ['qty', 'number', '1']]);
    assert.deepEqual([ops.validate.isAbstract, ops.validate.visibility, ops.validate.returnType], [true, '#', 'boolean']);
    assert.deepEqual([ops.make.visibility, ops.make.isStatic], ['-', true]);
    assert.equal(types.Payable.kind, 'interface', '@interface');
    assert.deepEqual([types.OrderStatus.kind, types.OrderStatus.literals], ['enumeration', ['OPEN', 'PAID']], 'the Object.freeze idiom');
    assert.equal(types.config, undefined, 'a frozen object whose values are not literals is not an enumeration');
    assert.ok(types.Local, 'a class expression takes the name it is bound to');
});

test('nesting where the language cannot nest: namespace merging and assigned class expressions', () => {
    const tsTypes = byName(readSpecs([{ path: 'a.ts', text: 'export class Outer {}\nexport namespace Outer {\n  export class Inner { x = 1 }\n  export enum Mode { A }\n}\nexport namespace Outer.Inner { export class Leaf {} }\nexport namespace Other { export class Free {} }\n' }], language('typescript')).specs);
    assert.deepEqual(Object.keys(tsTypes), ['Outer', 'Outer.Inner', 'Outer.Mode', 'Outer.Inner.Leaf', 'Free']);
    assert.deepEqual([tsTypes['Outer.Inner'].package, tsTypes.Free.package], ['', 'Other'], 'only a namespace named like a type nests');
    const jsTypes = byName(readSpecs([{ path: 'a.js', text: 'export class Outer {}\nOuter.Inner = class Inner { run() {} };\nOuter.Mode = Object.freeze({ A: 1, B: 2 });\nmodule.exports = class Tail {};\nunknown.Thing = class Thing {};\n' }], language('javascript')).specs);
    assert.deepEqual(Object.keys(jsTypes), ['Outer', 'Outer.Inner', 'Outer.Mode', 'Tail', 'Thing']);
    assert.deepEqual(jsTypes['Outer.Mode'].literals, ['A', 'B']);
});

test('the parsers survive source that does not compile', () => {
    const broken = [
        'class A { int x = ; void f( { } } } class B { ',
        'public class { } interface extends { void }',
        'namespace X { class A : { get; } => ; [ }',
        'class A { m( { class B extends { x: = ; } ',
        '}}}} class A {{{{',
        'enum E { A, , B( }',
    ];
    for (const dialect of ['java', 'csharp', 'typescript', 'javascript']) {
        for (const source of broken) assert.doesNotThrow(() => parseSource(source, { lang: language(dialect), path: 'x' }), `${dialect}: ${source}`);
    }
    assert.deepEqual(parseSource('', { lang: language('java') }).types, []);
});

test('source offsets: every range the edits rely on points at the text it names', () => {
    const java = 'package p;\n\n/** Doc. */\n@Entity\npublic final class A extends B implements C {\n    /** Field. */\n    private static final int X = 1;\n\n    @Override\n    protected void run(int a) throws E { go(); }\n}\n';
    const type = parseSource(java, { lang: language('java') }).types[0];
    const cut = (s, e) => java.slice(s, e);
    assert.equal(cut(type.range.start, type.range.declStart), '/** Doc. */\n@Entity\n', 'comment and annotations lead the declaration');
    assert.equal(cut(type.range.declStart, type.range.modsEnd), 'public final ');
    assert.equal(cut(type.range.baseStart, type.range.baseEnd), 'extends B implements C');
    assert.equal(cut(type.range.bodyOpen, type.range.bodyOpen + 1) + cut(type.range.bodyClose, type.range.bodyClose + 1), '{}');
    const [field, method] = type.members;
    assert.equal(cut(field.range.start, field.range.end), '/** Field. */\n    private static final int X = 1;');
    assert.equal(cut(field.range.declStart, field.range.modsEnd), 'private static final ');
    assert.equal(cut(field.type.s, field.type.e), 'int');
    assert.equal(cut(method.range.declStart, method.range.modsEnd), 'protected ');
    assert.equal(cut(method.type.s, method.type.e), 'void');
    assert.equal(cut(method.paramsRange.s, method.paramsRange.e), 'int a');
    assert.equal(cut(method.range.bodyStart, method.range.end), '{ go(); }');

    const ts = 'export abstract class A<T> extends B implements C {\n  private x?: number = 1;\n  run(a: T): void {}\n  plain = 2\n}\n';
    const tsType = parseSource(ts, { lang: language('typescript') }).types[0];
    const tcut = (s, e) => ts.slice(s, e);
    assert.equal(tcut(tsType.range.declStart, tsType.range.modsEnd), 'export abstract ');
    assert.equal(tcut(tsType.range.baseStart, tsType.range.baseEnd), 'extends B implements C');
    const [x, run, plain] = tsType.members;
    assert.equal(tcut(x.type.s, x.type.e), ': number');
    assert.equal(tcut(x.range.declStart, x.range.modsEnd), 'private ');
    assert.equal(tcut(run.ret.s, run.ret.e), ': void');
    assert.equal(tcut(run.paramsRange.s, run.paramsRange.e), 'a: T');
    assert.equal(ts.slice(0, plain.range.afterName).endsWith('plain'), true, 'where a type annotation would be inserted');
});

/* ───────────────────────── JSDoc ───────────────────────── */

test('JSDoc: the tags a class diagram needs', () => {
    const doc = parseJsDoc('/**\n * Text.\n * @param {number} id the id\n * @param {Map<string, {a: number}>} [options={}]\n * @param {...string} rest\n * @returns {?Order}\n * @protected\n * @abstract\n */');
    assert.deepEqual([...doc.params.keys()], ['id', 'options', 'rest']);
    assert.deepEqual(doc.params.get('options'), { type: 'Map<string, {a: number}>', optional: true, rest: false, default: '{}' });
    assert.equal(doc.params.get('rest').rest, true);
    assert.deepEqual([doc.returns, doc.access, [...doc.flags]], ['Order | null', 'protected', ['abstract']]);
    const head = parseJsDoc('/** @interface @implements {Payable} @implements {Comparable.<Order>} @template T, U */');
    assert.deepEqual([[...head.flags], head.implements, head.templates], [['interface'], ['Payable', 'Comparable<Order>'], ['T', 'U']]);
    assert.deepEqual(parseJsDoc('/** @type {Array.<string>=} @readonly */'), { ...parseJsDoc(null), type: 'Array<string>', optional: true, flags: new Set(['readonly']) });
    assert.deepEqual(normalizeDocType('!Object'), { type: 'Object', optional: false, rest: false });
    assert.deepEqual(normalizeDocType('*'), { type: '', optional: false, rest: false });
    assert.deepEqual(jsDocBlock(['@type {number}']), ['/** @type {number} */']);
    assert.deepEqual(jsDocBlock(['@param {number} a', null, '@returns {void}']), ['/**', ' * @param {number} a', ' * @returns {void}', ' */']);
    assert.deepEqual(jsDocBlock([false, '']), []);
});

test('simpleLiteral: which initialisers are worth showing as a UML default', () => {
    assert.deepEqual(['0', '-1.5', '100L', '"a b"', "'c'", 'true', 'null', 'Status.OPEN', 'MAX'].map((s) => simpleLiteral(s)), ['0', '-1.5', '100L', '"a b"', "'c'", 'true', 'null', 'Status.OPEN', 'MAX']);
    assert.deepEqual(['new ArrayList<>()', 'a + b', 'f()', '[]', '{}', 'undefined', '', 'x'.repeat(61)].map((s) => simpleLiteral(s)), new Array(8).fill(undefined));
    assert.equal(simpleLiteral('name', { names: false }), undefined, 'a bare name is not taken from a constructor assignment');
    assert.equal(simpleLiteral('0', { names: false }), '0');
});
