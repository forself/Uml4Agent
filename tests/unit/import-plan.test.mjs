// import-plan.test.mjs — Gantt charts of Mermaid and PlantUML, Mermaid's block diagrams and ZenUML as diagrams of this
// tool. What counts: the dates are right (days off, what waits for what), blocks stand where the source puts them, a
// program becomes the messages it says, and what is not understood is reported with its line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { importFile } from '../../scripts/import-corpus.mjs';
import { parseMermaid } from '../../src/frontend/uml/import/mermaid.js';
import { parsePlantUml } from '../../src/frontend/uml/import/plantuml.js';
import { buildDiagram } from '../../src/frontend/uml/import/build.js';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { ganttIssues } from '../../src/frontend/uml/model/gantt.js';
import { today } from '../../src/frontend/uml/model/dates.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { passesThrough } from '../../src/frontend/uml/layout/geometry.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { root, schema, rules, defaults, notation, measurer } from './helpers.mjs';

const fixture = (name) => importFile(name, readFileSync(path.join(root, 'tests', 'fixtures', 'import', name), 'utf8'));
const mermaid = (text) => parseMermaid(text)[0];
const plantuml = (text) => parsePlantUml(`@startgantt\n${text}\n@endgantt`)[0];
const codes = (issues) => issues.map(({ code, line, detail }) => [code, line, detail]);
const lay = (doc, i = 0) => layoutDiagram(doc, doc.diagrams[i].id, { notation, rules, measurer });
/** name → `first day … last day`, of a description or of a document. */
const days = (nodes) => Object.fromEntries(nodes.map((node) => node.props ?? node).filter((props) => props.start).map(({ name, start, end }) => [name, end ? `${start} … ${end}` : start]));
/** `A FS+2 B`, … */
const waits = (ir) => {
    const name = new Map(ir.nodes.map((node) => [node.key, node.props.name]));
    return ir.links.map(({ from, to, props }) => `${name.get(from)} ${props.dependencyType || 'FS'}${props.lag ? (props.lag > 0 ? '+' : '') + props.lag : ''} ${name.get(to)}`);
};

test('a Mermaid Gantt chart: dates with days off, sections as summary tasks, what waits for what', () => {
    const { document: doc, diagrams: [{ issues }] } = fixture('gantt-plan.mmd');
    assert.deepEqual(days(doc.model.elements), {
        Prepare: '2026-03-02 … 2026-03-23', 'Count the books': '2026-03-02 … 2026-03-13', 'Pack the rare books': '2026-03-16 … 2026-03-23', 'Boxes ordered': '2026-03-13',
        Move: '2026-03-24 … 2026-04-03', 'Carry the shelves': '2026-03-24 … 2026-04-01', 'Carry the books': '2026-03-24 … 2026-04-03', 'Lift in service': '2026-04-01',
        // 6 April is a holiday; the desk is tested up to the 30th, which a Mermaid chart does not include
        'Open again': '2026-03-16 … 2026-04-29', 'Put the books in order': '2026-04-07 … 2026-04-22', 'Test the loan desk': '2026-04-20 … 2026-04-29', 'Open house': '2026-04-29',
        'Clear out the old rooms': '2026-03-16 … 2026-03-31', Paint: '2026-04-01 … 2026-04-03',
    });
    const of = (name) => doc.model.elements.find((e) => e.name === name);
    assert.deepEqual([of('Count the books').progress, of('Pack the rare books').progress, of('Pack the rare books').style, of('Paint').progress], [100, 50, { stroke: '--cl-danger' }, undefined]);
    assert.deepEqual([of('Open house').kind, of('Lift in service').kind], ['milestone', 'milestone']);
    assert.deepEqual(of('Move').members, ['Carry the shelves', 'Carry the books', 'Lift in service'].map((name) => of(name).id));
    assert.deepEqual([doc.diagrams[0].name, ganttIssues(doc)], ['Library moves house', []], 'the plan holds what its arrows say');
    assert.deepEqual(codes(issues), [['link-skipped', 20, 'after nobody']]);

    const { ir } = mermaid(readFileSync(path.join(root, 'tests/fixtures/import/gantt-plan.mmd'), 'utf8'));
    assert.deepEqual(waits(ir).filter((wait) => /Open house|rooms|ordered/.test(wait)), ['Count the books FS-1 Boxes ordered', 'Put the books in order FS Open house', 'Test the loan desk FS-1 Open house', 'Lift in service SF Clear out the old rooms'],
        'a milestone stands on the last day of what it waits for');
});

