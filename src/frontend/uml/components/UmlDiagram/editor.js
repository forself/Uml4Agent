/**
 * editor.js — pointer / keyboard editing for UmlDiagram (selection, move, resize, waypoints, connect, add, reorder,
 * copy / paste, align / distribute, dragging edge labels and edge ends, groups, layers, drawing order).
 *
 * Groups: a click on a node of a group selects the whole (outermost) group; a second click on one of its nodes
 * selects that node alone. Layers: what is on a hidden layer is not there, what is on a locked one cannot be picked;
 * new items go on the layer in use (options.activeLayer, else the bottom one), which must be visible and unlocked.
 *
 * An item of a chart (layout/charts: a slice, a commit, a branch of a fishbone …) is placed by what it says. Dragging it
 * asks the chart what a place means — an order, a container, a parent, a value — and changes that; an arrow key moves it
 * one place on. It has no size to change, and the lines of a chart have no bends.
 *
 * An edge is an item in its own right: its ends can be fixed to a point of the outline or led to another node, its
 * labels and — for an association with members of its own — its class box can be dragged, its path can be bent.
 *
 * The editor never draws shapes itself: it mutates the document through uml/model/edit.js (which enforces
 * diagram-rules.json), asks the host to re-layout, and paints only overlays (selection, handles, rubber band).
 * Change protocol towards the host: begin(type) before the first mutation of an operation, end(type, ids) after it,
 * cancel() when it is abandoned — the Studio turns these into undo snapshots.
 */
import {
    EditError, addElement, addMessage, addRelation, canConnect, removeItems, moveNodes, setNodeRect, setWaypoints, setLifelineX,
    moveTimelineItem, assignContainer, containerOf, containerKinds, borderHostKinds, descendantsOf, updateItem,
    copyItems, pasteItems, alignNodes, distributeNodes, setLabelOffset, setAnchor, reconnectRelation, reverseRelation, resetEdge,
    groupNodes, ungroupNodes, expandGroups, groupsWithin, reorderItems, setLayer, isLayerBlocked, defineShape, addBranch,
    shiftTasks, resizeTask, moveRow, indentRow, outdentRow, placeItem,
} from '../../model/edit.js';
import { today } from '../../model/dates.js';
import { autoLayout } from '../../layout/auto-layout.js';
import { getDiagram, createIndex } from '../../model/document.js';
import { layoutNodeContent } from '../../layout/measure.js';
import { sitsOnBorder } from '../../layout/sides.js';
import { onHit, rectContains, expandRect, rectCenter, boundsOfPoints, unionRects } from '../../layout/geometry.js';

const HANDLE_PX = 8;
const GUIDE_REACH_PX = 6;          // how close (on screen) an edge or centre line must come to another node's to snap to it
const RECONNECT_REACH_PX = 24;     // an edge end dragged further than this from its node is looking for another node
const LABEL_PAD_PX = 2;
const DRAG_THRESHOLD_PX = 3;
const LIFELINE_REACH_PX = 16;
const TERMINAL_REACH_PX = 8;       // how close to the end of a lead counts as on it
const RESIZE_HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const RESIZE_CURSOR = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };
const MOVABLE = new Set(['node', 'lifeline', 'seqItem', 'timingMessage']);

const snap = (v, grid) => (grid > 0 ? Math.round(v / grid) * grid : Math.round(v));
const area = (r) => r.w * r.h;
const rectPoints = (r) => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];

export class DiagramEditor {
    constructor(host) {
        this.host = host;
        this.selection = [];
        this.tool = { type: 'select' };
        this.gesture = null;
        this.pendingClear = false;
        this.clipboard = null;        // what copy() took (also handed to options.clipboard.write)
        this.pasteCount = 0;          // pastes of the same clipboard so far: each lands one step further
        this._down = null;
        this._indexFor = null;
        this._indexMap = null;
    }

    /* ── context ── */

    get doc() { return this.host.options.document; }
    get diagramId() { return this.host.options.diagramId; }
    get diagram() { return getDiagram(this.doc, this.diagramId); }
    get tables() {
        const o = this.host.options;
        return { rules: o.rules, defaults: o.defaults, notation: o.notation };
    }

    /** id → what it is in the current layout (node / edge / lifeline / seqItem / fragment / timing…). */
    index() {
        const layout = this.host._ensureLayout();
        if (!layout) return new Map();
        if (this._indexFor === layout) return this._indexMap;
        const map = new Map();
        for (const n of layout.nodes) map.set(n.id, { type: 'node', id: n.id, node: n, bounds: n.rect, polygon: n.polygon || null, locked: !!n.locked });
        for (const e of layout.edges) {
            map.set(e.id, { type: 'edge', id: e.id, edge: e, points: e.points, polygon: e.polygon || null, classBox: e.classBox?.rect || null, locked: !!e.locked });
            for (const m of e.messages) map.set(m.id, { type: 'linkMessage', id: m.id, bounds: m.bounds });
        }
        const seq = layout.sequence;
        if (seq) {
            for (const l of seq.lifelines) map.set(l.id, { type: 'lifeline', id: l.id, lifeline: l, bounds: l.headRect });
            for (const m of seq.messages) map.set(m.id, { type: 'seqItem', id: m.id, y: m.y, points: m.points });
            for (const u of seq.interactionUses) map.set(u.id, { type: 'seqItem', id: u.id, y: u.rect.y + u.rect.h / 2, bounds: u.rect });
            for (const v of seq.invariants) map.set(v.id, { type: 'seqItem', id: v.id, y: v.rect.y + v.rect.h / 2, bounds: v.rect });
            for (const c of seq.continuations || []) map.set(c.id, { type: 'seqItem', id: c.id, y: c.rect.y + c.rect.h / 2, bounds: c.rect });
            for (const d of seq.durations || []) map.set(d.id, { type: 'constraint', id: d.id, bounds: d.rect });
            for (const f of seq.fragments) map.set(f.id, { type: 'fragment', id: f.id, bounds: f.rect });
        }
        const timing = layout.timing;
        if (timing) {
            for (const r of timing.rows) {
                map.set(r.id, { type: 'timingRow', id: r.id, bounds: r.rect });
                if (r.timeline) map.set(r.timeline.id, { type: 'timeline', id: r.timeline.id, points: r.points });
            }
            for (const m of timing.messages) map.set(m.id, { type: 'timingMessage', id: m.id, points: m.points, element: m.element });
            for (const d of timing.durations || []) map.set(d.id, { type: 'constraint', id: d.id, bounds: d.rect });
        }
        this._indexFor = layout;
        this._indexMap = map;
        return map;
    }

    info(id) { return this.index().get(id) || null; }

    grid() { return this.host.gridSize(); }

    handleSize() { return HANDLE_PX / this.host._view.scale; }

    /* ── selection & tool ── */

    getSelection() { return [...this.selection]; }

    /** Whether an item can be worked on: it is not on a hidden or a locked layer. */
    selectable(id) {
        return !isLayerBlocked(this.doc, this.diagramId, id);
    }

    /** The ids with the whole group of each one that is in a group (what a click or a marquee selects). */
    withGroups(ids) {
        return this.doc && this.diagram ? expandGroups(this.doc, this.diagramId, ids) : [...ids];
    }

    setSelection(ids, { silent = false } = {}) {
        const index = createIndex(this.doc || { model: { elements: [], relations: [] }, diagrams: [] });
        const next = [...new Set(ids || [])].filter((id) => (index.elements.has(id) || index.relations.has(id)) && this.selectable(id));
        const same = next.length === this.selection.length && next.every((id, i) => id === this.selection[i]);
        this.selection = next;
        this.host.render();
        if (!same && !silent) this.host._emit('onSelect', [...next]);
        return !same;
    }

    /** Drop ids that no longer exist (after undo, delete or a document swap). */
    prune() {
        if (!this.selection.length) return;
        const index = createIndex(this.doc || { model: { elements: [], relations: [] }, diagrams: [] });
        const next = this.selection.filter((id) => (index.elements.has(id) || index.relations.has(id)) && this.selectable(id));
        if (next.length !== this.selection.length) {
            this.selection = next;
            this.host._emit('onSelect', [...next]);
        }
    }

