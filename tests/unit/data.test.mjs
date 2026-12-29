// data.test.mjs — JSON & YAML diagrams: the text and what it says, the cards that are drawn of it, and how Mermaid and
// PlantUML write them. (What holds for every diagram that lays itself out is in charts.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { parseData, pathKeys } from '../../src/frontend/uml/layout/charts/data-parse.js';
import { parseDiagramText, importFormatOf } from '../../src/frontend/uml/import/index.js';
import { rules, notation, measurer, schema } from './helpers.mjs';

/** What was read as a value of JavaScript; numbers as they are written, nothing at all = undefined. */
const plainOf = (value) => {
    if (value === null) return undefined;
    if (value.type === 'map') return { ...(value.tag ? { '!': value.tag } : {}), ...Object.fromEntries(value.entries.map((entry) => [entry.key, plainOf(entry.value)])) };
    if (value.type === 'list') return value.entries.map((entry) => plainOf(entry.value));
    return value.type === 'null' ? null : value.type === 'flag' ? /^t/i.test(value.text) : value.type === 'number' ? Number(value.text) : value.text;
};
const says = (text) => { const { value, at } = parseData(text); return at === undefined ? plainOf(value) : `at ${at}: ${text.slice(at).split('\n')[0]}`; };

test('JSON is read as it is written: keys in their order, twice if they come twice, numbers with their digits', () => {
    assert.deepEqual(says('{"a": 1, "b": [true, null, "x\\n\\u00e9\\ud83d\\ude00\\/"], "c": {}, "d": []}'), { a: 1, b: [true, null, 'x\né😀/'], c: {}, d: [] });
    assert.deepEqual([says('42'), says('"x"'), says('[]'), says(''), says(' \n# nothing\n')], [42, 'x', [], undefined, undefined]);
    const { value } = parseData('{"b": 1.50, "a": 1e3, "b": "7"}');
    assert.deepEqual(value.entries.map(({ key, value: held }) => [key, held.type, held.text]), [['b', 'number', '1.50'], ['a', 'number', '1e3'], ['b', 'text', '7']]);
});

