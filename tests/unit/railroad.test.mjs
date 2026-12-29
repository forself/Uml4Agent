// railroad.test.mjs — railroad (syntax) diagrams: the text of a definition and its tree, the track that is drawn of it, and
// the grammars Mermaid writes (EBNF, ABNF, PEG, calls). (What holds for every diagram that lays itself out is in
// charts.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { parseDefinition, definitionText } from '../../src/frontend/uml/layout/charts/railroad-parse.js';
import { parseDiagramText } from '../../src/frontend/uml/import/index.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { rules, notation, measurer, schema } from './helpers.mjs';

/** A tree in short: 't' a terminal, name, ?said?, [seq …], a|b, opt(…), many0(…), many1(…), item−but. */
const short = (node) => {
    switch (node.type) {
        case 'terminal': return `'${node.text}'`;
        case 'name': return node.text;
        case 'special': return `?${node.text}?`;
        case 'except': return `${short(node.item)}−${short(node.but)}`;
        case 'seq': return `[${node.items.map(short).join(' ')}]`;
        case 'choice': return `(${node.options.map(short).join('|')})`;
        case 'opt': return `opt(${short(node.item)})`;
        default: return `many${node.from}(${short(node.item)})`;
    }
};
const treeOf = (text) => { const { node, at } = parseDefinition(text); return node ? short(node) : `at ${at}`; };
const COUNT = 100_000;

test('a definition is read into its tree: marks bind to the item before them, | is weakest, brackets hold', () => {
    const cases = {
        '"if" condition, \'then\'': "['if' condition 'then']",
        'a b | c': '([a b]|c)',
        'a | | b;': '(a|[]|b)',
        '[ a ] { b c } d+ e* f?': '[opt(a) many0([b c]) many1(d) many0(e) opt(f)]',
        '( a | b )+ c': '[many1((a|b)) c]',
        '((a)?)+ (b+)? (c?)?': '[many0(a) many0(b) opt(c)]',
        'letter - "x" y': "[letter−'x' y]",
        'a - (b | c) - d': 'a−(b|c)−d',
        'local-part <a name of words> x1': '[local-part a name of words x1]',
        'a ? any character ? b': '[a ?any character? b]',
        'a (* said (twice *) b /* " */ c': '[a b c]',
        '': '[]', '( )': '[]', '"" " "': "['' ' ']", 'a.': 'a', '數字 "，"': "[數字 '，']",
    };
    for (const [text, tree] of Object.entries(cases)) assert.equal(treeOf(text), tree, text);
    // what cannot be read says from where on
    const wrong = { '"a" ( b': 4, '"a" b )': 6, '[ a )': 4, 'a "b': 2, 'a (* b': 2, '- a': 0, 'a -': 3, 'a = b': 2, ', a': 0, '? a': 0, '<a': 0, 'a ; b': 4 };
    for (const [text, at] of Object.entries(wrong)) assert.equal(treeOf(text), `at ${at}`, text);
});

test('a tree is written so that it is read as the same tree again (a choice in a choice needs no brackets, so it has none)', () => {
    let seed = 11;
    const roll = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
    const one = (list) => list[roll(list.length)];
    const leaf = () => one([{ type: 'terminal', text: one(['if', '(*', "it's", 'say "x"', '|', ' ', '?']) }, { type: 'name', text: one(['term', 'local-part', 'two words', 'x/*y', '數字', '-a']) }, { type: 'special', text: one(['any character', 'a | b', '"']) }]);
    const tree = (depth) => {
        const several = () => Array.from({ length: 2 + roll(3) }, () => tree(depth - 1));
        if (depth === 0) return leaf();
        switch (roll(6)) {
            case 0: return { type: 'seq', items: several() };
            case 1: return { type: 'choice', options: several().map((option) => (option.type === 'choice' ? leaf() : option)) };
            case 2: return { type: 'opt', item: tree(depth - 1) };
            case 3: return { type: 'many', item: tree(depth - 1), from: 0 };
            case 4: { const item = tree(depth - 1); return item.type === 'opt' || item.type === 'many' ? item : { type: 'many', item, from: 1 }; }
            default: return { type: 'except', item: leaf(), but: tree(depth - 1) };
        }
    };
    for (let i = 0; i < 400; i += 1) {
        const made = tree(1 + roll(4));
        const text = definitionText(made);
        assert.deepEqual(parseDefinition(text).node, made, text);
    }
    assert.equal(definitionText({ type: 'terminal', text: 'a"b\'c' }), `"a" '"' "b'c"`, 'both kinds of quotes: in pieces');
    assert.equal(definitionText({ type: 'special', text: 'why?' }), '? whyU+003F ?');
});

