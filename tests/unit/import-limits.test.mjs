// What the diagram text import does with a text that is far too long, too large, too deep or simply unlucky: it must
// not keep the tab busy (it runs in the only thread there is), must not throw, and must say what it left out.
//
// Whatever could run for minutes when it goes wrong runs in a child process (this file again, with --child <task>), so
// a mistake shows as a failed test and not as a test run that never ends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plain } from '../../src/frontend/uml/import/common.js';
import { parseDiagramText, importDiagramText, LIMITS } from '../../src/frontend/uml/import/index.js';
import { importFile } from '../../scripts/import-corpus.mjs';
import { font, createMeasurer, wrapText } from '../../src/frontend/uml/layout/text.js';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { root, readJson, schema, rules, defaults, notation, measurer } from './helpers.mjs';

const folder = path.join(root, 'src', 'frontend', 'uml', 'import');
const fixtures = path.join(root, 'tests', 'fixtures', 'import');
const shapes = readJson('src/frontend/stencils/basic.stencil.json').shapes;
const tables = { rules, defaults, notation, measurer, shapes };
const range = (count, line) => Array.from({ length: count }, (_, i) => line(i)).join('\n');
const times = (text, length) => text.repeat(Math.ceil(length / text.length));
const NO_LIMIT = { fileChars: Infinity, lineChars: Infinity };
const LONG = 100_000;

/* ───────────────────────── what runs in the child ───────────────────────── */

/** The regular expressions written in a source text: [{ line, source, flags }]. Knows strings, templates and comments. */
function patternsOf(code) {
    const out = [];
    const templates = [];                  // per open `${`: the curly brackets open inside it
    let before = '';                       // the sign or word before, which tells a pattern from a division
    let i = 0;
    const lineAt = (at) => code.slice(0, at).split('\n').length;
    const skipTo = (k, ends) => { while (k < code.length && !ends(k)) k += code[k] === '\\' ? 2 : 1; return k; };
    while (i < code.length) {
        const c = code[i];
        if (/\s/.test(c)) { i += 1; continue; }
        if (code.startsWith('//', i)) { i = skipTo(i, (k) => code[k] === '\n'); continue; }
        if (code.startsWith('/*', i)) { i = code.indexOf('*/', i) + 2; continue; }
        if (c === "'" || c === '"') { i = skipTo(i + 1, (k) => code[k] === c) + 1; before = 'x'; continue; }
        if (c === '`' || (c === '}' && templates[templates.length - 1] === 0)) {
            if (c === '}') templates.pop();
            i = skipTo(i + 1, (k) => code[k] === '`' || code.startsWith('${', k));
            if (code[i] === '`') { i += 1; before = 'x'; } else { i += 2; templates.push(0); before = '('; }
            continue;
        }
        if (templates.length && (c === '{' || c === '}')) templates[templates.length - 1] += c === '{' ? 1 : -1;
        if (c === '/' && !/[\w)\]]$/.test(before)) {
            let set = false;
            const end = skipTo(i + 1, (k) => { if (code[k] === '[') set = true; else if (code[k] === ']') set = false; return code[k] === '/' && !set; });
            const flags = /^[a-z]*/.exec(code.slice(end + 1, end + 9))[0];
            out.push({ line: lineAt(i), source: code.slice(i + 1, end), flags });
            i = end + 1 + flags.length;
            before = 'x';
            continue;
        }
        const word = /^[\w$]+/.exec(code.slice(i, i + 80));
        if (word) { before = /^(return|typeof|case|of|in)$/.test(word[0]) ? '(' : 'x'; i += word[0].length; continue; }
        before = c;
        i += 1;
    }
    return out;
}

/** What the parts of a pattern may match, in order: for each a few characters. */
function partsOf(source) {
    const sample = { s: ' ', S: 'x', w: 'a', W: '-', d: '1', D: 'x', n: '\n', t: '\t' };
    const escaped = (at) => (source[at] === 'u' ? [String.fromCharCode(parseInt(source.slice(at + 1, at + 5), 16)), at + 4] : [sample[source[at]] ?? (/[bB\d]/.test(source[at]) ? '' : source[at]), at]);
    const out = [];
    for (let i = 0; i < source.length; i += 1) {
        const c = source[i];
        if (c === '\\') { const [char, end] = escaped(i + 1); if (char) out.push([char]); i = end; continue; }
        if (c === '[') {
            const chars = [];
            const not = source[i + 1] === '^';
            for (i += not ? 2 : 1; source[i] !== ']'; i += 1) {
                if (source[i] === '\\') { const [char, end] = escaped(i + 1); if (char) chars.push(char); i = end; } else { chars.push(source[i]); if (source[i + 1] === '-' && source[i + 2] !== ']') i += 2; }
            }
            out.push(not ? [...'x -<(:"['].filter((char) => !chars.includes(char)) : chars.slice(0, 6));
            continue;
        }
        if (c === '(' && source[i + 1] === '?') { i += 2; continue; }
        if (c === '{' && /^\{\d+,?\d*\}/.test(source.slice(i, i + 12))) { i = source.indexOf('}', i); continue; }
        if (c === '.') out.push([...'x ":-<>()[]']);
        else if (!'()|*+?^$'.includes(c)) out.push([c]);
    }
    return out.filter((part) => part.length);
}

const TRIED = 800;                         // characters of the texts the slowest one is chosen among

