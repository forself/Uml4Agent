// Optional notations: the reading direction of an association, executions a lifeline lists itself, keywords as they
// are typed, an artifact and a component with fewer marks, and the arrow heads of the messages in a communication diagram.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { addElement, addRelation, addMessage, removeItems, copyItems, pasteItems, updateItem, updateView } from '../../src/frontend/uml/model/edit.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { fieldNamesFor, readValues, buildPatches } from '../../src/frontend/studio/form-codec.js';
import { importDiagramText } from '../../src/frontend/uml/import/index.js';
import { notation, rules, measurer, schema, defaults, readJson, sample } from './helpers.mjs';

const forms = readJson('src/frontend/studio/uml-element-forms.json');
const near = (a, b) => Math.abs(a - b) < 1e-6;
const empty = (diagramType) => createEmptyDocument({ name: 'options', diagramType });
const at = (doc, kind, x, y, props, view = {}) => {
    const { id } = addElement(doc, 'd_1', kind, { rules, defaults, x, y, props });
    updateView(doc, 'd_1', id, { x, y, ...view });
    return id;
};
const draw = (doc) => {
    const layout = layoutDiagram(doc, 'd_1', { notation, rules, measurer });
    return { layout, ops: buildRenderPlan(layout, { notation }).ops };
};
const imported = (text, path) => {
    const doc = empty('class');
    const { skipped } = importDiagramText(doc, text, { path, notation, rules, defaults, measurer });
    assert.deepEqual(skipped, []);
    return doc;
};
const valid = (doc) => { const { valid: ok, issues } = validateDocument(doc, { schema, rules }); assert.ok(ok, JSON.stringify(issues)); };

test('a line may be drawn dashed whatever its kind says: a control flow between a signal that is sent and received', () => {
    const doc = empty('activity');
    const a = at(doc, 'sendSignal', 100, 100, { name: 'Order' }), b = at(doc, 'acceptEvent', 100, 300, { name: 'Order' });
    const { id } = addRelation(doc, 'd_1', 'controlFlow', a, b, { rules, defaults });
    const dash = () => draw(doc).ops.find((op) => op.id === id && op.op === 'polyline').dash;
    assert.deepEqual(dash(), []);
    updateView(doc, 'd_1', id, { style: { dash: [6, 4] } });
    valid(doc);
    assert.deepEqual(dash(), [6, 4]);
});

test('the name of an association may say which way it is read: a triangle along the line, beside the name', () => {
    const way = (dx, dy, direction) => {
        const doc = empty('class');
        const a = at(doc, 'class', 100, 100, { name: 'A' });
        const b = at(doc, 'class', 100 + dx, 100 + dy, { name: 'B' });
        const { id } = addRelation(doc, 'd_1', 'association', a, b, { rules, defaults, props: { name: 'teaches', ...(direction ? { nameDirection: direction } : {}) } });
        valid(doc);
        const { layout, ops } = draw(doc);
        const label = layout.edges.find((e) => e.id === id).labels.find((l) => l.key === 'name');
        const triangles = ops.filter((op) => op.reading === id);
        assert.equal(triangles.length, direction ? 1 : 0);
        if (!direction) return null;
        const [tip, p, q] = triangles[0].points;
        const text = { left: label.align === 'center' ? label.x - label.w / 2 : label.x, right: label.align === 'center' ? label.x + label.w / 2 : label.x + label.w };
        const xs = [tip.x, p.x, q.x];
        assert.ok(Math.min(...xs) >= text.right || Math.max(...xs) <= text.left, 'the triangle does not touch the name');
        for (const point of triangles[0].points) assert.ok(point.x >= label.bounds.x - 0.01 && point.x <= label.bounds.x + label.bounds.w + 0.01, 'and lies in the bounds of the label');
        return [Math.sign(Math.round(tip.x - (p.x + q.x) / 2)), Math.sign(Math.round(tip.y - (p.y + q.y) / 2)), Math.max(...xs) <= text.left ? 'in front' : 'behind'];
    };
    assert.equal(way(400, 0), null);
    assert.deepEqual(way(400, 0, 'forward'), [1, 0, 'behind']);
    assert.deepEqual(way(400, 0, 'backward'), [-1, 0, 'in front']);
    assert.deepEqual(way(-400, 0, 'forward'), [-1, 0, 'in front']);
    assert.deepEqual(way(0, 400, 'forward'), [0, 1, 'behind']);
    assert.deepEqual(way(0, 400, 'backward'), [0, -1, 'behind']);
});

