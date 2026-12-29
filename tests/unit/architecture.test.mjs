// architecture.test.mjs — the requirement diagram, the C4 diagram and the cloud architecture: what their boxes and lines
// say and allow, what the legend can ask of them (parts under a line, colours by a property, several lines at the top of
// a container, a wrapped label that finds its place, a fixed top, lines that end at a drawing), and their readers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { addDiagram, addElement, addRelation, assignContainer, canConnect, moveNodes, removeItems, setLabelOffset, updateItem } from '../../src/frontend/uml/model/edit.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { autoLayout } from '../../src/frontend/uml/layout/auto-layout.js';
import { textRows } from '../../src/frontend/uml/layout/measure.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { shapeOps } from '../../src/frontend/uml/render/custom-shape.js';
import { importDiagramText, parseDiagramText } from '../../src/frontend/uml/import/index.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { readJson, rules, defaults, notation, measurer, schema } from './helpers.mjs';

const T = { rules, defaults, notation, measurer };
const { shapes } = readJson('src/frontend/stencils/basic.stencil.json');

/** A document with one empty diagram of a type, and short words for what the tests do with it. */
function begin(type) {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { id } = addDiagram(doc, type, { rules, defaults });
    const lay = () => layoutDiagram(doc, id, { notation, rules, measurer });
    return {
        doc, id, lay,
        add: (kind, props = {}, x = 0, y = 0) => addElement(doc, id, kind, { ...T, x, y, props }).id,
        join: (kind, source, target, props = null) => addRelation(doc, id, kind, source, target, { rules, defaults, props }).id,
        may: (kind, source, target) => { const check = canConnect(doc, id, kind, source, target, { rules }); return check.ok || check.reason; },
        node: (ref) => lay().nodes.find((node) => node.id === ref),
        edge: (ref) => lay().edges.find((edge) => edge.id === ref),
        plan: () => buildRenderPlan(lay(), { notation }).ops,
        arrange: () => autoLayout(doc, id, { notation, rules, measurer, grid: 10 }),
        valid: () => { const { valid, issues } = validateDocument(doc, { schema, rules }); assert.ok(valid, JSON.stringify(issues.slice(0, 3))); },
    };
}

const texts = (node) => node.content.lines.map((line) => line.text);
const labelsOf = (edge) => edge.labels.map((label) => label.text);
const middle = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const last = (list) => list[list.length - 1];

/* ───────────────────────── requirement diagram ───────────────────────── */

test('requirement: it shows its kind, its name and, under one line, whatever is known of it — and nothing of what is not', () => {
    const d = begin('requirement');
    const bare = d.add('requirement', { name: 'Quiet' });
    assert.deepEqual(texts(d.node(bare)), ['«requirement»', 'Quiet']);
    assert.ok(!d.node(bare).content.lines.some((line) => line.rule), 'no line above nothing');
    const full = d.add('requirement', { name: 'Quiet at night', requirementType: 'performanceRequirement', requirementId: 'R-7', text: 'Below 30 dB.', risk: 'medium', verifyMethod: 'test' }, 400);
    assert.deepEqual(texts(d.node(full)), ['«performanceRequirement»', 'Quiet at night', 'Id = "R-7"', 'Text = "Below 30 dB."', 'Risk = Medium', 'Verification = Test']);
    const ruled = () => d.node(full).content.lines.filter((line) => line.rule).map((line) => line.text);
    assert.deepEqual(ruled(), ['Id = "R-7"'], 'one line, above the first');
    updateItem(d.doc, full, { requirementId: '', text: '', risk: 'none' });
    assert.deepEqual([texts(d.node(full)).slice(2), ruled()], [['Verification = Test'], ['Verification = Test']], '"not stated" says nothing, and the line stays above what is left');
    // whatever satisfies or verifies a requirement
    const element = d.add('requirementElement', { name: 'Night test', elementType: 'test case', docRef: 'plan 3' }, 800);
    assert.deepEqual(texts(d.node(element)), ['«test case»', 'Night test', 'Doc = plan 3']);
    updateItem(d.doc, element, { elementType: '', docRef: '' });
    assert.deepEqual(texts(d.node(element)), ['«element»', 'Night test']);
    // a long text wraps: the box grows downwards, not sideways
    updateItem(d.doc, full, { text: 'The pump of the infusion stand is not heard from the bed next to it, whatever its speed. '.repeat(4).trim() });
    const { rect, content } = d.node(full);
    assert.ok(rect.w <= 230 && content.lines.length > 8, `${rect.w} wide, ${content.lines.length} lines`);
    d.valid();
});

