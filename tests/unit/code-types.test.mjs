// uml/code/types.js and code-languages.json: how a UML type + multiplicity is spelled in each language, and back.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    createLanguage, languageIds, languageOfPath, splitTop, normalizeType, parseGeneric, simpleName, referencedNames, toIdentifier,
    cardOf, multiplicityFor, typeShape, mapTypeText, renderType, sameType, isVoid, parseTemplateParam, unqualify,
} from '../../src/frontend/uml/code/types.js';
import { definitions, LANGUAGES, language } from './code-helpers.mjs';

const java = language('java');
const csharp = language('csharp');
const ts = language('typescript');
const js = language('javascript');

test('code-languages.json: every language defines the same tables, and they are usable', () => {
    assert.deepEqual(LANGUAGES, ['java', 'csharp', 'typescript', 'javascript']);
    assert.deepEqual(languageIds(definitions), LANGUAGES);
    assert.throws(() => createLanguage(definitions, 'cobol'), /unknown language/);
    for (const id of LANGUAGES) {
        const lang = definitions.languages[id];
        for (const key of ['label', 'dialect', 'extensions', 'indent', 'filePath', 'visibility', 'implicit', 'typeKeywords', 'untyped', 'void', 'types', 'many', 'optional', 'collectionTypes', 'optionalTypes', 'imports', 'stub']) {
            assert.ok(key in lang, `${id}.${key}`);
        }
        assert.equal(lang.dialect, id, `${id}: one parser per language`);
        assert.deepEqual(Object.keys(lang.visibility).sort(), ['#', '+', '-', '~'], `${id}: visibility spells every UML mark`);
        assert.deepEqual(Object.keys(lang.typeKeywords).sort(), ['class', 'datatype', 'enumeration', 'interface']);
        for (const key of ['type', 'member', 'interfaceMember']) assert.ok(['+', '-', '#', '~'].includes(lang.implicit[key]), `${id}.implicit.${key}`);
        assert.ok(lang.many.includes('{type}') && lang.optional.includes('{type}'), `${id}: templates name {type}`);
        assert.ok(lang.filePath.includes('{name}') && lang.filePath.endsWith(lang.extensions[0]), `${id}: filePath`);
        for (const ext of lang.extensions) assert.match(ext, /^\.[a-z]+$/);
        for (const [from, to] of Object.entries(lang.types)) assert.notEqual(from, to, `${id}.types.${from} maps to something else`);
        // what the language's own templates produce must read back as the multiplicity it stands for
        const built = createLanguage(definitions, id);
        assert.deepEqual(typeShape(renderType('Item', 'many', built), built), { type: 'Item', card: 'many' }, `${id}: many round-trips`);
    }
    assert.ok(definitions.skipDirectories.includes('node_modules') && definitions.maxFileBytes > 0 && definitions.maxFiles > 0);
});

test('languageOfPath goes by extension and honours skip suffixes', () => {
    assert.equal(languageOfPath(definitions, 'src/main/java/Order.java'), 'java');
    assert.equal(languageOfPath(definitions, 'Model\\Order.CS'), 'csharp');
    assert.equal(languageOfPath(definitions, 'a/order.ts'), 'typescript');
    assert.equal(languageOfPath(definitions, 'a/types.d.ts'), null, 'declaration files are not sources to convert');
    assert.equal(languageOfPath(definitions, 'a/order.mjs'), 'javascript');
    assert.equal(languageOfPath(definitions, 'vendor.min.js'), null);
    assert.equal(languageOfPath(definitions, 'README.md'), null);
});