test('PlantUML: `: teaches >` and `: < teaches` become the reading direction, also on a line that is turned round', () => {
    const document = imported('@startuml\nclass A\nclass B\nA -- B : one >\nA -- B : < two\nB <-- A : three >\nA -- B : four\n@enduml', 'a.puml');
    const byName = new Map(document.model.relations.map((r) => [r.name, r]));
    const nameOf = (id) => document.model.elements.find((e) => e.id === id).name;
    assert.deepEqual([...byName.keys()].sort(), ['four', 'one', 'three', 'two']);
    assert.deepEqual(['one', 'two', 'four'].map((name) => byName.get(name).nameDirection), ['forward', 'backward', undefined]);
    // B <-- A is kept as A → B; `>` reads from the left (B) to the right (A), so against that line
    assert.deepEqual([nameOf(byName.get('three').source), byName.get('three').nameDirection], ['A', 'backward']);
});

const talk = () => {
    const doc = empty('sequence');
    const [a, b, c] = ['a', 'b', 'c'].map((name) => addElement(doc, 'd_1', 'lifeline', { rules, defaults, props: { name } }).id);
    const say = (source, target, label, messageKind = 'sync') => addMessage(doc, 'd_1', { rules, defaults, source, target, messageKind, label }).id;
    return { doc, a, b, c, m: [say(a, b, 'one'), say(b, c, 'two'), say(b, b, 'three'), say(a, c, 'four')] };
};

test('a lifeline may list its executions; without a list they follow from the messages', () => {
    const { doc, b, m } = talk();
    const bars = () => draw(doc).layout.sequence.executions.filter((e) => e.lifelineId === b).sort((p, q) => p.y - q.y || p.depth - q.depth);
    const y = (i) => draw(doc).layout.sequence.messages.find((x) => x.id === m[i]).y;
    const open = bars()[0];
    assert.ok(open.y + open.h > y(3), 'derived: no reply closes it, so it lasts to the end');
    updateItem(doc, b, { executions: [{ from: m[0], to: m[2] }, { from: m[1], to: m[1] }] });
    valid(doc);
    const [outer, inner, ...more] = bars();
    assert.equal(more.length, 0, 'the list replaces what would be derived');
    assert.ok(near(outer.y, y(0)) && outer.y + outer.h > y(2) && outer.y + outer.h < y(3), 'from the first message to the end of the loop');
    assert.deepEqual([inner.depth, inner.h, near(inner.y, y(1))], [1, 18, true], 'one inside another moves to the right; the shortest has a height of its own');
    updateItem(doc, b, { executions: [{ from: m[1] }] });
    assert.ok(bars()[0].y + bars()[0].h > y(3), 'without an end it lasts to the end of the diagram');
    updateItem(doc, b, { executions: [] });
    assert.equal(bars().length, 2, 'an empty list is no list: derived again');
});

test('executions: a wrong reference is reported, and a deleted message takes them with it', () => {
    const { doc, a, b, m } = talk();
    updateItem(doc, b, { executions: [{ from: m[0], to: a }] });
    assert.match(validateDocument(doc, { schema, rules }).issues.map((i) => i.message).join('\n'), /execution references/);
    updateItem(doc, b, { executions: [{ from: m[0], to: m[2] }, { from: m[1] }] });
    removeItems(doc, [m[2]]);
    assert.deepEqual(doc.model.elements.find((e) => e.id === b).executions, [{ from: m[1] }]);
    valid(doc);
    // the same lifeline in a communication diagram: its copy has no messages, so it has no executions either
    const other = empty('communication');
    const c = at(other, 'lifeline', 0, 0, { name: 'c', executions: [{ from: 'message_1' }] });
    const { elements } = pasteItems(other, 'd_1', copyItems(other, 'd_1', [c]), { rules, dx: 10, dy: 10 });
    assert.equal(other.model.elements.find((e) => e.id === elements[0]).executions, undefined);
});

test('executions in the form: one per line, first message -> last message', () => {
    const { doc, b, m } = talk();
    const names = fieldNamesFor(forms, { type: 'element', kind: 'lifeline', diagramType: 'sequence' });
    assert.ok(names.includes('executions'));
    assert.ok(!fieldNamesFor(forms, { type: 'element', kind: 'lifeline', diagramType: 'communication' }).includes('executions'));
    const sources = () => ({ item: doc.model.elements.find((e) => e.id === b), view: {}, diagram: doc.diagrams[0], document: doc });
    const edit = (text) => buildPatches(forms, names, { ...readValues(forms, names, sources()), executions: text }, sources());
    const { patches, errors } = edit(`${m[0]} -> ${m[2]}\n${m[1]}`);
    assert.deepEqual([errors, patches.item], [[], { executions: [{ from: m[0], to: m[2] }, { from: m[1] }] }]);
    updateItem(doc, b, patches.item);
    assert.equal(readValues(forms, names, sources()).executions, `${m[0]} -> ${m[2]}\n${m[1]}`);
    assert.equal(edit('one two three').errors.length, 1, 'a line that is not one is reported');
});

