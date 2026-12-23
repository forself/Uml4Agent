/**
 * to-er.js — tables read from SQL (parse-sql.js) → the entities and relationships of a document (pure, no DOM).
 *
 * Everything goes through the edit API. With `merge` (the default) a table whose name an entity already has
 * updates that entity and shows it in the diagram; other entities and whatever the SQL does not mention are left
 * alone. Without it every table becomes a new entity.
 * The rule that keeps reading back what was written from changing anything: the model changes only where the SQL
 * differs from what the model would be written as (sql-model.js). A column that is written the same keeps its
 * attribute as it is; an end of a relationship changes only when the key became mandatory / optional or unique / not
 * (SQL cannot tell "one or many" from "zero or many"); "identifying" and "weak" follow only a change of the keys.
 * What the model writes without having an entity or an attribute for it is recognised when it comes back: the
 * table of a many-to-many relationship or of an attribute of several values, the key column a relationship brought.
 * Attributes SQL never sees (derived, several values) stay; the order of the attributes is the diagram's.
 * A foreign key becomes a relationship from the table it refers to (the parent) to the table that holds it:
 *   parent end   exactly one when every column of the key is NOT NULL, else zero or one
 *   child end    zero or one when the key's columns are unique on their own, else zero or many
 *   identifying  when every column of the key is part of the child's primary key (the child is then a weak entity)
 * The columns of the key are written into the relationship only where their names would not tell (sql-model.js).
 */
import { getDiagram } from '../model/document.js';
import { addDiagram, addElement, addRelation, updateItem, showElement, showRelation, familyOfDiagram } from '../model/edit.js';
import { resolveForeignKeys, primaryKeyOf, tablesFromModel } from './sql-model.js';

const lower = (name) => String(name).toLowerCase();
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const sameSet = (a, b) => a.length === b.length && a.every((name) => b.some((other) => lower(other) === lower(name)));

/** The attributes of an entity for the columns of a table. */
export function attributesOfTable(table) {
    const pk = new Set(table.primaryKey.map(lower));
    const uk = new Set(table.uniques.filter((columns) => columns.length === 1).map((columns) => lower(columns[0])));
    const fk = new Set(table.foreignKeys.flatMap((key) => key.columns.map(lower)));
    return table.columns.map((column) => {
        const attribute = { name: column.name };
        if (column.type) attribute.type = column.type;
        if (column.default !== undefined && column.default !== null && column.default !== '') attribute.default = column.default;
        const keys = [['PK', pk], ['FK', fk], ['UK', uk]].filter(([, set]) => set.has(lower(column.name))).map(([key]) => key);
        if (keys.length) attribute.keys = keys;
        if (column.notNull && !pk.has(lower(column.name))) attribute.isRequired = true;
        return attribute;
    });
}

/**
 * @param {object} doc
 * @param {string|null} diagramId   the diagram of the ER family to draw into; anything else (null, a UML diagram) = a new ER diagram
 * @param {{ tables: object[], issues: object[] }} parsed   parseSql(…)
 * @param {object} options { rules, defaults, notation, name, merge = true }
 * @returns {{ diagramId, createdDiagram, wasEmpty, created: string[], shown: string[], updated: string[],
 *             relations: { created: string[], updated: string[] }, tables: number, changed: boolean, issues: object[] }}
 */
