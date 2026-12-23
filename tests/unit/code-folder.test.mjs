// Source files in a folder: what is read, what is reported as unread, and that writing back never destroys anything —
// against a folder in memory that behaves like the ones of the File System Access API. (studio/code-io.js re-exports
// these functions for the browser; it needs lib/, which a fresh checkout does not have, so it is not imported here.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeSource, readDirectory, existingPaths, planFolder, writeDirectory, readSourceFiles } from '../../src/frontend/uml/code/folder.js';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { definitions, language } from './code-helpers.mjs';

/* ───────────────────────── a folder in memory ───────────────────────── */

const failure = (name, message = name) => Object.assign(new Error(message), { name });
const bytesOf = (content) => (typeof content === 'string' ? new TextEncoder().encode(content) : Uint8Array.from(content));

class MemoryFile {
    kind = 'file';
    constructor(name, bytes, disk) { Object.assign(this, { name, bytes, disk }); }
    async getFile() {
        this.disk.log.push(`read ${this.name}`);
        if (this.disk.fails(`read ${this.name}`)) throw failure('NotReadableError');
        const { bytes } = this;
        return { name: this.name, size: this.size ?? bytes.length, arrayBuffer: async () => bytes.slice().buffer, text: async () => new TextDecoder().decode(bytes) };
    }
    async createWritable() {
        if (this.disk.fails(`open ${this.name}`)) throw failure('NotAllowedError', 'no permission');
        const parts = [];
        return {
            write: async (data) => { if (this.disk.fails(`write ${this.name}`)) throw failure('QuotaExceededError', 'the disk is full'); parts.push(...bytesOf(data)); },
            close: async () => { this.disk.log.push(`write ${this.name}`); this.bytes = Uint8Array.from(parts); },       // only here, as in the browser
            abort: async () => { this.disk.log.push(`abort ${this.name}`); },
        };
    }
}

class MemoryFolder {
    kind = 'directory';
    constructor(name, disk) { Object.assign(this, { name, disk, content: new Map() }); }
    /** Names are told apart by case or not, as the disk has it; what is listed is the name as it was given. */
    find(name) { return [...this.content.values()].find((e) => e.name === name || (this.disk.caseless && e.name.toLowerCase() === name.toLowerCase())); }
    async *entries() {
        this.disk.log.push(`list ${this.name}`);
        if (this.disk.fails(`list ${this.name}`)) throw failure('NotAllowedError');
        for (const entry of [...this.content.values()]) yield [entry.name, entry];
    }
    async get(name, kind, create, make) {
        if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) throw new TypeError('Name is not allowed.');
        const found = this.find(name);
        if (found && found.kind !== kind) throw failure('TypeMismatchError');
        if (found) return found;
        if (!create) throw failure('NotFoundError');
        this.disk.log.push(`create ${name}`);
        const made = make();
        this.content.set(name, made);
        return made;
    }
    getDirectoryHandle(name, { create = false } = {}) { return this.get(name, 'directory', create, () => new MemoryFolder(name, this.disk)); }
    getFileHandle(name, { create = false } = {}) { return this.get(name, 'file', create, () => new MemoryFile(name, new Uint8Array(), this.disk)); }
    async removeEntry(name) {
        const found = this.find(name);
        if (!found) throw failure('NotFoundError');
        if (found.content?.size) throw failure('InvalidModificationError');
        this.disk.log.push(`remove ${found.name}`);
        this.content.delete(found.name);
    }
}

/** @param {Record<string, string|number[]>} files  path → text or bytes; `failing` lists what does not work (`read A.java`) */
function folder(files, { caseless = false, failing = [] } = {}) {
    const disk = { caseless, log: [], fails: (what) => failing.includes(what) };
    const root = new MemoryFolder('root', disk);
    const put = (path, content) => {
        const parts = path.split('/');
        let dir = root;
        for (const part of parts.slice(0, -1)) { if (!dir.content.has(part)) dir.content.set(part, new MemoryFolder(part, disk)); dir = dir.content.get(part); }
        const file = new MemoryFile(parts.at(-1), bytesOf(content), disk);
        dir.content.set(file.name, file);
        return file;
    };
    const handles = Object.fromEntries(Object.entries(files).map(([path, content]) => [path, put(path, content)]));
    const all = (dir = root, prefix = '') => [...dir.content.values()].flatMap((e) => (e.kind === 'file' ? [[prefix + e.name, e.bytes]] : [[`${prefix}${e.name}/`, null], ...all(e, `${prefix}${e.name}/`)]));
    return { root, disk, put, handles, paths: () => all().map(([path]) => path).sort(), bytes: (path) => all().find(([p]) => p === path)?.[1], text: (path) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(all().find(([p]) => p === path)[1]) };
}