test('dates and lengths of Mermaid: other formats, months, times of day; what is finer than a day is rounded and said once', () => {
    const plan = (head, ...tasks) => mermaid(['gantt', ...head, ...tasks].join('\n'));
    const german = plan(['dateFormat DD.MM.YYYY', 'inclusiveEndDates', 'weekend friday', 'excludes weekends'], 'Oven :a, 02.01.2026, 09.01.2026', 'Bread :3d', 'Cake :c, 31.01.2026, 1M', 'Weekday shifts :w, 04.02.2026, 1w');
    assert.deepEqual([days(german.ir.nodes), german.issues], [{ Oven: '2026-01-02 … 2026-01-09', Bread: '2026-01-11 … 2026-01-13', Cake: '2026-01-31 … 2026-03-09', 'Weekday shifts': '2026-02-04 … 2026-02-12' }, []]);
    const hours = plan(['dateFormat YYYY-MM-DD HH:mm'], 'Dough :d, 2026-05-04 08:00, 90m', 'Rest :r, after d, 20h', 'Bake :b, after r, 1d', 'Sell :after b, 2026-05-08 00:00');
    assert.deepEqual([days(hours.ir.nodes), codes(hours.issues)], [{ Dough: '2026-05-04 … 2026-05-04', Rest: '2026-05-04 … 2026-05-05', Bake: '2026-05-05 … 2026-05-06', Sell: '2026-05-06 … 2026-05-07' }, [['whole-days', 3, '4']]]);
    assert.deepEqual(waits(hours.ir), ['Dough FS-1 Rest', 'Rest FS-1 Bake', 'Bake FS-1 Sell'], 'work that goes on the same day does not wait for the next');
    const stamps = plan(['dateFormat X'], 'Night shift :n, 1767225600, 1767398400');                        // 1 January 2026 and two days
    assert.deepEqual(days(stamps.ir.nodes), { 'Night shift': '2026-01-01 … 2026-01-02' });
    const long = plan([], 'Survey :2026-01-01, 100d', 'Build :1y');
    assert.deepEqual([long.ir.settings, plan([], 'Survey :2026-01-01, 100d').ir.settings, stamps.ir.settings], [{ unit: 'month' }, { unit: 'week' }, {}], 'a long plan is drawn at a scale that can be looked at');
});

