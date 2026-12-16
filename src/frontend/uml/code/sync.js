/**
 * sync.js — bring existing source files in line with the model, changing as little text as possible.
 *
 *   planSync(doc, files, { lang, … }) → { files: [{ path, status: new | changed | same, before, after }], notes, stats }
 *
 * Nothing is regenerated. Each declared type is compared with its classifier member by member and only the pieces
 * that say something different are replaced in the original text: a modifier run, a type, a parameter list, a base
 * clause. Method bodies, initialisers, comments, annotations and formatting are never touched. What the model has
 * and the code lacks is inserted as a stub; a type the code does not declare becomes a new file.
 * What the code has and the model lacks is left alone unless `removeMissing` asks for a mirror — diagrams usually
 * show less than the code holds, so deleting is opt-in (constructors and accessors are never deleted).
 *
 * The result is a plan: the caller shows it (diff.js) and writes the files.
 */
import { createLanguage, renderType, mapTypeText, isVoid, referencedNames, simpleName } from './types.js';
import {
    specsFromModel, specsFromCode, resolveBases, qualifiedName, localName, pairMembers, attributeDiff, operationDiff, isAbstractType, accessorNames,
} from './spec.js';
import { parseFiles } from './parse.js';
import { emitFiles, emitNested, memberLines, baseClause, paramsText, filePath } from './emit.js';

export { createLanguage };

const VISIBILITY_WORDS = new Set(['public', 'private', 'protected', 'internal']);

const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');
const lineStart = (text, at) => text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text, at) => { const nl = text.indexOf('\n', at); return nl < 0 ? text.length : nl + 1; };
const blank = (text, s, e) => /^[ \t\r]*$/.test(text.slice(s, e));
const indentAt = (text, at) => /^[ \t]*/.exec(text.slice(lineStart(text, at)))[0];
const dirOf = (path) => { const i = String(path).lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i); };
const baseOf = (path) => String(path).slice(String(path).lastIndexOf('/') + 1);

/* ───────────────────────── edits on one declaration ───────────────────────── */

/** Replace the run of modifiers in front of a declaration: visibility, static, abstract, read-only. */
function modifierEdit(head, change, lang) {
    let wordsNow = head.mods.map((m) => m.v);
    if ('visibility' in change) {
        wordsNow = wordsNow.filter((w) => !VISIBILITY_WORDS.has(w));
        const keyword = lang.visibility[change.visibility];
        if (keyword) wordsNow.unshift(...keyword.split(' '));
    }
    const toggle = (word, on, place) => {
        if (!word) return;
        const has = wordsNow.includes(word);
        if (on && !has) place(word); else if (!on && has) wordsNow = wordsNow.filter((w) => w !== word);
    };
    const afterVisibility = (word) => {
        let at = 0;
        while (at < wordsNow.length && (VISIBILITY_WORDS.has(wordsNow[at]) || wordsNow[at] === 'export' || wordsNow[at] === 'default' || wordsNow[at] === 'declare')) at += 1;
        wordsNow.splice(at, 0, word);
    };
    const beforeTail = (word) => {
        const at = wordsNow.findIndex((w) => w === 'partial' || w === 'async');
        if (at < 0) wordsNow.push(word); else wordsNow.splice(at, 0, word);
    };
    if ('isStatic' in change && !wordsNow.includes('const')) toggle('static', change.isStatic, afterVisibility);
    if ('isAbstract' in change) toggle('abstract', change.isAbstract, beforeTail);
    if ('isReadOnly' in change && !wordsNow.includes('const')) toggle(lang.readonly, change.isReadOnly, beforeTail);
    return { s: head.range.declStart, e: head.range.modsEnd, text: wordsNow.length ? `${wordsNow.join(' ')} ` : '' };
}

