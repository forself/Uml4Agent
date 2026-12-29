/**
 * measure.js — content layout for node shapes. Produces sizes and positioned text lines relative to the
 * node's top-left corner. Pure, no DOM.
 *
 * Content kinds (consumed by render/shapes.js):
 *   compartmentBox  class, interface, enumeration, simple state, instance, component …  (+ template box, icon)
 *   compositeState  state with regions (header + region area; separators are filled in by layout.js)
 *   structured      class / component shown with its internal structure (header + free body for parts and ports)
 *   note            folded corner
 *   symbol          fixed-size glyph (initial, final, decision, fork, actor, port, interface ball …) with optional label
 *   container       subject (name top-inside) or partition / swimlane (header band)
 *   package         tabbed folder; the name moves into the tab when the package shows its members
 *   node3d          deployment node / device / execution environment
 *   usecase         ellipse with an "extension points" compartment
 *   collaboration   dashed ellipse with the name on top
 *   frameBox        interaction use ("ref") or inline interaction ("sd") shown as a node
 *   regionBox       dashed rounded region of an activity (expansion region with its mode keyword, interruptible region)
 *   labelBox        any outline with a centred, wrapped name (use case, action, object node, artifact, part …)
 *   custom          a user-defined shape (document.shapes): its own drawing steps, the name inside or below
 */
import { font, wrapText } from './text.js';
import { rectBorderPoint, ellipseBorderPoint, sideOfRect } from './geometry.js';
import { pinsOf, isNegated } from '../model/logic.js';
import { turned } from '../render/custom-shape.js';
import {
    formatAttribute, formatOperation, formatSlot, formatStereotypes, formatInstanceName, formatPartName, formatInternalActivities, formatColumn,
} from '../render/text-format.js';

export const SYMBOL_SHAPES = new Set([
    'filledCircle', 'hollowCircle', 'bullseye', 'circleCross', 'circleText', 'cross', 'diamond', 'bar', 'hourglass', 'stickFigure', 'ball', 'square',
    'expansionNode',
]);

function defaults(notation) {
    const d = notation?.defaults || {};
    return {
        padding: d.padding ?? 8,
        compartmentPadding: d.compartmentPadding ?? 6,
        minNodeWidth: d.minNodeWidth ?? 80,
        minNodeHeight: d.minNodeHeight ?? 40,
    };
}

/** The text shown as the element's name, following the notation's name format. */
export function displayName(element, spec) {
    const format = spec.name?.format || spec.nameFormat;
    if (format === 'instance' || format === 'lifeline') return formatInstanceName(element);
    if (format === 'part') return formatPartName(element);
    return element.name ?? (element.condition ? `{${element.condition}}` : '');
}

function keywordLine(element, spec, notation, base) {
    const keywords = [spec.keyword, ...(element.stereotypes || [])].filter(Boolean);
    if (!keywords.length) return null;
    return { text: formatStereotypes(keywords, notation.guillemets), font: font(base), align: 'center' };
}

function nameLines(element, spec, notation, base) {
    const lines = [];
    const keyword = keywordLine(element, spec, notation, base);
    if (keyword) lines.push(keyword);
    const nameSpec = spec.name || {};
    lines.push({
        text: displayName(element, spec),
        font: font(base, { bold: !!nameSpec.bold, italic: !!(nameSpec.italicIfAbstract && element.isAbstract) }),
        underline: !!nameSpec.underline,
        align: nameSpec.align || 'center',
    });
    return lines;
}

/** Lines for a member compartment; null means the compartment is omitted altogether. */
function memberLines(key, element, spec, base, gap) {
    if (key === 'internalActivities') {
        const texts = formatInternalActivities(element);
        if (!texts.length) return null;
        return texts.map((text) => ({ text, font: font(base), align: 'left' }));
    }
    const list = element[key];
    if (!Array.isArray(list)) return null;
    return list.map((item) => {
        let f;
        if (key === 'attributes') f = formatAttribute(item, gap);
        else if (key === 'operations') f = formatOperation(item, gap);
        else if (key === 'slots') f = formatSlot(item);
        else f = { text: String(item), underline: false, italic: false };
        const italic = !!f.italic && (key !== 'operations' || spec.abstractOperationItalic !== false);
        return { text: f.text, font: font(base, { italic }), underline: !!f.underline && spec.staticUnderline !== false, align: 'left' };
    });
}

/** Template parameters: a dashed box overlapping the top-right corner of the classifier. */
function templateBox(element, base, measurer, w) {
    const params = (element.templateParams || []).map(String).filter(Boolean);
    if (!params.length) return null;
    const f = font(base);
    const lh = measurer.lineHeight(f);
    const bw = Math.ceil(Math.max(...params.map((t) => measurer.width(t, f))) + 10);
    const bh = params.length * lh + 6;
    return { x: w - Math.round(bw * 0.6), y: -Math.round(bh / 2), w: bw, h: bh, lines: params.map((text, i) => ({ text, font: f, y: 3 + i * lh })) };
}

/**
 * Compartment box (class, interface, enumeration, simple state, instance, component …).
 * ctx: { notation, style, measurer, view?, forcedW?, forcedH? }
 */
