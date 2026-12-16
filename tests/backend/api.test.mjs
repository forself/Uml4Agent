// Backend integration test: the real Uml4Agent API (.NET Minimal API + BaseOrm + SQLite) driven over HTTP by the
// same ApiStorageAdapter the Studio uses. Needs a built backend (npm run backend:build); skipped when it is missing.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiStorageAdapter, StorageConflictError, StorageError } from '../../src/frontend/studio/storage.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const backendDir = path.join(root, 'backend');

function findDll() {
    const bin = path.join(backendDir, 'bin');
    if (!existsSync(bin)) return null;
    for (const config of ['Release', 'Debug']) {
        const dir = path.join(bin, config);
        if (!existsSync(dir)) continue;
        for (const tfm of readdirSync(dir)) {
            const dll = path.join(dir, tfm, 'Uml4AgentApi.dll');
            if (existsSync(dll)) return dll;
        }
    }
    return null;
}

const freePort = () => new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

const dll = findDll();
const skip = dll ? false : 'backend is not built (run: npm run backend:build)';
const sampleDoc = () => ({
    format: 'uml4agent', formatVersion: 1, meta: { name: 'Order System' },
    model: { elements: [{ id: 'c_order', kind: 'class', name: 'Order' }], relations: [] },
    diagrams: [{ id: 'd_1', type: 'class', name: 'Domain', nodes: [{ ref: 'c_order', x: 10, y: 20 }], edges: [] }],
});

let dataDir = null;
let server = null;
let baseUrl = '';
let api = null;
let log = '';