/** The time a pattern needs for a text, in ms: the shortest of `tries`. */
function timeOf(re, text, tries = 1) {
    let best = Infinity;
    for (let k = 0; k < tries; k += 1) {
        re.lastIndex = 0;
        const start = performance.now();
        if (re.global) text.replace(re, 'y'); else re.exec(text);
        best = Math.min(best, performance.now() - start);
    }
    return best;
}

/**
 * The text that takes a pattern longest: a beginning it accepts, one or two of its characters over and over, and an
 * end it does not accept → null, or { ms, text } when no more than 48,000 characters take over 20 ms (they take well
 * under one when the time grows with the length, and 60 and more when it grows with its square).
 */
function slowText({ source, flags }) {
    const re = new RegExp(source, flags);
    const parts = partsOf(source);
    const whole = parts.map((part) => part[0]).join('');
    const heads = new Set(['']);
    for (let k = 1; k <= parts.length; k += Math.max(1, Math.floor(parts.length / 14))) heads.add(parts.slice(0, k).map((part) => part[0]).join(''));
    const units = new Set([...parts.flat(), ' ', 'x', '-', '"']);
    for (let k = 0; k + 1 < parts.length; k += 1) {
        for (const a of parts[k].slice(0, 3)) for (const b of parts[k + 1].slice(0, 3)) units.add(a + b);
        if (parts[k + 2]) units.add(parts[k][0] + parts[k + 1][0] + parts[k + 2][0]);
    }
    if (whole && whole.length < 14) units.add(whole);
    const slow = (length, ms, about) => ({ ms: Math.round(ms), text: `${about}, ${length} characters` });
    let worst = null;
    for (const head of heads) {
        for (const unit of units) {
            for (const tail of ['', '\u0001', ' \u0001', whole.slice(head.length)]) {
                const text = (length) => head + times(unit, length) + tail;
                const about = `${JSON.stringify(head)} + ${JSON.stringify(unit)} × n + ${JSON.stringify(tail)}`;
                let ms = timeOf(re, text(TRIED));
                if (worst && ms <= worst.ms) continue;
                ms = timeOf(re, text(TRIED), 3);
                if (ms > 20) return slow(TRIED, ms, about);
                if (!worst || ms > worst.ms) worst = { ms, text, about };
            }
        }
    }
    for (let length = 3000; length <= 48_000; length *= 2) {              // step by step: a cube would take hours at once
        const ms = worst && timeOf(re, worst.text(length)) > 20 ? timeOf(re, worst.text(length), 3) : 0;
        if (ms > 20) return slow(length, ms, worst.about);
    }
    return null;
}

/**
 * Lines that try the patterns of the readers: [name, file name, text, number of the long line]. Sixteen of them once
 * took a time that grew with the square of their length or worse — more than five seconds each —, the others stand
 * beside them.
 */
