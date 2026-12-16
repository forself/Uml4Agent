/**
 * code-options.js — the Studio's code conversion settings (pure, no DOM; kept per browser like the export settings).
 *
 *   language        which language the Code tab shows, exports and writes back
 *   dialect         which SQL dialect it shows and exports when the diagram is an ER diagram
 *   scope           document = every classifier of the model; diagram = only those the current diagram shows
 *   associations    importing: a field whose type is a class of the model becomes an association end
 *   removeMissing   writing back: also delete members the model does not have (off: code keeps what diagrams omit)
 *
 * The options dialog edits scope / associations / removeMissing; uml-element-forms.json `code` defines that form.
 */
export const CODE_DEFAULTS = Object.freeze({ language: 'java', dialect: 'ansi', scope: 'document', associations: true, removeMissing: false });

/** Merge stored / edited settings over the defaults, dropping anything that is not a known choice. */
export function normalizeCodeOptions(value, languages = [], dialects = []) {
    const out = { ...CODE_DEFAULTS };
    if (languages.length && !languages.includes(out.language)) out.language = languages[0];
    if (dialects.length && !dialects.includes(out.dialect)) out.dialect = dialects[0];
    if (!value || typeof value !== 'object') return out;
    if (typeof value.dialect === 'string' && (!dialects.length || dialects.includes(value.dialect))) out.dialect = value.dialect;
    if (typeof value.language === 'string' && (!languages.length || languages.includes(value.language))) out.language = value.language;
    if (value.scope === 'document' || value.scope === 'diagram') out.scope = value.scope;
    if (typeof value.associations === 'boolean') out.associations = value.associations;
    if (typeof value.removeMissing === 'boolean') out.removeMissing = value.removeMissing;
    return out;
}

/** The language most of the given sources are written in; `preferred` wins whenever any file is in it. */
export function dominantLanguage(sources, preferred = null) {
    const count = new Map();
    for (const source of sources) if (source.language) count.set(source.language, (count.get(source.language) || 0) + 1);
    if (preferred && count.has(preferred)) return preferred;
    let best = null;
    for (const [language, n] of count) if (!best || n > count.get(best)) best = language;
    return best;
}

/** One text for the preview pane: every file under a comment line that names it. */
export function previewText(files) {
    return files.map((file) => `// ── ${file.path} ──\n${file.text}`).join('\n');
}
