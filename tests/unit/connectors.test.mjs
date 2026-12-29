// Editing conveniences and connectors as items of their own: clipboard, align / distribute, label offsets,
// connection points, reconnecting, reversing, automatic routing, and associations that carry their own members.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    copyItems, pasteItems, alignNodes, distributeNodes, setLabelOffset, setAnchor, reconnectRelation, reverseRelation, resetEdge,
    EditError, CLIPBOARD_FORMAT, EDGE_LABEL_KEYS, assignContainer, addDiagram, addElement, addRelation, showElement, showRelation,
} from '../../src/frontend/uml/model/edit.js';
import { createEmptyDocument, cloneJson, getDiagram } from '../../src/frontend/uml/model/document.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram, isAssociationClass } from '../../src/frontend/uml/layout/layout.js';
import { routeAround } from '../../src/frontend/uml/layout/auto-route.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { sample, schema, rules, defaults, notation, measurer, golden } from './helpers.mjs';
import { codeModel } from './code-helpers.mjs';

const lay = (doc, id = doc.diagrams[0].id) => layoutDiagram(doc, id, { notation, rules, measurer, showFrame: false });
const rectsOf = (doc, id) => new Map(lay(doc, id).nodes.map((n) => [n.id, n.rect]));
const valid = (doc) => { const { valid: ok, issues } = validateDocument(doc, { schema, rules }); assert.ok(ok, JSON.stringify(issues.filter((i) => i.severity === 'error').slice(0, 3))); };
const view = (doc, ref, list = 'nodes') => doc.diagrams[0][list].find((v) => v.ref === ref);
const rel = (doc, id) => doc.model.relations.find((r) => r.id === id);
const code = (fn) => { try { fn(); return null; } catch (error) { assert.ok(error instanceof EditError, String(error)); return error.code; } };

/* ───────────────────────── clipboard ───────────────────────── */

test('copy takes the chosen nodes, what is nested in them and the relations between them, as plain data', () => {
    const doc = sample('class-diagram');
    const before = cloneJson(doc);
    const clip = copyItems(doc, 'd_domain', ['c_order', 'c_item', 'r_customer_order']);
    assert.deepEqual(doc, before, 'copying changes nothing');
    assert.deepEqual([clip.format, clip.diagramType], [CLIPBOARD_FORMAT, 'class']);
    assert.deepEqual(clip.elements.map((e) => e.id), ['c_order', 'c_item']);
    assert.deepEqual(clip.relations.map((r) => r.id), ['r_order_item'], 'only relations whose both ends are copied — selecting a relation alone copies nothing of it');
    assert.deepEqual([clip.nodes.map((v) => v.ref), clip.edges.map((v) => v.ref)], [['c_order', 'c_item'], ['r_order_item']]);
    assert.deepEqual(JSON.parse(JSON.stringify(clip)), clip, 'the clipboard is JSON');
    assert.equal(copyItems(doc, 'd_domain', ['r_order_item', 'nothing']), null, 'no node chosen: nothing to copy');
    // a container takes its members along; a note takes its anchor to a copied relation
    const nested = copyItems(codeModel(), 'd_code', ['p_util']);
    assert.deepEqual(nested.elements.map((e) => e.id), ['p_util', 'c_strings', 'd_point']);
    const connectors = sample('class-connectors');
    const withNote = copyItems(connectors, 'd_connectors', ['c_student', 'c_course', 'n_entity']);
    assert.deepEqual(withNote.relations.map((r) => r.id), ['r_enroll', 'a_entity']);
});

test('paste adds the copy under fresh ids, with every reference between the pasted items following', () => {
    const doc = sample('class-diagram');
    const clip = copyItems(doc, 'd_domain', ['c_order', 'c_item']);
    const counts = [doc.model.elements.length, doc.model.relations.length];
    const pasted = pasteItems(doc, 'd_domain', clip, { rules, dx: 20, dy: 30 });
    valid(doc);
    assert.deepEqual(pasted, { ids: ['class_1', 'class_2', 'association_1'], elements: ['class_1', 'class_2'], relations: ['association_1'], roots: ['class_1', 'class_2'] });
    assert.deepEqual([doc.model.elements.length, doc.model.relations.length], [counts[0] + 2, counts[1] + 1]);
    const copy = doc.model.elements.find((e) => e.id === 'class_1');
    const original = doc.model.elements.find((e) => e.id === 'c_order');
    assert.deepEqual({ ...copy, id: 'c_order' }, original, 'the same class, another id');
    assert.deepEqual([rel(doc, 'association_1').source, rel(doc, 'association_1').target], ['class_1', 'class_2']);
    assert.deepEqual(rel(doc, 'association_1').targetEnd, rel(doc, 'r_order_item').targetEnd);
    const from = view(doc, 'c_order'), to = view(doc, 'class_1');
    assert.deepEqual([to.x - from.x, to.y - from.y, to.w, to.h], [20, 30, from.w, from.h]);
    assert.equal(view(doc, 'association_1', 'edges').routing, view(doc, 'r_order_item', 'edges').routing);
    // again: the ids keep counting, nothing collides
    assert.deepEqual(pasteItems(doc, 'd_domain', clip, { rules }).elements, ['class_3', 'class_4']);
    valid(doc);
});

