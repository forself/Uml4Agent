/**
 * mini-schema.js — checks a JSON value against a JSON Schema (pure, no dependencies).
 *
 *   validateAgainstSchema(schema, value)  → { valid, errors: [{ path, message }] }   path = JSON pointer into the value
 *   schemaProblems(schema)                → [{ path, message }]                      path = where in the schema
 *   assertSchema(schema, name)            → the schema, checked and frozen; throws a SchemaError that names the problems
 *
 * The schema language is a closed part of JSON Schema draft 2020-12: the keywords of KEYWORDS, and nothing else. A
 * schema is looked through as a whole before it is used for the first time, and one that says anything this file does
 * not do is not used at all (SchemaError). The alternative, leaving out what is not known, is the one mistake nobody
 * notices: the rule stands in the schema, and every document it was written to stop passes. For the same reason these
 * are refused, though JSON Schema allows most of them:
 *   - a keyword with a value that is no such rule ("required": "name"), or that everything fits (a pattern without its $),
 *   - a condition beside a $ref: it belongs into an allOf together with the $ref,
 *   - a $ref to anything but a definition of the same file, by its own name ("#/$defs/toString" is not one),
 *   - a rule about one type where the value is of another, or where the schema does not say itself what type it is of,
 *   - a rule about a property the object cannot have, a schema in an anyOf that adds nothing to the others,
 *   - a schema that says nothing ({}: write true when anything is meant),
 *   - a property called like a keyword that holds schemas: "items" or "additionalProperties" one level too deep,
 *   - schemas that lead back to themselves without going into the value, or are nested more than DEPTH deep.
 * assertSchema and schemaProblems look at a whole file: there a definition nothing leads to is a problem as well, because
 * that is what a $ref to the wrong definition leaves behind.
 * A schema in use is frozen, so what was checked is what is applied.
 *
 * To support a further keyword: give it a line in KEYWORDS and do it in check().
 */

