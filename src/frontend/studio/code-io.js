/**
 * code-io.js — getting source files into and out of the browser (the conversion itself is uml/code/*, pure).
 *
 *   readSourceFiles(files, definitions)   File objects from an upload → [{ path, text, language }]
 *   readDirectory(handle, definitions)    every source file under a folder the user picked (File System Access API)
 *   writeDirectory(handle, files)         write [{ path, text }] back into that folder, creating sub-folders
 *   sourceZip(files)                      the same files as a ZIP (Bricks4Agent SimpleZip) for browsers without the API
 *
 * What counts as a source file, which folders are never entered and how much is read at most all come from
 * code-languages.json (extensions, skipDirectories, maxFileBytes, maxFiles).
 */
import SimpleZip from '../../../lib/ui_components/utils/SimpleZip.js';
import { languageOfPath } from '../uml/code/types.js';

/** The `accept` list for a file input: every extension of every language. */
export function sourceAccept(definitions) {
    return Object.values(definitions.languages).flatMap((lang) => lang.extensions).join(',');
}

export async function readSourceFiles(fileList, definitions) {
    const out = [];
    for (const file of fileList || []) {
        const path = String(file.webkitRelativePath || file.name).replace(/\\/g, '/');
        const language = languageOfPath(definitions, path);
        if (!language || file.size > definitions.maxFileBytes) continue;
        out.push({ path, text: await file.text(), language });
    }
    return out;
}

/** Whether the browser lets the page read and write a folder the user picks (Chromium, secure context). */
export function canPickDirectory() {
    return typeof window.showDirectoryPicker === 'function';
}

export function pickDirectory(mode = 'read') {
    return window.showDirectoryPicker({ id: 'uml4agent-code', mode });
}

/**
 * @returns {Promise<{ files: { path, text, language }[], truncated: boolean }>} paths are relative to the folder, `/` separated
 */
export async function readDirectory(handle, definitions) {
    const skip = new Set(definitions.skipDirectories || []);
    const limit = definitions.maxFiles || 2000;
    const files = [];
    let truncated = false;
    const walk = async (dir, prefix) => {
        const entries = [];
        for await (const [name, entry] of dir.entries()) entries.push([name, entry]);
        entries.sort((a, b) => a[0].localeCompare(b[0]));
        for (const [name, entry] of entries) {
            if (truncated) return;
            if (entry.kind === 'directory') {
                if (!skip.has(name) && !name.startsWith('.')) await walk(entry, `${prefix}${name}/`);
                continue;
            }
            const language = languageOfPath(definitions, name);
            if (!language) continue;
            const file = await entry.getFile();
            if (file.size > definitions.maxFileBytes) continue;
            if (files.length >= limit) { truncated = true; return; }
            files.push({ path: `${prefix}${name}`, text: await file.text(), language });
        }
    };
    await walk(handle, '');
    return { files, truncated };
}

/** Write files under the folder; returns the paths written. */
export async function writeDirectory(handle, files) {
    const written = [];
    for (const file of files) {
        const parts = String(file.path).split('/').filter((part) => part && part !== '.' && part !== '..');
        if (!parts.length) continue;
        let dir = handle;
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
        const target = await dir.getFileHandle(parts[parts.length - 1], { create: true });
        const writable = await target.createWritable();
        await writable.write(file.text);
        await writable.close();
        written.push(parts.join('/'));
    }
    return written;
}

export async function sourceZip(files) {
    const zip = new SimpleZip();
    for (const file of files) zip.addFile(file.path, file.text);
    return zip.generateAsync();
}
