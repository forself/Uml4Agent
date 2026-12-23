/**
 * parse-clike.js — declarations of a Java or C# source file (no expressions, no statements).
 *
 * The parser reads what a class diagram can show — packages / namespaces, types, their base lists, fields,
 * properties, methods, constructors, enum constants — and steps over everything else by matching brackets.
 * It is not a compiler: source that does not compile may yield nonsense, but never an exception or an endless loop
 * (every loop either consumes a token or stops).
 *
 * Offsets into the source are kept for every piece that a later edit may touch (sync.js splices new text into the
 * original file): see the `range` / `type` / `paramsRange` fields below.
 *
 * ParsedType   { kind: class|interface|enum|struct|record, name, package, outer[], mods[{v,s,e}], typeParams[],
 *                extends[{text,name,raw}], implements[…], bases[…] (C#: undivided base list; `raw` = as written, with
 *                the constructor arguments), components[] (record / primary constructor parameters), members[],
 *                literals[{name,s,e,args,value}] (args: the constant has constructor arguments or a body; value: what is
 *                written behind its `=` in C#, 'num' | 'other' | null), nested[],
 *                doc, range { start, declStart, modsEnd, keywordStart, nameEnd, baseInsert, baseStart, baseEnd,
 *                bodyOpen, bodyClose, end } }
 * ParsedMember { kind: field|property|method|constructor, name, mods[{v,s,e}], typeText, type{s,e}|null,
 *                params[{name,typeText,mods[],default,rest,item}], paramsRange{s,e}|null, paramItems[], hasBody, init,
 *                accessors{get,set,auto,words[{v,s,e}]} (words: the visibility of one accessor, `private set`),
 *                shared (one of several declarators), dims (`int a[]`), explicit (C#: `IFoo.Bar`), doc,
 *                range { start, declStart, modsEnd, nameEnd, afterParams, bodyStart, end } }
 * ParamItem    one entry of the list, also one that is no parameter to a diagram: { name, s, e, type{s,e}|null,
 *                nameRange{s,e}|null, mark{s,e}|null (TypeScript `?`), words[{v,s,e}], rest, dims, hasDefault,
 *                receiver (it is `this`), plain }   plain = nothing but direction words, a type, a name, an optional mark and a simple default —
 *                what could be written again without losing anything
 *
 * Annotations may stand before, between and after the modifiers (`public @Nullable String find()`); `declStart` is
 * where the first modifier is or would go, `mods` holds the exact place of every word.
 */
import { tokenize, Cursor } from './tokenizer.js';
import { normalizeType, splitTop, simpleName } from './types.js';

const JAVA_MODS = new Set(['public', 'protected', 'private', 'abstract', 'static', 'final', 'strictfp', 'transient', 'volatile', 'synchronized', 'native', 'default', 'sealed']);
const JAVA_CONTEXTUAL = new Set(['default', 'sealed']);
const CS_MODS = new Set(['public', 'protected', 'private', 'internal', 'abstract', 'static', 'sealed', 'partial', 'readonly', 'unsafe', 'new', 'virtual', 'override',
    'extern', 'async', 'volatile', 'const', 'required', 'file', 'ref', 'implicit', 'explicit']);
const CS_CONTEXTUAL = new Set(['partial', 'async', 'required', 'file', 'new', 'ref']);
const JAVA_PARAM_MODS = new Set(['final']);
const CS_PARAM_MODS = new Set(['ref', 'out', 'in', 'params', 'this', 'scoped', 'readonly']);

const isOp = (t, v) => !!t && t.k === 'op' && t.v === v;

function leadOf(token) {
    return token.lead >= 0 ? token.lead : token.s;
}

/* ───────────────────────── shared pieces ───────────────────────── */

function skipJavaAnnotations(c) {
    while (c.is('@') && c.isId(1) && !c.is('interface', 1)) {
        c.p += 2;
        while (c.is('.') && c.isId(1)) c.p += 2;
        if (c.is('(')) c.skipBalanced();
    }
}

function skipCsAttributes(c) {
    while (c.is('[')) c.skipBalanced();
}

