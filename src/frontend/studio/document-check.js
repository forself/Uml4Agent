/**
 * document-check.js — can the Studio work with this document? (pure, no DOM; everything it needs is passed in)
 *
 *   readDocument(text)                  → { doc, reason, placed }  the text of a file as a document, or why it is none
 *   checkDocument(doc, tables)          → { ok, reason, issues, trouble }   never changes the document, never throws because
 *                                       of it (only a SchemaError: with a broken schema nothing can be said about it)
 *   drawDiagram(doc, diagramId, tables) lay one diagram out and build its drawing, as the canvas does (throws)
 *   kindOfValue(value)                  'null' | 'text' | 'number' | 'boolean' | 'list' | 'object' | 'missing'
 *
 * Two kinds of trouble are told apart:
 *   small errors       a relation that leads nowhere, a name that is too long, an unknown property: the document opens
 *                      and `issues` (from validate.js) lists them, ok stays true;
 *   a broken structure the model, the diagrams or their lists are missing or of the wrong kind, or something the
 *                      Studio does with a whole document fails on it: ok is false and `reason` says why.
 * The second half of that is not a list of rules but a rehearsal: every diagram is laid out and drawn, every list and
 * every kind of code is made, with the functions the Studio itself uses. The canvas cannot tell: it catches the errors
 * of a drawing and just stays empty.
 * Between the two is what fails without stopping anything else: one of several diagrams that cannot be drawn, code or
 * SQL that cannot be made, a search. The document opens, and `trouble` holds a reason for each of them (with `id`, the
 * diagram): the Studio marks such a diagram and says the rest where it happens.
 *
 * reason = { code, path?, found?, diagram?, step?, detail? }; studio/locale.js has a sentence for each code under
 * refused.reason (not-json, too-deep, not-document, missing, not-list, not-object, axis, nowhere, failed; the start of the
 * Studio adds "unfinished" and "not-saved-here"). This module finds what is broken, not what is slow: a document that
 * takes minutes to draw passes after minutes (safe-start.js is what keeps such a document from stopping every start).
 */
import { parseDocument, serializeDocument, getDiagram, createIndex } from '../uml/model/document.js';
import { validateDocument } from '../uml/model/validate.js';
import { SchemaError } from '../uml/model/mini-schema.js';
import { paletteFor, foreignItems } from '../uml/model/edit.js';
import { findText, textsOf } from '../uml/model/find.js';
import { layoutDiagram, relationSpecFor } from '../uml/layout/layout.js';
import { canAutoLayout } from '../uml/layout/auto-layout.js';
import { createFixedMeasurer } from '../uml/layout/text.js';
import { buildRenderPlan } from '../uml/render/render-plan.js';
import { createLanguage, languageIds } from '../uml/code/types.js';
import { specsFromModel } from '../uml/code/spec.js';
import { emitFiles } from '../uml/code/emit.js';
import { tablesFromModel, emitSql, createDialect, dialectIds } from '../uml/sql/index.js';
import { fieldNamesFor, readValues } from './form-codec.js';
import { diagramRows, layerRows, outlineTree, issueRows, findRows } from './document-views.js';

const CODE_PORTION = 100;
/** A text grows by a digit with every step: after so many it is past every number there is, or it never will be. */
const TEXT_STEPS = 400;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The kind of a JSON value, by the names refused.found.* of the locale has. */
export function kindOfValue(value) {
    if (value === undefined) return 'missing';
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'list';
    return typeof value === 'string' ? 'text' : typeof value;
}

/** A name for a message: a text as it is, anything else as JSON (a value may not have a usable toString). */
const nameOf = (value) => (typeof value === 'string' ? value : JSON.stringify(value) ?? '');

/**
 * @returns {{ doc: object|null, reason: object|null, placed: string[] }}  placed = the nodes that had no position and
 *          got one (upgradeDocument). Whether the Studio can work with the document is checkDocument's to say
 */