export function layoutCompartmentBox(element, spec, ctx) {
    const { notation, style, measurer, view = {}, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const base = style.fontSize;
    const compartments = [];
    for (const key of spec.compartments || ['name']) {
        if (key === 'name') { compartments.push({ key, lines: nameLines(element, spec, notation, base) }); continue; }
        if (view.compartments && view.compartments[key] === false) continue;
        const lines = memberLines(key, element, spec, base, notation.visibilityGap);
        if (lines === null) continue;
        compartments.push({ key, lines });
    }

    let contentW = 0;
    for (const c of compartments) for (const l of c.lines) contentW = Math.max(contentW, measurer.width(l.text, l.font));
    const iconRoom = spec.icon ? 22 : 0;
    const w = Math.max(forcedW, d.minNodeWidth, Math.ceil(contentW + d.padding * 2 + iconRoom));

    let y = 0;
    for (const c of compartments) {
        let h = d.compartmentPadding;
        for (const l of c.lines) { l.y = y + h; h += measurer.lineHeight(l.font); }
        h += d.compartmentPadding;
        c.top = y;
        c.height = h;
        y += h;
    }
    const h = Math.max(forcedH, d.minNodeHeight, y);
    if (compartments.length === 1 && h > y) {
        // a lone name compartment is centred vertically (simple states, primitives, components)
        const shift = (h - y) / 2;
        for (const l of compartments[0].lines) l.y += shift;
    }
    if (compartments.length && h > y) compartments[compartments.length - 1].height += h - y;
    return {
        kind: 'compartmentBox', w, h, rounded: !!spec.rounded, radius: spec.radius ?? 10, compartments, padding: d.padding,
        submachine: !!(element.isSubmachine && spec.submachineIcon),
        icon: spec.icon || null,
        template: templateBox(element, base, measurer, w),
    };
}

/** State with regions: header (name + internal activities) over a region area. Separators come from layout.js. */
export function layoutCompositeState(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const base = style.fontSize;
    const lines = nameLines(element, spec, notation, base);
    for (const text of formatInternalActivities(element)) lines.push({ text, font: font(base), align: 'left' });
    let contentW = 0;
    let y = d.compartmentPadding;
    for (const l of lines) {
        contentW = Math.max(contentW, measurer.width(l.text, l.font));
        l.y = y;
        y += measurer.lineHeight(l.font);
    }
    const headerH = y + d.compartmentPadding;
    const w = Math.max(forcedW, d.minNodeWidth, Math.ceil(contentW + d.padding * 2));
    const h = Math.max(forcedH, headerH + d.minNodeHeight);
    return {
        kind: 'compositeState', w, h, radius: spec.radius ?? 10, headerH, lines, padding: d.padding,
        regions: (element.regions || []).map((r) => ({ name: r.name || '', members: [...(r.members || [])] })),
        separators: [],
        regionLabels: [],
        separatorDash: notation.lineStyles?.[spec.regionSeparator || 'dashed'] || [6, 4],
        regionFont: font(base, { italic: true }),
        submachine: !!(element.isSubmachine && spec.submachineIcon),
    };
}

/** Class / component drawn with its internal structure: a name header over a free body (parts, ports, connectors). */
export function layoutStructured(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const lines = nameLines(element, spec, notation, style.fontSize);
    let contentW = 0;
    let y = d.compartmentPadding;
    for (const l of lines) {
        contentW = Math.max(contentW, measurer.width(l.text, l.font));
        l.y = y;
        y += measurer.lineHeight(l.font);
    }
    const headerH = y + d.compartmentPadding;
    const w = Math.max(forcedW, d.minNodeWidth, Math.ceil(contentW + d.padding * 2 + (spec.icon ? 22 : 0)));
    const h = Math.max(forcedH, headerH + d.minNodeHeight);
    return { kind: 'structured', w, h, headerH, lines, padding: d.padding, icon: spec.icon || null };
}

/** Note (folded corner): left-aligned wrapped text. */
export function layoutNote(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const fold = spec.fold ?? 12;
    const f = font(style.fontSize);
    const text = element.text ?? element.name ?? '';
    const availW = (forcedW || 200) - d.padding * 2 - fold;
    const lines = wrapText(measurer, text, f, Math.max(40, availW)).map((t) => ({ text: t, font: f, align: 'left' }));
    const lh = measurer.lineHeight(f);
    let w = forcedW;
    if (!w) w = Math.ceil(Math.max(0, ...lines.map((l) => measurer.width(l.text, f))) + d.padding * 2 + fold);
    w = Math.max(w, d.minNodeWidth);
    lines.forEach((l, i) => { l.y = d.padding + i * lh; });
    const h = Math.max(forcedH, lines.length * lh + d.padding * 2, d.minNodeHeight);
    return { kind: 'note', w, h, lines, fold, padding: d.padding };
}

/** Any outline with a centred (wrapped) name; a keyword line («artifact») goes above it. Also the fallback. */
export function layoutLabelBox(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const nameSpec = spec.name || {};
    const f = font(style.fontSize, { bold: !!nameSpec.bold, italic: !!(nameSpec.italicIfAbstract && element.isAbstract) });
    const text = displayName(element, spec);
    const keyword = keywordLine(element, spec, notation, style.fontSize);
    const notch = spec.notch ?? 14;
    const insetL = spec.shape === 'concavePentagon' ? notch : 0;
    const insetR = spec.shape === 'convexPentagon' ? notch : 0;
    const iconRoom = spec.icon ? 18 : 0;
    const widest = Math.max(measurer.width(text, f), keyword ? measurer.width(keyword.text, keyword.font) : 0);
    const natural = Math.ceil(widest + d.padding * 2 + insetL + insetR + iconRoom);
    const w = Math.max(forcedW || Math.max(d.minNodeWidth, natural), spec.size?.w ?? 0);
    const avail = Math.max(20, w - d.padding * 2 - insetL - insetR);
    const cx = insetL + (w - insetL - insetR) / 2;
    const lines = [];
    if (keyword) lines.push({ ...keyword, cx });
    for (const t of (nameSpec.wrap === false ? [text] : wrapText(measurer, text, f, avail))) {
        lines.push({ text: t, font: f, align: 'center', underline: !!nameSpec.underline, cx });
    }
    const lh = measurer.lineHeight(f);
    const h = Math.max(forcedH || 0, spec.size?.h ?? 0, d.minNodeHeight, lines.length * lh + d.padding * 2);
    const top = (h - lines.length * lh) / 2;
    lines.forEach((l, i) => { l.y = top + i * lh; });
    // a call behaviour action carries the rake symbol in its lower right corner
    const icon = spec.icon || (element.isCallBehavior && spec.callBehaviorIcon) || null;
    return { kind: 'labelBox', w, h, lines, padding: d.padding, notch, icon };
}

/** Use case with extension points: name, a separator chord, the heading and one line per extension point. */
export function layoutUseCase(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const nameSpec = spec.name || {};
    const f = font(style.fontSize, { italic: !!(nameSpec.italicIfAbstract && element.isAbstract) });
    const fb = font(style.fontSize, { bold: true });
    const lh = measurer.lineHeight(f);
    const heading = spec.extensionPoints?.compartment || 'extension points';
    const points = (element.extensionPoints || []).map(String);
    const widest = Math.max(measurer.width(element.name ?? '', f), measurer.width(heading, fb), ...points.map((p) => measurer.width(p, f)));
    const w = Math.max(forcedW || 0, d.minNodeWidth, forcedW ? 0 : Math.ceil(widest + d.padding * 5));
    const names = wrapText(measurer, element.name ?? '', f, Math.max(20, w - d.padding * 4));
    const gap = 4;
    const textH = (names.length + 1 + points.length) * lh + gap * 2;
    const h = Math.max(forcedH || 0, d.minNodeHeight, textH + d.padding * 2);
    let y = (h - textH) / 2;
    const lines = [];
    for (const t of names) { lines.push({ text: t, font: f, align: 'center', y }); y += lh; }
    const separatorY = y + gap;
    y = separatorY + gap;
    lines.push({ text: heading, font: fb, align: 'center', y });
    y += lh;
    for (const p of points) { lines.push({ text: p, font: f, align: 'center', y }); y += lh; }
    return { kind: 'usecase', w, h, lines, separatorY, padding: d.padding };
}

/** Collaboration: dashed ellipse, name at the top, a dashed chord under it, roles inside. */
export function layoutCollaboration(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const f = font(style.fontSize, { bold: true });
    const lh = measurer.lineHeight(f);
    const text = element.name ?? '';
    const w = Math.max(forcedW, d.minNodeWidth * 2, Math.ceil(measurer.width(text, f) + d.padding * 6));
    const h = Math.max(forcedH, d.minNodeHeight * 2);
    const y = Math.max(d.padding, h * 0.1);
    return { kind: 'collaboration', w, h, lines: [{ text, font: f, align: 'center', y }], separatorY: y + lh + 4, padding: d.padding, dash: notation.lineStyles?.dashed || [6, 4] };
}

/** Fixed-size glyph. Size: view w/h, else notation size; label (if the notation asks for one) sits outside. */
export function layoutSymbol(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const size = typeof spec.size === 'number' ? { w: spec.size, h: spec.size } : (spec.size || {});
    let w = forcedW || size.w || 24;
    let h = forcedH || size.h || 24;
    if (spec.shape === 'bar') {
        const t = spec.thickness ?? 5;
        if (!forcedW && !forcedH) { w = 120; h = t; }
        else if (w >= h) h = Math.max(h, t);
        else w = Math.max(w, t);
    }
    // an expansion node is a row of cells along the region border; turned sideways it keeps its proportions
    if (spec.shape === 'expansionNode' && forcedH > forcedW) { w = forcedW || size.h || 12; h = forcedH; }
    let label = null;
    const position = spec.label?.position;
    const text = ctx.labelText ?? displayName(element, spec);
    if (position && text) {
        const ext = notation.layout?.externalLabel || {};
        const gap = ext.gap ?? 4;
        const f = font(style.fontSize);
        const lh = measurer.lineHeight(f);
        const lines = wrapText(measurer, text, f, ext.maxWidth ?? 140).map((t) => ({ text: t, font: f }));
        const lw = Math.max(0, ...lines.map((l) => measurer.width(l.text, f)));
        if (position === 'below') {
            lines.forEach((l, i) => { l.x = w / 2; l.y = h + gap + i * lh; l.align = 'center'; });
            label = { lines, bounds: { x: w / 2 - lw / 2, y: h + gap, w: lw, h: lines.length * lh } };
        } else {
            const top = (h - lines.length * lh) / 2;
            lines.forEach((l, i) => { l.x = w + gap; l.y = top + i * lh; l.align = 'left'; });
            label = { lines, bounds: { x: w + gap, y: top, w: lw, h: lines.length * lh } };
        }
    }
    return {
        kind: 'symbol', symbol: spec.shape, w, h, label, text: spec.text || '', textFont: font(style.fontSize, { bold: true }),
        textLineHeight: measurer.lineHeight(font(style.fontSize)), ...(spec.cells ? { cells: spec.cells } : {}),
    };
}

/**
 * Subject (name top-inside) or partition / swimlane (header band; horizontal lanes get the band on the left).
 * spec.lines: what stands at the top inside instead of the name alone (textRows), one line each.
 * spec.radius rounds the corners; spec.header.turned writes the name of a horizontal lane upwards along its band, which
 * then is as wide as the header is high (and grows when the name wraps); header.asHolder: a lane in a pool lies as the
 * pool does, whatever its own orientation (layout.js).
 */
export function layoutContainer(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const band = spec.shape === 'swimlane';
    const bold = band ? spec.header?.bold !== false : spec.name?.bold !== false;
    const f = font(style.fontSize, { bold });
    const text = element.name ?? '';
    const lh = measurer.lineHeight(f);
    const rows = !band && spec.lines ? textRows(element, spec.lines, { notation, measurer, base: style.fontSize }) : null;
    const textW = rows ? Math.max(0, ...rows.map((row) => measurer.width(row.text, row.font))) : measurer.width(text, f);
    const horizontal = band && element.orientation === 'horizontal';
    const headerH = band ? (spec.header?.h ?? notation.layout?.container?.headerHeight ?? 28) : (rows ? rowsHeight(measurer, rows) : lh) + d.padding;
    const radius = spec.radius ? { radius: spec.radius } : {};
    if (horizontal && spec.header?.turned) {
        const h = Math.max(forcedH, d.minNodeHeight);
        const wrapped = text ? wrapText(measurer, text, f, Math.max(20, h - d.padding * 2)) : [];
        const headerW = Math.max(headerH, wrapped.length * lh + d.padding);
        const lines = wrapped.map((row, i) => ({ text: row, font: f, align: 'center', turned: true, cx: (headerW - wrapped.length * lh) / 2 + i * lh, y: h / 2 }));
        return { kind: 'container', w: Math.max(forcedW, headerW + d.minNodeWidth), h, band, horizontal, headerH, headerW, lines, padding: d.padding, ...radius };
    }
    const headerW = horizontal ? Math.ceil(textW + d.padding * 2) : 0;
    const w = Math.max(forcedW, d.minNodeWidth, Math.ceil(textW + d.padding * 2), headerW + d.minNodeWidth * (horizontal ? 1 : 0));
    const h = Math.max(forcedH, (horizontal ? 0 : headerH) + d.minNodeHeight);
    let line;
    if (horizontal) line = { text, font: f, align: 'left', y: (h - lh) / 2 };
    else if (band) line = { text, font: f, align: 'center', y: (headerH - lh) / 2 };
    else line = { text, font: f, align: 'center', y: d.padding / 2 + 2 };
    let y = d.padding / 2 + 2;
    for (const row of rows || []) { row.y = y; y += measurer.lineHeight(row.font); }
    // spec.line: the outline is drawn in that line style (a boundary is dashed)
    const dash = spec.line && spec.line !== 'solid' ? (notation.lineStyles?.[spec.line] || [6, 4]) : null;
    return { kind: 'container', w, h, band, horizontal, headerH, headerW, lines: rows || (text ? [line] : []), padding: d.padding, ...(dash ? { dash } : {}), ...radius };
}

/** Package: folder with a tab. Showing members → the name sits in the tab; otherwise it is centred in the body. */
export function layoutPackage(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const f = font(style.fontSize, { bold: spec.name?.bold !== false });
    const lh = measurer.lineHeight(f);
    const text = element.name ?? '';
    const textW = measurer.width(text, f);
    const nameInTab = Array.isArray(element.members) && element.members.length > 0;
    const tabH = nameInTab ? lh + 6 : (spec.tab?.h ?? 16);
    const tabW = nameInTab ? Math.ceil(textW + d.padding * 2) : (spec.tab?.w ?? 40);
    const keyword = nameInTab ? null : keywordLine(element, spec, notation, style.fontSize);
    const bodyLines = (keyword ? 1 : 0) + 1;
    const w = Math.max(forcedW, d.minNodeWidth, nameInTab ? tabW + 24 : Math.ceil(Math.max(textW, keyword ? measurer.width(keyword.text, keyword.font) : 0) + d.padding * 2));
    const h = Math.max(forcedH, tabH + Math.max(d.minNodeHeight, nameInTab ? 0 : bodyLines * lh + d.padding * 2));
    const lines = [];
    if (nameInTab) {
        lines.push({ text, font: f, align: 'left', y: 3 });
    } else {
        let y = tabH + (h - tabH - bodyLines * lh) / 2;
        if (keyword) { lines.push({ ...keyword, y }); y += lh; }
        lines.push({ text, font: f, align: 'center', y });
    }
    return { kind: 'package', w, h, tabW, tabH, nameInTab, lines, padding: d.padding };
}

/** Deployment node / device / execution environment: a 3-D box; keyword and name at the top of the front face. */
export function layoutNode3d(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const depth = spec.depth ?? 10;
    const lines = nameLines(element, spec, notation, style.fontSize);
    let contentW = 0;
    let y = depth + d.compartmentPadding;
    for (const l of lines) {
        contentW = Math.max(contentW, measurer.width(l.text, l.font));
        l.y = y;
        y += measurer.lineHeight(l.font);
    }
    const w = Math.max(forcedW, d.minNodeWidth + depth, Math.ceil(contentW + d.padding * 2 + depth));
    const h = Math.max(forcedH, y + d.compartmentPadding, d.minNodeHeight + depth);
    const hasMembers = Array.isArray(element.members) && element.members.length > 0;
    if (!hasMembers && h > y + d.compartmentPadding) {
        // nothing nested: centre the label on the front face
        const shift = (h - depth - (y - depth - d.compartmentPadding)) / 2 - d.compartmentPadding;
        for (const l of lines) l.y += Math.max(0, shift);
    }
    for (const l of lines) l.cx = (w - depth) / 2;
    return { kind: 'node3d', w, h, depth, lines, padding: d.padding };
}

/** Interaction use ("ref") or inline interaction ("sd") drawn as a node: frame with a pentagon tab and the name. */
export function layoutFrameBox(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const bold = font(style.fontSize, { bold: true });
    const f = font(style.fontSize);
    const lh = measurer.lineHeight(f);
    const tabText = spec.tabText ?? (element.kind === 'fragment' ? (element.operator || 'sd') : (spec.tab?.text && !spec.tab.text.includes('{') ? spec.tab.text : 'ref'));
    const tab = { text: tabText, font: bold, w: Math.ceil(measurer.width(tabText, bold) + 12 + 8), h: lh + 6, cut: 8, padding: 6 };
    const name = element.name ?? element.ref ?? '';
    const w = Math.max(forcedW, d.minNodeWidth, tab.w + 24, forcedW ? 0 : Math.ceil(measurer.width(name, f) + d.padding * 2));
    const texts = wrapText(measurer, name, f, Math.max(20, w - d.padding * 2));
    const h = Math.max(forcedH, tab.h + texts.length * lh + d.padding * 2);
    const top = Math.max(tab.h + 4, (h - texts.length * lh) / 2);
    const lines = texts.map((t, i) => ({ text: t, font: f, align: 'center', y: top + i * lh }));
    return { kind: 'frameBox', w, h, tab, lines, padding: d.padding };
}

/** Activity region (expansion / interruptible): dashed rounded outline; the keyword (expansion mode) and name sit top-left. */
export function layoutRegionBox(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const f = font(style.fontSize);
    const lh = measurer.lineHeight(f);
    const texts = [];
    const keyword = spec.keywordFrom ? element[spec.keywordFrom] : spec.keyword;
    if (keyword) texts.push({ text: formatStereotypes([keyword], notation.guillemets), font: f });
    if (element.name) texts.push({ text: element.name, font: font(style.fontSize, { bold: true }) });
    const lines = texts.map((t, i) => ({ ...t, align: 'left', y: d.padding / 2 + 2 + i * lh }));
    const widest = Math.max(0, ...lines.map((l) => measurer.width(l.text, l.font)));
    const w = Math.max(forcedW, d.minNodeWidth * 2, Math.ceil(widest + d.padding * 3));
    const h = Math.max(forcedH, d.minNodeHeight * 2, lines.length * lh + d.padding * 2);
    return { kind: 'regionBox', w, h, radius: spec.radius ?? 12, dash: notation.lineStyles?.[spec.line || 'dashed'] || [6, 4], lines, padding: d.padding + 4 };
}

/**
 * A custom shape: the size its definition was drawn at unless the node says otherwise; the element's name goes
 * where the definition wants it (centre, below, nowhere). ctx.shapes = id → definition (document.shapes).
 * An element whose definition is missing is laid out as a box that says so.
 */
export function layoutCustom(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0, shapes = null } = ctx;
    const d = defaults(notation);
    const definition = shapes?.get(element.shape) || null;
    const w = forcedW || definition?.w || d.minNodeWidth;
    const h = forcedH || definition?.h || d.minNodeHeight;
    const position = definition ? (definition.label || 'center') : 'center';
    const text = definition ? (element.name || '') : (element.name || element.shape || '?');
    const f = font(style.fontSize);
    const lh = measurer.lineHeight(f);
    let label = null;
    let lines = [];
    if (text && position === 'below') {
        const ext = notation.layout?.externalLabel || {};
        const gap = ext.gap ?? 4;
        const rows = wrapText(measurer, text, f, ext.maxWidth ?? 140).map((t) => ({ text: t, font: f }));
        const lw = Math.max(0, ...rows.map((l) => measurer.width(l.text, f)));
        rows.forEach((l, i) => { l.x = w / 2; l.y = h + gap + i * lh; l.align = 'center'; });
        label = { lines: rows, bounds: { x: w / 2 - lw / 2, y: h + gap, w: lw, h: rows.length * lh } };
    } else if (text && position !== 'none') {
        const rows = wrapText(measurer, text, f, Math.max(20, w - d.padding * 2));
        const top = (h - rows.length * lh) / 2;
        lines = rows.map((t, i) => ({ text: t, font: f, align: 'center', y: top + i * lh }));
    }
    return { kind: 'custom', w, h, definition, outline: definition?.outline || 'rect', labelPosition: position, label, lines, padding: d.padding };
}

