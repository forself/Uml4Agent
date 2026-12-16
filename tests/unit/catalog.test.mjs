// The catalogue of diagram types: notation families (UML is the core one, the ER model another) and what a diagram
// is for. A family is a category of its own; its types are also listed under their functional category, with its mark.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { familyOfDiagram, familyOfKind, diagramCatalog, foreignItems, addElement, addRelation, defineShape } from '../../src/frontend/uml/model/edit.js';
import { validateTables } from '../../src/frontend/uml/model/validate.js';
import { cloneJson } from '../../src/frontend/uml/model/document.js';
import { root, readJson, sample, schema, rules, defaults, notation } from './helpers.mjs';

test('families and categories are tables: every diagram type has a category, UML is the first family', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.deepEqual(rules.families.order, ['uml', 'er']);
    assert.deepEqual([...rules.families.uml.diagrams].sort(), Object.keys(rules.diagrams).filter((type) => familyOfDiagram(rules, type) === 'uml').sort());
    assert.equal(rules.families.uml.diagrams.length, 13, 'the thirteen UML 2.0 diagrams');
    assert.deepEqual(rules.families.er, { mark: 'ER', diagrams: ['er', 'erChen'], elements: ['entity'], relations: ['relationship'] });
    const placed = rules.categories.order.flatMap((id) => rules.categories[id]);
    assert.deepEqual([...placed].sort(), Object.keys(rules.diagrams).sort(), 'each type in exactly one category');
    assert.deepEqual([familyOfDiagram(rules, 'class'), familyOfDiagram(rules, 'timing'), familyOfDiagram(rules, 'nope'), familyOfDiagram(null, 'class')], ['uml', 'uml', null, null]);
    // kinds: UML unless a family or the generic list says otherwise
    assert.deepEqual(['class', 'note', 'message', 'association', 'anchor', 'shape', 'connector'].map((kind) => familyOfKind(rules, kind)), ['uml', 'uml', 'uml', 'uml', 'uml', null, null]);

    // the validator of the tables notices what does not fit
    const broken = cloneJson(rules);
    broken.categories.process.push('class');
    broken.categories.structure = broken.categories.structure.filter((type) => type !== 'object');
    broken.families.er.diagrams.push('nowhere');
    const errors = validateTables({ schema, rules: broken, notation, defaults });
    assert.ok(errors.some((e) => e.includes('"class" is in two categories')) && errors.some((e) => e.includes('"object" is in no category')) && errors.some((e) => e.includes('families.er lists unknown diagram type "nowhere"')), errors.join('\n'));
});

test('the catalogue lists families first, then functions; a type of a family is in both, with its family', () => {
    const catalog = diagramCatalog(rules);
    assert.deepEqual(catalog.map((group) => [group.kind, group.id, group.types.length]),
        [['family', 'uml', 13], ['family', 'er', 2], ['category', 'structure', 6], ['category', 'architecture', 3], ['category', 'process', 3], ['category', 'interaction', 4], ['category', 'requirements', 1], ...catalog.slice(7).map((group) => [group.kind, group.id, group.types.length])]);
    // (the categories after these hold diagram types of no family: tests/unit/tree.test.mjs and the like)
    assert.ok(catalog.slice(7).every((group) => group.kind === 'category' && group.types.every((entry) => entry.family === null)));
    assert.deepEqual(catalog.slice(0, 3).map((group) => group.types.map((entry) => `${entry.type}:${entry.family}`).slice(-2).join(' ')), ['interactionOverview:uml timing:uml', 'er:er erChen:er', 'er:er erChen:er']);
    // a family without diagram types is not shown; a type that no family lists has no mark
    const changed = cloneJson(rules);
    changed.families.er.diagrams = [];
    const next = diagramCatalog(changed);
    assert.deepEqual([next.map((group) => group.id).includes('er'), next.find((group) => group.id === 'structure').types.find((entry) => entry.type === 'er')], [false, { type: 'er', family: null }]);
});

test('a diagram of a family says how many of its items are from outside the family', () => {
    const doc = sample('class-diagram');
    assert.equal(foreignItems(doc, 'd_domain', rules), 0);
    const stencil = readJson('src/frontend/stencils/basic.stencil.json');
    const shapeId = defineShape(doc, stencil.shapes.find((shape) => shape.id === 'database'));
    const shape = addElement(doc, 'd_domain', 'shape', { rules, defaults, notation, x: 900, y: 600, props: { shape: shapeId } });
    addRelation(doc, 'd_domain', 'connector', 'c_order', shape.id, { rules, defaults });
    assert.equal(foreignItems(doc, 'd_domain', rules), 2, 'the custom shape and the plain connector');
    assert.equal(foreignItems(sample('deployment-shapes'), 'd_shapes', rules), 10);
});

test('the Studio lists diagram types and palette entries from these tables, with the marks, in both languages', async () => {
    const controller = readFileSync(path.join(root, 'src/frontend/studio/controller.js'), 'utf8');
    assert.ok(controller.includes('diagramCatalog(rules)') && controller.includes('kindMark(entry.kind)') && controller.includes("t('status.extended'"));
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const lookup = (lang, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), Locale._strings[lang].umlStudio);
    for (const lang of ['zh-TW', 'en']) {
        for (const id of rules.families.order) assert.equal(typeof lookup(lang, `family.${id}`), 'string', `${lang}: family.${id}`);
        for (const id of rules.categories.order) assert.equal(typeof lookup(lang, `category.${id}`), 'string', `${lang}: category.${id}`);
        assert.equal(typeof lookup(lang, 'status.extended'), 'string');
    }
});
