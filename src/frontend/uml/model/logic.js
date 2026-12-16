/**
 * logic.js — the pins of the parts of a logic circuit, and the wires on them (pure, no DOM).
 *
 * A wire runs from an output pin to an input pin. Which pins a part has follows from what it is
 * (diagram-rules.json `logic`): a gate has `inputs` inputs (one when its type says so) and one output; an input
 * terminal one output, an output terminal one input; a flip-flop the pins of its type; a block the pins it lists.
 * A pin whose name starts with "/" is a negated one (drawn with a bar over the name): "/Q".
 */
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** @returns {{ inputs: string[], outputs: string[] } | null} null for an element that is no part of a circuit */
export function pinsOf(element, rules) {
    const table = rules?.logic || {};
    switch (element?.kind) {
        case 'gate': {
            const gate = table.gates?.[element.gateType] || table.gates?.and || {};
            const count = gate.inputs === 1 ? 1 : clamp(Math.round(Number(element.inputs) || 2), 2, table.maxInputs ?? 8);
            return { inputs: Array.from({ length: count }, (_, i) => `in${i + 1}`), outputs: ['out'] };
        }
        case 'logicInput': return { inputs: [], outputs: ['out'] };
        case 'logicOutput': return { inputs: ['in'], outputs: [] };
        case 'flipFlop': {
            const type = table.flipFlops?.[element.ffType] || table.flipFlops?.d || { inputs: ['D', 'CLK'], outputs: ['Q', '/Q'] };
            return { inputs: [...type.inputs], outputs: [...type.outputs] };
        }
        case 'logicBlock':
            return { inputs: element.pinsIn?.length ? [...element.pinsIn] : ['in'], outputs: element.pinsOut?.length ? [...element.pinsOut] : ['out'] };
        default: return null;
    }
}

/** Whether the output of a gate is negated (drawn with a bubble). */
export const isNegated = (element, rules) => !!rules?.logic?.gates?.[element?.gateType]?.negated;

const wires = (doc) => (doc?.model?.relations || []).filter((r) => r.kind === 'wire');

/** The first input pin of an element that no wire ends in (`except` = a wire that does not count), or null. */
export function freeInput(doc, element, rules, except = null) {
    const pins = pinsOf(element, rules);
    if (!pins) return null;
    const taken = new Set(wires(doc).filter((r) => r.target === element.id && r.id !== except).map((r) => r.targetPin));
    return pins.inputs.find((name) => !taken.has(name)) ?? null;
}

/** Whether another wire already ends in an input pin. */
export function inputTaken(doc, elementId, pin, except = null) {
    return wires(doc).some((r) => r.target === elementId && r.targetPin === pin && r.id !== except);
}

/**
 * Give a new wire its pins where it names none (or names one that is not there): the first output of its source,
 * the first free input of its target. `doc` is the document the wire is about to join.
 * @returns {boolean} false when the target has no free input left
 */
export function assignPins(doc, relation, { source, target }, rules) {
    const from = pinsOf(source, rules);
    const to = pinsOf(target, rules);
    if (!from?.outputs.length || !to?.inputs.length) return false;
    if (!from.outputs.includes(relation.sourcePin)) relation.sourcePin = from.outputs[0];
    if (!to.inputs.includes(relation.targetPin) || inputTaken(doc, target.id, relation.targetPin, relation.id)) {
        const free = freeInput(doc, target, rules, relation.id);
        if (!free) return false;
        relation.targetPin = free;
    }
    return true;
}

/** The pin at a place along the side of a part (t = 0 at the top … 1 at the bottom): inputs for 'target', outputs for 'source'. */
export function pinAt(element, rules, end, t) {
    const pins = pinsOf(element, rules);
    const list = end === 'source' ? pins?.outputs : pins?.inputs;
    if (!list?.length) return null;
    return list[clamp(Math.floor((Number(t) || 0) * list.length), 0, list.length - 1)];
}

/** What is wrong with the wires of a document: [{ id, message }] — a pin that is not there, an input with two wires. */
export function wireIssues(doc, rules) {
    const elements = new Map((doc?.model?.elements || []).map((e) => [e.id, e]));
    const issues = [];
    const driven = new Map();
    for (const wire of wires(doc)) {
        const from = pinsOf(elements.get(wire.source), rules);
        const to = pinsOf(elements.get(wire.target), rules);
        if (!from || !to) continue;                                  // the kinds of the ends are the rules' business
        if (!from.outputs.includes(wire.sourcePin)) issues.push({ id: wire.id, message: `wire "${wire.id}": "${wire.source}" has no output pin "${wire.sourcePin ?? ''}"` });
        if (!to.inputs.includes(wire.targetPin)) { issues.push({ id: wire.id, message: `wire "${wire.id}": "${wire.target}" has no input pin "${wire.targetPin ?? ''}"` }); continue; }
        const key = `${wire.target}|${wire.targetPin}`;
        if (driven.has(key)) issues.push({ id: wire.id, message: `wire "${wire.id}": input "${wire.targetPin}" of "${wire.target}" already has a wire ("${driven.get(key)}")` });
        else driven.set(key, wire.id);
    }
    return issues;
}
