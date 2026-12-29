/**
 * mermaid-architecture.js — requirement, C4 and architecture diagrams → diagram descriptions (the IR of common.js).
 * Pure, no DOM.
 *
 *   requirementDiagram               `requirement a { id: 1 … }`, `element b { type: … }`, `b - satisfies -> a`
 *   C4Context and its four sisters   `Person(a, "…")`, `System_Boundary(b, "…") { … }`, `Rel(a, b, "…", "…")`; the
 *                                    macros are those of a PlantUML library, so plantuml.js asks readC4Macro as well
 *   architecture                     `group g(cloud)[…]`, `service a(server)[…] in g`, `a:R --> L:b`
 *
 * Not kept: colours, sprites, tags and links; which way a C4 relationship was to run (Rel_U …); the sides an edge of
 * an architecture diagram leaves at (they decide the direction of the layout and what stands before what) and the
 * icons of its groups.
 *
 * (This file and mermaid-kinds.js import each other, so its readers are function declarations: those exist from the
 * start, whichever of the two is loaded first.)
 */
import { createNodes, nameOf, textOf, unquote, splitTop } from './common.js';
import { isStyling } from './mermaid-kinds.js';

/* ───────────────────────── requirement diagrams ───────────────────────── */

const byWord = (words) => new Map(words.map((word) => [word.toLowerCase(), word]));
const REQUIREMENT_TYPES = byWord(['requirement', 'functionalRequirement', 'interfaceRequirement', 'performanceRequirement', 'physicalRequirement', 'designConstraint']);
const DEPENDENCIES = { contains: 'reqContains', copies: 'reqCopy', derives: 'reqDerive', satisfies: 'reqSatisfy', verifies: 'reqVerify', refines: 'reqRefine', traces: 'reqTrace' };
/** What the lines between the braces say: word → [property, the values it may have (without them: any text)]. */
const REQUIREMENT_LINES = { id: ['requirementId'], text: ['text'], risk: ['risk', ['low', 'medium', 'high']], verifymethod: ['verifyMethod', ['analysis', 'inspection', 'test', 'demonstration']] };
const ELEMENT_LINES = { type: ['elementType'], docref: ['docRef'] };

/** `a - satisfies -> b` and `b <- satisfies - a` → { from, type, to }, or null. A name in quotes may hold anything. */
function readDependency(text) {
    const arrow = /<-\s*(\w+)\s*-|-\s*(\w+)\s*->/g;
    arrow.lastIndex = text[0] === '"' ? text.indexOf('"', 1) + 1 : 0;
    const m = arrow.exec(text);
    if (!m) return null;
    const [left, right] = [text.slice(0, m.index), text.slice(m.index + m[0].length)].map((name) => unquote(name));
    const type = (m[1] || m[2]).toLowerCase();
    if (!left || !right || !Object.hasOwn(DEPENDENCIES, type)) return null;
    return m[1] ? { from: right, type, to: left } : { from: left, type, to: right };
}

