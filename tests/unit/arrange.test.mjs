// How a diagram arranges its items: groups (selected and moved as one), layers (shown, hidden, locked, drawn
// bottom to top) and the drawing order within a layer. All of it is data of the diagram and goes through edit.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    EditError, groupNodes, ungroupNodes, topGroupOf, groupNodeIds, expandGroups, groupsWithin, removeItems, copyItems, pasteItems,
    alignNodes, distributeNodes, addLayer, updateLayer, removeLayer, moveLayer, setLayer, layerOf, layerOfView, layerItems,
    isLayerBlocked, reorderItems, ORDER_ACTIONS, updateDiagram, addDiagram,
} from '../../src/frontend/uml/model/edit.js';
import { cloneJson, getDiagram } from '../../src/frontend/uml/model/document.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { sample, schema, rules, defaults, notation, measurer } from './helpers.mjs';

const D = 'd_domain';
const lay = (doc, id = doc.diagrams[0].id) => layoutDiagram(doc, id, { notation, rules, measurer, showFrame: false });
const plan = (doc) => buildRenderPlan(lay(doc), { notation });
const rectsOf = (doc) => new Map(lay(doc).nodes.map((n) => [n.id, n.rect]));
const valid = (doc) => { const { valid: ok, issues } = validateDocument(doc, { schema, rules }); assert.ok(ok, JSON.stringify(issues.filter((i) => i.severity === 'error').slice(0, 3))); };
const errorsOf = (doc) => validateDocument(doc, { schema, rules }).issues.filter((i) => i.severity === 'error').map((i) => i.message);
const code = (fn) => { try { fn(); return null; } catch (error) { assert.ok(error instanceof EditError, String(error)); return error.code; } };
const view = (doc, ref, list = 'nodes') => doc.diagrams[0][list].find((v) => v.ref === ref);
const order = (doc, list = 'nodes') => doc.diagrams[0][list].map((v) => v.ref);

/* ───────────────────────── groups ───────────────────────── */

test('a group is data of the diagram: its members are selected together and a group can hold a group', () => {
    const doc = sample('class-diagram');
    const diagram = getDiagram(doc, D);
    const made = groupNodes(doc, D, ['c_order', 'c_item', 'r_order_item', 'nothing']);
    valid(doc);
    assert.deepEqual(made, { id: 'group_1', members: ['c_order', 'c_item'] }, 'only nodes of the diagram become members');
    assert.deepEqual(diagram.groups, [{ id: 'group_1', members: ['c_order', 'c_item'] }]);
    assert.equal(topGroupOf(diagram, 'c_item').id, 'group_1');
    assert.equal(topGroupOf(diagram, 'c_product'), null);
    assert.deepEqual(expandGroups(doc, D, ['c_item']), ['c_item', 'c_order'], 'a click on one member selects the group');
    assert.deepEqual(expandGroups(doc, D, ['c_product', 'r_note']), ['c_product', 'r_note'], 'what is in no group stays as it is');

    // grouping a member of a group with another node nests the whole group
    const outer = groupNodes(doc, D, ['c_item', 'c_product'], { name: 'Catalogue' });
    valid(doc);
    assert.deepEqual(outer.members, ['group_1', 'c_product']);
    assert.deepEqual(diagram.groups[1], { id: 'group_2', name: 'Catalogue', members: ['group_1', 'c_product'] });
    assert.equal(topGroupOf(diagram, 'c_order').id, 'group_2');
    assert.deepEqual(groupNodeIds(diagram, 'group_2'), ['c_order', 'c_item', 'c_product']);
    assert.deepEqual(expandGroups(doc, D, ['c_product']), ['c_product', 'c_order', 'c_item']);
    assert.deepEqual(groupsWithin(doc, D, ['c_order', 'c_item', 'c_product', 'c_customer']), [{ id: 'group_2', name: 'Catalogue', nodes: ['c_order', 'c_item', 'c_product'] }]);
    assert.deepEqual(groupsWithin(doc, D, ['c_order', 'c_item']), [], 'only part of the outermost group is chosen');

    // what is one group already cannot be grouped again; one node is no group
    assert.equal(code(() => groupNodes(doc, D, ['c_order', 'c_item', 'c_product'])), 'group');
    assert.equal(code(() => groupNodes(doc, D, ['c_customer'])), 'group');

    // ungrouping takes the outermost group apart: the group inside it is a group again
    assert.deepEqual(ungroupNodes(doc, D, ['c_order']), ['group_2']);
    assert.deepEqual(diagram.groups, [{ id: 'group_1', members: ['c_order', 'c_item'] }]);
    assert.deepEqual(ungroupNodes(doc, D, ['c_item']), ['group_1']);
    assert.equal('groups' in diagram, false, 'no groups left: the property goes');
    assert.deepEqual(ungroupNodes(doc, D, ['c_item']), []);
    valid(doc);
});

