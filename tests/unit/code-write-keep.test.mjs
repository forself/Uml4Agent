// Writing back what was just imported changes nothing, also with "delete members the model does not have"; what cannot be
// matched, read or changed for certain stays and is named with the reason. All sources are made up for these tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { planSync } from '../../src/frontend/uml/code/sync.js';
import { importCode } from '../../src/frontend/uml/code/to-uml.js';
import { unifiedDiff, diffLines, diffStat } from '../../src/frontend/uml/code/diff.js';
import { tokenize } from '../../src/frontend/uml/code/tokenizer.js';
import { unbalancedAt } from '../../src/frontend/uml/code/source-scan.js';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { root, rules, defaults, notation } from './helpers.mjs';
import { language, readSpecs, definitions } from './code-helpers.mjs';

/* ───────────────────────── helpers ───────────────────────── */

const FILE = { java: 'Crane.java', csharp: 'Crane.cs', typescript: 'crane.ts', javascript: 'crane.js' };
const filesOf = (id, text) => (typeof text === 'string' ? [{ path: FILE[id], text }] : text);

function imported(id, source, change = null, associations = true) {
    const doc = createEmptyDocument({});
    importCode(doc, 'd_1', readSpecs(filesOf(id, source), language(id)).specs, { lang: language(id), rules, defaults, notation, associations });
    change?.(doc);
    return doc;
}
const model = (...elements) => { const doc = createEmptyDocument({}); doc.model.elements = elements; return doc; };
const cls = (name, extra = {}) => ({ id: name.toLowerCase(), kind: 'class', name, ...extra });
const type = (doc, name) => doc.model.elements.find((e) => e.name === name);
const attribute = (doc, owner, name) => type(doc, owner).attributes.find((a) => a.name === name);
const operation = (doc, owner, name) => type(doc, owner).operations.find((o) => o.name === name);
const without = (doc, owner, list, ...names) => { type(doc, owner)[list] = type(doc, owner)[list].filter((m) => !names.includes(m.name)); };

/** What a run changes and says: { plan, lines: the changed lines, notes: ['code(reason) name'], after(path) }. */
function run(id, source, doc, { mirror = false, ...rest } = {}) {
    const files = filesOf(id, source);
    const options = { lang: language(id), removeMissing: mirror, ...rest };
    const plan = planSync(doc, files, options);
    const lines = plan.files.filter((f) => f.status !== 'same')
        .flatMap((f) => (f.status === 'new' ? [`new ${f.path}`] : unifiedDiff(f.before, f.after, 0).split('\n').filter((line) => /^[-+] /.test(line)).map((line) => line[0] + line.slice(2).trim())))
        .filter((line) => line.length > 1);
    const again = planSync(doc, plan.files.map((f) => ({ path: f.path, text: f.after })), options);
    assert.ok(again.files.every((f) => f.status === 'same'), 'a second run finds nothing left to do');
    return { plan, lines, notes: plan.notes.map((n) => `${n.code}${n.reason ? `(${n.reason})` : ''} ${n.name}`), after: (name) => plan.files.find((f) => f.path === (name || files[0].path)).after };
}

/** Import and write back: nothing changes and nothing is said, in both modes. */
function agrees(id, source, message, { associations = true } = {}) {
    const doc = imported(id, source, null, associations);
    for (const mirror of [false, true]) {
        const { lines, notes } = run(id, source, doc, { mirror });
        assert.deepEqual([lines, notes], [[], []], `${message} (${id}${mirror ? ', mirror' : ''}${associations ? '' : ', without associations'})`);
    }
    return doc;
}

/* ───────────────────────── fields that became associations ───────────────────────── */

