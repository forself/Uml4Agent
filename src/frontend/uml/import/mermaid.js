/**
 * mermaid.js — Mermaid text → diagram descriptions (the IR of common.js). Pure, no DOM, no Mermaid runtime.
 *
 *   sequenceDiagram            → sequence diagram
 *   classDiagram               → class diagram        (read by the description reader of plantuml.js: same grammar family)
 *   stateDiagram / -v2         → state machine diagram (likewise)
 *   erDiagram                  → ER diagram: entities with their attributes and keys, relationships with cardinalities
 *   flowchart / graph          → flowchart: every node a step of the kind its brackets say, subgraphs as boundaries
 *   swimlane                   → the same, with the outermost subgraphs as lanes
 *   agentflow                  → a flowchart as well: its flows are boundaries, what is said about a step its description
 *   mindmap                    → mind map: the indentation says what is under what
 *   treeView                   → hierarchy chart: the indentation says it, or the branches drawn before the names
 *   timeline                   → timeline: periods with their events (sections are not kept)
 *   kanban                     → kanban board: columns with their cards (assigned, ticket, priority)
 *   … and the kinds that have a reader of their own (mermaid-kinds.js: gantt, block, zenuml, pie …)
 * Everything else has no counterpart here yet and is reported.
 * Styling (classDef, style, linkStyle, click, directives) is skipped. Lines that are not understood become issues.
 */
import { createIssues, createNodes, unquote, nameOf, textOf, oneLineEnd, shortEnough, replaceMarks, remembered, searcher, readSafely, limitsOf, MAX_TEXT } from './common.js';
import { parseData } from '../layout/charts/data-parse.js';
import { deepestParent } from './limits.js';
import { parseDescription } from './plantuml.js';
import { readerFor } from './mermaid-kinds.js';

