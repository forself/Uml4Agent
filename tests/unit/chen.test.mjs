// Chen notation: a second diagram type of the ER family that draws the same entities and relationships another
// way — attributes as ellipses around the entity, the relationship as a diamond, participation as double lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createEmptyDocument, cloneJson } from '../../src/frontend/uml/model/document.js';
import { addDiagram, addElement, addRelation, convertDiagram, familyOfDiagram, diagramCatalog, paletteFor, foreignItems, EditError } from '../../src/frontend/uml/model/edit.js';
import { validateDocument, validateTables } from '../../src/frontend/uml/model/validate.js';
import { layoutDiagram, specFor, relationSpecFor, chenRatios } from '../../src/frontend/uml/layout/layout.js';
import { spreadAngles } from '../../src/frontend/uml/layout/measure.js';
import { autoLayout } from '../../src/frontend/uml/layout/auto-layout.js';
import { offsetPolyline } from '../../src/frontend/uml/layout/geometry.js';
import { buildRenderPlan } from '../../src/frontend/uml/render/render-plan.js';
import { parseColumn, columnToText } from '../../src/frontend/uml/render/text-parse.js';
import { tablesFromModel, emitSql, createDialect, parseSql, importSql, resolveForeignKeys } from '../../src/frontend/uml/sql/index.js';
import { fieldNamesFor, readValues, buildPatches } from '../../src/frontend/studio/form-codec.js';
import { mergeNotation } from '../../src/frontend/uml/notation/merge.js';
import { root, readJson, sample, schema, rules, defaults, notation, umlNotation, erNotation, measurer, golden } from './helpers.mjs';

const tables = { rules, defaults, notation };
const forms = readJson('src/frontend/studio/uml-element-forms.json');
const dialects = readJson('src/frontend/uml/sql/sql-dialects.json');
const errorsOf = (doc) => validateDocument(doc, { schema, rules }).issues.filter((i) => i.severity === 'error').map((i) => `${i.path} ${i.message}`);
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const boxOf = (node, s) => ({ x: node.rect.x + s.cx - s.rx, y: node.rect.y + s.cy - s.ry, w: s.rx * 2, h: s.ry * 2 });
const opsOf = (plan) => plan.ops;

test('a diagram type may draw kinds its own way: the Chen diagram is of the ER family and shows the same kinds', () => {
    assert.deepEqual(validateTables({ schema, rules, notation, defaults }), []);
    assert.deepEqual([familyOfDiagram(rules, 'erChen'), rules.families.er.diagrams, rules.diagrams.erChen, rules.categories.structure.slice(4, 6)], ['er', ['er', 'erChen'], rules.diagrams.er, ['er', 'erChen']]);
    assert.deepEqual(diagramCatalog(rules).filter((group) => ['uml', 'er', 'structure'].includes(group.id)).map((group) => [group.id, group.types.length]), [['uml', 13], ['er', 2], ['structure', rules.categories.structure.length]]);
    assert.deepEqual(paletteFor('erChen', { rules }), paletteFor('er', { rules }), 'the same tools: the model is the same');
    // the legend: what the type says replaces the general entry; every other type and kind is drawn as before
    const entity = { id: 'e', kind: 'entity', name: 'E' };
    assert.deepEqual([specFor(entity, {}, notation, 'erChen').shape, specFor(entity, {}, notation, 'er').shape, specFor(entity, {}, notation).shape], ['chenEntity', 'entityTable', 'entityTable']);
    assert.deepEqual([!!relationSpecFor('relationship', notation, 'erChen').diamond, relationSpecFor('relationship', notation, 'er').heads, relationSpecFor('anchor', notation, 'erChen')], [true, 'byCardinality', notation.relations.anchor]);
    assert.equal(specFor({ id: 'n', kind: 'note' }, {}, notation, 'erChen'), notation.elements.note);
    assert.equal(umlNotation.diagrams, undefined, 'the UML legend has no such overrides');
    // the check of the tables knows these entries
    const broken = mergeNotation(umlNotation, { ...erNotation, diagrams: { nowhere: { elements: {} }, erChen: { elements: { ghost: { shape: 'rect' }, entity: { shape: 'blob' } }, relations: { relationship: { line: 'wavy' } } } } });
    const errors = validateTables({ schema, rules, notation: broken, defaults });
    for (const part of ['unknown diagram type "nowhere"', 'draws unknown element "ghost"', 'unknown shape "blob"', 'line style "wavy" unknown']) assert.ok(errors.some((e) => e.includes(part)), `${part}\n${errors.join('\n')}`);
});

