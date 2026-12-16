/**
 * common.js — what the PlantUML and the Mermaid reader share (pure, no DOM).
 *
 * Both readers turn text into the same neutral description of one diagram (the "IR"), which build.js turns into
 * model elements and views through the edit API:
 *
 *   { type, name, direction, nodes, links, lifelines, timeline, notes, issues }
 *     nodes     [{ key, kinds: [kind, …], shape?, props, parent?, region?, line }]   kinds = candidates, best first
 *     links     [{ from, to, kinds: [kind, …], label?, sourceEnd?, targetEnd?, heads?, dashed?, line }]
 *     lifelines [{ key, props }]                                    sequence diagrams
 *     timeline  [{ t: 'message' | 'open' | 'else' | 'close' | 'ref', … }]   sequence diagrams, in time order
 *     notes     [{ text, target? }]
 *     issues    [{ code, line, detail }]     what was left out or approximated, so nothing disappears silently
 *
 * The readers never throw on text they do not understand: the line is reported as an issue and skipped.
 */

const MAX_NAME = 512;
const MAX_TEXT = 4000;

/** Collects what a reader left out or approximated. */
export function createIssues() {
    const list = [];
    return { list, add(code, line, detail = '') { list.push({ code, line, detail: String(detail).slice(0, 160) }); } };
}

export function unquote(text) {
    const s = String(text ?? '').trim();
    return s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'")) ? s.slice(1, -1) : s;
}

/** Plain text of a label: markup removed, escaped line breaks turned into `breakAs`. */
export function plain(text, breakAs = ' ') {
    return String(text ?? '')
        .replace(/<br\s*\/?>/gi, '\n').replace(/\\n|\\l|\\r/g, '\n')
        .replace(/<(b|i|u|s|w)>([\s\S]*?)<\/\1>/gi, '$2')                                    // paired one-letter tags (List<T> is not one)
        .replace(/<\/?(color|size|font|back|img|plain|sub|sup|code|strike|del|span|div|em|strong|small|center)\b[^<>]*>|<[&$][\w-]+>/gi, '')
        .replace(/\*\*(.+?)\*\*|__(.+?)__|\/\/(.+?)\/\/|""(.+?)""/g, (m, a, b, c, d) => a ?? b ?? c ?? d)       // creole emphasis
        .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
        .split('\n').map((line) => line.trim()).join(breakAs).replace(/[ \t]+/g, ' ').trim();
}

export const nameOf = (text) => plain(text, ' ').slice(0, MAX_NAME);
export const textOf = (text) => plain(text, '\n').slice(0, MAX_TEXT);

/** `<<a>> <<b, c>>` and «a» in a text → { stereotypes: ['a', 'b', 'c'], rest }. */
export function takeStereotypes(text) {
    const stereotypes = [];
    const rest = String(text ?? '').replace(/<<\s*([^<>]*?)\s*>>|«\s*([^«»]*?)\s*»/g, (m, a, b) => {
        // PlantUML's "spot" — a letter and a colour in brackets before the name, <<(V,orange) value object>> — is
        // decoration, not part of the stereotype
        for (const part of (a ?? b).replace(/\(\s*\w\s*,[^)]*\)/g, ' ').split(',')) if (part.trim()) stereotypes.push(part.trim().slice(0, MAX_NAME));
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
    const split = /^(\*|[0-9]+(?:\.\.(?:[0-9]+|\*))?)\s+(.+)$/.exec(raw);       // "1 owner"
    if (split) return { multiplicity: split[1], role: split[2].slice(0, MAX_NAME) };
    return { role: raw.slice(0, MAX_NAME) };
}

/** Split at the separators that are not inside brackets or quotes. */
export function splitTop(text, separator = ',') {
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
    return out.map((part) => part.trim()).filter(Boolean);
}

const VISIBILITY = new Set(['+', '-', '#', '~']);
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
        if (/[*$]+$/.test(tail)) {                                  // Mermaid: * abstract, $ static
            if (tail.includes('*')) flags.abstract = true;
            if (tail.includes('$')) flags.static = true;
            tail = tail.replace(/[*$]+$/, '').trim();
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
    if (/[$]$/.test(text)) { flags.static = true; text = text.replace(/[*$]+$/, '').trim(); }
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
