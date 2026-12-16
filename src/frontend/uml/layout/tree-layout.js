/**
 * tree-layout.js — tidy arrangement of trees (pure, no DOM).
 *
 * Every level on one line, the children of a node side by side under it, the node over the middle of its children,
 * subtrees never overlapping. Several roots are several trees next to each other. What is not a tree — a node with
 * a second parent, a loop — is cut where it would stop being one: the first parent wins.
 */

/**
 * @param {string[]} ids                    the nodes, in the order siblings are kept in
 * @param {[string, string][]} edges        [parent, child]
 * @param {Map<string, {w:number,h:number}>} size
 * @param {object} options { direction: 'TB' | 'LR', gap: { level, sibling, tree } }
 * @returns {{ pos: Map<string, {x:number,y:number}>, w: number, h: number, parent: Map<string,string>, roots: string[] }}
 *          positions of the top-left corners, relative to the top-left corner of the whole
 */
export function layoutForest(ids, edges, size, { direction = 'TB', gap = {} } = {}) {
    const levelGap = gap.level ?? 60;
    const siblingGap = gap.sibling ?? 30;
    const treeGap = gap.tree ?? 60;
    const sideways = direction === 'LR';
    const along = (id) => (sideways ? size.get(id).h : size.get(id).w);       // the axis siblings are spread on
    const across = (id) => (sideways ? size.get(id).w : size.get(id).h);      // the axis the levels follow
    const children = new Map(ids.map((id) => [id, []]));
    const parent = new Map();
    for (const [from, to] of edges) {
        if (!children.has(from) || !children.has(to) || from === to || parent.has(to)) continue;
        let loops = false;
        const seen = new Set();
        for (let cursor = from; cursor !== undefined && !seen.has(cursor); cursor = parent.get(cursor)) {
            if (cursor === to) { loops = true; break; }
            seen.add(cursor);
        }
        if (loops) continue;
        parent.set(to, from);
        children.get(from).push(to);
    }
    const roots = ids.filter((id) => !parent.has(id));

    const depth = new Map();
    const thickness = [];
    const descend = (id, d) => {
        depth.set(id, d);
        thickness[d] = Math.max(thickness[d] || 0, across(id));
        for (const child of children.get(id)) descend(child, d + 1);
    };
    for (const root of roots) descend(root, 0);
    const levelStart = [];
    thickness.reduce((offset, t, i) => { levelStart[i] = offset; return offset + t + levelGap; }, 0);

    // the room a subtree takes along the sibling axis
    const span = new Map();
    const measure = (id) => {
        const kids = children.get(id);
        const below = kids.reduce((sum, kid) => sum + measure(kid), 0) + siblingGap * Math.max(0, kids.length - 1);
        span.set(id, Math.max(along(id), below));
        return span.get(id);
    };
    const pos = new Map();
    const centreOf = (id) => (sideways ? pos.get(id).y : pos.get(id).x) + along(id) / 2;
    const place = (id, start) => {
        const kids = children.get(id);
        const below = kids.reduce((sum, kid) => sum + span.get(kid), 0) + siblingGap * Math.max(0, kids.length - 1);
        let cursor = start + (span.get(id) - below) / 2;
        for (const kid of kids) { place(kid, cursor); cursor += span.get(kid) + siblingGap; }
        const centre = kids.length ? (centreOf(kids[0]) + centreOf(kids[kids.length - 1])) / 2 : start + span.get(id) / 2;
        const a = centre - along(id) / 2;
        const c = levelStart[depth.get(id)];
        pos.set(id, sideways ? { x: c, y: a } : { x: a, y: c });
    };
    let cursor = 0;
    for (const root of roots) {
        measure(root);
        place(root, cursor);
        cursor += span.get(root) + treeGap;
    }
    const total = Math.max(0, cursor - treeGap);
    const deep = thickness.length ? levelStart[thickness.length - 1] + thickness[thickness.length - 1] : 0;
    return { pos, w: sideways ? deep : total, h: sideways ? total : deep, parent, roots };
}

/**
 * A mind map: every tree grows sideways from its root — the first half of the branches of the root to the right, the
 * rest to the left. Several trees stand under each other. Arguments and result as layoutForest.
 */
export function layoutBalanced(ids, edges, size, { gap = {} } = {}) {
    const whole = layoutForest(ids, edges, size, { direction: 'LR', gap });
    const treeGap = gap.tree ?? 60;
    const children = new Map(ids.map((id) => [id, []]));
    for (const [from, to] of edges) if (whole.parent.get(to) === from && !children.get(from).includes(to)) children.get(from).push(to);
    const under = (id, out = []) => { out.push(id); for (const kid of children.get(id)) under(kid, out); return out; };
    const pos = new Map();
    let top = 0;
    let width = 0;
    for (const root of whole.roots) {
        const kids = children.get(root);
        const right = kids.slice(0, Math.ceil(kids.length / 2));
        const side = (branches) => {
            const members = [root, ...branches.flatMap((kid) => under(kid))];
            return layoutForest(members, members.slice(1).map((id) => [whole.parent.get(id), id]), size, { direction: 'LR', gap }).pos;
        };
        const toRight = side(right);
        const toLeft = side(kids.slice(right.length));
        const local = new Map(toRight);
        const dy = toRight.get(root).y - toLeft.get(root).y;
        // the left half is the mirror image of a tree that grows to the right, its root on the root
        for (const [id, at] of toLeft) if (id !== root) local.set(id, { x: toRight.get(root).x + size.get(root).w - at.x - size.get(id).w, y: at.y + dy });
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [id, at] of local) {
            minX = Math.min(minX, at.x); minY = Math.min(minY, at.y);
            maxX = Math.max(maxX, at.x + size.get(id).w); maxY = Math.max(maxY, at.y + size.get(id).h);
        }
        for (const [id, at] of local) pos.set(id, { x: at.x - minX, y: at.y - minY + top });
        top += maxY - minY + treeGap;
        width = Math.max(width, maxX - minX);
    }
    return { pos, w: width, h: Math.max(0, top - treeGap), parent: whole.parent, roots: whole.roots };
}
