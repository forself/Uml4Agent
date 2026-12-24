// import-corpus.mjs — bulk test of the PlantUML / Mermaid import, without a browser.
//
// Every file of the given folders is read, each of its diagrams is turned into a UML document, and that document goes
// through what the Studio does with one: validation (schema + diagram rules), layout, render plan. The report says
// how many diagrams were imported, what was left out and why, and which files made the tool fail.
//
//   node scripts/import-corpus.mjs <file | folder> [more …] [--out <folder>] [--report <file.json>] [--quiet]
//
//   --out     write each imported document as <folder>/<source file>.uml.json (open them in the Studio to look)
//   --report  write the full result as JSON
//   --quiet   only the summary
// Exit code 1 when a file made the importer fail, produced an invalid document, or could not be laid out. The importer
// itself never throws: a diagram in which something went wrong is one it reports as 'failed', and counts as a failure here.
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEmptyDocument, serializeDocument } from '../src/frontend/uml/model/document.js';
import { removeDiagram } from '../src/frontend/uml/model/edit.js';
import { validateDocument } from '../src/frontend/uml/model/validate.js';
import { assertSchema } from '../src/frontend/uml/model/mini-schema.js';
import { layoutDiagram } from '../src/frontend/uml/layout/layout.js';
import { buildRenderPlan } from '../src/frontend/uml/render/render-plan.js';
import { createFixedMeasurer } from '../src/frontend/uml/layout/text.js';
import { importDiagramText, IMPORT_EXTENSIONS } from '../src/frontend/uml/import/index.js';
import { mergeNotation, legendFiles } from '../src/frontend/uml/notation/merge.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));
const tables = {
    schema: assertSchema(json('src/frontend/uml/model/uml-document.schema.json'), 'uml-document.schema.json'),
    rules: json('src/frontend/uml/model/diagram-rules.json'),
    defaults: json('src/frontend/uml/model/element-defaults.json'),
    notation: mergeNotation(...legendFiles(json('src/frontend/uml/notation/legends.json')).map((file) => json(`src/frontend/uml/notation/${file}`))),
    shapes: json('src/frontend/stencils/basic.stencil.json').shapes,
};
const EXTENSIONS = Object.values(IMPORT_EXTENSIONS).flat();
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'target', '.venv', 'vendor']);
const MAX_BYTES = 2 * 1024 * 1024;

function collect(target, out) {
    const stat = statSync(target, { throwIfNoEntry: false });
    if (!stat) { console.error(`✗ not found: ${target}`); return; }
    if (stat.isFile()) { out.push(target); return; }
    for (const entry of readdirSync(target, { withFileTypes: true })) {
        if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) collect(path.join(target, entry.name), out); }
        else if (EXTENSIONS.some((ext) => entry.name.toLowerCase().endsWith(ext))) out.push(path.join(target, entry.name));
    }
}

/**
 * One file through the whole pipeline. A diagram the importer reports as 'failed' makes the file a 'crash', whatever
 * became of its other diagrams.
 * @param {object} [options] more options for importDiagramText (limits, …)
 * @returns {{ file, status: 'ok' | 'nothing' | 'crash' | 'invalid', diagrams, skipped, elements, relations, issues, ms, error?, document? }}
 */
export function importFile(file, text, measurer = createFixedMeasurer(), options = {}) {
    const started = performance.now();
    const doc = createEmptyDocument({ name: path.basename(file) });
    const result = { file, status: 'ok', diagrams: [], skipped: [], elements: 0, relations: 0, issues: {}, ms: 0 };
    try {
        const imported = importDiagramText(doc, text, { path: file, ...tables, measurer, ...options });
        result.skipped = imported.skipped;
        const broken = [...imported.skipped.filter((entry) => entry.reason === 'failed'), ...imported.diagrams.flatMap((diagram) => diagram.issues.filter((issue) => issue.code === 'failed'))];
        if (broken.length) { result.status = 'crash'; result.error = broken.map((entry) => `line ${entry.line || '?'}: ${entry.detail}`).join('; '); }
        if (!imported.diagrams.length && broken.length) { result.ms = performance.now() - started; return result; }
        if (!imported.diagrams.length) { result.status = 'nothing'; result.ms = performance.now() - started; return result; }
        removeDiagram(doc, 'd_1', { purge: true });           // the empty diagram a new document starts with
        for (const diagram of imported.diagrams) {
            for (const issue of diagram.issues) result.issues[issue.code] = (result.issues[issue.code] || 0) + 1;
            const t0 = performance.now();
            const layout = layoutDiagram(doc, diagram.diagramId, { notation: tables.notation, rules: tables.rules, measurer });
            const plan = buildRenderPlan(layout, { notation: tables.notation });
            result.diagrams.push({
                name: diagram.name, type: diagram.type, source: diagram.source, nodes: diagram.nodes, links: diagram.links, messages: diagram.messages,
                notes: diagram.notes, ops: plan.ops.length, layoutMs: Math.round((performance.now() - t0) * 10) / 10,
                issues: diagram.issues,
            });
        }
        result.elements = doc.model.elements.length;
        result.relations = doc.model.relations.length;
        const errors = validateDocument(doc, { schema: tables.schema, rules: tables.rules }).issues.filter((issue) => issue.severity === 'error');
        if (errors.length && !broken.length) { result.status = 'invalid'; result.error = `${errors.length} validation error(s); first: ${errors[0].path || ''} ${errors[0].message}`.trim(); }
        result.document = doc;
    } catch (error) {
        result.status = 'crash';
        result.error = `${error.name}: ${error.message}`;
        result.stack = String(error.stack || '').split('\n').slice(1, 4).map((line) => line.trim());
    }
    result.ms = Math.round((performance.now() - started) * 10) / 10;
    return result;
}

