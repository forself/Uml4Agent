// add-kinds.mjs — add diagram types, element kinds and relation kinds to the definition tables in one go.
//
// A new diagram type touches many tables (schema, rules, legend, defaults, forms, strings in two languages). This
// tool takes one description (a JSON file) and writes every table, so they cannot disagree. The JSON tables keep
// their hand-kept formatting: values are located in the text and only what is new is inserted.
//
//   node scripts/add-kinds.mjs <spec.json> [--dry]
//
// The spec (every part optional):
//   legend      { file, id, family?, spec, description, frames, extra }   a legend file of its own (uml/notation)
//   categories  { id: { zh, en } }                                       new functional categories
//   diagrams    { type: { category, zh, en, defaultName, elements, relations, containers?, direction?, algorithm?,
//                         stack?, placement?, form?, sample?: { id, zh, en } } }
//   elements    { kind: { zh, en, notation, defaults?, form?, generic? = true } }
//   relations   { kind: { zh, en, notation, ends?, defaults?, form?, self?, tree?, generic? = true } }
//   treeRelations [kind]   relation kinds the tree layout follows
//   variants    { kind: { property, label: { zh, en }, values: { value: { zh, en } } } }   one palette tool per value
//   connectorEnds [kind]   element kinds a plain connector may join to anything
//   set         { rules: [[path, value]], defaults: [[path, value]] }   anything else, by path
//   fields / fieldLabels   form fields and their labels; schema { element, relation }   new properties
// Zero dependencies.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSchema } from '../src/frontend/uml/model/mini-schema.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = {
    schema: 'src/frontend/uml/model/uml-document.schema.json',
    rules: 'src/frontend/uml/model/diagram-rules.json',
    defaults: 'src/frontend/uml/model/element-defaults.json',
    forms: 'src/frontend/studio/uml-element-forms.json',
    legends: 'src/frontend/uml/notation/legends.json',
    kindsLocale: 'src/frontend/uml/components/UmlDiagram/locale.js',
    studioLocale: 'src/frontend/studio/locale.js',
};
const MARK = '// add-kinds:';       // markers in the locale files: new strings go in front of them

