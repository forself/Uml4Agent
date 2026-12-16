// The product was called UMLMaker before it was called Uml4Agent. Everything it wrote under the former name is
// still read — documents, stencil files, the clipboard, what the browser kept — and written back under today's name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
    FORMAT, LEGACY_FORMATS, parseDocument, serializeDocument, upgradeDocument, createEmptyDocument,
} from '../../src/frontend/uml/model/document.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { STENCIL_FORMAT, LEGACY_STENCIL_FORMATS, isStencilFormat, validateStencil, createStencil } from '../../src/frontend/uml/model/stencil.js';
import { CLIPBOARD_FORMAT, LEGACY_CLIPBOARD_FORMATS, copyItems, pasteItems } from '../../src/frontend/uml/model/edit.js';
import { carryOverStorage, STORAGE_PREFIX } from '../../src/frontend/studio/storage-keys.js';
import { root, readJson, sample, schema, rules } from './helpers.mjs';

/** A stand-in for localStorage. */
function memoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        get length() { return map.size; },
        key: (i) => [...map.keys()][i] ?? null,
        getItem: (key) => (map.has(key) ? map.get(key) : null),
        setItem: (key, value) => { map.set(key, String(value)); },
        removeItem: (key) => { map.delete(key); },
        dump: () => Object.fromEntries(map),
    };
}

test('the names: the product is Uml4Agent, in the title, the package and the format id', async () => {
    assert.deepEqual([FORMAT, [...LEGACY_FORMATS], STENCIL_FORMAT, CLIPBOARD_FORMAT, STORAGE_PREFIX], ['uml4agent', ['umlmaker'], 'uml4agent-stencil', 'uml4agent-clipboard', 'uml4agent.']);
    assert.equal(readJson('package.json').name, 'uml4agent');
    assert.ok(readFileSync(path.join(root, 'src/frontend/index.html'), 'utf8').includes('<title>Uml4Agent</title>'));
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    assert.deepEqual([Locale._strings['zh-TW'].umlStudio.title, Locale._strings.en.umlStudio.title], ['Uml4Agent', 'Uml4Agent']);
    // every sample is written under today's id
    for (const file of readdirSync(path.join(root, 'src/frontend/samples'))) assert.equal(readJson(`src/frontend/samples/${file}`).format, 'uml4agent', file);
    assert.equal(createEmptyDocument({ name: 'x' }).format, 'uml4agent');
    // the former name is left only where it is read on purpose (and in the plan, which tells the history)
    const allowed = new Set(['document.js', 'stencil.js', 'edit.js', 'storage-keys.js', 'uml-document.schema.json']);
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
    const stray = walk(path.join(root, 'src')).filter((file) => /umlmaker/i.test(readFileSync(file, 'utf8')) && !allowed.has(path.basename(file)));
    assert.deepEqual(stray.map((file) => path.relative(root, file)), []);
});

test('a document written under the former name opens, and is saved under the new one', () => {
    const old = sample('class-diagram');
    old.format = 'umlmaker';
    assert.equal(validateDocument(old, { schema, rules }).valid, true, 'the schema reads both ids');
    const opened = parseDocument(JSON.stringify(old));
    assert.equal(opened.format, 'uml4agent');
    assert.deepEqual({ ...opened, format: null }, { ...sample('class-diagram'), format: null }, 'nothing else changes');
    assert.ok(serializeDocument(opened).includes('"format": "uml4agent"'));
    assert.equal(upgradeDocument({ format: 'something-else' }).format, 'something-else', 'what is not a document of this tool is left as it is');
    assert.equal(validateDocument({ ...sample('class-diagram'), format: 'something-else' }, { schema, rules }).valid, false);
    assert.equal(upgradeDocument(null), null);
});

test('a stencil file and the clipboard of the former name are still taken', () => {
    const stencil = readJson('src/frontend/stencils/basic.stencil.json');
    assert.equal(stencil.format, 'uml4agent-stencil');
    assert.deepEqual([...LEGACY_STENCIL_FORMATS, isStencilFormat('umlmaker-stencil'), isStencilFormat('uml4agent-stencil'), isStencilFormat('umlmaker')], ['umlmaker-stencil', true, true, false]);
    assert.deepEqual([validateStencil(stencil, { schema }).valid, validateStencil({ ...stencil, format: 'umlmaker-stencil' }, { schema }).valid, validateStencil({ ...stencil, format: 'other' }, { schema }).valid],
        [true, true, false]);
    assert.equal(createStencil('Mine', []).format, 'uml4agent-stencil', 'what is written is of today');
    const doc = sample('class-diagram');
    const clip = copyItems(doc, 'd_domain', ['c_order']);
    assert.equal(clip.format, 'uml4agent-clipboard');
    assert.deepEqual([...LEGACY_CLIPBOARD_FORMATS], ['umlmaker-clipboard']);
    const pasted = pasteItems(doc, 'd_domain', { ...clip, format: 'umlmaker-clipboard' }, { rules, dx: 20, dy: 20 });
    assert.equal(pasted.elements.length, 1);
    assert.throws(() => pasteItems(doc, 'd_domain', { ...clip, format: 'other' }, { rules }), /nothing to paste/);
});

test('what the browser kept under the former name is carried over once: moved, never overwritten', () => {
    const storage = memoryStorage({
        'umlmaker.lang': 'en', 'umlmaker.index': '[{"id":"a"}]', 'umlmaker.doc.a': '{"format":"umlmaker"}', 'umlmaker.shapes': '[]',
        'umlmaker.export': '{"old":true}', 'uml4agent.export': '{"new":true}', 'someone-else.key': '1',
    });
    assert.equal(carryOverStorage(storage), 4);
    assert.deepEqual(storage.dump(), {
        'uml4agent.lang': 'en', 'uml4agent.index': '[{"id":"a"}]', 'uml4agent.doc.a': '{"format":"umlmaker"}', 'uml4agent.shapes': '[]',
        'umlmaker.export': '{"old":true}', 'uml4agent.export': '{"new":true}', 'someone-else.key': '1',
    }, 'a key that exists under the new name already keeps its value, and its former twin is not thrown away');
    assert.equal(carryOverStorage(storage), 0, 'nothing left to move');
    assert.deepEqual([carryOverStorage(null), carryOverStorage({ getItem() { return null; } })], [0, 0], 'no storage, or one that cannot list its keys');
    const broken = { length: 1, key: () => 'umlmaker.lang', getItem: () => null, setItem() { throw new Error('quota'); }, removeItem() {} };
    assert.equal(carryOverStorage(broken), 0, 'a storage that refuses is left as it is');
    // the Studio does this before it reads anything
    const app = readFileSync(path.join(root, 'src/frontend/app.js'), 'utf8');
    assert.ok(app.indexOf('carryOverStorage(storage)') > 0 && app.indexOf('carryOverStorage(storage)') < app.indexOf('initLanguage(storage)'));
});
