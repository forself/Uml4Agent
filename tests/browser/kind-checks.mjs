// kind-checks.mjs — the diagram types that are no UML: charts, business diagrams, stories, facilities, architecture and
// processes, driven in the Studio with real mouse / keyboard events. Part of edit-checks.mjs, which hands over its helpers;
// each section starts from a freshly loaded sample and runs on its own (`--section "charts"`).

const TYPES = {
    pie: '圓餅圖', xyChart: '長條圖與折線圖', radar: '雷達圖', sankey: '桑基圖', treemap: '矩形式樹狀結構圖',
    matrix: '矩陣圖（SWOT 等）', quadrant: '四象限圖（BCG 等）', wardley: 'Wardley 地圖', cynefin: 'Cynefin 框架',
    cycle: '循環圖', steps: '流程步驟', pyramid: '金字塔圖', funnel: '漏斗圖', venn: '文氏圖', fishbone: '魚骨圖',
    railroad: '鐵道圖（語法圖）', packet: '封包圖', journey: '使用者旅程圖', gitGraph: 'Git 圖', eventModel: '事件模型',
    floorPlan: '平面圖', electrical: '基本電路圖', rack: '機架圖', data: 'JSON 與 YAML 圖',
    requirement: '需求圖', c4: 'C4 架構圖', architecture: '雲端架構圖', bpmn: 'BPMN 流程圖', sdl: 'SDL 圖', audit: '稽核圖',
};