    selectAll() {
        return this.setSelection([...this.index().values()].filter((info) => !info.locked).map((info) => info.id));
    }

    setTool(tool, { silent = false } = {}) {
        this.tool = tool && tool.type ? { ...tool } : { type: 'select' };
        this.gesture = null;
        this.host.canvas.style.cursor = this.tool.type === 'select' ? 'default' : 'crosshair';
        this.host.render();
        if (!silent) this.host._emit('onToolChange', { ...this.tool });
    }

    /* ── picking ── */

    pick(p) {
        const plan = this.host._ensurePlan();
        if (!plan) return null;
        const tolerance = 6 / this.host._view.scale;
        for (let i = plan.hits.length - 1; i >= 0; i -= 1) {
            const h = plan.hits[i];
            if (h.locked) continue;          // on a locked layer: the pointer goes through it
            if (onHit(h, p, tolerance)) return h;
        }
        return null;
    }

    /** Sequence: the lifeline whose head or dashed tail is under the point. Timing: the row. Communication: the node. */
    lifelineAt(p) {
        const layout = this.host._ensureLayout();
        if (!layout) return null;
        if (layout.sequence) {
            const reach = LIFELINE_REACH_PX / this.host._view.scale;
            let best = null;
            for (const l of layout.sequence.lifelines) {
                const inHead = rectContains(l.headRect, p);
                const onTail = Math.abs(p.x - l.cx) <= reach && p.y >= l.tailTop - reach && p.y <= l.tailBottom + reach;
                if (!inHead && !onTail) continue;
                const d = Math.abs(p.x - l.cx);
                if (!best || d < best.d) best = { id: l.id, x: l.cx, d };
            }
            return best;
        }
        if (layout.timing) {
            const row = layout.timing.rows.find((r) => rectContains(r.rect, p));
            return row ? { id: row.id, x: p.x } : null;
        }
        const hit = this.pick(p);
        if (hit && hit.elementKind === 'lifeline') {
            const c = rectCenter(hit);
            return { id: hit.id, x: c.x, y: c.y };
        }
        return null;
    }

    /** Sequence: the timeline item a new item dropped at height y should precede (null = append). */
    timelineBefore(y, excludeId = null) {
        const items = [...this.index().values()].filter((i) => i.type === 'seqItem' && i.id !== excludeId).sort((a, b) => a.y - b.y);
        const next = items.find((i) => i.y > y);
        return next ? next.id : null;
    }

    timeAt(x) {
        const timing = this.host._ensureLayout()?.timing;
        const axis = { start: 0, end: 10, step: 1, ...(this.diagram?.timeAxis || {}) };
        if (!timing || !timing.plot.w) return axis.start;
        const ppu = timing.plot.w / (axis.end - axis.start);
        const q = axis.step / 4;
        const t = axis.start + (x - timing.plot.x) / ppu;
        return Math.min(axis.end, Math.max(axis.start, Math.round(t / q) * q));
    }

    isResizable(info) {
        // a row of a Gantt chart: only a plain task has a length of its own to change
        if (info?.type === 'node' && info.node.gantt) return info.node.gantt.kind === 'task';
        if (info?.type === 'node' && (info.node.part || info.node.spec.fixedSize)) return false;      // (a dot where wires join)
        return info?.type === 'node' && (info.node.content.kind !== 'symbol' || info.node.shape === 'bar');
    }

    resizeHandles(rect) {
        const { x, y, w, h } = rect;
        const at = { nw: [x, y], n: [x + w / 2, y], ne: [x + w, y], e: [x + w, y + h / 2], se: [x + w, y + h], s: [x + w / 2, y + h], sw: [x, y + h], w: [x, y + h / 2] };
        return RESIZE_HANDLES.map((name) => ({ kind: 'resize', name, x: at[name][0], y: at[name][1] }));
    }

    edgeHandles(edge) {
        if (edge.sourceNode && edge.sourceNode === edge.targetNode) return [];
        const path = edge.points;
        // what is edited is the route: the ends and the bends (for a curve these are not the points of its path)
        const pts = edge.route || path;
        // the two ends: drag along the outline to fix the connection point, onto another node to reconnect
        const out = [{ kind: 'end', end: 'source', x: path[0].x, y: path[0].y }];
        if (edge.targetNode?.id) out.push({ kind: 'end', end: 'target', x: path[path.length - 1].x, y: path[path.length - 1].y });
        if (edge.arranged) return out;          // a line of a chart: its ends can be led elsewhere, its way is the chart's
        for (let i = 1; i < pts.length - 1; i += 1) out.push({ kind: 'waypoint', index: i - 1, x: pts[i].x, y: pts[i].y });
        for (let i = 0; i < pts.length - 1; i += 1) {
            // a new bend is picked up in the middle of a span: on the curve itself when the edge is curved
            const mid = edge.mids?.[i] || { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
            out.push({ kind: 'midpoint', segment: i, x: mid.x, y: mid.y });
        }
        return out;
    }

    /** Handles of the single selected item. */
    handles() {
        if (this.selection.length !== 1 || !this.host.isEditable()) return [];
        const info = this.info(this.selection[0]);
        if (!info) return [];
        if (this.isResizable(info)) return this.resizeHandles(info.node.rect).map((h) => ({ ...h, id: info.id }));
        if (info.type === 'edge') return this.edgeHandles(info.edge).map((h) => ({ ...h, id: info.id }));
        return [];
    }

    handleAt(p) {
        const half = this.handleSize() * 0.75;
        // waypoints win over midpoints when they overlap
        const list = this.handles().sort((a, b) => (a.kind === 'midpoint') - (b.kind === 'midpoint'));
        return list.find((h) => Math.abs(p.x - h.x) <= half && Math.abs(p.y - h.y) <= half) || null;
    }

    cursorAt(p) {
        if (!this.host.isEditable()) return 'default';
        if (this.tool.type !== 'select') return 'crosshair';
        const handle = this.handleAt(p);
        if (handle) return handle.kind === 'resize' ? RESIZE_CURSOR[handle.name] : handle.kind === 'end' ? 'crosshair' : 'move';
        const hit = this.pick(p);
        if (hit?.part === 'classBox' || ((!hit || hit.kind === 'edge') && this.labelAt(p))) return 'move';
        const info = hit ? this.info(hit.id) : null;
        if (!info) return 'default';
        if (info.type === 'lifeline') return this.host._ensureLayout()?.sequence ? 'ew-resize' : 'pointer';
        if (info.type === 'seqItem') return 'ns-resize';
        if (info.type === 'timingMessage') return 'ew-resize';
        return MOVABLE.has(info.type) ? 'move' : 'pointer';
    }

    /* ── change protocol ── */

    /**
     * Run one atomic edit; an EditError rolls it back and is reported instead of thrown.
     * `fn` returns the ids it touched, or null when it turned out to change nothing (the edit is then dropped).
     */
    transaction(type, fn) {
        this.host._emit('onBeforeChange', type);
        try {
            const result = fn();
            if (result === null) {
                this.host._emit('onChange', this.doc, { type: 'cancel' });
                this.host.invalidate();
                return false;
            }
            const ids = result || [];
            this.host.invalidate();
            this.host._emit('onChange', this.doc, { type, ids });
            return true;
        } catch (error) {
            this.host._emit('onChange', this.doc, { type: 'cancel' });
            this.host.invalidate();
            if (!(error instanceof EditError)) throw error;
            this.host._emit('onReject', { code: error.code, message: error.message });
            return false;
        }
    }

    begin(g, type) {
        if (g.began) return;
        g.began = true;
        g.changeType = type;
        this.host._emit('onBeforeChange', type);
    }

    /* ── pointer ── */

    pointerDown(e) {
        const host = this.host;
        this.pendingClear = false;
        if (!host.isEditable() || e.button !== 0) return false;
        if (!host._ensureLayout()) return false;
        const p = host._toWorld(e.offsetX, e.offsetY);
        this._down = { x: e.offsetX, y: e.offsetY };
        const tool = this.tool;

        if (tool.type === 'add') {
            this.place(tool, p);
            this.gesture = { type: 'noop' };
            return true;
        }
        if (tool.type === 'connect') {
            const hit = this.endAt(p, tool.kind);
            if (!hit || hit.kind !== 'node') return false;
            const info = this.info(hit.id);
            const from = hit.pin ? info.node.pins[hit.pin] : info?.bounds ? rectCenter(info.bounds) : p;
            this.gesture = { type: 'connect', kind: tool.kind, source: hit.id, sourcePin: hit.pin, from, to: p, target: null, ok: false };
            return true;
        }
        if (tool.type === 'message') {
            const source = this.lifelineAt(p);
            if (!source && tool.messageKind !== 'found') return false;
            const from = { x: source ? source.x : p.x, y: source?.y ?? p.y };
            this.gesture = { type: 'message', messageKind: tool.messageKind, source: source?.id ?? null, from, to: p, target: null, ok: false };
            return true;
        }

        const handle = this.handleAt(p);
        if (handle) {
            this.gesture = this.handleGesture(handle, p);
            return true;
        }
        const hit = this.pick(p);
        // a label of an edge, or the class box of an association: select the edge and drag that piece
        const label = hit?.part === 'classBox' ? { id: hit.id, key: 'classBox' } : (!hit || hit.kind === 'edge') ? this.labelAt(p) : null;
        if (label && !(e.shiftKey || e.ctrlKey || e.metaKey)) {
            if (!this.selection.includes(label.id)) this.setSelection([label.id]);
            const offset = (this.diagram.edges || []).find((v) => v.ref === label.id)?.labels?.[label.key];
            this.gesture = { type: 'label', id: label.id, key: label.key, start: p, origin: { dx: offset?.dx ?? 0, dy: offset?.dy ?? 0 } };
            return true;
        }
        if (!hit) {
            if (e.shiftKey) {
                this.gesture = { type: 'marquee', start: p, end: p };
                return true;
            }
            this.pendingClear = true;
            return false;
        }
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
            // add or take away the item — with the group it is in
            const unit = this.withGroups([hit.id]);
            this.setSelection(this.selection.includes(hit.id) ? this.selection.filter((id) => !unit.includes(id)) : [...this.selection, ...unit]);
            this.gesture = { type: 'noop' };
            return true;
        }
        // a press on one of several selected items may start a drag of them all; released without moving,
        // it selects just that item (so the second click on a group picks one of its nodes)
        const among = this.selection.length > 1 && this.selection.includes(hit.id);
        if (!this.selection.includes(hit.id)) this.setSelection(this.withGroups([hit.id]));
        this.gesture = this.moveGesture(hit.id, p) || { type: 'noop' };
        if (among) { this.gesture.collapseTo = hit.id; if (this.gesture.type === 'noop') this.gesture.type = 'press'; }
        return true;
    }

