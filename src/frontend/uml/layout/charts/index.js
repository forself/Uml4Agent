/**
 * charts/index.js — diagram types whose picture follows from their content (pure, no DOM).
 *
 * In a pie chart, a git graph or a fishbone diagram nothing is put anywhere by hand: where an item is and how large it
 * is follows from what it says — its value, its place in the order, what it belongs to, what it hangs on. Such a kind has
 *   - the shape "part" in the legend (uml/notation: `elements.<kind>` or `diagrams.<type>.elements.<kind>`), and
 *   - the placement "arranged" in diagram-rules.json,
 * and its diagram type has a layout function in one of the modules of this folder (LAYOUTS below). Everything else on
 * such a diagram — a note, a custom shape — is a node like any other and stands where it was put.
 *
 *   layout(chart) → {
 *     parts   Map id → { rect, ops, polygon?, round?, behind?, label? }     every item the chart has a place for
 *               rect     the box of the item: selected, renamed and joined to by it
 *               ops      its drawing: ops of render-plan.js, in world coordinates
 *               polygon  its outline [{ x, y } …] when that is not its box: clicked and joined to by it
 *               round    its outline is the ellipse in its box
 *               behind   drawn before the others (a thing that holds others)
 *               label    where its name is written, when that is not the middle of its box: renamed there
 *     back    ops drawn before all items (axes, grid, bands, titles)
 *     front   ops drawn after everything
 *     links   Map relation id → { points, ops?, polygon?, curved?, label? } | null
 *               points   the way of the line; the legend says how it is drawn (line, arrowheads, label)
 *               ops      its drawing instead of a line (a ribbon); polygon = what is clicked then
 *               label    false: its name is not written beside it
 *               null     not drawn at all: where its ends are says it already
 *             a relation without an entry is an ordinary edge between the two items
 *     bounds? what the chart covers beyond its ops (only needed for path data)
 *     place(point, { kind, id }) → at    where an item of that kind goes when it is dropped there (id = null: a new one)
 *     nudge(id, dx, dy) → at | null      … when an arrow key is pressed (dx, dy: -1, 0, 1); without it, or when it says
 *                                        nothing (undefined): a place up or down in its list
 *   }
 *   at = { container?, before?, parent?, props? } — see placeItem in model/edit.js. A place says all that holds there
 *   (container and before, not only the one that changed): the same point always gives the same place, whatever the
 *   pointer passed on its way. The chart that is asked is the one that was there when the drag began.
 *
 * `chart` is what a layout works with — see chartOf below. A layout never throws on what the schema lets through: an
 * item it has no place for is left out of `parts` and shown in a row of its own below the chart, so nothing vanishes.
 */
import { setText, measureText, opsBounds } from './common.js';
import { unionRects } from '../geometry.js';
import { layoutPie } from './pie.js';
import { layoutMatrix } from './matrix.js';
import { layoutQuadrant } from './quadrant.js';
import { layoutWardley } from './wardley.js';
import { layoutCynefin } from './cynefin.js';
import { layoutRailroad } from './railroad.js';
import { layoutJourney } from './journey.js';
import { layoutGitGraph } from './git-graph.js';
import { layoutPacket } from './packet.js';
import { layoutEventModel } from './event-model.js';
import { layoutRack } from './rack.js';
import { layoutCycle, layoutSteps, layoutPyramid, layoutFunnel } from './stages.js';
import { layoutVenn } from './venn.js';
import { layoutFishbone } from './fishbone.js';
import { layoutXy } from './xy.js';
import { layoutRadar } from './radar.js';
import { layoutSankey } from './sankey.js';
import { layoutTreemap } from './treemap.js';
import { layoutData } from './data-cards.js';

const LAYOUTS = {
    pie: layoutPie,
    matrix: layoutMatrix,
    quadrant: layoutQuadrant,
    wardley: layoutWardley,
    cynefin: layoutCynefin,
    railroad: layoutRailroad,
    journey: layoutJourney,
    gitGraph: layoutGitGraph,
    packet: layoutPacket,
    eventModel: layoutEventModel,
    rack: layoutRack,
    cycle: layoutCycle, steps: layoutSteps, pyramid: layoutPyramid, funnel: layoutFunnel,
    venn: layoutVenn, fishbone: layoutFishbone,
    xyChart: layoutXy,
    radar: layoutRadar,
    sankey: layoutSankey,
    treemap: layoutTreemap,
    data: layoutData,
};

