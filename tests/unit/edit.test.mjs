// edit.js — every mutation keeps the document valid (schema + semantic rules) and honours the JSON rule tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    EditError, paletteFor, placementOf, containerKinds, borderHostKinds, usedIds, timelineOrder, moveTimelineItem, addElement, addMessage,
    canConnect, addRelation, removeItems, updateItem, updateDiagram, updateView, moveNodes, setNodeRect, setWaypoints,
    setLifelineX, containerOf, assignContainer, descendantsOf, addDiagram, removeDiagram, orphanIds, newId,
} from '../../src/frontend/uml/model/edit.js';
import { createEmptyDocument, createIndex, getDiagram } from '../../src/frontend/uml/model/document.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { schema, rules, notation, defaults, measurer, sample } from './helpers.mjs';

const T = { rules, defaults, notation };
function assertValid(doc, label = 'document') {
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.ok(valid, `${label}: ${issues.filter((i) => i.severity === 'error').map((i) => `${i.path || ''} ${i.message}`).join('; ')}`);
}
const throwsCode = (fn, code) => assert.throws(fn, (e) => e instanceof EditError && e.code === code, `expected EditError ${code}`);
const el = (doc, id) => createIndex(doc).elements.get(id);
const rel = (doc, id) => createIndex(doc).relations.get(id);

test('palette comes from diagram-rules.json: kinds, placement and message kinds', () => {
    const cls = paletteFor('class', T);
    // a custom shape is placed from the shape library, not from one palette entry
    assert.deepEqual(cls.elements.map((e) => e.kind), rules.diagrams.class.elements.filter((kind) => kind !== 'shape'));
    assert.deepEqual(cls.library, ['shape']);
    assert.ok(cls.elements.every((e) => e.placement === 'node'));
    assert.deepEqual(cls.relations.map((r) => r.kind), rules.diagrams.class.relations);

    const seq = paletteFor('sequence', T);
    assert.deepEqual(seq.elements.filter((e) => e.kind === 'message').map((e) => e.messageKind), ['sync', 'async', 'reply', 'create', 'delete', 'lost', 'found']);
    assert.equal(seq.elements.find((e) => e.kind === 'lifeline').placement, 'lifeline');
    assert.equal(seq.elements.find((e) => e.kind === 'fragment').placement, 'fragment');
    assert.equal(seq.elements.find((e) => e.kind === 'stateInvariant').placement, 'timelineItem');
    assert.equal(seq.elements.find((e) => e.kind === 'note').placement, 'node');
    assert.equal(seq.elements.find((e) => e.kind === 'continuation').placement, 'timelineItem');
    assert.equal(seq.elements.find((e) => e.kind === 'durationConstraint').placement, 'span');
    assert.deepEqual(borderHostKinds(rules, 'activity'), ['action']);
    assert.deepEqual(borderHostKinds(rules, 'class'), []);
    assert.ok(paletteFor('activity', T).elements.some((e) => e.kind === 'pin') && paletteFor('class', T).elements.some((e) => e.kind === 'naryAssociation'));

    const tim = paletteFor('timing', T);
    assert.ok(!tim.elements.some((e) => e.kind === 'timeline'), 'timelines are created with their lifeline');
    assert.equal(placementOf(rules, 'timing', 'timeline'), 'none');
    assert.deepEqual(containerKinds(rules, 'statemachine'), ['state']);
    assert.ok(containerKinds(rules, 'usecase').includes('subject'));
    assert.deepEqual(paletteFor('nope', T), { elements: [], relations: [], library: [] });
});

