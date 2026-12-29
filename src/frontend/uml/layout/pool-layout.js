/**
 * pool-layout.js — automatic arrangement of processes, drawn in pools and lanes or in none (autoLayout.algorithm "pools";
 * a BPMN diagram). Pure, no DOM.
 *
 * All processes of a diagram share one set of columns: a step stands in the column that says how far along its flow it is,
 * and what a message starts never stands before what sends it. The middles of the steps stand on common lines, so a flow
 * runs straight whatever the size of its ends. A lane has as many rows as it needs: a step stays in the row of the step
 * before it, so the longest way runs straight on and the branches lie below and above it; the way of a message to a pool,
 * and of what leaves at the border of a step, is kept free. Processes that nothing joins have rows of their own. Lanes lie
 * against each other, a pool closes around them, pools stand apart; a pool with nothing in it is a narrow band. What is
 * joined to a step by an association only (data, a remark) stands next to it. What sits on the border of a step moves with
 * it. An expanded sub-process is arranged inside first and then is one step of what holds it. A frame that holds nothing (a
 * group) is drawn again around the steps it surrounded. The diagram runs the way its first pool or lane with steps lies:
 * upright ones make it run from top to bottom; without any, autoLayout.direction says it.
 *
 * Settings: diagram-rules.json autoLayout.pools — bands = the kinds that are pools and lanes, lanes = those of them that
 * lie against each other in no pool as well, frames = the kinds that are only drawn around steps, level = relation kinds
 * whose ends may stand in one column, beside = relation kinds that lead to what stands next to a step, gap = the room left
 * between things.
 */
import { createIndex } from '../model/document.js';
import { layoutDiagram } from './layout.js';
import { layoutContainer } from './measure.js';
import { sitsOnBorder, borderSide, runsSideways } from './sides.js';
import { roomOf } from './name-places.js';
import { font } from './text.js';
import { unionRects, rectCenter, rectContains, pointOnRectSide, clamp } from './geometry.js';

const GAP = { column: 56, row: 24, padding: 24, pool: 40, band: 90, empty: 60, width: 360, header: 32, frame: 16 };
const KEPT = 4;                 // so many rows away a place is looked for that is on nobody's way
const LONGEST_NAME = 160;       // a lane is not made higher than this for the sake of its name: the name wraps

