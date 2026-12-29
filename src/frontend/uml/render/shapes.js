/**
 * shapes.js — node shape emitters: laid-out node → drawing ops (pure data, no DOM).
 * Op vocabulary is documented in render-plan.js. One emitter per content kind produced by layout/measure.js.
 */
import { pentagonPoints } from '../layout/geometry.js';
import { shapeOps } from './custom-shape.js';

function textOp(line, rect, pad, color) {
    const align = line.align || 'left';
    if (line.turned) {
        // written upwards: its place is the middle of its upper edge, which faces left once it is turned
        return { op: 'text', x: rect.x + line.cx, y: rect.y + line.y, rotate: -Math.PI / 2, text: line.text, font: line.font, color, align, baseline: 'top', underline: false };
    }
    let x;
    if (align === 'center') x = rect.x + (line.cx !== undefined ? line.cx : rect.w / 2);
    else if (align === 'right') x = rect.x + rect.w - pad;
    else x = rect.x + pad;
    return {
        op: 'text', x, y: rect.y + line.y, text: line.text, font: line.font, color, align, baseline: 'top', underline: !!line.underline,
    };
}

function paint(node) {
    const { style } = node;
    return { stroke: style.stroke, fill: style.fill, lineWidth: style.lineWidth };
}

/** Half circle that cups a ball: drawn around the origin on the −x side; rotate so +x points away from the owner. */
export function socketPath(radius) {
    return `M 0 ${-radius} A ${radius} ${radius} 0 0 0 0 ${radius}`;
}

/** Pentagon tab used by frames, combined fragments and interaction uses. */
export function tabPoints(x, y, tab) {
    return [
        { x, y }, { x: x + tab.w, y }, { x: x + tab.w, y: y + tab.h - tab.cut },
        { x: x + tab.w - tab.cut, y: y + tab.h }, { x, y: y + tab.h },
    ];
}

/** Actor glyph inside a rect: head, body, arms, legs. Also used for actor lifelines. */
export function stickFigureOps(r, style, id = undefined) {
    const s = { stroke: style.stroke, lineWidth: style.lineWidth };
    const cx = r.x + r.w / 2;
    const headR = Math.min(r.w, r.h) * 0.22;
    const headCy = r.y + headR;
    const neckY = headCy + headR;
    const hipY = r.y + r.h * 0.66;
    const armY = neckY + (hipY - neckY) * 0.3;
    return [
        { op: 'ellipse', cx, cy: headCy, rx: headR, ry: headR, ...s, fill: style.fill, id, glyph: 'stickFigure' },
        { op: 'line', x1: cx, y1: neckY, x2: cx, y2: hipY, ...s },
        { op: 'line', x1: r.x, y1: armY, x2: r.x + r.w, y2: armY, ...s },
        { op: 'line', x1: cx, y1: hipY, x2: r.x + r.w * 0.1, y2: r.y + r.h, ...s },
        { op: 'line', x1: cx, y1: hipY, x2: r.x + r.w * 0.9, y2: r.y + r.h, ...s },
    ];
}

/** Submachine state marker ("spectacles") in the bottom-right corner. */
function spectaclesOps(r, style) {
    const s = { stroke: style.stroke, lineWidth: 1 };
    const y = r.y + r.h - 11;
    const x2 = r.x + r.w - 14;
    const x1 = x2 - 16;
    return [
        { op: 'ellipse', cx: x1, cy: y, rx: 5, ry: 3.5, ...s, fill: style.fill, glyph: 'spectacles' },
        { op: 'ellipse', cx: x2, cy: y, rx: 5, ry: 3.5, ...s, fill: style.fill },
        { op: 'line', x1: x1 + 5, y1: y, x2: x2 - 5, y2: y, ...s },
    ];
}

/** Component icon (a box with two small lugs) in the top-right corner. */
function componentIconOps(r, style) {
    const s = { stroke: style.stroke, fill: style.fill, lineWidth: 1 };
    const x = r.x + r.w - 20, y = r.y + 6;
    return [
        { op: 'rect', x: x + 3, y, w: 11, h: 12, ...s, glyph: 'componentIcon' },
        { op: 'rect', x, y: y + 2, w: 6, h: 3, ...s },
        { op: 'rect', x, y: y + 7, w: 6, h: 3, ...s },
    ];
}