    moveGesture(id, p) {
        const info = this.info(id);
        if (!info) return null;
        if (info.type === 'node' && info.node.gantt) {
            // rows of a Gantt chart move in time, by whole days
            const ids = this.selection.filter((s) => this.info(s)?.node?.gantt);
            return { type: 'gantt', id, ids, start: p, applied: 0 };
        }
        if (info.type === 'node' && info.node.part) {
            // an item of a chart: where the pointer leads is asked of the chart as it was when the drag began, so the
            // answer does not change under the pointer when the items make room
            const chart = this.host._ensureLayout().chart;
            // (a series is in many places at once: what counts is the one it is held at, not the middle of all of them)
            const from = info.node.kind === 'series' ? p : rectCenter(info.node.rect);
            const home = JSON.stringify(chart.place(from, { kind: info.node.kind, id }));
            return { type: 'arrange', id, kind: info.node.kind, chart, from, start: p, home, at: home, outline: info.polygon || rectPoints(info.node.rect), by: { dx: 0, dy: 0 } };
        }
        if (info.type === 'node') {
            const ids = this.selection.filter((s) => this.info(s)?.type === 'node' && !this.info(s).node.part);
            const view = info.node.view;
            // alignment guides: the box around what moves, against every node that stays (and does not hold it)
            const moving = descendantsOf(this.doc, ids);
            for (const s of ids) for (let owner = containerOf(this.doc, s); owner && !moving.has(owner); owner = containerOf(this.doc, owner)) moving.add(owner);
            const box0 = unionRects(ids.map((s) => this.info(s).node.rect));
            const others = this.host._ensureLayout().nodes.filter((n) => !moving.has(n.id)).map((n) => n.rect);
            return { type: 'move', ids, start: p, origin: { x: view.x, y: view.y }, applied: { dx: 0, dy: 0 }, box0, others, guides: [] };
        }
        if (info.type === 'lifeline' && this.host._ensureLayout()?.sequence) {
            const l = info.lifeline;
            return { type: 'lifeline', id, start: p, originX: l.cx - l.w / 2 };
        }
        if (info.type === 'seqItem') return { type: 'reorder', id, start: p };
        if (info.type === 'timingMessage') return { type: 'time', id, start: p };
        return null;
    }

    handleGesture(handle, p) {
        const info = this.info(handle.id);
        if (handle.kind === 'end') {
            const node = handle.end === 'source' ? info.edge.sourceNode : info.edge.targetNode;
            return { type: 'end', id: handle.id, end: handle.end, nodeId: node.id, start: p, to: p, target: null, ok: false };
        }
        if (handle.kind === 'resize' && info.node.gantt) {
            const edge = handle.name.includes('w') ? 'start' : handle.name.includes('e') ? 'end' : null;
            return edge ? { type: 'ganttResize', id: handle.id, edge, start: p, applied: 0 } : { type: 'noop' };
        }
        if (handle.kind === 'resize') {
            const node = info.node;
            let min = { w: 5, h: 5 };
            if (node.content.kind === 'custom') {
                min = { w: 8, h: 8 };            // a custom shape scales freely
            } else if (node.shape !== 'bar') {
                const natural = layoutNodeContent(node.element, node.spec, {
                    notation: this.host.options.notation, style: node.style, measurer: this.host._measurer, view: node.view,
                    forcedW: 0, forcedH: 0, diagramType: this.diagram.type,
                });
                min = { w: natural.w, h: natural.h };
            }
            return { type: 'resize', id: handle.id, name: handle.name, start: p, rect0: { ...node.rect }, min };
        }
        // edge path: once a path is edited by hand its bends become explicit waypoints
        const waypoints = (info.edge.route || info.edge.points).slice(1, -1).map((q) => ({ x: q.x, y: q.y }));
        let index = handle.index;
        if (handle.kind === 'midpoint') {
            waypoints.splice(handle.segment, 0, { x: p.x, y: p.y });
            index = handle.segment;
        }
        return { type: 'waypoint', id: handle.id, index, waypoints, start: p };
    }

