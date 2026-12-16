/**
 * exporters.js — the five export formats of the Studio (PLAN.md §8.7). The document JSON is always the source;
 * images are rendered from it by the canvas component (off-screen, without selection or grid).
 *
 *   JSON       the *.uml.json document itself
 *   PNG        the current diagram (scale and extent from the export settings; 2× and the whole diagram by default)
 *   clipboard  the same PNG through the async Clipboard API
 *   PDF        Bricks4Agent PrintLayout + the browser's print dialog ("Save as PDF")
 *   ZIP        Bricks4Agent SimpleZip: the document, one PNG per diagram and a manifest.json
 *
 * Scale, extent, theme and paper come from the export settings (EXPORT_DEFAULTS, changed in the options dialog).
 * "Save to file" writes the JSON through the File System Access API where the browser has it.
 */
import { PrintLayout } from '../../../lib/ui_components/layout/PrintLayout/index.js';
import SimpleZip from '../../../lib/ui_components/utils/SimpleZip.js';
import { serializeDocument } from '../uml/model/document.js';
import { EXPORT_DEFAULTS, imageOptions, safeFileName } from './export-options.js';

export { EXPORT_DEFAULTS, normalizeExportOptions, imageOptions, safeFileName } from './export-options.js';

export function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.hidden = true;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function documentBlob(doc) {
    return new Blob([serializeDocument(doc)], { type: 'application/json' });
}

export function documentFileName(doc) {
    return `${safeFileName(doc?.meta?.name, 'document')}.uml.json`;
}

export function diagramFileName(doc, diagram, suffix = '@2x.png') {
    return `${safeFileName(doc?.meta?.name, 'document')}-${safeFileName(diagram?.name || diagram?.id)}${suffix}`;
}

/** Write a PNG blob to the clipboard. Throws when the browser has no async clipboard or denies it. */
export async function copyImage(blob) {
    if (!navigator.clipboard || typeof window.ClipboardItem !== 'function') throw new Error('Clipboard API unavailable');
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
}

/** Document JSON + one PNG per diagram + manifest.json, stored (not compressed) in a ZIP. */
export async function buildZip(doc, canvas, options = EXPORT_DEFAULTS) {
    const image = imageOptions(options, { whole: true });
    const zip = new SimpleZip();
    const documentName = documentFileName(doc);
    zip.addFile(documentName, serializeDocument(doc));
    const used = new Set();
    const diagrams = [];
    for (const diagram of doc.diagrams || []) {
        const blob = await canvas.exportPNGBlob({ ...image, diagramId: diagram.id });
        if (!blob) continue;
        let name = `${safeFileName(diagram.name || diagram.id)}.png`;
        for (let n = 2; used.has(name); n += 1) name = `${safeFileName(diagram.name || diagram.id)}-${n}.png`;
        used.add(name);
        zip.addFile(`diagrams/${name}`, blob);
        diagrams.push({ id: diagram.id, type: diagram.type, name: diagram.name || diagram.id, image: `diagrams/${name}`, scale: image.scale });
    }
    const manifest = {
        generator: 'Uml4Agent', format: doc.format, formatVersion: doc.formatVersion, generated: new Date().toISOString(),
        document: documentName, diagrams,
    };
    zip.addFile('manifest.json', `${JSON.stringify(manifest, null, 2)}\n`);
    return zip.generateAsync();
}

/**
 * Print the current diagram on one page through PrintLayout (the user picks "Save as PDF" in the dialog).
 * Resolves with the PrintLayout once print() has been called; it removes itself after printing.
 */
export async function printDiagram({ canvas, doc, diagram, slot, subtitle, options = EXPORT_DEFAULTS }) {
    const dataUrl = canvas.exportPNG(imageOptions(options, { whole: true }));
    const bounds = canvas.getBounds();
    if (!dataUrl || !bounds) return null;
    const img = document.createElement('img');
    img.alt = diagram?.name || '';
    img.style.cssText = 'display: block; max-width: 100%; height: auto; margin: 0 auto;';
    img.src = dataUrl;
    try { await img.decode(); } catch { /* the print still proceeds; the image paints when ready */ }
    const layout = new PrintLayout({
        title: doc?.meta?.name || '',
        subtitle: subtitle || diagram?.name || '',
        pageSize: options.pageSize,
        orientation: options.orientation === 'auto' ? (bounds.w >= bounds.h ? 'landscape' : 'portrait') : options.orientation,
        margin: options.margin,
        content: img,
        afterPrint: (self) => self.destroy(),
    });
    layout.mount(slot);
    layout.print();
    return layout;
}

/** Whether the browser can write to a file the user picked (File System Access API: Chromium, secure context). */
export function canSaveToFile() {
    return typeof window.showSaveFilePicker === 'function';
}

/** Ask where to save the document; resolves with a file handle that later saves reuse without asking again. */
export function pickSaveFile(doc) {
    return window.showSaveFilePicker({
        suggestedName: documentFileName(doc),
        types: [{ description: 'UML JSON', accept: { 'application/json': ['.json'] } }],
    });
}

export async function writeDocumentTo(handle, doc) {
    const writable = await handle.createWritable();
    await writable.write(serializeDocument(doc));
    await writable.close();
}