test('every palette entry of every diagram type can be created on an empty document and stays valid', () => {
    for (const type of Object.keys(rules.diagrams)) {
        const doc = createEmptyDocument({ diagramType: type });
        const id = doc.diagrams[0].id;
        if (type === 'sequence' || type === 'timing') doc.diagrams[0].lifelines = [];
        const palette = paletteFor(type, T);
        // lifelines first: messages and timeline items hang on them
        const order = [...palette.elements].sort((a, b) => (a.placement === 'lifeline' ? -1 : 0) - (b.placement === 'lifeline' ? -1 : 0));
        let x = 100;
        for (const entry of order) {
            if (entry.placement === 'node') {
                addElement(doc, id, entry.kind, { ...T, x, y: 100, grid: 10 });
                if (entry.kind === 'lifeline') addElement(doc, id, entry.kind, { ...T, x: x + 200, y: 100 });
            } else if (entry.placement === 'lifeline') {
                addElement(doc, id, entry.kind, { ...T, x, y: 0 });
                addElement(doc, id, entry.kind, { ...T, x: x + 200, y: 0 });
            } else if (entry.placement === 'message') {
                const lifelines = doc.model.elements.filter((e) => e.kind === 'lifeline').map((e) => e.id);
                const source = entry.messageKind === 'found' ? null : lifelines[0];
                const target = entry.messageKind === 'lost' ? null : lifelines[1];
                addMessage(doc, id, { ...T, source, target, messageKind: entry.messageKind, time: 2 });
            } else if (entry.placement === 'timelineItem') {
                addElement(doc, id, entry.kind, { ...T, covered: [doc.diagrams[0].lifelines[0].ref] });
            } else if (entry.placement === 'fragment') {
                const first = timelineOrder(doc, doc.diagrams[0]).find((e) => e.kind === 'message');
                addElement(doc, id, entry.kind, { ...T, messages: [first.id] });
            } else if (entry.placement === 'span') {
                const covered = [doc.diagrams[0].lifelines[0].ref];
                const messages = timelineOrder(doc, doc.diagrams[0]).filter((e) => e.kind === 'message').slice(0, 2).map((e) => e.id);
                addElement(doc, id, entry.kind, type === 'timing' ? { ...T, covered, time: 3 } : { ...T, covered, messages });
            } else if (entry.placement === 'task') {
                addElement(doc, id, entry.kind, { ...T, today: '2026-03-02' });
            } else if (entry.placement === 'arranged') {
                // where the chart puts what is dropped at a point, in its own terms
                const chart = layoutDiagram(doc, id, { notation, rules, measurer }).chart;
                addElement(doc, id, entry.kind, { ...T, at: chart.place({ x: 200, y: 160 }, { kind: entry.kind }) });
            } else {
                assert.fail(`${type}: unhandled placement "${entry.placement}" for ${entry.kind}`);
            }
            x += 240;
        }
        assertValid(doc, type);
        const layout = layoutDiagram(doc, id, { notation, rules, measurer });
        const plan = buildRenderPlan(layout, { notation });
        assert.ok(plan.ops.length > 0, `${type}: renders`);
        const shown = usedIds(doc, doc.diagrams[0]);
        for (const e of doc.model.elements) assert.ok(shown.has(e.id), `${type}: ${e.id} is shown`);
    }
});

test('addElement: default name is numbered, the node is centred on the point and snapped to the grid', () => {
    const doc = sample('class-diagram');
    const a = addElement(doc, 'd_domain', 'class', { ...T, x: 503, y: 247, grid: 10 });
    const b = addElement(doc, 'd_domain', 'class', { ...T, x: 800, y: 247, grid: 10 });
    assert.equal(el(doc, a.id).name, 'Class1');
    assert.equal(el(doc, b.id).name, 'Class2');
    const view = doc.diagrams[0].nodes.find((n) => n.ref === a.id);
    assert.deepEqual(view, { ref: a.id, x: 420, y: 200, w: 160, h: 90 });
    const note = addElement(doc, 'd_domain', 'note', { ...T, x: 0, y: 0 });
    assert.equal(el(doc, note.id).text, 'Note');
    assert.equal(el(doc, note.id).name, undefined);
    const en = addElement(doc, 'd_domain', 'enumeration', { ...T, x: 0, y: 0, props: { name: 'Colour' } });
    assert.deepEqual(el(doc, en.id).literals, ['LITERAL_A', 'LITERAL_B']);
    assert.equal(el(doc, en.id).name, 'Colour');
    assertValid(doc);
    throwsCode(() => addElement(doc, 'd_domain', 'actor', T), 'diagram-kind');
    throwsCode(() => addElement(doc, 'nope', 'class', T), 'missing');
});

