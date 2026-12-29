// business.test.mjs — cycles, steps, pyramids, funnels, Venn and cause-and-effect diagrams: what each picture says, what an
// item dropped on it changes, the form of an overlap, and the two kinds of Mermaid text that become such diagrams.
// (What holds for every diagram that lays itself out is in charts.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { cloneJson, createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { EditError, addBranch, addDiagram, addElement, addLayer, addRelation, convertDiagram, copyItems, pasteItems, placeItem, removeItems, setLayer, updateDiagram, updateItem, updateLayer } from '../../src/frontend/uml/model/edit.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { autoLayout } from '../../src/frontend/uml/layout/auto-layout.js';
import { opsBounds } from '../../src/frontend/uml/layout/charts/common.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { parseDiagramText, importDiagramText } from '../../src/frontend/uml/import/index.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { buildFormDefinition, buildPatches, expandFields, fieldNamesFor, readValues } from '../../src/frontend/studio/form-codec.js';
import { rules, defaults, notation, measurer, schema, readJson } from './helpers.mjs';

const T = { rules, defaults, notation, measurer };
const TYPES = ['cycle', 'steps', 'pyramid', 'funnel', 'venn', 'fishbone'];
const LONG = 'A name that is a good deal longer than anybody would have expected';
const PROSE = 'What is written under it can be a whole paragraph: several sentences, one after the other, that have to be wrapped.';
const lay = (doc, id) => layoutDiagram(doc, id, { notation, rules, measurer });
const many = (count, props) => Array.from({ length: count }, (_, i) => props(i));
const assertValid = (doc, what) => { const { valid, issues } = validateDocument(doc, { schema, rules }); assert.ok(valid, `${what}: ${JSON.stringify(issues.slice(0, 3))}`); };

/** A document with one diagram that holds items of a kind. */
function make(type, kind, items, chart = null) {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { id } = addDiagram(doc, type, { rules, defaults });
    const ids = items.map((props) => addElement(doc, id, kind, { ...T, at: {}, props }).id);
    if (chart) updateDiagram(doc, id, { chart });
    return { doc, id, ids, diagram: doc.diagrams.find((d) => d.id === id) };
}
const element = (doc, id) => doc.model.elements.find((e) => e.id === id);
const order = (diagram) => diagram.nodes.map((view) => view.ref);
const middle = (rect) => ({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
const corners = (r) => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
const isIn = (r, p, more = 0) => p.x > r.x - more && p.x < r.x + r.w + more && p.y > r.y - more && p.y < r.y + r.h + more;
/** Each line of text of a chart: { id, text, rect }. */
const textsOf = (chart) => [...chart.parts].flatMap(([id, part]) => part.ops.filter((op) => op.op === 'text').map((op) => ({ id, text: op.text, rect: opsBounds([op], measurer) })));
const writtenOf = (chart, id) => textsOf(chart).filter((text) => text.id === id).map((text) => text.text).join(' ');
/** None of the boxes lies on another (coordinates of texts are rounded to a tenth). */
function assertApart(rects, what, by = 0) {
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => {
        const apart = a.x + a.w + by <= b.x + 0.2 || b.x + b.w + by <= a.x + 0.2 || a.y + a.h + by <= b.y + 0.2 || b.y + b.h + by <= a.y + 0.2;
        assert.ok(apart, `${what}: ${JSON.stringify(a)} and ${JSON.stringify(b)}`);
    }));
}
/** No text lies on another one, and none on a line of the chart. */
function assertReadable(chart, what) {
    const texts = textsOf(chart);
    assertApart(texts.map((text) => text.rect), what);
    const lines = [...chart.back, ...[...chart.parts.values()].flatMap((part) => part.ops), ...[...chart.links.values()].flatMap((link) => link?.ops || [])]
        .flatMap((op) => (op.op === 'line' ? [[{ x: op.x1, y: op.y1 }, { x: op.x2, y: op.y2 }]] : op.op === 'polyline' ? op.points.slice(1).map((p, i) => [op.points[i], p]) : []));
    for (const [a, b] of lines) {
        for (let t = 0; t <= 1; t += 0.02) {
            const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
            const under = texts.find((text) => isIn(text.rect, p, -0.5));
            assert.ok(!under, `${what}: a line runs through "${under?.text}"`);
        }
    }
}

/* ───────────────────────── stages ───────────────────────── */

test('cycle: boxes of one size, clockwise from the top, an arrow in view from each to the next, however much they say', () => {
    for (const count of [2, 3, 5, 8, 12]) {
        for (const props of [(i) => ({ name: `Stage ${i}` }), (i) => ({ name: `${LONG} ${i}`, text: PROSE })]) {
            const { doc, id, ids } = make('cycle', 'stage', many(count, props));
            const { chart } = lay(doc, id);
            const what = `${count} stages`;
            const rects = ids.map((ref) => chart.parts.get(ref).rect);
            assert.equal(new Set(rects.map((r) => `${r.w} × ${r.h}`)).size, 1, `${what}: one size`);
            assertApart(rects, what, 6);
            assertReadable(chart, what);
            const centre = { x: rects.reduce((sum, r) => sum + middle(r).x, 0) / count, y: rects.reduce((sum, r) => sum + middle(r).y, 0) / count };
            const turned = rects.map((r) => (Math.atan2(middle(r).y - centre.y, middle(r).x - centre.x) + Math.PI * 2.5 + 1e-9) % (Math.PI * 2));
            turned.forEach((angle, i) => assert.ok(Math.abs(angle - (i * Math.PI * 2) / count) < 1e-6, `${what}: the ${i}-th at its angle`));
            const arrows = chart.back.filter((op) => op.op === 'polyline').map((op) => op.points);
            assert.equal(arrows.length, count);
            const nearest = (p) => rects.map((r) => Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.w), Math.max(r.y - p.y, 0, p.y - r.y - r.h))).reduce((best, far, i, all) => (far < all[best] ? i : best), 0);
            arrows.forEach((points, i) => {
                assert.deepEqual([nearest(points[0]), nearest(points[points.length - 1])], [i, (i + 1) % count], `${what}: arrow ${i}`);
                assert.ok(points.every((p) => rects.every((r) => !isIn(r, p))), `${what}: arrow ${i} runs behind no box`);
            });
        }
    }
});

