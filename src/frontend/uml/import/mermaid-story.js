/**
 * mermaid-story.js — what Mermaid tells in order → diagram descriptions (the IR of common.js). Pure, no DOM.
 *
 *   journey         `section Going out`, then `Find the door: 2: Visitor, Porter` (task: score: who takes part)
 *   gitGraph        `commit id: "A" type: REVERSE tag: "v1"`, `branch`, `checkout`, `merge`, `cherry-pick`
 *   packet          `0-15: "Length"`, `16: "Flag"`, `+8: "Kind"`
 *   eventmodeling   `tf 02 cmd Reserve ->> 01 [[Request]]`, `rf …`, `data Request { … }`
 */
import { MAX_NAME, nameOf, textOf, unquote } from './common.js';

/** `title …` → the title, or null. */
const titleOf = (text) => { const m = /^title\s+(\S.*)$/i.exec(text); return m ? nameOf(unquote(m[1])) : null; };

/* ───────────────────────── journey ───────────────────────── */

export function parseJourney({ lines, issues }) {
    const nodes = [];
    let name = '';
    let section = null;
    for (const { n, text } of lines) {
        const title = titleOf(text);
        const heading = /^section\s+(\S.*)$/i.exec(text);
        const score = /:\s*(-?\d+(?:\.\d+)?)\s*(?=:|$)/.exec(text);        // the first number between colons
        if (title !== null) name = title;
        else if (heading) {
            section = `section:${n}`;
            nodes.push({ key: section, kinds: ['journeySection'], props: { name: nameOf(heading[1]) }, line: n });
        } else if (score) {
            const value = Math.min(5, Math.max(1, Math.round(Number(score[1]))));
            if (value !== Number(score[1])) issues.add('unsupported', n, text);              // whole numbers from 1 to 5
            const actors = text.slice(score.index + score[0].length + 1).split(',').map(nameOf).filter(Boolean);
            nodes.push({ key: `task:${n}`, kinds: ['journeyTask'], props: { name: nameOf(text.slice(0, score.index)), score: value, actors }, parent: section, line: n });
        } else issues.add('unparsed', n, text);
    }
    return { name, nodes, links: [], notes: [] };
}

/* ───────────────────────── gitGraph ───────────────────────── */

const COMMIT_TYPES = { NORMAL: 'normal', REVERSE: 'reverse', HIGHLIGHT: 'highlight' };
/** What may follow each command, beside words that stand alone: a branch, a message. */
const COMMANDS = { commit: ['id', 'msg', 'type', 'tag'], branch: ['order'], checkout: [], switch: [], merge: ['id', 'type', 'tag'], 'cherry-pick': ['id', 'parent', 'tag'] };

/** `"A text" id: "x" order: 2` → { alone: ['A text'], given: { id: 'x', order: '2' }, over }, in any order, quoted or not. */
function optionsOf(text) {
    const alone = [];
    const given = {};
    const over = [];                  // the tags there is no room for beside the others
    for (const m of text.matchAll(/([A-Za-z]+)\s*:\s*("[^"]*"|'[^']*'|[^\s"']\S*)|("[^"]*"|'[^']*'|\S+)/g)) {
        if (!m[1]) { alone.push(nameOf(unquote(m[3]))); continue; }
        const [key, value] = [m[1].toLowerCase(), nameOf(unquote(m[2]))];
        const all = Object.hasOwn(given, key) ? `${given[key]}, ${value}` : value;       // (a commit may have several tags)
        if (all.length <= MAX_NAME) given[key] = all; else over.push(value);
    }
    return { alone, given, over };
}

