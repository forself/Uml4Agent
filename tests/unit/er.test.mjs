// The ER family: its own legend file merged into the notation table, the entity (a table of attributes with keys),
// the relationship (cardinalities at its ends in crow's foot notation, dashed when not identifying), the er diagram
// type, the property forms, and the import of Mermaid erDiagram / PlantUML entity diagrams.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { mergeNotation } from '../../src/frontend/uml/notation/merge.js';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import {
    addDiagram, addElement, addRelation, updateItem, canConnect, paletteFor, familyOfDiagram, familyOfKind, foreignItems, diagramCatalog, defineShape, EditError,
} from '../../src/frontend/uml/model/edit.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram, resolveHeads } from '../../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { parseColumn, columnToText } from '../../src/frontend/uml/render/text-parse.js';
import { fieldNamesFor, readValues, buildPatches } from '../../src/frontend/studio/form-codec.js';
import { importDiagramText } from '../../src/frontend/uml/import/index.js';
import { parsePlantUml } from '../../src/frontend/uml/import/plantuml.js';
import { root, readJson, sample, schema, rules, defaults, notation, umlNotation, erNotation, measurer, golden } from './helpers.mjs';

const tables = { rules, defaults, notation };
const forms = readJson('src/frontend/studio/uml-element-forms.json');
const errorsOf = (doc) => validateDocument(doc, { schema, rules }).issues.filter((i) => i.severity === 'error').map((i) => i.message);
const fixture = (name) => readFileSync(path.join(root, 'tests', 'fixtures', 'import', name), 'utf8');

function newEr() {
    const doc = createEmptyDocument({ name: 'T' });
    const { id } = addDiagram(doc, 'er', { rules, defaults });
    return { doc, id };
}

test('every family has a legend file of its own; they are merged into one table and may not redefine each other', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.equal(umlNotation.elements.entity, undefined, 'the UML legend says nothing about entities');
    assert.deepEqual([erNotation.family, Object.keys(erNotation.elements), Object.keys(erNotation.relations)], ['er', ['entity'], ['relationship']]);
    assert.deepEqual([Object.keys(notation.families).slice(0, 2), Object.keys(notation.families).sort()], [['uml', 'er'], [...rules.families.order].sort()]);
    assert.equal(notation.families.uml.spec, umlNotation.spec);
    assert.deepEqual([notation.elements.class, notation.relations.association, notation.arrowheads.open], [umlNotation.elements.class, umlNotation.relations.association, umlNotation.arrowheads.open], 'UML entries are untouched');
    assert.ok(notation.shapePrimitives.includes('entityTable') && notation.shapePrimitives.includes('compartmentBox'));
    assert.deepEqual(Object.values(notation.cardinalityHeads).every((head) => notation.arrowheads[head]), true);
    assert.throws(() => mergeNotation(umlNotation, { family: 'x', elements: { class: { shape: 'rect' } } }), /elements\.class is already defined/);
    assert.throws(() => mergeNotation(umlNotation, { family: 'x', arrowheads: { open: { d: '' } } }), /arrowheads\.open is already defined/);
    assert.equal(mergeNotation(umlNotation).elements.entity, undefined);
    // a legend that names an unknown line end or line style is reported by the check of the tables
    const broken = mergeNotation(umlNotation, { ...erNotation, cardinalityHeads: { one: 'nope', several: 'erOne' }, relations: { relationship: { ...erNotation.relations.relationship, lineBy: { property: 'isIdentifying', false: 'wavy' } } } });
    const errors = validateTables({ schema, rules, notation: broken, defaults });
    assert.ok(errors.some((e) => e.includes('cardinalityHeads.one "nope" is not an arrowhead')) && errors.some((e) => e.includes('unknown cardinality "several"')) && errors.some((e) => e.includes('"wavy" is not a line style')), errors.join('\n'));
});

