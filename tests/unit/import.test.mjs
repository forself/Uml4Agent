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
    assert.deepEqual(['usecase\nA --> B', 'usecase-beta\nA --> B', 'usecase %% ours\nA --> B', 'usecase "Log in" as UC1\nactor User\nUser --> UC1', 'usecase UC1'].map((source) => importFormatOf('', source)),
        ['mermaid', 'mermaid', 'mermaid', null, null], 'the word is the name of a kind only when it stands alone: a use case of PlantUML begins the same way');
    assert.deepEqual(['block the road at noon', 'block columns of the building', 'packet loss is high', 'journey to the west', 'pie: recipes', 'gantt chart for the hall'].map((source) => importFormatOf('', source)), [null, null, null, null, null, null], 'words people use');
    assert.deepEqual(['pie\n"a": 1', 'pie showData\n"a": 1', 'pie title Shelves', 'gantt %% ours\ntitle x', 'block\na b', 'block-beta columns 3', 'block columns 3\na b c', 'block columns auto', 'radar-beta title x', '\n---\ntitle: x\n---\n\npie title Shelves'].map((source) => importFormatOf('', source)), new Array(10).fill('mermaid'));
    assert.deepEqual(['-----------\n-- tables\n--- block list\nCREATE TABLE a (id int);', '---\n--- timeline\nCREATE TABLE a (id int);'].map((source) => importFormatOf('', source)), ['sql', 'sql'], 'a line of dashes above a comment is no front matter');
    assert.deepEqual(parseDiagramText('just text'), []);

    const blocks = plantUmlBlocks(text('mixed.puml'));
    assert.deepEqual(blocks.map((b) => [b.kind, b.name]), [['uml', 'first'], ['mindmap', ''], ['uml', ''], ['uml', 'empty'], ['uml', '']]);
    assert.ok(blocks[0].lines.every((line) => line.n >= 4), 'line numbers are those of the file, block comments included');
    assert.equal(plantUmlBlocks('Alice -> Bob : hi').length, 1, 'a text without @startuml is one diagram');

    const md = parseDiagramText(text('notes.md'), { path: 'notes.md' });
    assert.deepEqual(md.map((entry) => [entry.source, entry.ir?.type ?? null]), [['mermaid', 'sequence'], ['plantuml', 'class'], ['mermaid', null]]);
    assert.deepEqual(md.map((entry) => entry.line), [6, 14, 26], 'where each block starts in the Markdown file');
    assert.deepEqual(md[2].issues.map((i) => [i.code, i.detail]), [['unsupported', 'moonchart']]);

    // in a list a fence stands further in, and so do its lines
    const listed = '1. First\n\n   ```mermaid\n   mindmap\n     Trip\n       Where\n   ```\n2. Then\n\n\t~~~puml\n\tclass A\n\tA <|-- B\n\t~~~\n\n```mermaid\nflowchart LR\n  A --> B\n```\n';
    assert.equal(importFormatOf('', listed.slice(0, listed.indexOf('2.'))), 'markdown');
    assert.deepEqual(parseDiagramText(listed, { path: 'a.md' }).map(({ source, line, ir, issues }) => [source, line, ir?.type, ir?.nodes.length, ir?.links.length, issues]),
        [['mermaid', 4, 'mindmap', 2, 1, []], ['plantuml', 11, 'class', 2, 1, []], ['mermaid', 16, 'flowchart', 2, 1, []]]);

    // where a block ends: [line, steps or lifelines, lines or messages, issues] of each
    const F = '```';
    const found = (...lines) => parseDiagramText(lines.join('\n'), { path: 'a.md' }).map(({ line, ir, issues }) => [line, ir.nodes.length + ir.lifelines.length, ir.links.length + ir.timeline.length, issues.length]);
    const [ab, cd] = [['flowchart LR', '  A --> B'], ['flowchart LR', '  C --> D --> E']];
    const inList = (lines, margin = '  ') => lines.map((line) => margin + line);
    assert.deepEqual(found(`${F}plantuml`, '@startuml', 'A -> B: POST', 'note right', `  ${F}`, '  {"a": 1}', `  ${F}`, 'end note', 'B --> A: 200', 'A -> B: GET', '@enduml', F), [[2, 2, 3, 0]], 'a text of the diagram may show a block');
    const prompt = ['agentflow LR', '  a["Ask"]@{', '    instruction: |', '      Answer:', `      ${F}json`, '      {"a": 1}', `      ${F}`, '  }', '  a --> b["Send"]'];
    assert.deepEqual([found(`${F}mermaid`, ...prompt, F), found('- One', '', ...inList([`${F}mermaid`, ...prompt, F]))], [[[2, 2, 1, 0]], [[4, 2, 1, 0]]]);
    assert.deepEqual([found(`${F}mermaid`, ...ab, ` ${F}`, '', F, 'code', F), found('- One', `  ${F}mermaid`, ...inList(ab), `   ${F}`, '', `  ${F}js`, '  x();', `  ${F}`), found('- One', `\t${F}mermaid`, ...inList(ab, '\t'), F)],
        [[[2, 2, 1, 0]], [[3, 2, 1, 0]], [[3, 2, 1, 0]]], 'its last fence may stand a little further in or out');
    assert.deepEqual([found('- One', `  ${F}mermaid`, ...inList(ab), '', '- Two', '', `${F}mermaid`, ...cd, F), found('- One', `  ${F}mermaid`, ...inList(ab), `  ${F}mermaid`, ...inList(cd), `  ${F}`)],
        [[[3, 2, 1, 0], [9, 3, 2, 0]], [[3, 2, 1, 0], [6, 3, 2, 0]]], 'never closed in a list: it ends where the list does, or where the next one begins');
    assert.deepEqual([found('Begin with', '', `    ${F}mermaid`, '', 'and so on:', '', `${F}mermaid`, ...cd, F), found(`${F}mermaid${F} begins one:`, '', `${F}mermaid`, ...cd, F), found(`${F}mermaid`, ...ab)], [[[8, 3, 2, 0]], [[4, 3, 2, 0]], []], 'one that is only named is none');
    assert.deepEqual([`agentflow LR\n  a@{\n    instruction: |\n      ${F}mermaid\n      pie\n      ${F}\n  }`, `/*\n  ${F}mermaid\n  pie\n  ${F}\n*/\nCREATE TABLE a (id int);`, `timeline\n\n${F}mermaid\npie\n${F}`].map((source) => importFormatOf('', source)),
        ['mermaid', 'sql', 'markdown'], 'a diagram that shows a block in a text is no Markdown');
});