/** @param {Function} between  steps over what may stand between two modifiers: annotations, attributes */
function readMods(c, words, contextual, between) {
    const mods = [];
    for (;;) {
        if (mods.length) between(c);
        const t = c.peek();
        if (!t || t.k !== 'id') break;
        if (t.v === 'non' && c.is('-', 1) && c.is('sealed', 2)) {         // Java: non-sealed
            mods.push({ v: 'non-sealed', s: t.s, e: c.peek(2).e });
            c.p += 3;
            continue;
        }
        if (!words.has(t.v)) break;
        if (contextual.has(t.v)) {
            const next = c.peek(1);
            if (!next || !(next.k === 'id' || isOp(next, '<') || isOp(next, '(') || isOp(next, '@'))) break;
            if (t.v === 'new' && isOp(next, '(')) break;
        }
        mods.push({ v: t.v, s: t.s, e: t.e });
        c.p += 1;
    }
    return mods;
}

/** The text of a type without the annotations inside it (`List<@NonNull String>`): those are not part of the name. */
function typeText(ctx, from) {
    const { c, d } = ctx;
    if (!d.java) return normalizeType(c.join(from));
    const kept = [];
    const end = c.p;
    let start = from;
    for (c.p = from; c.p < end;) {
        const at = c.p;
        skipJavaAnnotations(c);
        if (c.p === at) { c.p += 1; continue; }
        kept.push(c.join(start, at));
        start = c.p;
    }
    c.p = end;
    kept.push(c.join(start, end));
    return normalizeType(kept.join(' '));
}

/** A type expression at the cursor; returns { text, s, e } and leaves the cursor after it, or null. */
function readType(ctx) {
    const { c, d } = ctx;
    const first = c.peek();
    if (!first) return null;
    const start = c.p;
    if (d.csharp && c.is('(')) c.skipBalanced();                          // tuple type
    else {
        if (first.k !== 'id') return null;
        c.p += 1;
        for (;;) {
            if (c.is('<')) c.skipAngles();
            if (c.is('.') && c.isId(1)) { c.p += 2; continue; }
            if (d.csharp && c.is(':') && c.is(':', 1) && c.isId(2)) { c.p += 3; continue; }   // global::Name
            if (d.java && c.is('.') && c.is('@', 1)) {                    // java.util.@NonNull List
                c.p += 1;
                skipJavaAnnotations(c);
                if (c.isId()) { c.p += 1; continue; }
            }
            break;
        }
    }
    for (;;) {
        if (c.is('[')) {
            let k = 1;
            while (c.is(',', k)) k += 1;
            if (c.is(']', k)) { c.p += k + 1; continue; }
            break;
        }
        if (d.csharp && (c.is('?') || c.is('*'))) { c.p += 1; continue; }
        if (d.java && c.is('@')) {                                        // String @NonNull [] · String @NonNull ...
            const mark = c.p;
            skipJavaAnnotations(c);
            if (c.p > mark && (c.is('[') || (c.is('.') && c.is('.', 1)))) continue;
            c.p = mark;
        }
        break;
    }
    if (c.p === start) return null;
    return { text: typeText(ctx, start), s: c.tokens[start].s, e: c.lastEnd };
}

function readTypeList(ctx, out) {
    const { c } = ctx;
    for (;;) {
        const s = c.offset();
        if (ctx.d.java) skipJavaAnnotations(c);
        const t = readType(ctx);
        if (!t) break;
        if (ctx.d.csharp && c.is('(')) c.skipBalanced();                  // base(arguments) of a primary constructor
        out.push({ text: t.text, name: simpleName(t.text), raw: c.slice(s, c.lastEnd) });
        if (!c.eat(',')) break;
    }
}

/** A default value that is one literal or a (qualified) name: it can be written again as it stands. */
export function isSimpleValue(tokens) {
    const list = tokens[0]?.k === 'op' && tokens[0].v === '-' && tokens[1]?.k === 'num' ? tokens.slice(1) : tokens;
    if (list.length === 1) return list[0].k !== 'op';
    return list.length % 2 === 1 && list.every((t, i) => (i % 2 ? isOp(t, '.') : t.k === 'id'));
}

