// charts.test.mjs — diagrams that lay themselves out (layout/charts), and what the legend can ask of drawn shapes and
// cards. What holds for every such type is checked here for all of them; what only one type does is in its own test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument, getDiagram } from '../../src/frontend/uml/model/document.js';
import { addDiagram, addElement, addRelation, removeItems, updateItem, updateDiagram, placeItem, placementOf, copyItems, pasteItems, isArranged } from '../../src/frontend/uml/model/edit.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { chartTypes, hasChart } from '../../src/frontend/uml/layout/charts/index.js';
import { niceScale, numberText, opsBounds } from '../../src/frontend/uml/layout/charts/common.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { shapeOps, turned } from '../../src/frontend/uml/render/custom-shape.js';
import { captureShape } from '../../src/frontend/uml/render/capture.js';
import { layoutNodeContent, textRows } from '../../src/frontend/uml/layout/measure.js';
import { choiceKeys, findText } from '../../src/frontend/uml/model/find.js';
import { parseDiagramText } from '../../src/frontend/uml/import/index.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { rules, defaults, notation, measurer, schema, sample, golden, SAMPLE_NAMES } from './helpers.mjs';

const T = { rules, defaults, notation, measurer };
const arrangedKinds = (type) => rules.diagrams[type].elements.filter((kind) => placementOf(rules, type, kind) === 'arranged');
const TYPES = Object.keys(rules.diagrams).filter((type) => arrangedKinds(type).length);
const lay = (doc, id) => layoutDiagram(doc, id, { notation, rules, measurer });
const assertValid = (doc, what) => { const { valid, issues } = validateDocument(doc, { schema, rules }); assert.ok(valid, `${what}: ${JSON.stringify(issues.slice(0, 3))}`); };

/** A document with one diagram of a type, with what the Studio puts on a new one. */
function begin(type) {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { id } = addDiagram(doc, type, { rules, defaults, start: true });
    return { doc, id, diagram: doc.diagrams.find((d) => d.id === id) };
}

const finite = (value) => {
    if (typeof value === 'number') return Number.isFinite(value);
    if (Array.isArray(value)) return value.every(finite);
    return value === null || typeof value !== 'object' || Object.values(value).every(finite);
};

test('every type whose items are placed by what they say has a layout, and every layout a type', () => {
    assert.deepEqual([...chartTypes()].sort(), [...TYPES].sort());
    assert.ok(TYPES.every((type) => hasChart(type) && rules.autoLayout.semantic.includes(type)));
});

test('a new diagram of every such type begins with something to change; all of it has its place, also when it is empty', () => {
    for (const type of TYPES) {
        const { doc, id, diagram } = begin(type);
        assertValid(doc, `${type}: new`);
        const arranged = diagram.nodes.filter((view) => isArranged(rules, type, doc.model.elements.find((e) => e.id === view.ref).kind));
        assert.ok(arranged.length > 0, `${type}: something to begin with`);
        const layout = lay(doc, id);
        for (const view of arranged) {
            const part = layout.chart.parts.get(view.ref);
            assert.ok(part && !part.leftOver, `${type}: ${view.ref} has a place`);
        }
        const plan = buildRenderPlan(layout, { notation });
        assert.ok(plan.ops.length > 0 && finite(plan.ops), `${type}: drawn, with numbers everywhere`);
        // nothing on it at all: still a diagram that can be drawn and dropped on
        const bare = createEmptyDocument({ diagramType: 'class' });
        const { id: bareId } = addDiagram(bare, type, { rules, defaults });
        const empty = lay(bare, bareId);
        assert.ok(finite(buildRenderPlan(empty, { notation }).ops), `${type}: empty`);
        assert.equal(typeof empty.chart.place({ x: 10, y: 10 }, { kind: arranged[0] ? arrangedKinds(type)[0] : null }), 'object');
    }
});

