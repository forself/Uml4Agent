/**
 * params-edit.js — bring the parameter list of an existing declaration in line with the model.
 *
 *   paramEdits({ model, written, code, member, text, layout, lang, refs }) → { edits, dropped: name[] } | { refused: reason }
 *
 * One parameter at a time: the type, the name or the direction word that differs is replaced, a parameter is put in or
 * taken out; whatever else stands at a parameter (annotations, `final`, defaults, comments, `private` in a TypeScript
 * constructor) stays where it is. The parameters change places only when every one of them is plain, that is, when
 * the list can be written again without losing anything. When none of that leads to what the model says, or the list
 * would not compile, the answer is why (`refused`, a key of code.why.*): the caller leaves the list alone and says so.
 */
import { sameType, renderType, mapTypeText } from './types.js';
import { declares } from './spec.js';
import { paramsText } from './emit.js';

const DIRECTION_WORD = { out: 'out', inout: 'ref' };
const FIELD_WORDS = ['public', 'private', 'protected', 'readonly', 'override'];

const no = (reason) => ({ refused: reason });

/** What it is about a parameter that keeps it from being written again. */
function obstacle(item) {
    if (item.words.some((w) => FIELD_WORDS.includes(w.v)) && !item.words.some((w) => w.v === 'ref')) return 'parameter-property';
    if (item.rest) return 'rest';
    if (item.receiver || item.words.some((w) => w.v === 'this')) return 'receiver';
    if (!item.name) return 'destructured';
    return 'annotation';
}
const firstObstacle = (items) => obstacle(items.find((item) => !item.plain) || items[0]);

/** Longest common subsequence of two name lists as index pairs. */
function commonOrder(a, b) {
    const rows = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) rows[i][j] = a[i] === b[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
    const out = [];
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
        if (a[i] === b[j]) { out.push([i, j]); i += 1; j += 1; } else if (rows[i + 1][j] >= rows[i][j + 1]) i += 1; else j += 1;
    }
    return out;
}

/** What is different about one parameter; an aspect counts only if neither the model nor its written form agrees. */
function differences(p, r, q, lang) {
    const against = (x) => ({
        name: x.name !== q.name,
        direction: declares(lang, 'directions') && (x.direction || 'in') !== (q.direction || 'in'),
        type: declares(lang, 'types') && !sameType(x, q, lang),
    });
    const a = against(p);
    const b = r ? against(r) : a;
    return { name: a.name && b.name, direction: a.direction && b.direction, type: a.type && b.type };
}

