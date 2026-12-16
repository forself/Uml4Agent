/**
 * gantt.js — the background of a Gantt chart as drawing ops: header, weekends, grid, the column of names, the status
 * date. The bars themselves are nodes (shapes.js emitGanttBar) and the dependencies edges, so they are selected and
 * edited like everything else. Returns hit areas for the names: clicking a name picks its row.
 */
export function emitGantt(gantt, { style }) {
    const ops = [];
    const hits = [];
    const { bounds: b, axis, header, labelColumn, rows, rowsTop, paint } = gantt;
    const grid = { stroke: paint.grid || style.stroke, lineWidth: 1 };
    const frame = { stroke: style.stroke, lineWidth: 1 };
    const bottom = b.y + b.h;
    const right = b.x + b.w;
    // weekends behind everything
    for (const w of gantt.weekends) ops.push({ op: 'rect', x: w.x, y: rowsTop, w: w.w, h: bottom - rowsTop, stroke: null, fill: paint.weekend || null, lineWidth: 0, gantt: 'weekend' });
    for (const x of gantt.gridLines) ops.push({ op: 'line', x1: x, y1: header.y + header.tierHeight, x2: x, y2: bottom, ...grid, gantt: 'grid' });
    rows.forEach((row, i) => { if (i) ops.push({ op: 'line', x1: b.x, y1: row.y, x2: right, y2: row.y, ...grid, gantt: 'row' }); });
    // header: two tiers of cells; a text that does not fit its cell is left out
    header.tiers.forEach((cells, t) => {
        const y = header.y + t * header.tierHeight;
        for (const cell of cells) {
            ops.push({ op: 'rect', x: cell.x, y, w: cell.w, h: header.tierHeight, ...grid, fill: null, gantt: 'header' });
            if (cell.textWidth === undefined || cell.textWidth + 4 <= cell.w) {
                ops.push({ op: 'text', x: cell.x + cell.w / 2, y: y + (header.tierHeight - gantt.lineHeight) / 2, text: cell.text, font: gantt.font, color: style.text, align: 'center', baseline: 'top', underline: false, gantt: t ? 'tick' : 'period', clipWidth: cell.w });
            }
        }
    });
    // the column of names
    for (const row of rows) {
        ops.push({ op: 'text', x: row.labelX, y: row.labelY, text: row.text, font: row.font, color: style.text, align: 'left', baseline: 'top', underline: false, gantt: 'name', row: row.id });
        hits.push({ kind: 'node', id: row.id, elementKind: row.kind === 'milestone' ? 'milestone' : 'task', name: row.text, shape: 'rect', x: labelColumn.x, y: row.y, w: labelColumn.w, h: row.h, part: 'label' });
    }
    ops.push({ op: 'rect', x: b.x, y: b.y, w: b.w, h: b.h, ...frame, fill: null, gantt: 'frame' });
    ops.push({ op: 'line', x1: axis.x0, y1: b.y, x2: axis.x0, y2: bottom, ...frame, gantt: 'frame' });
    ops.push({ op: 'line', x1: b.x, y1: rowsTop, x2: right, y2: rowsTop, ...frame, gantt: 'frame' });
    if (gantt.status !== null) ops.push({ op: 'line', x1: gantt.status, y1: header.y + header.tierHeight, x2: gantt.status, y2: bottom, stroke: paint.status || style.stroke, lineWidth: 1.5, dash: [5, 3], gantt: 'status' });
    return { ops, hits };
}