test('cycle: an item is dropped between the two it falls between; one stage and none are a picture, too', () => {
    const { doc, id, ids: [a, b, c, d], diagram } = make('cycle', 'stage', ['a', 'b', 'c', 'd'].map((name) => ({ name })));
    const { chart } = lay(doc, id);
    const at = (ref) => middle(chart.parts.get(ref).rect);
    const centre = { x: at(a).x, y: at(b).y };
    const between = (one, other) => ({ x: at(one).x + at(other).x - centre.x, y: at(one).y + at(other).y - centre.y });      // outside the ring, on the way
    assert.deepEqual(chart.place(between(a, b), { kind: 'stage', id: null }), { before: b });
    assert.deepEqual(chart.place(between(d, a), { kind: 'stage', id: null }), { before: null });
    placeItem(doc, id, a, chart.place(between(c, d), { kind: 'stage', id: a }), { rules });
    assert.deepEqual(order(diagram), [b, c, a, d]);
    for (const count of [0, 1]) {
        const small = make('cycle', 'stage', many(count, () => ({ name: 'Alone' })));
        assert.ok(lay(small.doc, small.id).chart.back.length > 0);
    }
});

test('steps: chevrons one behind the other, the first with a straight back, in rows no wider than a page', () => {
    const { doc, id, ids, diagram } = make('steps', 'stage', many(16, (i) => ({ name: `Step ${i}`, text: i % 3 ? PROSE : '' })));
    const { chart } = lay(doc, id);
    const parts = ids.map((ref) => chart.parts.get(ref));
    assert.deepEqual(parts.map((part) => part.polygon.length), [5, ...many(15, () => 6)]);
    const rows = [...new Set(parts.map((part) => part.rect.y))].map((y) => parts.filter((part) => part.rect.y === y));
    assert.ok(rows.length > 1 && rows.every((row) => row[row.length - 1].rect.x + row[row.length - 1].rect.w - row[0].rect.x <= 1000), 'none wider than 1000 px');
    assert.ok(rows.slice(0, -1).every((row) => row.length === rows[0].length) && rows[rows.length - 1].length >= rows[0].length - rows.length, 'rows about equally long');
    assertReadable(chart, 'steps');
    for (const row of rows) row.slice(1).forEach((part, i) => assert.ok(part.polygon[5].x - row[i].polygon[2].x >= 2 + 1.5, 'ground between the point of one and the notch of the next'));
    for (const [i, ref] of ids.entries()) {
        const below = textsOf(chart).filter((text) => text.id === ref).slice(1);
        assert.ok(below.every(({ rect }) => rect.y >= parts[i].rect.y + parts[i].rect.h && rect.x >= parts[i].rect.x && rect.x + rect.w <= parts[i].rect.x + parts[i].rect.w), `the text of ${i} stands under it`);
    }
    // dropped before the middle of one, or behind it
    const second = rows[1][0].rect;
    assert.deepEqual(chart.place({ x: second.x + 5, y: second.y + 5 }, { kind: 'stage', id: null }), { before: ids[rows[0].length] });
    assert.deepEqual(chart.place({ x: 5000, y: second.y }, { kind: 'stage', id: null }), { before: ids[rows[0].length * 2] ?? null });
    assert.deepEqual(chart.place({ x: 5000, y: 5000 }, { kind: 'stage', id: null }), { before: null });
    placeItem(doc, id, ids[0], chart.place(middle(rows[0][3].rect), { kind: 'stage', id: ids[0] }), { rules });
    assert.deepEqual(order(diagram).slice(0, 4), [ids[1], ids[2], ids[3], ids[0]]);
});

/** How wide a band is at its upper and at its lower edge. */
const edges = ({ polygon: [a, b, c, d] }) => [b.x - a.x, c.x - d.x];

test('pyramid: layers of one height from a tip to the base, or the other way round; a name that does not fit stands beside it', () => {
    const { doc, id, ids } = make('pyramid', 'stage', [{ name: 'The top of it all' }, { name: 'Middle', text: 'With a text' }, { name: 'Lower' }, { name: 'Base', text: PROSE }]);
    const layers = () => { const { chart } = lay(doc, id); return ids.map((ref) => chart.parts.get(ref)); };
    const upright = layers();
    assert.equal(edges(upright[0])[0], 0, 'it has a tip');
    assert.ok(upright.every((part, i) => edges(part)[0] < edges(part)[1] && (!i || edges(part)[0] >= edges(upright[i - 1])[1] - 0.01)));
    assert.ok(Math.max(...upright.map((part) => part.rect.h)) - Math.min(...upright.map((part) => part.rect.h)) < 3.6, 'equal but for the ground between them');
    assertReadable(lay(doc, id).chart, 'pyramid');
    const beside = (part) => part.label.x > part.rect.x + part.rect.w;
    assert.deepEqual(upright.map(beside), [true, false, false, false], 'the name of the tip has no room in it');
    updateDiagram(doc, id, { chart: { isInverted: true } });
    const turned = layers();
    assert.equal(edges(turned[3])[1], 0, 'it stands on its tip');
    assert.ok(turned.every((part, i) => edges(part)[0] > edges(part)[1] && (!i || edges(part)[0] <= edges(turned[i - 1])[1] + 0.01)));
    assert.equal(beside(turned[0]), false, 'now it is the widest and has room for its name');
    assert.deepEqual(lay(doc, id).chart.place({ x: 0, y: middle(turned[2].rect).y - 5 }, { kind: 'stage', id: null }), { before: ids[2] });
});

test('funnel: each band begins as wide as its value; its number is written, what is left of the first stage when asked for', () => {
    const { doc, id, ids: [a, b, c] } = make('funnel', 'stage', [{ name: 'Seen', value: 1000 }, { name: 'Tried', value: 500 }, { name: 'Bought', value: 4 }]);
    const top = (ref) => edges(lay(doc, id).chart.parts.get(ref))[0];
    assert.ok(Math.abs(top(b) / top(a) - 0.5) < 0.03, `${top(a)} → ${top(b)}`);
    assert.ok(writtenOf(lay(doc, id).chart, a).endsWith('1,000'));
    updateDiagram(doc, id, { chart: { values: true } });
    assert.deepEqual([a, b, c].map((ref) => writtenOf(lay(doc, id).chart, ref)), ['Seen 1,000 · 100%', 'Tried 500 · 50%', 'Bought 4 · 0.4%']);
    assertReadable(lay(doc, id).chart, 'funnel');
    // the number is never broken in two: where it has no room in its band both stand beside it
    for (let value = 60; value < 1000; value += 20) {
        for (const ref of [b, c]) updateItem(doc, ref, { value });
        assert.equal(textsOf(lay(doc, id).chart).filter((text) => text.id === b).length, 2, `${value}`);
    }
    // a stage without a number is as wide as the one before it (but for the ground between them), and none is made up for it
    updateItem(doc, b, { value: null });
    assert.ok(Math.abs(top(b) / top(a) - 1) < 0.04);
    assert.equal(writtenOf(lay(doc, id).chart, b), 'Tried');
    // no numbers at all: it narrows evenly
    for (const ref of [a, c]) updateItem(doc, ref, { value: null });
    assert.ok(Math.abs(top(a) - 2 * top(b) + top(c)) < 3 && top(a) > top(b) && top(b) > top(c));
    // one that is nothing, or less, is still there to be seen and clicked
    updateItem(doc, a, { value: 10 });
    updateItem(doc, b, { value: -5 });
    assert.ok(top(b) >= 5 && writtenOf(lay(doc, id).chart, b).startsWith('Tried -5'));
});