/** Whether a diagram type is laid out here. */
export const hasChart = (type) => Object.prototype.hasOwnProperty.call(LAYOUTS, type);
export const chartTypes = () => Object.keys(LAYOUTS);

/**
 * What a layout works with:
 *   doc, diagram, notation, style (of the diagram), measurer
 *   settings            diagram.chart (or {}): what the form of the diagram sets
 *   config              the legend's sizes for this type (notation.charts.<type>, or {})
 *   origin              { x, y }: where the chart starts
 *   items               [{ id, kind, element, view, style, index }] the arranged items, in the order of the diagram's nodes
 *   item(id)            one of them, or null
 *   of(kind)            the items of a kind, in order
 *   members(id)         the items in a container, in the order it lists them
 *   owner(id)           the id of the container an item is in, or null
 *   loose(kind?)        the items that are in no container
 *   relations           [{ id, kind, relation, source, target }] the relations that join two of them, in order
 *   children(id), parent(id), roots()   the tree the relations of rules.autoLayout.tree make of them, in order
 *   text(value, box)    setText of common.js with the measurer and the style of the diagram
 *   measure(value, how) measureText likewise
 *   color(i)            the i-th series colour (charts.palette). There are eight; the ninth is the first again, so the
 *                       item is named where it stands, not only by its colour. A token instead of a number is that
 *                       colour itself (also for paint and mark): what a kind of item looks like, whichever item it is
 *   slot(item)          which colour is an item's own: it goes by when the item was made, so it keeps its colour when it
 *                       is given another place or another one comes before it
 *   paint(item, i)      { stroke, fill, fillAlpha } of a filled area: a wash of the i-th colour (without i: its own)
 *                       under its outline, or the colours the user gave the item. The text on it keeps the text colour
 *   mark(item, i)       the full colour for a thin mark (a line, a bar, a dot)
 */
function chartOf({ doc, diagram, notation, style, measurer, items, relations, treeKinds }) {
    const table = notation.charts || {};
    const palette = table.palette?.length ? table.palette : ['--cl-primary'];
    const wash = table.wash ?? 0.28;
    const byId = new Map(items.map((item) => [item.id, item]));
    const ownerOf = new Map();
    const membersOf = new Map();
    for (const item of items) {
        const held = (item.element.members || []).filter((id) => byId.has(id) && !ownerOf.has(id) && id !== item.id);
        for (const id of held) ownerOf.set(id, item.id);
        membersOf.set(item.id, held.map((id) => byId.get(id)));
    }
    const parentOf = new Map();
    for (const r of relations) if (treeKinds.has(r.kind) && !parentOf.has(r.target) && r.source !== r.target) parentOf.set(r.target, r.source);
    // a loop has no top: the item that closes it is taken for one
    for (const id of parentOf.keys()) {
        const seen = new Set([id]);
        for (let at = parentOf.get(id); at !== undefined; at = parentOf.get(at)) { if (seen.has(at)) { parentOf.delete(at); break; } seen.add(at); }
    }
    const childrenOf = new Map(items.map((item) => [item.id, []]));
    for (const item of items) if (parentOf.has(item.id)) childrenOf.get(parentOf.get(item.id)).push(item);
    const slots = new Map();
    const counted = new Map();
    for (const element of doc.model?.elements || []) {
        if (!byId.has(element.id) || slots.has(element.id)) continue;
        const n = counted.get(element.kind) ?? 0;
        slots.set(element.id, n);
        counted.set(element.kind, n + 1);
    }
    const slot = (item) => slots.get(item?.id) ?? 0;
    const own = (item, key) => item?.view?.style?.[key] ?? item?.element?.style?.[key] ?? null;
    const color = (i) => (typeof i === 'string' ? i : palette[((i % palette.length) + palette.length) % palette.length]);
    return {
        doc, diagram, notation, style, measurer, items, relations,
        settings: diagram.chart || {},
        config: table[diagram.type] || {},
        origin: { x: 40, y: 50 },
        item: (id) => byId.get(id) || null,
        of: (kind) => items.filter((item) => item.kind === kind),
        members: (id) => membersOf.get(id) || [],
        owner: (id) => ownerOf.get(id) ?? null,
        loose: (kind = null) => items.filter((item) => !ownerOf.has(item.id) && (!kind || item.kind === kind)),
        children: (id) => childrenOf.get(id) || [],
        parent: (id) => parentOf.get(id) ?? null,
        roots: () => items.filter((item) => !parentOf.has(item.id)),
        text: (value, box) => setText(measurer, style, value, box),
        measure: (value, how) => measureText(measurer, style, value, how),
        color, slot,
        paint: (item, i = slot(item)) => {
            const fill = own(item, 'fill');
            const stroke = own(item, 'stroke');
            return { stroke: stroke || color(i), fill: fill || stroke || color(i), lineWidth: item?.style?.lineWidth ?? style.lineWidth, ...(fill ? {} : { fillAlpha: wash }) };
        },
        mark: (item, i = slot(item)) => own(item, 'fill') || own(item, 'stroke') || color(i),
    };
}

