// A broken document or a broken autosave must never stop the Studio, and must never be thrown away:
// what document-check.js lets through, what storage.js keeps, and what safe-start.js decides at a start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { root, readJson, sample, SAMPLE_NAMES, notation, rules, schema, measurer } from './helpers.mjs';
import { readDocument, checkDocument, drawDiagram, kindOfValue } from '../../src/frontend/studio/document-check.js';
import { diagramRows, layerRows, outlineTree, issueRows, undrawnRows, findRows, refusalText, refusalDetails } from '../../src/frontend/studio/document-views.js';
import { readSaved, beginRestore, endRestore, holdBack, adoptSlots } from '../../src/frontend/studio/safe-start.js';
import { LocalStorageAdapter, StorageContentError, StorageError } from '../../src/frontend/studio/storage.js';
import { carryOverStorage } from '../../src/frontend/studio/storage-keys.js';
import { Locale } from '../../src/frontend/studio/locale.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { paletteFor } from '../../src/frontend/uml/model/edit.js';
import { findText } from '../../src/frontend/uml/model/find.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { canAutoLayout } from '../../src/frontend/uml/layout/auto-layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { specsFromModel } from '../../src/frontend/uml/code/spec.js';
import { emitFiles } from '../../src/frontend/uml/code/emit.js';
import { createLanguage, languageIds } from '../../src/frontend/uml/code/types.js';
import { tablesFromModel, emitSql, createDialect, dialectIds } from '../../src/frontend/uml/sql/index.js';

const forms = readJson('src/frontend/studio/uml-element-forms.json');
const languages = readJson('src/frontend/uml/code/code-languages.json');
const dialects = readJson('src/frontend/uml/sql/sql-dialects.json');
const tables = { schema, rules, notation, forms, languages, dialects, measurer };
const check = (doc) => checkDocument(doc, tables);
const errorsOf = (issues) => issues.filter((issue) => issue.severity === 'error');

/** A library lending system: small, with a relation, two diagrams and a timing diagram. */
const lending = () => ({
    format: 'uml4agent', formatVersion: 1, meta: { name: 'Lending desk' },
    model: {
        elements: [
            { id: 'c_reader', kind: 'class', name: 'Reader', attributes: [{ name: 'cardNo', type: 'string' }] },
            { id: 'c_loan', kind: 'class', name: 'Loan', operations: [{ name: 'renew', returnType: 'boolean' }] },
        ],
        relations: [{ id: 'r_1', kind: 'association', source: 'c_reader', target: 'c_loan' }],
    },
    diagrams: [
        { id: 'd_1', type: 'class', name: 'Classes', nodes: [{ ref: 'c_reader', x: 40, y: 40 }, { ref: 'c_loan', x: 320, y: 40 }], edges: [{ ref: 'r_1' }] },
        { id: 'd_2', type: 'class', name: 'Loan only', nodes: [{ ref: 'c_loan', x: 40, y: 40 }], edges: [] },
    ],
});

/* ───────────────────────── which documents can be used ───────────────────────── */

test('every sample and a new document pass, with exactly the issues the validator finds', () => {
    for (const doc of [...SAMPLE_NAMES.map(sample), createEmptyDocument(), lending()]) {
        const before = JSON.stringify(doc);
        const verdict = check(doc);
        assert.deepEqual([verdict.ok, verdict.reason], [true, null], doc.meta.name);
        assert.deepEqual(verdict.issues, validateDocument(doc, { schema, rules }).issues);
        assert.equal(JSON.stringify(doc), before, 'checking changes nothing');
    }
});

test('small errors do not keep a document from opening; they are listed', () => {
    const small = {
        'a relation that leads nowhere': (doc) => { doc.model.relations[0].target = 'c_gone'; },
        'a view of an element that is gone': (doc) => { doc.diagrams[1].nodes.push({ ref: 'c_gone', x: 0, y: 0 }); },
        'a name that is too long': (doc) => { doc.model.elements[0].name = 'R'.repeat(5000); },
        'an unknown property': (doc) => { doc.model.elements[0].shelf = 7; },
        'an element of an unknown kind': (doc) => { doc.model.elements[1].kind = 'bookcase'; },
        'two elements with one id': (doc) => { doc.model.elements[1].id = 'c_reader'; },
        'a position that is missing': (doc) => { delete doc.diagrams[0].nodes[0].x; },
        'a diagram without a name': (doc) => { delete doc.diagrams[0].name; },
        'no format': (doc) => { delete doc.format; },
    };
    for (const [what, break_] of Object.entries(small)) {
        const doc = lending();
        break_(doc);
        const verdict = check(doc);
        assert.equal(verdict.ok, true, `${what}: ${JSON.stringify(verdict.reason)}`);
        if (what !== 'a diagram without a name') assert.ok(errorsOf(verdict.issues).length > 0, `${what} is listed`);
    }
});

