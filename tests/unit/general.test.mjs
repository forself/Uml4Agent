// The diagram types of everyday use that Visio and Mermaid have and UML does not: flowchart (with lanes), block
// diagram, mind map, timeline, kanban board, network diagram. They are of no notation family; most of what they are
// is in the tables (uml/notation/general-notation.json, diagram-rules.json) — the code they share is tested here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument, cloneJson } from '../../src/frontend/uml/model/document.js';
import {
    addDiagram, addElement, addRelation, addBranch, assignContainer, canConnect, descendantsOf, paletteFor, familyOfDiagram, familyOfKind, diagramCatalog, updateItem,
    addLayer, setLayer, updateLayer,
} from '../../src/frontend/uml/model/edit.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { layoutBalanced } from '../../src/frontend/uml/layout/tree-layout.js';
import { autoLayout, rerouteBlocked } from '../../src/frontend/uml/layout/auto-layout.js';
import { shapeOps } from '../../src/frontend/uml/render/custom-shape.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { fieldNamesFor } from '../../src/frontend/studio/form-codec.js';
import { readJson, sample, schema, rules, defaults, notation, measurer, golden } from './helpers.mjs';

const tables = { rules, defaults, notation };
const T = { notation, rules, measurer, grid: 10 };
const forms = readJson('src/frontend/studio/uml-element-forms.json');
const errorsOf = (doc) => validateDocument(doc, { schema, rules }).issues.filter((i) => i.severity === 'error').map((i) => i.message);
const TYPES = ['flowchart', 'block', 'mindmap', 'timeline', 'kanban', 'network'];

function start(type) {
    const doc = createEmptyDocument({ name: 'T' });
    const { id } = addDiagram(doc, type, { rules, defaults });
    const add = (kind, props = {}, at = {}) => addElement(doc, id, kind, { ...tables, x: at.x ?? 0, y: at.y ?? 0, props }).id;
    const join = (kind, from, to, props = null) => addRelation(doc, id, kind, from, to, { rules, defaults, props }).id;
    const diagram = doc.diagrams.find((d) => d.id === id);
    const view = (ref) => diagram.nodes.find((v) => v.ref === ref);
    const lay = () => layoutDiagram(doc, id, { notation, rules, measurer });
    const rect = (ref) => lay().nodes.find((n) => n.id === ref).rect;
    return { doc, id, add, join, diagram, view, lay, rect };
}

test('six diagram types of no family, each in a category, their kinds unmarked; the tables agree', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.deepEqual(TYPES.map((type) => familyOfDiagram(rules, type)), [null, null, null, null, null, null]);
    const where = (type) => diagramCatalog(rules).filter((group) => group.types.some((entry) => entry.type === type)).map((group) => group.id);
    assert.deepEqual(TYPES.map(where), [['process'], ['general'], ['ideas'], ['planning'], ['planning'], ['architecture']]);
    for (const kind of ['flowStep', 'flowLane', 'boundary', 'block', 'netDevice', 'kanbanColumn', 'kanbanCard', 'period', 'periodEvent', 'flow', 'netLink']) {
        assert.equal(familyOfKind(rules, kind, 'flowchart'), null, kind);
    }
    assert.equal(notation.legends.general.spec.startsWith('Flowcharts'), true);
    // a kind that comes in several shapes is offered once per shape, and the form lets the shape be changed afterwards
    const palette = paletteFor('flowchart', { rules });
    assert.deepEqual(palette.elements.filter((e) => e.kind === 'flowStep').map((e) => e.props.stepType), rules.variants.flowStep.values);
    assert.deepEqual(palette.relations.map((r) => r.kind), ['flow', 'anchor', 'connector']);
    assert.deepEqual([paletteFor('block', { rules }).elements.filter((e) => e.kind === 'block').length, paletteFor('network', { rules }).elements.filter((e) => e.kind === 'netDevice').length], [12, 11]);
    assert.ok(fieldNamesFor(forms, { type: 'element', kind: 'flowStep', diagramType: 'flowchart' }).includes('stepType'));
    assert.deepEqual(fieldNamesFor(forms, { type: 'relation', kind: 'flow', diagramType: 'flowchart' }).slice(0, 4), ['name', 'lineStyle', 'sourceHead', 'targetHead']);
    // a mind map is made of the items and the tree relation of the hierarchy chart, drawn its own way
    assert.deepEqual([rules.diagrams.mindmap.elements[0], rules.diagrams.mindmap.relations[0], notation.diagrams.mindmap.relations.parentOf.levelSides], ['treeNode', 'parentOf', 'both']);
});

