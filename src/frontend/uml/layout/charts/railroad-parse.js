/**
 * railroad-parse.js — the definition of a grammar rule: EBNF text ⇄ a tree (pure, no DOM).
 *
 *   "text" 'text'      a terminal: written as it stands (no escapes; a " goes between ' ')
 *   name  <a name>     another rule; a name of several words stands in angle brackets
 *   A B   A , B        one after the other
 *   A | B              one of them; nothing on a side = or nothing
 *   A?    [ A ]        or nothing
 *   A*    { A }        any number of times, also none
 *   A+                 at least once
 *   ( A )              a group
 *   A - B              A, but not when it is B
 *   ? text ?           said in words (a ? right behind an item belongs to the item)
 *   (* text *)        a comment, also with a stroke in place of each bracket
 *
 * The tree: { type: 'terminal' | 'name' | 'special', text } | { type: 'except', item, but } | { type: 'seq', items }
 * | { type: 'choice', options } | { type: 'opt', item } | { type: 'many', item, from: 0 | 1 }. Nothing at all is a
 * sequence without items. The text is read once, from left to right; brackets may be DEPTH deep.
 */

const DEPTH = 60;
const CLOSING = { '(': ')', '[': ']', '{': '}' };
const NAME = /[^\s,|()[\]{}"'?*+=;<>]/;                                  // what a name is made of

/** An item with a mark behind it. Marks on marks say no more than one of them does: (A+)? is A*, (A?)? is A?. */
export function marked(node, mark) {
    const again = node.type === 'many' || node.type === 'opt';
    if (mark === '?') return !again ? { type: 'opt', item: node } : node.type === 'many' ? { ...node, from: 0 } : node;
    const from = mark === '+' && node.type !== 'opt' && node.from !== 0 ? 1 : 0;
    return { type: 'many', item: again ? node.item : node, from };
}

/** @returns {{ node: object }|{ at: number }} the tree, or where in the text it can no longer be read */
export function parseDefinition(text) {
    const source = String(text ?? '');
    const last = source.trimEnd().length - 1;
    let at = 0;
    let depth = 0;
    const fail = (where) => { throw Object.assign(new Error('definition'), { where }); };

    /** Over blanks and comments; whether there were any. */
    const skip = () => {
        const from = at;
        for (;;) {
            while (at < source.length && /\s/.test(source[at])) at += 1;
            const close = source.startsWith('(*', at) ? '*)' : source.startsWith('/*', at) ? '*/' : null;
            if (!close) return at > from;
            const end = source.indexOf(close, at + 2);
            if (end < 0) fail(at);
            at = end + 2;
        }
    };
    const until = (mark, from) => { const end = source.indexOf(mark, from); if (end < 0) fail(at); return end; };

    const choice = () => {
        const options = [sequence()];
        while (source[at] === '|') { at += 1; options.push(sequence()); }
        return options.length > 1 ? { type: 'choice', options } : options[0];
    };
    const sequence = () => {
        const items = [];
        for (;;) {
            skip();
            const c = source[at];
            if (c === undefined || c === '|' || c === ')' || c === ']' || c === '}' || c === ';') break;
            if (c === ',') { if (!items.length) fail(at); at += 1; continue; }
            if (c === '.' && at === last) break;                          // (a full stop ends a rule as a ; does)
            if (c === '-') {
                if (!items.length) fail(at);
                at += 1;
                skip();
                if (at >= source.length || '|)]};,-'.includes(source[at])) fail(at);
                items.push({ type: 'except', item: items.pop(), but: item() });
            } else items.push(item());
        }
        return items.length === 1 ? items[0] : { type: 'seq', items };
    };
    /** One item with the marks behind it: A? A* A+. */
    const item = () => {
        let node = primary();
        for (;;) {
            const before = at;
            const apart = skip();
            const c = source[at];
            if (c !== '*' && c !== '+' && !(c === '?' && (!apart || source.indexOf('?', at + 1) < 0))) { at = before; return node; }
            node = marked(node, c);
            at += 1;
        }
    };
    const primary = () => {
        const c = source[at];
        const from = at;
        if (c === '"' || c === "'") { const end = until(c, at + 1); at = end + 1; return { type: 'terminal', text: source.slice(from + 1, end) }; }
        if (c === '<') { const end = until('>', at + 1); at = end + 1; return { type: 'name', text: source.slice(from + 1, end).trim() }; }
        if (c === '?') { const end = until('?', at + 1); at = end + 1; return { type: 'special', text: source.slice(from + 1, end).trim().replace(/\s+/g, ' ') }; }
        if (CLOSING[c]) {
            if (depth >= DEPTH) fail(at);
            depth += 1;
            at += 1;
            const node = choice();
            if (source[at] !== CLOSING[c]) fail(at < source.length ? at : from);
            depth -= 1;
            at += 1;
            return c === '(' ? node : c === '[' ? { type: 'opt', item: node } : { type: 'many', item: node, from: 0 };
        }
        // a hyphen in a word belongs to it, one that stands free takes something away
        while (at < source.length && NAME.test(source[at]) && !(source.startsWith('/*', at) && at > from)) at += 1;
        while (at > from + 1 && (source[at - 1] === '-' || source[at - 1] === '.')) at -= 1;
        if (at === from) fail(at);
        return { type: 'name', text: source.slice(from, at) };
    };

    try {
        const node = choice();
        if (source[at] === ';' || source[at] === '.') at += 1;
        skip();
        if (at < source.length) fail(at);
        return { node };
    } catch (error) {
        if (error.where === undefined) throw error;
        return { at: error.where };
    }
}

/** A terminal as it is written in a definition: between the quotes it does not hold itself, in pieces when it holds both. */
export function quoted(text) {
    const value = String(text ?? '');
    if (!value.includes('"')) return `"${value}"`;
    if (!value.includes("'")) return `'${value}'`;
    return value.split(/(")/).filter(Boolean).map((piece) => (piece === '"' ? `'"'` : `"${piece}"`)).join(' ');
}

/**
 * A tree as the text of a definition, which means the same when it is read again.
 * @param {boolean} bare to be put into a sentence: what is said in words stands there without its ? ?
 */
export function definitionText(node, bare = false) {
    const write = (n, tight) => {
        switch (n.type) {
            case 'terminal': return tight && n.text.includes('"') && n.text.includes("'") ? `( ${quoted(n.text)} )` : quoted(n.text);
            case 'name': return [...n.text].every((c) => NAME.test(c)) && /^[^-.].*[^-.]$|^[^-.]$/.test(n.text) && !n.text.includes('/*') ? n.text : `<${n.text.replace(/[<>]/g, ' ').trim()}>`;
            case 'special': return bare ? n.text : `? ${n.text.replace(/\?/g, 'U+003F')} ?`;
            case 'except': { const text = `${write(n.item, n.item.type !== 'except')} - ${write(n.but, true)}`; return tight ? `( ${text} )` : text; }
            case 'opt': return n.item.type === 'seq' && !n.item.items.length ? '( )' : `[ ${write(n.item, false)} ]`;
            case 'many': return n.from ? `${write(n.item, true)}+` : `{ ${write(n.item, false)} }`;
            case 'choice': { const text = n.options.map((option) => write(option, false)).join(' | '); return tight ? `( ${text} )` : text; }
            default: {
                if (!n.items.length) return tight ? '( )' : '';
                const text = n.items.map((item) => (item.type === 'choice' || (item.type === 'seq' && n.items.length > 1) ? write(item, true) : write(item, false))).join(' ');
                return tight && n.items.length > 1 ? `( ${text} )` : text;
            }
        }
    };
    return write(node, false).trim();
}
