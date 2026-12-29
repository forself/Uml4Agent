/**
 * captions.js — a name with what stands under it, as one block (pure, no DOM).
 *
 * Stages, sets and their overlaps all say the same way what they are: the name, and the text of the item under it.
 */

/** Longer texts end in … : a picture is no place for a page of prose (the form shows all of it). */
const NAME_LINES = 4;
const TEXT_LINES = 10;

/** What is written for an item: its name in bold, then its text; `size` = points the name is larger or smaller. */
export const captionOf = (item, { size = 0, bold = true } = {}) => [
    { value: item.element.name, bold, size, maxLines: NAME_LINES }, { value: item.element.text, maxLines: TEXT_LINES },
];

/**
 * Texts under one another, each wrapped to `width`: [{ value, bold?, size?, maxLines? }].
 * @returns {{ w: number, h: number, put: function }} put(x, y, align) → { ops, rects }: written into a column `width`
 *          wide, x being its left edge, its middle or its right edge as `align` says; rects[i] = what the i-th text
 *          covers, null when it is empty
 */
export function block(chart, texts, width) {
    const rows = texts.map((text) => {
        const how = { bold: !!text.bold, size: text.size || 0, maxLines: text.maxLines || 0 };
        return { value: String(text.value ?? ''), how, size: chart.measure(text.value, { width, ...how }) };
    });
    return {
        w: Math.max(0, ...rows.map((row) => row.size.w)),
        h: rows.reduce((sum, row) => sum + row.size.h, 0),
        put(x, y, align = 'center') {
            const left = align === 'left' ? x : align === 'right' ? x - width : x - width / 2;
            const ops = [];
            let top = y;
            const rects = rows.map((row) => {
                const set = chart.text(row.value, { x: left, y: top, w: width, h: row.size.h, align, valign: 'top', ...row.how });
                ops.push(...set.ops);
                top += row.size.h;
                return set.rect;
            });
            return { ops, rects };
        },
    };
}

/**
 * Whether a word would be cut in two to keep to `width`, or a text that is to stay on one line (`whole`) be broken.
 * (Where words are not set apart — Chinese — a line may end anywhere.)
 */
export function cutsWords(chart, texts, width) {
    return texts.some((text) => (text.whole ? [text.value] : String(text.value ?? '').split(/\s+/))
        .some((word) => word && !/[\u2E80-\uFFFF]/.test(word) && chart.measure(word, { bold: !!text.bold, size: text.size || 0 }).w > width));
}