test('the er diagram type: the ER family, listed under its family and under structure, with its own palette', () => {
    assert.deepEqual([familyOfDiagram(rules, 'er'), rules.categories.structure.includes('er')], ['er', true]);
    const catalog = diagramCatalog(rules);
    const structure = catalog.find((group) => group.id === 'structure');
    assert.deepEqual([...catalog.slice(0, 2), structure].map((group) => [group.kind, group.id, group.types.length]), [['family', 'uml', 13], ['family', 'er', 2], ['category', 'structure', rules.categories.structure.length]]);
    assert.deepEqual(structure.types.find((entry) => entry.type === 'er'), { type: 'er', family: 'er' });
    const palette = paletteFor('er', { rules });
    assert.deepEqual([palette.elements.map((e) => e.kind), palette.relations.map((r) => r.kind), palette.library], [['entity', 'note'], ['relationship', 'anchor', 'connector'], ['shape']]);
    // a note and its anchor belong to whatever family the diagram is of; a custom shape and a plain connector to none
    assert.deepEqual(['entity', 'relationship', 'note', 'anchor', 'shape', 'connector'].map((kind) => familyOfKind(rules, kind, 'er')), ['er', 'er', 'er', 'er', null, null]);
    assert.deepEqual(['class', 'note', 'anchor'].map((kind) => familyOfKind(rules, kind, 'class')), ['uml', 'uml', 'uml']);
    assert.deepEqual(foreignItems(sample('er-diagram'), 'd_er', rules), 0, 'the note of the sample is not a foreign item');
});

test('entities and relationships are edited through the rules: what may join what, cardinalities, weak entities', () => {
    const { doc, id } = newEr();
    const a = addElement(doc, id, 'entity', { ...tables, x: 100, y: 100, props: { name: 'Member', attributes: [{ name: 'id', type: 'int', keys: ['PK'] }] } });
    const b = addElement(doc, id, 'entity', { ...tables, x: 400, y: 100 });
    const note = addElement(doc, id, 'note', { ...tables, x: 100, y: 300, props: { text: 'hello' } });
    const r = addRelation(doc, id, 'relationship', a.id, b.id, { rules, defaults });
    const rel = doc.model.relations.find((x) => x.id === r.id);
    assert.deepEqual([rel.sourceCardinality, rel.targetCardinality, rel.isIdentifying], ['one', 'zeroOrMany', undefined], 'a new relationship is one-to-many');
    assert.equal(doc.model.elements.find((e) => e.id === b.id).name, 'Entity1');
    assert.equal(canConnect(doc, id, 'relationship', a.id, a.id, { rules }).ok, true, 'an entity may relate to itself');
    assert.equal(canConnect(doc, id, 'relationship', a.id, note.id, { rules }).ok, false);
    assert.throws(() => addRelation(doc, id, 'association', a.id, b.id, { rules, defaults }), EditError, 'UML relations are not offered in an ER diagram');
    assert.equal(canConnect(doc, id, 'anchor', note.id, a.id, { rules }).ok, true);
    updateItem(doc, r.id, { isIdentifying: false, targetCardinality: 'oneOrMany' });
    updateItem(doc, b.id, { isWeak: true });
    assert.deepEqual(errorsOf(doc), []);
    // an entity is not part of a class diagram, a class not of an ER diagram
    const { id: classDiagram } = addDiagram(doc, 'class', { rules, defaults });
    assert.throws(() => addElement(doc, classDiagram, 'entity', { ...tables, x: 0, y: 0 }), EditError);
    assert.throws(() => addElement(doc, id, 'class', { ...tables, x: 0, y: 0 }), EditError);
    // what only a relationship says is refused elsewhere
    const c1 = addElement(doc, classDiagram, 'class', { ...tables, x: 0, y: 0 });
    const c2 = addElement(doc, classDiagram, 'class', { ...tables, x: 300, y: 0 });
    const assoc = addRelation(doc, classDiagram, 'association', c1.id, c2.id, { rules, defaults });
    doc.model.relations.find((x) => x.id === assoc.id).sourceCardinality = 'one';
    assert.ok(errorsOf(doc).some((message) => message.includes('only a relationship can')));
    doc.model.elements.find((e) => e.id === a.id).attributes[0].keys = ['PK', 'XX'];
    assert.equal(validateDocument(doc, { schema, rules }).valid, false, 'keys are PK, FK, UK');
});