test('a broken structure is refused, and the reason names the place', () => {
    const cases = [
        [(doc) => ({ format: doc.format }), 'missing', 'model'],
        [(doc) => ({ ...doc, model: [] }), 'not-object', 'model', 'list'],
        [(doc) => ({ ...doc, model: { elements: doc.model.elements } }), 'missing', 'model.relations'],
        [(doc) => ({ ...doc, model: { ...doc.model, elements: { c_reader: {} } } }), 'not-list', 'model.elements', 'object'],
        [(doc) => ({ ...doc, model: { ...doc.model, elements: [doc.model.elements[0], null] } }), 'not-object', 'model.elements[1]', 'null'],
        [(doc) => ({ ...doc, model: { ...doc.model, relations: 'none' } }), 'not-list', 'model.relations', 'text'],
        [(doc) => ({ ...doc, diagrams: undefined }), 'missing', 'diagrams'],
        [(doc) => ({ ...doc, diagrams: [7] }), 'not-object', 'diagrams[0]', 'number'],
        [(doc) => { doc.diagrams[1].nodes = null; return doc; }, 'not-list', 'diagrams[1].nodes', 'null'],
        [(doc) => { doc.diagrams[0].edges = [true]; return doc; }, 'not-object', 'diagrams[0].edges[0]', 'boolean'],
    ];
    for (const [make, code, at, found] of cases) {
        const { ok, reason } = check(make(lending()));
        assert.equal(ok, false, at);
        assert.deepEqual([reason.code, reason.path], [code, at]);
        if (found) assert.equal(reason.found, found);
    }
    for (const value of [null, undefined, 'text', 5, [], true]) assert.deepEqual([check(value).ok, check(value).reason.code, check(value).reason.found], [false, 'not-document', kindOfValue(value)]);
});

test('a document whose structure is fine but that makes the Studio fail is refused, with the step and the diagram', () => {
    const doc = lending();
    doc.diagrams.length = 1;
    doc.diagrams[0].edges[0].waypoints = [null];
    const { ok, reason } = check(doc);
    assert.equal(ok, false, 'its only diagram cannot be drawn');
    assert.deepEqual([reason.code, reason.step, reason.diagram], ['failed', 'draw', 'Classes']);
    assert.ok(reason.detail.length > 0);
    const second = lending();
    second.diagrams[1].layers = 3;
    assert.deepEqual([check(second).reason.code, check(second).reason.diagram], ['failed', 'Loan only'], 'a diagram that is not the first one counts as well');
    // what has neither id nor name cannot be an entry of a list on the page
    for (const break_ of [(d) => { delete d.diagrams[1].id; }, (d) => { d.shapes = [{}]; }, (d) => { d.diagrams[0].layers = [{ visible: true }]; }, (d) => { d.shapes = [null]; }]) {
        const nameless = lending();
        break_(nameless);
        assert.deepEqual([check(nameless).reason?.code, check(nameless).reason?.step], ['failed', 'lists'], String(break_));
    }
});

test('what fails without stopping the rest does not keep a document from opening: it is told as trouble', () => {
    // code cannot be made of a list that is none; reading it as empty would take the members out of the user's source files
    const doc = lending();
    doc.model.elements[1].operations = { renew: {} };
    const verdict = check(doc);
    assert.deepEqual([verdict.ok, verdict.reason], [true, null]);
    assert.deepEqual(verdict.trouble.map((reason) => [reason.code, reason.step]), [['failed', 'code']]);
    assert.match(verdict.trouble[0].detail, /"operations" of Loan is not a list/);
    assert.ok(errorsOf(verdict.issues).some((issue) => issue.path?.includes('operations')), 'and the place is among the issues');
    assert.throws(() => specsFromModel(doc), /"operations" of Loan/);
    // what some programs write for an empty list, and a stereotype that is none, are no reason for anything
    const empty = lending();
    Object.assign(empty.model.elements[0], { attributes: {}, stereotypes: [null, 'entity', 7] });
    assert.deepEqual([check(empty).ok, check(empty).trouble], [true, []]);
    assert.deepEqual([specsFromModel(empty)[0].attributes, specsFromModel(empty)[0].stereotypes], [[], ['entity']]);

    // one diagram of several: the others can be used, and this one is marked wherever it is listed
    const drawn = lending();
    drawn.diagrams[0].edges[0].waypoints = [null];
    const half = check(drawn);
    assert.deepEqual([half.ok, half.trouble.map((reason) => [reason.step, reason.id, reason.diagram])], [true, [['draw', 'd_1', 'Classes']]]);
    const undrawn = new Map(half.trouble.map((reason) => [reason.id, reason.detail]));
    assert.deepEqual(diagramRows(drawn, rules, undrawn).map((row) => row.label.split(' · ').length - diagramRows(drawn, rules)[0].label.split(' · ').length), [1, 0]);
    assert.deepEqual(undrawnRows(drawn, undrawn).map((row) => [row.severity, row.source.id, row.message.includes(half.trouble[0].detail)]), [['error', 'd_1', true]]);
    assert.deepEqual(undrawnRows(drawn, new Map()), []);
});

