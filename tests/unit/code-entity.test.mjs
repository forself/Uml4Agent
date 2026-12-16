// Code conversion of an association that is an entity of its own (it carries attributes / operations): in code it is
// a class that refers to the two classes it joins; reading that class back updates the association, not a new class.
import test from 'node:test';
import assert from 'node:assert/strict';
import { specsFromModel, specsFromCode } from '../../src/frontend/uml/code/spec.js';
import { emitFiles } from '../../src/frontend/uml/code/emit.js';
import { parseFiles } from '../../src/frontend/uml/code/parse.js';
import { importCode } from '../../src/frontend/uml/code/to-uml.js';
import { planSync } from '../../src/frontend/uml/code/sync.js';
import { validateDocument } from '../../src/frontend/uml/model/validate.js';
import { cloneJson } from '../../src/frontend/uml/model/document.js';
import { sample, schema, rules, defaults, notation } from './helpers.mjs';
import { LANGUAGES, language, readSpecs } from './code-helpers.mjs';

const rel = (doc, id) => doc.model.relations.find((r) => r.id === id);

test('the association is a class in code: its own members plus a reference to each class it joins', () => {
    const doc = sample('class-connectors');
    const specs = specsFromModel(doc);
    const entity = specs.find((s) => s.relation);
    assert.deepEqual([entity.id, entity.kind, entity.name, specs.filter((s) => s.relation).length], ['r_enroll', 'class', 'Enrollment', 1], 'only the association that carries members');
    assert.deepEqual(entity.attributes.map((a) => [a.name, a.type, a.endOf || null]),
        [['student', 'Student', 'source'], ['course', 'Course', 'target'], ['grade', 'Grade', null], ['enrolledAt', 'Date', null]]);
    assert.deepEqual(entity.operations.map((o) => o.name), ['withdraw']);
    const java = emitFiles(specs, language('java')).find((f) => f.path === 'Enrollment.java');
    assert.equal(java.text, `import java.util.Date;

public class Enrollment {
    private Student student;
    private Course course;
    public Grade grade;
    public Date enrolledAt;

    public void withdraw() {
        throw new UnsupportedOperationException("Not implemented");
    }
}
`);
    assert.deepEqual(java.keys, ['r_enroll'], 'the file belongs to the relation');
    // the joined classes keep the fields their association ends give them
    const student = emitFiles(specs, language('java')).find((f) => f.path === 'Student.java').text;
    assert.match(student, /private List<Course> courses;/);
    // scope: the entity counts when its line is on the diagram
    doc.diagrams.push({ id: 'd_two', type: 'class', name: 'Two', nodes: [{ ref: 'c_student', x: 0, y: 0 }, { ref: 'c_course', x: 300, y: 0 }], edges: [] });
    assert.equal(specsFromModel(doc, { scope: 'diagram', diagramId: 'd_two' }).some((s) => s.relation), false);
    assert.equal(specsFromModel(doc, { scope: 'diagram', diagramId: 'd_connectors' }).some((s) => s.relation), true);
    // a class of that name already says it: no second declaration
    doc.model.elements.push({ id: 'c_dup', kind: 'class', name: 'Enrollment' });
    assert.equal(specsFromModel(doc).filter((s) => s.name === 'Enrollment').length, 1);
});

test('round trip in every language: the generated class reads back as the same association', () => {
    for (const id of LANGUAGES) {
        const lang = language(id);
        const doc = sample('class-connectors');
        const files = emitFiles(specsFromModel(doc), lang);
        const again = cloneJson(doc);
        const result = importCode(again, 'd_connectors', specsFromCode(parseFiles(files, lang).files, lang), { lang, rules, defaults, notation });
        assert.deepEqual([result.changed, result.created, result.updated], [false, [], []], `${id}: importing the generated code changes nothing`);
        assert.deepEqual(again, doc);
        const plan = planSync(doc, files.map((f) => ({ path: f.path, text: f.text })), { lang });
        assert.deepEqual(plan.files.filter((f) => f.status !== 'same').map((f) => f.path), [], `${id}: nothing to write back`);
    }
});

test('code is the truth for the association too: its class is merged into the relation, never added as a second class', () => {
    const doc = sample('class-connectors');
    const elements = doc.model.elements.length;
    const source = { path: 'Enrollment.java', text: 'public class Enrollment {\n    private Student student;\n    private Course course;\n    public Grade grade;\n    private int attempts;\n\n    public void withdraw() { }\n    public boolean passed() { return true; }\n}\n' };
    const result = importCode(doc, 'd_connectors', readSpecs([source], language('java')).specs, { lang: language('java'), rules, defaults, notation });
    const { valid, issues } = validateDocument(doc, { schema, rules });
    assert.ok(valid, JSON.stringify(issues.slice(0, 2)));
    assert.deepEqual([result.created, result.updated, doc.model.elements.length], [[], ['r_enroll'], elements]);
    const enroll = rel(doc, 'r_enroll');
    assert.deepEqual(enroll.attributes.map((a) => a.name), ['grade', 'attempts'], '`enrolledAt` is gone from the code; the two references to the joined classes are not attributes');
    assert.deepEqual(enroll.attributes[0], { visibility: '+', name: 'grade', type: 'Grade', multiplicity: '0..1' }, 'what Java cannot say (0..1) stays');
    assert.deepEqual(enroll.operations.map((o) => o.name), ['withdraw', 'passed']);
    assert.deepEqual([enroll.sourceEnd.role, enroll.targetEnd.role], ['students', 'courses'], 'the ends are untouched');
    assert.equal(doc.model.relations.filter((r) => r.kind === 'association').length, 2, 'no association was invented for the references');
    // writing back: a member added on the line lands in the class
    enroll.attributes.push({ visibility: '-', name: 'note', type: 'String' });
    const plan = planSync(doc, [source], { lang: language('java') });
    const file = plan.files.find((f) => f.path === 'Enrollment.java');
    assert.equal(file.status, 'changed');
    assert.match(file.after, /    private int attempts;\n    private String note;\n/);
    assert.match(file.after, /public boolean passed\(\) \{ return true; \}/, 'bodies stay');
});
