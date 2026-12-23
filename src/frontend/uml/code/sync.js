/**
 * sync.js — bring existing source files in line with the model, changing as little text as possible.
 *
 *   planSync(doc, files, { lang, … }) → { files: [{ path, status: new | changed | same, before, after, bom }], notes, stats }
 *
 * Nothing is regenerated. Each declared type is compared with its classifier member by member and only the pieces
 * that say something different are replaced in the original text: a modifier, a type, a parameter, a base clause
 * (type-edit.js). Method bodies, initialisers, comments, annotations and formatting are never touched. What the model
 * has and the code lacks is inserted as a stub; a type the code does not declare becomes a new file.
 * What the code has and the model lacks is left alone unless `removeMissing` asks for a mirror — diagrams usually
 * show less than the code holds, so deleting is opt-in (constructors and accessors are never deleted).
 *
 * These are somebody's source files, so doubt decides against writing: where it is not certain that an edit is right
 * and loses nothing — namesakes, overloads, a file that could not be read, a name that is taken — there is no edit but
 * a note. A file whose text would no longer hold together after its edits is left alone altogether.
 *
 * The result is a plan: the caller shows it (diff.js) and writes the files (studio/code-io.js, which reads them again
 * and compares them with `before` first). New files may exist in folders nobody read: ask which of their paths do, and
 * plan again with those as `existing`.
 *
 * Notes: { code, name, detail?, file?, reason?, line? }. The codes are listed in NOTE_CODES; the interface has a text for
 * each (code.note.<code>) and one for each reason (code.why.<reason>), which says what stood in the way. `import` and
 * `param-used` are about a change that was made and needs a look; `parse` about a file; all others about something that
 * was left as it is.
 */
import { createLanguage } from './types.js';
import { specsFromModel, specsFromCode, resolveBases, localName } from './spec.js';
import { parseFiles, parseSource } from './parse.js';
import { emitFiles, emitNested, createRefs, moduleLiteral, importPath } from './emit.js';
import { matchTypes } from './match.js';
import { createLayout, scanImports, isBalanced, unbalancedAt } from './source-scan.js';
import { createPlacer, pathKey } from './placement.js';
import { updateType } from './type-edit.js';

export { createLanguage };

/** Notes about a change that is made all the same and needs a look afterwards. */
export const NOTES_TO_CHECK = ['import', 'param-used'];

/** Every code a note of planSync can have. */
export const NOTE_CODES = [
    'ambiguous', 'exists', 'has-body', 'hidden', 'import', 'import-value', 'kind', 'left', 'member-exists', 'nested', 'overlap', 'overload', 'param-used', 'params', 'parse',
    'record-component', 'super-call', 'truncated', 'unread-type', 'unsafe',
];

const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');
const dirOf = (path) => { const i = String(path).lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i); };
const baseOf = (path) => String(path).slice(String(path).lastIndexOf('/') + 1);
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const topOf = (spec) => (spec.outer ? spec.outer.split('.')[0] : spec.name);
const lineOf = (text, at) => text.slice(0, at).split('\n').length;
/** `scope` is the namespace block a C# `using` is good for; whether everything that is written for a type is inside it. */
const isWithin = (scope, file, from) => from.codes.filter((code) => code.file === file.path).every((code) => code.source.range.start >= scope.from && code.source.range.end <= scope.to);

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

/* ───────────────────────── one file ───────────────────────── */