test('symbols without a stored size are centred using the notation size and keep no w/h', () => {
    const doc = sample('activity-diagram');
    const { id } = addElement(doc, 'd_act', 'initial', { ...T, x: 100, y: 100 });
    assert.deepEqual(doc.diagrams[0].nodes.find((n) => n.ref === id), { ref: id, x: 90, y: 90 });
    const d = addElement(doc, 'd_act', 'decision', { ...T, x: 200, y: 200 });
    assert.deepEqual(doc.diagrams[0].nodes.find((n) => n.ref === d.id), { ref: d.id, x: 180, y: 180 });
    assertValid(doc);
});

test('a shape drawn from its legend entry is centred as well, whatever its kind and however it lies', () => {
    for (const [type, kind, props] of [
        ['floorPlan', 'opening', { openingType: 'doubleDoor' }], ['floorPlan', 'opening', { openingType: 'door', rotation: 90 }], ['electrical', 'circuitPart', { partType: 'battery' }],
        ['network', 'netDevice', { deviceType: 'router' }], ['flowchart', 'flowStep', { stepType: 'decision' }], ['bpmn', 'bpmnEvent', { eventType: 'end' }], ['c4', 'c4System', {}],
    ]) {
        const doc = createEmptyDocument({ diagramType: type });
        const { id } = addElement(doc, doc.diagrams[0].id, kind, { ...T, x: 400, y: 300, props });
        const { rect } = layoutDiagram(doc, doc.diagrams[0].id, { notation, measurer, rules }).nodes.find((node) => node.id === id);
        assert.deepEqual([rect.x + rect.w / 2, rect.y + rect.h / 2].map(Math.round), [400, 300], `${kind} ${JSON.stringify(props)}: ${JSON.stringify(rect)}`);
        assertValid(doc, kind);
    }
});

test('canConnect / addRelation enforce diagram rules and relation end constraints', () => {
    const doc = sample('class-diagram');
    const ok = (kind, s, t) => canConnect(doc, 'd_domain', kind, s, t, { rules });
    assert.deepEqual(ok('association', 'c_order', 'c_product'), { ok: true });
    assert.equal(ok('generalization', 'c_order', 'i_discount').reason, 'same-kind');
    assert.equal(ok('realization', 'c_order', 'c_item').reason, 'target-kind');
    assert.equal(ok('realization', 'i_discount', 'i_discount').reason, 'self');
    assert.equal(ok('anchor', 'c_order', 'n_1').reason, 'source-kind');
    assert.deepEqual(ok('anchor', 'n_1', 'r_order_item'), { ok: true }, 'a note may anchor to a relation');
    assert.equal(ok('association', 'c_order', 'r_order_item').reason, 'missing');
    assert.equal(ok('include', 'c_order', 'c_item').reason, 'diagram-kind');
    assert.deepEqual(ok('association', 'c_order', 'c_order'), { ok: true }, 'self association is allowed');
    assert.equal(ok('generalization', 'c_order', 'c_order').reason, 'self');
    assert.equal(ok('association', 'c_order', 'ghost').reason, 'missing');

    const r = addRelation(doc, 'd_domain', 'generalization', 'c_item', 'c_product', T);
    assert.deepEqual(rel(doc, r.id), { id: r.id, kind: 'generalization', source: 'c_item', target: 'c_product' });
    assert.deepEqual(doc.diagrams[0].edges.at(-1), { ref: r.id, routing: 'straight' });
    throwsCode(() => addRelation(doc, 'd_domain', 'realization', 'c_order', 'c_item', T), 'target-kind');
    assertValid(doc);

    // an element that the diagram does not show cannot be connected
    doc.model.elements.push({ id: 'c_hidden', kind: 'class', name: 'Hidden' });
    assert.equal(ok('association', 'c_order', 'c_hidden').reason, 'not-shown');

    const cmp = sample('component-diagram');
    const comps = cmp.model.elements.filter((e) => e.kind === 'component');
    const asm = addRelation(cmp, cmp.diagrams[0].id, 'assembly', comps[0].id, comps[1].id, T);
    assert.equal(rel(cmp, asm.id).interfaceName, 'IService', 'relation defaults are applied');
    assertValid(cmp);
});

