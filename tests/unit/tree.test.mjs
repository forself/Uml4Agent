// Hierarchy chart and organisation chart: diagram types of no notation family. Typed items joined by a tree
// relation (one parent, no circles), drawn as cards, arranged as tidy trees, grown from the keyboard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import {
    addDiagram, addElement, addRelation, addBranch, canConnect, paletteFor, familyOfDiagram, familyOfKind, diagramCatalog, foreignItems, removeItems, updateItem, EditError,
} from '../../src/frontend/uml/model/edit.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { layoutForest } from '../../src/frontend/uml/layout/tree-layout.js';
import { autoLayout } from '../../src/frontend/uml/layout/auto-layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { mergeNotation, legendFiles } from '../../src/frontend/uml/notation/merge.js';
import { fieldNamesFor } from '../../src/frontend/studio/form-codec.js';
import { root, readJson, sample, schema, rules, defaults, notation, umlNotation, measurer, golden } from './helpers.mjs';

const tables = { rules, defaults, notation };
const forms = readJson('src/frontend/studio/uml-element-forms.json');
const errorsOf = (doc) => validateDocument(doc, { schema, rules }).issues.filter((i) => i.severity === 'error').map((i) => `${i.path} ${i.message}`);
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function newTree(type = 'hierarchy') {
    const doc = createEmptyDocument({ name: 'T' });
    const { id } = addDiagram(doc, type, { rules, defaults });
    const kind = type === 'orgChart' ? 'orgPosition' : 'treeNode';
    const add = (name, x = 0, y = 0) => addElement(doc, id, kind, { ...tables, x, y, props: { name } }).id;
    const join = (parent, child) => addRelation(doc, id, 'parentOf', parent, child, { rules, defaults }).id;
    return { doc, id, add, join };
}

test('the notation table is made of the legends legends.json lists; a legend of no family is one of them', () => {
    const list = readJson('src/frontend/uml/notation/legends.json');
    assert.deepEqual([list.base, legendFiles(list).length, list.legends.includes('tree-notation.json')], ['uml2-notation.json', list.legends.length + 1, true]);
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.deepEqual([Object.keys(notation.families).includes('tree'), Object.keys(notation.legends).includes('tree'), notation.legends.tree.spec.startsWith('Hierarchy')], [false, true, true]);
    assert.throws(() => mergeNotation(umlNotation, { legend: 'x', relations: { association: {} } }), /notation of family "x": relations\.association is already defined/);
    // every place that loads the notation reads the same list
    for (const file of ['src/frontend/app.js', 'scripts/check-samples.mjs', 'scripts/import-corpus.mjs', 'tests/unit/helpers.mjs']) {
        assert.ok(readFileSync(path.join(root, file), 'utf8').includes('legendFiles('), file);
    }
    // the two diagram types: of no family, in a category of their own, their kinds unmarked
    assert.deepEqual([familyOfDiagram(rules, 'hierarchy'), familyOfDiagram(rules, 'orgChart'), rules.categories.organization], [null, null, ['hierarchy', 'orgChart']]);
    assert.deepEqual(diagramCatalog(rules).find((group) => group.id === 'organization'), { id: 'organization', kind: 'category', types: [{ type: 'hierarchy', family: null }, { type: 'orgChart', family: null }] });
    assert.deepEqual(['treeNode', 'orgPosition', 'parentOf', 'reportsDotted'].map((kind) => familyOfKind(rules, kind, 'orgChart')), [null, null, null, null]);
    assert.deepEqual(familyOfKind(rules, 'note', 'hierarchy'), 'uml', 'a note keeps the mark of the family it comes from where the diagram has none');
    assert.deepEqual([paletteFor('hierarchy', { rules }).elements.map((e) => e.kind), paletteFor('orgChart', { rules }).relations.map((r) => r.kind)], [['treeNode', 'note'], ['parentOf', 'reportsDotted', 'anchor', 'connector']]);
    assert.deepEqual([foreignItems(sample('hierarchy'), 'd_site', rules), foreignItems(sample('org-chart'), 'd_org', rules)], [0, 0]);
});

