/**
 * text-parse.js — the editable text form of UML members and its parsers (inverse of text-format.js).
 * Pure string functions. The Studio's property forms show members one per line in standard UML syntax:
 *
 *   attribute   +/name : Type [0..1] = default {static, readOnly, ordered}
 *   operation   +name(in a : int = 0, out b : T) : Result {static, abstract, query}
 *   slot        name = value
 *   transition  trigger [guard] / effect
 *   operand     [guard] m_1, m_2          (combined fragment: guard + the messages it encloses)
 *   region      name: s_1, s_2            (composite state: region name + nested states)
 *   change      3: Waiting / event        (timing diagram: time, state, cause)
 *
 * What the drawing shows by underline / italics (static, abstract) is written as a {property} here.
 */
import { formatAttribute, formatOperation, formatTransitionLabel } from './text-format.js';

const MULTIPLICITY = /^(\*|[0-9]+|[0-9]+\.\.([0-9]+|\*))$/;
const VISIBILITY = new Set(['+', '-', '#', '~']);
const DIRECTIONS = new Set(['in', 'out', 'inout', 'return']);
const ID = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

export function splitLines(text) {
    return String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

/** Split on a separator that is not inside () [] <> {}. */
export function splitTopLevel(text, separator = ',') {
    const parts = [];
    let depth = 0;
    let current = '';
    for (const ch of String(text)) {
        if ('([<{'.includes(ch)) depth += 1;
        else if (')]>}'.includes(ch)) depth = Math.max(0, depth - 1);
        if (ch === separator && depth === 0) { parts.push(current); current = ''; } else current += ch;
    }
    parts.push(current);
    return parts.map((p) => p.trim());
}

function indexTopLevel(text, char) {
    let depth = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === char && depth === 0) return i;
        if ('([<{'.includes(ch)) depth += 1;
        else if (')]>}'.includes(ch)) depth = Math.max(0, depth - 1);
    }
    return -1;
}

/** Peel a trailing `{a, b}` off the text. */
function takeProperties(text) {
    const m = /^(.*?)\s*\{([^{}]*)\}\s*$/.exec(text);
    if (!m) return { rest: text.trim(), properties: [] };
    return { rest: m[1].trim(), properties: m[2].split(',').map((p) => p.trim()).filter(Boolean) };
}

/** `name : type [mult] = default` → pieces (shared by attributes and parameters). */
function parseTyped(text) {
    const out = {};
    let rest = text.trim();
    const eq = indexTopLevel(rest, '=');
    if (eq >= 0) {
        const value = rest.slice(eq + 1).trim();
        if (value) out.default = value;
        rest = rest.slice(0, eq).trim();
    }
    const mult = /^(.*?)\s*\[([^\[\]]+)\]\s*$/.exec(rest);
    if (mult && MULTIPLICITY.test(mult[2].trim())) {
        out.multiplicity = mult[2].trim();
        rest = mult[1].trim();
    }
    const colon = indexTopLevel(rest, ':');
    if (colon >= 0) {
        const type = rest.slice(colon + 1).trim();
        if (type) out.type = type;
        rest = rest.slice(0, colon).trim();
    }
    out.name = rest;
    return out;
}

function flag(properties, name) {
    const i = properties.findIndex((p) => p.toLowerCase() === name.toLowerCase());
    if (i < 0) return false;
    properties.splice(i, 1);
    return true;
}

/* ── attributes ── */

export function parseAttribute(line) {
    let text = String(line ?? '').trim();
    if (!text) return null;
    const a = {};
    if (VISIBILITY.has(text[0])) { a.visibility = text[0]; text = text.slice(1).trim(); }
    if (text[0] === '/') { a.isDerived = true; text = text.slice(1).trim(); }
    const { rest, properties } = takeProperties(text);
    const typed = parseTyped(rest);
    if (!typed.name) return null;
    a.name = typed.name;
    for (const key of ['type', 'multiplicity', 'default']) if (typed[key] !== undefined) a[key] = typed[key];
    if (flag(properties, 'static')) a.isStatic = true;
    if (flag(properties, 'readOnly')) a.isReadOnly = true;
    if (properties.length) a.properties = properties;
    return a;
}

export function attributeToText(a) {
    const { text } = formatAttribute({ ...a, isReadOnly: false });
    const base = takeProperties(text);
    const extra = [...(a.isStatic ? ['static'] : []), ...(a.isReadOnly ? ['readOnly'] : []), ...base.properties];
    return extra.length ? `${base.rest} {${extra.join(', ')}}` : base.rest;
}

export const parseAttributes = (text) => splitLines(text).map(parseAttribute).filter(Boolean);
export const attributesToText = (list) => (list || []).map(attributeToText).join('\n');

/* ── operations ── */

export function parseParameter(text) {
    let rest = String(text ?? '').trim();
    if (!rest) return null;
    const p = {};
    const first = /^(\w+)\s+(.*)$/.exec(rest);
    if (first && DIRECTIONS.has(first[1])) { p.direction = first[1]; rest = first[2]; }
    const typed = parseTyped(rest);
    if (typed.name) p.name = typed.name;
    for (const key of ['type', 'multiplicity', 'default']) if (typed[key] !== undefined) p[key] = typed[key];
    return Object.keys(p).length ? p : null;
}

