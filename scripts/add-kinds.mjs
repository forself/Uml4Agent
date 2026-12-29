// add-kinds.mjs — add diagram types, element kinds and relation kinds to the definition tables in one go.
//
// A new diagram type touches many tables (schema, rules, legend, defaults, forms, strings in two languages). This
// tool takes one description (a JSON file) and writes every table, so they cannot disagree. The JSON tables keep
// their hand-kept formatting: values are located in the text and only what is new is inserted.
//
//   node scripts/add-kinds.mjs <spec.json> [--dry]
//
// The spec (every part optional):
//   legend      { file, id, family?, spec, description, frames, extra }   a legend file of its own (uml/notation); when
//               the file is there already, what is new is added to it and only file, frames and extra are used
//   categories  { id: { zh, en } }                                       new functional categories
//   families    { id: { mark, zh, en } }   new notation families: a standard its diagrams follow. diagrams, elements and
//               relations then name it: family = id
//   diagrams    { type: { category, zh, en, defaultName, elements, relations, containers?, direction?, algorithm?,
//                         stack?, placement?, form?, forms?, start?, defaults?, sample?: { id, zh, en } } }
//               placement "arranged" = the kind is placed by what it says (uml/layout/charts): the type then lays itself
//               out; start = what a new diagram begins with: [{ kind, props?, members?: [the same …], children?: [the same …] }]
//               (members are in it, children hang on it in the tree of the diagram), and relations between them:
//               { kind, source, target, props? } (their numbers in the order they are made, from 0);
//               forms = { kind: [fields] }: the form of a kind on this type of diagram, where it is another than elsewhere
//               sample: its name goes into the lists of the samples; the file samples/<id>.uml.json is written by hand
//   elements    { kind: { zh, en, notation, defaults?, form?, family? } }   without a family: of no standard (generic)
//   relations   { kind: { zh, en, notation, ends?, defaults?, form?, self?, styled?, reverse?, family? } }   styled = it
//               chooses its own line style and arrowheads, like a plain connector (its notation says heads: byRelation);
//               reverse = the auto layout puts its target above its source (what a requirement is derived from)
//   treeRelations [kind]   relation kinds the tree layout follows
//   variants    { kind: { property, label: { zh, en }, values: { value: { zh, en } } } }   one palette tool per value
//   connectorEnds [kind]   element kinds a plain connector may join to anything
//   set         { rules: [[path, value]], defaults: [[path, value]] }   anything else, by path
//   schema      { element, relation, chart }   new properties; chart = settings of a whole diagram (diagram.chart)
//   choices     { property: { of? = element | relation | chart, label: { zh, en }, default?, description?,
//                 values: { value: { zh, en } } } }   a property with a list of values: schema, form field and strings in one
//   fields / fieldLabels   form fields and their labels
// What another description has defined already may be named again only when it says the same.
// Zero dependencies.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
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
/** The lists of the samples: the menu of the Studio, the unit tests, the browser tests. */
const sampleLists = ['src/frontend/studio/controller.js', 'tests/unit/helpers.mjs', 'tests/browser/studio-smoke.mjs'];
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

