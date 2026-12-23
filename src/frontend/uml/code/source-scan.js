/**
 * source-scan.js — what a write-back has to know about a source file besides its declarations: where text can be put
 * without ending up inside a comment, another member or an `#if` branch, and which names the file already knows.
 *
 *   createLayout(text, tokens, dialect)   → { isPlain, boundary, condition, afterLine, comments, balanced }
 *   scanImports(text, tokens, dialect)    → { imports[], bound, stars, scoped, module, exports, declared, insertAt }
 *   isBalanced(tokens)                    every bracket has its partner
 *   unbalancedAt(tokens, text)            the place where the brackets stop making sense, -1 when they do to the end
 *
 * Everything is decided on the tokens of the file, never on its raw text: an `import` in a comment is no import, and a
 * statement may be spread over any number of lines.
 */

const isOp = (t, v) => !!t && t.k === 'op' && t.v === v;
const isWord = (t, v) => !!t && t.k === 'id' && t.v === v;
const OPEN = { '(': ')', '[': ']', '{': '}' };
const lineEnd = (text, at) => { const nl = text.indexOf('\n', at); return nl < 0 ? text.length : nl + 1; };

/**
 * Offset of what is most likely to blame when the brackets do not match: a literal without an end, else the first `{`
 * whose `}` stands at another indentation, else the bracket that has no partner. -1 when all of them match.
 */
export function unbalancedAt(tokens, text) {
    const indentOf = (t) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', t.s - 1) + 1, t.s))[0];
    const stack = [];
    let suspect = -1;
    const blame = (at) => tokens.find((t) => t.open)?.s ?? (suspect >= 0 ? suspect : at);
    for (const t of tokens) {
        if (t.k !== 'op') continue;
        if (OPEN[t.v]) { stack.push(t); continue; }
        if (t.v !== ')' && t.v !== ']' && t.v !== '}') continue;
        const open = stack.pop();
        if (!open || OPEN[open.v] !== t.v) return blame((open || t).s);
        if (suspect < 0 && t.v === '}' && t.nl && indentOf(open) !== indentOf(t)) suspect = open.s;
    }
    return stack.length ? blame(stack[stack.length - 1].s) : -1;
}

export const isBalanced = (tokens, text = '') => unbalancedAt(tokens, text) < 0;

/** Comments and preprocessor lines between two tokens: [{ k: 'line' | 'block' | 'directive', s, e }]. */
export function trivia(text, s, e, dialect) {
    const out = [];
    let i = s;
    while (i < e) {
        if (text[i] === '/' && text[i + 1] === '/') {
            let end = text.indexOf('\n', i);
            if (end < 0 || end > e) end = e;
            out.push({ k: 'line', s: i, e: end });
            i = end;
        } else if (text[i] === '/' && text[i + 1] === '*') {
            let end = text.indexOf('*/', i + 2);
            end = end < 0 || end + 2 > e ? e : end + 2;
            out.push({ k: 'block', s: i, e: end });
            i = end;
        } else if (dialect === 'csharp' && text[i] === '#') {
            let end = text.indexOf('\n', i);
            if (end < 0 || end > e) end = e;
            out.push({ k: 'directive', s: i, e: end });
            i = end;
        } else i += 1;
    }
    return out;
}

