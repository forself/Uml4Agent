/**
 * text-format.js — UML 2.0 textual notation for members and labels. Pure string functions.
 *
 *   attribute : visibility /name : type [multiplicity] = default {properties}
 *   operation : visibility name(direction name : type = default, …) : returnType {properties}
 *   transition: trigger [guard] / effect
 */
const DEFAULT_GUILLEMETS = { open: '«', close: '»' };

export function formatStereotypes(list, guillemets = DEFAULT_GUILLEMETS) {
    const names = (list || []).map((s) => String(s).trim()).filter(Boolean);
    if (!names.length) return '';
    return `${guillemets.open}${names.join(', ')}${guillemets.close}`;
}

export function formatKeyword(keyword, guillemets = DEFAULT_GUILLEMETS) {
    return keyword ? `${guillemets.open}${keyword}${guillemets.close}` : '';
}

function props(list) {
    const names = (list || []).map((p) => String(p).trim()).filter(Boolean);
    return names.length ? ` {${names.join(', ')}}` : '';
}

/** The mark in front of a member; `gap` is what the text form of the document puts behind it. */
const visibilityMark = (member, gap) => (member.visibility ? `${member.visibility}${gap}` : '');

export function formatAttribute(a, gap = '') {
    let text = `${visibilityMark(a, gap)}${a.isDerived ? '/' : ''}${a.name ?? ''}`;
    if (a.type) text += ` : ${a.type}`;
    if (a.multiplicity) text += ` [${a.multiplicity}]`;
    if (a.default !== undefined && a.default !== null && a.default !== '') text += ` = ${a.default}`;
    const extra = [...(a.properties || [])];
    if (a.isReadOnly) extra.push('readOnly');
    text += props(extra);
    return { text, underline: !!a.isStatic, italic: false };
}

export function formatParameter(p) {
    let text = p.direction && p.direction !== 'in' ? `${p.direction} ` : '';
    text += p.name ?? '';
    if (p.type) text += `${p.name ? ' ' : ''}: ${p.type}`;
    if (p.multiplicity) text += ` [${p.multiplicity}]`;
    if (p.default !== undefined && p.default !== null && p.default !== '') text += ` = ${p.default}`;
    return text;
}

export function formatOperation(o, gap = '') {
    const params = (o.params || []).map(formatParameter).join(', ');
    let text = `${visibilityMark(o, gap)}${o.name ?? ''}(${params})`;
    if (o.returnType) text += ` : ${o.returnType}`;
    const extra = [...(o.properties || [])];
    if (o.isQuery) extra.push('query');
    text += props(extra);
    return { text, underline: !!o.isStatic, italic: !!o.isAbstract };
}

export function formatSlot(s) {
    return { text: s.value === undefined || s.value === null ? `${s.name}` : `${s.name} = ${s.value}`, underline: false, italic: false };
}

/** `name : Classifier`; an anonymous instance is written `:Classifier`. */
export function formatInstanceName(el) {
    const name = el.name ?? '';
    if (!el.classifier) return name;
    return name ? `${name} : ${el.classifier}` : `:${el.classifier}`;
}

/** Part / role in a structured classifier: `name : Type [multiplicity]`. */
export function formatPartName(el) {
    const base = formatInstanceName(el);
    return el.multiplicity ? `${base} [${el.multiplicity}]` : base;
}

/** Communication diagram message: `1.2: label`. */
export function formatSequencedMessage(el) {
    const seq = el.sequenceNumber ?? (el.order !== undefined ? String(el.order) : '');
    const text = el.label ?? el.name ?? '';
    return seq ? `${seq}: ${text}` : text;
}

/** trigger [guard] / effect — pieces omitted when empty. */
export function formatTransitionLabel({ trigger, guard, effect } = {}) {
    let text = trigger ? String(trigger) : '';
    if (guard) text += `${text ? ' ' : ''}[${guard}]`;
    if (effect) text += `${text ? ' ' : ''}/ ${effect}`;
    return text;
}

export function formatInternalActivities(el) {
    const lines = [];
    if (el.entry) lines.push(`entry / ${el.entry}`);
    if (el.exit) lines.push(`exit / ${el.exit}`);
    if (el.do) lines.push(`do / ${el.do}`);
    for (const t of el.internalTransitions || []) lines.push(formatTransitionLabel(t));
    return lines;
}

export function formatGuard(guard) {
    return guard ? `[${guard}]` : '';
}

/**
 * An attribute of an entity (ER) as the cells of its row: the keys it is part of, its name, its type with the default
 * value, and marks (marks.required for an attribute that must have a value and is not a primary key).
 */
export function formatColumn(a, marks = {}) {
    const hasDefault = a.default !== undefined && a.default !== null && a.default !== '';
    return {
        keys: (a.keys || []).join(','),
        name: `${a.isDerived ? '/' : ''}${a.name ?? ''}`,
        type: [a.type, a.multiplicity ? `[${a.multiplicity}]` : '', hasDefault ? `= ${a.default}` : ''].filter(Boolean).join(' '),
        marks: a.isRequired && !(a.keys || []).includes('PK') ? (marks.required || '') : '',
    };
}
