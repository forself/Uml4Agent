/**
 * event-model.js — the event model: what happens in a system told as a row of steps, each in the lane of its kind.
 *
 * Time runs from left to right and every step has a column of its own, in the order of the diagram. Screens and
 * processors are on top, commands and read models in the middle, events at the bottom — every stream of events in a lane
 * of its own. What a step does with example data stands under its name.
 *
 * As no two steps share a column, an arrow that goes up or down in the columns of its two steps and across between the
 * lanes meets no other step. Arrows that would run over each other there get tracks of their own.
 */
import { sizesOf, rounded, beforeAlong, nearest, trackFor } from './common.js';

export function layoutEventModel(chart) {
    const { config, origin } = chart;
    const size = sizesOf(chart, { box: 124, gap: 24, pad: 10, lane: 40, track: 8, side: 104 });
    const { colors = {}, words = {} } = config;
    const { pad } = size;
    const typeOf = (item) => item.element.eventStepType ?? 'event';
    const streamOf = (item) => String(item.element.eventStream ?? '').trim();

    // ── the lanes: the kinds of steps, and the streams of the events ──
    const steps = chart.of('eventStep').map((item, i) => ({ item, id: item.id, i, type: typeOf(item) }));
    const lanes = [];
    for (const { name, kinds, streams } of config.lanes || [{ name: '', kinds: [] }]) {
        const own = steps.filter((step) => kinds.includes(step.type));
        if (!streams) { lanes.push({ name, steps: own }); continue; }
        const found = [...new Set(own.map((step) => streamOf(step.item)))];
        for (const stream of found.length ? found : ['']) lanes.push({ name: stream || name, above: stream ? name : '', stream, steps: own.filter((step) => streamOf(step.item) === stream) });
    }
    for (const lane of lanes) for (const step of lane.steps) step.lane = lane;

    // ── the columns ──
    const left = origin.x + size.side + pad;
    const width = size.box + size.gap;
    const inner = size.box - pad * 1.2;
    const word = { size: -2, maxLines: 1 };
    const naming = { bold: true, maxLines: 4 };
    const telling = { size: -1, maxLines: 10 };
    for (const step of steps) {
        const { name, text } = step.item.element;
        step.x = left + step.i * width;
        step.middle = step.x + size.box / 2;
        step.word = chart.measure(words[step.type] ?? step.type, word).h;
        step.name = chart.measure(name, { ...naming, width: inner }).h;
        step.text = chart.measure(text, { ...telling, width: inner }).h;
        step.h = step.word + step.name + (step.text ? step.text + pad * 0.6 : 0) + pad;
    }
    const right = left + Math.max(3, steps.length) * width - size.gap + pad;

    // ── the arrows: out on the right half of a step, in on the left half; which run between the same two lanes, and on which track ──
    const byId = new Map(steps.map((step) => [step.id, step]));
    const between = lanes.map(() => []);                 // between lane n - 1 and lane n
    const aside = size.box * 0.12;
    const arrows = [];
    for (const { id, kind, source, target } of chart.relations) {
        const [a, b] = [byId.get(source), byId.get(target)];
        if (kind !== 'eventLink' || !a?.lane || !b?.lane || a === b) continue;
        const [from, to] = [lanes.indexOf(a.lane), lanes.indexOf(b.lane)];
        const [out, into] = [a.middle + aside, b.middle - aside];
        const arrow = { id, a, b, out, into, lo: Math.min(out, into), hi: Math.max(out, into) };
        arrows.push(arrow);
        if (from === to && !a.lane.steps.some((step) => (step.i - a.i) * (step.i - b.i) < 0)) continue;       // straight on: nothing between them
        arrow.gap = from < to || (from === to && to > 0) ? to : to + 1;
        // (those that leave the same step may share a track: read backwards, it then leads to one step only)
        arrow.track = trackFor(between[arrow.gap] ??= [], arrow, (other) => other.a === a);
    }

    // ── the rows ──
    const back = [];
    let y = origin.y;
    for (const [n, lane] of lanes.entries()) {
        lane.gap = y + size.lane / 2;
        if (n) y += size.lane + Math.max(0, between[n].length - 1) * size.track;
        const title = { width: size.side - pad * 1.5, bold: true, maxLines: 5 };
        const above = lane.above ? chart.measure(lane.above, { ...title, bold: false, size: -2 }).h : 0;
        const name = chart.measure(lane.name, title).h;
        lane.y = y;
        lane.h = Math.max(name + above, size.lane, ...lane.steps.map((step) => step.h)) + pad * 2;
        lane.middle = y + lane.h / 2;
        back.push({ op: 'roundRect', x: origin.x, y, w: right - origin.x, h: lane.h, radius: 4, stroke: null, fill: '--cl-bg-secondary' });
        const at = { x: origin.x + pad * 0.75, y: lane.middle - (name + above) / 2, w: title.width, align: 'left', valign: 'top', maxLines: 5 };
        back.push(...chart.text(lane.above, { ...at, size: -2, color: '--cl-text-secondary' }).ops, ...chart.text(lane.name, { ...at, y: at.y + above, bold: true }).ops);
        y += lane.h;
    }

    // ── the steps ──
    const parts = new Map();
    for (const step of steps) {
        if (!step.lane) continue;
        const { name, text } = step.item.element;
        const rect = { x: step.x, y: step.lane.middle - step.h / 2, w: size.box, h: step.h };
        step.rect = rect;
        const at = { x: rect.x + (rect.w - inner) / 2, w: inner, valign: 'top' };
        const top = rect.y + pad / 2;
        const named = chart.text(name, { ...naming, ...at, y: top + step.word });
        const paint = chart.paint(step.item, colors[step.type] ?? 0);
        parts.set(step.id, {
            rect, label: named.rect || { ...rect, h: step.word * 2 },
            ops: [
                { op: 'roundRect', ...rect, radius: 4, stroke: null, fill: chart.style.background }, { op: 'roundRect', ...rect, radius: 4, ...paint },
                ...chart.text(words[step.type] ?? step.type, { ...word, ...at, y: top, color: '--cl-text-secondary' }).ops, ...named.ops,
                ...chart.text(text, { ...telling, ...at, y: rect.y + rect.h - pad / 2 - step.text, align: 'left' }).ops,
            ],
        });
    }

    // ── the way of the arrows ──
    const links = new Map();
    for (const { id, a, b, out, into, gap, track } of arrows) {
        if (gap === undefined) {
            const on = Math.sign(b.i - a.i);
            links.set(id, { points: [{ x: a.middle + (on * size.box) / 2, y: a.lane.middle }, { x: b.middle - (on * size.box) / 2, y: b.lane.middle }] });
            continue;
        }
        const level = lanes[gap].gap + track * size.track;
        const edge = (step) => (level > step.lane.middle ? step.rect.y + step.rect.h : step.rect.y);
        links.set(id, { points: rounded([{ x: out, y: edge(a) }, { x: out, y: level }, { x: into, y: level }, { x: into, y: edge(b) }], size.track), curved: true });
    }

    const streams = lanes.filter((lane) => lane.stream !== undefined);
    return {
        parts, back, links,
        place: (p, { id }) => {
            const at = { before: beforeAlong(steps, p.x, (step) => step.middle, id) };
            const step = byId.get(id);
            // an event goes into the stream whose lane it is dropped in; above them all it stays in its own
            const lane = streams.length && p.y >= streams[0].y ? nearest(streams, (one) => Math.max(0, one.y - p.y, p.y - one.y - one.h)) : null;
            if (step ? step.type === 'event' : lane?.stream) at.props = { eventStream: (lane ? lane.stream : streamOf(step.item)) || null };
            return at;
        },
    };
}
