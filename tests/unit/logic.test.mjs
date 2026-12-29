// Logic circuit diagram: gates, terminals, flip-flops and blocks with pins; wires that run from an output pin to an
// input pin, round the other parts, with a dot where the wires of one output part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createEmptyDocument, cloneJson } from '../../src/frontend/uml/model/document.js';
import { addDiagram, addElement, addRelation, canConnect, paletteFor, reconnectRelation, setAnchor, updateItem, familyOfDiagram, familyOfKind, EditError } from '../../src/frontend/uml/model/edit.js';
import { pinsOf, isNegated, freeInput, wireIssues, pinAt } from '../../src/frontend/uml/model/logic.js';
import { replaceText } from '../../src/frontend/uml/model/find.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram, partingPoint } from '../../src/frontend/uml/layout/layout.js';
import { autoLayout } from '../../src/frontend/uml/layout/auto-layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { gateBodyPath } from '../../src/frontend/uml/render/shapes.js';
import { fieldNamesFor, readValues, buildPatches } from '../../src/frontend/studio/form-codec.js';
import { root, readJson, sample, schema, rules, defaults, notation, measurer, golden } from './helpers.mjs';

const tables = { rules, defaults, notation };
const forms = readJson('src/frontend/studio/uml-element-forms.json');
const errorsOf = (doc) => validateDocument(doc, { schema, rules }).issues.filter((i) => i.severity === 'error').map((i) => i.message);

function circuit() {
    const doc = createEmptyDocument({ name: 'T' });
    const { id } = addDiagram(doc, 'logic', { rules, defaults });
    const part = (kind, props, x = 0, y = 0) => addElement(doc, id, kind, { ...tables, x, y, props }).id;
    const wire = (from, to, props = null) => addRelation(doc, id, 'wire', from, to, { rules, defaults, props }).id;
    const rel = (wireId) => doc.model.relations.find((r) => r.id === wireId);
    return { doc, id, part, wire, rel };
}

test('the parts of a circuit and their pins come from the rules; the palette has a tool for every type of gate', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.deepEqual([familyOfDiagram(rules, 'logic'), rules.categories.circuit.includes('logic'), familyOfKind(rules, 'gate', 'logic'), familyOfKind(rules, 'wire', 'logic')], [null, true, null, null]);
    assert.deepEqual(pinsOf({ kind: 'gate', gateType: 'and' }, rules), { inputs: ['in1', 'in2'], outputs: ['out'] });
    assert.deepEqual(pinsOf({ kind: 'gate', gateType: 'nor', inputs: 4 }, rules).inputs, ['in1', 'in2', 'in3', 'in4']);
    assert.deepEqual([pinsOf({ kind: 'gate', gateType: 'not', inputs: 5 }, rules).inputs, pinsOf({ kind: 'gate', gateType: 'or', inputs: 99 }, rules).inputs.length, pinsOf({ kind: 'gate', gateType: 'or', inputs: 1 }, rules).inputs.length], [['in1'], 8, 2]);
    assert.deepEqual([pinsOf({ kind: 'logicInput' }, rules), pinsOf({ kind: 'logicOutput' }, rules)], [{ inputs: [], outputs: ['out'] }, { inputs: ['in'], outputs: [] }]);
    assert.deepEqual(pinsOf({ kind: 'flipFlop', ffType: 'jk' }, rules), { inputs: ['J', 'CLK', 'K'], outputs: ['Q', '/Q'] });
    assert.deepEqual(pinsOf({ kind: 'logicBlock', pinsIn: ['A', 'B', 'S'], pinsOut: ['Y'] }, rules), { inputs: ['A', 'B', 'S'], outputs: ['Y'] });
    assert.deepEqual([pinsOf({ kind: 'class' }, rules), pinsOf(null, rules)], [null, null]);
    assert.deepEqual(['and', 'nand', 'not', 'buffer', 'xnor'].map((gateType) => isNegated({ kind: 'gate', gateType }, rules)), [false, true, true, false, true]);
    // every type the schema allows has its rule and its body in the legend
    assert.deepEqual(Object.keys(rules.logic.gates).sort(), [...schema.$defs.element.properties.gateType.enum].sort());
    assert.deepEqual(Object.keys(notation.elements.gate.bodies).sort(), [...schema.$defs.element.properties.gateType.enum].sort());
    // one tool for each type of gate and of flip-flop; the other kinds as usual
    const palette = paletteFor('logic', { rules });
    assert.deepEqual(palette.elements.map((e) => e.tool), ['gate#and', 'gate#or', 'gate#not', 'gate#nand', 'gate#nor', 'gate#xor', 'gate#xnor', 'gate#buffer', 'logicInput', 'logicOutput', 'flipFlop#d', 'flipFlop#jk', 'flipFlop#t', 'flipFlop#sr', 'logicBlock', 'note']);
    assert.deepEqual(palette.elements.find((e) => e.tool === 'gate#xor'), { tool: 'gate#xor', kind: 'gate', placement: 'node', variant: { property: 'gateType', value: 'xor' }, props: { gateType: 'xor' } });
    assert.deepEqual(paletteFor('class', { rules }).elements.every((e) => !e.variant), true);
    const broken = cloneJson(rules);
    broken.variants.gate.values.push('majority');
    delete broken.logic.gates.xnor;
    const errors = validateTables({ schema, rules: broken, notation, defaults });
    assert.ok(errors.some((e) => e.includes('unknown value "majority"')) && errors.some((e) => e.includes('logic.gates has no entry for "xnor"')), errors.join('\n'));
});