test('what a program may leave out is filled in when a text is read, not when a document is checked', () => {
    const text = (change) => { const doc = lending(); change(doc); return JSON.stringify(doc); };
    const lists = readDocument(text((doc) => { doc.diagrams[1].nodes = null; doc.diagrams[1].edges = null; }));
    assert.deepEqual([lists.doc.diagrams[1].nodes, lists.doc.diagrams[1].edges, lists.placed], [[], [], []]);
    assert.equal(check(lists.doc).ok, true);
    const nodes = readDocument(text((doc) => { delete doc.diagrams[0].nodes[1].x; doc.diagrams[1].nodes[0].y = null; }));
    assert.deepEqual([nodes.doc.diagrams[0].nodes[1], nodes.doc.diagrams[1].nodes[0]], [{ ref: 'c_loan', x: 0, y: 40 }, { ref: 'c_loan', x: 40, y: 0 }]);
    assert.deepEqual(nodes.placed, ['diagrams[0].nodes[1]', 'diagrams[1].nodes[0]'], 'and the user can be told');
    nodes.doc.diagrams[0].edges[0].routing = 'auto';
    assert.deepEqual([check(nodes.doc).ok, check(nodes.doc).issues.length], [true, 0], 'a line that goes round the others finds its way');
    // everything else is left as it is: it is not for this module to guess
    const odd = readDocument(text((doc) => { doc.diagrams[0].nodes[0].x = 'left'; doc.model.relations = null; doc.diagrams.push(null, { id: 'd_3', type: 'sequence' }); }));
    assert.deepEqual([odd.doc.diagrams[0].nodes[0].x, odd.doc.model.relations, odd.doc.diagrams.slice(2), odd.placed], ['left', null, [null, { id: 'd_3', type: 'sequence' }], []]);
});

test('values that would keep the tab busy for ever are refused before they are drawn', () => {
    const timing = (axis) => { const doc = sample('timing-diagram'); Object.assign(doc.diagrams[0].timeAxis, axis); return doc; };
    for (const axis of [{ end: Infinity }, { start: -Infinity }, { start: 1e17, end: 2e17 }, { start: 0, end: 1e17 }, { start: '-5' }, { start: -5, step: '1' }, { start: 0.5, step: '1' }]) {
        assert.equal(check(timing(axis)).reason?.code, 'axis', JSON.stringify(axis));
    }
    // what the layout puts right is a small error: the document opens, and the schema's complaint is in the list
    for (const axis of [{ step: 0 }, { step: null }, { step: -1 }, { step: [] }, { start: 0, step: '1' }, { end: 'late' }, { end: null }]) {
        const { ok, reason, issues } = check(timing(axis));
        assert.equal(ok, true, `${JSON.stringify(axis)}: ${JSON.stringify(reason)}`);
        assert.ok(issues.some((issue) => issue.severity === 'error' && issue.path?.includes('timeAxis')), JSON.stringify(axis));
    }

    // the search for a way around the other nodes never ends when a box is nowhere
    for (const name of ['block-diagram', 'logic-circuit']) {
        const doc = sample(name);
        doc.style = { ...doc.style, fontSize: 'large' };
        assert.equal(check(doc).reason?.code, 'nowhere', name);
        assert.throws(() => drawDiagram(doc, doc.diagrams[0].id, tables), /no place/);
    }
    const doc = lending();
    doc.diagrams[0].edges[0].routing = 'auto';
    assert.equal(check(doc).ok, true);
    delete doc.diagrams[0].nodes[1].x;
    assert.deepEqual([check(doc).reason.code, check(doc).reason.path, check(doc).reason.diagram], ['nowhere', 'diagrams[0].nodes[1]', 'Classes']);
    doc.diagrams[0].nodes[1].x = 320;
    doc.diagrams[0].edges[0].sourceAnchor = { side: 'right', t: 'half' };
    assert.equal(check(doc).reason.path, 'diagrams[0].edges[0]');
    const circuit = sample('logic-circuit');
    circuit.model.relations[0].sourcePin = 'toString';
    assert.deepEqual([check(circuit).reason.code, check(circuit).reason.path], ['nowhere', 'model.relations[0]']);
});