export async function runKindChecks({ page, check, section, S, settle, load, at, bounds, centre, drag, click, model, pickTool, node, el, formField, waitForm }) {
    const issues = () => S(() => window.__umlStudio.controller.state.uml.issues.map((i) => i.message || i.code));
    const select = async (...ids) => { await S((list) => window.__umlStudio.controller.getCanvas().setSelection(list), ids); await settle(); };
    const focusCanvas = () => S(() => window.__umlStudio.controller.getCanvas().canvas.focus());
    const press = async (key) => { await focusCanvas(); await page.keyboard.press(key); await settle(); };
    const save = async () => { await page.click('[data-tool-node="props-form"] .dynamic-form__footer .basic-btn--save'); await settle(); };
    const fill = async (field, value, tag = 'input') => { await waitForm(field); await page.fill(`${formField(field)} ${tag}`, value); };
    const flip = async (field) => { await waitForm(field); await page.click(`${formField(field)} .toggle-switch`); };
    /** Chooses an entry of a dropdown in the property form (scrolled up first: the list opens below its field). */
    const choose = async (field, value) => {
        await waitForm(field);
        await S((selector) => document.querySelector(selector).scrollIntoView({ block: 'start' }), formField(field));
        await settle();
        await page.click(`${formField(field)} .dropdown__input`);
        await page.click(`${formField(field)} .dropdown__option[data-value="${value}"]`, { timeout: 5000 });
        await settle();
    };
    const undo = async () => { await press('Control+z'); };
    const layoutOf = (fn, arg) => S(fn, arg);
    /** A page point on which a press takes hold of this item (what lies over it is avoided), nearest to its middle. */
    const grip = async (id) => {
        const p = await S((itemId) => {
            const canvas = window.__umlStudio.controller.getCanvas();
            const drawn = canvas._ensureLayout().nodes.find((n) => n.id === itemId);
            const r = drawn?.rect || canvas.getItemBounds(itemId);
            canvas._ensurePlan();
            const v = canvas.getView();
            const spots = [];
            for (let i = 1; i < 12; i += 1) for (let k = 1; k < 12; k += 1) spots.push({ x: r.x + (r.w * i) / 12, y: r.y + (r.h * k) / 12, off: Math.hypot((i - 6) / 12, (k - 6) / 12) });
            spots.sort((a, b) => a.off - b.off);
            return spots.find((s) => canvas._hitTest(s.x * v.scale + v.tx, s.y * v.scale + v.ty)?.data?.id === itemId) || null;
        }, id);
        if (!p) throw new Error(`nothing to take hold of on ${id}`);
        return at(p.x, p.y);
    };
    const moveTo = async (id, x, y) => { const from = await grip(id); const to = await at(x, y); await drag(from, to, { steps: 8 }); };
    /** Drags an item so that its middle comes to lie on a world point. */
    const bring = async (id, x, y) => {
        const from = await grip(id);
        const r = await S((itemId) => window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.find((n) => n.id === itemId).rect, id);
        const middle = await at(r.x + r.w / 2, r.y + r.h / 2);
        const goal = await at(x, y);
        await drag(from, { x: from.x + goal.x - middle.x, y: from.y + goal.y - middle.y }, { steps: 8 });
    };
    const rectOf = (id) => S((itemId) => ({ ...window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.find((n) => n.id === itemId).rect }), id);
    const texts = () => S(() => window.__umlStudio.controller.getCanvas()._ensurePlan().ops.filter((op) => op.op === 'text').map((op) => op.text));
    const order = (m, kind) => m.diagram.nodes.map((n) => el(m, n.ref)).filter((e) => e?.kind === kind).map((e) => e.id);
    const showDiagram = async (type) => S(async (wanted) => {
        const { controller } = window.__umlStudio;
        const found = controller.getDocument().diagrams.find((d) => d.type === wanted);
        controller.getCanvas().setDiagramId(found.id);
        controller.getCanvas().fitToContent();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, type);

    /* ── every type from the menu: something to begin with, and every tool of its palette puts something valid on it ── */
    await section('new kinds', async () => {
        for (const [type, name] of Object.entries(TYPES)) {
            await load('class-diagram');
            await page.click('[data-tool-node="add-diagram"] .dropdown__selector');
            await page.evaluate((text) => {
                const options = [...document.querySelectorAll('[data-tool-node="add-diagram"] .dropdown__option')];
                options.find((o) => { const own = o.textContent.trim(); return own === text || own.includes(`› ${text}`); }).setAttribute('data-wanted', '');
            }, name);
            await page.click('[data-tool-node="add-diagram"] .dropdown__option[data-wanted]');
            await settle();
            const begun = await model();
            const drawn = await S(() => window.__umlStudio.controller.getCanvas()._ensurePlan().ops.length);
            const tools = await S(() => [...document.querySelectorAll('[data-tool-node="palette-elements"] button[data-item-id]')].map((b) => b.dataset.itemId).filter((id) => id !== 'select'));
            const failed = [];
            let placed = 0;
            for (const tool of tools) {
                await S(() => { const c = window.__umlStudio.controller; c.dismissNotifications(); c.getCanvas().fitToContent(); });
                const before = await model();
                await pickTool('palette-elements', tool);
                const box = await S(() => { const r = window.__umlStudio.controller.getCanvas().canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
                await click({ x: box.x + box.w * 0.62, y: box.y + box.h * 0.6 });
                await S(() => window.__umlStudio.controller.getCanvas()._closeInlineEditor(false));
                const after = await model();
                const grown = after.elements.length + after.relations.length - before.elements.length - before.relations.length;
                if (grown > 0) placed += 1; else failed.push(tool);
                await S(() => window.__umlStudio.controller.getCanvas().setTool({ type: 'select' }));
            }
            const wrong = await issues();
            const finite = await S(() => window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.every((n) => [n.rect.x, n.rect.y, n.rect.w, n.rect.h].every(Number.isFinite)));
            check(`${name}: chosen in the menu it is there at once, and each of its ${tools.length} tools puts something on it, without a problem reported`,
                begun.diagram.type === type && drawn >= 3 && tools.length > 1 && placed === tools.length && !failed.length && !wrong.length && finite,
                `${begun.diagram.type}, ${drawn} drawing steps, ${placed}/${tools.length} placed${failed.length ? `, not: ${failed.join(' ')}` : ''}${wrong.length ? `, ${wrong.slice(0, 2).join(' / ')}` : ''}`);
        }
    });

    /* ── charts: the numbers make the drawing ── */
    await section('charts', async () => {
        // pie: a slice is dragged to another place in the order; its value changes its size; a ring instead of a disc
        await load('pie');
        let m = await model();
        const slices = order(m, 'pieSlice');
        const from = await grip(slices[0]);
        const to = await grip(slices[3]);
        await drag(from, to, { steps: 10 });
        m = await model();
        const moved = order(m, 'pieSlice');
        check('dragging a slice round the pie gives it another place in the order, as one undo step',
            moved.indexOf(slices[0]) >= 2 && moved.length === slices.length && m.undo === 1, moved.slice(0, 5).join(' '));
        await undo();
        await select(slices[0]);
        await press('ArrowRight');
        m = await model();
        check('…an arrow key moves the selected slice one place on', JSON.stringify(order(m, 'pieSlice').slice(0, 2)) === JSON.stringify([slices[1], slices[0]]), order(m, 'pieSlice').slice(0, 3).join(' '));
        await select(slices[1]);
        const shares = async () => (await texts()).filter((t) => /^[\d.]+%$/.test(t)).join(' ');
        const sharesBefore = await shares();
        await fill('value', '20000');
        await save();
        m = await model();
        check('a value typed into the form changes the shares of all slices', el(m, slices[1]).value === 20000 && (await shares()) !== sharesBefore, `${sharesBefore} → ${await shares()}`);
        await select();
        await flip('chartDonut');
        await save();
        check('the form of the chart turns it into a ring', (await model()).diagram.chart.donut === true && (await issues()).length === 0);

        // columns and lines: the order of the series, their kind, the values, the way they stand
        await load('xy-chart');
        m = await model();
        const series = m.diagram.nodes.map((n) => n.ref);
        await select(series[0]);
        await press('ArrowRight');
        m = await model();
        check('an arrow key gives a series another place among the columns', m.diagram.nodes[0].ref === series[1] && m.diagram.nodes[1].ref === series[0], m.diagram.nodes.map((n) => n.ref).join(' '));
        await select(series[0]);
        await choose('seriesType', 'area');
        await fill('values', '10, 20, -, 40, 50, 60');
        await save();
        m = await model();
        check('a series is drawn another way, and takes the values typed for it: a dash is a gap',
            el(m, series[0]).seriesType === 'area' && JSON.stringify(el(m, series[0]).values) === JSON.stringify([10, 20, null, 40, 50, 60]) && (await issues()).length === 0, JSON.stringify(el(m, series[0]).values));
        await select();
        await flip('chartHorizontal');
        await flip('chartStacked');
        await fill('chartCategories', 'Mon\nTue\nWed\nThu\nFri\nSat', 'textarea');
        await save();
        m = await model();
        const words = await texts();
        check('the chart lies on its side, stacks its columns and names its categories anew',
            m.diagram.chart.isHorizontal === true && m.diagram.chart.isStacked === true && ['Mon', 'Sat'].every((t) => words.includes(t)) && (await issues()).length === 0, JSON.stringify(m.diagram.chart).slice(0, 140));

        // radar: its axes are lines of text
        await load('radar');
        await select();
        await fill('chartAxes', 'Speed\nPrice\nCare\nRange', 'textarea');
        await flip('chartPolygonGrid');
        await save();
        m = await model();
        const axes = await texts();
        check('the axes of a radar chart are typed one to a line', m.diagram.chart.categories?.length === 4 && ['Speed', 'Range'].every((t) => axes.includes(t)) && (await issues()).length === 0, JSON.stringify(m.diagram.chart).slice(0, 140));

        // sankey: a new flow is drawn from one node to another; its value is the width of its ribbon
        await load('sankey');
        m = await model();
        const flows = m.relations.length;
        await pickTool('palette-relations', 'relation:sankeyFlow');
        await drag(await grip('n_fees'), await grip('n_staff'), { steps: 8 });
        m = await model();
        const flow = m.relations.find((r) => r.source === 'n_fees' && r.target === 'n_staff');
        await S(() => window.__umlStudio.controller.getCanvas().setTool({ type: 'select' }));
        check('a flow is drawn from one node to another', m.relations.length === flows + 1 && flow?.kind === 'sankeyFlow', JSON.stringify(flow || null));
        const shareBefore = (await rectOf('n_city')).h / (await rectOf('n_gifts')).h;
        await select('f_city');
        await fill('flowValue', '1240');
        await save();
        m = await model();
        const share = async () => (await rectOf('n_city')).h / (await rectOf('n_gifts')).h;
        const shareAfter = await share();
        check('twice the value makes the bar of its node twice as tall against the others', m.relations.find((r) => r.id === 'f_city').flowValue === 1240 && Math.abs(shareAfter / shareBefore - 2) < 0.05, `${shareBefore.toFixed(2)} → ${shareAfter.toFixed(2)} times the bar of the gifts`);
        await select();
        await pickTool('palette-relations', 'relation:sankeyFlow');
        const own = await grip('n_budget');
        await drag(own, { x: own.x + 1, y: own.y + 12 }, { steps: 4 });
        m = await model();
        check('a flow back into the same node is refused', !m.relations.some((r) => r.source === r.target));
        await S(() => window.__umlStudio.controller.getCanvas().setTool({ type: 'select' }));

        // treemap: the area follows the value; Tab adds inside, a drag changes what an item belongs to
        await load('treemap');
        m = await model();
        const parentOf = (state, id) => state.relations.find((r) => r.kind === 'parentOf' && r.target === id)?.source ?? null;
        const area = async (id) => { const r = await rectOf(id); return r.w * r.h; };
        const a0 = await area('t_novels');
        await select('t_novels');
        await fill('value', '12000');
        await save();
        const a1 = await area('t_novels');
        check('a larger value takes a larger rectangle', a1 > a0 * 1.25, `${Math.round(a0)} → ${Math.round(a1)} px²`);
        await select('t_children');
        await press('Tab');
        await page.waitForSelector('.uml-diagram__inline-editor', { timeout: 5000 });
        await page.keyboard.type('Comics');
        await page.keyboard.press('Enter');
        await settle();
        m = await model();
        const comics = m.elements.find((e) => e.name === 'Comics');
        const inside = comics ? await rectOf(comics.id) : null;
        const holder = await rectOf('t_children');
        check('Tab adds an item inside the selected one and lets it be named at once',
            !!comics && parentOf(m, comics.id) === 't_children' && inside.x >= holder.x - 0.5 && inside.y >= holder.y - 0.5 && inside.x + inside.w <= holder.x + holder.w + 0.5 && inside.y + inside.h <= holder.y + holder.h + 0.5, JSON.stringify(inside));
        const goal = await rectOf('t_media');
        await bring('t_novels', goal.x + goal.w / 2, goal.y + 8);
        m = await model();
        check('dragging a rectangle into another one makes it belong there', parentOf(m, 't_novels') === 't_media' && m.relations.filter((r) => r.target === 't_novels').length === 1, `under ${parentOf(m, 't_novels')}`);
        check('…and the document is still valid', (await issues()).length === 0, (await issues()).join(' / '));
    });

    /* ── business diagrams ── */
    await section('business', async () => {
        await load('matrix');
        let m = await model();
        const cellOf = (state, id) => state.elements.find((e) => e.kind === 'matrixCell' && (e.members || []).includes(id))?.id ?? null;
        const goal = await rectOf('s2_1');
        await bring('s1_1', goal.x + goal.w / 2, goal.y + goal.h + 2);
        m = await model();
        check('a point of a SWOT matrix is dragged into another cell, between two of its points',
            cellOf(m, 's1_1') === 's2' && el(m, 's2').members.indexOf('s1_1') === 1 && !el(m, 's1').members.includes('s1_1'), el(m, 's2').members.join(' '));
        await press('ArrowDown');
        m = await model();
        check('…an arrow key moves it on within the cell', el(m, 's2').members.indexOf('s1_1') === 2, el(m, 's2').members.join(' '));
        await select();
        await fill('matrixColumns', '4');
        await fill('columnTitles', 'One\nTwo\nThree\nFour', 'textarea');
        await save();
        const cells = await Promise.all(['s1', 's2', 's3', 's4'].map(rectOf));
        check('four cells in one row, each under its title', cells.every((r) => Math.abs(r.y - cells[0].y) < 1) && (await texts()).includes('Three') && (await issues()).length === 0, cells.map((r) => Math.round(r.x)).join(' '));

        await load('quadrant');
        const area = await rectOf('p_reserve');
        await moveTo('p_reserve', area.x + area.w / 2 + 120, area.y + area.h / 2 + 90);
        m = await model();
        const point = el(m, 'p_reserve');
        check('a point of a quadrant chart is dragged to other values, the vertical one downwards', point.across > 0.45 && point.upward < 0.75 && m.undo === 1, `${point.across} / ${point.upward}`);
        await press('ArrowRight');
        m = await model();
        check('…an arrow key changes them by a hundredth', Math.abs(el(m, 'p_reserve').across - point.across - 0.01) < 1e-9, `${el(m, 'p_reserve').across}`);
        await fill('value', '40');
        await save();
        const bubble = await rectOf('p_reserve');
        check('a value turns the point into a bubble', bubble.w > area.w * 1.5, `${area.w} → ${bubble.w.toFixed(1)} px`);
        await select();
        await fill('quadrantNames', 'Stars\nQuestions\nDogs\nCows', 'textarea');
        await save();
        check('the four quadrants are named in the form of the diagram', (await texts()).filter((t) => ['Stars', 'Questions', 'Dogs', 'Cows'].includes(t)).length === 4 && (await issues()).length === 0);

        await load('wardley');
        const before = el(await model(), 'w_loan');
        const loan = await rectOf('w_loan');
        await moveTo('w_loan', loan.x + loan.w / 2 - 100, loan.y + loan.h / 2 + 40);
        m = await model();
        check('dragging a component of a Wardley map changes its evolution and its visibility', el(m, 'w_loan').evolution < before.evolution - 0.05 && el(m, 'w_loan').visibility < before.visibility - 0.03, `${el(m, 'w_loan').evolution} / ${el(m, 'w_loan').visibility}`);
        await fill('evolvesTo', '0.95');
        await flip('hasInertia');
        await choose('sourcing', 'outsource');
        await save();
        m = await model();
        check('…the form says where it will evolve to, how it is come by, and that it resists', el(m, 'w_loan').evolvesTo === 0.95 && el(m, 'w_loan').hasInertia === true && el(m, 'w_loan').sourcing === 'outsource' && (await issues()).length === 0, JSON.stringify(el(m, 'w_loan')));

        await load('cynefin');
        const law = await rectOf('c_loan');
        await bring('c_young', law.x + law.w / 2, law.y + law.h + 4);
        m = await model();
        check('a card of a Cynefin framework is dragged into another domain', el(m, 'c_young').domain === el(m, 'c_loan').domain, el(m, 'c_young').domain);
        await choose('domain', 'chaotic');
        await save();
        check('…or put there with the form', el(await model(), 'c_young').domain === 'chaotic' && (await issues()).length === 0, el(await model(), 'c_young').domain);

        // the four diagrams of stages are four drawings of the same elements
        await load('steps');
        m = await model();
        const stages = order(m, 'stage');
        const second = await rectOf(stages[1]);
        await bring(stages[3], second.x + second.w * 0.2, second.y + second.h / 2);
        m = await model();
        check('a step is dragged before another one', order(m, 'stage').indexOf(stages[3]) === 1, order(m, 'stage').join(' '));
        const kept = order(m, 'stage').join();
        const shapes = [];
        for (const type of ['cycle', 'pyramid', 'funnel', 'steps']) {
            await select();
            await choose('stagesAs', type);
            await save();
            m = await model();
            shapes.push({ type: m.diagram.type, same: order(m, 'stage').join() === kept, issues: (await issues()).length, first: JSON.stringify(await rectOf(stages[0])) });
        }
        check('the same stages drawn as a circle, a pyramid, a funnel and as steps again', shapes.map((s) => s.type).join() === 'cycle,pyramid,funnel,steps' && shapes.every((s) => s.same && !s.issues) && new Set(shapes.map((s) => s.first)).size === 4, JSON.stringify(shapes.map((s) => s.type)));

        // Venn: an intersection belongs to the sets that are switched on, and is dropped where circles overlap
        await load('venn');
        m = await model();
        await select('o_club');
        await flip('overlapOf_v_borrow');
        await save();
        m = await model();
        check('an intersection says with switches which sets it is made of', ['v_borrow', 'v_events', 'v_study'].every((id) => el(m, 'o_club').covered.includes(id)), el(m, 'o_club').covered.join(' '));
        await select('v_study');
        await press('Delete');
        m = await model();
        check('a deleted set leaves its intersections to the other sets', !el(m, 'v_study') && m.elements.filter((e) => e.kind === 'vennOverlap').every((e) => !(e.covered || []).includes('v_study')) && (await issues()).length === 0, JSON.stringify(m.elements.filter((e) => e.kind === 'vennOverlap').map((e) => e.covered)));

        // fishbone: bones grow with the keyboard, and are dragged to another cause
        await load('fishbone');
        m = await model();
        const parentOf = (state, id) => state.relations.find((r) => r.kind === 'parentOf' && r.target === id)?.source ?? null;
        await select('c_3');
        await press('Tab');
        await page.waitForSelector('.uml-diagram__inline-editor', { timeout: 5000 });
        await page.keyboard.type('Worn seal');
        await page.keyboard.press('Enter');
        await settle();
        m = await model();
        const seal = m.elements.find((e) => e.name === 'Worn seal');
        check('Tab adds a cause under the selected one', !!seal && parentOf(m, seal.id) === 'c_3', seal && parentOf(m, seal.id));
        const other = m.relations.filter((r) => r.source === 'c_effect').map((r) => r.target).find((id) => id !== parentOf(m, 'c_3'));
        const head = await rectOf(other);
        await bring('c_3', head.x + head.w / 2, head.y + head.h / 2);
        m = await model();
        check('a cause dragged onto the box of another category belongs to it, with the causes under it', parentOf(m, 'c_3') === other && parentOf(m, seal.id) === 'c_3' && (await issues()).length === 0, `${parentOf(m, 'c_3')}`);
    });

    /* ── stories: what happens one after the other ── */
    await section('stories', async () => {
        await load('journey');
        let m = await model();
        const sectionOf = (state, id) => state.elements.find((e) => e.kind === 'journeySection' && (e.members || []).includes(id))?.id ?? null;
        const task = await rectOf('t_register');
        await press('Escape');
        await select('t_register');
        await press('ArrowUp');
        m = await model();
        check('an arrow key changes how well a step of a journey goes', el(m, 't_register').score === 3, `${el(m, 't_register').score}`);
        await press('ArrowLeft');
        m = await model();
        check('…or its place in the journey', el(m, 's_card').members[0] === 't_register', el(m, 's_card').members.join(' '));
        const other = await rectOf('t_search');
        await bring('t_register', other.x + other.w * 0.9, task.y + task.h / 2);
        m = await model();
        check('a step dragged under another section belongs to it', sectionOf(m, 't_register') === 's_find', sectionOf(m, 't_register'));
        await fill('actors', 'Visitor, Volunteer');
        await save();
        m = await model();
        check('its actors are typed as names; each has a row of dots below', el(m, 't_register').actors.join() === 'Visitor,Volunteer' && (await texts()).includes('Volunteer') && (await issues()).length === 0, el(m, 't_register').actors.join());

        await load('git-graph');
        m = await model();
        const branchOf = (state, id) => state.elements.find((e) => e.kind === 'gitBranch' && (e.members || []).includes(id))?.id ?? null;
        const title = await rectOf('c_title');
        const was = branchOf(m, 'c_title');
        await bring('c_title', title.x + title.w / 2, (await rectOf('c_import')).y + 8);
        m = await model();
        check('a commit dragged onto another lane belongs to that branch', was !== 'b_main' && branchOf(m, 'c_title') === 'b_main', `${was} → ${branchOf(m, 'c_title')}`);
        await undo();
        await select('c_colours');
        await fill('commitTag', 'v0.3');
        await choose('commitType', 'highlight');
        await save();
        m = await model();
        check('its kind and its tag come from the form', el(m, 'c_colours').commitType === 'highlight' && el(m, 'c_colours').commitTag === 'v0.3' && (await texts()).includes('v0.3'), JSON.stringify(el(m, 'c_colours')));
        const links = m.relations.length;
        await pickTool('palette-relations', 'relation:gitLink');
        await drag(await grip('c_tests'), await grip('c_import'));
        m = await model();
        check('a line back where one leads already would make the history a circle: refused', m.relations.length === links, `${m.relations.length} lines`);
        await S(() => { const c = window.__umlStudio.controller; c.getCanvas().setTool({ type: 'select' }); c.dismissNotifications(); });
        await select();
        await choose('chartDirection', 'TB');
        await save();
        const down = await S(() => {
            const canvas = window.__umlStudio.controller.getCanvas();
            const at_ = new Map(canvas._ensureLayout().nodes.map((n) => [n.id, n.rect]));
            const y = canvas.getDiagram().nodes.map((n) => n.ref).filter((id) => at_.has(id) && id.startsWith('c_')).map((id) => at_.get(id).y);
            return y.length > 5 && y.every((v, i) => i === 0 || v > y[i - 1]);
        });
        check('the history runs from top to bottom', down && (await issues()).length === 0);

        await load('packet');
        const ranges = async () => (await texts()).filter((t) => /^\d+$/.test(t)).slice(0, 8).join(' ');
        const r0 = await ranges();
        await select('f_kind');
        await fill('bits', '12');
        await save();
        check('the bits of a packet are counted anew when a field grows', el(await model(), 'f_kind').bits === 12 && (await ranges()) !== r0, `${r0} → ${await ranges()}`);
        await press('ArrowLeft');
        m = await model();
        check('…an arrow key gives it another place', m.diagram.nodes.map((n) => n.ref).indexOf('f_kind') === 0, m.diagram.nodes.slice(0, 3).map((n) => n.ref).join(' '));
        await select();
        await fill('bitsPerRow', '16');
        await save();
        check('…and the row takes as many bits as the form says', (await model()).diagram.chart.bitsPerRow === 16 && (await issues()).length === 0);

        await load('event-model');
        m = await model();
        const first = m.diagram.nodes.map((n) => n.ref).filter((id) => el(m, id)?.kind === 'eventStep');
        await select(first[0]);
        await press('ArrowRight');
        m = await model();
        check('a step of an event model changes places with the next one', m.diagram.nodes.map((n) => n.ref).filter((id) => el(m, id)?.kind === 'eventStep')[1] === first[0]);
        await select('e_reserved');
        await fill('eventStream', 'Shelves');
        await save();
        m = await model();
        check('an event named to belong to a stream gets the lane of that stream', el(m, 'e_reserved').eventStream === 'Shelves' && (await texts()).includes('Shelves') && (await issues()).length === 0, el(m, 'e_reserved').eventStream);

        await load('railroad');
        m = await model();
        const rules = order(m, 'grammarRule');
        await select('r_word');
        await fill('definition', '"a" { "b" | digit } [ "c" ]', 'textarea');
        await save();
        let words = await texts();
        check('a rule of a grammar is drawn anew from its text', ['a', 'b', 'digit', 'c'].every((t) => words.includes(t)), words.slice(-8).join(' '));
        await fill('definition', '"a" { "b" ', 'textarea');
        await save();
        words = await texts();
        check('…a text that cannot be read stays on the diagram, with the place it goes wrong', words.some((t) => t.includes('{ "b"')) && el(await model(), 'r_word').definition === '"a" { "b" ', words.slice(-4).join(' | '));
        await press('ArrowUp');
        m = await model();
        check('…and the rules change places with the arrow keys', order(m, 'grammarRule').indexOf('r_word') === rules.indexOf('r_word') - 1, order(m, 'grammarRule').join(' '));

        await load('json-yaml');
        await select('t_loan');
        await fill('content', '{\n  "open": { "monday": "9 to 12" },\n  "tools": ["drill", "saw"]\n}', 'textarea');
        await fill('folded', 'tools', 'textarea');
        await save();
        words = await texts();
        check('data are drawn anew from their text; what is folded only says how much there is',
            ['open', 'monday', '9 to 12', 'tools', '[ 2 ]'].every((t) => words.includes(t)) && !words.includes('drill') && el(await model(), 't_loan').folded.join() === 'tools', words.slice(0, 12).join(' | '));
        await fill('content', '{\n  "open": 1\n  "tools": 2\n}', 'textarea');
        await save();
        words = await texts();
        check('…a comma that is missing is pointed at, and the text stays', words.some((t) => t.includes('line 3, character 3')) && words.includes('"tools": 2') && (await issues()).length === 0, words.slice(0, 6).join(' | '));
        await bring('t_branch', 300, -200);
        check('…and the texts change places by dragging', order(await model(), 'dataText').join(' ') === 't_branch t_loan', order(await model(), 'dataText').join(' '));
    });

    /* ── rooms, circuits and racks ── */
    await section('facilities', async () => {
        await load('floor-plan');
        let m = await model();
        const drawnOrder = () => S(() => window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.map((n) => n.kind));
        await pickTool('palette-elements', 'room');
        const free = await S(() => { const b = window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.map((n) => n.rect); return { x: Math.max(...b.map((r) => r.x + r.w)) + 60, y: 120 }; });
        await S((x) => { const c = window.__umlStudio.controller.getCanvas(); const v = c.getView(); c.setView({ ...v, scale: v.scale * 0.7 }); return x; }, free.x);
        await settle();
        await click(await at(free.x, free.y));
        await S(() => window.__umlStudio.controller.getCanvas()._closeInlineEditor(false));
        m = await model();
        const kinds = await drawnOrder();
        check('a room placed last still lies under walls, doors and furniture', kinds.lastIndexOf('room') < kinds.indexOf('wall') && kinds.lastIndexOf('wall') < kinds.indexOf('opening') && kinds.lastIndexOf('opening') < kinds.indexOf('furniture'), `${kinds.length} items`);
        const door = await rectOf('entrance');
        await select('entrance');
        await choose('rotation', '90');
        await save();
        const turned = await rectOf('entrance');
        check('a door is turned by a quarter: its width and its depth change places', el(await model(), 'entrance').rotation === 90 && Math.abs(turned.w - door.h) < 0.5 && Math.abs(turned.h - door.w) < 0.5, `${door.w}×${door.h} → ${turned.w}×${turned.h}`);
        check('a floor plan is not arranged by itself: the button is off', await S(() => document.querySelector('[data-tool-node="auto-layout"] button').disabled));

        await load('circuit');
        m = await model();
        const wires = m.relations.length;
        const pinAt = async (id, pin) => { const p = await S(([nodeId, name]) => window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.find((n) => n.id === nodeId).pins[name], [id, pin]); return at(p.x, p.y); };
        await pickTool('palette-relations', 'relation:circuitWire');
        await drag(await pinAt('r1', '2'), await pinAt('bt1', '1'), { steps: 10 });
        m = await model();
        const wire = m.relations[m.relations.length - 1];
        check('a wire is drawn from pin to pin', m.relations.length === wires + 1 && wire.kind === 'circuitWire' && wire.source === 'r1' && wire.sourcePin === '2' && wire.target === 'bt1' && wire.targetPin === '1', JSON.stringify(wire));
        await S(() => window.__umlStudio.controller.getCanvas().setTool({ type: 'select' }));
        const ends = async () => S((id) => { const l = window.__umlStudio.controller.getCanvas()._ensureLayout(); const e = l.edges.find((x) => x.id === id); const n = l.nodes.find((x) => x.id === 'r1'); return { start: e.points[0], pin: n.pins['2'] }; }, wire.id);
        await select('r1');
        await choose('rotation', '90');
        await save();
        const now = await ends();
        check('…and follows its pin when the part is turned', Math.hypot(now.start.x - now.pin.x, now.start.y - now.pin.y) < 0.6 && el(await model(), 'r1').rotation === 90 && (await issues()).length === 0, JSON.stringify(now));
        await pickTool('palette-elements', (await S(() => [...document.querySelectorAll('[data-tool-node="palette-elements"] button[data-item-id]')].map((b) => b.dataset.itemId).find((id) => id.includes('capacitor')))));
        const low = await S(() => { const b = window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.map((n) => n.rect); return { x: 120, y: Math.max(...b.map((r) => r.y + r.h)) + 20 }; });
        await click(await at(low.x, low.y));
        await S(() => window.__umlStudio.controller.getCanvas()._closeInlineEditor(false));
        m = await model();
        const capacitors = m.elements.filter((e) => e.partType === 'capacitor').map((e) => e.name);
        check('a new part takes the next number of its letter', new Set(capacitors).size === capacitors.length && capacitors.every((name) => /^C\d+$/.test(name)), capacitors.join(' '));

        await load('rack');
        m = await model();
        const guide = el(m, 'guide');
        await select('guide');
        await press('ArrowDown');
        m = await model();
        const down = el(m, 'guide').rackPosition;
        check('a device moves down in its rack to the next place it fits', down < guide.rackPosition, `${guide.rackPosition} → ${down}`);
        const rack2 = m.elements.find((e) => e.kind === 'rack' && e.id !== 'rackA');
        if (rack2) {
            const r = await rectOf(rack2.id);
            await bring('guide', r.x + r.w / 2, r.y + 60);
            m = await model();
            check('…and is dragged into another rack', el(m, rack2.id).members.includes('guide') && !el(m, 'rackA').members.includes('guide'), `${rack2.id} at ${el(m, 'guide').rackPosition}`);
        }
        await fill('heightUnits', '3');
        await fill('rackPosition', String(el(m, rack2 ? el(m, rack2.id).members.find((id) => id !== 'guide') : 'patch1').rackPosition));
        await save();
        const dashed = await S(() => { const c = window.__umlStudio.controller.getCanvas(); return c._ensureLayout().nodes.find((n) => n.id === 'guide').rect; });
        check('a device given a place that is taken is still drawn, and the problem said', Number.isFinite(dashed.y) && el(await model(), 'guide').heightUnits === 3, JSON.stringify(dashed));
    });

    /* ── requirements and architecture ── */
    await section('architecture', async () => {
        await load('requirement');
        let m = await model();
        const count = m.relations.length;
        await pickTool('palette-relations', 'relation:reqSatisfy');
        await drag(await grip('r_cold'), await grip('r_log'));
        await S(() => window.__umlStudio.controller.dismissNotifications());
        await pickTool('palette-relations', 'relation:reqVerify');
        await drag(await grip('e_horn'), await grip('r_log'));
        m = await model();
        const verify = m.relations.find((r) => r.kind === 'reqVerify' && r.source === 'e_horn' && r.target === 'r_log');
        check('an element is drawn to verify a requirement; the line carries its keyword', !!verify && m.relations.length >= count + 1 && (await texts()).filter((t) => t === '«verify»').length >= 1, JSON.stringify(verify || null));
        await S(() => { const c = window.__umlStudio.controller; c.getCanvas().setTool({ type: 'select' }); c.dismissNotifications(); });
        await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
        await pickTool('palette-relations', 'relation:reqContains');
        const contains = m.relations.filter((r) => r.kind === 'reqContains').length;
        await drag(await grip('r_log'), await grip('r_range'));
        m = await model();
        check('a requirement is part of one other requirement only: a second one is refused', m.relations.filter((r) => r.kind === 'reqContains').length === contains, `${contains} lines`);
        await S(() => { const c = window.__umlStudio.controller; c.getCanvas().setTool({ type: 'select' }); c.dismissNotifications(); });
        const tall = await rectOf('r_log');
        await select('r_log');
        await fill('requirementText', 'Every reading is written down once a minute and kept for five years, so that an inspector can follow what a shelf went through.', 'textarea');
        await choose('risk', 'high');
        await save();
        m = await model();
        const grown = await rectOf('r_log');
        check('its text wraps: the box grows downwards, not sideways', grown.h > tall.h && grown.w <= 230 && el(m, 'r_log').risk === 'high' && (await issues()).length === 0, `${tall.w}×${tall.h} → ${grown.w}×${grown.h}`);

        await load('c4');
        await select('s_orders');
        await fill('description', 'Takes orders.', 'textarea');
        await flip('isExternal');
        await choose('c4Shape', 'database');
        await save();
        m = await model();
        check('a C4 box says what it is, and may lie out of scope', el(m, 's_orders').isExternal === true && el(m, 's_orders').description === 'Takes orders.' && (await texts()).includes('Takes orders.'), JSON.stringify(el(m, 's_orders')));
        await pickTool('palette-relations', 'relation:c4Rel');
        await drag(await grip('p_customer'), await grip('s_books'), { steps: 8 });
        m = await model();
        const rel = m.relations.find((r) => r.source === 'p_customer' && r.target === 's_books');
        await S(() => window.__umlStudio.controller.getCanvas().setTool({ type: 'select' }));
        await select(rel?.id);
        await fill('technology', 'HTTPS');
        await save();
        check('a relationship says by what technology, in brackets under its name', rel?.kind === 'c4Rel' && (await texts()).includes('[HTTPS]') && (await issues()).length === 0, JSON.stringify(rel || null));

        await load('architecture');
        const group = node(await model(), 'g_public');
        const inside = node(await model(), 's_gateway');
        const grab = await at(group.x + group.w - 14, group.y + group.h - 10);
        await drag(grab, { x: grab.x + 60, y: grab.y + 40 });
        m = await model();
        check('a group of an architecture diagram takes what it holds along', node(m, 'g_public').x !== group.x && node(m, 's_gateway').x - inside.x === node(m, 'g_public').x - group.x, `${node(m, 'g_public').x - group.x}, ${node(m, 's_gateway').x - inside.x}`);
        await select('s_gateway');
        const picture = () => S(() => JSON.stringify(window.__umlStudio.controller.getCanvas()._ensureLayout().nodes.find((n) => n.id === 's_gateway').content.ops || window.__umlStudio.controller.getCanvas()._ensurePlan().ops.filter((op) => op.id === 's_gateway')).length);
        const icon = await picture();
        await choose('serviceType', 'database');
        await save();
        check('another kind of service has another picture', el(await model(), 's_gateway').serviceType === 'database' && (await issues()).length === 0, `${icon} → ${await picture()}`);
    });

    /* ── BPMN, SDL and audit diagrams ── */
    await section('processes', async () => {
        await load('bpmn');
        // the name of a pool is written upwards in the band at its left: that is where it is changed
        const pool = await rectOf('bakery');
        const band = await at(pool.x + 10, pool.y + pool.h / 2);
        await page.mouse.dblclick(band.x, band.y);
        await page.waitForSelector('.uml-diagram__inline-editor', { timeout: 5000 });
        const box = await S(() => { const r = document.querySelector('.uml-diagram__inline-editor').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
        await page.keyboard.press('Control+a');
        await page.keyboard.type('Corner bakery');
        await page.keyboard.press('Enter');
        await settle();
        let m = await model();
        check('the name of a pool is changed where it stands', el(m, 'bakery').name === 'Corner bakery' && Math.abs(box.y + box.h / 2 - band.y) < 3 && box.x <= band.x && box.x + box.w >= band.x && box.w < 400, JSON.stringify({ box, band }));
        await undo();
        m = await model();
        const holder = (state, id) => state.elements.find((e) => (e.members || []).includes(id))?.id ?? null;
        const lateBefore = await rectOf('late');
        const depositBefore = await rectOf('deposit');
        await bring('deposit', depositBefore.x + depositBefore.w / 2 + 40, depositBefore.y + depositBefore.h / 2 + 30);
        const late = await rectOf('late');
        const deposit = await rectOf('deposit');
        check('an event on the border of a task moves with it', deposit.x !== depositBefore.x && Math.abs((late.x - lateBefore.x) - (deposit.x - depositBefore.x)) < 0.5 && Math.abs((late.y - lateBefore.y) - (deposit.y - depositBefore.y)) < 0.5, `${late.x - lateBefore.x} / ${deposit.x - depositBefore.x}`);
        await undo();
        const kitchen = await rectOf('kitchen');
        await bring('details', kitchen.x + 180, kitchen.y + kitchen.h / 2);
        m = await model();
        check('a task dropped in another lane belongs to it', holder(m, 'details') === 'kitchen', holder(m, 'details'));
        await undo();
        // what no line may join
        const refused = async (tool, from, to) => {
            const before = (await model()).relations.length;
            await pickTool('palette-relations', tool);
            await drag(await grip(from), await grip(to), { steps: 8 });
            const after = (await model()).relations.length;
            await S(() => { const c = window.__umlStudio.controller; c.getCanvas().setTool({ type: 'select' }); c.dismissNotifications(); });
            await page.waitForFunction(() => !document.querySelector('.notification-item'), null, { timeout: 5000 }).catch(() => {});
            return after === before;
        };
        const no = [await refused('relation:sequenceFlow', 'cancelled', 'details'), await refused('relation:sequenceFlow', 'details', 'order'), await refused('relation:sequenceFlow', 'details', 'form')];
        check('no sequence flow leaves an end event, enters a start event or joins data', no.every(Boolean), no.join());
        const yes = !(await refused('relation:sequenceFlow', 'details', 'cancelled'));
        check('…a task and an end event are joined', yes);
        await select('details');
        await choose('taskType', 'service');
        await choose('activityLoop', 'parallel');
        await save();
        m = await model();
        check('the marks of a task come from its form', el(m, 'details').taskType === 'service' && (await issues()).length === 0, JSON.stringify(el(m, 'details')));
        // the lanes stay whole when the process is arranged
        const flowsRight = async () => S(() => {
            const l = window.__umlStudio.controller.getCanvas()._ensureLayout();
            const lanes = l.nodes.filter((n) => n.kind === 'bpmnLane').map((n) => n.rect).sort((a, b) => a.y - b.y);
            const x = (id) => l.nodes.find((n) => n.id === id).rect.x;
            return { touching: lanes.every((r, i) => i === 0 || Math.abs(lanes[i - 1].y + lanes[i - 1].h - r.y) < 0.6), order: x('order') < x('details') && x('details') < x('free') && x('free') < x('deposit') };
        });
        await page.click('[data-tool-node="auto-layout"] button');
        await settle();
        const arranged = await flowsRight();
        check('arranged automatically, the lanes lie one against the other and the process runs from left to right', arranged.touching && arranged.order && (await issues()).length === 0, JSON.stringify(arranged));

        for (const [sample, id, field, value] of [['sdl', 'shut', 'sdlType', 'output'], ['audit', 'match', 'auditType', 'manualFile']]) {
            await load(sample);
            const before = await rectOf(id);
            await select(id);
            await choose(field, value);
            await save();
            m = await model();
            check(`a symbol of the ${sample} diagram is changed into another kind`, el(m, id)[field] === value && (await issues()).length === 0, `${JSON.stringify(el(m, id))} ${before.w}×${before.h}`);
            await page.click('[data-tool-node="auto-layout"] button');
            await settle();
            const down = await S(() => { const l = window.__umlStudio.controller.getCanvas()._ensureLayout(); const by = new Map(l.nodes.map((n) => [n.id, n.rect])); const doc = window.__umlStudio.controller.getDocument(); const flows = doc.model.relations.filter((r) => r.kind === 'flow'); return flows.filter((r) => by.get(r.source).y < by.get(r.target).y + 1).length / flows.length; });
            check(`…and arranged from top to bottom`, down > 0.7, down.toFixed(2));
        }
    });
}
