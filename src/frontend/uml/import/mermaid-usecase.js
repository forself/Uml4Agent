/**
 * mermaid-usecase.js — the use case diagram of Mermaid → a diagram description (the IR of common.js). Pure, no DOM.
 *
 *   actor ID("label")                 an actor. ID("label"), ID[label], "label" or an ID alone: a use case
 *   systemBoundary ID["title"] … end  a subject with the use cases that are written between the two lines
 *   A -- "label" --> B                an association; ..> : include and ..> : extend, --|> is a generalization
 *   note for ID "text"                a note tied to it
 *   json ID@{ … }                     a table of data: a use case diagram has none, so it is reported (build.js)
 * What stands in `@{ … }` only says how something looks, moves or is called in a class of styles: skipped.
 */
import { createNodes, nameOf, textOf } from './common.js';
import { isStyling } from './mermaid-kinds.js';

const ID = /^[\p{L}\p{N}_]+/u;
const LINE = /^(<|[ox])?-{2,}(\|>|>|[ox](?![\p{L}\p{N}_]))?/u;          // --  -->  <--  --o  x--  --|>
const LINE_ON = /^-{2,}(\|>|>|[ox](?![\p{L}\p{N}_]))?/u;                // what goes on behind the text in the line
const DOTTED = /^\.{2,}>\s*(?::\s*(include|extend)s?(?![\p{L}\p{N}_]))?/iu;

/** A label without its quotes and without the marks of a Markdown text: "`Reset`". */
const labelOf = (text) => { const s = text.trim(); return s.startsWith('"') && s.endsWith('"') && s.length > 1 ? s.slice(1, -1).replace(/^`|`$/g, '') : s; };

/**
 * The statements: one per line, but a text in "`…`" and what stands in braces may go on over the next lines. When the
 * end of it is missing, every line stands for itself.
 */
function statementsOf(lines) {
    const out = [];
    let open = [];                    // the lines of the statement that is not complete yet
    let quoted = false;
    let depth = 0;
    for (const line of lines) {
        open.push(line);
        for (let i = 0; i < line.text.length; i += 1) {
            const ch = line.text[i];
            if (ch === '"') quoted = !quoted && line.text[i + 1] === '`' ? 'long' : !quoted && 'short';
            else if (!quoted && ch === '{') depth += 1;
            else if (!quoted && ch === '}') depth = Math.max(0, depth - 1);
        }
        if (quoted === 'short') quoted = false;                   // an ordinary text ends with its line
        if (quoted || depth) continue;
        out.push({ n: open[0].n, text: open.map((part) => part.text).join('\n') });
        open = [];
    }
    return [...out, ...open];
}

/** Somebody or something at the start of a text: { id, label (null: none), stereotypes, given (more than its id is said), rest }, or null. */
function readThing(text) {
    let rest = text.trimStart();
    let id;
    let label = null;
    if (rest.startsWith('"')) {                                   // no id: the label makes one
        const end = rest.indexOf('"', 1);
        if (end < 2) return null;
        label = labelOf(rest.slice(0, end + 1));
        id = label.replace(/[^\p{L}\p{N}_]/gu, '_');
        rest = rest.slice(end + 1);
    } else {
        id = ID.exec(rest)?.[0];
        if (!id) return null;
        rest = rest.slice(id.length);
        const close = { '(': ')', '[': ']' }[rest[0]];
        if (close) {
            const inside = rest.slice(1).trimStart();
            const quote = inside.startsWith('"') ? inside.indexOf('"', 1) : 0;         // a text in quotes may hold any bracket
            const end = quote < 0 ? -1 : inside.indexOf(close, quote);
            if (end < 0) return null;
            label = labelOf(inside.slice(0, end));
            rest = inside.slice(end + 1);
        }
    }
    const stereotypes = [];
    let given = label !== null;
    for (;;) {
        rest = rest.trimStart();
        const [open, close] = rest.startsWith('@{') ? ['@{', '}'] : rest.startsWith('<<') ? ['<<', '>>'] : [];
        if (open) {
            const end = rest.indexOf(close, 2);
            if (end < 0) return null;
            if (open === '<<') { stereotypes.push(nameOf(rest.slice(2, end))); given = true; }
            rest = rest.slice(end + close.length);
        } else if (rest.startsWith(':::')) rest = rest.replace(/^:::(?:\w|-(?![-.]))*/, '');
        else return { id, label, stereotypes, given, rest };
    }
}