test('requirement: requirements contain, are derived from and copy each other; elements only satisfy, verify, refine and trace', () => {
    const d = begin('requirement');
    const [whole, part, other] = ['Whole', 'Part', 'Other'].map((name, i) => d.add('requirement', { name }, i * 300));
    const element = d.add('requirementElement', { name: 'Part 12' }, 0, 300);
    for (const kind of ['reqContains', 'reqDerive', 'reqCopy']) assert.deepEqual([d.may(kind, whole, part), d.may(kind, element, part), d.may(kind, whole, element)], [true, 'source-kind', 'target-kind'], kind);
    for (const kind of ['reqSatisfy', 'reqVerify', 'reqRefine']) assert.deepEqual([d.may(kind, element, part), d.may(kind, whole, part), d.may(kind, part, element)], [true, true, 'target-kind'], kind);
    assert.deepEqual([d.may('reqTrace', part, element), d.may('reqTrace', element, element)], [true, 'self']);
    d.join('reqContains', whole, part);
    assert.equal(d.may('reqContains', other, part), 'single-parent', 'a requirement is part of one other');
    assert.equal(d.may('reqContains', part, whole), 'cycle');
});

test('requirement: arranged, what contains and what is satisfied stands above; the lines of containment share one bar at the ⊕', () => {
    const d = begin('requirement');
    const whole = d.add('requirement', { name: 'Whole', text: 'All of it.' });
    // of different heights: their middles, which decide where they stand, are not on one level with their tops
    const parts = ['Short.', 'A text that needs several lines. '.repeat(6).trim(), 'Short again.'].map((text, i) => d.add('requirement', { name: `Part ${i + 1}`, text }));
    const contains = parts.map((part) => d.join('reqContains', whole, part));
    const element = d.add('requirementElement', { name: 'Valve' });
    const satisfy = d.join('reqSatisfy', element, parts[0]);
    d.arrange();
    const at = Object.fromEntries([whole, ...parts, element].map((ref) => [ref, d.node(ref).rect]));
    const foot = at[whole].y + at[whole].h;
    for (const part of parts) assert.ok(at[part].y > foot, 'the containing one is above');
    assert.ok(at[element].y > at[parts[0]].y + at[parts[0]].h, 'and what is satisfied above what satisfies it');
    const lines = contains.map((ref) => d.edge(ref));
    assert.ok(lines.every((edge) => edge.sourceHead === 'circlePlus' && edge.points[0].y === foot && edge.points[0].x === middle(at[whole]).x), 'all leave below, in the middle');
    assert.deepEqual([...new Set(lines.flatMap((edge) => edge.points.slice(1, -1)).map((point) => point.y))], [foot + 35], 'one bar');
    assert.deepEqual([labelsOf(d.edge(satisfy)), d.edge(satisfy).targetHead, d.edge(satisfy).dash.length > 0], [['«satisfy»'], 'open', true]);
    d.valid();
});

/* ───────────────────────── C4 diagram ───────────────────────── */

