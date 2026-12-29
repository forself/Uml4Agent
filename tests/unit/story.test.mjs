// story.test.mjs — what is told in order: user journeys, Git graphs, packets, event models (layout/charts), and the
// readers of their Mermaid texts (import/mermaid-story.js). What holds for every chart is tested in charts.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { addDiagram, addElement, addRelation, assignContainer, canConnect, placeItem, updateItem, updateDiagram } from '../../src/frontend/uml/model/edit.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { opsBounds } from '../../src/frontend/uml/layout/charts/common.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { parseDiagramText, importDiagramText } from '../../src/frontend/uml/import/index.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { rules, defaults, notation, measurer, schema, sample } from './helpers.mjs';

const T = { rules, defaults, notation, measurer };
const LONG = 'A remarkably long name that goes on and on until nobody remembers how it began';

/** An empty diagram of a type, and short ways to fill it and to look at it. */
function begin(type, chart = null) {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { id } = addDiagram(doc, type, { rules, defaults });
    if (chart) updateDiagram(doc, id, { chart });
    const add = (kind, props = {}, container = null) => {
        const made = addElement(doc, id, kind, { ...T, at: {}, props }).id;
        if (container) assignContainer(doc, made, container);
        return made;
    };
    const link = (kind, a, b) => addRelation(doc, id, kind, a, b, { rules, defaults }).id;
    const lay = () => layoutDiagram(doc, id, { notation, rules, measurer });
    return { doc, id, add, link, lay, chart: () => lay().chart, place: (ref, at) => placeItem(doc, id, ref, at, { rules, defaults }), order: () => doc.diagrams.find((d) => d.id === id).nodes.map((view) => view.ref) };
}
const centre = (rect) => ({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
const by = (p, dx, dy) => ({ x: p.x + dx, y: p.y + dy });
const planOf = (layout) => buildRenderPlan(layout, { notation }).ops;
const textsOf = (ops) => ops.filter((op) => op.op === 'text').map((op) => op.text);

/** No two lines of text lie on each other, and none is outside the frame. */
function assertLegible(layout, what) {
    const texts = planOf(layout).filter((op) => op.op === 'text' && String(op.text).trim()).map((op) => ({ text: op.text, ...opsBounds([op], measurer) }));
    const { x, y, w, h } = layout.frame.rect;
    texts.forEach((one, i) => {
        assert.ok(one.x >= x && one.y >= y && one.x + one.w <= x + w + 0.1 && one.y + one.h <= y + h + 0.1, `${what}: "${one.text}" is inside the frame`);
        for (const other of texts.slice(i + 1)) {
            const apart = one.x + one.w <= other.x + 0.1 || other.x + other.w <= one.x + 0.1 || one.y + one.h <= other.y + 0.1 || other.y + other.h <= one.y + 0.1;
            assert.ok(apart, `${what}: "${one.text}" and "${other.text}"`);
        }
    });
}

/** Whether a line of points runs through a rectangle (its edge does not count). */
function runsThrough(points, { x, y, w, h }) {
    return points.slice(1).some((q, i) => {
        const p = points[i];
        let [from, to] = [0, 1];
        for (const [start, delta, lo, hi] of [[p.x, q.x - p.x, x + 0.5, x + w - 0.5], [p.y, q.y - p.y, y + 0.5, y + h - 0.5]]) {
            if (Math.abs(delta) < 1e-9) { if (start <= lo || start >= hi) return false; continue; }
            const [a, b] = [(lo - start) / delta, (hi - start) / delta];
            [from, to] = [Math.max(from, Math.min(a, b)), Math.min(to, Math.max(a, b))];
        }
        return from < to;
    });
}

/** The same numbers at every run. */
function dice(seed) {
    let state = seed;
    return (count) => { state = (state * 1664525 + 1013904223) >>> 0; return Math.floor((state / 2 ** 32) * count); };
}

test('the samples of the four types: every text can be read', () => {
    for (const name of ['journey', 'git-graph', 'packet', 'event-model']) {
        const doc = sample(name);
        for (const diagram of doc.diagrams) assertLegible(layoutDiagram(doc, diagram.id, { notation, rules, measurer }), `${name}: ${diagram.name}`);
    }
});

/* ───────────────────────── user journey ───────────────────────── */

test('journey: tasks from left to right under their sections, a mark as high as the score, a row for everybody who takes part', () => {
    const j = begin('journey');
    const [out, back] = [j.add('journeySection', { name: 'Out' }), j.add('journeySection', { name: 'Back' })];
    const tasks = [[1, ['Ida', 'Ben']], [5, ['Ida']], [3, ['Cleo', 'Ida']], [4, []]].map(([score, actors], i) => j.add('journeyTask', { name: `Task ${i}`, score, actors }, i < 2 ? out : back));
    const loose = j.add('journeyTask', { name: 'Alone', score: 2 });
    const { parts, place, nudge } = j.chart();
    const at = (id) => centre(parts.get(id).rect);
    const xs = [...tasks, loose].map((id) => at(id).x);
    assert.deepEqual([...xs].sort((a, b) => a - b), xs, 'in the order they are told');
    assert.ok(parts.get(out).rect.x < xs[0] && xs[1] < parts.get(out).rect.x + parts.get(out).rect.w && parts.get(out).rect.x + parts.get(out).rect.w < parts.get(back).rect.x, 'a section stands over its own tasks');
    const step = at(tasks[2]).y - at(tasks[3]).y;                 // from 3 to 4
    assert.ok(step > 0);
    assert.deepEqual([at(tasks[1]).y, at(tasks[3]).y, at(loose).y, at(tasks[0]).y].map((y) => Math.round((at(tasks[2]).y - y) / step)), [2, 1, -1, -2], 'even steps from 1 up to 5');
    // the names of those who take part, in the order they first appear
    const names = textsOf(planOf(j.lay()));
    assert.deepEqual(names.filter((text) => ['Ida', 'Ben', 'Cleo'].includes(text)), ['Ida', 'Ben', 'Cleo']);
    assert.deepEqual(['1', '2', '3', '4', '5'].filter((n) => !names.includes(n)), [], 'the scores are written: colour is not needed');
    // a point says it all: section, place, score
    assert.deepEqual(place(at(tasks[0]), { kind: 'journeyTask', id: tasks[0] }), { container: out, before: tasks[1], props: { score: 1 } });
    assert.deepEqual(place(by(at(tasks[0]), 0, -2 * step), { kind: 'journeyTask', id: tasks[0] }), { container: out, before: tasks[1], props: { score: 3 } });
    j.place(tasks[0], place(by(at(tasks[2]), 4, -step), { kind: 'journeyTask', id: tasks[0] }));
    assert.deepEqual([j.doc.model.elements.find((e) => e.id === back).members, j.doc.model.elements.find((e) => e.id === tasks[0]).score], [[tasks[2], tasks[0], tasks[3]], 4]);
    // the arrow keys: up and down is the score as well, sideways the place
    assert.deepEqual([nudge(tasks[1], 0, -1), nudge(tasks[1], 0, 1).props], [null, { score: 4 }]);
    assert.equal(nudge(tasks[1], -1, 0).before, tasks[0]);
    // without a score there is no mark to be read, but the task is there and can be given one
    updateItem(j.doc, tasks[1], { score: null });
    const unknown = j.chart();
    assert.ok(unknown.parts.get(tasks[1]) && !unknown.parts.get(tasks[1]).leftOver);
});

test('journey: long names, many tasks, nobody, nothing', () => {
    const j = begin('journey');
    for (let s = 0; s < 6; s += 1) {
        const section = j.add('journeySection', { name: s % 2 ? LONG : '' });
        for (let i = 0; i < s; i += 1) j.add('journeyTask', { name: i % 2 ? LONG : '填寫一張很長很長的申請表格並且等待', score: 1 + ((s + i) % 5), actors: i % 3 ? [LONG, `Someone ${i}`] : [] }, section);
    }
    assertLegible(j.lay(), 'long names');
});

/* ───────────────────────── Git graph ───────────────────────── */

/** main: a, b, e — develop: c, d; c starts at a, d is merged into e. */
function history(chart = null) {
    const g = begin('gitGraph', chart);
    const [main, develop] = [g.add('gitBranch', { name: 'main' }), g.add('gitBranch', { name: 'develop' })];
    const [a, b, c, d, e] = [['a', main], ['b', main], ['c', develop], ['d', develop], ['e', main]].map(([name, branch]) => g.add('gitCommit', { name }, branch));
    return { ...g, main, develop, a, b, c, d, e, links: [g.link('gitLink', a, c), g.link('gitLink', d, e)] };
}
const rings = (part) => part.ops.filter((op) => op.op === 'ellipse').length;

test('gitGraph: a lane for each branch, a column for each commit in the order of the diagram; a commit that joins two lines has a ring', () => {
    const g = history();
    const { parts, place, nudge, links } = g.chart();
    const at = (id) => centre(parts.get(id).rect);
    const [t0, t1, t2, t3, t4] = [g.a, g.b, g.c, g.d, g.e].map((id) => at(id).x);
    assert.deepEqual([t1 - t0, t2 - t1, t3 - t2, t4 - t3].map(Math.round), Array(4).fill(Math.round(t1 - t0)), 'one place in time each, across all branches');
    assert.ok(at(g.a).y === at(g.b).y && at(g.b).y === at(g.e).y && at(g.c).y === at(g.d).y && at(g.c).y > at(g.a).y);
    assert.deepEqual([g.a, g.c, g.d, g.e].map((id) => rings(parts.get(id))), [1, 1, 1, 2], 'a merge is a ring; the first commit of a branch is none');
    assert.deepEqual(g.links.map((id) => links.get(id).points.length > 2), [true, true]);
    updateItem(g.doc, g.e, { commitType: 'cherryPick' });
    const picked = g.chart();
    assert.ok(picked.links.get(g.links[1]).ops[0].dash && !links.get(g.links[1]).ops[0].dash, 'what is picked comes along a dashed line');
    updateItem(g.doc, g.e, { commitType: null });
    // a point says branch and time
    assert.deepEqual(place(at(g.b), { kind: 'gitCommit', id: g.b }), { container: g.main, before: g.c });
    assert.deepEqual(place({ x: at(g.d).x + 5, y: at(g.a).y }, { kind: 'gitCommit', id: g.a }), { container: g.main, before: g.e });
    assert.deepEqual(place({ x: at(g.a).x - 5, y: at(g.c).y }, { kind: 'gitCommit', id: null }), { container: g.develop, before: g.a });
    assert.deepEqual(place({ x: 0, y: at(g.c).y + 50 }, { kind: 'gitBranch', id: g.main }), { before: null });
    assert.deepEqual([nudge(g.b, 1, 0), nudge(g.b, 0, 1), nudge(g.a, -1, 0), nudge(g.a, 0, -1)], [{ before: g.d }, { container: g.develop, before: g.c }, null, null]);
    // the same story downwards
    const down = history({ chartDirection: 'TB' }).chart().parts;
    const [first, last] = [...down.values()].filter((part) => !part.behind).map((part) => centre(part.rect)).filter((p, i, all) => i === 0 || i === all.length - 1);
    assert.ok(first.x === last.x && last.y > first.y);
});

test('gitGraph: time does not run in a circle, whichever way round a merge leads', () => {
    const g = history();
    const allowed = (from, to) => canConnect(g.doc, g.id, 'gitLink', from, to, { rules });
    assert.equal(g.link('gitLink', g.b, g.e) !== null, true, 'a commit may have several before it');
    assert.equal(allowed(g.c, g.a).reason ?? allowed(g.c, g.a).code, 'cycle');
    assert.equal(allowed(g.e, g.d).ok, false, 'back over the first of the two lines that lead into it');
    assert.equal(allowed(g.e, g.b).ok, false, 'back over the second');
    assert.equal(allowed(g.c, g.b).ok, true);
});

test('gitGraph: a link runs neither through a commit nor through a name, however busy it gets', () => {
    for (const [seed, chartDirection] of [[1, 'LR'], [2, 'TB'], [3, 'LR'], [4, 'TB'], [5, 'LR']]) {
        const roll = dice(seed);
        const g = begin('gitGraph', { chartDirection });
        const branches = ['main', 'develop', LONG, 'fix/a', 'fix/b'].map((name) => g.add('gitBranch', { name }));
        const commits = Array.from({ length: 24 }, (_, i) => g.add('gitCommit', { name: [`Step ${i}`, LONG, '', '修正登入頁面的錯字'][roll(4)], commitTag: roll(4) ? '' : `v0.${i}` }, branches[roll(5)]));
        for (let i = 0; i < 12; i += 1) {
            const [a, b] = [roll(24), roll(24)].sort((x, y) => x - y);
            if (a !== b && canConnect(g.doc, g.id, 'gitLink', commits[a], commits[b], { rules }).ok) g.link('gitLink', commits[a], commits[b]);
        }
        const layout = g.lay();
        assertLegible(layout, `history ${seed}`);
        const { parts, links } = layout.chart;
        for (const relation of g.doc.model.relations) {
            const { points } = links.get(relation.id);
            for (const id of commits) {
                if (id === relation.source || id === relation.target) continue;
                assert.ok(!runsThrough(points, opsBounds(parts.get(id).ops, measurer)), `history ${seed}: ${relation.id} and commit ${commits.indexOf(id)}`);
            }
        }
    }
});

/* ───────────────────────── packet diagram ───────────────────────── */

test('packet: fields follow each other, each as wide as it has bits; one that does not fit in a row goes on in the next', () => {
    const p = begin('packet', { bitsPerRow: 16 });
    const [kind, length, rest, sum] = [['Kind', 4], ['Length', 8], ['Rest', 12], ['Sum', 1]].map(([name, bits]) => p.add('packetField', { name, bits }));
    const { parts, place } = p.chart();
    const rect = (id) => parts.get(id).rect;
    assert.equal(Math.round((rect(length).w + 2) / (rect(kind).w + 2)), 2, 'eight bits are twice as wide as four');
    assert.ok(rect(kind).x + rect(kind).w <= rect(length).x - 2, 'two pixels of ground between two fields');
    // 4 of the 12 bits still stand in the first row, 8 in the second: that piece bears the name
    assert.ok(rect(rest).y > rect(kind).y && rect(rest).x === rect(kind).x && parts.get(rest).polygon.length === 8);
    const written = (id) => textsOf(parts.get(id).ops);
    assert.deepEqual([written(kind), written(rest), written(sum)], [['Kind', '0', '3'], ['Rest …', '12', '15', 'Rest', '16', '23'], ['Sum', '24']]);
    // a point says the place in the order, in the row it is in
    assert.deepEqual([place(centre(rect(length)), { kind: 'packetField', id: length }), place({ x: rect(kind).x, y: rect(kind).y }, { id: sum })], [{ before: rest }, { before: kind }]);
    assert.deepEqual(place(by(centre(rect(sum)), 0, 500), { id: null }), { before: null });
    // what the number of bits is not said of counts as a byte; bits per row are 32 when nothing is said
    updateItem(p.doc, kind, { bits: null });
    updateDiagram(p.doc, p.id, { chart: { bitsPerRow: null } });
    assert.deepEqual(textsOf(p.chart().parts.get(length).ops), ['Length', '8', '15']);
});

test('packet: a field of a thousand rows takes a few of them; the words of a short field are not broken when they can be kept', () => {
    const short = begin('packet');
    const [door, ajar] = [['Door', 1], ['Door is ajar', 1], ['Rest', 30]].map(([name, bits]) => short.add('packetField', { name, bits }));
    assert.deepEqual([door, ajar].map((id) => textsOf(short.chart().parts.get(id).ops)), [['Door', '0'], ['Door', 'is', 'ajar', '1']]);
    const { w } = short.chart().bounds;
    short.add('packetField', { name: 'Payload', bits: 8 * 65535 });
    assert.equal(short.chart().bounds.w, w, 'large numbers need room only where they stand');
    short.add('packetField', { name: 'End', bits: 1 });
    assertLegible(short.lay(), 'a single bit with a large number');

    const p = begin('packet');
    const [flag, load, end] = [['F', 1], [LONG, 32 * 1000], ['End', 31]].map(([name, bits]) => p.add('packetField', { name, bits }));
    const layout = p.lay();
    assertLegible(layout, 'long fields');
    const { parts, bounds, place } = layout.chart;
    assert.ok(bounds.h < 400 && textsOf(parts.get(load).ops).includes('⋮'));
    assert.deepEqual(textsOf(parts.get(end).ops).slice(-2), ['32001', '32031'], 'the numbers go on after what is left out');
    for (const id of [flag, load, end]) assert.deepEqual(place(centre(parts.get(id).rect), { id }).before, { [flag]: load, [load]: end, [end]: null }[id]);
});

/* ───────────────────────── event model ───────────────────────── */

test('eventModel: a column for each step, the lane by its kind, a lane of its own for every stream', () => {
    const m = begin('eventModel');
    const [page, send, sent, paid, list, robot] = [
        ['Page', 'ui'], ['Send', 'command'], ['Sent', 'event', 'Post'], ['Paid', 'event', 'Bank'], ['List', 'readModel'], ['Robot', 'processor'],
    ].map(([name, eventStepType, eventStream]) => m.add('eventStep', { name, eventStepType, eventStream, text: name === 'Send' ? 'to: Ida\nweight: 2' : undefined }));
    const { parts, place } = m.chart();
    const at = (id) => centre(parts.get(id).rect);
    const xs = [page, send, sent, paid, list, robot].map((id) => at(id).x);
    assert.ok(xs.every((x, i) => !i || x > xs[i - 1] + parts.get(page).rect.w), 'nobody shares a column');
    assert.ok(at(page).y === at(robot).y && at(page).y < at(send).y && at(send).y === at(list).y && at(send).y < at(sent).y && at(sent).y < at(paid).y);
    const texts = textsOf(planOf(m.lay()));
    for (const text of ['Post', 'Bank', 'Command', 'to: Ida', 'weight: 2']) assert.ok(texts.includes(text), `${text} is written`);
    // a point says when; of an event also in which stream
    assert.deepEqual(place({ x: at(sent).x + 1, y: at(paid).y }, { kind: 'eventStep', id: send }), { before: paid });
    assert.deepEqual(place({ x: at(page).x - 1, y: at(paid).y }, { kind: 'eventStep', id: sent }), { before: page, props: { eventStream: 'Bank' } });
    assert.deepEqual(place(at(sent), { kind: 'eventStep', id: sent }), { before: paid, props: { eventStream: 'Post' } });
    m.place(sent, place({ x: at(sent).x, y: at(paid).y }, { kind: 'eventStep', id: sent }));
    assert.equal(m.chart().parts.get(sent).rect.y, m.chart().parts.get(paid).rect.y, 'the stream that is left has no lane any more');
});

test('eventModel: an arrow runs through no other step, and arrows of different steps do not run on each other', () => {
    for (const seed of [1, 2, 3, 4]) {
        const roll = dice(seed);
        const m = begin('eventModel');
        const kinds = ['ui', 'processor', 'command', 'readModel', 'event', 'event'];
        const steps = Array.from({ length: 18 }, (_, i) => m.add('eventStep', { name: roll(3) ? `Step ${i}` : LONG, eventStepType: kinds[roll(6)], eventStream: ['', 'Loans', LONG][roll(3)], text: roll(3) ? '' : `${LONG}\nid: ${i}` }));
        for (let i = 0; i < 14; i += 1) { const [a, b] = [roll(18), roll(18)]; if (a !== b) m.link('eventLink', steps[a], steps[b]); }
        const layout = m.lay();
        assertLegible(layout, `model ${seed}`);
        const { parts, links } = layout.chart;
        const level = [];                                       // the legs along the lanes: { y, lo, hi, source }
        for (const { id, source, target } of m.doc.model.relations) {
            const { points } = links.get(id);
            for (const step of steps) if (step !== source && step !== target) assert.ok(!runsThrough(points, parts.get(step).rect), `model ${seed}: ${id} and step ${steps.indexOf(step)}`);
            points.slice(1).forEach((q, i) => { const p = points[i]; if (Math.abs(p.y - q.y) < 0.01 && Math.abs(p.x - q.x) > 12) level.push({ y: p.y, lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x), source, id }); });
        }
        level.forEach((one, i) => level.slice(i + 1).forEach((other) => {
            assert.ok(one.source === other.source || Math.abs(one.y - other.y) > 2 || one.hi <= other.lo || other.hi <= one.lo, `model ${seed}: ${one.id} on ${other.id}`);
        }));
    }
});

/* ───────────────────────── the readers of the Mermaid texts ───────────────────────── */

const read = (text) => parseDiagramText(text, { path: 'a.mmd' })[0];
const issuesOf = (entry) => entry.issues.map((issue) => [issue.line, issue.code]);
/** The same text as a document: it is valid, and nothing more is left out than the reader said. */
function imported(text) {
    const doc = createEmptyDocument({ diagramType: 'class' });
    const { diagrams, skipped } = importDiagramText(doc, text, { path: 'a.mmd', ...T });
    assert.deepEqual([skipped, diagrams.length], [[], 1]);
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.ok(valid, JSON.stringify(issues.slice(0, 3)));
    const diagram = doc.diagrams.find((d) => d.id === diagrams[0].diagramId);
    assertLegible(layoutDiagram(doc, diagram.id, { notation, rules, measurer }), 'imported');
    const elements = new Map(doc.model.elements.map((element) => [element.id, element]));
    return { diagram, items: diagram.nodes.map((view) => elements.get(view.ref)), joined: doc.model.relations.map((r) => [elements.get(r.source).name ?? '', elements.get(r.target).name ?? '']), issues: diagrams[0].issues.map((issue) => [issue.line, issue.code]) };
}

test('a Mermaid journey: sections, tasks with a score and those who take part; tasks before the first section are allowed', () => {
    const { diagram, items, issues } = imported('journey\n  title A visit\n  Find the number: 4: Patient\n  section Before\n    Call: 2: Patient, Desk\n    Fill in the form<br/>at home: 3\n  section There\n    Wait: 0: Patient\n    Read: the sign: 5: Patient\n    who knows\n');
    assert.equal(diagram.name, 'A visit');
    assert.deepEqual(items.filter((item) => item.kind === 'journeyTask').map((item) => [item.name, item.score, item.actors ?? []]),
        [['Find the number', 4, ['Patient']], ['Call', 2, ['Patient', 'Desk']], ['Fill in the form at home', 3, []], ['Wait', 1, ['Patient']], ['Read: the sign', 5, ['Patient']]]);
    const sections = items.filter((item) => item.kind === 'journeySection');
    assert.deepEqual(sections.map((item) => [item.name, item.members.length]), [['Before', 2], ['There', 2]]);
    assert.deepEqual(issues, [[8, 'unsupported'], [10, 'unparsed']], 'a score outside 1 to 5 is brought into it, and said');
});

test('a Mermaid gitGraph: commits on the branch that is checked out, a branch begins where the one before it stood', () => {
    const { diagram, items, joined, issues } = imported([
        'gitGraph TB:', '  commit id: "Shop" tag: "v1"', '  branch "menu/summer" order: 3', '  commit "Salads" type: HIGHLIGHT id: "s1"', '  branch develop', '  checkout main',
        '  commit type: REVERSE id: "Typo" msg: "Fix a typo"', '  switch develop', '  commit', '  checkout main', '  merge develop id: "Ready" tag: "v2" tag: "stable"', '  cherry-pick id: "s1" parent: "x"',
        '  merge main', '  checkout nowhere', '  fetch origin', '  commit id: "Last" type: FUNNY',
    ].join('\n'));
    assert.equal(diagram.chart.chartDirection, 'TB');
    const nameOf = new Map(items.map((item) => [item.id, item.name || '-']));
    assert.deepEqual(items.filter((item) => item.kind === 'gitBranch').map((item) => [item.name, item.members.map((id) => nameOf.get(id)).join(' ')]),
        [['main', 'Shop Typo Ready s1 Last'], ['develop', '-'], ['menu/summer', 's1']], 'the lanes: by their order, else as they appear');
    assert.deepEqual(items.filter((item) => item.kind === 'gitCommit').map((item) => [item.name ?? '', item.commitType, item.commitTag, item.documentation].filter((value) => value !== undefined && value !== 'normal').join('|')),
        ['Shop|v1', 's1|highlight|Salads', 'Typo|reverse|Fix a typo', '', 'Ready|v2, stable', 's1|cherryPick', 'Last'], 'in the order they were made');
    assert.deepEqual(joined, [['Shop', 's1'], ['s1', ''], ['', 'Ready'], ['s1', 's1']]);
    assert.deepEqual(issues, [[12, 'unsupported'], [13, 'link-skipped'], [14, 'link-skipped'], [15, 'unparsed'], [16, 'unparsed']], 'a branch into itself, an unknown branch, an unknown command, an unknown type');
    assert.deepEqual(issuesOf(read('gitGraph BT:\n commit')), [[1, 'unsupported']], 'upwards becomes downwards');
    const tagged = read(`gitGraph\n commit ${Array.from({ length: 60 }, (_, i) => `tag: "tag number ${i}"`).join(' ')}`);
    const tags = tagged.ir.nodes.at(-1).props.commitTag.split(', ');
    assert.deepEqual([tags.at(-1), tags.join(', ').length <= 512, issuesOf(tagged)], [`tag number ${tags.length - 1}`, true, [[2, 'unsupported']]], 'as many tags as there is room for; the others are named');
    assert.deepEqual(read('gitGraph:\n commit').ir.settings, {});
});

test('a Mermaid packet: ranges of bits, single bits and counts; what does not follow on the bit before it is said', () => {
    const { diagram, items, issues } = imported('packet-beta\ntitle Oven report\n0-3: "Kind"\n4: "Door"\n+11: "Oven<br/>number"\n24-31: "Fan"\n32-63: "Time"\n9-3: "wrong"\n+0: "nothing"\n0-99999999999999: "too long"\nhello\n');
    assert.equal(diagram.name, 'Oven report');
    assert.deepEqual(items.map((item) => [item.name, item.bits]), [['Kind', 4], ['Door', 1], ['Oven number', 11], ['Fan', 8], ['Time', 32]]);
    assert.deepEqual(issues, [[6, 'unsupported'], [8, 'unparsed'], [9, 'unparsed'], [10, 'unparsed'], [11, 'unparsed']]);
});

test('a Mermaid event model: frames with their data; a step comes from the last one that fits, unless the text says otherwise', () => {
    const { items, joined, issues } = imported([
        'eventmodeling', 'tf 01 ui Page', 'tf 02 cmd Order [[Cake]]', 'tf 03 evt Orders.Ordered', 'tf 04 evt Orders.Paid `json`{ "sum": 12 }', 'timeframe 05 readmodel List ->> 03 ->> 04', 'tf 06 pcr Planner',
        'tf 07 command Bake', 'tf 08 event Ovens.Started `json`{', '  "oven": 2,', '  "at": { "hour": 9 }', '}', 'rf 09 ui Shop.Counter', 'tf 10 cmd HandOver ->> 77', 'tf 10 evt Orders.Left [[Gone]]', 'tf 11 what Thing', 'tf 12 constructor Thing',
        'data Cake {', '  cake: tart', '}', 'data Never {', 'tf 13 rmo Report',
    ].join('\n'));
    assert.deepEqual(items.map((item) => [item.name, item.eventStepType, item.eventStream, item.text].filter((value) => value !== undefined).join('|')), [
        'Page|ui', 'Order|command|cake: tart', 'Ordered|event|Orders', 'Paid|event|Orders|"sum": 12', 'List|readModel', 'Planner|processor', 'Bake|command', 'Started|event|Ovens|"oven": 2,\n"at": { "hour": 9 }',
        'Shop.Counter|ui', 'HandOver|command', 'Left|event|Orders', 'Report|readModel',
    ]);
    assert.deepEqual(joined.map((pair) => pair.join(' ')), ['Page Order', 'Order Ordered', 'Order Paid', 'Ordered List', 'Paid List', 'List Planner', 'Planner Bake', 'Bake Started', 'HandOver Left', 'Left Report'], 'nothing leads into a reset frame');
    assert.deepEqual(issues, [[15, 'duplicate'], [16, 'unparsed'], [17, 'unparsed'], [21, 'unparsed'], [15, 'unparsed'], [21, 'unparsed'], [14, 'link-skipped']]);
    // the stream is on the side where the names repeat
    const streams = (...names) => read(`eventmodeling\n${names.map((name, i) => `tf ${i} evt ${name}`).join('\n')}`).ir.nodes.map((node) => `${node.props.eventStream}/${node.props.name}`);
    assert.deepEqual([streams('Loans.Lent', 'Loans.Returned'), streams('Lent.Loans', 'Returned.Loans'), streams('Shop.Loans.Lent')], [['Loans/Lent', 'Loans/Returned'], ['Loans/Lent', 'Loans/Returned'], ['Shop.Loans/Lent']]);
});

test('what a Mermaid text sets in its front matter or in a directive: the main branch, the bits of a row', () => {
    const lanes = (text) => read(text).ir.nodes.filter((node) => node.kinds[0] === 'gitBranch').map((node) => node.props.name);
    const graph = 'gitGraph\n commit id: "one"\n branch side order: 1\n commit id: "two"\n checkout trunk\n merge side';
    const front = `---\ntitle: Trunk\nconfig:\n  gitGraph:\n    # mainBranchName: old\n    mainBranchName: trunk\n    mainBranchOrder: 2\n---\n${graph}`;
    assert.deepEqual([lanes(front), read(front).name, issuesOf(read(front))], [['side', 'trunk'], 'Trunk', []]);
    for (const directive of ["%%{init: { 'gitGraph': { 'mainBranchName': 'trunk' } } }%%\n", "%%{\n  init: {\n    'gitGraph': { 'mainBranchName': 'trunk' }\n  }\n}%%\n", '%%{init: {"gitGraph": {"mainBranchName": "trunk"}}}%% ']) {
        const text = `${directive}${graph}\n%%{wrap}%%`;                // (another one after it)
        assert.deepEqual([lanes(text), issuesOf(read(text))], [['trunk', 'side'], []], directive);
    }
    assert.deepEqual([lanes(graph), issuesOf(read(graph))], [['main', 'side'], [[5, 'link-skipped'], [6, 'link-skipped']]], 'without the setting there is no such branch');
    const rows = (value) => read(`---\nconfig:\n  packet:\n    bitsPerRow: ${value}\n---\npacket\n0-7: "A"`).ir.settings;
    assert.deepEqual([rows(16), rows(0), rows(4.5), rows('wide'), rows(100000)], [{ bitsPerRow: 16 }, {}, {}, {}, {}]);
    // a directive over several lines before any other kind of diagram; one that is never closed is a comment
    for (const start of ['%%{\n  init: { "theme": "dark" }\n}%%\n', '%%{ a remark\n']) assert.deepEqual([read(`${start}flowchart LR\n a --> b`).ir.nodes.length, issuesOf(read(`${start}flowchart LR\n a --> b`))], [2, []]);
});

test('the readers stay quick and quiet with texts that make no sense', () => {
    const lines = (count, line) => Array.from({ length: count }, (_, i) => line(i)).join('\n');
    const odd = [':', ': :', 'title', 'section', 'commit:', 'commit id:', 'branch', 'merge', 'cherry-pick', 'checkout', '-', '+', '0-', '+:', 'tf', 'tf 1', 'tf 1 ui', 'tf 1 ui [[', 'tf 1 ui {', 'data', 'data {', 'data x', 'data x {', '}', '{', '__proto__: 3: x', 'commit __proto__: "x"', 'tf 1 __proto__ x'].join('\n');
    for (const word of ['journey', 'gitGraph', 'packet', 'eventmodeling']) {
        assert.equal(read(`${word}\n${odd}`).ir?.type, word === 'eventmodeling' ? 'eventModel' : word, 'never fails as a whole');
        assert.deepEqual(read(word).ir.nodes.length, word === 'gitGraph' ? 1 : 0);
    }
    const started = performance.now();
    read(`eventmodeling\n${lines(40_000, (i) => `tf ${i} evt E${i} [[D${i}]]`)}\n${lines(20_000, (i) => `data D${i} {`)}`);
    read(`gitGraph\n${lines(30_000, (i) => (i % 3 ? 'commit' : `branch b${i}`))}`);
    // a very long run of one sign, wherever it stands in a line
    const long = [['journey', 'Read: the sign: 5: Patient'], ['gitGraph', 'commit id: "Shop" tag: "v1"'], ['packet', '0-15: "Kind"'], ['eventmodeling', 'tf 1 evt Orders.Paid ->> 3 [[Cake]] {'], ['%%{init: {"packet": {"bitsPerRow": 16}}}%%', 'packet']];
    for (const [word, line] of long) for (const sign of [' ', '"', '-', ':']) for (let at = 0; at <= line.length; at += 3) {
        const text = `${word}\n${line.slice(0, at)}${sign.repeat(100_000)}${line.slice(at)}`;
        parseDiagramText(text, { path: 'a.mmd', limits: { lineChars: Infinity } });
    }
    assert.ok(performance.now() - started < 5000, `${Math.round(performance.now() - started)} ms`);
});

/* ───────────────────────── all of them ───────────────────────── */

test('three hundred items of each type are drawn in well under a second', () => {
    const filled = {
        journey: (d) => { let section; for (let i = 0; i < 300; i += 1) { if (i % 10 === 0) section = d.add('journeySection'); else d.add('journeyTask', { score: 1 + (i % 5), actors: [`Actor ${i % 12}`] }, section); } },
        gitGraph: (d) => { const lanes = Array.from({ length: 10 }, (_, i) => d.add('gitBranch', { name: `b${i}` })); const all = Array.from({ length: 290 }, (_, i) => d.add('gitCommit', { name: `c${i}` }, lanes[(i * 7) % 10])); for (let i = 5; i < 290; i += 3) d.link('gitLink', all[i - 5], all[i]); },
        packet: (d) => { for (let i = 0; i < 300; i += 1) d.add('packetField', { name: `Field ${i}`, bits: 1 + ((i * 5) % 40) }); },
        eventModel: (d) => { const all = Array.from({ length: 300 }, (_, i) => d.add('eventStep', { eventStepType: ['ui', 'command', 'event', 'readModel'][i % 4], eventStream: `s${i % 5}`, text: 'id: 1' })); for (let i = 1; i < 300; i += 1) d.link('eventLink', all[i - 1], all[i]); },
    };
    for (const [type, fill] of Object.entries(filled)) {
        const d = begin(type);
        fill(d);
        const started = performance.now();
        const layout = d.lay();
        const ops = planOf(layout);
        const ms = performance.now() - started;
        assert.ok(ops.length > 600 && ms < 900, `${type}: ${ops.length} ops in ${Math.round(ms)} ms`);
        assert.ok([...layout.chart.parts.values()].every((part) => !part.leftOver), type);
    }
});
