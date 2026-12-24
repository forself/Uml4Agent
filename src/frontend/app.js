/**
 * Uml4Agent entry. Bricks4Agent "definition-driven" bootstrap:
 *   1. register the project's Canvas component so the page JSON can name it,
 *   2. fetch the JSON definitions: the page (uml-studio.page.json), the notation (the UML legend and the legend of
 *      every other family, merged into one table), the rules, the defaults, the
 *      property forms, the programming languages and SQL dialects of the Code tab and its preview dialog, the shape library dialog
 *      and the stencil it starts with — together they are the whole description of what the Studio shows and allows,
 *   3. resolve the page's i18n keys for the chosen language and render it with DynamicPageRenderer (tool mode),
 *      wiring the trusted command ids of the controller.
 * When any of this fails the page says so (showBootError). That message uses nothing that is loaded here: the modules
 * are therefore imported inside main(), where a missing or broken one is an error like any other.
 * Import rule: everything under lib/ is reached with relative paths (../../lib/…), never root-absolute.
 */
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
    refusedPage: url('./studio/document-refused.page.json'),
    stencil: url('./stencils/basic.stencil.json'),
};

async function fetchJson(readAsset, target) {
    const data = await readAsset(target);
    try {
        return JSON.parse(data);
    } catch (error) {
        throw new Error(`${target.pathname}: ${error.message}`);
    }
}

/** localStorage or sessionStorage; null when it is blocked (private mode / policy): the Studio still works, nothing persists. */
function browserStorage(name) {
    try {
        const storage = window[name];
        storage.getItem('uml4agent.probe');
        return storage;
    } catch {
        return null;
    }
}

async function main() {
    const app = document.getElementById('app');
    if (!app) throw new Error('Uml4Agent requires #app.');
    window.__umlBootPhase = 'modules';
    const [
        { ComponentFactory }, { DynamicPageRenderer }, { UmlDiagram }, { mergeNotation, legendFiles },
        { createStudioController }, { initLanguage, localize }, { carryOverStorage }, { readAsset }, { assertSchema },
    ] = await Promise.all([
        import('../../lib/ui_components/binding/index.js'),
        import('../../lib/page-generator/index.js'),
        import('./uml/components/UmlDiagram/index.js'),
        import('./uml/notation/merge.js'),
        import('./studio/controller.js'),
        import('./studio/locale.js'),
        import('./studio/storage-keys.js'),
        import('./asset-text.js'),
        import('./uml/model/mini-schema.js'),
    ]);
    ComponentFactory.register('UmlDiagram', UmlDiagram);

    window.__umlBootPhase = 'definitions';
    const storage = browserStorage('localStorage');
    carryOverStorage(storage);         // settings and documents kept under the product's former name
    document.documentElement.lang = initLanguage(storage) === 'en' ? 'en' : 'zh-Hant';
    const names = Object.keys(DEFINITIONS);
    const loaded = await Promise.all(names.map((name) => fetchJson(readAsset, DEFINITIONS[name])));
    const { page, legends, rules, schema, defaults, forms, languages, dialects, syncPage, libraryPage, importPage, refusedPage, stencil } = Object.fromEntries(names.map((name, i) => [name, loaded[i]]));
    // documents are checked against it: with a rule in it that nothing applies, a wrong one would pass unnoticed
    assertSchema(schema, DEFINITIONS.schema.pathname);

    // the notation table: the UML legend and every other legend legends.json lists, merged
    const notation = mergeNotation(...await Promise.all(legendFiles(legends).map((file) => fetchJson(readAsset, url(`./uml/notation/${file}`)))));
    const controller = createStudioController({
        notation, rules, schema, defaults, forms, languages, dialects, syncPage, libraryPage, importPage, refusedPage, stencil, baseUrl: import.meta.url,
        storage, session: browserStorage('sessionStorage'),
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

/**
 * The page when the start failed: what happened, in both languages (which one was chosen is not known here), and that
 * nothing is lost. Plain elements only — it has to work without the page definition, without locale.js and without lib/.
 */
function showBootError(message) {
    const add = (parent, tag, text) => {
        const element = document.createElement(tag);
        element.textContent = text;
        parent.append(element);
        return element;
    };
    const box = document.createElement('section');
    box.className = 'uml-boot-error';
    box.setAttribute('role', 'alert');
    add(box, 'h1', 'Uml4Agent 無法啟動 · Uml4Agent could not start');
    add(box, 'p', '啟動時發生下面的錯誤。存在這個瀏覽器裡的文件，以及上次還沒儲存的工作，都還在瀏覽器裡，沒有被刪除；請重新整理頁面，或在問題排除之後再開啟。清除瀏覽資料會把它們一併刪除，請先不要這樣做。');
    add(box, 'p', 'The error below occurred during the start. The documents stored in this browser, and work that was not saved yet, are still in the browser; nothing was deleted. Reload the page, or come back once the problem is solved. Do not clear the browsing data: that would delete them.').lang = 'en';
    add(box, 'pre', message);
    const app = document.getElementById('app');
    if (app) app.replaceChildren(box);
    else document.body.append(box);
}

main().catch((error) => {
    console.error('[Uml4Agent] boot failed:', error);
    const message = String(error?.message || error);
    showBootError(message);
    window.__umlBootError = message;
});
