/**
 * UmlDiagram — Canvas component that renders one diagram of a UML document (Bricks4Agent CanvasChart subclass).
 *
 * Contract: new UmlDiagram(options) → .mount(container) → .destroy(); value_io via setValue/getValue (the document).
 * Everything visible comes from JSON: the document, the notation table (uml2-notation.json) and the rules table.
 * Viewing: pan (drag empty space, middle button or Space+drag), wheel zoom, fit, PNG export.
 * Editing (options.editable and diagram.editable both not false): see editor.js — select, move, resize, reroute,
 * connect, add, reorder, delete; every change goes through uml/model/edit.js, so the rules table is always honoured.
 *
 * Options (besides CanvasChart's):
 *   document      UML document object            diagramId   which diagram to show (default: first)
 *   notation      uml2-notation.json object      rules       diagram-rules.json object
 *   defaults      element-defaults.json object   editable    false = viewer only
 *   showFrame     null = follow diagram.frame.show, true/false = force
 *   showGrid      draw the grid                  snap        snap moves to the grid (diagram.canvas.grid)
 *   tooltip       'auto' (viewer only) | true | false
 *   clipboard     { read(): clip | null, write(clip) } — where copies are kept (default: in this component)
 *   activeLayer   id of the layer new items go on (default: the bottom layer of the diagram)
 *   onSelect(ids)  onToolChange(tool)  onActivate(id)  onReject({ code, message })  onViewChange(view)  onCopy(clip)
 *   onBeforeChange(type)   right before an edit mutates the document (take the undo snapshot here)
 *   onChange(doc, { type, ids })   after it; type 'cancel' = the edit was abandoned, restore the snapshot
 */
import { CanvasChart } from '../../../../../lib/ui_components/viz/CanvasChart.js';
import { paintToken } from '../../../../../lib/ui_components/utils/theme-bus.js';
import Locale from '../../../../../lib/ui_components/i18n/index.js';
import './locale.js';
import { getDiagram, isDiagramEditable, createIndex } from '../../model/document.js';
import { updateItem } from '../../model/edit.js';
import { layoutDiagram } from '../../layout/layout.js';
import { buildRenderPlan } from '../../render/render-plan.js';
import { paintPlan, fontString, collectTokens } from '../../render/painter-canvas.js';
import { createMeasurer } from '../../layout/text.js';
import { onHit, expandRect, clamp, polylineMidpoint, boundsOfPoints } from '../../layout/geometry.js';
import { formatInstanceName, formatTransitionLabel } from '../../render/text-format.js';
import { parseTransitionLabel } from '../../render/text-parse.js';
import { DiagramEditor } from './editor.js';

const ZOOM_STEP = 1.15;
const FIT_MARGIN = 24;
const FIT_MAX_SCALE = 1.5;
const PAN_THRESHOLD_PX = 3;
const OVERLAY_TOKENS = ['--cl-bg', '--cl-text', '--cl-text-secondary', '--cl-primary', '--cl-border-light', '--cl-success', '--cl-danger'];
const TOP_LABEL_KINDS = new Set(['compartmentBox', 'compositeState', 'structured', 'container', 'package', 'node3d', 'frameBox', 'collaboration']);

/** In-place label syntaxes (element-defaults.json labelCodec): text shown in the editor ↔ property patch. */
const LABEL_CODECS = {
    instanceName: {
        format: (item) => formatInstanceName(item),
        parse: (text) => {
            const i = text.indexOf(':');
            return i < 0 ? { name: text.trim() } : { name: text.slice(0, i).trim(), classifier: text.slice(i + 1).trim() };
        },
    },
    transitionLabel: {
        format: (item) => formatTransitionLabel(item),
        parse: (text) => ({ trigger: '', guard: '', effect: '', ...parseTransitionLabel(text) }),
    },
};

export class UmlDiagram extends CanvasChart {
    constructor(options = {}) {
        super({
            height: '100%',
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            document: null,
            diagramId: null,
            notation: null,
            rules: null,
            defaults: null,
            editable: true,
            showFrame: null,
            showGrid: false,
            snap: true,
            tooltip: 'auto',
            zoomMin: 0.1,
            zoomMax: 8,
            exportMaxSide: 8192,
            clipboard: null,
            activeLayer: null,
            onCopy: null,
            onSelect: null,
            onChange: null,
            onBeforeChange: null,
            onReject: null,
            onToolChange: null,
            onActivate: null,
            onViewChange: null,
            ...options,
        });
        this._view = { tx: FIT_MARGIN, ty: FIT_MARGIN, scale: 1 };
        this._layout = null;
        this._plan = null;
        this._layoutKey = '';
        this._docVersion = 0;
        this._familyCache = null;
        this._drag = null;
        this._editing = false;
        this._spaceDown = false;
        this._inline = null;
        this._hover = null;
        this._needsFit = true;
        this._measurer = createMeasurer((text, f) => this._measureWidth(text, f));
        this._editor = new DiagramEditor(this);
        if (this.options.document && !this.options.diagramId) {
            this.options.diagramId = this.options.document.diagrams?.[0]?.id ?? null;
        }
        this._bindViewEvents();
    }

