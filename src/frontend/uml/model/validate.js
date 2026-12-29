/**
 * validate.js — document validation (pure data, no DOM).
 *
 * Two layers:
 *   1. structural: the JSON Schema (uml-document.schema.json) through the zero-dependency subset validator;
 *   2. semantic: id uniqueness, reference integrity, diagram rules (diagram-rules.json), message/fragment sanity,
 *      nesting without loops, custom shapes (document.shapes), layers and groups of each diagram.
 * Returns issues the Studio can show in an IssueList: { severity, message, path?, id? }.
 */
import { validateAgainstSchema, schemaProblems } from './mini-schema.js';
import { hasValue } from './document.js';
import { ganttIssues } from './gantt.js';
import { wireIssues, namesPins } from './logic.js';
import { shapeIssues } from './stencil.js';

const LOOP_NAMES = 8;         // how many elements of a loop the message about it names
const SIDES = new Set(['flow', 'across']);         // see layout/sides.js
const PLACEMENTS = new Set(['node', 'arranged', 'lifeline', 'message', 'timelineItem', 'fragment', 'span', 'task', 'none']);

export function validateTables({ schema, rules, notation, defaults = null }) {
    // everything below is compared with the schema: when it is no good, that is all there is to say
    const errors = schemaProblems(schema).map(({ path, message }) => `uml-document.schema.json: #${path}: ${message}`);
    if (errors.length) return errors;
    const elementKinds = new Set(schema.$defs.elementKind.enum);
    const relationKinds = new Set(schema.$defs.relationKind.enum);
    for (const kind of elementKinds) if (!notation.elements[kind]) errors.push(`uml2-notation.json: no element entry for "${kind}"`);
    for (const kind of Object.keys(notation.elements)) if (!elementKinds.has(kind)) errors.push(`uml2-notation.json: unknown element kind "${kind}"`);
    for (const kind of relationKinds) if (!notation.relations[kind]) errors.push(`uml2-notation.json: no relation entry for "${kind}"`);
    for (const kind of Object.keys(notation.relations)) if (!relationKinds.has(kind)) errors.push(`uml2-notation.json: unknown relation kind "${kind}"`);
    const primitives = new Set(notation.shapePrimitives);
    for (const [kind, entry] of Object.entries(notation.elements)) {
        if (entry.shape && !primitives.has(entry.shape)) errors.push(`uml2-notation.json: element "${kind}" uses unknown shape "${entry.shape}"`);
        if (entry.alternate?.shape && !primitives.has(entry.alternate.shape)) errors.push(`uml2-notation.json: element "${kind}" alternate uses unknown shape "${entry.alternate.shape}"`);
    }
    const heads = new Set(Object.keys(notation.arrowheads));
    const headRefs = new Set(['byAggregation', 'byNavigability']);
    for (const [kind, entry] of Object.entries(notation.relations)) {
        for (const key of ['sourceHead', 'targetHead']) {
            const head = entry[key];
            if (head && !heads.has(head) && !headRefs.has(head)) errors.push(`uml2-notation.json: relation "${kind}" ${key} "${head}" is not an arrowhead`);
        }
        if (entry.line && !notation.lineStyles[entry.line]) errors.push(`uml2-notation.json: relation "${kind}" line style "${entry.line}" unknown`);
    }
    // kinds that come in types, and the parts of a logic circuit: the values are the ones the schema allows
    for (const [kind, entry] of Object.entries(rules.variants || {})) {
        if (kind === 'description') continue;
        if (!elementKinds.has(kind)) { errors.push(`diagram-rules.json: variants names unknown element "${kind}"`); continue; }
        const allowed = schema.$defs.element.properties[entry.property]?.enum;
        if (!allowed) { errors.push(`diagram-rules.json: variants.${kind}.property "${entry.property}" is not a property with a list of values`); continue; }
        for (const value of entry.values || []) if (!allowed.includes(value)) errors.push(`diagram-rules.json: variants.${kind} lists unknown value "${value}"`);
        for (const type of entry.diagrams || []) if (!rules.diagrams[type]) errors.push(`diagram-rules.json: variants.${kind} names unknown diagram type "${type}"`);
    }
    for (const type of Object.keys(rules.logic?.gates || {})) if (!schema.$defs.element.properties.gateType?.enum.includes(type)) errors.push(`diagram-rules.json: logic.gates names unknown gate type "${type}"`);
    for (const type of Object.keys(rules.logic?.flipFlops || {})) if (!schema.$defs.element.properties.ffType?.enum.includes(type)) errors.push(`diagram-rules.json: logic.flipFlops names unknown type "${type}"`);
    for (const type of schema.$defs.element.properties.gateType?.enum || []) {
        if (!rules.logic?.gates?.[type]) errors.push(`diagram-rules.json: logic.gates has no entry for "${type}"`);
        if (!notation.elements.gate?.bodies?.[type]) errors.push(`notation: gate.bodies has no body for "${type}"`);
    }
    // a diagram type that draws kinds its own way: the type exists, the kinds exist, the shapes are known
    for (const [type, entry] of Object.entries(notation.diagrams || {})) {
        if (type === 'description') continue;
        if (!rules.diagrams[type]) { errors.push(`notation: diagrams names unknown diagram type "${type}"`); continue; }
        for (const [kind, spec] of Object.entries(entry.elements || {})) {
            if (!elementKinds.has(kind)) errors.push(`notation: diagrams.${type} draws unknown element "${kind}"`);
            if (spec.shape && !primitives.has(spec.shape)) errors.push(`notation: diagrams.${type}.elements.${kind} uses unknown shape "${spec.shape}"`);
        }
        for (const [kind, spec] of Object.entries(entry.relations || {})) {
            if (!relationKinds.has(kind)) errors.push(`notation: diagrams.${type} draws unknown relation "${kind}"`);
            if (spec.line && !notation.lineStyles[spec.line]) errors.push(`notation: diagrams.${type}.relations.${kind} line style "${spec.line}" unknown`);
            if (spec.sides && !SIDES.has(spec.sides)) errors.push(`notation: diagrams.${type}.relations.${kind} sides "${spec.sides}" unknown`);
        }
    }
    for (const [name, head] of Object.entries(notation.cardinalityHeads || {})) {
        if (!schema.$defs.cardinality?.enum.includes(name)) errors.push(`notation: cardinalityHeads names unknown cardinality "${name}"`);
        if (!heads.has(head)) errors.push(`notation: cardinalityHeads.${name} "${head}" is not an arrowhead`);
    }
    for (const [kind, entry] of Object.entries(notation.relations)) {
        for (const [key, style] of Object.entries(entry.lineBy || {})) if (key !== 'property' && !notation.lineStyles[style]) errors.push(`notation: relation "${kind}" lineBy.${key} "${style}" is not a line style`);
        for (const end of ['sourceHeadBy', 'targetHeadBy']) {
            for (const [key, head] of Object.entries(entry[end] || {})) if (key !== 'property' && !heads.has(head)) errors.push(`notation: relation "${kind}" ${end}.${key} "${head}" is not an arrowhead`);
        }
        if (entry.sides && !SIDES.has(entry.sides)) errors.push(`notation: relation "${kind}" sides "${entry.sides}" unknown`);
    }
    // { property: [values] } in a rule: a property of elements that has a list of values, and values of it
    const checkValues = (where, rule) => {
        for (const [property, values] of Object.entries(rule || {})) {
            const allowed = schema.$defs.element.properties[property]?.enum;
            for (const value of values) if (!allowed?.includes(value)) errors.push(`${where} names ${property} "${value}", which is not one of its values`);
        }
    };
    for (const [kind, { onBorder }] of Object.entries(notation.elements)) if (typeof onBorder === 'object') checkValues(`notation: element "${kind}" onBorder`, { [onBorder.property]: onBorder.values });
    for (const [mk, entry] of Object.entries(notation.elements.message.byMessageKind)) {
        if (!schema.$defs.messageKind.enum.includes(mk)) errors.push(`uml2-notation.json: message kind "${mk}" not in schema`);
        for (const key of ['sourceHead', 'targetHead']) if (entry[key] && !heads.has(entry[key])) errors.push(`uml2-notation.json: message "${mk}" ${key} unknown`);
    }
    for (const [type, entry] of Object.entries(rules.diagrams)) {
        if (!schema.$defs.diagramType.enum.includes(type)) errors.push(`diagram-rules.json: unknown diagram type "${type}"`);
        for (const kind of entry.elements) if (!elementKinds.has(kind)) errors.push(`diagram-rules.json: ${type} allows unknown element "${kind}"`);
        for (const kind of entry.relations) if (!relationKinds.has(kind)) errors.push(`diagram-rules.json: ${type} allows unknown relation "${kind}"`);
        if (!notation.frames[type]) errors.push(`uml2-notation.json: no frame kind for diagram type "${type}"`);
    }
    for (const type of schema.$defs.diagramType.enum) if (!rules.diagrams[type]) errors.push(`diagram-rules.json: no rules for diagram type "${type}"`);

    // editing tables: placement / containers / self relations / message kinds
    for (const kind of rules.selfRelations || []) if (!relationKinds.has(kind)) errors.push(`diagram-rules.json: selfRelations lists unknown relation "${kind}"`);
    // families and categories: every diagram type is in exactly one category; families name known types and kinds
    const placed = new Map();
    for (const id of rules.categories?.order || []) {
        if (!Array.isArray(rules.categories[id])) { errors.push(`diagram-rules.json: categories.order names "${id}", which has no list`); continue; }
        for (const type of rules.categories[id]) {
            if (!rules.diagrams[type]) errors.push(`diagram-rules.json: categories.${id} lists unknown diagram type "${type}"`);
            if (placed.has(type)) errors.push(`diagram-rules.json: diagram type "${type}" is in two categories (${placed.get(type)}, ${id})`);
            placed.set(type, id);
        }
    }
    if (rules.categories) for (const type of Object.keys(rules.diagrams)) if (!placed.has(type)) errors.push(`diagram-rules.json: diagram type "${type}" is in no category`);
    for (const id of rules.families?.order || []) {
        const family = rules.families[id];
        if (!family || !family.mark) { errors.push(`diagram-rules.json: family "${id}" needs a mark`); continue; }
        for (const type of family.diagrams || []) if (!rules.diagrams[type]) errors.push(`diagram-rules.json: families.${id} lists unknown diagram type "${type}"`);
        for (const kind of family.elements || []) if (!elementKinds.has(kind)) errors.push(`diagram-rules.json: families.${id} lists unknown element "${kind}"`);
        for (const kind of family.relations || []) if (!relationKinds.has(kind)) errors.push(`diagram-rules.json: families.${id} lists unknown relation "${kind}"`);
    }
    for (const id of ['shared', 'generic']) {
        for (const kind of rules.families?.[id]?.elements || []) if (!elementKinds.has(kind)) errors.push(`diagram-rules.json: families.${id} lists unknown element "${kind}"`);
        for (const kind of rules.families?.[id]?.relations || []) if (!relationKinds.has(kind)) errors.push(`diagram-rules.json: families.${id} lists unknown relation "${kind}"`);
    }
    for (const kind of rules.libraryKinds?.kinds || []) if (!elementKinds.has(kind)) errors.push(`diagram-rules.json: libraryKinds lists unknown element "${kind}"`);
    for (const kind of rules.styledLines || []) {
        if (!relationKinds.has(kind)) errors.push(`diagram-rules.json: styledLines lists unknown relation "${kind}"`);
        else if (notation.relations[kind]?.heads !== 'byRelation') errors.push(`diagram-rules.json: styledLines lists "${kind}", which the notation does not draw by the relation's own line and arrowheads (heads: byRelation)`);
    }
    for (const kind of rules.autoLayout?.lanes?.kinds || []) if (!elementKinds.has(kind)) errors.push(`diagram-rules.json: autoLayout.lanes lists unknown element "${kind}"`);
    for (const list of ['bands', 'lanes', 'frames']) for (const kind of rules.autoLayout?.pools?.[list] || []) if (!elementKinds.has(kind)) errors.push(`diagram-rules.json: autoLayout.pools.${list} lists unknown element "${kind}"`);
    for (const list of ['level', 'beside']) for (const kind of rules.autoLayout?.pools?.[list] || []) if (!relationKinds.has(kind)) errors.push(`diagram-rules.json: autoLayout.pools.${list} lists unknown relation "${kind}"`);
    for (const type of rules.autoLayout?.tree?.balanced || []) if (rules.autoLayout?.algorithm?.[type] !== 'tree') errors.push(`diagram-rules.json: autoLayout.tree.balanced lists "${type}", which is not arranged as a tree`);
    // the lines of text of a card, a drawn shape or a container, and those of the label of a line, name properties
    for (const [table, { properties }] of [['elements', schema.$defs.element], ['relations', schema.$defs.relation]]) {
        for (const [where, entry] of [...Object.entries(notation[table]), ...Object.entries(notation.diagrams || {}).flatMap(([type, own]) => Object.entries(own[table] || {}).map(([kind, spec]) => [`${kind}@${type}`, spec]))]) {
            for (const line of table === 'relations' || entry.container || ['card', 'drawn'].includes(entry.shape) ? entry.lines || [] : []) {
                const names = line.field ? [line.field] : [...String(line.pattern || '').matchAll(/\{(?:[^{}|]*\|)?([A-Za-z]+)(?:\|[^{}|]*)?\}/g)].map((found) => found[1]);
                for (const name of names) if (!properties[name]) errors.push(`notation: a line of "${where}" shows "${name}", which is not a property`);
            }
            // … and so do the settings that ask a yes / no property: styleBy (colours), bothWaysBy (an arrowhead at both ends)
            for (const name of [...Object.keys(entry.styleBy || {}), ...(entry.bothWaysBy ? [entry.bothWaysBy] : [])]) if (properties[name]?.type !== 'boolean') errors.push(`notation: "${where}" is drawn by "${name}", which is not a yes / no property`);
        }
    }
    for (const [name, table] of Object.entries(notation.valueNames || {})) {
        const values = (schema.$defs.element.properties[name] || schema.$defs.relation.properties[name])?.enum;
        if (!values) { errors.push(`notation: valueNames names "${name}", which is not a property with a list of values`); continue; }
        for (const value of Object.keys(table)) if (!values.includes(value)) errors.push(`notation: valueNames.${name} names "${value}", which is not one of its values`);
    }
    // a drawn shape needs a drawing for every value it may be asked for
    for (const [kind, entry] of Object.entries(notation.elements)) {
        if (entry.shape !== 'drawn') continue;
        if (!entry.drawing && !entry.drawings) { errors.push(`notation: element "${kind}" is drawn but has no drawing`); continue; }
        for (const [name, drawing] of [...Object.entries(entry.drawings || {}), ...(entry.drawing ? [['drawing', entry.drawing]] : [])]) {
            if (!(drawing.w > 0 && drawing.h > 0) || !Array.isArray(drawing.ops)) errors.push(`notation: element "${kind}" drawing "${name}" needs w, h and ops`);
            if (drawing.outline && !['rect', 'ellipse', 'diamond', 'polygon'].includes(drawing.outline)) errors.push(`notation: element "${kind}" drawing "${name}" has unknown outline "${drawing.outline}"`);
            if (drawing.outline === 'polygon' && !(drawing.ops || []).some((op) => op.op === 'polygon')) errors.push(`notation: element "${kind}" drawing "${name}" says its outline is a polygon but draws none`);
        }
        const properties = schema.$defs.element.properties;
        for (const mark of entry.marks || []) {
            if (!properties[mark.by]) errors.push(`notation: element "${kind}" has a mark for "${mark.by}", which is not a property`);
            for (const [value, drawing] of Object.entries(mark.drawings || { [mark.by]: mark.drawing })) {
                if (!(drawing?.w > 0 && drawing.h > 0) || !Array.isArray(drawing.ops)) errors.push(`notation: element "${kind}" mark "${value}" needs w, h and ops`);
                if (mark.drawings && !properties[mark.by]?.enum?.includes(value)) errors.push(`notation: element "${kind}" has a mark for ${mark.by} "${value}", which is not one of its values`);
            }
        }
        if (entry.rotateBy && !properties[entry.rotateBy]) errors.push(`notation: element "${kind}" is turned by "${entry.rotateBy}", which is not a property`);
        if (!entry.by) continue;
        // (a property that is only yes or no: `drawing` for no, drawings.true for yes)
        const values = properties[entry.by]?.enum || (properties[entry.by]?.type === 'boolean' && entry.drawing ? ['true'] : null);
        if (!values) { errors.push(`notation: element "${kind}" is drawn by "${entry.by}", which is not a property with a list of values`); continue; }
        for (const value of values) if (!entry.drawings?.[value]) errors.push(`notation: element "${kind}" has no drawing for ${entry.by} "${value}"`);
    }
    // the terminals of a part are the pins of its drawing
    for (const [kind, entry] of Object.entries(rules.terminals || {})) {
        if (kind === 'description') continue;
        const spec = notation.elements[kind];
        if (!spec) { errors.push(`diagram-rules.json: terminals names unknown element "${kind}"`); continue; }
        for (const [value, drawing] of Object.entries(spec.drawings || { drawing: spec.drawing })) {
            const names = entry.values?.[value] || entry.pins || [];
            if ([...names].sort().join() !== Object.keys(drawing?.pins || {}).sort().join()) errors.push(`diagram-rules.json: terminals.${kind} are not the pins of its drawing "${value}"`);
        }
    }
    for (const [kind, constraint] of Object.entries(rules.relationEnds || {})) {
        if (!relationKinds.has(kind)) errors.push(`diagram-rules.json: relationEnds names unknown relation "${kind}"`);
        for (const key of ['source', 'target', 'notSource', 'notTarget', 'either']) {
            for (const end of constraint[key] || []) if (!elementKinds.has(end)) errors.push(`diagram-rules.json: relationEnds.${kind}.${key} lists unknown element "${end}"`);
        }
        for (const key of ['notSourceWhere', 'notTargetWhere']) checkValues(`diagram-rules.json: relationEnds.${kind}.${key}`, constraint[key]);
    }
    for (const [type, entry] of Object.entries(rules.messageEnds || {})) {
        if (!rules.diagrams[type]) errors.push(`diagram-rules.json: messageEnds for unknown diagram type "${type}"`);
        for (const mk of entry.kinds || []) if (!schema.$defs.messageKind.enum.includes(mk)) errors.push(`diagram-rules.json: messageEnds.${type} lists unknown message kind "${mk}"`);
    }
    for (const [type, entry] of Object.entries(rules.placement || {})) {
        if (type === 'description') continue;
        if (type === 'default') { if (!PLACEMENTS.has(entry)) errors.push(`diagram-rules.json: placement.default "${entry}" unknown`); continue; }
        if (!rules.diagrams[type]) { errors.push(`diagram-rules.json: placement for unknown diagram type "${type}"`); continue; }
        for (const [kind, how] of Object.entries(entry)) {
            if (!rules.diagrams[type].elements.includes(kind)) errors.push(`diagram-rules.json: placement.${type} names "${kind}" which the diagram does not show`);
            if (!PLACEMENTS.has(how)) errors.push(`diagram-rules.json: placement.${type}.${kind} "${how}" unknown`);
        }
    }
    // an item that is placed by what it says is drawn by the layout of its chart, and the other way round
    for (const [type, entry] of Object.entries(rules.diagrams)) {
        for (const kind of entry.elements) {
            const arranged = (rules.placement?.[type]?.[kind] ?? rules.placement?.default) === 'arranged';
            const part = (notation.diagrams?.[type]?.elements?.[kind] ?? notation.elements[kind])?.shape === 'part';
            if (arranged !== part) errors.push(`${type}: "${kind}" is ${arranged ? 'placed "arranged" but its shape is not "part"' : 'of the shape "part" but not placed "arranged"'}`);
        }
        const chart = entry.elements.some((kind) => rules.placement?.[type]?.[kind] === 'arranged');
        if (chart && !(rules.autoLayout?.semantic || []).includes(type)) errors.push(`diagram-rules.json: autoLayout.semantic does not list "${type}", whose items are placed by what they say`);
    }
    for (const paint of notation.charts?.palette || []) if (!/^--cl-[a-z0-9-]+$/.test(paint)) errors.push(`notation: charts.palette "${paint}" is not a theme token`);
    for (const table of ['containers', 'borderHosts']) {
        for (const [type, kinds] of Object.entries(rules[table] || {})) {
            if (type === 'description') continue;
            if (type !== 'default' && !rules.diagrams[type]) { errors.push(`diagram-rules.json: ${table} for unknown diagram type "${type}"`); continue; }
            for (const kind of kinds) if (!elementKinds.has(kind)) errors.push(`diagram-rules.json: ${table}.${type} lists unknown element "${kind}"`);
        }
    }
    if (defaults) {
        for (const kind of elementKinds) if (!defaults.elements?.[kind]) errors.push(`element-defaults.json: no entry for element "${kind}"`);
        for (const kind of Object.keys(defaults.elements || {})) if (!elementKinds.has(kind)) errors.push(`element-defaults.json: unknown element kind "${kind}"`);
        for (const kind of relationKinds) if (!defaults.relations?.[kind]) errors.push(`element-defaults.json: no entry for relation "${kind}"`);
        for (const kind of Object.keys(defaults.relations || {})) if (!relationKinds.has(kind)) errors.push(`element-defaults.json: unknown relation kind "${kind}"`);
        for (const type of schema.$defs.diagramType.enum) if (!defaults.diagrams?.[type]) errors.push(`element-defaults.json: no entry for diagram type "${type}"`);
    }
    return errors;
}

