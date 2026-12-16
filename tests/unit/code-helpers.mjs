// Shared by the code-conversion tests: language definitions, fixture sources, text golden files, compact spec dumps.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { root, readJson } from './helpers.mjs';
import { createLanguage } from '../../src/frontend/uml/code/types.js';
import { specsFromCode, resolveBases } from '../../src/frontend/uml/code/spec.js';
import { parseFiles } from '../../src/frontend/uml/code/parse.js';

export const definitions = readJson('src/frontend/uml/code/code-languages.json');
export const LANGUAGES = Object.keys(definitions.languages);
export const language = (id) => createLanguage(definitions, id);
export const codeModel = () => readJson('tests/fixtures/code/model.uml.json');

/** Source files under tests/fixtures/code/<lang>/ as [{ path, text }] (paths relative to that folder). */
export function fixtureSources(lang) {
    const base = path.join(root, 'tests', 'fixtures', 'code', lang);
    const out = [];
    const walk = (dir) => {
        for (const name of readdirSync(dir).sort()) {
            const full = path.join(dir, name);
            if (statSync(full).isDirectory()) walk(full);
            else out.push({ path: path.relative(base, full).replace(/\\/g, '/'), text: readFileSync(full, 'utf8').replace(/\r\n/g, '\n') });
        }
    };
    walk(base);
    return out;
}

/** Parse sources and resolve C# base lists the way the import does. */
export function readSpecs(sources, lang, known = []) {
    const parsed = parseFiles(sources, lang);
    const specs = specsFromCode(parsed.files, lang);
    const kinds = new Map([...known, ...specs].map((s) => [s.name, s.kind]));
    resolveBases(specs, (name) => kinds.get(name) || null);
    return { specs, failed: parsed.failed, files: parsed.files };
}

/** Text golden: compare, or write on first run / when UPDATE_GOLDEN=1. Returns the expected text. */
export function goldenText(rel, actual) {
    const file = path.join(root, 'tests', 'golden', 'code', rel);
    if (!existsSync(file) || process.env.UPDATE_GOLDEN === '1') {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, actual);
        return actual;
    }
    return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

/** One line per type and member, in UML text syntax: enough to see at a glance what the parser understood. */
export function describeSpecs(specs) {
    const lines = [];
    const flags = (list) => { const on = list.filter(Boolean); return on.length ? ` {${on.join(', ')}}` : ''; };
    const typed = (t) => (t.card === 'many' ? `${t.type} [*]` : t.card === 'optional' ? `${t.type} [0..1]` : t.type);
    for (const s of specs) {
        const name = [s.package, s.outer, s.name].filter(Boolean).join('.');
        const head = [`${s.kind} ${name}`];
        if (s.templateParams.length) head.push(`<${s.templateParams.join(', ')}>`);
        if (s.stereotypes.length) head.push(`«${s.stereotypes.join(', ')}»`);
        if (s.isAbstract) head.push('{abstract}');
        if (s.supers.length) head.push(`extends ${s.supers.join(', ')}`);
        if (s.interfaces.length) head.push(`implements ${s.interfaces.join(', ')}`);
        if (s.literals.length) head.push(`= ${s.literals.join(' | ')}`);
        lines.push(head.join(' '));
        for (const a of s.attributes) {
            lines.push(`  ${a.visibility || '?'}${a.isDerived ? '/' : ''}${a.name}${a.type || a.card !== 'one' ? ` : ${typed(a)}` : ''}${a.default !== undefined ? ` = ${a.default}` : ''}${flags([a.isStatic && 'static', a.isReadOnly && 'readOnly'])}`);
        }
        for (const o of s.operations) {
            const params = o.params.map((p) => `${p.direction !== 'in' ? `${p.direction} ` : ''}${p.name}${p.type || p.card !== 'one' ? ` : ${typed(p)}` : ''}${p.default !== undefined ? ` = ${p.default}` : ''}`).join(', ');
            lines.push(`  ${o.visibility || '?'}${o.name}(${params})${o.returnType ? ` : ${o.returnType}` : ''}${flags([o.isStatic && 'static', o.isAbstract && 'abstract', o.isConstructor && 'constructor'])}`);
        }
    }
    return `${lines.join('\n')}\n`;
}
