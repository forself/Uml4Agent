/**
 * data-cards.js — JSON & YAML diagrams: what a text says, as cards.
 *
 * A map is a card with a row for every key, a list one with a row for every item, counted from 0 as in a path. What is a
 * map or a list itself is a card of its own further right, joined to its row; a folded or an empty one is not opened:
 * `{ 3 }` says how many entries there are, `{ }` that there are none. A text that would be read as something else
 * without its quotes ("7", "") keeps them. A card stands beside its row where there is room, else as high as the cards
 * above it allow; the cards of one level stand in one column, in the order of the text, so no two lines cross.
 *
 * The data are read from the content of the item (data-parse.js). One that cannot be read is shown as it was typed, with
 * the place where reading ended. Of very much data the cards nearest to the beginning are drawn, `rows` rows in all.
 */
import { beforeAlong, ease, sizesOf } from './common.js';
import { parseData, pathKeys, typeOfPlain } from './data-parse.js';
import { typedText } from './typed.js';
import { unionRects } from '../geometry.js';

const LINES = 4;                                                         // of a text; longer ones end in …
const AROUND = 12;                                                       // lines that are shown about a place that cannot be read

export function layoutData(chart) {
    const { origin, config } = chart;
    const { rows: most = 1200, mistake = '' } = config;
    const { keyWidth, textWidth, padding, gap, between } = sizesOf(chart, { keyWidth: 160, textWidth: 260, padding: 8, gap: 56, between: 14 });
    const line = chart.measure('0').h;

    /* ── what is written in a row ── */

    const count = (value, open, close) => (value.entries.length ? `${open} ${value.entries.length} ${close}` : `${open} ${close}`);
    const written = (value) => {
        if (value.type === 'map') return { text: count(value, '{', '}'), faint: true };
        if (value.type === 'list') return { text: count(value, '[', ']'), faint: true };
        if (value.type === 'null') return { text: value.text || 'null', faint: true };
        const plain = value.type !== 'text' || (typeOfPlain(value.text) === 'text' && value.text === value.text.trim());
        return { text: plain ? value.text : `"${value.text}"` };
    };

    /** The cards of what a text says, nearest to the beginning first: [{ depth, from: the row it hangs on, rows }]. */
    const cardsOf = (value, folded) => {
        const isFolded = (path) => folded.size > 0 && folded.has(JSON.stringify(path));
        const cards = [{ value, depth: 0, path: [], from: null }];
        let left = most;
        for (let i = 0; i < cards.length; i += 1) {
            const card = cards[i];
            if (left < 1) { card.from.card = null; continue; }           // no room: its row says how much there is
            const entries = !card.value.entries?.length || (!i && isFolded([])) ? [{ value: card.value }] : card.value.entries;
            const single = entries !== card.value.entries;               // one value that stands for itself
            card.rows = entries.slice(0, left).map((entry, k) => {
                const path = single ? [] : [...card.path, entry.key ?? String(k)];
                const row = { card: null, value: entry.value, key: single ? null : entry.key ?? String(k), counted: entry.key === undefined };
                if (!single && entry.value.entries?.length && !isFolded(path)) cards.push(row.card = { value: entry.value, depth: card.depth + 1, path, from: row });
                return row;
            });
            if (entries.length > left) card.rows.push({ card: null, value: { type: 'null', text: `… ${entries.length - left}` }, key: null });
            left -= entries.length;
        }
        return cards.filter((card) => card.rows);
    };

    const drawCards = (item, cards, x, top) => {
        const paint = chart.paint(item, 0);
        const columns = [];
        for (const card of cards) {
            for (const row of card.rows) {
                // (what is a card of its own only says its !tag here)
                Object.assign(row, row.card ? { text: row.value.tag || '', faint: true } : written(row.value));
                if (row.key !== null && !row.key.trim()) row.key = `"${row.key}"`;
                row.keySize = chart.measure(row.key ?? '', { width: keyWidth, maxLines: LINES });
                row.size = chart.measure(row.text, { width: textWidth, maxLines: LINES, italic: row.faint, keep: true });
                row.h = Math.max(line, row.keySize.h, row.size.h) + padding;
            }
            card.keys = card.rows.some((row) => row.key !== null) ? Math.max(...card.rows.map((row) => row.keySize.w)) + padding * 2 : 0;
            card.w = card.keys + Math.max(padding * 3, Math.max(...card.rows.map((row) => row.size.w)) + padding * 2);
            card.h = card.rows.reduce((sum, row) => sum + row.h, 0);
            const column = columns[card.depth] ||= { w: 0, y: top };
            column.w = Math.max(column.w, card.w);
        }
        let across = x;
        for (const column of columns) { column.x = across; across += column.w + gap; }
        const lines = [];
        const ops = [];
        for (const card of cards) {
            const column = columns[card.depth];
            const first = card.rows[0].h / 2;
            card.x = column.x;
            card.y = Math.max(column.y, card.from ? card.from.middle - first : top);
            column.y = card.y + card.h + between;
            if (card.from) {
                const before = columns[card.depth - 1];
                const edge = { x: before.x + before.w, y: card.from.middle };           // past the widest card of its column, then over
                lines.push({ op: 'polyline', points: [{ x: card.from.end, y: card.from.middle }, ...ease(edge, { x: card.x, y: card.y + first })], stroke: paint.stroke, lineWidth: 1.25 });
                lines.push({ op: 'ellipse', cx: card.from.end, cy: card.from.middle, rx: 3, ry: 3, stroke: null, fill: paint.stroke, lineWidth: 0 });
            }
            ops.push({ op: 'rect', x: card.x, y: card.y, w: card.w, h: card.h, stroke: null, fill: chart.style.fill, lineWidth: 0 });
            if (card.keys) ops.push({ op: 'rect', x: card.x, y: card.y, w: card.keys, h: card.h, ...paint, stroke: null, lineWidth: 0 });
            let y = card.y;
            card.rows.forEach((row, i) => {
                if (i) ops.push({ op: 'line', x1: card.x, y1: y, x2: card.x + card.w, y2: y, stroke: '--cl-border', lineWidth: 1 });
                const box = { y, h: row.h, align: 'left', maxLines: LINES };
                if (row.key !== null) ops.push(...chart.text(row.key, { ...box, x: card.x + padding, w: keyWidth, ...(row.counted ? { color: '--cl-text-secondary' } : {}) }).ops);
                ops.push(...chart.text(row.text, { ...box, x: card.x + card.keys + padding, w: textWidth, keep: true, ...(row.faint ? { italic: true, color: '--cl-text-secondary' } : {}) }).ops);
                row.middle = y + row.h / 2;
                row.end = card.x + card.w;
                y += row.h;
            });
            ops.push({ op: 'rect', x: card.x, y: card.y, w: card.w, h: card.h, stroke: paint.stroke, fill: null, lineWidth: paint.lineWidth });
        }
        return { ops: [...ops, ...lines], rect: unionRects(cards.map(({ x: left, y, w, h }) => ({ x: left, y, w, h }))) };
    };

    const parts = new Map();
    const items = chart.of('dataText');
    let y = origin.y;
    for (const item of items) {
        const content = String(item.element.content ?? '').replace(/\r\n?/g, '\n');
        const folded = new Set((item.element.folded || []).map(pathKeys).filter(Boolean).map((keys) => JSON.stringify(keys)));
        const name = chart.text(item.element.name, { x: origin.x, y, w: textWidth * 2, align: 'left', valign: 'top', bold: true });
        const label = { x: origin.x, y, w: Math.max(60, name.w), h: Math.max(line, name.h) };
        const top = name.h ? y + label.h + 6 : y;
        const { value, at } = parseData(content);
        const drawn = at === undefined
            ? drawCards(item, cardsOf(value ?? { type: 'null', text: ' ' }, folded), origin.x, top)
            : typedText(chart, item, content, at, { x: origin.x, y: top, width: textWidth * 2, mistake, around: AROUND });
        const rect = unionRects([drawn.rect, ...(name.h ? [label] : [])]);
        parts.set(item.id, { rect, label, ops: [...name.ops, ...drawn.ops] });
        y = rect.y + rect.h + between * 2;
    }
    const middle = (item) => { const { rect } = parts.get(item.id); return rect.y + rect.h / 2; };
    return { parts, place: (p, { id }) => ({ before: beforeAlong(items, p.y, middle, id) }) };
}
