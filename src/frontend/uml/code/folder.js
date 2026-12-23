/**
 * folder.js — source files in a folder the user picked (File System Access API), read and written without losing any.
 *
 *   readDirectory(handle, definitions)    → { files, truncated, unread }   every source file under the folder
 *   existingPaths(handle, paths)          → the ones of these paths that are taken on the disk, ignoring case
 *   planFolder(doc, folder, options)      → the plan of planSync (sync.js), with no new file where something stands already
 *   writeDirectory(handle, files)         → { written, conflicts, failed, pending }   what a write-back plan changes
 *   readSourceFiles(files, definitions)   → files, with files.skipped      File objects of an upload (import only)
 *   decodeSource(bytes)                   → { text, bom } or { reason, text } for what is not UTF-8
 *
 * A file that is read here may be written back later. So it is decoded strictly: text with replacement characters in
 * it would, once written, have destroyed what they stand for. The byte order mark is kept apart from the text (`bom`)
 * and put back. What is there but could not be read is listed in `unread` — planSync (sync.js) needs to know of it, or
 * it would write a second declaration of a type that exists.
 *
 * What counts as a source file, which folders are never entered and how much is read at most come from
 * code-languages.json (extensions, skipDirectories, maxFileBytes, maxFiles).
 */
import { languageOfPath } from './types.js';
import { pathKey } from './placement.js';
import { planSync } from './sync.js';

/** A file that is too large to be read as source is still looked through for the names it declares, up to this size. */
const LOOKUP_BYTES = 16 * 1024 * 1024;

const cleaned = (text) => text.replace(/\u0000/g, '');

/**
 * @param {Uint8Array} bytes
 * @returns {{ text: string, bom: boolean } | { reason: 'encoding', text: string }} text of the second form: what a
 *          lenient decoder makes of it — good for looking up names, never for writing back
 */
export function decodeSource(bytes) {
    const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;
    if (!wide) {
        try {
            const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
            const bom = text.charCodeAt(0) === 0xfeff;
            if (!text.includes('\u0000')) return { text: bom ? text.slice(1) : text, bom };
        } catch { /* not UTF-8 */ }
    }
    return { reason: 'encoding', text: cleaned(new TextDecoder(wide || 'utf-8').decode(bytes)) };
}

const bytesOf = async (file) => new Uint8Array(await file.arrayBuffer());

async function entriesOf(dir) {
    const entries = [];
    for await (const [name, entry] of dir.entries()) entries.push([name, entry]);
    return entries.sort((a, b) => a[0].localeCompare(b[0]));
}

/**
 * @returns {Promise<{ files: { path, text, language, bom }[], truncated: boolean, unread: { path, reason, text? }[] }>}
 *          paths are relative to the folder, `/` separated. reason: 'size' (larger than maxFileBytes), 'encoding' (not
 *          UTF-8), 'read' (the browser could not open it; a path that ends in `/` is a folder it could not list)
 */
export async function readDirectory(handle, definitions) {
    const skip = new Set(definitions.skipDirectories || []);
    const limit = definitions.maxFiles || 2000;
    const files = [];
    const unread = [];
    let truncated = false;
    const read = async (entry, path, language) => {
        let file;
        try {
            file = await entry.getFile();
            if (file.size > definitions.maxFileBytes) {
                const text = file.size <= LOOKUP_BYTES ? decodeSource(await bytesOf(file)).text : undefined;
                unread.push(text === undefined ? { path, reason: 'size' } : { path, reason: 'size', text });
                return;
            }
            const source = decodeSource(await bytesOf(file));
            if (source.reason) unread.push({ path, ...source }); else files.push({ path, text: source.text, language, bom: source.bom });
        } catch {
            unread.push({ path, reason: 'read' });
        }
    };
    const walk = async (dir, prefix) => {
        let entries;
        try { entries = await entriesOf(dir); } catch (error) {
            if (!prefix) throw error;                                      // the folder itself: nothing can be said about it
            unread.push({ path: prefix, reason: 'read' });
            return;
        }
        for (const [name, entry] of entries) {
            if (truncated) return;
            if (entry.kind === 'directory') {
                if (!skip.has(name) && !name.startsWith('.')) await walk(entry, `${prefix}${name}/`);
                continue;
            }
            const language = languageOfPath(definitions, name);
            if (!language) continue;
            if (files.length + unread.length >= limit) { truncated = true; return; }
            await read(entry, `${prefix}${name}`, language);
        }
    };
    await walk(handle, '');
    return { files, truncated, unread };
}