test('more items than anybody would read keep nobody waiting: cards with moves, points on one spot, texts of the same sets', () => {
    const crowds = {
        cynefin: ['cynefinItem', 200, (i) => ({ name: `Card ${i}`, domain: ['complex', 'complicated', 'clear', 'chaotic', 'confusion'][i % 5] }), 'cynefinMove'],
        quadrant: ['quadrantPoint', 800, (i) => ({ name: `Point ${i}`, across: 0.5, upward: 0.5 })],
        wardley: ['wardleyComponent', 800, (i) => ({ name: `Component ${i}` })],
        venn: ['vennOverlap', 800, (i, sets) => ({ name: `Text ${i}`, covered: sets.slice(0, 2 + (i % 2)) })],
    };
    for (const [type, [kind, count, props, joined]] of Object.entries(crowds)) {
        const doc = createEmptyDocument({ diagramType: 'class' });
        const { id } = addDiagram(doc, type, { rules, defaults });
        const sets = type === 'venn' ? ['A', 'B', 'C'].map((name) => addElement(doc, id, 'vennSet', { ...T, props: { name } }).id) : [];
        const ids = Array.from({ length: count }, (_, i) => addElement(doc, id, kind, { ...T, props: props(i, sets) }).id);
        for (let i = 1; joined && i < count; i += 1) addRelation(doc, id, joined, ids[i - 1], ids[i], T);
        const started = performance.now();
        const layout = lay(doc, id);
        const ms = Math.round(performance.now() - started);
        assert.ok(ids.every((one) => !layout.chart.parts.get(one).leftOver), type);
        assert.ok(ms < 3000, `${type}: ${ms} ms`);
    }
});

test('every item of every such type can be dropped anywhere and moved by the arrow keys: the document stays valid, nothing is lost', () => {
    for (const type of TYPES) {
        const { doc, id, diagram } = begin(type);
        for (const kind of arrangedKinds(type)) addElement(doc, id, kind, { ...T, at: lay(doc, id).chart.place({ x: 150, y: 150 }, { kind }) });
        assertValid(doc, `${type}: one of each kind added`);
        const ids = diagram.nodes.map((view) => view.ref);
        const box = lay(doc, id).chart.bounds;
        for (const ref of ids) {
            const element = doc.model.elements.find((e) => e.id === ref);
            for (const [fx, fy] of [[-0.1, -0.1], [0.2, 0.3], [0.5, 0.5], [0.8, 0.35], [0.4, 0.9], [1.1, 1.1]]) {
                const chart = lay(doc, id).chart;
                const at = chart.place({ x: box.x + box.w * fx, y: box.y + box.h * fy }, { kind: element.kind, id: ref });
                placeItem(doc, id, ref, at, { rules, defaults });
                assertValid(doc, `${type}: ${element.kind} dropped`);
                // what is said about a point is the same whatever was there before: dropping it there again changes nothing
                assert.equal(placeItem(doc, id, ref, at, { rules, defaults }).changed, false, `${type}: ${element.kind} twice at one place`);
            }
            for (const [dx, dy] of [[0, 1], [0, 1], [0, -1], [1, 0], [-1, 0]]) {
                const at = lay(doc, id).chart.nudge(ref, dx, dy);
                if (at) placeItem(doc, id, ref, at, { rules, defaults });
                assertValid(doc, `${type}: ${element.kind} nudged`);
            }
        }
        assert.deepEqual([...diagram.nodes.map((view) => view.ref)].sort(), [...ids].sort(), `${type}: every item is still there, once`);
        assert.ok(finite(buildRenderPlan(lay(doc, id), { notation }).ops), `${type}: still drawn`);
        // copied into the same diagram, and taken away again
        const clip = copyItems(doc, id, [ids[0]]);
        const { ids: pasted = [] } = pasteItems(doc, id, clip, { rules }) || {};
        assertValid(doc, `${type}: pasted`);
        removeItems(doc, pasted.length ? pasted : [ids[0]]);
        assertValid(doc, `${type}: removed`);
        removeItems(doc, getDiagram(doc, id).nodes.map((view) => view.ref));
        assert.equal(getDiagram(doc, id).nodes.length, 0, `${type}: nothing is left`);
        assertValid(doc, `${type}: emptied`);
        assert.ok(finite(buildRenderPlan(lay(doc, id), { notation }).ops), `${type}: drawn when emptied`);
    }
});

