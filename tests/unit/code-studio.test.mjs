// The Studio side of the code conversion that needs no DOM: settings, the definitions of the Code tab and of the
// write-back dialog, and that every string they and the controller ask for exists in both languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CODE_DEFAULTS, normalizeCodeOptions, dominantLanguage, previewText } from '../../src/frontend/studio/code-options.js';
import { NOTE_CODES } from '../../src/frontend/uml/code/sync.js';
import { createLanguage } from '../../src/frontend/uml/code/types.js';
import { fieldNamesFor, buildFormDefinition, readValues, buildPatches } from '../../src/frontend/studio/form-codec.js';
import { root, readJson } from './helpers.mjs';
import { definitions, LANGUAGES } from './code-helpers.mjs';

const forms = readJson('src/frontend/studio/uml-element-forms.json');
const page = readJson('src/frontend/uml-studio.page.json');
const syncPage = readJson('src/frontend/studio/code-sync.page.json');

function nodesOf(definition) {
    const nodes = [];
    const walk = (node) => {
        nodes.push(node);
        for (const child of node.children || []) walk(child);
        for (const tab of node.tabs || []) walk(tab.content);
    };
    walk(definition.root);
    return nodes;
}

test('code options: defaults, what is accepted, and the language of a set of files', () => {
    assert.deepEqual(CODE_DEFAULTS, { language: 'java', dialect: 'ansi', scope: 'document', associations: true, removeMissing: false });
    assert.deepEqual(normalizeCodeOptions(null, LANGUAGES), CODE_DEFAULTS);
    assert.deepEqual(normalizeCodeOptions({ language: 'csharp', dialect: 'ansi', scope: 'diagram', associations: false, removeMissing: true }, LANGUAGES),
        { language: 'csharp', dialect: 'ansi', scope: 'diagram', associations: false, removeMissing: true });
    assert.deepEqual(normalizeCodeOptions({ language: 'cobol', scope: 'galaxy', associations: 'yes', removeMissing: 1, junk: true }, LANGUAGES), CODE_DEFAULTS, 'unknown values fall back');
    assert.equal(normalizeCodeOptions({}, ['typescript']).language, 'typescript', 'a language that is not offered is replaced by one that is');
    const sources = [{ language: 'java' }, { language: 'typescript' }, { language: 'typescript' }, { language: null }];
    assert.equal(dominantLanguage(sources), 'typescript', 'the language of most files');
    assert.equal(dominantLanguage(sources, 'java'), 'java', 'the language of the Code tab wins when any file is in it');
    assert.equal(dominantLanguage(sources, 'csharp'), 'typescript');
    assert.equal(dominantLanguage([{ language: null }]), null);
    assert.equal(previewText([{ path: 'a/B.java', text: 'class B {}\n' }, { path: 'C.java', text: 'class C {}\n' }]), '// ── a/B.java ──\nclass B {}\n\n// ── C.java ──\nclass C {}\n');
    assert.equal(previewText([]), '');
});

test('the code options form is defined in uml-element-forms.json and edits exactly the settings', () => {
    const names = fieldNamesFor(forms, { type: 'code' });
    assert.deepEqual(names, ['codeScope', 'codeAssociations', 'codeRemoveMissing']);
    const sources = { code: { ...CODE_DEFAULTS } };
    const values = readValues(forms, names, sources);
    assert.deepEqual(values, { codeScope: 'document', codeAssociations: true, codeRemoveMissing: false });
    assert.deepEqual(buildPatches(forms, names, values, sources).patches.code, {}, 'an untouched form changes nothing');
    const { patches, errors } = buildPatches(forms, names, { codeScope: 'diagram', codeAssociations: false, codeRemoveMissing: true }, sources);
    assert.deepEqual([errors, patches.code], [[], { scope: 'diagram', associations: false, removeMissing: true }]);
    assert.deepEqual(normalizeCodeOptions({ ...CODE_DEFAULTS, ...patches.code }, LANGUAGES), { language: 'java', dialect: 'ansi', scope: 'diagram', associations: false, removeMissing: true });
    const definition = buildFormDefinition(forms, names, { name: 'UmlCodeOptionsForm' });
    assert.deepEqual(definition.fields.map((f) => f.fieldType), ['select', 'toggle', 'toggle']);
    assert.deepEqual(forms.fields.codeScope.options.map((o) => o.value), ['document', 'diagram']);
});

