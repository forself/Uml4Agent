// ER diagram ⇄ SQL DDL: reading CREATE TABLE / ALTER TABLE in the common dialects, writing an ER model as tables,
// which columns carry a relationship, and the rule that keeps a round trip from changing anything.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
    tokenizeSql, parseSql, tablesFromModel, resolveForeignKeys, emitSql, createDialect, dialectIds, quoteName, importSql, isSqlPath,
} from '../../src/frontend/uml/sql/index.js';
import { createEmptyDocument, cloneJson } from '../../src/frontend/uml/model/document.js';
import { addDiagram, addElement, addRelation, updateItem } from '../../src/frontend/uml/model/edit.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { importDiagramText, importFormatOf } from '../../src/frontend/uml/import/index.js';
import { layoutDiagram } from '../../src/frontend/uml/layout/layout.js';
import { fieldNamesFor, readValues, buildPatches } from '../../src/frontend/studio/form-codec.js';
import { parseColumn, columnToText, parseKeyPairs, keyPairsToText } from '../../src/frontend/uml/render/text-parse.js';
import { root, readJson, sample, schema, rules, defaults, notation, measurer } from './helpers.mjs';

const dialects = readJson('src/frontend/uml/sql/sql-dialects.json');
const forms = readJson('src/frontend/studio/uml-element-forms.json');
const fixture = (name) => readFileSync(path.join(root, 'tests', 'fixtures', 'sql', name), 'utf8');
const tables = { rules, defaults, notation };
const errorsOf = (doc) => validateDocument(doc, { schema, rules }).issues.filter((i) => i.severity === 'error').map((i) => `${i.path} ${i.message}`);
const dialect = (id) => createDialect(dialects, id);
const sqlOf = (doc, id = 'ansi', options = {}) => emitSql(tablesFromModel(doc, options), dialect(id), { title: doc.meta?.name || '' });

/** Text golden: compare, or write on first run / when UPDATE_GOLDEN=1. */
function goldenText(name, actual) {
    const dir = path.join(root, 'tests', 'golden', 'sql');
    const file = path.join(dir, name);
    if (!existsSync(file) || process.env.UPDATE_GOLDEN === '1') { mkdirSync(dir, { recursive: true }); writeFileSync(file, actual); return; }
    assert.equal(actual, readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), `${name} (UPDATE_GOLDEN=1 to accept)`);
}

/** A small ER document: entities by name with their attribute lines, relationships as [source, target, props]. */
function erDoc(entities, relationships = []) {
    const doc = createEmptyDocument({ name: 'T' });
    const { id } = addDiagram(doc, 'er', { rules, defaults });
    const ids = {};
    Object.entries(entities).forEach(([name, lines], i) => {
        ids[name] = addElement(doc, id, 'entity', { ...tables, x: 60 + i * 240, y: 80, props: { name, attributes: lines.map(parseColumn) } }).id;
    });
    const made = relationships.map(([from, to, props]) => addRelation(doc, id, 'relationship', ids[from], ids[to], { rules, defaults, props }).id);
    return { doc, id, ids, relations: made };
}
const structure = (parsed) => parsed.tables.map((t) => ({
    name: t.name, columns: t.columns.map((c) => `${c.name}:${c.type || ''}${c.notNull ? ' NN' : ''}${c.default !== undefined && c.default !== null ? ` = ${c.default}` : ''}`),
    pk: t.primaryKey, uniques: t.uniques, fks: t.foreignKeys.map((k) => `(${k.columns})->${k.refTable}(${k.refColumns})`).sort(),
})).sort((a, b) => a.name.localeCompare(b.name));

test('SQL text is split into names, strings, comments and statements the way the dialects write them', () => {
    const kinds = (text) => tokenizeSql(text).map((token) => `${token.t}:${token.v}`);
    assert.deepEqual(kinds('a "b c" `d``e` [f g] \'it\'\'s\' 1.5e3 x[] y[3]'),
        ['word:a', 'ident:b c', 'ident:d`e', 'ident:f g', "string:'it''s'", 'number:1.5e3', 'word:x', 'punct:[', 'punct:]', 'word:y', 'punct:[', 'number:3', 'punct:]']);
    assert.deepEqual(kinds('a -- one\nb # two\nc /* three\nlines */ d'), ['word:a', 'word:b', 'word:c', 'word:d']);
    assert.deepEqual(tokenizeSql('a\n/* x\n y */\nb').map((token) => token.line), [1, 4], 'lines are counted through comments');
    assert.equal(kinds('select $tag$ a; b $tag$ , $$ c; $$')[1], 'string:$tag$ a; b $tag$', 'dollar-quoted text is one string');
    // a semicolon inside a string or a function body ends nothing; GO on a line of its own does
    const parsed = parseSql("CREATE TABLE a (x text DEFAULT 'p; q');\nCREATE FUNCTION f() RETURNS int AS $$ BEGIN; END; $$;\nCREATE TABLE b (y int)\nGO\nCREATE TABLE c (z int)");
    assert.deepEqual([parsed.tables.map((t) => t.name), parsed.tables[0].columns[0].default, parsed.issues.map((i) => i.detail)], [['a', 'b', 'c'], "'p; q'", ['CREATE FUNCTION']]);
    assert.deepEqual(parseSql(''), { tables: [], issues: [] });
    assert.deepEqual(parseSql(null), { tables: [], issues: [] });
});

