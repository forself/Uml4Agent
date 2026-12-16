/**
 * gantt-layout.js — a Gantt chart from the dates of the model (pure, no DOM).
 *
 * Nothing here is positioned by hand: a row's height comes from its place in the order of the rows, a bar's left
 * edge and width from the dates. The scale (diagram.gantt.unit: day | week | month) decides what the header shows
 * and how wide a day is; the calendar shown runs from a little before the first date to a little after the last.
 */
import { font } from './text.js';
import { dayNumber, dateOf, partsOf, isWeekend, startOfWeek, startOfMonth, startOfNextMonth, startOfYear, startOfNextYear } from '../model/dates.js';
import { taskRows, spanOf, progressOf } from '../model/gantt.js';

const UNITS = ['day', 'week', 'month'];
const pad2 = (n) => String(n).padStart(2, '0');

/** Cells of a header tier: [{ from, to (day numbers, to excluded), text }] cut to the days shown. */
function tier(lo, hi, startOf, nextOf, label) {
    const cells = [];
    for (let day = startOf(lo); day <= hi; day = nextOf(day)) {
        const next = nextOf(day);
        cells.push({ from: Math.max(day, lo), to: Math.min(next, hi + 1), text: label(day) });
    }
    return cells;
}

/**
 * @returns {object|null} null when the diagram has no Gantt settings in the legend. Otherwise:
 *   axis { lo, hi, dayWidth, unit, x0 }        the days shown and where day `lo` starts
 *   header { y, tierHeight, tiers: [[{x,w,text}], [{x,w,text}]] }
 *   rows [{ id, y, h, depth, summary, kind, text, font, labelX }], rowOf Map, rowsTop
 *   bars Map id → { x, y, w, h }               the rectangle of each row's bar (a milestone: the box of its diamond)
 *   weekends [{ x, w }], gridLines [x], status (x | null), labelColumn { x, w }, bounds, paint
 *   dateAt(x) → date text, rowAt(y) → row | null
 */
