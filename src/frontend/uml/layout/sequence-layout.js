/**
 * sequence-layout.js — semantic layout of a sequence diagram (UML 2.0 interactions). Pure, no DOM.
 *
 * A sequence diagram is driven by meaning, not by free positions:
 *   - lifelines: x comes from the diagram view (diagram.lifelines[{ ref, x, w }]); everything attached to a shown
 *     lifeline is shown (messages, state invariants, interaction uses, combined fragments);
 *   - time runs downward: messages / interaction uses / state invariants are ordered by `order` (ties: model order)
 *     and stacked with spacing; a view may pin a message with diagram.messages[{ ref, y }];
 *   - create messages lower the target's head to the message; delete messages end the lifeline with ×;
 *   - execution specifications are derived: a sync message opens one on the receiver, the matching reply closes it;
 *     a lifeline with a list of its own (`executions`: from message, to message) has those instead;
 *   - a combined fragment's rectangle encloses the messages of its operands (view x/w, or y+h, may override);
 *     a fragment flagged isCoregion is drawn as a pair of brackets on its lifeline instead of a frame;
 *   - a message with a null end and sourceGate / targetGate ends on the frame (alignGates moves it there once the
 *     frame is known; the frame keeps far enough away for the text); timeConstraint is written at the receiving end;
 *     a continuation is a timeline item like a state invariant but spans the lifelines it covers; a duration
 *     constraint measures between two messages.
 * All spacing numbers come from notation.layout.sequence.
 */
import { font } from './text.js';
import { unionRects, shortenPolyline, segmentAngle, expandRect } from './geometry.js';
import { formatInstanceName, formatGuard } from '../render/text-format.js';

const DEFAULTS = {
    top: 40, messageSpacing: 40, firstGap: 34, fragmentHeadroom: 24, fragmentBottom: 14, fragmentMarginX: 64, fragmentNestInset: 10,
    operandGap: 22, lostFoundLength: 90, invariantHeight: 26, interactionUseHeight: 44, selfLoopWidth: 36, selfLoopHeight: 24,
    tailExtra: 36, destroySize: 16, minExecution: 18, executionOverrun: 8, tabPadding: 6, tabCut: 8, itemGap: 14, lifelineGap: 80,
    continuationHeight: 26, coregionWidth: 22, gateInset: 24, gateText: 8, durationOffset: 30, durationTick: 8,
};

/**
 * Put the free end of every gate message on the frame border (`rect`), and re-centre what hangs on the message.
 * layoutSequence does it once against its own bounds; layoutDiagram repeats it when the diagram frame is known.
 */
export function alignGates(seq, rect) {
    if (!seq || !rect) return;
    for (const m of seq.messages) {
        if (!m.gate) continue;
        const i = m.gate.end === 'source' ? 0 : m.points.length - 1;
        m.points[i] = { x: m.gate.side === 'left' ? rect.x : rect.x + rect.w, y: m.points[i].y };
        m.drawPoints = shortenPolyline(m.points, m.insets[0], m.insets[1]);
        const a = m.points[0], b = m.points[m.points.length - 1];
        if (m.label) {
            m.label.x = (a.x + b.x) / 2;
            m.label.bounds.x = m.label.x - m.label.w / 2;
        }
        if (m.constraint) {
            const dir = b.x >= a.x ? 1 : -1;
            m.constraint.x = b.x - dir * 8;
            m.constraint.align = dir > 0 ? 'right' : 'left';
        }
        seq.targets.set(m.id, { point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } });
    }
}