export function parseRequirement({ lines, issues }) {
    const nodes = createNodes();
    const links = [];
    let direction = null;
    let open = null;                                      // what stands between braces: { props, words }
    const named = (key, kind) => nodes.ensure(key, () => ({ kinds: [kind], props: { name: nameOf(key) } }));
    for (const { n, text } of lines) {
        let m;
        if (text === '}') { if (!open) issues.add('unparsed', n, text); open = null; continue; }
        if (open) {
            const colon = text.indexOf(':');
            const word = text.slice(0, Math.max(0, colon)).trim().toLowerCase();
            const [property, values] = (Object.hasOwn(open.words, word) && open.words[word]) || [];
            const value = property === 'text' ? textOf(unquote(text.slice(colon + 1))) : nameOf(unquote(text.slice(colon + 1)));
            if (!property || (values && !values.includes(value.toLowerCase()))) issues.add('unparsed', n, text);
            else if (value) open.props[property] = values ? value.toLowerCase() : value;
            continue;
        }
        const link = readDependency(text);
        if (link) {
            // until it is declared, what satisfies, verifies or refines something is taken for an element
            named(link.from, ['satisfies', 'verifies', 'refines'].includes(link.type) ? 'requirementElement' : 'requirement');
            named(link.to, 'requirement');
            links.push({ from: link.from, to: link.to, kinds: [DEPENDENCIES[link.type]], line: n });
            continue;
        }
        if (isStyling(text) || /^(?:"[^"]*"|[^":]+):::[\w,\s-]+$/.test(text)) continue;
        if ((m = /^direction\s+(TB|TD|BT|LR|RL)$/i.exec(text))) { direction = /^[LR]/i.test(m[1]) ? 'LR' : 'TB'; continue; }
        m = /^(\w+)\s+([^\s{][^{]*)(\{)?$/.exec(text);
        const type = m && REQUIREMENT_TYPES.get(m[1].toLowerCase());
        if (!type && m?.[1].toLowerCase() !== 'element') { issues.add('unparsed', n, text); continue; }
        const node = named(unquote(m[2].replace(/:::[\w,\s-]*$/, '')), 'requirement');
        node.line = n;
        node.kinds = [type ? 'requirement' : 'requirementElement'];
        if (type && type !== 'requirement') node.props.requirementType = type;
        if (m[3]) open = { props: node.props, words: type ? REQUIREMENT_LINES : ELEMENT_LINES };
    }
    for (const link of links) {
        // SysML derives and copies requirements only; an element that is said to do so gets the general line, a trace
        if (!['reqDerive', 'reqCopy'].includes(link.kinds[0]) || [link.from, link.to].every((key) => nodes.get(key).kinds[0] === 'requirement')) continue;
        issues.add('unsupported', link.line, `${link.from} → ${link.to}: «trace»`);
        link.kinds = ['reqTrace'];
    }
    return { direction, nodes: nodes.list(), links, notes: [] };
}

/* ───────────────────────── C4 ───────────────────────── */

const MACRO = /^(\w+)\s*\((.*)\)\s*(\{)?$/;
const C4_THING = /^(Person|System|Container|Component)(Db|Queue)?(_Ext)?$/;
const C4_BOUNDARY = /^(?:(Enterprise|System|Container)_)?Boundary$/;
const C4_NODE = /^(?:Deployment_)?Node(?:_[LR])?$/;
const C4_LINE = /^(Bi)?Rel(Index)?(?:_(\w+))?$/;
/** Macros that only concern the look, the legend or the counter of a dynamic diagram. */
const C4_SETTING = /^(?:(?:LAYOUT|SHOW|HIDE|SET|Lay)_\w+|(?:Update|Add|Set|Without)[A-Z]\w*|increment|setIndex)$/;
const BOUNDARY_TYPES = { Enterprise: 'Enterprise', System: 'Software System', Container: 'Container' };

/** `a, "B", $techn="C"` → what each parameter says; names = the parameters in the order they have without a name. */
function argumentsOf(text, names) {
    const said = {};
    splitTop(text, ',', { keepEmpty: true }).forEach((part, i) => {
        const named = /^\$(\w+)\s*=(.*)$/.exec(part);
        if (named) said[named[1]] = unquote(named[2]);
        else if (names[i]) said[names[i]] = unquote(part);
    });
    return said;
}

/**
 * What a line with a C4 macro says, or null when there is none in it:
 *   { }                                  something that only concerns the look, the legend or the counter
 *   { key, kind, props, opens }          a thing or what holds others; opens: a { stands behind it
 *   { from, to, label, props }           a relationship, from its tail to its arrowhead
 * The macros come from a library for PlantUML and Mermaid took them over, so both readers ask here.
 * @param {object} options nth: the place of a relationship among those of the diagram; numbered: its label begins with it
 */
export function readC4Macro(text, { nth, numbered }) {
    const [, macro, inside, brace] = MACRO.exec(text) || [];
    if (!macro) return null;
    if (C4_SETTING.test(macro)) return {};
    const thing = (said, kind, props) => (said.alias ? { key: said.alias, kind, props: { name: nameOf(said.label || said.alias), ...props }, opens: !!brace } : null);
    let m;
    if ((m = C4_THING.exec(macro))) {
        const built = m[1] === 'Container' || m[1] === 'Component';
        const said = argumentsOf(inside, built ? ['alias', 'label', 'techn', 'descr'] : ['alias', 'label', 'descr']);
        return thing(said, `c4${m[1]}`, {
            technology: built ? nameOf(said.techn) : '', description: textOf(said.descr), c4Shape: { Db: 'database', Queue: 'queue' }[m[2]] ?? '',
            isExternal: m[3] ? true : '',
        });
    }
    if ((m = C4_BOUNDARY.exec(macro))) {
        const said = argumentsOf(inside, ['alias', 'label', ...(m[1] ? [] : ['type'])]);
        return thing(said, 'c4Boundary', { boundaryType: BOUNDARY_TYPES[m[1]] ?? nameOf(said.type), documentation: textOf(said.descr) });
    }
    if (C4_NODE.test(macro)) {
        const said = argumentsOf(inside, ['alias', 'label', 'type', 'descr']);
        return thing(said, 'c4Node', { technology: nameOf(said.type), documentation: textOf(said.descr) });
    }
    if (!(m = C4_LINE.exec(macro))) return null;
    const said = argumentsOf(inside, [...(m[2] ? ['index'] : []), 'from', 'to', 'label', 'techn', 'descr']);
    if (!said.from || !said.to) return null;
    const order = m[2] && /^\w+$/.test(said.index) ? said.index : numbered || m[2] ? nth : null;
    const [from, to] = /^Back/.test(m[3] || '') ? [said.to, said.from] : [said.from, said.to];               // Rel_Back(a, b): the arrowhead is at a
    return {
        from, to, label: nameOf(`${order === null ? '' : `${order}: `}${said.label ?? ''}`),
        props: { technology: nameOf(said.techn), isBidirectional: m[1] ? true : '', documentation: textOf(said.descr) },
    };
}

/** The five kinds of C4 text of Mermaid, all of them one type here. */
export function parseC4Text({ first, lines, issues }) {
    const numbered = /^C4Dynamic/i.test(first);           // its relationships are steps, in the order they are written
    const nodes = createNodes();
    const links = [];
    const open = [];                                      // the boundaries around the line, by key
    let last = null;                                      // what was named last: a line with nothing but { opens it
    let name = '';
    const known = (key) => nodes.ensure(key, () => ({ kinds: ['c4System'], props: { name: nameOf(key) } })).key;
    for (const { n, text } of lines) {
        let m;
        if (text === '}') { if (open.length) open.pop(); else issues.add('unparsed', n, text); continue; }
        if (text === '{' && last) { open.push(last); continue; }
        if (isStyling(text) || /^direction\s+\w+$/i.test(text)) continue;
        if ((m = /^title\s+(\S.*)$/i.exec(text))) { name = nameOf(unquote(m[1])); continue; }
        const said = readC4Macro(text, { nth: links.length + 1, numbered });
        if (!said) issues.add('unparsed', n, text);
        else if (said.from) links.push({ from: known(said.from), to: known(said.to), kinds: ['c4Rel'], label: said.label, props: said.props, line: n });
        else if (said.key) {
            Object.assign(nodes.ensure(said.key, () => ({})), { kinds: [said.kind], props: said.props, parent: open[open.length - 1] ?? null, line: n });
            last = said.key;
            if (said.opens) open.push(last);
        }
    }
    return { name, nodes: nodes.list(), links, notes: [] };
}

/* ───────────────────────── architecture diagrams ───────────────────────── */

/** An icon is a word of Mermaid's or `prefix:name` of an icon set: what the name speaks of, else a server. */
const SERVICE_WORDS = [
    ['function', /lambda|function|serverless/], ['container', /container|docker|kube|\bk8s|\becs|\beks|\baks|\bpods?\b/], ['queue', /queue|sqs|kafka|rabbit|broker|topic|event-?hub|pub-?sub/],
    ['cache', /cache|redis|memcached?/], ['storage', /storage|bucket|\bs3|blob|archive/], ['loadBalancer', /balanc|\belb|\balb|\bnlb/], ['gateway', /gateway/],
    ['identity', /identity|\biam|auth|\bkeys?\b|\block|cognito|active-?directory/], ['monitoring', /monitor|metric|watch|insight|grafana|prometheus|\blogs?\b|chart/],
    ['database', /database|\bdb|sql|mongo|dynamo|aurora|\brds|cassandra|maria|oracle/], ['disk', /disk|drive|volume|\bebs/], ['mobile', /mobile|phone|tablet/], ['user', /user|person|people|account|customer/],
    ['server', /server/], ['internet', /internet|globe|\bweb\b|\bwww|\bdns|\bcdn|front/], ['cloud', /cloud/],
];
const serviceOf = (icon) => SERVICE_WORDS.find(([, words]) => words.test(icon.toLowerCase()))?.[0] ?? 'server';

const THING = /^(group|service)\s+([\p{L}\p{N}_.-]+)(?:\s*\(([^()]*)\))?(?:\s*\[([^\]]*)\])?(?:\s+in\s+([\p{L}\p{N}_.-]+))?$/iu;
const JUNCTION = /^junction\s+([\p{L}\p{N}_.-]+)(?:\s+in\s+([\p{L}\p{N}_.-]+))?$/iu;
const EDGE = /^([\p{L}\p{N}_.-]+)(\{group\})?\s*:\s*([TBLR])\s*(<)?-(?:\[([^\]]*)\])?-(>)?\s*([TBLR])\s*:\s*([\p{L}\p{N}_.-]+)(\{group\})?$/iu;
/** Which way a side looks: [to the right, down]. */
const SIDES = { L: [-1, 0], R: [1, 0], T: [0, -1], B: [0, 1] };

