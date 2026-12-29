/**
 * journey.js — the user journey: what someone goes through, step by step from left to right, and how well each step goes.
 *
 * The sections are headings over their tasks (a task may also stand in none). Under every task is a face at the height
 * of its score, from 5 (well) down to 1 (badly), and a line joins the faces. Below that every actor has a row of dots,
 * one under each task the actor takes part in, with the name beside it: it can be read without the colours.
 */
import { sizesOf, beforeAlong, curve } from './common.js';
import { clamp } from '../geometry.js';

const BEST = 5;
const QUIET = '--cl-text-secondary';
const LOOSE = '--cl-blue-grey-400';                // a task that stands in no section

export function layoutJourney(chart) {
    const { style, origin } = chart;
    const size = sizesOf(chart, { column: 104, gap: 8, group: 20, step: 28, face: 11, side: 120 });
    const pad = size.gap;

    // ── the columns: a section with its tasks, or the tasks that stand in none, side by side ──
    const groups = [];
    for (const item of chart.items) {
        if (item.kind === 'journeySection') groups.push({ section: item, tasks: chart.members(item.id).filter((task) => task.kind === 'journeyTask') });
        else if (!chart.owner(item.id)) {
            if (!groups.length || groups[groups.length - 1].section) groups.push({ section: null, tasks: [] });
            groups[groups.length - 1].tasks.push(item);
        }
    }
    const tasks = groups.flatMap((group) => group.tasks);
    const actorsOf = (task) => (task.element.actors || []).map((name) => String(name).trim()).filter(Boolean);
    const actors = [...new Set(tasks.flatMap(actorsOf))].map((name, i) => ({ name, color: chart.color(i), size: chart.measure(name, { width: size.side, size: -1 }) }));

    const digits = chart.measure('0', { size: -1 });
    const left = origin.x + Math.max(digits.w, ...actors.map((actor) => actor.size.w)) + pad * 1.5;
    const middle = new Map();                  // task → the middle of its column
    let x = left;
    for (const group of groups) {
        group.x = x;
        for (const task of group.tasks) { middle.set(task.id, x + size.column / 2); x += size.column + size.gap; }
        if (!group.tasks.length) x += size.column + size.gap;
        group.w = x - size.gap - group.x;
        x += size.group - size.gap;
    }
    const right = groups.length ? x - size.group : left + size.column * 3;

    // ── the rows: headings, names of the tasks, scores, actors ──
    const inside = (w) => w - pad * 1.5;
    const heading = { bold: true, maxLines: 6 };
    const naming = { maxLines: 6 };
    const tall = (list, measure) => Math.max(0, ...list.map((one) => measure(one).h));
    const headed = groups.filter((group) => group.section);
    const headHeight = headed.length ? Math.max(digits.h, tall(headed, (group) => chart.measure(group.section.element.name, { ...heading, width: inside(group.w) }))) + pad * 1.25 : 0;
    const boxTop = origin.y + (headHeight ? headHeight + pad / 2 : 0);
    const boxHeight = Math.max(digits.h, tall(tasks, (task) => chart.measure(task.element.name, { ...naming, width: inside(size.column) }))) + pad * 1.5;
    const best = boxTop + boxHeight + pad * 1.75 + size.face;
    const levelOf = (score) => best + (BEST - score) * size.step;
    const scoreOf = (task) => (Number.isFinite(task.element.score) ? clamp(task.element.score, 1, BEST) : null);

    const back = [];
    for (let score = 1; score <= BEST; score += 1) {
        const y = levelOf(score);
        back.push({ op: 'line', x1: left - pad / 2, y1: y, x2: right, y2: y, stroke: '--cl-border', lineWidth: 1 });
        back.push(...chart.text(score, { x: left - pad * 1.25, y, align: 'right', size: -1, color: QUIET }).ops);
    }
    const marks = tasks.filter((task) => scoreOf(task) !== null).map((task) => ({ x: middle.get(task.id), y: levelOf(scoreOf(task)) }));
    if (marks.length > 1) back.push({ op: 'polyline', points: marks, stroke: QUIET, lineWidth: style.lineWidth });
    let y = levelOf(1) + size.face + pad * 1.5;
    for (const actor of actors) {
        const height = Math.max(digits.h, actor.size.h) + pad / 2;
        actor.y = y + height / 2;
        back.push(...chart.text(actor.name, { x: left - pad * 1.25 - size.side, y: actor.y, w: size.side, align: 'right', size: -1 }).ops);
        y += height;
    }

    // ── the parts ──
    const parts = new Map();
    const box = (rect, paint, name, how) => [{ op: 'roundRect', ...rect, radius: 3, ...paint }, ...chart.text(name, { ...rect, x: rect.x + (rect.w - inside(rect.w)) / 2, w: inside(rect.w), ...how }).ops];
    for (const group of headed) {
        const rect = { x: group.x, y: origin.y, w: group.w, h: headHeight };
        parts.set(group.section.id, { rect, label: rect, ops: box(rect, chart.paint(group.section), group.section.element.name, heading) });
    }
    const rowOf = new Map(actors.map((actor) => [actor.name, actor]));
    for (const group of groups) {
        for (const task of group.tasks) {
            // the tasks of a section share its colour
            const own = group.section ? chart.mark(group.section) : LOOSE;
            const at = middle.get(task.id);
            const name = { x: at - size.column / 2, y: boxTop, w: size.column, h: boxHeight };
            const ops = box(name, { ...chart.paint(task, own), lineWidth: 1 }, task.element.name, naming);
            const score = scoreOf(task);
            const part = { rect: name, label: name, ops };
            if (score !== null) {
                const f = size.face;
                const level = levelOf(score);
                const bottom = name.y + name.h;
                ops.push({ op: 'line', x1: at, y1: bottom, x2: at, y2: level - f, stroke: QUIET, lineWidth: 1, dash: [2, 3] }, ...face(at, level, f, score, { ...chart.paint(task, own), lineWidth: style.lineWidth }, style));
                // it is moved by its face, whose height is the score, and clicked on that or on its name
                part.rect = { x: at - f, y: level - f, w: f * 2, h: f * 2 };
                part.polygon = [
                    { x: name.x, y: name.y }, { x: name.x + name.w, y: name.y }, { x: name.x + name.w, y: bottom }, { x: at + f, y: bottom },
                    { x: at + f, y: level + f }, { x: at - f, y: level + f }, { x: at - f, y: bottom }, { x: name.x, y: bottom },
                ];
            }
            for (const actor of actorsOf(task)) {
                const { y: cy, color } = rowOf.get(actor);
                ops.push({ op: 'ellipse', cx: at, cy, rx: pad * 0.625, ry: pad * 0.625, stroke: null, fill: color });
            }
            parts.set(task.id, part);
        }
    }

    // ── where things go ──
    const centreOf = (item) => middle.get(item.id) ?? headed.filter((group) => group.section === item).map((group) => group.x + group.w / 2)[0];
    const top = groups.flatMap((group) => (group.section ? [group.section] : group.tasks));
    return {
        parts, back,
        place: (p, { kind, id }) => {
            if (kind === 'journeySection') return { before: beforeAlong(top, p.x, centreOf, id) };
            const into = headed.find((group) => p.x >= group.x - size.gap / 2 && p.x <= group.x + group.w + size.gap / 2);
            const at = { container: into?.section.id ?? null, before: beforeAlong(into ? into.tasks : top, p.x, centreOf, id) };
            const score = BEST - (p.y - best) / size.step;
            const has = chart.item(id)?.element.score !== undefined;
            // (a new task gets the score it is dropped at; one that is dropped among the names gets the usual one)
            if (has || (score > 0.5 && score < BEST + 0.5)) at.props = { score: clamp(Math.round(score), 1, BEST) };
            return at;
        },
        nudge: (id, dx, dy) => {
            const { kind, element } = chart.item(id);
            if (kind !== 'journeyTask' || !dy) return undefined;
            const score = clamp((element.score ?? 3) - dy, 1, BEST);
            return score === element.score ? null : { props: { score } };
        },
    };
}

/** A face that looks as well as the score is. The lines behind it do not show through. */
function face(cx, cy, r, score, paint, { background: ground, text: ink }) {
    const mood = (score - 3) / 2;                                      // -1 … 1
    const mouth = { y: cy + r * (0.36 - mood * 0.12), bend: r * 0.5 * mood };
    const eye = (side) => ({ op: 'ellipse', cx: cx + side * r * 0.36, cy: cy - r * 0.22, rx: r * 0.11, ry: r * 0.14, stroke: null, fill: ink });
    return [
        { op: 'ellipse', cx, cy, rx: r, ry: r, stroke: null, fill: ground },
        { op: 'ellipse', cx, cy, rx: r, ry: r, ...paint },
        eye(-1), eye(1),
        {
            op: 'polyline', stroke: ink, lineWidth: 1.2,
            points: curve({ x: cx - r * 0.44, y: mouth.y }, { x: cx - r * 0.2, y: mouth.y + mouth.bend }, { x: cx + r * 0.2, y: mouth.y + mouth.bend }, { x: cx + r * 0.44, y: mouth.y }, 8),
        },
    ];
}