test('CREATE TABLE and ALTER TABLE … ADD are read in PostgreSQL, MySQL and SQL Server flavour', () => {
    const clinic = parseSql(fixture('clinic.sql'));
    assert.deepEqual(clinic.tables.map((t) => [t.name, t.line, t.columns.length, t.primaryKey.join('+')]),
        [['department', 4, 3, 'code'], ['doctor', 12, 6, 'id'], ['patient', 23, 4, 'id'], ['insurance_record', 32, 4, ''], ['appointment', 38, 5, 'doctor_id+slot'], ['prescription_line', 48, 4, 'doctor_id+slot+line_no'], ['referral', 78, 2, 'id']]);
    const table = (parsed, name) => parsed.tables.find((t) => t.name === name);
    const column = (parsed, t, c) => table(parsed, t).columns.find((col) => col.name === c);
    // types as written, with their arguments; what follows the type is not part of it
    assert.deepEqual(table(clinic, 'doctor').columns.map((c) => c.type), ['integer', 'char(4)', 'character varying(120)', 'integer', 'timestamp with time zone', 'numeric(10, 2)']);
    assert.deepEqual([column(clinic, 'patient', 'tags').type, column(clinic, 'patient', 'tags').default, column(clinic, 'patient', 'full name').notNull], ['text[]', "'{}'::text[]", true]);
    assert.deepEqual([column(clinic, 'doctor', 'hired_at').default, column(clinic, 'doctor', 'fee').default, column(clinic, 'appointment', 'note').default, column(clinic, 'department', 'opened_on').default],
        ['now()', '0.00', "'none; see chart'", 'CURRENT_DATE']);
    assert.deepEqual([column(clinic, 'doctor', 'supervisor_id').notNull, column(clinic, 'doctor', 'full_name').notNull], [undefined, true]);
    // keys: on the column, as a constraint of the table, added later; a schema in front of a name is dropped
    assert.deepEqual(table(clinic, 'department').uniques, [['name']]);
    assert.deepEqual(table(clinic, 'appointment').uniques, [['slot', 'room']]);
    assert.deepEqual(table(clinic, 'doctor').foreignKeys.map((k) => [k.columns, k.refTable, k.refColumns]), [[['department_code'], 'department', ['code']], [['supervisor_id'], 'doctor', ['id']]]);
    assert.deepEqual(table(clinic, 'appointment').foreignKeys.map((k) => [k.columns, k.refTable, k.refColumns]), [[['doctor_id'], 'doctor', ['id']], [['patient_id'], 'patient', []]]);
    assert.deepEqual(table(clinic, 'prescription_line').foreignKeys[0].columns, ['doctor_id', 'slot']);
    assert.deepEqual([table(clinic, 'insurance_record').columns.map((c) => c.name), table(clinic, 'insurance_record').foreignKeys.length], [['patient_id', 'insurer', 'valid_until', 'policy_no'], 1], 'ADD COLUMN, ADD FOREIGN KEY');
    // everything else is counted per kind with the line of its first occurrence — or said to be unsupported / missing
    assert.deepEqual(clinic.issues.map((i) => [i.line, i.code, i.detail]), [
        [2, 'ignored', 'SET'], [13, 'ignored', 'AUTO_INCREMENT / IDENTITY'], [14, 'ignored', 'ON DELETE / ON UPDATE ×2'], [18, 'ignored', 'CHECK'], [62, 'ignored', 'ALTER TABLE … OWNER'],
        [64, 'ignored', 'CREATE INDEX'], [65, 'ignored', 'CREATE VIEW'], [66, 'ignored', 'INSERT INTO ×2'], [69, 'ignored', 'CREATE FUNCTION'],
        [76, 'unsupported', 'CREATE TABLE visit_log … AS'], [77, 'missing-table', 'missing_table'],
    ]);

    const depot = parseSql(fixture('depot-mysql.sql'));
    assert.deepEqual(structure(depot), [
        { name: 'depot', columns: ['id:int unsigned NN', 'city name:varchar(60) NN', 'opened:datetime = CURRENT_TIMESTAMP'], pk: ['id'], uniques: [['city name']], fks: [] },
        { name: 'driver', columns: ['id:INT NN', 'name:VARCHAR(80) NN'], pk: ['id'], uniques: [], fks: [] },
        { name: 'driver_tram', columns: ['driver_id:INT NN', 'tram_plate:VARCHAR(12) NN', 'since:DATE'], pk: ['driver_id', 'tram_plate'], uniques: [], fks: ['(driver_id)->driver(id)', '(tram_plate)->tram(plate)'] },
        { name: 'tram', columns: ['plate:varchar(12) NN', 'depot_id:int unsigned NN', 'seats:smallint = 40', 'order:int'], pk: ['plate'], uniques: [], fks: ['(depot_id)->depot(id)'] },
    ]);
    assert.deepEqual(depot.issues.map((i) => i.detail), ['DROP TABLE', 'AUTO_INCREMENT / IDENTITY', 'ON DELETE / ON UPDATE ×2', 'INDEX']);

    const archive = parseSql(fixture('archive-sqlserver.sql'));
    assert.deepEqual(structure(archive), [
        { name: 'Folder', columns: ['Id:uniqueidentifier NN = (newid())', 'ShelfId:int', 'Title:nvarchar(max) NN', 'FiledAt:datetime2(7) NN = (getdate())'], pk: ['Id'], uniques: [], fks: ['(ShelfId)->Shelf(Id)'] },
        { name: 'Shelf', columns: ['Id:int NN', 'Label:nvarchar(40) NN', 'Floor:tinyint'], pk: ['Id'], uniques: [], fks: [] },
    ], 'WITH CHECK ADD CONSTRAINT … FOREIGN KEY is read; GO ends a statement');

    // a key that names a column the table does not have is reported and not kept; a table defined twice counts once
    const odd = parseSql('CREATE TABLE t (a int, PRIMARY KEY (b), FOREIGN KEY (c) REFERENCES u (id), UNIQUE (a));\nCREATE TABLE T (z int);\nCREATE TABLE u (id int, id text);');
    assert.deepEqual([odd.tables.map((t) => t.name), odd.tables[0].primaryKey, odd.tables[0].foreignKeys, odd.tables[0].uniques, odd.tables[1].columns.length], [['t', 'u'], [], [], [['a']], 1]);
    assert.deepEqual(odd.issues.map((i) => [i.code, i.detail]), [['missing-column', 't: PRIMARY KEY (b)'], ['missing-column', 't: FOREIGN KEY (c)'], ['duplicate', 'T'], ['duplicate', 'u.id']]);
});

