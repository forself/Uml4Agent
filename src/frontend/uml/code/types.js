/**
 * types.js — type texts of Java / C# / TypeScript / JavaScript and their UML counterpart (pure string functions).
 *
 * UML writes a collection as a type plus a multiplicity (`items : Item [*]`); code writes one type text
 * (`List<Item>`, `Item[]`, `Item?`). The functions here move between the two using the tables of
 * code-languages.json, so nothing about a particular language is spelled out in this file:
 *
 *   typeShape('List<Item>', java)        → { type: 'Item', card: 'many' }       code → UML
 *   renderType('Item', 'many', csharp)   → 'List<Item>'                          UML → code
 *   mapTypeText('List<String>', ts)      → 'string[]'                            another language's spelling → this one's
 *   sameType(model, code, lang)          whether a declaration already says what the model says
 *
 * `card` is the multiplicity class the languages can tell apart: 'one' | 'optional' (0..1) | 'many'.
 */

/** A language definition ready for use: its id plus what every language together calls a collection. */
export function createLanguage(definitions, id) {
    const base = definitions?.languages?.[id];
    if (!base) throw new Error(`unknown language "${id}"`);
    const all = Object.values(definitions.languages);
    // tables that are looked up with names out of a model: without a prototype, `toString` is just a name nobody listed
    const table = (entries) => Object.assign(Object.create(null), entries);
    return {
        ...base,
        id,
        types: table(base.types),
        boxed: base.boxed ? table(base.boxed) : null,
        imports: table(base.imports),
        collectionTypes: base.collectionTypes || [],
        optionalTypes: base.optionalTypes || [],
        allCollections: new Set(all.flatMap((l) => l.collectionTypes || [])),
        allOptionals: new Set(all.flatMap((l) => l.optionalTypes || [])),
    };
}

export function languageIds(definitions) {
    return Object.keys(definitions?.languages || {});
}

/** The language a file belongs to, by extension (null when none claims it or a skip suffix matches). */
export function languageOfPath(definitions, path) {
    const lower = String(path || '').toLowerCase();
    for (const [id, lang] of Object.entries(definitions?.languages || {})) {
        if ((lang.skipSuffixes || []).some((s) => lower.endsWith(s))) continue;
        if ((lang.extensions || []).some((ext) => lower.endsWith(ext))) return id;
    }
    return null;
}

/* ───────────────────────── text helpers ───────────────────────── */

/** Split on a separator that is not inside () [] <> {}; the `>` of an arrow (`=>`) does not close anything. */
export function splitTop(text, separator = ',') {
    const parts = [];
    let depth = 0;
    let current = '';
    const source = String(text ?? '');
    for (let i = 0; i < source.length; i += 1) {
        const ch = source[i];
        if (ch === '=' && source[i + 1] === '>') { current += '=>'; i += 1; continue; }
        if ('([<{'.includes(ch)) depth += 1;
        else if (')]>}'.includes(ch)) depth = Math.max(0, depth - 1);
        if (ch === separator && depth === 0) { parts.push(current.trim()); current = ''; } else current += ch;
    }
    parts.push(current.trim());
    return parts;
}

/** One spelling for a type however the source spaced it: `Map < String ,List<A> >` → `Map<String, List<A>>`. */
export function normalizeType(raw) {
    return String(raw ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\s*=>\s*/g, '\u0001')
        .replace(/\s*([<>\[\].])\s*/g, '$1')
        .replace(/\s*,\s*/g, ', ')
        .replace(/\(\s+/g, '(')
        .replace(/\s+\)/g, ')')
        .replace(/\s*\|\s*/g, ' | ')
        .replace(/\s*&\s*/g, ' & ')
        .replace(/\u0001/g, ' => ')
        .replace(/>(?=[A-Za-z_$])/g, '> ')
        .replace(/ +/g, ' ')
        .trim();
}

/** `Map<String, List<A>>` → { name: 'Map', args: ['String', 'List<A>'] }; a plain name has no args. */
export function parseGeneric(text) {
    const type = String(text ?? '').trim();
    const lt = type.indexOf('<');
    if (lt <= 0 || !type.endsWith('>')) return { name: type, args: [] };
    let depth = 0;
    for (let i = lt; i < type.length; i += 1) {
        if (type[i] === '<') depth += 1;
        else if (type[i] === '>' && type[i - 1] !== '=') { depth -= 1; if (depth === 0 && i !== type.length - 1) return { name: type, args: [] }; }
    }
    return { name: type.slice(0, lt).trim(), args: splitTop(type.slice(lt + 1, -1), ',').filter(Boolean) };
}