/** Whether `value` may be written at a place that holds `current`: it is empty, or holds the same already. */
function isNew(current, value, what) {
    if (current === undefined) return true;
    if (inline(current) !== inline(value)) throw new Error(`${what} is defined already, and differently: ${inline(current)}`);
    return false;
}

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
    const choices = Object.entries(spec.choices || {});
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
    const places = { element: schema.$defs.element.properties, relation: schema.$defs.relation.properties, chart: schema.$defs.diagram.properties.chart.properties };
    const define = (place, name, definition) => { if (isNew(places[place][name], definition, `the ${place} property "${name}"`)) places[place][name] = definition; };
    for (const place of Object.keys(places)) for (const [name, definition] of Object.entries(spec.schema?.[place] || {})) define(place, name, definition);
    for (const [name, c] of choices) define(c.of || 'element', name, { type: 'string', enum: Object.keys(c.values), ...(c.description ? { description: c.description } : {}) });
    assertSchema(schema, 'the schema with this description added');        // (nothing is written yet)
    text.schema = `${JSON.stringify(schema, null, 2)}\n`;

    // ── rules ──
    let rules = text.rules;
    for (const [id] of Object.entries(spec.categories || {})) {
        rules = extend(rules, ['categories', 'order'], [id]);
        if (getValue(rules, ['categories', id]) === undefined) rules = setValue(rules, ['categories', id], '[]');
    }
    for (const [id, f] of Object.entries(spec.families || {})) {
        if (getValue(rules, ['families', id]) !== undefined) throw new Error(`the family "${id}" is defined already`);
        rules = extend(rules, ['families', 'order'], [id]);
        rules = setValue(rules, ['families', id], inline({ mark: f.mark, diagrams: [], elements: [], relations: [] }));
    }
    for (const [type, d] of diagrams) {
        rules = setValue(rules, ['diagrams', type], inline({ elements: d.elements, relations: d.relations }));
        rules = extend(rules, ['categories', d.category], [type]);
        if (d.containers?.length) rules = setValue(rules, ['containers', type], inline(d.containers));
        if (d.direction) rules = setValue(rules, ['autoLayout', 'direction', type], inline(d.direction));
        if (d.algorithm) rules = setValue(rules, ['autoLayout', 'algorithm', type], inline(d.algorithm));
        if (d.stack) { if (getValue(rules, ['autoLayout', 'stack']) === undefined) rules = setValue(rules, ['autoLayout', 'stack'], '{}'); rules = setValue(rules, ['autoLayout', 'stack', type], inline(d.stack)); }
        if (d.placement) rules = setValue(rules, ['placement', type], inline(d.placement));
        if (Object.values(d.placement || {}).includes('arranged')) rules = extend(rules, ['autoLayout', 'semantic'], [type]);
        if (d.family) rules = extend(rules, ['families', d.family, 'diagrams'], [type]);
    }
    for (const [kind, e] of elements) rules = extend(rules, ['families', e.family || 'generic', 'elements'], [kind]);
    for (const [kind, r] of relations) rules = extend(rules, ['families', r.family || 'generic', 'relations'], [kind]);
    for (const [kind, r] of relations) {
        if (r.ends) rules = setValue(rules, ['relationEnds', kind], inline(r.ends));
        if (r.self) rules = extend(rules, ['selfRelations'], [kind]);
        if (r.styled) rules = extend(rules, ['styledLines'], [kind]);
        if (r.reverse) rules = extend(rules, ['autoLayout', 'reverse'], [kind]);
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
    const legendPath = spec.legend ? path.join(root, 'src/frontend/uml/notation', spec.legend.file) : null;
    if (spec.legend && existsSync(legendPath)) {
        const l = spec.legend;
        let legend = readFileSync(legendPath, 'utf8');
        const put = (table, name, valueText) => {
            if (getValue(legend, [table]) === undefined) legend = setValue(legend, [table], '{}');
            if (getValue(legend, [table, name]) !== undefined) throw new Error(`${l.file}: ${table}.${name} is defined already`);
            legend = setValue(legend, [table, name], valueText);
        };
        for (const [type, frame] of Object.entries(l.frames || {})) put('frames', type, inline(frame));
        for (const [kind, e] of elements) if (e.notation) put('elements', kind, entry(e.notation, '    '));
        for (const [kind, r] of relations) if (r.notation) put('relations', kind, inline(r.notation));
        for (const [table, value] of Object.entries(l.extra || {})) {
            if (Array.isArray(value)) legend = extend(legend, [table], value);
            else for (const [name, item] of Object.entries(value)) put(table, name, inline(item));
        }
        JSON.parse(legend);
        legendText = legend;
    } else if (spec.legend) {
        const l = spec.legend;
        const table = (name, lines) => (lines.length ? `\n  "${name}": {\n${lines.join(',\n')}\n  }` : `\n  "${name}": {}`);
        const body = [
            `  "schema_version": 1`, `  ${JSON.stringify(l.family ? 'family' : 'legend')}: ${JSON.stringify(l.id)}`, `  "spec": ${JSON.stringify(l.spec)}`, `  "description": ${JSON.stringify(l.description)}`,
            `\n  "frames": ${inline(l.frames || {})}`,
            table('elements', elements.filter(([, e]) => e.notation).map(([kind, e]) => `    ${JSON.stringify(kind)}: ${entry(e.notation, '    ')}`)),
            table('relations', relations.filter(([, r]) => r.notation).map(([kind, r]) => `    ${JSON.stringify(kind)}: ${inline(r.notation)}`)),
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
    for (const [type, d] of diagrams) defaults = setValue(defaults, ['diagrams', type], inline({ name: d.defaultName || d.en, ...(d.defaults || {}), ...(d.start ? { start: d.start } : {}) }));
    for (const [keys, value] of spec.set?.defaults || []) defaults = setValue(defaults, keys, inline(value));
    JSON.parse(defaults);
    text.defaults = defaults;

    // ── forms ──
    let forms = text.forms;
    const field = (name, definition) => { if (isNew(getValue(forms, ['fields', name]), definition, `the form field "${name}"`)) forms = setValue(forms, ['fields', name], inline(definition)); };
    for (const [name, definition] of Object.entries(spec.fields || {})) field(name, definition);
    for (const [name, c] of choices) {
        field(name, {
            fieldType: 'select', label: `i18n:umlStudio.field.${name}`, codec: 'choice', default: c.default ?? Object.keys(c.values)[0],
            options: Object.keys(c.values).map((value) => ({ value, label: `i18n:umlStudio.variant.${name}.${value}` })),
            ...(c.of === 'chart' ? { target: 'diagram', path: `chart.${name}` } : {}),
        });
    }
    for (const [, v] of variants) {
        forms = setValue(forms, ['fields', v.property], inline({
            fieldType: 'select', label: `i18n:umlStudio.field.${v.property}`,
            options: Object.keys(v.values).map((value) => ({ value, label: `i18n:umlStudio.variant.${v.property}.${value}` })),
        }));
    }
    for (const [kind, e] of elements) if (e.form) forms = setValue(forms, ['elements', kind], inline(e.form));
    for (const [kind, r] of relations) if (r.form) forms = setValue(forms, ['relations', kind], inline(r.form));
    for (const [type, d] of diagrams) {
        if (d.form) forms = setValue(forms, ['diagram', type], inline(d.form));
        for (const [kind, names] of Object.entries(d.forms || {})) forms = setValue(forms, [schema.$defs.relationKind.enum.includes(kind) ? 'relations' : 'elements', `${kind}@${type}`], inline(names));
    }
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
    // a label that is there already (another description brought it) is not written a second time
    const labelsOf = (section) => {
        const end = text.studioLocale.indexOf(`${MARK}${section}:zh`);
        return text.studioLocale.slice(text.studioLocale.lastIndexOf(`${section}: {`, end), end);
    };
    const newLabels = (section, entries) => {
        const labels = labelsOf(section);
        return entries.filter(([name, label]) => {
            const found = new RegExp(`(?:^|[\\s,{])${name}: ('(?:[^'\\\\]|\\\\.)*')`).exec(labels)?.[1];
            return found === undefined || isNew(found, js(label.zh), `the label of "${name}"`);
        });
    };
    studio('diagramType', diagrams);
    studio('category', newLabels('category', Object.entries(spec.categories || {})));
    studio('family', newLabels('family', Object.entries(spec.families || {})));
    studio('sample', diagrams.filter(([, d]) => d.sample).map(([, d]) => [d.sample.id, d.sample]));
    studio('field', [...variants.map(([, v]) => [v.property, v.label]), ...newLabels('field', [...choices.map(([name, c]) => [name, c.label]), ...Object.entries(spec.fieldLabels || {})])]);
    const lists = [...variants, ...choices.filter(([name]) => !text.studioLocale.includes(`${key(name)}: { `)).map(([name, c]) => [name, { property: name, values: c.values }])];
    for (const lang of ['zh', 'en']) {
        const lines = lists.map(([, v]) => `${key(v.property)}: { ${Object.entries(v.values).map(([value, label]) => `${key(value)}: ${js(label[lang])}`).join(', ')} },`);
        if (lines.length) text.studioLocale = insertBeforeMarker(text.studioLocale, `variant:${lang}`, lines, files.studioLocale);
    }

    // the samples: where they are listed, one to a line (a list that names one already is left as it is)
    const listed = new Map();
    for (const rel of sampleLists) {
        const file = path.join(root, rel);
        if (!existsSync(file)) continue;
        const list = readFileSync(file, 'utf8');
        const names = diagrams.map(([, d]) => d.sample?.id).filter((id) => id && !list.includes(`'${id}',`));
        if (names.length) listed.set(file, insertBeforeMarker(list, 'samples', names.map((id) => `'${id}',`), rel));
    }

    if (!dry) {
        for (const [file, list] of listed) writeFileSync(file, list);
        for (const [name, rel] of Object.entries(files)) writeFileSync(path.join(root, rel), text[name]);
        if (legendText) writeFileSync(legendPath, legendText);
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
