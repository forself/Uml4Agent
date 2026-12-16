// Custom shapes: a shape is a JSON definition (drawing steps in its own box); a document carries the definitions it
// uses; a stencil file carries definitions between documents; part of a diagram can be captured as a definition.
// Plain connectors join such shapes to anything — and only them, so UML elements stay joined by UML relations.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    EditError, addElement, addRelation, canConnect, defineShape, shapeOf, removeUnusedShapes, copyItems, pasteItems, paletteFor, updateItem,
    setNodeRect,
} from '../../src/frontend/uml/model/edit.js';
import { createEmptyDocument, cloneJson, getDiagram } from '../../src/frontend/uml/model/document.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import {
    STENCIL_FORMAT, shapeIssues, validateShape, validateStencil, createStencil, mergeShapes, shapeIdFor, SHAPE_OPS,
} from '../../src/frontend/uml/model/stencil.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { shapeOps } from '../../src/frontend/uml/render/custom-shape.js';
import { captureShape, shapeFromPlan } from '../../src/frontend/uml/render/capture.js';
import { sample, schema, rules, defaults, notation, measurer, readJson } from './helpers.mjs';

const T = { rules, defaults, notation };
const basic = readJson('src/frontend/stencils/basic.stencil.json');
const shape = (id) => cloneJson(basic.shapes.find((s) => s.id === id));
const lay = (doc, id = doc.diagrams[0].id) => layoutDiagram(doc, id, { notation, rules, measurer, showFrame: false });
const plan = (doc) => buildRenderPlan(lay(doc), { notation });
const valid = (doc) => { const { valid: ok, issues } = validateDocument(doc, { schema, rules }); assert.ok(ok, JSON.stringify(issues.filter((i) => i.severity === 'error').slice(0, 3))); };
const errorsOf = (doc) => validateDocument(doc, { schema, rules }).issues.filter((i) => i.severity === 'error').map((i) => i.message);
const code = (fn) => { try { fn(); return null; } catch (error) { assert.ok(error instanceof EditError, String(error)); return error.code; } };
const style = { stroke: '--cl-text', fill: '--cl-bg', text: '--cl-text', lineWidth: 1.5, fontSize: 12 };

/** A class diagram with one custom shape placed on it. */
function withShape(id = 'database', at = { x: 300, y: 300 }) {
    const doc = sample('class-diagram');
    const shapeId = defineShape(doc, shape(id));
    const made = addElement(doc, 'd_domain', 'shape', { ...T, ...at, grid: 10, props: { shape: shapeId } });
    return { doc, id: made.id, shapeId };
}

/* ───────────────────────── definitions and stencils ───────────────────────── */

test('the tables know the two kinds that are not UML, and the stencil the Studio starts with is valid', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.equal(notation.elements.shape.shape, 'custom');
    // a plain connector has a kind of no family at one end: a custom shape, or a kind of the everyday diagram types
    assert.equal(rules.relationEnds.connector.either[0], 'shape');
    assert.ok(rules.relationEnds.connector.either.every((kind) => rules.families.generic.elements.includes(kind)));
    assert.deepEqual(rules.libraryKinds.kinds, ['shape']);
    for (const [type, rule] of Object.entries(rules.diagrams)) {
        assert.ok(rule.elements.includes('shape'), `${type}: custom shapes`);
        assert.equal(rule.relations.includes('connector'), !['sequence', 'timing', 'gantt'].includes(type), `${type}: plain connectors, except where positions come from meaning`);
        assert.deepEqual(paletteFor(type, T).library, ['shape']);
        assert.ok(!paletteFor(type, T).elements.some((e) => e.kind === 'shape'), 'placed from the library, not from one palette entry');
    }
    const result = validateStencil(basic, { schema });
    assert.deepEqual(result.issues, []);
    assert.equal(basic.format, STENCIL_FORMAT);
    assert.ok(basic.shapes.length >= 10);
    assert.equal(new Set(basic.shapes.map((s) => s.id)).size, basic.shapes.length);
    for (const s of basic.shapes) assert.deepEqual(validateShape(s, { schema }), [], s.id);
    assert.deepEqual(Object.keys(SHAPE_OPS), schema.$defs.shapeOp.properties.op.enum, 'one entry per step the schema allows');
});

