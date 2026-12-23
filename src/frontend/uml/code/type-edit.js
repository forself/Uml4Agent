/**
 * type-edit.js — the edits that bring one declared type in line with its classifier.
 *
 *   updateType(run, model, parts)     parts: the declarations of the type in the code (several for a C# partial class)
 *   asWritten(spec, member, lang)     how a member (or, without one, the type) reads after the generator has written it
 *
 * `run` is what sync.js knows about the whole plan: { lang, scripted, removeMissing, known(name), fileOf(code),
 * nestedFor(model), withheld(model, parts), unsaid }. A change to a member is handed to its file as one piece —
 * file.commit({ label, edits, refs, stat }) — and is made completely or not at all.
 *
 * Whatever is not certain is left as it is and reported with file.note(code, name, detail, { reason }): overloads that
 * cannot be told apart, members whose place in the code does not allow the change, names the class uses already.
 * Deleting (`removeMissing`) spares everything such a note was written about, and says of each member that the model
 * lacks and that stays all the same why it does. `reason` is a key of code.why.* in the interface.
 */
import { renderType, mapTypeText, isVoid, simpleName, normalizeType, unqualify, sameType, nameKey } from './types.js';
import {
    localName, attributeDiff, operationDiff, isAbstractType, accessorNames, specsFromCode, resolveBases, pairMembers, declares, sameReturn, memberKey, isPartialTwin, sameTemplateParams, typeToWrite,
} from './spec.js';
import { parseSource } from './parse.js';
import { emitFiles, memberLines, baseClause, paramsText, createRefs } from './emit.js';
import { pairOperations } from './match.js';
import { modifierEdits, accessorEdits } from './modifiers.js';
import { paramEdits } from './params-edit.js';