/** Artifact icon (a page with a folded corner) in the top-right corner. */
function artifactIconOps(r, style) {
    const s = { stroke: style.stroke, lineWidth: 1 };
    const x = r.x + r.w - 16, y = r.y + 5;
    return [
        { op: 'polygon', points: [{ x, y }, { x: x + 7, y }, { x: x + 10, y: y + 3 }, { x: x + 10, y: y + 13 }, { x, y: y + 13 }], ...s, fill: style.fill, glyph: 'artifactIcon' },
        { op: 'polyline', points: [{ x: x + 7, y }, { x: x + 7, y: y + 3 }, { x: x + 10, y: y + 3 }], ...s },
    ];
}

/** Rake (a small fork) in the lower right corner: the action calls a behaviour that has its own activity. */
function rakeOps(r, style) {
    const s = { stroke: style.stroke, lineWidth: 1 };
    const x = r.x + r.w - 14, y = r.y + r.h - 15;
    return [
        { op: 'line', x1: x, y1: y, x2: x, y2: y + 10, ...s, glyph: 'rake' },
        { op: 'line', x1: x - 5, y1: y + 4, x2: x + 5, y2: y + 4, ...s },
        { op: 'line', x1: x - 5, y1: y + 4, x2: x - 5, y2: y + 10, ...s },
        { op: 'line', x1: x + 5, y1: y + 4, x2: x + 5, y2: y + 10, ...s },
    ];
}

function iconOps(icon, r, style) {
    if (icon === 'componentIcon') return componentIconOps(r, style);
    if (icon === 'artifactIcon') return artifactIconOps(r, style);
    if (icon === 'rake') return rakeOps(r, style);
    return [];
}

/** Provided interfaces as lollipops, required ones as sockets, each with its name. */
function interfaceOps(list, style) {
    const s = { stroke: style.stroke, lineWidth: style.lineWidth };
    const ops = [];
    for (const i of list || []) {
        ops.push({ op: 'line', ...i.stick, ...s });
        if (i.kind === 'provided') ops.push({ op: 'ellipse', cx: i.center.x, cy: i.center.y, rx: i.r, ry: i.r, ...s, fill: style.fill, glyph: 'ball', interfaceName: i.name });
        else ops.push({ op: 'path', d: socketPath(i.r), x: i.center.x, y: i.center.y, rotate: i.angle, ...s, fill: null, join: 'round', glyph: 'socket', interfaceName: i.name });
        ops.push({ op: 'text', x: i.label.x, y: i.label.y, text: i.label.text, font: i.label.font, color: style.text, align: i.label.align, baseline: 'top', underline: false });
    }
    return ops;
}

export function emitCompartmentBox(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const ops = [];
    if (content.rounded) ops.push({ op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: content.radius, ...p, id: node.id });
    else ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...p, id: node.id });
    content.compartments.forEach((c, i) => {
        if (i > 0) ops.push({ op: 'line', x1: r.x, y1: r.y + c.top, x2: r.x + r.w, y2: r.y + c.top, stroke: p.stroke, lineWidth: p.lineWidth });
        for (const line of c.lines) ops.push(textOp(line, r, content.padding, style.text));
    });
    if (content.submachine) ops.push(...spectaclesOps(r, style));
    if (content.icon) ops.push(...iconOps(content.icon, r, style));
    if (content.template) {
        const t = content.template;
        const box = { x: r.x + t.x, y: r.y + t.y, w: t.w, h: t.h };
        ops.push({ op: 'rect', ...box, stroke: p.stroke, fill: p.fill, lineWidth: 1, dash: [4, 3], templateBox: true });
        for (const line of t.lines) ops.push({ op: 'text', x: box.x + 5, y: box.y + line.y, text: line.text, font: line.font, color: style.text, align: 'left', baseline: 'top', underline: false });
    }
    ops.push(...interfaceOps(content.interfaces, style));
    return ops;
}

