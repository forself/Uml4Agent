// number-charts.test.mjs — the charts of numbers: bars and lines, radar, Sankey diagram, tree map. (What holds for every
// diagram that lays itself out is in charts.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { addDiagram, addElement, addRelation, addBranch, canConnect, paletteFor, placeItem, updateItem, updateDiagram } from '../../src/frontend/uml/model/edit.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { boundsOfPoints, rectContains } from '../../src/frontend/uml/layout/geometry.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { parseDiagramText, importDiagramText } from '../../src/frontend/uml/import/index.js';
import { CODECS, fieldNamesFor } from '../../src/frontend/studio/form-codec.js';
import { rules, defaults, notation, measurer, schema, readJson, sample } from './helpers.mjs';

const T = { rules, defaults, notation, measurer };
const near = (a, b, what = '', by = 0.2) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
const assertValid = (doc) => { const { valid, issues } = validateDocument(doc, { schema, rules }); assert.ok(valid, JSON.stringify(issues.slice(0, 3))); };

/** A diagram of a type with items { kind, name, …props } and relations [kind, from, to, props] between them (by number). */
function make(type, items, links = [], chart = null) {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { id } = addDiagram(doc, type, { rules, defaults });
    if (chart) updateDiagram(doc, id, { chart });
    const ids = items.map(({ kind, ...props }) => addElement(doc, id, kind, { ...T, at: {}, props }).id);
    const relations = links.map(([kind, from, to, props]) => addRelation(doc, id, kind, ids[from], ids[to], { rules, defaults, props }).id);
    assertValid(doc);
    const lay = () => layoutDiagram(doc, id, { notation, rules, measurer });
    return { doc, id, ids, relations, lay, chart: () => lay().chart, texts: () => buildRenderPlan(lay(), { notation }).ops.filter((op) => op.op === 'text') };
}
const series = (seriesType, values, name = '') => ({ kind: 'series', name, seriesType, values });
const barsOf = (chart, id) => chart.parts.get(id).ops.filter((op) => op.op === 'polygon').map((op) => boundsOfPoints(op.points));
const bottom = (r) => r.y + r.h;
const right = (r) => r.x + r.w;

test('bars: as long as their values, from the zero, side by side; below it for negative ones; no value, no bar', () => {
    const { ids, chart, doc, id } = make('xyChart', [series('bar', [10, -5, null], 'A'), series('bar', [5, 10, 2], 'B')], [], { categories: ['a', 'b', 'c'] });
    const [a, b] = ids.map((one) => barsOf(chart(), one));
    assert.deepEqual([a.length, b.length], [2, 3]);
    near(a[0].h, b[0].h * 2, 'ten is twice five');
    near(a[0].h, a[1].h * 2, 'so it is below the zero');
    near(bottom(a[0]), bottom(b[0]), 'both stand on the zero');
    near(bottom(a[0]), a[1].y, 'a negative one hangs from it');
    near(b[0].x - right(a[0]), 2, 'ground between two bars');
    assert.ok(a[0].w <= 24);
    // the values begin at the zero although no number is near it; the other way round the lengths are widths
    updateItem(doc, ids[0], { values: [100, 200] });
    updateItem(doc, ids[1], { values: null });
    near(barsOf(chart(), ids[0])[1].h, barsOf(chart(), ids[0])[0].h * 2);
    updateDiagram(doc, id, { chart: { categories: ['a', 'b'], isHorizontal: true } });
    const flat = barsOf(chart(), ids[0]);
    near(flat[1].w, flat[0].w * 2);
    near(flat[0].x, flat[1].x);
    assert.ok(flat[1].y > flat[0].y, 'the first category is the uppermost');
});