export function arrangePools(doc, diagram, { notation, rules, measurer, grid }) {
    const config = rules.autoLayout.pools || {};
    const gap = { ...GAP, ...(config.gap || {}) };
    const origin = rules.autoLayout.gap?.origin ?? 40;
    const up = (v) => (grid > 0 ? Math.ceil(v / grid - 1e-9) * grid : Math.ceil(v));
    const index = createIndex(doc);
    const layout = layoutDiagram(doc, diagram.id, { notation, rules, measurer, showFrame: false });
    const nodeOf = new Map(layout.nodes.map((node) => [node.id, node]));
    const viewOf = new Map((diagram.nodes || []).filter((view) => nodeOf.has(view.ref)).map((view) => [view.ref, view]));
    const ids = [...viewOf.keys()];
    const kindIn = (list) => { const kinds = new Set(list || []); return (id) => kinds.has(nodeOf.get(id)?.kind); };
    const isBand = kindIn(config.bands), isLane = kindIn(config.lanes), isFrame = kindIn(config.frames), isHost = kindIn(rules.borderHosts?.[diagram.type]);
    const holds = kindIn(rules.containers?.[diagram.type]);
    const isBox = (id) => holds(id) && !isBand(id);
    const relations = (diagram.edges || []).map((view) => index.relations.get(view.ref)).filter(Boolean);
    const level = new Set(config.level || []), beside = new Set(config.beside || []);
    for (const view of diagram.edges || []) delete view.waypoints;

    // everything is reckoned as if the processes ran from left to right; where they run downwards, x and y are exchanged
    const upright = !runsSideways(diagram, nodeOf, rules);
    const read = (r) => (upright ? { x: r.y, y: r.x, w: r.h, h: r.w } : r);
    const nameWidth = (id, bold) => measurer.width(nodeOf.get(id).element.name || '', font(nodeOf.get(id).style.fontSize, { bold }));

    // who holds what, among what is shown
    const holder = new Map();
    for (const id of ids) for (const member of nodeOf.get(id).element.members || []) if (nodeOf.has(member) && member !== id && !holder.has(member)) holder.set(member, id);
    const riders = new Map();        // host → [{ id, side, t }]: what sits on its border, and where
    for (const id of ids) {
        const node = nodeOf.get(id), host = nodeOf.get(holder.get(id));
        if (!host || !isHost(host.id) || !sitsOnBorder(node.spec, node.element)) continue;
        const side = borderSide(node.rect, host.rect);
        if (!side && isBox(host.id)) continue;
        const c = rectCenter(node.rect), r = host.rect;
        const t = !side ? 0.75 : side === 'top' || side === 'bottom' ? (c.x - r.x) / (r.w || 1) : (c.y - r.y) / (r.h || 1);
        riders.set(host.id, [...(riders.get(host.id) || []), { id, side: side || 'bottom', t: clamp(t, 0, 1) }]);
    }
    // what leaves a step at its border leads to the row below it, or above it
    const riding = new Map([...riders.values()].flat().map((rider) => [rider.id, rider.side === (upright ? 'left' : 'top') ? -1 : 1]));
    // the steps of every band and of every sub-process (and, under undefined, those in none)
    const stepsIn = new Map();
    for (const id of ids) {
        if (isBand(id) || isFrame(id) || riding.has(id)) continue;
        let home = holder.get(id);
        for (let n = 0; n < 50 && home !== undefined && !isBand(home) && !isBox(home); n += 1) home = holder.get(home);
        stepsIn.set(home, [...(stepsIn.get(home) || []), id]);
    }
    const framed = ids.filter(isFrame).map((id) => ({ id, around: ids.filter((step) => !isBand(step) && !isFrame(step) && rectContains(nodeOf.get(id).rect, rectCenter(nodeOf.get(step).rect))) }));

    const inner = new Map();         // sub-process → { table, w, h }
    const sizeOf = (id) => inner.get(id) || nodeOf.get(id).rect;
    /** How far a step reaches from the middle of its shape: its outline, its name below, what sits on its border. */
    const reachOf = (id) => {
        const boxes = [];
        const add = (node, { w, h }, c) => boxes.push(...roomOf(node, { x: c.x - w / 2, y: c.y - h / 2, w, h }, upright));
        const { w, h } = sizeOf(id);
        add(nodeOf.get(id), { w, h }, { x: 0, y: 0 });
        for (const rider of riders.get(id) || []) add(nodeOf.get(rider.id), nodeOf.get(rider.id).rect, pointOnRectSide({ x: -w / 2, y: -h / 2, w, h }, rider.side, rider.t));
        const u = read(unionRects(boxes));
        return { left: -u.x, right: u.x + u.w, up: -u.y, down: u.y + u.h };
    };

    /**
     * Columns and rows for some steps. stripOf(id) = the strip (0 … count − 1: a lane) a step — or a pool — stands in.
     * @returns {{ at: Map<string, {x, y}>, length: number, depth: number[] }} the middle of every step, y within its strip
     */
    const tabulate = (steps, stripOf, count) => {
        const known = new Set(steps);
        const stepOf = (id) => { let at = id; for (let n = 0; n < 50 && at !== undefined && !known.has(at); n += 1) at = holder.get(at); return known.has(at) ? at : null; };
        const out = new Map(steps.map((id) => [id, []]));
        const messages = [];
        const partner = new Map();
        const entered = new Set();
        const along = new Map();     // step → the steps flows join it with; those a message joins it with are no part of its process
        const free = new Map();      // step → the rows beside it (−1 above, 1 below) that a line of its own needs, all the way or one only
        const keepFree = (id, side, all) => free.set(id, [...(free.get(id) || []), { side, all }]);
        for (const relation of relations) {
            const from = stepOf(relation.source), to = stepOf(relation.target);
            const [step, pool] = from !== null ? [from, relation.target] : [to, relation.source];
            if (level.has(relation.kind) && step !== null && isBand(pool) && stripOf(pool) !== undefined) keepFree(step, Math.sign(stripOf(pool) - stripOf(step)), true);
            if (from === null || to === null || from === to) continue;
            if (beside.has(relation.kind)) { partner.set(from, partner.get(from) ?? to); partner.set(to, partner.get(to) ?? from); continue; }
            for (const id of [from, to]) if (!along.has(id)) along.set(id, []);
            if (level.has(relation.kind)) { messages.push([from, to]); continue; }
            along.get(from).push(to);
            along.get(to).push(from);
            const below = riding.get(relation.source) || 0;
            if (below) keepFree(from, below, false);
            out.get(from).push({ from, to, by: 1, below, name: relation.name });
            entered.add(to);
        }
        // what leads on (a line that leads back — a loop — does not count), and the messages that do not lead back
        const next = new Map(steps.map((id) => [id, []]));
        const state = new Map();
        const visit = (id) => {
            state.set(id, 1);
            for (const flow of out.get(id)) {
                if (state.get(flow.to) === 1) continue;
                next.get(id).push(flow);
                if (!state.has(flow.to)) visit(flow.to);
            }
            state.set(id, 2);
        };
        for (const id of [...steps.filter((step) => !entered.has(step)), ...steps]) if (!state.has(id)) visit(id);
        const leads = (from, to) => {
            const seen = new Set([from]);
            for (const id of seen) { if (id === to) return true; for (const flow of next.get(id)) seen.add(flow.to); }
            return false;
        };
        for (const [from, to] of messages) if (!leads(to, from)) next.get(from).push({ from, to, by: 0 });

        const column = new Map(steps.map((id) => [id, 0]));
        const waiting = new Map(steps.map((id) => [id, 0]));
        for (const list of next.values()) for (const flow of list) waiting.set(flow.to, waiting.get(flow.to) + 1);
        const sequence = steps.filter((id) => !waiting.get(id));
        for (let i = 0; i < sequence.length; i += 1) {
            for (const flow of next.get(sequence[i])) {
                column.set(flow.to, Math.max(column.get(flow.to), column.get(flow.from) + flow.by));
                waiting.set(flow.to, waiting.get(flow.to) - 1);
                if (!waiting.get(flow.to)) sequence.push(flow.to);
            }
        }
        // how much follows a step: the longest way keeps to its row; and a step nothing leads to stands right before what follows it
        const tail = new Map();
        for (const id of [...sequence].reverse()) tail.set(id, Math.max(0, ...next.get(id).map((flow) => tail.get(flow.to) + flow.by)));
        const reached = new Set([...next.values()].flat().map((flow) => flow.to));
        for (const id of steps) if (!reached.has(id) && next.get(id).length) column.set(id, Math.min(...next.get(id).map((flow) => column.get(flow.to) - flow.by)));

        // the processes: steps that flows join; what is joined to a step by an association only goes with it
        const processes = [];
        const inProcess = new Set();
        const gather = (id) => {
            const process = { steps: [id], aside: [] };
            inProcess.add(id);
            for (const at of process.steps) for (const other of along.get(at) || []) if (!inProcess.has(other)) { inProcess.add(other); process.steps.push(other); }
            processes.push(process);
        };
        const attach = () => {
            for (let found = true; found;) {
                found = false;
                for (const id of steps) {
                    if (inProcess.has(id) || !inProcess.has(partner.get(id))) continue;
                    processes.find((process) => process.steps.includes(partner.get(id)) || process.aside.includes(partner.get(id))).aside.push(id);
                    inProcess.add(id);
                    found = true;
                }
            }
        };
        for (const id of steps) if (along.has(id) && !inProcess.has(id)) gather(id);
        attach();
        for (const id of steps) if (partner.has(id) && !inProcess.has(id)) { gather(id); attach(); }

        const row = new Map();
        let taken = null;            // strip and column → what is taken of it: { row, side, all } (side 0: the row itself)
        const settle = (id, wanted) => {
            const key = `${stripOf(id)}|${column.get(id)}`;
            const cells = taken.get(key) || [];
            const isFree = (r, kept) => !cells.some((cell) => (!cell.side ? r === cell.row : kept && (cell.all ? (r - cell.row) * cell.side > 0 : r === cell.row + cell.side)));
            let r = null;
            // (where the lines need every row nearby, a step takes one of theirs)
            for (let d = 0; r === null; d += 1) r = [wanted + d, wanted - d].find((at) => isFree(at, d < KEPT)) ?? null;
            taken.set(key, [...cells, { row: r, side: 0 }, ...(free.get(id) || []).map((way) => ({ row: r, ...way }))]);
            row.set(id, r);
        };
        const place = new Map(steps.map((id, i) => [id, i]));
        const before = new Map();
        for (const list of next.values()) for (const flow of list) if (flow.by && stripOf(flow.from) === stripOf(flow.to)) before.set(flow.to, [...(before.get(flow.to) || []), flow]);
        for (const list of before.values()) list.sort((a, b) => column.get(b.from) - column.get(a.from));      // (where ways meet, the longest runs straight on)
        const under = (id) => Math.abs(before.get(id)?.[0].below || 0);
        const filled = [];           // the first row of every strip that nothing stands in yet
        for (const process of processes) {
            taken = new Map();
            for (const id of process.steps.sort((a, b) => column.get(a) - column.get(b) || under(a) - under(b) || tail.get(b) - tail.get(a) || place.get(a) - place.get(b))) {
                const from = before.get(id)?.[0];
                settle(id, from ? row.get(from.from) + from.below : 0);
            }
            // above or below the step it is joined to
            for (const id of process.aside) {
                const other = partner.get(id);
                column.set(id, column.get(other));
                settle(id, stripOf(id) === stripOf(other) ? row.get(other) : 0);
            }
            // the rows it takes in every strip lie below those of the process before it
            for (let strip = 0; strip < count; strip += 1) {
                const mine = [...process.steps, ...process.aside].filter((id) => stripOf(id) === strip);
                if (!mine.length) continue;
                const top = Math.min(...mine.map((id) => row.get(id))), start = filled[strip] ?? top;
                for (const id of mine) row.set(id, row.get(id) - top + start);
                filled[strip] = Math.max(...mine.map((id) => row.get(id))) + 1;
            }
        }
        // what is joined to nothing, in rows of its own below the rest of its strip
        const wide = Math.max(5, ...[...column.values()].map((c) => c + 1));
        for (let strip = 0; strip < count; strip += 1) {
            steps.filter((id) => !inProcess.has(id) && stripOf(id) === strip)
                .forEach((id, i) => { column.set(id, i % wide); row.set(id, (filled[strip] ?? 0) + Math.floor(i / wide)); });
        }

        // the middle of every column and of every row
        const dense = (values) => { const list = [...new Set(values)].sort((a, b) => a - b); return new Map(list.map((v, i) => [v, i])); };
        const columnAt = dense(steps.map((id) => column.get(id)));
        const reach = new Map(steps.map((id) => [id, reachOf(id)]));
        const room = (list, i, side, v) => { list[i] = list[i] || { before: 0, after: 0 }; list[i][side] = Math.max(list[i][side], v); };
        const middles = (list, apart) => {
            const at = [];
            list.forEach((cell, i) => { at.push(up(i ? at[i - 1] + list[i - 1].after + apart(i - 1) + cell.before : cell.before)); });
            return { at, end: list.length ? at[at.length - 1] + list[list.length - 1].after : 0 };
        };
        const columns = [];
        for (const id of steps) { const c = columnAt.get(column.get(id)); room(columns, c, 'before', reach.get(id).left); room(columns, c, 'after', reach.get(id).right); }
        const words = [];            // the room the names on the flows from one column to the next need
        for (const flow of [...next.values()].flat()) {
            const c = columnAt.get(column.get(flow.from));
            if (!flow.name || columnAt.get(column.get(flow.to)) !== c + 1) continue;
            const w = upright ? 20 : measurer.width(flow.name, font(layout.style.fontSize)) + 12;
            words[c] = Math.max(words[c] || 0, w - (columns[c].after - read(sizeOf(flow.from)).w / 2) - (columns[c + 1].before - read(sizeOf(flow.to)).w / 2));
        }
        const across = middles(columns, (c) => Math.max(gap.column, words[c] || 0));
        const at = new Map();
        const depth = [];
        for (let strip = 0; strip < count; strip += 1) {
            const mine = steps.filter((id) => stripOf(id) === strip);
            const rowAt = dense(mine.map((id) => row.get(id)));
            const rows = [];
            for (const id of mine) { const r = rowAt.get(row.get(id)); room(rows, r, 'before', reach.get(id).up); room(rows, r, 'after', reach.get(id).down); }
            const down = middles(rows, () => gap.row);
            for (const id of mine) at.set(id, { x: across.at[columnAt.get(column.get(id))], y: down.at[rowAt.get(row.get(id))] });
            depth.push(down.end);
        }
        return { at, length: across.end, depth };
    };

    // the sub-processes, the innermost first
    const arrangeBox = (id, depth = 0) => {
        const steps = stepsIn.get(id);
        if (!steps || inner.has(id) || depth > 50) return;
        for (const step of steps) if (isBox(step)) arrangeBox(step, depth + 1);
        const table = tabulate(steps, () => 0, 1);
        const { w, h } = read({ x: 0, y: 0, w: table.length, h: table.depth[0] });
        inner.set(id, { table, w: up(Math.max(w + gap.padding * 2, nameWidth(id, true) + gap.padding)), h: up(gap.header + h + gap.padding) });
    };
    for (const id of ids) if (isBox(id)) arrangeBox(id);

    // the strips: the lanes of every pool from the top down, a pool without lanes is one, and what is in no pool comes last
    const position = (id) => read(nodeOf.get(id).rect).y;
    const order = new Map(ids.map((id, i) => [id, i]));
    const stacked = (list) => list.sort((a, b) => position(a) - position(b) || order.get(a) - order.get(b));
    const lanesOf = (id) => stacked(ids.filter((lane) => isBand(lane) && holder.get(lane) === id));
    const pools = stacked(ids.filter((id) => isBand(id) && !isBand(holder.get(id))));
    const strips = [];
    const listStrips = (id) => {
        const lanes = lanesOf(id);
        for (const lane of lanes) listStrips(lane);
        if (!lanes.length || stepsIn.has(id)) strips.push(id);
    };
    for (const pool of pools) listStrips(pool);
    if (stepsIn.has(undefined)) strips.push(undefined);
    const stripOf = new Map(strips.flatMap((id, i) => (stepsIn.get(id) || []).map((step) => [step, i])));
    const steps = [...stripOf.keys()].sort((a, b) => order.get(a) - order.get(b));
    strips.forEach((id, i) => { for (let at = id, n = 0; n < 50 && at !== undefined && isBand(at); at = holder.get(at), n += 1) if (!stripOf.has(at)) stripOf.set(at, i); });
    const table = tabulate(steps, (id) => stripOf.get(id), strips.length);
    const heightOf = strips.map((id, i) => {
        if (id === undefined) return table.depth[i];
        const least = stepsIn.has(id) || isBand(holder.get(id)) ? gap.band : gap.empty;
        return up(Math.max(least, upright ? 0 : Math.min(LONGEST_NAME, nameWidth(id, true) + 16), stepsIn.has(id) ? table.depth[i] + gap.padding * 2 : 0));
    });
    // the room its name takes: before the steps, or beside them in a band that lies the other way than the diagram runs
    const liesAcross = (id) => nodeOf.get(id).content.horizontal === upright;
    const turnedHead = (id, h) => {
        const { element, spec, style } = nodeOf.get(id);
        return layoutContainer({ ...element, orientation: 'horizontal' }, spec, { notation, style, measurer, forcedH: h }).headerW;
    };
    const besideOf = (id) => (!liesAcross(id) ? 0 : up(upright ? turnedHead(id, end - origin) : nodeOf.get(id).content.headerH));
    const bandHeight = (id) => lanesOf(id).reduce((sum, lane) => sum + bandHeight(lane), besideOf(id)) + (strips.includes(id) ? heightOf[strips.indexOf(id)] : 0);
    const headOf = (id) => (liesAcross(id) ? 0 : upright ? nodeOf.get(id).content.headerH : turnedHead(id, bandHeight(id)));
    const lead = (id) => { let sum = 0; for (let at = id, n = 0; n < 50 && at !== undefined && isBand(at); at = holder.get(at), n += 1) sum += headOf(at); return sum; };
    const start = up(origin + (pools.length ? Math.max(...strips.map(lead)) + gap.padding : 0));
    const end = up(start + (table.length || gap.width) + gap.padding);

    /** Put the middle of a step at (x, y), with what it holds and what sits on it. */
    const put = (id, x, y) => {
        const c = upright ? { x: y, y: x } : { x, y };
        const { w, h } = sizeOf(id);
        const view = viewOf.get(id);
        view.x = Math.round(c.x - w / 2);
        view.y = Math.round(c.y - h / 2);
        const box = inner.get(id);
        if (box) {
            view.w = w;
            view.h = h;
            const from = read({ x: view.x + gap.padding, y: view.y + gap.header });
            for (const [step, at] of box.table.at) put(step, from.x + at.x, from.y + at.y);
        }
        for (const rider of riders.get(id) || []) {
            const p = read(pointOnRectSide({ x: view.x, y: view.y, w, h }, rider.side, rider.t));
            put(rider.id, p.x, p.y);
        }
    };
    const topOf = new Map();
    const layBand = (id, x, y) => {
        let bottom = y + besideOf(id);
        for (const lane of lanesOf(id)) bottom = layBand(lane, x + headOf(id), bottom);
        const strip = strips.indexOf(id);
        if (strip >= 0) { topOf.set(strip, bottom); bottom += heightOf[strip]; }
        Object.assign(viewOf.get(id), read({ x, y, w: end - x, h: bottom - y }));
        return bottom;
    };
    // (lanes in no pool lie against each other as well; between pools that stand upright the names of the messages need room)
    const said = upright ? relations.filter((relation) => level.has(relation.kind)).map((relation) => measurer.width(relation.name || '', font(layout.style.fontSize)) + 16) : [];
    const apart = up(Math.max(gap.pool, ...said));
    let y = origin;
    pools.forEach((pool, i) => { y = layBand(pool, origin, y) + (isLane(pool) && pools[i + 1] !== undefined && isLane(pools[i + 1]) ? 0 : apart); });
    if (stepsIn.has(undefined)) topOf.set(strips.length - 1, y);
    for (const [step, at] of table.at) {
        const strip = stripOf.get(step);
        const spare = Math.max(0, heightOf[strip] - table.depth[strip]) / 2;
        put(step, start + at.x, topOf.get(strip) + (grid > 0 ? Math.round(spare / grid) * grid : Math.round(spare)) + at.y);
    }

    // the frames: around what they were drawn around, or below the rest
    const boxOf = (id) => {
        const { x: left, y: top } = viewOf.get(id), { w, h } = isBand(id) ? viewOf.get(id) : sizeOf(id);
        return unionRects(roomOf(nodeOf.get(id), { x: left, y: top, w, h }, upright));
    };
    const rest = unionRects(ids.filter((id) => !isFrame(id)).map(boxOf));
    for (const { id, around } of framed) {
        const view = viewOf.get(id);
        const u = unionRects(around.map(boxOf));
        if (u) Object.assign(view, { x: Math.round(u.x - gap.frame), y: Math.round(u.y - gap.header), w: Math.round(u.w + gap.frame * 2), h: Math.round(u.h + gap.header + gap.frame) });
        else Object.assign(view, { x: rest ? rest.x : origin, y: rest ? up(rest.y + rest.h + gap.pool) : origin });
    }
}