test('activations of PlantUML and Mermaid sequences become the executions of their lifelines', () => {
    const read = (file, text) => {
        const document = imported(text, file);
        valid(document);
        const label = new Map(document.model.elements.filter((e) => e.kind === 'message').map((e) => [e.id, e.label]));
        return Object.fromEntries(document.model.elements.filter((e) => e.kind === 'lifeline').map((e) => [e.name, (e.executions || []).map((x) => [label.get(x.from), label.get(x.to) ?? null].join('–'))]));
    };
    assert.deepEqual(read('a.puml', '@startuml\nA -> B : one\nactivate A\nactivate B\nB -> C ++ : two\nreturn three\nB -> B : four\nactivate B\ndeactivate B\ndeactivate B\nA -> C : five\n@enduml'),
        { A: ['one–'], B: ['one–four', 'four–four'], C: ['two–three'] });
    assert.deepEqual(read('a.mmd', 'sequenceDiagram\nA->>+B: one\nB->>C: two\nactivate C\nC-->>B: three\ndeactivate C\nB-->>-A: four\nA->>C: five'),
        { A: [], B: ['one–four'], C: ['two–three'] });
    assert.deepEqual(read('a.puml', '@startuml\nA -> B : one\nB --> A : two\n@enduml'), { A: [], B: [] }, 'nothing said: they follow from the messages');
});

test('keywords and members as they are typed: <<entity>> and - name', () => {
    const doc = empty('class');
    const a = at(doc, 'class', 0, 0, { name: 'A', stereotypes: ['entity'], attributes: [{ visibility: '-', name: 'id', type: 'int' }, { name: 'plain' }], operations: [{ visibility: '+', name: 'run' }] });
    const b = at(doc, 'class', 400, 0, { name: 'B', attributes: [], operations: [] });
    addRelation(doc, 'd_1', 'dependency', a, b, { rules, defaults, props: { stereotypes: ['uses'] } });
    const texts = () => draw(doc).ops.filter((op) => op.op === 'text').map((op) => op.text);
    for (const text of ['«entity»', '-id : int', 'plain', '+run()', '«uses»']) assert.ok(texts().includes(text), text);
    doc.style.textForm = 'typed';
    valid(doc);
    for (const text of ['<<entity>>', '- id : int', 'plain', '+ run()', '<<uses>>']) assert.ok(texts().includes(text), text);
    assert.equal(notation.guillemets?.open ?? '«', '«', 'the notation table itself is not touched');
    // B has members, but none yet: its compartments are drawn empty
    assert.deepEqual(draw(doc).layout.nodes.find((n) => n.id === b).content.compartments.map((c) => [c.key, c.lines.length]), [['name', 1], ['attributes', 0], ['operations', 0]]);
});

test('an artifact may be shown without «artifact» and its icon, a component without «component»', () => {
    const doc = empty('deployment');
    const id = at(doc, 'artifact', 0, 0, { name: 'data.db', stereotypes: ['file'] });
    const shown = () => draw(doc).ops.filter((op) => op.op === 'text' && !op.frame).map((op) => op.text);
    const icons = (name) => draw(doc).ops.filter((op) => op.glyph === name).length;
    assert.ok(shown().includes('«artifact, file»') && icons('artifactIcon') > 0);
    updateView(doc, 'd_1', id, { variant: 'alternate' });
    valid(doc);
    assert.deepEqual([shown(), icons('artifactIcon')], [['«file»', 'data.db'], 0], 'a rectangle that says what it is by its own stereotype');
    const part = at(doc, 'component', 300, 0, { name: 'orders' });
    assert.ok(shown().includes('«component»') && icons('componentIcon') > 0);
    updateView(doc, 'd_1', part, { variant: 'alternate' });
    assert.ok(!shown().includes('«component»') && icons('componentIcon') > 0, 'its icon says it');
    for (const kind of ['artifact', 'component']) assert.ok(fieldNamesFor(forms, { type: 'element', kind, diagramType: 'deployment' }).includes('variant'), kind);
});

test('the arrows of a communication diagram have the heads their messages have in a sequence diagram', () => {
    const doc = sample('communication-diagram');
    const layout = layoutDiagram(doc, 'd_com', { notation, rules, measurer });
    const heads = new Map(layout.edges.flatMap((e) => e.messages.map((m) => [m.element.messageKind, m.arrow.head])));
    assert.deepEqual([heads.get('sync'), heads.get('async')], ['filledTriangle', 'open']);
});