test('stacked bars stand on each other, what is negative below the zero; lines and gaps stay where their values are', () => {
    const { ids, chart } = make('xyChart', [series('bar', [10], 'A'), series('bar', [5], 'B'), series('bar', [-5], 'C'), series('line', [15, null, 4, 6], 'L')], [], { isStacked: true });
    const [a, b, c] = ids.map((one) => barsOf(chart(), one)[0]);
    near(bottom(b) + 2, a.y, 'the second on the first');
    near(c.y, bottom(a), 'the negative one below the zero');
    near(a.x, b.x);
    const dots = chart().parts.get(ids[3]).ops.filter((op) => op.op === 'ellipse' && op.rx === 5);
    const lines = chart().parts.get(ids[3]).ops.filter((op) => op.op === 'polyline');
    assert.deepEqual([dots.length, lines.length, lines[0].points.length], [3, 1, 2], 'the line has a gap where there is no value');
    near(dots[0].cy, b.y, 'fifteen is as high as ten and five');
});

test('where a series is dropped is its place in the order; it keeps its colour', () => {
    const { doc, id, ids, chart } = make('xyChart', [series('bar', [10, 10], 'A'), series('bar', [5, 5], 'B'), series('bar', [7, 7], 'C')], [], { categories: ['x', 'y'] });
    const colours = () => ids.map((one) => chart().parts.get(one).ops[0].fill);
    const before = colours();
    const last = barsOf(chart(), ids[2])[1];
    const at = chart().place({ x: right(last) - 1, y: last.y }, { kind: 'series', id: ids[0] });
    assert.deepEqual(at, { before: null });
    placeItem(doc, id, ids[0], at, { rules, defaults });
    const x = ids.map((one) => barsOf(chart(), one)[0].x);
    assert.ok(x[1] < x[2] && x[2] < x[0]);
    assert.deepEqual(colours(), before);
    assert.deepEqual(chart().nudge(ids[0], -1, 0), { before: ids[2] });
    // a new one begins with a value for each category
    assert.equal(chart().place({ x: 0, y: 0 }, { kind: 'series', id: null }).props.values.length, 2);
});

test('fifty categories with numbers and long names: no text lies on another', () => {
    const names = Array.from({ length: 50 }, (_, i) => `A long name for week ${i + 1}`);
    const values = names.map((_, i) => 1000 + ((i * 7919) % 500));
    for (const isHorizontal of [false, true]) {
        const { texts } = make('xyChart', [series('bar', values, 'Loans'), series('line', values.map((v) => v - 40), 'Average')], [], { categories: names, values: true, isHorizontal });
        const rects = texts().map((op) => {
            const w = measurer.width(op.text, op.font);
            return { text: op.text, x: op.align === 'right' ? op.x - w : op.align === 'center' ? op.x - w / 2 : op.x, y: op.y, w, h: op.font.size };
        });
        assert.ok(rects.length > 20);
        rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => assert.ok(
            right(a) <= b.x + 0.5 || right(b) <= a.x + 0.5 || bottom(a) <= b.y + 0.5 || bottom(b) <= a.y + 0.5, `"${a.text}" and "${b.text}"`)));
    }
});

test('radar: the first axis points up, the others follow clockwise; a value is a distance from the middle', () => {
    const { ids, chart, doc, id } = make('radar', [{ kind: 'series', name: 'A', values: [4, 2, 4, 1] }], [], { categories: ['N', 'E', 'S', 'W'] });
    const outline = () => chart().parts.get(ids[0]).ops.find((op) => op.op === 'polygon').points;
    const [n, e, s, w] = outline();
    const middle = { x: n.x, y: (n.y + s.y) / 2 };
    near(middle.y - n.y, (e.x - middle.x) * 2, 'four is twice two');
    near(e.x - middle.x, (middle.x - w.x) * 2);
    near(e.y, middle.y);
    assert.ok(n.y < s.y && e.x > w.x);
    // without one of its values it is open there; the rings are circles or polygons
    updateItem(doc, ids[0], { values: [4, null, 4, 1] });
    const open = chart().parts.get(ids[0]).ops.filter((op) => op.op === 'polyline');
    assert.deepEqual([open.length, open[0].points.length], [1, 3]);
    assert.ok(chart().back.some((op) => op.op === 'ellipse'));
    updateDiagram(doc, id, { chart: { categories: ['N', 'E', 'S', 'W'], isPolygonGrid: true } });
    assert.ok(!chart().back.some((op) => op.op === 'ellipse'));
    // two axes, one, none: still a picture
    for (const values of [[1, 2], [1], null]) { updateDiagram(doc, id, { chart: null }); updateItem(doc, ids[0], { values }); assert.ok(chart().parts.get(ids[0])); }
});