function badLines() {
    const blanks = ' '.repeat(LONG);
    const uml = (...lines) => ['a.puml', `@startuml\n${lines.join('\n')}\n@enduml`];
    const mermaid = (kind, ...lines) => ['a.mmd', `${kind}\n${lines.join('\n')}`];
    return [
        ['a stereotype of blanks that is never closed', ...uml('class Lamp', `class Shade <<${blanks}x`), 3],
        ['openings of stereotypes, none closed', ...uml('class Lamp', `class Shade ${times('<<', LONG)}`), 3],
        ['openings of guillemets, none closed', ...uml('class Lamp', `class Shade ${times('«', LONG)}`), 3],
        ['openings of links, none closed', ...uml('class Lamp', `class Shade ${times('[[', LONG)}`), 3],
        ['a class name followed by blanks', ...uml('class Lamp', `class Shade extends Lamp${blanks}{ x`), 3],
        ['dashes that are no arrow', ...uml('Lamp -> Desk : on', `Lamp ${'-'.repeat(LONG)} Desk`), 3],
        ['dashes and dots', ...uml('Lamp -> Desk : on', times('-.', LONG)), 3],
        ['blanks before the colon of a message', ...uml('Lamp -> Desk : on', `Lamp${blanks}->${blanks}Desk${blanks}x`), 3],
        ['blanks inside a relationship of tables', ...uml('Lamp ||--o{ Desk', `Lamp ||--o{ Desk${blanks}x`), 3],
        ['dashes inside a relationship of tables', ...uml('Lamp ||--o{ Desk', `Lamp ||${'-'.repeat(LONG)}x`), 3],
        ['quotes inside a relationship of tables', ...uml('Lamp ||--o{ Desk', `Lamp ||--o{ ${'"'.repeat(LONG)}`), 3],
        ['a swim lane header that is never opened', ...uml('start', `partition${blanks}x`, ':Switch on;'), 3],
        ['the old activity arrow', ...uml('(*) --> "Switch on"', `"Switch on" ${'-'.repeat(LONG)}`), 3],
        ['the old activity arrow with blanks', ...uml('(*) --> "Switch on"', `"Switch on" --> "Off"${blanks}x`), 3],
        ['a question with blanks and brackets', ...uml('start', `if (Dark?${times(') (', LONG)}`, 'endif'), 3],
        ['a note of blanks', ...uml('class Lamp', `note left of Lamp${blanks}x`), 3],
        ['an annotation of blanks', ...uml('object Lamp {', `<<${blanks}x`, '}'), 3],
        ['the class statement of a state diagram', ...mermaid('stateDiagram-v2', 'on --> off', `class ${times('a ', LONG)}!`), 3],
        ['the class statement with blanks', ...mermaid('stateDiagram-v2', 'on --> off', `class a${blanks}!`), 3],
        ['an annotation line of blanks', ...mermaid('classDiagram', 'class Lamp', `<<${blanks}x`), 3],
        ['a class body on one line', ...mermaid('classDiagram', 'class Lamp', `class Shade {${blanks}x`), 3],
        ['a text inside a flowchart line', ...mermaid('flowchart LR', 'on --> off', `on --${blanks}x|`), 3],
        ['dashes in a flowchart', ...mermaid('flowchart LR', 'on --> off', `on ${'-'.repeat(LONG)}`), 3],
        ['nodes without a line between them', ...mermaid('flowchart LR', 'on --> off', `on ${times('& a ', LONG)}`), 3],
        ['brackets that are never closed', ...mermaid('flowchart LR', 'on --> off', `on[${'['.repeat(LONG)}`), 3],
        ['openings of a setting, none closed', ...mermaid('flowchart LR', 'on --> off', `${times('%%{', LONG)}`), 3],
        ['a message with blanks', ...mermaid('sequenceDiagram', 'Lamp->>Desk: on', `Lamp${blanks}->>${blanks}Desk`), 3],
        ['a message with signs', ...mermaid('sequenceDiagram', 'Lamp->>Desk: on', `Lamp${times('-)', LONG)}`), 3],
        ['a note over blanks', ...mermaid('sequenceDiagram', 'Lamp->>Desk: on', `note right of${blanks}x`), 3],
        ['the title of a subgraph', ...mermaid('flowchart LR', 'on --> off', `subgraph g [${blanks}"x`, 'end'), 3],
        ['blanks in a timeline', ...mermaid('timeline', 'Monday : on', `Tuesday${blanks}x`), 3],
        ['openings of what a card says', ...mermaid('kanban', 'todo', `  card${times('@{', LONG)}`), 3],
        ['colons of a timeline', ...mermaid('timeline', 'Monday : on', `Tuesday${times(' :', LONG)}`), 3],
        ['commas of a C4 macro', ...mermaid('C4Context', 'System(lamp, "Lamp")', `System(shade${','.repeat(LONG)})`), 3],
        ['brackets of a C4 macro, none closed', ...mermaid('C4Context', 'System(lamp, "Lamp")', `System(shade, ${'('.repeat(LONG)}`), 3],
        ['dashes between two requirements', ...mermaid('requirementDiagram', 'lamp - traces -> desk', `lamp ${times('- <', LONG)} desk`), 3],
        ['blanks between two services', ...mermaid('architecture', 'service lamp(server)[Lamp]', `lamp:R${blanks}--${blanks}L:desk${blanks}!`), 3],
        ['a use case that is never closed', ...mermaid('usecase', 'actor lamp', `desk(${'('.repeat(LONG)}`), 3],
        ['braces between use cases, none closed', ...mermaid('usecase', 'actor lamp', `lamp ${times('--"{', LONG)}`), 3],
        ['what is said of a use case, over and over', ...mermaid('usecase', 'actor lamp', `lamp ${times('@{}<<a>>:::b ', LONG)}`), 3],
        ['the branches of a tree view', ...mermaid('treeView', 'lamps/', `${times('│ ', LONG)}!`), 3],
        ['an item of a tree view with blanks', ...mermaid('treeView', 'lamps/', `  desk${blanks}:: icon ${blanks}x`), 3],
        ['openings of bold text, none closed', ...mermaid('flowchart LR', 'on --> off', `on["${times('<b>', LONG)}"]`), 3],
    ];
}

/**
 * Small texts that describe a diagram of thousands of lines, or lines that all have to find a way round:
 * [name, file name, text, other limits]. Without limits the 5,500 characters of the third took half a minute, and the
 * 14,000 of the fourth more than one and a half (it has a quarter of the usual budget, to keep the test short).
 */
function largeDiagrams() {
    let seed = 7;
    const any = (count) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * count); };
    const names = (letter) => Array.from({ length: 1000 }, (_, i) => `${letter}${i}`).join('&');
    return [
        ['a thousand nodes joined to a thousand others', 'a.mmd', `flowchart TD\n${names('a')} --> ${names('b')}`],
        ['a chain of twenty thousand steps', 'a.mmd', `flowchart TD\n${range(20_000, (i) => `s${i} --> s${i + 1}`)}`],
        ['five hundred lines between any two of 250 nodes', 'a.mmd', `flowchart TD\n${range(500, () => `n${any(250)} --> n${any(250)}`)}`],
        ['five hundred questions inside each other', 'a.puml', `@startuml\nstart\n${range(500, (i) => `if (question ${i}?) then (yes)`)}\n:Answer;\n${range(500, () => 'endif')}\nstop\n@enduml`, { routeWork: LIMITS.routeWork / 4 }],
        ['five thousand messages', 'a.puml', `@startuml\n${range(5000, (i) => `P${i % 7} -> P${(i + 1) % 7} : m${i}`)}\n@enduml`],
        ['two thousand tables with two foreign keys each', 'a.sql', range(2000, (i) => `CREATE TABLE t${i} (id INT PRIMARY KEY, up INT REFERENCES t${Math.floor(i / 3)}(id), side INT REFERENCES t${Math.floor(i / 5)}(id));`)],
    ];
}