test('an entity is laid out as a table: header, then rows whose cells line up; a weak entity has rounded corners', () => {
    const doc = sample('er-diagram');
    const layout = layoutDiagram(doc, 'd_er', { notation, rules, measurer });
    const node = (ref) => layout.nodes.find((n) => n.id === ref);
    const member = node('e_member');
    assert.equal(member.content.kind, 'entityTable');
    assert.deepEqual(member.content.header.lines.map((l) => [l.text, l.font.bold, l.align]), [['Member', true, 'center']]);
    assert.deepEqual(member.content.rows.map((row) => row.cells.map((c) => `${c.key}=${c.text}`).join(' | ')),
        ['keys=PK | name=id | type=int', 'keys=UK | name=cardNumber | type=char(10) | marks=NN', 'name=name | type=varchar(80) | marks=NN', 'keys=FK | name=homeBranchId | type=int'],
        'an attribute that must have a value is marked NN; a primary key says that already');
    // a default value is shown with the type
    assert.deepEqual(node('e_loan').content.rows[2].cells.map((c) => c.text), ['takenOn', 'date = CURRENT_DATE', 'NN']);
    // the cells of a column start at the same x; the columns follow each other; a primary key is bold
    const xOf = (key) => [...new Set(member.content.rows.flatMap((row) => row.cells.filter((c) => c.key === key).map((c) => c.x)))];
    assert.deepEqual([xOf('keys').length, xOf('name').length, xOf('type').length], [1, 1, 1]);
    assert.ok(xOf('keys')[0] < xOf('name')[0] && xOf('name')[0] < xOf('type')[0]);
    assert.deepEqual(member.content.rows.map((row) => !!row.cells.find((c) => c.key === 'name').font.bold), [true, false, false, false]);
    const widest = Math.max(...member.content.rows.map((row) => { const last = row.cells[row.cells.length - 1]; return last.x + measurer.width(last.text, last.font); }));
    assert.ok(member.rect.w >= widest + member.content.padding - 0.5, 'the box is wide enough for its widest row');
    assert.ok(member.content.rows[0].y >= member.content.header.height && member.rect.h >= member.content.rows[3].y);
    assert.deepEqual([node('e_item').content.rounded, member.content.rounded], [true, false]);
    // an entity without attributes is just its name, centred; a column nobody uses takes no room
    const { doc: blank, id } = newEr();
    const lone = addElement(blank, id, 'entity', { ...tables, x: 0, y: 0, props: { name: 'Room' } });
    const plain = addElement(blank, id, 'entity', { ...tables, x: 300, y: 0, props: { name: 'Tag', attributes: [{ name: 'label' }, { name: 'colour' }] } });
    const second = layoutDiagram(blank, id, { notation, rules, measurer });
    const room = second.nodes.find((n) => n.id === lone.id);
    assert.deepEqual([room.content.rows.length, room.content.header.height], [0, room.rect.h]);
    const tag = second.nodes.find((n) => n.id === plain.id);
    assert.deepEqual(tag.content.rows.map((row) => row.cells.map((c) => [c.key, c.x])), [[['name', tag.content.padding]], [['name', tag.content.padding]]]);

    // the drawing: a box (rounded for a weak entity), a rule under the header, one text per cell
    const plan = buildRenderPlan(layout, { notation });
    const ops = plan.ops || plan.layers?.flatMap((l) => l.ops) || [];
    assert.ok(ops.some((op) => op.op === 'roundRect' && op.id === 'e_item') && ops.some((op) => op.op === 'rect' && op.id === 'e_member'));
    assert.deepEqual(ops.filter((op) => op.op === 'text' && op.column).length, doc.model.elements.filter((e) => e.kind === 'entity').flatMap((e) => e.attributes.flatMap((a) => [a.keys?.length ? 1 : 0, 1, a.type ? 1 : 0, a.isRequired && !a.keys?.includes('PK') ? 1 : 0])).reduce((s, n) => s + n, 0));
    const { created, expected } = golden('er-diagram.plan.json', plan);
    if (!created) assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
});

