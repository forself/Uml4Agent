/**
 * parse-script.js — class, interface and enum declarations of a TypeScript or JavaScript module.
 *
 * Same contract as parse-clike.js (declarations only, bodies skipped by bracket matching, offsets kept, never
 * throws or loops). What differs is the grammar: names come before types (`name: Type`), semicolons are optional,
 * and a type can be almost any expression — so types are scanned rather than parsed (scanType), and the end of an
 * initialiser without a semicolon is found the way the language itself does it (a line break after a complete
 * expression, followed by something that cannot continue it).
 *
 * JavaScript has no type declarations; types and intent come from JSDoc where it is written (@type, @param,
 * @returns, @private / @protected, @abstract, @interface, @implements) and from `this.x = …` in the constructor.
 * The enum idiom `const Name = Object.freeze({ A: 'A', … })` is read as an enumeration.
 *
 * Neither language can declare a class inside a class. Nesting is written after the outer type instead and read
 * back as nesting here: a TypeScript `namespace Outer { … }` that merges with a type `Outer` of the same file, and
 * `Outer.Inner = class … { }` / `Outer.Inner = Object.freeze({ … })`.
 *
 * Output: see ParsedType / ParsedMember in parse-clike.js. Members here also carry
 *   optional   `name?:`                       ret { text, s, e }   the `: Type` after a parameter list
 *   accessor   'get' | 'set' | null            implicit            found in the constructor body, not declared
 *   params[].access   parameter-property modifiers (`constructor(private x: number)`)
 *   expression (of a type)   it is the value of something: `const Name = class … { }`
 * and literals carry `value`: 'str' | 'num' | 'other' | null — what kind of value the constant has. In a ParamItem
 * the type range covers the type alone (not its colon), `words` are the parameter-property modifiers.
 */
import { tokenize, Cursor } from './tokenizer.js';
import { normalizeType, splitTop, simpleName } from './types.js';
import { isSimpleValue } from './parse-clike.js';

const MEMBER_MODS = new Set(['public', 'private', 'protected', 'static', 'abstract', 'override', 'readonly', 'declare', 'accessor', 'async']);
const PARAM_ACCESS = new Set(['public', 'private', 'protected', 'readonly', 'override']);
const TYPE_PREFIX = new Set(['readonly', 'keyof', 'typeof', 'unique', 'infer', 'new', 'abstract', 'asserts']);
const CONTINUES_EXPRESSION = new Set(['new', 'typeof', 'void', 'delete', 'in', 'of', 'instanceof', 'as', 'satisfies', 'await', 'yield', 'extends', 'return']);
const BINARY_WORDS = new Set(['in', 'instanceof', 'as', 'satisfies']);

const isOp = (t, v) => !!t && t.k === 'op' && t.v === v;
const leadOf = (token) => (token.lead >= 0 ? token.lead : token.s);

function unquote(text) {
    const s = String(text);
    return s.length >= 2 ? s.slice(1, -1) : s;
}

const skipDecorators = (c) => { while (c.is('@')) skipDecorator(c); };

function skipDecorator(c) {
    c.p += 1;                                                              // @
    if (c.is('(')) { c.skipBalanced(); return; }
    while (c.isId()) {
        c.p += 1;
        if (c.is('.') && c.isId(1)) { c.p += 1; continue; }
        break;
    }
    if (c.is('(')) c.skipBalanced();
}

