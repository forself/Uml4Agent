// BPMN process diagrams, SDL diagrams and audit diagrams. What they show is in the tables; tested here is what these ask for:
// who may join what, marks that follow a property, lines that keep to their sides (layout/sides.js), names that keep clear
// of them (layout/name-places.js) and the arrangement in pools, lanes and rows (layout/pool-layout.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument, cloneJson } from '../../src/frontend/uml/model/document.js';
import { addDiagram, addElement, addRelation, assignContainer, canConnect, containerOf, familyOfDiagram, familyOfKind, paletteFor, updateItem } from '../../src/frontend/uml/model/edit.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram, relationSpecFor } from '../../src/frontend/uml/layout/layout.js';
import { autoLayout } from '../../src/frontend/uml/layout/auto-layout.js';
import { borderSide, nameBand } from '../../src/frontend/uml/layout/sides.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { DiagramEditor } from '../../src/frontend/uml/components/UmlDiagram/editor.js';
import { sample, schema, rules, defaults, notation, measurer } from './helpers.mjs';

const T = { notation, rules, measurer, grid: 10 };
const inside = (a, b) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const middle = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const diagramOf = (doc) => doc.diagrams[doc.diagrams.length - 1];          // (a new document has an empty one already)
const layoutOf = (doc) => layoutDiagram(doc, diagramOf(doc).id, { notation, rules, measurer });
const rectsOf = (doc) => Object.fromEntries(layoutOf(doc).nodes.map((node) => [node.id, node.rect]));

function start(type) {
    const doc = createEmptyDocument({ name: 'T' });
    const { id } = addDiagram(doc, type, { rules, defaults });
    const add = (kind, props = {}, at = {}) => addElement(doc, id, kind, { rules, defaults, notation, x: at.x ?? 0, y: at.y ?? 0, props }).id;
    const join = (kind, from, to, props = null) => addRelation(doc, id, kind, from, to, { rules, defaults, props }).id;
    return { doc, id, add, join };
}

/** The pieces of every line of a layout, as thin rectangles: { edge, x, y, w, h }. */
const pieces = (layout) => layout.edges.flatMap((edge) => edge.points.slice(1).map((p, i) => {
    const q = edge.points[i];
    return { edge, x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x) || 0.01, h: Math.abs(p.y - q.y) || 0.01 };
}));

test('BPMN is a family of its own, SDL and audit diagrams are of none; all are processes, and the tables are checked', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.deepEqual(['bpmn', 'sdl', 'audit'].map((type) => [familyOfDiagram(rules, type), rules.categories.process.includes(type)]), [['bpmn', true], [null, true], [null, true]]);
    assert.deepEqual([familyOfKind(rules, 'bpmnTask', 'bpmn'), familyOfKind(rules, 'sdlStep', 'sdl'), familyOfKind(rules, 'auditStep', 'audit')], ['bpmn', null, null]);
    assert.ok(/are not covered/.test(notation.families.bpmn.spec) && /Not checked against the standard/.test(notation.legends.process.spec), 'the legends say what is not claimed');
    const tools = (type, kind) => paletteFor(type, { rules }).elements.filter((e) => e.kind === kind).length;
    assert.deepEqual([tools('bpmn', 'bpmnEvent'), tools('bpmn', 'bpmnGateway'), tools('bpmn', 'bpmnData'), tools('sdl', 'sdlStep'), tools('audit', 'auditStep'), tools('audit', 'flowStep')],
        [4, 5, 4, 13, 14, rules.variants.flowStep.values.length], 'one tool for each');
    // what these types brought to the tables names things that have to be there
    const legend = cloneJson(notation), odd = cloneJson(rules);
    legend.relations.sequenceFlow.sourceHeadBy.default = 'nope';
    legend.relations.messageFlow.sides = 'round';
    legend.elements.bpmnEvent.onBorder.values = ['middle'];
    delete legend.elements.bpmnTask.drawings.true;
    odd.relationEnds.sequenceFlow.notSourceWhere = { eventType: ['last'] };
    odd.autoLayout.pools.lanes = ['street'];
    const errors = validateTables({ schema, rules: odd, notation: legend, defaults });
    for (const part of ['sourceHeadBy.default "nope" is not an arrowhead', 'sides "round" unknown', 'onBorder names eventType "middle"', 'no drawing for isCallActivity "true"', 'notSourceWhere names eventType "last"', 'autoLayout.pools.lanes lists unknown element "street"']) {
        assert.ok(errors.some((e) => e.includes(part)), part);
    }
    assert.equal(errors.length, 6);
});

