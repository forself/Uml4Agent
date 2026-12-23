/**
 * match.js — which declaration of the code stands for which type and which operation of the model.
 *
 *   matchTypes(models, codes, { dialect, root })          → { claims: Map<model, code[]>, unclear: [{ models, codes }] }
 *   pairOperations(models, codes, { alike, same, … })     → { pairs, onlyModel, onlyCode, unclear: name[], guessed: Set<key>, doubtful: Set<model> }
 *   formOneType(codes, dialect)                           whether several declarations are parts of one type
 *
 * A write-back changes, adds and deletes on the strength of these answers, so a pair is formed only when there is one
 * way to form it. Where several are possible the answer is "unclear" and the caller leaves all of them alone.
 */
import { qualifiedName, localName, memberKey } from './spec.js';

const groupBy = (list, key) => {
    const map = new Map();
    for (const item of list) { const k = key(item); if (!map.has(k)) map.set(k, []); map.get(k).push(item); }
    return map;
};
const dirOf = (path) => { const i = String(path).lastIndexOf('/'); return i < 0 ? '' : path.slice(0, i); };

/**
 * Whether several declarations of one name are parts of one type: C# says `partial` on every part, TypeScript merges
 * interfaces of one file. Anything else (two source sets, a copy, `#if` variants) is two types of the same name.
 */
export function formOneType(codes, dialect) {
    if (codes.length === 1) return true;
    if (dialect === 'csharp') return codes.every((c) => c.source.mods.some((m) => m.v === 'partial'));
    return dialect === 'typescript' && codes.every((c) => c.file === codes[0].file && c.kind === 'interface');
}

/** How many trailing folders of `file` spell the whole package (`shop.order` ↔ `…/shop/order/`); 0 when they do not. */
function folderDepth(file, pkg, root) {
    if (!pkg) return 0;
    const dirs = `${root}/${dirOf(file)}`.toLowerCase().split('/').filter(Boolean);
    const parts = pkg.toLowerCase().split('.');
    return parts.length <= dirs.length && parts.every((part, i) => dirs[dirs.length - parts.length + i] === part) ? parts.length : 0;
}

/**
 * @param {object[]} models  every type of the model (also those that are not written this time: they claim theirs)
 * @param {object[]} codes   every declared type of the files
 * @param {{ dialect: string, root?: string }} options  TypeScript and JavaScript state no package: there the folder
 *        decides; `root` is the name of the folder the paths are relative to
 * @returns {{ claims: Map<object, object[]>, unclear: { models: object[], codes: object[] }[] }}
 *          a model type in neither is one the code does not declare
 */
export function matchTypes(models, codes, { dialect, root = '' }) {
    const scripted = dialect === 'typescript' || dialect === 'javascript';
    const claims = new Map();
    const unclear = [];
    const byName = groupBy(codes, localName);
    for (const [name, wanted] of groupBy(models, localName)) {
        const all = byName.get(name) || [];
        if (!all.length) continue;
        // declarations that form one type count once
        let groups = scripted ? [...groupBy(all, (c) => `${c.file}|${c.package}`).values()] : [...groupBy(all, qualifiedName).values()];
        let open = [...wanted];
        const put = (model, group) => { claims.set(model, group); groups = groups.filter((g) => g !== group); open = open.filter((m) => m !== model); };
        const doubtful = (list, rest) => {
            unclear.push({ models: list, codes: rest.flat() });
            open = open.filter((m) => !list.includes(m));
            groups = groups.filter((g) => !rest.includes(g));
        };

        for (const [, same] of groupBy(wanted, qualifiedName)) {
            const found = groups.filter((g) => qualifiedName(g[0]) === qualifiedName(same[0]) && (!scripted || same[0].package));
            if (!found.length) continue;
            if (same.length === 1 && found.length === 1 && formOneType(found[0], dialect)) put(same[0], found[0]);
            else doubtful(same, found);
        }
        if (scripted && open.length && groups.length > (open.length === 1 && wanted.length === 1 ? 1 : 0)) {
            // each file belongs to the type whose package its folder spells out most completely
            const owner = new Map();
            for (const group of groups) {
                const depths = open.map((m) => folderDepth(group[0].file, m.package, root));
                const best = Math.max(...depths);
                const winners = open.filter((_, i) => best > 0 && depths[i] === best);
                if (winners.length === 1) owner.set(group, winners[0]);
            }
            for (const model of [...open]) {
                const mine = groups.filter((g) => owner.get(g) === model);
                if (mine.length === 1 && formOneType(mine[0], dialect)) put(model, mine[0]);
                else if (mine.length) doubtful([model], mine);
            }
        }
        if (!open.length || !groups.length) continue;
        // one type and one declaration of that name are left: the same thing, unless a namesake shows that packages matter
        const single = open.length === 1 && groups.length === 1 && (wanted.length === 1 || (scripted && !open[0].package));
        if (single && formOneType(groups[0], dialect)) put(open[0], groups[0]);
        else doubtful([...open], [...groups]);
    }
    return { claims, unclear };
}