/** Move past a type expression. Stops before anything that cannot belong to it (`=`, `,`, `)`, `;`, a body). */
export function scanType(c) {
    let conditional = 0;
    if (c.is('|') || c.is('&')) c.p += 1;
    for (;;) {
        while (c.isId() && TYPE_PREFIX.has(c.peek().v)) {
            const next = c.peek(1);
            if (!next || next.nl || (next.k === 'op' && !'([{<'.includes(next.v))) break;   // a type that is merely named like a prefix
            c.p += 1;
        }
        const t = c.peek();
        if (!t) return;
        if (isOp(t, '(')) {
            c.skipBalanced();
            if (c.isArrow()) { c.p += 2; continue; }                       // function type: the result type follows
        } else if (isOp(t, '{') || isOp(t, '[')) {
            c.skipBalanced();
        } else if (isOp(t, '<')) {
            c.skipAngles();                                                // generic function type
            continue;
        } else if (t.k === 'str' || t.k === 'num') {
            c.p += 1;
        } else if (isOp(t, '-') && c.peek(1)?.k === 'num') {
            c.p += 2;
        } else if (t.k === 'id') {
            c.p += 1;
            while (c.is('.') && c.isId(1)) c.p += 2;
            if (c.is('<')) c.skipAngles();
            if (c.is('is') && !c.peek().nl && (c.isId(1) || c.is('(', 1) || c.is('{', 1))) { c.p += 1; continue; }   // x is T
        } else {
            return;
        }
        while (c.is('[') && !c.peek().nl) c.skipBalanced();                // T[] and T['key']
        if (c.is('|') || c.is('&')) { c.p += 1; continue; }
        if (c.is('extends') && !c.peek().nl) { conditional += 1; c.p += 1; continue; }
        if (conditional && c.is('?')) { c.p += 1; continue; }
        if (conditional && c.is(':')) { conditional -= 1; c.p += 1; continue; }
        return;
    }
}

/** Move past the expression after `=` in a class body, with or without a closing semicolon. */
function skipInitializer(c) {
    let prev = c.peek(-1);
    while (!c.eof) {
        const t = c.peek();
        if (t.k === 'op') {
            if (t.v === ';' || t.v === '}' || t.v === ')' || t.v === ']') return;
            if (t.v === '(' || t.v === '[' || t.v === '{') { c.skipBalanced(); prev = c.peek(-1); continue; }
        }
        if (t.nl && prev) {
            const complete = prev.k === 'num' || prev.k === 'str' || (prev.k === 'id' && !CONTINUES_EXPRESSION.has(prev.v))
                || (prev.k === 'op' && (prev.v === ')' || prev.v === ']' || prev.v === '}'));
            const starts = (t.k === 'id' && !BINARY_WORDS.has(t.v)) || t.k === 'num' || (t.k === 'str' && !t.v.startsWith('`'))
                || (t.k === 'op' && (t.v === '@' || t.v === '*'));
            if (complete && starts) return;
        }
        prev = t;
        c.p += 1;
    }
}

/** A heritage entry: `Base`, `ns.Base<T>`, `mixin(A, B)`. */
function readHeritage(c) {
    const s = c.offset();
    const from = c.p;
    if (c.is('(')) c.skipBalanced();
    else if (c.isId()) {
        c.p += 1;
        while (c.is('.') && c.isId(1)) c.p += 2;
    } else return null;
    if (c.is('<')) c.skipAngles();
    if (c.is('(')) c.skipBalanced();
    const text = normalizeType(c.join(from));
    return { text, name: simpleName(text), raw: c.slice(s, c.lastEnd) };
}

function readHeritageList(c, out) {
    for (;;) {
        const entry = readHeritage(c);
        if (!entry) break;
        out.push(entry);
        if (!c.eat(',')) break;
    }
}

/** Over a default value, up to the next parameter: the comma in `new Map<string, number>()` does not end it. */
function skipDefault(c, to) {
    while (c.p < to && !c.is(',')) {
        if (c.is('(') || c.is('[') || c.is('{')) { c.skipBalanced(); continue; }
        if (c.is('new') && c.isId(1)) {
            c.p += 2;
            while (c.is('.') && c.isId(1)) c.p += 2;
            if (c.is('<')) c.skipAngles();
            continue;
        }
        c.p += 1;
    }
}