test('a PlantUML Gantt chart: sentences, names and aliases, resources, closed days, notes', () => {
    const { document: doc, diagrams } = fixture('gantt.puml');
    assert.deepEqual(days(doc.model.elements.slice(0, 10)), {
        'Draw the plan': '2026-01-05 … 2026-01-09', 'Get the permit': '2026-01-12 … 2026-01-20', 'Permit granted': '2026-01-20', Building: '2026-01-12 … 2026-02-12',
        'Build the walls': '2026-01-21 … 2026-01-28', 'Lay the floor': '2026-01-29 … 2026-02-02', 'Order the lamps': '2026-01-12 … 2026-01-15', 'Wire the lamps': '2026-01-30 … 2026-02-02',
        'Clean up': '2026-02-04 … 2026-02-10', 'Opening day': '2026-02-12',
    });
    const of = (name) => doc.model.elements.find((e) => e.name === name);
    assert.deepEqual([of('Draw the plan').progress, of('Draw the plan').assignee, of('Build the walls').assignee], [100, 'Mira', 'Jon (50%), Ravi']);
    const note = doc.model.elements.find((e) => e.kind === 'note');
    assert.equal(note.text, 'The old plan is in the safe.\nAsk at the desk.');
    assert.ok(doc.model.relations.some((r) => r.kind === 'anchor' && r.source === note.id && r.target === of('Draw the plan').id));
    assert.deepEqual([doc.diagrams[0].name, doc.diagrams[0].gantt, ganttIssues(doc)], ['Clinic opens a second room', { statusDate: '2026-01-21' }, []]);
    assert.deepEqual(codes(diagrams[0].issues), [['unparsed', 30, '[Opening day] is somewhere near the river']]);
    // no day in the whole text: from today on, and said so
    assert.deepEqual(codes(diagrams[1].issues), [['no-start-date', 37, '']]);
    assert.equal(of('Bake').start, today());

    // two tasks of one name, open days only, a status day counted from the start
    const same = plantuml('Project starts 2026-03-02\nsaturday are closed\nsunday are closed\n[Bake] as [T1] lasts 7 days\n[Bake] as [T2] lasts 3 days\n[T1] -> [T2]\n[Clean] starts 2 working days after [T2]\'s end\n[Check] ends 3 working days before [T1]\'s end\ntoday is 30 days after start');
    assert.deepEqual(same.ir.nodes.map(({ props }) => `${props.name} ${props.start} ${props.end}`), ['Bake 2026-03-02 2026-03-10', 'Bake 2026-03-11 2026-03-13', 'Clean 2026-03-18 2026-03-18', 'Check 2026-03-05 2026-03-05']);
    assert.deepEqual([waits(same.ir), same.ir.settings, same.issues], [['Bake FS Bake', 'Bake FS+4 Clean', 'Bake FF-5 Check'], { statusDate: '2026-04-01' }, []]);
    const far = plantuml('Project starts 2026-03-02\n[Bake] -> [S]\n[Sell] as [S] starts after [Bake]’s end\ntoday is 90000 days after start');
    assert.deepEqual([waits(far.ir), far.ir.settings, far.issues], [['Bake FS Sell'], { unit: 'month', statusDate: '2272-07-30' }, []], 'a day far away is one of the chart, too: its scale has to hold it');

    const { ir, issues } = plantuml('Project starts the 2026/03/02\n[A] requires 3 days\n[B] requires 1 week and 2 days and starts 1 day after [A]\'s start\n[C] requires 2 days\n[C] ends 1 week before [B]\'s end\n[D] starts at [A]\'s end and ends at [B]\'s start\n[E] starts at [Z]\'s end');
    assert.deepEqual([days(ir.nodes), waits(ir)], [{ A: '2026-03-02 … 2026-03-04', B: '2026-03-03 … 2026-03-11', C: '2026-03-03 … 2026-03-04', D: '2026-03-05 … 2026-03-05', E: '2026-03-02 … 2026-03-02' }, ['A SS+1 B', 'B FF-7 C', 'A FS D', 'B SF D']]);
    assert.deepEqual(codes(issues), [['unparsed', 7, 'D'], ['link-skipped', 8, 'E … [Z]']], 'D would end before it begins');
});

const many = (count, line) => Array.from({ length: count }, (_, i) => line(i)).join('\n');

test('what makes no sense is read all the same: circles, very long chains, dates out of the world, thousands of levels', () => {
    const circle = mermaid('gantt\nA :a, after c, 2d\nB :b, after a, 2d\nC :c, after b, 2d\nD :d, 2026-01-05, 1d');
    assert.equal(circle.ir.nodes.length, 4);
    assert.ok(circle.ir.nodes.every(({ props }) => props.start >= '2026-01-05' && props.end >= props.start));
    const far = mermaid('gantt\nexcludes monday, tuesday, wednesday, thursday, friday, saturday, sunday\nA :a, 2026-01-05, 99999999999d\nB :b, 9999-01-01, 3d\nC :2026-02-30, 1d\nD : \nE');
    assert.deepEqual(codes(far.issues), [['unparsed', 2, 'sunday'], ['unparsed', 4, '9999-01-01'], ['unparsed', 5, '2026-02-30'], ['unparsed', 6, 'D'], ['unparsed', 7, 'E']], 'one day of the week stays open');
    assert.ok(far.ir.nodes.every(({ props }) => props.end <= '2199-12-31'));
    // every task waits for the one after it, twenty thousand times; calls and groups inside each other
    const chain = mermaid(`gantt\nexcludes weekends\n${many(20_000, (i) => `T${i} :t${i}, after t${i + 1}, 1d`)}`);
    assert.ok(chain.ir.nodes.length >= 1000 && chain.ir.nodes[0].props.start > chain.ir.nodes[1].props.start);
    for (const [open, inside, close] of [[(i) => `block:g${i}`, 'lamp', 'end'], [(i) => `if (x${i}) {`, 'Lamp.on()', '}']]) {
        const deep = importFile('x.mmd', `${close === 'end' ? 'block' : 'zenuml'}\n${many(1000, open)}\n${inside}\n${many(1000, () => close)}`);
        assert.deepEqual([deep.status, Object.keys(deep.issues)], ['ok', ['too-deep']]);
    }
    // nothing in it
    assert.deepEqual(['gantt', 'block-beta', 'zenuml\n// not yet'].map((text) => importFile('x.mmd', text)).map(({ status, elements, diagrams: [{ type }] }) => [status, elements, type]), [['ok', 0, 'gantt'], ['ok', 0, 'block'], ['ok', 0, 'sequence']]);
    assert.deepEqual([plantuml('Project starts 2026-01-05').ir, plantuml('Project starts 2026-01-05').issues[0].code], [null, 'empty']);
});