/** Remove a member with its comment block and its line. */
function removalEdit(text, range) {
    let s = range.start;
    let e = range.end;
    if (blank(text, lineStart(text, s), s)) s = lineStart(text, s);
    // the rest of its last line goes too when that is nothing but a comment on the member
    const rest = /^[ \t]*(?:\/\/[^\n]*|\/\*[^\n]*?\*\/)?[ \t]*\r?(?:\n|$)/.exec(text.slice(e));
    if (rest) e += rest[0].length;
    // a blank line on both sides would leave two: take the one above along
    const above = lineStart(text, s - 1);
    const nextLineBlank = e < text.length && !text.slice(e, lineEnd(text, e)).trim();
    if (s > 0 && blank(text, above, s - 1) && (nextLineBlank || text.slice(e).trimStart().startsWith('}'))) s = above;
    return { s, e, text: '' };
}

function typedText(ctx, type, card) {
    const text = renderType(type, card, ctx.lang);
    for (const name of referencedNames(text)) ctx.used.add(name);
    return text;
}

function returnText(ctx, type) {
    if (isVoid(type, ctx.lang)) return ctx.lang.void;
    const text = mapTypeText(type, ctx.lang);
    for (const name of referencedNames(text)) ctx.used.add(name);
    return text;
}

function attributeEdits(model, code, ctx, typeKind) {
    const member = code.source;
    if (!member || member.implicit || member.shared || code.accessor || member.range.start < 0) return [];
    const diff = attributeDiff(model, code, ctx.lang, { inInterface: typeKind === 'interface' });
    if (member.kind === 'property') delete diff.isReadOnly;               // decided by the accessors, not by a keyword
    const edits = [];
    const change = {};
    if (diff.visibility) change.visibility = model.visibility;
    if (diff.isStatic) change.isStatic = model.isStatic;
    if (diff.isReadOnly) change.isReadOnly = model.isReadOnly;
    if (Object.keys(change).length) edits.push(modifierEdit(member, change, ctx.lang));
    if (diff.type) {
        const type = typedText(ctx, model.type, model.card);
        if (ctx.scripted) edits.push(member.type ? { s: member.type.s, e: member.type.e, text: `: ${type}` } : { s: member.range.afterName, e: member.range.afterName, text: `: ${type}` });
        else if (member.type) edits.push({ s: member.type.s, e: member.type.e, text: type });
    }
    if (edits.length) ctx.stats.updated += 1;
    return edits;
}

function operationEdits(model, code, ctx, typeKind, indent) {
    const member = code.source;
    if (!member || member.range.start < 0) return [];
    const inInterface = typeKind === 'interface';
    const diff = operationDiff(model, code, ctx.lang, { inInterface });
    if (inInterface) delete diff.isAbstract;
    const edits = [];
    const change = {};
    if (diff.visibility && !inInterface) change.visibility = model.visibility;
    if (diff.isStatic) change.isStatic = model.isStatic;
    if (diff.isAbstract) {
        if (model.isAbstract && member.hasBody) {
            // making it abstract would mean deleting the body: that is the author's call, not ours
            ctx.notes.push({ code: 'has-body', name: `${ctx.typeName}.${model.name}` });
        } else {
            change.isAbstract = model.isAbstract;
            if (!model.isAbstract && !member.hasBody) {
                const eol = ctx.eol;
                const open = ctx.lang.braceOnNewLine ? `${eol}${indent}{` : ' {';
                const tail = ctx.text.slice(member.range.bodyStart, member.range.end);
                const semicolon = tail.indexOf(';');
                const s = semicolon < 0 ? member.range.end : member.range.bodyStart + semicolon;
                for (const name of ctx.lang.stubUses || []) ctx.used.add(name);
                edits.push({ s, e: semicolon < 0 ? s : s + 1, text: `${open}${eol}${indent}${ctx.lang.indent}${ctx.lang.stub}${eol}${indent}}` });
            }
        }
    }
    if (Object.keys(change).length) edits.push(modifierEdit(member, change, ctx.lang));
    if (diff.returnType) {
        const type = returnText(ctx, model.returnType);
        if (ctx.scripted) edits.push(member.ret ? { s: member.ret.s, e: member.ret.e, text: `: ${type}` } : { s: member.range.afterParams, e: member.range.afterParams, text: `: ${type}` });
        else if (member.type) edits.push({ s: member.type.s, e: member.type.e, text: type });
    }
    if (diff.params && member.paramsRange) edits.push({ s: member.paramsRange.s, e: member.paramsRange.e, text: paramsText(model, ctx.lang, { used: ctx.used }) });
    if (edits.length) ctx.stats.updated += 1;
    return edits;
}