/** Everything that can hold itself, three thousand levels deep. */
function deepTexts() {
    const levels = 3000;
    const nested = (open, inside, close) => `@startuml\n${range(levels, open)}\n${inside}\n${range(levels, () => close)}\n@enduml`;
    return [
        ['a mind map', 'a.puml', `@startmindmap\n${range(levels, (i) => `${'*'.repeat(i + 1)} level ${i}`)}\n@endmindmap`],
        ['a work breakdown structure', 'a.puml', `@startwbs\n${range(levels, (i) => `${'*'.repeat(i + 1)} level ${i}`)}\n@endwbs`],
        ['a Mermaid mind map', 'a.mmd', `mindmap\n${range(levels, (i) => `${' '.repeat(i)}level ${i}`)}`],
        ['packages', 'a.puml', nested((i) => `package P${i} {`, 'class Lamp', '}')],
        ['states', 'a.puml', nested((i) => `state S${i} {`, 'state Lamp', '}')],
        ['fragments', 'a.puml', nested((i) => `alt case ${i}`, 'Lamp -> Desk : on', 'end')],
        ['C4 boundaries', 'a.mmd', `C4Context\n${range(levels, (i) => `Boundary(b${i}, "B${i}") {`)}\nSystem(lamp, "Lamp")\n${range(levels, () => '}')}`],
        ['folders', 'a.mmd', `treeView\n${range(levels, (i) => `${' '.repeat(i)}level${i}/`)}`],
        ['subgraphs', 'a.mmd', `flowchart TD\n${range(levels, (i) => `subgraph g${i}`)}\non --> off\n${range(levels, () => 'end')}`],
    ];
}

const TASKS = {
    patterns() {
        const found = [];
        const seen = new Set();
        for (const file of readdirSync(folder)) {
            for (const pattern of patternsOf(readFileSync(path.join(folder, file), 'utf8'))) {
                const key = `/${pattern.source}/${pattern.flags}`;
                if (seen.has(key)) continue;
                seen.add(key);
                const slow = slowText(pattern);
                if (slow) found.push(`${file}:${pattern.line} ${key} ${slow.ms} ms: ${slow.text}`);
            }
        }
        // the search itself is tried with patterns that are known to be slow, and with one that is not
        const known = [String.raw`\s+as$`, String.raw`<<\s*([^<>]+?)\s*>>`, String.raw`^(.+?)\s*:\s*(.+?)\s*$`, String.raw`\d*\d*!`, String.raw`^\s*title:\s*(.+)$`].map((source) => !!slowText({ source, flags: '' }));
        return { patterns: seen.size, found, known };
    },
    lines() {
        return badLines().map(([name, file, text, line]) => {
            const measure = (limits) => { const start = performance.now(); const result = importFile(file, text, measurer, { limits }); return { ms: Math.round(performance.now() - start), status: result.status, error: result.error, issues: result.diagrams.flatMap((diagram) => diagram.issues) }; };
            const free = measure(NO_LIMIT);
            const cut = measure(undefined);
            return { name, ms: free.ms + cut.ms, statuses: [free.status, cut.status], error: free.error || cut.error, cutAt: cut.issues.filter((issue) => issue.code === 'line-too-long').map((issue) => issue.line), line };
        });
    },
    diagrams() {
        return largeDiagrams().map(([name, file, text, limits]) => {
            const start = performance.now();
            const result = importFile(file, text, measurer, { limits });
            return { name, ms: Math.round(performance.now() - start), status: result.status, error: result.error, elements: result.elements, relations: result.relations, codes: Object.keys(result.issues), details: result.diagrams.flatMap((diagram) => diagram.issues.map((issue) => `${issue.code} ${issue.line} ${issue.detail}`)) };
        });
    },
    deep() {
        return deepTexts().map(([name, file, text]) => {
            const start = performance.now();
            const result = importFile(file, text, measurer, { limits: NO_LIMIT });
            return { name, ms: Math.round(performance.now() - start), status: result.status, error: result.error, codes: Object.keys(result.issues) };
        });
    },
};

const taskAt = process.argv.indexOf('--child');
if (taskAt >= 0) {
    process.stdout.write(`\n${JSON.stringify(TASKS[process.argv[taskAt + 1]]())}\n`);
    process.exit(0);
}

/** Run a task in a process of its own → its result; the promise fails when it is not done in time. */
function inChild(task, seconds) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env };
        delete env.NODE_TEST_CONTEXT;                      // it is no test of its own
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--child', task], { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let errors = '';
        child.stdout.on('data', (chunk) => { out += chunk; });
        child.stderr.on('data', (chunk) => { errors += chunk; });
        const timer = setTimeout(() => { child.kill(); reject(new Error(`"${task}" was not done within ${seconds} seconds`)); }, seconds * 1000);
        child.on('close', (code) => {
            clearTimeout(timer);
            if (code !== 0) { reject(new Error(`"${task}" ended with ${code}: ${errors.slice(-800)}`)); return; }
            resolve(JSON.parse(out.trim().split('\n').pop()));
        });
    });
}

/* ───────────────────────── the tests ───────────────────────── */

const codesOf = (entry) => entry.issues.map((issue) => [issue.code, issue.line, issue.detail]);
const parse = (text, format, limits) => parseDiagramText(text, { format, limits });

