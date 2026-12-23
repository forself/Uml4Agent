/**
 * modifiers.js — single words in front of a declaration.
 *
 *   modifierEdits(head, change, lang, text)               → edits[] | null
 *   accessorEdits(accessors, visibility, lang, text)      → edits[] | null    `private set` of a C# property
 *
 * `head` is a parsed type or member ({ mods, range }), `change` says what the declaration should state: { visibility?,
 * isStatic?, isAbstract?, isReadOnly? }. Words are put in, replaced and taken out one by one, so whatever stands
 * between them — comments, annotations, line breaks — is not touched. Returns null when the outcome would be a
 * combination the language does not have (`private abstract`, `static override`) or a state it has no words for (a
 * `const` that is not static): the caller then changes nothing.
 */

const VISIBILITY = new Set(['public', 'private', 'protected', 'internal']);

/** Words that cannot stand together. */
const CONFLICTS = {
    'java': [['abstract', ['final', 'static', 'private', 'native', 'synchronized', 'strictfp', 'default']], ['static', ['default']], ['final', ['volatile', 'sealed', 'non-sealed']]],
    'csharp': [['abstract', ['sealed', 'static', 'private', 'virtual', 'extern', 'async']], ['static', ['virtual', 'override', 'sealed']],
        ['private', ['virtual', 'override']], ['readonly', ['volatile', 'const']]],
    'typescript': [['abstract', ['static', 'private', 'async']]],
    'javascript': [],
};

function conflicts(words, dialect) {
    const found = [];
    for (const [word, others] of CONFLICTS[dialect] || []) if (words.includes(word)) for (const other of others) if (words.includes(other)) found.push(`${word} ${other}`);
    return found;
}

/** C#: the visibilities that are narrower than one. An accessor has none of its own, or a narrower one than its property. */
const NARROWER = {
    'public': ['protected internal', 'internal', 'protected', 'private protected', 'private'],
    'protected internal': ['internal', 'protected', 'private protected', 'private'],
    'internal': ['private protected', 'private'],
    'protected': ['private protected', 'private'],
    'private protected': ['private'],
    'private': [],
};

/** The words as they should read, or null; the ones that are no business of a class diagram keep their order. */
function wantedWords(present, change, lang) {
    let words = [...present];
    if ('visibility' in change) {
        words = words.filter((w) => !VISIBILITY.has(w));
        const keyword = lang.visibility[change.visibility];
        if (keyword) words.unshift(...keyword.split(' '));
    }
    const toggle = (word, on, place) => {
        if (!word) return;
        const has = words.includes(word);
        if (on && !has) place(word); else if (!on && has) words = words.filter((w) => w !== word);
    };
    const afterVisibility = (word) => {
        let at = 0;
        while (at < words.length && (VISIBILITY.has(words[at]) || words[at] === 'export' || words[at] === 'default' || words[at] === 'declare')) at += 1;
        words.splice(at, 0, word);
    };
    const beforeTail = (word) => {
        const at = words.findIndex((w) => w === 'partial' || w === 'async');
        if (at < 0) words.push(word); else words.splice(at, 0, word);
    };
    // a constant belongs to the class and never changes: nothing else can be said of one
    if (words.includes('const') && (change.isStatic === false || change.isReadOnly === false)) return null;
    if ('isStatic' in change && !words.includes('const')) toggle('static', change.isStatic, afterVisibility);
    if ('isAbstract' in change) toggle('abstract', change.isAbstract, beforeTail);
    if ('isReadOnly' in change && !words.includes('const')) toggle(lang.readonly, change.isReadOnly, beforeTail);
    return words;
}

/** Index pairs of the words both lists have, in order. */
function kept(a, b) {
    const rows = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) rows[i][j] = a[i] === b[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
    const out = [];
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
        if (a[i] === b[j]) { out.push([i, j]); i += 1; j += 1; } else if (rows[i + 1][j] >= rows[i][j + 1]) i += 1; else j += 1;
    }
    return out;
}

/** Take a word out together with the space behind it, or in front of it when it is the last on its line. */
function without(text, mod) {
    const after = /^[ \t]*/.exec(text.slice(mod.e))[0].length;
    if (after) return { s: mod.s, e: mod.e + after, text: '' };
    let s = mod.s;
    while (s > 0 && (text[s - 1] === ' ' || text[s - 1] === '\t')) s -= 1;
    const lineStart = s === 0 || text[s - 1] === '\n';
    const lineBreak = /^\r?\n[ \t]*/.exec(text.slice(mod.e))?.[0].length || 0;
    return lineStart ? { s: mod.s, e: mod.e + lineBreak, text: '' } : { s, e: mod.e, text: '' };
}

/**
 * What becomes of the visibility an accessor of a C# property has of its own when the property gets another one:
 * it stays where it is still the narrower one, and goes where the property is now as narrow as that itself.
 */
export function accessorEdits(accessors, visibility, lang, text) {
    const words = accessors?.words || [];
    if (!words.length) return [];
    const own = Object.keys(NARROWER).find((name) => name.split(' ').length === words.length && words.every((w) => name.split(' ').includes(w.v)));
    const next = lang.visibility[visibility];
    if (!own || !NARROWER[next]) return null;
    if (NARROWER[next].includes(own)) return [];
    return own === next || NARROWER[own].includes(next) ? words.map((word) => without(text, word)) : null;
}

export function modifierEdits(head, change, lang, text) {
    const present = head.mods.map((m) => m.v);
    const wanted = wantedWords(present, change, lang);
    if (!wanted) return null;
    if (conflicts(wanted, lang.dialect).some((pair) => !conflicts(present, lang.dialect).includes(pair))) return null;
    const pairs = [[-1, -1], ...kept(present, wanted), [present.length, wanted.length]];
    const edits = [];
    for (let k = 1; k < pairs.length; k += 1) {
        const [i0, j0] = pairs[k - 1];
        const [i1, j1] = pairs[k];
        const old = head.mods.slice(i0 + 1, i1);
        const next = wanted.slice(j0 + 1, j1);
        const swaps = Math.min(old.length, next.length);
        for (let n = 0; n < swaps; n += 1) edits.push({ s: old[n].s, e: old[n].e, text: n === swaps - 1 ? next.slice(n).join(' ') : next[n] });
        for (const mod of old.slice(swaps)) edits.push(without(text, mod));
        if (swaps || !next.length) continue;
        if (i0 >= 0) edits.push({ s: head.mods[i0].e, e: head.mods[i0].e, text: ` ${next.join(' ')}` });
        else { const at = head.mods.length ? head.mods[0].s : head.range.declStart; edits.push({ s: at, e: at, text: `${next.join(' ')} ` }); }
    }
    return edits;
}