test('several hundred damaged samples: whatever passes can be listed, laid out, drawn, searched and turned into code', () => {
    // a fixed sequence of numbers, so that a failure can be repeated
    let seed = 20261222;
    const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const pathsOf = (node, at = []) => (node && typeof node === 'object' ? Object.keys(node).flatMap((key) => [[...at, key], ...pathsOf(node[key], [...at, key])]) : []);
    const REMOVED = Symbol('removed');
    const VALUES = [REMOVED, null, 'x', -3, [], {}, [null], [{}], true, 'constructor'];

    /** The functions refreshAll and the canvas use, called one by one — not through checkDocument. */
    const use = (doc) => {
        const { issues } = validateDocument(doc, { schema, rules });
        issueRows(issues);
        diagramRows(doc, rules);
        outlineTree(doc);
        for (const diagram of doc.diagrams) {
            paletteFor(diagram.type, { rules });
            layerRows(doc, diagram, null);
            canAutoLayout(diagram, rules);
            buildRenderPlan(layoutDiagram(doc, diagram.id, { notation, rules, measurer }), { notation });
        }
        const specs = specsFromModel(doc);
        for (const id of languageIds(languages)) emitFiles(specs, createLanguage(languages, id));
        const sql = tablesFromModel(doc);
        for (const id of dialectIds(dialects)) emitSql(sql, createDialect(dialects, id), {});
        for (const query of ['a', 'e', 'x']) findRows(doc, findText(doc, query), query, {}, forms);
    };

    let passed = 0;
    const reasons = new Map();
    for (const name of SAMPLE_NAMES) {
        const text = JSON.stringify(sample(name));
        const paths = pathsOf(JSON.parse(text));
        for (let i = 0; i < 26; i += 1) {
            const at = paths[random(paths.length)];
            const value = VALUES[random(VALUES.length)];
            const doc = JSON.parse(text);
            const holder = at.slice(0, -1).reduce((node, key) => node[key], doc);
            const key = at[at.length - 1];
            if (value !== REMOVED) holder[key] = structuredClone(value);
            else if (Array.isArray(holder)) holder.splice(Number(key), 1);
            else delete holder[key];
            const what = `${name} ${at.join('.')} = ${value === REMOVED ? 'removed' : JSON.stringify(value)}`;
            const before = JSON.stringify(doc);
            let verdict;
            assert.doesNotThrow(() => { verdict = check(doc); }, what);
            assert.equal(JSON.stringify(doc), before, `${what}: checking changes nothing`);
            if (verdict.ok) {
                passed += 1;
                assert.doesNotThrow(() => use(doc), `${what} passed the check`);
            } else {
                reasons.set(verdict.reason.code, (reasons.get(verdict.reason.code) || 0) + 1);
                assert.ok(!refusalText(verdict.reason).includes('umlStudio.'), `${what}: ${JSON.stringify(verdict.reason)} has a sentence`);
            }
        }
    }
    const refused = [...reasons.values()].reduce((sum, n) => sum + n, 0);
    assert.equal(passed + refused, SAMPLE_NAMES.length * 26);
    assert.ok(passed >= 300 && refused >= 60 && reasons.size >= 3, `${passed} passed, ${refused} refused: ${JSON.stringify([...reasons])}`);
});

test('a large document is checked in a moment', () => {
    const doc = lending();
    for (let i = 0; i < 2000; i += 1) {
        doc.model.elements.push({ id: `c_${i}`, kind: 'class', name: `Shelf${i}`, attributes: [{ name: 'row', type: 'int' }] });
        doc.diagrams[0].nodes.push({ ref: `c_${i}`, x: (i % 40) * 160, y: 200 + Math.floor(i / 40) * 90 });
    }
    const started = performance.now();
    assert.equal(check(doc).ok, true);
    assert.ok(performance.now() - started < 3000);
});

test('the text of a file: a document, or the reason why it is none', () => {
    assert.equal(readDocument(JSON.stringify(lending())).doc.meta.name, 'Lending desk');
    assert.equal(readDocument('{"format": "uml4agent",').reason.code, 'not-json');
    assert.ok(readDocument('{"format": "uml4agent",').reason.detail);
    assert.equal(readDocument('').reason.code, 'not-json');
    assert.deepEqual(readDocument('[1]').reason, { code: 'not-document', found: 'list' });
    assert.deepEqual(readDocument('null').reason, { code: 'not-document', found: 'null' });
    const deep = `${'{"a":'.repeat(200000)}1${'}'.repeat(200000)}`;
    assert.equal(readDocument(deep).doc, null);
    assert.equal(readDocument('{"format":"umlmaker"}').doc.format, 'uml4agent', 'the former name is today’s');
});

/* ───────────────────────── keeping things ───────────────────────── */

/** localStorage in memory; \`room\` characters fit in all (as in a browser, writing more throws and changes nothing). */
function browserStorage(room = Infinity) {
    const map = new Map();
    const used = () => [...map].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    return {
        map,
        get length() { return map.size; },
        key: (i) => [...map.keys()][i] ?? null,
        get room() { return room; },
        set room(value) { room = value; },
        used,
        getItem: (key) => (map.has(key) ? map.get(key) : null),
        setItem: (key, value) => {
            const next = used() - (map.has(key) ? key.length + map.get(key).length : 0) + key.length + String(value).length;
            if (next > room) { const error = new Error('full'); error.name = 'QuotaExceededError'; throw error; }
            map.set(key, String(value));
        },
        removeItem: (key) => { map.delete(key); },
    };
}

