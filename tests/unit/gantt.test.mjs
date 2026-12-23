// Gantt chart: rows of tasks and milestones laid out from their dates, summary tasks, dependencies, and the edits
// that move rows in time and up and down the levels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createEmptyDocument, cloneJson } from '../../src/frontend/uml/model/document.js';
import {
    addDiagram, addElement, addRelation, updateItem, updateDiagram, removeItems, shiftTasks, resizeTask, moveRow, indentRow, outdentRow, paletteFor, familyOfDiagram, canConnect, EditError,
} from '../../src/frontend/uml/model/edit.js';
import { dayNumber, dateOf, addDays, weekdayOf, isWeekend, startOfWeek, startOfMonth, startOfNextMonth, partsOf } from '../../src/frontend/uml/model/dates.js';
import { taskRows, spanOf, progressOf, leavesOf, ganttIssues } from '../../src/frontend/uml/model/gantt.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { ganttLinkPath } from '../../src/frontend/uml/layout/gantt-layout.js';
import { canAutoLayout } from '../../src/frontend/uml/layout/auto-layout.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { fieldNamesFor, readValues, buildPatches } from '../../src/frontend/studio/form-codec.js';
import { root, readJson, sample, schema, rules, defaults, notation, measurer, golden } from './helpers.mjs';

const tables = { rules, defaults, notation };
const forms = readJson('src/frontend/studio/uml-element-forms.json');
const issuesOf = (doc) => validateDocument(doc, { schema, rules }).issues;
const errorsOf = (doc) => issuesOf(doc).filter((i) => i.severity === 'error').map((i) => i.message);

function plan() {
    const doc = createEmptyDocument({ name: 'T' });
    doc.diagrams = [];
    const { id } = addDiagram(doc, 'gantt', { rules, defaults });
    const task = (name, start, end, extra = {}) => addElement(doc, id, 'task', { ...tables, props: { name, start, end, ...extra } }).id;
    const milestone = (name, start) => addElement(doc, id, 'milestone', { ...tables, props: { name, start } }).id;
    const el = (elementId) => doc.model.elements.find((e) => e.id === elementId);
    const order = () => taskRows(doc, doc.diagrams[0]).rows.map((row) => `${'  '.repeat(row.depth)}${row.element.name}`);
    return { doc, id, task, milestone, el, order };
}

test('dates are day numbers: the same everywhere, real dates only', () => {
    assert.deepEqual([dayNumber('1970-01-01'), dayNumber('2026-03-02'), dateOf(20514), dateOf(dayNumber('2024-02-29'))], [0, 20514, '2026-03-02', '2024-02-29']);
    assert.deepEqual(['2026-02-30', '2026-13-01', '26-3-2', '', null, '2025-02-29'].map(dayNumber), [null, null, null, null, null, null]);
    assert.deepEqual([weekdayOf(dayNumber('2026-03-02')), weekdayOf(dayNumber('2026-03-08')), isWeekend(dayNumber('2026-03-07')), isWeekend(dayNumber('2026-03-09'))], [1, 0, true, false]);
    assert.deepEqual([dateOf(startOfWeek(dayNumber('2026-03-05'))), dateOf(startOfWeek(dayNumber('2026-03-08'))), dateOf(startOfMonth(dayNumber('2026-03-31'))), dateOf(startOfNextMonth(dayNumber('2026-12-15')))],
        ['2026-03-02', '2026-03-02', '2026-03-01', '2027-01-01']);
    assert.deepEqual([addDays('2026-02-27', 3), addDays('2026-01-01', -1), addDays('nonsense', 1), partsOf(dayNumber('2026-03-02'))], ['2026-03-02', '2025-12-31', null, { year: 2026, month: 3, day: 2 }]);
});

