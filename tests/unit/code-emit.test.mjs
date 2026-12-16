// uml/code/emit.js: the source text a class model turns into, and that reading it back gives the same model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { specsFromModel, specsFromCode, qualifiedName } from '../../src/frontend/uml/code/spec.js';
import { emitFiles, memberLines, baseClause, filePath, emitNested } from '../../src/frontend/uml/code/emit.js';
import { parseFiles } from '../../src/frontend/uml/code/parse.js';
import { importCode } from '../../src/frontend/uml/code/to-uml.js';
import { planSync } from '../../src/frontend/uml/code/sync.js';
import { previewText } from '../../src/frontend/studio/code-options.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { createEmptyDocument, cloneJson } from '../../src/frontend/uml/model/document.js';
import { sample, schema, rules, defaults, notation } from './helpers.mjs';
import { LANGUAGES, language, codeModel, goldenText } from './code-helpers.mjs';

const MODELS = { 'code-model': codeModel, 'class-diagram': () => sample('class-diagram'), 'class-advanced': () => sample('class-advanced') };

test('the model fixture is a valid document', () => {
    const { valid, issues } = validateDocument(codeModel(), { schema, rules });
    assert.ok(valid, JSON.stringify(issues.slice(0, 3)));
});

test('specsFromModel: classifiers, packages, nesting, relations and association ends', () => {
    const doc = codeModel();
    const specs = specsFromModel(doc);
    assert.deepEqual(specs.map(qualifiedName), ['shop.Order', 'shop.Order.Builder', 'shop.Payable', 'shop.Status', 'shop.Money', 'shop.util.Strings', 'shop.util.Point', 'SpecialOrder'],
        'packages nest; `Order.Builder` is nested in Order; a name with a space becomes an identifier');
    const order = specs[0];
    assert.deepEqual([order.supers, order.interfaces, order.templateParams], [[], ['Payable'], ['T extends Comparable<T>']]);
    assert.deepEqual(order.attributes.map((a) => a.name), ['id', 'note', 'tags', 'weight', 'count', 'total', 'plain', 'price', 'strings'],
        'own attributes, then one per navigable association end');
    const [price, strings] = order.attributes.slice(-2);
    assert.deepEqual([price.type, price.card, price.relation], ['Money', 'optional', { id: 'a_1', end: 'targetEnd' }]);
    assert.deepEqual([strings.type, strings.card], ['Strings', 'one'], 'a navigable end without a role is named after its type');
    assert.deepEqual(specs.find((s) => s.name === 'Strings').attributes.map((a) => [a.name, a.type, a.card]), [['orders', 'Order', 'many']], 'the other end of the same association');
    assert.deepEqual(order.operations.map((o) => [o.name, o.isConstructor]), [['Order', true], ['add', false], ['find', false], ['validate', false], ['reset', false], ['all', false]]);
    assert.deepEqual(specs.find((s) => s.name === 'SpecialOrder').supers, ['Order']);
    assert.deepEqual(specs.find((s) => s.name === 'Status').literals, ['OPEN', 'PAID']);
    assert.deepEqual(specsFromModel(sample('sequence-diagram')), [], 'a document without classifiers has no code');
    // scope: only what one diagram shows
    doc.diagrams.push({ id: 'd_small', type: 'class', name: 'Small', nodes: [{ ref: 'c_money', x: 0, y: 0 }, { ref: 'e_status', x: 0, y: 0 }], edges: [] });
    assert.deepEqual(specsFromModel(doc, { scope: 'diagram', diagramId: 'd_small' }).map((s) => s.name), ['Status', 'Money']);
});

for (const id of LANGUAGES) {
    for (const [name, load] of Object.entries(MODELS)) {
        test(`${id}: ${name} is written as the expected files (golden)`, () => {
            const files = emitFiles(specsFromModel(load()), language(id));
            const text = previewText(files);
            assert.equal(text, goldenText(`emit/${name}.${id}.txt`, text));
            for (const file of files) assert.ok(file.text.endsWith('\n') && !/[ \t]+\n/.test(file.text), `${file.path}: ends with a newline, no trailing blanks`);
        });
    }
}

test('files: one per top-level type, in the folder of its package, nested types inside', () => {
    const specs = specsFromModel(codeModel());
    assert.deepEqual(emitFiles(specs, language('java')).map((f) => f.path),
        ['shop/Order.java', 'shop/Payable.java', 'shop/Status.java', 'shop/Money.java', 'shop/util/Strings.java', 'shop/util/Point.java', 'SpecialOrder.java']);
    assert.deepEqual(emitFiles(specs, language('csharp')).map((f) => f.path)[0], 'shop/Order.cs');
    const order = emitFiles(specs, language('typescript'))[0];
    assert.deepEqual(order.keys, ['c_order', 'c_builder'], 'a file knows which model elements it declares');
    assert.equal(filePath({ package: 'a.b', name: 'C' }, language('javascript')), 'a/b/C.js');
    const same = [{ ...specs[7], key: 'x' }, { ...specs[7], key: 'y' }];
    assert.deepEqual(emitFiles(same, language('java')).map((f) => f.path), ['SpecialOrder.java', 'SpecialOrder_2.java'], 'two types of one name do not overwrite each other');
});

