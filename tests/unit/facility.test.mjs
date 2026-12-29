// facility.test.mjs — floor plans (what lies over what, openings that cut their wall), electrical circuits (wires that meet the
// terminals of the parts, turned and stretched ones too) and racks (units counted from the bottom, devices in each other's way).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument, cloneJson } from '../../src/frontend/uml/model/document.js';
import {
    addDiagram, addElement, addRelation, canConnect, paletteFor, placeItem, reconnectRelation, reorderItems, reverseRelation, updateItem, EditError,
} from '../../src/frontend/uml/model/edit.js';
import { pinsOf } from '../../src/frontend/uml/model/logic.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { autoLayout, canAutoLayout } from '../../src/frontend/uml/layout/auto-layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { DiagramEditor } from '../../src/frontend/uml/components/UmlDiagram/editor.js';
import { fieldNamesFor, readValues, buildPatches } from '../../src/frontend/studio/form-codec.js';
import { rules, defaults, notation, measurer, schema, sample, readJson } from './helpers.mjs';

const T = { rules, defaults, notation };
const lay = (doc, id) => layoutDiagram(doc, id, { notation, rules, measurer });
const errorsOf = (doc) => validateDocument(doc, { schema, rules }).issues.filter((i) => i.severity === 'error').map((i) => i.message);

/** A document with one diagram of a type, and the short ways to fill it. */
function begin(type) {
    const doc = createEmptyDocument({ name: 'T' });
    const { id } = addDiagram(doc, type, { rules, defaults });
    const diagram = doc.diagrams.find((d) => d.id === id);
    const element = (ref) => doc.model.elements.find((e) => e.id === ref);
    const view = (ref) => diagram.nodes.find((v) => v.ref === ref);
    const add = (kind, props = {}, x = 0, y = 0) => {
        const ref = addElement(doc, id, kind, { ...T, x, y, props }).id;
        Object.assign(view(ref), { x, y });
        return ref;
    };
    const part = (partType, x = 0, y = 0, props = {}) => add('circuitPart', { partType, ...props }, x, y);
    const wire = (source, sourcePin, target, targetPin) => addRelation(doc, id, 'circuitWire', source, target, { ...T, props: { sourcePin, targetPin } }).id;
    const relation = (ref) => doc.model.relations.find((r) => r.id === ref);
    return { doc, id, diagram, element, view, add, part, wire, relation, node: (ref) => lay(doc, id).nodes.find((n) => n.id === ref) };
}

/** How far two right-angled paths run on top of each other. */
function shared(a, b) {
    let length = 0;
    for (let i = 1; i < a.length; i += 1) for (let j = 1; j < b.length; j += 1) for (const [u, v] of [['x', 'y'], ['y', 'x']]) {
        if (a[i][u] !== a[i - 1][u] || b[j][u] !== b[j - 1][u] || Math.abs(a[i][u] - b[j][u]) > 1) continue;
        length += Math.max(0, Math.min(Math.max(a[i][v], a[i - 1][v]), Math.max(b[j][v], b[j - 1][v])) - Math.max(Math.min(a[i][v], a[i - 1][v]), Math.min(b[j][v], b[j - 1][v])));
    }
    return length;
}
/** Whether a path runs through the inside of a rectangle. */
const crosses = (points, r) => points.some((p, i) => i && Math.min(p.x, points[i - 1].x) < r.x + r.w - 1 && Math.max(p.x, points[i - 1].x) > r.x + 1
    && Math.min(p.y, points[i - 1].y) < r.y + r.h - 1 && Math.max(p.y, points[i - 1].y) > r.y + 1);
const rightAngled = (points) => points.every((p, i) => !i || Math.abs(p.x - points[i - 1].x) < 0.01 || Math.abs(p.y - points[i - 1].y) < 0.01);

