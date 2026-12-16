/**
 * uml/sql — ER diagram ⇄ SQL DDL (pure modules, zero third-party).
 *
 *   tablesFromModel + emitSql     entities and relationships → CREATE TABLE statements in a dialect
 *   parseSql + importSql          CREATE TABLE / ALTER TABLE … ADD → entities and relationships (merged by name)
 *   sql-dialects.json             the dialects that can be written, the extensions that are read
 */
export { tokenizeSql, parseSql } from './parse-sql.js';
export { tablesFromModel, resolveForeignKeys, primaryKeyOf, normName, isManyValued } from './sql-model.js';
export { emitSql, createDialect, dialectIds, quoteName, isSqlPath } from './emit-sql.js';
export { importSql, attributesOfTable } from './to-er.js';