const BOM = '﻿';
const limits = (extra) => ({ ...definitions, ...extra });
/** 港口 in Big5: every byte pair is no UTF-8. */
const BIG5 = [0xb4, 0xe4, 0xa4, 0x66];
const around = (before, bytes, after) => [...bytesOf(before), ...bytes, ...bytesOf(after)];

/* ───────────────────────── reading ───────────────────────── */

test('decodeSource: what it returns as text can be written back byte for byte', () => {
    for (const text of ['', 'class A { }', `${BOM}class A { }\r\n`, `${BOM}${BOM}twice`, '港口 🚢  ', 'a\tb\u0001']) {
        const { text: read, bom, reason } = decodeSource(bytesOf(text));
        assert.equal(reason, undefined);
        assert.deepEqual([...bytesOf((bom ? BOM : '') + read)], [...bytesOf(text)]);
    }
    assert.deepEqual(decodeSource(bytesOf(`${BOM}x`)), { text: 'x', bom: true });
    for (const bytes of [around('// ', BIG5, '\nclass A { }'), [0xc0, 0x80], bytesOf('a\u0000b'), [0xff, 0xfe, 0x61, 0x00], [0xfe, 0xff, 0x00, 0x61]]) assert.equal(decodeSource(Uint8Array.from(bytes)).reason, 'encoding');
    assert.match(decodeSource(Uint8Array.from(around('// ', BIG5, '\nclass A { }'))).text, /^\/\/ �+f?\nclass A \{ \}$/, 'what can be made out is kept for looking up names');
    assert.equal(decodeSource(Uint8Array.from([0xff, 0xfe, 0x61, 0x00])).text.endsWith('a'), true, 'UTF-16 is recognised by its mark');
});

test('readDirectory: files with their mark apart; everything it could not read is listed with the reason', async () => {
    const disk = folder({
        'src/Berth.java': 'class Berth { }\r\n', 'src/Quay.cs': `${BOM}class Quay { }`, 'README.md': '# no source',
        'src/Old.java': around('// ', BIG5, '\nclass Old { }'), 'src/Wide.cs': [0xff, 0xfe, 0x61, 0x00], 'src/Long.java': `class Long { /* ${'x'.repeat(200)} */ }`, 'src/Huge.java': 'class Huge { }',
        'src/Locked.java': 'class Locked { }', 'shut/A.java': 'class A { }', 'node_modules/x/B.js': 'class B { }', '.git/C.js': 'class C { }',
    }, { failing: ['read Locked.java', 'list shut'] });
    disk.handles['src/Huge.java'].size = 40 * 1024 * 1024;
    const { files, truncated, unread } = await readDirectory(disk.root, limits({ maxFileBytes: 100 }));
    assert.deepEqual(files, [{ path: 'src/Berth.java', text: 'class Berth { }\r\n', language: 'java', bom: false }, { path: 'src/Quay.cs', text: 'class Quay { }', language: 'csharp', bom: true }]);
    assert.equal(truncated, false);
    assert.deepEqual(unread.map(({ path, reason, text }) => [path, reason, text === undefined ? null : /class (\w+)/.exec(text)?.[1] ?? '']), [
        ['shut/', 'read', null], ['src/Huge.java', 'size', null], ['src/Locked.java', 'read', null], ['src/Long.java', 'size', 'Long'], ['src/Old.java', 'encoding', 'Old'], ['src/Wide.cs', 'encoding', ''],
    ]);
    assert.ok(!disk.disk.log.some((line) => /node_modules|\.git/.test(line)), 'folders to skip are not entered');
});

test('readDirectory: stops at the limit and says so', async () => {
    const files = Object.fromEntries(['a', 'b', 'c', 'd'].map((name) => [`${name}.js`, 'export class X { }']));
    const few = await readDirectory(folder(files).root, limits({ maxFiles: 3 }));
    assert.deepEqual([few.files.length, few.truncated], [3, true]);
    const all = await readDirectory(folder(files).root, limits({ maxFiles: 4 }));
    assert.deepEqual([all.files.length, all.truncated], [4, false], 'exactly as many as there are is all of them');
    await assert.rejects(readDirectory(folder(files, { failing: ['list root'] }).root, definitions), { name: 'NotAllowedError' }, 'the folder itself cannot be listed: an error, not an empty folder');
});