/* ───────────────────────── one type ───────────────────────── */

function headerEdits(model, code, ctx) {
    const type = code.source;
    const edits = [];
    if (model.kind !== code.kind) { ctx.notes.push({ code: 'kind', name: localName(model), model: model.kind, source: code.kind }); return edits; }
    if (model.kind === 'class' && ctx.lang.declares?.abstract !== false && isAbstractType(model) !== code.isAbstract) {
        edits.push(modifierEdit(type, { isAbstract: isAbstractType(model) }, ctx.lang));
    }
    if (model.kind === 'enumeration' || type.range.baseInsert <= 0) return edits;

    // base clause: what the model knows is the model's to decide; what it does not know (library types) stays
    const known = (name) => ctx.modelNames.has(simpleName(name));
    const declared = [...type.extends, ...type.implements, ...type.bases];
    const textOf = new Map(declared.map((b) => [b.name, b.text]));
    const codeSupers = code.supers.filter(known);
    const codeInterfaces = ctx.lang.dialect === 'javascript' ? [] : code.interfaces.filter(known);
    const modelSupers = model.supers.map((n) => simpleName(n));
    const modelInterfaces = ctx.lang.dialect === 'javascript' ? [] : model.interfaces.map((n) => simpleName(n));
    const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
    if (sameSet(modelSupers, codeSupers) && sameSet(modelInterfaces, codeInterfaces)) return edits;
    const spell = (name) => textOf.get(simpleName(name)) || name;
    const shaped = {
        kind: model.kind, stereotypes: model.stereotypes,
        supers: [...model.supers.map(spell), ...code.supers.filter((n) => !known(n)).map(spell)],
        interfaces: [...model.interfaces.map(spell), ...code.interfaces.filter((n) => !known(n)).map(spell)],
    };
    for (const name of [...model.supers, ...model.interfaces]) ctx.used.add(simpleName(name));
    const clause = baseClause(shaped, ctx.lang);
    if (type.range.baseStart >= 0) edits.push({ s: type.range.baseStart, e: type.range.baseEnd, text: clause.trimStart() });
    else if (clause) edits.push({ s: type.range.baseInsert, e: type.range.baseInsert, text: clause });
    if (edits.length) ctx.stats.updated += 1;
    return edits;
}

