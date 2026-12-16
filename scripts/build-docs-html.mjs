// build-docs-html.mjs — the browsable .html twin of each Markdown document (README.html, docs/*.html).
// The scaffold ships its documents as .md + .html pairs; this keeps the project's own pairs in step.
//
//   node scripts/build-docs-html.mjs           write the twins
//   node scripts/build-docs-html.mjs --check   exit 1 when a twin is missing or out of date (used by `npm test`)
//
// The page shell (head + stylesheet) is the scaffold's, taken from docs/dev-and-publish.html, so every page of the
// project looks the same; that file itself is scaffold-owned and is never rewritten.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { markdownToHtml } from './lib/markdown.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCUMENTS = ['README.md', 'README.en.md', 'docs/GUIDE.md', 'docs/GUIDE.en.md', 'docs/PLAN.md', 'docs/NOTATION.md', 'docs/NOTATION.en.md'];
const SHELL_SOURCE = 'docs/dev-and-publish.html';
const FALLBACK_STYLE = 'body{margin:0;font:16px/1.7 system-ui,sans-serif}main{max-width:1080px;margin:40px auto;padding:0 24px}'
    + 'table{border-collapse:collapse}th,td{padding:8px 12px;border:1px solid}pre{overflow:auto;padding:16px}';

function shellStyle() {
    const file = path.join(root, SHELL_SOURCE);
    const match = existsSync(file) ? /<style>([\s\S]*?)<\/style>/.exec(String(readFileSync(file, 'utf8')).replace(/\r\n?/g, '\n')) : null;
    return match ? match[1].trim() : FALLBACK_STYLE;
}

const lf = (text) => String(text).replace(/\r\n?/g, '\n');
const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function page(markdown, style, fallbackTitle, lang = 'zh-Hant') {
    const { html, title } = markdownToHtml(markdown);
    return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title || fallbackTitle)}</title>
<style>
${style}
</style>
</head>
<body>
<main>
${html}
</main>
</body>
</html>
`;
}

const check = process.argv.includes('--check');
const style = shellStyle();
let stale = 0;
for (const relative of DOCUMENTS) {
    const source = path.join(root, relative);
    if (!existsSync(source)) continue;
    const target = source.replace(/\.md$/, '.html');
    // Line ends are read as LF whatever the checkout made of them (git on Windows may hand out CRLF): the twin is
    // the same document either way, and it is always written with LF.
    const html = page(lf(readFileSync(source, 'utf8')), style, path.basename(relative, '.md'), /\.en\.md$/.test(relative) ? 'en' : 'zh-Hant');
    const current = existsSync(target) ? lf(readFileSync(target, 'utf8')) : null;
    const label = path.relative(root, target);
    if (current === html) { console.log(`✓ ${label}`); continue; }
    if (check) {
        stale += 1;
        console.error(`✗ ${label} is ${current === null ? 'missing' : 'out of date'} — run: npm run docs:html`);
    } else {
        writeFileSync(target, html);
        console.log(`✓ ${label} ${current === null ? 'created' : 'updated'}`);
    }
}
process.exit(stale ? 1 : 0);
