/**
 * capture.js — turn part of a diagram into a shape definition (pure data, no DOM).
 *
 * "Add the selection to the shape library": the chosen nodes (with what is nested in them and the relations between
 * them) are laid out on their own, and the drawing ops of that picture — the same ops the canvas paints — become the
 * steps of a new definition, moved so the picture starts at 0,0. Nothing is traced or redrawn by hand.
 */
import { FORMAT, FORMAT_VERSION, getDiagram, cloneJson } from '../model/document.js';
import { copyItems, pasteItems } from '../model/edit.js';
import { layoutDiagram } from '../layout/layout.js';
import { buildRenderPlan } from './render-plan.js';

const round2 = (v) => Math.round(v * 100) / 100;
const MAX_POINTS = 1024;

/** A paint of the plan as a paint of a definition: the picture's own default colours become "the node's colour". */
function paintFor(value, style, key) {
    if (value === null || value === undefined) return 'none';
    if (value === style[key]) return `@${key}`;
    return value;
}

function stroke(op, style, out) {
    out.stroke = paintFor(op.stroke, style, 'stroke');
    if (Number.isFinite(op.lineWidth)) out.lineWidth = Math.min(8, Math.max(0.5, op.lineWidth));
    if (Array.isArray(op.dash) && op.dash.length) out.dash = op.dash.slice(0, 4);
    return out;
}

function filled(op, style, out) {
    const fill = paintFor(op.fill, style, 'fill');
    if (fill !== 'none') out.fill = fill === '@fill' && op.fill === style.stroke ? '@stroke' : fill;
    if (fill !== 'none' && Number.isFinite(op.fillAlpha)) out.fillAlpha = Math.min(1, Math.max(0, op.fillAlpha));
    return out;
}

/** One op of a render plan as steps of a definition whose box starts at (ox, oy). */
function stepsOf(op, ox, oy, style) {
    const X = (v) => round2(v - ox), Y = (v) => round2(v - oy);
    const points = (list) => list.map((p) => ({ x: X(p.x), y: Y(p.y) }));
    switch (op.op) {
        case 'rect':
            return [filled(op, style, stroke(op, style, { op: 'rect', x: X(op.x), y: Y(op.y), w: round2(op.w), h: round2(op.h) }))];
        case 'roundRect':
            return [filled(op, style, stroke(op, style, { op: 'roundRect', x: X(op.x), y: Y(op.y), w: round2(op.w), h: round2(op.h), radius: op.radius ?? 10 }))];
        case 'ellipse':
            return [filled(op, style, stroke(op, style, { op: 'ellipse', cx: X(op.cx), cy: Y(op.cy), rx: round2(op.rx), ry: round2(op.ry) }))];
        case 'line':
            return [stroke(op, style, { op: 'line', x1: X(op.x1), y1: Y(op.y1), x2: X(op.x2), y2: Y(op.y2) })];
        case 'polyline': {
            if (!op.points || op.points.length < 2) return [];
            const out = [];
            for (let i = 0; i < op.points.length - 1; i += MAX_POINTS - 1) out.push(stroke(op, style, { op: 'polyline', points: points(op.points.slice(i, i + MAX_POINTS)) }));
            return out;
        }
        case 'polygon':
            if (!op.points || op.points.length < 3) return [];
            return [filled(op, style, stroke(op, style, { op: 'polygon', points: points(op.points.slice(0, MAX_POINTS)) }))];
        case 'path': {
            if (!op.d) return [];
            const step = stroke(op, style, { op: 'path', d: op.d, x: X(op.x), y: Y(op.y), fixed: true });
            if (op.rotate) step.rotate = round2(op.rotate);
            if (op.scale && op.scale !== 1) step.scale = op.scale;
            return [filled(op, style, step)];
        }
        case 'text': {
            if (!op.text) return [];
            const step = { op: 'text', x: X(op.x), y: Y(op.y), text: String(op.text).slice(0, 512), size: op.font?.size ?? style.fontSize, color: paintFor(op.color, style, 'text') };
            if (op.font?.bold) step.bold = true;
            if (op.font?.italic) step.italic = true;
            if (op.underline) step.underline = true;
            if (op.align && op.align !== 'left') step.align = op.align;
            if (op.rotate) step.rotate = round2(op.rotate);
            return [step];
        }
        default:
            return [];
    }
}

/**
 * A render plan as a shape definition.
 * @param {object} plan   from buildRenderPlan
 * @param {{x,y,w,h}} box the rectangle of the plan that becomes the shape's box
 */
export function shapeFromPlan(plan, box, { id, name = '', label = 'below', outline = 'rect' } = {}) {
    const ops = [];
    for (const op of plan.ops) ops.push(...stepsOf(op, box.x, box.y, plan.style || {}));
    const definition = { id, name, w: Math.max(1, round2(box.w)), h: Math.max(1, round2(box.h)), label, outline, ops };
    if (!name) delete definition.name;
    return definition;
}

/**
 * The chosen nodes of a diagram as one shape definition; null when none of the ids is a node of the diagram.
 * @param {object} options { notation, rules, measurer, id, name }
 */
export function captureShape(doc, diagramId, ids, { notation, rules = null, measurer, id, name = '' } = {}) {
    const source = getDiagram(doc, diagramId);
    const clip = source ? copyItems(doc, diagramId, ids) : null;
    if (!clip) return null;
    const picture = {
        format: FORMAT,
        formatVersion: FORMAT_VERSION,
        style: cloneJson(doc.style),
        model: { elements: [], relations: [] },
        diagrams: [{ id: 'capture', type: source.type, nodes: [], edges: [] }],
    };
    if (source.style) picture.diagrams[0].style = cloneJson(source.style);
    if (source.lineJumps) picture.diagrams[0].lineJumps = source.lineJumps;
    pasteItems(picture, 'capture', clip, { rules: null });
    const layout = layoutDiagram(picture, 'capture', { notation, rules, measurer, showFrame: false });
    const plan = buildRenderPlan(layout, { notation });
    if (!plan.ops.length) return null;
    return shapeFromPlan(plan, layout.content, { id, name });
}