    /* ── value / document API ── */

    /** keepView: true keeps pan / zoom (undo, redo, applying edited JSON) instead of re-fitting. */
    setDocument(doc, { keepView = false } = {}) {
        this._closeInlineEditor(false);
        this.options.document = doc || null;
        this._docVersion += 1;
        if (!doc || !this.options.diagramId || !getDiagram(doc, this.options.diagramId)) {
            this.options.diagramId = doc?.diagrams?.[0]?.id ?? null;
        }
        this._invalidate();
        this._editor.gesture = null;
        this._editor.prune();
        if (!keepView) this._needsFit = true;
        this.render();
        return this;
    }

    getDocument() { return this.options.document; }

    setValue(doc) { return this.setDocument(doc); }

    getValue() { return this.getDocument(); }

    setDiagramId(id) {
        if (id === this.options.diagramId) return this;
        this._closeInlineEditor(false);
        this.options.diagramId = id;
        this._invalidate();
        this._editor.gesture = null;
        this._editor.setSelection([]);
        this._needsFit = true;
        this.render();
        return this;
    }

    getDiagramId() { return this.options.diagramId; }

    /** Why the current diagram cannot be drawn (the canvas stays empty then), or null. */
    getDrawError() { this._ensurePlan(); return this._drawError || null; }

    getDiagram() { return getDiagram(this.options.document, this.options.diagramId); }

    getDiagramIds() {
        return (this.options.document?.diagrams || []).map((d) => ({ id: d.id, name: d.name || d.id, type: d.type }));
    }

    isEditable() {
        return this.options.editable !== false && isDiagramEditable(this.getDiagram());
    }

    setNotation(notation) { this.options.notation = notation; this._invalidate(); this.render(); return this; }

    setShowFrame(show) { this.options.showFrame = show; this._invalidate(); this.render(); return this; }

    /** Call after mutating the document object in place. */
    invalidate() {
        this._docVersion += 1;
        this._invalidate();
        this._editor.prune();
        this.render();
        return this;
    }

    /* ── editing API ── */

    getSelection() { return this._editor.getSelection(); }

    setSelection(ids, options) { this._editor.setSelection(ids, options); return this; }

    selectAll() { this._editor.selectAll(); return this; }

    deleteSelection() { return this._editor.deleteSelection(); }

    /** Copy / cut the selected nodes (with what they hold and the relations between them); null = nothing copyable. */
    copySelection() { return this._editor.copy(); }

    cutSelection() { return this._editor.cut(); }

    /** Paste the clipboard into the current diagram; null when there is nothing to paste or the diagram is read-only. */
    paste(clip = this.readClipboard()) { return this._editor.paste(clip); }

    duplicateSelection() { return this._editor.duplicate(); }

    /** What a paste would insert: the last copy, or what options.clipboard keeps (another tab, an earlier session). */
    readClipboard() {
        if (this._editor.clipboard) return this._editor.clipboard;
        try { return this.options.clipboard?.read?.() || null; } catch { return null; }
    }

    /**
     * Align the selected nodes ('left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') or give them equal gaps
     * ('horizontal' | 'vertical'). Returns the ids that moved, or null when too few nodes are selected.
     */
    arrange(how) { return this._editor.arrange(how); }

    /** Turn the selected relations around / give their path, ends and labels back to the automatic layout. */
    reverseEdges() { return this._editor.reverseEdges(); }

    resetEdges() { return this._editor.resetEdges(); }

    /** Make one group of the selected nodes (returns its id) / take the groups they are in apart (returns their ids). */
    groupSelection() { return this._editor.group(); }

    ungroupSelection() { return this._editor.ungroup(); }

    /** Change the drawing order of the selection: 'front' | 'forward' | 'backward' | 'back'. Returns what moved. */
    reorder(how) { return this._editor.reorder(how); }

