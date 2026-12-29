/**
 * mermaid-plan.js — Mermaid's Gantt charts and block diagrams → diagram descriptions (the IR of common.js). Pure, no DOM.
 *
 *   gantt   `Build :active, b1, after a1, 5d` under `section …`. Dates, days off and what waits for what are worked
 *           out in gantt-text.js; what only concerns the look of the axis is skipped.
 *   block   `columns 3`, then blocks in the order they fill the grid: `a["Front desk"]:2 space b`, `block … end` around
 *           others, `a -- "asks" --> b`. The places are the source's own: every node says its cell (`at`).
 */
import { createNodes, nameOf } from './common.js';
import { DAY, WEEKDAYS, createCalendar, planOf, readDate, readLength, schedule, todayAt } from './gantt-text.js';

const TAGS = new Set(['active', 'done', 'crit', 'milestone', 'vert']);
const AFTER = /^after\s+(\S.*)$/i;
const UNTIL = /^until\s+(\S.*)$/i;
/** Lines about the axis, the line of today, and what a click does. */
const AXIS = new Set(['axisformat', 'tickinterval', 'todaymarker', 'topaxis', 'displaymode', 'click']);

export function parseGantt({ line: at, lines, issues }) {
    const tasks = [];
    const daysOff = [];                                                 // { n, words, off }
    let name = '';
    let format = 'YYYY-MM-DD';
    let formatLine = at;
    let weekend = [6, 0];
    let inclusive = false;
    let group = null;
    for (const { n, text } of lines) {
        const [, word = '', rest = ''] = /^([A-Za-z]+)(?:\s+(\S.*))?$/.exec(text) || [];
        const key = word.toLowerCase();
        if (AXIS.has(key) || (key === 'weekday' && WEEKDAYS.includes(rest.toLowerCase()))) continue;
        if (key === 'title') name = nameOf(rest);
        else if (key === 'dateformat') { format = rest; formatLine = n; }
        else if (key === 'inclusiveenddates') inclusive = true;
        else if (key === 'excludes' || key === 'includes') daysOff.push({ n, words: rest, off: key === 'excludes' });
        else if (key === 'weekend' && /^(friday|saturday)$/i.test(rest)) weekend = rest.toLowerCase() === 'friday' ? [5, 6] : [6, 0];
        else if (key === 'section') group = rest ? { key: `section ${n}`, name: nameOf(rest), line: n } : null;
        else {
            const colon = text.indexOf(':');
            if (colon < 1) { issues.add('unparsed', n, text); continue; }
            const items = text.slice(colon + 1).split(/[#;]/, 1)[0].split(',').map((item) => item.trim()).filter(Boolean);
            const tags = new Set();
            while (items.length && TAGS.has(items[0].toLowerCase())) tags.add(items.shift().toLowerCase());
            tasks.push({
                key: `task ${n}`, name: nameOf(text.slice(0, colon)), line: n, group, items, waits: [],
                milestone: tags.has('milestone') || tags.has('vert'),
                progress: tags.has('done') ? 100 : tags.has('active') ? 50 : undefined,
                style: tags.has('crit') ? { stroke: '--cl-danger' } : undefined,
            });
        }
    }

    const dateAt = (text) => readDate(text, format);
    const calendar = createCalendar();
    daysOff.sort((a, b) => b.off - a.off);                              // what is included is, wherever the text says so
    for (const { n, words, off } of daysOff) {
        for (const word of words.toLowerCase().split(/[\s,]+/).filter(Boolean)) {
            const weekdays = word === 'weekends' ? weekend : WEEKDAYS.includes(word) ? [WEEKDAYS.indexOf(word)] : null;
            const day = weekdays ? null : dateAt(word);
            if (weekdays ? !weekdays.every((weekday) => calendar.weekday(weekday, off)) : day === null) issues.add('unparsed', n, word);
            else if (!weekdays) calendar.days(day, day, off);
        }
    }

    // `end`, `start, end` or `id, start, end`; also `id, end`, which people write although Mermaid does not read it
    const byId = new Map();
    for (const task of tasks) {
        const { items } = task;
        const place = items[0] !== undefined && (AFTER.test(items[0]) || UNTIL.test(items[0]) || dateAt(items[0]) !== null || readLength(items[0]) !== null);
        const id = items.length > 2 || (!place && !/^\d/.test(items[0] ?? '')) ? items.shift() : undefined;             // 2026-02-30 is a wrong date, not an id
        if (id !== undefined && !byId.has(id)) byId.set(id, task);
        if (!items.length || items.length > 2) issues.add('unparsed', task.line, task.name);
    }
    tasks.forEach((task, i) => {
        const { line, items: [first, second], waits } = task;
        const [start, end] = second === undefined ? [undefined, first] : [first, second];
        /** The tasks that `after a1 a2` or `until a1` names: true when there is one. */
        const waitFor = (text, names, type) => {
            const ids = names.exec(text)?.[1].split(/\s+/) || [];
            for (const id of ids) {
                if (byId.has(id)) waits.push({ task: byId.get(id), type, line });
                else issues.add('link-skipped', line, text);
            }
            return ids.length > 0;
        };
        if (start !== undefined && !waitFor(start, AFTER, 'FS')) {
            const from = dateAt(start);
            if (from === null) issues.add('unparsed', line, start);
            else task.from = from;
        }
        if (task.from === undefined && !waits.length && i > 0) waits.push({ task: tasks[i - 1], type: 'FS', silent: true });
        if (end !== undefined && !waitFor(end, UNTIL, 'SF')) {
            const to = dateAt(end);
            const length = readLength(end);
            if (to !== null) task.to = to + (inclusive ? DAY : 0);
            else if (length !== null) task.length = length;
            else issues.add('unparsed', line, end);
            if (length === 0) task.milestone = true;                    // what takes no time is drawn as what it is
        }
    });
    const start = tasks.reduce((first, task) => Math.min(first, task.from ?? task.to ?? Infinity), Infinity);
    schedule(tasks, { calendar, start: start < Infinity ? start : todayAt() });
    // a plan in hours and minutes, or one that names no day at all: it is drawn from today on, as in Mermaid
    if (tasks.length && (!/[YXxMD]/.test(format) || start === Infinity)) issues.add('no-start-date', formatLine);
    return { name, notes: [], ...planOf(tasks, issues) };
}

/* ───────────────────────── block ───────────────────────── */

/** The marks around a label → the kind of block; the longest opening first. What has no counterpart is a box. */
const SHAPES = [
    ['(((', [')))'], 'ellipse'], ['((', ['))'], 'ellipse'], ['([', ['])'], 'rounded'], ['(', [')'], 'rounded'],
    ['[[', [']]'], 'box'], ['[(', [')]'], 'cylinder'], ['[/', ['/]', '\\]'], 'box'], ['[\\', ['\\]', '/]'], 'box'], ['[', [']'], 'box'],
    ['{{', ['}}'], 'hexagon'], ['{', ['}'], 'diamond'], ['<[', [']>'], 'arrowRight'], ['>', [']'], 'box'],
];
const ARROWS = { right: 'arrowRight', left: 'arrowLeft', up: 'arrowUp', down: 'arrowDown', x: 'arrowRight', y: 'arrowDown' };
const HEADS = { '>': 'open', '<': 'open', x: 'cross', o: 'filledCircle' };
const MOST_CELLS = 1000;
const cellsOf = (digits) => Math.max(1, Math.min(MOST_CELLS, Number(digits)));

// sticky patterns: each reads on where the one before it stopped
const BLANK = /[\s;]*/y;
const COLUMNS = /columns\s+(\d+|auto)(?![^\s;])/iy;
const SPACE = /space(?::(\d+))?(?![^\s;])/y;
const END = /end(?![^\s;])/y;
const GROUP = /block(?::|(?![^\s;]))/y;
const ID = /[^\s()[\]{}<>:;"=~-]+(?:-[\p{L}\p{N}_][^\s()[\]{}<>:;"=~-]*)*/yu;
const QUOTED = /\s*"([^"]*)"\s*/y;
const DIRECTION = /\s*\(\s*(\w+)(?:[\s,][^)]*)?\)/y;
const WIDTH = /:(\d+)/y;
const LINE = /\s*([<xo]?)(-{2,}|={2,}|-\.+-?|~{3,})([>xo]?)/y;
const LINE_END = /\s*(-{2,}|={2,}|-?\.+-)([>xo]?)/y;
const LINE_TEXT = /\s*([^-=.~"]+)/y;
const PIPED = /\s*\|([^|]*)\|/y;

/**
 * One line of a block diagram, piece by piece: hands the blocks, lines and spaces to `build`.
 * @returns {boolean} false when something in it is not understood; what stands before it has been read
 */
function readBlocks(text, build, n) {
    let i = 0;
    const take = (pattern) => { pattern.lastIndex = i; const m = pattern.exec(text); if (m) i = pattern.lastIndex; return m; };
    /** `a`, `a["Label"]`, `a<["Label"]>(right)`, each with or without `:2` → what it says, or null. */
    const block = () => {
        const id = take(ID)?.[0];
        if (!id) return null;
        const found = { id };
        const shape = SHAPES.find(([open]) => text.startsWith(open, i));
        if (shape) {
            const [open, closes] = shape;
            i += open.length;
            const quoted = take(QUOTED);
            const close = quoted ? closes.find((mark) => text.startsWith(mark, i)) : closes.map((mark) => [text.indexOf(mark, i), mark]).filter(([at]) => at >= 0).sort(([a], [b]) => a - b)[0]?.[1];
            if (!close) return null;
            const end = quoted ? i : text.indexOf(close, i);
            found.label = (quoted ? quoted[1] : text.slice(i, end)).replace(/^`|`$/g, '');
            found.blockType = shape[2];
            i = end + close.length;
            if (open === '<[') found.blockType = ARROWS[take(DIRECTION)?.[1].toLowerCase()] || found.blockType;
        }
        const width = take(WIDTH);
        if (width) found.width = cellsOf(width[1]);
        return found;
    };
    /** `-->`, `-- "Label" -->`, `-->|Label|` … → { label, dashed, heads, hidden }; undefined: there is none; null: it has no end. */
    const line = () => {
        const m = take(LINE);
        if (!m) return undefined;
        let label = '';
        let head = m[3];
        if (!head && (m[2] === '--' || m[2] === '==' || /^-\.+$/.test(m[2]))) {
            label = (take(QUOTED) || take(LINE_TEXT))?.[1] ?? '';
            const end = take(LINE_END);
            if (!end) return null;
            head = end[2];
        }
        return { label: nameOf(take(PIPED)?.[1] ?? label), dashed: m[2].includes('.'), heads: [m[1], head], hidden: m[2].startsWith('~') };
    };
    for (;;) {
        take(BLANK);
        if (i >= text.length) return true;
        const columns = take(COLUMNS);
        const space = columns ? null : take(SPACE);
        if (columns) build.columns(/\d/.test(columns[1]) ? cellsOf(columns[1]) : Infinity);
        else if (space) build.space(cellsOf(space[1] ?? 1));
        else if (take(END)) { if (!build.close()) return false; }
        else if (take(GROUP)) build.open(block() || {}, n);
        else {
            let from = block();
            if (!from) return false;
            build.block(from, n);
            for (let drawn = line(); drawn !== undefined; drawn = line()) {
                take(BLANK);
                const to = drawn && block();
                if (!to) return false;
                build.block(to, n);
                if (!drawn.hidden) build.line(from.id, to.id, drawn, n);
                from = to;
            }
        }
    }
}

export function parseBlock({ first, line, lines, issues }) {
    const nodes = createNodes();
    const links = [];
    const root = { columns: Infinity, items: [] };
    const holders = new Map([[root.key, root]]);
    const open = [root];                                  // the groups around the place that is being read
    const holder = () => open[open.length - 1];
    const put = (id, width, n, make) => {
        let node = nodes.get(id);
        if (!node) {
            node = nodes.ensure(id, () => ({ kinds: ['block'], props: { name: nameOf(id), blockType: 'box' }, parent: holder().key, line: n }));
            holder().items.push({ node, width: width ?? 1 });               // named again, it stays where it was named first
        }
        make(node);
    };
    const build = {
        columns(count) { holder().columns = count; },
        space(count) { holder().items.push({ width: count, empty: true }); },
        block({ id, label, blockType, width }, n) {
            put(id, width, n, (node) => {
                if (label !== undefined) node.props.name = nameOf(label);
                if (blockType && node.props.blockType) node.props.blockType = blockType;
            });
        },
        open({ id = `block ${nodes.map.size}`, label, width }, n) {
            put(id, width, n, (node) => { node.kinds = ['boundary']; node.props = { name: label === undefined ? undefined : nameOf(label) }; });
            if (!holders.has(id)) holders.set(id, { key: id, columns: Infinity, items: [] });
            open.push(holders.get(id));
        },
        close() { return open.length > 1 && !!open.pop(); },
        line(from, to, { label, dashed, heads: [tail, head] }, n) {
            links.push({
                from, to, kinds: ['connector'], label, dashed, line: n,
                heads: { target: !!head }, props: { ...(tail ? { sourceHead: HEADS[tail] } : {}), ...(head ? { targetHead: HEADS[head] } : {}) },
            });
        },
    };
    const all = [{ n: line, text: first.replace(/^block(-beta)?/i, '') }, ...lines];
    for (const { n, text } of all) if (!/^(classDef|class|style|linkStyle|click)\s/.test(text) && !readBlocks(text, build, n)) issues.add('unparsed', n, text);
    // the cells: from left to right, and on in the next row when a row is full. What is wider than the room left is cut
    for (const { columns, items } of holders.values()) {
        let cell = 0;
        for (const { node, width, empty } of items) {
            const x = cell % columns;
            const w = empty ? width : Math.min(width, columns - x);
            if (node) node.at = { x, y: Math.floor(cell / columns), w };
            cell += w;
        }
    }
    return { nodes: nodes.list(), links, notes: [] };
}