test('groups follow what happens to their members: delete, copy and paste, align', () => {
    const doc = sample('class-diagram');
    const diagram = getDiagram(doc, D);
    groupNodes(doc, D, ['c_order', 'c_item']);
    groupNodes(doc, D, ['c_order', 'c_product']);          // group_2 = [group_1, c_product]
    removeItems(doc, ['c_item']);
    valid(doc);
    assert.deepEqual(diagram.groups, [{ id: 'group_2', members: ['c_order', 'c_product'] }], 'a group of one dissolves; its member moves up into the outer group');
    removeItems(doc, ['c_product']);
    assert.equal('groups' in diagram, false);
    valid(doc);

    // a group that is copied whole is pasted as a group; one copied in part is not
    const fresh = sample('class-diagram');
    groupNodes(fresh, D, ['c_payment', 'c_card']);
    const clip = copyItems(fresh, D, ['c_payment', 'c_card', 'e_status']);
    assert.deepEqual(clip.groups, [{ id: 'group_1', members: ['c_payment', 'c_card'] }]);
    assert.equal('groups' in copyItems(fresh, D, ['c_payment', 'e_status']), false);
    const pasted = pasteItems(fresh, D, clip, { rules, dx: 40, dy: 40 });
    valid(fresh);
    assert.deepEqual(getDiagram(fresh, D).groups[1], { id: 'group_2', members: [pasted.elements[0], pasted.elements[1]] });
    assert.deepEqual(expandGroups(fresh, D, [pasted.elements[1]]).sort(), [pasted.elements[0], pasted.elements[1]].sort());

    // aligning moves a group that is chosen whole as one piece: its members keep their places relative to each other
    const rects = rectsOf(fresh);
    const gap = () => view(fresh, 'c_card').y - view(fresh, 'c_payment').y;
    const before = gap();
    const moved = alignNodes(fresh, D, ['c_payment', 'c_card', 'c_customer'], 'top', rects);
    assert.deepEqual(moved.sort(), ['c_card', 'c_payment']);
    assert.equal(gap(), before, 'the group moved as a whole');
    assert.equal(view(fresh, 'c_payment').y, view(fresh, 'c_customer').y, 'the top of the group meets the top of the other node');
    // only one member chosen: it is aligned on its own
    const again = sample('class-diagram');
    groupNodes(again, D, ['c_payment', 'c_card']);
    assert.deepEqual(alignNodes(again, D, ['c_card', 'c_customer'], 'top', rectsOf(again)), ['c_card']);
    // distributing counts a whole group as one piece too
    const spread = sample('class-diagram');
    groupNodes(spread, D, ['c_order', 'c_payment']);
    assert.deepEqual(distributeNodes(spread, D, ['c_customer', 'c_order', 'c_payment'], 'horizontal', rectsOf(spread)), [], 'two pieces: nothing to spread');
    valid(spread);
});

test('the validator knows what a group may contain', () => {
    const doc = sample('class-diagram');
    const diagram = getDiagram(doc, D);
    diagram.groups = [{ id: 'g1', members: ['c_order', 'c_item'] }, { id: 'g2', members: ['c_item', 'c_product'] }];
    assert.ok(errorsOf(doc).some((m) => m.includes('"c_item" is in two groups')));
    diagram.groups = [{ id: 'g1', members: ['c_order', 'ghost'] }];
    assert.ok(errorsOf(doc).some((m) => m.includes('"ghost"')));
    diagram.groups = [{ id: 'g1', members: ['c_order', 'g2'] }, { id: 'g2', members: ['c_item', 'g1'] }];
    assert.ok(errorsOf(doc).some((m) => m.includes('nested in itself')));
    diagram.groups = [{ id: 'c_order', members: ['c_item', 'c_product'] }];
    assert.ok(errorsOf(doc).some((m) => m.includes('used twice')), 'a group id may not be the id of a node');
    diagram.groups = [{ id: 'g1', members: ['c_order'] }];
    assert.ok(errorsOf(doc).some((m) => m.includes('minItems')), 'the schema: two members or more');
});

