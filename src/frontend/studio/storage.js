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
 * A document in this browser that is no JSON makes load() throw StorageContentError, which carries the text.
 *
 * This browser also has a slot for the document being worked on (writeAutosave / readAutosave / readAutosaveText /
 * clearAutosave), a mark that says such a document is being opened right now (markRestore / restoreWasCut) and a way to
 * keep a text that could not be opened among the documents (keepText); safe-start.js decides what is done with them.
 *
 * Several tabs share the browser's storage, and with it that slot. A tab therefore looks before it writes: when the
 * slot no longer holds what this tab read or wrote there last, another tab is using it, and this one writes to a slot
 * of its own from then on (`slot`, "uml4agent.autosave.<tab>"). The session storage remembers which one, so a reload
 * finds it again; what a closed tab left in one is found by otherSlots and becomes a document at the next start.
 * No DOM here: both adapters take their dependencies (storage / fetch) by injection, so they run under node --test.
 */
import { formerKey } from './storage-keys.js';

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

/** What is stored under a document is not JSON. `text` is what is there, `record` the entry of the list. */
export class StorageContentError extends StorageError {
    constructor(message, { text, record }) {
        super(message);
        this.name = 'StorageContentError';
        this.text = text;
        this.record = record;
    }
}

const INDEX_KEY = 'uml4agent.index';
const DOC_PREFIX = 'uml4agent.doc.';
const AUTOSAVE_KEY = 'uml4agent.autosave';
const RESTORE_KEY = 'uml4agent.restoring';
const SLOT_KEY = 'uml4agent.slot';                 // in the session storage: the slot of this tab, when it has its own

/** What tells one autosave from another: it begins with the time, the tab and how often that tab has written ('' = an empty slot). */
const beginning = (text) => String(text ?? '').slice(0, 80);

function summary(record) {
    return { id: record.id, name: record.name, version: record.version, updatedAt: record.updatedAt };
}

export class LocalStorageAdapter {
    /**
     * @param {Storage} storage  window.localStorage (or any getItem/setItem/removeItem object)
     * @param {object} [options] { session: window.sessionStorage, or nothing: then a reload does not find its own slot }
     */
    constructor(storage, { session = null } = {}) {
        this.kind = 'local';
        this.storage = storage;
        this.session = session;
        this.tab = Math.random().toString(36).slice(2, 12);
        this.writes = 0;
        this.slot = this._slotOfSession() || AUTOSAVE_KEY;
        this.seen = null;                          // how the slot began when this tab last read or wrote it; null = it never did
    }

    _slotOfSession() {
        try {
            const slot = this.session?.getItem(SLOT_KEY);
            return slot && slot.startsWith(`${AUTOSAVE_KEY}.`) && this.storage.getItem(slot) !== null ? slot : null;
        } catch {
            return null;
        }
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
        let content;
        try { content = JSON.parse(text); } catch (error) { throw new StorageContentError(error.message, { text, record: summary(entry) }); }
        return { ...summary(entry), content, text };
    }

    /** An entry for a new document, added to `index`. An id is not used again while a document is still stored under it. */
    _newEntry(index, name) {
        const taken = new Set(index.map((r) => r.id));
        let n = index.length + 1;
        while (taken.has(`local-${n}`) || this.storage.getItem(`${DOC_PREFIX}local-${n}`) !== null) n += 1;
        const entry = { id: `local-${n}`, name: name || 'Untitled', version: 1, updatedAt: new Date().toISOString() };
        index.push(entry);
        return entry;
    }

    /** Write a new document and the list with it; when the list does not fit, the document does not stay behind either. */
    _writeNew(entry, text, index) {
        this.storage.setItem(DOC_PREFIX + entry.id, text);
        try {
            this._writeIndex(index);
        } catch (error) {
            this.storage.removeItem(DOC_PREFIX + entry.id);
            throw error;
        }
    }