export function paramEdits({ model, written = null, code, member, text, layout, lang, refs }) {
    const items = member.paramItems;
    const range = member.paramsRange;
    const wanted = model.params;
    const present = code.params;
    if (!range || member.params.length !== present.length) return no('annotation');
    const readBack = (i) => (written && written.params.length === wanted.length ? written.params[i] : null);
    const typed = declares(lang, 'types');
    const itemOf = present.map((_, j) => items.indexOf(member.params[j].item));

    // 1. which parameter of the model is which of the code
    const partner = new Array(wanted.length).fill(-1);
    const anchors = commonOrder(wanted.map((p) => p.name), present.map((p) => p.name));
    for (const [i, j] of anchors) partner[i] = j;
    const taken = new Set(anchors.map(([, j]) => j));
    const moved = wanted.some((p, i) => partner[i] < 0 && present.some((q, j) => q.name === p.name && !taken.has(j)));
    if (new Set(wanted.map((p) => p.name)).size !== wanted.length) return no('repeated-name');
    if (moved) {
        if (!items.every((item) => item.plain) || !layout.isPlain(range.s, range.e)) return no(firstObstacle(items));
        for (let i = 0; i < wanted.length; i += 1) {
            const j = present.findIndex((q) => q.name === wanted[i].name);
            partner[i] = j;
            if (j >= 0) taken.add(j);
        }
    } else {
        const bounds = [[-1, -1], ...anchors, [wanted.length, present.length]];
        for (let k = 1; k < bounds.length; k += 1) {
            const left = []; for (let i = bounds[k - 1][0] + 1; i < bounds[k][0]; i += 1) left.push(i);
            const right = []; for (let j = bounds[k - 1][1] + 1; j < bounds[k][1]; j += 1) right.push(j);
            if (!left.length || !right.length) continue;
            const alike = (i, j) => typed && !!wanted[i].type && sameType(wanted[i], present[j], lang);
            if (left.length === right.length) {
                for (let n = 0; n < left.length; n += 1) {
                    // another name and another type is another parameter: what is written at the old one would not fit it
                    if (!items[itemOf[right[n]]].plain && !(alike(left[n], right[n]) || (!typed && left.length === 1))) return no(obstacle(items[itemOf[right[n]]]));
                    partner[left[n]] = right[n];
                    taken.add(right[n]);
                }
                continue;
            }
            const sure = left.map((i) => [i, right.filter((j) => alike(i, j))]).filter(([, js]) => js.length === 1 && left.filter((i) => alike(i, js[0])).length === 1).map(([i, js]) => [i, js[0]]);
            const inOrder = sure.every(([, j], n) => n === 0 || j > sure[n - 1][1]);
            if (inOrder) for (const [i, j] of sure) { partner[i] = j; taken.add(j); }
            const lost = right.find((j) => !taken.has(j) && !items[itemOf[j]].plain);
            if (lost !== undefined) return no(obstacle(items[itemOf[lost]]));
        }
    }

    // 2. the edits inside the parameters that stay
    const edits = [];
    const dropped = [];
    const inner = new Map();
    for (let i = 0; i < wanted.length; i += 1) {
        const j = partner[i];
        if (j < 0) continue;
        const p = wanted[i];
        const item = items[itemOf[j]];
        const diff = differences(p, readBack(i), present[j], lang);
        const own = [];
        if (diff.name) {
            if (item.words.some((w) => FIELD_WORDS.includes(w.v)) && lang.dialect === 'typescript') return no('parameter-property');   // it is a field as well
            own.push({ s: item.nameRange.s, e: item.nameRange.e, text: p.name });
            dropped.push(present[j].name);
        }
        if (diff.type) {
            if (item.dims || (item.type && !layout.isPlain(item.type.s, item.type.e)) || (lang.dialect === 'java' && item.type && text.slice(item.type.s, item.type.e).includes('@'))) return no('annotation');
            let card = p.card;
            if (item.mark) {                                               // name?: Type
                if (card === 'optional') card = 'one'; else own.push({ s: item.mark.s, e: item.mark.e, text: '' });
            }
            let type;
            if (item.rest) {
                if (p.card !== 'many') return no('rest');                  // no longer any number of arguments: every call would have to change
                type = lang.dialect === 'java' ? mapTypeText(p.type || lang.untyped, lang)
                    : lang.dialect === 'csharp' ? `${mapTypeText(p.type || lang.untyped, lang)}[]` : renderType(p.type, p.card, lang);
                paramsText({ params: [{ ...p, card: 'one', default: undefined }] }, lang, { refs });
            } else {
                type = renderType(p.type, card, lang);
                paramsText({ params: [{ ...p, card, default: undefined }] }, lang, { refs });
            }
            if (item.type) { if (text.slice(item.type.s, item.type.e) !== type) own.push({ s: item.type.s, e: item.type.e, text: type }); }
            else own.push({ s: item.nameRange.e, e: item.nameRange.e, text: `: ${type}` });
        }
        if (diff.direction) {
            const word = item.words.find((w) => w.v === 'ref' || w.v === 'out');
            if (item.words.some((w) => w !== word) || item.hasDefault || !item.type) return no('annotation');
            const next = DIRECTION_WORD[p.direction];
            if (word && next) own.push({ s: word.s, e: word.e, text: next });
            else if (word) own.push({ s: word.s, e: item.type.s, text: '' });
            else if (next) own.push({ s: item.type.s, e: item.type.s, text: `${next} ` });
        }
        inner.set(itemOf[j], own);
        edits.push(...own);
    }

    // 3. parameters that go and parameters that come
    const gone = itemOf.filter((_, j) => !taken.has(j));
    for (const k of gone) {
        const item = items[k];
        if (item.words.some((w) => !['ref', 'out', 'in', 'final', 'scoped'].includes(w.v))) return no(obstacle(item));      // a field as well, `this`, `params`
        if (layout.comments(item.s, item.e).length) return no('annotation');           // somebody's words would go with it
        dropped.push(item.name);
    }
    const added = wanted.map((p, i) => [p, i]).filter(([, i]) => partner[i] < 0);

    const sequence = placeAdded(wanted, partner, itemOf, items, gone, moved);
    if (sequence.refused) return sequence;
    // what may be left out has to come last: `f(int a = 1, int b)` does not compile, nor does `f(a?: T, b: T)`
    const isLast = (n, required) => !sequence.slice(n + 1).some(required);
    const isAdded = (entry) => !Number.isInteger(entry);
    if (lang.dialect === 'csharp') {
        const required = (entry) => (isAdded(entry) ? entry.default === undefined : !items[entry].hasDefault && !items[entry].rest);
        const optional = (entry) => (isAdded(entry) ? entry.default !== undefined : items[entry].hasDefault);
        if (sequence.some((entry, n) => optional(entry) && !isLast(n, required))) return no('optional-first');
    }
    if (lang.dialect === 'typescript') {
        const keepsMark = (k) => !!items[k].mark && !(inner.get(k) || []).some((edit) => edit.s === items[k].mark.s);
        const required = (entry) => (isAdded(entry) ? entry.default === undefined : !keepsMark(entry) && !items[entry].hasDefault && !items[entry].rest);
        for (let n = 0; n < sequence.length; n += 1) {
            const k = sequence[n];
            if (isAdded(k) || !keepsMark(k) || isLast(n, required)) continue;
            // `a?: T` says the same as `a: T | undefined` once the calls have to give a value for it anyway
            const item = items[k];
            const end = (inner.get(k) || []).find((edit) => item.type && edit.s === item.type.s);
            if (!item.type || end || !layout.isPlain(item.type.s, item.type.e)) return no('optional-first');
            const open = /=>|\bextends\b|\bnew\b/.test(text.slice(item.type.s, item.type.e));
            const own = [
                { s: item.mark.s, e: item.mark.e, text: '' },
                ...(open ? [{ s: item.type.s, e: item.type.s, text: '(' }] : []), { s: item.type.e, e: item.type.e, text: open ? ') | undefined' : ' | undefined' },
            ];
            inner.set(k, [...(inner.get(k) || []), ...own]);
            edits.push(...own);
        }
    }
    if (!moved && !gone.length && !added.length) return { edits, dropped };

    const fresh = (p) => paramsText({ params: [p] }, lang, { refs });
    const between = (k) => text.slice(items[k].e, items[k + 1].s);
    const lineOf = items.length > 1 && items.slice(0, -1).every((_, k) => between(k).includes('\n'));
    const spacing = lineOf ? (/\n[ \t]*$/.exec(text.slice(range.s, items[1].s))?.[0] ?? '\n') : ' ';
    const lead = lineOf && text.slice(range.s, range.e).includes('\r\n') ? `\r${spacing}` : spacing;

    if (gone.length || moved) {
        // the list is put together again from its own pieces: only where nothing but white space stands between them
        const gaps = [[range.s, items[0].s], ...items.slice(0, -1).map((item, k) => [item.e, items[k + 1].s]), [items[items.length - 1].e, range.e]];
        if (!gaps.every(([s, e]) => layout.isPlain(s, e))) return no('annotation');
        const unnamed = items.find((item, k) => !itemOf.includes(k));
        if (unnamed && moved) return no(obstacle(unnamed));
        const slice = (k) => {
            let out = '';
            let at = items[k].s;
            for (const edit of [...(inner.get(k) || [])].sort((x, y) => x.s - y.s)) { out += text.slice(at, edit.s) + edit.text; at = edit.e; }
            return out + text.slice(at, items[k].e);
        };
        let out = '';
        sequence.forEach((entry, n) => {
            const previous = sequence[n - 1];
            if (n > 0) out += Number.isInteger(previous) && Number.isInteger(entry) && entry === previous + 1 ? between(previous) : `,${lead}`;
            out += Number.isInteger(entry) ? slice(entry) : fresh(entry);
        });
        const first = text.slice(range.s, items[0].s);
        const last = sequence.length ? text.slice(items[items.length - 1].e, range.e) : '';
        return { edits: [{ s: range.s, e: range.e, text: `${sequence.length ? first : ''}${out}${last}` }], dropped };
    }

    if (!items.length) {
        edits.push({ s: range.s, e: range.s, text: added.map(([p]) => fresh(p)).join(', ') });
        return { edits, dropped };
    }
    for (let n = 0; n < sequence.length;) {
        if (Number.isInteger(sequence[n])) { n += 1; continue; }
        const run = [];
        const before = n > 0 ? sequence[n - 1] : -1;
        while (n < sequence.length && !Number.isInteger(sequence[n])) { run.push(fresh(sequence[n])); n += 1; }
        if (n < sequence.length) {
            // in front of a parameter — but behind the comment that belongs to the one before it
            const next = items[sequence[n]];
            const from = before >= 0 ? items[before].e : range.s;
            const notes = layout.comments(from, next.s);
            const line = text.indexOf('\n', from);
            if (notes.length && !(before >= 0 && line >= 0 && line < next.s && notes.every((piece) => piece.s < line && piece.e <= line))) return no('annotation');
            edits.push({ s: next.s, e: next.s, text: run.map((one) => `${one},${lead}`).join('') });
        } else {
            const last = items[before];
            const notes = layout.comments(last.e, range.e);
            if (!notes.length) edits.push({ s: last.e, e: last.e, text: run.map((one) => `,${lead}${one}`).join('') });
            else {
                if (text.slice(last.e, notes[0].s).trim() || text.slice(notes[notes.length - 1].e, range.e).trim()) return no('annotation');      // a comma among the comments
                const end = notes[notes.length - 1];
                edits.push({ s: last.e, e: last.e, text: ',' });
                edits.push({ s: end.e, e: end.e, text: `${end.k === 'block' ? lead : `${text[end.e - 1] === '\r' ? '' : text.slice(end.e, end.e + 2) === '\r\n' ? '\r' : ''}${spacing.startsWith('\n') ? spacing : `\n${indentOf(text, last.s)}`}`}${run.join(`,${lead}`)}` });
            }
        }
    }
    return { edits, dropped };
}