export function emitCompositeState(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const ops = [{ op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: content.radius, ...p, id: node.id }];
    ops.push({ op: 'line', x1: r.x, y1: r.y + content.headerH, x2: r.x + r.w, y2: r.y + content.headerH, stroke: p.stroke, lineWidth: p.lineWidth });
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    for (const s of content.separators) {
        ops.push({ op: 'line', x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, stroke: p.stroke, lineWidth: p.lineWidth, dash: content.separatorDash, regionSeparator: true });
    }
    for (const l of content.regionLabels) {
        ops.push({ op: 'text', x: l.x, y: l.y, text: l.text, font: l.font, color: style.text, align: l.align, baseline: 'top', underline: false, regionLabel: true });
    }
    if (content.submachine) ops.push(...spectaclesOps(r, style));
    return ops;
}

/** Class / component with internal structure: name header, then a free body for parts, ports and connectors. */
export function emitStructured(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const ops = [
        { op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...p, id: node.id, structured: true },
        { op: 'line', x1: r.x, y1: r.y + content.headerH, x2: r.x + r.w, y2: r.y + content.headerH, stroke: p.stroke, lineWidth: p.lineWidth },
    ];
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    if (content.icon) ops.push(...iconOps(content.icon, r, style));
    ops.push(...interfaceOps(content.interfaces, style));
    return ops;
}

export function emitNote(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const f = content.fold;
    const body = [
        { x: r.x, y: r.y }, { x: r.x + r.w - f, y: r.y }, { x: r.x + r.w, y: r.y + f },
        { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h },
    ];
    const ops = [
        { op: 'polygon', points: body, ...p, id: node.id },
        { op: 'polyline', points: [{ x: r.x + r.w - f, y: r.y }, { x: r.x + r.w - f, y: r.y + f }, { x: r.x + r.w, y: r.y + f }], stroke: p.stroke, lineWidth: p.lineWidth },
    ];
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    return ops;
}

export function emitSymbol(node) {
    const { rect: r, content, style } = node;
    const s = { stroke: style.stroke, lineWidth: style.lineWidth };
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = r.w / 2, ry = r.h / 2;
    const circle = (fill) => ({ op: 'ellipse', cx, cy, rx, ry, ...s, fill, id: node.id, glyph: content.symbol });
    const ops = [];
    switch (content.symbol) {
        case 'filledCircle':
            ops.push(circle(style.stroke));
            break;
        case 'hollowCircle':
        case 'ball':
            ops.push(circle(style.fill));
            break;
        case 'bullseye':
            ops.push(circle(style.fill));
            ops.push({ op: 'ellipse', cx, cy, rx: rx * 0.55, ry: ry * 0.55, stroke: style.stroke, fill: style.stroke, lineWidth: 1 });
            break;
        case 'circleCross': {
            const k = Math.SQRT1_2;
            ops.push(circle(style.fill));
            ops.push({ op: 'line', x1: cx - rx * k, y1: cy - ry * k, x2: cx + rx * k, y2: cy + ry * k, ...s });
            ops.push({ op: 'line', x1: cx - rx * k, y1: cy + ry * k, x2: cx + rx * k, y2: cy - ry * k, ...s });
            break;
        }
        case 'circleText':
            ops.push(circle(style.fill));
            ops.push({ op: 'text', x: cx, y: cy - content.textLineHeight / 2, text: content.text, font: content.textFont, color: style.text, align: 'center', baseline: 'top', underline: false });
            break;
        case 'cross':
            ops.push({ op: 'line', x1: r.x, y1: r.y, x2: r.x + r.w, y2: r.y + r.h, ...s, id: node.id, glyph: 'cross' });
            ops.push({ op: 'line', x1: r.x, y1: r.y + r.h, x2: r.x + r.w, y2: r.y, ...s });
            break;
        case 'diamond':
            ops.push({ op: 'polygon', points: [{ x: cx, y: r.y }, { x: r.x + r.w, y: cy }, { x: cx, y: r.y + r.h }, { x: r.x, y: cy }], ...s, fill: style.fill, id: node.id, glyph: 'diamond' });
            break;
        case 'bar':
            ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...s, fill: style.stroke, id: node.id, glyph: 'bar' });
            break;
        case 'hourglass':
            ops.push({ op: 'polygon', points: [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x, y: r.y + r.h }, { x: r.x + r.w, y: r.y + r.h }], ...s, fill: style.fill, id: node.id, glyph: 'hourglass' });
            break;
        case 'stickFigure':
            ops.push(...stickFigureOps(r, style, node.id));
            break;
        case 'square':
            ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...s, fill: style.fill, id: node.id, glyph: node.spec?.glyph || 'port' });
            break;
        case 'expansionNode': {
            // a row of cells (a column when the node is taller than wide)
            const cells = content.cells || 4;
            const across = r.w >= r.h;
            ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...s, fill: style.fill, id: node.id, glyph: 'expansionNode' });
            for (let i = 1; i < cells; i += 1) {
                if (across) ops.push({ op: 'line', x1: r.x + (r.w * i) / cells, y1: r.y, x2: r.x + (r.w * i) / cells, y2: r.y + r.h, ...s, expansionCell: true });
                else ops.push({ op: 'line', x1: r.x, y1: r.y + (r.h * i) / cells, x2: r.x + r.w, y2: r.y + (r.h * i) / cells, ...s, expansionCell: true });
            }
            break;
        }
        default:
            ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...s, fill: style.fill, id: node.id });
    }
    if (content.label) {
        for (const l of content.label.lines) {
            ops.push({ op: 'text', x: r.x + l.x, y: r.y + l.y, text: l.text, font: l.font, color: style.text, align: l.align, baseline: 'top', underline: false, externalLabel: true });
        }
    }
    return ops;
}

