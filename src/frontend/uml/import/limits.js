/**
 * limits.js — how much of a diagram text is read, and what happens to the rest (pure, no DOM).
 *
 *   LIMITS                                   the named limits; every reader takes others as `{ limits }` (tests do)
 *   limitDiagram(ir, issues, limits)         cut the description of one diagram (the IR of common.js) down to them
 *   limitTables(parsed, issues, limits)      the same for the tables of an SQL text (parse-sql.js)
 *   deepestParent(open, limits)              the item an outline item hangs under, however deep it is written
 *
 * The import runs in the tab's only thread, so a text must not be able to keep it busy for minutes: a few hundred
 * characters can describe ten thousand lines (`a & b & … --> c & d & …`). Whatever goes over a limit is left out and
 * reported as an issue with the line it starts at — never silently.
 *
 * A file at one of the limits takes seconds, not minutes: a few, and about ten when the names in it are as long and as
 * many as is allowed. "Largest seen" below is the largest value among the 876 files of the public corpus that
 * scripts/import-corpus.mjs is run with (documentation, examples and test files of PlantUML and Mermaid projects).
 */
export const LIMITS = Object.freeze({
    /** Characters of one file; of a Markdown text only its diagram blocks count. Largest seen: 17,601. */
    fileChars: 1_000_000,
    /** Characters of one line of a diagram; a name keeps 512 characters, a note 4,000. Largest seen: 169. */
    lineChars: 10_000,
    /** Diagrams of one file. Largest seen: 117 (the page that documents every kind of flowchart node). */
    diagrams: 500,
    /**
     * Shapes of one diagram: nodes, lifelines and notes. Largest seen: 500 (a file made to measure speed). Building and
     * arranging a diagram takes a time that grows with their square: about two seconds for this many.
     */
    nodes: 1_500,
    /** Lines of one diagram: relations, or the messages, references and fragments of a sequence. Largest seen: 499. */
    links: 2_000,
    /**
     * Once the diagrams of one file have this many shapes or lines in all, the next ones are not added: adding to a
     * document gets slower the more it holds. Largest seen: 500 shapes, 499 lines (that one file).
     */
    fileNodes: 3_000,
    fileLinks: 4_000,
    /**
     * The search for ways round other shapes, for all diagrams of one file: for every line that needs one, the points
     * of the search grid times the shapes near the line. This is a budget, not a cliff: in a diagram that needs more,
     * the lines with the most shapes near them stay straight. 125 million take two to five seconds. Largest seen: 122
     * million (437 such lines in a flowchart with 500 steps); an ordinary diagram needs less than one million.
     */
    routeWork: 125_000_000,
    /**
     * Foreign keys of one SQL text (its tables count as nodes). Two thousand take one to four seconds, the longer the
     * more of them a table has. Largest seen: 5. The length of an SQL text is not limited: it is split into words in
     * one pass, 20 million characters in a second, and a database dump is long because of its rows, not its tables.
     */
    foreignKeys: 2_000,
    /** Levels of nesting: boxes in boxes, fragments in fragments, branches of a mind map. Largest seen: 5. */
    depth: 60,
});

/** The entry of `open` — the way down to the line before, [{ key }] — that the next item hangs under, or null for a root. */
export function deepestParent(open, limits) {
    return open[Math.min(open.length, limits.depth - 1) - 1] || null;
}

/** Boxes in boxes: what lies deeper than the limit moves up, beside the innermost box the limit allows. */
function limitNesting(nodes, issues, limits) {
    const byKey = new Map(nodes.map((node) => [node.key, node]));
    const depthOf = new Map();
    const holderOf = (node) => (node.parent === null || node.parent === undefined ? null : byKey.get(node.parent) || null);
    for (const start of nodes) {
        const way = [];                                    // from this node up to one whose depth is known
        const seen = new Set();
        for (let node = start; node && !depthOf.has(node.key) && !seen.has(node.key); node = holderOf(node)) { way.push(node); seen.add(node.key); }
        for (const node of way.reverse()) {
            const holder = holderOf(node);
            const depth = holder ? (depthOf.get(holder.key) ?? 0) + 1 : 1;
            if (depth > limits.depth) {
                issues.count('too-deep', node.line);
                node.parent = holder.parent;
                if (node.region !== undefined) node.region = holder.region;
            }
            depthOf.set(node.key, Math.min(depth, limits.depth));
        }
    }
}

/** The time axis of a sequence: what goes over the number of lines is dropped, a fragment too deep is read through. */
function limitTimeline(timeline, issues, limits, dropped) {
    const out = [];
    const open = [];                                       // per open fragment: whether it is kept
    let count = 0;
    let depth = 0;
    for (const entry of timeline) {
        if (entry.t === 'close') { if (open.pop()) { depth -= 1; out.push(entry); } continue; }
        if (entry.t === 'else') { if (open[open.length - 1]) out.push(entry); continue; }
        const lost = entry.t === 'message' && (dropped.has(entry.from) || dropped.has(entry.to));
        if (lost || count >= limits.links) {
            issues.count('too-many-links', entry.line);
            if (entry.t === 'open') open.push(false);
            continue;
        }
        if (entry.t === 'open') {
            if (depth >= limits.depth) { issues.count('too-deep', entry.line); open.push(false); continue; }
            open.push(true);
            depth += 1;
        }
        count += 1;
        out.push(entry);
    }
    return out;
}

/**
 * Cut the description of one diagram down to the limits (in place). Shapes are kept in the order they were first
 * named; a line goes when one of its shapes does.
 * @returns {object} the same description
 */
export function limitDiagram(ir, issues, limits = LIMITS) {
    const dropped = new Set();
    let room = limits.nodes;
    for (const list of ['nodes', 'lifelines', 'notes']) {
        const items = ir[list];
        if (items.length > room) {
            const over = items.slice(room);
            issues.count('too-many-nodes', over[0].line, over.length);
            for (const item of over) if (item.key !== undefined) dropped.add(item.key);
            ir[list] = items.slice(0, room);
        }
        room -= ir[list].length;
    }
    if (dropped.size || ir.links.length > limits.links) {
        const links = [];
        for (const link of ir.links) {
            if (links.length < limits.links && !dropped.has(link.from) && !dropped.has(link.to)) links.push(link);
            else issues.count('too-many-links', link.line);
        }
        ir.links = links;
    }
    limitNesting(ir.nodes, issues, limits);
    ir.timeline = limitTimeline(ir.timeline, issues, limits, dropped);
    return ir;
}

/**
 * The tables of an SQL text within the limits, with the foreign keys there is room for. The parsed text stays as it is.
 * @returns {{ tables: object[], issues: object[] }}
 */
export function limitTables(parsed, issues, limits = LIMITS) {
    const nameOf = (name) => String(name).toLowerCase();
    const over = parsed.tables.slice(limits.nodes);
    if (over.length) issues.count('too-many-nodes', over[0].line, over.length);
    const dropped = new Set(over.map((table) => nameOf(table.name)));
    let room = limits.foreignKeys;
    const tables = parsed.tables.slice(0, limits.nodes).map((table) => {
        const foreignKeys = table.foreignKeys.filter((key) => {
            if (room > 0 && !dropped.has(nameOf(key.refTable))) { room -= 1; return true; }
            issues.count('too-many-links', key.line);
            return false;
        });
        return foreignKeys.length === table.foreignKeys.length ? table : { ...table, foreignKeys };
    });
    return { ...parsed, tables };
}
