// auto-layout.js — layered arrangement: no overlaps, hierarchy direction, containers around their members.
import test from 'node:test';
import assert from 'node:assert/strict';
import { autoLayout, canAutoLayout, layoutGroup } from '../../src/frontend/uml/layout/auto-layout.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { containerOf } from '../../src/frontend/uml/model/edit.js';
import { schema, rules, notation, measurer, sample, SAMPLE_NAMES } from './helpers.mjs';

const T = { notation, rules, measurer, grid: 10 };
const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.w <= outer.x + outer.w + 0.5 && inner.y + inner.h <= outer.y + outer.h + 0.5;
const boxes = (ids, w = 100, h = 40) => new Map(ids.map((id) => [id, { w, h }]));

test('layoutGroup: a chain runs top to bottom (TB) or left to right (LR), without overlaps', () => {
    const ids = ['a', 'b', 'c'];
    const edges = [['a', 'b'], ['b', 'c']];
    const tb = layoutGroup(ids, edges, boxes(ids), { direction: 'TB' });
    assert.ok(tb.pos.get('a').y < tb.pos.get('b').y && tb.pos.get('b').y < tb.pos.get('c').y);
    assert.equal(tb.pos.get('a').x, tb.pos.get('b').x, 'a single chain is a straight column');
    assert.deepEqual([tb.w, tb.h], [100, 40 * 3 + 70 * 2]);
    const lr = layoutGroup(ids, edges, boxes(ids), { direction: 'LR' });
    assert.ok(lr.pos.get('a').x < lr.pos.get('b').x && lr.pos.get('b').x < lr.pos.get('c').x);
    assert.equal(lr.pos.get('a').y, lr.pos.get('c').y);
    assert.deepEqual(layoutGroup([], [], new Map()), { pos: new Map(), w: 0, h: 0 });
});

test('layoutGroup: siblings share a layer, a parent is centred over them, cycles and isolated nodes are handled', () => {
    const ids = ['root', 'l', 'r', 'x', 'y', 'lonely1', 'lonely2'];
    const size = boxes(ids);
    const result = layoutGroup(ids, [['root', 'l'], ['root', 'r'], ['x', 'y'], ['y', 'x'], ['l', 'l']], size, { direction: 'TB' });
    const p = (id) => result.pos.get(id);
    assert.equal(p('l').y, p('r').y, 'both children are one layer below');
    assert.ok(p('root').y < p('l').y);
    assert.notEqual(p('x').y, p('y').y, 'a two-node cycle still gets two layers');
    assert.ok(p('lonely1').y > Math.max(p('l').y, p('y').y), 'unconnected nodes go after the graph');
    assert.equal(p('lonely1').y, p('lonely2').y);
    const rects = ids.map((id) => ({ id, ...p(id), ...size.get(id) }));
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => assert.ok(!overlap(a, b), `${a.id} / ${b.id}`)));
    assert.ok(Math.min(...rects.map((r) => r.x)) === 0 && Math.min(...rects.map((r) => r.y)) === 0, 'normalised to the origin');
});

test('canAutoLayout: semantic diagrams are excluded by the rules table', () => {
    assert.equal(canAutoLayout({ type: 'class' }, rules), true);
    assert.equal(canAutoLayout({ type: 'sequence' }, rules), false);
    assert.equal(canAutoLayout({ type: 'timing' }, rules), false);
    assert.equal(canAutoLayout(null, rules), false);
    const seq = sample('sequence-diagram');
    const before = JSON.stringify(seq);
    assert.equal(autoLayout(seq, 'd_sd', T), false);
    assert.equal(JSON.stringify(seq), before, 'nothing is touched');
});