function typeEdits(model, code, ctx) {
    const type = code.source;
    const text = ctx.text;
    const eol = ctx.eol;
    const edits = headerEdits(model, code, ctx);
    if (type.range.bodyOpen < 0 || type.range.bodyClose < 0) return edits;
    const real = type.members.filter((m) => !m.implicit && m.range.start >= 0);
    const typeIndent = indentAt(text, type.range.start);
    const indent = real.length ? indentAt(text, real[0].range.start)
        : type.literals.length ? indentAt(text, type.literals[0].s) : typeIndent + ctx.lang.indent;
    const block = (lines) => lines.map((line) => (line ? indent + line : line)).join(eol);

    if (model.kind === 'enumeration') {
        const missing = model.literals.filter((l) => !code.literals.includes(l));
        if (!missing.length) return edits;
        const one = (name) => (type.frozen ? `${name}: '${name}'` : name);
        const last = type.literals[type.literals.length - 1];
        if (last) {
            // a one-line enum stays on its line
            const inline = !text.slice(type.range.bodyOpen, last.e).includes('\n');
            edits.push({ s: last.e, e: last.e, text: missing.map((name) => (inline ? `, ${one(name)}` : `,${eol}${indent}${one(name)}`)).join('') });
        }
        else {
            const at = type.range.bodyOpen + 1;
            const singleLine = !text.slice(at, type.range.bodyClose).includes('\n');
            edits.push({ s: at, e: at, text: `${eol}${missing.map((name) => indent + one(name)).join(`,${eol}`)}${singleLine ? eol + typeIndent : ''}` });
        }
        ctx.stats.added += missing.length;
        return edits;
    }

    const record = type.kind === 'record';
    const newFields = [];
    const newMethods = [];
    const add = (list, member) => {
        const lines = memberLines(model, member, ctx.lang, { used: ctx.used });
        if (lines.length) { list.push(lines); ctx.stats.added += 1; }
    };

    // attributes
    const attributes = pairMembers(model.attributes, code.attributes);
    for (const [m, c] of attributes.pairs) edits.push(...attributeEdits(m, c, ctx, model.kind));
    const java = ctx.lang.dialect === 'java';
    const satisfied = (a) => {
        // a derived attribute with an operation of the same name is that operation — whether the code has it already
        // or is about to get it from the model (emit.js writes one declaration for the two as well)
        const computes = (o) => !o.params.length && o.name === a.name;
        if (a.isDerived && (code.operations.some(computes) || model.operations.some(computes))) return true;
        return java && (a.isDerived || model.kind === 'interface') && code.operations.some((o) => !o.params.length && accessorNames(a).includes(o.name));
    };
    const standsFor = new Set();
    for (const a of attributes.onlyA) {
        if (satisfied(a)) { for (const name of [a.name, ...accessorNames(a)]) standsFor.add(name); continue; }
        if (record && !a.isStatic) { ctx.notes.push({ code: 'record-component', name: `${localName(model)}.${a.name}` }); continue; }
        add(a.isDerived || (java && model.kind === 'interface' && a.default === undefined) ? newMethods : newFields, a);
    }
    if (ctx.removeMissing) {
        for (const a of attributes.onlyB) {
            const member = a.source;
            if (!member || member.implicit || member.shared || a.accessor || member.range.start < 0) continue;
            edits.push(removalEdit(text, member.range));
            ctx.stats.removed += 1;
        }
    }

    // operations
    const operations = pairMembers(model.operations, code.operations, { operations: true });
    for (const [m, c] of operations.pairs) edits.push(...operationEdits(m, c, ctx, model.kind, indentAt(text, c.source?.range.start ?? 0)));
    for (const o of operations.onlyA) add(newMethods, o);
    if (ctx.removeMissing) {
        for (const o of operations.onlyB) {
            const member = o.source;
            if (!member || o.isConstructor || member.range.start < 0 || standsFor.has(o.name)) continue;
            edits.push(removalEdit(text, member.range));
            ctx.stats.removed += 1;
        }
    }

    // nested types the code does not declare yet: inside the body, or after the type where the language wants that
    const following = [];
    for (const nested of ctx.nestedFor(model)) {
        (nested.inside ? newMethods : following).push(nested.lines);
        ctx.stats.added += 1;
    }
    if (following.length) {
        const at = type.range.end;
        edits.push({ s: at, e: at, text: following.map((lines) => `${eol}${eol}${lines.map((line) => (line ? typeIndent + line : line)).join(eol)}`).join('') });
    }
    if (!newFields.length && !newMethods.length) return edits;

    // where new members go: fields after the last field, everything else before the closing brace
    const fields = real.filter((m) => m.kind === 'field' || m.kind === 'property');
    const close = type.range.bodyClose;
    const closeLine = lineStart(text, close);
    const ownLine = blank(text, closeLine, close);
    const bodyEmpty = !text.slice(type.range.bodyOpen + 1, close).trim();
    const joinBlocks = (blocks, spaced) => blocks.map(block).join(spaced ? eol + eol : eol);
    const spacedFields = newFields.some((lines) => lines.length > 1);
    const fieldText = newFields.length ? joinBlocks(newFields, spacedFields) : '';
    const methodText = newMethods.length ? joinBlocks(newMethods, true) : '';

    if (fields.length && fieldText) {
        const at = lineEnd(text, fields[fields.length - 1].range.end);
        const needsBreak = at > 0 && text[at - 1] !== '\n';
        // fields that carry a doc comment are set apart by blank lines, like the ones emit.js writes
        edits.push({ s: at, e: at, text: `${needsBreak ? eol : ''}${spacedFields ? eol : ''}${fieldText}${eol}` });
    }
    const tail = [];
    if (!fields.length && fieldText) {
        const first = real[0];
        if (first) {
            const at = blank(text, lineStart(text, first.range.start), first.range.start) ? lineStart(text, first.range.start) : first.range.start;
            edits.push({ s: at, e: at, text: `${fieldText}${eol}${eol}` });
        } else tail.push(fieldText);
    }
    if (methodText) tail.push(methodText);
    if (tail.length) {
        const body = tail.join(eol + eol);
        if (ownLine) {
            const previousBlank = blank(text, lineStart(text, closeLine - 1), Math.max(closeLine - 1, 0));
            edits.push({ s: closeLine, e: closeLine, text: `${bodyEmpty || previousBlank ? '' : eol}${body}${eol}` });
        } else {
            // `class A {}` or `class A { int x; }`: open the body up
            const from = bodyEmpty ? type.range.bodyOpen + 1 : close;
            edits.push({ s: from, e: close, text: `${eol}${bodyEmpty ? '' : eol}${body}${eol}${typeIndent}` });
        }
    }
    return edits;
}