    pointerMove(e) {
        const g = this.gesture;
        if (!g || g.type === 'noop' || g.type === 'press') return;
        const host = this.host;
        const p = host._toWorld(e.offsetX, e.offsetY);
        const grid = this.grid();
        const dragged = Math.hypot(e.offsetX - this._down.x, e.offsetY - this._down.y) >= DRAG_THRESHOLD_PX;

        if (g.type === 'marquee') { g.end = p; host.render(); return; }
        if (g.type === 'connect') {
            g.to = p;
            const hit = this.endAt(p, g.kind);
            g.target = hit ? hit.id : null;
            g.targetPin = hit?.pin;
            if (g.targetPin) g.to = this.info(hit.id).node.pins[g.targetPin];
            g.ok = !!hit && canConnect(this.doc, this.diagramId, g.kind, g.source, hit.id, { rules: host.options.rules, pins: g }).ok;
            host.render();
            return;
        }
        if (g.type === 'message') {
            g.to = p;
            const target = this.lifelineAt(p);
            g.target = target ? target.id : null;
            g.ok = this.messageEndsOk(g);
            host.render();
            return;
        }
        if (!g.began && !dragged) return;

        if (g.type === 'move') {
            const pulled = this.guideSnap(g, snap(g.origin.x + (p.x - g.start.x), grid) - g.origin.x, snap(g.origin.y + (p.y - g.start.y), grid) - g.origin.y);
            const { tx, ty } = pulled;
            const dx = tx - g.applied.dx, dy = ty - g.applied.dy;
            g.guides = pulled.guides;
            if (!dx && !dy) { host.render(); return; }
            this.begin(g, 'move');
            moveNodes(this.doc, this.diagramId, g.ids, dx, dy);
            g.applied = { dx: tx, dy: ty };
            host.invalidate();
            g.dropTarget = this.containerFor(g.ids[0], descendantsOf(this.doc, g.ids))?.id ?? null;
        } else if (g.type === 'resize') {
            const r = g.rect0;
            let left = r.x, top = r.y, right = r.x + r.w, bottom = r.y + r.h;
            const dx = p.x - g.start.x, dy = p.y - g.start.y;
            if (g.name.includes('w')) left = Math.min(snap(r.x + dx, grid), right - g.min.w);
            if (g.name.includes('e')) right = Math.max(snap(r.x + r.w + dx, grid), left + g.min.w);
            if (g.name.includes('n')) top = Math.min(snap(r.y + dy, grid), bottom - g.min.h);
            if (g.name.includes('s')) bottom = Math.max(snap(r.y + r.h + dy, grid), top + g.min.h);
            this.begin(g, 'resize');
            setNodeRect(this.doc, this.diagramId, g.id, { x: left, y: top, w: right - left, h: bottom - top });
            host.invalidate();
        } else if (g.type === 'waypoint') {
            this.begin(g, 'route');
            g.waypoints[g.index] = { x: snap(p.x, grid), y: snap(p.y, grid) };
            setWaypoints(this.doc, this.diagramId, g.id, g.waypoints);
            host.invalidate();
        } else if (g.type === 'lifeline') {
            if (!g.began) {
                this.begin(g, 'move');
                this.pinLifelines();
            }
            setLifelineX(this.doc, this.diagramId, { [g.id]: snap(g.originX + (p.x - g.start.x), grid) });
            host.invalidate();
        } else if (g.type === 'gantt' || g.type === 'ganttResize') {
            const dayWidth = host._ensureLayout()?.gantt?.axis.dayWidth;
            if (!dayWidth) return;
            const days = Math.round((p.x - g.start.x) / dayWidth);
            if (days === g.applied) return;
            this.begin(g, g.type === 'gantt' ? 'move' : 'resize');
            const changed = g.type === 'gantt' ? shiftTasks(this.doc, this.diagramId, g.ids, days - g.applied).length : resizeTask(this.doc, g.id, g.edge, days - g.applied);
            g.applied = days;
            if (changed) host.invalidate();
        } else if (g.type === 'arrange') {
            g.by = { dx: p.x - g.start.x, dy: p.y - g.start.y };
            const at = g.chart.place({ x: g.from.x + g.by.dx, y: g.from.y + g.by.dy }, { kind: g.kind, id: g.id });
            const key = JSON.stringify(at);
            if (key === g.at) { host.render(); return; }
            g.at = key;
            g.dropTarget = at.container ?? at.parent ?? null;
            this.begin(g, 'arrange');
            // each place is taken from where the drag began: what a place on the way took away (the line to a parent, a
            // set of an overlap) is there again, and back where it began everything is as it was. (The items the chart
            // knows are the ones from before the drag: they are never changed.)
            this.restore(g.before ||= JSON.stringify(this.doc));
            try {
                if (key !== g.home) placeItem(this.doc, this.diagramId, g.id, at, this.tables);
            } catch (error) {
                if (!(error instanceof EditError)) throw error;
                this.restore(g.before);          // not a place for it: it stays where it is
            }
            host.invalidate();
        } else if (g.type === 'reorder') {
            this.begin(g, 'reorder');
            if (moveTimelineItem(this.doc, this.diagramId, g.id, this.timelineBefore(p.y, g.id))) host.invalidate();
        } else if (g.type === 'time') {
            this.begin(g, 'move');
            if (updateItem(this.doc, g.id, { time: this.timeAt(p.x) })) host.invalidate();
        } else if (g.type === 'label') {
            this.begin(g, 'label');
            const offset = { dx: g.origin.dx + (p.x - g.start.x), dy: g.origin.dy + (p.y - g.start.y) };
            if (setLabelOffset(this.doc, this.diagramId, g.id, g.key, offset)) host.invalidate();
        } else if (g.type === 'end') {
            g.to = p;
            const node = this.info(g.nodeId)?.node;
            if (!node) return;
            const { kind } = this.info(g.id).edge;
            // far from its own node and over another one (or on a terminal of one): the end is looking for a new node
            const reach = RECONNECT_REACH_PX / host._view.scale;
            const hit = rectContains(expandRect(node.anchorRect || node.rect, reach), p) ? this.terminalAt(p, kind) : this.endAt(p, kind);
            const over = hit && hit.kind === 'node' && this.info(hit.id)?.type === 'node' && !descendantsOf(this.doc, [hit.id]).has(g.nodeId) ? hit.id : null;
            if (over && over !== g.nodeId) {
                const relation = this.info(g.id).edge.relation;
                g.target = over;
                g.pin = hit.pin;
                if (g.pin) g.to = this.info(over).node.pins[g.pin];
                const { source, target, sourcePin, targetPin } = { ...relation, [g.end]: over, [`${g.end}Pin`]: g.pin };
                g.ok = canConnect(this.doc, this.diagramId, relation.kind, source, target, { rules: host.options.rules, except: g.id, pins: { sourcePin, targetPin } }).ok;
                host.render();
                return;
            }
            g.target = null;
            if (this.info(g.id).edge.arranged) { host.render(); return; }
            this.begin(g, 'route');
            const anchor = { ...this.anchorFor(node, p), pin: this.terminalAt(p, kind, g.nodeId)?.pin };
            if (setAnchor(this.doc, this.diagramId, g.id, g.end, anchor, this.tables)) host.invalidate(); else host.render();
        }
    }

    pointerUp(e) {
        const g = this.gesture;
        this.gesture = null;
        if (!g || g.type === 'noop') { this.host.render(); return; }
        const host = this.host;
        const p = host._toWorld(e.offsetX, e.offsetY);
        if (g.collapseTo && !g.began) { this.setSelection([g.collapseTo]); return; }
        if (g.type === 'press') { host.render(); return; }

        if (g.type === 'marquee') {
            const box = boundsOfPoints([g.start, g.end]);
            const inside = (q) => rectContains(box, q);
            const ids = [];
            for (const info of this.index().values()) {
                if (info.locked) continue;
                if (info.bounds) {
                    const b = info.bounds;
                    if (inside({ x: b.x, y: b.y }) && inside({ x: b.x + b.w, y: b.y + b.h })) ids.push(info.id);
                } else if (info.points?.every(inside)) ids.push(info.id);
            }
            this.setSelection(this.withGroups([...new Set([...this.selection, ...ids])]));
            return;
        }
        if (g.type === 'connect') {
            if (!g.target) { host.render(); return; }
            let created = null;
            const ok = this.transaction('connect', () => {
                const layer = this.landingLayer();
                const props = { sourcePin: g.sourcePin || undefined, targetPin: g.targetPin || undefined };
                created = addRelation(this.doc, this.diagramId, g.kind, g.source, g.target, { ...this.tables, props });
                if (layer) setLayer(this.doc, this.diagramId, created.created, layer.id);
                return created.created;
            });
            if (ok) this.afterCreate(created.id);
            return;
        }
        if (g.type === 'message') {
            const target = this.lifelineAt(p);
            g.target = target ? target.id : null;
            if (!this.messageEndsOk(g)) { host.render(); return; }
            let created = null;
            const layout = host._ensureLayout();
            // a sequence message sits at the height where the drag started (the rubber band is drawn there)
            const extra = layout.sequence ? { before: this.timelineBefore(g.from.y) } : layout.timing ? { time: this.timeAt(p.x) } : {};
            const ok = this.transaction('add', () => {
                created = addMessage(this.doc, this.diagramId, { ...this.tables, source: g.source, target: g.target, messageKind: g.messageKind, ...extra });
                return created.created;
            });
            if (ok) this.afterCreate(created.id);
            return;
        }
        if (g.type === 'end' && g.target) {
            // dropped on another node: reconnect (the rules decide, as for a new relation)
            if (!g.began) this.begin(g, 'connect');
            try {
                reconnectRelation(this.doc, this.diagramId, g.id, g.end, g.target, { rules: host.options.rules, pin: g.pin });
            } catch (error) {
                host._emit('onChange', this.doc, { type: 'cancel' });
                host.invalidate();
                if (!(error instanceof EditError)) throw error;
                host._emit('onReject', { code: error.code, message: error.message });
                return;
            }
            host.invalidate();
            host._emit('onChange', this.doc, { type: 'connect', ids: [g.id] });
            return;
        }
        if (!g.began) { host.render(); return; }
        let ids = [g.id];
        if (g.type === 'gantt') ids = g.ids;
        if (g.type === 'move') {
            ids = g.ids;
            this.updateContainment(g.ids);
        }
        host.invalidate();
        host._emit('onChange', this.doc, { type: g.changeType, ids });
    }