const flow = (from, to, flowValue) => ['sankeyFlow', from, to, flowValue === undefined ? {} : { flowValue }];
const nodes = (...names) => names.map((name) => ({ kind: 'sankeyNode', name }));

test('sankey: columns by the longest way, a bar as high as the larger of what comes in and goes out, ribbons as thick as their value', () => {
    const { ids, relations, chart, texts, doc, id } = make('sankey', nodes('A', 'B', 'C', 'D'), [flow(0, 1, 30), flow(1, 2, 20), flow(0, 2, 10), flow(1, 3, 5)]);
    const [a, b, c, d] = ids.map((one) => chart().parts.get(one).rect);
    assert.ok(a.x < b.x && b.x < c.x, 'C stands behind B although A leads there as well');
    near(c.x, d.x);
    near(a.h / 40, b.h / 30, 'A gives 40, B takes 30');
    near(a.h / 40, c.h / 30);
    const thick = relations.map((one) => { const { points, polygon } = chart().links.get(one); return boundsOfPoints(polygon).h - boundsOfPoints(points).h; });
    near(thick[0] / 30, a.h / 40);
    near(thick[3] / 5, a.h / 40);
    assert.ok(texts().some((op) => op.text === '30'), 'the value is written on the ribbon');
    updateDiagram(doc, id, { chart: { values: true } });
    assert.ok(texts().some((op) => op.text === 'B (30)'));
    // a ribbon has the colour of its source and no edges, unless the user gives it another, or a line width
    const drawn = () => { const [{ stroke, fill, lineWidth }] = chart().links.get(relations[0]).ops; return [stroke, fill, lineWidth]; };
    assert.deepEqual(drawn(), [null, chart().parts.get(ids[0]).ops[0].fill, 0]);
    updateItem(doc, relations[0], { style: { stroke: '--cl-danger', lineWidth: 2 } });
    assert.deepEqual(drawn(), ['--cl-danger', '--cl-danger', 2]);
});

test('sankey: nodes change places where less crosses then; without that their order is the one of the diagram', () => {
    const crossed = make('sankey', nodes('A', 'B', 'C', 'D'), [flow(0, 3, 5), flow(1, 2, 5)]);
    const y = crossed.ids.map((one) => crossed.chart().parts.get(one).rect.y);
    assert.equal(y[0] < y[1], y[3] < y[2], 'the two flows run beside each other');
    const { doc, id, ids, chart } = make('sankey', nodes('A', 'B', 'C'), [flow(0, 1, 5), flow(0, 2, 5)]);
    const c = chart().parts.get(ids[2]).rect, b = chart().parts.get(ids[1]).rect;
    assert.ok(b.y < c.y);
    placeItem(doc, id, ids[2], chart().place({ x: b.x, y: b.y - 5 }, { kind: 'sankeyNode', id: ids[2] }), { rules, defaults });
    assert.ok(chart().parts.get(ids[2]).rect.y < chart().parts.get(ids[1]).rect.y);
});