test('paste: containers keep their members, notes their anchors; what the diagram type cannot show is left out', () => {
    const target = createEmptyDocument({});
    const nested = pasteItems(target, 'd_1', copyItems(codeModel(), 'd_code', ['p_util']), { rules });
    valid(target);
    assert.deepEqual(nested.roots, ['package_1'], 'members travel with their container');
    assert.deepEqual(target.model.elements.find((e) => e.id === 'package_1').members, ['class_1', 'datatype_1']);

    const connectors = sample('class-connectors');
    const clip = copyItems(connectors, 'd_connectors', ['c_student', 'c_course', 'n_entity']);
    const into = createEmptyDocument({});
    const pasted = pasteItems(into, 'd_1', clip, { rules });
    valid(into);
    const anchor = into.model.relations.find((r) => r.kind === 'anchor');
    assert.equal(anchor.target, pasted.relations[0], 'the note still points at the (pasted) association');
    assert.equal(into.model.relations[0].attributes.length, 2, 'an association keeps the members it carries');

    // a use case diagram shows notes but not classes: only the note arrives, without its anchor
    const usecase = sample('usecase-diagram');
    const partial = pasteItems(usecase, usecase.diagrams[0].id, clip, { rules });
    valid(usecase);
    assert.deepEqual([partial.elements.length, partial.relations.length], [1, 0]);
    const sequence = sample('sequence-diagram');
    assert.equal(code(() => pasteItems(sequence, sequence.diagrams[0].id, copyItems(sample('class-diagram'), 'd_domain', ['c_order']), { rules })), 'diagram-kind');
    assert.equal(code(() => pasteItems(target, 'd_1', null)), 'clipboard');
    assert.equal(code(() => pasteItems(target, 'd_1', { format: 'something else' })), 'clipboard');
});

test('a clip is what the storage of the browser holds: places that are none do not get into the document', () => {
    const doc = createEmptyDocument({ name: 'Harbour' });
    const clip = {
        format: CLIPBOARD_FORMAT,
        elements: [{ id: 'a', kind: 'class', name: 'Berth' }, { id: 'b', kind: 'class', name: 'Pier' }, { id: 'c', kind: 'class', name: 'Crane' }],
        relations: [{ id: 'r', kind: 'association', source: 'a', target: 'b' }, { id: 's', kind: 'association', source: 'b', target: 'c' }],
        nodes: [{ ref: 'a', y: 30 }, { ref: 'b', x: 'left', y: null }, { ref: 'c', x: 200, y: 100 }],
        edges: [{ ref: 'r', routing: 'auto', waypoints: [null, { x: 5, y: 6 }, { x: 5 }] }, { ref: 's', waypoints: 'none' }],
    };
    pasteItems(doc, 'd_1', clip, { rules, dx: 20, dy: 20 });
    assert.deepEqual(doc.diagrams[0].nodes.map(({ x, y }) => [x, y]), [[20, 50], [20, 20], [220, 120]]);
    assert.deepEqual(doc.diagrams[0].edges.map((edge) => edge.waypoints), [[{ x: 25, y: 26 }], []]);
    valid(doc);
    assert.equal(lay(doc).edges.length, 2);
});

/* ───────────────────────── arranging ───────────────────────── */

