/**
 * logic.js — the pins of the parts of a circuit, and the wires on them (pure, no DOM).
 *
 * A wire runs from an output pin to an input pin. Which pins a part has follows from what it is
 * (diagram-rules.json `logic`): in a logic circuit a gate has `inputs` inputs (one when its type says so) and one output; an input
 * terminal one output, an output terminal one input; a flip-flop the pins of its type; a block the pins it lists.
 * A pin whose name starts with "/" is a negated one (drawn with a bar over the name): "/Q".
 * The parts of an electrical circuit have terminals instead (diagram-rules.json `terminals`): the current does not
 * care which end of a wire was drawn first, so each of them may be either end, and of any number of wires (`shared`).
 */
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Whether a relation of this kind says which pins it joins (a wire does). */
export const namesPins = (kind, rules) => rules?.relationEnds?.[kind]?.pins ?? kind === 'wire';

/** The names of the terminals of a part, or null for a kind that has none. */
function terminalsOf(element, rules) {
    const entry = rules?.terminals?.[element?.kind];
    return entry?.pins ? entry.values?.[element[entry.by]] || entry.pins : null;
}

/** @returns {{ inputs: string[], outputs: string[], shared?: boolean } | null} null for an element that is no part of a circuit */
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
        default: {
            const names = terminalsOf(element, rules);
            return names ? { inputs: [...names], outputs: [...names].reverse(), shared: true } : null;
        }
    }
}

/** Whether the output of a gate is negated (drawn with a bubble). */
export const isNegated = (element, rules) => !!rules?.logic?.gates?.[element?.gateType]?.negated;

const wires = (doc, rules = null) => (doc?.model?.relations || []).filter((r) => namesPins(r.kind, rules));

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

/** Whether a wire from a part to itself would end at the terminal it starts at (always, when the part has one only). */
export function endsWhereItStarts(part, { sourcePin = null, targetPin = null } = {}, rules = null) {
    const pins = pinsOf(part, rules);
    return !!pins?.shared && (pins.inputs.length < 2 || (!!sourcePin && sourcePin === targetPin));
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
    const start = to.shared && source === target ? relation.sourcePin : null;
    if (!to.inputs.includes(relation.targetPin) || relation.targetPin === start || (!to.shared && inputTaken(doc, target.id, relation.targetPin, relation.id))) {
        const free = to.shared ? to.inputs.find((name) => name !== start) : freeInput(doc, target, rules, relation.id);
        if (!free) return false;
        relation.targetPin = free;
    }
    return true;
}

/**
 * The wires of a block stay on its pins when these get other names: where a name is gone and a new one stands in its
 * place, the wire goes by the new one. `was` = pinsOf the block before the change.
 */
export function renamePins(doc, block, was) {
    const now = pinsOf(block);
    const renamed = (before, after) => new Map(before.map((name, i) => [name, after[i]]).filter(([name, next]) => next && !after.includes(name) && !before.includes(next)));
    const [inputs, outputs] = [renamed(was.inputs, now.inputs), renamed(was.outputs, now.outputs)];
    for (const wire of wires(doc)) {
        if (wire.target === block.id && inputs.has(wire.targetPin)) wire.targetPin = inputs.get(wire.targetPin);
        if (wire.source === block.id && outputs.has(wire.sourcePin)) wire.sourcePin = outputs.get(wire.sourcePin);
    }
}

/** The pin at a place along the side of a part (t = 0 at the top … 1 at the bottom): inputs for 'target', outputs for 'source'. */
export function pinAt(element, rules, end, t) {
    const pins = pinsOf(element, rules);
    const list = end === 'source' ? pins?.outputs : pins?.inputs;
    if (!list?.length) return null;
    return list[clamp(Math.floor((Number(t) || 0) * list.length), 0, list.length - 1)];
}

/**
 * What is wrong with the wires of a document: [{ id, message }] — a pin that is not there, an input with two wires, a
 * wire from a terminal to itself.
 */
export function wireIssues(doc, rules) {
    const elements = new Map((doc?.model?.elements || []).map((e) => [e.id, e]));
    const issues = [];
    const driven = new Map();
    for (const wire of wires(doc, rules)) {
        const from = pinsOf(elements.get(wire.source), rules);
        const to = pinsOf(elements.get(wire.target), rules);
        if (!from || !to) continue;                                  // the kinds of the ends are the rules' business
        if (!from.outputs.includes(wire.sourcePin)) issues.push({ id: wire.id, message: `wire "${wire.id}": "${wire.source}" has no ${from.shared ? 'terminal' : 'output pin'} "${wire.sourcePin ?? ''}"` });
        if (!to.inputs.includes(wire.targetPin)) { issues.push({ id: wire.id, message: `wire "${wire.id}": "${wire.target}" has no ${to.shared ? 'terminal' : 'input pin'} "${wire.targetPin ?? ''}"` }); continue; }
        if (to.shared) {
            if (wire.source === wire.target && wire.sourcePin === wire.targetPin) issues.push({ id: wire.id, message: `wire "${wire.id}": it runs from terminal "${wire.sourcePin}" of "${wire.source}" back to the same one` });
            continue;
        }
        const key = `${wire.target}|${wire.targetPin}`;
        if (driven.has(key)) issues.push({ id: wire.id, message: `wire "${wire.id}": input "${wire.targetPin}" of "${wire.target}" already has a wire ("${driven.get(key)}")` });
        else driven.set(key, wire.id);
    }
    return issues;
}