test('who may join what: a flow between steps, never out of an end or into a start; messages between pools and what works in them', () => {
    const { doc, id, add, join } = start('bpmn');
    const [begin, waits, sends, end] = ['start', 'intermediateCatch', 'intermediateThrow', 'end'].map((eventType) => add('bpmnEvent', { eventType }));
    const [task, gate, data, pool] = [add('bpmnTask', { name: 'Work' }), add('bpmnGateway'), add('bpmnData'), add('bpmnPool', { name: 'Other' })];
    const may = (kind, from, to) => { const r = canConnect(doc, id, kind, from, to, { rules }); return r.ok ? 'ok' : r.reason; };
    assert.deepEqual([[begin, task], [task, gate], [gate, end], [end, task], [task, begin], [task, data], [pool, task]].map((ends) => may('sequenceFlow', ...ends)),
        ['ok', 'ok', 'ok', 'source-kind', 'target-kind', 'target-kind', 'source-kind']);
    assert.deepEqual([[pool, begin], [end, pool], [pool, waits], [sends, pool], [task, pool], [begin, pool], [pool, end], [pool, gate]].map((ends) => may('messageFlow', ...ends)),
        ['ok', 'ok', 'ok', 'ok', 'ok', 'source-kind', 'target-kind', 'target-kind']);
    assert.deepEqual([[data, task], [gate, data], [task, gate]].map((ends) => may('bpmnAssociation', ...ends)), ['ok', 'ok', 'either-kind']);
    // what an event is may be changed when lines are there already: the document stays usable, the check says what does not fit
    const flow = join('sequenceFlow', sends, task);
    updateItem(doc, sends, { eventType: 'end' });
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.deepEqual([valid, issues.filter((i) => i.id === flow).map((i) => [i.severity, i.message.includes('should not start at')])], [true, [['warning', true]]]);
});

test('an event says by its ring where it stands and by its mark what triggers it; ends of lines and frames follow what they are', () => {
    const draw = (kind, props) => {
        const { doc, add } = start('bpmn');
        add(kind, { name: '', ...props });
        diagramOf(doc).frame = { show: false };
        return buildRenderPlan(layoutOf(doc), { notation }).ops;
    };
    const event = (eventType, eventTrigger = 'none', more = {}) => draw('bpmnEvent', { eventType, eventTrigger, ...more });
    const rings = (ops) => ops.filter((op) => op.op === 'ellipse');
    assert.deepEqual(['start', 'intermediateCatch', 'intermediateThrow', 'end'].map((type) => rings(event(type)).length), [1, 2, 2, 1]);
    assert.ok(rings(event('end'))[0].lineWidth > rings(event('start'))[0].lineWidth * 2, 'an end is drawn thick');
    const letter = (type) => event(type, 'message').find((op) => op.op === 'rect').fill;
    assert.deepEqual(['start', 'intermediateCatch', 'intermediateThrow', 'end'].map(letter), ['--cl-bg', '--cl-bg', '--cl-text', '--cl-text'], 'outlined when it waits, filled when it sends');
    assert.deepEqual([event('start', 'signal'), event('start', 'signal', { isNonInterrupting: true })].map((ops) => !!rings(ops)[0].dash?.length), [false, true]);
    const boxes = [{}, { isCallActivity: true }].map((props) => draw('bpmnTask', props).find((op) => op.op === 'roundRect').lineWidth);
    assert.ok(boxes[1] > boxes[0] * 2, 'a call activity has a thick border');
    for (const [prop, value] of [['taskType', 'user'], ['activityLoop', 'parallel'], ['isCollapsed', true], ['isForCompensation', true]]) {
        assert.ok(draw('bpmnTask', { [prop]: value }).length > draw('bpmnTask', {}).length, `${prop} is a mark`);
    }

    const { doc, add, join } = start('bpmn');
    const [gate, a, b, c] = [add('bpmnGateway', {}, { x: 0, y: 100 }), ...[0, 100, 200].map((y) => add('bpmnTask', {}, { x: 200, y }))];
    const flows = ['none', 'conditional', 'default'].map((flowCondition, i) => join('sequenceFlow', gate, [a, b, c][i], { flowCondition }));
    const note = add('bpmnData', {}, { x: 400, y: 0 });
    const data = join('bpmnAssociation', a, note, { associationDirection: 'one' });
    const [group, lane] = [add('bpmnGroup', { name: 'Together' }), add('bpmnLane', { name: 'Lane' })];
    const layout = layoutOf(doc);
    const edge = (id) => layout.edges.find((e) => e.id === id);
    assert.deepEqual(flows.map((id) => [edge(id).sourceHead, edge(id).targetHead]), [['none', 'filledTriangle'], ['hollowDiamond', 'filledTriangle'], ['slash', 'filledTriangle']]);
    assert.deepEqual([edge(data).targetHead, edge(data).dash], ['open', notation.lineStyles.dotted]);
    const [frame, behind, step] = [group, lane, a].map((id) => layout.nodes.find((node) => node.id === id));
    assert.ok(frame.content.dash.length === 4 && frame.z > behind.z && frame.z < step.z, 'a group is a dash-dotted frame over the lanes and under the steps');
});