test('the same stages as a cycle, steps, a pyramid or a funnel; no other type becomes one of them', () => {
    const { doc, id, ids, diagram } = make('steps', 'stage', [{ name: 'Ask', text: 'What for' }, { name: 'Bake' }, { name: 'Hand over', value: 3 }]);
    const before = JSON.stringify([doc.model, diagram.nodes]);
    for (const type of ['cycle', 'pyramid', 'funnel', 'steps']) {
        assert.equal(convertDiagram(doc, id, type, { rules }), true);
        assertValid(doc, type);
        assert.deepEqual([...lay(doc, id).chart.parts.keys()], ids);
    }
    assert.equal(JSON.stringify([doc.model, diagram.nodes]), before, 'nothing about the stages changes');
    const refused = (from, type) => assert.throws(() => convertDiagram(from.doc, from.id, type, { rules }), EditError, `${from.diagram.type} → ${type}`);
    for (const type of ['venn', 'fishbone', 'pie', 'flowchart', 'class']) refused({ doc, id, diagram }, type);
    // what is put somewhere by hand is put there in one type only, even when there is nothing on it yet
    const flow = createEmptyDocument({ diagramType: 'flowchart' });
    for (const type of ['cycle', 'block']) refused({ doc: flow, id: flow.diagrams[0].id, diagram: flow.diagrams[0] }, type);
});

/* ───────────────────────── sets ───────────────────────── */

/** The sets among `sets` in whose discs a point lies. */
const setsAt = (chart, sets, p) => sets.filter((ref) => { const { rect } = chart.parts.get(ref); return Math.hypot(p.x - middle(rect).x, p.y - middle(rect).y) < rect.w / 2; });
const addOverlap = (doc, id, covered, props = {}) => addElement(doc, id, 'vennOverlap', { ...T, at: { props: { covered } }, props: { name: 'x', ...props } }).id;

test('venn: two to five discs that all share the middle; a text stands in just the overlap it is about, or beside the discs', () => {
    for (const count of [2, 3, 4, 5]) {
        const { doc, id, ids: sets } = make('venn', 'vennSet', many(count, (i) => ({ name: `Set ${'ABCDE'[i]}` })));
        // every combination of two and more sets
        const overlaps = many(2 ** count, (bits) => sets.filter((_, i) => bits & (1 << i))).filter((covered) => covered.length > 1)
            .map((covered) => ({ covered, ref: addOverlap(doc, id, covered, { name: covered.map((ref) => 'ABCDE'[sets.indexOf(ref)]).join('') }) }));
        assertValid(doc, `${count} sets`);
        const { chart } = lay(doc, id);
        assertReadable(chart, `${count} sets`);
        const discs = sets.map((ref) => chart.parts.get(ref).rect);
        let beside = 0;
        for (const { covered, ref } of overlaps) {
            const here = chart.place(middle(chart.parts.get(ref).rect), { kind: 'vennOverlap', id: ref });
            assert.deepEqual(here, { props: { covered } }, 'dropped where it is written, inside or beside, it stays what it is');
            const { rect } = textsOf(chart).find((text) => text.id === ref);
            if (discs.every((disc) => Math.hypot(Math.max(disc.x - rect.x - rect.w, 0, rect.x - disc.x - disc.w), Math.max(disc.y - rect.y - rect.h, 0, rect.y - disc.y - disc.h)) > 0)) {
                beside += 1;
                assert.ok(chart.parts.get(ref).ops.some((op) => op.op === 'polyline'), 'a line leads from there to the discs');
                continue;
            }
            for (const p of corners(rect)) assert.deepEqual(setsAt(chart, sets, p), covered, `${count} sets: ${covered}`);
        }
        const whole = overlaps.find(({ covered }) => covered.length === count);
        assert.deepEqual(setsAt(chart, sets, middle(chart.parts.get(whole.ref).label)), sets, 'all share the middle');
        if (count < 4) assert.equal(beside, 0, 'two and three sets have every combination');
        for (const ref of sets) assert.deepEqual(setsAt(chart, sets, middle(chart.parts.get(ref).label)), [ref], 'the name of a set where only that set is');
    }
    // two opposite ones of four alone share nothing here: the text says of which sets it speaks
    const { doc, id, ids: [a, , c] } = make('venn', 'vennSet', many(4, (i) => ({ name: `Set ${'ABCD'[i]}` })));
    const both = addOverlap(doc, id, [a, c], { name: 'Both' });
    assert.equal(writtenOf(lay(doc, id).chart, both), 'Both Set A ∩ Set C');
});

test('venn: the areas follow the sizes once every set has one; texts of any length stay apart, many sets are still drawn', () => {
    const { doc, id, ids: [a, b, c] } = make('venn', 'vennSet', [{ name: 'All', value: 100 }, { name: 'Some', value: 25 }, { name: 'Few' }]);
    const wide = (ref) => lay(doc, id).chart.parts.get(ref).rect.w;
    assert.deepEqual([wide(a) === wide(b), wide(b) === wide(c)], [true, true]);
    updateItem(doc, c, { value: 4 });
    assert.ok(Math.abs(wide(a) / wide(b) - 2) < 1e-6 && Math.abs(wide(a) / wide(c) - 5) < 1e-6);
    updateItem(doc, c, { value: 0 });
    assert.equal(wide(a), wide(b));
    for (const covered of [[a, b], [a, b], [b, c], [a, b, c], [a], []]) addOverlap(doc, id, covered, { name: LONG, text: PROSE });
    updateItem(doc, a, { name: LONG.replace(/ /g, ''), text: PROSE });
    assertReadable(lay(doc, id).chart, 'long texts');
    for (const count of [0, 1, 9, 40]) {
        const more = make('venn', 'vennSet', many(count, (i) => ({ name: `Set ${i}` })));
        assertReadable(lay(more.doc, more.id).chart, `${count} sets`);
    }
});

