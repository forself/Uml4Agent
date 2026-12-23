/**
 * tokenizer.js — lexical scan of Java / C# / TypeScript / JavaScript source, enough for reading declarations.
 *
 * The declaration parsers skip method bodies and initialisers by matching brackets, so the one thing this scanner
 * must get right is what is NOT code: comments, strings, character literals, text blocks, verbatim / interpolated /
 * raw strings (C#), template literals and regular expressions (JS / TS), preprocessor lines (C#).
 *
 * Token: { k: 'id' | 'num' | 'str' | 'op', v, s, e, nl, lead, doc, open? }
 *   s, e   offsets into the source (the parsers keep them, so edits can be spliced into the original text)
 *   nl     a line break precedes the token
 *   lead   offset of the comment block attached to the token (comments on the lines right above it), or -1
 *   doc    the last block comment of that group when it is a doc comment, else null
 *   open   a literal whose closing quote was not found: valid source has none, so what follows may have been misread
 * Operators are single characters; `=>`, `::`, `...` are recognised by the parsers from adjacent tokens.
 */

const SCRIPT = { templates: true, regex: true, hashNames: true };
const DIALECTS = {
    'java': { textBlocks: true },
    'csharp': { prefixedStrings: true, preprocessor: true, atIdentifiers: true },
    'typescript': SCRIPT,
    'javascript': SCRIPT,
};

const REGEX_AFTER_WORD = new Set([
    'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await',
]);
/** `if (…) /x/.test(s)`: behind the brackets of these a statement starts, not the second operand of a division. */
const BRACKETS_BEFORE_STATEMENT = new Set(['if', 'while', 'for', 'with']);

const ID_START_WIDE = /[\p{L}\p{Nl}]/u;
const ID_PART_WIDE = /[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}‌‍]/u;

function isIdStart(code, ch) {
    if (code < 128) return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36;
    return ID_START_WIDE.test(ch);
}

function isIdPart(code, ch) {
    if (code < 128) return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || code === 95 || code === 36;
    return ID_PART_WIDE.test(ch);
}

/**
 * What came before a slash decides whether it starts a regular expression or divides. One of these is kept for the file
 * and one for the code inside each `${ … }`: { take(k, v, s, e), regexAllowed() }.
 */
function createHistory() {
    const last = [];                                                       // the last three tokens, the newest first
    const brackets = [];
    let statementFollows = false;                                          // the last token is the `)` of `if (…)`
    const isOp = (t, v) => !!t && t.k === 'op' && t.v === v;
    /** A name that is a property (`a.in`) is no keyword; behind `...` it may be one. */
    const isWord = (i) => last[i]?.k === 'id' && !(isOp(last[i + 1], '.') && !isOp(last[i + 2], '.'));
    const isValue = (t) => !!t && (t.k !== 'op' || t.v === ')' || t.v === ']');
    return {
        take(k, v, s, e) {
            const word = isWord(0) ? last[0].v : '';
            last.unshift({ k, v, s, e });
            last.length = Math.min(last.length, 4);
            statementFollows = false;
            if (k !== 'op') return;
            if (v === '(') brackets.push(BRACKETS_BEFORE_STATEMENT.has(word));
            else if (v === ')') statementFollows = brackets.pop() === true;
        },
        regexAllowed() {
            const [prev, before, first] = last;
            if (!prev) return true;
            if (prev.k === 'num' || prev.k === 'str') return false;
            if (prev.k === 'id') return isWord(0) && REGEX_AFTER_WORD.has(prev.v);
            if (prev.v === ')') return statementFollows;
            if (prev.v === ']' || prev.v === '<') return false;
            if ((prev.v === '+' || prev.v === '-') && isOp(before, prev.v) && before.e === prev.s && isValue(first)) return false;      // i++ / 2
            return !(prev.v === '!' && isValue(before) && before.e === prev.s && !(before.k === 'id' && REGEX_AFTER_WORD.has(before.v)));     // value! / 2
        },
    };
}