test('reading takes a time that grows with the length, and brackets are not followed without end', () => {
    const start = performance.now();
    const long = [`${'a '.repeat(COUNT)}`, `a${' -a'.repeat(COUNT)}`, `a${'*?+'.repeat(COUNT)}`, `${'? a '.repeat(COUNT)}`, `${'(* '.repeat(COUNT)}`, `${'"a" | '.repeat(COUNT)}`, `a${' '.repeat(COUNT)}`];
    for (const text of long) parseDefinition(text);
    assert.equal(parseDefinition('['.repeat(COUNT)).at, 60);
    assert.ok(parseDefinition(`${'['.repeat(60)}a${']'.repeat(60)}`).node);
    assert.ok(performance.now() - start < 3000);
});

/* ───────────────────────── the drawing ───────────────────────── */

const rule = (id, definition, name = id) => ({ id, kind: 'grammarRule', name, ...(definition === undefined ? {} : { definition }) });
function draw(...elements) {
    const doc = createEmptyDocument({ diagramType: 'railroad' });
    doc.model.elements = elements;
    doc.diagrams[0].nodes = elements.map(({ id }) => ({ ref: id, x: 0, y: 0 }));
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.ok(valid, JSON.stringify(issues.slice(0, 3)));
    return layoutDiagram(doc, doc.diagrams[0].id, { notation, rules, measurer }).chart;
}
/** What a rule is drawn with: the boxes with their text from left to right, how many ways lead back, how many over something. */
function trackOf(definition) {
    const { ops, rect } = draw(rule('r', definition)).parts.get('r');
    const words = ops.filter((op) => op.op === 'text').slice(1);
    const shapes = ops.filter((op) => ['roundRect', 'rect'].includes(op.op) || (op.op === 'polygon' && op.points.length === 6)).map((op) => {
        const box = op.points ? { x: Math.min(...op.points.map((p) => p.x)), w: 0 } : op;
        return { kind: { roundRect: 'pill', rect: 'box', polygon: 'hexagon' }[op.op], x: box.x };
    });
    const levels = new Set(words.map((op) => op.y));
    const line = ops.find((op) => op.op === 'line').y1 + 8;                // the level the track comes in at
    return {
        shapes: shapes.map(({ kind }, i) => `${kind} ${words[i]?.text}`), rows: levels.size, rect,
        back: ops.filter((op) => op.op === 'polygon' && op.points.length === 3).length,
        over: ops.filter((op) => op.op === 'polyline' && op.points.some((p) => p.y < line - 9) && op.points[0].y === line).length,
    };
}

test('a track: rounded boxes for what is written so, square ones for other rules, a hexagon for words; ways over, under and back', () => {
    const plain = trackOf('"if" condition ? a line ? letter - "x"');
    assert.deepEqual([plain.shapes, plain.rows, plain.back, plain.over], [['pill if', 'box condition', 'hexagon a line', 'box letter − "x"'], 1, 0, 0]);
    const choice = trackOf('"a" | "b" | "c"');
    assert.deepEqual([choice.shapes, choice.rows, choice.back, choice.over], [['pill a', 'pill b', 'pill c'], 3, 0, 0]);
    const some = (text) => { const { back, over } = trackOf(text); return [back, over]; };
    assert.deepEqual([some('[ "a" ]'), some('"a"+'), some('{ "a" }'), some('')], [[0, 1], [1, 0], [1, 1], [0, 0]]);
    assert.deepEqual(trackOf('" "').shapes, ['pill " "'], 'blanks are shown between quotes');
});

