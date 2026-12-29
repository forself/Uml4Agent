/**
 * layout.js — document + diagram id → LayoutResult (resolved node rects, edge polylines, labels, frame, bounds).
 * Pure: needs an injected text measurer; never touches the DOM.
 */
import { createIndex, getDiagram, resolveStyle } from '../model/document.js';
import { layoutNodeContent, textRows } from './measure.js';
import { layoutSequence, alignGates } from './sequence-layout.js';
import { layoutTiming } from './timing-layout.js';
import { routePath, nodeBorderPoint } from './edge-router.js';
import { applyLineJumps } from './line-jumps.js';
import { placeLabels } from './label-place.js';
import { routeAround } from './auto-route.js';
import { layoutGantt, ganttLinkPath } from './gantt-layout.js';
import { layoutChart, hasChart } from './charts/index.js';
import { sidesFor, runsSideways } from './sides.js';
import { placeNames } from './name-places.js';
import { font } from './text.js';
import {
    unionRects, boundsOfPoints, expandRect, polylineMidpoint, pointAtLength, polylineLength, normalOffset, shortenPolyline, segmentAngle,
    rectCenter, slicePolyline, dedupePoints, pointOnRectSide, sideOfRect,
} from './geometry.js';
import { formatStereotypes, formatKeyword, formatTransitionLabel, formatGuard, formatSequencedMessage } from '../render/text-format.js';

const FRAME_PADDING = 24;
const FRAME_TAB_CUT = 8;
const LABEL_GAP = 6;
const END_LABEL_ALONG = 18;

function headInset(name, notation) {
    return notation.arrowheads?.[name]?.lineInset ?? 0;
}

/** Arrowheads for a relation: association ends depend on aggregation / navigability. */
export function resolveHeads(relation, spec, notation) {
    let sourceHead = spec.sourceHead || 'none';
    let targetHead = spec.targetHead || 'none';
    if (spec.heads === 'byRelation') {
        // a plain connector: its arrowheads are properties of the relation
        sourceHead = notation.arrowheads?.[relation.sourceHead] ? relation.sourceHead : 'none';
        targetHead = notation.arrowheads?.[relation.targetHead] ? relation.targetHead : 'none';
    }
    if (spec.heads === 'byCardinality') {
        // a relationship of an ER diagram: each end shows how many instances take part (notation.cardinalityHeads)
        const table = notation.cardinalityHeads || {};
        sourceHead = notation.arrowheads?.[table[relation.sourceCardinality]] ? table[relation.sourceCardinality] : 'none';
        targetHead = notation.arrowheads?.[table[relation.targetCardinality]] ? table[relation.targetCardinality] : 'none';
    }
    // an end that follows a property of the relation: { property, <value>: arrowhead }, written like lineBy
    if (spec.sourceHeadBy) sourceHead = spec.sourceHeadBy[String(relation[spec.sourceHeadBy.property])] || sourceHead;
    if (spec.targetHeadBy) targetHead = spec.targetHeadBy[String(relation[spec.targetHeadBy.property])] || targetHead;
    if (relation.kind === 'association') {
        const s = relation.sourceEnd || {};
        const t = relation.targetEnd || {};
        const agg = notation.aggregationHeads || {};
        const nav = notation.navigabilityHeads || {};
        sourceHead = agg[s.aggregation || 'none'] || 'none';
        if (sourceHead === 'none' && s.navigable === true) sourceHead = nav.true || 'open';
        if (sourceHead === 'none' && s.navigable === false) sourceHead = nav.false || 'cross';
        targetHead = agg[t.aggregation || 'none'] || 'none';
        if (targetHead === 'none') targetHead = nav[String(t.navigable ?? null)] || 'none';
    }
    if (sourceHead === 'byAggregation' || sourceHead === 'byNavigability') sourceHead = 'none';
    if (targetHead === 'byAggregation' || targetHead === 'byNavigability') targetHead = 'none';
    // spec.bothWaysBy names a yes / no property: when it is set, the arrowhead is at both ends
    if (spec.bothWaysBy && relation[spec.bothWaysBy]) sourceHead = targetHead;
    return { sourceHead, targetHead };
}

const OUTWARD = { right: { x: 1, y: 0 }, left: { x: -1, y: 0 }, bottom: { x: 0, y: 1 }, top: { x: 0, y: -1 } };

/**
 * Where a wire meets a part: the pin (without one: the middle of `side`), the side of the part it is on — null for a
 * pin inside it (a dot where wires join), which a wire leaves to any side — and the box to go round: the body with its
 * pin line, so that a path begins at the tip.
 */
function wireEnd(node, name, side) {
    const at = node.pins?.[name];
    if (!at) return { at: pointOnRectSide(node.rect, side), side, box: node.rect };
    const on = sideOfRect(node.rect, at);
    const tip = { x: at.x, y: at.y, w: 0, h: 0 };
    return { at, side: on, box: on ? unionRects([node.rect, tip]) : tip };
}

/** The way out of a box at a pin, as the router wants it: { side, t }; null = any side. */
function exitAt({ at, side, box }) {
    if (!side) return null;
    const t = side === 'left' || side === 'right' ? (at.y - box.y) / (box.h || 1) : (at.x - box.x) / (box.w || 1);
    return { side, t: Math.min(1, Math.max(0, t)) };
}

/** Whether a straight line joins two ends the way their pins point: out of the one and into the other. */
function inLine(from, to) {
    const dx = to.at.x - from.at.x, dy = to.at.y - from.at.y;
    if (Math.min(Math.abs(dx), Math.abs(dy)) >= 0.5) return false;
    const along = (side, sign) => !side || (OUTWARD[side].x * dx + OUTWARD[side].y * dy) * sign >= Math.max(Math.abs(dx), Math.abs(dy));
    return along(from.side, 1) && along(to.side, -1);
}

/** How far two right-angled paths run on top of each other (or so close that they look like one line). */
function runTogether(a, b) {
    let length = 0;
    for (let i = 1; i < a.length; i += 1) {
        for (let j = 1; j < b.length; j += 1) {
            for (const [across, along] of [['x', 'y'], ['y', 'x']]) {
                const [p, q, r, s] = [a[i - 1], a[i], b[j - 1], b[j]];
                if (Math.max(Math.abs(p[across] - q[across]), Math.abs(r[across] - s[across])) > 0.5 || Math.abs(p[across] - r[across]) >= 3) continue;
                length += Math.max(0, Math.min(Math.max(p[along], q[along]), Math.max(r[along], s[along])) - Math.max(Math.min(p[along], q[along]), Math.min(r[along], s[along])));
            }
        }
    }
    return length;
}

/**
 * The path of a wire: from the pin of its source to the pin of its target, at right angles and round the other parts
 * (the router of auto-route.js, leaving and entering the way the pins point: in a logic circuit out of the right of a
 * part and into the left of the next). Where that finds no way: across, up or down, across — or, when the target lies
 * behind the source, out, round below both parts and in from the front. Waypoints set by hand are simply passed through.
 * @param {Function} [obstacles] () → the rectangles of the parts near the two ends
 * @param {number} [track] the number of the pin the wire starts at, among those of the diagram
 * @param {Function} [strangers] (box) → the paths laid before, in that box, of wires this one is not joined to
 */
