/**
 * emit.js — TypeSpec → source text for Java, C#, TypeScript and JavaScript.
 *
 *   emitFiles(specs, lang)            one file per top-level type: [{ path, text, keys }]
 *   memberLines(spec, member, lang)   the lines of one attribute / operation (sync.js inserts these into existing code)
 *   baseClause(spec, lang, …)         ` extends A implements B` / ` : A, B`
 *   emitNested(specs, lang)           types nested in a type that already exists in the code
 *   moduleLiteral(path)               a module path as a string literal; importPath(from, to, suffix) the path itself
 *   createRefs()                      what emitted text refers to, for the import lines: { used, values, library }
 *
 * A nested type is written inside its outer type in Java and C#. TypeScript and JavaScript cannot declare a class
 * inside a class body, so there it follows the outer type: `export namespace Outer { export class Inner … }`
 * (declaration merging) and `Outer.Inner = class Inner { … };`. The parsers read both forms back as nesting.
 *
 * Keywords, type names and stub bodies come from code-languages.json; this file knows only where the words go.
 * Bodies are stubs that fail loudly (`throw … "Not implemented"`): a diagram says what a method is, not what it does.
 * A model without a stated visibility gets the conventional one: attributes private, operations public.
 */
import { renderType, mapTypeText, isVoid, referencedNames, parseTemplateParam, upperFirst } from './types.js';
import { localName, isAbstractType } from './spec.js';
import { jsDocBlock } from './jsdoc.js';
import { tokenize } from './tokenizer.js';

const ATTRIBUTE_DEFAULT = '-';
const OPERATION_DEFAULT = '+';

const words = (...parts) => parts.filter(Boolean).join(' ');
const prefix = (...parts) => { const text = words(...parts); return text ? `${text} ` : ''; };
const assigned = (value) => (value === undefined || value === null || value === '' ? '' : ` = ${value}`);
const isRecord = (spec) => spec.kind === 'class' && spec.stereotypes.some((s) => s.toLowerCase() === 'record');
const isStruct = (spec) => spec.kind === 'datatype' || spec.stereotypes.some((s) => s.toLowerCase() === 'struct');
const isUtility = (spec) => spec.stereotypes.some((s) => ['utility', 'static'].includes(s.toLowerCase()));

/**
 * What a piece of emitted text refers to: `used` type names the model wrote, `library` names this file put in by itself
 * (the List around a `*`, the exception of a stub), `values` names that must exist when the code runs — a superclass,
 * the type a default takes its value from.
 */
export const createRefs = () => ({ used: new Set(), library: new Set(), values: new Set() });

function noteType(ctx, source, text) {
    const own = new Set(referencedNames(source));
    for (const name of referencedNames(text)) (!own.has(name) && ctx.lang.imports[name] ? ctx.library : ctx.used).add(name);
    return text;
}

const typeOf = (ctx, type, card) => noteType(ctx, type, renderType(type, card, ctx.lang));
const returnOf = (ctx, type) => (isVoid(type, ctx.lang) ? ctx.lang.void : noteType(ctx, type, mapTypeText(type, ctx.lang)));

/** ` = value`, taking down which names the value starts from (`Status.OPEN` needs Status when it runs). */
function valueOf(ctx, value) {
    const text = assigned(value);
    if (text) tokenize(String(value), ctx.lang.dialect).forEach((t, i, all) => { if (t.k === 'id' && all[i - 1]?.v !== '.') ctx.values.add(t.v); });
    return text;
}

function stub(ctx) {
    for (const name of ctx.lang.stubUses || []) ctx.library.add(name);
    return ctx.lang.stub;
}

function refs(ctx, names) {
    for (const name of names) for (const part of referencedNames(name)) ctx.used.add(part);
    return names;
}

/** The class after `extends` is evaluated when the module loads. */
function superclass(ctx, supers) {
    if (supers.length) ctx.values.add(referencedNames(supers[0])[0]);
}