/** Questions about places in the text of one file. */
export function createLayout(text, tokens, dialect) {
    /** Index of the first token that starts at or after `at`. */
    const tokenAt = (at) => {
        let lo = 0, hi = tokens.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (tokens[mid].s < at) lo = mid + 1; else hi = mid; }
        return lo;
    };
    const gapStart = (i) => (i > 0 ? tokens[i - 1].e : 0);
    const gapEnd = (i) => (i < tokens.length ? tokens[i].s : text.length);

    // the #if … #endif branches: a place is described by the ones it is in
    const branches = [];
    if (dialect === 'csharp' && text.includes('#')) {
        const open = [];
        for (let i = 0; i <= tokens.length; i += 1) {
            for (const piece of trivia(text, gapStart(i), gapEnd(i), dialect)) {
                if (piece.k !== 'directive') continue;
                const word = /^#[ \t]*([a-z]+)/.exec(text.slice(piece.s, piece.e))?.[1];
                if (word === 'if') open.push(`${piece.s}`);
                else if ((word === 'elif' || word === 'else') && open.length) open[open.length - 1] = `${open[open.length - 1].split('/')[0]}/${piece.s}`;
                else if (word === 'endif') open.pop();
                branches.push({ at: piece.e, key: open.join(' ') });
            }
        }
    }
    const condition = (at) => {
        let key = '';
        for (const branch of branches) { if (branch.at > at) break; key = branch.key; }
        return key;
    };
    const comments = (s, e) => {
        const out = [];
        for (let i = tokenAt(s); i <= tokens.length; i += 1) {
            const from = Math.max(gapStart(i), s), to = Math.min(gapEnd(i), e);
            if (from >= e) break;
            // scanned from the start of the gap, so a place inside a comment does not look like code
            out.push(...trivia(text, gapStart(i), gapEnd(i), dialect).filter((piece) => piece.e > from && piece.s < to));
        }
        return out;
    };
    return {
        tokenAt, condition, comments,
        /** No comment, no directive between the two offsets. */
        isPlain: (s, e) => comments(s, e).length === 0,
        /** The start of the next line after `at`, or after a comment that begins on this one. */
        afterLine(at) {
            let end = lineEnd(text, at);
            for (const piece of comments(at, end)) if (piece.e > end) end = lineEnd(text, piece.e);
            return end;
        },
        /** `at` is between two tokens and in no comment: text put there is read as code of its own. */
        isFree(at) {
            const i = tokenAt(at);
            if (at < gapStart(i) || at > gapEnd(i)) return false;
            return !trivia(text, gapStart(i), gapEnd(i), dialect).some((piece) => at > piece.s && (at < piece.e || (at === piece.e && piece.k !== 'block' && at < text.length)));
        },
    };
}

/* ───────────────────────── imports ───────────────────────── */

const unquote = (t) => t.v.slice(1, -1);

/** Index of the token after the statement that starts at `i` (up to its `;`). */
function afterSemicolon(tokens, i) {
    let k = i;
    while (k < tokens.length && !isOp(tokens[k], ';')) k += 1;
    return Math.min(k + 1, tokens.length);
}

function scanJava(tokens, out) {
    for (let i = 0; i < tokens.length;) {
        if (isWord(tokens[i], 'import') || isWord(tokens[i], 'package')) {
            const end = afterSemicolon(tokens, i);
            const isImport = tokens[i].v === 'import';
            const isStatic = isWord(tokens[i + 1], 'static');
            const parts = tokens.slice(i + 1 + (isStatic ? 1 : 0), end).filter((t) => t.k === 'id' || isOp(t, '*')).map((t) => t.v);
            if (isImport) {
                out.imports.push({ s: tokens[i].s, e: tokens[end - 1].e });
                if (!isStatic) { if (parts[parts.length - 1] === '*') out.stars.add(parts.slice(0, -1).join('.')); else out.bound.set(parts[parts.length - 1], parts.join('.')); }
            } else out.insertAt = { at: tokens[end - 1].e, first: false };
            i = end;
            continue;
        }
        if (tokens[i].k === 'id' && ['class', 'interface', 'enum', 'record', 'public', 'final', 'abstract'].includes(tokens[i].v)) break;
        i += 1;
    }
}

/** Index of the bracket that closes the one at `i`, or the end of the tokens. */
function closerOf(tokens, i) {
    let depth = 0;
    for (let k = i; k < tokens.length; k += 1) {
        if (tokens[k].k !== 'op') continue;
        if (OPEN[tokens[k].v]) depth += 1;
        else if (tokens[k].v === ')' || tokens[k].v === ']' || tokens[k].v === '}') { depth -= 1; if (depth <= 0) return k; }
    }
    return tokens.length;
}