test('sequence: messages are inserted on the time axis and renumbered; lost / found keep a null end', () => {
    const doc = sample('sequence-diagram');
    const d = doc.diagrams[0];
    const before = timelineOrder(doc, d).map((e) => e.id);
    assert.deepEqual(before.slice(0, 4), ['iu_auth', 'm01', 'm02', 'm03']);
    const { id } = addMessage(doc, 'd_sd', { ...T, source: 'll_ui', target: 'll_service', messageKind: 'async', before: 'm03', label: 'ping()' });
    const after = timelineOrder(doc, d).map((e) => e.id);
    assert.deepEqual(after.slice(0, 5), ['iu_auth', 'm01', 'm02', id, 'm03']);
    assert.deepEqual(timelineOrder(doc, d).map((e) => e.order), after.map((_, i) => i + 1), 'order is 1…n');
    assert.equal(el(doc, id).label, 'ping()');

    const lost = addMessage(doc, 'd_sd', { ...T, source: 'll_repo', target: null, messageKind: 'lost' });
    assert.equal(el(doc, lost.id).target, null);
    assert.equal(timelineOrder(doc, d).at(-1).id, lost.id, 'no `before` appends');
    throwsCode(() => addMessage(doc, 'd_sd', { ...T, source: null, target: 'll_ui', messageKind: 'sync' }), 'message-end');
    throwsCode(() => addMessage(doc, 'd_sd', { ...T, source: 'll_ui', target: 'n_1', messageKind: 'sync' }), 'message-end');
    throwsCode(() => addMessage(doc, 'd_sd', { ...T, source: null, target: null, messageKind: 'lost' }), 'message-end');

    assert.equal(moveTimelineItem(doc, 'd_sd', 'm01', 'm03'), true);
    assert.deepEqual(timelineOrder(doc, d).map((e) => e.id).slice(0, 5), ['iu_auth', 'm02', id, 'm01', 'm03']);
    assert.equal(moveTimelineItem(doc, 'd_sd', 'm01', 'm03'), false, 'already there');
    moveTimelineItem(doc, 'd_sd', 'iu_auth', null);
    assert.equal(timelineOrder(doc, d).at(-1).id, 'iu_auth');
    throwsCode(() => moveTimelineItem(doc, 'd_sd', 'n_1', null), 'missing');
    assertValid(doc);
});

test('sequence: lifelines, state invariants, interaction uses and fragments', () => {
    const doc = sample('sequence-diagram');
    const ll = addElement(doc, 'd_sd', 'lifeline', { ...T, x: 1500, y: 0, grid: 10 });
    assert.deepEqual(doc.diagrams[0].lifelines.at(-1), { ref: ll.id, x: 1460 });
    assert.equal(el(doc, ll.id).classifier, 'Class');

    const inv = addElement(doc, 'd_sd', 'stateInvariant', { ...T, covered: [ll.id, 'ghost'], before: 'm02' });
    assert.deepEqual(el(doc, inv.id).covered, [ll.id]);
    assert.equal(timelineOrder(doc, doc.diagrams[0])[2].id, inv.id);
    throwsCode(() => addElement(doc, 'd_sd', 'stateInvariant', { ...T, covered: [] }), 'needs-lifeline');

    const frag = addElement(doc, 'd_sd', 'fragment', { ...T, messages: ['m12', 'm13', 'n_1'] });
    assert.deepEqual(el(doc, frag.id).operands, [{ messages: ['m12', 'm13'] }]);
    assert.equal(el(doc, frag.id).operator, 'opt');
    throwsCode(() => addElement(doc, 'd_sd', 'fragment', { ...T, messages: [] }), 'needs-messages');
    assertValid(doc);
    const layout = layoutDiagram(doc, 'd_sd', { notation, rules, measurer });
    assert.ok(layout.sequence.fragments.some((f) => f.id === frag.id), 'the new fragment is laid out');
    assert.ok(layout.sequence.invariants.some((v) => v.id === inv.id));

    setLifelineX(doc, 'd_sd', { [ll.id]: 50 });
    assert.equal(doc.diagrams[0].lifelines[0].ref, ll.id, 'lifelines stay sorted left to right');
    assert.equal(setLifelineX(doc, 'd_sd', { [ll.id]: 50 }), false);
});

