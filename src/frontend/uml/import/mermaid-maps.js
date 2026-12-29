/**
 * mermaid-maps.js — the maps of Mermaid → diagram descriptions (the IR of common.js). Pure, no DOM.
 *
 *   quadrantChart   points on a square, the names of its quadrants and of the ends of its axes
 *   wardley         components and anchors by [visibility, evolution], what needs what, what moves on; a pipeline is read
 *                   as its components, each linked to what they are variants of; notes, annotations and accelerators
 *                   become notes beside the map
 *   cynefin         what stands in the five domains, and what moves from one thing to another. A move between two
 *                   domains has nothing it could start from: all of them are listed in a note
 * Sizes, colours and the places of labels are not kept: the picture follows from what the text says.
 */
import { isStyling } from './mermaid-kinds.js';
import { nameOf, textOf, unquote } from './common.js';

/** Where `mark` first stands outside quotes, from `from` on; -1 = nowhere. */
function outside(text, mark, from = 0) {
    let quote = null;
    for (let i = from; i < text.length; i += 1) {
        const c = text[i];
        if (quote) { if (c === quote) quote = null; } else if (text.startsWith(mark, i)) return i;
        else if (c === '"') quote = c;
    }
    return -1;
}
const titleOf = (text) => /^title\s+(\S.*)$/i.exec(text)?.[1] ?? null;
const share = (value) => { const n = value > 1 ? value / 100 : value; return Math.round(Math.min(1, Math.max(0, n)) * 1e4) / 1e4; };

/** `name [a, b] rest` → { name, numbers, rest }; numbers = null when there are none in brackets. */
function placed(text) {
    const quoted = text[0] === '"' ? text.indexOf('"', 1) : -1;
    const open = text.indexOf('[', quoted + 1);
    const close = open < 0 ? -1 : text.indexOf(']', open);
    if (close < 0) return { name: nameOf(unquote(text)), numbers: null, rest: '' };
    const numbers = text.slice(open + 1, close).split(',').map((part) => (part.trim() ? Number(part) : NaN));
    return { name: nameOf(unquote(text.slice(0, open))), numbers: numbers.every(Number.isFinite) ? numbers : null, rest: text.slice(close + 1) };
}

/* ───────────────────────── quadrantChart ───────────────────────── */

export function parseQuadrant({ lines, issues }) {
    const nodes = [];
    const names = [];
    // what the text does not say is said to be nothing, so that a chart does not get what a new one begins with
    const settings = { xLow: '', xHigh: '', yLow: '', yHigh: '' };
    let name = '';
    for (const { n, text } of lines) {
        // a point: `Name:::class: [0.3, 0.6] radius: 12` — looked for first, as a name may begin with any word
        const open = text.lastIndexOf('[');
        const { numbers } = placed(open < 0 ? '' : text.slice(open));
        const label = open < 0 ? '' : text.slice(0, open).trim();
        if (numbers?.length === 2 && label.endsWith(':')) {
            const styled = label.lastIndexOf(':::');
            const [across, upward] = numbers.map((v) => Math.min(1, Math.max(0, v)));
            nodes.push({ key: `point:${n}`, kinds: ['quadrantPoint'], props: { name: nameOf(unquote(styled > 0 ? label.slice(0, styled) : label.slice(0, -1))), across, upward }, line: n });
            continue;
        }
        const axis = /^([xy])-axis\s+(\S.*)$/i.exec(text);
        const quadrant = /^quadrant-([1-4])\s+(\S.*)$/i.exec(text);
        if (axis) {
            const arrow = axis[2].indexOf('-->');
            const key = axis[1].toLowerCase();
            settings[`${key}Low`] = nameOf(unquote(arrow < 0 ? axis[2] : axis[2].slice(0, arrow)));
            settings[`${key}High`] = arrow < 0 ? '' : nameOf(unquote(axis[2].slice(arrow + 3)));
        } else if (quadrant) names[quadrant[1] - 1] = nameOf(unquote(quadrant[2]));
        else if (titleOf(text)) name = nameOf(unquote(titleOf(text)));
        else if (!isStyling(text)) issues.add('unparsed', n, text);
    }
    settings.quadrantNames = Array.from(names, (entry) => entry || '-');
    return { name, settings, nodes, links: [], notes: [] };
}

