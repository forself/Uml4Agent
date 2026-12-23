import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocument, serializeDocument, createIndex, resolveStyle, nextId, createEmptyDocument, DEFAULT_STYLE, isDiagramEditable } from '../../src/frontend/uml/model/document.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { schema, rules, notation, defaults, sample, SAMPLE_NAMES } from './helpers.mjs';

test('notation and rules tables cover every kind in the schema', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
});

test('every sample validates (schema + semantic)', () => {
    for (const name of SAMPLE_NAMES) {
        const { valid, issues } = validateDocument(sample(name), { schema, rules });
        assert.ok(valid, `${name}: ${issues.map((i) => i.message).join('; ')}`);
    }
});

test('serialize → parse round trip is lossless', () => {
    for (const name of SAMPLE_NAMES) {
        const doc = sample(name);
        const again = parseDocument(serializeDocument(doc));
        assert.deepEqual(again, doc, name);
        assert.ok(serializeDocument(doc).endsWith('\n'));
    }
});

test('parseDocument drops prototype-sensitive keys and rejects non-objects', () => {
    const doc = parseDocument('{"a":1,"__proto__":{"polluted":true},"nested":{"constructor":{"x":1},"ok":2}}');
    assert.equal(Object.prototype.hasOwnProperty.call(doc, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(doc.nested, 'constructor'), false);
    assert.equal(doc.nested.ok, 2);
    assert.throws(() => parseDocument('[1,2]'), TypeError);
    assert.throws(() => parseDocument('null'), TypeError);
});

test('semantic validation reports dangling references, duplicates and diagram rule violations', () => {
    const doc = sample('class-diagram');
    doc.model.relations[0].target = 'nope';
    doc.model.elements.push({ id: 'c_order', kind: 'class', name: 'Dup' });
    doc.diagrams[0].nodes.push({ ref: 'c_item', x: 0, y: 0 });
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.equal(valid, false);
    const messages = issues.map((i) => i.message);
    assert.ok(messages.some((m) => m.includes('"nope" is not an element')));
    assert.ok(messages.some((m) => m.includes('duplicate id "c_order"')));
    assert.ok(messages.some((m) => m.includes('shows element "c_item" twice')));
});

test('diagram rules reject element kinds that do not belong to a diagram type', () => {
    const doc = sample('usecase-diagram');
    doc.model.elements.push({ id: 'cls', kind: 'class', name: 'Stray' });
    doc.diagrams[0].nodes.push({ ref: 'cls', x: 10, y: 10 });
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.equal(valid, false);
    assert.ok(issues.some((i) => i.message.includes('may not show element kind "class"')));
});

test('schema validation rejects unknown properties and bad enums', () => {
    const doc = sample('class-diagram');
    doc.model.elements[0].bogus = 1;
    doc.model.relations[0].kind = 'friendship';
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.equal(valid, false);
    assert.ok(issues.some((i) => i.path.endsWith('/bogus')));
    assert.ok(issues.some((i) => i.path.endsWith('/kind')));
});

test('message sanity: null ends only for lost/found, ends must be lifelines', () => {
    const doc = sample('sequence-diagram');
    const m = doc.model.elements.find((e) => e.id === 'm01');
    m.target = null;
    const { issues } = validateDocument(doc, { schema, rules });
    assert.ok(issues.some((i) => i.message.includes('null target but is neither "lost" nor to a gate')));
    // a gate makes the null end legal — and a gate flag on an end that has a lifeline is itself an error
    m.targetGate = true;
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    m.target = 'll_ui';
    assert.ok(validateDocument(doc, { schema, rules }).issues.some((i) => i.message.includes('goes to a gate, so its target must be null')));
});

test('an element that is nested in itself is an error, whatever its kind, and the check itself ends', () => {
    const loopsOf = (elements) => validateDocument({ ...createEmptyDocument({ name: 'x' }), model: { elements, relations: [] } }, { schema, rules }).issues.filter((i) => i.message.includes('nested in itself'));
    const says = (elements) => loopsOf(elements).map((i) => i.message);
    const start = '2026-03-02';
    for (const kind of ['package', 'component', 'node', 'boundary', 'partition', 'region', 'class', 'task', 'topic', 'kanbanColumn', 'entity'].filter((k) => schema.$defs.elementKind.enum.includes(k))) {
        const dates = kind === 'task' ? { start, end: start } : {};
        assert.deepEqual(loopsOf([{ id: 'a', kind, ...dates, members: ['b'] }, { id: 'b', kind, ...dates, members: ['c', 'a'] }, { id: 'c', kind, ...dates }]).map((i) => [i.severity, i.id, i.message]),
            [['error', 'a', 'element "a" is nested in itself: a > b > a']], kind);
    }
    assert.deepEqual(says([{ id: 'a', kind: 'package', members: ['a'] }]), ['element "a" is nested in itself: a > a']);
    // the regions of a state hold elements, too
    const state = (id, ...regions) => ({ id, kind: 'state', regions: regions.map((members) => ({ members })) });
    assert.deepEqual(says([state('s', ['x'], ['t']), state('t', ['u']), { id: 'u', kind: 'state', members: ['s'] }, state('x')]), ['element "s" is nested in itself: s > t > u > s']);
    // every loop is told, and what is only held twice is none
    assert.deepEqual(says(['ab', 'ba', 'cd', 'dc'].map(([id, member]) => ({ id, kind: 'package', members: [member] }))), ['element "a" is nested in itself: a > b > a', 'element "c" is nested in itself: c > d > c']);
    assert.deepEqual(says([{ id: 'a', kind: 'package', members: ['b', 'c'] }, { id: 'b', kind: 'package', members: ['d'] }, { id: 'c', kind: 'package', members: ['d', 'nowhere'] }, { id: 'd', kind: 'package' }]), []);
    // thousands of levels, with and without a loop
    const levels = 20_000;
    const chain = (last) => Array.from({ length: levels }, (_, i) => ({ id: `p${i}`, kind: 'package', members: i + 1 < levels ? [`p${i + 1}`] : last }));
    assert.deepEqual(says(chain([])), []);
    assert.deepEqual(says(chain(['p0'])), ['element "p0" is nested in itself: p0 > p1 > p2 > p3 > p4 > p5 > p6 > p7 > … > p0']);
});

test('createEmptyDocument is valid and editable by default', () => {
    const doc = createEmptyDocument({ name: 'New' });
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.ok(valid, issues.map((i) => i.message).join('; '));
    assert.equal(isDiagramEditable(doc.diagrams[0]), true);
    assert.equal(isDiagramEditable({ editable: false }), false);
});

test('createIndex, resolveStyle and nextId', () => {
    const doc = sample('class-diagram');
    const index = createIndex(doc);
    assert.equal(index.elements.size, 9);
    assert.equal(index.relations.size, 8);
    assert.equal(index.diagrams.size, 1);
    const style = resolveStyle({ fontSize: 14 }, { stroke: '--cl-primary', fill: null });
    assert.equal(style.fontSize, 14);
    assert.equal(style.stroke, '--cl-primary');
    assert.equal(style.fill, DEFAULT_STYLE.fill);
    assert.equal(nextId(doc, 'c_order'), 'c_order_1');
    assert.equal(nextId(doc, 'x'), 'x_1');
});