/** Items the chart has no place for: a row of dashed boxes with their names below it. */
function leftOver(chart, missing, bounds, parts) {
    const { origin } = chart;
    const top = (bounds ? bounds.y + bounds.h : origin.y) + 30;
    let x = bounds ? bounds.x : origin.x;
    for (const item of missing) {
        const name = String(item.element.name ?? '') || item.kind;
        const size = chart.measure(name, { width: 160 });
        const rect = { x, y: top, w: Math.max(60, Math.ceil(size.w + 20)), h: Math.max(30, size.h + 12) };
        parts.set(item.id, {
            rect, leftOver: true,
            ops: [{ op: 'rect', ...rect, stroke: item.style.stroke, fill: item.style.fill, lineWidth: 1, dash: [4, 3] }, ...chart.text(name, rect).ops],
        });
        x += rect.w + 12;
    }
}

/** The place one further up (-1) or down (1) the list an item is in, among the items of its kind; null at an end. */
function stepInList(chart, id, step) {
    const item = chart.item(id);
    const owner = chart.owner(id);
    const list = (owner ? chart.members(owner) : chart.loose()).filter((other) => other.kind === item.kind);
    const to = list.findIndex((other) => other.id === id) + step;
    if (to < 0 || to >= list.length) return null;
    return { before: step < 0 ? list[to].id : list[to + 1]?.id ?? null };
}

/**
 * The layout of a diagram whose type has one here; null for the others.
 * @param {object} context { doc, diagram, notation, rules, style, measurer, items, relations }
 */
export function layoutChart({ doc, diagram, notation, rules = null, style, measurer, items, relations }) {
    if (!hasChart(diagram.type)) return null;
    const chart = chartOf({ doc, diagram, notation, style, measurer, items, relations, treeKinds: new Set(rules?.autoLayout?.tree?.relations || ['parentOf']) });
    const made = LAYOUTS[diagram.type](chart) || {};
    const parts = made.parts || new Map();
    const back = made.back || [];
    const front = made.front || [];
    const covered = () => unionRects([
        made.bounds || null, opsBounds([...back, ...front], measurer),
        ...[...parts.values()].flatMap((part) => [part.rect, part.label || null, opsBounds(part.ops, measurer)]),
    ].filter(Boolean));
    let bounds = covered();
    const missing = items.filter((item) => !parts.has(item.id));
    if (missing.length) { leftOver(chart, missing, bounds, parts); bounds = covered(); }
    return {
        parts, back, front, links: made.links || new Map(),
        bounds: bounds || { x: chart.origin.x, y: chart.origin.y, w: 240, h: 120 },
        /** Where an item goes that is dropped at a point: { container?, before?, parent?, props? }. */
        place: (point, who = {}) => made.place?.(point, { kind: null, id: null, ...who }) || {},
        /** … that an arrow key moves; null when there is no place further that way. */
        nudge: (id, dx, dy) => {
            if (!chart.item(id)) return null;
            const at = made.nudge?.(id, dx, dy);
            return at === undefined ? stepInList(chart, id, dx + dy < 0 ? -1 : 1) : at;
        },
    };
}