test('things around a centre are spread over the directions that are free', () => {
    const deg = (list) => list.map((a) => Math.round((((a * 180) / Math.PI) % 360 + 360) % 360));
    assert.deepEqual(deg(spreadAngles(4)), [270, 0, 90, 180], 'nothing to avoid: all the way round, the first one on top');
    assert.deepEqual(deg(spreadAngles(1)), [270]);
    assert.deepEqual(spreadAngles(0, [1]), []);
    // a relationship leaves to the right (0°) and one downwards (90°): nothing within the clearance of either
    const clear = (24 * Math.PI) / 180;
    for (const count of [1, 2, 3, 5, 8]) {
        const angles = spreadAngles(count, [0, Math.PI / 2], clear);
        assert.equal(angles.length, count);
        for (const angle of angles) for (const blocked of [0, Math.PI / 2]) {
            const apart = Math.abs(Math.atan2(Math.sin(angle - blocked), Math.cos(angle - blocked)));
            assert.ok(apart >= clear - 0.02, `${count}: ${deg([angle])}° is ${Math.round((apart * 180) / Math.PI)}° from ${deg([blocked])}°`);
        }
    }
    // the larger free arc gets more of them
    const split = deg(spreadAngles(6, [0, Math.PI / 2], clear));
    assert.deepEqual([split.filter((a) => a > 24 && a < 66).length, split.filter((a) => a > 114 && a < 336).length], [1, 5]);
    // no room left beside what is to be avoided: all the way round after all
    assert.equal(spreadAngles(40, Array.from({ length: 12 }, (_, i) => (i * Math.PI) / 6), 0.25).length, 40);
});

