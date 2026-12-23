/**
 * spec.js — the meeting point of the two directions: a language-neutral description of a classifier.
 *
 *   specsFromModel(doc, …)     UML model → TypeSpec[]     (what the code should declare)
 *   specsFromCode(files, lang) parsed source → TypeSpec[] (what the code does declare)
 *
 * Generating code prints specs (emit.js); importing code merges specs into the model (to-uml.js); updating code
 * compares the two lists member by member and edits only what differs (sync.js).
 *
 * TypeSpec { key, id, kind: class|interface|enumeration|datatype, name, outer, package, isAbstract, stereotypes[],
 *            templateParams[], supers[], interfaces[], bases[]|null, attributes[], operations[], literals[],
 *            source (ParsedType) | null, file, relation? }
 *            relation: true = the spec stands for an association that has attributes or operations of its own (an
 *            association class); `id` is then the relation's id and two attributes (endOf) refer to the joined classes
 * AttrSpec { name, rawName?, visibility, type, card, multiplicity, isStatic, isReadOnly, isDerived, default, relation, source }
 * OpSpec   { name, rawName?, visibility, returnType, isStatic, isAbstract, isConstructor, params[], source }
 * ParamSpec{ name, type, card, direction, default }
 *            name: of the model, as new code would spell it (an identifier; rawName is what the model says); of the code, as it
 *            stands there, which a script allows to be `'page-next'` or `404`. The two are compared with memberKey
 *
 * `card` is one | optional | many (see types.js). `visibility` is + - # ~ or null (not stated).
 */
import { createIndex, getDiagram } from '../model/document.js';
import { cardOf, typeShape, sameType, isVoid, normalizeType, unqualify, toIdentifier, nameKey, lowerFirst, simpleName, parseGeneric, parseTemplateParam } from './types.js';
import { parseJsDoc } from './jsdoc.js';

export const CLASSIFIER_KINDS = ['class', 'interface', 'enumeration', 'datatype'];
const CLASSIFIERS = new Set(CLASSIFIER_KINDS);

export const qualifiedName = (spec) => [spec.package, spec.outer, spec.name].filter(Boolean).join('.');
/** A class that declares an abstract operation is abstract whether or not the model says so. */
export const isAbstractType = (spec) => spec.kind === 'class' && (spec.isAbstract || spec.operations.some((o) => o.isAbstract));
/** The accessor methods that stand for an attribute where the language has no property syntax (Java). */
export const accessorNames = (attribute) => {
    const name = attribute.name ? attribute.name[0].toUpperCase() + attribute.name.slice(1) : '';
    return [`get${name}`, `is${name}`];
};
/** Name inside its package: `Outer.Inner` for a nested type. */
export const localName = (spec) => [spec.outer, spec.name].filter(Boolean).join('.');
const rawName = (member) => member.rawName ?? member.name;
/** What members of the model and of the code are compared by. */
export const memberKey = (member) => nameKey(rawName(member));

/** Whether two operations read from the code take the same types. */
export const sameParameters = (a, b) => a.params.length === b.params.length
    && a.params.every((p, i) => p.type === b.params[i].type && p.card === b.params[i].card && p.direction === b.params[i].direction);
const isPartial = (operation) => !!operation.source?.mods.some((m) => m.v === 'partial');
/** The definition and the implementation of a C# partial method: two declarations of one operation. */
export const isPartialTwin = (a, b) => a !== b && isPartial(a) && isPartial(b) && a.name === b.name && sameParameters(a, b);

/* ───────────────────────── model → specs ───────────────────────── */

/** Dotted name of the packages an element sits in (outermost first), '' at the top level. */
export function packageOf(doc, id, index = createIndex(doc)) {
    const names = [];
    const guard = new Set();
    let cursor = id;
    for (;;) {
        const owner = doc.model.elements.find((el) => el.members?.includes(cursor));
        if (!owner || guard.has(owner.id)) break;
        guard.add(owner.id);
        if (owner.kind === 'package' && owner.name) names.unshift(String(owner.name).trim().split('.').map((part) => toIdentifier(part, '')).filter(Boolean).join('.'));
        cursor = owner.id;
    }
    return names.filter(Boolean).join('.');
}