test('YAML: blocks by how far in they stand, texts with and without quotes, over several lines, behind | and >', () => {
    const cases = [
        ['a:\n  b:\n    c: 1\n  d: 2\ne: 3', { a: { b: { c: 1 }, d: 2 }, e: 3 }],
        ['a:\n- 1\n- 2\nb:', { a: [1, 2], b: null }],
        ['- a: 1\n  b: 2\n- c\n-\n  d: 4\n- - x\n  - y\n- -', [{ a: 1, b: 2 }, 'c', { d: 4 }, ['x', 'y'], [null]]],
        ['a:\n  - b:\n    - 1\n    c: 3', { a: [{ b: [1], c: 3 }] }],
        ['k: |\n  one\n    two\n\n  three\n\nz: 1', { k: 'one\n  two\n\nthree', z: 1 }],
        ['k: >\n  one\n  two\n\n  three\n    four\n  five\nz: 1', { k: 'one two\nthree\n  four\nfive', z: 1 }],
        ['k: |2\n    one\n  two\nl: >-\n  x', { k: '  one\ntwo', l: 'x' }],
        ['k: >\n  Closing:\n\n    1. lights\n\n    2. door\n\n  Leave the key.\nz: 1', { k: 'Closing:\n\n  1. lights\n\n  2. door\n\nLeave the key.', z: 1 }],
        ['text: goes on\n  here # said\nb: 1', { text: 'goes on here', b: 1 }],
        ['a: http://x.y/z#k\nb: a#b\nc: "q: # r" # s\nd: \'it\'\'s\'', { a: 'http://x.y/z#k', b: 'a#b', c: 'q: # r', d: "it's" }],
        ['a: "one\n  two\n\n  three\\\n  four"', { a: 'one two\nthreefour' }],
        ['a: "one \\n  \n  two\\t\n  three\\x20 \n\n  four"', { a: 'one \n two\t three \nfour' }],
        ['a: 012\nb: 1.2.3\nc: 12:30\nd: yes\ne: ~\nf: -.5', { a: 12, b: '1.2.3', c: '12:30', d: 'yes', e: null, f: -0.5 }],
        ['{a: 1, b, "c":2, d: , e: [f: 1, g]}', { a: 1, b: null, c: 2, d: null, e: [{ f: 1 }, 'g'] }],
        ['[\n  one\n    two, # said\n  three,\n]', ['one two', 'three']],
        ['---\na: 1\n---\nb: 2\n...', [{ a: 1 }, { b: 2 }]],
        ['%YAML 1.2\n---\n- 1', [1]],
        ['--- !ruby/object:Gem::Specification\nname: rake\nversion: 1', { '!': '!ruby/object:Gem::Specification', name: 'rake', version: 1 }],
        ['--- &x\na: 1\n--- # said\nb: 2\n--- {c: 3}\n--- d: 4', [{ a: 1 }, { b: 2 }, { c: 3 }, { d: 4 }]],
        ['--- |\n  a\n   b\n--- >\nc\nd\n--- e\nf', ['a\n b', 'c d', 'e f']],
        ['|\na\n b', 'a\n b'],
        ['- &x a: 1\n  b: 2\n- c: 3\n  &y d: 4', [{ a: 1, b: 2 }, { c: 3, d: 4 }]],
        ['base: &b {x: 1}\nother: *b\nnone: *c', { base: { x: 1 }, other: { x: 1 }, none: '*c' }],
        ['a: !Ref thing\nb: !Join [x]\nc: !!str 12\nd:\n  !Map\n  e: 1', { a: '!Ref thing', b: ['x'], c: '12', d: { '!': '!Map', e: 1 } }],
        ['數字: 三\n"a: b": c\n名稱:\n  - 甲', { 數字: '三', 'a: b': 'c', 名稱: ['甲'] }],
    ];
    for (const [text, expected] of cases) assert.deepEqual(says(text), expected, text);
});

test('where a text cannot be read is said: the comma that is missing, what is never closed, what stands wrong', () => {
    const cases = {
        '{"a": 1\n "b": 2}': 'at 9: "b": 2}', '["a" "b"]': 'at 5: "b"]', '[1,,2]': 'at 3: ,2]', '{"a" 1}': 'at 5: 1}', '{"a": 1}}': 'at 8: }',
        '{"a": 1': 'at 0: {"a": 1', 'a: "open': 'at 3: "open', "a: 'open\nb: 1": "at 3: 'open", '{"a": "\\q"}': 'at 7: \\q"}',
        'a: b: c': 'at 4: : c', 'a: 1\n  b: 2': 'at 8: : 2', 'a:\n  b: 1\n c: 2': 'at 11: c: 2', '- a\nb: 1': 'at 4: b: 1', 'a: 1\n- b': 'at 5: - b',
        '? a\n: b': 'at 0: ? a', '{[a]: 1}': 'at 1: [a]: 1}', 'a: @x': 'at 3: @x', '{} x': 'at 3: x',
    };
    for (const [text, expected] of Object.entries(cases)) assert.equal(says(text), expected, text);
    const nested = (n) => parseData('['.repeat(n) + ']'.repeat(n)).at;
    assert.deepEqual([nested(99), nested(100), nested(50_000)], [undefined, 99, 99], 'things may lie so deep and no deeper');
    assert.deepEqual([parseData('{"a": 1}\nstyle a b', { first: true }).end, parseData('{"a": 1}\nstyle a b').at], [8, 9], 'where the first of it ends');
});

test('a path names keys from the outside in', () => {
    const cases = { 'a.b[0]["c d"]': ['a', 'b', '0', 'c d'], $: [], '$.a': ['a'], '$[0]': ['0'], $schema: ['$schema'], "x['y'].z": ['x', 'y', 'z'], ' [0].b ': ['0', 'b'], 'two words.x': ['two words', 'x'] };
    for (const [path, keys] of Object.entries(cases)) assert.deepEqual(pathKeys(path), keys, path);
    for (const path of ['', 'a..b', 'a[', 'a.', '.', 'a["b]']) assert.equal(pathKeys(path), null, path);
});

