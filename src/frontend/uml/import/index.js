/**
 * import/index.js — PlantUML, Mermaid and SQL text → diagrams of a document (pure, no DOM).
 *
 *   parseDiagramText(text, { path })            what a file contains: one entry per diagram, each with its issues
 *   importDiagramText(doc, text, options)       parse and add every diagram that has a UML counterpart
 *
 * Formats: PlantUML (.puml .plantuml .pu .iuml .wsd), Mermaid (.mmd .mermaid) and Markdown (.md .markdown), of
 * which the ```mermaid / ```plantuml blocks are read, and SQL (.sql .ddl), whose CREATE TABLE statements become one
 * ER diagram (uml/sql). A text without a telling file name is recognised by content.
 */
import { parsePlantUml } from './plantuml.js';
import { parseMermaid } from './mermaid.js';
import { buildDiagram, untangle } from './build.js';
import { parseSql } from '../sql/parse-sql.js';
import { importSql } from '../sql/to-er.js';
import { autoLayout } from '../layout/auto-layout.js';
import { getDiagram } from '../model/document.js';

export const IMPORT_EXTENSIONS = {
    plantuml: ['.puml', '.plantuml', '.pu', '.iuml', '.wsd'],
    mermaid: ['.mmd', '.mermaid'],
    markdown: ['.md', '.markdown'],
    sql: ['.sql', '.ddl'],
};

/** 'plantuml' | 'mermaid' | 'markdown' | 'sql' | null for a file name and / or its text. */
export function importFormatOf(path = '', text = '') {
    const lower = String(path).toLowerCase();
    for (const [format, extensions] of Object.entries(IMPORT_EXTENSIONS)) if (extensions.some((ext) => lower.endsWith(ext))) return format;
    const source = String(text);
    if (/^\s*@start\w+/m.test(source)) return 'plantuml';
    if (/^(`{3,}|~{3,})\s*(mermaid|plantuml|puml)\b/m.test(source)) return 'markdown';
    if (/^\s*(?:---[\s\S]*?---\s*)?(?:%%.*\n\s*)*(sequenceDiagram|classDiagram|stateDiagram|erDiagram|flowchart|graph|mindmap|timeline|kanban)\b/.test(source)) return 'mermaid';
    if (/\bCREATE\s+(?:\w+\s+){0,3}TABLE\b/i.test(source)) return 'sql';
    return null;
}

/** The tables of an SQL text as one new ER diagram (existing entities are not touched: this import only adds). */
function importSqlText(doc, text, options) {
    const base = baseName(options.path);
    const parsed = parseSql(text);
    if (!parsed.tables.length) {
        const nothing = !String(text ?? '').trim();
        return { format: 'sql', diagrams: [], skipped: [{ source: 'sql', name: base, reason: nothing ? 'empty' : 'no-tables', detail: parsed.issues.map((issue) => issue.detail).slice(0, 3).join(', ') }] };
    }
    const { rules = null, defaults = null, notation = null, measurer = null, grid = 10 } = options;
    const result = importSql(doc, null, parsed, { rules, defaults, notation, name: base || null, merge: false });
    let rerouted = 0;
    if (measurer) {
        autoLayout(doc, result.diagramId, { notation, rules, measurer, grid });
        rerouted = untangle(doc, result.diagramId, { notation, rules, measurer });
    }
    return {
        format: 'sql',
        diagrams: [{
            diagramId: result.diagramId, type: 'er', name: getDiagram(doc, result.diagramId).name, source: 'sql', nodes: result.created.length,
            links: result.relations.created.length, messages: 0, notes: 0, rerouted, issues: [...parsed.issues, ...result.issues],
        }],
        skipped: [],
    };
}

const FENCE = /^(`{3,}|~{3,})[ \t]*(mermaid|plantuml|puml|uml)\b[^\n]*\n([\s\S]*?)^\1[ \t]*$/gm;

/**
 * The diagrams a text describes.
 * @returns {{ source: 'plantuml'|'mermaid', name: string, ir: object|null, issues: object[], line: number }[]}
 *          line = where the diagram starts in the text (issue lines count from there for Markdown blocks)
 */
export function parseDiagramText(text, { path = '', format = null } = {}) {
    const kind = format || importFormatOf(path, text);
    const source = String(text ?? '').replace(/\r\n?/g, '\n');
    if (kind === 'plantuml') return parsePlantUml(source).map((entry) => ({ ...entry, line: 1 }));
    if (kind === 'mermaid') return parseMermaid(source).map((entry) => ({ ...entry, line: 1 }));
    if (kind !== 'markdown') return [];
    const out = [];
    for (const match of source.matchAll(FENCE)) {
        const line = source.slice(0, match.index).split('\n').length + 1;
        const entries = match[2].toLowerCase() === 'mermaid' ? parseMermaid(match[3]) : parsePlantUml(match[3]);
        for (const entry of entries) out.push({ ...entry, line, issues: entry.issues.map((issue) => ({ ...issue, line: issue.line ? issue.line + line - 1 : 0 })) });
    }
    return out;
}

const baseName = (path) => String(path || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

/**
 * Add every diagram of a text to the document (new diagrams; nothing existing is changed).
 * @param {object} options { path, format, rules, defaults, notation, measurer, shapes, grid }
 * @returns {{ format, diagrams: { diagramId, type, name, source, nodes, links, messages, notes, issues }[],
 *             skipped: { source, name, reason, detail }[] }}
 */
export function importDiagramText(doc, text, options = {}) {
    const format = options.format || importFormatOf(options.path, text);
    if (format === 'sql') return importSqlText(doc, text, options);
    const entries = parseDiagramText(text, { path: options.path, format });
    const diagrams = [];
    const skipped = [];
    const base = baseName(options.path);
    entries.forEach((entry, i) => {
        if (!entry.ir) {
            skipped.push({ source: entry.source, name: entry.name || base, reason: entry.issues[0]?.code || 'unsupported', detail: entry.issues[0]?.detail || '' });
            return;
        }
        const name = entry.ir.name || (base ? (entries.length > 1 ? `${base} ${i + 1}` : base) : '');
        const built = buildDiagram(doc, entry.ir, { ...options, name });
        diagrams.push({ ...built, source: entry.source, issues: [...entry.issues, ...built.issues] });
    });
    return { format, diagrams, skipped };
}

export { parsePlantUml, plantUmlBlocks, plantUmlType } from './plantuml.js';
export { parseMermaid } from './mermaid.js';
export { buildDiagram } from './build.js';