test('the three types and their tables: a tool for every door, piece of furniture and part; no family is claimed', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.deepEqual([rules.categories.space.includes('floorPlan'), rules.categories.space.includes('rack'), rules.categories.circuit.includes('electrical')], [true, true, true]);
    assert.ok(['room', 'opening', 'circuitPart', 'circuitWire', 'rack'].every((kind) => [...rules.families.generic.elements, ...rules.families.generic.relations].includes(kind)));
    const tools = (type) => paletteFor(type, { rules }).elements.map((e) => e.tool);
    assert.deepEqual(tools('floorPlan').slice(0, 8), ['room', 'wall', 'opening#door', 'opening#doubleDoor', 'opening#slidingDoor', 'opening#window', 'opening#passage', 'furniture#desk']);
    assert.equal(tools('electrical').filter((tool) => tool.startsWith('circuitPart#')).length, schema.$defs.element.properties.partType.enum.length);
    // a plan is drawn by hand and a rack arranges itself: there is nothing for the auto layout to do
    assert.deepEqual(['floorPlan', 'rack', 'electrical'].map((type) => canAutoLayout({ type }, rules)), [false, false, true]);
    // a terminal without a place in the drawing, or a place without a name, is found in the tables
    const broken = cloneJson(rules);
    broken.terminals.circuitPart.values.npn = ['b', 'c'];
    assert.ok(validateTables({ schema, rules: broken, notation, defaults }).some((e) => e.includes('terminals.circuitPart') && e.includes('"npn"')));
    // the form says how far something is turned: no entry when it is not
    const forms = readJson('src/frontend/studio/uml-element-forms.json');
    const names = fieldNamesFor(forms, { type: 'element', kind: 'opening', diagramType: 'floorPlan' });
    const sources = { item: { id: 'o', kind: 'opening', openingType: 'door' }, view: {}, diagram: { type: 'floorPlan' } };
    const values = readValues(forms, names, sources);
    assert.equal(values.rotation, 'default');
    assert.deepEqual(buildPatches(forms, names, { ...values, rotation: '90' }, sources).patches.item, { rotation: 90 });
});

test('floor plan: rooms lie under walls, these under doors and windows, furniture on top, in whatever order they came', () => {
    const { doc, id, diagram, add, view, node } = begin('floorPlan');
    const desk = add('furniture', { furnitureType: 'desk' }, 60, 60);
    const door = add('opening', { openingType: 'door' }, 80, 60);
    const wall = add('wall', {}, 40, 100);
    const [hall, office] = [add('room', { name: 'Hall', areaText: '20 m²' }, 0, 0), add('room', { name: 'Office' }, 190, 0)];
    for (const ref of [hall, office]) Object.assign(view(ref), { w: 200, h: 120 });
    const drawn = () => buildRenderPlan(lay(doc, id), { notation }).hits.map((hit) => hit.id);
    assert.deepEqual(drawn(), [hall, office, wall, door, desk]);
    reorderItems(doc, id, [hall], 'front');
    assert.deepEqual(drawn(), [office, hall, wall, door, desk], 'brought to the front: before the other rooms, still under the walls');
    // the outline of a room lies inside its box, so two rooms that overlap by the thickness of a wall share it
    const plan = buildRenderPlan(lay(doc, id), { notation });
    const walls = plan.ops.filter((op) => op.op === 'rect' && op.lineWidth === 10).sort((a, b) => a.x - b.x);
    assert.deepEqual([walls.map((op) => [op.x, op.w, op.join]), walls[0].x + walls[0].w === walls[1].x], [[[5, 190, 'miter'], [195, 190, 'miter']], true]);
    const texts = node(hall).content.lines.map((line) => line.text);
    assert.deepEqual(texts, ['Hall', '20 m²']);
    // its name makes room for a table in the middle
    const middle = node(hall).content.lines[0].y;
    updateItem(doc, hall, { namePlace: 'top' });
    assert.ok(node(hall).content.lines[0].y < middle && node(hall).content.lines[0].y > 10);
    // an opening covers the wall it stands in with the ground, whichever way it is turned: along one side of its box
    const band = (rotation) => {
        updateItem(doc, door, { rotation });
        const { rect } = node(door);
        const op = buildRenderPlan(lay(doc, id), { notation }).ops.find((o) => o.op === 'rect' && (o.stroke === 'none' || o.stroke === null) && o.fill === '--cl-bg' && Math.min(o.w, o.h) < 12);
        assert.ok(Math.min(op.w, op.h) > 10 && Math.max(op.w, op.h) === 40, 'as wide as the door, a little thicker than a wall');
        const at = { x: op.x + op.w / 2 - rect.x, y: op.y + op.h / 2 - rect.y };
        return [rect.w, rect.h, Math.round(at.x), Math.round(at.y)];
    };
    assert.deepEqual([0, 90, 180, 270].map(band), [[40, 50, 20, 45], [50, 40, 5, 20], [40, 50, 20, 5], [50, 40, 45, 20]]);
    // positions are what a plan says: auto layout leaves it alone
    const before = JSON.stringify(diagram);
    assert.equal(autoLayout(doc, id, { notation, rules, measurer }), false);
    assert.equal(JSON.stringify(diagram), before);
    assert.deepEqual(errorsOf(doc), []);
});

