// Writing back into a folder of source code must not lose anything: new files, folders, overloads, parameter lists,
// modifiers, names in use, kinds, folders as packages, imports. Where it is not certain that an edit is right there is
// a note and no edit. All sources are made up for these tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { planSync, NOTE_CODES } from '../../src/frontend/uml/code/sync.js';
import { parseSource } from '../../src/frontend/uml/code/parse.js';
import { specsFromModel, pairMembers } from '../../src/frontend/uml/code/spec.js';
import { emitFiles, moduleLiteral } from '../../src/frontend/uml/code/emit.js';
import { mapTypeText, renderType } from '../../src/frontend/uml/code/types.js';
import { importCode } from '../../src/frontend/uml/code/to-uml.js';
import { unifiedDiff } from '../../src/frontend/uml/code/diff.js';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { root, sample, SAMPLE_NAMES, rules, defaults, notation } from './helpers.mjs';
import { LANGUAGES, language, codeModel, readSpecs } from './code-helpers.mjs';
import { tokenize } from '../../src/frontend/uml/code/tokenizer.js';

/* ───────────────────────── helpers ───────────────────────── */

function model(elements, relations = []) {
    const doc = createEmptyDocument({});
    doc.model.elements = elements;
    doc.model.relations = relations;
    return doc;
}
const cls = (id, name, extra = {}) => ({ id, kind: 'class', name, ...extra });
const pkg = (id, name, members) => ({ id, kind: 'package', name, members });
const extend = (source, target) => ({ id: `${source}_${target}`, kind: 'generalization', source, target });
const realize = (source, target) => ({ id: `${source}_${target}`, kind: 'realization', source, target });
/** `name`, `name:Type` or `name?:Type` for an optional one. */
const param = (text) => { const [name, type] = text.split(':'); return { name: name.replace('?', ''), ...(type ? { type } : {}), ...(name.endsWith('?') ? { multiplicity: '0..1' } : {}) }; };
const op = (name, params = [], extra = {}) => ({ name, params: params.map(param), ...extra });
const sync = (doc, files, id, extra = {}) => planSync(doc, files, { lang: language(id), ...extra });
const one = (doc, file, text, id, extra = {}) => {
    const plan = sync(doc, [{ path: file, text }], id, extra);
    const found = plan.files.find((f) => f.path === file);
    return { plan, after: found.after, status: found.status, codes: plan.notes.map((n) => n.code), notes: plan.notes };
};
const created = (plan) => plan.files.filter((f) => f.status === 'new').map((f) => f.path);
const codes = (plan) => plan.notes.map((n) => n.code);
/** Plan, take the result as the new files, plan again: there must be nothing left to do. */
const settled = (doc, plan, id, extra = {}) => sync(doc, plan.files.map((f) => ({ path: f.path, text: f.after })), id, extra).files.every((f) => f.status === 'same');
const diff = (before, after) => unifiedDiff(before, after, 0).split('\n').filter((line) => /^[-+] /.test(line));

/* ───────────────────────── models made up by a generator ───────────────────────── */