export function emitContainer(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const outline = content.radius ? { op: 'roundRect', radius: content.radius } : { op: 'rect' };
    const ops = [{ ...outline, x: r.x, y: r.y, w: r.w, h: r.h, ...p, ...(content.dash ? { dash: content.dash } : {}), id: node.id, container: true }];
    if (content.band) {
        if (content.horizontal) ops.push({ op: 'line', x1: r.x + content.headerW, y1: r.y, x2: r.x + content.headerW, y2: r.y + r.h, stroke: p.stroke, lineWidth: p.lineWidth });
        else ops.push({ op: 'line', x1: r.x, y1: r.y + content.headerH, x2: r.x + r.w, y2: r.y + content.headerH, stroke: p.stroke, lineWidth: p.lineWidth });
    }
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    return ops;
}

/** Activity region: dashed rounded outline, not filled (what lies behind it — a partition — stays visible). */
export function emitRegionBox(node) {
    const { rect: r, content, style } = node;
    const ops = [{
        op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: content.radius, stroke: style.stroke, fill: null, lineWidth: style.lineWidth,
        dash: content.dash, id: node.id, region: node.kind,
    }];
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    return ops;
}

/** Package: a tab on the top-left of the body. */
export function emitPackage(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const ops = [
        { op: 'rect', x: r.x, y: r.y, w: content.tabW, h: content.tabH, ...p, glyph: 'packageTab' },
        { op: 'rect', x: r.x, y: r.y + content.tabH, w: r.w, h: r.h - content.tabH, ...p, id: node.id },
    ];
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    return ops;
}

/** Deployment node: front face plus top and right faces offset by the depth. */
export function emitNode3d(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const d = content.depth;
    const ops = [
        { op: 'polygon', points: [{ x: r.x, y: r.y + d }, { x: r.x + d, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w - d, y: r.y + d }], ...p, glyph: 'node3d' },
        { op: 'polygon', points: [{ x: r.x + r.w - d, y: r.y + d }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h - d }, { x: r.x + r.w - d, y: r.y + r.h }], ...p },
        { op: 'rect', x: r.x, y: r.y + d, w: r.w - d, h: r.h - d, ...p, id: node.id },
    ];
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    return ops;
}