test('sankey: loops, flows to itself and flows without a value are drawn; every node has its place', () => {
    const { doc, ids, relations, chart, lay } = make('sankey', nodes('A', 'B', 'C', 'Alone'), [flow(0, 1), flow(1, 2, 3), flow(2, 0, 1), flow(2, 1, 1), flow(0, 2, 2)]);
    Object.assign(doc.model.relations.at(-1), { source: ids[1], target: ids[1] });      // (the editor lets nobody draw this one; a file may have it)
    const { parts, links, bounds } = chart();
    assert.ok(ids.every((one) => parts.get(one) && !parts.get(one).leftOver));
    const lowest = Math.max(...ids.map((one) => bottom(parts.get(one).rect)));
    for (const one of relations.slice(2)) assert.ok(boundsOfPoints(links.get(one).polygon).y >= 0 && bottom(boundsOfPoints(links.get(one).points)) > lowest, 'it runs back below all bars');
    for (const { polygon } of links.values()) { const r = boundsOfPoints(polygon); assert.ok(r.x >= bounds.x - 0.01 && bottom(r) <= bottom(bounds) + 0.01, 'the frame goes around it'); }
    assert.equal(lay().edges.length, relations.length);
});

test('sankey: the smallest and the largest numbers there are still make a picture', () => {
    for (const values of [[5e-324], [5e-324, 1], [1e-310, 2e-310], [1.7e308, 1.7e308], [1e-300, 1e300]]) {
        const { lay } = make('sankey', nodes('A', 'B', 'C'), values.map((value, i) => flow(0, 1 + i, value)));
        const { chart, edges } = lay();
        const numbers = [...[...chart.parts.values()].flatMap(({ rect }) => Object.values(rect)), ...edges.flatMap((edge) => edge.points.flatMap((p) => [p.x, p.y]))];
        assert.ok(numbers.every(Number.isFinite), values.join(' '));
    }
});

const items = (...list) => list.map(([name, value]) => ({ kind: 'treeNode', name, ...(value === undefined ? {} : { value }) }));
const under = (...pairs) => pairs.map(([from, to]) => ['parentOf', from, to, {}]);
const area = (r) => (r.w + 2) * (r.h + 2);         // (with the ground around it)

test('treemap: rectangles as large as the values, inside what they belong to, which has the sum', () => {
    const { ids, chart, texts } = make('treemap', items(['All'], ['A'], ['B', 30], ['A1', 40], ['A2', 20], ['A3', 10]), under([0, 1], [0, 2], [1, 3], [1, 4], [1, 5]));
    const [all, a, b, a1, a2, a3] = ids.map((one) => chart().parts.get(one).rect);
    near(area(a1) / area(a2), 2, 'forty and twenty', 0.02);
    near(area(a2) / area(a3), 2, 'twenty and ten', 0.02);
    near(area(a) / area(b), 70 / 30, 'the sum of what is in it', 0.03);
    for (const [outer, inner] of [[all, a], [all, b], [a, a1], [a, a2], [a, a3]]) assert.ok(inner.x > outer.x && inner.y > outer.y && right(inner) < right(outer) && bottom(inner) < bottom(outer));
    [[a, b], [a1, a2], [a1, a3], [a2, a3]].forEach(([p, q]) => assert.ok(right(p) + 1.9 < q.x || right(q) + 1.9 < p.x || bottom(p) + 1.9 < q.y || bottom(q) + 1.9 < p.y, 'ground between them'));
    const written = texts().map((op) => op.text);
    assert.ok(written.includes('100') && written.includes('70') && written.includes('A1'), written.join(' | '));
    // what holds others is behind them: a click there finds the innermost one; the relations are no lines
    assert.ok(chart().parts.get(ids[1]).behind && !chart().parts.get(ids[3]).behind);
    assert.ok([...chart().links.values()].every((link) => link === null));
    // one colour for a branch
    assert.equal(chart().parts.get(ids[3]).ops[0].fill, chart().parts.get(ids[5]).ops[0].fill);
    assert.notEqual(chart().parts.get(ids[3]).ops[0].fill, chart().parts.get(ids[2]).ops[0].fill);
});