export function readDocument(text) {
    const placed = [];
    const none = (reason) => ({ doc: null, reason, placed: [] });
    try {
        return { doc: parseDocument(text, placed), reason: null, placed };
    } catch (error) {
        if (error instanceof SyntaxError) return none({ code: 'not-json', detail: error.message });
        // (parsing goes down the nesting level by level; the text itself is fine JSON)
        if (error instanceof RangeError) return none({ code: 'too-deep' });
        return none({ code: 'not-document', found: kindOfValue(JSON.parse(text)) });
    }
}

function listProblem(list, path) {
    if (!Array.isArray(list)) return { code: list === undefined ? 'missing' : 'not-list', path, found: kindOfValue(list) };
    const i = list.findIndex((item) => !isObject(item));
    return i < 0 ? null : { code: 'not-object', path: `${path}[${i}]`, found: kindOfValue(list[i]) };
}

/* Two mistakes would not make the drawing fail but keep it going for ever, so they are looked for before it is tried. */

/**
 * The scale of a timing diagram is walked from its start to its end in steps. The axis is read here as timing-layout.js
 * reads it, which puts a step of 0 and an end before the start right: those are small errors, and the document opens.
 * What is left is a walk that never arrives: an end that is nowhere, a step too small to get on, or a text, because
 * "-5" + 1 is "-51". (A very fine scale is slow, not endless.)
 */
function endlessAxis(diagram) {
    if (diagram.type !== 'timing') return false;
    const axis = { start: 0, end: 10, step: 1, ...(diagram.timeAxis || {}) };
    if (!(axis.end > axis.start)) axis.end = axis.start + 10;
    if (!(axis.step > 0)) axis.step = 1;
    const last = axis.end + 1e-9;
    let t = axis.start;
    for (let i = 0; i < TEXT_STEPS && t <= last; i += 1) t += axis.step;
    if (!(t <= last)) return false;
    if (typeof t !== 'number') return true;
    // (numbers are the farthest apart at the two ends: steps that get on there get on everywhere between)
    return !(t + axis.step > t) || !(Number(last) + axis.step > Number(last));
}

/**
 * The search for a way around the other nodes compares lengths: with a box that is nowhere (a position, a size or a
 * font size that is not a number) no way is ever the shortest, and it goes on searching. Without such a line the box is
 * just not seen, which is a small error. The boxes are taken from a layout without the lines.
 * @returns {string|null} the path of the node or the anchor that has no place
 */
function nowhere(doc, at, { notation, rules, measurer }) {
    const diagram = doc.diagrams[at];
    const relations = createIndex(doc).relations;
    const searched = (diagram.edges || []).filter((edge) => edge.routing === 'auto' || relationSpecFor(relations.get(edge.ref)?.kind, notation, diagram.type).pins);
    if (!searched.length) return null;
    // (null counts as 0 in every sum; a text would be put in front of the other number instead of being added to it)
    const placed = (...values) => values.every((value) => value === null || typeof value === 'boolean' || Number.isFinite(value));
    const anchored = (anchor) => !anchor?.side || anchor.side === 'auto' || placed(anchor.t ?? null);
    const loose = searched.find((edge) => !anchored(edge.sourceAnchor) || !anchored(edge.targetAnchor));
    if (loose) return `diagrams[${at}].edges[${diagram.edges.indexOf(loose)}]`;
    const { nodes } = layoutDiagram({ ...doc, diagrams: [{ ...diagram, edges: [] }] }, diagram.id, { notation, rules, measurer });
    const lost = nodes.find(({ rect, anchorRect, pins }) => [rect, anchorRect].some((box) => box && !placed(box.x, box.y, box.w, box.h)) || Object.values(pins || {}).some((pin) => !placed(pin.x, pin.y)));
    if (lost) return `diagrams[${at}].nodes[${diagram.nodes.indexOf(lost.view)}]`;
    // (a pin is looked up by its name: "toString" is found although no part has it)
    const pinOf = (id, name) => nodes.find((node) => node.id === id)?.pins?.[name];
    const unpinned = searched.map((edge) => relations.get(edge.ref)).filter(Boolean)
        .find((relation) => [pinOf(relation.source, relation.sourcePin), pinOf(relation.target, relation.targetPin)].some((pin) => pin && !placed(pin.x, pin.y)));
    return unpinned ? `model.relations[${doc.model.relations.indexOf(unpinned)}]` : null;
}