test('a relationship shows its cardinalities as crow\'s foot ends and is dashed when it is not identifying', () => {
    const spec = notation.relations.relationship;
    const heads = (source, target) => resolveHeads({ kind: 'relationship', sourceCardinality: source, targetCardinality: target }, spec, notation);
    assert.deepEqual(heads('one', 'zeroOrMany'), { sourceHead: 'erOne', targetHead: 'erZeroOrMany' });
    assert.deepEqual(heads('zeroOrOne', 'oneOrMany'), { sourceHead: 'erZeroOrOne', targetHead: 'erOneOrMany' });
    assert.deepEqual(heads(undefined, 'bogus'), { sourceHead: 'none', targetHead: 'none' }, 'an end that says nothing shows nothing');
    const layout = layoutDiagram(sample('er-diagram'), 'd_er', { notation, rules, measurer });
    const edge = (ref) => layout.edges.find((e) => e.id === ref);
    assert.deepEqual([edge('r_lists').dash, edge('r_takes').dash, edge('r_lists').sourceHead, edge('r_lists').targetHead], [notation.lineStyles.solid, notation.lineStyles.dashed, 'erOne', 'erOneOrMany']);
    assert.deepEqual(edge('r_takes').labels.map((l) => l.text), ['takes']);
    assert.deepEqual(edge('a_weak').dash, notation.lineStyles[notation.relations.anchor.line], 'the anchor of a note keeps its own look');
    // UML relations are not affected by the new rules
    const classLayout = layoutDiagram(sample('class-diagram'), 'd_domain', { notation, rules, measurer });
    assert.ok(classLayout.edges.every((e) => !String(e.sourceHead).startsWith('er') && !String(e.targetHead).startsWith('er')));
    // the ends are drawn from the legend: a path per end, hollow circles filled with the background
    const plan = buildRenderPlan(layout, { notation });
    const drawn = (plan.ops || plan.layers?.flatMap((l) => l.ops) || []).filter((op) => op.head);
    assert.deepEqual([...new Set(drawn.map((op) => op.head))].sort(), ['erOne', 'erOneOrMany', 'erZeroOrMany', 'erZeroOrOne']);
    assert.ok(drawn.filter((op) => op.head === 'erZeroOrMany').every((op) => op.fill) && drawn.filter((op) => op.head === 'erOne').every((op) => !op.fill));
});