export function wirePath(view, relation, sourceNode, targetNode, spec = {}, obstacles = null, track = 0, strangers = null) {
    const from = wireEnd(sourceNode, relation.sourcePin, 'right');
    const to = wireEnd(targetNode, relation.targetPin, 'left');
    const [start, end] = [from.at, to.at];
    const waypoints = Array.isArray(view.waypoints) ? view.waypoints.map((p) => ({ x: p.x, y: p.y })) : [];
    if (waypoints.length) return dedupePoints([start, ...waypoints, end]);
    const lead = spec.lead ?? 12;
    const gap = spec.trackGap ?? 5, tracks = spec.tracks ?? 5;
    const around = obstacles ? obstacles() : [];
    // between terminals (`undirected`) a straight line that runs through another part would look joined to it
    const blocked = spec.undirected && around.some((r) => rectsOverlap(r, boundsOfPoints([start, end])));
    if (inLine(from, to) && !blocked) return [start, end];
    // the names of the two parts stand beside their leads: they are gone round too, but closely, whatever the margin is
    const names = spec.undirected ? [sourceNode, targetNode].map((node) => node.labelBounds).filter(Boolean) : [];
    const find = (margin) => {
        const found = routeAround({
            source: from.box, target: to.box, obstacles: [...around, ...names.map((r) => expandRect(r, 4 - margin))], margin, sourceExit: exitAt(from), targetExit: exitAt(to),
        });
        return found && found.length >= 2 ? dedupePoints([start, ...found.slice(1, -1), end]) : null;
    };
    if (spec.undirected) {
        // Parts are placed closely, pin by pin: half the margin may save bends. Wider ones are tried while the way runs on a
        // wire this one is not joined to, for the two would look joined
        let best = null;
        for (const margin of [lead, lead / 2, ...Array.from({ length: tracks - 1 }, (_, i) => lead + gap * (i + 1))]) {
            const path = find(margin);
            const along = path && strangers ? strangers(boundsOfPoints(path)).reduce((sum, other) => sum + runTogether(path, other), 0) : 0;
            if (path && (!best || along < best.along || (along === best.along && path.length < best.path.length))) best = { path, along };
            if (best && !best.along && (best.path.length <= 4 || margin !== lead)) break;
        }
        const path = best?.path || find(2);
        if (path) return path;
        const out = ({ at, side }) => ({ x: at.x + (OUTWARD[side]?.x ?? 0) * lead, y: at.y + (OUTWARD[side]?.y ?? 0) * lead });
        const [a, b] = [out(from), out(to)];
        return dedupePoints([start, a, OUTWARD[from.side]?.y ? { x: a.x, y: b.y } : { x: b.x, y: a.y }, b, end]);
    }
    // the path keeps a margin from everything; the wires of different pins keep different margins (tracks), so two of
    // them seldom run on top of each other and look joined where they are not
    const path = find(lead + gap * (track % tracks));
    if (path) return path;
    if (end.x >= start.x + lead * 2) {
        const mx = (start.x + end.x) / 2;
        return [start, { x: mx, y: start.y }, { x: mx, y: end.y }, end];
    }
    const below = Math.max(sourceNode.rect.y + sourceNode.rect.h, targetNode.rect.y + targetNode.rect.h) + (spec.detour ?? 24);
    return [start, { x: start.x + lead, y: start.y }, { x: start.x + lead, y: below }, { x: end.x - lead, y: below }, { x: end.x - lead, y: end.y }, end];
}

/** Where two lines that start at the same point stop running together — a corner of one of them — or null. */
export function partingPoint(a, b) {
    const same = (p, q) => Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) < 0.5;
    if (a.length < 2 || b.length < 2 || !same(a[0], b[0])) return null;
    let i = 0;
    while (i + 1 < a.length && i + 1 < b.length && same(a[i + 1], b[i + 1])) i += 1;
    if (i + 1 >= a.length || i + 1 >= b.length) return null;
    const heading = (p, q) => `${Math.sign(Math.round(q.x - p.x))},${Math.sign(Math.round(q.y - p.y))}`;
    if (heading(a[i], a[i + 1]) !== heading(b[i], b[i + 1])) return a[i];
    const la = Math.hypot(a[i + 1].x - a[i].x, a[i + 1].y - a[i].y);
    const lb = Math.hypot(b[i + 1].x - b[i].x, b[i + 1].y - b[i].y);
    return la <= lb ? a[i + 1] : b[i + 1];
}

/**
 * Where the wires of one pin part: a dot at every point where two of them stop running together. In a logic circuit
 * they start at an output; wires between terminals (`undirected` in the legend) meet at either end.
 */
function markJunctions(edges) {
    const byPin = new Map();
    const add = (edge, id, pin, points) => { const key = `${id}|${pin}`; byPin.set(key, [...(byPin.get(key) || []), { edge, points }]); };
    for (const edge of edges) {
        if (!edge.spec?.pins || edge.points.length < 2) continue;
        add(edge, edge.relation.source, edge.relation.sourcePin, edge.points);
        if (edge.spec.undirected) add(edge, edge.relation.target, edge.relation.targetPin, [...edge.points].reverse());
    }
    for (const group of byPin.values()) {
        if (group.length < 2) continue;
        const dots = new Map();
        group.forEach((a, i) => group.slice(i + 1).forEach((b) => {
            const at = partingPoint(a.points, b.points);
            if (at) dots.set(`${Math.round(at.x)}|${Math.round(at.y)}`, { x: at.x, y: at.y });
        }));
        const { edge } = group[0];
        if (dots.size) edge.junctions = { points: [...(edge.junctions?.points || []), ...dots.values()], radius: edge.spec.junction ?? 3 };
    }
}

/** The notation entry of a relation kind: a diagram type may draw it its own way (notation.diagrams). */
export function relationSpecFor(kind, notation, diagramType = null) {
    return notation.diagrams?.[diagramType]?.relations?.[kind] || notation.relations[kind] || { line: 'solid' };
}

/** What Chen notation writes at the two ends of a relationship: 1 / N, and M at the source when both are many. */
export function chenRatios(relation, ratio = {}) {
    const many = (cardinality) => cardinality === 'oneOrMany' || cardinality === 'zeroOrMany';
    const both = many(relation.sourceCardinality) && many(relation.targetCardinality);
    const text = (cardinality, other) => (!cardinality ? '' : many(cardinality) ? (other ? ratio.manyOther || 'M' : ratio.many || 'N') : ratio.one || '1');
    return { source: text(relation.sourceCardinality, both), target: text(relation.targetCardinality, false) };
}

/**
 * The notation entry for a node: a diagram type may draw a kind its own way (notation.diagrams); honours the
 * view's alternate form; actor lifelines keep their stick figure.
 */
export function specFor(element, view, notation, diagramType = null) {
    let spec = notation.diagrams?.[diagramType]?.elements?.[element.kind] || notation.elements[element.kind] || { shape: 'rect' };
    if (view?.variant === 'alternate' && spec.alternate) spec = { ...spec, ...spec.alternate, isAlternate: true };
    if (element.kind === 'lifeline' && element.isActor) {
        spec = { ...spec, shape: 'stickFigure', size: notation.elements.actor?.size || { w: 36, h: 56 }, label: { position: 'below' } };
    }
    return spec;
}

/**
 * The colours the legend gives a kind (spec.style), and over them those for a yes / no property that is set
 * (spec.styleBy: { property: style }). They stand between the style of the document and the element's own.
 */
function legendStyle(element, spec) {
    return Object.assign({}, spec.style, ...Object.entries(spec.styleBy || {}).filter(([property]) => element[property]).map(([, own]) => own));
}

/**
 * How lines meet a drawing that has its name below, when its legend says lineEnds: "drawing". They aim at the middle of
 * the drawing (so the box reaches as far above it as the name does below, for the auto layout too) and end at the
 * drawing or, from below, at the name; without it they end at the box around both, short of a drawing whose name is wider.
 */
function aroundDrawing({ x, y, w, h }, name) {
    const foot = name.y + name.h;
    const below = foot - (y + h);
    const half = Math.max(w, name.w) / 2;
    const sides = [[x, y], [x + w, y], [x + w, name.y], [name.x + name.w, name.y], [name.x + name.w, foot], [name.x, foot], [name.x, name.y], [x, name.y]];
    const box = { x: x + w / 2 - half, y: y - below, w: half * 2, h: h + below * 2 };
    return { anchorRect: box, reserveBounds: box, outline: sides.map(([px, py]) => ({ x: px, y: py })) };
}

function label(text, f, measurer, center, align = 'center') {
    const w = measurer.width(text, f);
    const h = measurer.lineHeight(f);
    const x = center.x;
    return { text, font: f, x, y: center.y - h / 2, align, w, h, bounds: { x: align === 'center' ? x - w / 2 : align === 'right' ? x - w : x, y: center.y - h / 2, w, h } };
}

function offsetOf(view, key) {
    const o = view?.labels?.[key];
    return { dx: o?.dx ?? 0, dy: o?.dy ?? 0 };
}