/* ───────────────────────── layers ───────────────────────── */

test('layers are listed bottom to top; the first one added brings the bottom layer that holds what exists', () => {
    const doc = sample('class-diagram');
    const diagram = getDiagram(doc, D);
    assert.equal(layerOf(doc, D, 'c_order'), null, 'no layers: nothing is on one');
    const first = addLayer(doc, D, { defaults });
    valid(doc);
    assert.deepEqual(diagram.layers, [{ id: 'layer_1', name: 'Base' }, { id: 'layer_2', name: 'Layer 1' }]);
    assert.equal(first.id, 'layer_2');
    assert.equal(layerOf(doc, D, 'c_order').id, 'layer_1', 'everything drawn so far is on the bottom layer, without saying so');
    assert.equal('layer' in view(doc, 'c_order'), false);
    assert.equal(addLayer(doc, D, { name: 'Notes', defaults }).id, 'layer_3');
    assert.equal(addLayer(doc, D, { name: 'Notes', defaults }).id, 'layer_4');
    assert.deepEqual(diagram.layers.map((l) => l.name), ['Base', 'Layer 1', 'Notes', 'Layer 3'], 'a name that is taken is replaced by a numbered one');

    assert.deepEqual(setLayer(doc, D, ['n_1', 'r_note', 'c_card', 'nothing'], 'layer_3'), ['c_card', 'n_1', 'r_note']);
    valid(doc);
    assert.deepEqual([view(doc, 'n_1').layer, view(doc, 'r_note', 'edges').layer], ['layer_3', 'layer_3']);
    assert.deepEqual(setLayer(doc, D, ['n_1'], 'layer_3'), [], 'already there');
    assert.deepEqual(layerItems(doc, D, 'layer_3'), ['c_card', 'n_1', 'r_note']);
    assert.deepEqual(setLayer(doc, D, ['c_card'], 'layer_1'), ['c_card']);
    assert.equal('layer' in view(doc, 'c_card'), false, 'the bottom layer is not named in the view');
    assert.equal(code(() => setLayer(doc, D, ['n_1'], 'nope')), 'layer');

    // rename, hide, lock: only what differs from the default is stored
    assert.equal(updateLayer(doc, D, 'layer_3', { name: 'Annotations', visible: false, locked: true }), true);
    assert.deepEqual(diagram.layers[2], { id: 'layer_3', name: 'Annotations', visible: false, locked: true });
    assert.equal(updateLayer(doc, D, 'layer_3', { visible: false }), false);
    assert.equal(isLayerBlocked(doc, D, 'n_1'), true);
    assert.equal(isLayerBlocked(doc, D, 'c_order'), false);
    assert.equal(updateLayer(doc, D, 'layer_3', { visible: true, locked: false, name: '  ' }), true, 'an empty name is ignored');
    assert.deepEqual(diagram.layers[2], { id: 'layer_3', name: 'Annotations' });
    valid(doc);
    // the property form cannot overwrite layers or groups
    updateDiagram(doc, D, { layers: [], groups: [], name: 'Domain' });
    assert.equal(diagram.layers.length, 4);
});