test('a drawn shape: its drawing is in the legend, one for every value; the node is as large as its text needs', () => {
    const { doc, add, lay } = start('flowchart');
    const ids = Object.fromEntries(rules.variants.flowStep.values.map((stepType) => [stepType, add('flowStep', { name: stepType, stepType })]));
    const long = add('flowStep', { name: 'A step whose name is rather long and has to be broken into lines', stepType: 'decision' });
    const nodes = new Map(lay().nodes.map((n) => [n.id, n]));
    for (const [stepType, id] of Object.entries(ids)) {
        const n = nodes.get(id);
        assert.equal(n.content.definition, notation.elements.flowStep.drawings[stepType], stepType);
        assert.ok(n.content.lines.length === 1 && n.rect.w >= n.content.definition.w, `${stepType}: the name inside, room for it`);
    }
    assert.deepEqual(['decision', 'connector', 'data', 'process'].map((s) => nodes.get(ids[s]).shape), ['diamond', 'ellipse', 'polygon', 'rect'], 'how a line meets each');
    assert.equal(nodes.get(ids.connector).rect.w, nodes.get(ids.connector).rect.h, 'a connector is a circle');
    const big = nodes.get(long);
    assert.ok(big.content.lines.length > 1 && big.rect.h > nodes.get(ids.decision).rect.h && big.rect.w > nodes.get(ids.decision).rect.w, 'a diamond grows with its text, in both directions');
    // the steps of a drawing: points as pairs, a radius of half the shorter side, @fill = the fill of the node
    const ops = shapeOps({ w: 100, h: 40, ops: [{ op: 'roundRect', x: 0, y: 0, w: 100, h: 40, radius: 'half', fill: '@fill' }, { op: 'polygon', points: [[0, 0], [100, 40], { x: 0, y: 40 }] }] },
        { x: 10, y: 20, w: 200, h: 60 }, { stroke: 's', fill: 'f', text: 't', lineWidth: 1, fontSize: 12 });
    assert.deepEqual([ops[0].radius, ops[0].fill, ops[1].points], [30, 'f', [{ x: 10, y: 20 }, { x: 210, y: 80 }, { x: 10, y: 80 }]]);
    // a device of a network has its name under its picture, the cloud inside it
    const net = start('network');
    const router = net.add('netDevice', { name: 'Edge router', deviceType: 'router' });
    const cloud = net.add('netDevice', { name: 'Internet', deviceType: 'cloud' });
    const laid = new Map(net.lay().nodes.map((n) => [n.id, n]));
    assert.deepEqual([laid.get(router).content.labelPosition, !!laid.get(router).labelBounds, laid.get(cloud).content.labelPosition, laid.get(cloud).content.lines.length], ['below', true, 'center', 1]);
    assert.deepEqual([laid.get(router).rect.w, laid.get(router).rect.h], [56, 40], 'a picture keeps its size');
    // the tables are checked: a value without a drawing, an outline that is not there
    const broken = cloneJson(notation);
    delete broken.elements.flowStep.drawings.document;
    broken.elements.block.drawings.box.outline = 'polygon';
    assert.deepEqual(validateTables({ schema, rules, notation: broken, defaults }).map((m) => m.replace(/^notation: /, '')),
        ['element "flowStep" has no drawing for stepType "document"', 'element "block" drawing "box" says its outline is a polygon but draws none']);
    assert.deepEqual(errorsOf(doc), []);
});