test('a text that cannot be opened is kept as a document: listed, removable, and never over another one', async () => {
    const raw = browserStorage();
    const store = new LocalStorageAdapter(raw);
    const first = await store.save({ name: 'Lending desk', content: lending() });
    const kept = store.keepText({ name: 'Rescued', text: '{"half": ' });
    assert.notEqual(kept.id, first.id);
    assert.deepEqual((await store.list()).map((row) => row.name).sort(), ['Lending desk', 'Rescued']);
    await assert.rejects(store.load(kept.id), (error) => error instanceof StorageContentError && error instanceof StorageError && error.text === '{"half": ' && error.record.name === 'Rescued');
    assert.equal(store.keepText({ name: 'Rescued again', text: '{"half": ' }).id, kept.id, 'the same text is kept once');
    assert.notEqual(store.keepText({ name: 'Rescued', text: '{"other": ' }).id, kept.id, 'another text is another document');
    assert.deepEqual((await store.load(first.id)).content, lending());
    await store.remove(kept.id);
    assert.equal(raw.getItem(`uml4agent.doc.${kept.id}`), null);

    // the list was lost, the documents are still there: a new one must not take the place of one of them
    raw.setItem('uml4agent.index', '{broken');
    const fresh = await store.save({ name: 'New', content: {} });
    assert.notEqual(fresh.id, first.id);
    assert.ok(raw.getItem(`uml4agent.doc.${first.id}`).includes('Lending desk'));
});

test('a full or a missing storage: nothing is half written, nothing throws', async () => {
    const raw = browserStorage();
    const store = new LocalStorageAdapter(raw);
    await store.save({ name: 'Lending desk', content: lending() });
    store.markRestore(false);
    const before = JSON.stringify([...raw.map]);
    raw.room = raw.used() + 60;                                     // the document would fit, its line in the list would not
    assert.equal(store.keepText({ name: 'Rescued', text: '{"a":1}' }), null);
    await assert.rejects(store.save({ name: 'Second', content: { a: 1 } }), StorageError);
    assert.equal(JSON.stringify([...raw.map]), before, 'what did not fit left nothing behind');
    assert.equal(store.writeAutosave({ content: lending() }), false);
    assert.equal(store.markRestore(true), true, 'the mark takes no room once it is there');
    assert.equal(store.restoreWasCut(), true);

    const none = new LocalStorageAdapter(null);
    assert.equal(none.readAutosaveText(), null);
    assert.equal(none.keepText({ name: 'x', text: 'y' }), null);
    assert.equal(none.writeAutosave({ content: {} }), false);
    assert.equal(none.markRestore(true), false);
    assert.equal(none.restoreWasCut(), false);
    none.clearAutosave();
    assert.equal(beginRestore(none), null);
});

/* ───────────────────────── a start ───────────────────────── */

const slot = (payload) => JSON.stringify({ savedAt: '2026-01-02T03:04:05.000Z', ...payload });

test('what the autosave slot holds: a document, nothing, or something nobody can read', () => {
    const record = { kind: 'local', id: 'local-1', name: 'Lending desk', version: 2 };
    assert.deepEqual(readSaved(slot({ content: lending(), record, dirty: true, diagramId: 'd_2' })), {
        text: JSON.stringify(lending()), content: lending(), record, dirty: true, diagramId: 'd_2', reason: null,
    });
    for (const text of [null, '', 'null', '{}', slot({}), slot({ content: null, record: null, dirty: false, diagramId: null })]) assert.equal(readSaved(text), null, String(text));
    assert.deepEqual([readSaved('{"content": {').reason.code, readSaved('{"content": {').text], ['not-json', '{"content": {']);
    for (const [text, reason] of [['5', { code: 'not-document', found: 'number' }], ['"notes"', { code: 'not-document', found: 'text' }], ['[1,2]', { code: 'not-document', found: 'list' }], ['{"notes":"mine"}', { code: 'not-saved-here' }]]) {
        assert.deepEqual([readSaved(text).reason, readSaved(text).text], [reason, text], 'kept as it is');
    }
    assert.deepEqual([readSaved(slot({ content: {}, record: 'x', diagramId: 4 })).record, readSaved(slot({ content: {}, diagramId: 4 })).diagramId], [null, null]);
});

test('a start marks the restore and takes the mark away when it came through', () => {
    const raw = browserStorage();
    const store = new LocalStorageAdapter(raw);
    assert.equal(beginRestore(store), null);
    assert.equal(store.restoreWasCut(), false, 'no document, no mark');

    raw.setItem('uml4agent.autosave', slot({ content: lending(), dirty: true }));      // written before there was a mark
    const saved = beginRestore(store);
    assert.deepEqual([saved.reason, saved.dirty], [null, true]);
    assert.equal(store.restoreWasCut(), true, 'set before anything is done with the document');
    endRestore(store);
    assert.equal(store.restoreWasCut(), false);
    assert.equal(beginRestore(store).reason, null, 'the next start restores as well');
});