test('a wire runs from an output pin to an input pin; an input takes one wire', () => {
    const { doc, id, part, wire, rel } = circuit();
    const a = part('logicInput', { name: 'A' });
    const b = part('logicInput', { name: 'B' });
    const and = part('gate', { gateType: 'and' });
    const out = part('logicOutput', { name: 'Y' });
    const w1 = wire(a, and);
    const w2 = wire(b, and);
    assert.deepEqual([rel(w1).sourcePin, rel(w1).targetPin, rel(w2).targetPin], ['out', 'in1', 'in2'], 'each new wire takes the next free input');
    assert.deepEqual([freeInput(doc, doc.model.elements.find((e) => e.id === and), rules), canConnect(doc, id, 'wire', a, and, { rules }).reason], [null, 'pins']);
    assert.throws(() => wire(a, and), (error) => error instanceof EditError && error.code === 'pins');
    // the kinds of the ends: nothing drives an input terminal, an output terminal drives nothing
    assert.deepEqual([canConnect(doc, id, 'wire', and, a, { rules }).reason, canConnect(doc, id, 'wire', out, and, { rules }).reason], ['target-kind', 'source-kind']);
    wire(and, out);
    assert.deepEqual(errorsOf(doc), []);
    // more inputs make room; a wire may name its pins; a flip-flop may feed itself
    updateItem(doc, and, { inputs: 3 });
    const w3 = wire(a, and);
    const ff = part('flipFlop', { ffType: 'd' });
    const back = wire(ff, ff, { sourcePin: '/Q', targetPin: 'D' });
    assert.deepEqual([rel(w3).targetPin, rel(back).sourcePin, rel(back).targetPin, errorsOf(doc)], ['in3', '/Q', 'D', []]);
    // a pin that is not there is replaced by the first one that is
    const odd = wire(a, ff, { sourcePin: 'nope', targetPin: 'nope' });
    assert.deepEqual([rel(odd).sourcePin, rel(odd).targetPin], ['out', 'CLK']);

    // moving an end along the side picks the pin there — unless another wire has it
    const view = (wireId) => doc.diagrams[1].edges.find((v) => v.ref === wireId);
    assert.equal(setAnchor(doc, id, w1, 'target', { side: 'left', t: 0.9 }, { rules }), false, 'in3 is taken');
    updateItem(doc, and, { inputs: 4 });
    assert.equal(setAnchor(doc, id, w1, 'target', { side: 'left', t: 0.9 }, { rules }), true);
    assert.deepEqual([rel(w1).targetPin, view(w1).targetAnchor], ['in4', undefined], 'the pin is the model\'s; no free anchor is kept');
    assert.equal(setAnchor(doc, id, back, 'source', { side: 'right', t: 0.1 }, { rules }), true);
    assert.deepEqual([rel(back).sourcePin, pinAt({ kind: 'flipFlop', ffType: 'd' }, rules, 'target', 0.99)], ['Q', 'CLK']);
    assert.equal(setAnchor(doc, id, w1, 'target', null, { rules }), false, 'a wire has no free end to give back to the router');
    assert.deepEqual(errorsOf(doc), []);

    // what the checks say about wires that were written by hand
    const bad = cloneJson(doc);
    bad.model.relations.find((r) => r.id === w2).targetPin = 'in9';
    bad.model.relations.find((r) => r.id === w3).targetPin = 'in4';
    assert.deepEqual(wireIssues(bad, rules).map((i) => i.id).sort(), [w2, w3].sort());
    assert.ok(errorsOf(bad).some((m) => m.includes('has no input pin "in9"')) && errorsOf(bad).some((m) => m.includes('already has a wire')));
    const other = sample('class-diagram');
    other.model.relations[0].sourcePin = 'out';
    assert.ok(errorsOf(other).some((m) => m.includes('only a wire can')));
});

