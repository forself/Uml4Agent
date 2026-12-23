/**
 * code-io.js — getting source files into and out of the browser (the conversion itself is uml/code/*, pure).
 *
 *   readSourceFiles(files, definitions)   File objects from an upload → [{ path, text, language }], .skipped names the rest
 *   readDirectory(handle, definitions)    every source file under a folder the user picked → { files, truncated, unread }
 *   planFolder(doc, folder, options)      what writing the model back into such a folder would change (uml/code/sync.js)
 *   writeDirectory(handle, files)         write a plan back → { written, conflicts, failed, pending }
 *   canPickDirectory() · pickDirectory(mode) · mayWrite(handle)   the folder picker, and whether the page may write there
 *   sourceAccept(definitions)             the `accept` list of the upload button
 *   sourceZip(files)                      the same files as a ZIP (Bricks4Agent SimpleZip) for browsers without the API
 *
 * What happens to the files in a folder is in uml/code/folder.js, which needs no browser and is tested without one;
 * here is what does: the folder picker, the upload filter and the ZIP.
 */
import SimpleZip from '../../../lib/ui_components/utils/SimpleZip.js';

export { readSourceFiles, readDirectory, planFolder, writeDirectory } from '../uml/code/folder.js';

/** The `accept` list for a file input: every extension of every language. */
export function sourceAccept(definitions) {
    return Object.values(definitions.languages).flatMap((lang) => lang.extensions).join(',');
}

/** Whether the browser lets the page read and write a folder the user picks (Chromium, secure context). */
export function canPickDirectory() {
    return typeof window.showDirectoryPicker === 'function';
}

export function pickDirectory(mode = 'read') {
    return window.showDirectoryPicker({ id: 'uml4agent-code', mode });
}

/**
 * Whether the page may write into a folder now. The browser asks the user when that is not settled, so this is called
 * from a click. A permission can be taken back at any time: ask again before writing.
 */
export async function mayWrite(handle) {
    if (typeof handle.queryPermission !== 'function') return true;         // no such thing here: writing will tell
    const wanted = { mode: 'readwrite' };
    try {
        return (await handle.queryPermission(wanted)) === 'granted' || (await handle.requestPermission(wanted)) === 'granted';
    } catch {
        return false;                                                      // asked without a click
    }
}

export async function sourceZip(files) {
    const zip = new SimpleZip();
    for (const file of files) zip.addFile(file.path, file.bom === true ? `\ufeff${file.text}` : file.text);
    return zip.generateAsync();
}
