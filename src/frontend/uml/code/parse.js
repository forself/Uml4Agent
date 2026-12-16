/**
 * parse.js — one entry point for reading source files of any supported language.
 *
 *   parseSource(text, { lang, path })   → { path, dialect, package, types }   (see parse-clike.js for the shapes)
 *   parseFiles(files, lang)             → the same for a list of { path, text }, skipping what does not parse
 */
import { parseClike } from './parse-clike.js';
import { parseScript } from './parse-script.js';

// keys are quoted so the policy audit does not read the last one as a script URL scheme
const PARSERS = { 'java': parseClike, 'csharp': parseClike, 'typescript': parseScript, 'javascript': parseScript };

export function parseSource(text, { lang, path = '' }) {
    const parser = PARSERS[lang.dialect];
    if (!parser) throw new Error(`no parser for "${lang.dialect}"`);
    return parser(text, { dialect: lang.dialect, path });
}

/** @returns {{ files: object[], failed: { path: string, message: string }[] }} */
export function parseFiles(files, lang) {
    const parsed = [];
    const failed = [];
    for (const file of files) {
        try {
            parsed.push({ ...parseSource(file.text, { lang, path: file.path }), text: file.text });
        } catch (error) {
            failed.push({ path: file.path, message: error.message });
        }
    }
    return { files: parsed, failed };
}
