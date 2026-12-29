import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFixedMeasurer } from '../../src/frontend/uml/layout/text.js';
import { mergeNotation, legendFiles } from '../../src/frontend/uml/notation/merge.js';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const readJson = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));

export const umlNotation = readJson('src/frontend/uml/notation/uml2-notation.json');
export const erNotation = readJson('src/frontend/uml/notation/er-notation.json');
/** The notation table the application works with: the UML legend and every other legend legends.json lists. */
export const notation = mergeNotation(...legendFiles(readJson('src/frontend/uml/notation/legends.json')).map((file) => readJson(`src/frontend/uml/notation/${file}`)));
export const rules = readJson('src/frontend/uml/model/diagram-rules.json');
export const schema = readJson('src/frontend/uml/model/uml-document.schema.json');
export const defaults = readJson('src/frontend/uml/model/element-defaults.json');

export const SAMPLE_NAMES = [
    'class-diagram', 'class-advanced', 'usecase-diagram', 'sequence-diagram', 'activity-diagram', 'state-machine',
    'package-diagram', 'object-diagram', 'component-diagram', 'deployment-diagram',
    'composite-structure', 'communication-diagram', 'interaction-overview', 'timing-diagram',
    'activity-advanced', 'sequence-advanced', 'timing-advanced', 'class-connectors', 'deployment-shapes', 'er-diagram', 'er-chen', 'hierarchy', 'org-chart', 'logic-circuit', 'gantt',
    'flowchart', 'block-diagram', 'mindmap', 'timeline', 'kanban', 'network',
    'pie',
    'matrix',
    'quadrant',
    'wardley',
    'cynefin',
    'railroad',
    'journey',
    'git-graph',
    'packet',
    'event-model',
    'floor-plan',
    'circuit',
    'rack',
    'cycle',
    'steps',
    'pyramid',
    'funnel',
    'venn',
    'fishbone',
    'xy-chart',
    'radar',
    'sankey',
    'treemap',
    'requirement',
    'c4',
    'architecture',
    'bpmn',
    'sdl',
    'audit',
    'json-yaml',
    // add-kinds:samples
];
export const sample = (name) => readJson(`src/frontend/samples/${name}.uml.json`);

export const measurer = createFixedMeasurer();

/**
 * What is expected, with the numbers of `actual` where the two differ in the last digits only: JavaScript engines do
 * not round powers and angles alike there (Node 22 and Node 24 do not), and no picture shows it.
 */
function settled(expected, actual) {
    if (typeof expected === 'number' && typeof actual === 'number') return Math.abs(expected - actual) <= 1e-9 ? actual : expected;
    if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return expected;
    if (Array.isArray(expected)) return expected.map((value, i) => settled(value, actual[i]));
    return Object.fromEntries(Object.entries(expected).map(([key, value]) => [key, settled(value, actual[key])]));
}

/** Golden JSON: compare, or write on first run / when UPDATE_GOLDEN=1. Returns { created, expected }. */
export function golden(name, actual) {
    const dir = path.join(root, 'tests', 'golden');
    const file = path.join(dir, name);
    const normalized = JSON.parse(JSON.stringify(actual));
    if (!existsSync(file) || process.env.UPDATE_GOLDEN === '1') {
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, `${JSON.stringify(normalized, null, 2)}\n`);
        return { created: true, expected: normalized };
    }
    return { created: false, expected: settled(JSON.parse(readFileSync(file, 'utf8')), normalized) };
}
