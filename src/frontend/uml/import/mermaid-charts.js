/**
 * mermaid-charts.js — the statistical charts of Mermaid → diagram descriptions (the IR of common.js). Pure, no DOM.
 *
 *   pie       `pie showData title Shelves`, then `"Novels" : 412`
 *   xychart   `x-axis "Month" [jan, feb]`, `y-axis "Loans" 0 --> 500`, `bar "2025" [120, 95]`, `line [100, 100]`
 *   radar     `axis r["Rooms"], s["Staff"]`, `curve a["Ann"]{4, 5}` or `{s: 5, r: 4}`, `max 5`
 *   sankey    `source,target,value` (RFC 4180: a field may be in quotes, a quote in it is doubled)
 *   treemap   `"Section"`, and indented under it `"Leaf": 12`
 */
import { nameOf, unquote, splitTop, createNodes } from './common.js';
import { deepestParent } from './limits.js';
import { isStyling } from './mermaid-kinds.js';

const MOST = 1000;          // numbers of a series, categories, axes: as many as the document may hold

/** A list as far as it may go; what is over is reported. */
function capped(list, n, issues) {
    if (list.length > MOST) issues.count('too-many-nodes', n, list.length - MOST);
    return list.slice(0, MOST);
}

const numberIn = (text) => (String(text ?? '').trim() ? Number(text) : NaN);