test('a mark left behind: not opened again, kept among the documents, asked once', async () => {
    const raw = browserStorage();
    const store = new LocalStorageAdapter(raw);
    store.writeAutosave({ content: lending(), dirty: true });
    beginRestore(store);                                            // the tab froze here
    const saved = beginRestore(store);
    assert.deepEqual(saved.reason, { code: 'unfinished' });
    const entry = holdBack(store, saved, { name: 'Rescued' });
    assert.deepEqual((await store.load(entry.id)).content, lending());
    assert.equal(store.readAutosaveText(), null);
    assert.equal(store.restoreWasCut(), false);
    assert.equal(beginRestore(store), null, 'the start after that is an ordinary one');

    // the mark of a tab that is just starting, seen by a second one: the document is there afterwards all the same
    store.writeAutosave({ content: lending(), dirty: true });
    const one = beginRestore(store);
    const two = beginRestore(store);
    assert.equal(two.reason.code, 'unfinished');
    assert.equal(holdBack(store, two, { name: 'Rescued' }).id, entry.id, 'the same text: no second copy');
    endRestore(store);                                              // the first tab goes on with what it has
    assert.deepEqual(one.content, lending());

    raw.setItem('uml4agent.restoring', '1');
    assert.equal(beginRestore(store), null);
    assert.equal(store.restoreWasCut(), false, 'a mark without a document means nothing');
});

test('holding back: a slot another tab has written since is not cleared', () => {
    const store = new LocalStorageAdapter(browserStorage());
    store.writeAutosave({ content: lending() });
    store.markRestore(true);
    const saved = beginRestore(store);
    const other = { ...lending(), meta: { name: 'Written by the other tab' } };
    store.writeAutosave({ content: other });
    assert.ok(holdBack(store, saved, { name: 'Rescued' }));
    assert.equal(store.readAutosave().content.meta.name, 'Written by the other tab');
});

test('no room for a copy: the slot stays as it is, and only an unfinished start asks again', () => {
    for (const [cut, code] of [[true, 'unfinished'], [false, 'missing']]) {
        const raw = browserStorage();
        const store = new LocalStorageAdapter(raw);
        store.writeAutosave({ content: lending(), dirty: true });
        store.markRestore(cut);
        const text = store.readAutosaveText();
        raw.room = raw.used() + 10;
        const saved = beginRestore(store);
        if (!cut) saved.reason = { code: 'missing', path: 'model' };        // what the check said
        assert.equal(saved.reason.code, code);
        assert.equal(holdBack(store, saved, { name: 'Rescued' }), null);
        assert.equal(store.readAutosaveText(), text, 'untouched');
        assert.equal(store.restoreWasCut(), cut);
        assert.equal(beginRestore(store).reason?.code, cut ? 'unfinished' : undefined, 'the next start looks at it again');
    }
});

/* ───────────────────────── several tabs ───────────────────────── */

const named = (name) => { const doc = lending(); doc.meta.name = name; return doc; };
/** A tab: its own session storage, the browser's storage with everybody. */
const openTab = (raw, session = browserStorage()) => { const local = new LocalStorageAdapter(raw, { session }); return { local, session, saved: beginRestore(local) }; };

test('two tabs: neither overwrites what the other has not saved, whoever writes first', () => {
    const raw = browserStorage();
    const first = openTab(raw);
    first.local.writeAutosave({ content: named('First'), dirty: true });
    const second = openTab(raw);
    assert.equal(second.saved.content.meta.name, 'First', 'a second tab still begins with the work of the last session');

    first.local.writeAutosave({ content: named('First, changed'), dirty: true });
    second.local.writeAutosave({ content: named('Second'), dirty: true });              // it read the slot before the first one wrote again
    assert.equal(readSaved(raw.getItem('uml4agent.autosave')).content.meta.name, 'First, changed');
    assert.notEqual(second.local.slot, first.local.slot);
    first.local.writeAutosave({ content: named('First, again'), dirty: true });
    second.local.writeAutosave({ content: named('Second, again'), dirty: true });
    assert.deepEqual([first.local, second.local].map((local) => local.readAutosave().content.meta.name), ['First, again', 'Second, again']);
    assert.deepEqual(first.local.otherSlots().map(({ slot }) => slot), [second.local.slot]);

    // the other way round: the second tab writes to the slot it found, and the first one notices
    const other = browserStorage();
    const one = openTab(other);
    one.local.writeAutosave({ content: named('One'), dirty: true });
    const two = openTab(other);
    two.local.writeAutosave({ content: named('Two'), dirty: true });
    one.local.writeAutosave({ content: named('One'), dirty: true });
    assert.deepEqual([one.local, two.local].map((local) => local.readAutosave().content.meta.name), ['One', 'Two']);

    // a reload finds the slot of its tab again; a duplicated tab has the same session storage, but not the same slot for long
    const again = openTab(raw, second.session);
    assert.equal(again.saved.content.meta.name, 'Second, again');
    const copy = openTab(raw, second.session);
    copy.local.writeAutosave({ content: named('Copy'), dirty: true });
    again.local.writeAutosave({ content: named('Second, third time'), dirty: true });
    assert.deepEqual([copy.local, again.local].map((local) => local.readAutosave().content.meta.name), ['Copy', 'Second, third time']);
});