/** A source file with the edits that have been decided on so far. */
function createFile(run, parsed, bom) {
    const { text, tokens, path, types } = parsed;
    const layout = createLayout(text, tokens, run.lang.dialect);
    const file = {
        path, text, tokens, types, bom, layout, package: parsed.package, eol: eolOf(text), scan: scanImports(text, tokens, run.lang.dialect, layout, path),
        edits: [], used: [], notes: [], gone: [], expected: [], stats: { added: 0, updated: 0, removed: 0 },
        note(code, name, detail = '', extra = {}) {
            if (file.notes.some((n) => n.code === code && n.name === name && (n.detail || '') === detail && n.reason === extra.reason)) return;
            file.notes.push(detail ? { code, name, detail, ...extra } : { code, name, ...extra });
        },
        /** Whether text that refers to these names would mean the right thing in this file; says why when it would not. */
        admit(refs, label) {
            const problem = run.imports.problem(file, refs, run.current);
            if (problem) file.note(problem.code, label, problem.name);
            return !problem;
        },
        uses(refs, label = '') { file.used.push({ refs, label, from: run.current }); },
        /**
         * One change, made as a whole or not at all. `gone`: the member it removes; `expected`: { type, member, params } —
         * a list of parameters that has to read like this afterwards.
         * @returns {boolean} whether the text says it when the plan is carried out
         */
        commit({ label, edits, refs, stat, count = 1, gone = null, expected = null }) {
            const real = edits.filter((edit) => text.slice(edit.s, edit.e) !== edit.text);
            if (!real.length) return true;
            if (!file.admit(refs, label)) return false;
            file.edits.push(...real);
            file.uses(refs, label);
            file.stats[stat] += count;
            if (gone) file.gone.push(gone);
            if (expected) file.expected.push(signatureLine(expected.type, expected.member, expected.params));
            return true;
        },
    };
    return file;
}

const placeOfType = (type) => [...(type.outer || []), type.name].join('.');
const signatureLine = (type, member, params) => `${placeOfType(type)} ${member.kind} ${member.name}(${params.map((p) => p.name).join()})`;

/** The parameter names of every operation a file declares. */
function signatures(types, out = new Set()) {
    for (const type of types) {
        for (const m of type.members) if (m.paramsRange) out.add(signatureLine(type, m, m.params));
        signatures(type.nested || [], out);
    }
    return out;
}

/** `Type name` lines of everything a file declares, for telling whether a member got lost. */
function inventory(types, out = []) {
    for (const type of types) {
        const at = placeOfType(type);
        out.push(at);
        for (const m of type.members) if (!m.implicit) out.push(`${at} ${m.kind} ${m.name}`);
        for (const l of type.literals) out.push(`${at} literal ${l.name}`);
        inventory(type.nested || [], out);
    }
    return out;
}

/** The text after the edits, or null when it does not hold together: a bracket or a declaration is missing, a list reads differently from what was meant. */
function finish(run, file) {
    const notes = [];
    const after = applyEdits(file.text, file.edits, notes);
    if (after === file.text) return after;
    if (notes.length) return null;
    const read = parseSource(after, { lang: run.lang, path: file.path });
    if (!isBalanced(read.tokens)) return null;
    const lists = signatures(read.types);
    if (!file.expected.every((line) => lists.has(line))) return null;
    const now = new Map();
    for (const line of inventory(read.types)) now.set(line, (now.get(line) || 0) + 1);
    const gone = new Map();
    for (const m of file.gone) gone.set(m.name, (gone.get(m.name) || 0) + 1);
    for (const line of inventory(file.types)) {
        if (now.get(line) > 0) { now.set(line, now.get(line) - 1); continue; }
        const member = / (?:field|property|method) (.+)$/.exec(line)?.[1];
        if (!member || !gone.get(member)) return null;
        gone.set(member, gone.get(member) - 1);
    }
    return after;
}

/* ───────────────────────── names and imports ───────────────────────── */

/**
 * Where every type is, and what a file has to import to use one.
 * `places`: [{ name, path, package, top, spec }] — `package` as the model sees it, `top` the outermost type.
 */