function allowed(constraint, kind) {
    return !constraint || constraint.includes(kind);
}

/**
 * The loops in what holds what (`members`, and the `members` of the regions of a state), whatever kind the elements
 * are: [[id, id, …, the first id again]]. Every loop has at least one entry. It keeps its own list of what is open
 * instead of calling itself, so neither a loop nor ten thousand levels of nesting can stop it.
 */
function nestingLoops(elements) {
    const loops = [];
    const done = new Set();
    for (const start of elements.keys()) {
        if (done.has(start)) continue;
        const way = [];                                      // the elements that are open, outermost first
        const at = new Map();                                // where each of them is in `way`
        const enter = (id) => {
            const element = elements.get(id);
            at.set(id, way.length);
            way.push({ id, held: [...(element.members || []), ...(element.regions || []).flatMap((region) => region.members || [])], next: 0 });
        };
        enter(start);
        while (way.length) {
            const top = way[way.length - 1];
            if (top.next >= top.held.length) { way.pop(); at.delete(top.id); done.add(top.id); continue; }
            const id = top.held[top.next];
            top.next += 1;
            if (at.has(id)) loops.push([way.slice(at.get(id), at.get(id) + LOOP_NAMES).map((step) => step.id), way.length - at.get(id)]);
            else if (!done.has(id) && elements.has(id)) enter(id);
        }
    }
    return loops.map(([ids, length]) => [...ids, ...(length > ids.length ? ['…'] : []), ids[0]]);
}