test('moving and removing layers keeps every item on the layer it was on', () => {
    const doc = sample('class-diagram');
    const diagram = getDiagram(doc, D);
    addLayer(doc, D, { defaults });
    addLayer(doc, D, { name: 'Top', defaults });
    setLayer(doc, D, ['c_card'], 'layer_2');
    setLayer(doc, D, ['n_1'], 'layer_3');
    const where = () => Object.fromEntries(['c_order', 'c_card', 'n_1'].map((id) => [id, layerOf(doc, D, id).id]));
    const before = where();
    // the bottom layer moves up: what was on it without saying so must not silently change layer
    assert.equal(moveLayer(doc, D, 'layer_1', 1), true);
    assert.deepEqual(diagram.layers.map((l) => l.id), ['layer_2', 'layer_1', 'layer_3']);
    assert.deepEqual(where(), before);
    assert.equal(view(doc, 'c_order').layer, 'layer_1');
    assert.equal('layer' in view(doc, 'c_card'), false, 'the new bottom layer is the unnamed one now');
    valid(doc);
    assert.equal(moveLayer(doc, D, 'layer_3', 1), false, 'already on top');
    assert.equal(moveLayer(doc, D, 'layer_2', -1), false, 'already at the bottom');
    assert.equal(moveLayer(doc, D, 'layer_1', -1), true);
    assert.deepEqual(where(), before);
    assert.deepEqual(diagram.layers.map((l) => l.id), ['layer_1', 'layer_2', 'layer_3']);

    // removing a layer: its items go to the bottom layer that remains
    assert.deepEqual(removeLayer(doc, D, 'layer_3'), ['n_1']);
    assert.equal(layerOf(doc, D, 'n_1').id, 'layer_1');
    const all = diagram.nodes.length + diagram.edges.length;
    assert.equal(removeLayer(doc, D, 'layer_1').length, all - 1, 'everything but the one node on layer_2');
    assert.deepEqual(diagram.layers.map((l) => l.id), ['layer_2']);
    assert.ok([...diagram.nodes, ...diagram.edges].every((v) => !('layer' in v)), 'one layer left: it is the bottom one');
    valid(doc);
    removeLayer(doc, D, 'layer_2');
    assert.equal('layers' in diagram, false);
    assert.equal(code(() => removeLayer(doc, D, 'layer_2')), 'layer');
    valid(doc);
});

test('a hidden layer is not laid out, drawn or exported; a locked one is drawn but cannot be picked', () => {
    const doc = sample('class-diagram');
    const all = plan(doc);
    addLayer(doc, D, { name: 'Notes', defaults });
    setLayer(doc, D, ['n_1', 'r_note', 'c_card'], 'layer_2');
    assert.deepEqual(plan(doc).hits.map((h) => h.id).sort(), all.hits.map((h) => h.id).sort(), 'layers alone change nothing that is shown');
    // drawing order: the nodes and the edges of the upper layer come after the edges of the lower one
    const hits = plan(doc).hits.map((h) => h.id);
    assert.ok(hits.indexOf('c_card') > hits.indexOf('r_order_item') && hits.indexOf('n_1') > hits.indexOf('r_customer_order'));
    assert.ok(hits.indexOf('r_note') > hits.indexOf('c_card'));

    updateLayer(doc, D, 'layer_2', { visible: false });
    const shown = plan(doc);
    const ids = new Set(shown.hits.map((h) => h.id));
    assert.deepEqual(['n_1', 'r_note', 'c_card'].filter((id) => ids.has(id)), []);
    assert.equal(ids.has('r_card_gen'), false, 'an edge to a hidden node has nothing to end at, so it is not drawn');
    assert.equal(ids.has('c_payment'), true);
    assert.ok(shown.ops.length < all.ops.length);

    updateLayer(doc, D, 'layer_2', { visible: true, locked: true });
    const locked = plan(doc);
    assert.equal(locked.ops.length, all.ops.length, 'a locked layer is drawn in full');
    assert.deepEqual(locked.hits.filter((h) => h.locked).map((h) => h.id).sort(), ['c_card', 'n_1', 'r_note']);

    // a node or an edge that names a layer the diagram does not have is an error
    view(doc, 'c_order').layer = 'gone';
    assert.ok(errorsOf(doc).some((m) => m.includes('layer "gone"')));
    assert.equal(layerOfView(getDiagram(doc, D), view(doc, 'c_order')).id, 'layer_1', 'it is treated as the bottom layer meanwhile');
});

/* ───────────────────────── drawing order ───────────────────────── */