test('plain lines: a connector joins the kinds of no family; a flow and a link choose their line as a connector does', () => {
    const { doc, id, add, join } = start('block');
    const [a, b] = [add('block', { name: 'A', blockType: 'box' }), add('block', { name: 'B', blockType: 'cloud' })];
    const line = join('connector', a, b, { targetHead: 'open', lineStyle: 'dashed' });
    assert.deepEqual(errorsOf(doc), []);
    assert.ok(doc.model.relations.find((r) => r.id === line));
    // … but two UML elements are still joined by UML relations only
    const uml = sample('class-diagram');
    assert.equal(canConnect(uml, 'd_domain', 'connector', 'c_order', 'c_item', { rules }).reason, 'either-kind');
    // a flow runs between steps (or the boxes around them), may lead back to its own step, and has an arrowhead unless told otherwise
    const chart = start('flowchart');
    const [s1, s2] = [chart.add('flowStep', { name: 'One', stepType: 'process' }), chart.add('flowStep', { name: 'Two', stepType: 'decision' })];
    const lane = chart.add('flowLane', { name: 'Lane' });
    const box = chart.add('boundary', { name: 'Box' });
    const f = chart.join('flow', s1, s2, { name: 'next' });
    assert.deepEqual([canConnect(chart.doc, chart.id, 'flow', s1, lane, { rules }).reason, canConnect(chart.doc, chart.id, 'flow', s1, box, { rules }).ok, canConnect(chart.doc, chart.id, 'flow', s2, s2, { rules }).ok],
        ['target-kind', true, true]);
    const relation = chart.doc.model.relations.find((r) => r.id === f);
    assert.deepEqual([relation.targetHead, chart.diagram.edges.find((v) => v.ref === f).routing], ['filledTriangle', 'orthogonal']);
    const edge = () => chart.lay().edges.find((e) => e.id === f);
    assert.deepEqual([edge().targetHead, edge().dash, edge().labels.some((l) => l.text === 'next')], ['filledTriangle', [], true]);
    updateItem(chart.doc, f, { lineStyle: 'dotted', targetHead: null, sourceHead: 'filledCircle' });
    assert.deepEqual([edge().targetHead, edge().sourceHead, edge().dash, errorsOf(chart.doc)], ['none', 'filledCircle', notation.lineStyles.dotted, []]);
    // a relation of a family may not: it is drawn the way its notation says
    const bad = sample('class-diagram');
    bad.model.relations[0].lineStyle = 'dashed';
    assert.ok(errorsOf(bad).some((m) => m.includes('cannot set its own line style')));
    assert.equal(id, doc.diagrams[1].id);
});

test('a flowchart with lanes: a step stands in the row of how far along the flow it is and in the column of its lane', () => {
    const { doc, id, add, join, diagram, rect, view } = start('flowchart');
    const lanes = ['Clerk', 'System', 'Courier'].map((name, i) => add('flowLane', { name }, { x: i * 300 }));
    const steps = {};
    const step = (key, lane, stepType = 'process') => { steps[key] = add('flowStep', { name: key, stepType }); assignContainer(doc, steps[key], lanes[lane]); };
    step('start', 0, 'terminator'); step('enter', 0); step('check', 1, 'decision'); step('fix', 0); step('pack', 1); step('ship', 2); step('end', 2, 'terminator');
    const note = add('note', { text: 'outside the lanes' });
    join('flow', steps.start, steps.enter); join('flow', steps.enter, steps.check); join('flow', steps.check, steps.fix, { name: 'no' });
    join('flow', steps.fix, steps.enter);                       // a loop: it does not count for the rows
    join('flow', steps.check, steps.pack, { name: 'yes' }); join('flow', steps.pack, steps.ship); join('flow', steps.ship, steps.end);
    assert.equal(autoLayout(doc, id, T), true);
    const r = Object.fromEntries(Object.entries(steps).map(([key, ref]) => [key, rect(ref)]));
    const middle = (box) => box.y + box.h / 2;
    const rows = ['start', 'enter', 'check', 'fix', 'ship', 'end'].map((key) => middle(r[key]));
    assert.ok(rows.every((y, i) => i === 0 || y > rows[i - 1] - 1) && middle(r.start) < middle(r.enter) && middle(r.enter) < middle(r.check), 'the flow runs down');
    assert.ok(Math.abs(middle(r.fix) - middle(r.pack)) < 1, 'what follows the same step stands in the same row');
    const laneRect = lanes.map((ref) => rect(ref));
    for (const [key, lane] of [['start', 0], ['enter', 0], ['fix', 0], ['check', 1], ['pack', 1], ['ship', 2], ['end', 2]]) {
        assert.ok(r[key].x >= laneRect[lane].x && r[key].x + r[key].w <= laneRect[lane].x + laneRect[lane].w, `${key} in its lane`);
        assert.ok(Math.abs(r[key].x + r[key].w / 2 - (laneRect[lane].x + laneRect[lane].w / 2)) <= 5, `${key} in the middle of its lane`);
    }
    assert.ok(laneRect[0].x + laneRect[0].w === laneRect[1].x && laneRect[1].x + laneRect[1].w === laneRect[2].x, 'the lanes lie against each other');
    assert.ok(laneRect.every((box) => box.y === laneRect[0].y && box.h === laneRect[0].h && box.y + box.h > r.end.y + r.end.h), 'and are as long as the whole flow');
    assert.ok(rect(note).x >= laneRect[2].x + laneRect[2].w, 'what is in no lane stands beside them');
    assert.ok(diagram.nodes.every((v) => v.x % 10 === 0 && v.y % 10 === 0), 'on the grid');
    assert.equal(autoLayout(doc, id, T), false, 'arranging again changes nothing');
    assert.deepEqual(errorsOf(doc), []);
    // lanes that lie flat are rows, and the flow runs from left to right
    for (const lane of lanes) updateItem(doc, lane, { orientation: 'horizontal' });
    lanes.forEach((lane, i) => { view(lane).y = i * 300; });
    autoLayout(doc, id, T);
    const flat = Object.fromEntries(Object.entries(steps).map(([key, ref]) => [key, rect(ref)]));
    const rowOf = lanes.map((ref) => rect(ref));
    assert.ok(flat.start.x < flat.enter.x && flat.enter.x < flat.check.x && flat.check.x < flat.pack.x && flat.pack.x < flat.ship.x, 'left to right');
    assert.ok(rowOf[0].y + rowOf[0].h === rowOf[1].y && flat.check.y >= rowOf[1].y && flat.check.y + flat.check.h <= rowOf[1].y + rowOf[1].h, 'a lane is a row');
    // without lanes a flowchart is arranged in layers, like any other diagram
    const plain = start('flowchart');
    const [p, q] = [plain.add('flowStep', { name: 'P', stepType: 'process' }), plain.add('flowStep', { name: 'Q', stepType: 'process' })];
    plain.join('flow', p, q);
    autoLayout(plain.doc, plain.id, T);
    assert.ok(plain.rect(p).y < plain.rect(q).y);
});