test('pie: slices follow each other clockwise and are as large as their share; the value and the order are all there is to say', () => {
    const { doc, id, diagram } = begin('pie');
    const [a, b, c] = diagram.nodes.map((view) => view.ref);
    const shares = () => {
        const parts = lay(doc, id).chart.parts;
        return diagram.nodes.map((view) => parts.get(view.ref).label.x);
    };
    updateItem(doc, a, { value: 50 });
    updateItem(doc, b, { value: 25 });
    updateItem(doc, c, { value: 25 });
    const chart = lay(doc, id).chart;
    const centre = { x: chart.parts.get(a).rect.x, y: chart.parts.get(a).rect.y + chart.parts.get(a).rect.h / 2 };
    // half of the pie to the right, a quarter below on the left, a quarter above it
    assert.ok(chart.parts.get(a).polygon.every((p) => p.x >= centre.x - 0.01));
    assert.ok(chart.parts.get(b).polygon.every((p) => p.x <= centre.x + 0.01 && p.y >= centre.y - 0.01));
    assert.ok(chart.parts.get(c).polygon.every((p) => p.x <= centre.x + 0.01 && p.y <= centre.y + 0.01));
    assert.ok(shares()[0] > centre.x && shares()[1] < centre.x, 'the names stand on the side of their slices');
    // dropped over the last slice, before its middle or after it
    assert.deepEqual(chart.place({ x: centre.x - 100, y: centre.y - 20 }, { kind: 'pieSlice', id: a }), { before: c });
    assert.deepEqual(chart.place({ x: centre.x - 20, y: centre.y - 100 }, { kind: 'pieSlice', id: a }), { before: null });
    const colours = () => [a, b, c].map((ref) => lay(doc, id).chart.parts.get(ref).ops[0].stroke);
    const before = colours();
    placeItem(doc, id, a, { before: null }, { rules, defaults });
    assert.deepEqual(diagram.nodes.map((view) => view.ref), [b, c, a]);
    assert.deepEqual(colours(), before, 'a slice keeps its colour when it is given another place');
    // a slice of nothing has no place in the pie, but is not lost: it stands below it
    updateItem(doc, b, { value: 0 });
    assert.equal(lay(doc, id).chart.parts.get(b).leftOver, true);
    // a ring has its total in the middle; a single slice is the whole disc
    updateDiagram(doc, id, { chart: { donut: true, values: true } });
    const texts = buildRenderPlan(lay(doc, id), { notation }).ops.filter((op) => op.op === 'text').map((op) => op.text);
    assert.ok(texts.includes('75') && texts.some((text) => text.endsWith('(50)')), texts.join(' | '));
    updateItem(doc, c, { value: null });
    assert.ok(finite(buildRenderPlan(lay(doc, id), { notation }).ops));
});

test('pie: many small slices keep their names apart', () => {
    const { doc, id, diagram } = begin('pie');
    for (let i = 0; i < 20; i += 1) addElement(doc, id, 'pieSlice', { ...T, at: {}, props: { name: `Small ${i}`, value: 0.05 } });
    const labels = [...lay(doc, id).chart.parts.values()].map((part) => part.label);
    assert.equal(labels.length, diagram.nodes.length);
    for (const [i, one] of labels.entries()) {
        for (const other of labels.slice(i + 1)) {
            const apart = one.x + one.w <= other.x || other.x + other.w <= one.x || one.y + one.h <= other.y + 0.01 || other.y + other.h <= one.y + 0.01;
            assert.ok(apart, `${JSON.stringify(one)} and ${JSON.stringify(other)}`);
        }
    }
});

test('a Mermaid pie becomes a pie chart', () => {
    const [entry] = parseDiagramText('pie showData title Shelves\n    "Novels" : 412\n    "Maps: old" : 37.5\n    accTitle: skipped\n    nonsense\n', { path: 'a.mmd' });
    assert.deepEqual([entry.ir.type, entry.ir.name, entry.ir.settings], ['pie', 'Shelves', { values: true }]);
    assert.deepEqual(entry.ir.nodes.map((node) => [node.props.name, node.props.value]), [['Novels', 412], ['Maps: old', 37.5]]);
    assert.deepEqual(entry.issues.map((issue) => [issue.code, issue.line]), [['unparsed', 5]]);
    assert.equal(parseDiagramText('pie\n title Two words\n "A": 1', { path: 'a.mmd' })[0].ir.name, 'Two words');
});

