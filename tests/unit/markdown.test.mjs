// scripts/lib/markdown.mjs — the Markdown subset used to build the .html twins of the project's documents.
import test from 'node:test';
import assert from 'node:assert/strict';
import { markdownToHtml, inline, slugify } from '../../scripts/lib/markdown.mjs';

const html = (md) => markdownToHtml(md).html;

test('inline: text is escaped before anything else; code, bold and links; local .md links point at the .html twin', () => {
    assert.equal(inline('a < b & "c"'), 'a &lt; b &amp; &quot;c&quot;');
    assert.equal(inline('use `<b>` not **bold** `**x**`'), 'use <code>&lt;b&gt;</code> not <strong>bold</strong> <code>**x**</code>');
    assert.equal(inline('[Guide](docs/GUIDE.md) and [anchor](PLAN.md#14) and [site](https://example.com/a.md)'),
        '<a href="docs/GUIDE.html">Guide</a> and <a href="PLAN.html#14">anchor</a> and <a href="https://example.com/a.md">site</a>');
    assert.equal(inline('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;', 'document text never becomes markup');
});

test('headings carry ids; the first level-1 heading is the page title', () => {
    const { html: out, title } = markdownToHtml('# Uml4Agent `v1`\n\n## 快速開始\n\ntext');
    assert.equal(title, 'Uml4Agent v1');
    assert.ok(out.includes('<h1 id="uml4agent-v1">Uml4Agent <code>v1</code></h1>'));
    assert.ok(out.includes('<h2 id="快速開始">快速開始</h2>'));
    assert.equal(slugify('8.5 後端：.NET 10'), '8-5-後端-net-10');
});

test('paragraphs: hard-wrapped lines are joined, CJK without an extra space', () => {
    assert.equal(html('first line\nsecond line'), '<p>first line second line</p>');
    assert.equal(html('圖是從 JSON 畫出來的，\n存檔也是 JSON。'), '<p>圖是從 JSON 畫出來的，存檔也是 JSON。</p>');
    assert.equal(html('one\n\ntwo'), '<p>one</p>\n<p>two</p>');
});

test('fenced code keeps its text verbatim and escaped', () => {
    assert.equal(html('```js\nconst a = `<x>`;\n  **not bold**\n```'), '<pre><code class="language-js">const a = `&lt;x&gt;`;\n  **not bold**\n</code></pre>');
    assert.equal(html('```\nplain\n```'), '<pre><code>plain\n</code></pre>');
});

test('tables: pipes inside code spans or escaped do not split a cell', () => {
    const out = html('| 方法 | 路徑 |\n|---|---|\n| GET | `a|b` |\n| PUT | x \\| y |');
    assert.equal(out, '<table><thead><tr><th>方法</th><th>路徑</th></tr></thead><tbody>'
        + '<tr><td>GET</td><td><code>a|b</code></td></tr><tr><td>PUT</td><td>x | y</td></tr></tbody></table>');
    assert.equal(html('| not a table\njust text'), '<p>| not a table just text</p>');
});

test('lists: bullets, numbers, nesting by indent and continuation lines', () => {
    assert.equal(html('- a\n- b'), '<ul><li>a</li><li>b</li></ul>');
    assert.equal(html('1. one\n2. two'), '<ol><li>one</li><li>two</li></ol>');
    assert.equal(html('- top\n  - inner **x**\n  - inner 2\n- next'), '<ul><li>top<ul><li>inner <strong>x</strong></li><li>inner 2</li></ul></li><li>next</li></ul>');
    assert.equal(html('- item\n  continues here\n- other'), '<ul><li>item continues here</li><li>other</li></ul>');
    assert.equal(html('1. one\n\n2. two\n\nafter'), '<ol><li>one</li><li>two</li></ol>\n<p>after</p>');
});

test('block quotes, rules and a mixed document', () => {
    assert.equal(html('> quoted\n> text'), '<blockquote><p>quoted text</p></blockquote>');
    assert.equal(html('a\n\n---\n\nb'), '<p>a</p>\n<hr>\n<p>b</p>');
    const out = html('# T\n\nintro\n- x\n\n```\ncode\n```\n| a |\n|---|\n| 1 |');
    assert.deepEqual(out.split('\n').map((l) => l.slice(0, 4)), ['<h1 ', '<p>i', '<ul>', '<pre', '</co', '<tab']);
});