test('treemap: no value and very small ones can still be seen; the first item put into one takes over its size', () => {
    const { doc, id, ids, chart } = make('treemap', items(['Huge', 1000000], ['Tiny', 1], ['None'], ['Zero', 0]));
    for (const one of ids.slice(1)) { const { rect } = chart().parts.get(one); assert.ok(rect.w > 10 && rect.h > 10, JSON.stringify(rect)); }
    const part = () => { const { parts, bounds } = chart(); return area(parts.get(ids[0]).rect) / (bounds.w * bounds.h); };
    const before = part();
    const { id: made } = addBranch(doc, id, ids[0], T);                              // Tab
    near(part(), before, 'its part of the whole', 0.02);
    assert.ok(rectContains(chart().parts.get(ids[0]).rect, chart().parts.get(made).rect));
    // all alike when nobody has one
    const { ids: same, chart: alike } = make('treemap', items(['A'], ['B'], ['C'], ['D']));
    const sizes = same.map((one) => area(alike().parts.get(one).rect));
    near(Math.max(...sizes), Math.min(...sizes), '', 1);
});

test('treemap: an item dropped on a rectangle hangs on it, dropped outside it begins a tree; a new one is worth what it takes the place of', () => {
    const { doc, id, ids, chart } = make('treemap', items(['A', 5], ['B', 3], ['C', 4]));
    const middle = (one) => { const { x, y, w, h } = chart().parts.get(one).rect; return { x: x + w / 2, y: y + h / 2 }; };
    const on = chart().place(middle(ids[0]), { kind: 'treeNode', id: ids[1] });
    assert.deepEqual(on, { parent: ids[0] });
    placeItem(doc, id, ids[1], on, { rules, defaults });
    assertValid(doc);
    assert.ok(rectContains(chart().parts.get(ids[0]).rect, middle(ids[1])));
    assert.equal(chart().place(middle(ids[1]), { kind: 'treeNode', id: ids[0] }).parent, null, 'not into itself, nor into what it holds');
    assert.deepEqual(chart().place({ x: -500, y: 0 }, { kind: 'treeNode', id: ids[1] }), { parent: null });
    assert.deepEqual(chart().place(middle(ids[2]), { kind: 'treeNode', id: null }), { parent: ids[2], props: { value: 4 } });
});

test('what a new diagram begins with, the tools, the form and the rules', () => {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const begun = (type) => { const { id } = addDiagram(doc, type, { rules, defaults, start: true }); return doc.diagrams.find((d) => d.id === id); };
    assert.deepEqual([begun('sankey'), begun('treemap'), begun('radar')].map((d) => [d.nodes.length, d.edges.length]), [[4, 3], [4, 2], [2, 0]], 'a start may have relations');
    assertValid(doc);
    // bars, lines and areas are three tools where that means something, one where it does not
    const tools = (type) => paletteFor(type, { rules }).elements.map((entry) => entry.tool).filter((tool) => tool.startsWith('series'));
    assert.deepEqual([tools('xyChart'), tools('radar')], [['series#bar', 'series#line', 'series#area'], ['series']]);
    const forms = readJson('src/frontend/studio/uml-element-forms.json');
    const fields = (kind, diagramType) => fieldNamesFor(forms, { type: 'element', kind, diagramType });
    assert.ok(fields('series', 'xyChart').includes('seriesType') && !fields('series', 'radar').includes('seriesType'));
    assert.ok(fields('treeNode', 'treemap').includes('value') && !fields('treeNode', 'mindmap').includes('value'));
    // a flow joins two nodes, and something flows
    const { doc: flows, id, ids, relations } = make('sankey', [...nodes('A', 'B'), { kind: 'note', text: 'in GWh' }], [flow(0, 1, 2)]);
    const joins = (from, to) => canConnect(flows, id, 'sankeyFlow', ids[from], ids[to], { rules }).ok;
    assert.deepEqual([joins(1, 0), joins(0, 2), joins(0, 0)], [true, false, false]);
    for (const flowValue of [0, -1]) {
        updateItem(flows, relations[0], { flowValue });
        assert.equal(validateDocument(flows, { schema, rules }).valid, false, `a flow of ${flowValue}`);
    }
    updateItem(flows, relations[0], { flowValue: 1 });
    updateItem(flows, ids[0], { values: ['many'] });
    assert.equal(validateDocument(flows, { schema, rules }).valid, false, 'values are numbers');
    const broken = structuredClone(rules);
    broken.variants.series.diagrams.push('nowhere');
    assert.ok(validateTables({ schema, rules: broken, notation, defaults }).some((error) => error.includes('nowhere')));
});

