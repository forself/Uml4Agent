/**
 * import/index.js — PlantUML, Mermaid and SQL text → diagrams of a document (pure, no DOM).
 *
 *   parseDiagramText(text, { path })            what a file contains: one entry per diagram, each with its issues
 *   importDiagramText(doc, text, options)       parse and add every diagram that has a UML counterpart
 *
 * Neither of them throws: a diagram in which something goes wrong is reported as 'failed' — what it had already added
 * is taken back — and the other diagrams of the text are imported. How much is read is limited by limits.js.
 *
 * Formats: PlantUML (.puml .plantuml .pu .iuml .wsd), Mermaid (.mmd .mermaid) and Markdown (.md .markdown), of
 * which the ```mermaid / ```plantuml blocks are read, and SQL (.sql .ddl), whose CREATE TABLE statements become one
 * ER diagram (uml/sql). A text without a telling file name is recognised by content.
 */
import { parsePlantUml } from './plantuml.js';
import { parseMermaid } from './mermaid.js';
import { MERMAID_WORDS } from './mermaid-kinds.js';
import { oneLineEnd, describeError, limitsOf, createIssues } from './common.js';
import { limitTables } from './limits.js';
import { buildDiagram, routingsOf, untangle } from './build.js';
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

const MERMAID_KIND = new RegExp(`^(sequenceDiagram|classDiagram|stateDiagram|erDiagram|flowchart|graph|swimlane|agentflow|mindmap|treeView|timeline|kanban|${MERMAID_WORDS.join('|')})\\b`);

/**
 * Whether a line names a kind of Mermaid diagram. Some words mean it only alone on their line (`usecase "Log in" as UC1` is
 * PlantUML), and some that anybody may begin a text with only alone or with a title (`block the road at noon`).
 */
const namesKind = (line) => MERMAID_KIND.test(line) && !/^(?:usecase|json|yaml)(?:-beta)?(?:\s+[^\s%]|[^\s\w-])/.test(line)
    && !/^(?:block(?!\s+columns\s+(?:\d+|auto)\b)|packet|journey|pie|gantt|radar|venn|railroad|architecture|treemap)(?:\s+(?!title\b|showData\b|%)\S|[^\s\w-])/.test(line);

/** Whether a text begins like a Mermaid diagram: front matter (`--- … ---`), blank lines and %% comments, then the name of a kind. */
function beginsLikeMermaid(source) {
    const lines = source.split('\n');
    const passed = (text) => !text || text.startsWith('%%');
    // begins[i]: line i, or the first line after it that is neither blank nor a comment, names a kind
    const begins = new Array(lines.length + 1).fill(false);
    for (let i = lines.length - 1; i >= 0; i -= 1) { const text = lines[i].trimStart(); begins[i] = passed(text) ? begins[i + 1] : namesKind(text); }
    if (begins[0]) return true;
    // (each --- alone on its line: a row of dashes is a comment of SQL)
    const isMark = (line) => line.trim() === '---';
    const first = lines.findIndex((line) => line.trim());
    const last = first >= 0 && isMark(lines[first]) ? lines.findIndex((line, i) => i > first && isMark(line)) : -1;
    return last > 0 && begins[last + 1];
}