const HEADERS = [
    [/^sequenceDiagram\b/i, 'sequence'], [/^classDiagram(-v2)?\b/i, 'class'], [/^stateDiagram(-v2)?\b/i, 'statemachine'],
    [/^erDiagram\b/i, 'er'], [/^(flowchart|graph|swimlane|agentflow)\b/i, 'flowchart'],
    [/^mindmap\b/i, 'mindmap'], [/^treeView\b/i, 'hierarchy'], [/^timeline\b/i, 'timeline'], [/^kanban\b/i, 'kanban'],
];
export const STYLING = /^(classDef|style|linkStyle|click|callback|link|links|properties|cssClass|accTitle|accDescr|autonumber|activate|deactivate|destroy)\b/i;
const ABOUT = /^acc(?:Title|Descr)\s*:/i;                 // for screen readers; there is no place for it here
const ABOUT_OPENS = /^accDescr\s*\{/i;                    // the same over several lines, up to the next }
const SETTINGS = /%%\{[\s\S]*?(\}%%|$)/g;               // %%{init: …}%% — see replaceMarks

/**
 * Lines of one Mermaid diagram without comments, directives and front matter: { lines: [{ n, text, indent }], title, settings }.
 * What follows on `json` or `yaml` is no Mermaid: `rest` then has it as it is written, and `lines` only the word.
 */
function prepare(text, issues, limits) {
    const raw = oneLineEnd(text).split('\n');
    const lines = [];
    const settings = [];                                  // the lines of the front matter and of the directives — see settingIn
    let title = '';
    let i = 0;
    while (i < raw.length && !raw[i].trim()) i += 1;
    if (raw[i]?.trim() === '---') {                       // front matter
        i += 1;
        while (i < raw.length && raw[i].trim() !== '---') {
            const m = /^\s*title:\s*(.+)$/.exec(raw[i]);
            if (m) title = nameOf(unquote(m[1]));
            if (!/^\s*#/.test(raw[i])) settings.push(raw[i]);
            i += 1;
        }
        i += 1;
    }
    let about = false;                                    // in `accDescr { … }`, which says what the picture shows
    let open = false;                                     // in a directive that goes on over several lines, before the diagram
    const end = raw.findLastIndex((line) => line.includes('}%%'));
    const lastBrace = raw.findLastIndex((line) => line.includes('}'));
    for (; i < raw.length; i += 1) {
        if (!shortEnough(raw[i], i + 1, issues, limits)) continue;
        if (!lines.length && i < end && /^\s*%%\{/.test(raw[i]) && !raw[i].includes('}%%')) open = true;
        if (open || raw[i].includes('%%{')) settings.push(raw[i]);
        if (open) { open = !raw[i].includes('}%%'); continue; }
        const line = replaceMarks(raw[i], SETTINGS, '}%%', '').replace(/%%.*$/, '').trim();
        if (about) { about = !line.includes('}'); continue; }
        if (ABOUT.test(line)) continue;
        if (ABOUT_OPENS.test(line)) {
            about = !line.includes('}') && i < lastBrace;
            if (!about && !line.includes('}')) issues.add('unparsed', i + 1, line);       // never closed: only this line is lost
            continue;
        }
        if (!line) continue;
        lines.push({ n: i + 1, text: line, indent: raw[i].replace(/\t/g, '    ').search(/\S/) });
        if (lines.length === 1 && readerFor(line)?.raw) return { lines, title, settings, rest: raw.slice(i + 1) };
    }
    return { lines, title, settings };
}

/** What the text sets under a name: `bitsPerRow: 16` in the front matter, `'bitsPerRow': 16` in a directive; null when it does not. */
function settingIn(settings, name) {
    const pattern = new RegExp(`\\b${name}['"]?\\s*:\\s*['"]?([^'",}\\s]+)`);
    for (const line of settings) {
        const m = pattern.exec(line);
        if (m) return m[1];
    }
    return null;
}

/* ───────────────────────── sequenceDiagram ───────────────────────── */

const SEQ_ARROW = /(<<-->>|<<->>|-->>|->>|--x|-x|--\)|-\)|-->|->)(?=[^:])/g;      // an arrow and somebody it goes to
const SEQ_KIND = { '->>': 'sync', '-->>': 'reply', '->': 'sync', '-->': 'reply', '-x': 'async', '--x': 'reply', '-)': 'async', '--)': 'async', '<<->>': 'sync', '<<-->>': 'reply' };
const SEQ_BLOCK = { loop: 'loop', alt: 'alt', opt: 'opt', par: 'par', critical: 'critical', break: 'break' };

/** `A->>+B: text` → { from, arrow, to, sign, label }, or null. A + before the name activates B, a - ends the activation of A. */
function readMessage(text) {
    SEQ_ARROW.lastIndex = 1;                              // somebody stands before the arrow
    const arrow = SEQ_ARROW.exec(text);
    if (!arrow) return null;
    const rest = text.slice(SEQ_ARROW.lastIndex);
    const colon = rest.indexOf(':');
    const [, sign, to] = /^(?:\s*([+-])(?=[\s\S]))?([\s\S]*)$/.exec(colon < 0 ? rest : rest.slice(0, colon));
    return { from: text.slice(0, arrow.index), arrow: arrow[1], to, sign: sign || '', label: colon < 0 ? '' : rest.slice(colon + 1) };
}

/** A statement without the ; it may end with (the one of a sign like #infin; or &amp; belongs to that, the one of R&D; does not). */
const withoutEnd = (text) => (text.endsWith(';') && !/(?:#\w+|&(?:amp|lt|gt|quot|nbsp));$/.test(text) ? text.slice(0, -1).trimEnd() : text);

/** The statements of a line that begins with one about an execution: `activate B; B-->>A: ho; deactivate B`. Any other line is one. */
const statementsOf = (line) => (/^(?:de)?activate\s/i.test(line.text)
    ? line.text.match(/(?:(?:#\w+|&(?:amp|lt|gt|quot|nbsp));|[^;])+/g).map((text) => ({ ...line, text: text.trim() })).filter(({ text }) => text)
    : [line]);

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
    for (const { n, text: written } of lines.flatMap(statementsOf)) {
        const text = withoutEnd(written);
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
        if ((m = /^(activate|deactivate)\s+(\S.*)$/i.exec(text))) { timeline.push({ t: m[1].toLowerCase(), key: ensure(m[2]), line: n }); continue; }
        if (STYLING.test(text)) continue;
        if ((m = readMessage(text))) {
            const from = ensure(m.from);
            const to = ensure(m.to);
            let kind = SEQ_KIND[m.arrow];
            if (pendingCreate === to) { kind = 'create'; pendingCreate = null; }
            timeline.push({ t: 'message', from, to, kind, label: nameOf(m.label), line: n });
            if (m.sign) timeline.push(m.sign === '+' ? { t: 'activate', key: to, line: n } : { t: 'deactivate', key: from, line: n });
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
        let text = raw.replace(/:::(?:\w|-(?![-.]))+/g, '');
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
// A@{ shape: … }: the names (and short names) of the newer syntax → the kind of step. In an agentflow they are also called
// after what they stand for: task (a plain step), tool, input, decision, refdoc, action
const FLOW_NAMED = [
    [/^(diam|diamond|decision|question)$/, 'decision'], [/^(stadium|terminal|pill)$/, 'terminator'],
    [/^(subproc|subprocess|subroutine|fr-rect|framed-rectangle|tool)$/, 'subprocess'], [/^(cyl|cylinder|database|db|das|lin-cyl|disk)$/, 'database'],
    [/^(circle|circ|sm-circ|small-circle|start|dbl-circ|double-circle|f-circ|filled-circle|junction|stop|fr-circ|framed-circle)$/, 'connector'],
    [/^(hex|hexagon|prepare|action)$/, 'preparation'], [/^(lean-r|lean-right|in-out|lean-l|lean-left|out-in|input)$/, 'data'],
    [/^(doc|document|docs|documents|st-doc|stacked-document|lin-doc|lined-document|refdoc)$/, 'document'],
    [/^(trap-t|manual|inv-trapezoid|trapezoid-top)$/, 'manualOperation'], [/^(sl-rect|manual-input|sloped-rectangle)$/, 'manualInput'],
];
const FLOW_STYLE = /^:::(?:\w|-(?![-.]))+/;                 // the name of a style ends where a line begins: A:::hot-->B
const FLOW_EDGE = /^\s*(?:~{3,}|[<ox]?(?:-{2,}|={2,}|-\.+-?)[>ox]?)/;
// (A --o B, A--oB: a line that ends in a dot; an o before a small letter begins a text, A --one--> B, unless the line
// begins with a dot as well, A o--ob. A dotted line ends in .-o)
const FLOW_TEXT_START = /\s*(?:<|([ox])(?!(?:--|==)\1))?(?:(?:--|==)(?![-=.>]|[ox][\s\p{Lu}\p{Lo}\d])|-\.(?![-=.>]))/yu;
const FLOW_TEXT_END = /-{2,}[>xo]?|={2,}[>xo]?|\.-+[>xo]?/y;
// in quotes a text may hold what ends one, -- "x -- 3" -->. (The end of the line comes before another quote does: one that
// belongs to the next step closes none, -- "yes --> B["Go"])
const FLOW_TEXT_QUOTED = /\s*"[^"]*"(?=[^"]*?(?:--|==|\.-))/y;
// … but where a quote was forgotten, what comes before the next one may be the rest of a line and the next step: "yes --> B["x == 1"]
const FLOW_TEXT_BEGINS = /(?:[\p{L}\p{N}_][[({>][[({/\\]*|[-=>xo]\||(?:--|==|-\.)\s*)"$/u;

/**
 * The searches that a chain of nodes and lines asks for again and again, from left to right: where the text of a line
 * can end, where a word ends, where a bracket is closed. The memory of each keeps a long chain from being searched to
 * its end at every step.
 */
function flowSearch(text) {
    const closing = new Map();
    return {
        unpaired: text.split('"').length % 2 === 0,
        textEnd: searcher(text, /--|==|\.-|\||(?<=[-=.－])>/g),        // (a > ends one only as the head of a broken line, ->)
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
    const mark = text[start - 1];                          // how it is drawn: - = or .
    FLOW_TEXT_QUOTED.lastIndex = start;
    const quoted = FLOW_TEXT_QUOTED.test(text) ? text.slice(start, FLOW_TEXT_QUOTED.lastIndex) : '';
    let end = search.textEnd(search.unpaired && FLOW_TEXT_BEGINS.test(quoted) && /(?:--|==)[-=>xo]|\.-/.test(quoted) ? start : start + quoted.length);
    if (mark !== '.' && text.startsWith('.--', end)) end += 1;                // -- done.-->: the full stop belongs to the text
    if (end <= start) return null;                         // no end, or nothing between the two
    FLOW_TEXT_END.lastIndex = end;
    if (!FLOW_TEXT_END.test(text)) return null;            // a | or a > comes first: not a text
    const to = FLOW_TEXT_END.lastIndex;
    // A -.x B --> C, A -.x B -. yes .-> C: no text, B is a step
    if (mark === '.' && /^[ox]\s/.test(text.slice(start, start + 2)) && (text[end] !== '.' || /-\.(?![-.>]|$)/.test(text.slice(start, end)))) return null;
    // with a sign in front it ends as it begins, A <-- text --> B; in A <-- B <-- C and A <-- B <--> C, B is a step too
    const sign = /[<ox]/.exec(text.slice(from, start))?.[0];
    if (sign && (text[end] !== mark || text[to - 1] !== (sign === '<' ? '>' : sign) || /<$|\s[ox]$/.test(text.slice(Math.max(start, end - 2), end)))) return null;
    let stop = end;                                        // a dotted line may also end in -.-> or ..->
    if (text[end] === '.') { while (text[stop - 1] === '.') stop -= 1; if (text[stop - 1] === '-') stop -= 1; }
    return stop <= start ? null : { drawn: text.slice(from, to), label: text.slice(start, stop) };
}

/* What Mermaid calls metadata: YAML in @{ … }, behind a node, or in a statement of its own for a node, a line or a group. */

const META_START = { quote: '', depth: 0, before: '{' };
// what only says how something looks; the rest says more about it (what an agent is told, which model, what a tool returns)
const META_LOOKS = new Set(['shape', 'label', 'labelType', 'icon', 'img', 'form', 'pos', 'w', 'h', 'constraint', 'class', 'style', 'view', 'algorithm', 'curve', 'animate', 'animation']);

/** Whether the ' at `i` opens a quote: another one follows on its line. Else it is an apostrophe ('Tis enough). */
const opensQuote = (text, i) => /^[^'\n]*'/.test(text.slice(i + 1, text.indexOf("'", i + 1) + 1));

/** Where the } of metadata is in a text that is read from `from` on, or -1; `state` then goes on with the next line. */
function metaEnd(text, from, state = { ...META_START }) {
    for (let i = from; i < text.length; i += 1) {
        const c = text[i];
        if (state.quote) { if (c === '\\' && state.quote === '"') i += 1; else if (c === state.quote) state.quote = ''; continue; }
        // (a quote in the middle of a word is an apostrophe; `before` stays what it is, so that '' within quotes opens them again)
        if ((c === '"' || (c === "'" && opensQuote(text, i))) && ':,[{\n'.includes(state.before)) { state.quote = c; continue; }
        if (c === '{') state.depth += 1;
        else if (c === '}') { if (!state.depth) return i; state.depth -= 1; }
        if (c === '\n' || c.trim()) state.before = c;
    }
    return -1;
}

/** What is known of metadata that a text, read from `from` on, begins and does not end; null when there are none. */
function openMeta(text, from) {
    const open = text.lastIndexOf('@{');
    const state = { ...META_START };
    // (an odd number of quotes before it: it stands in a text)
    return open < from || text.slice(from, open).split('"').length % 2 === 0 || metaEnd(text, open + 2, state) >= 0 ? null : state;
}

// the first " of a line, behind a blank, a bracket or a line, where one can open, and behind it what cannot follow the end of
// a text in metadata: it begins a text of its own, B{"Ready?"} (`you" and` ends one, `"one" shape: doc` can: a comma was forgotten)
const OWN_QUOTE = /^(?:[^"\\]|\\.)*(?<=[\s[({>|/\\=-])"(?:#|(?!\s+[\w-]+:)\s*[^\s,}\]:#])/;

/** The lines, with a statement whose metadata go over several of them as one. Metadata that are never closed stay as they are. */
function wholeMeta(lines) {
    const out = [];
    let never = 0;                                                       // how many were looked for to the end in vain: not more than twenty
    for (let i = 0; i < lines.length; i += 1) {
        const { n, text, indent } = lines[i];
        let last = i;
        let open = openMeta(text, 0);
        while (open) {
            let line = last;
            let end = -1;
            while (end < 0 && line + 1 < lines.length) {
                line += 1;
                if (open.quote && (lines[line].text.includes('@{') || OWN_QUOTE.test(lines[line].text))) break;    // the quote was never closed
                end = metaEnd(`\n${lines[line].text}`, 0, open);
            }
            if (end < 0) break;
            last = line;
            open = openMeta(lines[line].text, end);                      // } --> B@{ ends the one and begins the next
        }
        out.push(last === i ? lines[i] : { n, indent, text: [text, ...lines.slice(i + 1, last + 1).map((line) => ' '.repeat(Math.max(0, line.indent)) + line.text)].join('\n') });
        i = last;
        if (open && (never += 1) > 20) return [...out, ...lines.slice(last + 1)];
    }
    return out;
}

// a " that begins a text, behind a bracket or a line, and one that ends it, in front of a bracket or a line (in "--help" and
// "== 0" it begins one: right behind it, -- or == has to be the whole end of a line, "-->)
const TEXT_BEGINS = /(?:[[({>|]|\[[/\\]|--|==|-\.)\s*"[^"]*$/;
const TEXT_ENDS = /^[^"]*"(?:\s*(?:[/\\]?\]|[)}|]|-?\.+-)|\s+(?:--|==)|(?:--|==)(?:[-=>]|[xo](?!\p{Ll})))/u;

/** The lines, with a text in quotes that goes over several of them on one, A["first ⏎ second"]. A quote that is never closed costs its own line only. */
function wholeTexts(lines) {
    const out = [];
    for (let i = 0; i < lines.length; i += 1) {
        const parts = [lines[i].text];
        let last = i;
        let behind = lines[i].text;                                      // what stands behind the text before
        while (behind.split('"').length % 2 === 0 && TEXT_BEGINS.test(behind)) {
            let end = last + 1;
            while (end < lines.length && !lines[end].text.includes('"')) end += 1;
            if (!TEXT_ENDS.test(lines[end]?.text ?? '')) break;
            for (const { text } of lines.slice(last + 1, end + 1)) parts.push(text);
            behind = lines[end].text.slice(lines[end].text.indexOf('"') + 1);
            last = end;
        }
        out.push(last === i ? lines[i] : { ...lines[i], text: parts.join(' ') });
        i = last;
    }
    return out;
}

/** A value of metadata on one line; `room` = what is left of the text it goes into. */
function inWords(value, room) {
    room.left -= 2 + (value.text?.length ?? 0);
    if (!value.entries) return value.text;
    const out = [];
    for (const { key, value: held } of value.entries) {
        if (room.left <= 0) { out.push('…'); break; }
        out.push(key === undefined ? inWords(held, room) : `${key}: ${inWords(held, room)}`);
    }
    return out.join(', ');
}

/** What metadata say → { label, shape: the kind of step (each null when they do not say it), about: the rest, one `key: value` on a line }. */
function readMeta(inner) {
    const read = (text) => { const { value } = parseData(text); return value?.type === 'map' ? value.entries : null; };
    const lines = inner.split('\n').map((line) => line.trim()).filter(Boolean);
    // over several lines they are a file, in which a comma belongs to its text …
    // (unless the blank behind a colon was forgotten, `shape: doc, label:"Order"`: YAML takes all of that for the shape)
    const isRunOn = ({ key, value }) => (key === 'shape' ? !!value.text?.includes(':') : key === 'label' && /,\s*shape:\S/.test(value.text ?? ''));
    const asFile = (text) => { const found = text.includes('\n') ? read(text) : null; return found?.some(isRunOn) ? null : found; };
    const file = asFile(inner);
    // … unless commas part the entries, as in braces: the shape ends in one then, or every entry but the last
    const hasComma = ({ value }) => value.text?.endsWith(',');
    const isParted = file && (file.some((entry) => entry.key === 'shape' && hasComma(entry)) || (file.length > 1 && file.slice(0, -1).every(hasComma)));
    const margin = /^ *(?=\S)/m.exec(inner)?.[0] ?? '';                   // how far in the entries stand
    // a text that is all there is behind the colon, label: Rooms [1, 2]
    const alone = (found) => {
        const [{ key, value }, ...others] = found || [{}];
        return key !== 'shape' && !others.length && value?.text && inner.trim().replace(/^[\w-]+:\s*/, '') === value.text && !/,\s*[\w-]+:/.test(value.text) ? found : null;
    };
    // (the keys are the same either way; with others, a comma within a text was taken for one between two entries)
    const keys = (found) => found.map(({ key }) => key).join('\n');
    const braced = (text) => { const found = read(`{${text}}`); return found && (!file || keys(found) === keys(file)) ? found : null; };
    const entries = file && !isParted ? file
        : braced(`${inner}\n`) || braced(lines.map((line) => line.replace(/,$/, '')).join(', '))
        // (a text with a [ or a { in it does not go into braces: a file, without the commas the entries end with)
        || asFile(inner.replace(new RegExp(`^(${margin}[\\w-]+:(?! *[[{]).*),$(?!\\n${margin} )`, 'gm'), '$1')) || file
        || alone(read(inner));
    const looks = (key) => META_LOOKS.has(key.split(':')[0]);            // (`shape:doc` without a blank is one word of YAML)
    const said = (key) => entries.find((entry) => entry.key === key)?.value.text || null;
    let label, shape;
    if (entries && !entries.some(({ key }) => /^(?:label|shape):/.test(key))) [label, shape] = [said('label'), said('shape')];
    else {
        // written so that YAML does not read it: at least these two
        const text = /label:\s*"([^"]*)"|label:\s*([^,}]+)/.exec(inner);
        [label, shape] = [text ? text[1] ?? text[2] : null, /shape:\s*"?([\w-]+)/.exec(inner)?.[1] ?? null];
    }
    const room = { left: MAX_TEXT };
    // of what YAML does not read the text stays, when it says more than how something looks
    const unread = !entries && [...inner.matchAll(/(?:^|[\s,])([A-Za-z][\w-]*):/g)].some(([, key]) => !looks(key));
    return {
        label, shape: shape && (FLOW_NAMED.find(([pattern]) => pattern.test(shape)) || [null, 'process'])[1],
        about: unread ? inner.trim().slice(0, MAX_TEXT) : (entries || []).filter(({ key }) => !looks(key)).map(({ key, value }) => `${key}: ${inWords(value, room)}`).join('\n'),
    };
}

/** Add what metadata say to the description of an element: they may come in several statements, and twice. */
function describe(props, about) {
    if (about && !`\n${props.documentation ?? ''}\n`.includes(`\n${about}\n`)) props.documentation = [props.documentation, about].filter(Boolean).join('\n').slice(0, MAX_TEXT);
}

/** A statement without the metadata at its end: { text, meta }, meta = null when there are none. */
function takeMeta(text) {
    const open = text.endsWith('}') ? text.indexOf('@{') : -1;
    if (open < 0 || metaEnd(text, open + 2) !== text.length - 1) return { text, meta: null };
    return { text: text.slice(0, open).trimEnd(), meta: readMeta(text.slice(open + 2, -1)) };
}

const flowLabel = (label) => nameOf(unquote(label.trim()).replace(/^`|`$/g, ''));

/**
 * A node at the start of a text — the rest of a statement — with its id and what may follow on it: brackets with a text,
 * metadata → { id, text, type: the kind of step its shape stands for, about, rest } or null.
 */
function readFlowNode(source, search, length) {
    const s = source.trimStart();
    const id = FLOW_ID.exec(s);
    if (!id) return null;
    let rest = s.slice(id[0].length);
    let type = null;
    let label = null;
    let about = '';
    for (const [open, close, kind] of FLOW_SHAPES) {
        if (!rest.startsWith(open)) continue;
        const inner = rest.slice(open.length);
        const from = length - inner.length;                // where the inside starts in the whole statement
        const quoted = /^\s*"/.test(inner);                // quoted text may hold any bracket
        const quote = quoted ? inner.indexOf('"', inner.indexOf('"') + 1) : -1;
        if (quoted && quote < 0) continue;
        const endOf = (mark) => search.closing(mark, from + quote + 1) - from;
        const end = endOf(close);
        if (end < 0) continue;
        // [/ /] and [/ \] open alike, [\ \] and [\ /] too: it is the one that is closed first
        const twin = FLOW_SHAPES.find((shape) => shape[0] === open && shape[1] !== close);
        const sooner = twin ? endOf(twin[1]) : -1;
        if (sooner >= 0 && sooner < end) continue;
        type = kind;
        label = inner.slice(0, end);
        rest = inner.slice(end + close.length);
        break;
    }
    rest = rest.replace(FLOW_STYLE, '');
    if (rest.startsWith('@{')) {                           // A@{ shape: diam, label: "Text" }
        const end = metaEnd(rest, 2);
        if (end < 0) return null;
        const meta = readMeta(rest.slice(2, end));
        type = meta.shape ?? type;
        label = meta.label ?? label;
        about = meta.about;
        rest = rest.slice(end + 1);
    }
    return { id: id[0], text: label === null ? null : flowLabel(label), type, about, rest: rest.replace(FLOW_STYLE, '') };
}

/** `key [Title]` or `Title` after the word subgraph → { key, name }. */
function readGroupTitle(text) {
    const box = /^([^\s[\]"]+)\s*\[([^\]]*)\]$/.exec(text);
    const title = box ? box[2].trim().replace(/^"|"$/g, '') : '"';
    return title.includes('"') ? { key: unquote(text), name: nameOf(unquote(text)) } : { key: box[1], name: nameOf(title) };
}

/**
 * flowchart, graph; swimlane, whose outer subgraphs are lanes; and agentflow, a flowchart of what an agent does. That has
 * three words more: `flow id["Name"] … end` is a subgraph, `global … end` names the steps that belong to none although
 * several use them, `connector id["Name"]` is a step that stands for a service. What the metadata say about a step
 * (instruction, model, params, connectorRef …) becomes its description; a flow that is shown collapsed is read open.
 */
function parseFlowchart(written, issues, limits) {
    const nodes = createNodes();
    const links = [];
    const groups = [];                // open subgraphs (keys); null = `global`
    const groupKeys = new Set();
    const lineIds = new Set();        // A e1@--> B
    const about = [];                 // [key of a subgraph, its metadata]
    let direction = null;
    const first = written[0]?.text || '';
    const header = /^(flowchart|graph|(?:swimlane|agentflow)(?:-beta)?)\s+(TB|TD|BT|LR|RL)\b/i.exec(first);
    if (header) direction = /LR|RL/i.test(header[2]) ? 'LR' : 'TB';
    const lanes = /^swimlane/i.test(first);
    const agents = /^agentflow/i.test(first);
    // `graph TD; A --> B`: the diagram may begin on the line of the word
    const behind = /^[\w-]+(?:\s+(?:TB|TD|BT|LR|RL))?\s*;\s*(\S.*)$/i.exec(first);
    const lines = wholeTexts(wholeMeta([...(behind ? [{ ...written[0], text: behind[1] }] : []), ...written.slice(1)]));
    /** `subgraph Name`, in an agentflow `flow id["Name"]` → { key, name, meta } or null. */
    const groupOf = (statement) => {
        const { text, meta } = takeMeta(statement);
        const m = /^subgraph\s+(.*)$/i.exec(text) || (agents ? /^flow\s+([\p{L}\p{N}_"].*)$/iu.exec(text) : null);
        return m && { ...readGroupTitle(m[1]), meta };
    };
    for (const { text } of lines) { const group = groupOf(text); if (group) groupKeys.add(group.key); }
    const touch = (ref, n) => {
        const node = nodes.ensure(ref.id, () => ({ kinds: ['flowStep'], props: { name: ref.id, stepType: 'process' }, parent: groups[groups.length - 1] ?? null, line: n }));
        if (ref.type) node.props.stepType = ref.type;
        if (groups[groups.length - 1] === null) { node.shared = true; node.parent = null; }
        // a node that was first named outside belongs to the subgraph that names it
        if (!node.parent && groups.length && !node.shared) node.parent = groups[groups.length - 1];
        if (ref.text) node.props.name = ref.text;
        describe(node.props, ref.about);
        return node.key;
    };
    const statements = (text) => {
        const parts = [];
        let current = '';
        let quoted = false;
        let closes = true;                                    // whether an @{ may still have its end
        for (let i = 0; i < text.length; i += 1) {
            const end = closes && !quoted && text.startsWith('@{', i) ? metaEnd(text, i + 2) : 0;
            if (end > 0) { current += text.slice(i, end + 1); i = end; continue; }
            closes &&= end === 0;
            if (text[i] === '"') quoted = !quoted;
            if (text[i] === ';' && !quoted) { parts.push(current); current = ''; } else current += text[i];
        }
        parts.push(current);
        return parts.map((part) => part.trim()).filter(Boolean);
    };
    for (const { n, text: line } of lines) {
        for (const statement of statements(line)) {
            const text = agents ? statement.replace(/^connector\s+(?=[\p{L}\p{N}_])/iu, '') : statement;
            const title = groupOf(text);
            if (title) {
                const key = `subgraph:${title.key}`;
                if (title.meta) about.push([key, title.meta]);
                // a subgraph is a box around some nodes: a boundary that holds them, or a lane. Lanes run the way the flow does
                const lane = lanes && !groups.length;
                nodes.ensure(key, () => ({ kinds: [lane ? 'flowLane' : 'boundary'], props: { name: title.name, orientation: lane && direction === 'LR' ? 'horizontal' : undefined }, parent: groups[groups.length - 1] ?? null, line: n }));
                groups.push(key);
                continue;
            }
            if (/^end$/i.test(text)) { groups.pop(); continue; }
            if (agents && /^global$/i.test(text)) { groups.push(null); continue; }
            if (/^direction\s/i.test(text) || STYLING.test(text) || /^class\s/.test(text)) continue;
            const own = takeMeta(text);                       // id@{ … }: about a line, or about a group
            if (own.meta && lineIds.has(own.text)) {
                if (own.meta.about || own.meta.label) issues.add('unparsed', n, text);      // a line has no place for it
                continue;
            }
            if (own.meta && groupKeys.has(own.text)) { about.push([`subgraph:${own.text}`, own.meta]); continue; }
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
                const keys = group.map((ref) => (groupKeys.has(ref.id) && !ref.type ? `subgraph:${ref.id}` : touch(ref, n)));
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
                if (word > text.length - rest.length && text[word] === '@' && /[-=.<ox~]/.test(text[word + 1] ?? '')) {
                    lineIds.add(text.slice(text.length - rest.length, word).trim());
                    rest = text.slice(word + 1);
                }
                const texted = readTextEdge(text, text.length - rest.length, search);
                const arrow = texted ? texted.drawn : FLOW_EDGE.exec(rest)?.[0];
                if (!arrow) { ok = false; break; }
                dashed = /^\s*[<ox]?-\./.test(arrow);                      // (not a . in the text: -- v1.0 -->)
                // what the line ends in: > an arrowhead, o a dot, x a cross — nothing: a plain line
                const drawn = arrow.trim();
                const head = (ch) => ({ '>': 'filledTriangle', '<': 'filledTriangle', o: 'filledCircle', x: 'cross' }[ch] || false);
                heads = { source: /^[<ox]/.test(drawn) ? head(drawn[0]) : false, target: head(drawn[drawn.length - 1]) };
                pendingLabel = texted ? nameOf(unquote(texted.label)) : '';
                rest = rest.slice(arrow.length);
                const piped = /^\s*\|(\s*"[^"]*"\s*|[^|]*)\|/.exec(rest);      // (in quotes it may hold a |)
                if (piped) { pendingLabel = nameOf(unquote(piped[1].trim())); rest = rest.slice(piped[0].length); }
                if (/~~~/.test(arrow)) previous = null;           // an invisible link only arranges
            }
            if (!ok) issues.add('unparsed', n, text);
        }
    }
    for (const [key, meta] of about) {
        const props = nodes.get(key)?.props;
        if (props && meta.label) props.name = flowLabel(meta.label);
        if (props) describe(props, meta.about);
    }
    return { nodes: nodes.list(), links, notes: [], direction };
}

/* ───────────────────────── mindmap, treeView, timeline, kanban ───────────────────────── */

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

/**
 * A tree view, mostly of folders and files: one item per line, under the nearest line above that is indented less, or
 * whose branch (├── └──) stands further to the left. The names stay as they are written: `__init__` is no emphasis. The
 * text behind `##` says more about an item; its icon and its class of styles are skipped.
 */
function parseTreeView(lines, issues, limits) {
    const nodes = createNodes();
    const links = [];
    const open = [];                  // [{ indent, key }], the way down to the line before
    for (const { n, text: written, indent: blanks } of lines) {
        const text = written.replace(/\t/g, '    ');
        const branch = /^[│┃\s]*(?:([├└┣┗])[─━]*|$)\s*/u.exec(text);
        if (branch && !branch[1]) continue;                          // nothing but the line down to the next branch
        const indent = branch ? blanks + text.search(/[├└┣┗]/u) + 1 : blanks;
        const body = branch ? text.slice(branch[0].length) : text;
        const quoted = /^"([^"]*)"\/?/.exec(body);                    // a / at the end marks a folder: it stays
        const rest = quoted ? body.slice(quoted[0].length) : body;
        const mark = rest.search(/(?:^|\s)(?::::|icon\(|##)/);
        const name = (quoted ? quoted[0].replace(/"/g, '') : mark < 0 ? rest : rest.slice(0, mark)).trim().slice(0, 512);
        const about = mark < 0 ? -1 : rest.indexOf('##', mark);
        if (!name) { issues.add('unparsed', n, written); continue; }
        while (open.length && open[open.length - 1].indent >= indent) open.pop();
        const key = `item:${n}`;
        nodes.ensure(key, () => ({ kinds: ['treeNode'], props: { name, documentation: about < 0 ? undefined : textOf(rest.slice(about + 2)) }, line: n }));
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
    const { lines, title, settings, rest: written } = prepare(text, issues, limits);
    const first = lines[0]?.text || '';
    const header = HEADERS.find(([pattern]) => pattern.test(first));
    const reader = header ? null : readerFor(first);
    if (reader) {
        const { type = reader.type, name = '', ...body } = reader.parse({ first, line: lines[0].n, lines: lines.slice(1), rest: written, setting: (key) => settingIn(settings, key), issues, limits });
        const known = title || name || issues.title || '';
        return { source: 'mermaid', name: known, ir: { type, name: known, direction: null, nodes: [], links: [], lifelines: [], timeline: [], notes: [], ...body }, issues: issues.list };
    }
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
    else if (kind === 'hierarchy') { type = 'hierarchy'; body = parseTreeView(rest, issues, limits); }
    else if (kind === 'timeline') { type = 'timeline'; body = parseTimeline(rest, issues); }
    else if (kind === 'kanban') { type = 'kanban'; body = rest.length ? parseKanban(rest) : { nodes: [], links: [], notes: [] }; }
    else { type = 'flowchart'; body = parseFlowchart(lines, issues, limits); }
    const name = title || issues.title || '';
    return { source: 'mermaid', name, ir: { type, name, direction: null, nodes: [], links: [], lifelines: [], timeline: [], notes: [], ...body }, issues: issues.list };
}