test('an entity in Chen notation: a rectangle, its attributes as ellipses around it, clear of its relationships', () => {
    const doc = sample('er-chen');
    const layout = layoutDiagram(doc, 'd_chen', { notation, rules, measurer });
    const node = (id) => layout.nodes.find((n) => n.id === id);
    const member = node('e_member');
    assert.deepEqual([member.content.kind, member.shape, member.content.double, member.content.lines.map((l) => [l.text, l.font.bold])], ['chenEntity', 'chenEntity', false, [['Member', true]]]);
    assert.deepEqual(member.content.satellites.map((s) => [s.name, s.underline, s.dashed, s.double]),
        [['id', 'solid', false, false], ['cardNumber', null, false, false], ['name', null, false, false], ['loanCount', null, true, false]], 'a key is underlined, a derived attribute dashed');
    assert.deepEqual(node('e_title').content.satellites.map((s) => [s.name, s.double]).pop(), ['genres', true], 'an attribute of several values is a double ellipse');
    const item = node('e_item');
    assert.deepEqual([item.content.double, item.content.satellites.map((s) => [s.name, s.underline])], [true, [['lineNo', 'dashed'], ['returnedOn', null]]], 'a weak entity: double rectangle, dashed underline for its partial key');
    for (const n of layout.nodes.filter((x) => x.kind === 'entity')) {
        const boxes = n.content.satellites.map((s) => boxOf(n, s));
        assert.deepEqual(n.extraBounds, boxes, `${n.id}: the ellipses count as part of the node`);
        boxes.forEach((a, i) => {
            assert.ok(!overlap(a, n.rect), `${n.id}: ${n.content.satellites[i].name} is outside the rectangle`);
            boxes.forEach((b, j) => { if (i < j) assert.ok(!overlap(a, b), `${n.id}: ${n.content.satellites[i].name} and ${n.content.satellites[j].name} do not touch`); });
        });
        // each ellipse is wide enough for its name and joined to the rectangle by a line that starts on its border
        for (const s of n.content.satellites) {
            assert.ok(s.rx * 2 >= measurer.width(s.text, s.font) + 8, `${n.id}.${s.name}`);
            const { x1, y1 } = s.spoke;
            assert.ok(Math.min(Math.abs(x1), Math.abs(x1 - n.rect.w), Math.abs(y1), Math.abs(y1 - n.rect.h)) < 0.01, `${n.id}.${s.name}: the line starts on the rectangle`);
        }
    }
    // no ellipse lies in the direction of a relationship: the lines of the entity's relationships miss all of them
    for (const edge of layout.edges.filter((e) => e.kind === 'relationship')) {
        for (const n of [edge.sourceNode, edge.targetNode]) {
            for (const s of n.content.satellites) {
                const box = boxOf(n, s);
                const hit = edge.points.some((p, i) => {
                    if (!i) return false;
                    const a = edge.points[i - 1];
                    return Array.from({ length: 41 }, (_, k) => ({ x: a.x + ((p.x - a.x) * k) / 40, y: a.y + ((p.y - a.y) * k) / 40 })).some((q) => q.x > box.x && q.x < box.x + box.w && q.y > box.y && q.y < box.y + box.h);
                });
                assert.ok(!hit, `${edge.id} does not run through ${n.id}.${s.name}`);
            }
        }
    }
    // a foreign key attribute is not drawn — the relationship says it; hiding the attributes of a node hides them all
    const physical = sample('er-diagram');
    convertDiagram(physical, 'd_er', 'erChen', { rules });
    const converted = layoutDiagram(physical, 'd_er', { notation, rules, measurer });
    assert.deepEqual(converted.nodes.find((n) => n.id === 'e_item').content.satellites.map((s) => s.name), ['lineNo', 'returnedOn']);
    assert.deepEqual(converted.nodes.find((n) => n.id === 'e_copy').content.satellites.map((s) => s.name), ['id', 'shelf']);
    physical.diagrams[0].nodes.find((v) => v.ref === 'e_copy').compartments = { attributes: false };
    assert.deepEqual(layoutDiagram(physical, 'd_er', { notation, rules, measurer }).nodes.find((n) => n.id === 'e_copy').content.satellites, []);
    // many attributes: the ring grows until they do not touch
    const big = createEmptyDocument({ name: 'T' });
    const { id } = addDiagram(big, 'erChen', { rules, defaults });
    const wide = addElement(big, id, 'entity', { ...tables, x: 400, y: 400, props: { name: 'Wide', attributes: Array.from({ length: 18 }, (_, i) => ({ name: `attributeNumber${i}` })) } });
    const ring = layoutDiagram(big, id, { notation, rules, measurer }).nodes.find((n) => n.id === wide.id);
    const boxes = ring.content.satellites.map((s) => boxOf(ring, s));
    assert.ok(boxes.length === 18 && boxes.every((a, i) => boxes.every((b, j) => i === j || !overlap(a, b))), 'eighteen ellipses, none on another');
});