/** { params, items } between two token indices; `items` also lists what is no parameter to a diagram (`{ a, b }`, `this`). */
function parseParams(ctx, from, to) {
    const { c } = ctx;
    const saved = c.p;
    const params = [];
    const items = [];
    c.p = from;
    while (c.p < to) {
        const before = c.p;
        const item = { name: '', s: c.offset(), e: 0, type: null, nameRange: null, mark: null, words: [], rest: false, dims: false, hasDefault: false, plain: true };
        if (c.is('@')) { skipDecorators(c); item.plain = false; }
        while (c.p < to && c.isId() && PARAM_ACCESS.has(c.peek().v) && (c.isId(1) || c.is('{', 1) || c.is('[', 1) || c.is('@', 1))) {
            const t = c.peek();
            item.words.push({ v: t.v, s: t.s, e: t.e });
            item.plain = false;
            c.p += 1;
            skipDecorators(c);
        }
        if (c.is('.') && c.is('.', 1) && c.is('.', 2)) { item.rest = true; item.plain = false; c.p += 3; }
        if (c.p < to && c.isId()) {
            const t = c.peek();
            item.name = t.v;
            item.nameRange = { s: t.s, e: t.e };
            c.p += 1;
        } else if (c.p < to && (c.is('{') || c.is('['))) c.skipBalanced();
        if (c.p < to && c.is('?')) { item.mark = { s: c.peek().s, e: c.peek().e }; c.p += 1; }
        let typeText = '';
        if (c.p < to && c.is(':')) {
            c.p += 1;
            const at = c.p;
            const s = c.offset();
            scanType(c);
            typeText = normalizeType(c.join(at));
            item.type = { s, e: c.lastEnd };
        }
        let value = null;
        if (c.p < to && c.is('=') && !c.isArrow()) {
            c.p += 1;
            const at = c.p;
            const s = c.offset();
            skipDefault(c, to);
            value = c.slice(s, c.lastEnd).trim();
            item.hasDefault = true;
            if (!isSimpleValue(c.tokens.slice(at, c.p))) item.plain = false;
        }
        const read = c.p;
        while (c.p < to && !c.is(',')) { if (c.is('(') || c.is('[') || c.is('{')) c.skipBalanced(); else c.p += 1; }
        if (item.name === 'this') { item.name = ''; item.receiver = true; }   // the type of `this`, not a parameter
        if (c.p > read || !item.name || !c.clean(before, c.p)) item.plain = false;
        if (c.p > before) { item.e = c.lastEnd; items.push(item); }
        if (item.name) params.push({ name: item.name, typeText, mods: [], access: item.words.map((w) => w.v), default: value, rest: item.rest, optional: !!item.mark, item });
        if (c.p < to) c.p += 1;
        if (c.p === before) c.p += 1;
    }
    c.p = saved;
    return { params, items };
}

/** What `this.name = value` in a JavaScript constructor declares. */
function constructorFields(c, open, close) {
    const out = [];
    const seen = new Set();
    for (let i = open + 1; i < close - 3; i += 1) {
        const t = c.tokens[i];
        if (t.k !== 'id' || t.v !== 'this' || !isOp(c.tokens[i + 1], '.')) continue;
        const name = c.tokens[i + 2];
        const eq = c.tokens[i + 3];
        const after = c.tokens[i + 4];
        if (!name || name.k !== 'id' || !isOp(eq, '=') || !after) continue;
        if (after.k === 'op' && (after.v === '=' || after.v === '>') && after.s === eq.e) continue;   // == / =>
        if (isOp(c.tokens[i - 1], '.')) continue;
        if (seen.has(name.v)) continue;
        seen.add(name.v);
        let j = i + 4;
        let depth = 0;
        while (j < close) {
            const x = c.tokens[j];
            if (x.k === 'op') {
                if (x.v === '(' || x.v === '[' || x.v === '{') depth += 1;
                else if (x.v === ')' || x.v === ']' || x.v === '}') { if (depth === 0) break; depth -= 1; }
                else if (x.v === ';' && depth === 0) break;
            }
            if (x.nl && depth === 0 && j > i + 4) break;
            j += 1;
        }
        out.push({ name: name.v, doc: t.doc, init: c.slice(after.s, c.tokens[j - 1].e).trim() });
    }
    return out;
}

