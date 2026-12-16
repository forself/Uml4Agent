/**
 * storage.js — where documents are kept (PLAN.md §8.4). Two adapters with one shape:
 *
 *   list()                          → [{ id, name, version, updatedAt }]
 *   load(id)                        → { id, name, version, updatedAt, content }
 *   save({ id?, name, content, version? }) → the stored record (id assigned on first save)
 *   remove(id)
 *
 * LocalStorageAdapter keeps documents in this browser; ApiStorageAdapter talks to the Uml4Agent backend
 * (.NET + SQLite, same origin). A stale `version` makes save() throw StorageConflictError (HTTP 409 on the API).
 * No DOM here: both adapters take their dependencies (storage / fetch) by injection, so they run under node --test.
 */

export class StorageConflictError extends Error {
    constructor(message = 'The document was changed elsewhere.') {
        super(message);
        this.name = 'StorageConflictError';
    }
}

export class StorageError extends Error {
    constructor(message, status = 0) {
        super(message);
        this.name = 'StorageError';
        this.status = status;
    }
}

const INDEX_KEY = 'uml4agent.index';
const DOC_PREFIX = 'uml4agent.doc.';
const AUTOSAVE_KEY = 'uml4agent.autosave';

function summary(record) {
    return { id: record.id, name: record.name, version: record.version, updatedAt: record.updatedAt };
}

export class LocalStorageAdapter {
    /** @param {Storage} storage  window.localStorage (or any getItem/setItem/removeItem object) */
    constructor(storage) {
        this.kind = 'local';
        this.storage = storage;
    }

    _readIndex() {
        try {
            const list = JSON.parse(this.storage.getItem(INDEX_KEY) || '[]');
            return Array.isArray(list) ? list.filter((r) => r && typeof r.id === 'string') : [];
        } catch {
            return [];
        }
    }

    _writeIndex(list) {
        this.storage.setItem(INDEX_KEY, JSON.stringify(list));
    }

    async available() { return !!this.storage; }

    async list() {
        return this._readIndex().map(summary).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    }

    async load(id) {
        const entry = this._readIndex().find((r) => r.id === String(id));
        const text = entry ? this.storage.getItem(DOC_PREFIX + entry.id) : null;
        if (!entry || text === null) throw new StorageError(`Document "${id}" not found.`, 404);
        return { ...summary(entry), content: JSON.parse(text) };
    }

    async save({ id = null, name, content, version = null }) {
        const index = this._readIndex();
        const now = new Date().toISOString();
        let entry = id === null ? null : index.find((r) => r.id === String(id));
        if (id !== null && !entry) throw new StorageError(`Document "${id}" not found.`, 404);
        if (entry) {
            if (version !== null && version !== entry.version) {
                throw new StorageConflictError(`Document version is ${entry.version}, expected ${version}.`);
            }
            entry.version += 1;
            entry.name = name || entry.name;
            entry.updatedAt = now;
        } else {
            const taken = new Set(index.map((r) => r.id));
            let n = index.length + 1;
            while (taken.has(`local-${n}`)) n += 1;
            entry = { id: `local-${n}`, name: name || 'Untitled', version: 1, updatedAt: now };
            index.push(entry);
        }
        try {
            this.storage.setItem(DOC_PREFIX + entry.id, JSON.stringify(content));
            this._writeIndex(index);
        } catch (error) {
            throw new StorageError(`Browser storage refused the document (${error.name || 'error'}).`);
        }
        return summary(entry);
    }

    async remove(id) {
        const index = this._readIndex();
        const next = index.filter((r) => r.id !== String(id));
        if (next.length === index.length) throw new StorageError(`Document "${id}" not found.`, 404);
        this.storage.removeItem(DOC_PREFIX + String(id));
        this._writeIndex(next);
    }

    /* crash recovery slot: the working document, written after every change */

    writeAutosave(payload) {
        try {
            this.storage.setItem(AUTOSAVE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), ...payload }));
            return true;
        } catch {
            return false;
        }
    }

    readAutosave() {
        try {
            const value = JSON.parse(this.storage.getItem(AUTOSAVE_KEY) || 'null');
            return value && typeof value === 'object' && value.content ? value : null;
        } catch {
            return null;
        }
    }

    clearAutosave() {
        this.storage.removeItem(AUTOSAVE_KEY);
    }
}

export class ApiStorageAdapter {
    /**
     * @param {object} options
     * @param {string} [options.baseUrl]  origin of the backend ('' = same origin)
     * @param {Function} [options.fetch]  fetch implementation
     */
    constructor({ baseUrl = '', fetch: fetchImpl = null } = {}) {
        this.kind = 'api';
        this.baseUrl = baseUrl.replace(/\/$/, '');
        this.fetch = fetchImpl || ((...args) => globalThis.fetch(...args));
    }

    async _request(path, { method = 'GET', body = null } = {}) {
        let response;
        try {
            response = await this.fetch(`${this.baseUrl}${path}`, {
                method,
                headers: body === null ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
                body: body === null ? undefined : JSON.stringify(body),
            });
        } catch (error) {
            throw new StorageError(`Backend unreachable (${error.message || error}).`);
        }
        if (response.status === 204) return null;
        let data = null;
        try { data = await response.json(); } catch { data = null; }
        if (response.status === 409) throw new StorageConflictError(data?.error);
        if (!response.ok) throw new StorageError(data?.error || `HTTP ${response.status}`, response.status);
        return data;
    }

    /** True when the backend answers /health; never throws. */
    async available() {
        try {
            const response = await this.fetch(`${this.baseUrl}/health`, { headers: { Accept: 'application/json' } });
            if (!response.ok) return false;
            const data = await response.json();
            return data?.status === 'ok';
        } catch {
            return false;
        }
    }

    async list() {
        const rows = await this._request('/api/documents');
        return (rows || []).map((r) => ({ id: r.id, name: r.name, version: r.version, updatedAt: r.updatedAt }));
    }

    async load(id) {
        const r = await this._request(`/api/documents/${encodeURIComponent(id)}`);
        return { id: r.id, name: r.name, version: r.version, updatedAt: r.updatedAt, content: r.content };
    }

    async save({ id = null, name, content, version = null }) {
        const body = { name, content, version };
        const r = id === null
            ? await this._request('/api/documents', { method: 'POST', body })
            : await this._request(`/api/documents/${encodeURIComponent(id)}`, { method: 'PUT', body });
        return { id: r.id, name: r.name, version: r.version, updatedAt: r.updatedAt };
    }

    async remove(id) {
        await this._request(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
    }
}