test('a long track goes on in a next row; the rules stand below each other in their order', () => {
    const long = trackOf(Array.from({ length: 60 }, (_, i) => `word${i}`).join(' '));
    assert.ok(long.rows > 4 && long.rect.w < 900, `${long.rows} rows, ${long.rect.w} wide`);
    assert.equal(long.shapes.length, 60);
    const nested = trackOf(`"begin" { ${Array.from({ length: 30 }, (_, i) => `[ word${i} ]`).join(' ')} | "x" } "end"`);
    assert.ok(nested.rect.w < 1000 && nested.shapes.length === 33);
    const chart = draw(rule('a', '"x"'), rule('b', '"y" | "z"'), rule('c'));
    const [a, b, c] = ['a', 'b', 'c'].map((id) => chart.parts.get(id).rect);
    assert.ok(a.y + a.h < b.y && b.y + b.h < c.y && a.x === b.x);
    const drop = (id, r) => chart.place({ x: r.x, y: r.y + r.h / 2 }, { kind: 'grammarRule', id });
    assert.deepEqual([drop('a', a), drop('c', { ...a, y: a.y - 40 }), drop('a', { ...c, y: c.y + 40 })], [{ before: 'b' }, { before: 'a' }, { before: null }]);
});

test('a definition that cannot be read is shown as it was typed, with the place where reading ended', () => {
    const { ops } = draw(rule('r', '"for" name\n  { statement ]\n"end"', 'loop')).parts.get('r');
    assert.deepEqual(ops.filter((op) => op.op === 'text').map((op) => op.text), ['loop', '"for" name', '{ statement ]', '"end"', 'cannot be read from here on (line 2, character 15)']);
    assert.ok(ops.some((op) => op.op === 'rect' && op.dash));
    const mark = ops.find((op) => op.op === 'line');
    const second = ops.find((op) => op.text === '{ statement ]');
    assert.ok(mark.y1 > second.y && mark.x1 > second.x + measurer.width('{ statement', second.font), 'the bracket is underlined');
});

/* ───────────────────────── Mermaid ───────────────────────── */

const read = (...lines) => {
    const [{ ir, issues }] = parseDiagramText(lines.join('\n'), { format: 'mermaid' });
    return { type: ir.type, name: ir.name, rules: Object.fromEntries(ir.nodes.map(({ props }) => [props.name, props.definition])), lines: ir.nodes.map((node) => node.line), issues: issues.map(({ code, line, detail }) => [code, line, detail]) };
};

test('Mermaid railroad-ebnf: the definitions are taken over as they are written', () => {
    const { type, name, rules: made, lines, issues } = read(
        'railroad-ebnf-beta', 'title Sums', '(* the whole', 'of it *)', 'sum = product , { ( "+" | "-" ) , product } ;', '<a product> ::= value', '    | value "=" value; /* two', 'values */ value = "x;" - ";" ;',
        'wrong = "a" (', '   "b" ;', 'and so on ;', '__typename__ = ? a name ? ;', 'title =', 'title "," value ;',
    );
    assert.deepEqual([type, name], ['railroad', 'Sums']);
    assert.deepEqual(made, { sum: 'product , { ( "+" | "-" ) , product }', 'a product': 'value\n| value "=" value', value: '"x;" - ";"', wrong: '"a" (\n"b"', __typename__: '? a name ?', title: 'title "," value' });
    assert.deepEqual(lines, [5, 6, 8, 9, 12, 13]);
    assert.deepEqual(issues, [['unparsed', 9, '( "b"'], ['unparsed', 11, 'and so on']]);
});