/** Parameters between the token indices `from` (inclusive) and `to` (exclusive): { params, items }, see the header. */
function parseParams(ctx, from, to) {
    const { c, d } = ctx;
    const saved = c.p;
    const params = [];
    const items = [];
    const words = d.java ? JAVA_PARAM_MODS : CS_PARAM_MODS;
    c.p = from;
    while (c.p < to) {
        const before = c.p;
        const item = { name: '', s: c.offset(), e: 0, type: null, nameRange: null, mark: null, words: [], rest: false, dims: false, hasDefault: false, plain: true };
        const annotations = () => {
            const at = c.p;
            if (d.java) skipJavaAnnotations(c); else skipCsAttributes(c);
            if (c.p !== at) item.plain = false;
        };
        annotations();
        while (c.p < to && c.isId() && words.has(c.peek().v) && (c.isId(1) || c.is('(', 1) || (d.java && c.is('@', 1)))) {
            const t = c.peek();
            item.words.push({ v: t.v, s: t.s, e: t.e });
            if (t.v !== 'ref' && t.v !== 'out') item.plain = false;
            c.p += 1;
            annotations();
        }
        const mods = item.words.map((w) => w.v);
        const type = c.p < to ? readType(ctx) : null;
        if (type) item.type = { s: type.s, e: type.e };
        item.rest = mods.includes('params');
        if (d.java && c.is('.') && c.is('.', 1) && c.is('.', 2)) { c.p += 3; item.rest = true; }
        if (c.p < to && c.isId()) {
            const t = c.peek();
            item.name = t.v.replace(/^@/, '');
            item.nameRange = { s: t.s, e: t.e };
            c.p += 1;
        }
        let dims = '';
        while (c.p < to && c.is('[') && c.is(']', 1)) { c.p += 2; dims += '[]'; item.dims = true; }
        let value = null;
        if (c.p < to && c.is('=')) {
            c.p += 1;
            const at = c.p;
            const s = c.offset();
            while (c.p < to && !c.is(',')) { if (c.is('(') || c.is('[') || c.is('{')) c.skipBalanced(); else c.p += 1; }
            value = c.slice(s, c.lastEnd).trim();
            item.hasDefault = true;
            if (!isSimpleValue(c.tokens.slice(at, c.p))) item.plain = false;
        }
        const read = c.p;
        while (c.p < to && !c.is(',')) { if (c.is('(') || c.is('[') || c.is('{')) c.skipBalanced(); else c.p += 1; }
        if (c.p > read || item.rest || item.dims || !type || !c.clean(before, c.p)) item.plain = false;
        if (d.java && item.name === 'this') { item.name = ''; item.receiver = true; }      // `Order this`: says nothing to a caller
        if (!item.name) item.plain = false;
        if (c.p > before) { item.e = c.lastEnd; items.push(item); }
        if (type && item.name) params.push({ name: item.name, typeText: type.text + dims, mods, default: value, rest: item.rest, item });
        if (c.p < to) c.p += 1;
        if (c.p === before) c.p += 1;
    }
    c.p = saved;
    return { params, items };
}

/** After a parameter list: step to the body and over it. Returns { bodyStart, hasBody }. */
function readBody(c) {
    const stop = c.skipUntil((t, cur) => (t.k === 'op' && (t.v === '{' || t.v === ';')) || cur.isArrow());
    if (!stop) return { bodyStart: c.lastEnd, hasBody: false };
    if (stop.v === '{') { c.skipBalanced(); return { bodyStart: stop.s, hasBody: true }; }
    if (stop.v === ';') { c.p += 1; return { bodyStart: stop.s, hasBody: false }; }
    c.skipUntil((t) => isOp(t, ';'));                                     // => expression ;
    c.eat(';');
    return { bodyStart: stop.s, hasBody: true };
}

function recover(c) {
    const stop = c.skipUntil((t) => t.k === 'op' && (t.v === ';' || t.v === '{'));
    if (!stop) return;
    if (stop.v === '{') c.skipBalanced(); else c.p += 1;
}