test('the attributes of an entity are written one per line with their keys in front; the forms come from JSON', () => {
    assert.deepEqual(parseColumn('PK id : int'), { name: 'id', type: 'int', keys: ['PK'] });
    assert.deepEqual(parseColumn('fk, pk loanId : int'), { name: 'loanId', type: 'int', keys: ['PK', 'FK'] });
    assert.deepEqual([parseColumn('name'), parseColumn('PKG : text'), parseColumn('  '), parseColumn('PK  : int')], [{ name: 'name' }, { name: 'PKG', type: 'text' }, null, null]);
    assert.deepEqual(parseColumn('price : decimal(10, 2)'), { name: 'price', type: 'decimal(10, 2)' });
    for (const element of sample('er-diagram').model.elements.filter((e) => e.kind === 'entity')) {
        for (const attribute of element.attributes) assert.deepEqual(parseColumn(columnToText(attribute)), attribute, `${element.id}: ${columnToText(attribute)}`);
    }
    const doc = sample('er-diagram');
    const names = fieldNamesFor(forms, { type: 'element', kind: 'entity', diagramType: 'er' });
    assert.deepEqual(names, ['name', 'stereotypes', 'isWeak', 'columns', 'fill', 'stroke', 'documentation']);
    const item = doc.model.elements.find((e) => e.id === 'e_item');
    const values = readValues(forms, names, { item, view: {}, diagram: doc.diagrams[0], document: doc });
    assert.deepEqual([values.isWeak, values.columns.split('\n')[0]], [true, 'PK,FK loanId : int']);
    const sources = { item, view: {}, diagram: doc.diagrams[0], document: doc };
    const { patches, errors } = buildPatches(forms, names, { ...values, columns: 'PK loanId : int\nnote : text', isWeak: false }, sources);
    assert.deepEqual([patches.item.attributes, patches.item.isWeak, errors], [[{ name: 'loanId', type: 'int', keys: ['PK'] }, { name: 'note', type: 'text' }], null, []]);
    // a line that is not an attribute is reported with its number, and nothing is changed
    const bad = buildPatches(forms, names, { ...values, columns: 'PK loanId : int\nPK  : broken' }, sources);
    assert.deepEqual([bad.patches.item.attributes, bad.errors.map((e) => [e.fieldName, e.line])], [undefined, [['columns', 2]]]);

    const relNames = fieldNamesFor(forms, { type: 'relation', kind: 'relationship', diagramType: 'er' });
    assert.deepEqual(relNames.slice(0, 4), ['name', 'sourceCardinality', 'targetCardinality', 'isIdentifying']);
    assert.deepEqual(forms.fields.sourceCardinality.options.map((o) => o.value), ['none', ...schema.$defs.cardinality.enum], 'the choices are the cardinalities of the schema');
    assert.deepEqual(Object.keys(notation.cardinalityHeads), schema.$defs.cardinality.enum);
    const takes = doc.model.relations.find((r) => r.id === 'r_takes');
    const relValues = readValues(forms, relNames, { item: takes, view: doc.diagrams[0].edges[1], diagram: doc.diagrams[0], document: doc });
    assert.deepEqual([relValues.sourceCardinality, relValues.targetCardinality, relValues.isIdentifying], ['one', 'zeroOrMany', false]);
    const changed = buildPatches(forms, relNames, { ...relValues, sourceCardinality: 'none', isIdentifying: true }, { item: takes, view: doc.diagrams[0].edges[1], diagram: doc.diagrams[0], document: doc });
    assert.deepEqual([changed.patches.item.sourceCardinality, changed.patches.item.isIdentifying], [null, null], '"not shown" and "identifying" are the absence of the property');

    // both languages have every string the definitions name
    const used = JSON.stringify([forms.fields.columns, forms.fields.isWeak, forms.fields.sourceCardinality, forms.fields.targetCardinality, forms.fields.isIdentifying]).match(/i18n:umlStudio\.[\w.]+/g);
    return import('../../src/frontend/studio/locale.js').then(({ Locale }) => {
        const lookup = (lang, key) => key.split('.').reduce((n, part) => (n && typeof n === 'object' ? n[part] : undefined), Locale._strings[lang].umlStudio);
        for (const lang of ['zh-TW', 'en']) {
            for (const key of new Set(used)) assert.equal(typeof lookup(lang, key.slice('i18n:umlStudio.'.length)), 'string', `${lang}: ${key}`);
            for (const key of ['diagramType.er', 'sample.er-diagram', 'family.er']) assert.equal(typeof lookup(lang, key), 'string', `${lang}: ${key}`);
        }
    });
});

