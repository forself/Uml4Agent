/**
 * merge.js — one notation table from the legend of each family (pure, no DOM).
 *
 * uml2-notation.json is the UML 2.0 legend and the base: it also carries what every family shares (defaults,
 * layout sizes, line styles). Every other family has a legend file of its own (er-notation.json …) that adds element
 * kinds, relation kinds, line ends and shape primitives. A family may add entries; it may not replace one that is
 * already there, so the UML legend stays exactly what its file says.
 */
const HEADER = new Set(['schema_version', 'family', 'legend', 'spec', 'description']);

/**
 * @param {object} base           the UML legend
 * @param {...object} extensions  legends of other families ({ family, spec, elements, relations, arrowheads … })
 * @returns {object} a new table; `families` says which legend each family came from: { uml: { spec }, er: { spec } },
 *          `legends` the same for the legends of diagram types that follow no standard ({ tree: { spec } … })
 */
export function mergeNotation(base, ...extensions) {
    const out = { ...base, families: { uml: { spec: base.spec || '' }, ...(base.families || {}) }, legends: { ...(base.legends || {}) } };
    for (const extension of extensions) {
        if (!extension) continue;
        const family = extension.family || extension.legend || 'extension';
        for (const [key, value] of Object.entries(extension)) {
            if (HEADER.has(key)) continue;
            if (Array.isArray(value)) { out[key] = [...new Set([...(out[key] || []), ...value])]; continue; }
            if (value && typeof value === 'object') {
                const current = out[key] && typeof out[key] === 'object' ? out[key] : {};
                for (const name of Object.keys(value)) {
                    if (Object.prototype.hasOwnProperty.call(current, name)) throw new Error(`notation of family "${family}": ${key}.${name} is already defined`);
                }
                out[key] = { ...current, ...value };
                continue;
            }
            if (Object.prototype.hasOwnProperty.call(out, key)) throw new Error(`notation of family "${family}": ${key} is already defined`);
            out[key] = value;
        }
        if (extension.family) out.families[family] = { spec: extension.spec || '' };
        else out.legends[family] = { spec: extension.spec || '' };
    }
    return out;
}

/** The files of the notation table as legends.json lists them: [base, …legends]. */
export const legendFiles = (list) => [list.base, ...(list.legends || [])];