test('a definition is checked by the schema and step by step; a stencil file as a whole', () => {
    assert.deepEqual(shapeIssues(shape('database')), []);
    const bad = { id: 'x', w: 10, h: 10, ops: [{ op: 'rect', x: 0, y: 0 }, { op: 'polygon', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, { op: 'path', d: 'L 1 1' }, { op: 'text', x: 0, y: 0, text: 'ok' }] };
    assert.deepEqual(shapeIssues(bad).map((i) => i.op), [0, 1, 2]);
    assert.match(shapeIssues(bad)[0].message, /step 1 \(rect\) needs "w", "h"/);
    assert.match(validateShape(bad, { schema })[0].message, /needs "w", "h"/);
    // the schema: unknown steps, unknown properties, sizes, paints, path data that is not path data
    const issuesOf = (ops, extra = {}) => validateShape({ id: 'x', w: 10, h: 10, ops, ...extra }, { schema });
    assert.ok(issuesOf([{ op: 'circle', x: 1 }]).length);
    assert.ok(issuesOf([{ op: 'rect', x: 0, y: 0, w: 1, h: 1, onclick: 'x' }]).some((i) => i.message === 'unknown property'));
    assert.ok(issuesOf([{ op: 'rect', x: 0, y: 0, w: 1, h: 1, fill: 'red' }]).some((i) => i.path === '/ops/0/fill'), 'a paint is a token, a hex colour, @stroke / @fill / @text or none');
    assert.deepEqual(issuesOf([{ op: 'rect', x: 0, y: 0, w: 1, h: 1, fill: '@fill', stroke: '#336699' }]), []);
    assert.ok(issuesOf([{ op: 'path', d: 'M 0 0 <script>' }]).length, 'path data is letters and numbers only');
    assert.ok(issuesOf([]).length, 'a shape draws something');
    assert.ok(issuesOf([{ op: 'line', x1: 0, y1: 0, x2: 1, y2: 1 }], { w: 0 }).length);
    assert.ok(validateShape([], { schema }).length && validateShape(null, { schema }).length);

    assert.equal(validateStencil({ format: 'something', shapes: [] }, { schema }).valid, false);
    assert.equal(validateStencil(createStencil('Mine', [shape('cloud')]), { schema }).valid, true);
    const twice = validateStencil(createStencil('Mine', [shape('cloud'), shape('cloud')]), { schema });
    assert.ok(twice.issues.some((i) => i.message.includes('duplicate shape id "cloud"')));
    assert.ok(validateStencil(createStencil('Mine', [bad]), { schema }).issues.some((i) => i.message.startsWith('x: step 1')));

    // merging: same id replaces, new ids are appended, the inputs stay as they were
    const library = [shape('cloud'), shape('star')];
    const bigger = { ...shape('cloud'), w: 260 };
    const merged = mergeShapes(library, [bigger, shape('person'), shape('star')]);
    assert.deepEqual([merged.shapes.map((s) => s.id), merged.added, merged.replaced], [['cloud', 'star', 'person'], ['person'], ['cloud']]);
    assert.deepEqual([merged.shapes[0].w, library[0].w], [260, 130]);
    assert.deepEqual([shapeIdFor('My Server!'), shapeIdFor('資料庫'), shapeIdFor('2 tier', ['shape_2_tier']), shapeIdFor('cloud', ['cloud'])], ['my_server', 'shape', 'shape_2_tier_2', 'cloud_2']);
});

/* ───────────────────────── in a document ───────────────────────── */

test('a shape element is drawn with the definition the document carries, at the size it was drawn at', () => {
    const { doc, id, shapeId } = withShape('database', { x: 300, y: 300 });
    valid(doc);
    assert.equal(shapeId, 'database');
    assert.deepEqual(doc.shapes.map((s) => s.id), ['database']);
    const view = doc.diagrams[0].nodes.find((v) => v.ref === id);
    assert.deepEqual([view.w, view.h, view.x, view.y], [80, 90, 260, 260], 'centred on the point, the size of the definition');
    assert.equal(doc.model.elements.find((e) => e.id === id).name, undefined, 'no name until one is given');
    const node = lay(doc).nodes.find((n) => n.id === id);
    assert.deepEqual([node.content.kind, node.shape, node.rect.w, node.rect.h], ['custom', 'rect', 80, 90]);
    const ops = plan(doc).ops.filter((op) => op.shape === 'database' || op.sx !== undefined);
    assert.equal(ops.length, 2, 'the two steps of the cylinder');
    assert.deepEqual([ops[0].id, ops[0].glyph, ops[0].x, ops[0].y, ops[0].sx, ops[0].sy], [id, 'custom', 260, 260, 1, 1]);
    assert.deepEqual([ops[0].stroke, ops[0].fill, ops[1].fill], ['--cl-text', '--cl-bg', null], '@stroke and @fill are the paints of the node');

    // a name appears where the definition wants it (below, for the cylinder) and joins the outline edges attach to
    updateItem(doc, id, { name: 'Orders DB' });
    const named = lay(doc).nodes.find((n) => n.id === id);
    assert.ok(named.labelBounds && named.labelBounds.y >= named.rect.y + named.rect.h);
    assert.ok(named.anchorRect.h > named.rect.h);
    assert.ok(plan(doc).ops.some((op) => op.op === 'text' && op.text === 'Orders DB' && op.externalLabel));

    // resizing stretches the steps; the element's own style recolours them
    setNodeRect(doc, 'd_domain', id, { x: 260, y: 260, w: 160, h: 90 });
    updateItem(doc, id, { style: { fill: '--cl-primary-light', stroke: '--cl-primary' } });
    valid(doc);
    const wide = plan(doc).ops.find((op) => op.id === id);
    assert.deepEqual([wide.sx, wide.sy, wide.fill, wide.stroke], [2, 1, '--cl-primary-light', '--cl-primary']);

    // the same definition is not added twice; another one under the same id gets an id of its own
    assert.equal(defineShape(doc, shape('database')), 'database');
    assert.equal(defineShape(doc, { ...shape('database'), w: 81 }), 'database_2');
    assert.deepEqual(removeUnusedShapes(doc), ['database_2']);
    assert.deepEqual(doc.shapes.map((s) => s.id), ['database']);
    assert.equal(code(() => defineShape(doc, { id: 'x' })), 'shape');
});

test('every step of the vocabulary is scaled from the box of the definition to the node', () => {
    const definition = {
        id: 'all', w: 100, h: 50, ops: [
            { op: 'rect', x: 10, y: 10, w: 20, h: 10, fill: '@fill' },
            { op: 'roundRect', x: 0, y: 0, w: 100, h: 50, radius: 6, stroke: '#336699', lineWidth: 2 },
            { op: 'ellipse', cx: 50, cy: 25, rx: 10, ry: 5, fill: '@stroke', stroke: 'none' },
            { op: 'line', x1: 0, y1: 25, x2: 100, y2: 25, dash: [4, 2] },
            { op: 'polyline', points: [{ x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }] },
            { op: 'polygon', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], fill: '--cl-warning-light' },
            { op: 'path', d: 'M 0 0 L 100 50' },
            { op: 'path', d: 'M 0 0 L -12 -6 L -12 6 Z', x: 100, y: 25, rotate: 1.5, fixed: true, fill: '@stroke' },
            { op: 'text', x: 50, y: 20, text: 'hi', size: 10, bold: true, align: 'center' },
        ],
    };
    assert.deepEqual(validateShape(definition, { schema }), []);
    const ops = shapeOps(definition, { x: 1000, y: 2000, w: 200, h: 150 }, style);       // twice as wide, three times as high
    assert.deepEqual(ops.map((op) => op.op), definition.ops.map((op) => op.op));
    assert.deepEqual(ops[0], { op: 'rect', x: 1020, y: 2030, w: 40, h: 30, stroke: '--cl-text', lineWidth: 1.5, fill: '--cl-bg' });
    assert.deepEqual([ops[1].radius, ops[1].stroke, ops[1].lineWidth, ops[1].fill], [6, '#336699', 2, null], 'a corner radius and a pen do not stretch');
    assert.deepEqual([ops[2].cx, ops[2].cy, ops[2].rx, ops[2].ry, ops[2].fill, ops[2].stroke], [1100, 2075, 20, 15, '--cl-text', null]);
    assert.deepEqual([ops[3].x2, ops[3].y2, ops[3].dash], [1200, 2075, [4, 2]]);
    assert.deepEqual(ops[4].points, [{ x: 1000, y: 2000 }, { x: 1100, y: 2150 }, { x: 1200, y: 2000 }]);
    assert.equal(ops[5].fill, '--cl-warning-light');
    assert.deepEqual([ops[6].x, ops[6].y, ops[6].sx, ops[6].sy, ops[6].d], [1000, 2000, 2, 3, 'M 0 0 L 100 50'], 'path data keeps its numbers and is stretched when painted');
    assert.deepEqual([ops[7].x, ops[7].y, ops[7].rotate, ops[7].sx, ops[7].fill], [1200, 2075, 1.5, undefined, '--cl-text'], 'a fixed path only follows its place');
    assert.deepEqual(ops[8], { op: 'text', x: 1100, y: 2060, text: 'hi', font: { size: 10, bold: true, italic: false, mono: false }, color: '--cl-text', align: 'center', baseline: 'top', underline: false });
});