/** The `,` at the cursor separates two declarators (`int a = 1, b;`) rather than two arguments. */
function declaratorFollows(c) {
    const next = c.peek(2);
    return c.isId(1) && !!next && next.k === 'op' && (next.v === '=' || next.v === ',' || next.v === ';' || next.v === '[');
}

function typeKeyword(ctx) {
    const { c, d } = ctx;
    const t = c.peek();
    if (!t || t.k !== 'id') return null;
    if (t.v === 'class' || t.v === 'interface' || t.v === 'enum') return t.v;
    if (d.csharp && t.v === 'struct') return 'struct';
    if (t.v === 'record') {
        if (d.csharp && (c.is('class', 1) || c.is('struct', 1))) return 'record';
        const next = c.peek(2);
        if (c.isId(1) && !!next && next.k === 'op' && '(<{:;'.includes(next.v)) return 'record';
        if (d.csharp && c.isId(1) && !next) return 'record';
    }
    return null;
}

/* ───────────────────────── types ───────────────────────── */

function parseTypeDecl(ctx, pkg, outer, head) {
    const { c, d } = ctx;
    const kind = typeKeyword(ctx);
    const keywordStart = c.offset();
    c.p += 1;
    if (kind === 'record' && (c.is('class') || c.is('struct'))) c.p += 1;
    const nameTok = c.peek();
    if (!nameTok || nameTok.k !== 'id') { recover(c); return null; }
    c.p += 1;
    const type = {
        kind, name: nameTok.v.replace(/^@/, ''), package: pkg, outer, mods: head.mods, typeParams: [], extends: [], implements: [], bases: [],
        components: [], members: [], literals: [], nested: [], doc: head.doc,
        range: { start: head.start, declStart: head.declStart, modsEnd: head.modsEnd, keywordStart, nameEnd: nameTok.e, baseInsert: 0, baseStart: -1, baseEnd: -1, bodyOpen: -1, bodyClose: -1, end: 0 },
    };
    if (c.is('<')) {
        const s = c.offset();
        c.skipAngles();
        type.typeParams = splitTop(c.slice(s + 1, c.lastEnd - 1), ',').map(normalizeType).filter(Boolean);
    }
    if (c.is('(')) {                                                       // record components / primary constructor
        const open = c.p;
        c.skipBalanced();
        type.components = parseParams(ctx, open + 1, c.p - 1).params;
    }
    type.range.baseInsert = c.lastEnd;
    if (d.java) {
        if (c.is('extends')) { type.range.baseStart = c.offset(); c.p += 1; readTypeList(ctx, type.extends); type.range.baseEnd = c.lastEnd; }
        if (c.is('implements')) {
            if (type.range.baseStart < 0) type.range.baseStart = c.offset();
            c.p += 1;
            readTypeList(ctx, type.implements);
            type.range.baseEnd = c.lastEnd;
        }
    } else if (c.is(':')) {
        type.range.baseStart = c.offset();
        c.p += 1;
        readTypeList(ctx, type.bases);
        type.range.baseEnd = c.lastEnd;
    }
    // C#: `where T : IComparable<T>` gives a type parameter its bound
    while (d.csharp && c.is('where') && c.isId(1) && c.is(':', 2)) {
        const name = c.peek(1).v;
        c.p += 3;
        const s = c.offset();
        c.skipUntil((t) => (t.k === 'op' && (t.v === '{' || t.v === ';')) || (t.k === 'id' && t.v === 'where'));
        const bound = normalizeType(c.slice(s, c.lastEnd));
        const at = type.typeParams.indexOf(name);
        if (at >= 0 && bound) type.typeParams[at] = `${name} : ${bound}`;
    }
    const open = c.skipUntil((t) => t.k === 'op' && (t.v === '{' || t.v === ';'));   // permits …
    if (isOp(open, '{')) {
        type.range.bodyOpen = open.s;
        c.p += 1;
        if (kind === 'enum') parseEnumConstants(ctx, type);
        while (!c.eof && !c.is('}')) {
            if (c.eat(';')) continue;
            const before = c.p;
            parseMember(ctx, type);
            if (c.p === before) c.p += 1;
        }
        type.range.bodyClose = c.offset();
        c.eat('}');
    } else if (isOp(open, ';')) {
        c.p += 1;
    }
    type.range.end = c.lastEnd;
    return type;
}