/* ───────────────────────── wardley ───────────────────────── */

const LINK = /-\.->|-->|->|\+(?:'[^']*'|"[^"]*")?(?:<>|<|>)/g;
const MARKS = new Set(['build', 'buy', 'outsource']);
const MOST_PHASES = 12;                                      // as in the schema

export function parseWardley({ lines, issues }) {
    const nodes = new Map();
    const links = [];
    const notes = [];
    const settings = {};
    const moves = [];
    let name = '';
    let pipeline = null;                                     // the component whose variants are being read
    const add = (n, text, more, coordinates) => {
        const { name: label, numbers, rest } = placed(text);
        if (!label) { issues.add('unparsed', n, text); return; }
        const props = { name: label, wardleyType: 'component', ...more };
        coordinates.forEach((key, i) => { if (numbers && Number.isFinite(numbers[i])) props[key] = share(numbers[i]); });
        for (const [, word] of rest.matchAll(/\(([^()]*)\)/g)) {
            const mark = word.trim().toLowerCase();
            if (mark === 'inertia') props.hasInertia = true;
            else if (MARKS.has(mark)) props.sourcing = mark;
            else issues.add('unparsed', n, `(${word.trim()})`);
        }
        if (nodes.has(label)) Object.assign(nodes.get(label).props, props);
        else nodes.set(label, { key: label, kinds: ['wardleyComponent'], props, line: n });
        if (pipeline) links.push({ from: pipeline, to: label, kinds: ['wardleyLink'], line: n });
    };
    /** `A -> B; label`, `A +'text'> B` → its links, or null. */
    const linksOf = (n, text) => {
        LINK.lastIndex = text[0] === '"' ? text.indexOf('"', 1) + 1 : 0;
        const arrow = LINK.exec(text);
        if (!arrow) return null;
        const semicolon = outside(text, ';', LINK.lastIndex);
        const from = nameOf(unquote(text.slice(0, arrow.index)));
        const to = nameOf(unquote(text.slice(LINK.lastIndex, semicolon < 0 ? text.length : semicolon)));
        if (!from || !to) return null;
        const flow = arrow[0][0] === '+';
        const label = nameOf(unquote(semicolon < 0 ? (flow ? arrow[0].slice(1).replace(/<>$|[<>]$/, '') : '') : text.slice(semicolon + 1)));
        const link = (a, b) => ({ from: a, to: b, kinds: ['wardleyLink'], label, props: flow ? { linkKind: 'flow' } : {}, line: n });
        return flow && arrow[0].endsWith('<>') ? [link(from, to), link(to, from)] : [flow && arrow[0].endsWith('<') ? link(to, from) : link(from, to)];
    };
    for (const { n, text } of lines) {
        const said = /^([a-z]+)\s+(\S.*)$/i.exec(text);
        const word = said?.[1].toLowerCase();
        const rest = said?.[2] ?? '';
        const made = /^(component|anchor|evolve|pipeline|evolution)$/.test(word) ? null : linksOf(n, text);
        if (text === '}') pipeline = null;
        else if (word === 'title') name = nameOf(unquote(rest));
        else if (made) links.push(...made);
        else if (word === 'component') add(n, rest, {}, pipeline ? ['evolution'] : ['visibility', 'evolution']);
        else if (word === 'anchor') add(n, rest, { wardleyType: 'anchor' }, ['visibility', 'evolution']);
        else if (word === 'evolve') {
            const label = rest.indexOf(' label ');
            const line = (label < 0 ? rest : rest.slice(0, label)).trim();
            const blank = line.lastIndexOf(' ');
            const to = blank < 0 ? NaN : Number(line.slice(blank + 1));
            if (Number.isFinite(to)) moves.push({ n, text, to: share(to), of: nameOf(unquote(line.slice(0, blank))) });
            else issues.add('unparsed', n, text);
        } else if (word === 'pipeline') pipeline = nameOf(unquote(rest.replace(/\{$/, '')));
        else if (word === 'evolution') {
            const phases = rest.split('->').map((phase) => nameOf(unquote(phase.replace(/@[^@]*$/, ''))) || '-');
            settings.phaseNames = phases.splice(0, MOST_PHASES);
            if (phases.length) issues.add('unsupported', n, phases.join(' -> '));
        }
        else if (/^(note|annotation|accelerator|deaccelerator)$/.test(word)) {
            // [[0.4, 0.5], [0.1, 0.8]]: where it stands is not kept
            const bare = textOf(unquote(rest.replace(/\[[^[\]]*\]/g, ' ').replace(/\[[^[\]]*\]/g, ' ').replace(/^(\d+)[\s,]+/, '$1: ').replace(/"/g, ' ')));
            if (bare) notes.push({ text: word === 'note' || word === 'annotation' ? bare : `${word}: ${bare}`, line: n });
        } else if (!/^(size|annotations)\s*\[/i.test(text) && !isStyling(text)) issues.add('unparsed', n, text);
    }
    for (const { n, text, to, of } of moves) if (nodes.has(of)) nodes.get(of).props.evolvesTo = to; else issues.add('unparsed', n, text);
    // the variants of a component stand just below it
    for (const { from, to, props } of links) {
        const [parent, variant] = [nodes.get(from), nodes.get(to)];
        if (!props && variant && variant.props.visibility === undefined && parent?.props.visibility !== undefined) variant.props.visibility = share(Math.max(0, parent.props.visibility - 0.07));
    }
    return { name, settings, nodes: [...nodes.values()], links, notes };
}

/* ───────────────────────── cynefin ───────────────────────── */

// (what the domains were called before)
const DOMAINS = { complex: 'complex', complicated: 'complicated', clear: 'clear', obvious: 'clear', simple: 'clear', chaotic: 'chaotic', confusion: 'confusion', confused: 'confusion', disorder: 'confusion' };
const domainOf = (text) => (Object.hasOwn(DOMAINS, text.toLowerCase()) ? DOMAINS[text.toLowerCase()] : null);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

export function parseCynefin({ lines, issues }) {
    const nodes = [];
    const links = [];
    const between = [];                                      // the moves that do not start and end at a thing
    const byName = new Map();
    let name = '';
    let domain = null;
    const moves = [];
    for (const { n, text } of lines) {
        const arrow = outside(text, '-->');
        const block = domainOf(/^([a-z]+)\s*[:{]?$/i.exec(text)?.[1] ?? '');
        if (arrow > 0) {
            const colon = outside(text, ':', arrow);
            moves.push({ n, ends: [text.slice(0, arrow), text.slice(arrow + 3, colon < 0 ? text.length : colon)].map((end) => nameOf(unquote(end))), label: colon < 0 ? '' : nameOf(unquote(text.slice(colon + 1))) });
        } else if (block) domain = block;
        else if (/^["']/.test(text) && domain) {
            const node = { key: `item:${n}`, kinds: ['cynefinItem'], props: { name: nameOf(unquote(text)), domain }, line: n };
            nodes.push(node);
            if (!byName.has(node.props.name)) byName.set(node.props.name, node.key);
        } else if (titleOf(text)) name = nameOf(unquote(titleOf(text)));
        else if (text !== '}' && !isStyling(text)) issues.add('unparsed', n, text);
    }
    for (const { n, ends, label } of moves) {
        const [from, to] = ends.map((end) => byName.get(end));
        if (from && to) links.push({ from, to, kinds: ['cynefinMove'], label, line: n });
        else if (ends.every((end) => byName.has(end) || domainOf(end))) between.push(`${ends.map((end) => (byName.has(end) ? end : capital(domainOf(end)))).join(' → ')}${label ? `: ${label}` : ''}`);
        else issues.add('link-skipped', n, ends.join(' → '));
    }
    return { name, nodes, links, notes: between.length ? [{ text: between.join('\n').slice(0, 4000), line: 0 }] : [] };
}