test('a shape element without its definition is an error the document shows instead of hiding', () => {
    const { doc, id } = withShape('cloud');
    assert.equal(code(() => addElement(doc, 'd_domain', 'shape', { ...T, x: 0, y: 0, props: { shape: 'nowhere' } })), 'shape');
    assert.equal(code(() => addElement(doc, 'd_domain', 'shape', { ...T, x: 0, y: 0 })), 'shape');
    doc.shapes = [];
    assert.ok(errorsOf(doc).some((m) => m.includes('uses shape "cloud", which the document does not define')));
    const node = lay(doc).nodes.find((n) => n.id === id);
    assert.equal(node.content.definition, null);
    assert.ok(plan(doc).ops.some((op) => op.missingShape && op.id === id), 'drawn as a dashed box');
    doc.shapes = [shape('cloud'), shape('cloud')];
    assert.ok(errorsOf(doc).some((m) => m.includes('duplicate shape id "cloud"')));
    doc.shapes = [{ ...shape('cloud'), ops: [{ op: 'rect', x: 0, y: 0 }] }];
    assert.ok(errorsOf(doc).some((m) => m.includes('shape "cloud": step 1 (rect) needs')));
    assert.equal(lay(doc).nodes.find((n) => n.id === id).shape, 'ellipse', 'the cloud is attached to along an ellipse');
});

