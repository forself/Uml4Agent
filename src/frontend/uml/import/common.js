/**
 * common.js — what the PlantUML and the Mermaid reader share (pure, no DOM).
 *
 * Both readers turn text into the same neutral description of one diagram (the "IR"), which build.js turns into
 * model elements and views through the edit API:
 *
 *   { type, name, direction, settings?, nodes, links, lifelines, timeline, spread?, notes, issues }
 *     settings  { … }                                               what the diagram as a whole says (diagram.chart; of a Gantt chart diagram.gantt)
 *     nodes     [{ key, kinds: [kind, …], shape?, props, parent?, region?, refs?, at?, line }]   kinds = candidates, best first;
 *               parent = the key of what holds it; refs = { property: [key, …] }, other nodes it names;
 *               at = { x, y, w?, h? }, for a source that says where things stand: its column and row, counted from 0, in
 *               the grid of what holds it, and how many of each it takes (1). When every node has one and no two claim
 *               one cell, the nodes stand there (cells.js) instead of where the auto layout would put them
 *     links     [{ from, to, kinds: [kind, …], label?, sourceEnd?, targetEnd?, heads?, dashed?, props?, line }]
 *     lifelines [{ key, props, line }]                              sequence diagrams
 *     timeline  [{ t: 'message' | 'open' | 'else' | 'close' | 'ref' | 'activate' | 'deactivate', … }]   sequence diagrams,
 *               in time order; a message from or to null is one that is found or lost, or, when it is of another kind,
 *               one through the frame (a gate)
 *     spread    true: the lifelines stand so far apart that the texts of the messages fit between them
 *     notes     [{ text, target?, line }]
 *     issues    [{ code, line, detail }]     what was left out or approximated, so nothing disappears silently
 *
 * The readers never throw on text they do not understand: the line is reported as an issue and skipped. What is
 * more than limits.js allows is cut and reported too.
 *
 * Every pattern here and in the two readers takes a time that grows with the length of the line, not with its square
 * or worse: a line of a hundred thousand blanks or dashes must not stop the tab. So no two neighbouring parts of a
 * pattern may match the same characters (`\s*(.+?)\s*:` tries every way to share out the blanks — take `([^:]+):` and
 * trim), and an opening mark that is never closed may not be searched for from each of its characters (untilLast,
 * replaceMarks, remembered). tests/unit/import-limits.test.mjs tries every pattern of this folder.
 */
import { LIMITS, limitDiagram } from './limits.js';

/** Characters a name and a text may have, as in the schema. */
export const MAX_NAME = 512;
export const MAX_TEXT = 4000;

/** Collects what a reader left out or approximated. */
export function createIssues() {
    const list = [];
    const counted = new Map();
    return {
        list,
        add(code, line, detail = '') { list.push({ code, line, detail: String(detail).slice(0, 160) }); },
        /** Something there is too much of: one issue, at the first line it concerns; the detail is how many were left out. */
        count(code, line, howMany = 1) {
            let entry = counted.get(code);
            if (!entry) { entry = { code, line: line || 0, detail: '0' }; counted.set(code, entry); list.push(entry); }
            entry.detail = String(Number(entry.detail) + howMany);
        },
    };
}

/** The text with one kind of line end. The two Unicode separators, which patterns treat as line ends, become blanks. */
export const oneLineEnd = (text) => String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\u2028\u2029]/g, ' ');

/** Whether a line may be read: one over the limit is reported with its beginning and left out. */
export function shortEnough(line, n, issues, limits) {
    if (line.length <= limits.lineChars) return true;
    issues.add('line-too-long', n, `${line.trimStart().slice(0, 60)}…`);
    return false;
}

/**
 * What a reader made of one diagram, as an entry of its result. `read` returns the entry; whatever goes wrong in it is
 * the issue 'failed' of this diagram alone, so the other diagrams of the file are still read.
 */