/** Last segment of a qualified name, without generic arguments: `java.util.List<A>` → `List`. */
export function simpleName(text) {
    const { name } = parseGeneric(String(text ?? '').trim());
    return name.split('.').pop().trim();
}

function stripParens(text) {
    const t = text.trim();
    if (!t.startsWith('(') || !t.endsWith(')')) return t;
    let depth = 0;
    for (let i = 0; i < t.length - 1; i += 1) {
        if (t[i] === '(') depth += 1;
        else if (t[i] === ')') { depth -= 1; if (depth === 0) return t; }
    }
    return t.slice(1, -1).trim();
}

const IDENTIFIER = /[\p{L}\p{Nl}_$][\p{L}\p{Nl}\p{Nd}\p{Mn}\p{Mc}\p{Pc}_$]*/gu;

/** Every identifier a type text mentions (`Map<String, List<Order>>` → Map, String, List, Order). */
export function referencedNames(text) {
    return [...new Set(String(text ?? '').match(IDENTIFIER) || [])];
}

/** A name usable as an identifier: `Order Item` → `OrderItem`, `2D` → `_2D`; valid names pass unchanged. */
export function toIdentifier(name, fallback = 'Unnamed') {
    const raw = String(name ?? '').trim();
    if (!raw) return fallback;
    const parts = raw.split(/[^\p{L}\p{Nl}\p{Nd}\p{Mn}\p{Mc}_$]+/u).filter(Boolean);
    if (!parts.length) return fallback;
    const joined = parts.length === 1 ? parts[0] : parts.map((p, i) => (i ? p[0].toUpperCase() + p.slice(1) : p)).join('');
    return /^[\p{Nd}]/u.test(joined) ? `_${joined}` : joined;
}

/**
 * What the spellings of one name have in common. A member may be called `'page-next'` or `404` in a script, while the
 * model's `page-next` is written `pageNext` in new code: both have the key `pageNext`. A name without any letter is its own key.
 */
export const nameKey = (name) => toIdentifier(name, '') || String(name ?? '').trim();

export const lowerFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);
export const upperFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/* ───────────────────────── multiplicity ───────────────────────── */

/** The multiplicity class a declaration can express. */
export function cardOf(multiplicity) {
    const m = String(multiplicity ?? '').trim();
    if (!m) return 'one';
    const [lower, upper = lower] = m.split('..');
    if (upper === '*' || Number(upper) > 1) return 'many';
    return lower === '0' && upper === '1' ? 'optional' : 'one';
}

/** UML multiplicity for a class; the model's own spelling (`1..*`, `0..5`) is kept when it already means the same. */
export function multiplicityFor(card, previous) {
    if (previous && cardOf(previous) === card) return previous;
    return card === 'many' ? '*' : card === 'optional' ? '0..1' : undefined;
}

/* ───────────────────────── code → UML ───────────────────────── */

