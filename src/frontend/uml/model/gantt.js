/**
 * gantt.js — what a Gantt chart is made of, read from the model (pure, no DOM).
 *
 * A row is a task or a milestone. A task has a start and an end date (both included); a milestone a date. A task
 * that has members is a summary task: it spans what is under it, and its own dates do not count. The order of the
 * rows is the order of the diagram's nodes for the top level and the order of `members` under a summary task.
 * A `precedes` relation says that one row waits for another: FS (the usual: finish, then start), SS, FF, SF, with a
 * lag in days.
 *
 * A document comes from outside, so its `members` may lead back to where they start (validate.js reports that) or be
 * nested thousands of levels deep: everything here walks them with a list of its own instead of calling itself, and a
 * row it has met before is passed over.
 */
import { dayNumber } from './dates.js';

export const ROW_KINDS = new Set(['task', 'milestone']);
const DEPENDENCY_TYPES = ['FS', 'SS', 'FF', 'SF'];

/**
 * A row and everything under it, top to bottom: each row before the rows under it. A row in `seen` is left out with
 * what is under it, so a loop in `members` is cut where it would repeat.
 * @returns {{ id: string, depth: number, kids: object[] }[]} kids = the entries of the rows directly under this one
 */
function rowsUnder(top, childrenOf, seen = new Set()) {
    const rows = [];
    const waiting = [{ id: top, depth: 0, holder: null }];
    while (waiting.length) {
        const { id, depth, holder } = waiting.pop();
        if (seen.has(id)) continue;
        seen.add(id);
        const row = { id, depth, kids: [] };
        holder?.kids.push(row);
        rows.push(row);
        const kids = childrenOf.get(id) || [];
        for (let i = kids.length - 1; i >= 0; i -= 1) waiting.push({ id: kids[i], depth: depth + 1, holder: row });
    }
    return rows;
}

/** The days a row covers by its own dates. */
function ownSpan(element) {
    const start = dayNumber(element?.start);
    if (start === null) return null;
    if (element.kind === 'milestone') return { start, end: start };
    const end = dayNumber(element.end);
    return { start, end: end === null || end < start ? start : end };
}

/** The days covered by each of the rows rowsUnder gave: Map entry → { start, end } | null. */
function spansOf(rows, elements) {
    const spans = new Map();
    for (let i = rows.length - 1; i >= 0; i -= 1) {          // from the bottom: what is under a row is known before the row
        let span = null;
        for (const kid of rows[i].kids) {
            const inner = spans.get(kid);
            if (inner) span = span ? { start: Math.min(span.start, inner.start), end: Math.max(span.end, inner.end) } : inner;
        }
        spans.set(rows[i], span || ownSpan(elements.get(rows[i].id)));
    }
    return spans;
}

/**
 * The rows of a Gantt diagram, top to bottom.
 * @returns {{ rows: { id, element, depth, parent: string|null, summary: boolean }[], parentOf: Map<string, string>, childrenOf: Map<string, string[]> }}
 */
export function taskRows(doc, diagram) {
    const elements = new Map((doc?.model?.elements || []).map((e) => [e.id, e]));
    const shown = (diagram?.nodes || []).map((view) => view.ref).filter((id) => ROW_KINDS.has(elements.get(id)?.kind));
    const onDiagram = new Set(shown);
    const childrenOf = new Map();
    const parentOf = new Map();
    for (const id of shown) {
        const element = elements.get(id);
        if (element.kind !== 'task') continue;
        const kids = [...new Set(element.members || [])].filter((kid) => onDiagram.has(kid) && kid !== id && !parentOf.has(kid));
        for (const kid of kids) parentOf.set(kid, id);
        childrenOf.set(id, kids);
    }
    const rows = [];
    const seen = new Set();
    const visit = (top) => {
        for (const { id, depth } of rowsUnder(top, childrenOf, seen)) {
            rows.push({ id, element: elements.get(id), depth, parent: parentOf.get(id) ?? null, summary: (childrenOf.get(id) || []).length > 0 });
        }
    };
    for (const id of shown) if (!parentOf.has(id)) visit(id);
    for (const id of shown) visit(id);            // what a loop kept out of reach still gets a row
    return { rows, parentOf, childrenOf };
}

