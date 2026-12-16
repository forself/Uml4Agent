// PlantUML and Mermaid import: the readers (text → description), the builder (description → diagram through the
// edit API) and the bulk runner. The fixtures are written the way real files are; what matters most is that nothing
// throws, every imported document is valid, and what was left out is reported instead of dropped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseMember, endLabel, plain, takeStereotypes } from '../../src/frontend/uml/import/common.js';
import { plantUmlBlocks, plantUmlType, parsePlantUml } from '../../src/frontend/uml/import/plantuml.js';
import { parseMermaid } from '../../src/frontend/uml/import/mermaid.js';
import { importFormatOf, parseDiagramText, importDiagramText, IMPORT_EXTENSIONS } from '../../src/frontend/uml/import/index.js';
import { importFile } from '../../scripts/import-corpus.mjs';
import { createEmptyDocument } from '../../src/frontend/uml/model/document.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { root, readJson, schema, rules, defaults, notation, measurer } from './helpers.mjs';

const dir = path.join(root, 'tests', 'fixtures', 'import');
const text = (name) => readFileSync(path.join(dir, name), 'utf8');
const run = (name) => importFile(name, text(name));
const shapes = readJson('src/frontend/stencils/basic.stencil.json').shapes;
const typeOf = (source) => plantUmlType(plantUmlBlocks(source)[0].lines);
const el = (doc, name) => doc.model.elements.find((e) => e.name === name);
const rel = (doc, from, to) => doc.model.relations.find((r) => r.source === el(doc, from)?.id && r.target === el(doc, to)?.id);
const kinds = (doc, kind) => doc.model.elements.filter((e) => e.kind === kind);

test('members, end labels and text are read the way the diagram languages write them', () => {
    const member = (line) => parseMember(line);
    assert.deepEqual(member('+ name : String'), { attribute: { visibility: '+', name: 'name', type: 'String' } });
    assert.deepEqual(member('-String name'), { attribute: { visibility: '-', name: 'name', type: 'String' } });
    assert.deepEqual(member('- {static} count : int = 0'), { attribute: { visibility: '-', name: 'count', type: 'int', default: '0', isStatic: true } });
    assert.deepEqual(member('#List~String~ items'), { attribute: { visibility: '#', name: 'items', type: 'List<String>' } });
    assert.deepEqual(member('- items : List<OrderItem>').attribute.type, 'List<OrderItem>', 'generics are not markup');
    assert.deepEqual(member('+total() : Money'), { operation: { name: 'total', visibility: '+', returnType: 'Money' } });
    assert.deepEqual(member('+ void addItem(Product product, int quantity)'),
        { operation: { name: 'addItem', visibility: '+', params: [{ name: 'product', type: 'Product' }, { name: 'quantity', type: 'int' }], returnType: 'void' } });
    assert.deepEqual(member('+isMammal() bool').operation.returnType, 'bool');
    assert.deepEqual([member('+mate()*').operation.isAbstract, member('+quack()$').operation.isStatic, member('{abstract} draw(g: Graphics)').operation.isAbstract], [true, true, true]);
    assert.deepEqual(member('run(a: A, b: Map<K, V>): void').operation.params, [{ name: 'a', type: 'A' }, { name: 'b', type: 'Map<K, V>' }]);
    assert.deepEqual([member('--'), member('.. getters ..'), member('')], [null, null, null], 'separators are not members');
    assert.deepEqual([endLabel('"1"'), endLabel('0..*'), endLabel('many'), endLabel('1..n'), endLabel('owner'), endLabel('1 owner')],
        [{ multiplicity: '1' }, { multiplicity: '0..*' }, { multiplicity: '*' }, { multiplicity: '1..*' }, { role: 'owner' }, { multiplicity: '1', role: 'owner' }]);
    assert.equal(plain('<b>Bold</b> and <color:red>red</color>\\nnext **x**'), 'Bold and red next x');
    assert.equal(plain('a<br/>b', '\n'), 'a\nb');
    assert.deepEqual(takeStereotypes('Foo <<service, core>> «x»'), { stereotypes: ['service', 'core', 'x'], rest: 'Foo' });
    assert.deepEqual(takeStereotypes('<<(V,#FF7700) value object>>').stereotypes, ['value object'], 'the PlantUML spot is decoration');
});