test('a relationship in Chen notation: a diamond on the line, double lines for total participation, 1 / N / M', () => {
    const doc = sample('er-chen');
    const layout = layoutDiagram(doc, 'd_chen', { notation, rules, measurer });
    const edge = (id) => layout.edges.find((e) => e.id === id);
    const takes = edge('r_takes');
    const middle = { x: (takes.points[0].x + takes.points[takes.points.length - 1].x) / 2, y: (takes.points[0].y + takes.points[takes.points.length - 1].y) / 2 };
    assert.ok(Math.abs(takes.diamond.rect.x + takes.diamond.rect.w / 2 - middle.x) < 0.5 && Math.abs(takes.diamond.rect.y + takes.diamond.rect.h / 2 - middle.y) < 0.5, 'the diamond is in the middle of the line');
    assert.equal(takes.diamond.text, 'takes');
    // the name fits inside the diamond: a centred box of the text's size lies within it
    for (const e of layout.edges.filter((x) => x.diamond)) {
        const { w, h } = e.diamond.rect;
        const tw = measurer.width(e.diamond.text, e.diamond.font);
        assert.ok(tw / w + measurer.lineHeight(e.diamond.font) / h <= 1.001, `${e.id}: "${e.diamond.text}" fits its diamond`);
        assert.deepEqual([e.sourceHead, e.targetHead, e.dash, e.labels.some((l) => l.key === 'name')], ['none', 'none', [], false], `${e.id}: no line ends, solid, the name is in the diamond`);
    }
    // Member (exactly one) takes Loan (zero or many): every loan has a member — the Loan half is double, the Member half single
    assert.deepEqual(takes.halves.map((half) => half.double), [false, true]);
    assert.deepEqual([edge('r_lists').halves.map((h) => h.double), edge('r_home').halves.map((h) => h.double), edge('r_holds').halves.map((h) => h.double)], [[true, true], [false, false], [false, true]]);
    // the two halves meet in the middle and together are the whole line
    assert.deepEqual([takes.halves[0].points[0], takes.halves[1].points[takes.halves[1].points.length - 1]], [takes.points[0], takes.points[takes.points.length - 1]]);
    // the ratio at each end; M at the source when both ends are many
    const texts = (e) => Object.fromEntries(e.labels.map((l) => [l.key, l.text]));
    assert.deepEqual([texts(takes), texts(edge('r_reserves')), texts(edge('r_home'))], [
        { sourceMultiplicity: '1', targetMultiplicity: 'N' }, { sourceMultiplicity: 'M', targetMultiplicity: 'N' }, { sourceMultiplicity: '1', targetMultiplicity: 'N' },
    ]);
    assert.deepEqual([chenRatios({ sourceCardinality: 'zeroOrOne' }, { one: '1' }), chenRatios({}, {})], [{ source: '1', target: '' }, { source: '', target: '' }]);
    // a double diamond only where the relationship identifies a weak entity
    assert.deepEqual(layout.edges.filter((e) => e.diamond?.double).map((e) => e.id), ['r_lists']);
    const inner = edge('r_lists').diamond.inner;
    const outer = edge('r_lists').diamond.rect;
    assert.ok(inner.w < outer.w && inner.h < outer.h && Math.abs(inner.x + inner.w / 2 - (outer.x + outer.w / 2)) < 0.01);
    // the anchor of the note is drawn as everywhere else
    assert.deepEqual([edge('a_weak').diamond ?? null, edge('a_weak').dash], [null, notation.lineStyles[notation.relations.anchor.line]]);

    // the drawing
    const plan = buildRenderPlan(layout, { notation });
    const ops = opsOf(plan);
    assert.equal(ops.filter((op) => op.op === 'polygon' && op.diamond).length, 7);
    assert.equal(ops.filter((op) => op.op === 'polygon' && op.identifying).length, 1);
    assert.deepEqual([ops.filter((op) => op.participation === 'total').length, ops.filter((op) => op.participation === 'partial').length], [14, 7], 'seven double halves (two lines each), seven single ones');
    assert.deepEqual(ops.filter((op) => op.diamondLabel).map((op) => op.text).sort(), ['has', 'holds', 'home of', 'lent as', 'lists', 'reserves', 'takes']);
    assert.equal(ops.filter((op) => op.op === 'ellipse' && op.attribute).length, 18);
    assert.deepEqual([ops.filter((op) => op.keyUnderline === 'solid').length, ops.filter((op) => op.keyUnderline === 'dashed').length, ops.filter((op) => op.manyValued).length, ops.filter((op) => op.op === 'ellipse' && op.dash).length], [5, 1, 1, 1]);
    assert.equal(ops.filter((op) => op.weakEntity).length, 1);
    // clicking an ellipse picks its entity, clicking a diamond its relationship
    assert.equal(plan.hits.filter((h) => h.part === 'attribute').length, 18);
    assert.ok(plan.hits.filter((h) => h.part === 'attribute').every((h) => h.kind === 'node' && doc.model.elements.some((e) => e.id === h.id && e.kind === 'entity')));
    assert.deepEqual(plan.hits.filter((h) => h.part === 'diamond').map((h) => h.id).sort(), ['r_has', 'r_holds', 'r_home', 'r_lent', 'r_lists', 'r_reserves', 'r_takes']);
    // the frame is around all of it, ellipses and diamonds included
    for (const n of layout.nodes) for (const b of n.extraBounds) assert.ok(b.x >= layout.content.x && b.y >= layout.content.y && b.x + b.w <= layout.content.x + layout.content.w && b.y + b.h <= layout.content.y + layout.content.h);
    const { created, expected } = golden('er-chen.plan.json', plan);
    if (!created) assert.deepEqual(JSON.parse(JSON.stringify(plan)), expected);

    // a double line keeps its distance all along, also round a corner
    const bent = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }];
    assert.deepEqual([offsetPolyline(bent, 2), offsetPolyline(bent, -2), offsetPolyline(bent, 0)], [[{ x: 0, y: -2 }, { x: 102, y: -2 }, { x: 102, y: 80 }], [{ x: 0, y: 2 }, { x: 98, y: 2 }, { x: 98, y: 80 }], bent]);
});