export function emitUseCase(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = r.w / 2, ry = r.h / 2;
    const ops = [{ op: 'ellipse', cx, cy, rx, ry, ...p, id: node.id }];
    const y = r.y + content.separatorY;
    const half = rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2));
    ops.push({ op: 'line', x1: cx - half, y1: y, x2: cx + half, y2: y, stroke: p.stroke, lineWidth: p.lineWidth, extensionSeparator: true });
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    return ops;
}

/** Collaboration: dashed ellipse with the name above a dashed chord. */
export function emitCollaboration(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = r.w / 2, ry = r.h / 2;
    const ops = [{ op: 'ellipse', cx, cy, rx, ry, ...p, dash: content.dash, id: node.id, glyph: 'collaboration' }];
    const y = r.y + content.separatorY;
    const half = rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2));
    ops.push({ op: 'line', x1: cx - half, y1: y, x2: cx + half, y2: y, stroke: p.stroke, lineWidth: p.lineWidth, dash: content.dash });
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    return ops;
}

/** Interaction use / inline interaction as a node: frame, pentagon tab with "ref" or "sd", centred name. */
export function emitFrameBox(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const ops = [
        { op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...p, id: node.id },
        { op: 'polygon', points: tabPoints(r.x, r.y, content.tab), ...p, glyph: 'pentagonTab' },
        { op: 'text', x: r.x + content.tab.padding, y: r.y + 3, text: content.tab.text, font: content.tab.font, color: style.text, align: 'left', baseline: 'top', underline: false, frameTab: true },
    ];
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    return ops;
}

export function emitLabelBox(node) {
    const { rect: r, content, style, shape } = node;
    const p = paint(node);
    const ops = [];
    switch (shape) {
        case 'ellipse':
            ops.push({ op: 'ellipse', cx: r.x + r.w / 2, cy: r.y + r.h / 2, rx: r.w / 2, ry: r.h / 2, ...p, id: node.id });
            break;
        case 'roundRect':
            ops.push({ op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: node.spec.radius ?? 10, ...p, id: node.id });
            break;
        case 'convexPentagon':
            ops.push({ op: 'polygon', points: pentagonPoints(r, content.notch, true), ...p, id: node.id, glyph: 'convexPentagon' });
            break;
        case 'concavePentagon':
            ops.push({ op: 'polygon', points: pentagonPoints(r, content.notch, false), ...p, id: node.id, glyph: 'concavePentagon' });
            break;
        default:
            ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...p, id: node.id });
    }
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    if (content.icon) ops.push(...iconOps(content.icon, r, style));
    return ops;
}

/** A user-defined shape: the steps of its definition, then the element's name (inside or below). */
export function emitCustom(node) {
    const { rect: r, content, style } = node;
    const ops = content.definition
        ? shapeOps(content.definition, r, style)
        : [{ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, stroke: style.stroke, fill: null, lineWidth: 1, dash: [4, 3], missingShape: true }];
    if (content.dashed) for (const op of ops) if (op.op !== 'text') op.dash = [5, 3];
    if (ops.length) ops[0] = { ...ops[0], id: node.id, glyph: 'custom', shape: node.element.shape ?? null };
    // marks on a solid shape are filled with the colour of the lines, the lines in them take the colour of the ground
    const marked = content.solid ? { ...style, mark: style.stroke, markLine: style.fill } : { ...style, mark: style.fill, markLine: style.stroke };
    for (const mark of content.marks || []) ops.push(...shapeOps(mark.definition, { x: r.x + mark.x, y: r.y + mark.y, w: mark.w, h: mark.h }, marked));
    for (const line of content.lines) ops.push(textOp(line, r, content.padding, style.text));
    if (content.label) {
        for (const l of content.label.lines) {
            ops.push({ op: 'text', x: r.x + l.x, y: r.y + l.y, text: l.text, font: l.font, color: style.text, align: l.align, baseline: 'top', underline: false, externalLabel: true });
        }
    }
    return ops;
}