test('the Gantt chart is a diagram type of no family; its rows are placed by their dates', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.deepEqual([familyOfDiagram(rules, 'gantt'), rules.categories.planning[0], canAutoLayout({ type: 'gantt' }, rules)], [null, 'gantt', false]);
    assert.deepEqual([paletteFor('gantt', { rules }).elements.map((e) => [e.tool, e.placement]), paletteFor('gantt', { rules }).relations.map((r) => r.kind)], [[['task', 'task'], ['milestone', 'task'], ['note', 'node']], ['precedes', 'anchor']]);
    const { doc, id, task, milestone, el, order } = plan();
    // a new row starts where it is told to; with nothing said, after everything else; in an empty chart, today
    const first = addElement(doc, id, 'task', { ...tables, today: '2026-03-02' });
    assert.deepEqual([el(first.id).start, el(first.id).end, el(first.id).name, doc.diagrams[0].nodes], ['2026-03-02', '2026-03-06', 'Task1', [{ ref: first.id, x: 0, y: 0 }]], 'five days, from the defaults table');
    const next = addElement(doc, id, 'task', { ...tables, today: '2030-01-01' });
    assert.deepEqual([el(next.id).start, el(next.id).end], ['2026-03-07', '2026-03-11'], 'after the last row, not today');
    const dropped = addElement(doc, id, 'milestone', { ...tables, start: '2026-03-20', before: next.id });
    assert.deepEqual([el(dropped.id).start, 'end' in el(dropped.id), taskRows(doc, doc.diagrams[0]).rows.map((row) => row.id)], ['2026-03-20', false, [first.id, dropped.id, next.id]], 'on the day and above the row it was dropped on');
    const given = task('Given', '2026-04-01', '2026-03-01');
    assert.deepEqual([el(given).start, el(given).end], ['2026-04-01', '2026-04-05'], 'an end before the start is not kept');
    assert.deepEqual(errorsOf(doc), []);
    // only rows may wait for each other
    const m = milestone('Done', '2026-04-10');
    assert.equal(addRelation(doc, id, 'precedes', given, m, { rules, defaults }).created.length, 1);
    assert.equal(canConnect(doc, id, 'precedes', given, given, { rules }).reason, 'self');
    assert.deepEqual(order(), ['Task1', 'Milestone1', 'Task2', 'Given', 'Done']);
});

test('summary tasks span what is under them; rows move up, down and between the levels', () => {
    const { doc, id, task, milestone, el, order } = plan();
    const a = task('A', '2026-03-02', '2026-03-06', { progress: 100 });
    const b = task('B', '2026-03-09', '2026-03-20', { progress: 50 });
    const c = task('C', '2026-03-23', '2026-03-24');
    const m = milestone('M', '2026-03-27');
    const diagram = doc.diagrams[0];
    const tree = () => taskRows(doc, diagram);
    const span = (rowId) => { const t = tree(); const s = spanOf(rowId, new Map(doc.model.elements.map((e) => [e.id, e])), t.childrenOf); return s && [dateOf(s.start), dateOf(s.end)]; };
    // Tab: under the task above
    assert.throws(() => indentRow(doc, id, a), (error) => error instanceof EditError && error.code === 'indent', 'the first row has nothing above it');
    indentRow(doc, id, b);
    indentRow(doc, id, c);
    assert.deepEqual([order(), el(a).members, span(a), tree().rows[0].summary], [['A', '  B', '  C', 'M'], [b, c], ['2026-03-09', '2026-03-24'], true], 'a summary task covers its rows, whatever its own dates say');
    const t = tree();
    assert.ok(Math.abs(progressOf(a, new Map(doc.model.elements.map((e) => [e.id, e])), t.childrenOf) - (12 * 0.5) / 14) < 1e-9, 'done: the average of what is under it, by length');
    // a milestone holds nothing
    assert.throws(() => indentRow(doc, id, addElement(doc, id, 'task', { ...tables, props: { name: 'X', start: '2026-04-01', end: '2026-04-02' } }).id), EditError);
    assert.deepEqual(order(), ['A', '  B', '  C', 'M', 'X']);
    // up and down among the rows of a level
    assert.deepEqual([moveRow(doc, id, c, -1), order(), moveRow(doc, id, c, -1), moveRow(doc, id, m, -1), order()], [true, ['A', '  C', '  B', 'M', 'X'], false, true, ['M', 'A', '  C', '  B', 'X']]);
    // Shift+Tab: out again, behind the task it was under
    outdentRow(doc, id, c);
    assert.deepEqual([order(), el(a).members], [['M', 'A', '  B', 'C', 'X'], [b]]);
    assert.throws(() => outdentRow(doc, id, c), (error) => error.code === 'indent');
    outdentRow(doc, id, b);
    assert.deepEqual([order(), 'members' in el(a), span(a)], [['M', 'A', 'B', 'C', 'X'], false, ['2026-03-02', '2026-03-06']], 'with nothing under it, it is a plain task again');
    assert.deepEqual(errorsOf(doc), []);

    // moving in time: whole days; a summary task takes what is under it along
    indentRow(doc, id, b);
    assert.deepEqual([shiftTasks(doc, id, [a], 3).sort(), el(b).start, el(b).end, el(a).start], [[b].sort(), '2026-03-12', '2026-03-23', '2026-03-02']);
    assert.deepEqual([shiftTasks(doc, id, [m, c], -1).length, el(m).start, el(c).start, el(c).end, shiftTasks(doc, id, [c], 0)], [2, '2026-03-26', '2026-03-22', '2026-03-23', []]);
    // longer and shorter at either edge, never less than a day; a summary task has no length of its own
    assert.deepEqual([resizeTask(doc, c, 'end', 4), el(c).end, resizeTask(doc, c, 'start', 99), el(c).start, resizeTask(doc, c, 'end', -99), el(c).end], [true, '2026-03-27', true, '2026-03-27', false, '2026-03-27']);
    assert.throws(() => resizeTask(doc, a, 'end', 1), (error) => error.code === 'task');
    assert.throws(() => resizeTask(doc, m, 'end', 1), EditError);
    // removing a summary task … leaves a valid document
    removeItems(doc, [a]);
    assert.deepEqual(errorsOf(doc), []);
});