/**
 * The days a row covers: { start, end } as day numbers (end included), or null when its dates are missing or wrong.
 * A summary task covers what is under it; a milestone one day.
 */
export function spanOf(id, elements, childrenOf, seen = new Set()) {
    const rows = rowsUnder(id, childrenOf, seen);
    return rows.length ? spansOf(rows, elements).get(rows[0]) : null;
}

/** How far a row is done, 0…1: its own progress, or for a summary task the average of what is under it weighted by length. */
export function progressOf(id, elements, childrenOf) {
    const rows = rowsUnder(id, childrenOf);
    const spans = spansOf(rows, elements);
    const progress = new Map();
    for (let i = rows.length - 1; i >= 0; i -= 1) {
        const row = rows[i];
        let days = 0;
        let done = 0;
        for (const kid of row.kids) {
            const span = spans.get(kid);
            const length = span ? span.end - span.start + 1 : 1;
            days += length;
            done += length * progress.get(kid);
        }
        progress.set(row, days ? done / days : Math.min(1, Math.max(0, (Number(elements.get(row.id)?.progress) || 0) / 100)));
    }
    return progress.get(rows[0]);
}

/** The leaves under a row (the row itself when nothing is under it). */
export function leavesOf(id, childrenOf, out = [], seen = new Set()) {
    for (const row of rowsUnder(id, childrenOf, seen)) if (!(childrenOf.get(row.id) || []).length) out.push(row.id);
    return out;
}

/**
 * What is wrong in the Gantt diagrams of a document: [{ id, severity, message }].
 * Errors: a date that is none, an end before its start. Warnings: a dependency that the dates do not keep.
 */
export function ganttIssues(doc) {
    const issues = [];
    const elements = new Map((doc?.model?.elements || []).map((e) => [e.id, e]));
    for (const element of elements.values()) {
        if (!ROW_KINDS.has(element.kind)) continue;
        const start = dayNumber(element.start);
        if (start === null) { issues.push({ id: element.id, severity: 'error', message: `${element.kind} "${element.id}" needs a start date (YYYY-MM-DD)` }); continue; }
        if (element.kind !== 'task') continue;
        const end = dayNumber(element.end);
        if (end === null) issues.push({ id: element.id, severity: 'error', message: `task "${element.id}" needs an end date (YYYY-MM-DD)` });
        else if (end < start) issues.push({ id: element.id, severity: 'error', message: `task "${element.id}" ends before it starts` });
    }
    for (const diagram of doc?.diagrams || []) {
        if (!(diagram.nodes || []).some((view) => ROW_KINDS.has(elements.get(view.ref)?.kind))) continue;
        const { childrenOf } = taskRows(doc, diagram);
        const shownEdges = new Set((diagram.edges || []).map((view) => view.ref));
        for (const relation of doc.model.relations || []) {
            if (relation.kind !== 'precedes' || !shownEdges.has(relation.id)) continue;
            const a = spanOf(relation.source, elements, childrenOf);
            const b = spanOf(relation.target, elements, childrenOf);
            if (!a || !b) continue;
            const type = DEPENDENCY_TYPES.includes(relation.dependencyType) ? relation.dependencyType : 'FS';
            const lag = Math.round(Number(relation.lag) || 0);
            // the earliest day the successor's start (or end) may be, by the predecessor's start (or end)
            const from = type[0] === 'F' ? a.end + 1 : a.start;
            const at = type[1] === 'S' ? b.start : b.end + 1;
            if (at < from + lag) issues.push({ id: relation.id, severity: 'warning', message: `"${relation.target}" does not wait for "${relation.source}" (${type}${lag ? `, lag ${lag}` : ''})` });
        }
    }
    return issues;
}
