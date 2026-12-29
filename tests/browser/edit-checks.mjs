// edit-checks.mjs — Studio editing flows driven with real mouse / keyboard events (called by studio-smoke.mjs).
// Each block starts from a freshly loaded sample, so a failure in one block does not cascade into the next.
import { readFileSync } from 'node:fs';
import { runKindChecks } from './kind-checks.mjs';

const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

export async function runEditChecks({ page, check, only = null }) {
    const S = (fn, arg) => page.evaluate(fn, arg);
    const settle = () => S(frames);

    const load = async (name) => {
        await S(async (sample) => {
            const { controller } = window.__umlStudio;
            await controller.loadSample(sample);
            controller.getCanvas().fitToContent();
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, name);
    };
    const openDocument = async (doc) => {
        await S(async (d) => {
            const { controller } = window.__umlStudio;
            controller.openDocument(d);
            controller.getCanvas().fitToContent();
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, doc);
    };
    /** Page coordinates of a world point of the canvas. */
    const at = (x, y) => S(([wx, wy]) => {
        const canvas = window.__umlStudio.controller.getCanvas();
        const v = canvas.getView();
        const r = canvas.canvas.getBoundingClientRect();
        return { x: r.left + wx * v.scale + v.tx, y: r.top + wy * v.scale + v.ty, scale: v.scale };
    }, [x, y]);
    /** World bounds of an item. */
    const bounds = (id) => S((itemId) => window.__umlStudio.controller.getCanvas().getItemBounds(itemId), id);
    const centre = async (id) => { const b = await bounds(id); return at(b.x + b.w / 2, b.y + b.h / 2); };
    const drag = async (from, to, { steps = 6, modifiers = [] } = {}) => {
        for (const m of modifiers) await page.keyboard.down(m);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        for (let i = 1; i <= steps; i += 1) {
            await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
        }
        await page.mouse.up();
        for (const m of modifiers) await page.keyboard.up(m);
        await settle();
    };
    const click = async (p, options) => { await page.mouse.click(p.x, p.y, options); await settle(); };
    const model = () => S(() => {
        const { controller } = window.__umlStudio;
        const doc = controller.getDocument();
        const canvas = controller.getCanvas();
        return {
            elements: doc.model.elements, relations: doc.model.relations, diagram: canvas.getDiagram(), diagrams: doc.diagrams.length,
            selection: controller.getSelection(), tool: canvas.getTool(), undo: controller.getHistory().size, dirty: controller.isDirty(),
            meta: doc.meta, editable: canvas.isEditable(),
        };
    });
    const pickTool = (list, id) => page.click(`[data-tool-node="${list}"] button[data-item-id="${id}"]`);
    const run = (command, ...args) => S(([id, a]) => window.__umlStudio.controller.commands[id](null, ...a), [command, args]);
    const node = (m, id) => m.diagram.nodes.find((n) => n.ref === id);
    const el = (m, id) => m.elements.find((e) => e.id === id);
    const formField = (name) => `[data-tool-node="props-form"] .form-field[data-field="${name}"]`;
    const waitForm = async (field) => { await page.waitForSelector(formField(field), { timeout: 10000 }); await settle(); };
    const section = async (title, fn) => {
        if (only && !only.split(',').map((x) => x.trim()).includes(title)) return;
        try {
            // toasts lie over the canvas: a block starts only when the previous block's are gone
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
            await fn();
        } catch (error) {
            const where = [...String(error.stack).matchAll(/([a-z]+-checks\.mjs:\d+)/g)].map((m) => m[1]).slice(0, 3).join(' < ');
            check(`${title}: ran to completion`, false, `${error.message.split('\n')[0]} (${where})`);
        }
    };

    /* ── select, property form, move with snap, undo / redo ── */
    await section('select & move', async () => {
        await load('class-diagram');
        const buttons = () => S(() => Object.fromEntries(['undo', 'redo', 'delete', 'auto-layout']
            .map((id) => [id, document.querySelector(`[data-tool-node="${id}"] button`).disabled])));
        let enabled = await buttons();
        check('with nothing selected and nothing done, Undo / Redo / Delete are disabled',
            enabled.undo && enabled.redo && enabled.delete && !enabled['auto-layout'], JSON.stringify(enabled));
        const p = await centre('c_product');
        await click(p);
        let m = await model();
        check('clicking a node selects it', JSON.stringify(m.selection) === '["c_product"]', m.selection.join(','));
        await waitForm('name');
        const shown = await S((sel) => document.querySelector(`${sel} input`).value, formField('name'));
        const fieldCount = await S(() => document.querySelectorAll('[data-tool-node="props-form"] .form-field').length);
        check('the property form of the selected kind is rendered from uml-element-forms.json', shown === 'Product' && fieldCount === 9, `name="${shown}", ${fieldCount} fields`);

        const before = node(m, 'c_product');
        await drag(p, { x: p.x + 83, y: p.y + 47 });
        m = await model();
        const after = node(m, 'c_product');
        const dx = after.x - before.x, dy = after.y - before.y;
        check('dragging moves the node and snaps it to the 10 px grid',
            dx !== 0 && dy !== 0 && after.x % 10 === 0 && after.y % 10 === 0 && Math.abs(dx - 83 / p.scale) <= 5 && Math.abs(dy - 47 / p.scale) <= 5,
            `Δ ${dx},${dy} at scale ${p.scale.toFixed(2)}`);
        check('one drag is one undo step and marks the document dirty', m.undo === 1 && m.dirty === true, `undo ${m.undo}, dirty ${m.dirty}`);
        enabled = await buttons();
        check('…and enables Undo and Delete', !enabled.undo && enabled.redo && !enabled.delete, JSON.stringify(enabled));

        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        check('Ctrl+Z restores the position', node(m, 'c_product').x === before.x && node(m, 'c_product').y === before.y);
        await page.keyboard.press('Control+y');
        await settle();
        m = await model();
        check('Ctrl+Y redoes the move', node(m, 'c_product').x === after.x && node(m, 'c_product').y === after.y);

        await page.keyboard.press('ArrowRight');
        await settle();
        m = await model();
        check('arrow keys nudge the selection by one grid step', node(m, 'c_product').x === after.x + 10);

        // Escape in the middle of a drag: the document goes back and no undo step is left behind
        const undoBefore = m.undo;
        const q = await centre('c_product');
        await page.mouse.move(q.x, q.y);
        await page.mouse.down();
        await page.mouse.move(q.x + 40, q.y + 30);
        await page.mouse.move(q.x + 90, q.y + 60);
        const midway = node(await model(), 'c_product').x;
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await settle();
        m = await model();
        check('Escape during a drag restores the document and leaves no undo step',
            midway !== after.x + 10 && node(m, 'c_product').x === after.x + 10 && m.undo === undoBefore, `x ${midway} → ${node(m, 'c_product').x}, undo ${m.undo}`);
        await click(await centre('c_product'));
        await page.keyboard.press('Escape');
        await settle();
        m = await model();
        check('Escape clears the selection', m.selection.length === 0);
        await page.keyboard.press('Control+a');
        await settle();
        m = await model();
        check('Ctrl+A selects everything in the diagram', m.selection.length === m.elements.length + m.relations.length, `${m.selection.length} items`);
        await page.keyboard.press('Escape');
    });

    /* ── resize ── */
    await section('resize', async () => {
        await load('class-diagram');
        await click(await centre('c_payment'));
        const b = await bounds('c_payment');
        const corner = await at(b.x + b.w, b.y + b.h);
        await drag(corner, { x: corner.x + 45, y: corner.y + 32 });
        let m = await model();
        const grown = node(m, 'c_payment');
        check('dragging the south-east handle resizes the node on the grid',
            grown.w > b.w && grown.h > b.h && grown.w % 10 === 0 && grown.h % 10 === 0 && grown.x === b.x && grown.y === b.y, `${b.w}×${b.h} → ${grown.w}×${grown.h}`);
        // far past the opposite corner, out of the canvas and out of the window
        const corner2 = await at(grown.x + grown.w, grown.y + grown.h);
        await drag(corner2, { x: corner2.x - 900, y: corner2.y - 900 });
        m = await model();
        const shrunk = node(m, 'c_payment');
        const laidOut = await bounds('c_payment');
        check('a node cannot be resized below what its content needs', shrunk.w >= 60 && shrunk.h >= 40 && shrunk.w === laidOut.w && shrunk.h === laidOut.h,
            `stored ${shrunk.w}×${shrunk.h}, drawn ${laidOut.w}×${laidOut.h}`);
        // a press on the canvas never starts a text selection, or the browser would turn the next drag into a
        // native drag-and-drop of that selection and cancel the gesture
        const selected = await S(() => String(window.getSelection()));
        const again = await centre('c_customer');
        const xBefore = node(m, 'c_customer').x;
        await drag(again, { x: again.x + 60, y: again.y });
        m = await model();
        check('a drag that leaves the canvas selects no page text and the next gesture still works', selected === '' && node(m, 'c_customer').x > xBefore, `selection "${selected.slice(0, 20)}"`);
    });

    /* ── palette → add, connect (rules), in-place rename, form apply, delete ── */
    await section('add & connect', async () => {
        await load('class-diagram');
        await S(() => window.__umlStudio.controller.getCanvas().zoomBy(0.75));
        await settle();
        const palette = await S(() => [...document.querySelectorAll('[data-tool-node="palette-elements"] button')].map((b) => b.getAttribute('data-item-id')));
        const rules = JSON.parse(readFileSync(new URL('../../src/frontend/uml/model/diagram-rules.json', import.meta.url), 'utf8'));
        // (custom shapes have a list of their own: one entry per shape of the library, not one entry for the kind)
        const library = new Set(rules.libraryKinds.kinds);
        check('the palette lists exactly what diagram-rules.json allows in a class diagram',
            JSON.stringify(palette) === JSON.stringify(['select', ...rules.diagrams.class.elements.filter((kind) => !library.has(kind))]), palette.join(','));

        await pickTool('palette-elements', 'class');
        let m = await model();
        check('clicking a palette entry arms the add tool', m.tool.type === 'add' && m.tool.kind === 'class', JSON.stringify(m.tool));
        const frame = await S(() => window.__umlStudio.controller.getCanvas().getBounds());
        const empty = await at(frame.x + frame.w + 140, frame.y + 120);
        const count = m.elements.length;
        await click(empty);
        m = await model();
        const created = m.elements[m.elements.length - 1];
        check('clicking the canvas creates the element with its default name and selects it',
            m.elements.length === count + 1 && created.kind === 'class' && created.name === 'Class1' && m.selection[0] === created.id && m.tool.type === 'select',
            `${created.id} "${created.name}"`);

        await pickTool('palette-relations', 'relation:generalization');
        const from = await centre(created.id);
        await drag(from, await centre('c_product'));
        m = await model();
        const rel = m.relations[m.relations.length - 1];
        check('dragging with a relation tool connects two elements',
            rel.kind === 'generalization' && rel.source === created.id && rel.target === 'c_product' && m.selection[0] === rel.id, `${rel.source} → ${rel.target}`);

        const relCount = m.relations.length;
        const undoBefore = m.undo;
        await pickTool('palette-relations', 'relation:realization');
        await drag(await centre(created.id), await centre('c_item'));
        m = await model();
        const warning = await S(() => document.querySelector('.notification-item.warning .notification-message')?.textContent || '');
        check('a connection the rules forbid is rejected, explained and leaves no undo step',
            m.relations.length === relCount && m.undo === undoBefore && warning.length > 0, warning);
        await page.keyboard.press('Escape');

        // in-place rename
        const c = await centre(created.id);
        await page.mouse.dblclick(c.x, c.y);
        await page.waitForSelector('.uml-diagram__inline-editor', { timeout: 5000 });
        await page.keyboard.type('Invoice');
        await page.keyboard.press('Enter');
        await settle();
        m = await model();
        check('double-click edits the name in place; Enter commits', el(m, created.id).name === 'Invoice', el(m, created.id).name);
        await page.mouse.dblclick(c.x, c.y);
        await page.waitForSelector('.uml-diagram__inline-editor', { timeout: 5000 });
        await page.keyboard.type('Discarded');
        await page.keyboard.press('Escape');
        await settle();
        m = await model();
        const editorGone = await S(() => !document.querySelector('.uml-diagram__inline-editor'));
        check('Escape abandons the in-place edit', el(m, created.id).name === 'Invoice' && editorGone);

        // property form: UML text for members, toggles, Save
        await click(c);
        await waitForm('attributes');
        await page.fill(`${formField('attributes')} textarea`, '- id : UUID {readOnly}\n+ /total : Money = 0');
        await page.fill(`${formField('operations')} textarea`, '+ send(to : Address) : Boolean');
        await page.click(`${formField('isAbstract')} .toggle-switch`);
        await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save');
        await settle();
        m = await model();
        const edited = el(m, created.id);
        check('the form parses UML member syntax into the model',
            edited.isAbstract === true && edited.attributes?.length === 2 && edited.attributes[1].isDerived === true && edited.attributes[0].isReadOnly === true
            && edited.operations?.[0]?.params?.[0]?.type === 'Address' && edited.operations[0].returnType === 'Boolean',
            JSON.stringify(edited.attributes));
        const tall = await bounds(created.id);
        check('the canvas redraws the edited members', tall.h > 90, `node height ${tall.h}`);

        await page.fill(`${formField('attributes')} textarea`, '+ : broken');
        await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save');
        await settle();
        m = await model();
        const error = await S(() => document.querySelector('.notification-item.error .notification-message')?.textContent || '');
        check('a member line that does not parse is refused with its line number', el(m, created.id).attributes.length === 2 && /1/.test(error), error);

        // delete with cascade
        await click(await centre(created.id));
        await page.keyboard.press('Delete');
        await settle();
        m = await model();
        check('Delete removes the element and the relations attached to it',
            !el(m, created.id) && !m.relations.some((r) => r.source === created.id) && m.selection.length === 0);
    });

    /* ── edge waypoints ── */
    await section('waypoints', async () => {
        await load('class-diagram');
        const b = await bounds('r_card_gen');
        const mid = await at(b.x + b.w / 2, b.y + b.h / 2);
        await click(mid);
        let m = await model();
        check('clicking a line selects the relation', m.selection[0] === 'r_card_gen', m.selection.join(','));
        await drag(mid, { x: mid.x + 70, y: mid.y });
        m = await model();
        const view = m.diagram.edges.find((e) => e.ref === 'r_card_gen');
        check('dragging the midpoint handle adds a waypoint', view.waypoints?.length === 1 && view.waypoints[0].x % 10 === 0, JSON.stringify(view.waypoints));
        const wp = await at(view.waypoints[0].x, view.waypoints[0].y);
        await page.mouse.dblclick(wp.x, wp.y);
        await settle();
        m = await model();
        check('double-clicking a waypoint removes it', !m.diagram.edges.find((e) => e.ref === 'r_card_gen').waypoints);
    });

    /* ── marquee, pan, wheel zoom ── */
    await section('view', async () => {
        await load('class-diagram');
        const a = await bounds('c_customer');
        const o = await bounds('c_order');
        const b = await bounds('c_item');
        const from = await at(a.x - 15, Math.min(a.y, o.y, b.y) - 15);
        const to = await at(b.x + b.w + 15, Math.max(a.y + a.h, o.y + o.h, b.y + b.h) + 15);
        await drag(from, to, { modifiers: ['Shift'] });
        let m = await model();
        check('Shift+drag on empty space selects what the rectangle encloses',
            ['c_customer', 'c_order', 'c_item', 'r_customer_order', 'r_order_item'].every((id) => m.selection.includes(id))
            && !['c_payment', 'c_product', 'c_card', 'r_card_gen'].some((id) => m.selection.includes(id)), m.selection.join(','));
        await page.keyboard.press('Escape');

        const frame = await S(() => window.__umlStudio.controller.getCanvas().getBounds());
        await S(() => window.__umlStudio.controller.getCanvas().zoomBy(0.75));
        const before = await S(() => window.__umlStudio.controller.getCanvas().getView());
        const empty = await at(frame.x + frame.w + 100, frame.y + 60);
        await drag(empty, { x: empty.x - 60, y: empty.y + 40 });
        const panned = await S(() => window.__umlStudio.controller.getCanvas().getView());
        m = await model();
        check('dragging empty space pans the view without touching the document',
            Math.abs(panned.tx - before.tx + 60) < 1 && Math.abs(panned.ty - before.ty - 40) < 1 && m.undo === 0 && !m.dirty, `${panned.tx - before.tx},${panned.ty - before.ty}`);
        await page.mouse.move(empty.x, empty.y);
        await page.mouse.wheel(0, -120);
        await settle();
        const zoomed = await S(() => window.__umlStudio.controller.getCanvas().getView());
        check('the wheel zooms around the pointer', zoomed.scale > panned.scale, `${panned.scale.toFixed(3)} → ${zoomed.scale.toFixed(3)}`);
    });

    /* ── nesting in containers ── */
    await section('containers', async () => {
        await load('usecase-diagram');
        const subject = await bounds('s_shop');
        const spot = await S(([x0, y0, w, h]) => {
            const canvas = window.__umlStudio.controller.getCanvas();
            const v = canvas.getView();
            for (let y = y0 + h - 40; y > y0 + 40; y -= 20) {
                for (let x = x0 + 60; x < x0 + w - 60; x += 20) {
                    const probe = (dx, dy) => canvas._hitTest((x + dx) * v.scale + v.tx, (y + dy) * v.scale + v.ty)?.data?.id;
                    if ([[0, 0], [-70, -25], [70, 25], [-70, 25], [70, -25]].every(([dx, dy]) => probe(dx, dy) === 's_shop')) return { x, y };
                }
            }
            return null;
        }, [subject.x, subject.y, subject.w, subject.h]);
        await pickTool('palette-elements', 'usecase');
        await click(await at(spot.x, spot.y));
        let m = await model();
        const uc = m.elements[m.elements.length - 1];
        check('an element dropped inside a container becomes its member', el(m, 's_shop').members.includes(uc.id), uc.id);

        const start = await centre(uc.id);
        const outside = await at(subject.x + subject.w + 160, subject.y + 40);
        await drag(start, outside, { steps: 10 });
        m = await model();
        check('dragging it out removes the membership', !el(m, 's_shop').members.includes(uc.id));

        const members = el(m, 's_shop').members;
        const beforePos = Object.fromEntries(m.diagram.nodes.map((n) => [n.ref, n.x]));
        // grab the container by its name band (top edge), which no member covers
        const grip = await at(subject.x + subject.w / 2, subject.y + 12);
        await drag(grip, { x: grip.x + 60, y: grip.y });
        m = await model();
        const moved = m.diagram.nodes.filter((n) => n.x !== beforePos[n.ref]).map((n) => n.ref);
        check('moving a container carries its members and nothing else',
            moved.length === members.length + 1 && members.every((id) => moved.includes(id)) && moved.includes('s_shop'), `${moved.length} moved`);
    });

    /* ── sequence diagram: semantic editing ── */
    await section('sequence', async () => {
        await load('sequence-diagram');
        const seq = () => S(() => {
            const { controller } = window.__umlStudio;
            const layout = controller.getCanvas()._ensureLayout().sequence;
            return {
                lifelines: Object.fromEntries(layout.lifelines.map((l) => [l.id, { cx: l.cx, top: l.tailTop, bottom: l.tailBottom, head: l.headRect }])),
                messages: Object.fromEntries(layout.messages.map((x) => [x.id, x.y])),
                order: layout.messages.map((x) => x.id),
            };
        });
        let s = await seq();
        const palette = await S(() => [...document.querySelectorAll('[data-tool-node="palette-elements"] button')].map((b) => b.getAttribute('data-item-id')));
        check('a sequence diagram offers lifelines and one tool per message kind',
            ['lifeline', 'message:sync', 'message:reply', 'message:lost', 'fragment', 'stateInvariant'].every((id) => palette.includes(id)), palette.join(','));

        await pickTool('palette-elements', 'message:async');
        const y = (s.messages.m01 + s.messages.m02) / 2;
        await drag(await at(s.lifelines.ll_ui.cx, y), await at(s.lifelines.ll_service.cx, y));
        let m = await model();
        const msg = m.elements.find((e) => e.kind === 'message' && e.id.startsWith('message_'));
        s = await seq();
        const i = s.order.indexOf(msg?.id);
        check('dragging between two lifelines adds a message at that height',
            !!msg && msg.messageKind === 'async' && msg.source === 'll_ui' && msg.target === 'll_service' && s.order[i - 1] === 'm01' && s.order[i + 1] === 'm02',
            s.order.slice(0, 5).join(' '));

        // reorder: drag m01 below m02
        const m01 = await at((s.lifelines.ll_customer.cx + s.lifelines.ll_ui.cx) / 2, s.messages.m01);
        const below = await at((s.lifelines.ll_customer.cx + s.lifelines.ll_ui.cx) / 2, s.messages.m02 + 12);
        await drag(m01, below, { steps: 10 });
        s = await seq();
        check('dragging a message vertically reorders it on the time axis', s.order.indexOf('m01') > s.order.indexOf('m02'), s.order.slice(0, 5).join(' '));

        // lifeline: horizontal move only
        const head = s.lifelines.ll_repo.head;
        const grab = await at(head.x + head.w / 2, head.y + head.h / 2);
        const cxBefore = s.lifelines.ll_repo.cx;
        const gatewayBefore = s.lifelines.ll_gateway.cx;
        await drag(grab, { x: grab.x + 50, y: grab.y + 40 });
        s = await seq();
        check('a lifeline moves along the horizontal axis only and leaves the others alone',
            s.lifelines.ll_repo.cx > cxBefore + 20 && s.lifelines.ll_gateway.cx === gatewayBefore && Math.abs(s.lifelines.ll_repo.head.y - head.y) < 0.01,
            `${cxBefore} → ${s.lifelines.ll_repo.cx}`);

        // combined fragment around the nearest message
        await page.keyboard.press('Escape');
        await pickTool('palette-elements', 'fragment');
        await click(await at((s.lifelines.ll_ui.cx + s.lifelines.ll_customer.cx) / 2, s.messages.m13 - 6));
        m = await model();
        const frag = m.elements.find((e) => e.kind === 'fragment' && e.id.startsWith('fragment_'));
        check('the fragment tool wraps the message under the pointer', frag?.operator === 'opt' && JSON.stringify(frag.operands) === '[{"messages":["m13"]}]', JSON.stringify(frag?.operands));

        // lost message needs no target; a sync message does
        await pickTool('palette-elements', 'message:lost');
        const free = await at(s.lifelines.ll_repo.cx + 160, s.messages.m12);
        await drag(await at(s.lifelines.ll_repo.cx, s.messages.m12), free);
        m = await model();
        const lost = m.elements.find((e) => e.kind === 'message' && e.messageKind === 'lost' && e.id.startsWith('message_'));
        check('a lost message may end in empty space', !!lost && lost.target === null && lost.source === 'll_repo');
        const count = m.elements.length;
        await pickTool('palette-elements', 'message:sync');
        await drag(await at(s.lifelines.ll_repo.cx, s.messages.m10), free);
        m = await model();
        check('a synchronous message that ends nowhere is not created', m.elements.length === count);
        const issues = await S(() => window.__umlStudio.controller.getDocument() && window.__umlStudio.pageRenderer.getRenderer().getComponent('issues-list')._records.length);
        check('the edited sequence diagram is still a valid document', issues === 0, `${issues} issue(s)`);
    });

    /* ── advanced notation: border hosts, duration constraint, continuation, gate ── */
    await section('advanced notation', async () => {
        await load('activity-advanced');
        const host = await bounds('act_handover');
        await pickTool('palette-elements', 'pin');
        await click(await at(host.x + host.w, host.y + host.h / 2));
        let m = await model();
        const pin = m.elements[m.elements.length - 1];
        check('a pin dropped on the border of an action attaches to that action',
            pin.kind === 'pin' && (el(m, 'act_handover').members || []).includes(pin.id) && !(el(m, 'p_ship').members || []).includes(pin.id), JSON.stringify(el(m, 'act_handover').members));
        const pinBefore = node(m, pin.id), hostBefore = node(m, 'act_handover');
        const grip = await at(host.x + 30, host.y + host.h / 2);
        await drag(grip, { x: grip.x - 30, y: grip.y + 40 });
        m = await model();
        const dx = node(m, 'act_handover').x - hostBefore.x, dy = node(m, 'act_handover').y - hostBefore.y;
        check('…and rides along when the action moves', dx !== 0 && node(m, pin.id).x - pinBefore.x === dx && node(m, pin.id).y - pinBefore.y === dy, `Δ ${dx},${dy}`);
        const other = await centre('act_refund');
        await drag(other, await centre('act_handover'), { steps: 10 });
        m = await model();
        check('an action dropped on another action is not nested in it (only border nodes attach)', !(el(m, 'act_handover').members || []).includes('act_refund'));

        await load('sequence-advanced');
        const seq = () => S(() => {
            const layout = window.__umlStudio.controller.getCanvas()._ensureLayout().sequence;
            return {
                lifelines: Object.fromEntries(layout.lifelines.map((l) => [l.id, l.cx])),
                messages: Object.fromEntries(layout.messages.map((x) => [x.id, { y: x.y, x: (x.points[0].x + x.points[x.points.length - 1].x) / 2, gate: x.gate, x1: x.points[0].x, x2: x.points[x.points.length - 1].x }])),
                durations: layout.durations.map((d) => d.id), continuations: layout.continuations.map((c) => c.id),
                frame: window.__umlStudio.controller.getCanvas()._ensureLayout().frame.rect,
            };
        });
        let s = await seq();
        await click(await at(s.messages.m2.x, s.messages.m2.y));
        await page.keyboard.down('Shift');
        await click(await at(s.messages.m5.x, s.messages.m5.y));
        await page.keyboard.up('Shift');
        m = await model();
        check('Shift+click adds a second message to the selection', JSON.stringify(m.selection) === '["m2","m5"]', m.selection.join(','));
        await pickTool('palette-elements', 'durationConstraint');
        await click(await at(s.lifelines.ll_api, (s.messages.m2.y + s.messages.m5.y) / 2));
        m = await model();
        const dc = m.elements[m.elements.length - 1];
        s = await seq();
        check('a duration constraint is placed between the two selected messages on the clicked lifeline',
            dc.kind === 'durationConstraint' && dc.source === 'm2' && dc.target === 'm5' && JSON.stringify(dc.covered) === '["ll_api"]' && s.durations.includes(dc.id),
            `${dc.source}…${dc.target} on ${dc.covered}`);

        await page.keyboard.press('Escape');
        await pickTool('palette-elements', 'continuation');
        await click(await at(s.lifelines.ll_db, (s.messages.m7.y + s.messages.m8.y) / 2));
        m = await model();
        const cont = m.elements[m.elements.length - 1];
        s = await seq();
        check('a continuation is placed on the time axis of the lifeline under the pointer',
            cont.kind === 'continuation' && JSON.stringify(cont.covered) === '["ll_db"]' && s.continuations.includes(cont.id), JSON.stringify(cont));

        // a message that leaves through a gate: draw it as lost, then mark its end as a gate in the form
        await pickTool('palette-elements', 'message:lost');
        const y = s.messages.g_out.y + 30;
        await drag(await at(s.lifelines.ll_db, y), await at(s.lifelines.ll_db + 120, y));
        m = await model();
        const out = m.elements.find((e) => e.kind === 'message' && e.id.startsWith('message_'));
        await waitForm('targetGate');
        await page.click(`${formField('targetGate')} .toggle-switch`);
        await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save');
        await settle();
        m = await model();
        s = await seq();
        const drawn = s.messages[out.id];
        check('marking the free end as a gate puts it on the frame border',
            el(m, out.id).targetGate === true && drawn.gate?.end === 'target' && Math.abs(drawn.x2 - (s.frame.x + s.frame.w)) < 0.5, `end x ${drawn?.x2}, frame right ${s.frame.x + s.frame.w}`);
        const issues = await S(() => window.__umlStudio.pageRenderer.getRenderer().getComponent('issues-list')._records.length);
        check('the document is still valid after these edits', issues === 0, `${issues} issue(s)`);
    });

    /* ── timing & communication ── */
    await section('timing & communication', async () => {
        await load('timing-diagram');
        const rows = await S(() => {
            const t = window.__umlStudio.controller.getCanvas()._ensureLayout().timing;
            return { plot: t.plot, rows: Object.fromEntries(t.rows.map((r) => [r.id, r.rect])) };
        });
        await pickTool('palette-elements', 'message:async');
        const x = rows.plot.x + 6.5 * 50;
        await drag(await at(x, rows.rows.ll_ui.y + 40), await at(x, rows.rows.ll_gw.y + 40));
        let m = await model();
        const tm = m.elements.find((e) => e.kind === 'message' && e.id.startsWith('message_'));
        check('timing: a message dragged between two rows takes its time from the axis', tm?.time === 6.5 && tm.source === 'll_ui' && tm.target === 'll_gw', `time ${tm?.time}`);

        await load('communication-diagram');
        await pickTool('palette-elements', 'message:sync');
        await drag(await centre('ll_c'), await centre('ll_repo'));
        m = await model();
        const cm = m.elements[m.elements.length - 1];
        const link = m.relations[m.relations.length - 1];
        check('communication: a message between unlinked lifelines creates the link it travels along',
            cm.kind === 'message' && cm.sequenceNumber === '6' && link.kind === 'link' && link.source === 'll_c' && link.target === 'll_repo',
            `${cm.sequenceNumber}: ${link.source} — ${link.target}`);
    });

    /* ── read-only diagrams (decision D2) ── */
    await section('read-only', async () => {
        await load('class-diagram');
        await waitForm('diagramEditable');
        await page.click(`${formField('diagramEditable')} .toggle-switch`);
        await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save');
        await settle();
        let m = await model();
        const palette = await S(() => document.querySelectorAll('[data-tool-node="palette-elements"] button').length);
        check('editable is an attribute of the diagram: switching it off empties the palette', m.diagram.editable === false && m.editable === false && palette === 1, `${palette} tool(s)`);
        const p = await centre('c_product');
        const before = node(m, 'c_product');
        const undo = m.undo;
        await drag(p, { x: p.x + 80, y: p.y + 40 });
        m = await model();
        check('a read-only diagram ignores drags (it pans instead) and Delete', node(m, 'c_product').x === before.x && m.undo === undo && m.selection.length === 0);
        const tip = await S(() => {
            const canvas = window.__umlStudio.controller.getCanvas();
            return canvas.getTooltip(canvas._ensurePlan().hits.find((h) => h.elementKind === 'class'));
        });
        check('read-only diagrams show the localised hover tooltip', Array.isArray(tip) && tip[0].label === '類別', JSON.stringify(tip?.[0]));
        await waitForm('diagramEditable');
        await page.click(`${formField('diagramEditable')} .toggle-switch`);
        await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save');
        await settle();
        m = await model();
        check('switching it back on restores editing', m.editable === true && m.diagram.editable === true);
    });

    /* ── side tabs: outline, JSON, issues ── */
    await section('side tabs', async () => {
        await load('class-diagram');
        const tab = (text) => page.click(`[data-tool-node="side"] .tab-button:has-text("${text}")`);
        await tab('大綱');
        await settle();
        const outline = await S(() => {
            const tree = window.__umlStudio.pageRenderer.getRenderer().getComponent('outline-tree');
            return { roots: tree.data.length, first: tree.data[0]?.id, groups: tree.data[0]?.children?.map((c) => c.children.length) };
        });
        check('the outline lists the diagram with its elements and relations', outline.roots === 1 && outline.first === 'd:d_domain' && JSON.stringify(outline.groups) === '[9,8]', JSON.stringify(outline));
        await run('uml.outline-select', { id: 'i:c_payment@d_domain' });
        await settle();
        let m = await model();
        check('choosing an outline entry selects the item on the canvas', m.selection[0] === 'c_payment');

        await tab('JSON');
        await settle();
        const text = await S(() => window.__umlStudio.pageRenderer.getRenderer().getComponent('json-text').getValue());
        check('the JSON tab shows the document itself', text.includes('"format": "uml4agent"') && text.includes('"c_payment"'), `${text.length} chars`);
        await S((value) => window.__umlStudio.pageRenderer.getRenderer().getComponent('json-text').setValue(value), text.replace('"name": "Payment"', '"name": "Settlement"'));
        await page.click('[data-tool-node="json-apply"] button');
        await settle();
        m = await model();
        check('editing the JSON and applying it updates the model (one undo step)', el(m, 'c_payment').name === 'Settlement' && m.undo === 1);
        await S((value) => window.__umlStudio.pageRenderer.getRenderer().getComponent('json-text').setValue(value), text.replace('"kind": "class"', '"kind": "klass"'));
        await page.click('[data-tool-node="json-apply"] button');
        await settle();
        m = await model();
        check('JSON that breaks the schema is refused', el(m, 'c_payment').name === 'Settlement' && m.undo === 1 && el(m, 'c_order').kind === 'class');
        await S(() => window.__umlStudio.pageRenderer.getRenderer().getComponent('json-text').setValue('{ not json'));
        await page.click('[data-tool-node="json-apply"] button');
        await settle();
        m = await model();
        check('malformed JSON is refused', m.elements.length === 9);

        // a dangling reference introduced by hand shows up in the issue list
        await S(() => {
            const { controller } = window.__umlStudio;
            const doc = JSON.parse(JSON.stringify(controller.getDocument()));
            doc.model.relations[0].target = 'ghost';
            controller.openDocument(doc, { quiet: true });
        });
        await settle();
        const issues = await S(() => {
            const r = window.__umlStudio.pageRenderer.getRenderer();
            return { count: r.getComponent('issues-list')._records.length, badge: document.querySelector('[data-tool-node="side"] .tab-badge')?.textContent || '' };
        });
        check('validation issues are listed and counted on the tab', issues.count >= 1 && issues.badge === String(issues.count), JSON.stringify(issues));
        await tab('屬性');
    });

    /* ── diagrams: add / remove ── */
    await section('diagrams', async () => {
        await load('class-diagram');
        await run('uml.add-diagram', 'sequence');
        await settle();
        let m = await model();
        check('adding a diagram switches to it', m.diagrams === 2 && m.diagram.type === 'sequence' && Array.isArray(m.diagram.lifelines), m.diagram.name);
        // an empty diagram is shown at the maximum fit scale: place by screen position, well inside the canvas
        const area = await S(() => { const r = window.__umlStudio.controller.getCanvas().canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
        await pickTool('palette-elements', 'lifeline');
        await click({ x: area.x + area.w * 0.3, y: area.y + area.h * 0.3 });
        await pickTool('palette-elements', 'lifeline');
        await click({ x: area.x + area.w * 0.7, y: area.y + area.h * 0.3 });
        m = await model();
        const lifelines = m.diagram.lifelines.map((l) => l.ref);
        check('lifelines are added to the new sequence diagram', lifelines.length === 2 && m.diagram.lifelines[1].x > m.diagram.lifelines[0].x, JSON.stringify(m.diagram.lifelines));
        const elements = m.elements.length;
        await run('uml.remove-diagram');
        await page.waitForSelector('.modal-backdrop [role="dialog"] button', { timeout: 5000 });
        await page.click('.modal-backdrop [role="dialog"] button:has-text("確認")');
        await settle();
        m = await model();
        check('removing a diagram asks first and purges what only it showed', m.diagrams === 1 && m.diagram.type === 'class' && m.elements.length === elements - 2, `${m.elements.length} elements`);
        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        check('…and the removal can be undone', m.diagrams === 2 && m.elements.length === elements);
    });

    /* ── auto layout ── */
    await section('auto layout', async () => {
        const classes = ['Animal', 'Dog', 'Cat', 'Puppy', 'Owner', 'Loner'].map((name) => ({ id: `c_${name.toLowerCase()}`, kind: 'class', name }));
        const gen = (a, b) => ({ id: `g_${a}_${b}`, kind: 'generalization', source: `c_${a}`, target: `c_${b}` });
        const relations = [gen('dog', 'animal'), gen('cat', 'animal'), gen('puppy', 'dog'), { id: 'a_owner_dog', kind: 'association', source: 'c_owner', target: 'c_dog' }];
        await openDocument({
            format: 'uml4agent', formatVersion: 1, meta: { name: 'Layout' }, model: { elements: classes, relations },
            diagrams: [{ id: 'd_1', type: 'class', name: 'Zoo', frame: { show: true }, nodes: classes.map((c) => ({ ref: c.id, x: 100, y: 100 })), edges: relations.map((r) => ({ ref: r.id })) }],
        });
        await run('uml.auto-layout');
        await settle();
        const rects = await S(() => window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.map((n) => ({ id: n.id, ...n.rect })));
        const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        const clashes = [];
        rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => { if (overlap(a, b)) clashes.push(`${a.id}/${b.id}`); }));
        const yOf = Object.fromEntries(rects.map((r) => [r.id, r.y]));
        check('auto layout separates every node', clashes.length === 0, clashes.join(' '));
        check('…with superclasses above their subclasses', yOf.c_animal < yOf.c_dog && yOf.c_dog < yOf.c_puppy && yOf.c_animal < yOf.c_cat, JSON.stringify(yOf));
        let m = await model();
        check('…as one undoable step', m.undo === 1);

        await load('activity-diagram');
        await run('uml.auto-layout');
        await settle();
        const lanes = await S(() => {
            const { controller } = window.__umlStudio;
            const doc = controller.getDocument();
            const nodes = Object.fromEntries(controller.getCanvas()._ensureLayout().nodes.map((n) => [n.id, n.rect]));
            const out = [];
            for (const p of doc.model.elements.filter((e) => e.kind === 'partition')) {
                for (const id of p.members) {
                    const lane = nodes[p.id], n = nodes[id];
                    if (n.x < lane.x || n.x + n.w > lane.x + lane.w || n.y < lane.y || n.y + n.h > lane.y + lane.h) out.push(`${id}∉${p.id}`);
                }
            }
            return out;
        });
        check('activity partitions become swim lanes that still contain their members', lanes.length === 0, lanes.join(' '));

        await load('sequence-diagram');
        await run('uml.auto-layout');
        m = await model();
        const layoutDisabled = await S(() => document.querySelector('[data-tool-node="auto-layout"] button').disabled);
        check('semantic diagrams (sequence, timing) have nothing to arrange', m.undo === 0 && !m.dirty && layoutDisabled === true);
    });

    /* ── exports ── */
    await section('exports', async () => {
        await load('class-diagram');
        const download = async (nodeId) => {
            const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click(`[data-tool-node="${nodeId}"] button`)]);
            return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
        };
        const json = await download('export-json');
        const parsed = JSON.parse(json.bytes.toString('utf8'));
        check('JSON export downloads the document', json.name === 'Order_System.uml.json' && parsed.format === 'uml4agent' && parsed.model.elements.length === 9, json.name);
        const png = await download('export-png');
        check('PNG export downloads a 2× image of the diagram', png.name.endsWith('@2x.png') && png.bytes.subarray(1, 4).toString('latin1') === 'PNG' && png.bytes.length > 20000, `${png.name} · ${png.bytes.length} bytes`);
        const zip = await download('export-zip');
        const listing = zip.bytes.toString('latin1');
        check('ZIP export bundles the JSON and one PNG per diagram',
            zip.name === 'Order_System.zip' && zip.bytes.subarray(0, 2).toString('latin1') === 'PK' && listing.includes('Order_System.uml.json')
            && listing.includes('diagrams/Domain_Model.png') && listing.includes('manifest.json') && listing.includes('"generator": "Uml4Agent"'),
            `${zip.name} · ${zip.bytes.length} bytes`);

        await S(() => {
            window.__printed = null;
            window.print = () => {
                const target = document.querySelector('[data-b4a-print-target]');
                window.__printed = { page: target?.getAttribute('data-b4a-page') || '', image: !!target?.querySelector('img')?.naturalWidth, title: target?.querySelector('h2')?.textContent || '' };
            };
        });
        await page.click('[data-tool-node="export-pdf"] button');
        await page.waitForFunction(() => window.__printed !== null, null, { timeout: 10000 });
        const printed = await S(() => window.__printed);
        check('PDF export prints the diagram through PrintLayout on one landscape page', printed.page === 'a4-landscape-10mm' && printed.image && printed.title === 'Order System', JSON.stringify(printed));
        await S(() => window.dispatchEvent(new Event('afterprint')));
        await settle();
        const leftover = await S(() => document.querySelector('[data-tool-node="print-slot"]').childElementCount);
        check('…and the print layout removes itself afterwards', leftover === 0, `${leftover} node(s) left`);

        await S(() => {
            window.__clip = null;
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: { write: async (items) => { const blob = await items[0].getType('image/png'); window.__clip = { types: items[0].types, size: blob.size, mime: blob.type }; } },
            });
        });
        await page.click('[data-tool-node="copy-png"] button');
        await page.waitForFunction(() => window.__clip !== null, null, { timeout: 10000 });
        const clip = await S(() => window.__clip);
        const copied = await S(() => document.querySelector('.notification-item.success .notification-message')?.textContent || '');
        check('the diagram is handed to the Clipboard API as a PNG image', clip.types.includes('image/png') && clip.mime === 'image/png' && clip.size > 20000 && copied.length > 0, JSON.stringify(clip));

        // export options: a dialog rendered from the form definition; the choice is kept per browser
        const pngWidth = (bytes) => bytes.readUInt32BE(16);
        await S(() => window.__umlStudio.controller.dismissNotifications());
        await page.click('[data-tool-node="export-options"] button');
        const scaleField = '.uml-export-options .form-field[data-field="pngScale"]';
        await page.waitForSelector(`${scaleField} .dropdown__input`, { timeout: 10000 });
        const optionFields = await S(() => [...document.querySelectorAll('.uml-export-options .form-field')].map((f) => f.getAttribute('data-field')));
        check('the export options dialog is rendered from uml-element-forms.json', JSON.stringify(optionFields) === JSON.stringify(['pngScale', 'pngBounds', 'exportTheme', 'pdfPageSize', 'pdfOrientation', 'pdfMargin']), optionFields.join(','));
        await page.click(`${scaleField} .dropdown__input`);
        await page.click(`${scaleField} .dropdown__menu >> text="3x"`);
        await page.click('.uml-export-options .dynamic-form__footer .basic-btn--save');
        await settle();
        const chosen = await S(() => ({
            options: window.__umlStudio.controller.getExportOptions(), stored: JSON.parse(localStorage.getItem('uml4agent.export') || '{}'),
            open: !!document.querySelector('.uml-export-options'),
        }));
        check('saving the dialog changes the export settings, stores them and closes it', chosen.options.scale === 3 && chosen.stored.scale === 3 && !chosen.open, JSON.stringify(chosen.options));
        await S(() => window.__umlStudio.controller.dismissNotifications());
        await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        const png3 = await download('export-png');
        check('the next PNG uses the chosen scale', png3.name.endsWith('@3x.png') && pngWidth(png3.bytes) === Math.round((pngWidth(png.bytes) * 3) / 2), `${pngWidth(png.bytes)} px → ${pngWidth(png3.bytes)} px`);
        await S(() => window.__umlStudio.controller.setExportOptions({ scale: 2 }));

        // save to a file: the first save asks where, later saves write to the same file
        await S(() => {
            window.__picker = [];
            window.__writes = [];
            window.showSaveFilePicker = async (options) => {
                window.__picker.push(options.suggestedName);
                return { name: 'order.uml.json', createWritable: async () => ({ write: async (data) => { window.__writes.push(String(data)); }, close: async () => {} }) };
            };
        });
        await click(await centre('c_product'));
        await page.keyboard.press('ArrowDown');
        await settle();
        await page.click('[data-tool-node="save-file"] button');
        await page.waitForFunction(() => window.__writes.length === 1, null, { timeout: 10000 });
        await click(await centre('c_product'));   // the toolbar button took the keyboard focus
        await page.keyboard.press('ArrowDown');
        await settle();
        await page.click('[data-tool-node="save-file"] button');
        await page.waitForFunction(() => window.__writes.length === 2, null, { timeout: 10000 });
        const file = await S(() => ({ picker: window.__picker, writes: window.__writes, dirty: window.__umlStudio.controller.isDirty() }));
        const yOf = (text) => JSON.parse(text).diagrams[0].nodes.find((n) => n.ref === 'c_product').y;
        check('Save to file asks for the file once, then writes every later save to it',
            file.picker.length === 1 && file.picker[0] === 'Order_System.uml.json' && yOf(file.writes[1]) === yOf(file.writes[0]) + 10 && file.dirty === false,
            `${file.picker.length} prompt(s), y ${yOf(file.writes[0])} → ${yOf(file.writes[1])}`);
        await S(() => { window.showSaveFilePicker = undefined; });
        await load('class-diagram');
        const fallback = await download('save-file');
        check('without the File System Access API the document is downloaded instead', fallback.name === 'Order_System.uml.json' && JSON.parse(fallback.bytes.toString('utf8')).format === 'uml4agent', fallback.name);
    });

    /* ── copy / paste, align / distribute, alignment guides ── */
    await section('clipboard & arrange', async () => {
        await S(() => localStorage.removeItem('uml4agent.clipboard'));
        await load('class-diagram');
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const disabled = () => S(() => Object.fromEntries(['copy', 'paste'].map((id) => [id, document.querySelector(`[data-tool-node="${id}"] button`).disabled])));
        const shiftClick = async (pt) => { await page.keyboard.down('Shift'); await page.mouse.click(pt.x, pt.y); await page.keyboard.up('Shift'); await settle(); };
        const arrange = async (label) => {
            await page.click('[data-tool-node="arrange"] .dropdown__selector');
            await page.click(`[data-tool-node="arrange"] .dropdown__option:has-text("${label}")`);
            await settle();
        };
        const byName = (m, name) => m.elements.filter((e) => e.name === name);

        let state = await disabled();
        check('with nothing selected and nothing copied, Copy and Paste are disabled', state.copy && state.paste, JSON.stringify(state));
        await click(await centre('c_product'));
        await page.keyboard.press('Control+c');
        await settle();
        state = await disabled();
        const stored = await S(() => JSON.parse(localStorage.getItem('uml4agent.clipboard') || 'null'));
        check('Ctrl+C copies the selected class: Paste becomes available and the copy is kept for other documents and tabs',
            !state.copy && !state.paste && stored?.format === 'uml4agent-clipboard' && stored.elements.length === 1 && (await toasts()).some((t) => t.includes('1')), JSON.stringify(state));
        let m = await model();
        const original = node(m, 'c_product');
        await page.keyboard.press('Control+v');
        await settle();
        m = await model();
        const first = byName(m, 'Product').find((e) => e.id !== 'c_product');
        check('Ctrl+V pastes a copy two grid steps down and right, selected, as one undo step',
            !!first && node(m, first.id).x === original.x + 20 && node(m, first.id).y === original.y + 20 && JSON.stringify(m.selection) === JSON.stringify([first.id]) && m.undo === 1
            && JSON.stringify(first.attributes) === JSON.stringify(el(m, 'c_product').attributes), `${first?.id} at ${node(m, first?.id)?.x},${node(m, first?.id)?.y}`);
        await page.keyboard.press('Control+v');
        await settle();
        m = await model();
        const second = byName(m, 'Product').find((e) => e.id !== 'c_product' && e.id !== first.id);
        check('pasting again lands one step further, so copies do not pile up', !!second && node(m, second.id).x === original.x + 40 && byName(m, 'Product').length === 3, `${second?.id}`);

        // two classes and the relation between them
        await load('class-diagram');
        await click(await centre('c_order'));
        await shiftClick(await centre('c_item'));
        await page.keyboard.press('Control+c');
        await page.keyboard.press('Control+v');
        await settle();
        m = await model();
        const copies = m.relations.filter((r) => r.id !== 'r_order_item' && r.kind === 'association' && el(m, r.source)?.name === 'Order' && el(m, r.target)?.name === 'OrderItem');
        check('copying two classes takes the association between them along, with its ends',
            m.elements.length === 11 && copies.length === 1 && copies[0].targetEnd.role === 'items' && copies[0].sourceEnd.aggregation === 'composite' && m.selection.length === 2, `${m.elements.length} elements, ${copies.length} copied relation(s)`);
        await click(await centre('c_customer'));
        await page.keyboard.press('Control+d');
        await settle();
        m = await model();
        check('Ctrl+D duplicates the selection without touching the clipboard', byName(m, 'Customer').length === 2 && (await S(() => JSON.parse(localStorage.getItem('uml4agent.clipboard')).elements.length)) === 2);
        const duplicate = byName(m, 'Customer').find((e) => e.id !== 'c_customer').id;
        await page.keyboard.press('Control+x');
        await settle();
        m = await model();
        check('Ctrl+X removes the selection and keeps it on the clipboard', !el(m, duplicate) && (await S(() => JSON.parse(localStorage.getItem('uml4agent.clipboard')).elements[0].name)) === 'Customer');

        // the toolbar buttons, and pasting into another document
        await quiet();
        await openDocument({ format: 'uml4agent', formatVersion: 1, meta: { name: 'Other' }, model: { elements: [], relations: [] }, diagrams: [{ id: 'd_1', type: 'class', name: 'Classes', editable: true, nodes: [], edges: [] }] });
        await page.click('[data-tool-node="paste"] button');
        await settle();
        m = await model();
        check('Paste works across documents', m.elements.length === 1 && m.elements[0].name === 'Customer' && m.elements[0].id === 'class_1', m.elements.map((e) => e.id).join(','));
        await page.click('[data-tool-node="copy"] button');
        await settle();
        check('the Copy button says what it took', (await toasts()).some((t) => t.includes('1')), (await toasts()).join(' | '));

        // a diagram of another kind takes only what it can show; a read-only one takes nothing
        await quiet();
        await load('sequence-diagram');
        await page.click('[data-tool-node="paste"] button');
        await page.waitForFunction(() => !!document.querySelector('.notification-item.warning'), null, { timeout: 5000 }).catch(() => {});
        m = await model();
        check('a sequence diagram refuses a class from the clipboard', !m.elements.some((e) => e.name === 'Customer') && (await toasts()).length > 0, (await toasts()).join(' | '));

        // arrange
        await quiet();
        await load('class-diagram');
        await click(await centre('c_customer'));
        await shiftClick(await centre('c_payment'));
        await shiftClick(await centre('c_card'));
        m = await model();
        const xs = () => ['c_customer', 'c_payment', 'c_card'].map((id) => node(m, id).x);
        const left = Math.min(...xs());
        await arrange('靠左對齊');
        m = await model();
        check('Arrange → Align left lines the selected classes up on the leftmost edge (one undo step)', xs().every((x) => x === left) && m.undo === 1, xs().join(','));
        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        check('…and undo puts them back', new Set(xs()).size > 1, xs().join(','));
        await click(await centre('c_customer'));
        m = await model();
        check('a click on one of several selected shapes, without dragging, selects just that one', JSON.stringify(m.selection) === '["c_customer"]', m.selection.join(','));
        await shiftClick(await centre('c_order'));
        await shiftClick(await centre('c_item'));
        await shiftClick(await centre('c_product'));
        await S(() => { const { controller } = window.__umlStudio; controller.getDocument().diagrams[0].nodes.find((v) => v.ref === 'c_order').x += 30; controller.getCanvas().invalidate(); });
        await arrange('水平等距分佈');
        const gaps = await S(() => {
            const canvas = window.__umlStudio.controller.getCanvas();
            const boxes = ['c_customer', 'c_order', 'c_item', 'c_product'].map((id) => canvas.getItemBounds(id)).sort((a, b) => a.x - b.x);
            return boxes.slice(1).map((b, i) => Math.round(b.x - (boxes[i].x + boxes[i].w)));
        });
        check('Arrange → Distribute horizontally gives the selected classes equal gaps', Math.max(...gaps) - Math.min(...gaps) <= 1, gaps.join(','));
        await quiet();
        await click(await centre('c_customer'));
        await arrange('靠上對齊');
        await page.waitForFunction(() => !!document.querySelector('.notification-item.warning'), null, { timeout: 5000 }).catch(() => {});
        check('aligning needs two shapes: with one selected the menu says so', (await toasts()).some((t) => t.includes('兩個')), (await toasts()).join(' | '));

        // alignment guides: with grid snapping off, a node dropped a few pixels off a neighbour's line is pulled onto it
        await quiet();
        await load('class-diagram');
        await page.click('[data-tool-node="snap-toggle"] .toggle-switch, [data-tool-node="snap-toggle"] label');
        await settle();
        m = await model();
        const row = node(m, 'c_item').y;
        const from = await centre('c_product');
        await drag(from, { x: from.x, y: from.y + 37 * from.scale });
        m = await model();
        const away = node(m, 'c_product').y;
        const again = await centre('c_product');
        const guides = [];
        await page.mouse.move(again.x, again.y);
        await page.mouse.down();
        await page.mouse.move(again.x, again.y - 17 * again.scale, { steps: 3 });
        await page.mouse.move(again.x, again.y - (away - row - 3) * again.scale, { steps: 3 });
        guides.push(await S(() => window.__umlStudio.controller.getCanvas()._editor.gesture?.guides?.length || 0));
        await page.mouse.up();
        await settle();
        m = await model();
        check('with snapping off a drag moves freely…', away !== row && away % 10 !== 0, `y ${row} → ${away}`);
        check('…until an edge comes within reach of a neighbour\'s: a guide appears and the node lands exactly on that line',
            node(m, 'c_product').y === row && guides[0] >= 1, `dropped 3 px off, landed at ${node(m, 'c_product').y} (row ${row}), ${guides[0]} guide(s)`);
        await page.click('[data-tool-node="snap-toggle"] .toggle-switch, [data-tool-node="snap-toggle"] label');
        await settle();
    });

    /* ── connectors as items: labels, ends, routing, members of their own ── */
    await section('connectors', async () => {
        await load('class-connectors');
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const parts = (id) => S((edgeId) => window.__umlStudio.controller.getCanvas().getEdgeParts(edgeId), id);
        const mid = (r) => at(r.x + r.w / 2, r.y + r.h / 2);
        const edgeView = (m, id) => m.diagram.edges.find((v) => v.ref === id);
        const relation = (m, id) => m.relations.find((r) => r.id === id);
        // a point on a segment of an edge (not its middle by default: notes anchored to the edge end exactly there)
        const onLine = async (id, segment = 0, t = 0.3) => { const pts = (await parts(id)).points; return at(pts[segment].x + (pts[segment + 1].x - pts[segment].x) * t, pts[segment].y + (pts[segment + 1].y - pts[segment].y) * t); };
        const saveForm = async () => { await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save'); await settle(); };
        const choose = async (field, label) => {
            await page.click(`${formField(field)} .dropdown__input`);
            await page.click(`${formField(field)} .dropdown__menu >> text="${label}"`);
        };
        const arrange = async (label) => {
            await page.click('[data-tool-node="arrange"] .dropdown__selector');
            await page.click(`[data-tool-node="arrange"] .dropdown__option:has-text("${label}")`);
            await settle();
        };

        // the association that is an entity: its class box selects it, shows its members, and can be dragged
        let enroll = await parts('r_enroll');
        check('an association with members of its own is drawn with its class box', !!enroll.classBox && enroll.classBox.h > 60 && !('name' in enroll.labels), JSON.stringify(enroll.classBox));
        await click(await mid(enroll.classBox));
        let m = await model();
        await waitForm('attributes');
        const fields = await S(() => [...document.querySelectorAll('[data-tool-node="props-form"] .form-field')].map((f) => f.getAttribute('data-field')));
        const memo = await S((sel) => document.querySelector(`${sel} textarea`).value, formField('attributes'));
        check('clicking the box selects the association; its form has attributes and operations like a class, and the connector\'s own settings',
            JSON.stringify(m.selection) === '["r_enroll"]' && fields.includes('attributes') && fields.includes('operations') && fields.includes('routing')
            && fields.includes('sourceAnchorSide') && fields.includes('strokeWidth') && memo.includes('+grade : Grade [0..1]'), `${fields.length} fields · ${memo.slice(0, 22)}`);
        const boxAt = await mid(enroll.classBox);
        await drag(boxAt, { x: boxAt.x + 90 * boxAt.scale, y: boxAt.y + 50 * boxAt.scale });
        m = await model();
        const moved = await parts('r_enroll');
        check('dragging the class box moves it (the line stays) and is one undo step',
            Math.abs(moved.classBox.x - enroll.classBox.x - 90) <= 2 && Math.abs(moved.classBox.y - enroll.classBox.y - 50) <= 2 && edgeView(m, 'r_enroll').labels?.classBox
            && JSON.stringify(moved.points) === JSON.stringify(enroll.points) && m.undo === 1, JSON.stringify(edgeView(m, 'r_enroll').labels));

        // members are edited on the connector itself
        await S((sel) => { const area = document.querySelector(`${sel} textarea`); area.focus(); }, formField('attributes'));
        await page.fill(`${formField('attributes')} textarea`, '+ grade : Grade [0..1]\n+ enrolledAt : Date\n- attempts : int = 1');
        await saveForm();
        m = await model();
        const grown = await parts('r_enroll');
        check('adding an attribute in the form adds it to the association, and the box grows',
            relation(m, 'r_enroll').attributes.length === 3 && relation(m, 'r_enroll').attributes[2].default === '1' && grown.classBox.h > moved.classBox.h, `${relation(m, 'r_enroll').attributes.length} attributes, h ${moved.classBox.h} → ${grown.classBox.h}`);
        await click(await onLine('r_teaches', 0));
        await waitForm('operations');
        await page.fill(`${formField('operations')} textarea`, '+ book(hours : int) : boolean');
        await saveForm();
        m = await model();
        const teaches = await parts('r_teaches');
        check('any association becomes an entity the moment it is given a member', relation(m, 'r_teaches').operations?.length === 1 && !!teaches.classBox && !('name' in teaches.labels), JSON.stringify(teaches.classBox));

        // labels are dragged where they read best
        await load('class-connectors');
        enroll = await parts('r_enroll');
        const role = await mid(enroll.labels.sourceRole);
        await drag(role, { x: role.x + 30 * role.scale, y: role.y - 24 * role.scale });
        m = await model();
        const offset = edgeView(m, 'r_enroll').labels?.sourceRole;
        check('a role label is dragged on its own: the edge is selected and only that label moves',
            !!offset && Math.abs(offset.dx - 30) <= 2 && Math.abs(offset.dy + 24) <= 2 && JSON.stringify(m.selection) === '["r_enroll"]' && !edgeView(m, 'r_enroll').labels.targetRole, JSON.stringify(offset));

        // the ends: fixed to a point of the outline, or led to another node
        await click(await onLine('g_student', 0));
        let gen = await parts('g_student');
        const person = await bounds('c_person');
        const tip = gen.points[gen.points.length - 1];
        const from = await at(tip.x, tip.y);
        await drag(from, await at(person.x + person.w * 0.75, person.y + person.h + 4));
        m = await model();
        gen = await parts('g_student');
        const anchored = edgeView(m, 'g_student').targetAnchor;
        check('dragging an end along its node fixes the connection point there',
            anchored?.side === 'bottom' && Math.abs(anchored.t - 0.75) <= 0.07 && Math.abs(gen.points[gen.points.length - 1].x - (person.x + person.w * anchored.t)) <= 1 && relation(m, 'g_student').target === 'c_person',
            JSON.stringify(anchored));
        const end = gen.points[gen.points.length - 1];
        const endAt = await at(end.x, end.y);
        await page.mouse.dblclick(endAt.x, endAt.y);
        await settle();
        m = await model();
        check('double-clicking the end gives it back to the router', !edgeView(m, 'g_student').targetAnchor, JSON.stringify(edgeView(m, 'g_student')));

        await click(await onLine('r_teaches', 0));
        let line = await parts('r_teaches');
        let last = line.points[line.points.length - 1];
        await drag(await at(last.x, last.y), await centre('c_dept'));
        m = await model();
        check('dragging an end onto another class reconnects the relation to it',
            relation(m, 'r_teaches').target === 'c_dept' && relation(m, 'r_teaches').source === 'c_teacher' && relation(m, 'r_teaches').targetEnd.role === 'room', `${relation(m, 'r_teaches').source} → ${relation(m, 'r_teaches').target}`);
        await quiet();
        await click(await onLine('g_student', 0));
        gen = await parts('g_student');
        await drag(await at(gen.points[0].x, gen.points[0].y), await centre('n_route'));
        await page.waitForFunction(() => !!document.querySelector('.notification-item.warning'), null, { timeout: 5000 }).catch(() => {});
        m = await model();
        check('…unless the rules forbid it: a note cannot be a subclass', relation(m, 'g_student').source === 'c_student' && (await toasts()).length > 0, (await toasts()).join(' | '));

        // routing: automatic goes around what is in the way, and keeps doing so when things move
        await quiet();
        await load('class-connectors');
        const clear = () => S(() => {
            const canvas = window.__umlStudio.controller.getCanvas();
            const pts = canvas.getEdgeParts('r_teaches').points;
            const box = canvas.getItemBounds('c_dept');
            const hits = pts.some((p, i) => i > 0 && Math.max(p.x, pts[i - 1].x) > box.x && Math.min(p.x, pts[i - 1].x) < box.x + box.w && Math.max(p.y, pts[i - 1].y) > box.y && Math.min(p.y, pts[i - 1].y) < box.y + box.h);
            return { hits, straight: pts.every((p, i) => i === 0 || p.x === pts[i - 1].x || p.y === pts[i - 1].y), points: pts.length };
        });
        let route = await clear();
        check('an automatically routed association goes around the class between its ends, at right angles', !route.hits && route.straight && route.points >= 4, JSON.stringify(route));
        const dept = await centre('c_dept');
        await drag(dept, { x: dept.x, y: dept.y + 60 * dept.scale });
        route = await clear();
        check('…and finds a new way when that class is moved', !route.hits && route.straight, JSON.stringify(route));
        await click(await onLine('d_course_room', 0));
        await waitForm('routing');
        await choose('routing', '自動（繞過其他圖形）');
        await choose('targetAnchorSide', '右邊');
        await choose('strokeWidth', '3');
        await saveForm();
        m = await model();
        const dep = await parts('d_course_room');
        const room = await bounds('c_room');
        check('routing, connection side and line width are properties of the connector, set in its form',
            edgeView(m, 'd_course_room').routing === 'auto' && edgeView(m, 'd_course_room').targetAnchor?.side === 'right' && relation(m, 'd_course_room').style?.lineWidth === 3
            && dep.points[dep.points.length - 1].x === room.x + room.w, JSON.stringify(edgeView(m, 'd_course_room')));

        // what can be done to a connector: turn it around, give it back to the automatic layout
        await click(await onLine('r_enroll', 0));
        await arrange('反轉連線方向');
        m = await model();
        check('Arrange → Reverse turns the association around, ends and all',
            relation(m, 'r_enroll').source === 'c_course' && relation(m, 'r_enroll').target === 'c_student' && relation(m, 'r_enroll').sourceEnd.role === 'courses', `${relation(m, 'r_enroll').source} → ${relation(m, 'r_enroll').target}`);
        await click(await onLine('d_course_room', 0));
        await arrange('重設連線');
        m = await model();
        check('Arrange → Reset gives the connector\'s path, ends and labels back to the layout', !edgeView(m, 'd_course_room').targetAnchor && !edgeView(m, 'd_course_room').labels, JSON.stringify(edgeView(m, 'd_course_room')));
        await quiet();
        await click(await centre('c_person'));
        await arrange('反轉連線方向');
        await page.waitForFunction(() => !!document.querySelector('.notification-item.warning'), null, { timeout: 5000 }).catch(() => {});
        check('the connector commands ask for a connector', (await toasts()).some((t) => t.includes('連接線')), (await toasts()).join(' | '));

        // the entity travels: copied with its classes, written as a class in the Code tab
        await quiet();
        await load('class-connectors');
        await click(await centre('c_student'));
        await page.keyboard.down('Shift');
        const course = await centre('c_course');
        await page.mouse.click(course.x, course.y);
        await page.keyboard.up('Shift');
        await page.keyboard.press('Control+c');
        await page.keyboard.press('Control+v');
        await settle();
        m = await model();
        const entities = m.relations.filter((r) => r.kind === 'association' && (r.attributes || []).length === 2);
        check('copy and paste keep the members an association carries', entities.length === 2 && entities[1].operations.length === 1, `${entities.length} association(s) with members`);
        await page.keyboard.press('Control+z');
        await settle();
        await S(() => window.__umlStudio.controller.setCodeOptions({ language: 'java', scope: 'document' }));
        await page.click('[data-tool-node="side"] .tab-button:has-text("程式碼")');
        await click(await mid((await parts('r_enroll')).classBox));
        const code = await S(() => ({ hint: document.querySelector('[data-tool-node="code-hint"]').textContent, text: document.querySelector('[data-tool-node="code-preview"] code').textContent }));
        check('in the Code tab the association is a class of its own, referring to the two classes it joins',
            code.hint.includes('Enrollment.java') && code.text.includes('public class Enrollment {') && code.text.includes('private Student student;') && code.text.includes('public Grade grade;'), code.hint);
        await page.click('[data-tool-node="side"] .tab-button:has-text("屬性")');
        await S(() => { localStorage.removeItem('uml4agent.code'); localStorage.removeItem('uml4agent.clipboard'); });
    });

    /* ── code ⇄ model: preview, export, import, write back ── */
    await section('code', async () => {
        await S(() => localStorage.removeItem('uml4agent.code'));
        await load('class-diagram');
        const tab = (text) => page.click(`[data-tool-node="side"] .tab-button:has-text("${text}")`);
        const preview = () => S(() => ({
            code: document.querySelector('[data-tool-node="code-preview"] code')?.textContent || '',
            hint: document.querySelector('[data-tool-node="code-hint"]')?.textContent || '',
            language: window.__umlStudio.pageRenderer.getRenderer().getComponent('code-language').getValue(),
        }));
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const download = async (nodeId) => {
            const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click(`[data-tool-node="${nodeId}"] button`)]);
            return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
        };
        const emptyDocument = () => ({
            format: 'uml4agent', formatVersion: 1, meta: { name: 'Shop' }, model: { elements: [], relations: [] },
            diagrams: [{ id: 'd_1', type: 'class', name: 'Classes', editable: true, frame: { show: true }, nodes: [], edges: [] }],
        });

        await tab('程式碼');
        await settle();
        let view = await preview();
        check('the Code tab shows the model as Java: one file per class, interface and enumeration',
            view.language === 'java' && view.hint.includes('8') && view.code.includes('// ── Order.java ──') && view.code.includes('public abstract class Payment {')
            && view.code.includes('public enum OrderStatus {') && view.code.includes('private List<OrderItem> items;'), view.hint);
        await click(await centre('c_product'));
        view = await preview();
        check('selecting a class narrows the preview to its file', view.hint.includes('Product.java') && view.code.startsWith('// ── Product.java ──') && !view.code.includes('class Order'), view.hint);

        // the language is chosen in the dropdown and kept per browser
        await page.click('[data-tool-node="code-language"] .dropdown__selector');
        await page.click('[data-tool-node="code-language"] .dropdown__option:has-text("TypeScript")');
        await settle();
        view = await preview();
        const stored = await S(() => JSON.parse(localStorage.getItem('uml4agent.code') || '{}'));
        check('choosing another language rewrites the preview and is remembered',
            view.language === 'typescript' && view.code.includes('export class Product {') && view.code.includes('private sku: string;') && stored.language === 'typescript', `${view.hint} · stored ${stored.language}`);
        await page.keyboard.press('Escape');
        await settle();
        await click(await centre('c_customer'));
        await page.keyboard.press('Delete');
        await settle();
        view = await preview();
        check('the preview follows the model: a deleted class is gone from the code, and so is the field that pointed at it',
            !view.code.includes('class Customer') && !view.code.includes('buyer') && view.hint.includes('7'), view.hint);
        await page.keyboard.press('Control+z');
        await settle();

        const zip = await download('code-export');
        const listing = zip.bytes.toString('utf8');
        check('Export ZIP downloads the generated sources',
            zip.name === 'Order_System-typescript.zip' && zip.bytes.subarray(0, 2).toString('latin1') === 'PK' && listing.includes('Order.ts') && listing.includes('OrderStatus.ts')
            && listing.includes('export class Order implements Discountable {'), `${zip.name} · ${zip.bytes.length} bytes`);

        // options: a dialog rendered from the form definition
        await quiet();
        await page.click('[data-tool-node="code-options"] button');
        const scopeField = '.uml-code-options .form-field[data-field="codeScope"]';
        await page.waitForSelector(`${scopeField} .dropdown__input`, { timeout: 10000 });
        const optionFields = await S(() => [...document.querySelectorAll('.uml-code-options .form-field')].map((f) => f.getAttribute('data-field')));
        check('the code options dialog is rendered from uml-element-forms.json', JSON.stringify(optionFields) === JSON.stringify(['codeScope', 'codeAssociations', 'codeRemoveMissing']), optionFields.join(','));
        await page.click(`${scopeField} .dropdown__input`);
        await page.click(`${scopeField} .dropdown__menu >> text="只有目前這張圖上的類別"`);
        await page.click('.uml-code-options .dynamic-form__footer .basic-btn--save');
        await settle();
        const options = await S(() => ({ now: window.__umlStudio.controller.getCodeOptions(), stored: JSON.parse(localStorage.getItem('uml4agent.code') || '{}'), open: !!document.querySelector('.uml-code-options') }));
        check('saving it changes the settings, stores them and closes the dialog', options.now.scope === 'diagram' && options.stored.scope === 'diagram' && !options.open, JSON.stringify(options.now));
        await S(() => window.__umlStudio.controller.setCodeOptions({ scope: 'document', language: 'csharp' }));

        // import: source files through the upload button
        await quiet();
        await openDocument(emptyDocument());
        const sources = {
            'Order.java': 'package shop;\n\nimport java.util.List;\n\npublic class Order extends Base implements Payable {\n    private final long id;\n    private List<OrderItem> items;\n    private Customer customer;\n\n    public void add(OrderItem item) {\n        items.add(item); // { not a brace\n    }\n\n    public Money total() { return null; }\n}\n',
            'Base.java': 'package shop;\n\npublic abstract class Base {\n    protected String name;\n}\n',
            'Payable.java': 'package shop;\n\npublic interface Payable {\n    Money total();\n}\n',
            'OrderItem.java': 'package shop;\n\npublic class OrderItem {\n    private int quantity;\n}\n',
            'Customer.java': 'package shop;\n\npublic class Customer {\n    private String name;\n}\n',
            'Status.java': 'package shop;\n\npublic enum Status { OPEN, PAID }\n',
            'notes.txt': 'not a source file',
        };
        await page.setInputFiles('[data-tool-node="code-import"] input[type="file"]', Object.entries(sources).map(([name, text]) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })));
        await page.waitForFunction(() => window.__umlStudio.controller.getDocument().model.elements.length >= 7, null, { timeout: 10000 });
        await settle();
        let m = await model();
        const kindsOf = (mm) => mm.elements.map((e) => `${e.kind}:${e.name}`).sort().join(' ');
        const relationsOf = (mm) => mm.relations.map((r) => `${r.kind}:${el(mm, r.source).name}>${el(mm, r.target).name}${r.targetEnd?.role ? `.${r.targetEnd.role}` : ''}`).sort().join(' ');
        check('importing Java files builds the classes, the interface, the enumeration and their package',
            kindsOf(m) === 'class:Base class:Customer class:Order class:OrderItem enumeration:Status interface:Payable package:shop', kindsOf(m));
        check('…and the relations the code implies: inheritance, realization and one association per field of a model class',
            relationsOf(m) === 'association:Order>Customer.customer association:Order>OrderItem.items generalization:Order>Base realization:Order>Payable', relationsOf(m));
        const boxes = await S(() => {
            const canvas = window.__umlStudio.controller.getCanvas();
            const doc = window.__umlStudio.controller.getDocument();
            return doc.model.elements.filter((e) => e.kind !== 'package').map((e) => canvas.getItemBounds(e.id));
        });
        const overlaps = boxes.some((a, i) => boxes.some((b, j) => j > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
        const said = (await toasts()).join(' | ');
        view = await preview();
        check('the imported classes are laid out without overlapping; the import is one undo step and the Code tab follows the language',
            !overlaps && m.undo === 1 && m.dirty === true && view.language === 'java' && said.includes('Java') && said.includes('6'), `${said} · undo ${m.undo} · ${view.language}`);
        await page.setInputFiles('[data-tool-node="code-import"] input[type="file"]', [{ name: 'Order.java', mimeType: 'text/plain', buffer: Buffer.from(sources['Order.java']) }]);
        await page.waitForFunction(() => [...document.querySelectorAll('.notification-item .notification-message')].some((n) => n.textContent.includes('沒有變更')), null, { timeout: 10000 }).catch(() => {});
        m = await model();
        check('importing the same code again changes nothing', m.undo === 1 && (await toasts()).some((text) => text.includes('沒有變更')), (await toasts()).join(' | '));
        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        check('Ctrl+Z takes the whole import back', m.elements.length === 0 && m.relations.length === 0, `${m.elements.length} elements`);
        await page.keyboard.press('Control+y');
        await settle();

        // a folder: the File System Access API, here a folder of the origin-private file system
        const prepare = (files) => S(async (entries) => {
            const top = await navigator.storage.getDirectory();
            try { await top.removeEntry('project', { recursive: true }); } catch { /* first run */ }
            const project = await top.getDirectoryHandle('project', { create: true });
            for (const [path, text] of entries) {
                const parts = path.split('/');
                let dir = project;
                for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
                const writable = await (await dir.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
                await writable.write(typeof text === 'string' ? text : Uint8Array.from(text));      // a list of numbers = bytes that are no UTF-8
                await writable.close();
            }
            window.__picked = [];
            window.showDirectoryPicker = async (opts) => { window.__picked.push(opts.mode); return project; };
        }, Object.entries(files));
        const readProject = () => S(async () => {
            const project = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
            const out = {};
            const walk = async (dir, prefix) => {
                for await (const [name, entry] of dir.entries()) {
                    if (entry.kind === 'directory') await walk(entry, `${prefix}${name}/`);
                    else out[`${prefix}${name}`] = await (await entry.getFile()).text();
                }
            };
            await walk(project, '');
            return out;
        });
        await quiet();
        await prepare({
            'src/shop/Order.java': 'package shop;\n\npublic class Order {\n    private final long id;\n\n    public void add(OrderItem item) {\n        items.add(item); // kept\n    }\n}\n',
            'src/shop/Customer.java': sources['Customer.java'],
            'src/shop/Refund.java': 'package shop;\n\npublic class Refund extends Base {\n    private Order order;\n}\n',
            'node_modules/pkg/Ignored.java': 'public class Ignored { }\n',
        });
        await page.click('[data-tool-node="code-import-folder"] button');
        await page.waitForFunction(() => window.__umlStudio.controller.getDocument().model.elements.some((e) => e.name === 'Refund'), null, { timeout: 10000 });
        await settle();
        m = await model();
        const order = m.elements.find((e) => e.name === 'Order');
        const picked = await S(() => window.__picked);
        check('Import folder reads every source under it, skips dependency folders and merges into the model',
            m.elements.some((e) => e.name === 'Refund') && !m.elements.some((e) => e.name === 'Ignored') && picked[0] === 'read'
            && relationsOf(m).includes('generalization:Refund>Base') && relationsOf(m).includes('association:Refund>Order.order'), relationsOf(m));
        check('…where the code is the truth for the classes it declares: Order lost what its file no longer has',
            order.operations.length === 1 && !relationsOf(m).includes('Order>Customer') && !relationsOf(m).includes('Order>Base'), `${order.operations.length} operation(s) · ${relationsOf(m)}`);
        await page.keyboard.press('Control+z');     // back to the richer model: now the folder is what is behind
        await settle();

        // write back: preview first, nothing is written until Write is pressed
        await quiet();
        await page.click('[data-tool-node="code-sync"] button');
        await page.waitForSelector('.uml-sync [data-tool-node="sync-files"] button', { timeout: 10000 });
        await settle();
        const dialog = () => S(() => ({
            summary: document.querySelector('.uml-sync [data-tool-node="sync-summary"]')?.textContent || '',
            rows: [...document.querySelectorAll('.uml-sync [data-tool-node="sync-files"] button')].map((b) => b.textContent.trim()),
            diff: document.querySelector('.uml-sync [data-tool-node="sync-diff"] code')?.textContent || '',
        }));
        let shown = await dialog();
        const untouched = await readProject();
        check('Write back shows what would change before touching anything: one file changed, four new',
            shown.rows.length === 5 && shown.rows[0].startsWith('src/shop/Order.java') && shown.rows.filter((r) => r.includes('新檔案')).length === 4
            && untouched['src/shop/Order.java'].includes('public class Order {') && Object.keys(untouched).length === 4 && (await S(() => window.__picked.at(-1))) === 'readwrite',
            shown.rows.join(' | '));
        check('the diff of the changed file adds what the model has and leaves the method body alone',
            shown.diff.includes('- public class Order {') && shown.diff.includes('+ public class Order extends Base implements Payable {') && shown.diff.includes('+     private List<OrderItem> items;')
            && shown.diff.includes('+ import java.util.List;') && shown.diff.includes('          items.add(item); // kept') && !shown.diff.includes('-         items.add'), shown.diff.split('\n').slice(0, 6).join(' ⏎ '));
        await page.click('.uml-sync [data-tool-node="sync-files"] button:has-text("Payable.java")');
        await settle();
        shown = await dialog();
        check('choosing another file shows that file; new files land next to the others of their package',
            shown.diff.startsWith('package shop;') && shown.diff.includes('public interface Payable {') && shown.rows.some((r) => r.startsWith('src/shop/Payable.java')), shown.diff.split('\n')[2]);
        await page.click('.uml-sync [data-tool-node="sync-apply"] button');
        await page.waitForFunction(() => !document.querySelector('.uml-sync'), null, { timeout: 10000 });
        await settle();
        const written = await readProject();
        check('Write puts the files in the folder: the method body survived, the new members and files are there',
            written['src/shop/Order.java'].includes('items.add(item); // kept') && written['src/shop/Order.java'].includes('private Customer customer;')
            && written['src/shop/Order.java'].includes('public Money total() {') && written['src/shop/Payable.java'].includes('Money total();')
            && written['src/shop/Status.java'].includes('OPEN') && written['src/shop/Refund.java'].includes('private Order order;') && Object.keys(written).length === 8
            && (await toasts()).some((text) => text.includes('5')), Object.keys(written).sort().join(', '));
        await quiet();
        await page.click('[data-tool-node="code-sync"] button');
        await page.waitForFunction(() => document.querySelector('.notification-item .notification-message')?.textContent.includes('一致'), null, { timeout: 10000 }).catch(() => {});
        check('…and writing back again finds nothing to do', !(await S(() => !!document.querySelector('.uml-sync'))) && (await toasts()).some((text) => text.includes('一致')), (await toasts()).join(' | '));

        // cancelling leaves the folder alone
        await quiet();
        await S(() => { const { controller } = window.__umlStudio; const doc = JSON.parse(JSON.stringify(controller.getDocument())); doc.model.elements.find((e) => e.name === 'Customer').attributes.push({ visibility: '-', name: 'email', type: 'String' }); controller.openDocument(doc, { quiet: true }); });
        await page.click('[data-tool-node="code-sync"] button');
        await page.waitForSelector('.uml-sync [data-tool-node="sync-cancel"] button', { timeout: 10000 });
        await page.click('.uml-sync [data-tool-node="sync-cancel"] button');
        await page.waitForFunction(() => !document.querySelector('.uml-sync'), null, { timeout: 10000 });
        check('Cancel writes nothing', !(await readProject())['src/shop/Customer.java'].includes('email'));

        // ── nobody's work is lost: other encodings, marks, annotations, files that changed, files that cannot be written ──
        const rawProject = () => S(async () => {
            const project = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
            const out = {};
            const walk = async (dir, prefix) => {
                for await (const [name, entry] of dir.entries()) {
                    if (entry.kind === 'directory') await walk(entry, `${prefix}${name}/`);
                    else out[`${prefix}${name}`] = [...new Uint8Array(await (await entry.getFile()).arrayBuffer())];
                }
            };
            await walk(project, '');
            return out;
        });
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const utf8 = (bytes) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(bytes));
        const sync = async () => {
            await quiet();
            await page.click('[data-tool-node="code-sync"] button');
            await page.waitForSelector('.uml-sync [data-tool-node="sync-cancel"] button', { timeout: 10000 });
            await settle();
        };
        const part = (id) => `.uml-sync [data-tool-node="${id}"]`;
        const closed = () => page.waitForFunction(() => !document.querySelector('.uml-sync'), null, { timeout: 10000 });
        const state = () => S(() => {
            const visible = (id) => { const node = document.querySelector(`.uml-sync [data-tool-node="${id}"]`); return !!node && node.getClientRects().length > 0; };
            const text = (id) => document.querySelector(`.uml-sync [data-tool-node="${id}"]`)?.textContent || '';
            return {
                open: !!document.querySelector('.uml-sync'), summary: text('sync-summary'), message: visible('sync-message') ? text('sync-message') : '', diff: visible('sync-diff') ? text('sync-diff') : '',
                rows: [...document.querySelectorAll('.uml-sync [data-tool-node="sync-files"] button')].map((b) => b.textContent.trim()),
                notes: visible('sync-notes') ? [...document.querySelectorAll('.uml-sync .cl-issue-list__body [role="button"]')].map((row) => row.textContent.trim()) : [],
                canWrite: document.querySelector('.uml-sync [data-tool-node="sync-apply"] button')?.disabled === false, close: text('sync-cancel').trim(),
            };
        });
        const big5 = [...Buffer.from('// '), 0xb4, 0xe4, 0xa4, 0x66, ...Buffer.from('\r\npublic class Lost {\r\n}\r\n')];      // a comment of two characters in Big5
        const berth = '\ufeffimport javax.inject.Inject;\r\n\r\npublic class Berth {\r\n    @Inject @Named("depth")\r\n    private int depth = 4; // 水深\r\n\r\n    /** 靠泊 */\r\n    @Deprecated(since = "2")\r\n    public void moor(@NotNull Ship ship) {\r\n        ship.tie(4); // 繫纜\r\n    }\r\n}\r\n';
        const op = (name, params = []) => ({ visibility: '+', name, params });
        const harbour = {
            ...emptyDocument(), meta: { name: 'Harbour' },
            model: {
                elements: [
                    { id: 'b', kind: 'class', name: 'Berth', attributes: [{ visibility: '-', name: 'depth', type: 'int', default: '4' }], operations: [op('moor', [{ name: 'ship', type: 'Ship' }, { name: 'days', type: 'int' }]), op('leave')] },
                    { id: 's', kind: 'class', name: 'Ship', operations: [op('tie', [{ name: 'lines', type: 'int' }])] }, { id: 'l', kind: 'class', name: 'Lost', operations: [op('search')] },
                ],
                relations: [],
            },
        };
        const start = { 'src/Berth.java': berth, 'src/Lost.java': big5 };
        await S(() => window.__umlStudio.controller.setCodeOptions({ language: 'java' }));
        await openDocument(harbour);
        await prepare(start);
        const atFirst = await rawProject();
        await sync();
        let seen = await state();
        check('a file that is not UTF-8 is listed with the reason, and its class is not written a second time',
            seen.rows.length === 2 && seen.rows[0].startsWith('src/Berth.java') && seen.rows[1].startsWith('src/Ship.java')
            && seen.notes.some((text) => text.includes('Lost') && text.includes('src/Lost.java') && text.includes('沒有更動')) && seen.notes.some((text) => text.includes('沒有讀取 · src/Lost.java') && text.includes('UTF-8')),
            `${seen.rows.join(' | ')} · ${seen.notes.join(' | ')}`);

        // somebody saves the file while the preview is open: nothing at all is written, and what they wrote stays
        const mine = berth.replace('ship.tie(4);', 'ship.tie(6);');
        await S(async (text) => {
            const project = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
            const writable = await (await (await project.getDirectoryHandle('src')).getFileHandle('Berth.java')).createWritable();
            await writable.write(text);
            await writable.close();
        }, mine);
        await page.click(`${part('sync-apply')} button`);
        await page.waitForFunction(() => document.querySelector('.uml-sync .cl-alert-body')?.textContent, null, { timeout: 10000 }).catch(() => {});
        await settle();
        seen = await state();
        let raw = await rawProject();
        check('a file that changed after the preview stops the whole write: nothing is written, the dialog names it and stays',
            seen.open && seen.message.includes('什麼都沒有寫入') && /有變動[^：]*：\s*src\/Berth\.java/.test(seen.message) && /也沒有寫入[^：]*：\s*src\/Ship\.java/.test(seen.message) && !seen.canWrite
            && same(Object.keys(raw).sort(), ['src/Berth.java', 'src/Lost.java']) && utf8(raw['src/Berth.java']) === mine, seen.message.replace(/\n/g, ' ⏎ '));
        await page.click(`${part('sync-compare')} button`);
        await page.waitForFunction(() => document.querySelector('.uml-sync [data-tool-node="sync-apply"] button')?.disabled === false, null, { timeout: 10000 });
        await settle();
        seen = await state();
        check('Compare again makes a new preview from what is in the file now', seen.canWrite && !seen.message && seen.rows.length === 2 && seen.diff.includes('ship.tie(6);'), `${seen.rows.join(' | ')} · message "${seen.message}"`);
        await page.click(`${part('sync-apply')} button`);
        await closed();
        raw = await rawProject();
        const now = utf8(raw['src/Berth.java']);
        check('…and writing then keeps their change, the byte order mark, the line ends, the comments and the annotations',
            now.startsWith('\ufeffimport javax.inject.Inject;\r\n') && !/[^\r]\n/.test(now) && now.includes('    @Inject @Named("depth")\r\n    private int depth = 4; // 水深\r\n')
            && now.includes('    /** 靠泊 */\r\n    @Deprecated(since = "2")\r\n    public void moor(@NotNull Ship ship, int days) {\r\n        ship.tie(6); // 繫纜\r\n    }\r\n') && now.includes('public void leave() {'), JSON.stringify(now.slice(0, 400)));
        check('the Big5 file is the same, byte for byte', same(raw['src/Lost.java'], big5) && same(atFirst['src/Lost.java'], big5), `${raw['src/Lost.java'].length} bytes`);

        // nothing to write, but something to say: the notes are shown on their own
        await sync();
        seen = await state();
        check('with nothing to write the notes are shown all the same, and Write is off', seen.open && !seen.rows.length && !seen.diff && !seen.canWrite && seen.notes.length === 2 && seen.close === '關閉' && seen.summary.includes('沒有需要寫入'), `${seen.summary} · ${seen.notes.join(' | ')}`);
        await page.click(`${part('sync-cancel')} button`);
        await closed();

        // one file cannot be written: the others are, and the dialog says which is which
        await prepare({ 'Berth.java': 'public class Berth {\n}\n', 'Lost.java': 'public class Lost {\n}\n', 'Ship.java': 'public class Ship {\n}\n' });
        await S(() => {
            const plain = FileSystemFileHandle.prototype.createWritable;
            window.__restore = () => { FileSystemFileHandle.prototype.createWritable = plain; };
            FileSystemFileHandle.prototype.createWritable = function createWritable(...args) { return this.name === 'Lost.java' ? Promise.reject(new DOMException('no', 'NoModificationAllowedError')) : plain.apply(this, args); };
        });
        await sync();
        await page.click(`${part('sync-apply')} button`);
        await page.waitForFunction(() => document.querySelector('.uml-sync .cl-alert-body')?.textContent, null, { timeout: 10000 }).catch(() => {});
        await settle();
        seen = await state();
        raw = await rawProject();
        check('when one file cannot be written the dialog stays and says which were written, which was not, and why',
            seen.open && /無法寫入[^：]*：\s*Lost\.java（檔案是唯讀的/.test(seen.message) && /已經寫入[^：]*：\s*Berth\.java\s*Ship\.java/.test(seen.message) && !seen.canWrite
            && utf8(raw['Lost.java']) === 'public class Lost {\n}\n' && utf8(raw['Berth.java']).includes('leave()') && utf8(raw['Ship.java']).includes('tie('), seen.message.replace(/\n/g, ' ⏎ '));
        await S(() => window.__restore());
        await page.click(`${part('sync-compare')} button`);
        await page.waitForFunction(() => document.querySelector('.uml-sync [data-tool-node="sync-apply"] button')?.disabled === false, null, { timeout: 10000 });
        await settle();
        seen = await state();
        await page.click(`${part('sync-apply')} button`);
        await closed();
        check('comparing again leaves only the file that is missing, and it can be written now', seen.rows.length === 1 && seen.rows[0].startsWith('Lost.java') && utf8((await rawProject())['Lost.java']).includes('search()'), seen.rows.join(' | '));

        // a script with functions only has the name a new class would get: it is somebody's file
        const fees = '/** 泊位費 */\nexport function fee(days) {\n    return days * 12;\n}\n';
        await S(() => window.__umlStudio.controller.setCodeOptions({ language: 'javascript' }));
        await prepare({ 'berth.js': fees });
        await sync();
        seen = await state();
        await page.click(`${part('sync-apply')} button`);
        await closed();
        raw = await rawProject();
        check('a file of functions that has the name of a new class is not overwritten; the other classes are created',
            utf8(raw['berth.js']) === fees && same(Object.keys(raw).sort(), ['Lost.js', 'Ship.js', 'berth.js']) && seen.notes.some((text) => text.includes('Berth.js 已經存在')), `${Object.keys(raw).sort().join(', ')} · ${seen.notes.join(' | ')}`);

        // the user says no
        await S(() => window.__umlStudio.controller.setCodeOptions({ language: 'java' }));
        await prepare({ 'Ship.java': 'public class Ship {\n}\n' });
        await quiet();
        await S(() => {
            const { queryPermission, requestPermission } = FileSystemHandle.prototype;
            window.__restore = () => Object.assign(FileSystemHandle.prototype, { queryPermission, requestPermission });
            Object.assign(FileSystemHandle.prototype, { queryPermission: async () => 'prompt', requestPermission: async () => window.__answer });
            window.__answer = 'denied';
        });
        await page.click('[data-tool-node="code-sync"] button');
        await page.waitForFunction(() => !!document.querySelector('.notification-item.warning'), null, { timeout: 5000 }).catch(() => {});
        const refusal = await toasts();
        check('a folder the page may not write to: that is said, and no preview is opened', !(await state()).open && refusal.some((text) => text.includes('寫入權限') && text.includes('project')), refusal.join(' | '));
        await S(() => { window.__answer = 'granted'; });
        await sync();
        await S(() => { window.__answer = 'denied'; });       // taken back while the preview is open
        await page.click(`${part('sync-apply')} button`);
        await page.waitForFunction(() => document.querySelector('.uml-sync .cl-alert-body')?.textContent, null, { timeout: 10000 }).catch(() => {});
        await settle();
        seen = await state();
        check('a permission that is taken back before writing: the dialog says so, stays, and nothing is written',
            seen.open && seen.message.includes('寫入權限') && seen.canWrite && same(Object.keys(await rawProject()), ['Ship.java']) && utf8((await rawProject())['Ship.java']) === 'public class Ship {\n}\n', seen.message);
        await page.click(`${part('sync-cancel')} button`);
        await closed();
        await S(() => { window.__restore(); window.showDirectoryPicker = async () => { throw new DOMException('aborted', 'AbortError'); }; });
        await quiet();
        await page.click('[data-tool-node="code-sync"] button');
        await page.waitForFunction(() => !!document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        check('closing the folder picker, or refusing in it, is answered with "nothing was changed"', (await toasts()).some((text) => text.includes('什麼都沒有變更')), (await toasts()).join(' | '));

        // importing a folder: what could not be read is named; what is not UTF-8 is read as well as it can be
        await openDocument(emptyDocument());
        await prepare({ 'Lost.java': big5, 'Ship.java': 'public class Ship {\n}\n', 'Huge.java': `public class Huge { /* ${'x'.repeat(1100000)} */ }\n` });
        await quiet();
        await page.click('[data-tool-node="code-import-folder"] button');
        await page.waitForFunction(() => window.__umlStudio.controller.getDocument().model.elements.length >= 2, null, { timeout: 10000 });
        await settle();
        const told = await toasts();
        check('Import folder names the files it did not read, and the ones whose text may have suffered',
            kindsOf(await model()) === 'class:Lost class:Ship' && told.some((text) => text.includes('Huge.java（太大')) && told.some((text) => text.includes('UTF-8') && text.includes('Lost.java')), told.join(' | '));

        // without the File System Access API the folder commands say so instead of failing
        await quiet();
        await S(() => { window.showDirectoryPicker = undefined; });
        await page.click('[data-tool-node="code-sync"] button');
        await page.waitForFunction(() => !!document.querySelector('.notification-item.warning'), null, { timeout: 5000 }).catch(() => {});
        check('a browser without folder access is told what to use instead', (await toasts()).some((text) => text.includes('Edge') && text.includes('ZIP')), (await toasts()).join(' | '));
        await S(() => { localStorage.removeItem('uml4agent.code'); });
        await tab('屬性');
    });

    /* ── groups and drawing order ── */
    await section('groups & order', async () => {
        await load('class-diagram');
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const shiftClick = async (pt) => { await page.keyboard.down('Shift'); await page.mouse.click(pt.x, pt.y); await page.keyboard.up('Shift'); await settle(); };
        const arrange = async (label) => {
            await page.click('[data-tool-node="arrange"] .dropdown__selector');
            await page.click(`[data-tool-node="arrange"] .dropdown__option:has-text("${label}")`);
            await settle();
        };
        const sorted = (list) => JSON.stringify([...list].sort());
        const focusCanvas = () => S(() => window.__umlStudio.controller.getCanvas().canvas.focus());
        const empty = await at(700, 560);

        await click(await centre('c_order'));
        await shiftClick(await centre('c_item'));
        await page.keyboard.press('Control+g');
        await settle();
        let m = await model();
        check('Ctrl+G makes one group of the selected classes (kept in the diagram, one undo step)',
            JSON.stringify(m.diagram.groups) === JSON.stringify([{ id: 'group_1', members: ['c_order', 'c_item'] }]) && m.undo === 1, JSON.stringify(m.diagram.groups));
        await click(empty);
        await click(await centre('c_item'));
        m = await model();
        check('one click on a member selects the whole group', sorted(m.selection) === sorted(['c_order', 'c_item']), m.selection.join(','));
        await click(await centre('c_item'));
        m = await model();
        check('a second click selects that member alone', JSON.stringify(m.selection) === '["c_item"]', m.selection.join(','));
        await click(await centre('c_order'));
        m = await model();
        check('a click on another member selects the group again', sorted(m.selection) === sorted(['c_order', 'c_item']), m.selection.join(','));
        const before = [node(m, 'c_order'), node(m, 'c_item')].map((v) => [v.x, v.y]);
        const from = await centre('c_order');
        await drag(from, { x: from.x + 40 * from.scale, y: from.y + 30 * from.scale });
        m = await model();
        const after = [node(m, 'c_order'), node(m, 'c_item')].map((v) => [v.x, v.y]);
        check('dragging one member moves the group as one',
            after[0][0] - before[0][0] === 40 && after[0][1] - before[0][1] === 30 && after[1][0] - before[1][0] === 40 && after[1][1] - before[1][1] === 30, JSON.stringify([before, after]));
        await click(empty);
        await click(await centre('c_customer'));
        await shiftClick(await centre('c_item'));
        m = await model();
        check('Shift+click on a member adds the whole group to the selection', sorted(m.selection) === sorted(['c_customer', 'c_order', 'c_item']), m.selection.join(','));

        await quiet();
        await arrange('取消群組');
        m = await model();
        check('Arrange → Ungroup takes the group apart', !m.diagram.groups && (await toasts()).some((text) => text.includes('取消群組')), JSON.stringify(m.diagram.groups));
        await click(empty);
        await click(await centre('c_item'));
        m = await model();
        check('…and a click selects one class again', JSON.stringify(m.selection) === '["c_item"]', m.selection.join(','));
        await quiet();
        await arrange('群組');
        m = await model();
        check('one shape is no group: the refusal says what a group needs', !m.diagram.groups && (await toasts()).some((text) => text.includes('兩個以上')), (await toasts()).join(' | '));
        await shiftClick(await centre('c_product'));
        await quiet();
        await arrange('群組');
        m = await model();
        check('Arrange → Group does the same as Ctrl+G', m.diagram.groups?.length === 1 && sorted(m.diagram.groups[0].members) === sorted(['c_item', 'c_product']), JSON.stringify(m.diagram.groups));
        await focusCanvas();          // the menu took the keyboard: shortcuts belong to the canvas
        await page.keyboard.press('Control+Shift+G');
        await settle();
        m = await model();
        check('Ctrl+Shift+G ungroups', !m.diagram.groups);
        // deleting a member dissolves a group of two
        await page.keyboard.press('Control+g');
        await settle();
        await click(empty);
        await click(await centre('c_product'));
        await click(await centre('c_product'));
        await page.keyboard.press('Delete');
        await settle();
        m = await model();
        check('deleting one of two members leaves no group behind', !m.diagram.groups && !el(m, 'c_product') && !!el(m, 'c_item'), JSON.stringify(m.diagram.groups));

        // drawing order: two classes that overlap
        const doc = JSON.parse(readFileSync(new URL('../../src/frontend/samples/class-diagram.uml.json', import.meta.url), 'utf8'));
        doc.diagrams[0].nodes.find((v) => v.ref === 'c_customer').x = 300;       // now lies over the left part of Order (380 … 640)
        await openDocument(doc);
        const overlap = await at(440, 130);
        const order = () => S(() => window.__umlStudio.controller.getCanvas().getDiagram().nodes.map((v) => v.ref));
        await click(overlap);
        m = await model();
        check('where two classes overlap, a click takes the one drawn later', JSON.stringify(m.selection) === '["c_order"]', m.selection.join(','));
        await click(await at(320, 130));
        await page.keyboard.press('Control+Shift+BracketRight');
        await settle();
        check('Ctrl+Shift+] brings the selected class to the front', (await order()).pop() === 'c_customer', (await order()).join(','));
        await click(empty);
        await click(overlap);
        m = await model();
        check('…so it is the one a click takes now', JSON.stringify(m.selection) === '["c_customer"]', m.selection.join(','));
        await arrange('移到最下層');
        check('Arrange → Send to back puts it behind everything again', (await order())[0] === 'c_customer', (await order()).join(','));
        await arrange('上移一層');
        check('Arrange → Bring forward moves it one step', (await order())[1] === 'c_customer' && (await order())[0] === 'c_order', (await order()).join(','));
        await focusCanvas();
        await page.keyboard.press('Control+BracketLeft');
        await settle();
        check('Ctrl+[ moves it one step back', (await order())[0] === 'c_customer', (await order()).join(','));
        m = await model();
        check('every change of order is one undo step', m.undo === 4, `undo ${m.undo}`);
        await click(empty);
        await quiet();
        await arrange('移到最上層');
        check('with nothing selected the menu says so', (await toasts()).some((text) => text.includes('請先選取')), (await toasts()).join(' | '));
    });

    /* ── layers ── */
    await section('layers', async () => {
        await load('class-diagram');
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const tab = (text) => page.click(`[data-tool-node="side"] .tab-button:has-text("${text}")`);
        const shiftClick = async (pt) => { await page.keyboard.down('Shift'); await page.mouse.click(pt.x, pt.y); await page.keyboard.up('Shift'); await settle(); };
        const button = async (id) => { await page.click(`[data-tool-node="${id}"] button`); await settle(); };
        const rows = () => S(() => window.__umlStudio.controller.state.uml.layers.map((row) => `${row.primary}|${row.secondary}`));
        const shown = (id) => S((itemId) => !!window.__umlStudio.controller.getCanvas().getItemBounds(itemId), id);
        const view = (m, id) => [...m.diagram.nodes, ...m.diagram.edges].find((v) => v.ref === id);
        const empty = await at(700, 560);

        await tab('圖層');
        await settle();
        let state = await S(() => ({ hint: window.__umlStudio.controller.state.uml.layersHint, none: window.__umlStudio.controller.state.uml.noLayer, remove: document.querySelector('[data-tool-node="layer-remove"] button').disabled }));
        check('a diagram without layers says so, and there is nothing to delete or move', state.hint.includes('還沒有分圖層') && state.none && state.remove, JSON.stringify(state));
        await button('layer-add');
        let m = await model();
        check('Add layer brings the bottom layer (holding what exists) and a new one on top, which is the layer in use',
            JSON.stringify(m.diagram.layers.map((l) => l.name)) === '["Base","Layer 1"]' && (await S(() => window.__umlStudio.controller.getActiveLayer())) === 'layer_2'
            && (await rows())[0].startsWith('Layer 1|使用中') && (await rows())[1].includes('17 個項目'), (await rows()).join(' / '));

        // new shapes go on the layer in use
        await pickTool('palette-elements', 'class');
        await click(empty);
        m = await model();
        const made = m.selection[0];
        check('a class added now is on the layer in use', view(m, made)?.layer === 'layer_2' && (await rows())[0].includes('1 個項目'), JSON.stringify(view(m, made)));
        await click(await centre('c_card'));
        await shiftClick(await centre('c_payment'));
        await quiet();
        await button('layer-assign');
        m = await model();
        check('"Move selection here" puts the selected classes on it',
            view(m, 'c_card').layer === 'layer_2' && view(m, 'c_payment').layer === 'layer_2' && (await toasts()).some((text) => text.includes('2') && text.includes('Layer 1')), (await toasts()).join(' | '));

        // hide: not drawn, not exported, not selected; an edge to a hidden class goes with it
        await page.click('[data-tool-node="layer-visible"] .toggle-switch, [data-tool-node="layer-visible"] label');
        await settle();
        m = await model();
        const hiddenNow = [await shown('c_card'), await shown('c_payment'), await shown('r_card_gen'), await shown('r_order_payment'), await shown('c_order')];
        check('hiding the layer takes its classes and the edges that end at them off the canvas, and out of the selection',
            m.diagram.layers[1].visible === false && JSON.stringify(hiddenNow) === '[false,false,false,false,true]' && m.selection.length === 0 && (await rows())[0].includes('隱藏'), `${JSON.stringify(hiddenNow)} selection ${m.selection.join(',')}`);
        const png = await S(async () => {
            const canvas = window.__umlStudio.controller.getCanvas();
            return canvas.getBounds();
        });
        check('the picture shrinks to what is visible (so exports leave the hidden layer out)', png.h < 640, JSON.stringify(png));
        await quiet();
        await pickTool('palette-elements', 'class');
        await click(empty);
        m = await model();
        check('nothing can be added to a hidden layer: the refusal says why', m.elements.filter((e) => e.kind === 'class').length === 7 && (await toasts()).some((text) => text.includes('隱藏或鎖定')), (await toasts()).join(' | '));
        await page.keyboard.press('Escape');
        await page.click('[data-tool-node="layer-visible"] .toggle-switch, [data-tool-node="layer-visible"] label');
        await settle();
        check('showing it again brings everything back', (await shown('c_card')) && (await shown('r_card_gen')));

        // lock: drawn, but the pointer goes through
        await page.click('[data-tool-node="layer-locked"] .toggle-switch, [data-tool-node="layer-locked"] label');
        await settle();
        await click(empty);
        await click(await centre('c_card'));
        m = await model();
        check('a class on a locked layer is drawn but cannot be picked', m.diagram.layers[1].locked === true && (await shown('c_card')) && m.selection.length === 0 && (await rows())[0].includes('鎖定'), m.selection.join(','));
        await S(() => window.__umlStudio.controller.getCanvas().canvas.focus());
        await page.keyboard.press('Control+a');
        await settle();
        m = await model();
        // (the generalization between the two locked classes is on the bottom layer itself, so it stays selectable)
        check('Select all leaves the locked layer out', m.selection.length === 15 && !m.selection.includes('c_card') && !m.selection.includes('c_payment') && !m.selection.includes(made), `${m.selection.length} selected`);
        await quiet();
        const positions = JSON.stringify(m.diagram.nodes.map((v) => [v.x, v.y]));
        await button('auto-layout');
        m = await model();
        check('auto layout is refused while a layer is locked', JSON.stringify(m.diagram.nodes.map((v) => [v.x, v.y])) === positions && (await toasts()).some((text) => text.includes('鎖定')), (await toasts()).join(' | '));
        await quiet();
        await click(empty);
        await run('uml.outline-select', { id: 'i:c_card@d_domain' });
        await settle();
        m = await model();
        check('choosing a locked item in the outline explains why it is not selected', m.selection.length === 0 && (await toasts()).some((text) => text.includes('Layer 1')), (await toasts()).join(' | '));
        await page.click('[data-tool-node="layer-locked"] .toggle-switch, [data-tool-node="layer-locked"] label');
        await settle();
        await click(await centre('c_card'));
        m = await model();
        check('unlocked, it can be picked again', JSON.stringify(m.selection) === '["c_card"]');

        // the layer in use, order, name
        await page.click('[data-tool-node="layers-list"] button[data-item-id="layer_1"]');
        await settle();
        check('clicking a row makes that layer the one in use', (await S(() => window.__umlStudio.controller.getActiveLayer())) === 'layer_1' && (await rows())[1].startsWith('Base|使用中'), (await rows()).join(' / '));
        await button('layer-up');
        m = await model();
        check('moving the bottom layer up keeps every item on its layer',
            JSON.stringify(m.diagram.layers.map((l) => l.id)) === '["layer_2","layer_1"]' && view(m, 'c_order').layer === 'layer_1' && !('layer' in view(m, 'c_card')) && (await rows())[0].startsWith('Base'),
            JSON.stringify([m.diagram.layers.map((l) => l.id), view(m, 'c_order'), view(m, 'c_card')]));
        await S(() => window.__umlStudio.pageRenderer.getRenderer().getComponent('layer-name').setValue('Domain'));
        await button('layer-rename');
        m = await model();
        check('the name of the layer in use can be changed', m.diagram.layers[1].name === 'Domain' && (await rows())[0].startsWith('Domain|'), (await rows()).join(' / '));
        await button('layer-select');
        m = await model();
        check('"Select what is on it" selects the items of the layer', m.selection.includes('c_order') && !m.selection.includes('c_card') && m.selection.length === 15, `${m.selection.length} selected`);
        await quiet();
        await button('layer-remove');
        m = await model();
        check('deleting a layer moves its items to the bottom layer that remains',
            m.diagram.layers.length === 1 && [...m.diagram.nodes, ...m.diagram.edges].every((v) => !('layer' in v)) && (await toasts()).some((text) => text.includes('Domain') && text.includes('15')), (await toasts()).join(' | '));
        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        check('…and that is one undo step', m.diagram.layers.length === 2 && view(m, 'c_order').layer === 'layer_1');
        await tab('屬性');
    });

    /* ── curved connectors and line jumps ── */
    await section('curves & jumps', async () => {
        await load('class-diagram');
        const parts = (id) => S((edgeId) => window.__umlStudio.controller.getCanvas().getEdgeParts(edgeId), id);
        const edgeView = (m, id) => m.diagram.edges.find((v) => v.ref === id);
        const saveForm = async () => { await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save'); await settle(); };
        const choose = async (field, label) => {
            await page.click(`${formField(field)} .dropdown__input`);
            await page.click(`${formField(field)} .dropdown__menu >> text="${label}"`);
        };
        const arrange = async (label) => {
            await page.click('[data-tool-node="arrange"] .dropdown__selector');
            await page.click(`[data-tool-node="arrange"] .dropdown__option:has-text("${label}")`);
            await settle();
        };
        // the point a fraction t of the way along the path of an edge
        const onPath = async (id, t = 0.5) => {
            const pts = (await parts(id)).points;
            const lengths = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
            let left = lengths.reduce((sum, len) => sum + len, 0) * t;
            for (let i = 0; i < lengths.length; i += 1) {
                if (left <= lengths[i] || i === lengths.length - 1) {
                    const k = lengths[i] ? left / lengths[i] : 0;
                    return at(pts[i].x + (pts[i + 1].x - pts[i].x) * k, pts[i].y + (pts[i + 1].y - pts[i].y) * k);
                }
                left -= lengths[i];
            }
            return at(pts[0].x, pts[0].y);
        };

        await click(await onPath('r_item_product', 0.5));
        await waitForm('routing');
        await choose('routing', '曲線');
        await saveForm();
        let m = await model();
        let edge = await parts('r_item_product');
        check('Curved is a routing like the others: the association becomes a smooth curve between the two classes',
            edgeView(m, 'r_item_product').routing === 'curved' && edge.curved && edge.points.length > 8 && edge.route.length === 2, `${edge.points.length} points`);
        // the curve is what is clicked, and its middle handle bends it
        await click(await at(20, 20));
        await click(await onPath('r_item_product', 0.25));
        m = await model();
        check('the curve itself can be clicked', JSON.stringify(m.selection) === '["r_item_product"]', m.selection.join(','));
        const handle = await at(edge.mids[0].x, edge.mids[0].y);
        await drag(handle, { x: handle.x, y: handle.y - 60 * handle.scale });
        m = await model();
        edge = await parts('r_item_product');
        const bend = edgeView(m, 'r_item_product').waypoints?.[0];
        check('dragging the handle in the middle adds a waypoint, and the curve passes through it',
            edgeView(m, 'r_item_product').waypoints?.length === 1 && edge.route.length === 3 && edge.mids.length === 2
            && edge.points.some((p) => Math.abs(p.x - bend.x) < 0.1 && Math.abs(p.y - bend.y) < 0.1), JSON.stringify(edgeView(m, 'r_item_product').waypoints));
        const way = await at(bend.x, bend.y);
        await page.mouse.dblclick(way.x, way.y);
        await settle();
        m = await model();
        check('double-clicking the waypoint removes it again', !edgeView(m, 'r_item_product').waypoints && (await parts('r_item_product')).route.length === 2);
        const hollow = await parts('r_card_gen');
        await click(await onPath('r_card_gen', 0.5));
        await waitForm('routing');
        await choose('routing', '曲線');
        await saveForm();
        check('a generalization keeps its hollow triangle on a curve', (await parts('r_card_gen')).curved && hollow.points.length === 2);

        // line jumps: a property of the diagram
        await load('deployment-shapes');
        m = await model();
        const jumps = async () => ({ db: (await parts('c_app2_db')).jumps, queue: (await parts('c_app1_queue')).jumps });
        let j = await jumps();
        check('where two connectors cross, the one drawn later hops over the other', m.diagram.lineJumps === 'arc' && j.db === 1 && j.queue === 0, JSON.stringify(j));
        await click(await onPath('c_app1_queue', 0.2));
        await arrange('移到最上層');
        j = await jumps();
        check('bringing the other connector to the front swaps who hops', j.db === 0 && j.queue === 1, JSON.stringify(j));
        await click(await at(300, 400));
        await waitForm('lineJumps');
        await choose('lineJumps', '不處理');
        await saveForm();
        m = await model();
        j = await jumps();
        check('line jumps are switched off in the diagram\'s properties', !('lineJumps' in m.diagram) && j.db === 0 && j.queue === 0, JSON.stringify(j));
        await choose('lineJumps', '留缺口');
        await saveForm();
        m = await model();
        check('…or set to leave a gap instead', m.diagram.lineJumps === 'gap' && (await jumps()).queue === 1);
    });

    /* ── find and replace ── */
    await section('find & replace', async () => {
        await load('class-diagram');
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const tab = (text) => page.click(`[data-tool-node="side"] .tab-button:has-text("${text}")`);
        const ui = () => S(() => {
            const u = window.__umlStudio.controller.state.uml;
            return { rows: u.findResults.map((row) => `${row.primary}|${row.secondary}`), summary: u.findSummary, active: u.findActive, one: u.cannotReplace, all: u.cannotReplaceAll };
        });
        const button = async (id) => { await page.click(`[data-tool-node="${id}"] button`); await settle(); };
        const type = async (nodeId, text) => {
            await page.click(`[data-tool-node="${nodeId}"] input`);
            await page.keyboard.press('Control+a');
            await page.keyboard.press('Delete');
            if (text) await page.keyboard.type(text);
            await settle();
        };

        await click(await at(700, 560));
        await S(() => window.__umlStudio.controller.getCanvas().canvas.focus());
        await page.keyboard.press('Control+f');
        await settle();
        const focused = await S(() => !!document.activeElement?.closest('[data-tool-node="find-text"]') && !!document.querySelector('[data-tool-node="find-text"] input')?.offsetParent);
        let state = await ui();
        check('Ctrl+F opens the Find tab with the cursor in the search box', focused && state.all && state.one && state.summary.includes('輸入要尋找的文字'), JSON.stringify(state.summary));
        await page.keyboard.type('order');
        await settle();
        state = await ui();
        check('typing searches at once: every text that contains it, with where it was found',
            state.rows.length >= 6 && state.rows.some((row) => row.startsWith('Order|') && row.includes('類別') && row.includes('名稱')) && state.rows.some((row) => row.includes('OrderStatus'))
            && /\d+ 處/.test(state.summary) && !state.all && state.one, `${state.rows.length} rows · ${state.summary}`);
        const everywhere = state.rows.length;
        await page.click('[data-tool-node="find-results"] button[data-item-id="match-0"]');
        await settle();
        let m = await model();
        state = await ui();
        const first = (await S(() => window.__umlStudio.controller.getFindMatches()[0])).itemId;
        check('clicking a result selects the item on the canvas and makes it the one to replace', JSON.stringify(m.selection) === JSON.stringify([first]) && state.active === 'match-0' && !state.one, m.selection.join(','));
        await page.click('[data-tool-node="find-word"] .toggle-switch, [data-tool-node="find-word"] label');
        await settle();
        state = await ui();
        check('"Whole word" leaves out OrderItem and OrderStatus', state.rows.length < everywhere && !state.rows.some((row) => row.startsWith('OrderItem|')) && state.rows.some((row) => row.startsWith('Order|')), `${state.rows.length} of ${everywhere}`);
        await page.click('[data-tool-node="find-word"] .toggle-switch, [data-tool-node="find-word"] label');
        await page.click('[data-tool-node="find-case"] .toggle-switch, [data-tool-node="find-case"] label');
        await settle();
        state = await ui();
        check('"Match case" finds nothing for a lower-case "order" that the names spell with a capital', !state.rows.some((row) => row.startsWith('Order|')), `${state.rows.length} rows`);
        await page.click('[data-tool-node="find-case"] .toggle-switch, [data-tool-node="find-case"] label');
        await settle();

        // replace one, then all
        await type('find-text', 'Order');
        await type('replace-text', 'Purchase');
        await S(() => window.__umlStudio.controller.runFind());
        const target = await S(() => window.__umlStudio.controller.getFindMatches().findIndex((match) => match.itemId === 'c_item' && match.field === 'name'));
        await page.click(`[data-tool-node="find-results"] button[data-item-id="match-${target}"]`);
        await settle();
        await quiet();
        await button('find-replace');
        m = await model();
        check('Replace changes the chosen result only (one undo step)', el(m, 'c_item').name === 'PurchaseItem' && el(m, 'c_order').name === 'Order' && m.undo === 1 && (await toasts()).some((text) => text.includes('1')), `${el(m, 'c_item').name} / ${el(m, 'c_order').name}`);
        await quiet();
        await button('find-replace-all');
        m = await model();
        state = await ui();
        check('Replace all changes every text that is left, as one undo step, and the list empties',
            el(m, 'c_order').name === 'Purchase' && el(m, 'e_status').name === 'PurchaseStatus' && m.undo === 2 && state.rows.length === 0 && state.all && state.summary.includes('找不到'),
            `${el(m, 'c_order').name} · undo ${m.undo} · ${state.summary}`);
        check('ids and references are not text: the relations still join the same classes', m.relations.find((r) => r.id === 'r_order_item').source === 'c_order' && !!el(m, 'c_order'));
        await S(() => window.__umlStudio.controller.getCanvas().canvas.focus());
        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        state = await ui();
        check('undo brings the texts back, and the result list follows', el(m, 'c_order').name === 'Order' && el(m, 'c_item').name === 'PurchaseItem' && state.rows.length > 0, `${state.rows.length} rows`);

        // only this diagram
        await run('uml.add-diagram', 'class');
        await settle();
        await type('find-text', 'Order');
        await S(() => window.__umlStudio.controller.runFind());
        const whole = (await ui()).rows.length;
        await page.click('[data-tool-node="find-here"] .toggle-switch, [data-tool-node="find-here"] label');
        await settle();
        state = await ui();
        check('"This diagram only" limits the search to what the diagram shows', whole > 0 && state.rows.length === 0, `${whole} → ${state.rows.length}`);
        await page.click('[data-tool-node="find-here"] .toggle-switch, [data-tool-node="find-here"] label');
        await settle();
        await page.click('[data-tool-node="find-results"] button[data-item-id="match-0"]');
        await settle();
        m = await model();
        check('a result in another diagram switches to that diagram', m.diagram.id === 'd_domain' && m.selection.length === 1, m.diagram.id);
        await type('find-text', '');
        await S(() => window.__umlStudio.controller.runFind());
        await tab('屬性');
    });

    /* ── custom shapes and the shape library ── */
    await section('shape library', async () => {
        await S(() => localStorage.removeItem('uml4agent.shapes'));
        await load('class-diagram');
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const shiftClick = async (pt) => { await page.keyboard.down('Shift'); await page.mouse.click(pt.x, pt.y); await page.keyboard.up('Shift'); await settle(); };
        const library = () => S(() => window.__umlStudio.controller.getShapeLibrary());
        const lib = () => S(() => {
            const dialog = window.__umlStudio.controller.getLibraryDialog();
            if (!dialog) return null;
            const state = dialog.tool.getState ? dialog.tool.getState() : dialog.tool.state;
            return { active: dialog.active(), rows: state.lib.shapes.map((row) => row.primary), status: state.lib.status, json: dialog.tool.getComponent('lib-json').getValue() };
        });
        const command = (id, arg) => S(([commandId, a]) => window.__umlStudio.controller.getLibraryDialog().commands[commandId](null, a), [id, arg]);
        const original = await library();
        const palette = () => S(() => window.__umlStudio.controller.state.uml.paletteShapes.map((item) => item.id));
        const empty = await at(700, 560);

        check('the palette lists the shapes of the library under the element and relation kinds', (await palette()).length === original.length && original.length >= 10 && (await palette()).includes('shape:database'), (await palette()).join(','));
        await pickTool('palette-shapes', 'shape:database');
        await click(empty);
        let m = await model();
        const db = m.selection[0];
        let doc = await S(() => window.__umlStudio.controller.getDocument());
        check('placing a library shape adds a shape element and stores the definition in the document',
            el(m, db)?.kind === 'shape' && el(m, db).shape === 'database' && doc.shapes?.length === 1 && doc.shapes[0].id === 'database' && node(m, db).w === 80 && node(m, db).h === 90 && m.undo === 1,
            JSON.stringify([el(m, db), node(m, db)]));
        const drawn = await S((id) => window.__umlStudio.controller.getCanvas()._ensurePlan().ops.filter((op) => op.id === id || op.sx !== undefined).length, db);
        check('…and the canvas paints it from that definition', drawn === 2 && (await S(() => window.__umlStudio.controller.state.uml.issues.length)) === 0, `${drawn} ops`);
        await page.keyboard.press('F2');
        await page.waitForSelector('.uml-diagram__inline-editor', { timeout: 5000 });
        await page.keyboard.type('Orders DB');
        await page.keyboard.press('Enter');
        await settle();
        m = await model();
        check('its name is edited in place like any other', el(m, db).name === 'Orders DB');

        // a plain connector needs a custom shape at one end
        await pickTool('palette-relations', 'relation:connector');
        await drag(await centre('c_payment'), await centre(db));
        m = await model();
        const line = m.relations.find((r) => r.kind === 'connector');
        check('a plain connector joins a class to the shape', !!line && line.source === 'c_payment' && line.target === db, JSON.stringify(line));
        await quiet();
        await pickTool('palette-relations', 'relation:connector');
        await drag(await centre('c_customer'), await centre('c_order'));
        m = await model();
        check('…but not two classes: UML elements are joined by UML relations',
            m.relations.filter((r) => r.kind === 'connector').length === 1 && (await toasts()).some((text) => text.includes('自訂圖形')), (await toasts()).join(' | '));
        await page.keyboard.press('Escape');

        // the library dialog: a shape from the selection
        await click(await centre('c_payment'));
        await shiftClick(await centre('c_card'));
        await page.click('[data-tool-node="shape-library"] button');
        await page.waitForFunction(() => !!window.__umlStudio.controller.getLibraryDialog(), null, { timeout: 10000 });
        await page.waitForSelector('[data-tool-node="lib-preview"] canvas', { timeout: 10000 });
        await settle();
        let dialog = await lib();
        check('the library dialog lists the shapes, with the definition of the chosen one as JSON',
            dialog.rows.length === original.length && dialog.active === original[0].id && JSON.parse(dialog.json).id === original[0].id && dialog.status.includes(String(original[0].ops.length)), `${dialog.rows.length} rows · ${dialog.status}`);
        const previewDrawn = await S(() => window.__umlStudio.controller.getLibraryDialog().tool.getComponent('lib-preview')._ensurePlan().ops.length);
        check('…and a preview drawn by the diagram component itself', previewDrawn >= 2, `${previewDrawn} ops`);
        await page.click('[data-tool-node="lib-capture"] button');
        await settle();
        dialog = await lib();
        let shapes = await library();
        const captured = shapes[shapes.length - 1];
        check('"From the selection" turns the two selected classes and the generalization between them into a shape',
            shapes.length === original.length + 1 && dialog.active === captured.id && captured.w === 200 && captured.h === 300
            && captured.ops.some((op) => op.op === 'text' && op.text === 'CardPayment') && captured.ops.some((op) => op.op === 'path' && op.fixed) && dialog.status.includes('2'),
            `${captured.id} ${captured.w}×${captured.h} · ${captured.ops.length} steps · ${dialog.status}`);
        check('the library is kept in the browser', (await S(() => JSON.parse(localStorage.getItem('uml4agent.shapes') || '[]').length)) === original.length + 1);

        // editing the definition as JSON
        const edited = { ...captured, name: 'Payments', label: 'none' };
        await S((text) => window.__umlStudio.controller.getLibraryDialog().tool.getComponent('lib-json').setValue(text), JSON.stringify(edited, null, 2));
        await page.click('[data-tool-node="lib-apply"] button');
        await settle();
        shapes = await library();
        dialog = await lib();
        check('"Apply definition" replaces the shape with the edited JSON', shapes.find((s) => s.id === captured.id).name === 'Payments' && shapes.length === original.length + 1 && dialog.rows.includes('Payments'), dialog.status);
        await S(() => window.__umlStudio.controller.getLibraryDialog().tool.getComponent('lib-json').setValue('{ "id": "bad", "w": 10, "h": 10, "ops": [{ "op": "rect", "x": 0, "y": 0 }] }'));
        await page.click('[data-tool-node="lib-apply"] button');
        await settle();
        dialog = await lib();
        check('a definition that is not valid is refused, with the reason', (await library()).length === original.length + 1 && dialog.status.includes('定義有誤') && dialog.status.includes('"w"'), dialog.status);
        await S(() => window.__umlStudio.controller.getLibraryDialog().tool.getComponent('lib-json').setValue('{ nope'));
        await page.click('[data-tool-node="lib-apply"] button');
        await settle();
        check('…and so is text that is not JSON', (await lib()).status.includes('JSON') && (await library()).length === original.length + 1);

        // stencil files: export and import
        const exported = JSON.parse(await command('lib.export'));
        check('Export writes the library as a stencil file', exported.format === 'uml4agent-stencil' && exported.shapes.length === original.length + 1 && exported.shapes.some((s) => s.name === 'Payments'), `${exported.shapes.length} shapes`);
        const imported = await S(async () => {
            const stencil = { format: 'uml4agent-stencil', formatVersion: 1, name: 'Mine', shapes: [
                { id: 'ticket', name: 'Ticket', w: 120, h: 50, label: 'center', ops: [{ op: 'roundRect', x: 0, y: 0, w: 120, h: 50, radius: 10, fill: '--cl-success-light' }, { op: 'line', x1: 90, y1: 0, x2: 90, y2: 50, dash: [3, 3] }] },
                { id: 'database', name: 'Database', w: 80, h: 100, label: 'below', ops: [{ op: 'rect', x: 0, y: 0, w: 80, h: 100, fill: '@fill' }] },
            ] };
            const dialogNow = window.__umlStudio.controller.getLibraryDialog();
            const merged = await dialogNow.commands['lib.import'](null, [new File([JSON.stringify(stencil)], 'mine.stencil.json', { type: 'application/json' })]);
            const refused = await dialogNow.commands['lib.import'](null, [new File(['{ "format": "uml4agent", "model": {} }'], 'doc.json', { type: 'application/json' })]);
            return { added: merged?.added, replaced: merged?.replaced, refused };
        });
        shapes = await library();
        dialog = await lib();
        check('Import merges a stencil file: new shapes are added, a shape with the same id is replaced',
            JSON.stringify(imported.added) === '["ticket"]' && JSON.stringify(imported.replaced) === '["database"]' && shapes.length === original.length + 2 && shapes.find((s) => s.id === 'database').h === 100,
            JSON.stringify(imported));
        check('a file that is not a stencil is refused', imported.refused === null && dialog.status.includes('圖形庫檔案'), dialog.status);
        await page.click('[data-tool-node="lib-close"] button');
        await page.waitForFunction(() => !window.__umlStudio.controller.getLibraryDialog(), null, { timeout: 5000 });
        await settle();

        // the palette follows the library; the document keeps the definition it was drawn with
        check('the palette offers the new shapes', (await palette()).includes(`shape:${captured.id}`) && (await palette()).includes('shape:ticket'), (await palette()).join(','));
        await quiet();                 // a toast lies over the lower part of the canvas
        await pickTool('palette-shapes', 'shape:ticket');
        await click(await at(1150, 330));
        await pickTool('palette-shapes', 'shape:database');
        await click(await at(1150, 520));
        m = await model();
        doc = await S(() => window.__umlStudio.controller.getDocument());
        const second = m.selection[0];
        check('a library shape that changed after it was used is a new definition in the document: what was drawn stays as it was',
            JSON.stringify(doc.shapes.map((s) => s.id)) === '["database","ticket","database_2"]' && el(m, second).shape === 'database_2' && el(m, db).shape === 'database' && doc.shapes[0].h === 90,
            JSON.stringify(doc.shapes.map((s) => [s.id, s.h])));
        check('the document with custom shapes and a connector is valid', (await S(() => window.__umlStudio.controller.state.uml.issues.filter((i) => i.severity === 'error').length)) === 0);

        // copy to another document: the definition travels with the shape
        await click(await centre(db));
        await page.keyboard.press('Control+c');
        await openDocument({ format: 'uml4agent', formatVersion: 1, meta: { name: 'Other' }, model: { elements: [], relations: [] }, diagrams: [{ id: 'd_1', type: 'usecase', name: 'Cases', editable: true, nodes: [], edges: [] }] });
        await S(() => window.__umlStudio.controller.getCanvas().canvas.focus());
        await page.keyboard.press('Control+v');
        await settle();
        doc = await S(() => window.__umlStudio.controller.getDocument());
        check('pasting a shape into another document brings its definition along',
            doc.model.elements.length === 1 && doc.model.elements[0].kind === 'shape' && doc.shapes?.length === 1 && doc.shapes[0].h === 90, JSON.stringify(doc.shapes?.map((s) => s.id)));
        check('…and the palette also lists what only the document has', (await S(() => window.__umlStudio.controller.state.uml.paletteShapes.length)) === original.length + 2);

        await S((shapesBefore) => { window.__umlStudio.controller.setShapeLibrary(shapesBefore); localStorage.removeItem('uml4agent.shapes'); localStorage.removeItem('uml4agent.clipboard'); }, original);
    });

    /* ── PlantUML / Mermaid import ── */
    await section('import', async () => {
        await load('class-diagram');
        const fixture = (name) => readFileSync(new URL(`../fixtures/import/${name}`, import.meta.url), 'utf8');
        const unknown = 'moonchart\n    step one\n';                 // a kind of diagram there is no reader for
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const dialog = () => S(() => {
            const d = window.__umlStudio.controller.getImportDialog();
            if (!d) return null;
            const state = d.tool.getState ? d.tool.getState() : d.tool.state;
            return { rows: state.report.diagrams.map((row) => `${row.primary}|${row.secondary}`), active: state.report.active, notes: state.report.notes, summary: state.report.summary };
        });
        const drawn = () => S(() => window.__umlStudio.controller.getCanvas()._ensurePlan().ops.length);

        // the toolbar button: a file input that takes several files of the formats the importer knows
        const accept = await S(() => document.querySelector('[data-tool-node="import-diagrams"] input[type="file"]')?.getAttribute('accept') || '');
        check('the toolbar has an import button for PlantUML, Mermaid and Markdown files', accept.includes('.puml') && accept.includes('.mmd') && accept.includes('.md'), accept);
        const spread = await S(() => {
            const centres = [...document.querySelectorAll('[data-tool-node="toolbar-file"] > *')].map((n) => n.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => r.top + r.height / 2);
            return Math.round(Math.max(...centres) - Math.min(...centres));
        });
        check('…and the first toolbar still fits on one row', spread <= 12, `${spread} px between the highest and the lowest control`);
        await page.setInputFiles('[data-tool-node="import-diagrams"] input[type="file"]', [
            { name: 'seq-auth.puml', mimeType: 'text/plain', buffer: Buffer.from(fixture('seq-auth.puml')) },
            { name: 'flow.mmd', mimeType: 'text/plain', buffer: Buffer.from(fixture('flow.mmd')) },
            { name: 'steps.mmd', mimeType: 'text/plain', buffer: Buffer.from(unknown) },
        ]);
        await page.waitForFunction(() => !!window.__umlStudio.controller.getImportDialog(), null, { timeout: 15000 });
        await settle();
        let m = await model();
        let report = await dialog();
        check('choosing files imports each diagram as a new diagram of the document, as one undo step, and shows the first one',
            m.diagrams === 3 && m.diagram.type === 'sequence' && m.diagram.name === 'Login flow' && m.undo === 1 && (await drawn()) > 60 && (await toasts()).some((text) => text.includes('2')),
            `${m.diagrams} diagrams, showing ${m.diagram.type} "${m.diagram.name}", undo ${m.undo}`);
        check('the report lists the imported diagrams and says, file by file, what was not imported',
            report.rows.length === 2 && report.rows[0].startsWith('Login flow · 循序圖|seq-auth.puml') && report.rows[1].startsWith('flow · 流程圖|flow.mmd')
            && report.notes.includes('steps.mmd') && report.notes.includes('moonchart') && !report.notes.includes('flow.mmd:') && report.summary.includes('3'),
            `${report.rows.join(' / ')} · ${report.notes.split('\n').length} note line(s)`);
        check('the imported documents are valid', (await S(() => window.__umlStudio.controller.state.uml.issues.filter((i) => i.severity === 'error').length)) === 0);
        await page.click('[data-tool-node="report-diagrams"] button[data-item-id="' + (await S(() => window.__umlStudio.controller.getImportDialog().report.diagrams[1].diagramId)) + '"]');
        await settle();
        m = await model();
        check('choosing a diagram in the report shows it', m.diagram.type === 'flowchart' && m.diagram.nodes.length === 14 && (await drawn()) > 40, `${m.diagram.type} with ${m.diagram.nodes.length} nodes`);
        const cylinder = m.elements.find((e) => e.name === 'Back orders');
        check('a Mermaid flowchart becomes a flowchart: a cylinder is a database step, a subgraph a boundary around its steps',
            cylinder?.kind === 'flowStep' && cylinder.stepType === 'database' && m.elements.find((e) => e.name === 'Shipping')?.kind === 'boundary' && m.elements.find((e) => e.name === 'Shipping').members.length === 3,
            `${cylinder?.kind} ${cylinder?.stepType}`);
        await page.click('[data-tool-node="report-close"] button');
        await page.waitForFunction(() => !window.__umlStudio.controller.getImportDialog(), null, { timeout: 5000 });
        // an imported diagram is an ordinary diagram: its elements can be selected and edited
        const first = m.diagram.nodes.find((v) => el(m, v.ref)?.name === 'Read order').ref;
        await click(await centre(first));
        m = await model();
        check('what was imported is selected and edited like anything else', JSON.stringify(m.selection) === JSON.stringify([first]));
        await S(() => window.__umlStudio.controller.getCanvas().canvas.focus());
        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        check('one undo takes the whole import back', m.diagrams === 1 && m.diagram.id === 'd_domain' && m.elements.length === 9, `${m.diagrams} diagram(s), ${m.elements.length} elements`);

        // files with nothing to import
        const none = await S(async (text) => {
            const r = await window.__umlStudio.controller.importDiagramFiles([{ name: 'plan.mmd', text }, { name: 'notes.txt', text: 'no diagram here' }]);
            return { diagrams: r.diagrams.length, skipped: r.skipped.map((s) => `${s.file}:${s.reason}`) };
        }, unknown);
        await settle();
        m = await model();
        report = await dialog();
        check('files without a UML diagram change nothing and the report says why',
            none.diagrams === 0 && m.diagrams === 1 && m.undo === 0 && JSON.stringify(none.skipped) === '["plan.mmd:unsupported","notes.txt:unrecognised"]' && report.rows.length === 0 && report.notes.includes('plan.mmd'),
            JSON.stringify(none));
        await S(() => window.__umlStudio.controller.getImportDialog()?.commands['report.close']());
    });

    /* ── storage: browser adapter, autosave, backend probe ── */
    await section('er diagram', async () => {
        await load('class-diagram');
        const parts = (id) => S((edgeId) => window.__umlStudio.controller.getCanvas().getEdgeParts(edgeId), id);
        const saveForm = async () => { await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save'); await settle(); };
        const choose = async (field, label) => {
            await page.click(`${formField(field)} .dropdown__input`);
            await page.click(`${formField(field)} .dropdown__menu >> text="${label}"`);
        };
        const statusText = () => S(() => document.querySelector('[data-tool-node="status"]').textContent);

        // the menu of diagram types: family by family (UML first), then by what a diagram is for — a type of a family
        // is listed in both places, under its function with the mark of its family
        await page.click('[data-tool-node="add-diagram"] .dropdown__selector');
        const menu = await S(() => [...document.querySelectorAll('[data-tool-node="add-diagram"] .dropdown__option')].map((o) => o.textContent.trim()).filter((text) => text.includes('›')));
        const { families, categories } = JSON.parse(readFileSync(new URL('../../src/frontend/uml/model/diagram-rules.json', import.meta.url), 'utf8'));
        const listed = (table, of) => table.order.reduce((sum, name) => sum + of(table[name]).length, 0);
        const first = listed(families, (family) => family.diagrams);           // where the functions begin
        check('the diagram types are listed by family, then by function, each with the mark of its family',
            menu.length === first + listed(categories, (types) => types) && menu[0] === 'UML › 類別圖' && menu[12] === 'UML › 時序圖' && menu[13] === 'ER 模型 › ER 圖（鳥爪記號）' && menu[14] === 'ER 模型 › ER 圖（Chen 記法）'
            && menu[first] === '結構與資料 › 類別圖 · UML' && ['SysML › 需求圖', 'C4 模型 › C4 架構圖', '結構與資料 › ER 圖（鳥爪記號） · ER', '結構與資料 › ER 圖（Chen 記法） · ER', '需求 › 使用案例圖 · UML', '需求 › 需求圖 · SysML',
                '電路與邏輯 › 邏輯電路圖', '構想與整理 › 心智圖', '統計圖表 › 圓餅圖', '商業分析 › 文氏圖', '空間與設備 › 平面圖'].every((text) => menu.includes(text)),
            `${menu.length}: ${menu[0]} | ${menu[13]} | ${menu[14]} | ${menu[first]} | ${menu[menu.length - 1]}`);
        await page.click('[data-tool-node="add-diagram"] .dropdown__option:has-text("結構與資料 › ER 圖（鳥爪記號）")');
        await settle();
        let m = await model();
        const selector = await S(() => document.querySelector('[data-tool-node="diagram-select"]').textContent);
        check('choosing a type under its function adds that diagram; the list of diagrams shows its family', m.diagrams === 2 && m.diagram.type === 'er' && selector.includes('ER 圖') && selector.includes('· ER'), `${m.diagram.type} / ${selector.trim()}`);

        const palette = await S(() => ({
            elements: [...document.querySelectorAll('[data-tool-node="palette-elements"] button')].map((b) => b.textContent.trim()),
            relations: [...document.querySelectorAll('[data-tool-node="palette-relations"] button')].map((b) => b.textContent.trim()),
            beside: (() => { const b = document.querySelector('[data-tool-node="palette-elements"] button[data-item-id="entity"]'); const [name, mark] = b.querySelectorAll('.cl-text, span, div'); const texts = [...b.querySelectorAll('*')].filter((n) => !n.children.length && n.textContent.trim()); const r = texts.map((n) => n.getBoundingClientRect()); void name; void mark; return r.length === 2 && Math.abs(r[0].top - r[1].top) < 6 && r[1].left > r[0].left; })(),
        }));
        check('the palette of an ER diagram: entity and relationship carry the ER mark beside their name, a plain connector none',
            JSON.stringify(palette.elements) === JSON.stringify(['選取', '實體ER', '便條ER']) && JSON.stringify(palette.relations) === JSON.stringify(['關係ER', '便條錨線ER', '一般連接線']) && palette.beside,
            JSON.stringify(palette));

        // an empty diagram is shown at the maximum fit scale: place by screen position, well inside the canvas
        const area = await S(() => { const r = window.__umlStudio.controller.getCanvas().canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
        await pickTool('palette-elements', 'entity');
        await click({ x: area.x + area.w * 0.25, y: area.y + area.h * 0.3 });
        await pickTool('palette-elements', 'entity');
        await click({ x: area.x + area.w * 0.7, y: area.y + area.h * 0.3 });
        m = await model();
        const [a, b] = m.elements.filter((e) => e.kind === 'entity');
        check('entities are placed with the entity tool', !!a && !!b && a.name === 'Entity1' && b.name === 'Entity2' && m.diagram.nodes.length === 2, m.elements.filter((e) => e.kind === 'entity').map((e) => e.name).join(','));

        // its attributes are written one per line in the property form, with the keys in front
        await waitForm('columns');
        await page.fill(`${formField('columns')} textarea`, 'PK id : int\nFK ownerId : int\nlabel : varchar(40)');
        await page.click(`${formField('isWeak')} .toggle-switch`);
        await saveForm();
        m = await model();
        const edited = el(m, b.id);
        check('the form writes the attributes of an entity with their keys, and makes it a weak entity',
            JSON.stringify(edited.attributes) === JSON.stringify([{ name: 'id', type: 'int', keys: ['PK'] }, { name: 'ownerId', type: 'int', keys: ['FK'] }, { name: 'label', type: 'varchar(40)' }]) && edited.isWeak === true,
            JSON.stringify(edited.attributes));

        await pickTool('palette-relations', 'relation:relationship');
        await drag(await centre(a.id), await centre(b.id));
        m = await model();
        const rel = m.relations[m.relations.length - 1];
        let p = await parts(rel.id);
        check('dragging the relationship tool joins two entities: one to zero-or-many, a solid line',
            rel.kind === 'relationship' && rel.source === a.id && rel.target === b.id && p.heads.source === 'erOne' && p.heads.target === 'erZeroOrMany' && p.dashed === false, `${rel.kind} ${JSON.stringify(p.heads)}`);

        await S((id) => window.__umlStudio.controller.getCanvas().setSelection([id]), rel.id);
        await waitForm('targetCardinality');
        await choose('targetCardinality', '一個或多個');
        await choose('sourceCardinality', '零或一個');
        await page.click(`${formField('isIdentifying')} .toggle-switch`);
        await saveForm();
        m = await model();
        p = await parts(rel.id);
        const saved = m.relations.find((r) => r.id === rel.id);
        check('the form sets the cardinality of each end and whether the relationship is identifying; the line follows',
            saved.sourceCardinality === 'zeroOrOne' && saved.targetCardinality === 'oneOrMany' && saved.isIdentifying === false && p.heads.source === 'erZeroOrOne' && p.heads.target === 'erOneOrMany' && p.dashed === true,
            `${JSON.stringify(saved)} ${JSON.stringify(p.heads)} dashed ${p.dashed}`);
        await choose('sourceCardinality', '不標示');
        await page.click(`${formField('isIdentifying')} .toggle-switch`);
        await saveForm();
        m = await model();
        p = await parts(rel.id);
        const cleared = m.relations.find((r) => r.id === rel.id);
        check('"not shown" and "identifying" are the absence of the property: the end is bare, the line solid again',
            !('sourceCardinality' in cleared) && !('isIdentifying' in cleared) && p.heads.source === 'none' && p.dashed === false, JSON.stringify(cleared));

        const status = await statusText();
        check('an ER diagram of ER items says nothing about items outside the family', !status.includes('非 ER'), status);

        // a diagram of a family that holds custom shapes and plain connectors says how many
        await load('deployment-shapes');
        const mixed = await statusText();
        check('a UML diagram that holds custom shapes and plain connectors says so in the status bar', mixed.includes('含 10 個非 UML 項目'), mixed);
        await load('er-diagram');
        const sample = await S(() => {
            const canvas = window.__umlStudio.controller.getCanvas();
            return { lists: canvas.getEdgeParts('r_lists'), takes: canvas.getEdgeParts('r_takes'), status: document.querySelector('[data-tool-node="status"]').textContent };
        });
        check('the ER sample: an identifying relationship is solid, the others dashed, each end with its crow\'s foot',
            sample.lists.dashed === false && sample.takes.dashed === true && sample.lists.heads.target === 'erOneOrMany' && sample.takes.heads.target === 'erZeroOrMany' && !sample.status.includes('非 ER'),
            `${JSON.stringify(sample.lists.heads)} ${JSON.stringify(sample.takes.heads)}`);
    });

    await section('chen', async () => {
        await S(() => localStorage.removeItem('uml4agent.code'));
        await load('er-chen');
        const parts = (id) => S((edgeId) => window.__umlStudio.controller.getCanvas().getEdgeParts(edgeId), id);
        const tab = (text) => page.click(`[data-tool-node="side"] .tab-button:has-text("${text}")`);
        const saveForm = async () => { await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save'); await settle(); };
        const choose = async (field, label) => {
            await page.click(`${formField(field)} .dropdown__input`);
            await page.click(`${formField(field)} .dropdown__menu >> text="${label}"`);
        };
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        /** What the layout made of an entity: its rectangle and the ellipses around it, in world coordinates. */
        const entity = (id) => S((nodeId) => {
            const layout = window.__umlStudio.controller.getCanvas()._ensureLayout();
            const n = layout.nodes.find((x) => x.id === nodeId);
            return { kind: n.content.kind, rect: n.rect, double: !!n.content.double, satellites: (n.content.satellites || []).map((s) => ({ name: s.name, x: n.rect.x + s.cx, y: n.rect.y + s.cy, underline: s.underline })) };
        }, id);

        let m = await model();
        const member = await entity('e_member');
        const takes = await parts('r_takes');
        const lists = await parts('r_lists');
        check('the Chen sample: entities with their attributes as ellipses, relationships as diamonds on the line',
            m.diagram.type === 'erChen' && member.kind === 'chenEntity' && member.satellites.map((s) => s.name).join(',') === 'id,cardNumber,name,loanCount' && member.satellites[0].underline === 'solid'
            && takes.diamond.text === 'takes' && takes.halves.join(',') === 'false,true' && takes.heads.source === 'none' && lists.diamond.double === true && takes.diamond.double === false,
            `${member.satellites.map((s) => s.name).join(',')} · ${JSON.stringify(takes.diamond)} · ${takes.halves}`);

        // an ellipse belongs to its entity, a diamond to its relationship
        const ellipse = member.satellites.find((s) => s.name === 'cardNumber');
        await click(await at(ellipse.x, ellipse.y));
        m = await model();
        const pickedByEllipse = m.selection.join(',');
        await click(await at(takes.diamond.x + takes.diamond.w / 2, takes.diamond.y + takes.diamond.h / 2));
        m = await model();
        check('clicking an attribute picks its entity; clicking a diamond picks its relationship', pickedByEllipse === 'e_member' && m.selection.join(',') === 'r_takes', `${pickedByEllipse} / ${m.selection.join(',')}`);

        // dragging the entity takes its ellipses along; the ellipses then avoid the new directions of its relationships
        const start = await entity('e_copy');
        await drag(await at(start.rect.x + start.rect.w / 2, start.rect.y + start.rect.h / 2), await at(start.rect.x + start.rect.w / 2 + 300, start.rect.y + start.rect.h / 2));
        const moved = await entity('e_copy');
        check('an entity is moved with its attributes', Math.abs(moved.rect.x - start.rect.x - 300) <= 10 && moved.satellites.length === 2 && moved.satellites.every((s) => Math.abs(s.x - (moved.rect.x + moved.rect.w / 2)) < 260),
            `${start.rect.x} → ${moved.rect.x}`);
        await page.keyboard.press('Control+z');
        await settle();

        // the cardinality set in the form shows as 1 / N and as a double line
        await S(() => window.__umlStudio.controller.getCanvas().setSelection(['r_home']));
        await waitForm('sourceCardinality');
        await choose('sourceCardinality', '恰好一個');
        await saveForm();
        const home = await parts('r_home');
        check('"exactly one" at the Branch end: every member has a home branch — the Member half of the line becomes double', home.halves.join(',') === 'false,true' && Object.keys(home.labels).sort().join(',') === 'sourceMultiplicity,targetMultiplicity', JSON.stringify(home.halves));
        await page.click('[data-tool-node="canvas"] canvas');
        await page.keyboard.press('Control+z');
        await settle();

        // the Code tab writes the conceptual model as SQL: the relationship brings the key column
        await tab('程式碼');
        await settle();
        const sql = await S(() => ({ code: document.querySelector('[data-tool-node="code-preview"] code')?.textContent || '', hint: document.querySelector('[data-tool-node="code-hint"]')?.textContent || '' }));
        check('a Chen diagram is written as SQL too: key columns from the relationships, a table for many-to-many',
            sql.hint.includes('ANSI SQL') && sql.hint.includes('8') && sql.code.includes('    Member_id int NOT NULL,') && sql.code.includes('CREATE TABLE Member_Title (') && sql.code.includes('PRIMARY KEY (Loan_id, lineNo)') && !sql.hint.includes('無法寫出'),
            sql.hint);

        // the notation is a property of the diagram: the same diagram in crow's foot, and back
        await tab('屬性');
        await S(() => window.__umlStudio.controller.getCanvas().setSelection([]));
        await waitForm('diagramNotation');
        await choose('diagramNotation', '鳥爪記號');
        await saveForm();
        m = await model();
        const table = await entity('e_member');
        const crow = await parts('r_takes');
        const selector = await S(() => document.querySelector('[data-tool-node="diagram-select"]').textContent);
        check('switching the notation in the diagram form redraws the same model in crow\'s foot: tables and line ends',
            m.diagram.type === 'er' && table.kind === 'entityTable' && crow.diamond === null && crow.heads.source === 'erOne' && crow.heads.target === 'erZeroOrMany' && m.elements.length === 7 && selector.includes('鳥爪'),
            `${m.diagram.type} ${table.kind} ${JSON.stringify(crow.heads)} · ${selector.trim()}`);
        await page.click('[data-tool-node="canvas"] canvas');
        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        check('…and the switch is undone in one step', m.diagram.type === 'erChen' && (await entity('e_member')).kind === 'chenEntity');

        // a new Chen diagram from the menu: the entity tool places a rectangle, the relationship tool a diamond
        await quiet();
        await page.click('[data-tool-node="add-diagram"] .dropdown__selector');
        await page.click('[data-tool-node="add-diagram"] .dropdown__option:has-text("ER 模型 › ER 圖（Chen 記法）")');
        await settle();
        const area = await S(() => { const r = window.__umlStudio.controller.getCanvas().canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
        await pickTool('palette-elements', 'entity');
        await click({ x: area.x + area.w * 0.25, y: area.y + area.h * 0.4 });
        await pickTool('palette-elements', 'entity');
        await click({ x: area.x + area.w * 0.7, y: area.y + area.h * 0.4 });
        m = await model();
        const created = m.diagram.nodes.map((v) => v.ref);
        await pickTool('palette-relations', 'relation:relationship');
        await drag(await centre(created[0]), await centre(created[1]));
        m = await model();
        const rel = m.relations[m.relations.length - 1];
        const drawn = await parts(rel.id);
        check('a Chen diagram from the menu: entities and a relationship are drawn in Chen notation from the start',
            m.diagram.type === 'erChen' && created.length === 2 && (await entity(created[0])).kind === 'chenEntity' && rel.kind === 'relationship' && !!drawn.diamond && drawn.halves.join(',') === 'false,true',
            `${m.diagram.type} · ${JSON.stringify(drawn.halves)}`);
    });

    await section('trees', async () => {
        await load('hierarchy');
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const parentOf = (m, id) => m.relations.find((r) => r.kind === 'parentOf' && r.target === id)?.source ?? null;
        await page.click('[data-tool-node="add-diagram"] .dropdown__selector');
        const menu = await S(() => [...document.querySelectorAll('[data-tool-node="add-diagram"] .dropdown__option')].map((o) => o.textContent.trim()).filter((text) => text.includes('›')));
        await page.keyboard.press('Escape');
        await page.click('[data-tool-node="canvas"] canvas');
        check('diagram types of no family are listed under what they are for, without a mark',
            ['組織與階層 › 階層圖', '組織與階層 › 組織圖', '規劃與時程 › 甘特圖', '電路與邏輯 › 邏輯電路圖'].every((entry) => menu.includes(entry)) && !menu.some((entry) => entry.includes('階層圖 ·')), menu.slice(-5).join(' | '));
        const palette = await S(() => [...document.querySelectorAll('[data-tool-node="palette-elements"] button, [data-tool-node="palette-relations"] button')].map((b) => b.textContent.trim()));
        check('the palette of a hierarchy chart: items and the line between the levels, unmarked', palette.includes('項目') && palette.includes('上下層') && !palette.includes('項目UML'), palette.join(','));

        // Tab: a new item under the selected one, named at once; the tree is tidied
        let m = await model();
        const before = { elements: m.elements.length, undo: m.undo };
        await click(await centre('t_about'));
        await page.keyboard.press('Tab');
        await page.waitForSelector('.uml-diagram__inline-editor', { timeout: 5000 });
        await page.keyboard.type('Contact');
        await page.keyboard.press('Enter');
        await settle();
        m = await model();
        const contact = m.elements.find((e) => e.name === 'Contact');
        const about = await bounds('t_about');
        const child = contact ? await bounds(contact.id) : null;
        check('Tab adds an item under the selected one and lets it be named at once; it stands under its parent',
            !!contact && contact.kind === 'treeNode' && parentOf(m, contact.id) === 't_about' && m.elements.length === before.elements + 1
            && Math.abs((child.x + child.w / 2) - (about.x + about.w / 2)) <= 6 && child.y > about.y + about.h, `${contact?.id} under ${contact && parentOf(m, contact.id)}`);
        // Shift+Tab: one beside it
        await S((id) => window.__umlStudio.controller.getCanvas().setSelection([id]), contact.id);
        await page.click('[data-tool-node="canvas"] canvas', { position: { x: 5, y: 5 } }).catch(() => {});
        await S((id) => window.__umlStudio.controller.getCanvas().setSelection([id]), contact.id);
        await page.keyboard.press('Shift+Tab');
        await page.waitForSelector('.uml-diagram__inline-editor', { timeout: 5000 });
        await page.keyboard.type('Press');
        await page.keyboard.press('Enter');
        await settle();
        m = await model();
        const press = m.elements.find((e) => e.name === 'Press');
        const a = await bounds(contact.id);
        const b = press ? await bounds(press.id) : null;
        check('Shift+Tab adds one beside it, under the same parent, on the same level', !!press && parentOf(m, press.id) === 't_about' && Math.abs(a.y - b.y) <= 1 && b.x > a.x, `${press?.id}`);
        // an item has one parent: a second line into it is refused
        await quiet();
        await pickTool('palette-relations', 'relation:parentOf');
        await drag(await centre('t_catalogue'), await centre(press.id));
        m = await model();
        check('a second parent is refused, with the reason', parentOf(m, press.id) === 't_about' && m.relations.filter((r) => r.target === press.id).length === 1 && (await toasts()).some((text) => text.includes('上層')), JSON.stringify(await toasts()));
        await S(() => window.__umlStudio.controller.getCanvas().setTool({ type: 'select' }));

        // organisation chart: a position shows its title and unit; a vacant one is dashed
        await quiet();
        await load('org-chart');
        const card = (id) => S((nodeId) => { const n = window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.find((x) => x.id === nodeId); return { lines: n.content.lines.map((l) => l.text), dashed: n.content.dashed }; }, id);
        const vacant = await card('o_acquisitions');
        await S(() => window.__umlStudio.controller.getCanvas().setSelection(['o_acquisitions']));
        await waitForm('isVacant');
        await page.fill(`${formField('name')} input`, 'D. Petrov');
        await page.click(`${formField('isVacant')} .toggle-switch`);
        await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save');
        await settle();
        const filled = await card('o_acquisitions');
        check('a position is a card of name, title and unit; filling a vacant one makes its outline solid',
            vacant.dashed === true && JSON.stringify(vacant.lines) === JSON.stringify(['(vacant)', 'Acquisitions Librarian', 'Collections']) && filled.dashed === false && filled.lines[0] === 'D. Petrov', JSON.stringify([vacant, filled]));
    });

    await section('logic', async () => {
        await load('logic-circuit');
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const parts = (id) => S((edgeId) => window.__umlStudio.controller.getCanvas().getEdgeParts(edgeId), id);
        const tools = await S(() => [...document.querySelectorAll('[data-tool-node="palette-elements"] button')].map((b) => [b.getAttribute('data-item-id'), b.textContent.trim()]));
        check('the palette of a circuit has a tool for every kind of gate and of flip-flop',
            tools.filter(([id]) => id.startsWith('gate#')).length === 8 && tools.some(([id, text]) => id === 'gate#nand' && text === 'NAND 閘') && tools.some(([id, text]) => id === 'flipFlop#jk' && text === 'JK 正反器') && tools.some(([id]) => id === 'logicInput'),
            tools.map(([id]) => id).join(','));
        let m = await model();
        const count = m.elements.length;
        const frame = await S(() => window.__umlStudio.controller.getCanvas().getBounds());
        await pickTool('palette-elements', 'gate#nand');
        await click(await at(frame.x + 420, frame.y + frame.h + 60));
        m = await model();
        const gate = m.elements[m.elements.length - 1];
        const drawn = await S((id) => { const n = window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.find((x) => x.id === id); return { body: n.content.body, bubble: n.content.bubble, pins: Object.keys(n.pins) }; }, gate.id);
        check('a gate tool places a gate of its kind: a NAND is an AND body with the circle of negation',
            m.elements.length === count + 1 && gate.kind === 'gate' && gate.gateType === 'nand' && drawn.body === 'and' && drawn.bubble > 0 && drawn.pins.join(',') === 'in1,in2,out', JSON.stringify(drawn));

        // wires go from an output to the next free input; when every input is taken, no more
        await pickTool('palette-relations', 'relation:wire');
        await drag(await centre('in_a'), await centre(gate.id));
        await pickTool('palette-relations', 'relation:wire');
        await drag(await centre('in_b'), await centre(gate.id));
        m = await model();
        const wires = m.relations.filter((r) => r.kind === 'wire' && r.target === gate.id);
        const first = wires[0] ? await parts(wires[0].id) : null;
        const pin = await S((id) => window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.find((x) => x.id === id).pins.in1, gate.id);
        check('wires take the inputs in turn and end on the pins, at right angles',
            wires.length === 2 && wires.map((w) => w.targetPin).join(',') === 'in1,in2' && wires.every((w) => w.sourcePin === 'out') && !!first
            && Math.abs(first.points[first.points.length - 1].x - pin.x) < 0.5 && Math.abs(first.points[first.points.length - 1].y - pin.y) < 0.5
            && first.points.every((q, i) => !i || Math.abs(q.x - first.points[i - 1].x) < 0.5 || Math.abs(q.y - first.points[i - 1].y) < 0.5), JSON.stringify(wires.map((w) => [w.sourcePin, w.targetPin])));
        await quiet();
        await pickTool('palette-relations', 'relation:wire');
        await drag(await centre('in_cin'), await centre(gate.id));
        m = await model();
        check('a gate whose inputs are all taken accepts no further wire, and says why',
            m.relations.filter((r) => r.kind === 'wire' && r.target === gate.id).length === 2 && (await toasts()).some((text) => text.includes('輸入腳位')), JSON.stringify(await toasts()));
        await S(() => window.__umlStudio.controller.getCanvas().setTool({ type: 'select' }));
        // more inputs in the form make room
        await quiet();
        await S((id) => window.__umlStudio.controller.getCanvas().setSelection([id]), gate.id);
        await waitForm('gateInputs');
        await page.fill(`${formField('gateInputs')} input`, '3');
        await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save');
        await settle();
        const three = await S((id) => Object.keys(window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.find((x) => x.id === id).pins), gate.id);
        check('the number of inputs is a property of the gate', three.join(',') === 'in1,in2,in3,out', three.join(','));
        const junctions = await S(() => window.__umlStudio.controller.getCanvas()._ensureLayout().edges.filter((e) => e.junctions).reduce((sum, e) => sum + e.junctions.points.length, 0));
        check('where the wires of one output part there is a dot', junctions >= 5, String(junctions));
    });

    await section('gantt', async () => {
        await load('gantt');
        const task = async (id) => { const m = await model(); return el(m, id); };
        const rowsOf = () => S(() => window.__umlStudio.controller.getCanvas()._ensureLayout().gantt.rows.map((r) => `${' '.repeat(r.depth)}${r.text}`));
        const axis = () => S(() => { const g = window.__umlStudio.controller.getCanvas()._ensureLayout().gantt; return { dayWidth: g.axis.dayWidth, unit: g.axis.unit, x0: g.axis.x0, rowsTop: g.rowsTop, rowHeight: g.rowHeight }; });
        const saveForm = async () => { await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save'); await settle(); };
        let m = await model();
        const undo0 = m.undo;
        const ax = await axis();
        check('the Gantt sample: thirteen rows on a scale of weeks, the bars placed by their dates',
            m.diagram.type === 'gantt' && ax.unit === 'week' && ax.dayWidth === 12 && (await rowsOf()).length === 13 && (await rowsOf())[1] === ' Interviews with staff', JSON.stringify(ax));

        // dragging a bar moves the task in time, by whole days
        const bar = await bounds('k_search');
        await drag(await at(bar.x + bar.w / 2, bar.y + bar.h / 2), await at(bar.x + bar.w / 2 + 3 * ax.dayWidth + 2, bar.y + bar.h / 2));
        let search = await task('k_search');
        const moved = await bounds('k_search');
        check('dragging a bar sideways moves the task by whole days, keeping its length',
            search.start === '2026-04-02' && search.end === '2026-04-13' && Math.abs(moved.x - bar.x - 3 * ax.dayWidth) < 0.5 && Math.abs(moved.w - bar.w) < 0.5 && Math.abs(moved.y - bar.y) < 0.5, `${search.start} … ${search.end}`);
        // dragging its right edge makes it longer
        await S(() => window.__umlStudio.controller.getCanvas().setSelection(['k_search']));
        await settle();
        await drag(await at(moved.x + moved.w, moved.y + moved.h / 2), await at(moved.x + moved.w + 2 * ax.dayWidth + 1, moved.y + moved.h / 2));
        search = await task('k_search');
        check('dragging the end of a bar makes the task longer', search.start === '2026-04-02' && search.end === '2026-04-15', `${search.start} … ${search.end}`);
        // arrow keys: a day earlier or later; a place up or down
        await page.keyboard.press('ArrowLeft');
        await settle();
        search = await task('k_search');
        const order1 = await rowsOf();
        await page.keyboard.press('ArrowDown');
        await settle();
        const order2 = await rowsOf();
        check('the arrow keys move a row a day in time, or a place among the rows of its level',
            search.start === '2026-04-01' && search.end === '2026-04-14' && order1.indexOf(' Catalogue search') + 1 === order2.indexOf(' Catalogue search') && order2.indexOf(' Member pages') === order1.indexOf(' Catalogue search'), order2.slice(7, 11).join('|'));
        // a summary task moves with everything under it, and cannot be made longer by hand
        const design = await bounds('k_design');
        await drag(await at(design.x + design.w / 2, design.y + design.h / 2), await at(design.x + design.w / 2 + 7 * ax.dayWidth, design.y + design.h / 2));
        m = await model();
        check('a summary task takes the tasks under it along', el(m, 'k_sitemap').start === '2026-03-23' && el(m, 'k_pages').end === '2026-04-03' && el(m, 'k_design').start === '2026-03-16', `${el(m, 'k_sitemap').start} ${el(m, 'k_pages').end}`);
        // Tab: under the task above; Shift+Tab: out again
        await S(() => window.__umlStudio.controller.getCanvas().setSelection(['k_testing']));
        await page.click('[data-tool-node="canvas"] canvas', { position: { x: 4, y: 4 } }).catch(() => {});
        await S(() => window.__umlStudio.controller.getCanvas().setSelection(['k_testing']));
        await page.keyboard.press('Tab');
        await settle();
        const indented = await rowsOf();
        m = await model();
        await page.keyboard.press('Shift+Tab');
        await settle();
        const outdented = await rowsOf();
        check('Tab puts a row under the task above it; Shift+Tab takes it out again',
            indented.includes(' Testing') && el(m, 'k_build').members.includes('k_testing') && outdented.includes('Testing') && !outdented.includes(' Testing'), `${indented[11]} → ${outdented[11]}`);

        // a new task starts on the day it is dropped on
        const count = (await model()).elements.length;
        await pickTool('palette-elements', 'task');
        await click(await at(ax.x0 + 30 * ax.dayWidth + 3, ax.rowsTop + 12 * ax.rowHeight + 8));
        m = await model();
        const made = m.elements[m.elements.length - 1];
        const day = await S(([x]) => window.__umlStudio.controller.getCanvas()._ensureLayout().gantt.dateAt(x), [ax.x0 + 30 * ax.dayWidth + 3]);
        check('the task tool adds a row that starts on the day under the pointer', m.elements.length === count + 1 && made.kind === 'task' && made.start === day && !!made.end && made.end > made.start, `${made.start} … ${made.end} (pointer on ${day})`);

        // a dependency is drawn by dragging from one bar to another; its kind is in its form
        await pickTool('palette-relations', 'relation:precedes');
        await drag(await centre('k_members'), await centre('k_migration'));
        m = await model();
        const link = m.relations.find((r) => r.kind === 'precedes' && r.source === 'k_members' && r.target === 'k_migration');
        check('dragging from one bar to another says that the second waits for the first', !!link && m.selection.includes(link.id), link?.id);
        await waitForm('dependencyType');
        await page.click(`${formField('dependencyType')} .dropdown__input`);
        await page.click(`${formField('dependencyType')} .dropdown__menu >> text="同時開始（SS）"`);
        await saveForm();
        m = await model();
        const edge = await S((id) => window.__umlStudio.controller.getCanvas().getEdgeParts(id), link.id);
        const from = await bounds('k_members');
        check('its kind changes how the arrow runs: start to start leaves the start of the bar', m.relations.find((r) => r.id === link.id).dependencyType === 'SS' && Math.abs(edge.points[0].x - from.x) < 0.5 && edge.heads.target === 'ganttArrow', JSON.stringify(edge.points[0]));

        // the scale is a property of the chart
        await S(() => window.__umlStudio.controller.getCanvas().setSelection([]));
        await waitForm('ganttUnit');
        await page.click(`${formField('ganttUnit')} .dropdown__input`);
        await page.click(`${formField('ganttUnit')} .dropdown__menu >> text="月"`);
        await saveForm();
        const months = await axis();
        m = await model();
        check('the time scale is set in the form of the chart', months.unit === 'month' && m.diagram.gantt.unit === 'month' && m.undo > undo0, JSON.stringify(m.diagram.gantt));
        const autoDisabled = await S(() => { const b = document.querySelector('[data-tool-node="auto-layout"] button'); return b ? b.disabled : null; });
        check('there is nothing for auto layout to arrange in a Gantt chart', autoDisabled !== false, String(autoDisabled));
    });

    await section('general', async () => {
        await load('flowchart');
        const fixture = (name) => readFileSync(new URL(`../fixtures/import/${name}`, import.meta.url), 'utf8');
        const saveForm = async () => { await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save'); await settle(); };
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const holderOf = (m, id) => m.elements.find((e) => (e.members || []).includes(id))?.id ?? null;
        const drawing = (id) => S((ref) => {
            const n = window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.find((x) => x.id === ref);
            return { kind: n.content.kind, outline: n.shape, label: n.content.labelPosition, lines: n.content.lines.length, w: n.rect.w, h: n.rect.h };
        }, id);

        // the six types are listed under what they are for, without a mark
        await page.click('[data-tool-node="add-diagram"] .dropdown__selector');
        const menu = await S(() => [...document.querySelectorAll('[data-tool-node="add-diagram"] .dropdown__option')].map((o) => o.textContent.trim()).filter((text) => text.includes('›')));
        await page.keyboard.press('Escape');
        await page.click('[data-tool-node="canvas"] canvas');
        const wanted = ['流程與狀態 › 流程圖', '一般與方塊 › 方塊圖', '構想與整理 › 心智圖', '規劃與時程 › 時間軸', '規劃與時程 › 看板', '架構與部署 › 網路圖'];
        check('flowchart, block diagram, mind map, timeline, kanban board and network diagram are diagram types, listed by what they are for',
            wanted.every((entry) => menu.includes(entry)), wanted.filter((entry) => !menu.includes(entry)).join(','));

        // a flowchart: one tool for every kind of step; a step dropped on a lane belongs to it
        const tools = await S(() => [...document.querySelectorAll('[data-tool-node="palette-elements"] button')].map((b) => [b.dataset.itemId, b.textContent.trim()]));
        check('the palette of a flowchart has a tool for every kind of step, the lane and the group box',
            tools.filter(([id]) => id.startsWith('flowStep#')).length === 11 && tools.some(([id, text]) => id === 'flowStep#decision' && text === '判斷') && tools.some(([id]) => id === 'flowLane') && tools.some(([id]) => id === 'boundary'),
            tools.map(([id]) => id).join(','));
        let m = await model();
        const count = m.elements.length;
        const lane = await bounds('l_reader');
        await pickTool('palette-elements', 'flowStep#document');
        await click(await at(lane.x + lane.w / 2, lane.y + lane.h - 90));
        m = await model();
        const made = m.elements[m.elements.length - 1];
        const shown = await drawing(made.id);
        check('a step tool places a step of its kind, drawn from the legend, in the lane it is dropped on',
            m.elements.length === count + 1 && made.kind === 'flowStep' && made.stepType === 'document' && holderOf(m, made.id) === 'l_reader' && shown.kind === 'custom' && shown.lines === 1, JSON.stringify(shown));
        // the kind of a step is a property: the form changes the shape
        await waitForm('stepType');
        await page.click(`${formField('stepType')} .dropdown__input`);
        await page.click(`${formField('stepType')} .dropdown__menu >> text="判斷"`);
        await saveForm();
        m = await model();
        const changed = await drawing(made.id);
        check('the kind of a step is changed in its form, and the shape with it', el(m, made.id).stepType === 'decision' && changed.outline === 'diamond', `${el(m, made.id).stepType} ${changed.outline}`);
        // a flow: an arrow between two steps, right-angled, its text on it
        await pickTool('palette-relations', 'relation:flow');
        await drag(await centre('s_receipt'), await centre(made.id));
        m = await model();
        const flow = m.relations[m.relations.length - 1];
        const parts = await S((id) => window.__umlStudio.controller.getCanvas().getEdgeParts(id), flow.id);
        check('a flow joins two steps with an arrow', flow.kind === 'flow' && flow.source === 's_receipt' && flow.target === made.id && flow.targetHead === 'filledTriangle' && parts.heads.target === 'filledTriangle',
            `${flow.kind} ${flow.source}→${flow.target} ${JSON.stringify(parts.heads)}`);
        // auto layout arranges by lanes: the lanes lie against each other and every step is in its own
        await page.click('[data-tool-node="canvas"] canvas', { position: { x: 5, y: 5 } }).catch(() => {});
        await page.click('[data-tool-node="auto-layout"] button');
        await settle();
        await quiet();
        m = await model();
        const lanes = [await bounds('l_reader'), await bounds('l_desk'), await bounds('l_system')];
        const inLane = async (id, box) => { const b = await bounds(id); return b.x >= box.x && b.x + b.w <= box.x + box.w && b.y > box.y && b.y + b.h < box.y + box.h; };
        check('auto layout of a flowchart with lanes: lanes side by side without a gap, as long as the flow, every step in its lane',
            lanes[0].x + lanes[0].w === lanes[1].x && lanes[1].x + lanes[1].w === lanes[2].x && lanes[0].h === lanes[2].h
            && (await inLane('s_start', lanes[0])) && (await inLane(made.id, lanes[0])) && (await inLane('s_scan', lanes[1])) && (await inLane('s_notify', lanes[2])),
            JSON.stringify(lanes.map((b) => [b.x, b.w, b.h])));

        // a kanban board keeps itself tidy: a card dropped on another column joins it and takes its place
        await load('kanban');
        m = await model();
        const before = { backlog: el(m, 'c_backlog').members.length, done: el(m, 'c_done').members.length };
        const target = await bounds('k_sitemap');
        await drag(await centre('k_hours'), await at(target.x + target.w / 2, target.y + target.h + 30), { steps: 12 });
        await quiet();
        m = await model();
        const card = await bounds('k_hours');
        const column = await bounds('c_done');
        const sitemap = await bounds('k_sitemap');
        const requirements = await bounds('k_requirements');
        check('a card dragged to another column belongs to it, between the cards it was dropped between; both columns close up',
            el(m, 'c_backlog').members.length === before.backlog - 1 && el(m, 'c_done').members.join(',') === 'k_sitemap,k_hours,k_requirements'
            && card.x === sitemap.x && card.w === sitemap.w && card.y === sitemap.y + sitemap.h + 10 && requirements.y === card.y + card.h + 10 && card.x > column.x,
            `${el(m, 'c_done').members.join(',')} · card at ${card.x},${card.y}`);
        await S(() => window.__umlStudio.controller.getCanvas().canvas.focus());
        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        check('…and one undo puts it back', el(m, 'c_backlog').members.length === before.backlog && el(m, 'c_done').members.length === before.done, el(m, 'c_backlog').members.join(','));

        // a mind map grows from the keyboard, to the side its branch is on
        await load('mindmap');
        await click(await centre('t_dates'));
        await page.keyboard.press('Tab');
        await page.waitForSelector('.uml-diagram__inline-editor', { timeout: 5000 });
        await page.keyboard.type('Posters');
        await page.keyboard.press('Enter');
        await settle();
        m = await model();
        const topic = m.elements.find((e) => e.name === 'Posters');
        const dates = await bounds('t_dates');
        const child = topic ? await bounds(topic.id) : null;
        const root = await bounds('t_root');
        const branch = topic ? m.diagram.edges.find((v) => v.ref === m.relations.find((r) => r.target === topic.id).id) : null;
        check('Tab adds a topic to a mind map: under the chosen one, further out on its side, on a curved branch',
            !!topic && m.relations.some((r) => r.kind === 'parentOf' && r.source === 't_dates' && r.target === topic.id) && dates.x + dates.w < root.x && child.x + child.w < dates.x && branch.routing === 'curved',
            `${topic?.id} at ${child?.x} (Dates at ${dates.x}, root at ${root.x})`);

        // a network diagram: devices are pictures with their name underneath
        await load('network');
        const router = await drawing('n_router');
        const cloud = await drawing('n_internet');
        const link = await S(() => window.__umlStudio.controller.getCanvas().getEdgeParts('k_laptop'));
        check('a device of a network is a picture with its name below it (the cloud has it inside); a wireless link is dashed',
            router.label === 'below' && router.w === 56 && cloud.label === 'center' && cloud.lines === 1 && link.dashed === true, JSON.stringify([router, cloud, link.dashed]));

        // Mermaid: mindmap, timeline and kanban are read
        await load('class-diagram');
        const imported = await S(async (files) => {
            const r = await window.__umlStudio.controller.importDiagramFiles(files);
            return { types: r.diagrams.map((d) => d.type), nodes: r.diagrams.map((d) => d.nodes), skipped: r.skipped.length };
        }, ['mindmap.mmd', 'timeline.mmd', 'kanban.mmd'].map((name) => ({ name, text: fixture(name) })));
        await settle();
        check('Mermaid mind maps, timelines and kanban boards are imported as such', imported.types.join(',') === 'mindmap,timeline,kanban' && imported.nodes.join(',') === '12,10,7' && imported.skipped === 0, JSON.stringify(imported));
        check('…and are valid', (await S(() => window.__umlStudio.controller.state.uml.issues.filter((i) => i.severity === 'error').length)) === 0);
        await S(() => window.__umlStudio.controller.getImportDialog()?.commands['report.close']());
    });

    await section('sql', async () => {
        await S(() => localStorage.removeItem('uml4agent.code'));
        await load('er-diagram');
        const tab = (text) => page.click(`[data-tool-node="side"] .tab-button:has-text("${text}")`);
        const preview = () => S(() => ({
            code: document.querySelector('[data-tool-node="code-preview"] code')?.textContent || '',
            hint: document.querySelector('[data-tool-node="code-hint"]')?.textContent || '',
            language: window.__umlStudio.pageRenderer.getRenderer().getComponent('code-language').getValue(),
        }));
        const toasts = () => S(() => [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent));
        const quiet = async () => {
            await S(() => window.__umlStudio.controller.dismissNotifications());
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        };
        const download = async (nodeId) => {
            const [file] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click(`[data-tool-node="${nodeId}"] button`)]);
            return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') };
        };
        /** Open the language list, read what it offers, choose one. */
        const choose = async (label) => {
            await page.click('[data-tool-node="code-language"] .dropdown__selector');
            const offered = await S(() => [...document.querySelectorAll('[data-tool-node="code-language"] .dropdown__option:not(.dropdown__option--empty)')].map((o) => o.textContent.trim()));
            await page.click(`[data-tool-node="code-language"] .dropdown__option:has-text("${label}")`);
            await settle();
            return offered;
        };
        const saveForm = async () => { await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save'); await settle(); };

        await tab('程式碼');
        await settle();
        let view = await preview();
        check('the Code tab of an ER diagram shows SQL: a CREATE TABLE per entity, parents first, keys as constraints',
            view.language === 'ansi' && view.hint.includes('ANSI SQL') && view.hint.includes('6') && view.code.includes('CREATE TABLE Branch (')
            && view.code.indexOf('CREATE TABLE Member') < view.code.indexOf('CREATE TABLE Loan') && view.code.includes('memberId int NOT NULL,')
            && view.code.includes('CONSTRAINT fk_Loan_memberId FOREIGN KEY (memberId) REFERENCES Member (id)'), view.hint);

        const offered = await choose('MySQL / MariaDB');
        view = await preview();
        check('the language list offers the SQL dialects instead of the programming languages',
            JSON.stringify(offered) === JSON.stringify(['ANSI SQL', 'PostgreSQL', 'MySQL / MariaDB', 'SQLite', 'SQL Server']) && view.language === 'mysql' && view.hint.includes('MySQL'), `${offered.join(', ')} → ${view.language}`);

        // a name that is a reserved word is quoted the way the dialect quotes
        await tab('屬性');
        await S(() => window.__umlStudio.controller.getCanvas().setSelection(['e_title']));
        await waitForm('name');
        await page.fill(`${formField('name')} input`, 'Order');
        await saveForm();
        await tab('程式碼');
        await settle();
        view = await preview();
        check('with one entity selected the tab shows just its table; a reserved word is quoted as the dialect does',
            view.code.startsWith('CREATE TABLE `Order` (') && !view.code.includes('CREATE TABLE Branch') && view.hint.includes('選取的實體'), `${view.hint} | ${view.code.slice(0, 40)}`);
        await S(() => window.__umlStudio.controller.getCanvas().setSelection([]));
        await choose('SQL Server');
        view = await preview();
        check('another dialect quotes its own way, and the choice is remembered',
            view.language === 'sqlserver' && view.code.includes('CREATE TABLE [Order] (') && view.code.includes('REFERENCES [Order] (isbn)')
            && JSON.parse(await S(() => localStorage.getItem('uml4agent.code'))).dialect === 'sqlserver', view.code.slice(0, 80));

        const file = await download('code-export');
        check('Export downloads the script as one .sql file', /-sqlserver\.sql$/.test(file.name) && file.text === view.code && file.text.includes('CREATE TABLE LoanItem ('), `${file.name} · ${file.text.length} chars`);

        // reading back what was written changes nothing
        await quiet();
        const before = await model();
        const same = await S((text) => window.__umlStudio.controller.importSqlSources([{ name: 'same.sql', text }]), file.text);
        let m = await model();
        check('importing the script the diagram was written as changes nothing, and says so',
            same.changed === false && m.undo === before.undo && m.elements.length === before.elements.length && (await toasts()).some((text) => text.includes('一致')), JSON.stringify(await toasts()));

        // a changed script is merged into the diagram: through the file button of the Code tab
        await quiet();
        const changed = `${file.text.replace('city varchar(60)', 'city varchar(60),\n    phone varchar(20) NOT NULL')}\nCREATE TABLE Fine (\n  id int PRIMARY KEY,\n  loanId int NOT NULL REFERENCES Loan (id),\n  amount numeric(8, 2) DEFAULT 0\n);\nINSERT INTO Fine VALUES (1, 1, 0);\n`;
        await page.setInputFiles('[data-tool-node="code-import"] input[type="file"]', { name: 'changed.sql', mimeType: 'application/sql', buffer: Buffer.from(changed) });
        await page.waitForFunction((count) => window.__umlStudio.controller.getDocument().model.elements.length > count, before.elements.length, { timeout: 10000 });
        await settle();
        m = await model();
        const fine = m.elements.find((e) => e.name === 'Fine');
        const branch = m.elements.find((e) => e.id === 'e_branch');
        const joined = m.relations.find((r) => r.kind === 'relationship' && r.target === fine?.id);
        check('a .sql file picked in the Code tab is merged: a new entity with its relationship, a column added to an old one — one undo step',
            !!fine && fine.attributes.length === 3 && JSON.stringify(fine.attributes[1]) === JSON.stringify({ name: 'loanId', type: 'int', keys: ['FK'], isRequired: true })
            && branch.attributes.some((a) => a.name === 'phone' && a.isRequired) && joined?.source === 'e_loan' && joined.sourceCardinality === 'one' && joined.targetCardinality === 'zeroOrMany'
            && node(m, fine.id) && m.diagram.edges.some((v) => v.ref === joined.id) && m.undo === before.undo + 1 && m.selection.includes(fine.id),
            `${JSON.stringify(fine?.attributes)} · undo ${m.undo - before.undo} · ${JSON.stringify(await toasts())}`);
        const placed = await S((id) => { const canvas = window.__umlStudio.controller.getCanvas(); const mine = canvas.getItemBounds(id); return canvas.getDiagram().nodes.filter((n) => n.ref !== id).every((n) => { const b = canvas.getItemBounds(n.ref); return mine.x + mine.w <= b.x || b.x + b.w <= mine.x || mine.y + mine.h <= b.y || b.y + b.h <= mine.y; }); }, fine.id);
        check('the new entity is placed clear of the ones that were there', placed === true);
        await page.click('[data-tool-node="canvas"] canvas');
        await page.keyboard.press('Control+z');
        await settle();
        m = await model();
        check('…and undone in one step', !m.elements.some((e) => e.name === 'Fine') && !el(m, 'e_branch').attributes.some((a) => a.name === 'phone'));

        // a script with more tables than are read, chosen together with one that has gone since: neither stops anything
        await quiet();
        const many = await S(async () => {
            const controller = window.__umlStudio.controller;
            const text = Array.from({ length: 1502 }, (_, i) => `CREATE TABLE Shelf${i} (id int PRIMARY KEY, besideId int REFERENCES Shelf${Math.max(0, i - 1)} (id));`).join('\n');
            const gone = new File(['CREATE TABLE Lost (id int);'], 'gone.sql');
            gone.text = () => Promise.reject(new DOMException('gone', 'NotFoundError'));
            const start = performance.now();
            const result = await controller.commands['uml.import-code'](null, [gone, new File([text], 'shelves.sql')]);
            return { ms: Math.round(performance.now() - start), created: result.created.length, issues: result.issues.map((issue) => `${issue.code} ${issue.line} ${issue.detail}`) };
        });
        const manyTold = await toasts();
        check('a script with too many tables is merged up to the limit in seconds, and the rest is told; a file that cannot be read is told by name',
            many.created === 1500 && many.issues.join() === 'too-many-nodes 1501 2' && many.ms < 10000
            && manyTold.some((text) => text.includes('gone.sql')) && manyTold.some((text) => text.includes('圖形太多')), `${JSON.stringify(many)} · ${JSON.stringify(manyTold)}`);
        await S(() => window.__umlStudio.controller.commands['uml.undo']());
        await settle();

        // SQL has no folder to write back to
        await quiet();
        await page.click('[data-tool-node="code-sync"] button');
        await settle();
        check('writing back to a folder is not offered for SQL', (await toasts()).some((text) => text.includes('.sql')), JSON.stringify(await toasts()));

        // a class diagram gets the programming languages back
        await quiet();
        await load('class-diagram');
        await settle();
        view = await preview();
        const programming = await choose('C#');
        const back = await preview();
        check('a class diagram shows code again: the list offers the programming languages',
            view.language === 'java' && view.code.includes('.java ──') && JSON.stringify(programming) === JSON.stringify(['Java', 'C#', 'TypeScript', 'JavaScript']) && back.language === 'csharp' && back.code.includes('.cs ──'),
            `${view.language} → ${back.language} · ${programming.join(', ')}`);
        await S(() => localStorage.removeItem('uml4agent.code'));
    });

    await section('storage', async () => {
        await load('class-diagram');
        await click(await centre('c_product'));
        await page.keyboard.press('ArrowDown');
        await settle();
        await run('uml.save');
        let info = await S(() => ({ record: window.__umlStudio.controller.getRecord(), dirty: window.__umlStudio.controller.isDirty() }));
        check('Save stores the document in the browser and clears the dirty flag', info.record?.kind === 'local' && info.record.version === 1 && info.dirty === false, JSON.stringify(info.record));
        await page.keyboard.press('ArrowDown');
        await settle();
        await run('uml.save');
        await run('uml.save-as');
        await run('uml.refresh-docs');
        info = await S(() => ({
            record: window.__umlStudio.controller.getRecord(),
            rows: window.__umlStudio.pageRenderer.getRenderer().getComponent('docs-list').options.items.map((r) => r.id),
            storages: window.__umlStudio.pageRenderer.getRenderer().getComponent('storage-select').options.items.map((s) => s.label),
        }));
        check('saving again bumps the version; Save as new adds a second record', info.rows.length === 2 && info.record.id === 'local-2', info.rows.join(','));
        check('without the backend the SQLite store is offered as offline', info.storages[1].includes('未連線'), info.storages.join(' | '));
        await run('uml.set-storage', 'api');
        const storage = await S(() => window.__umlStudio.pageRenderer.getRenderer().getComponent('storage-select').getValue());
        check('choosing the offline backend falls back to the browser store', storage === 'local', String(storage));

        await page.keyboard.press('ArrowDown');
        await settle();
        const yBefore = (await model()).diagram.nodes.find((n) => n.ref === 'c_product').y;
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => window.__appReady === true || Boolean(window.__umlBootError), null, { timeout: 30000 });
        const m = await model();
        check('an unsaved edit survives a reload (autosave)', m.meta.name === 'Order System' && node(m, 'c_product').y === yBefore && m.dirty === true, `y ${node(m, 'c_product').y}`);
        // the command resolves only after the prompt is answered, so it is started without waiting for it
        await S(() => { window.__opened = window.__umlStudio.controller.commands['uml.open-stored'](null, { id: 'local-1' }); });
        const confirm = await page.waitForSelector('.modal-backdrop [role="dialog"] button:has-text("放棄變更")', { timeout: 5000 }).catch(() => null);
        check('opening another document over unsaved work asks first', !!confirm);
        if (confirm) await confirm.click();
        await S(() => window.__opened);
        await settle();
        const reopened = await S(() => ({ record: window.__umlStudio.controller.getRecord(), dirty: window.__umlStudio.controller.isDirty() }));
        check('a stored document can be reopened', reopened.record?.id === 'local-1' && reopened.dirty === false, JSON.stringify(reopened.record));
    });

    /* ── the former name: what was written as UMLMaker is still read ── */
    await section('former name', async () => {
        await load('class-diagram');
        const title = await S(() => ({ tab: document.title, heading: document.querySelector('[data-tool-node="app-title"], .tool-page__title, h1')?.textContent || '' }));
        check('the product is called Uml4Agent', title.tab === 'Uml4Agent', JSON.stringify(title));
        // a document of the former name: opened as an object or as a file, it is one of today's and is saved as such
        await openDocument({ format: 'umlmaker', formatVersion: 1, meta: { name: 'Old one' }, model: { elements: [{ id: 'c_a', kind: 'class', name: 'A' }], relations: [] },
            diagrams: [{ id: 'd_1', type: 'class', name: 'D', nodes: [{ ref: 'c_a', x: 60, y: 60 }], edges: [] }] });
        let state = await S(() => ({ format: window.__umlStudio.controller.getDocument().format, errors: window.__umlStudio.controller.state.uml.issues.filter((i) => i.severity === 'error').length }));
        check('a document written as UMLMaker opens without complaint and is of today\'s format from then on', state.format === 'uml4agent' && state.errors === 0, JSON.stringify(state));
        await S(async () => {
            const text = JSON.stringify({ format: 'umlmaker', formatVersion: 1, meta: { name: 'Old file' }, model: { elements: [], relations: [] }, diagrams: [{ id: 'd_1', type: 'usecase', name: 'U', nodes: [], edges: [] }] });
            await window.__umlStudio.controller.commands['uml.import-file'](null, [new File([text], 'old.uml.json', { type: 'application/json' })]);
        });
        await settle();
        state = await S(() => ({ format: window.__umlStudio.controller.getDocument().format, name: window.__umlStudio.controller.getDocument().meta.name, toasts: [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent) }));
        check('…and so does an old file chosen with "Open file"', state.format === 'uml4agent' && state.name === 'Old file', JSON.stringify(state));
        // what the browser kept under the former name is carried over when the Studio starts
        await S(() => {
            for (const key of Object.keys(localStorage)) if (key.startsWith('uml4agent.') || key.startsWith('umlmaker.')) localStorage.removeItem(key);
            localStorage.setItem('umlmaker.lang', 'en');
            localStorage.setItem('umlmaker.export', JSON.stringify({ scale: 3 }));
        });
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => window.__appReady === true || Boolean(window.__umlBootError), null, { timeout: 30000 });
        const carried = await S(() => ({
            lang: document.documentElement.lang, old: Object.keys(localStorage).filter((key) => key.startsWith('umlmaker.')),
            now: localStorage.getItem('uml4agent.lang'), scale: window.__umlStudio.controller.getExportOptions().scale,
        }));
        check('settings kept under the former name are carried over: the language and the export options are as they were',
            carried.lang === 'en' && carried.now === 'en' && carried.scale === 3 && carried.old.length === 0, JSON.stringify(carried));
        // back to the language the other blocks expect
        await S(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('uml4agent.')) localStorage.removeItem(key); });
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => window.__appReady === true || Boolean(window.__umlBootError), null, { timeout: 30000 });
    });

    /* ── language ── */
    await section('language', async () => {
        await load('class-diagram');           // (what is open is restored after the reload: the checks below look at a class diagram)
        await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), run('uml.set-language', 'en')]);
        await page.waitForFunction(() => window.__appReady === true || Boolean(window.__umlBootError), null, { timeout: 30000 });
        const en = await S(() => ({
            undo: document.querySelector('[data-tool-node="undo"] button')?.textContent.trim(),
            tabs: [...document.querySelectorAll('[data-tool-node="side"] .tab-button')].map((b) => b.textContent.trim()),
            palette: document.querySelector('[data-tool-node="palette-elements"] button[data-item-id="class"]')?.textContent.trim(),
            lang: document.documentElement.lang,
            // the eight tabs of the side panel on one row, inside the panel
            fits: (() => {
                const buttons = [...document.querySelectorAll('[data-tool-node="side"] .tab-button')].map((b) => b.getBoundingClientRect());
                const bar = document.querySelector('[data-tool-node="side"] .tab-list').getBoundingClientRect();
                return new Set(buttons.map((r) => Math.round(r.top))).size === 1 && buttons[buttons.length - 1].right <= bar.right + 0.5;
            })(),
        }));
        check('the English tab names fit the side panel on one row', en.fits === true, JSON.stringify(en.tabs));
        check('the Studio switches to English from the same JSON definitions', en.undo === 'Undo' && JSON.stringify(en.tabs) === '["Props","Outline","Layers","Find","JSON","Code","Issues","Docs"]' && en.palette === 'ClassUML' && en.lang === 'en', JSON.stringify(en));
        await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), run('uml.set-language', 'zh-TW')]);
        await page.waitForFunction(() => window.__appReady === true || Boolean(window.__umlBootError), null, { timeout: 30000 });
        const zh = await S(() => document.querySelector('[data-tool-node="undo"] button')?.textContent.trim());
        check('…and back to Traditional Chinese', zh === '復原', zh);
    });

    // ── the types that are no UML: charts, business diagrams, stories, facilities, architecture, processes ──
    await runKindChecks({ page, check, section, S, settle, load, at, bounds, centre, drag, click, model, pickTool, node, el, formField, waitForm });

    /* ── a broken document or autosave stops nothing and is not thrown away ── */
    await section('safe start', async () => {
        const good = (name) => ({
            format: 'uml4agent', formatVersion: 1, meta: { name },
            model: { elements: [{ id: 'c_boat', kind: 'class', name: 'Boat' }, { id: 'c_pier', kind: 'class', name: 'Pier' }], relations: [{ id: 'r_1', kind: 'association', source: 'c_boat', target: 'c_pier' }] },
            diagrams: [
                { id: 'd_1', type: 'class', name: 'Harbour', nodes: [{ ref: 'c_boat', x: 40, y: 40 }, { ref: 'c_pier', x: 300, y: 40 }], edges: [{ ref: 'r_1' }] },
                { id: 'd_2', type: 'class', name: 'Boats', nodes: [{ ref: 'c_boat', x: 80, y: 80 }], edges: [] },
            ],
        });
        const BROKEN = '{"format":"uml4agent"}';
        /** What a page shows: the document, the dialog of a refused one, the messages, the documents tab. */
        const shown = (p = page) => p.evaluate(() => {
            const { controller } = window.__umlStudio;
            const canvas = controller.getCanvas();
            const refused = controller.getRefusedDialog();
            const textOf = (id) => document.querySelector(`.uml-refused [data-tool-node="${id}"]`)?.textContent.trim() ?? '';
            return {
                name: controller.getDocument()?.meta?.name, diagram: canvas.getDiagramId(), ops: canvas._ensurePlan()?.ops.length ?? 0,
                undo: controller.getHistory().size, dirty: controller.isDirty(), selection: controller.getSelection().join(','), record: controller.getRecord()?.id ?? null,
                refused: refused ? { code: refused.reason.code, reason: textOf('refused-reason'), note: textOf('refused-note'), details: textOf('refused-issues'), text: document.querySelector('.uml-refused textarea').value } : null,
                toasts: [...document.querySelectorAll('.notification-item .notification-message')].map((n) => n.textContent),
                questions: [...document.querySelectorAll('.modal-backdrop [role="dialog"] button')].filter((b) => b.textContent.trim() === '放棄變更').length,
                docs: controller.state.uml.docs.map((row) => row.primary), status: controller.state.uml.status,
                slot: localStorage.getItem('uml4agent.autosave'), mark: localStorage.getItem('uml4agent.restoring'),
            };
        });
        const refusedOn = (p) => p.waitForFunction(() => !!window.__umlStudio?.controller.getRefusedDialog(), null, { timeout: 15000 }).then(() => p.evaluate(frames));
        const goneOn = (p) => p.waitForFunction(() => !window.__umlStudio.controller.getRefusedDialog(), null, { timeout: 10000 }).then(() => p.evaluate(frames));
        const press = (p, id) => p.click(`.uml-refused [data-tool-node="${id}"] button`);
        const file = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });

        // ── opening a file ──
        await load('class-diagram');
        await click(await centre('c_product'));
        await page.keyboard.press('ArrowDown');
        await settle();
        await S(() => window.__umlStudio.controller.getCanvas().setView({ scale: 0.8, tx: 33, ty: 44 }));
        const before = await shown();
        const contents = await S(() => JSON.stringify(window.__umlStudio.controller.getDocument()));
        const untouched = async (now) => now.name === before.name && now.undo === before.undo && now.dirty === before.dirty && now.selection === before.selection
            && (await S(() => JSON.stringify(window.__umlStudio.controller.getDocument()))) === contents;
        await page.setInputFiles('[data-tool-node="open-file"] input[type="file"]', [file('harbour.uml.json', BROKEN)]);
        await refusedOn(page);
        let now = await shown();
        check('a 22-byte file without a model is not opened: the dialog says what is missing and shows the text',
            now.refused?.code === 'missing' && now.refused.reason.includes('model') && now.refused.reason.includes('harbour.uml.json') && now.refused.text === BROKEN, now.refused?.reason);
        check('…while the document that was open stays, with its undo history, selection and unsaved mark; nobody is asked to give it up', (await untouched(now)) && now.questions === 0 && before.undo === 1 && before.dirty,
            `${now.name}, undo ${now.undo}, dirty ${now.dirty}`);
        check('…and no message says it was opened', !now.toasts.some((text) => text.includes('已開啟')), JSON.stringify(now.toasts));
        await page.keyboard.press('Escape');
        await goneOn(page);
        check('Escape closes the dialog and changes nothing', await untouched(await shown()));

        await page.setInputFiles('[data-tool-node="open-file"] input[type="file"]', [file('harbour.uml.json', '{"format": "uml4agent", ')]);
        await refusedOn(page);
        now = await shown();
        check('a file that is no JSON goes to the same dialog', now.refused?.code === 'not-json' && (await untouched(now)), now.refused?.reason);
        await page.mouse.click(5, 5);
        await settle();
        check('a click beside the dialog does not close it (what was corrected would be gone)', !!(await shown()).refused);
        await page.fill('.uml-refused textarea', BROKEN);
        await press(page, 'refused-retry');
        await page.waitForFunction(() => window.__umlStudio.controller.getRefusedDialog()?.reason.code === 'missing', null, { timeout: 5000 });
        now = await shown();
        check('trying again with a text that is still wrong says what is wrong now', now.refused.reason.includes('model') && (await untouched(now)), now.refused.reason);
        const [download] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), press(page, 'refused-download')]);
        const stream = await download.createReadStream();
        const downloaded = await new Promise((resolve) => { let text = ''; stream.on('data', (part) => { text += part; }); stream.on('end', () => resolve(text)); });
        check('the text can be downloaded as it stands in the dialog', downloaded === BROKEN && download.suggestedFilename() === 'harbour.uml.json', download.suggestedFilename());

        await page.fill('.uml-refused textarea', JSON.stringify(good('Corrected harbour'), null, 2));
        await press(page, 'refused-retry');
        const discard = await page.waitForSelector('.modal-backdrop [role="dialog"] button:has-text("放棄變更")', { timeout: 5000 }).catch(() => null);
        check('the corrected text opens — after the question about the unsaved changes', !!discard && (await untouched(await shown())));
        if (discard) await discard.click();
        await goneOn(page);
        now = await shown();
        check('…then it is the document that is open: drawn, without undo history, marked as unsaved', now.name === 'Corrected harbour' && now.ops >= 5 && now.undo === 0 && now.dirty === true && now.record === null, `${now.name}, ${now.ops} ops, undo ${now.undo}`);

        // small errors: opened, and listed
        const small = good('One loose end');
        small.model.relations[0].target = 'c_sunk';
        small.model.elements[0].colourOfHull = 'blue';
        const opened = await S((doc) => window.__umlStudio.controller.openDocument(doc), small);
        const issues = await S(() => window.__umlStudio.controller.state.uml.issues.filter((i) => i.severity === 'error').length);
        now = await shown();
        check('a document with small errors opens, and the Issues tab lists them', opened === true && now.name === 'One loose end' && !now.refused && issues >= 1, `${issues} error(s)`);

        // something fails although the check found nothing: everything is put back
        await load('class-diagram');
        await click(await centre('c_product'));
        await page.keyboard.press('ArrowDown');
        await settle();
        await S(() => window.__umlStudio.controller.getCanvas().setView({ scale: 0.8, tx: 33, ty: 44 }));
        const back = await S(async (doc) => {
            const { controller } = window.__umlStudio;
            const canvas = controller.getCanvas();
            const state = () => JSON.stringify([controller.getDocument(), controller.getHistory().size, controller.isDirty(), controller.getSelection(), canvas.getView(), canvas.getDiagramId()]);
            const was = state();
            const setTool = canvas.setTool;
            canvas.setTool = () => { canvas.setTool = setTool; throw new Error('the tool is stuck'); };
            const result = controller.openDocument(doc);
            await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            return { result, same: state() === was, view: canvas.getView() };
        }, good('Never shown'));
        await refusedOn(page);
        now = await shown();
        check('when switching itself fails, the document before is back with its history, selection and view', back.result === false && back.same && now.refused?.details.includes('the tool is stuck') && now.refused.reason.includes('Never shown'), `${JSON.stringify(back.view)} · ${now.refused?.reason}`);
        await press(page, 'refused-close');
        await goneOn(page);
        await page.keyboard.press('Control+z');
        await settle();
        check('…and Undo still works', (await model()).undo === 0);

        // ── importing: one bad file among good ones ──
        await load('class-diagram');
        const imported = await S(async () => {
            const { controller } = window.__umlStudio;
            const measurer = controller.getCanvas()._measurer;
            const width = measurer.width;
            measurer.width = (text, font) => { if (String(text).includes('Unmeasurable')) throw new RangeError('this name cannot be measured'); return width.call(measurer, text, font); };
            const count = () => [controller.getDocument().diagrams.length, controller.getDocument().model.elements.length];
            const was = count();
            try {
                const file = (name, text) => new File([text], name);
                const report = await controller.commands['uml.import-diagrams'](null, [
                    file('first.mmd', 'flowchart LR\n  a[Cast off] --> b[Sail]'),
                    file('bad.mmd', 'flowchart LR\n  a[Fine] --> b[Unmeasurable]'),
                    { name: 'gone.mmd', text: () => Promise.reject(new Error('the file was moved')) },
                    file('last.mmd', 'flowchart LR\n  c[Moor] --> d[Unload]'),
                ]);
                return { was, now: count(), files: report.diagrams.map((d) => d.file), skipped: report.skipped.map((s) => `${s.file}:${s.reason}:${s.detail}`), undo: controller.getHistory().size,
                    leftovers: JSON.stringify(controller.getDocument()).includes('Unmeasurable'), notes: controller.getImportDialog()?.tool.state.report.notes ?? '' };
            } finally {
                measurer.width = width;
            }
        });
        check('one file that fails does not stop the others: they are imported, it is listed with its reason and leaves nothing behind',
            JSON.stringify(imported.files) === '["first.mmd","last.mmd"]' && imported.skipped.length === 2 && imported.skipped.every((text) => text.includes(':failed:')) && !imported.leftovers && imported.now[0] === imported.was[0] + 2,
            JSON.stringify(imported.skipped));
        check('…the report names both files, and the whole import is one undo step', imported.undo === 1 && imported.notes.includes('bad.mmd') && imported.notes.includes('gone.mmd'), imported.notes.replace(/\n/g, ' / '));
        await S(() => window.__umlStudio.controller.getImportDialog()?.commands['report.close']());
        await run('uml.undo');
        check('…which takes all of it back', (await model()).diagrams === imported.was[0]);

        // ── starts: each in a browser context of its own, with what is in its storage before the Studio is loaded ──
        const base = page.url().replace(/index\.html.*$/, '');
        const session = async (fn, { storage = {}, route = null, permissions = [] } = {}) => {
            const context = await page.context().browser().newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1, permissions });
            try {
                const p = await context.newPage();
                p.troubles = [];
                p.on('pageerror', (error) => p.troubles.push(error.message));
                await p.addInitScript(() => {
                    window.__cspViolations = [];
                    window.addEventListener('securitypolicyviolation', (event) => window.__cspViolations.push(event.violatedDirective));
                });
                await p.goto(`${base}uml-studio.page.json`);          // the same origin, without the Studio
                await p.evaluate((entries) => { for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value); }, storage);
                if (route) await route(p);
                return await fn(p, async () => {
                    await p.goto(`${base}index.html`, { waitUntil: 'load' });
                    await p.waitForFunction(() => window.__appReady === true || Boolean(window.__umlBootError), null, { timeout: 30000 });
                });
            } finally {
                await context.close();
            }
        };
        const autosave = (content, more = {}) => JSON.stringify({ savedAt: '2026-01-02T03:04:05.000Z', content, record: null, dirty: true, diagramId: null, ...more });
        const ready = (p) => p.evaluate(() => window.__appReady === true && !window.__umlBootError);

        await session(async (p, start) => {
            await start();
            const first = await shown(p);
            check('an autosave from before this check existed is restored: document, diagram and unsaved mark', first.name === 'Old harbour' && first.diagram === 'd_2' && first.dirty && !first.refused && first.mark === '0', JSON.stringify([first.name, first.diagram, first.mark]));
        }, { storage: { 'uml4agent.autosave': autosave(good('Old harbour'), { diagramId: 'd_2' }) } });

        await session(async (p, start) => {
            const starts = [];
            for (let i = 0; i < 3; i += 1) {
                await start();
                if (i === 0) await refusedOn(p);
                else await p.evaluate(() => window.__umlStudio.controller.commands['uml.refresh-docs']());        // (what choosing the tab does)
                starts.push({ ready: await ready(p), ...(await shown(p)) });
            }
            check('a broken autosave does not stop the Studio: three starts, each with a document that is drawn', starts.every((s) => s.ready && s.name === 'Order System' && s.ops > 20), starts.map((s) => `${s.ready} ${s.name}`).join(' · '));
            check('…the first one says so and keeps what was there in the documents tab, under a name with "rescued" and the date',
                starts[0].refused?.code === 'missing' && starts[0].refused.text.replace(/\s/g, '') === BROKEN && starts[0].docs.length === 1 && starts[0].docs[0].startsWith('救回 ') && /\d/.test(starts[0].docs[0]) && starts[0].refused.note.includes(starts[0].docs[0]) && starts[0].slot === null,
                `${starts[0].docs.join()} · ${starts[0].refused?.note}`);
            check('…the next ones are ordinary starts, and the rescued document is still there', !starts[1].refused && !starts[2].refused && starts[2].docs.length === 1 && starts[2].docs[0] === starts[0].docs[0], starts[2].docs.join());

            await p.click('[data-tool-node="side"] .tab-button:has-text("文件")');
            const row = '[data-tool-node="docs-list"] button[data-item-id="local-1"]';
            await p.click(row);
            await refusedOn(p);
            check('choosing it there shows the dialog, not a success message', (await shown(p)).refused?.code === 'missing' && !(await shown(p)).toasts.some((text) => text.includes('已開啟')));
            await p.fill('.uml-refused textarea', JSON.stringify(good('Rescued harbour')));
            await press(p, 'refused-retry');
            await goneOn(p);
            const open = await shown(p);
            check('…corrected there it opens as that document, so that Save puts it right', open.name === 'Rescued harbour' && open.record === 'local-1' && open.dirty, JSON.stringify([open.name, open.record]));
            await p.evaluate(() => window.__umlStudio.controller.commands['uml.save']());
            await start();
            const after = await shown(p);
            check('…and from then on it is restored like any other', after.name === 'Rescued harbour' && !after.refused && after.dirty === false, after.name);
            check('no error reached the page in all of this', p.troubles.length === 0 && (await p.evaluate(() => window.__cspViolations.length)) === 0, p.troubles.join(' / '));
        }, { storage: { 'uml4agent.autosave': autosave(JSON.parse(BROKEN)) } });

        await session(async (p, start) => {
            await start();
            await refusedOn(p);
            const first = await shown(p);
            check('an autosave cut off in the middle is kept letter by letter', (await ready(p)) && first.refused?.code === 'not-json' && first.refused.text === '{"content":{"format":"uml4agent","mod' && first.docs.length === 1, first.refused?.reason);
            await press(p, 'refused-copy');
            const copied = await p.waitForFunction(() => navigator.clipboard.readText(), null, { timeout: 5000 }).then((handle) => handle.jsonValue()).catch(() => '');
            check('the text can be copied', copied === first.refused.text, copied);
            await press(p, 'refused-close');
            await goneOn(p);
            await p.click('[data-tool-node="side"] .tab-button:has-text("文件")');
            await p.click('[data-tool-node="docs-list"] button[data-item-id="local-1"]');
            await refusedOn(p);
            await press(p, 'refused-close');
            await goneOn(p);
            await p.evaluate(() => { window.__umlStudio.controller.commands['uml.remove-stored'](); });
            await p.click('.modal-backdrop [role="dialog"] button:has-text("確")');
            await p.waitForFunction(() => window.__umlStudio.controller.state.uml.docs.length === 0, null, { timeout: 5000 });
            check('the rescued document can be deleted in the documents tab', (await p.evaluate(() => localStorage.getItem('uml4agent.doc.local-1'))) === null);
        }, { storage: { 'uml4agent.autosave': '{"content":{"format":"uml4agent","mod' }, permissions: ['clipboard-read', 'clipboard-write'] });

        await session(async (p, start) => {
            await start();
            await refusedOn(p);
            const first = await shown(p);
            check('a start that never came to its end is not repeated: the sample is open, the document is kept, and the dialog asks',
                (await ready(p)) && first.name === 'Order System' && first.refused?.code === 'unfinished' && first.docs.length === 1 && first.docs[0].includes('Slow harbour') && first.slot === null && first.mark === '0', first.refused?.reason);
            await press(p, 'refused-retry');
            await goneOn(p);
            const open = await shown(p);
            check('…opening it again brings back the document, its diagram and its unsaved mark', open.name === 'Slow harbour' && open.diagram === 'd_2' && open.dirty && open.slot !== null, JSON.stringify([open.name, open.diagram]));
            await start();
            const next = await shown(p);
            check('…and the next start restores it without a question', next.name === 'Slow harbour' && next.dirty && !next.refused, next.name);
        }, { storage: { 'uml4agent.autosave': autosave(good('Slow harbour'), { diagramId: 'd_2' }), 'uml4agent.restoring': '1' } });

        // a full storage: the broken document stays where it is, and nothing is written over it
        await session(async (p, start) => {
            const slot = await p.evaluate(() => {
                const fill = (size) => { let n = 0; while (size >= 1) { try { localStorage.setItem(`filler.${n}`, 'x'.repeat(size)); n += 1; } catch { size = Math.floor(size / 2); } } };
                fill(1024 * 1024);
                return localStorage.getItem('uml4agent.autosave');
            });
            await start();
            await refusedOn(p);
            const first = await shown(p);
            check('with no room for a copy the Studio starts all the same, leaves the document where it is and says that nothing is kept automatically',
                (await ready(p)) && first.name === 'Order System' && first.slot === slot && first.docs.length === 0 && first.refused?.note.includes('不會自動保存') && first.status.includes('未自動保存'), first.refused?.note);
            await press(p, 'refused-close');
            await goneOn(p);
            await p.evaluate(() => { const { controller } = window.__umlStudio; controller.getCanvas().setSelection(['c_product']); controller.getCanvas().canvas.focus(); });
            await p.keyboard.press('ArrowDown');
            await p.waitForTimeout(700);
            const edited = await shown(p);
            check('…an edit is not written over it', edited.dirty && edited.slot === slot);
        }, { storage: { 'uml4agent.autosave': autosave({ format: 'uml4agent', meta: { name: 'n'.repeat(3000) } }), 'uml4agent.restoring': '0' } });

        await session(async (p, start) => {
            await start();
            const edit = async () => {
                await p.evaluate(() => { const { controller } = window.__umlStudio; controller.getCanvas().setSelection(['c_product']); controller.getCanvas().canvas.focus(); });
                await p.keyboard.press('ArrowDown');
                await p.waitForTimeout(700);
                return shown(p);
            };
            await p.evaluate(() => { let size = 1024 * 1024; let n = 0; while (size >= 1) { try { localStorage.setItem(`filler.${n}`, 'x'.repeat(size)); n += 1; } catch { size = Math.floor(size / 2); } } });
            const one = await edit();
            const told = (state) => state.toasts.filter((text) => text.includes('沒有自動保存')).length;
            const two = await edit();
            check('an edit that cannot be kept because the storage is full is said once, and the status line keeps saying it', told(one) === 1 && told(two) <= 1 && two.status.includes('未自動保存') && one.slot === null, JSON.stringify([one.toasts, two.status]));
            await p.evaluate(() => { window.__umlStudio.controller.dismissNotifications(); for (const key of Object.keys(localStorage)) if (key.startsWith('filler.')) localStorage.removeItem(key); });
            const three = await edit();
            check('…until there is room again', three.slot !== null && !three.status.includes('未自動保存') && told(three) === 0, three.status);
        });

        // ── a correction typed in the dialog is work, too ──
        const HALF = '{"format": "uml4agent", "meta": {"name": "Half"}';
        const openOn = (p, name, text) => p.evaluate(([fileName, body]) => window.__umlStudio.controller.commands['uml.import-file'](null, new File([body], fileName)), [name, text]);
        /** The question on top of the dialog, the text in the dialog, and which of the two has the focus. */
        const asked = (p) => p.evaluate(async () => {
            await new Promise((resolve) => setTimeout(resolve, 150));
            const question = [...document.querySelectorAll('.modal-backdrop')].find((n) => !n.querySelector('.uml-refused') && n.textContent.includes('修改'));
            const dialog = document.querySelector('.uml-refused')?.closest('.modal-backdrop') ?? null;
            return { question: question?.querySelector('p')?.textContent ?? null, typed: dialog?.querySelector('textarea').value ?? null, focus: question?.contains(document.activeElement) ? 'question' : dialog?.contains(document.activeElement) ? 'dialog' : 'elsewhere' };
        });
        const choose = (p, label) => p.click(`.modal-backdrop [role="dialog"] button:has-text("${label}")`);
        await session(async (p, start) => {
            await start();
            await openOn(p, 'half.uml.json', HALF);
            await refusedOn(p);
            const mended = JSON.stringify(good('Mended harbour'));
            await p.fill('.uml-refused textarea', mended);
            const stored = () => p.evaluate(() => JSON.stringify(Object.entries(localStorage).sort()));
            const was = await stored();
            await p.keyboard.press('Control+s');
            await p.waitForTimeout(200);
            check('Ctrl+S in the dialog of a refused document does not store the document behind it', (await stored()) === was && !(await shown(p)).toasts.length && (await shown(p)).docs.length === 0);
            await p.keyboard.press('Escape');
            const first = await asked(p);
            check('closing the dialog after the text was corrected asks first, and the correction is still there', !!first.question && first.typed === mended && first.focus === 'question', JSON.stringify([first.question, first.focus]));
            await choose(p, '繼續修改');
            const second = await asked(p);
            check('…going on goes on where it was', second.question === null && second.typed === mended && second.focus === 'dialog', second.focus);
            await press(p, 'refused-close');
            check('…the button in the dialog asks as well', !!(await asked(p)).question);
            await choose(p, '關閉，不保留修改');
            await goneOn(p);
            const after = await shown(p);
            check('…and closing it all the same leaves the open document as it was', after.name === 'Order System' && !after.dirty && (await p.evaluate(() => !document.querySelector('.modal-backdrop') && document.body.style.overflow !== 'hidden')), after.name);
        });

        // no room for a copy of what could not be restored: a corrected text must not be written over the only one there is
        const precious = good('Precious harbour');
        precious.model.relations = 'none';
        precious.model.elements[0].documentation = 'p'.repeat(1_500_000);
        await session(async (p, start) => {
            await start();
            await refusedOn(p);
            const slot = (await shown(p)).slot;
            await p.fill('.uml-refused textarea', JSON.stringify(good('Mended harbour')));
            await press(p, 'refused-retry');
            const first = await asked(p);
            const kept = await shown(p);
            check('opening the corrected text while the original could not be kept asks before anything is written over it', !!first.question && kept.slot === slot && kept.name === 'Order System', first.question);
            await choose(p, '繼續修改');
            const second = await shown(p);
            check('…going on leaves the original where it is', !!second.refused && second.slot === slot);
            await press(p, 'refused-retry');
            await asked(p);
            const [saved] = await Promise.all([p.waitForEvent('download', { timeout: 10000 }), choose(p, '下載原來的內容並開啟')]);
            const text = readFileSync(await saved.path(), 'utf8');
            await goneOn(p);
            const open = await shown(p);
            check('…or the original is downloaded first, whole, and then the corrected one is open and kept', JSON.stringify(JSON.parse(text)) === JSON.stringify(precious) && open.name === 'Mended harbour' && open.slot.includes('Mended harbour') && !open.status.includes('未自動保存'), `${text.length} characters, ${open.name}`);
        }, { storage: { 'uml4agent.autosave': autosave(precious), filler: 'f'.repeat(2_400_000) } });

        // ── a mistake in one place does not cost the rest of the document ──
        await session(async (p, start) => {
            await start();
            const doc = good('Small mistakes');
            doc.diagrams[0].edges[0].waypoints = [null];
            doc.diagrams[1].edges = null;
            delete doc.diagrams[1].nodes[0].x;
            const result = await openOn(p, 'small.uml.json', JSON.stringify(doc));
            await p.evaluate(frames);
            const first = await shown(p);
            const state = await p.evaluate(() => { const { uml } = window.__umlStudio.controller.state; const canvas = window.__umlStudio.controller.getCanvas(); return { diagrams: uml.diagrams.map((d) => d.label), issues: uml.issues.map((i) => i.title), view: canvas.getDiagram().nodes[0], error: canvas.getDrawError() }; });
            check('a document with one diagram that cannot be drawn opens and shows the first one that can', result === true && !first.refused && first.name === 'Small mistakes' && first.diagram === 'd_2' && first.ops >= 1 && state.error === null, `${first.diagram}, ${first.ops} ops`);
            check('…the list of diagrams and the Issues tab name the one that stays empty', state.diagrams[0].includes('畫不出來') && !state.diagrams[1].includes('畫不出來') && state.issues.some((title) => title.includes('Harbour') && title.includes('畫不出來')) && first.toasts.some((text) => text.includes('Harbour')), JSON.stringify(state.diagrams));
            check('…and a shape without a position is given one, which is said', state.view.x === 0 && state.view.y === 80 && first.toasts.some((text) => text.includes('沒有位置')), JSON.stringify([state.view, first.toasts]));
            await p.evaluate(() => window.__umlStudio.controller.commands['uml.switch-diagram'](null, 'd_1'));
            await p.evaluate(frames);
            const why = await p.evaluate(() => String(window.__umlStudio.controller.getCanvas().getDrawError()?.message ?? ''));
            check('…choosing the empty one stops nothing', (await shown(p)).diagram === 'd_1' && why !== '' && p.troubles.length === 0, `${why} ${p.troubles.join(' / ')}`);

            // a failed import takes nothing away, an edit just before opening a file is written down before the file is looked at
            const redo = await p.evaluate(async (text) => {
                const { controller } = window.__umlStudio;
                controller.openDocument(JSON.parse(text), { quiet: true });
                controller.getCanvas().setSelection(['c_boat']);
                controller.getCanvas().canvas.focus();
                return controller.getHistory().canRedo;
            }, JSON.stringify(good('Two ways')));
            await p.keyboard.press('ArrowDown');
            await p.keyboard.press('Control+z');
            const can = () => p.evaluate(() => [window.__umlStudio.controller.getHistory().canRedo, window.__umlStudio.controller.state.uml.cannotRedo]);
            const was = await can();
            await p.evaluate(() => window.__umlStudio.controller.importDiagramFiles([{ name: 'empty.puml', text: '@startgantt\n@endgantt' }]));
            check('an import that finds nothing leaves what can be redone', redo === false && was[0] === true && JSON.stringify(await can()) === JSON.stringify(was), JSON.stringify(await can()));
            const order = await p.evaluate(async (text) => {
                const { controller } = window.__umlStudio;
                const measurer = controller.getCanvas()._measurer;
                const width = measurer.width;
                const held = () => JSON.parse(localStorage.getItem('uml4agent.autosave') || 'null')?.content?.model.elements[0].name;
                controller.getCanvas().options.onBeforeChange();
                controller.getDocument().model.elements[0].name = 'Boat of this second';
                controller.getCanvas().options.onChange(controller.getDocument(), { type: 'edit' });
                const before = held();
                let first = null;
                measurer.width = (...args) => { first ??= held(); return width.apply(measurer, args); };
                try { controller.commands['uml.import-file'](null, new File([text], 'next.uml.json')); await new Promise((resolve) => setTimeout(resolve, 200)); } finally { measurer.width = width; }
                return { before, first };
            }, JSON.stringify(good('Next harbour')));
            check('an edit made just before a file is opened is kept before the file is looked at', order.before !== 'Boat of this second' && order.first === 'Boat of this second', JSON.stringify(order));
        });

        // ── two tabs: neither writes over the work of the other ──
        await session(async (p, start) => {
            const names = (page_) => page_.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('uml4agent.autosave')).map((key) => JSON.parse(localStorage.getItem(key)).content.model.elements[0].name).sort().join());
            const edit = async (page_, name) => {
                await page_.evaluate((value) => {
                    const { controller } = window.__umlStudio;
                    controller.getCanvas().options.onBeforeChange();
                    controller.getDocument().model.elements[0].name = value;
                    controller.getCanvas().options.onChange(controller.getDocument(), { type: 'edit' });
                }, name);
                await page_.waitForTimeout(600);
            };
            await start();
            await openOn(p, 'first.uml.json', JSON.stringify(good('First harbour')));
            await edit(p, 'Ferry');
            const two = await p.context().newPage();
            await two.goto(`${base}index.html`, { waitUntil: 'load' });
            await two.waitForFunction(() => window.__appReady === true, null, { timeout: 30000 });
            check('a second tab begins with the work of the first', (await shown(two)).name === 'First harbour');
            await two.evaluate((doc) => window.__umlStudio.controller.openDocument(doc, { quiet: true }), good('Second harbour'));
            await edit(two, 'Tug');
            const both = await names(two);
            await edit(p, 'Ferry and pilot');
            check('…and when both are edited, the work of both is kept', both === 'Ferry,Tug' && (await names(p)) === 'Ferry and pilot,Tug', await names(p));
            await two.reload({ waitUntil: 'load' });
            await two.waitForFunction(() => window.__appReady === true, null, { timeout: 30000 });
            await two.waitForTimeout(900);
            check('…a tab that is loaded again finds its own', (await two.evaluate(() => window.__umlStudio.controller.getDocument().model.elements[0].name)) === 'Tug' && (await shown(two)).docs.length === 0);
            const open = async () => {
                const tab = await p.context().newPage();
                await tab.goto(`${base}index.html`, { waitUntil: 'load' });
                await tab.waitForFunction(() => window.__appReady === true, null, { timeout: 30000 });
                await tab.waitForTimeout(1000);          // (what was left by tabs that are gone is looked for after the start)
                await tab.evaluate(() => window.__umlStudio.controller.commands['uml.refresh-docs']());
                return tab;
            };
            const third = await open();
            check('…a further tab takes nothing away from tabs that are open', (await shown(third)).docs.length === 0 && (await names(third)) === 'Ferry and pilot,Tug', await names(third));
            await third.close({ runBeforeUnload: true });
            await two.close({ runBeforeUnload: true });
            await p.close({ runBeforeUnload: true });
            await new Promise((resolve) => setTimeout(resolve, 400));
            const next = await open();
            const last = await shown(next);
            check('…and after both were closed the next start opens the work of one, keeps that of the other in the documents tab, and says so',
                last.name === 'Second harbour' && last.dirty && last.docs.length === 1 && last.docs[0].includes('First harbour') && last.toasts.some((text) => text.includes(last.docs[0])) && (await names(next)) === 'Tug', JSON.stringify([last.name, last.docs, last.toasts]));
        });

        // ── the documents tab with entries that are not as they should be ──
        const LEVELS = 2500;
        await session(async (p, start) => {
            await start();
            await p.click('[data-tool-node="side"] .tab-button:has-text("文件")');
            await p.waitForSelector('[data-tool-node="docs-list"] button[data-item-id="local-1"]', { timeout: 5000 });
            const docs = (await shown(p)).docs;
            check('a stored document whose date cannot be read does not empty the list', docs.length === 3 && docs.join().includes('Bad date') && docs.join().includes('No date'), docs.join());
            await p.click('[data-tool-node="docs-list"] button[data-item-id="local-1"]');
            await refusedOn(p);
            const size = (await shown(p)).refused.text.length;
            check('a document with 2,500 levels of nesting is shown as it is, not as megabytes of blanks', size > LEVELS * 6 && size < LEVELS * 7, `${size} characters`);
        }, {
            storage: {
                'uml4agent.index': JSON.stringify([{ id: 'local-1', name: 'Deep', version: 1, updatedAt: '2026-01-02T03:04:05Z' }, { id: 'local-2', name: 'Bad date', version: 3, updatedAt: 'some day' }, { id: 'local-3', name: 'No date', version: 1 }]),
                'uml4agent.doc.local-1': `{"format":"uml4agent","meta":{"name":"Deep"},"model":{"elements":[],"relations":[]},"diagrams":[],"x":${'{"a":'.repeat(LEVELS)}1${'}'.repeat(LEVELS)}}`,
            },
        });

        // ── the forms speak the language of the page ──
        await session(async (p, start) => {
            await start();
            await openOn(p, 'form.uml.json', JSON.stringify(good('Harbour')));
            await p.evaluate(() => window.__umlStudio.controller.getCanvas().setSelection(['r_1']));
            await p.waitForSelector('[data-tool-node="props-form"] .form-field', { timeout: 10000 });
            await p.evaluate(frames);
            const found = await p.evaluate(() => {
                const chinese = /[\u4e00-\u9fff]/;
                const root = document.querySelector('[data-tool-node="props-form"]');
                const out = [];
                for (const node of [root, ...root.querySelectorAll('*')]) {
                    for (const name of ['title', 'aria-label', 'placeholder']) if (chinese.test(node.getAttribute(name) || '')) out.push(`${name}=${node.getAttribute(name)}`);
                    for (const child of node.childNodes) if (child.nodeType === 3 && chinese.test(child.data)) out.push(child.data.trim());
                }
                return { out, buttons: [...root.querySelectorAll('.dynamic-form__footer button')].map((b) => b.getAttribute('aria-label') || b.textContent.trim() || b.title), choose: root.querySelectorAll('input[placeholder="Choose…"]').length };
            });
            check('on the English page the property form has no Chinese in it: the buttons, and the lists nothing was chosen in', found.out.length === 0 && found.buttons.join().includes('Save') && found.choose > 0, JSON.stringify(found));
        }, { storage: { 'uml4agent.lang': 'en' } });

        // ── the start fails for another reason ──
        const broken = async (what, pattern, respond, expected) => session(async (p, start) => {
            await start();
            const page_ = await p.evaluate(() => ({
                error: window.__umlBootError || '', ready: window.__appReady === true, alert: document.querySelector('[role="alert"]')?.innerText || '',
                visible: (document.querySelector('[role="alert"]')?.getBoundingClientRect().height || 0) > 60, kept: localStorage.getItem('uml4agent.autosave') !== null, csp: window.__cspViolations.length,
            }));
            check(`${what}: the page says so in both languages, with the error, and that the documents are still there`,
                !page_.ready && page_.error.includes(expected) && page_.alert.includes(page_.error) && page_.alert.includes('無法啟動') && page_.alert.includes('could not start') && page_.alert.includes('都還在瀏覽器裡') && page_.alert.includes('still in the browser') && page_.visible && page_.kept && page_.csp === 0,
                page_.error);
        }, { storage: { 'uml4agent.autosave': autosave(good('Kept harbour')) }, route: (p) => p.route(pattern, respond) });
        await broken('a definition file that is missing', '**/studio/uml-element-forms.json', (route) => route.fulfill({ status: 404, body: '' }), 'uml-element-forms.json');
        await broken('a definition file that is no JSON', '**/model/diagram-rules.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"half":' }), 'diagram-rules.json');
        const schemaText = readFileSync(new URL('../../src/frontend/uml/model/uml-document.schema.json', import.meta.url), 'utf8');
        const withRule = (change) => { const schema = JSON.parse(schemaText); change(schema); return (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(schema) }); };
        await broken('a document schema with a rule nobody applies', '**/model/uml-document.schema.json', withRule((schema) => { schema.$defs.shortText.format = 'email'; }), '/src/frontend/uml/model/uml-document.schema.json cannot be used:\n#/$defs/shortText: unknown keyword "format"');
        await broken('a document schema that leads nowhere', '**/model/uml-document.schema.json', withRule((schema) => { schema.properties.model = { $ref: '#/$defs/toString' }; }), '/src/frontend/uml/model/uml-document.schema.json cannot be used:\n#/properties/model: "$ref" leads to no definition');
        await broken('a page definition nobody can render', '**/uml-studio.page.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"name":"?"}' }), '');
        await broken('the scaffold is not there', '**/lib/**/*.js', (route) => route.fulfill({ status: 404, body: '' }), '');
    });
}
