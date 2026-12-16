/**
 * sql-model.js — the entities and relationships of a document as tables (pure, no DOM).
 *
 *   resolveForeignKeys(doc)      which columns of which entity carry each relationship
 *   tablesFromModel(doc, scope)  { tables, issues } — what emit-sql.js writes
 *
 * A relationship does not have to say which columns it is made of: they are found by name. The entity at the
 * "many" end holds the foreign key; for each column of the other entity's primary key the column is looked for
 * that is called like it — `<Entity><key>` (memberId → Member.id), the key's own name (isbn → Title.isbn), then
 * a name that ends in one of them (homeBranchId → Branch.id). Columns marked FK are preferred, and a column
 * carries one relationship only. `relationship.foreignKey` ([{ column, references }]) says it outright where names
 * do not. When the entity has no such column at all — a conceptual model, as Chen notation draws it — the
 * relationship brings its own: the key of the other entity under that entity's name (`Member_id`). Only when columns
 * are marked FK and none of them fits is the relationship left unwritten: one of them is meant, and the names do
 * not say which. A many-to-many relationship has no column to live in: it becomes a table of its own; so does an
 * attribute of several values. A derived attribute is computed, not stored: it is not written.
 */
import { createIndex, getDiagram } from '../model/document.js';

/** A name reduced to what is compared: case, underscores and spaces do not matter. */
export const normName = (name) => String(name ?? '').toLowerCase().replace(/[\s_\-.]/g, '');

const MANY = new Set(['oneOrMany', 'zeroOrMany']);
const keysOf = (attribute) => attribute.keys || [];
const lower = (name) => String(name).toLowerCase();
const MANY_VALUED = /^(\*|[0-9]+\.\.\*|[0-9]+\.\.(?:[2-9]|[1-9][0-9]+)|[2-9]|[1-9][0-9]+)$/;
/** An attribute that holds several values (multiplicity above one): it cannot be a column. */
export const isManyValued = (attribute) => MANY_VALUED.test(String(attribute?.multiplicity ?? '').trim());

/** The names of the primary key columns of an entity, in the order of its attributes. */
export const primaryKeyOf = (entity) => (entity?.attributes || []).filter((a) => keysOf(a).includes('PK')).map((a) => a.name);

const attributeOf = (entity, name) => (entity?.attributes || []).find((a) => lower(a.name) === lower(name)) || null;

/**
 * For every relationship of the model: { relationId, parent, child, parentEnd, pairs: [{ column, references }], explicit }
 * (parent / child = element ids; parentEnd = 'source' | 'target', the end of the relationship the parent is at;
 * pairs = child column → parent column; added: true = the child has no such column, the relationship brings it),
 * or { manyToMany: true, source, target },
 * or { unresolved: 'no-primary-key' | 'no-foreign-key' | 'bad-foreign-key', parent, child }.
 * @returns {Map<string, object>}
 */