/** `{technology}`, `{: |technology}` or `{(|unit|)}`: the property, with what stands before and after it when it has a value. */
const PLACE = /\{(?:([^{}|]*)\|)?([A-Za-z]+)(?:\|([^{}|]*))?\}/g;

/**
 * The lines of text a legend entry asks for, one entry each: { field } = a property, { pattern } = a text with places
 * for properties ("[{c4Type}{: |technology}]"; without a value in any of them the line is left out), { text } = the
 * same on every element; with bold, italic, size (points added to the font size), align, prefix, and rule = a line is
 * drawn above it (rule: "<part>" = above the first line shown of those that name the same part, so a part whose first
 * property is empty still has its line). otherwise = what a field or a pattern says when it has no value.
 * notation.valueNames.<property> says how the values of a property with a list of values are written.
 * @returns {{ text, font, align, field?, rule? }[]} wrapped to `width` when one is given
 */
export function textRows(element, entries, { notation, measurer, base, width = 0 }) {
    const shown = (name) => {
        const value = element[name];
        if (value === undefined || value === null || String(value) === '') return '';
        return String(notation.valueNames?.[name]?.[value] ?? value);
    };
    const rows = [];
    const begun = new Set();                   // the parts that have their line
    for (const entry of entries) {
        let text = entry.text ?? '';
        if (entry.pattern) {
            let known = false;
            text = entry.pattern.replace(PLACE, (_, before, name, after) => {
                const value = shown(name);
                if (value) known = true;
                return value ? `${before ?? ''}${value}${after ?? ''}` : '';
            });
            if (!known) text = entry.otherwise ?? '';
        } else if (entry.field) {
            text = shown(entry.field) || (entry.otherwise ?? '');
        }
        if (!text) continue;
        const ruled = !!entry.rule && !begun.has(entry.rule) && rows.length > 0;
        if (typeof entry.rule === 'string') begun.add(entry.rule);
        const f = font(Math.max(6, base + (entry.size ?? 0)), { bold: !!entry.bold, italic: !!entry.italic });
        const texts = width > 0 ? wrapText(measurer, `${entry.prefix || ''}${text}`, f, width) : [`${entry.prefix || ''}${text}`];
        texts.forEach((line, i) => rows.push({ ...(entry.field ? { field: entry.field } : {}), text: line, font: f, align: entry.align || 'center', ...(ruled && i === 0 ? { rule: true } : {}) }));
    }
    return rows;
}