/** The nodes of a laid-out block diagram by name, and a check that none lies on another. */
function blocks(doc) {
    const layout = lay(doc);
    const at = new Map(layout.nodes.map((node) => [node.element.name ?? node.id, node]));
    const parent = new Map(doc.model.elements.flatMap((e) => (e.members || []).map((id) => [id, e.id])));
    const holds = (a, b) => { for (let id = parent.get(b); id; id = parent.get(id)) if (id === a) return true; return false; };
    const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
    const free = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
    for (const a of layout.nodes) {
        for (const b of layout.nodes) {
            if (a === b || holds(b.id, a.id)) continue;
            assert.ok(holds(a.id, b.id) ? inside(b.rect, a.rect) : free(a.rect, b.rect), `${a.element.name} and ${b.element.name}`);
        }
    }
    return { layout, at, rect: (name) => at.get(name).rect };
}

test('a block diagram keeps the places of its source: columns, spaces, wide blocks, groups', () => {
    const { document: doc, diagrams: [{ issues }] } = fixture('block.mmd');
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    const { layout, at, rect } = blocks(doc);
    const kind = (name) => at.get(name).element.blockType ?? at.get(name).element.kind;
    assert.deepEqual(['Reader', 'asks', 'Front desk', 'Library cards', 'Catalogue search', 'Books', 'feeds', 'Statistics'].map(kind), ['ellipse', 'arrowDown', 'box', 'rounded', 'hexagon', 'cylinder', 'arrowRight', 'box']);
    const group = layout.nodes.find((node) => node.element.kind === 'boundary');
    assert.equal(group.element.name, undefined, 'a group without a label has no name');
    assert.deepEqual(group.element.members.length, 3);
    const middle = (name) => rect(name).x + rect(name).w / 2;
    assert.deepEqual([middle('Reader'), middle('asks')], [middle('Books'), middle('Books')], 'one column');
    assert.deepEqual([rect('Front desk').x, rect('Front desk').x + rect('Front desk').w], [group.rect.x, rect('Statistics').x + rect('Statistics').w], 'three columns wide');
    assert.ok(rect('Books').x + rect('Books').w < rect('feeds').x && rect('feeds').x + rect('feeds').w < rect('Statistics').x && rect('Reader').y < rect('asks').y && rect('asks').y < rect('Front desk').y);
    assert.ok(rect('Books').y - (group.rect.y + group.rect.h) > 80, 'an empty row keeps its room');
    assert.deepEqual(layout.edges.map((edge) => edge.points.length === 2 && edge.points[0].x === edge.points[1].x), [true, true, true, true], 'blocks above each other are joined by an upright line');
    assert.deepEqual(codes(issues), [['unparsed', 25, ')( what is this']]);
});