test('summary tasks that hold each other, and thousands of levels of them, stop nothing', () => {
    const { doc, id, task, el, order } = plan();
    const a = task('A', '2026-03-02', '2026-03-06', { progress: 10 });
    const b = task('B', '2026-03-09', '2026-03-10', { progress: 50 });
    const c = task('C', '2026-03-11', '2026-03-12', { progress: 100 });
    const d = task('D', '2026-03-13', '2026-03-14');
    const values = () => {
        const elements = new Map(doc.model.elements.map((e) => [e.id, e]));
        const { childrenOf } = taskRows(doc, doc.diagrams[0]);
        return (rowId) => { const s = spanOf(rowId, elements, childrenOf); return [dateOf(s.start), dateOf(s.end), progressOf(rowId, elements, childrenOf), leavesOf(rowId, childrenOf)]; };
    };
    addRelation(doc, id, 'precedes', a, d, { rules, defaults });
    // only a broken file says this: A holds B, B holds A and C
    el(a).members = [b];
    el(b).members = [a, c];
    assert.deepEqual(order(), ['D', 'A', '  B', '    C'], 'every row is there once');
    assert.deepEqual([values()(a), values()(b)], [['2026-03-11', '2026-03-12', 1, [c]], ['2026-03-02', '2026-03-12', (5 * 0.1 + 2) / 7, [c]]], 'a row that was met before is passed over; A then has nothing under it and counts itself');
    assert.deepEqual(errorsOf(doc), [`element "${a}" is nested in itself: ${a} > ${b} > ${a}`]);
    assert.equal(layoutDiagram(doc, id, { notation, rules, measurer }).nodes.length, 4);
    assert.deepEqual(shiftTasks(doc, id, [a], 1), [c]);
    // a task that holds nothing but itself
    delete el(b).members;
    el(a).members = [a];
    assert.deepEqual([values()(a), errorsOf(doc)], [['2026-03-02', '2026-03-06', 0.1, [a]], [`element "${a}" is nested in itself: ${a} > ${a}`]]);

    const levels = 5000;
    const deep = plan();
    const top = deep.task('T', '2026-03-02', '2026-03-06', { progress: 40 });
    const chain = Array.from({ length: levels }, (_, i) => ({ ...cloneJson(deep.el(top)), id: `t${i}`, name: `T${i}`, ...(i + 1 < levels ? { members: [`t${i + 1}`] } : {}) }));
    deep.el(top).members = ['t0'];
    deep.doc.model.elements.push(...chain);
    deep.doc.diagrams[0].nodes.push(...chain.map((e) => ({ ...cloneJson(deep.doc.diagrams[0].nodes[0]), ref: e.id })));
    const { rows, childrenOf } = taskRows(deep.doc, deep.doc.diagrams[0]);
    const elements = new Map(deep.doc.model.elements.map((e) => [e.id, e]));
    assert.deepEqual([rows.length, rows[levels].depth], [levels + 1, levels]);
    assert.deepEqual([progressOf(top, elements, childrenOf), leavesOf(top, childrenOf), dateOf(spanOf(top, elements, childrenOf).end)], [0.4, [`t${levels - 1}`], '2026-03-06']);
    assert.deepEqual(errorsOf(deep.doc), []);
});

