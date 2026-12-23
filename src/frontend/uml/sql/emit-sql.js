/**
 * emit-sql.js — tables (sql-model.js) → SQL DDL text in a dialect of sql-dialects.json (pure, no DOM).
 *
 * One CREATE TABLE per entity: its columns (type, DEFAULT, NOT NULL — a primary key column is always NOT NULL), then
 * PRIMARY KEY, UNIQUE and FOREIGN KEY constraints. Tables are written parents first; a foreign key to a table that
 * can only come later (a cycle) is added with ALTER TABLE at the end where the dialect has that, else it stays
 * inline. A name is quoted only where it has to be. Types are written as the diagram has them.
 * What cannot be written (a relationship without a column to live in …) ends up as a comment, and in `issues`.
 */

/** A dialect of the definitions, ready to use: { id, label, quote, defaultType, alterForeignKeys, reserved: Set }. */
export function createDialect(definitions, id) {
    const known = definitions?.dialects?.[id] ? id : definitions?.default;
    return { id: known, ...(definitions?.dialects?.[known] || {}), reserved: new Set(definitions?.reserved || []) };
}

export const dialectIds = (definitions) => Object.keys(definitions?.dialects || {});

/** The dialect a file name suggests is none: every .sql file is read the same way. This is only "is it SQL?". */
export const isSqlPath = (definitions, path) => (definitions?.extensions || ['.sql']).some((ext) => String(path || '').toLowerCase().endsWith(ext));

export function quoteName(name, dialect) {
    const text = String(name ?? '');
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(text) && !dialect.reserved?.has(text.toLowerCase())) return text;
    const [open, close] = dialect.quote || ['"', '"'];
    return `${open}${text.split(close).join(close + close)}${close}`;
}

const NOTES = {
    'no-primary-key': 'the entity it refers to has no primary key',
    'no-foreign-key': 'no column was found that could be its foreign key',
    'bad-foreign-key': 'its foreign key names a column that does not exist',
    'duplicate-table': 'another entity has the same name',
    'duplicate-column': 'the entity has this attribute twice',
    derived: 'a derived attribute is computed, not stored',
};
/** What could not be written although it should have been (a derived attribute is left out by design). */
const UNWRITTEN = new Set(['no-primary-key', 'no-foreign-key', 'bad-foreign-key', 'duplicate-table', 'duplicate-column', 'no-type']);

/** Parents before children; what is left over (cycles) keeps its order. */
function ordered(tables) {
    const known = new Set(tables.map((table) => table.id));
    const done = new Set();
    const out = [];
    let rest = [...tables];
    while (rest.length) {
        const ready = rest.filter((table) => table.foreignKeys.every((key) => key.refId === table.id || done.has(key.refId) || !known.has(key.refId)));
        const next = ready.length ? ready : [rest[0]];
        for (const table of next) { done.add(table.id); out.push(table); }
        rest = rest.filter((table) => !done.has(table.id));
    }
    return out;
}

/**
 * @param {{ tables: object[], issues: object[] }} model   tablesFromModel(…)
 * @param {object} dialect                                 createDialect(…)
 * @param {object} options { title, only } — only = the id of one entity: just its table
 * @returns {{ text: string, tables: number, issues: object[], unwritten: number }}  unwritten = how many of the
 *          issues are about something that should have been written and was not (or was written with a stand-in)
 */
export function emitSql(model, dialect, { title = '', only = null } = {}) {
    const q = (name) => quoteName(name, dialect);
    const list = (names) => names.map(q).join(', ');
    const tables = ordered(model.tables);
    const position = new Map(tables.map((table, i) => [table.id, i]));
    const used = new Set();
    const constraintName = (table, key) => {
        const base = `fk_${table.name}_${key.columns.join('_')}`.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 58);
        let name = base;
        for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base}_${n}`;
        used.add(name.toLowerCase());
        return name;
    };
    const blocks = [];
    const later = [];
    for (const table of tables) {
        const lines = table.columns.map((column) => `    ${q(column.name)} ${column.type || dialect.defaultType}${column.default !== null && column.default !== undefined ? ` DEFAULT ${column.default}` : ''}${column.notNull ? ' NOT NULL' : ''}`);
        if (table.primaryKey.length) lines.push(`    PRIMARY KEY (${list(table.primaryKey)})`);
        for (const unique of table.uniques) lines.push(`    UNIQUE (${list(unique)})`);
        const alters = [];
        for (const key of table.foreignKeys) {
            const clause = `CONSTRAINT ${q(constraintName(table, key))} FOREIGN KEY (${list(key.columns)}) REFERENCES ${q(key.refTable)} (${list(key.refColumns)})`;
            const forward = position.has(key.refId) && position.get(key.refId) > position.get(table.id);
            if (forward && dialect.alterForeignKeys) alters.push(`ALTER TABLE ${q(table.name)} ADD ${clause};`);
            else lines.push(`    ${clause}`);
        }
        const comment = table.documentation ? `${String(table.documentation).split(/\r?\n/).map((line) => `-- ${line}`).join('\n')}\n` : '';
        const body = lines.length ? `(\n${lines.join(',\n')}\n)` : '()';
        if (only && table.id !== only) continue;
        blocks.push(`${comment}CREATE TABLE ${q(table.name)} ${body};`);
        later.push(...alters);
    }
    const notes = only ? [] : model.issues.filter((issue) => NOTES[issue.code] || issue.code === 'no-type' || issue.code === 'key-added')
        .map((issue) => (issue.code === 'no-type' ? `-- no type given for ${issue.detail}: ${dialect.defaultType} written`
            : issue.code === 'key-added' ? `-- column added: ${issue.detail}`
                : `-- not written: ${issue.detail}: ${NOTES[issue.code]}`));
    const head = only ? [] : [[title ? `-- ${String(title).replace(/\s+/g, ' ')}` : null, `-- ${dialect.label}`].filter(Boolean).join('\n')];
    const text = [...head, ...blocks, ...(later.length ? [later.join('\n')] : []), ...(notes.length ? [notes.join('\n')] : [])].join('\n\n');
    return { text: text ? `${text}\n` : '', tables: blocks.length, issues: model.issues, unwritten: model.issues.filter((issue) => UNWRITTEN.has(issue.code)).length };
}
