// text-parse.js — the editable text form of members round-trips with the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    parseAttribute, attributeToText, parseAttributes, attributesToText, parseOperation, operationToText, parseOperations, operationsToText,
    parseParameter, parseSlots, slotsToText, parseTransitionLabel, parseInternalTransitions, internalTransitionsToText,
    parseCsv, csvToText, parseList, listToText, parseIdList, parseOperands, operandsToText, parseRegions, regionsToText,
    parseChanges, changesToText, splitTopLevel, parseColumn, columnToText,
} from '../../src/frontend/uml/render/text-parse.js';
import { validateAgainstSchema } from '../../src/frontend/uml/model/mini-schema.js';
import { schema, sample, SAMPLE_NAMES } from './helpers.mjs';

test('attribute syntax: visibility, derived, type, multiplicity, default, properties', () => {
    assert.deepEqual(parseAttribute('- id : int'), { visibility: '-', name: 'id', type: 'int' });
    assert.deepEqual(parseAttribute('+/total : Money [0..1] = 0 {readOnly, ordered}'), {
        visibility: '+', isDerived: true, name: 'total', type: 'Money', multiplicity: '0..1', default: '0', isReadOnly: true, properties: ['ordered'],
    });
    assert.deepEqual(parseAttribute('#count:int=3{static}'), { visibility: '#', name: 'count', type: 'int', default: '3', isStatic: true });
    assert.deepEqual(parseAttribute('items : Map<K, V> [*]'), { name: 'items', type: 'Map<K, V>', multiplicity: '*' });
    assert.deepEqual(parseAttribute('tags : String[]'), { name: 'tags', type: 'String[]' }, 'a non-multiplicity bracket stays in the type');
    assert.deepEqual(parseAttribute('name'), { name: 'name' });
    assert.equal(parseAttribute('   '), null);
    assert.equal(parseAttribute('+ : int'), null, 'an attribute needs a name');
    assert.equal(attributeToText({ visibility: '-', name: 'n', type: 'int', isStatic: true, isReadOnly: true, properties: ['id'] }), '-n : int {static, readOnly, id}');
});

test('operation syntax: parameters with direction / default, return type, flags', () => {
    assert.deepEqual(parseOperation('+ add(item : T)'), { visibility: '+', name: 'add', params: [{ name: 'item', type: 'T' }] });
    assert.deepEqual(parseOperation('+get(index : int = 0, out found : Boolean) : T {query}'), {
        visibility: '+', name: 'get', params: [{ name: 'index', type: 'int', default: '0' }, { direction: 'out', name: 'found', type: 'Boolean' }],
        returnType: 'T', isQuery: true,
    });
    assert.deepEqual(parseOperation('#render() {abstract, static, sealed}'), {
        visibility: '#', name: 'render', params: [], isStatic: true, isAbstract: true, properties: ['sealed'],
    });
    assert.deepEqual(parseOperation('merge(a : Map<K, V>, b : List<Pair<K, V>>) : Map<K, V>').params.map((p) => p.type), ['Map<K, V>', 'List<Pair<K, V>>']);
    assert.deepEqual(parseOperation('close'), { name: 'close', params: [] });
    assert.deepEqual(parseOperation('size : int'), { name: 'size', params: [], returnType: 'int' });
    assert.equal(parseOperation('()'), null);
    assert.deepEqual(parseParameter(': int'), { type: 'int' });
    assert.equal(parseParameter(' '), null);
    assert.equal(operationToText({ visibility: '+', name: 'run', params: [], isStatic: true, isAbstract: true, isQuery: true }), '+run() {static, abstract, query}');
    assert.deepEqual(splitTopLevel('a, f(b, c), d<e, f>'), ['a', 'f(b, c)', 'd<e, f>']);
});