/** 'plantuml' | 'mermaid' | 'markdown' | 'sql' | null for a file name and / or its text. */
export function importFormatOf(path = '', text = '') {
    const lower = String(path).toLowerCase();
    for (const [format, extensions] of Object.entries(IMPORT_EXTENSIONS)) if (extensions.some((ext) => lower.endsWith(ext))) return format;
    const source = oneLineEnd(text);
    if (/^[^\S\n]*@start\w+/m.test(source)) return 'plantuml';
    if (/^(`{3,}|~{3,})\s*(mermaid|plantuml|puml)\b/m.test(source)) return 'markdown';
    if (beginsLikeMermaid(source)) return 'mermaid';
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
    const limits = limitsOf(options.limits);
    const cut = createIssues();
    const result = importSql(doc, null, limitTables(parsed, cut, limits), { rules, defaults, notation, name: base || null, merge: false });
    let rerouted = 0;
    const issues = [...parsed.issues, ...cut.list, ...result.issues];
    if (measurer) {
        const before = routingsOf(getDiagram(doc, result.diagramId));
        autoLayout(doc, result.diagramId, { notation, rules, measurer, grid });
        const lines = untangle(doc, result.diagramId, { notation, rules, measurer, before, limits });
        rerouted = lines.rerouted;
        if (lines.straight) issues.push({ code: 'straight-lines', line: 0, detail: String(lines.straight) });
    }
    return {
        format: 'sql',
        diagrams: [{
            diagramId: result.diagramId, type: 'er', name: getDiagram(doc, result.diagramId).name, source: 'sql', nodes: result.created.length,
            links: result.relations.created.length, messages: 0, notes: 0, rerouted, issues,
        }],
        skipped: [],
    };
}

/** The ```mermaid and ```plantuml blocks of a Markdown text: [{ language, line, text }]. A fence that is never closed is no block. */
function fencedBlocks(source) {
    const lines = source.split('\n');
    const closing = new Map();        // fence → { lines it is closed at, how many of them are behind us }
    lines.forEach((line, i) => {
        const fence = /^(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
        if (!fence) return;
        if (!closing.has(fence)) closing.set(fence, { at: [], next: 0 });
        closing.get(fence).at.push(i);
    });
    const blocks = [];
    for (let i = 0; i < lines.length; i += 1) {
        const open = /^(`{3,}|~{3,})[ \t]*(mermaid|plantuml|puml|uml)\b/.exec(lines[i]);
        const ends = open && closing.get(open[1]);
        if (!ends) continue;
        while (ends.at[ends.next] < i) ends.next += 1;
        const end = ends.at[ends.next];
        if (end === undefined) continue;
        blocks.push({ language: open[2], line: i + 2, text: lines.slice(i + 1, end).join('\n') });
        i = end;
    }
    return blocks;
}

/** The whole lines of a text that fit the limit, and the line the rest starts at (0 = nothing was cut). */
function withinLimit(source, limits) {
    if (source.length <= limits.fileChars) return { kept: source, cutAt: 0 };
    const kept = source.slice(0, Math.max(0, source.lastIndexOf('\n', limits.fileChars)));
    return { kept, cutAt: kept ? kept.split('\n').length + 1 : 1 };
}

/**
 * The blocks of a Markdown text that fit the limit, and the line of the first one that does not (0 = all of them do).
 * Only the blocks count: what lies between them is not read, however long it is (a picture written into the text).
 */
function blocksWithinLimit(source, limits) {
    const blocks = fencedBlocks(source);
    let length = 0;
    const over = blocks.findIndex((block) => { length += block.text.length; return length > limits.fileChars; });
    if (over < 0) return { blocks, cutAt: 0, length };
    return { blocks: blocks.slice(0, over), cutAt: blocks[over].line, length: blocks.reduce((sum, block) => sum + block.text.length, 0) };
}

/**
 * The diagrams a text describes. Does not throw: a diagram that cannot be read has the issue 'failed'.
 * @param {object} [options] { path, format, limits: other limits than those of limits.js }
 * @returns {{ source: 'plantuml'|'mermaid'|'markdown', name: string, ir: object|null, issues: object[], line: number }[]}
 *          line = where the diagram starts in the text (issue lines count from there for Markdown blocks). The rest of
 *          a text that is too long is an entry of its own, without an ir and with the issue 'file-too-long'.
 */
export function parseDiagramText(text, { path = '', format = null, limits = null } = {}) {
    const kind = format || importFormatOf(path, text);
    if (!['plantuml', 'mermaid', 'markdown'].includes(kind)) return [];
    const within = limitsOf(limits);
    const source = oneLineEnd(text);
    const out = [];
    const rest = (line, length) => { if (line) out.push({ source: kind, name: '', ir: null, line, issues: [{ code: 'file-too-long', line, detail: `${length} > ${within.fileChars}` }] }); };
    if (kind === 'markdown') {
        const { blocks, cutAt, length } = blocksWithinLimit(source, within);
        for (const { language, line, text: block } of blocks) {
            const entries = language === 'mermaid' ? parseMermaid(block, { limits }) : parsePlantUml(block, { limits });
            for (const entry of entries) out.push({ ...entry, line, issues: entry.issues.map((issue) => ({ ...issue, line: issue.line ? issue.line + line - 1 : 0 })) });
        }
        rest(cutAt, length);
        return out;
    }
    const { kept, cutAt } = withinLimit(source, within);
    // (nothing is kept when the first line alone is over the limit)
    if (kept || !cutAt) for (const entry of (kind === 'plantuml' ? parsePlantUml : parseMermaid)(kept, { limits })) out.push({ ...entry, line: 1 });
    rest(cutAt, source.length);
    return out;
}