test('one model, two notations: a diagram is switched between crow\'s foot and Chen, nothing else changes', () => {
    const doc = sample('er-diagram');
    doc.diagrams[0].nodes[0].w = 220;
    doc.diagrams[0].nodes[0].h = 120;
    const noteView = doc.diagrams[0].nodes.find((v) => v.ref === 'n_weak');
    noteView.w = 200;
    const before = cloneJson(doc);
    assert.equal(convertDiagram(doc, 'd_er', 'er', { rules }), false, 'the same notation: nothing to do');
    assert.equal(convertDiagram(doc, 'd_er', 'erChen', { rules }), true);
    assert.deepEqual([doc.diagrams[0].type, doc.model, errorsOf(doc)], ['erChen', before.model, []], 'the model is untouched');
    assert.deepEqual(doc.diagrams[0].nodes.map((v) => [v.ref, v.x, v.y]), before.diagrams[0].nodes.map((v) => [v.ref, v.x, v.y]), 'positions stay');
    assert.deepEqual([doc.diagrams[0].nodes[0].w, doc.diagrams[0].nodes[0].h, noteView.w], [undefined, undefined, 200], 'the size of an entity belonged to the table; the note keeps its own');
    assert.deepEqual(doc.diagrams[0].edges, before.diagrams[0].edges);
    const layout = layoutDiagram(doc, 'd_er', { notation, rules, measurer });
    assert.ok(layout.nodes.filter((n) => n.kind === 'entity').every((n) => n.content.kind === 'chenEntity') && layout.edges.filter((e) => e.kind === 'relationship').every((e) => e.diamond));
    assert.deepEqual(foreignItems(doc, 'd_er', rules), 0);
    convertDiagram(doc, 'd_er', 'er', { rules });
    delete before.diagrams[0].nodes[0].w;
    delete before.diagrams[0].nodes[0].h;
    assert.deepEqual(doc, before, 'and back again');
    // only within a family, and only to a type that can show what the diagram shows
    const classes = sample('class-diagram');
    assert.throws(() => convertDiagram(classes, 'd_domain', 'erChen', { rules }), (error) => error instanceof EditError && error.code === 'type');
    assert.throws(() => convertDiagram(doc, 'd_er', 'class', { rules }), EditError);
    assert.throws(() => convertDiagram(doc, 'd_er', 'nonsense', { rules }), EditError);
    const narrow = cloneJson(rules);
    narrow.diagrams.erChen = { elements: ['entity'], relations: ['relationship'] };
    assert.throws(() => convertDiagram(doc, 'd_er', 'erChen', { rules: narrow }), /cannot show note/);
    assert.equal(doc.diagrams[0].type, 'er', 'a refused switch changes nothing');

    // after a switch to Chen the tables stand too close for ellipses and diamonds: auto layout makes the room
    // (found by trying it in the Studio: with the gaps of a class diagram the ellipses of neighbours lay on each other)
    const tight = sample('er-diagram');
    convertDiagram(tight, 'd_er', 'erChen', { rules });
    autoLayout(tight, 'd_er', { notation, rules, measurer, grid: 10 });
    const arranged = layoutDiagram(tight, 'd_er', { notation, rules, measurer });
    const boxes = [];
    for (const n of arranged.nodes) { boxes.push({ of: n.id, ...n.rect }); for (const b of n.extraBounds) boxes.push({ of: n.id, ...b }); }
    for (const e of arranged.edges) if (e.diamond) boxes.push({ of: e.id, ...e.diamond.rect });
    const clashes = boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => a.of !== b.of && overlap(a, b)).map((b) => `${a.of} × ${b.of}`));
    assert.deepEqual(clashes, [], 'no rectangle, ellipse or diamond lies on one of another item');
    // … because every entity reserves the whole ring its ellipses may move round on
    const reserved = arranged.nodes.find((n) => n.id === 'e_member');
    assert.ok(reserved.extraBounds.every((b) => b.x >= reserved.reserveBounds.x - 0.01 && b.y >= reserved.reserveBounds.y - 0.01 && b.x + b.w <= reserved.reserveBounds.x + reserved.reserveBounds.w + 0.01 && b.y + b.h <= reserved.reserveBounds.y + reserved.reserveBounds.h + 0.01));
    assert.deepEqual([rules.autoLayout.gapByType.erChen.layer > rules.autoLayout.gap.layer, arranged.nodes.find((n) => n.kind === 'note').reserveBounds], [true, null]);

    // the same entity may be shown in a crow's foot diagram and in a Chen diagram of one document
    const both = sample('er-diagram');
    const { id: chen } = addDiagram(both, 'erChen', { rules, defaults });
    both.diagrams.find((d) => d.id === chen).nodes.push({ ref: 'e_member', x: 100, y: 100 }, { ref: 'e_loan', x: 500, y: 100 });
    both.diagrams.find((d) => d.id === chen).edges.push({ ref: 'r_takes', routing: 'straight' });
    assert.deepEqual(errorsOf(both), []);
    assert.deepEqual([layoutDiagram(both, 'd_er', { notation, rules, measurer }).nodes.find((n) => n.id === 'e_member').content.kind, layoutDiagram(both, chen, { notation, rules, measurer }).nodes.find((n) => n.id === 'e_member').content.kind], ['entityTable', 'chenEntity']);
});