test('an ER model is written as CREATE TABLE statements; the dialects differ in quoting and in the default type', () => {
    const doc = sample('er-diagram');
    for (const id of dialectIds(dialects)) {
        const out = sqlOf(doc, id);
        assert.deepEqual([out.tables, out.issues], [6, []], id);
        goldenText(`er-diagram.${id}.sql`, out.text);
        // what is written can be read again, and says the same
        assert.deepEqual(structure(parseSql(out.text)), structure(parseSql(sqlOf(doc, 'ansi').text)), `${id}: reads back as the same tables`);
    }
    const text = sqlOf(doc, 'postgresql').text;
    assert.ok(text.startsWith('-- Library lending — ER\n-- PostgreSQL\n\nCREATE TABLE Branch (\n    id int NOT NULL,\n    name varchar(80) NOT NULL,\n    city varchar(60),\n    PRIMARY KEY (id),\n    UNIQUE (name)\n);\n'), text.slice(0, 220));
    // parents come before the tables that refer to them
    const order = [...text.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]);
    for (const [child, parent] of [['Member', 'Branch'], ['Copy', 'Title'], ['Loan', 'Member'], ['LoanItem', 'Loan'], ['LoanItem', 'Copy']]) assert.ok(order.indexOf(parent) < order.indexOf(child), `${parent} before ${child}`);
    // a key column: NOT NULL when the child must have exactly one parent (Loan.memberId), nullable when it may have none (Member.homeBranchId)
    assert.ok(/\n {4}memberId int NOT NULL,/.test(text) && /\n {4}homeBranchId int,/.test(text) && text.includes('takenOn date DEFAULT CURRENT_DATE NOT NULL'));
    assert.ok(text.includes('PRIMARY KEY (loanId, lineNo)') && text.includes('CONSTRAINT fk_LoanItem_loanId FOREIGN KEY (loanId) REFERENCES Loan (id)'));
    // one entity: just its table
    const one = emitSql(tablesFromModel(doc), dialect('ansi'), { only: 'e_title' });
    assert.deepEqual([one.tables, one.text], [1, 'CREATE TABLE Title (\n    isbn char(13) NOT NULL,\n    name varchar(200) NOT NULL,\n    author varchar(120),\n    PRIMARY KEY (isbn)\n);\n']);
    // the scope of a diagram: only the entities it shows, and the relationships between them
    const partial = cloneJson(doc);
    partial.diagrams[0].nodes = partial.diagrams[0].nodes.filter((view) => !['e_loan', 'e_item'].includes(view.ref));
    const scoped = sqlOf(partial, 'ansi', { scope: 'diagram', diagramId: 'd_er' });
    assert.deepEqual([scoped.tables, scoped.text.includes('Loan'), sqlOf(partial, 'ansi').tables], [4, false, 6]);

    // names are quoted only where they have to be, each dialect its own way
    assert.deepEqual(['ansi', 'mysql', 'sqlserver'].map((id) => ['plain_name', 'two words', 'order', 'Order', 'a"b', 'a]b', '9lives'].map((name) => quoteName(name, dialect(id)))), [
        ['plain_name', '"two words"', '"order"', '"Order"', '"a""b"', '"a]b"', '"9lives"'],
        ['plain_name', '`two words`', '`order`', '`Order`', '`a"b`', '`a]b`', '`9lives`'],
        ['plain_name', '[two words]', '[order]', '[Order]', '[a"b]', '[a]]b]', '[9lives]'],
    ]);
    assert.equal(createDialect(dialects, 'nope').id, dialects.default, 'an unknown dialect is the default one');
    assert.deepEqual([isSqlPath(dialects, 'a/B.SQL'), isSqlPath(dialects, 'x.ddl'), isSqlPath(dialects, 'x.java')], [true, true, false]);
    // an attribute without a type gets the dialect's default type, and the script says so
    const { doc: untyped } = erDoc({ Tag: ['PK id : int', 'label'] });
    const lite = sqlOf(untyped, 'sqlite');
    assert.ok(lite.text.includes('    label TEXT\n') || lite.text.includes('    label TEXT,'), lite.text);
    assert.ok(lite.text.includes('-- no type given for Tag.label: TEXT written') && lite.issues.some((i) => i.code === 'no-type'));
});