const DIALECT = 'https://json-schema.org/draft/2020-12/schema';
const TYPES = ['null', 'boolean', 'object', 'array', 'number', 'integer', 'string'];
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
/** How many problems the message of a SchemaError names, and how much of a path it shows. */
const NAMED = 8;
const PATH = 160;
/** How deep schemas may be nested, also through $ref: more than anybody writes, and far less than a call stack holds. */
const DEPTH = 100;

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** An object as JSON.parse makes it: a Map, say, has no keys to look at and would count as a schema without rules. */
function isPlain(value) {
    return isObject(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

const isText = (value) => typeof value === 'string';
const isDistinct = (list) => new Set(list).size === list.length;

/** A value JSON can hold. JSON.parse makes Infinity of 1e400, and nothing would ever be equal to that. */
function isJson(value, depth = 0) {
    if (typeof value === 'number') return Number.isFinite(value);
    if (value === null || typeof value !== 'object') return value !== undefined;
    return depth < DEPTH && Object.values(value).every((entry) => isJson(entry, depth + 1));
}

/** Does every text fit? What fits the empty text fits at the start of any other, unless it looks at what comes next. */
const fitsAnyText = (pattern) => regexOf(pattern).test('') && !/\$|\\[bB]|\(\?<?[=!]/.test(pattern);

/** What the value of a keyword has to be: a test, and the words for the message. */
const FORMS = {
    text: [isText, 'a text'],
    dialect: [(value) => value === DIALECT, `"${DIALECT}"`],
    flag: [(value) => typeof value === 'boolean', 'true or false'],
    count: [(value) => Number.isInteger(value) && value >= 0, 'a whole number, 0 or more'],
    number: [(value) => Number.isFinite(value), 'a number'],
    any: [isJson, 'a JSON value'],
    values: [(value) => Array.isArray(value) && value.length > 0 && isJson(value), 'a list with at least one JSON value'],
    names: [(value) => Array.isArray(value) && value.length > 0 && value.every(isText) && isDistinct(value), 'a list of different names, at least one'],
    types: [(value) => {
        const list = Array.isArray(value) ? value : [value];
        return list.length > 0 && isDistinct(list) && list.every((name) => TYPES.includes(name));
    }, `one or more of ${TYPES.join(', ')}`],
    pattern: [(value) => {
        try { return isText(value) && !fitsAnyText(value); } catch { return false; }
    }, 'a regular expression that does not fit every text'],
    // the forms that hold further schemas; those are looked at one by one
    schema: [(value) => typeof value === 'boolean' || isPlain(value), 'a schema (an object, true or false)'],
    schemas: [(value) => Array.isArray(value) && value.length > 0, 'a list with at least one schema'],
    schemaMap: [isPlain, 'an object of schemas'],
};

/**
 * Every keyword there is: the form of its value, and the type it is about (none = any).
 * `note`: says something about the schema, but is no rule. `root`: only at the top of a schema. `same`: its schemas
 * look at the same value again, not at something inside it.
 */
const KEYWORDS = new Map(Object.entries({
    $schema: { form: 'dialect', note: true, root: true },
    $id: { form: 'text', note: true, root: true },
    $comment: { form: 'text', note: true },
    title: { form: 'text', note: true },
    description: { form: 'text', note: true },
    $defs: { form: 'schemaMap', note: true, root: true },
    $ref: { form: 'text' },
    type: { form: 'types' },
    const: { form: 'any' },
    enum: { form: 'values' },
    allOf: { form: 'schemas', same: true },
    anyOf: { form: 'schemas', same: true },
    oneOf: { form: 'schemas', same: true },
    not: { form: 'schema', same: true },
    minLength: { form: 'count', about: 'string' },
    maxLength: { form: 'count', about: 'string' },
    pattern: { form: 'pattern', about: 'string' },
    minimum: { form: 'number', about: 'number' },
    maximum: { form: 'number', about: 'number' },
    exclusiveMinimum: { form: 'number', about: 'number' },
    exclusiveMaximum: { form: 'number', about: 'number' },
    items: { form: 'schema', about: 'array' },
    minItems: { form: 'count', about: 'array' },
    maxItems: { form: 'count', about: 'array' },
    uniqueItems: { form: 'flag', about: 'array' },
    properties: { form: 'schemaMap', about: 'object' },
    required: { form: 'names', about: 'object' },
    additionalProperties: { form: 'schema', about: 'object' },
    propertyNames: { form: 'schema', about: 'object' },
}));

/** The keywords that are rules. The tests go through them: every one has to stop something. */
export const SCHEMA_RULES = Object.freeze([...KEYWORDS].filter(([, keyword]) => !keyword.note).map(([name]) => name));

/* ───────────────────────── is the schema one? ───────────────────────── */

const expressions = new Map();
function regexOf(pattern) {
    if (!expressions.has(pattern)) expressions.set(pattern, new RegExp(pattern, 'u'));
    return expressions.get(pattern);
}

const brief = (text, length) => (text.length > length ? `${text.slice(0, length)}…` : text);
/** A path: where it starts and where it ends say more than the middle. */
const briefPath = (path) => (path.length > PATH ? `${path.slice(0, PATH / 2)}…${path.slice(-PATH / 2)}` : path);

const shown = (value) => {
    if (typeof value === 'number') return String(value);
    try { return brief(JSON.stringify(value) ?? String(value), 60); } catch { return 'a value that is no JSON'; }
};

function pointer(path, key) {
    const name = String(key);
    return `${path}/${/[~/]/.test(name) ? name.replace(/~/g, '~0').replace(/\//g, '~1') : name}`;
}

/** The schemas directly inside a schema: [[keyword, path, schema]]. */
function innerSchemas(schema, path) {
    const inner = [];
    for (const [key, value] of Object.entries(schema)) {
        const at = pointer(path, key);
        const { form } = KEYWORDS.get(key) || {};
        if (form === 'schema') inner.push([key, at, value]);
        else if (form === 'schemas' && Array.isArray(value)) value.forEach((entry, i) => inner.push([key, pointer(at, i), entry]));
        else if (form === 'schemaMap' && isPlain(value)) for (const [name, entry] of Object.entries(value)) inner.push([key, pointer(at, name), entry]);
    }
    return inner;
}

/** The definitions of a schema by the $ref that names them. */
function definitionsOf(root) {
    const $defs = isPlain(root) && isPlain(root.$defs) ? root.$defs : {};
    return new Map(Object.entries($defs).map(([name, schema]) => [`#${pointer('/$defs', name)}`, schema]));
}

/** Is it written in the language: known keywords with values that are such rules, in places where they may stand. */
function writingProblems(root, definitions) {
    const problems = [];
    const problem = (path, message) => problems.push({ path, message });
    const visit = (schema, path, depth) => {
        if (typeof schema === 'boolean') return;
        if (!isPlain(schema)) { problem(path, `must be ${FORMS.schema[1]}, not ${shown(schema)}`); return; }
        if (depth > DEPTH) { problem(path, `is nested too deeply (at most ${DEPTH} schemas inside each other)`); return; }
        for (const [key, value] of Object.entries(schema)) {
            const keyword = KEYWORDS.get(key);
            if (!keyword) { problem(path, `unknown keyword ${shown(key)}`); continue; }
            const [fits, words] = FORMS[keyword.form];
            // (a single schema is looked at below, at its own place)
            if (keyword.form !== 'schema' && !fits(value)) problem(path, `"${key}" must be ${words}, not ${shown(value)}`);
            else if (key === '$ref' && !definitions.has(value)) problem(path, `"$ref" leads to no definition ("#/$defs/…"): ${shown(value)}`);
            if (keyword.root && path) problem(path, `"${key}" belongs at the top of the schema`);
            if (has(schema, '$ref') && key !== '$ref' && !keyword.note) problem(path, `"${key}" beside "$ref" (put both into an "allOf")`);
        }
        if (Object.keys(schema).every((key) => KEYWORDS.get(key)?.note)) problem(path, 'has no rule, so every value fits (write true if that is meant)');
        for (const name of isPlain(schema.properties) ? Object.keys(schema.properties) : []) {
            if (['schema', 'schemas', 'flag'].includes(KEYWORDS.get(name)?.form)) problem(pointer(path, 'properties'), `"${name}" is a keyword and cannot be a property: it belongs beside "properties", not into it`);
        }
        for (const [, at, entry] of innerSchemas(schema, path)) visit(entry, at, depth + 1);
    };
    if (typeof root === 'boolean') problem('', 'must be an object with at least one rule, not true or false');
    visit(root, '', 1);
    return problems;
}

/** The definitions that come back to themselves, or go on for too long, while they are still looking at the same value. */
function loopProblems(definitions) {
    const problems = [];
    const done = new Set();
    const open = new Set();
    const follow = (schema, path) => {
        if (typeof schema === 'boolean' || done.has(schema)) return;
        if (open.has(schema)) { problems.push({ path, message: 'leads back to itself without going into the value' }); return; }
        if (open.size >= DEPTH) { problems.push({ path, message: `is nested too deeply (at most ${DEPTH} schemas that look at the same value)` }); return; }
        open.add(schema);
        if (has(schema, '$ref')) follow(definitions.get(schema.$ref), schema.$ref.slice(1));
        for (const [key, at, inner] of innerSchemas(schema, path)) if (KEYWORDS.get(key).same) follow(inner, at);
        open.delete(schema);
        done.add(schema);
    };
    for (const [ref, schema] of definitions) follow(schema, ref.slice(1));
    return problems;
}

/** Work something out about a schema once, however many ways lead to it. */
function remember(workOut) {
    const known = new Map();
    return (schema) => {
        if (!known.has(schema)) known.set(schema, workOut(schema));
        return known.get(schema);
    };
}

const typeWords = (types) => types.filter((type) => type !== 'integer' || !types.includes('number')).join(' or ');

/** The rules that stop nothing, because of what else is said about the same value. */
function idleRules(root, definitions) {
    const problems = [];
    const problem = (path, message) => problems.push({ path, message });

    /** The types of the values that can fit a schema, as far as its rules about the value itself tell. */
    const typesOf = remember((schema) => {
        const limits = [];
        if (has(schema, '$ref')) limits.push(typesOf(definitions.get(schema.$ref)));
        if (has(schema, 'type')) limits.push([schema.type].flat().flatMap((type) => (type === 'number' ? ['number', 'integer'] : type)));
        if (has(schema, 'const')) limits.push([typeOf(schema.const)]);
        if (has(schema, 'enum')) limits.push(schema.enum.map(typeOf));
        if (has(schema, 'allOf')) limits.push(...schema.allOf.map(typesOf));
        for (const key of ['anyOf', 'oneOf']) if (has(schema, key)) limits.push(schema[key].flatMap(typesOf));
        return TYPES.filter((type) => limits.every((list) => list.includes(type)));
    });

    /** The names an object that fits can have at the most ("additionalProperties": false); null = any. */
    const fewer = (some, others) => (some && others ? some.filter((name) => others.includes(name)) : some || others);
    const namesOf = remember((schema) => {
        let names = schema.additionalProperties === false ? Object.keys(schema.properties || {}) : null;
        if (has(schema, '$ref')) names = fewer(names, namesOf(definitions.get(schema.$ref)));
        for (const inner of schema.allOf || []) names = fewer(names, namesOf(inner));
        return names;
    });

    /** Nothing but a type: whatever is of that type fits. */
    const isOnlyType = remember((schema) => {
        if (typeof schema === 'boolean') return schema;
        if (has(schema, '$ref')) return isOnlyType(definitions.get(schema.$ref));
        return Object.keys(schema).every((key) => key === 'type' || KEYWORDS.get(key).note);
    });

    /** `possible`, `names`: the types and the names of properties the value can have, by what stands around the schema. */
    const visit = (schema, path, possible, names) => {
        if (typeof schema === 'boolean') return;
        const own = typesOf(schema);
        const types = possible.filter((type) => own.includes(type));
        if (!types.length) { problem(path, `no value fits: ${own.length ? `type ${typeWords(own)} is not possible here` : 'the types asked for exclude each other'}`); return; }
        for (const key of Object.keys(schema)) {
            const { about } = KEYWORDS.get(key);
            if (!about) continue;
            if (types.length === TYPES.length) problem(path, `"${key}" is about type ${about}, and the schema does not say itself that the value is of that type (add "type", also when it stands elsewhere)`);
            else if (!types.some((type) => type === about || (type === 'integer' && about === 'number'))) problem(path, `"${key}" has no effect on type ${typeWords(types)}`);
        }
        const all = fewer(names, namesOf(schema));
        if (all) {
            for (const name of new Set([...Object.keys(schema.properties || {}), ...(schema.required || [])])) {
                if (!all.includes(name)) problem(path, `the object cannot have a property ${shown(name)} ("additionalProperties" is false, and "properties" does not name it)`);
            }
        }
        if (has(schema, 'anyOf')) {
            // which schemas of the anyOf let everything of a type through; two are enough to find one that is not itself
            const open = new Map(types.map((type) => [type, []]));
            schema.anyOf.forEach((inner, i) => { if (isOnlyType(inner)) for (const type of typesOf(inner)) if (open.get(type)?.length < 2) open.get(type).push(i); });
            schema.anyOf.forEach((inner, i) => {
                const taken = types.filter((type) => typesOf(inner).includes(type));
                if (inner === true || (taken.length && taken.every((type) => open.get(type).some((other) => other !== i)))) problem(`${path}/anyOf/${i}`, inner === true ? 'lets every value through, so the "anyOf" stops nothing' : 'adds nothing: the "anyOf" has another schema that lets all its values through');
            });
        }
        for (const [key, at, inner] of innerSchemas(schema, path)) {
            if (KEYWORDS.get(key).same) visit(inner, at, types, all);
            else visit(inner, at, key === 'propertyNames' ? ['string'] : TYPES, null);
        }
    };
    visit(root, '', TYPES, null);
    return problems;
}

/** The definitions no way leads to from the top of the schema. */
function unusedDefinitions(root, definitions) {
    const used = new Set();
    const collect = (schema) => {
        if (has(schema, '$ref')) used.add(schema.$ref);
        for (const [key, , inner] of innerSchemas(schema, '')) if (key !== '$defs') collect(inner);
    };
    collect(root);
    for (const ref of used) collect(definitions.get(ref));       // (goes on with those added on the way)
    return [...definitions.keys()].filter((ref) => !used.has(ref)).map((ref) => ({ path: ref.slice(1), message: 'a definition nothing leads to' }));
}

/**
 * Look through a whole schema: { problems, unused, definitions }. Each look needs what the ones before it have found to
 * be right, so the problems are those of the first look that finds any.
 */
function examine(root) {
    const definitions = definitionsOf(root);
    let problems = writingProblems(root, definitions);
    if (!problems.length) problems = loopProblems(definitions);
    if (!problems.length) problems = idleRules(root, definitions);
    return { problems, unused: problems.length ? [] : unusedDefinitions(root, definitions), definitions };
}

function freeze(value) {
    if (value === null || typeof value !== 'object') return;
    Object.freeze(value);
    for (const entry of Object.values(value)) freeze(entry);
}

export class SchemaError extends Error {
    constructor(name, problems) {
        const lines = problems.slice(0, NAMED).map(({ path, message }) => `#${briefPath(path)}: ${message}`);
        if (problems.length > NAMED) lines.push(`… ${problems.length - NAMED} more`);
        super(`${name} cannot be used:\n${lines.join('\n')}`);
        this.name = 'SchemaError';
        this.problems = problems;
    }
}

/** The schemas in use → what examine() found out about them. */
const inUse = new WeakMap();

const lookThrough = (schema) => inUse.get(schema) || examine(schema);

/** From here on it cannot be changed, and need not be looked through again. */
function use(schema, found) {
    if (inUse.has(schema)) return;
    freeze(schema);
    inUse.set(schema, found);
}

/** What is wrong with the schema of a whole file. */
export function schemaProblems(schema) {
    const { problems, unused } = lookThrough(schema);
    return [...problems, ...unused];
}

export function assertSchema(schema, name) {
    const found = lookThrough(schema);
    const problems = [...found.problems, ...found.unused];
    if (problems.length) throw new SchemaError(name, problems);
    use(schema, found);
    return schema;
}

/* ───────────────────────── does the value fit? ───────────────────────── */

function typeOf(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    // (JSON has no NaN and no Infinity: such a number would be saved as null)
    if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : Number.isFinite(value) ? 'number' : String(value);
    return typeof value;
}

function matchesType(expected, value) {
    const actual = typeOf(value);
    if (expected === 'number') return actual === 'number' || actual === 'integer';
    return expected === actual;
}

function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (typeof value === 'number' && !Number.isFinite(value)) return String(value);      // (JSON.stringify makes null of it)
    if (isObject(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
    return JSON.stringify(value);
}

/** The length of a text in characters, as JSON Schema counts it: 😀 is one, though JavaScript stores it as two. */
const lengthOf = (text) => [...text].length;
const isShorter = (text, limit) => text.length < 2 * limit && lengthOf(text) < limit;
const isLonger = (text, limit) => text.length > limit && (text.length > 2 * limit || lengthOf(text) > limit);

/** @param {{ definitions: Map, unsafe: Set }} context  unsafe = the paths of unsafe keys, wherever the check comes by */
function check(schema, value, path, context, errors) {
    if (schema === true) return;
    if (schema === false) { errors.push({ path, message: 'schema forbids any value here' }); return; }

    if (has(schema, '$ref')) {
        check(context.definitions.get(schema.$ref), value, path, context, errors);
        return;
    }

    if (has(schema, 'type')) {
        const types = [schema.type].flat();
        if (!types.some((t) => matchesType(t, value))) {
            errors.push({ path, message: `expected type ${types.join('|')}, got ${typeOf(value)}` });
            return;
        }
    }
    if (has(schema, 'const') && stable(schema.const) !== stable(value)) {
        errors.push({ path, message: `expected const ${JSON.stringify(schema.const)}` });
    }
    if (has(schema, 'enum') && !schema.enum.some((e) => stable(e) === stable(value))) {
        // long enums (47 element kinds) would bury the message: show the first few and how many there are
        const first = schema.enum.slice(0, 6).map((e) => JSON.stringify(e)).join(', ');
        const more = schema.enum.length > 6 ? `, … ${schema.enum.length} values` : '';
        errors.push({ path, message: `value ${JSON.stringify(value)} not in enum [${first}${more}]` });
    }

    if (typeof value === 'string') {
        if (has(schema, 'minLength') && isShorter(value, schema.minLength)) errors.push({ path, message: `shorter than minLength ${schema.minLength}` });
        if (has(schema, 'maxLength') && isLonger(value, schema.maxLength)) errors.push({ path, message: `longer than maxLength ${schema.maxLength}` });
        if (has(schema, 'pattern') && !regexOf(schema.pattern).test(value)) errors.push({ path, message: `does not match pattern ${schema.pattern}` });
    }

    if (typeof value === 'number') {
        if (has(schema, 'minimum') && !(value >= schema.minimum)) errors.push({ path, message: `below minimum ${schema.minimum}` });
        if (has(schema, 'maximum') && !(value <= schema.maximum)) errors.push({ path, message: `above maximum ${schema.maximum}` });
        if (has(schema, 'exclusiveMinimum') && !(value > schema.exclusiveMinimum)) errors.push({ path, message: `must be > ${schema.exclusiveMinimum}` });
        if (has(schema, 'exclusiveMaximum') && !(value < schema.exclusiveMaximum)) errors.push({ path, message: `must be < ${schema.exclusiveMaximum}` });
    }

    if (Array.isArray(value)) {
        if (has(schema, 'minItems') && value.length < schema.minItems) errors.push({ path, message: `fewer than minItems ${schema.minItems}` });
        if (has(schema, 'maxItems') && value.length > schema.maxItems) errors.push({ path, message: `more than maxItems ${schema.maxItems}` });
        if (schema.uniqueItems === true) {
            const seen = new Set();
            value.forEach((item, index) => {
                const key = stable(item);
                if (seen.has(key)) errors.push({ path: `${path}/${index}`, message: 'duplicate item (uniqueItems)' });
                seen.add(key);
            });
        }
        if (has(schema, 'items')) value.forEach((item, index) => check(schema.items, item, `${path}/${index}`, context, errors));
    }

    if (isObject(value)) {
        const keys = Object.keys(value);
        // (apart from the other errors: inside a "not" or a "oneOf" an error can be what makes the value fit)
        for (const key of keys) if (UNSAFE_KEYS.has(key)) context.unsafe.add(pointer(path, key));
        for (const key of has(schema, 'required') ? schema.required : []) {
            if (!has(value, key)) errors.push({ path, message: `missing required property "${key}"` });
        }
        const props = has(schema, 'properties') ? schema.properties : {};
        for (const key of keys) {
            if (has(props, key)) {
                check(props[key], value[key], pointer(path, key), context, errors);
            } else if (schema.additionalProperties === false) {
                errors.push({ path: pointer(path, key), message: 'unknown property' });
            } else if (has(schema, 'additionalProperties')) {
                check(schema.additionalProperties, value[key], pointer(path, key), context, errors);
            }
            if (has(schema, 'propertyNames')) check(schema.propertyNames, key, pointer(path, key), context, errors);
        }
    }

    const matches = (sub) => { const found = []; check(sub, value, path, context, found); return found.length === 0; };
    if (has(schema, 'allOf')) schema.allOf.forEach((sub) => check(sub, value, path, context, errors));
    if (has(schema, 'anyOf') && !schema.anyOf.some(matches)) errors.push({ path, message: 'matches none of anyOf' });
    if (has(schema, 'oneOf')) {
        const count = schema.oneOf.filter(matches).length;
        if (count !== 1) errors.push({ path, message: `matches ${count} of oneOf (expected exactly 1)` });
    }
    if (has(schema, 'not') && matches(schema.not)) errors.push({ path, message: 'matches forbidden schema (not)' });
}

/** @throws {SchemaError} when the schema itself is no good: then nothing can be said about the value */
export function validateAgainstSchema(schema, value) {
    const found = lookThrough(schema);
    if (found.problems.length) throw new SchemaError('the schema', found.problems);
    use(schema, found);
    const errors = [];
    const unsafe = new Set();
    check(schema, value, '', { definitions: found.definitions, unsafe }, errors);
    for (const path of unsafe) errors.push({ path, message: 'unsafe key' });
    return { valid: errors.length === 0, errors };
}