    /** Give the document a content it had before. It stays the same object, which others hold on to. */
    restore(before) {
        for (const key of Object.keys(this.doc)) delete this.doc[key];
        Object.assign(this.doc, JSON.parse(before));
    }

    /** Escape while dragging: give the document back as it was. */
    cancelGesture() {
        const g = this.gesture;
        this.gesture = null;
        if (g?.began) this.host._emit('onChange', this.doc, { type: 'cancel' });
        this.host.render();
        return !!g;
    }

    doubleClick(e) {
        if (!this.host.isEditable()) return false;
        const p = this.host._toWorld(e.offsetX, e.offsetY);
        const handle = this.handleAt(p);
        if (handle?.kind === 'waypoint') {
            const info = this.info(handle.id);
            const waypoints = (info.edge.route || info.edge.points).slice(1, -1).filter((_, i) => i !== handle.index);
            this.transaction('route', () => { setWaypoints(this.doc, this.diagramId, handle.id, waypoints); return [handle.id]; });
            return true;
        }
        if (handle?.kind === 'end') {
            // double-click an end: give its connection point back to the router
            this.transaction('route', () => (setAnchor(this.doc, this.diagramId, handle.id, handle.end, null) ? [handle.id] : null));
            return true;
        }
        const hit = this.pick(p);
        const label = (!hit || hit.kind === 'edge') ? this.labelAt(p) : null;
        if (label) {
            this.setSelection([label.id]);
            this.host.activate(label.id);
            return true;
        }
        if (!hit) return false;
        this.setSelection([hit.id]);
        this.host.activate(hit.id);
        return true;
    }

    messageEndsOk(g) {
        if (g.source === null) return g.messageKind === 'found' && g.target !== null;
        if (g.target === null) return g.messageKind === 'lost';
        if (g.messageKind === 'lost' || g.messageKind === 'found') return false;
        // timing rows carry state lines: a message runs between two different lifelines
        if (this.host._ensureLayout()?.timing && g.source === g.target) return false;
        return true;
    }

    /* ── edges as items: labels, ends ── */

    /** The label of an edge under a point: { id, key } (the keys are edit.js EDGE_LABEL_KEYS). */
    labelAt(p) {
        const layout = this.host._ensureLayout();
        if (!layout) return null;
        const pad = LABEL_PAD_PX / this.host._view.scale;
        for (let i = layout.edges.length - 1; i >= 0; i -= 1) {
            const edge = layout.edges[i];
            if (edge.locked) continue;
            for (const l of edge.labels) if (rectContains(expandRect(l.bounds, pad), p)) return { id: edge.id, key: l.key };
        }
        return null;
    }

    /**
     * The terminal nearest to a point, for a relation that is joined to pins: { kind: 'node', id, pin }. Of one part, or
     * — with none given — of any part within reach. null for parts that let it choose none (the gates of a logic circuit).
     */
    terminalAt(p, kind, id = null) {
        if (!this.host.options.rules?.relationEnds?.[kind]?.pins) return null;
        let near = null;
        let least = id ? Infinity : TERMINAL_REACH_PX / this.host._view.scale;
        for (const info of id ? [this.info(id)] : this.index().values()) {
            if (!info?.node?.content.terminals || info.node.locked) continue;
            for (const [pin, at] of Object.entries(info.node.pins)) {
                const away = Math.hypot(at.x - p.x, at.y - p.y);
                if (away < least) { least = away; near = { kind: 'node', id: info.id, pin }; }
            }
        }
        return near;
    }

    /** What a relation of a kind would be joined to at a point. A terminal goes first: it is on the edge of its part, under the wires that end there. */
    endAt(p, kind) {
        const hit = this.terminalAt(p, kind) || this.pick(p);
        return hit && { kind: hit.kind, id: hit.id, pin: hit.pin ?? this.terminalAt(p, kind, hit.id)?.pin ?? null };
    }

    /** The side of a node's outline nearest to a point and how far along it (0…1), on the grid. */
    anchorFor(node, p) {
        const r = node.anchorRect || node.rect;
        const grid = this.grid();
        const x = Math.min(r.x + r.w, Math.max(r.x, snap(p.x, grid)));
        const y = Math.min(r.y + r.h, Math.max(r.y, snap(p.y, grid)));
        const tx = r.w ? (x - r.x) / r.w : 0.5;
        const ty = r.h ? (y - r.y) / r.h : 0.5;
        const sides = [
            { side: 'top', d: Math.hypot(p.x - x, p.y - r.y), t: tx },
            { side: 'bottom', d: Math.hypot(p.x - x, p.y - (r.y + r.h)), t: tx },
            { side: 'left', d: Math.hypot(p.x - r.x, p.y - y), t: ty },
            { side: 'right', d: Math.hypot(p.x - (r.x + r.w), p.y - y), t: ty },
        ].sort((a, b) => a.d - b.d);
        return { side: sides[0].side, t: sides[0].t };
    }

    /**
     * Alignment guides for a move by (tx, ty): the lines where an edge or the centre line of what moves meets one
     * of a node that stays. One snapping rule at a time, so a drop is predictable: with grid snapping on, the grid
     * decides where the node lands and a guide merely shows an alignment the grid position happens to give; with
     * grid snapping off, a node that comes within reach of such a line is pulled onto it.
     * @returns {{ tx: number, ty: number, guides: { x1, y1, x2, y2 }[] }}
     */
    guideSnap(g, tx, ty) {
        if (!g.box0 || !g.others.length) return { tx, ty, guides: [] };
        const reach = this.grid() > 0 ? 0.5 : GUIDE_REACH_PX / this.host._view.scale;
        const nearest = (pos, size, delta) => {
            const mine = [g.box0[pos] + delta, g.box0[pos] + delta + g.box0[size] / 2, g.box0[pos] + delta + g.box0[size]];
            let best = null;
            for (const r of g.others) {
                for (const b of [r[pos], r[pos] + r[size] / 2, r[pos] + r[size]]) {
                    for (const a of mine) {
                        const d = b - a;
                        if (Math.abs(d) <= reach && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: b, rect: r };
                    }
                }
            }
            return best;
        };
        const bx = nearest('x', 'w', tx);
        const by = nearest('y', 'h', ty);
        const out = { tx: bx ? Math.round(tx + bx.d) : tx, ty: by ? Math.round(ty + by.d) : ty, guides: [] };
        const box = { x: g.box0.x + out.tx, y: g.box0.y + out.ty, w: g.box0.w, h: g.box0.h };
        if (bx) out.guides.push({ x1: bx.at, x2: bx.at, y1: Math.min(box.y, bx.rect.y), y2: Math.max(box.y + box.h, bx.rect.y + bx.rect.h) });
        if (by) out.guides.push({ y1: by.at, y2: by.at, x1: Math.min(box.x, by.rect.x), x2: Math.max(box.x + box.w, by.rect.x + by.rect.w) });
        return out;
    }

    /* ── clipboard ── */