export function parseArchitecture({ lines, issues }) {
    const nodes = createNodes();
    const edges = [];
    let name = '';
    for (const { n, text } of lines) {
        let m;
        if (isStyling(text) || /^align\s+(?:row|column)\s/i.test(text)) continue;
        if ((m = /^title\s+(\S.*)$/i.exec(text))) { name = nameOf(m[1]); continue; }
        if ((m = THING.exec(text))) {
            const group = m[1].toLowerCase() === 'group';
            const props = { name: nameOf(unquote(m[4] || m[2])), ...(group ? {} : { serviceType: serviceOf(m[3] || '') }) };
            Object.assign(nodes.ensure(m[2], () => ({})), { kinds: [group ? 'boundary' : 'cloudService'], props, parent: m[5] ?? null, line: n });
        } else if ((m = JUNCTION.exec(text))) {
            Object.assign(nodes.ensure(m[1], () => ({})), { kinds: ['cloudJunction'], props: {}, parent: m[2] ?? null, line: n });
        } else if ((m = EDGE.exec(text))) {
            // where the second end lies as seen from the first: a line that leaves on the right and arrives on the left goes right
            const [a, b] = [SIDES[m[3].toUpperCase()], SIDES[m[7].toUpperCase()]];
            edges.push({ from: [m[1], m[2]], to: [m[8], m[9]], heads: [m[4], m[6]], label: nameOf(m[5]), across: a[0] - b[0], down: a[1] - b[1], line: n });
        } else issues.add('unparsed', n, text);
    }
    for (const node of nodes.list()) {
        if (!node.parent || nodes.get(node.parent)?.kinds[0] === 'boundary') continue;
        issues.add('unparsed', node.line, `in ${node.parent}`);                             // no group: it stands outside
        node.parent = null;
    }
    const sum = (key) => edges.reduce((total, edge) => total + Math.abs(edge[key]), 0);
    const direction = sum('down') > sum('across') ? 'TB' : 'LR';
    const [main, other] = direction === 'TB' ? ['down', 'across'] : ['across', 'down'];
    const endOf = ([key, group]) => (group && nodes.get(key)?.parent) || key;               // `a{group}` = the group a is in
    const headOf = (mark) => (mark ? 'filledTriangle' : undefined);
    const links = edges.map((edge) => {
        const ends = [{ key: endOf(edge.from), head: headOf(edge.heads[0]) }, { key: endOf(edge.to), head: headOf(edge.heads[1]) }];
        if ((edge[main] || edge[other]) < 0) ends.reverse();                                // the layout puts the source first
        return { from: ends[0].key, to: ends[1].key, kinds: ['netLink'], label: edge.label, heads: { source: ends[0].head, target: ends[1].head }, line: edge.line };
    });
    return { name, direction, nodes: nodes.list(), links, notes: [] };
}