const rowsHeight = (measurer, rows) => rows.reduce((sum, row) => sum + measurer.lineHeight(row.font), 0);

/**
 * The small drawings on a drawn shape: spec.marks = [{ by, drawings | drawing, at, dx, dy }]. `by` names a property:
 * one with a list of values picks one of `drawings` (a value without one shows nothing), a yes / no property shows
 * `drawing`. at = center, topLeft, topRight or bottom (several there stand side by side). A mark keeps its size.
 */
function layoutMarks(element, spec) {
    const chosen = [];
    for (const mark of spec.marks || []) {
        const value = element[mark.by];
        const definition = mark.drawings ? mark.drawings[value] : value ? mark.drawing : null;
        if (definition) chosen.push({ definition, at: mark.at || 'center', dx: mark.dx ?? 0, dy: mark.dy ?? 0, w: definition.w, h: definition.h });
    }
    const highest = (...places) => Math.max(0, ...chosen.filter((mark) => places.includes(mark.at)).map((mark) => mark.h));
    const edge = 5;
    return {
        marks: chosen,
        /** What the marks at the top and at the bottom take from the room of the text. */
        top: highest('topLeft', 'topRight') ? highest('topLeft', 'topRight') + edge : 0,
        bottom: highest('bottom') ? highest('bottom') + edge : 0,
        place(w, h) {
            const row = chosen.filter((mark) => mark.at === 'bottom');
            let x = (w - row.reduce((sum, mark) => sum + mark.w, 0) - (row.length - 1) * 4) / 2;
            return chosen.map((mark) => {
                const at = { definition: mark.definition, w: mark.w, h: mark.h };
                if (mark.at === 'topLeft') Object.assign(at, { x: edge, y: edge });
                else if (mark.at === 'topRight') Object.assign(at, { x: w - edge - mark.w, y: edge });
                else if (mark.at === 'bottom') { Object.assign(at, { x, y: h - edge + 2 - mark.h }); x += mark.w + 4; }
                else Object.assign(at, { x: (w - mark.w) / 2, y: (h - mark.h) / 2 });
                return { ...at, x: at.x + mark.dx, y: at.y + mark.dy };
            });
        },
    };
}