/** A value on one line, spaced the way the tables are written: { "a": 1, "b": ["x", "y"] } */
export function inline(value) {
    if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
    if (value && typeof value === 'object') {
        const members = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`);
        return members.length ? `{ ${members.join(', ')} }` : '{}';
    }
    return JSON.stringify(value);
}

/** Where the value at `keys` is in a JSON text: { start, end, parent: { start, end } } or null. Arrays are not entered. */
export function locate(text, keys) {
    let i = 0;
    const ws = () => { while (/\s/.test(text[i])) i += 1; };
    const string = () => { const from = i; i += 1; while (text[i] !== '"') i += text[i] === '\\' ? 2 : 1; i += 1; return JSON.parse(text.slice(from, i)); };
    const skip = () => {
        ws();
        if (text[i] === '"') { string(); return; }
        if (text[i] === '{' || text[i] === '[') {
            let depth = 0;
            do {
                if (text[i] === '"') { string(); continue; }
                if (text[i] === '{' || text[i] === '[') depth += 1;
                if (text[i] === '}' || text[i] === ']') depth -= 1;
                i += 1;
            } while (depth > 0);
            return;
        }
        while (i < text.length && !/[,}\]\s]/.test(text[i])) i += 1;
    };
    const object = (rest) => {
        ws();
        if (text[i] !== '{') return null;
        const start = i;
        i += 1;
        let found = null;
        for (;;) {
            ws();
            if (text[i] === '}') { i += 1; break; }
            if (text[i] === ',') { i += 1; continue; }
            const key = string();
            ws();
            i += 1;                                  // the colon
            ws();
            const valueStart = i;
            if (key === rest[0] && rest.length > 1) { const inner = object(rest.slice(1)); if (inner) found = inner; else skip(); } else skip();
            if (key === rest[0] && rest.length === 1) found = { start: valueStart, end: i };
        }
        if (found && !found.parent) found.parent = { start, end: i };
        return found || (rest.length ? { missing: true, parent: { start, end: i }, depth: rest.length } : null);
    };
    const result = object(keys);
    return result && !result.missing ? result : (result && result.depth === 1 ? { missing: true, parent: result.parent } : null);
}

/** Set the value at `keys`: replace it, or add it as the last member of its object (which must exist). */
export function setValue(text, keys, valueText) {
    const at = locate(text, keys);
    if (!at) throw new Error(`no place for ${keys.join('.')}`);
    if (!at.missing) return text.slice(0, at.start) + valueText + text.slice(at.end);
    // the last member of the parent: after the last non-space character before its closing brace
    const close = at.parent.end - 1;
    let last = close - 1;
    while (/\s/.test(text[last])) last -= 1;
    const empty = text[last] === '{';
    const indent = /\n([ \t]*)[^\n]*$/.exec(text.slice(0, at.parent.start))?.[1] ?? '';
    const oneLine = !text.slice(at.parent.start, close).includes('\n');
    const member = `${JSON.stringify(keys[keys.length - 1])}: ${valueText}`;
    if (oneLine) return `${text.slice(0, last + 1)}${empty ? ' ' : ', '}${member} ${text.slice(close)}`;
    return `${text.slice(0, last + 1)}${empty ? '' : ','}\n${indent}  ${member}\n${indent}${text.slice(close)}`;
}

export const getValue = (text, keys) => { const at = locate(text, keys); return at && !at.missing ? JSON.parse(text.slice(at.start, at.end)) : undefined; };

/** Add items to the array at `keys` (made when it is not there). */
function extend(text, keys, items) {
    const current = getValue(text, keys) || [];
    const next = [...current, ...items.filter((item) => !current.includes(item))];
    return next.length === current.length ? text : setValue(text, keys, inline(next));
}

function insertBeforeMarker(text, marker, lines, file) {
    const at = text.indexOf(`${MARK}${marker}`);
    if (at < 0) throw new Error(`${file}: marker "${MARK}${marker}" not found`);
    const lineStart = text.lastIndexOf('\n', at) + 1;
    const indent = /^[ \t]*/.exec(text.slice(lineStart))[0];
    return text.slice(0, lineStart) + lines.map((line) => `${indent}${line}\n`).join('') + text.slice(lineStart);
}

const js = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const key = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : js(name));

export function applySpec(spec, { dry = false } = {}) {
    const text = Object.fromEntries(Object.entries(files).map(([name, rel]) => [name, readFileSync(path.join(root, rel), 'utf8')]));
    const elements = Object.entries(spec.elements || {});
    const relations = Object.entries(spec.relations || {});
    const diagrams = Object.entries(spec.diagrams || {});

    // ── schema: the lists of kinds and types (kept as JSON.stringify writes it) ──
    const schema = JSON.parse(text.schema);
    // (it is written anew from what was read: of a name that stands twice in one place only the second would be left)
    if (text.schema.replace(/\r\n/g, '\n') !== `${JSON.stringify(schema, null, 2)}\n`) throw new Error(`${files.schema} is not written the way JSON.stringify writes it, or has a name twice in one place: put that right first`);
    // a description is applied once: applying it again would write its strings a second time
    const known = [
        ...elements.map(([kind]) => kind).filter((kind) => schema.$defs.elementKind.enum.includes(kind)),
        ...relations.map(([kind]) => kind).filter((kind) => schema.$defs.relationKind.enum.includes(kind)),
        ...diagrams.map(([type]) => type).filter((type) => schema.$defs.diagramType.enum.includes(type)),
    ];
    if (known.length) throw new Error(`already defined: ${known.join(', ')} — this description has been applied (or uses names that are taken)`);
    const add = (list, values) => { for (const value of values) if (!list.includes(value)) list.push(value); };
    add(schema.$defs.elementKind.enum, elements.map(([kind]) => kind));
    add(schema.$defs.relationKind.enum, relations.map(([kind]) => kind));
    add(schema.$defs.diagramType.enum, diagrams.map(([type]) => type));
    const variants = Object.entries(spec.variants || {});
    for (const [, v] of variants) schema.$defs.element.properties[v.property] = { type: 'string', enum: Object.keys(v.values) };
    for (const [name, definition] of Object.entries(spec.schema?.element || {})) schema.$defs.element.properties[name] = definition;
    for (const [name, definition] of Object.entries(spec.schema?.relation || {})) schema.$defs.relation.properties[name] = definition;
    assertSchema(schema, 'the schema with this description added');        // (nothing is written yet)
    text.schema = `${JSON.stringify(schema, null, 2)}\n`;

    // ── rules ──
    let rules = text.rules;
    for (const [id] of Object.entries(spec.categories || {})) {
        rules = extend(rules, ['categories', 'order'], [id]);
        if (getValue(rules, ['categories', id]) === undefined) rules = setValue(rules, ['categories', id], '[]');
    }
    for (const [type, d] of diagrams) {
        rules = setValue(rules, ['diagrams', type], inline({ elements: d.elements, relations: d.relations }));
        rules = extend(rules, ['categories', d.category], [type]);
        if (d.containers?.length) rules = setValue(rules, ['containers', type], inline(d.containers));
        if (d.direction) rules = setValue(rules, ['autoLayout', 'direction', type], inline(d.direction));
        if (d.algorithm) rules = setValue(rules, ['autoLayout', 'algorithm', type], inline(d.algorithm));
        if (d.stack) { if (getValue(rules, ['autoLayout', 'stack']) === undefined) rules = setValue(rules, ['autoLayout', 'stack'], '{}'); rules = setValue(rules, ['autoLayout', 'stack', type], inline(d.stack)); }
        if (d.placement) rules = setValue(rules, ['placement', type], inline(d.placement));
        if (d.family) rules = extend(rules, ['families', d.family, 'diagrams'], [type]);
    }
    rules = extend(rules, ['families', 'generic', 'elements'], elements.filter(([, e]) => e.generic !== false).map(([kind]) => kind));
    rules = extend(rules, ['families', 'generic', 'relations'], relations.filter(([, r]) => r.generic !== false).map(([kind]) => kind));
    for (const [kind, r] of relations) {
        if (r.ends) rules = setValue(rules, ['relationEnds', kind], inline(r.ends));
        if (r.self) rules = extend(rules, ['selfRelations'], [kind]);
    }
    for (const [name, ends] of Object.entries(spec.relationEnds || {})) rules = setValue(rules, ['relationEnds', name], inline(ends));
    if (spec.treeRelations?.length) rules = extend(rules, ['autoLayout', 'tree', 'relations'], spec.treeRelations);
    for (const [kind, v] of variants) rules = setValue(rules, ['variants', kind], inline({ property: v.property, values: Object.keys(v.values) }));
    if (spec.connectorEnds?.length) rules = extend(rules, ['relationEnds', 'connector', 'either'], spec.connectorEnds);
    for (const [keys, value] of spec.set?.rules || []) rules = setValue(rules, keys, inline(value));
    JSON.parse(rules);
    text.rules = rules;

    // ── legend: a file of its own, listed in legends.json ──
    let legendText = null;
    // an entry with drawings: one drawing per line
    const entry = (notation, pad) => {
        if (!notation.drawings) return inline(notation);
        const { drawings, ...rest } = notation;
        const lines = Object.entries(drawings).map(([name, drawing]) => `${pad}  ${JSON.stringify(name)}: ${inline(drawing)}`);
        return `${inline(rest).slice(0, -2)}, "drawings": {\n${lines.join(',\n')}\n${pad}} }`;
    };
    if (spec.legend) {
        const l = spec.legend;
        const body = [
            `  "schema_version": 1`, `  ${JSON.stringify(l.family ? 'family' : 'legend')}: ${JSON.stringify(l.id)}`, `  "spec": ${JSON.stringify(l.spec)}`, `  "description": ${JSON.stringify(l.description)}`,
            `\n  "frames": ${inline(l.frames || {})}`,
            `\n  "elements": {\n${elements.filter(([, e]) => e.notation).map(([kind, e]) => `    ${JSON.stringify(kind)}: ${entry(e.notation, '    ')}`).join(',\n')}\n  }`,
            `\n  "relations": {\n${relations.filter(([, r]) => r.notation).map(([kind, r]) => `    ${JSON.stringify(kind)}: ${inline(r.notation)}`).join(',\n')}\n  }`,
            ...Object.entries(l.extra || {}).map(([name, value]) => `\n  ${JSON.stringify(name)}: ${inline(value)}`),
        ];
        legendText = `{\n${body.join(',\n')}\n}\n`;
        JSON.parse(legendText);
        text.legends = extend(text.legends, ['legends'], [l.file]);
    }

    // ── defaults ──
    let defaults = text.defaults;
    for (const [kind, e] of elements) defaults = setValue(defaults, ['elements', kind], inline(e.defaults || {}));
    for (const [kind, r] of relations) defaults = setValue(defaults, ['relations', kind], inline(r.defaults || {}));
    for (const [type, d] of diagrams) defaults = setValue(defaults, ['diagrams', type], inline({ name: d.defaultName || d.en, ...(d.defaults || {}) }));
    for (const [keys, value] of spec.set?.defaults || []) defaults = setValue(defaults, keys, inline(value));
    JSON.parse(defaults);
    text.defaults = defaults;

    // ── forms ──
    let forms = text.forms;
    for (const [name, field] of Object.entries(spec.fields || {})) forms = setValue(forms, ['fields', name], inline(field));
    for (const [, v] of variants) {
        forms = setValue(forms, ['fields', v.property], inline({
            fieldType: 'select', label: `i18n:umlStudio.field.${v.property}`,
            options: Object.keys(v.values).map((value) => ({ value, label: `i18n:umlStudio.variant.${v.property}.${value}` })),
        }));
    }
    for (const [kind, e] of elements) if (e.form) forms = setValue(forms, ['elements', kind], inline(e.form));
    for (const [kind, r] of relations) if (r.form) forms = setValue(forms, ['relations', kind], inline(r.form));
    for (const [type, d] of diagrams) if (d.form) forms = setValue(forms, ['diagram', type], inline(d.form));
    JSON.parse(forms);
    text.forms = forms;

    // ── strings ──
    const pairs = (entries, lang) => entries.map(([name, value]) => `${key(name)}: ${js(value[lang])},`).join(' ');
    const kinds = [...elements, ...relations];
    if (kinds.length) {
        text.kindsLocale = insertBeforeMarker(text.kindsLocale, 'kinds:zh', [pairs(kinds, 'zh')], files.kindsLocale);
        text.kindsLocale = insertBeforeMarker(text.kindsLocale, 'kinds:en', [pairs(kinds, 'en')], files.kindsLocale);
    }
    const studio = (marker, entries) => {
        if (!entries.length) return;
        text.studioLocale = insertBeforeMarker(text.studioLocale, `${marker}:zh`, [pairs(entries, 'zh')], files.studioLocale);
        text.studioLocale = insertBeforeMarker(text.studioLocale, `${marker}:en`, [pairs(entries, 'en')], files.studioLocale);
    };
    studio('diagramType', diagrams);
    studio('category', Object.entries(spec.categories || {}));
    studio('sample', diagrams.filter(([, d]) => d.sample).map(([, d]) => [d.sample.id, d.sample]));
    studio('field', [...variants.map(([, v]) => [v.property, v.label]), ...Object.entries(spec.fieldLabels || {})]);
    for (const lang of ['zh', 'en']) {
        const lines = variants.map(([, v]) => `${key(v.property)}: { ${Object.entries(v.values).map(([value, label]) => `${key(value)}: ${js(label[lang])}`).join(', ')} },`);
        if (lines.length) text.studioLocale = insertBeforeMarker(text.studioLocale, `variant:${lang}`, lines, files.studioLocale);
    }

    if (!dry) {
        for (const [name, rel] of Object.entries(files)) writeFileSync(path.join(root, rel), text[name]);
        if (legendText) writeFileSync(path.join(root, 'src/frontend/uml/notation', spec.legend.file), legendText);
    }
    return { elements: elements.length, relations: relations.length, diagrams: diagrams.length, legend: spec.legend?.file || null };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    const specFile = args.find((arg) => !arg.startsWith('--'));
    if (!specFile) { console.error('usage: node scripts/add-kinds.mjs <spec.json> [--dry]'); process.exit(2); }
    const result = applySpec(JSON.parse(readFileSync(specFile, 'utf8')), { dry: args.includes('--dry') });
    console.log(`${args.includes('--dry') ? 'would add' : 'added'}: ${result.diagrams} diagram type(s), ${result.elements} element kind(s), ${result.relations} relation kind(s)${result.legend ? `, legend ${result.legend}` : ''}`);
}