test('PlantUML does not name its diagram kind: it is recognised from what the text contains', () => {
    const cases = {
        sequence: ['participant A\nA -> B : hi', 'Alice -> Bob: hello\nBob --> Alice: ok', 'actor U\nU -> S : go\nactivate S', 'A -> B: x\nalt ok\nB --> A: y\nend',
            // (brackets in the text of a message and the colour of an arrow say nothing about the kind)
            'Alice -> Bob: login(user)\nBob --> Alice: ok', 'Alice <- Bob: f(x)\nAlice ->x Bob: done. [ok]', 'Bob -[#red]> Alice : hello\nAlice -[#0000FF]->Bob : ok',
            // (nor does what a note says; and a participant may be called like a box)
            'Alice -> Bob : pay\nnote right\ncard declined\nrectangle "A" as B\ncheck (again)\nend note\nBob --> Alice : no', 'file -> server : read\nserver --> file : ok', 'Note -> User : x\nUser --> Note : y'],
        class: ['class A\nclass B\nA --> B', 'A <|-- B', 'interface Shape\nShape <|.. Circle', 'enum Colour {\nRED\n}', 'abstract class X', 'class Person {\nPerson(name : String)\n}\nclass Student\nPerson <|-- Student',
            'A -> B\nB ..> C', 'rectangle A\nrectangle B\nA *-- B : has\nA o-- C : uses',
            // (what stands in a class does not make it a use case or a timing diagram)
            'interface Shape {\nscale(factor)\n}\nShape <|.. Circle', 'class Document {\nversion : int\nclock : Clock\n}\nclass Author\nDocument --> Author'],
        usecase: ['actor U\nU --> (Log in)', 'usecase UC1\nactor A\nA --> UC1', ':Admin: --> (Manage users)', 'User -> (Log in) : uses (often)', 'actor U\nU --> (Log in)\nU -[#red]-> (Pay)', 'User --> :Admin:'],
        statemachine: ['[*] --> A\nA --> [*]', 'state A\nstate B\nA --> B : go'],
        activity: ['start\n:Do it;\nstop', ':step one;\nif (ok?) then (yes)\n:two;\nendif', '(*) --> "First"\n"First" --> (*)'],
        component: ['[A] --> [B]', 'component Web\ninterface API\nWeb - API', 'package P {\n[A]\n}\ndatabase D\n[A] --> D',
            // (boxes, bodies, named notes, lines of dots or with a direction: no messages, whatever the lines look like)
            'rectangle Web\ncloud Net\nNet --> Web : HTTPS', 'rectangle Web\ncloud Net\nNet -[#red]-> Web : HTTPS (443)', 'package Shop {\nWeb --> Auth : asks\n}', 'entity User {\nname : text\n}\nUser --> Order : places',
            'actor User\nqueue Events\nUser -[#red]-> Events : reads\nEvents ..> Mail : sends', 'Web -left[#red]-> Shop : HTTP\nShop --> Bank : pays', 'actor User\nnote as N\nfile x\nend note\nUser --> Shop : buys'],
        deployment: ['node Server\ndatabase DB\nServer --> DB', 'node N {\nartifact app.jar\n}'],
        object: ['object o1\nobject o2\no1 --> o2', 'object user {\n name = "x"\n}'],
    };
    for (const [expected, sources] of Object.entries(cases)) for (const source of sources) assert.equal(typeOf(source), expected, source.replace(/\n/g, ' / '));
    assert.equal(typeOf("' only a comment\nskinparam monochrome true"), null);
    // what real files showed: arrows without text are messages too (as PlantUML reads them); an actor written
    // :Name: with a stereotype is not an activity; C4 macros are a C4 diagram
    assert.deepEqual(['Bob -> Alice\nBob ->x Alice\nBob ->]', ':Main Database: as DB << Application >>\nUser -> (Start)', 'Person(u, "User")\nSystem(s, "Shop")\nRel(u, s, "uses")'].map(typeOf),
        ['sequence', 'usecase', 'c4']);
    // kinds that are written inside @startuml but are not UML diagrams here are named, not half-read
    const foreign = ['robust "Web" as W\n@0\nW is Idle', 'salt\n{\n[ok]\n}', 'nwdiag {\n network dmz {\n }\n}'].map((source) => parsePlantUml(`@startuml\n${source}\n@enduml`)[0]);
    assert.deepEqual(foreign.map((entry) => [entry.ir, entry.issues[0].code, entry.issues[0].detail]),
        [[null, 'unsupported', 'timing diagram'], [null, 'unsupported', 'salt wireframe'], [null, 'unsupported', 'network diagram']]);
});

test('PlantUML: settings leave no trace; what is only called like one is kept', () => {
    const read = (...lines) => { const [{ ir, issues, name }] = parsePlantUml(['@startuml', ...lines, '@enduml'].join('\n')); return { ir, issues, name: name || ir?.name || '' }; };
    const settings = ['skinparam monochrome true', 'hide footbox', 'hide empty members', 'show Shop methods', 'hide <<x>> circle', 'scale 1.5', 'scale max 300*200', 'header Page 1 -> 2', 'left footer: x', 'center header x', 'footer -- 1 --', 'caption Figure A -> B', 'autonumber 10', 'newpage', 'page 2x2', 'rotate',
        'allow_mixing', 'set separator none', 'remove @unlinked', 'mainframe sd x', 'skin rose', 'autoactivate on', 'url of Shop is [[http://x.org]]', '!theme plain', '!define A B', 'right footer Right', 'SHOW_LEGEND()'];
    for (const around of [['class Shop', 'Shop --> Order'], ['Shop -> Order : asks', 'Order --> Shop : answers'], ['start', ':a;', 'stop'], ['[*] --> Shop', 'Shop --> [*]'], ['rectangle Shop', 'Shop --> Order : asks'], [':Ann:-->(Shop)', ':Ann: --> (Pay)']]) {
        const plain = read(...around);
        for (const setting of settings) for (const lines of [[setting, ...around], [around[0], setting, ...around.slice(1)]]) { const { ir, issues } = read(...lines); assert.deepEqual([ir.type, ir.nodes.length, ir.links.length, ir.timeline.length, issues], [plain.ir.type, plain.ir.nodes.length, plain.ir.links.length, plain.ir.timeline.length, []], lines.join(' / ')); }
    }
    // members, values, literals
    const book = read('class Book {', '  title : string', '  page : int', '  show()', '  +hide()', '  remove(item)', '}');
    assert.deepEqual([book.name, book.ir.nodes[0].props.attributes.map((a) => a.name), book.ir.nodes[0].props.operations.map((o) => o.name), book.issues], ['', ['title', 'page'], ['show', 'hide', 'remove'], []]);
    assert.deepEqual([read('enum Step {', 'SHOW', 'SCALE', 'HIDE', '}').ir.nodes[0].props.literals, read('object book {', 'title = "UML"', 'scale = 2', '}').ir.nodes[0].props.slots.map((s) => s.name)], [['SHOW', 'SCALE', 'HIDE'], ['title', 'scale']]);
    // … but what the preprocessor reads is none, wherever it stands
    const order = read('class Order {', '-id : UUID', '!ifdef DETAILS', '-title : String', '!endif', '!$n=5', '!include members.iuml', '}', 'note left of Order', '!if ($long)', 'a text', '!endif', '!!! important', 'end note');
    assert.deepEqual([order.ir.nodes[0].props.attributes.map((a) => a.name), order.ir.nodes[0].props.operations, order.ir.notes[0].text, order.issues], [['id', 'title'], undefined, 'a text\n!!! important', []]);
    // blocks of settings with blocks in them; where the last } is forgotten, what follows is kept
    const blocks = ['skinparam class {', 'Arrow {', 'Color red', '}', 'Package {', 'BorderColor black', '}'];
    assert.deepEqual([read(...blocks, '}', 'class A'), read(...blocks.slice(0, 4), 'class A', 'class B')].map(({ ir, issues }) => [ir.nodes.map((n) => n.key), issues]), [[['A'], []], [['A', 'B'], []]]);
    // (neither they nor a header make the messages a diagram of boxes)
    for (const block of [[...blocks, '}'], ['right header', 'Shop - Checkout', 'endheader']]) { const { ir, issues } = read(...block, 'User -> Web : open', 'Web --> User : ok'); assert.deepEqual([ir.type, ir.lifelines.map((l) => l.key), issues], ['sequence', ['User', 'Web'], []], block[0]); }
    // an actor with its line right behind it does not begin a text; neither does a business actor
    assert.deepEqual([[':Ann:-->(Buy)', 'title Shop', 'legend right', 'Version 1', 'endlegend'], [':Ann:/ --> (Buy)', 'title Shop']].map((lines) => read(...lines)).map(({ ir, name, issues }) => [ir.type, name, issues.length]), [['usecase', 'Shop', 0], ['usecase', 'Shop', 1]]);
    // elements and participants
    assert.deepEqual(read('class PageController', 'class Set', 'PageController --> UserService', 'Set <|-- HashSet', 'Page "1" *-- "n" Section', 'hide circle').ir.links.map((l) => `${l.from}>${l.to}`), ['PageController>UserService', 'HashSet>Set', 'Page>Section']);
    assert.deepEqual(read('Client -> PageController : open', 'PageController -> UserService : load', 'page --> Client ++ : show').ir.timeline.filter((m) => m.t === 'message').map((m) => m.label), ['open', 'load', 'show']);
    // the lines of a note, a reference and an action
    const note = read('A -> B : go', 'note right', '  show it', '  title of the page', 'end note', 'ref over A, B', '  hide it', 'end ref', 'hide footbox');
    assert.deepEqual([note.name, note.ir.notes[0].text, note.ir.timeline.at(-1).name, note.issues], ['', 'show it\ntitle of the page', 'hide it', []]);
    assert.deepEqual(read('start', ':check the input', 'show the errors;', ':next;', 'stop').ir.nodes.map((n) => n.props.name ?? ''), ['', 'check the input show the errors', 'next', '']);
});