test('what the checks say about a plan: wrong dates are errors, a dependency that is not kept a warning', () => {
    const { doc, id, task, milestone } = plan();
    const a = task('A', '2026-03-02', '2026-03-06');
    const b = task('B', '2026-03-09', '2026-03-13');
    const m = milestone('M', '2026-03-13');
    const link = (from, to, props) => addRelation(doc, id, 'precedes', from, to, { rules, defaults, props }).id;
    const ab = link(a, b);
    link(b, m, { dependencyType: 'FF' });
    assert.deepEqual(issuesOf(doc), [], 'B starts after A ends; M is on the day B ends');
    updateItem(doc, ab, { lag: 5 });
    assert.deepEqual(issuesOf(doc).map((i) => [i.severity, i.id]), [['warning', ab]], 'B would have to wait five days more');
    assert.equal(validateDocument(doc, { schema, rules }).valid, true, 'a warning does not make the document invalid');
    updateItem(doc, ab, { lag: null, dependencyType: 'SS' });
    assert.deepEqual(ganttIssues(doc), []);
    updateItem(doc, ab, { dependencyType: 'SF' });      // A must have started before B ends: it has
    assert.deepEqual(ganttIssues(doc), []);
    const bad = cloneJson(doc);
    bad.model.elements.find((e) => e.id === a).end = '2026-03-01';
    bad.model.elements.find((e) => e.id === b).start = '2026-02-30';
    delete bad.model.elements.find((e) => e.id === m).start;
    const messages = errorsOf(bad);
    assert.ok(messages.some((t) => t.includes('ends before it starts')) && messages.some((t) => t.includes(`task "${b}" needs a start date`)) && messages.some((t) => t.includes(`milestone "${m}" needs a start date`)), messages.join('\n'));
    const other = sample('class-diagram');
    other.model.relations[0].lag = 2;
    assert.ok(errorsOf(other).some((t) => t.includes('only "precedes" can')));
});

