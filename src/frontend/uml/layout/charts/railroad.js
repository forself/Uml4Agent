/**
 * railroad.js — railroad (syntax) diagrams: each rule of a grammar as a track; every way along it from the left end to
 * the right one is something the rule allows.
 *
 * The track follows from the definition of the rule (railroad-parse.js). What is written as it stands is a rounded box,
 * the name of another rule a square one, what is said in words a hexagon; an exception ("A - B") is written out. The
 * branches of a choice lie below each other, what may be left out has a way over it, what may be repeated a way back
 * under it. A track that gets longer than `room` goes on in a next row. A definition that cannot be read is shown as it
 * was typed, with the place where reading ended. The rules stand below each other in the order of the diagram.
 *
 * Each part of a tree is measured first ({ w, up, down } around the line it stands on, and `leave`: how much lower its
 * line is where it ends) and drawn where its track comes in.
 */
import { softCorners, beforeAlong } from './common.js';
import { parseDefinition, definitionText } from './railroad-parse.js';
import { typedText } from './typed.js';
import { unionRects } from '../geometry.js';

const LEAST = 220;                                                       // room that is left to a part however deep it lies

export function layoutRailroad(chart) {
    const { origin, config } = chart;
    const { room = 860, radius = 8, gap = 14, textWidth = 220, mistake = '' } = config;
    const bend = radius * 2;
    const line = chart.measure('0').h;

    /** What a rule is drawn with: its tracks first, the boxes over them. */
    const penFor = (item) => {
        const { stroke, fill, lineWidth } = item.style;
        const tracks = [];
        const boxes = [];
        const track = (...points) => { tracks.push({ op: 'polyline', points: softCorners(points.map(([x, y]) => ({ x, y })), radius), stroke, lineWidth }); };
        const words = (text, r, italic = false) => { boxes.push(...chart.text(text, { ...r, italic }).ops); };
        return {
            tracks, boxes, track, words,
            /** The head of an arrow to the left, on a way back. */
            back: (x, y) => { tracks.push({ op: 'polygon', points: [{ x: x - 4, y }, { x: x + 3, y: y - 4 }, { x: x + 3, y: y + 4 }], stroke: null, fill: stroke, lineWidth: 0 }); },
            pill: (r) => { boxes.push({ op: 'roundRect', ...r, radius: Math.min(13, r.h / 2), ...chart.paint(item, 0) }); },
            box: (r) => { boxes.push({ op: 'rect', ...r, stroke, fill, lineWidth }); },
            hexagon: ({ x, y, w, h }) => { boxes.push({ op: 'polygon', points: [{ x: x + 9, y }, { x: x + w - 9, y }, { x: x + w, y: y + h / 2 }, { x: x + w - 9, y: y + h }, { x: x + 9, y: y + h }, { x, y: y + h / 2 }], stroke, fill: '--cl-bg-secondary', lineWidth }); },
        };
    };

    /* ── the parts of a definition ── */

    const leaf = (text, shape, padding, italic = false) => {
        const size = chart.measure(text, { width: textWidth, italic });
        const w = Math.max(28, Math.ceil(size.w) + padding * 2), h = Math.max(line, size.h) + 10;
        return { w, up: h / 2, down: h / 2, leave: 0, draw: (pen, x, y) => { pen[shape]({ x, y: y - h / 2, w, h }); pen.words(text, { x: x + (w - textWidth) / 2, y: y - h / 2, w: textWidth, h }, italic); } };
    };
    const nothing = { w: 0, up: 0, down: 0, leave: 0, draw: () => {} };

    /** One after the other; what does not fit into the room goes on in a next row, the last of which leads back up (or, `open`, is the end). */
    const sequence = (items, width, open) => {
        const made = items.map((item) => measure(item, width - bend * 3));
        const rows = [];
        for (const part of made) {
            const row = rows[rows.length - 1];
            if (row && row.w + gap + part.w <= width - bend * 3) { row.w += gap + part.w; row.parts.push(part); } else rows.push({ w: part.w, parts: [part] });
        }
        for (const row of rows) { row.up = Math.max(...row.parts.map((p) => p.up)); row.down = Math.max(...row.parts.map((p) => p.down)); }
        const along = (pen, row, x, y) => {
            row.parts.forEach((part, i) => {
                if (i) { pen.track([x, y], [x + gap, y]); x += gap; }
                part.draw(pen, x, y);
                x += part.w;
            });
            return x;
        };
        if (rows.length === 1) return { w: rows[0].w, up: rows[0].up, down: rows[0].down, leave: 0, draw: (pen, x, y) => { along(pen, rows[0], x, y); } };
        let level = 0;
        rows.forEach((row, i) => {
            if (i) {
                row.lane = level + Math.max(bend, rows[i - 1].down + 10);              // the way back to the left, between two rows
                level = row.lane + Math.max(bend, row.up + 10);
            }
            row.level = level;
        });
        const end = rows[rows.length - 1];
        const wide = Math.max(...rows.map((row) => row.w));
        return {
            w: open ? bend + end.w : bend + wide + bend * 2, up: rows[0].up, down: level + end.down, leave: open ? level : 0, right: bend + wide + bend,
            draw: (pen, x, y) => {
                pen.track([x, y], [x + bend, y]);
                rows.forEach((row, i) => {
                    const to = along(pen, row, x + bend, y + row.level);
                    const next = rows[i + 1];
                    const here = y + row.level;
                    if (next) pen.track([to, here], [to + radius, here], [to + radius, y + next.lane], [x + radius, y + next.lane], [x + radius, y + next.level], [x + bend, y + next.level]);
                    else if (!open) { const up = x + bend + wide + radius * 3; pen.track([to, here], [up, here], [up, y], [up + radius, y]); }
                });
            },
        };
    };
    const choice = (options, width) => {
        const made = options.map((option) => measure(option, width - bend * 2));
        const wide = Math.max(...made.map((part) => part.w));
        let level = 0;
        const levels = made.map((part, i) => { if (i) level += Math.max(bend, made[i - 1].down + 8 + part.up); return level; });
        return {
            w: wide + bend * 2, up: made[0].up, down: level + made[made.length - 1].down, leave: 0,
            draw: (pen, x, y) => {
                const [from, to] = [x + bend, x + bend + wide];
                made.forEach((part, i) => {
                    const at = y + levels[i];
                    // the way down and up again belongs to the last one, the others turn off it: drawn over each other they would look bolder
                    const last = i === made.length - 1;
                    const [enter, leave] = last ? [[[x, y], [x + radius, y]], [[to + radius, y], [to + bend, y]]] : [[[x + radius, at - radius]], [[to + radius, at - radius]]];
                    if (i) pen.track(...enter, [x + radius, at], [from, at]); else pen.track([x, y], [from, y]);
                    part.draw(pen, from, at);
                    if (i) pen.track([from + part.w, at], [to + radius, at], ...leave); else pen.track([from + part.w, y], [to + bend, y]);
                });
            },
        };
    };
    const optional = (item, width) => {
        const part = measure(item, width - bend * 2);
        const over = Math.max(bend, part.up + 10);
        return {
            w: part.w + bend * 2, up: over + 1, down: part.down, leave: 0,
            draw: (pen, x, y) => {
                const to = x + bend + part.w;
                pen.track([x, y], [x + bend, y]);
                pen.track([x, y], [x + radius, y], [x + radius, y - over], [to + radius, y - over], [to + radius, y], [to + bend, y]);
                pen.track([to, y], [to + bend, y]);
                part.draw(pen, x + bend, y);
            },
        };
    };
    const repeated = (item, width) => {
        const part = measure(item, width - bend * 2);
        const under = Math.max(bend, part.down + 10);
        return {
            w: part.w + bend * 2, up: part.up, down: under + 4, leave: 0,
            draw: (pen, x, y) => {
                const to = x + bend + part.w;
                pen.track([x, y], [x + bend, y]);
                pen.track([to, y], [to + radius, y], [to + radius, y + under], [x + radius, y + under], [x + radius, y], [x + bend, y]);
                pen.track([to, y], [to + bend, y]);
                pen.back((x + to + bend) / 2, y + under);
                part.draw(pen, x + bend, y);
            },
        };
    };
    function measure(node, width, open = false) {
        const own = Math.max(LEAST, width);
        switch (node.type) {
            // blanks cannot be seen: they are written between quotes
            case 'terminal': return leaf(node.text.trim() ? node.text : `"${node.text}"`, 'pill', 12);
            case 'name': return leaf(node.text, 'box', 10);
            case 'special': return leaf(node.text, 'hexagon', 16, true);
            case 'except': return leaf(definitionText(node).replace(' - ', ' − '), 'box', 10, true);
            case 'choice': return choice(node.options, own);
            case 'opt': return optional(node.item, own);
            case 'many': return node.from ? repeated(node.item, own) : optional({ ...node, from: 1 }, own);
            default: return node.items.length ? sequence(node.items, own, open) : nothing;
        }
    }

    /* ── a rule ── */

    const START = 6, LEAD = 12;                                          // the two strokes at an end, and the track up to the first part
    const drawTrack = (item, node, x, top) => {
        const pen = penFor(item);
        const made = measure(node, room - (START + LEAD) * 2, true);
        const y = top + Math.max(10, made.up);
        const [from, to] = [x + START + LEAD, x + START + LEAD + made.w];
        const leave = y + made.leave;
        const ends = [[x, y], [x + 4, y], [to + LEAD + 2, leave], [to + LEAD + 6, leave]].map(([at, level]) => ({ op: 'line', x1: at, y1: level - 8, x2: at, y2: level + 8, stroke: item.style.stroke, lineWidth: item.style.lineWidth }));
        pen.track([x + 4, y], [from, y]);
        made.draw(pen, from, y);
        pen.track([to, leave], [to + LEAD + 2, leave]);
        const right = Math.max(to + LEAD + 6, made.right ? from + made.right : 0);
        return { ops: [...pen.tracks, ...ends, ...pen.boxes], rect: { x, y: top, w: right - x, h: Math.max(10, made.up) + Math.max(10, made.down) } };
    };
    const parts = new Map();
    const rules = chart.of('grammarRule');
    let y = origin.y;
    for (const item of rules) {
        const definition = String(item.element.definition ?? '').replace(/\r\n?/g, '\n');
        const name = chart.text(item.element.name, { x: origin.x, y, w: room, align: 'left', valign: 'top', bold: true });
        const label = { x: origin.x, y, w: Math.max(60, name.w), h: Math.max(line, name.h) };
        const top = y + label.h + 8;
        const { node, at } = parseDefinition(definition);
        const track = node ? drawTrack(item, node, origin.x, top) : typedText(chart, item, definition, at, { x: origin.x, y: top, width: room * 0.7, mistake });
        const rect = unionRects([label, track.rect]);
        parts.set(item.id, { rect, label, ops: [...name.ops, ...track.ops] });
        y = rect.y + rect.h + 24;
    }
    const middle = (item) => { const { rect } = parts.get(item.id); return rect.y + rect.h / 2; };
    return { parts, place: (p, { id }) => ({ before: beforeAlong(rules, p.y, middle, id) }) };
}