test('unchanged model: a field that is an association in the diagram keeps final, readonly and its type arguments', () => {
    const sources = {
        java: [
            { path: 'Hook.java', text: 'public class Hook<T> {\n}\n' },
            { path: 'Crane.java', text: 'import java.util.List;\nimport java.util.Map;\n\npublic class Crane {\n    private final Hook<String> hook = new Hook<>();\n    protected static final List<Hook<String>> spares = List.of();\n    private Map<String, Hook<Long>> byName;\n}\n' },
        ],
        csharp: [
            { path: 'Hook.cs', text: 'public class Hook<T>\n{\n}\n' },
            { path: 'Crane.cs', text: 'using System.Collections.Generic;\n\npublic class Crane\n{\n    private readonly Hook<string> hook = new Hook<string>();\n    private static readonly List<Hook<string>> spares = new();\n    public IReadOnlyList<Hook<string>> Spares => spares;\n    public Hook<long> First { get; }\n    public required Hook<int> Last { get; init; }\n    private Dictionary<string, Hook<long>> byName;\n}\n' },
        ],
        typescript: 'export class Hook<T> {\n  item?: T;\n}\n\nexport class Crane {\n  private readonly hook: Hook<string> = new Hook<string>();\n  readonly spares = new Map<string, Hook<string>>();\n  other!: Hook<number>[];\n}\n',
        javascript: 'export class Hook {\n}\n\nexport class Crane {\n  /** @type {Hook} */\n  hook = new Hook();\n  /** @type {Array<Hook>} */\n  spares = [];\n}\n',
    };
    for (const [id, source] of Object.entries(sources)) {
        const doc = agrees(id, source, 'associations');
        assert.ok(doc.model.relations.some((r) => /association|aggregation|composition/.test(r.kind)), `${id}: a field is an association`);
        agrees(id, source, 'associations', { associations: false });
    }
    // what does change is changed, and the rest of the declaration stays
    const doc = imported('java', sources.java);
    const end = doc.model.relations.flatMap((r) => [r.sourceEnd, r.targetEnd]).find((e) => e?.role === 'hook' || e?.name === 'hook');
    end.visibility = '+';
    assert.deepEqual(run('java', sources.java, doc).lines, ['-private final Hook<String> hook = new Hook<>();', '+public final Hook<String> hook = new Hook<>();']);
});

/* ───────────────────────── a type in several parts ───────────────────────── */

const PARTS = [
    { path: 'Crane.cs', text: 'public partial class Crane\n{\n    partial void Moved(int metres);\n    public void Move(int metres) { Moved(metres); }\n    public void Load(int crates) { Count = crates; }\n    public int Count { get; private set; }\n}\n' },
    { path: 'Crane.Hooks.cs', text: 'public partial class Crane\n{\n    partial void Moved(int metres)\n    {\n        Count += metres;\n    }\n    public void Load(string label) { Count = label.Length; }\n}\n' },
];

test('unchanged model: partial methods and overloads spread over the parts of a type stay', () => {
    for (const files of [PARTS, [...PARTS].reverse()]) {
        const doc = agrees('csharp', files, 'partial class');
        assert.deepEqual(type(doc, 'Crane').operations.map((o) => o.name).sort(), ['Load', 'Load', 'Move', 'Moved'], 'a partial method is one operation, two overloads are two');
    }
    const doc = agrees('typescript', 'export interface Crane {\n  load(crates: number): void;\n}\nexport interface Crane {\n  load(label: string): void;\n  lift(): void;\n}\n', 'merged interface');
    assert.equal(type(doc, 'Crane').operations.length, 3);
    // a model that an earlier version imported holds the two halves of a partial method as two operations
    const old = imported('csharp', PARTS, (d) => type(d, 'Crane').operations.push(structuredClone(operation(d, 'Crane', 'Moved'))));
    for (const mirror of [false, true]) assert.deepEqual(run('csharp', PARTS, old, { mirror }).lines, []);
});

test('partial methods: both halves change together and go together, or not at all', () => {
    const wider = imported('csharp', PARTS, (d) => { operation(d, 'Crane', 'Moved').params[0].type = 'long'; });
    for (const mirror of [false, true]) {
        const { lines, notes } = run('csharp', PARTS, wider, { mirror });
        assert.deepEqual([lines, notes], [['-partial void Moved(int metres);', '+partial void Moved(long metres);', '-partial void Moved(int metres)', '+partial void Moved(long metres)'], []]);
    }
    const gone = imported('csharp', PARTS, (d) => without(d, 'Crane', 'operations', 'Moved'));
    assert.deepEqual(run('csharp', PARTS, gone).lines, []);
    const { after, lines } = run('csharp', PARTS, gone, { mirror: true });
    assert.ok(!after('Crane.cs').includes('partial void') && !after('Crane.Hooks.cs').includes('partial void'), 'no half is left behind');
    assert.equal(lines.filter((line) => line.startsWith('+')).length, 0);
    // one half alone: the other may be in a file nobody read
    const half = [PARTS[1]];
    const alone = run('csharp', half, imported('csharp', half, (d) => without(d, 'Crane', 'operations', 'Moved')), { mirror: true });
    assert.deepEqual([alone.lines, alone.notes], [[], ['left(partial) Crane.Moved']]);
});

