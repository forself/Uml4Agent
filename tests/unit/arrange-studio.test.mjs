// What the Studio offers for groups, layers, drawing order, curves, line jumps, find & replace and the shape library
// is declared in its JSON definitions: the page (Layers and Find tabs, the palette's shapes, the Arrange menu), the
// shape library dialog, the forms (connector, shape, line jumps) and the strings in both languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fieldNamesFor, buildFormDefinition, readValues, buildPatches, CODECS } from '../../src/frontend/studio/form-codec.js';
import { addElement, addRelation, defineShape, updateItem, updateView, updateDiagram } from '../../src/frontend/uml/model/edit.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { root, readJson, sample, schema, rules, defaults, notation, umlNotation } from './helpers.mjs';

const forms = readJson('src/frontend/studio/uml-element-forms.json');
const page = readJson('src/frontend/uml-studio.page.json');
const libraryPage = readJson('src/frontend/studio/shape-library.page.json');
const stencil = readJson('src/frontend/stencils/basic.stencil.json');
const controller = readFileSync(path.join(root, 'src/frontend/studio/controller.js'), 'utf8');

function nodesOf(definition) {
    const nodes = [];
    const walk = (node) => { nodes.push(node); for (const child of node.children || []) walk(child); for (const tab of node.tabs || []) walk(tab.content); };
    walk(definition.root);
    return nodes;
}
const byId = (definition) => Object.fromEntries(nodesOf(definition).map((n) => [n.id, n]));
const wiring = (node) => [node.component, node.bindings || {}, node.events || {}];

test('the Layers tab: the list of layers, the layer in use and what can be done to it', () => {
    const nodes = byId(page);
    assert.deepEqual(wiring(nodes['layers-list']), ['List', { items: 'uml.layers', activeId: 'uml.activeLayer' }, { onItemClick: 'uml.pick-layer' }]);
    const buttons = Object.fromEntries(['layer-add', 'layer-remove', 'layer-up', 'layer-down', 'layer-rename', 'layer-assign', 'layer-select'].map((id) => [id, nodes[id].events.onClick]));
    assert.deepEqual(buttons, {
        'layer-add': 'uml.add-layer', 'layer-remove': 'uml.remove-layer', 'layer-up': 'uml.layer-up', 'layer-down': 'uml.layer-down',
        'layer-rename': 'uml.rename-layer', 'layer-assign': 'uml.assign-layer', 'layer-select': 'uml.select-layer',
    });
    for (const id of Object.keys(buttons)) assert.deepEqual(nodes[id].bindings, id === 'layer-add' ? undefined : { disabled: 'uml.noLayer' }, `${id}: needs a layer`);
    assert.deepEqual(wiring(nodes['layer-visible']), ['ToggleSwitch', { checked: 'uml.layerVisible' }, { onChange: 'uml.toggle-layer-visible' }]);
    assert.deepEqual(wiring(nodes['layer-locked']), ['ToggleSwitch', { checked: 'uml.layerLocked' }, { onChange: 'uml.toggle-layer-locked' }]);
    assert.deepEqual([nodes['layer-name'].component, nodes['layer-name'].bindings], ['TextInput', { value: 'uml.layerName' }]);
    assert.deepEqual(nodes['layers-hint'].bindings, { text: 'uml.layersHint' });
});

test('the Find tab: what to look for, how, the results, and replacing one or all', () => {
    const nodes = byId(page);
    assert.deepEqual(wiring(nodes['find-text']), ['TextInput', {}, { onChange: 'uml.find' }], 'the search runs as one types');
    assert.equal(nodes['replace-text'].component, 'TextInput');
    assert.deepEqual(['find-case', 'find-word', 'find-here'].map((id) => [nodes[id].bindings.checked, nodes[id].events.onChange]),
        [['uml.findCase', 'uml.find-case'], ['uml.findWord', 'uml.find-word'], ['uml.findHere', 'uml.find-here']]);
    assert.deepEqual([nodes['find-run'].events, nodes['find-replace'].events, nodes['find-replace-all'].events],
        [{ onClick: 'uml.find' }, { onClick: 'uml.replace-one' }, { onClick: 'uml.replace-all' }]);
    assert.deepEqual([nodes['find-replace'].bindings, nodes['find-replace-all'].bindings], [{ disabled: 'uml.cannotReplace' }, { disabled: 'uml.cannotReplaceAll' }]);
    assert.deepEqual(wiring(nodes['find-results']), ['List', { items: 'uml.findResults', activeId: 'uml.findActive' }, { onItemClick: 'uml.find-pick' }]);
    assert.deepEqual(nodes['find-summary'].bindings, { text: 'uml.findSummary' });
});

