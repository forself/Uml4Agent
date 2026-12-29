// What the Studio offers for the clipboard, arranging and connectors is declared in its JSON definitions:
// the page (buttons and the Arrange menu), the forms (a connector's own properties, an association's members),
// the strings in both languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fieldNamesFor, buildFormDefinition, readValues, buildPatches, CODECS } from '../../src/frontend/studio/form-codec.js';
import { updateItem, updateView } from '../../src/frontend/uml/model/edit.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { root, readJson, sample, schema, rules } from './helpers.mjs';

const forms = readJson('src/frontend/studio/uml-element-forms.json');
const page = readJson('src/frontend/uml-studio.page.json');

function nodesOf(definition) {
    const nodes = [];
    const walk = (node) => { nodes.push(node); for (const child of node.children || []) walk(child); for (const tab of node.tabs || []) walk(tab.content); };
    walk(definition.root);
    return Object.fromEntries(nodes.map((n) => [n.id, n]));
}

test('the page declares Copy, Paste and the Arrange menu, wired to their commands and enabled by state', () => {
    const byId = nodesOf(page);
    assert.deepEqual([byId.copy.events, byId.copy.bindings], [{ onClick: 'uml.copy' }, { disabled: 'uml.cannotCopy' }]);
    assert.deepEqual([byId.paste.events, byId.paste.bindings], [{ onClick: 'uml.paste' }, { disabled: 'uml.cannotPaste' }]);
    assert.deepEqual([byId.arrange.component, byId.arrange.events, byId.arrange.bindings], ['Dropdown', { onChange: 'uml.arrange' }, { items: 'uml.arrangeActions' }]);
    // every entry of the menu, every command and every refusal has its words in both languages
    const controller = readFileSync(path.join(root, 'src/frontend/studio/controller.js'), 'utf8');
    const actions = JSON.parse(/const ARRANGE_ACTIONS = (\[[^\]]+\]);/.exec(controller)[1].replace(/'/g, '"'));
    assert.deepEqual(actions, [
        'left', 'center', 'right', 'top', 'middle', 'bottom', 'horizontal', 'vertical',
        'front', 'forward', 'backward', 'back', 'group', 'ungroup', 'reverse', 'reset',
    ]);
    for (const command of ['uml.copy', 'uml.cut', 'uml.paste', 'uml.duplicate', 'uml.arrange']) assert.ok(controller.includes(`'${command}':`), command);
    const edit = readFileSync(path.join(root, 'src/frontend/uml/model/edit.js'), 'utf8');
    const codes = new Set([...edit.matchAll(/new EditError\('([a-z-]+)'/g)].map((m) => m[1]));
    return import('../../src/frontend/studio/locale.js').then(({ Locale }) => {
        const lookup = (lang, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), Locale._strings[lang].umlStudio);
        for (const lang of ['zh-TW', 'en']) {
            for (const action of actions) assert.equal(typeof lookup(lang, `arrange.${action}`), 'string', `${lang}: arrange.${action}`);
            for (const code of codes) assert.equal(typeof lookup(lang, `msg.reject.${code}`), 'string', `${lang}: msg.reject.${code} (thrown by edit.js)`);
        }
    });
});

test('a connector has properties of its own in every relation form: routing, connection sides, line colour and width', () => {
    for (const [kind, names] of Object.entries(forms.relations)) {
        assert.ok(names.includes('strokeWidth') && names.includes('stroke'), `${kind}: colour, width`);
        // (a relation whose path its diagram decides — a wire between pins, a dependency of a Gantt chart, a bone of a fishbone:
        // `kind@type`, a form for a diagram that lays itself out — has none of these)
        const laidOut = Object.values(rules.placement[kind.split('@')[1]] || {}).includes('arranged');
        if (rules.relationEnds[kind]?.ownPath || laidOut) { assert.ok(!names.includes('routing') && !names.includes('sourceAnchorSide'), `${kind}: no routing to choose`); continue; }
        assert.ok(names.includes('routing'), `${kind}: routing`);
        assert.ok(names.includes('sourceAnchorSide'), `${kind}: connection side`);
    }
    assert.deepEqual(forms.fields.routing.options.map((o) => o.value), ['straight', 'orthogonal', 'auto', 'curved']);
    assert.deepEqual(forms.fields.sourceAnchorSide.options.map((o) => o.value), ['auto', 'top', 'right', 'bottom', 'left']);
    assert.deepEqual([forms.fields.sourceAnchorSide.target, forms.fields.sourceAnchorSide.path, forms.fields.strokeWidth.path], ['view', 'sourceAnchor.side', 'style.lineWidth']);
    assert.deepEqual([CODECS.anchorSide.toForm(undefined), CODECS.anchorSide.toModel('auto').value, CODECS.anchorSide.toModel('left').value], ['auto', null, 'left']);
    assert.deepEqual([CODECS.optionalNumber.toForm(undefined), CODECS.optionalNumber.toForm(3), CODECS.optionalNumber.toModel('default').value, CODECS.optionalNumber.toModel('2').value], ['default', '3', null, 2]);

    // through the form: only what was changed is patched, and the result is a valid document
    const doc = sample('class-connectors');
    const names = fieldNamesFor(forms, { type: 'relation', kind: 'dependency', diagramType: 'class' });
    const item = doc.model.relations.find((r) => r.id === 'd_course_room');
    const view = doc.diagrams[0].edges.find((v) => v.ref === 'd_course_room');
    const sources = { item, view, diagram: doc.diagrams[0], document: doc };
    const values = readValues(forms, names, sources);
    assert.deepEqual([values.routing, values.sourceAnchorSide, values.strokeWidth], ['straight', 'auto', 'default']);
    assert.deepEqual(buildPatches(forms, names, values, sources).patches, { item: {}, view: {}, diagram: {}, document: {}, export: {}, code: {} }, 'an untouched form changes nothing');
    const { patches, errors } = buildPatches(forms, names, { ...values, routing: 'auto', targetAnchorSide: 'right', strokeWidth: '3' }, sources);
    assert.deepEqual(errors, []);
    assert.deepEqual(patches.view, { routing: 'auto', targetAnchor: { side: 'right' } });
    assert.deepEqual(patches.item, { style: { lineWidth: 3 } });
    updateItem(doc, item.id, patches.item);
    updateView(doc, 'd_connectors', item.id, patches.view);
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    const back = buildPatches(forms, names, { ...readValues(forms, names, sources), targetAnchorSide: 'auto', strokeWidth: 'default' }, sources).patches;
    assert.deepEqual([back.view, back.item], [{ targetAnchor: null }, { style: null }], 'back to automatic removes the properties');
});

test('an association is edited as an entity: its form has the attributes and operations of a class', () => {
    const names = fieldNamesFor(forms, { type: 'relation', kind: 'association', diagramType: 'class' });
    assert.deepEqual(names.slice(0, 4), ['name', 'stereotypes', 'attributes', 'operations']);
    for (const kind of Object.keys(forms.relations)) {
        if (kind !== 'association') assert.equal(forms.relations[kind].includes('attributes') || forms.relations[kind].includes('operations'), false, `${kind}: only an association can be an association class`);
    }
    const doc = sample('class-connectors');
    const item = doc.model.relations.find((r) => r.id === 'r_teaches');
    const view = doc.diagrams[0].edges.find((v) => v.ref === 'r_teaches');
    const sources = { item, view, diagram: doc.diagrams[0], document: doc };
    const values = readValues(forms, names, sources);
    assert.deepEqual([values.attributes, values.operations], ['', '']);
    const { patches, errors } = buildPatches(forms, names, { ...values, attributes: '- since : Date\n+ hours : int = 2 {readOnly}', operations: '+ book(room : Room) : boolean' }, sources);
    assert.deepEqual(errors, []);
    assert.deepEqual(patches.item, {
        attributes: [{ visibility: '-', name: 'since', type: 'Date' }, { visibility: '+', name: 'hours', type: 'int', default: '2', isReadOnly: true }],
        operations: [{ visibility: '+', name: 'book', params: [{ name: 'room', type: 'Room' }], returnType: 'boolean' }],
    });
    updateItem(doc, item.id, patches.item);
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    const definition = buildFormDefinition(forms, names);
    assert.deepEqual(definition.fields.slice(2, 4).map((f) => f.fieldType), ['memo', 'memo']);
    const bad = buildPatches(forms, names, { ...values, attributes: ': no name' }, sources);
    assert.equal(bad.errors.length, 1, 'a line that is not an attribute is reported, not dropped');
});