test('the columns that carry a relationship are found by name, or said outright', () => {
    const keys = (doc) => doc.model.relations.filter((r) => r.kind === 'relationship').map((r) => resolveForeignKeys(doc).get(r.id)).map((k) => (k.unresolved ? `? ${k.unresolved}` : k.manyToMany ? 'many-to-many' : `${k.pairs.map((p) => `${p.column}->${p.references}`).join(',')}${k.explicit ? ' (said)' : ''}${k.added ? ' (added)' : ''}`));
    const many = { sourceCardinality: 'one', targetCardinality: 'zeroOrMany' };
    // <Entity><key>, the key's own name, a name that ends in one of them — the most telling name wins whatever the order
    const a = erDoc({ User: ['PK id : int'], Post: ['PK id : int', 'FK createdByUserId : int', 'FK userId : int'], Title: ['PK isbn : char(13)'], Copy: ['PK id : int', 'FK isbn : char(13)'] },
        [['User', 'Post', { ...many, name: 'created' }], ['User', 'Post', { ...many, name: 'owns' }], ['Title', 'Copy', many]]);
    assert.deepEqual(keys(a.doc), ['userId->id', 'createdByUserId->id', 'isbn->isbn'], 'the first relationship takes the plainest name, the next one what is left');
    // the "many" end holds the key, whichever way the line was drawn; a key of several columns is found column by column
    const b = erDoc({ Line: ['PK,FK orderId : int', 'PK lineNo : int'], Order: ['PK id : int'], Note: ['PK id : int', 'FK lineOrderId : int', 'FK lineLineNo : int'] },
        [['Line', 'Order', { sourceCardinality: 'zeroOrMany', targetCardinality: 'one' }], ['Line', 'Note', many]]);
    assert.deepEqual([keys(b.doc), resolveForeignKeys(b.doc).get(b.relations[0]).child === b.ids.Line], [['orderId->id', 'lineOrderId->orderId,lineLineNo->lineNo'], true]);
    // an entity that refers to itself: a marked column that ends in the key's name; two such relationships take two columns
    const c = erDoc({ Employee: ['PK id : int', 'FK managerId : int', 'FK mentorId : int', 'name : text'] }, [['Employee', 'Employee', { sourceCardinality: 'zeroOrOne', targetCardinality: 'zeroOrMany' }], ['Employee', 'Employee', { sourceCardinality: 'zeroOrOne', targetCardinality: 'zeroOrMany' }]]);
    assert.deepEqual(keys(c.doc), ['managerId->id', 'mentorId->id']);
    // one to one: either end may hold the key — the one that has a fitting column does
    const d = erDoc({ Person: ['PK id : int'], Passport: ['PK number : text', 'FK personId : int'] }, [['Passport', 'Person', { sourceCardinality: 'zeroOrOne', targetCardinality: 'one' }]]);
    assert.deepEqual([keys(d.doc), resolveForeignKeys(d.doc).get(d.relations[0]).child === d.ids.Passport], [['personId->id'], true]);
    // where names do not tell, the relationship says its columns; a name that does not exist is reported
    const e = erDoc({ Airport: ['PK code : char(3)'], Flight: ['PK no : text', 'FK origin : char(3)', 'FK destination : char(3)'] }, [['Airport', 'Flight', many], ['Airport', 'Flight', many]]);
    assert.deepEqual(keys(e.doc), ['? no-foreign-key', '? no-foreign-key']);
    updateItem(e.doc, e.relations[0], { foreignKey: [{ column: 'origin', references: 'code' }] });
    updateItem(e.doc, e.relations[1], { foreignKey: [{ column: 'destination', references: 'code' }] });
    assert.deepEqual([keys(e.doc), errorsOf(e.doc)], [['origin->code (said)', 'destination->code (said)'], []]);
    updateItem(e.doc, e.relations[1], { foreignKey: [{ column: 'nowhere', references: 'code' }] });
    assert.deepEqual(keys(e.doc)[1], '? bad-foreign-key');
    const sql = sqlOf(e.doc);
    assert.ok(sql.text.includes('FOREIGN KEY (origin) REFERENCES Airport (code)') && /-- not written: \(Airport – Flight\): its foreign key names a column that does not exist/.test(sql.text), sql.text);
    // no primary key to refer to: said, not invented. No column at all in the child: the relationship brings the
    // key of the parent under the parent's name — and says that it did
    const f = erDoc({ Thing: ['name : text'], Part: ['PK id : int'], Bolt: ['PK id : int'] }, [['Thing', 'Part', many], ['Part', 'Bolt', many]]);
    const brought = sqlOf(f.doc);
    assert.deepEqual([keys(f.doc), brought.issues.map((i) => i.code), brought.unwritten], [['? no-primary-key', 'Part_id->id (added)'], ['no-primary-key', 'key-added'], 1]);
    assert.ok(brought.text.includes('CREATE TABLE Bolt (\n    id int NOT NULL,\n    Part_id int NOT NULL,\n    PRIMARY KEY (id),\n    CONSTRAINT fk_Bolt_Part_id FOREIGN KEY (Part_id) REFERENCES Part (id)\n);') && brought.text.includes('-- column added: Bolt.Part_id for (Part – Bolt)'), brought.text);

    // many to many: a table of its own, made of the keys of both entities
    const g = erDoc({ Student: ['PK id : int'], Course: ['PK code : char(6)', 'PK term : int'] }, [['Student', 'Course', { sourceCardinality: 'zeroOrMany', targetCardinality: 'oneOrMany', name: 'takes' }]]);
    const junction = sqlOf(g.doc);
    assert.ok(junction.text.includes('-- many-to-many: takes\nCREATE TABLE Student_Course (\n    Student_id int NOT NULL,\n    Course_code char(6) NOT NULL,\n    Course_term int NOT NULL,\n    PRIMARY KEY (Student_id, Course_code, Course_term),'), junction.text);
    assert.ok(junction.text.includes('FOREIGN KEY (Course_code, Course_term) REFERENCES Course (code, term)') && junction.tables === 3);

    // two tables that refer to each other: one key is added afterwards — where the dialect can; SQLite keeps it inline
    const h = erDoc({ Team: ['PK id : int', 'FK captainPlayerId : int'], Player: ['PK id : int', 'FK teamId : int'] },
        [['Team', 'Player', many], ['Player', 'Team', { sourceCardinality: 'zeroOrOne', targetCardinality: 'zeroOrOne', foreignKey: [{ column: 'captainPlayerId', references: 'id' }] }]]);
    const cycle = sqlOf(h.doc, 'postgresql').text;
    assert.ok(/\);\n\nALTER TABLE Team ADD CONSTRAINT fk_Team_captainPlayerId FOREIGN KEY \(captainPlayerId\) REFERENCES Player \(id\);\n$/.test(cycle), cycle);
    assert.ok(!sqlOf(h.doc, 'sqlite').text.includes('ALTER TABLE') && sqlOf(h.doc, 'sqlite').text.includes('    CONSTRAINT fk_Team_captainPlayerId FOREIGN KEY (captainPlayerId) REFERENCES Player (id)\n'));
    assert.deepEqual(structure(parseSql(cycle)), structure(parseSql(sqlOf(h.doc, 'sqlite').text)), 'both read back as the same tables');
});