function shifted(point, off) { return { x: point.x + off.dx, y: point.y + off.dy }; }

/** The notation table with the text form the document asks for: «entity» and -name, or <<entity>> and - name. */
function inTextForm(notation, form) {
    return form === 'typed' ? { ...notation, guillemets: { open: '<<', close: '>>' }, visibilityGap: ' ' } : notation;
}

/**
 * The triangle beside the name of an association that says which way the name is read. It points along the line —
 * right, left, up or down, whichever is nearest — and stands in front of the name when it points left, else behind it.
 */
function pointAlong(entry, angle, f) {
    const size = Math.round(f.size * 0.62);
    const room = size + 4;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const flat = Math.abs(cos) >= Math.abs(sin);
    const ahead = flat && cos < 0;
    const left = entry.bounds.x - (entry.align === 'center' ? room / 2 : 0);
    const cx = ahead ? left + size / 2 : left + entry.w + room - size / 2;
    const cy = entry.bounds.y + entry.h / 2;
    const u = flat ? { x: Math.sign(cos), y: 0 } : { x: 0, y: Math.sign(sin) };
    const at = (along, across) => ({ x: cx + u.x * along - u.y * across, y: cy + u.y * along + u.x * across });
    return {
        ...entry,
        x: entry.x + (ahead ? room : 0) - (entry.align === 'center' ? room / 2 : 0),
        bounds: { ...entry.bounds, x: left, w: entry.w + room },
        pointer: [at(size / 2, 0), at(-size / 2, size / 2), at(-size / 2, -size / 2)],
    };
}

/** Lines flatter than this (|cos| of their angle) carry their labels above; steeper ones carry them beside. */
const HORIZONTAL_COS = 0.9;

/**
 * For a line through `mid.point` at `mid.angle`: returns f(y, rowHeight) → the rightmost x the line reaches
 * within that row (left = the leftmost). Text that starts right of it cannot touch the line.
 */
function besideLine(mid, left = false) {
    const cos = Math.cos(mid.angle);
    const tan = Math.tan(mid.angle);
    const xAt = (y) => (Math.abs(cos) < 1e-6 ? mid.point.x : mid.point.x + (y - mid.point.y) / tan);
    return (cy, rowHeight) => Math[left ? 'min' : 'max'](xAt(cy - rowHeight / 2), xAt(cy + rowHeight / 2));
}

/**
 * Interrupting edge: the middle of the line becomes a lightning bolt (forward and to one side, back across the
 * line, forward again). Sizes come from notation.layout.activity.interruptingZigzag.
 */
export function zigzagPolyline(points, { along = 9, back = 3, across = 7 } = {}) {
    const total = polylineLength(points);
    if (total < along * 2 + 8) return points;
    const mid = pointAtLength(points, total / 2);
    const ux = Math.cos(mid.angle), uy = Math.sin(mid.angle);
    const at = (a, n) => ({ x: mid.point.x + a * ux - n * uy, y: mid.point.y + a * uy + n * ux });
    return [...slicePolyline(points, 0, total / 2 - along), at(back, across), at(-back, -across), ...slicePolyline(points, total / 2 + along, total)];
}

function rectsOverlap(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Build the text labels of an edge (centre stack + association end labels). The centre stack stands at `along` (0 … 1)
 * of the line, right of a steep one and above a flat one; other = on the other side of it.
 */
export function edgeLabels(edge, { notation, style, measurer, view, along: part = 0.5, other = false }) {
    const { relation, spec, points } = edge;
    const base = font(style.fontSize);
    const lh = measurer.lineHeight(base);
    const labels = [];
    if (points.length < 2) return labels;

    // centre stack (nearest the line first): name / guard / transition text, then keyword or stereotypes above it.
    // An association that is drawn with its own class box carries its name and stereotypes there, not on the line.
    const boxed = !!edge.classBox || !!edge.diamond;       // (Chen: the name is inside the diamond)
    const centre = [];
    if (relation.kind === 'transition') {
        const text = formatTransitionLabel(relation);
        if (text) centre.push({ key: 'name', text });
    } else if (spec.lines) {
        // a label that says more than the name (textRows), wrapped to spec.labelWidth: one block, which is moved as one
        for (const row of textRows(relation, spec.lines, { notation, measurer, base: style.fontSize, width: spec.labelWidth ?? 160 })) centre.unshift({ key: 'name', text: row.text, font: row.font });
    } else {
        if (relation.name && !boxed) centre.push({ key: 'name', text: relation.name });
        if (spec.labels?.includes('interfaceName') && relation.interfaceName) centre.push({ key: 'name', text: relation.interfaceName });
        if (spec.labels?.includes('guard') && relation.guard) centre.push({ key: 'guard', text: formatGuard(relation.guard) });
    }
    if (relation.kind === 'extend' && (relation.extensionPoint || relation.condition)) {
        const parts = [];
        if (relation.extensionPoint) parts.push(relation.extensionPoint);
        if (relation.condition) parts.push(`{${relation.condition}}`);
        centre.push({ key: 'name', text: parts.join(' ') });
    }
    const keyword = spec.keyword ? formatKeyword(spec.keyword, notation.guillemets) : formatStereotypes(relation.stereotypes, notation.guillemets);
    if (keyword && !boxed) centre.push({ key: 'stereotype', text: keyword });
    // association ends: role on one side, multiplicity on the other
    // … and what Chen notation writes at the ends of a relationship (1 / N / M) sits where a multiplicity would
    const ratio = spec.ratio ? chenRatios(relation, spec.ratio) : null;
    if (relation.kind === 'association' || relation.kind === 'communicationPath' || relation.kind === 'link' || ratio) {
        const ends = ratio ? [
            { end: ratio.source ? { multiplicity: ratio.source } : null, along: 0, prefix: 'source' },
            { end: ratio.target ? { multiplicity: ratio.target } : null, along: polylineLength(points), prefix: 'target' },
        ] : [
            { end: relation.sourceEnd, along: 0, prefix: 'source' },
            { end: relation.targetEnd, along: polylineLength(points), prefix: 'target' },
        ];
        for (const { end, along, prefix } of ends) {
            if (!end) continue;
            const atStart = prefix === 'source';
            const inset = headInset(atStart ? edge.sourceHead : edge.targetHead, notation);
            // the labels of an end belong to the segment that meets the node: on a route with a short last leg
            // (right-angled routes end in one) they stay on that leg instead of sliding round the corner into the node
            const leg = atStart ? Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y)
                : Math.hypot(points[points.length - 1].x - points[points.length - 2].x, points[points.length - 1].y - points[points.length - 2].y);
            const back = points.length > 2 ? Math.min(END_LABEL_ALONG + inset, Math.max(leg / 2, 4)) : END_LABEL_ALONG + inset;
            const dist = atStart ? along + back : along - back;
            const at = pointAtLength(points, Math.max(0, Math.min(polylineLength(points), dist)));
            const cos = Math.cos(at.angle);
            if (Math.abs(cos) <= 0.3) {
                // near-vertical line: role to the right, multiplicity to the left, never on top of the line
                if (end.role) {
                    const p = { x: at.point.x + LABEL_GAP, y: at.point.y };
                    labels.push({ key: `${prefix}Role`, ...label(end.role, base, measurer, shifted(p, offsetOf(view, `${prefix}Role`)), 'left') });
                }
                if (end.multiplicity) {
                    const p = { x: at.point.x - LABEL_GAP, y: at.point.y };
                    labels.push({ key: `${prefix}Multiplicity`, ...label(end.multiplicity, base, measurer, shifted(p, offsetOf(view, `${prefix}Multiplicity`)), 'right') });
                }
                continue;
            }
            // text runs away from the node: at the start it reads rightwards along the line, at the end leftwards
            const align = (atStart ? cos > 0 : cos < 0) ? 'left' : 'right';
            const above = cos >= 0 ? -1 : 1;   // normalOffset sign that means "above" for this travel direction
            if (end.role) {
                const p = normalOffset(at.point, at.angle, above * (LABEL_GAP + lh / 2));
                labels.push({ key: `${prefix}Role`, ...label(end.role, base, measurer, shifted(p, offsetOf(view, `${prefix}Role`)), align) });
            }
            if (end.multiplicity) {
                const p = normalOffset(at.point, at.angle, -above * (LABEL_GAP + lh / 2));
                labels.push({ key: `${prefix}Multiplicity`, ...label(end.multiplicity, base, measurer, shifted(p, offsetOf(view, `${prefix}Multiplicity`)), align) });
            }
        }
    }

    const endLabels = [...labels];
    const mid = pointAtLength(points, polylineLength(points) * part);
    const reading = relation.kind === 'association' && relation.nameDirection ? mid.angle + (relation.nameDirection === 'backward' ? Math.PI : 0) : null;
    const withPointer = (entry) => (reading !== null && entry.key === 'name' ? pointAlong(entry, reading, base) : entry);
    const clear = edge.connector ? edge.connector.socketRadius : (edge.clearance || 0);   // keep labels off the ball-and-socket symbol / lightning bolt
    if (Math.abs(Math.cos(mid.angle)) < HORIZONTAL_COS) {
        // slanted or vertical line: the stack sits to the right of the line, rows in screen space with the keyword
        // on top; each row starts where the line is at that height, so long text never crosses the line
        const texts = centre.filter((c) => c.key !== 'stereotype');
        const rows = [...centre.filter((c) => c.key === 'stereotype'), ...(spec.lines ? texts.reverse() : texts)];
        const n = rows.length;
        const beside = besideLine(mid, other);
        const level = (row) => mid.point.y + (row - (n - 1) / 2) * lh;
        // (the rows of one block begin under each other; left of the line they end under each other)
        const edgeOfBlock = spec.lines ? Math[other ? 'min' : 'max'](beside(level(0), lh), beside(level(n - 1), lh)) : null;
        rows.forEach((item, row) => {
            const cy = level(row);
            const x = edgeOfBlock ?? beside(cy, lh);
            const p = { x: other ? x - LABEL_GAP - clear : x + LABEL_GAP + clear, y: cy };
            labels.push(withPointer({ key: item.key, ...label(item.text, item.font || base, measurer, shifted(p, offsetOf(view, item.key)), other ? 'right' : 'left') }));
        });
        return labels;
    }
    // near-horizontal line: the stack sits straight above the midpoint. A gentle slope still lifts the line under the
    // ends of a wide label, so the stack is raised by that much; on short edges it also clears the end labels.
    const rise = (Math.max(0, ...centre.map((c) => measurer.width(c.text, c.font || base))) / 2) * Math.abs(Math.tan(mid.angle));
    let extra = 0;
    (other ? centre.reverse() : centre).forEach((item, i) => {
        let entry;
        for (let tries = 0; tries < 4; tries += 1) {
            const away = LABEL_GAP + clear + rise + lh / 2 + (i + extra) * lh;
            const p = { x: mid.point.x, y: other ? mid.point.y + away : mid.point.y - away };
            entry = withPointer({ key: item.key, ...label(item.text, item.font || base, measurer, shifted(p, offsetOf(view, item.key))) });
            if (!endLabels.some((e) => rectsOverlap(e.bounds, entry.bounds))) break;
            extra += 1;
        }
        labels.push(entry);
    });
    return labels;
}