/* ───────────────────────── literals ───────────────────────── */

/** Types whose second member would be swallowed if the literals in the first and the third were read wrongly. */
const LITERALS = [
    ['javascript', "export class Crane {\n  one(s) { return `<i t=\"${s.replace(/\"/g, '&quot;')}\">`; }\n  middle() { return 'keep'; }\n  two(s) { return `<b>${s}</b>`; }\n  last() { return 1; }\n}\n"],
    ['typescript', "export class Crane {\n  one(s: string) { return `'${s.replace(/'/g, '')}'`; }\n  middle() { return 'keep'; }\n  two(s: string) { return `'${s.replace(/'/g, '')}'`; }\n  last() { return 1; }\n}\n"],
    ['javascript', 'export class Crane {\n  one(a, s) { if (a) /{/.test(s); }\n  middle() { return 2; }\n  two(a, s) { while (a) /}/.test(s); }\n  last() { return 1; }\n}\n'],
    ['javascript', 'export class Crane {\n  one(a, g) { return a++ / 2 / g; }\n  middle() { return `${`}${1}`}`; }\n  two(a) { return a[0] / 2 + "/{"; }\n  last() { return 1; }\n}\n'],
    ['csharp', 'public class Crane\n{\n    string one = @"""x"" y";\n    public void Middle() { System.Console.WriteLine("keep"); }\n    string two = @"""z"" {";\n    public void Last() { }\n}\n'],
    ['csharp', 'public class Crane\n{\n    string one = """\n        say ""hello"" {\n        """;\n    public void Middle() { }\n    string two = $$"""a {{{one}}} } """;\n    public void Last() { }\n}\n'],
    ['java', 'public class Crane {\n    String one = """\n        say \\"""{\\""" now\n        """;\n    void middle() { }\n    String two = """\n        say \\"""}\\""" now\n        """;\n    void last() { }\n}\n'],
];