test('align: nodes line up on an edge or centre line of the box around them', () => {
    const ids = ['c_customer', 'c_payment', 'c_card'];
    const expectations = {
        left: (r, box) => r.x === box.x, right: (r, box) => r.x + r.w === box.x + box.w, center: (r, box) => Math.abs(r.x + r.w / 2 - (box.x + box.w / 2)) <= 0.5,
        top: (r, box) => r.y === box.y, bottom: (r, box) => r.y + r.h === box.y + box.h, middle: (r, box) => Math.abs(r.y + r.h / 2 - (box.y + box.h / 2)) <= 0.5,
    };
    for (const [mode, holds] of Object.entries(expectations)) {
        const doc = sample('class-diagram');
        const before = rectsOf(doc);
        const list = ids.map((id) => before.get(id));
        const box = { x: Math.min(...list.map((r) => r.x)), y: Math.min(...list.map((r) => r.y)) };
        box.w = Math.max(...list.map((r) => r.x + r.w)) - box.x;
        box.h = Math.max(...list.map((r) => r.y + r.h)) - box.y;
        const moved = alignNodes(doc, 'd_domain', ids, mode, before);
        const after = rectsOf(doc);
        for (const id of ids) assert.ok(holds(after.get(id), box), `${mode}: ${id}`);
        assert.ok(moved.length >= 1 && moved.length <= 3, `${mode}: ${moved}`);
        assert.deepEqual(after.get('c_order'), before.get('c_order'), 'what is not selected stays');
        assert.deepEqual(alignNodes(doc, 'd_domain', ids, mode, after), [], `${mode}: already aligned`);
        valid(doc);
    }
    const doc = sample('class-diagram');
    assert.deepEqual(alignNodes(doc, 'd_domain', ['c_customer'], 'left', rectsOf(doc)), [], 'one node has nothing to align with');
    assert.equal(code(() => alignNodes(doc, 'd_domain', ids, 'diagonal', rectsOf(doc))), 'arrange');
});

test('align / distribute: a container moves as one with what it holds', () => {
    const doc = codeModel();
    const before = rectsOf(doc, 'd_code');
    const offset = (rects, a, b) => [rects.get(b).x - rects.get(a).x, rects.get(b).y - rects.get(a).y];
    const inside = offset(before, 'p_util', 'c_strings');
    alignNodes(doc, 'd_code', ['p_util', 'c_strings', 'c_special'], 'top', before);
    const after = rectsOf(doc, 'd_code');
    assert.equal(after.get('p_util').y, after.get('c_special').y);
    assert.deepEqual(offset(after, 'p_util', 'c_strings'), inside, 'the member was not aligned on its own: it rode along');
});

test('distribute: equal gaps along an axis, the outer two stay', () => {
    const doc = sample('class-diagram');
    const ids = ['c_customer', 'c_order', 'c_item', 'c_product'];
    const before = rectsOf(doc);
    view(doc, 'c_order').x += 37;
    const moved = distributeNodes(doc, 'd_domain', ids, 'horizontal', rectsOf(doc));
    const after = rectsOf(doc);
    const order = ids.slice().sort((a, b) => after.get(a).x - after.get(b).x);
    const gaps = order.slice(1).map((id, i) => after.get(id).x - (after.get(order[i]).x + after.get(order[i]).w));
    assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1, `gaps ${gaps}`);
    assert.deepEqual([after.get(order[0]).x, after.get(order[3]).x], [before.get(order[0]).x, before.get(order[3]).x]);
    assert.ok(moved.length >= 1 && !moved.includes(order[0]) && !moved.includes(order[3]));
    const tall = sample('class-diagram');
    distributeNodes(tall, 'd_domain', ['c_order', 'c_payment', 'c_card'], 'vertical', rectsOf(tall));
    const t = rectsOf(tall);
    assert.equal(Math.round(t.get('c_payment').y - (t.get('c_order').y + t.get('c_order').h)), Math.round(t.get('c_card').y - (t.get('c_payment').y + t.get('c_payment').h)));
    assert.deepEqual(distributeNodes(doc, 'd_domain', ['c_order', 'c_item'], 'horizontal', rectsOf(doc)), [], 'two nodes have no gap to even out');
    assert.equal(code(() => distributeNodes(doc, 'd_domain', ids, 'diagonal', rectsOf(doc))), 'arrange');
});

/* ───────────────────────── connectors as items ───────────────────────── */

test('label offsets: every label of an edge can sit away from its automatic place', () => {
    const doc = sample('class-diagram');
    delete view(doc, 'r_customer_order', 'edges').labels;                 // the sample has moved some of them already
    const labelOf = (key) => lay(doc).edges.find((e) => e.id === 'r_customer_order').labels.find((l) => l.key === key).bounds;
    const before = labelOf('name');
    assert.equal(setLabelOffset(doc, 'd_domain', 'r_customer_order', 'name', { dx: 30.4, dy: -12.6 }), true);
    assert.deepEqual(view(doc, 'r_customer_order', 'edges').labels, { name: { dx: 30, dy: -13 } }, 'whole pixels');
    assert.deepEqual([labelOf('name').x - before.x, labelOf('name').y - before.y], [30, -13]);
    assert.equal(setLabelOffset(doc, 'd_domain', 'r_customer_order', 'name', { dx: 30, dy: -13 }), false, 'no change');
    setLabelOffset(doc, 'd_domain', 'r_customer_order', 'targetRole', { dx: 5, dy: 0 });
    valid(doc);
    setLabelOffset(doc, 'd_domain', 'r_customer_order', 'name', null);
    assert.deepEqual(view(doc, 'r_customer_order', 'edges').labels, { targetRole: { dx: 5, dy: 0 } });
    setLabelOffset(doc, 'd_domain', 'r_customer_order', 'targetRole', { dx: 0, dy: 0 });
    assert.equal('labels' in view(doc, 'r_customer_order', 'edges'), false, 'nothing left: the property goes');
    assert.equal(code(() => setLabelOffset(doc, 'd_domain', 'r_customer_order', 'colour', { dx: 1 })), 'label');
    assert.equal(code(() => setLabelOffset(doc, 'd_domain', 'c_order', 'name', { dx: 1 })), 'missing');
    // the schema knows every key the edit API accepts
    assert.deepEqual(Object.keys(schema.$defs.edge.properties.labels.properties).sort(), [...EDGE_LABEL_KEYS].sort());
});