/** Read a declared type as UML type + multiplicity class. */
/** `java.util.Date` → `Date`: a diagram shows the name of a type, the import list says where it comes from. */
export function unqualify(text) {
    return String(text ?? '').replace(/(?<![\p{L}\p{Nd}_$.'"])(?:[\p{L}_$][\p{L}\p{Nd}_$]*\.)+(?=[\p{L}_$])/gu, '');
}

export function typeShape(text, lang) {
    let type = unqualify(normalizeType(text));
    if (!type) return { type: '', card: 'one' };
    let card = 'one';
    if (lang.unionTypes) {
        const parts = splitTop(type, '|').filter(Boolean);
        if (parts.length > 1) {
            const kept = parts.filter((p) => p !== 'null' && p !== 'undefined');
            if (kept.length < parts.length) card = 'optional';
            if (kept.length !== 1) return { type: kept.join(' | ') || 'null', card };
            type = stripParens(kept[0]);
        }
    }
    if (lang.nullableSuffix && type.endsWith('?')) { card = 'optional'; type = type.slice(0, -1).trim(); }
    if (type.endsWith('[]')) return { type: stripParens(type.slice(0, -2).trim()), card: 'many' };
    const generic = parseGeneric(type);
    if (generic.args.length === 1) {
        const name = simpleName(generic.name);
        // List<? extends T> holds T as far as a diagram is concerned
        const element = generic.args[0] === '?' ? '' : generic.args[0].replace(/^\?\s*(?:extends|super)\s+/, '');
        if (lang.collectionTypes.includes(name)) return { type: element, card: 'many' };
        if (lang.optionalTypes.includes(name)) return { type: element, card: 'optional' };
    }
    return { type, card };
}

/* ───────────────────────── UML → code ───────────────────────── */

const box = (type, lang) => lang.boxed?.[type] ?? type;

function fill(template, type) {
    const needsParens = template.startsWith('{type}[') && /[|&]|=>/.test(type);
    return template.replace('{type}', () => (needsParens ? `(${type})` : type));      // a function: `$$` in a type name is not a pattern
}

/** Rewrite a type text into the language: foreign names are mapped, foreign collection types become its own. */
export function mapTypeText(text, lang) {
    const type = normalizeType(text);
    if (!type) return type;
    const union = splitTop(type, '|').filter(Boolean);
    if (union.length > 1) {
        if (lang.unionTypes) return union.map((part) => mapTypeText(part, lang)).join(' | ');
        const kept = union.filter((part) => part !== 'null' && part !== 'undefined');
        if (kept.length !== 1) return lang.untyped;
        const inner = mapTypeText(kept[0], lang);
        return kept.length < union.length ? fill(lang.optional, lang.boxOptional ? box(inner, lang) : inner) : inner;
    }
    if (type.endsWith('[]')) {
        const inner = mapTypeText(stripParens(type.slice(0, -2).trim()), lang);
        return /[|&]|=>/.test(inner) ? `(${inner})[]` : `${inner}[]`;
    }
    if (type.endsWith('?') && !type.includes(' ')) {
        const inner = mapTypeText(type.slice(0, -1), lang);
        return lang.nullableSuffix ? `${inner}?` : fill(lang.optional, lang.boxOptional ? box(inner, lang) : inner);
    }
    const generic = parseGeneric(type);
    if (!generic.args.length) return lang.types[type] ?? type;
    const name = lang.types[generic.name] ?? generic.name;
    const args = generic.args.map((arg) => box(mapTypeText(arg, lang), lang));
    if (args.length === 1) {
        const simple = simpleName(name);
        if (!lang.collectionTypes.includes(simple) && lang.allCollections.has(simple)) return fill(lang.many, args[0]);
        if (!lang.optionalTypes.includes(simple) && lang.allOptionals.has(simple)) return fill(lang.optional, args[0]);
    }
    return `${name}<${args.join(', ')}>`;
}

/** The declaration type for a UML type and multiplicity class. */
export function renderType(type, card, lang) {
    const base = mapTypeText(type || lang.untyped, lang);
    if (card === 'many') return fill(lang.many, box(base, lang));
    if (card === 'optional') return fill(lang.optional, lang.boxOptional ? box(base, lang) : base);
    return base;
}

/**
 * Whether code that declares `code` ({ type, card } as read by typeShape) already says what the model says.
 * A model without a type never contradicts the code; `Set<Item>` satisfies `Item [*]` as well as `List<Item>` does.
 */
export function sameType(model, code, lang) {
    // The code may say it the model's way (`Optional<String>` for 0..1) or the way the model would be written
    // (plain `String`: Java has no spelling for 0..1). Either satisfies the model.
    const card = model.card || 'one';
    const codeCard = code.card || 'one';
    const typed = !!normalizeType(model.type);
    const expected = typeShape(renderType(typed ? model.type : 'T', card, lang), lang);
    if (card !== codeCard && expected.card !== codeCard) return false;
    if (!typed) return true;
    const b = normalizeType(code.type);
    if (!b) return false;
    const spellings = [expected.type, typeShape(renderType(model.type, 'one', lang), lang).type, mapTypeText(model.type, lang)].map(normalizeType);
    return spellings.some((a) => a === b || box(a, lang) === b || a === box(b, lang) || a === mapTypeText(b, lang));
}

/** `void`, nothing and the language's own void all mean "returns nothing". */
export function isVoid(type, lang) {
    const t = normalizeType(type);
    return !t || t === 'void' || t === lang?.void;
}

/** A template parameter in either spelling (`K extends Comparable<K>`, `K : IComparable`) → { name, bound }. */
export function parseTemplateParam(text) {
    const raw = normalizeType(text);
    const m = /^([\p{L}_$][\p{L}\p{Nd}_$]*)\s*(?:extends|:)\s*(.+)$/u.exec(raw);
    return m ? { name: m[1], bound: m[2].trim() } : { name: raw, bound: '' };
}
