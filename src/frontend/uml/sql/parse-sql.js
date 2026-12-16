/**
 * parse-sql.js — SQL DDL text → the tables it defines (pure, no DOM, no SQL engine).
 *
 * Reads CREATE TABLE (columns with their type, NOT NULL and DEFAULT; primary keys, unique and foreign keys written
 * on a column or as a table constraint) and ALTER TABLE … ADD (a constraint or a column). The dialects are read
 * alike: names may be quoted "so", `so` or [so]; comments are --, # and slash-star; a schema in front of a table name
 * is dropped. Everything else in the text (INSERT, CREATE INDEX, SET, checks, identity and collation settings …)
 * says nothing an ER diagram shows: it is counted per kind and reported, never guessed at. Nothing throws.
 *
 * @typedef {{ name: string, type?: string, notNull?: boolean, default?: string }} SqlColumn
 * @typedef {{ columns: string[], refTable: string, refColumns: string[], line: number }} SqlForeignKey
 * @typedef {{ name: string, line: number, columns: SqlColumn[], primaryKey: string[], uniques: string[][], foreignKeys: SqlForeignKey[] }} SqlTable
 */

const WORD = /[A-Za-z_@\u0080-￿][\w$@\u0080-￿]*/y;
const NUMBER = /[0-9][0-9.]*(?:[eE][+-]?[0-9]+)?/y;

/** Tokens of an SQL text: { t: 'word' | 'ident' (a quoted name) | 'string' | 'number' | 'punct', v, start, end, line }. */
export function tokenizeSql(source) {
    const text = String(source ?? '');
    const n = text.length;
    const tokens = [];
    let i = 0;
    let line = 1;
    const lines = (from, to) => { for (let k = from; k < to; k += 1) if (text[k] === '\n') line += 1; };
    while (i < n) {
        const c = text[i];
        if (c === '\n') { line += 1; i += 1; continue; }
        if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '﻿') { i += 1; continue; }
        if ((c === '-' && text[i + 1] === '-') || (c === '#' && (i === 0 || /\s/.test(text[i - 1])))) { while (i < n && text[i] !== '\n') i += 1; continue; }
        if (c === '/' && text[i + 1] === '*') {
            const close = text.indexOf('*/', i + 2);
            const stop = close < 0 ? n : close + 2;
            lines(i, stop);
            i = stop;
            continue;
        }
        const start = i;
        const at = line;
        if (c === "'") {
            i += 1;
            while (i < n) {
                if (text[i] === '\\' && i + 1 < n) { i += 2; continue; }
                if (text[i] === "'") { if (text[i + 1] === "'") { i += 2; continue; } i += 1; break; }
                if (text[i] === '\n') line += 1;
                i += 1;
            }
            tokens.push({ t: 'string', v: text.slice(start, i), start, end: i, line: at });
            continue;
        }
        if (c === '$') {
            // PostgreSQL: $$ … $$ or $tag$ … $tag$ (function bodies: their semicolons end nothing)
            const open = /^\$(?:[A-Za-z_]\w*)?\$/.exec(text.slice(i, i + 80));
            if (open) {
                const close = text.indexOf(open[0], i + open[0].length);
                const stop = close < 0 ? n : close + open[0].length;
                lines(i, stop);
                tokens.push({ t: 'string', v: text.slice(i, stop), start, end: stop, line: at });
                i = stop;
                continue;
            }
        }
        if (c === '"' || c === '`') {
            let name = '';
            i += 1;
            while (i < n) {
                if (text[i] === c) { if (text[i + 1] === c) { name += c; i += 2; continue; } i += 1; break; }
                if (text[i] === '\n') line += 1;
                name += text[i];
                i += 1;
            }
            tokens.push({ t: 'ident', v: name, start, end: i, line: at });
            continue;
        }
        if (c === '[') {
            // SQL Server: [a name] — but int[] and int[3] are array types
            const bracket = /^\[([^\][\n]+)\]/.exec(text.slice(i, i + 200));
            if (bracket && !/^\d*$/.test(bracket[1].trim())) {
                i += bracket[0].length;
                tokens.push({ t: 'ident', v: bracket[1], start, end: i, line: at });
                continue;
            }
        }
        WORD.lastIndex = i;
        const word = WORD.exec(text);
        if (word) { i += word[0].length; tokens.push({ t: 'word', v: word[0], start, end: i, line: at }); continue; }
        NUMBER.lastIndex = i;
        const number = NUMBER.exec(text);
        if (number) { i += number[0].length; tokens.push({ t: 'number', v: number[0], start, end: i, line: at }); continue; }
        i += 1;
        tokens.push({ t: 'punct', v: c, start, end: i, line: at });
    }
    return tokens;
}

