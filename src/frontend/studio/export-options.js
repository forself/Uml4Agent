/**
 * export-options.js — the Studio's export settings and file-name rules (pure, no DOM; exporters.js does the work).
 *
 * The export options dialog edits these settings; uml-element-forms.json `export` defines that form.
 * Images default to the light theme so a diagram exported from a dark Studio is not white lines on a black page.
 */
export const EXPORT_DEFAULTS = Object.freeze({ scale: 2, bounds: 'document', theme: 'light', pageSize: 'A4', orientation: 'auto', margin: '10mm' });
const CHOICES = {
    scale: [1, 2, 3, 4], bounds: ['document', 'viewport'], theme: ['light', 'current'],
    pageSize: ['A4', 'A3', 'Letter', 'Legal'], orientation: ['auto', 'portrait', 'landscape'], margin: ['0', '10mm', '15mm', '20mm'],
};

/** Merge stored / edited settings over the defaults, dropping anything that is not one of the known choices. */
export function normalizeExportOptions(value) {
    const out = { ...EXPORT_DEFAULTS };
    for (const [key, allowed] of Object.entries(CHOICES)) {
        if (value && allowed.includes(value[key])) out[key] = value[key];
    }
    return out;
}

/** What UmlDiagram.exportPNG needs. `whole` forces the whole diagram (PDF, ZIP) whatever the bounds setting says. */
export function imageOptions(options, { whole = false } = {}) {
    return { scale: options.scale, bounds: whole ? 'document' : options.bounds, theme: options.theme };
}

export function safeFileName(name, fallback = 'diagram') {
    const cleaned = String(name || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80);
    return cleaned || fallback;
}
