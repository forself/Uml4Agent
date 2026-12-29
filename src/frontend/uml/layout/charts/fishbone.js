/**
 * fishbone.js — the cause-and-effect diagram (after Ishikawa): a tree drawn as the bones of a fish.
 *
 * The root is the effect: the head, on the right, at the end of the spine. Its children are the categories, on slanted bones
 * alternating above and below the spine, from the tail to the head. What hangs on a category is a list of rows, read from
 * the top down on both sides of the spine: a cause on a level bone, under it what causes the cause, in smaller type on a
 * twig beside the bone (`twig` = how far beside, once for every level). So nothing meets, however deep the tree goes.
 * The bones are the lines of the relations, the thinner the further out. Another root is another fish, below the first.
 *
 * `slope` = how far a bone goes up for each step to the side; causeWidth, boxWidth, headWidth = where the texts wrap;
 * rowGap = between two rows, gap = between a text and the bone before it.
 */
import { block, captionOf } from './captions.js';
import { nearest } from './common.js';
import { expandRect, rectContains } from '../geometry.js';

const LINE = '--cl-text-secondary';
const OUTER = 12;          // from the box of a category to its first row
const INNER = 16;          // from the spine to the row next to it
const REST = 4;            // from a text to its bone

export function layoutFishbone(chart) {
    const { origin, config, style } = chart;
    const { slope = 2, causeWidth = 175, boxWidth = 150, headWidth = 200, twig = 14, rowGap = 10, gap = 26 } = config;
    const line = chart.measure('0').h;
    const parts = new Map();
    const back = [];
    const links = new Map();
    const relationTo = new Map();
    for (const r of chart.relations) if (r.kind === 'parentOf' && chart.parent(r.target) === r.source && !relationTo.has(r.target)) relationTo.set(r.target, r);
    const own = ({ view, element, relation }, key) => view.style?.[key] ?? (element || relation).style?.[key];
    const bone = (item, points, weight, stroke = null) => {
        const r = relationTo.get(item.id);
        links.set(r.id, { points, ops: [{ op: 'polyline', points, stroke: own(r, 'stroke') || stroke || style.stroke, lineWidth: own(r, 'lineWidth') || style.lineWidth * weight }] });
    };
    const caption = (item, width, how) => block(chart, captionOf(item, how).slice(0, 1), width);

    /** What hangs on a category, from the top down: { item, depth, over, text, h, w } — over = the row it hangs on. */
    const rowsOf = (category) => {
        const rows = [];
        const open = chart.children(category.id).map((item) => ({ item, depth: 0, over: null })).reverse();
        while (open.length) {
            const row = open.pop();
            row.text = caption(row.item, causeWidth, { bold: false, size: -Math.min(2, row.depth) });
            row.h = Math.max(line, row.text.h) + REST;
            // from the slanted bone to the far end of the row (the bone leans over the text by a part of its height)
            row.w = row.depth * twig + Math.max(30, row.text.w) + row.h / slope + 9;
            rows.push(row);
            open.push(...chart.children(row.item.id).map((item) => ({ item, depth: row.depth + 1, over: row })).reverse());
        }
        return rows;
    };

    const school = [];
    let top = origin.y;
    for (const root of chart.roots()) {
        const bones = chart.children(root.id).map((item, i) => {
            const rows = rowsOf(item);
            const text = caption(item, boxWidth - 16);
            return {
                item, upper: i % 2 === 0, column: i >> 1, rows, text, w: Math.max(70, Math.ceil(text.w) + 16), h: Math.max(30, text.h + 12),
                long: OUTER + INNER + rows.reduce((sum, row) => sum + row.h + rowGap, -rowGap),
            };
        });
        const side = (upper) => bones.filter((b) => b.upper === upper);
        const [up, down] = [true, false].map((upper) => Math.max(0, ...side(upper).map((b) => Math.max(90, b.long))));
        const [over, below] = [true, false].map((upper) => Math.max(0, ...side(upper).map((b) => b.h)));
        const lean = (b) => (b.upper ? up : down) / slope;
        const head = caption(root, headWidth - 24, { size: 1 });
        const headBox = { w: Math.max(80, Math.ceil(head.w) + 24), h: Math.max(48, head.h + 20) };

        // ── the joints on the spine: as far apart as the widest row, or two boxes side by side, ask for ──
        const joints = [];
        for (let k = 0; k * 2 < bones.length; k += 1) {
            const pair = bones.slice(k * 2, k * 2 + 2);
            const beside = (b) => (k ? (b.w + bones[k * 2 - (b.upper ? 2 : 1)].w) / 2 + 14 : 0);
            joints.push((joints[k - 1] ?? 0) + Math.max(90, ...pair.flatMap((b) => b.rows.map((row) => row.w + gap)), ...pair.map(beside)));
        }
        // the bones lean to the left: what the first ones carry may begin before the tail does
        const left = Math.max(0, ...bones.map((b) => Math.max(b.w / 2, ...b.rows.map((row) => row.w)) + lean(b) - joints[b.column]));
        const tail = origin.x + left;
        const spine = top + Math.max(up + over, headBox.h / 2);
        const end = spine + Math.max(down + below, headBox.h / 2);
        const headRect = { x: tail + (joints[joints.length - 1] ?? 80) + 46, y: spine - headBox.h / 2, ...headBox };
        const at = (b, y) => tail + joints[b.column] - Math.abs(y - spine) / slope;

        // ── the head and the spine ──
        const heading = head.put(headRect.x + headRect.w / 2, spine - head.h / 2);
        parts.set(root.id, { rect: headRect, ops: [{ op: 'roundRect', ...headRect, radius: 8, ...chart.paint(root, 1) }, ...heading.ops], label: heading.rects[0] });
        const tip = headRect.x - 1;
        back.push({ op: 'line', x1: tail, y1: spine, x2: tip - 10, y2: spine, stroke: style.stroke, lineWidth: 3 },
            { op: 'polygon', points: [{ x: tip, y: spine }, { x: tip - 13, y: spine - 7 }, { x: tip - 13, y: spine + 7 }], stroke: style.stroke, fill: style.stroke, lineWidth: 1 });

        for (const b of bones) {
            const far = b.upper ? spine - up : spine + down;
            const rect = { x: at(b, far) - b.w / 2, y: b.upper ? far - b.h : far, w: b.w, h: b.h };
            const name = b.text.put(rect.x + b.w / 2, rect.y + (b.h - b.text.h) / 2);
            parts.set(b.item.id, { rect, ops: [{ op: 'roundRect', ...rect, radius: 6, ...chart.paint(b.item, 0) }, ...name.ops], label: name.rects[0] });
            bone(b.item, [{ x: at(b, spine), y: spine }, { x: at(b, far), y: far }], 1.4);

            // the rows, spread evenly along the bone
            const loose = ((b.upper ? up : down) - b.long) / (b.rows.filter((row) => !row.depth).length + 1);
            let y = b.upper ? far + OUTER : spine + INNER - REST;
            const ends = new Map();        // how far down the twig of a row goes by now
            for (const row of b.rows) {
                if (!row.depth) y += loose;
                row.y = y + row.h;
                const right = Math.min(at(b, y), at(b, row.y)) - row.depth * twig - 5;
                const w = Math.max(30, row.text.w);
                const text = row.text.put(right - w, y, 'left');
                row.rect = { x: right - w - 2, y: y - 1, w: w + 4, h: row.h };
                // a cause has no box: the colours it was given are those of the ground under it and of its bone
                const fill = own(row.item, 'fill');
                const plate = fill ? [{ op: 'roundRect', ...row.rect, h: row.h - 1, radius: 4, stroke: null, fill, lineWidth: 1 }] : [];
                parts.set(row.item.id, { rect: row.rect, ops: [...plate, ...text.ops], label: text.rects[0] });
                const joint = { x: at(b, row.y) - row.depth * twig, y: row.y };
                const from = row.over && (ends.get(row.over) ?? { x: at(b, row.over.y) - row.depth * twig, y: row.over.y });
                bone(row.item, [...(from ? [from] : []), joint, { x: row.rect.x, y: row.y }], row.depth ? 0.6 : 0.8, own(row.item, 'stroke'));
                if (row.over) ends.set(row.over, joint);
                y = row.y + rowGap;
            }
        }
        school.push({ root, bones, joints: joints.map((x) => tail + x), up, down, spine, head: headRect, box: { x: origin.x, y: top, w: headRect.x + headRect.w - origin.x, h: end - top } });
        top = end + 60;
    }
    if (!school.length) {
        const y = origin.y + 24;
        const dashed = { stroke: LINE, lineWidth: 1, dash: [4, 4] };
        back.push({ op: 'line', x1: origin.x, y1: y, x2: origin.x + 150, y2: y, ...dashed }, { op: 'rect', x: origin.x + 150, y: y - 24, w: 90, h: 48, fill: null, ...dashed });
    }

    // ── places ──
    const siblings = (id) => (chart.parent(id) === null ? chart.roots() : chart.children(chart.parent(id)));
    const within = (id, other) => { for (let at = id; at !== null; at = chart.parent(at)) if (at === other) return true; return false; };
    /** What an item of a list is to come before so that it is the `index`-th of it. */
    const beforeIn = (list, index, id) => list.filter((item) => item.id !== id)[index]?.id ?? null;
    const present = (id) => { const list = siblings(id); return { parent: chart.parent(id), before: beforeIn(list, list.findIndex((item) => item.id === id), id) }; };
    const target = (p, id) => {
        const fish = school.find(({ box }) => rectContains(expandRect(box, 30), p));
        if (!fish) return { parent: null, before: school.find(({ root, spine }) => root.id !== id && spine > p.y)?.root.id ?? null };
        const { root, bones, joints, spine } = fish;
        if (rectContains(expandRect(fish.head, 4), p)) return { parent: root.id, before: null };
        // on the box of a category: it hangs on that — unless it is a category itself, which only changes its place
        const box = bones.find((b) => rectContains(parts.get(b.item.id).rect, p));
        if (box && (!id || chart.parent(id) !== root.id)) return { parent: box.item.id, before: null };
        const upper = p.y < spine;
        const off = Math.abs(p.y - spine), long = upper ? fish.up : fish.down;
        const along = p.x + Math.min(off, long) / slope;        // where a bone through this point meets the spine
        const inside = off > 14 && off < long - 2 ? bones.find((b) => b.upper === upper && along <= joints[b.column] + 8) : null;
        if (!inside) {
            // on the spine, or out where the boxes stand: a category, on this side
            const column = joints.findIndex((x, k) => along < (k + 1 < joints.length ? (x + joints[k + 1]) / 2 : x + 45));
            return { parent: root.id, before: beforeIn(bones.map((b) => b.item), (column < 0 ? joints.length : column) * 2 + (upper ? 0 : 1), id) };
        }
        const rows = inside.rows.filter((row) => !id || !within(row.item.id, id));
        const row = nearest(rows, ({ rect }) => Math.abs(p.y - rect.y - rect.h / 2));
        if (!row) return { parent: inside.item.id, before: null };
        const { rect, item } = row;
        const parent = (row.over?.item ?? inside.item).id;
        const beyond = p.y - rect.y - rect.h / 2;
        if (Math.abs(beyond) <= rect.h / 4 && p.x >= rect.x && p.x <= rect.x + rect.w) return { parent: item.id, before: null };
        if (beyond < 0) return { parent, before: item.id };
        // below a row: what hangs on it comes first
        const first = rows.find((other) => other.over === row);
        if (first) return { parent: item.id, before: first.item.id };
        const list = chart.children(parent).filter((other) => other.id !== id);
        return { parent, before: list[list.indexOf(item) + 1]?.id ?? null };
    };
    return {
        parts, back, links,
        place: (p, { id }) => {
            if (id && rectContains(parts.get(id).rect, p)) return present(id);
            const to = target(p, id);
            return id && to.parent && within(to.parent, id) ? present(id) : to;
        },
        // a cause moves up and down its list; a category along its side of the spine, and across it
        nudge: (id, dx, dy) => {
            const list = siblings(id);
            const at = list.findIndex((item) => item.id === id);
            const parent = chart.parent(id);
            const category = parent !== null && chart.parent(parent) === null;
            const to = !category ? (dy ? at + dy : -1) : dx ? at + dx * 2 : (at % 2 ? dy < 0 : dy > 0) ? at + dy : -1;
            return to < 0 || to >= list.length ? null : { parent, before: beforeIn(list, to, id) };
        },
    };
}