test('text helpers: splitting, normalising and naming', () => {
    assert.deepEqual(splitTop('Map<K, V>, List<A>, (a: X, b: Y) => Z'), ['Map<K, V>', 'List<A>', '(a: X, b: Y) => Z']);
    assert.deepEqual(splitTop('A | Array<() => B | C>', '|'), ['A', 'Array<() => B | C>'], 'the > of an arrow closes nothing');
    assert.equal(normalizeType('Map < String ,List<Order> >'), 'Map<String, List<Order>>');
    assert.equal(normalizeType('java . util . List<A>'), 'java.util.List<A>');
    assert.equal(normalizeType('(a:number)=>void'), '(a:number) => void');
    assert.equal(normalizeType('string|null'), 'string | null');
    assert.equal(normalizeType('  int [ ] '), 'int[]');
    assert.deepEqual(parseGeneric('Map<String, List<A>>'), { name: 'Map', args: ['String', 'List<A>'] });
    assert.deepEqual(parseGeneric('A<B> | C<D>'), { name: 'A<B> | C<D>', args: [] }, 'not one generic type');
    assert.equal(simpleName('java.util.List<Order>'), 'List');
    assert.deepEqual(referencedNames('Map<String, List<Order>>'), ['Map', 'String', 'List', 'Order']);
    assert.equal(toIdentifier('Order Item'), 'OrderItem');
    assert.equal(toIdentifier('order-line item'), 'orderLineItem');
    assert.equal(toIdentifier('2D'), '_2D');
    assert.equal(toIdentifier('訂單'), '訂單', 'letters of any script are identifiers');
    assert.equal(toIdentifier('  ', 'x'), 'x');
    assert.deepEqual(parseTemplateParam('K extends Comparable<K>'), { name: 'K', bound: 'Comparable<K>' });
    assert.deepEqual(parseTemplateParam('T : IComparable'), { name: 'T', bound: 'IComparable' });
    assert.deepEqual(parseTemplateParam('T'), { name: 'T', bound: '' });
});

test('multiplicity classes', () => {
    assert.deepEqual(['', '1', '1..1', '0..1', '*', '0..*', '1..*', '2', '0..5'].map(cardOf), ['one', 'one', 'one', 'optional', 'many', 'many', 'many', 'many', 'many']);
    assert.equal(multiplicityFor('many'), '*');
    assert.equal(multiplicityFor('optional'), '0..1');
    assert.equal(multiplicityFor('one'), undefined);
    assert.equal(multiplicityFor('many', '1..*'), '1..*', 'a spelling that already means the same is kept');
    assert.equal(multiplicityFor('one', '1..*'), undefined);
});

test('typeShape: a declared type read as UML type + multiplicity class', () => {
    const cases = [
        [java, 'List<Order>', 'Order', 'many'], [java, 'java.util.Set<Order>', 'Order', 'many'], [java, 'Order[]', 'Order', 'many'],
        [java, 'Optional<String>', 'String', 'optional'], [java, 'Map<String, Order>', 'Map<String, Order>', 'one'],
        [java, 'List<? extends Item>', 'Item', 'many'], [java, 'int', 'int', 'one'],
        [csharp, 'List<Order>', 'Order', 'many'], [csharp, 'IEnumerable<Order>', 'Order', 'many'], [csharp, 'Order?', 'Order', 'optional'],
        [csharp, 'int?', 'int', 'optional'], [csharp, 'Nullable<int>', 'int', 'optional'], [csharp, 'string[]', 'string', 'many'],
        [csharp, 'List<Order>?', 'Order', 'many'], [csharp, 'Dictionary<string, int>', 'Dictionary<string, int>', 'one'],
        [ts, 'Order[]', 'Order', 'many'], [ts, 'Array<Order>', 'Order', 'many'], [ts, 'Order | null', 'Order', 'optional'],
        [ts, 'undefined | Order', 'Order', 'optional'], [ts, '(A | B)[]', 'A | B', 'many'], [ts, 'A | B', 'A | B', 'one'],
        [ts, 'string | number | null', 'string | number', 'optional'], [ts, 'Map<string, number[]>', 'Map<string, number[]>', 'one'],
        [js, 'Order[]', 'Order', 'many'], [js, '', '', 'one'],
    ];
    for (const [lang, text, type, card] of cases) assert.deepEqual(typeShape(text, lang), { type, card }, `${lang.id}: ${text}`);
    // a diagram shows the name of a type; where it comes from is the import list's business
    assert.deepEqual(typeShape('java.util.Date', java), { type: 'Date', card: 'one' });
    assert.deepEqual(typeShape('System.Collections.Generic.List<Shop.Model.Order>', csharp), { type: 'Order', card: 'many' });
    assert.deepEqual(typeShape('Map<String, com.example.Order>', java), { type: 'Map<String, Order>', card: 'one' });
    assert.equal(unqualify('ns.Outer.Inner | other.Thing[]'), 'Inner | Thing[]');
    assert.equal(unqualify('1.5'), '1.5');
    assert.ok(sameType({ type: 'Date', card: 'one' }, typeShape('java.util.Date', java), java), 'a qualified name in the code is not a different type');
});