test('no pattern of the importers takes longer than the length of the line asks for', async () => {
    const { patterns, found, known } = await inChild('patterns', 90);
    assert.ok(patterns > 200, `${patterns} patterns were found in uml/import`);
    assert.deepEqual(known, [true, true, true, true, false], 'the search finds patterns that are known to be slow');
    assert.deepEqual(found, []);
});

test('a line of 100,000 characters is read, or left out with its number, in no time', async () => {
    const results = await inChild('lines', 60);
    assert.ok(results.length >= 25);
    for (const { name, ms, statuses, error, cutAt, line } of results) {
        assert.ok(ms < 3000, `${name}: ${ms} ms`);
        assert.deepEqual([statuses, error], [['ok', 'ok'], undefined], name);
        assert.deepEqual(cutAt, [line], `${name}: the line that is too long is reported`);
    }
});

test('a word that is longer than a line is broken with a few measurements per line, and at the same places as ever', () => {
    let measured = 0;
    const counted = createMeasurer((text, f) => { measured += 1; return measurer.width(text, f); });
    /** Every beginning measured, one character more each time: slow, and what the lines have to be. */
    const plainly = (word, f, width) => {
        const lines = [];
        let line = '';
        for (const ch of word) { if (line && measurer.width(line + ch, f) > width) { lines.push(line); line = ''; } line += ch; }
        return [...lines, line];
    };
    for (const word of ['w'.repeat(4000), 'wiM\u5716'.repeat(700), '\u{1F6A2}\u6E2F'.repeat(300), 'x']) {
        for (const [size, width] of [[12, 160], [12, 7], [20, 1], [9, 1000.5]]) {
            measured = 0;
            const lines = wrapText(counted, word, font(size), width);
            assert.deepEqual(lines, plainly(word, font(size), width), `${word.slice(0, 6)} ${size} ${width}`);
            assert.ok(measured <= 6 * lines.length + 20, `${measured} measurements for ${lines.length} lines`);
        }
    }
    assert.deepEqual(wrapText(measurer, `a ${'b'.repeat(29)} c`, font(10), 60), ['a', 'bbbbbbbbbb', 'bbbbbbbbbb', 'bbbbbbbbb', 'c'], 'and the words around it stay apart');
});

test('a small text that describes a huge diagram takes seconds, not minutes, and says what was left out', async () => {
    const results = await inChild('diagrams', 120);
    for (const { name, ms, status, error, elements } of results) {
        assert.ok(ms < 30_000, `${name}: ${ms} ms`);
        assert.deepEqual([status, error], ['ok', undefined], name);
        assert.ok(elements <= LIMITS.nodes + LIMITS.links, `${name}: ${elements} elements (a message is one, too)`);
    }
    const [product, chain, tangle, questions, messages, sql] = results;
    const left = (result, code) => result.details.find((detail) => detail.startsWith(`${code} `))?.split(' ').slice(1).map(Number);
    assert.deepEqual([left(product, 'too-many-nodes'), left(product, 'too-many-links')], [[2, 2000 - LIMITS.nodes], [2, 1_000_000 - product.relations]], 'line, number: a line of the text describes a million');
    assert.deepEqual(left(chain, 'too-many-nodes'), [LIMITS.nodes + 1, 20_001 - LIMITS.nodes], 'the line is the one the rest starts at');
    assert.equal(left(chain, 'too-many-links')[1], 20_000 - chain.relations);
    assert.deepEqual([tangle.codes, tangle.relations], [['straight-lines'], 500]);
    assert.deepEqual([questions.codes, questions.elements > 1000], [['straight-lines'], true]);
    assert.deepEqual(messages.codes, ['too-many-links']);
    assert.deepEqual(sql.codes.filter((code) => code !== 'straight-lines'), ['too-many-nodes', 'too-many-links']);
});

test('nesting of thousands of levels overflows nothing: what is too deep moves up and is reported', async () => {
    for (const { name, ms, status, error, codes } of await inChild('deep', 60)) {
        assert.ok(ms < 10_000, `${name}: ${ms} ms`);
        assert.deepEqual([status, error], ['ok', undefined], name);
        assert.ok(codes.includes('too-deep'), `${name}: ${codes.join()}`);
    }
});

test('lines to several nodes at once: the number is known before anything is built', () => {
    const text = 'flowchart LR\nstart --> a\na & b & c --> d & e\nd --> stop';
    const [whole] = parse(text, 'mermaid');
    assert.deepEqual(whole.ir.links.map((link) => `${link.from}>${link.to}`), ['start>a', 'a>d', 'a>e', 'b>d', 'b>e', 'c>d', 'c>e', 'd>stop']);
    assert.deepEqual(whole.issues, []);
    const [cut] = parse(text, 'mermaid', { links: 5 });
    assert.deepEqual(cut.ir.links.map((link) => `${link.from}>${link.to}`), ['start>a', 'a>d', 'a>e', 'b>d', 'b>e'], 'the first ones are kept');
    assert.deepEqual(codesOf(cut), [['too-many-links', 3, '3']], 'two of line 3 and the one of line 4');
    assert.deepEqual(cut.ir.nodes.map((node) => node.key), ['start', 'a', 'b', 'c', 'd', 'e', 'stop'], 'the nodes are all there');
});

