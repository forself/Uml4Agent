/**
 * custom-shape.js — a shape definition (document.shapes) → drawing ops (pure data, no DOM).
 *
 * The steps of a definition are written in its own box (0…w, 0…h); here they are scaled to the rectangle of a node
 * and get the paints of that node where the definition asks for them (@stroke, @fill, @text; in a mark on a shape of
 * the legend also @mark and @markLine).
 * Lines keep their width however a shape is stretched. A thick outline that is to stay inside the box is a rect with an
 * `inset` (points, half its line width); `join` = how the corners of a line are made (round when it says nothing).
 */
const round2 = (v) => Math.round(v * 100) / 100;
const round4 = (v) => Math.round(v * 10000) / 10000;

function paintOf(value, style, fallback) {
    const paint = value === undefined ? fallback : value;
    if (paint === undefined || paint === null || paint === 'none') return null;
    if (paint === '@stroke') return style.stroke;
    if (paint === '@fill') return style.fill;
    if (paint === '@text') return style.text;
    if (paint === '@mark') return style.mark ?? style.fill;              // the area of a mark on a shape …
    if (paint === '@markLine') return style.markLine ?? style.stroke;    // … and the lines within it
    return paint;
}

/**
 * A definition turned clockwise by quarter turns: its box, its steps and its pins. (x, y) of a box of w × h comes to
 * (h − y, x) in one of h × w. Text moves with its place but stays upright, and so does a path that says `upright` (a
 * sign, drawn around its own x, y).
 */
export function turned(definition, quarters) {
    const n = (((Math.round(quarters) || 0) % 4) + 4) % 4;
    if (!definition || !n) return definition;
    const { w, h } = definition;
    const odd = n % 2 === 1;
    const at = (x, y) => (n === 1 ? [h - y, x] : n === 2 ? [w - x, h - y] : [y, w - x]);
    const box = (x, y, bw, bh) => { const [ax, ay] = at(x, y), [bx, by] = at(x + bw, y + bh); return { x: Math.min(ax, bx), y: Math.min(ay, by), w: odd ? bh : bw, h: odd ? bw : bh }; };
    const ops = (definition.ops || []).map((op) => {
        switch (op.op) {
            case 'rect': case 'roundRect': return { ...op, ...box(op.x, op.y, op.w, op.h) };
            case 'ellipse': { const [cx, cy] = at(op.cx, op.cy); return { ...op, cx, cy, rx: odd ? op.ry : op.rx, ry: odd ? op.rx : op.ry }; }
            case 'line': { const [x1, y1] = at(op.x1, op.y1), [x2, y2] = at(op.x2, op.y2); return { ...op, x1, y1, x2, y2 }; }
            case 'polyline': case 'polygon': return { ...op, points: op.points.map((p) => (Array.isArray(p) ? at(p[0], p[1]) : at(p.x, p.y))) };
            case 'path': { const [x, y] = at(op.x ?? 0, op.y ?? 0); return op.upright ? { ...op, x, y } : { ...op, x, y, rotate: (op.rotate ?? 0) + (n * Math.PI) / 2, sideways: odd !== !!op.sideways }; }
            case 'text': { const half = (op.size ?? 12) * 0.675, [x, y] = at(op.x, op.y + half); return { ...op, x, y: y - half }; }
            default: return op;
        }
    });
    return {
        ...definition, w: odd ? h : w, h: odd ? w : h, ops,
        ...(definition.size ? { size: odd ? { w: definition.size.h, h: definition.size.w } : definition.size } : {}),
        ...(definition.pins ? { pins: Object.fromEntries(Object.entries(definition.pins).map(([name, [x, y]]) => [name, at(x, y)])) } : {}),
    };
}

/**
 * How a definition is stretched to the height h of a node: in proportion — except in the part at the top that keeps
 * its size (definition.fixedTop: the lid of a database, the head of a person). at(y) = where a height of it comes to;
 * grows(y) = how much taller a step becomes that begins at y: not at all when that is in the fixed part.
 */
