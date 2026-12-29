/**
 * git-graph.js — the Git graph: the commits of a project in the order they were made, each in the lane of its branch.
 *
 * Time runs from left to right, or downwards (chart.chartDirection: TB). The order of the diagram is the order in time,
 * across all branches: every commit has a place of its own along it. A branch is a line in its colour from its first
 * commit to its last, with the name at the start of the lane. A gitLink leads from an older commit to a newer one in
 * another lane: to the first commit of a branch that starts there, or into a merge — a commit that follows another one
 * in its lane as well, drawn as a double ring. What a commit is (reverse, highlight, cherry-pick) is seen by its mark.
 *
 * Everything is worked out along the time (t) and across it (s) and turned into x and y at the end.
 */
import { sizesOf, rounded, beforeAlong, nearest, trackFor } from './common.js';
import { unionRects } from '../geometry.js';

const QUIET = '--cl-text-secondary';
const NONE = '--cl-blue-grey-400';                 // commits of no branch

export function layoutGitGraph(chart) {
    const { style, settings, origin } = chart;
    const size = sizesOf(chart, { dot: 9, column: 96, names: 170, gap: 14, label: 110, line: 3 });
    const down = settings.chartDirection === 'TB';
    const at = (t, s) => (down ? { x: s, y: t } : { x: t, y: s });
    const pad = size.gap / 2;
    const ring = size.dot + pad * 0.4;                 // the outer ring of a merge: nothing of a commit reaches further
    const side = pad * 1.7;                            // the free room on both sides of the middle between two commits
    const corner = down ? pad * 2 : size.column * 0.22;

    // ── the lanes and the commits in them ──
    const commits = chart.of('gitCommit').map((item, i) => ({ item, id: item.id, i }));
    const lanes = chart.of('gitBranch').map((branch) => ({ branch, color: chart.mark(branch), commits: [] }));
    const laneOf = new Map(lanes.map((lane) => [lane.branch.id, lane]));
    let stray = null;                                  // commits of no branch have a lane without a name
    for (const commit of commits) {
        let lane = laneOf.get(chart.owner(commit.id));
        if (!lane) lane = stray ??= { branch: null, color: NONE, commits: [] };
        lane.commits.push(commit);
        commit.lane = lane;
    }
    if (stray) lanes.push(stray);

    const naming = { size: -1, maxLines: 5, width: down ? size.names : size.column - side * 2 };
    const tagging = { size: -2, maxLines: 2, width: naming.width - pad };
    for (const commit of commits) {
        commit.name = chart.measure(commit.item.element.name, naming);
        commit.tag = chart.measure(commit.item.element.commitTag, tagging);
        if (commit.tag.h) commit.tag = { w: commit.tag.w + pad * 1.5, h: commit.tag.h + 2 };
        commit.text = commit.name.h + commit.tag.h + (commit.name.h && commit.tag.h ? 2 : 0);
    }
    for (const lane of lanes) {
        const label = lane.branch ? chart.measure(lane.branch.element.name, { width: size.label, bold: true, maxLines: 3 }) : { w: 0, h: 0 };
        lane.label = lane.branch ? { w: Math.max(size.dot * 3, label.w + pad * 2), h: Math.max(size.dot * 2, label.h + pad) } : { w: 0, h: 0 };
        const most = (what) => Math.max(0, ...lane.commits.map(what));
        const half = (down ? lane.label.w : lane.label.h) / 2;
        // how far a lane reaches to both sides of its line: tags above and names below it, or both to its right
        lane.reach = down
            ? [Math.max(half, ring), Math.max(half, ring + pad + most((c) => Math.max(c.name.w, c.tag.w)))]
            : [Math.max(half, ring, most((c) => (c.tag.h ? ring + 3 + c.tag.h : 0))), Math.max(half, ring, most((c) => (c.name.h ? ring + 3 + c.name.h : 0)))];
    }
    const start = down ? { t: origin.y, s: origin.x } : { t: origin.x, s: origin.y };
    let s = start.s;
    for (const lane of lanes) {
        lane.from = s;
        lane.s = s + lane.reach[0];
        lane.to = lane.s + lane.reach[1];
        s = lane.to + size.gap;
    }

    // ── the places in time, and the middle of the free room after each ──
    const first = start.t + Math.max(0, ...lanes.map((lane) => (down ? lane.label.h : lane.label.w))) + pad * 2;
    let t = first;
    for (const commit of commits) {
        const long = down ? Math.max(ring * 2, commit.text) + size.gap * 2.2 : size.column;
        commit.t = t + long / 2;
        t += long;
        commit.after = t;
    }
    const end = Math.max(t, first + size.column * (down ? 0.5 : 1));

    // a merge: something leads into it from another lane, and it follows a commit in its own
    const byId = new Map(commits.map((commit) => [commit.id, commit]));
    const links = chart.relations.filter((r) => r.kind === 'gitLink' && byId.has(r.source) && byId.has(r.target));
    // (the older commit first, whichever way round the line was drawn or the commits were moved since)
    const endsOf = (link) => [byId.get(link.source), byId.get(link.target)].sort((one, other) => one.i - other.i);
    for (const link of links) {
        const [a, b] = endsOf(link);
        if (a.lane !== b.lane && b.lane.branch && b.lane.commits[0] !== b && b.item.element.commitType !== 'cherryPick') b.merge = true;
    }

    // ── drawing ──
    const parts = new Map();
    const back = [];
    for (const lane of lanes) {
        back.push({ op: 'polyline', points: [at(first - (lane.branch ? pad * 2 : 0), lane.s), at(end, lane.s)], stroke: '--cl-border', lineWidth: 1, dash: [2, 4] });
        if (!lane.branch) continue;
        const { w, h } = lane.label;
        const rect = down ? { x: lane.s - w / 2, y: first - pad * 2 - h, w, h } : { x: first - pad * 2 - w, y: lane.s - h / 2, w, h };
        const text = chart.text(lane.branch.element.name, { ...rect, x: rect.x + (w - size.label) / 2, w: size.label, bold: true, maxLines: 3 });
        const ops = [{ op: 'roundRect', ...rect, radius: 4, stroke: null, fill: style.background }, { op: 'roundRect', ...rect, radius: 4, ...chart.paint(lane.branch) }, ...text.ops];
        const [from, to] = [lane.commits[0], lane.commits[lane.commits.length - 1]];
        if (from !== to) ops.push({ op: 'polyline', points: [at(from.t, lane.s), at(to.t, lane.s)], stroke: lane.color, lineWidth: size.line });
        parts.set(lane.branch.id, { rect, label: rect, behind: true, ops });
    }
    for (const commit of commits) {
        const { item, lane, merge } = commit;
        const p = at(commit.t, lane.s);
        const { commitType: type, commitTag: tag, name } = item.element;
        const ops = mark(p, type, { dot: size.dot, ring: merge ? ring : 0, color: chart.mark(item, lane.color), ground: style.background, line: size.line });
        const dot = { x: p.x - ring, y: p.y - ring, w: ring * 2, h: ring * 2 };
        // the name below the commit and the tag above it, or both beside it
        const top = p.y - commit.text / 2;
        const room = down ? { x: p.x + ring + pad, align: 'left' } : { x: p.x - naming.width / 2, align: 'center' };
        const text = chart.text(name, { ...naming, ...room, y: down ? p.y + commit.text / 2 - commit.name.h : p.y + ring + 3, w: naming.width, valign: 'top' });
        ops.push(...text.ops);
        let flag = null;
        if (tag) {
            flag = { x: down ? room.x : p.x - commit.tag.w / 2, y: down ? top : p.y - ring - 3 - commit.tag.h, w: commit.tag.w, h: commit.tag.h };
            ops.push({ op: 'roundRect', ...flag, radius: 3, stroke: QUIET, fill: '--cl-bg-secondary', lineWidth: 1 }, ...chart.text(tag, { ...tagging, ...flag }).ops);
        }
        const all = unionRects([dot, text.rect, flag].filter(Boolean));
        parts.set(item.id, {
            rect: dot, ops, label: text.rect || { x: down ? room.x : p.x - 1, y: down ? p.y - pad : p.y + ring + 3, w: 1, h: pad * 2 },
            // clicked on its mark, its name or its tag
            polygon: [{ x: all.x, y: all.y }, { x: all.x + all.w, y: all.y }, { x: all.x + all.w, y: all.y + all.h }, { x: all.x, y: all.y + all.h }],
        });
    }

    // ── the way of a link: it changes lanes only in the free room between two commits, where no name is ──
    const ways = links.filter((link) => link.source !== link.target).map((link) => {
        const ends = endsOf(link);
        return { link, a: ends[0], b: ends[1], far: Math.abs(ends[0].lane.s - ends[1].lane.s), up: ends[1].lane.s < ends[0].lane.s };
    }).sort((one, other) => one.far - other.far);
    // of several that turn after (before) the same commit to the same side the farther one stays nearer to it, so they never cross
    const turned = new Map();
    const turn = (commit, up, sign) => {
        const key = `${commit.i}${up}${sign}`;
        const n = turned.get(key) ?? 0;
        turned.set(key, n + 1);
        return sign * Math.min(side - 1, pad * (0.35 + n * 0.6));
    };
    const borders = lanes.map(() => []);               // what runs along the border before a lane
    const free = (lane, a, b) => !lane.commits.some((commit) => commit.i > a.i && commit.i < b.i);
    const wayOf = ({ a, b, up }) => {
        const [from, to] = [[a.t + ring - 1, a.lane.s], [b.t - ring + 1, b.lane.s]];
        const same = a.lane === b.lane;
        const begins = b.lane.commits[0] === b;
        if (same && free(a.lane, a, b)) return [from, to];
        const out = () => a.after + turn(a, up, -1);
        const into = () => commits[b.i - 1].after + turn(b, up, 1);
        let turns;
        if (!same && begins) { const t0 = out(); turns = [[t0, a.lane.s], [t0, b.lane.s]]; }
        else if (!same && free(a.lane, a, b)) { const t1 = into(); turns = [[t1, a.lane.s], [t1, b.lane.s]]; }
        else {
            // both lanes have something in between: along the border of the lane it goes to, beside what runs there already
            const n = lanes.indexOf(b.lane) + (up ? 1 : 0);
            const track = trackFor(borders[n], { lo: a.i, hi: b.i, a }, (other) => other.a === a);
            const border = lanes[n].from - size.gap / 2 + [0, -1, 1, -2, 2][track % 5] * pad * 0.42;
            const [t0, t1] = [out(), into()];
            turns = [[t0, a.lane.s], [t0, border], [t1, border], [t1, b.lane.s]];
        }
        return [from, ...turns, to];
    };
    const laid = new Map();
    for (const way of ways) {
        const { id, source, relation, view, style: own } = way.link;
        const [a, b] = [way.a, way.b];
        const points = rounded(wayOf(way).map(([time, across]) => at(time, across)), corner);
        // where it would run on the line of a branch it is not drawn: it turns off that line, or into it
        const { length } = points;
        if (length > 2 && b.lane.branch && b.lane.commits[0] !== b) points.pop();
        if (length > 2 && a.lane.branch && a.lane.commits[a.lane.commits.length - 1] !== a) points.shift();
        if (byId.get(source) === b) points.reverse();                  // (the ends of the line stay the ends it was given)
        // a branch begins in its own colour; what is merged comes in the colour of the branch it was made on
        const color = b.lane.commits[0] === b && b.lane.branch ? b.lane.color : a.lane.color;
        const copied = b.item.element.commitType === 'cherryPick';
        laid.set(id, {
            points, curved: true,
            ops: [{ op: 'polyline', points, stroke: view?.style?.stroke || relation.style?.stroke || color, lineWidth: Math.max(own.lineWidth, size.line - 1), ...(copied ? { dash: [5, 4] } : {}) }],
        });
    }

    // ── where things go ──
    const across = (p) => (down ? p.x : p.y);
    const along = (p) => (down ? p.y : p.x);
    const branches = lanes.filter((lane) => lane.branch).map((lane) => ({ id: lane.branch.id, s: lane.s }));
    return {
        parts, back, links: laid,
        place: (p, { kind, id }) => {
            if (kind === 'gitBranch') return { before: beforeAlong(branches, across(p), (lane) => lane.s, id) };
            const lane = nearest(lanes, (one) => Math.max(0, one.from - across(p), across(p) - one.to));
            return { container: lane?.branch?.id ?? null, before: beforeAlong(commits, along(p), (commit) => commit.t, id) };
        },
        // along the time: one place earlier or later among all commits; across it: into the next lane
        nudge: (id, dx, dy) => {
            const commit = byId.get(id);
            if (!commit) return undefined;
            const [later, aside] = down ? [dy, dx] : [dx, dy];
            if (aside) {
                const lane = lanes[lanes.indexOf(commit.lane) + aside];
                return lane ? { container: lane.branch?.id ?? null, before: commits[commit.i + 1]?.id ?? null } : null;
            }
            const to = commit.i + later;
            return to < 0 || to >= commits.length ? null : { before: (later < 0 ? commits[to] : commits[to + 1])?.id ?? null };
        },
    };
}