/** @returns {{ k: string, v: string, s: number, e: number, nl: boolean, lead: number, doc: string|null, open?: true }[]} */
export function tokenize(source, dialect) {
    const text = String(source ?? '');
    const n = text.length;
    const flags = DIALECTS[dialect] || {};
    const tokens = [];
    let i = 0;
    let nl = false;
    let lead = -1;
    let doc = null;
    let breaks = 0;          // consecutive line breaks in the current run of white space
    let lineStart = true;    // only white space since the last line break

    let unclosed = false;    // the literal read last has no end
    const history = createHistory();

    const push = (k, s, e) => {
        const token = { k, v: text.slice(s, e), s, e, nl, lead, doc };
        if (k === 'str' && unclosed) token.open = true;
        tokens.push(token);
        history.take(k, token.v, s, e);
        nl = false; lead = -1; doc = null; breaks = 0; lineStart = false; unclosed = false;
    };
    const unterminated = (at) => { unclosed = true; return at; };

    /** A quoted literal with backslash escapes; an unterminated one ends at the line break. */
    const quoted = (at, quote) => {
        let j = at + 1;
        while (j < n) {
            const ch = text[j];
            if (ch === '\\') { j += 2; continue; }
            if (ch === quote) return j + 1;
            if (ch === '\n') return unterminated(j);
            j += 1;
        }
        return unterminated(n);
    };

    const numberEnd = (at) => {
        let j = at + 1;
        while (j < n) {
            const c = text[j];
            if (/[0-9A-Za-z_]/.test(c)) { j += 1; continue; }
            if (c === '.' && /[0-9]/.test(text[j + 1] || '')) { j += 1; continue; }
            if ((c === '+' || c === '-') && /[eE]/.test(text[j - 1]) && !/^0[xX]/.test(text.slice(at, at + 2))) { j += 1; continue; }
            break;
        }
        return j;
    };
    const isDigit = (code) => code >= 48 && code <= 57;

    /** Code inside `${ … }` of a template literal: up to the matching brace. It is read like the code around it. */
    const templateHole = (at) => {
        const seen = createHistory();
        let j = at;
        let depth = 1;
        while (j < n) {
            const ch = text[j];
            const code = text.charCodeAt(j);
            if (ch === '/' && text[j + 1] === '/') { const end = text.indexOf('\n', j); j = end < 0 ? n : end; continue; }
            if (ch === '/' && text[j + 1] === '*') { const end = text.indexOf('*/', j + 2); j = end < 0 ? n : end + 2; continue; }
            let kind = 'op';
            let end = j + 1;
            if (ch === '"' || ch === "'") { kind = 'str'; end = quoted(j, ch); }
            else if (ch === '`') { kind = 'str'; end = template(j); }
            else if (ch === '/') { const stop = regexEnd(j, seen); if (stop > 0) { kind = 'str'; end = stop; } }
            else if (isDigit(code)) { kind = 'num'; end = numberEnd(j); }
            else if (isIdStart(code, ch)) { kind = 'id'; while (end < n && isIdPart(text.charCodeAt(end), text[end])) end += 1; }
            else if (/\s/.test(ch)) { j += 1; continue; }
            else if (ch === '{') depth += 1;
            else if (ch === '}') { depth -= 1; if (depth === 0) return j + 1; }
            seen.take(kind, text.slice(j, end), j, end);
            j = end;
        }
        return unterminated(n);
    };

    function template(at) {
        let j = at + 1;
        while (j < n) {
            const ch = text[j];
            if (ch === '\\') { j += 2; continue; }
            if (ch === '`') return j + 1;
            if (ch === '$' && text[j + 1] === '{') { j = templateHole(j + 2); continue; }
            j += 1;
        }
        return unterminated(n);
    }

    /** `"""…"""` of Java: three quotes on both sides, and `\"""` inside is text. */
    const textBlock = (at) => {
        for (let j = at + 3; j < n; j += 1) {
            if (text[j] === '\\') j += 1;
            else if (text.startsWith('"""', j)) return j + 3;
        }
        return unterminated(n);
    };

    /** A raw string of C#: closes with as many quotes as it opened with; a backslash means nothing in it. */
    const rawString = (at) => {
        let quotes = 0;
        while (text[at + quotes] === '"') quotes += 1;
        const end = text.indexOf('"'.repeat(quotes), at + quotes);
        if (end < 0) return unterminated(n);
        let j = end + quotes;
        while (text[j] === '"') j += 1;
        return j;
    };

    const csharpStringAt = (at) => {
        let j = at;
        while (text[j] === '$' || text[j] === '@') j += 1;
        return j > at && text[j] === '"';
    };

    /** The expression inside `{ … }` of an interpolated C# string. */
    const csharpHole = (at) => {
        let j = at;
        let depth = 1;
        while (j < n) {
            const ch = text[j];
            if (ch === '{') depth += 1;
            else if (ch === '}') { depth -= 1; if (depth === 0) return j + 1; }
            else if (ch === '"' || csharpStringAt(j)) { j = csharpString(j); continue; }
            else if (ch === "'") { j = quoted(j, "'"); continue; }
            j += 1;
        }
        return n;
    };

    /** C# string with optional `$` / `@` prefixes: regular, verbatim, interpolated or raw. */
    function csharpString(at) {
        let j = at;
        let interpolated = false;
        let verbatim = false;
        while (text[j] === '$' || text[j] === '@') { if (text[j] === '$') interpolated = true; else verbatim = true; j += 1; }
        // behind an @ two quotes are one quote of the text: @"""x""" is not a raw string
        if (!verbatim && text.startsWith('"""', j)) return rawString(j);
        j += 1;
        while (j < n) {
            const ch = text[j];
            if (verbatim) {
                if (ch === '"') { if (text[j + 1] === '"') { j += 2; continue; } return j + 1; }
            } else {
                if (ch === '\\') { j += 2; continue; }
                if (ch === '"') return j + 1;
                if (ch === '\n') return unterminated(j);
            }
            if (interpolated && ch === '{') {
                if (text[j + 1] === '{') { j += 2; continue; }
                j = csharpHole(j + 1);
                continue;
            }
            j += 1;
        }
        return unterminated(n);
    }

    /** End of a regular expression literal starting at `at`, or -1 when the slash is a division. `before`: what precedes it. */
    const regexEnd = (at, before) => {
        if (!before.regexAllowed()) return -1;
        let j = at + 1;
        let inClass = false;
        while (j < n) {
            const ch = text[j];
            if (ch === '\n') return -1;
            if (ch === '\\') { j += 2; continue; }
            if (ch === '[') inClass = true;
            else if (ch === ']') inClass = false;
            else if (ch === '/' && !inClass) {
                j += 1;
                while (j < n && /[a-z]/i.test(text[j])) j += 1;
                return j;
            }
            j += 1;
        }
        return -1;
    };

    const comment = (start, end, isDoc) => {
        if (lead < 0 && (nl || tokens.length === 0)) lead = start;
        doc = isDoc && lead >= 0 ? text.slice(start, end) : (lead >= 0 ? doc : null);
        breaks = 0;
        lineStart = false;
    };

    if (text.startsWith('#!')) { const end = text.indexOf('\n'); i = end < 0 ? n : end; }
    if (text.charCodeAt(0) === 0xfeff && i === 0) i = 1;

    while (i < n) {
        const ch = text[i];
        const code = text.charCodeAt(i);

        if (ch === '\n') {
            nl = true; lineStart = true; breaks += 1;
            if (breaks >= 2) { lead = -1; doc = null; }   // a blank line detaches the comments above it
            i += 1;
            continue;
        }
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v' || code === 0xa0 || code === 0xfeff) { i += 1; continue; }

        if (ch === '/' && text[i + 1] === '/') {
            const end = text.indexOf('\n', i);
            const stop = end < 0 ? n : end;
            comment(i, stop, false);
            i = stop;
            continue;
        }
        if (ch === '/' && text[i + 1] === '*') {
            const end = text.indexOf('*/', i + 2);
            const stop = end < 0 ? n : end + 2;
            comment(i, stop, text[i + 2] === '*' && text[i + 3] !== '/');
            i = stop;
            continue;
        }
        if (flags.preprocessor && ch === '#' && lineStart) {
            const end = text.indexOf('\n', i);
            i = end < 0 ? n : end;
            lead = -1; doc = null;                        // a comment above `#region` is not about the member below it
            continue;
        }

        if (flags.prefixedStrings && (ch === '$' || ch === '@') && csharpStringAt(i)) { const end = csharpString(i); push('str', i, end); i = end; continue; }
        if (ch === '"') {
            let end;
            if (flags.textBlocks && text.startsWith('"""', i)) end = textBlock(i);
            else end = flags.prefixedStrings ? csharpString(i) : quoted(i, '"');
            push('str', i, end);
            i = end;
            continue;
        }
        if (ch === "'") { const end = quoted(i, "'"); push('str', i, end); i = end; continue; }
        if (ch === '`' && flags.templates) { const end = template(i); push('str', i, end); i = end; continue; }
        if (ch === '/' && flags.regex) {
            const end = regexEnd(i, history);
            if (end > 0) { push('str', i, end); i = end; continue; }
        }

        if (isDigit(code) || (ch === '.' && isDigit(text.charCodeAt(i + 1)))) { const end = numberEnd(i); push('num', i, end); i = end; continue; }

        const prefixed = (flags.hashNames && ch === '#') || (flags.atIdentifiers && ch === '@');
        if (isIdStart(code, ch) || (prefixed && isIdStart(text.charCodeAt(i + 1), text[i + 1] || ''))) {
            let j = i + 1;
            while (j < n && isIdPart(text.charCodeAt(j), text[j])) j += 1;
            push('id', i, j);
            i = j;
            continue;
        }

        push('op', i, i + 1);
        i += 1;
    }
    return tokens;
}