test('a conceptual model is written as SQL: relationships bring their key columns; read back, nothing changes', () => {
    const doc = sample('er-chen');
    const before = JSON.stringify(doc);
    const model = tablesFromModel(doc);
    const out = emitSql(model, createDialect(dialects, 'postgresql'), { title: doc.meta.name });
    const file = path.join(root, 'tests', 'golden', 'sql', 'er-chen.postgresql.sql');
    if (!existsSync(file) || process.env.UPDATE_GOLDEN === '1') writeFileSync(file, out.text);
    else assert.equal(out.text, readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'er-chen.postgresql.sql (UPDATE_GOLDEN=1 to accept)');
    const table = (name) => model.tables.find((t) => t.name === name);
    // the entity has no column for the relationship: the key of the other entity is added under that entity's name
    assert.deepEqual(table('Loan').columns.map((c) => [c.name, c.type, c.notNull, !!c.added]), [['id', 'int', true, false], ['takenOn', 'date', true, false], ['dueOn', 'date', true, false], ['Member_id', 'int', true, true]]);
    assert.deepEqual(table('Member').columns.find((c) => c.added), { name: 'Branch_id', type: 'int', notNull: false, default: null, added: true }, 'a member may have no home branch: the key may be empty');
    assert.deepEqual([...resolveForeignKeys(doc).values()].filter((k) => k.added).length, 6);
    // a weak entity is identified through its owner: the owner's key is the first part of its own
    assert.deepEqual([table('LoanItem').primaryKey, table('LoanItem').columns.find((c) => c.name === 'Loan_id').notNull], [['Loan_id', 'lineNo'], true]);
    // many to many and an attribute of several values are tables of their own; a derived attribute is not stored
    assert.deepEqual(model.tables.filter((t) => t.generated).map((t) => [t.name, t.generated, t.primaryKey]), [['Member_Title', 'relationship', ['Member_id', 'Title_isbn']], ['Title_genres', 'attribute', ['Title_isbn', 'genres']]]);
    assert.ok(!table('Member').columns.some((c) => c.name === 'loanCount') && !table('Title').columns.some((c) => c.name === 'genres'));
    assert.deepEqual([out.unwritten, out.tables, model.issues.map((i) => i.code).sort()], [0, 8, ['derived', 'key-added', 'key-added', 'key-added', 'key-added', 'key-added', 'key-added', 'many-to-many', 'multivalued']]);
    assert.ok(out.text.includes('-- not written: Member.loanCount: a derived attribute is computed, not stored') && out.text.includes('-- column added: Loan.Member_id for "takes" (Member – Loan)'));

    // reading it back: the added columns, the two extra tables, the derived and the many-valued attribute — all recognised
    const again = importSql(doc, 'd_chen', parseSql(out.text), tables);
    assert.deepEqual([again.changed, again.tables, again.created, again.updated, again.relations, again.issues, again.createdDiagram], [false, 6, [], [], { created: [], updated: [] }, [], false]);
    assert.equal(JSON.stringify(doc), before);
    // … and into an empty document it is a physical model: eight tables, the keys as attributes
    const fresh = createEmptyDocument({ name: 'T' });
    const made = importSql(fresh, null, parseSql(out.text), tables);
    assert.deepEqual([made.created.length, made.relations.created.length, errorsOf(fresh)], [8, 9, []]);
    assert.deepEqual(fresh.model.elements.find((e) => e.name === 'LoanItem').attributes.map((a) => columnToText(a)), ['PK lineNo : int', 'returnedOn : date', 'PK,FK Loan_id : int', 'FK Copy_id : int not null']);
    assert.deepEqual(fresh.model.elements.filter((e) => e.isWeak).map((e) => e.name).sort(), ['LoanItem', 'Member_Title', 'Title_genres']);

    // a change in the script still arrives: a column of an entity, and a column the relationship had brought
    const changed = out.text.replace('    shelf varchar(20),', '    shelf varchar(20),\n    barcode char(12) NOT NULL,').replace('    Member_id int NOT NULL,\n    PRIMARY KEY (id),', '    Member_id int,\n    PRIMARY KEY (id),');
    const merged = importSql(doc, 'd_chen', parseSql(changed), tables);
    assert.deepEqual([merged.updated, merged.relations.updated, merged.created], [['e_copy'], ['r_takes'], []]);
    assert.deepEqual(doc.model.elements.find((e) => e.id === 'e_copy').attributes.map((a) => a.name), ['id', 'shelf', 'barcode']);
    assert.equal(doc.model.relations.find((r) => r.id === 'r_takes').sourceCardinality, 'zeroOrOne', 'the key became optional: a loan need not have a member');
    assert.deepEqual(doc.model.elements.find((e) => e.id === 'e_member').attributes.map((a) => a.name), ['id', 'cardNumber', 'name', 'loanCount'], 'the derived attribute stays');
    assert.deepEqual(errorsOf(doc), []);

    // where columns are marked FK and none fits, nothing is invented: one of them is meant
    const unsure = createEmptyDocument({ name: 'T' });
    const { id } = addDiagram(unsure, 'erChen', { rules, defaults });
    const a = addElement(unsure, id, 'entity', { ...tables, x: 0, y: 0, props: { name: 'Airport', attributes: [parseColumn('PK code : char(3)')] } });
    const b = addElement(unsure, id, 'entity', { ...tables, x: 400, y: 0, props: { name: 'Flight', attributes: [parseColumn('PK no : text'), parseColumn('FK origin : char(3)')] } });
    const r = addRelation(unsure, id, 'relationship', a.id, b.id, { rules, defaults });
    assert.deepEqual(resolveForeignKeys(unsure).get(r.id).unresolved, 'no-foreign-key');
    assert.equal(emitSql(tablesFromModel(unsure), createDialect(dialects, 'ansi')).unwritten, 1);
});