function createImports(run, places) {
    const { lang, scripted } = run;
    const { dialect } = lang;
    const byName = new Map();
    for (const place of places) { if (!byName.has(place.name)) byName.set(place.name, []); byName.get(place.name).push(place); }
    const modelNames = new Set(run.all.map((s) => s.name));
    const globals = new Set([...run.files.values()].flatMap((file) => [...file.scan.global]));

    /** @returns {{ place: object } | { why: 'unknown' | 'absent' | 'ambiguous' }} */
    const find = (name, file, from) => {
        const list = byName.get(name) || [];
        if (!list.length) return { why: modelNames.has(name) ? 'absent' : 'unknown' };
        const here = list.find((p) => p.path === file.path);
        if (here) return { place: here };
        for (const group of [list.filter((p) => p.package === from.package), list]) if (new Set(group.map((p) => p.path)).size === 1) return { place: group[0] };
        return { why: 'ambiguous' };
    };
    /** A type of the project is what the name of a library type means here. */
    const isHidden = (name, file, from) => {
        const target = lang.imports[name];
        const bound = file.scan.bound.get(name);
        if (bound && bound !== target) return true;
        return (byName.get(name) || []).some((p) => p.path === file.path || p.package === from.package
            || (dialect === 'csharp' && (from.package.startsWith(`${p.package}.`) || !p.package || isUsing(p.package, file, from))));
    };
    /** C#: a `using` for the namespace is in force where the type of `from` is. */
    const isUsing = (name, file, from) => file.scan.stars.has(name) || globals.has(name) || file.scan.scoped.some((s) => s.name === name && isWithin(s, file, from));
    const extensionOf = (path) => /\.[^./]+$/.exec(path)?.[0].toLowerCase() || '';
    /** The way relative imports of this file end: with the extension the module has when it runs, its own, or none. */
    const suffixFor = (file, target) => {
        const own = extensionOf(target);
        const compiled = own.replace(/^\.([mc]?)ts$/, '.$1js');
        const relative = file.scan.imports.map((i) => i.module || '').filter((m) => m.startsWith('.'));
        const endings = relative.map((m) => /\.([mc]?[jt]sx?)$/.exec(m)?.[0]).filter(Boolean);
        if (compiled !== '.js') return endings.some((e) => /ts$/.test(e)) ? own : compiled;              // .mjs, .cjs: never left out
        if (!relative.length) return lang.importSuffix ? compiled : '';
        return !endings.length ? '' : endings.some((e) => /tsx?$/.test(e)) ? own : compiled;
    };
    /** How a script gets at a type: { line } to add, {} when it has it, { why } when it cannot. */
    const access = (name, file, from, asValue) => {
        if (file.scan.bound.has(name)) return asValue && file.scan.typeOnly.has(name) ? { why: 'typeOnly' } : {};
        if (file.scan.declared.has(name)) return {};
        const { place, why } = find(name, file, from);
        if (!place) return why === 'unknown' ? {} : { why };
        if (place.path === file.path) return {};
        if (file.scan.bound.has(place.top)) return {};
        if (file.scan.module !== 'es') return { why: 'module' };
        const target = run.files.get(place.path);
        const as = target ? (target.scan.module === 'es' ? target.scan.exports.get(place.top) : null) : place.top;
        if (!as) return { why: 'export' };
        const names = as === 'default' ? place.top : `{ ${as === place.top ? as : `${as} as ${place.top}`} }`;
        return { line: `import ${names} from ${moduleLiteral(importPath(file.path, place.path, suffixFor(file, place.path)))};` };
    };

    return {
        find,
        problem(file, refs, from) {
            if (scripted) {
                for (const name of refs.values) if (access(name, file, from, true).why) return { code: 'import-value', name };
                return null;
            }
            for (const name of refs.library) if (isHidden(name, file, from)) return { code: 'hidden', name };
            if (dialect === 'java') {
                for (const name of refs.used) {
                    const { place } = find(name, file, from);
                    const bound = file.scan.bound.get(name);
                    if (place && bound && place.path !== file.path && bound !== `${place.package}.${place.top}` && !bound.endsWith(`.${place.top}.${name}`)) return { code: 'hidden', name };
                }
            }
            return null;
        },
        /** The lines a file needs for what its edits refer to. */
        lines(file) {
            const lines = new Set();
            for (const { refs, label, from } of file.used) {
                if (scripted) {
                    for (const name of dialect === 'typescript' ? new Set([...refs.used, ...refs.values]) : refs.values) {
                        const found = access(name, file, from, false);
                        if (found.line) lines.add(found.line);
                        else if (found.why && !file.notes.some((n) => n.code === 'import' && n.detail === name)) file.note('import', label || localName(from.model), name);
                    }
                    continue;
                }
                const java = dialect === 'java';
                const want = (target) => { if (target && (java || !isUsing(target, file, from))) lines.add(target); };
                for (const name of refs.library) want(lang.imports[name]);
                for (const name of refs.used) {
                    const { place, why } = find(name, file, from);
                    if (place) { if (place.package && place.package !== from.package && place.path !== file.path) want(java ? `${place.package}.${place.top}` : place.package); }
                    else if (why === 'unknown') { if (!file.scan.bound.has(name)) want(lang.imports[name]); }
                    else if (!file.notes.some((n) => n.code === 'import' && n.detail === name)) file.note('import', label || localName(from.model), name);
                }
            }
            if (scripted) return [...lines].sort((a, b) => (a.replace(/^import \{? ?/, '') < b.replace(/^import \{? ?/, '') ? -1 : 1));
            if (dialect === 'csharp') return [...lines].sort().map((target) => `using ${target};`);
            const has = (target) => [...file.scan.bound.values()].includes(target) || file.scan.stars.has(target.slice(0, target.lastIndexOf('.')));
            return [...lines].filter((target) => !has(target)).sort().map((target) => `import ${target};`);
        },
    };
}

/** Where import lines go: behind the last one there is, else at the head of the file. */
function importEdits(file, lines) {
    if (!lines.length) return [];
    const { text, eol, tokens, layout, scan } = file;
    // not into an #if branch, nor among the directives of another namespace block
    const usable = scan.imports.filter((i) => !i.condition && (!i.scope || file.used.every(({ from }) => isWithin(i.scope, file, from))));
    const behind = (at, spaced) => {
        const next = tokens[layout.tokenAt(at)];
        if (next && !next.nl) return { s: at, e: at, text: `${eol}${lines.join(eol)}${eol}` };          // more code on that line
        const line = layout.afterLine(at);
        return { s: line, e: line, text: `${line > 0 && text[line - 1] !== '\n' ? eol : ''}${spaced ? eol : ''}${lines.join(eol)}${eol}` };
    };
    if (usable.length) return [behind(usable[usable.length - 1].e, false)];
    if (!scan.insertAt.first) return [behind(scan.insertAt.at, true)];
    return [{ s: scan.insertAt.at, e: scan.insertAt.at, text: `${lines.join(eol)}${eol}${eol}` }];
}

/* ───────────────────────── types that seem to be somewhere unreadable ───────────────────────── */

const DECLARATION = { clike: 'class|interface|enum|record|struct', script: 'class|interface|enum|const|let|var|function|type|namespace' };

/**
 * Says for a name whether some file seems to declare it although no declaration of it was read: one that could not be
 * read or parsed (by its name, or by `class Name` in what text there is), or a read one that has it in a place the
 * parser does not look at (a class inside a function, `exports.Name = class`, `{ Name: class { } }`).
 * @returns {(name: string) => { path: string, reason: string, line?: number } | null}
 */
function createSuspicion(run, unread) {
    const { scripted } = run;
    const words = scripted ? DECLARATION.script : DECLARATION.clike;
    const stems = new Map();
    const why = (file) => (file.line ? { path: file.path, reason: 'brackets', line: file.line } : { path: file.path, reason: 'unread' });
    for (const file of unread) {
        const base = baseOf(file.path).toLowerCase();
        for (const stem of [base.replace(/\.[^.]*$/, ''), base.split('.')[0]]) if (stem && !stems.has(stem)) stems.set(stem, file);
    }
    const declared = new Map();
    for (const file of run.files.values()) {
        const known = new Set();
        const collect = (type) => { known.add(type.name); (type.nested || []).forEach(collect); };
        file.types.forEach(collect);
        const { tokens } = file;
        const found = (name) => { const plain = name.v.replace(/^@/, ''); if (!known.has(plain) && !declared.has(plain)) declared.set(plain, { path: file.path, reason: 'place' }); };
        for (let i = 0; i + 1 < tokens.length; i += 1) {
            const name = tokens[i + 1];
            if (tokens[i].k === 'id' && name.k === 'id' && tokens[i - 1]?.v !== '.' && words.split('|').includes(tokens[i].v)) found(name);
            // Name = class …, exports.Name = function …, { Name: class … }
            if (!scripted || tokens[i].k !== 'id' || name.k !== 'op' || (name.v !== '=' && name.v !== ':')) continue;
            const value = tokens[i + 2]?.v === 'async' ? tokens[i + 3] : tokens[i + 2];
            if (value?.k === 'id' && ['class', 'function'].includes(value.v)) found(tokens[i]);
        }
    }
    const texts = unread.filter((file) => file.text);
    return (name) => {
        const byName = stems.get(name.toLowerCase());
        if (byName) return why(byName);
        if (texts.length) {
            const assigned = scripted ? `|(?<![\\p{L}\\p{Nd}_$])${escapeRegExp(name)}\\s*[=:]\\s*(?:async\\s+)?(?:class|function)(?![\\p{L}\\p{Nd}_$])` : '';
            const pattern = new RegExp(`(?<![\\p{L}\\p{Nd}_$])(?:${words})\\s+(?:(?:class|struct|enum)\\s+)?@?${escapeRegExp(name)}(?![\\p{L}\\p{Nd}_$])${assigned}`, 'u');
            // `class ???`: a name in an encoding that was not understood may be any name that needs one
            const garbled = /[^\u0000-\u007f]/.test(name) ? new RegExp(`(?<![\\p{L}\\p{Nd}_$])(?:${words})\\s+[^\\s{(<:;]*\\ufffd`, 'u') : null;
            const file = texts.find((one) => pattern.test(one.text) || garbled?.test(one.text));
            if (file) return why(file);
        }
        return declared.get(name) || null;
    };
}

/* ───────────────────────── the plan ───────────────────────── */

/**
 * @param {object} doc
 * @param {{ path: string, text: string, bom?: boolean }[]} files  the existing sources (paths relative to the chosen folder, `/` separated)
 * @param {{ lang: object, scope?: string, diagramId?: string, removeMissing?: boolean, unread?: { path, reason?, text? }[],
 *           existing?: string[], truncated?: boolean, folder?: string }} options
 *        unread     files that are there but were not read, of any language (`text`: what could be made of them)
 *        existing   further paths known to exist
 *        truncated  the folder holds more files than were read (so does an unread path that ends in `/`: a whole folder)
 *        folder     what the chosen folder itself is called: in TypeScript and JavaScript it may be the package
 * @returns {{ files: { path, status, before, after, bom }[], notes: object[], stats: { added, updated, removed, created } }}
 */
export function planSync(doc, files, { lang, scope = 'document', diagramId = null, removeMissing = false, unread = [], existing = [], truncated = false, folder = '' } = {}) {
    const notes = [];
    const stats = { added: 0, updated: 0, removed: 0, created: 0 };
    const partial = truncated || unread.some((file) => file.path.endsWith('/'));
    const scripted = lang.dialect === 'typescript' || lang.dialect === 'javascript';
    const all = specsFromModel(doc);
    const chosen = new Set(specsFromModel(doc, { scope, diagramId }).map((spec) => spec.key));
    const parsed = parseFiles(files, lang);
    for (const failure of parsed.failed) notes.push({ code: 'parse', name: failure.path, detail: failure.message });

    // a file whose brackets do not match was not understood: it is treated like one that could not be read
    const readable = parsed.files.filter((file) => isBalanced(file.tokens));
    const textOf = new Map(files.map((file) => [file.path, file]));
    const own = unread.filter((file) => !/\.[^./]+$/.test(file.path) || lang.extensions.some((ext) => file.path.toLowerCase().endsWith(ext)));
    const closed = [
        ...own,
        ...parsed.failed.map((failure) => ({ path: failure.path, text: String(textOf.get(failure.path)?.text ?? '') })),
        ...parsed.files.filter((file) => !readable.includes(file)).map((file) => ({ path: file.path, text: file.text, line: lineOf(file.text, unbalancedAt(file.tokens, file.text)) })),
    ];
    const run = { lang, scripted, removeMissing, all, files: new Map(), current: null, imports: null, unsaid: new Set() };
    for (const file of readable) run.files.set(file.path, createFile(run, file, textOf.get(file.path)?.bom === true));

    const codeSpecs = specsFromCode(readable, lang);
    const kinds = new Map([...all, ...codeSpecs].map((s) => [s.name, s.kind]));
    resolveBases(codeSpecs, (name) => kinds.get(name) || null);
    const modelNames = new Set(all.map((s) => s.name));
    run.known = (name) => modelNames.has(name);
    run.fileOf = (code) => run.files.get(code.file);

    // model type → its declarations in the code
    const { claims, unclear } = matchTypes(all, codeSpecs, { dialect: lang.dialect, root: folder });
    const doubtful = new Set(unclear.flatMap((group) => group.models));
    const lockedCode = new Set(unclear.flatMap((group) => group.codes));
    for (const group of unclear) {
        const asked = group.models.filter((spec) => chosen.has(spec.key));
        if (asked.length) notes.push({ code: 'ambiguous', name: localName(asked[0]), detail: [...new Set(group.codes.map((code) => code.file))].join(', ') });
    }

    // types the code does not declare: each gets a file of its own, or a note that says why not
    const outerOf = (spec, list) => (spec.outer ? list.find((s) => s.package === spec.package && localName(s) === spec.outer) || null : null);
    const suspicion = createSuspicion(run, closed);
    const missing = all.filter((spec) => !claims.has(spec) && !doubtful.has(spec));
    const withoutFile = new Set(doubtful);                                 // types of the model that are in no file we know
    const newTops = [];
    const taken = new Set([...files, ...unread].map((file) => pathKey(file.path)).concat(existing.map(pathKey)));
    const ownerOf = new Map();
    for (const [model, codes] of claims) for (const code of codes) ownerOf.set(code, model);
    const packageIn = (code) => (scripted ? ownerOf.get(code)?.package ?? code.package : code.package);
    const place = createPlacer(codeSpecs.filter((code) => !code.outer).map((code) => ({ package: packageIn(code), dir: dirOf(code.file) })), lang,
        scripted ? { dirs: [...new Set(readable.map((file) => dirOf(file.path)))], root: folder } : {});
    const placed = new Map();
    const planned = new Set();
    let withheld = false;
    for (const spec of missing) {
        const asked = chosen.has(spec.key);
        const refuse = (code, detail, extra = {}) => { withoutFile.add(spec); if (code && asked) notes.push({ code, name: localName(spec), detail, ...extra }); };
        const suspect = suspicion(spec.name);
        if (suspect) { const { path, ...extra } = suspect; refuse('unread-type', path, extra); continue; }
        if (spec.outer) continue;                                          // nested types: below, once it is known what became of the outer one
        if (partial) { if (asked) withheld = true; refuse(null); continue; }
        if (!asked) { withoutFile.add(spec); continue; }                   // not written this time, so there is nothing to import from
        const natural = place(spec);
        let path = natural;
        for (let n = 2; planned.has(pathKey(path)); n += 1) path = natural.replace(/(\.[^./]*)?$/, (ext) => `_${n}${ext}`);
        if (taken.has(pathKey(path))) { refuse('exists', path); continue; }
        planned.add(pathKey(path));
        placed.set(spec, path);
        newTops.push(spec);
    }
    const nestedNew = [];                                                  // nested types that come with a new file
    const nestedInto = new Map();                                          // claimed outer type → nested types to put into it
    for (const spec of missing) {
        if (!spec.outer || withoutFile.has(spec)) continue;
        // the closest outer type that exists; those in between are missing as well and are written along with it
        let outer = outerOf(spec, all);
        while (outer && missing.includes(outer) && outer.outer) outer = outerOf(outer, all);
        const chain = [];
        for (let s = spec; s && s !== outer; s = outerOf(s, all)) chain.push(s);
        const lost = !outer || withoutFile.has(outer) || chain.some((s) => withoutFile.has(s));
        const asked = chosen.has(spec.key);
        if (lost || !asked) {
            withoutFile.add(spec);
            if (asked && outer && !doubtful.has(outer)) { if (partial && !claims.has(outer)) withheld = true; else notes.push({ code: 'nested', name: localName(spec), detail: localName(outer) }); }
        } else if (placed.has(outer)) nestedNew.push(spec);
        else { if (!nestedInto.has(outer)) nestedInto.set(outer, []); nestedInto.get(outer).push(spec); }
    }

    // where every type is, for the import lines
    const places = codeSpecs.map((code) => ({ name: code.name, path: code.file, package: packageIn(code), top: topOf(code) }));
    for (const spec of [...newTops, ...nestedNew]) places.push({ name: spec.name, path: placed.get(spec) || placed.get(outerOfAll(spec, all)), package: spec.package, top: topOf(spec) });
    for (const [outer, list] of nestedInto) for (const spec of list) { const code = claims.get(outer)[0]; places.push({ name: spec.name, path: code.file, package: packageIn(code), top: topOf(code) }); }
    run.imports = createImports(run, places);

    // existing files
    const stopped = new Set();                                             // code types nothing may be changed in, with all they hold
    const isLocked = (code) => {
        for (const other of codeSpecs) {
            if ((stopped.has(other) || lockedCode.has(other)) && other.file === code.file && other.package === code.package
                && (other === code || code.outer === localName(other) || code.outer.startsWith(`${localName(other)}.`))) return true;
        }
        return false;
    };
    run.withheld = (model, parts) => {
        // a part of a partial class may be in a file nobody has read: what looks missing could be there
        if (lang.dialect !== 'csharp' || !parts.some((part) => part.source.mods.some((m) => m.v === 'partial'))) return null;
        const suspect = suspicion(model.name);
        if (suspect && !parts.some((part) => part.file === suspect.path)) { const { path, ...extra } = suspect; return () => run.fileOf(parts[0]).note('unread-type', localName(model), path, extra); }
        return partial ? () => { withheld = true; } : null;
    };
    run.nestedFor = (model, code) => {
        const group = nestedInto.get(model) || [];
        if (!group.length) return [];
        const file = run.fileOf(code);
        if (!canHold(file, code, scripted)) {
            for (const spec of group) file.note('nested', localName(spec), localName(model));
            return [];
        }
        const { bodyOpen, bodyClose } = code.source.range;
        if (!scripted && (bodyOpen < 0 || bodyClose < 0)) { for (const spec of group) file.note('nested', localName(spec), localName(model)); return []; }
        const isExported = code.source.mods.some((m) => m.v === 'export');
        const refs = createRefs();
        return emitNested(group, lang, { all, refs }).map((one) => {
            // the parts of a merged TypeScript declaration are all exported or none of them is
            const lines = lang.dialect === 'typescript' && !isExported ? one.lines.map((line) => line.replace(/^export (?=namespace )/, '')) : one.lines;
            return { ...one, lines, refs };
        });
    };
    const ordered = [...claims].filter(([model]) => chosen.has(model.key)).sort(([a], [b]) => a.outer.split('.').length * (a.outer ? 1 : 0) - b.outer.split('.').length * (b.outer ? 1 : 0));
    for (const [model, codes] of ordered) {
        if (codes.some(isLocked)) continue;
        run.current = { model, package: codes[0].package || (scripted ? model.package : ''), path: codes[0].file, codes };
        if (updateType(run, model, codes)) continue;
        codes.forEach((code) => stopped.add(code));
        for (const spec of nestedInto.get(model) || []) run.fileOf(codes[0]).note('nested', localName(spec), localName(model));
    }

    const out = [];
    for (const { path, text } of parsed.files) {
        const file = run.files.get(path);
        const bom = textOf.get(path)?.bom === true;
        let after = text;
        if (file) {
            file.edits.push(...importEdits(file, run.imports.lines(file)));
            after = finish(run, file);
            if (after === null) {
                // the edits do not fit together: better none than a file that no longer reads
                notes.push({ code: 'unsafe', name: path, file: path });
                after = text;
            } else {
                for (const note of file.notes) notes.push({ ...note, file: path });
                for (const key of Object.keys(file.stats)) stats[key] += file.stats[key];
            }
        }
        out.push({ path, status: after === text ? 'same' : 'changed', before: text, after, bom });
    }

    // new files
    if (newTops.length) {
        // references between files follow where the types really are, not where a fresh project would put them
        const where = (spec) => {
            if (placed.has(spec)) return { path: placed.get(spec), package: spec.package };
            const code = claims.get(spec)?.[0];
            if (!code) return null;
            const scan = run.files.get(code.file)?.scan;
            if (scripted && !(scan?.module === 'es' && scan.exports.get(code.name) === code.name)) return null;
            return { path: code.file, package: scripted ? spec.package : code.package };
        };
        // whatever the reason: the new file uses a name it has no import line for
        const report = (_reason, name, spec) => {
            const file = placed.get(spec);
            if (!notes.some((n) => n.code === 'import' && n.file === file && n.detail === name)) notes.push({ code: 'import', name: localName(spec), detail: name, file });
        };
        for (const generated of emitFiles([...newTops, ...nestedNew], lang, { all, where, report })) {
            out.push({ path: generated.path, status: 'new', before: '', after: generated.text, bom: false });
            stats.created += 1;
        }
    }
    if (withheld) notes.push({ code: 'truncated', name: String(files.length) });
    if (run.unsaid.size) notes.push({ code: 'left', name: `${[...run.unsaid].slice(0, 3).join(', ')}${run.unsaid.size > 3 ? ' …' : ''}`, reason: 'comment-only' });
    return { files: out, notes, stats };
}

/** The outermost type a nested one is in. */
function outerOfAll(spec, all) {
    return all.find((s) => !s.outer && s.package === spec.package && s.name === topOf(spec)) || spec;
}

/**
 * Whether nested types can be written for this declaration. In TypeScript and JavaScript they follow it as statements
 * that use its name, so it has to be a statement with a name of its own itself.
 */
function canHold(file, code, scripted) {
    if (!scripted) return true;
    if (code.source.anonymous) return false;
    const { declStart, keywordStart } = code.source.range;
    if (file.scan.exports.get(topOf(code)) === 'default' && file.path.toLowerCase().endsWith('ts')) return false;       // a default export merges with nothing
    if (code.outer) return true;
    const before = file.tokens[file.layout.tokenAt(Math.min(declStart, keywordStart)) - 1];
    return !before || before.v === ';' || before.v === '}' || before.k === 'str' || file.tokens[file.layout.tokenAt(Math.min(declStart, keywordStart))].nl;
}