export function parseOperation(line) {
    let text = String(line ?? '').trim();
    if (!text) return null;
    const o = {};
    if (VISIBILITY.has(text[0])) { o.visibility = text[0]; text = text.slice(1).trim(); }
    const { rest, properties } = takeProperties(text);
    const open = rest.indexOf('(');
    if (open < 0) {
        const typed = parseTyped(rest);
        if (!typed.name) return null;
        o.name = typed.name;
        o.params = [];
        if (typed.type) o.returnType = typed.type;
    } else {
        // the matching close parenthesis of the parameter list
        let depth = 0;
        let close = -1;
        for (let i = open; i < rest.length; i += 1) {
            if (rest[i] === '(') depth += 1;
            else if (rest[i] === ')') { depth -= 1; if (depth === 0) { close = i; break; } }
        }
        if (close < 0) close = rest.length;
        o.name = rest.slice(0, open).trim();
        if (!o.name) return null;
        const inner = rest.slice(open + 1, close).trim();
        o.params = inner ? splitTopLevel(inner).map(parseParameter).filter(Boolean) : [];
        const tail = rest.slice(close + 1).trim();
        if (tail.startsWith(':')) {
            const type = tail.slice(1).trim();
            if (type) o.returnType = type;
        }
    }
    if (flag(properties, 'static')) o.isStatic = true;
    if (flag(properties, 'abstract')) o.isAbstract = true;
    if (flag(properties, 'query')) o.isQuery = true;
    if (properties.length) o.properties = properties;
    return o;
}

export function operationToText(o) {
    const { text } = formatOperation({ ...o, isQuery: false });
    const base = takeProperties(text);
    const extra = [
        ...(o.isStatic ? ['static'] : []), ...(o.isAbstract ? ['abstract'] : []), ...(o.isQuery ? ['query'] : []), ...base.properties,
    ];
    return extra.length ? `${base.rest} {${extra.join(', ')}}` : base.rest;
}

export const parseOperations = (text) => splitLines(text).map(parseOperation).filter(Boolean);
export const operationsToText = (list) => (list || []).map(operationToText).join('\n');

/* ── slots (object diagram) ── */

export function parseSlot(line) {
    const text = String(line ?? '').trim();
    if (!text) return null;
    const eq = indexTopLevel(text, '=');
    if (eq < 0) return { name: text };
    const name = text.slice(0, eq).trim();
    if (!name) return null;
    return { name, value: text.slice(eq + 1).trim() };
}

export const parseSlots = (text) => splitLines(text).map(parseSlot).filter(Boolean);
export const slotsToText = (list) => (list || [])
    .map((s) => (s.value === undefined || s.value === null ? s.name : `${s.name} = ${s.value}`)).join('\n');

/* ── transitions ── */

/** `trigger [guard] / effect` → { trigger, guard, effect } (absent pieces omitted). */
export function parseTransitionLabel(line) {
    let text = String(line ?? '').trim();
    const out = {};
    const slash = indexTopLevel(text, '/');
    if (slash >= 0) {
        const effect = text.slice(slash + 1).trim();
        if (effect) out.effect = effect;
        text = text.slice(0, slash).trim();
    }
    const guard = /^(.*?)\s*\[([^\]]*)\]\s*$/.exec(text);
    if (guard) {
        if (guard[2].trim()) out.guard = guard[2].trim();
        text = guard[1].trim();
    }
    if (text) out.trigger = text;
    return out;
}

export const parseInternalTransitions = (text) => splitLines(text).map(parseTransitionLabel).filter((t) => Object.keys(t).length);
export const internalTransitionsToText = (list) => (list || []).map((t) => formatTransitionLabel(t)).filter(Boolean).join('\n');

/* ── plain lists ── */

export const parseList = (text) => splitLines(text);
export const listToText = (list) => (list || []).join('\n');
export const parseCsv = (text) => String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
export const csvToText = (list) => (list || []).join(', ');
export const parseIdList = (text) => [...new Set(String(text ?? '').split(/[\s,]+/).map((s) => s.trim()).filter((s) => ID.test(s)))];

/* ── combined fragment operands ── */

export function parseOperands(text) {
    return splitLines(text).map((line) => {
        const m = /^\[([^\]]*)\]\s*(.*)$/.exec(line);
        const operand = {};
        const guard = m ? m[1].trim() : '';
        if (guard) operand.guard = guard;
        operand.messages = parseIdList(m ? m[2] : line);
        return operand;
    }).filter((op) => op.messages.length);
}

export const operandsToText = (list) => (list || [])
    .map((op) => `${op.guard ? `[${op.guard}] ` : ''}${(op.messages || []).join(', ')}`).join('\n');

/* ── executions of a lifeline: `message_1 -> message_4` per line; without the arrow it lasts to the end ── */