/** Looks up names in folders the way a file system without upper and lower case does; every folder is listed once. */
function createLookup(handle) {
    const listed = new Map();
    const list = async (dir) => {
        if (!listed.has(dir)) {
            const byKey = new Map();
            for (const [name, entry] of await entriesOf(dir)) { const key = pathKey(name); byKey.set(key, [...(byKey.get(key) || []), entry]); }
            listed.set(dir, byKey);
        }
        return listed.get(dir);
    };
    /** Whether something stands at the path, or a file stands where one of its folders would have to be. */
    return async (parts) => {
        let dirs = [handle];
        for (const [i, part] of parts.entries()) {
            const found = [];
            for (const dir of dirs) found.push(...((await list(dir)).get(pathKey(part)) || []));
            if (!found.length) return false;
            if (i === parts.length - 1) return true;
            dirs = found.filter((entry) => entry.kind === 'directory');
            if (!dirs.length) return true;
        }
        return true;
    };
}

/** The folders and the name of a path, or null for one that is not a place below the folder. */
function partsOf(path) {
    const parts = String(path ?? '').split('/');
    return parts.every((part) => part && part !== '.' && part !== '..' && !/[\\\u0000]/.test(part)) ? parts : null;
}

/**
 * The ones of the paths that exist, also in folders readDirectory does not enter. Only the folders on the way are
 * listed. A path that cannot be looked up counts as existing: nothing should be written there.
 * @param {string[]} paths  relative to the folder
 * @returns {Promise<string[]>}
 */
export async function existingPaths(handle, paths) {
    const exists = createLookup(handle);
    const out = [];
    for (const path of paths) {
        const parts = partsOf(path);
        let taken = true;
        try { taken = !parts || await exists(parts); } catch { /* counts as existing */ }
        if (taken) out.push(path);
    }
    return out;
}

/**
 * Plan a write-back for a folder that was read. The plan creates files, and whether their paths are free only the disk
 * can say (readDirectory leaves folders out and may have stopped at its limit): what is taken is planned again as
 * `existing`, until every new file has a place of its own or a note.
 * @param {{ handle: object, files: object[], truncated?: boolean, unread?: object[] }} folder  what readDirectory returned, with the folder
 * @param {{ lang: object, scope?: string, diagramId?: string, removeMissing?: boolean }} options  see planSync
 */
export async function planFolder(doc, { handle, files, truncated = false, unread = [] }, options) {
    const mine = files.filter((file) => file.language === options.lang.id);
    const existing = [];
    for (;;) {
        const plan = planSync(doc, mine, { ...options, unread, truncated, existing, folder: handle.name });
        const taken = await existingPaths(handle, plan.files.filter((file) => file.status === 'new').map((file) => file.path));
        const news = taken.filter((path) => !existing.includes(path));
        if (!news.length) return plan;                                     // (one that is taken all the same is a conflict when it is written)
        existing.push(...news);
    }
}

const failureOf = (path, error) => ({ path, message: String(error?.message || error?.name || error), error: String(error?.name || 'Error') });

async function folderOf(handle, parts) {
    let dir = handle;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    return dir;
}