test('c4: a box says what it is and what it is made with; its colour is that of its kind, grey outside, and the user has the last word', () => {
    const d = begin('c4');
    const page = d.add('c4Container', { name: 'Order page' });
    assert.deepEqual(texts(d.node(page)), ['Order page', '[Container]']);
    updateItem(d.doc, page, { technology: 'TypeScript', description: 'Shows the cakes.' });
    assert.deepEqual(texts(d.node(page)), ['Order page', '[Container: TypeScript]', 'Shows the cakes.']);
    const others = { c4Person: '[Person]', c4System: '[Software System]', c4Component: '[Component]' };
    for (const [i, [kind, what]] of Object.entries(others).entries()) assert.equal(texts(d.node(d.add(kind, { name: 'X' }, 300 * (i + 1))))[1], what);
    const fills = d.lay().nodes.map((node) => node.style.fill);
    assert.equal(new Set(fills).size, 4, 'four kinds, four colours');
    updateItem(d.doc, page, { isExternal: true });
    assert.equal(d.node(page).style.fill, '--cl-bg-secondary');
    updateItem(d.doc, page, { style: { fill: '#ffe0b2' } });
    assert.equal(d.node(page).style.fill, '#ffe0b2');
    d.valid();
});

test('c4: a box that grows with its text keeps the lid of a database and the head of a person as they are', () => {
    const d = begin('c4');
    const store = d.add('c4Container', { name: 'Orders', c4Shape: 'database' });
    const person = d.add('c4Person', { name: 'Baker' }, 400);
    const ellipses = () => d.plan().filter((op) => op.op === 'ellipse').map((op) => op.ry);
    const headOf = (ref) => { const { rect, content } = d.node(ref); return shapeOps(content.definition, rect, {}).find((op) => op.op === 'roundRect').y - rect.y; };
    const before = [d.node(store).rect.h, ellipses(), d.node(person).rect.h, headOf(person)];
    for (const ref of [store, person]) updateItem(d.doc, ref, { description: 'What is said about it takes a good many lines of a box that is not wide. '.repeat(3).trim() });
    const after = [d.node(store).rect.h, ellipses(), d.node(person).rect.h, headOf(person)];
    assert.ok(after[0] > before[0] + 40 && after[2] > before[2] + 40, 'both have grown');
    assert.deepEqual([after[1], after[3]], [before[1], before[3]]);
    for (const ref of [store, person]) {
        const { content, rect } = d.node(ref);
        const { fixedTop } = content.definition;
        assert.ok(content.lines[0].y >= fixedTop && last(content.lines).y + measurer.lineHeight(last(content.lines).font) <= rect.h, 'the text stands below the fixed part');
    }
    // a line from above ends at the head, one from the upper corner at the shoulder and not at the box around both
    const system = d.add('c4System', { name: 'Tills' }, 400, -300);
    const line = d.join('c4Rel', system, person);
    const { rect } = d.node(person);
    assert.deepEqual(last(d.edge(line).points), { x: middle(rect).x, y: rect.y });
    moveNodes(d.doc, d.id, [system], -400, 0);
    assert.ok(last(d.edge(line).points).y > rect.y + 5, 'the empty corner beside the head is crossed');
});

test('c4: a boundary and a deployment node say in a second line what they are, and hold what is inside them', () => {
    const d = begin('c4');
    const boundary = d.add('c4Boundary', { name: 'Cake orders' });
    const node = d.add('c4Node', { name: 'web-01' }, 0, 400);
    assert.deepEqual([texts(d.node(boundary)), texts(d.node(node))], [['Cake orders', '[Software System]'], ['web-01']]);
    updateItem(d.doc, node, { technology: 'Debian 12' });
    const [name, what] = d.node(node).content.lines;
    assert.deepEqual([name.align, what.align, what.text], ['left', 'left', '[Debian 12]']);
    assert.ok(what.y >= name.y + measurer.lineHeight(name.font), 'one below the other');
    assert.deepEqual([!!d.node(boundary).content.dash, !!d.node(node).content.dash], [true, false]);
    // arranged, what is inside begins below both lines and stays inside
    const inside = d.add('c4Container', { name: 'Order page' });
    assignContainer(d.doc, inside, boundary);
    assignContainer(d.doc, boundary, node);
    d.join('c4Rel', d.add('c4Person', { name: 'Customer' }), inside, { name: 'Picks a cake' });
    d.arrange();
    const [outer, box, held] = [node, boundary, inside].map((ref) => d.node(ref));
    for (const [around, within] of [[outer, box], [box, held]]) {
        assert.ok(within.rect.y >= around.rect.y + around.content.headerH && within.rect.x >= around.rect.x
            && within.rect.x + within.rect.w <= around.rect.x + around.rect.w && within.rect.y + within.rect.h <= around.rect.y + around.rect.h);
    }
    d.valid();
});