/** Cursor over a token list with the bracket-matching helpers the declaration parsers share. */
export class Cursor {
    constructor(text, tokens) {
        this.text = text;
        this.tokens = tokens;
        this.p = 0;
    }

    get eof() { return this.p >= this.tokens.length; }
    peek(k = 0) { return this.tokens[this.p + k] || null; }
    /** The token `k` ahead is the operator / word `v` (never a string that happens to read the same). */
    is(v, k = 0) { const t = this.tokens[this.p + k]; return !!t && t.k !== 'str' && t.v === v; }
    isId(k = 0) { const t = this.tokens[this.p + k]; return !!t && t.k === 'id'; }
    eat(v) { if (this.is(v)) { this.p += 1; return true; } return false; }
    /** `=>` written as two adjacent tokens. */
    isArrow(k = 0) {
        const a = this.tokens[this.p + k], b = this.tokens[this.p + k + 1];
        return !!a && !!b && a.k === 'op' && a.v === '=' && b.k === 'op' && b.v === '>' && a.e === b.s;
    }
    /** Offset where the token `k` ahead starts (end of the text when there is none). */
    offset(k = 0) { const t = this.tokens[this.p + k]; return t ? t.s : this.text.length; }
    /** Offset where the previous token ended. */
    get lastEnd() { const t = this.tokens[this.p - 1]; return t ? t.e : 0; }
    slice(s, e) { return this.text.slice(s, e); }
    /** The tokens from `from` up to `to` (exclusive) as text without the comments between them. */
    join(from, to = this.p) {
        let out = '';
        for (let i = from; i < to; i += 1) {
            const t = this.tokens[i];
            out += (i > from && this.tokens[i - 1].e !== t.s ? ' ' : '') + t.v;
        }
        return out;
    }
    /** Whether nothing but white space stands between those tokens: no comment, no preprocessor line. */
    clean(from, to = this.p) {
        for (let i = from + 1; i < to; i += 1) if (this.text.slice(this.tokens[i - 1].e, this.tokens[i].s).trim()) return false;
        return true;
    }