const is = (token, ...words) => !!token && token.t === 'word' && words.includes(token.v.toUpperCase());
const punct = (token, v) => !!token && token.t === 'punct' && token.v === v;
// a "name" that runs on for lines is a quote that was never closed, not a name
const MAX_NAME = 128;
const isName = (token) => !!token && (token.t === 'word' || token.t === 'ident') && token.v.length > 0 && token.v.length <= MAX_NAME && !/[\r\n]/.test(token.v);

/** Statements: runs of tokens between semicolons (and SQL Server's GO lines) outside parentheses. */
function statements(tokens) {
    const out = [];
    let current = [];
    let depth = 0;
    tokens.forEach((token, i) => {
        if (punct(token, '(')) depth += 1;
        else if (punct(token, ')')) depth = Math.max(0, depth - 1);
        const go = depth === 0 && is(token, 'GO') && (i === 0 || tokens[i - 1].line !== token.line) && (i + 1 >= tokens.length || tokens[i + 1].line !== token.line);
        if ((punct(token, ';') && depth === 0) || go) { if (current.length) out.push(current); current = []; return; }
        current.push(token);
    });
    if (current.length) out.push(current);
    return out;
}

/** `schema.table` → the last name; returns [name, index after it] or null. */
function qualifiedName(tokens, at) {
    if (!isName(tokens[at])) return null;
    let p = at;
    let name = tokens[p].v;
    while (punct(tokens[p + 1], '.') && isName(tokens[p + 2])) { p += 2; name = tokens[p].v; }
    return [name, p + 1];
}

/** The index of the parenthesis that closes the one at `open`. */
function closing(tokens, open) {
    let depth = 0;
    for (let p = open; p < tokens.length; p += 1) {
        if (punct(tokens[p], '(')) depth += 1;
        else if (punct(tokens[p], ')')) { depth -= 1; if (depth === 0) return p; }
    }
    return tokens.length;
}

/** The items between a pair of parentheses, split at the commas of the top level. */
function items(tokens, open, close) {
    const out = [];
    let current = [];
    let depth = 0;
    for (let p = open + 1; p < close; p += 1) {
        const token = tokens[p];
        if (punct(token, '(')) depth += 1;
        else if (punct(token, ')')) depth -= 1;
        if (punct(token, ',') && depth === 0) { out.push(current); current = []; continue; }
        current.push(token);
    }
    if (current.length) out.push(current);
    return out;
}

/** `(a, b DESC, c(10))` at `open` → [['a', 'b', 'c'], index after the closing parenthesis]. */
function nameList(tokens, open) {
    if (!punct(tokens[open], '(')) return [[], open];
    const close = closing(tokens, open);
    return [items(tokens, open, close).map((item) => (isName(item[0]) ? item[0].v : null)).filter(Boolean), close + 1];
}

// where the type of a column ends: the first word that starts a constraint or a column setting
const AFTER_TYPE = new Set([
    'NOT', 'NULL', 'DEFAULT', 'PRIMARY', 'UNIQUE', 'REFERENCES', 'CHECK', 'CONSTRAINT', 'COLLATE', 'GENERATED', 'AUTO_INCREMENT', 'AUTOINCREMENT',
    'IDENTITY', 'COMMENT', 'ON', 'AS', 'KEY', 'STORED', 'VIRTUAL', 'INVISIBLE', 'VISIBLE', 'SPARSE', 'ROWGUIDCOL', 'CHARSET', 'ENCODE',
]);
const endsType = (tokens, p) => {
    const token = tokens[p];
    if (!token || token.t !== 'word') return false;
    const word = token.v.toUpperCase();
    return AFTER_TYPE.has(word) || (word === 'CHARACTER' && is(tokens[p + 1], 'SET'));
};