export function readSafely(source, name, line, issues, limits, read) {
    try {
        const entry = read();
        if (entry.ir) limitDiagram(entry.ir, issues, limits);
        return entry;
    } catch (error) {
        return { source, name, ir: null, issues: [{ code: 'failed', line, detail: describeError(error) }, ...issues.list] };
    }
}

export const describeError = (error) => `${error?.name || 'Error'}: ${error?.message ?? error}`.slice(0, 160);
export const limitsOf = (limits) => ({ ...LIMITS, ...(limits || {}) });

/**
 * Apply `change` to the part of a text that ends with its last `close`. A pattern from an opening mark to its closing
 * mark then always finds the end it looks for; otherwise each of a thousand openings that are never closed would
 * search the whole rest of the text in vain.
 */
function untilLast(text, close, change) {
    const at = text.lastIndexOf(close);
    return at < 0 ? text : change(text.slice(0, at + close.length)) + text.slice(at + close.length);
}

/**
 * Replace marks such as `<<…>>` and `[[…]]`. The pattern also matches an opening whose end is wrong or missing — its
 * group is then not `close` — and that is put back as it was: nothing in it can start a mark that is closed.
 */
export function replaceMarks(text, pattern, close, by) {
    return text.replace(pattern, (m, end) => (end === close ? by : m));
}
export const GUILLEMETS = /<<[^>]*(>>|>|$)/g;
export const HYPERLINKS = /\[\[[^\]]*(\]\]|\]|$)/g;

/**
 * A forward search with a memory: `find(from)` gives the first place at or after `from` (−1: none). Asked from left to
 * right, the text is walked through once in all, however often it is asked.
 */
export function remembered(find) {
    let since = Infinity;
    let found = -1;
    return (from) => {
        if (from < since || (found >= 0 && found < from)) { found = find(from); since = from; }
        return found;
    };
}

/** remembered() for a pattern (with the flag g). */
export function searcher(text, pattern) {
    return remembered((from) => { pattern.lastIndex = from; return pattern.exec(text)?.index ?? -1; });
}

export function unquote(text) {
    const s = String(text ?? '').trim();
    return s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'")) ? s.slice(1, -1) : s;
}

/** `<b>…</b>` and the other paired one-letter tags → what is between them. An opening tag without its end stays. */
function withoutPairs(text) {
    if (!/<[biusw]>/i.test(text)) return text;
    const ends = {};                  // letter → where its closing tags are, left to right
    for (const m of text.matchAll(/<\/([biusw])>/gi)) (ends[m[1].toLowerCase()] ??= []).push(m.index);
    const next = {};
    let out = '';
    let done = 0;
    for (const m of text.matchAll(/<([biusw])>/gi)) {
        const letter = m[1].toLowerCase();
        const from = m.index + 3;
        if (m.index < done) continue;                     // inside a pair that was just opened up
        next[letter] ??= 0;
        while (ends[letter]?.[next[letter]] < from) next[letter] += 1;
        const end = ends[letter]?.[next[letter]];
        if (end === undefined) continue;
        out += text.slice(done, m.index) + text.slice(from, end);
        done = end + 4;
    }
    return out + text.slice(done);
}

/** The character of a numeric code (Mermaid `#9829;`, HTML and PlantUML `&#9829;`), or null for a code that is none: beyond Unicode, half of a pair, zero. */
function characterOf(digits) {
    const code = Number(digits);
    return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : null;
}