/** Enum constants up to the `;` that starts the members (Java) or the closing brace. */
function parseEnumConstants(ctx, type) {
    const { c, d } = ctx;
    while (!c.eof && !c.is('}') && !c.is(';')) {
        const before = c.p;
        if (d.java) skipJavaAnnotations(c); else skipCsAttributes(c);
        const t = c.peek();
        if (t && t.k === 'id') {
            c.p += 1;
            const args = c.is('(') || c.is('{');
            if (c.is('(')) c.skipBalanced();                               // constructor arguments
            if (c.is('{')) c.skipBalanced();                               // constant-specific class body
            let value = null;
            if (c.is('=')) {
                c.p += 1;
                const from = c.p;
                c.skipUntil((x) => x.k === 'op' && (x.v === ',' || x.v === ';'));
                value = c.p - from === 1 && c.tokens[from].k === 'num' ? 'num' : 'other';
            }
            type.literals.push({ name: t.v.replace(/^@/, ''), s: t.s, e: c.lastEnd, args, value });
        }
        c.eat(',');
        if (c.p === before) c.p += 1;
    }
}

/* ───────────────────────── members ───────────────────────── */

function accessorsOf(c, open, close) {
    const out = { get: false, set: false, auto: true, words: [] };
    let depth = 0;
    for (let i = open + 1; i < close; i += 1) {
        const t = c.tokens[i];
        if (t.k === 'op') {
            if (t.v === '{' || t.v === '(' || t.v === '[') depth += 1;
            else if (t.v === '}' || t.v === ')' || t.v === ']') depth -= 1;
            continue;
        }
        if (depth !== 0 || t.k !== 'id') continue;
        if (['private', 'protected', 'internal'].includes(t.v)) out.words.push({ v: t.v, s: t.s, e: t.e });
        if (t.v !== 'get' && t.v !== 'set' && t.v !== 'init') continue;
        if (t.v === 'get') out.get = true; else out.set = true;
        if (!isOp(c.tokens[i + 1], ';')) out.auto = false;
    }
    return out;
}

