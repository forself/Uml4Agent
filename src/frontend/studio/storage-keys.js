/**
 * storage-keys.js — the keys the Studio keeps in the browser's storage all start with one prefix.
 *
 * Under the product's former name (UMLMaker) the prefix was another one. What is found under it is carried over
 * when the Studio starts — moved, not copied — so the settings, the shape library and the documents saved in the
 * browser are still there after the rename. A key that exists under the new prefix already is left alone, and so is
 * its former twin: nothing is ever overwritten or thrown away here. What could not be moved is still there under its
 * former name; formerKey says where, for the one key that must be read in any case (the autosave slot, storage.js).
 */
export const STORAGE_PREFIX = 'uml4agent.';
export const LEGACY_STORAGE_PREFIXES = Object.freeze(['umlmaker.']);

/** The former name under which the storage holds a key it does not hold under today's name; null when there is none. */
export function formerKey(storage, key) {
    if (storage.getItem(key) !== null) return null;
    return LEGACY_STORAGE_PREFIXES.map((prefix) => prefix + key.slice(STORAGE_PREFIX.length)).find((twin) => storage.getItem(twin) !== null) ?? null;
}

/**
 * Give a value another key. It is written before the old one is removed; only when there is no room for both (it may
 * fill more than half of the storage) the old one goes first, and comes back when the new one does not fit even then.
 */
function move(storage, from, to) {
    const value = storage.getItem(from);
    if (value === null) return false;
    try {
        storage.setItem(to, value);
        storage.removeItem(from);
        return true;
    } catch {
        storage.removeItem(from);
        try {
            storage.setItem(to, value);
            return true;
        } catch {
            storage.setItem(from, value);
            return false;
        }
    }
}

/**
 * @param {Storage|null} storage  localStorage, or anything with length / key / getItem / setItem / removeItem
 * @returns {number} how many keys were moved
 */
export function carryOverStorage(storage) {
    if (!storage || typeof storage.key !== 'function') return 0;
    let moved = 0;
    try {
        const keys = [];
        for (let i = 0; i < storage.length; i += 1) keys.push(storage.key(i));
        for (const key of keys) {
            const prefix = LEGACY_STORAGE_PREFIXES.find((candidate) => typeof key === 'string' && key.startsWith(candidate));
            if (!prefix) continue;
            const next = STORAGE_PREFIX + key.slice(prefix.length);
            if (storage.getItem(next) !== null) continue;
            if (move(storage, key, next)) moved += 1;
        }
    } catch {
        // storage blocked: what could not be moved stays where it was
    }
    return moved;
}