/* ───────────────────────── imports ───────────────────────── */

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function importEdits(file, ctx, declaredHere) {
    const { lang } = ctx;
    const text = file.text;
    const eol = eolOf(text);
    const wanted = [];
    const firstType = file.types.length ? Math.min(...file.types.map((t) => t.range.start)) : text.length;
    const head = text.slice(0, firstType);
    if (lang.dialect === 'java' || lang.dialect === 'csharp') {
        const java = lang.dialect === 'java';
        const targets = new Set();
        for (const name of ctx.used) {
            if (declaredHere.has(name)) continue;
            const spec = ctx.modelByName.get(name);
            if (spec) { if (spec.package && spec.package !== file.package) targets.add(java ? `${spec.package}.${localName(spec).split('.')[0]}` : spec.package); }
            else if (lang.imports[name]) targets.add(lang.imports[name]);
        }
        for (const target of [...targets].sort()) {
            const pattern = java
                ? new RegExp(`^[ \\t]*import\\s+(static\\s+)?(${escapeRegExp(target)}|${escapeRegExp(target.slice(0, target.lastIndexOf('.')))}\\.\\*)\\s*;`, 'm')
                : new RegExp(`^[ \\t]*(global\\s+)?using\\s+${escapeRegExp(target)}\\s*;`, 'm');
            if (!pattern.test(text)) wanted.push(java ? `import ${target};` : `using ${target};`);
        }
    } else if (lang.dialect === 'typescript') {
        const names = new Set();
        for (const name of ctx.used) {
            if (declaredHere.has(name)) continue;
            const path = ctx.pathOfType.get(name);
            if (!path || path === file.path) continue;
            if (new RegExp(`^\\s*import\\b[^;]*\\b${escapeRegExp(name)}\\b`, 'm').test(head)) continue;
            names.add(name);
        }
        for (const name of [...names].sort()) {
            const from = dirOf(file.path).split('/').filter(Boolean);
            const to = ctx.pathOfType.get(name).replace(/\.[^./]+$/, '').split('/').filter(Boolean);
            let common = 0;
            while (common < from.length && common < to.length - 1 && from[common] === to[common]) common += 1;
            const up = from.length - common;
            wanted.push(`import { ${name} } from '${up ? '../'.repeat(up) : './'}${to.slice(common).join('/')}${lang.importSuffix || ''}';`);
        }
    }
    if (!wanted.length) return [];
    const lineOf = /^[ \t]*(?:import\b|(?:global\s+)?using\s)[^\n]*$/gm;
    let last = -1;
    let m;
    while ((m = lineOf.exec(head))) last = m.index + m[0].length;
    if (last >= 0) { const at = lineEnd(text, last); return [{ s: at, e: at, text: `${wanted.join(eol)}${eol}` }]; }
    const pkg = /^[ \t]*package\s+[^;]+;[^\n]*$/m.exec(head);
    if (pkg) { const at = lineEnd(text, pkg.index + pkg[0].length); return [{ s: at, e: at, text: `${eol}${wanted.join(eol)}${eol}` }]; }
    return [{ s: 0, e: 0, text: `${wanted.join(eol)}${eol}${eol}` }];
}