test('a wire can be led to another output although every input of its target is taken: it has one of them itself', () => {
    const { doc, id, part, wire, rel } = circuit();
    const [a, b, c] = ['A', 'B', 'C'].map((name) => part('logicInput', { name }));
    const and = part('gate', { gateType: 'and' });
    const [first] = [wire(a, and), wire(b, and)];
    assert.equal(canConnect(doc, id, 'wire', c, and, { rules }).reason, 'pins', 'there is no room for one more');
    assert.equal(reconnectRelation(doc, id, first, 'source', c, { rules }), true);
    assert.deepEqual([rel(first).source, rel(first).targetPin, errorsOf(doc)], [c, 'in1', []], 'it keeps the input it has');
});

test('gates are drawn by their type; terminals, flip-flops and blocks show their pins', () => {
    const { doc, id, part } = circuit();
    const ids = Object.fromEntries(schema.$defs.element.properties.gateType.enum.map((gateType, i) => [gateType, part('gate', { gateType, name: gateType.toUpperCase() }, 100, 60 + i * 80)]));
    const wide = part('gate', { gateType: 'or', inputs: 5 }, 300, 60);
    const input = part('logicInput', { name: 'ENABLE' }, 300, 200);
    const output = part('logicOutput', { name: 'Y' }, 300, 260);
    const ff = part('flipFlop', { ffType: 'jk', name: 'FF1' }, 300, 340);
    const block = part('logicBlock', { name: 'MUX', pinsIn: ['D0', 'D1', '/EN', 'CK'], pinsOut: ['Y'] }, 500, 340);
    const layout = layoutDiagram(doc, id, { notation, rules, measurer });
    const node = (nodeId) => layout.nodes.find((n) => n.id === nodeId);
    assert.deepEqual(Object.entries(ids).map(([type, nodeId]) => [type, node(nodeId).content.body, node(nodeId).content.bubble > 0]), [
        ['and', 'and', false], ['or', 'or', false], ['not', 'triangle', true], ['nand', 'and', true], ['nor', 'or', true], ['xor', 'xor', false], ['xnor', 'xor', true], ['buffer', 'triangle', false],
    ]);
    // pins: inputs evenly down the left on their lines, the output in the middle of the right — beyond the circle of a negating gate
    const and = node(ids.and);
    assert.deepEqual([Object.keys(and.pins), and.pins.in1.x, and.pins.in1.y - and.rect.y, and.pins.in2.y - and.rect.y, and.pins.out.y - and.rect.y], [['in1', 'in2', 'out'], and.rect.x - 14, and.rect.h / 4, (and.rect.h * 3) / 4, and.rect.h / 2]);
    assert.equal(node(ids.nand).pins.out.x - node(ids.and).pins.out.x, 8, 'the circle moves the output out by its width');
    const five = node(wide);
    assert.deepEqual([five.content.inputs.length, five.rect.h >= 5 * 16, new Set(five.content.inputs.map((p, i, all) => (i ? Math.round(p.y - all[i - 1].y) : 16))).size], [5, true, 1]);
    // the line of an input reaches the body: on a curved back that is further in at the middle than at the edges
    assert.ok(five.content.inputs[2].to > five.content.inputs[0].to && node(ids.and).content.inputs.every((p) => p.to === 0));
    assert.ok(node(ids.xor).content.inputs.every((p) => p.x === -14 - 6), 'the second curve of an xor moves its inputs out');
    for (const n of layout.nodes.filter((x) => x.kind === 'gate')) assert.ok(n.extraBounds[0].x <= n.rect.x - 14 && n.extraBounds[0].x + n.extraBounds[0].w >= n.pins.out.x, `${n.id}: the pin lines count as part of the node`);
    assert.deepEqual([and.labelBounds === null, and.content.label.lines[0].text], [false, 'AND']);
    // path data of the bodies
    assert.deepEqual([gateBodyPath('and', 60, 40, 15), gateBodyPath('triangle', 60, 40, 15)], ['M 0 0 H 40 A 20 20 0 0 1 40 40 H 0 Z', 'M 0 0 L 60 20 L 0 40 Z']);
    assert.ok(gateBodyPath('or', 60, 40, 15).startsWith('M 0 0 Q 33 0 60 20 Q 33 40 0 40 Q 30 20 0 0 Z'));

    const terminal = node(input);
    assert.deepEqual([terminal.content.kind, terminal.content.out, terminal.pins, node(output).pins], ['logicTerminal', true, { out: { x: terminal.rect.x + terminal.rect.w, y: terminal.rect.y + terminal.rect.h / 2 } }, { in: { x: node(output).rect.x, y: node(output).rect.y + node(output).rect.h / 2 } }]);
    assert.ok(terminal.rect.w >= measurer.width('ENABLE', terminal.content.lines[0].font) + 16);
    const flip = node(ff);
    assert.deepEqual([flip.content.inputs.map((p) => [p.name, p.clock]), flip.content.outputs.map((p) => [p.name, p.label, p.negated]), flip.content.title.text],
        [[['J', false], ['CLK', true], ['K', false]], [['Q', 'Q', false], ['/Q', 'Q', true]], 'FF1']);
    assert.deepEqual([flip.pins.J.x, flip.pins.Q.x], [flip.rect.x - 14, flip.rect.x + flip.rect.w + 14]);
    const mux = node(block);
    assert.deepEqual(mux.content.inputs.map((p) => [p.label, p.negated, p.clock]), [['D0', false, false], ['D1', false, false], ['EN', true, false], ['CK', false, true]]);

    const plan = buildRenderPlan(layout, { notation });
    assert.deepEqual([plan.ops.filter((op) => op.gate).length, plan.ops.filter((op) => op.negation).length, plan.ops.filter((op) => op.gateBack).length, plan.ops.filter((op) => op.clock).length, plan.ops.filter((op) => op.negated).length],
        [9, 4, 2, 2, 2]);
    assert.deepEqual(plan.ops.filter((op) => op.terminal).map((op) => [op.terminal, op.points.length]), [['input', 5], ['output', 5]]);
});

