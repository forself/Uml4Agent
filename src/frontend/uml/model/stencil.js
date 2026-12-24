/**
 * stencil.js — custom shapes as data (pure, no DOM).
 *
 * A shape definition is a list of drawing steps in a box of w × h ($defs.shapeDefinition of the document schema):
 *   { id, name, w, h, label: 'center' | 'below' | 'none', outline: 'rect' | 'ellipse' | 'diamond', ops: [ … ] }
 * A document keeps the definitions it uses (document.shapes), so it renders anywhere. A stencil is a JSON file that
 * carries definitions from one place to another:
 *   { format: 'uml4agent-stencil', formatVersion: 1, name, shapes: [ … ] }
 */
import { validateAgainstSchema, assertSchema } from './mini-schema.js';
import { cloneJson } from './document.js';

export const STENCIL_FORMAT = 'uml4agent-stencil';
/** Stencil files written under the product's former name: read, never written. */
export const LEGACY_STENCIL_FORMATS = Object.freeze(['umlmaker-stencil']);
export const isStencilFormat = (format) => format === STENCIL_FORMAT || LEGACY_STENCIL_FORMATS.includes(format);
export const STENCIL_VERSION = 1;

/** What each drawing step needs besides its paints. */
export const SHAPE_OPS = {
    rect: ['x', 'y', 'w', 'h'],
    roundRect: ['x', 'y', 'w', 'h'],
    ellipse: ['cx', 'cy', 'rx', 'ry'],
    line: ['x1', 'y1', 'x2', 'y2'],
    polyline: ['points'],
    polygon: ['points'],
    path: ['d'],
    text: ['x', 'y', 'text'],
};

/** What is wrong with a shape definition beyond what the schema can say: [{ message, op }]. */
export function shapeIssues(definition) {
    const issues = [];
    (Array.isArray(definition?.ops) ? definition.ops : []).forEach((op, i) => {
        const needs = SHAPE_OPS[op?.op];
        if (!needs) return;      // an unknown step is the schema's finding
        const missing = needs.filter((key) => op[key] === undefined);
        if (missing.length) issues.push({ op: i, message: `step ${i + 1} (${op.op}) needs ${missing.map((key) => `"${key}"`).join(', ')}` });
        if (op.op === 'polygon' && Array.isArray(op.points) && op.points.length < 3) issues.push({ op: i, message: `step ${i + 1} (polygon) needs three points or more` });
        if (op.op === 'path' && typeof op.d === 'string' && op.d.trim() && !/^[Mm]/.test(op.d.trim())) issues.push({ op: i, message: `step ${i + 1} (path) must start with a move (M)` });
    });
    return issues;
}

/**
 * Made once for a document schema: a schema is looked through before its first use, and a library has many shapes. The
 * document schema is looked through (and frozen) first: what is wrong in it is reported as the file it is in.
 */
function madeOnce(make) {
    const made = new WeakMap();
    return (documentSchema) => {
        if (!made.has(documentSchema)) made.set(documentSchema, make(assertSchema(documentSchema, 'uml-document.schema.json')));
        return made.get(documentSchema);
    };
}

/** The schema of one shape definition / of a stencil file, built on the document schema's definitions. */
export const shapeSchema = madeOnce((documentSchema) => ({ $ref: '#/$defs/shapeDefinition', $defs: documentSchema.$defs }));

export const stencilSchema = madeOnce((documentSchema) => {
    return {
        type: 'object',
        required: ['format', 'shapes'],
        additionalProperties: false,
        properties: {
            $schema: { type: 'string' },
            format: { enum: [STENCIL_FORMAT, ...LEGACY_STENCIL_FORMATS] },
            formatVersion: { type: 'integer', minimum: 1, maximum: STENCIL_VERSION },
            name: { $ref: '#/$defs/shortText' },
            description: { $ref: '#/$defs/text' },
            shapes: { type: 'array', items: { $ref: '#/$defs/shapeDefinition' }, maxItems: 500 },
        },
        $defs: documentSchema.$defs,
    };
});

/** Problems of one definition: the schema's, then the per-step ones. [{ message, path }] */
export function validateShape(definition, { schema }) {
    const issues = [];
    if (definition === null || typeof definition !== 'object' || Array.isArray(definition)) return [{ message: 'a shape definition is a JSON object', path: '' }];
    if (schema) for (const e of validateAgainstSchema(shapeSchema(schema), definition).errors) issues.push({ message: e.message, path: e.path || '/' });
    if (!issues.length) for (const issue of shapeIssues(definition)) issues.push({ message: issue.message, path: `/ops/${issue.op}` });
    return issues;
}

/** { valid, issues: [{ message, path }] } for a stencil file. */
export function validateStencil(stencil, { schema }) {
    const issues = [];
    if (stencil === null || typeof stencil !== 'object' || Array.isArray(stencil)) return { valid: false, issues: [{ message: 'a stencil is a JSON object', path: '' }] };
    if (schema) for (const e of validateAgainstSchema(stencilSchema(schema), stencil).errors) issues.push({ message: e.message, path: e.path || '/' });
    if (!issues.length) {
        const seen = new Set();
        stencil.shapes.forEach((shape, i) => {
            if (seen.has(shape.id)) issues.push({ message: `duplicate shape id "${shape.id}"`, path: `/shapes/${i}` });
            seen.add(shape.id);
            for (const issue of shapeIssues(shape)) issues.push({ message: `${shape.id}: ${issue.message}`, path: `/shapes/${i}/ops/${issue.op}` });
        });
    }
    return { valid: issues.length === 0, issues };
}

export function createStencil(name, shapes) {
    return { format: STENCIL_FORMAT, formatVersion: STENCIL_VERSION, name: String(name || 'Shapes'), shapes: (shapes || []).map(cloneJson) };
}

/**
 * Put incoming definitions into a library: one whose id the library has replaces it, the others are appended.
 * @returns {{ shapes: object[], added: string[], replaced: string[] }} a new list; the arguments are not changed
 */
export function mergeShapes(library, incoming) {
    const shapes = (library || []).map(cloneJson);
    const added = [];
    const replaced = [];
    for (const shape of incoming || []) {
        const at = shapes.findIndex((s) => s.id === shape.id);
        if (at >= 0) {
            if (JSON.stringify(shapes[at]) !== JSON.stringify(shape)) { shapes[at] = cloneJson(shape); replaced.push(shape.id); }
        } else {
            shapes.push(cloneJson(shape));
            added.push(shape.id);
        }
    }
    return { shapes, added, replaced };
}

/** An id for a new shape made from a name: letters and digits of the name, unique among `taken`. */
export function shapeIdFor(name, taken = []) {
    const used = new Set(taken);
    const slug = String(name || '').trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
    const base = slug && /^[a-z]/.test(slug) ? slug : `shape${slug ? `_${slug}` : ''}`;
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}_${n}`;
    return id;
}