/**
 * Pair operations: equal parameter types first; then name and number of parameters, then the name alone — these two
 * only when exactly one is left on each side.
 * @param {object[]} models  { name, params, isConstructor }
 * @param {object[]} codes   the same; `preferred(code)` says which of two equal candidates to take first
 * @param {{ alike: Function[], equal: Function, same: Function, preferred?: Function }} tests  each (model, code) → boolean:
 *        the parameter types are written alike (the closest likeness first) / nothing the model states tells the two apart /
 *        the types mean the same
 * @returns {{ pairs: [object, object][], onlyModel: object[], onlyCode: object[], unclear: string[], guessed: Set<string>, doubtful: Set<object> }}
 *          unclear: names of which several are left on one side while the other has one too — nothing of that name is in
 *          the other lists. guessed: names (memberKey) of which a pair rests on the name or the number alone, or of which the
 *          code has more than the model can tell apart (`Run()` and `Run<T>()`): nothing of that name may be deleted.
 *          doubtful: operations of the model whose partner is one of several that fit equally well: only good if nothing has to change
 */
export function pairOperations(models, codes, { alike, equal = () => false, same, preferred = () => true }) {
    const out = { pairs: [], onlyModel: [], onlyCode: [], unclear: [], guessed: new Set(), doubtful: new Set() };
    const key = (o) => `${o.isConstructor ? 'new' : 'op'} ${memberKey(o)}`;
    const mine = groupBy(models, key);
    const theirs = groupBy(codes, key);
    for (const name of new Set([...mine.keys(), ...theirs.keys()])) {
        let a = [...(mine.get(name) || [])];
        let b = [...(theirs.get(name) || [])].sort((x, y) => Number(preferred(y)) - Number(preferred(x)));
        const pairs = [];
        const put = (m, c) => { pairs.push([m, c]); a = a.filter((x) => x !== m); b = b.filter((x) => x !== c); };
        for (const test of alike) {
            for (const m of [...a]) {
                if (!a.includes(m)) continue;
                let options = b.filter((c) => c.params.length === m.params.length && test(m, c));
                if (options.some(preferred)) options = options.filter(preferred);
                if (!options.length) continue;
                const rivals = a.filter((x) => x.params.length === m.params.length && options.some((c) => test(x, c)));
                if (options.length > rivals.length) rivals.forEach((x) => out.doubtful.add(x));
                for (const x of rivals) { const c = options.find((one) => b.includes(one) && test(x, one)); if (c) put(x, c); }
            }
        }
        for (let found = true; found;) {
            found = false;
            for (const m of [...a]) {
                const options = b.filter((c) => c.params.length === m.params.length && same(m, c));
                if (options.length !== 1 || a.filter((x) => x.params.length === m.params.length && same(x, options[0])).length !== 1) continue;
                put(m, options[0]);
                found = true;
            }
        }
        const label = (mine.get(name) || theirs.get(name))[0].name;
        const guess = memberKey((mine.get(name) || theirs.get(name))[0]);
        for (const count of new Set(a.map((m) => m.params.length))) {
            const left = a.filter((m) => m.params.length === count);
            const right = b.filter((c) => c.params.length === count);
            if (left.length === 1 && right.length === 1) { if (a.length + b.length > 2 || pairs.length) out.guessed.add(guess); put(left[0], right[0]); }
        }
        if (a.length === 1 && b.length === 1) { if (pairs.length) out.guessed.add(guess); put(a[0], b[0]); }
        if (a.length && b.length) { out.unclear.push(label); continue; }
        if (b.some((c) => pairs.some(([m]) => m.params.length === c.params.length && equal(m, c)))) out.guessed.add(guess);
        out.pairs.push(...pairs);
        out.onlyModel.push(...a);
        out.onlyCode.push(...b);
    }
    return out;
}