test('c4: the label of a relationship is its text and the technology, wrapped, and it keeps clear of the boxes on its way', () => {
    const d = begin('c4');
    const [page, service] = [d.add('c4Container', { name: 'Page' }), d.add('c4Container', { name: 'Service' }, 0, 400)];
    const line = d.join('c4Rel', page, service, { name: 'Sends the orders of the day and asks for the free times to', technology: 'JSON over HTTPS' });
    const rows = labelsOf(d.edge(line));
    assert.ok(rows.length >= 3 && last(rows) === '[JSON over HTTPS]', rows.join(' | '));
    assert.equal(rows.slice(0, -1).join(' '), 'Sends the orders of the day and asks for the free times to');
    assert.ok(d.edge(line).labels.every((label) => label.bounds.w <= 140));
    assert.deepEqual([d.edge(line).sourceHead, d.edge(line).targetHead], ['none', 'filledTriangle']);
    updateItem(d.doc, line, { isBidirectional: true });
    assert.deepEqual([d.edge(line).sourceHead, d.edge(line).targetHead], ['filledTriangle', 'filledTriangle']);
    // nothing in its way: beside the middle of the line, on its right
    const centre = d.edge(line).points.reduce((sum, point) => sum + point.y / 2, 0);
    const box = () => d.edge(line).labels.map((label) => label.bounds);
    const [top, foot] = [Math.min(...box().map((r) => r.y)), Math.max(...box().map((r) => r.y + r.h))];
    assert.ok(Math.abs((top + foot) / 2 - centre) < 2 && box().every((r) => r.x > middle(d.node(page).rect).x));
    // a box beside the middle: the label makes way, and is still moved by as much as the user moves it
    const other = d.add('c4System', { name: 'Bank' }, 100, 200);
    assert.ok(!box().some((r) => overlap(r, d.node(other).rect)), 'clear of the box');
    const [x, y] = [box()[0].x, box()[0].y];
    setLabelOffset(d.doc, d.id, line, 'name', { dx: 12, dy: -7 });
    assert.deepEqual([Math.round(box()[0].x - x), Math.round(box()[0].y - y)], [12, -7]);
    d.valid();
});

test('c4: arranged, whoever starts stands above, also when something leads back to them; arranging again changes nothing', () => {
    const d = begin('c4');
    const boundary = d.add('c4Boundary', { name: 'Ward screens' });
    const [mail, app, nurse] = [d.add('c4System', { name: 'Mail' }), d.add('c4Container', { name: 'Bedside app' }), d.add('c4Person', { name: 'Nurse' })];
    assignContainer(d.doc, app, boundary);
    for (const [source, target] of [[nurse, app], [app, mail], [mail, nurse]]) d.join('c4Rel', source, target);
    for (let times = 0; times < 2; times += 1) {
        assert.equal(d.arrange(), times === 0);
        const tops = [nurse, boundary, mail].map((ref) => d.node(ref).rect.y);
        assert.ok(tops[0] < tops[1] && tops[1] < tops[2], tops.join(', '));
    }
});

/* ───────────────────────── cloud architecture ───────────────────────── */