export function layoutGantt(doc, diagram, { notation, style, measurer }) {
    const g = notation.layout?.gantt;
    if (!g) return null;
    const settings = diagram.gantt || {};
    const unit = UNITS.includes(settings.unit) ? settings.unit : 'day';
    const dayWidth = Number(settings.dayWidth) > 0 ? Number(settings.dayWidth) : (g.dayWidth?.[unit] ?? 24);
    const elements = new Map((doc.model?.elements || []).map((e) => [e.id, e]));
    const { rows: order, childrenOf } = taskRows(doc, diagram);
    const spans = new Map(order.map((row) => [row.id, spanOf(row.id, elements, childrenOf)]));

    // the days shown
    const known = [...spans.values()].filter(Boolean);
    const status = dayNumber(settings.statusDate);
    const base = dayNumber(String(doc.meta?.created || '').slice(0, 10)) ?? 0;
    let lo = known.length ? Math.min(...known.map((s) => s.start)) : (status ?? base);
    let hi = known.length ? Math.max(...known.map((s) => s.end)) : lo + (g.emptyDays ?? 21);
    if (status !== null) { lo = Math.min(lo, status); hi = Math.max(hi, status); }
    lo -= g.lead ?? 2;
    hi += g.trail ?? 4;
    if (unit === 'week') { lo = startOfWeek(lo); hi = startOfWeek(hi) + 6; }
    if (unit === 'month') { lo = startOfMonth(lo); hi = startOfNextMonth(hi) - 1; }

    // the column of names
    const plain = font(style.fontSize);
    const bold = font(style.fontSize, { bold: true });
    const lh = measurer.lineHeight(plain);
    const indent = g.indent ?? 16;
    const padding = g.labelPadding ?? 10;
    const labelOf = (row) => String(row.element?.name ?? '');
    const labelW = Math.max(g.minLabelWidth ?? 120, ...order.map((row) => Math.ceil(row.depth * indent + measurer.width(labelOf(row), row.summary ? bold : plain) + padding * 2)));
    const origin = { x: g.origin?.x ?? 40, y: g.origin?.y ?? 50 };
    const x0 = origin.x + labelW;
    const xOf = (day) => x0 + (day - lo) * dayWidth;

    // the header: two tiers
    const tierHeight = g.tierHeight ?? 22;
    const monthLabel = (day) => { const p = partsOf(day); return `${p.year}-${pad2(p.month)}`; };
    const cells = unit === 'month'
        ? [tier(lo, hi, startOfYear, startOfNextYear, (day) => String(partsOf(day).year)), tier(lo, hi, startOfMonth, startOfNextMonth, (day) => pad2(partsOf(day).month))]
        : unit === 'week'
            ? [tier(lo, hi, startOfMonth, startOfNextMonth, monthLabel), tier(lo, hi, startOfWeek, (day) => startOfWeek(day) + 7, (day) => { const p = partsOf(day); return `${pad2(p.month)}-${pad2(p.day)}`; })]
            : [tier(lo, hi, startOfMonth, startOfNextMonth, monthLabel), tier(lo, hi, (day) => day, (day) => day + 1, (day) => String(partsOf(day).day))];
    const tiers = cells.map((list) => list.map((cell) => ({ x: xOf(cell.from), w: (cell.to - cell.from) * dayWidth, text: cell.text, textWidth: measurer.width(cell.text, plain) })));
    const headerH = tierHeight * 2;
    const rowsTop = origin.y + headerH;

    // rows and bars
    const rowHeight = g.rowHeight ?? 30;
    const barHeight = Math.min(g.barHeight ?? 16, rowHeight - 4);
    const rows = [];
    const bars = new Map();
    const rowOf = new Map();
    order.forEach((row, i) => {
        const y = rowsTop + i * rowHeight;
        const span = spans.get(row.id);
        const kind = row.element.kind === 'milestone' ? 'milestone' : row.summary ? 'summary' : 'task';
        const entry = {
            id: row.id, index: i, y, h: rowHeight, depth: row.depth, parent: row.parent, summary: row.summary, kind, span,
            text: labelOf(row), font: row.summary ? bold : plain, labelX: origin.x + padding + row.depth * indent, labelY: y + (rowHeight - lh) / 2,
            progress: kind === 'milestone' ? 0 : progressOf(row.id, elements, childrenOf), assignee: String(row.element.assignee ?? ''),
        };
        rows.push(entry);
        rowOf.set(row.id, entry);
        const top = y + (rowHeight - barHeight) / 2;
        if (!span) { bars.set(row.id, { x: x0 + 2, y: top, w: Math.max(8, dayWidth), h: barHeight, undated: true }); return; }
        if (kind === 'milestone') bars.set(row.id, { x: xOf(span.start) + dayWidth / 2 - barHeight / 2, y: top, w: barHeight, h: barHeight });
        else bars.set(row.id, { x: xOf(span.start), y: top, w: Math.max(2, (span.end - span.start + 1) * dayWidth), h: barHeight });
    });

    // weekends are shaded where a day is wide enough to tell; grid lines follow the lower tier
    const weekends = [];
    if (settings.weekends !== false && unit !== 'month') {
        for (let day = lo; day <= hi; day += 1) {
            if (!isWeekend(day)) continue;
            const prev = weekends[weekends.length - 1];
            if (prev && Math.abs(prev.x + prev.w - xOf(day)) < 0.01) prev.w += dayWidth; else weekends.push({ x: xOf(day), w: dayWidth });
        }
    }
    const width = (hi - lo + 1) * dayWidth;
    const height = headerH + Math.max(1, rows.length) * rowHeight;
    const bounds = { x: origin.x, y: origin.y, w: labelW + width, h: height };
    return {
        axis: { lo, hi, dayWidth, unit, x0 },
        header: { y: origin.y, tierHeight, tiers },
        labelColumn: { x: origin.x, w: labelW }, rows, rowOf, rowsTop, rowHeight, bars, weekends,
        gridLines: tiers[1].map((cell) => cell.x).filter((x) => x > x0 + 0.01),
        status: status === null ? null : xOf(status + 1),
        bounds, link: g.link ?? 8, paint: { ...(g.paint || {}) }, lineHeight: lh, font: plain,
        /** The date under a world x (clamped to the days shown). */
        dateAt: (x) => dateOf(Math.min(hi, Math.max(lo, lo + Math.floor((x - x0) / dayWidth)))),
        /** The row under a world y, or null. */
        rowAt: (y) => rows[Math.floor((y - rowsTop) / rowHeight)] || null,
    };
}

/**
 * The path of a dependency between two bars. type = FS | SS | FF | SF: where it leaves the first (F = its end, S =
 * its start) and where it enters the second. It leaves and enters level, and drops between the rows in between.
 */
export function ganttLinkPath(type, a, b, { lead = 8, rowHeight = 30 } = {}) {
    const leaveEnd = type[0] !== 'S';
    const enterStart = type[1] !== 'F';
    const from = { x: leaveEnd ? a.x + a.w : a.x, y: a.y + a.h / 2 };
    const to = { x: enterStart ? b.x : b.x + b.w, y: b.y + b.h / 2 };
    const out = leaveEnd ? 1 : -1;            // which way it leaves the first bar
    const into = enterStart ? 1 : -1;         // which way it travels as it enters the second
    const x1 = from.x + out * lead;
    const x2 = to.x - into * lead;
    if (Math.abs(from.y - to.y) < 0.5) return [from, to];
    if (out !== into) {
        // out and back in on the same side: one turn round the further of the two
        const x = out > 0 ? Math.max(x1, x2) : Math.min(x1, x2);
        return [from, { x, y: from.y }, { x, y: to.y }, to];
    }
    if ((x2 - x1) * out >= 0) return [from, { x: x1, y: from.y }, { x: x1, y: to.y }, to];
    // the second bar begins before the first one lets go: through the gap between the rows
    const gap = to.y > from.y ? a.y + a.h + (rowHeight - a.h) / 2 : a.y - (rowHeight - a.h) / 2;
    return [from, { x: x1, y: from.y }, { x: x1, y: gap }, { x: x2, y: gap }, { x: x2, y: to.y }, to];
}