test('every fixture imports into a valid document of the right kind, with nothing lost silently', () => {
    const expected = {
        'seq-auth.puml': [['sequence', 6, 18]], 'class-shop.puml': [['class', 13, 10]], 'usecase.puml': [['usecase', 10, 9]], 'state.puml': [['statemachine', 15, 14]],
        'activity.puml': [['activity', 22, 24]], 'component.puml': [['component', 11, 8]], 'deployment.puml': [['deployment', 9, 4]], 'object.puml': [['object', 3, 2]],
        'mixed.puml': [['sequence', 2, 2], ['mindmap', 2, 1], ['activity', 5, 4], ['class', 2, 1]], 'c4.puml': [['c4', 6, 4]], 'seq.mmd': [['sequence', 4, 11]], 'class.mmd': [['class', 6, 5]],
        'state.mmd': [['statemachine', 10, 10]], 'er.mmd': [['er', 5, 4]], 'er.puml': [['er', 4, 4]], 'flow.mmd': [['flowchart', 14, 15]], 'mindmap.mmd': [['mindmap', 12, 11]], 'timeline.mmd': [['timeline', 10, 0]], 'kanban.mmd': [['kanban', 7, 0]], 'notes.md': [['sequence', 2, 2], ['class', 2, 1]],
        'gantt.mmd': [['gantt', 2, 0]], 'gantt-plan.mmd': [['gantt', 14, 9]], 'gantt.puml': [['gantt', 10, 6], ['gantt', 2, 1]], 'block.mmd': [['block', 11, 4]], 'zenuml.mmd': [['sequence', 5, 19]],
        'usecase.mmd': [['usecase', 7, 7]], 'swimlane.mmd': [['flowchart', 7, 4]], 'treeview.mmd': [['hierarchy', 6, 4]],
        'agentflow.mmd': [['flowchart', 10, 7]], 'json.mmd': [['data', 1, 0]], 'yaml.mmd': [['data', 1, 0]], 'data.puml': [['data', 1, 0], ['data', 1, 0]],
    };
    const files = readdirSync(dir).sort();
    assert.deepEqual(files, Object.keys(expected).sort(), 'every fixture is listed here');
    for (const [name, diagrams] of Object.entries(expected)) {
        const result = run(name);
        assert.equal(result.status, 'ok', `${name}: ${result.error || ''}`);
        assert.deepEqual(result.diagrams.map((d) => [d.type, d.nodes, d.links + d.messages]), diagrams, name);
        assert.ok(result.diagrams.every((d) => d.ops > 0), `${name}: laid out and drawn`);
        assert.ok(validateDocument(result.document, { schema, rules }).valid, name);
        assert.equal(result.document.diagrams.length, diagrams.length, `${name}: the empty first diagram of a new document is gone`);
    }
    const none = importFile('none.mmd', 'hologram-beta\n    a new kind of diagram');
    assert.deepEqual([none.status, none.skipped], ['nothing', [{ source: 'mermaid', name: 'none', reason: 'unsupported', detail: 'hologram-beta' }]]);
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
    const ended = parseMermaid('sequenceDiagram;\nparticipant A as Ann;\nparticipant B;\nA->>B: How are you?;\nactivate B;\nB-->>A: Well &amp; fine #infin;\ndeactivate B;\nNote over A: later;')[0];
    assert.deepEqual([ended.issues, ended.ir.lifelines.map((l) => l.props.name), ended.ir.timeline.map((entry) => entry.label ?? entry.t), ended.ir.notes.map((n) => n.text)],
        [[], ['Ann', 'B'], ['How are you?', 'activate', 'Well & fine #infin;', 'deactivate'], ['later']], 'a semicolon ends a line and belongs to no name; that of a character does');
    const talk = (...lines) => { const [{ ir, issues }] = parseMermaid(['sequenceDiagram', ...lines].join('\n')); return [ir.lifelines.map((l) => l.props.name), ir.timeline.map((e) => (e.t === 'message' ? e.label : `${e.t} ${e.key}`)), issues.length]; };
    assert.deepEqual(talk('participant A as R&D;', 'participant B as Sales&Co;', 'A->>B: Q&A;', 'B-->>A: a &lt;', 'A->>B: C#;'), [['R&D', 'Sales&Co'], ['Q&A', 'a <', 'C#'], 0], 'an & within a name begins no character');
    assert.deepEqual(talk('A->>B: hi', 'activate B; B-->>A: ho #9829;; deactivate B', 'activate A; deactivate A;'), [['A', 'B'], ['hi', 'activate B', 'ho \u2665', 'deactivate B', 'activate A', 'deactivate A'], 0], 'several statements on one line');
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
    const [{ ir: styled, issues }] = parseMermaid('stateDiagram-v2\nStill:::calm-->Moving:::very-fast\nMoving:::very-fast --> Still : stop');
    assert.deepEqual([styled.nodes.map((n) => n.props.name), styled.links.map((l) => `${l.from}>${l.to}`), issues], [['Still', 'Moving'], ['Still>Moving', 'Moving>Still'], []], 'names of styles say nothing, and end where a line begins');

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

    // C4 (PlantUML standard library): the macros say what a C4 diagram is made of
    const c4 = run('c4.puml');
    assert.deepEqual(c4.diagrams[0].issues, [], 'layout and styling macros are skipped without complaint');
    assert.deepEqual([c4.document.diagrams[0].name, el(c4.document, 'Lending Service').kind, el(c4.document, 'Lending Service').boundaryType, el(c4.document, 'Lending Service').members.length],
        ['Library lending: containers', 'c4Boundary', 'Software System', 3]);
    assert.deepEqual([el(c4.document, 'Reader').kind, el(c4.document, 'Catalogue').c4Shape, el(c4.document, 'Lending API').kind, el(c4.document, 'Lending API').technology, el(c4.document, 'Notification Gateway').isExternal],
        ['c4Person', 'database', 'c4Container', 'C#, ASP.NET Core', true]);
    assert.deepEqual([rel(c4.document, 'Reader Portal', 'Lending API').name, rel(c4.document, 'Lending API', 'Catalogue').name, rel(c4.document, 'Lending API', 'Catalogue').technology, rel(c4.document, 'Lending API', 'Notification Gateway').kind],
        ['Calls', 'Reads from and writes to', 'SQL', 'c4Rel']);

    const deployment = run('deployment.puml').document;
    assert.deepEqual([el(deployment, 'Web Server').kind, el(deployment, 'JVM').members.length, el(deployment, 'shop.war').kind, rel(deployment, 'Web Server', 'App Server').kind], ['node', 1, 'artifact', 'communicationPath']);
    const object = run('object.puml').document;
    assert.deepEqual([el(object, 'order 1042').slots, el(object, 'Prices').slots.length, rel(object, 'order 1042', 'customer').kind], [[{ name: 'number', value: '1042' }, { name: 'status', value: '"PAID"' }], 2, 'link']);
});