/* ───────────────────────── what is written is what is read ───────────────────────── */

/** Numbers that look as if by chance, and are the same every time. */
function chance(seed) {
    let state = seed;
    const next = () => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 8) / 0x1000000; };
    return { below: (n) => Math.floor(next() * n), one: (list) => list[Math.floor(next() * list.length)] };
}
const WORDS = ['', ' ', 'a', 'two words', '7', '-1.5', 'true', 'null', '~', 'a: b', 'a #b', '#c', '- d', '[e', 'f]', '{g}', '"h"', "it's", 'i,j', '*k', '&l', '!m', '|', '>', '? n', '%o', '@p', 'x\ny', 'x\n\n y\n', ' lead', 'trail ', 'ÿ 字 😀', '\\', '\t', '---', ':', '-', 'q:', 'http://r.s/t#u'];
function anything(c, depth) {
    const kind = c.below(depth > 3 ? 5 : 8);
    if (kind < 2) return c.one(WORDS);
    if (kind === 2) return c.one([0, -7, 12.5, 1e21, 2e-7, 100000]);
    if (kind === 3) return c.one([true, false, null]);
    if (kind === 4) return c.one([[], {}, 'z']);
    const items = Array.from({ length: 1 + c.below(4) }, () => anything(c, depth + 1));
    return kind < 6 ? items : Object.fromEntries(items.map((item, i) => [`${c.one(WORDS)}${i % 2 ? i : `_${i}`}`, item]));
}

test('JSON of any shape comes back as it went in, however it is spaced', () => {
    const c = chance(7);
    for (let i = 0; i < 1500; i += 1) {
        const value = anything(c, 0);
        const text = JSON.stringify(value, null, c.one([undefined, 2, 4, '\t']));
        assert.deepEqual(says(text), value, text);
    }
});