test('sequence: gates, continuations and duration constraints', () => {
    const doc = sample('sequence-diagram');
    const d = doc.diagrams[0];
    // a message through a gate has a null end without being lost / found
    const gate = addMessage(doc, 'd_sd', { ...T, source: null, sourceGate: true, target: 'll_customer', messageKind: 'async', before: 'm01' });
    assert.deepEqual([el(doc, gate.id).source, el(doc, gate.id).sourceGate, el(doc, gate.id).messageKind], [null, true, 'async']);
    throwsCode(() => addMessage(doc, 'd_sd', { ...T, source: 'll_ui', sourceGate: true, target: 'll_service' }), 'message-end');
    throwsCode(() => addMessage(doc, 'd_com', { ...T, source: null, sourceGate: true, target: 'll_ui' }), 'missing');

    const cont = addElement(doc, 'd_sd', 'continuation', { ...T, covered: ['ll_ui', 'll_service'], before: 'm03' });
    assert.equal(el(doc, cont.id).name, 'continue');
    assert.ok(timelineOrder(doc, d).some((e) => e.id === cont.id), 'a continuation takes a place on the time axis');

    const span = addElement(doc, 'd_sd', 'durationConstraint', { ...T, covered: ['ll_ui'], messages: ['m08', 'm02', 'm05'] });
    assert.deepEqual([el(doc, span.id).source, el(doc, span.id).target, el(doc, span.id).covered], ['m02', 'm08', ['ll_ui']], 'first and last of the chosen messages, in time order');
    assert.equal(el(doc, span.id).condition, '{0..5}');
    throwsCode(() => addElement(doc, 'd_sd', 'durationConstraint', { ...T, covered: ['ll_ui'], messages: ['m02'] }), 'needs-two-messages');
    throwsCode(() => addElement(doc, 'd_sd', 'durationConstraint', { ...T, covered: [], messages: ['m02', 'm03'] }), 'needs-lifeline');
    assertValid(doc);
    const layout = layoutDiagram(doc, 'd_sd', { notation, rules, measurer });
    assert.ok(layout.sequence.durations.some((x) => x.id === span.id) && layout.sequence.continuations.some((x) => x.id === cont.id));
    assert.ok(layout.sequence.messages.find((m) => m.id === gate.id).gate);

    // a duration constraint cannot outlive either of the messages it measures between
    const gone = removeItems(doc, ['m08']);
    assert.ok(gone.includes(span.id));
    assertValid(doc);

    const tim = sample('timing-diagram');
    const interval = addElement(tim, 'd_tim', 'durationConstraint', { ...T, covered: ['ll_gw'], time: 11 });
    assert.deepEqual([el(tim, interval.id).time, el(tim, interval.id).duration], [11, 1], 'clamped to the end of the time axis');
    assertValid(tim);
    assert.equal(layoutDiagram(tim, 'd_tim', { notation, rules, measurer }).timing.durations.length, 1);
});

