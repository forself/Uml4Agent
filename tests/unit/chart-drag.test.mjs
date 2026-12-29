// chart-drag.test.mjs — dragging an item of a chart: the editor asks the chart what a place means and changes that. The
// editor runs here as it does in the browser, on a host without a canvas: a layout, a plan and the events of the pointer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DiagramEditor } from '../../src/frontend/uml/components/UmlDiagram/editor.js';
import { createEmptyDocument, cloneJson } from '../../src/frontend/uml/model/document.js';
import { addDiagram, addElement, addRelation } from '../../src/frontend/uml/model/edit.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { boundsOfPoints, rectCenter } from '../../src/frontend/uml/layout/geometry.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { rules, defaults, notation, measurer, schema, sample } from './helpers.mjs';

function open(doc, diagramId) {
    const host = {
        options: { document: doc, diagramId, rules, defaults, notation }, _view: { scale: 1 }, _measurer: measurer, canvas: { style: {} },
        gridSize: () => 10, isEditable: () => true, render() {}, _toWorld: (x, y) => ({ x, y }),
        _ensureLayout: () => (host.layout ||= layoutDiagram(doc, diagramId, { notation, rules, measurer })),
        _ensurePlan: () => buildRenderPlan(host._ensureLayout(), { notation }),
        invalidate() { host.layout = null; host.editor.prune(); },
        _emit(name, value) { if (name === 'onReject') host.refused.push(value.code); },
        refused: [],
    };
    host.editor = new DiagramEditor(host);
    const at = (p) => ({ offsetX: p.x, offsetY: p.y, button: 0 });
    return {
        node: (id) => host._ensureLayout().nodes.find((node) => node.id === id),
        pick: (p) => host.editor.pick(p)?.id,
        /** Press at the first point, over all the others, and let go at the last one. */
        drag: (...way) => {
            host.editor.pointerDown(at(way[0]));
            for (const p of way.slice(1)) host.editor.pointerMove(at(p));
            host.editor.pointerUp(at(way.at(-1)));
        },
        /** Lead an end of a line to a point: what the outline there says before it is let go, and what comes of it. */
        lead: (line, end, p) => {
            host.editor.setSelection([line]);
            const handle = host.editor.handles().find((one) => one.end === end);
            host.editor.pointerDown(at({ x: handle.x, y: handle.y }));
            host.editor.pointerMove(at(p));
            const { target, ok } = host.editor.gesture;
            const before = host.refused.length;
            host.editor.pointerUp(at(p));
            return { target, ok, taken: host.refused.length === before };
        },
    };
}
const orderOf = (doc, id) => doc.diagrams.find((d) => d.id === id).nodes.map((view) => view.ref);
const taking = (order, id, place) => { const next = order.filter((other) => other !== id); next.splice(order.indexOf(place), 0, id); return next; };
const between = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

test('a bar goes where the pointer takes it: over the bar beside it, in whichever category it is held', () => {
    for (const flat of [false, true]) for (const count of [2, 3]) for (const categories of [1, 4, 5]) {
        const doc = createEmptyDocument();
        const { id } = addDiagram(doc, 'xyChart', { rules, defaults });
        Object.assign(doc.diagrams.find((d) => d.id === id), { chart: { categories: Array.from({ length: categories }, (_, i) => `C${i}`), isHorizontal: flat } });
        const ids = Array.from({ length: count }, (_, k) => addElement(doc, id, 'series', { rules, defaults, props: { name: `S${k}`, seriesType: 'bar', values: Array.from({ length: categories }, (_, i) => 5 + ((i * 3 + k * 2) % 4)) } }).id);
        for (const from of ids) for (const to of ids) for (let c = 0; from !== to && c < categories; c += 1) {
            const own = cloneJson(doc);
            const view = open(own, id);
            const bar = (series) => boundsOfPoints(view.node(series).content.ops.filter((op) => op.op === 'polygon' && op.points.length > 6)[c].points);
            const beyond = ids.indexOf(to) > ids.indexOf(from) ? 3 : -3;
            const [p, q] = [rectCenter(bar(from)), rectCenter(bar(to))];
            const end = flat ? { x: p.x, y: q.y + beyond } : { x: q.x + beyond, y: p.y };
            assert.equal(view.pick(p), from);
            view.drag(p, between(p, end), end);
            assert.deepEqual(orderOf(own, id), taking(ids, from, to), `${flat ? 'flat, ' : ''}${count} series, ${categories} categories, category ${c}: ${from} over ${to}`);
        }
    }
});

test('a series dropped on a name in the list takes the place of that one, from whatever part of it is held', () => {
    let drags = 0;
    for (const name of ['radar', 'xy-chart']) for (const { id } of sample(name).diagrams) {
        const ids = orderOf(sample(name), id);
        for (const from of ids) for (const to of ids) if (from !== to) {
            const still = open(sample(name), id);
            const { rect } = still.node(from);
            const label = still.node(to).labelBounds;
            const onIt = Array.from({ length: 900 }, (_, i) => ({ x: rect.x + (rect.w * (i % 30)) / 30, y: rect.y + (rect.h * Math.floor(i / 30)) / 30 })).filter((p) => still.pick(p) === from);
            const held = onIt.filter((p, i) => i % Math.ceil(onIt.length / 4) === 0);
            assert.ok(held.length, `${name}: ${from} can be held`);
            for (const p of held) for (const share of [0.1, 0.9]) {
                const doc = sample(name);
                const end = { x: label.x + label.w * share, y: label.y + label.h / 2 };
                open(doc, id).drag(p, between(p, end), end);
                assert.deepEqual(orderOf(doc, id), taking(ids, from, to), `${name}: ${from} on the name of ${to}`);
                drags += 1;
            }
        }
    }
    assert.ok(drags > 100, `${drags} drags`);
});