test('Mermaid use cases: actors, use cases and the boundary they are in, what joins them, notes', () => {
    const { document: doc, diagrams: [{ name, issues }] } = run('usecase.mmd');
    assert.equal(name, 'Tool library');
    assert.deepEqual(kinds(doc, 'actor').map((e) => [e.name, e.stereotypes ?? []]), [['A neighbour', ['Person']], ['Warden', []]], 'an actor may be named before it is declared');
    const [boundary] = kinds(doc, 'subject');
    assert.deepEqual([boundary.name, boundary.members.map((id) => doc.model.elements.find((e) => e.id === id).name).sort()], ['Tool library', ['Borrow a tool', 'CheckCard', 'Keep the shelves in order', 'Pay a fee']]);
    const asks = rel(doc, 'A neighbour', 'Borrow a tool');
    assert.deepEqual([asks.kind, asks.name, asks.targetEnd.navigable, asks.sourceEnd?.navigable], ['association', 'asks (by phone)', true, undefined]);
    assert.equal(rel(doc, 'A neighbour', 'Keep the shelves in order').targetEnd.navigable, false, 'a cross at the end: not to be reached from there');
    assert.equal(rel(doc, 'A neighbour', 'Pay a fee').targetEnd.navigable, true, 'written from right to left');
    assert.deepEqual([rel(doc, 'Borrow a tool', 'CheckCard').kind, rel(doc, 'Pay a fee', 'Borrow a tool').kind, rel(doc, 'Warden', 'A neighbour').kind], ['include', 'extend', 'generalization']);
    assert.deepEqual(kinds(doc, 'note').map((e) => e.text), ['Needs a card\nthat is still valid']);
    assert.deepEqual(issues.map((i) => [i.code, i.line, i.detail]), [['node-skipped', 17, 'Rates (object)']], 'a table of data has no place in a use case diagram');

    const read = (...lines) => parseMermaid(`usecase\n${lines.join('\n')}`)[0];
    const shortly = ({ ir }) => [ir.nodes.map((n) => `${n.kinds[0]} ${n.props.name}`), ir.links.map((l) => `${l.from} ${l.kinds[0]} ${l.to}${l.label ? `: ${l.label}` : ''}`)];
    assert.deepEqual(shortly(read('A -- "Log in"', 'A -- "to log in" -- B', 'A --o "Log in"', 'A o-- B', 'B --> A : back')),
        [['usecase A', 'usecase Log in', 'usecase B'], ['A association Log_in', 'A association B: to log in', 'A association Log_in', 'A association B', 'B association A: back']],
        'a text in quotes is the label when the line goes on behind it');
    assert.deepEqual(shortly(read('A ..> B : include', 'A ..> B : <<extend>>', 'A ..> B')), [['usecase A', 'usecase B'], ['A include B', 'A extend B', 'A connector B']], 'the keyword may stand at the end, as in PlantUML');
    assert.deepEqual(shortly(read('later@{ business: true }', 'way@{ animate: true }', 'A way@--> B')), [['usecase A', 'usecase B', 'usecase later'], ['A association B']], 'the id of a line is no use case');
    assert.deepEqual(shortly(read('A:::hot-->B:::cold')), [['usecase A', 'usecase B'], ['A association B']], 'the name of a style ends where a line begins');
    assert.deepEqual(shortly(read('Pay("Pay #quot;now#quot; (or later)")', '重設密碼', '"忘記密碼"')), [['usecase Pay "now" (or later)', 'usecase 重設密碼', 'usecase 忘記密碼'], []]);
    // what is never closed costs its own line, not the rest of the diagram
    const broken = read('A("Never closed', 'actor B@{ type: hollow', 'C --> D', 'note for C "`and this', 'end');
    assert.deepEqual([shortly(broken), broken.issues.map((i) => i.line)], [[['usecase C', 'usecase D'], ['C association D']], [2, 3, 5]]);
});

test('Mermaid: what is only said for screen readers is skipped, and never more than that', () => {
    const read = (...lines) => { const { ir, issues } = parseMermaid(['flowchart TD', ...lines, 'A --> B', 'B --> C'].join('\n'))[0]; return [ir.nodes.length, ir.links.length, issues.map((i) => `${i.code} ${i.line}`)]; };
    for (const lines of [['accTitle: Stock', 'accDescr: how it goes'], ['accDescr: how a { b goes'], ['accTitle: a {'], ['accDescr {', 'line one', 'X --> Y', '}'], ['accDescr { on one line }'], ['accDescr{', 'it ends here }']]) {
        assert.deepEqual(read(...lines), [3, 2, []], lines.join(' / '));
    }
    assert.deepEqual(read('accDescr {', 'X --> Y'), [5, 3, ['unparsed 2']], 'a block that is never closed costs its first line, not the diagram');
});

test('Mermaid swimlanes are a flowchart with lanes; a tree view is a hierarchy chart, indented or drawn with branches', () => {
    const { document: doc, diagrams: [{ issues }] } = run('swimlane.mmd');
    const named = (ids) => ids.map((id) => doc.model.elements.find((e) => e.id === id).name);
    assert.deepEqual(kinds(doc, 'flowLane').map((e) => [e.name, e.orientation, named(e.members)]),
        [['Front desk', 'horizontal', ['Take the tool back', 'Does it work?', 'Back on the shelf']], ['Workshop', 'horizontal', ['At the bench']]], 'a step named in two lanes stays in the first');
    assert.deepEqual([named(el(doc, 'At the bench').members), rel(doc, 'Does it work?', 'Mend it').name, issues], [['Mend it'], 'no', []]);
    const lanes = (header) => parseMermaid(`${header}\nsubgraph a [A]\nx --> y\nend`)[0].ir.nodes.filter((n) => n.kinds[0] === 'flowLane').map((n) => n.props.orientation ?? 'upright');
    assert.deepEqual([lanes('swimlane'), lanes('swimlane-beta TB'), lanes('swimlane-beta RL'), lanes('flowchart LR')], [['upright'], ['upright'], ['horizontal'], []]);

    const { document: tree, diagrams: [view] } = run('treeview.mmd');
    const below = (name) => tree.model.relations.filter((r) => r.source === el(tree, name).id).map((r) => tree.model.elements.find((e) => e.id === r.target).name);
    assert.deepEqual([below('tool-library/'), below('src/'), below('notes/'), view.issues], [['src/', 'style.css'], ['__init__.py', 'price list.csv'], [], []], 'the names stay as they are');
    assert.equal(el(tree, '__init__.py').documentation, 'where it starts');
    const [indented] = parseMermaid('treeView\n  docs/\n    a.md ## the first\n\tb.md\n  "old things"/\n      icon(none)');
    assert.deepEqual([indented.ir.nodes.map((n) => n.props.name), indented.ir.links.map((l) => `${l.from}>${l.to}`), indented.issues.map((i) => i.line)],
        [['docs/', 'a.md', 'b.md', 'old things/'], ['item:2>item:3', 'item:2>item:4'], [6]]);
    assert.deepEqual(['usecase', 'treeView-beta', 'swimlane TB'].map((first) => importFormatOf('', `${first}\n  a`)), ['mermaid', 'mermaid', 'mermaid']);
});