    /** Copy the selected nodes (with what is nested in them and the relations between them). Works on read-only diagrams too. */
    copy() {
        if (!this.doc || !this.diagram) return null;
        const clip = copyItems(this.doc, this.diagramId, this.selection);
        if (!clip) return null;
        this.clipboard = clip;
        this.pasteCount = 0;
        try { this.host.options.clipboard?.write?.(clip); } catch { /* the copy still works inside this component */ }
        this.host._emit('onCopy', clip);
        return clip;
    }

    cut() {
        if (!this.host.isEditable()) return null;
        const clip = this.copy();
        if (clip) this.deleteSelection();
        return clip;
    }

    /** Paste a clipboard (default: the last copy) one step down and right of where it was taken, and select it. */
    paste(clip = this.clipboard) {
        if (!clip || !this.host.isEditable()) return null;
        if (clip !== this.clipboard) { this.clipboard = clip; this.pasteCount = 0; }
        const step = (this.grid() || 10) * 2 * (this.pasteCount + 1);
        let pasted = null;
        const ok = this.transaction('paste', () => {
            const layer = this.landingLayer();
            pasted = pasteItems(this.doc, this.diagramId, clip, { rules: this.host.options.rules, dx: step, dy: step });
            if (layer) setLayer(this.doc, this.diagramId, pasted.ids, layer.id);
            return pasted.ids;
        });
        if (!ok) return null;
        this.pasteCount += 1;
        if (this.updateContainment(pasted.roots)) {
            this.host.invalidate();
            this.host._emit('onChange', this.doc, { type: 'nest', ids: pasted.roots, amend: true });
        }
        this.setSelection(pasted.elements);
        return pasted;
    }

    /** Copy and paste in one step, leaving the clipboard as it was. */
    duplicate() {
        if (!this.host.isEditable() || !this.diagram) return null;
        const clip = copyItems(this.doc, this.diagramId, this.selection);
        if (!clip) return null;
        const saved = [this.clipboard, this.pasteCount];
        this.clipboard = clip;
        this.pasteCount = 0;
        const pasted = this.paste(clip);
        [this.clipboard, this.pasteCount] = saved;
        return pasted;
    }

    /* ── arranging ── */

    /**
     * Align ('left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') or distribute ('horizontal' | 'vertical')
     * the selected nodes. @returns {string[]|null} the ids that moved; null when too few nodes are selected
     */
    arrange(how) {
        if (!this.host.isEditable()) return null;
        const ids = this.selection.filter((id) => this.info(id)?.type === 'node' && !this.info(id).node.part);
        const spread = how === 'horizontal' || how === 'vertical';
        if (ids.length < (spread ? 3 : 2)) return null;
        const rects = new Map(ids.map((id) => [id, this.info(id).node.rect]));
        let moved = [];
        this.transaction('arrange', () => {
            moved = spread ? distributeNodes(this.doc, this.diagramId, ids, how, rects) : alignNodes(this.doc, this.diagramId, ids, how, rects);
            return moved.length ? moved : null;
        });
        return moved;
    }

    selectedEdges() { return this.selection.filter((id) => this.info(id)?.type === 'edge'); }

    selectedNodes() { return this.selection.filter((id) => this.info(id)?.type === 'node'); }

    /* ── groups, layers, drawing order ── */

    /** Make one group of the selected nodes. @returns {string|null} the id of the group */
    group() {
        const ids = this.selectedNodes();
        if (!this.host.isEditable() || !ids.length) return null;
        let made = null;
        const ok = this.transaction('group', () => { made = groupNodes(this.doc, this.diagramId, ids); return ids; });
        if (ok) this.setSelection(this.withGroups(ids));
        return ok ? made.id : null;
    }

    /** Take apart the groups the selected nodes are in. @returns {string[]|null} the ids of the groups that are gone */
    ungroup() {
        const ids = this.selectedNodes();
        if (!this.host.isEditable() || !ids.length) return null;
        let gone = [];
        this.transaction('group', () => { gone = ungroupNodes(this.doc, this.diagramId, ids); return gone.length ? ids : null; });
        this.host.render();
        return gone;
    }

    /** 'front' | 'forward' | 'backward' | 'back' for the selected nodes and edges. @returns {string[]|null} what moved */
    reorder(how) {
        if (!this.host.isEditable() || !this.selection.length) return null;
        // the order of the items of a chart is part of what it says, not of how it is painted
        const ids = this.selection.filter((id) => !this.info(id)?.node?.part);
        let moved = [];
        this.transaction('order', () => { moved = reorderItems(this.doc, this.diagramId, ids, how); return moved.length ? moved : null; });
        return moved;
    }

    /**
     * The layer new items go on: the one in use (options.activeLayer), else the bottom one; null when the diagram has
     * no layers. Nothing can be added to a layer that is hidden or locked.
     */
    landingLayer() {
        const layers = this.diagram?.layers || [];
        if (!layers.length) return null;
        const layer = layers.find((l) => l.id === this.host.options.activeLayer) || layers[0];
        if (layer.visible === false || layer.locked === true) throw new EditError('layer', `layer "${layer.name || layer.id}" is hidden or locked`);
        return layer;
    }

    /** Put the selected nodes and edges on a layer. @returns {string[]|null} what changed layer */
    moveToLayer(layerId) {
        if (!this.host.isEditable() || !this.selection.length) return null;
        let changed = [];
        this.transaction('layer', () => { changed = setLayer(this.doc, this.diagramId, this.selection, layerId); return changed.length ? changed : null; });
        this.prune();
        return changed;
    }

    /** Turn the selected relations around. */
    reverseEdges() {
        const ids = this.selectedEdges();
        if (!this.host.isEditable() || !ids.length) return false;
        return this.transaction('reverse', () => {
            for (const id of ids) reverseRelation(this.doc, this.diagramId, id, { rules: this.host.options.rules });
            return ids;
        });
    }

    /** Give the selected edges back to the automatic layout (bends, fixed ends, moved labels). */
    resetEdges() {
        const ids = this.selectedEdges();
        if (!this.host.isEditable() || !ids.length) return false;
        return this.transaction('route', () => {
            const changed = ids.filter((id) => resetEdge(this.doc, this.diagramId, id));
            return changed.length ? changed : null;
        });
    }

    /* ── creating ── */

    pinLifelines() {
        const seq = this.host._ensureLayout()?.sequence;
        if (!seq) return;
        setLifelineX(this.doc, this.diagramId, Object.fromEntries(seq.lifelines.map((l) => [l.id, l.cx - l.w / 2])));
    }

    place(tool, p) {
        const layout = this.host._ensureLayout();
        const { kind, placement } = tool;
        let created = null;
        const ok = this.transaction('add', () => {
            const opts = { ...this.tables, x: p.x, y: p.y, grid: this.grid(), props: tool.props || null };
            const layer = placement === 'node' || placement === 'arranged' ? this.landingLayer() : null;
            // a custom shape brings its definition: the document keeps the definitions of the shapes it uses
            if (tool.define) opts.props = { ...(opts.props || {}), shape: defineShape(this.doc, tool.define) };
            if (placement === 'task') {
                // a row of a Gantt chart: it starts on the day under the pointer, above the row under the pointer
                opts.start = layout.gantt?.dateAt(p.x);
                opts.before = layout.gantt?.rowAt(p.y)?.id ?? null;
                opts.today = today();
            } else if (placement === 'arranged') {
                // an item of a chart: the place under the pointer, in the terms of the chart
                opts.at = layout.chart?.place(p, { kind, id: null }) || null;
            } else if (placement === 'lifeline') {
                this.pinLifelines();
            } else if (placement === 'timelineItem') {
                const lifelines = layout.sequence?.lifelines || [];
                const nearest = lifelines.slice().sort((a, b) => Math.abs(a.cx - p.x) - Math.abs(b.cx - p.x))[0];
                opts.covered = nearest ? [nearest.id] : [];
                opts.before = this.timelineBefore(p.y);
            } else if (placement === 'fragment') {
                const onAxis = [...this.index().values()].filter((i) => i.type === 'seqItem');
                const chosen = onAxis.filter((i) => this.selection.includes(i.id));
                const nearest = onAxis.slice().sort((a, b) => Math.abs(a.y - p.y) - Math.abs(b.y - p.y))[0];
                opts.messages = (chosen.length ? chosen : nearest ? [nearest] : []).map((i) => i.id);
            } else if (placement === 'span') {
                // an interval on a lifeline. Timing: from the clicked time on the clicked row. Sequence: between the
                // selected messages, or — with none selected — the two messages just above and below the click.
                const host = this.lifelineAt(p) || (layout.sequence?.lifelines || []).slice()
                    .sort((a, b) => Math.abs(a.cx - p.x) - Math.abs(b.cx - p.x)).map((l) => ({ id: l.id }))[0];
                opts.covered = host ? [host.id] : [];
                if (layout.timing) {
                    opts.time = this.timeAt(p.x);
                } else {
                    const messages = (layout.sequence?.messages || []).slice().sort((a, b) => a.y - b.y);
                    const chosen = messages.filter((m) => this.selection.includes(m.id));
                    const above = messages.filter((m) => m.y <= p.y).pop();
                    const below = messages.find((m) => m.y > p.y);
                    opts.messages = (chosen.length >= 2 ? chosen : [above, below].filter(Boolean)).map((m) => m.id);
                }
            }
            created = addElement(this.doc, this.diagramId, kind, opts);
            if (layer) setLayer(this.doc, this.diagramId, created.created, layer.id);
            return created.created;
        });
        if (!ok) return;
        if (placement === 'node' && this.updateContainment([created.id])) {
            this.host.invalidate();
            this.host._emit('onChange', this.doc, { type: 'nest', ids: [created.id], amend: true });
        }
        this.afterCreate(created.id);
    }