test('the parts of a circuit are named after what they are; a wire names a terminal at each end', () => {
    const { doc, id, element, part, add, wire, relation } = begin('electrical');
    const names = ['resistor', 'resistor', 'capacitor', 'variableResistor', 'npn', 'ground'].map((type) => element(part(type)).name);
    assert.deepEqual(names, ['R1', 'R2', 'C1', 'R3', 'Q1', undefined]);
    assert.deepEqual(pinsOf({ kind: 'circuitPart', partType: 'npn' }, rules), { inputs: ['b', 'c', 'e'], outputs: ['e', 'c', 'b'], shared: true });
    const [r, q, ground] = [part('resistor'), part('npn'), part('ground')];
    const dot = add('circuitJunction');
    // without a word about it: from the far end of the one to the near end of the other; a terminal takes any number of wires
    const plain = addRelation(doc, id, 'circuitWire', r, q, T).id;
    assert.deepEqual([relation(plain).sourcePin, relation(plain).targetPin], ['2', 'b']);
    const second = wire(r, '2', q, 'b');
    assert.deepEqual([relation(second).targetPin, errorsOf(doc)], ['b', []]);
    // from a part back to itself, but not to the same terminal
    const loop = addRelation(doc, id, 'circuitWire', r, r, T).id;
    assert.deepEqual([relation(loop).sourcePin, relation(loop).targetPin], ['2', '1']);
    assert.equal(relation(addRelation(doc, id, 'circuitWire', r, r, { ...T, props: { sourcePin: '1' } }).id).targetPin, '2');
    assert.throws(() => wire(r, '1', r, '1'), (error) => error instanceof EditError && error.code === 'self');
    assert.deepEqual([canConnect(doc, id, 'circuitWire', ground, ground, { rules }).reason, canConnect(doc, id, 'circuitWire', dot, dot, { rules }).reason], ['self', 'self'], 'one terminal: nowhere to go');
    // read from its other end it is the same wire; led to another part it keeps its terminal or takes the one it is given
    reverseRelation(doc, id, plain, { rules });
    assert.deepEqual([relation(plain).source, relation(plain).sourcePin, relation(plain).target, relation(plain).targetPin], [q, 'b', r, '2']);
    reconnectRelation(doc, id, plain, 'source', ground, { rules });
    assert.deepEqual([relation(plain).sourcePin, relation(plain).targetPin], ['1', '2']);
    reconnectRelation(doc, id, plain, 'target', q, { rules, pin: 'e' });
    assert.equal(relation(plain).targetPin, 'e');
    assert.throws(() => reconnectRelation(doc, id, second, 'source', q, { rules, pin: 'b' }), (error) => error.code === 'self');
    assert.deepEqual(errorsOf(doc), []);
    // what was written by hand is checked
    relation(loop).targetPin = '2';
    relation(second).targetPin = 'g';
    assert.ok(errorsOf(doc).some((m) => m.includes('back to the same one')) && errorsOf(doc).some((m) => m.includes('has no terminal "g"')), errorsOf(doc).join('\n'));
});