/**
 * Remember how much a document holds (the import only adds, at the end) → { undo, added }: undo() takes back what was
 * added since, added() is a document with nothing but that (and all shape definitions).
 */
function savepoint(doc) {
    const lists = [doc.diagrams, doc.model.elements, doc.model.relations, doc.shapes].map((list) => list?.length);
    const undo = () => {
        [doc.diagrams, doc.model.elements, doc.model.relations, doc.shapes].forEach((list, i) => { if (list && lists[i] !== undefined) list.length = lists[i]; });
        if (lists[3] === undefined) delete doc.shapes;
    };
    const added = () => ({
        ...doc, diagrams: doc.diagrams.slice(lists[0]), model: { ...doc.model, elements: doc.model.elements.slice(lists[1]), relations: doc.model.relations.slice(lists[2]) },
    });
    return { undo, added };
}

const baseName = (path) => String(path || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

/** Reasons for leaving something out that name the line; the others concern a diagram as a whole. */
const WITH_LINE = new Set(['failed', 'file-too-long', 'line-too-long']);

/**
 * Add every diagram of a text to the document (new diagrams; nothing existing is changed). Does not throw: a diagram
 * that cannot be built is taken back and listed in `skipped` with the reason 'failed'.
 * @param {object} options { path, format, rules, defaults, notation, measurer, shapes, grid, limits, check }
 *          check(added) is asked after each diagram, with a document that holds nothing but it: when it throws, the
 *          diagram is taken back like one that cannot be built, and the others stay
 * @returns {{ format, diagrams: { diagramId, type, name, source, nodes, links, messages, notes, issues }[],
 *             skipped: { source, name, reason, detail, line? }[] }}
 */
export function importDiagramText(doc, text, options = {}) {
    const format = options.format || importFormatOf(options.path, text);
    const base = baseName(options.path);
    const diagrams = [];
    const skipped = [];
    const failed = (source, name, line, error) => skipped.push({ source, name: name || base, reason: 'failed', detail: describeError(error), line });
    if (format === 'sql') {
        const { undo, added } = savepoint(doc);
        try {
            const result = importSqlText(doc, text, options);
            if (result.diagrams.length) options.check?.(added());
            return result;
        } catch (error) { undo(); failed('sql', base, 1, error); return { format, diagrams, skipped }; }
    }
    const limits = limitsOf(options.limits);
    const entries = parseDiagramText(text, { path: options.path, format, limits });
    const total = { nodes: 0, links: 0 };
    let routeWork = limits.routeWork;             // what is left of the search for ways round, for all diagrams together
    let left = null;                  // the diagrams there is no room for: one entry with their number
    entries.forEach((entry, i) => {
        if (!entry.ir) {
            const { code: reason = 'unsupported', detail = '', line } = entry.issues[0] || {};
            skipped.push({ source: entry.source, name: entry.name || base, reason, detail, ...(WITH_LINE.has(reason) ? { line } : {}) });
            return;
        }
        const line = entry.line > 1 ? entry.line : (entry.ir.nodes[0] || entry.ir.lifelines[0])?.line || 1;
        if (diagrams.length >= limits.diagrams || total.nodes >= limits.fileNodes || total.links >= limits.fileLinks) {
            if (!left) skipped.push(left = { source: entry.source, name: base, reason: 'too-many-diagrams', detail: '0', line });
            left.detail = String(Number(left.detail) + 1);
            return;
        }
        const name = entry.ir.name || (base ? (entries.length > 1 ? `${base} ${i + 1}` : base) : '');
        const { undo, added } = savepoint(doc);
        try {
            const built = buildDiagram(doc, entry.ir, { ...options, name, limits: { ...limits, routeWork } });
            options.check?.(added());
            routeWork -= built.routeWork || 0;
            total.nodes += built.nodes + built.notes;
            total.links += built.links + built.messages;
            diagrams.push({ ...built, source: entry.source, issues: [...entry.issues, ...built.issues] });
        } catch (error) {
            undo();
            failed(entry.source, entry.name, line, error);
        }
    });
    return { format, diagrams, skipped };
}

export { parsePlantUml, plantUmlBlocks, plantUmlType } from './plantuml.js';
export { parseMermaid } from './mermaid.js';
export { buildDiagram } from './build.js';
export { LIMITS } from './limits.js';