/** Write one file; what was created for it is taken away again when that fails, so no empty file stays behind. */
async function writeFile(handle, parts, text, isNew) {
    const made = [];
    let dir = handle;
    const name = parts[parts.length - 1];
    let writable = null;
    try {
        for (const part of parts.slice(0, -1)) {
            let next = null;
            if (isNew) { try { next = await dir.getDirectoryHandle(part); } catch (error) { if (error?.name !== 'NotFoundError') throw error; } }
            if (!next) { const parent = dir; next = await dir.getDirectoryHandle(part, { create: isNew }); if (isNew) made.push([parent, part]); }
            dir = next;
        }
        const target = await dir.getFileHandle(name, { create: isNew });
        if (isNew) made.push([dir, name]);
        writable = await target.createWritable();
        await writable.write(text);
        await writable.close();                                            // only now the file on the disk is replaced
    } catch (error) {
        try { await writable?.abort?.(); } catch { /* it was closed or broken already */ }
        for (const [parent, part] of made.reverse()) { try { await parent.removeEntry(part); } catch { break; } }
        throw error;
    }
}

/**
 * Write the files of a plan (planSync). All of them are looked at first: a changed file has to be exactly the text the
 * plan was made from, a new one must not be there yet. If one of them is different, nothing at all is written.
 * @param {{ path: string, text: string, before?: string, status: 'new'|'changed', bom?: boolean }[]} files
 * @returns {Promise<{ written: string[], conflicts: string[], failed: { path: string, message: string, error: string }[], pending: string[] }>}
 *          every path is in exactly one of the lists; pending: not written because of the others; error: the name of what
 *          the browser reported ('NotAllowedError' …). Never rejects.
 */
export async function writeDirectory(handle, files) {
    const out = { written: [], conflicts: [], failed: [], pending: [] };
    const list = [...(files || [])];
    const exists = createLookup(handle);
    const ready = [];
    const seen = new Set();
    for (const file of list) {
        const path = String(file?.path ?? '');
        const parts = partsOf(path);
        if (!parts) { out.failed.push(failureOf(path, new RangeError('not a path inside the folder'))); continue; }
        try {
            let agrees;
            if (seen.has(pathKey(path))) agrees = false;
            else if (file.status === 'new') agrees = !(await exists(parts));
            else {
                const dir = await folderOf(handle, parts);
                const now = decodeSource(await bytesOf(await (await dir.getFileHandle(parts[parts.length - 1])).getFile()));
                agrees = !now.reason && typeof file.before === 'string' && now.text === file.before && now.bom === (file.bom === true);
            }
            seen.add(pathKey(path));
            if (agrees) ready.push([file, parts, path]); else out.conflicts.push(path);
        } catch (error) {
            if (error?.name === 'NotFoundError' || error?.name === 'TypeMismatchError') out.conflicts.push(path);        // deleted, or a folder by now
            else out.failed.push(failureOf(path, error));
        }
    }
    if (out.conflicts.length || out.failed.length) {
        out.pending.push(...ready.map(([, , path]) => path));
        return out;
    }
    for (const [file, parts, path] of ready) {
        try {
            await writeFile(handle, parts, `${file.bom === true ? '\ufeff' : ''}${file.text}`, file.status === 'new');
            out.written.push(path);
        } catch (error) {
            out.failed.push(failureOf(path, error));
        }
    }
    return out;
}

/**
 * Files of an upload, for importing them into the model. Nothing is written back to these, so an odd character does no
 * harm and they are read leniently.
 * @returns {Promise<{ path, text, language }[]>} the files; `skipped` on that list names what was left out:
 *          { path, reason: 'language'|'size'|'read' }[]
 */
export async function readSourceFiles(fileList, definitions) {
    const files = [];
    const skipped = [];
    for (const file of fileList || []) {
        const path = String(file.webkitRelativePath || file.name).replace(/\\/g, '/');
        const language = languageOfPath(definitions, path);
        if (!language) { skipped.push({ path, reason: 'language' }); continue; }
        if (file.size > definitions.maxFileBytes) { skipped.push({ path, reason: 'size' }); continue; }
        try { files.push({ path, text: await file.text(), language }); } catch { skipped.push({ path, reason: 'read' }); }
    }
    return Object.assign(files, { skipped });
}