function newMember(start, doc, declStart) {
    return {
        kind: 'field', name: '', mods: [], typeText: '', type: null, params: [], paramsRange: null, paramItems: [], hasBody: false, init: null,
        accessors: null, accessor: null, optional: false, ret: null, shared: false, implicit: false, doc,
        range: { start, declStart, modsEnd: declStart, nameEnd: 0, afterName: 0, afterParams: -1, bodyStart: -1, end: 0 },
    };
}

function parseMember(ctx, type, inInterface) {
    const { c } = ctx;
    const first = c.peek();
    const start = leadOf(first);
    skipDecorators(c);
    const member = newMember(start, first.doc, c.offset());
    const range = member.range;
    for (;;) {
        if (member.mods.length) skipDecorators(c);
        const t = c.peek();
        if (!t || t.k !== 'id' || !MEMBER_MODS.has(t.v)) break;
        const next = c.peek(1);
        if (!next || (next.k === 'op' && '(=:;?!},<'.includes(next.v))) break;   // a member that is merely named like a modifier
        member.mods.push({ v: t.v, s: t.s, e: t.e });
        c.p += 1;
    }
    range.modsEnd = c.offset();
    if (c.is('{') && member.mods.some((m) => m.v === 'static')) { c.skipBalanced(); return; }      // static initialisation block

    const end = () => { if (!c.eat(';') && inInterface) c.eat(','); range.end = c.lastEnd; };

    // members without a plain name — call / construct / index signatures, computed names — are stepped over
    const unnamed = () => {
        if (c.is('new')) c.p += 1;
        if (c.is('<')) c.skipAngles();
        if (c.is('(') || c.is('[')) c.skipBalanced();
        c.eat('?');
        if (c.is('<')) c.skipAngles();
        if (c.is('(')) c.skipBalanced();
        if (c.is(':')) { c.p += 1; scanType(c); }
        if (c.is('=') && !c.isArrow()) { c.p += 1; skipInitializer(c); }
        if (c.is('{')) c.skipBalanced();
        end();
    };
    if (c.is('*')) c.p += 1;                                               // generator method
    if (c.is('(') || c.is('<') || c.is('[') || (c.is('new') && (c.is('(', 1) || c.is('<', 1)))) { unnamed(); return; }

    const nameStarts = (t) => !!t && (t.k === 'id' || t.k === 'str' || t.k === 'num' || isOp(t, '['));
    if ((c.is('get') || c.is('set')) && nameStarts(c.peek(1)) && !c.peek(1).nl) { member.accessor = c.peek().v; c.p += 1; }
    if (c.is('*')) c.p += 1;
    if (c.is('[')) { unnamed(); return; }
    const nameTok = c.peek();
    if (!nameTok || isOp(nameTok, '}')) return;
    if (nameTok.k === 'id' || nameTok.k === 'num') member.name = nameTok.v;
    else if (nameTok.k === 'str') member.name = unquote(nameTok.v);
    else { c.p += 1; return; }
    c.p += 1;
    range.nameEnd = nameTok.e;
    if ((c.is('?') || c.is('!')) && !c.peek().nl) { member.optional = c.is('?'); c.p += 1; }
    range.afterName = c.lastEnd;
    if (c.is('<')) c.skipAngles();

    if (c.is('(')) {
        const open = c.p;
        c.skipBalanced();
        const close = c.p - 1;
        member.kind = member.name === 'constructor' ? 'constructor' : 'method';
        const list = parseParams(ctx, open + 1, close);
        member.params = list.params;
        member.paramItems = list.items;
        member.paramsRange = { s: c.tokens[open].e, e: c.tokens[close].s };
        range.afterParams = c.lastEnd;
        if (c.is(':')) {
            const colon = c.offset();
            c.p += 1;
            const from = c.p;
            scanType(c);
            member.typeText = normalizeType(c.join(from));
            member.ret = { s: colon, e: c.lastEnd };
        }
        range.bodyStart = c.offset();
        if (c.is('{')) {
            const bodyOpen = c.p;
            c.skipBalanced();
            member.hasBody = true;
            if (member.kind === 'constructor' && ctx.dialect === 'javascript') {
                for (const field of constructorFields(c, bodyOpen, c.p - 1)) {
                    const implicit = newMember(-1, field.doc, -1);
                    Object.assign(implicit, { name: field.name, init: field.init, implicit: true });
                    type.members.push(implicit);
                }
            }
        }
        end();
        if (member.accessor) member.kind = 'accessor';
        type.members.push(member);
        return;
    }

    if (c.is(':')) {
        const colon = c.offset();
        c.p += 1;
        const from = c.p;
        scanType(c);
        member.typeText = normalizeType(c.join(from));
        member.type = { s: colon, e: c.lastEnd };
    }
    if (c.is('=') && !c.isArrow()) {
        c.p += 1;
        const s = c.offset();
        skipInitializer(c);
        member.init = c.slice(s, c.lastEnd).trim();
    }
    range.bodyStart = c.offset();
    end();
    type.members.push(member);
}