test('renderType and mapTypeText: UML and foreign spellings written in each language', () => {
    const table = {
        //                   java                 csharp              typescript          javascript
        'String|one':       ['String',            'string',           'string',           'string'],
        'String|many':      ['List<String>',      'List<string>',     'string[]',         'string[]'],
        'String|optional':  ['String',            'string?',          'string | null',    'string | null'],
        'Integer|one':      ['Integer',           'int',              'number',           'number'],
        'int|many':         ['List<Integer>',     'List<int>',        'number[]',         'number[]'],
        'int|optional':     ['Integer',           'int?',             'number | null',    'number | null'],
        'Boolean|one':      ['Boolean',           'bool',             'boolean',          'boolean'],
        'Real|one':         ['double',            'double',           'number',           'number'],
        'Order|many':       ['List<Order>',       'List<Order>',      'Order[]',          'Order[]'],
        '|one':             ['Object',            'object',           'unknown',          '*'],
        'Date|one':         ['Date',              'DateTime',         'Date',             'Date'],
    };
    for (const [key, expected] of Object.entries(table)) {
        const [type, card] = key.split('|');
        assert.deepEqual([java, csharp, ts, js].map((lang) => renderType(type, card, lang)), expected, key);
    }
    // a type text that already is a generic or an array, written for another language
    assert.equal(mapTypeText('List<String>', ts), 'string[]');
    assert.equal(mapTypeText('Array<number>', java), 'List<Double>', 'element types are boxed inside Java generics');
    assert.equal(mapTypeText('IEnumerable<Order>', java), 'List<Order>');
    assert.equal(mapTypeText('Set<Order>', java), 'Set<Order>', 'a collection the language has is kept as written');
    assert.equal(mapTypeText('Set<Order>', csharp), 'HashSet<Order>');
    assert.equal(mapTypeText('Dictionary<string, int>', java), 'Map<String, Integer>');
    assert.equal(mapTypeText('Map<String, List<Order>>', csharp), 'Dictionary<string, List<Order>>');
    assert.equal(mapTypeText('Map<String, List<Order>>', ts), 'Map<string, Order[]>');
    assert.equal(mapTypeText('Optional<String>', csharp), 'string?');
    assert.equal(mapTypeText('Order?', ts), 'Order | null');
    assert.equal(mapTypeText('string | null', csharp), 'string?');
    assert.equal(mapTypeText('string | number', java), 'Object', 'a union has no Java spelling');
    assert.equal(mapTypeText('int[]', ts), 'number[]');
    assert.equal(mapTypeText('Money', java), 'Money', 'unknown names pass through');
    assert.equal(renderType('A | B', 'many', ts), '(A | B)[]');
});

test('sameType: whether a declaration already says what the model says', () => {
    const same = (lang, model, text) => sameType(model, typeShape(text, lang), lang);
    assert.ok(same(java, { type: 'String', card: 'one' }, 'String'));
    assert.ok(same(csharp, { type: 'String', card: 'one' }, 'string'), 'the mapped spelling counts');
    assert.ok(same(ts, { type: 'int', card: 'one' }, 'number'));
    assert.ok(same(java, { type: 'Item', card: 'many' }, 'Set<Item>'), 'any collection satisfies [*]');
    assert.ok(same(java, { type: 'int', card: 'many' }, 'List<Integer>'), 'boxed element type');
    assert.ok(same(java, { type: 'String', card: 'optional' }, 'String'), 'Java has no spelling for 0..1');
    assert.ok(same(java, { type: 'int', card: 'optional' }, 'int'), 'int and Integer are not told apart');
    assert.ok(same(csharp, { type: 'Payment', card: 'optional' }, 'Payment?'));
    assert.ok(same(java, { type: '', card: 'one' }, 'Whatever'), 'a model without a type contradicts nothing');
    assert.ok(same(java, { type: 'List<Order>', card: 'one' }, 'List<Order>'), 'a generic written out in the model');
    assert.equal(same(java, { type: 'String', card: 'one' }, 'int'), false);
    assert.equal(same(java, { type: 'Item', card: 'one' }, 'List<Item>'), false);
    assert.equal(same(csharp, { type: 'Payment', card: 'one' }, 'Payment?'), false);
    assert.equal(same(ts, { type: 'Item', card: 'many' }, 'Item'), false);
    assert.equal(same(java, { type: '', card: 'many' }, 'String'), false, 'the multiplicity still counts without a type');
    assert.ok(isVoid('', java) && isVoid('void', ts) && !isVoid('int', java));
});
