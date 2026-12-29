/**
 * quadrant.js — the quadrant chart: things on a square by two numbers, four fields that say what to make of them
 * (priorities, a portfolio in the manner of the BCG).
 *
 * `across` and `upward` go from 0 to 1; what is not said stands in the middle. With a `value` a thing is a bubble whose
 * area goes by it, the larger ones behind the smaller. Names stand beside the dots — in the bubble when it is large
 * enough — and never on one another: the square grows when there is not enough room for all of them.
 * chart.quadrantNames names the fields anticlockwise from the top right one, chart.xLow … yHigh the ends of the axes.
 */
import { arc, numberText } from './common.js';
import { planeOf } from './plane.js';
import { namesBeside, touches, around } from './labels.js';

const LINES = 3;                                                         // of a name; what is longer ends in …
const GROUND = 1;                                                        // half of what is left open between two fields

export function layoutQuadrant(chart) {
    const { settings, origin, config } = chart;
    const { size = 440, dot = 5, bubble = 40, nameWidth = 130, endWidth = 110 } = config;
    const items = chart.of('quadrantPoint');
    const largest = Math.max(0, ...items.map((item) => (item.element.value > 0 ? item.element.value : 0)));
    const named = items.map((item) => {
        const { name, value } = item.element;
        const words = [String(name ?? ''), settings.values === true && Number.isFinite(value) ? `(${numberText(value)})` : ''].filter(Boolean);
        const r = value > 0 ? Math.max(dot, bubble * Math.sqrt(value / largest)) : dot;
        const inner = { text: words.join('\n'), ...chart.measure(words.join('\n'), { width: r * 1.7 }) };
        const fits = value > 0 && inner.w > 0 && Math.hypot(inner.w, inner.h) / 2 < r - 4;
        const { w, h } = chart.measure(words.join(' '), { width: nameWidth, maxLines: LINES });
        return { id: item.id, item, text: words.join(' '), r, bubble: value > 0, w: Math.ceil(w), h, inner: fits ? inner : null };
    });

    // ── the ends of the axes take what they need: the upright one left of the square, the level one below it ──
    const end = (key) => String(settings[key] ?? '').trim();
    const left = Math.ceil(Math.max(0, ...['yLow', 'yHigh'].map((key) => chart.measure(end(key), { width: endWidth }).w)));
    const plotAt = (side) => ({ x: origin.x + (left ? left + 10 : 0), y: origin.y, w: side, h: side });

    // ── the square: as large as the names need to stand clear of each other ──
    const need = named.reduce((sum, thing) => sum + (thing.w + 12) * (thing.h + 8) + 4 * thing.r * thing.r, 0);
    let side = Math.max(size, Math.ceil(Math.sqrt(need * 2)));
    let laid = compose(side);
    for (let tries = 0; !laid.names && tries < 3; tries += 1) { side = Math.ceil(side * 1.3); laid = compose(side, tries === 2); }

    function compose(length, anyhow = false) {
        const plot = plotAt(length);
        const plane = planeOf(plot, 'across', 'upward');
        const half = length / 2;
        const stand = named.map((thing) => ({ ...thing, ...plane.at(thing.item.element) }));
        // a name is written in its bubble when it fits there and no other thing lies on it
        const things = stand.map((thing) => {
            const { inner, x, y } = thing;
            const box = inner && { x: x - inner.w / 2, y: y - inner.h / 2, w: inner.w, h: inner.h };
            return box && !stand.some((o) => o.id !== thing.id && touches(box, o, 1)) ? { ...thing, text: inner.text, within: box, w: 0 } : thing;
        });
        // the name of a field stands at its upper edge, or at the lower one when something lies there
        const fields = [[1, 0], [0, 0], [0, 1], [1, 1]].map(([right, below], i) => {
            const rect = { x: plot.x + right * half + (right ? GROUND : 0), y: plot.y + below * half + (below ? GROUND : 0), w: half - GROUND, h: half - GROUND };
            const name = String(settings.quadrantNames?.[i] ?? '').trim();
            if (!name || name === '-') return { rect, title: null };
            const at = (valign) => chart.text(name, { x: rect.x + 10, y: rect.y + 8, w: rect.w - 20, h: rect.h - 16, valign, bold: true, maxLines: 2 });
            const covered = ({ rect: r }) => things.reduce((sum, t) => sum + Math.max(0, Math.min(r.x + r.w, t.x + t.r) - Math.max(r.x, t.x - t.r)) * Math.max(0, Math.min(r.y + r.h, t.y + t.r) - Math.max(r.y, t.y - t.r)), 0);
            const [top, bottom] = [at('top'), at('bottom')];
            return { rect, title: covered(bottom) < covered(top) ? bottom : top };
        });
        const names = namesBeside(things, {
            anyhow, taken: fields.filter((field) => field.title).map((field) => field.title.rect), area: { x: plot.x + 3, y: plot.y + 3, w: length - 6, h: length - 6 },
            lines: [[{ x: plot.x + half, y: plot.y }, { x: plot.x + half, y: plot.y + length }], [{ x: plot.x, y: plot.y + half }, { x: plot.x + length, y: plot.y + half }]],
        });
        return { plot, plane, things, fields, names };
    }

    // ── drawing ──
    const { plot, plane, things, fields } = laid;
    const back = [];
    for (const { rect, title } of fields) back.push({ op: 'rect', ...rect, stroke: null, fill: '--cl-bg-secondary', lineWidth: 0 }, ...(title?.ops || []));
    back.push({ op: 'rect', x: plot.x, y: plot.y, w: plot.w, h: plot.h, stroke: '--cl-border', fill: null, lineWidth: 1 });
    if (left) {
        const box = { x: origin.x, y: plot.y, w: left, h: plot.h, align: 'right' };
        back.push(...chart.text(end('yHigh'), { ...box, valign: 'top' }).ops, ...chart.text(end('yLow'), { ...box, valign: 'bottom' }).ops);
    }
    const under = { y: plot.y + plot.h + 8, w: plot.w / 2 - 10, valign: 'top' };
    back.push(...chart.text(end('xLow'), { ...under, x: plot.x, align: 'left' }).ops, ...chart.text(end('xHigh'), { ...under, x: plot.x + plot.w / 2 + 10, align: 'right' }).ops);

    const parts = new Map();
    const line = chart.measure('0').h;
    for (const thing of things) {
        const { x, y, r, item, text } = thing;
        const rect = { x: x - r, y: y - r, w: r * 2, h: r * 2 };
        const name = laid.names?.get(thing.id);
        const label = thing.within || name?.rect || { x: x + r + 4, y: y - line / 2, w: 1, h: line };
        const ops = [thing.bubble ? { op: 'ellipse', cx: x, cy: y, rx: r, ry: r, ...chart.paint(item) } : { op: 'ellipse', cx: x, cy: y, rx: r, ry: r, fill: chart.mark(item), stroke: null, lineWidth: 0 }];
        if (name?.leader) ops.push({ op: 'polyline', points: name.leader, stroke: '--cl-text-secondary', lineWidth: 1 });
        ops.push(...chart.text(text, { ...label, w: label.w + 1, align: name?.align || 'center', valign: 'top', maxLines: thing.within ? 0 : LINES }).ops);
        // a dot is small: its name belongs to what is picked, unless it stands far away
        const outline = thing.bubble ? arc(x, y, r, 0, Math.PI * 2) : name && !name.leader ? around([{ x: rect.x - 2, y: rect.y - 2, w: rect.w + 4, h: rect.h + 4 }, label]) : null;
        parts.set(thing.id, { rect, ops, label, behind: thing.bubble, round: true, ...(outline ? { polygon: outline } : {}) });
    }
    return { parts, back, place: plane.place, nudge: (id, dx, dy) => plane.nudge(chart.item(id).element, dx, dy) };
}