test('copy and paste take the definition along, also into a document that lacks it', () => {
    const { doc, id } = withShape('person');
    const clip = copyItems(doc, 'd_domain', [id, 'c_order']);
    assert.deepEqual(clip.shapes.map((s) => s.id), ['person']);
    const other = createEmptyDocument({ diagramType: 'usecase' });
    const pasted = pasteItems(other, 'd_1', clip, { rules });
    valid(other);
    assert.deepEqual(other.shapes.map((s) => s.id), ['person']);
    assert.deepEqual(other.model.elements.map((e) => [e.kind, e.shape]), [['shape', 'person']], 'the class does not fit a use case diagram; the shape does');
    assert.equal(pasted.elements.length, 1);
    // a document that has another shape under that id keeps it: the pasted one gets a new id and the element follows
    const clash = createEmptyDocument({ diagramType: 'class' });
    clash.shapes = [{ ...shape('person'), h: 61 }];
    pasteItems(clash, 'd_1', clip, { rules });
    valid(clash);
    assert.deepEqual(clash.shapes.map((s) => s.id), ['person', 'person_2']);
    assert.equal(clash.model.elements.find((e) => e.kind === 'shape').shape, 'person_2');
});

/* ───────────────────────── plain connectors ───────────────────────── */

test('a connector needs a custom shape at one end at least: UML elements are joined by UML relations', () => {
    const { doc, id } = withShape('database');
    assert.equal(canConnect(doc, 'd_domain', 'connector', 'c_order', id, { rules }).ok, true);
    assert.equal(canConnect(doc, 'd_domain', 'connector', id, 'c_order', { rules }).ok, true);
    assert.equal(canConnect(doc, 'd_domain', 'connector', id, id, { rules }).ok, true);
    assert.deepEqual(canConnect(doc, 'd_domain', 'connector', 'c_order', 'c_item', { rules }).reason, 'either-kind');
    assert.equal(canConnect(doc, 'd_domain', 'association', 'c_order', id, { rules }).ok, true, 'the rules for the UML kinds are as they were');
    const made = addRelation(doc, 'd_domain', 'connector', 'c_order', id, { ...T, props: { name: 'stores', targetHead: 'filledTriangle', lineStyle: 'dashed' } });
    valid(doc);
    const edge = lay(doc).edges.find((e) => e.id === made.id);
    assert.deepEqual([edge.sourceHead, edge.targetHead, edge.dash], ['none', 'filledTriangle', notation.lineStyles.dashed]);
    assert.ok(edge.labels.some((l) => l.key === 'name' && l.text === 'stores'));
    updateItem(doc, made.id, { targetHead: '', lineStyle: '' });
    const plainEdge = lay(doc).edges.find((e) => e.id === made.id);
    assert.deepEqual([plainEdge.targetHead, plainEdge.dash], ['none', []], 'a solid line without arrowheads unless the relation says otherwise');

    // the validator holds the line too
    doc.model.relations.push({ id: 'bad_1', kind: 'connector', source: 'c_order', target: 'c_item' });
    doc.diagrams[0].edges.push({ ref: 'bad_1' });
    assert.ok(errorsOf(doc).some((m) => m.includes('relation "bad_1" (connector) needs a shape, ')));
    doc.model.relations.pop();
    doc.diagrams[0].edges.pop();
    doc.model.relations.find((r) => r.id === 'r_order_item').targetHead = 'open';
    assert.ok(errorsOf(doc).some((m) => m.includes('"r_order_item" (association) cannot set its own line style or arrowheads')));
    // where positions come from meaning there is nothing to connect a line to
    assert.equal(canConnect(sample('sequence-diagram'), sample('sequence-diagram').diagrams[0].id, 'connector', 'a', 'b', { rules }).reason, 'diagram-kind');
});

