/**
 * mermaid.js — Mermaid text → diagram descriptions (the IR of common.js). Pure, no DOM, no Mermaid runtime.
 *
 *   sequenceDiagram            → sequence diagram
 *   classDiagram               → class diagram        (read by the description reader of plantuml.js: same grammar family)
 *   stateDiagram / -v2         → state machine diagram (likewise)
 *   erDiagram                  → ER diagram: entities with their attributes and keys, relationships with cardinalities
 *   flowchart / graph          → flowchart: every node a step of the kind its brackets say, subgraphs as boundaries
 *   mindmap                    → mind map: the indentation says what is under what
 *   timeline                   → timeline: periods with their events (sections are not kept)
 *   kanban                     → kanban board: columns with their cards (assigned, ticket, priority)
 * Everything else (gantt, pie, journey, gitGraph, C4 …) has no counterpart here yet and is reported.
 * Styling (classDef, style, linkStyle, click, directives) is skipped. Lines that are not understood become issues.
 */
import { createIssues, createNodes, unquote, nameOf, textOf, oneLineEnd, shortEnough, replaceMarks, remembered, searcher, readSafely, limitsOf } from './common.js';
import { deepestParent } from './limits.js';
import { parseDescription } from './plantuml.js';

const HEADERS = [
    [/^sequenceDiagram\b/i, 'sequence'], [/^classDiagram(-v2)?\b/i, 'class'], [/^stateDiagram(-v2)?\b/i, 'statemachine'],
    [/^erDiagram\b/i, 'er'], [/^(flowchart|graph)\b/i, 'flowchart'],
    [/^mindmap\b/i, 'mindmap'], [/^timeline\b/i, 'timeline'], [/^kanban\b/i, 'kanban'],
];
const STYLING = /^(classDef|style|linkStyle|click|callback|link|links|properties|cssClass|accTitle|accDescr|autonumber|activate|deactivate|destroy)\b/i;
const SETTINGS = /%%\{[\s\S]*?(\}%%|$)/g;               // %%{init: …}%% — see replaceMarks

/** Lines of one Mermaid diagram without comments, directives and front matter: { lines: [{ n, text, indent }], title }. */
function prepare(text, issues, limits) {
    const raw = oneLineEnd(text).split('\n');
    const lines = [];
    let title = '';
    let i = 0;
    while (i < raw.length && !raw[i].trim()) i += 1;
    if (raw[i]?.trim() === '---') {                       // front matter
        i += 1;
        while (i < raw.length && raw[i].trim() !== '---') {
            const m = /^\s*title:\s*(.+)$/.exec(raw[i]);
            if (m) title = nameOf(unquote(m[1]));
            i += 1;
        }
        i += 1;
    }
    for (; i < raw.length; i += 1) {
        if (!shortEnough(raw[i], i + 1, issues, limits)) continue;
        const line = replaceMarks(raw[i], SETTINGS, '}%%', '').replace(/%%.*$/, '').trim();
        if (line) lines.push({ n: i + 1, text: line, indent: raw[i].replace(/\t/g, '    ').search(/\S/) });
    }
    return { lines, title };
}

/* ───────────────────────── sequenceDiagram ───────────────────────── */

const SEQ_ARROW = /(<<-->>|<<->>|-->>|->>|--x|-x|--\)|-\)|-->|->)(?=[^:])/g;      // an arrow and somebody it goes to
const SEQ_KIND = { '->>': 'sync', '-->>': 'reply', '->': 'sync', '-->': 'reply', '-x': 'async', '--x': 'reply', '-)': 'async', '--)': 'async', '<<->>': 'sync', '<<-->>': 'reply' };
const SEQ_BLOCK = { loop: 'loop', alt: 'alt', opt: 'opt', par: 'par', critical: 'critical', break: 'break' };

/** `A->>+B: text` → { from, arrow, to, label }, or null. A + or - before the name (de)activates; it is not kept. */
function readMessage(text) {
    SEQ_ARROW.lastIndex = 1;                              // somebody stands before the arrow
    const arrow = SEQ_ARROW.exec(text);
    if (!arrow) return null;
    const rest = text.slice(SEQ_ARROW.lastIndex);
    const colon = rest.indexOf(':');
    const to = (colon < 0 ? rest : rest.slice(0, colon)).replace(/^\s*[+-](?=[\s\S])/, '');
    return { from: text.slice(0, arrow.index), arrow: arrow[1], to, label: colon < 0 ? '' : rest.slice(colon + 1) };
}

