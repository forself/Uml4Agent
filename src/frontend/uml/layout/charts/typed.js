/**
 * typed.js — a text that cannot be read, as it was typed: the place where reading could not go on is underlined, and
 * said below (pure, no DOM).
 */
import { wrapText, font } from '../text.js';
import { unionRects } from '../geometry.js';

/**
 * @param {number} at        where in the text it could not go on
 * @param {object} box       { x, y, width: where its lines wrap, mistake: what is said below, with {line} and {character},
 *                           around: how many lines are shown before and after that place (all of them) }
 * @returns {{ ops: object[], rect: object }}
 */
export function typedText(chart, item, text, at, { x, y: top, width, mistake = '', around = Infinity }) {
    const f = font(chart.style.fontSize);
    const line = chart.measure('0').h;
    const typedLines = text.split('\n');
    const wrong = text.slice(0, at).split('\n').length - 1;
    const ops = [];
    let y = top + 10, wide = 0, start = 0, place = '';
    const put = (part, lead = 0) => {
        ops.push(...chart.text(part, { x: x + 12 + lead, y, align: 'left', valign: 'top' }).ops);
        wide = Math.max(wide, lead + chart.measurer.width(part, f));
    };
    typedLines.forEach((typed, row) => {
        const far = Math.abs(row - wrong);
        if (far <= around) {
            let from = 0;
            // how far in it stands: of YAML that is often what is wrong
            const lead = Math.min(width / 2, chart.measurer.width(/^\s*/.exec(typed)[0], f));
            for (const part of wrapText(chart.measurer, typed, f, width - lead)) {
                const begin = Math.max(from, typed.indexOf(part, from));
                from = begin + part.length;
                put(part, lead);
                const within = at - start - begin;
                // (the end of the text, or a blank that was cut off at the end of a line, is marked behind the last letter)
                if (!place && at <= start + typed.length && (within < part.length || from >= typed.trimEnd().length)) {
                    const before = lead + chart.measurer.width(part.slice(0, Math.max(0, within)), f);
                    const mark = Math.max(7, chart.measurer.width(part.slice(Math.max(0, within), within + 1), f));
                    ops.push({ op: 'line', x1: x + 12 + before, y1: y + line, x2: x + 12 + before + mark, y2: y + line, stroke: '--cl-danger', lineWidth: 3 });
                    place = mistake.replace('{line}', row + 1).replace('{character}', at - start + 1);
                    wide = Math.max(wide, before + mark);
                }
                y += line + 3;
            }
        } else if (far === around + 1) { put('…'); y += line + 3; }
        start += typed.length + 1;
    });
    const rect = { x, y: top, w: Math.max(120, wide + 24), h: y - top + 8 };
    const said = chart.text(place, { x, y: rect.y + rect.h + 4, align: 'left', valign: 'top', italic: true, size: -1 });
    return { ops: [{ op: 'rect', ...rect, stroke: item.style.stroke, fill: item.style.fill, lineWidth: 1, dash: [5, 4] }, ...ops, ...said.ops], rect: unionRects([rect, said.rect].filter(Boolean)) };
}