test('Mermaid agentflow is a flowchart: its flows are boundaries, what is said about a step is its description', () => {
    const { document: doc, diagrams: [{ issues }] } = run('agentflow.mmd');
    const named = (ids) => ids.map((id) => doc.model.elements.find((e) => e.id === id).name);
    assert.deepEqual([doc.diagrams[0].name, issues], ['Answering a borrower', []]);
    assert.deepEqual(kinds(doc, 'flowStep').map((e) => [e.name, e.stepType]), [
        ['What the borrower asks', 'data'], ['Find out what is meant', 'process'], ['Search the shelves', 'subprocess'], ['Found?', 'decision'],
        ['House rules', 'document'], ['Write the answer', 'preparation'], ['Say when to ask again', 'process'], ['Shelf list', 'process'],
    ]);
    assert.deepEqual(kinds(doc, 'boundary').map((e) => [e.name, named(e.members)]), [
        ['Answer', ['Find out what is meant', 'Look it up', 'Write the answer']], ['Look it up', ['Search the shelves', 'Found?']],
    ], 'a step in `global` belongs to no flow, though one uses it');
    assert.equal(el(doc, 'Find out what is meant').documentation, 'model: small\ninstruction: Ask back when {tool} is not clear');
    assert.equal(el(doc, 'Search the shelves').documentation, 'description: what is on the shelf now\nparams: words: string, at_most: 5\nreturns: a list of tools\nconnectorRef: shelves.search');
    assert.equal(el(doc, 'Shelf list').documentation, 'protocol: mcp\nendpoint: https://example.org/shelves');
    const [no, broken, rule] = [rel(doc, 'Found?', 'Find out what is meant'), rel(doc, 'Search the shelves', 'Say when to ask again'), rel(doc, 'Find out what is meant', 'House rules')];
    assert.deepEqual([no.name, broken.name, broken.targetHead, rule.lineStyle, rule.targetHead], ['no', 'shelves cannot be reached', 'cross', 'dashed', undefined]);
    // a flow that comes back to where it began is laid out from where the text begins, also when a boundary is on its way
    const left = (name) => doc.diagrams[0].nodes.find((view) => view.ref === el(doc, name).id).x;
    const inOrder = ['What the borrower asks', 'Answer', 'Find out what is meant', 'Look it up', 'Search the shelves', 'Found?', 'Write the answer'].map(left);
    assert.deepEqual(inOrder, [...inOrder].sort((a, b) => a - b));

    const flow = (...lines) => { const [{ ir, issues: found }] = parseMermaid(lines.join('\n')); return { nodes: ir.nodes.map((n) => [n.key, n.props.name, n.props.stepType ?? '', n.parent ?? '']), links: ir.links.map((l) => `${l.from}>${l.to}`), issues: found.map((i) => i.line) }; };
    assert.deepEqual(flow('agentflow-beta', 'flow a', 'x --> flow', 'end', 'connector --> x', 'global --> x'),
        { nodes: [['subgraph:a', 'a', '', ''], ['x', 'x', 'process', 'subgraph:a'], ['flow', 'flow', 'process', 'subgraph:a'], ['connector', 'connector', 'process', ''], ['global', 'global', 'process', '']], links: ['x>flow', 'connector>x', 'global>x'], issues: [] }, 'the words are names as well');
    assert.deepEqual(flow('flowchart LR', 'flow a', 'global', 'a --> b').issues, [2], 'and no more than names in a flowchart');
});