class NowhereError extends Error {
    constructor(path) { super(`${path} has no place in the diagram`); this.name = 'NowhereError'; this.path = path; }
}

/** What the Studio takes for granted everywhere: the lists of the model, the diagrams and what they show. */
function structureProblem(doc) {
    if (!isObject(doc)) return { code: 'not-document', found: kindOfValue(doc) };
    if (doc.model === undefined) return { code: 'missing', path: 'model' };
    if (!isObject(doc.model)) return { code: 'not-object', path: 'model', found: kindOfValue(doc.model) };
    const lists = listProblem(doc.model.elements, 'model.elements') || listProblem(doc.model.relations, 'model.relations') || listProblem(doc.diagrams, 'diagrams');
    if (lists) return lists;
    for (const [i, diagram] of doc.diagrams.entries()) {
        // a diagram of lifelines has no nodes and no edges: a list that is not there is an empty one
        for (const key of ['nodes', 'edges']) {
            const problem = diagram[key] === undefined ? null : listProblem(diagram[key], `diagrams[${i}].${key}`);
            if (problem) return problem;
        }
        if (endlessAxis(diagram)) return { code: 'axis', path: `diagrams[${i}].timeAxis`, diagram: nameOf(diagram.name ?? diagram.id) };
    }
    return null;
}

/** Throws what the layout or the drawing throws, and NowhereError where it would never come to an end. */
export function drawDiagram(doc, diagramId, { notation, rules = null, measurer = createFixedMeasurer() }) {
    const at = doc.diagrams.indexOf(getDiagram(doc, diagramId));
    const path = at < 0 ? null : nowhere(doc, at, { notation, rules, measurer });
    if (path) throw new NowhereError(path);
    return buildRenderPlan(layoutDiagram(doc, diagramId, { notation, rules, measurer }), { notation });
}

/** The page takes the entries of its lists as plain JSON values only: one without an id or a name cannot be shown. */
function listable(rows) {
    for (const row of rows) {
        for (const [key, value] of Object.entries(row)) {
            if (value === undefined || (typeof value === 'number' && !Number.isFinite(value))) throw new TypeError(`an entry of a list has no usable ${key}`);
            if (key === 'children') listable(value);
        }
    }
}

/** One entry per text of the document, as findText returns them: what a search could list. */
function everyMatch(doc) {
    const matches = [];
    const collect = (item, itemType) => {
        const first = textsOf(item, { diagram: itemType === 'diagram' })[0];
        if (first) matches.push({ itemId: item.id, itemType, kind: itemType === 'diagram' ? item.type : item.kind, path: first.path, field: String(first.path[0]), text: first.text, count: 1 });
    };
    for (const element of doc.model.elements) collect(element, 'element');
    for (const relation of doc.model.relations) collect(relation, 'relation');
    for (const diagram of doc.diagrams) collect(diagram, 'diagram');
    return matches;
}

/**
 * What the Studio does with a whole document, in the order it does it.
 * @returns {{ step: string, diagram?: string, id?: string, alone?: boolean, run: () => void }[]}
 *          step = refused.step.* of the locale; alone = the Studio goes on without it when it fails
 */