test('a box around some steps of a lane has its rows to itself: what shares one with it stands beside it, not in it', () => {
    for (const orientation of ['vertical', 'horizontal']) {
        const { doc, id, add, join, diagram, lay } = start('flowchart');
        const lanes = ['Desk', 'Shop'].map((name, i) => add('flowLane', { name, orientation }, { x: i * 300, y: i * 300 }));
        const inside = (holder, kind, props) => { const made = add(kind, props); assignContainer(doc, made, holder); return made; };
        const step = (name, holder) => inside(holder, 'flowStep', { name, stepType: 'process' });
        const packing = inside(lanes[0], 'boundary', { name: 'Packing' });
        const sealing = inside(packing, 'boundary', { name: 'Sealing' });
        const telling = inside(lanes[0], 'boundary', { name: 'Telling' });
        const [order, ask, wrap, tape, stamp, sorry, wait, done, pay] = [['Order', lanes[1]], ['In stock?', lanes[0]], ['Wrap', packing], ['Tape', sealing], ['Stamp', sealing], ['Say sorry', telling], ['Wait', lanes[0]], ['Done', lanes[0]], ['Pay', lanes[1]]].map(([name, holder]) => step(name, holder));
        for (const [from, to] of [[order, ask], [ask, wrap], [ask, sorry], [ask, wait], [wrap, tape], [wrap, stamp], [tape, done], [stamp, done], [sorry, done], [wait, done], [done, pay]]) join('flow', from, to);
        autoLayout(doc, id, T);
        const rects = new Map(lay().nodes.map((node) => [node.id, node.rect]));
        assert.equal(rects.size, 14);
        for (const a of rects.keys()) for (const b of rects.keys()) {
            if (a === b) continue;
            const [p, q] = [rects.get(a), rects.get(b)];
            const names = `${orientation}: ${[a, b].map((ref) => doc.model.elements.find((e) => e.id === ref).name).join(', ')}`;
            if (descendantsOf(doc, [a]).has(b)) assert.ok(q.x > p.x - 1 && q.y > p.y - 1 && q.x + q.w < p.x + p.w + 1 && q.y + q.h < p.y + p.h + 1, `${names}: inside`);
            else if (!descendantsOf(doc, [b]).has(a)) assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y, `${names}: apart`);
        }
        const middle = (ref) => (orientation === 'vertical' ? rects.get(ref).y + rects.get(ref).h / 2 : rects.get(ref).x + rects.get(ref).w / 2);
        assert.ok(Math.abs(middle(wrap) - middle(sorry)) < 1 && Math.abs(middle(wrap) - middle(wait)) < 1 && Math.abs(middle(tape) - middle(stamp)) < 1, 'what is as far along the flow is in one row, in a box or not');
        assert.ok(diagram.nodes.every((v) => v.x % 10 === 0 && v.y % 10 === 0));
        assert.equal(autoLayout(doc, id, T), false, 'arranging again changes nothing');
        assert.deepEqual(errorsOf(doc), []);
    }
});

