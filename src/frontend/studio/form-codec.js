/**
 * form-codec.js — glue between uml-element-forms.json and the document model (pure, no DOM).
 *
 *   fieldNamesFor(forms, target)            which fields a selection shows
 *   expandFields(forms, names, elements, labelOf)   a field with `each` → one for every such element of the diagram
 *   buildFormDefinition(forms, names)       → Bricks4Agent form definition { fields: [...] } (Studio-only keys removed)
 *   readValues(forms, names, sources)       model → form values
 *   buildPatches(forms, names, values, sources) → { patches: { item, view, diagram, document, export, code }, errors }
 *
 * `sources` = { item, view, diagram, document, export, code }: the objects each field target reads from.
 * A codec is a pair of functions; member lists use the UML text syntax of render/text-parse.js.
 * `each` in a field names an element kind: the field stands for as many as the diagram has elements of that kind (the
 * sets an overlap may be common to: a switch for each). `of` is then the id of the one it is about.
 */
import {
    parseAttribute, attributeToText, parseOperation, operationToText, parseSlot, slotsToText, parseTransitionLabel,
    internalTransitionsToText, parseOperands, operandsToText, parseExecutions, executionsToText, parseRegions, regionsToText, parseChanges, changesToText,
    parseCsv, csvToText, parseList, listToText, parseIdList, splitLines, parseColumn, columnToText, parseKeyPairs, keyPairsToText,
} from '../uml/render/text-parse.js';

const STUDIO_KEYS = new Set(['path', 'codec', 'target', 'default', 'range', 'each', 'of']);
const REMOVE = null;

/** Parse a memo line by line; lines that do not parse are reported instead of silently dropped. */
function perLine(parse) {
    return (text) => {
        const out = [];
        const bad = [];
        String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
            const line = raw.trim();
            if (!line) return;
            const value = parse(line);
            if (value === null || value === undefined || (typeof value === 'object' && !Object.keys(value).length)) bad.push({ line: i + 1, text: line });
            else out.push(value);
        });
        return { value: out.length ? out : REMOVE, bad };
    };
}

const ok = (value) => ({ value, bad: [] });
const emptyToRemove = (list) => (list && list.length ? list : REMOVE);

/**
 * codec: toForm(modelValue, def) → form value; toModel(formValue, def, current) → { value | null (= remove), bad: [] },
 * current = the model value as the fields before this one leave it (several may edit one list)
 */