test('formats are recognised by file name and by content; a Markdown file gives its diagram blocks', () => {
    assert.deepEqual(Object.keys(IMPORT_EXTENSIONS), ['plantuml', 'mermaid', 'markdown', 'sql']);
    assert.deepEqual([importFormatOf('schema.SQL'), importFormatOf('x.ddl'), importFormatOf('', 'create table if not exists t (id int);'), importFormatOf('', 'CREATE TEMPORARY TABLE t (id int)')], ['sql', 'sql', 'sql', 'sql']);
    assert.deepEqual(['a.puml', 'b.PlantUML', 'c.wsd', 'd.mmd', 'e.md', 'f.txt'].map((name) => importFormatOf(name)), ['plantuml', 'plantuml', 'plantuml', 'mermaid', 'markdown', null]);
    assert.equal(importFormatOf('x.txt', '@startuml\nA -> B\n@enduml'), 'plantuml');
    assert.equal(importFormatOf('', '%% a comment\nsequenceDiagram\n A->>B: hi'), 'mermaid');
    assert.equal(importFormatOf('', '# Title\n```mermaid\ngraph TD\n```'), 'markdown');
    assert.equal(importFormatOf('', 'just text'), null);
    assert.deepEqual(parseDiagramText('just text'), []);

    const blocks = plantUmlBlocks(text('mixed.puml'));
    assert.deepEqual(blocks.map((b) => [b.kind, b.name]), [['uml', 'first'], ['mindmap', ''], ['uml', ''], ['uml', 'empty'], ['uml', '']]);
    assert.ok(blocks[0].lines.every((line) => line.n >= 4), 'line numbers are those of the file, block comments included');
    assert.equal(plantUmlBlocks('Alice -> Bob : hi').length, 1, 'a text without @startuml is one diagram');

    const md = parseDiagramText(text('notes.md'), { path: 'notes.md' });
    assert.deepEqual(md.map((entry) => [entry.source, entry.ir?.type ?? null]), [['mermaid', 'sequence'], ['plantuml', 'class'], ['mermaid', null]]);
    assert.deepEqual(md.map((entry) => entry.line), [6, 14, 26], 'where each block starts in the Markdown file');
    assert.deepEqual(md[2].issues.map((i) => [i.code, i.detail]), [['unsupported', 'pie']]);
});

test('PlantUML does not name its diagram kind: it is recognised from what the text contains', () => {
    const cases = {
        sequence: ['participant A\nA -> B : hi', 'Alice -> Bob: hello\nBob --> Alice: ok', 'actor U\nU -> S : go\nactivate S', 'A -> B: x\nalt ok\nB --> A: y\nend'],
        class: ['class A\nclass B\nA --> B', 'A <|-- B', 'interface Shape\nShape <|.. Circle', 'enum Colour {\nRED\n}', 'abstract class X'],
        usecase: ['actor U\nU --> (Log in)', 'usecase UC1\nactor A\nA --> UC1', ':Admin: --> (Manage users)'],
        statemachine: ['[*] --> A\nA --> [*]', 'state A\nstate B\nA --> B : go'],
        activity: ['start\n:Do it;\nstop', ':step one;\nif (ok?) then (yes)\n:two;\nendif', '(*) --> "First"\n"First" --> (*)'],
        component: ['[A] --> [B]', 'component Web\ninterface API\nWeb - API', 'package P {\n[A]\n}\ndatabase D\n[A] --> D'],
        deployment: ['node Server\ndatabase DB\nServer --> DB', 'node N {\nartifact app.jar\n}'],
        object: ['object o1\nobject o2\no1 --> o2', 'object user {\n name = "x"\n}'],
    };
    for (const [expected, sources] of Object.entries(cases)) for (const source of sources) assert.equal(typeOf(source), expected, source.replace(/\n/g, ' / '));
    assert.equal(typeOf("' only a comment\nskinparam monochrome true"), null);
    // what real files showed: arrows without text are messages too (as PlantUML reads them); an actor written
    // :Name: with a stereotype is not an activity; C4 macros are a component diagram
    assert.deepEqual(['Bob -> Alice\nBob ->x Alice\nBob ->]', ':Main Database: as DB << Application >>\nUser -> (Start)', 'Person(u, "User")\nSystem(s, "Shop")\nRel(u, s, "uses")'].map(typeOf),
        ['sequence', 'usecase', 'component']);
    // kinds that are written inside @startuml but are not UML diagrams here are named, not half-read
    const foreign = ['robust "Web" as W\n@0\nW is Idle', 'salt\n{\n[ok]\n}', 'nwdiag {\n network dmz {\n }\n}'].map((source) => parsePlantUml(`@startuml\n${source}\n@enduml`)[0]);
    assert.deepEqual(foreign.map((entry) => [entry.ir, entry.issues[0].code, entry.issues[0].detail]),
        [[null, 'unsupported', 'timing diagram'], [null, 'unsupported', 'salt wireframe'], [null, 'unsupported', 'network diagram']]);
});