test('architecture: every service has its own drawing, all of one height, and a line reaches it although its name is wider', () => {
    const d = begin('architecture');
    const { drawings } = notation.elements.cloudService;
    const types = schema.$defs.element.properties.serviceType.enum || schema.$defs[schema.$defs.element.properties.serviceType.$ref.split('/').pop()].enum;
    assert.deepEqual([...types].sort(), Object.keys(drawings).sort());
    assert.equal(new Set(Object.values(drawings).map((drawing) => JSON.stringify(drawing.ops))).size, types.length);
    assert.ok(Object.values(drawings).every((drawing) => drawing.h === 52 && [32, 52, 72].includes(drawing.w)), 'their middles are in line on the grid');
    const [left, right] = [d.add('cloudService', { name: 'A name that is much wider than the icon' }), d.add('cloudService', { name: 'Books and loans', serviceType: 'database' }, 400)];
    const line = d.join('netLink', left, right);
    const [a, b] = [left, right].map((ref) => d.node(ref));
    assert.ok(a.labelBounds.w > a.rect.w && a.labelBounds.y >= a.rect.y + a.rect.h, 'the name is below, and wider');
    const level = middle(a.rect).y;
    assert.deepEqual(d.edge(line).points, [{ x: a.rect.x + a.rect.w, y: level }, { x: b.rect.x, y: level }]);
    // from below it ends under the name, not in it
    const below = d.add('cloudService', { name: 'Backup', serviceType: 'disk' }, 0, 300);
    const up = d.join('netLink', below, left);
    assert.ok(last(d.edge(up).points).y >= a.labelBounds.y + a.labelBounds.h);
    d.valid();
});

test('architecture: a network line joins services, dots and boundaries, and still does in a network diagram what it did', () => {
    const d = begin('architecture');
    const group = d.add('boundary', { name: 'Private network' });
    const dot = d.add('cloudJunction');
    const [one, two, three] = ['One', 'Two', 'Three'].map((name) => d.add('cloudService', { name, serviceType: 'container' }));
    assert.deepEqual([d.may('netLink', one, dot), d.may('netLink', dot, two), d.may('netLink', group, one), d.may('netLink', one, one)], [true, true, true, 'self']);
    for (const ref of [one, two, three]) d.join('netLink', ...(ref === one ? [ref, dot] : [dot, ref]));
    for (const ref of [one, two, three, dot]) assignContainer(d.doc, ref, group);
    d.arrange();
    const { rect } = d.node(dot);
    assert.deepEqual([rect.w, rect.h, d.node(dot).labelBounds ?? null], [12, 12, null], 'a dot without a name');
    assert.equal(middle(rect).y, middle(d.node(one).rect).y, 'in line with what is joined to it');
    assert.ok(d.node(one).rect.x < rect.x && rect.x < d.node(two).rect.x, 'from left to right');
    d.valid();
    const net = begin('network');
    const [a, b, zone] = [net.add('netDevice', { name: 'A' }), net.add('netDevice', { name: 'B' }, 300), net.add('boundary', { name: 'Zone' }, 0, 300)];
    assert.deepEqual([net.may('netLink', a, b), net.may('netLink', a, zone)], [true, true]);
});

/* ───────────────────────── what the legend can ask for ───────────────────────── */

test('the lines of a legend: one line per part above the first of it that is shown, and what to say without a value', () => {
    const entries = [{ field: 'name' }, { pattern: '«{kind}»', otherwise: '«thing»' }, { field: 'a', rule: 'more' }, { field: 'b', rule: 'more' }, { field: 'c', rule: true }];
    const rows = (element) => textRows(element, entries, { notation, measurer, base: 13 }).map((row) => `${row.rule ? '— ' : ''}${row.text}`);
    assert.deepEqual(rows({ name: 'N', kind: 'k', a: '1', b: '2', c: '3' }), ['N', '«k»', '— 1', '2', '— 3']);
    assert.deepEqual(rows({ name: 'N', b: '2' }), ['N', '«thing»', '— 2']);
});

test('the tables are checked: a line of a container or a label, and a setting that asks a yes / no property, name one that exists', () => {
    const wrong = structuredClone(notation);
    wrong.elements.c4Node.lines[1].pattern = '[{technologie}]';
    wrong.relations.c4Rel.lines[0].field = 'nam';
    wrong.relations.c4Rel.bothWaysBy = 'technology';
    wrong.elements.c4System.styleBy = { external: {} };
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    const errors = validateTables({ schema, rules, notation: wrong, defaults }).join('\n');
    for (const part of ['"c4Node" shows "technologie"', '"c4Rel" shows "nam"', '"c4Rel" is drawn by "technology"', '"c4System" is drawn by "external"']) assert.ok(errors.includes(part), `${part}: ${errors}`);
});

/* ───────────────────────── the readers ───────────────────────── */