export const CODECS = {
    text: {
        toForm: (v) => (v === undefined || v === null ? '' : String(v)),
        toModel: (v) => { const s = String(v ?? ''); return ok(s.trim() === '' ? REMOVE : s); },
    },
    csv: { toForm: (v) => csvToText(v), toModel: (v) => ok(emptyToRemove(parseCsv(v))) },
    lines: { toForm: (v) => listToText(v), toModel: (v) => ok(emptyToRemove(parseList(v))) },
    idList: { toForm: (v) => csvToText(v), toModel: (v) => ok(emptyToRemove(parseIdList(v))) },
    // whether the id a field is about (`of`) is in a list of ids
    member: {
        toForm: (v, def) => (v || []).includes(def.of),
        toModel: (v, def, current) => ok(emptyToRemove([...(current || []).filter((id) => id !== def.of), ...(v === true ? [def.of] : [])])),
    },
    flag: { toForm: (v) => v === true, toModel: (v) => ok(v === true ? true : REMOVE) },
    bool: { toForm: (v, def) => (typeof v === 'boolean' ? v : def.default !== false), toModel: (v) => ok(v === true) },
    number: {
        toForm: (v) => (typeof v === 'number' ? v : null),
        toModel: (v) => {
            if (v === null || v === undefined || v === '') return ok(REMOVE);
            const n = Number(v);
            return Number.isFinite(n) ? ok(n) : { value: REMOVE, bad: [{ line: 1, text: String(v) }] };
        },
    },
    // a number that may have decimals or be any size, typed as text: the scaffold's number field takes whole numbers, and
    // only those between the limits its definition states (0 … 100 where it states none). range: [lowest, highest], null = none
    decimal: {
        toForm: (v) => (typeof v === 'number' ? String(v) : ''),
        toModel: (v, def) => {
            const text = String(v ?? '').trim();
            if (!text) return ok(REMOVE);
            const n = Number(text);
            const [low, high] = def?.range || [];
            return Number.isFinite(n) ? ok(Math.min(high ?? Infinity, Math.max(low ?? -Infinity, n))) : { value: REMOVE, bad: [{ line: 1, text }] };
        },
    },
    // a list of numbers: `3, 5.5, 8` (blanks and semicolons separate as well); `-` = no number at this place (null)
    numbers: {
        toForm: (v) => (Array.isArray(v) ? v.map((n) => n ?? '-').join(', ') : ''),
        toModel: (v) => {
            const words = String(v ?? '').split(/[\s,;]+/).filter(Boolean);
            const wrong = words.find((word) => word !== '-' && !Number.isFinite(Number(word)));
            return wrong === undefined ? ok(emptyToRemove(words.map((word) => (word === '-' ? null : Number(word))))) : { value: REMOVE, bad: [{ line: 1, text: wrong }] };
        },
    },
    numberChoice: { toForm: (v) => (v === undefined || v === null ? '' : String(v)), toModel: (v) => ok(v === '' || v === null || v === undefined ? REMOVE : Number(v)) },
    tristate: {
        toForm: (v) => (v === true ? 'true' : v === false ? 'false' : 'unset'),
        toModel: (v) => ok(v === 'true' ? true : v === 'false' ? false : REMOVE),
    },
    aggregation: { toForm: (v) => v || 'none', toModel: (v) => ok(!v || v === 'none' ? REMOVE : v) },
    variant: { toForm: (v) => v || 'default', toModel: (v) => ok(!v || v === 'default' ? REMOVE : v) },
    display: { toForm: (v) => v || 'state', toModel: (v) => ok(!v || v === 'state' ? REMOVE : v) },
    routing: { toForm: (v) => v || 'straight', toModel: (v) => ok(v || 'straight') },
    // a select whose `default` option is what an absent property means: choosing it removes the property
    choice: { toForm: (v, def) => v ?? def.default ?? '', toModel: (v, def) => ok(!v || v === def.default ? REMOVE : v) },
    anchorSide: { toForm: (v) => v || 'auto', toModel: (v) => ok(!v || v === 'auto' ? REMOVE : v) },
    optionalNumber: {
        toForm: (v) => (typeof v === 'number' ? String(v) : 'default'),
        toModel: (v) => ok(v === 'default' || v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? REMOVE : Number(v)),
    },
    paint: { toForm: (v) => v || 'default', toModel: (v) => ok(!v || v === 'default' ? REMOVE : v) },
    attributes: { toForm: (v) => (v || []).map(attributeToText).join('\n'), toModel: perLine(parseAttribute) },
    operations: { toForm: (v) => (v || []).map(operationToText).join('\n'), toModel: perLine(parseOperation) },
    // the attributes of an entity (ER), one per line: `PK id : int`
    columns: { toForm: (v) => (v || []).map(columnToText).join('\n'), toModel: perLine(parseColumn) },
    // the columns a relationship (ER) is made of: `memberId -> id, …`
    keyPairs: {
        toForm: (v) => keyPairsToText(v),
        toModel: (v) => { const { pairs, bad } = parseKeyPairs(v); return { value: pairs.length ? pairs : REMOVE, bad: bad.map((text, i) => ({ line: i + 1, text })) }; },
    },
    // a toggle that is on unless the property says false: switching it on again removes the property
    unlessFalse: { toForm: (v) => v !== false, toModel: (v) => ok(v === false ? false : REMOVE) },
    slots: { toForm: (v) => slotsToText(v), toModel: perLine(parseSlot) },
    internalTransitions: { toForm: (v) => internalTransitionsToText(v), toModel: perLine(parseTransitionLabel) },
    operands: {
        toForm: (v) => operandsToText(v),
        toModel: (v) => {
            const parsed = parseOperands(v);
            const lines = splitLines(v);
            const bad = lines.length > parsed.length ? [{ line: 1, text: lines.find((l) => !parseOperands(l).length) || lines[0] }] : [];
            return { value: emptyToRemove(parsed), bad };
        },
    },
    // the executions of a lifeline, one per line: `message_1 -> message_4`
    executions: { toForm: (v) => executionsToText(v), toModel: perLine((line) => parseExecutions(line)[0]) },
    regions: { toForm: (v) => regionsToText(v), toModel: (v) => ok(emptyToRemove(parseRegions(v))) },
    changes: {
        toForm: (v) => changesToText(v),
        toModel: (v) => {
            const parsed = parseChanges(v);
            const lines = splitLines(v);
            const bad = lines.length > parsed.length ? [{ line: 1, text: lines.find((l) => !parseChanges(l).length) || lines[0] }] : [];
            return { value: parsed, bad };
        },
    },
};

function codecOf(def) {
    if (def.codec && CODECS[def.codec]) return CODECS[def.codec];
    if (def.fieldType === 'toggle') return CODECS.flag;
    if (def.fieldType === 'number') return CODECS.number;
    return CODECS.text;
}

/**
 * @param {object} forms   uml-element-forms.json
 * @param {object} target  { type: 'element' | 'relation' | 'diagram' | 'export' | 'code', kind?, diagramType }
 */