test('what goes over a limit is left out and reported with the line it starts at', () => {
    // shapes: the ones that were named first stay, and a line goes with its end
    const [nodes] = parse('flowchart LR\na --> b\nb --> c\nc --> d\nd --> a', 'mermaid', { nodes: 2 });
    assert.deepEqual([nodes.ir.nodes.map((node) => node.key), nodes.ir.links.length], [['a', 'b'], 1]);
    assert.deepEqual(codesOf(nodes), [['too-many-nodes', 3, '2'], ['too-many-links', 3, '3']]);
    const [lifelines] = parse('sequenceDiagram\nTom->>Ida: hello\nIda->>Eva: hello\nIda->>Tom: goodbye', 'mermaid', { nodes: 2 });
    assert.deepEqual([lifelines.ir.lifelines.map((lifeline) => lifeline.key), lifelines.ir.timeline.map((entry) => entry.label)], [['Tom', 'Ida'], ['hello', 'goodbye']]);
    assert.deepEqual(codesOf(lifelines), [['too-many-nodes', 3, '1'], ['too-many-links', 3, '1']]);
    const [notes] = parse('@startuml\nclass Lamp\nnote left of Lamp : one\nnote left of Lamp : two\n@enduml', 'plantuml', { nodes: 2 });
    assert.deepEqual([notes.ir.notes.map((note) => note.text), codesOf(notes)], [['one'], [['too-many-nodes', 4, '1']]]);
    // messages, with the fragments around them
    const [messages] = parse('@startuml\nTom -> Ida : 1\nalt ready\nIda -> Tom : 2\nelse late\nIda -> Tom : 3\nend\nTom -> Ida : 4\n@enduml', 'plantuml', { links: 3 });
    assert.deepEqual(messages.ir.timeline.map((entry) => entry.label ?? entry.t), ['1', 'open', '2', 'else', 'close']);
    assert.deepEqual(codesOf(messages), [['too-many-links', 6, '2']]);
    // nesting: what is too deep stands beside the innermost box there may be
    const [packages] = parse('@startuml\npackage A {\npackage B {\npackage C {\nclass Lamp\n}\n}\n}\n@enduml', 'plantuml', { depth: 2 });
    const parentOf = Object.fromEntries(packages.ir.nodes.map((node) => [node.props.name, packages.ir.nodes.find((other) => other.key === node.parent)?.props.name ?? null]));
    assert.deepEqual([parentOf, codesOf(packages)], [{ A: null, B: 'A', C: 'A', Lamp: 'A' }, [['too-deep', 4, '2']]]);
    const [fragments] = parse('sequenceDiagram\nloop a\nalt b\nopt c\nTom->>Ida: hello\nend\nend\nend', 'mermaid', { depth: 2 });
    assert.deepEqual([fragments.ir.timeline.map((entry) => entry.operator ?? entry.label ?? entry.t), codesOf(fragments)], [['loop', 'alt', 'hello', 'close', 'close'], [['too-deep', 4, '1']]]);
    const [mind] = parse('@startmindmap\n* a\n** b\n*** c\n**** d\n** e\n@endmindmap', 'plantuml', { depth: 3 });
    assert.deepEqual(mind.ir.links.map((link) => [link.from, link.to].map((key) => mind.ir.nodes.find((node) => node.key === key).props.name).join('>')), ['a>b', 'b>c', 'b>d', 'a>e']);
    assert.deepEqual(codesOf(mind), [['too-deep', 5, '1']]);
    // a line that is too long, with its beginning
    const [line] = parse(`flowchart LR\na --> b\nb --> ${'c'.repeat(100)}\nb --> d`, 'mermaid', { lineChars: 90 });
    assert.deepEqual([line.ir.nodes.map((node) => node.key), codesOf(line)], [['a', 'b', 'd'], [['line-too-long', 3, `b --> ${'c'.repeat(54)}…`]]]);
});

test('a file that is too long is read up to there; of too many diagrams the first ones are imported', () => {
    const block = (name) => `\`\`\`mermaid\nflowchart LR\n${name}1 --> ${name}2\n\`\`\`\n`;
    const text = `# Lamps\n${block('a')}${block('b')}${block('c')}`;
    const limited = (limits, format = 'markdown', source = text) => { const doc = createEmptyDocument({ name: 'x' }); const result = importDiagramText(doc, source, { path: 'lamps.md', format, ...tables, limits }); return { diagrams: result.diagrams.length, skipped: result.skipped, doc }; };
    assert.deepEqual([limited({}).diagrams, limited({}).skipped], [3, []]);
    const length = 'flowchart LR\na1 --> a2'.length;
    const short = limited({ fileChars: 3 * length - 1 });
    assert.deepEqual([short.diagrams, short.skipped], [2, [{ source: 'markdown', name: 'lamps', reason: 'file-too-long', detail: `${3 * length} > ${3 * length - 1}`, line: 11 }]], 'a block is read as a whole or not at all, and the line is where it begins');
    // what stands around the diagrams is not read, so it does not count: a picture written into the text, for example
    const picture = `# Lamps\n\n![](data:image/png;base64,${'iVBORw0K'.repeat(200)})\n\n${block('a')}\n${'All about lamps. '.repeat(100)}\n${block('b')}`;
    assert.deepEqual([limited({ fileChars: 2 * length }, 'markdown', picture).diagrams, limited({ fileChars: 2 * length }, 'markdown', picture).skipped], [2, []]);
    const lines = '@startuml\nclass Lamp\nclass Desk\nclass Room\n@enduml\n';
    const plantuml = limited({ fileChars: lines.indexOf('Room') }, 'plantuml', lines);
    assert.deepEqual([plantuml.diagrams, plantuml.skipped.map((entry) => [entry.reason, entry.line]), plantuml.doc.model.elements.map((e) => e.name)], [1, [['file-too-long', 4]], ['Lamp', 'Desk']]);
    const one = limited({ fileChars: 5 }, 'plantuml', '@startuml');
    assert.deepEqual([one.diagrams, one.skipped.map((entry) => [entry.reason, entry.line])], [0, [['file-too-long', 1]]]);
    const few = limited({ diagrams: 1 });
    assert.deepEqual([few.diagrams, few.skipped], [1, [{ source: 'mermaid', name: 'lamps', reason: 'too-many-diagrams', detail: '2', line: 7 }]], 'the number of diagrams that were left out, and where they start');
    assert.equal(limited({ fileNodes: 3 }).diagrams, 2, 'shapes of all diagrams of the file together');
    assert.equal(limited({ fileLinks: 1 }).diagrams, 1, 'lines likewise');
});