const CLASS_BOX_GAP = 36;

/** Whether an association has members of its own, which makes it an association class. */
export function isAssociationClass(relation) {
    return relation?.kind === 'association' && ((relation.attributes || []).length > 0 || (relation.operations || []).length > 0);
}

/**
 * The class box of an association that has attributes or operations of its own: laid out like a class (name and
 * stereotypes, attributes, operations), hung off the middle of the line — below a flat line, beside a steep one —
 * and moved by view.labels.classBox. Returned as a node so it is drawn and hit like one.
 */
function layoutClassBox(edge, { notation, style, measurer, view, diagramType }) {
    const { relation, points } = edge;
    const element = {
        id: relation.id, kind: 'class', name: relation.name || '', stereotypes: relation.stereotypes,
        attributes: relation.attributes || [], operations: relation.operations || [],
    };
    const spec = notation.elements.class || { shape: 'compartmentBox' };
    const content = layoutNodeContent(element, spec, { notation, style, measurer, view: {}, forcedW: 0, forcedH: 0, diagramType });
    const mid = polylineMidpoint(points);
    const flat = Math.abs(Math.cos(mid.angle)) >= HORIZONTAL_COS;
    const centre = flat
        ? { x: mid.point.x, y: mid.point.y + CLASS_BOX_GAP + content.h / 2 }
        : { x: mid.point.x + CLASS_BOX_GAP + content.w / 2, y: mid.point.y };
    const off = offsetOf(view, 'classBox');
    const rect = { x: Math.round(centre.x - content.w / 2 + off.dx), y: Math.round(centre.y - content.h / 2 + off.dy), w: content.w, h: content.h };
    return {
        id: relation.id, element, kind: 'class', spec, shape: spec.shape || 'rect', rect, content, style, view: {},
        isContainer: false, labelBounds: null, anchorRect: null, extraBounds: [], z: 0,
    };
}

/** Composite state: place the dashed region separators between the member groups and label each region. */
function layoutRegions(node, nodeById, notation) {
    const c = node.content;
    const r = node.rect;
    const inset = notation.layout?.container?.regionNameInset ?? 6;
    const areaTop = r.y + c.headerH;
    const boxes = c.regions.map((region) => ({
        name: region.name,
        // entry / exit points sit on the state's border, wherever that is: they say nothing about where a region lies
        box: unionRects(region.members.map((id) => nodeById.get(id)).filter((n) => n && !n.spec?.onBorder).map((n) => n.rect)),
    }));
    c.separators = [];
    c.regionLabels = [];
    const present = boxes.filter((b) => b.box);
    let stacked = true;
    if (present.length >= 2) {
        const cs = present.map((b) => rectCenter(b.box));
        const dy = Math.max(...cs.map((p) => p.y)) - Math.min(...cs.map((p) => p.y));
        const dx = Math.max(...cs.map((p) => p.x)) - Math.min(...cs.map((p) => p.x));
        stacked = dy >= dx;
    }
    const n = boxes.length;
    const ordered = boxes.slice().sort((a, b) => {
        if (!a.box || !b.box) return a.box ? -1 : b.box ? 1 : 0;
        return stacked ? a.box.y - b.box.y : a.box.x - b.box.x;
    });
    const starts = [stacked ? areaTop : r.x];
    for (let i = 1; i < n; i += 1) {
        const a = ordered[i - 1].box, b = ordered[i].box;
        let pos;
        if (a && b) pos = stacked ? (a.y + a.h + b.y) / 2 : (a.x + a.w + b.x) / 2;
        else pos = stacked ? areaTop + ((r.y + r.h - areaTop) * i) / n : r.x + (r.w * i) / n;
        starts.push(pos);
        c.separators.push(stacked ? { x1: r.x, y1: pos, x2: r.x + r.w, y2: pos } : { x1: pos, y1: areaTop, x2: pos, y2: r.y + r.h });
    }
    ordered.forEach((b, i) => {
        if (!b.name) return;
        c.regionLabels.push(stacked
            ? { text: b.name, font: c.regionFont, x: r.x + inset, y: starts[i] + 3, align: 'left' }
            : { text: b.name, font: c.regionFont, x: starts[i] + inset, y: areaTop + 3, align: 'left' });
    });
}

/**
 * Component interfaces not wired by an assembly connector: provided ones as lollipops on the right side,
 * required ones as sockets on the left. Returns their bounding rects.
 */