function genericList(spec, style) {
    const params = spec.templateParams.map(parseTemplateParam).filter((p) => p.name);
    if (!params.length) return '';
    if (style === 'names') return `<${params.map((p) => p.name).join(', ')}>`;
    return `<${params.map((p) => (p.bound ? `${p.name} extends ${p.bound}` : p.name)).join(', ')}>`;
}

/* ───────────────────────── Java ───────────────────────── */

const java = {
    base(spec, ctx, extra = { supers: [], interfaces: [] }) {
        const supers = [...spec.supers, ...extra.supers];
        const interfaces = [...spec.interfaces, ...extra.interfaces];
        refs(ctx, [...supers, ...interfaces]);
        if (spec.kind === 'interface') { const all = [...supers, ...interfaces]; return all.length ? ` extends ${all.join(', ')}` : ''; }
        if (spec.kind === 'enumeration' || isRecord(spec)) { const all = [...supers, ...interfaces]; return all.length ? ` implements ${all.join(', ')}` : ''; }
        const rest = [...supers.slice(1), ...interfaces];
        return `${supers.length ? ` extends ${supers[0]}` : ''}${rest.length ? ` implements ${rest.join(', ')}` : ''}`;
    },
    header(spec, ctx, nested) {
        const generics = genericList(spec, 'bounds');
        if (spec.kind === 'interface') return [`public interface ${spec.name}${generics}${java.base(spec, ctx)} {`];
        if (isRecord(spec)) {
            const components = spec.attributes.filter((a) => !a.isStatic).map((a) => `${typeOf(ctx, a.type, a.card)} ${a.name}`).join(', ');
            return [`public record ${spec.name}${generics}(${components})${java.base(spec, ctx)} {`];
        }
        return [`public ${prefix(nested && 'static', isAbstractType(spec) && 'abstract')}class ${spec.name}${generics}${java.base(spec, ctx)} {`];
    },
    enumeration(spec, ctx) {
        const literals = spec.literals.map((l, i) => `${ctx.lang.indent}${l}${i < spec.literals.length - 1 ? ',' : ''}`);
        return [`public enum ${spec.name}${java.base(spec, ctx)} {`, ...literals, '}'];
    },
    attribute(spec, a, ctx) {
        const type = typeOf(ctx, a.type, a.card);
        const getter = `${/^boolean$/i.test(type) ? 'is' : 'get'}${upperFirst(a.name)}`;
        if (spec.kind === 'interface') {
            // an interface holds no state: a constant when there is a value, otherwise the accessor
            if (a.default !== undefined && !a.isDerived) return [`${type} ${a.name} = ${a.default};`];
            return [`${type} ${getter}();`];
        }
        if (isRecord(spec) && !a.isStatic) return [];
        if (a.isDerived) return [`${prefix(ctx.lang.visibility[a.visibility ?? OPERATION_DEFAULT], a.isStatic && 'static')}${type} ${getter}() {`, ctx.lang.indent + stub(ctx), '}'];
        return [`${prefix(ctx.lang.visibility[a.visibility ?? ATTRIBUTE_DEFAULT], a.isStatic && 'static', a.isReadOnly && 'final')}${type} ${a.name}${valueOf(ctx, a.default)};`];
    },
    params(o, ctx) { return o.params.map((p) => `${typeOf(ctx, p.type, p.card)} ${p.name}`).join(', '); },
    operation(spec, o, ctx) {
        const params = java.params(o, ctx);
        if (o.isConstructor) {
            if (spec.kind === 'interface') return [];
            return [`${prefix(ctx.lang.visibility[o.visibility ?? OPERATION_DEFAULT])}${spec.name}(${params}) {`, '}'];
        }
        const signature = `${returnOf(ctx, o.returnType)} ${o.name}(${params})`;
        if (spec.kind === 'interface') return o.isStatic ? [`static ${signature} {`, ctx.lang.indent + stub(ctx), '}'] : [`${signature};`];
        const mods = prefix(ctx.lang.visibility[o.visibility ?? OPERATION_DEFAULT], o.isStatic && 'static', o.isAbstract && 'abstract');
        if (o.isAbstract) return [`${mods}${signature};`];
        return [`${mods}${signature} {`, ctx.lang.indent + stub(ctx), '}'];
    },
    file(spec, body, ctx) {
        const imports = new Set();
        const own = ctx.packageOf(spec);
        for (const name of ctx.used) {
            const other = ctx.resolve(name, spec);
            if (other) { const pkg = ctx.importedPackage(name, other, own); if (pkg) imports.add(`${pkg}.${localName(other).split('.')[0]}`); }
            else if (!ctx.known(name) && ctx.lang.imports[name]) imports.add(ctx.lang.imports[name]);     // a model type of that name shadows the library's
        }
        for (const name of ctx.library) if (!ctx.hides(name, spec)) imports.add(ctx.lang.imports[name]);
        const lines = [];
        if (spec.package) lines.push(`package ${spec.package};`, '');
        if (imports.size) lines.push(...[...imports].sort().map((i) => `import ${i};`), '');
        return [...lines, ...body];
    },
};