test('what each language does with the same model', () => {
    const specs = specsFromModel(codeModel());
    const text = (id, file = 0) => emitFiles(specs, language(id))[file].text;
    // Java
    assert.match(text('java'), /^package shop;\n\nimport java\.util\.List;\nimport shop\.util\.Strings;\n\npublic abstract class Order<T extends Comparable<T>> implements Payable \{/, 'abstract because one operation is');
    assert.match(text('java'), /    private final Integer id;\n    public String note;\n    protected List<String> tags;\n    double weight = 1\.5;\n    public static Integer count = 0;\n    private Object plain;/);
    assert.match(text('java'), /    public Money getTotal\(\) \{/, 'a derived attribute is its accessor');
    assert.match(text('java'), /    public static class Builder \{/);
    assert.match(text('java', 1), /    Integer RETRIES = 3;\n\n    String getCurrency\(\);\n    Boolean pay\(Money amount\);/, 'an interface: a constant, an accessor, a signature');
    assert.match(text('java', 3), /^package shop;\n\npublic record Money\(Integer cents, String currency\) \{\n\}\n$/);
    assert.match(text('java', 6), /^import shop\.Order;\n\npublic class SpecialOrder extends Order \{\n\}\n$/, 'a type of another package is imported');
    // C#
    assert.match(text('csharp'), /^using System;\nusing System\.Collections\.Generic;\nusing shop\.util;\n\nnamespace shop\n\{\n    public abstract class Order<T> : Payable where T : Comparable<T>\n    \{/);
    assert.match(text('csharp'), /        private readonly int id;\n        public string\? note \{ get; set; \}\n        protected List<string> tags \{ get; set; \}\n        internal double weight \{ get; set; \} = 1\.5;/, 'what other classes see is a property');
    assert.match(text('csharp'), /        public Money total => throw new NotImplementedException\(\);/);
    assert.match(text('csharp'), /        protected T find\(string key, out T found, ref int hits\)\n        \{/, 'out and inout parameters');
    assert.match(text('csharp'), /        public bool add\(T item, int qty = 1\)/, 'default arguments');
    assert.match(text('csharp', 5), /public struct Point/, 'a data type is a struct');
    assert.match(text('csharp', 4), /public static class Strings/);
    assert.match(text('csharp', 3), /public record Money\(int cents, string currency\)/);
    // TypeScript
    assert.match(text('typescript'), /^import \{ Money \} from '\.\/Money';\nimport \{ Payable \} from '\.\/Payable';\nimport \{ Strings \} from '\.\/util\/Strings';\n\nexport abstract class Order<T extends Comparable<T>> implements Payable \{/);
    assert.match(text('typescript'), /  private readonly id: number;\n  note\?: string;\n  protected tags: string\[\];\n  weight: number = 1\.5;\n  static count: number = 0;\n  private plain: unknown;\n  private price\?: Money;/);
    assert.match(text('typescript'), /  abstract validate\(\): boolean;/);
    assert.match(text('typescript'), /\n\}\n\nexport namespace Order \{\n  export class Builder \{/, 'a nested type follows its outer type in a merging namespace');
    assert.match(text('typescript', 4), /^import \{ Order \} from '\.\.\/Order';/, 'imports are relative to the importing file');
    assert.match(text('typescript', 2), /^export enum Status \{\n  OPEN,\n  PAID,\n\}\n$/);
    // JavaScript
    assert.match(text('javascript'), /^\/\*\*\n \* @abstract\n \* @implements \{Payable\}\n \* @template T\n \*\/\nexport class Order \{/);
    assert.match(text('javascript'), /  \/\*\*\n   \* @type \{number\}\n   \* @readonly\n   \*\/\n  #id;/, 'private is a #name; the rest is JSDoc');
    assert.match(text('javascript'), /   \* @param \{number\} \[qty=1\]\n   \* @returns \{boolean\}\n   \*\/\n  add\(item, qty = 1\) \{/);
    assert.match(text('javascript'), /\n\}\n\nOrder\.Builder = class Builder \{\n[\s\S]*\n\};\n$/);
    assert.match(text('javascript', 2), /^export const Status = Object\.freeze\(\{\n  OPEN: 'OPEN',\n  PAID: 'PAID',\n\}\);\n$/);
    assert.match(text('javascript', 6), /^import \{ Order \} from '\.\/shop\/Order\.js';\n\nexport class SpecialOrder extends Order \{\n\}\n$/, 'only what exists at run time is imported');
});

test('memberLines / baseClause / emitNested: the pieces an update of existing code inserts', () => {
    const specs = specsFromModel(codeModel());
    const order = specs[0];
    const add = order.operations[1];
    assert.deepEqual(memberLines(order, add, language('java')), ['public Boolean add(T item, Integer qty) {', '    throw new UnsupportedOperationException("Not implemented");', '}']);
    assert.deepEqual(memberLines(order, add, language('csharp')), ['public bool add(T item, int qty = 1)', '{', '    throw new NotImplementedException();', '}']);
    assert.deepEqual(memberLines(order, order.attributes[2], language('typescript')), ['protected tags: string[];']);
    const used = new Set();
    memberLines(order, order.attributes[2], language('java'), { used });
    assert.deepEqual([...used], ['List', 'String'], 'the names a member mentions, so the caller can add imports');
    assert.equal(baseClause(order, language('java')), ' implements Payable');
    assert.equal(baseClause(order, language('csharp')), ' : Payable');
    assert.equal(baseClause({ ...order, supers: ['A', 'B'], interfaces: ['C'] }, language('java')), ' extends A implements B, C', 'Java has one superclass; the rest are interfaces');
    assert.equal(baseClause({ ...order, supers: ['A'], interfaces: ['C'] }, language('javascript')), ' extends A');
    assert.equal(baseClause({ ...order, interfaces: [] }, language('typescript')), '');
    const nested = emitNested([specs[1]], language('java'));
    assert.deepEqual([nested[0].inside, nested[0].lines[0]], [true, 'public static class Builder {']);
    const detached = emitNested([specs[1]], language('typescript'));
    assert.deepEqual([detached[0].inside, detached[0].lines[0]], [false, 'export namespace Order {']);
});

test('round trip: generated code imports back into its model without changing it, in every language', () => {
    for (const id of LANGUAGES) {
        const lang = language(id);
        for (const [name, load] of Object.entries(MODELS)) {
            const doc = load();
            const files = emitFiles(specsFromModel(doc), lang);
            const read = () => specsFromCode(parseFiles(files, lang).files, lang);
            assert.equal(read().length, specsFromModel(doc).length, `${id} ${name}: every type is read back`);
            const again = cloneJson(doc);
            const result = importCode(again, doc.diagrams[0].id, read(), { lang, rules, defaults, notation });
            assert.deepEqual([result.changed, result.created, result.updated, result.notes.filter((n) => n.code !== 'kind')], [false, [], [], []], `${id} ${name}: nothing to import`);
            assert.deepEqual(again, doc);
            // …and the model has nothing to write back
            const plan = planSync(doc, files.map((f) => ({ path: f.path, text: f.text })), { lang });
            assert.deepEqual(plan.files.filter((f) => f.status !== 'same').map((f) => f.path), [], `${id} ${name}: nothing to write back`);
            assert.deepEqual(plan.stats, { added: 0, updated: 0, removed: 0, created: 0 });
        }
    }
});

test('round trip from nothing: generated code imported into an empty document is a valid class model with the same types', () => {
    for (const id of LANGUAGES) {
        const lang = language(id);
        const doc = codeModel();
        const files = emitFiles(specsFromModel(doc), lang);
        const empty = createEmptyDocument({});
        const result = importCode(empty, 'd_1', specsFromCode(parseFiles(files, lang).files, lang), { lang, rules, defaults, notation });
        const { valid, issues } = validateDocument(empty, { schema, rules });
        assert.ok(valid, `${id}: ${JSON.stringify(issues.slice(0, 2))}`);
        assert.equal(result.changed, true);
        const names = (d) => specsFromModel(d).map((s) => [s.outer, s.name].filter(Boolean).join('.')).sort();
        assert.deepEqual(names(empty), names(doc), `${id}: the same classifiers`);
        // code generated from the imported model is the code it was imported from: nothing was lost that code can say.
        // TypeScript and JavaScript have no packages (a folder is not one), so there the files are compared by name
        // and without their import lines.
        const scripted = id === 'typescript' || id === 'javascript';
        const key = (file) => (scripted ? file.path.split('/').pop() : file.path);
        const body = (text) => (scripted ? text.split('\n').filter((line) => !line.startsWith('import ')).join('\n').trimStart() : text);
        const original = Object.fromEntries(files.map((f) => [key(f), body(f.text)]));
        const regenerated = emitFiles(specsFromModel(empty), lang);
        assert.equal(regenerated.length, files.length);
        for (const file of regenerated) {
            if (id === 'java' && /Point|Payable/.test(file.path)) continue;    // see the next test
            assert.equal(body(file.text), original[key(file)], `${id}: ${file.path} regenerates identically`);
        }
    }
});

test('what a language cannot say is the only thing a round trip through it loses', () => {
    const lang = language('java');
    const doc = codeModel();
    const files = emitFiles(specsFromModel(doc), lang);
    const empty = createEmptyDocument({});
    importCode(empty, 'd_1', specsFromCode(parseFiles(files, lang).files, lang), { lang, rules, defaults, notation });
    const el = (name) => empty.model.elements.find((e) => e.name === name);
    assert.equal(el('Point').kind, 'class', 'Java has no value types: a data type comes back as a class');
    assert.deepEqual(el('Payable').operations.map((o) => o.name), ['getCurrency', 'pay'], 'an interface attribute comes back as the accessor it was written as');
    assert.equal(el('Order').attributes.find((a) => a.name === 'note').multiplicity, undefined, 'Java has no spelling for 0..1');
});