test('numbers of a chart: round steps, thousands apart', () => {
    assert.deepEqual(niceScale(0, 97), { lo: 0, hi: 100, step: 20, ticks: [0, 20, 40, 60, 80, 100] });
    assert.deepEqual(niceScale(-12, 30).ticks, [-20, -10, 0, 10, 20, 30]);
    assert.deepEqual([niceScale(5, 5).lo, niceScale(NaN, Infinity).hi], [0, 1]);
    assert.deepEqual([numberText(1284.5), numberText(-0.004), numberText(1e6), numberText('x')], ['1,284.5', '0', '1,000,000', '']);
    assert.equal(opsBounds([], measurer), null);
});

/* ───────────── what a legend can ask of a drawn shape and of a card ───────────── */

const box = { w: 60, h: 20, ops: [{ op: 'rect', x: 0, y: 0, w: 60, h: 20 }, { op: 'line', x1: 0, y1: 5, x2: 60, y2: 5 }, { op: 'path', d: 'M 0 0 L 10 0', x: 5, y: 5 }], pins: { a: [0, 10], b: [60, 10] } };
const content = (element, spec, more = {}) => layoutNodeContent({ id: 'x', kind: 'flowStep', name: 'Name', ...element }, { shape: 'drawn', ...spec }, { notation: { ...notation, ...more }, style: { fontSize: 12 }, measurer });

test('a drawing turns by quarters: its box, its steps and its pins; four of them bring it back', () => {
    const once = turned(box, 1);
    assert.deepEqual([once.w, once.h, once.ops[0], once.pins], [20, 60, { op: 'rect', x: 0, y: 0, w: 20, h: 60 }, { a: [10, 0], b: [10, 60] }]);
    assert.deepEqual(once.ops[1], { op: 'line', x1: 15, y1: 0, x2: 15, y2: 60 }, 'what was near the top is near the right side');
    let back = box;
    for (let i = 0; i < 4; i += 1) back = turned(back, 1);
    assert.deepEqual([back.w, back.h, back.ops[1], back.pins], [box.w, box.h, box.ops[1], box.pins]);
    assert.deepEqual(turned(box, 2).ops[1], { op: 'line', x1: 60, y1: 15, x2: 0, y2: 15 });
    assert.equal(turned(box, 0), box);
    // path data keeps to its own axes: turned, its x is stretched as the height of the node is
    const [, , path] = shapeOps(once, { x: 0, y: 0, w: 20, h: 120 }, { stroke: '--cl-text', lineWidth: 1 });
    assert.deepEqual([path.sx, path.sy, Math.round(path.rotate * 100)], [2, 1, 157]);
});

test('an element turned by a quarter swaps the size it was given, around its middle', () => {
    const doc = createEmptyDocument({ diagramType: 'flowchart' });
    const { id } = addElement(doc, doc.diagrams[0].id, 'flowStep', { ...T, x: 100, y: 100 });
    const view = doc.diagrams[0].nodes[0];
    Object.assign(view, { x: 100, y: 100, w: 120, h: 40 });
    updateItem(doc, id, { rotation: 90 });
    assert.deepEqual([view.x, view.y, view.w, view.h], [140, 60, 40, 120]);
    updateItem(doc, id, { rotation: 270 });
    assert.deepEqual([view.w, view.h], [40, 120], 'half a turn changes nothing about it');
    updateItem(doc, id, { rotation: null });
    assert.deepEqual([view.x, view.y, view.w, view.h], [100, 100, 120, 40]);
});

test('marks on a drawn shape: chosen by a property, kept clear of the text, filled on a solid one', () => {
    const dot = { w: 10, h: 10, ops: [{ op: 'ellipse', cx: 5, cy: 5, rx: 5, ry: 5, fill: '@mark', stroke: '@markLine' }] };
    const spec = {
        drawing: { w: 60, h: 40, solid: true, ops: [{ op: 'rect', x: 0, y: 0, w: 60, h: 40, fill: '@fill' }] },
        marks: [{ by: 'stepType', at: 'topLeft', drawings: { data: dot } }, { by: 'isWeak', at: 'bottom', drawing: dot }, { by: 'isActor', at: 'bottom', drawing: dot }],
    };
    assert.equal(content({ stepType: 'process' }, spec).marks, undefined, 'a value without a drawing shows nothing');
    const all = content({ stepType: 'data', isWeak: true, isActor: true }, spec);
    assert.deepEqual(all.marks.map((mark) => [mark.x, mark.y]), [[5, 5], [all.w / 2 - 12, all.h - 13], [all.w / 2 + 2, all.h - 13]], 'two at the bottom stand side by side');
    assert.ok(all.lines[0].y >= 15 && all.lines[0].y + 16 <= all.h - 13, 'the name stands between them');
    const drawn = shapeOps(dot, { x: 0, y: 0, w: 10, h: 10 }, { stroke: 'S', fill: 'F', mark: 'S', markLine: 'F', lineWidth: 1 });
    assert.deepEqual([drawn[0].fill, drawn[0].stroke], ['S', 'F']);
    assert.equal(content({ isWeak: true }, { ...spec, dashedBy: 'isWeak' }).dashed, true);
    assert.deepEqual(content({ rotation: 90 }, { drawing: box, rotateBy: 'rotation', label: 'none' }).terminals, { a: { x: 10, y: 0 }, b: { x: 10, y: 60 } });
});

