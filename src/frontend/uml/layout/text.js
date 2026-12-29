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

/**
 * How many characters of `chars` from `at` on fit a line that begins with `before`. Measuring is what takes the time
 * here, so not every beginning is measured: the search starts at `guess` (what the line before held) and halves the
 * distance once the answer lies between two lengths that were tried.
 */
function fitting(measurer, chars, at, before, f, maxWidth, guess) {
    const fits = (count) => measurer.width(before + chars.slice(at, at + count).join(''), f) <= maxWidth;
    const left = chars.length - at;
    let good = 0;
    let bad = left + 1;
    for (let step = 1, tried = Math.min(Math.max(1, guess), left); tried > good && tried < bad; step *= 2) {
        if (fits(tried)) { good = tried; tried = Math.min(left, tried + step); } else { bad = tried; tried = Math.max(1, tried - step); }
    }
    while (bad - good > 1) {
        const middle = (good + bad) >> 1;
        if (fits(middle)) good = middle; else bad = middle;
    }
    return good;
}

function wrapParagraph(measurer, para, f, maxWidth, keep) {
    const out = [];
    let line = '';
    const tokens = para.match(keep ? /^\s+\S+\s*|\S+\s*/g : /\S+\s*/g) || [];
    for (const tok of tokens) {
        const word = tok.trimEnd();
        if (line && measurer.width(line.trimEnd() + ' ' + word, f) > maxWidth && measurer.width(line + word, f) > maxWidth) {
            out.push(line.trimEnd());
            line = '';
        }
        if (measurer.width(word, f) > maxWidth) {
            const chars = [...tok];
            let guess = Math.floor(maxWidth / Math.max(1, f.size));
            for (let at = 0; at < chars.length;) {
                let count = fitting(measurer, chars, at, line, f, maxWidth, guess);
                if (!count && line) { out.push(line.trimEnd()); line = ''; count = fitting(measurer, chars, at, line, f, maxWidth, guess); }
                count = Math.max(1, count);        // (a line narrower than one character holds that one all the same)
                guess = count;
                line += chars.slice(at, at + count).join('');
                at += count;
                if (at < chars.length) { out.push(line.trimEnd()); line = ''; }
            }
        } else {
            line += tok;
        }
    }
    out.push(line.trimEnd());
    return out;
}

/**
 * Wrap text to maxWidth; honours explicit newlines; breaks long tokens (CJK) by character. The blanks a line begins with
 * are dropped, unless `keep` says that they mean something (a script).
 */
export function wrapText(measurer, text, f, maxWidth, { keep = false } = {}) {
    const lines = [];
    for (const para of String(text ?? '').split(/\r?\n/)) {
        if (para.trim() === '') { lines.push(''); continue; }
        lines.push(...wrapParagraph(measurer, para, f, Math.max(1, maxWidth), keep));
    }
    return lines;
}