    /** The layer new items go on (null = the bottom layer). The Studio's layer panel sets it. */
    setActiveLayer(id) { this.options.activeLayer = id || null; return this; }

    getActiveLayer() { return this.options.activeLayer || null; }

    /** Put the selection on a layer. Returns the ids that changed layer. */
    moveSelectionToLayer(layerId) { return this._editor.moveToLayer(layerId); }

    /**
     * { type: 'select' } | { type: 'add', kind, placement } | { type: 'connect', kind } | { type: 'message', messageKind }.
     * sticky: true keeps the tool armed after one use.
     */
    setTool(tool, options) { this._editor.setTool(tool, options); return this; }

    getTool() { return { ...this._editor.tool }; }

    setShowGrid(show) { this.options.showGrid = !!show; this.render(); return this; }

    setSnap(snap) { this.options.snap = !!snap; return this; }

    /** Grid step used for snapping (0 = no snapping). */
    gridSize() {
        if (this.options.snap === false) return 0;
        return this.getDiagram()?.canvas?.grid ?? this.options.defaults?.grid ?? 10;
    }

    /** World-coordinate bounds of an item of the current diagram (node rect, edge / message extent), or null. */
    getItemBounds(id) {
        const info = this._editor.info(id);
        if (!info) return null;
        return info.bounds ? { ...info.bounds } : boundsOfPoints(info.points);
    }

    /** World-coordinate pieces of an edge that can be dragged: its end points, labels and class box (tests, tools). */
    getEdgeParts(id) {
        const info = this._editor.info(id);
        if (info?.type !== 'edge') return null;
        const points = info.points.map((p) => ({ x: p.x, y: p.y }));
        return {
            points,
            route: (info.edge.route || info.points).map((p) => ({ x: p.x, y: p.y })),
            mids: info.edge.mids ? info.edge.mids.map((p) => ({ x: p.x, y: p.y })) : null,
            curved: !!info.edge.curved,
            jumps: info.edge.jumps || 0,
            // what is drawn at the two ends (names of the notation's arrowheads) and whether the line is dashed
            heads: { source: info.edge.sourceHead || 'none', target: info.edge.targetHead || 'none' },
            dashed: (info.edge.dash || []).length > 0,
            // Chen notation: the diamond of the relationship and which half of its line is double
            diamond: info.edge.diamond ? { ...info.edge.diamond.rect, double: !!info.edge.diamond.double, text: info.edge.diamond.text } : null,
            halves: info.edge.halves ? info.edge.halves.map((half) => !!half.double) : null,
            // logic circuit: the dots where the wires of one output part
            junctions: info.edge.junctions ? info.edge.junctions.points.map((p) => ({ x: p.x, y: p.y })) : [],
            labels: Object.fromEntries(info.edge.labels.map((l) => [l.key, { ...l.bounds }])),
            classBox: info.classBox ? { ...info.classBox } : null,
        };
    }

    /** Scroll so an item is visible (keeps the zoom). */
    reveal(id) {
        const b = this.getItemBounds(id);
        if (!b) return this;
        const W = this._canvasWrap.clientWidth, H = this._canvasWrap.clientHeight;
        const s = this._view.scale;
        const cx = (b.x + b.w / 2) * s + this._view.tx, cy = (b.y + b.h / 2) * s + this._view.ty;
        if (cx < 40 || cx > W - 40 || cy < 40 || cy > H - 40) {
            this._view.tx += W / 2 - cx;
            this._view.ty += H / 2 - cy;
            this._emitView();
            this.render();
        }
        return this;
    }

    /** Double-click / Enter on an item: tell the host and edit its label in place. */
    activate(id) {
        this._emit('onActivate', id);
        if (this.isEditable()) this._openInlineEditor(id);
        return this;
    }

    _emit(name, ...args) {
        const fn = this.options[name];
        if (typeof fn !== 'function') return undefined;
        try {
            return fn(...args);
        } catch (error) {
            console.error(`[UmlDiagram] ${name} handler failed:`, error);
            return undefined;
        }
    }

    /* ── view API ── */

    getView() { return { ...this._view }; }

    setView(view) {
        Object.assign(this._view, view);
        this._view.scale = clamp(this._view.scale, this.options.zoomMin, this.options.zoomMax);
        this._emitView();
        this.render();
        return this;
    }

