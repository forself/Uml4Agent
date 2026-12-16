/**
 * Uml4Agent entry. Bricks4Agent "definition-driven" bootstrap:
 *   1. register the project's Canvas component so the page JSON can name it,
 *   2. fetch the JSON definitions: the page (uml-studio.page.json), the notation (the UML legend and the legend of
 *      every other family, merged into one table), the rules, the defaults, the
 *      property forms, the programming languages and SQL dialects of the Code tab and its preview dialog, the shape library dialog
 *      and the stencil it starts with — together they are the whole description of what the Studio shows and allows,
 *   3. resolve the page's i18n keys for the chosen language and render it with DynamicPageRenderer (tool mode),
 *      wiring the trusted command ids of the controller.
 * Import rule: everything under lib/ is reached with relative paths (../../lib/…), never root-absolute.
 */
import { ComponentFactory } from '../../lib/ui_components/binding/index.js';
import { DynamicPageRenderer } from '../../lib/page-generator/index.js';
import { UmlDiagram } from './uml/components/UmlDiagram/index.js';
import { mergeNotation, legendFiles } from './uml/notation/merge.js';
import { createStudioController } from './studio/controller.js';
import { initLanguage, localize } from './studio/locale.js';
import { carryOverStorage } from './studio/storage-keys.js';

ComponentFactory.register('UmlDiagram', UmlDiagram);

const url = (relative) => new URL(relative, import.meta.url);
const DEFINITIONS = {
    page: url('./uml-studio.page.json'),
    legends: url('./uml/notation/legends.json'),
    rules: url('./uml/model/diagram-rules.json'),
    schema: url('./uml/model/uml-document.schema.json'),
    defaults: url('./uml/model/element-defaults.json'),
    forms: url('./studio/uml-element-forms.json'),
    languages: url('./uml/code/code-languages.json'),
    dialects: url('./uml/sql/sql-dialects.json'),
    syncPage: url('./studio/code-sync.page.json'),
    libraryPage: url('./studio/shape-library.page.json'),
    importPage: url('./studio/import-report.page.json'),
    stencil: url('./stencils/basic.stencil.json'),
};

async function fetchJson(target) {
    const response = await fetch(target);
    if (!response.ok) throw new Error(`${target.pathname}: HTTP ${response.status}`);
    return response.json();
}

function browserStorage() {
    try {
        const storage = window.localStorage;
        storage.getItem('uml4agent.probe');
        return storage;
    } catch {
        return null;   // storage blocked (private mode / policy): the Studio still works, nothing persists
    }
}

async function main() {
    const app = document.getElementById('app');
    if (!app) throw new Error('Uml4Agent requires #app.');
    window.__umlBootPhase = 'definitions';
    const storage = browserStorage();
    carryOverStorage(storage);         // settings and documents kept under the product's former name
    document.documentElement.lang = initLanguage(storage) === 'en' ? 'en' : 'zh-Hant';
    const names = Object.keys(DEFINITIONS);
    const loaded = await Promise.all(names.map((name) => fetchJson(DEFINITIONS[name])));
    const { page, legends, rules, schema, defaults, forms, languages, dialects, syncPage, libraryPage, importPage, stencil } = Object.fromEntries(names.map((name, i) => [name, loaded[i]]));

    // the notation table: the UML legend and every other legend legends.json lists, merged
    const notation = mergeNotation(...await Promise.all(legendFiles(legends).map((file) => fetchJson(url(`./uml/notation/${file}`)))));
    const controller = createStudioController({
        notation, rules, schema, defaults, forms, languages, dialects, syncPage, libraryPage, importPage, stencil, baseUrl: import.meta.url, storage,
    });
    const state = await controller.prepare();

    window.__umlBootPhase = 'renderer-init';
    const pageRenderer = new DynamicPageRenderer({
        definition: localize(page),
        mode: 'tool',
        commandRegistry: controller.commands,
        state,
    });
    await pageRenderer.init();
    pageRenderer.mount(app);

    window.__umlBootPhase = 'attach';
    await controller.attachRenderer(pageRenderer.getRenderer());
    window.__umlStudio = { controller, pageRenderer };
    window.__umlBootPhase = 'ready';
    window.__appReady = true;
}

main().catch((error) => {
    console.error('[Uml4Agent] boot failed:', error);
    window.__umlBootError = String(error?.message || error);
});