test('every fixture imports into a valid document of the right kind, with nothing lost silently', () => {
    const expected = {
        'seq-auth.puml': [['sequence', 6, 18]], 'class-shop.puml': [['class', 13, 10]], 'usecase.puml': [['usecase', 10, 9]], 'state.puml': [['statemachine', 15, 14]],
        'activity.puml': [['activity', 22, 24]], 'component.puml': [['component', 11, 8]], 'deployment.puml': [['deployment', 9, 4]], 'object.puml': [['object', 3, 2]],
        'mixed.puml': [['sequence', 2, 2], ['mindmap', 2, 1], ['activity', 5, 4], ['class', 2, 1]], 'c4.puml': [['component', 6, 4]], 'seq.mmd': [['sequence', 4, 11]], 'class.mmd': [['class', 6, 5]],
        'state.mmd': [['statemachine', 10, 10]], 'er.mmd': [['er', 5, 4]], 'er.puml': [['er', 4, 4]], 'flow.mmd': [['flowchart', 14, 15]], 'mindmap.mmd': [['mindmap', 12, 11]], 'timeline.mmd': [['timeline', 10, 0]], 'kanban.mmd': [['kanban', 7, 0]], 'notes.md': [['sequence', 2, 2], ['class', 2, 1]],
    };
    const files = readdirSync(dir).sort();
    assert.deepEqual(files.filter((f) => f !== 'gantt.mmd'), Object.keys(expected).sort(), 'every fixture is listed here');
    for (const [name, diagrams] of Object.entries(expected)) {
        const result = run(name);
        assert.equal(result.status, 'ok', `${name}: ${result.error || ''}`);
        assert.deepEqual(result.diagrams.map((d) => [d.type, d.nodes, d.links + d.messages]), diagrams, name);
        assert.ok(result.diagrams.every((d) => d.ops > 0), `${name}: laid out and drawn`);
        assert.ok(validateDocument(result.document, { schema, rules }).valid, name);
        assert.equal(result.document.diagrams.length, diagrams.length, `${name}: the empty first diagram of a new document is gone`);
    }
    const none = run('gantt.mmd');
    assert.deepEqual([none.status, none.skipped], ['nothing', [{ source: 'mermaid', name: 'gantt', reason: 'unsupported', detail: 'gantt' }]]);
    // what could not be read is said, with the line
    assert.deepEqual(run('mixed.puml').skipped.map((s) => [s.reason, s.detail]), [['empty', '']]);
    assert.deepEqual(run('mixed.puml').diagrams[3].issues.map((i) => [i.code, i.line, i.detail]), [['unparsed', 29, 'some line nobody understands ???']]);
    // PlantUML outlines: @startmindmap is a mind map, @startwbs a hierarchy chart; the markers say how deep a line is
    const outline = importFile('o.puml', '@startmindmap\ntitle Bike trip\n* Trip\n** Route\n***_ Along the river\n**[#lightblue] Kit\n***:Tools and\na spare tube;\n-- Dates\n@endmindmap\n@startwbs\n* Launch\n** Build\n*** Test\n** Announce\n@endwbs');
    assert.deepEqual(outline.diagrams.map((d) => [d.type, d.nodes, d.links, d.issues.length]), [['mindmap', 6, 5, 0], ['hierarchy', 4, 3, 0]]);
    const trip = outline.document;
    const below = (name) => trip.model.relations.filter((r) => r.source === trip.model.elements.find((e) => e.name === name).id).map((r) => trip.model.elements.find((e) => e.id === r.target).name);
    assert.deepEqual([trip.diagrams[0].name, below('Trip'), below('Route'), below('Kit'), below('Launch'), below('Build')],
        ['Bike trip', ['Route', 'Kit', 'Dates'], ['Along the river'], ['Tools and a spare tube'], ['Build', 'Announce'], ['Test']]);
    assert.deepEqual(run('flow.mmd').diagrams[0].issues.map((i) => i.code), [], 'an edge to a subgraph ends at the boundary that stands for it');
});