function rehearsal(doc, issues, { schema, rules, notation, forms, languages, dialects, measurer }) {
    const steps = [
        { step: 'save', run: () => serializeDocument(doc) },
        { step: 'validate', run: () => { issues.push(...validateDocument(doc, { schema, rules }).issues); listable(issueRows(issues)); } },
        {
            step: 'lists', run: () => {
                listable([
                    { name: String(doc.meta?.name || '') }, ...diagramRows(doc, rules), ...outlineTree(doc),
                    ...(doc.shapes || []).map((shape) => ({ id: `shape:${shape.id}`, name: shape.name || shape.id })),
                ]);
            },
        },
    ];
    for (const diagram of doc.diagrams) {
        const at = { diagram: nameOf(diagram.name ?? diagram.id) };
        steps.push({
            ...at, step: 'lists', run: () => {
                paletteFor(diagram.type, { rules });
                listable(layerRows(doc, diagram, diagram.layers?.[0]?.id ?? null));
                foreignItems(doc, diagram.id, rules);
                canAutoLayout(diagram, rules);
            },
        });
        if (forms) {
            const names = () => fieldNamesFor(forms, { type: 'diagram', diagramType: diagram.type });
            steps.push({ ...at, step: 'form', run: () => readValues(forms, names(), { item: null, view: null, diagram, document: doc }) });
        }
        if (notation) steps.push({ ...at, step: 'draw', id: diagram.id, alone: true, run: () => drawDiagram(doc, diagram.id, { notation, rules, measurer }) });
    }
    steps.push({
        step: 'code', alone: true, run: () => {
            const specs = specsFromModel(doc);
            for (const id of languageIds(languages)) {
                // (in portions: printing a file looks every type up among all the others, which adds up in a large model)
                for (let i = 0; i < specs.length; i += CODE_PORTION) emitFiles(specs.slice(i, i + CODE_PORTION), createLanguage(languages, id));
            }
        },
    }, {
        step: 'sql', alone: true, run: () => {
            const tables = tablesFromModel(doc);
            for (const id of dialectIds(dialects)) emitSql(tables, createDialect(dialects, id), { title: doc.meta?.name || '' });
        },
    }, {
        step: 'find', alone: true, run: () => { findText(doc, 'a'); findRows(doc, everyMatch(doc), 'a'); },
    });
    return steps;
}

/**
 * @param {object} doc     a parsed document
 * @param {object} tables  { schema, rules, notation, forms, languages, dialects, measurer }: the definitions the
 *                         Studio works with. What is not given is not rehearsed; measurer = the canvas's own
 * @returns {{ ok: boolean, reason: object|null, issues: object[], trouble: object[] }}
 */
export function checkDocument(doc, { schema = null, rules = null, notation = null, forms = null, languages = null, dialects = null, measurer = createFixedMeasurer() } = {}) {
    const issues = [];
    const trouble = [];
    let broken = null;
    let at = { step: 'validate' };
    const refused = (reason) => ({ ok: false, reason, issues, trouble: [] });
    const failure = (where, error) => ({ code: 'failed', ...where, detail: String(error?.message ?? error) });
    try {
        broken = structureProblem(doc);
        if (broken) {
            issues.push(...validateDocument(doc, { schema, rules }).issues);
            return refused(broken);
        }
        for (const { run, alone = false, ...where } of rehearsal(doc, issues, { schema, rules, notation, forms, languages, dialects, measurer })) {
            at = where;
            try { run(); } catch (error) {
                if (!alone || error instanceof NowhereError) throw error;
                trouble.push(failure(where, error));
            }
        }
        // a document none of whose diagrams can be shown is of no use on the canvas: the dialog with its text is
        const undrawn = trouble.filter((reason) => reason.step === 'draw');
        if (undrawn.length && undrawn.length === doc.diagrams.length) return refused(undrawn[0]);
        return { ok: true, reason: null, issues, trouble };
    } catch (error) {
        if (error instanceof SchemaError) throw error;
        if (error instanceof NowhereError) return refused({ code: 'nowhere', path: error.path, diagram: at.diagram });
        return refused(broken || failure(at, error));
    }
}