/** `using System;`, `using static A.B;`, `using X = A.B<C>;` — but not `using var file = …;` or `using (…)`, which are statements. */
function isUsingDirective(tokens, from) {
    let k = from;
    while (isWord(tokens[k], 'static') || isWord(tokens[k], 'unsafe')) k += 1;
    if (tokens[k]?.k !== 'id') return false;
    if (isOp(tokens[k + 1], '=')) return true;
    for (k += 1; k < tokens.length; k += 1) {
        if (isOp(tokens[k], '.') || (isOp(tokens[k], ':') && (isOp(tokens[k + 1], ':') || isOp(tokens[k - 1], ':')))) continue;
        if (tokens[k].k === 'id' && tokens[k - 1].k === 'op') continue;
        return isOp(tokens[k], ';');
    }
    return false;
}

function scanCsharp(text, tokens, out, layout) {
    /** The directives at the head of the file or of one `namespace … { }`; nothing behind the first type or statement is one. */
    const head = (start, end, scope) => {
        let i = start;
        while (i < end) {
            const global = isWord(tokens[i], 'global') && isWord(tokens[i + 1], 'using');
            if (global || isWord(tokens[i], 'using')) {
                const from = i + (global ? 2 : 1);
                if (!isUsingDirective(tokens, from)) return i;
                const next = afterSemicolon(tokens, i);
                const isStatic = isWord(tokens[from], 'static');
                const alias = isOp(tokens[from + 1], '=') ? tokens[from].v : null;
                const name = tokens.slice(alias ? from + 2 : from, next).filter((t) => t.k === 'id').map((t) => t.v).join('.');
                const condition = layout.condition(tokens[i].s);
                out.imports.push({ s: tokens[i].s, e: tokens[next - 1].e, condition, scope });
                if (alias) out.bound.set(alias, name);
                else if (!isStatic && !condition) {
                    if (scope) out.scoped.push({ name, ...scope }); else out.stars.add(name);
                    if (global) out.global.add(name);
                }
                i = next;
            } else if (isWord(tokens[i], 'extern') && isWord(tokens[i + 1], 'alias')) {
                i = afterSemicolon(tokens, i);
                if (!scope) out.insertAt = { at: tokens[i - 1].e, first: false };
            } else if (isOp(tokens[i], '[')) i = closerOf(tokens, i) + 1;   // [assembly: …]
            else if (isWord(tokens[i], 'namespace')) {
                let k = i + 1;
                while (k < end && !isOp(tokens[k], '{') && !isOp(tokens[k], ';')) k += 1;
                if (!isOp(tokens[k], '{')) { i = k + 1; continue; }         // namespace A.B; — for the rest of the file
                const close = closerOf(tokens, k);
                head(k + 1, close, { from: tokens[k].e, to: tokens[close]?.s ?? text.length });
                i = close + 1;
            } else if (isOp(tokens[i], ';')) i += 1;
            else return i;
        }
        return i;
    };
    // behind the first type of a level there may be further namespaces with directives of their own
    for (let i = head(0, tokens.length, null); i < tokens.length; i += 1) {
        if (isOp(tokens[i], '{')) i = closerOf(tokens, i);
        else if (isWord(tokens[i], 'namespace')) i = head(i, closerOf(tokens, i) + 1, null) - 1;
    }
    // #define has to stay in front of everything else
    const first = tokens.length ? tokens[0].s : text.length;
    for (const piece of trivia(text, 0, first, 'csharp')) if (piece.k === 'directive' && /^#[ \t]*(define|undef)\b/.test(text.slice(piece.s, piece.e))) out.insertAt = { at: piece.e, first: false };
}

/** `import …` / `export …` / `require(…)`: names, module kind, what the file offers to others. */
function scanScript(text, tokens, out) {
    const commonJs = [];
    let depth = 0;
    for (let i = 0; i < tokens.length;) {
        const t = tokens[i];
        if (t.k === 'op') {
            if (OPEN[t.v]) depth += 1; else if (t.v === ')' || t.v === ']' || t.v === '}') depth -= 1;
            i += 1;
            continue;
        }
        const previous = tokens[i - 1];
        const next = tokens[i + 1];
        const afterDot = isOp(previous, '.');
        if (t.k === 'id' && !afterDot && ((t.v === 'require' && isOp(next, '(')) || (t.v === 'module' && isOp(next, '.')) || (t.v === 'exports' && (isOp(next, '.') || isOp(next, '=') || isOp(next, '['))))) commonJs.push(t);
        if (depth !== 0 || t.k !== 'id' || afterDot) { i += 1; continue; }
        if (t.v === 'import' && next && !isOp(next, '(') && !isOp(next, '.')) {
            let k = i + 1;
            const entry = { s: t.s, e: 0, module: null };
            const typesOnly = isWord(tokens[k], 'type') && !isWord(tokens[k + 1], 'from') && !isOp(tokens[k + 1], ',');
            if (typesOnly) k += 1;
            const names = [];
            while (k < tokens.length && tokens[k].k !== 'str') {
                const x = tokens[k];
                if (isOp(x, '=')) { k += 1; while (k < tokens.length && !isOp(tokens[k], ';') && !tokens[k].nl) k += 1; break; }   // import x = require('…')
                if (isOp(x, '{')) {
                    k += 1;
                    while (k < tokens.length && !isOp(tokens[k], '}')) {
                        const renamed = isWord(tokens[k + 1], 'as');
                        if (isWord(tokens[k], 'type') && tokens[k + 1]?.k === 'id' && !renamed) { out.typeOnly.add((isWord(tokens[k + 2], 'as') ? tokens[k + 3] : tokens[k + 1]).v); k += 1; continue; }
                        if (tokens[k].k === 'id' || tokens[k].k === 'str') { names.push((renamed ? tokens[k + 2] : tokens[k])?.v); k += renamed ? 3 : 1; } else k += 1;
                    }
                } else if (x.k === 'id' && x.v !== 'from' && x.v !== 'as') names.push(x.v);
                k += 1;
            }
            if (tokens[k]?.k === 'str') { entry.module = unquote(tokens[k]); k += 1; }
            if ((isWord(tokens[k], 'with') || isWord(tokens[k], 'assert')) && isOp(tokens[k + 1], '{')) { while (k < tokens.length && !isOp(tokens[k], '}')) k += 1; k += 1; }
            if (isOp(tokens[k], ';')) k += 1;
            k = Math.min(k, tokens.length);
            entry.e = tokens[k - 1].e;
            for (const name of names) if (name) { out.bound.set(name, entry.module || ''); if (typesOnly) out.typeOnly.add(name); }
            out.imports.push(entry);
            out.module = 'es';
            i = Math.max(k, i + 1);
            continue;
        }
        if (t.v === 'export' && next) {
            out.module = 'es';
            if (isOp(next, '{')) {
                let k = i + 2;
                const names = [];
                while (k < tokens.length && !isOp(tokens[k], '}')) {
                    if (isWord(tokens[k], 'type') && tokens[k + 1]?.k === 'id' && tokens[k + 1].v !== 'as') { k += 1; continue; }
                    if (tokens[k].k !== 'id') { k += 1; continue; }
                    const renamed = isWord(tokens[k + 1], 'as');
                    names.push([tokens[k].v, renamed ? tokens[k + 2]?.v : tokens[k].v]);
                    k += renamed ? 3 : 1;
                }
                if (!isWord(tokens[k + 1], 'from')) for (const [name, as] of names) if (!out.exports.has(name)) out.exports.set(name, as);
                i = k + 1;
                continue;
            }
            if (isWord(next, 'default')) {
                const named = tokens.slice(i + 2, i + 5).filter((x) => x.k === 'id' && !['abstract', 'class', 'async', 'function'].includes(x.v))[0];
                const plain = tokens[i + 2]?.k === 'id' && !['abstract', 'class', 'async', 'function', 'interface', 'enum', 'new'].includes(tokens[i + 2].v);
                if (named && (plain ? !tokens[i + 3] || isOp(tokens[i + 3], ';') || tokens[i + 3].nl : true)) out.exports.set(named.v, 'default');
            }
            i += 1;
            continue;
        }
        if (['const', 'let', 'var', 'function', 'class', 'enum', 'interface', 'type', 'namespace'].includes(t.v) && next?.k === 'id') {
            const name = next.v === 'enum' && t.v === 'const' ? tokens[i + 2]?.v : next.v;
            if (name) {
                out.declared.add(name);
                const words = tokens.slice(Math.max(0, i - 4), i);
                const at = words.map((x) => x.v).lastIndexOf('export');
                if (at >= 0 && words.slice(at + 1).every((x) => ['declare', 'abstract', 'async', 'const'].includes(x.v)) && !out.exports.has(name)) out.exports.set(name, name);
            }
        }
        i += 1;
    }
    if (!out.module && commonJs.length) out.module = 'commonjs';
    if (/\.c[jt]s$/i.test(out.path)) out.module = 'commonjs';
    else if (/\.m[jt]s$/i.test(out.path)) out.module = 'es';
    // a first line `#!…`, `// @ts-check` and `/// <reference … />` do nothing further down
    let at = text.startsWith('#!') ? lineEnd(text, 0) : 0;
    for (const piece of trivia(text, at, tokens[0]?.s ?? text.length, 'typescript')) if (piece.k === 'line' && /^\/\/(?:[ \t]*@ts-(?:no)?check\b|\/[ \t]*<)/.test(text.slice(piece.s, piece.e))) at = lineEnd(text, piece.e);
    out.insertAt = { at, first: true };
    // nor does 'use strict' or 'use client' behind an import
    for (let i = 0; tokens[i]?.k === 'str' && /^['"]use [^'"\n]*['"]$/.test(tokens[i].v);) {
        const closed = isOp(tokens[i + 1], ';');
        if (!closed && tokens[i + 1] && !tokens[i + 1].nl) break;           // the beginning of an expression
        i += closed ? 2 : 1;
        out.insertAt = { at: tokens[i - 1].e, first: false };
    }
}

/**
 * @returns {{ path: string, imports: { s, e, scope? }[], bound: Map<string, string>, typeOnly: Set<string>, stars: Set<string>,
 *             scoped: { name, from, to }[], global: Set<string>,
 *             module: 'es'|'commonjs'|'', exports: Map<string, string>, declared: Set<string>, insertAt: { at, first } }}
 *   bound    a name of the file → what it stands for (Java: the qualified name; scripts: the module; C#: an alias)
 *   typeOnly names bound by `import type`: they are gone when the code runs
 *   stars    Java packages imported with `.*`, C# namespaces with a `using` (global: `global using`, good for all files)
 *   scoped   C# namespaces with a `using` inside a `namespace … { }` block: good between those two offsets only
 *   exports  a top-level name of a script → the name others import it by (`default` for the default export)
 *   insertAt where the first import line goes when there is none yet; first: at the very top, a blank line after it
 */
export function scanImports(text, tokens, dialect, layout, path = '') {
    const out = {
        path, imports: [], bound: new Map(), typeOnly: new Set(), stars: new Set(), scoped: [], global: new Set(), module: '', exports: new Map(), declared: new Set(), insertAt: { at: 0, first: true },
    };
    if (dialect === 'java') scanJava(tokens, out);
    else if (dialect === 'csharp') scanCsharp(text, tokens, out, layout);
    else scanScript(text, tokens, out);
    return out;
}