function main() {
    const args = process.argv.slice(2);
    const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : null; };
    const outDir = option('--out');
    const reportFile = option('--report');
    const quiet = args.includes('--quiet');
    const targets = args.filter((arg) => !arg.startsWith('--'));
    if (!targets.length) {
        console.error('usage: node scripts/import-corpus.mjs <file | folder> [more …] [--out <folder>] [--report <file.json>] [--quiet]');
        process.exit(2);
    }
    const files = [];
    for (const target of targets) collect(path.resolve(target), files);
    const results = [];
    const base = targets.length === 1 && statSync(path.resolve(targets[0]), { throwIfNoEntry: false })?.isDirectory() ? path.resolve(targets[0]) : process.cwd();
    for (const file of files) {
        const label = path.relative(base, file) || path.basename(file);
        let text;
        try {
            if (statSync(file).size > MAX_BYTES) { results.push({ file: label, status: 'nothing', diagrams: [], skipped: [{ reason: 'too-large' }], issues: {}, ms: 0 }); continue; }
            text = readFileSync(file, 'utf8');
        } catch (error) { results.push({ file: label, status: 'crash', error: error.message, diagrams: [], skipped: [], issues: {}, ms: 0 }); continue; }
        const result = importFile(label, text);
        if (outDir && result.document) {
            const target = path.join(path.resolve(outDir), `${label.replace(/[\\/:]/g, '__')}.uml.json`);
            mkdirSync(path.dirname(target), { recursive: true });
            writeFileSync(target, serializeDocument(result.document));
        }
        delete result.document;
        results.push(result);
        if (!quiet) {
            const mark = result.status === 'ok' ? '✓' : result.status === 'nothing' ? '·' : '✗';
            const what = result.diagrams.map((d) => `${d.type}(${d.nodes}n ${d.links + d.messages}l)`).join(' ');
            const left = Object.entries(result.issues).map(([code, count]) => `${code}×${count}`).join(' ');
            const skipped = result.skipped.map((s) => `skipped:${s.reason}${s.detail ? `(${s.detail})` : ''}`).join(' ');
            console.log(`${mark} ${label}  ${[what, skipped, left, result.error].filter(Boolean).join('  ')}`);
        }
    }

    const sum = (fn) => results.reduce((total, r) => total + fn(r), 0);
    const diagrams = results.flatMap((r) => r.diagrams);
    const byType = {};
    for (const d of diagrams) byType[`${d.source}:${d.type}`] = (byType[`${d.source}:${d.type}`] || 0) + 1;
    const issues = {};
    for (const r of results) for (const [code, count] of Object.entries(r.issues)) issues[code] = (issues[code] || 0) + count;
    const skipped = {};
    for (const r of results) for (const s of r.skipped) { const key = `${s.reason}${s.detail ? `: ${s.detail}` : ''}`; skipped[key] = (skipped[key] || 0) + 1; }
    const failed = results.filter((r) => r.status === 'crash' || r.status === 'invalid');
    const times = diagrams.map((d) => d.layoutMs).sort((a, b) => a - b);
    const at = (q) => (times.length ? times[Math.min(times.length - 1, Math.floor(times.length * q))] : 0);
    const summary = {
        files: results.length,
        filesImported: results.filter((r) => r.status === 'ok').length,
        filesWithNothing: results.filter((r) => r.status === 'nothing').length,
        filesFailed: failed.length,
        diagrams: diagrams.length,
        diagramsByType: byType,
        diagramsSkipped: skipped,
        elements: sum((r) => r.elements || 0),
        relations: sum((r) => r.relations || 0),
        issues,
        cleanDiagrams: diagrams.filter((d) => !d.issues.some((i) => i.code !== 'note-detached')).length,
        layoutMs: { median: at(0.5), p95: at(0.95), max: times[times.length - 1] || 0 },
        largest: diagrams.slice().sort((a, b) => b.nodes + b.links + b.messages - (a.nodes + a.links + a.messages)).slice(0, 3).map((d) => `${d.name || d.type}: ${d.nodes} nodes, ${d.links + d.messages} links, ${d.layoutMs} ms`),
    };
    console.log(`\n${summary.files} file(s): ${summary.filesImported} imported, ${summary.filesWithNothing} with nothing to import, ${summary.filesFailed} failed`);
    console.log(`${summary.diagrams} diagram(s) → ${summary.elements} elements, ${summary.relations} relations; ${summary.cleanDiagrams} imported without leaving anything out`);
    console.log(`by kind: ${Object.entries(byType).map(([k, v]) => `${k} ${v}`).join(', ') || '—'}`);
    if (Object.keys(skipped).length) console.log(`not imported: ${Object.entries(skipped).map(([k, v]) => `${k} ×${v}`).join(', ')}`);
    if (Object.keys(issues).length) console.log(`left out or approximated: ${Object.entries(issues).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ×${v}`).join(', ')}`);
    console.log(`layout + render plan per diagram: median ${summary.layoutMs.median} ms, 95% ${summary.layoutMs.p95} ms, slowest ${summary.layoutMs.max} ms`);
    for (const r of failed) console.log(`✗ ${r.file}: ${r.error}${r.stack ? `\n    ${r.stack.join('\n    ')}` : ''}`);
    if (reportFile) {
        mkdirSync(path.dirname(path.resolve(reportFile)), { recursive: true });
        writeFileSync(path.resolve(reportFile), `${JSON.stringify({ summary, results }, null, 2)}\n`);
        console.log(`report: ${reportFile}`);
    }
    process.exit(failed.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
