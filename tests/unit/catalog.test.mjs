// The catalogue of diagram types: notation families (UML is the core one, the ER model another) and what a diagram
// is for. A family is a category of its own; its types are also listed under their functional category, with its mark.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { familyOfDiagram, familyOfKind, diagramCatalog, foreignItems, addElement, addRelation, defineShape } from '../../src/frontend/uml/model/edit.js';
import { validateTables } from '../../src/frontend/uml/model/validate.js';
import { cloneJson } from '../../src/frontend/uml/model/document.js';
import { root, readJson, sample, schema, rules, defaults, notation, SAMPLE_NAMES } from './helpers.mjs';

test('families and categories are tables: every diagram type has a category, UML is the first family', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.deepEqual(rules.families.order.slice(0, 2), ['uml', 'er']);
    assert.equal(new Set(rules.families.order.map((id) => rules.families[id].mark)).size, rules.families.order.length, 'each family has a mark of its own');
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
    const group = (kind, id) => catalog.find((entry) => entry.kind === kind && entry.id === id);
    // the families in their order, UML first, then the categories in theirs; each with the types the tables give it
    assert.deepEqual(catalog.map((entry) => `${entry.kind} ${entry.id}`), [...rules.families.order.map((id) => `family ${id}`), ...rules.categories.order.map((id) => `category ${id}`)]);
    for (const entry of catalog) assert.deepEqual(entry.types.map(({ type }) => type), entry.kind === 'family' ? rules.families[entry.id].diagrams : rules.categories[entry.id]);
    assert.deepEqual([group('family', 'uml').types.length, group('family', 'er').types.length], [13, 2]);
    // a type has the same mark wherever it is listed: that of its family, or none
    for (const entry of catalog) for (const { type, family } of entry.types) assert.equal(family, rules.families.order.find((id) => rules.families[id].diagrams.includes(type)) ?? null, type);
    assert.deepEqual(group('category', 'structure').types.filter(({ family }) => family === 'er').map(({ type }) => type), ['er', 'erChen']);
    // a family without diagram types is not shown; a type that no family lists has no mark
    const changed = cloneJson(rules);
    changed.families.er.diagrams = [];
    const next = diagramCatalog(changed);
    assert.deepEqual([next.map((group) => group.id).includes('er'), next.find((group) => group.id === 'structure').types.find((entry) => entry.type === 'er')], [false, { type: 'er', family: null }]);
});

test('whatever says how many diagram types and samples there are says the right number', () => {
    const files = readdirSync(path.join(root, 'src/frontend/samples')).filter((file) => file.endsWith('.uml.json')).map((file) => file.replace('.uml.json', ''));
    assert.deepEqual([...SAMPLE_NAMES].sort(), files.sort(), 'the tests look at every sample');
    const [types, samples] = [Object.keys(rules.diagrams).length, files.length];
    const says = (file, ...texts) => {
        const content = readFileSync(path.join(root, file), 'utf8');
        for (const text of texts) assert.ok(content.includes(text), `${file} does not say "${text}"`);
    };
    says('README.md', `一共 ${types} 種圖`, `（${samples} 份：`, `${samples} 份範例`);
    says('README.en.md', `${types} types of diagram`, `(${samples} documents:`, `all ${samples} samples`);
    // the packed editions are built and tested by hand, not by the CI: nothing else would notice a number left behind
    says('scripts/pack-browser.mjs', `'samples/')).length,${samples})`);
    says('tests/browser/packed.mjs', `samples.length,${samples})`);
    says('scripts/pack/README.txt', `包含 ${samples} 份範例`, `includes ${samples} samples`);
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