test('the palette lists the shapes of the library; every command and state the page names exists in the controller', () => {
    const nodes = byId(page);
    assert.deepEqual(wiring(nodes['palette-shapes']), ['List', { items: 'uml.paletteShapes', activeId: 'uml.activeTool' }, { onItemClick: 'uml.pick-tool' }]);
    assert.deepEqual(nodes['shape-library'].events, { onClick: 'uml.shape-library' });
    const all = nodesOf(page);
    for (const node of all) {
        for (const command of Object.values(node.events || {})) assert.ok(controller.includes(`'${command}':`), `command ${command} (${node.id})`);
        for (const statePath of Object.values(node.bindings || {})) assert.match(controller, new RegExp(`\\b${statePath.split('.')[1]}:`), `state ${statePath} (${node.id})`);
        if (node.type === 'component') assert.deepEqual(Object.keys(node).filter((k) => !['type', 'id', 'component', 'options', 'bindings', 'events'].includes(k)), [], `${node.id}: only the keys a component node may have`);
    }
    const ids = all.map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length, 'ids are unique');
});

test('shape-library.page.json: a tool page of its own, bound to lib.* state and commands, with a diagram component as preview', () => {
    assert.match(libraryPage.name, /^[A-Z][A-Za-z0-9]*Page$/);
    assert.equal(libraryPage.type, 'tool');
    const nodes = nodesOf(libraryPage);
    const ids = nodes.map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) assert.match(id, /^[a-z][a-z0-9_-]*$/);
    const commands = new Set();
    const bindings = new Set();
    for (const node of nodes) {
        for (const command of Object.values(node.events || {})) commands.add(command);
        for (const statePath of Object.values(node.bindings || {})) bindings.add(statePath);
        if (node.type === 'component') assert.deepEqual(Object.keys(node).filter((k) => !['type', 'id', 'component', 'options', 'bindings', 'events'].includes(k)), [], `${node.id}: only the keys a component node may have`);
    }
    assert.deepEqual([...commands].sort(), ['lib.apply', 'lib.capture', 'lib.close', 'lib.export', 'lib.import', 'lib.new', 'lib.pick', 'lib.remove', 'lib.reset']);
    for (const command of commands) assert.ok(controller.includes(`'${command}':`), `${command} is a command of the dialog`);
    assert.deepEqual([...bindings].sort(), ['lib.active', 'lib.json', 'lib.shapes', 'lib.status', 'lib.summary']);
    const preview = nodes.find((n) => n.id === 'lib-preview');
    assert.deepEqual([preview.component, preview.options.editable, preview.options.showGrid], ['UmlDiagram', false, false], 'the preview is drawn by the diagram component, read-only');
    assert.equal(nodes.find((n) => n.id === 'lib-json').component, 'TextArea');
    // the app loads the dialog and the stencil as definitions, like every other one
    const app = readFileSync(path.join(root, 'src/frontend/app.js'), 'utf8');
    assert.ok(app.includes("url('./studio/shape-library.page.json')") && app.includes("url('./stencils/basic.stencil.json')"));
});

