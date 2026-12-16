/**
 * gantt.js — what a Gantt chart is made of, read from the model (pure, no DOM).
 *
 * A row is a task or a milestone. A task has a start and an end date (both included); a milestone a date. A task
 * that has members is a summary task: it spans what is under it, and its own dates do not count. The order of the
 * rows is the order of the diagram's nodes for the top level and the order of `members` under a summary task.
 * A `precedes` relation says that one row waits for another: FS (the usual: finish, then start), SS, FF, SF, with a
 * lag in days.
 */
import { dayNumber } from './dates.js';

export const ROW_KINDS = new Set(['task', 'milestone']);
export const DEPENDENCY_TYPES = ['FS', 'SS', 'FF', 'SF'];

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
        const kids = (element.members || []).filter((kid) => onDiagram.has(kid) && kid !== id && !parentOf.has(kid));
        for (const kid of kids) parentOf.set(kid, id);
        childrenOf.set(id, kids);
    }
    const rows = [];
    const seen = new Set();
    const visit = (id, depth) => {
        if (seen.has(id)) return;                 // a loop in `members` is cut where it would repeat
        seen.add(id);
        const kids = childrenOf.get(id) || [];
        rows.push({ id, element: elements.get(id), depth, parent: parentOf.get(id) ?? null, summary: kids.length > 0 });
        for (const kid of kids) visit(kid, depth + 1);
    };
    for (const id of shown) if (!parentOf.has(id)) visit(id, 0);
    for (const id of shown) visit(id, 0);         // what a loop kept out of reach still gets a row
    return { rows, parentOf, childrenOf };
}

/**
 * The days a row covers: { start, end } as day numbers (end included), or null when its dates are missing or wrong.
 * A summary task covers what is under it; a milestone one day.
 */
export function spanOf(id, elements, childrenOf, seen = new Set()) {
    const element = elements.get(id);
    if (!element || seen.has(id)) return null;
    seen.add(id);
    const kids = childrenOf.get(id) || [];
    if (kids.length) {
        const spans = kids.map((kid) => spanOf(kid, elements, childrenOf, seen)).filter(Boolean);
        if (spans.length) return { start: Math.min(...spans.map((s) => s.start)), end: Math.max(...spans.map((s) => s.end)) };
    }
    const start = dayNumber(element.start);
    if (start === null) return null;
    if (element.kind === 'milestone') return { start, end: start };
    const end = dayNumber(element.end);
    return { start, end: end === null || end < start ? start : end };
}

/** How far a row is done, 0…1: its own progress, or for a summary task the average of what is under it weighted by length. */
export function progressOf(id, elements, childrenOf) {
    const kids = childrenOf.get(id) || [];
    if (!kids.length) return Math.min(1, Math.max(0, (Number(elements.get(id)?.progress) || 0) / 100));
    let days = 0;
    let done = 0;
    for (const kid of kids) {
        const span = spanOf(kid, elements, childrenOf);
        const length = span ? span.end - span.start + 1 : 1;
        days += length;
        done += length * progressOf(kid, elements, childrenOf);
    }
    return days ? done / days : 0;
}

/** The leaves under a row (the row itself when nothing is under it). */
export function leavesOf(id, childrenOf, out = [], seen = new Set()) {
    if (seen.has(id)) return out;
    seen.add(id);
    const kids = childrenOf.get(id) || [];
    if (!kids.length) out.push(id);
    for (const kid of kids) leavesOf(kid, childrenOf, out, seen);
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