/** The side of a drawing that is free for its name (label "beside"): across from its only pin, else the first side no pin is on. */
function freeSide({ pins, w, h }) {
    const taken = Object.values(pins || {}).map(([x, y]) => sideOfRect({ x: 0, y: 0, w, h }, { x, y }));
    if (taken.length === 1 && taken[0]) return { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[taken[0]];
    return ['right', 'bottom', 'top', 'left'].find((side) => !taken.includes(side)) || 'bottom';
}

/**
 * A shape drawn from its legend entry, in the step language of custom shapes: spec.drawing (one drawing) or
 * spec.drawings[element[spec.by]] (one per value of a property — the kinds of step of a flowchart, of device of a
 * network; with a yes / no property: spec.drawing for no, drawings.true for yes). A drawing: { w, h, ops, outline,
 * label: 'center' | 'below' | 'beside' (on a side without a pin) | 'free' (below, or on another side when a line leaves
 * there: layout/name-places.js; lines then meet the symbol itself, not symbol and name as one block) | 'none',
 * inset: { x, y } = the part of its width / height on each side the text keeps out of, textAt = where the middle of the
 * text is (0 … 1 of the height; 'top', 'bottom' = as far up or down as the inset lets it), size = the size it has with
 * no text to make room for, square = as wide as tall, solid = marks on it are filled with the colour of its lines,
 * pins = { name: [x, y] } where lines may be joined to it, fixedTop = so much of its height at the top keeps its size
 * when the node grows (the lid of a database, the head of a person): the text stands in the rest, of which inset.y and
 * textAt are then parts }. With the text inside, the node is as large as the text needs.
 *   spec.lines      the lines of text (textRows); without it: the name, or the property spec.field
 *   spec.marks      small drawings on it, chosen by other properties (layoutMarks)
 *   spec.rotateBy   a property that turns the drawing clockwise by 90, 180 or 270 degrees; its text stays upright
 *   spec.dashedBy   a yes / no property that makes its lines dashed
 *   spec.lineEnds   "drawing": with the name below, lines from the side reach the drawing (else the box around both)
 */
export function layoutDrawn(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const chosen = (spec.by && spec.drawings?.[element[spec.by]]) || spec.drawing || Object.values(spec.drawings || {})[0] || null;
    const definition = spec.rotateBy ? turned(chosen, Math.round(Number(element[spec.rotateBy] || 0) / 90)) : chosen;
    const position = definition?.label || spec.label || 'center';
    const rowsFor = (width) => textRows(element, spec.lines || [{ field: spec.field || 'name', bold: !!spec.bold }], { notation, measurer, base: style.fontSize, width });
    const baseW = definition?.size?.w ?? spec.size?.w ?? definition?.w ?? d.minNodeWidth;
    const baseH = definition?.size?.h ?? spec.size?.h ?? definition?.h ?? d.minNodeHeight;
    const marks = layoutMarks(element, spec);
    let w = forcedW || baseW;
    let h = forcedH || baseH;
    let label = null;
    let lines = [];
    if (['below', 'beside', 'free'].includes(position)) {
        const ext = notation.layout?.externalLabel || {};
        const gap = ext.gap ?? 4;
        const rows = rowsFor((position === 'free' && spec.maxTextWidth) || (ext.maxWidth ?? 140));
        if (rows.length) {
            const side = position === 'beside' ? freeSide(definition) : 'bottom';
            const lw = Math.max(0, ...rows.map((l) => measurer.width(l.text, l.font)));
            const lh = rowsHeight(measurer, rows);
            const x = side === 'right' ? w + gap : side === 'left' ? -gap - lw : w / 2 - lw / 2;
            const top = side === 'bottom' ? h + gap : side === 'top' ? -gap - lh : (h - lh) / 2;
            let y = top;
            for (const row of rows) {
                row.align = side === 'right' ? 'left' : side === 'left' ? 'right' : 'center';
                row.x = side === 'right' ? x : side === 'left' ? x + lw : w / 2;
                row.y = y;
                y += measurer.lineHeight(row.font);
            }
            label = { lines: rows, bounds: { x, y: top, w: lw, h: lh } };
        }
    } else if (position !== 'none') {
        const keepX = 1 - 2 * (definition?.inset?.x ?? 0);
        const keepY = 1 - 2 * (definition?.inset?.y ?? 0);
        const rows = rowsFor(forcedW ? Math.max(20, forcedW * keepX - d.padding * 2) : (spec.maxTextWidth ?? 180));
        if (rows.length) {
            const textW = Math.max(0, ...rows.map((row) => measurer.width(row.text, row.font)));
            const textH = rowsHeight(measurer, rows);
            const taken = marks.top + marks.bottom;
            const fixed = definition?.fixedTop ?? 0;
            if (!forcedW) w = Math.max(baseW, Math.ceil((textW + d.padding * 2) / keepX));
            if (!forcedH) h = Math.max(baseH, Math.ceil((textH + d.padding) / keepY) + taken + fixed);
            if (definition?.square && !forcedW && !forcedH) { w = Math.max(w, h); h = w; }
            // the text stands in the middle of the shape as long as that keeps it clear of the marks
            const rest = h - fixed;
            const out = rest * (definition?.inset?.y ?? 0) + d.padding;
            const middle = fixed + (definition?.textAt === 'top' ? out : definition?.textAt === 'bottom' ? rest - out - textH : rest * (definition?.textAt ?? 0.5) - textH / 2);
            let y = Math.max(marks.top, Math.min(middle, h - marks.bottom - textH));
            if (!taken) y = middle;
            for (const row of rows) { row.y = y; y += measurer.lineHeight(row.font); }
            lines = rows;
        }
    }
    const terminals = definition?.pins ? Object.fromEntries(Object.entries(definition.pins).map(([name, [x, y]]) => [name, { x: (x * w) / definition.w, y: (y * h) / definition.h }])) : null;
    return {
        kind: 'custom', w, h, definition, outline: definition?.outline || 'rect', labelPosition: position, label, lines, padding: d.padding,
        ...(marks.marks.length ? { marks: marks.place(w, h), solid: !!definition?.solid } : {}),
        ...(spec.dashedBy && element[spec.dashedBy] ? { dashed: true } : {}),
        ...(terminals ? { terminals } : {}),
    };
}

/**
 * Entity of an ER diagram: a header with the name, then one row per attribute, in columns that line up (the keys
 * the attribute is part of, its name, its type). A column that no row uses takes no room. ctx as layoutCompartmentBox.
 */
export function layoutEntityTable(element, spec, ctx) {
    const { notation, style, measurer, view = {}, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const base = style.fontSize;
    const header = nameLines(element, spec, notation, base);
    const plain = font(base);
    const lh = measurer.lineHeight(plain);
    const order = spec.columns || ['keys', 'name', 'type'];
    const gap = spec.columnGap ?? 12;
    const shown = view.compartments?.attributes === false ? [] : (element.attributes || []);
    const table = shown.map((attribute) => {
        const cells = formatColumn(attribute, spec.marks);
        const primary = (attribute.keys || []).includes('PK');
        return order.map((key) => ({ key, text: String(cells[key] || ''), font: key === 'name' && primary && spec.primaryKeyBold ? font(base, { bold: true }) : plain }));
    });
    const widths = order.map((_, i) => Math.max(0, ...table.map((cells) => (cells[i].text ? measurer.width(cells[i].text, cells[i].font) : 0))));
    const used = widths.filter((cw) => cw > 0);
    const tableW = used.reduce((sum, cw) => sum + cw, 0) + Math.max(0, used.length - 1) * gap;
    const headerW = Math.max(0, ...header.map((l) => measurer.width(l.text, l.font)));
    const w = Math.max(forcedW, d.minNodeWidth, Math.ceil(Math.max(headerW, tableW) + d.padding * 2));

    let y = d.compartmentPadding;
    for (const line of header) { line.y = y; y += measurer.lineHeight(line.font); }
    const headerH = y + d.compartmentPadding;
    const xs = [];
    let x = d.padding;
    for (const cw of widths) { xs.push(x); if (cw > 0) x += cw + gap; }
    y = headerH + (table.length ? d.compartmentPadding : 0);
    const rows = table.map((cells) => {
        const row = { y, cells: cells.map((cell, i) => ({ ...cell, x: xs[i] })).filter((cell) => cell.text) };
        y += lh;
        return row;
    });
    if (table.length) y += d.compartmentPadding;
    const h = Math.max(forcedH, d.minNodeHeight, y);
    if (!table.length && h > headerH) {
        // nothing but the name: it sits in the middle of the box
        const shift = (h - headerH) / 2;
        for (const line of header) line.y += shift;
    }
    return {
        kind: 'entityTable', w, h, rounded: !!(element.isWeak && spec.weakRounded), radius: spec.radius ?? 10,
        header: { lines: header, height: table.length ? headerH : h }, rows, padding: d.padding,
    };
}

/**
 * Row of a Gantt chart: its bar. The rectangle is given (ctx.forcedW / forcedH: from the dates); ctx.ganttRow says
 * whether it is a task, a summary task or a milestone and how far it is done.
 */
export function layoutGanttBar(element, spec, ctx) {
    const { style, measurer, forcedW = 0, forcedH = 0, ganttRow = null, ganttPaint = {} } = ctx;
    const f = font(style.fontSize - 1);
    const text = String(ganttRow?.assignee ?? '');
    return {
        kind: 'ganttBar', w: forcedW || 16, h: forcedH || 16, variant: ganttRow?.kind || (element.kind === 'milestone' ? 'milestone' : 'task'),
        progress: ganttRow?.progress ?? 0, radius: spec.radius ?? 3, lines: [],
        fill: element.style?.fill || ganttPaint.bar || style.fill, done: ganttPaint.progress || style.stroke,
        side: text ? { text, font: f, tw: measurer.width(text, f), lh: measurer.lineHeight(f) } : null,
    };
}

/**
 * Gate of a logic circuit. The body is one of four outlines (spec.bodies: and, or, xor, triangle); a negating type
 * has a small circle at its output. Inputs are evenly spaced down the left, each on a short line that reaches the
 * body (for a curved back: the curve), the output is in the middle of the right. content.pins = where the wires
 * meet the part, in the node's own coordinates; the lines and the circle lie outside the node's rectangle.
 */
export function layoutLogicGate(element, spec, ctx) {
    const { style, measurer, forcedW = 0, forcedH = 0, rules = null } = ctx;
    const pins = pinsOf(element, rules) || { inputs: ['in1', 'in2'], outputs: ['out'] };
    const n = pins.inputs.length;
    const body = spec.bodies?.[element.gateType || 'and'] || 'and';
    const w = Math.max(forcedW, spec.width ?? 56);
    const h = Math.max(forcedH, spec.height ?? 40, n * (spec.pinPitch ?? 16));
    const stub = spec.stub ?? 14;
    const bubble = isNegated(element, rules) ? (spec.bubble ?? 4) : 0;
    const gap = body === 'xor' ? (spec.xorGap ?? 6) : 0;
    const curved = body === 'or' || body === 'xor';
    const bulge = w * 0.25;
    // where the back of the body is at height y: a curved back bulges inwards in the middle
    const back = (y) => (curved ? 2 * (y / h) * (1 - y / h) * bulge : 0);
    const inputs = pins.inputs.map((name, i) => {
        const y = (h * (i + 0.5)) / n;
        return { name, x: -stub - gap, y, to: back(y) - gap };
    });
    const outFrom = w + bubble * 2;
    const output = { name: pins.outputs[0], x: outFrom + stub, y: h / 2, from: outFrom };
    const f = font(style.fontSize - 1);
    const lh = measurer.lineHeight(f);
    const text = String(element.name ?? '');
    const tw = text ? measurer.width(text, f) : 0;
    const label = text ? { lines: [{ text, font: f, x: w / 2, y: h + 4, align: 'center' }], bounds: { x: w / 2 - tw / 2, y: h + 4, w: tw, h: lh } } : null;
    const points = Object.fromEntries([...inputs, output].map((pin) => [pin.name, { x: pin.x, y: pin.y }]));
    return {
        kind: 'logicGate', w, h, body, bulge, bubble, gap, inputs, output, label, lines: [], pins: points,
        reach: { x: -stub - gap, y: 0, w: outFrom + stub * 2 + gap, h },
    };
}

/** Terminal of a logic circuit: a tag with the signal's name whose tip points into the circuit (input) or is entered from it (output). */
export function layoutLogicTerminal(element, spec, ctx) {
    const { style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const f = font(style.fontSize);
    const lh = measurer.lineHeight(f);
    const text = String(element.name ?? '');
    const h = Math.max(forcedH, spec.height ?? 24, lh + 6);
    const tip = h / 2;
    const w = Math.max(forcedW, spec.minWidth ?? 40, Math.ceil(measurer.width(text, f) + 16 + tip));
    const out = spec.direction === 'out';
    const cx = out ? (w - tip) / 2 : tip + (w - tip) / 2;
    return {
        kind: 'logicTerminal', w, h, out, tip, lines: [{ text, font: f, y: (h - lh) / 2, align: 'center', cx }],
        pins: out ? { out: { x: w, y: h / 2 } } : { in: { x: 0, y: h / 2 } },
    };
}

/**
 * Flip-flop or block of a logic circuit: a box with the names of its pins inside along both edges and its name at
 * the top. A clock pin (spec.clockPins) has a small triangle; a pin whose name starts with / is shown without the
 * slash and with a bar over it.
 */
export function layoutLogicBlock(element, spec, ctx) {
    const { style, measurer, forcedW = 0, forcedH = 0, rules = null } = ctx;
    const pins = pinsOf(element, rules) || { inputs: ['in'], outputs: ['out'] };
    const f = font(style.fontSize - 1);
    const bold = font(style.fontSize, { bold: true });
    const lh = measurer.lineHeight(f);
    const title = String(element.name ?? '');
    const head = title ? measurer.lineHeight(bold) + 8 : 6;
    const pitch = spec.pinPitch ?? 24;
    const stub = spec.stub ?? 14;
    const rows = Math.max(pins.inputs.length, pins.outputs.length, 1);
    const clocks = new Set(spec.clockPins || []);
    const shown = (name) => (name.startsWith('/') ? name.slice(1) : name);
    const widest = (names) => Math.max(0, ...names.map((name) => measurer.width(shown(name), f) + (clocks.has(name) ? 9 : 0)));
    const w = Math.max(forcedW, spec.minWidth ?? 72, Math.ceil(widest(pins.inputs) + widest(pins.outputs) + 30), Math.ceil(measurer.width(title, bold) + 16));
    const h = Math.max(forcedH, head + rows * pitch + 4);
    const place = (names, side) => names.map((name, i) => {
        const y = head + ((h - head - 4) * (i + 0.5)) / names.length;
        return { name, label: shown(name), negated: name.startsWith('/'), clock: clocks.has(name), side, y, tw: measurer.width(shown(name), f), x: side === 'in' ? -stub : w + stub };
    });
    const inputs = place(pins.inputs, 'in');
    const outputs = place(pins.outputs, 'out');
    return {
        kind: 'logicBlock', w, h, title: title ? { text: title, font: bold, y: 4, align: 'center' } : null, inputs, outputs, font: f, lh, lines: [],
        pins: Object.fromEntries([...inputs, ...outputs].map((pin) => [pin.name, { x: pin.x, y: pin.y }])),
        reach: { x: -stub, y: 0, w: w + stub * 2, h },
    };
}

/**
 * Card: a box with some properties of the element, one line each, centred (spec.lines: which, and how — see textRows).
 * A property that is empty takes no line. A line with `rule` starts a new part of the card: a line is drawn above it,
 * and the text begins at the top instead of standing in the middle. spec.dashedBy names a boolean property that makes
 * the outline dashed (a vacant position of an organisation chart). spec.wrap: a text that is wider than the card (its
 * given width, else spec.maxWidth) goes on in the next line (a card of a board).
 */
export function layoutCard(element, spec, ctx) {
    const { notation, style, measurer, forcedW = 0, forcedH = 0 } = ctx;
    const d = defaults(notation);
    const room = Math.max(40, (forcedW || spec.maxWidth || 200) - d.padding * 3);
    const lines = textRows(element, spec.lines || [{ field: 'name', bold: true }], { notation, measurer, base: style.fontSize, width: spec.wrap ? room : 0 });
    const parts = lines.filter((line) => line.rule).length;
    const contentW = Math.max(0, ...lines.map((l) => measurer.width(l.text, l.font)));
    const textH = rowsHeight(measurer, lines) + parts * d.compartmentPadding * 2;
    const w = Math.max(forcedW, spec.minWidth ?? d.minNodeWidth, Math.ceil(contentW + d.padding * 3));
    const h = Math.max(forcedH, spec.minHeight ?? d.minNodeHeight, Math.ceil(textH + d.padding * 2));
    const rules = [];
    let y = parts ? d.padding : (h - textH) / 2;
    for (const line of lines) {
        if (line.rule) { rules.push(y + d.compartmentPadding); y += d.compartmentPadding * 2; }
        line.y = y;
        y += measurer.lineHeight(line.font);
    }
    return {
        kind: 'card', w, h, rounded: !!spec.rounded, radius: spec.radius ?? 6, lines, padding: d.padding, dashed: !!(spec.dashedBy && element[spec.dashedBy]),
        ...(rules.length ? { rules } : {}),
    };
}

/**
 * Directions (radians, y down) for `count` things around a centre, kept `clear` radians away from every direction
 * in `avoid`. They are spread over the free arcs in proportion to their length; with nothing to avoid the first one
 * is straight above.
 */
export function spreadAngles(count, avoid = [], clear = 0.4) {
    if (count <= 0) return [];
    const STEPS = 360;
    const step = (Math.PI * 2) / STEPS;
    const blocked = new Array(STEPS).fill(false);
    for (const angle of avoid) {
        const at = Math.round(angle / step);
        const reach = Math.ceil(clear / step);
        for (let k = -reach; k <= reach; k += 1) blocked[(((at + k) % STEPS) + STEPS) % STEPS] = true;
    }
    const first = blocked.indexOf(true);
    const runs = [];                      // [start step, length in steps] of each free arc
    if (first >= 0) {
        let start = -1;
        for (let k = 1; k <= STEPS; k += 1) {
            const i = (first + k) % STEPS;
            if (!blocked[i] && start < 0) start = first + k;
            if (blocked[i] && start >= 0) { runs.push([start, first + k - start]); start = -1; }
        }
    }
    const free = runs.reduce((sum, run) => sum + run[1], 0);
    if (!runs.length || free < count * 6) {
        // nothing to avoid (or no room left beside it): all the way round, the first one on top
        return Array.from({ length: count }, (_, j) => -Math.PI / 2 + (Math.PI * 2 * j) / count);
    }
    // share out by length (largest remainders), then evenly inside each arc
    const share = runs.map((run) => (run[1] / free) * count);
    const given = share.map(Math.floor);
    let left = count - given.reduce((sum, n) => sum + n, 0);
    const order = share.map((s, i) => [s - Math.floor(s), i]).sort((a, b) => b[0] - a[0]);
    for (let k = 0; left > 0; k += 1, left -= 1) given[order[k % order.length][1]] += 1;
    const out = [];
    runs.forEach(([start, length], i) => { for (let j = 0; j < given[i]; j += 1) out.push((start + (length * (j + 0.5)) / given[i]) * step); });
    return out;
}

const MANY_VALUED = /^(\*|[0-9]+\.\.\*|[0-9]+\.\.(?:[2-9]|[1-9][0-9]+)|[2-9]|[1-9][0-9]+)$/;

/**
 * Entity in Chen notation: a rectangle with the name — double for a weak entity — and its attributes as ellipses
 * around it, each joined to the rectangle by a line. ctx.avoid = the directions in which relationships leave the
 * entity: the ellipses keep away from them. The ellipses lie outside the node's rectangle (content.satellites, in
 * the node's own coordinates); when there are many, the ring they sit on grows until they do not touch.
 */
export function layoutChenEntity(element, spec, ctx) {
    const { notation, style, measurer, view = {}, forcedW = 0, forcedH = 0, avoid = [] } = ctx;
    const d = defaults(notation);
    const base = style.fontSize;
    const header = nameLines(element, spec, notation, base);
    const plain = font(base);
    const lh = measurer.lineHeight(plain);
    const nameW = Math.max(0, ...header.map((l) => measurer.width(l.text, l.font)));
    const textH = header.reduce((sum, l) => sum + measurer.lineHeight(l.font), 0);
    const weak = !!element.isWeak;
    const w = Math.max(forcedW, spec.minWidth ?? 110, Math.ceil(nameW + d.padding * 4));
    const h = Math.max(forcedH, spec.minHeight ?? 44, Math.ceil(textH + d.padding * 2));
    let y = (h - textH) / 2;
    for (const line of header) { line.y = y; y += measurer.lineHeight(line.font); }

    const a = spec.attributes || {};
    const shown = (view.compartments?.attributes === false ? [] : (element.attributes || []))
        .filter((attribute) => !(a.foreignKeys === 'hidden' && (attribute.keys || []).includes('FK')));
    const items = shown.map((attribute) => {
        const text = String(attribute.name ?? '');
        const tw = measurer.width(text, plain);
        const key = (attribute.keys || []).includes('PK');
        return {
            name: text, text, font: plain, tw, rx: Math.max((a.minWidth ?? 56) / 2, tw / 2 + (a.paddingX ?? 12)), ry: lh / 2 + (a.paddingY ?? 6),
            underline: key ? (weak ? 'dashed' : 'solid') : null, dashed: !!attribute.isDerived, double: MANY_VALUED.test(String(attribute.multiplicity ?? '').trim()),
        };
    });
    const satellites = [];
    let reserve = null;
    if (items.length) {
        const angles = spreadAngles(items.length, avoid, ((a.clearAngle ?? 24) * Math.PI) / 180);
        let ringX = w / 2 + (a.gapX ?? 28) + Math.max(...items.map((item) => item.rx));
        let ringY = h / 2 + (a.gapY ?? 24) + items[0].ry;
        // neighbours must not touch: how far apart two ellipses have to be depends on the direction from one to the other
        const spacing = a.spacing ?? 8;
        let grow = 1;
        const n = items.length;
        for (let i = 0; i < (n > 2 ? n : n - 1); i += 1) {
            const j = (i + 1) % n;
            const dx = ringX * (Math.cos(angles[j]) - Math.cos(angles[i]));
            const dy = ringY * (Math.sin(angles[j]) - Math.sin(angles[i]));
            const dist = Math.hypot(dx, dy) || 1;
            const need = (Math.abs(dx) / dist) * (items[i].rx + items[j].rx) + (Math.abs(dy) / dist) * (items[i].ry + items[j].ry) + spacing;
            grow = Math.max(grow, need / dist);
        }
        grow = Math.min(grow, 4);
        ringX *= grow;
        ringY *= grow;
        const centre = { x: w / 2, y: h / 2 };
        const box = { x: 0, y: 0, w, h };
        // the room the ellipses may take wherever they end up: they move round the entity when its relationships do
        const reach = { x: ringX + Math.max(...items.map((item) => item.rx)), y: ringY + items[0].ry };
        reserve = { x: centre.x - reach.x, y: centre.y - reach.y, w: reach.x * 2, h: reach.y * 2 };
        items.forEach((item, i) => {
            const cx = centre.x + ringX * Math.cos(angles[i]);
            const cy = centre.y + ringY * Math.sin(angles[i]);
            const from = rectBorderPoint(box, { x: cx, y: cy });
            const to = ellipseBorderPoint({ x: cx - item.rx, y: cy - item.ry, w: item.rx * 2, h: item.ry * 2 }, centre);
            satellites.push({ ...item, cx, cy, textY: cy - lh / 2, underlineY: cy + lh / 2 - 1, spoke: { x1: from.x, y1: from.y, x2: to.x, y2: to.y } });
        });
    }
    return {
        kind: 'chenEntity', w, h, double: weak, doubleGap: spec.doubleGap ?? 4, lines: header, padding: d.padding,
        satellites, satelliteGap: a.doubleGap ?? 3, reserve,
    };
}

/** Pick the layout routine for a notation shape primitive. */
export function layoutNodeContent(element, spec, ctx) {
    const shape = spec.shape;
    if (shape === 'custom') return layoutCustom(element, spec, ctx);
    if (shape === 'drawn') return layoutDrawn(element, spec, ctx);
    if (shape === 'entityTable') return layoutEntityTable(element, spec, ctx);
    if (shape === 'chenEntity') return layoutChenEntity(element, spec, ctx);
    if (shape === 'card') return layoutCard(element, spec, ctx);
    if (shape === 'ganttBar') return layoutGanttBar(element, spec, ctx);
    if (shape === 'logicGate') return layoutLogicGate(element, spec, ctx);
    if (shape === 'logicTerminal') return layoutLogicTerminal(element, spec, ctx);
    if (shape === 'logicBlock') return layoutLogicBlock(element, spec, ctx);
    const hasMembers = Array.isArray(element.members) && element.members.length > 0;
    if (shape === 'compartmentBox') {
        if (element.kind === 'state' && Array.isArray(element.regions) && element.regions.length) return layoutCompositeState(element, spec, ctx);
        if (hasMembers && (element.kind === 'class' || element.kind === 'component')) return layoutStructured(element, spec, ctx);
        return layoutCompartmentBox(element, spec, ctx);
    }
    if (shape === 'foldedCorner') return layoutNote(element, spec, ctx);
    if (shape === 'regionBox') return layoutRegionBox(element, spec, ctx);
    if (shape === 'packageTab') return layoutPackage(element, spec, ctx);
    if (shape === 'node3d') return layoutNode3d(element, spec, ctx);
    if (shape === 'rect' && spec.onBorder) return layoutSymbol(element, { ...spec, shape: 'square' }, ctx);
    if (SYMBOL_SHAPES.has(shape)) return layoutSymbol(element, spec, ctx);
    if (shape === 'swimlane' || (shape === 'rect' && spec.container)) return layoutContainer(element, spec, ctx);
    if (shape === 'ellipse' && spec.container) return layoutCollaboration(element, spec, ctx);
    if (shape === 'ellipse' && Array.isArray(element.extensionPoints) && element.extensionPoints.length) return layoutUseCase(element, spec, ctx);
    if (element.kind === 'interactionUse' || element.kind === 'fragment') return layoutFrameBox(element, spec, ctx);
    return layoutLabelBox(element, spec, ctx);
}
