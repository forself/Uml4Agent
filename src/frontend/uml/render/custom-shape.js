/**
 * custom-shape.js — a shape definition (document.shapes) → drawing ops (pure data, no DOM).
 *
 * The steps of a definition are written in its own box (0…w, 0…h); here they are scaled to the rectangle of a node
 * and get the paints of that node where the definition asks for them (@stroke, @fill, @text).
 */
const round2 = (v) => Math.round(v * 100) / 100;
const round4 = (v) => Math.round(v * 10000) / 10000;

function paintOf(value, style, fallback) {
    const paint = value === undefined ? fallback : value;
    if (paint === undefined || paint === null || paint === 'none') return null;
    if (paint === '@stroke') return style.stroke;
    if (paint === '@fill') return style.fill;
    if (paint === '@text') return style.text;
    return paint;
}

/**
 * @param {object} definition  { w, h, ops }
 * @param {{x,y,w,h}} rect     where the shape is drawn
 * @param {object} style       resolved style of the node (stroke, fill, text, lineWidth, fontSize)
 * @returns {object[]} ops of the render-plan vocabulary
 */
export function shapeOps(definition, rect, style) {
    const sx = rect.w / definition.w, sy = rect.h / definition.h;
    const X = (v) => round2(rect.x + v * sx), Y = (v) => round2(rect.y + v * sy);
    // a point is { x, y } or a pair [x, y] (the drawings of a legend are written short)
    const at = (point) => (Array.isArray(point) ? { x: X(point[0]), y: Y(point[1]) } : { x: X(point.x), y: Y(point.y) });
    const ops = [];
    for (const op of definition.ops || []) {
        const line = { stroke: paintOf(op.stroke, style, '@stroke'), lineWidth: op.lineWidth ?? style.lineWidth };
        if (op.dash?.length) line.dash = [...op.dash];
        const fill = paintOf(op.fill, style, 'none');
        switch (op.op) {
            case 'rect':
                ops.push({ op: 'rect', x: X(op.x), y: Y(op.y), w: round2(op.w * sx), h: round2(op.h * sy), ...line, fill });
                break;
            case 'roundRect':
                ops.push({ op: 'roundRect', x: X(op.x), y: Y(op.y), w: round2(op.w * sx), h: round2(op.h * sy), radius: op.radius === 'half' ? round2(Math.min(op.w * sx, op.h * sy) / 2) : op.radius ?? 8, ...line, fill });
                break;
            case 'ellipse':
                ops.push({ op: 'ellipse', cx: X(op.cx), cy: Y(op.cy), rx: round2(op.rx * sx), ry: round2(op.ry * sy), ...line, fill });
                break;
            case 'line':
                ops.push({ op: 'line', x1: X(op.x1), y1: Y(op.y1), x2: X(op.x2), y2: Y(op.y2), ...line });
                break;
            case 'polyline':
                ops.push({ op: 'polyline', points: op.points.map(at), ...line });
                break;
            case 'polygon':
                ops.push({ op: 'polygon', points: op.points.map(at), ...line, fill });
                break;
            case 'path': {
                // path data stretches with the node; a fixed one (an arrowhead of a captured drawing) only follows its place
                const scale = op.scale ?? 1;
                const size = op.fixed ? (scale !== 1 ? { scale } : {}) : { sx: round4(sx * scale), sy: round4(sy * scale) };
                ops.push({ op: 'path', d: op.d, x: X(op.x ?? 0), y: Y(op.y ?? 0), rotate: op.rotate ?? 0, ...size, ...line, fill, join: 'round' });
                break;
            }
            case 'text':
                ops.push({
                    op: 'text', x: X(op.x), y: Y(op.y), text: op.text,
                    font: { size: op.size ?? style.fontSize, bold: !!op.bold, italic: !!op.italic, mono: false },
                    color: paintOf(op.color, style, '@text') || style.text, align: op.align || 'left', baseline: 'top', underline: !!op.underline,
                });
                break;
            default:
                break;
        }
    }
    return ops;
}