test('readSourceFiles: names what it left out', async () => {
    const file = (name, text, extra = {}) => ({ name, size: text.length, text: async () => text, ...extra });
    const result = await readSourceFiles([
        file('A.java', 'class A { }'), file('b.ts', 'class B { }', { webkitRelativePath: 'src/b.ts' }), file('notes.txt', 'x'), file('Big.java', 'class Big { }'.padEnd(200)),
        file('gone.js', '', { text: async () => { throw failure('NotFoundError'); } }),
    ], limits({ maxFileBytes: 100 }));
    assert.deepEqual([...result], [{ path: 'A.java', text: 'class A { }', language: 'java' }, { path: 'src/b.ts', text: 'class B { }', language: 'typescript' }]);
    assert.deepEqual(result.skipped, [{ path: 'notes.txt', reason: 'language' }, { path: 'Big.java', reason: 'size' }, { path: 'gone.js', reason: 'read' }]);
});

/* ───────────────────────── looking up ───────────────────────── */

test('existingPaths: ignoring case, also where readDirectory does not go, and only along the way', async () => {
    const disk = folder({ 'build/Harbour/Berth.java': 'x', 'src/tide.java': 'x', 'src/deep/er/A.java': 'x', plain: 'x', 'CASE/a.java': 'x', 'case/b.java': 'x' });
    const ask = (...paths) => existingPaths(disk.root, paths);
    assert.deepEqual(await ask('build/harbour/BERTH.java', 'src/Tide.java', 'src/Buoy.java', 'other/Tide.java'), ['build/harbour/BERTH.java', 'src/Tide.java']);
    assert.ok(!disk.disk.log.includes('list deep') && !disk.disk.log.includes('list CASE'), 'no folder that is not on the way');
    assert.equal(disk.disk.log.filter((line) => line === 'list src').length, 1, 'each folder once');
    assert.deepEqual(await ask('case/A.java', 'Case/B.java', 'Case/C.java'), ['case/A.java', 'Case/B.java'], 'two folders that differ in case are both looked at');
    assert.deepEqual(await ask('plain/X.java', 'src', 'src/deep'), ['plain/X.java', 'src', 'src/deep'], 'a file where a folder would have to be; a folder of that name');
    assert.deepEqual(await ask('../A.java', '', '/A.java', 'a//B.java', 'a\\B.java', './A.java'), ['../A.java', '', '/A.java', 'a//B.java', 'a\\B.java', './A.java'], 'no place in the folder: nothing to write to');
    assert.deepEqual(await existingPaths(folder({ 'shut/A.java': 'x' }, { failing: ['list shut'] }).root, ['shut/B.java', 'C.java']), ['shut/B.java'], 'what cannot be looked up counts as taken');
});

/* ───────────────────────── writing ───────────────────────── */

const changed = (path, before, text, bom = false) => ({ path, before, text, status: 'changed', bom });
const fresh = (path, text) => ({ path, before: '', text, status: 'new', bom: false });

test('writeDirectory: changed and new files, folders made as needed, the byte order mark kept', async () => {
    const disk = folder({ 'A.java': 'class A { }\r\n', 'src/B.cs': `${BOM}class B { }` });
    const result = await writeDirectory(disk.root, [changed('A.java', 'class A { }\r\n', 'class A { int x; }\r\n'), changed('src/B.cs', 'class B { }', 'class B { int y; }', true), fresh('port/sea/C.java', 'class C { }'), fresh('port/sea/D.java', 'class D { }')]);
    assert.deepEqual(result, { written: ['A.java', 'src/B.cs', 'port/sea/C.java', 'port/sea/D.java'], conflicts: [], failed: [], pending: [] });
    assert.deepEqual([disk.text('A.java'), disk.text('src/B.cs'), disk.text('port/sea/C.java')], ['class A { int x; }\r\n', `${BOM}class B { int y; }`, 'class C { }']);
    const { log } = disk.disk;
    const lastLook = Math.max(...log.map((line, i) => (/^(read|list)/.test(line) ? i : -1)));
    const firstTouch = log.findIndex((line) => /^(create|write)/.test(line));
    assert.ok(lastLook < firstTouch, 'everything is looked at before anything is made');
    assert.equal(log.filter((line) => line === 'create port').length, 1);
});