/* ───────────────────────── C# ───────────────────────── */

const csharp = {
    base(spec, ctx, extra = { supers: [], interfaces: [] }) {
        const all = [...spec.supers, ...extra.supers, ...spec.interfaces, ...extra.interfaces];
        refs(ctx, all);
        return all.length ? ` : ${all.join(', ')}` : '';
    },
    constraints(spec) {
        return spec.templateParams.map(parseTemplateParam).filter((p) => p.bound).map((p) => ` where ${p.name} : ${p.bound}`).join('');
    },
    header(spec, ctx) {
        const generics = genericList(spec, 'names');
        const tail = `${csharp.base(spec, ctx)}${csharp.constraints(spec)}`;
        if (spec.kind === 'interface') return [`public interface ${spec.name}${generics}${tail}`, '{'];
        if (isRecord(spec)) {
            const components = spec.attributes.filter((a) => !a.isStatic).map((a) => `${typeOf(ctx, a.type, a.card)} ${a.name}`).join(', ');
            return [`public record ${spec.name}${generics}(${components})${tail}`, '{'];
        }
        if (isStruct(spec)) return [`public struct ${spec.name}${generics}${tail}`, '{'];
        return [`public ${prefix(isAbstractType(spec) && 'abstract', isUtility(spec) && 'static')}class ${spec.name}${generics}${tail}`, '{'];
    },
    enumeration(spec, ctx) {
        const literals = spec.literals.map((l, i) => `${ctx.lang.indent}${l}${i < spec.literals.length - 1 ? ',' : ''}`);
        return [`public enum ${spec.name}`, '{', ...literals, '}'];
    },
    attribute(spec, a, ctx) {
        const type = typeOf(ctx, a.type, a.card);
        if (spec.kind === 'interface') return [`${type} ${a.name} { get;${a.isReadOnly || a.isDerived ? '' : ' set;'} }`];
        if (isRecord(spec) && !a.isStatic) return [];
        if (a.isDerived) return [`${prefix(ctx.lang.visibility[a.visibility ?? OPERATION_DEFAULT], a.isStatic && 'static')}${type} ${a.name} => ${stub(ctx)}`];
        const visibility = a.visibility ?? ATTRIBUTE_DEFAULT;
        if (visibility !== '-') {
            // what other classes may see is a property; the value, when there is one, follows the accessors
            const value = a.default === undefined ? '' : ` = ${a.default};`;
            return [`${prefix(ctx.lang.visibility[visibility], a.isStatic && 'static')}${type} ${a.name} { get;${a.isReadOnly ? '' : ' set;'} }${value}`];
        }
        return [`${prefix(ctx.lang.visibility[visibility], a.isStatic && 'static', a.isReadOnly && 'readonly')}${type} ${a.name}${valueOf(ctx, a.default)};`];
    },
    params(o, ctx) {
        return o.params.map((p) => `${p.direction === 'out' ? 'out ' : p.direction === 'inout' ? 'ref ' : ''}${typeOf(ctx, p.type, p.card)} ${p.name}${valueOf(ctx, p.default)}`).join(', ');
    },
    operation(spec, o, ctx) {
        const params = csharp.params(o, ctx);
        if (o.isConstructor) {
            if (spec.kind === 'interface') return [];
            return [`${prefix(ctx.lang.visibility[o.visibility ?? OPERATION_DEFAULT])}${spec.name}(${params})`, '{', '}'];
        }
        const signature = `${returnOf(ctx, o.returnType)} ${o.name}(${params})`;
        if (spec.kind === 'interface') return [`${signature};`];
        const mods = prefix(ctx.lang.visibility[o.visibility ?? OPERATION_DEFAULT], o.isStatic && 'static', o.isAbstract && 'abstract');
        if (o.isAbstract) return [`${mods}${signature};`];
        return [`${mods}${signature}`, '{', ctx.lang.indent + stub(ctx), '}'];
    },
    file(spec, body, ctx) {
        const usings = new Set();
        const own = ctx.packageOf(spec);
        for (const name of ctx.used) {
            const other = ctx.resolve(name, spec);
            if (other) { const pkg = ctx.importedPackage(name, other, own); if (pkg) usings.add(pkg); }
            else if (!ctx.known(name) && ctx.lang.imports[name]) usings.add(ctx.lang.imports[name]);
        }
        for (const name of ctx.library) if (!ctx.hides(name, spec)) usings.add(ctx.lang.imports[name]);
        const order = (a, b) => (a.startsWith('System') === b.startsWith('System') ? a.localeCompare(b) : a.startsWith('System') ? -1 : 1);
        const lines = usings.size ? [...[...usings].sort(order).map((u) => `using ${u};`), ''] : [];
        if (!spec.package) return [...lines, ...body];
        return [...lines, `namespace ${spec.package}`, '{', ...body.map((l) => (l ? ctx.lang.indent + l : l)), '}'];
    },
};