test('communication: a message creates the link it travels along when there is none', () => {
    const doc = sample('communication-diagram');
    const a = addMessage(doc, 'd_com', { ...T, source: 'll_ui', target: 'll_svc', messageKind: 'async' });
    assert.deepEqual(a.created, [a.id], 'existing link is reused');
    assert.equal(el(doc, a.id).order, 6);
    assert.equal(el(doc, a.id).sequenceNumber, '6');
    const b = addMessage(doc, 'd_com', { ...T, source: 'll_c', target: 'll_repo', messageKind: 'sync' });
    assert.equal(b.created.length, 2);
    const link = rel(doc, b.created[1]);
    assert.deepEqual([link.kind, link.source, link.target], ['link', 'll_c', 'll_repo']);
    assert.ok(doc.diagrams[0].edges.some((v) => v.ref === link.id));
    throwsCode(() => addMessage(doc, 'd_com', { ...T, source: 'll_c', target: 'll_ui', messageKind: 'create' }), 'message-kind');
    assertValid(doc);
    const layout = layoutDiagram(doc, 'd_com', { notation, rules, measurer });
    assert.deepEqual(layout.edges.find((e) => e.id === link.id).messages.map((m) => m.text), ['7: message()']);
});

test('timing: a lifeline comes with its timeline; a message carries its time', () => {
    const doc = sample('timing-diagram');
    const ll = addElement(doc, 'd_tim', 'lifeline', { ...T, x: 0, y: 0 });
    assert.equal(ll.created.length, 2);
    const tl = el(doc, ll.created[1]);
    assert.deepEqual([tl.kind, tl.covered, tl.states], ['timeline', [ll.id], ['Idle', 'Active']]);
    assert.deepEqual(doc.diagrams[0].lifelines.at(-1), { ref: ll.id });
    const m = addMessage(doc, 'd_tim', { ...T, source: 'll_ui', target: ll.id, messageKind: 'async', time: 6.5 });
    assert.equal(el(doc, m.id).time, 6.5);
    assertValid(doc);
    assert.equal(layoutDiagram(doc, 'd_tim', { notation, rules, measurer }).timing.rows.length, 3);
});

test('removeItems cascades to relations, anchors, messages, views and member lists', () => {
    const doc = sample('class-diagram');
    const removed = removeItems(doc, ['c_order']);
    for (const id of ['c_order', 'r_order_item', 'r_customer_order', 'r_order_payment', 'r_order_discount', 'r_order_status', 'r_note']) {
        assert.ok(removed.includes(id), `${id} removed`);
    }
    assert.ok(el(doc, 'n_1'), 'the note itself stays');
    assert.ok(!doc.diagrams[0].nodes.some((n) => n.ref === 'c_order'));
    assert.ok(!doc.diagrams[0].edges.some((e) => removed.includes(e.ref)));
    assertValid(doc);
    assert.deepEqual(removeItems(doc, ['ghost']), []);

    const uc = sample('usecase-diagram');
    removeItems(uc, ['uc_pay', 'r_coupon_order']);
    assert.ok(!el(uc, 's_shop').members.includes('uc_pay'));
    assert.ok(!rel(uc, 'r_note'), 'an anchor to a removed relation goes too');
    assert.ok(!rel(uc, 'r_card_gen'));
    assertValid(uc);

    const seq = sample('sequence-diagram');
    const gone = removeItems(seq, ['ll_gateway']);
    for (const id of ['m04', 'm05', 'm14', 'f_loop', 'r_note']) assert.ok(gone.includes(id), `${id} removed with its lifeline`);
    assert.ok(el(seq, 'f_alt'), 'a fragment that still encloses messages stays');
    assert.ok(!el(seq, 'f_alt').covered.includes('ll_gateway'));
    assertValid(seq);
    removeItems(seq, ['m09']);
    assert.equal(el(seq, 'f_alt').operands.length, 1, 'an emptied operand is dropped');
    assertValid(seq);

    const tim = sample('timing-diagram');
    const g = removeItems(tim, ['ll_gw']);
    assert.ok(g.includes('tl_gw') && g.includes('m_auth') && g.includes('r_note'));
    assertValid(tim);

    const stm = sample('state-machine');
    removeItems(stm, ['st_pending']);
    assert.ok(!el(stm, 'st_active').regions[0].members.includes('st_pending'));
    assertValid(stm);
});