test('class diagrams: classifiers, members, packages, relations with their ends, notes', () => {
    const { document: doc } = run('class-shop.puml');
    assert.deepEqual(doc.diagrams[0].name, 'class-shop');
    const order = el(doc, 'Order');
    assert.deepEqual(order.attributes.map((a) => [a.visibility, a.name, a.type, a.isStatic ?? false]), [['-', 'items', 'List<OrderItem>', false], ['-', 'nextNumber', 'int', true]]);
    assert.deepEqual(order.operations.map((o) => o.name), ['total', 'addItem', 'getNumber', 'cancel'], 'members of the body and of a later "Order : …" line');
    assert.deepEqual([el(doc, 'Entity').isAbstract, el(doc, 'Entity').templateParams, el(doc, 'Auditable').kind, el(doc, 'OrderStatus').literals], [true, ['ID'], 'interface', ['NEW', 'PAID', 'SHIPPED', 'CANCELLED']]);
    assert.deepEqual(el(doc, 'Product').stereotypes, ['aggregate root']);
    assert.deepEqual(el(doc, 'Domain').members.map((id) => doc.model.elements.find((e) => e.id === id).name), ['Entity', 'Order', 'Auditable', 'OrderItem', 'Product', 'OrderStatus']);
    assert.equal(el(doc, 'Order Repository').kind, 'class', '"Shown name" as Alias');
    assert.deepEqual([rel(doc, 'Order', 'Entity').kind, rel(doc, 'Order', 'Auditable').kind, rel(doc, 'VipCustomer', 'Customer').kind, rel(doc, 'Order Repository', 'Auditable').kind],
        ['generalization', 'realization', 'generalization', 'realization'], 'extends / implements and <|-- ..|>');
    assert.deepEqual(rel(doc, 'Order', 'OrderItem'), { ...rel(doc, 'Order', 'OrderItem'), kind: 'association', name: 'contains', sourceEnd: { multiplicity: '1', aggregation: 'composite' }, targetEnd: { multiplicity: '1..*' } });
    assert.deepEqual(rel(doc, 'OrderItem', 'Product').sourceEnd, { multiplicity: '*' }, '"many" is *');
    assert.deepEqual([rel(doc, 'Order', 'EventBus').targetEnd, rel(doc, 'Order', 'OrderStatus').kind], [{ navigable: true }, 'dependency'], 'an arrow that points left is turned around; a dotted arrow is a dependency');
    assert.equal(rel(doc, 'Order', 'Customer').sourceEnd.aggregation, 'shared');
    assert.equal(rel(doc, 'Money', 'EventBus'), undefined, 'a hidden link only arranges');
    const notes = kinds(doc, 'note');
    assert.deepEqual(notes.map((n) => n.text), ['Totals are recalculated\non every change', 'Shared kernel']);
    assert.equal(doc.model.relations.filter((r) => r.kind === 'anchor').length, 2);

    const mermaid = run('class.mmd').document;
    assert.deepEqual([el(mermaid, 'Vehicle').isAbstract, el(mermaid, 'Billable').kind, el(mermaid, 'Livery').kind, el(mermaid, 'Livery').literals, el(mermaid, 'Trailer').templateParams],
        [true, 'interface', 'enumeration', ['RED', 'GREEN'], ['T']]);
    assert.deepEqual(el(mermaid, 'Vehicle').operations.map((o) => [o.name, o.returnType ?? null, o.isAbstract ?? false]), [['isElectric', 'bool', false], ['start', null, true]]);
    assert.deepEqual([rel(mermaid, 'Tram', 'Billable').kind, rel(mermaid, 'City Depot', 'Vehicle').sourceEnd], ['realization', { multiplicity: '1', aggregation: 'shared' }]);
    assert.equal(el(mermaid, 'Trailer').operations.length, 2, 'a member added by "Trailer : …"');

    // (Mermaid erDiagram is an ER diagram of its own: tests/unit/er.test.mjs)
});

test('sequence diagrams: lifelines, message kinds, fragments with their operands, references, notes', () => {
    const { document: doc, diagrams } = run('seq-auth.puml');
    assert.equal(doc.diagrams[0].name, 'Login flow');
    const lifelines = kinds(doc, 'lifeline');
    assert.deepEqual(lifelines.map((l) => [l.name, l.isActor ?? false, l.stereotypes ?? null]),
        [['User', true, null], ['Web App', false, ['SPA']], ['AuthService', false, null], ['User DB', false, ['database']], ['Events', false, ['queue']], ['Audit', false, null]]);
    assert.ok(lifelines.every((l) => !('classifier' in l)), 'no invented classifier');
    assert.ok(doc.diagrams[0].lifelines.every((view) => !('x' in view)), 'lifelines are spaced by the layout');
    const messages = kinds(doc, 'message');
    const name = (id) => doc.model.elements.find((e) => e.id === id)?.name ?? null;
    assert.deepEqual(messages.slice(0, 5).map((m) => [m.messageKind, name(m.source), name(m.target), m.label]), [
        ['sync', 'User', 'Web App', 'open login page'], ['sync', 'User', 'Web App', 'submit(email, password)'], ['sync', 'Web App', 'AuthService', 'POST /login'],
        ['sync', 'AuthService', 'User DB', 'findUser(email)'], ['reply', 'User DB', 'AuthService', 'user row'],
    ]);
    const by = (label) => messages.find((m) => m.label === label);
    assert.deepEqual([by('publish LoginAttempt').messageKind, by('health probe').messageKind, by('health probe').source, by('metrics').messageKind, by('metrics').target, by('new').messageKind, by('close').messageKind],
        ['async', 'found', null, 'lost', null, 'create', 'delete']);
    assert.deepEqual([name(by('login result').source), name(by('login result').target), by('login result').messageKind], ['AuthService', 'Web App', 'reply'], '`return` answers the call that was activated last');
    const fragments = kinds(doc, 'fragment');
    assert.deepEqual(fragments.map((f) => [f.operator, f.operands.map((o) => [o.guard, o.messages.length])]),
        [['alt', [['password matches', 2], ['wrong password', 1]]], ['opt', [['code expired', 1]]], ['loop', [['up to 3 times', 4]]]]);
    assert.deepEqual(kinds(doc, 'interactionUse').map((u) => [u.name, u.covered.map(name)]), [['Session setup', ['Web App', 'AuthService']]]);
    assert.deepEqual(kinds(doc, 'note').map((n) => n.text), ['attempts are rate limited', 'The session cookie is\nHttpOnly and SameSite']);
    assert.deepEqual(diagrams[0].issues.map((i) => i.code), ['note-detached'], 'notes are kept, beside the diagram, and that is said');

    const mermaid = run('seq.mmd').document;
    assert.equal(mermaid.diagrams[0].name, 'Checkout', 'the title of the front matter');
    assert.deepEqual(kinds(mermaid, 'lifeline').map((l) => [l.name, l.isActor ?? false]), [['Customer', true], ['Web shop', false], ['Payment', false], ['Audit', false]]);
    assert.deepEqual(kinds(mermaid, 'message').map((m) => m.messageKind), ['sync', 'sync', 'reply', 'async', 'reply', 'reply', 'sync', 'sync', 'reply', 'sync', 'create']);
    const typed = parseMermaid('sequenceDiagram\n participant A@{ "type": "boundary" }\n actor B\n participant C@{ "type": "actor", "alias": "Carol" }\n A->>B: hi')[0];
    assert.deepEqual([typed.issues, typed.ir.lifelines.map((l) => [l.props.name, l.props.stereotypes ?? null, l.props.isActor ?? false])], [[], [['A', ['boundary'], false], ['B', null, true], ['Carol', null, true]]]);
    const withIds = parseMermaid('flowchart LR\n A e1@--> B\n B e2@-- yes --> C')[0];
    assert.deepEqual([withIds.issues, withIds.ir.links.map((l) => [l.from, l.to, l.label])], [[], [['A', 'B', ''], ['B', 'C', 'yes']]], 'edges with ids');
    assert.deepEqual(kinds(mermaid, 'fragment').map((f) => [f.operator, f.operands.map((o) => o.guard)]),
        [['alt', ['approved', 'declined']], ['loop', ['every minute']], ['par', ['notify warehouse', 'notify customer']]], 'rect … end is a colour, not a fragment');
});