/** Entity (ER): a box with the name in its header and one row per attribute, the cells of a column under each other. */
export function emitEntityTable(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const ops = [];
    if (content.rounded) ops.push({ op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: content.radius, ...p, id: node.id });
    else ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...p, id: node.id });
    for (const line of content.header.lines) ops.push(textOp(line, r, content.padding, style.text));
    if (content.rows.length) ops.push({ op: 'line', x1: r.x, y1: r.y + content.header.height, x2: r.x + r.w, y2: r.y + content.header.height, stroke: p.stroke, lineWidth: p.lineWidth });
    for (const row of content.rows) {
        for (const cell of row.cells) {
            ops.push({ op: 'text', x: r.x + cell.x, y: r.y + row.y, text: cell.text, font: cell.font, color: style.text, align: 'left', baseline: 'top', underline: false, column: cell.key });
        }
    }
    return ops;
}

/**
 * Entity in Chen notation: the lines to its attributes, the rectangle (double for a weak entity) with the name, then
 * each attribute as an ellipse — dashed when derived, double when it has several values, its name underlined when it
 * is a key (a dashed underline for the partial key of a weak entity).
 */
export function emitChenEntity(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const line = { stroke: p.stroke, lineWidth: p.lineWidth };
    const ops = [];
    for (const s of content.satellites) ops.push({ op: 'line', x1: r.x + s.spoke.x1, y1: r.y + s.spoke.y1, x2: r.x + s.spoke.x2, y2: r.y + s.spoke.y2, ...line, attributeLine: node.id });
    ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...p, id: node.id });
    if (content.double) {
        const g = content.doubleGap;
        ops.push({ op: 'rect', x: r.x + g, y: r.y + g, w: r.w - g * 2, h: r.h - g * 2, ...line, fill: null, weakEntity: node.id });
    }
    for (const text of content.lines) ops.push(textOp(text, r, content.padding, style.text));
    for (const s of content.satellites) {
        const cx = r.x + s.cx;
        const cy = r.y + s.cy;
        ops.push({ op: 'ellipse', cx, cy, rx: s.rx, ry: s.ry, ...p, ...(s.dashed ? { dash: [5, 3] } : {}), attribute: s.name, attributeOf: node.id });
        if (s.double) ops.push({ op: 'ellipse', cx, cy, rx: s.rx - content.satelliteGap, ry: s.ry - content.satelliteGap, ...line, fill: null, manyValued: s.name });
        ops.push({ op: 'text', x: cx, y: r.y + s.textY, text: s.text, font: s.font, color: style.text, align: 'center', baseline: 'top', underline: false, attributeName: node.id });
        if (s.underline) {
            ops.push({ op: 'line', x1: cx - s.tw / 2, y1: r.y + s.underlineY, x2: cx + s.tw / 2, y2: r.y + s.underlineY, stroke: style.text, lineWidth: 1, ...(s.underline === 'dashed' ? { dash: [3, 2] } : {}), keyUnderline: s.underline });
        }
    }
    return ops;
}

/**
 * Row of a Gantt chart. task: a bar, the part that is done filled in. summary: a bracket over what is under it.
 * milestone: a diamond. Who it is assigned to is written behind it.
 */