export function parsePie({ first, lines, issues }) {
    const nodes = [];
    const settings = {};
    let name = '';
    const say = (text) => {                                   // `showData` and `title …`, on the first line or on lines of their own
        const rest = text.replace(/^showData\b/, () => { settings.values = true; return ''; }).trim();
        const title = /^title\s+(\S.*)$/.exec(rest);
        if (title) name = nameOf(title[1]);
        return !rest || !!title;
    };
    say(first.slice(3).trim());
    for (const { n, text } of lines) {
        const colon = text.lastIndexOf(':');
        const value = colon < 0 ? NaN : Number(text.slice(colon + 1));
        const label = colon < 0 ? '' : text.slice(0, colon).trim();
        if (/^["']/.test(label) && Number.isFinite(value) && text.slice(colon + 1).trim()) nodes.push({ key: `slice:${n}`, kinds: ['pieSlice'], props: { name: nameOf(unquote(label)), value }, line: n });
        else if (!say(text)) issues.add('unparsed', n, text);
    }
    return { name, settings, nodes, links: [], notes: [] };
}

/* ───────────────────────── xychart ───────────────────────── */

/** The name a text begins with, in quotes or a single word, and what follows it. */
function leading(text) {
    const end = text[0] === '"' || text[0] === "'" ? text.indexOf(text[0], 1) : -1;
    if (end > 0) return [nameOf(text.slice(1, end)), text.slice(end + 1).trim()];
    const word = /^[^\s["']+/.exec(text)?.[0] ?? '';
    return [nameOf(word), text.slice(word.length).trim()];
}

/** `4 --> 10` → [4, 10]; null for anything else. */
function rangeOf(text) {
    const ends = text.split('-->').map(numberIn);
    return ends.length === 2 && ends.every(Number.isFinite) ? ends : null;
}

/** Bars and lines over named categories. A range on the x-axis is shared out among the values; labels of values are not kept. */
export function parseXyChart({ first, lines, issues }) {
    const nodes = [];
    const settings = { categories: [], ...(/\shorizontal\b/i.test(first) ? { isHorizontal: true } : {}) };
    let name = '';
    let span = null;
    for (const { n, text } of lines) {
        const word = /^[a-z-]+/i.exec(text)?.[0].toLowerCase() ?? '';
        const rest = text.slice(word.length).trim();
        if (word === 'title') { name = nameOf(unquote(rest)); continue; }
        const isX = word === 'x-axis';
        const isAxis = isX || word === 'y-axis';
        const [title, what] = rest[0] === '[' || rangeOf(rest) ? ['', rest] : leading(rest);
        const list = what[0] === '[' && what.endsWith(']') ? capped(splitTop(what.slice(1, -1)), n, issues) : null;
        const range = isAxis ? rangeOf(what) : null;
        if (isAxis && (!what || range || (isX && list))) {
            if (title) settings[isX ? 'xTitle' : 'yTitle'] = title;
            if (isX && range) span = range;
            else if (range) Object.assign(settings, { min: Math.min(...range), max: Math.max(...range) });
            else if (list) settings.categories = list.map((part) => nameOf(unquote(part)) || ' ');
        } else if ((word === 'bar' || word === 'line') && list) {
            // `540 "label"`: the number is what stands before the first blank or quote
            const values = list.map((part) => numberIn(part.split(/[\s"']/, 1)[0])).map((value) => (Number.isFinite(value) ? value : null));
            if (values.includes(null)) issues.add('unparsed', n, list[values.indexOf(null)]);
            nodes.push({ key: `series:${n}`, kinds: ['series'], props: { name: title, seriesType: word, values }, line: n });
        } else if (!isStyling(text)) issues.add('unparsed', n, text);
    }
    if (span) {
        const count = nodes.reduce((most, node) => Math.max(most, node.props.values.length), 0);
        const step = count > 1 ? (span[1] - span[0]) / (count - 1) : 0;
        const digits = Math.max(0, Math.min(12, 2 - Math.floor(Math.log10(Math.abs(step) || 1))));
        settings.categories = Array.from({ length: count }, (_, i) => String(Number((span[0] + step * i).toFixed(digits))));
    }
    return { name, settings, nodes, links: [], notes: [] };
}

/* ───────────────────────── radar ───────────────────────── */

/** `id["Name"]` or `id` → { id, name }. */
function labelled(text) {
    const at = text.indexOf('[');
    const id = (at < 0 ? text : text.slice(0, at)).trim();
    return { id, name: nameOf(at < 0 ? id : unquote(text.slice(at + 1).replace(/\]$/, ''))) };
}

/** Axes and curves. How many rings there are (`ticks`) follows from round steps here, so that is not kept. */
export function parseRadar({ lines, issues }) {
    const settings = {};
    const axes = [];
    const curves = [];
    let name = '';
    const option = (text) => {
        const [key, value] = text.split(/\s+/);
        const number = numberIn(value);
        if (key === 'min' || key === 'max') { if (Number.isFinite(number)) settings[key] = number; return Number.isFinite(number); }
        if (key === 'showLegend') { if (value === 'false') settings.legend = false; return value === 'true' || value === 'false'; }
        if (key === 'graticule') { if (value === 'polygon') settings.isPolygonGrid = true; return value === 'polygon' || value === 'circle'; }
        return key === 'ticks' && number > 0;
    };
    // the values of a curve may stand on lines of their own: up to the closing brace they belong to it
    const statements = [];
    let isOpen = false;
    for (const { n, text } of lines) {
        const starts = !isOpen || /^(title|axis|curve|min|max|ticks|graticule|showLegend)\s/.test(text);
        if (starts) statements.push({ n, text }); else statements[statements.length - 1].text += ` ${text}`;
        const opened = text.lastIndexOf('{'), closed = text.lastIndexOf('}');
        isOpen = opened === closed ? isOpen && !starts : opened > closed;
    }
    for (const { n, text } of statements) {
        const word = /^[a-z]+/i.exec(text)?.[0] ?? '';
        const rest = text.slice(word.length).trim();
        if (word === 'title') name = nameOf(unquote(rest));
        else if (word === 'axis') axes.push(...splitTop(rest).map(labelled));
        else if (word === 'curve') {
            for (const part of splitTop(rest)) {
                const brace = part.lastIndexOf('{');
                if (brace > 0 && part.endsWith('}')) curves.push({ n, name: labelled(part.slice(0, brace)).name, entries: splitTop(part.slice(brace + 1, -1)) });
                else issues.add('unparsed', n, part);
            }
        } else if (!isStyling(text)) for (const part of splitTop(text)) if (!option(part)) issues.add('unparsed', n, part);
    }
    const known = capped(axes, lines[0]?.n, issues);
    const placeOf = new Map(known.map((axis, i) => [axis.id, i]));
    settings.categories = known.map((axis) => axis.name || ' ');
    const nodes = curves.map((curve, k) => {
        const values = [];
        capped(curve.entries, curve.n, issues).forEach((entry, i) => {
            const colon = entry.lastIndexOf(':');                                    // `axis: value`, else in the order of the axes
            const place = colon < 0 ? i : placeOf.get(entry.slice(0, colon).trim());
            const value = numberIn(entry.slice(colon + 1));
            if (place === undefined || !Number.isFinite(value)) { issues.add('unparsed', curve.n, entry); return; }
            while (values.length < place) values.push(null);
            values[place] = value;
        });
        return { key: `series:${k}`, kinds: ['series'], props: { name: curve.name, values }, line: curve.n };
    });
    return { name, settings, nodes, links: [], notes: [] };
}

/* ───────────────────────── sankey ───────────────────────── */

/** The fields of a line of comma-separated values. */
function fieldsOf(text) {
    const fields = [];
    let at = 0;
    while (at <= text.length) {
        let field = '';
        while (text[at] === ' ' || text[at] === '\t') at += 1;
        if (text[at] === '"') {
            for (at += 1; at < text.length && (text[at] !== '"' || text[at + 1] === '"'); at += 1) {
                field += text[at];
                if (text[at] === '"') at += 1;
            }
            at += 1;
        }
        const comma = text.indexOf(',', at);
        const end = comma < 0 ? text.length : comma;
        fields.push((field + text.slice(at, end)).trim());
        at = end + 1;
    }
    return fields;
}

/** A line for each flow; a node is there as soon as a flow names it. The totals are written beside the names, as Mermaid does. */
export function parseSankey({ lines, issues }) {
    const nodes = createNodes();
    const links = [];
    for (const { n, text } of lines) {
        const [source, target, value, more] = fieldsOf(text);
        const flowValue = numberIn(value);
        const [from, to] = [source, target].map((field) => nameOf(field));
        if (!from || !to || !(flowValue > 0 && flowValue < Infinity) || more !== undefined) { issues.add('unparsed', n, text); continue; }
        for (const name of [from, to]) nodes.ensure(`node:${name}`, () => ({ kinds: ['sankeyNode'], props: { name }, line: n }));
        links.push({ from: `node:${from}`, to: `node:${to}`, kinds: ['sankeyFlow'], props: { flowValue }, line: n });
    }
    return { settings: { values: true }, nodes: nodes.list(), links, notes: [] };
}

/* ───────────────────────── treemap ───────────────────────── */

/** One item per line, in the nearest one above that is indented less; one with a number is a leaf. */
export function parseTreemap({ lines, issues, limits }) {
    const nodes = [];
    const links = [];
    const open = [];                  // [{ indent, key }], the way down to the line before
    let name = '';
    for (const { n, text, indent } of lines) {
        const end = text[0] === '"' || text[0] === "'" ? text.indexOf(text[0], 1) : -1;
        if (end < 0) {
            if (/^title\s/.test(text)) name = nameOf(unquote(text.slice(6)));
            else if (!isStyling(text)) issues.add('unparsed', n, text);
            continue;
        }
        const [rest] = text.slice(end + 1).split(':::');                             // (what follows is the class: how it looks)
        const said = rest.trim();
        const value = said ? numberIn(said.slice(1).replace(/[,_]/g, '')) : null;     // `: 1,200` or `, 1200`
        if (said && !(/^[:,]/.test(said) && value >= 0 && value < Infinity)) issues.add('unparsed', n, text);
        const key = `item:${n}`;
        nodes.push({ key, kinds: ['treeNode'], props: { name: nameOf(text.slice(1, end)), ...(value >= 0 && value < Infinity && said ? { value } : {}) }, line: n });
        while (open.length && open[open.length - 1].indent >= indent) open.pop();
        const above = deepestParent(open, limits);
        if (above) links.push({ from: above.key, to: key, kinds: ['parentOf'], label: '', line: n });
        if (open.length >= limits.depth) issues.count('too-deep', n);
        open.push({ indent, key });
    }
    return { name, nodes, links, notes: [] };
}