export function fieldNamesFor(forms, { type, kind = null, diagramType = null }) {
    if (type === 'export' || type === 'code') return (forms[type] || []).filter((name) => forms.fields?.[name]);
    if (type === 'diagram') return [...(forms.diagram?.[diagramType] ?? forms.diagram?.default ?? [])];
    const table = type === 'relation' ? forms.relations : forms.elements;
    const names = table?.[`${kind}@${diagramType}`] ?? table?.[kind] ?? table?.default ?? [];
    return names.filter((name) => forms.fields?.[name]);
}

/**
 * The fields with `each` taken apart: one field for every element of that kind, in their order.
 * @param {object[]} elements   the elements of the diagram
 * @param {function} labelOf    (field, element) → the label of its field
 * @returns {{ forms, names }}  what the functions below take; as given when no field is of that sort
 */
export function expandFields(forms, names, elements, labelOf) {
    if (!names.some((name) => forms.fields[name].each)) return { forms, names };
    const fields = { ...forms.fields };
    const all = names.flatMap((name) => {
        const def = fields[name];
        if (!def.each) return [name];
        return elements.filter((element) => element.kind === def.each).map((element) => {
            fields[`${name}_${element.id}`] = { ...def, label: labelOf(def, element), of: element.id };
            return `${name}_${element.id}`;
        });
    });
    return { forms: { ...forms, fields }, names: all };
}

/** Bricks4Agent form definition: one field per row, Studio-only keys stripped. */
export function buildFormDefinition(forms, names, { name = 'UmlPropertiesForm', readonly = false } = {}) {
    const fields = names.map((fieldName, i) => {
        const def = forms.fields[fieldName];
        const field = { fieldName, formRow: i + 1 };
        for (const [key, value] of Object.entries(def)) if (!STUDIO_KEYS.has(key)) field[key] = value;
        // (the scaffold's own placeholder is Chinese in every language)
        if (def.fieldType === 'select' && !field.placeholder) field.placeholder = 'i18n:umlStudio.form.choose';
        if (readonly) field.isReadonly = true;
        return field;
    });
    return { name, type: 'form', fields };
}

function getPath(source, path) {
    let cursor = source;
    for (const key of path.split('.')) {
        if (cursor === null || typeof cursor !== 'object') return undefined;
        cursor = cursor[key];
    }
    return cursor;
}

export function readValues(forms, names, sources) {
    const values = {};
    for (const fieldName of names) {
        const def = forms.fields[fieldName];
        const source = sources[def.target || 'item'];
        values[fieldName] = codecOf(def).toForm(source ? getPath(source, def.path || fieldName) : undefined, def);
    }
    return values;
}

/**
 * Form values → one patch per target. A nested path ("sourceEnd.role") patches a copy of the whole top-level object,
 * so the edit API replaces it in one go; an object that ends up empty is removed.
 */
export function buildPatches(forms, names, values, sources) {
    const patches = { item: {}, view: {}, diagram: {}, document: {}, export: {}, code: {} };
    const errors = [];
    for (const fieldName of names) {
        if (!(fieldName in values)) continue;
        const def = forms.fields[fieldName];
        const target = def.target || 'item';
        const codec = codecOf(def);
        // a field the user did not touch never rewrites the model, however the stored value is spelled
        // (explicit false, "", "none", different key order …)
        if (values[fieldName] === codec.toForm(getPath(sources[target] || {}, def.path || fieldName), def)) continue;
        const patch = patches[target];
        const { value, bad } = codec.toModel(values[fieldName], def, getPath({ ...sources[target], ...patch }, def.path || fieldName));
        if (bad.length) { errors.push({ fieldName, label: def.label, ...bad[0] }); continue; }
        const keys = (def.path || fieldName).split('.');
        if (keys.length === 1) { patch[keys[0]] = value; continue; }
        const top = keys[0];
        if (patch[top] === undefined || patch[top] === null) {
            const current = sources[target]?.[top];
            patch[top] = current && typeof current === 'object' ? JSON.parse(JSON.stringify(current)) : {};
        }
        let cursor = patch[top];
        for (const key of keys.slice(1, -1)) {
            if (cursor[key] === null || typeof cursor[key] !== 'object') cursor[key] = {};
            cursor = cursor[key];
        }
        const leaf = keys[keys.length - 1];
        if (value === REMOVE) delete cursor[leaf]; else cursor[leaf] = value;
    }
    for (const patch of Object.values(patches)) {
        for (const [key, value] of Object.entries(patch)) {
            if (value && typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length) patch[key] = REMOVE;
        }
    }
    return { patches, errors };
}

/** Apply the `document` patch (meta / style) in place. Returns whether anything changed. */
export function applyDocumentPatch(doc, patch) {
    let changed = false;
    for (const [key, value] of Object.entries(patch || {})) {
        if (key !== 'meta' && key !== 'style') continue;
        const before = JSON.stringify(doc[key] ?? null);
        if (value === REMOVE) delete doc[key]; else doc[key] = value;
        if (JSON.stringify(doc[key] ?? null) !== before) changed = true;
    }
    return changed;
}