async function startServer(dbFile = 'test.db') {
    const port = await freePort();
    baseUrl = `http://127.0.0.1:${port}`;
    log = '';
    server = spawn('dotnet', [dll, '--urls', baseUrl], {
        cwd: backendDir,
        env: { ...process.env, ConnectionStrings__DefaultConnection: `Data Source=${path.join(dataDir, dbFile)}`, ASPNETCORE_ENVIRONMENT: 'Production', DOTNET_NOLOGO: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout.on('data', (chunk) => { log += chunk; });
    server.stderr.on('data', (chunk) => { log += chunk; });
    api = new ApiStorageAdapter({ baseUrl });
    for (let i = 0; i < 100; i += 1) {
        if (server.exitCode !== null) break;
        if (await api.available()) return;
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`backend did not start:\n${log}`);
}

function stopServer() {
    return new Promise((resolve) => {
        if (!server || server.exitCode !== null) { resolve(); return; }
        server.once('exit', () => resolve());
        server.kill();
    });
}

before(async () => {
    if (skip) return;
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'uml4agent-api-'));
    await startServer();
});

after(async () => {
    await stopServer();
    if (dataDir) {
        // SQLite may hold the file for a moment after the process exits
        for (let i = 0; i < 10; i += 1) {
            try { rmSync(dataDir, { recursive: true, force: true }); break; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
        }
    }
});

test('health reports ok and the document count', { skip }, async () => {
    const health = await (await fetch(`${baseUrl}/health`)).json();
    assert.equal(health.status, 'ok');
    assert.equal(health.documents, 0);
    assert.deepEqual(await api.list(), []);
});

test('create → list → load → update keeps the whole JSON document', { skip }, async () => {
    const doc = sampleDoc();
    const created = await api.save({ name: 'Order System', content: doc });
    assert.equal(created.version, 1);
    assert.equal(typeof created.id, 'number');
    const rows = await api.list();
    assert.deepEqual(rows.map((r) => [r.id, r.name, r.version]), [[created.id, 'Order System', 1]]);
    const loaded = await api.load(created.id);
    assert.deepEqual(loaded.content, doc, 'content round-trips unchanged');

    doc.model.elements.push({ id: 'c_item', kind: 'class', name: 'OrderItem' });
    doc.meta.name = 'Order System v2';
    const updated = await api.save({ id: created.id, name: null, content: doc, version: 1 });
    assert.equal(updated.version, 2);
    assert.equal(updated.name, 'Order System v2', 'the name falls back to meta.name');
    assert.equal((await api.load(created.id)).content.model.elements.length, 2);
});

test('a stale version is refused with 409 and nothing is overwritten', { skip }, async () => {
    const [row] = await api.list();
    await assert.rejects(api.save({ id: row.id, name: 'stale', content: sampleDoc(), version: 1 }), (e) => e instanceof StorageConflictError && /version is 2/.test(e.message));
    const still = await api.load(row.id);
    assert.equal(still.version, 2);
    assert.equal(still.content.model.elements.length, 2);
});

test('the envelope is validated: format, model, diagrams, size', { skip }, async () => {
    const bad = (content, pattern) => assert.rejects(api.save({ name: 'x', content }), (e) => e instanceof StorageError && e.status === 400 && pattern.test(e.message));
    await bad({ ...sampleDoc(), format: 'other' }, /format must be "uml4agent"/);
    await bad({ ...sampleDoc(), formatVersion: 0 }, /formatVersion/);
    await bad({ format: 'uml4agent', formatVersion: 1, diagrams: [] }, /model must be an object/);
    await bad({ format: 'uml4agent', formatVersion: 1, model: {} }, /diagrams must be an array/);
    const huge = sampleDoc();
    huge.meta.padding = 'x'.repeat(4 * 1024 * 1024 + 16);
    await bad(huge, /exceeds 4 MB/);
    assert.equal((await api.list()).length, 1, 'nothing was stored');
});

test('unknown ids answer 404; delete removes the document', { skip }, async () => {
    await assert.rejects(api.load(9999), (e) => e instanceof StorageError && e.status === 404);
    await assert.rejects(api.save({ id: 9999, name: 'x', content: sampleDoc(), version: 1 }), (e) => e.status === 404);
    await assert.rejects(api.remove(9999), (e) => e.status === 404);
    const extra = await api.save({ name: 'Temp', content: sampleDoc() });
    await api.remove(extra.id);
    await assert.rejects(api.load(extra.id), (e) => e.status === 404);
});

test('the backend serves the Studio from the same origin and nothing outside src/, lib/, docs/', { skip }, async () => {
    const index = await fetch(`${baseUrl}/src/frontend/index.html`);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /Content-Security-Policy/);
    const rootResponse = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(rootResponse.status, 302);
    assert.equal(rootResponse.headers.get('location'), '/src/frontend/index.html');
    assert.equal((await fetch(`${baseUrl}/src/frontend/uml/model/diagram-rules.json`)).status, 200);
    for (const forbidden of ['/backend/appsettings.json', '/package.json', '/src/../backend/appsettings.json', '/.b4a-root']) {
        assert.equal((await fetch(`${baseUrl}${forbidden}`)).status, 404, forbidden);
    }
});

test('documents survive a restart (SQLite file)', { skip }, async () => {
    const before = await api.list();
    await stopServer();
    await startServer();
    const afterRestart = await api.list();
    assert.deepEqual(afterRestart.map((r) => [r.id, r.name, r.version]), before.map((r) => [r.id, r.name, r.version]));
    assert.equal((await api.load(before[0].id)).content.meta.name, 'Order System v2');
});

test('a document and a database of the former name (UMLMaker) are still taken', { skip }, async () => {
    // the format id of the former name is accepted; it is stored as it was sent (the Studio upgrades it when it opens it)
    const old = await api.save({ name: 'Old', content: { ...sampleDoc(), format: 'umlmaker' } });
    assert.equal((await api.load(old.id)).content.format, 'umlmaker');
    // the database file of the former name is carried over when the backend starts with today's file name:
    // renamed, not copied, with everything that was in it
    await stopServer();
    await startServer('umlmaker.db');
    const kept = await api.save({ name: 'Kept across the rename', content: sampleDoc() });
    await stopServer();
    assert.ok(existsSync(path.join(dataDir, 'umlmaker.db')));
    await startServer('uml4agent.db');
    assert.deepEqual((await api.list()).map((r) => r.name), ['Kept across the rename']);
    assert.equal((await api.load(kept.id)).content.meta.name, 'Order System');
    assert.deepEqual([existsSync(path.join(dataDir, 'umlmaker.db')), existsSync(path.join(dataDir, 'uml4agent.db'))], [false, true]);
    // a database of today's name is never replaced by one of the former name
    await stopServer();
    await startServer('umlmaker.db');
    await api.save({ name: 'Left behind', content: sampleDoc() });
    await stopServer();
    await startServer('uml4agent.db');
    assert.deepEqual((await api.list()).map((r) => r.name), ['Kept across the rename']);
    assert.ok(existsSync(path.join(dataDir, 'umlmaker.db')), 'the other file is left where it is');
});