test('the name of a pool runs upwards along its band and wraps when the band is short; an upright pool has it on top, and so have its lanes', () => {
    const { doc, add } = start('bpmn');
    const pool = add('bpmnPool', { name: 'Department for the maintenance of bridges' });
    const view = diagramOf(doc).nodes[0];
    const texts = () => buildRenderPlan(layoutOf(doc), { notation }).ops.filter((op) => op.op === 'text' && !op.id && op.rotate !== undefined);
    const header = () => nameBand(layoutOf(doc).nodes[0]).w;
    Object.assign(view, { w: 600, h: 400 });
    assert.deepEqual([texts().length, texts()[0].rotate, header()], [1, -Math.PI / 2, 30]);
    view.h = 120;
    assert.ok(texts().length > 1 && header() > 30, 'broken into lines, the band is wider');
    updateItem(doc, pool, { orientation: 'vertical' });
    assert.deepEqual([texts().length, nameBand(layoutOf(doc).nodes[0]).h], [0, 30]);
    const lane = add('bpmnLane', { name: 'Lane' }, { x: 40, y: 40 });
    const lies = () => [pool, lane].map((id) => layoutOf(doc).nodes.find((node) => node.id === id).content.horizontal);
    assert.deepEqual(lies(), [false, true], 'a lane by itself');
    assignContainer(doc, lane, pool);
    assert.deepEqual(lies(), [false, false], 'in a pool it lies as that does');
});

test('the arrangement: lanes lie against each other and fill their pool, the longest way runs straight on, events ride on their task', () => {
    const doc = sample('bpmn');
    const { id } = doc.diagrams[0];
    // as it comes from somewhere else: everything on one spot, no sizes
    doc.diagrams[0].nodes = doc.diagrams[0].nodes.map(({ ref }) => ({ ref, x: 0, y: 0 }));
    Object.assign(doc.diagrams[0].nodes.find((view) => view.ref === 'late'), { x: 30, y: 25 });
    assert.equal(autoLayout(doc, id, T), true);
    const r = rectsOf(doc);
    assert.deepEqual([r.counter.y, r.counter.y + r.counter.h, r.kitchen.y + r.kitchen.h, r.delivery.y + r.delivery.h], [r.bakery.y, r.kitchen.y, r.delivery.y, r.bakery.y + r.bakery.h]);
    assert.deepEqual([r.customer.x, r.customer.w, r.customer.h < r.counter.h], [r.bakery.x, r.bakery.w, true], 'a pool with nothing in it is a narrow band of the same width');
    for (const step of doc.model.elements.filter((e) => !/Pool|Lane/.test(e.kind) && e.id !== 'late')) assert.ok(inside(r[step.id], r[containerOf(doc, step.id)]), `${step.id} in its lane`);
    const level = (...ids) => ids.every((other) => Math.abs(middle(r[other]).y - middle(r[ids[0]]).y) <= 0.5);
    assert.ok(level('order', 'details', 'free', 'deposit') && level('fork', 'bake', 'join') && level('deliver', 'done'));
    assert.ok(['order', 'details', 'free', 'deposit', 'fork', 'bake', 'join', 'deliver', 'done'].every((step, i, all) => !i || middle(r[step]).x > middle(r[all[i - 1]]).x), 'every step further on');
    assert.equal(borderSide(r.late, r.deposit), 'bottom');
    assert.equal(autoLayout(doc, id, T), false, 'a second run changes nothing');
    const { valid } = validateDocument(doc, { schema, rules });
    assert.ok(valid);
});

