/**
 * to-uml.js — merge what source code declares into a UML document (pure data; changes go through model/edit.js).
 *
 *   importCode(doc, diagramId, codeSpecs, …)   classes, members, generalizations, realizations, associations, packages
 *   arrangeImported(doc, result, …)            positions for what the import added; sizes for what it made bigger
 *
 * The code is the truth for the types it declares, and only for those: a type the files do not mention is left
 * alone. A type that already exists in the model (same package and name, or the same name when that is unambiguous)
 * is updated in place — its id, position, colours, documentation and everything the code cannot express (aggregation
 * diamonds, `{ordered}`, a multiplicity such as 1..*) stay. Importing the same code twice changes nothing.
 *
 * A field whose type is a class or interface of the model becomes a navigable association end (role = field name)
 * unless the model already shows it as an attribute; other fields are attributes.
 *
 * An association that is an entity of its own (attributes / operations on the relation) is a class in code: when the
 * code declares that class, its members are merged into the relation — no second class is created for it.
 */
import { createIndex, getDiagram, cloneJson } from '../model/document.js';
import {
    addElement, addRelation, addDiagram, updateItem, updateView, removeItems, assignContainer, containerOf, showElement, showRelation, canConnect, sameJson,
} from '../model/edit.js';
import { autoLayout } from '../layout/auto-layout.js';
import { layoutDiagram } from '../layout/layout.js';
import { unionRects } from '../layout/geometry.js';
import { cardOf, multiplicityFor, typeShape, renderType, sameType, simpleName, parseGeneric, toIdentifier, nameKey, isVoid } from './types.js';
import {
    specsFromModel, resolveBases, qualifiedName, localName, packageOf, pairMembers, sameReturn, accessorNames, visibilityAsWritten, sameTemplateParams, memberKey, sameParameters, isPartialTwin,
} from './spec.js';
import { formOneType } from './match.js';

const ATTRIBUTE_DEFAULT = '-';
const OPERATION_DEFAULT = '+';
const END_KINDS = new Set(['class', 'interface']);

const setFlag = (target, key, value) => { if ((target[key] === true) !== value) { if (value) target[key] = true; else delete target[key]; } };
const setText = (target, key, value) => { if (value === undefined || value === null || value === '') delete target[key]; else target[key] = value; };
/** Whether two multiplicity classes are written the same way in the language (Java cannot say 0..1). */
const sameCard = (modelCard, codeCard, lang) => typeShape(renderType('T', modelCard, lang), lang).card === codeCard;

/**
 * Several declarations of one type (C# partial classes, merged TypeScript interfaces) become one spec. Its operations may
 * be overloads that are spread over the parts, so there the parameter types are compared; the definition and the
 * implementation of a partial method are one operation.
 */
function mergeDuplicates(specs, lang) {
    const byName = new Map();
    const parts = new Map();
    for (const spec of specs) parts.set(qualifiedName(spec), [...(parts.get(qualifiedName(spec)) || []), spec]);
    for (const spec of specs) {
        const key = qualifiedName(spec);
        const first = byName.get(key);
        const isOneType = formOneType(parts.get(key), lang.dialect);
        const sameTypes = (x, o) => !isOneType || sameParameters(x, o);
        if (!first) {
            const operations = spec.operations.filter((o, i) => !spec.operations.slice(0, i).some((x) => isPartialTwin(x, o)));
            byName.set(key, { ...spec, attributes: [...spec.attributes], operations, literals: [...spec.literals] });
            continue;
        }
        first.isAbstract = first.isAbstract || spec.isAbstract;
        for (const s of spec.stereotypes) if (!first.stereotypes.includes(s)) first.stereotypes.push(s);
        for (const key2 of ['supers', 'interfaces', 'literals']) for (const v of spec[key2]) if (!first[key2].includes(v)) first[key2].push(v);
        if (spec.bases) first.bases = [...new Set([...(first.bases || []), ...spec.bases])];
        for (const a of spec.attributes) if (!first.attributes.some((x) => x.name === a.name)) first.attributes.push(a);
        for (const o of spec.operations) if (!first.operations.some((x) => x.name === o.name && x.params.length === o.params.length && sameTypes(x, o))) first.operations.push(o);
    }
    return [...byName.values()];
}