function parseMember(ctx, type) {
    const { c, d } = ctx;
    const first = c.peek();
    const start = leadOf(first);
    const doc = first.doc;
    if (d.java) skipJavaAnnotations(c); else skipCsAttributes(c);
    const declStart = c.offset();
    const mods = d.java ? readMods(c, JAVA_MODS, JAVA_CONTEXTUAL, skipJavaAnnotations) : readMods(c, CS_MODS, CS_CONTEXTUAL, skipCsAttributes);
    const modsEnd = c.offset();
    const head = { start, doc, declStart, mods, modsEnd };

    if (c.is('{')) { c.skipBalanced(); return; }                           // initialiser block
    if (typeKeyword(ctx)) {
        const nested = parseTypeDecl(ctx, type.package, [...type.outer, type.name], head);
        if (nested) type.nested.push(nested);
        return;
    }
    if (d.java && c.is('@') && c.is('interface', 1)) { c.p += 2; recover(c); return; }
    if (d.csharp && (c.is('event') || c.is('delegate') || c.is('operator') || c.is('~'))) { c.p += 1; readBody(c); return; }

    if (d.java && c.is('<')) { c.skipAngles(); skipJavaAnnotations(c); }   // method type parameters

    const range = { start, declStart, modsEnd, nameEnd: 0, afterParams: -1, bodyStart: -1, end: 0 };
    const member = { kind: 'field', name: '', mods, typeText: '', type: null, params: [], paramsRange: null, paramItems: [], hasBody: false, init: null, accessors: null, shared: false, dims: false, explicit: false, doc, range };

    const method = (nameTok, kind) => {
        member.kind = kind;
        member.name = nameTok.v.replace(/^@/, '');
        range.nameEnd = nameTok.e;
        const open = c.p;
        c.skipBalanced();
        const close = c.p - 1;
        const list = parseParams(ctx, open + 1, close);
        member.params = list.params;
        member.paramItems = list.items;
        member.paramsRange = { s: c.tokens[open].e, e: c.tokens[close].s };
        range.afterParams = c.lastEnd;
        const body = readBody(c);
        range.bodyStart = body.bodyStart;
        member.hasBody = body.hasBody;
        range.end = c.lastEnd;
        type.members.push(member);
    };

    // constructor: Name(
    if (c.isId() && c.is('(', 1)) {
        const nameTok = c.peek();
        c.p += 1;
        method(nameTok, nameTok.v === type.name ? 'constructor' : 'method');
        return;
    }
    // compact record constructor: Name {
    if (d.java && c.isId() && c.is('{', 1) && c.peek().v === type.name) { c.p += 1; c.skipBalanced(); return; }

    const typeSpan = readType(ctx);
    if (!typeSpan) { recover(c); return; }
    if (d.csharp && c.is('operator')) { c.p += 1; readBody(c); return; }
    if (d.csharp && c.is('this') && c.is('[', 1)) {                         // indexer
        c.p += 1;
        c.skipBalanced();
        if (c.is('{')) c.skipBalanced(); else readBody(c);
        return;
    }
    if (!c.isId()) { recover(c); return; }
    let nameTok = c.peek();
    c.p += 1;
    if (d.csharp) {
        // explicit interface implementation: IFoo.Bar or IFoo<T>.Bar
        for (;;) {
            if (c.is('.') && c.isId(1)) { c.p += 1; nameTok = c.peek(); c.p += 1; member.explicit = true; continue; }
            if (c.is('<')) {
                const mark = c.p;
                c.skipAngles();
                if (c.is('.') && c.isId(1)) continue;
                if (!c.is('(')) c.p = mark;                                // not a generic method after all
            }
            break;
        }
    }
    member.typeText = typeSpan.text;
    member.type = { s: typeSpan.s, e: typeSpan.e };

    if (c.is('(')) { method(nameTok, 'method'); return; }

    if (d.csharp && (c.is('{') || c.isArrow())) {                          // property
        member.kind = 'property';
        member.name = nameTok.v.replace(/^@/, '');
        range.nameEnd = nameTok.e;
        range.bodyStart = c.offset();
        if (c.is('{')) {
            const open = c.p;
            c.skipBalanced();
            member.accessors = accessorsOf(c, open, c.p - 1);
            if (c.is('=') && !c.isArrow()) {
                c.p += 1;
                const s = c.offset();
                c.skipUntil((t) => isOp(t, ';'));
                member.init = c.slice(s, c.lastEnd).trim();
                c.eat(';');
            }
        } else {
            member.accessors = { get: true, set: false, auto: false };
            c.skipUntil((t) => isOp(t, ';'));
            c.eat(';');
        }
        member.hasBody = true;
        range.end = c.lastEnd;
        type.members.push(member);
        return;
    }

    // field declarators
    const declared = [];
    for (;;) {
        let dims = '';
        while (c.is('[') && c.is(']', 1)) { c.p += 2; dims += '[]'; }
        let init = null;
        if (c.is('=') && !c.isArrow()) {
            c.p += 1;
            const s = c.offset();
            c.skipUntil((t, cur) => t.k === 'op' && (t.v === ';' || (t.v === ',' && declaratorFollows(cur))));
            init = c.slice(s, c.lastEnd).trim();
        }
        declared.push({ nameTok, dims, init });
        if (c.is(',') && c.isId(1)) { c.p += 1; nameTok = c.peek(); c.p += 1; continue; }
        break;
    }
    range.bodyStart = c.offset();
    if (!c.eat(';')) { recover(c); }
    range.end = c.lastEnd;
    for (const entry of declared) {
        type.members.push({
            ...member,
            name: entry.nameTok.v.replace(/^@/, ''),
            typeText: member.typeText + entry.dims,
            init: entry.init,
            shared: declared.length > 1,
            dims: entry.dims !== '',
            range: { ...range, nameEnd: entry.nameTok.e },
        });
    }
}