test('state, activity, use case, component, deployment and object diagrams keep their structure', () => {
    const state = run('state.puml').document;
    const processing = el(state, 'Processing');
    assert.deepEqual(processing.regions.map((r) => r.members.length), [4, 3], 'two regions, each with its own initial and final state');
    assert.deepEqual([kinds(state, 'initial').length, kinds(state, 'final').length, kinds(state, 'choice').length], [3, 3, 1]);
    assert.deepEqual([el(state, 'Idle').entry, el(state, 'Idle').documentation, el(state, 'Waiting for stock').kind], ['clear form', 'waiting for input', 'state']);
    const submit = rel(state, 'Idle', 'Processing');
    assert.deepEqual([submit.kind, submit.trigger, submit.guard, submit.effect], ['transition', 'submit', 'valid', 'log()']);
    const printing = el(run('state.mmd').document, 'Printing');
    assert.equal(printing.regions[0].members.length, 3);

    const activity = run('activity.puml').document;
    assert.equal(activity.diagrams[0].name, 'Order fulfilment');
    assert.deepEqual(['initial', 'action', 'decision', 'merge', 'fork', 'join', 'activityFinal', 'partition'].map((kind) => kinds(activity, kind).length), [1, 10, 4, 2, 1, 1, 2, 1]);
    assert.deepEqual(kinds(activity, 'decision').map((d) => d.name), ['In stock?', 'More parcels?', 'Back-orderable?', 'Delivered?'], 'the question is the name of the decision');
    assert.deepEqual(el(activity, 'Shipping').orientation, 'horizontal', 'a box around some actions, not a swim lane of the whole diagram');
    assert.deepEqual(el(activity, 'Shipping').members.length, 2);
    assert.equal(el(activity, 'Notify customer by e-mail').kind, 'action', 'an action written over two lines');
    const flows = activity.model.relations.filter((r) => r.kind === 'controlFlow');
    // UML draws no name on a decision, so the question travels on the guards of the flows that leave it
    assert.deepEqual(flows.filter((f) => f.guard).map((f) => f.guard),
        ['In stock? yes', 'More parcels? yes', 'Back-orderable? yes', 'Back-orderable? no', 'More parcels? no', 'tracking number', 'Delivered? no', 'Delivered? yes']);
    assert.ok(flows.some((f) => f.source === el(activity, 'Pack parcel').id && f.target === el(activity, 'More parcels?').id), 'the loop goes back to its decision');

    const flow = run('flow.mmd').document;
    // a Mermaid flowchart is a flowchart: every node a step of the kind its brackets say
    assert.equal(flow.diagrams[0].type, 'flowchart');
    assert.deepEqual(['Start', 'Read order', 'In stock?', 'Ask supplier', 'Back orders', 'Charge card', 'Pack', 'Hand over', 'Done', 'Notify'].map((name) => el(flow, name).stepType),
        ['terminator', 'process', 'decision', 'data', 'database', 'subprocess', 'preparation', 'process', 'connector', 'process']);
    assert.ok(flow.model.elements.every((e) => e.kind === 'flowStep' || e.kind === 'boundary'));
    assert.equal(el(flow, 'Text with (brackets) and {braces}').kind, 'flowStep', 'quoted text may hold any bracket');
    // a subgraph is a boundary that holds its steps, and a line may end at it
    assert.deepEqual([el(flow, 'Shipping').kind, el(flow, 'Shipping').members.map((id) => flow.model.elements.find((e) => e.id === id).name)], ['boundary', ['Pack', 'Hand over', 'Done']]);
    assert.equal(rel(flow, 'Shipping', 'Read order').kind, 'flow');
    // the text of a line is its name; a dotted line is dashed; every line has an arrowhead unless it is written without
    assert.deepEqual([rel(flow, 'In stock?', 'Reserve items').name, rel(flow, 'In stock?', 'Ask supplier').name, rel(flow, 'Ask supplier', 'Back orders').lineStyle, rel(flow, 'Read order', 'In stock?').targetHead],
        ['yes', 'no', 'dashed', 'filledTriangle']);
    const plainLine = importFile('x.mmd', 'flowchart LR\n A --- B\n B --o C\n C <--> D\n D@{ shape: doc, label: "Report" } --> E@{ shape: sl-rect }').document;
    assert.deepEqual([rel(plainLine, 'A', 'B').targetHead, rel(plainLine, 'B', 'C').targetHead, rel(plainLine, 'C', 'Report').sourceHead, el(plainLine, 'Report').stepType, el(plainLine, 'E').stepType],
        [undefined, 'filledCircle', 'filledTriangle', 'document', 'manualInput']);

    // a mind map: the indentation says what is under what; icons and classes are skipped, shapes and markup taken off
    const mind = run('mindmap.mmd').document;
    assert.equal(mind.diagrams[0].type, 'mindmap');
    assert.ok(mind.model.elements.every((e) => e.kind === 'treeNode') && mind.model.relations.every((r) => r.kind === 'parentOf'));
    const under = (doc, name) => doc.model.relations.filter((r) => r.source === el(doc, name).id).map((r) => doc.model.elements.find((e) => e.id === r.target).name);
    assert.deepEqual([under(mind, 'Bike workshop'), under(mind, 'Brakes'), under(mind, 'Courses'), under(mind, 'Shop')],
        [['Repairs', 'Courses', 'Shop'], ['Pads', 'Cables'], ['Fix it yourself', 'Wheel building'], ['Second-hand parts', 'Loan bikes']]);
    assert.ok(mind.diagrams[0].edges.every((view) => view.routing === 'curved'), 'the branches of a mind map are curves');

    // a timeline: periods with their events, in the order they are written; the title names the diagram
    const time = run('timeline.mmd').document;
    const periods = time.model.elements.filter((e) => e.kind === 'period');
    assert.deepEqual([time.diagrams[0].name, periods.map((p) => [p.name, p.members.map((id) => time.model.elements.find((e) => e.id === id).name)])],
        ['The workshop over the years', [['2011', ['Starts in a garage']], ['2013', ['First paid mechanic', 'Saturday courses begin']], ['2017', ['Moves to the old tram depot', 'Opens the parts shop']], ['2022', ['Cargo bike rental']]]]);

    // a kanban board: columns with their cards, and what a card says about itself
    const board = run('kanban.mmd').document;
    assert.deepEqual(board.model.elements.filter((e) => e.kind === 'kanbanColumn').map((c) => [c.name, c.members.length]), [['Waiting', 2], ['On the stand', 1], ['Ready', 1]]);
    assert.deepEqual([el(board, 'Call back the school').assignee, el(board, 'Call back the school').priority, el(board, 'Blue tourer: new chain').ticket, el(board, 'Order brake pads').assignee],
        ['Noor', 'High', 'J-118', undefined]);

    const usecase = run('usecase.puml').document;
    assert.deepEqual([kinds(usecase, 'actor').length, kinds(usecase, 'usecase').length, el(usecase, 'Online Shop').kind, el(usecase, 'Online Shop').members.length], [3, 6, 'subject', 5]);
    assert.deepEqual([rel(usecase, 'Place order', 'Pay by card').kind, rel(usecase, 'Refund order', 'Place order').kind, rel(usecase, 'Support Agent', 'Customer').kind], ['include', 'extend', 'generalization']);

    const component = run('component.puml').document;
    assert.deepEqual([el(component, 'Web UI').kind, el(component, 'REST').kind, el(component, 'Billing').stereotypes, el(component, 'PostgreSQL').shape, el(component, 'Payment Provider').shape, el(component, 'Event Bus').shape],
        ['component', 'interface', ['service'], 'database', 'cloud', 'queue']);
    assert.deepEqual([rel(component, 'Order Service', 'REST').kind, rel(component, 'Order Service', 'PostgreSQL').kind, rel(component, 'Billing', 'Payment Provider').name], ['realization', 'dependency', 'HTTPS']);

    // C4 (PlantUML standard library): the macros are read as what they draw
    const c4 = run('c4.puml');
    assert.deepEqual(c4.diagrams[0].issues, [], 'layout and styling macros are skipped without complaint');
    assert.deepEqual([c4.document.diagrams[0].name, el(c4.document, 'Lending Service').kind, el(c4.document, 'Lending Service').members.length], ['Library lending: containers', 'package', 3]);
    assert.deepEqual([el(c4.document, 'Reader').shape, el(c4.document, 'Catalogue').shape, el(c4.document, 'Lending API').stereotypes, el(c4.document, 'Notification Gateway').stereotypes],
        ['person', 'database', ['container'], ['system', 'external']]);
    assert.deepEqual([rel(c4.document, 'Reader Portal', 'Lending API').name, rel(c4.document, 'Catalogue', 'Lending API').name, rel(c4.document, 'Lending API', 'Notification Gateway').kind],
        ['Calls', 'Reads from and writes to', 'dependency']);

    const deployment = run('deployment.puml').document;
    assert.deepEqual([el(deployment, 'Web Server').kind, el(deployment, 'JVM').members.length, el(deployment, 'shop.war').kind, rel(deployment, 'Web Server', 'App Server').kind], ['node', 1, 'artifact', 'communicationPath']);
    const object = run('object.puml').document;
    assert.deepEqual([el(object, 'order 1042').slots, el(object, 'Prices').slots.length, rel(object, 'order 1042', 'customer').kind], [[{ name: 'number', value: '1042' }, { name: 'status', value: '"PAID"' }], 2, 'link']);
});