test('connection points: an end can be fixed to a side of its node and a position along it', () => {
    const doc = sample('class-diagram');
    const edge = () => lay(doc).edges.find((e) => e.id === 'r_order_item');
    const order = rectsOf(doc).get('c_order');
    assert.equal(setAnchor(doc, 'd_domain', 'r_order_item', 'source', { side: 'bottom', t: 0.2512 }), true);
    assert.deepEqual(view(doc, 'r_order_item', 'edges').sourceAnchor, { side: 'bottom', t: 0.25 });
    assert.deepEqual(edge().points[0], { x: order.x + order.w * 0.25, y: order.y + order.h }, 'the line starts exactly there');
    setAnchor(doc, 'd_domain', 'r_order_item', 'target', { side: 'top', t: 7 });
    assert.equal(view(doc, 'r_order_item', 'edges').targetAnchor.t, 1, 'clamped to the side');
    valid(doc);
    assert.equal(setAnchor(doc, 'd_domain', 'r_order_item', 'source', { side: 'bottom', t: 0.25 }), false);
    assert.equal(setAnchor(doc, 'd_domain', 'r_order_item', 'source', null), true);
    assert.equal(setAnchor(doc, 'd_domain', 'r_order_item', 'target', { side: 'auto' }), true);
    assert.deepEqual(Object.keys(view(doc, 'r_order_item', 'edges')), ['ref', 'routing'], 'both ends are the router\'s again');
    assert.equal(code(() => setAnchor(doc, 'd_domain', 'r_order_item', 'middle', { side: 'top' })), 'anchor');
    // on a shape that is not a box the point is brought onto the outline
    const usecase = sample('usecase-diagram');
    const diagram = usecase.diagrams[0];
    const association = usecase.model.relations.find((r) => r.kind === 'association' && usecase.model.elements.find((e) => e.id === r.target)?.kind === 'usecase');
    setAnchor(usecase, diagram.id, association.id, 'target', { side: 'top', t: 0.2 });
    const layout = layoutDiagram(usecase, diagram.id, { notation, rules, measurer, showFrame: false });
    const end = layout.edges.find((e) => e.id === association.id).points.at(-1);
    const r = layout.nodes.find((n) => n.id === association.target).rect;
    const onEllipse = ((end.x - (r.x + r.w / 2)) / (r.w / 2)) ** 2 + ((end.y - (r.y + r.h / 2)) / (r.h / 2)) ** 2;
    assert.ok(Math.abs(onEllipse - 1) < 0.01, `on the ellipse (${onEllipse.toFixed(3)}), not on the corner of its bounding box`);
});

test('reconnect: an end is led to another node when the rules allow that relation there', () => {
    const doc = sample('class-diagram');
    setAnchor(doc, 'd_domain', 'r_order_item', 'target', { side: 'left', t: 0.5 });
    assert.equal(reconnectRelation(doc, 'd_domain', 'r_order_item', 'target', 'c_product', { rules }), true);
    assert.deepEqual([rel(doc, 'r_order_item').source, rel(doc, 'r_order_item').target], ['c_order', 'c_product']);
    assert.equal('targetAnchor' in view(doc, 'r_order_item', 'edges'), false, 'the fixed point belonged to the old node');
    assert.equal(rel(doc, 'r_order_item').targetEnd.role, 'items', 'the end keeps its properties');
    valid(doc);
    assert.equal(reconnectRelation(doc, 'd_domain', 'r_order_item', 'target', 'c_product', { rules }), false, 'already there');
    assert.equal(code(() => reconnectRelation(doc, 'd_domain', 'r_order_discount', 'target', 'c_product', { rules })), 'target-kind', 'a realization ends at an interface');
    assert.equal(code(() => reconnectRelation(doc, 'd_domain', 'r_card_gen', 'target', 'c_card', { rules })), 'self', 'a class does not specialise itself');
    assert.equal(code(() => reconnectRelation(doc, 'd_domain', 'r_order_item', 'target', 'ghost', { rules })), 'missing');
    assert.deepEqual(rel(doc, 'r_card_gen').target, 'c_payment', 'a refused reconnect changes nothing');
    const communication = sample('communication-diagram');
    const link = communication.model.relations.find((r) => r.kind === 'link');
    const other = communication.diagrams[0].nodes.map((v) => v.ref).find((id) => id !== link.source && id !== link.target);
    assert.equal(code(() => reconnectRelation(communication, communication.diagrams[0].id, link.id, 'target', other, { rules })), 'reconnect', 'a link carries the messages of its two lifelines');
});

