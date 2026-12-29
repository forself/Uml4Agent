/**
 * wardley.js — the Wardley map: the parts of a value chain by how visible they are to its user (upwards) and how far
 * they have evolved (to the right), joined by what needs what.
 *
 * `visibility` and `evolution` go from 0 to 1; what is not said stands in the middle. A component is a circle with its
 * name beside it, an anchor — the user or the need it all hangs on — its name alone. A ring around a component says how
 * one comes by it (`sourcing`), a bar beside it that something resists its change (`hasInertia`), a dashed arrow where
 * it is moving to (`evolvesTo`); a line below the map explains the marks that are used. A link is a line, a flow
 * (`linkKind`) an arrow. The phases are columns of the same width; chart.phaseNames calls them something else.
 */
import { planeOf } from './plane.js';
import { namesBeside, labelOn, around, touches, overlap, runsThrough } from './labels.js';
import { arrowheadOp } from '../../render/arrowheads.js';
import { clamp, distance, pointAlong, rectBorderPoint, expandRect } from '../geometry.js';

const LINES = 3;                                                         // of a name; what is longer ends in …
const RING = 5;                                                          // how far the ring of the sourcing stands out
const WASH = { build: 0.12, buy: 0.35, outsource: 0.7 };                 // … and how dark it is
const MOVES = '--cl-primary';