test('the chart is laid out from the dates: a header for the scale, a row for each task, bars as long as the task', () => {
    const doc = sample('gantt');
    const layout = layoutDiagram(doc, 'd_plan', { notation, rules, measurer });
    const g = layout.gantt;
    assert.deepEqual([g.axis.unit, g.axis.dayWidth, dateOf(g.axis.lo), dateOf(g.axis.hi), weekdayOf(g.axis.lo), g.rows.length], ['week', 12, '2026-02-23', '2026-05-10', 1, 13], 'whole weeks, from before the first task to after the last');
    assert.deepEqual([g.header.tiers[0].map((c) => c.text), g.header.tiers[1].slice(0, 3).map((c) => c.text), g.header.tiers[1].every((c) => c.w === 84)], [['2026-02', '2026-03', '2026-04', '2026-05'], ['02-23', '03-02', '03-09'], true]);
    assert.equal(g.header.tiers[0].reduce((sum, c) => sum + c.w, 0), g.header.tiers[1].reduce((sum, c) => sum + c.w, 0), 'both tiers cover the same days');
    // a row per task, in order, the rows of a summary task indented
    assert.deepEqual(g.rows.slice(0, 5).map((r) => [r.text, r.depth, r.kind]), [['Planning', 0, 'summary'], ['Interviews with staff', 1, 'task'], ['Requirements', 1, 'task'], ['Scope agreed', 1, 'milestone'], ['Design', 0, 'summary']]);
    assert.ok(g.rows.every((r, i) => r.y === g.rowsTop + i * g.rowHeight) && g.rows[1].labelX > g.rows[0].labelX && g.rows[0].font.bold && !g.rows[1].font.bold);
    assert.ok(g.rows.every((r) => r.labelX + measurer.width(r.text, r.font) <= g.axis.x0), 'the names fit their column');
    // a bar starts on its first day and is as long as its days; the nodes of the layout are these bars
    const node = (id) => layout.nodes.find((n) => n.id === id);
    const xOf = (date) => g.axis.x0 + (dayNumber(date) - g.axis.lo) * 12;
    assert.deepEqual([node('k_interviews').rect.x, node('k_interviews').rect.w, node('k_requirements').rect.x - node('k_interviews').rect.x], [xOf('2026-03-02'), 5 * 12, 7 * 12]);
    assert.deepEqual([node('k_planning').rect.x, node('k_planning').rect.w, node('k_planning').content.variant], [xOf('2026-03-02'), 12 * 12, 'summary'], 'a summary task spans what is under it');
    const scope = node('m_scope');
    assert.deepEqual([scope.content.variant, scope.rect.w, scope.rect.h, scope.rect.x + scope.rect.w / 2], ['milestone', 16, 16, xOf('2026-03-13') + 6], 'a milestone is a diamond in the middle of its day');
    assert.ok(layout.nodes.every((n) => n.gantt && n.rect.y > n.gantt.y && n.rect.y + n.rect.h < n.gantt.y + n.gantt.h), 'every bar inside its row');
    assert.deepEqual([node('k_pages').content.progress, node('k_design').content.progress.toFixed(3), node('k_interviews').content.side.text], [0.4, ((3 * 1 + 10 * 0.4) / 13).toFixed(3), 'S. Okafor']);
    // weekends are shaded, each Saturday and Sunday one band; the status date is a line after its day
    assert.ok(g.weekends.length === 11 && g.weekends.every((w) => w.w === 24 && isWeekend(g.axis.lo + Math.round((w.x - g.axis.x0) / 12))));
    assert.equal(g.status, xOf('2026-03-25'));
    assert.deepEqual([g.dateAt(xOf('2026-03-18') + 5), g.dateAt(-999), g.rowAt(g.rows[3].y + 4).id, g.rowAt(g.rowsTop - 5)], ['2026-03-18', '2026-02-23', 'm_scope', null]);
    // the frame of the diagram is around the chart
    assert.ok(layout.content.x <= g.bounds.x && layout.content.x + layout.content.w >= g.bounds.x + g.bounds.w);

    // the other scales: days numbered under their month; months under their year
    const byDay = cloneJson(doc);
    updateDiagram(byDay, 'd_plan', { gantt: { unit: 'day' } });
    const days = layoutDiagram(byDay, 'd_plan', { notation, rules, measurer }).gantt;
    assert.deepEqual([days.axis.dayWidth, dateOf(days.axis.lo), days.header.tiers[1].slice(0, 3).map((c) => c.text), days.header.tiers[0][0].text], [24, '2026-02-28', ['28', '1', '2'], '2026-02']);
    const byMonth = cloneJson(doc);
    updateDiagram(byMonth, 'd_plan', { gantt: { unit: 'month', dayWidth: 4, weekends: false } });
    const months = layoutDiagram(byMonth, 'd_plan', { notation, rules, measurer }).gantt;
    assert.deepEqual([months.header.tiers[0].map((c) => c.text), months.header.tiers[1].map((c) => [c.text, c.w]), months.weekends, dateOf(months.axis.lo), dateOf(months.axis.hi)],
        [['2026'], [['02', 112], ['03', 124], ['04', 120], ['05', 124]], [], '2026-02-01', '2026-05-31']);
    // an empty chart still has a calendar and a row's worth of room
    const empty = createEmptyDocument({ name: 'E' });
    const { id } = addDiagram(empty, 'gantt', { rules, defaults });
    updateDiagram(empty, id, { gantt: { statusDate: '2026-06-01' } });
    const blank = layoutDiagram(empty, id, { notation, rules, measurer }).gantt;
    assert.deepEqual([blank.rows.length, dateOf(blank.axis.lo), blank.bounds.h], [0, '2026-05-30', 44 + 30]);
});

