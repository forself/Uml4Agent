/**
 * placement.js — which file a type that the code does not have yet goes to.
 *
 *   createPlacer(known, lang, { dirs, root })  → (spec) → path      known: [{ package, dir }] of the types that are there
 *   pathKey(path)                              one key for all spellings a file system may take for the same file
 *
 * A new type goes next to the others of its package. A package without types follows the way the known packages and
 * their folders correspond (`shop` in `src/shop` → `billing` in `src/billing`; in a project whose folders leave the
 * common first part of the namespace out, that part is left out here as well).
 */
import { filePath } from './emit.js';

export const pathKey = (path) => String(path).replace(/\\/g, '/').normalize('NFC').toLowerCase();

const split = (text, separator) => String(text || '').split(separator).filter(Boolean);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The folders and the leading part of the package that they do not show: src/model for shop.model → src + [shop]. */
function correspondence({ package: pkg, dir }) {
    const parts = split(pkg, '.');
    const folders = split(dir, '/');
    let k = 0;
    while (k < parts.length && k < folders.length && same(parts[parts.length - 1 - k], folders[folders.length - 1 - k])) k += 1;
    return { parts, root: folders.slice(0, folders.length - k), hidden: parts.slice(0, parts.length - k), depth: k };
}

/** root + tail without repeating folders both have: src/shop + shop/order → src/shop/order. */
function join(root, tail) {
    for (let j = Math.min(root.length, tail.length); j > 0; j -= 1) {
        if (tail.slice(0, j).every((part, i) => same(part, root[root.length - j + i]))) return [...root, ...tail.slice(j)];
    }
    return [...root, ...tail];
}

/**
 * @param {{ package: string, dir: string }[]} known
 * @param {object} lang
 * @param {{ dirs?: string[], root?: string }} options  for the languages whose files do not say what package they are
 *        in: every folder with source files, and the name of the picked folder itself (it may be the package)
 */
export function createPlacer(known, lang, { dirs = [], root = '' } = {}) {
    const top = root ? [root] : [];
    const dirOfPackage = new Map();
    for (const { package: pkg, dir } of known) if (!dirOfPackage.has(pkg)) dirOfPackage.set(pkg, dir);
    const rules = known.map(correspondence);
    const folders = dirs.map((dir) => split(dir, '/')).sort((a, b) => a.length - b.length);
    const calledLike = (parts) => folders.find((list) => {
        const all = [...top, ...list];
        return parts.length <= all.length && parts.every((part, i) => same(part, all[all.length - parts.length + i]));
    });
    return (spec) => {
        const natural = filePath(spec, lang);
        const name = natural.slice(natural.lastIndexOf('/') + 1);
        const at = (list) => [...list, name].join('/');
        if (dirOfPackage.has(spec.package)) return at(split(dirOfPackage.get(spec.package), '/'));
        const parts = split(spec.package, '.');
        let best = null;
        for (const rule of rules) {
            let common = 0;
            while (common < parts.length && common < rule.parts.length && parts[common] === rule.parts[common]) common += 1;
            const score = common * 100 + rule.depth;
            if (!best || score > best.score) best = { score, common, rule };
        }
        // a folder that is called like the package, or like the beginning of it, unless known types say more
        for (let k = parts.length; k > (best?.common || 0); k -= 1) {
            const folder = calledLike(parts.slice(0, k));
            if (folder) return at([...folder, ...parts.slice(k)]);
        }
        const { root: base, hidden } = best?.rule || { root: [], hidden: [] };
        const tail = hidden.length && hidden.every((part, i) => part === parts[i]) ? parts.slice(hidden.length) : parts;
        return at(join([...top, ...base], tail).slice(top.length));
    };
}