/* ───────────────────────── TypeScript ───────────────────────── */

/** A module path between quotes: `%`, `#`, `?` and `\` would be read as something else in it, a quote would end it. */
export function moduleLiteral(path) {
    const text = String(path).replace(/[%#?\\\u0000-\u001f\u2028\u2029]/g, (ch) => encodeURIComponent(ch));
    return `'${text.replace(/'/g, () => "\\'")}'`;
}

/** `./Order`, `../shop/Order.js`: from the file `fromPath` to the file `toPath`, with `suffix` for its extension. */
export function importPath(fromPath, toPath, suffix) {
    const from = fromPath.split('/').slice(0, -1);
    const to = toPath.replace(/\.[^./]+$/, '').split('/');
    let common = 0;
    while (common < from.length && common < to.length - 1 && from[common] === to[common]) common += 1;
    const up = from.length - common;
    const rest = to.slice(common).join('/');
    return `${up ? '../'.repeat(up) : './'}${rest}${suffix}`;
}

function scriptImports(spec, ctx, names) {
    const lines = new Map();
    for (const name of names) {
        const other = ctx.resolve(name, spec);
        if (!other) continue;
        const top = ctx.topOf(other);
        if (top === ctx.topOf(spec)) continue;
        const place = ctx.placeOf(top);
        if (!place) { ctx.missing(name); continue; }                       // it has no file: an import would point at nothing
        lines.set(top.name, `import { ${top.name} } from ${moduleLiteral(importPath(ctx.placeOf(spec).path, place.path, ctx.lang.importSuffix || ''))};`);
    }
    return [...lines.keys()].sort().map((key) => lines.get(key));
}

const typescript = {
    detached: true,
    wrap(owner, lines, ctx) { return [`export namespace ${owner} {`, ...lines.map((line) => (line ? ctx.lang.indent + line : line)), '}']; },
    base(spec, ctx, extra = { supers: [], interfaces: [] }) {
        const supers = [...spec.supers, ...extra.supers];
        const interfaces = [...spec.interfaces, ...extra.interfaces];
        refs(ctx, [...supers, ...interfaces]);
        if (spec.kind === 'interface') { const all = [...supers, ...interfaces]; return all.length ? ` extends ${all.join(', ')}` : ''; }
        superclass(ctx, supers);
        const rest = [...supers.slice(1), ...interfaces];
        return `${supers.length ? ` extends ${supers[0]}` : ''}${rest.length ? ` implements ${rest.join(', ')}` : ''}`;
    },
    header(spec, ctx) {
        const generics = genericList(spec, 'bounds');
        if (spec.kind === 'interface') return [`export interface ${spec.name}${generics}${typescript.base(spec, ctx)} {`];
        return [`export ${prefix(isAbstractType(spec) && 'abstract')}class ${spec.name}${generics}${typescript.base(spec, ctx)} {`];
    },
    enumeration(spec, ctx) {
        return [`export enum ${spec.name} {`, ...spec.literals.map((l) => `${ctx.lang.indent}${l},`), '}'];
    },
    attribute(spec, a, ctx) {
        const optional = a.card === 'optional';
        const type = typeOf(ctx, a.type, optional ? 'one' : a.card);
        if (spec.kind === 'interface') return [`${prefix((a.isReadOnly || a.isDerived) && 'readonly')}${a.name}${optional ? '?' : ''}: ${type};`];
        if (a.isDerived) {
            const head = prefix(ctx.lang.visibility[a.visibility ?? OPERATION_DEFAULT], a.isStatic && 'static');
            return [`${head}get ${a.name}(): ${typeOf(ctx, a.type, a.card)} {`, ctx.lang.indent + stub(ctx), '}'];
        }
        const head = prefix(ctx.lang.visibility[a.visibility ?? ATTRIBUTE_DEFAULT], a.isStatic && 'static', a.isReadOnly && 'readonly');
        return [`${head}${a.name}${optional ? '?' : ''}: ${type}${valueOf(ctx, a.default)};`];
    },
    params(o, ctx) { return o.params.map((p) => `${p.name}: ${typeOf(ctx, p.type, p.card)}${valueOf(ctx, p.default)}`).join(', '); },
    operation(spec, o, ctx) {
        const params = typescript.params(o, ctx);
        const visibility = ctx.lang.visibility[o.visibility ?? OPERATION_DEFAULT];
        if (o.isConstructor) {
            if (spec.kind === 'interface') return [];
            return [`${prefix(visibility)}constructor(${params}) {`, ...(spec.supers.length ? [`${ctx.lang.indent}super();`] : []), '}'];
        }
        const signature = `${o.name}(${params}): ${returnOf(ctx, o.returnType)}`;
        if (spec.kind === 'interface') return [`${signature};`];
        if (o.isAbstract) return [`${prefix(visibility, o.isStatic && 'static', 'abstract')}${signature};`];
        return [`${prefix(visibility, o.isStatic && 'static')}${signature} {`, ctx.lang.indent + stub(ctx), '}'];
    },
    file(spec, body, ctx) {
        const imports = scriptImports(spec, ctx, new Set([...ctx.used, ...ctx.values]));
        return imports.length ? [...imports, '', ...body] : body;
    },
};

/* ───────────────────────── JavaScript ───────────────────────── */

const ACCESS_TAG = { '#': '@protected', '~': '@package' };

const javascript = {
    detached: true,
    wrap(owner, lines) { return lines; },
    close(owner) { return owner ? '};' : '}'; },
    /** Only a superclass exists at run time; interfaces are stated in the doc comment. */
    base(spec, ctx, extra = { supers: [], interfaces: [] }) {
        const supers = [...spec.supers, ...extra.supers];
        refs(ctx, supers.slice(0, 1));
        superclass(ctx, supers);
        return supers.length ? ` extends ${supers[0]}` : '';
    },
    header(spec, ctx, nested, owner) {
        const tags = [
            spec.kind === 'interface' && '@interface',
            spec.kind !== 'interface' && isAbstractType(spec) && '@abstract',
            ...spec.interfaces.map((name) => `@implements {${name}}`),
            ...spec.supers.slice(1).map((name) => `@implements {${name}}`),
            ...spec.templateParams.map((p) => `@template ${parseTemplateParam(p).name}`),
        ];
        const opening = owner ? `${owner}.${spec.name} = class ${spec.name}` : `export class ${spec.name}`;
        return [...jsDocBlock(tags), `${opening}${javascript.base(spec, ctx)} {`];
    },
    enumeration(spec, ctx, owner) {
        const opening = owner ? `${owner}.${spec.name}` : `export const ${spec.name}`;
        // without a constant yet, only the tag says that the empty object is an enumeration
        return [...(spec.literals.length ? [] : ['/** @enum {string} */']), `${opening} = Object.freeze({`, ...spec.literals.map((l) => `${ctx.lang.indent}${l}: '${l}',`), '});'];
    },
    name(member, fallback) { return (member.visibility ?? fallback) === '-' ? `#${member.name}` : member.name; },
    attribute(spec, a, ctx) {
        const type = renderType(a.type, a.card, ctx.lang);
        const access = ACCESS_TAG[a.visibility] || null;
        if (a.isDerived) {
            const doc = jsDocBlock([`@returns {${type}}`, access]);
            return [...doc, `${prefix(a.isStatic && 'static')}get ${javascript.name(a, OPERATION_DEFAULT)}() {`, ctx.lang.indent + stub(ctx), '}'];
        }
        const doc = jsDocBlock([`@type {${type}}`, access, a.isReadOnly && '@readonly']);
        const name = spec.kind === 'interface' ? a.name : javascript.name(a, ATTRIBUTE_DEFAULT);
        return [...doc, `${prefix(a.isStatic && 'static')}${name}${valueOf(ctx, a.default)};`];
    },
    params(o, ctx) { return o.params.map((p) => `${p.name}${valueOf(ctx, p.default)}`).join(', '); },
    operation(spec, o, ctx) {
        const params = javascript.params(o, ctx);
        const tags = o.params.map((p) => {
            const type = renderType(p.type, p.card === 'optional' ? 'one' : p.card, ctx.lang);
            const name = p.default !== undefined ? `[${p.name}=${p.default}]` : p.card === 'optional' ? `[${p.name}]` : p.name;
            return `@param {${type}} ${name}`;
        });
        if (o.isConstructor) {
            if (spec.kind === 'interface') return [];
            return [...jsDocBlock(tags), `constructor(${params}) {`, ...(spec.supers.length ? [`${ctx.lang.indent}super();`] : []), '}'];
        }
        if (!isVoid(o.returnType, ctx.lang)) tags.push(`@returns {${mapTypeText(o.returnType, ctx.lang)}}`);
        if (o.isAbstract) tags.push('@abstract');
        if (ACCESS_TAG[o.visibility]) tags.push(ACCESS_TAG[o.visibility]);
        return [...jsDocBlock(tags), `${prefix(o.isStatic && 'static')}${javascript.name(o, OPERATION_DEFAULT)}(${params}) {`, ctx.lang.indent + stub(ctx), '}'];
    },
    file(spec, body, ctx) {
        const imports = scriptImports(spec, ctx, ctx.values);
        return imports.length ? [...imports, '', ...body] : body;
    },
};

const DIALECTS = { java, csharp, typescript, javascript };

/* ───────────────────────── assembling ───────────────────────── */

/**
 * @param {Function|null} where   spec → { path, package } of the file it is or will be in, null when it has none; without
 *                                this function every type is where a fresh project puts it
 * @param {boolean} strict         files that exist are updated: one of several types of a name is not picked on a guess
 * @param {Function} report       told about a name that could not be given an import line: (code, name)
 */
function createContext(lang, all, { where = null, strict = false, report = () => {} } = {}) {
    const byLocal = new Map();
    for (const spec of all) {
        const key = localName(spec);
        if (!byLocal.has(key)) byLocal.set(key, []);
        byLocal.get(key).push(spec);
        if (spec.outer && !byLocal.has(spec.name)) byLocal.set(spec.name, [spec]);        // a nested type by its short name
    }
    const ctx = {
        lang, ...createRefs(),
        known: (name) => byLocal.has(name),
        resolve(name, from) {
            const candidates = byLocal.get(name);
            if (!candidates) return null;
            const near = candidates.find((s) => s.package === from.package);
            if (!near && strict && candidates.length > 1) { ctx.missing(name); return null; }
            return near || candidates[0];
        },
        /** A type of the model stands where the library's was meant: `List<Item>` next to a class List of its own. */
        hides(name, from) {
            const hidden = (byLocal.get(name) || []).some((s) => ctx.packageOf(s) === ctx.packageOf(from));
            if (hidden) report('hidden', name);
            return hidden;
        },
        missing: (name) => report('import', name),
        topOf(spec) {
            if (!spec.outer) return spec;
            const outer = spec.outer.split('.')[0];
            return all.find((s) => !s.outer && s.name === outer && s.package === spec.package) || spec;
        },
        placeOf(spec) { const top = ctx.topOf(spec); return where ? where(top) : { path: filePath(top, lang), package: top.package }; },
        packageOf(spec) { return (where && where(ctx.topOf(spec))?.package) ?? spec.package; },
        /** The package to import a type from: '' when it is the same one, or when the type is in no file. */
        importedPackage(name, spec, own) {
            const pkg = ctx.packageOf(spec);
            if (!pkg || pkg === own) return '';
            if (ctx.placeOf(spec)) return pkg;
            ctx.missing(name);
            return '';
        },
    };
    return ctx;
}

export function filePath(spec, lang) {
    const packagePath = spec.package ? `${spec.package.split('.').join('/')}/` : '';
    return lang.filePath.replace(/\{(packagePath|name)\}/g, (slot, key) => (key === 'name' ? spec.name : packagePath));
}

function handOver(ctx, used, refs) {
    if (used) for (const name of [...ctx.library, ...ctx.used]) used.add(name);
    if (refs) for (const key of ['used', 'library', 'values']) for (const name of ctx[key]) refs[key].add(name);
}

/** The lines of one attribute or operation, not indented. `refs` (createRefs) takes down what they refer to. */
export function memberLines(spec, member, lang, { used = null, refs: into = null } = {}) {
    const ctx = createContext(lang, [spec]);
    const dialect = DIALECTS[lang.dialect];
    const lines = member.params ? dialect.operation(spec, member, ctx) : dialect.attribute(spec, member, ctx);
    handOver(ctx, used, into);
    return lines;
}

/** The base clause of a type header (with its leading space), '' when there is none. */
export function baseClause(spec, lang, extra = { supers: [], interfaces: [] }) {
    return DIALECTS[lang.dialect].base(spec, createContext(lang, [spec]), extra);
}

/** Parameter list text of an operation (inside the parentheses). */
export function paramsText(operation, lang, { used = null, refs: into = null } = {}) {
    const ctx = createContext(lang, []);
    const text = DIALECTS[lang.dialect].params(operation, ctx);
    handOver(ctx, used, into);
    return text;
}

function typeLines(spec, ctx, children, nested = false, owner = '') {
    const dialect = DIALECTS[ctx.lang.dialect];
    if (spec.kind === 'enumeration') return dialect.enumeration(spec, ctx, owner);
    const head = dialect.header(spec, ctx, nested, owner);
    const blocks = [];
    // an attribute written as an accessor signature reads as an operation and is spaced like one
    const add = (lines, group) => { if (lines.length) blocks.push({ lines, group: group === 'field' && /\)\s*[;{]?$/.test(lines[0]) ? 'operation' : group }); };
    // a derived attribute with an operation of the same name is that operation: one declaration, not two
    const computed = (a) => a.isDerived && spec.operations.some((o) => o.name === a.name && !o.params.length);
    for (const a of spec.attributes) if (!a.isDerived) add(dialect.attribute(spec, a, ctx), 'field');
    for (const o of spec.operations) if (o.isConstructor) add(dialect.operation(spec, o, ctx), 'operation');
    for (const a of spec.attributes) if (a.isDerived && !computed(a)) add(dialect.attribute(spec, a, ctx), 'operation');
    for (const o of spec.operations) if (!o.isConstructor) add(dialect.operation(spec, o, ctx), 'operation');
    if (!dialect.detached) for (const child of children.get(spec) || []) add(typeLines(child, ctx, children, true), 'type');
    const body = [];
    blocks.forEach((block, i) => {
        const previous = blocks[i - 1];
        if (previous && (block.lines.length > 1 || previous.lines.length > 1 || block.group !== previous.group)) body.push('');
        body.push(...block.lines);
    });
    return [...head, ...body.map((line) => (line ? ctx.lang.indent + line : line)), dialect.close?.(owner) ?? '}'];
}

/** The declarations that follow an outer type where nesting is not written inside it (TypeScript, JavaScript). */
function detachedLines(spec, owner, ctx, children) {
    const dialect = DIALECTS[ctx.lang.dialect];
    const lines = ['', ...dialect.wrap(owner, typeLines(spec, ctx, children, true, owner), ctx)];
    for (const child of children.get(spec) || []) lines.push(...detachedLines(child, `${owner}.${spec.name}`, ctx, children));
    return lines;
}

/** A top-level type with everything nested in it. */
function declarationLines(spec, ctx, children) {
    const lines = typeLines(spec, ctx, children);
    if (DIALECTS[ctx.lang.dialect].detached) for (const child of children.get(spec) || []) lines.push(...detachedLines(child, spec.name, ctx, children));
    return lines;
}

function childrenOf(specs) {
    const children = new Map();
    const tops = [];
    for (const spec of specs) {
        const parent = spec.outer ? specs.find((s) => s.package === spec.package && localName(s) === spec.outer) : null;
        if (!parent) { tops.push(spec); continue; }
        if (!children.has(parent)) children.set(parent, []);
        children.get(parent).push(spec);
    }
    return { children, tops };
}

/**
 * Types whose outer type is already declared in the code (and is not among `specs`).
 * @returns {{ spec: object, inside: boolean, lines: string[] }[]} `inside`: the lines belong in the outer type's body;
 *          otherwise they follow the outer type
 */
export function emitNested(specs, lang, { all = specs, used = null, refs: into = null } = {}) {
    const dialect = DIALECTS[lang.dialect];
    const { children, tops } = childrenOf(specs);
    const out = [];
    for (const spec of tops) {
        if (!spec.outer) continue;
        const ctx = createContext(lang, all);
        const lines = dialect.detached ? detachedLines(spec, spec.outer, ctx, children).slice(1) : typeLines(spec, ctx, children, true);
        handOver(ctx, used, into);
        out.push({ spec, inside: !dialect.detached, lines });
    }
    return out;
}

/**
 * @param {object[]} specs  the types to write
 * @param {object} lang     createLanguage(...)
 * @param {{ all?: object[], where?: Function, report?: Function }} options  `all`: every known type, for resolving
 *        references to types that are not written; `where(spec)` → { path, package } | null: which file a type is in when
 *        that is not the conventional place (null: in none, so nothing may import it); `report(code, name, spec)` is told
 *        about names that got no import line for that reason
 * @returns {{ path: string, text: string, keys: string[] }[]}
 */
export function emitFiles(specs, lang, { all = specs, where = null, report = () => {} } = {}) {
    const dialect = DIALECTS[lang.dialect];
    const { children, tops } = childrenOf(specs);
    // every path first: an import has to name the file as it will be called, also when a name was taken
    const paths = new Map();
    const taken = new Set();
    for (const spec of tops) {
        const natural = where?.(spec)?.path || filePath(spec, lang);
        let path = natural;
        for (let n = 2; taken.has(path.toLowerCase()); n += 1) path = natural.replace(/(\.[^./]*)?$/, (ext) => `_${n}${ext}`);
        taken.add(path.toLowerCase());
        paths.set(spec.key, path);
    }
    const place = (spec) => {
        const known = where ? where(spec) : { path: filePath(spec, lang), package: spec.package };
        return known && paths.has(spec.key) ? { ...known, path: paths.get(spec.key) } : known;
    };
    return tops.map((spec) => {
        const ctx = createContext(lang, all, { where: place, strict: !!where, report: (code, name) => report(code, name, spec) });
        const lines = dialect.file(spec, declarationLines(spec, ctx, children), ctx);
        const keys = [spec.key];
        const collect = (s) => { for (const child of children.get(s) || []) { keys.push(child.key); collect(child); } };
        collect(spec);
        return { path: paths.get(spec.key), text: `${lines.join('\n')}\n`, keys };
    });
}