/* ───────────────────────── compilation units ───────────────────────── */

function parseJavaUnit(ctx) {
    const { c } = ctx;
    let pkg = '';
    while (!c.eof) {
        const before = c.p;
        const first = c.peek();
        const start = leadOf(first);
        const doc = first.doc;
        skipJavaAnnotations(c);
        if (c.is('package')) {
            c.p += 1;
            const s = c.offset();
            c.skipUntil((t) => isOp(t, ';'));
            pkg = c.slice(s, c.lastEnd).replace(/\s+/g, '');
            c.eat(';');
            continue;
        }
        if (c.is('import')) { c.skipUntil((t) => isOp(t, ';')); c.eat(';'); continue; }
        if (c.eat(';')) continue;
        const declStart = c.offset();
        const mods = readMods(c, JAVA_MODS, JAVA_CONTEXTUAL, skipJavaAnnotations);
        const modsEnd = c.offset();
        if (typeKeyword(ctx)) {
            const type = parseTypeDecl(ctx, pkg, [], { start, doc, declStart, mods, modsEnd });
            if (type) ctx.types.push(type);
        } else if (c.is('@') && c.is('interface', 1)) {
            c.p += 2;
            recover(c);                                                    // annotation types are not modelled
        } else if (c.p === before || !c.eof) {
            recover(c);
        }
        if (c.p === before) c.p += 1;
    }
    return pkg;
}

function parseCsScope(ctx, pkg, closing) {
    const { c } = ctx;
    let current = pkg;
    while (!c.eof && !(closing && c.is('}'))) {
        const before = c.p;
        if (c.eat(';')) continue;
        const first = c.peek();
        const start = leadOf(first);
        const doc = first.doc;
        // a directive or `using var x = …;`; `using (…) { }` is a statement like others
        if ((c.is('using') && !c.is('(', 1)) || (c.is('global') && c.is('using', 1)) || (c.is('extern') && c.is('alias', 1))) {
            c.skipUntil((t) => isOp(t, ';'));
            c.eat(';');
            continue;
        }
        if (c.is('namespace')) {
            c.p += 1;
            const s = c.offset();
            c.skipUntil((t) => t.k === 'op' && (t.v === '{' || t.v === ';'));
            const name = c.slice(s, c.lastEnd).replace(/\s+/g, '');
            const full = current ? `${current}.${name}` : name;
            if (c.eat(';')) { current = full; ctx.package = ctx.package || full; continue; }   // file-scoped namespace
            if (c.eat('{')) { ctx.package = ctx.package || full; parseCsScope(ctx, full, true); c.eat('}'); }
            continue;
        }
        if (c.is('[') && (c.is('assembly', 1) || c.is('module', 1)) && c.is(':', 2)) { c.skipBalanced(); continue; }       // about the whole program, not about what follows
        skipCsAttributes(c);
        const declStart = c.offset();
        const mods = readMods(c, CS_MODS, CS_CONTEXTUAL, skipCsAttributes);
        const modsEnd = c.offset();
        if (typeKeyword(ctx)) {
            const type = parseTypeDecl(ctx, current, [], { start, doc, declStart, mods, modsEnd });
            if (type) ctx.types.push(type);
        } else {
            recover(c);                                                    // delegate, top-level statement, anything else
        }
        if (c.p === before) c.p += 1;
    }
}

/**
 * @param {string} source
 * @param {{ dialect: 'java'|'csharp', path?: string }} options
 * @returns {{ path: string, dialect: string, package: string, types: object[], tokens: object[] }}
 */
export function parseClike(source, { dialect, path = '' } = {}) {
    const text = String(source ?? '');
    const c = new Cursor(text, tokenize(text, dialect));
    const ctx = { c, d: { java: dialect === 'java', csharp: dialect === 'csharp' }, types: [], package: '' };
    if (ctx.d.java) ctx.package = parseJavaUnit(ctx);
    else parseCsScope(ctx, '', false);
    return { path, dialect, package: ctx.package, types: ctx.types, tokens: c.tokens };
}
