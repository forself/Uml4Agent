/**
 * arrowheads.js — arrowhead ops from the notation table. Paths are defined with the tip at the origin pointing +x.
 */
export function headSpec(name, notation) {
    return notation.arrowheads?.[name] || notation.arrowheads?.none || { d: '', fill: 'none', lineInset: 0 };
}

export function headInset(name, notation) {
    return headSpec(name, notation).lineInset || 0;
}

/**
 * @param {string} name     arrowhead name (open, filledTriangle, hollowTriangle, hollowDiamond, filledDiamond, cross, filledCircle …)
 * @param {{x:number,y:number}} tip   where the tip sits (the node border)
 * @param {number} angle    direction of travel in radians (line → tip)
 */
export function arrowheadOp(name, tip, angle, { notation, style, lineWidth }) {
    const spec = headSpec(name, notation);
    if (!spec.d) return null;
    const fill = spec.fill === 'stroke' ? style.stroke : spec.fill === 'background' ? style.fill : null;
    return {
        op: 'path',
        d: spec.d,
        x: tip.x,
        y: tip.y,
        rotate: angle,
        stroke: style.stroke,
        fill,
        lineWidth,
        join: 'miter',
        head: name,
    };
}