test('the wires of a block go by the new names of its pins; a pin that is taken away or moved keeps nothing', () => {
    const { doc, part, wire, rel } = circuit();
    const [a, b, block, out] = [part('logicInput', { name: 'a' }), part('logicInput', { name: 'b' }), part('logicBlock', { name: 'MUX', pinsIn: ['D0', 'D1', 'S'], pinsOut: ['Y', '/Y'] }), part('logicOutput', { name: 'y' })];
    const wires = [wire(a, block, { targetPin: 'D0' }), wire(b, block, { targetPin: 'D1' }), wire(block, out, { sourcePin: '/Y' })];
    const pins = () => wires.map((id) => { const { sourcePin, targetPin } = rel(id); return `${sourcePin}>${targetPin}`; });
    updateItem(doc, block, { pinsIn: ['A', 'D1', 'S'] });
    assert.deepEqual(pins(), ['out>A', 'out>D1', '/Y>in']);
    updateItem(doc, block, { pinsIn: ['NEW', 'A', 'D1', 'S'], pinsOut: ['/Y', 'Y'] });
    assert.deepEqual(pins(), ['out>A', 'out>D1', '/Y>in'], 'a pin more, or another order: every name is still there');
    assert.equal(replaceText(doc, 'D1', 'B').replaced, 1);
    replaceText(doc, '/Y', '/OUT');
    assert.deepEqual([pins(), errorsOf(doc)], [['out>A', 'out>B', '/OUT>in'], []]);
    updateItem(doc, block, { pinsIn: ['NEW', 'A'] });
    assert.deepEqual(pins(), ['out>A', 'out>B', '/OUT>in']);
    assert.equal(errorsOf(doc).length, 1, 'the wire of a pin that is gone is named');
});