function parseBody(ctx, type, inInterface) {
    const { c } = ctx;
    while (!c.eof && !c.is('}')) {
        if (c.eat(';') || c.eat(',')) continue;
        const before = c.p;
        parseMember(ctx, type, inInterface);
        if (c.p === before) c.p += 1;
    }
}

function newType(kind, name, pkg, head) {
    return {
        kind, name, package: pkg, outer: [], mods: head.mods, typeParams: [], extends: [], implements: [], bases: [], components: [],
        members: [], literals: [], nested: [], doc: head.doc,
        range: {
            start: head.start, declStart: head.declStart, modsEnd: head.modsEnd, keywordStart: 0, nameEnd: 0, baseInsert: 0, baseStart: -1, baseEnd: -1,
            bodyOpen: -1, bodyClose: -1, end: 0,
        },
    };
}

function readTypeParams(c, type) {
    if (!c.is('<')) return;
    const s = c.offset();
    c.skipAngles();
    type.typeParams = splitTop(c.slice(s + 1, c.lastEnd - 1), ',').map(normalizeType).filter(Boolean);
}

function parseClassOrInterface(ctx, pkg, head, kind, nameOverride = null) {
    const { c } = ctx;
    const type = newType(kind, nameOverride || '', pkg, head);
    type.expression = nameOverride !== null;
    type.range.keywordStart = c.offset();
    c.p += 1;                                                              // class / interface
    if (c.isId() && !c.is('extends') && !c.is('implements')) {
        if (!type.name) type.name = c.peek().v;
        c.p += 1;
    }
    if (!type.name) { type.name = ctx.defaultName; type.anonymous = true; }
    type.range.nameEnd = c.lastEnd;
    readTypeParams(c, type);
    type.range.baseInsert = c.lastEnd;
    if (c.is('extends')) {
        type.range.baseStart = c.offset();
        c.p += 1;
        readHeritageList(c, type.extends);
        type.range.baseEnd = c.lastEnd;
    }
    if (c.is('implements')) {
        if (type.range.baseStart < 0) type.range.baseStart = c.offset();
        c.p += 1;
        readHeritageList(c, type.implements);
        type.range.baseEnd = c.lastEnd;
    }
    if (!c.is('{')) { type.range.end = c.lastEnd; return type; }
    type.range.bodyOpen = c.offset();
    c.p += 1;
    parseBody(ctx, type, kind === 'interface');
    type.range.bodyClose = c.offset();
    c.eat('}');
    type.range.end = c.lastEnd;
    return type;
}