    /** Tab in a Gantt chart: the selected row goes under the task above it; with Shift it comes out again. */
    indent(out) {
        const id = this.selection.length === 1 && this.info(this.selection[0])?.node?.gantt ? this.selection[0] : null;
        if (!id) return false;
        this.transaction('reorder', () => ((out ? outdentRow : indentRow)(this.doc, this.diagramId, id) ? [id] : null));
        return true;
    }

    /** Whether the diagram is arranged as a tree (hierarchy, organisation chart): there Tab adds what comes next. */
    isTree() { return this.host.options.rules?.autoLayout?.algorithm?.[this.diagram?.type] === 'tree'; }

    /** Whether the diagram is a board of columns (a kanban board, a timeline): what is dropped falls into its place. */
    isStack() { return this.host.options.rules?.autoLayout?.algorithm?.[this.diagram?.type] === 'stack'; }

    /**
     * Tab in a tree diagram: a new item under the selected one (with Shift: beside it), the tree tidied, the new
     * item selected and ready to be named.
     */
    branch(sibling) {
        if (this.selection.length !== 1 || this.info(this.selection[0])?.type !== 'node') return false;
        const from = this.selection[0];
        let made = null;
        const ok = this.transaction('add', () => {
            made = addBranch(this.doc, this.diagramId, from, { ...this.tables, grid: this.grid(), sibling });
            const layer = this.landingLayer();
            if (layer) setLayer(this.doc, this.diagramId, made.created, layer.id);
            autoLayout(this.doc, this.diagramId, { notation: this.tables.notation, rules: this.tables.rules, measurer: this.host._measurer, grid: this.grid() || 10 });
            return made.created;
        });
        if (!ok) return true;
        this.setSelection([made.id]);
        this.host.reveal?.(made.id);
        this.host.activate(made.id);
        return true;
    }

    afterCreate(id) {
        this.setSelection([id]);
        if (!this.tool.sticky) this.setTool({ type: 'select' });
        else this.host.render();
    }

    /* ── nesting ── */

    /** The innermost container node under an element's centre (per diagram-rules.json containers). */
    containerFor(id, exclude) {
        const layout = this.host._ensureLayout();
        const diagram = this.diagram;
        if (!layout || !diagram) return null;
        const node = layout.nodes.find((n) => n.id === id);
        if (!node || node.part) return null;
        // a node that sits on a border (pin, port, expansion node) may also attach to a border host such as an action
        const hosts = new Set(sitsOnBorder(node.spec, node.element) ? borderHostKinds(this.host.options.rules, diagram.type) : []);
        const kinds = new Set([...containerKinds(this.host.options.rules, diagram.type), ...hosts]);
        if (!kinds.size) return null;
        const c = rectCenter(node.rect);
        // (one that always sits on a border belongs to whatever border is near; an event may as well stand freely in a lane)
        const padOf = (kind) => (node.spec?.onBorder === true || hosts.has(kind) ? Math.max(node.rect.w, node.rect.h) / 2 + 1 : 0);
        let best = null;
        for (const cand of layout.nodes) {
            if (exclude.has(cand.id) || cand.part || !kinds.has(cand.kind)) continue;
            if (!rectContains(expandRect(cand.rect, padOf(cand.kind)), c)) continue;
            if (!best || area(cand.rect) < area(best.rect)) best = cand;
        }
        return best;
    }

    updateContainment(ids) {
        let changed = false;
        const moving = descendantsOf(this.doc, ids);
        for (const id of ids) {
            if (this.info(id)?.type !== 'node' || this.info(id).node.part) continue;
            const best = this.containerFor(id, moving);
            const next = best ? best.id : null;
            if (next === containerOf(this.doc, id)) continue;
            let region = 0;
            if (best?.content?.regions?.length > 1) {
                // the region whose members lie closest to the dropped element
                const layout = this.host._ensureLayout();
                const c = rectCenter(layout.nodes.find((n) => n.id === id).rect);
                let bestD = Infinity;
                best.content.regions.forEach((r, i) => {
                    for (const m of r.members) {
                        const mn = layout.nodes.find((n) => n.id === m);
                        if (!mn || mn.id === id) continue;
                        const mc = rectCenter(mn.rect);
                        const d = Math.hypot(mc.x - c.x, mc.y - c.y);
                        if (d < bestD) { bestD = d; region = i; }
                    }
                });
            }
            try {
                changed = assignContainer(this.doc, id, next, { region }) || changed;
            } catch (error) {
                if (!(error instanceof EditError)) throw error;
            }
        }
        // a board of columns: what was dropped takes its place in its column, the columns close up
        if (this.isStack()) {
            changed = autoLayout(this.doc, this.diagramId, { notation: this.tables.notation, rules: this.tables.rules, measurer: this.host._measurer, grid: this.grid() || 10 }) || changed;
        }
        return changed;
    }

    /* ── commands ── */

    deleteSelection() {
        if (!this.host.isEditable() || !this.selection.length) return false;
        const ids = [...this.selection];
        const ok = this.transaction('delete', () => removeItems(this.doc, ids));
        if (ok) this.setSelection([]);
        return ok;
    }

    nudge(dx, dy) {
        if (!this.host.isEditable()) return false;
        const ids = this.selection.filter((id) => this.info(id)?.type === 'node');
        if (!ids.length) return false;
        const rows = ids.filter((id) => this.info(id).node.gantt);
        if (rows.length) {
            // a row of a Gantt chart: left / right = a day earlier / later, up / down = a place up / down on its level
            if (dx) return this.transaction('move', () => { const moved = shiftTasks(this.doc, this.diagramId, rows, Math.sign(dx)); return moved.length ? moved : null; });
            return this.transaction('reorder', () => (moveRow(this.doc, this.diagramId, rows[0], Math.sign(dy)) ? [rows[0]] : null));
        }
        const part = this.info(ids[0]).node.part ? ids[0] : null;
        if (part) {
            const at = this.host._ensureLayout().chart.nudge(part, Math.sign(dx), Math.sign(dy));
            if (at) this.transaction('arrange', () => (placeItem(this.doc, this.diagramId, part, at, this.tables).changed ? [part] : null));
            return true;
        }
        const free = ids.filter((id) => !this.info(id).node.part);
        return this.transaction('move', () => { moveNodes(this.doc, this.diagramId, free, dx, dy); return free; });
    }