test('boxes that follow each other in a lane stand clear of each other, and in the lane', () => {
    for (const orientation of ['vertical', 'horizontal']) {
        const { doc, id, add, join, lay } = start('flowchart');
        const lane = add('flowLane', { name: 'Desk', orientation });
        const inside = (holder, kind, props) => { const made = add(kind, props); assignContainer(doc, made, holder); return made; };
        const box = (name, holder) => inside(holder, 'boundary', { name });
        const [first, second] = [box('First', lane), box('Second', lane)];
        const [one, two, three] = [box('Inner', first), first, box('Inner', second)].map((holder, i) => inside(holder, 'flowStep', { name: `Step ${i}`, stepType: 'process' }));
        join('flow', one, two);
        join('flow', two, three);
        autoLayout(doc, id, T);
        const [p, q, l] = [first, second, lane].map((ref) => lay().nodes.find((node) => node.id === ref).rect);
        assert.ok(orientation === 'vertical' ? p.y + p.h <= q.y : p.x + p.w <= q.x, `${orientation}: apart`);
        for (const r of [p, q]) assert.ok(r.x >= l.x && r.y >= l.y && r.x + r.w <= l.x + l.w && r.y + r.h <= l.y + l.h, `${orientation}: in the lane`);
    }
});

test('a box in a lane is as wide as its name, and what stands beside it makes room for that', () => {
    for (const orientation of ['vertical', 'horizontal']) for (const name of ['Wrap', 'Packing and labelling of goods for abroad']) {
        const { doc, id, add, join, view, lay } = start('flowchart');
        const lanes = ['Warehouse', 'Office'].map((lane, i) => add('flowLane', { name: lane, orientation }, { x: i * 300, y: i * 300 }));
        const inside = (holder, kind, props) => { const made = add(kind, props); assignContainer(doc, made, holder); return made; };
        const box = inside(lanes[0], 'boundary', { name });
        const [take, wrap, ask, file, send] = [lanes[0], box, lanes[0], lanes[0], lanes[1]].map((holder, i) => inside(holder, 'flowStep', { name: `Step ${i}`, stepType: 'process' }));
        for (const step of [wrap, ask, file]) { join('flow', take, step); join('flow', step, send); }
        autoLayout(doc, id, T);
        const rects = new Map(lay().nodes.map((node) => [node.id, node.rect]));
        const [b, l] = [box, lanes[0]].map((ref) => rects.get(ref));
        for (const step of [take, ask, file, send]) { const r = rects.get(step); assert.ok(r.x >= b.x + b.w || r.x + r.w <= b.x || r.y >= b.y + b.h || r.y + r.h <= b.y, `${orientation}, ${name}: beside the box`); }
        assert.ok(b.x >= l.x && b.x + b.w <= l.x + l.w && b.y >= l.y && b.y + b.h <= l.y + l.h, `${orientation}, ${name}: in its lane`);
        assert.equal(view(box).w, b.w, 'it is kept as wide as it is drawn');
        assert.equal(autoLayout(doc, id, T), false, 'arranging again changes nothing');
    }
});

test('a step in a box with a long name stays in line with the steps before and after it', () => {
    for (const name of ['Wrap', 'Packing and labelling', 'Packing and labelling of goods for abroad']) {
        const { doc, id, add, join, lay } = start('flowchart');
        const lane = add('flowLane', { name: 'Warehouse', orientation: 'vertical' });
        const inside = (holder, kind, props) => { const made = add(kind, props); assignContainer(doc, made, holder); return made; };
        const step = (holder, text) => inside(holder, 'flowStep', { name: text, stepType: 'process' });
        const steps = [step(lane, 'Take order'), step(inside(lane, 'boundary', { name }), 'Wrap'), step(lane, 'Send')];
        join('flow', steps[0], steps[1]);
        join('flow', steps[1], steps[2]);
        autoLayout(doc, id, T);
        assert.deepEqual(lay().edges.map((edge) => edge.points.length), [2, 2], `${name}: both lines are straight`);
    }
});