test('writeDirectory: one file that is not what the plan was made from, and nothing at all is written', async () => {
    const cases = [
        ['somebody saved it meanwhile', { 'A.java': 'class A { /* mine */ }' }, changed('A.java', 'class A { }', 'class A { int x; }')],
        ['only the line ends changed', { 'A.java': 'class A {\r\n}' }, changed('A.java', 'class A {\n}', 'class A {\nint x;\n}')],
        ['the byte order mark is gone', { 'A.java': 'class A { }' }, changed('A.java', 'class A { }', 'class A { int x; }', true)],
        ['there is one now', { 'A.java': `${BOM}class A { }` }, changed('A.java', 'class A { }', 'class A { int x; }')],
        ['it is in another encoding', { 'A.java': around('// ', BIG5, '') }, changed('A.java', '// ��f', '// x')],
        ['it was deleted', {}, changed('A.java', 'class A { }', 'class A { int x; }')],
        ['it is a folder', { 'A.java/x': '' }, changed('A.java', 'class A { }', 'class A { int x; }')],
        ['a plan without the old text', { 'A.java': 'class A { }' }, { path: 'A.java', text: 'class A { int x; }', status: 'changed' }],
        ['the new file is there', { 'A.java': 'class A { }' }, fresh('A.java', 'class A { int x; }')],
        ['… in another spelling', { 'a.JAVA': 'class A { }' }, fresh('A.java', 'class A { int x; }')],
        ['a file stands in the way', { src: 'x' }, fresh('src/A.java', 'class A { }')],
    ];
    for (const [why, files, target] of cases) {
        const disk = folder({ 'Fine.java': 'class Fine { }', ...files });
        const before = disk.paths().map((path) => [path, String(disk.bytes(path))]);
        const result = await writeDirectory(disk.root, [changed('Fine.java', 'class Fine { }', 'class Fine { int x; }'), fresh('new/folder/New.java', 'class New { }'), target]);
        assert.deepEqual(result, { written: [], conflicts: [target.path], failed: [], pending: ['Fine.java', 'new/folder/New.java'] }, why);
        assert.deepEqual(disk.paths().map((path) => [path, String(disk.bytes(path))]), before, `${why}: the folder is as it was`);
        assert.ok(!disk.disk.log.some((line) => /^(create|write|remove)/.test(line)), why);
    }
});

test('writeDirectory: a file that fails does not stop the others, and leaves nothing half done', async () => {
    const files = { 'A.java': 'class A { }', 'B.java': 'class B { }', 'C.java': 'class C { }' };
    const disk = folder(files, { failing: ['open A.java', 'write B.java', 'write New.java', 'write Other.java'] });
    const result = await writeDirectory(disk.root, [
        changed('A.java', 'class A { }', 'a'), changed('B.java', 'class B { }', 'b'), fresh('new/deep/New.java', 'n'), fresh('Other.java', 'o'), changed('C.java', 'class C { }', 'c'), fresh('D.java', 'd'),
    ]);
    assert.deepEqual(result, {
        written: ['C.java', 'D.java'], conflicts: [], pending: [],
        failed: [{ path: 'A.java', message: 'no permission', error: 'NotAllowedError' }, ...['B.java', 'new/deep/New.java', 'Other.java'].map((path) => ({ path, message: 'the disk is full', error: 'QuotaExceededError' }))],
    });
    assert.deepEqual([disk.text('A.java'), disk.text('B.java'), disk.text('C.java')], ['class A { }', 'class B { }', 'c'], 'a file that could not be written has its old text');
    assert.deepEqual(disk.paths(), ['A.java', 'B.java', 'C.java', 'D.java'], 'no empty file and no empty folder stays behind');
});

test('writeDirectory: a file that cannot be read again is not written, and neither are the others', async () => {
    const disk = folder({ 'A.java': 'class A { }', 'B.java': 'class B { }' }, { failing: ['read A.java'] });
    const result = await writeDirectory(disk.root, [changed('A.java', 'class A { }', 'a'), changed('B.java', 'class B { }', 'b')]);
    assert.deepEqual(result, { written: [], conflicts: [], failed: [{ path: 'A.java', message: 'NotReadableError', error: 'NotReadableError' }], pending: ['B.java'] });
    assert.equal(disk.text('B.java'), 'class B { }');
});

test('writeDirectory: always answers — also to paths outside the folder, the same path twice, or no files', async () => {
    const disk = folder({ 'A.java': 'class A { }' });
    assert.deepEqual(await writeDirectory(disk.root, undefined), { written: [], conflicts: [], failed: [], pending: [] });
    const outside = await writeDirectory(disk.root, [fresh('../evil.java', 'x'), null, fresh('B.java', 'b')]);
    assert.deepEqual([outside.written, outside.pending, outside.failed.map((f) => f.path)], [[], ['B.java'], ['../evil.java', '']]);
    const twice = await writeDirectory(disk.root, [fresh('B.java', 'b'), fresh('b.java', 'c')]);
    assert.deepEqual([twice.written, twice.conflicts, twice.pending], [[], ['b.java'], ['B.java']]);
    assert.deepEqual(disk.paths(), ['A.java']);
});