/** Whether an operation of the code has the parameter types of one in the model (one without types matches nothing for sure). */
const sameParameterTypes = (lang) => (code, model) => code.params.every((p, i) => {
    const q = model.params[i];
    return !!q.type && sameType({ type: q.type, card: cardOf(q.multiplicity) }, p, lang);
});

/** name → classifier of the model, preferring the given package. */
function createResolver(modelSpecs) {
    const byName = new Map();
    const add = (name, spec) => { if (!byName.has(name)) byName.set(name, []); byName.get(name).push(spec); };
    for (const spec of modelSpecs) {
        add(localName(spec), spec);
        if (spec.outer) add(spec.name, spec);
    }
    return (typeText, pkg) => {
        const name = parseGeneric(String(typeText || '').trim()).name;
        if (!name || /[^\p{L}\p{Nd}_$.]/u.test(name)) return null;
        const candidates = byName.get(name) || byName.get(simpleName(name));
        if (!candidates) return null;
        return candidates.find((s) => s.package === pkg) || candidates[0];
    };
}

/**
 * The rule of every merge below: an existing member changes only where the code says something else than the model
 * would be written as. What the language cannot say (0..1 in Java, package visibility in TypeScript, a default
 * argument in Java, `{ordered}` anywhere) therefore survives, and importing generated code changes nothing.
 */
function mergeAttribute(prev, code, lang, inInterface) {
    const out = prev ? cloneJson(prev) : { name: code.name };
    // a record component is public and read-only by construction: that says nothing about an attribute already modelled
    const stated = !(prev && code.component);
    const expected = prev ? visibilityAsWritten(prev.visibility, lang, { inInterface, fallback: ATTRIBUTE_DEFAULT }) : null;
    if (stated && expected !== code.visibility) setText(out, 'visibility', code.visibility);
    const typed = !!code.type || code.card !== 'one';
    if (typed && !(prev && sameType({ type: prev.type || '', card: cardOf(prev.multiplicity) }, code, lang))) {
        setText(out, 'type', code.type);
        setText(out, 'multiplicity', multiplicityFor(code.card, undefined));
    }
    if (code.default !== undefined) out.default = code.default;
    setFlag(out, 'isStatic', code.isStatic);
    if (stated && !(prev?.isDerived && code.isDerived)) setFlag(out, 'isReadOnly', code.isReadOnly);    // a derived value is read-only anyway
    if (code.isDerived) out.isDerived = true; else if (code.source && !code.accessor) delete out.isDerived;
    return out;
}

function mergeOperation(prev, code, lang, inInterface) {
    const out = prev ? cloneJson(prev) : { name: code.name, params: [] };
    const expected = prev ? visibilityAsWritten(prev.visibility, lang, { inInterface, fallback: OPERATION_DEFAULT }) : null;
    if (expected !== code.visibility) setText(out, 'visibility', code.visibility);
    const before = (prev?.params || []).filter((p) => p.direction !== 'return');
    out.params = code.params.map((p, i) => {
        const old = before[i] && toIdentifier(before[i].name || '') === p.name ? before[i] : null;
        const param = old ? cloneJson(old) : { name: p.name };
        if (p.direction !== 'in') param.direction = p.direction;
        else if (lang.declares?.directions !== false && param.direction && param.direction !== 'in') delete param.direction;
        const typed = !!p.type || p.card !== 'one';
        if (typed && !(old && sameType({ type: old.type || '', card: cardOf(old.multiplicity) }, p, lang))) {
            setText(param, 'type', p.type);
            setText(param, 'multiplicity', multiplicityFor(p.card, undefined));
        }
        if (p.default !== undefined) param.default = p.default;
        return param;
    });
    if (!code.isConstructor && !(prev && sameReturn(prev.returnType, code.returnType, lang))) setText(out, 'returnType', isVoid(code.returnType, lang) ? '' : code.returnType);
    setFlag(out, 'isStatic', code.isStatic);
    setFlag(out, 'isAbstract', code.isAbstract);
    return out;
}