export function parseGitGraph({ first, line, lines, setting, issues }) {
    const settings = {};
    const direction = first.slice('gitGraph'.length).replace(/:$/, '').trim().toUpperCase();
    if (direction === 'TB' || direction === 'BT') settings.chartDirection = 'TB';
    if (!['', 'LR', 'TB'].includes(direction)) issues.add('unsupported', line, first);       // (upwards is drawn downwards)

    const branches = new Map();                    // name → { node, order, head: the commit it stands at }
    const branch = (name, n, head) => {
        const made = { node: { key: `branch:${name}`, kinds: ['gitBranch'], props: { name }, line: n }, order: null, head };
        branches.set(name, made);
        return made;
    };
    const commits = [];
    const links = [];
    const byId = new Map();
    const link = (from, to) => links.push({ from: from.key, to: to.key, kinds: ['gitLink'], line: to.line });
    let name = '';
    let current = branch(nameOf(setting('mainBranchName') || 'main'), line, null);
    current.order = Number(setting('mainBranchOrder')) || 0;
    /** A commit on the current branch; the first one there hangs on the commit the branch began at. */
    const commit = (n, { id, msg, tag }, words, commitType) => {
        const message = msg || nameOf(words.join(' '));
        const props = { name: id || message, commitType, commitTag: tag, ...(id && message ? { documentation: message } : {}) };
        const node = { key: `commit:${n}`, kinds: ['gitCommit'], props, parent: current.node.key, line: n };
        if (current.head && current.head.parent !== node.parent) link(current.head, node);
        commits.push(node);
        current.head = node;
        if (id) byId.set(id, node);
        return node;
    };
    for (const { n, text } of lines) {
        const title = titleOf(text);
        if (title !== null) { name = title; continue; }
        const command = /^(commit|branch|checkout|switch|merge|cherry-pick)(?=\s|$)/i.exec(text)?.[1].toLowerCase();
        const { alone, given, over } = optionsOf(command ? text.slice(command.length) : '');
        const type = given.type === undefined ? 'normal' : COMMIT_TYPES[given.type.toUpperCase()];
        if (!command || !type || Object.keys(given).some((key) => !COMMANDS[command].includes(key))) issues.add('unparsed', n, text);
        if (over.length) issues.add('unsupported', n, over.join(', '));
        if (command === 'commit') commit(n, given, alone, type || 'normal');
        else if (command === 'branch') {
            if (!alone[0]) { issues.add('unparsed', n, text); continue; }
            if (branches.has(alone[0])) issues.add('duplicate', n, text);
            current = branches.get(alone[0]) || branch(alone[0], n, current.head);
            if (given.order !== undefined && Number.isFinite(Number(given.order))) current.order = Number(given.order);
        } else if (command === 'checkout' || command === 'switch') {
            if (branches.has(alone[0])) current = branches.get(alone[0]); else issues.add('link-skipped', n, text);
        } else if (command === 'merge') {
            const head = branches.get(alone[0])?.head;
            if (!head || head === current.head) issues.add('link-skipped', n, text);         // no such branch, or nothing on it that is new
            else link(head, commit(n, given, alone.slice(1), type || 'normal'));
        } else if (command === 'cherry-pick') {
            const picked = byId.get(given.id);
            if (!picked || picked.parent === current.node.key) { issues.add('link-skipped', n, text); continue; }
            if (given.parent) issues.add('unsupported', n, `parent: ${given.parent}`);       // which side of a merge was taken
            const copy = commit(n, { tag: given.tag }, [], 'cherryPick');
            copy.props.name = picked.props.name;
            link(picked, copy);
        }
    }
    // the lanes: those with an `order` by it, the others in the order they appear, after the main branch
    const laned = [...branches.values()].map((entry, i, all) => ({ node: entry.node, order: entry.order ?? i / all.length })).sort((a, b) => a.order - b.order);
    return { name, settings, nodes: [...laned.map((entry) => entry.node), ...commits], links, notes: [] };
}

/* ───────────────────────── packet ───────────────────────── */

const [MAX_BITS, MAX_ROW] = [1e9, 256];             // as in the schema

export function parsePacket({ first, lines, setting, issues }) {
    const nodes = [];
    const bitsPerRow = Number(setting('bitsPerRow'));
    const settings = Number.isInteger(bitsPerRow) && bitsPerRow >= 1 && bitsPerRow <= MAX_ROW ? { bitsPerRow } : {};
    let name = titleOf(first.replace(/^[\w-]+/, '').trim()) ?? '';
    let next = 0;                                  // the bit after the last field
    for (const { n, text } of lines) {
        const title = titleOf(text);
        if (title !== null) { name = title; continue; }
        const [, plus, start, last, label] = /^(\+?)\s*(\d+)\s*(?:-\s*(\d+)\s*)?:(.*)$/.exec(text) || [];
        const from = plus ? next : Number(start);
        const bits = plus ? (last ? NaN : Number(start)) : Number(last ?? start) - from + 1;
        if (!(bits >= 1 && bits <= MAX_BITS)) { issues.add('unparsed', n, text); continue; }
        if (from !== next) issues.add('unsupported', n, text);         // a gap or an overlap: fields follow each other, the length counts
        next = from + bits;
        nodes.push({ key: `field:${n}`, kinds: ['packetField'], props: { name: nameOf(unquote(label)), bits }, line: n });
    }
    return { name, settings, nodes, links: [], notes: [] };
}

/* ───────────────────────── eventmodeling ───────────────────────── */

const STEP_TYPES = new Map(Object.entries({ ui: 'ui', pcr: 'processor', processor: 'processor', cmd: 'command', command: 'command', rmo: 'readModel', readmodel: 'readModel', evt: 'event', event: 'event' }));
/** What a step comes from when the text does not say it. */
const COMES_FROM = { command: ['ui', 'processor'], event: ['command'], readModel: ['event'], ui: ['readModel'], processor: ['readModel'] };
const STATEMENT = /^(tf|timeframe|rf|resetframe|data)\s/i;