export function heightsIn(definition, h) {
    const fixed = definition.fixedTop ?? 0;
    const scale = (h - fixed) / (definition.h - fixed);
    const within = (y) => fixed > 0 && y < fixed;
    return { at: (y) => (within(y) ? y : fixed + (y - fixed) * scale), grows: (y) => (within(y) ? 1 : scale) };
}

/**
 * @param {object} definition  { w, h, ops, fixedTop? }
 * @param {{x,y,w,h}} rect     where the shape is drawn
 * @param {object} style       resolved style of the node (stroke, fill, text, lineWidth, fontSize)
 * @returns {object[]} ops of the render-plan vocabulary
 */
export function shapeOps(definition, rect, style) {
    const { at: down, grows } = heightsIn(definition, rect.h);
    const sx = rect.w / definition.w;
    const X = (v) => round2(rect.x + v * sx), Y = (v) => round2(rect.y + down(v));
    // a point is { x, y } or a pair [x, y] (the drawings of a legend are written short)
    const at = (point) => (Array.isArray(point) ? { x: X(point[0]), y: Y(point[1]) } : { x: X(point.x), y: Y(point.y) });
    const ops = [];
    for (const op of definition.ops || []) {
        const line = { stroke: paintOf(op.stroke, style, '@stroke'), lineWidth: op.lineWidth ?? style.lineWidth };
        if (op.dash?.length) line.dash = [...op.dash];
        if (op.join) line.join = op.join;
        const inset = op.inset ?? 0;
        const fill = paintOf(op.fill, style, 'none');
        const wash = Number.isFinite(op.fillAlpha) ? { fillAlpha: op.fillAlpha } : {};
        const sy = grows(op.op === 'ellipse' ? op.cy - op.ry : op.y ?? 0);
        switch (op.op) {
            case 'rect':
                ops.push({ op: 'rect', x: X(op.x) + inset, y: Y(op.y) + inset, w: Math.max(0, round2(op.w * sx) - inset * 2), h: Math.max(0, round2(op.h * sy) - inset * 2), ...line, fill, ...wash });
                break;
            case 'roundRect':
                ops.push({ op: 'roundRect', x: X(op.x), y: Y(op.y), w: round2(op.w * sx), h: round2(op.h * sy), radius: op.radius === 'half' ? round2(Math.min(op.w * sx, op.h * sy) / 2) : op.radius ?? 8, ...line, fill, ...wash });
                break;
            case 'ellipse':
                ops.push({ op: 'ellipse', cx: X(op.cx), cy: Y(op.cy), rx: round2(op.rx * sx), ry: round2(op.ry * sy), ...line, fill, ...wash });
                break;
            case 'line':
                ops.push({ op: 'line', x1: X(op.x1), y1: Y(op.y1), x2: X(op.x2), y2: Y(op.y2), ...line });
                break;
            case 'polyline':
                ops.push({ op: 'polyline', points: op.points.map(at), ...line });
                break;
            case 'polygon':
                ops.push({ op: 'polygon', points: op.points.map(at), ...line, fill, ...wash });
                break;
            case 'path': {
                // path data stretches with the node; a fixed one (an arrowhead of a captured drawing) only follows its place
                const scale = op.scale ?? 1;
                const [kx, ky] = op.sideways ? [sy, sx] : [sx, sy];         // (turned: its own x runs down the node)
                const size = op.fixed ? (scale !== 1 ? { scale } : {}) : { sx: round4(kx * scale), sy: round4(ky * scale) };
                ops.push({ op: 'path', d: op.d, x: X(op.x ?? 0), y: Y(op.y ?? 0), rotate: op.rotate ?? 0, ...size, ...line, fill, ...wash, join: 'round' });
                break;
            }
            case 'text':
                ops.push({
                    op: 'text', x: X(op.x), y: Y(op.y), text: op.text,
                    font: { size: op.size ?? style.fontSize, bold: !!op.bold, italic: !!op.italic, mono: false },
                    color: paintOf(op.color, style, '@text') || style.text, align: op.align || 'left', baseline: 'top', underline: !!op.underline,
                    ...(op.rotate ? { rotate: op.rotate } : {}),
                });
                break;
            default:
                break;
        }
    }
    return ops;
}