test('the Code tab is declared in the page definition and wired to the code commands', () => {
    const nodes = nodesOf(page);
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const tabs = nodes.find((n) => n.type === 'tabs').tabs.map((tab) => tab.id);
    assert.deepEqual(tabs, ['props', 'outline', 'layers', 'find', 'json', 'code', 'issues', 'docs']);
    assert.deepEqual([byId['code-preview'].component, byId['code-preview'].bindings], ['CodeBlock', { code: 'uml.codeText' }]);
    assert.deepEqual(byId['code-language'].bindings, { items: 'uml.codeLanguages', value: 'uml.codeLanguage' });
    const wired = Object.fromEntries(['code-language', 'code-import', 'code-import-folder', 'code-sync', 'code-export', 'code-options'].map((id) => [id, Object.values(byId[id].events)[0]]));
    assert.deepEqual(wired, {
        'code-language': 'uml.set-code-language', 'code-import': 'uml.import-code', 'code-import-folder': 'uml.import-code-folder',
        'code-sync': 'uml.sync-code', 'code-export': 'uml.export-code', 'code-options': 'uml.code-options',
    });
    // the upload button accepts exactly the extensions the language table knows, and those of SQL (an ER diagram is written as SQL)
    const accepted = byId['code-import'].options.customAccept.split(',').sort();
    const sqlExtensions = readJson('src/frontend/uml/sql/sql-dialects.json').extensions;
    assert.deepEqual(accepted, [...Object.values(definitions.languages).flatMap((lang) => lang.extensions), ...sqlExtensions].sort());
    assert.equal(byId['code-import'].options.multiple, true);
    assert.equal(byId['code-import'].options.maxSize, definitions.maxFileBytes);
});

test('code-sync.page.json: a tool page of its own, bound to sync.* state and commands', () => {
    assert.match(syncPage.name, /^[A-Z][A-Za-z0-9]*Page$/);
    assert.equal(syncPage.type, 'tool');
    const nodes = nodesOf(syncPage);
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
    assert.deepEqual([...commands].sort(), ['sync.apply', 'sync.cancel', 'sync.compare', 'sync.pick-file', 'sync.pick-note']);
    assert.deepEqual([...bindings].sort(), ['sync.active', 'sync.busy', 'sync.cannotWrite', 'sync.closeLabel', 'sync.diff', 'sync.files', 'sync.message', 'sync.messageKind', 'sync.notes', 'sync.notesTitle', 'sync.summary']);
    assert.deepEqual(nodes.filter((n) => n.type === 'component').map((n) => n.component), ['Text', 'Alert', 'List', 'CodeBlock', 'Text', 'IssueList', 'BasicButton', 'BasicButton', 'BasicButton']);
});

test('what the write-back dialog lists: changed files, every note and every file that was not read, with the reason', async () => {
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const { syncView, notesToCheck, syncDiff } = await import('../../src/frontend/studio/code-views.js');
    const lang = createLanguage(definitions, 'java');
    const files = [
        { path: 'pier/Berth.java', status: 'changed', before: 'class Berth {\n}\n', after: 'class Berth {\n    int depth;\n}\n' }, { path: 'pier/Quay.java', status: 'same', before: 'x', after: 'x' },
        { path: 'pier/Tide.java', status: 'new', before: '', after: 'class Tide {\n}\n' },
    ];
    const folder = {
        files: [{}, {}], truncated: true,
        unread: [{ path: 'pier/Old.java', reason: 'encoding' }, { path: 'pier/Huge.JAVA', reason: 'size' }, { path: 'shut/', reason: 'read' }, { path: 'pier/Locked.java', reason: 'read' }, { path: 'web/app.ts', reason: 'encoding' }],
    };
    const stats = { added: 1, updated: 0, removed: 0, created: 1 };
    const before = Locale.getLang();
    try {
        for (const id of ['zh-TW', 'en']) {
            Locale.setLang(id);
            const plan = { files, stats, notes: [...NOTE_CODES, 'relation'].map((code) => ({ code, name: 'Berth.moor', detail: code === 'left' ? '' : 'Rope', ...(['left', 'param-used'].includes(code) ? { file: 'pier/Berth.java' } : {}) })) };
            const view = syncView(folder, plan, definitions, lang);
            assert.deepEqual(view.pending.map((f) => f.path), ['pier/Berth.java', 'pier/Tide.java']);
            assert.deepEqual(view.rows.map((r) => r.primary), ['pier/Berth.java', 'pier/Tide.java']);
            assert.match(view.rows[0].secondary, / · 2 /, 'how many notes a file has is told in its row');
            assert.doesNotMatch(view.rows[1].secondary, / · \d+ .* · /);
            const unread = view.notes.filter((n) => n.code === 'unread');
            assert.deepEqual(unread.map((n) => n.source.path), ['pier/Old.java', 'pier/Huge.JAVA', 'shut/', 'pier/Locked.java'], 'a file of another language is not this one\'s business; a folder may hold anything');
            assert.equal(new Set(unread.map((n) => n.message)).size, 4, 'each with its own reason');
            assert.match(unread[1].message, /1 MB/);
            assert.deepEqual(notesToCheck(view.notes).map((n) => n.code), ['import', 'param-used']);
            for (const note of view.notes) assert.equal(note.severity, note.code === 'unread' || ['import', 'param-used'].includes(note.code) ? 'warning' : 'info', note.code);
            const said = JSON.stringify(view);
            assert.doesNotMatch(said, /umlStudio\.|\{[a-z]+\}/, 'no key and no placeholder is left in a text');
            assert.ok(view.notes.every((n) => n.message === n.message.trim() && n.message));
            const short = syncView({ ...folder, unread: [] }, { files: [files[1]], stats: { ...stats, created: 0 }, notes: [] }, definitions, lang);
            assert.deepEqual([short.pending, short.notes.length], [[], 1], 'a folder that was not read to the end is never called up to date');
            assert.notEqual(short.summary, view.summary);
        }
    } finally {
        Locale.setLang(before);
    }
    assert.match(syncDiff(files[0]), /^\+     int depth;$/m);
    assert.equal(syncDiff(files[2]), files[2].after);
});