test('forms: a connector chooses its line and arrowheads, a shape has a name and colours, a diagram its line jumps', () => {
    assert.deepEqual(fieldNamesFor(forms, { type: 'relation', kind: 'connector', diagramType: 'class' }),
        ['name', 'lineStyle', 'sourceHead', 'targetHead', 'routing', 'sourceAnchorSide', 'targetAnchorSide', 'stroke', 'strokeWidth', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'shape', diagramType: 'class' }), ['name', 'fill', 'stroke', 'documentation']);
    assert.ok(fieldNamesFor(forms, { type: 'diagram', diagramType: 'class' }).includes('lineJumps'));
    assert.ok(!fieldNamesFor(forms, { type: 'diagram', diagramType: 'sequence' }).includes('lineJumps'), 'a sequence diagram has no connectors that cross');
    for (const [kind, names] of Object.entries(forms.relations)) {
        // (the plain lines of the diagram types of everyday use choose theirs as well: rules.styledLines)
        if (!rules.styledLines.includes(kind)) assert.ok(!names.includes('lineStyle') && !names.includes('targetHead'), `${kind}: a UML relation is drawn the way UML says`);
        else assert.ok(names.includes('lineStyle') && names.includes('targetHead'), `${kind}: chooses its line`);
    }
    // the arrowheads offered are the ones of the notation table, and the ones the schema allows
    // (the line ends and line patterns of other families — the crow's foot of an ER relationship, the frame of a BPMN group — are not there to choose from)
    assert.deepEqual(forms.fields.targetHead.options.map((o) => o.value), Object.keys(umlNotation.arrowheads));
    assert.deepEqual(forms.fields.sourceHead.options.map((o) => o.value), schema.$defs.arrowhead.enum);
    assert.deepEqual(forms.fields.lineStyle.options.map((o) => o.value), Object.keys(umlNotation.lineStyles));
    assert.deepEqual(forms.fields.lineJumps.options.map((o) => o.value), schema.$defs.diagram.properties.lineJumps.enum);
    assert.deepEqual(forms.fields.routing.options.map((o) => o.value).sort(), [...schema.$defs.edge.properties.routing.enum].sort(), 'every routing of the schema can be chosen');

    // the choice codec: the default option is what an absent property means
    const def = forms.fields.lineStyle;
    assert.deepEqual([CODECS.choice.toForm(undefined, def), CODECS.choice.toForm('dashed', def)], ['solid', 'dashed']);
    assert.deepEqual([CODECS.choice.toModel('solid', def).value, CODECS.choice.toModel('dotted', def).value], [null, 'dotted']);

    // through the form to a valid document
    const doc = sample('class-diagram');
    const shapeId = defineShape(doc, stencil.shapes.find((s) => s.id === 'database'));
    const shape = addElement(doc, 'd_domain', 'shape', { rules, defaults, notation, x: 900, y: 600, props: { shape: shapeId } });
    const line = addRelation(doc, 'd_domain', 'connector', 'c_order', shape.id, { rules, defaults });
    const names = fieldNamesFor(forms, { type: 'relation', kind: 'connector', diagramType: 'class' });
    const item = doc.model.relations.find((r) => r.id === line.id);
    const view = doc.diagrams[0].edges.find((v) => v.ref === line.id);
    const sources = { item, view, diagram: doc.diagrams[0], document: doc };
    const values = readValues(forms, names, sources);
    assert.deepEqual([values.lineStyle, values.sourceHead, values.targetHead, values.routing], ['solid', 'none', 'none', 'straight']);
    assert.deepEqual(buildPatches(forms, names, values, sources).patches, { item: {}, view: {}, diagram: {}, document: {}, export: {}, code: {} }, 'an untouched form changes nothing');
    const { patches, errors } = buildPatches(forms, names, { ...values, lineStyle: 'dashed', targetHead: 'open', routing: 'curved' }, sources);
    assert.deepEqual([errors, patches.item, patches.view], [[], { lineStyle: 'dashed', targetHead: 'open' }, { routing: 'curved' }]);
    updateItem(doc, line.id, patches.item);
    updateView(doc, 'd_domain', line.id, patches.view);
    const diagramNames = fieldNamesFor(forms, { type: 'diagram', diagramType: 'class' });
    const diagramSources = { item: null, view: null, diagram: doc.diagrams[0], document: doc };
    const jump = buildPatches(forms, diagramNames, { ...readValues(forms, diagramNames, diagramSources), lineJumps: 'arc' }, diagramSources).patches.diagram;
    assert.deepEqual(jump, { lineJumps: 'arc' });
    updateDiagram(doc, 'd_domain', jump);
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    const back = buildPatches(forms, names, { ...readValues(forms, names, sources), lineStyle: 'solid', targetHead: 'none' }, sources).patches.item;
    assert.deepEqual(back, { lineStyle: null, targetHead: null }, 'back to the defaults removes the properties');
    assert.deepEqual(buildFormDefinition(forms, names).fields.slice(1, 4).map((f) => f.fieldType), ['select', 'select', 'select']);
});

test('every string of the new definitions and menus exists in zh-TW and in English', async () => {
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    await import('../../src/frontend/uml/components/UmlDiagram/locale.js');
    const lookup = (lang, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), Locale._strings[lang]);
    const keys = new Set();
    for (const definition of [page, libraryPage, forms]) for (const m of JSON.stringify(definition).matchAll(/"i18n:([A-Za-z0-9_.-]+)"/g)) keys.add(m[1]);
    // the Arrange menu and the keys the controller builds at run time
    const actions = JSON.parse(/const ARRANGE_ACTIONS = (\[[^\]]+\]);/.exec(controller)[1].replace(/'/g, '"'));
    for (const action of actions) keys.add(`umlStudio.arrange.${action}`);
    for (const key of ['shapes.added', 'shapes.applied', 'layers.items', 'layers.active', 'layers.hidden', 'layers.lockedTag', 'find.more', 'find.summary', 'find.none', 'find.empty']) keys.add(`umlStudio.${key}`);
    // the shapes the library starts with are listed under a translated name
    for (const shape of stencil.shapes) keys.add(`umlStudio.shapeName.${shape.id}`);
    for (const kind of ['shape', 'connector']) keys.add(`umlDiagram.kind.${kind}`);
    // refusals of the edit API and of the connect rules
    const edit = readFileSync(path.join(root, 'src/frontend/uml/model/edit.js'), 'utf8');
    for (const m of edit.matchAll(/new EditError\('([a-z-]+)'/g)) keys.add(`umlStudio.msg.reject.${m[1]}`);
    for (const m of edit.matchAll(/fail\('([a-z-]+)'/g)) keys.add(`umlStudio.msg.reject.${m[1]}`);
    assert.ok(keys.size > 150, `${keys.size} keys checked`);
    for (const lang of ['zh-TW', 'en']) {
        const missing = [...keys].filter((key) => typeof lookup(lang, key) !== 'string' || !lookup(lang, key));
        assert.deepEqual(missing, [], `${lang}: missing strings`);
    }
    assert.ok(['front', 'forward', 'backward', 'back', 'group', 'ungroup'].every((action) => actions.includes(action)));
});