test('a process runs the way its first pool with steps in it lies', () => {
    const doc = sample('bpmn');
    const arranged = () => {
        autoLayout(doc, doc.diagrams[0].id, T);
        const r = rectsOf(doc);
        assert.ok(doc.model.elements.filter((e) => !/Pool|Lane/.test(e.kind) && e.id !== 'late').every((step) => inside(r[step.id], r[containerOf(doc, step.id)])), 'every step in its lane');
        return [middle(r.details).x > r.order.x + r.order.w ? 'to the right' : middle(r.details).y > r.order.y + r.order.h ? 'down' : '', r.kitchen.x === r.counter.x + r.counter.w, r.kitchen.y === r.counter.y + r.counter.h];
    };
    assert.deepEqual(arranged(), ['to the right', false, true]);
    updateItem(doc, 'customer', { orientation: 'vertical' });
    assert.deepEqual(arranged(), ['to the right', false, true], 'nothing happens in the first one');
    updateItem(doc, 'bakery', { orientation: 'vertical' });
    assert.deepEqual(arranged(), ['down', true, false], 'upright lanes lie side by side');
});

test('lines keep to their sides: no line runs through a step, no name lies on a line, a shape or another name', () => {
    for (const name of ['bpmn', 'sdl', 'audit']) {
        const doc = sample(name);
        for (const round of ['as it is', 'arranged']) {
            const layout = layoutOf(doc);
            const steps = layout.nodes.filter((node) => !node.isContainer);
            const lines = pieces(layout);
            for (const { edge, ...piece } of lines) {
                const { source, target } = edge.relation;
                const hit = steps.find(({ id, rect }) => ![source, target, containerOf(doc, source)].includes(id)
                    && overlap(piece, { x: rect.x + 1, y: rect.y + 1, w: rect.w - 2, h: rect.h - 2 }));
                assert.equal(hit?.id, undefined, `${name} ${round}: ${edge.id} runs through it`);
            }
            const names = [...steps.filter((node) => node.labelBounds).map((node) => [node.id, node.labelBounds]), ...layout.edges.flatMap((edge) => edge.labels.map((label) => [edge.id, label.bounds]))];
            names.forEach(([id, box], i) => {
                assert.equal(lines.find((piece) => overlap(piece, box))?.edge.id, undefined, `${name} ${round}: a line runs through the name of ${id}`);
                assert.equal(steps.find((node) => overlap(node.rect, box))?.id, undefined, `${name} ${round}: a shape lies on the name of ${id}`);
                assert.equal(names.slice(i + 1).find(([, other]) => overlap(other, box))?.[0], undefined, `${name} ${round}: another name lies on the name of ${id}`);
            });
            autoLayout(doc, doc.diagrams[0].id, T);
        }
    }
    // the branches of a gateway leave at its corners, a message runs straight across, what waits on a border is left outwards
    const layout = layoutOf(sample('bpmn'));
    const line = (id) => layout.edges.find((edge) => edge.id === id).points;
    const node = (id) => layout.nodes.find((n) => n.id === id).rect;
    assert.deepEqual([line('f4')[0], line('f4').length], [{ x: middle(node('free')).x, y: node('free').y + node('free').h }, 3]);
    assert.ok(line('m1').every((p) => p.x === middle(node('order')).x));
    assert.deepEqual(line('f5')[0], { x: middle(node('late')).x, y: node('late').y + node('late').h });
});