test('block diagrams: rows without a number of columns, lines with texts, names used again; without places the auto layout is used', () => {
    const { document: doc, diagrams: [{ issues }] } = importFile('b.mmd', 'block\n  a["Order"] b["Kitchen"] c["Counter"]\n  a -- "a rather long remark on the way" --> b -.-> c\n  c x--o a\n  a["Order book"]');
    assert.deepEqual(issues, []);
    const { layout, rect } = blocks(doc);
    assert.deepEqual([rect('Order book').y, rect('Kitchen').y], [rect('Counter').y, rect('Counter').y], 'one row');
    const [said, dashed, back] = layout.edges;
    assert.ok(said.points.length === 2 && said.points[0].y === said.points[1].y && said.labels[0].bounds.w < said.points[1].x - said.points[0].x, 'the text fits between the two blocks');
    assert.deepEqual([dashed, back].map(({ relation }) => [relation.lineStyle, relation.sourceHead, relation.targetHead]), [['dashed', undefined, 'open'], [undefined, 'cross', 'filledCircle']]);
    // the places belong to the description: a reader for another language may give them, all of them or none
    const build = (nodes) => {
        const made = createEmptyDocument({ diagramType: 'class' });
        const { diagramId } = buildDiagram(made, { type: 'block', nodes: nodes.map(([key, at]) => ({ key, kinds: ['block'], props: { name: key }, at })), links: [], notes: [] }, { rules, defaults, notation, measurer });
        return Object.fromEntries(layoutDiagram(made, diagramId, { notation, rules, measurer }).nodes.map((node) => [node.element.name, node.rect]));
    };
    const turned = build([['last', { x: 1, y: 1 }], ['tall', { x: 0, y: 0, h: 2 }], ['first', { x: 1, y: 0 }]]);
    assert.deepEqual([turned.tall.y, turned.tall.h], [turned.first.y, turned.last.y + turned.last.h - turned.first.y]);
    assert.ok(turned.last.y > turned.first.y && turned.last.x === turned.first.x && turned.first.x > turned.tall.x);
    for (const at of [undefined, { x: 0, y: 0 }]) {
        const { a, b } = build([['a', { x: 0, y: 0 }], ['b', at]]);
        assert.ok(a.x !== b.x || a.y !== b.y, 'nothing lies on anything');
    }
});

test('block diagrams: lines and their texts keep clear of the names of groups and of the edges of shapes', () => {
    const { document: doc } = importFile('b.mmd', ['block', 'columns 3', 'space order["Order"] space', 'space:3', 'block:cold["Cold store"]:3', 'columns 3', 'milk cream butter', 'end', 'space:3',
        'block:dry["A long name of a group"]:3', 'block:deep["Shelf"]', 'flour', 'end', 'end', 'order --> cream', 'order --> butter', 'cream --> flour', 'butter --> order', 'order -- "asks" --> flour'].join('\n'));
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    const { layout } = blocks(doc);
    const groups = layout.nodes.filter((node) => node.element.kind === 'boundary');
    const names = groups.map(({ rect, element, content }) => {
        const w = measurer.width(element.name, content.lines[0].font);
        return { x: rect.x + (rect.w - w) / 2, y: rect.y + content.lines[0].y, w, h: measurer.lineHeight(content.lines[0].font) };
    });
    assert.equal(names.length, 3);
    for (const { points, relation } of layout.edges) {
        for (const name of names) assert.ok(!points.some((p, i) => i > 0 && passesThrough(points[i - 1], p, name)), `${relation.source} → ${relation.target}`);
        assert.ok(points.length <= 6);
    }
    const text = layout.edges[4].labels[0].bounds;
    assert.ok(layout.nodes.every(({ rect }) => text.x + text.w <= rect.x || rect.x + rect.w <= text.x || text.y + text.h <= rect.y || rect.y + rect.h <= text.y), 'the text of a line that runs along a group is written on its other side');
});

/** `A → B: text` (`⇢` for an answer, `+` a create, `~` async; – = the frame), and the fragments. */
const story = (ir) => {
    const name = (key) => (key === null ? '–' : ir.lifelines.find((l) => l.key === key).props.name);
    return ir.timeline.map((e) => (e.t !== 'message' ? [e.t, e.operator ?? e.name, e.guard].filter(Boolean).join(' ')
        : `${name(e.from)} ${{ sync: '→', reply: '⇢', create: '+', async: '~' }[e.kind]} ${name(e.to)}${e.label ? `: ${e.label}` : ''}`));
};