test('literals: what is behind a regular expression, a template hole or a long string is read', () => {
    for (const [id, text] of LITERALS) {
        assert.equal(unbalancedAt(tokenize(text, id), text), -1, text);
        const doc = agrees(id, text, 'literals');
        const { attributes = [], operations = [] } = type(doc, 'Crane');
        assert.equal(attributes.length + operations.length, 4, `${id}: all four members\n${text}`);
        // taking the first one out takes out that one
        const less = imported(id, text, (d) => { for (const list of ['attributes', 'operations']) if (type(d, 'Crane')[list]) without(d, 'Crane', list, 'one'); });
        const { after, lines } = run(id, text, less, { mirror: true });
        assert.ok(/middle/i.test(after()) && /last/i.test(after()) && /\btwo\b/.test(after()) && !/\bone(\(| = )/.test(after()), after());
        assert.ok(lines.length > 0 && lines.every((line) => line.startsWith('-')), 'only lines that go');
    }
});

test('removing: a member that seems to hold others is not deleted', () => {
    // one brace too many and one too few: balanced as a whole, but the next member looks like a part of `lift`
    const text = 'public class Crane {\n    void lift() {\n        if (ready) {\n    }\n\n    public void drop() {\n        stop();\n    }\n    }\n\n    void last() { }\n}\n';
    const { lines, notes } = run('java', text, model(cls('Crane', { operations: [{ name: 'last', params: [], visibility: '~' }] })), { mirror: true });
    assert.deepEqual([lines, notes], [[], ['left(swallowed) Crane.lift']]);
});

/* ───────────────────────── names that are no identifiers ───────────────────────── */

test('members whose names are strings or numbers are recognised: not deleted, not written a second time, not renamed', () => {
    const sources = {
        javascript: "export const signs = Object.freeze({ 'to-port': 'a', 'to-starboard': 'b' });\n\nexport class Crane {\n  'lift-all'(node) { return node.type; }\n  404() { return 1; }\n  'load-type' = 'x';\n  [Symbol.iterator]() { return 3; }\n  plain() { }\n}\n",
        typescript: "export enum Signal { 'to-port' = 'p', Stop = 's' }\n\nexport interface Head {\n  'load-type': string;\n  'x-many'?: number;\n}\n\nexport class Crane {\n  'lift-all'(node: string): string { return node; }\n  404(): number { return 1; }\n  'load-type': string = 'x';\n  plain(): void { }\n}\n",
        java: 'public class Crane {\n    private int höhe;\n    public void 上げる(int größe) { }\n    int $cost;\n}\n',
        csharp: 'public class Crane\n{\n    private int höhe;\n    public void 上げる(int größe) { }\n    public string @event;\n}\n',
    };
    for (const [id, source] of Object.entries(sources)) agrees(id, source, 'unusual names');
    // a change next to them leaves them as they are; one of them that the model lost goes, and only that one
    const ts = sources.typescript;
    const more = imported('typescript', ts, (d) => type(d, 'Crane').operations.push({ name: 'fresh', params: [], visibility: '+' }));
    for (const mirror of [false, true]) assert.deepEqual(run('typescript', ts, more, { mirror }).lines, ['+fresh(): void {', "+throw new Error('Not implemented');", '+}']);
    const less = imported('typescript', ts, (d) => { type(d, 'Crane').operations = type(d, 'Crane').operations.filter((o) => !/^lift/.test(o.name)); });
    assert.deepEqual(run('typescript', ts, less, { mirror: true }).lines, ["-'lift-all'(node: string): string { return node; }"]);
});

/* ───────────────────────── overloads that are equally exact ───────────────────────── */

test('removing: which of several equally good overloads is meant is not guessed', () => {
    const cases = [
        ['csharp', 'public class Crane\n{\n    public void Run() { A(); }\n    public void Run<T>() { B(); }\n}\n', { name: 'Run', params: [], visibility: '+' }],
        ['java', 'public class Crane {\n    public void put(java.util.Date at) { a(); }\n    public void put(java.sql.Date at) { b(); }\n}\n', { name: 'put', params: [{ name: 'at', type: 'Date' }], visibility: '+' }],
        ['csharp', 'public class Crane\n{\n#if FAST\n    public void Run() { A(); }\n#else\n    public void Run() { B(); }\n#endif\n}\n', { name: 'Run', params: [], visibility: '+' }],
    ];
    for (const [id, text, one] of cases) {
        const { lines, notes } = run(id, text, model(cls('Crane', { operations: [one] })), { mirror: true });
        assert.deepEqual([lines, notes.map((n) => n.split(' ')[0])], [[], ['overload']], text);
        assert.deepEqual(run(id, text, model(cls('Crane', { operations: [one] }))).lines, [], 'and without removing there is nothing to do');
    }
    for (const [id, text] of cases.slice(1, 2)) agrees(id, text, 'both are in the model');
    // where the model names the packages, a change goes to the one it names, whatever their order
    const [, text] = cases[1];
    const put = (name, visibility) => ({ name: 'put', params: [{ name: 'at', type: name }], visibility });
    const doc = model(cls('Crane', { operations: [put('java.sql.Date', '-'), put('java.util.Date', '+')] }));
    for (const mirror of [false, true]) assert.deepEqual(run('java', text, doc, { mirror }).lines, ['-public void put(java.sql.Date at) { b(); }', '+private void put(java.sql.Date at) { b(); }']);
});

/* ───────────────────────── files that cannot be read as they are ───────────────────────── */

test('a file whose brackets do not match is left alone; the note says where it goes wrong', () => {
    const text = 'export class Crane {\n  lift(): void { }\n  drop(): void { if (x) { }\n  last(): void { }\n}\n';
    const doc = model(cls('Crane', { operations: [{ name: 'fresh', params: [], visibility: '+' }] }));
    const { plan, lines } = run('typescript', text, doc);
    assert.deepEqual([lines, plan.notes], [[], [{ code: 'unread-type', name: 'Crane', detail: 'crane.ts', reason: 'brackets', line: 3 }]]);
    const lineAt = (source) => { const at = unbalancedAt(tokenize(source, 'typescript'), source); return at < 0 ? 0 : source.slice(0, at).split('\n').length; };
    assert.equal(lineAt('class A {\n  f() { }\n}\n'), 0);
    assert.equal(lineAt('class A {\n  f() { ] }\n}\n'), 2, 'a closing bracket of another kind');
    assert.equal(lineAt('class A {\n}\n}\n'), 3, 'one too many');
    assert.equal(lineAt('class A {\n  f() { }\n  a = `x\n}\nclass B { }\n'), 3, 'a text that does not end');
});

test('C#: attributes of the assembly in front of a namespace do not hide the types in it', () => {
    const text = 'using System;\n[assembly: CLSCompliant(false)]\n[assembly: System.Reflection.AssemblyMetadata("a", "b { ")]\n[module: Quiet]\n\nnamespace Port\n{\n    [Heavy]\n    public class Crane { public void Lift() { } }\n}\n';
    agrees('csharp', text, 'assembly attributes');
    const doc = imported('csharp', text, (d) => { operation(d, 'Crane', 'Lift').visibility = '-'; });
    assert.deepEqual(run('csharp', text, doc).lines, ['-public class Crane { public void Lift() { } }', '+public class Crane { private void Lift() { } }']);
});

test('JavaScript: a class that is assigned to an export or a property is not planned a second time', () => {
    const doc = model(cls('Crane', { operations: [{ name: 'lift', params: [], visibility: '+' }, { name: 'drop', params: [], visibility: '+' }] }));
    for (const text of [
        'exports.Crane = class {\n  lift() { return 1; }\n};\n', 'module.exports.Crane = class extends Base {\n  lift() { return 1; }\n};\n', 'module.exports = {\n  Crane: class { lift() { return 1; } },\n};\n',
        'Port.Machines.Crane = class extends Port.Base { lift() { return 1; } };\n', 'let Crane;\nCrane = class { lift() { return 1; } };\n', 'exports.Crane = function () { };\nexports.Crane.prototype.lift = function () { };\n',
    ]) {
        const { plan, lines } = run('javascript', [{ path: 'machines.js', text }], doc);
        assert.deepEqual([lines, plan.notes], [[], [{ code: 'unread-type', name: 'Crane', detail: 'machines.js', reason: 'place' }]], text);
    }
    // the same name where nothing is declared
    const other = run('javascript', [{ path: 'machines.js', text: "const a = { kind: Crane };\nif (a.kind === Crane) { load(Crane); }\n" }], doc);
    assert.deepEqual(other.lines, ['new Crane.js']);
});

/* ───────────────────────── using in C# ───────────────────────── */

test('C#: using declarations in top-level code are no imports, and an import counts in its own namespace only', () => {
    const program = 'using System.IO;\nusing var reader = new StringReader("a");\nusing (var other = new StringReader("b")) { }\n\npublic class Crane\n{\n}\n';
    const added = imported('csharp', program, (d) => { type(d, 'Crane').operations = [{ name: 'Lift', params: [{ name: 'names', type: 'List<string>' }], visibility: '+' }]; });
    const { lines, after } = run('csharp', program, added);
    assert.match(after(), /^using System\.IO;\nusing System;\nusing System\.Collections\.Generic;\nusing var reader/, after());
    assert.ok(!lines.some((line) => line.startsWith('-') && line !== '-}'), 'nothing else moves');
    const two = 'namespace One\n{\n    using System.Collections.Generic;\n    public class Hook { public List<string> Names; }\n}\nnamespace Two\n{\n    public class Crane\n    {\n    }\n}\n';
    const doc = imported('csharp', two, (d) => { type(d, 'Crane').attributes = [{ name: 'Names', type: 'List<string>', visibility: '+' }]; });
    assert.match(run('csharp', two, doc).after(), /^using System\.Collections\.Generic;\n/, 'the one inside One does not reach Two');
});

/* ───────────────────────── order of parameters ───────────────────────── */

test('a required parameter behind an optional one: rewritten where the language can say it, else left alone', () => {
    const lift = (params) => model(cls('Crane', { operations: [{ name: 'lift', params, visibility: '+' }] }));
    const ts = 'export class Crane {\n  lift(load: number, note?: string): void { }\n}\n';
    const both = lift([{ name: 'load', type: 'number' }, { name: 'note', type: 'string', multiplicity: '0..1' }, { name: 'speed', type: 'number' }]);
    assert.deepEqual(run('typescript', ts, both).lines.slice(-1), ['+lift(load: number, note: string | undefined, speed: number): void { }']);
    const cs = 'public class Crane\n{\n    public void lift(int load, string note = "none") { }\n}\n';
    const { lines, notes } = run('csharp', cs, lift([{ name: 'load', type: 'int' }, { name: 'note', type: 'string' }, { name: 'speed', type: 'int' }]));
    assert.deepEqual([lines, notes], [[], ['params(optional-first) Crane.lift']]);
});

/* ───────────────────────── records ───────────────────────── */

test('C# records: ordinary members go into the body, which is made when there is none', () => {
    const open = 'public record Crane(int Load)\n{\n    public int Count { get; set; }\n}\n';
    const more = imported('csharp', open, (d) => {
        type(d, 'Crane').operations = [{ name: 'Lift', params: [], visibility: '+' }];
        type(d, 'Crane').attributes.push({ name: 'Note', type: 'string', visibility: '+' });
    });
    const opened = run('csharp', open, more);
    assert.match(opened.after(), /\npublic record Crane\(int Load\)\n\{\n    public int Count \{ get; set; \}\n    public string Note[^]*\n\n    public void Lift\(\)\n    \{\n[^]*\n    \}\n\}\n$/);
    assert.deepEqual(opened.notes, []);
    const closed = 'public record Crane(int Load);\n';
    const operations = imported('csharp', closed, (d) => { type(d, 'Crane').operations = [{ name: 'Lift', params: [], visibility: '+' }]; });
    assert.match(run('csharp', closed, operations).after(), /public record Crane\(int Load\)\n\{\n    public void Lift\(\)\n    \{\n[^]*\n    \}\n\}\n$/);
    agrees('csharp', closed, 'record');
    agrees('csharp', open, 'record');
});

/* ───────────────────────── single changes that would not compile ───────────────────────── */

test('a change the language does not allow there is left out, with the reason', () => {
    const cases = [
        ['typescript', 'export const Crane = class {\n  lift(): void { }\n};\n', (d) => { type(d, 'Crane').isAbstract = true; }, 'left(class-expression) Crane'],
        ['java', 'public class Crane {\n    private int turns;\n    public Crane() { turns = 1; }\n}\n', (d) => { attribute(d, 'Crane', 'turns').isReadOnly = true; }, 'left(no-value) Crane.turns'],
        ['java', 'public class Crane {\n    private int turns = 0;\n    public void lift() { turns += 1; }\n}\n', (d) => { attribute(d, 'Crane', 'turns').isReadOnly = true; }, 'left(reassigned) Crane.turns'],
        ['typescript', 'export class Crane {\n  async lift(): Promise<number> { return 1; }\n}\n', (d) => { operation(d, 'Crane', 'lift').returnType = 'string'; }, 'left(async) Crane.lift'],
        ['csharp', 'using System.Threading.Tasks;\n\npublic class Crane\n{\n    public async Task<int> Lift() { return 1; }\n}\n', (d) => { operation(d, 'Crane', 'Lift').returnType = 'string'; }, 'left(async) Crane.Lift'],
    ];
    for (const [id, text, change, note] of cases) {
        const { lines, notes } = run(id, text, imported(id, text, change));
        assert.deepEqual([lines, notes], [[], [note]], text);
    }
    // a property that becomes private: the word at its set would say more than the property itself
    const text = 'public class Crane\n{\n    public int Load { get; private set; }\n}\n';
    const doc = imported('csharp', text, (d) => { attribute(d, 'Crane', 'Load').visibility = '-'; });
    assert.deepEqual(run('csharp', text, doc).lines, ['-public int Load { get; private set; }', '+private int Load { get; set; }']);
    const final = 'public class Crane {\n    private int force = 3;\n}\n';
    assert.deepEqual(run('java', final, imported('java', final, (d) => { attribute(d, 'Crane', 'force').isReadOnly = true; })).lines, ['-private int force = 3;', '+private final int force = 3;']);
});

/* ───────────────────────── enumerations ───────────────────────── */

test('C# enumerations: a new constant only where its value follows from the others', () => {
    const add = (text) => run('csharp', text, imported('csharp', text, (d) => type(d, 'Crane').literals.push('Fresh')));
    for (const text of ['public enum Crane { Idle, Lift }\n', 'public enum Crane { Idle = 1, Lift = 2, Drop }\n', 'public enum Crane { Idle = 0, Lift }\n']) {
        const { after, notes } = add(text);
        assert.deepEqual([after(), notes], [text.replace(' }', ', Fresh }'), []]);
    }
    for (const text of ['public enum Crane { Idle = 1, Lift = 2, Drop = 4 }\n', '[System.Flags]\npublic enum Crane { Idle, Lift }\n', 'public enum Crane { Idle = 10, Lift = 20 }\n']) {
        const { lines, notes } = add(text);
        assert.deepEqual([lines, notes], [[], ['left(value) Crane']], text);
    }
});

/* ───────────────────────── nothing done, but said ───────────────────────── */

test('removing: what stays although the model does not have it is named with the reason', () => {
    const cases = [
        ['java', 'public class Crane {\n    int a, b;\n}\n', (d) => without(d, 'Crane', 'attributes', 'b'), 'left(shared) Crane.b'],
        ['javascript', 'export class Crane {\n  constructor() { this.a = 1; this.b = 2; }\n}\n', (d) => without(d, 'Crane', 'attributes', 'b'), 'left(constructor-field) Crane.b'],
        ['java', 'public class Crane {\n    public Crane(int load) { }\n    public void lift() { }\n}\n', (d) => without(d, 'Crane', 'operations', 'Crane'), 'left(constructor) Crane.Crane'],
        ['java', 'public enum Crane { IDLE, LIFT }\n', (d) => { type(d, 'Crane').literals = ['IDLE']; }, 'left(constant) Crane'],
        ['csharp', 'public class Crane\n{\n    void IDisposable.Dispose() { }\n    public void Lift() { }\n}\n', (d) => { type(d, 'Crane').operations = type(d, 'Crane').operations.filter((o) => o.name === 'Lift'); }, 'left(explicit) Crane.Dispose'],
        ['csharp', 'public class Crane\n{\n    public void Lift()\n    {\n#if FAST\n        A();\n#endif\n    }\n    public void Drop() { }\n}\n', (d) => without(d, 'Crane', 'operations', 'Lift'), 'left(directive) Crane.Lift'],
    ];
    for (const [id, text, change, note] of cases) {
        const { lines, notes } = run(id, text, imported(id, text, change), { mirror: true });
        assert.deepEqual([lines, notes], [[], [note]], text);
    }
});

test('what a change of the model cannot bring into the code is said in both modes', () => {
    const cases = [
        ['java', 'public class Crane {\n    private int load = 1;\n}\n', (d) => { attribute(d, 'Crane', 'load').default = '2'; }, 'left(default) Crane.load'],
        ['java', 'public class Crane {\n    public void lift() { }\n}\n', (d) => { type(d, 'Crane').templateParams = ['T']; }, 'left(template) Crane'],
        ['java', 'public class Crane extends Gear {\n    public void lift() { }\n}\n', (d) => {
            d.model.elements.push(cls('Tool'));
            d.model.relations.push({ id: 'g', kind: 'generalization', source: type(d, 'Crane').id, target: 'tool' });
        }, 'left(superclass) Crane'],
        ['javascript', 'export class Crane {\n  lift() { }\n}\n', (d) => { operation(d, 'Crane', 'lift').visibility = '#'; }, 'left(comment-only) Crane.lift'],
    ];
    for (const [id, text, change, note] of cases) {
        for (const mirror of [false, true]) {
            const { lines, notes } = run(id, text, imported(id, text, change), { mirror });
            assert.deepEqual([lines.filter((line) => !line.startsWith('new ')), notes], [[], [note]], `${text} mirror ${mirror}`);
        }
    }
});

/* ───────────────────────── where an import goes ───────────────────────── */

test('an import goes below directives and references at the head of a file', () => {
    for (const head of ["'use client';\n", '"use strict";\n\'use client\'\n', '/// <reference types="node" />\n', '#!/usr/bin/env node\n// @ts-check\n', '/* licence */\n\'use client\';\n']) {
        const files = [{ path: 'gear.ts', text: 'export class Gear {\n}\n' }, { path: 'crane.ts', text: `${head}\nexport class Crane {\n}\n` }];
        const doc = imported('typescript', files, (d) => { type(d, 'Crane').attributes = [{ name: 'gear', type: 'Gear', visibility: '+' }]; });
        const { after } = run('typescript', files, doc);
        assert.ok(after('crane.ts').startsWith(head), after('crane.ts'));
        assert.match(after('crane.ts').slice(head.length), /^\s*import (type )?\{ Gear \} from '\.\/gear(\.\w+)?';\n/);
    }
});

/* ───────────────────────── the words for it ───────────────────────── */

test('every reason a note can give has words in both languages, and they stand behind the note', async () => {
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const { syncView } = await import('../../src/frontend/studio/code-views.js');
    const used = new Set();
    for (const name of ['sync', 'type-edit', 'params-edit']) {
        const source = readFileSync(path.join(root, `src/frontend/uml/code/${name}.js`), 'utf8');
        const patterns = [
            /\breason: '([a-z-]+)'/g, /\breason: [^,}]*\? '([a-z-]+)' : '([a-z-]+)'/g, /\b(?:left|stay|no)\('([a-z-]+)'\)/g, /\bstays\(c, '([a-z-]+)'\)/g,
            /\brefuse\('left', '([a-z-]+)'\)/g, /\bproblem = [^;]*? '([a-z-]+)' : [^;]*? '([a-z-]+)' : ''/g,
        ];
        for (const pattern of patterns) for (const m of source.matchAll(pattern)) for (const key of m.slice(1)) used.add(key);
        // the two functions that return a reason
        for (const pattern of [/function obstacle\([^]*?\n\}/, /function fixedField\([^]*?\n\}/]) for (const m of (source.match(pattern)?.[0] || '').matchAll(/'([a-z-]+)'(?:;| :)/g)) used.add(m[1]);
    }
    assert.ok(used.size >= 35, `${used.size} reasons found`);
    const before = Locale.getLang();
    try {
        for (const id of ['zh-TW', 'en']) {
            Locale.setLang(id);
            const words = Locale._strings[id].umlStudio.code.why;
            assert.deepEqual([...used].filter((key) => !words[key]), [], `${id}: reasons without words`);
            assert.deepEqual(Object.keys(words).filter((key) => !used.has(key)), [], `${id}: words nobody uses`);
            const lang = language('java');
            const said = (note) => syncView({ files: [] }, { files: [], notes: [note], stats: {} }, definitions, lang).notes[0].message;
            const plain = said({ code: 'left', name: 'Crane.lift', detail: '' });
            for (const reason of used) {
                const full = said({ code: 'left', name: 'Crane.lift', detail: '', reason, line: 7 });
                assert.ok(full.startsWith(plain) && full.length > plain.length + 4, full);
                assert.doesNotMatch(full, /umlStudio|\{[a-z]+\}/);
            }
            assert.match(said({ code: 'unread-type', name: 'Crane', detail: 'crane.ts', reason: 'brackets', line: 31 }), /31/);
            // the sentence above the list says what removing does, before anything is written
            const plan = { files: [{ path: 'a', status: 'changed', before: 'x\n', after: 'y\n' }], notes: [], stats: { created: 0, added: 0, updated: 0, removed: 1 } };
            const [normal, mirror] = [false, true].map((removeMissing) => syncView({ files: [] }, plan, definitions, lang, { removeMissing }).summary);
            assert.notEqual(normal, mirror);
            assert.match(mirror, id === 'en' ? /deleted together with their bodies/ : /連同方法本體一起刪除/);
            assert.doesNotMatch(mirror, /\{[a-z]+\}/);
        }
    } finally {
        Locale.setLang(before);
    }
});

/* ───────────────────────── the difference of a long file ───────────────────────── */

test('the difference of a very long file shows the lines that changed, not the whole file twice', () => {
    const lines = [];
    for (let i = 0; i < 9000; i += 1) { lines.push(`    int field${i};`); if (i % 5 === 4) lines.push('', '    // more'); }
    const after = ['// first', ...lines];
    after.splice(4000, 1);
    after.splice(8000, 2, '    long changed;', '    // more', '    // more');
    after.push('// last');
    const { added, removed } = diffStat(lines.join('\n'), after.join('\n'));
    assert.ok(added - removed === after.length - lines.length && removed <= 3, `+${added} -${removed}`);
    // whatever the texts are, the parts put together are the two texts again
    const short = (seed) => Array.from({ length: 2600 }, (_, i) => `x${(i * seed) % 977}`);
    for (const [a, b] of [[lines, after], [short(7), short(11)], [[...short(3), 'only'], ['only', ...short(5)]]]) {
        const parts = diffLines(a.join('\n'), b.join('\n'));
        assert.deepEqual(parts.filter((p) => p.op !== '+').map((p) => p.text), a);
        assert.deepEqual(parts.filter((p) => p.op !== '-').map((p) => p.text), b);
    }
});