test('Mermaid railroad-abnf: repetitions are written out, codes become characters, =/ adds to a rule', () => {
    const { rules: made, issues } = read(
        'railroad-abnf', 'address = local "@" 1*label ; "comment"', 'local = *atext ["." local]', '   / quoted', 'atext = ALPHA / DIGIT / %x23.24 / %d45', 'Atext =/ "_" / <anything else>', 'ALPHA = %x41-5A',
        'year = 4DIGIT', 'time = 1*2DIGIT 2(":" 2DIGIT)', 'label = 1*63atext', 'name = 2*atext', 'end = %d13.10', 'wrong = 4*2DIGIT', 'open = ("a"', 'last = %x4G',
    );
    assert.deepEqual(made, {
        address: 'local "@" label+', local: '{ atext } [ "." local ] | quoted', atext: 'ALPHA | DIGIT | "#$" | "-" | "_" | ? anything else ?', ALPHA: '? A – Z ?', year: 'DIGIT DIGIT DIGIT DIGIT',
        time: 'DIGIT [ DIGIT ] ":" DIGIT DIGIT ":" DIGIT DIGIT', label: '? 1 to 63 times: atext ?', name: 'atext atext+', end: '? U+000D U+000A ?', wrong: '? 4*2DIGIT ?', open: '? ("a" ?', last: '? %x4G ?',
    });
    assert.deepEqual(issues, [['unparsed', 13, '4*2DIGIT'], ['unparsed', 14, '("a"'], ['unparsed', 15, '%x4G']]);
});

test('Mermaid railroad-peg: a look ahead is said in words, all but something is an exception', () => {
    const { rules: made, issues } = read(
        'railroad-peg', '# a comment', 'Sum <- Product (("+" / \'-\') Product)*', 'Text <- \'"\' (!\'"\' .)* \'"\'', 'Word <- [a-z]+ !Word &"\\"" EOF?', 'End <- !.', 'Two <- (a+)? b ;', 'Not <- "a" /', 'Bad <- * a',
    );
    assert.deepEqual(made, {
        Sum: 'Product { ( "+" | "-" ) Product }', Text: `'"' { ? any character ? - '"' } '"'`, Word: `? [a-z] ?+ ? not followed by Word ? ? followed by '"' ? [ EOF ]`, End: '? not followed by any character ?',
        Two: '{ a } b', Not: '"a" |', Bad: '? * a ?',
    });
    assert.deepEqual(issues, [['unparsed', 9, '* a']]);
});

test('Mermaid railroad: calls, also over several lines; what is not known is reported and kept as words', () => {
    const { rules: made, lines, issues } = read(
        'railroad-beta', 'title "Lists"', 'list = sequence(terminal("["), optional(oneOrMore(nonterminal("item"), terminal(","))), terminal("]")) ;', 'item = choice(', '  terminal("a"),', '  nonterminal("a list"),', '  special("anything")', ') ;',
        'none = zeroOrMore(terminal("x")) ;', 'odd = sequence(terminal("a"), somewhere("b")) ;',
    );
    assert.deepEqual(made, { list: '"[" [ item { "," item } ] "]"', item: '"a" | <a list> | ? anything ?', none: '{ "x" }', odd: '? sequence(terminal("a"), somewhere("b")) ?' });
    assert.deepEqual([lines, issues], [[3, 4, 9, 10], [['unparsed', 10, 'somewhere("b"))']]]);
});

test('copies of copies do not grow without end: beyond a few they are said in words', () => {
    const start = performance.now();
    const nested = (open, close) => `${open.repeat(50)}x${close.repeat(50)}`;
    const texts = [
        read('railroad-abnf', `a = ${nested('5(', ')')}`), read('railroad', `a = ${nested('oneOrMore(', ', b)')}`), read('railroad-peg', `a <- ${nested('!(', ')')}`), read('railroad-peg', `a <- b${'*?+'.repeat(3000)}`),
        read('railroad-abnf', 'a = b', ...Array.from({ length: 5000 }, () => 'a =/ b')),
    ].map((made) => [made.rules.a?.length ?? 0, made.issues.map(([code]) => code)]);
    for (const [length, issues] of texts.slice(0, 4)) assert.ok(length > 0 && length < 4000 && !issues.length, `${length} ${issues}`);
    assert.deepEqual(texts[4], [0, ['line-too-long']], 'a definition keeps 4,000 characters: this one is left out and named');
    assert.ok(performance.now() - start < 3000);
});