test('importing adds diagrams to a document and leaves what is there alone; without the shape library nothing breaks', () => {
    const doc = createEmptyDocument({ name: 'Mine' });
    const before = JSON.stringify(doc.diagrams[0]);
    const options = { rules, defaults, notation, measurer };
    const one = importDiagramText(doc, text('component.puml'), { ...options, path: 'component.puml' });
    assert.deepEqual([one.format, one.diagrams.length, one.skipped.length, doc.diagrams.length, JSON.stringify(doc.diagrams[0]) === before], ['plantuml', 1, 0, 2, true]);
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    assert.equal(doc.shapes, undefined, 'no shape library given: nothing is drawn with a custom shape');
    assert.deepEqual([el(doc, 'PostgreSQL').kind, el(doc, 'PostgreSQL').stereotypes], ['component', ['database']], '…the database is a component marked «database» instead');
    const two = importDiagramText(doc, text('component.puml'), { ...options, shapes, path: 'again.puml' });
    assert.equal(doc.diagrams[2].id, two.diagrams[0].diagramId);
    assert.deepEqual(doc.shapes.map((s) => s.id).sort(), ['cloud', 'database', 'queue']);
    assert.ok(validateDocument(doc, { schema, rules }).valid);
    assert.deepEqual(importDiagramText(doc, 'nothing to see', options), { format: null, diagrams: [], skipped: [] });
});