export function emitGanttBar(node) {
    const { rect: r, content: c, style } = node;
    const line = { stroke: style.stroke, lineWidth: style.lineWidth };
    const ops = [];
    if (c.variant === 'milestone') {
        const cx = r.x + r.w / 2;
        const cy = r.y + r.h / 2;
        ops.push({ op: 'polygon', points: [{ x: cx, y: r.y }, { x: r.x + r.w, y: cy }, { x: cx, y: r.y + r.h }, { x: r.x, y: cy }], ...line, fill: style.stroke, id: node.id, gantt: 'milestone' });
    } else if (c.variant === 'summary') {
        const t = Math.min(r.h / 2, 7);
        ops.push({ op: 'polygon', points: [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x + r.w - t, y: r.y + t }, { x: r.x + t, y: r.y + t }, { x: r.x, y: r.y + r.h }], ...line, fill: style.stroke, id: node.id, gantt: 'summary' });
    } else {
        ops.push({ op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: Math.min(c.radius, r.w / 2), ...line, fill: c.fill, id: node.id, gantt: 'bar' });
        if (c.progress > 0) ops.push({ op: 'roundRect', x: r.x, y: r.y, w: Math.max(1, r.w * c.progress), h: r.h, radius: Math.min(c.radius, (r.w * c.progress) / 2), stroke: null, fill: c.done, lineWidth: 0, gantt: 'done' });
        if (c.progress > 0) ops.push({ op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: Math.min(c.radius, r.w / 2), ...line, fill: null, gantt: 'outline' });
    }
    if (c.side) ops.push({ op: 'text', x: r.x + r.w + 14, y: r.y + (r.h - c.side.lh) / 2, text: c.side.text, font: c.side.font, color: style.text, align: 'left', baseline: 'top', underline: false, gantt: 'assignee' });
    return ops;
}

/** The outline of a gate body in a box of w × h, as path data. */
export function gateBodyPath(body, w, h, bulge) {
    if (body === 'triangle') return `M 0 0 L ${w} ${h / 2} L 0 ${h} Z`;
    if (body === 'or' || body === 'xor') return `M 0 0 Q ${w * 0.55} 0 ${w} ${h / 2} Q ${w * 0.55} ${h} 0 ${h} Q ${bulge * 2} ${h / 2} 0 0 Z`;
    return `M 0 0 H ${w - h / 2} A ${h / 2} ${h / 2} 0 0 1 ${w - h / 2} ${h} H 0 Z`;
}

/** Gate of a logic circuit: the short lines of its pins, the body, the circle of a negating gate, its name below. */
export function emitLogicGate(node) {
    const { rect: r, content: c, style } = node;
    const p = paint(node);
    const line = { stroke: p.stroke, lineWidth: p.lineWidth };
    const ops = [];
    for (const pin of c.inputs) ops.push({ op: 'line', x1: r.x + pin.x, y1: r.y + pin.y, x2: r.x + pin.to, y2: r.y + pin.y, ...line, pin: pin.name });
    ops.push({ op: 'line', x1: r.x + c.output.from, y1: r.y + c.output.y, x2: r.x + c.output.x, y2: r.y + c.output.y, ...line, pin: c.output.name });
    ops.push({ op: 'path', d: gateBodyPath(c.body, r.w, r.h, c.bulge), x: r.x, y: r.y, ...p, join: 'round', id: node.id, gate: c.body });
    if (c.body === 'xor') ops.push({ op: 'path', d: `M ${-c.gap} 0 Q ${c.bulge * 2 - c.gap} ${r.h / 2} ${-c.gap} ${r.h}`, x: r.x, y: r.y, ...line, fill: null, join: 'round', gateBack: true });
    if (c.bubble) ops.push({ op: 'ellipse', cx: r.x + r.w + c.bubble, cy: r.y + r.h / 2, rx: c.bubble, ry: c.bubble, ...p, negation: true });
    for (const text of c.label?.lines || []) ops.push({ op: 'text', x: r.x + text.x, y: r.y + text.y, text: text.text, font: text.font, color: style.text, align: 'center', baseline: 'top', underline: false });
    return ops;
}

/** Terminal of a logic circuit: a tag with one pointed end. */
export function emitLogicTerminal(node) {
    const { rect: r, content: c, style } = node;
    const p = paint(node);
    const { w, h } = r;
    const points = c.out
        ? [{ x: 0, y: 0 }, { x: w - c.tip, y: 0 }, { x: w, y: h / 2 }, { x: w - c.tip, y: h }, { x: 0, y: h }]
        : [{ x: c.tip, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: c.tip, y: h }, { x: 0, y: h / 2 }];
    const ops = [{ op: 'polygon', points: points.map((q) => ({ x: r.x + q.x, y: r.y + q.y })), ...p, id: node.id, terminal: c.out ? 'input' : 'output' }];
    for (const text of c.lines) ops.push(textOp(text, r, 0, style.text));
    return ops;
}