/** A value as YAML, every part in one of the ways it may be written in. */
function yamlOf(c, value, indent, flow = false) {
    const pad = ' '.repeat(indent);
    if (typeof value === 'string') {
        const plain = value === value.trim() && !/[\n\t]|: |:$| #|^[-?:]( |$)|^[,[\]{}#&*!|>'"%@`]|^(---|\.\.\.)/.test(value) && Number.isNaN(Number(value || 'x')) && !['true', 'null', '', '~'].includes(value) && !(flow && /[,[\]{}:]/.test(value));
        const ways = ['double'];
        if (plain) ways.push('plain', 'plain');
        if (!/[\n\t]/.test(value)) ways.push('single');
        if (!flow && /^[^\s].*$/s.test(value) && !/\s$/.test(value) && !value.includes('\t')) ways.push('block');
        const way = c.one(ways);
        if (way === 'plain') return value;
        if (way === 'single') return `'${value.replace(/'/g, "''")}'`;
        if (way === 'block') return `|-\n${value.split('\n').map((line) => (line ? `${pad}  ${line}` : '')).join('\n')}`;
        return JSON.stringify(value);
    }
    if (value === null || typeof value !== 'object') return value === null ? c.one(['null', '~']) : String(value);
    const isList = Array.isArray(value);
    const entries = Object.entries(value);
    if (flow || !entries.length || c.below(4) === 0) {
        const parts = entries.map(([key, held]) => (isList ? '' : `${JSON.stringify(key)}:${c.one(['', ' '])}`) + yamlOf(c, held, indent, true));
        return `${isList ? '[' : '{'}${c.one(['', ' ', `\n${pad}   `])}${parts.join(c.one([', ', `,\n${pad}  `, ' , ']))}${c.one(['', ' '])}${isList ? ']' : '}'}`;
    }
    const step = 1 + c.below(3);
    const lines = entries.map(([key, held]) => {
        const name = isList ? '-' : `${yamlOf(c, key, indent).startsWith('|') || c.below(2) ? JSON.stringify(key) : key === key.trim() && /^[\p{L}\d_]+$/u.test(key) ? key : JSON.stringify(key)}:`;
        const deep = held !== null && typeof held === 'object' && Object.keys(held).length > 0;
        const made = yamlOf(c, held, indent + step, false);
        const isBlock = deep && !/^[[{]/.test(made);
        if (!isBlock) return `${pad}${name} ${made}${/[\n]/.test(made) || c.below(5) ? '' : ' # said'}`;
        // a block stands below its key, or behind its dash
        return isList && step === 2 && c.below(2) ? `${pad}- ${made.trimStart()}` : `${pad}${name}${c.one(['', '  # said'])}\n${c.one(['', '\n'])}${made}`;
    });
    return lines.join('\n');
}

test('YAML of any shape comes back as it went in, whatever way its parts are written', () => {
    const c = chance(11);
    for (let i = 0; i < 3000; i += 1) {
        const value = anything(c, 0);
        const text = yamlOf(c, value, 0);
        assert.deepEqual(says(text), value, text);
    }
});

test('reading takes as long as the text is, whatever it consists of', () => {
    const start = performance.now();
    const n = 100_000;
    for (const part of ['[', '{', '- ', '-', 'a: ', '"', "'", '\n', ' \n', '#', 'a\n', '- a\n', '[a,', '{a:', '&a ', '*a ', '!a ', 'a: |\n', '  ', '\t', '\\', '"\\', 'a: "\n', 'a:\n', '? ', '---\n', '%\n', ':', ',', '|\n', ': '])
        for (const [before, after] of [['', ''], ['a: ', ''], ['[', ']'], ['a: |\n ', '\nb: 1'], ['"', '"'], ['- ', '\n- b']]) parseData(before + part.repeat(Math.floor(n / part.length)) + after);
    for (const line of ['"a\n', "'a\n b", '- "a', 'k: >\n  a\n\n']) parseData(line.repeat(n / 10));
    parseData(Array.from({ length: 99 }, (_, i) => `${' '.repeat(i)}a:\n`).join('') + `${' '.repeat(99)}b: 1\n`.repeat(900));
    assert.ok(performance.now() - start < 4000, `${Math.round(performance.now() - start)} ms`);
});

/* ───────────────────────── the drawing ───────────────────────── */

const data = (id, content, more = {}) => ({ id, kind: 'dataText', name: '', content, ...more });
function draw(...elements) {
    const doc = createEmptyDocument({ diagramType: 'data' });
    doc.model.elements = elements;
    doc.diagrams[0].nodes = elements.map(({ id }) => ({ ref: id, x: 0, y: 0 }));
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.ok(valid, JSON.stringify(issues.slice(0, 3)));
    return layoutDiagram(doc, doc.diagrams[0].id, { notation, rules, measurer }).chart;
}
/** The cards of an item: their boxes with what is written in them, a row 'key|text'; and the lines between them. */
function cardsOf(content, more) {
    const { ops, rect } = draw(data('d', content, more)).parts.get('d');
    const boxes = ops.filter((op) => op.op === 'rect' && op.stroke && !op.fill);
    const texts = ops.filter((op) => op.op === 'text');
    const cards = boxes.map((box) => {
        const within = texts.filter((op) => op.x >= box.x && op.x < box.x + box.w && op.y >= box.y && op.y <= box.y + box.h);
        const rows = Map.groupBy(within, (op) => op.y);
        return { box, rows: [...rows.values()].map((row) => row.sort((a, b) => a.x - b.x).map((op) => op.text).join('|')) };
    });
    return { cards, rows: cards.map((card) => card.rows), lines: ops.filter((op) => op.op === 'polyline').map((op) => op.points), rect, ops };
}
const inside = (p, box) => p.x >= box.x - 0.01 && p.x <= box.x + box.w + 0.01 && p.y >= box.y - 0.01 && p.y <= box.y + box.h + 0.01;

test('every map and list is a card with a row for each entry, joined to the row it belongs to', () => {
    const { cards, rows, lines } = cardsOf('{"name": "Ada", "age": 36, "home": {"city": "Turku"}, "pets": ["cat", {"kind": "dog"}], "none": null, "empty": {}, "list": []}');
    assert.deepEqual(rows, [['name|Ada', 'age|36', 'home', 'pets', 'none|null', 'empty|{ }', 'list|[ ]'], ['city|Turku'], ['0|cat', '1'], ['kind|dog']]);
    const [all, home, pets, dog] = cards.map((card) => card.box);
    assert.ok(home.x > all.x + all.w && pets.x === home.x && dog.x > pets.x + pets.w, 'what lies deeper stands further right, in one column');
    assert.equal(lines.length, 3);
    for (const [line, from, to] of [[lines[0], all, home], [lines[1], all, pets], [lines[2], pets, dog]]) assert.ok(inside(line[0], from) && inside(line.at(-1), to), 'a line goes from the row to the card');
    assert.deepEqual(cardsOf('name: Ada\nage: 36\nhome:\n  city: Turku\npets:\n  - cat\n  - kind: dog\nnone: null\nempty: {}\nlist: []').rows, rows, 'the same in YAML');
});

test('a text that would be something else without its quotes keeps them; one value alone is a card as well', () => {
    assert.deepEqual(cardsOf('{"a": "7", "b": "", "c": "true", "d": " x", "e": "x y", "": 1, "f": "null"}').rows, [['a|"7"', 'b|""', 'c|"true"', 'd|" x"', 'e|x y', '""|1', 'f|"null"']]);
    assert.deepEqual([cardsOf('42').rows, cardsOf('"42"').rows, cardsOf('[1, 2]').rows], [[['42']], [['"42"']], [['0|1', '1|2']]]);
    const nothing = cardsOf('');
    assert.ok(nothing.cards.length === 1 && nothing.rect.w > 10 && nothing.rect.h > 10, 'nothing yet: a card that can be taken hold of');
    assert.deepEqual(cardsOf('a: !Set {b: 1}\nc: !Ref d').rows, [['a|!Set', 'c|!Ref d'], ['b|1']], 'a tag stands in the row');
});

test('what is folded says how much there is and is not opened; a path that leads nowhere does nothing', () => {
    const text = '{"a": {"b": {"c": 1}, "d": [1, 2, 3]}, "e f": [[]]}';
    assert.deepEqual(cardsOf(text, { folded: ['a.b', 'a.d'] }).rows, [['a', 'e f'], ['b|{ 1 }', 'd|[ 3 ]'], ['0|[ ]']]);
    assert.deepEqual(cardsOf(text, { folded: ['a', '["e f"]', 'x.y', 'a['] }).rows, [['a|{ 2 }', 'e f|[ 1 ]']]);
    assert.deepEqual(cardsOf(text, { folded: ['$'] }).rows, [['{ 2 }']]);
    assert.deepEqual(cardsOf('- x: {y: 1}\n- x: {y: 2}', { folded: ['[1].x'] }).rows, [['0', '1'], ['x'], ['x|{ 1 }'], ['y|1']], 'a place in a list is counted from 0');
});

test('no card lies on another, and the lines cross neither a card nor each other', () => {
    const c = chance(3);
    for (let i = 0; i < 60; i += 1) {
        const { cards, lines } = cardsOf(JSON.stringify([anything(c, 0), anything(c, 0), anything(c, 0)]));
        const boxes = cards.map((card) => card.box);
        boxes.forEach((a, k) => boxes.slice(k + 1).forEach((b) => assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)));
        assert.equal(lines.length, cards.length - 1);
        const crosses = (p, q, r, s) => {
            const side = (o, a, b) => Math.sign((a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x));
            return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0;
        };
        lines.forEach((a, k) => {
            for (const box of boxes) for (const p of a.slice(1, -1)) assert.ok(!(p.x > box.x + 0.5 && p.x < box.x + box.w - 0.5 && p.y > box.y && p.y < box.y + box.h) || p.y === a[0].y, 'over a card');
            for (const b of lines.slice(k + 1)) for (let m = 1; m < a.length; m += 1) for (let n = 1; n < b.length; n += 1) assert.ok(!crosses(a[m - 1], a[m], b[n - 1], b[n]), 'one line over another');
        });
    }
});

test('of very much data the beginning is drawn; long texts wrap and end in …', () => {
    const long = cardsOf(JSON.stringify(Array.from({ length: 5000 }, (_, i) => i)));
    assert.deepEqual([long.rows[0].length, long.rows[0].at(-1)], [1201, '… 3800']);
    const wide = cardsOf(JSON.stringify({ first: Array.from({ length: 700 }, () => 1), second: Array.from({ length: 700 }, () => 2), third: [3] }));
    assert.deepEqual([wide.rows[0], wide.rows[1].length, wide.rows[2].at(-1), wide.rows.length], [['first', 'second', 'third|[ 1 ]'], 700, '… 203', 3], 'what is not reached says how much it holds');
    const start = performance.now();
    cardsOf(JSON.stringify(Array.from({ length: 9000 }, (_, i) => ({ i }))));
    let bomb = 'a0: &a0 [x, x, x, x, x, x, x, x]\n';
    for (let i = 1; i < 60; i += 1) bomb += `a${i}: &a${i} [${Array(8).fill(`*a${i - 1}`).join(', ')}]\n`;
    assert.ok(cardsOf(bomb).cards.length > 10, 'names that stand for ever more of the same');
    assert.ok(performance.now() - start < 3000);
    const { box, rows } = cardsOf(JSON.stringify({ text: 'word '.repeat(400), ['key '.repeat(60)]: 1 })).cards[0];
    assert.ok(box.w < 480 && rows.join('').includes('…'), `${box.w} wide`);
});

test('data that cannot be read are shown as they were typed, near the place where reading ended', () => {
    const lines = Array.from({ length: 80 }, (_, i) => `  "key${i}": ${i},`);
    lines[39] = '  "key39": 39';
    const texts = (content) => draw(data('d', content, { name: 'Settings' })).parts.get('d').ops.filter((op) => op.op === 'text').map((op) => op.text);
    const shown = texts(`{\n${lines.join('\n')}\n  "end": 0\n}`);
    assert.deepEqual([shown[0], shown[1], shown.at(-2), shown.at(-1)], ['Settings', '…', '…', 'cannot be read from here on (line 42, character 3)']);
    assert.equal(shown.filter((text) => /key\d+/.test(text)).length, 25, 'the line itself and twelve on either side');
    assert.deepEqual(texts('{"a" 1}'), ['Settings', '{"a" 1}', 'cannot be read from here on (line 1, character 6)']);
});

test('how far in a line stands is seen: in a text that cannot be read, and in a script within a card', () => {
    const { ops } = draw(data('d', 'services:\n  web:\n    image: nginx\n     ports: 80\n  db: 1')).parts.get('d');
    const [first, ...others] = ops.filter((op) => op.op === 'text').map((op) => op.x);
    const blank = (others[0] - first) / 2;
    assert.ok(blank > 1);
    [2, 4, 5, 2].forEach((blanks, i) => assert.ok(Math.abs(others[i] - first - blanks * blank) < 0.1, `line ${i + 2} stands ${others[i] - first} further in`));
    const mark = ops.find((op) => op.op === 'line' && op.stroke === '--cl-danger');
    assert.ok(Math.abs(mark.x1 - first - 10 * blank) < 0.1, 'the mark is below the colon, the eleventh character');
    assert.deepEqual(cardsOf('run: |\n  if ready:\n      start()\n  else:\n      stop()').ops.filter((op) => op.op === 'text').map((op) => op.text), ['run', 'if ready:', '    start()', 'else:', '    stop()']);
    const { box } = cardsOf(`text: |\n  a\n${' '.repeat(90)}b`).cards[0];
    assert.ok(box.w < 480, `${box.w} wide`);
    const [far, near] = [20, 0].map((blanks) => cardsOf(`run: |\n  a\n  ${' '.repeat(blanks)}begin`).cards[0].box.w);
    assert.ok(Math.abs(far - near - 20 * blank) < 1.1, `the card is wide enough for them: ${near}, ${far}`);
});

test('several texts stand below each other in their order, each under its name', () => {
    const chart = draw(data('a', '{"x": [1, 2]}', { name: 'One' }), data('b', 'y: 2'), data('c', '3', { name: 'Three' }));
    const [a, b, c] = ['a', 'b', 'c'].map((id) => chart.parts.get(id).rect);
    assert.ok(a.y + a.h < b.y && b.y + b.h < c.y && a.x === b.x && b.x === c.x);
    const drop = (id, r) => chart.place({ x: r.x, y: r.y + r.h / 2 }, { kind: 'dataText', id });
    assert.deepEqual([drop('a', a), drop('c', { ...a, y: a.y - 40 }), drop('a', { ...c, y: c.y + 40 })], [{ before: 'b' }, { before: 'a' }, { before: null }]);
});

/* ───────────────────────── Mermaid and PlantUML ───────────────────────── */

const read = (format, ...lines) => parseDiagramText(lines.join('\n'), { format }).map(({ name, ir, issues }) => ({
    type: ir?.type, name, content: ir?.nodes[0]?.props.content, folded: ir?.nodes[0]?.props.folded, line: ir?.nodes[0]?.line, issues: issues.map(({ code, line, detail }) => [code, line, detail]),
}));

test('Mermaid json: the data are taken over as they are written, without the statements around them', () => {
    assert.deepEqual(read('mermaid', '---', 'title: Loan', '---', 'json', 'direction TB', 'classDef flag fill:#fee', '', '{', '  "note": "100 %% cotton; %%{x}%%",', '    "tags": ["a", "b"]', '}', 'class note flag', 'tags@{ view: collapsed }', 'style $ fill:#fff', ''),
        [{ type: 'data', name: 'Loan', content: '{\n  "note": "100 %% cotton; %%{x}%%",\n    "tags": ["a", "b"]\n}', folded: ['tags'], line: 8, issues: [] }]);
    assert.deepEqual(read('mermaid', 'json-beta %% ours', '%% a comment', '[1,', ' 2]').map(({ content, issues }) => [content, issues]), [['[1,\n 2]', []]]);
    const line = JSON.stringify({ long: 'x'.repeat(30_000) });
    assert.deepEqual(read('mermaid', 'json', line).map(({ content, issues }) => [content, issues]), [[line, []]], 'a file in one line');
    assert.deepEqual(read('mermaid', 'json', '{"a": 1', ' "b": 2}', 'class a b')[0].issues, [['unparsed', 3, '"b": 2}']], 'what cannot be read is reported where it is');
    assert.deepEqual(read('mermaid', 'json', '{"a": 1}', 'and more')[0].issues, [['unparsed', 3, 'and more']]);
    assert.deepEqual(read('mermaid', 'json {"a": 1}', '{"b": 1}')[0].issues, [['unparsed', 1, '{"a": 1}']]);
    const [folded] = read('mermaid', 'json', ...Array.from({ length: 503 }, (_, i) => `a${i}@{ view: collapsed }`), '{"a": 1}');
    assert.deepEqual([folded.content, folded.folded.length, folded.issues], ['{"a": 1}', 500, [['too-many-nodes', 1, '3']]], 'more than a document may hold');
});

test('Mermaid yaml: statements stand before the data; comments and blank lines within them stay', () => {
    assert.deepEqual(read('mermaid', 'yaml', '  # look', '  direction LR', '  accDescr {', '    what it', '    says }', '  jobs.build["on push"]@{ view: "collapsed" }', '  name@{ view: expanded }', '  # what it is', '  name: web', '', '  steps:', '    - run: |', '        a', '', '        b'),
        [{ type: 'data', name: '', content: '# what it is\nname: web\n\nsteps:\n  - run: |\n      a\n\n      b', folded: ['jobs.build["on push"]'], line: 9, issues: [] }]);
    assert.deepEqual(read('mermaid', 'yaml-beta', 'style: bold', 'class: a', 'direction: up')[0].content, 'style: bold\nclass: a\ndirection: up', 'keys that are called like a statement');
    for (const key of ['class size: 30', 'class name : Algebra', 'style guide: house', 'direction of travel: north', 'class list:\n  - Ann', '"class a": b', "class teacher's name: Ann", "style of the '80s: loud", 'class C# size: 30']) {
        assert.deepEqual(read('mermaid', 'yaml', key, 'room: 5').map(({ content, issues }) => [content, issues]), [[`${key}\nroom: 5`, []]], 'keys that begin like a statement');
    }
    for (const line of ['classDef hot fill: #fee', 'style a color: red', 'style a stroke-width: 3px', 'classDef hot rx: 5', 'class a,b hot', 'class a["b: c"] hot', 'accTitle: Rooms']) {
        assert.deepEqual(read('mermaid', 'yaml', line, 'room: 5').map(({ content, issues }) => [content, issues]), [['room: 5', []]], line);
    }
    assert.equal(read('mermaid', 'json', 'style a rx: 5', '{"a": 1}')[0].content, '{"a": 1}', 'JSON never begins with a word');
    const [big] = read('mermaid', 'yaml', ...Array.from({ length: 12_000 }, (_, i) => `key${i}: ${i}`));
    assert.ok(big.content.length <= 100_000 && big.content.length > 99_900 && !parseData(big.content).at);
    assert.deepEqual(big.issues.map(([code, , detail]) => [code, detail]), [['file-too-long', '> 100000']]);
});

test('the words json and yaml name a diagram only when they stand alone', () => {
    assert.deepEqual(['json\n{}', 'yaml-beta %% x\na: 1', 'json {"a": 1}', 'json: 1\nyaml: 2', 'yaml = 1', '{"a": 1}'].map((text) => importFormatOf('', text)), ['mermaid', 'mermaid', null, null, null, null]);
    assert.deepEqual(parseDiagramText('# Files\n\n```mermaid\nyaml\na: 1\n```\n\n```json\n{"b": 1}\n```\n\n```yaml\nc: 1\n```\n', { path: 'x.md' }).map(({ line, ir }) => [line, ir.nodes[0].props.content]), [[4, 'a: 1']], 'data in a text file are no diagram');
});

test('PlantUML @startjson and @startyaml', () => {
    assert.deepEqual(read('plantuml', '@startjson', "title What's left", '#highlight "a" / "b"', '{', '  "a": {"b": "it\'s /\' here"}', '}', '@endjson', '', '@startyaml Named', '<style>', 'yamlDiagram { x }', '</style>', 'skinparam x 1', 'scale: 2', '- b', '@endyaml'), [
        { type: 'data', name: "What's left", content: '{\n  "a": {"b": "it\'s /\' here"}\n}', folded: undefined, line: 4, issues: [] },
        { type: 'data', name: 'Named', content: 'scale: 2\n- b', folded: undefined, line: 14, issues: [['unparsed', 15, '- b']] },
    ]);
    assert.deepEqual(read('plantuml', '@startjson', '@endjson')[0].issues, [['empty', 1, '']]);
    for (const key of ['page size: A4', 'page.size: 20', 'show.sql: true', 'header text: Hi', 'pages printed: 3', 'set point: 20']) {
        assert.deepEqual(read('plantuml', '@startyaml', key, 'z: 2', '@endyaml').map(({ content, issues }) => [content, issues]), [[`${key}\nz: 2`, []]], 'keys that begin like a setting');
    }
    for (const line of ['scale 2', '!define N a: b', 'hide empty', 'header Loans']) assert.equal(read('plantuml', '@startyaml', line, 'z: 2', '@endyaml')[0].content, 'z: 2', line);
    assert.equal(read('plantuml', '@startjson', 'header Loans: March', '{"z": 2}', '@endjson')[0].content, '{"z": 2}');
});
