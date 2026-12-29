// studio-smoke.mjs — real-browser gate for Uml4Agent (system Edge through playwright-core; no browser download).
//
// What it proves, in a fresh Edge context against a self-hosted static server:
//   1. the Studio boots from uml-studio.page.json under the strict CSP with zero violations / console errors;
//   2. every component named in the page definition exists as a real instance mounted in the DOM;
//   3. each Tier 1 sample renders, and its exported PNG matches tests/golden/png/<sample>.png (pixel tolerance);
//   4. the on-screen canvas is actually painted, hit testing finds elements, zoom / fit work;
//   5. switching to the dark theme repaints the canvas (Canvas does not react to CSS variables by itself);
//   6. editing works with real mouse / keyboard input (edit-checks.mjs): select, move, resize, connect, rename,
//      property forms, sequence / timing semantics, nesting, undo, JSON, exports, storage, language.
//
// Usage: node tests/browser/studio-smoke.mjs [--headed] [--update] [--only <sample>] [--max-diff-pixels 20]
//                                               [--edit-only] [--section "<editing block>"] [--dist]
//   --dist serves the published, sealed artifact (dist/, see scripts/publish.mjs) instead of the working tree.
//   --update (or UPDATE_GOLDEN=1) rewrites the golden PNGs. Goldens are machine/browser specific (font rasterisation).
//   Re-runs on the same machine are pixel-identical, so the budget is an absolute pixel count, not a percentage:
//   a percentage lets real notation changes through (a different dash pattern moves only a few hundred pixels).
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStaticServer } from '../../scripts/static-server.mjs';
import { runEditChecks } from './edit-checks.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const goldenDir = path.join(projectRoot, 'tests', 'golden', 'png');
const outputDir = path.join(projectRoot, '.test-output', 'browser');
const SAMPLES = [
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

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name, fallback) => { const i = argv.indexOf(name); return i > -1 && argv[i + 1] ? argv[i + 1] : fallback; };
const headed = flag('--headed');
const update = flag('--update') || process.env.UPDATE_GOLDEN === '1';
const only = option('--only', null);
const maxDiffPixels = Number(option('--max-diff-pixels', '20'));
const serveRoot = flag('--dist') ? path.join(projectRoot, 'dist') : projectRoot;
const editOnly = flag('--edit-only') || argv.includes('--section');
const sectionFilter = option('--section', null);
const samples = editOnly ? [] : only ? SAMPLES.filter((s) => s === only) : SAMPLES;