const lineStart = (text, at) => text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text, at) => { const nl = text.indexOf('\n', at); return nl < 0 ? text.length : nl + 1; };
const blank = (text, s, e) => /^[ \t\r]*$/.test(text.slice(s, e));
const indentAt = (text, at) => /^[ \t]*/.exec(text.slice(lineStart(text, at)))[0];
const plainName = (name) => String(name).replace(/^[#@]/, '');
const wordsOf = (item) => item.mods.map((m) => m.v);
/** A default value without its quotes: `'x'` and `"x"` are one value. */
const plainValue = (value) => (/^(["']).*\1$/s.test(value) ? value.slice(1, -1) : value);

/** What an `async` method can return; anything else has to be wrapped, and by whom is not ours to say. */
const AWAITED = {
    'typescript': ['Promise', 'AsyncGenerator', 'AsyncIterable', 'AsyncIterableIterator'],
    'csharp': ['void', 'Task', 'ValueTask', 'IAsyncEnumerable', 'IAsyncEnumerator'],
};

/* ───────────────────────── what the generator would have written ───────────────────────── */

const written = new WeakMap();

/** The type alone, with this one member (or none), written and read back: { spec, type } of the only type in that text. */
export function asWritten(spec, member, lang) {
    const key = member || spec;
    const cache = written.get(key) || new Map();
    if (cache.has(lang.id)) return cache.get(lang.id);
    const shell = {
        ...spec, key: 'written', outer: '', package: '', supers: [], interfaces: [], templateParams: [], isAbstract: isAbstractType(spec),
        attributes: member && !member.params ? [member] : [], operations: member?.params ? [member] : [], literals: [],
    };
    const [file] = emitFiles([shell], lang);
    const parsed = parseSource(file.text, { lang, path: file.path });
    const [read] = resolveBases(specsFromCode([parsed], lang), () => null);
    const result = { spec: read || null, type: parsed.types[0] || null };
    cache.set(lang.id, result);
    written.set(key, cache);
    return result;
}

/** The differences that remain when the member has been written: what the language cannot say is no difference. */
function realDiff(compare, model, readBack, code, lang, inInterface) {
    const diff = compare(model, code, lang, { inInterface });
    if (!readBack || !Object.keys(diff).length) return diff;
    const again = compare(readBack, code, lang, { inInterface });
    for (const key of Object.keys(diff)) if (!again[key]) delete diff[key];
    return diff;
}

/* ───────────────────────── one member ───────────────────────── */

/**
 * A file on which a change is only tried: what the change would say and write is taken down and nothing is done. For
 * changes that have to be made in two places or not at all.
 */
function rehearsalOf(run, file) {
    const trial = Object.create(file);
    trial.said = [];
    trial.writes = false;
    trial.note = (...words) => { trial.said.push(words); };
    trial.admit = (refs, label) => {
        const problem = run.imports.problem(file, refs, run.current);
        if (problem) trial.note(problem.code, label, problem.name);
        return !problem;
    };
    trial.commit = ({ label, edits, refs }) => {
        if (!edits.some((edit) => file.text.slice(edit.s, edit.e) !== edit.text)) return true;
        trial.writes = true;
        return trial.admit(refs, label);
    };
    return trial;
}

/**
 * Lines inside a member that stand as far to the left as the members do and read like one. Either the member has
 * swallowed its neighbours — a literal that was misread, so that its end was found too late — or its author does not
 * indent; the two cannot be told apart, so neither is touched by a deletion.
 */
function neighboursIn(file, range) {
    const { text } = file;
    const from = lineStart(text, range.declStart);
    if (range.declStart < 0 || !blank(text, from, range.declStart)) return [];
    const indent = text.slice(from, range.declStart);
    return text.slice(Math.min(lineEnd(text, range.declStart), range.end), range.end).split('\n').filter((line) => {
        const rest = line.slice(indent.length);
        return line.startsWith(indent) && /^[\p{L}\p{Nd}_$#@'"*[]/u.test(rest) && /[({=;:]/.test(rest) && !/^(?:where|else|catch|finally|while|case|default|throws)\b/.test(rest);
    });
}

/** Whether the text of a member can be trusted to be that member and nothing else. */
function isWhole(file, range) {
    const { tokens } = file;
    for (let i = file.layout.tokenAt(range.start); i < tokens.length && tokens[i].s < range.end; i += 1) if (tokens[i].open) return false;
    return neighboursIn(file, range).length === 0;
}

/** Whether a member other than a constructor gives the field a new value: read-only, it would not compile. */
function isReassigned(run, parts, name) {
    for (const part of parts) {
        const { tokens, layout } = run.fileOf(part);
        const { bodyOpen, bodyClose } = part.source.range;
        if (bodyOpen < 0) continue;
        const skipped = part.source.members.filter((m) => m.range.start >= 0 && (m.kind === 'constructor' || ((m.kind === 'field' || m.kind === 'property') && nameKey(plainName(m.name)) === nameKey(name)))).map((m) => m.range);
        for (let i = layout.tokenAt(bodyOpen + 1); i < tokens.length && tokens[i].s < bodyClose; i += 1) {
            const t = tokens[i];
            if (t.k !== 'id' || plainName(t.v) !== name || (tokens[i - 1]?.v === '.' && tokens[i - 2]?.v !== 'this')) continue;
            if (skipped.some((r) => t.s >= r.start && t.s < r.end)) continue;
            let after = '';
            for (let k = i + 1; k < tokens.length && k < i + 5 && tokens[k].k === 'op' && (k === i + 1 || tokens[k].s === tokens[k - 1].e); k += 1) after += tokens[k].v;
            const start = tokens[i - 1]?.v === '.' ? i - 2 : i;
            const before = `${tokens[start - 2]?.v ?? ''}${tokens[start - 1]?.v ?? ''}`;
            if (/^(?:=(?![=>])|(?:[-+*/%&|^]|\*\*|<<|>>>?|\?\?|&&|\|\|)=|\+\+|--)/.test(after) || before === '++' || before === '--') return true;
        }
    }
    return false;
}

/** Remove a member with its comment block and its line. */
function removalEdit(text, range) {
    let s = range.start;
    let e = range.end;
    // the rest of its last line goes too when that is nothing but a comment on the member
    const rest = /^[ \t]*(?:\/\/[^\n]*|\/\*[^\n]*?\*\/)?[ \t]*\r?(?:\n|$)/.exec(text.slice(e));
    if (!blank(text, lineStart(text, s), s)) {
        if (rest) while (s > 0 && (text[s - 1] === ' ' || text[s - 1] === '\t')) s -= 1;
        return { s, e, text: '' };                                        // others share its line: that line stays
    }
    if (!rest) {
        while (text[e] === ' ' || text[e] === '\t') e += 1;               // more follows on its last line: it moves up to where this one began
        return { s, e, text: '' };
    }
    s = lineStart(text, s);
    e += rest[0].length;
    // a blank line on both sides would leave two: take the one above along
    const above = lineStart(text, s - 1);
    const nextLineBlank = e < text.length && !text.slice(e, lineEnd(text, e)).trim();
    if (s > 0 && blank(text, above, s - 1) && (nextLineBlank || text.slice(e).trimStart().startsWith('}'))) s = above;
    return { s, e, text: '' };
}

/** A type range can be replaced when the type is all there is in it. */
const isBare = (file, range, dialect) => file.layout.isPlain(range.s, range.e) && !(dialect === 'java' && file.text.slice(range.s, range.e).includes('@'));

/** Why a field cannot be edited where it stands, '' when it can. */
function fixedField(code) {
    const member = code.source;
    if (!member) return code.component ? 'header' : 'parameter-property';
    if (member.implicit || member.range.start < 0) return 'constructor-field';
    if (member.shared) return 'shared';
    return code.accessor ? 'accessor' : '';
}

/** JavaScript states some of this in comments only (`@protected`, `@abstract`), and those are not rewritten: told once for all of them. */
function noteUnsaid(run, model, readBack, code, label) {
    if (run.lang.dialect !== 'javascript' || !readBack) return;
    const inComment = ['#', '~'].includes(readBack.visibility) && model.visibility === readBack.visibility && model.visibility !== code.visibility;
    if (inComment || (readBack.isAbstract && !code.isAbstract)) run.unsaid.add(label);
}

function attributeChange(run, model, spec, code, file, label, parts) {
    const { lang } = run;
    const member = code.source;
    const inInterface = spec.kind === 'interface';
    const back = asWritten(spec, model, lang).spec;
    const readBack = back?.attributes.find((a) => a.name === model.name);
    const diff = realDiff(attributeDiff, model, readBack, code, lang, inInterface);
    if (inInterface) delete diff.visibility; else noteUnsaid(run, model, readBack, code, label);
    const left = (reason) => file.note('left', label, '', { reason });
    if (model.default !== undefined && readBack?.default !== undefined && plainValue(readBack.default) !== plainValue(code.default ?? '')) left('default');       // values are the author's
    if (!Object.keys(diff).length) return;
    const fixed = fixedField(code);
    if (fixed) { left(fixed); return; }
    if (member.kind === 'property' && diff.isReadOnly) { left('property'); delete diff.isReadOnly; }          // decided by the accessors, not by a keyword
    if (diff.isReadOnly && model.isReadOnly) {
        // what is read-only needs its value where it is declared or in every constructor, and never another one
        const problem = isReassigned(run, parts, code.name) ? 'reassigned' : lang.dialect === 'java' && member.init === null ? 'no-value' : '';
        if (problem) { left(problem); delete diff.isReadOnly; }
    }
    if (diff.visibility && member.name.startsWith('#')) { left('private-name'); return; }
    const refs = createRefs();
    const edits = [];
    const change = {};
    if (diff.visibility) change.visibility = model.visibility;
    if (diff.isStatic) change.isStatic = model.isStatic;
    if (diff.isReadOnly) change.isReadOnly = model.isReadOnly;
    if (Object.keys(change).length) {
        const words = modifierEdits(member, change, lang, file.text);
        const own = diff.visibility ? accessorEdits(member.accessors, model.visibility, lang, file.text) : [];
        if (!words || !own) { left('words'); return; }
        edits.push(...words, ...own);
    }
    if (diff.type) {
        if (member.dims || (member.type && !isBare(file, member.type, lang.dialect))) { left('type'); return; }
        let card = model.card;
        if (run.scripted && member.optional) {                             // name?: Type
            const mark = { s: member.range.nameEnd, e: member.range.afterName };
            if (file.text.slice(mark.s, mark.e).trim() !== '?') { left('type'); return; }
            if (card === 'optional') card = 'one'; else edits.push({ ...mark, text: '' });
        }
        const wanted = typeToWrite(model, code);
        const type = renderType(wanted, card, lang);
        paramsText({ params: [{ name: 'x', type: wanted, card }] }, lang, { refs });
        const text = run.scripted ? `: ${type}` : type;
        if (member.type) edits.push({ s: member.type.s, e: member.type.e, text });
        else if (run.scripted) edits.push({ s: member.range.afterName, e: member.range.afterName, text });
    }
    file.commit({ label, edits, refs, stat: 'updated' });
}

/** Whether the names after `bodyStart` of a member include one of these; returns those it finds. */
function mentioned(file, member, names) {
    const found = new Set();
    const { tokens } = file;
    for (let i = file.layout.tokenAt(member.range.bodyStart); i < tokens.length && tokens[i].s < member.range.end; i += 1) {
        const t = tokens[i];
        if (t.k === 'id' && tokens[i - 1]?.v !== '.' && names.includes(plainName(t.v))) found.add(plainName(t.v));
        else if (t.k === 'str' && /[`$]/.test(t.v)) for (const name of names) if (t.v.includes(name)) found.add(name);      // `${name}`
    }
    return [...found];
}

/** The signature of a TypeScript overload: what it says has to agree with the implementation behind it. */
const isOverloadSignature = (run, member, type) => run.lang.dialect === 'typescript' && !member.hasBody && type.kind === 'class' && type.members.some((m) => m !== member && m.name === member.name && m.hasBody);

/** Whether the parameters or their types read differently from the model. */
function paramsDiffer(run, model, spec, code) {
    const readBack = asWritten(spec, model, run.lang).spec?.operations.find((o) => o.isConstructor === model.isConstructor && o.name === model.name);
    return !!realDiff(operationDiff, model, readBack, code, run.lang, spec.kind === 'interface').params;
}

/**
 * `keepParams`: the list is right as it is, although a name in it is another one (the other half of a partial method).
 * @returns {boolean} whether the declaration says what the model says when this is done
 */
function operationChange(run, model, spec, code, file, type, label, { canBeAbstract, repeats, keepParams = false, count = 1 }) {
    const { lang } = run;
    const member = code.source;
    if (!member || member.range.start < 0) return false;
    const inInterface = spec.kind === 'interface';
    const back = asWritten(spec, model, lang).spec;
    const readBack = back?.operations.find((o) => o.isConstructor === model.isConstructor && o.name === model.name);
    const diff = realDiff(operationDiff, model, readBack, code, lang, inInterface);
    if (inInterface) { delete diff.isAbstract; delete diff.visibility; } else noteUnsaid(run, model, readBack, code, label);
    if (model.isConstructor) { delete diff.isStatic; delete diff.isAbstract; }
    if (keepParams) delete diff.params;
    if (!diff.params && model.params.length === code.params.length && model.params.some((p, i) => p.default !== undefined && readBack?.params[i]?.default !== undefined
        && plainValue(readBack.params[i].default) !== plainValue(code.params[i].default ?? ''))) file.note('left', label, '', { reason: 'default' });
    if (diff.isAbstract && model.isAbstract && member.hasBody) {
        // making it abstract would mean deleting the body: that is the author's call, not ours
        file.note('has-body', label);
        delete diff.isAbstract;
    }
    if (!Object.keys(diff).length) return true;
    const left = (reason) => { file.note('left', label, '', { reason }); return false; };
    if (member.explicit) return left('explicit');
    if (isOverloadSignature(run, member, type)) return left('overloads');
    if (diff.params && repeats(model)) { file.note('member-exists', label); return false; }
    if (diff.visibility && member.name.startsWith('#')) return left('private-name');
    if (diff.isAbstract && model.isAbstract && (!canBeAbstract || ['native', 'extern', 'partial', 'declare'].some((w) => wordsOf(member).includes(w)))) return left('abstract');

    const refs = createRefs();
    const edits = [];
    const change = {};
    if (diff.visibility) change.visibility = model.visibility;
    if (diff.isStatic) change.isStatic = model.isStatic;
    if (diff.isAbstract) change.isAbstract = model.isAbstract;
    if (Object.keys(change).length) {
        const list = modifierEdits(member, change, lang, file.text);
        if (!list) return left('words');
        edits.push(...list);
    }
    let dropped = [];
    let expected = null;
    let complete = true;
    if (diff.params) {
        const own = createRefs();
        const list = paramEdits({ model, written: readBack, code, member, text: file.text, layout: file.layout, lang, refs: own });
        if (!list.refused) {
            edits.push(...list.edits);
            dropped = list.dropped;
            expected = { type, member, params: model.params };
            for (const kind of Object.keys(own)) for (const name of own[kind]) refs[kind].add(name);
        } else { file.note('params', label, '', { reason: list.refused }); complete = false; }
    }
    if (diff.returnType) {
        const range = run.scripted ? member.ret : member.type;
        if (range && !isBare(file, range, lang.dialect)) return left('type');
        const type2 = isVoid(model.returnType, lang) ? lang.void : mapTypeText(model.returnType, lang);
        if (wordsOf(member).includes('async') && AWAITED[lang.dialect] && !AWAITED[lang.dialect].includes(simpleName(type2))) return left('async');
        memberLines({ ...spec, kind: 'interface' }, { ...model, params: [] }, lang, { refs });          // for the names it refers to
        const text = run.scripted ? `: ${type2}` : type2;
        if (range) edits.push({ s: range.s, e: range.e, text });
        else if (run.scripted) edits.push({ s: member.range.afterParams, e: member.range.afterParams, text });
    }
    if (diff.isAbstract && !model.isAbstract && !member.hasBody) {
        const { eol, text } = file;
        const indent = indentAt(text, member.range.declStart);
        const open = lang.braceOnNewLine ? `${eol}${indent}{` : ' {';
        const semicolon = text[member.range.end - 1] === ';';
        for (const name of lang.stubUses || []) refs.library.add(name);
        edits.push({ s: semicolon ? member.range.end - 1 : member.range.end, e: member.range.end, text: `${open}${eol}${indent}${lang.indent}${lang.stub}${eol}${indent}}` });
    }
    const done = file.commit({ label, edits, refs, stat: 'updated', count, expected });
    if (done && dropped.length && member.hasBody) {
        const still = mentioned(file, member, dropped.filter((name) => !model.params.some((p) => p.name === name)));
        if (still.length) file.note('param-used', label, still.join(', '));
    }
    return done && complete;
}

/* ───────────────────────── names a class has already ───────────────────────── */

/** A parameter type as overloading sees it: Java forgets type arguments, C# the `?`. */
function signatureType(p, dialect) {
    let type = unqualify(normalizeType(p.typeText || ''));
    if (dialect === 'java') {
        let out = '';
        let depth = 0;
        for (const ch of type) { if (ch === '<') depth += 1; else if (ch === '>') depth -= 1; else if (depth === 0) out += ch; }
        type = out.trim() + (p.rest ? '[]' : '');
    } else type = type.replace(/\?/g, '');
    return `${(p.mods || []).some((m) => m === 'ref' || m === 'out') ? 'ref ' : ''}${type}`;
}

const signature = (params, dialect) => params.map((p) => signatureType(p, dialect)).join(',');

/** What a parsed type declares: [{ what: 'field' | 'method' | 'new' | 'type', name, signature, primary? }]. */
function declarationsOf(type, dialect) {
    const out = [];
    const scripted = dialect === 'typescript' || dialect === 'javascript';
    for (const m of type.members) {
        const what = m.kind === 'constructor' ? 'new' : m.kind === 'method' ? 'method' : 'field';
        out.push({ what, name: what === 'new' ? 'constructor' : nameKey(plainName(m.name)), signature: what === 'field' ? '' : signature(m.params, dialect) });
        if (scripted && what === 'new') for (const p of m.params) if (p.access?.length) out.push({ what: 'field', name: p.name, signature: '' });
    }
    if (type.components.length) {
        if (type.kind === 'record') {
            for (const p of type.components) {
                out.push({ what: 'field', name: p.name, signature: '' });
                if (dialect === 'java') out.push({ what: 'method', name: p.name, signature: '' });             // the accessor the compiler makes
            }
        }
        out.push({ what: 'new', name: 'constructor', signature: signature(type.components, dialect), primary: true });
    }
    for (const nested of type.nested || []) out.push({ what: 'type', name: nested.name, signature: '' });
    return out;
}

/**
 * Names at member level that belong to nothing the reader reported: an event, a delegate, what it did not understand,
 * and what seems to be a member of its own inside another one.
 */
function unreadNames(file, type) {
    const out = { any: new Set(), called: new Set() };
    if (type.range.bodyOpen < 0) return out;
    const spans = [...type.members.filter((m) => !m.implicit).map((m) => m.range), ...(type.nested || []).map((n) => n.range)];
    for (const range of spans) {
        for (const line of neighboursIn(file, range)) for (const word of line.match(/[\p{L}_$][\p{L}\p{Nd}_$]*/gu) || []) { out.any.add(word); out.called.add(word); }
    }
    const { tokens } = file;
    let depth = 0;
    for (let i = file.layout.tokenAt(type.range.bodyOpen + 1); i < tokens.length && tokens[i].s < type.range.bodyClose; i += 1) {
        const t = tokens[i];
        if (spans.some((r) => t.s >= r.start && t.s < r.end)) continue;
        if (t.k === 'op') { if ('([{'.includes(t.v)) depth += 1; else if (')]}'.includes(t.v)) depth -= 1; continue; }
        if (depth !== 0) continue;
        const name = nameKey(plainName(t.k === 'str' ? t.v.slice(1, -1) : t.v));
        out.any.add(name);
        if (tokens[i + 1]?.v === '(' || tokens[i + 1]?.v === '<') out.called.add(name);
    }
    return out;
}

/** The names of a type in all its parts, and whether a new member would be a second one of its name. */
function createNames(run, parts) {
    const { dialect } = run.lang;
    const has = parts.flatMap((part) => declarationsOf(part.source, dialect));
    const unread = parts.map((part) => unreadNames(run.fileOf(part), part.source));
    const typeName = parts[0].name;
    const clash = (one) => {
        if (one.what === 'new') {
            return has.some((x) => x.what === 'new' && (run.scripted || x.signature === one.signature || x.primary))
                || unread.some((u) => u.any.has(run.scripted ? 'constructor' : typeName));
        }
        if (run.scripted) return has.some((x) => x.name === one.name && x.what !== 'new') || unread.some((u) => u.any.has(one.name));
        const twin = (x) => (one.what === 'method' && x.what === 'method' ? x.signature === one.signature : dialect === 'csharp' ? x.what !== 'new' : x.what === one.what);
        return has.some((x) => x.name === one.name && twin(x)) || unread.some((u) => (one.what === 'method' && dialect === 'java' ? u.called : u.any).has(one.name));
    };
    return { clashes: (declared) => declared.some(clash), take: (declared) => { has.push(...declared); } };
}

/* ───────────────────────── header ───────────────────────── */

/** A class that starts to have a superclass needs `super` in its constructor; one that stops must not have it anywhere. */
function superFits(run, file, type, hadOne, hasOne) {
    if (!run.scripted || type.kind !== 'class' || hadOne === hasOne) return true;
    const withBody = type.members.filter((m) => m.hasBody && !m.implicit);
    return hasOne ? withBody.filter((m) => m.kind === 'constructor').every((m) => mentioned(file, m, ['super']).length > 0)
        : withBody.every((m) => mentioned(file, m, ['super']).length === 0);
}

/**
 * The base list of one declaration. What the model knows is the model's to decide; what it does not know (library
 * types) stays. An entry is satisfied by the word it stands behind, `extends` or `implements`, whichever it is.
 * @returns {{ edits, refs } | { refused: 'left' | 'super', reason? } | null}
 */
function baseChange(run, model, part, file, isMain, elsewhere) {
    const { lang } = run;
    const type = part.source;
    if (type.kind === 'enum' || type.range.baseInsert <= 0) return null;
    const inDocs = lang.dialect === 'javascript';                          // interfaces, and any further superclass
    const single = type.kind === 'class' && lang.dialect !== 'csharp';     // `extends` takes one name
    const entries = [...type.extends.map((b) => ({ ...b, extend: true })), ...type.implements, ...type.bases];
    const wanted = new Set([...model.supers, ...model.interfaces].map(simpleName));
    const has = new Set([...entries.map((b) => b.name), ...elsewhere]);
    const kept = entries.filter((b) => !run.known(b.name) || wanted.has(b.name));
    const fresh = (names) => (isMain ? names.filter((n) => !has.has(simpleName(n))) : []);
    const supers = fresh(model.supers);
    const interfaces = inDocs ? [] : fresh(model.interfaces);
    let extend = kept.filter((b) => b.extend).map((b) => b.raw);
    if (supers.length && type.kind !== 'interface') {
        // a class of a library is its superclass already: two are not possible, and which one is right is not ours to say
        const foreign = kept.some((b) => !run.known(b.name) && (single ? b.extend : lang.dialect === 'csharp' && !/^I[\p{Lu}]/u.test(b.name)));
        if (foreign) return { refused: 'left', reason: 'superclass' };
        if (single && !extend.length) extend = [supers.shift()];
    }
    if (inDocs) supers.length = 0;
    if (kept.length === entries.length && !supers.length && !interfaces.length && (!single || extend.length === type.extends.length)) return null;
    if (type.range.baseStart >= 0 && !file.layout.isPlain(type.range.baseStart, type.range.baseEnd)) return { refused: 'left', reason: 'type' };
    if (!superFits(run, file, type, type.extends.length > 0, extend.length > 0)) return { refused: 'super' };

    const raws = kept.filter((b) => !(single && b.extend)).map((b) => b.raw);
    const shaped = { kind: type.kind === 'interface' ? 'interface' : 'class', stereotypes: type.kind === 'record' ? ['record'] : [], supers: [], interfaces: [] };
    if (single) { shaped.supers = extend; shaped.interfaces = [...raws, ...supers, ...interfaces]; }
    else shaped.supers = lang.dialect === 'csharp' && type.kind !== 'interface' ? [...supers, ...raws, ...interfaces] : [...raws, ...supers, ...interfaces];
    const clause = baseClause(shaped, lang);
    const refs = createRefs();
    for (const name of [...model.supers, ...(inDocs ? [] : model.interfaces)]) refs.used.add(simpleName(name));
    if (single && extend.length && !type.extends.some((b) => b.raw === extend[0])) refs.values.add(String(extend[0]).split(/[.<]/)[0]);
    const { baseStart, baseEnd, baseInsert } = type.range;
    if (baseStart < 0) return { edits: [{ s: baseInsert, e: baseInsert, text: clause }], refs };
    if (clause) return { edits: [{ s: baseStart, e: baseEnd, text: clause.trimStart() }], refs };
    return { edits: [{ s: file.layout.isPlain(baseInsert, baseStart) && !file.text.slice(baseInsert, baseStart).trim() ? baseInsert : baseStart, e: baseEnd, text: '' }], refs };
}

/* ───────────────────────── enumerations ───────────────────────── */

/**
 * Whether the constants simply count up, so that the one behind the last gets the value it should: not in a set of
 * `[Flags]`, and not where somebody gave them numbers of their own (1, 2, 4 or 10, 20): a further one would be chosen as well.
 */
function countsUp(file, type) {
    const { text, tokens, layout } = file;
    for (let i = layout.tokenAt(type.range.start); i < tokens.length && tokens[i].s < type.range.keywordStart; i += 1) if (tokens[i].k === 'id' && /^Flags(?:Attribute)?$/.test(tokens[i].v)) return false;
    let next = null;
    for (const l of type.literals) {
        const value = l.value === 'num' ? Number(text.slice(text.lastIndexOf('=', l.e) + 1, l.e).trim().replace(/_|[uUlLnN]+$/g, '')) : next ?? 0;
        if (!Number.isInteger(value) || (next !== null && value !== next)) return false;
        next = value + 1;
    }
    return true;
}

function literalChange(run, model, part, file, label) {
    const { lang } = run;
    const type = part.source;
    const { text, eol } = file;
    const present = new Set(part.literals.map(nameKey));
    const missing = model.literals.filter((l, i) => !present.has(nameKey(model.rawLiterals[i])));
    const wanted = new Set(model.rawLiterals.map(nameKey));
    const surplus = part.literals.filter((l) => !wanted.has(nameKey(l)));
    if (run.removeMissing && surplus.length) file.note('left', label, surplus.join(', '), { reason: 'constant' });      // code may be comparing with it
    if (!missing.length || type.range.bodyOpen < 0) return;
    const left = (extra) => file.note('left', label, missing.join(', '), extra);
    const taken = new Set(type.members.map((m) => nameKey(plainName(m.name))));
    const last = type.literals[type.literals.length - 1];
    // constants that are built with arguments, or whose values somebody chose: one of ours would not fit in
    const chosen = type.literals.some((l) => l.args || l.value === 'other') || (type.frozen && type.literals.some((l) => l.value === 'num'));
    if (chosen || missing.some((l) => taken.has(nameKey(l)))) { left(); return; }
    if (!type.frozen && last && last.value !== 'str' && !countsUp(file, type)) { left({ reason: 'value' }); return; }
    const one = type.frozen ? (name) => `${name}: '${name}'` : last?.value === 'str' ? (name) => `${name} = '${name}'` : (name) => name;
    const edits = [];
    if (last) {
        const indent = indentAt(text, last.s);
        const inline = !text.slice(type.range.bodyOpen, last.e).includes('\n');       // a one-line enum stays on its line
        const line = lineEnd(text, last.e);
        const notes = file.layout.comments(last.e, Math.min(line, type.range.bodyClose));
        if (!inline && notes.length) {
            // the comment behind the last constant stays with it
            const between = text.slice(last.e, notes[0].s).trim();
            if (line > type.range.bodyClose || notes.some((n) => n.e > line) || (between && between !== ',')) { left(); return; }
            if (between) edits.push({ s: line, e: line, text: missing.map((name) => `${indent}${one(name)},${eol}`).join('') });
            else {
                edits.push({ s: last.e, e: last.e, text: ',' });
                edits.push({ s: line, e: line, text: missing.map((name, i) => `${indent}${one(name)}${i < missing.length - 1 ? ',' : ''}${eol}`).join('') });
            }
        } else edits.push({ s: last.e, e: last.e, text: missing.map((name) => (inline ? `, ${one(name)}` : `,${eol}${indent}${one(name)}`)).join('') });
    } else {
        const at = type.range.bodyOpen + 1;
        const typeIndent = indentAt(text, type.range.start);
        const singleLine = !text.slice(at, type.range.bodyClose).includes('\n');
        edits.push({ s: at, e: at, text: `${eol}${missing.map((name) => typeIndent + lang.indent + one(name)).join(`,${eol}`)}${singleLine ? eol + typeIndent : ''}` });
    }
    file.commit({ label, edits, refs: createRefs(), stat: 'added', count: missing.length });
}

/* ───────────────────────── where new members go ───────────────────────── */

/** Edits that put blocks of lines into a type: fields after the last field, the rest before the closing brace; null when there is no safe place. */
function insertion(run, part, file, fields, others) {
    const { lang } = run;
    const type = part.source;
    const { text, eol, layout } = file;
    const open = type.range.bodyOpen;
    const close = type.range.bodyClose;
    if (open < 0) {
        // C#: `record Order(int Id);` gets a body in place of its semicolon
        const outer = indentAt(text, type.range.start);
        const lines = [...fields, ...others].map((block) => block.map((line) => (line ? outer + lang.indent + line : line)).join(eol));
        return [{ s: type.range.end - 1, e: type.range.end, text: `${eol}${outer}{${eol}${lines.join(eol + eol)}${eol}${outer}}` }];
    }
    const real = type.members.filter((m) => !m.implicit && m.range.start >= 0);
    const inside = [...real.map((m) => m.range), ...(type.nested || []).map((n) => n.range)];
    const home = layout.condition(open + 1);
    /** Between two members, in no comment and in no other `#if` branch than the type itself. */
    const free = (at) => at > open && at <= close && layout.isFree(at) && layout.condition(at) === home && !inside.some((r) => at > r.start && at < r.end);
    const typeIndent = indentAt(text, type.range.start);
    const first = real[0]?.range.start;
    const firstOnLine = real.length > 0 && blank(text, lineStart(text, first), first);
    const indent = firstOnLine ? indentAt(text, first) : typeIndent + lang.indent;
    const block = (lines) => lines.map((line) => (line ? indent + line : line)).join(eol);
    const joined = (blocks, spaced) => blocks.map(block).join(spaced ? eol + eol : eol);
    const edits = [];
    const spaced = fields.some((lines) => lines.length > 1);
    let fieldText = fields.length ? joined(fields, spaced) : '';
    const present = real.filter((m) => m.kind === 'field' || m.kind === 'property');
    const closeLine = lineStart(text, close);

    if (fieldText && present.length) {
        for (let i = present.length - 1; i >= 0; i -= 1) {
            const at = layout.afterLine(present[i].range.end);
            if (at > closeLine || !free(at)) continue;
            // fields that carry a doc comment are set apart by blank lines, like the ones emit.js writes
            edits.push({ s: at, e: at, text: `${spaced ? eol : ''}${fieldText}${eol}` });
            fieldText = '';
            break;
        }
    } else if (fieldText && firstOnLine && free(lineStart(text, first))) {
        edits.push({ s: lineStart(text, first), e: lineStart(text, first), text: `${fieldText}${eol}${eol}` });
        fieldText = '';
    }
    const tail = [];
    if (fieldText) tail.push(fieldText);
    if (others.length) tail.push(joined(others, true));
    if (!tail.length) return edits;
    const body = tail.join(eol + eol);
    const bodyEmpty = !text.slice(open + 1, close).trim();
    if (closeLine > open && blank(text, closeLine, close)) {
        if (!free(closeLine)) return null;
        const previousBlank = blank(text, lineStart(text, closeLine - 1), Math.max(closeLine - 1, 0));
        edits.push({ s: closeLine, e: closeLine, text: `${bodyEmpty || previousBlank ? '' : eol}${body}${eol}` });
    } else {
        // `class A {}` or `class A { int x; }`: open the body up
        if (!free(close)) return null;
        edits.push({ s: bodyEmpty ? open + 1 : close, e: close, text: `${eol}${bodyEmpty ? '' : eol}${body}${eol}${typeIndent}` });
    }
    return edits;
}

/* ───────────────────────── one type ───────────────────────── */

/**
 * @returns {boolean} false when nothing inside the type may be touched (it is another kind of type than in the model)
 */
export function updateType(run, model, parts) {
    const { lang } = run;
    const { dialect } = lang;
    const name = localName(model);
    const main = parts[0];
    const file = run.fileOf(main);
    const readBack = asWritten(model, null, lang).spec;
    const wrong = parts.find((part) => part.kind !== model.kind && part.kind !== readBack?.kind);
    if (wrong) { run.fileOf(wrong).note('kind', name, '', { model: model.kind, source: wrong.kind }); return false; }
    if (model.kind === 'enumeration') { literalChange(run, model, main, file, name); return true; }

    const home = new Map();                                                // which part a member of the code is in
    for (const part of parts) for (const m of [...part.attributes, ...part.operations]) home.set(m, part);
    const attributes = parts.flatMap((part) => part.attributes);
    // the definition and the implementation of a partial method are one operation: they change and go together or not at all
    const operations = [];
    const twins = new Map();
    for (const o of parts.flatMap((part) => part.operations)) {
        const first = operations.find((x) => isPartialTwin(x, o));
        if (first) twins.set(first, o); else operations.push(o);
    }
    const isHalf = (o) => dialect === 'csharp' && !!o.source && wordsOf(o.source).includes('partial') && !twins.has(o);
    const label = (member) => `${name}.${member.name}`;
    const names = createNames(run, parts);
    const withheld = run.withheld(model, parts);
    const spare = new Set();                                               // names (memberKey) of which nothing is deleted
    const isAbstract = parts.some((part) => part.isAbstract);
    const wantsAbstract = isAbstractType(model) && model.kind === 'class' && declares(lang, 'abstract') && readBack?.isAbstract !== false;
    // `const Tug = class { }`: the word would come to stand in front of `const`
    const abstractWords = !isAbstract && wantsAbstract ? (main.source.expression ? null : modifierEdits(main.source, { isAbstract: true }, lang, file.text)) : [];
    const canBeAbstract = isAbstract || (wantsAbstract && !!abstractWords) || !declares(lang, 'abstract') || model.kind !== 'class';
    const isStaticClass = dialect === 'csharp' && parts.some((part) => wordsOf(part.source).includes('static'));
    const superName = main.source.extends[0]?.raw;
    const isCsharpRecord = dialect === 'csharp' && main.source.kind === 'record';
    const shape = {
        ...model,
        supers: model.supers.length || !superName ? model.supers : [superName],                                 // a constructor calls super() when the class has one
        stereotypes: isCsharpRecord ? model.stereotypes.filter((s) => s.toLowerCase() !== 'record') : model.stereotypes,       // in its body a record has properties like a class
    };
    const { bodyOpen, bodyClose, end: typeEnd } = main.source.range;
    const hasBody = bodyOpen >= 0 && bodyClose >= 0;
    const canOpen = !hasBody && dialect === 'csharp' && file.text[typeEnd - 1] === ';';       // record Order(int Id);

    const fields = [];
    const others = [];
    const refsOfNew = [];
    let added = 0;
    /** Queue a new member for the main part, unless its name is in use or a name it needs is not to be had. */
    const add = (list, member) => {
        const refs = createRefs();
        const lines = memberLines(shape, member, lang, { refs });
        if (!lines.length) return;
        const shown = label(member);
        const refuse = (code, reason) => { if (code) file.note(code, shown, '', reason ? { reason } : {}); spare.add(memberKey(member)); };
        if (withheld) { withheld(); refuse(null); return; }
        if (!hasBody && !canOpen) { refuse('left', 'no-body'); return; }
        if (isStaticClass && !member.isStatic) { refuse('left', 'static-class'); return; }
        if (member.params && member.isAbstract && !canBeAbstract) { refuse('left', 'abstract'); return; }
        const { type } = asWritten(shape, member, lang);
        const declared = type ? declarationsOf(type, dialect) : [];
        if (names.clashes(declared)) { refuse('member-exists'); return; }
        if (!file.admit(refs, shown)) { refuse(null); return; }
        names.take(declared);
        list.push(lines);
        refsOfNew.push([refs, shown]);
        added += 1;
    };
    /** Take a member out, with both its halves when it has two. */
    const mirror = (code) => {
        const halves = [code, twins.get(code)].filter(Boolean);
        const stay = (reason) => { for (const half of halves) run.fileOf(home.get(half)).note('left', label(half), '', { reason }); return false; };
        if (isHalf(code)) return stay('partial');
        for (const half of halves) {
            const { range } = half.source;
            const from = run.fileOf(home.get(half));
            if (from.layout.comments(range.start, range.end).some((piece) => piece.k === 'directive')) return stay('directive');
            if (!isWhole(from, range)) return stay('swallowed');
        }
        halves.forEach((half, i) => {
            const from = run.fileOf(home.get(half));
            from.commit({ label: label(half), edits: [removalEdit(from.text, half.source.range)], refs: createRefs(), stat: 'removed', count: i === 0 ? 1 : 0, gone: half.source });
        });
        return true;
    };

    // attributes
    const java = dialect === 'java';
    const paired = pairMembers(model.attributes, attributes);
    for (const [m, c] of paired.pairs) attributeChange(run, m, model, c, run.fileOf(home.get(c)), label(m), parts);
    const satisfied = (a) => {
        // a derived attribute with an operation of the same name is that operation — whether the code has it already
        // or is about to get it from the model (emit.js writes one declaration for the two as well)
        const computes = (o) => !o.params.length && memberKey(o) === memberKey(a);
        if (a.isDerived && (operations.some(computes) || model.operations.some(computes))) return true;
        return java && (a.isDerived || model.kind === 'interface') && operations.some((o) => !o.params.length && accessorNames(a).includes(o.name));
    };
    const newOnes = [];
    for (const a of paired.onlyA) {
        if (satisfied(a)) { for (const one of [memberKey(a), ...accessorNames(a)]) spare.add(one); continue; }
        // the fields of a record are in its header; only in C# can its body hold more of them
        const inHeader = main.source.kind === 'record' && (!isCsharpRecord || (main.source.components.length > 0 && !hasBody));
        if (inHeader && !a.isStatic) { file.note('record-component', label(a)); continue; }
        newOnes.push([a.isDerived || (java && model.kind === 'interface' && a.default === undefined) ? others : fields, a]);
    }

    // operations
    const typed = declares(lang, 'types');
    const directed = declares(lang, 'directions');
    const spelled = (p) => unqualify(normalizeType(p.typeText || ''));
    const exact = (m, c) => m.params.every((p, i) => (typed
        ? unqualify(renderType(p.type, p.card, lang)) === spelled(c.source.params[i]) && (!directed || (p.direction || 'in') === c.params[i].direction)
        : p.name === c.params[i].name));
    /** Nothing the model says about the operation is said differently by this one. */
    const equal = (m, c) => m.isStatic === c.isStatic && exact(m, c) && (!typed || sameReturn(m.returnType, c.returnType, lang));
    /** Where the model names a type with its package it means that one: `java.sql.Date` and not just any Date. */
    const closest = (m, c) => equal(m, c) && m.params.every((p, i) => p.name === c.params[i].name && (!typed || !/\w\.\w/.test(p.type) || normalizeType(c.source.params[i].typeText || '').includes(normalizeType(p.type))));
    const types = (o) => { const { type } = asWritten(shape, o, lang); return type ? declarationsOf(type, dialect).find((d) => d.what !== 'field')?.signature : null; };
    const isTwice = (o, list) => list.some((x) => x !== o && x.name === o.name && x.isConstructor === o.isConstructor && types(x) === types(o));
    // an earlier import took the two halves of a partial method for two operations
    const halved = new Set([...twins.keys()].map(memberKey));
    const wantedOperations = model.operations.filter((o, i) => !halved.has(memberKey(o)) || !isTwice(o, model.operations.slice(0, i)));
    const result = pairOperations(wantedOperations, operations, {
        alike: [closest, equal, (m, c) => m.isStatic === c.isStatic && exact(m, c), exact],
        equal: (m, c) => !c.source?.explicit && equal(m, c),
        same: (m, c) => !typed || m.params.every((p, i) => sameType(p, c.params[i], lang)),
        preferred: (c) => !c.source?.explicit,
    });
    for (const one of result.unclear) { file.note('overload', `${name}.${one}`); spare.add(nameKey(one)); }
    /** The model has the operation twice, or has it with parameters that make the same signature: the code cannot. */
    const repeats = (m) => typed && isTwice(m, wantedOperations);
    /** Bring a declaration in line, both halves of a partial method as one. @returns {boolean} whether it says what the model says then */
    const change = (m, c) => {
        const halves = [c, twins.get(c)].filter(Boolean);
        // the halves may call a parameter by different names: right is what one of them says
        const keepParams = halves.length > 1 && halves.some((half) => !paramsDiffer(run, m, model, half));
        const make = (half, at, count) => operationChange(run, m, model, half, at, home.get(half).source, label(m), { canBeAbstract, repeats, keepParams, count });
        const unsure = result.doubtful.has(m);
        if (halves.length === 1 && !unsure && !isHalf(c)) return make(c, run.fileOf(home.get(c)), 1);
        const trials = halves.map((half) => { const at = rehearsalOf(run, run.fileOf(home.get(half))); return { at, done: make(half, at, 1) }; });
        if (trials.every(({ at }) => !at.writes && !at.said.length)) return true;
        if (unsure) { run.fileOf(home.get(c)).note('overload', label(m)); spare.add(memberKey(m)); return false; }
        if (isHalf(c)) { run.fileOf(home.get(c)).note('left', label(m), '', { reason: 'partial' }); return false; }
        if (!trials.every(({ done }) => done)) {
            trials.forEach(({ at }, i) => { for (const words of at.said) run.fileOf(home.get(halves[i])).note(...words); });
            return false;
        }
        return halves.map((half, i) => make(half, run.fileOf(home.get(half)), i === 0 ? 1 : 0)).every(Boolean);
    };
    const concrete = new Set();
    for (const [m, c] of result.pairs) if (change(m, c) && !m.isAbstract) concrete.add(c);
    for (const o of result.onlyModel) newOnes.push([others, o]);
    for (const [list, member] of newOnes.filter(([list]) => list === fields)) add(list, member);
    for (const [list, member] of newOnes.filter(([list]) => list !== fields)) add(list, member);

    // what the model does not have
    if (run.removeMissing) {
        const stays = (c, reason) => run.fileOf(home.get(c)).note('left', label(c), '', { reason });
        for (const c of paired.onlyB) {
            if (spare.has(memberKey(c))) continue;                         // something was said about it, or the model has it in another form
            const fixed = fixedField(c);
            if (fixed) stays(c, fixed); else mirror(c);
        }
        const told = new Set();
        for (const c of result.onlyCode) {
            const key = memberKey(c);
            if (c.isConstructor) {
                // one without parameters says no more than a class without a constructor does
                if (c.params.length && !c.params.some((p) => spare.has(nameKey(p.name)))) stays(c, 'constructor');
            } else if (spare.has(key)) continue;
            else if (c.source.explicit) stays(c, 'explicit');
            else if (isOverloadSignature(run, c.source, home.get(c).source)) stays(c, 'overloads');
            else if (result.guessed.has(key)) { if (!told.has(key)) run.fileOf(home.get(c)).note('overload', label(c)); told.add(key); }
            else if (mirror(c)) concrete.add(c);
        }
    }

    // nested types the code does not declare yet: inside the body, or after the type where the language wants that
    const following = [];
    for (const nested of run.nestedFor(model, main)) {
        if (withheld) { withheld(); continue; }
        if (!file.admit(nested.refs, localName(nested.spec))) continue;
        (nested.inside ? others : following).push(nested.lines);
        refsOfNew.push([nested.refs, localName(nested.spec)]);
        added += 1;
    }
    let placed = true;
    if (fields.length || others.length) {
        const edits = insertion(run, main, file, fields, others);
        if (edits) file.commit({ label: name, edits, refs: createRefs(), stat: 'added', count: 0 });
        else { file.note('left', name, '', { reason: 'no-place' }); placed = false; }
    }
    if (following.length && placed) {
        const { text, eol } = file;
        const indent = indentAt(text, main.source.range.start);
        const at = main.source.range.end;
        file.commit({ label: name, edits: [{ s: at, e: at, text: following.map((lines) => `${eol}${eol}${lines.map((line) => (line ? indent + line : line)).join(eol)}`).join('') }], refs: createRefs(), stat: 'added', count: 0 });
    }
    if (placed) {
        for (const [refs, shown] of refsOfNew) file.uses(refs, shown);
        file.stats.added += added;
    }

    // header
    const header = new Map();                                              // file → what changes in the headers it holds
    const into = (part, edits, refs = createRefs()) => { const at = run.fileOf(part); header.set(at, [...(header.get(at) || []), { edits, refs }]); };
    if (abstractWords === null) file.note('left', name, '', { reason: main.source.expression ? 'class-expression' : 'words' });
    else if (abstractWords.length) into(main, abstractWords);
    if (dialect === 'javascript' && model.kind === 'class' && isAbstractType(model) && !isAbstractType(main)) run.unsaid.add(name);
    if (model.templateParams.length && !parts.some((part) => sameTemplateParams(model.templateParams, part.templateParams, lang))) file.note('left', name, `<${model.templateParams.join(', ')}>`, { reason: 'template' });
    if (isAbstract && model.kind === 'class' && !isAbstractType(model) && declares(lang, 'abstract')) {
        if (operations.some((o) => o.isAbstract && !concrete.has(o))) file.note('left', name, '', { reason: 'has-abstract' });
        else for (const part of parts) if (part.isAbstract) into(part, modifierEdits(part.source, { isAbstract: false }, lang, run.fileOf(part).text) || []);
    }
    const basesOf = (part) => [...part.source.extends, ...part.source.implements, ...part.source.bases].map((b) => b.name);
    for (const part of parts) {
        const change = baseChange(run, model, part, run.fileOf(part), part === main, parts.filter((p) => p !== part).flatMap(basesOf));
        if (change?.refused === 'super') run.fileOf(part).note('super-call', name);
        else if (change?.refused) run.fileOf(part).note('left', name, '', { reason: change.reason });
        else if (change) into(part, change.edits, change.refs);
    }
    for (const [at, changes] of header) changes.forEach((change, i) => at.commit({ label: name, edits: change.edits, refs: change.refs, stat: 'updated', count: i === 0 ? 1 : 0 }));
    return true;
}