/** Semantic checks the schema cannot express. Assumes the structural shape is already valid. */
export function semanticIssues(doc, rules) {
    const issues = [];
    const error = (message, id = null) => issues.push({ severity: 'error', message, id });
    const warning = (message, id = null) => issues.push({ severity: 'warning', message, id });

    const elements = new Map();
    const relations = new Map();
    const diagrams = new Map();
    for (const el of doc.model?.elements ?? []) {
        if (elements.has(el.id) || relations.has(el.id)) error(`duplicate id "${el.id}"`, el.id);
        elements.set(el.id, el);
    }
    for (const rel of doc.model?.relations ?? []) {
        if (elements.has(rel.id) || relations.has(rel.id)) error(`duplicate id "${rel.id}"`, rel.id);
        relations.set(rel.id, rel);
    }
    for (const d of doc.diagrams ?? []) {
        if (diagrams.has(d.id) || elements.has(d.id) || relations.has(d.id)) error(`duplicate id "${d.id}"`, d.id);
        diagrams.set(d.id, d);
    }
    const kindOf = (id) => elements.get(id)?.kind;

    // custom shapes: the definitions the document carries
    const shapes = new Map();
    (doc.shapes ?? []).forEach((shape, i) => {
        if (shapes.has(shape.id)) error(`duplicate shape id "${shape.id}"`);
        shapes.set(shape.id, shape);
        for (const issue of shapeIssues(shape)) issues.push({ severity: 'error', message: `shape "${shape.id}": ${issue.message}`, path: `/shapes/${i}/ops/${issue.op}`, id: null });
    });

    for (const el of elements.values()) {
        for (const key of ['members', 'covered']) {
            for (const ref of el[key] || []) if (!elements.has(ref)) error(`element "${el.id}".${key} references unknown element "${ref}"`, el.id);
        }
        for (const { from, to } of el.executions || []) {
            for (const ref of [from, to]) if (ref !== undefined && kindOf(ref) !== 'message') error(`lifeline "${el.id}": an execution references "${ref}", which is not a message`, el.id);
        }
        for (const region of el.regions || []) {
            for (const ref of region.members || []) if (!elements.has(ref)) error(`element "${el.id}" region references unknown element "${ref}"`, el.id);
        }
        if (el.kind === 'message') {
            if (el.messageKind === undefined) error(`message "${el.id}" has no messageKind`, el.id);
            if (el.source === undefined || el.target === undefined) error(`message "${el.id}" needs source and target (null only for lost/found)`, el.id);
            // a null end is a found / lost message, or a gate on the enclosing frame
            if (el.source === null && el.messageKind !== 'found' && el.sourceGate !== true) error(`message "${el.id}" has null source but is neither "found" nor from a gate`, el.id);
            if (el.target === null && el.messageKind !== 'lost' && el.targetGate !== true) error(`message "${el.id}" has null target but is neither "lost" nor to a gate`, el.id);
            if (el.sourceGate === true && el.source !== null) error(`message "${el.id}" comes from a gate, so its source must be null`, el.id);
            if (el.targetGate === true && el.target !== null) error(`message "${el.id}" goes to a gate, so its target must be null`, el.id);
            for (const key of ['source', 'target']) {
                const ref = el[key];
                if (ref !== null && ref !== undefined && kindOf(ref) !== 'lifeline') error(`message "${el.id}".${key} must reference a lifeline (got "${ref}")`, el.id);
            }
        }
        if (el.kind === 'fragment') {
            if (!el.operator) error(`fragment "${el.id}" has no operator`, el.id);
            // an operand encloses timeline items: messages, and the state invariants / interaction uses between them
            for (const operand of el.operands || []) {
                for (const ref of operand.messages || []) {
                    const k = kindOf(ref);
                    if (!['message', 'stateInvariant', 'interactionUse', 'continuation'].includes(k)) error(`fragment "${el.id}" operand references "${ref}" which is not a message, state invariant, interaction use or continuation`, el.id);
                }
            }
        }
        if (el.kind === 'durationConstraint') {
            // sequence: between two messages (source / target); timing: an interval (time + duration)
            const interval = typeof el.time === 'number' && typeof el.duration === 'number';
            const between = kindOf(el.source) === 'message' && kindOf(el.target) === 'message';
            if (!interval && !between) error(`duration constraint "${el.id}" needs two messages (source, target) or an interval (time, duration)`, el.id);
            if (!(el.covered || []).length) error(`duration constraint "${el.id}" must cover a lifeline`, el.id);
        }
        if (el.kind === 'note' && !el.text) warning(`note "${el.id}" has no text`, el.id);
        if (el.kind === 'shape') {
            if (!el.shape) error(`shape element "${el.id}" names no shape`, el.id);
            else if (!shapes.has(el.shape)) error(`shape element "${el.id}" uses shape "${el.shape}", which the document does not define`, el.id);
        }
    }

    // what holds what is a tree: an element that is inside itself has no place to be drawn in
    for (const loop of nestingLoops(elements)) error(`element "${loop[0]}" is nested in itself: ${loop.join(' > ')}`, loop[0]);

    // Gantt charts: real dates, an end not before its start; a dependency the dates do not keep is a warning
    for (const issue of ganttIssues(doc)) (issue.severity === 'warning' ? warning : error)(issue.message, issue.id);
    // logic circuits: a wire names pins its ends have, and an input pin takes one wire
    for (const issue of wireIssues(doc, rules)) error(issue.message, issue.id);
    for (const rel of relations.values()) {
        const srcKind = kindOf(rel.source);
        const tgtKind = kindOf(rel.target);
        if (!srcKind) error(`relation "${rel.id}" source "${rel.source}" is not an element`, rel.id);
        if (!tgtKind && !(rel.kind === 'anchor' && relations.has(rel.target))) {
            error(`relation "${rel.id}" target "${rel.target}" is not an element${rel.kind === 'anchor' ? ' or relation' : ''}`, rel.id);
        }
        const constraint = rules?.relationEnds?.[rel.kind];
        if (constraint && srcKind) {
            if (!allowed(constraint.source, srcKind)) error(`relation "${rel.id}" (${rel.kind}) source kind "${srcKind}" not allowed`, rel.id);
            if (tgtKind && !allowed(constraint.target, tgtKind)) error(`relation "${rel.id}" (${rel.kind}) target kind "${tgtKind}" not allowed`, rel.id);
            if (constraint.notSource?.includes(srcKind)) error(`relation "${rel.id}" (${rel.kind}) cannot start at "${srcKind}"`, rel.id);
            if (tgtKind && constraint.notTarget?.includes(tgtKind)) error(`relation "${rel.id}" (${rel.kind}) cannot end at "${tgtKind}"`, rel.id);
            // (what an element is may be changed later — an event that ends a process: the document stays usable)
            if (hasValue(elements.get(rel.source), constraint.notSourceWhere)) warning(`relation "${rel.id}" (${rel.kind}) should not start at "${rel.source}"`, rel.id);
            if (hasValue(elements.get(rel.target), constraint.notTargetWhere)) warning(`relation "${rel.id}" (${rel.kind}) should not end at "${rel.target}"`, rel.id);
            if (constraint.sameKind && tgtKind && srcKind !== tgtKind) error(`relation "${rel.id}" (${rel.kind}) must connect elements of the same kind`, rel.id);
            if (constraint.either && !constraint.either.includes(srcKind) && !constraint.either.includes(tgtKind)) {
                const kinds = constraint.either.length > 3 ? `${constraint.either.slice(0, 3).join(', ')} … (a kind of no notation family)` : constraint.either.join(' or ');
                error(`relation "${rel.id}" (${rel.kind}) needs a ${kinds} at one end`, rel.id);
            }
        }
        // only a plain connector (and the plain lines of rules.styledLines: a flow of a flowchart, a link of a network)
        // chooses its own line and arrowheads: a UML relation is drawn the way UML says
        if (!(rules?.styledLines || ['connector']).includes(rel.kind) && (rel.lineStyle !== undefined || rel.sourceHead !== undefined || rel.targetHead !== undefined)) {
            error(`relation "${rel.id}" (${rel.kind}) cannot set its own line style or arrowheads: only a connector can`, rel.id);
        }
        // the kind of a dependency and its lag are what "precedes" says; no other relation has them
        if (rel.kind !== 'precedes' && (rel.dependencyType !== undefined || rel.lag !== undefined)) error(`relation "${rel.id}" (${rel.kind}) cannot have a dependency type or a lag: only "precedes" can`, rel.id);
        // a pin is what a wire says; no other relation has one
        if (!namesPins(rel.kind, rules) && (rel.sourcePin !== undefined || rel.targetPin !== undefined)) error(`relation "${rel.id}" (${rel.kind}) cannot name pins: only a wire can`, rel.id);
        // cardinalities and "identifying" are what an ER relationship says; no other relation has them
        if (rel.kind !== 'relationship' && (rel.sourceCardinality !== undefined || rel.targetCardinality !== undefined || rel.isIdentifying !== undefined || rel.foreignKey !== undefined)) {
            error(`relation "${rel.id}" (${rel.kind}) cannot have cardinalities or key columns: only a relationship can`, rel.id);
        }
        if (rel.kind === 'association' && rel.associationClass && !elements.has(rel.associationClass)) error(`relation "${rel.id}" associationClass unknown`, rel.id);
        // only an association can be an entity of its own (UML association class)
        if (rel.kind !== 'association' && ((rel.attributes || []).length || (rel.operations || []).length)) {
            error(`relation "${rel.id}" (${rel.kind}) cannot have attributes or operations: only an association can`, rel.id);
        }
    }

    for (const d of diagrams.values()) {
        const rule = rules?.diagrams?.[d.type];
        const shownNodes = new Set();
        for (const node of d.nodes || []) {
            const el = elements.get(node.ref);
            if (!el) { error(`diagram "${d.id}" node references unknown element "${node.ref}"`, d.id); continue; }
            if (shownNodes.has(node.ref)) error(`diagram "${d.id}" shows element "${node.ref}" twice`, d.id);
            shownNodes.add(node.ref);
            if (rule && !rule.elements.includes(el.kind)) error(`diagram "${d.id}" (${d.type}) may not show element kind "${el.kind}" ("${node.ref}")`, node.ref);
        }
        const lifelineIds = new Set((d.lifelines || []).map((l) => l.ref));
        const fragmentIds = new Set((d.fragments || []).map((f) => f.ref));
        const edgeIds = new Set((d.edges || []).map((e) => e.ref));
        // sequence / timing: whatever hangs on a shown lifeline is shown too (messages, invariants, timelines, fragments)
        const attached = (id) => {
            const el = elements.get(id);
            if (!el || lifelineIds.size === 0) return false;
            if (el.kind === 'message') {
                const ends = [el.source, el.target].filter((e) => e !== null && e !== undefined);
                return ends.length > 0 && ends.every((e) => lifelineIds.has(e));
            }
            const covered = el.covered || [];
            return covered.length > 0 && covered.every((c) => lifelineIds.has(c));
        };
        const shown = (id) => shownNodes.has(id) || lifelineIds.has(id) || fragmentIds.has(id) || edgeIds.has(id) || attached(id);
        for (const edge of d.edges || []) {
            const rel = relations.get(edge.ref);
            if (!rel) { error(`diagram "${d.id}" edge references unknown relation "${edge.ref}"`, d.id); continue; }
            if (rule && !rule.relations.includes(rel.kind)) error(`diagram "${d.id}" (${d.type}) may not show relation kind "${rel.kind}" ("${edge.ref}")`, edge.ref);
            if (!shown(rel.source)) error(`diagram "${d.id}" edge "${edge.ref}" source "${rel.source}" is not shown in this diagram`, edge.ref);
            if (!shown(rel.target)) error(`diagram "${d.id}" edge "${edge.ref}" target "${rel.target}" is not shown in this diagram`, edge.ref);
        }
        for (const view of d.lifelines || []) if (kindOf(view.ref) !== 'lifeline') error(`diagram "${d.id}" lifelines references non-lifeline "${view.ref}"`, d.id);
        for (const view of d.messages || []) if (kindOf(view.ref) !== 'message') error(`diagram "${d.id}" messages references non-message "${view.ref}"`, d.id);
        for (const view of d.fragments || []) {
            const k = kindOf(view.ref);
            if (k !== 'fragment' && k !== 'interactionUse') error(`diagram "${d.id}" fragments references "${view.ref}" of kind "${k}"`, d.id);
        }
        if (d.type === 'sequence') {
            for (const el of elements.values()) {
                if (el.kind !== 'message') continue;
                if (!lifelineIds.has(el.source) && !lifelineIds.has(el.target)) continue;
                for (const ref of [el.source, el.target]) {
                    if (ref && !lifelineIds.has(ref)) error(`diagram "${d.id}" message "${el.id}" touches lifeline "${ref}" that is not in the diagram`, el.id);
                }
            }
        }

        // layers: unique ids, and every node / edge that names a layer names one of this diagram
        const layerIds = new Set();
        for (const layer of d.layers || []) {
            if (layerIds.has(layer.id)) error(`diagram "${d.id}" has two layers with the id "${layer.id}"`, d.id);
            layerIds.add(layer.id);
        }
        for (const view of [...(d.nodes || []), ...(d.edges || [])]) {
            if (view.layer !== undefined && !layerIds.has(view.layer)) error(`diagram "${d.id}": "${view.ref}" is on layer "${view.layer}", which the diagram does not have`, view.ref);
        }

        // groups: unique ids, members that are nodes of this diagram or other groups of it, each in one group only, no loops
        const groupIds = new Set();
        for (const group of d.groups || []) {
            if (groupIds.has(group.id) || shownNodes.has(group.id)) error(`diagram "${d.id}" group id "${group.id}" is used twice`, d.id);
            groupIds.add(group.id);
        }
        const memberOf = new Map();
        for (const group of d.groups || []) {
            for (const member of group.members || []) {
                if (member === group.id) error(`diagram "${d.id}" group "${group.id}" contains itself`, d.id);
                else if (!shownNodes.has(member) && !groupIds.has(member)) error(`diagram "${d.id}" group "${group.id}" has member "${member}", which is neither a node nor a group of this diagram`, d.id);
                else if (memberOf.has(member)) error(`diagram "${d.id}": "${member}" is in two groups ("${memberOf.get(member)}" and "${group.id}")`, d.id);
                else memberOf.set(member, group.id);
            }
        }
        for (const group of d.groups || []) {
            const seen = new Set([group.id]);
            for (let outer = memberOf.get(group.id); outer; outer = memberOf.get(outer)) {
                if (seen.has(outer)) { error(`diagram "${d.id}" group "${group.id}" is nested in itself`, d.id); break; }
                seen.add(outer);
            }
        }
    }
    return issues;
}

/**
 * Full validation. `schema` and `rules` are optional; without a schema only semantic checks run
 * (guarded so a malformed document yields issues instead of exceptions).
 */
export function validateDocument(doc, { schema = null, rules = null } = {}) {
    const issues = [];
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
        return { valid: false, issues: [{ severity: 'error', message: 'document must be a JSON object', path: '' }] };
    }
    if (schema) {
        const result = validateAgainstSchema(schema, doc);
        for (const e of result.errors) issues.push({ severity: 'error', message: e.message, path: e.path || '/' });
    }
    const structurallyOk = issues.length === 0
        && Array.isArray(doc.model?.elements) && Array.isArray(doc.model?.relations) && Array.isArray(doc.diagrams);
    if (structurallyOk) issues.push(...semanticIssues(doc, rules));
    else if (!schema) issues.push({ severity: 'error', message: 'document needs model.elements, model.relations and diagrams arrays', path: '/' });
    return { valid: !issues.some((i) => i.severity === 'error'), issues };
}