/** The field an association end gives the class at its other end, or null when the end is not navigable. */
function endField(end, typeName) {
    if (!end || end.navigable === false) return null;
    if (!end.role && end.navigable !== true) return null;
    const card = cardOf(end.multiplicity);
    const name = end.role ? toIdentifier(end.role) : `${lowerFirst(toIdentifier(typeName))}${card === 'many' ? 's' : ''}`;
    return { name, rawName: end.role ? String(end.role).trim() : name, visibility: end.visibility || null, type: typeName, card, multiplicity: end.multiplicity || undefined };
}

/**
 * @param {object} doc
 * @param {{ scope?: 'document'|'diagram', diagramId?: string }} options  diagram = only the classifiers that diagram shows
 * @returns {object[]} TypeSpec list in model order
 */
export function specsFromModel(doc, { scope = 'document', diagramId = null } = {}) {
    // A list that is not there, and {} as some programs write an empty one, is empty. Anything else is an error: read as
    // empty it would take the members away from the source code the model is compared with.
    const listOf = (item, key) => {
        const list = item[key];
        if (Array.isArray(list)) return list;
        if (list === undefined || list === null || (typeof list === 'object' && !Object.keys(list).length)) return [];
        throw new TypeError(`"${key}" of ${item.name || item.id} is not a list`);
    };
    const stereotypesOf = (item) => listOf(item, 'stereotypes').filter((name) => typeof name === 'string');
    const index = createIndex(doc);
    const diagram = scope === 'diagram' ? getDiagram(doc, diagramId) : null;
    const shown = diagram ? new Set((diagram.nodes || []).map((v) => v.ref)) : null;
    const classifiers = doc.model.elements.filter((el) => CLASSIFIERS.has(el.kind) && String(el.name || '').trim());

    // names first: a nested type is written Outer.Inner and needs to know that Outer exists
    const draft = classifiers.map((el) => {
        const parts = String(el.name).trim().split('.').map((part) => toIdentifier(part, '')).filter(Boolean);
        return { el, parts, package: packageOf(doc, el.id, index) };
    }).filter((d) => d.parts.length);
    const locals = new Set(draft.map((d) => `${d.package}|${d.parts.join('.')}`));
    const nameOf = new Map();
    for (const d of draft) {
        const outer = d.parts.length > 1 && locals.has(`${d.package}|${d.parts.slice(0, -1).join('.')}`) ? d.parts.slice(0, -1).join('.') : '';
        nameOf.set(d.el.id, { name: outer ? d.parts[d.parts.length - 1] : d.parts.join(''), outer, package: d.package });
    }

    const attributesOf = (list) => list.filter((a) => a?.name).map((a) => ({
        name: toIdentifier(a.name), rawName: String(a.name).trim(), visibility: a.visibility || null, type: a.type || '', card: cardOf(a.multiplicity), multiplicity: a.multiplicity,
        isStatic: a.isStatic === true, isReadOnly: a.isReadOnly === true, isDerived: a.isDerived === true,
        default: a.default === undefined || a.default === null || a.default === '' ? undefined : String(a.default), relation: null, source: null,
    }));
    const operationsOf = (list, typeName) => list.filter((o) => o?.name).map((o) => ({
        name: toIdentifier(o.name), rawName: String(o.name).trim(), visibility: o.visibility || null, returnType: o.returnType || '',
        isStatic: o.isStatic === true, isAbstract: o.isAbstract === true, isConstructor: toIdentifier(o.name) === typeName && !o.returnType,
        params: listOf(o, 'params').filter((p) => p && p.direction !== 'return').map((p, i) => ({
            name: toIdentifier(p.name || `arg${i + 1}`), type: p.type || '', card: cardOf(p.multiplicity), direction: p.direction || 'in',
            default: p.default === undefined || p.default === null || p.default === '' ? undefined : String(p.default),
        })),
        source: null,
    }));
    const specs = new Map();
    for (const { el } of draft) {
        const names = nameOf.get(el.id);
        specs.set(el.id, {
            key: el.id, id: el.id, kind: el.kind, ...names,
            isAbstract: el.isAbstract === true,
            stereotypes: stereotypesOf(el),
            templateParams: [...(el.templateParams || [])],
            supers: [], interfaces: [], bases: null,
            attributes: el.kind === 'enumeration' ? [] : attributesOf(listOf(el, 'attributes')),
            operations: el.kind === 'enumeration' ? [] : operationsOf(listOf(el, 'operations'), names.name),
            literals: el.kind === 'enumeration' ? listOf(el, 'literals').map((l) => toIdentifier(l)).filter(Boolean) : [],
            rawLiterals: el.kind === 'enumeration' ? listOf(el, 'literals').map((l) => String(l ?? '').trim()) : [],
            source: null, file: null,
        });
    }

    const display = (id) => { const n = nameOf.get(id); return n ? [n.outer, n.name].filter(Boolean).join('.') : null; };
    for (const rel of doc.model.relations) {
        const source = specs.get(rel.source);
        const target = specs.get(rel.target);
        if (!source || !target) continue;
        if (rel.kind === 'generalization') { if (!source.supers.includes(display(rel.target))) source.supers.push(display(rel.target)); }
        else if (rel.kind === 'realization') { if (!source.interfaces.includes(display(rel.target))) source.interfaces.push(display(rel.target)); }
        else if (rel.kind === 'association') {
            const add = (owner, end, endName, other) => {
                if (owner.kind === 'enumeration') return;
                const field = endField(end, display(other.id));
                if (!field || owner.attributes.some((a) => a.name === field.name)) return;
                owner.attributes.push({ ...field, isStatic: false, isReadOnly: false, isDerived: false, default: undefined, relation: { id: rel.id, end: endName }, source: null });
            };
            add(source, rel.targetEnd, 'targetEnd', target);
            if (rel.source !== rel.target || rel.sourceEnd?.role !== rel.targetEnd?.role) add(target, rel.sourceEnd, 'sourceEnd', source);
        }
    }
    // An association with attributes or operations of its own is an entity too (UML association class): in code it
    // is a class that refers to the two classes it joins and carries those members.
    const entities = [];
    const takenNames = new Set([...specs.values()].map((s) => `${s.package}|${s.name}`));
    for (const rel of doc.model.relations) {
        if (rel.kind !== 'association' || !(listOf(rel, 'attributes').length || listOf(rel, 'operations').length)) continue;
        const source = specs.get(rel.source);
        const target = specs.get(rel.target);
        if (!source || !target) continue;
        const name = toIdentifier(rel.name || `${source.name}${target.name}`);
        if (takenNames.has(`${source.package}|${name}`)) continue;        // a class of that name already says it
        takenNames.add(`${source.package}|${name}`);
        const own = attributesOf(listOf(rel, 'attributes'));
        const same = rel.source === rel.target;
        const ends = [['source', source, same ? 'source' : lowerFirst(source.name)], ['target', target, same ? 'target' : lowerFirst(target.name)]]
            .filter(([, , field]) => !own.some((a) => a.name === field))
            .map(([endOf, spec, field]) => ({
                name: field, visibility: null, type: display(spec.id), card: 'one', multiplicity: undefined, isStatic: false, isReadOnly: false,
                isDerived: false, default: undefined, relation: null, source: null, endOf,
            }));
        entities.push({
            key: rel.id, id: rel.id, relation: true, kind: 'class', name, outer: '', package: source.package, isAbstract: false,
            stereotypes: stereotypesOf(rel), templateParams: [], supers: [], interfaces: [], bases: null,
            attributes: [...ends, ...own], operations: operationsOf(listOf(rel, 'operations'), name), literals: [], source: null, file: null,
        });
    }
    const list = [...specs.values(), ...entities];
    if (!shown) return list;
    const lines = new Set((diagram.edges || []).map((v) => v.ref));
    return list.filter((spec) => (spec.relation ? lines.has(spec.id) : shown.has(spec.id)));
}