test('numbers in a form: a dash is a place without one', () => {
    const { toForm, toModel } = CODECS.numbers;
    assert.deepEqual(toModel('3, 5.5 -; -2').value, [3, 5.5, null, -2]);
    assert.equal(toForm([3, null, -2]), '3, -, -2');
    assert.equal(toModel('3, x').bad[0].text, 'x');
});

const read = (text) => parseDiagramText(text, { path: 'a.mmd' })[0];
const props = (entry) => entry.ir.nodes.map((node) => node.props);
const complaints = (entry) => entry.issues.map((issue) => [issue.code, issue.line]);

test('a Mermaid xychart becomes a bar and line chart', () => {
    const chart = read('xychart-beta horizontal\n title "Loans of a year"\n x-axis "Month" [may, "june, july", aug]\n y-axis "Loans (in tens)" 2500 --> 9000\n bar "Books" [3200, 6.5, -.98 "low"]\n line [1, 2, 3]\n line [1, x, 3]\n what is this\n');
    assert.deepEqual([chart.ir.type, chart.ir.name], ['xyChart', 'Loans of a year']);
    assert.deepEqual(chart.ir.settings, { categories: ['may', 'june, july', 'aug'], isHorizontal: true, xTitle: 'Month', yTitle: 'Loans (in tens)', min: 2500, max: 9000 });
    assert.deepEqual(props(chart), [{ name: 'Books', seriesType: 'bar', values: [3200, 6.5, -0.98] }, { name: '', seriesType: 'line', values: [1, 2, 3] }, { name: '', seriesType: 'line', values: [1, null, 3] }]);
    assert.deepEqual(complaints(chart), [['unparsed', 7], ['unparsed', 8]]);
    // numbers on the x-axis are shared out among the values; nothing said about it: no categories, also not those of a new diagram
    assert.deepEqual(read('xychart\n x-axis Year 1990 --> 2000\n line [1, 2, 3, 4, 5]').ir.settings, { categories: ['1990', '1992.5', '1995', '1997.5', '2000'], xTitle: 'Year' });
    const doc = createEmptyDocument({ diagramType: 'class' });
    importDiagramText(doc, 'xychart\n bar [1, x, 3]', { rules, defaults, notation, measurer, schema });
    assertValid(doc);
    const made = doc.diagrams.at(-1);
    assert.deepEqual([made.type, made.chart?.categories, doc.model.elements.at(-1).values], ['xyChart', undefined, [1, null, 3]]);
});

test('a Mermaid radar becomes a radar chart', () => {
    const chart = read('radar-beta\n title Branches\n axis r["Rooms"], s["Staff, too"]\n axis e, a["Access"]\n curve x["Ann"]{4, 3, 5}, y{a: 2, s: 1}\n curve z["Ben"]{\n  1,\n  2\n }\n max 5, min 0\n graticule polygon\n ticks 5\n showLegend false\n curve w{1, 2\n bogus 7\n');
    assert.deepEqual([chart.ir.type, chart.ir.name], ['radar', 'Branches']);
    assert.deepEqual(chart.ir.settings, { max: 5, min: 0, isPolygonGrid: true, legend: false, categories: ['Rooms', 'Staff, too', 'e', 'Access'] });
    assert.deepEqual(props(chart), [{ name: 'Ann', values: [4, 3, 5] }, { name: 'y', values: [null, 1, null, 2] }, { name: 'Ben', values: [1, 2] }]);
    assert.deepEqual(complaints(chart), [['unparsed', 14]], 'a curve that is never closed');
});