test('an empty box in a box in a lane takes the room of its name, too', () => {
    for (const orientation of ['vertical', 'horizontal']) {
        const { doc, id, add, lay } = start('flowchart');
        const lane = add('flowLane', { name: 'Shop', orientation });
        const inside = (holder, kind, props) => { const made = add(kind, props); assignContainer(doc, made, holder); return made; };
        const outer = inside(lane, 'boundary', { name: 'Outer' });
        const empty = inside(outer, 'boundary', { name: 'What the customer gets to see of it and when' });
        inside(outer, 'flowStep', { name: 'Step', stepType: 'process' });
        autoLayout(doc, id, T);
        const [o, e] = [outer, empty].map((ref) => lay().nodes.find((node) => node.id === ref).rect);
        assert.ok(e.x >= o.x && e.y >= o.y && e.x + e.w <= o.x + o.w && e.y + e.h <= o.y + o.h, `${orientation}: in the box that holds it`);
    }
});

/** Puts items on a layer of their own that is not shown. */
function hide(doc, id, refs) {
    const { id: layer } = addLayer(doc, id, { defaults });
    setLayer(doc, id, refs, layer);
    updateLayer(doc, id, layer, { visible: false });
}

test('auto layout of a board or a timeline: an item on a hidden layer takes no room and stays as it is', () => {
    for (const [type, holder, kind] of [['kanban', 'kanbanColumn', 'kanbanCard'], ['timeline', 'period', 'periodEvent']]) for (const gone of [0, 1, 2]) {
        const { doc, id, add, view, rect } = start(type);
        const column = add(holder, { name: 'Todo' });
        const items = ['Plan', 'Write', 'Send'].map((name, i) => { const made = add(kind, { name }, { x: 300, y: 300 - i * 100 }); assignContainer(doc, made, column); return made; });
        hide(doc, id, [items[gone]]);
        const before = cloneJson(view(items[gone]));
        autoLayout(doc, id, T);
        const seen = items.filter((ref) => ref !== items[gone]).reverse();                      // (they stood from below to above)
        const { members } = doc.model.elements.find((e) => e.id === column);
        assert.deepEqual([view(items[gone]), members[gone], members.filter((ref) => ref !== items[gone])], [before, items[gone], seen], type);
        const [box, first, second] = [column, ...seen].map(rect);
        assert.ok(first.y >= box.y && second.y >= first.y + first.h && second.y + second.h <= box.y + box.h, 'one below the other in their column');
        assert.ok([first, second].every((r) => r.x >= box.x && r.x + r.w <= box.x + box.w));
        assert.equal(autoLayout(doc, id, T), false, 'arranged once, nothing moves any more');
    }
});

test('auto layout of lanes: a box is laid round what is seen in it, wherever a hidden step has stayed', () => {
    for (const hidden of [['Knead'], ['Heat'], ['Knead', 'Heat']]) {
        const { doc, id, add, view, rect } = start('flowchart');
        const inside = (into, kind, props) => { const made = add(kind, props); assignContainer(doc, made, into); return made; };
        const lane = add('flowLane', { name: 'Kitchen', orientation: 'vertical' });
        const before = inside(lane, 'flowStep', { name: 'Buy flour' });
        const box = inside(lane, 'boundary', { name: 'Prepare the dough and let it rest for one night' });
        const steps = Object.fromEntries(['Knead', 'Heat'].map((name) => [name, inside(box, 'flowStep', { name })]));
        autoLayout(doc, id, T);
        const away = hidden.map((name) => steps[name]);
        for (const ref of away) view(ref).x += 600;
        hide(doc, id, away);
        autoLayout(doc, id, T);
        const [l, b, s] = [lane, box, before].map(rect);
        assert.ok(b.x >= l.x && b.x + b.w <= l.x + l.w && b.y + b.h <= l.y + l.h, 'the box is in its lane');
        assert.ok(b.x >= s.x + s.w || b.x + b.w <= s.x || b.y >= s.y + s.h || b.y + b.h <= s.y, 'and beside the other step');
    }
});