function parseSequence(lines, issues) {
    const lifelines = createNodes();
    const timeline = [];
    const notes = [];
    const blocks = [];                // 'fragment' | 'skip' (box, rect): `end` closes the innermost
    let pendingCreate = null;
    let at = 0;                       // the line being read
    const ensure = (raw) => {
        const key = raw.trim();
        return lifelines.ensure(key, () => ({ props: { name: nameOf(key) }, line: at })).key;
    };
    for (const { n, text } of lines) {
        let m;
        at = n;
        // participant Alice@{ "type": "boundary" } — the newer way to say what kind of participant it is
        const typed = /^((?:create\s+)?(?:participant|actor)\s+[^\s@]+)@\{([^}]*)\}(.*)$/i.exec(text);
        const sortOf = typed ? (/"?type"?\s*:\s*"?(\w+)/.exec(typed[2]) || [])[1]?.toLowerCase() : null;
        const aliasOf = typed ? (/"?alias"?\s*:\s*"([^"]*)"/.exec(typed[2]) || [])[1] : null;
        if ((m = /^(create\s+)?(participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/i.exec(typed ? `${typed[1]}${typed[3]}` : text))) {
            const node = lifelines.ensure(m[3], () => ({ props: {}, line: n }));
            node.props.name = nameOf(unquote(m[4] || aliasOf || m[3]));
            if (m[2].toLowerCase() === 'actor' || sortOf === 'actor') node.props.isActor = true;
            else if (sortOf && sortOf !== 'participant') node.props.stereotypes = [sortOf];
            if (m[1]) pendingCreate = node.key;
            continue;
        }
        if ((m = /^(loop|alt|opt|par|critical|break)(?:\s+(.*))?$/i.exec(text))) {
            timeline.push({ t: 'open', operator: SEQ_BLOCK[m[1].toLowerCase()], guard: nameOf(m[2] || ''), line: n });
            blocks.push('fragment');
            continue;
        }
        if ((m = /^(else|and|option)(?:\s+(.*))?$/i.exec(text))) {
            if (blocks[blocks.length - 1] === 'fragment') timeline.push({ t: 'else', guard: nameOf(m[2] || ''), line: n }); else issues.add('unparsed', n, text);
            continue;
        }
        if (/^(box|rect)\b/i.test(text)) { blocks.push('skip'); continue; }
        if (/^end$/i.test(text)) { if (blocks.pop() === 'fragment') timeline.push({ t: 'close', line: n }); continue; }
        if ((m = /^note\s+(?:right of|left of|over)\s([^:]+):(.*)$/i.exec(text))) { notes.push({ text: textOf(m[2]), target: ensure(m[1].split(',')[0]), line: n }); continue; }
        if ((m = /^title:?\s+(.+)$/i.exec(text))) { issues.title = nameOf(m[1]); continue; }
        if (STYLING.test(text)) continue;
        if ((m = readMessage(text))) {
            const from = ensure(m.from);
            const to = ensure(m.to);
            let kind = SEQ_KIND[m.arrow];
            if (pendingCreate === to) { kind = 'create'; pendingCreate = null; }
            timeline.push({ t: 'message', from, to, kind, label: nameOf(m.label), line: n });
            continue;
        }
        issues.add('unparsed', n, text);
    }
    while (blocks.length) if (blocks.pop() === 'fragment') timeline.push({ t: 'close', line: 0 });
    return { lifelines: lifelines.list(), timeline, notes };
}

/* ───────────────────────── classDiagram / stateDiagram: rewritten for the description reader ───────────────────────── */