test('tables read from SQL become entities and relationships: cardinalities, identifying keys, weak entities', () => {
    const doc = createEmptyDocument({ name: 'Clinic' });
    const parsed = parseSql(fixture('clinic.sql'));
    const result = importSql(doc, null, parsed, { ...tables, name: 'clinic' });
    assert.deepEqual([result.createdDiagram, result.wasEmpty, result.created.length, result.relations.created.length, result.tables, result.changed], [true, true, 7, 6, 7, true]);
    assert.deepEqual(errorsOf(doc), []);
    assert.deepEqual(result.issues.map((i) => [i.code, i.detail]), [['composite-unique', 'appointment (slot, room)'], ['missing-table', 'referral → partner_clinic']]);
    const el = (name) => doc.model.elements.find((e) => e.name === name);
    const rel = (from, to) => doc.model.relations.find((r) => r.source === el(from).id && r.target === el(to).id);
    const ends = (r) => [r.sourceCardinality, r.targetCardinality, r.isIdentifying === false ? 'dashed' : 'solid'];
    assert.deepEqual(el('doctor').attributes, [
        { name: 'id', type: 'integer', keys: ['PK'] }, { name: 'department_code', type: 'char(4)', keys: ['FK'], isRequired: true },
        { name: 'full_name', type: 'character varying(120)', isRequired: true }, { name: 'supervisor_id', type: 'integer', keys: ['FK'] },
        { name: 'hired_at', type: 'timestamp with time zone', default: 'now()', isRequired: true }, { name: 'fee', type: 'numeric(10, 2)', default: '0.00' },
    ]);
    assert.deepEqual(el('department').attributes[1], { name: 'name', type: 'varchar(80)', keys: ['UK'], isRequired: true });
    // parent → child; the parent end is "exactly one" when the key is NOT NULL, the child end "zero or one" when the key is unique
    assert.deepEqual(ends(rel('department', 'doctor')), ['one', 'zeroOrMany', 'dashed']);
    assert.deepEqual(ends(rel('doctor', 'doctor')), ['zeroOrOne', 'zeroOrMany', 'dashed'], 'a table that refers to itself');
    assert.deepEqual(ends(rel('patient', 'appointment')), ['zeroOrOne', 'zeroOrMany', 'dashed'], 'REFERENCES without columns = the primary key');
    assert.deepEqual(ends(rel('patient', 'insurance_record')), ['one', 'zeroOrOne', 'dashed']);
    // a key that is part of the primary key identifies: solid line, and the child is a weak entity
    assert.deepEqual([ends(rel('doctor', 'appointment')), ends(rel('appointment', 'prescription_line'))], [['one', 'zeroOrMany', 'solid'], ['one', 'zeroOrMany', 'solid']]);
    assert.deepEqual(doc.model.elements.filter((e) => e.isWeak).map((e) => e.name).sort(), ['appointment', 'prescription_line']);
    // the columns are written into the relationship only where the names would not tell
    assert.deepEqual(doc.model.relations.filter((r) => r.foreignKey).map((r) => [el('doctor').id === r.source ? 'doctor' : '', r.foreignKey]), [], JSON.stringify(doc.model.relations.filter((r) => r.foreignKey)));
    assert.deepEqual([...resolveForeignKeys(doc).values()].filter((k) => !k.pairs).length, 0);
    // … and the model is written back as the same tables
    const back = parseSql(sqlOf(doc, 'postgresql').text);
    const original = structure(parsed).map((t) => ({ ...t, fks: t.fks.filter((k) => !k.includes('partner_clinic')).map((k) => k.replace('->patient()', '->patient(id)')), uniques: t.uniques.filter((u) => u.length === 1) }));
    assert.deepEqual(structure(back).map((t) => ({ ...t, columns: t.columns.map((c) => c.replace(/^(\w+:[^=]*?) NN( = .*)?$/, '$1 NN$2')) })),
        original.map((t) => ({ ...t, columns: t.columns.map((c) => (t.pk.includes(c.split(':')[0]) && !c.includes(' NN') ? c.replace(/^([^=]*?)( = .*)?$/, '$1 NN$2') : c)) })));

    // names that need quoting, a many-to-many table, uppercase types
    const depot = createEmptyDocument({ name: 'Depot' });
    importSql(depot, null, parseSql(fixture('depot-mysql.sql')), tables);
    assert.deepEqual(errorsOf(depot), []);
    const text = sqlOf(depot, 'mysql').text;
    assert.ok(text.includes('CREATE TABLE depot (\n    id int unsigned NOT NULL,\n    `city name` varchar(60) NOT NULL,') && text.includes('    `order` int,') && text.includes('UNIQUE (`city name`)'), text);
    assert.deepEqual(structure(parseSql(text)), structure(parseSql(fixture('depot-mysql.sql'))));
    assert.deepEqual(depot.model.elements.find((e) => e.name === 'driver_tram').isWeak, true, 'a table between two tables is identified through both');

    // where two keys go to the same table and the names do not tell them apart, the relationships say their columns
    const flights = createEmptyDocument({ name: 'F' });
    importSql(flights, null, parseSql('CREATE TABLE airport (code char(3) PRIMARY KEY);\nCREATE TABLE flight (no text PRIMARY KEY, origin char(3) NOT NULL REFERENCES airport (code), destination char(3) REFERENCES airport (code));'), tables);
    assert.deepEqual(flights.model.relations.map((r) => [r.foreignKey, r.sourceCardinality]), [[[{ column: 'origin', references: 'code' }], 'one'], [[{ column: 'destination', references: 'code' }], 'zeroOrOne']]);
    assert.deepEqual(errorsOf(flights), []);
    assert.deepEqual(structure(parseSql(sqlOf(flights).text))[1].fks, ['(destination)->airport(code)', '(origin)->airport(code)']);
});