/* ───────────────────────── the whole way ───────────────────────── */

/** What the interface does: read, plan (asking which new paths are taken), write. */
async function writeBack(root, doc, id, options = {}) {
    const plan = await planFolder(doc, { handle: root, ...(await readDirectory(root, options.definitions || definitions)) }, { lang: language(id) });
    const result = await writeDirectory(root, plan.files.filter((file) => file.status !== 'same').map(({ path, status, before, after, bom }) => ({ path, status, before, text: after, bom })));
    return { plan, result };
}

test('planFolder: only files of the language are planned; paths are asked for until none is taken, and a lookup that never agrees ends', async () => {
    const doc = createEmptyDocument({});
    doc.model.elements = ['Berth', 'Quay', 'Tide'].map((name) => ({ id: name, kind: 'class', name, operations: [] }));
    const disk = folder({ 'Berth.java': 'class Berth { }', 'other.ts': 'export class Quay { }', 'QUAY.JAVA/x': '' });
    const read = { handle: disk.root, ...(await readDirectory(disk.root, definitions)) };
    const plan = await planFolder(doc, read, { lang: language('java') });
    assert.deepEqual(plan.files.map((f) => [f.path, f.status]), [['Berth.java', 'same'], ['Tide.java', 'new']], 'the TypeScript file is no Java file, and Quay.java is taken by a folder');
    assert.deepEqual(plan.notes.map((n) => [n.code, n.name]), [['exists', 'Quay']]);
    const partial = await planFolder(doc, { ...read, truncated: true }, { lang: language('java') });
    assert.deepEqual([partial.files.map((f) => f.status), partial.notes.map((n) => n.code)], [['same'], ['truncated']], 'a folder that was not read completely gets no new file');
    // a disk that finds everything taken: every name is asked for once, then there is nothing left to create
    const full = { name: 'full', entries: async function* entries() { throw failure('NotAllowedError'); } };
    const none = await planFolder(doc, { handle: full, files: [] }, { lang: language('java') });
    assert.deepEqual([none.files, none.notes.map((n) => n.code)], [[], ['exists', 'exists', 'exists']]);
});

test('folder → plan → folder: every file that was there is there afterwards, and a second time there is nothing to do', async () => {
    const doc = createEmptyDocument({});
    const element = (id, name) => ({ id, kind: 'class', name, operations: [{ name: 'check', visibility: '+', params: [] }] });
    doc.model.elements = [element('a', 'Berth'), element('b', 'Quay'), element('c', 'Tide'), element('d', 'Lost'), element('e', 'Anchor'), { id: 'p', kind: 'package', name: 'build', members: ['c'] }];
    for (const caseless of [false, true]) {
        const files = {
            'Berth.java': `${BOM}public class Berth {\r\n    /* 泊位 */\r\n}\r\n`, 'quay.java': 'class SomethingElse { }\n', 'build/Tide.java': 'package build;\n\nclass Tide { }\n',
            'legacy.java': around('// ', BIG5, '\npublic class Lost {\n    void keep() { }\n}\n'), 'build/notes.txt': 'keep me',
        };
        const disk = folder(files, { caseless });
        const untouched = ['quay.java', 'build/Tide.java', 'legacy.java', 'build/notes.txt'].map((path) => [path, String(disk.bytes(path))]);
        const { plan, result } = await writeBack(disk.root, doc, 'java');
        assert.deepEqual(result, { written: ['Berth.java', 'Anchor.java'], conflicts: [], failed: [], pending: [] });
        assert.deepEqual(plan.notes.map((n) => [n.code, n.name, n.detail]).sort(), [['exists', 'Quay', 'Quay.java'], ['exists', 'Tide', 'build/Tide.java'], ['unread-type', 'Lost', 'legacy.java']]);
        for (const [path, bytes] of untouched) assert.equal(String(disk.bytes(path)), bytes, path);
        assert.ok(disk.text('Berth.java').startsWith(`${BOM}public class Berth {\r\n    /* 泊位 */\r\n`), 'mark, comment and line ends');
        assert.match(disk.text('Berth.java'), /public void check\(\) \{\r\n/);
        assert.doesNotMatch(disk.text('Berth.java'), /[^\r]\n/);
        const again = await writeBack(disk.root, doc, 'java');
        assert.deepEqual([again.plan.files.map((f) => f.status), again.result.written], [['same', 'same', 'same'], []]);
    }
});