export function layoutSequence(doc, diagram, { notation, style, measurer, index }) {
    const P = { ...DEFAULTS, ...(notation.layout?.sequence || {}) };
    if (typeof diagram.messageSpacing === 'number') P.messageSpacing = diagram.messageSpacing;
    const llSpec = notation.elements?.lifeline || {};
    const msgSpec = notation.elements?.message || {};
    const headH = llSpec.head?.h ?? 36;
    const headMinW = llSpec.head?.minW ?? 80;
    const execW = llSpec.executionSpecification?.w ?? 12;
    const nest = llSpec.executionSpecification?.nestOffset ?? 6;
    const figure = notation.elements?.actor?.size || { w: 36, h: 56 };
    const base = font(style.fontSize);
    const bold = font(style.fontSize, { bold: true });
    const lh = measurer.lineHeight(base);
    const pad = notation.defaults?.padding ?? 8;
    const insetOf = (head) => notation.arrowheads?.[head]?.lineInset ?? 0;
    const dashOf = (line) => notation.lineStyles?.[line || 'solid'] || [];

    // ── lifelines (x from the view) ──
    const lifelines = [];
    const byId = new Map();
    let nextX = 60;
    for (const view of diagram.lifelines || []) {
        const el = index.elements.get(view.ref);
        if (!el || el.kind !== 'lifeline') continue;
        const text = formatInstanceName(el) || el.id;
        const textW = measurer.width(text, base);
        const isActor = !!el.isActor;
        const w = Math.max(view.w ?? 0, isActor ? figure.w : Math.max(headMinW, Math.ceil(textW + pad * 2)));
        // x is optional: lifelines without one are spaced automatically after the previous lifeline
        const x = typeof view.x === 'number' ? view.x : nextX;
        nextX = x + Math.max(w, isActor ? textW : 0) + P.lifelineGap;
        const l = { id: el.id, element: el, view, cx: x + w / 2, w, isActor, text, textW, createdAt: null, destroyedAt: null };
        lifelines.push(l);
        byId.set(l.id, l);
    }
    const shown = new Set(byId.keys());
    const headBottom = P.top + Math.max(headH, lifelines.some((l) => l.isActor) ? figure.h + 2 + lh : 0);

    // ── timeline items ──
    const items = [];
    doc.model.elements.forEach((el, i) => {
        if (el.kind === 'message') {
            const s = el.source ?? null, t = el.target ?? null;
            if (s === null && t === null) return;
            if ((s !== null && !shown.has(s)) || (t !== null && !shown.has(t))) return;
            items.push({ type: 'message', el, order: el.order ?? i, i });
        } else if (el.kind === 'interactionUse' || el.kind === 'stateInvariant' || el.kind === 'continuation') {
            const covered = (el.covered || []).filter((id) => shown.has(id));
            if (!covered.length) return;
            items.push({ type: el.kind, el, covered, order: el.order ?? i, i });
        }
    });
    items.sort((a, b) => a.order - b.order || a.i - b.i);
    items.forEach((it, k) => { it.index = k; });
    const itemById = new Map(items.map((it) => [it.el.id, it]));

    // ── combined fragments: which items they enclose, nesting depth ──
    const fragments = [];
    for (const el of doc.model.elements) {
        if (el.kind !== 'fragment') continue;
        const operands = (el.operands || [])
            .map((op) => ({ guard: op.guard || '', items: (op.messages || []).map((id) => itemById.get(id)).filter(Boolean) }))
            .filter((op) => op.items.length);
        if (!operands.length) continue;
        for (const op of operands) {
            op.first = Math.min(...op.items.map((it) => it.index));
            op.last = Math.max(...op.items.map((it) => it.index));
        }
        operands.sort((a, b) => a.first - b.first);
        fragments.push({
            id: el.id, element: el, operands,
            covered: (el.covered || []).filter((id) => shown.has(id)),
            first: operands[0].first,
            last: Math.max(...operands.map((op) => op.last)),
            view: (diagram.fragments || []).find((v) => v.ref === el.id) || {},
        });
    }
    fragments.forEach((f, fi) => {
        f.depth = fragments.filter((g, gi) => g !== f && g.first <= f.first && f.last <= g.last
            && (g.last - g.first > f.last - f.first || gi < fi)).length;
    });

    // ── vertical space reserved before / after each item ──
    const before = new Array(items.length).fill(0);
    const after = new Array(items.length).fill(0);
    const gapsAt = new Array(items.length).fill(0);
    for (const f of fragments) {
        before[f.first] += P.fragmentHeadroom;
        after[f.last] += P.fragmentBottom;
        f.operands.forEach((op, j) => { if (j > 0) { before[op.first] += P.operandGap; gapsAt[op.first] += 1; } });
    }

    // ── assign y ──
    const pinned = new Map((diagram.messages || []).filter((v) => typeof v.y === 'number').map((v) => [v.ref, v.y]));
    let y = headBottom + P.firstGap - P.messageSpacing;
    for (const it of items) {
        it.bandTop = y;
        y += before[it.index];
        if (it.type === 'message') {
            y += P.messageSpacing;
            if (pinned.has(it.el.id)) y = pinned.get(it.el.id);
            it.y = y;
            it.self = it.el.source != null && it.el.source === it.el.target;
            if (it.self) y += P.selfLoopHeight;
            // the created lifeline's head is centred on the message: keep what follows clear of it
            if (it.el.messageKind === 'create') y += headH / 2 + 4;
        } else {
            it.h = it.type === 'interactionUse' ? P.interactionUseHeight : it.type === 'continuation' ? P.continuationHeight : P.invariantHeight;
            it.top = y + P.itemGap;
            it.y = it.top + it.h / 2;
            y = it.top + it.h;
        }
        it.bottomY = y;
        y += after[it.index];
    }
    const timelineBottom = y;

    for (const it of items) {
        if (it.type !== 'message') continue;
        const target = it.el.target != null ? byId.get(it.el.target) : null;
        if (!target) continue;
        if (it.el.messageKind === 'create' && target.createdAt === null) target.createdAt = it.y;
        if (it.el.messageKind === 'delete') target.destroyedAt = it.y;
    }

    // ── lifeline geometry ──
    for (const l of lifelines) {
        const created = l.createdAt !== null;
        if (l.isActor) {
            const bottom = created ? l.createdAt + (figure.h + 2 + lh) / 2 : headBottom;
            l.figureRect = { x: l.cx - figure.w / 2, y: bottom - lh - 2 - figure.h, w: figure.w, h: figure.h };
            l.label = { text: l.text, font: base, x: l.cx, y: bottom - lh, align: 'center' };
            const hw = Math.max(figure.w, l.textW);
            l.headRect = { x: l.cx - hw / 2, y: l.figureRect.y, w: hw, h: bottom - l.figureRect.y };
            l.tailTop = bottom;
        } else {
            const top = created ? l.createdAt - headH / 2 : headBottom - headH;
            l.headRect = { x: l.cx - l.w / 2, y: top, w: l.w, h: headH };
            l.label = { text: l.text, font: base, x: l.cx, y: top + (headH - lh) / 2, align: 'center' };
            l.tailTop = top + headH;
        }
        l.tailBottom = l.destroyedAt ?? (typeof l.view.length === 'number' ? l.tailTop + l.view.length : timelineBottom + P.tailExtra);
        l.destroy = l.destroyedAt !== null ? { x: l.cx, y: l.destroyedAt, size: P.destroySize } : null;
    }

    // ── execution specifications (derived) ──
    const open = new Map(lifelines.map((l) => [l.id, []]));
    const spans = [];
    const given = new Set(lifelines.filter((l) => l.element.executions?.length).map((l) => l.id));
    const close = (lifelineId, entry, end) => spans.push({ lifelineId, start: entry.start, end: Math.max(end, entry.start + P.minExecution), depth: entry.depth });
    for (const it of items) {
        if (it.type !== 'message') continue;
        const { source: s, target: t, messageKind: mk } = it.el;
        if (mk === 'reply') {
            const stack = s != null && !given.has(s) ? open.get(s) : null;
            if (!stack) continue;
            let k = -1;
            for (let i = stack.length - 1; i >= 0; i -= 1) if (stack[i].caller === t) { k = i; break; }
            if (k >= 0) while (stack.length > k) close(s, stack.pop(), it.y);
            continue;
        }
        if (mk === 'create' || mk === 'lost') continue;
        const stack = t != null && !given.has(t) ? open.get(t) : null;
        if (!stack) continue;
        if (mk === 'delete') { while (stack.length) close(t, stack.pop(), it.y); continue; }
        if (it.self) {
            spans.push({ lifelineId: t, start: it.y + P.selfLoopHeight, end: it.y + P.selfLoopHeight + P.minExecution, depth: stack.length });
        } else if (mk === 'sync') {
            stack.push({ start: it.y, caller: s, depth: stack.length });
        } else if (stack.length === 0) {
            spans.push({ lifelineId: t, start: it.y, end: it.y + P.minExecution, depth: 0 });
        }
    }
    for (const l of lifelines) {
        const stack = open.get(l.id);
        while (stack.length) close(l.id, stack.pop(), l.destroyedAt ?? timelineBottom + P.executionOverrun);
    }
    // the executions a lifeline lists itself; one that lies inside another is drawn a little to its right
    for (const l of lifelines) {
        if (!given.has(l.id)) continue;
        const list = l.element.executions.map((x, i) => {
            const from = itemById.get(x.from), to = x.to === undefined ? null : itemById.get(x.to);
            if (!from || (x.to !== undefined && !to)) return null;
            const loop = (it) => (it.self && it.el.source === l.id ? P.selfLoopHeight : 0);
            const start = Math.max(l.tailTop, from.y + loop(from));
            return { i, start, end: Math.max(to ? to.y + loop(to) : l.destroyedAt ?? timelineBottom + P.executionOverrun, start + P.minExecution) };
        }).filter(Boolean).sort((a, b) => a.start - b.start || b.end - a.end || a.i - b.i);
        list.forEach((e, i) => spans.push({ lifelineId: l.id, start: e.start, end: e.end, depth: list.slice(0, i).filter((o) => o.end > e.start).length }));
    }
    const executions = spans.map((e) => {
        const l = byId.get(e.lifelineId);
        return { lifelineId: e.lifelineId, x: l.cx - execW / 2 + e.depth * nest, y: e.start, w: execW, h: e.end - e.start, depth: e.depth };
    });
    const depthAt = (id, yy) => spans.filter((e) => e.lifelineId === id && yy >= e.start - 0.01 && yy <= e.end + 0.01).length;
    const rightEdge = (l, yy) => { const d = depthAt(l.id, yy); return d ? l.cx + execW / 2 + (d - 1) * nest : l.cx; };
    const leftEdge = (l, yy) => (depthAt(l.id, yy) ? l.cx - execW / 2 : l.cx);

    // ── messages ──
    const endpointOf = new Map((diagram.messages || []).filter((v) => v.endpoint).map((v) => [v.ref, v.endpoint]));
    // a gate sits on the frame side nearer to its lifeline; this x is provisional (see alignGates)
    const headLeft = Math.min(...lifelines.map((l) => l.headRect.x), Infinity);
    const headRight = Math.max(...lifelines.map((l) => l.headRect.x + l.headRect.w), -Infinity);
    const gateSide = (l) => (l.cx - headLeft <= headRight - l.cx ? 'left' : 'right');
    const gateX = (l) => (gateSide(l) === 'left' ? headLeft - P.fragmentMarginX : headRight + P.fragmentMarginX);
    const messages = [];
    for (const it of items) {
        if (it.type !== 'message') continue;
        const el = it.el;
        const mk = el.messageKind || 'sync';
        const kindSpec = msgSpec.byMessageKind?.[mk] || { line: 'solid', targetHead: 'open' };
        const S = el.source != null ? byId.get(el.source) : null;
        const T = el.target != null ? byId.get(el.target) : null;
        const text = el.label ?? el.name ?? '';
        const textW = measurer.width(text, base);
        let points;
        let label;
        let gate = null;
        if (it.self) {
            const x0 = rightEdge(S, it.y);
            const y2 = it.y + P.selfLoopHeight;
            points = [{ x: x0, y: it.y }, { x: x0 + P.selfLoopWidth, y: it.y }, { x: x0 + P.selfLoopWidth, y: y2 }, { x: rightEdge(S, y2), y: y2 }];
            label = { text, font: base, x: x0 + P.selfLoopWidth + 6, y: it.y + (P.selfLoopHeight - lh) / 2, align: 'left' };
        } else {
            let x1, x2;
            const free = endpointOf.get(el.id);
            if (S && T) {
                const dir = T.cx >= S.cx ? 1 : -1;
                x1 = dir > 0 ? rightEdge(S, it.y) : leftEdge(S, it.y);
                x2 = dir > 0 ? leftEdge(T, it.y) : rightEdge(T, it.y);
                if (mk === 'create') x2 = dir > 0 ? T.headRect.x : T.headRect.x + T.headRect.w;
                if (mk === 'delete') x2 = T.cx - dir * (P.destroySize / 2);
            } else if (S) {
                if (el.targetGate === true) { gate = { end: 'target', side: gateSide(S) }; x2 = gateX(S); }
                else x2 = typeof free?.x === 'number' ? free.x : S.cx + P.lostFoundLength;
                x1 = x2 >= S.cx ? rightEdge(S, it.y) : leftEdge(S, it.y);
            } else {
                if (el.sourceGate === true) { gate = { end: 'source', side: gateSide(T) }; x1 = gateX(T); }
                else x1 = typeof free?.x === 'number' ? free.x : T.cx - P.lostFoundLength;
                x2 = x1 <= T.cx ? leftEdge(T, it.y) : rightEdge(T, it.y);
            }
            points = [{ x: x1, y: it.y }, { x: x2, y: it.y }];
            label = { text, font: base, x: (x1 + x2) / 2, y: it.y - lh - 3, align: 'center' };
        }
        label.w = textW;
        label.bounds = { x: label.align === 'center' ? label.x - textW / 2 : label.x, y: label.y, w: textW, h: lh };
        // a gate is a point on the frame, not a lost / found end: it carries no circle
        const sourceHead = gate?.end === 'source' ? 'none' : (kindSpec.sourceHead || 'none');
        const targetHead = gate?.end === 'target' && kindSpec.targetHead === 'filledCircle' ? 'open' : (kindSpec.targetHead || 'none');
        let constraint = null;
        if (el.timeConstraint && !it.self) {
            const dir = points[1].x >= points[0].x ? 1 : -1;
            const ctext = String(el.timeConstraint);
            constraint = { text: ctext, font: base, x: points[1].x - dir * 8, y: it.y + 3, align: dir > 0 ? 'right' : 'left', w: measurer.width(ctext, base), h: lh };
        }
        messages.push({
            id: el.id, element: el, messageKind: mk, y: it.y, self: it.self, points, gate, constraint,
            insets: [insetOf(sourceHead), insetOf(targetHead)],
            drawPoints: shortenPolyline(points, insetOf(sourceHead), insetOf(targetHead)),
            dash: dashOf(kindSpec.line), sourceHead, targetHead,
            sourceAngle: segmentAngle(points[1], points[0]),
            targetAngle: segmentAngle(points[points.length - 2], points[points.length - 1]),
            label: text ? label : null,
        });
    }

    // ── fragments, interaction uses, state invariants ──
    const spanX = (ids, depth = 0) => {
        const xs = ids.map((id) => byId.get(id)?.cx).filter(Number.isFinite);
        if (!xs.length) return null;
        const inset = depth * P.fragmentNestInset;
        return { x: Math.min(...xs) - P.fragmentMarginX + inset, right: Math.max(...xs) + P.fragmentMarginX - inset };
    };
    const tabOf = (text) => ({ text, font: bold, w: Math.ceil(measurer.width(text, bold) + P.tabPadding * 2 + P.tabCut), h: lh + P.tabPadding, cut: P.tabCut, padding: P.tabPadding });

    const fragmentBoxes = [];
    for (const f of fragments) {
        let ids = f.covered;
        if (!ids.length) {
            ids = [];
            for (const op of f.operands) for (const it of op.items) for (const id of [it.el.source, it.el.target]) if (id != null) ids.push(id);
        }
        const span = spanX(ids, f.depth) || { x: 0, right: 200 };
        let x = span.x;
        let right = span.right;
        if (typeof f.view.x === 'number') x = f.view.x;
        if (typeof f.view.w === 'number') right = x + f.view.w;
        const shallower = fragments.filter((g) => g !== f && g.first === f.first && g.depth < f.depth).length;
        const deeper = fragments.filter((g) => g !== f && g.last === f.last && g.depth > f.depth).length;
        let top = items[f.first].bandTop + gapsAt[f.first] * P.operandGap + shallower * P.fragmentHeadroom + 4;
        let bottom = items[f.last].bottomY + (deeper + 1) * P.fragmentBottom - 4;
        if (typeof f.view.y === 'number' && typeof f.view.h === 'number') { top = f.view.y; bottom = top + f.view.h; }
        // coregion: the shorthand for a par fragment on one lifeline — a pair of brackets instead of a frame
        const host = f.element.isCoregion === true && f.covered.length ? byId.get(f.covered[0]) : null;
        if (host) {
            fragmentBoxes.push({
                id: f.id, element: f.element, operator: f.element.operator, depth: f.depth, coregion: true, lifelineId: host.id,
                rect: { x: host.cx - P.coregionWidth / 2, y: top + 8, w: P.coregionWidth, h: bottom - top - 12 }, tab: null, guards: [], separators: [],
            });
            continue;
        }
        const tab = tabOf(f.element.operator || 'seq');
        const guards = [];
        const separators = [];
        f.operands.forEach((op, j) => {
            const g = formatGuard(op.guard);
            if (j === 0) {
                if (g) guards.push({ text: g, font: base, x: x + tab.w + 8, y: top + (tab.h - lh) / 2, align: 'left' });
            } else {
                const sepY = items[op.first].bandTop + 6;
                separators.push({ y: sepY });
                if (g) guards.push({ text: g, font: base, x: x + 8, y: sepY + 4, align: 'left' });
            }
        });
        fragmentBoxes.push({
            id: f.id, element: f.element, operator: f.element.operator, depth: f.depth,
            rect: { x, y: top, w: right - x, h: bottom - top }, tab, guards, separators,
        });
    }
    fragmentBoxes.sort((a, b) => a.depth - b.depth);

    const interactionUses = [];
    const invariants = [];
    const continuations = [];
    for (const it of items) {
        if (it.type === 'continuation') {
            const span = spanX(it.covered) || { x: 0, right: 200 };
            const text = it.el.name ?? '';
            const w = Math.max(span.right - span.x, Math.ceil(measurer.width(text, base) + pad * 3));
            const x = (span.x + span.right) / 2 - w / 2;
            continuations.push({
                id: it.el.id, element: it.el, rect: { x, y: it.top, w, h: it.h },
                label: { text, font: base, x: x + w / 2, y: it.top + (it.h - lh) / 2, align: 'center' },
            });
            continue;
        }
        if (it.type === 'interactionUse') {
            const view = (diagram.fragments || []).find((v) => v.ref === it.el.id) || {};
            const span = spanX(it.covered) || { x: 0, right: 200 };
            const x = typeof view.x === 'number' ? view.x : span.x;
            const w = typeof view.w === 'number' ? view.w : span.right - x;
            const name = it.el.name ?? it.el.ref ?? '';
            interactionUses.push({
                id: it.el.id, element: it.el, rect: { x, y: it.top, w, h: it.h }, tab: tabOf('ref'),
                name: { text: name, font: base, x: x + w / 2, y: it.top + (it.h - lh) / 2, align: 'center' },
            });
        } else if (it.type === 'stateInvariant') {
            const l = byId.get(it.covered[0]);
            const text = `{${it.el.condition ?? it.el.name ?? ''}}`;
            const w = Math.max(60, Math.ceil(measurer.width(text, base) + pad * 2));
            invariants.push({
                id: it.el.id, element: it.el, lifelineId: l.id, rect: { x: l.cx - w / 2, y: it.top, w, h: it.h },
                label: { text, font: base, x: l.cx, y: it.top + (it.h - lh) / 2, align: 'center' },
            });
        }
    }

    // ── duration constraints: a dimension line beside the lifeline, between two of its messages ──
    const messageById = new Map(messages.map((m) => [m.id, m]));
    const durations = [];
    for (const el of doc.model.elements) {
        if (el.kind !== 'durationConstraint') continue;
        const l = byId.get((el.covered || []).find((id) => shown.has(id)));
        const a = messageById.get(el.source), b = messageById.get(el.target);
        if (!l || !a || !b || Math.abs(a.y - b.y) < 8) continue;
        const y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
        // stand on the side of the lifeline that the two messages leave free
        const farEnd = (m) => m.points.map((p) => p.x).reduce((far, x) => (Math.abs(x - l.cx) > Math.abs(far - l.cx) ? x : far), l.cx);
        const side = [a, b].every((m) => farEnd(m) < l.cx) ? 1 : -1;
        const x = l.cx + side * P.durationOffset;
        const text = String(el.condition ?? el.name ?? '');
        const tw = measurer.width(text, base);
        const label = text ? { text, font: base, x: x + side * 6, y: (y1 + y2) / 2 - lh / 2, align: side < 0 ? 'right' : 'left' } : null;
        const outer = label ? label.x + side * tw : x + side * 4;
        durations.push({
            id: el.id, element: el, lifelineId: l.id, x, y1, y2, side, label,
            ticks: [y1, y2].map((y) => ({ x1: l.cx, x2: x + side * (P.durationTick / 2), y })),
            rect: { x: Math.min(outer, l.cx), y: y1, w: Math.abs(outer - l.cx), h: y2 - y1 },
        });
    }

    // ── anchor targets (notes can point at any of these) and bounds ──
    const targets = new Map();
    const rects = [];
    for (const l of lifelines) {
        targets.set(l.id, { rect: l.headRect });
        rects.push(l.headRect, { x: l.cx - 1, y: l.tailTop, w: 2, h: l.tailBottom - l.tailTop });
        if (l.destroy) rects.push({ x: l.cx - l.destroy.size / 2, y: l.destroy.y - l.destroy.size / 2, w: l.destroy.size, h: l.destroy.size });
    }
    for (const e of executions) rects.push({ x: e.x, y: e.y, w: e.w, h: e.h });
    for (const f of fragmentBoxes) { targets.set(f.id, { rect: f.rect }); rects.push(f.rect); }
    for (const u of interactionUses) { targets.set(u.id, { rect: u.rect }); rects.push(u.rect); }
    for (const v of invariants) { targets.set(v.id, { rect: v.rect }); rects.push(v.rect); }
    for (const c of continuations) { targets.set(c.id, { rect: c.rect }); rects.push(c.rect); }
    for (const d of durations) { targets.set(d.id, { rect: d.rect }); rects.push(d.rect); }
    for (const m of messages) {
        const a = m.points[0], b = m.points[m.points.length - 1];
        targets.set(m.id, { point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } });
        // the gate end is placed on the frame afterwards, so it must not push the frame outwards itself
        const pts = m.gate ? [m.gate.end === 'source' ? b : a] : m.points;
        const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
        rects.push({ x: Math.min(...xs), y: Math.min(...ys) - 6, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) + 12 });
        if (m.label && !m.gate) rects.push(m.label.bounds);
        if (m.label && m.gate) {                          // … only as far as its text needs, gateText on either side
            const room = Math.max(0, m.label.w + 2 * P.gateText - P.gateInset);
            rects.push({ x: m.gate.side === 'left' ? xs[0] - room : xs[0], y: ys[0], w: room, h: 0 });
        }
        if (m.constraint && !m.gate) rects.push({ x: m.constraint.align === 'right' ? m.constraint.x - m.constraint.w : m.constraint.x, y: m.constraint.y, w: m.constraint.w, h: m.constraint.h });
    }
    const result = {
        lifelines, executions, messages, fragments: fragmentBoxes, interactionUses, invariants, continuations, durations,
        tailDash: dashOf(llSpec.tail?.line || 'dashed'),
        bounds: unionRects(rects),
        targets,
    };
    if (result.bounds) alignGates(result, expandRect(result.bounds, P.gateInset));
    return result;
}
