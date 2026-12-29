/**
 * matrix.js — a matrix of cells with bullet points: SWOT, Ansoff and the like.
 *
 * The cells fill a grid row by row in the order of the diagram, chart.matrixColumns of them side by side (two, when
 * nothing is said); a row is as high as its fullest cell needs. What the columns and the rows stand for is written above
 * and left of them when chart.columnTitles / chart.rowTitles say it; "-" leaves one out.
 * An item is dropped into the cell under it, between the items there; a cell takes the place of the one it is dropped on.
 */
import { beforeAlong, nearest } from './common.js';
import { clamp } from '../geometry.js';

const titles = (list) => (Array.isArray(list) ? list : []).map((title) => (String(title).trim() === '-' ? '' : String(title)));
const outside = (r, p) => Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.w), Math.max(r.y - p.y, 0, p.y - r.y - r.h));

export function layoutMatrix(chart) {
    const { settings, origin, config } = chart;
    const { cellWidth = 260, minHeight = 96, padding = 12, gap = 6, titleWidth = 110 } = config;
    const cells = chart.of('matrixCell');
    const columns = clamp(Math.round(settings.matrixColumns) || 2, 1, 12);
    const above = titles(settings.columnTitles).slice(0, columns);
    const beside = titles(settings.rowTitles);
    const line = chart.measure('0').h;
    const bullet = 14;                                                   // from the left end of an item to its text
    const inner = cellWidth - padding * 2;

    // ── the titles take what they need ──
    const wide = { width: titleWidth, bold: true };
    const left = beside.some(Boolean) ? Math.ceil(Math.max(...beside.map((title) => chart.measure(title, wide).w))) + padding : 0;
    const high = Math.max(0, ...above.map((title) => chart.measure(title, { width: cellWidth - 8, bold: true }).h));
    const x0 = origin.x + left;
    const y0 = origin.y + (high ? high + 8 : 0);

    // ── the rows: as high as the fullest cell in them (and as its title) ──
    const inside = (cell) => chart.members(cell.id).filter((item) => item.kind === 'matrixItem');
    const heading = (cell) => Math.max(line, chart.measure(cell.element.name, { width: inner, bold: true, size: 1 }).h);
    const itemHeight = (item) => Math.max(line, chart.measure(item.element.name, { width: inner - bullet }).h);
    const needs = (cell) => padding * 2 + heading(cell) + inside(cell).reduce((sum, item) => sum + itemHeight(item) + 6, 4);
    const rows = [];
    for (let i = 0; i < cells.length; i += columns) {
        const title = beside[rows.length] ? chart.measure(beside[rows.length], wide).h + 8 : 0;
        const top = rows.length ? rows[rows.length - 1].top + rows[rows.length - 1].h + gap : y0;
        rows.push({ top, h: Math.max(minHeight, title, ...cells.slice(i, i + columns).map(needs)) });
    }

    // ── drawing ──
    const parts = new Map();
    const back = [];
    above.forEach((title, i) => { back.push(...chart.text(title, { x: x0 + i * (cellWidth + gap) + 4, y: origin.y, w: cellWidth - 8, h: high, valign: 'bottom', bold: true }).ops); });
    rows.forEach((row, i) => { back.push(...chart.text(beside[i] || '', { x: origin.x, y: row.top, w: left - padding, h: row.h, align: 'right', bold: true }).ops); });
    const boxes = cells.map((cell, i) => {
        const row = rows[Math.floor(i / columns)];
        const rect = { x: x0 + (i % columns) * (cellWidth + gap), y: row.top, w: cellWidth, h: row.h };
        const name = { x: rect.x + padding, y: rect.y + padding, w: inner, h: heading(cell) };
        parts.set(cell.id, {
            rect, behind: true, label: name,
            ops: [{ op: 'rect', ...rect, ...chart.paint(cell) }, ...chart.text(cell.element.name, { ...name, align: 'left', valign: 'top', bold: true, size: 1 }).ops],
        });
        let y = name.y + name.h + 4;
        for (const item of inside(cell)) {
            const box = { x: name.x, y: y + 3, w: inner, h: itemHeight(item) };
            const text = { x: box.x + bullet, y: box.y, w: inner - bullet, h: box.h };
            parts.set(item.id, {
                rect: box, label: text,
                ops: [
                    { op: 'ellipse', cx: box.x + 5, cy: box.y + line / 2, rx: 2.5, ry: 2.5, fill: chart.mark(item, chart.slot(cell)), stroke: null, lineWidth: 0 },
                    ...chart.text(item.element.name, { ...text, align: 'left', valign: 'top' }).ops,
                ],
            });
            y = box.y + box.h + 3;
        }
        return { id: cell.id, rect, items: inside(cell) };
    });
    // nothing on it yet: the grid the cells will fill
    if (!cells.length) for (let i = 0; i < columns; i += 1) back.push({ op: 'rect', x: x0 + i * (cellWidth + gap), y: y0, w: cellWidth, h: minHeight, stroke: '--cl-border', fill: null, lineWidth: 1, dash: [4, 4] });

    const middle = (item) => { const { rect } = parts.get(item.id); return rect.y + rect.h / 2; };
    /** The place in the grid under a point: 0 for the first cell. */
    const slotAt = (p) => {
        const column = clamp(Math.floor((p.x - x0) / (cellWidth + gap)), 0, columns - 1);
        const row = rows.findIndex(({ top, h }) => p.y < top + h + gap / 2);
        return (row < 0 ? rows.length : row) * columns + column;
    };
    const others = (list, id) => list.filter((one) => one.id !== id);
    return {
        parts, back,
        place: (p, { kind, id }) => {
            if (kind === 'matrixCell') return { container: null, before: others(cells, id)[slotAt(p)]?.id ?? null };
            const box = nearest(boxes, ({ rect }) => outside(rect, p));
            return box ? { container: box.id, before: beforeAlong(box.items, p.y, middle, id) } : {};
        },
        nudge: (id, dx, dy) => {
            const owner = chart.owner(id);
            if (chart.item(id).kind === 'matrixCell') {
                const to = cells.findIndex((cell) => cell.id === id) + dx + dy * columns;
                return to >= 0 && to < cells.length ? { container: null, before: others(cells, id)[to]?.id ?? null } : null;
            }
            const at = boxes.findIndex((box) => box.id === owner);
            const place = at < 0 ? 0 : boxes[at].items.findIndex((item) => item.id === id);
            // across: into the cell beside it, at the same height of the list; up and down: a place in its own list
            const box = boxes[at < 0 ? 0 : at + dx];
            const to = place + dy;
            if (!box || to < 0 || (box.id === owner && to >= box.items.length)) return null;
            return { container: box.id, before: others(box.items, id)[to]?.id ?? null };
        },
    };
}