test('venn: however many texts of whatever length have to stand beside the discs, each finds a place', () => {
    const words = (count, from) => Array.from({ length: count }, (_, i) => ['market', 'research', 'a', 'support', 'by', 'customer', 'of', 'quality'][(i * 5 + from) % 8]).join(' ');
    for (const sets of [1, 2, 3]) for (const count of [1, 5, 9, 12, 13, 30]) for (const length of [2, 21, 60]) {
        const { doc, id, ids } = make('venn', 'vennSet', many(sets, (i) => ({ name: `Set ${i}` })));
        for (let i = 0; i < count; i += 1) addOverlap(doc, id, i % 3 ? [] : ids.slice(0, 2), { name: `T${i}`, text: words(length, i) });
        const { chart } = lay(doc, id);
        assertApart(textsOf(chart).map((text) => text.rect), `${sets} sets, ${count} texts of ${length} words`);
        assert.equal([...chart.parts.values()].filter((part) => part.leftOver).length, 0);
    }
});

test('venn: a set is dropped into the order, an overlap onto the sets it is common to', () => {
    const { doc, id, ids: [a, b, c], diagram } = make('venn', 'vennSet', ['a', 'b', 'c'].map((name) => ({ name })));
    const x = addOverlap(doc, id, [a, b]);
    const { chart } = lay(doc, id);
    const [pa, pb, pc] = [a, b, c].map((ref) => middle(chart.parts.get(ref).rect));
    const centre = { x: (pa.x + pb.x + pc.x) / 3, y: (pa.y + pb.y + pc.y) / 3 };
    const drop = (p) => { placeItem(doc, id, x, lay(doc, id).chart.place(p, { kind: 'vennOverlap', id: x }), { rules }); return element(doc, x).covered || []; };
    assert.deepEqual(drop(centre), [a, b, c]);
    const { rect } = chart.parts.get(b);
    assert.deepEqual(drop({ x: rect.x + rect.w - 8, y: pb.y }), [b], 'where only one set is');
    assert.deepEqual(drop({ x: (pb.x + pc.x) / 2, y: pb.y + 40 }), [b, c]);
    assert.deepEqual(drop({ x: 0, y: 0 }), [], 'beside the discs it is common to none');
    assertValid(doc, 'an overlap of nothing');
    assert.ok(isIn(lay(doc, id).chart.bounds, middle(lay(doc, id).chart.parts.get(x).rect)));
    // a set, clockwise: dropped beyond the third it is the last
    placeItem(doc, id, a, chart.place({ x: pc.x - 30, y: pc.y - 40 }, { kind: 'vennSet', id: a }), { rules });
    assert.deepEqual(order(diagram).filter((ref) => ref !== x), [b, c, a]);
});

