/**
 * packet.js — the packet diagram: the fields of a message one after the other, each as wide as it has bits.
 *
 * A row holds chart.bitsPerRow bits (32). Above each field stand the numbers of its first and its last bit. A field that
 * does not end with the row goes on in the next one: its name stands in its largest piece, the others are open where
 * they were cut and name it faintly. Of a field that fills many rows only a few are drawn: the numbers of the bits say
 * how many are left out.
 */
import { sizesOf, beforeAlong } from './common.js';
import { clamp } from '../geometry.js';

const FAINT = '--cl-text-secondary';

export function layoutPacket(chart) {
    const { settings, origin, config } = chart;
    const size = sizesOf(chart, { width: 640, bit: 24, height: 34 });
    const { lines = 6, rows: most = 3 } = config;
    const perRow = Math.max(1, Math.floor(settings.bitsPerRow) || 32);
    const pad = size.height * 0.12;
    const inside = (w) => w - pad;

    // ── the bits of each field ──
    let bit = 0;
    const fields = chart.of('packetField').map((item) => {
        const bits = item.element.bits >= 1 ? Math.floor(item.element.bits) : 8;
        const field = { item, id: item.id, from: bit, to: bit + bits, mid: bit + bits / 2, pieces: [] };
        bit += bits;
        return field;
    });

    // ── the rows, and the piece of a field in each ──
    const rows = [];
    for (const field of fields) {
        const last = Math.floor((field.to - 1) / perRow);
        for (let index = Math.floor(field.from / perRow), drawn = 0; index <= last; index += 1, drawn += 1) {
            if (drawn === most - 1 && last - index >= 2) {
                field.pieces.push(rows[rows.push({ index, field, folded: true }) - 1]);       // the middle of a long field
                index = last;
            }
            let row = rows[rows.length - 1];
            if (row?.index !== index) rows.push(row = { index, pieces: [] });
            const first = index * perRow;
            const piece = { row, from: Math.max(field.from, first), to: Math.min(field.to, first + perRow) };
            row.pieces.push(piece);
            field.pieces.push(piece);
        }
        field.main = field.pieces.reduce((best, piece) => (!piece.folded && piece.to - piece.from > best.to - best.from ? piece : best));
        field.main.bits = field.main.to - field.main.from;
    }

    // ── the width of a bit: the numbers above a piece stand apart, and no word is broken that fits when bits are a little wider ──
    const digits = chart.measure('0', { size: -2 });
    const numbers = (piece) => {
        const [first, last] = [piece.from, piece.to - 1].map((at) => chart.measure(at, { size: -2 }).w);
        const bits = piece.to - piece.from;
        return bits === 1 ? first + pad * 1.5 : (first + last + pad * 2.5) / bits;
    };
    const longest = (field, how) => Math.max(0, ...String(field.item.element.name ?? '').split(/\s+/).map((word) => chart.measure(word, how).w));
    const words = fields.map((field) => (longest(field, { size: -2 }) + pad + 1) / field.main.bits).filter((width) => width <= size.bit * 1.5);
    const cell = Math.max(size.width / perRow, size.bit, ...words, ...fields.flatMap((field) => field.pieces.filter((piece) => !piece.folded).map(numbers)));
    // a name is written smaller before one of its words is broken; fields of the same width are written alike
    const small = new Set(fields.filter((field) => longest(field) > inside(field.main.bits * cell)).map((field) => field.main.bits));
    for (const field of fields) {
        const { main } = field;
        field.naming = { width: inside(main.bits * cell), size: small.has(main.bits) ? -2 : 0, maxLines: lines };
        main.row.tall = Math.max(main.row.tall ?? 0, chart.measure(field.item.element.name, field.naming).h);
    }
    let y = origin.y;
    for (const row of rows) {
        row.y = y;
        row.top = row.folded ? y : y + digits.h + 1;
        row.h = row.folded ? digits.h : Math.max(size.height, (row.tall ?? 0) + pad * 2);
        y = row.top + row.h + pad * 2;
        row.end = y;
    }

    // ── drawing ──
    const parts = new Map();
    const back = [];
    const left = (at) => origin.x + (at % perRow) * cell;
    for (const field of fields) {
        const { item, main, pieces } = field;
        const paint = chart.paint(item);
        const ops = [];
        let label = null;
        const outline = { stroke: paint.stroke, lineWidth: paint.lineWidth };
        for (const piece of pieces) {
            if (piece.folded) {
                piece.rect = { x: origin.x + 1, y: piece.top, w: perRow * cell - 2, h: piece.h };
                ops.push({ op: 'rect', ...piece.rect, ...paint, stroke: null }, ...chart.text('⋮', { ...piece.rect, size: 2, bold: true, color: FAINT }).ops);
                continue;
            }
            const { row } = piece;
            // (a pixel on each side: two fields never touch)
            const x = left(piece.from) + 1;
            const rect = { x, y: row.top, w: (piece.to - piece.from) * cell - 2, h: row.h };
            piece.rect = rect;
            const [x2, y2] = [rect.x + rect.w, rect.y + rect.h];
            ops.push({ op: 'rect', ...rect, ...paint, stroke: null });
            ops.push({ op: 'line', x1: x, y1: rect.y, x2, y2: rect.y, ...outline }, { op: 'line', x1: x, y1: y2, x2, y2, ...outline });
            for (const [cut, at] of [[piece.from > field.from, x], [piece.to < field.to, x2]]) ops.push({ op: 'line', x1: at, y1: rect.y, x2: at, y2, ...outline, ...(cut ? { dash: [2, 3], lineWidth: 1 } : {}) });
            const inner = { ...rect, x: rect.x + (rect.w - inside(rect.w + 2)) / 2, w: inside(rect.w + 2) };
            const name = item.element.name ?? '';
            if (piece === main) {
                const text = chart.text(name, { ...inner, ...field.naming });
                label = text.rect || rect;
                ops.push(...text.ops);
            } else ops.push(...chart.text(piece.from < main.from ? `${name} …` : `… ${name}`, { ...inner, size: -2, italic: true, maxLines: 1, color: FAINT }).ops);
            const number = (at, align) => ops.push(...chart.text(at, { x: align === 'right' ? x2 - pad / 2 : align === 'left' ? x + pad / 2 : x + rect.w / 2, y: row.y, valign: 'top', align, size: -2, color: FAINT }).ops);
            if (piece.to - piece.from === 1) number(piece.from, 'center');
            else { number(piece.from, 'left'); number(piece.to - 1, 'right'); }
        }
        const part = { rect: main.rect, ops, label };
        if (pieces.length > 1) {
            // over several rows: from the beginning of the first piece round to the end of the last, like a marked text
            const [head, tail] = [pieces[0].rect, pieces[pieces.length - 1].rect];
            const above = pieces[pieces.length - 2].rect;
            part.polygon = [
                [head.x, head.y], [head.x + head.w, head.y], [head.x + head.w, above.y + above.h], [tail.x + tail.w, above.y + above.h],
                [tail.x + tail.w, tail.y + tail.h], [tail.x, tail.y + tail.h], [tail.x, pieces[1].rect.y], [head.x, pieces[1].rect.y],
            ].map(([px, py]) => ({ x: px, y: py }));
        }
        parts.set(item.id, part);
    }
    if (!fields.length) back.push({ op: 'rect', x: origin.x, y: origin.y + digits.h, w: perRow * cell, h: size.height, stroke: FAINT, fill: null, lineWidth: 1, dash: [4, 4] });

    return {
        parts, back, bounds: { x: origin.x, y: origin.y, w: perRow * cell, h: size.height },
        place: (p, { id }) => {
            const row = rows.find((one) => p.y < one.end) || rows[rows.length - 1];
            if (!row) return { before: null };
            const value = row.folded ? row.field.mid : row.index * perRow + clamp((p.x - origin.x) / cell, 0, perRow);
            return { before: beforeAlong(fields, value, (field) => field.mid, id) };
        },
    };
}