test('Mermaid flowcharts: what @{ … } says about a step, a line or a subgraph, on one line or on several', () => {
    const nodes = (...lines) => { const [{ ir, issues }] = parseMermaid(['flowchart LR', ...lines].join('\n')); return [ir.nodes.map((n) => [n.key, n.props.name, n.props.stepType ?? '', n.props.documentation ?? '']), issues.map((i) => [i.line, i.detail])]; };
    assert.deepEqual(nodes('A e1@--> B', 'e1@{ animate: true }', 'e1@{ curve: linear }'), [[['A', 'A', 'process', ''], ['B', 'B', 'process', '']], []], 'about a line: no step');
    assert.deepEqual(nodes('subgraph s [Group]', 'A', 'end', 's@{ view: collapsed }', 's@{ label: "The group", note: x }'), [[['subgraph:s', 'The group', '', 'note: x'], ['A', 'A', 'process', '']], []], 'about a subgraph');
    assert.deepEqual(nodes('A{Ready?}', 'A@{ label: "Really?" }'), [[['A', 'Really?', 'decision', '']], []], 'a step keeps the shape it has');
    assert.deepEqual(nodes('A@{ shape: doc,', '  label: "Paper, {signed}"', '} --> B@{', '  shape: hex', "  label: 'it''s } here'", '}'), [[['A', 'Paper, {signed}', 'document', ''], ['B', "it's } here", 'preparation', '']], []]);
    assert.deepEqual(nodes("A@{ label: Ada's book } --> B@{ shape: tri, label: \"a \\\" } b\" }")[0].map((n) => n[1]), ["Ada's book", 'a " } b'], 'an apostrophe is no quote');
    assert.deepEqual(nodes('A@{ shape: "doc" label: "no comma" }'), [[['A', 'no comma', 'document', '']], []], 'not quite YAML');
    assert.deepEqual(['A@{ label: Rooms [1, 2] }', 'A@{ label: GET /orders/{id} }', 'A@{ label: Order [copy], shape:doc }', 'A@{ shape: doc, label:"Order [copy]" }'].map((text) => nodes(text)[0][0][1]), ['Rooms [1, 2]', 'GET /orders/{id}', 'Order [copy]', 'Order [copy]'], 'brackets in a text on one line');
    assert.deepEqual(nodes('A["to: x@{y"] --> B', 'B --> C'), [[['A', 'to: x@{y', 'process', ''], ['B', 'B', 'process', ''], ['C', 'C', 'process', '']], []], 'the sign within a text');
    assert.deepEqual(nodes('A@{ shape: doc', 'B --> C')[1], [[2, 'A@{ shape: doc']], 'what is never closed costs its own line only');
    const chained = parseMermaid('flowchart LR\nA --o B --o C\nC --x D --x E --> F\nF ==o G & H\nH -- o --> I')[0];
    assert.deepEqual([chained.issues, chained.ir.links.map((l) => `${l.from}>${l.to} ${l.heads.target} ${l.label}`.trim())], [[], ['A>B filledCircle', 'B>C filledCircle', 'C>D cross', 'D>E cross', 'E>F filledTriangle', 'F>G filledCircle', 'F>H filledCircle', 'H>I filledTriangle o']], 'a sign at the end of a line does not begin a text');
    const lines = (text) => { const [{ ir, issues }] = parseMermaid(`flowchart LR\n${text}`); return [...ir.links.map((l) => `${l.from}>${l.to} ${l.heads.target}${l.dashed ? ' dashed' : ''} ${l.label}`.trim()), ...issues.map((i) => i.detail)]; };
    assert.deepEqual(['A--oB--oC', 'A --xB ==> C', 'A ==o1==> B', 'A --o\u66f8--> B'].map(lines), [['A>B filledCircle', 'B>C filledCircle'], ['A>B cross', 'B>C filledTriangle'], ['A>1 filledCircle', '1>B filledTriangle'], ['A>\u66f8 filledCircle', '\u66f8>B filledTriangle']], 'without a blank before the step');
    assert.deepEqual(['A --one--> B', 'A --x-ray--> B', 'A -.x marks.-> B', 'A -.o clock.-> B', 'A -.x B --> C'].map(lines), [['A>B filledTriangle one'], ['A>B filledTriangle x-ray'], ['A>B filledTriangle dashed x marks'], ['A>B filledTriangle dashed o clock'], ['A>B cross dashed', 'B>C filledTriangle']], 'a text that begins with an o or an x');
    assert.deepEqual(['A -- v1.0 --> B', 'A == "by Dr. Lee" ==> B', 'A --done.--> B', 'A -. yes -.-> B', 'A -. yes ..-> B', 'A -. well... .-> B', 'A -.x B -. yes .-> C', 'A -.x B -.yes.-> C'].map(lines), [['A>B filledTriangle v1.0'], ['A>B filledTriangle by Dr. Lee'], ['A>B filledTriangle done.'], ['A>B filledTriangle dashed yes'], ['A>B filledTriangle dashed yes'], ['A>B filledTriangle dashed well...'], ...[1, 2].map(() => ['A>B cross dashed', 'B>C filledTriangle dashed yes'])],
        'a full stop in a text makes no line dashed; the end of a dotted line may be written in full');
    assert.deepEqual(['A -- "x > 3" --> B -- "a | b -- c" --- C', 'A == "x > 3" ==> B', 'A <-. "x -.-> 3" .-> B', 'A -- score > 60 --> B'].map(lines), [['A>B filledTriangle x > 3', 'B>C false a | b -- c'], ['A>B filledTriangle x > 3'], ['A>B filledTriangle dashed x -.-> 3'], ['A>B filledTriangle score > 60']], 'in quotes a text may hold what ends one, and a > behind a blank ends none');
    assert.deepEqual(['A -- x>0 --> B{ok} == 是>否 ==> C', 'A -- one<br/>two --> B', 'A -- "x -- 3" or so --> B', 'A -->|"a | b"| B', 'A -- yes -> B', 'A -- "yes --> B["Go"] --> C'].map(lines),
        [['A>B filledTriangle x>0', 'B>C filledTriangle 是>否'], ['A>B filledTriangle one two'], ['A>B filledTriangle "x -- 3" or so'], ['A>B filledTriangle a | b'], ['A>yes false', 'A -- yes -> B'], ['A>B filledTriangle "yes', 'B>C filledTriangle']],
        'a > ends one as the head of a broken line only; a quote of the next step closes none');
    const both = parseMermaid('flowchart LR\nA <-- syncs --> B\nB <== in step ==> C\nC x-. never .-x D\nD o-- held --o E')[0];
    assert.deepEqual([both.issues, both.ir.nodes.length, both.ir.links.map((l) => [l.label, l.heads.source, l.heads.target])], [[], 5, [['syncs', 'filledTriangle', 'filledTriangle'], ['in step', 'filledTriangle', 'filledTriangle'], ['never', 'cross', 'cross'], ['held', 'filledCircle', 'filledCircle']]], 'a text in a line with a head at either end');
    assert.deepEqual(['A <-- B <-- C', 'A <-- B <--> C', 'A <-- B --- C', 'A x-- B x--x C'].map((text) => parseMermaid(`flowchart LR\n${text}`)[0]).map(({ ir, issues }) => [ir.links.map((l) => `${l.from}>${l.to}${l.label}`), issues.length]), new Array(4).fill([['A>B', 'B>C'], 0]), 'a line that ends otherwise than it begins has no text: three steps');
    assert.deepEqual(['A o--ob --> C', 'A x==xb'].map(lines), [['A>b filledCircle', 'b>C filledTriangle'], ['A>b cross']], 'the same sign at either end is no text, whatever follows');
    assert.deepEqual(['A:::hot-->B:::cold-two==>C', 'A[x]:::hot-. yes .->B', 'A:::hot --- B'].map(lines), [['A>B filledTriangle', 'B>C filledTriangle'], ['A>B filledTriangle dashed yes'], ['A>B false']], 'a line right behind the name of a style');
    assert.deepEqual([nodes('A:::hot@{ shape: doc } --> B'), nodes('A~~~order')], [[[['A', 'A', 'document', ''], ['B', 'B', 'process', '']], []], [[['A', 'A', 'process', ''], ['order', 'order', 'process', '']], []]], 'metadata behind the name of a style; a line that only arranges has no head');
    assert.deepEqual(nodes('A[/One\\] --> B[\\Two/]', 'C[\\"Three"/] --> D[/"Four"\\] --> E[/Five/]')[0].map((n) => n[1]), ['One', 'Two', 'Three', 'Four', 'Five'], 'of two shapes that open alike it is the one that is closed first');
    // a text in quotes may go over several lines
    assert.deepEqual([lines('A["`first\n  second`"] --> B{"Is it\nok?"} -- "yes\nor no" --> C'), nodes('A["one', 'two"] --> B')], [['A>B filledTriangle', 'B>C filledTriangle yes or no'], [[['A', 'one two', 'process', ''], ['B', 'B', 'process', '']], []]]);
    assert.deepEqual(lines('A["never closed --> B\nB --> C["Go"]\nC --> D'), ['B>C filledTriangle', 'C>D filledTriangle', 'A["never closed --> B'], 'one that is never closed costs its own line only');
    assert.deepEqual(['--help', '== 0', '-- done --', '== Phase 2 =='].map((text) => lines(`A["Start] --> B\nB --> C\nC --> D["${text}"]`)), new Array(4).fill(['B>C filledTriangle', 'C>D filledTriangle', 'A["Start] --> B']), 'also when a later text begins like a line');
    const yes = ['A>B filledTriangle "yes', 'B>C filledTriangle'];
    assert.deepEqual(['A -- "yes --> B["x == 1"] --> C', 'A -- "yes --> B["---"] --> C', 'A -- "x -- 3" or so --> B["Go]'].map(lines), [yes, yes, ['A>B filledTriangle "x -- 3" or so', 'A -- "x -- 3" or so --> B["Go]']], 'and in the text of a line, but not where the next step begins');
    assert.deepEqual(['"-->B', '" --> B', '"--x B', '"---B'].map((end) => lines(`A["one\ntwo"] -- "and\nso${end}`)), [['A>B filledTriangle and so'], ['A>B filledTriangle and so'], ['A>B cross and so'], ['A>B false and so']], 'the line may go on right behind the quote that ends the text');
    const heads = parseMermaid('flowchart LR\nA -- fails --x B\nB -. held .-o C\nC == big ==> D\nD -- so --- x')[0].ir.links.map((l) => [l.label, l.heads.target, l.dashed]);
    assert.deepEqual(heads, [['fails', 'cross', false], ['held', 'filledCircle', true], ['big', 'filledTriangle', false], ['so', false, false]]);
});