test('Mermaid erDiagram and PlantUML entity diagrams are imported as ER diagrams', () => {
    const run = (name) => {
        const doc = createEmptyDocument({ name: 'T' });
        const result = importDiagramText(doc, fixture(name), { path: name, rules, defaults, notation, measurer });
        return { doc, result, diagram: result.diagrams[0] };
    };
    const el = (doc, name) => doc.model.elements.find((e) => e.name === name);
    const rel = (doc, a, b) => doc.model.relations.find((r) => r.source === el(doc, a).id && r.target === el(doc, b).id);

    const mermaid = run('er.mmd');
    assert.deepEqual([mermaid.diagram.type, mermaid.diagram.nodes, mermaid.diagram.links, mermaid.diagram.issues], ['er', 5, 4, []]);
    assert.deepEqual(el(mermaid.doc, 'MEMBER').attributes, [{ name: 'name', type: 'string' }, { name: 'cardNumber', type: 'string', keys: ['UK'] }, { name: 'id', type: 'int', keys: ['PK'] }]);
    const takes = rel(mermaid.doc, 'MEMBER', 'LOAN');
    assert.deepEqual([takes.kind, takes.name, takes.sourceCardinality, takes.targetCardinality, takes.isIdentifying], ['relationship', 'takes', 'one', 'zeroOrMany', undefined]);
    const visits = rel(mermaid.doc, 'MEMBER', 'BRANCH');
    assert.deepEqual([visits.sourceCardinality, visits.targetCardinality, visits.isIdentifying], ['oneOrMany', 'oneOrMany', false], '`..` is a relationship that is not identifying');
    assert.deepEqual(errorsOf(mermaid.doc), []);

    const plant = run('er.puml');
    assert.deepEqual([plant.diagram.type, plant.diagram.name, plant.diagram.nodes, plant.diagram.links, plant.diagram.notes], ['er', 'Clinic bookings', 4, 4, 2]);
    assert.deepEqual(plant.diagram.issues.map((i) => [i.code, i.line, i.detail]), [['unparsed', 38, 'this line is nothing']]);
    // what is written above the separator of an entity is its primary key; <<FK>> / <<unique>> mark the other keys
    assert.deepEqual(el(plant.doc, 'Patient').attributes, [{ name: 'id', type: 'number', keys: ['PK'] }, { name: 'name', type: 'text', isRequired: true }, { name: 'phone', type: 'text', keys: ['UK'] }],
        '`*` = the attribute must have a value; a primary key says that already');
    assert.deepEqual(el(plant.doc, 'Appointment').attributes.map((a) => [a.name, (a.keys || []).join('+')]), [['doctor_id', 'PK+FK'], ['slot', 'PK'], ['patient_id', 'FK'], ['reason', '']]);
    assert.equal(el(plant.doc, 'Room').attributes, undefined);
    const books = rel(plant.doc, 'Patient', 'Appointment');
    assert.deepEqual([books.name, books.sourceCardinality, books.targetCardinality, books.isIdentifying], ['books', 'one', 'zeroOrMany', false]);
    const inRoom = rel(plant.doc, 'Appointment', 'Room');
    assert.deepEqual([inRoom.name, inRoom.sourceCardinality, inRoom.targetCardinality], [undefined, 'zeroOrMany', 'zeroOrOne']);
    const assigned = rel(plant.doc, 'Room', 'Doctor');
    assert.deepEqual([assigned.name, 'sourceCardinality' in assigned, 'targetCardinality' in assigned], ['assigned to', false, false], 'a plain line says nothing about how many');
    assert.deepEqual(plant.doc.model.elements.filter((e) => e.kind === 'note').map((n) => n.text).sort(), ['On call\nat weekends', 'Rooms are booked\nper appointment.']);
    assert.deepEqual(errorsOf(plant.doc), []);

    // which kind a PlantUML text is: crow's foot ends make it an ER diagram, a class diagram stays one
    const typeOf = (source) => parsePlantUml(`@startuml\n${source}\n@enduml`)[0].ir?.type;
    assert.deepEqual(['entity A\nentity B\nA ||--o{ B', 'A }|..|| B : x', 'class A\nclass B\nA --|> B', 'class A\nA "1" *-- "many" B', 'entity A\nA --> B'].map(typeOf), ['er', 'er', 'class', 'class', 'deployment']);
    // found in a public corpus: a class diagram (classes with operations, enumerations) that borrows crow's foot ends
    assert.equal(typeOf('class Order {\n +total() : Money\n}\nenum Status {\n OPEN\n}\nclass Customer\nCustomer ||--o{ Order'), 'class');
});

test('custom shapes and plain connectors may be used in an ER diagram; they are counted as items outside the family', () => {
    const { doc, id } = newEr();
    const entity = addElement(doc, id, 'entity', { ...tables, x: 0, y: 0 });
    const stencil = readJson('src/frontend/stencils/basic.stencil.json');
    const shapeId = defineShape(doc, stencil.shapes.find((shape) => shape.id === 'cloud'));
    const shape = addElement(doc, id, 'shape', { ...tables, x: 300, y: 0, props: { shape: shapeId } });
    addRelation(doc, id, 'connector', entity.id, shape.id, { rules, defaults });
    assert.deepEqual([foreignItems(doc, id, rules), errorsOf(doc)], [2, []]);
});