test('front, back, forward and backward reorder the nodes and the edges of a diagram', () => {
    const doc = sample('class-diagram');
    const start = order(doc);
    assert.deepEqual(ORDER_ACTIONS, ['front', 'forward', 'backward', 'back']);
    assert.deepEqual(reorderItems(doc, D, ['c_customer'], 'front'), ['c_customer']);
    assert.deepEqual(order(doc), [...start.filter((id) => id !== 'c_customer'), 'c_customer']);
    assert.deepEqual(reorderItems(doc, D, ['c_customer'], 'front'), [], 'already in front: nothing changes');
    assert.deepEqual(reorderItems(doc, D, ['c_customer'], 'back'), ['c_customer']);
    assert.deepEqual(order(doc), start);
    assert.deepEqual(reorderItems(doc, D, ['c_customer'], 'forward'), ['c_customer']);
    assert.deepEqual(order(doc).slice(0, 3), ['c_order', 'c_customer', 'c_item'], 'one step: past the next node');
    assert.deepEqual(reorderItems(doc, D, ['c_customer', 'c_item'], 'forward'), ['c_customer', 'c_item'], 'two neighbours step together');
    assert.deepEqual(order(doc).slice(0, 4), ['c_order', 'c_product', 'c_customer', 'c_item']);
    reorderItems(doc, D, ['c_customer', 'c_item'], 'backward');
    reorderItems(doc, D, ['c_customer'], 'backward');
    assert.deepEqual(order(doc), start);
    assert.deepEqual(reorderItems(doc, D, ['c_customer'], 'backward'), [], 'already at the back');
    // the plan follows: what is drawn later is hit first
    reorderItems(doc, D, ['c_order'], 'front');
    const hits = plan(doc).hits.filter((h) => h.kind === 'node').map((h) => h.id);
    assert.equal(hits[hits.length - 1], 'c_order');
    // edges have an order of their own
    assert.deepEqual(reorderItems(doc, D, ['r_note', 'c_order'], 'back'), ['c_order', 'r_note']);
    assert.equal(order(doc, 'edges')[0], 'r_note');
    assert.equal(code(() => reorderItems(doc, D, ['c_order'], 'sideways')), 'order');
    valid(doc);
});

test('an explicit z is folded into the order; a step stays inside the layer of the item', () => {
    const doc = sample('class-diagram');
    view(doc, 'c_customer').z = 5;          // drawn last, wherever it is in the list
    assert.deepEqual(reorderItems(doc, D, ['c_customer'], 'front'), [], 'it is in front already');
    assert.equal(view(doc, 'c_customer').z, 5, 'nothing changed, so nothing was rewritten');
    assert.deepEqual(reorderItems(doc, D, ['c_order'], 'front'), ['c_order']);
    assert.ok(doc.diagrams[0].nodes.every((v) => !('z' in v)), 'the order of the list says it all now');
    assert.deepEqual(order(doc).slice(-2), ['c_customer', 'c_order']);
    valid(doc);

    const layered = sample('class-diagram');
    addLayer(layered, D, { defaults });
    setLayer(layered, D, ['c_item', 'c_payment'], 'layer_2');      // list: customer, order, [item], product, [payment], card …
    assert.deepEqual(reorderItems(layered, D, ['c_order'], 'forward'), ['c_order']);
    assert.deepEqual(order(layered).slice(0, 4), ['c_customer', 'c_item', 'c_product', 'c_order'], 'past the next node of its own layer, not past one of another layer');
    assert.deepEqual(reorderItems(layered, D, ['c_payment'], 'backward'), ['c_payment']);
    assert.ok(order(layered).indexOf('c_payment') < order(layered).indexOf('c_item'));
    valid(layered);
});

test('other diagrams are untouched and a diagram of another type takes the same arrangements', () => {
    const doc = sample('class-diagram');
    const other = addDiagram(doc, 'usecase', { rules, defaults }).id;
    groupNodes(doc, D, ['c_order', 'c_item']);
    addLayer(doc, D, { defaults });
    assert.deepEqual([getDiagram(doc, other).groups, getDiagram(doc, other).layers], [undefined, undefined]);
    const snapshot = cloneJson(getDiagram(doc, other));
    reorderItems(doc, D, ['c_order'], 'front');
    assert.deepEqual(getDiagram(doc, other), snapshot);
    valid(doc);
});