/** The one diagram of a text: the document it makes, words to look into it, and what was not understood. */
function read(...lines) {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { diagrams: [diagram] } = importDiagramText(doc, lines.join('\n'), { ...T, shapes });
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.ok(valid, JSON.stringify(issues.slice(0, 3)));
    const elements = new Map(doc.model.elements.map((element) => [element.id, element]));
    const of = (name) => doc.model.elements.find((element) => element.name === name);
    return {
        doc, of, type: diagram.type, name: last(doc.diagrams).name,
        issues: diagram.issues.map(({ code, line }) => `${code} ${line}`),
        lines: doc.model.relations.map((r) => `${elements.get(r.source).name} ${r.kind} ${elements.get(r.target).name}`),
        inside: (name) => (of(name).members || []).map((ref) => elements.get(ref).name),
    };
}

test('Mermaid requirementDiagram: what is said of each, relations written either way round, names in quotes; what is only looks is skipped', () => {
    const r = read(
        'requirementDiagram', 'direction LR', 'classDef urgent fill:#f96',
        'requirement lift {', 'id: 1', 'text: The lift takes a bed<br/>and two nurses.', 'risk: High', 'verifymethod: Test', '}',
        'FunctionalRequirement "the doors":::urgent {', 'id: "1.1"', 'verifyMethod: guess', '}',
        'element drive {', 'type: "test case"', 'docRef: drawings/7', '}',
        'lift - contains -> "the doors"', '"the doors" <- satisfies - drive', 'survey - verifies -> lift', 'drive - copies -> lift', 'style lift fill:#fff', 'not a line');
    assert.equal(r.type, 'requirement');
    const { requirementId, text, risk, verifyMethod } = r.of('lift');
    assert.deepEqual({ requirementId, text, risk, verifyMethod }, { requirementId: '1', text: 'The lift takes a bed\nand two nurses.', risk: 'high', verifyMethod: 'test' });
    assert.deepEqual([r.of('the doors').requirementType, r.of('the doors').requirementId, r.of('drive').elementType, r.of('drive').docRef], ['functionalRequirement', '1.1', 'test case', 'drawings/7']);
    assert.equal(r.of('survey').kind, 'requirementElement', 'what verifies something and is not declared is an element');
    assert.deepEqual(r.lines, ['lift reqContains the doors', 'drive reqSatisfy the doors', 'survey reqVerify lift', 'drive reqTrace lift']);
    assert.deepEqual(r.issues, ['unparsed 12', 'unparsed 23', 'unsupported 21'], 'a way to verify there is not, a line of nothing, and a copy an element cannot be');
});

const LENDING = [
    'Person(reader, "Reader", "Borrows books.")',
    'System_Boundary(lending, "Lending") {',
    'Container(api, "API", "C#", $descr="Knows, who has what")',
    'ContainerDb(books, "Books", "SQLite")',
    'Container_Boundary(inner, "Reminders") {', 'ComponentQueue(queue, "Letters")', '}', '}',
    'System_Ext(post, "Post")',
    'Rel(reader, api, "Asks", "HTTPS")', 'Rel_Back(api, books, "Fills")', 'BiRel_R(api, queue, "Keeps in step with")', 'Rel(api, post, "Sends with")',
    'UpdateLayoutConfig($c4ShapeInRow="3")', 'Lay_D(reader, post)',
];