test('a line that would run through a node goes round it; a line meets a slanting side where the side is', () => {
    const { doc, id, add, join, diagram, view, lay } = start('flowchart');
    const [a, b, c] = ['A', 'B', 'C'].map((name) => add('flowStep', { name, stepType: 'data' }));
    Object.assign(view(a), { x: 100, y: 100 }); Object.assign(view(b), { x: 100, y: 240 }); Object.assign(view(c), { x: 100, y: 380 });
    const over = join('flow', a, c);
    const near = join('flow', a, b);
    assert.equal(rerouteBlocked(doc, id, { notation, rules, measurer }), 1, 'the line from A to C would pass through B');
    assert.deepEqual([diagram.edges.find((v) => v.ref === over).routing, diagram.edges.find((v) => v.ref === near).routing], ['auto', 'orthogonal']);
    const layout = lay();
    const hit = layout.nodes.find((n) => n.id === b).rect;
    const path = layout.edges.find((e) => e.id === over).points;
    const inside = (p) => p.x > hit.x + 2 && p.x < hit.x + hit.w - 2 && p.y > hit.y + 2 && p.y < hit.y + hit.h - 2;
    assert.ok(path.length > 2 && path.every((p) => !inside(p)), 'it goes round');
    // a parallelogram leans: a line that enters it from the side ends on the leaning side, not on its box
    Object.assign(view(b), { x: 400, y: 100 });
    const side = layout.nodes.find((n) => n.id === a).rect;
    const end = lay().edges.find((e) => e.id === near).points[0];
    assert.ok(end.x < side.x + side.w - 1 && end.x > side.x + side.w * 0.8 && Math.abs(end.y - (side.y + side.h / 2)) < 1, 'on the outline');
    // two steps that stand almost in line are joined by a straight line
    const [s, t] = [add('flowStep', { name: 'S', stepType: 'process' }), add('flowStep', { name: 'A much longer name', stepType: 'process' })];
    Object.assign(view(s), { x: 700, y: 100 });
    Object.assign(view(t), { x: 700 - 3 - (lay().nodes.find((n) => n.id === t).rect.w - lay().nodes.find((n) => n.id === s).rect.w) / 2, y: 300 });
    const straight = join('flow', s, t);
    assert.equal(lay().edges.find((e) => e.id === straight).points.length, 2, 'no jog of three pixels');
});

test('a mind map grows to both sides of its root, on curved branches; Tab adds a topic', () => {
    const size = new Map(['r', 'a', 'b', 'c', 'd', 'a1', 'd1'].map((key) => [key, { w: 80, h: 30 }]));
    const edges = [['r', 'a'], ['r', 'b'], ['r', 'c'], ['r', 'd'], ['a', 'a1'], ['d', 'd1']];
    const { pos, roots } = layoutBalanced([...size.keys()], edges, size, { gap: { level: 40, sibling: 10, tree: 50 } });
    assert.deepEqual(roots, ['r']);
    assert.ok(pos.get('a').x > pos.get('r').x && pos.get('b').x > pos.get('r').x, 'the first half of the branches to the right');
    assert.ok(pos.get('c').x < pos.get('r').x && pos.get('d').x < pos.get('r').x, 'the rest to the left');
    assert.ok(pos.get('a1').x > pos.get('a').x && pos.get('d1').x < pos.get('d').x, 'and their own branches further out');
    assert.equal(pos.get('c').x + 80, pos.get('d').x + 80, 'the left side is the mirror image: its items end on one line');
    assert.equal(Math.min(...[...pos.values()].map((p) => p.x)), 0);
    // in a diagram
    const { doc, id, add, join, diagram, lay } = start('mindmap');
    const root = add('treeNode', { name: 'Idea' });
    const kids = ['One', 'Two', 'Three', 'Four'].map((name) => add('treeNode', { name }));
    const lines = kids.map((kid) => join('parentOf', root, kid));
    assert.ok(diagram.edges.every((v) => v.routing === 'curved'), 'the routing a kind starts with may depend on the diagram type');
    autoLayout(doc, id, T);
    const layout = lay();
    const rect = (ref) => layout.nodes.find((n) => n.id === ref).rect;
    assert.ok(rect(kids[0]).x > rect(root).x + rect(root).w && rect(kids[3]).x + rect(kids[3]).w < rect(root).x);
    const toLeft = layout.edges.find((e) => e.id === lines[3]).points;
    assert.ok(Math.abs(toLeft[0].x - rect(root).x) < 1 && Math.abs(toLeft[toLeft.length - 1].x - (rect(kids[3]).x + rect(kids[3]).w)) < 1, 'a branch to the left leaves on the left and arrives on the right');
    assert.equal(layout.nodes.find((n) => n.id === root).content.kind, 'card');
    const made = addBranch(doc, id, kids[0], { ...tables, grid: 10 });
    assert.equal(doc.model.relations.find((r) => r.target === made.id).source, kids[0]);
    assert.deepEqual(errorsOf(doc), []);
});