test('reading back what was written changes nothing; a changed script changes just what it changed', () => {
    const doc = sample('er-diagram');
    const before = JSON.stringify(doc);
    for (const id of dialectIds(dialects)) {
        const again = importSql(doc, 'd_er', parseSql(sqlOf(doc, id).text), tables);
        assert.deepEqual([id, again.changed, again.created, again.updated, again.relations, again.issues], [id, false, [], [], { created: [], updated: [] }, []]);
        assert.equal(JSON.stringify(doc), before, `${id}: the document is untouched`);
    }
    // … so "one or many" (which SQL cannot say), relationship names, positions and the weak entity all stay as they were

    // the script changes: a column added, one made optional, one retyped, a new table with a key to an old one
    const changed = sqlOf(doc, 'postgresql').text
        .replace('    city varchar(60),', '    city varchar(60),\n    phone varchar(20) NOT NULL,')
        .replace('    memberId int NOT NULL,', '    memberId int,')
        .replace('shelf varchar(20)', 'shelf char(8)')
        .concat('\nCREATE TABLE Fine (\n    id int PRIMARY KEY,\n    loanId int NOT NULL REFERENCES Loan (id),\n    amount numeric(8, 2) NOT NULL DEFAULT 0\n);\n');
    const merged = importSql(doc, 'd_er', parseSql(changed), tables);
    const el = (name) => doc.model.elements.find((e) => e.name === name);
    assert.deepEqual([merged.createdDiagram, merged.created.length, merged.updated.sort(), merged.relations.created.length, merged.relations.updated], [false, 1, ['e_branch', 'e_copy'], 1, ['r_takes']]);
    assert.deepEqual(errorsOf(doc), []);
    assert.deepEqual(el('Branch').attributes.map((a) => columnToText(a)), ['PK id : int', 'UK name : varchar(80) not null', 'city : varchar(60)', 'phone : varchar(20) not null']);
    assert.deepEqual(el('Copy').attributes[3], { name: 'shelf', type: 'char(8)' });
    const takes = doc.model.relations.find((r) => r.id === 'r_takes');
    assert.deepEqual([takes.sourceCardinality, takes.targetCardinality, takes.name, takes.isIdentifying], ['zeroOrOne', 'zeroOrMany', 'takes', false], 'the key became optional: the parent end follows, the rest stays');
    const fine = doc.model.relations.find((r) => r.target === el('Fine').id);
    assert.deepEqual([fine.source, fine.sourceCardinality, fine.targetCardinality, fine.isIdentifying], ['e_loan', 'one', 'zeroOrMany', false]);
    assert.ok(doc.diagrams[0].nodes.some((view) => view.ref === el('Fine').id) && doc.diagrams[0].edges.some((view) => view.ref === fine.id), 'what is new is drawn in the diagram');
    // what the script does not mention is left alone: nothing is removed
    const fewer = importSql(doc, 'd_er', parseSql('CREATE TABLE Title (isbn char(13) PRIMARY KEY, name varchar(200) NOT NULL, author varchar(120));'), tables);
    assert.deepEqual([fewer.changed, doc.model.elements.filter((e) => e.kind === 'entity').length], [false, 7]);
    // `lists` still says "one or many", and LoanItem is still weak
    assert.deepEqual([doc.model.relations.find((r) => r.id === 'r_lists').targetCardinality, el('LoanItem').isWeak], ['oneOrMany', true]);

    // into a document without an ER diagram, or from a UML diagram: a new ER diagram; an entity of the same name elsewhere is reused
    const other = sample('class-diagram');
    const count = other.diagrams.length;
    const added = importSql(other, 'd_domain', parseSql('CREATE TABLE Thing (id int PRIMARY KEY);'), { ...tables, name: 'things' });
    assert.deepEqual([added.createdDiagram, other.diagrams.length, other.diagrams[count].type, other.diagrams[count].name, errorsOf(other)], [true, count + 1, 'er', 'things', []]);
    // merge: false never touches what is there — every table is a new entity
    const twice = importSql(other, added.diagramId, parseSql('CREATE TABLE Thing (id int PRIMARY KEY, extra text);'), { ...tables, merge: false });
    assert.deepEqual([twice.created.length, other.model.elements.filter((e) => e.name === 'Thing').map((e) => (e.attributes || []).length)], [1, [1, 2]]);
});