test('nothing a file contains makes the importer throw or produce an invalid document', () => {
    const lcg = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    let checked = 0;
    for (const name of readdirSync(dir)) {
        const lines = text(name).split('\n');
        const random = lcg(name.length * 7919);
        for (let round = 0; round < 12; round += 1) {
            // damaged copies: lines cut short, dropped, doubled or swapped
            const copy = lines.slice();
            for (let i = 0; i < 4; i += 1) {
                const at = Math.floor(random() * copy.length);
                const how = Math.floor(random() * 4);
                if (how === 0) copy[at] = copy[at].slice(0, Math.floor(random() * (copy[at].length + 1)));
                else if (how === 1) copy.splice(at, 1);
                else if (how === 2) copy.splice(at, 0, copy[at] ?? '');
                else { const other = Math.floor(random() * copy.length); [copy[at], copy[other]] = [copy[other], copy[at]]; }
            }
            const result = importFile(name, copy.join('\n'));
            assert.ok(result.status === 'ok' || result.status === 'nothing', `${name} round ${round}: ${result.status} ${result.error || ''}\n${(result.stack || []).join('\n')}`);
            checked += 1;
        }
    }
    assert.ok(checked >= 190);
    for (const junk of ['', '\u0000\u0001', '@startuml', '@startuml\n@enduml', '```mermaid\n```', 'sequenceDiagram', 'flowchart TD\n A -->', 'classDiagram\n class {', '@startuml\nA -> \n-> B\n: x\n}\n}\nend\nendif\n@enduml']) {
        for (const file of ['x.puml', 'x.mmd', 'x.md']) {
            const result = importFile(file, junk);
            assert.ok(result.status === 'ok' || result.status === 'nothing', `${JSON.stringify(junk)} as ${file}: ${result.error || ''}`);
        }
    }
});

