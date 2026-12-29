// business-maps.test.mjs — matrix, quadrant chart, Wardley map and Cynefin framework: what a place on them says, how it
// is drawn, and what is read of a Mermaid quadrantChart, wardley and cynefin. (What holds for every diagram that lays
// itself out is in charts.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { canConnect } from '../../src/frontend/uml/model/edit.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { overlap, touches, runsThrough } from '../../src/frontend/uml/layout/charts/labels.js';
import { parseDiagramText, importDiagramText } from '../../src/frontend/uml/import/index.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { rules, defaults, notation, measurer, schema, sample } from './helpers.mjs';

/** A document with one diagram that shows these elements and relations. */
function documentOf(type, elements, { chart, relations = [] } = {}) {
    const doc = createEmptyDocument({ diagramType: type });
    doc.model.elements = elements;
    doc.model.relations = relations;
    Object.assign(doc.diagrams[0], { nodes: elements.map(({ id }) => ({ ref: id, x: 0, y: 0 })), edges: relations.map(({ id }) => ({ ref: id })), ...(chart ? { chart } : {}) });
    return doc;
}
const isValid = (doc) => validateDocument(doc, { schema, rules }).valid;
const layoutOf = (doc) => layoutDiagram(doc, doc.diagrams[0].id, { notation, rules, measurer }).chart;
function draw(...args) {
    const doc = documentOf(...args);
    assert.ok(isValid(doc), JSON.stringify(validateDocument(doc, { schema, rules }).issues.slice(0, 3)));
    return layoutOf(doc);
}
const middleOf = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });
const centre = (chart, id) => middleOf(chart.parts.get(id).rect);
const near = (a, b, by = 0.01) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) <= by, `${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
const texts = (ops) => ops.filter((op) => op.op === 'text').map((op) => op.text);
/** The same "random" numbers in every run. */
function dice(seed = 7) { let at = seed; return () => { at = (at * 1664525 + 1013904223) >>> 0; return at / 2 ** 32; }; }

/* ───────────────────────── matrix ───────────────────────── */

const cell = (id, name, ...members) => ({ id, kind: 'matrixCell', name, members });
const bullets = (...ids) => ids.map((id) => ({ id, kind: 'matrixItem', name: id }));

test('matrix: cells fill a grid row by row, a row is as high as its fullest cell; a drop says the cell and the place in it', () => {
    const chart = draw('matrix', [
        cell('S', 'Strengths', 'a', 'b', 'c', 'd', 'e', 'f'), cell('W', 'Weaknesses', 'g'), cell('O', 'Opportunities'), cell('T', 'Threats'), ...bullets('a', 'b', 'c', 'd', 'e', 'f', 'g'),
    ]);
    const [S, W, O, T] = ['S', 'W', 'O', 'T'].map((id) => chart.parts.get(id).rect);
    assert.deepEqual([S.y, O.y, S.x, W.x], [W.y, T.y, O.x, T.x]);
    assert.ok(S.x < W.x && S.y < O.y && S.h === W.h && S.h > O.h);
    const item = (id, point) => chart.place(point, { kind: 'matrixItem', id });
    assert.deepEqual(item('c', centre(chart, 'c')), { container: 'S', before: 'd' }, 'where it is, nothing changes');
    assert.deepEqual(item('c', { x: W.x + 9, y: W.y + 9 }), { container: 'W', before: 'g' });
    assert.deepEqual(item(null, middleOf(T)), { container: 'T', before: null }, 'a new one, into an empty cell');
    assert.deepEqual(item('g', { x: -999, y: 9999 }), { container: 'O', before: null }, 'beside the matrix: the nearest cell');
    const ofCell = (id, point) => chart.place(point, { kind: 'matrixCell', id });
    assert.deepEqual([ofCell('T', middleOf(S)), ofCell('S', middleOf(T)), ofCell('S', middleOf(S))], [{ container: null, before: 'S' }, { container: null, before: null }, { container: null, before: 'W' }]);
    // the arrow keys: along a list, into the next cell, over the grid
    assert.deepEqual([chart.nudge('b', 0, -1), chart.nudge('f', 0, 1), chart.nudge('g', -1, 0), chart.nudge('T', -1, 0), chart.nudge('T', 0, 1)],
        [{ container: 'S', before: 'a' }, null, { container: 'S', before: 'a' }, { container: null, before: 'O' }, null]);
});

test('matrix: as many columns as are asked for, with titles above and beside them; "-" leaves one out', () => {
    const cells = ['A', 'B', 'C', 'D'].map((id) => cell(id, id));
    const plain = draw('matrix', cells);
    const chart = draw('matrix', cells, { chart: { matrixColumns: 3, columnTitles: ['Now', '-', 'Later'], rowTitles: ['At home', 'Abroad'] } });
    const rect = (id) => chart.parts.get(id).rect;
    assert.deepEqual([rect('A').y === rect('C').y, rect('D').x === rect('A').x, rect('D').y > rect('A').y], [true, true, true]);
    assert.deepEqual(texts(chart.back), ['Now', 'Later', 'At home', 'Abroad']);
    const title = Object.fromEntries(chart.back.map((op) => [op.text, op]));
    assert.ok(title.Later.x > rect('C').x && title.Later.x < rect('C').x + rect('C').w && title.Later.y < rect('C').y, 'above its column');
    assert.ok(title.Abroad.x <= rect('D').x && title.Abroad.y > rect('D').y, 'left of its row');
    assert.ok(rect('A').x > plain.parts.get('A').rect.x && plain.back.length === 0, 'and takes no room when there is none');
});

/* ───────────────────────── quadrant chart ───────────────────────── */

const point = (id, across, upward, more = {}) => ({ id, kind: 'quadrantPoint', name: id, ...(across === undefined ? {} : { across, upward }), ...more });

test('quadrant chart: two numbers are a place, and a place is two numbers', () => {
    const chart = draw('quadrant', [point('low', 0, 0), point('high', 1, 1), point('quarter', 0.25, 0.75), point('unsaid')], { chart: { quadrantNames: ['One', '-', 'Three', 'Four'], xLow: 'left', yHigh: 'top' } });
    const [low, high] = [centre(chart, 'low'), centre(chart, 'high')];
    assert.ok(low.x < high.x && low.y > high.y, 'across goes to the right, upward up');
    near(centre(chart, 'unsaid'), { x: (low.x + high.x) / 2, y: (low.y + high.y) / 2 });
    assert.deepEqual(chart.place(centre(chart, 'quarter')), { props: { across: 0.25, upward: 0.75 } });
    assert.deepEqual(chart.place({ x: low.x - 50, y: high.y + (low.y - high.y) / 3 }), { props: { across: 0, upward: 0.667 } }, 'beside the square is at its edge');
    assert.deepEqual([chart.nudge('quarter', 1, 0), chart.nudge('quarter', 0, -1), chart.nudge('high', 1, 0)], [{ props: { across: 0.26, upward: 0.75 } }, { props: { across: 0.25, upward: 0.76 } }, null]);
    // the names of the fields go round from the top right one
    const written = Object.fromEntries(chart.back.filter((op) => op.op === 'text').map((op) => [op.text, op]));
    assert.deepEqual(Object.keys(written).sort(), ['Four', 'One', 'Three', 'left', 'top']);
    const mid = centre(chart, 'unsaid');
    assert.ok(written.One.x > mid.x && written.One.y < mid.y && written.Three.x < mid.x && written.Three.y > mid.y && written.Four.x > mid.x && written.Four.y > mid.y);
});

test('quadrant chart: a bubble goes by the area, the larger ones lie behind; the value is written when it is asked for', () => {
    const points = [point('large', 0.3, 0.3, { value: 400 }), point('small', 0.7, 0.3, { value: 100 }), point('dot', 0.5, 0.8)];
    const chart = draw('quadrant', points);
    const [large, small, dot] = ['large', 'small', 'dot'].map((id) => chart.parts.get(id));
    assert.equal(large.rect.w / small.rect.w, 2, 'four times the value, twice as wide');
    assert.deepEqual([large.behind, small.behind, !!dot.behind], [true, true, false]);
    assert.deepEqual([texts(large.ops), texts(small.ops)], [['large'], ['small']]);
    const valued = draw('quadrant', points, { chart: { values: true } });
    assert.deepEqual([texts(valued.parts.get('large').ops).join(' '), texts(valued.parts.get('dot').ops).join(' ')], ['large (400)', 'dot']);
});

test('names on a plane: however many points there are and however close, no name lies on another one or on a point', () => {
    const roll = dice();
    const anywhere = Array.from({ length: 90 }, (_, i) => point(`t${i}`, roll(), roll(), { name: `Thing ${i}` }));
    const crowded = Array.from({ length: 14 }, (_, i) => point(`t${i}`, 0.5 + roll() * 0.04, 0.5 + roll() * 0.04, { name: `Close together ${i}` }));
    for (const points of [anywhere, crowded]) {
        const parts = [...draw('quadrant', points).parts].map(([id, part]) => ({ id, name: part.label, ...middleOf(part.rect), r: part.rect.w / 2 }));
        for (const [i, a] of parts.entries()) {
            for (const b of parts.slice(i + 1)) assert.ok(!overlap(a.name, b.name), `${a.id} / ${b.id}`);
            for (const b of parts) if (a !== b) assert.ok(!touches(a.name, b, 0), `${a.id} on the point of ${b.id}`);
        }
    }
});

/* ───────────────────────── Wardley map ───────────────────────── */

const part = (id, visibility, evolution, more = {}) => ({ id, kind: 'wardleyComponent', name: id, visibility, evolution, ...more });
const needs = (id, source, target, more = {}) => ({ id, kind: 'wardleyLink', source, target, ...more });

test('Wardley map: visibility upwards, evolution to the right; the marks that are used are explained below, and only those', () => {
    const user = part('User', 0.95, 0.5, { wardleyType: 'anchor' });
    const plain = draw('wardley', [user, part('Shop', 0.6, 0.5), part('Power', 0.1, 0.9)]);
    const axes = ['Genesis', 'Custom built', 'Product', 'Commodity', 'Visibility', 'Evolution'];
    assert.deepEqual(texts(plain.back), axes);
    assert.ok(centre(plain, 'Shop').y < centre(plain, 'Power').y && centre(plain, 'Shop').x < centre(plain, 'Power').x);
    assert.deepEqual(plain.place(centre(plain, 'Power')), { props: { evolution: 0.9, visibility: 0.1 } });
    assert.deepEqual(plain.nudge('Shop', 1, 1), { props: { evolution: 0.51, visibility: 0.59 } });
    assert.deepEqual([plain.parts.get('User').ops.map((op) => op.op), plain.parts.get('Shop').ops.map((op) => op.op)], [['text'], ['ellipse', 'text']], 'an anchor is its name');

    const marked = draw('wardley', [user, part('Shop', 0.6, 0.5, { sourcing: 'build', hasInertia: true, evolvesTo: 0.8 }), part('Power', 0.1, 0.9, { sourcing: 'outsource' })], { chart: { phaseNames: ['Early', '-', 'Late'] } });
    assert.deepEqual(texts(marked.back), ['Early', 'Late', 'Visibility', 'Evolution', 'Build', 'Outsource', 'Inertia', 'Evolves to']);
    const arrow = marked.parts.get('Shop').ops.find((op) => op.op === 'line');
    assert.ok(arrow.y1 === arrow.y2 && arrow.x2 > arrow.x1 + 50 && arrow.x2 < centre(marked, 'Power').x, 'to the place it moves to, at the same height');
});

test('Wardley map: what something needs is a line, a flow an arrow; its name stands on it and not on a component', () => {
    const chart = draw('wardley', [part('Shop', 0.9, 0.2), part('Bread', 0.5, 0.5), part('Oven', 0.1, 0.9)], {
        relations: [needs('a', 'Shop', 'Bread'), needs('b', 'Bread', 'Oven', { linkKind: 'flow', name: 'heat' }), needs('c', 'Oven', 'Oven')],
    });
    assert.deepEqual([chart.links.get('a').ops.length, chart.links.get('b').ops.length, chart.links.get('c')], [1, 2, null]);
    const [from, to] = chart.links.get('b').points;
    assert.ok(Math.hypot(from.x - centre(chart, 'Bread').x, from.y - centre(chart, 'Bread').y) > 5 && Math.hypot(to.x - centre(chart, 'Oven').x, to.y - centre(chart, 'Oven').y) > 5, 'from edge to edge');
    assert.deepEqual(texts(chart.front), ['heat']);
    const box = chart.front.find((op) => op.op === 'rect');
    assert.ok(runsThrough([from, to], box) && ['Bread', 'Oven'].every((id) => !overlap(box, chart.parts.get(id).rect) && !overlap(box, chart.parts.get(id).label)));
});

/* ───────────────────────── Cynefin framework ───────────────────────── */

const situation = (id, domain, name = id) => ({ id, kind: 'cynefinItem', name, ...(domain ? { domain } : {}) });

test('Cynefin: five domains, four of them around the one where nobody knows yet; a drop says which', () => {
    const chart = draw('cynefin', [situation('a', 'complex'), situation('b', 'complex'), situation('c', 'clear'), situation('d')]);
    const { x, y, w, h } = chart.bounds;
    const at = (fx, fy) => chart.place({ x: x + w * fx, y: y + h * fy }, { kind: 'cynefinItem' }).props.domain;
    assert.deepEqual([at(0.1, 0.1), at(0.9, 0.1), at(0.1, 0.9), at(0.9, 0.9), at(-1, 0.1)], ['complex', 'complicated', 'chaotic', 'clear', 'complex']);
    assert.deepEqual(chart.place(centre(chart, 'd'), { id: 'd' }), { props: { domain: 'confusion' }, before: null }, 'what says nothing stands in the middle');
    assert.deepEqual(chart.place(centre(chart, 'a'), { id: 'a' }), { props: { domain: 'complex' }, before: 'b' });
    assert.deepEqual([chart.nudge('a', 1, 0), chart.nudge('b', 0, 1), chart.nudge('c', 0, 1), chart.nudge('d', 1, -1)],
        [{ props: { domain: 'complicated' }, before: null }, { props: { domain: 'chaotic' }, before: null }, null, { props: { domain: 'complicated' }, before: null }]);
    assert.deepEqual(texts(chart.back).slice(0, 2), ['Complex', 'probe – sense – respond']);
});

test('Cynefin: a domain grows with its cards; none lies on another, none reaches out of its domain, and no move runs through one', () => {
    const domains = ['complex', 'complicated', 'clear', 'chaotic', 'confusion'];
    const roll = dice(3);
    const cards = Array.from({ length: 45 }, (_, i) => situation(`c${i}`, domains[i < 20 ? 0 : i % 5], `Something that has ${'a rather long name '.repeat(1 + Math.floor(roll() * 3))}`));
    const chart = draw('cynefin', cards);
    const placed = cards.map(({ id, domain }) => ({ id, domain, rect: chart.parts.get(id).rect }));
    for (const [i, one] of placed.entries()) {
        for (const other of placed.slice(i + 1)) assert.ok(!overlap(one.rect, other.rect), `${one.id} / ${other.id}`);
        const { x, y, w, h } = one.rect;
        for (const corner of [{ x, y }, { x: x + w, y }, { x, y: y + h }, { x: x + w, y: y + h }]) assert.equal(chart.place(corner, { id: one.id }).props.domain, one.domain, `a corner of ${one.id}`);
    }
    // the moves of the sample, and one between two cards that have others between them
    const doc = sample('cynefin');
    const moved = layoutDiagram(doc, doc.diagrams[0].id, { notation, rules, measurer }).chart;
    const between = draw('cynefin', ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => situation(id, 'complex')), { relations: [{ id: 'm', kind: 'cynefinMove', source: 'a', target: 'f', name: 'later' }] });
    for (const [plan, relations] of [[moved, doc.model.relations], [between, [{ id: 'm', source: 'a', target: 'f' }]]]) {
        for (const { id, source, target } of relations) {
            const { points } = plan.links.get(id);
            for (const [other, { rect }] of plan.parts) if (other !== source && other !== target) for (let i = 1; i < points.length; i += 1) assert.ok(!runsThrough([points[i - 1], points[i]], rect), `${id} through ${other}`);
        }
    }
});

/* ───────────────────────── what is allowed ───────────────────────── */

test('links join components, moves join situations, numbers go from 0 to 1, and a domain is one of the five', () => {
    const map = documentOf('wardley', [part('Shop', 0.9, 0.2), part('Oven', 0.1, 0.9), { id: 'n', kind: 'note', text: 'A note' }]);
    const may = (doc, kind, a, b) => canConnect(doc, doc.diagrams[0].id, kind, a, b, { rules }).ok;
    assert.deepEqual([may(map, 'wardleyLink', 'Shop', 'Oven'), may(map, 'wardleyLink', 'Shop', 'n'), may(map, 'anchor', 'n', 'Shop'), may(map, 'cynefinMove', 'Shop', 'Oven')], [true, false, true, false]);
    const field = documentOf('cynefin', [situation('a', 'clear'), situation('b', 'chaotic')]);
    assert.deepEqual([may(field, 'cynefinMove', 'a', 'b'), may(field, 'wardleyLink', 'a', 'b')], [true, false]);
    const wrong = [
        ['quadrant', point('a', 1.2, 0)], ['quadrant', point('a', '0.5', 0)], ['wardley', part('a', 0.5, -0.1)], ['wardley', part('a', 0.5, 0.5, { sourcing: 'steal' })],
        ['cynefin', situation('a', 'simple')], ['quadrant', part('a', 0.5, 0.5)], ['matrix', situation('a', 'clear')],
    ];
    for (const [type, element] of wrong) assert.equal(isValid(documentOf(type, [element])), false, `${type}: ${JSON.stringify(element)}`);
});

/* ───────────────────────── Mermaid ───────────────────────── */

const read = (lines) => { const [entry] = parseDiagramText(lines.join('\n'), { format: 'mermaid' }); return { ...entry.ir, issues: entry.issues.map(({ code, line, detail }) => [code, line, detail]) }; };
const facts = (nodes) => nodes.map(({ props: { name, ...rest } }) => [name, rest]);
/** The text as a diagram of a document: { doc, diagram, chart }. */
function imported(lines) {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { diagrams } = importDiagramText(doc, lines.join('\n'), { format: 'mermaid', rules, defaults, notation, measurer });
    assert.ok(isValid(doc));
    return { doc, diagram: doc.diagrams.find(({ id }) => id === diagrams[0].diagramId), built: diagrams[0] };
}

test('Mermaid quadrantChart: points, the names of the quadrants and of the ends of the axes; what is not said stays unsaid', () => {
    const text = [
        'quadrantChart', '    title What to read next', '    x-axis Short --> "Long book"', '    y-axis Dull', '    quadrant-1 On holiday', '    quadrant-3 Never',
        '    Poems: [0.1, 0.62]', '    "A novel: part 2 [new]":::hot: [0.95, 0.9] radius: 12, color: #ff3300', '    quadrant-1 as a name: [1.4, .5]', '    classDef hot color: #109060', '    Without a place: [0.3]',
    ];
    const { type, name, settings, nodes, issues } = read(text);
    assert.deepEqual([type, name], ['quadrant', 'What to read next']);
    assert.deepEqual(settings, { xLow: 'Short', xHigh: 'Long book', yLow: 'Dull', yHigh: '', quadrantNames: ['On holiday', '-', 'Never'] });
    assert.deepEqual(facts(nodes), [['Poems', { across: 0.1, upward: 0.62 }], ['A novel: part 2 [new]', { across: 0.95, upward: 0.9 }], ['quadrant-1 as a name', { across: 1, upward: 0.5 }]]);
    assert.deepEqual(issues, [['unparsed', 11, 'Without a place: [0.3]']]);
    // a new chart begins with names of its own: the ones the text does not give are not left there
    assert.deepEqual(imported(text).diagram.chart, { quadrantNames: ['On holiday', '-', 'Never'], xLow: 'Short', xHigh: 'Long book', yLow: 'Dull' });
    assert.equal(imported(['quadrantChart', 'A: [0.1, 0.2]']).diagram.chart?.quadrantNames, undefined);
});

test('Mermaid wardley: components, links and flows, pipelines, what evolves; notes stand beside the map', () => {
    const text = [
        'wardley-beta', 'title Loans', 'size [900, 600]', 'evolution Genesis@0.2 -> Custom -> Product -> Commodity', 'anchor Reader [0.9, 0.55]', 'component Loan desk [74, 58] label [12, -6]',
        'component Catalogue [0.46, 0.31] (build) (inertia)', 'component "Data -> centre" [0.15, 0.75] (market)', 'Reader -> Loan desk', 'Loan desk --> Catalogue; looks in', 'Catalogue +\'title; author\'> "Data -> centre"',
        'Catalogue +< Loan desk', 'Reader +<> Catalogue', 'Nobody -.-> Catalogue', 'evolve "Data -> centre" 0.92', 'evolve Spoon 0.5', 'pipeline Catalogue {', '  component "Card index" [0.3]', '}',
        'annotation 1,[[0.5, 0.4],[0.12, 0.8]] "Here it stands still"', 'annotations [0.7, 0.05]', 'note "a general remark" [0.3, 0.2]', 'accelerator "open data" [0.5, 0.6]', 'what is this',
    ];
    const { type, name, settings, nodes, links, notes, issues } = read(text);
    assert.deepEqual([type, name, settings], ['wardley', 'Loans', { phaseNames: ['Genesis', 'Custom', 'Product', 'Commodity'] }]);
    assert.deepEqual(facts(nodes), [
        ['Reader', { wardleyType: 'anchor', visibility: 0.9, evolution: 0.55 }], ['Loan desk', { wardleyType: 'component', visibility: 0.74, evolution: 0.58 }],
        ['Catalogue', { wardleyType: 'component', visibility: 0.46, evolution: 0.31, sourcing: 'build', hasInertia: true }], ['Data -> centre', { wardleyType: 'component', visibility: 0.15, evolution: 0.75, evolvesTo: 0.92 }],
        ['Card index', { wardleyType: 'component', evolution: 0.3, visibility: 0.39 }],
    ]);
    assert.deepEqual(links.map(({ from, to, label = '', props = {} }) => [`${from} > ${to}`, label, props.linkKind ?? '']), [
        ['Reader > Loan desk', '', ''], ['Loan desk > Catalogue', 'looks in', ''], ['Catalogue > Data -> centre', 'title; author', 'flow'], ['Loan desk > Catalogue', '', 'flow'],
        ['Reader > Catalogue', '', 'flow'], ['Catalogue > Reader', '', 'flow'], ['Nobody > Catalogue', '', ''], ['Catalogue > Card index', '', ''],
    ]);
    assert.deepEqual(notes.map((note) => note.text), ['1: Here it stands still', 'a general remark', 'accelerator: open data']);
    assert.deepEqual(issues, [['unparsed', 8, '(market)'], ['unparsed', 24, 'what is this'], ['unparsed', 16, 'evolve Spoon 0.5']]);
    const phases = Array.from({ length: 14 }, (_, i) => `P${i + 1}`);
    const many = read(['wardley-beta', `evolution ${phases.join(' -> ')}`, 'component A [0.1, 0.2]']);
    assert.deepEqual([many.settings.phaseNames, many.issues], [phases.slice(0, 12), [['unsupported', 2, 'P13 -> P14']]], 'as many phases as a map may have; the others are named');
    const { built, diagram, doc } = imported(text);
    assert.deepEqual([built.nodes, built.links, built.notes, built.issues.filter(({ code }) => code === 'link-skipped').length], [5, 7, 3, 1]);
    const { chart } = layoutDiagram(doc, diagram.id, { notation, rules, measurer });
    const boxes = new Map(layoutDiagram(doc, diagram.id, { notation, rules, measurer }).nodes.map((node) => [node.id, node.rect]));
    for (const { id, kind } of doc.model.elements) if (kind === 'note') assert.ok(!overlap(boxes.get(id), chart.bounds), 'beside the map');
});

test('Mermaid cynefin: what stands in the domains, moves from one thing to another; moves between domains are listed in a note', () => {
    const { type, name, nodes, links, notes, issues } = read([
        'cynefin-beta', 'title Help desk', 'complex', '  "People stay away: why?"', '  "New product"', 'obvious', '  "Password forgotten"', 'chaotic:', '  "All is down"', 'disorder', '  "Odd"',
        '"People stay away: why?" --> "Password forgotten" : "after we asked"', 'chaotic --> complex : "calmed down"', 'complex --> "All is down"', 'complex --> elsewhere', 'and this',
    ]);
    assert.deepEqual([type, name], ['cynefin', 'Help desk']);
    assert.deepEqual(facts(nodes), [['People stay away: why?', { domain: 'complex' }], ['New product', { domain: 'complex' }], ['Password forgotten', { domain: 'clear' }], ['All is down', { domain: 'chaotic' }], ['Odd', { domain: 'confusion' }]]);
    assert.deepEqual(links.map(({ from, to, label }) => [nodes.find((n) => n.key === from).props.name, nodes.find((n) => n.key === to).props.name, label]), [['People stay away: why?', 'Password forgotten', 'after we asked']]);
    assert.deepEqual(notes.map((note) => note.text), ['Chaotic → Complex: calmed down\nComplex → All is down']);
    assert.deepEqual(issues, [['unparsed', 16, 'and this'], ['link-skipped', 15, 'complex → elsewhere']]);
});