test('a tree relation: one parent at most, never round in a circle, right-angled by default', () => {
    const { doc, id, add, join } = newTree();
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((name) => add(name));
    const ab = join(a, b);
    join(b, c);
    assert.equal(doc.diagrams[1].edges.find((v) => v.ref === ab).routing, 'orthogonal', 'the routing a kind starts with comes from the defaults table');
    assert.deepEqual([canConnect(doc, id, 'parentOf', d, c, { rules }).reason, canConnect(doc, id, 'parentOf', c, a, { rules }).reason, canConnect(doc, id, 'parentOf', a, a, { rules }).reason],
        ['single-parent', 'cycle', 'self']);
    assert.throws(() => join(d, b), (error) => error instanceof EditError && error.code === 'single-parent');
    assert.equal(canConnect(doc, id, 'parentOf', c, d, { rules }).ok, true);
    // other relations keep the routing they always had
    const note = addElement(doc, id, 'note', { ...tables, x: 0, y: 0, props: { text: 'n' } });
    const anchor = addRelation(doc, id, 'anchor', note.id, a, { rules, defaults });
    assert.equal(doc.diagrams[1].edges.find((v) => v.ref === anchor.id).routing, 'straight');
    assert.deepEqual(errorsOf(doc), []);
    // an organisation chart: positions only; the dotted line is no part of the tree, so a second one is allowed
    const org = newTree('orgChart');
    const [boss, x, y] = ['Boss', 'X', 'Y'].map((name) => org.add(name));
    org.join(boss, x);
    org.join(boss, y);
    addRelation(org.doc, org.id, 'reportsDotted', x, y, { rules, defaults });
    assert.equal(canConnect(org.doc, org.id, 'reportsDotted', y, x, { rules }).ok, true);
    assert.throws(() => addElement(org.doc, org.id, 'treeNode', { ...tables, x: 0, y: 0 }), EditError, 'an organisation chart holds positions, not plain items');
    const first = org.doc.model.elements.find((e) => e.id === boss);
    assert.deepEqual([first.kind, first.title], ['orgPosition', 'Title'], 'a new position starts with a title to overwrite');
    assert.deepEqual(errorsOf(org.doc), []);
});