export function importSql(doc, diagramId, parsed, { rules = null, defaults = null, notation = null, name = null, merge = true } = {}) {
    const issues = [];
    const result = { diagramId: null, createdDiagram: false, wasEmpty: false, created: [], shown: [], updated: [], relations: { created: [], updated: [] }, tables: parsed.tables.length, changed: false, issues };
    if (!parsed.tables.length) return result;
    // (a document whose diagram is yet to be made: nothing is written yet, so nothing is recognised)
    let diagram = diagramId ? getDiagram(doc, diagramId) : null;
    // any diagram of the ER family will do (crow's foot or Chen); when the rules are not given, the crow's foot one
    const isEr = (type) => (rules?.families ? familyOfDiagram(rules, type) === 'er' : type === 'er');
    if (!diagram || !isEr(diagram.type)) {
        diagram = getDiagram(doc, addDiagram(doc, 'er', { rules, defaults, name: name || null }).id);
        result.createdDiagram = true;
    }
    result.diagramId = diagram.id;
    result.wasEmpty = !(diagram.nodes || []).length;
    const onDiagram = (id) => (diagram.nodes || []).some((view) => view.ref === id);
    const element = (id) => doc.model.elements.find((e) => e.id === id);

    // tables → entities
    const existing = new Map();
    if (merge) for (const e of doc.model.elements) if (e.kind === 'entity' && e.name && !existing.has(lower(e.name))) existing.set(lower(e.name), e.id);
    const entityOf = new Map();          // table name (lower) → element id
    const tableOf = new Map(parsed.tables.map((table) => [lower(table.name), table]));
    // what the model says now, in the terms of SQL: the yardstick for "did anything change?"
    const written = new Map(tablesFromModel(doc).tables.map((table) => [table.id, table]));
    const keysBefore = resolveForeignKeys(doc);
    const wasIdentifying = (relationId) => {
        const key = keysBefore.get(relationId);
        const pk = (written.get(key?.child)?.primaryKey || []).map(lower);
        return !!key?.pairs && key.pairs.every((pair) => pk.includes(lower(pair.column)));
    };
    const wasWeak = (id) => [...keysBefore.values()].some((key) => key.child === id && wasIdentifying(key.relationId));
    // tables the model writes without having an entity for them (many-to-many, an attribute of several values)
    const generated = new Set(merge ? [...written.values()].filter((table) => table.generated).map((table) => lower(table.name)) : []);
    const own = (table) => generated.has(lower(table.name)) && !existing.has(lower(table.name));
    result.tables = parsed.tables.filter((table) => !own(table)).length;
    for (const table of parsed.tables) {
        if (own(table)) continue;
        const attributes = attributesOfTable(table);
        for (const unique of table.uniques) if (unique.length > 1) issues.push({ code: 'composite-unique', line: table.line, detail: `${table.name} (${unique.join(', ')})` });
        const known = existing.get(lower(table.name));
        if (known) {
            const entity = element(known);
            const before = written.get(known);
            const was = new Map((before?.columns || []).map((c) => [lower(c.name), c]));
            const keysWritten = (name) => [['PK', before?.primaryKey || []], ['FK', (before?.foreignKeys || []).flatMap((key) => key.columns)], ['UK', (before?.uniques || []).filter((u) => u.length === 1).map((u) => u[0])]]
                .filter(([, columns]) => columns.some((column) => lower(column) === lower(name))).map(([key]) => key);
            const incoming = new Map(attributes.filter((a) => !was.get(lower(a.name))?.added).map((a) => [lower(a.name), a]));
            const merged = [];
            for (const old of entity.attributes || []) {
                const column = was.get(lower(old.name));
                if (!column) { merged.push(old); continue; }                 // SQL never had it (derived, several values)
                const next = incoming.get(lower(old.name));
                if (!next) continue;                                         // the column is gone
                incoming.delete(lower(old.name));
                const now = table.columns.find((c) => lower(c.name) === lower(old.name));
                // a column that the model would write exactly like this keeps its attribute untouched
                const unchanged = old.name === next.name && (column.type || null) === (now.type || null) && !!column.notNull === (!!now.notNull || (next.keys || []).includes('PK'))
                    && (column.default ?? null) === (now.default ?? null) && same(keysWritten(old.name), next.keys || []);
                merged.push(unchanged ? old : next);
            }
            merged.push(...incoming.values());
            if (!same(entity.attributes || [], merged)) { updateItem(doc, known, { attributes: merged.length ? merged : null }); result.updated.push(known); }
            if (!onDiagram(known)) { showElement(doc, diagram.id, known, { rules, x: 0, y: 0 }); result.shown.push(known); }
            entityOf.set(lower(table.name), known);
            continue;
        }
        const made = addElement(doc, diagram.id, 'entity', { rules, defaults, notation, x: 0, y: 0, props: { name: table.name, ...(attributes.length ? { attributes } : {}) } });
        // the size a hand-placed entity starts with is only a minimum here: the table is as tall as its columns
        const view = diagram.nodes.find((node) => node.ref === made.id);
        if (view) { delete view.w; delete view.h; }
        result.created.push(made.id);
        entityOf.set(lower(table.name), made.id);
    }

    // foreign keys → relationships
    const wanted = [];                  // { relationId, pairs } — to check that the names tell the same columns
    const claimed = new Set();          // the relationships in it: each stands for one key
    // which columns carry each relationship now. Looked up only when some relationship could be the one, and again only
    // after a change: for every key it would take minutes in a script of two thousand
    let resolved = null;
    const columnsNow = () => { resolved = resolved || resolveForeignKeys(doc); return resolved; };
    const weak = new Set();
    for (const table of parsed.tables) {
        if (own(table)) continue;
        const childId = entityOf.get(lower(table.name));
        const pk = table.primaryKey;
        for (const key of table.foreignKeys) {
            const parentTable = tableOf.get(lower(key.refTable));
            const parentId = entityOf.get(lower(key.refTable)) || existing.get(lower(key.refTable));
            if (!parentId) { issues.push({ code: 'missing-table', line: key.line, detail: `${table.name} → ${key.refTable}` }); continue; }
            const refColumns = key.refColumns.length ? key.refColumns : (parentTable ? parentTable.primaryKey : primaryKeyOf(element(parentId)));
            if (refColumns.length !== key.columns.length) { issues.push({ code: 'bad-foreign-key', line: key.line, detail: `${table.name} (${key.columns.join(', ')}) → ${key.refTable}` }); continue; }
            const pairs = key.columns.map((column, i) => ({ column, references: refColumns[i] }));
            const columnOf = (column) => table.columns.find((c) => lower(c.name) === lower(column));
            const inKey = (column) => pk.some((p) => lower(p) === lower(column));
            const mandatory = key.columns.every((column) => columnOf(column)?.notNull || inKey(column));
            const alone = sameSet(key.columns, pk) || table.uniques.some((unique) => sameSet(unique, key.columns));
            const identifying = key.columns.every(inKey);
            if (identifying) weak.add(childId);
            const parentEnd = mandatory ? 'one' : 'zeroOrOne';
            const childEnd = alone ? 'zeroOrOne' : 'zeroOrMany';

            // a relationship that already stands for this key keeps its name and its direction
            const joins = (r) => (r.source === parentId && r.target === childId) || (r.source === childId && r.target === parentId);
            const match = doc.model.relations.find((r) => {
                if (r.kind !== 'relationship' || !joins(r) || claimed.has(r.id)) return false;
                const found = columnsNow().get(r.id);
                return !!found && found.parent === parentId && found.child === childId && Array.isArray(found.pairs)
                    && found.pairs.length === pairs.length && found.pairs.every((pair, i) => lower(pair.column) === lower(pairs[i].column) && lower(pair.references) === lower(pairs[i].references));
            });
            if (match) {
                // an end changes only when the key became mandatory / optional, or unique / not
                const ends = columnsNow().get(match.id).parentEnd === 'source' ? ['sourceCardinality', 'targetCardinality'] : ['targetCardinality', 'sourceCardinality'];
                const patch = {};
                if ((match[ends[0]] === 'one') !== mandatory) patch[ends[0]] = parentEnd;
                if (['oneOrMany', 'zeroOrMany'].includes(match[ends[1]]) === alone || !match[ends[1]]) patch[ends[1]] = childEnd;
                if (wasIdentifying(match.id) !== identifying) patch.isIdentifying = identifying ? null : false;
                if (Object.keys(patch).length) { updateItem(doc, match.id, patch); result.relations.updated.push(match.id); resolved = null; }
                if (!(diagram.edges || []).some((view) => view.ref === match.id)) showRelation(doc, diagram.id, match.id);
                wanted.push({ relationId: match.id, pairs });
                claimed.add(match.id);
                continue;
            }
            const made = addRelation(doc, diagram.id, 'relationship', parentId, childId, {
                rules, defaults, props: { sourceCardinality: parentEnd, targetCardinality: childEnd, ...(identifying ? {} : { isIdentifying: false }) },
            });
            resolved = null;
            result.relations.created.push(made.id);
            wanted.push({ relationId: made.id, pairs });
            claimed.add(made.id);
        }
    }
    // where the names of the columns would tell another story, the relationship says its columns itself
    for (let round = 0; round < 3; round += 1) {
        const now = resolveForeignKeys(doc);
        let fixed = 0;
        for (const { relationId, pairs } of wanted) {
            const found = now.get(relationId);
            const tells = !!found && Array.isArray(found.pairs) && found.pairs.length === pairs.length
                && found.pairs.every((pair, i) => lower(pair.column) === lower(pairs[i].column) && lower(pair.references) === lower(pairs[i].references));
            if (tells) continue;
            updateItem(doc, relationId, { foreignKey: pairs });
            fixed += 1;
        }
        if (!fixed) break;
    }
    // an entity that is identified through another is a weak entity (an entity that was there follows a change only)
    for (const table of parsed.tables) {
        if (own(table)) continue;
        const id = entityOf.get(lower(table.name));
        const entity = element(id);
        if (!!entity.isWeak === weak.has(id)) continue;
        if (!result.created.includes(id) && wasWeak(id) === weak.has(id)) continue;
        updateItem(doc, id, { isWeak: weak.has(id) ? true : null });
        if (!result.created.includes(id) && !result.updated.includes(id)) result.updated.push(id);
    }
    result.changed = result.createdDiagram || !!(result.created.length || result.shown.length || result.updated.length || result.relations.created.length || result.relations.updated.length);
    return result;
}