test('the report after writing names every file: what was written, what was not, and why', async () => {
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const { writeReport, readProblem, fileNames, folderProblem } = await import('../../src/frontend/studio/code-views.js');
    const before = Locale.getLang();
    const nothing = { written: [], conflicts: [], failed: [], pending: [] };
    try {
        for (const [id, first] of [['zh-TW', '什麼都沒有寫入。'], ['en', 'Nothing was written.']]) {
            Locale.setLang(id);
            assert.deepEqual(writeReport({ ...nothing, written: ['A.java'] }), { done: true, text: '' });
            const conflict = writeReport({ ...nothing, conflicts: ['pier/Berth.java'], pending: ['pier/Tide.java'] });
            assert.equal(conflict.done, false);
            const lines = conflict.text.split('\n');
            assert.equal(lines[0], first);
            assert.deepEqual(lines.filter((line) => line.startsWith('  ')), ['  pier/Berth.java', '  pier/Tide.java']);
            const partial = writeReport({
                ...nothing, written: ['A.java', 'B.java'],
                failed: [...['NotAllowedError', 'NoModificationAllowedError', 'NotReadableError', 'QuotaExceededError'].map((error, i) => ({ path: `F${i}.java`, message: 'browser words', error })), { path: 'X.java', message: 'something else', error: 'OddError' }],
            });
            assert.ok(!partial.text.includes(first), 'something was written');
            for (const name of ['A.java', 'B.java', 'F0.java', 'F1.java', 'F2.java', 'F3.java', 'X.java']) assert.ok(partial.text.includes(name), name);
            assert.equal(partial.text.match(/browser words/g), null, 'known errors are told in the language of the interface');
            assert.ok(partial.text.includes('something else'), 'an unknown one as the browser says it');
            for (const reason of ['size', 'encoding', 'read', 'language', 'parse']) assert.doesNotMatch(readProblem(definitions, { path: 'A.java', reason }), /umlStudio|\{/, reason);
            assert.match(fileNames([{ path: 'A.java', why: 'w' }, { path: 'B.java' }, { path: 'C.java' }, { path: 'D.java' }]), /^A\.java.*w.*B\.java.*C\.java.*1/);
            assert.notEqual(folderProblem(Object.assign(new Error('browser words'), { name: 'NotAllowedError' })), folderProblem(new Error('browser words')));
            assert.doesNotMatch([partial.text, conflict.text, folderProblem(new Error('x'))].join(), /umlStudio\.|\{[a-z]+\}/);
        }
    } finally {
        Locale.setLang(before);
    }
});

test('every string of the code definitions and of the controller exists in zh-TW and in English', async () => {
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const lookup = (lang, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), Locale._strings[lang]);
    const keys = new Set([...JSON.stringify(syncPage).matchAll(/"i18n:([A-Za-z0-9_.-]+)"/g)].map((m) => m[1]));
    // t('some.key') in the controller: a key that is missing shows up on screen as the key itself
    const controller = readFileSync(path.join(root, 'src/frontend/studio/controller.js'), 'utf8');
    for (const m of controller.matchAll(/\bt\('([A-Za-z0-9_.-]+)'/g)) keys.add(`umlStudio.${m[1]}`);
    // notes of a write-back plan are looked up by their code
    const toUml = readFileSync(path.join(root, 'src/frontend/uml/code/to-uml.js'), 'utf8');
    const codes = new Set([...NOTE_CODES, ...[...toUml.matchAll(/\{ code: '([a-z-]+)'/g)].map((m) => m[1])]);
    assert.deepEqual([...codes].sort(), ['ambiguous', 'exists', 'has-body', 'hidden', 'import', 'import-value', 'kind', 'left', 'member-exists', 'nested', 'overlap', 'overload', 'param-used', 'params', 'parse',
        'record-component', 'relation', 'super-call', 'truncated', 'unread-type', 'unsafe']);
    for (const code of codes) keys.add(`umlStudio.code.note.${code}`);
    for (const id of LANGUAGES) assert.ok(definitions.languages[id].label, `${id} has a label (shown as it is, not translated)`);
    assert.ok(keys.size > 60, `${keys.size} keys checked`);
    for (const lang of ['zh-TW', 'en']) {
        const missing = [...keys].filter((key) => typeof lookup(lang, key) !== 'string' || !lookup(lang, key));
        assert.deepEqual(missing, [], `${lang}: missing strings`);
    }
});