test('every free-form sample: valid afterwards, siblings do not overlap, members stay inside their container', () => {
    for (const name of SAMPLE_NAMES) {
        const doc = sample(name);
        const diagram = doc.diagrams[0];
        if (!canAutoLayout(diagram, rules)) continue;
        doc.diagrams[0].edges.forEach((e, i) => { if (i === 0) e.waypoints = [{ x: 1, y: 1 }]; });
        const moved = autoLayout(doc, diagram.id, T);
        // (a board without lines that is tidy already stays as it is)
        if (diagram.edges.length) assert.equal(moved, true, `${name}: something moved`);
        const { valid, issues } = validateDocument(doc, { schema, rules });
        assert.ok(valid, `${name}: ${issues.map((i) => `${i.path || ''} ${i.message}`).join('; ')}`);
        assert.ok(diagram.edges.every((e) => !e.waypoints), `${name}: stale waypoints are cleared`);
        const layout = layoutDiagram(doc, diagram.id, { notation, rules, measurer });
        const borderNode = new Set(layout.nodes.filter((n) => n.spec.onBorder).map((n) => n.id));
        // nodes on a border are centred on that border line and a lane nested in a lane starts right under its
        // parent's header band; everything else lands on the grid (the steps of a process that is arranged in rows and
        // columns — algorithm "pools" — with their middles, so that the lines between them run straight)
        const kindOf = new Map(layout.nodes.map((n) => [n.id, n.kind]));
        const rect = new Map(layout.nodes.map((n) => [n.id, n.rect]));
        const near = (v) => Math.abs(v - Math.round(v / 10) * 10) <= 0.5;
        const byMiddle = rules.autoLayout.algorithm?.[diagram.type] === 'pools';
        for (const view of diagram.nodes) {
            const nestedLane = kindOf.get(view.ref) === 'partition' && kindOf.get(containerOf(doc, view.ref)) === 'partition';
            const r = rect.get(view.ref);
            const onGrid = (view.x % 10 === 0 && view.y % 10 === 0) || (byMiddle && near(r.x + r.w / 2) && near(r.y + r.h / 2));
            if (!borderNode.has(view.ref) && !nestedLane) assert.ok(onGrid, `${name} ${view.ref}: on the grid`);
        }
        const parent = new Map(layout.nodes.map((n) => [n.id, containerOf(doc, n.id)]));
        const shown = new Set(rect.keys());
        const top = (id) => (parent.get(id) && shown.has(parent.get(id)) ? parent.get(id) : null);
        const list = [...rect.keys()];
        list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
            if (top(a) !== top(b)) return;
            assert.ok(!overlap(rect.get(a), rect.get(b)), `${name}: ${a} overlaps ${b}`);
        }));
        for (const id of list) {
            const p = top(id);
            // ports and entry / exit points sit on the border by notation, so they are not required to be inside
            if (!p || layout.nodes.find((n) => n.id === id).spec.onBorder) continue;
            assert.ok(inside(rect.get(id), rect.get(p)), `${name}: ${id} lies outside its container ${p}`);
        }
    }
});

test('class diagram: superclasses and realised interfaces end up above; the layout is idempotent', () => {
    const doc = sample('class-diagram');
    autoLayout(doc, 'd_domain', T);
    const y = Object.fromEntries(doc.diagrams[0].nodes.map((n) => [n.ref, n.y]));
    assert.ok(y.c_payment < y.c_card, 'Payment (superclass) above CardPayment');
    assert.ok(y.i_discount < y.c_order, 'the realised interface above the class that realises it');
    assert.ok(y.c_order < y.c_item, 'an association runs downwards from its source');
    const once = JSON.stringify(doc.diagrams[0].nodes);
    assert.equal(autoLayout(doc, 'd_domain', T), false, 'a second run changes nothing');
    assert.equal(JSON.stringify(doc.diagrams[0].nodes), once);
});

test('use case diagram runs left to right: actors left of the subject, use cases inside it', () => {
    const doc = sample('usecase-diagram');
    autoLayout(doc, 'd_uc', T);
    const layout = layoutDiagram(doc, 'd_uc', { notation, rules, measurer });
    const rect = Object.fromEntries(layout.nodes.map((n) => [n.id, n.rect]));
    assert.ok(rect.a_customer.x + rect.a_customer.w <= rect.s_shop.x, 'the customer stands left of the system');
    for (const id of ['uc_browse', 'uc_order', 'uc_pay']) assert.ok(inside(rect[id], rect.s_shop), `${id} inside the subject`);
});