test('what the wires of a logic circuit could do they still can', () => {
    const { doc, id, add, relation } = begin('logic');
    const [inverter, and, block, input] = [add('gate', { gateType: 'not' }), add('gate', { gateType: 'and' }), add('logicBlock', { pinsIn: ['A'], pinsOut: ['A'] }), add('logicInput')];
    const wire = (from, to, props) => addRelation(doc, id, 'wire', from, to, { ...T, props }).id;
    const ring = wire(inverter, inverter);
    const own = wire(block, block, { sourcePin: 'A', targetPin: 'A' });
    assert.deepEqual([relation(ring).targetPin, relation(own).targetPin, errorsOf(doc)], ['in1', 'A', []], 'an output and an input of the same name are two pins');
    // led to a gate whose first input is taken, a wire takes the next one
    wire(input, and);
    const other = add('gate', { gateType: 'and' });
    const moved = wire(input, other);
    reconnectRelation(doc, id, moved, 'target', and, { rules });
    assert.deepEqual([relation(moved).targetPin, errorsOf(doc)], ['in2', []]);
});

test('a wire meets the ends of the leads of every part, turned and stretched too, and never crosses the part itself', () => {
    const { doc, id, diagram, add, view } = begin('electrical');
    for (const partType of schema.$defs.element.properties.partType.enum) {
        for (const rotation of [0, 90, 180, 270]) {
            for (const stretch of [1, 1.5]) {
                doc.model = { elements: [], relations: [] };
                Object.assign(diagram, { nodes: [], edges: [] });
                const ref = add('circuitPart', { partType, rotation }, 200, 200);
                const { rect } = lay(doc, id).nodes[0];
                if (stretch !== 1) Object.assign(view(ref), rotation % 180 ? { w: rect.h * stretch, h: rect.w } : { w: rect.w * stretch, h: rect.h });
                const names = pinsOf(doc.model.elements[0], rules).inputs;
                for (const name of names) addRelation(doc, id, 'circuitWire', ref, add('circuitJunction', {}, 420, 60 + names.indexOf(name) * 90), { ...T, props: { sourcePin: name } });
                const layout = lay(doc, id);
                const body = layout.nodes[0].rect;
                const what = `${partType}, ${rotation}°, × ${stretch}`;
                for (const { relation, points, sourceNode, targetNode } of layout.edges) {
                    const pin = sourceNode.pins[relation.sourcePin];
                    assert.deepEqual([points[0], points[points.length - 1]], [pin, targetNode.pins['1']], `${what}: from terminal to terminal`);
                    assert.ok([body.x, body.x + body.w].some((x) => Math.abs(x - pin.x) < 0.01) || [body.y, body.y + body.h].some((y) => Math.abs(y - pin.y) < 0.01), `${what}: ${relation.sourcePin} is on the outline`);
                    assert.ok(rightAngled(points), `${what}: right angles`);
                    assert.ok(!crosses(points, body), `${what}: the wire of ${relation.sourcePin} stays outside`);
                }
            }
        }
    }
});

test('a wire goes round what stands between its ends, and round the names of the parts it joins', () => {
    const { doc, id, add, part, wire } = begin('electrical');
    const [a, between, b] = [part('resistor', 100, 100), part('capacitor', 190, 100), part('resistor', 260, 100)];
    wire(a, '2', b, '1');
    wire(a, '1', add('circuitJunction', {}, 170, 120), '1');         // (the straight way there is through the name, "R1")
    const { nodes, edges } = lay(doc, id);
    const node = (ref) => nodes.find((n) => n.id === ref);
    assert.ok(edges[0].points.length > 2 && !crosses(edges[0].points, node(between).rect), 'level with it, but not straight through the capacitor');
    assert.ok(node(a).labelBounds.w > 5 && !crosses(edges[1].points, node(a).labelBounds) && !crosses(edges[1].points, node(a).rect));
});