test('attributes of an entity: /derived and [several values] in the form; the notation of a diagram is a field of its form', async () => {
    assert.deepEqual(parseColumn('/age : int'), { name: 'age', type: 'int', isDerived: true });
    assert.deepEqual(parseColumn('phones : varchar(20) [*]'), { name: 'phones', type: 'varchar(20)', multiplicity: '*' });
    assert.deepEqual(parseColumn('PK tags : text[] [1..*] not null'), { name: 'tags', type: 'text[]', multiplicity: '1..*', keys: ['PK'], isRequired: true });
    assert.deepEqual([parseColumn('grid : int[3]'), parseColumn('/ : int')], [{ name: 'grid', type: 'int[3]' }, null], 'an array type is a type, not "several values"');
    for (const name of ['er-chen', 'er-diagram']) for (const element of sample(name).model.elements.filter((e) => e.kind === 'entity')) for (const a of element.attributes) assert.deepEqual(parseColumn(columnToText(a)), a, `${name} ${element.id}.${a.name}`);
    assert.deepEqual(sample('er-chen').model.elements.find((e) => e.id === 'e_member').attributes.map(columnToText), ['PK id : int', 'UK cardNumber : char(10) not null', 'name : varchar(80) not null', '/loanCount : int']);
    // the crow's foot table shows them too: /name, type [*]
    const doc = sample('er-chen');
    convertDiagram(doc, 'd_chen', 'er', { rules });
    const rows = (id) => layoutDiagram(doc, 'd_chen', { notation, rules, measurer }).nodes.find((n) => n.id === id).content.rows.map((row) => row.cells.map((c) => c.text).join(' | '));
    assert.deepEqual([rows('e_member')[3], rows('e_title')[3]], ['/loanCount | int', 'genres | varchar(40) [*]']);

    // the form of an ER diagram, in either notation, has the notation; other diagrams do not
    for (const type of ['er', 'erChen']) assert.deepEqual(fieldNamesFor(forms, { type: 'diagram', diagramType: type }).slice(0, 3), ['diagramName', 'diagramNotation', 'diagramEditable'], type);
    assert.ok(!fieldNamesFor(forms, { type: 'diagram', diagramType: 'class' }).includes('diagramNotation'));
    assert.deepEqual(forms.fields.diagramNotation.options.map((o) => o.value), rules.families.er.diagrams, 'the choices are the diagram types of the family');
    const chen = sample('er-chen');
    const names = fieldNamesFor(forms, { type: 'diagram', diagramType: 'erChen' });
    const sources = { item: null, view: null, diagram: chen.diagrams[0], document: chen };
    const values = readValues(forms, names, sources);
    assert.equal(values.diagramNotation, 'erChen');
    assert.deepEqual(buildPatches(forms, names, values, sources).patches.diagram, {}, 'an untouched form changes nothing');
    assert.deepEqual(buildPatches(forms, names, { ...values, diagramNotation: 'er' }, sources).patches.diagram, { type: 'er' });
    const controller = readFileSync(path.join(root, 'src/frontend/studio/controller.js'), 'utf8');
    assert.ok(controller.includes('convertDiagram(doc, diagramId, patches.diagram.type, { rules })'));
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const lookup = (lang, key) => key.split('.').reduce((n, part) => (n && typeof n === 'object' ? n[part] : undefined), Locale._strings[lang].umlStudio);
    for (const lang of ['zh-TW', 'en']) {
        for (const key of ['diagramType.erChen', 'diagramType.er', 'sample.er-chen', 'field.diagramNotation', 'option.notation.er', 'option.notation.erChen', 'msg.reject.type']) assert.equal(typeof lookup(lang, key), 'string', `${lang}: ${key}`);
        assert.notEqual(lookup(lang, 'diagramType.er'), lookup(lang, 'diagramType.erChen'));
    }
});