test('an item that is dragged away and back is as it was: the line to its parent, the sets of an overlap', () => {
    const fish = sample('fishbone');
    const [diagram] = fish.diagrams;
    for (const relation of fish.model.relations.filter((r) => r.kind === 'parentOf')) Object.assign(relation, { name: `why ${relation.id}`, documentation: 'Seen in March', style: { stroke: '#aa0000', lineWidth: 3 } });
    const { bounds } = open(fish, diagram.id).node(diagram.nodes[0].ref) && layoutDiagram(fish, diagram.id, { notation, rules, measurer }).chart;
    let away = 0;
    for (const { target } of fish.model.relations.filter((r) => r.kind === 'parentOf')) {
        const doc = cloneJson(fish);
        const view = open(doc, diagram.id);
        const p = rectCenter(view.node(target).labelBounds || view.node(target).rect);
        if (view.pick(p) !== target) continue;
        const out = { x: p.x, y: (bounds?.y ?? 0) - 400 };
        view.drag(p, between(p, out), out, between(p, out), p);
        assert.deepEqual(doc, fish, target);
        const gone = cloneJson(fish);
        open(gone, diagram.id).drag(p, between(p, out), out);
        if (!gone.model.relations.some((r) => r.kind === 'parentOf' && r.target === target)) away += 1;
        assert.ok(validateDocument(gone, { schema, rules }).valid);
    }
    assert.ok(away > 5, `${away} of them hung on nothing when they were let go outside`);

    // an overlap whose text has no room in the discs stands beside them: from there over a set and back
    const doc = createEmptyDocument();
    const { id } = addDiagram(doc, 'venn', { rules, defaults });
    const sets = ['One', 'Two', 'Three'].map((name) => addElement(doc, id, 'vennSet', { rules, defaults, props: { name } }).id);
    const text = 'Far too many words for the small field that these two have in common, '.repeat(3);
    const overlap = addElement(doc, id, 'vennOverlap', { rules, defaults, props: { name: 'Both', text, covered: sets.slice(0, 2) } }).id;
    const before = cloneJson(doc);
    const view = open(doc, id);
    const p = rectCenter(view.node(overlap).rect);
    const over = rectCenter(view.node(sets[2]).rect);
    assert.equal(view.pick(p), overlap);
    view.drag(p, between(p, over), over, between(p, over), p);
    assert.deepEqual(doc, before);
    open(doc, id).drag(p, between(p, over), over);
    assert.notDeepEqual(doc.model.elements.find((e) => e.id === overlap).covered, sets.slice(0, 2), 'dropped there it says something else');
});

test('while the end of a line is led to another item, its outline says what letting go will do', () => {
    const counts = { true: 0, false: 0 };
    for (const [name, kind] of [['hierarchy', 'parentOf'], ['fishbone', 'parentOf'], ['logic-circuit', 'wire']]) {
        const text = JSON.stringify(sample(name));
        const { diagrams: [diagram], model } = JSON.parse(text);
        const lines = model.relations.filter((r) => r.kind === kind).slice(0, 6);
        for (const { id } of lines) for (const { ref } of diagram.nodes) {
            const doc = JSON.parse(text);
            const view = open(doc, diagram.id);
            const { target, ok, taken } = view.lead(id, 'source', rectCenter(view.node(ref).labelBounds || view.node(ref).rect));
            if (target !== ref) continue;                                   // (its own item, or another one lies over it)
            assert.equal(ok, taken, `${name}: ${id} to ${ref}`);
            assert.equal(doc.model.relations.find((r) => r.id === id).source === ref, taken);
            assert.ok(validateDocument(doc, { schema, rules }).valid);
            counts[ok] += 1;
        }
    }
    assert.ok(counts.true > 50 && counts.false > 20, JSON.stringify(counts));
});

test('a place that cannot be leaves the item where it was', () => {
    const doc = createEmptyDocument();
    const { id } = addDiagram(doc, 'fishbone', { rules, defaults });
    const [effect, cause, below] = ['Late', 'People', 'Holidays'].map((name) => addElement(doc, id, 'treeNode', { rules, defaults, props: { name } }).id);
    addRelation(doc, id, 'parentOf', effect, cause, { rules, defaults });
    addRelation(doc, id, 'parentOf', cause, below, { rules, defaults });
    const before = cloneJson(doc);
    const view = open(doc, id);
    const [p, q] = [cause, below].map((item) => rectCenter(view.node(item).labelBounds || view.node(item).rect));
    assert.equal(view.pick(p), cause);
    view.drag(p, between(p, q), q);
    assert.deepEqual(doc.model.relations.map(({ source, target }) => [source, target]), before.model.relations.map(({ source, target }) => [source, target]), 'not under its own branch');
});
