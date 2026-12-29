/**
 * mermaid-zenuml.js — Mermaid's `zenuml` → a sequence diagram (lifelines and timeline of the IR in common.js). Pure, no DOM.
 *
 * ZenUML writes an interaction as a program: `order = Desk.lend(book) { Shelf.fetch(book) }` is a call to Desk, a call
 * from Desk to Shelf, and an answer. The text is walked through once, character by character; what is open around the
 * place that is being read — the body of a call, a branch of an `if` — is a list, not a recursion.
 *
 * A call always ends: where the text gives no value back, an answer without words says so, because the bar of the one
 * who is called would otherwise reach to the end of the diagram. Calls nobody in the text makes (there is no
 * `@Starter`) enter through the frame.
 */
import { createNodes, nameOf } from './common.js';

const LOOPS = new Set(['while', 'for', 'foreach', 'loop']);
const MOST_ARGUMENTS = 500;                               // characters between two parentheses
const LEVELS = 60;                                        // so many calls outwards `@return A->B` may be the answer to one

// sticky patterns: each reads on where the one before it stopped
const GAP = /(?:[\s;]|\/\/[^\n]*)*/y;                     // between two statements; a comment is one
const BLANK = /[^\S\n]*/y;
const NAME = /"([^"\n]*)"|([\p{L}\p{N}_$]+)/yu;
const WORD = /[A-Za-z]+(?![\p{L}\p{N}_$])/yu;
const REST = /[^\n]*/y;
const VALUE = /[^\n;}]*/y;
const TAG = /@([A-Za-z]\w*)/y;
const STEREOTYPE = /<<([^<>\n]*)>>/y;
const ARROW = /-{1,2}>{1,2}/y;
const LOOK = /#[0-9A-Fa-f]{3,8}(?!\w)|\d+(?!\w)|\[[^\]\n]*\]/y;            // a colour, a width, an icon
const BRACE = /\s*\{/y;
const DIVIDER = /==[^\n]*/y;

const oneLine = (text) => text.replace(/\s+/g, ' ').trim().slice(0, 512);

export function parseZenuml({ first, line, lines, issues }) {
    const all = [{ n: line, text: first.replace(/^zenuml(-beta)?/i, '') }, ...lines];
    const source = all.map(({ text }) => text).join('\n');
    const lifelines = createNodes();
    const known = new Map();                              // a name, an alias or a variable → the key of its lifeline
    const timeline = [];
    const open = [];                                      // { kind, line, self, call, … }: self = who is at work inside it, call = the innermost call around it
    const busy = new Set();                               // the lifelines that have sent or received something
    let title = '';
    let starter = null;                                   // who makes the calls at the outermost level; null: the frame
    let answers = false;                                  // `@return` was read: the next message is an answer
    let i = 0;

    let row = 0;
    let rowEnd = all[0].text.length;
    /** The number of the line the reader is in. */
    const at = () => { while (i > rowEnd && row < all.length - 1) { row += 1; rowEnd += all[row].text.length + 1; } return all[row].n; };
    const take = (pattern) => { pattern.lastIndex = i; const m = pattern.exec(source); if (m) i = pattern.lastIndex; return m; };
    /** `(…)` with everything in it → the text between, or null. One that is never closed ends with its line. */
    const bracketed = () => {
        take(BLANK);
        if (source[i] !== '(') return null;
        let depth = 0;
        let quote = '';
        for (let k = i; k < source.length && k < i + MOST_ARGUMENTS; k += 1) {
            const ch = source[k];
            if (quote) { if (ch === quote || ch === '\n') quote = ''; } else if (ch === '"' || ch === "'") quote = ch;
            else if (ch === '(') depth += 1;
            else if (ch === ')' && (depth -= 1) === 0) { const text = source.slice(i + 1, k); i = k + 1; return oneLine(text); }
        }
        i += 1;
        return oneLine(take(REST)[0]);
    };

    /** The text of a message: to the end of the line, but not past the brace that closes a block begun on this line. */
    const words = () => {
        const from = i;
        let text = take(REST)[0];
        if (top()?.line === at()) {
            let depth = 0;
            const stop = [...text].findIndex((ch) => (ch === '{' ? (depth += 1, false) : ch === '}' && (depth -= 1) < 0));
            if (stop >= 0) { text = [...text].slice(0, stop).join(''); i = from + text.length; }
        }
        return nameOf(text);
    };

    const top = () => open[open.length - 1];
    const self = () => (top() ? top().self : starter);
    const nameHere = () => { take(BLANK); const m = take(NAME); return m && (m[1] ?? m[2]); };
    /** The lifeline a name stands for; a new one when it is not known. */
    const lifeline = (name, props = {}) => {
        if (/^(this|self)$/.test(name) && self() !== null) return self();
        if (!known.has(name)) {
            const key = name || ' ';
            known.set(name, key);
            lifelines.ensure(key, () => ({ props: { name: nameOf(name) }, line: at() }));
        }
        const node = lifelines.get(known.get(name));
        Object.assign(node.props, props);
        return node.key;
    };
    const message = (from, to, kind, label) => { timeline.push({ t: 'message', from, to, kind, label, line: at() }); busy.add(from).add(to); };

    /** `@Actor Reader`, `@Database <<slow>> Store as "The store"`, perhaps with a colour → whether there was a name. */
    const participant = (tag) => {
        const stereotypes = tag && tag !== 'Actor' ? [/^[A-Z][a-z]+$/.test(tag) ? tag.toLowerCase() : tag] : [];
        take(BLANK);
        for (let m = take(LOOK) || take(STEREOTYPE); m; m = take(LOOK) || take(STEREOTYPE)) { if (m[1]) stereotypes.push(oneLine(m[1])); take(BLANK); }
        const name = nameHere();
        if (name === null) return false;
        const key = lifeline(name, { ...(tag === 'Actor' ? { isActor: true } : {}), ...(stereotypes.length ? { stereotypes } : {}) });
        take(BLANK);
        const from = i;
        if (take(WORD)?.[0] === 'as') {
            const label = nameHere();
            if (label === null) return false;
            lifelines.get(key).props.name = nameOf(label);
        } else i = from;
        take(BLANK);
        while (take(LOOK)) take(BLANK);
        return true;
    };

    /** What is called: `lend(book)`, also `lend`, also `lend(book).stamp()`. */
    const signature = () => {
        let text = '';
        for (;;) {
            const name = nameHere();
            if (name === null) return text;
            const args = bracketed();
            text += name + (args === null ? '' : `(${args})`);
            if (source[i] !== '.') return oneLine(text);
            i += 1;
            text += '.';
        }
    };
    /** A call, with its body when a brace follows. `result` = the variable that takes its value. */
    const call = (from, to, label, { result = '', kind = 'sync' } = {}) => {
        const own = from === to;
        message(from, to, kind, own && result ? `${result} = ${label}` : label);
        const frame = { kind: 'call', line: at(), self: to, caller: from, result, silent: own || kind === 'create', answered: 0, outer: top()?.call };
        frame.call = frame;
        if (take(BRACE)) open.push(frame); else end(frame);
    };
    /** `return` in a call: 2 = it is the end of the call, 1 = it stands in a branch, so a value the call has may still come. */
    const answer = (frame) => { frame.answered = Math.max(frame.answered, top() === frame ? 2 : 1); };
    /** The end of a call: the answer, unless a `return` in it was one. */
    const end = (frame) => { if (!frame.silent && frame.answered < (frame.result ? 2 : 1)) message(frame.self, frame.caller, 'reply', frame.result); };

    /** `if (paid)`, `try`, `par` … and the brace behind it. */
    const block = (kind, operator, guard) => {
        if (!take(BRACE)) return false;
        if (operator) timeline.push({ t: 'open', operator, guard, line: at() });
        open.push({ kind, operator, line: at(), self: self(), call: top()?.call, count: 0 });
        return true;
    };
    /** A closing brace, and what may follow it: `else`, `catch`, `finally`. */
    const close = () => {
        const frame = open.pop();
        if (!frame) return false;
        if (frame.kind === 'call') { end(frame); return true; }
        const from = i;
        take(GAP);
        const word = take(WORD)?.[0];
        let guard = null;
        if (frame.kind === 'if' && word === 'else') {
            const next = i;
            take(BLANK);
            guard = take(WORD)?.[0] === 'if' ? bracketed() : (i = next, 'else');
        } else if (frame.kind === 'try' && word === 'catch') guard = oneLine(`catch ${bracketed() ?? ''}`);
        else if (frame.kind === 'try' && word === 'finally') guard = word;
        if (guard !== null && take(BRACE)) {
            timeline.push({ t: 'else', guard, line: at() });
            open.push({ ...frame, line: at() });
            return true;
        }
        i = from;
        if (frame.operator) timeline.push({ t: 'close', line: at() });
        return true;
    };

    /** A statement that begins with one of the words of the language → whether it was one; null: a word like any other. */
    const keyword = (word) => {
        const low = word.toLowerCase();
        take(BLANK);
        const next = source[i];
        if (low === 'title' && !timeline.length && next !== '.' && next !== '(' && next !== '-') { title = nameOf(take(REST)[0]); return true; }
        if (word === 'return') {
            const label = oneLine(take(VALUE)[0]);
            const frame = top()?.call;
            if (!frame) issues.add('return-without-call', at(), label);
            else { message(frame.self, frame.caller, 'reply', label); answer(frame); }
            return true;
        }
        if (word === 'new') { const name = nameHere(); if (name === null) return false; create(name, ''); return true; }
        if (word === 'group') { nameHere(); return block('group', null); }
        if (next !== '(' && next !== '{' && next !== '\n') return null;
        if (word === 'if') { const guard = bracketed(); return guard !== null && block('if', 'alt', guard); }
        if (LOOPS.has(low)) return block('loop', 'loop', bracketed() ?? '');
        if (word === 'opt' || word === 'par' || word === 'critical') return block(word, word, bracketed() ?? '');
        if (word === 'section' || word === 'frame') { bracketed(); return block('section', null); }
        if (word === 'try') return block('try', 'alt', 'try');
        if (word === 'ref') {
            const [name, ...others] = (bracketed() ?? '').split(',').map((part) => part.trim().replace(/^"|"$/g, '')).filter(Boolean);
            if (others.length) timeline.push({ t: 'ref', name, covered: [...new Set(others.map((other) => lifeline(other)))], line: at() });
            return others.length > 0;
        }
        return null;
    };

    /** `new Order(book)`: the lifeline begins here, unless it was at work before. */
    const create = (type, result) => {
        const args = bracketed();
        const key = known.get(result) ?? known.get(type) ?? lifeline(result || type, result ? { classifier: nameOf(type) } : {});
        for (const name of [type, result]) if (name && !known.has(name)) known.set(name, key);
        call(self(), key, `new${args ? `(${args})` : ''}`, { kind: busy.has(key) ? 'sync' : 'create' });
    };

    /** A statement that begins with a name: a message, a call, or — before the first of them — somebody who takes part. */
    const sentence = () => {
        const from = i;
        let name = nameHere();
        if (name === null) return false;
        take(BLANK);
        let type = '';
        let result = '';
        const second = i;
        const other = nameHere();                         // `Order order = …`
        take(BLANK);
        if (other !== null && source[i] === '=' && source[i + 1] !== '=') { type = name; name = other; } else i = second;
        if (source[i] === '=' && source[i + 1] !== '=') {
            i += 1;
            result = name;
            name = nameHere();
            if (name === null) return false;
            take(BLANK);
            if (name === 'new') {
                name = nameHere();
                if (name === null) return false;
                create(name, result);
                return true;
            }
            if (type) result = `${result}: ${type}`;
        }
        if (take(ARROW)) {
            const target = nameHere();
            if (target === null) return false;
            const [a, b] = [lifeline(name), lifeline(target)];
            take(BLANK);
            const kind = answers ? 'reply' : 'async';
            answers = false;
            if (kind === 'reply') for (let frame = top()?.call, n = 0; frame && n < LEVELS; frame = frame.outer, n += 1) if (frame.self === a && frame.caller === b) { answer(frame); break; }
            if (source[i] === '.') { i += 1; const label = signature(); if (kind === 'reply') message(a, b, kind, label); else call(a, b, label, { result }); } else if (source[i] === ':') { i += 1; message(a, b, kind, words()); } else message(a, b, kind, '');
            return true;
        }
        if (source[i] === '.') { i += 1; const to = lifeline(name); call(self(), to, signature(), { result }); return true; }
        if (source[i] === '(') {                          // a call to oneself
            const own = self() ?? lifeline(known.keys().next().value ?? 'Starter');
            const args = bracketed();
            call(own, own, `${name}(${args})`, { result });
            return true;
        }
        if (result || (timeline.length && top()?.kind !== 'group')) return false;
        i = from;
        return participant('');
    };

    for (;;) {
        take(GAP);
        if (i >= source.length) break;
        const from = i;
        const line = at();
        if (source[i] === '}') { i += 1; if (!close()) issues.add('unparsed', line, '}'); continue; }
        if (top()?.kind === 'par' && (top().count += 1) > 1) timeline.push({ t: 'else', guard: '', line });       // in `par` every statement goes its own way
        let read;
        const tag = take(TAG);
        if (tag) {
            const what = tag[1].toLowerCase();
            if (what === 'return' || what === 'reply') { answers = true; if (top()?.kind === 'par') top().count -= 1; continue; }
            if (what === 'starter') { const name = (bracketed() ?? nameHere() ?? '').replace(/^"|"$/g, ''); if (name) starter = lifeline(name); read = !!name; } else read = participant(tag[1]);
        } else if (take(DIVIDER)) read = false;
        else if (source.startsWith('<<', i)) read = participant('');
        else {
            const word = take(WORD)?.[0];
            read = word ? keyword(word) : null;
            if (read === null) { i = from; read = sentence(); }
        }
        if (read) continue;
        // not understood: the rest of the line is passed over, but not the braces in it
        const rest = source.slice(from, i) + take(REST)[0];
        issues.add('unparsed', line, oneLine(rest));
        for (const ch of source.slice(Math.max(from, source.lastIndexOf('\n', i - 1) + 1), i)) {
            if (ch === '{') open.push({ kind: 'group', line, self: self(), call: top()?.call });
            else if (ch === '}' && top()?.kind === 'group') open.pop();
        }
    }
    while (open.length) { const frame = open.pop(); if (frame.kind === 'call') end(frame); else if (frame.operator) timeline.push({ t: 'close', line: 0 }); }
    return { name: title, lifelines: lifelines.list(), timeline, spread: true };
}
