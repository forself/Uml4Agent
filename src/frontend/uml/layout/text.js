/**
 * text.js — font specs, text measuring abstraction and wrapping. Pure, no DOM.
 *
 * The engine never touches a canvas directly; a measurer is injected:
 *   browser: createMeasurer((text, font) => ctx.measureText(text).width)
 *   tests:   createFixedMeasurer()  (deterministic widths)
 */

export function font(size, { bold = false, italic = false, mono = false } = {}) {
    return { size, bold: !!bold, italic: !!italic, mono: !!mono };
}

export function createMeasurer(widthFn, { lineHeightFactor = 1.35 } = {}) {
    return {
        width(text, f) { return widthFn(String(text ?? ''), f); },
        lineHeight(f) { return Math.round(f.size * lineHeightFactor); },
    };
}

/** Deterministic measurer for node tests and golden plans: Latin 0.6em, CJK 1.0em, bold +5%. */
export function createFixedMeasurer({ charFactor = 0.6, cjkFactor = 1.0, boldFactor = 1.05, lineHeightFactor = 1.35 } = {}) {
    return createMeasurer((text, f) => {
        let w = 0;
        for (const ch of text) {
            const code = ch.codePointAt(0);
            w += (code >= 0x2E80 ? cjkFactor : charFactor) * f.size;
        }
        return f.bold ? w * boldFactor : w;
    }, { lineHeightFactor });
}

function wrapParagraph(measurer, para, f, maxWidth) {
    const out = [];
    let line = '';
    const tokens = para.match(/\S+\s*/g) || [];
    for (const tok of tokens) {
        const word = tok.trimEnd();
        if (line && measurer.width(line.trimEnd() + ' ' + word, f) > maxWidth && measurer.width(line + word, f) > maxWidth) {
            out.push(line.trimEnd());
            line = '';
        }
        if (measurer.width(word, f) > maxWidth) {
            for (const ch of tok) {
                if (line && measurer.width(line + ch, f) > maxWidth) { out.push(line.trimEnd()); line = ''; }
                line += ch;
            }
        } else {
            line += tok;
        }
    }
    out.push(line.trimEnd());
    return out;
}

/** Wrap text to maxWidth; honours explicit newlines; breaks long tokens (CJK) by character. */
export function wrapText(measurer, text, f, maxWidth) {
    const lines = [];
    for (const para of String(text ?? '').split(/\r?\n/)) {
        if (para.trim() === '') { lines.push(''); continue; }
        lines.push(...wrapParagraph(measurer, para, f, Math.max(1, maxWidth)));
    }
    return lines;
}