function parseEnum(ctx, pkg, head) {
    const { c } = ctx;
    const type = newType('enum', '', pkg, head);
    type.range.keywordStart = c.offset();
    c.p += 1;
    type.name = c.peek().v;
    c.p += 1;
    type.range.nameEnd = c.lastEnd;
    type.range.baseInsert = c.lastEnd;
    if (!c.is('{')) { type.range.end = c.lastEnd; return type; }
    type.range.bodyOpen = c.offset();
    c.p += 1;
    while (!c.eof && !c.is('}')) {
        const before = c.p;
        const t = c.peek();
        if (t.k === 'id' || t.k === 'str') {
            c.p += 1;
            let value = null;
            if (c.is('=')) {
                c.p += 1;
                const from = c.p;
                c.skipUntil((x) => isOp(x, ','));
                const k = c.p - from === 1 ? c.tokens[from].k : '';
                value = k === 'str' || k === 'num' ? k : 'other';
            }
            type.literals.push({ name: t.k === 'str' ? unquote(t.v) : t.v, s: t.s, e: c.lastEnd, value });
        }
        c.eat(',');
        if (c.p === before) c.p += 1;
    }
    type.range.bodyClose = c.offset();
    c.eat('}');
    type.range.end = c.lastEnd;
    return type;
}

/** `const Name = Object.freeze({ A: 'A', B: 2 })` — every value a plain literal — read as an enumeration. */
function parseFrozenEnum(ctx, pkg, head, nameTok, open) {
    const { c } = ctx;
    const type = newType('enum', nameTok.v, pkg, head);
    type.frozen = true;
    type.range.keywordStart = c.offset();
    type.range.nameEnd = nameTok.e;
    type.range.baseInsert = nameTok.e;
    type.range.bodyOpen = c.tokens[open].s;
    let i = open + 1;
    for (;;) {
        const key = c.tokens[i];
        if (isOp(key, '}')) break;
        const value = c.tokens[i + 2];
        const after = c.tokens[i + 3];
        if (!key || !(key.k === 'id' || key.k === 'str') || !isOp(c.tokens[i + 1], ':') || !value || !(value.k === 'str' || value.k === 'num')) return null;
        type.literals.push({ name: key.k === 'str' ? unquote(key.v) : key.v, s: key.s, e: value.e, value: value.k });
        if (isOp(after, ',')) { i += 4; continue; }
        if (isOp(after, '}')) { i += 3; break; }
        return null;
    }
    if (!type.literals.length && !/@enum\b/.test(head.doc || '')) return null;   // an empty object says nothing by itself
    type.range.bodyClose = c.tokens[i].s;
    c.p = i + 1;
    c.eat(')');
    c.eat(';');
    type.range.end = c.lastEnd;
    return type;
}