test('Mermaid: @{ … } is read as the YAML it is; what is none is kept as it stands, and nothing of the diagram is lost', () => {
    const read = (...lines) => { const [{ ir, issues }] = parseMermaid(lines.join('\n')); return { nodes: ir.nodes.map((n) => [n.key, n.props.name, n.props.stepType ?? '', n.props.documentation ?? '']), links: ir.links.map((l) => `${l.from}>${l.to}`), issues: issues.map((i) => [i.line, i.detail]) }; };
    /** What is known of a step that these lines describe; the step after it must be there as well. */
    const step = (...lines) => { const { nodes, links, issues } = read('agentflow TB', 'a["Ask"]@{', ...lines, '}', 'a --> b'); assert.deepEqual([nodes.length, links, issues], [2, ['a>b'], []], lines.join(' / ')); return nodes[0].slice(1); };
    assert.deepEqual(step('  shape: task', '  model: large', '  instruction: |', '    Ask where to go,', '    when, and how.', '    Then plan.'),
        ['Ask', 'process', 'model: large\ninstruction: Ask where to go,\nwhen, and how.\nThen plan.'], 'a line of a text may end in a comma');
    assert.deepEqual(step('  shape: tool', '  params: [', '    words,', '    most', '  ]'), ['Ask', 'subprocess', 'params: words, most']);
    assert.deepEqual(step('  shape: tool', '  instruction: |', '    Be brief.', "    'Tis enough."), ['Ask', 'subprocess', "instruction: Be brief.\n'Tis enough."]);
    assert.deepEqual(step('  shape: tool,', '  label: "Paper"', '  note: one'), ['Paper', 'subprocess', 'note: one'], 'one comma of three forgotten');
    assert.deepEqual(step('  shape: tool,', '  label: Order [copy],', '  note: one'), ['Order [copy]', 'subprocess', 'note: one'], 'commas, and a text that does not go into braces');
    assert.deepEqual(step('  shape: tool,', '  label: "Order,",', '  params: [words,', '    most]', '  note: see [1]'), ['Order,', 'subprocess', 'params: words, most\nnote: see [1]'], 'a comma within quotes or within a list belongs to it');
    assert.deepEqual(step('  shape: tool, # what it is', '  label: Order, # the name', '  note: "one,', '    two"'), ['Order', 'subprocess', 'note: one, two'], 'commas, comments, a quoted text over two lines');
    assert.deepEqual(step('  shape: tool,', '  params: [words,', '    most],', '  label: "Paper"', '  note: one'), ['Paper', 'subprocess', 'params: words, most\nnote: one'], 'a list over two lines, and a comma that was forgotten');
    assert.deepEqual(step('  shape: tool', '  label: Ask', '  instruction: |-', '    Read it,', '    then stop,', '  note: one'), ['Ask', 'subprocess', 'instruction: Read it,\nthen stop,\nnote: one'], 'a text that ends in a comma');
    assert.deepEqual(step('  shape: tool', '  label: Order, then pay', '  note: "Look here,"'), ['Order, then pay', 'subprocess', 'note: Look here,'], 'no line ends in a comma: a file');
    assert.deepEqual([step('  shape: tool', '  label: Well,', '  note: one'), step('  label: Well,')], [['Well,', 'subprocess', 'note: one'], ['Well,', 'process', '']], 'a comma at the end of one text, none at the others: it belongs to the text');
    assert.deepEqual(step('  shape: tool,', '  label: Order,', '    then pay', '  note: see [1],'), ['Order, then pay', 'subprocess', 'note: see [1]'], 'nor does one entry end where its text goes on in the next line');
    assert.deepEqual(step('  greeting: Dear Ann,', '  code: |', '    price: 12,', '    place: x,'), ['Ask', 'process', 'greeting: Dear Ann\ncode: price: 12,\nplace: x,'], 'the lines of a text that look like entries are none');
    assert.deepEqual(step('  shape: tool', '  instruction: |', '    Begin with the words: "Dear Ann,', '    thank you" and stop after three lines.', '    "Good day', '    to you" is for the end.'), ['Ask', 'subprocess', 'instruction: Begin with the words: "Dear Ann,\nthank you" and stop after three lines.\n"Good day\nto you" is for the end.'], 'a quotation that goes over the end of a line');
    assert.deepEqual(step('  label: Paper,', '  model: large,', '  shape: tool'), ['Paper', 'subprocess', 'model: large'], 'a comma behind every entry but the last');
    assert.deepEqual(step('  greeting: Dear Ann,', '  instruction: Write a letter, then send it'), ['Ask', 'process', 'greeting: Dear Ann\ninstruction: Write a letter, then send it'], 'a comma within a text begins no entry');
    assert.deepEqual([step('  instruction: Ask where to go, when, and how.'), step('  label: Yes, please')], [['Ask', 'process', 'instruction: Ask where to go, when, and how.'], ['Yes, please', 'process', '']], 'one entry on a line of its own is a file as well');
    assert.deepEqual(step('  shape: tool', '  code: |', '    x = 1; print(x);'), ['Ask', 'subprocess', 'code: x = 1; print(x);']);
    assert.deepEqual(step(' shape: tool, instruction: Note: be brief'), ['Ask', 'subprocess', 'shape: tool, instruction: Note: be brief'], 'no YAML: as it stands');
    assert.deepEqual(read('agentflow TB', 'a["Ask"]@{ shape: tool, instruction: Be brief; then stop. }', 'flow f["All"]@{ description: one; two }', 'a --> b; b --> c;', 'end').nodes.map((n) => [n[1], n[3]]),
        [['Ask', 'instruction: Be brief; then stop.'], ['All', 'description: one; two'], ['b', ''], ['c', '']], 'a semicolon in it ends no statement');
    assert.deepEqual(read('flowchart LR', 'A@{ shape:diam, label:"Ready?" }', 'B@{ shape: rect, label: "a, shape:b" }').nodes, [['A', 'Ready?', 'decision', ''], ['B', 'a, shape:b', 'process', '']], 'without a blank after the colon');
    assert.deepEqual(read('flowchart LR', 'A@{ shape: doc, label:"Order [copy]" }', 'B@{ label: Order [copy], shape:doc }', 'C@{', '  shape: doc, label:"Order"', '}', 'D@{', '  label: Order, shape:doc', '}').nodes, [['A', 'Order [copy]', 'document', ''], ['B', 'Order [copy]', 'document', ''], ['C', 'Order', 'document', ''], ['D', 'Order', 'document', '']], 'and with a text that does not go into braces, or on several lines');
    // a quote that is never closed costs its own line only
    const { nodes, links, issues } = read('flowchart TD', 'A@{ shape: rect, label: "Paper }', 'B[Pack] --> C[Send]', 'C --> D[Bill]', 'E@{ shape: doc, label: "Receipt" }', 'D --> E');
    assert.deepEqual([nodes.map((n) => n[1]), links, issues], [['Pack', 'Send', 'Bill', 'Receipt'], ['B>C', 'C>D', 'D>E'], [[2, 'A@{ shape: rect, label: "Paper }']]]);
    for (const text of ['Ready?', '#35; one']) {
        const later = read('flowchart TD', 'A@{ shape: rect, label: "Paper }', `B{"${text}"} --> C["Send"]`, 'A --> B');
        assert.deepEqual([later.nodes.map((n) => [n[1], n[2]]), later.links, later.issues.map(([line]) => line)], [[[text.replace('#35;', '#'), 'decision'], ['Send', 'process'], ['A', 'process']], ['B>C', 'A>B'], [2]], 'the quote of a later step does not close it');
    }
    assert.deepEqual([['A@{ label: "first', '  \\"second\\", and', '  third", shape: doc }'], ['A@{ label: "first', '  second" shape: doc }']].map((lines) => read('flowchart TD', ...lines, 'A --> B').nodes[0]),
        [['A', 'first "second", and third', 'document', ''], ['A', 'first second', 'document', '']], 'one that is closed further down is a text, also when a comma is forgotten behind it');
    // and so do metadata that are never closed
    assert.deepEqual(read('agentflow TB', 'a["Ask"]@{', '  shape: task', '  instruction: |', '    Write a { first.', '}', 'b["Book"]@{', '  shape: tool', '  description: "books the trip"', '}', 'a --> b').nodes.find(([key]) => key === 'b'),
        ['b', 'Book', 'subprocess', 'description: books the trip'], 'what is said of the steps after it stays');
    assert.equal(read('agentflow TB', 'flow f["All"]@{ description: one }', 'a --> b', 'end', 'f@{ model: big }').nodes[0][3], 'description: one\nmodel: big', 'of a flow in two statements');
    assert.deepEqual(read('graph TD; A --> B; B --> C;').links, ['A>B', 'B>C'], 'the diagram may begin on the line of the word');
    // said twice, it adds up; what a line cannot keep is said
    const twice = read('agentflow TB', 'a["Ask"]@{ shape: tool, description: "Looks up" }', 'a@{ model: big }', 'a@{ model: big } --> b', 'a e1@--> b', 'e1@{ condition: "x < 3", label: "again" }', 'e1@{ animate: true }');
    assert.deepEqual([twice.nodes[0][3], twice.issues], ['description: Looks up\nmodel: big', [[6, 'e1@{ condition: "x < 3", label: "again" }']]]);
});