test('updateItem / updateDiagram / updateView set, replace and clear properties', () => {
    const doc = sample('class-diagram');
    assert.equal(updateItem(doc, 'c_order', { name: 'PurchaseOrder', isAbstract: true, stereotypes: ['entity'] }), true);
    assert.equal(el(doc, 'c_order').name, 'PurchaseOrder');
    assert.equal(updateItem(doc, 'c_order', { name: 'PurchaseOrder' }), false, 'no change reported');
    updateItem(doc, 'c_order', { stereotypes: [], documentation: '', id: 'hack', kind: 'actor', __proto__: { x: 1 } });
    assert.equal('stereotypes' in el(doc, 'c_order'), false);
    assert.equal(el(doc, 'c_order').kind, 'class');
    assert.ok(el(doc, 'c_order'), 'id is not patchable');
    updateItem(doc, 'r_order_item', { targetEnd: { role: 'lines', multiplicity: '1..*', navigable: true } });
    assert.equal(rel(doc, 'r_order_item').targetEnd.role, 'lines');
    throwsCode(() => updateItem(doc, 'ghost', {}), 'missing');

    updateDiagram(doc, 'd_domain', { name: 'Domain', editable: false, nodes: [], type: 'usecase' });
    assert.equal(doc.diagrams[0].name, 'Domain');
    assert.equal(doc.diagrams[0].editable, false);
    assert.equal(doc.diagrams[0].type, 'class', 'type and view lists are not patchable');
    assert.equal(doc.diagrams[0].nodes.length, 9);

    updateView(doc, 'd_domain', 'i_discount', { variant: 'alternate' });
    assert.equal(doc.diagrams[0].nodes.find((n) => n.ref === 'i_discount').variant, 'alternate');
    updateView(doc, 'd_domain', 'r_order_item', { routing: 'orthogonal' });
    assert.equal(doc.diagrams[0].edges.find((e) => e.ref === 'r_order_item').routing, 'orthogonal');
    throwsCode(() => updateView(doc, 'd_domain', 'ghost', {}), 'missing');
    assertValid(doc);

    const seq = sample('sequence-diagram');
    updateItem(seq, 'm14', { target: null, label: 'gone' });
    assert.equal(el(seq, 'm14').target, null, 'a lost message keeps its null end');
});

test('moveNodes carries nested members and inner waypoints; setNodeRect and setWaypoints store rounded values', () => {
    const doc = sample('usecase-diagram');
    const nodes = () => Object.fromEntries(doc.diagrams[0].nodes.map((n) => [n.ref, { x: n.x, y: n.y }]));
    const before = nodes();
    doc.diagrams[0].edges.find((e) => e.ref === 'r_order_pay').waypoints = [{ x: 500, y: 300 }];
    doc.diagrams[0].edges.find((e) => e.ref === 'r_cust_order').waypoints = [{ x: 200, y: 200 }];
    const moved = moveNodes(doc, 'd_uc', ['s_shop'], 30, -20);
    const after = nodes();
    assert.equal(moved.length, 8, 'the subject and its seven use cases');
    for (const id of ['s_shop', 'uc_browse', 'uc_pay']) {
        assert.deepEqual(after[id], { x: before[id].x + 30, y: before[id].y - 20 });
    }
    assert.deepEqual(after.a_customer, before.a_customer, 'actors outside the subject stay');
    assert.deepEqual(doc.diagrams[0].edges.find((e) => e.ref === 'r_order_pay').waypoints, [{ x: 530, y: 280 }], 'both ends moved');
    assert.deepEqual(doc.diagrams[0].edges.find((e) => e.ref === 'r_cust_order').waypoints, [{ x: 200, y: 200 }], 'one end stayed');
    assert.deepEqual(moveNodes(doc, 'd_uc', ['s_shop'], 0, 0), []);
    assert.deepEqual([...descendantsOf(doc, ['uc_pay'])], ['uc_pay']);

    setNodeRect(doc, 'd_uc', 'uc_pay', { x: 10.4, y: 20.6, w: 180.2, h: -5 });
    const v = doc.diagrams[0].nodes.find((n) => n.ref === 'uc_pay');
    assert.deepEqual([v.x, v.y, v.w, v.h], [10, 21, 180, 0]);
    setWaypoints(doc, 'd_uc', 'r_cust_order', [{ x: 1.4, y: 2.6 }, { x: 3, y: 4 }]);
    assert.deepEqual(doc.diagrams[0].edges.find((e) => e.ref === 'r_cust_order').waypoints, [{ x: 1, y: 3 }, { x: 3, y: 4 }]);
    setWaypoints(doc, 'd_uc', 'r_cust_order', []);
    assert.equal('waypoints' in doc.diagrams[0].edges.find((e) => e.ref === 'r_cust_order'), false);
    throwsCode(() => setNodeRect(doc, 'd_uc', 'ghost', { x: 0, y: 0 }), 'missing');
    assertValid(doc);
});