    /** Zoom to an absolute scale keeping a screen point fixed (defaults to the canvas centre). */
    zoomTo(scale, center = null) {
        const next = clamp(scale, this.options.zoomMin, this.options.zoomMax);
        const c = center || { x: this._canvasWrap.clientWidth / 2, y: this._canvasWrap.clientHeight / 2 };
        const k = next / this._view.scale;
        this._view.tx = c.x - (c.x - this._view.tx) * k;
        this._view.ty = c.y - (c.y - this._view.ty) * k;
        this._view.scale = next;
        this._emitView();
        this.render();
        return this;
    }

    zoomBy(factor, center = null) { return this.zoomTo(this._view.scale * factor, center); }

    fitToContent(render = true, size = null) {
        const plan = this._ensurePlan();
        if (!plan) return this;
        this._needsFit = false;   // an explicit fit replaces the automatic one pending for the next paint
        const W = size?.w ?? this._canvasWrap.clientWidth;
        const H = size?.h ?? this._canvasWrap.clientHeight;
        const b = plan.bounds;
        if (!W || !H || !b.w || !b.h) return this;
        const s = clamp(Math.min((W - FIT_MARGIN * 2) / b.w, (H - FIT_MARGIN * 2) / b.h), this.options.zoomMin, FIT_MAX_SCALE);
        this._view.scale = s;
        this._view.tx = (W - b.w * s) / 2 - b.x * s;
        this._view.ty = (H - b.h * s) / 2 - b.y * s;
        this._emitView();
        if (render) this.render();
        return this;
    }

    getBounds() { return this._ensurePlan()?.bounds ?? null; }

    /* ── export ── */

    /**
     * PNG export. Number argument keeps CanvasChart's exportPNG(scale) meaning (viewport).
     * Object: { scale = 2, bounds = 'document' | 'viewport', padding = 16, diagramId, theme = 'current' | 'light' }.
     * diagramId renders another diagram of the document without switching the view; theme: 'light' resolves the
     * colour tokens of the light theme even while the page is dark (images for documents and print).
     * Selection and grid are never exported.
     */
    exportPNG(arg = {}) {
        const canvas = this._renderOffscreen(arg);
        return canvas ? canvas.toDataURL('image/png') : super.exportPNG(typeof arg === 'number' ? arg : arg.scale);
    }

    exportPNGBlob(arg = {}) {
        const canvas = this._renderOffscreen(arg);
        if (!canvas) return Promise.resolve(null);
        return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    }

    _renderOffscreen(arg) {
        const opts = typeof arg === 'number' ? { scale: arg, bounds: 'viewport' } : { scale: 2, bounds: 'document', padding: 16, ...arg };
        const plan = this._planFor(opts.diagramId);
        if (!plan) return null;
        // Tokens are read with getComputedStyle, so switching the theme attribute for the duration of this
        // synchronous render is enough; nothing is painted on screen in between.
        const root = document.documentElement;
        const theme = root.getAttribute('data-theme');
        const forceLight = opts.theme === 'light' && theme === 'dark';
        if (forceLight) root.setAttribute('data-theme', '');
        try {
            return this._paintOffscreen(plan, opts);
        } finally {
            if (forceLight) root.setAttribute('data-theme', theme);
        }
    }

