// mini-schema.mjs — zero-dependency JSON Schema subset validator (draft 2020-12 keywords we use).
// Supported: $ref (local "#/..." pointers), type, const, enum, properties, required, additionalProperties,
// propertyNames, items, minItems, maxItems, uniqueItems, minimum, maximum, exclusiveMinimum, exclusiveMaximum,
// minLength, maxLength, pattern, allOf, anyOf, oneOf, not. Anything else is ignored on purpose.
// Returns { valid, errors: [{ path, message }] }. `path` is a JSON pointer into the instance.

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function typeOf(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
    return typeof value;
}

function matchesType(expected, value) {
    const actual = typeOf(value);
    if (expected === 'number') return actual === 'number' || actual === 'integer';
    return expected === actual;
}

function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (isObject(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
    return JSON.stringify(value);
}

function resolveRef(ref, root) {
    if (typeof ref !== 'string' || !ref.startsWith('#')) throw new Error(`Unsupported $ref: ${ref}`);
    const segments = ref.slice(1).split('/').filter(Boolean).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    let current = root;
    for (const segment of segments) {
        if (!isObject(current) && !Array.isArray(current)) throw new Error(`Cannot resolve $ref ${ref}`);
        current = current[segment];
        if (current === undefined) throw new Error(`Cannot resolve $ref ${ref}`);
    }
    return current;
}

function check(schema, value, path, root, errors) {
    if (schema === true) return;
    if (schema === false) { errors.push({ path, message: 'schema forbids any value here' }); return; }
    if (!isObject(schema)) return;

    if (schema.$ref) {
        check(resolveRef(schema.$ref, root), value, path, root, errors);
        return;
    }

    if (schema.type !== undefined) {
        const types = Array.isArray(schema.type) ? schema.type : [schema.type];
        if (!types.some((t) => matchesType(t, value))) {
            errors.push({ path, message: `expected type ${types.join('|')}, got ${typeOf(value)}` });
            return;
        }
    }
    if (schema.const !== undefined && stable(schema.const) !== stable(value)) {
        errors.push({ path, message: `expected const ${JSON.stringify(schema.const)}` });
    }
    if (Array.isArray(schema.enum) && !schema.enum.some((e) => stable(e) === stable(value))) {
        // long enums (47 element kinds) would bury the message: show the first few and how many there are
        const shown = schema.enum.slice(0, 6).map((e) => JSON.stringify(e)).join(', ');
        const more = schema.enum.length > 6 ? `, … ${schema.enum.length} values` : '';
        errors.push({ path, message: `value ${JSON.stringify(value)} not in enum [${shown}${more}]` });
    }

    if (typeof value === 'string') {
        if (schema.minLength !== undefined && value.length < schema.minLength) errors.push({ path, message: `shorter than minLength ${schema.minLength}` });
        if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push({ path, message: `longer than maxLength ${schema.maxLength}` });
        if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) errors.push({ path, message: `does not match pattern ${schema.pattern}` });
    }

    if (typeof value === 'number') {
        if (schema.minimum !== undefined && value < schema.minimum) errors.push({ path, message: `below minimum ${schema.minimum}` });
        if (schema.maximum !== undefined && value > schema.maximum) errors.push({ path, message: `above maximum ${schema.maximum}` });
        if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errors.push({ path, message: `must be > ${schema.exclusiveMinimum}` });
        if (schema.exclusiveMaximum !== undefined && value >= schema.exclusiveMaximum) errors.push({ path, message: `must be < ${schema.exclusiveMaximum}` });
    }

    if (Array.isArray(value)) {
        if (schema.minItems !== undefined && value.length < schema.minItems) errors.push({ path, message: `fewer than minItems ${schema.minItems}` });
        if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push({ path, message: `more than maxItems ${schema.maxItems}` });
        if (schema.uniqueItems) {
            const seen = new Set();
            value.forEach((item, index) => {
                const key = stable(item);
                if (seen.has(key)) errors.push({ path: `${path}/${index}`, message: 'duplicate item (uniqueItems)' });
                seen.add(key);
            });
        }
        if (schema.items !== undefined) value.forEach((item, index) => check(schema.items, item, `${path}/${index}`, root, errors));
    }

    if (isObject(value)) {
        const keys = Object.keys(value);
        for (const key of keys) {
            if (UNSAFE_KEYS.has(key)) errors.push({ path: `${path}/${key}`, message: 'unsafe key' });
        }
        if (Array.isArray(schema.required)) {
            for (const key of schema.required) {
                if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push({ path, message: `missing required property "${key}"` });
            }
        }
        const props = isObject(schema.properties) ? schema.properties : {};
        for (const key of keys) {
            if (Object.prototype.hasOwnProperty.call(props, key)) {
                check(props[key], value[key], `${path}/${key}`, root, errors);
            } else if (schema.additionalProperties === false) {
                errors.push({ path: `${path}/${key}`, message: 'unknown property' });
            } else if (isObject(schema.additionalProperties)) {
                check(schema.additionalProperties, value[key], `${path}/${key}`, root, errors);
            }
            if (schema.propertyNames !== undefined) check(schema.propertyNames, key, `${path}/${key}`, root, errors);
        }
    }

    if (Array.isArray(schema.allOf)) schema.allOf.forEach((sub) => check(sub, value, path, root, errors));
    if (Array.isArray(schema.anyOf)) {
        const ok = schema.anyOf.some((sub) => { const e = []; check(sub, value, path, root, e); return e.length === 0; });
        if (!ok) errors.push({ path, message: 'matches none of anyOf' });
    }
    if (Array.isArray(schema.oneOf)) {
        const count = schema.oneOf.filter((sub) => { const e = []; check(sub, value, path, root, e); return e.length === 0; }).length;
        if (count !== 1) errors.push({ path, message: `matches ${count} of oneOf (expected exactly 1)` });
    }
    if (schema.not !== undefined) {
        const e = [];
        check(schema.not, value, path, root, e);
        if (e.length === 0) errors.push({ path, message: 'matches forbidden schema (not)' });
    }
}

export function validateAgainstSchema(schema, value) {
    const errors = [];
    check(schema, value, '', schema, errors);
    return { valid: errors.length === 0, errors };
}
