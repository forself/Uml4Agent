/**
 * data-parse.js — the text of a JSON & YAML diagram → what it says (pure, no DOM).
 *
 * JSON is YAML too, so one reader reads both: blocks by how far in they stand, { } and [ ], plain and quoted texts and
 * those behind | and >, # comments, several documents in one text (a list of them), &name and *name. A !tag stays in
 * front of its text. Not read: keys that are lists or maps themselves (`? `).
 *
 *   parseData(text) → { value, end } | { at }     end = where the reading ended; at = where it could not go on
 *     value = { type: 'map', entries: [{ key, value }], tag? } | { type: 'list', entries: [{ value }], tag? }
 *           | { type: 'text' | 'number' | 'flag' | 'null', text }       as it is written: 1.50 stays 1.50
 *           | null       (the text says nothing)
 *   pathKeys(path) → [key, …]                     what a path such as a.b[0]["c d"] names; null when it is none
 *
 * Keys keep their order, and one may come twice. The text (with \n as its only line end) is read once, from left to
 * right; things may lie DEPTH deep.
 */

const DEPTH = 100;
const NULL = /^(?:null|Null|NULL|~)?$/;
const FLAG = /^(?:true|True|TRUE|false|False|FALSE)$/;
const NUMBER = /^(?:[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?|0o[0-7]+|0x[\da-fA-F]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', 0: '\0', a: '\x07', v: '\v', e: '\x1b', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };
const CODES = { x: 2, u: 4, U: 8 };                                       // \x41 \u0041 \U00000041
const FLOW = ',[]{}';                                                    // what ends a plain text between brackets
const NO_BEGINNING = `${FLOW}#&*!|>'"%@\``;                              // what a plain text cannot begin with

/** What a text without quotes is. */
export const typeOfPlain = (text) => (NULL.test(text) ? 'null' : FLAG.test(text) ? 'flag' : NUMBER.test(text) ? 'number' : 'text');

/** @param {object} [options] { first: true }: only the first document; what stands on the lines behind it is not looked at */
export function parseData(text, { first = false } = {}) {
    const source = String(text ?? '');
    const names = new Map();
    let at = source[0] === '\uFEFF' ? 1 : 0;
    let start = at;                                                      // where the line begins that is read
    let depth = 0;
    const fail = (where = at) => { throw Object.assign(new Error('data'), { where }); };
    const ends = (i) => i >= source.length || source[i] === '\n';
    const blank = (i) => ends(i) || source[i] === ' ' || source[i] === '\t';
    const column = () => at - start;
    const deeper = (read) => { depth += 1; if (depth > DEPTH) fail(); const made = read(); depth -= 1; return made; };

    /** Over blanks on this line, and over the comment that ends it. */
    const along = () => {
        while (source[at] === ' ' || source[at] === '\t') at += 1;
        if (source[at] === '#' && (at === start || blank(at - 1))) while (!ends(at)) at += 1;
    };
    /** To the next sign that says something, on this line or below; false when there is none. */
    const next = () => {
        for (;;) {
            along();
            if (at >= source.length) return false;
            if (source[at] !== '\n') return true;
            at += 1;
            start = at;
        }
    };
    /** Whether a line is a mark between two documents: --- or ... */
    const isMark = (i) => (source.startsWith('---', i) || source.startsWith('...', i)) && blank(i + 3);
    /** next(), as long as the document goes on. */
    const more = () => next() && !(at === start && isMark(at));
    const isDash = () => source[at] === '-' && blank(at + 1);

    /* ── texts ── */

    const quoted = () => {
        const mark = source[at];
        const from = at;
        let made = '';
        let line = '';                                                   // what stands on the line that is read
        let said = 0;                                                    // how much of it is safe from being cut at its end: up to its last \n, \t …
        at += 1;
        for (;;) {
            if (at >= source.length) fail(from);
            const c = source[at];
            if (c === mark && !(mark === "'" && source[at + 1] === "'")) { at += 1; return made + line; }
            if (c === mark) { line += mark; at += 2; } else if (c === '\n') {
                // a line end is a blank, an empty line is a line end
                let breaks = 0;
                while (source[at] === '\n') { breaks += 1; at += 1; start = at; while (source[at] === ' ' || source[at] === '\t') at += 1; }
                made += line.slice(0, said) + line.slice(said).trimEnd() + (breaks > 1 ? '\n'.repeat(breaks - 1) : ' ');
                line = '';
                said = 0;
            } else if (c === '\\' && mark === '"') {
                const sign = source[at + 1];
                if (CODES[sign]) {
                    const code = source.slice(at + 2, at + 2 + CODES[sign]);
                    if (code.length < CODES[sign] || !/^[\da-f]+$/i.test(code) || parseInt(code, 16) > 0x10FFFF) fail();
                    // (two \u that make one sign together do so here as well)
                    line += sign === 'U' ? String.fromCodePoint(parseInt(code, 16)) : String.fromCharCode(parseInt(code, 16));
                    at += 2 + CODES[sign];
                    said = line.length;
                } else if (sign === '\n') {                              // the text goes on in the next line without a blank
                    at += 2;
                    start = at;
                    while (source[at] === ' ' || source[at] === '\t') at += 1;
                } else if (Object.hasOwn(ESCAPES, sign ?? '') || '"\\/ \t'.includes(sign ?? '\n')) { line += ESCAPES[sign] ?? sign; at += 2; said = line.length; } else fail();
            } else { line += c; at += 1; }
        }
    };

    /** A text without quotes as far as it goes on this line: to its end, to a comment, to a colon (between brackets also to what ends it there). */
    const plainLine = (flow) => {
        const from = at;
        while (!ends(at) && !(source[at] === '#' && blank(at - 1)) && !(flow && FLOW.includes(source[at]))
            && !(source[at] === ':' && (blank(at + 1) || (flow && FLOW.includes(source[at + 1]))))) at += 1;
        return source.slice(from, at).trimEnd();
    };
    /** … and on the lines below, as long as they stand further in than `indent`. */
    const plain = (indent, flow = false) => {
        if (blank(at) || NO_BEGINNING.includes(source[at]) || ('-?:'.includes(source[at]) && (blank(at + 1) || (flow && FLOW.includes(source[at + 1]))))) fail();
        let made = plainLine(flow);
        while (at < source.length && source[at] === '\n') {
            let i = at;
            let line = start;
            let breaks = 0;
            while (source[i] === '\n') { breaks += 1; i += 1; line = i; while (source[i] === ' ' || source[i] === '\t') i += 1; }
            // (a quote at the beginning of a line between brackets: the comma before it is missing)
            if (i >= source.length || i - line <= indent || source[i] === '#' || (i === line && isMark(i)) || (flow && `${FLOW}:"'`.includes(source[i]))) break;
            at = i;
            start = line;
            made += (breaks > 1 ? '\n'.repeat(breaks - 1) : ' ') + plainLine(flow);
        }
        if (!flow && source[at] === ':') fail();                         // a: b: c
        return { type: typeOfPlain(made), text: made };
    };

    /** The lines below | (as they are) or > (as one text): those that stand further in than `indent`. */
    const lines = (indent) => {
        const folded = source[at] === '>';
        let kept = '';
        let within = null;                                               // how far in the text stands
        at += 1;
        while (/[-+1-9]/.test(source[at] ?? '')) { if (/\d/.test(source[at])) within = Math.max(0, indent) + Number(source[at]); else kept = source[at]; at += 1; }
        along();
        if (!ends(at)) fail();
        const all = [];
        while (at < source.length) {
            const from = at + 1;
            let i = from;
            while (source[i] === ' ') i += 1;
            if (!ends(i)) {
                within ??= i - from;
                if (i - from < within || i - from <= indent || (i === from && isMark(i))) break;
            }
            let end = source.indexOf('\n', i);
            if (end < 0) end = source.length;
            all.push(source.slice(Math.min(from + (within ?? 0), end), end));
            start = from;
            at = end;
        }
        if (kept !== '+') while (all.length && !all[all.length - 1].trim()) all.pop();
        if (!folded) return all.join('\n');
        let made = '';
        let breaks = 0;
        let last = null;                                                 // the line before that is not empty
        for (const line of all) {
            if (!line) { breaks += 1; continue; }
            // (a line that stands further in than the others keeps to itself: the ends of the lines around it count, too)
            const apart = last !== null && (/^\s/.test(line) || /^\s/.test(last));
            made += (breaks || apart ? '\n'.repeat(breaks + (apart ? 1 : 0)) : last === null ? '' : ' ') + line;
            breaks = 0;
            last = line;
        }
        return made;
    };

    /* ── what may stand before a value: &name, by which *name brings it again, and !tag ── */

    const marks = (flow = false) => {
        const found = { name: null, tag: '' };
        while (source[at] === '&' || source[at] === '!') {
            const from = at;
            while (!blank(at) && !(flow && FLOW.includes(source[at]))) at += 1;
            if (source[from] === '&') found.name = source.slice(from + 1, at); else found.tag = source.slice(from, at);
            while (source[at] === ' ' || source[at] === '\t') at += 1;
        }
        return found;
    };
    const marked = ({ name, tag }, value) => {
        let made = value;
        if (tag === '!!str') made = value.entries ? value : { type: 'text', text: value.text };
        else if (tag && !tag.startsWith('!!')) made = value.entries ? { ...value, tag } : { type: 'text', text: `${tag} ${value.text}`.trimEnd() };
        if (name) names.set(name, made);
        return made;
    };
    const alias = (flow = false) => {
        const from = at;
        while (!blank(at) && !(flow && FLOW.includes(source[at]))) at += 1;
        return names.get(source.slice(from + 1, at)) || { type: 'text', text: source.slice(from, at) };
    };

    /* ── between brackets ── */

    const flowValue = () => {
        const before = marks(true);
        const c = source[at];
        if (c === '[' || c === '{') return marked(before, flow());
        if (c === '"' || c === "'") return marked(before, { type: 'text', text: quoted() });
        if (c === '*') return marked(before, alias(true));
        if ((before.name || before.tag) && (blank(at) || FLOW.includes(c))) return marked(before, { type: 'null', text: '' });
        return marked(before, plain(-1, true));
    };
    const flow = () => deeper(() => {
        const from = at;
        const isList = source[at] === '[';
        const close = isList ? ']' : '}';
        const entries = [];
        const on = () => { if (!next()) fail(from); };                   // (it is never closed)
        at += 1;
        for (;;) {
            on();
            if (source[at] === close) { at += 1; return { type: isList ? 'list' : 'map', entries }; }
            const begun = at;
            const value = flowValue();
            const closed = '"\']}'.includes(source[at - 1]);             // "a":1 needs no blank behind the colon
            on();
            if (source[at] === ':' && (closed || blank(at + 1) || FLOW.includes(source[at + 1]))) {
                if (value.entries) fail(begun);
                at += 1;
                on();
                const pair = { key: value.text, value: source[at] === ',' || source[at] === close ? { type: 'null', text: '' } : flowValue() };
                entries.push(isList ? { value: { type: 'map', entries: [pair] } } : pair);
                on();
            } else if (isList) entries.push({ value });
            else if (value.entries) fail(begun);
            else entries.push({ key: value.text, value: { type: 'null', text: '' } });
            if (source[at] === ',') at += 1; else if (source[at] !== close) fail();
        }
    });

    /* ── blocks: what belongs together stands equally far in ── */

    /** The key that begins here, read with its colon; null (and nothing read) when what stands here is none. */
    const key = () => {
        const [from, line] = [at, start];
        let made = null;
        if (source[at] === '"' || source[at] === "'") {
            made = quoted();
            while (source[at] === ' ' || source[at] === '\t') at += 1;
        } else if (!NO_BEGINNING.includes(source[at]) && !('-?:'.includes(source[at]) && blank(at + 1))) made = plainLine(false);
        if (made !== null && start === line && source[at] === ':' && blank(at + 1)) { at += 1; return { name: made }; }
        at = from;
        start = line;
        return null;
    };
    /** A value that begins on this line and is no block. */
    const single = (indent) => {
        const c = source[at];
        if (c === '|' || c === '>') return { type: 'text', text: lines(indent) };
        if (!'[{"\'*'.includes(c)) return plain(indent);
        const made = c === '*' ? alias() : c === '[' || c === '{' ? flow() : { type: 'text', text: quoted() };
        along();
        if (!ends(at)) fail();
        return made;
    };
    /** What stands behind a key or a dash that is `indent` far in: on its line, or below it and further in. */
    const behind = (indent, isKey) => {
        along();
        const before = marks();
        along();
        if (!ends(at)) return marked(before, single(indent));
        // (a list may stand right below its key)
        if (more() && (column() > indent || (isKey && column() === indent && isDash()))) return marked(before, block(column()));
        return marked(before, { type: 'null', text: '' });
    };
    /** What begins here, `indent` far in. */
    const block = (indent) => deeper(() => {
        const entries = [];
        if (isDash()) {
            while (isDash()) {
                at += 1;
                along();
                if (ends(at)) entries.push({ value: behind(indent, false) });
                else {
                    // on the line of the dash there may begin a list or a map, as far in as its first sign
                    const far = column();
                    const before = marks();
                    along();
                    if (ends(at)) entries.push({ value: marked(before, behind(indent, false)) });
                    else entries.push({ value: marked(before, isDash() ? block(column()) : (mapFrom(far) || single(indent))) });
                }
                if (!more() || column() < indent) break;
                if (column() > indent) fail();
            }
            return { type: 'list', entries };
        }
        const before = marks();
        along();
        if (ends(at)) return marked(before, more() && column() >= indent ? block(column()) : { type: 'null', text: '' });
        return marked(before, mapFrom(indent) || single(indent - 1));
    });
    /** The map whose first key begins here, or null. */
    const mapFrom = (indent) => {
        let found = key();
        if (!found) return null;
        const entries = [];
        for (;;) {
            entries.push({ key: found.name, value: behind(indent, true) });
            if (!more() || column() < indent) return { type: 'map', entries };
            found = column() === indent ? (marks(), key()) : null;
            if (!found) fail();
        }
    };

    try {
        const documents = [];
        for (;;) {
            // what stands before a document: %YAML 1.2 and ---
            while (next() && at === start && (isMark(at) || source[at] === '%')) { if (source[at] === '%') while (!ends(at)) at += 1; else at += 3; }
            if (at >= source.length) break;
            // (what begins on the line of --- goes on at the very left)
            documents.push(block(isMark(start) ? 0 : column()));
            if (first) break;
            if (next() && !(at === start && isMark(at))) fail();
        }
        const value = documents.length > 1 ? { type: 'list', entries: documents.map((document) => ({ value: document })) } : documents[0] ?? null;
        return { value, end: at };
    } catch (error) {
        if (error.where === undefined) throw error;
        return { at: error.where };
    }
}

/** The keys a path names, from the outside in: `a.b[0]["c d"]` → ['a', 'b', '0', 'c d'], `$` → [] (all of it); null when it is none. */
export function pathKeys(path) {
    const source = String(path ?? '').trim();
    const keys = [];
    let at = /^\$(?:[.[]|$)/.test(source) ? 1 : 0;
    if (!source) return null;
    while (at < source.length) {
        if (source[at] === '[') {
            const mark = source[at + 1] === '"' || source[at + 1] === "'" ? source[at + 1] : '';
            const end = source.indexOf(`${mark}]`, at + 1 + mark.length);
            if (end < 0) return null;
            keys.push(mark ? source.slice(at + 2, end) : source.slice(at + 1, end).trim());
            at = end + 1 + mark.length;
            continue;
        }
        if (source[at] === '.') at += 1;
        const from = at;
        while (at < source.length && source[at] !== '.' && source[at] !== '[') at += 1;
        if (at === from) return null;
        keys.push(source.slice(from, at));
    }
    return keys;
}