test('reconnect: another diagram that shows the line, but not what it leads to now, no longer shows it', () => {
    const T = { rules, defaults, notation };
    const doc = createEmptyDocument({ diagramType: 'class' });
    const first = doc.diagrams[0].id;
    const [a, b, c] = ['A', 'B', 'C'].map((name, i) => addElement(doc, first, 'class', { ...T, x: i * 200, y: 0, props: { name } }).id);
    const line = addRelation(doc, first, 'association', a, b, T).id;
    const [near, far] = ['near', 'far'].map(() => addDiagram(doc, 'class', T).id);
    for (const id of [a, b, c]) showElement(doc, near, id, T);
    for (const id of [a, b]) showElement(doc, far, id, T);
    for (const id of [near, far]) showRelation(doc, id, line);
    const note = addElement(doc, far, 'note', { ...T, x: 0, y: 200, props: { text: 'why' } }).id;
    addRelation(doc, far, 'anchor', note, line, T);
    valid(doc);
    reconnectRelation(doc, first, line, 'target', c, { rules });
    valid(doc);
    assert.deepEqual(doc.diagrams.map((d) => (d.edges || []).length), [1, 1, 0], 'the one that shows C still has it');
});

test('reverse: ends, end properties, fixed points and the path swap places', () => {
    const doc = sample('class-diagram');
    const edgeView = view(doc, 'r_customer_order', 'edges');
    Object.assign(edgeView, { sourceAnchor: { side: 'right', t: 0.3 }, waypoints: [{ x: 1, y: 2 }, { x: 3, y: 4 }], labels: { sourceRole: { dx: 1, dy: 1 }, name: { dx: 2, dy: 2 } } });
    const before = cloneJson(rel(doc, 'r_customer_order'));
    assert.equal(reverseRelation(doc, 'd_domain', 'r_customer_order', { rules }), true);
    const after = rel(doc, 'r_customer_order');
    assert.deepEqual([after.source, after.target, after.sourceEnd, after.targetEnd], [before.target, before.source, before.targetEnd, before.sourceEnd]);
    assert.deepEqual([edgeView.targetAnchor, edgeView.sourceAnchor, edgeView.waypoints], [{ side: 'right', t: 0.3 }, undefined, [{ x: 3, y: 4 }, { x: 1, y: 2 }]]);
    assert.deepEqual(edgeView.labels, { targetRole: { dx: 1, dy: 1 }, name: { dx: 2, dy: 2 } });
    valid(doc);
    reverseRelation(doc, 'd_domain', 'r_customer_order', { rules });
    assert.deepEqual(rel(doc, 'r_customer_order'), before, 'twice is where it started');
    assert.equal(code(() => reverseRelation(doc, 'd_domain', 'r_order_discount', { rules })), 'source-kind', 'an interface does not realize a class');
    assert.equal(resetEdge(doc, 'd_domain', 'r_customer_order'), true);
    assert.deepEqual(Object.keys(edgeView), ['ref', 'routing']);
    assert.equal(resetEdge(doc, 'd_domain', 'r_customer_order'), false);
});

test('reverse: a line that another diagram shows keeps the way it has there', () => {
    const T = { rules, defaults, notation };
    const doc = createEmptyDocument({ diagramType: 'class' });
    const first = doc.diagrams[0].id;
    const ends = ['A', 'B'].map((name, i) => addElement(doc, first, 'class', { ...T, x: i * 400, y: 0, props: { name } }).id);
    const line = addRelation(doc, first, 'association', ...ends, T).id;
    const second = addDiagram(doc, 'class', T).id;
    ends.forEach((id, i) => showElement(doc, second, id, { ...T, x: i * 400, y: i * 200 }));
    const there = showRelation(doc, second, line);
    Object.assign(there, { sourceAnchor: { side: 'bottom', t: 0.3 }, targetAnchor: { side: 'left', t: 0.5 }, waypoints: [{ x: 40, y: 300 }, { x: 300, y: 320 }], labels: { sourceRole: { dx: 4, dy: 6 } } });
    const way = () => [...lay(doc, second).edges[0].points];
    const before = way();
    reverseRelation(doc, first, line, { rules });
    assert.deepEqual(way().reverse(), before);
    assert.deepEqual([there.sourceAnchor.side, there.targetAnchor.side, there.labels], ['left', 'bottom', { targetRole: { dx: 4, dy: 6 } }]);
    valid(doc);
});