test('lines of text a legend asks for: properties, patterns with places, names of values, parts with a rule', () => {
    const element = { name: 'Web shop', stepType: 'data', unit: '', ticket: 'T-1' };
    const own = { ...notation, valueNames: { stepType: { data: 'Data store' } } };
    const rows = (entries, more = {}) => textRows({ ...element, ...more }, entries, { notation: own, measurer, base: 12 }).map((row) => row.text);
    assert.deepEqual(rows([{ field: 'name' }, { pattern: '[{stepType}{: |unit}]' }, { pattern: '({unit})' }, { text: 'always' }]), ['Web shop', '[Data store]', 'always']);
    assert.deepEqual(rows([{ pattern: '[{stepType}{: |unit}]' }], { unit: 'SQL' }), ['[Data store: SQL]']);
    const card = layoutNodeContent({ id: 'x', kind: 'block', ...element }, { shape: 'card', lines: [{ field: 'name', bold: true }, { field: 'ticket', align: 'left', rule: true }] }, { notation: own, style: { fontSize: 12 }, measurer });
    assert.equal(card.rules.length, 1);
    assert.ok(card.lines[0].y < card.rules[0] && card.rules[0] < card.lines[1].y && card.lines[1].align === 'left');
    const plain = layoutNodeContent({ id: 'x', kind: 'block', ...element, ticket: '' }, { shape: 'card', lines: [{ field: 'name' }, { field: 'ticket', rule: true }] }, { notation: own, style: { fontSize: 12 }, measurer });
    assert.equal(plain.rules, undefined, 'no line above a part that is not there');
});

test('a captured picture keeps how strong its areas are filled; a value of a list is no text to be found', () => {
    const { doc, id, diagram } = begin('pie');
    const shape = captureShape(doc, id, [diagram.nodes[0].ref], { notation, rules, measurer, id: 's1', name: 'Slice' });
    assert.ok(shape.ops.some((op) => op.op === 'polygon' && op.fillAlpha === notation.charts.wash));
    doc.shapes = [shape];
    assertValid(doc, 'with the captured shape');
    const choices = choiceKeys(schema);
    assert.ok(['stepType', 'gateType', 'sourceCardinality'].every((name) => choices.has(name)) && !choices.has('name') && !choices.has('states'));
    const flow = sample('flowchart');
    assert.ok(findText(flow, 'decision').some((match) => match.field === 'stepType'));
    assert.ok(findText(flow, 'decision', { choices }).every((match) => match.field !== 'stepType'));
});

/* ───────────── the samples of the types added with this mechanism and since ───────────── */

test('the samples since the pie chart: valid, everything on them has its place, golden plans', () => {
    for (const name of SAMPLE_NAMES.slice(SAMPLE_NAMES.indexOf('pie'))) {
        const doc = sample(name);
        assertValid(doc, name);
        doc.diagrams.forEach((diagram, i) => {
            const layout = lay(doc, diagram.id);
            for (const [id, part] of layout.chart?.parts || []) assert.ok(!part.leftOver, `${name}: ${id} has a place in the chart`);
            const plan = buildRenderPlan(layout, { notation });
            assert.ok(finite(plan.ops), `${name}: numbers everywhere`);
            const { expected } = golden(`${name}${i ? `-${i + 1}` : ''}.plan.json`, plan);
            assert.deepEqual(plan, expected, `${name}: golden plan of ${diagram.id}`);
        });
    }
});