function toDescription(lines, type, issues) {
    const out = [];
    let direction = null;
    let noteCount = 0;
    for (const { n, text: raw } of lines) {
        let text = raw.replace(/:::[\w-]+/g, '');
        let m;
        if ((m = /^direction\s+(TB|TD|BT|LR|RL)$/i.exec(text))) { direction = /LR|RL/i.test(m[1]) ? 'LR' : 'TB'; continue; }
        if (STYLING.test(text) || /^class\s[\w,\s]+\s\w+$/.test(text) && type === 'statemachine') continue;
        if ((m = /^<<([^<>]+)>>\s+(\S+)$/.exec(text))) { out.push({ n, text: `${m[2]} : <<${m[1].trim() || m[1].slice(-1)}>>` }); continue; }      // an annotation of its own
        if ((m = /^note\s+for\s+(\S+)\s+"([^"]*)"$/i.exec(text))) text = `note right of ${m[1]} : ${m[2]}`;
        else if ((m = /^note\s+"([^"]*)"$/i.exec(text))) { noteCount += 1; text = `note "${m[1]}" as mermaid_note_${noteCount}`; }
        if (type === 'class') {
            text = text.replace(/^class\s+([^\s~{["]+)\s*\["([^"]*)"\]/, 'class "$2" as $1').replace(/^(class\s+\S+?)~([^~]*)~/, '$1<$2>');
            if (text.endsWith('}') && (m = /^(class\s+\S+(?:\s+as\s+\S+)?)\s*\{(.+)$/.exec(text.slice(0, -1)))) {       // a body on one line
                out.push({ n, text: `${m[1]} {` });
                for (const part of m[2].split(';')) if (part.trim()) out.push({ n, text: part.trim() });
                out.push({ n, text: '}' });
                continue;
            }
        }
        out.push({ n, text });
    }
    return { ...parseDescription(out, type, issues), direction };
}

/* ───────────────────────── erDiagram ───────────────────────── */

const ER_LINK = /^("[^"]+"|[\w.-]+)\s*(\|\||\|o|\}\||\}o)(--|\.\.)(\|\||o\||\|\{|o\{)\s*("[^"]+"|[\w.-]+)\s*(?::\s*(.*))?$/;
const ER_MANY = { '||': 'one', '|o': 'zeroOrOne', 'o|': 'zeroOrOne', '}|': 'oneOrMany', '|{': 'oneOrMany', '}o': 'zeroOrMany', 'o{': 'zeroOrMany' };

function parseEr(lines, issues) {
    const nodes = createNodes();
    const links = [];
    let open = null;
    const entity = (raw, n) => nodes.ensure(unquote(raw), () => ({ kinds: ['entity'], props: { name: nameOf(unquote(raw)) }, parent: null, line: n }));
    for (const { n, text: raw } of lines) {
        const text = raw.replace(/:::[\w-]+(?:\s*,\s*[\w-]+)*/g, '');
        let m;
        if (open) {
            if (text === '}') { open = null; continue; }
            if ((m = /^(\S+)\s+(\S+)((?:\s+(?:PK|FK|UK)(?:\s*,\s*(?:PK|FK|UK))*)?)(?:\s+"([^"]*)")?$/.exec(text))) {
                const attribute = { name: nameOf(m[2]), type: nameOf(m[1]) };
                const keys = m[3].split(/[\s,]+/).filter(Boolean);
                if (keys.length) attribute.keys = ['PK', 'FK', 'UK'].filter((key) => keys.includes(key));
                (open.props.attributes = open.props.attributes || []).push(attribute);
            } else issues.add('unparsed', n, text);
            continue;
        }
        if ((m = ER_LINK.exec(text))) {
            const from = entity(m[1], n);
            const to = entity(m[5], n);
            links.push({
                from: from.key, to: to.key, kinds: ['relationship'], label: nameOf(unquote(m[6] || '')), dashed: m[3] === '..',
                cardinality: { source: ER_MANY[m[2]], target: ER_MANY[m[4]] }, line: n,
            });
            continue;
        }
        if ((m = /^("[^"]+"|[\w.-]+)(?:\s*\["?([^"\]]*)"?\])?\s*\{$/.exec(text))) { open = entity(m[1], n); if (m[2]) open.props.name = nameOf(m[2]); continue; }
        if ((m = /^("[^"]+"|[\w.-]+)$/.exec(text)) && !STYLING.test(text)) { entity(m[1], n); continue; }
        if (STYLING.test(text) || /^direction\b/i.test(text)) continue;
        issues.add('unparsed', n, text);
    }
    return { nodes: nodes.list(), links, notes: [] };
}

/* ───────────────────────── flowchart ───────────────────────── */

const FLOW_ID = /^[\p{L}\p{N}_]+(?:[.-][\p{L}\p{N}_]+)*/u;
// opening bracket → [closing bracket, the kind of step the shape is]
const FLOW_SHAPES = [
    ['(((', ')))', 'connector'], ['((', '))', 'connector'], ['([', '])', 'terminator'], ['[[', ']]', 'subprocess'],
    ['[(', ')]', 'database'], ['[/', '/]', 'data'], ['[/', '\\]', 'process'], ['[\\', '\\]', 'data'], ['[\\', '/]', 'manualOperation'],
    ['{{', '}}', 'preparation'], ['{', '}', 'decision'], ['(', ')', 'process'], ['[', ']', 'process'], ['>', ']', 'process'],
];
// A@{ shape: … }: the names (and short names) of the newer syntax → the kind of step
const FLOW_NAMED = [
    [/^(diam|diamond|decision|question)$/, 'decision'], [/^(stadium|terminal|pill)$/, 'terminator'],
    [/^(subproc|subprocess|subroutine|fr-rect|framed-rectangle)$/, 'subprocess'], [/^(cyl|cylinder|database|db|das|lin-cyl|disk)$/, 'database'],
    [/^(circle|circ|sm-circ|small-circle|start|dbl-circ|double-circle|f-circ|filled-circle|junction|stop|fr-circ|framed-circle)$/, 'connector'],
    [/^(hex|hexagon|prepare)$/, 'preparation'], [/^(lean-r|lean-right|in-out|lean-l|lean-left|out-in)$/, 'data'],
    [/^(doc|document|docs|documents|st-doc|stacked-document|lin-doc|lined-document)$/, 'document'],
    [/^(trap-t|manual|inv-trapezoid|trapezoid-top)$/, 'manualOperation'], [/^(sl-rect|manual-input|sloped-rectangle)$/, 'manualInput'],
];
const FLOW_EDGE = /^\s*[<ox]?(?:-{2,}|={2,}|-\.+-?|~{3,})[>ox]?/;
const FLOW_TEXT_START = /\s*(?:--|==|-\.)(?![-=.>])/y;
const FLOW_TEXT_END = /-{2,}>?|={2,}>?|\.-+>?/y;

/**
 * The searches that a chain of nodes and lines asks for again and again, from left to right: where the text of a line
 * can end, where a word ends, where a bracket is closed. The memory of each keeps a long chain from being searched to
 * its end at every step.
 */
function flowSearch(text) {
    const closing = new Map();
    return {
        textEnd: searcher(text, /--|==|\.-|[|>]/g),
        wordEnd: searcher(text, /[^\p{L}\p{N}_-]/gu),
        closing(mark, from) {
            if (!closing.has(mark)) closing.set(mark, remembered((at) => text.indexOf(mark, at)));
            return closing.get(mark)(from);
        },
    };
}

/** A line with its text written into it, `-- text -->`, at `from`: { drawn, label }, or null. */
function readTextEdge(text, from, search) {
    FLOW_TEXT_START.lastIndex = from;
    if (!FLOW_TEXT_START.test(text)) return null;
    const start = FLOW_TEXT_START.lastIndex;
    const end = search.textEnd(start);
    if (end <= start) return null;                         // no end, or nothing between the two
    FLOW_TEXT_END.lastIndex = end;
    if (!FLOW_TEXT_END.test(text)) return null;            // a | or a > comes first: not a text
    return { drawn: text.slice(from, FLOW_TEXT_END.lastIndex), label: text.slice(start, end) };
}

/** A node at the start of a text — the rest of a statement — with its id and optional shape and text → { id, text, shape entry, rest } or null. */
function readFlowNode(source, search, length) {
    const s = source.trimStart();
    const id = FLOW_ID.exec(s);
    if (!id) return null;
    let rest = s.slice(id[0].length);
    let shape = null;
    let label = null;
    if (/^@\{/.test(rest)) {                               // A@{ shape: diam, label: "Text" }
        const close = rest.indexOf('}');
        if (close < 0) return null;
        const inner = rest.slice(2, close);
        const text = /label:\s*"([^"]*)"|label:\s*([^,}]+)/.exec(inner);
        label = text ? (text[1] ?? text[2]) : null;
        const named = /shape:\s*"?([\w-]+)/.exec(inner)?.[1] || '';
        shape = ['@', '}', (FLOW_NAMED.find(([pattern]) => pattern.test(named)) || [null, 'process'])[1]];
        rest = rest.slice(close + 1);
    } else {
        for (const entry of FLOW_SHAPES) {
            if (!rest.startsWith(entry[0])) continue;
            const inner = rest.slice(entry[0].length);
            const from = length - inner.length;            // where the inside starts in the whole statement
            let end;
            if (/^\s*"/.test(inner)) {                     // quoted text may hold any bracket
                const quote = inner.indexOf('"', inner.indexOf('"') + 1);
                end = quote < 0 ? -1 : search.closing(entry[1], from + quote + 1) - from;
            } else end = search.closing(entry[1], from) - from;
            if (end < 0) continue;
            shape = entry;
            label = inner.slice(0, end);
            rest = inner.slice(end + entry[1].length);
            break;
        }
    }
    rest = rest.replace(/^:::[\w-]+/, '');
    return { id: id[0], text: label === null ? null : nameOf(unquote(label.trim()).replace(/^`|`$/g, '')), shape, rest };
}

/** `key [Title]` or `Title` after the word subgraph → { key, name }. */
function readGroupTitle(text) {
    const box = /^([^\s[\]"]+)\s*\[([^\]]*)\]$/.exec(text);
    const title = box ? box[2].trim().replace(/^"|"$/g, '') : '"';
    return title.includes('"') ? { key: unquote(text), name: nameOf(unquote(text)) } : { key: box[1], name: nameOf(title) };
}

function parseFlowchart(lines, issues, limits) {
    const nodes = createNodes();
    const links = [];
    const groups = [];                // open subgraphs (keys)
    const groupKeys = new Set();
    let direction = null;
    const header = /^(?:flowchart|graph)\s+(TB|TD|BT|LR|RL)\b/i.exec(lines[0]?.text || '');
    if (header) direction = /LR|RL/i.test(header[1]) ? 'LR' : 'TB';
    for (const { text } of lines.slice(1)) {
        const m = /^subgraph\s+(.*)$/i.exec(text);
        if (m) groupKeys.add(readGroupTitle(m[1]).key);
    }
    const touch = (ref, n) => {
        const node = nodes.ensure(ref.id, () => ({ kinds: ['flowStep'], props: { name: ref.id, stepType: 'process' }, parent: groups[groups.length - 1] ?? null, line: n }));
        if (ref.shape) node.props.stepType = ref.shape[2];
        // a node that was first named outside belongs to the subgraph that names it
        if (!node.parent && groups.length) node.parent = groups[groups.length - 1];
        if (ref.text) node.props.name = ref.text;
        return node.key;
    };
    const statements = (text) => {
        const parts = [];
        let current = '';
        let quoted = false;
        for (const ch of text) {
            if (ch === '"') quoted = !quoted;
            if (ch === ';' && !quoted) { parts.push(current); current = ''; } else current += ch;
        }
        parts.push(current);
        return parts.map((part) => part.trim()).filter(Boolean);
    };
    for (const { n, text: line } of lines.slice(1)) {
        for (const text of statements(line)) {
            let m;
            if ((m = /^subgraph\s+(.*)$/i.exec(text))) {
                const title = readGroupTitle(m[1]);
                const key = `subgraph:${title.key}`;
                // a subgraph is a box around some nodes: a boundary that holds them
                nodes.ensure(key, () => ({ kinds: ['boundary'], props: { name: title.name }, parent: groups[groups.length - 1] ?? null, line: n }));
                groups.push(key);
                continue;
            }
            if (/^end$/i.test(text)) { groups.pop(); continue; }
            if (/^direction\s/i.test(text) || STYLING.test(text) || /^class\s/.test(text)) continue;
            // a chain: nodes (& nodes) edge nodes (& nodes) edge … — `rest` is always the end of `text`
            const search = flowSearch(text);
            let rest = text;
            let previous = null;
            let pendingLabel = '';
            let dashed = false;
            let heads = null;
            let ok = true;
            for (;;) {
                const group = [];
                for (;;) {
                    const ref = readFlowNode(rest, search, text.length);
                    if (!ref) { ok = false; break; }
                    group.push(ref);
                    rest = ref.rest.trimStart();
                    if (!rest.startsWith('&')) break;
                    rest = rest.slice(1);
                }
                if (!ok) break;
                // a link may end at a subgraph: at the boundary that stands for it
                const keys = group.map((ref) => (groupKeys.has(ref.id) && !ref.shape ? `subgraph:${ref.id}` : touch(ref, n)));
                if (previous) {
                    // every node before the line with every node after it: a product, so it is counted before it is built
                    const room = Math.max(0, limits.links - links.length);
                    const wanted = previous.length * keys.length;
                    if (wanted > room) issues.count('too-many-links', n, wanted - room);
                    for (let i = 0; i < Math.min(wanted, room); i += 1) {
                        links.push({ from: previous[Math.floor(i / keys.length)], to: keys[i % keys.length], kinds: ['flow'], label: pendingLabel, dashed, heads, line: n });
                    }
                }
                previous = keys;
                if (!rest) break;
                const word = search.wordEnd(text.length - rest.length);                    // an edge with an id: A e1@--> B
                if (word > text.length - rest.length && text[word] === '@' && /[-=.<ox~]/.test(text[word + 1] ?? '')) rest = text.slice(word + 1);
                const texted = readTextEdge(text, text.length - rest.length, search);
                const arrow = texted ? texted.drawn : FLOW_EDGE.exec(rest)?.[0];
                if (!arrow) { ok = false; break; }
                dashed = arrow.includes('.');
                // what the line ends in: > an arrowhead, o a dot, x a cross — nothing: a plain line
                const drawn = arrow.trim();
                const head = (ch) => ({ '>': 'filledTriangle', '<': 'filledTriangle', o: 'filledCircle', x: 'cross' }[ch] || false);
                heads = { source: /^[<ox]/.test(drawn) ? head(drawn[0]) : false, target: head(drawn[drawn.length - 1]) };
                pendingLabel = texted ? nameOf(unquote(texted.label)) : '';
                rest = rest.slice(arrow.length);
                const piped = /^\s*\|([^|]*)\|/.exec(rest);
                if (piped) { pendingLabel = nameOf(unquote(piped[1].trim())); rest = rest.slice(piped[0].length); }
                if (/~~~/.test(arrow)) previous = null;           // an invisible link only arranges
            }
            if (!ok) issues.add('unparsed', n, text);
        }
    }
    return { nodes: nodes.list(), links, notes: [], direction };
}

/* ───────────────────────── mindmap, timeline, kanban ───────────────────────── */

const labelOf = (text) => nameOf(unquote(String(text).trim()).replace(/^`|`$/g, ''));

/** A mind map: one node per line, under the nearest line above that is indented less. */
function parseMindmap(lines, issues, limits) {
    const nodes = createNodes();
    const links = [];
    const open = [];                  // [{ indent, key }], the way down to the line before
    for (const { n, text, indent } of lines) {
        if (/^::icon\(/.test(text) || /^:::/.test(text) || STYLING.test(text)) continue;
        const shaped = /^([\p{L}\p{N}_-]*)\s*(\(\(|\)\)|\{\{|\(|\)|\[)([\s\S]*?)(\)\)|\(\(|\}\}|\)|\(|\])$/u.exec(text.replace(/:::[\w-]+\s*$/, '').trim());
        const name = labelOf(shaped ? shaped[3] : text);
        while (open.length && open[open.length - 1].indent >= indent) open.pop();
        const key = `topic:${n}`;
        nodes.ensure(key, () => ({ kinds: ['treeNode'], props: { name }, line: n }));
        const above = deepestParent(open, limits);
        if (above) links.push({ from: above.key, to: key, kinds: ['parentOf'], label: '', line: n });
        if (open.length >= limits.depth) issues.count('too-deep', n);
        open.push({ indent, key });
    }
    return { nodes: nodes.list(), links, notes: [] };
}

/** The parts of a timeline line: cut at every colon that has a blank on one of its sides ("10:30" is one part). */
function timelineParts(text) {
    const parts = [];
    let start = 0;
    for (let colon = text.indexOf(':'); colon >= 0; colon = text.indexOf(':', Math.max(start, colon + 1))) {
        let end = colon;
        while (end > start && /\s/.test(text[end - 1])) end -= 1;
        let next = colon + 1;
        while (next < text.length && /\s/.test(text[next])) next += 1;
        if (end === colon && next === colon + 1) continue;
        parts.push(text.slice(start, end));
        start = next;
    }
    parts.push(text.slice(start));
    return parts;
}

/** A timeline: `period : event : event`; a line that starts with a colon adds events to the period above. */
function parseTimeline(lines, issues) {
    const nodes = createNodes();
    let period = null;
    let count = 0;
    const event = (text, n) => {
        const name = labelOf(text);
        if (!name || !period) return;
        count += 1;
        nodes.ensure(`event:${count}`, () => ({ kinds: ['periodEvent'], props: { name }, parent: period, line: n }));
    };
    for (const { n, text } of lines) {
        let m;
        if ((m = /^title:?\s+(.+)$/i.exec(text))) { issues.title = nameOf(m[1]); continue; }
        if (/^section\b/i.test(text) || STYLING.test(text)) continue;
        if (/^:/.test(text)) { for (const part of timelineParts(text.replace(/^:\s*/, ''))) event(part, n); continue; }
        const parts = timelineParts(text);
        period = `period:${n}`;
        nodes.ensure(period, () => ({ kinds: ['period'], props: { name: labelOf(parts[0]) }, line: n }));
        for (const part of parts.slice(1)) event(part, n);
    }
    return { nodes: nodes.list(), links: [], notes: [] };
}

/** A kanban board: the lines indented least are the columns, the lines under a column its cards. */
function parseKanban(lines) {
    const nodes = createNodes();
    const base = lines.reduce((least, line) => Math.min(least, line.indent), Infinity);
    let column = null;
    for (const { n, text, indent } of lines) {
        if (STYLING.test(text)) continue;
        const at = text.endsWith('}') ? text.indexOf('@{') : -1;             // @{ assigned: 'Noor', priority: 'High' }
        const meta = at < 0 ? null : text.slice(at + 2, -1);
        const body = (at < 0 ? text : text.slice(0, at)).trim();
        const shaped = /^([\p{L}\p{N}_-]*)\s*\[([\s\S]*)\]$/u.exec(body);
        const name = labelOf(shaped ? shaped[2] : body);
        if (indent <= base || !column) {
            column = `column:${n}`;
            nodes.ensure(column, () => ({ kinds: ['kanbanColumn'], props: { name }, line: n }));
            continue;
        }
        const value = (key) => {
            const found = meta === null ? null : new RegExp(`${key}:\\s*(?:'([^']*)'|"([^"]*)"|([^,}]+))`).exec(meta);
            return found ? nameOf(found[1] ?? found[2] ?? found[3]) : undefined;
        };
        nodes.ensure(`card:${n}`, () => ({ kinds: ['kanbanCard'], props: { name, assignee: value('assigned'), ticket: value('ticket'), priority: value('priority') }, parent: column, line: n }));
    }
    return { nodes: nodes.list(), links: [], notes: [] };
}

/* ───────────────────────── entry ───────────────────────── */

/**
 * The diagram of a Mermaid text (a `.mmd` file or the content of a ```mermaid block).
 * @param {object} [options] { limits }: other limits than those of limits.js
 * @returns {{ source: 'mermaid', name: string, ir: object|null, issues: { code, line, detail }[] }[]} always one entry
 */
export function parseMermaid(text, { limits = null } = {}) {
    const issues = createIssues();
    const within = limitsOf(limits);
    return [readSafely('mermaid', '', 1, issues, within, () => readMermaid(text, issues, within))];
}

function readMermaid(text, issues, limits) {
    const { lines, title } = prepare(text, issues, limits);
    const first = lines[0]?.text || '';
    const header = HEADERS.find(([pattern]) => pattern.test(first));
    if (!header) {
        issues.add(lines.length ? 'unsupported' : 'empty', lines[0]?.n ?? 0, first.split(/\s/)[0] || '');
        return { source: 'mermaid', name: title, ir: null, issues: issues.list };
    }
    const kind = header[1];
    const rest = lines.slice(1);
    let body;
    let type;
    if (kind === 'sequence') { type = 'sequence'; body = parseSequence(rest, issues); }
    else if (kind === 'class') { type = 'class'; body = toDescription(rest, 'class', issues); }
    else if (kind === 'statemachine') { type = 'statemachine'; body = toDescription(rest, 'statemachine', issues); }
    else if (kind === 'er') { type = 'er'; body = parseEr(rest, issues); }
    else if (kind === 'mindmap') { type = 'mindmap'; body = parseMindmap(rest, issues, limits); }
    else if (kind === 'timeline') { type = 'timeline'; body = parseTimeline(rest, issues); }
    else if (kind === 'kanban') { type = 'kanban'; body = rest.length ? parseKanban(rest) : { nodes: [], links: [], notes: [] }; }
    else { type = 'flowchart'; body = parseFlowchart(lines, issues, limits); }
    const name = title || issues.title || '';
    return { source: 'mermaid', name, ir: { type, name, direction: null, nodes: [], links: [], lifelines: [], timeline: [], notes: [], ...body }, issues: issues.list };
}