test('PlantUML activities: signals, the way back of a loop, guards in brackets, arrows with a line style only', () => {
    const doc = importFile('a.puml', `@startuml
|Clerk|
start
repeat
  :Fill in the form; <<input>>
  :Send it; <<sendSignal>>
  -[dotted]->
  |Office|
  :Form received; <<acceptEvent>>
  :Check; <<manual>>
  :Wait a day; <<time-event>>
backward:Ask for a correction;
repeat while () is ([incomplete]) not ([complete])
while (more?) is (yes)
  :Next page;
  backward :Turn the page>
endwhile ([no])
:Archived(id)<
stop
@enduml`).document;
    const flows = doc.model.relations.filter((r) => r.kind === 'controlFlow').map((r) => [r.source, r.target, r.guard].map((id) => doc.model.elements.find((e) => e.id === id)?.name || doc.model.elements.find((e) => e.id === id)?.kind || id));
    assert.deepEqual(['sendSignal', 'acceptEvent', 'timeEvent', 'action'].map((kind) => kinds(doc, kind).map((e) => e.name)),
        [['Send it', 'Turn the page'], ['Fill in the form', 'Form received', 'Archived(id)'], ['Wait a day'], ['Check', 'Ask for a correction', 'Next page']]);
    assert.deepEqual(el(doc, 'Check').stereotypes, ['manual'], 'a word that names no symbol stays a stereotype');
    assert.ok(flows.some(([a, b, guard]) => a === 'decision' && b === 'Ask for a correction' && guard === 'incomplete'), 'the loop goes back by its own activity');
    assert.ok(flows.some(([a, b]) => a === 'Ask for a correction' && b === 'merge'));
    assert.ok(flows.some(([a, b]) => a === 'Next page' && b === 'Turn the page') && flows.some(([a, b]) => a === 'Turn the page' && b === 'more?'));
    assert.deepEqual(flows.map(([, , guard]) => guard).filter(Boolean).sort(), ['complete', 'incomplete', 'more? no', 'more? yes'], 'brackets around the whole of a guard are those the diagram writes itself');
    assert.equal(el(doc, 'Ask for a correction').id, doc.model.elements.find((e) => e.name === 'Office').members.find((id) => id === el(doc, 'Ask for a correction').id), 'it is in the lane it was written in');
    const dashes = importFile('a.puml', '@startuml\nstart\n:a;\n-[dashed]->\n:b;\n-[#gray,dotted]-> late;\n:c;\nstop\n@enduml').document.diagrams[0].edges.map((v) => v.style?.dash?.join(' ') || '');
    assert.deepEqual(dashes, ['', '6 4', '2 3', ''], 'a line that is written dashed is drawn dashed');
    assert.equal(plain('&#60;&#60;create&#62;&#62; #9829;'), '<<create>> \u2665');
});

test('PlantUML activities: the text of a way back over several lines, a loop that begins with an activity', () => {
    const read = (...lines) => {
        const [{ ir, issues }] = parsePlantUml(['@startuml', ...lines, '@enduml'].join('\n'));
        const nameOf = new Map(ir.nodes.map((n) => [n.key, n.props.name ?? n.kinds[0]]));
        return [ir.links.map((l) => `${nameOf.get(l.from)} > ${nameOf.get(l.to)}${l.label ? ` [${l.label}]` : ''}`), issues.map((i) => [i.line, i.detail])];
    };
    const loop = (...back) => read('start', 'repeat', ':read;', ...back, 'repeat while (more?) is (yes)', 'stop');
    const around = (text) => [['initial > merge', 'merge > read', 'read > more?', `more? > ${text} [yes]`, `${text} > merge`, 'more? > activityFinal'], []];
    assert.deepEqual(loop('backward:go back;'), around('go back'));
    assert.deepEqual(loop('backward:go back', 'and try again;'), around('go back and try again'));
    assert.deepEqual(loop('backward:go back'), around('go back'), 'it ends with the loop at the latest');
    const begins = [['initial > read data', 'read data > write', 'write > more? [then]', 'more? > read data [yes]', 'more? > activityFinal [no]'], []];
    assert.deepEqual(read('start', 'repeat :read data;', ':write;', '-> then;', 'repeat while (more?) is (yes) not (no)', 'stop'), begins, 'the loop goes back to that activity');
    assert.deepEqual(read('start', 'repeat :read', 'data;', ':write;', '-> then;', 'repeat while (more?) is (yes) not (no)', 'stop'), begins);
    assert.deepEqual(read(':a;', ':b', 'c')[1], [[3, 'b']], 'a text that never ends is reported');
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

test('a diagram that cannot stay is taken back alone: the others of the file are imported', () => {
    const doc = createEmptyDocument({ name: 'Mine' });
    const seen = [];
    const source = ['```mermaid', 'flowchart TD', 'A --> B', '```', '```mermaid', 'pie', '"x" : 1', '```', '```plantuml', '@startuml', 'class C', 'class D', 'C --> D', '@enduml', '```'].join('\n');
    const check = (added) => {
        seen.push([added.diagrams.map((diagram) => diagram.type), added.model.elements.length, added.model.relations.length, validateDocument(added, { schema, rules }).valid]);
        if (added.diagrams[0].type === 'pie') throw new Error('not this one');
    };
    const { diagrams, skipped } = importDiagramText(doc, source, { rules, defaults, notation, measurer, path: 'notes.md', check });
    assert.deepEqual(seen, [[['flowchart'], 2, 1, true], [['pie'], 1, 0, true], [['class'], 2, 1, true]], 'each is looked at as a document of its own');
    assert.deepEqual([diagrams.map((diagram) => diagram.type), skipped], [['flowchart', 'class'], [{ source: 'mermaid', name: 'notes', reason: 'failed', detail: 'Error: not this one', line: 6 }]]);
    assert.deepEqual([doc.diagrams.length, doc.model.elements.length, validateDocument(doc, { schema, rules }).valid], [3, 4, true]);
    const tables = importDiagramText(doc, 'CREATE TABLE t (id int);', { rules, defaults, notation, measurer, path: 't.sql', check: () => { throw new Error('nor this'); } });
    assert.deepEqual([tables.diagrams, tables.skipped[0].reason, doc.diagrams.length], [[], 'failed', 3]);
});

test('a reference that names a lifeline twice covers it once', () => {
    const [made] = [importFile('a.puml', 'A -> B : go\nref over A, B, A : elsewhere')];
    const use = made.document.model.elements.find((e) => e.kind === 'interactionUse');
    assert.deepEqual([made.status, use.covered.length, use.name], ['ok', 2, 'elsewhere']);
    assert.ok(validateDocument(made.document, { schema, rules }).valid);
});

test('no text is too long for the document: names and texts are cut to what it may hold', () => {
    const [name, words] = ['x'.repeat(600), 'word '.repeat(1000).trim()];
    for (const file of readdirSync(dir)) {
        const source = text(file);
        const found = [...source.matchAll(/[\p{L}\p{N}_#]+/gu)];
        const step = Math.max(1, Math.floor(found.length / 24));
        for (let i = 0; i < found.length; i += step) {
            for (const by of [name, words]) {
                const result = importFile(file, source.slice(0, found[i].index) + by + source.slice(found[i].index + found[i][0].length));
                assert.ok(result.status === 'ok' || result.status === 'nothing', `${file}, "${found[i][0]}" as ${by.slice(0, 9)}…: ${result.error || result.status}`);
            }
        }
    }
    const [{ ir }] = parseMermaid(`usecase\n${name} --> B`);
    assert.deepEqual([ir.links[0].from.length, ir.nodes[0].props.name.length], [600, 512], 'the lines still find a thing with a long id');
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
    const folder = path.join(root, 'src/frontend/uml/import');
    const sources = readdirSync(folder).map((name) => readFileSync(path.join(folder, name), 'utf8')).join('\n');
    const codes = new Set([...sources.matchAll(/(?:issues\.(?:add|count)|issue)\('([a-z-]+)'/g)].map((m) => m[1]));
    for (const code of ['refused', 'contain-refused']) codes.add(code);
    for (const code of codes) keys.add(`umlStudio.import.${['unsupported', 'empty', 'unrecognised'].includes(code) ? 'skipped' : 'issue'}.${code}`);
    for (const key of ['import.summary', 'import.row', 'import.done', 'import.nothing', 'import.clean', 'import.more', 'import.title']) keys.add(`umlStudio.${key}`);
    assert.ok(codes.size >= 9 && keys.size >= 20, `${codes.size} codes, ${keys.size} keys`);
    for (const lang of ['zh-TW', 'en']) assert.deepEqual([...keys].filter((key) => typeof lookup(lang, key) !== 'string'), [], `${lang}: missing strings`);
});
