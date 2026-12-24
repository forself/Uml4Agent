// The schema checker: a schema that says something the checker does not do is not used at all, and every rule it does
// know stops what it is written to stop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateAgainstSchema, schemaProblems, assertSchema, SchemaError, SCHEMA_RULES } from '../../src/frontend/uml/model/mini-schema.js';
import { shapeSchema, stencilSchema, validateShape, validateStencil } from '../../src/frontend/uml/model/stencil.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { checkDocument } from '../../src/frontend/studio/document-check.js';
import { schema, rules, notation, defaults, sample, root } from './helpers.mjs';

const fits = (rule, value) => validateAgainstSchema(rule, value).valid;
const problems = (rule) => schemaProblems(rule).map(({ path: at, message }) => `${at} ${message}`);
const refused = (rule, expected, message) => {
    assert.throws(() => validateAgainstSchema(rule, null), (error) => {
        assert.ok(error instanceof SchemaError, `${message || ''} ${error}`);
        assert.match(error.message, expected, message);
        return true;
    }, message);
};
/** A keyword as part of a regular expression. */
const quoted = (key) => key.replace(/\$/g, '\\$');
const problemsOfLongName = () => schemaProblems({ type: 'object', properties: { ['p'.repeat(100000)]: { ['k'.repeat(100000)]: 1 } } });
/** Every place in a schema where a schema stands, found without the checker's own list of keywords. */
function schemasIn(node, at = '#', out = []) {
    if (node === null || typeof node !== 'object' || Array.isArray(node)) return out;
    out.push([at, node]);
    for (const key of ['properties', '$defs']) for (const [name, inner] of Object.entries(node[key] || {})) schemasIn(inner, `${at}/${key}/${name}`, out);
    for (const key of ['items', 'additionalProperties', 'propertyNames', 'not']) schemasIn(node[key], `${at}/${key}`, out);
    for (const key of ['allOf', 'anyOf', 'oneOf']) (node[key] || []).forEach((inner, i) => schemasIn(inner, `${at}/${key}/${i}`, out));
    return out;
}

/* ───────────────────────── the schemas that are shipped ───────────────────────── */

test('the document schema, and the schemas of shapes and stencils made from it, use nothing the checker does not know', () => {
    assert.deepEqual(schemaProblems(schema), []);
    // (these two take all definitions over and need only some of them)
    for (const made of [shapeSchema(schema), stencilSchema(schema)]) assert.deepEqual(schemaProblems(made).filter(({ message }) => message !== 'a definition nothing leads to'), []);
    assert.ok(shapeSchema(schema) === shapeSchema(schema) && stencilSchema(schema) === stencilSchema(schema), 'made once, not for every shape');
    assert.ok(schemasIn(schema).length > 300);
});