export function parseEventModel({ lines, issues }) {
    const nodes = [];
    const links = [];
    const data = new Map();                        // name → { text, line, used }
    const named = [];                              // the steps that name such data: { node, id }
    const known = new Set();                       // the numbers of the steps
    let latest = {};                               // kind of step → { node, i } of the last one; a reset frame begins anew
    let name = '';
    for (let i = 0; i < lines.length; i += 1) {
        const { n, text } = lines[i];
        /** What stands in curly brackets from here on, also over several lines: up to the end or to the next statement. */
        const block = (from) => {
            const parts = [];
            let depth = 0;
            for (let part = from; ; part = lines[i += 1].text) {
                parts.push(part);
                for (const ch of part) { if (ch === '{') depth += 1; else if (ch === '}') depth -= 1; }
                if (depth <= 0 || !lines[i + 1] || STATEMENT.test(lines[i + 1].text)) break;
            }
            if (depth > 0) issues.add('unparsed', n, text);             // never closed
            const whole = parts.join('\n');
            return textOf(whole.slice(1, depth > 0 ? undefined : whole.lastIndexOf('}')).trim());
        };
        const title = titleOf(text);
        if (title !== null) { name = title; continue; }
        const store = /^data\s+([^\s{`]+)/i.exec(text);
        if (store && text.includes('{')) { data.set(store[1], { text: block(text.slice(text.indexOf('{'))), line: n, used: false }); continue; }
        const [, word, id, type, rest] = /^(tf|timeframe|rf|resetframe)\s+(\S+)\s+(\S+)\s+(\S.*)$/i.exec(text) || [];
        const eventStepType = STEP_TYPES.get(type?.toLowerCase());
        if (!eventStepType) { issues.add('unparsed', n, text); continue; }
        const at = rest.search(/\[\[|[`{]/);                             // the data: named, or written here
        const [entity, ...sources] = (at < 0 ? rest : rest.slice(0, at)).split('->>');
        const node = { key: id, kinds: ['eventStep'], props: { name: nameOf(unquote(entity)), eventStepType }, line: n };
        if (known.has(id)) { issues.add('duplicate', n, text); node.key = `${id} (${n})`; }
        known.add(node.key);
        const reference = at < 0 ? null : /^\[\[([^\]]*)/.exec(rest.slice(at));
        if (reference) named.push({ node, id: reference[1].trim() });
        else if (at >= 0 && rest.includes('{', at)) node.props.text = block(rest.slice(rest.indexOf('{', at)));
        else if (at >= 0) issues.add('unparsed', n, text);
        if (/^r/i.test(word)) latest = {};
        const given = new Set(sources.flatMap((part) => part.split(/[\s,]+/)).filter(Boolean));
        if (!given.size) {
            // it comes from the last step that fits: two events after one command both come from it
            const [from] = COMES_FROM[eventStepType].map((kind) => latest[kind]).filter(Boolean).sort((a, b) => b.i - a.i);
            if (from) given.add(from.node.key);
        }
        for (const from of given) links.push({ from, to: node.key, kinds: ['eventLink'], line: n });
        latest[eventStepType] = { node, i };
        nodes.push(node);
    }
    for (const { node, id } of named) {
        const entry = data.get(id);
        if (entry) { node.props.text = entry.text; entry.used = true; } else issues.add('unparsed', node.line, `[[${id}]]`);
    }
    for (const [id, entry] of data) if (!entry.used) issues.add('unparsed', entry.line, `data ${id}`);
    streams(nodes);
    return { name, nodes, links, notes: [] };
}

/**
 * The namespace of an event is its stream: `Loans.BookReturned`, or `BookReturned.Loans` — it is on the side where the
 * names repeat. The name of any other step stays as it is written.
 */
function streams(nodes) {
    const dotted = nodes.filter((node) => /[^.]\.[^.]/.test(node.props.name)).map((node) => {
        const { name } = node.props;
        const [a, b] = [name.indexOf('.', 1), name.lastIndexOf('.', name.length - 2)];
        return { node, before: [name.slice(0, b), name.slice(b + 1)], after: [name.slice(a + 1), name.slice(0, a)] };
    });
    const different = (side) => new Set(dotted.map((entry) => entry[side][0])).size;
    const side = different('after') < different('before') ? 'after' : 'before';
    for (const { node, [side]: [stream, name] } of dotted) if (node.props.eventStepType === 'event') Object.assign(node.props, { name, eventStream: stream });
}