test('a Mermaid sankey becomes a Sankey diagram, a treemap a tree map', () => {
    const sankey = read('sankey-beta\n\nSolar,Grid,30\n"Wind, off shore",Grid,45.5\nGrid,"The ""old"" town",40\nGrid,Homes\nGrid,Homes,-3\n');
    assert.deepEqual([sankey.ir.type, sankey.ir.settings], ['sankey', { values: true }]);
    assert.deepEqual(props(sankey).map((p) => p.name), ['Solar', 'Grid', 'Wind, off shore', 'The "old" town']);
    assert.deepEqual(sankey.ir.links.map((link) => [link.from, link.to, link.props.flowValue]), [['node:Solar', 'node:Grid', 30], ['node:Wind, off shore', 'node:Grid', 45.5], ['node:Grid', 'node:The "old" town', 40]]);
    assert.deepEqual(complaints(sankey), [['unparsed', 6], ['unparsed', 7]]);

    const tree = read('treemap-beta\n"Garden"\n    "Herbs": 12:::green\n    "Trees":::big\n        "Apple", 1,200\n"House"\n    "Kitchen": many\nclassDef green fill:#0f0\nplain words\n');
    assert.equal(tree.ir.type, 'treemap');
    assert.deepEqual(props(tree), [{ name: 'Garden' }, { name: 'Herbs', value: 12 }, { name: 'Trees' }, { name: 'Apple', value: 1200 }, { name: 'House' }, { name: 'Kitchen' }]);
    assert.deepEqual(tree.ir.links.map((link) => [link.from, link.to]), [['item:2', 'item:3'], ['item:2', 'item:4'], ['item:4', 'item:5'], ['item:6', 'item:7']]);
    assert.deepEqual(complaints(tree), [['unparsed', 7], ['unparsed', 9]]);

    for (const text of ['xychart\n x-axis\n bar\n bar []\n line [', 'radar\n axis\n curve {}\n curve a{}\n}', 'sankey\n,,\n"', 'treemap\n"\n""\n"a":']) {
        const doc = createEmptyDocument({ diagramType: 'class' });
        importDiagramText(doc, text, { rules, defaults, notation, measurer, schema });
        assertValid(doc);
    }
});

test('what is not what it should be does not stop the drawing, nor does a font without a limit', () => {
    for (const [name, damage] of [
        ['xy-chart', (doc) => { doc.model.elements[0].values = -3; doc.diagrams[0].chart.categories = { a: 1 }; doc.diagrams[1].chart = 'x'; }],
        ['radar', (doc) => { doc.model.elements[0].values = ['x', null, {}]; doc.diagrams[0].chart = { categories: 'x', min: 'x', max: [] }; }],
        ['sankey', (doc) => { doc.model.relations.forEach((relation, i) => { relation.flowValue = ['5', -1, [3], null, {}][i % 5]; }); }],
        ['treemap', (doc) => { doc.model.elements.forEach((element, i) => { element.value = ['5', -1, [3], null, {}][i % 5]; }); }],
    ]) {
        for (const fontSize of [12, 1e308]) {
            const doc = sample(name);
            damage(doc);
            doc.style = { ...doc.style, fontSize };
            for (const diagram of doc.diagrams) assert.doesNotThrow(() => buildRenderPlan(layoutDiagram(doc, diagram.id, { notation, rules, measurer }), { notation }), `${name}, ${fontSize}`);
        }
    }
});

test('the names of a Sankey diagram stand clear of each other, and so do the tiles and texts of a tree map', () => {
    for (const name of ['sankey', 'treemap']) {
        const doc = sample(name);
        const layout = layoutDiagram(doc, doc.diagrams[0].id, { notation, rules, measurer });
        const labels = [...layout.chart.parts.values()].map((part) => part.label);
        assert.ok(labels.every(Boolean), `${name}: every name is written`);
        labels.forEach((a, i) => labels.slice(i + 1).forEach((b) => assert.ok(right(a) <= b.x || right(b) <= a.x || bottom(a) <= b.y || bottom(b) <= a.y, name)));
    }
});