/* ───────────────────────── code → specs ───────────────────────── */

/** An initialiser that is worth showing as a UML default: a literal or a plain (qualified) name. */
export function simpleLiteral(init, { names = true } = {}) {
    const text = String(init ?? '').trim();
    if (!text || text.length > 60) return undefined;
    if (/^-?\d[\w.]*$/.test(text) || /^(true|false|null)$/.test(text)) return text;
    if (/^"(?:[^"\\\n]|\\.)*"$/.test(text) || /^'(?:[^'\\\n]|\\.)*'$/.test(text)) return text;
    if (names && text !== 'undefined' && /^[\p{L}_$][\p{L}\p{Nd}_$]*(\.[\p{L}_$][\p{L}\p{Nd}_$]*)*$/u.test(text)) return text;
    return undefined;
}

function inferType(init) {
    const text = String(init ?? '').trim();
    if (!text) return '';
    if (/^-?\d/.test(text) && /^-?[\d._]+(e[+-]?\d+)?n?$/i.test(text)) return 'number';
    if (/^(true|false)$/.test(text)) return 'boolean';
    if (/^"(?:[^"\\\n]|\\.)*"$/.test(text) || /^'(?:[^'\\\n]|\\.)*'$/.test(text) || /^`[^`$]*`$/.test(text)) return 'string';
    if (/^\/(?![/*])/.test(text)) return 'RegExp';
    const created = /^new\s+([\p{L}_$][\p{L}\p{Nd}_$.]*)\s*([(<])/u.exec(text);
    if (!created) return '';
    if (created[2] === '(') return created[1];
    // new Map<string, number[]>(): keep the type arguments
    let depth = 0;
    for (let i = created[0].length - 1; i < text.length; i += 1) {
        if (text[i] === '<') depth += 1;
        else if (text[i] === '>') { depth -= 1; if (depth === 0) return normalizeType(text.slice(text.indexOf(created[1]), i + 1)); }
    }
    return created[1];
}

function visibilityOf(words, lang, implicitKey, access = null) {
    if (words.includes('public') || access === 'public') return '+';
    if (words.includes('protected') || access === 'protected') return '#';
    if (words.includes('private') || access === 'private') return '-';
    if (words.includes('internal') || access === 'package') return '~';
    return lang.implicit[implicitKey];
}

function kindOfParsed(type, doc) {
    if (type.kind === 'interface' || doc.flags.has('interface')) return 'interface';
    if (type.kind === 'enum') return 'enumeration';
    if (type.kind === 'struct') return 'datatype';
    return 'class';
}

function attributeOf(member, lang, inInterface, doc = parseJsDoc(member.doc)) {
    const words = member.mods.map((m) => m.v);
    const scripted = lang.dialect === 'typescript' || lang.dialect === 'javascript';
    const isPrivateName = member.name.startsWith('#');
    const declared = member.typeText || doc.type || (scripted ? inferType(member.init) : '');
    const shape = typeShape(declared, lang);
    if (shape.card === 'one' && (member.optional || doc.optional)) shape.card = 'optional';
    const isConst = words.includes('const');
    // a field of a Java interface is implicitly `public static final`: that is how the language spells an interface
    // attribute, not something the author chose, so it is not read as {static, readOnly}
    const javaInterfaceField = lang.dialect === 'java' && inInterface;
    const computed = member.kind === 'property' && !!member.accessors && !member.accessors.auto;
    const readonlyProperty = member.kind === 'property' && !!member.accessors && !member.accessors.set;
    return {
        name: member.name.replace(/^#/, ''),
        visibility: isPrivateName ? '-' : visibilityOf(words, lang, inInterface ? 'interfaceMember' : 'member', doc.access),
        type: shape.type, card: shape.card, multiplicity: undefined,
        isStatic: !javaInterfaceField && (words.includes('static') || isConst),
        isReadOnly: !javaInterfaceField && (words.includes('final') || words.includes('readonly') || isConst || readonlyProperty || doc.flags.has('readonly')),
        isDerived: computed && readonlyProperty,
        default: simpleLiteral(member.init, { names: !member.implicit }),
        relation: null, source: member,
    };
}

function operationOf(member, type, lang, inInterface) {
    const doc = parseJsDoc(member.doc);
    const words = member.mods.map((m) => m.v);
    const isPrivateName = member.name.startsWith('#');
    const isConstructor = member.kind === 'constructor';
    const scripted = lang.dialect === 'typescript' || lang.dialect === 'javascript';
    // a type predicate (`x is T`, `asserts x`) is a boolean to anyone reading a diagram
    const declared = member.typeText || doc.returns;
    const returned = scripted && /^(asserts\s|[\p{L}_$][\p{L}\p{Nd}_$]*\s+is\s)/u.test(declared) ? 'boolean' : declared;
    return {
        name: isConstructor ? type.name : member.name.replace(/^#/, ''),
        visibility: isPrivateName ? '-' : visibilityOf(words, lang, inInterface ? 'interfaceMember' : 'member', doc.access),
        returnType: isConstructor || isVoid(returned, lang) ? '' : unqualify(normalizeType(returned)),
        isStatic: words.includes('static'),
        isAbstract: !inInterface && (words.includes('abstract') || doc.flags.has('abstract')),
        isConstructor,
        params: member.params.map((p) => {
            const info = doc.params.get(p.name);
            const shape = typeShape(p.typeText || info?.type || (scripted ? inferType(p.default) : ''), lang);
            if (p.rest || info?.rest) shape.card = 'many';
            else if (shape.card === 'one' && (p.optional || info?.optional) && p.default === null) shape.card = 'optional';
            const mods = p.mods || [];
            return {
                name: p.name, type: shape.type, card: shape.card,
                direction: mods.includes('out') ? 'out' : mods.includes('ref') ? 'inout' : 'in',
                default: simpleLiteral(p.default ?? info?.default ?? null),
            };
        }),
        source: member,
    };
}

function specOfParsed(type, lang, file, outerPath) {
    const doc = parseJsDoc(type.doc);
    const words = type.mods.map((m) => m.v);
    const kind = kindOfParsed(type, doc);
    const inInterface = kind === 'interface';
    const spec = {
        key: null, id: null, kind, name: type.name, outer: outerPath, package: type.package || '',
        isAbstract: kind === 'class' && (words.includes('abstract') || doc.flags.has('abstract')),
        stereotypes: [],
        templateParams: type.typeParams.length ? [...type.typeParams] : [...doc.templates],
        supers: [], interfaces: [], bases: null,
        attributes: [], operations: [], literals: type.literals.map((l) => l.name),
        source: type, file,
    };
    if (type.kind === 'record') spec.stereotypes.push('record');
    if (kind === 'class' && lang.dialect === 'csharp' && words.includes('static')) spec.stereotypes.push('utility');

    if (kind === 'enumeration') { /* an enum's base is its underlying type, not a classifier */ }
    else if (type.bases.length) spec.bases = type.bases.map((b) => b.name);
    else {
        spec.supers = type.extends.map((b) => b.name);
        spec.interfaces = [...type.implements.map((b) => b.name), ...doc.implements.map((name) => simpleName(name))];
    }
    if (kind === 'enumeration') return spec;

    // record components and TypeScript parameter properties are fields declared in a parameter list
    for (const p of type.components || []) {
        if (type.kind !== 'record') continue;
        const shape = typeShape(p.typeText, lang);
        spec.attributes.push({ name: p.name, visibility: '+', type: shape.type, card: shape.card, isStatic: false, isReadOnly: true, isDerived: false, default: undefined, relation: null, source: null, component: true });
    }
    const fields = type.members.filter((m) => m.kind === 'field' || m.kind === 'property');
    const seen = new Set(spec.attributes.map((a) => a.name));
    for (const member of fields) {
        const attribute = attributeOf(member, lang, inInterface);
        if (seen.has(attribute.name)) continue;                           // declared field wins over `this.x =` in the constructor
        seen.add(attribute.name);
        spec.attributes.push(attribute);
    }
    for (const member of type.members) {
        if (member.kind !== 'constructor') continue;
        for (const p of member.params) {
            if (!p.access?.length || seen.has(p.name)) continue;
            seen.add(p.name);
            const shape = typeShape(p.typeText || inferType(p.default), lang);
            spec.attributes.push({
                name: p.name, visibility: visibilityOf(p.access, lang, 'member'), type: shape.type, card: p.optional && shape.card === 'one' ? 'optional' : shape.card,
                isStatic: false, isReadOnly: p.access.includes('readonly'), isDerived: false, default: undefined, relation: null, source: null,
            });
        }
    }
    // get / set pairs: an attribute unless a field of that name is already declared; a lone getter is derived
    const accessors = new Map();
    for (const member of type.members) {
        if (member.kind !== 'accessor') continue;
        const name = member.name.replace(/^#/, '');
        const entry = accessors.get(name) || { get: null, set: null };
        entry[member.accessor] = member;
        accessors.set(name, entry);
    }
    for (const [name, entry] of accessors) {
        if (seen.has(name)) continue;
        seen.add(name);
        const getter = entry.get;
        const base = getter || entry.set;
        const doc2 = parseJsDoc(base.doc);
        const declared = getter ? (getter.typeText || doc2.returns || doc2.type) : (entry.set.params[0]?.typeText || doc2.params.get(entry.set.params[0]?.name)?.type || '');
        const shape = typeShape(declared, lang);
        spec.attributes.push({
            name, visibility: base.name.startsWith('#') ? '-' : visibilityOf(base.mods.map((m) => m.v), lang, inInterface ? 'interfaceMember' : 'member', doc2.access),
            type: shape.type, card: shape.card, isStatic: base.mods.some((m) => m.v === 'static'), isReadOnly: !entry.set, isDerived: !entry.set,
            default: undefined, relation: null, source: base, accessor: true,
        });
    }

    // a static constructor (C#) initialises the type; it is not something callers see
    const methods = type.members.filter((m) => m.kind === 'method' || (m.kind === 'constructor' && !m.mods.some((x) => x.v === 'static')));
    // TypeScript overloads: the signatures are the interface, the one implementation behind them is not
    const overloaded = new Set(methods.filter((m) => !m.hasBody && !m.mods.some((x) => x.v === 'abstract') && kind === 'class' && lang.dialect === 'typescript').map((m) => m.name));
    for (const member of methods) {
        if (member.hasBody && overloaded.has(member.name)) continue;
        spec.operations.push(operationOf(member, type, lang, inInterface));
    }
    return spec;
}

/**
 * @param {{ path: string, types: object[] }[]} files  results of parseSource
 * @returns {object[]} TypeSpec list; nested types follow their outer type
 */
export function specsFromCode(files, lang) {
    const specs = [];
    const walk = (type, file) => {
        const spec = specOfParsed(type, lang, file, (type.outer || []).join('.'));
        spec.key = `${file}#${qualifiedName(spec)}`;
        specs.push(spec);
        for (const nested of type.nested || []) walk(nested, file);
    };
    for (const file of files) for (const type of file.types) walk(type, file.path);
    return specs;
}

/**
 * C# writes one base list (`: Base, IFoo`): split it into the superclass and the interfaces.
 * `kindOf(name)` answers for names that are known (the code being read, the model); unknown ones are judged by
 * the I-prefix convention.
 */
export function resolveBases(specs, kindOf) {
    for (const spec of specs) {
        if (!spec.bases) continue;
        const looksLikeInterface = (name) => {
            const known = kindOf(name);
            if (known) return known === 'interface';
            return /^I[\p{Lu}]/u.test(name);
        };
        spec.supers = [];
        spec.interfaces = [];
        for (const name of spec.bases) {
            if (spec.kind === 'interface') spec.supers.push(name);
            else if (looksLikeInterface(name)) spec.interfaces.push(name);
            else if (spec.kind === 'class' && !spec.supers.length) spec.supers.push(name);
            else spec.interfaces.push(name);
        }
        spec.bases = null;
    }
    return specs;
}

/* ───────────────────────── comparing ───────────────────────── */

/**
 * Pair the members of two lists. Attributes pair by name; operations by name and parameter count, then — when a
 * name is left with exactly one candidate on each side — by name alone (its parameters changed).
 * `same(a, b)`, when given, says whether two operations of equal parameter count have the same parameter types: those
 * are paired first, so overloads that merely changed places are not taken for each other.
 * (Writing back into code is stricter about what may be paired: see pairOperations in match.js.)
 * @returns {{ pairs: [object, object][], onlyA: object[], onlyB: object[] }}
 */
export function pairMembers(a, b, { operations = false, same = null } = {}) {
    const restB = [...b];
    const found = new Map();
    const count = (m) => (operations ? `/${m.params.length}` : '');
    const spelled = (x, y) => rawName(x) === rawName(y) && count(x) === count(y);
    const alike = (x, y) => memberKey(x) === memberKey(y) && count(x) === count(y);
    // the same spelling goes before another spelling of the same name
    const tests = operations && same ? [(x, y) => spelled(x, y) && same(x, y), (x, y) => alike(x, y) && same(x, y), spelled, alike] : [spelled, alike];
    for (const test of tests) {
        for (const item of a) {
            if (found.has(item)) continue;
            const at = restB.findIndex((other) => test(item, other));
            if (at >= 0) found.set(item, restB.splice(at, 1)[0]);
        }
    }
    const pairs = a.filter((item) => found.has(item)).map((item) => [item, found.get(item)]);
    const restA = a.filter((item) => !found.has(item));
    if (!operations) return { pairs, onlyA: restA, onlyB: restB };
    const onlyA = [];
    for (const item of restA) {
        const mine = restA.filter((x) => memberKey(x) === memberKey(item));
        const theirs = restB.filter((x) => memberKey(x) === memberKey(item));
        if (mine.length === 1 && theirs.length === 1) { pairs.push([item, theirs[0]]); restB.splice(restB.indexOf(theirs[0]), 1); } else onlyA.push(item);
    }
    return { pairs, onlyA, onlyB: restB };
}

/** Whether the language has syntax for an aspect of a declaration (JavaScript has none for types or visibility). */
export const declares = (lang, what) => lang.declares?.[what] !== false;

/**
 * The visibility a reader of the generated declaration sees for a model visibility: TypeScript has no keyword for
 * package visibility, so `~` is written — and read back — as public; members of an interface are whatever the
 * language makes them. Comparing against this, rather than against the model's own mark, keeps a round trip stable.
 */
export function visibilityAsWritten(mark, lang, { inInterface = false, fallback = '-' } = {}) {
    const stated = mark ?? fallback;
    if (inInterface) return lang.implicit.interfaceMember;
    if (!declares(lang, 'visibility')) return stated;
    return lang.visibility[stated] ? stated : lang.implicit.member;
}

/** Template parameters that mean the same (`T extends X` and `T : X`); a language without bounds compares names. */
export function sameTemplateParams(model, code, lang) {
    if (model.length !== code.length) return false;
    return model.every((text, i) => {
        const a = parseTemplateParam(text);
        const b = parseTemplateParam(code[i]);
        return a.name === b.name && (!declares(lang, 'bounds') || normalizeType(a.bound) === normalizeType(b.bound));
    });
}

/** The field stands for an association end: that says who is at the other end and how many, and nothing about the declaration. */
const isEnd = (attribute) => !!(attribute.relation || attribute.endOf);
/** `Store<string>`, where the model only knows that a Store is at the other end. */
const isEndWithArguments = (model, code) => { const { name, args } = parseGeneric(normalizeType(code.type)); return args.length > 0 && simpleName(name) === simpleName(model.type); };

/** Whether the declared type leads to the class at the end of an association; `Map<String, Berth>` leads to many of them. */
function reachesEnd(model, code, lang) {
    if (isEndWithArguments(model, code)) return sameType({ type: '', card: model.card }, code, lang);
    const { args } = parseGeneric(normalizeType(code.type));
    return model.card === 'many' && args.length > 1 && simpleName(args[args.length - 1]) === simpleName(model.type);
}

/** The type to write for an attribute: that of the model, but with the type arguments the code has for the same class. */
export const typeToWrite = (model, code) => (isEnd(model) && isEndWithArguments(model, code) ? code.type : model.type);

/** What a declared attribute says differently from the model's (empty object = nothing). */
export function attributeDiff(model, code, lang, { inInterface = false } = {}) {
    const diff = {};
    const end = isEnd(model);
    if (declares(lang, 'visibility') && model.visibility && visibilityAsWritten(model.visibility, lang, { inInterface }) !== code.visibility) diff.visibility = true;
    if (!end && model.isStatic !== code.isStatic) diff.isStatic = true;
    if (!end && declares(lang, 'types') && model.isReadOnly !== code.isReadOnly && !model.isDerived && !code.isDerived) diff.isReadOnly = true;
    if (declares(lang, 'types') && !(end && reachesEnd(model, code, lang)) && !sameType(model, code, lang)) diff.type = true;
    return diff;
}

export function operationDiff(model, code, lang, { inInterface = false } = {}) {
    const diff = {};
    const typed = declares(lang, 'types');
    if (declares(lang, 'visibility') && model.visibility && visibilityAsWritten(model.visibility, lang, { inInterface }) !== code.visibility) diff.visibility = true;
    if (model.isStatic !== code.isStatic) diff.isStatic = true;
    if (declares(lang, 'abstract') && model.isAbstract !== code.isAbstract) diff.isAbstract = true;
    if (typed && !model.isConstructor && !sameReturn(model.returnType, code.returnType, lang)) diff.returnType = true;
    const sameParams = model.params.length === code.params.length && model.params.every((p, i) => {
        const q = code.params[i];
        if (p.name !== q.name) return false;
        if (declares(lang, 'directions') && (p.direction || 'in') !== (q.direction || 'in')) return false;
        return !typed || sameType(p, q, lang);
    });
    if (!sameParams) diff.params = true;
    return diff;
}

export function sameReturn(modelType, codeType, lang) {
    if (isVoid(modelType, lang) && isVoid(codeType, lang)) return true;
    if (isVoid(modelType, lang) !== isVoid(codeType, lang)) return false;
    return sameType({ type: modelType, card: 'one' }, typeShape(codeType, lang), lang);
}