test('what a closed tab left unsaved becomes a document at the next start; what an open one keeps is left alone', async () => {
    const raw = browserStorage();
    const slotOf = (name, dirty) => { const tab = openTab(raw); tab.local.seen = 'another tab'; tab.local.writeAutosave({ content: named(name), dirty }); return tab.local.slot; };
    openTab(raw).local.writeAutosave({ content: named('Main'), dirty: true });
    const gone = slotOf('Closed with work', true);
    const saved = slotOf('Closed and saved', false);
    const copy = slotOf('Main', true);
    const open = slotOf('Still open', true);
    const damaged = 'uml4agent.autosave.older';
    raw.setItem(damaged, '{"content": {');
    assert.equal(new Set([gone, saved, copy, open]).size, 4);

    const next = openTab(raw);
    assert.equal(next.saved.content.meta.name, 'Main');
    const kept = adoptSlots(next.local, new Set([open]), (item) => `Rescued · ${item.content?.meta?.name ?? 'text'}`);
    assert.deepEqual(kept.map((entry) => entry.name), ['Rescued · Closed with work', 'Rescued · text'], 'not the saved one, and not what is open here anyway');
    assert.equal((await next.local.load(kept[0].id)).content.meta.name, 'Closed with work');
    assert.deepEqual(next.local.otherSlots().map(({ slot }) => slot), [open]);
    assert.deepEqual(adoptSlots(next.local, new Set([open]), () => 'x'), [], 'once is enough');

    // no room for the copy: nothing is removed
    raw.room = raw.used() + 10;
    assert.deepEqual([adoptSlots(next.local, new Set(), () => 'x'), next.local.otherSlots().length], [[], 1]);
    assert.deepEqual(new LocalStorageAdapter(null).otherSlots(), []);
    assert.deepEqual(new LocalStorageAdapter({ getItem: () => null }).otherSlots(), [], 'a storage that cannot list its keys');
});

test('the autosave of the former name is found when it could not be moved', () => {
    const raw = browserStorage();
    const text = slot({ content: named('Before the rename'), dirty: true });
    raw.setItem('umlmaker.autosave', text);
    raw.room = raw.used();                               // today's name is one character longer
    assert.equal(carryOverStorage(raw), 0);
    assert.equal(raw.getItem('umlmaker.autosave'), text, 'put back');
    const { local, saved } = openTab(raw);
    assert.equal(saved.content.meta.name, 'Before the rename');
    holdBack(local, saved, { name: 'no room' });
    assert.equal(raw.getItem('umlmaker.autosave'), text);
    raw.room = Infinity;
    assert.ok(holdBack(local, saved, { name: 'Rescued' }));
    assert.equal(raw.getItem('umlmaker.autosave'), null, 'kept as a document, and gone from there');

    // more than half of the storage: there is no room for both, so the old one makes way
    const large = browserStorage();
    large.setItem('umlmaker.autosave', text);
    large.room = large.used() + 20;
    assert.equal(carryOverStorage(large), 1);
    assert.deepEqual([...large.map], [['uml4agent.autosave', text]]);
});

test('an autosave that is no JSON is kept as it is', async () => {
    const raw = browserStorage();
    const store = new LocalStorageAdapter(raw);
    raw.setItem('uml4agent.autosave', '{"content":{"format":"uml4agent"');
    const saved = beginRestore(store);
    assert.equal(saved.reason.code, 'not-json');
    const entry = holdBack(store, saved, { name: 'Rescued' });
    assert.equal(store.readAutosaveText(), null);
    await assert.rejects(store.load(entry.id), (error) => error.text === '{"content":{"format":"uml4agent"');
});

/* ───────────────────────── what is shown ───────────────────────── */

