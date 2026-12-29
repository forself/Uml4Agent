/**
 * mermaid-business.js — Venn and cause-and-effect diagrams of Mermaid → diagram descriptions (the IR of common.js).
 * Pure, no DOM.
 *
 *   venn       `set id["label"]:size`, `union a,b["label"]:size`, and under one of them `text id["label"]`
 *   ishikawa   the problem, then its causes: the indentation says what is under what
 */
import { MAX_TEXT, createNodes, nameOf, textOf, splitTop, unquote } from './common.js';
import { deepestParent } from './limits.js';
import { isStyling } from './mermaid-kinds.js';

/** The lines of the diagram; what stands on the first one, after the word it begins with, belongs to them. */
function linesOf({ first, line, lines }) {
    const rest = first.replace(/^[\w-]+\s*/, '');
    return rest ? [{ n: line, text: rest, indent: 0 }, ...lines] : lines;
}

/** `a,b["What they share"]:3` → { ids, label, size }, label null and size NaN when not given; null for something else. */
function readEntry(text) {
    const colon = text.lastIndexOf(':');
    const size = colon < 0 || !text.slice(colon + 1).trim() ? NaN : Number(text.slice(colon + 1));
    const rest = Number.isFinite(size) ? text.slice(0, colon).trim() : text;
    const open = rest.endsWith(']') ? rest.indexOf('[') : -1;
    const ids = splitTop(open < 0 ? rest : rest.slice(0, open)).map(unquote);
    if (!ids.length || ids.some((id) => !id || /[[\]":]/.test(id))) return null;
    return { ids, label: open < 0 ? null : unquote(rest.slice(open + 1, -1)), size };
}

/**
 * A Venn diagram. A set that only a union names is there as well, as in a flowchart. The size of a union is not kept (how
 * far the discs overlap is the layout's), nor is a union without any text: it says that its sets overlap, as they all do.
 */
export function parseVenn(input) {
    const nodes = createNodes();
    let name = '';
    let last = null;                  // the set or the union a text belongs to
    const setOf = (id, n) => nodes.ensure(`set:${id}`, () => ({ kinds: ['vennSet'], props: { name: nameOf(id) }, line: n }));
    for (const { n, text } of linesOf(input)) {
        if (isStyling(text)) continue;
        const word = /^\S*/.exec(text)[0].toLowerCase();
        const said = text.slice(word.length).trim();
        if (word === 'title') { name = nameOf(unquote(said)); continue; }
        const entry = readEntry(said);
        if (word === 'set' && entry?.ids.length === 1) {
            last = setOf(entry.ids[0], n);
            if (entry.label) last.props.name = nameOf(entry.label);
            if (Number.isFinite(entry.size)) last.props.value = entry.size;
        } else if (word === 'union' && entry) {
            const covered = entry.ids.map((id) => setOf(id, n).key);
            last = nodes.ensure(`union:${n}`, () => ({ kinds: ['vennOverlap'], props: { name: nameOf(entry.label ?? '') }, refs: { covered }, line: n }));
        } else if (word === 'text' && entry && last) {
            const all = [last.props.text, textOf(entry.label ?? entry.ids.join(', '))].filter(Boolean).join('\n');
            if (all.length <= MAX_TEXT) last.props.text = all; else input.issues.count('too-many-nodes', n);
        } else {
            input.issues.add('unparsed', n, text);
            if (word === 'set' || word === 'union') last = null;          // its texts belong to nothing else
        }
    }
    return { name, nodes: nodes.list().filter((node) => !node.refs || node.props.name || node.props.text), links: [], notes: [] };
}

/**
 * A cause-and-effect diagram: the first line is the effect, however far it is indented; the others hang on the line above
 * them that is indented less, or on the effect. Every line is a text of its own: there are no words with a meaning here.
 */
export function parseIshikawa(input) {
    const { issues, limits } = input;
    const nodes = [];
    const links = [];
    const open = [];                  // [{ indent, key }], the way down to the line before; the effect always stays
    for (const { n, text, indent } of linesOf(input)) {
        while (open.length > 1 && open[open.length - 1].indent >= indent) open.pop();
        const key = `cause:${n}`;
        nodes.push({ key, kinds: ['treeNode'], props: { name: nameOf(unquote(text)) }, line: n });
        const above = deepestParent(open, limits);
        if (above) links.push({ from: above.key, to: key, kinds: ['parentOf'], label: '', line: n });
        if (open.length >= limits.depth) issues.count('too-deep', n);
        open.push({ indent, key });
    }
    return { nodes, links, notes: [] };
}