test('SDL and audit diagrams: a drawing for every symbol, the names of small ones outside; their flow keeps to its sides', () => {
    for (const [type, kind, property, outside] of [
        ['sdl', 'sdlStep', 'sdlType', ['procedureReturn', 'stop']],
        ['audit', 'auditStep', 'auditType', ['manualFile', 'tape', 'mergeFile', 'extractFile', 'sort', 'check']],
    ]) {
        const { doc, add } = start(type);
        const ids = rules.variants[kind].values.map((value, i) => [value, add(kind, { name: 'Name', [property]: value }, { y: i * 100 })]);
        const nodes = new Map(layoutOf(doc).nodes.map((node) => [node.id, node]));
        assert.deepEqual(ids.filter(([, id]) => nodes.get(id).labelBounds).map(([value]) => value), outside);
        assert.equal(new Set(ids.map(([value]) => JSON.stringify(notation.elements[kind].drawings[value].ops))).size, ids.length, 'no two look the same');
        // a decision — the one of each diagram — sends its second branch out at the side
        const at = type === 'sdl' ? ['sdlStep', { sdlType: 'decision' }] : ['flowStep', { stepType: 'decision' }];
        const chart = start(type);
        const [ask, yes, no] = [chart.add(at[0], { name: 'Ok?', ...at[1] }), chart.add(kind, { name: 'Yes' }), chart.add(kind, { name: 'No' })];
        const [straight, branch] = [yes, no].map((to) => chart.join('flow', ask, to));
        autoLayout(chart.doc, chart.id, T);
        const layout = layoutOf(chart.doc), r = layout.nodes.find((node) => node.id === ask).rect;
        const line = (id) => layout.edges.find((edge) => edge.id === id).points;
        assert.deepEqual([line(straight).length, line(straight)[0].y, line(branch)[0]], [2, r.y + r.h, { x: r.x + r.w, y: r.y + r.h / 2 }], type);
    }
    assert.deepEqual(['sdl', 'audit', 'flowchart'].map((type) => relationSpecFor('flow', notation, type).sides), ['flow', 'flow', undefined], 'a flowchart is drawn as before');
    // a line meets the wavy edge of a sheet of paper, not the box around it
    const layout = layoutOf(sample('audit')), { rect } = layout.nodes.find((node) => node.id === 'invoices');
    const from = layout.edges.find((edge) => edge.relation.source === 'invoices').points[0];
    assert.ok(from.y < rect.y + rect.h - 5 && from.y > rect.y + rect.h * 0.7);
});

test('processes that nothing joins keep apart; lanes without a pool lie against each other', () => {
    const doc = sample('sdl');
    autoLayout(doc, doc.diagrams[0].id, T);
    const r = rectsOf(doc);
    // the process of a step: what flows lead to and from
    const process = (from) => { const ids = new Set([from]); for (const id of ids) for (const { source, target } of doc.model.relations) { if (source === id) ids.add(target); if (target === id) ids.add(source); } return [...ids]; };
    const [first, second, third] = ['begin', 'idle', 'passing'].map((id) => process(id).map((step) => r[step]));
    const [left, right] = [(list) => Math.min(...list.map((rect) => rect.x)), (list) => Math.max(...list.map((rect) => rect.x + rect.w))];
    assert.ok(right(first) < left(second) && right(second) < left(third) && first.length + second.length + third.length === doc.model.elements.length);

    const { doc: audit, id, add, join } = start('audit');
    const [one, two] = [add('flowLane', { name: 'Accounts' }), add('flowLane', { name: 'Purchasing' }, { x: 400 })];
    const steps = ['keying', 'sort', 'display'].map((auditType) => add('auditStep', { name: auditType, auditType }));
    steps.forEach((step, i) => { assignContainer(audit, step, i < 2 ? one : two); if (i) join('flow', steps[i - 1], step); });
    autoLayout(audit, id, T);
    const a = rectsOf(audit);
    assert.deepEqual([a[one].x + a[one].w, a[one].y, a[one].h], [a[two].x, a[two].y, a[two].h]);
    assert.ok(steps.every((step, i) => inside(a[step], a[i < 2 ? one : two]) && (!i || a[step].y > a[steps[i - 1]].y)) && middle(a[steps[0]]).x === middle(a[steps[1]]).x);
});

test('an event dropped on the border of a task belongs to it when it is one that waits; elsewhere it belongs to its lane', () => {
    const { doc, id, add } = start('bpmn');
    const lane = add('bpmnLane', { name: 'Lane' });
    Object.assign(diagramOf(doc).nodes[0], { x: 0, y: 0, w: 600, h: 300 });
    const task = add('bpmnTask', { name: 'Work' }, { x: 250, y: 140 });          // its corner at 200, 100
    const waits = add('bpmnEvent', { eventType: 'intermediateCatch' }), begins = add('bpmnEvent', { eventType: 'start' });
    const editor = new DiagramEditor({ options: { document: doc, diagramId: id, rules, defaults, notation }, _ensureLayout: () => layoutOf(doc), _measurer: measurer, gridSize: () => 10 });
    const drop = (event, x, y) => { Object.assign(diagramOf(doc).nodes.find((view) => view.ref === event), { x, y }); editor.updateContainment([event]); return containerOf(doc, event); };
    assert.deepEqual([drop(waits, 250, 162), drop(begins, 250, 162), drop(waits, 450, 100), drop(waits, 900, 100)], [task, lane, lane, null]);
});