export function parseExecutions(text) {
    return splitLines(text).map((line) => {
        const [from, to, more] = line.split(/\s*(?:->|→)\s*|\s+/).filter(Boolean);
        return more === undefined && [from, to].every((id) => id === undefined || ID.test(id)) ? { from, ...(to ? { to } : {}) } : null;
    }).filter((x) => x?.from);
}

export const executionsToText = (list) => (list || []).map((x) => (x.to ? `${x.from} -> ${x.to}` : x.from)).join('\n');

/* ── composite state regions ── */

export function parseRegions(text) {
    return splitLines(text).map((line) => {
        const colon = line.indexOf(':');
        const region = {};
        const name = colon >= 0 ? line.slice(0, colon).trim() : '';
        if (name) region.name = name;
        region.members = parseIdList(colon >= 0 ? line.slice(colon + 1) : line);
        return region;
    }).filter((r) => r.name || r.members.length);
}

export const regionsToText = (list) => (list || [])
    .map((r) => `${r.name ? `${r.name}: ` : ''}${(r.members || []).join(', ')}`).join('\n');

/* ── timing diagram state changes ── */

export function parseChanges(text) {
    return splitLines(text).map((line) => {
        const m = /^(-?\d+(?:\.\d+)?)\s*:\s*(.*)$/.exec(line);
        if (!m) return null;
        const slash = m[2].indexOf('/');
        const state = (slash >= 0 ? m[2].slice(0, slash) : m[2]).trim();
        if (!state) return null;
        const change = { time: Number(m[1]), state };
        const event = slash >= 0 ? m[2].slice(slash + 1).trim() : '';
        if (event) change.event = event;
        return change;
    }).filter(Boolean).sort((a, b) => a.time - b.time);
}

export const changesToText = (list) => (list || [])
    .map((c) => `${c.time}: ${c.state}${c.event ? ` / ${c.event}` : ''}`).join('\n');

/* ── the attributes of an entity (ER): `PK,FK loanId : int`, `status : varchar(10) = 'open' not null` ── */

const COLUMN_KEYS = /^((?:PK|FK|UK)(?:\s*,\s*(?:PK|FK|UK))*)\s+/i;
const KEY_ORDER = ['PK', 'FK', 'UK'];

const COLUMN_MANY = /\s+\[(\*|[0-9]+|[0-9]+\.\.(?:[0-9]+|\*))\]$/;

/** `[keys] [/]name [: type] [[several]] [= default] [not null]` → { name, type, multiplicity, default, keys, isRequired, isDerived } */
export function parseColumn(line) {
    let text = String(line ?? '').trim();
    if (!text) return null;
    const keyed = COLUMN_KEYS.exec(text);
    const given = new Set(keyed ? keyed[1].toUpperCase().split(/[\s,]+/) : []);
    if (keyed) text = text.slice(keyed[0].length);
    const required = /\s+not\s+null$/i.exec(text);
    if (required) text = text.slice(0, required.index);
    const assigned = /\s=\s*/.exec(text);
    const value = assigned ? text.slice(assigned.index + assigned[0].length).trim() : '';
    if (assigned) text = text.slice(0, assigned.index);
    const several = COLUMN_MANY.exec(text);                 // `phones : varchar(20) [*]` (a type like int[] has no space)
    if (several) text = text.slice(0, several.index);
    const typed = /^([^:]*?)\s*(?::\s*(.*))?$/.exec(text.trim());
    const derived = !!typed && typed[1].trim().startsWith('/');
    const name = typed ? typed[1].trim().replace(/^\/\s*/, '') : '';
    if (!name) return null;
    const column = { name };
    if (typed[2] && typed[2].trim()) column.type = typed[2].trim();
    if (several) column.multiplicity = several[1];
    if (derived) column.isDerived = true;
    if (value) column.default = value;
    const keys = KEY_ORDER.filter((key) => given.has(key));
    if (keys.length) column.keys = keys;
    if (required) column.isRequired = true;
    return column;
}

export function columnToText(a) {
    const keys = (a.keys || []).join(',');
    const hasDefault = a.default !== undefined && a.default !== null && a.default !== '';
    return `${keys ? `${keys} ` : ''}${a.isDerived ? '/' : ''}${a.name ?? ''}${a.type ? ` : ${a.type}` : ''}${a.multiplicity ? ` [${a.multiplicity}]` : ''}${hasDefault ? ` = ${a.default}` : ''}${a.isRequired ? ' not null' : ''}`;
}

/* ── the columns of a relationship (ER): `memberId -> id, branchCode -> code` ── */

/** @returns {{ pairs: { column, references }[], bad: string[] }} */
export function parseKeyPairs(text) {
    const pairs = [];
    const bad = [];
    for (const part of String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
        const m = /^(.+?)\s*->\s*(.+)$/.exec(part);
        if (m && m[1].trim() && m[2].trim()) pairs.push({ column: m[1].trim(), references: m[2].trim() });
        else bad.push(part);
    }
    return { pairs, bad };
}

export const keyPairsToText = (pairs) => (pairs || []).map((pair) => `${pair.column} -> ${pair.references}`).join(', ');