/** Apply non-overlapping edits; an edit that overlaps an earlier one is dropped and reported. */
export function applyEdits(text, edits, notes = []) {
    const ordered = edits.filter(Boolean).map((edit, i) => ({ ...edit, i })).sort((a, b) => a.s - b.s || a.e - b.e || a.i - b.i);
    let out = '';
    let at = 0;
    for (const edit of ordered) {
        if (edit.s < at) { notes.push({ code: 'overlap', at: edit.s }); continue; }
        out += text.slice(at, edit.s) + edit.text;
        at = edit.e;
    }
    return out + text.slice(at);
}

/* ───────────────────────── the plan ───────────────────────── */

/**
 * @param {object} doc
 * @param {{ path: string, text: string }[]} files  the existing sources (paths relative to the chosen folder, `/` separated)
 * @param {{ lang: object, scope?: string, diagramId?: string, removeMissing?: boolean }} options
 * @returns {{ files: { path, status, before, after }[], notes: object[], stats: { added, updated, removed, created } }}
 */
export function planSync(doc, files, { lang, scope = 'document', diagramId = null, removeMissing = false } = {}) {
    const notes = [];
    const stats = { added: 0, updated: 0, removed: 0, created: 0 };
    const all = specsFromModel(doc);
    const wanted = specsFromModel(doc, { scope, diagramId });
    const parsed = parseFiles(files, lang);
    for (const failure of parsed.failed) notes.push({ code: 'parse', name: failure.path, detail: failure.message });
    const codeSpecs = specsFromCode(parsed.files, lang);
    const kinds = new Map([...all, ...codeSpecs].map((s) => [s.name, s.kind]));
    resolveBases(codeSpecs, (name) => kinds.get(name) || null);

    // model type → its declarations in the code
    const byQualified = new Map();
    const byLocal = new Map();
    const push = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value); };
    for (const code of codeSpecs) { push(byQualified, qualifiedName(code), code); push(byLocal, localName(code), code); }
    const modelLocal = new Map();
    for (const spec of all) modelLocal.set(localName(spec), (modelLocal.get(localName(spec)) || 0) + 1);
    const declarations = new Map();
    for (const spec of wanted) {
        let found = byQualified.get(qualifiedName(spec));
        if (!found && modelLocal.get(localName(spec)) === 1) {
            const candidates = byLocal.get(localName(spec)) || [];
            if (new Set(candidates.map(qualifiedName)).size === 1) found = candidates;
        }
        if (found) declarations.set(spec, found);
    }

    // where each type lives (existing file, or the file a new type will get)
    const missing = wanted.filter((spec) => !declarations.has(spec));
    const hasOuterInCode = (spec) => !!spec.outer && [...declarations.keys()].some((s) => s.package === spec.package && localName(s) === spec.outer);
    const hasOuterNew = (spec) => !!spec.outer && missing.some((s) => s.package === spec.package && localName(s) === spec.outer);
    const newTops = missing.filter((spec) => !hasOuterInCode(spec));
    const placed = new Map();
    const dirOfPackage = new Map();
    let root = null;
    for (const code of codeSpecs) {
        if (code.outer) continue;
        const dir = dirOf(code.file);
        if (!dirOfPackage.has(code.package)) dirOfPackage.set(code.package, dir);
        const tail = code.package ? code.package.split('.').join('/') : '';
        if (root === null && (dir === tail || dir.endsWith(`/${tail}`) || !tail)) root = tail ? dir.slice(0, dir.length - tail.length).replace(/\/$/, '') : dir;
    }
    const newPath = (spec) => {
        const natural = filePath(spec, lang);
        if (dirOfPackage.has(spec.package)) { const dir = dirOfPackage.get(spec.package); return dir ? `${dir}/${baseOf(natural)}` : baseOf(natural); }
        return root ? `${root}/${natural}` : natural;
    };
    const pathOfType = new Map();
    for (const code of codeSpecs) if (!pathOfType.has(code.name)) pathOfType.set(code.name, code.file);
    for (const spec of newTops) if (!hasOuterNew(spec)) { placed.set(spec, newPath(spec)); if (!pathOfType.has(spec.name)) pathOfType.set(spec.name, placed.get(spec)); }

    const modelByName = new Map();
    for (const spec of all) { if (!modelByName.has(spec.name)) modelByName.set(spec.name, spec); }
    const modelNames = new Set(all.map((s) => s.name));
    const out = [];

    // existing files
    for (const file of parsed.files) {
        const used = new Set();
        const fileNotes = [];
        const ctx = {
            lang, text: file.text, eol: eolOf(file.text), scripted: lang.dialect === 'typescript' || lang.dialect === 'javascript',
            removeMissing, notes: fileNotes, stats, used, modelNames, modelByName, pathOfType, typeName: '',
            // the types of the model that belong inside this one and that the code does not declare yet
            nestedFor: (model) => {
                const own = localName(model);
                const group = missing.filter((s) => s.package === model.package && s.outer && (s.outer === own || s.outer.startsWith(`${own}.`)));
                return emitNested(group, lang, { all, used });
            },
        };
        const edits = [];
        const seen = new Set();
        for (const [model, list] of declarations) {
            for (const code of list) {
                if (code.file !== file.path || seen.has(code)) continue;
                seen.add(code);
                ctx.typeName = localName(model);
                // a type declared in several places (partial class): members are compared against all of them, added to the first
                const combined = list.length > 1 ? { ...code, attributes: list.flatMap((c) => (c === code ? c.attributes : c.attributes.map((a) => ({ ...a, source: null })))), operations: list.flatMap((c) => (c === code ? c.operations : c.operations.map((o) => ({ ...o, source: null })))) } : code;
                if (list.length > 1 && code !== list[0]) {
                    // later parts: update what they declare, add nothing
                    const own = { ...model, attributes: model.attributes.filter((a) => code.attributes.some((c) => c.name === a.name)), operations: model.operations.filter((o) => code.operations.some((c) => c.name === o.name)), literals: [] };
                    edits.push(...typeEdits(own, { ...code, supers: model.supers, interfaces: model.interfaces, isAbstract: isAbstractType(model) }, { ...ctx, removeMissing: false, nestedFor: () => [] }));
                } else edits.push(...typeEdits(model, combined, ctx));
            }
        }
        const declaredHere = new Set();
        const collect = (type) => { declaredHere.add(type.name); for (const nested of type.nested || []) collect(nested); };
        for (const type of file.types) collect(type);
        edits.push(...importEdits(file, ctx, declaredHere));
        const after = applyEdits(file.text, edits, fileNotes);
        for (const note of fileNotes) notes.push({ ...note, file: file.path });
        out.push({ path: file.path, status: after === file.text ? 'same' : 'changed', before: file.text, after });
    }

    // new files
    const fresh = newTops.filter((spec) => placed.has(spec));
    const withNested = [...fresh, ...missing.filter((spec) => hasOuterNew(spec) && !hasOuterInCode(spec))];
    if (fresh.length) {
        // references between files follow where the types really are, not where a fresh project would put them
        const paths = (spec) => placed.get(spec) || declarations.get(spec)?.[0]?.file || pathOfType.get(spec.name) || null;
        for (const generated of emitFiles(withNested, lang, { all, paths })) {
            out.push({ path: generated.path, status: 'new', before: '', after: generated.text });
            stats.created += 1;
        }
    }
    return { files: out, notes, stats };
}