test('dependencies are arrows between the bars; the drawing; clicking a name picks its row', () => {
    const doc = sample('gantt');
    const layout = layoutDiagram(doc, 'd_plan', { notation, rules, measurer });
    const edge = (id) => layout.edges.find((e) => e.id === id);
    const right = (n) => n.rect.x + n.rect.w;
    const mid = (n) => n.rect.y + n.rect.h / 2;
    for (const e of layout.edges) {
        assert.deepEqual([e.targetHead, e.sourceHead, e.labels], ['ganttArrow', 'none', []], e.id);
        assert.ok(e.points.every((p, i) => !i || p.x === e.points[i - 1].x || p.y === e.points[i - 1].y), `${e.id}: right angles`);
    }
    // finish to start: from the end of one bar into the start of the next
    const fs = edge('p_requirements');
    assert.deepEqual([fs.points[0], fs.points[fs.points.length - 1]], [{ x: right(fs.sourceNode), y: mid(fs.sourceNode) }, { x: fs.targetNode.rect.x, y: mid(fs.targetNode) }]);
    // start to start: out of the start, back into the start; finish to finish: out of the end, back into the end
    const ss = edge('p_pages');
    assert.deepEqual([ss.points[0].x, ss.points[ss.points.length - 1].x, ss.points[1].x < ss.points[0].x], [ss.sourceNode.rect.x, ss.targetNode.rect.x, true]);
    const ff = edge('p_testing');
    assert.deepEqual([ff.points[0].x, ff.points[ff.points.length - 1].x, ff.points[1].x > right(ff.targetNode)], [right(ff.sourceNode), right(ff.targetNode), true]);
    // the paths on their own
    const a = { x: 100, y: 10, w: 50, h: 16 };
    const below = (x) => ({ x, y: 40, w: 40, h: 16 });
    assert.deepEqual(ganttLinkPath('FS', a, below(200), { lead: 8, rowHeight: 30 }), [{ x: 150, y: 18 }, { x: 158, y: 18 }, { x: 158, y: 48 }, { x: 200, y: 48 }]);
    assert.deepEqual(ganttLinkPath('FS', a, below(120), { lead: 8, rowHeight: 30 }), [{ x: 150, y: 18 }, { x: 158, y: 18 }, { x: 158, y: 33 }, { x: 112, y: 33 }, { x: 112, y: 48 }, { x: 120, y: 48 }], 'the next bar begins too early: through the gap between the rows');
    assert.deepEqual(ganttLinkPath('SF', a, below(20), { lead: 8, rowHeight: 30 }), [{ x: 100, y: 18 }, { x: 92, y: 18 }, { x: 92, y: 48 }, { x: 60, y: 48 }]);
    assert.deepEqual(ganttLinkPath('FS', a, { x: 200, y: 10, w: 40, h: 16 }), [{ x: 150, y: 18 }, { x: 200, y: 18 }]);

    const plan = buildRenderPlan(layout, { notation });
    const count = (what) => plan.ops.filter((op) => op.gantt === what).length;
    assert.deepEqual([count('bar'), count('summary'), count('milestone'), count('done'), count('name'), count('weekend'), count('status'), count('assignee')], [8, 3, 2, 4, 13, 11, 1, 8]);
    assert.deepEqual([count('period'), count('tick')], [4, 11], 'every month and every week of the header has its text');
    const done = plan.ops.find((op) => op.gantt === 'done');
    assert.ok(done.fill === '--cl-primary' && plan.ops.filter((op) => op.gantt === 'bar').every((op) => op.fill === '--cl-bg-secondary'), 'the paints are theme tokens from the legend');
    assert.equal(plan.ops.filter((op) => op.head === 'ganttArrow').length, 8);
    // names are hit areas of their rows; the bars themselves are nodes
    const labels = plan.hits.filter((h) => h.part === 'label');
    assert.deepEqual([labels.length, labels[3].id, labels[3].elementKind, labels[0].w], [13, 'm_scope', 'milestone', layout.gantt.labelColumn.w]);
    assert.equal(plan.hits.filter((h) => h.kind === 'node' && !h.part).length, 13);
    const { created, expected } = golden('gantt.plan.json', plan);
    if (!created) assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);
});

