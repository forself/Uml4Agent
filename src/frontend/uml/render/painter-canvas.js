/**
 * painter-canvas.js — paints a RenderPlan onto a CanvasRenderingContext2D.
 * The only module in the engine that talks to a canvas context. Colours are resolved by the caller
 * (token name → CSS colour) so theme switching and export stay outside the engine.
 */
const pathCache = new Map();

export function fontString(f, family) {
    return `${f.italic ? 'italic ' : ''}${f.bold ? 'bold ' : ''}${f.size}px ${family}`;
}

/** Every colour reference used by a plan (so the caller can resolve them once per paint). */
export function collectTokens(plan) {
    const tokens = new Set();
    for (const op of plan.ops) {
        for (const key of ['stroke', 'fill', 'color']) {
            const v = op[key];
            if (typeof v === 'string' && v.startsWith('--')) tokens.add(v);
        }
    }
    if (plan.style?.background) tokens.add(plan.style.background);
    return tokens;
}

function pathFor(d) {
    let p = pathCache.get(d);
    if (!p) { p = new Path2D(d); pathCache.set(d, p); }
    return p;
}

function roundRectPath(ctx, x, y, w, h, radius) {
    const r = Math.min(radius, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
}

function strokeCurrent(ctx, op, color) {
    if (!op.stroke) return;
    ctx.strokeStyle = color(op.stroke);
    ctx.lineWidth = op.lineWidth ?? 1.5;
    ctx.setLineDash(op.dash && op.dash.length ? op.dash : []);
    ctx.lineJoin = op.join || 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.setLineDash([]);
}

/** Fill the current path — or the given one — in the colour of the op, as a wash of it when it names a fillAlpha. */
function fillCurrent(ctx, op, color, path = null) {
    if (!op.fill) return;
    ctx.fillStyle = color(op.fill);
    const alpha = ctx.globalAlpha;
    if (Number.isFinite(op.fillAlpha)) ctx.globalAlpha = alpha * Math.min(1, Math.max(0, op.fillAlpha));
    if (path) ctx.fill(path); else ctx.fill();
    ctx.globalAlpha = alpha;
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} plan   from buildRenderPlan
 * @param {object} env    { color: (tokenOrHex) => cssColor, fontFamily: string }
 */
export function paintPlan(ctx, plan, { color, fontFamily }) {
    for (const op of plan.ops) {
        switch (op.op) {
            case 'rect':
                ctx.beginPath();
                ctx.rect(op.x, op.y, op.w, op.h);
                fillCurrent(ctx, op, color);
                strokeCurrent(ctx, op, color);
                break;
            case 'roundRect':
                roundRectPath(ctx, op.x, op.y, op.w, op.h, op.radius ?? 10);
                fillCurrent(ctx, op, color);
                strokeCurrent(ctx, op, color);
                break;
            case 'ellipse':
                ctx.beginPath();
                ctx.ellipse(op.cx, op.cy, op.rx, op.ry, 0, 0, Math.PI * 2);
                fillCurrent(ctx, op, color);
                strokeCurrent(ctx, op, color);
                break;
            case 'line':
                ctx.beginPath();
                ctx.moveTo(op.x1, op.y1);
                ctx.lineTo(op.x2, op.y2);
                strokeCurrent(ctx, op, color);
                break;
            case 'polyline':
                if (op.points.length < 2) break;
                ctx.beginPath();
                ctx.moveTo(op.points[0].x, op.points[0].y);
                for (let i = 1; i < op.points.length; i += 1) ctx.lineTo(op.points[i].x, op.points[i].y);
                strokeCurrent(ctx, op, color);
                break;
            case 'polygon':
                if (op.points.length < 2) break;
                ctx.beginPath();
                ctx.moveTo(op.points[0].x, op.points[0].y);
                for (let i = 1; i < op.points.length; i += 1) ctx.lineTo(op.points[i].x, op.points[i].y);
                ctx.closePath();
                fillCurrent(ctx, op, color);
                strokeCurrent(ctx, op, color);
                break;
            case 'path': {
                const p = pathFor(op.d);
                if (op.sx !== undefined) {
                    // path data of a custom shape, stretched to its node: the outline is transformed, the pen is not,
                    // so a line stays as wide across as it is down
                    const matrix = new DOMMatrix().translateSelf(op.x, op.y).rotateSelf(((op.rotate || 0) * 180) / Math.PI).scaleSelf(op.sx, op.sy);
                    const shaped = new Path2D();
                    shaped.addPath(p, matrix);
                    fillCurrent(ctx, op, color, shaped);
                    if (op.stroke) {
                        ctx.strokeStyle = color(op.stroke);
                        ctx.lineWidth = op.lineWidth ?? 1.5;
                        ctx.setLineDash(op.dash && op.dash.length ? op.dash : []);
                        ctx.lineJoin = op.join || 'round';
                        ctx.lineCap = 'round';
                        ctx.stroke(shaped);
                        ctx.setLineDash([]);
                    }
                    break;
                }
                ctx.save();
                ctx.translate(op.x, op.y);
                ctx.rotate(op.rotate || 0);
                if (op.scale) ctx.scale(op.scale, op.scale);
                fillCurrent(ctx, op, color, p);
                if (op.stroke) {
                    ctx.strokeStyle = color(op.stroke);
                    ctx.lineWidth = op.lineWidth ?? 1.5;
                    ctx.setLineDash([]);
                    ctx.lineJoin = op.join || 'miter';
                    ctx.lineCap = 'round';
                    ctx.stroke(p);
                }
                ctx.restore();
                break;
            }
            case 'text': {
                if (op.rotate) {
                    ctx.save();
                    ctx.translate(op.x, op.y);
                    ctx.rotate(op.rotate);
                    paintPlan(ctx, { ops: [{ ...op, x: 0, y: 0, rotate: 0 }] }, { color, fontFamily });
                    ctx.restore();
                    break;
                }
                ctx.font = fontString(op.font, fontFamily);
                ctx.fillStyle = color(op.color);
                ctx.textAlign = op.align || 'left';
                ctx.textBaseline = op.baseline || 'top';
                ctx.fillText(op.text, op.x, op.y);
                if (op.underline) {
                    const w = ctx.measureText(op.text).width;
                    const x0 = op.align === 'center' ? op.x - w / 2 : op.align === 'right' ? op.x - w : op.x;
                    const y = op.y + op.font.size + 1;
                    ctx.beginPath();
                    ctx.moveTo(x0, y);
                    ctx.lineTo(x0 + w, y);
                    ctx.strokeStyle = color(op.color);
                    ctx.lineWidth = 1;
                    ctx.setLineDash([]);
                    ctx.stroke();
                }
                break;
            }
            default:
                break;
        }
    }
}