/** What a commit looks like: a dot; crossed out when it takes another one back; a square to be noticed; a pair of cherries. */
function mark({ x, y }, type, { dot, ring, color, ground, line }) {
    const r = ring ? dot - line * 0.9 : dot;
    const solid = { stroke: null, fill: color };
    const thin = { stroke: ground, lineWidth: line * 0.6 };
    const ops = ring ? [{ op: 'ellipse', cx: x, cy: y, rx: ring - 1, ry: ring - 1, stroke: color, fill: ground, lineWidth: line * 0.7 }] : [];
    if (type === 'highlight') return [...ops, { op: 'roundRect', x: x - r, y: y - r, w: r * 2, h: r * 2, radius: 2, ...solid }, { op: 'roundRect', x: x - r * 0.5, y: y - r * 0.5, w: r, h: r, radius: 1, ...thin, fill: null }];
    ops.push({ op: 'ellipse', cx: x, cy: y, rx: r, ry: r, ...solid });
    if (type === 'reverse') {
        const d = r * 0.42;
        ops.push({ op: 'line', x1: x - d, y1: y - d, x2: x + d, y2: y + d, ...thin }, { op: 'line', x1: x - d, y1: y + d, x2: x + d, y2: y - d, ...thin });
    } else if (type === 'cherryPick') {
        const [d, stem] = [r * 0.38, { x: x + r * 0.15, y: y - r * 0.6 }];
        for (const px of [x - d, x + d]) ops.push({ op: 'line', x1: stem.x, y1: stem.y, x2: px, y2: y + d * 0.8, ...thin, lineWidth: line * 0.4 }, { op: 'ellipse', cx: px, cy: y + d * 0.8, rx: r * 0.27, ry: r * 0.27, stroke: null, fill: ground });
    }
    return ops;
}