test('wires start and end at the pins, keep to right angles, go round the other parts; a dot where one output parts', () => {
    const doc = sample('logic-circuit');
    const layout = layoutDiagram(doc, 'd_adder', { notation, rules, measurer });
    const wiresOf = layout.edges.filter((e) => e.kind === 'wire');
    assert.equal(wiresOf.length, 16);
    const bodies = layout.nodes.filter((n) => n.pins).map((n) => ({ id: n.id, ...n.rect }));
    for (const edge of wiresOf) {
        const first = edge.points[0];
        const last = edge.points[edge.points.length - 1];
        assert.deepEqual([first, last], [edge.sourceNode.pins[edge.relation.sourcePin], edge.targetNode.pins[edge.relation.targetPin]], `${edge.id}: from pin to pin`);
        assert.ok(edge.points.every((p, i) => !i || Math.abs(p.x - edge.points[i - 1].x) < 0.01 || Math.abs(p.y - edge.points[i - 1].y) < 0.01), `${edge.id}: right angles`);
        assert.deepEqual([edge.sourceHead, edge.targetHead, edge.dash], ['none', 'none', []]);
        // no piece of it runs through the body of a part
        for (const body of bodies) {
            const through = edge.points.some((p, i) => {
                if (!i) return false;
                const a = edge.points[i - 1];
                const x1 = Math.min(a.x, p.x), x2 = Math.max(a.x, p.x), y1 = Math.min(a.y, p.y), y2 = Math.max(a.y, p.y);
                return x1 < body.x + body.w - 1 && x2 > body.x + 1 && y1 < body.y + body.h - 1 && y2 > body.y + 1;
            });
            assert.ok(!through, `${edge.id} keeps out of ${body.id}`);
        }
    }
    // A feeds two gates, the first xor two more, the register an inverter and an output: a dot where each of them parts
    const dots = new Map(layout.edges.filter((e) => e.junctions).map((e) => [e.relation.source, e.junctions.points.length]));
    assert.deepEqual([...dots.keys()].sort(), ['ff_sum', 'g_xor1', 'in_a', 'in_b', 'in_cin']);
    assert.ok([...dots.values()].every((count) => count >= 1));
    const plan = buildRenderPlan(layout, { notation });
    assert.equal(plan.ops.filter((op) => op.junction).length, [...dots.values()].reduce((sum, n) => sum + n, 0));
    assert.ok(plan.ops.filter((op) => op.junction).every((op) => op.fill && op.rx === 3));
    const { created, expected } = golden('logic-circuit.plan.json', plan);
    if (!created) assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);

    // where two lines from one point stop running together
    assert.deepEqual(partingPoint([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }], [{ x: 0, y: 0 }, { x: 80, y: 0 }]), { x: 50, y: 0 }, 'one turns off while the other goes on');
    assert.deepEqual(partingPoint([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }], [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: -40 }]), { x: 50, y: 0 }, 'they part at a corner');
    assert.deepEqual([partingPoint([{ x: 0, y: 0 }, { x: 50, y: 0 }], [{ x: 0, y: 0 }, { x: 50, y: 0 }]), partingPoint([{ x: 0, y: 0 }, { x: 9, y: 0 }], [{ x: 1, y: 0 }, { x: 9, y: 0 }])], [null, null]);

    // auto layout arranges a circuit from left to right: every part stands behind what drives it
    const arranged = cloneJson(doc);
    for (const view of arranged.diagrams[0].nodes) { view.x = 0; view.y = 0; }
    autoLayout(arranged, 'd_adder', { notation, rules, measurer, grid: 10 });
    const xOf = (ref) => arranged.diagrams[0].nodes.find((v) => v.ref === ref).x;
    assert.ok(arranged.model.relations.filter((r) => r.kind === 'wire').every((r) => xOf(r.source) < xOf(r.target)));
    // a wire to a part behind its source goes round
    const { doc: loop, id, part, wire } = circuit();
    const ff = part('flipFlop', { ffType: 'd' }, 200, 100);
    const inv = part('gate', { gateType: 'not' }, 400, 100);
    wire(ff, inv, { sourcePin: 'Q' });
    const back = wire(inv, ff, { targetPin: 'D' });
    const edge = layoutDiagram(loop, id, { notation, rules, measurer }).edges.find((e) => e.id === back);
    assert.ok(edge.points.length >= 4 && edge.points[0].x > edge.points[edge.points.length - 1].x && edge.points.every((p, i) => !i || p.x === edge.points[i - 1].x || p.y === edge.points[i - 1].y), JSON.stringify(edge.points));
});