test('C4: the macros say the same in Mermaid and in PlantUML', () => {
    const c4 = read('C4Container', 'title Lending books', ...LENDING);
    const { name, type, lines, issues } = c4;
    assert.deepEqual({ name, type, issues }, { name: 'Lending books', type: 'c4', issues: [] });
    assert.deepEqual(['Reader', 'API', 'Books', 'Letters', 'Post', 'Lending'].map((key) => c4.of(key).kind), ['c4Person', 'c4Container', 'c4Container', 'c4Component', 'c4System', 'c4Boundary']);
    assert.deepEqual([c4.of('API').technology, c4.of('API').description, c4.of('Books').c4Shape, c4.of('Letters').c4Shape, c4.of('Post').isExternal, c4.of('Reader').description], ['C#', 'Knows, who has what', 'database', 'queue', true, 'Borrows books.']);
    assert.deepEqual([c4.inside('Lending'), c4.inside('Reminders'), c4.of('Lending').boundaryType, c4.of('Reminders').boundaryType], [['API', 'Books', 'Reminders'], ['Letters'], 'Software System', 'Container']);
    assert.deepEqual(lines, ['Reader c4Rel API', 'Books c4Rel API', 'API c4Rel Letters', 'API c4Rel Post']);
    const [asks, , step] = c4.doc.model.relations;
    assert.deepEqual([asks.name, asks.technology, asks.isBidirectional ?? false, step.isBidirectional], ['Asks', 'HTTPS', false, true]);
    const uml = read('@startuml', '!include <C4/C4_Container>', 'title Lending books', 'LAYOUT_WITH_LEGEND()', ...LENDING, 'SHOW_LEGEND()', '@enduml');
    assert.deepEqual([uml.name, uml.type, uml.lines, uml.issues], [name, type, lines, issues]);
    const said = (r) => r.doc.model.elements.map(({ id, members, ...rest }) => rest);
    assert.deepEqual(said(uml), said(c4));
});

test('C4: deployment nodes, numbered relationships, and what is not understood', () => {
    const r = read('C4Deployment', 'Deployment_Node(room, "Server room", "Two racks") {', 'Node_L(box, "web-01", "Debian")', '{', 'Container(site, "Site")', '}', '}', 'Rel(site, elsewhere, "Asks")', 'Circle(a, "b")', '}');
    assert.deepEqual([r.of('Server room').technology, r.inside('Server room'), r.inside('web-01'), r.of('elsewhere').kind], ['Two racks', ['web-01'], ['Site'], 'c4System']);
    assert.deepEqual(r.issues, ['unparsed 9', 'unparsed 10']);
    const steps = read('C4Dynamic', 'Component(a, "A")', 'Component(b, "B")', 'Rel(a, b, "Asks")', 'RelIndex(7, b, a, "Answers", "JSON")');
    assert.deepEqual(steps.doc.model.relations.map((relation) => relation.name), ['1: Asks', '7: Answers']);
});

test('C4 in PlantUML: what stands beside the macros is read as well', () => {
    const r = read(
        '@startuml', '!include <C4/C4_Dynamic>', 'System_Boundary(shop, "Shop")', '{', 'Container(api, "API", "C#")', 'database "Orders" as db <<PostgreSQL>>', 'queue Mail', 'package Inner {', '[Worker]', '}', '}',
        'cloud "Internet" as net', 'actor "Guest" as guest <<visitor>>', 'node "Server" as box <<Linux>> {', 'component Agent', '}', 'folder Papers {', 'rectangle Stock', '}',
        'Rel(api, db, "Reads", "SQL")', 'guest --> api : opens', 'BiRel(api, net, "Publishes", "HTTPS")', 'api <--> Mail', 'api -[hidden]- Mail', 'later <-- Worker : asks',
        'note right of api : the only way in', 'note "Kept for\\nten years" as N1', 'N1 .. db', '}', 'Circle(a)', '@enduml');
    const of = (name) => { const { kind, technology, description, boundaryType, c4Shape } = r.of(name); return [kind, technology ?? description ?? boundaryType ?? '', c4Shape ?? ''].filter(Boolean).join(' '); };
    assert.equal(r.type, 'c4');
    assert.deepEqual(['API', 'Orders', 'Mail', 'Inner', 'Worker', 'Internet', 'Guest', 'Server', 'Agent', 'Papers', 'Stock', 'later'].map(of), [
        'c4Container C#', 'c4Container PostgreSQL database', 'c4Container queue', 'c4Boundary', 'c4Component', 'shape', 'c4Person visitor', 'c4Node Linux', 'c4Component', 'c4Boundary folder', 'c4System', 'c4System',
    ]);
    assert.deepEqual([r.inside('Shop'), r.inside('Inner'), r.inside('Server'), r.inside('Papers')], [['API', 'Orders', 'Mail', 'Inner'], ['Worker'], ['Agent'], ['Stock']]);
    assert.deepEqual(r.doc.model.relations.filter((x) => x.kind !== 'anchor').map(({ kind, name = '', technology = '', isBidirectional = false }) => [kind, name, technology, isBidirectional]), [
        ['c4Rel', '1: Reads', 'SQL', false], ['c4Rel', 'opens', '', false], ['connector', '2: Publishes [HTTPS]', '', false], ['c4Rel', '', '', true], ['c4Rel', 'asks', '', false],
    ], 'the steps are those of the macros; a picture of the library has a plain line');
    assert.deepEqual([r.lines[4], r.doc.model.elements.filter(({ kind }) => kind === 'note').map(({ text }) => text)], ['Worker c4Rel later', ['the only way in', 'Kept for\nten years']]);
    assert.deepEqual(r.issues, ['unparsed 29', 'unparsed 30']);
});

