// audit-project.mjs — Bricks4Agent policy gate for this consumer project (zero dependencies).
// Mirrors B4A tools/scripts/audit-csp.mjs classes A–G plus H (loose colours) over src/:
//   A. <style> element injection            B. setAttribute('style', …)
//   C. style="…" inside HTML strings         D. on*= handlers inside HTML strings
//   E. eval / new Function                   F. javascript: URLs
//   G. SVG usage (<svg, createElementNS, data:image/svg) — library policy: Canvas only, hard zero
//   H. loose hex colours — only var(--cl-*) tokens are allowed in JS/CSS/HTML
// Any hit → exit 1. A line containing "audit-allow" is skipped (use sparingly, with a reason).
// Usage: node scripts/audit-project.mjs [--quiet] [extra roots...]
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const quiet = args.includes('--quiet');
const extraRoots = args.filter((a) => !a.startsWith('--'));
const roots = [path.join(projectRoot, 'src'), ...extraRoots.map((r) => path.resolve(projectRoot, r))].filter((r) => existsSync(r));

const SCAN_EXT = new Set(['.js', '.mjs', '.html', '.css', '.json']);
const CODE_EXT = new Set(['.js', '.mjs', '.html', '.css']);

const CLASSES = [
    { id: 'A', desc: '<style> element injection',      re: /createElement\(\s*['"]style['"]\s*\)/g },
    { id: 'B', desc: "setAttribute('style')",           re: /setAttribute\(\s*['"]style['"]/g },
    { id: 'C', desc: 'style="…" inside HTML strings',   re: /style="[^"]/g },
    { id: 'D', desc: 'on*= handler inside HTML strings', re: /\son[a-z]+\s*=\s*["'`]/gi },
    { id: 'E', desc: 'eval / new Function',             re: /\beval\s*\(|new\s+Function\s*\(/g },
    { id: 'F', desc: 'javascript: URL',                 re: /javascript\s*:/gi },
    { id: 'G', desc: 'SVG usage (Canvas-only policy)',  re: /<svg[\s>]|createElementNS\s*\(|data:image\/svg/g },
    { id: 'H', desc: 'loose hex colour (use --cl-* tokens)', re: /(?:[:=(,'"`\s])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g, codeOnly: true },
];

function walk(dir, out) {
    for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) {
            if (name === 'node_modules' || name === 'lib' || name === 'dist' || name.startsWith('.')) continue;
            walk(full, out);
        } else if (SCAN_EXT.has(path.extname(name).toLowerCase())) {
            out.push(full);
        }
    }
    return out;
}

const files = roots.flatMap((r) => walk(r, []));
const hits = [];
for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
        if (line.includes('audit-allow')) return;
        for (const cls of CLASSES) {
            if (cls.codeOnly && !CODE_EXT.has(ext)) continue;
            cls.re.lastIndex = 0;
            if (cls.re.test(line)) hits.push({ cls, file, line: index + 1, text: line.trim().slice(0, 120) });
        }
    });
}

const byClass = new Map(CLASSES.map((c) => [c.id, 0]));
for (const h of hits) byClass.set(h.cls.id, byClass.get(h.cls.id) + 1);

if (!quiet) {
    for (const h of hits) console.log(`[${h.cls.id}] ${path.relative(projectRoot, h.file)}:${h.line}  ${h.text}`);
    for (const cls of CLASSES) console.log(`${cls.id}. ${cls.desc}: ${byClass.get(cls.id)}`);
}
console.log(`\nscanned ${files.length} file(s) under ${roots.map((r) => path.relative(projectRoot, r) || '.').join(', ')}; ${hits.length} violation(s) → ${hits.length === 0 ? 'compliant ✓' : 'NOT compliant ✗'}`);
process.exit(hits.length === 0 ? 0 : 1);