test('no name stands twice in one place of the schema file: the first of two rules would be gone before anybody sees it', () => {
    const text = readFileSync(path.join(root, 'src/frontend/uml/model/uml-document.schema.json'), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(text, `${JSON.stringify(JSON.parse(text), null, 2)}\n`);
});

test('an unknown keyword anywhere in the document schema is found, also where no document leads to', () => {
    const count = schemasIn(schema).length;
    for (let i = 0; i < count; i += 1) {
        const changed = structuredClone(schema);
        const [at, node] = schemasIn(changed)[i];
        node.maxlength = 3;
        assert.deepEqual(problems(changed), [`${at.slice(1)} unknown keyword "maxlength"`], at);
    }
    const unused = structuredClone(schema);
    unused.$defs.nobodyUsesThis = { type: 'string', format: 'uri' };
    refused(unused, /#\/\$defs\/nobodyUsesThis: unknown keyword "format"/);
});

/* ───────────────────────── what is no schema here ───────────────────────── */

test('every other keyword of JSON Schema is refused, and so is a misspelled one', () => {
    const others = {
        if: { type: 'string' }, then: { minLength: 1 }, else: false, dependentRequired: { a: ['b'] }, dependentSchemas: { a: {} }, dependencies: { a: ['b'] },
        prefixItems: [{}], additionalItems: false, contains: {}, minContains: 1, maxContains: 1, patternProperties: { '^x': {} }, unevaluatedItems: false, unevaluatedProperties: false,
        multipleOf: 2, minProperties: 1, maxProperties: 1, format: 'email', contentEncoding: 'base64', contentMediaType: 'text/plain', contentSchema: {},
        $anchor: 'a', $dynamicAnchor: 'a', $dynamicRef: '#a', $recursiveRef: '#', $vocabulary: {}, definitions: {}, id: 'x', default: 1, examples: [1], deprecated: true, readOnly: true, writeOnly: true,
        Type: 'string', minlength: 1, require: ['a'], additionalproperties: false, '': 1, ' type': 'string', constructor: 1, toString: 1, hasOwnProperty: 1,
    };
    for (const [key, value] of Object.entries(others)) {
        refused({ type: 'object', [key]: value }, new RegExp(`unknown keyword "${quoted(key)}"`), key);
        refused({ type: 'object', properties: { a: { anyOf: [{ type: 'null' }, { [key]: value }] } } }, /#\/properties\/a\/anyOf\/1: unknown keyword/, key);
    }
    refused(JSON.parse('{"type":"object","__proto__":{"required":["a"]}}'), /unknown keyword "__proto__"/);
});

test('a condition beside a $ref is refused; a description, and the definitions it leads to, may stand there', () => {
    const $defs = { name: { type: 'string' } };
    for (const [key, value] of Object.entries({ type: 'string', maxLength: 3, enum: ['a'], const: 'a', allOf: [{ maxLength: 3 }], not: {}, properties: {}, required: ['a'], pattern: 'a' })) {
        refused({ type: 'object', $defs, properties: { a: { $ref: '#/$defs/name', [key]: value } } }, new RegExp(`#/properties/a: "${key}" beside "\\$ref"`), key);
    }
    assert.deepEqual(problems({ $defs, $ref: '#/$defs/name', title: 't', description: 'd', $comment: 'c' }), []);
    const both = { $defs, allOf: [{ $ref: '#/$defs/name' }, { maxLength: 3 }] };
    assert.deepEqual([fits(both, 'abc'), fits(both, 'abcd'), fits(both, 1)], [true, false, false]);
    refused({ $defs, allOf: [{ $ref: '#/$defs/name' }, { maximum: 3 }] }, /#\/allOf\/1: "maximum" has no effect on type string/, 'put into an allOf it still has to be about the same type');
});

test('a $ref leads to a definition of the same file, by its own name only', () => {
    const leading = ($ref) => ({ type: 'object', $defs: { name: { type: 'string', enum: ['a'] }, 'a/b~c': { type: 'null' } }, properties: { a: { $ref } } });
    for (const $ref of ['#/$defs/toString', '#/$defs/__proto__', '#/$defs/constructor', '#/$defs/gone', '#/$defs', '#/properties', '#/$defs/name/enum', '#/$defs/name/enum/0', '#/$defs/name/type',
        '#name', '', '/', '#/', '#//', 'name', 'other.json', 'other.json#/$defs/name', 'https://example.invalid/schema', '#/$defs/name/', '#/%24defs/name', '#/$defs/a/b~c', '#/$defs/a%2Fb~0c',
        '#', '#/properties/b', '#/$defs/name/anyOf/0']) {
        refused({ ...leading($ref), additionalProperties: true }, /#\/properties\/a: "\$ref" leads to no definition/, $ref);
    }
    for (const $ref of [1, null, {}, ['#'], true]) refused(leading($ref), /"\$ref" must be a text/, JSON.stringify($ref));
    assert.deepEqual([fits(leading('#/$defs/name'), { a: 'a' }), fits(leading('#/$defs/name'), { a: 'b' })], [true, false]);
    assert.deepEqual([fits(leading('#/$defs/a~1b~0c'), { a: null }), fits(leading('#/$defs/a~1b~0c'), { a: 1 })], [true, false]);
    // the definitions stand on their own: the schemas of shapes and stencils use them without the rest of the document schema
    refused({ type: 'object', $defs: { a: { type: 'array', items: { $ref: '#/properties/b' } } }, properties: { b: { type: 'null' } } }, /#\/\$defs\/a\/items: "\$ref" leads to no definition/);
    refused({ type: 'object', properties: { a: { type: 'object', $defs: { b: { type: 'null' } } } } }, /#\/properties\/a: "\$defs" belongs at the top/);
});

test('a value that is no such rule is refused', () => {
    const wrong = {
        type: ['strin', '', 1, null, [], ['string', 'string'], ['string', 'text'], {}, 'String', undefined], const: [undefined, Infinity, { a: [NaN] }], enum: [[], 'a', {}, null, [1, Infinity]],
        minLength: [-1, 1.5, '3', null, NaN, Infinity], maxLength: [-1, '3'], minItems: ['1', -1], maxItems: [2.5, true], minimum: ['0', null, NaN, Infinity], maximum: ['0'],
        exclusiveMinimum: [true, '0'], exclusiveMaximum: [false], uniqueItems: ['true', 1, null], pattern: ['(', '[a', 1, null, '\\_'], required: ['name', [1], ['a', 'a'], {}, null, []],
        properties: [[], 'a', null, 1, new Map([['a', {}]])], $defs: [[], null, 'a'],
        allOf: [[], {}, null, true], anyOf: [[], {}], oneOf: [[], {}], $schema: ['http://json-schema.org/draft-07/schema#', '', 1], $id: [1, null], title: [1], description: [{}], $comment: [null],
    };
    for (const [key, values] of Object.entries(wrong)) for (const value of values) refused({ minimum: 0, [key]: value }, new RegExp(`"${quoted(key)}" must be `), `${key}: ${JSON.stringify(value)}`);
    assert.deepEqual(problems({ type: 'number', maximum: Infinity, not: { const: [NaN] } }), [' "maximum" must be a number, not Infinity', '/not "const" must be a JSON value, not [null]']);
    const cyclic = {};
    cyclic.a = cyclic;
    refused({ const: cyclic }, /"const" must be a JSON value, not a value that is no JSON/);
    // the same for what stands where a schema has to be
    for (const value of [null, 'string', 1, [], [{}], new Map(), new Date()]) {
        for (const key of ['items', 'additionalProperties', 'propertyNames', 'not']) assert.deepEqual(problems({ type: ['array', 'object'], [key]: value }).map((line) => line.split(',')[0]), [`/${key} must be a schema (an object`], key);
        refused({ type: 'object', properties: { a: value } }, /#\/properties\/a: must be a schema/);
        refused({ $defs: { a: value }, type: 'object' }, /#\/\$defs\/a: must be a schema/);
        refused({ anyOf: [{ type: 'null' }, value] }, /#\/anyOf\/1: must be a schema/);
        refused(value, /must be a schema/);
    }
    // a pattern that every text fits: most of all one whose end was forgotten
    for (const pattern of ['', '^', '^[a-z]*', '[a-z]*', '.*', '^(ab)?', 'a|']) refused({ type: 'string', pattern }, /"pattern" must be a regular expression that does not fit every text/, pattern);
    for (const pattern of ['^[a-z]*$', '^(?!x)', '^(?=a|b)', '\\b', '(?<!a)$', '[a-z]+']) assert.deepEqual(problems({ type: 'string', pattern }), [], pattern);
    const dialect = 'https://json-schema.org/draft/2020-12/schema';
    assert.deepEqual(problems({ type: 'object', $id: 'x', $schema: dialect }), []);
    assert.deepEqual(problems({ type: 'object', properties: { a: { type: 'null', $id: 'x' }, b: { type: 'null', $schema: dialect } } }), ['/properties/a "$id" belongs at the top of the schema', '/properties/b "$schema" belongs at the top of the schema']);
});

test('a rule that stops nothing is refused: about another type, or about a type nobody names', () => {
    const about = {
        string: { minLength: 1, maxLength: 1, pattern: 'a' }, number: { minimum: 1, maximum: 1, exclusiveMinimum: 1, exclusiveMaximum: 1 },
        array: { items: { type: 'null' }, minItems: 1, maxItems: 1, uniqueItems: true }, object: { properties: { a: true }, required: ['a'], additionalProperties: { type: 'null' }, propertyNames: { maxLength: 1 } },
    };
    const values = { string: 'text', number: 1.5, integer: 2, array: [], object: {}, boolean: true, null: null };
    for (const [type, rules] of Object.entries(about)) {
        for (const [key, value] of Object.entries(rules)) {
            const none = (rule, at = '') => assert.deepEqual(problems(rule), [`${at} "${key}" has no effect on type ${other}`], JSON.stringify(rule));
            const rule = { [key]: value };
            let other;
            for (other of Object.keys(values).filter((name) => name !== type && !(type === 'number' && name === 'integer'))) {
                none({ type: other, ...rule });
                none({ type: [other], allOf: [rule] }, '/allOf/0');
                none({ allOf: [{ type: other }, rule] }, '/allOf/1');
                none({ type: other, not: rule }, '/not');
                none({ type: other, anyOf: [{ const: values[other] }, rule] }, '/anyOf/1');
                none({ enum: [values[other]], oneOf: [rule] }, '/oneOf/0');
                none({ $defs: { other: { type: other } }, allOf: [{ $ref: '#/$defs/other' }, { allOf: [rule] }] }, '/allOf/1/allOf/0');
                none({ type: 'array', items: { anyOf: [{ type: other }], ...rule } }, '/items');
            }
            for (const [untyped, at] of [[rule, ''], [{ type: 'object', properties: { a: rule } }, '/properties/a'], [{ anyOf: [{ type: 'null' }, rule] }, '/anyOf/1'], [{ $defs: { a: rule }, type: 'array', items: { $ref: '#/$defs/a' } }, '/$defs/a']]) {
                assert.deepEqual(problems(untyped), [`${at} "${key}" is about type ${type}, and the schema does not say itself that the value is of that type (add "type", also when it stands elsewhere)`]);
            }
            for (const good of [{ type, ...rule }, { type: [type, 'null'], ...rule }, { type, not: rule }, { allOf: [rule, { type }] }, { enum: [null, values[type]], ...rule }, { const: values[type], ...rule }, { oneOf: [{ type: 'null' }, { type }], ...rule }, { type, allOf: [true, rule] }, { $defs: { t: { type } }, allOf: [{ $ref: '#/$defs/t' }, { oneOf: [rule] }] }]) assert.deepEqual(problems(good), [], JSON.stringify(good));
        }
    }
    assert.deepEqual([problems({ type: 'integer', minimum: 3 }), problems({ type: 'number', enum: [1, 2] }), problems({ enum: [1, 'a'], maxLength: 5 })], [[], [], []]);
    assert.deepEqual(problems({ type: ['string', 'null'], required: ['a'] }), [' "required" has no effect on type null or string']);
    assert.deepEqual(problems({ type: 'object', propertyNames: { maximum: 3 } }), ['/propertyNames "maximum" has no effect on type string'], 'a name is always a text');
    // types that exclude each other
    assert.deepEqual(problems({ type: 'string', not: { type: 'array', maxItems: 3 } }), ['/not no value fits: type array is not possible here']);
    assert.deepEqual(problems({ $defs: { t: { type: 'string' } }, type: 'array', items: { allOf: [{ $ref: '#/$defs/t' }, { type: 'number' }] } }), ['/items no value fits: the types asked for exclude each other']);
});

test('a schema that says nothing is refused; true says that anything is meant', () => {
    for (const empty of [{}, { $defs: { a: { type: 'string' } } }, { title: 'x', description: 'y' }]) refused(empty, /#: has no rule, so every value fits/);
    for (const bare of [true, false]) assert.deepEqual(problems(bare), [' must be an object with at least one rule, not true or false']);
    assert.deepEqual(problems({ type: 'object', properties: { a: {}, b: { description: 'anything' }, c: true } }).map((line) => line.slice(0, 26)), ['/properties/a has no rule,', '/properties/b has no rule,']);
});

test('a keyword one level too deep, where it is the name of a property, is refused', () => {
    const deep = (name) => `/properties "${name}" is a keyword and cannot be a property: it belongs beside "properties", not into it`;
    for (const name of ['additionalProperties', 'items', 'propertyNames', 'not', 'uniqueItems']) for (const value of [false, true, { type: 'string' }]) assert.deepEqual(problems({ type: 'object', properties: { a: { type: 'string' }, [name]: value } }), [deep(name)]);
    assert.deepEqual(problems({ type: 'array', items: { type: 'object', properties: { oneOf: { type: 'null' } } } }), [`/items${deep('oneOf')}`]);
    // (the others have values that are no schemas, so that a mistake is noticed anyway)
    assert.deepEqual(problems({ type: 'object', properties: { title: true, type: { type: 'string' }, required: { type: 'boolean' }, properties: { type: 'array' }, 'a/items': true } }), [], 'properties may have such names');
});

test('a rule about a property the object cannot have is refused: most of all a condition with a misspelled name', () => {
    const step = (condition) => ({ type: 'object', properties: { op: { enum: ['text', 'path'] }, text: { type: 'string' } }, additionalProperties: false, ...condition });
    const cannot = (at, name) => `${at} the object cannot have a property "${name}" ("additionalProperties" is false, and "properties" does not name it)`;
    assert.deepEqual(problems(step({ anyOf: [{ properties: { op: { const: 'path' } } }, { required: ['text'] }] })), []);
    assert.deepEqual(problems(step({ anyOf: [{ properties: { opp: { const: 'path' } } }, { required: ['text'] }] })), [cannot('/anyOf/0', 'opp')]);
    assert.deepEqual(problems(step({ not: { required: ['text', 'dd'] } })), [cannot('/not', 'dd')]);
    assert.deepEqual(problems(step({ required: ['tekst'] })), [cannot('', 'tekst')]);
    assert.deepEqual(problems(step({ oneOf: [{ allOf: [{ required: ['tekst'] }] }, { required: ['op'] }] })), [cannot('/oneOf/0/allOf/0', 'tekst')]);
    // told by a schema beside it, and through a $ref
    assert.deepEqual(problems({ $defs: { step: step({}) }, allOf: [{ $ref: '#/$defs/step' }, { required: ['op', 'tekst'] }] }), [cannot('/allOf/1', 'tekst')]);
    assert.deepEqual(problems({ allOf: [step({}), { type: 'object', properties: { op: true, more: true }, additionalProperties: false }], required: ['text'] }), [cannot('', 'text'), cannot('/allOf/0', 'text'), cannot('/allOf/1', 'more')]);
    // inside a property it is about another object, and without "additionalProperties": false any name is possible
    assert.deepEqual(problems({ type: 'object', properties: { a: { type: 'object', required: ['b'] } }, additionalProperties: false }), []);
    assert.deepEqual(problems({ type: 'object', properties: { a: true }, additionalProperties: { type: 'null' }, not: { required: ['b'] } }), []);
});

test('a schema in an anyOf that lets everything through is refused: the others would stop nothing', () => {
    const adds = (i) => `/anyOf/${i} adds nothing: the "anyOf" has another schema that lets all its values through`;
    const $defs = { text: { type: 'string', description: 'any text' }, colour: { type: 'string', pattern: '^#' } };
    assert.deepEqual(problems({ type: 'number', anyOf: [{ maximum: 10 }, true] }), [adds(0), '/anyOf/1 lets every value through, so the "anyOf" stops nothing']);
    assert.deepEqual(problems({ type: 'number', anyOf: [{ maximum: 10 }, { type: 'number' }] }), [adds(0)]);
    assert.deepEqual(problems({ $defs, anyOf: [{ $ref: '#/$defs/colour' }, { $ref: '#/$defs/text' }] }), [adds(0)]);
    assert.deepEqual(problems({ anyOf: [{ type: 'string' }, { type: ['string', 'null'], maxLength: 3 }, { type: 'null' }] }), [adds(1)], 'two together');
    assert.deepEqual(problems({ anyOf: [{ type: 'null' }, { type: 'null' }] }), [adds(0), adds(1)]);
    for (const good of [{ anyOf: [{ type: 'string', pattern: '^#' }, { type: 'null' }] }, { anyOf: [{ type: ['string', 'null'], maxLength: 3 }, { type: 'null' }] }, { type: 'number', anyOf: [{ maximum: 1 }, { type: 'integer' }] }]) assert.deepEqual(problems(good), [], JSON.stringify(good));
});

test('a definition nothing leads to is a problem of a schema file: it is what a $ref to the wrong definition leaves behind', () => {
    const file = { type: 'object', properties: { kind: { $ref: '#/$defs/kind' }, name: { $ref: '#/$defs/name' } }, $defs: { kind: { enum: ['a', 'b'] }, name: { type: 'string' } } };
    assert.deepEqual(problems(file), []);
    const wrong = structuredClone(file);
    wrong.properties.kind.$ref = '#/$defs/name';
    assert.deepEqual(problems(wrong), ['/$defs/kind a definition nothing leads to']);
    assert.throws(() => assertSchema(wrong, 'file'), /file cannot be used:\n#\/\$defs\/kind: a definition nothing leads to/);
    // one that only leads to itself, or that only an unused one leads to
    assert.deepEqual(problems({ type: 'null', $defs: { a: { type: 'array', items: { $ref: '#/$defs/a' } }, b: { type: 'array', items: { $ref: '#/$defs/c' } }, c: { type: 'null' } } }).length, 3);
    // every definition of the document schema: with the first $ref to it bent to another one
    const names = Object.keys(schema.$defs);
    let bent = 0;
    for (const name of names) {
        const changed = structuredClone(schema);
        const refs = schemasIn(changed).map(([, node]) => node).filter((node) => node.$ref === `#/$defs/${name}`);
        if (refs.length !== 1) continue;
        refs[0].$ref = `#/$defs/${names.find((other) => other !== name)}`;
        assert.ok(schemaProblems(changed).length > 0, name);
        bent += 1;
    }
    assert.ok(bent > 10);
});

test('a schema that leads back to itself without going into the value is refused; one that goes in is not', () => {
    const loops = [
        { $defs: { a: { $ref: '#/$defs/a' } }, $ref: '#/$defs/a' }, { $defs: { a: { allOf: [{ $ref: '#/$defs/a' }] } }, $ref: '#/$defs/a' },
        { $defs: { a: { anyOf: [{ type: 'null' }, { not: { $ref: '#/$defs/a' } }] } }, $ref: '#/$defs/a' },
        { $ref: '#/$defs/a', $defs: { a: { $ref: '#/$defs/b' }, b: { oneOf: [{ type: 'null' }, { $ref: '#/$defs/a' }] } } },
        { type: 'object', $defs: { nobody: { $ref: '#/$defs/nobody' } } }, { type: 'object', $defs: { good: { type: 'null' }, nobody: { $ref: '#/$defs/nobody' } } },
    ];
    for (const loop of loops) refused(loop, /leads back to itself/, JSON.stringify(loop));
    const part = (inside) => ({ $defs: { part: { type: 'object', ...inside } }, $ref: '#/$defs/part' });
    const tree = part({ required: ['name'], properties: { name: { type: 'string' }, parts: { type: 'array', items: { $ref: '#/$defs/part' } } }, additionalProperties: false });
    assert.deepEqual([fits(tree, { name: 'a', parts: [{ name: 'b', parts: [] }] }), fits(tree, { name: 'a', parts: [{ name: 'b', parts: [{}] }] })], [true, false]);
    const map = part({ additionalProperties: { $ref: '#/$defs/part' } });
    assert.deepEqual([fits(map, { a: { b: {} } }), fits(map, { a: { b: 1 } })], [true, false]);
});

test('a schema that is nested too deeply is refused before a call stack ends: how much one holds is up to the browser', () => {
    const deeply = (count, before, inside, after) => JSON.parse(`${before.repeat(count)}${inside}${after.repeat(count)}`);
    const chain = (count, link) => ({ $defs: Object.fromEntries(Array.from({ length: count }, (_, i) => [`d${i}`, i + 1 < count ? link(`#/$defs/d${i + 1}`) : { type: 'null' }])), $ref: '#/$defs/d0' });
    for (const count of [101, 50000]) {
        for (const [before, after] of [['{"type":"array","items":', '}'], ['{"not":', '}'], ['{"type":"null","anyOf":[', ']}']]) refused(deeply(count, before, '{"type":"null"}', after), /is nested too deeply/, `${count} ${before}`);
        refused({ const: deeply(count, '[', '1', ']') }, /"const" must be a JSON value/);
        refused({ type: 'string', maxLength: deeply(count, '[', '1', ']') }, /"maxLength" must be a whole number/);
    }
    refused(chain(20000, ($ref) => ({ $ref })), /is nested too deeply \(at most 100 schemas that look at the same value\)/);
    // going into the value it may be as long as anybody likes, and many ways to the same definition are one
    assert.equal(fits(chain(20000, ($ref) => ({ type: 'array', items: { $ref } })), [[[]]]), true);
    assert.equal(fits(chain(45, ($ref) => ({ type: 'null', allOf: [{ $ref }] })), null), true);
    assert.deepEqual(problems(chain(90, ($ref) => ({ type: 'array', anyOf: [{ items: { $ref } }, { minItems: 2, items: { $ref } }] }))), []);

});

/* ───────────────────────── what follows from it ───────────────────────── */

test('a schema is looked through before the value, whatever the value is, and every time', () => {
    const late = { type: 'object', properties: { a: { type: 'object', properties: { b: { format: 'x' } } } } };
    for (const value of [undefined, null, 1, {}, { a: 1 }, { a: {} }]) for (let i = 0; i < 2; i += 1) assert.throws(() => validateAgainstSchema(late, value), SchemaError);
    const long = new SchemaError('x', problemsOfLongName()).message;
    assert.ok(long.length < 400, 'a page can show it');
    assert.match(long, /^x cannot be used:\n#\/properties\/p+…p+: unknown keyword "k+…$/, 'and what is wrong is in it');
    assert.throws(() => assertSchema({ type: 'object', a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, i: 9, j: 10 }, 'my.schema.json'), (error) => /^my\.schema\.json cannot be used:\n#: unknown keyword "a"/.test(error.message) && error.message.endsWith('… 2 more') && error.problems.length === 10);
});

test('what was checked is what is applied: a schema in use cannot be changed any more', () => {
    const own = { type: 'object', properties: { a: { type: 'string', enum: ['x'] } } };
    assert.equal(assertSchema(own, 'own'), own);
    assert.throws(() => { own.properties.a.enum.push('y'); }, TypeError);
    assert.throws(() => { own.properties.a.format = 'x'; }, TypeError);
    assert.throws(() => { own.if = {}; }, TypeError);
    assert.throws(() => { delete own.properties.a; }, TypeError);
    const bad = { type: 'object', format: 'x' };
    assert.throws(() => assertSchema(bad, 'bad'), SchemaError);
    delete bad.format;
    assert.equal(assertSchema(bad, 'bad'), bad, 'one that was refused can be put right');
    const extra = { type: 'object', $defs: { a: { type: 'null' } } };
    assert.throws(() => assertSchema(extra, 'extra'), SchemaError);
    delete extra.$defs.a;
    assert.equal(assertSchema(extra, 'extra'), extra);
    const looked = { type: 'object' };
    schemaProblems(looked);
    assert.equal(Object.isFrozen(looked), false, 'looking for problems changes nothing');
});

test('documents, shapes and tables are not judged by a broken schema', () => {
    const broken = structuredClone(schema);
    broken.$defs.shapeOp.if = { properties: { op: { const: 'rect' } } };
    assert.throws(() => validateDocument(sample('class-diagram'), { schema: broken, rules }), SchemaError);
    const named = (error) => error instanceof SchemaError && error.message.startsWith('uml-document.schema.json cannot be used:');
    assert.throws(() => validateShape({ id: 's', w: 1, h: 1, ops: [{ op: 'rect', x: 0, y: 0, w: 1, h: 1 }] }, { schema: broken }), named);
    assert.throws(() => validateStencil({ format: 'uml4agent-stencil', shapes: [] }, { schema: broken }), named);
    assert.deepEqual(validateTables({ schema: broken, rules, notation, defaults }), ['uml-document.schema.json: #/$defs/shapeOp: unknown keyword "if"']);
    // and the document is not to blame, whatever is wrong with it
    for (const doc of [sample('class-diagram'), { model: 5 }]) assert.throws(() => checkDocument(doc, { schema: broken, rules, notation }), SchemaError);
});

test('add-kinds refuses a property with a rule nobody applies before it writes anything', () => {
    // in a copy, and without --dry: what is written, or not, is the point
    const dir = mkdtempSync(path.join(tmpdir(), 'uml4agent-'));
    try {
        for (const part of ['package.json', 'scripts/add-kinds.mjs', 'src/frontend/uml', 'src/frontend/studio']) cpSync(path.join(root, part), path.join(dir, part), { recursive: true });
        const tables = ['uml/model/uml-document.schema.json', 'uml/model/diagram-rules.json', 'uml/model/element-defaults.json', 'studio/uml-element-forms.json', 'uml/notation/legends.json', 'studio/locale.js'];
        const contents = () => tables.map((name) => readFileSync(path.join(dir, 'src/frontend', name), 'utf8'));
        const run = (definition) => {
            const file = path.join(dir, 'spec.json');
            writeFileSync(file, JSON.stringify({ schema: { element: { berthCode: definition } }, set: { rules: [[['berths'], [1]]] } }));
            return spawnSync(process.execPath, [path.join(dir, 'scripts/add-kinds.mjs'), file], { encoding: 'utf8' });
        };
        const before = contents();
        const wrong = run({ type: 'string', format: 'berth' });
        assert.notEqual(wrong.status, 0);
        assert.match(wrong.stderr, /#\/\$defs\/element\/properties\/berthCode: unknown keyword "format"/);
        assert.notEqual(run({ $ref: '#/properties/style' }).status, 0, 'a definition that leads out of the definitions');
        assert.deepEqual(contents(), before);
        // a rule that stands twice: written anew, the file would have lost the first one, and nobody could find it any more
        const file = path.join(dir, 'src/frontend', tables[0]);
        writeFileSync(file, before[0].replace('"maxLength": 512', '"maxLength": 512, "maxLength": 100000'));
        const twice = run({ type: 'string', maxLength: 8 });
        assert.deepEqual([twice.status === 0, /has a name twice/.test(twice.stderr), readFileSync(file, 'utf8').includes('"maxLength": 512, "maxLength": 100000')], [false, true, true]);
        writeFileSync(file, before[0]);
        const right = run({ type: 'string', maxLength: 8 });
        assert.equal(right.status, 0, right.stderr);
        assert.deepEqual(contents().map((text, i) => text !== before[i]), [true, true, false, false, false, false]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ───────────────────────── the rules themselves ───────────────────────── */

test('every rule the checker knows stops something', () => {
    const $defs = { short: { type: 'string', maxLength: 2 } };
    const cases = {
        $ref: [{ $defs, $ref: '#/$defs/short' }, 'ab', 'abc'],
        type: [{ type: ['integer', 'null'] }, 3, 3.5],
        const: [{ const: { a: [1, null] } }, { a: [1, null] }, { a: [1] }],
        enum: [{ enum: ['a', 1, null] }, null, '1'],
        allOf: [{ type: 'number', allOf: [{ minimum: 1 }, { maximum: 3 }] }, 2, 4],
        anyOf: [{ anyOf: [{ type: 'null' }, { type: 'string', minLength: 2 }] }, 'ab', 'a'],
        oneOf: [{ type: 'number', oneOf: [{ minimum: 2 }, { maximum: 3 }] }, 5, 2.5],
        not: [{ not: { type: 'string' } }, 1, 'a'],
        minLength: [{ type: 'string', minLength: 2 }, 'ab', 'a'],
        maxLength: [{ type: 'string', maxLength: 2 }, 'ab', 'abc'],
        pattern: [{ type: 'string', pattern: '^a+$' }, 'aa', 'ab'],
        minimum: [{ type: 'number', minimum: 0 }, 0, -1],
        maximum: [{ type: 'number', maximum: 0 }, 0, 0.5],
        exclusiveMinimum: [{ type: 'number', exclusiveMinimum: 0 }, 0.5, 0],
        exclusiveMaximum: [{ type: 'number', exclusiveMaximum: 0 }, -1, 0],
        items: [{ type: 'array', items: { type: 'string' } }, ['a'], ['a', 1]],
        minItems: [{ type: 'array', minItems: 1 }, [1], []],
        maxItems: [{ type: 'array', maxItems: 1 }, [1], [1, 2]],
        uniqueItems: [{ type: 'array', uniqueItems: true }, [{ a: 1, b: 2 }, { a: 1 }], [{ a: 1, b: 2 }, { b: 2, a: 1 }]],
        properties: [{ type: 'object', properties: { a: { type: 'string' } } }, { a: 'x', b: 1 }, { a: 1 }],
        required: [{ type: 'object', required: ['a'] }, { a: null }, { b: 1 }],
        additionalProperties: [{ type: 'object', properties: { a: true }, additionalProperties: false }, { a: 1 }, { a: 1, b: 1 }],
        propertyNames: [{ type: 'object', propertyNames: { maxLength: 1 } }, { a: 1 }, { ab: 1 }],
    };
    assert.deepEqual(Object.keys(cases).sort(), [...SCHEMA_RULES].sort());
    for (const [name, [rule, good, bad]] of Object.entries(cases)) assert.deepEqual([fits(rule, good), fits(rule, bad)], [true, false], name);
    assert.equal(fits({ type: 'object', required: ['toString'] }, {}), false, 'a property has to be the object\'s own');
    assert.equal(fits({ type: 'object', properties: { a: true }, additionalProperties: false }, { toString: 1 }), false);
    assert.equal(fits({ type: 'object', additionalProperties: { type: 'string' } }, { a: 1 }), false);
    assert.deepEqual([fits({ type: 'object', properties: { a: false } }, { b: 1 }), fits({ type: 'object', properties: { a: false } }, { a: 1 }), fits({ type: 'array', items: false }, []), fits({ type: 'array', items: false }, [1])], [true, false, true, false], 'false forbids');
    assert.deepEqual([[1, 1], [1, 2, 1], [[1, 12], [11, 2]]].map((list) => [false, true].map((uniqueItems) => fits({ type: 'array', uniqueItems }, list))), [[true, false], [true, false], [true, true]]);
    assert.deepEqual([fits({ const: [1, 12] }, [11, 2]), fits({ const: { a: [{ x: 1, y: 2 }] } }, { a: [{ y: 2, x: 1 }] })], [false, true]);
    assert.deepEqual([1, null, 'a'].map((value) => fits({ type: ['integer', 'null'] }, value)), [true, true, false]);
    assert.deepEqual([fits({ enum: [{ a: [1], b: null }] }, { b: null, a: [1] }), fits({ enum: [{ a: [1], b: null }] }, { a: [1] })], [true, false]);
    assert.deepEqual(validateAgainstSchema({ type: 'string', maxLength: 2, enum: ['a'] }, 12345).errors, [{ path: '', message: 'expected type string, got integer' }], 'of another type: that is all there is to say');
    assert.deepEqual(validateAgainstSchema({ type: 'object', additionalProperties: { type: 'string' } }, { 'a/b~c': 1, 'd//e~~': 1 }).errors.map((error) => error.path), ['/a~1b~0c', '/d~1~1e~0~0'], 'a JSON pointer');
});

test('a condition is written with oneOf or anyOf: a kind and what belongs to it', () => {
    const step = {
        type: 'object', required: ['op'],
        oneOf: [
            { properties: { op: { const: 'text' }, text: { type: 'string' } }, required: ['text'] },
            { properties: { op: { const: 'path' }, d: { type: 'string', pattern: '^[Mm]' } }, required: ['d'] },
        ],
    };
    assert.deepEqual([{ op: 'text', text: 'a' }, { op: 'path', d: 'M 0 0' }, { op: 'text' }, { op: 'path', d: 'L 0 0' }, { op: 'other', text: 'a', d: 'M' }].map((value) => fits(step, value)), [true, true, false, false, false]);
});

test('names that would reach into the prototype of an object are reported, and never make a value fit', () => {
    for (const key of ['__proto__', 'constructor', 'prototype']) {
        const value = JSON.parse(`{"a":{"${key}":1}}`);
        assert.deepEqual(validateAgainstSchema({ type: 'object', properties: { a: { type: 'object' } } }, value).errors, [{ path: `/a/${key}`, message: 'unsafe key' }]);
        assert.equal(fits({ anyOf: [{ type: 'object', properties: { a: { type: 'object' } } }] }, value), false, key);
        // an error inside a "not" is what makes a value fit: this must not be one
        assert.equal(fits({ not: { type: 'object', properties: { a: { type: 'object' } } } }, value), false, key);
        assert.equal(fits({ oneOf: [{ type: 'object' }, { type: 'object', properties: { a: { type: 'object' } } }] }, value), false, key);
    }
});

test('lengths count characters, and a number that is none fits nowhere', () => {
    const [most, least] = [{ type: 'string', maxLength: 2 }, { type: 'string', minLength: 2 }];
    assert.deepEqual([fits(most, '😀😀'), fits(most, '😀😀😀'), fits(least, '😀'), fits(least, '😀😀')], [true, false, false, true]);
    for (const number of [NaN, Infinity, -Infinity]) {
        assert.deepEqual(validateAgainstSchema({ type: 'number' }, number).errors, [{ path: '', message: `expected type number, got ${number}` }]);
        assert.deepEqual([fits({ const: null }, number), fits({ enum: [null, 'null'] }, number), fits({ type: 'array', uniqueItems: true }, [null, number])], [false, false, true], 'and is not null either');
    }
    const doc = sample('class-diagram');
    doc.diagrams[0].nodes[0].x = NaN;
    assert.deepEqual(validateDocument(doc, { schema, rules }).issues.map((issue) => `${issue.path} ${issue.message}`), ['/diagrams/0/nodes/0/x expected type number, got NaN']);
});