test('ZenUML: a program becomes the messages it says', () => {
    const { document: doc, diagrams: [{ issues }] } = fixture('zenuml.mmd');
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    assert.deepEqual(codes(issues), [['unparsed', 37, '== the end ==']]);
    const { ir } = mermaid(readFileSync(path.join(root, 'tests/fixtures/import/zenuml.mmd'), 'utf8'));
    assert.deepEqual(story(ir), [
        'Reader → Desk: lend(book, card)', 'Desk → Book store: find(book)', 'Book store ⇢ Desk: copy',
        'open alt copy != null', 'Desk + Loan: new(copy, card)', 'Loan → Loan: setDue("in 3 weeks")', 'open par', 'Desk → Post: mail(loan)', 'Post ⇢ Desk', 'else', 'Desk → Book store: mark(copy)', 'Book store ⇢ Desk', 'close', 'Desk ⇢ Reader: loan',
        'else reserved', 'Desk ~ Post: reservation', 'else else', 'Desk ⇢ Reader: not here', 'close',
        'open loop more books', 'Reader → Desk: lend(next)', 'Desk ⇢ Reader', 'close',
        'open alt try', 'Reader → Desk: close()', 'Desk ⇢ Reader', 'else catch error', 'Desk ~ Post: something is wrong', 'else finally', 'Reader → Desk: lock()', 'Desk ⇢ Reader', 'close',
    ]);
    assert.deepEqual(ir.lifelines.map(({ props }) => [props.name, props.isActor ?? props.stereotypes]), [['Reader', true], ['Desk', ['boundary']], ['Book store', ['database', 'slow']], ['Loan', ['entity']], ['Post', undefined]]);
    // the texts between two neighbours fit there
    const { sequence } = lay(doc);
    const x = sequence.lifelines.map((lifeline) => lifeline.cx).sort((a, b) => a - b);
    for (const { label, points, self, element } of sequence.messages) {
        if (!label || self) continue;
        const [left, right] = [Math.min(points[0].x, points[1].x), Math.max(points[0].x, points[1].x)];
        if (x.filter((cx) => cx > left + 20 && cx < right - 20).length === 0) assert.ok(label.w < right - left, element.label);
    }
});

test('ZenUML: callers nobody names, variables, blocks on one line, and what is no program', () => {
    const read = (...lines) => mermaid(['zenuml', ...lines].join('\n'));
    const { ir } = read('Baker', 'Shop.sell(bread) {', '  Order order = new Order(bread,', '    "tomorrow")', '  Price p = order.sum()', '  if (cheap) { return p } else { Shop->Baker: too much }', '}', 'wait()', '@return', 'Shop->Baker: 3 "loaves"');
    assert.deepEqual(story(ir), ['– → Shop: sell(bread)', 'Shop + order: new(bread, "tomorrow")', 'Shop → order: sum()', 'order ⇢ Shop: p: Price', 'open alt cheap', 'Shop ⇢ –: p', 'else else', 'Shop ~ Baker: too much', 'close', 'Baker → Baker: wait()', 'Shop ⇢ Baker: 3 "loaves"']);
    assert.deepEqual([ir.lifelines.map(({ props }) => props.name), ir.lifelines[2].props.classifier], [['Baker', 'Shop', 'order'], 'Order']);
    // a call nobody in the text makes comes through the frame, and its text has room there
    const { document: doc, diagrams: [{ issues }] } = importFile('z.mmd', 'zenuml\nDesk.register(firstName, lastName, phoneNumber)');
    assert.deepEqual([issues, doc.model.elements.filter((e) => e.kind === 'message').map((e) => [e.sourceGate ?? false, e.targetGate ?? false])], [[], [[true, false], [false, true]]]);
    const layout = lay(doc);
    const { label, points } = layout.sequence.messages[0];
    assert.equal(points[0].x, layout.frame.rect.x);
    assert.ok(label.bounds.x > points[0].x && label.bounds.x + label.w < points[1].x);
    assert.deepEqual(read('A.b()', 'ref(Pay the bill, A, "The shop", A)').ir.timeline.at(-1).covered, ['A', 'The shop']);
    const odd = read('return 1', 'A.b() {', '}', '}', '? ? ?', 'while (x) {', '  A.c(');
    assert.deepEqual(codes(odd.issues), [['return-without-call', 2, '1'], ['unparsed', 5, '}'], ['unparsed', 6, '? ? ?']]);
    assert.deepEqual(story(odd.ir), ['– → A: b()', 'A ⇢ –', 'open loop x', '– → A: c()', 'A ⇢ –', 'close'], 'what is not closed ends with the text');
});