test('reverse: a relation that must not close a circle does not stand in its own way, only others do', () => {
    const kinds = Object.entries(rules.relationEnds).filter(([, ends]) => ends.acyclic).map(([kind]) => kind);
    assert.ok(['parentOf', 'reqContains', 'gitLink'].every((kind) => kinds.includes(kind)));
    for (const kind of kinds) {
        const type = Object.keys(rules.diagrams).find((name) => rules.diagrams[name].relations.includes(kind));
        const { source, target, singleParent } = rules.relationEnds[kind];
        const item = rules.diagrams[type].elements.find((one) => (source || [one]).includes(one) && (target || [one]).includes(one));
        const doc = createEmptyDocument();
        const { id } = addDiagram(doc, type, { rules, defaults });
        const [a, b, c] = [1, 2, 3].map(() => addElement(doc, id, item, { rules, defaults }).id);
        const join = (from, to) => addRelation(doc, id, kind, from, to, { rules, defaults }).id;
        const turned = (relation) => { try { reverseRelation(doc, id, relation, { rules }); return true; } catch (error) { return error.code; } };
        const first = join(a, b);
        assert.deepEqual([turned(first), rel(doc, first).source, turned(first), rel(doc, first).source], [true, b, true, a], kind);
        const second = join(b, c);
        if (singleParent) assert.equal(turned(second), 'single-parent', kind);
        else assert.equal((join(a, c), turned(doc.model.relations.at(-1).id)), 'cycle', `${kind}: the way over the other one leads back`);
        valid(doc);
    }
});

/* ───────────────────────── automatic routing ───────────────────────── */

const axisAligned = (points) => points.every((p, i) => i === 0 || p.x === points[i - 1].x || p.y === points[i - 1].y);
/** Whether a right-angled path passes through the inside of a rectangle grown by `pad`. */
function crosses(points, rect, pad = 0) {
    const x1 = rect.x - pad, y1 = rect.y - pad, x2 = rect.x + rect.w + pad, y2 = rect.y + rect.h + pad;
    return points.some((p, i) => {
        if (i === 0) return false;
        const q = points[i - 1];
        return Math.max(p.x, q.x) > x1 && Math.min(p.x, q.x) < x2 && Math.max(p.y, q.y) > y1 && Math.min(p.y, q.y) < y2;
    });
}
const bends = (points) => points.length - 2;

test('routeAround: the shortest right-angled path that stays clear of everything, with as few corners as it takes', () => {
    const a = { x: 0, y: 0, w: 100, h: 60 };
    const facing = { x: 300, y: 0, w: 100, h: 60 };
    assert.deepEqual(routeAround({ source: a, target: facing }), [{ x: 100, y: 30 }, { x: 300, y: 30 }], 'nothing in between: one straight segment');
    const lower = { x: 300, y: 200, w: 100, h: 60 };
    const step = routeAround({ source: a, target: lower });
    assert.ok(axisAligned(step) && bends(step) <= 2, JSON.stringify(step));
    const wall = { x: 170, y: -40, w: 60, h: 140 };
    const around = routeAround({ source: a, target: facing, obstacles: [wall] });
    assert.ok(axisAligned(around), JSON.stringify(around));
    assert.equal(crosses(around.slice(1, -1), wall, 13), false, 'a margin away from the obstacle');
    assert.deepEqual([around[0], around.at(-1)], [{ x: 50, y: 0 }, { x: 350, y: 0 }], 'over the top: two corners instead of the four a detour from the facing sides needs');
    assert.equal(bends(around), 2);
    const tall = { x: 170, y: -400, w: 60, h: 800 };
    const far = routeAround({ source: a, target: facing, obstacles: [tall] });
    assert.ok(axisAligned(far) && !crosses(far.slice(1, -1), tall, 13) && Math.max(...far.map((p) => p.y)) > 400, 'a long wall is walked around, by its nearer end, however far that is');
    assert.deepEqual(routeAround({ source: a, target: facing, obstacles: [wall] }), around, 'the same input gives the same path');
    // fixed ends are honoured
    const fixed = routeAround({ source: a, target: lower, sourceExit: { side: 'bottom', t: 0.25 }, targetExit: { side: 'top', t: 0.5 } });
    assert.deepEqual([fixed[0], fixed.at(-1)], [{ x: 25, y: 60 }, { x: 350, y: 200 }]);
    assert.ok(axisAligned(fixed));
    // no way through: every side of the target is walled in
    const ring = [{ x: 280, y: -40, w: 140, h: 30 }, { x: 280, y: 70, w: 140, h: 30 }, { x: 250, y: -40, w: 40, h: 140 }, { x: 410, y: -40, w: 40, h: 140 }];
    assert.equal(routeAround({ source: a, target: facing, obstacles: ring }), null);
});