function layoutInterfaces(node, assembled, notation, measurer) {
    const el = node.element;
    const r = node.rect;
    const P = { stick: 18, ballRadius: 6, socketRadius: 9, labelGap: 4, ...(notation.layout?.interfaces || {}) };
    const f = font(node.style.fontSize);
    const lh = measurer.lineHeight(f);
    const provided = (el.provided || []).filter((name) => !assembled.has(`${el.id}|provided|${name}`));
    const required = (el.required || []).filter((name) => !assembled.has(`${el.id}|required|${name}`));
    const out = [];
    provided.forEach((name, i) => {
        const y = r.y + (r.h * (i + 1)) / (provided.length + 1);
        const x0 = r.x + r.w;
        const center = { x: x0 + P.stick + P.ballRadius, y };
        const tw = measurer.width(name, f);
        out.push({
            kind: 'provided', name, stick: { x1: x0, y1: y, x2: x0 + P.stick, y2: y }, center, r: P.ballRadius, angle: 0,
            label: { text: name, font: f, x: center.x + P.ballRadius + P.labelGap, y: y - lh / 2, align: 'left' },
            bounds: { x: x0, y: y - Math.max(P.ballRadius, lh / 2), w: P.stick + P.ballRadius * 2 + P.labelGap + tw, h: Math.max(P.ballRadius * 2, lh) },
        });
    });
    required.forEach((name, i) => {
        const y = r.y + (r.h * (i + 1)) / (required.length + 1);
        const x0 = r.x;
        const center = { x: x0 - P.stick - P.socketRadius, y };
        const tw = measurer.width(name, f);
        out.push({
            kind: 'required', name, stick: { x1: x0, y1: y, x2: x0 - P.stick, y2: y }, center, r: P.socketRadius, angle: Math.PI,
            label: { text: name, font: f, x: center.x - P.labelGap, y: y - lh / 2, align: 'right' },
            bounds: { x: center.x - P.labelGap - tw, y: y - Math.max(P.socketRadius, lh / 2), w: tw + P.labelGap + P.socketRadius + P.stick, h: Math.max(P.socketRadius * 2, lh) },
        });
    });
    node.content.interfaces = out;
    return out.map((o) => o.bounds);
}

/** Communication diagram: numbered messages travel along links; each gets a small arrow showing its direction. */
function layoutLinkMessages(doc, edges, { notation, style, measurer }) {
    const P = { arrowLength: 22, rowGap: 2, ...(notation.layout?.communication || {}) };
    const f = font(style.fontSize);
    const lh = measurer.lineHeight(f);
    const rowH = lh + P.rowGap;
    const messages = doc.model.elements.filter((e) => e.kind === 'message');
    for (const edge of edges) {
        if (edge.kind !== 'link') continue;
        const a = edge.relation.source, b = edge.relation.target;
        const list = messages
            .filter((m) => (m.source === a && m.target === b) || (m.source === b && m.target === a))
            .sort((m, n) => (m.order ?? 0) - (n.order ?? 0));
        if (!list.length) continue;
        const mid = polylineMidpoint(edge.points);
        const slanted = Math.abs(Math.cos(mid.angle)) < HORIZONTAL_COS;
        const rightOfLine = besideLine(mid);
        const texts = list.map((m) => formatSequencedMessage(m));
        const widths = texts.map((t) => P.arrowLength + 4 + measurer.width(t, f));
        const rise = (Math.max(...widths) / 2) * Math.abs(Math.tan(mid.angle));
        edge.messages = list.map((m, i) => {
            const text = texts[i];
            const rowW = widths[i];
            const angle = m.source === a ? mid.angle : mid.angle + Math.PI;
            const length = list.length > 1 ? Math.min(P.arrowLength, (rowH - 5) / Math.max(Math.abs(Math.sin(angle)), 0.01)) : P.arrowLength;      // rows of a steep link stay apart
            const kind = notation.elements?.message?.byMessageKind?.[m.messageKind || 'sync'] || {};
            let left, cy;
            if (slanted) {
                cy = mid.point.y + (i - (list.length - 1) / 2) * rowH;
                left = rightOfLine(cy, rowH) + LABEL_GAP + 4;
            } else {
                // straight above the link, first message on top, raised clear of a gentle slope
                cy = mid.point.y - (LABEL_GAP + rise + lh / 2 + (list.length - 1 - i) * rowH);
                left = mid.point.x - rowW / 2;
            }
            return {
                id: m.id, element: m, text, font: f, x: left + P.arrowLength + 4, y: cy - lh / 2, align: 'left',
                arrow: { cx: left + P.arrowLength / 2, cy, angle, length, head: kind.targetHead || 'open', dash: notation.lineStyles?.[kind.line || 'solid'] || [] },
                bounds: { x: left, y: cy - lh / 2, w: rowW, h: lh },
            };
        });
    }
}

/** The arranged items of a diagram laid out by its content (charts/index.js): their boxes and drawings, or null. */
function chartFor(doc, diagram, { notation, rules, style, measurer, index, hidden }) {
    if (!hasChart(diagram.type)) return null;
    const items = [];
    for (const view of diagram.nodes || []) {
        const element = index.elements.get(view.ref);
        if (!element || hidden(view) || specFor(element, view, notation, diagram.type).shape !== 'part') continue;
        items.push({ id: element.id, kind: element.kind, element, view, style: resolveStyle(style, element.style, view.style), index: items.length });
    }
    const drawn = new Set(items.map((item) => item.id));
    const relations = [];
    for (const view of diagram.edges || []) {
        const relation = index.relations.get(view.ref);
        if (!relation || hidden(view) || !drawn.has(relation.source) || !drawn.has(relation.target)) continue;
        relations.push({ id: relation.id, kind: relation.kind, relation, source: relation.source, target: relation.target, view, style: resolveStyle(style, relation.style, view.style) });
    }
    return layoutChart({ doc, diagram, notation, rules, style, measurer, items, relations });
}

/**
 * @returns {{ diagram, style, nodes, edges, sequence, timing, gantt, chart, frame, bounds }}
 */
