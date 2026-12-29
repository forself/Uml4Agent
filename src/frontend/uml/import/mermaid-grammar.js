/**
 * mermaid-grammar.js — the grammars of Mermaid → railroad diagrams (the IR of common.js). Pure, no DOM.
 *
 *   railroad-ebnf   name = "a" | b { c } ;      the notation of our own definitions: taken over as it is written
 *   railroad-abnf   name = "a" / 1*b [c]        (RFC 5234) a ; begins a comment, `=/` adds to a rule
 *   railroad-peg    name <- "a" / !b c* ;       what a look ahead asks for is said in words
 *   railroad        name = choice(terminal("a"), nonterminal("b")) ;
 *
 * Every rule becomes the EBNF text of its definition (layout/charts/railroad-parse.js). A rule ends at its mark or where
 * the next one begins. One that cannot be read is reported and keeps its text: as it stands (EBNF), else as words.
 * The text is split into words once, from left to right; brackets may be DEPTH deep.
 */
import { parseDefinition, definitionText, marked } from '../layout/charts/railroad-parse.js';
import { nameOf, unquote, remembered } from './common.js';

const DEPTH = 60;
const LONGEST = 4000;                                        // of a definition
const COPIES = 5;                                            // `3*4A` is written out as A A A [ A ] up to this many …
const ROOM = 400;                                            // … characters in all: copies of copies soon fill any page
const LANGUAGES = {
    ebnf: { arrows: ['::=', ':=', '='], comments: [['(*', '*)'], ['/*', '*/']], words: /[\p{L}\p{N}_]/u },
    abnf: { arrows: ['=/', '='], comments: [[';', '\n']], words: /[A-Za-z]/ },
    peg: { arrows: ['<-', '←', '='], comments: [['#', '\n']], words: /[\p{L}_]/u, escapes: true },
    railroad: { arrows: ['::=', ':=', '='], comments: [['/*', '*/'], ['//', '\n']], words: /[\p{L}_]/u, escapes: true },
};
const IN_WORD = /[\p{L}\p{N}_-]/u;
const MARKS = ['?', '*', '+'];
const ANY = 'any character';