/** Plain text of a label: markup removed, escaped line breaks turned into `breakAs`. */
export function plain(text, breakAs = ' ') {
    return withoutPairs(String(text ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/\\n|\\l|\\r/g, '\n'))         // (List<T> is not a tag)
        .replace(/<\/?(color|size|font|back|img|plain|sub|sup|code|strike|del|span|div|em|strong|small|center)\b[^<>]*>|<[&$][\w-]+>/gi, '')
        .replace(/\*\*(.+?)\*\*|__(.+?)__|\/\/(.+?)\/\/|""(.+?)""/g, (m, a, b, c, d) => a ?? b ?? c ?? d)       // creole emphasis
        .replace(/[&#]nbsp;/g, ' ').replace(/[&#]lt;/g, '<').replace(/[&#]gt;/g, '>').replace(/[&#]amp;/g, '&').replace(/[&#]quot;/g, '"').replace(/&?#(\d+);/g, (m, n) => characterOf(n) ?? m)
        .split('\n').map((line) => line.trim()).join(breakAs).replace(/[ \t]+/g, ' ').trim();
}

export const nameOf = (text) => plain(text, ' ').slice(0, MAX_NAME);
export const textOf = (text) => plain(text, '\n').slice(0, MAX_TEXT);

/** `<<a>> <<b, c>>` and «a» in a text → { stereotypes: ['a', 'b', 'c'], rest }. */
export function takeStereotypes(text) {
    const stereotypes = [];
    const rest = String(text ?? '').replace(/<<([^<>]*)>>|«([^«»]*)»/g, (m, a, b) => {
        // PlantUML's "spot" — a letter and a colour in brackets before the name, <<(V,orange) value object>> — is
        // decoration, not part of the stereotype
        const named = untilLast(a ?? b, ')', (s) => s.replace(/\(\s*\w\s*,[^)]*\)/g, ' '));
        for (const part of named.split(',')) if (part.trim()) stereotypes.push(part.trim().slice(0, MAX_NAME));
        return ' ';
    }).replace(/\s+/g, ' ').trim();
    return { stereotypes, rest };
}

const MULTIPLICITY = /^(\*|[0-9]+|[0-9]+\.\.([0-9]+|\*))$/;

/** What a text at an association end is: a multiplicity when it reads like one, else a role name. */
export function endLabel(text) {
    const raw = plain(unquote(text));
    if (!raw) return {};
    const normal = raw.replace(/\s+/g, '').replace(/\b(many|n|m|N|M)\b/g, '*').replace(/^(\d+)\.\.\*?$/, (m) => m).replace(/^0\.\.n$/i, '0..*').replace(/^1\.\.n$/i, '1..*');
    if (MULTIPLICITY.test(normal)) return { multiplicity: normal };
    const split = /^(\*|[0-9]+(?:\.\.(?:[0-9]+|\*))?)\s+(\S.*)$/.exec(raw);     // "1 owner"
    if (split) return { multiplicity: split[1], role: split[2].slice(0, MAX_NAME) };
    return { role: raw.slice(0, MAX_NAME) };
}

/** Split at the separators that are not inside brackets or quotes. keepEmpty: nothing between two of them counts as a part. */
export function splitTop(text, separator = ',', { keepEmpty = false } = {}) {
    const out = [];
    let depth = 0;
    let quote = null;
    let current = '';
    for (const ch of String(text)) {
        if (quote) { if (ch === quote) quote = null; current += ch; continue; }
        if (ch === '"') { quote = ch; current += ch; continue; }
        if ('([{<'.includes(ch)) depth += 1;
        else if (')]}>'.includes(ch)) depth = Math.max(0, depth - 1);
        if (ch === separator && depth === 0) { out.push(current); current = ''; } else current += ch;
    }
    out.push(current);
    return out.map((part) => part.trim()).filter((part) => keepEmpty || part);
}

const VISIBILITY = new Set(['+', '-', '#', '~']);
/** A text without the `*` and `$` at its end. */
function withoutMarks(text) {
    let end = text.length;
    while (end > 0 && '*$'.includes(text[end - 1])) end -= 1;
    return text.slice(0, end);
}
const typeText = (text) => String(text ?? '').replace(/~([^~]*)~/g, '<$1>').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

function parameter(text) {
    const raw = text.trim();
    if (!raw) return null;
    const colon = raw.indexOf(':');
    if (colon >= 0) return { name: raw.slice(0, colon).trim().slice(0, MAX_NAME) || 'arg', type: typeText(raw.slice(colon + 1)) };
    const words = raw.split(/\s+/);
    if (words.length >= 2) return { name: words[words.length - 1].slice(0, MAX_NAME), type: typeText(words.slice(0, -1).join(' ')) };
    return { name: raw.slice(0, MAX_NAME) };
}

/**
 * A class member as the diagram languages write it — `+name: Type`, `-Type name`, `+run(a: A): R`, `+R run(A a)`,
 * `{static} count`, `draw()*` — → { attribute } or { operation } in the model's shape, or null for a separator.
 */
export function parseMember(line) {
    let text = plain(line);
    if (!text || /^[-.=_]{2,}/.test(text)) return null;           // -- .. == __ separators (with or without a title)
    const flags = { static: false, abstract: false };
    text = text.replace(/\{\s*(static|classifier)\s*\}/gi, () => { flags.static = true; return ''; })
        .replace(/\{\s*abstract\s*\}/gi, () => { flags.abstract = true; return ''; })
        .replace(/\{\s*(field|method)\s*\}/gi, '').trim();
    let visibility;
    if (VISIBILITY.has(text[0])) { visibility = text[0]; text = text.slice(1).trim(); }
    if (!text) return null;
    const open = text.indexOf('(');
    if (open >= 0) {
        const close = text.lastIndexOf(')');
        const head = text.slice(0, open).trim();
        let tail = close > open ? text.slice(close + 1).trim() : '';
        if (/[*$]$/.test(tail)) {                                   // Mermaid: * abstract, $ static
            if (tail.includes('*')) flags.abstract = true;
            if (tail.includes('$')) flags.static = true;
            tail = withoutMarks(tail).trim();
        }
        const words = head.split(/\s+/).filter(Boolean);
        const name = (words.pop() || '').slice(0, MAX_NAME);
        if (!name) return null;
        const operation = { name };
        if (visibility) operation.visibility = visibility;
        const params = splitTop(close > open ? text.slice(open + 1, close) : '').map(parameter).filter(Boolean);
        if (params.length) operation.params = params;
        const returns = typeText(tail.replace(/^:/, '')) || typeText(words.join(' '));
        if (returns) operation.returnType = returns;
        if (flags.static) operation.isStatic = true;
        if (flags.abstract) operation.isAbstract = true;
        return { operation };
    }
    if (/[$]$/.test(text)) { flags.static = true; text = withoutMarks(text).trim(); }
    let fallback;
    const equals = text.indexOf('=');
    if (equals > 0) { fallback = text.slice(equals + 1).trim(); text = text.slice(0, equals).trim(); }
    const attribute = {};
    const colon = text.indexOf(':');
    if (colon >= 0) {
        attribute.name = text.slice(0, colon).trim();
        attribute.type = typeText(text.slice(colon + 1));
    } else {
        const words = text.split(/\s+/);
        attribute.name = words.pop();
        if (words.length) attribute.type = typeText(words.join(' '));
    }
    attribute.name = String(attribute.name || '').slice(0, MAX_NAME);
    if (!attribute.name) return null;
    if (!attribute.type) delete attribute.type;
    if (visibility) attribute.visibility = visibility;
    if (fallback) attribute.default = fallback.slice(0, MAX_NAME);
    if (flags.static) attribute.isStatic = true;
    // the model lists visibility first; keep that order for readable JSON
    return { attribute: { ...(attribute.visibility ? { visibility: attribute.visibility } : {}), name: attribute.name, ...(attribute.type ? { type: attribute.type } : {}), ...(attribute.default ? { default: attribute.default } : {}), ...(attribute.isStatic ? { isStatic: true } : {}) } };
}

/** Add a parsed member to the props of a classifier node. */
export function addMember(props, line) {
    const member = parseMember(line);
    if (!member) return false;
    if (member.attribute) (props.attributes = props.attributes || []).push(member.attribute);
    else (props.operations = props.operations || []).push(member.operation);
    return true;
}

/** A stable key → node registry that keeps first-seen order. */
export function createNodes() {
    const map = new Map();
    return {
        map,
        get: (key) => map.get(key) || null,
        /** The node with this key, created with `make()` when it is new. */
        ensure(key, make) {
            if (!map.has(key)) map.set(key, { key, ...make() });
            return map.get(key);
        },
        list: () => [...map.values()],
    };
}