test('a diagram of hundreds of nodes is imported and laid out again in interactive time', async () => {
    // Found with a 500-node flowchart of a public corpus: routing around obstacles searched a grid of every node of the
    // diagram for every edge (15 s per layout). Now it looks at what lies near the two ends and remembers its routes.
    const { layoutDiagram } = await import('../../src/frontend/uml/layout/layout.js');
    const { moveNodes } = await import('../../src/frontend/uml/model/edit.js');
    const lines = ['flowchart TD'];
    for (let i = 0; i < 400; i += 1) lines.push(` N${i}[Step ${i}] --> N${i + 1}`, ...(i % 3 === 0 && i > 20 ? [` N${i} -->|back| N${i - 17}`] : []));
    let started = performance.now();
    const result = importFile('big.mmd', lines.join('\n'));
    const imported = performance.now() - started;
    assert.equal(result.status, 'ok');
    const doc = result.document;
    const diagram = doc.diagrams[0];
    const rerouted = diagram.edges.filter((view) => view.routing === 'auto').length;
    assert.ok(diagram.nodes.length === 401 && rerouted > 50, `${diagram.nodes.length} nodes, ${rerouted} edges routed around nodes`);
    started = performance.now();
    layoutDiagram(doc, diagram.id, { notation, rules, measurer });
    const again = performance.now() - started;
    moveNodes(doc, diagram.id, [diagram.nodes[40].ref], 30, 0);
    started = performance.now();
    layoutDiagram(doc, diagram.id, { notation, rules, measurer });
    const afterMove = performance.now() - started;
    assert.ok(imported < 8000 && again < 1000 && afterMove < 1500, `import ${Math.round(imported)} ms, layout again ${Math.round(again)} ms, after moving a node ${Math.round(afterMove)} ms`);
});

test('the Studio side is declared in JSON: the toolbar button, the report dialog, and every message in both languages', async () => {
    const page = readJson('src/frontend/uml-studio.page.json');
    const report = readJson('src/frontend/studio/import-report.page.json');
    const controller = readFileSync(path.join(root, 'src/frontend/studio/controller.js'), 'utf8');
    const nodesOf = (definition) => { const out = []; const walk = (node) => { out.push(node); for (const child of node.children || []) walk(child); for (const tab of node.tabs || []) walk(tab.content); }; walk(definition.root); return out; };
    const button = nodesOf(page).find((node) => node.id === 'import-diagrams');
    assert.deepEqual([button.component, button.events, button.options.multiple], ['UploadButton', { onSelect: 'uml.import-diagrams' }, true]);
    assert.deepEqual(button.options.customAccept.split(',').sort(), Object.values(IMPORT_EXTENSIONS).flat().sort(), 'the button accepts exactly the extensions the importer knows');
    assert.ok(controller.includes("'uml.import-diagrams':"));
    assert.match(report.name, /^[A-Z][A-Za-z0-9]*Page$/);
    const nodes = nodesOf(report);
    assert.deepEqual(nodes.filter((node) => node.type === 'component').map((node) => node.component), ['Text', 'List', 'CodeBlock', 'BasicButton']);
    assert.deepEqual(nodes.flatMap((node) => Object.values(node.events || {})).sort(), ['report.close', 'report.pick']);
    assert.deepEqual(nodes.flatMap((node) => Object.values(node.bindings || {})).sort(), ['report.active', 'report.diagrams', 'report.notes', 'report.summary']);
    for (const node of nodes) if (node.type === 'component') assert.deepEqual(Object.keys(node).filter((k) => !['type', 'id', 'component', 'options', 'bindings', 'events'].includes(k)), [], node.id);

    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const lookup = (lang, key) => key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), Locale._strings[lang]);
    const keys = new Set([...JSON.stringify([page, report]).matchAll(/"i18n:(umlStudio\.(?:import|toolbar\.importDiagrams)[A-Za-z0-9_.-]*)"/g)].map((m) => m[1]));
    // every code a reader or the builder reports has its words
    const sources = ['common', 'plantuml', 'mermaid', 'build'].map((name) => readFileSync(path.join(root, 'src/frontend/uml/import', `${name}.js`), 'utf8')).join('\n');
    const codes = new Set([...sources.matchAll(/(?:issues\.add|issue)\('([a-z-]+)'/g)].map((m) => m[1]));
    for (const code of ['refused', 'contain-refused']) codes.add(code);
    for (const code of codes) keys.add(`umlStudio.import.${['unsupported', 'empty', 'unrecognised'].includes(code) ? 'skipped' : 'issue'}.${code}`);
    for (const key of ['import.summary', 'import.row', 'import.done', 'import.nothing', 'import.clean', 'import.more', 'import.title']) keys.add(`umlStudio.${key}`);
    assert.ok(codes.size >= 9 && keys.size >= 20, `${codes.size} codes, ${keys.size} keys`);
    for (const lang of ['zh-TW', 'en']) assert.deepEqual([...keys].filter((key) => typeof lookup(lang, key) !== 'string'), [], `${lang}: missing strings`);
});