test('wires run on top of each other only where they are joined, and there is a dot where they part', () => {
    // an inverting amplifier without a junction: two wires share the input, two the output
    const { doc, id, part, wire } = begin('electrical');
    const [input, r1, amp, r2, out] = [part('terminal', 60, 110), part('resistor', 120, 110), part('opAmp', 240, 100), part('resistor', 250, 40), part('terminal', 380, 120, { rotation: 180 })];
    wire(input, '1', r1, '1');
    wire(r1, '2', amp, '-');
    wire(amp, '-', r2, '1');
    wire(r2, '2', amp, 'out');
    wire(amp, 'out', out, '1');
    const { nodes, edges } = lay(doc, id);
    const dots = edges.flatMap((e) => e.junctions?.points || []);
    const pins = nodes.find((n) => n.id === amp).pins;
    assert.equal(dots.length, 2);
    assert.ok(['-', 'out'].every((name) => dots.some((dot) => Math.abs(dot.y - pins[name].y) < 0.01 && Math.abs(dot.x - pins[name].x) <= 20)), JSON.stringify(dots));

    // in the sample as it is, and when auto layout has pushed its parts together
    const circuit = sample('circuit');
    const [diagram] = circuit.diagrams;
    const apart = (what) => {
        const wires = lay(circuit, diagram.id).edges.filter((e) => e.kind === 'circuitWire');
        const ends = ({ relation: r }) => [`${r.source}|${r.sourcePin}`, `${r.target}|${r.targetPin}`];
        for (const a of wires) for (const b of wires) {
            if (a.id < b.id && !ends(a).some((end) => ends(b).includes(end))) assert.equal(shared(a.points, b.points), 0, `${what}: ${a.id} and ${b.id}`);
        }
        assert.ok(wires.every((e) => rightAngled(e.points)));
    };
    apart('as drawn');
    assert.equal(autoLayout(circuit, diagram.id, { notation, rules, measurer }), true);
    apart('arranged');
    assert.deepEqual(errorsOf(circuit), []);
});