    keyDown(e) {
        const mod = e.ctrlKey || e.metaKey;
        if (e.key === 'Escape') {
            if (this.cancelGesture()) return true;
            if (this.tool.type !== 'select') { this.setTool({ type: 'select' }); return true; }
            if (this.selection.length) { this.setSelection([]); return true; }
            return false;
        }
        const letter = mod && !e.altKey ? e.key.toLowerCase() : '';
        if (letter === 'c') return !!this.copy();
        if (!this.host.isEditable()) return false;
        if (letter === 'x') return !!this.cut();
        if (letter === 'v') { this.paste(this.host.readClipboard()); return true; }
        if (letter === 'd') { this.duplicate(); return true; }
        if (letter === 'g') { if (e.shiftKey) this.ungroup(); else this.group(); return true; }
        // Ctrl+] / Ctrl+[ one step forward / backward, with Shift all the way
        if (mod && !e.altKey && (e.code === 'BracketRight' || e.code === 'BracketLeft')) {
            const forward = e.code === 'BracketRight';
            this.reorder(e.shiftKey ? (forward ? 'front' : 'back') : (forward ? 'forward' : 'backward'));
            return true;
        }
        if (e.key === 'Tab' && !mod && !e.altKey && this.isTree()) return this.branch(e.shiftKey);
        if (e.key === 'Tab' && !mod && !e.altKey && this.host._ensureLayout()?.gantt) return this.indent(e.shiftKey);
        if (e.key === 'Delete' || e.key === 'Backspace') return this.deleteSelection();
        if (letter === 'a') { this.selectAll(); return true; }
        if (e.key === 'Enter' || e.key === 'F2') {
            if (this.selection.length !== 1) return false;
            this.host.activate(this.selection[0]);
            return true;
        }
        const step = e.shiftKey ? 1 : (this.grid() || 1);
        const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        if (arrows[e.key]) return this.nudge(...arrows[e.key]);
        return false;
    }

    /* ── overlays (painted in world coordinates) ── */

    draw(ctx, color) {
        const scale = this.host._view.scale;
        const primary = color('--cl-primary');
        const px = 1 / scale;
        ctx.save();
        ctx.lineJoin = 'round';

        const trace = (points) => {
            ctx.beginPath();
            points.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
        };
        const g = this.gesture;
        if ((g?.type === 'move' || (g?.type === 'arrange' && g.began)) && g.dropTarget) {
            const target = this.info(g.dropTarget);
            if (target?.bounds) {
                ctx.strokeStyle = color('--cl-success');
                ctx.lineWidth = 3 * px;
                ctx.setLineDash([]);
                ctx.strokeRect(target.bounds.x, target.bounds.y, target.bounds.w, target.bounds.h);
            }
        }

        if (g?.type === 'move' && g.guides?.length) {
            ctx.strokeStyle = color('--cl-danger');
            ctx.lineWidth = px;
            ctx.setLineDash([]);
            ctx.beginPath();
            for (const line of g.guides) { ctx.moveTo(line.x1, line.y1); ctx.lineTo(line.x2, line.y2); }
            ctx.stroke();
        }

        for (const id of this.selection) {
            const info = this.info(id);
            if (!info) continue;
            ctx.strokeStyle = primary;
            ctx.lineWidth = 2 * px;
            if (info.polygon) {
                ctx.setLineDash([5 * px, 3 * px]);
                trace(info.polygon);
                ctx.closePath();
                ctx.stroke();
            } else if (info.points) {
                ctx.setLineDash([]);
                trace(info.points);
                ctx.stroke();
                if (info.classBox) {
                    const b = expandRect(info.classBox, 3 * px);
                    ctx.setLineDash([5 * px, 3 * px]);
                    ctx.strokeRect(b.x, b.y, b.w, b.h);
                }
            } else if (info.bounds) {
                const b = expandRect(info.bounds, 3 * px);
                ctx.setLineDash([5 * px, 3 * px]);
                ctx.strokeRect(b.x, b.y, b.w, b.h);
                if (info.type === 'lifeline' && info.lifeline) {
                    const l = info.lifeline;
                    ctx.beginPath();
                    ctx.moveTo(l.cx, l.tailTop);
                    ctx.lineTo(l.cx, l.tailBottom);
                    ctx.stroke();
                }
            }
        }

        // a group that is selected whole: one outline around it
        if (this.selection.length > 1 && this.diagram?.groups?.length) {
            ctx.strokeStyle = primary;
            ctx.lineWidth = px;
            ctx.setLineDash([2 * px, 3 * px]);
            for (const group of groupsWithin(this.doc, this.diagramId, this.selection)) {
                const box = unionRects(group.nodes.map((id) => this.info(id)?.bounds));
                if (!box) continue;
                const b = expandRect(box, 8 * px);
                ctx.strokeRect(b.x, b.y, b.w, b.h);
            }
        }

        const size = this.handleSize();
        ctx.setLineDash([]);
        ctx.lineWidth = 1.5 * px;
        for (const h of this.handles()) {
            ctx.strokeStyle = primary;
            ctx.fillStyle = h.kind === 'midpoint' ? color('--cl-bg') : primary;
            const s = h.kind === 'midpoint' ? size * 0.7 : size;
            ctx.beginPath();
            if (h.kind === 'resize') ctx.rect(h.x - s / 2, h.y - s / 2, s, s);
            else if (h.kind === 'end') { ctx.moveTo(h.x, h.y - s * 0.7); ctx.lineTo(h.x + s * 0.7, h.y); ctx.lineTo(h.x, h.y + s * 0.7); ctx.lineTo(h.x - s * 0.7, h.y); ctx.closePath(); }
            else ctx.arc(h.x, h.y, s / 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        }

        if (g?.type === 'arrange' && (g.by.dx || g.by.dy)) {
            // where the pointer holds the item, while the item itself already stands in its new place
            ctx.strokeStyle = primary;
            ctx.lineWidth = px;
            ctx.setLineDash([4 * px, 3 * px]);
            trace(g.outline.map((q) => ({ x: q.x + g.by.dx, y: q.y + g.by.dy })));
            ctx.closePath();
            ctx.stroke();
        }
        if (g?.type === 'marquee') {
            const box = boundsOfPoints([g.start, g.end]);
            ctx.strokeStyle = primary;
            ctx.lineWidth = px;
            ctx.setLineDash([4 * px, 3 * px]);
            ctx.strokeRect(box.x, box.y, box.w, box.h);
        }
        if (g?.type === 'end' && g.target) {
            // an edge end over another node: where it would be reconnected, and whether the rules allow it
            const target = this.info(g.target);
            ctx.strokeStyle = color(g.ok ? '--cl-success' : '--cl-danger');
            ctx.lineWidth = 3 * px;
            ctx.setLineDash([]);
            if (target?.bounds) ctx.strokeRect(target.bounds.x, target.bounds.y, target.bounds.w, target.bounds.h);
            ctx.lineWidth = 2 * px;
            ctx.setLineDash([6 * px, 4 * px]);
            const points = this.info(g.id)?.points || [];
            const fixed = g.end === 'source' ? points[points.length - 1] : points[0];
            if (fixed) { ctx.beginPath(); ctx.moveTo(fixed.x, fixed.y); ctx.lineTo(g.to.x, g.to.y); ctx.stroke(); }
        }
        if (g?.type === 'connect' || g?.type === 'message') {
            const stroke = g.target === null ? primary : color(g.ok ? '--cl-success' : '--cl-danger');
            const to = g.type === 'message' && this.host._ensureLayout()?.sequence ? { x: g.to.x, y: g.from.y } : g.to;
            const target = g.target ? this.info(g.target) : null;
            if (target?.bounds) {
                ctx.strokeStyle = stroke;
                ctx.lineWidth = 3 * px;
                ctx.setLineDash([]);
                ctx.strokeRect(target.bounds.x, target.bounds.y, target.bounds.w, target.bounds.h);
            }
            ctx.strokeStyle = stroke;
            ctx.lineWidth = 2 * px;
            ctx.setLineDash([6 * px, 4 * px]);
            ctx.beginPath();
            ctx.moveTo(g.from.x, g.from.y);
            ctx.lineTo(to.x, to.y);
            ctx.stroke();
        }
        ctx.restore();
    }
}

export default DiagramEditor;