test('routeAround: a box that is nowhere has no way to it and is in nobody’s way; the search ends', () => {
    // in a process of its own: the mistake this looks for is a search that never comes to an end
    const script = `
        import { routeAround } from ${JSON.stringify(new URL('../../src/frontend/uml/layout/auto-route.js', import.meta.url).href)};
        const a = { x: 0, y: 0, w: 100, h: 60 };
        const b = { x: 300, y: 0, w: 100, h: 60 };
        const wall = { x: 180, y: -20, w: 40, h: 100 };
        const lost = [{ ...b, x: NaN }, { ...b, y: undefined }, { ...b, w: 'wide' }, { ...b, h: Infinity }, { ...b, x: '300' }];
        const straight = JSON.stringify(routeAround({ source: a, target: b }));
        console.log(JSON.stringify([
            lost.map((box) => routeAround({ source: a, target: box })), lost.map((box) => routeAround({ source: box, target: b, obstacles: [wall] })),
            lost.map((box) => JSON.stringify(routeAround({ source: a, target: b, obstacles: [box] })) === straight),
            routeAround({ source: a, target: b, sourceExit: { side: 'right', t: 'half' } }),
        ]));`;
    const { stdout, status, error } = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20000 });
    assert.equal(status, 0, String(error || 'failed'));
    const none = Array(5).fill(null);
    assert.deepEqual(JSON.parse(stdout), [none, none, Array(5).fill(true), null]);
});

test('routing auto: the edge goes around the nodes in its way, but not around what holds its own ends', () => {
    const doc = sample('class-connectors');
    const layout = lay(doc);
    const node = (id) => layout.nodes.find((n) => n.id === id).rect;
    const teaches = layout.edges.find((e) => e.id === 'r_teaches').points;
    assert.ok(axisAligned(teaches), JSON.stringify(teaches));
    for (const id of ['c_dept', 'c_student', 'c_person', 'c_course', 'n_route']) assert.equal(crosses(teaches.slice(1, -1), node(id), 10), false, `clear of ${id}`);
    assert.deepEqual(teaches[0], { x: node('c_teacher').x + node('c_teacher').w, y: node('c_teacher').y + node('c_teacher').h * 0.75 }, 'from its fixed connection point');
    assert.equal(teaches.at(-1).x, node('c_room').x, 'into the side of Room that faces it');
    assert.ok(Math.max(...teaches.map((p) => p.y)) > node('c_dept').y + node('c_dept').h, 'under Department');
    // the straight line would have gone right through
    view(doc, 'r_teaches', 'edges').routing = 'straight';
    assert.equal(crosses(lay(doc).edges.find((e) => e.id === 'r_teaches').points, node('c_dept')), true);
    // waypoints set by hand always win
    Object.assign(view(doc, 'r_teaches', 'edges'), { routing: 'auto', waypoints: [{ x: 300, y: 400 }] });
    assert.equal(lay(doc).edges.find((e) => e.id === 'r_teaches').points.length, 3);
    delete view(doc, 'r_teaches', 'edges').waypoints;
    // a package around Teacher is not an obstacle for Teacher's own edge
    const pkg = { id: 'p_staff', kind: 'package', name: 'staff', members: ['c_teacher'] };
    doc.model.elements.push(pkg);
    doc.diagrams[0].nodes.push({ ref: 'p_staff', x: 30, y: 420, w: 220, h: 140 });
    valid(doc);
    const boxed = lay(doc).edges.find((e) => e.id === 'r_teaches').points;
    assert.ok(axisAligned(boxed) && boxed.length >= 2 && boxed[0].x === node('c_teacher').x + node('c_teacher').w, JSON.stringify(boxed));
    assert.equal(crosses(boxed.slice(1, -1), node('c_dept'), 10), false);
    assert.ok(schema.$defs.edge.properties.routing.enum.includes('auto'));
});

/* ───────────────────────── an association that is an entity ───────────────────────── */