test('drawing a wire: it starts and ends at the terminals nearest to the pointer; its ends can be led to others', () => {
    const { doc, id, part, relation } = begin('electrical');
    const [r, q, lamp] = [part('resistor', 100, 100), part('npn', 300, 100), part('lamp', 300, 260)];
    const rejected = [];
    let layout = null;
    const host = {
        options: { document: doc, diagramId: id, ...T }, _measurer: measurer, _view: { scale: 1 }, canvas: { style: {} },
        _ensureLayout: () => (layout ??= lay(doc, id)), _ensurePlan: () => buildRenderPlan(host._ensureLayout(), { notation }),
        _toWorld: (x, y) => ({ x, y }), gridSize: () => 10, isEditable: () => true, invalidate: () => { layout = null; }, render: () => {}, activate: () => {},
        _emit: (name, value) => { if (name === 'onReject') rejected.push(value.code); },
    };
    const editor = new DiagramEditor(host);
    /** Drag from one point to another; what the rubber band said just before the button was let go. */
    const drag = (from, to) => {
        const at = (p) => ({ button: 0, offsetX: p.x, offsetY: p.y });
        editor.pointerDown(at(from));
        editor.pointerMove(at(to));
        const { ok, to: end } = editor.gesture;
        editor.pointerUp(at(to));
        return { ok, end };
    };
    const pin = (ref, name) => host._ensureLayout().nodes.find((n) => n.id === ref).pins[name];
    const near = (ref, name, dx, dy = 0) => ({ x: pin(ref, name).x + dx, y: pin(ref, name).y + dy });
    const connect = (from, to) => { editor.setTool({ type: 'connect', kind: 'circuitWire' }); return drag(from, to); };

    assert.deepEqual(connect(near(r, '2', -12, 3), near(q, 'e', -4, -8)), { ok: true, end: pin(q, 'e') }, 'the rubber band jumps to the terminal');
    const [made] = doc.model.relations;
    assert.deepEqual([made.source, made.sourcePin, made.target, made.targetPin], [r, '2', q, 'e']);
    assert.equal(connect(near(r, '1', 2), near(r, '1', 5)).ok, false, 'not back to where it started');
    assert.deepEqual([rejected, doc.model.relations.length], [['self'], 1]);

    // an end dragged along its part goes to the terminal there, one dragged to another part to the nearest of that
    editor.setTool({ type: 'select' });
    editor.setSelection([made.id]);
    drag(pin(q, 'e'), near(q, 'c', -2, 4));
    assert.equal(relation(made.id).targetPin, 'c');
    assert.equal(drag(pin(q, 'c'), near(lamp, '2', -6)).ok, true);
    assert.deepEqual([relation(made.id).target, relation(made.id).targetPin, errorsOf(doc)], [lamp, '2', []]);

    // where wires end already another one can start and end: the terminal goes before the wires over it, from a little
    // outside the part too; the dot of a junction lies over its wires, for every tool
    const end = pin(lamp, '2');
    const dot = addElement(doc, id, 'circuitJunction', { ...T, x: end.x + 6, y: end.y - 10 }).id;
    host.invalidate();
    const count = doc.model.relations.length;
    for (const [a, b] of [[near(r, '2', 5), near(dot, '1', 2, -2)], [near(r, '1', -5), pin(dot, '1')], [pin(dot, '1'), near(q, 'b', -3)], [near(dot, '1', 9), pin(q, 'b')]]) assert.equal(connect(a, b).ok, true);
    assert.deepEqual(doc.model.relations.slice(count).map((w) => [w.source, w.sourcePin, w.target, w.targetPin]), [[r, '2', dot, '1'], [r, '1', dot, '1'], [dot, '1', q, 'b'], [dot, '1', q, 'b']]);
    assert.deepEqual([editor.pick(pin(dot, '1')).id, editor.pick(pin(r, '2')).kind], [dot, 'edge']);
    // … and an end can be led to such a place, though it is as near to the part it comes from (16 px)
    editor.setTool({ type: 'select' });
    editor.setSelection([made.id]);
    assert.equal(drag(pin(lamp, '2'), pin(dot, '1')).ok, true);
    assert.deepEqual([relation(made.id).target, relation(made.id).targetPin, errorsOf(doc)], [dot, '1', []]);

    // a junction has no size to change, a part has
    assert.deepEqual([part('resistor', 500, 100), addElement(doc, id, 'circuitJunction', { ...T, x: 500, y: 200 }).id].map((ref) => { host.invalidate(); return editor.isResizable(editor.info(ref)); }), [true, false]);
});

/* ───────────── racks ───────────── */

function rackOf(units) {
    const begun = begin('rack');
    const { doc, id } = begun;
    const rack = (rackUnits) => addElement(doc, id, 'rack', { ...T, at: {}, props: { rackUnits } }).id;
    const main = rack(units);
    const device = (props, container = main) => addElement(doc, id, 'rackDevice', { ...T, at: { container }, props }).id;
    const chart = () => lay(doc, id).chart;
    /** The units a device is drawn in, "3-4", with a "~" when it could not stand where it says. */
    const drawn = (ref, holder = main) => {
        const { parts } = chart();
        const { rect, ops, leftOver } = parts.get(ref);
        if (leftOver) return 'below';
        const frame = parts.get(holder).rect;
        const from = (y) => (frame.y + frame.h - 6 - y) / 20;
        const [low, high] = [Math.round(from(rect.y + rect.h)) + 1, Math.round(from(rect.y))];
        return `${low === high ? low : `${low}-${high}`}${ops.some((op) => op.dash) ? '~' : ''}`;
    };
    return { ...begun, rack, main, device, chart, drawn };
}