test('Mermaid architecture: groups, services by the words of their icons, junctions; the sides say what stands before what', () => {
    const r = read(
        'architecture-beta', 'group cloud(cloud)[Weather cloud]', 'group inner(server)[Inner network] in cloud',
        'service hub(mdi:message-queue)[Hub] in cloud', 'service fn(logos:aws-lambda)[Checks] in cloud', 'service db(database)[Readings] in inner', 'service box(acme:x)[Box]', 'junction mid in inner',
        'fn:L <-- R:hub', 'fn:R -[stores]- L:mid', 'db:L -- R:mid', 'box{group}:R --> L:db{group}', 'align row hub fn', 'db:X -- L:box', 'service lost(server)[Lost] in box');
    assert.equal(r.type, 'architecture');
    assert.deepEqual(['Hub', 'Checks', 'Readings', 'Box'].map((name) => r.of(name).serviceType), ['queue', 'function', 'database', 'server']);
    assert.deepEqual([r.inside('Weather cloud').sort(), r.inside('Inner network').length], [['Checks', 'Hub', 'Inner network'], 2]);
    const [first, second, third, fourth] = r.doc.model.relations;
    assert.deepEqual([r.lines[0], first.targetHead ?? 'none', first.sourceHead ?? 'none'], ['Hub netLink Checks', 'filledTriangle', 'none'], 'the one on the left comes first, with the arrowhead where it was');
    assert.deepEqual([second.name, r.lines[3], fourth.targetHead], ['stores', 'Box netLink Inner network', 'filledTriangle'], '{group} is the group the service is in; without one the service');
    assert.equal(third.target, r.of('Readings').id, 'a line that leaves on the left comes from there');
    assert.deepEqual(r.issues, ['unparsed 14', 'unparsed 15'], 'a side there is not, and a service in a service');
    // a diagram whose lines run down is arranged downwards
    assert.equal(parseDiagramText('architecture-beta\nservice a(server)[A]\nservice b(server)[B]\na:B -- T:b', { path: 'x.mmd' })[0].ir.direction, 'TB');
});

test('the readers go on after a line that is cut off or never closed, and take what they can', () => {
    for (const [type, ...lines] of [
        ['requirement', 'requirementDiagram', 'requirement a {', 'id: 1', 'requirement b {', 'id: 2', '}', '}'],
        ['c4', 'C4Context', 'System_Boundary(a, "A") {', 'System(b, "B"', 'System(c, "C, D")', 'Rel(c, a'],
        ['architecture', 'architecture', 'group a[A', 'service b(server)[B] in nowhere', 'b:R -- L:c'],
    ]) {
        const r = read(...lines);
        assert.equal(r.type, type);
        assert.ok(r.issues.length > 0 && r.doc.model.elements.length > 0, `${type}: ${r.issues}`);
    }
    // removing what everything hangs on leaves a valid document
    const { doc } = read('C4Container', ...LENDING);
    removeItems(doc, doc.model.elements.filter((element) => element.kind === 'c4Boundary').map((element) => element.id));
    assert.ok(validateDocument(doc, { schema, rules }).valid);
});