export function parseSql(source) {
    const text = String(source ?? '');
    const tables = [];
    const byName = new Map();
    const issues = [];
    const ignored = new Map();              // what says nothing about tables: kind → { count, line }
    const ignore = (kind, line) => { const entry = ignored.get(kind) || { count: 0, line }; entry.count += 1; ignored.set(kind, entry); };
    const slice = (from, to) => text.slice(from.start, to.end).replace(/\s+/g, ' ').trim();
    const tableOf = (name) => byName.get(name.toLowerCase()) || null;

    /** REFERENCES table [(columns)] at `p` (p = the word REFERENCES) → [{ refTable, refColumns }, index after]. */
    const reference = (tokens, p) => {
        const named = qualifiedName(tokens, p + 1);
        if (!named) return [null, p + 1];
        const [refColumns, next] = nameList(tokens, named[1]);
        return [{ refTable: named[0], refColumns }, next];
    };

    /** PRIMARY KEY (…), UNIQUE (…), FOREIGN KEY (…) REFERENCES … — a constraint of a table. Returns false when it is none. */
    const tableConstraint = (table, tokens, at) => {
        let p = at;
        if (is(tokens[p], 'CONSTRAINT')) p += isName(tokens[p + 1]) && !is(tokens[p + 1], 'PRIMARY', 'UNIQUE', 'FOREIGN', 'CHECK') ? 2 : 1;
        const first = tokens[p];
        if (is(first, 'PRIMARY') && is(tokens[p + 1], 'KEY')) {
            const open = tokens.findIndex((token, i) => i > p + 1 && punct(token, '('));
            if (open < 0) return false;
            table.primaryKey = nameList(tokens, open)[0];
            return true;
        }
        if (is(first, 'UNIQUE')) {
            const open = tokens.findIndex((token, i) => i > p && punct(token, '('));
            if (open < 0) return false;
            const columns = nameList(tokens, open)[0];
            if (columns.length) table.uniques.push(columns);
            return true;
        }
        if (is(first, 'FOREIGN') && is(tokens[p + 1], 'KEY')) {
            const open = tokens.findIndex((token, i) => i > p + 1 && punct(token, '('));
            if (open < 0) return false;
            const [columns, next] = nameList(tokens, open);
            const refAt = tokens.findIndex((token, i) => i >= next && is(token, 'REFERENCES'));
            const [target] = refAt < 0 ? [null] : reference(tokens, refAt);
            if (!target || !columns.length) { issues.push({ code: 'unparsed', line: first.line, detail: slice(tokens[at], tokens[tokens.length - 1]).slice(0, 120) }); return true; }
            table.foreignKeys.push({ columns, ...target, line: first.line });
            if (tokens.some((token, i) => i > refAt && is(token, 'ON'))) ignore('ON DELETE / ON UPDATE', first.line);
            return true;
        }
        if (is(first, 'CHECK')) { ignore('CHECK', first.line); return true; }
        if (is(first, 'KEY', 'INDEX', 'FULLTEXT', 'SPATIAL', 'EXCLUDE', 'LIKE', 'PERIOD')) { ignore(first.v.toUpperCase() === 'LIKE' ? 'LIKE' : 'INDEX', first.line); return true; }
        return false;
    };

    /** `name type … constraints` → a column of the table. */
    const column = (table, tokens) => {
        if (!isName(tokens[0])) { issues.push({ code: 'unparsed', line: tokens[0].line, detail: slice(tokens[0], tokens[tokens.length - 1]).slice(0, 120) }); return; }
        const entry = { name: tokens[0].v };
        let p = 1;
        const typeStart = p;
        let depth = 0;
        while (p < tokens.length && (depth > 0 || !endsType(tokens, p))) {
            if (punct(tokens[p], '(')) depth += 1;
            else if (punct(tokens[p], ')')) depth -= 1;
            p += 1;
        }
        if (p > typeStart) entry.type = slice(tokens[typeStart], tokens[p - 1]).replace(/\[(\w+)\]/g, '$1').replace(/\s*\(\s*/g, '(').replace(/\s*\)/g, ')').replace(/\s*,\s*/g, ', ').slice(0, 200);
        while (p < tokens.length) {
            const token = tokens[p];
            if (is(token, 'NOT') && is(tokens[p + 1], 'NULL')) { entry.notNull = true; p += 2; continue; }
            if (is(token, 'NULL')) { p += 1; continue; }
            if (is(token, 'CONSTRAINT')) { p += 2; continue; }
            if (is(token, 'PRIMARY') && is(tokens[p + 1], 'KEY')) { table.primaryKey = [entry.name]; p += 2; continue; }
            if (is(token, 'UNIQUE')) { table.uniques.push([entry.name]); p += is(tokens[p + 1], 'KEY') ? 2 : 1; continue; }
            if (is(token, 'DEFAULT')) {
                const from = p + 1;
                let q = from;
                let level = 0;
                while (q < tokens.length && (level > 0 || q === from || !endsType(tokens, q))) {
                    if (punct(tokens[q], '(')) level += 1;
                    else if (punct(tokens[q], ')')) level -= 1;
                    q += 1;
                }
                if (q > from) {
                    const value = slice(tokens[from], tokens[q - 1]);
                    if (!/^null$/i.test(value)) entry.default = value.slice(0, 500);
                }
                p = Math.max(q, from);
                continue;
            }
            if (is(token, 'REFERENCES')) {
                const [target, next] = reference(tokens, p);
                if (target) table.foreignKeys.push({ columns: [entry.name], ...target, line: token.line });
                p = next;
                continue;
            }
            if (is(token, 'CHECK')) { ignore('CHECK', token.line); p = punct(tokens[p + 1], '(') ? closing(tokens, p + 1) + 1 : p + 1; continue; }
            if (is(token, 'AUTO_INCREMENT', 'AUTOINCREMENT', 'IDENTITY', 'GENERATED')) {
                // GENERATED { ALWAYS | BY DEFAULT } AS IDENTITY [(…)], GENERATED ALWAYS AS (expression) STORED, IDENTITY(1,1) …
                const identity = !is(token, 'GENERATED') || tokens.slice(p, p + 6).some((next) => is(next, 'IDENTITY'));
                ignore(identity ? 'AUTO_INCREMENT / IDENTITY' : 'GENERATED', token.line);
                p += 1;
                while (is(tokens[p], 'ALWAYS', 'BY', 'DEFAULT', 'AS', 'IDENTITY', 'STORED', 'VIRTUAL') || punct(tokens[p], '(')) p = punct(tokens[p], '(') ? closing(tokens, p) + 1 : p + 1;
                continue;
            }
            if (is(token, 'ON')) { ignore('ON DELETE / ON UPDATE', token.line); p += 1; continue; }
            if (is(token, 'COMMENT', 'COLLATE', 'CHARSET')) { p += 2; continue; }
            if (punct(token, '(')) { p = closing(tokens, p) + 1; continue; }
            p += 1;
        }
        if (table.columns.some((existing) => existing.name.toLowerCase() === entry.name.toLowerCase())) {
            issues.push({ code: 'duplicate', line: tokens[0].line, detail: `${table.name}.${entry.name}` });
            return;
        }
        table.columns.push(entry);
    };

    for (const tokens of statements(tokenizeSql(text))) {
        const first = tokens[0];
        let p = 0;
        if (is(first, 'CREATE')) {
            p = 1;
            while (is(tokens[p], 'TEMP', 'TEMPORARY', 'GLOBAL', 'LOCAL', 'UNLOGGED', 'OR', 'REPLACE', 'EXTERNAL', 'TRANSIENT', 'VIRTUAL')) p += 1;
            if (!is(tokens[p], 'TABLE')) { ignore(`CREATE ${tokens[p]?.t === 'word' ? tokens[p].v.toUpperCase() : '…'}`, first.line); continue; }
            p += 1;
            if (is(tokens[p], 'IF') && is(tokens[p + 1], 'NOT') && is(tokens[p + 2], 'EXISTS')) p += 3;
            const named = qualifiedName(tokens, p);
            if (!named) { issues.push({ code: 'unparsed', line: first.line, detail: slice(first, tokens[Math.min(tokens.length - 1, 6)]) }); continue; }
            const open = named[1];
            if (!punct(tokens[open], '(')) { issues.push({ code: 'unsupported', line: first.line, detail: `CREATE TABLE ${named[0]} … ${tokens[open]?.v || ''}`.trim() }); continue; }
            if (tableOf(named[0])) { issues.push({ code: 'duplicate', line: first.line, detail: named[0] }); continue; }
            const table = { name: named[0], line: first.line, columns: [], primaryKey: [], uniques: [], foreignKeys: [] };
            const close = closing(tokens, open);
            for (const item of items(tokens, open, close)) {
                if (!item.length) continue;
                if (!tableConstraint(table, item, 0)) column(table, item);
            }
            tables.push(table);
            byName.set(table.name.toLowerCase(), table);
            continue;
        }
        if (is(first, 'ALTER') && is(tokens[1], 'TABLE')) {
            p = 2;
            if (is(tokens[p], 'ONLY')) p += 1;
            if (is(tokens[p], 'IF') && is(tokens[p + 1], 'EXISTS')) p += 2;
            const named = qualifiedName(tokens, p);
            const table = named ? tableOf(named[0]) : null;
            if (!named) { issues.push({ code: 'unparsed', line: first.line, detail: slice(first, tokens[Math.min(tokens.length - 1, 6)]) }); continue; }
            // SQL Server: ALTER TABLE t WITH CHECK ADD CONSTRAINT …
            let from = named[1];
            if (is(tokens[from], 'WITH') && is(tokens[from + 1], 'CHECK', 'NOCHECK') && is(tokens[from + 2], 'ADD')) from += 2;
            // the actions of the statement, split at the commas of the top level
            const actions = items([{ t: 'punct', v: '(' }, ...tokens.slice(from), { t: 'punct', v: ')' }], 0, tokens.length - from + 1);
            for (const action of actions) {
                if (!is(action[0], 'ADD')) { ignore(`ALTER TABLE … ${action[0]?.t === 'word' ? action[0].v.toUpperCase() : '…'}`, first.line); continue; }
                if (!table) { issues.push({ code: 'missing-table', line: first.line, detail: named[0] }); continue; }
                let q = 1;
                if (is(action[q], 'COLUMN')) q += 1;
                if (is(action[q], 'IF') && is(action[q + 1], 'NOT') && is(action[q + 2], 'EXISTS')) q += 3;
                if (!tableConstraint(table, action.slice(q), 0)) column(table, action.slice(q));
            }
            continue;
        }
        const second = tokens[1]?.t === 'word' ? ` ${tokens[1].v.toUpperCase()}` : '';
        ignore(first.t === 'word' ? `${first.v.toUpperCase()}${is(first, 'INSERT', 'CREATE', 'DROP', 'ALTER', 'COMMENT', 'DELETE') ? second : ''}` : '…', first.line);
    }

    // a key that names a column the table does not have is said, not kept
    for (const table of tables) {
        const has = new Set(table.columns.map((c) => c.name.toLowerCase()));
        const known = (columns, what) => {
            const missing = columns.filter((name) => !has.has(name.toLowerCase()));
            if (missing.length) issues.push({ code: 'missing-column', line: table.line, detail: `${table.name}: ${what} (${missing.join(', ')})` });
            return !missing.length;
        };
        if (!known(table.primaryKey, 'PRIMARY KEY')) table.primaryKey = [];
        table.uniques = table.uniques.filter((columns) => known(columns, 'UNIQUE'));
        table.foreignKeys = table.foreignKeys.filter((key) => known(key.columns, 'FOREIGN KEY'));
    }
    for (const [kind, entry] of ignored) issues.push({ code: 'ignored', line: entry.line, detail: entry.count > 1 ? `${kind} ×${entry.count}` : kind });
    issues.sort((a, b) => a.line - b.line);
    return { tables, issues };
}