function parseScope(ctx, pkg, closing, outer = []) {
    const { c } = ctx;
    const ts = ctx.dialect === 'typescript';
    const declare = (type, nesting = outer) => { type.outer = [...nesting]; ctx.types.push(type); };
    const pathOf = (type) => [...type.outer, type.name].join('.');
    while (!c.eof) {
        if (c.is('}')) { if (closing) return; c.p += 1; continue; }
        const first = c.peek();
        const mark = c.p;
        const start = leadOf(first);
        skipDecorators(c);
        const declStart = c.offset();
        const mods = [];
        while (c.isId() && ['export', 'default', 'declare', 'abstract'].includes(c.peek().v) && (c.isId(1) || c.is('@', 1)) && !c.peek(1).nl) {
            mods.push({ v: c.peek().v, s: c.peek().s, e: c.peek().e });
            c.p += 1;
            skipDecorators(c);                                            // export @Entity() class …
        }
        const head = { start, doc: first.doc, declStart, mods, modsEnd: c.offset() };
        const prev = c.peek(-1);
        const afterDot = isOp(prev, '.') && !mods.length;
        const next = c.peek(1);
        const following = c.peek(2);

        if (c.is('class') && !afterDot && (c.isId(1) || c.is('{', 1))) {
            // an unnamed class is a declaration only as the default export; elsewhere it is an expression
            const type = parseClassOrInterface(ctx, pkg, head, 'class');
            if (!type.anonymous || mods.some((m) => m.v === 'default')) declare(type);
            continue;
        }
        if (ts && c.is('interface') && !afterDot && c.isId(1) && !!following && (isOp(following, '{') || isOp(following, '<') || following.v === 'extends')) {
            declare(parseClassOrInterface(ctx, pkg, head, 'interface'));
            continue;
        }
        if (ts && c.is('const') && c.is('enum', 1) && c.isId(2)) { c.p += 1; declare(parseEnum(ctx, pkg, head)); continue; }
        if (ts && c.is('enum') && !afterDot && c.isId(1) && isOp(following, '{')) { declare(parseEnum(ctx, pkg, head)); continue; }
        if (ts && (c.is('namespace') || c.is('module')) && !afterDot && c.isId(1)) {
            let k = 1;
            let name = c.peek(1).v;
            while (c.is('.', k + 1) && c.isId(k + 2)) { name += `.${c.peek(k + 2).v}`; k += 2; }
            if (c.is('{', k + 1)) {
                c.p += k + 2;
                // a namespace named like a type of this scope merges with it: what it holds is nested in that type
                const nesting = [...outer, ...name.split('.')];
                const merges = ctx.types.some((t) => t.package === pkg && pathOf(t) === nesting.join('.'));
                if (merges) parseScope(ctx, pkg, true, nesting);
                else parseScope(ctx, pkg ? `${pkg}.${name}` : name, true, outer);
                c.eat('}');
                continue;
            }
        }
        // Outer.Inner = class … { }  /  Outer.Inner = Object.freeze({ … })
        if (c.isId() && c.is('.', 1) && c.isId(2) && !afterDot) {
            const path = [c.peek().v];
            let k = 1;
            while (c.is('.', k) && c.isId(k + 1)) { path.push(c.peek(k + 1).v); k += 2; }
            const nesting = path.slice(0, -1);
            if (c.is('=', k) && !c.isArrow(k) && ctx.types.some((t) => t.package === pkg && pathOf(t) === nesting.join('.'))) {
                const nameTok = c.peek(k - 1);
                if (c.is('class', k + 1)) {
                    c.p += k + 1;
                    declare(parseClassOrInterface(ctx, pkg, head, 'class', nameTok.v), nesting);
                    c.eat(';');
                    continue;
                }
                if (c.is('Object', k + 1) && c.is('.', k + 2) && c.is('freeze', k + 3) && c.is('(', k + 4) && c.is('{', k + 5)) {
                    const type = parseFrozenEnum(ctx, pkg, head, nameTok, c.p + k + 5);
                    if (type) { declare(type, nesting); continue; }
                }
            }
        }
        if ((c.is('const') || c.is('let') || c.is('var')) && next && next.k === 'id' && isOp(following, '=')) {
            if (c.is('class', 3)) {
                const nameTok = next;
                c.p += 3;
                declare(parseClassOrInterface(ctx, pkg, head, 'class', nameTok.v));
                continue;
            }
            if (c.is('Object', 3) && c.is('.', 4) && c.is('freeze', 5) && c.is('(', 6) && c.is('{', 7)) {
                const type = parseFrozenEnum(ctx, pkg, head, next, c.p + 7);
                if (type) { declare(type); continue; }
            }
        }
        // anything else: step over one token, or over a whole bracketed group (function bodies, object literals …)
        c.p = mark;
        if (c.is('(') || c.is('[') || c.is('{')) c.skipBalanced(); else c.p += 1;
    }
}

function defaultTypeName(path) {
    const base = String(path || '').split(/[\\/]/).pop().replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{Nd}_$]+/gu, ' ').trim();
    const name = base.split(' ').filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join('');
    return name || 'Default';
}

/**
 * @param {string} source
 * @param {{ dialect: 'typescript'|'javascript', path?: string }} options
 * @returns {{ path: string, dialect: string, package: string, types: object[], tokens: object[] }}
 */
export function parseScript(source, { dialect, path = '' } = {}) {
    const text = String(source ?? '');
    const c = new Cursor(text, tokenize(text, dialect));
    const ctx = { c, dialect, types: [], defaultName: defaultTypeName(path) };
    parseScope(ctx, '', false);
    return { path, dialect, package: '', types: ctx.types, tokens: c.tokens };
}