test('SQL is a format of the diagram import: one ER diagram per file, laid out; nothing silently lost', () => {
    assert.deepEqual([importFormatOf('schema.sql'), importFormatOf('', 'CREATE TABLE t (id int);')], ['sql', 'sql']);
    for (const name of readdirSync(path.join(root, 'tests', 'fixtures', 'sql'))) {
        const doc = createEmptyDocument({ name: 'T' });
        const result = importDiagramText(doc, fixture(name), { path: name, rules, defaults, notation, measurer });
        assert.deepEqual([result.format, result.diagrams.length, result.skipped], ['sql', 1, []], name);
        const [diagram] = result.diagrams;
        const parsed = parseSql(fixture(name));
        assert.deepEqual([diagram.type, diagram.name, diagram.nodes, diagram.source], ['er', name.replace(/\.sql$/, ''), parsed.tables.length, 'sql'], name);
        assert.deepEqual(errorsOf(doc), [], name);
        const layout = layoutDiagram(doc, diagram.diagramId, { notation, rules, measurer });
        assert.equal(layout.nodes.length, parsed.tables.length);
        const rects = layout.nodes.map((n) => n.rect);
        assert.ok(rects.every((a, i) => rects.every((b, j) => i === j || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y)), `${name}: no two entities overlap`);
        assert.ok(parsed.issues.every((issue) => diagram.issues.some((told) => told.code === issue.code && told.detail === issue.detail)), `${name}: what the reader left out is in the report`);
    }
    const none = importDiagramText(createEmptyDocument({ name: 'T' }), 'SELECT 1;\nINSERT INTO t VALUES (1);', { path: 'queries.sql', rules, defaults, notation, measurer });
    assert.deepEqual([none.diagrams, none.skipped], [[], [{ source: 'sql', name: 'queries', reason: 'no-tables', detail: 'SELECT, INSERT INTO' }]]);
});

test('damaged SQL never throws, and a schema of hundreds of tables is read and drawn in interactive time', () => {
    let seed = 20261216;
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (const name of ['clinic.sql', 'depot-mysql.sql', 'archive-sqlserver.sql']) {
        const source = fixture(name);
        for (let i = 0; i < 80; i += 1) {
            const at = Math.floor(random() * source.length);
            const cut = Math.floor(random() * 60);
            const junk = ['(', ')', "'", '"', ';', '`', '[', '$$', '/*', ',', 'CREATE TABLE', 'REFERENCES', ''][Math.floor(random() * 13)];
            const damaged = `${source.slice(0, at)}${junk}${source.slice(at + cut)}`;
            const doc = createEmptyDocument({ name: 'T' });
            assert.doesNotThrow(() => { const parsed = parseSql(damaged); importSql(doc, null, parsed, tables); sqlOf(doc); }, `${name} damaged at ${at} with ${junk}`);
            assert.deepEqual(errorsOf(doc), [], `${name} damaged at ${at} with ${junk}`);
        }
    }
    const lines = [];
    for (let i = 0; i < 300; i += 1) lines.push(`CREATE TABLE t${i} (id int PRIMARY KEY, label varchar(40) NOT NULL${i ? `, t${i - 1}_id int NOT NULL REFERENCES t${i - 1} (id)` : ''}${i > 7 ? `, t${i - 7}_id int REFERENCES t${i - 7} (id)` : ''});`);
    let started = performance.now();
    const doc = createEmptyDocument({ name: 'Big' });
    const result = importDiagramText(doc, lines.join('\n'), { path: 'big.sql', rules, defaults, notation, measurer });
    const imported = performance.now() - started;
    assert.deepEqual([result.diagrams[0].nodes, result.diagrams[0].links], [300, 299 + 292]);
    started = performance.now();
    const text = sqlOf(doc).text;
    const written = performance.now() - started;
    started = performance.now();
    const again = importSql(doc, result.diagrams[0].diagramId, parseSql(text), tables);
    const reread = performance.now() - started;
    assert.equal(again.changed, false);
    assert.ok(imported < 8000 && written < 1500 && reread < 3000, `import ${Math.round(imported)} ms, write ${Math.round(written)} ms, read back ${Math.round(reread)} ms`);
});