export function resolveForeignKeys(doc) {
    const index = createIndex(doc);
    const out = new Map();
    const claimed = new Map();              // child id → the columns that already carry a relationship
    const taken = (id) => claimed.get(id) || new Set();
    const claim = (id, pairs) => { const set = taken(id); for (const pair of pairs) set.add(lower(pair.column)); claimed.set(id, set); };

    const pending = [];
    for (const relation of doc?.model?.relations || []) {
        if (relation.kind !== 'relationship') continue;
        const source = index.elements.get(relation.source);
        const target = index.elements.get(relation.target);
        if (!source || !target) continue;
        const sourceMany = MANY.has(relation.sourceCardinality);
        const targetMany = MANY.has(relation.targetCardinality);
        // who can be the child: the "many" end; with no "many" end either, the target first.
        // A way = [parent, child, the end of the relationship the parent is at]
        const forward = [source, target, 'source'];
        const backward = [target, source, 'target'];
        const ways = sourceMany && targetMany ? [] : targetMany ? [forward] : sourceMany ? [backward] : [forward, backward];
        if (Array.isArray(relation.foreignKey) && relation.foreignKey.length) {
            const pairs = relation.foreignKey.map((pair) => ({ column: pair.column, references: pair.references }));
            const all = ways.length ? ways : [forward, backward];
            const way = all.find(([parent, child]) => pairs.every((pair) => attributeOf(child, pair.column) && attributeOf(parent, pair.references)));
            if (way) { out.set(relation.id, { relationId: relation.id, parent: way[0].id, child: way[1].id, parentEnd: way[2], pairs, explicit: true }); claim(way[1].id, pairs); } else out.set(relation.id, { relationId: relation.id, unresolved: 'bad-foreign-key', parent: all[0][0].id, child: all[0][1].id });
            continue;
        }
        if (!ways.length) { out.set(relation.id, { relationId: relation.id, manyToMany: true, source: source.id, target: target.id }); continue; }
        pending.push({ relation, ways });
    }

    // how a child column may be called for the key column `key` of `parent`, most telling first
    const TESTS = [
        (name, full) => name === full,
        (name, full, key, same) => !same && name === key,
        (name, full) => name.endsWith(full),
        (name, full, key, same, marked) => marked && name.endsWith(key),
    ];
    const attempt = (parent, child, level) => {
        const keys = primaryKeyOf(parent);
        if (!keys.length) return null;
        const used = new Set(taken(child.id));
        const marks = (child.attributes || []).some((a) => keysOf(a).includes('FK'));
        const pairs = [];
        for (const key of keys) {
            const full = normName(parent.name) + normName(key);
            // a column of the child's own primary key refers to another entity only when it is marked FK as well:
            // two entities whose keys are both called `id` are not thereby related
            const pool = (child.attributes || []).filter((a) => !used.has(lower(a.name)) && !(child === parent && lower(a.name) === lower(key))
                && (!marks || keysOf(a).includes('FK')) && !(keysOf(a).includes('PK') && !keysOf(a).includes('FK')));
            let found = null;
            for (const test of TESTS.slice(0, level + 1)) {
                found = pool.find((a) => test(normName(a.name), full, normName(key), child === parent, keysOf(a).includes('FK')));
                if (found) break;
            }
            if (!found) return null;
            used.add(lower(found.name));
            pairs.push({ column: found.name, references: key });
        }
        return pairs;
    };
    // the telling names are given out first, whatever the order of the relationships
    for (let level = 0; level < TESTS.length; level += 1) {
        for (const entry of pending) {
            if (out.has(entry.relation.id)) continue;
            for (const [parent, child, parentEnd] of entry.ways) {
                const pairs = attempt(parent, child, level);
                if (!pairs) continue;
                out.set(entry.relation.id, { relationId: entry.relation.id, parent: parent.id, child: child.id, parentEnd, pairs, explicit: false });
                claim(child.id, pairs);
                break;
            }
        }
    }
    for (const entry of pending) {
        if (out.has(entry.relation.id)) continue;
        const [parent, child, parentEnd] = entry.ways[0];
        const keys = primaryKeyOf(parent);
        // columns marked FK that no relationship took: one of them is meant, and the names do not say which
        const spare = (child.attributes || []).some((a) => keysOf(a).includes('FK') && !taken(child.id).has(lower(a.name)));
        if (!keys.length || spare) {
            out.set(entry.relation.id, { relationId: entry.relation.id, unresolved: keys.length ? 'no-foreign-key' : 'no-primary-key', parent: parent.id, child: child.id });
            continue;
        }
        // no column at all: the relationship brings its own — the key of the parent, under the parent's name
        const names = new Set([...(child.attributes || []).map((a) => lower(a.name)), ...taken(child.id)]);
        const pairs = keys.map((key) => {
            const base = `${parent.name || 'parent'}_${key}`;
            let name = base;
            for (let n = 2; names.has(lower(name)); n += 1) name = `${base}_${n}`;
            names.add(lower(name));
            return { column: name, references: key };
        });
        out.set(entry.relation.id, { relationId: entry.relation.id, parent: parent.id, child: child.id, parentEnd, pairs, explicit: false, added: true });
        claim(child.id, pairs);
    }
    return out;
}