test('the dialog is declared in JSON, and every reason, step and message has its words in both languages', () => {
    const page = readJson('src/frontend/studio/document-refused.page.json');
    const controller = readFileSync(path.join(root, 'src/frontend/studio/controller.js'), 'utf8');
    const source = readFileSync(path.join(root, 'src/frontend/studio/document-check.js'), 'utf8');
    const nodes = [];
    const walk = (node) => { nodes.push(node); for (const child of node.children || []) walk(child); };
    walk(page.root);
    assert.match(page.name, /^[A-Z][A-Za-z0-9]*Page$/);
    assert.deepEqual(nodes.filter((node) => node.type === 'component').map((node) => node.component), ['Text', 'Text', 'Text', 'TextArea', ...Array(4).fill('BasicButton')]);
    assert.deepEqual(nodes.flatMap((node) => Object.values(node.bindings || {})).sort(), ['refused.issues', 'refused.note', 'refused.reason', 'refused.text']);
    for (const id of nodes.flatMap((node) => Object.values(node.events || {}))) assert.ok(controller.includes(`'${id}':`), id);

    const lookup = (lang, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), Locale._strings[lang]);
    const codes = new Set([...source.matchAll(/code: (?:list === undefined \? )?'([a-z-]+)'(?: : '([a-z-]+)')?/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean));
    const steps = new Set([...source.matchAll(/step: '([a-z]+)'/g)].map((m) => m[1]));
    for (const code of ['not-json', 'too-deep', 'not-document', 'missing', 'not-list', 'not-object', 'axis', 'nowhere', 'failed']) assert.ok(codes.has(code), code);
    assert.ok(steps.size >= 7);
    const keys = [
        ...[...codes, 'unfinished', 'failedIn', 'not-saved-here'].map((code) => `refused.reason.${code}`), ...[...steps, 'show'].map((step) => `refused.step.${step}`),
        ...['missing', 'null', 'text', 'number', 'boolean', 'list', 'object'].map((found) => `refused.found.${found}`),
        ...[...controller.matchAll(/'((?:refused|status|msg|docs|import)\.[A-Za-z]+(?:\.[A-Za-z]+)?)'/g)].map((m) => m[1]).filter((key) => !['refused.retry'].includes(key)),
        'import.skipped.failed', 'status.notKept', 'msg.autosaveFailed',
        ...[...JSON.stringify(page).matchAll(/"i18n:umlStudio\.([A-Za-z0-9_.-]*)"/g)].map((m) => m[1]),
    ];
    for (const lang of ['zh-TW', 'en']) {
        // (those four are places in the state of the dialog, not texts)
        for (const key of new Set(keys)) assert.ok(['string', 'object'].includes(typeof lookup(lang, `umlStudio.${key}`)) || ['refused.reason', 'refused.issues', 'refused.text', 'refused.note'].includes(key), `${lang}: ${key}`);
    }
});

test('a refusal in words: the place, what is there instead, the diagram and the step', () => {
    const lang = Locale.getLang();
    try {
        Locale.setLang('en');
        assert.equal(refusalText({ code: 'missing', path: 'model' }), '"model" is missing.');
        assert.equal(refusalText(readSaved('[1,2]').reason), 'the text should be one JSON object, but it is a list.');
        assert.equal(refusalText({ code: 'not-list', path: 'model.elements', found: 'null' }), '"model.elements" should be a list, but it is null.');
        const failed = { code: 'failed', step: 'draw', diagram: 'Classes', detail: 'x is not a function' };
        assert.match(refusalText(failed), /"Classes".*laying out and drawing/);
        assert.ok(!refusalText(failed).includes('x is not a function'), 'the words of the program are not the reason');
        assert.match(refusalDetails(failed), /x is not a function/, '…they stand below it');
        assert.match(refusalText({ code: 'failed', step: 'code', detail: 'boom' }), /^an error while generating code/);
        const issues = Array.from({ length: 25 }, (_, i) => ({ severity: i % 5 ? 'error' : 'warning', path: `/model/${i}`, message: 'wrong' }));
        assert.deepEqual(refusalDetails({ code: 'missing', path: 'model' }, issues, 3).split('\n'), ['Problems found (20):', '/model/1 wrong', '/model/2 wrong', '/model/3 wrong', '… and 17 more']);
        assert.equal(refusalDetails({ code: 'missing', path: 'model' }, []), '');
    } finally {
        Locale.setLang(lang);
    }
});

test('the entry module: nothing is imported before main() can catch it, and the message needs none of it', () => {
    const app = readFileSync(path.join(root, 'src/frontend/app.js'), 'utf8');
    assert.doesNotMatch(app, /^import\s/m, 'a module that is missing or broken would leave an empty page');
    assert.ok(app.includes("url('./studio/document-refused.page.json')"));
    const message = app.slice(app.indexOf('function showBootError'), app.indexOf('main().catch'));
    assert.ok(message.length > 200);
    assert.doesNotMatch(message, /Locale|\bt\(|localize|lib\/ui|innerHTML|\.style\b/);
    assert.match(message, /[一-鿿]/, 'in Chinese');
    assert.match(message, /still in the browser/, 'and in English');
    assert.match(app.slice(app.indexOf('main().catch')), /showBootError\(message\);\s*window\.__umlBootError = message;/);
});