test('members of every sample survive text → model → text and stay schema-valid', () => {
    const attributeSchema = { $defs: schema.$defs, $ref: '#/$defs/attribute' };
    const operationSchema = { $defs: schema.$defs, $ref: '#/$defs/operation' };
    let attributes = 0, operations = 0;
    for (const name of SAMPLE_NAMES) {
        for (const el of sample(name).model.elements) {
            for (const a of el.attributes || []) {
                // an entity (ER) writes its attributes as columns: `PK id : int`
                const text = el.kind === 'entity' ? columnToText(a) : attributeToText(a);
                const parsed = el.kind === 'entity' ? parseColumn(text) : parseAttribute(text);
                assert.deepEqual(parsed, a, `${name} ${el.id}: ${text}`);
                assert.deepEqual(validateAgainstSchema(attributeSchema, parsed).errors, []);
                attributes += 1;
            }
            for (const o of el.operations || []) {
                const text = operationToText(o);
                const parsed = parseOperation(text);
                assert.deepEqual(parsed, { ...o, params: o.params || [] }, `${name} ${el.id}: ${text}`);
                assert.deepEqual(validateAgainstSchema(operationSchema, parsed).errors, []);
                operations += 1;
            }
            if (el.slots) assert.deepEqual(parseSlots(slotsToText(el.slots)), el.slots, `${name} ${el.id} slots`);
            if (el.internalTransitions) {
                assert.deepEqual(parseInternalTransitions(internalTransitionsToText(el.internalTransitions)), el.internalTransitions);
            }
            if (el.operands) assert.deepEqual(parseOperands(operandsToText(el.operands)), el.operands, `${name} ${el.id} operands`);
            if (el.regions) assert.deepEqual(parseRegions(regionsToText(el.regions)), el.regions, `${name} ${el.id} regions`);
            if (el.changes) assert.deepEqual(parseChanges(changesToText(el.changes)), el.changes, `${name} ${el.id} changes`);
        }
    }
    assert.ok(attributes >= 10 && operations >= 5, `samples exercise the parsers (${attributes} attributes, ${operations} operations)`);
});

test('multi-line helpers ignore blank lines', () => {
    assert.deepEqual(parseAttributes('- a : int\n\n  + b : String  \n'), [{ visibility: '-', name: 'a', type: 'int' }, { visibility: '+', name: 'b', type: 'String' }]);
    assert.equal(attributesToText([{ name: 'a' }, { name: 'b', type: 'T' }]), 'a\nb : T');
    assert.deepEqual(parseOperations('+ a()\n+ b()').map((o) => o.name), ['a', 'b']);
    assert.equal(operationsToText([{ name: 'a', params: [] }]), 'a()');
    assert.equal(attributesToText(undefined), '');
});

test('slots, transitions, lists', () => {
    assert.deepEqual(parseSlots('id = 1042\nstatus = "PAID"\nflag'), [{ name: 'id', value: '1042' }, { name: 'status', value: '"PAID"' }, { name: 'flag' }]);
    assert.equal(slotsToText([{ name: 'a', value: '1' }, { name: 'b' }]), 'a = 1\nb');
    assert.deepEqual(parseTransitionLabel('pay [amount > 0] / capture()'), { trigger: 'pay', guard: 'amount > 0', effect: 'capture()' });
    assert.deepEqual(parseTransitionLabel('[else]'), { guard: 'else' });
    assert.deepEqual(parseTransitionLabel('/ log()'), { effect: 'log()' });
    assert.deepEqual(parseTransitionLabel('after(5s)'), { trigger: 'after(5s)' });
    assert.deepEqual(parseTransitionLabel(''), {});
    assert.deepEqual(parseInternalTransitions('tick / count++\n\nreset'), [{ trigger: 'tick', effect: 'count++' }, { trigger: 'reset' }]);
    assert.deepEqual(parseCsv(' a, b ,,c '), ['a', 'b', 'c']);
    assert.equal(csvToText(['a', 'b']), 'a, b');
    assert.deepEqual(parseList('x\n y \n\n'), ['x', 'y']);
    assert.equal(listToText(['x', 'y']), 'x\ny');
    assert.deepEqual(parseIdList('m_1, m_2  m_1 9bad ok-1'), ['m_1', 'm_2', 'ok-1']);
});

test('operands, regions and timing changes', () => {
    assert.deepEqual(parseOperands('[x > 0] m1, m2\n[else] m3\n[empty]\nm4'), [
        { guard: 'x > 0', messages: ['m1', 'm2'] }, { guard: 'else', messages: ['m3'] }, { messages: ['m4'] },
    ]);
    assert.equal(operandsToText([{ guard: 'a', messages: ['m1'] }, { messages: ['m2', 'm3'] }]), '[a] m1\nm2, m3');
    assert.deepEqual(parseRegions('payment: s1, s2\ns3\nempty:'), [{ name: 'payment', members: ['s1', 's2'] }, { members: ['s3'] }, { name: 'empty', members: [] }]);
    assert.equal(regionsToText([{ name: 'r', members: ['a', 'b'] }, { members: ['c'] }]), 'r: a, b\nc');
    assert.deepEqual(parseChanges('9: Done / result\n2: Validating\nbad line\n4.5: Waiting / '), [
        { time: 2, state: 'Validating' }, { time: 4.5, state: 'Waiting' }, { time: 9, state: 'Done', event: 'result' },
    ]);
    assert.equal(changesToText([{ time: 2, state: 'A' }, { time: 3, state: 'B', event: 'e' }]), '2: A\n3: B / e');
});