test('activity diagram: vertical partitions become adjacent swim lanes with shared rows', () => {
    const doc = sample('activity-diagram');
    autoLayout(doc, 'd_act', T);
    const layout = layoutDiagram(doc, 'd_act', { notation, rules, measurer });
    const rect = Object.fromEntries(layout.nodes.map((n) => [n.id, n.rect]));
    const a = rect.p_customer, b = rect.p_system;
    assert.equal(a.y, b.y);
    assert.equal(a.h, b.h, 'lanes have the same height');
    assert.ok(Math.abs(a.x + a.w - b.x) <= 10, 'lanes touch');
    assert.ok(rect.i_1.y < rect.act_select.y && rect.act_select.y < rect.act_checkout.y, 'the flow runs downwards');
    assert.ok(rect.af_1.y > rect.j_1.y, 'the final node is last');
    for (const id of ['i_1', 'act_select', 'on_order']) assert.ok(inside(rect[id], a), `${id} in the customer lane`);
    for (const id of ['d_1', 'act_pay', 'af_1']) assert.ok(inside(rect[id], b), `${id} in the system lane`);
});

test('advanced activity: nested lanes tile under their parent, pins ride on their action, expansion nodes sit on the region border', () => {
    const doc = sample('activity-advanced');
    const pinOffset = (() => {
        const n = Object.fromEntries(doc.diagrams[0].nodes.map((v) => [v.ref, v]));
        return { dx: n.pin_items.x - n.act_receive.x, dy: n.pin_items.y - n.act_receive.y };
    })();
    assert.equal(autoLayout(doc, 'd_act2', T), true);
    const layout = layoutDiagram(doc, 'd_act2', { notation, rules, measurer });
    const rect = Object.fromEntries(layout.nodes.map((n) => [n.id, n.rect]));
    const view = Object.fromEntries(doc.diagrams[0].nodes.map((v) => [v.ref, v]));
    const { p_org: org, p_wh: wh, p_ship: ship } = rect;
    assert.equal(wh.y, org.y + 28, 'child lanes start right under the parent header band');
    assert.equal(wh.x, org.x);
    assert.equal(wh.x + wh.w, ship.x, 'child lanes touch');
    assert.equal(ship.x + ship.w, org.x + org.w, 'together they are exactly as wide as the parent');
    assert.equal(wh.y + wh.h, org.y + org.h);
    assert.deepEqual({ dx: view.pin_items.x - view.act_receive.x, dy: view.pin_items.y - view.act_receive.y }, pinOffset, 'a pin keeps its place on the action');
    const er = rect.er_1;
    const cy = (r) => r.y + r.h / 2;
    assert.ok(Math.abs(cy(rect.en_in) - er.y) <= 1, 'the input expansion node is centred on the top border');
    assert.ok(Math.abs(cy(rect.en_out) - (er.y + er.h)) <= 1, 'the output expansion node is centred on the bottom border');
    assert.ok(inside(rect.act_pick, er) && inside(er, wh), 'the region holds its action and lies in its lane');
    assert.ok(inside(rect.act_wait, rect.ir_1) && inside(rect.ae_cancel, rect.ir_1) && inside(rect.ir_1, ship));
    assert.ok(rect.act_receive.y < er.y && er.y < rect.act_pack.y, 'the flow still runs downwards through the region');
    assert.equal(autoLayout(doc, 'd_act2', T), false, 'a second run changes nothing');
});

test('state machine: a composite state is sized around its regions, which stay stacked', () => {
    const doc = sample('state-machine');
    autoLayout(doc, 'd_stm', T);
    const layout = layoutDiagram(doc, 'd_stm', { notation, rules, measurer });
    const active = layout.nodes.find((n) => n.id === 'st_active');
    const rect = Object.fromEntries(layout.nodes.map((n) => [n.id, n.rect]));
    assert.equal(active.content.kind, 'compositeState');
    assert.equal(active.content.separators.length, 1);
    const sep = active.content.separators[0];
    assert.equal(sep.y1, sep.y2, 'the region separator is horizontal');
    assert.ok(rect.st_pending.y + rect.st_pending.h <= sep.y1 && rect.st_packing.y >= sep.y1, 'payment region above, fulfilment below');
});