    async save({ id = null, name, content, version = null }) {
        const index = this._readIndex();
        let entry = id === null ? null : index.find((r) => r.id === String(id));
        if (id !== null && !entry) throw new StorageError(`Document "${id}" not found.`, 404);
        if (entry) {
            if (version !== null && version !== entry.version) {
                throw new StorageConflictError(`Document version is ${entry.version}, expected ${version}.`);
            }
            entry.version += 1;
            entry.name = name || entry.name;
            entry.updatedAt = new Date().toISOString();
        }
        try {
            if (entry) {
                this.storage.setItem(DOC_PREFIX + entry.id, JSON.stringify(content));
                this._writeIndex(index);
            } else {
                entry = this._newEntry(index, name);
                this._writeNew(entry, JSON.stringify(content), index);
            }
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

    /**
     * Keep a text that could not be opened as a document of its own, exactly as it is (it may not even be JSON).
     * A text that is kept already is not kept twice: a start that is cut short several times leaves one copy.
     * @returns {object|null} the entry of the list, or null when there is no room
     */
    keepText({ name, text }) {
        try {
            const index = this._readIndex();
            const kept = index.find((r) => r.rescued === true && this.storage.getItem(DOC_PREFIX + r.id) === text);
            if (kept) return summary(kept);
            const entry = this._newEntry(index, name);
            entry.rescued = true;
            this._writeNew(entry, text, index);
            return summary(entry);
        } catch {
            return null;
        }
    }

    /* crash recovery slot: the working document, written after every change */

    writeAutosave(payload) {
        try {
            const now = this.storage.getItem(this.slot);
            if (now !== null && this.seen !== null && beginning(now) !== this.seen) {      // another tab has written there since
                this.slot = `${AUTOSAVE_KEY}.${this.tab}`;
                try { this.session?.setItem(SLOT_KEY, this.slot); } catch { /* a reload finds the other tab's then; this one's is kept as a document */ }
            }
            this.writes += 1;
            const text = JSON.stringify({ savedAt: new Date().toISOString(), tab: `${this.tab}.${this.writes}`, ...payload });
            this.storage.setItem(this.slot, text);
            this.seen = beginning(text);
            return true;
        } catch {
            return false;
        }
    }

    readAutosave() {
        try {
            const value = JSON.parse(this.readAutosaveText() || 'null');
            return value && typeof value === 'object' && value.content ? value : null;
        } catch {
            return null;
        }
    }

    /** The slot as it is, whether or not it can be read; null when it is empty or there is no storage. */
    readAutosaveText() {
        try {
            const text = this.storage.getItem(formerKey(this.storage, this.slot) ?? this.slot);
            if (this.seen === null) this.seen = beginning(text);
            return text || null;
        } catch {
            return null;
        }
    }

    clearAutosave() {
        try { this.storage.removeItem(formerKey(this.storage, this.slot) ?? this.slot); } catch { /* blocked: nothing was written there either */ }
    }

    /** The slots of other tabs, those that are open and those that are gone: [{ slot, text }]. */
    otherSlots() {
        try {
            const keys = Array.from({ length: this.storage.length || 0 }, (_, i) => this.storage.key(i));
            return keys.filter((key) => typeof key === 'string' && key.startsWith(`${AUTOSAVE_KEY}.`) && key !== this.slot).map((slot) => ({ slot, text: this.storage.getItem(slot) }));
        } catch {
            return [];
        }
    }

    removeSlot(slot) {
        try { this.storage.removeItem(slot); } catch { /* blocked: it is there again at the next start */ }
    }

    /**
     * Note that the autosaved document is being opened, or that this is over. The mark is always one character long,
     * so changing it takes no room once it is there. @returns {boolean} whether it could be written
     */
    markRestore(on) {
        try {
            const value = on ? '1' : '0';
            if (this.storage.getItem(RESTORE_KEY) !== value) this.storage.setItem(RESTORE_KEY, value);
            return true;
        } catch {
            return false;
        }
    }

    /** Whether the last start never came to the end of opening the autosaved document. */
    restoreWasCut() {
        try { return this.storage.getItem(RESTORE_KEY) === '1'; } catch { return false; }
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