    /** At an opening ( [ or {: move past its matching closer. */
    skipBalanced() {
        let depth = 0;
        while (this.p < this.tokens.length) {
            const t = this.tokens[this.p];
            this.p += 1;
            if (t.k !== 'op') continue;
            if (t.v === '(' || t.v === '[' || t.v === '{') depth += 1;
            else if (t.v === ')' || t.v === ']' || t.v === '}') { depth -= 1; if (depth <= 0) return; }
        }
    }

    /** At `<`: move past the matching `>` of a type argument / parameter list. */
    skipAngles() {
        let depth = 0;
        while (this.p < this.tokens.length) {
            const t = this.tokens[this.p];
            if (t.k === 'op') {
                if (t.v === '(' || t.v === '[' || t.v === '{') { this.skipBalanced(); continue; }
                if (t.v === ';' || t.v === ')' || t.v === '}') return;          // not a type list after all
                if (this.isArrow()) { this.p += 2; continue; }
                if (t.v === '<') depth += 1;
                else if (t.v === '>') { depth -= 1; if (depth <= 0) { this.p += 1; return; } }
            }
            this.p += 1;
        }
    }

    /**
     * Move to the first token at bracket depth 0 for which `stop(token, cursor)` is true and leave the cursor on it.
     * Returns that token, or null at the end of the enclosing block / text.
     */
    skipUntil(stop) {
        while (this.p < this.tokens.length) {
            const t = this.tokens[this.p];
            if (stop(t, this)) return t;
            if (t.k === 'op') {
                if (t.v === '(' || t.v === '[' || t.v === '{') { this.skipBalanced(); continue; }
                if (t.v === ')' || t.v === ']' || t.v === '}') return null;
            }
            this.p += 1;
        }
        return null;
    }
}