test('a board: columns side by side, cards stacked in the order they lie in, as wide as their column', () => {
    const { doc, id, add, diagram, view, rect } = start('kanban');
    const columns = ['To do', 'Doing', 'Done'].map((name, i) => add('kanbanColumn', { name }, { x: 600 - i * 250 }));        // placed right to left
    const card = (name, column, y, props = {}) => { const ref = add('kanbanCard', { name, ...props }, { y }); assignContainer(doc, ref, columns[column]); return ref; };
    const [c1, c2, c3] = [card('first', 0, 300), card('second with a name that is long enough to need a second line', 0, 100, { assignee: 'Ada', ticket: 'T-1' }), card('third', 1, 50)];
    const loose = add('note', { text: 'a note' });
    assert.equal(autoLayout(doc, id, T), true);
    const order = [...columns].sort((a, b) => view(a).x - view(b).x);
    assert.deepEqual(order, [columns[2], columns[1], columns[0]], 'columns keep the order they stand in from left to right');
    assert.deepEqual(doc.model.elements.find((e) => e.id === columns[0]).members, [c2, c1], 'the order the cards lie in is written back to the column');
    const [top, bottom, column] = [rect(c2), rect(c1), rect(columns[0])];
    assert.ok(top.y < bottom.y && bottom.y - (top.y + top.h) === rules.autoLayout.stack.gap.item, 'stacked, the same gap between them');
    assert.ok(top.w === bottom.w && top.w === rules.autoLayout.stack.gap.width && top.x === bottom.x, 'as wide as the column allows');
    assert.ok(top.h > bottom.h, 'a long text takes more lines, not more width');
    assert.ok(top.x > column.x && top.x + top.w < column.x + column.w && bottom.y + bottom.h < column.y + column.h, 'inside their column');
    assert.ok(columns.every((ref) => rect(ref).h === column.h && rect(ref).y === column.y), 'every column as tall as the fullest');
    assert.ok(rect(loose).y >= column.y + column.h, 'what is in no column lies under the board');
    assert.ok(diagram.nodes.every((v) => v.x % 10 === 0 && v.y % 10 === 0), 'on the grid');
    assert.equal(autoLayout(doc, id, T), false, 'tidy already');
    // a card dragged above another one takes its place; one dropped in another column joins it
    view(c1).y = view(c2).y - 5;
    assignContainer(doc, c3, columns[0]);
    view(c3).y = 5000;
    autoLayout(doc, id, T);
    assert.deepEqual(doc.model.elements.find((e) => e.id === columns[0]).members, [c1, c2, c3]);
    assert.ok(rect(c1).y < rect(c2).y && rect(c2).y < rect(c3).y && rect(c3).x === rect(c1).x);
    assert.deepEqual(errorsOf(doc), []);
    // a timeline is arranged the same way: periods with their events
    const time = sample('timeline');
    const periods = time.diagrams[0].nodes.filter((v) => time.model.elements.find((e) => e.id === v.ref).kind === 'period');
    assert.ok(periods.every((v, i) => i === 0 || v.x > periods[i - 1].x) && periods.every((v) => v.y === periods[0].y && v.h === periods[0].h));
});

test('the six samples: valid, nothing overlapping, golden plans', () => {
    const diagramOf = { flowchart: 'd_return', 'block-diagram': 'd_kiosk', mindmap: 'd_reading', timeline: 'd_history', kanban: 'd_board', network: 'd_branch' };
    for (const [name, diagramId] of Object.entries(diagramOf)) {
        const doc = sample(name);
        assert.deepEqual(errorsOf(doc), [], name);
        const layout = layoutDiagram(doc, diagramId, { notation, rules, measurer });
        const holder = new Map();
        for (const element of doc.model.elements) for (const member of element.members || []) holder.set(member, element.id);
        const nodes = layout.nodes;
        nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => {
            if (holder.get(a.id) !== holder.get(b.id)) return;
            const overlap = a.rect.x < b.rect.x + b.rect.w && b.rect.x < a.rect.x + a.rect.w && a.rect.y < b.rect.y + b.rect.h && b.rect.y < a.rect.y + a.rect.h;
            assert.ok(!overlap, `${name}: ${a.id} overlaps ${b.id}`);
        }));
        const { created, expected } = golden(`${name}.plan.json`, buildRenderPlan(layout, { notation }));
        if (!created) assert.deepEqual(buildRenderPlan(layout, { notation }), expected, `${name}: golden plan`);
    }
});