/** A small deterministic random source: the same seed gives the same model on every machine. */
function random(seed) {
    let a = (seed * 2654435761) >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const TYPES = ['Harbour', 'Vessel', 'Berth', 'Cargo', 'Pilot', 'Tide', 'Buoy', 'Quay', 'Signal', 'Voyage'];
const PACKAGES = ['port', 'port.traffic', 'weather', 'registry.archive'];
const FIELDS = ['draught', 'name', 'length', 'flag', 'entries', 'since', 'ready', 'limit', 'owner', 'codes'];
const ACTIONS = ['moor', 'depart', 'assign', 'measure', 'report', 'cancel', 'reserve'];
const PLAIN = ['String', 'Integer', 'Boolean', 'Real', 'Date', 'long', 'double', 'Map<String, Integer>'];
const MULTIPLICITIES = [undefined, undefined, undefined, '*', '0..1', '1..*'];

/** @returns {object} a document whose model has a few packages with classifiers and relations between them */
function generatedModel(seed) {
    const next = random(seed + 1);
    const pick = (list) => list[Math.floor(next() * list.length)];
    const chance = (p) => next() < p;
    const doc = createEmptyDocument({});
    const elements = [];
    const relations = [];
    const packages = new Map();
    const names = new Set();
    let id = 0;
    const count = 2 + Math.floor(next() * 5);

    for (let i = 0; i < count; i += 1) {
        const pkg = chance(0.6) ? pick(PACKAGES) : '';
        let name = pick(TYPES);
        const outer = chance(0.2) ? elements.find((e) => e.pkg === pkg && e.kind !== 'enumeration' && !e.name.includes('.')) : null;
        if (outer) name = `${outer.name}.${name}`;
        if (names.has(`${pkg}|${name}`) || (outer && outer.name === name.split('.')[1])) continue;
        names.add(`${pkg}|${name}`);
        id += 1;
        const kind = pick(['class', 'class', 'class', 'class', 'interface', 'enumeration', 'datatype']);
        const element = { id: `e_${id}`, kind, name, pkg };
        elements.push(element);
        if (pkg) packages.set(pkg, [...(packages.get(pkg) || []), element.id]);
        if (kind === 'enumeration') { element.literals = ['LOW', 'HIGH', 'NONE'].slice(0, Math.floor(next() * 4)); continue; }
        if (kind === 'class' && chance(0.2)) element.isAbstract = true;
        if (kind === 'class' && chance(0.1)) element.stereotypes = [pick(['record', 'utility'])];
        if (chance(0.1)) element.templateParams = ['T'];
    }
    const typeText = () => (chance(0.3) && elements.length ? pick(elements).name : pick(PLAIN));
    for (const element of elements) {
        if (element.kind === 'enumeration') continue;
        const taken = new Set();
        element.attributes = [];
        for (let n = Math.floor(next() * 4); n > 0; n -= 1) {
            const name = pick(FIELDS);
            if (taken.has(name)) continue;
            taken.add(name);
            const attribute = { name, type: typeText() };
            const visibility = pick(['+', '-', '#', '~', null]);
            if (visibility) attribute.visibility = visibility;
            const multiplicity = pick(MULTIPLICITIES);
            if (multiplicity) attribute.multiplicity = multiplicity;
            if (chance(0.15)) attribute.isStatic = true;
            if (chance(0.15)) attribute.isReadOnly = true;
            if (chance(0.1)) attribute.isDerived = true;
            if (attribute.type === 'Integer' && !multiplicity && chance(0.5)) attribute.default = '7';
            element.attributes.push(attribute);
        }
        element.operations = [];
        const signatures = new Set();
        for (let n = Math.floor(next() * 5); n > 0; n -= 1) {
            const name = chance(0.1) ? element.name.split('.').pop() : pick(ACTIONS);
            const params = [];
            for (let k = Math.floor(next() * 3); k > 0; k -= 1) {
                const param = { name: `arg${params.length + 1}`, type: typeText() };
                const multiplicity = pick(MULTIPLICITIES);
                if (multiplicity) param.multiplicity = multiplicity;
                if (chance(0.1)) param.direction = pick(['out', 'inout']);
                params.push(param);
            }
            const signature = `${name}/${params.map((p) => `${p.type}${p.multiplicity || ''}`).join()}`;
            if (signatures.has(signature)) continue;
            signatures.add(signature);
            const operation = { name, params };
            const visibility = pick(['+', '-', '#', '~', null]);
            if (visibility) operation.visibility = visibility;
            if (name !== element.name.split('.').pop()) {
                if (chance(0.5)) operation.returnType = typeText();
                if (chance(0.15)) operation.isStatic = true;
                else if (chance(0.15)) operation.isAbstract = true;
            }
            element.operations.push(operation);
        }
    }
    const linked = new Set();
    for (let n = Math.floor(next() * elements.length); n > 0; n -= 1) {
        const source = pick(elements);
        const target = pick(elements);
        if (source === target || source.kind === 'enumeration' || target.kind === 'enumeration' || linked.has(`${source.id} ${target.id}`) || linked.has(`${target.id} ${source.id}`)) continue;
        linked.add(`${source.id} ${target.id}`);
        const kind = target.kind === 'interface' && source.kind !== 'interface' ? 'realization' : source.kind === target.kind ? 'generalization' : 'association';
        relations.push({ id: `r_${relations.length}`, kind, source: source.id, target: target.id, ...(kind === 'association' ? { targetEnd: { role: `to${target.name.replace('.', '')}`, navigable: true, multiplicity: pick(['1', '*', '0..1']) } } : {}) });
    }
    for (const element of elements) delete element.pkg;
    doc.model.elements = [...elements, ...[...packages].map(([name, members], i) => ({ id: `p_${i}`, kind: 'package', name, members }))];
    doc.model.relations = relations;
    return doc;
}

/** Change something about a type of the model, the way somebody editing it would. */
function changeSomething(doc, next) {
    const pick = (list) => list[Math.floor(next() * list.length)];
    const element = pick(doc.model.elements.filter((e) => e.operations));
    if (!element) return;
    const operation = pick(element.operations);
    const attribute = pick(element.attributes);
    const params = operation?.params;
    const change = pick([
        operation && (() => { operation.visibility = pick(['+', '-', '#', '~']); }), operation && (() => { operation.isStatic = !operation.isStatic; }),
        operation && (() => { operation.returnType = pick(['String', 'Integer', 'Vessel']); }), operation && (() => { params.push({ name: 'added', type: 'String' }); }),
        operation && (() => { element.operations = element.operations.filter((o) => o !== operation); }), params?.length && (() => { params.splice(Math.floor(next() * params.length), 1); }),
        params?.length && (() => { pick(params).type = 'Berth'; }), params?.length && (() => { pick(params).name = 'renamed'; }), params?.length && (() => { params.reverse(); }),
        attribute && (() => { attribute.type = 'Berth'; }), attribute && (() => { attribute.visibility = pick(['+', '-', '#', '~']); }), attribute && (() => { attribute.isStatic = !attribute.isStatic; }),
        () => { element.operations.push({ name: pick(['inspect', 'moor', 'report']), params: next() < 0.5 ? [] : [{ name: 'q', type: 'Berth' }] }); },
    ].filter(Boolean));
    change();
}

/** The same source as somebody leaves it: comments in odd places, annotations, other line ends. */
function writtenOver(text, id, next) {
    const pick = (list) => list[Math.floor(next() * list.length)];
    let count = 0;
    const spots = tokenize(text, language(id).dialect).map((t) => t.s).filter(() => next() < 0.1).sort((a, b) => b - a);
    for (const at of spots) if (!/[/*]$/.test(text.slice(0, at))) { count += 1; text = `${text.slice(0, at)}/* c${count}${next() < 0.2 ? '\n' : ' '}*/${text.slice(at)}`; }
    const marks = { java: ['@Valid ', '@Size(min = 1, max = 2) final ', '@Path("x,)") '], csharp: ['[FromBody] ', '[Range(1, 2)] '], typescript: ['@Body() ', "@Param('a,)') "] }[id];
    const parameter = id === 'typescript' ? /(?<=\(|, )(?=arg\d:)/g : /(?<=\(|, )(?=(?:out |ref )?[A-Za-z][\w.]*(?:<[^()]*?>)?(?:\[\]|\?)? arg\d\b)/g;
    if (marks) text = text.replace(parameter, () => (next() < 0.3 ? pick(marks) : ''));
    const above = { java: '@Get(value = "/a{b}", x = {1, 2})', csharp: '[Route("/a{b}")]' }[id];
    if (above) text = text.replace(/^( +)(?=(?:public|private|protected) )/gm, (indent) => (next() < 0.3 ? `${indent}${above}\n${indent}` : indent));
    return next() < 0.3 ? text.replace(/\n/g, '\r\n') : text;
}

/* ───────────────────────── the properties ───────────────────────── */

test('property: code generated from a model has nothing to write back, with and without removing', () => {
    const models = [['fixture', codeModel()], ...SAMPLE_NAMES.map((name) => [name, sample(name)])];
    for (let seed = 0; seed < 400; seed += 1) models.push([`generated ${seed}`, generatedModel(seed)]);
    let files = 0;
    for (const [name, doc] of models) {
        for (const id of LANGUAGES) {
            const lang = language(id);
            for (const written of [emitFiles(specsFromModel(doc), lang), sync(doc, [], id).files.map((f) => ({ path: f.path, text: f.after }))]) {
                files += written.length;
                for (const removeMissing of [false, true]) {
                    const plan = sync(doc, written, id, { removeMissing });
                    assert.deepEqual(plan.files.filter((f) => f.status !== 'same').map((f) => `${f.path}\n${unifiedDiff(f.before, f.after, 0)}`), [], `${name}, ${id}, removeMissing ${removeMissing}`);
                    assert.deepEqual(plan.notes, [], `${name}, ${id}, removeMissing ${removeMissing}`);
                    assert.deepEqual(plan.stats, { added: 0, updated: 0, removed: 0, created: 0 });
                }
            }
        }
    }
    assert.ok(files > 5000, `${files} files written and compared`);
});

/** Files somebody wrote by hand, with everything a reader has to step around. */
const HAND_WRITTEN = {
    java: [{ path: 'src/harbour/Berth.java', text: `// Copyright of nobody
package harbour;

import java.util.*;
import   java.util.function.Supplier ;

/**
 * A place to moor at.
 */
@Entity(name = "berth", tags = { "a", "b" })
@SuppressWarnings("unused") public   class Berth<@NonNull T extends Comparable<T>>
        extends /* the root */ Place
        implements Bookable, java.io.Serializable
{
    // ---- state ----
    @Column(length = 40) private /* never null */ final @NonNull String code = "x;{";
    protected static volatile int count, spare = 3; // two at once
    private Map<String, List<@Valid Vessel>> index = new HashMap<>() {{ put("a", null); }};
    int depths[] = { 1, 2 };

    static { count = 1; }

    public Berth(@NotNull final String code, int... depths) { this.code = code; }

    public @Nullable String find(@PathVariable("id") final long id,   // the number
                                 String hint /* may be empty */) { return hint; }
    @Override
    public synchronized <R> R moor ( Vessel vessel , Supplier < R > then ) throws IllegalStateException { return then.get(); }

    void depart(Vessel vessel) {}
    void depart(Vessel vessel, int tide) {}
    void depart(int tide, Vessel vessel) {}

    enum State { FREE, TAKEN { @Override boolean open() { return false; } }; boolean open() { return true; } }
}
` }],
    csharp: [{ path: 'Berth.cs', text: `#nullable enable
using System;
using System.Collections.Generic;

namespace Harbour
{
    /// <summary>A place to moor at.</summary>
    [Serializable, Obsolete("soon")]
    public   sealed partial class Berth<T> : Place, IBookable where T : class
    {
        #region state
        [Column(40)] private /* never null */ readonly string code = @"x;{""";
        [field: NonSerialized] public string? Hint { get; private set; } = $"a {1 + 1} b";
        internal int Depth => depth * 2;
        private int depth, spare = 3; // two at once
#if TRACE
        private int traced;
#endif
        #endregion

        public event EventHandler? Moored;
        public Berth([NotNull] string code, params int[] depths) : base(code) { this.code = code; }

        [return: MaybeNull] public virtual string? Find([FromRoute] long id,   // the number
                                    string hint = "none" /* may be empty */) => hint;
        public static bool TryMoor(this Berth<T> berth, in Vessel vessel, out int @where, ref int hits) { @where = 0; return true; }

        protected internal void Depart(Vessel vessel) { }
        protected internal void Depart(Vessel vessel, int tide) { }
        void IBookable.Book() { }
    }
}
` }],
    typescript: [{ path: 'src/berth.ts', text: `#!/usr/bin/env node
// @ts-check
import { Place, type Bookable } from "./place";
import type {
    Vessel, // floats
} from './vessel';

/** A place to moor at. */
@Entity({ name: 'berth' })
export   abstract class Berth<T extends object = {}>
    extends /* the root */ Place
    implements Bookable
{
    @Input() public   readonly code: string = 'x;{'
    private #secret = 1
    static count?: number // so far
    index = new Map<string, Vessel[]>()
    handler = (vessel: Vessel): void => { this.moor(vessel) }

    constructor(@Inject(TOKEN) private readonly service: Service, public hint?: string, ...depths: number[]) { super() }

    @HostListener('moor', ['$event']) public async find(@Param('id') id: number,   // the number
        { deep, wide = 2 }: Options = {}, hint: string = 'none' /* may be empty */): Promise<string | null> { return hint }

    moor(vessel: Vessel): void
    moor(vessel: Vessel, tide: number): void
    moor(vessel: Vessel, tide?: number): void { }

    get depth(): number { return 1 }
    set depth(value: number) { }
    protected abstract depart(this: Berth<T>, vessel?: Vessel): void
}
` }],
    javascript: [{ path: 'src/berth.js', text: `'use strict'
import { Place } from './place.js'

/**
 * A place to moor at.
 * @template T
 */
export default   class Berth extends /* the root */ Place {
    /** @type {string} */
    code = 'x;{'
    #secret = /[;}]/
    static count = 0 // so far

    /** @param {string} code */
    constructor(code, ...depths) { super(); this.code = code; this.hint = \`a \${code} }\` }

    /** @param {number} id  @returns {string} */
    async find(id,   // the number
        { deep, wide = 2 } = {}, hint = 'none' /* may be empty */) { return hint }

    *walk() { yield 1 }
    get depth() { return 1 }
    ['comp' + 'uted']() { }
}
` }],
};

function importedModel(files, id) {
    const doc = createEmptyDocument({});
    importCode(doc, 'd_1', readSpecs(files, language(id)).specs, { lang: language(id), rules, defaults, notation });
    return doc;
}

test('property: a hand-written file and the model imported from it agree — nothing is touched', () => {
    for (const id of LANGUAGES) {
        for (const eol of ['\n', '\r\n']) {
            const files = HAND_WRITTEN[id].map((f) => ({ path: f.path, text: f.text.replace(/\n/g, eol) }));
            const doc = importedModel(files, id);
            for (const removeMissing of [false, true]) {
                const plan = sync(doc, files, id, { removeMissing });
                assert.deepEqual(plan.files.filter((f) => f.status !== 'same').map((f) => `${f.status} ${f.path}\n${unifiedDiff(f.before, f.after, 0)}`), [], `${id}, removeMissing ${removeMissing}`);
                assert.deepEqual(plan.notes, [], `${id}, removeMissing ${removeMissing}`);
            }
        }
    }
});

test('property: one changed member changes the lines of that member and no others', () => {
    const element = (doc) => doc.model.elements.find((e) => e.name === 'Berth');
    const operation = (doc, name) => element(doc).operations.find((o) => o.name.toLowerCase() === name);
    const attribute = (doc, name) => element(doc).attributes.find((a) => a.name.toLowerCase() === name);
    const changes = {
        java: [
            [(d) => { attribute(d, 'code').visibility = '#'; }, ['+     @Column(length = 40) protected /* never null */ final @NonNull String code = "x;{";']],
            [(d) => { attribute(d, 'code').type = 'long'; }, ['+     @Column(length = 40) private /* never null */ final @NonNull long code = "x;{";']],
            [(d) => { operation(d, 'find').params[0].type = 'int'; }, ['+     public @Nullable String find(@PathVariable("id") final int id,   // the number']],
            [(d) => { operation(d, 'find').isStatic = true; }, ['+     public static @Nullable String find(@PathVariable("id") final long id,   // the number']],
            [(d) => { operation(d, 'moor').returnType = 'String'; }, ['+     public synchronized <R> String moor ( Vessel vessel , Supplier < R > then ) throws IllegalStateException { return then.get(); }']],
        ],
        csharp: [
            [(d) => { attribute(d, 'hint').visibility = '~'; }, ['+         [field: NonSerialized] internal string? Hint { get; private set; } = $"a {1 + 1} b";']],
            [(d) => { operation(d, 'find').params[0].type = 'int'; }, ['+         [return: MaybeNull] public virtual string? Find([FromRoute] int id,   // the number']],
            [(d) => { operation(d, 'find').visibility = '#'; }, ['+         [return: MaybeNull] protected virtual string? Find([FromRoute] long id,   // the number']],
            [(d) => { operation(d, 'trymoor').params.find((p) => p.name === 'hits').direction = 'out'; }, ['+         public static bool TryMoor(this Berth<T> berth, in Vessel vessel, out int @where, out int hits) { @where = 0; return true; }']],
        ],
        typescript: [
            [(d) => { attribute(d, 'code').type = 'number'; }, ["+     @Input() public   readonly code: number = 'x;{'"]],
            [(d) => { attribute(d, 'count').visibility = '-'; }, ['+     private static count?: number // so far']],
            [(d) => { operation(d, 'find').params[0].type = 'string'; }, ["+     @HostListener('moor', ['$event']) public async find(@Param('id') id: string,   // the number"]],
            [(d) => { operation(d, 'depart').visibility = '+'; }, ['+     abstract depart(this: Berth<T>, vessel?: Vessel): void']],
        ],
        javascript: [
            [(d) => { attribute(d, 'count').isStatic = false; }, ['+     count = 0 // so far']],
            [(d) => { operation(d, 'find').params[0].name = 'number'; }, ['+     async find(number,   // the number']],
            [(d) => { operation(d, 'walk').isStatic = true; }, ['+     static *walk() { yield 1 }']],
        ],
    };
    for (const id of LANGUAGES) {
        const files = HAND_WRITTEN[id];
        for (const [change, added] of changes[id]) {
            const doc = importedModel(files, id);
            change(doc);
            const plan = sync(doc, files, id);
            const [file] = plan.files;
            const lines = diff(file.before, file.after);
            assert.deepEqual(lines.filter((l) => l[0] === '+'), added, `${id}: ${change}`);
            assert.equal(lines.filter((l) => l[0] === '-').length, added.length, `${id}: as many lines go as come`);
            assert.deepEqual(plan.stats, { added: 0, updated: 1, removed: 0, created: 0 }, `${id}: ${change}`);
            assert.ok(settled(doc, plan, id), `${id}: written once is enough (${change})`);
        }
    }
});

test('property: any one operation added to a generated model is added to its code, and nothing else changes', () => {
    let additions = 0;
    for (let seed = 0; seed < 150; seed += 1) {
        for (const id of LANGUAGES) {
            const doc = generatedModel(seed);
            const files = sync(doc, [], id).files.map((f) => ({ path: f.path, text: f.after }));
            const element = doc.model.elements.find((e) => e.kind === 'class' && !e.stereotypes);
            if (!element) continue;
            element.operations.push({ name: 'inspectHull', visibility: '+', params: [{ name: 'depth', type: 'Integer' }] });
            const plan = sync(doc, files, id);
            const changed = plan.files.filter((f) => f.status !== 'same');
            assert.equal(changed.length, 1, `seed ${seed}, ${id}`);
            assert.deepEqual(diff(changed[0].before, changed[0].after).filter((l) => l[0] === '-'), [], `seed ${seed}, ${id}: nothing goes`);
            assert.match(changed[0].after, /inspectHull\(/);
            assert.deepEqual(plan.notes, [], `seed ${seed}, ${id}`);
            assert.ok(settled(doc, plan, id), `seed ${seed}, ${id}`);
            additions += 1;
        }
    }
    assert.ok(additions > 300, `${additions} additions`);
});

test('property: whatever changes in the model, no comment and no annotation of the code is lost', () => {
    let edited = 0;
    for (let seed = 0; seed < 150; seed += 1) {
        for (const id of LANGUAGES) {
            const next = random(seed * 4 + LANGUAGES.indexOf(id));
            const doc = generatedModel(seed);
            const files = sync(doc, [], id).files.map((f) => ({ path: f.path, text: writtenOver(f.after, id, next) }));
            const idle = sync(doc, files, id);
            assert.deepEqual(idle.files.filter((f) => f.status !== 'same').map((f) => unifiedDiff(f.before, f.after, 0)), [], `seed ${seed}, ${id}: nothing changed, so nothing is changed`);
            changeSomething(doc, next);
            for (const removeMissing of [false, true]) {
                const plan = sync(doc, files, id, { removeMissing });
                assert.ok(!codes(plan).some((code) => code === 'unsafe' || code === 'overlap'), `seed ${seed}, ${id}: the edits fit together`);
                if (removeMissing) continue;
                for (const file of plan.files) {
                    if (file.status === 'changed') edited += 1;
                    for (const [comment] of file.before.matchAll(/\/\* c\d+\s\*\//g)) assert.ok(file.after.includes(comment), `seed ${seed}, ${id}: ${comment}\n${unifiedDiff(file.before, file.after, 0)}`);
                    assert.equal(/[^\r]\n/.test(file.after), /[^\r]\n/.test(file.before), `seed ${seed}, ${id}: line ends`);
                }
                assert.ok(settled(doc, plan, id), `seed ${seed}, ${id}: once is enough`);
            }
        }
    }
    assert.ok(edited > 150, `${edited} files edited`);
});

/* ───────────────────────── 1. new files ───────────────────────── */

const NEW_FILE = { java: 'Lighthouse.java', csharp: 'Lighthouse.cs', typescript: 'Lighthouse.ts', javascript: 'Lighthouse.js' };

test('new files: a path that exists in any spelling is not written; the type is named in a note', () => {
    const doc = model([cls('c', 'Lighthouse')]);
    for (const id of LANGUAGES) {
        assert.deepEqual(created(sync(doc, [], id)), [NEW_FILE[id]], id);
        const other = NEW_FILE[id].toLowerCase();
        for (const options of [{ existing: [other] }, { existing: [NEW_FILE[id]] }]) {
            const plan = sync(doc, [], id, options);
            assert.deepEqual(plan.files, [], `${id}: ${JSON.stringify(options)}`);
            assert.deepEqual(plan.notes, [{ code: 'exists', name: 'Lighthouse', detail: NEW_FILE[id] }]);
        }
        // the file was read, but it declares something else
        const read = sync(doc, [{ path: other, text: id === 'java' || id === 'csharp' ? 'class Keeper { }\n' : 'export class Keeper { }\n' }], id);
        assert.deepEqual([created(read), codes(read)], [[], ['exists']], id);
    }
});

test('new files: a type that a file nobody could read seems to declare is not declared again', () => {
    const doc = model([cls('c', 'Lighthouse'), cls('k', 'Keeper', { attributes: [{ name: 'house', type: 'Lighthouse', visibility: '+' }] })]);
    const extension = { java: 'java', csharp: 'cs', typescript: 'ts', javascript: 'js' };
    for (const id of LANGUAGES) {
        const ext = extension[id];
        const cases = [
            { path: `old/LightHouse.${ext}`, reason: 'size' },                                                        // by its name
            { path: `old/buildings.${ext}`, reason: 'encoding', text: '/* �� */ public class Lighthouse {' },     // by what can be made out in it
            { path: `old/buildings.${ext}`, reason: 'size', text: 'export abstract   class\n  Lighthouse extends Building {}' },
        ];
        for (const unread of cases) {
            const plan = sync(doc, [], id, { unread: [unread] });
            assert.deepEqual(created(plan), [`Keeper.${ext}`], `${id}: ${JSON.stringify(unread)}`);
            assert.ok(plan.notes.some((n) => n.code === 'unread-type' && n.name === 'Lighthouse' && n.detail === unread.path), id);
            assert.doesNotMatch(plan.files[0].after, /import|using/, `${id}: a type without a known file is not imported`);
        }
        const unrelated = sync(doc, [], id, { unread: [{ path: `old/buildings.${ext}`, reason: 'size', text: 'class LighthouseLamp {}\nclass Light {}' }] });
        assert.equal(created(unrelated).length, 2, `${id}: another name is another type`);
    }
    // a file that was read but does not hold together counts as unread, and nothing is changed in it
    const broken = 'class Lighthouse {\n    void shine() { if (x) {\n}\n';
    const plan = sync(model([cls('c', 'Lighthouse', { operations: [op('dim')] })]), [{ path: 'All.java', text: broken }], 'java');
    assert.deepEqual([plan.files.map((f) => f.status), codes(plan)], [['same'], ['unread-type']]);
    // a class where the parser does not look: inside a function
    const hidden = sync(doc, [{ path: 'main.js', text: '(function () {\n  class Lighthouse { }\n  class Keeper { }\n})();\n' }], 'javascript');
    assert.deepEqual([created(hidden), codes(hidden)], [[], ['unread-type', 'unread-type']]);
});

test('new files: none at all when the folder was not read to its end', () => {
    const doc = model([cls('a', 'Lighthouse'), cls('b', 'Keeper'), cls('c', 'Lamp', { operations: [op('shine')] })]);
    for (const id of LANGUAGES) {
        const text = id === 'csharp' ? 'public class Lamp\n{\n}\n' : id === 'java' ? 'public class Lamp {\n}\n' : 'export class Lamp {\n}\n';
        const file = NEW_FILE[id].replace('Lighthouse', 'Lamp');
        for (const options of [{ truncated: true }, { unread: [{ path: 'locked/', reason: 'read' }] }]) {
            const plan = sync(doc, [{ path: file, text }], id, options);
            assert.deepEqual([created(plan), codes(plan)], [[], ['truncated']], `${id}: one note for all of them`);
            assert.equal(plan.files[0].status, 'changed', `${id}: what was read is still brought in line`);
        }
    }
});

test('new files: a type that gets no file is not a target of an import', () => {
    const doc = model([cls('a', 'Lighthouse', { attributes: [{ name: 'keeper', type: 'Keeper', visibility: '+' }] }), cls('b', 'Keeper'), pkg('p', 'coast', ['a']), pkg('q', 'staff', ['b'])]);
    for (const [id, taken] of [['java', 'staff/keeper.java'], ['csharp', 'staff/keeper.cs'], ['typescript', 'staff/keeper.ts']]) {
        const plan = sync(doc, [], id, { existing: [taken] });
        assert.equal(plan.files.length, 1, id);
        assert.doesNotMatch(plan.files[0].after, /^(import|using) /m, id);
        assert.deepEqual(plan.notes.map((n) => [n.code, n.name, n.detail]).sort(), [['exists', 'Keeper', taken.replace('keeper', 'Keeper')], ['import', 'Lighthouse', 'Keeper']], id);
        assert.match(sync(doc, [], id).files[0].after, /^(import|using) /m, `${id}: with a file it is`);
    }
});

test('new files: two types whose names differ only in case get files that do not overwrite each other', () => {
    const doc = model([cls('a', 'Buoy'), cls('b', 'BUOY'), cls('c', 'Chart', { attributes: [{ name: 'b', type: 'BUOY', visibility: '+' }] })]);
    const plan = sync(doc, [], 'typescript');
    assert.deepEqual(created(plan), ['Buoy.ts', 'BUOY_2.ts', 'Chart.ts']);
    assert.match(plan.files[2].after, /^import \{ BUOY \} from '\.\/BUOY_2';$/m, 'the import names the file as it is called');
});

/* ───────────────────────── 4. overloads ───────────────────────── */

const OVERLOADS = {
    java: (...list) => `public class Winch {\n${list.map((l, i) => `    public void turn(${l}) { step(${i}); }\n`).join('\n')}}\n`,
    csharp: (...list) => `public class Winch\n{\n${list.map((l, i) => `    public void turn(${l}) { step(${i}); }\n`).join('\n')}}\n`,
};
const winch = (...operations) => model([cls('w', 'Winch', { operations: operations.map((params) => op('turn', params, { visibility: '+' })) })]);

test('overloads: equal parameter types belong together, whatever the order; what is left pairs only one to one', () => {
    for (const [id, source] of Object.entries(OVERLOADS)) {
        const file = id === 'java' ? 'Winch.java' : 'Winch.cs';
        const text = source('int steps', 'String reason'.replace('String', id === 'java' ? 'String' : 'string'), 'int steps, long pause');
        // the same three in another order: nothing to do, also when the rest is to be removed
        for (const removeMissing of [false, true]) {
            const same = one(winch(['steps:int', 'pause:long'], ['reason:String'], ['steps:int']), file, text, id, { removeMissing });
            assert.deepEqual([same.status, same.notes], ['same', []], id);
        }
        // one of them retyped: that one, with its body, is the one that changes
        const retyped = one(winch(['steps:int'], ['reason:double'], ['steps:int', 'pause:long']), file, text, id);
        assert.deepEqual(diff(text, retyped.after), [`-     public void turn(${id === 'java' ? 'String' : 'string'} reason) { step(1); }`, '+     public void turn(double reason) { step(1); }'], id);
        // a new one is added, the others stay
        const more = one(winch(['steps:int'], ['reason:String'], ['steps:int', 'pause:long'], ['fast:boolean']), file, text, id);
        assert.deepEqual([diff(text, more.after).filter((l) => l[0] === '-'), /turn\(bool(ean)? fast\)/.test(more.after), more.notes], [[], true, []], id);
        // two left in the code and one in the model: which one it was cannot be told
        for (const removeMissing of [false, true]) {
            const unclear = one(winch(['steps:int'], ['ratio:double']), file, source('int steps', 'float a', 'char b'), id, { removeMissing });
            assert.deepEqual([unclear.status, unclear.notes], ['same', [{ code: 'overload', name: 'Winch.turn', file }]], `${id}, removeMissing ${removeMissing}`);
        }
        // gone from the model and all others certain: a mirror removes it
        const fewer = one(winch(['steps:int'], ['steps:int', 'pause:long']), file, text, id, { removeMissing: true });
        assert.deepEqual([/reason/.test(fewer.after), /step\(0\)/.test(fewer.after), /step\(2\)/.test(fewer.after)], [false, true, true], id);
    }
});

test('overloads: nothing is deleted next to a pair that rests on the name alone', () => {
    const text = OVERLOADS.java('float a', 'int x, int y');
    const plan = one(winch(['steps:double']), 'Winch.java', text, 'java', { removeMissing: true });
    assert.match(plan.after, /turn\(double steps\) \{ step\(0\); \}/, 'one with one parameter on each side');
    assert.match(plan.after, /turn\(int x, int y\) \{ step\(1\); \}/, 'the other stays');
    assert.deepEqual(plan.codes, ['overload']);
});

test('overloads: importing pairs equal parameter types first as well, so changing places changes nothing', () => {
    const lang = language('java');
    const doc = createEmptyDocument({});
    const read = (...list) => readSpecs([{ path: 'Winch.java', text: OVERLOADS.java(...list) }], lang).specs;
    const options = { lang, rules, defaults, notation };
    importCode(doc, 'd_1', read('int steps', 'String reason'), options);
    const before = JSON.stringify(doc);
    assert.equal(importCode(doc, 'd_1', read('String reason', 'int steps'), options).changed, false);
    assert.equal(JSON.stringify(doc), before);
    // without a statement about types the pairing is what it was: by name and number, then by name
    const o = (name, ...params) => ({ name, params });
    const { pairs, onlyA, onlyB } = pairMembers([o('f', 1), o('f', 1, 2), o('g', 1)], [o('f', 9), o('f'), o('g', 1, 2)], { operations: true });
    assert.deepEqual([pairs.length, onlyA.length, onlyB.length], [3, 0, 0]);
});

/* ───────────────────────── 5. parameter lists ───────────────────────── */

const berth = (params, extra = {}) => model([cls('b', 'Berth', { operations: [op('book', params, { visibility: '+', ...extra })] })]);

test('parameters: one at a time — annotations, final, defaults and comments of the others stay', () => {
    const java = (list) => `public class Berth {\n    public void book(${list}) { }\n}\n`;
    const csharp = (list) => `public class Berth\n{\n    public void book(${list}) { }\n}\n`;
    const ts = (list) => `export class Berth {\n  book(${list}): void { }\n}\n`;
    const js = (list) => `export class Berth {\n  book(${list}) { }\n}\n`;
    const cases = [
        // [language, wrap, list in the code, parameters of the model, list expected]
        ['java', java, '@PathVariable("id") final long id, @Valid Guest guest', ['id:long', 'guest:Guest', 'nights:int'], '@PathVariable("id") final long id, @Valid Guest guest, int nights'],
        ['java', java, '@PathVariable("id") final long id, @Valid Guest guest', ['nights:int', 'id:long', 'guest:Guest'], 'int nights, @PathVariable("id") final long id, @Valid Guest guest'],
        ['java', java, '@PathVariable("id") final long id, @Valid Guest guest', ['id:long', 'nights:int', 'guest:Guest'], '@PathVariable("id") final long id, int nights, @Valid Guest guest'],
        ['java', java, '@PathVariable("id") final long id, @Valid Guest guest', ['guest:Guest'], '@Valid Guest guest'],
        ['java', java, '@PathVariable("id") final long id, @Valid Guest guest', ['id:long'], '@PathVariable("id") final long id'],
        ['java', java, '@PathVariable("id") final long id, @Valid Guest guest', ['id:int', 'guest:Guest'], '@PathVariable("id") final int id, @Valid Guest guest'],
        ['java', java, '@PathVariable("id") final long id, @Valid Guest guest', ['number:long', 'guest:Guest'], '@PathVariable("id") final long number, @Valid Guest guest'],
        ['java', java, '@A int a, @B int b, @C int c', ['a:int', 'b:int'], '@A int a, @B int b'],
        ['java', java, '@A int a , @B int b,  @C int c', ['a:int', 'c:int'], '@A int a, @C int c'],
        ['java', java, '@A int a, String b', ['a:int', 'c:long', 'd:double'], '@A int a, long c, double d'],
        ['java', java, 'int a, @B int b, int c, int d', ['c:int'], 'int c'],
        ['java', java, 'int  a ,String b', ['b:String', 'a:int'], 'String b, int  a'],
        ['java', java, '', ['a:int', 'b:String'], 'int a, String b'],
        ['java', java, 'int a', [], ''],
        ['java', java, 'int... days', ['days:long[]'], 'int... days'],                                     // no longer any number of them: see the notes below
        ['csharp', csharp, '[FromRoute] long id, string hint = "none"', ['id:long', 'hint:String', 'nights:int'], '[FromRoute] long id, string hint = "none"'],      // a required one cannot follow: see the notes below
        ['csharp', csharp, '[FromRoute] long id, string hint', ['id:long', 'hint:String', 'nights:int'], '[FromRoute] long id, string hint, int nights'],
        ['csharp', csharp, '[FromRoute] long id, out int left', ['id:long'], '[FromRoute] long id'],
        ['csharp', csharp, 'params int[] days', ['days:int'], 'params int[] days'],
        ['typescript', ts, "@Param('id') id: number, hint = 'none', done?: () => void", ['id:number', 'hint:string', 'nights:number', 'done?:() => void'], "@Param('id') id: number, hint = 'none', nights: number, done?: () => void"],
        ['typescript', ts, 'a: number, b?: string', ['b:string', 'a:number'], 'b: string, a: number'],
        ['typescript', ts, 'a: number, b?: string', ['a:number', 'b:string'], 'a: number, b: string'],
        ['typescript', ts, 'a', ['a:Guest'], 'a: Guest'],
        ['typescript', ts, 'table = new Map<string, number>(), a: number', ['table:Map<string, number>', 'a:string'], 'table = new Map<string, number>(), a: string'],
        ['javascript', js, "id, { deep, wide = 2 } = {}, hint = 'none'", ['id', 'hint', 'nights'], "id, { deep, wide = 2 } = {}, hint = 'none', nights"],
        ['javascript', js, 'a, b = {}, c', ['a', 'b', 'd'], 'a, b = {}, d'],
    ];
    const extension = { java: 'java', csharp: 'cs', typescript: 'ts', javascript: 'js' };
    for (const [id, wrap, list, params, expected] of cases) {
        const result = one(berth(params), `Berth.${extension[id]}`, wrap(list), id);
        assert.equal(result.after, wrap(expected), `${id}: (${list}) → ${params}`);
    }
});

test('parameters: a list that single edits cannot bring in line is left alone, with a note', () => {
    const cases = [
        ['java', 'Berth.java', 'public class Berth {\n    public void book(final int a, String b) { }\n}\n', ['b:String', 'a:int']],                 // changing places, not all plain
        ['java', 'Berth.java', 'public class Berth {\n    public void book(int a /* first */, String b) { }\n}\n', ['b:String', 'a:int']],
        ['java', 'Berth.java', 'public class Berth {\n    public void book(@NotNull Guest guest) { }\n}\n', ['vessel:Vessel']],                       // another parameter, not a renamed one
        ['java', 'Berth.java', 'public class Berth {\n    public void book(int... days) { }\n}\n', ['days:int']],
        ['csharp', 'Berth.cs', 'public static class Berth\n{\n    public static void book(this Guest guest, int a) { }\n}\n', ['a:int']],
        ['csharp', 'Berth.cs', 'public static class Berth\n{\n    public static void book(long id, string hint = "none") { }\n}\n', ['id:long', 'hint:String', 'nights:int']],
        ['typescript', 'Berth.ts', 'export class Berth {\n  book(a: number, @Param() b: string): void { }\n}\n', ['b:string', 'a:number']],
        ['typescript', 'Berth.ts', 'export class Berth {\n  book({ a }: Options, b: string): void { }\n}\n', ['c:number', 'b:string']],                      // before or behind { a }?
        ['javascript', 'Berth.js', 'export class Berth {\n  book(a = load(), b) { }\n}\n', ['b', 'a']],
        ['javascript', 'Berth.js', 'export class Berth {\n  book(a, ...rest) { }\n}\n', ['a', 'rest', 'b']],
    ];
    for (const [id, file, text, params] of cases) {
        const result = one(berth(params, id === 'csharp' ? { isStatic: true } : {}), file, text, id);
        assert.deepEqual([result.after, result.codes], [text, ['params']], `${id}: ${text}`);
    }
    // everything plain: the list may be written again
    const swapped = one(berth(['b:String', 'a:int']), 'Berth.java', 'public class Berth {\n    public void book(int a, String b) { }\n}\n', 'java');
    assert.match(swapped.after, /book\(String b, int a\)/);
});

test('parameters: comments stay with the parameter they are written at', () => {
    const text = 'public class Berth {\n    public void book(\n        long id,      // the number\n        String hint   // may be empty\n    ) { }\n}\n';
    const behind = one(berth(['id:long', 'hint:String', 'nights:int']), 'Berth.java', text, 'java');
    assert.equal(behind.after, 'public class Berth {\n    public void book(\n        long id,      // the number\n        String hint,   // may be empty\n        int nights\n    ) { }\n}\n');
    const between = one(berth(['id:long', 'nights:int', 'hint:String']), 'Berth.java', text, 'java');
    assert.equal(between.after, 'public class Berth {\n    public void book(\n        long id,      // the number\n        int nights,\n        String hint   // may be empty\n    ) { }\n}\n');
    const removed = one(berth(['hint:String']), 'Berth.java', text, 'java');
    assert.deepEqual([removed.after, removed.codes], [text, ['params']], 'whose comment it is cannot be told when one is taken out');
});

test('parameters: a name that the body still uses is reported', () => {
    const java = one(berth(['number:long']), 'Berth.java', 'public class Berth {\n    public void book(long id) { store(id, this.id); }\n}\n', 'java');
    assert.match(java.after, /book\(long number\)/);
    assert.deepEqual(java.notes, [{ code: 'param-used', name: 'Berth.book', detail: 'id', file: 'Berth.java' }]);
    const js = one(berth(['a']), 'Berth.js', 'export class Berth {\n  book(a, b) { return `${b}`; }\n}\n', 'javascript');
    assert.deepEqual([js.after.includes('book(a)'), js.codes], [true, ['param-used']]);
    const unused = one(berth(['number:long']), 'Berth.java', 'public class Berth {\n    public void book(long id) { store(this.id); }\n}\n', 'java');
    assert.deepEqual(unused.notes, []);
});

test('parameters: what the readers say about each one', () => {
    const items = (id, text) => parseSource(text, { lang: language(id) }).types[0].members[0].paramItems;
    const text = 'class A { void f(final int a, @X String b, int c /* c */, long d, int[] e, String... f, int g[]) { } }';
    assert.deepEqual(items('java', text).map((p) => [p.name, p.plain, text.slice(p.type.s, p.type.e), text.slice(p.nameRange.s, p.nameRange.e), text.slice(p.s, p.e)]), [
        ['a', false, 'int', 'a', 'final int a'], ['b', false, 'String', 'b', '@X String b'], ['c', true, 'int', 'c', 'int c'], ['d', true, 'long', 'd', 'long d'],
        ['e', true, 'int[]', 'e', 'int[] e'], ['f', false, 'String', 'f', 'String... f'], ['g', false, 'int', 'g', 'int g[]'],
    ]);
    const script = "class A { f(a: number, b?: string, private c: X, { d }: Y, e = 1, g = load(), @D() h: Z, ...i: W[]) { } }";
    assert.deepEqual(items('typescript', script).map((p) => [p.name, p.plain, script.slice(p.s, p.e)]), [
        ['a', true, 'a: number'], ['b', true, 'b?: string'], ['c', false, 'private c: X'], ['', false, '{ d }: Y'], ['e', true, 'e = 1'], ['g', false, 'g = load()'],
        ['h', false, '@D() h: Z'], ['i', false, '...i: W[]'],
    ]);
    const cs = 'class A { void F(out int a, ref string b, in long c, int d = 3, [X] int e, int f = A.B, int g = -1) { } }';
    assert.deepEqual(items('csharp', cs).map((p) => [p.name, p.plain]), [['a', true], ['b', true], ['c', false], ['d', true], ['e', false], ['f', true], ['g', true]]);
});

/* ───────────────────────── 6. modifiers ───────────────────────── */

test('modifiers: single words change; comments, annotations and spacing between them stay', () => {
    const cases = [
        ['java', 'A.java', 'public class A {\n    @X private /* why */ final   int x = 1;\n}\n', { visibility: '#', isReadOnly: true }, '@X protected /* why */ final   int x = 1;'],
        ['java', 'A.java', 'public class A {\n    @X private /* why */ final   int x = 1;\n}\n', { visibility: '-' }, '@X private /* why */ int x = 1;'],
        ['java', 'A.java', 'public class A {\n    private\n    /* why */ @X int x;\n}\n', { visibility: '-', isStatic: true }, 'private static\n    /* why */ @X int x;'],
        ['java', 'A.java', 'public class A {\n    @X int x;\n}\n', { visibility: '+' }, '@X public int x;'],
        ['csharp', 'A.cs', 'public class A\n{\n    [X] protected /* a */ internal /* b */ int x;\n}\n', { visibility: '-' }, '[X] private /* a */ /* b */ int x;'],
        ['csharp', 'A.cs', 'public class A\n{\n    public required   int x;\n}\n', { visibility: '~' }, 'internal required   int x;'],
        ['typescript', 'a.ts', 'export class A {\n  @X() private /* why */ @Y readonly x: number = 1\n}\n', { visibility: '#', isReadOnly: true }, '@X() protected /* why */ @Y readonly x: number = 1'],
        ['typescript', 'a.ts', 'export class A {\n  declare x: number\n}\n', { visibility: '-' }, 'private declare x: number'],
        ['javascript', 'a.js', 'export class A {\n  /** @type {number} */\n  static   x = 1\n}\n', { isStatic: false }, 'x = 1'],
    ];
    for (const [id, file, text, extra, expected] of cases) {
        const result = one(model([cls('a', 'A', { attributes: [{ name: 'x', type: 'int', ...extra }] })]), file, text, id);
        assert.ok(result.after.includes(`\n${text.slice(text.indexOf('\n') + 1).match(/^(\s*)/)[1].replace(/^\n/, '')}${expected}\n`) || result.after.includes(expected), `${id}: ${result.after}`);
        assert.ok(result.after.endsWith(text.slice(text.lastIndexOf('}\n'))), id);
    }
});

test('modifiers: annotations between modifiers and type — the member is recognised, not added again', () => {
    const doc = model([cls('a', 'A', { attributes: [{ visibility: '-', name: 'x', type: 'String' }], operations: [op('find', [], { visibility: '+', returnType: 'String' })] })]);
    const cases = {
        java: ['A.java', 'public class A {\n    private @NonNull String x;\n    public @Nullable String find() { return x; }\n}\n', 'public class A {\n    private final @a.b.NonNull(when = "x") java.lang.@C String x;\n    public @Nullable static @X String find() { return x; }\n}\n'],
        csharp: ['A.cs', 'public class A\n{\n    [X] private string x;\n    [Y(1)] [return: Z] public string find() { return x; }\n}\n', null],
        typescript: ['a.ts', 'export class A {\n  @X() private x: string\n  public @Y() find(): string { return this.x }\n}\n', null],
        javascript: ['a.js', 'export class A {\n  @X() #x\n  @Y() find() { return this.#x }\n}\n', null],
    };
    for (const id of LANGUAGES) {
        const [file, text, odd] = cases[id];
        assert.deepEqual([one(doc, file, text, id).status, one(doc, file, text, id).codes], ['same', []], id);
        if (!odd) continue;
        const read = one(doc, file, odd, id);
        assert.equal(read.after.match(/find\(\)/g).length, 1, `${id}: one find()`);
        assert.equal(read.after.match(/@C String x;/g).length, 1, `${id}: one x`);
    }
});

test('modifiers: a combination the language does not have is not written', () => {
    const cases = [
        ['java', 'A.java', 'public final class A {\n    public void f() { }\n}\n', { isAbstract: true }, {}],
        ['java', 'A.java', 'public abstract class A {\n    abstract void f();\n}\n', { isAbstract: true }, { visibility: '-', isAbstract: true }],
        ['csharp', 'A.cs', 'public class A\n{\n    public override void f() { }\n}\n', {}, { visibility: '+', isStatic: true }],
        ['typescript', 'a.ts', 'export abstract class A {\n  abstract f(): void\n}\n', { isAbstract: true }, { visibility: '-', isAbstract: true }],
    ];
    for (const [id, file, text, extra, operation] of cases) {
        const result = one(model([cls('a', 'A', { ...extra, operations: [op('f', [], operation)] })]), file, text, id);
        assert.deepEqual([result.after, result.codes], [text, ['left']], id);
    }
});

/* ───────────────────────── 7. names in use ───────────────────────── */

test('names in use: a second member of a name is not inserted', () => {
    const attribute = (name) => ({ attributes: [{ name, type: 'int', visibility: '+' }] });
    const operation = (name, params = []) => ({ operations: [op(name, params, { visibility: '+' })] });
    const cases = [
        ['javascript', 'a.js', 'export class A {\n  total = 1;\n}\n', operation('total')],
        ['javascript', 'a.js', 'export class A {\n  #total = 1;\n}\n', operation('total')],
        ['javascript', 'a.js', 'export class A {\n  total() { return 1; }\n}\n', attribute('total')],
        ['javascript', 'a.js', 'export class A {\n  set total(v) { }\n}\n', operation('total')],
        ['javascript', 'a.js', 'export class A {\n  constructor() { this.total = 1; }\n}\n', operation('total')],
        ['typescript', 'a.ts', 'export class A {\n  total: number = 1;\n}\n', operation('total')],
        ['typescript', 'a.ts', 'export class A {\n  constructor(private total: number) { }\n}\n', operation('total')],
        ['typescript', 'a.ts', 'export class A {\n  get total(): number { return 1; }\n}\n', operation('total')],
        ['csharp', 'A.cs', 'public class A\n{\n    public int total { get; set; }\n}\n', operation('total')],
        ['csharp', 'A.cs', 'public class A\n{\n    public int total() => 1;\n}\n', attribute('total')],
        ['csharp', 'A.cs', 'public class A\n{\n    public event Action total;\n}\n', attribute('total')],
        ['csharp', 'A.cs', 'public class A\n{\n    public delegate void total(int x);\n}\n', operation('total')],
    ];
    for (const [id, file, text, extra] of cases) {
        for (const removeMissing of [false, true]) {
            const result = one(model([cls('a', 'A', extra)]), file, text, id, { removeMissing });
            assert.deepEqual([result.after, result.codes], [text, ['member-exists']], `${id}: ${text} removeMissing ${removeMissing}`);
        }
    }
    // Java: fields and methods have names of their own, methods are told apart by their parameter types
    const java = 'public class A {\n    int total;\n    void f(List<String> a) { }\n}\n';
    assert.match(one(model([cls('a', 'A', operation('total'))]), 'A.java', java, 'java').after, /public void total\(\) \{/);
    const twice = one(model([cls('a', 'A', { operations: [op('f', ['a:List<String>']), op('f', ['a:List<Integer>'])] })]), 'A.java', java, 'java');
    assert.deepEqual([twice.after, twice.codes], [java, ['member-exists']], 'List<String> and List<Integer> are the same to the compiler');
});

test('names in use: overloads of the model do not become two methods of one name in JavaScript', () => {
    const doc = model([cls('w', 'Winch', { operations: [op('turn', ['a:int'], { visibility: '+' }), op('turn', ['a:int', 'b:int'], { visibility: '+' })] })]);
    for (const [id, file] of [['javascript', 'winch.js'], ['typescript', 'winch.ts']]) {
        const empty = one(doc, file, 'export class Winch {\n}\n', id);
        assert.deepEqual([empty.after.match(/turn\(/g).length, empty.codes], [1, ['member-exists']], id);
        const there = one(doc, file, `export class Winch {\n  turn(a${id === 'typescript' ? ': number' : ''}) { }\n}\n`, id);
        assert.deepEqual([there.status, there.codes], ['same', ['member-exists']], id);
    }
});

test('names in use: a name at member level that the reader did not understand blocks as well', () => {
    const text = 'public class A {\n    public [strange] odd(int x) { }\n}\n';
    const result = one(model([cls('a', 'A', { operations: [op('odd', ['x:int'], { visibility: '+' })] })]), 'A.java', text, 'java');
    assert.deepEqual([result.after, result.codes], [text, ['member-exists']]);
});

/* ───────────────────────── 8. kinds ───────────────────────── */

test('kinds: where model and code disagree on what a type is, nothing inside it is touched', () => {
    const members = { attributes: [{ name: 'x', type: 'int', visibility: '+' }], operations: [op('run', [], { visibility: '+' })] };
    const cases = [
        ['java', 'A.java', 'public interface A {\n    void stop();\n    class Part { }\n}\n', cls('a', 'A', members)],
        ['java', 'A.java', 'public class A {\n    void stop() { }\n    class Part { }\n}\n', { id: 'a', kind: 'interface', name: 'A', ...members }],
        ['java', 'A.java', 'public class A {\n    int LOW;\n}\n', { id: 'a', kind: 'enumeration', name: 'A', literals: ['LOW', 'HIGH'] }],
        ['csharp', 'A.cs', 'public enum A\n{\n    Low\n}\n', cls('a', 'A', members)],
        ['typescript', 'a.ts', 'export interface A {\n  stop(): void;\n}\n', cls('a', 'A', members)],
        ['typescript', 'a.ts', 'export enum A {\n  Low,\n}\n', cls('a', 'A', members)],
        ['javascript', 'a.js', "export const A = Object.freeze({\n  LOW: 'LOW',\n});\n", cls('a', 'A', members)],
    ];
    for (const [id, file, text, element] of cases) {
        const doc = model([element, cls('p', 'A.Part', members), cls('q', 'A.Other', members)]);
        for (const removeMissing of [false, true]) {
            const result = one(doc, file, text, id, { removeMissing });
            assert.equal(result.after, text, id);
            assert.equal(result.notes.filter((n) => n.code === 'kind').length, 1, `${id}: ${JSON.stringify(result.notes)}`);
            assert.deepEqual(created(result.plan), []);
        }
    }
    // a data type is a class where the language has nothing closer: no disagreement
    const value = model([{ id: 'v', kind: 'datatype', name: 'Money', operations: [op('add', [], { visibility: '+' })] }]);
    assert.deepEqual(one(value, 'Money.java', 'public class Money {\n}\n', 'java').codes, []);
});

/* ───────────────────────── 9. TypeScript and JavaScript: folders as packages ───────────────────────── */

test('folders: namesakes in different packages are told apart by the path, or left alone', () => {
    const doc = model([
        cls('a', 'Order', { operations: [op('ship', [], { visibility: '+' })] }), cls('b', 'Order', { operations: [op('bill', [], { visibility: '+' })] }),
        pkg('p', 'shop', ['a']), pkg('q', 'billing', ['b']),
    ]);
    for (const [id, ext] of [['typescript', 'ts'], ['javascript', 'js']]) {
        const text = 'export class Order {\n}\n';
        const clear = sync(doc, [{ path: `src/shop/order.${ext}`, text }, { path: `src/billing/order.${ext}`, text }], id);
        assert.deepEqual([clear.notes, clear.files.map((f) => /ship|bill/.exec(f.after)?.[0])], [[], ['ship', 'bill']], id);
        for (const paths of [[`src/a/order.${ext}`, `src/b/order.${ext}`], [`src/order.${ext}`]]) {
            for (const removeMissing of [false, true]) {
                const unclear = sync(doc, paths.map((p) => ({ path: p, text })), id, { removeMissing });
                assert.deepEqual([unclear.files.map((f) => f.status), codes(unclear)], [paths.map(() => 'same'), ['ambiguous']], `${id}: ${paths}`);
            }
        }
        const half = sync(doc, [{ path: `src/shop/order.${ext}`, text }], id);
        assert.deepEqual([half.files.map((f) => [f.path, f.status]), codes(half)], [[[`src/shop/order.${ext}`, 'changed'], [`src/billing/Order.${ext}`, 'new']], []], `${id}: the other one is new`);
    }
    // the folder that was picked is itself one of the packages: only its name tells
    const text = 'export class Order {\n}\n';
    const picked = sync(doc, [{ path: 'order.ts', text }, { path: 'billing/order.ts', text }], 'typescript', { folder: 'shop' });
    assert.deepEqual([picked.notes, picked.files.map((f) => /ship|bill/.exec(f.after)?.[0])], [[], ['ship', 'bill']]);
    // Java and C# say the package; a namesake elsewhere is not taken for it
    const java = sync(doc, [{ path: 'legacy/Order.java', text: 'package legacy;\n\npublic class Order {\n}\n' }], 'java');
    assert.deepEqual([java.files.map((f) => f.status), codes(java)], [['same'], ['ambiguous']]);
});

test('folders: one type of the model and several of its name in the code', () => {
    const doc = model([cls('a', 'Order', { operations: [op('ship', [], { visibility: '+' })] })]);
    const text = 'public class Order {\n}\n';
    const twice = sync(doc, [{ path: 'a/Order.java', text: `package a;\n\n${text}` }, { path: 'b/Order.java', text: `package b;\n\n${text}` }], 'java');
    assert.deepEqual([twice.files.map((f) => f.status), codes(twice)], [['same', 'same'], ['ambiguous']], 'no third Order either');
    const copies = sync(doc, [{ path: 'main/Order.java', text }, { path: 'copy/Order.java', text }], 'java');
    assert.deepEqual([copies.files.map((f) => f.status), codes(copies)], [['same', 'same'], ['ambiguous']]);
});

test('folders: a new type goes to its package without repeating a folder', () => {
    const doc = model([cls('a', 'Order'), cls('b', 'Customer'), cls('c', 'Invoice'), pkg('p', 'shop', ['a', 'b']), pkg('q', 'shop.billing', ['c'])]);
    const place = (id, files) => created(sync(doc, files, id));
    const ts = 'export class Customer {\n}\n';
    assert.deepEqual(place('typescript', [{ path: 'src/shop/customer.ts', text: ts }]), ['src/shop/Order.ts', 'src/shop/billing/Invoice.ts']);
    assert.deepEqual(place('typescript', [{ path: 'customer.ts', text: ts }]), ['Order.ts', 'billing/Invoice.ts'], 'the folder that was picked is the package');
    assert.deepEqual(place('typescript', [{ path: 'shop/other.ts', text: 'export const x = 1;\n' }]), ['shop/Order.ts', 'shop/Customer.ts', 'shop/billing/Invoice.ts']);
    assert.deepEqual(place('javascript', [{ path: 'src/shop/lib.js', text: 'export class Helper {\n}\n' }]), ['src/shop/Order.js', 'src/shop/Customer.js', 'src/shop/billing/Invoice.js']);
    // the folder that was picked can itself be the package; nothing in it says so, but its name does
    const inside = (files) => created(sync(doc, files, 'typescript', { folder: 'shop' }));
    assert.deepEqual(inside([{ path: 'helper.ts', text: 'export class Helper {\n}\n' }]), ['Order.ts', 'Customer.ts', 'billing/Invoice.ts']);
    assert.deepEqual(inside([]), ['Order.ts', 'Customer.ts', 'billing/Invoice.ts']);
    assert.deepEqual(inside([{ path: 'src/helper.ts', text: 'export class Helper {\n}\n' }]), ['Order.ts', 'Customer.ts', 'billing/Invoice.ts'].map((p) => `src/shop/${p}`));
    // folders that hold no class yet still say where the package is
    assert.deepEqual(place('typescript', [{ path: 'app/shop/index.ts', text: "export * from './rope';\n" }]), ['app/shop/Order.ts', 'app/shop/Customer.ts', 'app/shop/billing/Invoice.ts']);
    assert.deepEqual(place('java', [{ path: 'src/shop/Customer.java', text: 'package shop;\n\npublic class Customer {\n}\n' }]), ['src/shop/Order.java', 'src/shop/billing/Invoice.java']);
    assert.deepEqual(place('csharp', [{ path: 'Model/Customer.cs', text: 'namespace shop;\n\npublic class Customer\n{\n}\n' }]), ['Model/Order.cs', 'Model/billing/Invoice.cs']);
});

/* ───────────────────────── 10. imports ───────────────────────── */

test('imports: a new superclass and the source of a new value are imported in JavaScript', () => {
    const doc = model([
        cls('t', 'Tug', { attributes: [{ name: 'state', type: 'State', default: 'State.IDLE', visibility: '+', isStatic: true }] }), cls('v', 'Vessel'),
        { id: 's', kind: 'enumeration', name: 'State', literals: ['IDLE'] },
    ], [extend('t', 'v')]);
    const vessel = 'export class Vessel {\n}\n';
    const state = "export const State = Object.freeze({\n  IDLE: 'IDLE',\n});\n";
    const plan = (tug, extra = {}) => sync(doc, [{ path: 'src/tug.js', text: tug }, { path: 'src/base/vessel.js', text: extra.vessel ?? vessel }, { path: 'src/state.js', text: extra.state ?? state }], 'javascript');
    const good = plan('// a tug\nexport class Tug {\n}\n');
    assert.equal(good.files[0].after, "import { State } from './state.js';\nimport { Vessel } from './base/vessel.js';\n\n// a tug\nexport class Tug extends Vessel {\n  /** @type {State} */\n  static state = State.IDLE;\n}\n");
    assert.deepEqual(good.notes, []);
    // the file has them: nothing is imported twice
    const known = plan("import {\n  Vessel, // the base\n} from './base/vessel.js'\nimport { State as State } from './state.js'\n\nexport class Tug {\n}\n");
    assert.equal(known.files[0].after.match(/import/g).length, 2);
    // the way the file imports: without extensions, a default export, a renamed one
    const styled = plan("import { rope } from './rope'\nexport class Tug {\n}\n", { vessel: 'export default class Vessel {\n}\n', state: "const State = Object.freeze({\n  IDLE: 'IDLE',\n});\nexport { State as Conditions };\n" });
    assert.match(styled.files[0].after, /^import \{ rope \} from '\.\/rope'\nimport \{ Conditions as State \} from '\.\/state';\nimport Vessel from '\.\/base\/vessel';\n/);
    // CommonJS, no export, only a type import: the class would not load, so it is not made to extend anything
    for (const [tug, extra] of [
        ["const x = require('./x');\nclass Tug {\n}\nmodule.exports = { Tug };\n", {}],
        ['export class Tug {\n}\n', { vessel: 'class Vessel {\n}\nmodule.exports = Vessel;\n', state: "const State = Object.freeze({\n  IDLE: 'IDLE',\n});\n" }],
        ['export class Tug {\n}\n', { vessel: 'class Vessel {\n}\n', state: "const State = Object.freeze({\n  IDLE: 'IDLE',\n});\n" }],
    ]) {
        const result = plan(tug, extra);
        assert.equal(result.files[0].after, tug);
        assert.deepEqual(result.notes.map((n) => [n.code, n.name, n.detail]), [['import-value', 'Tug.state', 'State'], ['import-value', 'Tug', 'Vessel']]);
    }
});

test('imports: TypeScript — types too; a type that cannot be imported is named', () => {
    const doc = model([cls('t', 'Tug', { attributes: [{ name: 'home', type: 'Berth', visibility: '-' }] }), cls('b', 'Berth')]);
    const plan = (berthText, tug = 'export class Tug {\n}\n') => sync(doc, [{ path: 'tug.ts', text: tug }, { path: 'berth.ts', text: berthText }], 'typescript');
    assert.match(plan('export class Berth {}\n').files[0].after, /^import \{ Berth \} from '\.\/berth';\n/);
    const kept = plan('class Berth {}\nexport const x = 1;\n');
    assert.deepEqual([kept.files[0].after, kept.notes], ['export class Tug {\n  private home: Berth;\n}\n', [{ code: 'import', name: 'Tug.home', detail: 'Berth', file: 'tug.ts' }]]);
    assert.match(plan('export class Berth {}\n', "import { rope } from './rope.js';\nexport class Tug {\n}\n").files[0].after, /from '\.\/berth\.js';/, 'the ending the file uses');
    // what looks like an import but is none
    const comment = plan('export class Berth {}\n', "/*\nimport { Berth } from './elsewhere';\n*/\nexport class Tug {\n}\n");
    assert.match(comment.files[0].after, /^import \{ Berth \} from '\.\/berth';\n\n\/\*/);
});

test('imports: a path is a properly written string whatever the folder is called', () => {
    assert.equal(moduleLiteral("./it's/a#b?c%d\\e"), "'./it\\'s/a%23b%3Fc%25d%5Ce'");
    const doc = model([cls('t', 'Tug'), cls('v', 'Vessel')], [extend('t', 'v')]);
    for (const folder of ["it's", "a'; alert(1); '", 'a"b', 'x#1', '50%', 'what?', '$&', "$'"]) {
        for (const [id, ext] of [['javascript', 'js'], ['typescript', 'ts']]) {
            const plan = sync(doc, [{ path: `tug.${ext}`, text: 'export class Tug {\n}\n' }, { path: `${folder}/vessel.${ext}`, text: 'export class Vessel {\n}\n' }], id);
            const text = plan.files[0].after;
            const tokens = parseSource(text, { lang: language(id) }).tokens;
            assert.deepEqual(tokens.slice(0, 8).map((t) => (t.k === 'str' ? 'str' : t.v)), ['import', '{', 'Vessel', '}', 'from', 'str', ';', 'export'], `${id}: ${folder}`);
            assert.equal(decodeURIComponent(tokens[5].v.slice(1, -1).replace(/\\(.)/g, (_, ch) => ch)), `./${folder}/vessel${id === 'javascript' ? '.js' : ''}`);
            assert.ok(settled(doc, plan, id), `${id}: ${folder}`);
        }
    }
});

test('imports: a class of the project hides a library class of the same name', () => {
    const doc = model([cls('t', 'Tug', { attributes: [{ name: 'ropes', type: 'String', multiplicity: '*', visibility: '-' }], operations: [op('pull', [], { visibility: '+' })] }), pkg('p', 'port', ['t'])]);
    const java = 'package port;\n\npublic class Tug {\n}\n';
    const own = sync(doc, [{ path: 'port/Tug.java', text: java }, { path: 'port/List.java', text: 'package port;\n\npublic class List {\n}\n' }], 'java');
    assert.doesNotMatch(own.files[0].after, /java\.util\.List/);
    assert.deepEqual(own.notes, [{ code: 'hidden', name: 'Tug.ropes', detail: 'List', file: 'port/Tug.java' }]);
    assert.match(own.files[0].after, /void pull\(\)/, 'the rest is written');
    const other = sync(doc, [{ path: 'port/Tug.java', text: java.replace('\n\n', '\n\nimport java.awt.List;\n\n') }], 'java');
    assert.deepEqual([/ropes/.test(other.files[0].after), codes(other)], [false, ['hidden']], 'an import of another List hides it as well');
    const elsewhere = sync(doc, [{ path: 'port/Tug.java', text: java }, { path: 'tools/List.java', text: 'package tools;\n\npublic class List {\n}\n' }], 'java');
    assert.match(elsewhere.files[0].after, /^import java\.util\.List;$/m, 'one in another package does not');
    const cs = sync(doc, [{ path: 'Tug.cs', text: 'namespace port;\n\npublic class Tug\n{\n}\n' }, { path: 'List.cs', text: 'namespace port;\n\npublic class List\n{\n}\n' }], 'csharp');
    assert.deepEqual([/Collections/.test(cs.files[0].after), codes(cs)], [false, ['hidden']]);
});

test('imports: placed where they work — behind the last one, below #define and #!, not inside #if', () => {
    const doc = model([cls('t', 'Tug', { attributes: [{ name: 'ropes', type: 'String', multiplicity: '*', visibility: '-' }] })]);
    const cs = (head) => one(doc, 'Tug.cs', `${head}public class Tug\n{\n}\n`, 'csharp').after.split('public class')[0];
    assert.equal(cs('#define TRACE\n'), '#define TRACE\n\nusing System.Collections.Generic;\n');
    assert.equal(cs('using System;\n#if DEBUG\nusing Tools;\n#endif\n'), 'using System;\nusing System.Collections.Generic;\n#if DEBUG\nusing Tools;\n#endif\n');
    assert.equal(cs('// using System.Collections.Generic;\n'), 'using System.Collections.Generic;\n\n// using System.Collections.Generic;\n');
    assert.equal(cs('using   System.Collections . Generic ;\n'), 'using   System.Collections . Generic ;\n');
    const java = one(doc, 'Tug.java', 'import java.util.*;\n\npublic class Tug {\n}\n', 'java').after;
    assert.equal(java.match(/import/g).length, 1);
    const js = model([cls('t', 'Tug'), cls('v', 'Vessel')], [extend('t', 'v')]);
    const script = sync(js, [{ path: 'tug.js', text: '#!/usr/bin/env node\n// @ts-check\nexport class Tug {\n}\n' }, { path: 'vessel.js', text: 'export class Vessel {\n}\n' }], 'javascript').files[0].after;
    assert.ok(script.startsWith("#!/usr/bin/env node\n// @ts-check\nimport { Vessel } from './vessel.js';\n"), script);
});

/* ───────────────────────── 11. text from outside is not a pattern ───────────────────────── */

test('names with $ stay as they are', () => {
    const java = language('java');
    assert.equal(renderType('A$$B', 'many', java), 'List<A$$B>');
    assert.equal(renderType('$$1', 'many', language('typescript')), '$$1[]');
    assert.equal(mapTypeText('Set<$$>', language('csharp')), 'HashSet<$$>');
    const doc = model([cls('a', 'A', { attributes: [{ name: 'x', type: '$$Ref', multiplicity: '*', visibility: '-' }], operations: [op('$$run', ['$1:$$Ref'], { visibility: '+' })] })]);
    const files = { java: ['A.java', 'public class A {\n}\n'], csharp: ['A.cs', 'public class A\n{\n}\n'], typescript: ['a.ts', 'export class A {\n}\n'], javascript: ['a.js', 'export class A {\n}\n'] };
    for (const id of LANGUAGES) {
        const { plan, after } = one(doc, ...files[id], id);
        assert.deepEqual(created(sync(model([cls('b', '$$B'), pkg('p', '$$p', ['b'])]), [], id)), [`$$p/$$B.${id === 'csharp' ? 'cs' : files[id][0].split('.')[1]}`], id);
        assert.ok(after.includes('$$run(') && after.includes('$1') && after.includes('$$Ref'), `${id}: ${after}`);
        assert.ok(settled(doc, plan, id), id);
    }
});

test('names that every object has are names like others', () => {
    for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
        const doc = model([
            cls('a', name), cls('b', 'User', { attributes: [{ name: 'one', type: name, visibility: '-' }, { name: 'many', type: name, visibility: '-', multiplicity: '*' }], operations: [op(name === 'constructor' ? 'build' : name, [`x:${name}`], { visibility: '+' })] }),
        ], [extend('b', 'a')]);
        for (const id of LANGUAGES) {
            const plan = sync(doc, [], id);
            assert.equal(plan.files.length, 2, `${id}: ${name}`);
            assert.doesNotMatch(plan.files.map((f) => f.after).join('\n'), /native code|undefined|\[object/, `${id}: ${name}`);
            assert.ok(settled(doc, plan, id), `${id}: ${name}`);
        }
    }
});

test('no replacement string in the code converters is made of text from outside', () => {
    // String.replace reads `$&`, `$1`, `$$` in a replacement string; whatever is not a constant goes in through a function
    const folder = path.join(root, 'src/frontend/uml/code');
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.js')).map((file) => file.slice(0, -3))) {
        const source = readFileSync(path.join(folder, `${name}.js`), 'utf8');
        const uses = [...source.matchAll(/\.replace(?:All)?\((?:\/(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*|'[^']*'),\s*(?=([^\n]+))/g)];
        assert.equal(uses.length, source.split('.replace').length - 1, `${name}.js: every use is looked at`);
        for (const replacement of uses) assert.match(replacement[1], /^('|\([\w, ]*\) =>)/, `${name}.js: ${replacement[1]}`);       // a constant or a function
    }
});

/* ───────────────────────── further places where an edit could do harm ───────────────────────── */

test('new members go where they are read: not into a comment, an #if branch or a one-line body of another member', () => {
    const doc = model([cls('a', 'A', { attributes: [{ name: 'x', type: 'int', visibility: '-' }] })]);
    const cases = [
        ['java', 'A.java', 'public class A { int y; }\n', 'public class A { int y; \n\n    private int x;\n}\n'],
        ['java', 'A.java', 'public class A {\n    int y; /* a long\n    story */\n}\n', 'public class A {\n    int y; /* a long\n    story */\n    private int x;\n}\n'],
        ['java', 'A.java', 'public class A {\n    int y; void f() {\n        g();\n    }\n}\n', 'public class A {\n    int y; void f() {\n        g();\n    }\n\n    private int x;\n}\n'],
        ['csharp', 'A.cs', 'public class A\n{\n    int z;\n#if DEBUG\n    int y;\n#endif\n}\n', 'public class A\n{\n    int z;\n    private int x;\n#if DEBUG\n    int y;\n#endif\n}\n'],
        ['csharp', 'A.cs', 'public class A\n{\n#if DEBUG\n    int y;\n#endif\n}\n', 'public class A\n{\n#if DEBUG\n    int y;\n#endif\n\n    private int x;\n}\n'],
        ['typescript', 'a.ts', 'export class A { y = 1 }\n', 'export class A { y = 1 \n\n  private x: number;\n}\n'],
    ];
    for (const [id, file, text, expected] of cases) assert.equal(one(doc, file, text, id).after, expected, id);
});

test('removing: a member that shares its line leaves the line; one across an #if stays', () => {
    const doc = model([cls('a', 'A', { attributes: [{ name: 'x', type: 'int' }] })]);
    const mirror = (file, text, id) => one(doc, file, text, id, { removeMissing: true });
    assert.equal(mirror('A.java', 'public class A {\n    int x; int y;\n    // about z\n    int z;\n}\n', 'java').after, 'public class A {\n    int x;\n}\n');
    assert.equal(mirror('A.java', 'public class A {\n    int y; int x;\n}\n', 'java').after, 'public class A {\n    int x;\n}\n');
    const split = 'public class A\n{\n    int x;\n    int y\n#if DEBUG\n    = 1;\n#else\n    = 2;\n#endif\n}\n';
    assert.equal(mirror('A.cs', split, 'csharp').after.includes('= 1;'), true);
    const overloads = 'export class A {\n  x: number;\n  f(a: string): void;\n  f(a: number): void;\n  f(a: any): void { }\n}\n';
    assert.deepEqual([mirror('a.ts', overloads, 'typescript').after, mirror('a.ts', overloads, 'typescript').codes], [overloads, ['left']], 'the implementation would be left without its signatures');
    const explicit = 'public class A : IRun\n{\n    int x;\n    void IRun.Go() { }\n}\n';
    assert.deepEqual([mirror('A.cs', explicit, 'csharp').after, mirror('A.cs', explicit, 'csharp').codes], [explicit, ['left']]);
});

test('enumerations: comments stay with their constant; constants with values of their own are not joined by a made-up one', () => {
    const doc = model([{ id: 'e', kind: 'enumeration', name: 'Tide', literals: ['LOW', 'HIGH'] }]);
    const cases = [
        ['java', 'Tide.java', 'public enum Tide {\n    LOW // ebb\n}\n', 'public enum Tide {\n    LOW, // ebb\n    HIGH\n}\n'],
        ['java', 'Tide.java', 'public enum Tide {\n    LOW, // ebb\n}\n', 'public enum Tide {\n    LOW, // ebb\n    HIGH,\n}\n'],
        ['typescript', 'tide.ts', "export enum Tide {\n  LOW = 'low',\n}\n", "export enum Tide {\n  LOW = 'low',\n  HIGH = 'HIGH',\n}\n"],
    ];
    for (const [id, file, text, expected] of cases) assert.equal(one(doc, file, text, id).after, expected);
    for (const [id, file, text] of [
        ['java', 'Tide.java', 'public enum Tide {\n    LOW(1);\n    Tide(int level) { }\n}\n'],
        ['typescript', 'tide.ts', 'export enum Tide {\n  LOW = 1 << 2,\n}\n'],
        ['javascript', 'tide.js', 'export const Tide = Object.freeze({\n  LOW: 1,\n});\n'],
    ]) assert.deepEqual([one(doc, file, text, id).after, one(doc, file, text, id).notes], [text, [{ code: 'left', name: 'Tide', detail: 'HIGH', file }]], id);
});

test('headers: a library superclass, constructor arguments of the base, super() and abstract members are respected', () => {
    const doc = model([cls('t', 'Tug'), cls('v', 'Vessel'), { id: 'i', kind: 'interface', name: 'Movable' }], [extend('t', 'v')]);
    const vessel = (id) => ({ java: { path: 'Vessel.java', text: 'public class Vessel {\n}\n' }, csharp: { path: 'Vessel.cs', text: 'public class Vessel\n{\n}\n' }, typescript: { path: 'vessel.ts', text: 'export class Vessel {\n}\n' }, javascript: { path: 'vessel.js', text: 'export class Vessel {\n}\n' } })[id];
    const cases = [
        ['java', 'Tug.java', 'public class Tug extends Thread {\n}\n', 'left'],                                  // a second superclass is not possible
        ['csharp', 'Tug.cs', 'public class Tug : Component\n{\n}\n', 'left'],
        ['typescript', 'tug.ts', 'export class Tug extends EventEmitter {\n}\n', 'left'],
        ['typescript', 'tug.ts', 'export class Tug {\n  constructor() { this.x = 1; }\n}\n', 'super-call'],          // it would throw without super()
        ['javascript', 'tug.js', 'export class Tug {\n  constructor() { }\n}\n', 'super-call'],
    ];
    const typesOnly = structuredClone(doc);
    typesOnly.model.elements = typesOnly.model.elements.filter((e) => e.kind !== 'interface');
    for (const [id, file, text, code] of cases) {
        const plan = sync(typesOnly, [{ path: file, text }, vessel(id)], id);
        assert.deepEqual([plan.files[0].after, codes(plan)], [text, [code]], `${id}: ${text}`);
    }
    const both = model([cls('t', 'Tug'), cls('v', 'Vessel'), { id: 'i', kind: 'interface', name: 'IMovable' }], [extend('t', 'v'), realize('t', 'i')]);
    const arguments_ = one(both, 'Tug.cs', 'public class Tug(int size) : Vessel(size, "x")\n{\n}\n', 'csharp');
    assert.match(arguments_.after, /public class Tug\(int size\) : Vessel\(size, "x"\), IMovable\n/);
    const stays = one(model([cls('t', 'Tug')]), 'Tug.java', 'public abstract class Tug {\n    abstract void pull();\n}\n', 'java');
    assert.deepEqual([stays.after, stays.codes], ['public abstract class Tug {\n    abstract void pull();\n}\n', ['left']], 'it has an abstract method the model does not show');
});

test('partial classes: what looks missing may be in the part that was not read', () => {
    const doc = model([cls('t', 'Tug', { operations: [op('Pull', [], { visibility: '+' }), op('Stop', [], { visibility: '+' })] })]);
    const text = 'public partial class Tug\n{\n    void Stop() { }\n}\n';
    const plan = sync(doc, [{ path: 'Tug.cs', text }], 'csharp', { unread: [{ path: 'Tug.Designer.cs', reason: 'size' }] });
    assert.equal(plan.files[0].after, text.replace('void Stop', 'public void Stop'), 'what is there is brought in line');
    assert.deepEqual(plan.notes.map((n) => [n.code, n.name]), [['unread-type', 'Tug']]);
    const doubled = sync(doc, [{ path: 'a/Tug.cs', text: text.replace('partial ', '') }, { path: 'b/Tug.cs', text: text.replace('partial ', '') }], 'csharp');
    assert.deepEqual([doubled.files.map((f) => f.status), codes(doubled)], [['same', 'same'], ['ambiguous']], 'two classes that are not partial are two classes');
});

test('nested types: only where the outer one can hold them', () => {
    const doc = model([cls('o', 'Tug'), cls('i', 'Tug.Rope')]);
    const cases = [
        ['typescript', 'tug.ts', 'class Tug {\n}\n', 'class Tug {\n}\n\nnamespace Tug {\n  export class Rope {\n  }\n}\n', []],
        ['typescript', 'tug.ts', 'export default class Tug {\n}\n', null, ['nested']],
        ['javascript', 'tug.js', 'module.exports = class Tug {\n};\n', null, ['nested']],
        ['javascript', 'tug.js', 'export default class {\n}\n', null, ['nested']],
    ];
    for (const [id, file, text, expected, notes] of cases) {
        const result = one(doc, file, text, id);
        assert.deepEqual([result.after, result.codes, created(result.plan)], [expected ?? text, notes, []], `${id}: ${text}`);
    }
});

test('members the reader takes from elsewhere are not edited: shared declarators, this.x, accessors, parameter properties', () => {
    const attribute = (extra) => model([cls('a', 'A', { attributes: [{ name: 'x', type: 'String', visibility: '-', ...extra }] })]);
    const cases = [
        ['java', 'A.java', 'public class A {\n    private int x, y;\n}\n', {}],
        ['java', 'A.java', 'public class A {\n    private int x[];\n}\n', {}],
        ['java', 'A.java', 'public class A {\n    private int /* inches */ x;\n}\n', {}, true],
        ['javascript', 'a.js', 'export class A {\n  constructor() { this.x = 1; }\n}\n', { isStatic: true }],
        ['typescript', 'a.ts', 'export class A {\n  constructor(private x: number) { }\n}\n', {}],
        ['typescript', 'a.ts', 'export class A {\n  get x(): number { return 1; }\n  set x(v: number) { }\n}\n', {}],
        ['typescript', 'a.ts', 'export class A {\n  #x: string;\n}\n', { visibility: '+' }],
    ];
    for (const [id, file, text, extra, changes] of cases) {
        const result = one(attribute(extra), file, text, id);
        if (changes) assert.equal(result.after, text.replace('int', 'String'));
        else assert.deepEqual([result.after, result.codes], [text, ['left']], `${id}: ${text}`);
    }
});

/* ───────────────────────── the notes ───────────────────────── */

test('every note code that the planner uses is in the list the interface has texts for', () => {
    const used = new Set();
    for (const name of ['sync', 'type-edit', 'match', 'params-edit']) {
        const source = readFileSync(path.join(root, `src/frontend/uml/code/${name}.js`), 'utf8');
        for (const pattern of [/\bcode: '([a-z-]+)'/g, /\bnote\('([a-z-]+)'/g, /\brefuse\('([a-z-]+)'/g, /'([a-z-]+)' : 'left', name\)/g]) for (const m of source.matchAll(pattern)) used.add(m[1]);
    }
    assert.deepEqual([...used].filter((code) => !NOTE_CODES.includes(code)), []);
    assert.deepEqual(NOTE_CODES.filter((code) => !used.has(code)), []);
});