/** The words of a text: [{ t: 'word' | 'text' | 'said' | 'arrow' | 'number' | 'code' | 'class' | 'bad' | a sign, v, at, end }]. */
function wordsOf(source, language) {
    const { arrows, words, escapes } = LANGUAGES[language];
    const comments = LANGUAGES[language].comments.map(([open, close]) => ({ open, close, end: remembered((from) => source.indexOf(close, from)) }));
    const out = [];
    let at = 0;
    /** The end of what begins here and is closed by `mark` on the same line; -1 = it is not. */
    const closing = (mark) => {
        for (let i = at + 1; i < source.length && source[i] !== '\n'; i += 1) {
            if (escapes && source[i] === '\\') i += 1;
            else if (source[i] === mark) return i + 1;
        }
        return -1;
    };
    const endOfLine = () => { const end = source.indexOf('\n', at); return end < 0 ? source.length : end; };
    const push = (t, end, v = source.slice(at, end)) => { out.push({ t, v, at, end }); at = end; };
    /** Something between marks, without them; to the end of the line when the mark behind it is missing. */
    const between = (t, mark) => { const end = closing(mark); if (end < 0) push('bad', endOfLine()); else push(t, end, source.slice(at + 1, end - 1)); };
    while (at < source.length) {
        const c = source[at];
        if (/\s/.test(c)) { at += 1; continue; }
        const comment = comments.find(({ open }) => source.startsWith(open, at));
        if (comment) { const end = comment.end(at + comment.open.length); at = end < 0 ? endOfLine() : end + comment.close.length; continue; }
        const arrow = arrows.find((sign) => source.startsWith(sign, at));
        if (arrow) push('arrow', at + arrow.length);
        else if (c === '"' || c === "'") between('text', c);
        else if (language !== 'peg' && c === '<') between('said', '>');
        // (directly behind an item a ? is the mark for "or nothing")
        else if (language === 'ebnf' && c === '?' && /[\s,|([{]/.test(source[at - 1] ?? ' ')) between('said', '?');
        else if (language === 'peg' && c === '[') between('class', ']');
        else if (language === 'abnf' && c === '%') {
            let end = at + 2;
            while (end < source.length && /[0-9A-Za-z.-]/.test(source[end])) end += 1;
            if (/[sSiI]/.test(source[at + 1] ?? '') && source[at + 2] === '"') at += 2; else push('code', end);
        } else if (words.test(c)) {
            let end = at + 1;
            while (end < source.length && IN_WORD.test(source[end])) end += 1;
            push('word', end);
        } else if (/\d/.test(c)) {
            let end = at + 1;
            while (end < source.length && /\d/.test(source[end])) end += 1;
            push('number', end);
        } else push(c, at + 1);
    }
    return out;
}

/* ───────────────────────── the languages → trees of railroad-parse.js ───────────────────────── */

/** One after the other, one of them: what is of the same kind in it needs no brackets of its own. */
const sequenceOf = (items) => (items.length === 1 ? items[0] : { type: 'seq', items: items.flatMap((item) => (item.type === 'seq' ? item.items : [item])) });
const choiceOf = (options) => (options.length === 1 ? options[0] : { type: 'choice', options: options.flatMap((option) => (option.type === 'choice' ? option.options : [option])) });
const said = (text) => ({ type: 'special', text });
const inWords = (node) => definitionText(node, true);

/** A character by its number: itself when it can be seen. */
const signOf = (code) => (code > 0x20 && code <= 0x10FFFF && !(code >= 0x7F && code <= 0xA0) && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : null);
const nameOfSign = (code) => signOf(code) ?? `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;

/** `%x41`, `%x41.42` → what is written there; `%x30-39` → 0–9. */
function codeOf(text) {
    const base = { x: '0x', d: '', b: '0b' }[text[1]?.toLowerCase()];
    const parts = text.slice(2).split(/[.-]/).map((digits) => (digits ? Number(base + digits) : NaN));
    if (base === undefined || !parts.every((code) => code <= 0x10FFFF)) return null;
    if (text.includes('-')) return parts.length === 2 ? said(parts.map(nameOfSign).join(' – ')) : null;
    return parts.every((code) => signOf(code)) ? { type: 'terminal', text: parts.map(signOf).join('') } : said(parts.map(nameOfSign).join(' '));
}

/** `least` to `most` (Infinity: any number) of an item: written out while that can be read, else in words. */
function timesOf(item, least, most) {
    const endless = most === Infinity;
    if (endless && least < 2) return { type: 'many', item, from: least };
    const copies = endless ? least : most;
    if (copies > 1) {
        const text = inWords(item);
        if (copies > COPIES || copies * text.length > ROOM) return said(`${least === most ? most : endless ? `at least ${least}` : `${least} to ${most}`} times: ${text}`);
    }
    return sequenceOf(endless ? [...Array(least - 1).fill(item), { type: 'many', item, from: 1 }] : [...Array(least).fill(item), ...Array(most - least).fill({ type: 'opt', item })]);
}

/** An item at least once, with something between one and the next. */
function listOf(item, apart) {
    const [text, between] = [inWords(item), inWords(apart)];
    if (2 * text.length + between.length > ROOM) return said(`at least once: ${text}, between two of them: ${between}`);
    return sequenceOf([item, { type: 'many', item: sequenceOf([apart, item]), from: 0 }]);
}

/** Reads the expression that begins at words[at]; throws { at } where it cannot go on. */
function readExpression(words, start, language) {
    let at = start;
    let depth = 0;
    const word = (ahead = 0) => words[at + ahead] ?? { t: 'end', v: '' };
    const fail = (where = at) => { throw Object.assign(new Error('grammar'), { at: where }); };
    const ended = () => word().t === 'end' || word().t === ';' || (['word', 'said'].includes(word().t) && word(1).t === 'arrow');
    /** What stands in the bracket at words[at]. One that is never closed is the mistake itself. */
    const inside = (read, close) => {
        const open = at;
        if (depth >= DEPTH) fail();
        depth += 1;
        at += 1;
        const node = read();
        if (word().t !== close) fail(ended() ? open : at);
        depth -= 1;
        at += 1;
        return node;
    };

    const choice = () => {
        const options = [sequence()];
        while (word().t === '/') { at += 1; options.push(sequence()); }
        return choiceOf(options);
    };
    const sequence = () => {
        const items = [];
        while (!ended() && !['/', ')', ']'].includes(word().t)) items.push(language === 'abnf' ? repetition() : prefixed());
        return sequenceOf(items);
    };
    const number = () => { if (word().t !== 'number') return null; at += 1; return Number(words[at - 1].v); };
    const repetition = () => {
        const from = at;
        const least = number();
        const range = word().t === '*';
        if (range) at += 1;
        const most = range ? number() : least;
        if (least === null && !range) return primary();
        if (most !== null && most < least) fail(from);
        return timesOf(primary(), least ?? 0, most ?? Infinity);
    };
    const prefixed = () => {
        const sign = word().t;
        if (sign !== '&' && sign !== '!') return suffixed();
        at += 1;
        const ahead = suffixed();
        if (sign === '!' && word().t === '.' && !MARKS.includes(word(1).t)) { at += 1; return { type: 'except', item: said(ANY), but: ahead }; }        // !'"' . = all but a "
        return said(`${sign === '&' ? '' : 'not '}followed by ${inWords(ahead)}`);
    };
    const suffixed = () => {
        let node = primary();
        for (; MARKS.includes(word().t); at += 1) node = marked(node, word().t);
        return node;
    };
    const primary = () => {
        const { t, v } = word();
        if (t === '(') return inside(choice, ')');
        if (t === '[') return { type: 'opt', item: inside(choice, ']') };
        const node = t === 'word' && !ended() ? { type: 'name', text: v } : t === 'text' ? { type: 'terminal', text: v.replace(/\\(["'\\])/g, '$1') } : t === 'said' ? said(v)
            : t === 'class' ? said(`[${v}]`) : t === 'code' ? codeOf(v) : t === '.' && language === 'peg' ? said(ANY) : null;
        if (!node) fail();
        at += 1;
        return node;
    };

    /** terminal("a"), sequence(a, b), oneOrMore(a, what stands between two) … ; "a" alone is a terminal, a word a rule. */
    const call = () => {
        const { t, v } = word();
        if (t !== 'word' || word(1).t !== '(') return primary();
        const from = at;
        const name = v.toLowerCase().replace(/[-_]/g, '');
        const list = () => { const out = []; while (word().t !== ')') { out.push(call()); if (word().t !== ',') break; at += 1; } return out; };
        at += 1;
        const args = inside(list, ')');
        const text = args.length === 1 && args[0].type === 'terminal' ? args[0].text : null;
        const [item, apart] = args;
        if (text !== null && ['terminal', 'nonterminal', 'special'].includes(name)) return { type: name === 'nonterminal' ? 'name' : name, text };
        if (name === 'sequence') return sequenceOf(args);
        if (name === 'choice' && args.length) return choiceOf(args);
        if (name === 'optional' && args.length === 1) return { type: 'opt', item };
        if (name === 'oneormore' && item && args.length < 3) return apart ? listOf(item, apart) : { type: 'many', item, from: 1 };
        if (name === 'zeroormore' && item && args.length < 3) return apart ? { type: 'opt', item: listOf(item, apart) } : { type: 'many', item, from: 0 };
        return fail(from);
    };
    const node = language === 'railroad' ? call() : choice();
    return ended() ? node : fail();
}

/* ───────────────────────── the reader ───────────────────────── */

const grammar = (language) => ({ lines, issues }) => {
    const nodes = [];
    const rules = new Map();
    // `title …` stands before the first rule, and may be the name of one itself
    const top = lines.findIndex(({ text }) => /^title\s|=|<-|←/i.test(text));
    const title = /^title\s+(\S.*)$/i.exec(lines[top]?.text ?? '')?.[1] ?? '';
    const titled = title !== '' && !/^(::=|:=|=|<-|←)/.test(title);
    const body = lines.filter((_, i) => !titled || i !== top);
    const source = body.map(({ text }) => text).join('\n');
    const words = wordsOf(source, language);
    let row = 0, passed = 0;
    /** The line of the text a place in `source` is in; asked from left to right. */
    const lineAt = (place) => { while (row < body.length - 1 && place > passed + body[row].text.length) { passed += body[row].text.length + 1; row += 1; } return body[row]?.n ?? 0; };
    const starts = (i) => ['word', 'said'].includes(words[i]?.t) && words[i + 1]?.t === 'arrow';
    const next = (i) => { let to = i; while (to < words.length && words[to].t !== ';' && !starts(to)) to += 1; return to; };
    for (let i = 0; i < words.length;) {
        if (words[i].t === ';') { i += 1; continue; }
        const line = lineAt(words[i].at);
        if (!starts(i)) { const to = Math.max(i + 1, next(i)); issues.add('unparsed', line, source.slice(words[i].at, words[to - 1].end)); i = to; continue; }
        // (a name as it is written: it has to be the one the definitions speak of)
        const [label, arrow] = [words[i].v.trim().slice(0, 512), words[i + 1]];
        const to = next(i + 2);
        const typed = source.slice(arrow.end, words[to]?.at ?? source.length);
        const node = { key: `rule:${words[i].at}`, kinds: ['grammarRule'], props: { name: label, definition: typed.trim() }, line };
        if (language === 'ebnf') {
            const { at } = parseDefinition(typed);
            if (at !== undefined) issues.add('unparsed', lineAt(arrow.end + at), typed.slice(at, at + 160).replace(/\s+/g, ' ').trim());
            nodes.push(node);
        } else {
            let read;
            try { read = readExpression(words, i + 2, language); } catch (error) {
                if (error.at === undefined) throw error;
                const from = words[Math.min(error.at, to - 1)].at;
                issues.add('unparsed', lineAt(from), source.slice(from, words[to - 1].end));
                read = said(node.props.definition.replace(/\s+/g, ' '));
            }
            const before = arrow.v === '=/' ? rules.get(label.toLowerCase()) : null;
            if (before) before.options.push(read);
            else { nodes.push(node); rules.set(label.toLowerCase(), { node, options: [read] }); }
        }
        i = to;
    }
    for (const { node, options } of rules.values()) node.props.definition = definitionText(choiceOf(options));
    const fits = ({ props, line }) => { const fine = props.definition.length <= LONGEST; if (!fine) issues.add('line-too-long', line, props.name); return fine; };
    return { name: titled ? nameOf(unquote(title)) : '', nodes: nodes.filter(fits), links: [], notes: [] };
};

export const parseEbnf = grammar('ebnf');
export const parseAbnf = grammar('abnf');
export const parsePeg = grammar('peg');
export const parseRailroad = grammar('railroad');
