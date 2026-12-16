/**
 * storage-keys.js — the keys the Studio keeps in the browser's storage all start with one prefix.
 *
 * Under the product's former name (UMLMaker) the prefix was another one. What is found under it is carried over
 * when the Studio starts — moved, not copied — so the settings, the shape library and the documents saved in the
 * browser are still there after the rename. A key that exists under the new prefix already is left alone, and so is
 * its former twin: nothing is ever overwritten or thrown away here.
 */
export const STORAGE_PREFIX = 'uml4agent.';
export const LEGACY_STORAGE_PREFIXES = Object.freeze(['umlmaker.']);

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
            storage.setItem(next, storage.getItem(key));
            storage.removeItem(key);
            moved += 1;
        }
    } catch {
        // storage full or blocked: what could not be moved stays where it was
    }
    return moved;
}