test('the Studio side is declared in JSON: the dialects, the forms, the page, the strings in both languages', async () => {
    assert.deepEqual(dialectIds(dialects), ['ansi', 'postgresql', 'mysql', 'sqlite', 'sqlserver']);
    for (const [id, entry] of Object.entries(dialects.dialects)) assert.ok(entry.label && Array.isArray(entry.quote) && entry.quote.length === 2 && entry.defaultType && typeof entry.alterForeignKeys === 'boolean', id);
    assert.ok(dialects.dialects[dialects.default] && dialects.reserved.every((word) => word === word.toLowerCase()));
    // the attribute lines of an entity: default and "not null"; the columns of a relationship
    assert.deepEqual(parseColumn("status : varchar(10) = 'open' not null"), { name: 'status', type: 'varchar(10)', default: "'open'", isRequired: true });
    assert.deepEqual(parseColumn('FK memberId : int NOT NULL'), { name: 'memberId', type: 'int', keys: ['FK'], isRequired: true });
    assert.deepEqual([parseColumn('count = 0'), parseColumn('not null'), columnToText({ name: 'n', default: '0', isRequired: true })], [{ name: 'count', default: '0' }, { name: 'not null' }, 'n = 0 not null']);
    for (const element of sample('er-diagram').model.elements.filter((e) => e.kind === 'entity')) for (const a of element.attributes) assert.deepEqual(parseColumn(columnToText(a)), a);
    assert.deepEqual([parseKeyPairs('a -> x,  b->y'), keyPairsToText([{ column: 'a', references: 'x' }])], [{ pairs: [{ column: 'a', references: 'x' }, { column: 'b', references: 'y' }], bad: [] }, 'a -> x']);
    assert.deepEqual(parseKeyPairs('a -> , b').bad, ['a ->', 'b']);
    const doc = sample('er-diagram');
    const names = fieldNamesFor(forms, { type: 'relation', kind: 'relationship', diagramType: 'er' });
    assert.ok(names.includes('foreignKey'));
    const item = doc.model.relations.find((r) => r.id === 'r_home');
    const sources = { item, view: {}, diagram: doc.diagrams[0], document: doc };
    const values = readValues(forms, names, sources);
    assert.equal(values.foreignKey, '');
    assert.deepEqual(buildPatches(forms, names, { ...values, foreignKey: 'homeBranchId -> id' }, sources).patches.item.foreignKey, [{ column: 'homeBranchId', references: 'id' }]);
    assert.deepEqual(buildPatches(forms, names, { ...values, foreignKey: 'nonsense' }, sources).errors.map((e) => e.fieldName), ['foreignKey']);
    // only a relationship has key columns
    const broken = sample('class-diagram');
    broken.model.relations[0].foreignKey = [{ column: 'a', references: 'b' }];
    assert.ok(errorsOf(broken).some((message) => message.includes('only a relationship can')));

    const page = readFileSync(path.join(root, 'src/frontend/uml-studio.page.json'), 'utf8');
    for (const id of ['import-diagrams', 'code-import']) assert.ok(new RegExp(`"id": "${id}"[^\\n]*customAccept": "[^"]*\\.sql,\\.ddl"`).test(page), `${id} accepts SQL files`);
    const controller = readFileSync(path.join(root, 'src/frontend/studio/controller.js'), 'utf8');
    assert.ok(['sqlMode()', 'refreshSql()', 'importSqlSources', "t('sql.noFolder')", 'refreshCodeLanguages()'].every((part) => controller.includes(part)));
    const { Locale } = await import('../../src/frontend/studio/locale.js');
    const lookup = (lang, key) => key.split('.').reduce((n, part) => (n && typeof n === 'object' ? n[part] : undefined), Locale._strings[lang].umlStudio);
    const used = [...controller.matchAll(/t\('(sql\.[\w.]+)'/g)].map((m) => m[1]);
    assert.ok(used.length >= 8);
    for (const lang of ['zh-TW', 'en']) {
        for (const key of [...new Set(used), 'field.foreignKey', 'import.skipped.no-tables']) assert.equal(typeof lookup(lang, key), 'string', `${lang}: ${key}`);
        for (const code of ['ignored', 'unsupported', 'duplicate', 'missing-table', 'missing-column', 'bad-foreign-key', 'composite-unique']) assert.equal(typeof lookup(lang, `import.issue.${code}`), 'string', `${lang}: ${code}`);
    }
});