test('rack: units count from the bottom; a device that is in the way or sticks out stands in the nearest free place, dashed', () => {
    const { doc, id, main, device, chart, drawn } = rackOf(10);
    const base = device({ rackPosition: 1, heightUnits: 2 });
    const clash = device({ rackPosition: 2 });
    const high = device({ rackPosition: 10, heightUnits: 3 });
    const loose = device({ name: 'Anywhere' });
    const nine = device({ rackPosition: 9 });
    // those that stand where they say go first; what says nothing takes the lowest place that is left
    assert.deepEqual([base, clash, high, loose, nine].map((ref) => drawn(ref)), ['1-2', '3~', '6-8~', '4', '9']);
    const numbers = chart().parts.get(main).ops.filter((op) => op.op === 'text' && /^\d+$/.test(op.text)).map((op) => [Number(op.text), op.y]);
    assert.ok(numbers.length === 10 && numbers.every(([n, y], i) => !i || (n > numbers[i - 1][0] && y < numbers[i - 1][1])), 'the higher the unit, the higher its number stands');
    // what fits in nowhere is not lost: the caller shows it below the racks
    const huge = device({ heightUnits: 8 });
    assert.equal(drawn(huge), 'below');
    assert.deepEqual(errorsOf(doc), [], 'a rack that is planned badly is still a document');
    updateItem(doc, main, { rackUnits: 24 });
    assert.deepEqual([drawn(high), drawn(huge)], ['10-12', '13-20']);
    assert.ok(buildRenderPlan(lay(doc, id), { notation }).ops.length > 0);
});

test('rack: dropped, a device takes the rack and the unit under the pointer; the arrow keys move it to the next place it fits', () => {
    const { doc, id, element, rack, main, device, chart, drawn } = rackOf(10);
    const other = rack(6);
    const [a, b] = [device({ rackPosition: 1 }), device({ rackPosition: 2, heightUnits: 2 })];
    const unitAt = (holder, unit) => { const { rect } = chart().parts.get(holder); return { x: rect.x + rect.w / 2, y: rect.y + rect.h - 6 - (unit - 0.5) * 20 }; };
    assert.deepEqual(chart().place(unitAt(main, 7), { kind: 'rackDevice' }), { container: main, props: { rackPosition: 7 } });
    assert.deepEqual(chart().place(unitAt(other, 40), { kind: 'rackDevice', id: b }), { container: other, props: { rackPosition: 5 } }, 'a device of two units stays inside');
    placeItem(doc, id, a, chart().place(unitAt(other, 3), { kind: 'rackDevice', id: a }), T);
    assert.deepEqual([element(main).members, element(other).members, element(a).rackPosition, drawn(a, other)], [[b], [a], 3, '3']);
    // up one unit, over what is there, not out of the rack; to the side: into the next rack
    const press = (ref, dx, dy) => { const at = chart().nudge(ref, dx, dy); if (at) placeItem(doc, id, ref, at, T); return element(ref).rackPosition; };
    device({ rackPosition: 5 });
    assert.deepEqual([press(b, 0, -1), press(b, 0, -1), press(b, 0, -1), press(b, 0, 1)], [3, 6, 7, 6]);
    press(b, 1, 0);
    assert.deepEqual([element(other).members, drawn(b, other)], [[a, b], '5-6']);
    assert.equal(chart().nudge(b, 0, -1), null, 'at the top there is nowhere to go');
    assert.deepEqual([chart().nudge(main, 1, 0), chart().nudge(main, -1, 0), chart().nudge(other, -1, 0)], [{ before: null }, null, { before: main }]);
    assert.deepEqual(errorsOf(doc), []);
});
