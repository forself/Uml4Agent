// check-samples.mjs — validate src/frontend/samples/*.uml.json with the same validator the app uses.
// Also checks that the notation and rules tables cover every kind the schema allows.
// Zero dependencies. Exit 1 on any error. Usage: node scripts/check-samples.mjs [file.uml.json ...]
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDocument, validateTables } from '../src/frontend/uml/model/validate.js';
import { schemaProblems } from '../src/frontend/uml/model/mini-schema.js';
import { parseDocument } from '../src/frontend/uml/model/document.js';
import { mergeNotation, legendFiles } from '../src/frontend/uml/notation/merge.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modelDir = path.join(projectRoot, 'src', 'frontend', 'uml', 'model');
const samplesDir = path.join(projectRoot, 'src', 'frontend', 'samples');

const schema = JSON.parse(readFileSync(path.join(modelDir, 'uml-document.schema.json'), 'utf8'));
const rules = JSON.parse(readFileSync(path.join(modelDir, 'diagram-rules.json'), 'utf8'));
const legend = (name) => JSON.parse(readFileSync(path.join(projectRoot, 'src', 'frontend', 'uml', 'notation', name), 'utf8'));
const notation = mergeNotation(...legendFiles(legend('legends.json')).map(legend));
const defaults = JSON.parse(readFileSync(path.join(modelDir, 'element-defaults.json'), 'utf8'));

function main() {
    const argFiles = process.argv.slice(2);
    const files = argFiles.length
        ? argFiles.map((f) => path.resolve(f))
        : readdirSync(samplesDir).filter((f) => f.endsWith('.uml.json')).sort().map((f) => path.join(samplesDir, f));

    let failures = 0;
    const tableErrors = validateTables({ schema, rules, notation, defaults });
    if (tableErrors.length) {
        failures += tableErrors.length;
        for (const e of tableErrors) console.error(`✗ ${e}`);
        if (schemaProblems(schema).length) {
            console.error(`\n${failures} problem(s) found. The samples were not checked: there is no schema to check them against.`);
            process.exit(1);
        }
    } else {
        console.log(`✓ notation / rules / defaults tables cover all ${schema.$defs.elementKind.enum.length} element kinds, ${schema.$defs.relationKind.enum.length} relation kinds, ${schema.$defs.diagramType.enum.length} diagram types`);
    }

    for (const file of files) {
        const label = path.relative(projectRoot, file);
        let doc;
        try {
            doc = parseDocument(readFileSync(file, 'utf8'));
        } catch (error) {
            failures += 1;
            console.error(`✗ ${label}: invalid JSON (${error.message})`);
            continue;
        }
        const { valid, issues } = validateDocument(doc, { schema, rules });
        const errors = issues.filter((i) => i.severity === 'error');
        const warnings = issues.filter((i) => i.severity !== 'error');
        if (!valid) {
            failures += errors.length;
            console.error(`✗ ${label}`);
            for (const i of errors) console.error(`    ${i.path ? `schema ${i.path}: ` : ''}${i.message}`);
        } else {
            const diagramTypes = doc.diagrams.map((d) => d.type).join(', ');
            console.log(`✓ ${label}: ${doc.model.elements.length} elements, ${doc.model.relations.length} relations, diagrams [${diagramTypes}]${warnings.length ? ` (${warnings.length} warning(s))` : ''}`);
        }
        for (const w of warnings) console.log(`    warning: ${w.message}`);
    }

    console.log(failures ? `\n${failures} problem(s) found.` : `\nAll ${files.length} sample(s) valid.`);
    process.exit(failures ? 1 : 0);
}

main();