/** Flip-flop or block of a logic circuit: the box, its name, the pins with their names, clock triangles and negation bars. */
export function emitLogicBlock(node) {
    const { rect: r, content: c, style } = node;
    const p = paint(node);
    const line = { stroke: p.stroke, lineWidth: p.lineWidth };
    const ops = [];
    for (const pin of [...c.inputs, ...c.outputs]) {
        const edge = pin.side === 'in' ? r.x : r.x + r.w;
        ops.push({ op: 'line', x1: r.x + pin.x, y1: r.y + pin.y, x2: edge, y2: r.y + pin.y, ...line, pin: pin.name });
    }
    ops.push({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...p, id: node.id });
    if (c.title) ops.push(textOp(c.title, r, 0, style.text));
    for (const pin of [...c.inputs, ...c.outputs]) {
        const y = r.y + pin.y;
        const inside = pin.side === 'in';
        const mark = pin.clock ? 9 : 0;
        if (pin.clock) ops.push({ op: 'polyline', points: [{ x: r.x, y: y - 5 }, { x: r.x + 7, y }, { x: r.x, y: y + 5 }], ...line, clock: pin.name });
        const x = inside ? r.x + 5 + mark : r.x + r.w - 5;
        ops.push({ op: 'text', x, y: y - c.lh / 2, text: pin.label, font: c.font, color: style.text, align: inside ? 'left' : 'right', baseline: 'top', underline: false, pinLabel: pin.name });
        if (pin.negated) ops.push({ op: 'line', x1: inside ? x : x - pin.tw, y1: y - c.lh / 2, x2: inside ? x + pin.tw : x, y2: y - c.lh / 2, stroke: style.text, lineWidth: 1, negated: pin.name });
    }
    return ops;
}

/** Card: a box (rounded or not, dashed or not) with its lines of text. */
export function emitCard(node) {
    const { rect: r, content, style } = node;
    const p = paint(node);
    const dash = content.dashed ? { dash: [6, 4] } : {};
    const ops = [content.rounded
        ? { op: 'roundRect', x: r.x, y: r.y, w: r.w, h: r.h, radius: content.radius, ...p, ...dash, id: node.id }
        : { op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, ...p, ...dash, id: node.id }];
    for (const y of content.rules || []) ops.push({ op: 'line', x1: r.x, y1: r.y + y, x2: r.x + r.w, y2: r.y + y, stroke: p.stroke, lineWidth: p.lineWidth });
    for (const line of content.lines) ops.push({ ...textOp(line, r, content.padding, style.text), ...(line.field ? { field: line.field } : {}) });
    return ops;
}

/** An item of a chart: its drawing comes with its place (layout/charts). The first step carries its id. */
function emitPart(node) {
    return node.content.ops.map((op, i) => (i === 0 ? { ...op, id: node.id } : op));
}

export function emitNode(node) {
    switch (node.content.kind) {
        case 'part': return emitPart(node);
        case 'card': return emitCard(node);
        case 'ganttBar': return emitGanttBar(node);
        case 'logicGate': return emitLogicGate(node);
        case 'logicTerminal': return emitLogicTerminal(node);
        case 'logicBlock': return emitLogicBlock(node);
        case 'chenEntity': return emitChenEntity(node);
        case 'entityTable': return emitEntityTable(node);
        case 'custom': return emitCustom(node);
        case 'compartmentBox': return emitCompartmentBox(node);
        case 'compositeState': return emitCompositeState(node);
        case 'structured': return emitStructured(node);
        case 'note': return emitNote(node);
        case 'symbol': return emitSymbol(node);
        case 'container': return emitContainer(node);
        case 'package': return emitPackage(node);
        case 'node3d': return emitNode3d(node);
        case 'usecase': return emitUseCase(node);
        case 'collaboration': return emitCollaboration(node);
        case 'frameBox': return emitFrameBox(node);
        case 'regionBox': return emitRegionBox(node);
        default: return emitLabelBox(node);
    }
}