const results = [];
function check(name, pass, detail = '') {
    results.push({ name, pass: Boolean(pass), detail });
    console.log(`${pass ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

async function loadChromium() {
    const candidates = ['playwright-core', 'playwright'];
    if (process.env.PLAYWRIGHT_CORE_PATH) candidates.push(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE_PATH, 'index.js')).href);
    for (const candidate of candidates) {
        try {
            const module = await import(candidate);
            const chromium = module.chromium ?? module.default?.chromium;
            if (chromium) return chromium;
        } catch {
            // try the next candidate
        }
    }
    return null;
}

function componentIds(node, out = []) {
    if (!node || typeof node !== 'object') return out;
    if (node.type === 'component') out.push({ id: node.id, component: node.component });
    for (const child of node.children || []) componentIds(child, out);
    for (const tab of node.tabs || []) componentIds(tab.content, out);
    return out;
}

/** Runs in the page: pixel diff of two PNG data URLs. A pixel mismatches when any channel differs by more than 48. */
async function diffImages({ actualUrl, expectedUrl }) {
    const load = (src) => new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('image failed to load'));
        img.src = src;
    });
    const [a, e] = await Promise.all([load(actualUrl), load(expectedUrl)]);
    if (a.width !== e.width || a.height !== e.height) return { sameSize: false, actual: [a.width, a.height], expected: [e.width, e.height] };
    const pixels = (img) => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height).data;
    };
    const da = pixels(a), de = pixels(e);
    let mismatched = 0, maxDelta = 0;
    for (let i = 0; i < da.length; i += 4) {
        const d = Math.max(Math.abs(da[i] - de[i]), Math.abs(da[i + 1] - de[i + 1]), Math.abs(da[i + 2] - de[i + 2]), Math.abs(da[i + 3] - de[i + 3]));
        if (d > maxDelta) maxDelta = d;
        if (d > 48) mismatched += 1;
    }
    const total = da.length / 4;
    return { sameSize: true, size: [a.width, a.height], total, mismatched, maxDelta, ratio: mismatched / total };
}

const toBuffer = (dataUrl) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
const toDataUrl = (buffer) => `data:image/png;base64,${buffer.toString('base64')}`;
const twoFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

async function main() {
    const chromium = await loadChromium();
    if (!chromium) {
        console.error('playwright-core is not installed. Run: npm install   (it is a devDependency; no browser download)');
        process.exit(2);
    }
    if (!existsSync(path.join(serveRoot, 'src', 'frontend', 'index.html'))) {
        console.error(`Nothing to serve at ${serveRoot} — run: node scripts/publish.mjs`);
        process.exit(2);
    }
    const definition = JSON.parse(readFileSync(path.join(serveRoot, 'src', 'frontend', 'uml-studio.page.json'), 'utf8'));
    const { server, baseUrl } = await createStaticServer({ root: serveRoot, allow: /^(src|lib)\//, port: 0 });
    let browser;
    try {
        try {
            browser = await chromium.launch({ channel: 'msedge', headless: !headed });
        } catch (error) {
            console.error(`Could not launch Microsoft Edge (channel "msedge"): ${error.message}`);
            process.exitCode = 2;
            return;
        }
        const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
        const page = await context.newPage();
        const consoleErrors = [];
        const pageErrors = [];
        const failedResponses = [];
        await page.addInitScript(() => {
            window.__cspViolations = [];
            window.addEventListener('securitypolicyviolation', (event) => {
                window.__cspViolations.push({ blockedURI: event.blockedURI, violatedDirective: event.violatedDirective });
            });
        });
        page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
        page.on('pageerror', (error) => pageErrors.push(error.message));
        page.on('response', (response) => { if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`); });

        // ── 1. boot ──
        await page.goto(`${baseUrl}/src/frontend/index.html`, { waitUntil: 'load' });
        try {
            await page.waitForFunction(() => window.__appReady === true || Boolean(window.__umlBootError), null, { timeout: 30000 });
        } catch (error) {
            const phase = await page.evaluate(() => window.__umlBootError || window.__umlBootPhase || '');
            throw new Error(`Studio did not become ready (${phase || error.message})`);
        }
        const boot = await page.evaluate(() => ({ ready: window.__appReady === true, error: window.__umlBootError || '', phase: window.__umlBootPhase || '' }));
        check(`Studio boots from uml-studio.page.json in a fresh Edge context${flag('--dist') ? ' (sealed dist/)' : ''}`, boot.ready && !boot.error, JSON.stringify(boot));

        // ── 2. provenance: every component in the definition is a mounted instance ──
        const wanted = componentIds(definition.root);
        const provenance = await page.evaluate((ids) => {
            const renderer = window.__umlStudio.pageRenderer.getRenderer();
            return ids.map(({ id, component }) => {
                const instance = renderer.getComponent(id);
                const host = renderer.getHost(id);
                return { id, component, exists: Boolean(instance), mounted: Boolean(host && host.isConnected && host.childNodes.length > 0), ctor: instance?.constructor?.name || '' };
            });
        }, wanted);
        const missing = provenance.filter((p) => !p.exists || !p.mounted);
        check(`all ${wanted.length} components of the page definition are mounted instances`, missing.length === 0, missing.map((m) => m.id).join(', '));
        const canvasRecord = provenance.find((p) => p.id === 'canvas');
        check('the canvas node is the project UmlDiagram component (registered through ComponentFactory)', canvasRecord?.ctor === 'UmlDiagram', canvasRecord?.ctor);

        // ── 3. samples: render, export, compare with golden ──
        mkdirSync(goldenDir, { recursive: true });
        for (const name of samples) {
            const info = await page.evaluate(async (sample) => {
                const { controller } = window.__umlStudio;
                await controller.loadSample(sample);
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const canvas = controller.getCanvas();
                const plan = canvas._ensurePlan();
                // on-screen paint: count pixels that differ from the top-left background pixel
                const el = canvas.canvas;
                const ctx = el.getContext('2d');
                const data = ctx.getImageData(0, 0, el.width, el.height).data;
                let painted = 0;
                for (let i = 0; i < data.length; i += 4) {
                    if (Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) > 60) painted += 1;
                }
                return {
                    name: controller.getDocument()?.meta?.name || '',
                    diagramType: canvas.getDiagram()?.type || '',
                    ops: plan ? plan.ops.length : 0,
                    hits: plan ? plan.hits.length : 0,
                    painted,
                    url: canvas.exportPNG({ scale: 1, bounds: 'document' }),
                };
            }, name);
            check(`${name}: document loaded and laid out`, info.ops > 20 && info.hits >= 5, `${info.name} · ${info.diagramType} · ${info.ops} ops · ${info.hits} hits`);
            check(`${name}: on-screen canvas is painted`, info.painted > 500, `${info.painted} non-background pixels`);

            const actual = toBuffer(info.url);
            const goldenPath = path.join(goldenDir, `${name}.png`);
            if (update || !existsSync(goldenPath)) {
                writeFileSync(goldenPath, actual);
                check(`${name}: golden PNG ${update ? 'updated' : 'created'}`, true, path.relative(projectRoot, goldenPath));
                continue;
            }
            const diff = await page.evaluate(diffImages, { actualUrl: info.url, expectedUrl: toDataUrl(readFileSync(goldenPath)) });
            const pass = diff.sameSize && diff.mismatched <= maxDiffPixels;
            if (!pass) {
                mkdirSync(outputDir, { recursive: true });
                writeFileSync(path.join(outputDir, `${name}.actual.png`), actual);
            }
            check(`${name}: exported PNG matches the golden image`, pass, diff.sameSize
                ? `${diff.size[0]}×${diff.size[1]}, ${diff.mismatched} px differ (limit ${maxDiffPixels})${pass ? '' : ` → .test-output/browser/${name}.actual.png`}`
                : `size ${diff.actual.join('×')} vs golden ${diff.expected.join('×')}`);
        }

        // ── 4. interaction: hit testing, zoom, fit ──
        const interaction = await page.evaluate(async () => {
            const { controller } = window.__umlStudio;
            await controller.loadSample('class-diagram');
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const canvas = controller.getCanvas();
            const plan = canvas._ensurePlan();
            const target = plan.hits.find((h) => h.kind === 'node' && h.shape === 'rect' && h.elementKind === 'class');
            const view = canvas.getView();
            const hit = canvas._hitTest((target.x + target.w / 2) * view.scale + view.tx, (target.y + target.h / 2) * view.scale + view.ty);
            const miss = canvas._hitTest(-5000, -5000);
            const before = canvas.getView().scale;
            canvas.zoomBy(2);
            const zoomed = canvas.getView().scale;
            canvas.fitToContent();
            const fitted = canvas.getView().scale;
            return { expected: target.id, hit: hit?.data?.id || null, miss: miss === null, before, zoomed, fitted, tooltip: canvas.getTooltip(target) };
        });
        check('hit testing finds the element under a point and nothing in empty space', interaction.hit === interaction.expected && interaction.miss, `${interaction.hit} / ${interaction.expected}`);
        check('zoom doubles the scale and fit restores it', Math.abs(interaction.zoomed - interaction.before * 2) < 1e-6 && Math.abs(interaction.fitted - interaction.before) < 1e-6,
            `${interaction.before.toFixed(3)} → ${interaction.zoomed.toFixed(3)} → ${interaction.fitted.toFixed(3)}`);
        check('an editable diagram shows no hover tooltip (it would sit under the pointer while dragging)', interaction.tooltip === null, JSON.stringify(interaction.tooltip));

        // ── 5. theme: dark mode must repaint the canvas ──
        const lightUrl = await page.evaluate(() => window.__umlStudio.controller.getCanvas().exportPNG({ scale: 1, bounds: 'document' }));
        const dark = await page.evaluate(async () => {
            const { controller } = window.__umlStudio;
            controller.commands['uml.toggle-dark'](null, true);
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const url = controller.getCanvas().exportPNG({ scale: 1, bounds: 'document' });
            const forDocuments = controller.getCanvas().exportPNG({ scale: 1, bounds: 'document', theme: 'light' });
            const themeAfter = document.documentElement.getAttribute('data-theme');
            controller.commands['uml.toggle-dark'](null, false);
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return { url, forDocuments, themeAfter };
        });
        const darkUrl = dark.url;
        const themeDiff = await page.evaluate(diffImages, { actualUrl: darkUrl, expectedUrl: lightUrl });
        check('dark theme repaints the diagram with different token colours', themeDiff.sameSize && themeDiff.ratio > 0.5, `${(themeDiff.ratio * 100).toFixed(1)}% of pixels changed`);
        const exportDiff = await page.evaluate(diffImages, { actualUrl: dark.forDocuments, expectedUrl: lightUrl });
        check('an export made while the Studio is dark is still the light image, and the page stays dark',
            exportDiff.sameSize && exportDiff.mismatched === 0 && dark.themeAfter === 'dark', `${exportDiff.mismatched} px differ, theme "${dark.themeAfter}"`);
        const restoredUrl = await page.evaluate(() => window.__umlStudio.controller.getCanvas().exportPNG({ scale: 1, bounds: 'document' }));
        const restored = await page.evaluate(diffImages, { actualUrl: restoredUrl, expectedUrl: lightUrl });
        check('switching back to light restores the identical image', restored.sameSize && restored.mismatched === 0, `${restored.mismatched} px differ`);

        // ── 6. editing with real input ──
        if (!only) await runEditChecks({ page, check, only: sectionFilter });

        // ── 7. policy: CSP, console, network (over everything above) ──
        const violations = await page.evaluate(() => window.__cspViolations);
        check('zero CSP violations', violations.length === 0, violations.map((v) => `${v.violatedDirective} ${v.blockedURI}`).join('; '));
        check('zero console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
        check('zero uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
        check('zero failed requests', failedResponses.length === 0, failedResponses.slice(0, 3).join(' | '));
        // keep twoFrames referenced for callers that extend this script
        void twoFrames;
    } catch (error) {
        check('smoke run completed', false, error.message);
    } finally {
        if (browser) await browser.close();
        await new Promise((resolve) => server.close(resolve));
    }
    const failed = results.filter((r) => !r.pass);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed${update ? ' (golden images updated)' : ''}.`);
    process.exitCode = failed.length ? 1 : (process.exitCode || 0);
}

main();