export function layoutWardley(chart) {
    const { settings, origin, config, style, notation } = chart;
    const { width = 860, height = 500, dot = 7, nameWidth = 120, phases = [], axes = {}, marks = {} } = config;
    const items = chart.of('wardleyComponent');
    const line = chart.measure('0').h;
    const columns = (settings.phaseNames?.length ? settings.phaseNames : phases).map(String);

    const named = items.map((item) => {
        const { name, wardleyType, sourcing, evolvesTo } = item.element;
        const anchor = wardleyType === 'anchor';
        const ring = !anchor && Object.hasOwn(WASH, sourcing) ? sourcing : null;
        const { w, h } = chart.measure(name, { width: nameWidth, maxLines: LINES, bold: anchor });
        return { id: item.id, item, anchor, ring, name: String(name ?? ''), r: anchor ? 4 : dot + (ring ? RING : 0), w: Math.ceil(w), h, to: Number.isFinite(evolvesTo) && !anchor ? evolvesTo : null };
    });
    const said = chart.relations.map((relation) => {
        const { w, h } = chart.measure(relation.relation.name, { width: nameWidth, maxLines: 2 });
        return { ...relation, name: String(relation.relation.name ?? ''), w: Math.ceil(w), h, flow: relation.relation.linkKind === 'flow' };
    });

    // ── the map: as large as the names need to stand clear of each other ──
    const need = [...named, ...said].reduce((sum, { w, h }) => sum + (w + 14) * (h + 10) * (w ? 1 : 0), 0);
    let scale = Math.max(1, Math.sqrt((need * 2.4) / (width * height)));
    let laid = compose(scale);
    for (let tries = 0; !laid.names && tries < 3; tries += 1) { scale *= 1.3; laid = compose(scale, tries === 2); }

    function compose(by, anyhow = false) {
        const half = Math.ceil(chart.measure(axes.y, { bold: true }).w / 2);
        const plot = { x: origin.x + half, y: origin.y + line + 16, w: Math.ceil(width * by), h: Math.ceil(height * by) };
        const plane = planeOf(plot, 'evolution', 'visibility');
        const things = named.map((thing) => ({ ...thing, ...plane.at(thing.item.element) }));
        // an anchor is its name, in the middle of its place — unless an axis or something else is there: then it is a dot with a name
        const boxes = [];
        for (const thing of things) {
            if (!thing.anchor || !thing.w) continue;
            const box = { x: thing.x - thing.w / 2 - 3, y: thing.y - thing.h / 2 - 1, w: thing.w + 6, h: thing.h + 2 };
            const onAxis = box.x < plot.x + (box.y < plot.y - 10 ? half + 4 : 2) || box.x + box.w > plot.x + plot.w || box.y + box.h > plot.y + plot.h - 2;
            if (onAxis || boxes.some((other) => overlap(box, other)) || things.some((o) => o !== thing && touches(box, o, 2))) continue;
            thing.box = box;
            boxes.push(box);
        }
        const byId = new Map(things.map((thing) => [thing.id, thing]));
        const taken = [...boxes];

        // what stands beside a component: the bar, and the place it moves to
        for (const thing of things) {
            const way = (thing.to ?? 1) < plane.unit(thing.item.element.evolution) ? -1 : 1;
            const target = thing.to === null ? thing.x : plane.x(thing.to);
            const long = Math.abs(target - thing.x) - thing.r - dot;                      // the arrow to where it is moving
            if (thing.item.element.hasInertia === true && !thing.anchor) {
                // across a long arrow, clear of the heads of the flows that end at the component; else right beside it
                thing.bar = { x: thing.x + way * (thing.r + (long > 40 ? 16 : 6)) - 2, y: thing.y - thing.r - 3, w: 4, h: thing.r * 2 + 6 };
                taken.push(thing.bar);
            }
            if (long > 4) {
                const from = { x: thing.x + way * (thing.r + (thing.bar && long <= 40 ? 10 : 0)), y: thing.y };
                thing.move = { x: target, from, end: { x: target - way * (dot - 1), y: thing.y }, way };
                taken.push({ x: target - dot, y: thing.y - dot, w: dot * 2, h: dot * 2 });
            }
        }

        // the links, from edge to edge, with their names on them
        const edgeOf = (thing, toward) => (thing.box ? rectBorderPoint(expandRect(thing.box, 1), toward) : pointAlong(thing, toward, thing.r));
        const links = [];
        for (const link of said) {
            const [a, b] = [byId.get(link.source), byId.get(link.target)];
            if (!a || !b || a === b) continue;
            const points = [edgeOf(a, b), edgeOf(b, a)];
            if (distance(a, b) <= distance(a, points[0]) + distance(b, points[1])) continue;      // (one lies on the other)
            const laidLink = { ...link, points, label: null };
            if (link.w) {
                laidLink.label = labelOn(points, { w: link.w + 6, h: link.h }, (r) => !taken.some((other) => overlap(r, other)) && !things.some((thing) => touches(r, thing, 2)));
                taken.push(laidLink.label);
            }
            links.push(laidLink);
        }
        const lines = [...links.map((link) => link.points), ...things.filter((thing) => thing.move).map((thing) => [thing.move.from, thing.move.end])];
        const names = namesBeside(things.map((thing) => (thing.box ? { ...thing, w: 0, r: 0 } : thing)), { taken, lines, area: plot, anyhow });
        return { plot, plane, things, links, lines, names };
    }

    // ── the axes and the phases ──
    const { plot, plane, things, names } = laid;
    const foot = plot.y + plot.h;
    const right = plot.x + plot.w;
    const back = [];
    columns.forEach((name, i) => {
        const x = plot.x + (plot.w * i) / columns.length;
        if (i) back.push({ op: 'line', x1: x, y1: plot.y, x2: x, y2: foot, stroke: '--cl-border', lineWidth: 1, dash: [4, 4] });
        back.push(...chart.text(name.trim() === '-' ? '' : name, { x: x + 6, y: foot + 8, w: plot.w / columns.length - 12, valign: 'top', maxLines: 2 }).ops);
    });
    const axis = (from, to, name, box) => {
        const how = { notation, style: { ...style, stroke: '--cl-text-secondary' }, lineWidth: 1 };
        const head = arrowheadOp('open', to, Math.atan2(to.y - from.y, to.x - from.x), how);
        back.push({ op: 'line', x1: from.x, y1: from.y, x2: to.x, y2: to.y, stroke: '--cl-text-secondary', lineWidth: 1 }, ...(head ? [head] : []), ...chart.text(name, { ...box, bold: true }).ops);
    };
    axis({ x: plot.x, y: foot }, { x: plot.x, y: plot.y - 10 }, axes.y, { x: plot.x, y: origin.y, valign: 'top' });
    axis({ x: plot.x, y: foot }, { x: right + 24, y: foot }, axes.x, { x: right + 30, y: foot, align: 'left' });

    // ── the components ──
    const parts = new Map();
    const front = [];
    const ground = style.background || '--cl-bg';
    const component = (x, y, { ring, style: own }) => [
        ...(ring ? [{ op: 'ellipse', cx: x, cy: y, rx: dot + RING, ry: dot + RING, stroke: own.stroke, fill: '--cl-text', fillAlpha: WASH[ring], lineWidth: 1 }] : []),
        { op: 'ellipse', cx: x, cy: y, rx: dot, ry: dot, stroke: own.stroke, fill: own.fill, lineWidth: own.lineWidth },
    ];
    const bar = (r, own) => ({ op: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, stroke: null, fill: own.stroke, lineWidth: 0 });
    const move = ({ x, from, end, way }, y) => {
        const head = arrowheadOp('open', end, way > 0 ? 0 : Math.PI, { notation, style: { ...style, stroke: MOVES }, lineWidth: 1.5 });
        return [
            { op: 'line', x1: from.x, y1: y, x2: end.x, y2: y, stroke: MOVES, lineWidth: 1.5, dash: [5, 4] }, ...(head ? [{ ...head, y }] : []),
            { op: 'ellipse', cx: x, cy: y, rx: dot - 1, ry: dot - 1, stroke: MOVES, fill: ground, lineWidth: 1.5 },
        ];
    };
    for (const thing of things) {
        const { x, y, r, box, item, anchor } = thing;
        const name = names?.get(thing.id);
        const rect = box || { x: x - r, y: y - r, w: r * 2, h: r * 2 };
        const label = box || name?.rect || { x: x + r + 4, y: y - line / 2, w: 1, h: line };
        const ops = box ? [] : anchor ? [{ op: 'ellipse', cx: x, cy: y, rx: r, ry: r, stroke: null, fill: item.style.stroke, lineWidth: 0 }] : component(x, y, { ring: thing.ring, style: item.style });
        if (thing.move) ops.push(...move(thing.move, y));
        if (thing.bar) ops.push(bar(thing.bar, item.style));
        if (name?.leader) ops.push({ op: 'polyline', points: name.leader, stroke: '--cl-text-secondary', lineWidth: 1 });
        const text = chart.text(thing.name, { ...label, w: label.w + 1, align: name?.align || 'center', valign: box ? 'middle' : 'top', bold: anchor, maxLines: LINES }).ops;
        // where a name found no place without a line, the line makes way for it
        if (name && laid.lines.some((l) => runsThrough(l, label))) front.push({ op: 'rect', ...label, stroke: null, fill: ground, lineWidth: 0 }, ...text);
        else ops.push(...text);
        // a component is small: its name belongs to what is picked, unless it stands far away
        const outline = name && !name.leader ? around([expandRect(rect, 2), label]) : null;
        parts.set(thing.id, { rect, ops, label, ...(outline ? { polygon: outline } : { round: !box }) });
    }

    // ── the links ──
    const links = new Map(chart.relations.filter(({ kind }) => kind === 'wardleyLink').map(({ id }) => [id, null]));
    for (const link of laid.links) {
        const [a, b] = link.points;
        const { stroke, lineWidth } = link.style;
        const head = link.flow ? arrowheadOp('filledTriangle', b, Math.atan2(b.y - a.y, b.x - a.x), { notation, style: link.style, lineWidth }) : null;
        const end = head ? pointAlong(b, a, Math.min(6, distance(a, b))) : b;
        const ops = [{ op: 'polyline', points: [a, end], stroke, lineWidth }, ...(head ? [head] : [])];
        if (link.label) front.push({ op: 'rect', ...link.label, stroke: null, fill: ground, lineWidth: 0 }, ...chart.text(link.name, { ...link.label, maxLines: 2 }).ops);
        links.set(link.id, { points: link.points, ops, label: false });
    }

    // ── what the marks mean, those that are used ──
    const used = [
        ...Object.keys(WASH).filter((ring) => things.some((thing) => thing.ring === ring)).map((ring) => ({ name: marks[ring], w: (dot + RING) * 2, ops: (x, y) => component(x + dot + RING, y, { ring, style }) })),
        ...(things.some((thing) => thing.bar) ? [{ name: marks.inertia, w: 4, ops: (x, y) => [bar({ x, y: y - dot - 3, w: 4, h: dot * 2 + 6 }, style)] }] : []),
        ...(things.some((thing) => thing.move) ? [{ name: marks.evolves, w: 46, ops: (x, y) => move({ x: x + 40, from: { x }, end: { x: x + 41 - dot, y }, way: 1 }, y) }] : []),
    ];
    let x = plot.x;
    const below = foot + 8 + line * 2 + 22;
    for (const { name = '', w, ops } of used) {
        const text = chart.text(name, { x: x + w + 6, y: below, align: 'left' });
        back.push(...ops(x, below), ...text.ops);
        x += w + 6 + Math.ceil(text.w) + 24;
    }
    return { parts, back, front, links, place: plane.place, nudge: (id, dx, dy) => plane.nudge(chart.item(id).element, dx, dy) };
}