    _paintOffscreen(plan, opts) {
        const b = opts.bounds === 'viewport' ? this._viewportWorldRect() : expandRect(plan.bounds, opts.padding ?? 16);
        let scale = opts.scale || 2;
        const maxSide = this.options.exportMaxSide;
        if (Math.max(b.w, b.h) * scale > maxSide) scale = maxSide / Math.max(b.w, b.h);
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.round(b.w * scale));
        off.height = Math.max(1, Math.round(b.h * scale));
        const ctx = off.getContext('2d');
        ctx.setTransform(scale, 0, 0, scale, -b.x * scale, -b.y * scale);
        const color = this._colorResolver(plan);
        ctx.fillStyle = color(plan.style?.background || '--cl-bg');
        ctx.fillRect(b.x, b.y, b.w, b.h);
        paintPlan(ctx, plan, { color, fontFamily: this._fontFamily() });
        return off;
    }

    /* ── rendering ── */

    draw(ctx, w, h) {
        this._familyCache = null;
        const plan = this._ensurePlan();
        const color = this._colorResolver(plan);
        ctx.fillStyle = color(plan?.style?.background || '--cl-bg');
        ctx.fillRect(0, 0, w, h);
        if (!plan) {
            ctx.font = fontString({ size: 14 }, this._fontFamily());
            ctx.fillStyle = color('--cl-text-secondary');
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(Locale.t('umlDiagram.empty'), w / 2, h / 2);
            return;
        }
        if (this._needsFit) {
            this._needsFit = false;
            this.fitToContent(false, { w, h });
        }
        const v = this._view;
        ctx.save();
        ctx.translate(v.tx, v.ty);
        ctx.scale(v.scale, v.scale);
        if (this.options.showGrid) this._drawGrid(ctx, w, h, color);
        paintPlan(ctx, plan, { color, fontFamily: this._fontFamily() });
        if (this._hover && !this._editor.gesture && !this._editor.selection.includes(this._hover.id)) {
            this._drawHover(ctx, this._hover, color);
        }
        this._editor.draw(ctx, color);
        ctx.restore();
    }

    _drawGrid(ctx, w, h, color) {
        const grid = this.getDiagram()?.canvas?.grid ?? this.options.defaults?.grid ?? 10;
        if (!(grid > 0)) return;
        const scale = this._view.scale;
        let step = grid;
        while (step * scale < 12) step *= 2;
        const tl = this._toWorld(0, 0), br = this._toWorld(w, h);
        ctx.save();
        ctx.strokeStyle = color('--cl-border-light');
        ctx.lineWidth = 1 / scale;
        ctx.setLineDash([]);
        ctx.beginPath();
        for (let x = Math.ceil(tl.x / step) * step; x <= br.x; x += step) { ctx.moveTo(x, tl.y); ctx.lineTo(x, br.y); }
        for (let y = Math.ceil(tl.y / step) * step; y <= br.y; y += step) { ctx.moveTo(tl.x, y); ctx.lineTo(br.x, y); }
        ctx.stroke();
        ctx.restore();
    }

    _drawHover(ctx, hit, color) {
        ctx.save();
        ctx.strokeStyle = color('--cl-primary');
        ctx.lineWidth = 2 / this._view.scale;
        ctx.setLineDash([]);
        ctx.beginPath();
        if (hit.shape === 'rect') {
            ctx.rect(hit.x - 2, hit.y - 2, hit.w + 4, hit.h + 4);
        } else if (hit.points?.length > 1) {
            ctx.moveTo(hit.points[0].x, hit.points[0].y);
            for (let i = 1; i < hit.points.length; i += 1) ctx.lineTo(hit.points[i].x, hit.points[i].y);
            if (hit.shape === 'polygon') ctx.closePath();
        }
        ctx.stroke();
        ctx.restore();
    }

    _colorResolver(plan) {
        const names = new Set(plan ? collectTokens(plan) : []);
        for (const n of OVERLAY_TOKENS) names.add(n);
        const tok = this.tokens([...names]);
        return (c) => {
            if (typeof c === 'string' && c.startsWith('--')) return paintToken(tok, c);
            return c || paintToken(tok, '--cl-text');
        };
    }

    _fontFamily() {
        if (this._familyCache == null) {
            const t = this.tokens(['--cl-font-family-cjk', '--cl-font-family']);
            this._familyCache = [t['--cl-font-family-cjk'], t['--cl-font-family']].filter(Boolean).join(', ') || 'sans-serif';
        }
        return this._familyCache;
    }

    _measureWidth(text, f) {
        const ctx = this.ctx;
        const prev = ctx.font;
        ctx.font = fontString(f, this._fontFamily());
        const w = ctx.measureText(text).width;
        ctx.font = prev;
        return w;
    }

    _invalidate() {
        this._layout = null;
        this._plan = null;
        this._drawError = null;
        this._hover = null;
    }

    _ensureLayout() {
        const doc = this.options.document;
        const id = this.options.diagramId;
        if (!doc || !id || !this.options.notation || !getDiagram(doc, id)) return null;
        const key = `${this._docVersion}|${id}|${this._fontFamily()}|${this.options.showFrame}`;
        if ((this._layout || this._drawError) && this._layoutKey === key) return this._layout;      // (what failed is not tried at every repaint)
        this._drawError = null;
        try {
            this._layout = layoutDiagram(doc, id, {
                notation: this.options.notation,
                rules: this.options.rules,
                measurer: this._measurer,
                showFrame: this.options.showFrame,
            });
        } catch (error) {
            console.error('[UmlDiagram] layout failed:', error);
            this._layout = null;
            this._drawError = error;
        }
        this._layoutKey = key;
        this._plan = null;
        return this._layout;
    }

    _ensurePlan() {
        const layout = this._ensureLayout();
        if (!layout) return null;
        if (!this._plan && !this._drawError) {
            try {
                this._plan = buildRenderPlan(layout, { notation: this.options.notation });
            } catch (error) {
                console.error('[UmlDiagram] drawing failed:', error);
                this._drawError = error;
            }
        }
        return this._plan;
    }

    /** Render plan of any diagram of the document (the current one comes from the cache). */
    _planFor(diagramId = null) {
        if (!diagramId || diagramId === this.options.diagramId) return this._ensurePlan();
        const doc = this.options.document;
        if (!doc || !this.options.notation || !getDiagram(doc, diagramId)) return null;
        try {
            const layout = layoutDiagram(doc, diagramId, {
                notation: this.options.notation, rules: this.options.rules, measurer: this._measurer, showFrame: this.options.showFrame,
            });
            return buildRenderPlan(layout, { notation: this.options.notation });
        } catch (error) {
            console.error('[UmlDiagram] layout failed:', error);
            return null;
        }
    }

    /* ── coordinates ── */

    _toWorld(x, y) {
        return { x: (x - this._view.tx) / this._view.scale, y: (y - this._view.ty) / this._view.scale };
    }

    _viewportWorldRect() {
        const tl = this._toWorld(0, 0);
        const br = this._toWorld(this._canvasWrap.clientWidth, this._canvasWrap.clientHeight);
        return { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y };
    }

    _emitView() {
        if (typeof this.options.onViewChange === 'function') this.options.onViewChange({ ...this._view });
    }

    /* ── hit testing / tooltip (CanvasChart hooks) ── */

    _hitTest(x, y) {
        const plan = this._plan;
        if (!plan) return null;
        const p = this._toWorld(x, y);
        const tolerance = 6 / this._view.scale;
        const editing = this.isEditable();
        for (let i = plan.hits.length - 1; i >= 0; i -= 1) {
            const h = plan.hits[i];
            if (h.locked && editing) continue;       // what cannot be picked is not highlighted either
            if (onHit(h, p, tolerance)) return { shape: 'custom', data: h };
        }
        return null;
    }

    _handleMove(e) {
        if (this._drag || this._editing) return;
        super._handleMove(e);
        if (!this._spaceDown && this._plan) {
            this.canvas.style.cursor = this._editor.cursorAt(this._toWorld(e.offsetX, e.offsetY));
        }
    }

    _setHover(r, e) {
        super._setHover(r, e);
        const next = r ? r.data : null;
        if (next !== this._hover) {
            this._hover = next;
            this.render();
        }
    }

    getTooltip(data) {
        const mode = this.options.tooltip;
        if (mode === false || (mode === 'auto' && this.isEditable())) return null;
        const kind = data.elementKind || data.relationKind;
        const key = `umlDiagram.kind.${kind}`;
        const label = Locale.t(key);
        return [
            { label: label === key ? kind : label, value: data.name || data.id },
            { label: 'id', value: data.id },
        ];
    }

    /* ── in-place label editing ── */

    _labelSpec(item, isRelation) {
        const entry = (isRelation ? this.options.defaults?.relations : this.options.defaults?.elements)?.[item.kind] || {};
        if (entry.labelCodec && LABEL_CODECS[entry.labelCodec]) return { codec: LABEL_CODECS[entry.labelCodec] };
        if (entry.labelField === null) return null;
        return { field: entry.labelField || 'name' };
    }

    _openInlineEditor(id) {
        this._closeInlineEditor(true);
        const doc = this.options.document;
        const info = this._editor.info(id);
        if (!doc || !info) return;
        const index = createIndex(doc);
        const item = index.elements.get(id) || index.relations.get(id);
        const spec = item ? this._labelSpec(item, index.relations.has(id)) : null;
        if (!spec) return;
        const multiline = spec.field === 'text';
        const s = this._view.scale;
        const toScreen = (p) => ({ x: p.x * s + this._view.tx, y: p.y * s + this._view.ty });
        const fontPx = Math.max(11, Math.round((this._layout?.style?.fontSize ?? 12) * s));
        const lineH = fontPx + 12;
        let box;
        if (info.bounds && multiline) {
            const tl = toScreen(info.bounds);
            box = { x: tl.x, y: tl.y, w: Math.max(140, info.bounds.w * s), h: Math.max(lineH * 2, info.bounds.h * s) };
        } else if (info.node?.content.band && info.node.content.horizontal) {
            // a lane that lies flat: over the band at its left, where the name is written (upwards, in a pool)
            const tl = toScreen(info.bounds);
            box = { x: tl.x, y: tl.y + (info.bounds.h * s - lineH) / 2, w: Math.max(140, (info.node.content.headerW || 0) * s), h: lineH };
        } else if ((info.node?.part || info.node?.content.labelPosition === 'beside') && info.node.labelBounds) {
            // an item of a chart, a part of a circuit: over its name, wherever that is written
            const at = info.node.labelBounds;
            const tl = toScreen(at);
            const w = Math.max(140, at.w * s + 12);
            box = { x: tl.x + (at.w * s - w) / 2, y: tl.y + (at.h * s - lineH) / 2, w, h: lineH };
        } else if (info.bounds) {
            const tl = toScreen(info.bounds);
            const w = Math.max(140, info.bounds.w * s);
            let top = tl.y + 2;
            const written = info.node?.content;
            if (info.node?.labelBounds) top = toScreen(info.node.labelBounds).y - 4;
            else if (typeof written?.definition?.textAt === 'string' && written.lines.length) top = toScreen({ x: 0, y: info.bounds.y + written.lines[0].y }).y - 4;       // (at the top or the bottom of a room)
            else if (info.type === 'node' && !TOP_LABEL_KINDS.has(info.node.content.kind)) top = tl.y + (info.bounds.h * s - lineH) / 2;
            else if (info.type !== 'node' && info.type !== 'fragment') top = tl.y + (info.bounds.h * s - lineH) / 2;
            box = { x: tl.x + (info.bounds.w * s - w) / 2, y: top, w, h: lineH };
        } else {
            const mid = toScreen(polylineMidpoint(info.points).point);
            box = { x: mid.x - 90, y: mid.y - lineH - 4, w: 180, h: lineH };
        }
        const input = document.createElement(multiline ? 'textarea' : 'input');
        if (!multiline) input.type = 'text';
        input.className = 'uml-diagram__inline-editor';
        input.setAttribute('aria-label', Locale.t('umlDiagram.inlineEdit'));
        input.maxLength = multiline ? 4000 : 512;
        input.value = spec.codec ? spec.codec.format(item) : String(item[spec.field] ?? '');
        input.style.cssText = 'position: absolute; z-index: 20; box-sizing: border-box; margin: 0; padding: 2px 6px; resize: none;'
            + ' font-family: inherit; color: var(--cl-text); background: var(--cl-bg); border: 2px solid var(--cl-primary);'
            + ' border-radius: var(--cl-radius-sm); outline: none; box-shadow: var(--cl-shadow-md);';
        input.style.textAlign = multiline ? 'left' : 'center';
        input.style.fontSize = `${fontPx}px`;
        input.style.left = `${Math.round(box.x)}px`;
        input.style.top = `${Math.round(box.y)}px`;
        input.style.width = `${Math.round(box.w)}px`;
        input.style.height = `${Math.round(box.h)}px`;
        const state = { id, input, spec, done: false };
        state.onKey = (e) => {
            e.stopPropagation();
            if (e.key === 'Escape') {
                e.preventDefault();
                this._closeInlineEditor(false);
                this.canvas.focus({ preventScroll: true });
            } else if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                this._closeInlineEditor(true);
                this.canvas.focus({ preventScroll: true });
            }
        };
        state.onBlur = () => this._closeInlineEditor(true);
        input.addEventListener('keydown', state.onKey);
        input.addEventListener('blur', state.onBlur);
        this._canvasWrap.appendChild(input);
        this._inline = state;
        input.focus({ preventScroll: true });
        input.select();
    }

    /** Close the in-place editor; commit = write the text back through the edit API. */
    _closeInlineEditor(commit) {
        const state = this._inline;
        if (!state || state.done) return;
        state.done = true;
        this._inline = null;
        const text = state.input.value;
        state.input.removeEventListener('keydown', state.onKey);
        state.input.removeEventListener('blur', state.onBlur);
        state.input.remove();
        if (!commit || !this.isEditable()) return;
        const patch = state.spec.codec ? state.spec.codec.parse(text) : { [state.spec.field]: state.spec.field === 'text' ? text : text.trim() };
        const index = createIndex(this.options.document);
        const item = index.elements.get(state.id) || index.relations.get(state.id);
        if (!item) return;
        const before = JSON.stringify(item);
        const probe = JSON.parse(before);
        for (const [key, value] of Object.entries(patch)) {
            if (value === '') delete probe[key]; else probe[key] = value;
        }
        if (JSON.stringify(probe) === before) return;
        this._editor.transaction('rename', () => { updateItem(this.options.document, state.id, patch); return [state.id]; });
    }

    /* ── pointer / keyboard events ── */

    _bindViewEvents() {
        const c = this.canvas;
        c.tabIndex = 0;
        c.style.userSelect = 'none';
        // A press on the canvas must never start a text selection or a native drag: a drag that leaves the canvas
        // would select page text, and the browser then cancels the next pointer gesture to drag that selection.
        this._onMouseDown = (e) => {
            if (e.button !== 0 && e.button !== 1) return;
            e.preventDefault();
            window.getSelection?.()?.removeAllRanges();
        };
        this._onWheel = (e) => {
            e.preventDefault();
            this._closeInlineEditor(true);
            this.zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, { x: e.offsetX, y: e.offsetY });
        };
        this._onPointerDown = (e) => {
            if (e.button !== 0 && e.button !== 1) return;
            this._closeInlineEditor(true);
            c.focus({ preventScroll: true });
            this._tooltip.style.display = 'none';
            const pan = e.button === 1 || this._spaceDown;
            if (!pan && this._editor.pointerDown(e)) {
                this._editing = true;
                c.setPointerCapture?.(e.pointerId);
                return;
            }
            if (e.button === 1) e.preventDefault();
            this._drag = { sx: e.offsetX, sy: e.offsetY, tx: this._view.tx, ty: this._view.ty, moved: false };
            c.setPointerCapture?.(e.pointerId);
            c.style.cursor = 'grabbing';
        };
        this._onPointerMove = (e) => {
            if (this._editing) { this._editor.pointerMove(e); return; }
            if (!this._drag) return;
            const d = this._drag;
            if (!d.moved && Math.hypot(e.offsetX - d.sx, e.offsetY - d.sy) < PAN_THRESHOLD_PX) return;
            d.moved = true;
            this._view.tx = d.tx + (e.offsetX - d.sx);
            this._view.ty = d.ty + (e.offsetY - d.sy);
            this._emitView();
            this.render();
        };
        this._onPointerUp = (e) => {
            c.releasePointerCapture?.(e.pointerId);
            if (this._editing) {
                this._editing = false;
                if (e.type === 'pointercancel') this._editor.cancelGesture(); else this._editor.pointerUp(e);
                return;
            }
            if (!this._drag) return;
            const moved = this._drag.moved;
            this._drag = null;
            c.style.cursor = this._spaceDown ? 'grab' : 'default';
            if (!moved && this._editor.pendingClear) this._editor.setSelection([]);
            this._editor.pendingClear = false;
        };
        this._onDoubleClick = (e) => { this._editor.doubleClick(e); };
        this._onKeyDown = (e) => {
            if (e.key === ' ') {
                if (!this._spaceDown) { this._spaceDown = true; c.style.cursor = 'grab'; }
                e.preventDefault();
                return;
            }
            if (this._editor.keyDown(e)) e.preventDefault();
        };
        this._onKeyUp = (e) => {
            if (e.key === ' ') { this._spaceDown = false; c.style.cursor = 'default'; }
        };
        this._onBlurCanvas = () => { this._spaceDown = false; };
        c.addEventListener('wheel', this._onWheel, { passive: false });
        c.addEventListener('mousedown', this._onMouseDown);
        c.addEventListener('pointerdown', this._onPointerDown);
        c.addEventListener('pointermove', this._onPointerMove);
        c.addEventListener('pointerup', this._onPointerUp);
        c.addEventListener('pointercancel', this._onPointerUp);
        c.addEventListener('dblclick', this._onDoubleClick);
        c.addEventListener('keydown', this._onKeyDown);
        c.addEventListener('keyup', this._onKeyUp);
        c.addEventListener('blur', this._onBlurCanvas);
    }

    destroy() {
        this._closeInlineEditor(false);
        const c = this.canvas;
        if (c) {
            c.removeEventListener('wheel', this._onWheel);
            c.removeEventListener('mousedown', this._onMouseDown);
            c.removeEventListener('pointerdown', this._onPointerDown);
            c.removeEventListener('pointermove', this._onPointerMove);
            c.removeEventListener('pointerup', this._onPointerUp);
            c.removeEventListener('pointercancel', this._onPointerUp);
            c.removeEventListener('dblclick', this._onDoubleClick);
            c.removeEventListener('keydown', this._onKeyDown);
            c.removeEventListener('keyup', this._onKeyUp);
            c.removeEventListener('blur', this._onBlurCanvas);
        }
        this._layout = null;
        this._plan = null;
        super.destroy();
    }
}

export default UmlDiagram;