export function layoutDiagram(doc, diagramId, { notation: table, rules = null, measurer, style: styleOverride = null, showFrame = null } = {}) {
    if (!table) throw new TypeError('layoutDiagram needs the notation table');
    if (!measurer) throw new TypeError('layoutDiagram needs a text measurer');
    const diagram = getDiagram(doc, diagramId);
    if (!diagram) throw new Error(`diagram "${diagramId}" not found`);
    const index = createIndex(doc);
    const style = resolveStyle(
        { fontSize: table.defaults?.fontSize, lineWidth: table.defaults?.lineWidth },
        doc.style, diagram.style, styleOverride,
    );
    const notation = inTextForm(table, style.textForm);
    const baseFont = font(style.fontSize);
    const lh = measurer.lineHeight(baseFont);
    const dashed = notation.lineStyles?.dashed || [6, 4];
    const shapes = new Map((doc.shapes || []).map((shape) => [shape.id, shape]));

    // layers, bottom to top: a view that names none (or one that is gone) is on the bottom one.
    // What is on a hidden layer is not laid out at all; what is on a locked one is marked so.
    const layers = diagram.layers || [];
    const layerAt = (view) => Math.max(0, layers.findIndex((layer) => layer.id === view.layer));
    const hidden = (view) => layers.length > 0 && layers[layerAt(view)].visible === false;
    const locked = (view) => layers.length > 0 && layers[layerAt(view)].locked === true;

    // the directions in which relations leave each node (from the stored positions): what is drawn around a node —
    // the attributes of an entity in Chen notation — keeps clear of them
    const placed = new Map((diagram.nodes || []).map((view) => [view.ref, view]));
    const leaving = new Map();
    for (const view of diagram.edges || []) {
        const relation = index.relations.get(view.ref);
        const from = relation ? placed.get(relation.source) : null;
        const to = relation ? placed.get(relation.target) : null;
        if (!from || !to || from === to) continue;
        const centre = (v) => ({ x: v.x + (v.w ?? 120) / 2, y: v.y + (v.h ?? 44) / 2 });
        const a = centre(from);
        const b = centre(to);
        if (!leaving.has(relation.source)) leaving.set(relation.source, []);
        if (!leaving.has(relation.target)) leaving.set(relation.target, []);
        leaving.get(relation.source).push(Math.atan2(b.y - a.y, b.x - a.x));
        leaving.get(relation.target).push(Math.atan2(a.y - b.y, a.x - b.x));
    }

    // a Gantt chart is laid out from its dates: the rows of the chart get their rectangles from there
    const gantt = diagram.type === 'gantt' ? layoutGantt(doc, diagram, { notation, style, measurer }) : null;
    // … and so do the items of a chart, whose places follow from what they say
    const chart = chartFor(doc, diagram, { notation, rules, style, measurer, index, hidden });

    // a lane lies the way the pool that holds it does (header.asHolder)
    const holderOf = new Map();
    for (const view of diagram.nodes || []) for (const id of index.elements.get(view.ref)?.members || []) if (!holderOf.has(id)) holderOf.set(id, index.elements.get(view.ref));
    const lying = (element, spec) => {
        let at = element;
        for (let n = 0; n < 50 && spec.header?.asHolder && holderOf.get(at.id)?.orientation; n += 1) at = holderOf.get(at.id);
        return at === element ? element : { ...element, orientation: at.orientation };
    };

    // ── nodes ──
    const nodes = [];
    const nodeById = new Map();
    for (const view of diagram.nodes || []) {
        const element = index.elements.get(view.ref);
        if (!element || hidden(view)) continue;
        const spec = specFor(element, view, notation, diagram.type);
        const nodeStyle = resolveStyle(style, legendStyle(element, spec), element.style, view.style);
        const bar = gantt?.bars.get(element.id) || null;
        const part = chart?.parts.get(element.id) || null;
        const content = part ? { kind: 'part', w: part.rect.w, h: part.rect.h, ops: part.ops, lines: [] } : layoutNodeContent(lying(element, spec), spec, {
            notation, style: nodeStyle, measurer, view, forcedW: bar ? bar.w : view.w ?? 0, forcedH: bar ? bar.h : view.h ?? 0, diagramType: diagram.type, shapes,
            avoid: leaving.get(element.id) || [], rules, ganttRow: bar ? gantt.rowOf.get(element.id) : null, ganttPaint: gantt?.paint,
        });
        const box = part?.rect || bar;
        const rect = box ? { x: box.x, y: box.y, w: box.w, h: box.h } : { x: view.x, y: view.y, w: content.w, h: content.h };
        const behind = ['compositeState', 'structured', 'container', 'node3d', 'collaboration', 'regionBox'].includes(content.kind)
            || (content.kind === 'package' && content.nameInTab) || !!part?.behind;
        const node = {
            id: element.id,
            element,
            kind: element.kind,
            spec,
            shape: part ? (part.polygon ? 'polygon' : part.round ? 'ellipse' : 'rect')
                : content.kind === 'symbol' ? content.symbol : content.kind === 'custom' ? content.outline : (spec.shape || 'rect'),
            rect,
            content,
            style: nodeStyle,
            view,
            isContainer: behind,
            labelBounds: part?.label ? { ...part.label }
                : content.label ? { x: rect.x + content.label.bounds.x, y: rect.y + content.label.bounds.y, w: content.label.bounds.w, h: content.label.bounds.h } : null,
            anchorRect: null,
            // an item of a chart: placed by what it says (the editor gives it another place in the order, not another point)
            part: !!part,
            polygon: part?.polygon || null,
            // a row of a Gantt chart: placed by its dates (the editor moves it in time, not in space)
            gantt: bar ? gantt.rowOf.get(element.id) : null,
            extraBounds: [],
            // room an arrangement should leave around the node although nothing may be drawn in all of it (the
            // attribute ellipses of an entity in Chen notation move round it as its relationships change direction)
            reserveBounds: content.reserve ? { x: rect.x + content.reserve.x, y: rect.y + content.reserve.y, w: content.reserve.w, h: content.reserve.h } : null,
            // (an item of a chart lies under what was put on the chart by hand: a note, a shape; the legend may give a
            // kind a level of its own: a room of a floor plan lies under its walls, these under the doors in them; an
            // event on the border of a task lies on it, a frame on the lanes it runs across)
            z: (behind ? -1000 : part ? -500 : 0) + (spec.level ?? 0) + (view.z ?? 0),
            layer: layerAt(view),
            locked: locked(view),
        };
        // a symbol with its name below (actor, time event) or beside it is attached to as one block, so edges never cross the name
        if (!part && node.labelBounds && (spec.label?.position === 'below' || ['below', 'beside'].includes(content.labelPosition))) node.anchorRect = unionRects([rect, node.labelBounds]);
        if (node.anchorRect && spec.lineEnds === 'drawing') Object.assign(node, aroundDrawing(rect, node.labelBounds));
        if (content.template) node.extraBounds.push({ x: rect.x + content.template.x, y: rect.y + content.template.y, w: content.template.w, h: content.template.h });
        for (const s of content.satellites || []) node.extraBounds.push({ x: rect.x + s.cx - s.rx, y: rect.y + s.cy - s.ry, w: s.rx * 2, h: s.ry * 2 });
        // the part of a circuit: its wires meet it at the pins (in a logic circuit their lines reach beyond the body)
        if (content.reach) node.extraBounds.push({ x: rect.x + content.reach.x, y: rect.y + content.reach.y, w: content.reach.w, h: content.reach.h });
        const pins = content.pins || content.terminals;
        if (pins) node.pins = Object.fromEntries(Object.entries(pins).map(([name, at]) => [name, { x: rect.x + at.x, y: rect.y + at.y }]));
        nodes.push(node);
        nodeById.set(node.id, node);
    }
    // layer by layer; in a layer containers first, and among containers the larger one is further back so nested ones stay visible
    nodes.sort((a, b) => (a.layer - b.layer) || (a.z - b.z) || (a.isContainer && b.isContainer ? b.rect.w * b.rect.h - a.rect.w * a.rect.h : 0));
    for (const node of nodes) if (node.content.kind === 'compositeState') layoutRegions(node, nodeById, notation);

    // component interfaces that no assembly connector wires up are drawn on the component itself
    const assembled = new Set();
    for (const view of diagram.edges || []) {
        const rel = index.relations.get(view.ref);
        if (rel?.kind === 'assembly' && rel.interfaceName) {
            assembled.add(`${rel.source}|required|${rel.interfaceName}`);
            assembled.add(`${rel.target}|provided|${rel.interfaceName}`);
        }
    }
    for (const node of nodes) {
        if (node.kind === 'component' && ((node.element.provided || []).length || (node.element.required || []).length)) {
            node.extraBounds.push(...layoutInterfaces(node, assembled, notation, measurer));
        }
    }

    // ── semantic layouts ──
    let sequence = null;
    let timing = null;
    const anchorTargets = new Map();
    if (diagram.type === 'timing') {
        timing = layoutTiming(doc, diagram, { notation, style, measurer, index });
        for (const [id, target] of timing.targets) anchorTargets.set(id, target);
    } else if (diagram.type === 'sequence' || (diagram.type !== 'communication' && (diagram.lifelines || []).length)) {
        sequence = layoutSequence(doc, diagram, { notation, style, measurer, index });
        for (const [id, target] of sequence.targets) anchorTargets.set(id, target);
    }

    // ── edges (two passes: anchors to relations need the first pass) ──
    const edges = [];
    const edgeById = new Map();
    const pending = [];
    const iface = { stick: 18, ballRadius: 6, socketRadius: 9, ...(notation.layout?.interfaces || {}) };
    // what an `auto` route goes around: every node except the two ends, what holds them and what they hold
    const ownerOf = new Map();
    for (const node of nodes) {
        const held = [...(node.element.members || []), ...(node.element.regions || []).flatMap((r) => r.members || [])];
        for (const id of held) if (nodeById.has(id) && !ownerOf.has(id)) ownerOf.set(id, node.id);
    }
    const lineage = (id) => {
        const chain = [];
        const guard = new Set();
        for (let cursor = id; cursor && !guard.has(cursor); cursor = ownerOf.get(cursor)) { guard.add(cursor); chain.push(cursor); }
        return chain;
    };
    // Only what lies near the two ends is in the way: the search works on a grid of the outlines it is given, so a
    // diagram of hundreds of nodes would otherwise cost seconds per edge — and a node far away never shapes the path.
    const obstaclesFor = (sourceNode, targetNode) => () => {
        const ends = new Set([sourceNode.id, targetNode.id]);
        const around = new Set([...lineage(sourceNode.id), ...lineage(targetNode.id)]);
        const span = unionRects([sourceNode.anchorRect || sourceNode.rect, targetNode.anchorRect || targetNode.rect]);
        const region = expandRect(span, Math.max(160, (span.w + span.h) / 4));
        // (spec.crossable: a pool, a lane — a line on its way to another one runs across it)
        return nodes.filter((n) => !n.spec.crossable && !around.has(n.id) && rectsOverlap(n.anchorRect || n.rect, region) && !lineage(n.id).some((id) => ends.has(id)))
            .map((n) => n.anchorRect || n.rect);
    };
    // circuits: every pin that wires start at gets a number, in the order its first wire is listed
    const tracks = new Map();
    const trackOf = (relation) => {
        const key = `${relation.source}|${relation.sourcePin}`;
        if (!tracks.has(key)) tracks.set(key, tracks.size);
        return tracks.get(key);
    };
    // … and where the wires laid so far run, for those between terminals: { ends: the two terminals, path, box }
    const laidWires = [];
    const terminalsOf = (relation) => [`${relation.source}|${relation.sourcePin}`, `${relation.target}|${relation.targetPin}`];
    const strangersOf = (relation) => {
        const mine = terminalsOf(relation);
        return (box) => laidWires.filter((wire) => rectsOverlap(wire.box, box) && !wire.ends.some((end) => mine.includes(end))).map((wire) => wire.path);
    };
    // relation kinds whose legend entry says which sides of their nodes they keep to (spec.sides)
    const sides = sidesFor(diagram.edges || [], {
        relationOf: (view) => (hidden(view) ? null : index.relations.get(view.ref)), specOf: (kind) => relationSpecFor(kind, notation, diagram.type),
        nodes, nodeById, ownerOf, sideways: runsSideways(diagram, nodeById, rules),
    });
    const buildEdge = (view, relation, sourceNode, targetNode, targetPoint) => {
        const spec = relationSpecFor(relation.kind, notation, diagram.type);
        // a relation of a tree joins the levels: it leaves its parent on the side the next level is on and enters the
        // child on the side that faces back — so the children of one parent share a bar. An end the user fixed stays.
        let routed = sides.has(relation.id) ? { ...view, ...sides.get(relation.id) } : view;
        if (spec.levelSides && targetNode?.rect && !view.sourceAnchor && !view.targetAnchor) {
            const sideways = (rules?.autoLayout?.direction?.[diagram.type] ?? rules?.autoLayout?.direction?.default) === 'LR';
            const s = sourceNode.rect;
            const t = targetNode.rect;
            const forward = sideways ? t.x >= s.x + s.w : t.y >= s.y + s.h;
            // levelSides "both": the tree grows to both sides of its root (a mind map), so a child may stand before its parent
            const backward = spec.levelSides === 'both' && (sideways ? t.x + t.w <= s.x : t.y + t.h <= s.y);
            if (forward || backward) {
                // an only child stands (almost) under its parent: the line runs straight down, without a jog of a pixel or two
                const off = sideways ? (s.y + s.h / 2) - (t.y + t.h / 2) : (s.x + s.w / 2) - (t.x + t.w / 2);
                const at = Math.abs(off) <= 6 ? 0.5 + off / (sideways ? t.h : t.w) : 0.5;
                const out = sideways ? (forward ? 'right' : 'left') : (forward ? 'bottom' : 'top');
                const back = sideways ? (forward ? 'left' : 'right') : (forward ? 'top' : 'bottom');
                // (turnAt: so far from the parent, else midway: the bar is one line although the children do not stand on one)
                routed = { ...view, sourceAnchor: { side: out, t: 0.5 }, targetAnchor: { side: back, t: at }, turnAt: spec.turnAt };
            }
        }
        const linked = spec.ganttLink && sourceNode.gantt && targetNode?.gantt
            ? ganttLinkPath(relation.dependencyType || 'FS', sourceNode.rect, targetNode.rect, { lead: gantt.link, rowHeight: gantt.rowHeight }) : null;
        const wired = linked || (spec.pins && targetNode?.rect ? wirePath(view, relation, sourceNode, targetNode, spec, obstaclesFor(sourceNode, targetNode), trackOf(relation), strangersOf(relation)) : null);
        if (wired && spec.undirected) laidWires.push({ ends: terminalsOf(relation), path: wired, box: expandRect(boundsOfPoints(wired), 3) });
        // a relation between two items of a chart: the chart says which way it goes, or that it is not drawn as a line
        const laid = targetNode?.part && chart ? chart.links.get(relation.id) : undefined;
        if (laid === null) return null;
        const path = laid ? { points: laid.points.map((p) => ({ x: p.x, y: p.y })), route: laid.points, mids: null, curved: !!laid.curved } : wired ? { points: wired, route: wired, mids: null, curved: false } : routePath({
            view: routed, sourceNode, targetNode, targetPoint, obstacles: targetNode ? obstaclesFor(sourceNode, targetNode) : null,
            curve: notation.layout?.curve,
        });
        const points = path.points;
        if (points.length < 2) return null;
        const edgeStyle = resolveStyle(style, relation.style, view.style);

        // qualified association: a small box adjoins the classifier and the line starts at its far side
        const qualifiers = [];
        if (relation.kind === 'association') {
            for (const [end, atStart] of [[relation.sourceEnd, true], [relation.targetEnd, false]]) {
                if (!end?.qualifier) continue;
                const bw = Math.ceil(measurer.width(end.qualifier, baseFont) + 10);
                const bh = lh + 4;
                const p = atStart ? points[0] : points[points.length - 1];
                const q = atStart ? points[1] : points[points.length - 2];
                const dx = q.x - p.x, dy = q.y - p.y;
                let rect, moved;
                if (Math.abs(dx) >= Math.abs(dy)) {
                    const s = dx >= 0 ? 1 : -1;
                    rect = { x: s > 0 ? p.x : p.x - bw, y: p.y - bh / 2, w: bw, h: bh };
                    moved = { x: p.x + s * bw, y: p.y };
                } else {
                    const s = dy >= 0 ? 1 : -1;
                    rect = { x: p.x - bw / 2, y: s > 0 ? p.y : p.y - bh, w: bw, h: bh };
                    moved = { x: p.x, y: p.y + s * bh };
                }
                qualifiers.push({ rect, text: end.qualifier, font: baseFont, textY: rect.y + (bh - lh) / 2 });
                if (atStart) points[0] = moved; else points[points.length - 1] = moved;
            }
        }

        const heads = resolveHeads(relation, spec, notation);
        const sourceHead = heads.sourceHead;
        let targetHead = heads.targetHead;
        let line = spec.line || 'solid';
        if (spec.heads === 'byRelation' && relation.lineStyle) line = relation.lineStyle;
        // a line style that follows a property of the relation (ER: a relationship that is not identifying is dashed)
        if (spec.lineBy) line = spec.lineBy[String(relation[spec.lineBy.property])] || line;
        // an interface drawn as a ball is realised with a plain solid stick (lollipop), not a dashed triangle arrow
        if (relation.kind === 'realization' && targetNode?.shape === 'ball') { line = 'solid'; targetHead = 'none'; }
        const insetStart = headInset(sourceHead, notation), insetEnd = headInset(targetHead, notation);
        const edge = {
            id: relation.id,
            relation,
            kind: relation.kind,
            spec,
            points,
            // what the user edits: the ends and the bends (for a curve these are not the points of the path)
            route: path.curved ? path.route : points,
            mids: path.mids,
            curved: path.curved,
            layer: layerAt(view),
            locked: locked(view),
            // a curve is many short pieces: the room for a hollow arrowhead is taken along the path, not from one piece
            drawPoints: path.curved && (insetStart || insetEnd)
                ? slicePolyline(points, insetStart, polylineLength(points) - insetEnd)
                : shortenPolyline(points, insetStart, insetEnd),
            segments: null,
            // between two items of a chart: its way is not the user's to bend; the chart may draw it as an area instead of a line
            arranged: !!sourceNode.part && !!targetNode?.part,
            ops: laid?.ops || null,
            polygon: laid?.polygon || null,
            connector: null,
            qualifiers,
            classLink: null,
            messages: [],
            dash: view.style?.dash || relation.style?.dash || notation.lineStyles?.[line] || [],
            lineWidth: edgeStyle.lineWidth,
            sourceHead,
            targetHead,
            sourceAngle: segmentAngle(points[1], points[0]),
            targetAngle: segmentAngle(points[points.length - 2], points[points.length - 1]),
            style: edgeStyle,
            view,
            sourceNode,
            targetNode,
        };
        // assembly connector: the requiring side ends in a socket that cups the provider's ball at the midpoint
        if (spec.connector === 'ballSocket') {
            const total = polylineLength(points);
            const mid = polylineMidpoint(points);
            edge.connector = { center: mid.point, angle: mid.angle, ballRadius: iface.ballRadius, socketRadius: iface.socketRadius };
            edge.segments = [
                slicePolyline(points, 0, total / 2 - iface.socketRadius),
                slicePolyline(points, total / 2 + iface.ballRadius, total),
            ].filter((s) => s.length >= 2);
        }
        if (relation.isInterrupting && (relation.kind === 'controlFlow' || relation.kind === 'objectFlow')) {
            const zigzag = notation.layout?.activity?.interruptingZigzag || {};
            edge.drawPoints = zigzagPolyline(edge.drawPoints, zigzag);
            edge.interrupting = true;
            edge.clearance = zigzag.across ?? 7;
        }
        // an association with members of its own is an entity: its class box, tied to the middle of the line.
        // (When a separate class is named as the association class instead, that class is the box.)
        if (isAssociationClass(relation) && !nodeById.has(relation.associationClass)) {
            edge.classBox = layoutClassBox(edge, { notation, style: edgeStyle, measurer, view, diagramType: diagram.type });
            const mid = polylineMidpoint(points).point;
            edge.classLink = { points: [mid, nodeBorderPoint(edge.classBox, mid)], dash: dashed };
        }
        // Chen: the relationship is a diamond in the middle of the line, with the name in it — double when it
        // identifies a weak entity. The half of the line at an entity is double when every instance of that entity
        // takes part: when the cardinality at the other end says "at least one".
        if (spec.diamond && targetNode?.element) {
            const mid = polylineMidpoint(points).point;
            const f = font(edgeStyle.fontSize);
            const text = relation.name || '';
            const dh = Math.max(spec.diamond.minHeight ?? 42, lh * 2.4);
            const dw = Math.max(spec.diamond.minWidth ?? 76, Math.ceil(measurer.width(text, f) / (1 - lh / dh) + (spec.diamond.paddingX ?? 10) * 2));
            const rect = { x: mid.x - dw / 2, y: mid.y - dh / 2, w: dw, h: dh };
            const identifies = relation.isIdentifying !== false && (!!sourceNode.element.isWeak || !!targetNode.element.isWeak);
            const g = spec.diamond.doubleGap ?? 4;
            const half = Math.hypot(dw / 2, dh / 2);
            const inner = { w: Math.max(4, dw - (2 * g * half) / (dh / 2)), h: Math.max(4, dh - (2 * g * half) / (dw / 2)) };
            edge.diamond = { rect, double: identifies, inner: { x: mid.x - inner.w / 2, y: mid.y - inner.h / 2, w: inner.w, h: inner.h }, text, font: f, textY: mid.y - lh / 2 };
            const total = polylineLength(points);
            const everyOne = (cardinality) => cardinality === 'one' || cardinality === 'oneOrMany';
            const gap = spec.participation?.doubleGap ?? 4;
            edge.halves = [
                { points: slicePolyline(points, 0, total / 2), double: everyOne(relation.targetCardinality), gap },
                { points: slicePolyline(points, total / 2, total), double: everyOne(relation.sourceCardinality), gap },
            ];
        }
        edge.labels = laid?.label === false ? [] : edgeLabels(edge, { notation, style: edgeStyle, measurer, view });
        return edge;
    };
    const keep = (edge) => { if (edge) { edges.push(edge); edgeById.set(edge.id, edge); } };
    for (const view of diagram.edges || []) {
        const relation = index.relations.get(view.ref);
        if (!relation || hidden(view)) continue;
        const sourceNode = nodeById.get(relation.source);
        if (!sourceNode) continue;
        const targetNode = nodeById.get(relation.target);
        if (targetNode) {
            keep(buildEdge(view, relation, sourceNode, targetNode, null));
        } else if (index.relations.has(relation.target)) {
            pending.push({ view, relation, sourceNode });
        } else if (anchorTargets.has(relation.target)) {
            const target = anchorTargets.get(relation.target);
            keep(target.point
                ? buildEdge(view, relation, sourceNode, null, target.point)
                : buildEdge(view, relation, sourceNode, { rect: target.rect, shape: 'rect' }, null));
        }
    }
    for (const { view, relation, sourceNode } of pending) {
        const targetEdge = edgeById.get(relation.target);
        if (!targetEdge) continue;
        keep(buildEdge(view, relation, sourceNode, null, polylineMidpoint(targetEdge.points).point));
    }
    // association class: a dashed line ties the class to the middle of its association
    for (const edge of edges) {
        const classNode = edge.relation.associationClass ? nodeById.get(edge.relation.associationClass) : null;
        if (!classNode || edge.classBox) continue;
        const mid = polylineMidpoint(edge.points).point;
        edge.classLink = { points: [mid, nodeBorderPoint(classNode, mid)], dash: dashed };
    }
    if (diagram.type === 'communication') layoutLinkMessages(doc, edges, { notation, style, measurer });
    markJunctions(edges);
    // drawing order of the edges: layer by layer, in a layer as they were built. Where two cross, the later one gives way.
    edges.sort((a, b) => a.layer - b.layer);
    placeLabels(edges, nodes, (edge, place, view) => edgeLabels(edge, { notation, style: edge.style, measurer, view, ...place }), measurer);
    applyLineJumps(edges, { style: diagram.lineJumps || 'none', ...(notation.layout?.lineJump || {}) });
    placeNames(nodes, edges);

    // ── bounds & frame ──
    const rects = [];
    for (const n of nodes) {
        rects.push(n.rect);
        if (n.labelBounds) rects.push(n.labelBounds);
        rects.push(...n.extraBounds);
    }
    if (gantt) rects.push(gantt.bounds);
    if (chart) rects.push(chart.bounds);
    if (sequence?.bounds) rects.push(sequence.bounds);
    if (timing?.bounds) rects.push(timing.bounds);
    for (const e of edges) {
        rects.push(boundsOfPoints(e.points));
        for (const l of e.labels) rects.push(l.bounds);
        for (const q of e.qualifiers) rects.push(q.rect);
        for (const m of e.messages) rects.push(m.bounds);
        if (e.classLink) rects.push(boundsOfPoints(e.classLink.points));
        if (e.classBox) rects.push(e.classBox.rect);
        if (e.diamond) rects.push(e.diamond.rect);
    }
    let content = unionRects(rects) || { x: 0, y: 0, w: 200, h: 120 };
    let frame = null;
    const wantFrame = showFrame === null || showFrame === undefined ? diagram.frame?.show !== false && !!diagram.frame : !!showFrame;
    if (wantFrame) {
        const kind = diagram.frame?.kind || notation.frames?.[diagram.type] || diagram.type;
        const name = diagram.frame?.name || diagram.name || '';
        const text = `${kind} ${name}`.trim();
        const f = font(style.fontSize, { bold: true });
        const pad = notation.defaults?.padding ?? 8;
        const tabW = Math.ceil(measurer.width(text, f) + pad * 2 + FRAME_TAB_CUT);
        const tabH = measurer.lineHeight(f) + pad;
        const rect = expandRect(content, FRAME_PADDING);
        rect.y -= tabH;
        rect.h += tabH;
        frame = { rect, tab: { x: rect.x, y: rect.y, w: tabW, h: tabH, cut: FRAME_TAB_CUT, text, font: f, padding: pad }, lineWidth: style.lineWidth };
        content = rect;
        // messages that enter or leave through a gate end exactly on the frame
        if (sequence) alignGates(sequence, rect);
    }
    const bounds = expandRect(content, 8);
    return { diagram, style, nodes, edges, sequence, timing, gantt, chart, frame, bounds, content };
}