test('an association with attributes or operations of its own is drawn with its class box, tied to the middle of the line', () => {
    const doc = sample('class-connectors');
    valid(doc);
    assert.equal(isAssociationClass(rel(doc, 'r_enroll')), true);
    assert.equal(isAssociationClass(rel(doc, 'r_teaches')), false);
    const layout = lay(doc);
    const edge = layout.edges.find((e) => e.id === 'r_enroll');
    const box = edge.classBox;
    assert.deepEqual(box.content.compartments.map((c) => c.lines.map((l) => l.text)), [['Enrollment'], ['+grade : Grade [0..1]', '+enrolledAt : Date'], ['+withdraw()']]);
    const mid = { x: (edge.points[0].x + edge.points[1].x) / 2, y: edge.points[0].y };
    assert.deepEqual(edge.classLink.points[0], mid, 'the dashed line starts at the middle of the association');
    assert.deepEqual(edge.classLink.points[1], { x: mid.x, y: box.rect.y }, '…and ends on the box, which hangs under a flat line');
    assert.equal(Math.round(box.rect.x + box.rect.w / 2), mid.x);
    assert.deepEqual(edge.labels.map((l) => l.key).sort(), ['sourceMultiplicity', 'sourceRole', 'targetMultiplicity', 'targetRole'], 'the name is in the box, not on the line');
    assert.ok(layout.bounds.y + layout.bounds.h >= box.rect.y + box.rect.h, 'the box counts towards the extent of the diagram');
    assert.equal(layout.edges.find((e) => e.id === 'r_teaches').classBox, undefined);
    // drawn and hit like a class; the hit selects the relation
    const plan = buildRenderPlan(layout, { notation });
    assert.ok(plan.ops.some((op) => op.classBox === 'r_enroll' && op.op === 'rect'));
    assert.ok(plan.ops.some((op) => op.classBox === 'r_enroll' && op.op === 'text' && op.text === '+withdraw()'));
    const hit = plan.hits.find((h) => h.part === 'classBox');
    assert.deepEqual([hit.kind, hit.id, hit.shape, hit.x, hit.y], ['edge', 'r_enroll', 'rect', box.rect.x, box.rect.y]);
    // the box is moved like a label
    setLabelOffset(doc, 'd_connectors', 'r_enroll', 'classBox', { dx: 120, dy: 40 });
    valid(doc);
    const moved = lay(doc).edges.find((e) => e.id === 'r_enroll');
    assert.deepEqual([moved.classBox.rect.x - box.rect.x, moved.classBox.rect.y - box.rect.y], [120, 40]);
    assert.deepEqual(moved.classLink.points[0], mid, 'the tie still starts at the middle of the line');
    // beside a steep line
    view(doc, 'c_course').x = 60;
    view(doc, 'c_course').y = 560;
    setLabelOffset(doc, 'd_connectors', 'r_enroll', 'classBox', null);
    const steep = lay(doc).edges.find((e) => e.id === 'r_enroll');
    assert.ok(steep.classBox.rect.x > Math.max(...steep.points.map((p) => p.x)), 'to the right of a vertical line');
    const { created, expected } = golden('class-connectors.plan.json', buildRenderPlan(layoutDiagram(sample('class-connectors'), 'd_connectors', { notation, rules, measurer }), { notation }));
    if (created) console.log('    (golden file created: tests/golden/class-connectors.plan.json)');
    assert.deepEqual(JSON.parse(JSON.stringify(buildRenderPlan(layoutDiagram(sample('class-connectors'), 'd_connectors', { notation, rules, measurer }), { notation }))), expected);
});

test('only an association can be an entity; a separate class named as the association class is still drawn as before', () => {
    const doc = sample('class-diagram');
    rel(doc, 'r_card_gen').attributes = [{ name: 'x' }];
    const { valid: ok, issues } = validateDocument(doc, { schema, rules });
    assert.equal(ok, false);
    assert.match(issues.find((i) => i.id === 'r_card_gen').message, /only an association can/);
    const advanced = sample('class-advanced');
    const edge = lay(advanced).edges.find((e) => e.id === 'r_student_course');
    assert.equal(edge.classBox, undefined);
    assert.ok(edge.classLink, 'tied to the class node it names');
    assert.ok(edge.labels.every((l) => l.key !== 'classBox'));
    // an association may carry members in a new document too
    const fresh = createEmptyDocument({});
    fresh.model.elements.push({ id: 'a', kind: 'class', name: 'A' }, { id: 'b', kind: 'class', name: 'B' });
    fresh.model.relations.push({ id: 'r', kind: 'association', source: 'a', target: 'b', name: 'Link', operations: [{ name: 'check', params: [] }] });
    fresh.diagrams[0].nodes.push({ ref: 'a', x: 0, y: 0 }, { ref: 'b', x: 300, y: 0 });
    fresh.diagrams[0].edges.push({ ref: 'r', routing: 'auto', labels: { classBox: { dx: 0, dy: 20 } } });
    valid(fresh);
    assert.equal(lay(fresh).edges[0].classBox.content.compartments.length, 3);
    assert.ok(getDiagram(fresh, 'd_1') && addDiagram && assignContainer, 'the edit API is the one the Studio uses');
});
