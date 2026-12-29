/**
 * pie.js — the pie chart: slices as large as their share, clockwise from twelve o'clock in the order of the diagram.
 *
 * The share is written in the slice (beside the name when the slice is too narrow), the name outside it, joined to the
 * slice by a line where it had to move to keep clear of the others. chart.donut leaves the middle open for the total;
 * chart.values writes the value after the name. A slice without a value above zero has no place in the pie.
 */
import { sector, polar, numberText, beforeAlong } from './common.js';
import { boundsOfPoints } from '../geometry.js';

const TURN = Math.PI * 2;
const TOP = -Math.PI / 2;
const wrap = (angle) => ((angle % TURN) + TURN) % TURN;

export function layoutPie(chart) {
    const { style, settings, origin, config } = chart;
    const { radius: r = 120, hole = 0.58, gap = 22, nameWidth = 150 } = config;
    const slices = chart.of('pieSlice').filter((item) => item.element.value > 0);
    const total = slices.reduce((sum, item) => sum + item.element.value, 0);
    const inner = settings.donut ? r * hole : 0;
    const cx = origin.x + nameWidth + gap + r;
    const lineHeight = chart.measure('0').h;

    // ── the shares ──
    let angle = 0;
    const shares = slices.map((item) => {
        const from = angle;
        angle += (item.element.value / total) * TURN;
        return { item, id: item.id, from, to: angle, mid: (from + angle) / 2, share: item.element.value / total };
    });

    // ── the names: a column on each side, each name at the height of its slice, pushed apart where they would meet ──
    for (const s of shares) {
        const percent = `${numberText(s.share * 100, s.share < 0.1 ? 1 : 0)}%`;
        const size = chart.measure(percent, { bold: true });
        const at = inner ? (r + inner) / 2 : r * 0.66;
        const wide = s.share >= 0.999 ? Infinity : 2 * at * Math.sin(Math.min(Math.PI / 2, (s.to - s.from) / 2));
        s.percent = wide > size.w + 6 && wide > size.h + 4 ? { text: percent, at } : null;
        const name = String(s.item.element.name ?? '');
        s.name = [name, settings.values === true ? `(${numberText(s.item.element.value)})` : '', s.percent ? '' : percent].filter(Boolean).join(' ');
        s.size = chart.measure(s.name, { width: nameWidth });
        s.right = Math.sin(s.mid) >= 0;
        s.y = -Math.cos(s.mid) * (r + gap * 0.7);
    }
    const spread = (list) => {
        list.sort((a, b) => a.y - b.y);
        const room = (a, b) => (a.size.h + b.size.h) / 2 + 4;
        for (let i = 1; i < list.length; i += 1) list[i].y = Math.max(list[i].y, list[i - 1].y + room(list[i - 1], list[i]));
        const over = list.length ? Math.max(0, list[list.length - 1].y - Math.max(r, -list[0].y)) : 0;
        if (over) {
            list[list.length - 1].y -= over;
            for (let i = list.length - 2; i >= 0; i -= 1) list[i].y = Math.min(list[i].y, list[i + 1].y - room(list[i], list[i + 1]));
        }
        return list;
    };
    const sides = [spread(shares.filter((s) => s.right)), spread(shares.filter((s) => !s.right))];
    const top = Math.min(-r, ...sides.flat().map((s) => s.y - s.size.h / 2));
    const cy = origin.y - top;

    // ── drawing ──
    const parts = new Map();
    for (const s of shares) {
        const polygon = sector(cx, cy, inner, r, TOP + s.from, TOP + s.to);
        const ops = [{ op: 'polygon', points: polygon, ...chart.paint(s.item) }];
        if (s.percent) {
            const p = polar(cx, cy, s.share >= 0.999 && !inner ? 0 : s.percent.at, TOP + s.mid);
            ops.push(...chart.text(s.percent.text, { x: p.x, y: p.y, bold: true }).ops);
        }
        const sign = s.right ? 1 : -1;
        const edge = polar(cx, cy, r, TOP + s.mid);
        const end = { x: cx + sign * (r + gap - 6), y: cy + s.y };
        const text = chart.text(s.name, { x: s.right ? cx + r + gap : cx - r - gap - nameWidth, y: end.y, w: nameWidth, align: s.right ? 'left' : 'right' });
        ops.push({ op: 'polyline', points: [edge, polar(cx, cy, r + 8, TOP + s.mid), end], stroke: '--cl-text-secondary', lineWidth: 1 }, ...text.ops);
        parts.set(s.id, { rect: boundsOfPoints(polygon), polygon, ops, label: text.rect || { x: end.x, y: end.y - lineHeight / 2, w: 1, h: lineHeight } });
    }
    const back = [];
    if (!shares.length) back.push({ op: 'ellipse', cx, cy, rx: r, ry: r, stroke: '--cl-text-secondary', fill: null, lineWidth: 1, dash: [4, 4] });
    else if (inner) back.push(...chart.text(numberText(total), { x: cx, y: cy, size: 6, bold: true }).ops);

    return {
        parts, back, bounds: { x: cx - r, y: cy - r, w: r * 2, h: r * 2 },
        place: (p, { id }) => ({ before: beforeAlong(shares, wrap(Math.atan2(p.y - cy, p.x - cx) - TOP), (s) => s.mid, id) }),
    };
}
