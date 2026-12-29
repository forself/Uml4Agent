/**
 * data-text.js — JSON & YAML diagrams of Mermaid (`json`, `yaml`) and PlantUML (@startjson, @startyaml) → the IR of
 * common.js. Pure, no DOM.
 *
 * The data are taken over as they are written (layout/charts/data-parse.js reads them when they are drawn); what cannot
 * be read is, too, and its line is reported. Around the data stand statements:
 *   Mermaid    address@{ view: collapsed }   what is not opened, as a path; direction, classDef, class, style are skipped.
 *              They stand before the data; those that belong to JSON may also stand behind them
 *   PlantUML   title …; #highlight "address" / "city", <style> … </style>, skinparam … are skipped
 */
import { parseData } from '../layout/charts/data-parse.js';
import { nameOf } from './common.js';

/** Characters the data of one diagram may have, and how many of their parts may be folded, as in the schema. */
export const MAX_DATA = 100_000;
const MAX_FOLDED = 500;

/**
 * Whether YAML reads a line as a key with its colon: `class size: 30` and `class C# size: 30` are data although they begin
 * like a statement (`style a color: red` and `classDef a rx: 5` set a look all the same; a # behind a blank begins a
 * comment). JSON never begins with a word, so there it is always a statement.
 */
const isKey = (text) => /^(?:[\p{L}\p{N}]#|[^"#!{[])*?:(?:\s|$)/u.test(text) && !/^(?:classDef\s|style\s+\S+\s+(?:fill|stroke|color|font|opacity)\b)/i.test(text);

/**
 * @param {string[]} rest         the lines behind the one that names the diagram, as they are written
 * @param {number} line           the number of the first of them
 * @param {function} isStatement  (text) → whether a line (without blanks around it) is one of the statements; each line is asked once
 */
function dataOf(rest, line, isStatement, issues) {
    // before the data; blank lines and # comments between two statements go with them
    let from = 0;
    for (let i = 0; i < rest.length; i += 1) {
        const text = rest[i].trim();
        if (isStatement(text)) from = i + 1; else if (text && text[0] !== '#') break;
    }
    while (from < rest.length && !rest[from].trim()) from += 1;
    const lines = rest.slice(from);
    const margin = lines.reduce((least, text) => (text.trim() ? Math.min(least, text.search(/[^ ]/)) : least), Infinity);
    let content = lines.map((text) => text.slice(margin === Infinity ? 0 : margin)).join('\n').trimEnd();
    if (!content) return { nodes: [], links: [], notes: [] };
    if (content.length > MAX_DATA) {
        content = content.slice(0, Math.max(0, content.lastIndexOf('\n', MAX_DATA))) || content.slice(0, MAX_DATA);
        issues.add('file-too-long', line + from + content.split('\n').length, `> ${MAX_DATA}`);
    }
    const { at } = parseData(content);
    if (at !== undefined) {
        // what stands behind the data may be statements
        const { end } = parseData(content, { first: true });
        const behind = end === undefined ? [] : content.slice(end).split('\n').map((text) => text.trim()).filter(Boolean);
        if (behind.length && behind.every(isStatement)) content = content.slice(0, end).trimEnd();
        else {
            const before = content.slice(0, at).split('\n').length - 1;
            issues.add('unparsed', line + from + before, content.slice(at, at + 200).split('\n')[0]);
        }
    }
    return { nodes: [{ key: 'data', kinds: ['dataText'], props: { content }, line: line + from }], links: [], notes: [] };
}

/** The path in `path@{ view: collapsed }`; '' when it is to be opened; null for any other line. */
function foldedPath(text) {
    const at = text.endsWith('}') ? text.lastIndexOf('@{') : -1;
    const view = at > 0 ? /^@\{\s*view\s*:\s*["']?(collapsed|expanded)\b/.exec(text.slice(at)) : null;
    return !view ? null : view[1] === 'collapsed' ? text.slice(0, at).trim() : '';
}

/** Mermaid `json` and `yaml`; `rest` = the lines behind the word. */
export function parseMermaidData({ first, line, rest, issues }) {
    const said = first.replace(/^\S+\s*/, '');
    if (said) issues.add('unparsed', line, said);
    const isYaml = /^yaml/i.test(first);
    const folded = [];
    let about = false;                                                   // in accDescr { … }
    const isStatement = (text) => {
        if (about) { about = !text.includes('}'); return true; }
        if (/^accDescr\s*\{/i.test(text)) { about = !text.includes('}'); return true; }
        const path = foldedPath(text);
        if (path) folded.push(path);
        return path !== null || /^acc(?:Title|Descr)\s*:|^%%/i.test(text) || (/^(?:direction|classDef|class|style)\s+[^\s:]/i.test(text) && !(isYaml && isKey(text)));
    };
    // (a line that begins with %% is a comment wherever it stands)
    const made = dataOf(rest.map((text) => (/^\s*%%(?!\{)/.test(text) ? '' : text)), line + 1, isStatement, issues);
    if (made.nodes.length && folded.length) made.nodes[0].props.folded = folded.slice(0, MAX_FOLDED);
    if (folded.length > MAX_FOLDED) issues.count('too-many-nodes', line, folded.length - MAX_FOLDED);
    return made;
}

/** What stands between @startjson and @endjson, @startyaml and @endyaml (kind: json, yaml); isSetting(text) = a line that only sets the look. */
export function parsePlantUmlData(kind, rest, line, isSetting, issues) {
    let title = '';
    let styling = false;
    const isStatement = (text) => {
        if (styling || /^<style>/i.test(text)) { styling = !/<\/style>/i.test(text); return true; }
        const titled = /^title\s+([^\s:].*)$/i.exec(text);
        if (titled) title = nameOf(titled[1]);
        return !!titled || /^#highlight\b/i.test(text) || (isSetting(text) && !(kind === 'yaml' && isKey(text)));
    };
    return { ...dataOf(rest, line, isStatement, issues), title };
}
