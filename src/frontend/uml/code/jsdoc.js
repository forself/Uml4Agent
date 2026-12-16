/**
 * jsdoc.js — the JSDoc tags that say what JavaScript itself cannot (pure string functions).
 *
 *   parseJsDoc('/** @param {number} [qty=1] … *\/') → { type, params, returns, access, flags, implements, templates }
 *   jsDocBlock(['@type {number}'], indent)           → the comment lines to put above a declaration
 *
 * Only the tags a class diagram needs are read: @type, @param, @returns, @private / @protected / @package /
 * @public, @abstract, @readonly, @interface, @implements, @template. Closure-style types are normalised to the
 * TypeScript spelling the rest of the code uses (`Array.<T>` → `Array<T>`, `?T` → `T | null`).
 */

/** The `{…}` starting at `from` (braces may nest); returns { text, end } or null. */
function braced(text, from) {
    if (text[from] !== '{') return null;
    let depth = 0;
    for (let i = from; i < text.length; i += 1) {
        if (text[i] === '{') depth += 1;
        else if (text[i] === '}') { depth -= 1; if (depth === 0) return { text: text.slice(from + 1, i).trim(), end: i + 1 }; }
    }
    return null;
}

/** JSDoc / Closure type → { type, optional, rest } in TypeScript spelling. */
export function normalizeDocType(raw) {
    let type = String(raw ?? '').trim();
    let optional = false;
    let rest = false;
    if (type.startsWith('...')) { rest = true; type = type.slice(3).trim(); }
    if (type.endsWith('=')) { optional = true; type = type.slice(0, -1).trim(); }
    type = type.replace(/\.</g, '<');
    if (type.startsWith('?')) type = `${type.slice(1).trim()} | null`;
    else if (type.startsWith('!')) type = type.slice(1).trim();
    if (type === '*') type = '';
    return { type, optional, rest };
}

export function parseJsDoc(doc) {
    const out = { type: '', optional: false, params: new Map(), returns: '', access: null, flags: new Set(), implements: [], templates: [] };
    if (!doc) return out;
    const body = String(doc).replace(/^\/\*\*?/, '').replace(/\*\/$/, '').split(/\r?\n/).map((line) => line.replace(/^\s*\*? ?/, '')).join('\n');
    const tag = /@([A-Za-z]+)/g;
    let m;
    while ((m = tag.exec(body))) {
        const name = m[1];
        let at = m.index + m[0].length;
        while (body[at] === ' ' || body[at] === '\t') at += 1;
        const typed = braced(body, at);
        const after = typed ? typed.end : at;
        const restOfLine = body.slice(after, body.indexOf('\n', after) < 0 ? body.length : body.indexOf('\n', after)).trim();
        switch (name) {
            case 'type':
                if (typed) { const t = normalizeDocType(typed.text); out.type = t.type; out.optional = t.optional; }
                break;
            case 'param': case 'arg': case 'argument': {
                const info = typed ? normalizeDocType(typed.text) : { type: '', optional: false, rest: false };
                const word = /^(\[[^\]]*\]|[^\s]+)/.exec(restOfLine)?.[1] || '';
                let pname = word;
                let value = null;
                if (word.startsWith('[')) {
                    info.optional = true;
                    const inner = word.slice(1, -1);
                    const eq = inner.indexOf('=');
                    pname = eq < 0 ? inner : inner.slice(0, eq);
                    value = eq < 0 ? null : inner.slice(eq + 1);
                }
                if (pname && !pname.includes('.')) out.params.set(pname.trim(), { ...info, default: value });
                break;
            }
            case 'returns': case 'return':
                if (typed) out.returns = normalizeDocType(typed.text).type;
                break;
            case 'private': case 'protected': case 'package': case 'public':
                out.access = name;
                break;
            case 'abstract': case 'virtual': out.flags.add('abstract'); break;
            case 'readonly': case 'const': out.flags.add('readonly'); break;
            case 'interface': out.flags.add('interface'); break;
            case 'static': out.flags.add('static'); break;
            case 'implements':
                if (typed) out.implements.push(normalizeDocType(typed.text).type);
                break;
            case 'template':
                for (const part of restOfLine.split(',')) { const t = part.trim().split(/\s+/)[0]; if (t) out.templates.push(t); }
                break;
            default:
        }
        tag.lastIndex = after;
    }
    return out;
}

/** A doc comment for the given tag lines: one line when there is one tag, a block otherwise; [] for none. */
export function jsDocBlock(lines) {
    const tags = lines.filter(Boolean);
    if (!tags.length) return [];
    if (tags.length === 1) return [`/** ${tags[0]} */`];
    return ['/**', ...tags.map((line) => ` * ${line}`), ' */'];
}