const indentOf = (text, at) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', at - 1) + 1))[0];

/**
 * The new list as item indices and model parameters. Items that are no parameters to the model (`{ a, b }`, `this: X`)
 * keep their places; refused when it is not certain on which side of one a new parameter belongs, or behind a `...rest`.
 */
function placeAdded(wanted, partner, itemOf, items, gone, moved) {
    const sequence = wanted.map((p, i) => (partner[i] < 0 ? p : itemOf[partner[i]]));
    if (!moved) {
        items.forEach((_, k) => {
            if (itemOf.includes(k) || gone.includes(k)) return;
            const next = sequence.findIndex((entry) => Number.isInteger(entry) && entry > k);
            sequence.splice(next < 0 ? sequence.length : next, 0, k);
        });
        for (let n = 0; n < sequence.length; n += 1) {
            if (Number.isInteger(sequence[n])) continue;
            for (const side of [n - 1, n + 1]) {
                const entry = sequence[side];
                if (Number.isInteger(entry) && !itemOf.includes(entry) && !(side === n - 1 && entry === 0 && items[0].receiver)) return no(obstacle(items[entry]));
            }
        }
        // the unnamed items must not have changed their order
        const kept = sequence.filter(Number.isInteger);
        if (kept.some((k, n) => n > 0 && k < kept[n - 1])) return no('destructured');
    }
    const rest = sequence.findIndex((entry) => Number.isInteger(entry) && items[entry].rest);
    if (rest >= 0 && rest !== sequence.length - 1) return no('rest');
    return sequence;
}