/**
 * The tables of the model.
 * @param {object} options { scope: 'document' | 'diagram', diagramId } — diagram = the entities that diagram shows
 * @returns {{ tables: { id, name, documentation, columns: { name, type, notNull, default, added? }[], primaryKey: string[],
 *             uniques: string[][], foreignKeys: { relationId, columns, refId, refTable, refColumns }[], generated? }[],
 *             issues: { code, itemId, detail }[] }}
 *          column.added = brought by a relationship, not an attribute of the entity; table.generated = 'relationship'
 *          (many-to-many) or 'attribute' (several values): a table the model has no entity for
 */
export function tablesFromModel(doc, { scope = 'document', diagramId = null } = {}) {
    const index = createIndex(doc);
    let entities = (doc?.model?.elements || []).filter((e) => e.kind === 'entity');
    if (scope === 'diagram') {
        const shown = new Set((getDiagram(doc, diagramId)?.nodes || []).map((view) => view.ref));
        entities = entities.filter((e) => shown.has(e.id));
    }
    const issues = [];
    const tables = [];
    const byId = new Map();
    const names = new Set();
    const nameOf = (entity) => entity.name || entity.id;
    for (const entity of entities) {
        const columns = [];
        const seen = new Set();
        for (const attribute of entity.attributes || []) {
            if (attribute.isDerived) { issues.push({ code: 'derived', itemId: entity.id, detail: `${nameOf(entity)}.${attribute.name}` }); continue; }
            if (isManyValued(attribute)) continue;        // a table of its own, below
            if (seen.has(lower(attribute.name))) { issues.push({ code: 'duplicate-column', itemId: entity.id, detail: `${nameOf(entity)}.${attribute.name}` }); continue; }
            seen.add(lower(attribute.name));
            if (!attribute.type) issues.push({ code: 'no-type', itemId: entity.id, detail: `${nameOf(entity)}.${attribute.name}` });
            columns.push({
                name: attribute.name, type: attribute.type || null, notNull: !!attribute.isRequired || keysOf(attribute).includes('PK'),
                default: attribute.default === undefined || attribute.default === null || attribute.default === '' ? null : String(attribute.default),
            });
        }
        if (names.has(lower(nameOf(entity)))) issues.push({ code: 'duplicate-table', itemId: entity.id, detail: nameOf(entity) });
        names.add(lower(nameOf(entity)));
        const primaryKey = primaryKeyOf(entity);
        const table = {
            id: entity.id, name: nameOf(entity), documentation: entity.documentation || '', columns, primaryKey,
            uniques: (entity.attributes || []).filter((a) => keysOf(a).includes('UK') && seen.has(lower(a.name))).map((a) => [a.name]), foreignKeys: [],
        };
        tables.push(table);
        byId.set(entity.id, table);
    }

    const keys = resolveForeignKeys(doc);
    const label = (relation) => `${relation.name ? `"${relation.name}" ` : ''}(${nameOf(index.elements.get(relation.source))} – ${nameOf(index.elements.get(relation.target))})`;
    for (const relation of doc?.model?.relations || []) {
        if (relation.kind !== 'relationship' || !byId.has(relation.source) || !byId.has(relation.target)) continue;
        const key = keys.get(relation.id);
        if (!key) continue;
        if (key.unresolved) { issues.push({ code: key.unresolved, itemId: relation.id, detail: label(relation) }); continue; }
        if (!key.manyToMany) {
            const parent = byId.get(key.parent);
            if (key.added) {
                // the entity has no column for it: the relationship brings the key of the parent. A weak entity is
                // identified through its owner: the owner's key becomes the first part of its own
                const child = byId.get(key.child);
                const identifies = relation.isIdentifying !== false && !!index.elements.get(key.child)?.isWeak;
                for (const pair of key.pairs) {
                    child.columns.push({ name: pair.column, type: parent.columns.find((c) => lower(c.name) === lower(pair.references))?.type || null, notNull: identifies, default: null, added: true });
                }
                if (identifies) child.primaryKey = [...key.pairs.map((pair) => pair.column), ...child.primaryKey];
                issues.push({ code: 'key-added', itemId: relation.id, detail: `${byId.get(key.child).name}.${key.pairs.map((p) => p.column).join(', ')} for ${label(relation)}` });
            }
            // a child that must have exactly one parent cannot leave the key empty
            if (relation[`${key.parentEnd}Cardinality`] === 'one') {
                for (const pair of key.pairs) { const column = byId.get(key.child).columns.find((c) => lower(c.name) === lower(pair.column)); if (column) column.notNull = true; }
            }
            byId.get(key.child).foreignKeys.push({ relationId: relation.id, columns: key.pairs.map((p) => p.column), refId: parent.id, refTable: parent.name, refColumns: key.pairs.map((p) => p.references) });
            continue;
        }
        // many-to-many: a table of its own, made of the keys of both entities
        const source = byId.get(key.source);
        const target = byId.get(key.target);
        if (!source.primaryKey.length || !target.primaryKey.length) { issues.push({ code: 'no-primary-key', itemId: relation.id, detail: label(relation) }); continue; }
        let name = `${source.name}_${target.name}`;
        for (let n = 2; names.has(lower(name)); n += 1) name = `${source.name}_${target.name}_${n}`;
        names.add(lower(name));
        const same = source === target;
        const part = (table, prefix) => table.primaryKey.map((column) => ({ column: `${prefix}_${column}`, references: column, type: table.columns.find((c) => c.name === column)?.type || null }));
        const left = part(source, same ? 'source' : source.name);
        const right = part(target, same ? 'target' : target.name);
        tables.push({
            id: relation.id, name, documentation: `many-to-many${relation.name ? `: ${relation.name}` : ''}`, junction: true, generated: 'relationship',
            columns: [...left, ...right].map((p) => ({ name: p.column, type: p.type, notNull: true, default: null })),
            primaryKey: [...left, ...right].map((p) => p.column), uniques: [],
            foreignKeys: [
                { relationId: relation.id, columns: left.map((p) => p.column), refId: source.id, refTable: source.name, refColumns: left.map((p) => p.references) },
                { relationId: relation.id, columns: right.map((p) => p.column), refId: target.id, refTable: target.name, refColumns: right.map((p) => p.references) },
            ],
        });
        issues.push({ code: 'many-to-many', itemId: relation.id, detail: `${label(relation)} → ${name}` });
    }
    // an attribute of several values: a table of the entity's key and the value
    for (const entity of entities) {
        const owner = byId.get(entity.id);
        for (const attribute of (entity.attributes || []).filter((a) => !a.isDerived && isManyValued(a))) {
            if (!owner.primaryKey.length) { issues.push({ code: 'no-primary-key', itemId: entity.id, detail: `${owner.name}.${attribute.name}` }); continue; }
            let name = `${owner.name}_${attribute.name}`;
            for (let n = 2; names.has(lower(name)); n += 1) name = `${owner.name}_${attribute.name}_${n}`;
            names.add(lower(name));
            const keyColumns = owner.primaryKey.map((column) => ({ column: `${owner.name}_${column}`, references: column, type: owner.columns.find((c) => c.name === column)?.type || null }));
            if (!attribute.type) issues.push({ code: 'no-type', itemId: entity.id, detail: `${owner.name}.${attribute.name}` });
            tables.push({
                id: `${entity.id}:${attribute.name}`, name, documentation: `the values of ${owner.name}.${attribute.name}`, generated: 'attribute',
                columns: [...keyColumns.map((p) => ({ name: p.column, type: p.type, notNull: true, default: null })), { name: attribute.name, type: attribute.type || null, notNull: true, default: null }],
                primaryKey: [...keyColumns.map((p) => p.column), attribute.name], uniques: [],
                foreignKeys: [{ relationId: null, columns: keyColumns.map((p) => p.column), refId: owner.id, refTable: owner.name, refColumns: keyColumns.map((p) => p.references) }],
            });
            issues.push({ code: 'multivalued', itemId: entity.id, detail: `${owner.name}.${attribute.name} → ${name}` });
        }
    }
    return { tables, issues };
}