/** What joins two things, at the start of a text: { kinds, label, id, back, sourceEnd?, targetEnd?, dashed?, rest }, or null. */
function readLine(text) {
    let rest = text;
    const named = ID.exec(rest)?.[0];                              // a line may have an id: A first@--> B
    const id = named && rest[named.length] === '@' ? named : null;
    if (id) rest = rest.slice(id.length + 1);
    const dotted = DOTTED.exec(rest);
    if (dotted) {
        const kind = dotted[1]?.toLowerCase();
        return { kinds: kind ? [kind] : ['connector'], label: '', id, dashed: true, rest: rest.slice(dotted[0].length) };
    }
    const line = LINE.exec(rest);
    if (!line) return null;
    let head = line[2];
    let label = '';
    rest = rest.slice(line[0].length).trimStart();
    const quote = !head && rest.startsWith('"') ? rest.indexOf('"', 1) : -1;
    const on = quote < 0 ? null : LINE_ON.exec(rest.slice(quote + 1).trimStart());     // else the text is what the line ends at
    if (on) {
        label = nameOf(labelOf(rest.slice(0, quote + 1)));
        head = on[1];
        rest = rest.slice(quote + 1).trimStart().slice(on[0].length);
    }
    if (head === '|>') return { kinds: ['generalization'], label: '', id, rest };
    // an arrowhead: it can be reached from the other side, a cross: it cannot. A dot has no meaning in UML
    const end = (mark) => ({ '<': { navigable: true }, '>': { navigable: true }, x: { navigable: false } }[mark]);
    const [sourceEnd, targetEnd] = [end(line[1]), end(head)];
    return { kinds: ['association', 'connector'], label, id, back: line[1] === '<' && !targetEnd, sourceEnd, targetEnd, rest };
}

export function parseUseCase({ lines, issues }) {
    const nodes = createNodes();
    const links = [];
    const notes = [];
    const lineIds = new Set();
    const alone = [];                 // [{ thing, n, parent }]: `ID@{ … }` says something about what is there already, or makes a use case
    let inside = null;                // the boundary that is open
    let direction = null;

    /** The node of a thing; `kind` when the text says what it is, else a use case until it does. */
    const nodeOf = (thing, n, kind = null, parent = inside) => {
        const node = nodes.ensure(thing.id, () => ({ kinds: [kind || 'usecase'], props: { name: nameOf(thing.id) }, parent: null, line: n }));
        if (kind) node.kinds = [kind];
        if (thing.label) node.props.name = nameOf(thing.label);
        if (thing.stereotypes.length) node.props.stereotypes = thing.stereotypes;
        if (parent !== thing.id) node.parent ??= parent;
        return node;
    };

    for (const { n, text } of statementsOf(lines)) {
        if (/^end$/i.test(text)) { inside = null; continue; }
        const way = /^direction\s+(TB|TD|BT|LR|RL)$/i.exec(text);
        if (way) { direction = /LR|RL/i.test(way[1]) ? 'LR' : 'TB'; continue; }
        const table = /^json\s+([\p{L}\p{N}_]+)\s*@\{/iu.exec(text);
        if (table) { nodeOf({ id: table[1], label: null, stereotypes: [] }, n, 'object'); continue; }
        const word = /^(actor|systemBoundary|note\s+for)\s+(?=[\p{L}\p{N}_"])/iu.exec(text);
        const thing = readThing(word ? text.slice(word[0].length) : text);
        if (word && thing) {
            const said = word[1].toLowerCase();
            const rest = thing.rest.trim();
            if (said === 'actor' && !rest) { nodeOf(thing, n, 'actor'); continue; }
            if (said === 'systemboundary' && !rest) { inside = null; nodeOf(thing, n, 'subject'); inside = thing.id; continue; }
            if (said.startsWith('note') && rest.startsWith('"') && rest.length > 1 && rest.endsWith('"')) { notes.push({ text: textOf(labelOf(rest)), target: thing.id, line: n }); continue; }
        }
        if (isStyling(text)) continue;
        const line = thing && readLine(thing.rest);
        const other = line && readThing(line.rest);
        const said = other && /^(?::\s*(\S[\s\S]*))?$/.exec(other.rest.trim());         // `A --> B : text`, as in PlantUML
        if (said) {
            if (line.id) lineIds.add(line.id);
            const keyword = line.dashed && /^(?:<<\s*)?(include|extend)/i.exec(said[1] || '')?.[1].toLowerCase();
            const [from, to] = [nodeOf(thing, n), nodeOf(other, n)].map((node) => node.key);
            const { kinds, sourceEnd, targetEnd, dashed } = line;
            const link = { kinds: keyword ? [keyword] : kinds, label: line.label || (keyword ? '' : nameOf(said[1] || '')), dashed: !!dashed, line: n };
            links.push(line.back ? { ...link, from: to, to: from, targetEnd: sourceEnd } : { ...link, from, to, sourceEnd, targetEnd });
        } else if (thing && !thing.rest) {
            if (thing.given || !text.includes('@{')) nodeOf(thing, n);
            else alone.push({ thing, n, parent: inside });
        } else issues.add('unparsed', n, text);
    }
    for (const { thing, n, parent } of alone) if (!lineIds.has(thing.id)) nodeOf(thing, n, null, parent);
    return { direction, nodes: nodes.list(), links, notes };
}