test('tables of an SQL text: too many of them, and too many foreign keys', () => {
    const doc = createEmptyDocument({ name: 'x' });
    const sql = 'CREATE TABLE room (id INT PRIMARY KEY);\nCREATE TABLE lamp (id INT PRIMARY KEY, room_id INT REFERENCES room(id), desk_id INT REFERENCES desk(id));\nCREATE TABLE desk (id INT PRIMARY KEY, room_id INT REFERENCES room(id));';
    const all = importDiagramText(createEmptyDocument({ name: 'x' }), sql, { path: 'a.sql', ...tables });
    assert.deepEqual([all.diagrams[0].nodes, all.diagrams[0].links, all.diagrams[0].issues], [3, 3, []]);
    const tables2 = importDiagramText(doc, sql, { path: 'a.sql', ...tables, limits: { nodes: 2 } }).diagrams[0];
    assert.deepEqual([tables2.nodes, tables2.links, codesOf(tables2)], [2, 1, [['too-many-nodes', 3, '1'], ['too-many-links', 2, '1']]]);
    const keys = importDiagramText(doc, sql, { path: 'a.sql', ...tables, limits: { foreignKeys: 1 } }).diagrams[0];
    assert.deepEqual([keys.nodes, keys.links, codesOf(keys)], [3, 1, [['too-many-links', 2, '2']]]);
    assert.deepEqual(validateDocument(doc, { schema, rules }).issues.filter((issue) => issue.severity === 'error'), []);
});

test('ways round other shapes are searched for as many lines as the budget of the file allows', () => {
    const text = `\`\`\`mermaid\nflowchart TD\n${range(40, (i) => `hub --> p${i}`)}\n${range(38, (i) => `p${i} --> p${i + 2}`)}\n\`\`\`\n`;
    const auto = (routeWork, source = text) => {
        const doc = createEmptyDocument({ name: 'x' });
        const { diagrams } = importDiagramText(doc, source, { path: 'a.md', ...tables, limits: { routeWork } });
        return diagrams.map((made) => {
            const { edges } = doc.diagrams.find((diagram) => diagram.id === made.diagramId);
            return { round: edges.filter((view) => view.routing === 'auto').length, rerouted: made.rerouted, straight: Number(made.issues.find((issue) => issue.code === 'straight-lines')?.detail ?? 0), plain: edges.filter((view) => view.routing === 'orthogonal').length, work: made.routeWork };
        });
    };
    const [all] = auto(LIMITS.routeWork);
    assert.ok(all.round > 30 && all.round === all.rerouted && all.straight === 0, JSON.stringify(all));
    const [some] = auto(Math.floor(all.work / 2));
    assert.ok(some.round > 0 && some.straight > 0 && some.work <= all.work / 2, JSON.stringify(some));
    assert.deepEqual([some.round + some.straight, some.plain + some.round], [all.round, 78], 'the others keep the routing of their kind');
    const [none] = auto(0);
    assert.deepEqual([none.round, none.straight, none.work], [0, all.round, 0]);
    const [first, second] = auto(Math.floor(all.work * 1.2), text + text);
    assert.deepEqual([first.round, first.straight], [all.round, 0]);
    assert.ok(second.straight > 0, 'the diagrams of one file share the budget');
});

test('a character code that is none stays as it is written', () => {
    assert.equal(plain('#9829; and #65;'), '♥ and A');
    for (const code of ['#99999999;', '#1114112;', '#55296;', '#57343;', '#0;', `#${'9'.repeat(400)};`]) assert.equal(plain(`a ${code} b`), `a ${code} b`);
    assert.equal(plain('#1114111;').codePointAt(0), 0x10FFFF, 'the last one there is');
    const doc = createEmptyDocument({ name: 'x' });
    const result = importDiagramText(doc, 'flowchart LR\na["Code #99999999;"] --> b["#9829;"]', { path: 'a.mmd', ...tables });
    assert.deepEqual([result.skipped, result.diagrams[0].issues, doc.model.elements.map((element) => element.name)], [[], [], ['Code #99999999;', '♥']]);
});