/**
 * @param {object} doc         the document (mutated)
 * @param {string} diagramId   where new items are shown; a class diagram is added when this is not one
 * @param {object[]} codeSpecs specsFromCode(…)
 * @param {{ lang: object, rules?: object, defaults?: object, notation?: object, associations?: boolean }} options
 * @returns {{ diagramId, createdDiagram, created: string[], shown: string[], updated: string[], relations: { added, removed }, notes: object[], changed }}
 */
export function importCode(doc, diagramId, codeSpecs, { lang, rules = null, defaults = null, notation = null, associations = true } = {}) {
    const before = JSON.stringify(doc);
    const result = { diagramId, createdDiagram: false, created: [], shown: [], updated: [], relations: { added: 0, removed: 0 }, notes: [], changed: false, wasEmpty: false };
    const specs = mergeDuplicates(codeSpecs, lang);
    if (!specs.length) return result;

    let diagram = getDiagram(doc, diagramId);
    if (!diagram || diagram.type !== 'class') {
        result.diagramId = addDiagram(doc, 'class', { rules, defaults }).id;
        result.createdDiagram = true;
        diagram = getDiagram(doc, result.diagramId);
    }
    const target = result.diagramId;
    result.wasEmpty = !(diagram.nodes || []).length;
    const options = { rules, defaults, notation };
    const show = (id) => { if (showElement(doc, target, id, { rules })) result.shown.push(id); };

    // 1. which model element each declared type is
    const modelBefore = specsFromModel(doc);
    const kinds = new Map([...modelBefore, ...specs].map((s) => [s.name, s.kind]));
    resolveBases(specs, (name) => kinds.get(name) || null);
    const byQualified = new Map(modelBefore.map((s) => [qualifiedName(s), s]));
    const byLocal = new Map();
    for (const s of modelBefore) { if (!byLocal.has(localName(s))) byLocal.set(localName(s), []); byLocal.get(localName(s)).push(s); }
    const declared = new Map();
    for (const s of specs) declared.set(localName(s), (declared.get(localName(s)) || 0) + 1);
    const taken = new Set();
    const entries = [];
    const snapshots = new Map();
    for (const code of specs) {
        let match = byQualified.get(qualifiedName(code));
        if (!match || taken.has(match.id)) {
            const candidates = (byLocal.get(localName(code)) || []).filter((s) => !taken.has(s.id));
            match = candidates.length === 1 && declared.get(localName(code)) === 1 ? candidates[0] : null;
        }
        if (match) {
            taken.add(match.id);
            if (match.kind !== code.kind) result.notes.push({ code: 'kind', name: localName(code), model: match.kind, source: code.kind });
            const found = createIndex(doc);
            snapshots.set(match.id, JSON.stringify(found.elements.get(match.id) || found.relations.get(match.id)));
            entries.push({ code, id: match.id, isNew: false, relation: match.relation === true });
            if (!match.relation) show(match.id);
            continue;
        }
        const props = { name: localName(code) };
        if (code.kind === 'enumeration') props.literals = [...code.literals];
        const { id } = addElement(doc, target, code.kind, { ...options, props });
        updateView(doc, target, id, { w: null, h: null });                 // sized by its content
        result.created.push(id);
        entries.push({ code, id, isNew: true });
    }

    // 2. header properties
    let index = createIndex(doc);
    for (const { code, id, relation } of entries) {
        if (relation) continue;
        const el = index.elements.get(id);
        const patch = {};
        // a class with an abstract operation is written abstract whatever its own flag says
        const writtenAbstract = el.isAbstract === true || (el.operations || []).some((o) => o.isAbstract === true);
        if (writtenAbstract !== code.isAbstract && el.kind === 'class') patch.isAbstract = code.isAbstract ? true : null;
        const stereotypes = [...(el.stereotypes || [])];
        for (const s of code.stereotypes) if (!stereotypes.some((x) => x.toLowerCase() === s.toLowerCase())) stereotypes.push(s);
        if (!sameJson(stereotypes, el.stereotypes || [])) patch.stereotypes = stereotypes;
        if (el.kind !== 'enumeration' && !sameTemplateParams(el.templateParams || [], code.templateParams, lang)) patch.templateParams = code.templateParams;
        if (el.kind === 'enumeration' && !sameJson(code.literals, (el.literals || []).map((l) => toIdentifier(l)))) patch.literals = [...code.literals];
        if (Object.keys(patch).length) updateItem(doc, id, patch);
    }

    // 3. packages / namespaces
    const packageIds = new Map();
    for (const el of doc.model.elements) {
        if (el.kind !== 'package' || !el.name) continue;
        const own = String(el.name).trim().split('.').map((part) => toIdentifier(part, '')).filter(Boolean).join('.');
        const full = [packageOf(doc, el.id, index), own].filter(Boolean).join('.');
        if (!packageIds.has(full)) packageIds.set(full, el.id);
    }
    for (const { code, id, relation } of entries) {
        if (!code.package || relation) continue;
        let pkg = packageIds.get(code.package);
        if (!pkg) {
            pkg = addElement(doc, target, 'package', { ...options, props: { name: code.package } }).id;
            packageIds.set(code.package, pkg);
            result.created.push(pkg);
        } else show(pkg);
        if (containerOf(doc, id) !== pkg) assignContainer(doc, id, pkg);
    }

    // 4. members and associations
    index = createIndex(doc);
    const modelNow = specsFromModel(doc);
    const resolve = createResolver(modelNow);
    const specOf = new Map(modelNow.map((s) => [s.id, s]));
    const java = lang.dialect === 'java';
    for (const { code, id, isNew, relation } of entries) {
        if (relation) {
            // the class that stands for an association: everything but its two references to the joined classes
            const rel = index.relations.get(id);
            const refs = new Set((specOf.get(id)?.attributes || []).filter((a) => a.endOf).map((a) => a.name));
            const before = rel.attributes || [];
            const byName = new Map(before.map((a) => [nameKey(a.name), a]));
            const kept = new Map();
            const added = [];
            for (const a of code.attributes) {
                if (refs.has(a.name)) continue;
                const prev = byName.get(memberKey(a));
                if (prev) kept.set(prev, mergeAttribute(prev, a, lang, false)); else added.push(mergeAttribute(null, a, lang, false));
            }
            const nextAttributes = [...before.filter((a) => kept.has(a)).map((a) => kept.get(a)), ...added];
            if (!sameJson(nextAttributes, before)) updateItem(doc, id, { attributes: nextAttributes });
            const beforeOps = rel.operations || [];
            const shadowOps = beforeOps.map((o) => ({ name: o.name || '', params: (o.params || []).filter((p) => p.direction !== 'return'), raw: o }));
            const paired = pairMembers(code.operations.filter((o) => !o.isConstructor), shadowOps, { operations: true, same: sameParameterTypes(lang) });
            const keptOps = new Map(paired.pairs.map(([c, m]) => [m.raw, mergeOperation(m.raw, c, lang, false)]));
            const nextOps = [...beforeOps.filter((o) => keptOps.has(o)).map((o) => keptOps.get(o)), ...paired.onlyA.map((c) => mergeOperation(null, c, lang, false))];
            if (!sameJson(nextOps, beforeOps)) updateItem(doc, id, { operations: nextOps });
            continue;
        }
        const el = index.elements.get(id);
        if (el.kind === 'enumeration') continue;
        const inInterface = el.kind === 'interface';
        const mine = specOf.get(id);
        const pkg = mine?.package ?? code.package;
        const ends = new Map((mine?.attributes || []).filter((a) => a.relation).map((a) => [memberKey(a), a]));
        const prevAttributes = el.attributes || [];
        const prevByName = new Map(prevAttributes.map((a) => [nameKey(a.name), a]));
        const merged = new Map();
        const fresh = [];
        const usedEnds = new Set();
        let operations = [...code.operations];

        for (const a of code.attributes) {
            const key = memberKey(a);
            let other = a.isStatic || a.isDerived || prevByName.has(key) ? null : resolve(a.type, pkg);
            if (other?.relation) other = null;                           // a field typed by an association class stays an attribute
            const end = ends.get(key);
            if (end && other) {
                const rel = index.relations.get(end.relation.id);
                const otherId = end.relation.end === 'targetEnd' ? rel.target : rel.source;
                if (otherId === other.id) {
                    usedEnds.add(key);
                    const current = rel[end.relation.end] || {};
                    if (!sameCard(cardOf(current.multiplicity), a.card, lang)) {
                        const next = { ...current };
                        setText(next, 'multiplicity', multiplicityFor(a.card, undefined));
                        updateItem(doc, rel.id, { [end.relation.end]: next });
                    }
                    continue;
                }
            }
            if (associations && other && END_KINDS.has(other.kind)) {
                const targetEnd = { role: a.name, navigable: true };
                setText(targetEnd, 'multiplicity', multiplicityFor(a.card, undefined));
                if (a.visibility && a.visibility !== ATTRIBUTE_DEFAULT) targetEnd.visibility = a.visibility;
                show(other.id);
                addRelation(doc, target, 'association', id, other.id, { rules, defaults, props: { targetEnd } });
                result.relations.added += 1;
                continue;
            }
            const prev = prevByName.get(key) || null;
            if (prev) merged.set(prev, mergeAttribute(prev, a, lang, inInterface)); else fresh.push(mergeAttribute(null, a, lang, inInterface));
        }
        // attributes the code states through an accessor or an operation of the same name stay as they are
        for (const prev of prevAttributes) {
            if (merged.has(prev)) continue;
            const name = toIdentifier(prev.name);
            const viaAccessor = java && (prev.isDerived || el.kind === 'interface')
                ? operations.find((o) => o.params.length === 0 && accessorNames({ name }).includes(o.name)) : null;
            const viaOperation = prev.isDerived ? operations.find((o) => o.params.length === 0 && o.name === name) : null;
            if (viaAccessor) operations = operations.filter((o) => o !== viaAccessor);
            if (viaAccessor || viaOperation) merged.set(prev, prev);
        }
        const attributes = [...prevAttributes.filter((a) => merged.has(a)).map((a) => merged.get(a)), ...fresh];
        if (!sameJson(attributes, prevAttributes)) updateItem(doc, id, { attributes });

        // association ends the code no longer has
        if (!isNew && associations) {
            for (const [name, end] of ends) {
                if (usedEnds.has(name) || !index.relations.has(end.relation.id)) continue;
                const rel = index.relations.get(end.relation.id);
                const otherEnd = end.relation.end === 'targetEnd' ? 'sourceEnd' : 'targetEnd';
                const otherGivesField = !!rel[otherEnd] && rel[otherEnd].navigable !== false && (!!rel[otherEnd].role || rel[otherEnd].navigable === true);
                if (otherGivesField) {
                    const rest = { ...rel[end.relation.end] };
                    for (const key of ['role', 'navigable', 'multiplicity', 'visibility']) delete rest[key];
                    updateItem(doc, rel.id, { [end.relation.end]: Object.keys(rest).length ? rest : null });
                } else {
                    removeItems(doc, [rel.id]);
                    index = createIndex(doc);
                    result.relations.removed += 1;
                }
            }
        }

        const prevOperations = el.operations || [];
        const shadow = prevOperations.map((o) => ({ name: o.name || '', params: (o.params || []).filter((p) => p.direction !== 'return'), raw: o }));
        const { pairs, onlyA } = pairMembers(operations, shadow, { operations: true, same: sameParameterTypes(lang) });
        const mergedOps = new Map(pairs.map(([c, m]) => [m.raw, mergeOperation(m.raw, c, lang, inInterface)]));
        const nextOps = [...prevOperations.filter((o) => mergedOps.has(o)).map((o) => mergedOps.get(o)), ...onlyA.map((c) => mergeOperation(null, c, lang, inInterface))];
        if (!sameJson(nextOps, prevOperations)) updateItem(doc, id, { operations: nextOps });
    }

    // 5. generalizations and realizations
    index = createIndex(doc);
    for (const { code, id, isNew, relation } of entries) {
        if (relation) continue;
        const el = index.elements.get(id);
        const pkg = specOf.get(id)?.package ?? code.package;
        const wanted = new Map();
        for (const name of [...code.supers, ...code.interfaces]) {
            const other = resolve(name, pkg);
            if (!other || other.relation || other.id === id) continue;
            const otherEl = index.elements.get(other.id);
            wanted.set(other.id, otherEl.kind === 'interface' && el.kind !== 'interface' ? 'realization' : 'generalization');
        }
        if (!isNew) {
            const stale = doc.model.relations.filter((r) => r.source === id && (r.kind === 'generalization' || r.kind === 'realization') && wanted.get(r.target) !== r.kind);
            if (stale.length) { result.relations.removed += removeItems(doc, stale.map((r) => r.id)).length; index = createIndex(doc); }
        }
        for (const [otherId, kind] of wanted) {
            const existing = doc.model.relations.find((r) => r.source === id && r.target === otherId && r.kind === kind);
            if (existing) {
                show(otherId);
                if (showRelation(doc, target, existing.id)) result.shown.push(existing.id);
                continue;
            }
            show(otherId);
            const check = canConnect(doc, target, kind, id, otherId, { rules });
            if (!check.ok) { result.notes.push({ code: 'relation', name: localName(code), detail: check.message }); continue; }
            addRelation(doc, target, kind, id, otherId, { rules, defaults });
            result.relations.added += 1;
        }
    }

    index = createIndex(doc);
    for (const [id, was] of snapshots) if (JSON.stringify(index.elements.get(id) || index.relations.get(id)) !== was) result.updated.push(id);
    result.changed = JSON.stringify(doc) !== before;
    return result;
}

