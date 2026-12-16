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