test('venn: overlaps go with their sets when they are copied, and stay when a set is taken away', () => {
    const { doc, id, ids: [a, b] } = make('venn', 'vennSet', [{ name: 'A' }, { name: 'B' }]);
    const x = addOverlap(doc, id, [a, b]);
    const { ids: copies } = pasteItems(doc, id, copyItems(doc, id, [a, b, x]), { rules });
    const copied = copies.map((ref) => element(doc, ref));
    assert.deepEqual(copied.find((e) => e.kind === 'vennOverlap').covered, copied.filter((e) => e.kind === 'vennSet').map((e) => e.id), 'the copy is common to the copies');
    const { ids: [alone] } = pasteItems(doc, id, copyItems(doc, id, [x]), { rules });
    assert.deepEqual(element(doc, alone).covered, [a, b], 'copied by itself it is common to the same sets');
    removeItems(doc, [a]);
    assert.deepEqual(element(doc, x).covered, [b]);
    assertValid(doc, 'one set less');
    // in another document, the sets it was common to are not there
    const other = make('venn', 'vennSet', []);
    const { ids: [stranger] } = pasteItems(other.doc, other.id, copyItems(doc, id, [alone]), { rules });
    assertValid(other.doc, 'an overlap of sets that are elsewhere');
    assert.equal(element(other.doc, stranger).covered, undefined);
    // copied with some of its sets only: those, and the others where they are; no copy is taken for one of the others
    const three = make('venn', 'vennSet', [{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
    const all = addOverlap(three.doc, three.id, three.ids);
    const clip = copyItems(three.doc, three.id, [...three.ids.slice(1), all]);
    const names = (to, ids) => element(to, ids.find((ref) => element(to, ref).kind === 'vennOverlap')).covered.map((ref) => `${element(to, ref).name}${ids.includes(ref) ? ' copied' : ''}`);
    assert.deepEqual(names(three.doc, pasteItems(three.doc, three.id, clip, { rules }).ids), ['A', 'B copied', 'C copied']);
    removeItems(three.doc, three.ids.slice(0, 1));
    assert.deepEqual(names(three.doc, pasteItems(three.doc, three.id, clip, { rules }).ids), ['B copied', 'C copied']);
    const empty = make('venn', 'vennSet', []);
    assert.deepEqual(names(empty.doc, pasteItems(empty.doc, empty.id, clip, { rules }).ids), ['B copied', 'C copied']);
    assertValid(three.doc, 'pasted twice');
    assertValid(empty.doc, 'pasted elsewhere');
});

test('the form of an overlap has a switch for every set of the diagram, and all of them write one list', () => {
    const forms = readJson('src/frontend/studio/uml-element-forms.json');
    const { doc, id, ids: [a, b, c], diagram } = make('venn', 'vennSet', ['A', 'B', 'C'].map((name) => ({ name })));
    const item = element(doc, addOverlap(doc, id, [b]));
    const names = fieldNamesFor(forms, { type: 'element', kind: 'vennOverlap', diagramType: 'venn' });
    const { forms: own, names: shown } = expandFields(forms, names, doc.model.elements, (def, set) => `In ${set.name}`);
    const switches = shown.filter((name) => own.fields[name].of);
    assert.deepEqual(switches.map((name) => [own.fields[name].label, own.fields[name].of]), [['In A', a], ['In B', b], ['In C', c]]);
    const definition = buildFormDefinition(own, shown);
    assert.ok(definition.fields.every((field) => !('of' in field) && !('each' in field)), 'what only the Studio knows does not reach the form');
    const sources = { item, view: diagram.nodes[3], diagram, document: doc };
    const values = readValues(own, shown, sources);
    assert.deepEqual(switches.map((name) => values[name]), [false, true, false]);
    const change = (states) => buildPatches(own, shown, { ...values, ...Object.fromEntries(switches.map((name, i) => [name, states[i]])) }, sources);
    assert.deepEqual(change([true, true, true]).patches.item, { covered: [b, a, c] });
    assert.deepEqual(change([true, false, false]).patches.item, { covered: [a] });
    assert.deepEqual(change([false, false, false]).patches.item, { covered: null });
    assert.deepEqual(change([false, true, false]).patches.item, {}, 'what was not touched is not written');
    // a form without such fields is what it was
    assert.deepEqual(expandFields(forms, ['name'], doc.model.elements, String), { forms, names: ['name'] });
});

/* ───────────────────────── causes ───────────────────────── */

/** A cause-and-effect diagram from a nested list: { name, below?: [the same …] } → { doc, id, diagram, byName }. */
function fish(...roots) {
    const { doc, id, diagram } = make('fishbone', 'treeNode', []);
    const byName = {};
    const add = (item, parent) => {
        const ref = addElement(doc, id, 'treeNode', { ...T, at: { parent, before: null }, props: { name: item.name } }).id;
        byName[item.name] = ref;
        for (const next of item.below || []) add(next, ref);
    };
    for (const root of roots) add(root, null);
    return { doc, id, diagram, byName };
}
const parentIn = (doc, ref) => doc.model.relations.find((r) => r.kind === 'parentOf' && r.target === ref)?.source ?? null;
const leaf = (...names) => names.map((name) => ({ name }));

test('fishbone: the effect at the head, categories by turns above and below the spine, every cause on a bone of its own', () => {
    const { doc, id, byName: at } = fish({ name: 'Effect', below: [
        { name: 'A', below: [{ name: 'a1', below: leaf('a11', 'a12') }, { name: 'a2' }] }, { name: 'B', below: leaf('b1', 'b2') }, { name: 'C' }, { name: 'D', below: leaf(LONG) }, { name: 'E' },
    ] });
    assertValid(doc, 'fish');
    const layout = lay(doc, id);
    const { chart } = layout;
    const rect = (name) => chart.parts.get(at[name]).rect;
    assertReadable(chart, 'fish');
    const spine = middle(rect('Effect')).y;
    assert.ok(Object.keys(at).every((name) => name === 'Effect' || rect(name).x + rect(name).w < rect('Effect').x), 'the head is on the right of all');
    assert.deepEqual(['A', 'B', 'C', 'D', 'E'].map((name) => middle(rect(name)).y < spine), [true, false, true, false, true]);
    assert.ok(rect('A').x < rect('C').x && rect('C').x < rect('E').x && rect('B').x < rect('D').x);
    assert.ok(['a1', 'a11', 'a12', 'a2'].every((name, i, all) => !i || rect(all[i - 1]).y < rect(name).y), 'read from the top down');
    // every relation is a bone: from what it hangs on (a category: from the spine) to its item
    for (const edge of layout.edges) {
        const end = edge.points[edge.points.length - 1];
        assert.ok(isIn(chart.parts.get(edge.targetNode.id).rect, end, 2), `the bone of ${edge.targetNode.id} ends at it`);
        if (edge.sourceNode.id === at.Effect) assert.equal(edge.points[0].y, spine);
    }
    // the colours of a cause, which has no box: the ground under it and its bone (a bone with a colour of its own keeps that)
    const colours = (name) => { const { chart: now, edges: bones } = lay(doc, id); return [now.parts.get(at[name]).ops[0].fill, bones.find((edge) => edge.targetNode.id === at[name]).ops[0].stroke]; };
    updateItem(doc, at.b1, { style: { fill: '--cl-warning-light', stroke: '--cl-danger' } });
    assert.deepEqual(colours('b1'), ['--cl-warning-light', '--cl-danger']);
    updateItem(doc, doc.model.relations.find((r) => r.target === at.b1).id, { style: { stroke: '--cl-success' } });
    assert.deepEqual(colours('b1')[1], '--cl-success');
    // a second effect is a second fish below the first, and nothing at all is still something to drop on
    const two = fish({ name: 'One', below: leaf('A', 'B') }, { name: 'Two', below: leaf('C') });
    const both = lay(two.doc, two.id).chart;
    assert.ok(both.parts.get(two.byName.Two).rect.y > both.parts.get(two.byName.B).rect.y);
    assertReadable(both, 'two fish');
    // a connector between two items is no bone, even when it was there first
    addRelation(two.doc, two.id, 'connector', two.byName.One, two.byName.Two, { rules, defaults });
    placeItem(two.doc, two.id, two.byName.Two, { parent: two.byName.One, before: null }, { rules, defaults });
    const bones = lay(two.doc, two.id).edges.filter((edge) => edge.targetNode.id === two.byName.Two);
    assert.deepEqual(bones.map((edge) => [edge.kind, !!edge.ops]).sort(), [['connector', false], ['parentOf', true]]);
});

test('fishbone: many causes, deep and long ones, leave each other room', () => {
    const deep = (level) => ({ name: `${level} ${LONG}`, below: level < 12 ? [deep(level + 1), { name: `beside ${level}` }] : [] });
    const { doc, id } = fish({ name: LONG, below: [deep(1), ...many(7, (i) => ({ name: `Category ${i} ${i % 2 ? LONG : ''}`, below: many(i * 3, (k) => ({ name: `Cause ${i}.${k} ${k % 3 ? '' : PROSE}` })) }))] });
    const { chart } = lay(doc, id);
    assertReadable(chart, 'a full one');
    assertApart([...chart.parts.values()].map((part) => part.rect), 'boxes');
});

test('fishbone: what is dropped hangs on the bone it falls on', () => {
    const { doc, id, byName: at, diagram } = fish({ name: 'Effect', below: [{ name: 'A', below: [{ name: 'a1', below: leaf('a11') }, { name: 'a2' }] }, { name: 'B' }, { name: 'C' }] });
    const { chart } = lay(doc, id);
    const rect = (name) => chart.parts.get(at[name]).rect;
    const place = (p, name = null) => chart.place(p, { kind: 'treeNode', id: name && at[name] });
    const row = (name, part) => ({ x: middle(rect(name)).x, y: rect(name).y + rect(name).h * part });
    assert.deepEqual(place(middle(rect('Effect'))), { parent: at.Effect, before: null }, 'on the head: another category');
    assert.deepEqual(place(middle(rect('B'))), { parent: at.B, before: null }, 'on a category: a cause of it');
    assert.deepEqual(place(row('a2', 0.5)), { parent: at.a2, before: null }, 'on a cause: what causes that');
    assert.deepEqual(place(row('a2', 0.02)), { parent: at.A, before: at.a2 }, 'above it: before it');
    assert.deepEqual(place(row('a1', 0.98)), { parent: at.a1, before: at.a11 }, 'below one that has causes: the first of them');
    assert.deepEqual(place({ x: rect('A').x - 10, y: rect('A').y + 5 }), { parent: at.Effect, before: at.A }, 'out where the categories stand: one of them');
    assert.deepEqual(place({ x: 0, y: 5000 }), { parent: null, before: null }, 'far away: an effect of its own');
    // nothing hangs on itself or on one of its own branches
    assert.deepEqual(place(row('a11', 0.5), 'a1'), { parent: at.A, before: at.a2 });
    assert.deepEqual(place(row('a2', 0.5), 'A'), { parent: at.Effect, before: at.B }, 'a category among its own causes stays where it is');
    assert.deepEqual(place(middle(rect('B')), 'Effect'), { parent: null, before: null });
    placeItem(doc, id, at.a11, place(middle(rect('B')), 'a11'), { rules, defaults });
    assert.equal(parentIn(doc, at.a11), at.B);
    // the arrow keys: along the side it is on, and across the spine
    const beforeAll = order(diagram).filter((ref) => ['A', 'B', 'C'].some((name) => at[name] === ref));
    const nudge = (name, dx, dy) => { const to = lay(doc, id).chart.nudge(at[name], dx, dy); if (to) placeItem(doc, id, at[name], to, { rules, defaults }); return order(diagram).filter((ref) => beforeAll.includes(ref)); };
    assert.deepEqual(nudge('A', 1, 0), [at.B, at.C, at.A]);
    assert.deepEqual(nudge('A', -1, 0), [at.A, at.B, at.C]);
    assert.deepEqual(nudge('A', 0, 1), [at.B, at.A, at.C]);
    assert.equal(lay(doc, id).chart.nudge(at.B, -1, 0), null, 'there is nothing further that way');
    assertValid(doc, 'moved about');
});

test('a place that is refused leaves the document as it was, and only what the diagram shows can be given one', () => {
    for (const type of ['treemap', 'fishbone']) {
        const { doc, id, ids: [a, b] } = make(type, 'treeNode', [{ name: 'A' }, { name: 'B' }]);
        const note = addElement(doc, id, 'note', { ...T, x: 0, y: 0, props: { text: 'why' } }).id;
        const holder = addElement(doc, doc.diagrams[0].id, 'package', { ...T, x: 0, y: 0, props: { name: 'P', members: [b] } }).id;
        const elsewhere = addDiagram(doc, type, { rules, defaults }).id;
        const away = addElement(doc, elsewhere, 'treeNode', { ...T, props: { name: 'Away' } }).id;
        const before = cloneJson(doc);
        const refused = (what) => { let code = null; try { what(); } catch (error) { code = error instanceof EditError ? error.code : String(error); } assert.deepEqual(doc, before, `${type}: ${code}`); return code; };
        assert.equal(refused(() => placeItem(doc, id, b, { container: null, parent: note }, { rules, defaults })), 'source-kind');
        assert.equal(refused(() => addElement(doc, id, 'treeNode', { ...T, at: { parent: note } })), 'source-kind');
        assert.equal(refused(() => addElement(doc, id, 'treeNode', { ...T, at: { parent: away } })), 'not-shown');
        assert.equal(refused(() => placeItem(doc, id, away, { parent: a }, { rules, defaults })), 'missing', 'it is in another diagram');
        assert.equal(refused(() => placeItem(doc, id, note, { before: a }, { rules, defaults })), 'placement', 'a note stands where it is put');
        assert.equal(placeItem(doc, id, b, { container: null, parent: a }, { rules, defaults }).changed, true);
        assert.deepEqual([parentIn(doc, b), element(doc, holder).members], [a, undefined]);
        assertValid(doc, type);
    }
});

test('an item whose line to its parent the diagram does not show stands by itself there, and can be hung on any other', () => {
    for (const type of ['treemap', 'fishbone']) {
        const { doc, id, ids: [a, b, c], diagram } = make(type, 'treeNode', [{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
        const line = addRelation(doc, id, 'parentOf', a, c, { rules, defaults }).id;
        const hidden = () => { const own = cloneJson(doc); const its = own.diagrams.find((d) => d.id === id); its.edges = []; return [own, its]; };
        for (const parent of [a, b]) {
            const [own, its] = hidden();
            assert.deepEqual(placeItem(own, id, c, { parent, before: null }, { rules, defaults }), { changed: true, created: [] });
            assert.deepEqual([parentIn(own, c), its.edges.map((view) => view.ref), own.model.relations.length], [parent, [line], 1], `${type}: the line that is there is used`);
            assertValid(own, type);
        }
        // a step in the order is no step out of the tree
        const [own] = hidden();
        placeItem(own, id, c, { parent: null, before: a }, { rules, defaults });
        assert.deepEqual([parentIn(own, c), order(own.diagrams.find((d) => d.id === id))], [a, [c, a, b]]);
        assert.equal(diagram.edges.length, 1);
        const note = addElement(doc, id, 'note', { ...T, x: 0, y: 0, props: { text: 'why' } }).id;
        const [refused] = hidden();
        const before = cloneJson(refused);
        assert.throws(() => placeItem(refused, id, c, { parent: note }, { rules, defaults }), EditError);
        assert.deepEqual(refused, before, `${type}: a parent that is refused changes nothing`);
    }
});

test('an item with a line to its parent in another diagram as well: what is done to it here is done to the line of this diagram', () => {
    const { doc, id, ids: [effect, a, b], diagram } = make('fishbone', 'treeNode', [{ name: 'Effect' }, { name: 'A' }, { name: 'B' }]);
    for (const to of [a, b]) addRelation(doc, id, 'parentOf', effect, to, { rules, defaults });
    const { id: elsewhere } = addDiagram(doc, 'hierarchy', { rules, defaults });
    const other = doc.diagrams.find((d) => d.id === elsewhere);
    other.nodes = [effect, a, b].map((ref) => ({ ref, x: 0, y: 0 }));
    other.edges = [a, b].map((ref) => ({ ref: `other_${ref}`, routing: 'orthogonal' }));
    doc.model.relations.push(...[a, b].map((ref) => ({ id: `other_${ref}`, kind: 'parentOf', source: effect, target: ref })));
    assertValid(doc, 'two lines to one item');
    placeItem(doc, id, b, lay(doc, id).chart.nudge(b, 0, -1), { rules, defaults });
    assert.deepEqual(order(diagram), [effect, b, a]);
    placeItem(doc, id, b, { parent: null }, { rules, defaults });
    assert.deepEqual([diagram.edges.length, other.edges.length], [1, 2]);
    // of two lines that one diagram shows the first counts, as in the picture
    diagram.edges.push({ ref: `other_${b}`, routing: 'straight' }, { ref: 'second', routing: 'straight' });
    doc.model.relations.push({ id: 'second', kind: 'parentOf', source: a, target: b });
    const before = cloneJson(doc.model.relations);
    placeItem(doc, id, b, { parent: effect, before: null }, { rules, defaults });
    assert.deepEqual([order(diagram), doc.model.relations], [[effect, a, b], before]);
});

test('what a hidden item holds keeps its place under it when it is put in another order', () => {
    const hide = (doc, id, refs) => { const layer = addLayer(doc, id, { defaults }).id; setLayer(doc, id, refs, layer); updateLayer(doc, id, layer, { visible: false }); };
    for (const what of ['the parent', 'the line to it']) {
        const { doc, id, ids: [effect, a, b, cause] } = make('fishbone', 'treeNode', [{ name: 'Effect' }, { name: 'A' }, { name: 'B' }, { name: 'Cause' }]);
        const [, , line] = [[effect, a], [effect, b], [b, cause]].map(([from, to]) => addRelation(doc, id, 'parentOf', from, to, { rules, defaults }).id);
        hide(doc, id, [what === 'the parent' ? b : line]);
        const at = lay(doc, id).chart.nudge(cause, 0, -1);
        assert.equal(at.parent, null, `without ${what} it stands by itself in the picture`);
        assert.equal(placeItem(doc, id, cause, at, { rules, defaults }).changed, true);
        assert.equal(parentIn(doc, cause), b);
    }
    // the same goes for what an element holds
    const trip = make('journey', 'journeyTask', [{ name: 'Ask' }, { name: 'Book' }]);
    const section = addElement(trip.doc, trip.id, 'journeySection', { ...T, props: { name: 'Before', members: [...trip.ids] } }).id;
    hide(trip.doc, trip.id, [section]);
    placeItem(trip.doc, trip.id, trip.ids[1], { container: null, before: trip.ids[0] }, { rules, defaults });
    assert.deepEqual(element(trip.doc, section).members, [trip.ids[1], trip.ids[0]]);
});

test('an item that is hung on another one is seen there, also when the line to its parent is on a hidden layer', () => {
    /** What an item hangs on in the picture. */
    const under = (doc, id, item) => { const { nodes, chart } = lay(doc, id); return chart.place(middle(nodes.find((node) => node.id === item).rect), { kind: 'treeNode', id: item }).parent; };
    for (const type of ['fishbone', 'treemap']) for (const first of [false, true]) {
        const { doc, id, ids: [effect, a, b] } = make(type, 'treeNode', [{ name: 'Effect' }, { name: 'A', value: 2 }, { name: 'B', value: 3 }]);
        const [, line] = [a, b].map((to) => addRelation(doc, id, 'parentOf', effect, to, { rules, defaults }).id);
        const { id: layer } = addLayer(doc, id, { defaults });
        setLayer(doc, id, [line], layer);
        updateLayer(doc, id, layer, { visible: false });
        assert.equal(under(doc, id, b), null);
        if (first) placeItem(doc, id, b, { parent: null, before: effect }, { rules, defaults });
        for (const parent of [effect, a, effect]) {
            placeItem(doc, id, b, { parent, before: null }, { rules, defaults });
            assert.deepEqual([parentIn(doc, b), under(doc, id, b)], [parent, parent], `${type}: in the model and in the picture`);
        }
        assert.equal(doc.model.relations.length, 2);
        assertValid(doc, type);
    }
    // a new line is on the layer of the item: it is seen as long as the item is
    for (const isHiddenFirst of [true, false]) {
        const { doc, id, ids: [x, y], diagram } = make('fishbone', 'treeNode', [{ name: 'X' }, { name: 'Y' }]);
        const { id: layer } = addLayer(doc, id, { defaults });
        setLayer(doc, id, [x, y], layer);
        const hide = () => updateLayer(doc, id, diagram.layers[0].id, { visible: false });
        if (isHiddenFirst) hide();
        placeItem(doc, id, y, { parent: x, before: null }, { rules, defaults });
        if (!isHiddenFirst) hide();
        assert.deepEqual([parentIn(doc, y), under(doc, id, y), diagram.edges[0].layer], [x, x, layer]);
    }
});

test('of two lines to one item the first that is seen counts, as in the picture', () => {
    const { doc, id, ids: [effect, p, q, a, b], diagram } = make('fishbone', 'treeNode', ['Effect', 'P', 'Q', 'A', 'B'].map((name) => ({ name })));
    for (const [from, to] of [[effect, p], [effect, q], [q, a]]) addRelation(doc, id, 'parentOf', from, to, { rules, defaults });
    doc.model.relations.push({ id: 'one', kind: 'parentOf', source: p, target: b }, { id: 'two', kind: 'parentOf', source: q, target: b });
    diagram.edges.push({ ref: 'one', routing: 'straight' }, { ref: 'two', routing: 'straight' });
    const { id: layer } = addLayer(doc, id, { defaults });
    setLayer(doc, id, ['one'], layer);
    updateLayer(doc, id, layer, { visible: false });
    placeItem(doc, id, b, lay(doc, id).chart.nudge(b, 0, -1), { rules, defaults });
    assert.deepEqual(order(diagram), [effect, p, q, b, a]);
});

test('an item that cannot stand where it is asked for is taken back alone: the rest of the document is not tidied', () => {
    const { doc, id } = make('treemap', 'treeNode', [{ name: 'A' }]);
    const note = addElement(doc, id, 'note', { ...T, x: 0, y: 0, props: { text: 'why' } }).id;
    doc.model.elements.push({ id: 'empty', kind: 'package', name: 'P', members: [] });
    const before = cloneJson(doc);
    assert.throws(() => addElement(doc, id, 'treeNode', { ...T, at: { parent: note } }), EditError);
    assert.deepEqual(doc, before);
});

test('fishbone: it grows from the keyboard as a mind map does; a new one begins with an effect and four categories', () => {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { id } = addDiagram(doc, 'fishbone', { rules, defaults, start: true });
    const diagram = doc.diagrams.find((d) => d.id === id);
    const [effect, ...categories] = order(diagram);
    assert.deepEqual([categories.length, ...categories.map((ref) => parentIn(doc, ref))], [4, effect, effect, effect, effect]);
    // Tab, Shift+Tab (editor.js branch: the tree is tidied after it, which leaves a diagram that lays itself out alone)
    const tab = (from, sibling = false) => {
        const made = addBranch(doc, id, from, { ...T, sibling }).id;
        autoLayout(doc, id, { notation, rules, measurer });
        assertValid(doc, 'a branch');
        assert.ok(lay(doc, id).chart.parts.get(made));
        return made;
    };
    const cause = tab(categories[1]);
    assert.equal(parentIn(doc, cause), categories[1]);
    assert.equal(parentIn(doc, tab(cause)), cause);
    assert.equal(parentIn(doc, tab(cause, true)), categories[1]);
    assert.equal(rules.autoLayout.algorithm.fishbone, 'tree', 'this is what the editor goes by');
});

/* ───────────────────────── all of them ───────────────────────── */

test('every one of them is drawn with nothing on it, with everything taken away, and with three hundred items', () => {
    const drawn = (doc, id) => assert.ok(buildRenderPlan(lay(doc, id), { notation }).ops.every((op) => JSON.stringify(op).indexOf('null,null') < 0 && !/NaN|Infinity/.test(JSON.stringify(op))));
    for (const type of TYPES) {
        const doc = createEmptyDocument({ diagramType: 'class' });
        const { id } = addDiagram(doc, type, { rules, defaults, start: true });
        const diagram = doc.diagrams.find((d) => d.id === id);
        assert.ok(removeItems(doc, order(diagram)).length > 0);
        assert.equal(diagram.nodes.length, 0);
        assertValid(doc, `${type}: emptied`);
        drawn(doc, id);
        const kind = rules.diagrams[type].elements[0];
        for (const ref of many(300, (i) => `n${i}`)) { doc.model.elements.push({ id: ref, kind, name: ref }); diagram.nodes.push({ ref, x: 0, y: 0 }); }
        if (type === 'fishbone') for (let i = 1; i < 300; i += 1) doc.model.relations.push({ id: `r${i}`, kind: 'parentOf', source: `n${Math.floor((i - 1) / 6)}`, target: `n${i}` });
        drawn(doc, id);
        assert.equal(lay(doc, id).chart.parts.size, 300);
    }
});

/* ───────────────────────── Mermaid ───────────────────────── */

const VENN = `venn-beta
  title "Two shops"
  set A["Bakery"]:20
    text t1["Bread<br/>rolls"]
    text open
  set B
  union A,B["Coffee: hot"]:3
    text ab["Tea"]
  union B, C
  union A,C
    text ac["Only at noon"]
  style A fill:#f00
  nonsense here
  set
    text lost["of no set"]
`;

test('a Mermaid venn: sets with their sizes, unions with the sets they are common to, texts under what they belong to', () => {
    const [{ ir, issues }] = parseDiagramText(VENN, { path: 'a.mmd' });
    assert.deepEqual([ir.type, ir.name], ['venn', 'Two shops']);
    assert.deepEqual(ir.nodes.map(({ key, props, refs }) => [key, props, refs?.covered]), [
        ['set:A', { name: 'Bakery', value: 20, text: 'Bread\nrolls\nopen' }, undefined], ['set:B', { name: 'B' }, undefined],
        ['union:7', { name: 'Coffee: hot', text: 'Tea' }, ['set:A', 'set:B']],
        ['set:C', { name: 'C' }, undefined],                   // only named by a union; one without a text says nothing that is not drawn
        ['union:10', { name: '', text: 'Only at noon' }, ['set:A', 'set:C']],
    ]);
    assert.deepEqual(issues.map((issue) => [issue.code, issue.line]), [['unparsed', 13], ['unparsed', 14], ['unparsed', 15]]);

    const [much] = parseDiagramText(`venn\nset A\n${Array.from({ length: 300 }, (_, i) => `text t${i}["some more words number ${i}"]`).join('\n')}`, { path: 'a.mmd' });
    const kept = much.ir.nodes[0].props.text.split('\n');
    assert.deepEqual([much.issues.map((issue) => [issue.code, issue.line, issue.detail]), kept.at(-1)], [[['too-many-nodes', kept.length + 3, String(300 - kept.length)]], `some more words number ${kept.length - 1}`],
        'the texts there is no room for are counted, none is cut in the middle');

    const doc = createEmptyDocument({ diagramType: 'class' });
    const { diagrams: [made] } = importDiagramText(doc, VENN, { path: 'a.mmd', ...T });
    assertValid(doc, 'imported');
    const [a, b] = doc.model.elements;
    assert.deepEqual([a.name, a.value, a.text, b.name], ['Bakery', 20, 'Bread\nrolls\nopen', 'B']);
    assert.deepEqual(doc.model.elements.find((e) => e.name === 'Coffee: hot').covered, [a.id, b.id]);
    assertReadable(lay(doc, made.diagramId).chart, 'imported');
});

test('a Mermaid ishikawa: the first line is the effect, the indentation says what causes what', () => {
    const text = 'ishikawa\n    Bread is late\n    Oven\n        Class of its own: old\n            "Style" of the door\n    People\n      Too few\n  Room\n';
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { diagrams: [made] } = importDiagramText(doc, text, { path: 'a.mmd', ...T });
    assert.deepEqual([made.type, made.issues], ['fishbone', []]);
    assertValid(doc, 'imported');
    const nameOf = (ref) => element(doc, ref)?.name ?? null;
    assert.deepEqual(doc.model.elements.map((e) => [e.name, nameOf(parentIn(doc, e.id))]), [
        ['Bread is late', null], ['Oven', 'Bread is late'], ['Class of its own: old', 'Oven'], ['"Style" of the door', 'Class of its own: old'],
        ['People', 'Bread is late'], ['Too few', 'People'], ['Room', 'Bread is late'],
    ]);
    // the effect may stand beside the word; deeper than the limit allows is cut off and said
    const [{ ir, issues }] = parseDiagramText(`ishikawa-beta Late\n${many(70, (i) => `${' '.repeat(i + 1)}why ${i}`).join('\n')}`, { path: 'a.mmd' });
    assert.deepEqual([ir.nodes[0].props.name, ir.nodes.length, ir.links.length, issues.map((issue) => issue.code)], ['Late', 71, 70, ['too-deep']]);
});

test('both readers take whatever they are given: cut off anywhere, or with signs that mean nothing', () => {
    const fishText = 'ishikawa\n  A\n    B "c" [d]: 3\n  E';
    for (const text of [VENN, fishText]) {
        for (let end = 4; end <= text.length; end += 1) {
            for (const more of ['', '"', '["', ':', ',,', '[]:']) {
                const [entry] = parseDiagramText(text.slice(0, end) + more, { path: 'a.mmd' });
                assert.ok(!entry.issues.some((issue) => issue.code === 'failed'), text.slice(0, end) + more);
            }
        }
    }
    for (const text of ['venn-beta', 'ishikawa']) {
        const doc = createEmptyDocument({ diagramType: 'class' });
        importDiagramText(doc, text, { path: 'a.mmd', ...T });
        assertValid(doc, `${text} without anything`);
    }
});