/* ───────────────────────── capturing ───────────────────────── */

test('part of a diagram becomes a shape definition: the ops the canvas paints, moved to start at 0,0', () => {
    const doc = sample('class-diagram');
    const before = cloneJson(doc);
    const captured = captureShape(doc, 'd_domain', ['c_payment', 'c_card'], { notation, rules, measurer, id: 'payments', name: 'Payments' });
    assert.deepEqual(doc, before, 'capturing changes nothing');
    assert.deepEqual(validateShape(captured, { schema }), []);
    assert.deepEqual([captured.id, captured.name, captured.label, captured.w, captured.h], ['payments', 'Payments', 'below', 200, 300]);
    const kinds = captured.ops.map((op) => op.op);
    assert.ok(kinds.includes('rect') && kinds.includes('text') && kinds.includes('polyline') && kinds.includes('path'), 'two classes, their text, the generalization and its arrowhead');
    const frame = captured.ops.find((op) => op.op === 'rect');
    assert.deepEqual([frame.x, frame.y, frame.w, frame.h, frame.stroke, frame.fill], [0, 0, 200, 100, '@stroke', '@fill'], 'the default colours of the picture become the colours of whoever uses the shape');
    assert.ok(captured.ops.filter((op) => op.op === 'text').some((op) => op.text === 'Payment' && op.bold && op.align === 'center' && op.color === '@text'));
    const head = captured.ops.find((op) => op.op === 'path');
    assert.deepEqual([head.fixed, head.fill], [true, '@fill'], 'an arrowhead keeps its size when the shape is resized');
    assert.ok(captured.ops.every((op) => !('id' in op) && !('glyph' in op)), 'only what the schema of a step allows');
    assert.equal(captureShape(doc, 'd_domain', ['r_card_gen'], { notation, rules, measurer, id: 'x' }), null, 'no node chosen');

    // used like any other shape: a node drawn with it paints the same picture, scaled
    const shapeId = defineShape(doc, captured);
    const made = addElement(doc, 'd_domain', 'shape', { ...T, x: 1200, y: 600, props: { shape: shapeId } });
    valid(doc);
    const node = lay(doc).nodes.find((n) => n.id === made.id);
    assert.deepEqual([node.rect.w, node.rect.h], [200, 300]);
    const texts = plan(doc).ops.filter((op) => op.op === 'text' && op.text === 'CardPayment');
    assert.equal(texts.length, 2, 'the class itself and its picture inside the shape');
    // a captured shape that contains a custom shape carries that shape's steps, not a reference to it
    const nested = captureShape(doc, 'd_domain', [made.id], { notation, rules, measurer, id: 'again' });
    assert.deepEqual(validateShape(nested, { schema }), []);
    assert.ok(nested.ops.length >= captured.ops.length);

    const fromPlan = shapeFromPlan({ ops: [{ op: 'line', x1: 10, y1: 10, x2: 30, y2: 10, stroke: '#112233', lineWidth: 20 }], style }, { x: 10, y: 0, w: 20, h: 20 }, { id: 'l' });
    assert.deepEqual(fromPlan, { id: 'l', w: 20, h: 20, label: 'below', outline: 'rect', ops: [{ op: 'line', x1: 0, y1: 10, x2: 20, y2: 10, stroke: '#112233', lineWidth: 8 }] });
});

test('a shape of the usecase or any other diagram type: placed, connected and laid out the same way', () => {
    const doc = createEmptyDocument({ diagramType: 'deployment' });
    const id = defineShape(doc, shape('cloud'));
    const cloud = addElement(doc, 'd_1', 'shape', { ...T, x: 200, y: 100, props: { shape: id, name: 'Internet' } });
    const server = addElement(doc, 'd_1', 'node', { ...T, x: 500, y: 100 });
    addRelation(doc, 'd_1', 'connector', cloud.id, server.id, { ...T, routing: 'curved' });
    valid(doc);
    const layout = lay(doc);
    assert.equal(layout.edges.length, 1);
    assert.equal(layout.edges[0].curved, true);
    assert.ok(plan(doc).ops.some((op) => op.op === 'text' && op.text === 'Internet'), 'the name sits in the middle of the cloud');
    assert.equal(getDiagram(doc, 'd_1').nodes.length, 2);
});