test('assignContainer nests through members, or regions for a state, and refuses cycles', () => {
    const doc = sample('usecase-diagram');
    assert.equal(containerOf(doc, 'uc_pay'), 's_shop');
    assert.equal(assignContainer(doc, 'uc_pay', null), true);
    assert.equal(containerOf(doc, 'uc_pay'), null);
    assert.equal(assignContainer(doc, 'uc_pay', null), false);
    assert.equal(assignContainer(doc, 'uc_pay', 's_shop'), true);
    assert.throws(() => assignContainer(doc, 'nowhere', 's_shop'), (error) => error.code === 'missing');
    assert.equal(el(doc, 's_shop').members.at(-1), 'uc_pay');
    throwsCode(() => assignContainer(doc, 's_shop', 's_shop'), 'inside-itself');
    assertValid(doc);

    const stm = sample('state-machine');
    assignContainer(stm, 'st_review', 'st_new');
    assert.deepEqual(el(stm, 'st_new').regions, [{ members: ['st_review'] }]);
    assignContainer(stm, 'st_review', 'st_active', { region: 1 });
    assert.equal('regions' in el(stm, 'st_new'), false, 'an emptied state is simple again');
    assert.ok(el(stm, 'st_active').regions[1].members.includes('st_review'));
    throwsCode(() => assignContainer(stm, 'st_active', 'st_pending'), 'inside-itself');
    assertValid(stm);
});

test('diagrams: add with defaults, remove with purge, orphans, last diagram is kept', () => {
    const doc = sample('class-diagram');
    const a = addDiagram(doc, 'sequence', T);
    const d = getDiagram(doc, a.id);
    assert.deepEqual([d.type, d.name, d.lifelines, d.editable], ['sequence', 'Interaction', [], true]);
    const t = addDiagram(doc, 'timing', T);
    assert.equal(getDiagram(doc, t.id).timeAxis.unit, 's');
    assert.equal(getDiagram(doc, addDiagram(doc, 'sequence', T).id).name, 'Interaction 2');
    throwsCode(() => addDiagram(doc, 'nope', T), 'diagram-kind');

    const l1 = addElement(doc, a.id, 'lifeline', { ...T, x: 100 });
    const l2 = addElement(doc, a.id, 'lifeline', { ...T, x: 300 });
    addMessage(doc, a.id, { ...T, source: l1.id, target: l2.id });
    assertValid(doc);
    assert.deepEqual(orphanIds(doc), []);
    const purged = removeDiagram(doc, a.id);
    assert.equal(purged.length, 3, 'two lifelines and a message');
    assert.ok(!el(doc, l1.id));
    assert.equal(doc.model.elements.length, 9, 'the class diagram is untouched');
    assertValid(doc);

    const single = createEmptyDocument();
    throwsCode(() => removeDiagram(single, 'd_1'), 'last-diagram');
    single.model.elements.push({ id: 'stray', kind: 'class', name: 'Stray' });
    assert.deepEqual(orphanIds(single), ['stray']);
    assert.equal(newId(single, 'd'), 'd_2');
});
