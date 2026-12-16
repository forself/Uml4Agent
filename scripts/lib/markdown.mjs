// markdown.mjs — the subset of Markdown this project's documents use, to HTML. Zero dependencies, pure.
// Blocks: headings, paragraphs, fenced code, tables, bullet / numbered lists (nested by indent), block quotes, rules.
// Inline: `code`, **bold**, [text](url) — links to local .md files are rewritten to the .html twin.
// Everything is HTML-escaped first, so document text can never become markup.

const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function slugify(text) {
    return String(text).toLowerCase().replace(/`/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}

export function inline(text) {
    const codes = [];
    let s = escapeHtml(text).replace(/`([^`]+)`/g, (_, code) => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
        const local = !/^[a-z][a-z0-9+.-]*:/i.test(href);
        return `<a href="${local ? href.replace(/\.md(#[^)]*)?$/, '.html$1') : href}">${label}</a>`;
    });
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

/** Split a table row on the pipes that are neither escaped nor inside a code span. */
function cells(line) {
    const out = [];
    let current = '';
    let inCode = false;
    const body = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    for (let i = 0; i < body.length; i += 1) {
        const ch = body[i];
        if (ch === '\\' && body[i + 1] === '|') { current += '|'; i += 1; continue; }
        if (ch === '`') inCode = !inCode;
        if (ch === '|' && !inCode) { out.push(current.trim()); current = ''; continue; }
        current += ch;
    }
    out.push(current.trim());
    return out;
}

/** Join the hard-wrapped lines of a paragraph; two CJK characters meet without the space a newline would add. */
function joinLines(lines) {
    const cjk = /[⺀-鿿豈-﫿＀-￯　-〿]/;
    return lines.reduce((text, line) => {
        if (!text) return line;
        return cjk.test(text[text.length - 1]) && cjk.test(line[0]) ? text + line : `${text} ${line}`;
    }, '');
}

const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const isTableDivider = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line || '');

function renderList(items) {
    // items: [{ indent, ordered, text }] in document order → nested lists by indent
    let html = '';
    const stack = [];
    for (const item of items) {
        while (stack.length && item.indent < stack[stack.length - 1].indent) html += `</li></${stack.pop().tag}>`;
        const top = stack[stack.length - 1];
        if (!top || item.indent > top.indent) {
            const tag = item.ordered ? 'ol' : 'ul';
            stack.push({ indent: item.indent, tag });
            html += `<${tag}><li>${inline(item.text)}`;
        } else {
            html += `</li><li>${inline(item.text)}`;
        }
    }
    while (stack.length) html += `</li></${stack.pop().tag}>`;
    return html;
}

/** @returns {{ html: string, title: string }} title = the text of the first level-1 heading */
export function markdownToHtml(markdown) {
    const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let title = '';
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) { i += 1; continue; }

        const fence = /^\s*```\s*([\w-]*)\s*$/.exec(line);
        if (fence) {
            const body = [];
            i += 1;
            while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { body.push(lines[i]); i += 1; }
            i += 1;
            out.push(`<pre><code${fence[1] ? ` class="language-${fence[1]}"` : ''}>${escapeHtml(body.join('\n'))}\n</code></pre>`);
            continue;
        }

        const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
        if (heading) {
            const level = heading[1].length;
            if (level === 1 && !title) title = heading[2].replace(/`/g, '');
            out.push(`<h${level} id="${slugify(heading[2])}">${inline(heading[2])}</h${level}>`);
            i += 1;
            continue;
        }

        if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { out.push('<hr>'); i += 1; continue; }

        if (line.trim().startsWith('|') && isTableDivider(lines[i + 1])) {
            const head = cells(line);
            i += 2;
            const rows = [];
            while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(cells(lines[i])); i += 1; }
            out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${
                rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
            continue;
        }

        if (LIST_ITEM.test(line)) {
            const items = [];
            while (i < lines.length) {
                const m = LIST_ITEM.exec(lines[i]);
                if (m) {
                    items.push({ indent: m[1].length, ordered: /\d/.test(m[2]), text: m[3] });
                    i += 1;
                } else if (lines[i].trim() && /^\s+/.test(lines[i]) && items.length) {
                    items[items.length - 1].text = joinLines([items[items.length - 1].text, lines[i].trim()]);   // continuation line
                    i += 1;
                } else if (!lines[i].trim() && LIST_ITEM.test(lines[i + 1] || '')) {
                    i += 1;   // a blank line between two items of the same list
                } else {
                    break;
                }
            }
            out.push(renderList(items));
            continue;
        }

        if (/^\s*>/.test(line)) {
            const body = [];
            while (i < lines.length && /^\s*>/.test(lines[i])) { body.push(lines[i].replace(/^\s*>\s?/, '')); i += 1; }
            out.push(`<blockquote><p>${inline(joinLines(body))}</p></blockquote>`);
            continue;
        }

        const body = [];
        while (i < lines.length && lines[i].trim() && !/^\s*```/.test(lines[i]) && !/^#{1,6}\s/.test(lines[i]) && !LIST_ITEM.test(lines[i])
            && !(lines[i].trim().startsWith('|') && isTableDivider(lines[i + 1])) && !/^\s*>/.test(lines[i])) {
            body.push(lines[i].trim());
            i += 1;
        }
        out.push(`<p>${inline(joinLines(body))}</p>`);
    }
    return { html: out.join('\n'), title };
}