test('the forms of the parts come from JSON, with the strings in both languages', async () => {
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'gate', diagramType: 'logic' }), ['name', 'gateType', 'gateInputs', 'fill', 'stroke', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'relation', kind: 'wire', diagramType: 'logic' }), ['name', 'sourcePin', 'targetPin', 'stroke', 'strokeWidth', 'documentation']);
    assert.deepEqual([forms.fields.gateType.options.map((o) => o.value), forms.fields.ffType.options.map((o) => o.value)], [rules.variants.gate.values, rules.variants.flipFlop.values]);
    const doc = sample('logic-circuit');
    const gate = doc.model.elements.find((e) => e.id === 'g_or');
    const names = fieldNamesFor(forms, { type: 'element', kind: 'gate', diagramType: 'logic' });
    const sources = { item: gate, view: {}, diagram: doc.diagrams[0], document: doc };
    const values = readValues(forms, names, sources);
    assert.deepEqual([values.gateType, values.gateInputs], ['or', null]);
    assert.deepEqual(buildPatches(forms, names, { ...values, gateType: 'nor', gateInputs: 3 }, sources).patches.item, { gateType: 'nor', inputs: 3 });
    const block = { id: 'b', kind: 'logicBlock', name: 'MUX', pinsIn: ['A', 'B'], pinsOut: ['Y'] };
    const blockNames = fieldNamesFor(forms, { type: 'element', kind: 'logicBlock', diagramType: 'logic' });
    assert.deepEqual(buildPatches(forms, blockNames, { ...readValues(forms, blockNames, { item: block }), pinsIn: 'A, B, /EN' }, { item: block }).patches.item, { pinsIn: ['A', 'B', '/EN'] });
    const controller = readFileSync(path.join(root, 'src/frontend/studio/controller.js'), 'utf8');
    assert.ok(controller.includes('t(`variant.${entry.variant.property}.${entry.variant.value}`)') && controller.includes('props: entry.props'));
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const lookup = (lang, key) => key.split('.').reduce((n, part) => (n && typeof n === 'object' ? n[part] : undefined), Locale._strings[lang].umlStudio);
    for (const lang of ['zh-TW', 'en']) {
        for (const value of rules.variants.gate.values) assert.equal(typeof lookup(lang, `variant.gateType.${value}`), 'string', `${lang}: ${value}`);
        for (const value of rules.variants.flipFlop.values) assert.equal(typeof lookup(lang, `variant.ffType.${value}`), 'string', `${lang}: ${value}`);
        for (const key of ['diagramType.logic', 'category.circuit', 'sample.logic-circuit', 'field.gateType', 'field.gateInputs', 'field.ffType', 'field.pinsIn', 'field.pinsOut', 'field.sourcePin', 'field.targetPin', 'msg.reject.pins']) {
            assert.equal(typeof lookup(lang, key), 'string', `${lang}: ${key}`);
        }
    }
});