test('trees are arranged tidily: levels on a line, children under their parent, subtrees apart', () => {
    const size = new Map(['r', 'a', 'b', 'c', 'a1', 'a2', 'c1', 'lone'].map((id) => [id, { w: id === 'a2' ? 160 : 100, h: 40 }]));
    const edges = [['r', 'a'], ['r', 'b'], ['r', 'c'], ['a', 'a1'], ['a', 'a2'], ['c', 'c1'], ['c1', 'r'], ['b', 'a1']];
    const { pos, w, h, parent, roots } = layoutForest([...size.keys()], edges, size, { gap: { level: 50, sibling: 20, tree: 60 } });
    assert.deepEqual([roots, parent.get('a1'), parent.has('r')], [['r', 'lone'], 'a', false], 'a loop and a second parent are cut: the first parent wins');
    const centre = (id) => pos.get(id).x + size.get(id).w / 2;
    assert.deepEqual(['r', 'a', 'a1', 'lone'].map((id) => pos.get(id).y), [0, 90, 180, 0]);
    assert.equal(centre('a'), (centre('a1') + centre('a2')) / 2, 'a parent stands over the middle of its children');
    assert.equal(centre('r'), (centre('a') + centre('c')) / 2);
    assert.equal(centre('c'), centre('c1'), 'an only child stands under its parent');
    const boxes = [...size.keys()].map((id) => ({ ...pos.get(id), ...size.get(id) }));
    assert.ok(boxes.every((a, i) => boxes.every((b, j) => i === j || !overlap(a, b))));
    assert.ok(pos.get('a2').x + 160 + 20 <= pos.get('b').x && pos.get('lone').x >= pos.get('c').x + 100 + 60 && w === pos.get('lone').x + 100 && h === 220);
    // sideways: the levels follow x
    const lr = layoutForest(['r', 'a', 'b'], [['r', 'a'], ['r', 'b']], size, { direction: 'LR', gap: { level: 50, sibling: 20 } });
    assert.deepEqual([lr.pos.get('r'), lr.pos.get('a'), lr.pos.get('b')], [{ x: 0, y: 30 }, { x: 150, y: 0 }, { x: 150, y: 60 }]);
    assert.deepEqual(layoutForest([], [], new Map()), { pos: new Map(), w: 0, h: 0, parent: new Map(), roots: [] });

    // the two samples are arranged that way, and auto layout leaves them as they are
    for (const [name, diagramId] of [['hierarchy', 'd_site'], ['org-chart', 'd_org']]) {
        const doc = sample(name);
        const before = JSON.stringify(doc.diagrams[0].nodes);
        assert.equal(autoLayout(doc, diagramId, { notation, rules, measurer, grid: 10 }), false, `${name}: already tidy`);
        assert.equal(JSON.stringify(doc.diagrams[0].nodes), before);
        const layout = layoutDiagram(doc, diagramId, { notation, rules, measurer });
        const rects = layout.nodes.map((n) => n.rect);
        assert.ok(rects.every((a, i) => rects.every((b, j) => i === j || !overlap(a, b))), `${name}: nothing overlaps`);
        // every tree line leaves the bottom of its parent and enters the top of its child, at right angles
        for (const edge of layout.edges.filter((e) => e.kind === 'parentOf')) {
            const first = edge.points[0];
            const last = edge.points[edge.points.length - 1];
            assert.ok(Math.abs(first.y - (edge.sourceNode.rect.y + edge.sourceNode.rect.h)) < 0.01 && Math.abs(last.y - edge.targetNode.rect.y) < 0.01, `${name} ${edge.id}`);
            assert.ok(edge.points.every((p, i) => !i || p.x === edge.points[i - 1].x || p.y === edge.points[i - 1].y), `${name} ${edge.id}: right angles`);
            assert.deepEqual([edge.sourceHead, edge.targetHead, edge.labels], ['none', 'none', []]);
        }
        // the children of one parent share the bar: the same height for the crossways piece
        const bars = new Map();
        for (const edge of layout.edges.filter((e) => e.kind === 'parentOf' && e.points.length === 4)) bars.set(edge.relation.source, [...(bars.get(edge.relation.source) || []), edge.points[1].y]);
        for (const [parentId, ys] of bars) assert.equal(new Set(ys).size, 1, `${name}: the children of ${parentId} share one bar`);
        const { created, expected } = golden(`${name}.plan.json`, buildRenderPlan(layout, { notation }));
        if (!created) assert.deepEqual(JSON.parse(JSON.stringify(buildRenderPlan(layout, { notation }))), expected);
    }
    // an only child directly under its parent: one straight piece, no jog
    const straight = layoutDiagram(sample('hierarchy'), 'd_site', { notation, rules, measurer }).edges.find((e) => e.id === 'p_reserve');
    assert.equal(new Set(straight.points.map((p) => Math.round(p.x * 100))).size, 1, JSON.stringify(straight.points));
});

test('items are cards: the properties the legend names, one line each; a vacant position is dashed', () => {
    const doc = sample('org-chart');
    const layout = layoutDiagram(doc, 'd_org', { notation, rules, measurer });
    const node = (id) => layout.nodes.find((n) => n.id === id);
    const director = node('o_director');
    assert.deepEqual([director.content.kind, director.content.lines.map((l) => [l.field, l.text, !!l.font.bold, !!l.font.italic])],
        ['card', [['name', 'R. Lin', true, false], ['title', 'Director', false, false], ['unit', 'Municipal Library', false, true]]]);
    assert.ok(director.content.lines.every((l, i, all) => !i || l.y > all[i - 1].y) && director.rect.w >= Math.max(...director.content.lines.map((l) => measurer.width(l.text, l.font))));
    assert.deepEqual([node('o_acquisitions').content.dashed, director.content.dashed, node('o_acquisitions').content.rounded], [true, false, false]);
    // a property that is empty takes no line
    updateItem(doc, 'o_director', { unit: null, title: '' });
    assert.deepEqual(layoutDiagram(doc, 'd_org', { notation, rules, measurer }).nodes.find((n) => n.id === 'o_director').content.lines.map((l) => l.field), ['name']);
    const plan = buildRenderPlan(layout, { notation });
    assert.deepEqual([plan.ops.filter((op) => op.op === 'rect' && op.dash).length, plan.ops.filter((op) => op.field === 'title').length], [1, 10]);
    // the dotted line: dashed, with its name
    const dotted = layout.edges.find((e) => e.id === 'r_statistics');
    assert.deepEqual([dotted.dash, dotted.labels.map((l) => l.text)], [notation.lineStyles.dashed, ['collection statistics']]);
    // an item of a hierarchy chart: a rounded box with its name
    const item = layoutDiagram(sample('hierarchy'), 'd_site', { notation, rules, measurer }).nodes.find((n) => n.id === 't_home');
    assert.deepEqual([item.content.rounded, item.content.lines.map((l) => l.text)], [true, ['Home']]);
    // the forms come from JSON
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'orgPosition', diagramType: 'orgChart' }), ['name', 'title', 'unit', 'isVacant', 'fill', 'stroke', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'treeNode', diagramType: 'hierarchy' }), ['name', 'fill', 'stroke', 'documentation']);
    assert.ok(!fieldNamesFor(forms, { type: 'relation', kind: 'parentOf', diagramType: 'hierarchy' }).includes('name'));
});