/* ───────────────────────── placement ───────────────────────── */

function occupied(layout) {
    const map = new Map();
    for (const n of layout.nodes) map.set(n.id, unionRects([n.rect, n.labelBounds, ...n.extraBounds].filter(Boolean)));
    return map;
}

/**
 * Give what an import added a place, and what it enlarged enough room.
 * An empty diagram is laid out as a whole. Otherwise the user's arrangement is kept: new nodes are arranged among
 * themselves and put below the existing ones (inside their package when that already is on the diagram), and a
 * node whose content no longer fits its stored size grows.
 */
export function arrangeImported(doc, result, { notation, rules = null, measurer, grid = 10 } = {}) {
    const diagram = getDiagram(doc, result.diagramId);
    if (!diagram || !(diagram.nodes || []).length) return false;
    const options = { notation, rules, measurer, grid };
    const up = (v) => (grid > 0 ? Math.ceil(v / grid) * grid : Math.ceil(v));
    const before = JSON.stringify(diagram.nodes);
    if (result.wasEmpty) { autoLayout(doc, diagram.id, options); return JSON.stringify(diagram.nodes) !== before; }

    const index = createIndex(doc);
    const fresh = new Set([...result.created, ...result.shown].filter((id) => index.elements.has(id) && diagram.nodes.some((v) => v.ref === id)));
    const viewOf = new Map(diagram.nodes.map((v) => [v.ref, v]));

    // nodes that outgrew their stored size
    const sized = result.updated.filter((id) => viewOf.get(id)?.w !== undefined || viewOf.get(id)?.h !== undefined);
    if (sized.length) {
        const scratch = cloneJson(doc);
        const views = new Map(getDiagram(scratch, diagram.id).nodes.map((v) => [v.ref, v]));
        for (const id of sized) { delete views.get(id).w; delete views.get(id).h; }
        const natural = new Map(layoutDiagram(scratch, diagram.id, { notation, rules, measurer, showFrame: false }).nodes.map((n) => [n.id, n.rect]));
        for (const id of sized) {
            const view = viewOf.get(id);
            const rect = natural.get(id);
            if (!rect) continue;
            if (view.w !== undefined && rect.w > view.w) view.w = up(rect.w);
            if (view.h !== undefined && rect.h > view.h) view.h = up(rect.h);
        }
    }
    if (!fresh.size) return JSON.stringify(diagram.nodes) !== before;

    // a new node goes with the nearest container that was already on the diagram (null = the diagram itself)
    const homeOf = (id) => {
        let cursor = containerOf(doc, id);
        const guard = new Set();
        while (cursor && !guard.has(cursor)) {
            guard.add(cursor);
            if (viewOf.has(cursor) && !fresh.has(cursor)) return cursor;
            cursor = containerOf(doc, cursor);
        }
        return null;
    };
    const groups = new Map();
    for (const id of fresh) {
        const parent = containerOf(doc, id);
        if (parent && fresh.has(parent)) continue;                         // travels with its (new) container
        const home = homeOf(id);
        if (!groups.has(home)) groups.set(home, []);
        groups.get(home).push(id);
    }
    const gap = { node: 40, padding: 30, header: 40, ...(rules?.autoLayout?.gap || {}) };
    const real = occupied(layoutDiagram(doc, diagram.id, { notation, rules, measurer, showFrame: false }));
    const existing = [...real].filter(([id]) => !fresh.has(id)).map(([, rect]) => rect);
    const snap = (v) => (grid > 0 ? Math.round(v / grid) * grid : Math.round(v));

    for (const [home, ids] of groups) {
        // arrange the group on its own in a scratch copy, then move the result into the real diagram
        const members = new Set();
        const collect = (id) => { if (members.has(id) || !fresh.has(id)) return; members.add(id); for (const m of index.elements.get(id).members || []) collect(m); };
        for (const id of ids) collect(id);
        const scratch = cloneJson(doc);
        const sd = getDiagram(scratch, diagram.id);
        const scratchIndex = createIndex(scratch);
        sd.nodes = sd.nodes.filter((v) => members.has(v.ref));
        sd.edges = (sd.edges || []).filter((v) => { const r = scratchIndex.relations.get(v.ref); return r && members.has(r.source) && members.has(r.target); });
        autoLayout(scratch, diagram.id, options);
        const placed = occupied(layoutDiagram(scratch, diagram.id, { notation, rules, measurer, showFrame: false }));
        const block = unionRects([...placed.values()]);
        if (!block) continue;
        let x;
        let y;
        if (home === null) {
            const all = unionRects(existing);
            x = all ? all.x : gap.padding;
            y = all ? all.y + all.h + gap.node : gap.padding;
        } else {
            const box = real.get(home);
            const inside = (index.elements.get(home).members || []).filter((m) => !fresh.has(m) && real.has(m)).map((m) => real.get(m));
            const content = unionRects(inside);
            x = box.x + gap.padding;
            y = content ? content.y + content.h + gap.node : box.y + gap.header;
        }
        const dx = snap(x - block.x);
        const dy = snap(y - block.y);
        const scratchViews = new Map(sd.nodes.map((v) => [v.ref, v]));
        for (const id of members) {
            const from = scratchViews.get(id);
            const view = viewOf.get(id);
            view.x = from.x + dx;
            view.y = from.y + dy;
            if (from.w !== undefined) view.w = from.w; else delete view.w;
            if (from.h !== undefined) view.h = from.h; else delete view.h;
        }
        existing.push({ x: block.x + dx, y: block.y + dy, w: block.w, h: block.h });
        // containers around the block grow to hold it
        let child = { x: block.x + dx, y: block.y + dy, w: block.w, h: block.h };
        let owner = home;
        const guard = new Set();
        while (owner && viewOf.has(owner) && !guard.has(owner)) {
            guard.add(owner);
            const view = viewOf.get(owner);
            const box = real.get(owner);
            const right = Math.max(box.x + box.w, child.x + child.w + gap.padding);
            const bottom = Math.max(box.y + box.h, child.y + child.h + gap.padding);
            view.w = up(right - view.x);
            view.h = up(bottom - view.y);
            child = { x: view.x, y: view.y, w: view.w, h: view.h };
            real.set(owner, child);
            owner = containerOf(doc, owner);
        }
    }
    return JSON.stringify(diagram.nodes) !== before;
}