test('the forms of a plan come from JSON, with the strings in both languages; the editor moves rows in time', async () => {
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'task', diagramType: 'gantt' }), ['name', 'taskStart', 'taskEnd', 'progress', 'assignee', 'fill', 'stroke', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'element', kind: 'milestone', diagramType: 'gantt' }), ['name', 'taskStart', 'assignee', 'stroke', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'relation', kind: 'precedes', diagramType: 'gantt' }), ['dependencyType', 'lag', 'stroke', 'strokeWidth', 'documentation']);
    assert.deepEqual(fieldNamesFor(forms, { type: 'diagram', diagramType: 'gantt' }).slice(0, 5), ['diagramName', 'ganttUnit', 'ganttDayWidth', 'ganttWeekends', 'statusDate']);
    assert.deepEqual([forms.fields.dependencyType.options.map((o) => o.value), forms.fields.ganttUnit.options.map((o) => o.value)], [schema.$defs.relation.properties.dependencyType.enum, schema.$defs.diagram.properties.gantt.properties.unit.enum]);
    const doc = sample('gantt');
    const task = doc.model.elements.find((e) => e.id === 'k_pages');
    const names = fieldNamesFor(forms, { type: 'element', kind: 'task', diagramType: 'gantt' });
    const sources = { item: task, view: {}, diagram: doc.diagrams[0], document: doc };
    const values = readValues(forms, names, sources);
    assert.deepEqual([values.taskStart, values.taskEnd, values.progress, values.assignee], ['2026-03-18', '2026-03-27', 40, 'A. Silva']);
    assert.deepEqual(buildPatches(forms, names, { ...values, taskEnd: '2026-04-01', progress: 60 }, sources).patches.item, { end: '2026-04-01', progress: 60 });
    const diagramNames = fieldNamesFor(forms, { type: 'diagram', diagramType: 'gantt' });
    const diagramValues = readValues(forms, diagramNames, sources);
    assert.deepEqual([diagramValues.ganttUnit, diagramValues.ganttDayWidth, diagramValues.ganttWeekends, diagramValues.statusDate], ['week', 12, true, '2026-03-24']);
    assert.deepEqual(buildPatches(forms, diagramNames, { ...diagramValues, ganttUnit: 'day', ganttWeekends: false }, sources).patches.diagram, { gantt: { dayWidth: 12, statusDate: '2026-03-24', weekends: false } },
        '"day" is the scale a chart has when nothing is said');
    const editor = readFileSync(path.join(root, 'src/frontend/uml/components/UmlDiagram/editor.js'), 'utf8');
    for (const part of ["type: 'gantt'", "type: 'ganttResize'", 'shiftTasks(this.doc, this.diagramId, g.ids', 'layout.gantt?.dateAt(p.x)', 'indentRow', 'moveRow(this.doc']) assert.ok(editor.includes(part), part);
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const lookup = (lang, key) => key.split('.').reduce((n, part) => (n && typeof n === 'object' ? n[part] : undefined), Locale._strings[lang].umlStudio);
    for (const lang of ['zh-TW', 'en']) {
        for (const key of ['diagramType.gantt', 'category.planning', 'sample.gantt', 'field.taskStart', 'field.taskEnd', 'field.progress', 'field.assignee', 'field.dependencyType', 'field.lag', 'field.ganttUnit', 'field.ganttDayWidth', 'field.ganttWeekends', 'field.statusDate',
            'option.dependency.FS', 'option.dependency.SF', 'option.ganttUnit.week', 'msg.reject.task', 'msg.reject.indent']) assert.equal(typeof lookup(lang, key), 'string', `${lang}: ${key}`);
    }
});