test('a tree grows from the keyboard: an item under the chosen one, or beside it', async () => {
    const { doc, id, add, join } = newTree();
    const top = add('Top', 200, 40);
    const first = addBranch(doc, id, top, { ...tables, grid: 10 });
    const child = doc.model.elements.find((e) => e.id === first.id);
    const up = (nodeId) => doc.model.relations.find((r) => r.kind === 'parentOf' && r.target === nodeId)?.source;
    assert.deepEqual([child.kind, up(first.id), first.created.length], ['treeNode', top, 2]);
    const viewOf = (nodeId) => doc.diagrams[1].nodes.find((v) => v.ref === nodeId);
    assert.ok(viewOf(first.id).y > viewOf(top).y, 'below its parent');
    const second = addBranch(doc, id, first.id, { ...tables, grid: 10, sibling: true });
    assert.deepEqual([up(second.id), viewOf(second.id).x > viewOf(first.id).x, viewOf(second.id).y], [top, true, viewOf(first.id).y], 'a sibling: same parent, to the right, on the same level');
    assert.throws(() => addBranch(doc, id, top, { ...tables, sibling: true }), (error) => error instanceof EditError && error.code === 'root');
    assert.throws(() => addBranch(doc, id, 'nope', tables), EditError);
    const note = addElement(doc, id, 'note', { ...tables, x: 600, y: 40, props: { text: 'Remember' } }).id;
    const before = JSON.stringify(doc.model);
    assert.throws(() => addBranch(doc, id, note, tables), (error) => error.code === 'source-kind');
    assert.equal(JSON.stringify(doc.model), before, 'nothing hangs under a note, and nothing is left of the attempt');
    const classes = sample('class-diagram');
    assert.throws(() => addBranch(classes, 'd_domain', 'c_order', tables), (error) => error.code === 'diagram-kind');
    assert.deepEqual(errorsOf(doc), []);
    // removing an item takes its lines with it and leaves the rest of the tree
    const other = add('Other');
    join(first.id, other);
    removeItems(doc, [first.id]);
    assert.deepEqual([doc.model.elements.some((e) => e.id === other), up(other), errorsOf(doc)], [true, undefined, []]);

    const editor = readFileSync(path.join(root, 'src/frontend/uml/components/UmlDiagram/editor.js'), 'utf8');
    assert.ok(editor.includes("e.key === 'Tab'") && editor.includes('addBranch(this.doc, this.diagramId, from'));
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const lookup = (lang, key) => key.split('.').reduce((n, part) => (n && typeof n === 'object' ? n[part] : undefined), Locale._strings[lang].umlStudio);
    for (const lang of ['zh-TW', 'en']) {
        for (const key of ['diagramType.hierarchy', 'diagramType.orgChart', 'category.organization', 'sample.hierarchy', 'sample.org-chart', 'field.title', 'field.unit', 'field.isVacant', 'msg.reject.single-parent', 'msg.reject.cycle', 'msg.reject.root']) {
            assert.equal(typeof lookup(lang, key), 'string', `${lang}: ${key}`);
        }
    }
});