test('an unexpected error in one diagram is reported as its failure, and the others are imported', () => {
    const block = (first, second) => `\`\`\`mermaid\nflowchart LR\na["${first}"] --> b["${second}"]\n\`\`\`\n`;
    const text = `${block('Lamp', 'Desk')}${block('Broken', '#9829;')}${block('Room', 'House')}`;
    const add = (options = {}) => { const doc = createEmptyDocument({ name: 'x' }); return { doc, result: importDiagramText(doc, text, { path: 'rooms.md', ...tables, ...options }) }; };
    const names = ({ doc }) => doc.model.elements.map((element) => element.name);
    const valid = ({ doc }) => validateDocument(doc, { schema, rules }).valid;
    assert.deepEqual(names(add()), ['Lamp', 'Desk', 'Broken', '♥', 'Room', 'House']);

    // an error while the diagram is built: what it had added is taken back
    const width = (text2, ...rest) => { if (String(text2).includes('Broken')) throw new RangeError('no width for this'); return measurer.width(text2, ...rest); };
    const whileBuilt = add({ measurer: { ...measurer, width } });
    assert.deepEqual([names(whileBuilt), whileBuilt.doc.diagrams.length, whileBuilt.doc.model.relations.length, valid(whileBuilt)], [['Lamp', 'Desk', 'Room', 'House'], 3, 2, true]);
    assert.deepEqual(whileBuilt.result.skipped, [{ source: 'mermaid', name: 'rooms', reason: 'failed', detail: 'RangeError: no width for this', line: 6 }]);

    // an error while the text is read
    const original = String.fromCodePoint;
    String.fromCodePoint = () => { throw new TypeError('out of order'); };
    try {
        const entries = parseDiagramText(text, { path: 'rooms.md' });
        assert.deepEqual(entries.map((entry) => [!!entry.ir, codesOf(entry)]), [[true, []], [false, [['failed', 6, 'TypeError: out of order']]], [true, []]]);
        const whileRead = add();
        assert.deepEqual([names(whileRead), valid(whileRead)], [['Lamp', 'Desk', 'Room', 'House'], true]);
        assert.deepEqual(whileRead.result.skipped, [{ source: 'mermaid', name: 'rooms', reason: 'failed', detail: 'TypeError: out of order', line: 6 }]);
        const plantuml = parseDiagramText('@startuml\nclass "#65;"\n@enduml\n@startuml\nclass Lamp\n@enduml', { path: 'a.puml' });
        assert.deepEqual(plantuml.map((entry) => [entry.ir?.nodes.length ?? null, codesOf(entry)]), [[null, [['failed', 1, 'TypeError: out of order']]], [1, []]]);
        // the bulk runner counts it as a failure, whatever became of the other diagrams
        const counted = importFile('rooms.md', text);
        assert.deepEqual([counted.status, counted.error, counted.diagrams.length], ['crash', 'line 6: TypeError: out of order', 2]);
        const alone = importFile('a.mmd', 'flowchart LR\na["#65;"]');
        assert.deepEqual([alone.status, alone.diagrams.length], ['crash', 0]);
    } finally { String.fromCodePoint = original; }
    assert.equal(importFile('rooms.md', text).status, 'ok');

    // an SQL text is one diagram: nothing of it stays
    const doc = createEmptyDocument({ name: 'x' });
    const before = JSON.stringify([doc.model, doc.diagrams]);
    const sql = importDiagramText(doc, 'CREATE TABLE Broken (id INT PRIMARY KEY);', { path: 'a.sql', ...tables, measurer: { ...measurer, width } });
    assert.deepEqual([sql.diagrams, sql.skipped.map((entry) => [entry.reason, entry.detail]), JSON.stringify([doc.model, doc.diagrams])], [[], [['failed', 'RangeError: no width for this']], before]);
});

test('the limits leave ordinary files alone, and every code has its words in both languages', async () => {
    const cuts = ['failed', 'file-too-long', 'line-too-long', 'too-many-diagrams', 'too-many-nodes', 'too-many-links', 'too-deep', 'straight-lines'];
    for (const name of readdirSync(fixtures)) {
        const result = importFile(name, readFileSync(path.join(fixtures, name), 'utf8'));
        assert.deepEqual([...Object.keys(result.issues), ...result.skipped.map((entry) => entry.reason)].filter((code) => cuts.includes(code)), [], name);
    }
    assert.ok(Object.isFrozen(LIMITS));
    const code = readdirSync(folder).map((name) => readFileSync(path.join(folder, name), 'utf8')).join('\n');
    const used = new Set([...code.matchAll(/(?:issues\.(?:add|count)|\bissue)\('([a-z-]+)'|\bcode: '([a-z-]+)'|\breason: '([a-z-]+)'/g)].map((m) => m[1] || m[2] || m[3]));
    assert.deepEqual(cuts.filter((name) => !used.has(name)), [], 'the codes this test knows are those of the importers');
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    for (const lang of ['zh-TW', 'en']) {
        const { skipped, issue } = Locale._strings[lang].umlStudio.import;
        // (a reason stands for a diagram or for the rest of a file; an issue for a place in a diagram that was imported)
        assert.deepEqual(['failed', 'file-too-long', 'line-too-long', 'too-many-diagrams'].filter((name) => typeof skipped[name] !== 'string'), [], `${lang}: import.skipped`);
        assert.deepEqual(['line-too-long', 'too-many-nodes', 'too-many-links', 'too-deep', 'straight-lines'].filter((name) => typeof issue[name] !== 'string'), [], `${lang}: import.issue`);
    }
});
