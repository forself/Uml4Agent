// Find and replace in the text of a document: names, labels, members, notes, roles … — not ids, kinds or choices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findText, replaceText, queryPattern, textsOf, snippet } from '../../src/frontend/uml/model/find.js';
import { cloneJson, createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { importDiagramText } from '../../src/frontend/uml/import/index.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { addDiagram, showElement } from '../../src/frontend/uml/model/edit.js';
import { sample, schema, rules, defaults, notation, measurer } from './helpers.mjs';

const valid = (doc) => { const { valid: ok, issues } = validateDocument(doc, { schema, rules }); assert.ok(ok, JSON.stringify(issues.filter((i) => i.severity === 'error').slice(0, 3))); };
const el = (doc, id) => doc.model.elements.find((e) => e.id === id);
const rel = (doc, id) => doc.model.relations.find((r) => r.id === id);
const where = (matches) => matches.map((m) => `${m.itemId}:${m.path.join('.')}`);

test('text is what a person wrote; identifiers and choices are not searched', () => {
    const doc = sample('class-diagram');
    const order = el(doc, 'c_order');
    const texts = textsOf(order).map((t) => t.path.join('.'));
    assert.ok(texts.includes('name') && texts.some((p) => /^attributes\.\d+\.name$/.test(p)) && texts.some((p) => /^attributes\.\d+\.type$/.test(p)));
    assert.ok(texts.some((p) => /^operations\.\d+\.name$/.test(p)));
    assert.ok(!texts.includes('id') && !texts.includes('kind') && !texts.some((p) => p.endsWith('visibility')));
    const ends = textsOf(rel(doc, 'r_customer_order')).map((t) => t.path.join('.'));
    assert.ok(ends.includes('sourceEnd.role') && ends.includes('targetEnd.multiplicity'));
    assert.ok(!ends.includes('source') && !ends.includes('target') && !ends.some((p) => p.endsWith('aggregation')));
    assert.deepEqual(textsOf(doc.diagrams[0], { diagram: true }).map((t) => t.path.join('.')), ['name'], 'of a diagram: its name, documentation and frame title');
    // an ER diagram: the name and the type of an attribute are text; its keys and the cardinalities of a relationship are choices
    const er = sample('er-diagram');
    const item = textsOf(el(er, 'e_item')).map((t) => `${t.path.join('.')}=${t.text}`);
    assert.ok(item.includes('attributes.0.name=loanId') && item.includes('attributes.0.type=int') && !item.some((p) => p.includes('keys')), item.join(' '));
    assert.deepEqual(textsOf(rel(er, 'r_takes')).map((t) => t.path.join('.')), ['name']);
    assert.deepEqual([findText(er, 'PK').length, findText(er, 'zeroOrMany').length, findText(er, 'loanId').length], [0, 0, 1]);
    // ids are never matched, however much they look like the query
    assert.deepEqual(findText(doc, 'c_order'), []);
    assert.deepEqual(findText(doc, ''), []);
    assert.equal(queryPattern(''), null);
});

test('nothing that names another item or a pin is text: a replacement leaves the lines and the bars of a diagram where they are', () => {
    // every property the schema makes of ids alone, and the pins, which are names
    const isRef = (d) => !!d && (d.$ref ? d.$ref === '#/$defs/id' || isRef(schema.$defs[d.$ref.split('/').pop()])
        : d.anyOf ? d.anyOf.some(isRef) : d.type === 'array' ? isRef(d.items) : !!d.properties && Object.values(d.properties).every(isRef));
    const ids = { id: 'x1', from: 'x1', to: 'x1' };
    for (const holder of ['element', 'relation']) {
        const names = Object.entries(schema.$defs[holder].properties).filter(([, definition]) => isRef(definition)).map(([name]) => name);
        assert.ok(names.length >= 4, names.join(' '));
        for (const name of [...names, 'sourcePin', 'targetPin']) for (const value of ['x1', ['x1'], [ids]]) assert.deepEqual(textsOf({ [name]: value }), [], `${holder}.${name}`);
    }

    const calls = createEmptyDocument({ diagramType: 'class' });
    const source = ['sequenceDiagram', ...[1, 2, 3].flatMap((n) => [`A->>+B: step ${n}`, 'B-->>-A: done'])].join('\n');
    importDiagramText(calls, source, { rules, defaults, notation, measurer, path: 'a.mmd' });
    const bars = () => calls.model.elements.find((e) => e.name === 'B').executions;
    const before = cloneJson(bars());
    assert.equal(before.length, 3);
    replaceText(calls, '1', '3');
    replaceText(calls, 'message', 'call');
    assert.deepEqual([bars(), calls.model.elements.filter((e) => e.kind === 'message' && e.label === 'step 3').length], [before, 2]);
    valid(calls);

    const circuit = sample('circuit');
    const wires = () => circuit.model.relations.filter((r) => r.kind === 'circuitWire').map(({ sourcePin, targetPin }) => `${sourcePin} ${targetPin}`);
    const pins = wires();
    assert.ok(pins.join(' ').includes('1'));
    replaceText(circuit, '1', '2');
    assert.deepEqual(wires(), pins);
    valid(circuit);
});

test('find: every text that contains the query, with how often; case, whole words and one diagram as options', () => {
    const doc = sample('class-diagram');
    const all = findText(doc, 'order');
    assert.ok(all.length >= 6);
    assert.ok(where(all).includes('c_order:name') && where(all).includes('c_item:name') && where(all).includes('e_status:name'));
    assert.ok(all.every((m) => m.count >= 1 && typeof m.text === 'string' && m.field === String(m.path[0])));
    assert.deepEqual(all.find((m) => m.itemId === 'c_order' && m.field === 'name'), { itemId: 'c_order', itemType: 'element', kind: 'class', path: ['name'], field: 'name', text: 'Order', count: 1 });

    const exact = findText(doc, 'Order', { caseSensitive: true });
    assert.ok(exact.length < all.length && exact.every((m) => m.text.includes('Order')));
    const words = findText(doc, 'Order', { wholeWord: true });
    assert.ok(where(words).includes('c_order:name'));
    assert.ok(!where(words).includes('c_item:name'), '"OrderItem" is another word');
    assert.equal(findText(doc, 'a.b').length, 0, 'the query is text, not a pattern');
    assert.deepEqual(queryPattern('a.b(').exec('xa.b(y')?.index, 1);

    // scope: what one diagram shows
    const scoped = sample('class-diagram');
    const second = addDiagram(scoped, 'class', { rules, defaults }).id;
    showElement(scoped, second, 'c_item', { rules, x: 0, y: 0 });
    const here = findText(scoped, 'order', { diagramId: second });
    assert.deepEqual([...new Set(here.map((m) => m.itemId))], ['c_item']);
    assert.ok(findText(scoped, 'class diagram', { diagramId: second }).some((m) => m.itemType === 'diagram' && m.itemId === second));

    // CJK and whole words; a note's lines
    const note = el(doc, 'n_1');
    note.text = '訂單 Order\n第二行 order2';
    assert.deepEqual(findText(doc, '訂單').map((m) => m.itemId), ['n_1']);
    assert.equal(findText(doc, 'order', { wholeWord: true }).find((m) => m.itemId === 'n_1').count, 1, 'order2 is another word');
    assert.equal(snippet(note.text, '第二行'), '訂單 Order 第二行 order2');
    assert.match(snippet(`${'x'.repeat(100)} needle ${'y'.repeat(100)}`, 'needle', {}, 30), /^….*needle.*…$/);
});

test('the names written on a chart are text as well: columns, rows, quadrants, ends of axes, categories', () => {
    const at = (name, query) => findText(sample(name), query, { caseSensitive: true }).map((match) => match.path.join('.'));
    assert.deepEqual([at('xy-chart', 'January'), at('matrix', 'New markets'), at('quadrant', 'High growth'), at('radar', 'Advice')], [['chart.categories.0'], ['chart.rowTitles.1'], ['chart.yHigh'], ['chart.categories.2']]);
    const git = sample('git-graph');
    git.diagrams[0].chart = { chartDirection: 'TB' };
    assert.deepEqual(findText(git, 'TB', { caseSensitive: true }), [], 'which way it runs is a choice');
    for (const [name, query] of [['xy-chart', 'January'], ['quadrant', 'High growth']]) for (const by of ['Another name', '']) {
        const doc = sample(name);
        const [{ itemId, path }] = findText(doc, query);
        assert.deepEqual(replaceText(doc, query, by), { replaced: 1, items: [itemId] });
        assert.equal(path.reduce((value, step) => value?.[step], doc.diagrams.find((d) => d.id === itemId)) ?? '', by);
        valid(doc);
    }
});

test('replace goes through the edit API, one property at a time, and keeps the document valid', () => {
    const doc = sample('class-diagram');
    const matches = findText(doc, 'Order', { caseSensitive: true });
    const total = matches.reduce((sum, m) => sum + m.count, 0);
    const before = cloneJson(doc);
    const result = replaceText(doc, 'Order', 'Purchase', { caseSensitive: true });
    valid(doc);
    assert.equal(result.replaced, total);
    assert.ok(result.items.includes('c_order') && result.items.includes('c_item') && result.items.includes('e_status'));
    assert.deepEqual([el(doc, 'c_order').name, el(doc, 'c_item').name, el(doc, 'e_status').name], ['Purchase', 'PurchaseItem', 'PurchaseStatus']);
    assert.deepEqual(findText(doc, 'Order', { caseSensitive: true }), []);
    assert.equal(el(doc, 'c_order').id, 'c_order', 'ids and references are not text');
    assert.deepEqual(doc.model.relations.map((r) => [r.source, r.target]), before.model.relations.map((r) => [r.source, r.target]));
    // members: several matches inside one list are applied together, the rest of each member is untouched
    assert.deepEqual(el(doc, 'c_item').attributes.map((a) => a.visibility), el(before, 'c_item').attributes.map((a) => a.visibility));

    // one match only (a row of the result list)
    const again = sample('class-diagram');
    const one = findText(again, 'order').filter((m) => m.itemId === 'c_item' && m.field === 'name');
    assert.deepEqual(replaceText(again, 'order', 'Line', {}, one), { replaced: 1, items: ['c_item'] });
    assert.deepEqual([el(again, 'c_item').name, el(again, 'c_order').name], ['LineItem', 'Order']);
    // a match the document has moved on from is left alone
    assert.deepEqual(replaceText(again, 'order', 'Line', {}, one), { replaced: 0, items: [] });
    // replacing with nothing removes the text; a name that becomes empty is removed as a property
    const gone = sample('class-diagram');
    replaceText(gone, 'Customer', '', { caseSensitive: true, wholeWord: true });
    assert.equal('name' in el(gone, 'c_customer'), false);
    valid(gone);
    // the replacement is text too: no group references, no patterns
    const literal = sample('class-diagram');
    replaceText(literal, 'Product', '$&$1', { caseSensitive: true, wholeWord: true });
    assert.equal(el(literal, 'c_product').name, '$&$1');
    // diagrams
    const named = sample('class-diagram');
    const title = named.diagrams[0].name;
    assert.deepEqual(replaceText(named, title, 'Renamed').items, [named.diagrams[0].id]);
    assert.equal(named.diagrams[0].name, 'Renamed');
    assert.deepEqual(replaceText(named, '', 'x'), { replaced: 0, items: [] });
});
