/**
 * plantuml.js — PlantUML text → diagram descriptions (the IR of common.js). Pure, no DOM, no PlantUML runtime.
 *
 * Reads the diagram kinds that have a counterpart here: sequence, class, object, use case, component,
 * deployment, state and activity (the "new" syntax, and the arrows of the old one), and entity diagrams whose
 * relations are written in Information Engineering style (`A ||--o{ B`), which become ER diagrams. The macros of its C4 library
 * (Person, System, Container, Rel …) make a C4 diagram, together with what else such a text holds. A PlantUML file does not
 * say which kind it is, so the kind is recognised from what the text contains. Styling (skinparam, colours, hide / show,
 * legends, sprites) is skipped. @startmindmap is read as a mind map and @startwbs as a hierarchy chart (an outline:
 * the number of * + - says how deep a line is), @startgantt as a Gantt chart (plantuml-gantt.js), @startjson and
 * @startyaml as a JSON & YAML diagram (data-text.js); other kinds (salt, nwdiag …) are reported as unsupported.
 * Every line that is not understood becomes an issue: nothing is dropped silently and nothing throws.
 */
import {
    createIssues, createNodes, unquote, plain, nameOf, textOf, takeStereotypes, endLabel, addMember,
    oneLineEnd, shortEnough, replaceMarks, GUILLEMETS, HYPERLINKS, searcher, readSafely, limitsOf,
} from './common.js';
import { deepestParent } from './limits.js';
import { readC4Macro } from './mermaid-architecture.js';
import { parsePlantUmlGantt } from './plantuml-gantt.js';
import { parsePlantUmlData } from './data-text.js';

/** The diagrams of a PlantUML text: [{ kind: 'uml' | 'mindmap' | …, name, line, lines: [{ n, text }], raw: its lines as they are written }]. */
export function plantUmlBlocks(text) {
    // comments go, but not their line ends; one that is never closed is none (the pattern then takes in the whole rest)
    const written = oneLineEnd(text);
    const source = written.replace(/\/'[\s\S]*?('\/|$)/g, (m, close) => (close ? m.replace(/[^\n]/g, '') : m));
    const typed = written.split('\n');
    const explicit = /^[^\S\n]*@start/m.test(source);
    const blocks = [];
    let current = null;
    source.split('\n').forEach((raw, i) => {
        const line = raw.trim();
        const start = /^@start(\w+)\b\s*(.*)$/.exec(line);
        if (start) { current = { kind: start[1].toLowerCase(), name: unquote(start[2]), line: i + 1, lines: [], raw: [] }; blocks.push(current); return; }
        if (/^@end\w+/.test(line)) { current = null; return; }
        if (!explicit && !current) { current = { kind: 'uml', name: '', line: i + 1, lines: [], raw: [] }; blocks.push(current); }
        current?.raw.push(typed[i]);
        if (current && line && !line.startsWith("'")) current.lines.push({ n: i + 1, text: line });
    });
    return blocks;
}

const SETTING = /^(?:!|<style>|(?:hide|show)_\w+\(|(?:center|set|remove|skin|url)\s|(?:skinparam|hide|show|scale|(?:left |right )?(?:header|footer)|caption|autonumber|newpage|page|rotate|sprite|allow_?mixing|mainframe|autoactivate|footbox)(?![\p{L}\p{N}_.]))/iu;
/** Whether a line only sets something, `hide footbox`; a relation or a message of something that is called so does not, `Set <|-- HashSet`. */
function isSetting(text) {
    if (!SETTING.test(text)) return false;
    const link = parseLink(text);
    const message = MESSAGE.exec(text);
    return !(link && (link.leftHead || link.rightHead)) && !(message?.[2] && message[4] && /[<>\\/]/.test(message[3]));
}

/** A line for the preprocessor, which takes it out of a class or a note as well: `!if ($all)`, `!$x = 1`. (`!important` is none.) */
const PREPROCESSOR = /^!(?:(?:(?:local|global)\s+)?\$?[\p{L}\p{N}_]+\s*\??=|(?:if|ifn?def|else(?:if)?|endif|foreach|endfor|(?:end)?while|include\w*|import|define(?:long)?|undef|(?:start|end)sub|(?:(?:unquoted|final)\s+)*(?:procedure|function)|end\s?(?:procedure|function|definelong)|return|log|assert|pragma|theme|exit|dump_memory)(?![\p{L}\p{N}_]))/iu;
/** A note over several lines, `note left of A`. */
const NOTE_BEGINS = /^(?:floating\s+)?[hr]?note\s+(?:left|right|top|bottom|over|across|on\s+link|as)\b[^:]*$/i;
const NOTE_ENDS = /^end\s?[hr]?note$/i;
/** Where the next lines are texts, whatever they begin with, and what ends them: members and values, a note, a reference, an action over several lines. */
const TEXTS = [
    [/^(?:abstract\s+class|abstract|class|interface|enum|annotation|struct|entity|exception|protocol|metaclass|object|map|json)\s.*\{$/i, /^\}$/],
    [NOTE_BEGINS, NOTE_ENDS],
    [/^ref\s+over\s[^:]*$/i, /^end\s?ref$/i],
    [/^(?:#\w+|repeat\s*)?:(?![^:]+:(?:\/?[^\p{L}\p{N}/\\]|\/?$))(?:.*[^;|<>/\]}])?$/iu, /[;|<>/\]}]$/],    // (:Ann:-->(Buy) is none)
];

/** The line that closes a block of settings, `skinparam sequence {`: its own }, behind those of the blocks in it, or the first } where one is missing. */
function settingsEnd(lines, from) {
    let open = 1;
    let first = -1;
    for (let i = from + 1; i < lines.length; i += 1) {
        const { text } = lines[i];
        if (/^(?:skinparam|sprite)\b/i.test(text)) break;               // never inside another one
        if (text.endsWith('{')) open += 1;
        else if (text === '}') { if (first < 0) first = i; open -= 1; if (!open) return i; }
    }
    return first < 0 ? lines.length : first;
}

/** Drop styling and layout settings; pick up the title and the direction. */
function prepare(block) {
    const lines = [];
    let title = block.name || '';
    let direction = null;
    let skipUntil = null;
    let textUntil = null;
    let settled = -1;                                                   // the last line of a block of settings
    for (const [i, line] of block.lines.entries()) {
        const { text } = line;
        if (i <= settled) continue;
        if (skipUntil) { if (skipUntil.test(text)) skipUntil = null; continue; }
        if (textUntil && !PREPROCESSOR.test(text)) { if (textUntil.test(text)) textUntil = null; lines.push(line); continue; }
        if (/^left to right direction$/i.test(text)) { direction = 'LR'; continue; }
        if (/^top to bottom direction$/i.test(text)) { direction = 'TB'; continue; }
        const titled = /^title\s+(.+)$/i.exec(text);
        if (titled) { title = title || nameOf(titled[1]); continue; }
        if (/^(?:(?:left|right|center)\s+(?:header|footer)|(?:title|legend|header|footer|caption)(?:\s+(?:top|bottom|left|right|center))*)$/i.test(text)) { skipUntil = /^end\s?(title|legend|header|footer|caption)$/i; continue; }
        if (/^(skinparam\b.*|sprite\b.*)\{\s*$/i.test(text)) { settled = settingsEnd(block.lines, i); continue; }
        if (/^<style>/i.test(text)) { if (!/<\/style>/i.test(text)) skipUntil = /<\/style>/i; continue; }
        if (/^!(procedure|function|definelong)\b/i.test(text)) { skipUntil = /^!end/i; continue; }
        if (isSetting(text)) continue;
        textUntil = TEXTS.find(([begins]) => begins.test(text))?.[1] ?? null;
        lines.push(line);
    }
    return { lines, title, direction };
}

/* ───────────────────────── which kind of diagram ───────────────────────── */

/** `[Name]` right behind an arrow or a dot: a component. (A pattern would look for the bracket's end from every opening.) */
function pointsAtComponent(text) {
    const end = searcher(text, /[\]*]/g);
    for (const m of text.matchAll(/[-.>]\s*\[/g)) { const from = m.index + m[0].length; if (text[end(from)] === ']' && end(from) > from) return true; }
    return false;
}

const SIGNS = {
    activity: /^(start|stop|endif|endwhile|repeat|fork|fork again|end fork|endfork|split|split again|end split|detach|kill|backward\b.*)$|^(?!:[^:]*:\s*(as\s|<<|[-.<]|$))#?\w*:.*[;|/\]}]$|^(if|elseif|while|repeat while|switch|case)\s*\(|^\(\*\)\s*-|->\s*\(\*\)$/i,
    statemachine: /\[\*\]|^state\s/i,
    sequence: /^(participant|collections)\s|^(activate|deactivate|destroy|return|create)\b|^(alt|opt|loop|par|break|critical|group)(\s|$)|^(ref|note|hnote|rnote)\s+over\b|^==.*==$|^\.\.\..*|^\|\|\|/i,
    classes: /^(abstract\s+class|abstract|class|enum|annotation|struct|exception|protocol|metaclass)\s/i,
    // an interface, or a triangle / diamond on a line, belongs to a class diagram only when nothing says otherwise
    classLike: /^interface\s|<\|[-.]|[-.]\|>|[-.]\s*\*(\s|$)|\s\*[-.]|\so[-.]{2}|[-.]{2}o\s/i,
    object: /^(object|map|json)\s/i,
    usecase: /^usecase\s|\([^()*]+\)|^:[^:]+:|\s:[^:\s][^:]*:(\s|$)/i,
    component: { test: (text) => /^component\s|^\[[^\]*]+\]|^\(\)\s/i.test(text) || pointsAtComponent(text) },
    deployment: /^(node|artifact|device)\s/i,
    description: /^(cloud|folder|frame|rectangle|package|storage|file|card|agent|stack|hexagon|person|database|queue|actor|boundary|control|entity)\s/i,
    // the C4 macros of the PlantUML standard library: Person(…), System(…), Container(…), Rel(…)
    c4: /^(Person|System|SystemDb|SystemQueue|Container|ContainerDb|ContainerQueue|Component|ComponentDb|ComponentQueue|Rel|BiRel|Boundary|System_Boundary|Container_Boundary|Enterprise_Boundary|Deployment_Node)(_[A-Za-z]+)?\s*\(/,
};
/** Kinds that are written inside @startuml but have no UML counterpart here: [what the line looks like, its name]. */
const FOREIGN = [[/^(robust|concise|clock|binary|analog)\s/i, 'timing diagram'], [/^salt$/i, 'salt wireframe'], [/^nwdiag\s*\{/i, 'network diagram'], [/^(listsprites?|listopeniconic|stdlib|version|colors|testdot|help\b)/i, 'built-in listing']];
const SEQ_ARROW = /^\[?\s*(?:("[^"]+"|[^\s"<>\-\\/:([.*]+)\s*)?(<-{1,2}>?|-{1,2}>{1,2})[xo]?\s*(?:("[^"]+"|[^\s"<>\-\\/:([.*]+)\s*)?(?:\]\s*)?(?:(\+\+|--|\*\*|!!)\s*)?(:.*)?$/;
const SEQ_TEXTED = /^\[?\s*(?:("[^"]+"|[^\s"<>\-\\/:]+)\s*)?<?-{1,2}>{1,2}\s*(?:("[^"]+"|[^\s"<>\-\\/:]+)\s*)?(?:\]\s*)?(?:(\+\+|--|\*\*|!!)\s*)?:/;       // an arrow with a text
/** Whether a line has an arrow or a line in it: `->`, `<-`, `--`, or `-[#red]>` with a style in the middle. */
const hasArrow = (text) => /[-.=]>|<[-.=]|[-.]{2}/.test(text) || text.split(']').some((part, i, parts) => /^>/.test(parts[i + 1] ?? '') && /[-.=]\[/.test(part));

/** What no sequence diagram has: a box, `rectangle "Web Shop" as Shop`, a body behind a word of its own, `entity User {`, a note with a name, … */
const BOX = /^(?:(?:cloud|folder|frame|rectangle|package|namespace|storage|file|card|agent|stack|hexagon|person|circle|label)\s+(?:"|[^\s\-.=~<>:*]).*|(?:actor|boundary|control|entity|database|queue)\s.*\{|note\s+(?:"[^"]*"\s+)?as\s.*)$/i;
/** … a line of dots, one with a direction, `-down->`, `-left[#red]->`, or one without a head. */
const BOX_LINE = /^(?:"[^"]*"|[^\s":]+)\s+(?:[<|*o]{0,2}(?:\.+|[-.]+(?:up|down|left|right|[udlr])(?:\[[^\]]*\])?[-.]+)[>|*o]{0,2}|-+)\s+["\p{L}\p{N}_]/iu;

/** What a line says of the kind of diagram: all but the style of an arrow, `-[#red]>`, and the text of a message, `A -> B: login(user)`. */
function telling(text) {
    const bare = text.replace(/([-.=])\[[^\][]*\](?=[-.=>|])/g, '$1');
    const m = MESSAGE.exec(bare);
    return m?.[7] && (m[4] || m[5]) && /[<>\\/]/.test(m[3]) ? bare.slice(0, -m[7].length) : bare;
}

/** The UML diagram type a PlantUML block describes, or null when nothing recognisable is in it. */
export function plantUmlType(lines) {
    const count = Object.fromEntries(Object.keys(SIGNS).map((key) => [key, 0]));
    let arrows = 0;
    let messages = 0;
    let plainArrows = 0;
    let boxes = 0;
    let inBody = false;                                                 // what stands in a class says nothing of the diagram
    let inNote = false;                                                 // … neither does a note
    for (const { text: line } of lines) {
        const text = telling(line);
        if (inNote) { inNote = !NOTE_ENDS.test(text); continue; }
        if (inBody) { inBody = text !== '}'; continue; }
        inBody = TEXTS[0][0].test(text);
        if ((BOX.test(text) && !hasArrow(text)) || BOX_LINE.test(text)) boxes += 1;
        inNote = NOTE_BEGINS.test(text);
        for (const [sign, name] of FOREIGN) if (sign.test(text)) return `foreign:${name}`;
        if (SEQ_ARROW.test(text)) plainArrows += 1;
        for (const [key, sign] of Object.entries(SIGNS)) if (sign.test(text)) count[key] += 1;
        if (hasArrow(text)) arrows += 1;
        if (SEQ_TEXTED.test(text)) messages += 1;
    }
    // crow's foot ends make an entity diagram — unless the text declares classes or enumerations: some class
    // diagrams borrow those ends for their associations, and they stay class diagrams
    if (!count.classes && lines.some(({ text }) => { const m = readErLine(text); return !!m && !!(m.sourceEnd || m.targetEnd); })) return 'er';
    // (a constructor among the members of a class, `Person(name)`, looks like a macro)
    if (count.c4 && !count.classes) return 'c4';
    if (count.activity && !count.statemachine && !count.classes) return 'activity';
    if (count.statemachine && !count.classes && !count.sequence) return 'statemachine';
    if (count.sequence && !count.classes) return 'sequence';
    if (count.classes) return 'class';
    if (count.object) return 'object';
    if (count.usecase && !count.component && !count.deployment) return 'usecase';
    if (count.deployment) return 'deployment';
    if (count.component) return 'component';
    if (count.usecase) return 'usecase';
    if (count.classLike) return 'class';
    if (messages && messages * 2 >= arrows) return boxes ? 'component' : 'sequence';
    if (count.description) return 'deployment';
    // PlantUML itself reads `A -> B` and `A --> B` with nothing else around as messages
    if (arrows) return !boxes && (messages || plainArrows * 2 >= arrows) ? 'sequence' : 'class';
    return null;
}

/* ───────────────────────── entity-relationship ───────────────────────── */

// Information Engineering relations: `A ||--o{ B : label` — an end says how many: || one, |o zero or one, }| one or
// many, }o zero or many (mirrored on the right: ||, o|, |{, o{). `..` instead of `--` = not identifying.
const ER_REF = '("[^"]+"|[\\p{L}\\p{N}_.]+)';
// a name may hold dots and the line may be made of dots, so where they touch there is more than one way to read them:
// the line is a whole run of - and . or, when the name behind it needs the last dot, that run without it
const ER_RUN = '(?:[-.]+(?![-.])|[-.]+(?=\\.(?![-.])))';
const ER_REST = new RegExp(`^\\s*(?:"[^"]*"\\s*)?(\\|\\||\\|o|\\}\\||\\}o)?(${ER_RUN}(?:(?:up|down|left|right|[udlr])${ER_RUN})?)(\\|\\||o\\||\\|\\{|o\\{)?\\s*(?:"[^"]*"\\s*)?${ER_REF}\\s*(?::\\s*(.*))?$`, 'u');

/**
 * A relation of an entity diagram → { source, sourceEnd, line, targetEnd, target, label }, or null. The first name
 * is as long as it can be. `A..B` has no blank between the name and the dots, so the name may end at a dot: the last
 * one, the one before it, or the last dot further left — if none of these works, no other does either, because what
 * follows is then read the same way.
 */
function readErLine(text) {
    const first = /^(?:"[^"]+"|[\p{L}\p{N}_.]+)/u.exec(text)?.[0];
    if (!first) return null;
    const ends = [first.length];
    if (first[0] !== '"') {
        const dot = first.lastIndexOf('.');
        let run = dot;
        while (run > 0 && first[run - 1] === '.') run -= 1;
        ends.push(...[dot, run < dot ? dot - 1 : 0, run > 0 ? first.lastIndexOf('.', run - 1) : 0].filter((end) => end > 0));
    }
    for (const end of ends) {
        const m = ER_REST.exec(text.slice(end));
        if (m) return { source: text.slice(0, end), sourceEnd: m[1], line: m[2], targetEnd: m[3], target: m[4], label: m[5] };
    }
    return null;
}
const ER_ENDS = { '||': 'one', '|o': 'zeroOrOne', 'o|': 'zeroOrOne', '}|': 'oneOrMany', '|{': 'oneOrMany', '}o': 'zeroOrMany', 'o{': 'zeroOrMany' };
const ER_KEYS = [['PK', /^(PK|PRIMARY(\s*KEY)?)$/i], ['FK', /^(FK|FOREIGN(\s*KEY)?)$/i], ['UK', /^(UK|UNIQUE(\s*KEY)?)$/i]];

/** The `<<PK>>` … of an attribute line, and the line without them. */
function takeMarks(text) {
    const marks = [];
    const rest = text.replace(GUILLEMETS, (m, end) => { if (end !== '>>') return m; if (m.length > 4) marks.push(m.slice(2, -2).trim()); return ''; });
    return { marks, rest };
}

/** An entity diagram: `entity Name { * id : int -- name : text }` and relations in Information Engineering style. */
function parseErd(lines, issues) {
    const nodes = createNodes();
    const links = [];
    const notes = [];
    let open = null;          // the entity whose body is being read
    let above = null;         // its attributes written before the first separator line: by convention the primary key
    let depth = 0;            // grouping boxes (package … { }) are read through
    let note = null;          // a note that runs over several lines
    const entity = (raw, n, name = null) => {
        const node = nodes.ensure(unquote(raw), () => ({ kinds: ['entity'], props: { name: nameOf(unquote(raw)) }, parent: null, line: n }));
        if (name) node.props.name = nameOf(name);
        return node;
    };
    for (const { n, text } of lines) {
        let m;
        if (note) {
            if (/^end\s?note$/i.test(text)) { note.text = note.rows.join('\n'); delete note.rows; note = null; } else note.rows.push(textOf(text));
            continue;
        }
        if (open) {
            if (text === '}') { open = null; above = null; continue; }
            if (/^(--+|==+|\.\.+|__+)(\s.*)?$/.test(text)) {
                for (const attribute of above || []) { attribute.keys = ['PK', ...(attribute.keys || []).filter((key) => key !== 'PK')]; delete attribute.isRequired; }
                above = null;
                continue;
            }
            const { marks, rest } = takeMarks(text);
            const body = rest.replace(/^[*+#~-]\s*/, '').trim();      // `*` = mandatory; visibility signs
            const typed = /^([^:]+):(.+)$/.exec(body);
            const attribute = typed ? { name: nameOf(typed[1]), type: nameOf(typed[2]) } : { name: nameOf(body) };
            if (!attribute.name) { issues.add('unparsed', n, text); continue; }
            const keys = ER_KEYS.filter(([, sign]) => marks.some((mark) => sign.test(mark))).map(([key]) => key);
            if (keys.length) attribute.keys = keys;
            if (/^\*/.test(text) && !keys.includes('PK')) attribute.isRequired = true;       // `*` = mandatory
            (open.props.attributes = open.props.attributes || []).push(attribute);
            if (above) above.push(attribute);
            continue;
        }
        if ((m = /^(?:entity|class|table)\s+("[^"]+"|[\p{L}\p{N}_.]+)(?:\s+as\s+("[^"]+"|[\p{L}\p{N}_.]+))?\s*(?:<<[^>]*>>\s*)*(?:#\S+\s*)?(\{)?$/iu.exec(text))) {
            // entity "Shown name" as key {   |   entity Name {   |   entity Name
            const node = m[2] ? entity(m[2], n, unquote(m[1])) : entity(m[1], n);
            if (m[3]) { open = node; above = []; }
            continue;
        }
        if ((m = readErLine(text))) {
            const from = entity(m.source, n);
            const to = entity(m.target, n);
            links.push({
                from: from.key, to: to.key, kinds: ['relationship'], label: nameOf(unquote(m.label || '')), dashed: m.line.includes('.'),
                cardinality: { source: ER_ENDS[m.sourceEnd] || null, target: ER_ENDS[m.targetEnd] || null }, line: n,
            });
            continue;
        }
        if ((m = /^note\s+(?:left|right|top|bottom)\s+of\s+("[^"]+"|[\p{L}\p{N}_.]+)\s*(?::\s*(.*))?$/iu.exec(text))) {
            const entry = { text: textOf(m[2] || ''), target: entity(m[1], n).key, line: n };
            notes.push(entry);
            if (m[2] === undefined) { entry.rows = []; note = entry; }
            continue;
        }
        if (/^(package|namespace|rectangle|frame|folder|together)\b.*\{$/i.test(text)) { depth += 1; continue; }
        if (text === '}' && depth > 0) { depth -= 1; continue; }
        issues.add('unparsed', n, text);
    }
    if (note) { note.text = note.rows.join('\n'); delete note.rows; }
    return { nodes: nodes.list(), links, notes };
}

/* ───────────────────────── sequence ───────────────────────── */

const LIFELINE = /^(participant|actor|boundary|control|entity|database|collections|queue)\s+(.+)$/i;
const MESSAGE = /^(\[|\?)?\s*(?:("[^"]+"|[^\s"<>\-\\/:[\]]+)\s*)?((?:[xo](?=[<-]))?[<\\/]*-+(?:\[[^\]]*\]-*)?[>\\/]*(?:[xo](?![^\s:]))?)\s*(?:("[^"]+"|[^\s"<>\-\\/:+*![\]]+)\s*)?(?:(\]|\?)\s*)?(?:(\+\+|--|\*\*|!!)\s*)?(?::\s*(.*))?$/;
const OPERATORS = { alt: 'alt', opt: 'opt', loop: 'loop', par: 'par', break: 'break', critical: 'critical', group: 'opt' };

function aliasOf(tail) {
    const text = replaceMarks(tail, HYPERLINKS, ']]', ' ').replace(/\s#{1,2}[^\s{]+/g, ' ').replace(/\sorder\s+-?\d+/i, ' ').trim();
    const { stereotypes, rest } = takeStereotypes(text);
    let m;
    if ((m = /^"([^"]*)"\s+as\s+(\S+)/.exec(rest))) return { key: m[2], name: nameOf(m[1]), stereotypes };
    if ((m = /^(\S+)\s+as\s+"([^"]*)"/.exec(rest))) return { key: m[1], name: nameOf(m[2]), stereotypes };
    if ((m = /^(\S+)\s+as\s+(\S+)/.exec(rest))) return { key: m[2], name: nameOf(m[1]), stereotypes };
    if ((m = /^"([^"]*)"/.exec(rest))) return { key: m[1], name: nameOf(m[1]), stereotypes };
    const word = rest.split(/\s+/)[0] || '';
    return { key: word, name: nameOf(word), stereotypes };
}

function parseSequence(lines, issues) {
    const lifelines = createNodes();
    const timeline = [];
    const notes = [];
    const calls = [];                 // activations (`++`, `activate`) waiting for `return`
    let lastCall = null;              // the last call, for a `return` without an activation
    let depth = 0;
    let pendingCreate = null;
    let noteBlock = null;
    let refBlock = null;
    let at = 0;                       // the line being read
    const ensure = (raw) => {
        const key = unquote(raw);
        return lifelines.ensure(key, () => ({ props: { name: nameOf(key) }, line: at })).key;
    };
    /** The innermost activation of a lifeline ends. */
    const release = (key) => { for (let i = calls.length - 1; i >= 0; i -= 1) if (calls[i].to === key) { calls.splice(i, 1); return; } };
    for (const { n, text } of lines) {
        at = n;
        if (noteBlock) {
            if (/^end\s?(note|hnote|rnote)$/i.test(text)) { notes.push({ text: textOf(noteBlock.lines.join('\n')), target: noteBlock.target, line: noteBlock.n }); noteBlock = null; } else noteBlock.lines.push(text);
            continue;
        }
        if (refBlock) {
            if (/^end\s?ref$/i.test(text)) { timeline.push({ t: 'ref', covered: refBlock.covered, name: nameOf(refBlock.lines.join(' ')), line: refBlock.n }); refBlock = null; } else refBlock.lines.push(text);
            continue;
        }
        let m;
        if ((m = LIFELINE.exec(text))) {
            const sort = m[1].toLowerCase();
            const { key, name, stereotypes } = aliasOf(m[2]);
            if (!key) { issues.add('unparsed', n, text); continue; }
            const node = lifelines.ensure(key, () => ({ props: {}, line: n }));
            node.props.name = name;
            if (sort === 'actor') node.props.isActor = true;
            else if (sort !== 'participant') stereotypes.unshift(sort);
            if (stereotypes.length) node.props.stereotypes = stereotypes;
            continue;
        }
        if ((m = /^create\s+(?:(participant|actor|boundary|control|entity|database|collections|queue)\s+)?(.+)$/i.exec(text))) {
            const { key, name } = aliasOf(m[2]);
            pendingCreate = lifelines.ensure(key, () => ({ props: { name }, line: n })).key;
            if (m[1] && m[1].toLowerCase() === 'actor') lifelines.get(key).props.isActor = true;
            continue;
        }
        if ((m = /^(alt|opt|loop|par|break|critical|group)(?:\s+(.*))?$/i.exec(text))) {
            timeline.push({ t: 'open', operator: OPERATORS[m[1].toLowerCase()], guard: nameOf(m[2] || ''), line: n });
            depth += 1;
            continue;
        }
        if ((m = /^(else|also)(?:\s+(.*))?$/i.exec(text))) { if (depth) timeline.push({ t: 'else', guard: nameOf(m[2] || ''), line: n }); else issues.add('unparsed', n, text); continue; }
        if (/^end(\s+(alt|opt|loop|par|break|critical|group))?$/i.test(text)) { if (depth) { timeline.push({ t: 'close', line: n }); depth -= 1; } continue; }
        if ((m = /^ref\s+over\s+([^:]+)(?::\s*(.*))?$/i.exec(text))) {
            const covered = m[1].split(',').map((name) => ensure(name.trim()));
            if (m[2] !== undefined) timeline.push({ t: 'ref', covered, name: nameOf(m[2]), line: n }); else refBlock = { covered, lines: [], n };
            continue;
        }
        if ((m = /^[hr]?note\s+(left|right|over|across)(?:\s+of)?\s*([^:]*)(?::\s*(.*))?$/i.exec(text))) {
            const first = m[2].split(',').map((name) => name.replace(/\s#\S+/g, '').trim()).filter(Boolean)[0];
            const target = first ? ensure(first) : null;
            if (m[3] !== undefined) notes.push({ text: textOf(m[3]), target, line: n }); else noteBlock = { target, lines: [], n };
            continue;
        }
        if ((m = /^return(?:\s+(.*))?$/i.exec(text))) {
            const ended = calls.pop();
            const call = ended || lastCall;
            lastCall = null;
            if (call) timeline.push({ t: 'message', from: call.to, to: call.from, kind: 'reply', label: nameOf(m[1] || ''), line: n }); else issues.add('return-without-call', n, text);
            if (ended) timeline.push({ t: 'deactivate', key: ended.to, line: n });
            continue;
        }
        if ((m = /^(activate|deactivate)\s+(.+)$/i.exec(text))) {
            const key = unquote(m[2].replace(/\s#\S+/g, '').trim());
            if (m[1].toLowerCase() === 'activate') {
                if (lastCall && lastCall.to === key) calls.push(lastCall);
                timeline.push({ t: 'activate', key, line: n });
            } else { release(key); timeline.push({ t: 'deactivate', key, line: n }); }
            continue;
        }
        if (/^destroy\s/i.test(text) || /^==.*==$/.test(text) || /^\.\.\./.test(text) || /^\|\|/.test(text) || /^(box\b|end box$)/i.test(text)) continue;
        if ((m = MESSAGE.exec(text)) && /[<>\\/xo]/.test(m[3])) {
            const arrow = m[3];
            const reversed = /^[xo]?[<\\/]/.test(arrow) && !/[>\\/][xo]?$/.test(arrow.replace(/^[xo]?[<\\/]+/, ''));
            let left = m[1] ? null : (m[2] ? ensure(m[2]) : null);
            let right = m[5] ? null : (m[4] ? ensure(m[4]) : null);
            if (reversed) [left, right] = [right, left];
            if (left === null && right === null) { issues.add('unparsed', n, text); continue; }
            const dashed = (arrow.match(/-/g) || []).length >= 2;
            const open = />>|<<|[\\/]/.test(arrow);
            let kind = dashed ? 'reply' : open ? 'async' : 'sync';
            if (left === null) kind = 'found';
            else if (right === null) kind = 'lost';
            else if (m[6] === '**' || pendingCreate === right) kind = 'create';
            else if (m[6] === '!!') kind = 'delete';
            if (pendingCreate === right) pendingCreate = null;
            timeline.push({ t: 'message', from: left, to: right, kind, label: nameOf(m[7] || ''), line: n });
            if ((kind === 'sync' || kind === 'async') && left !== null && right !== null && left !== right) {
                lastCall = { from: left, to: right };
                if (m[6] === '++') calls.push(lastCall);
            }
            if (m[6] === '++' && right !== null) timeline.push({ t: 'activate', key: right, line: n });
            if (m[6] === '--' && left !== null) { release(left); timeline.push({ t: 'deactivate', key: left, line: n }); }
            continue;
        }
        issues.add('unparsed', n, text);
    }
    while (depth > 0) { timeline.push({ t: 'close', line: 0 }); depth -= 1; }
    return { lifelines: lifelines.list(), timeline, notes };
}

/* ───────────────────────── activity ───────────────────────── */

/**
 * The questions of an activity: `if (…) then (…)`, `while (…) is (…)`, `repeat while (…) is (…) not (…)`. An answer in
 * brackets reaches to the end of the line; a line that does not end with a bracket has none, and is not searched for
 * one from every bracket in it — that is what the second pattern of each is for.
 */
const QUESTIONS = Object.fromEntries(Object.entries({
    if: ['if', '(?:then|is|equals)', '(?:(\\(.*\\))\\s*)?', '(?:then)?'],
    elseif: ['else\\s*if', '(?:then|is|equals)', '(?:(\\(.*\\))\\s*)?', '(?:then)?'],
    while: ['while', '(?:is|equals)', '(\\(.*\\))?', ''],
    repeat: ['repeat\\s*while', '(?:is|equals)', '(?:(\\(.*?\\))\\s*)?(?:not\\s*(\\(.*\\)))?', ''],
}).map(([name, [head, word, answer, last]]) => [name, {
    answered: new RegExp(`\\)\\s*${last}$`, 'i'),
    full: new RegExp(`^${head}\\s*\\((.*?)\\)\\s*(?:${word}\\s*)?${answer}${last}$`, 'i'),
    bare: new RegExp(`^${head}\\s*\\((.*?)\\)\\s*(?:${word}\\s*)?${last}$`, 'i'),
}]));
function readQuestion(name, text) {
    const { answered, full, bare } = QUESTIONS[name];
    return (answered.test(text) ? full : bare).exec(text);
}

/** The symbols of an activity that is not a plain action: by its stereotype behind the `;`, or by its last character (SDL). */
const SYMBOL_OF = {
    sendsignal: 'sendSignal', output: 'sendSignal', acceptevent: 'acceptEvent', input: 'acceptEvent', timeevent: 'timeEvent', object: 'objectNode', objectnode: 'objectNode',
    '<': 'acceptEvent', '>': 'sendSignal',
};

/** What stands between the `:` of an activity and its end, as { kinds, props }: `text;`, `text>`, `text; <<sendSignal>>`. */
function readAction(text) {
    const from = text.endsWith('>>') ? text.lastIndexOf('<<') : -1;
    const before = from > 0 ? text.slice(0, from).trimEnd() : '';
    const marked = before.endsWith(';');
    const word = marked ? text.slice(from + 2, -2).trim() : '';
    const body = marked ? before.slice(0, -1) : text.replace(/[;|<>/\]}]$/, '');
    const symbol = SYMBOL_OF[marked ? word.toLowerCase().replace(/[\s_-]/g, '') : text.slice(-1)];
    return { kinds: symbol ? [symbol, 'action'] : ['action'], props: { name: nameOf(body), ...(word && !symbol ? { stereotypes: [nameOf(word)] } : {}) } };
}

/** -[dashed]->, -[#gray,dotted]-> : how the next line of an activity is drawn. */
const lineStyleOf = (arrow) => /\b(dashed|dotted)\b/i.exec(arrow.split(']')[0])?.[1].toLowerCase() || null;

function parseActivity(lines, issues) {
    const nodes = [];
    const links = [];
    const notes = [];
    const frames = [];
    let tails = [];                   // loose ends waiting for the next node: [{ key, label }]
    let nextLabel = '', nextLine = null;
    let partition = null;
    let pending = null;               // the text of an activity that runs over several lines: { text, line, then, end }
    let noteBlock = null;
    let last = null;
    const firstOf = new Map();        // the first node of a kind and name: `kind:name` → its key
    const add = (kinds, props = {}, line = 0) => {
        const node = { key: `n${nodes.length + 1}`, kinds, props, parent: partition, line };
        nodes.push(node);
        const known = `${kinds[0]}:${props.name ?? ''}`;
        if (!firstOf.has(known)) firstOf.set(known, node.key);
        return node.key;
    };
    const connect = (key) => {
        for (const tail of tails) links.push({ from: tail.key, to: key, kinds: ['controlFlow'], label: tail.label || nextLabel, ...(nextLine ? { lineStyle: nextLine } : {}), line: 0 });
        nextLabel = ''; nextLine = null;
        tails = [{ key, label: '' }];
        last = key;
    };
    // |Lane| is a swim lane of the whole diagram; `partition X { }` is a box around some of its nodes
    const partitionNamed = (name, line, lane = true) => {
        if (firstOf.has(`partition:${name}`)) return firstOf.get(`partition:${name}`);
        const node = { key: `p${nodes.length + 1}`, kinds: ['partition'], props: lane ? { name } : { name, orientation: 'horizontal' }, parent: null, line };
        nodes.push(node);
        firstOf.set(`partition:${name}`, node.key);
        return node.key;
    };
    // the answer on a branch; a guard is written in brackets by the diagram, so brackets around the whole of it go
    const label = (text) => nameOf(String(text ?? '').replace(/^\(|\)$/g, '')).replace(/^\[([^[\]]*)\]$/, '$1');
    const addAction = (text, line) => { const { kinds, props } = readAction(text); return add(kinds, props, line); };
    const isWhole = (text) => /[;|<>/\]}]$/.test(text);
    /**
     * The text of an activity goes on up to its ; (or the sign that stands for a symbol), on this line or on one of the
     * next; then(text) says what becomes of it. `end`: a line it does not reach over, should its ; have been forgotten.
     */
    const readText = (text, line, then, end = null) => { if (isWhole(text)) then(text); else pending = { text, line, then, end }; };
    const oldRef = (raw, line) => {                         // the old syntax: (*), "Activity", bare words
        const text = raw.trim();
        if (text === '(*)') return null;
        const name = nameOf(unquote(text.replace(/^(.*\S)\s+as\s+\S+$/, '$1')));
        return firstOf.get(`action:${name}`) ?? add(['action'], { name }, line);
    };
    /** The activity on the way back of a loop (`backward:text;`), or null. */
    const wayBack = (frame) => {
        if (!frame.back) return null;
        const here = partition;
        partition = frame.back.parent;
        const key = addAction(frame.back.text, frame.back.line);
        partition = here;
        return key;
    };
    for (const { n, text } of lines) {
        if (noteBlock) { if (/^end\s?note$/i.test(text)) { notes.push({ text: textOf(noteBlock.lines.join('\n')), target: last, line: noteBlock.n }); noteBlock = null; } else noteBlock.lines.push(text); continue; }
        if (pending) {
            const over = pending.end?.test(text);
            if (!over) pending.text += `\n${text}`;
            if (!over && !isWhole(text)) continue;
            pending.then(pending.text);
            pending = null;
            if (!over) continue;
        }
        let m;
        if (/^start$/i.test(text)) { connect(add(['initial'], {}, n)); continue; }
        if (/^(stop|end)$/i.test(text)) { connect(add(['activityFinal'], {}, n)); tails = []; continue; }
        if (/^(detach|kill)$/i.test(text)) { if (tails.length) { connect(add(['flowFinal'], {}, n)); tails = []; } continue; }
        if ((m = /^backward\s*:(.*)$/i.exec(text))) {                             // what is done on the way back to the start of a loop
            const loop = frames.findLast((frame) => frame.type === 'repeat' || frame.type === 'while');
            if (!loop) { issues.add('unparsed', n, text); continue; }
            readText(m[1], n, (whole) => { loop.back = { text: whole, parent: partition, line: n }; }, /^(?:repeat\s*while|end\s?while)\b/i);
            continue;
        }
        if ((m = /^repeat(?:\s*:(.*))?$/i.exec(text))) {                          // `repeat :text;`: the loop goes back to that activity
            const begin = (key) => { connect(key); frames.push({ type: 'repeat', head: key }); };
            if (m[1] === undefined) begin(add(['merge'], {}, n)); else readText(m[1], n, (whole) => begin(addAction(whole, n)));
            continue;
        }
        if ((m = /^#?\w*:(.*)$/.exec(text)) && !/^:[^:]+:\s/.test(text)) { readText(m[1], n, (whole) => connect(addAction(whole, n))); continue; }
        if ((m = readQuestion('if', text))) {
            const key = add(['decision'], { name: label(m[1]) }, n);
            connect(key);
            frames.push({ type: 'if', decision: key, ends: [], hasElse: false });
            tails = [{ key, label: label(m[2]) }];
            continue;
        }
        if ((m = readQuestion('elseif', text))) {
            const frame = frames[frames.length - 1];
            if (!frame || frame.type !== 'if') { issues.add('unparsed', n, text); continue; }
            frame.ends.push(...tails);
            const key = add(['decision'], { name: label(m[1]) }, n);
            links.push({ from: frame.decision, to: key, kinds: ['controlFlow'], label: '', line: n });
            frame.decision = key;
            tails = [{ key, label: label(m[2]) }];
            continue;
        }
        if ((m = /^else\s*(\(.*\))?$/i.exec(text))) {
            const frame = frames[frames.length - 1];
            if (!frame || frame.type !== 'if') { issues.add('unparsed', n, text); continue; }
            frame.ends.push(...tails);
            frame.hasElse = true;
            tails = [{ key: frame.decision, label: label(m[1]) }];
            continue;
        }
        if (/^end\s?if$/i.test(text)) {
            const frame = frames.pop();
            if (!frame || frame.type !== 'if') { issues.add('unparsed', n, text); continue; }
            const ends = [...frame.ends, ...tails];
            if (!frame.hasElse) ends.push({ key: frame.decision, label: '' });
            tails = ends;
            if (ends.length > 1) connect(add(['merge'], {}, n));
            continue;
        }
        if ((m = readQuestion('while', text))) {
            const key = add(['decision'], { name: label(m[1]) }, n);
            connect(key);
            frames.push({ type: 'while', decision: key });
            tails = [{ key, label: label(m[2]) }];
            continue;
        }
        if ((m = /^end\s?while\s*(\(.*\))?$/i.exec(text))) {
            const frame = frames.pop();
            if (!frame || frame.type !== 'while') { issues.add('unparsed', n, text); continue; }
            const back = wayBack(frame);
            for (const tail of tails) links.push({ from: tail.key, to: back ?? frame.decision, kinds: ['controlFlow'], label: tail.label, line: n });
            if (back) links.push({ from: back, to: frame.decision, kinds: ['controlFlow'], label: '', line: n });
            tails = [{ key: frame.decision, label: label(m[1]) }];
            continue;
        }
        if ((m = readQuestion('repeat', text))) {
            const frame = frames.pop();
            if (!frame || frame.type !== 'repeat') { issues.add('unparsed', n, text); continue; }
            const key = add(['decision'], { name: label(m[1]) }, n);
            connect(key);
            const back = wayBack(frame);
            links.push({ from: key, to: back ?? frame.head, kinds: ['controlFlow'], label: label(m[2]), line: n });
            if (back) links.push({ from: back, to: frame.head, kinds: ['controlFlow'], label: '', line: n });
            tails = [{ key, label: label(m[3]) }];
            continue;
        }
        if (/^(fork|split)$/i.test(text)) { const key = add(['fork'], {}, n); connect(key); frames.push({ type: 'fork', bar: key, ends: [] }); continue; }
        if (/^(fork|split)\s+again$/i.test(text)) {
            const frame = frames[frames.length - 1];
            if (!frame || frame.type !== 'fork') { issues.add('unparsed', n, text); continue; }
            frame.ends.push(...tails);
            tails = [{ key: frame.bar, label: '' }];
            continue;
        }
        if ((m = /^end\s?(fork|split|merge)$/i.exec(text))) {
            const frame = frames.pop();
            if (!frame || frame.type !== 'fork') { issues.add('unparsed', n, text); continue; }
            tails = [...frame.ends, ...tails];
            if (tails.length) connect(add([m[1].toLowerCase() === 'merge' ? 'merge' : 'join'], {}, n));
            continue;
        }
        if ((m = /^\|(?:#\w+\|)?([^|]+)\|$/.exec(text))) { partition = partitionNamed(nameOf(m[1]), n); continue; }
        if ((m = /^(partition|package|rectangle|group|card)\s(.+)\{$/i.exec(text))) { frames.push({ type: 'partition', outer: partition }); partition = partitionNamed(nameOf(unquote(m[2].trim().replace(/\s#\S+/g, ''))), n, false); continue; }
        if (text === '}') { const frame = frames[frames.length - 1]; if (frame && frame.type === 'partition') { frames.pop(); partition = frame.outer; } continue; }
        if ((m = /^-+(?:\[[^\]]*\]-*)?>(.*);$/.exec(text))) { nextLabel = label(m[1]); nextLine = lineStyleOf(text); continue; }         // -> label;
        if (/^-+(?:\[[^\]]*\]-*)?>$/.test(text)) { nextLine = lineStyleOf(text); continue; }             // -[dashed]->
        if ((m = /^(?:floating\s+)?note\s+(?:(?:left|right|top|bottom)\s*)?(?::\s*(.*))?$/i.exec(text))) { if (m[1] !== undefined) notes.push({ text: textOf(m[1]), target: last, line: n }); else noteBlock = { lines: [], n }; continue; }
        // the old syntax: (*) --> "First", "First" -->[label] "Second", --> (*)
        if ((m = /^(\(\*\)|"[^"]+"|[\w.]+)?\s*-+(?:\[([^\]]*)\]-*)?(?:(?:up|down|left|right)-*)?>\s*(?:\[([^\]]*)\]\s*)?(\(\*\)|"[^"]+"(?:\s+as\s+\S+)?|[\w.]+)$/.exec(text))) {
            let from = m[1] ? oldRef(m[1], n) : last;
            if (m[1] === '(*)') from = firstOf.get('initial:') ?? add(['initial'], {}, n);
            const to = m[4] === '(*)' ? add(['activityFinal'], {}, n) : oldRef(m[4], n);
            if (from) links.push({ from, to, kinds: ['controlFlow'], label: nameOf(m[2] || m[3] || ''), line: n });
            last = to;
            tails = [];
            continue;
        }
        issues.add('unparsed', n, text);
    }
    if (pending) issues.add('unparsed', pending.line, pending.text.slice(0, 200).split('\n')[0]);      // it never ends
    return { nodes, links, notes };
}

/* ───────────────────────── description diagrams: class, object, use case, component, deployment, state ───────────────────────── */

const SORTS = 'abstract\\s+class|abstract|class|interface|enum|annotation|struct|entity|exception|protocol|metaclass|object|map|json|usecase|actor|component|node|artifact|database|cloud|folder|frame|rectangle|package|namespace|queue|storage|file|card|agent|boundary|control|stack|hexagon|person|collections|label|state|circle|device';
const DECLARATION = new RegExp(`^(${SORTS})\\s+(.+)$`, 'i');
const LINK_ARROW = /^(<\|?|<<|[*o+#x}^](?=[-.=~]))?([-.=~]+(?:\[[^\]]*\])?(?:(?:up|down|left|right|[udlr])(?=[-.=~[]))?(?:\[[^\]]*\])?[-.=~]*)(\|?>|>>|[*o+#x{^](?![\p{L}\p{N}_]))?/u;
const IDENT = /^[\p{L}\p{N}_.$@]+(?:::[\p{L}\p{N}_.$@]+)*/u;
const CONTAINERS = new Set(['package', 'namespace', 'folder', 'frame', 'rectangle', 'cloud', 'node', 'database', 'component', 'card', 'storage', 'device', 'state']);
const MEMBER_SORTS = new Set(['class', 'abstract', 'interface', 'enum', 'annotation', 'struct', 'entity', 'exception', 'protocol', 'metaclass', 'object', 'map', 'json']);

/** One element reference at the start of a text: [Component], (Use case), :Actor:, () Interface, [*], "Quoted", Plain. */
function readRef(text) {
    const s = text.trimStart();
    const skipped = text.length - s.length;
    let m;
    let ref = null;
    if ((m = /^\[\*\]/.exec(s))) ref = { key: '[*]', name: '', hint: 'pseudo' };
    else if ((m = /^\[H\*\]/.exec(s))) ref = { key: '[H*]', name: '', hint: 'deepHistory' };
    else if ((m = /^\[H\]/.exec(s))) ref = { key: '[H]', name: '', hint: 'history' };
    else if ((m = /^\[([^\]]+)\]/.exec(s))) ref = { key: m[1].trim(), name: nameOf(m[1]), hint: 'component' };
    else if ((m = /^\(\)\s*("[^"]+"|[\p{L}\p{N}_.$]+)/u.exec(s))) ref = { key: unquote(m[1]), name: nameOf(unquote(m[1])), hint: 'circle' };
    else if ((m = /^\(([^()]+)\)/.exec(s))) ref = { key: m[1].trim(), name: nameOf(m[1]), hint: 'usecase' };
    else if ((m = /^:([^:]+):/.exec(s))) ref = { key: m[1].trim(), name: nameOf(m[1]), hint: 'actor' };
    else if ((m = /^"([^"]+)"/.exec(s))) ref = { key: m[1], name: nameOf(m[1]), hint: null };
    else if ((m = IDENT.exec(s))) {
        ref = { key: m[0], name: nameOf(m[0]), hint: null };
        const generic = /^<[^<>|\-.=]*>/.exec(s.slice(m[0].length));
        if (generic) m = [m[0] + generic[0]];
    }
    if (!ref) return null;
    let rest = s.slice(m[0].length);
    const alias = /^\s+as\s+("[^"]+"|[\p{L}\p{N}_.$]+)/u.exec(rest);
    if (alias) {
        const other = unquote(alias[1]);
        if (alias[1].startsWith('"')) ref.name = nameOf(other); else ref.key = other;
        rest = rest.slice(alias[0].length);
    }
    return { ...ref, rest, length: skipped + (s.length - rest.length) };
}

/** `Name<T>`, `"Shown" as Key`, `Key as "Shown"`, stereotypes, extends / implements, a body brace. */
function parseDeclaration(tail) {
    let text = replaceMarks(tail, HYPERLINKS, ']]', ' ').trim();
    const opens = /\{\s*$/.test(text);
    if (opens) text = text.replace(/\{\s*$/, '').trim();
    text = text.replace(/\s#{1,2}[^\s{]+/g, ' ');
    const taken = takeStereotypes(text);
    text = taken.rest;
    const clause = (word) => {
        const m = new RegExp(`\\s${word}\\s+([^{]+?)(?=\\s+(?:extends|implements)\\s|$)`, 'i').exec(text);
        if (!m) return [];
        text = text.replace(m[0], ' ');
        return m[1].split(',').map((name) => name.trim()).filter(Boolean);
    };
    const supers = clause('extends');
    const interfaces = clause('implements');
    text = text.trim();
    let key = '';
    let name = '';
    let m;
    if ((m = /^"([^"]*)"\s+as\s+(\S+)/.exec(text))) { key = m[2]; name = m[1]; }
    else if ((m = /^(\S+)\s+as\s+"([^"]*)"/.exec(text))) { key = m[1]; name = m[2]; }
    else if ((m = /^(?:\[([^\]]+)\]|\(([^()]+)\)|:([^:]+):)\s+as\s+(\S+)/.exec(text))) { key = m[4]; name = m[1] ?? m[2] ?? m[3]; }
    else if ((m = /^(?:\(([^()]+)\)|:([^:]+):)$/.exec(text))) { key = (m[1] ?? m[2]).trim(); name = key; }
    else if ((m = /^(\S+)\s+as\s+(\S+)/.exec(text))) { key = m[2]; name = m[1]; }
    else if ((m = /^"([^"]*)"/.exec(text))) { key = m[1]; name = m[1]; }
    else if ((m = /^\[([^\]]+)\]/.exec(text))) { key = m[1].trim(); name = m[1]; }
    else { key = text.split(/\s+/)[0] || ''; name = key; }
    let templateParams = null;
    const generic = /^([^<>]+)<(.+)>$/.exec(key);
    if (generic) { key = generic[1]; templateParams = generic[2].split(',').map((p) => p.trim()).filter(Boolean); if (name.includes('<')) name = generic[1]; }
    return { key, name: nameOf(name), stereotypes: taken.stereotypes, supers, interfaces, opens, templateParams };
}

/** A relation line: `A "1" *-- "many" B : label`. */
function parseLink(text) {
    const left = readRef(text);
    if (!left) return null;
    let rest = left.rest.trimStart();
    let m = /^"([^"]*)"\s*/.exec(rest);
    const leftEnd = m ? m[1] : '';
    if (m) rest = rest.slice(m[0].length);
    const arrow = LINK_ARROW.exec(rest);
    if (!arrow || !arrow[2]) return null;
    rest = rest.slice(arrow[0].length).trimStart();
    m = /^"([^"]*)"\s*/.exec(rest);
    const rightEnd = m ? m[1] : '';
    if (m) rest = rest.slice(m[0].length);
    const right = readRef(rest);
    if (!right) return null;
    rest = right.rest.trim();
    let label = '';
    if (rest.startsWith(':')) label = rest.slice(1).trim();
    else if (rest && !/^(#|<<)/.test(rest)) return null;
    return { left, right, leftHead: arrow[1] || '', body: arrow[2], rightHead: arrow[3] || '', leftEnd, rightEnd, label };
}

const NODE_KINDS = {
    class: {
        class: ['class'], abstract: ['class'], struct: ['class'], entity: ['class'], exception: ['class'], metaclass: ['class'], annotation: ['class'], object: ['class'],
        interface: ['interface'], protocol: ['interface'], circle: ['interface'], enum: ['enumeration'], container: ['package'], other: ['shape', 'class'],
    },
    object: { object: ['instance'], map: ['instance'], json: ['instance'], class: ['instance'], container: ['package'], other: ['shape', 'instance'] },
    usecase: { usecase: ['usecase'], actor: ['actor'], person: ['actor'], container: ['subject'], other: ['shape', 'usecase'] },
    component: {
        component: ['component'], interface: ['interface'], circle: ['interface'], artifact: ['artifact'], file: ['artifact'], container: ['package'], other: ['shape', 'component'],
    },
    deployment: { node: ['node'], device: ['device'], component: ['component'], artifact: ['artifact'], file: ['artifact'], container: ['node'], other: ['shape', 'node'] },
    statemachine: {
        state: ['state'], initial: ['initial'], final: ['final'], choice: ['choice'], fork: ['junction'], join: ['junction'], history: ['shallowHistory'],
        deepHistory: ['deepHistory'], entryPoint: ['entryPoint'], exitPoint: ['exitPoint'], container: ['state'], other: ['state'],
    },
};
/** Sorts that the built-in stencil has a picture for. */
const SHAPE_OF = { database: 'database', storage: 'database', stack: 'database', queue: 'queue', cloud: 'cloud', folder: 'folder', actor: 'person', person: 'person', file: 'document', hexagon: 'hexagon' };

/** What may stand beside the macros of a C4 text, in the kinds of the C4 model; for the rest there is a picture, or it is a system. */
const C4_KINDS = {
    actor: 'c4Person', person: 'c4Person', component: 'c4Component', node: 'c4Node', device: 'c4Node',
    database: 'c4Container', storage: 'c4Container', stack: 'c4Container', queue: 'c4Container',
};

/** The elements and lines of a C4 text → { nodes, links } of the IR. What a macro says is complete (it has its kinds and props). */
function asC4(nodes, links) {
    const plainOnes = new Set();                          // drawn with a picture, not as an element of the C4 model
    const outNodes = nodes.map(({ key, sort, kinds, props: { name, stereotypes = [], ...said }, body, parent, line }) => {
        if (kinds) return { key, kinds, props: { name, ...said }, parent, line };
        const kind = body && C4_KINDS[sort] !== 'c4Node' ? 'c4Boundary' : C4_KINDS[sort] ?? 'c4System';
        const shape = kind === 'c4System' ? SHAPE_OF[sort] : null;
        if (shape) plainOnes.add(key);
        const word = stereotypes.join(', ');              // «PostgreSQL» goes where the kind shows such a thing
        const props = kind === 'c4Boundary' ? { boundaryType: word || (['package', 'namespace', 'rectangle', 'frame', 'card'].includes(sort) ? '' : sort) }
            : kind === 'c4Person' || kind === 'c4System' ? { description: word } : { technology: word };
        if (kind === 'c4Container') props.c4Shape = sort === 'queue' ? 'queue' : 'database';
        return { key, kinds: shape ? ['shape', kind] : [kind], shape, props: { name, ...props }, parent, line };
    });
    const outLinks = links.map(({ from, to, label, props = {}, arrow = true, both = !!props.isBidirectional, dashed, line }) => {
        // between elements of the C4 model a relationship, else a plain line, which has nothing but its label
        if (!plainOnes.has(from) && !plainOnes.has(to)) return { from, to, label, kinds: ['c4Rel'], props: both ? { ...props, isBidirectional: true } : props, line };
        const technology = props.technology ? `[${props.technology}]` : '';
        return { from, to, label: nameOf(`${label} ${technology}`), kinds: ['connector', 'c4Rel'], dashed, heads: { source: both, target: both || arrow }, line };
    });
    return { nodes: outNodes, links: outLinks };
}

/**
 * A description diagram: elements, what is nested in what, relations, notes — in the kinds of the given diagram type.
 * (Mermaid's classDiagram and stateDiagram use the same grammar family and are read by this too.)
 * @param {object} [options] numbered: the relationships of a C4 diagram are steps, numbered in the order they are written
 */
export function parseDescription(lines, type, issues, { numbered = false } = {}) {
    const nodes = createNodes();
    const links = [];
    const notes = [];
    const stack = [];                 // open blocks: { type: 'container' | 'members' | 'group' | 'note', key, holder: the container around it }
    const noteKeys = new Map();       // note alias → index in notes
    let last = null;
    let steps = 0;                    // the relationships of a C4 text that a macro has written so far
    const scope = () => { const top = stack[stack.length - 1]; return top ? (top.type === 'container' ? top : top.holder) : null; };
    const open = (block) => { block.holder = scope(); stack.push(block); };
    const make = (sort, name, hint = null) => () => ({ sort, hint, props: { name }, parent: scope()?.key ?? null, region: scope()?.region ?? 0, body: false, line: 0 });
    const touch = (ref, n) => {
        if (ref.hint === 'pseudo') return null;           // resolved by the caller, which knows the side of the arrow
        const sort = ref.hint === 'component' ? 'component' : ref.hint === 'usecase' ? 'usecase' : ref.hint === 'actor' ? 'actor' : ref.hint === 'circle' ? 'circle'
            : ref.hint === 'history' ? 'history' : ref.hint === 'deepHistory' ? 'deepHistory'
                : type === 'statemachine' ? 'state' : type === 'object' ? 'object' : type === 'usecase' ? 'usecase' : type === 'component' ? 'component' : type === 'deployment' ? 'node' : type === 'c4' ? 'system' : 'class';
        const key = ref.hint === 'history' || ref.hint === 'deepHistory' ? `${ref.key}@${scope()?.key ?? ''}` : ref.key;
        const node = nodes.ensure(key, make(sort, ref.name, ref.hint));
        if (!node.line) node.line = n;
        return node;
    };
    const pseudo = (side, n) => {
        const key = `[*]${side}@${scope()?.key ?? ''}#${scope()?.region ?? 0}`;      // one per region of a composite state
        const node = nodes.ensure(key, make(side === 'in' ? 'initial' : 'final', ''));
        node.props = {};
        if (!node.line) node.line = n;
        return node;
    };
    const describe = (node, text) => {
        const annotation = /^<<([^<>]+)>>$/.exec(text.trim());
        if (annotation) { (node.props.stereotypes = node.props.stereotypes || []).push(annotation[1].trim() || annotation[1].slice(-1)); return; }
        if (type === 'statemachine') {
            const activity = /^(entry|exit|do)\s*\/\s*(.*)$/i.exec(text);
            if (activity) node.props[activity[1].toLowerCase()] = nameOf(activity[2]);
            else node.props.documentation = [node.props.documentation, textOf(text)].filter(Boolean).join('\n').slice(0, 4000);
        } else if (type === 'object' || node.sort === 'object' || node.sort === 'map' || node.sort === 'json') {
            const slot = /^([^=][^=:]*)(?:=>?|:)(.*)$/.exec(plain(text));
            (node.props.slots = node.props.slots || []).push(slot ? { name: nameOf(slot[1]), value: nameOf(slot[2]) } : { name: nameOf(text) });
        } else if (node.sort === 'enum') {
            const literal = plain(text).replace(/[;,]$/, '');
            if (literal && !/^[-.=_]{2,}/.test(literal)) (node.props.literals = node.props.literals || []).push(nameOf(literal));
        } else if (MEMBER_SORTS.has(node.sort)) {
            addMember(node.props, text);
        }
    };
    for (const { n, text } of lines) {
        const top = stack[stack.length - 1];
        if (top?.type === 'note') {
            if (/^end\s?note$/i.test(text)) { notes.push({ text: textOf(top.lines.join('\n')), target: top.target, line: top.n }); if (top.alias) noteKeys.set(top.alias, notes.length - 1); stack.pop(); } else top.lines.push(text);
            continue;
        }
        if (text === '}') {
            if (stack.length) stack.pop(); else issues.add('unparsed', n, text);
            continue;
        }
        if (top?.type === 'members') { describe(nodes.get(top.key), text); continue; }
        if (top?.type === 'container' && type === 'statemachine' && /^(--+|\|\|)$/.test(text)) { top.region += 1; continue; }
        let m;
        // notes
        if ((m = /^note\s+"([^"]*)"\s+as\s+(\S+)/i.exec(text))) { notes.push({ text: textOf(m[1]), target: null, line: n }); noteKeys.set(m[2], notes.length - 1); continue; }
        if ((m = /^note\s+as\s+(\S+)$/i.exec(text))) { open({ type: 'note', lines: [], target: null, alias: m[1], n }); continue; }
        if ((m = /^note\s+(?:left|right|top|bottom)(?:\s+of\s+([^:]+))?\s*(?::\s*(.*))?$/i.exec(text))) {
            const ref = m[1] ? readRef(m[1].replace(/\s#\S+/g, '')) : null;
            const target = ref ? touch(ref, n)?.key ?? null : last;
            if (m[2] !== undefined) notes.push({ text: textOf(m[2]), target, line: n }); else open({ type: 'note', lines: [], target, n });
            continue;
        }
        if (/^note\s+on\s+link/i.test(text)) { if (!/:/.test(text)) open({ type: 'note', lines: [], target: null, n }); else notes.push({ text: textOf(text.replace(/^[^:]*:/, '')), target: null, line: n }); continue; }
        if (/^(together|rectangle|package|frame|folder|node|cloud|card)\s*\{$/i.test(text)) { open({ type: 'group' }); continue; }      // a box without a name only arranges
        if (type === 'c4') {
            const said = readC4Macro(text, { nth: steps + 1, numbered });
            if (said?.from) {
                steps += 1;
                const [from, to] = [said.from, said.to].map((key) => touch({ key, name: nameOf(key), hint: null }, n).key);
                links.push({ from, to, label: said.label, props: said.props, line: n });
            } else if (said?.key) {
                Object.assign(nodes.ensure(said.key, make('system', '')), { kinds: [said.kind], props: said.props, parent: scope()?.key ?? null, line: n });
                last = said.key;
            }
            const opens = said ? said.opens : text === '{' && last;                       // the { may stand on a line of its own
            if (opens) open({ type: 'container', key: last, region: 0 });
            if (said || opens) continue;
        }
        // state pseudo-kinds: state x <<choice>>
        // declarations
        if ((m = DECLARATION.exec(text)) && !parseLink(text)) {
            let sort = m[1].toLowerCase().replace(/^(\S+)\s+class$/, '$1');
            const decl = parseDeclaration(m[2]);
            if (!decl.key) { issues.add('unparsed', n, text); continue; }
            const marker = type === 'statemachine' ? decl.stereotypes.map((s) => s.toLowerCase()).find((s) => ['choice', 'fork', 'join', 'end', 'entrypoint', 'exitpoint', 'history', 'history*', 'start'].includes(s)) : null;
            if (marker) sort = { end: 'final', entrypoint: 'entryPoint', exitpoint: 'exitPoint', 'history*': 'deepHistory', start: 'initial' }[marker] || marker;
            const node = nodes.ensure(decl.key, make(sort, decl.name));
            node.sort = sort;
            node.line = node.line || n;
            if (marker) node.props = {};
            else {
                node.props.name = decl.name;
                const stereotypes = decl.stereotypes.filter((s) => s.toLowerCase() !== marker);
                if (stereotypes.length) node.props.stereotypes = stereotypes;
                if (sort === 'abstract') node.props.isAbstract = true;
                if (decl.templateParams) node.props.templateParams = decl.templateParams;
            }
            for (const parent of decl.supers) links.push({ from: decl.key, to: touch(readRef(parent) || { key: parent, name: parent, hint: null }, n).key, triangle: true, dashed: false, label: '', line: n });
            for (const parent of decl.interfaces) links.push({ from: decl.key, to: nodes.ensure(parent, make('interface', nameOf(parent))).key, triangle: true, dashed: true, label: '', line: n });
            if (decl.opens) {
                const holds = CONTAINERS.has(sort) && !MEMBER_SORTS.has(sort);
                if (holds) node.body = true;
                open(holds ? { type: 'container', key: decl.key, region: 0 } : { type: 'members', key: decl.key });
            }
            last = decl.key;
            continue;
        }
        // relations
        const link = parseLink(text);
        if (link) {
            if (/hidden/i.test(link.body)) continue;
            const leftNote = noteKeys.has(link.left.key);
            const rightNote = noteKeys.has(link.right.key);
            if (leftNote || rightNote) {
                const other = leftNote ? link.right : link.left;
                const target = other.hint === 'pseudo' ? null : touch(other, n)?.key ?? null;
                notes[noteKeys.get(leftNote ? link.left.key : link.right.key)].target = target;
                continue;
            }
            const a = link.left.hint === 'pseudo' ? pseudo('in', n) : touch(link.left, n);
            const b = link.right.hint === 'pseudo' ? pseudo(/</.test(link.leftHead) && !/>/.test(link.rightHead) ? 'in' : 'out', n) : touch(link.right, n);
            const dashed = /[.]/.test(link.body);
            const label = nameOf(link.label.replace(/^[<>]\s+|\s[<>]$/g, ''));
            const reads = label && type === 'class' ? (/^([<>])\s|\s([<>])$/.exec(link.label) || []).slice(1).find(Boolean) : null;        // `: uses >`
            const entry = { from: a.key, to: b.key, dashed, label, line: n };
            const pointsLeft = /</.test(link.leftHead);
            const pointsRight = />/.test(link.rightHead);
            if (link.leftHead.includes('|') || link.leftHead === '^') Object.assign(entry, { from: b.key, to: a.key, triangle: true });
            else if (link.rightHead.includes('|') || link.rightHead === '^') Object.assign(entry, { triangle: true });
            else {
                // the model draws an arrow at the target: a line that only points left is turned around
                const flip = pointsLeft && !pointsRight;
                const [source, target, sourceHead, targetHead, sourceText, targetText] = flip
                    ? [b, a, link.rightHead, link.leftHead, link.rightEnd, link.leftEnd] : [a, b, link.leftHead, link.rightHead, link.leftEnd, link.rightEnd];
                const end = (head, raw) => ({ ...endLabel(raw), ...(head === '*' ? { aggregation: 'composite' } : head === 'o' ? { aggregation: 'shared' } : {}) });
                Object.assign(entry, {
                    from: source.key, to: target.key, sourceEnd: end(sourceHead, sourceText), targetEnd: end(targetHead, targetText),
                    arrow: pointsLeft !== pointsRight, both: pointsLeft && pointsRight, nested: link.leftHead === '+' || link.rightHead === '+',
                    ...(reads ? { nameDirection: (reads === '>') === !flip ? 'forward' : 'backward' } : {}),
                });
            }
            links.push(entry);
            last = b.key;
            continue;
        }
        // `Name : text` — a member, a slot or a description of an element
        if ((m = /^("[^"]+"|[\p{L}\p{N}_.$]+)\s*:\s*(.+)$/u.exec(text))) {
            const ref = readRef(m[1]);
            const node = ref ? touch(ref, n) : null;
            if (node) { describe(node, m[2]); last = node.key; continue; }
        }
        // a bare element: [Component], (Use case), :Actor:, () Interface
        const lone = readRef(text);
        if (lone && lone.hint && lone.hint !== 'pseudo' && !lone.rest.replace(/\s#\S+|<<[^>]*(>>|>|$)/g, (m, end) => (end === undefined || end === '>>' ? '' : m)).trim()) { last = touch(lone, n).key; continue; }
        issues.add('unparsed', n, text);
    }

    if (type === 'c4') return { ...asC4(nodes.list(), links), notes };
    // sorts → the kinds of the diagram type
    const table = NODE_KINDS[type];
    const outNodes = nodes.list().map((node) => {
        const sort = node.sort;
        const container = node.body && CONTAINERS.has(sort);
        let kinds = table[sort];
        const props = { ...node.props };
        let shape = null;
        if (container && !(type === 'statemachine') && !(type === 'deployment' && (sort === 'node' || sort === 'device'))) {
            kinds = table.container;
            if (!['package', 'namespace', 'rectangle', 'frame', 'node'].includes(sort)) props.stereotypes = [...(props.stereotypes || []), sort];
        } else if (!kinds) {
            kinds = table.other;
            shape = SHAPE_OF[sort] || null;
            if (!shape) { kinds = kinds.filter((kind) => kind !== 'shape'); props.stereotypes = [...(props.stereotypes || []), sort]; }
        } else if (['struct', 'entity', 'exception', 'metaclass', 'annotation', 'protocol'].includes(sort)) {
            props.stereotypes = [...(props.stereotypes || []), sort];
        }
        // a class that is marked «interface», «enumeration» or «abstract» is that kind of classifier
        if (type === 'class' && props.stereotypes) {
            const marked = (word) => props.stereotypes.some((s) => word.test(s));
            if (marked(/^interface$/i)) kinds = ['interface'];
            else if (marked(/^enum(eration)?$/i)) kinds = ['enumeration'];
            if (marked(/^abstract$/i)) props.isAbstract = true;
            props.stereotypes = props.stereotypes.filter((s) => !/^(interface|enum|enumeration|abstract)$/i.test(s));
            if (!props.stereotypes.length) delete props.stereotypes;
        }
        // when the picture of the shape library is not available, the element says what it is with a stereotype
        return { key: node.key, kinds, shape, ...(shape ? { plainStereotype: sort } : {}), props, parent: node.parent, region: node.region, line: node.line };
    });
    const sortOf = new Map(outNodes.map((node) => [node.key, node]));
    void last;
    const outLinks = links.map((link) => {
        const from = sortOf.get(link.from);
        const to = sortOf.get(link.to);
        const out = { from: link.from, to: link.to, label: link.label, dashed: link.dashed, line: link.line, heads: { source: false, target: !!link.arrow || !!link.triangle } };
        const stereo = takeStereotypes(link.label);
        const word = (stereo.stereotypes[0] || stereo.rest).toLowerCase();
        if (type === 'statemachine') out.kinds = ['transition'];
        else if (link.triangle) out.kinds = link.dashed ? ['realization', 'generalization', 'dependency'] : ['generalization', 'realization', 'dependency'];
        else if (type === 'object') out.kinds = ['link', 'dependency'];
        else if (type === 'usecase') {
            if (/^includes?$/.test(word)) { out.kinds = ['include', 'association']; out.label = ''; }
            else if (/^extends?$/.test(word)) { out.kinds = ['extend', 'association']; out.label = ''; }
            else out.kinds = ['association'];
        } else if (type === 'deployment') out.kinds = !link.dashed && !link.arrow ? ['communicationPath', 'dependency'] : ['dependency', 'communicationPath'];
        else if (type === 'component') {
            const lollipop = !link.dashed && !link.arrow && (from?.kinds[0] === 'interface') !== (to?.kinds[0] === 'interface');
            if (lollipop && from?.kinds[0] === 'interface') [out.from, out.to] = [out.to, out.from];
            out.kinds = lollipop ? ['realization', 'dependency'] : ['dependency'];
        } else {
            const whole = link.sourceEnd?.aggregation || link.targetEnd?.aggregation;
            out.kinds = link.dashed && !whole ? ['dependency', 'association'] : ['association', 'dependency'];
        }
        if (out.kinds.includes('association') || out.kinds.includes('link') || out.kinds.includes('communicationPath')) {
            if (link.sourceEnd && Object.keys(link.sourceEnd).length) out.sourceEnd = link.sourceEnd;
            const targetEnd = { ...(link.targetEnd || {}) };
            if (link.arrow && !link.dashed) targetEnd.navigable = true;
            if (Object.keys(targetEnd).length) out.targetEnd = targetEnd;
        }
        if (stereo.stereotypes.length && out.label) { out.stereotypes = stereo.stereotypes; out.label = nameOf(stereo.rest); }
        if (link.nameDirection) out.nameDirection = link.nameDirection;
        out.kinds.push('connector');
        return out;
    });
    return { nodes: outNodes, links: outLinks, notes };
}

/* ───────────────────────── entry ───────────────────────── */

/**
 * An outline (@startmindmap, @startwbs): one item per line, as deep as its marker is long (`**`, `++`, `--`, or `##`);
 * `*_` is an item without a box, `[#colour]` a colour, `:text … ;` a text of several lines. Everything is one tree.
 */
function parseOutline(lines, issues, limits) {
    const nodes = createNodes();
    const links = [];
    const open = [];                  // [{ depth, key }], the way down to the line before
    let skipUntil = null;
    let pending = null;               // an item whose text goes on over the next lines
    const item = (depth, text, n) => {
        while (open.length && open[open.length - 1].depth >= depth) open.pop();
        const key = `item:${n}`;
        nodes.ensure(key, () => ({ kinds: ['treeNode'], props: { name: nameOf(text) }, line: n }));
        const above = deepestParent(open, limits);
        if (above) links.push({ from: above.key, to: key, kinds: ['parentOf'], label: '', line: n });
        if (open.length >= limits.depth) issues.count('too-deep', n);
        open.push({ depth, key });
    };
    /** An item without the `<<class>>` at its end. */
    const unmarked = (text) => {
        if (!text.endsWith('>>')) return text;
        const start = text.indexOf('<<', text.lastIndexOf('>', text.length - 3) + 1);
        return start < 0 || start + 2 > text.length - 2 ? text : text.slice(0, start).trimEnd();
    };
    for (const { n, text } of lines) {
        if (skipUntil) { if (skipUntil.test(text)) skipUntil = null; continue; }
        if (pending) {
            const last = /;\s*$/.test(text);
            pending.text += ` ${text.replace(/;\s*$/, '')}`;
            if (last) { item(pending.depth, pending.text, pending.n); pending = null; }
            continue;
        }
        let m;
        if (/^<style>/i.test(text)) { if (!/<\/style>/i.test(text)) skipUntil = /<\/style>/i; continue; }
        if (/^legend\b/i.test(text)) { skipUntil = /^end ?legend/i; continue; }
        if (/^(header|footer|title)$/i.test(text)) { skipUntil = /^end ?(header|footer|title)/i; continue; }       // a block of several lines
        if ((m = /^title\s+(.+)$/i.exec(text))) { issues.title = nameOf(m[1]); continue; }
        if (/^(left|right|top|bottom) (side|to)\b/i.test(text) || SETTING.test(text)) continue;
        if ((m = /^([*+\-#]+)(_)?\s*(?:\[#[^\]]*\])?\s*(?:<<[^>]*>>)?\s*(.*)$/.exec(text)) && m[3]) {
            const body = unmarked(m[3]);
            if (/^:/.test(body) && !/;\s*$/.test(body)) { pending = { depth: m[1].length, text: body.slice(1), n }; continue; }
            item(m[1].length, body.replace(/^:/, '').replace(/;\s*$/, ''), n);
            continue;
        }
        issues.add('unparsed', n, text);
    }
    if (pending) item(pending.depth, pending.text, pending.n);
    return { nodes: nodes.list(), links, notes: [] };
}

/**
 * Every diagram of a PlantUML text.
 * @param {object} [options] { limits }: other limits than those of limits.js
 * @returns {{ source: 'plantuml', name: string, ir: object|null, issues: { code, line, detail }[] }[]}
 *          ir = null when the block is of a kind that has no UML counterpart here (the issue says which), or failed
 */
export function parsePlantUml(text, { limits = null } = {}) {
    const within = limitsOf(limits);
    return plantUmlBlocks(text).map((block) => {
        const issues = createIssues();
        return readSafely('plantuml', block.name, block.line, issues, within, () => readBlock(block, issues, within));
    });
}

function readBlock(block, issues, limits) {
    const nothing = (name) => ({ source: 'plantuml', name, ir: null, issues: issues.list });
    if (!['uml', 'mindmap', 'wbs', 'gantt', 'json', 'yaml'].includes(block.kind)) {
        issues.add('unsupported', block.lines[0]?.n ?? 0, `@start${block.kind}`);
        return nothing(block.name);
    }
    const described = (type, name, direction, body) => ({ source: 'plantuml', name, ir: { type, name, direction, nodes: [], links: [], lifelines: [], timeline: [], notes: [], ...body }, issues: issues.list });
    if (block.kind === 'json' || block.kind === 'yaml') {
        const { title, ...body } = parsePlantUmlData(block.kind, block.raw, block.line + 1, (text) => SETTING.test(text), issues);
        if (body.nodes.length) return described('data', block.name || title, null, body);
        issues.add('empty', block.line, '');
        return nothing(block.name || title);
    }
    block.lines = block.lines.filter(({ n, text }) => shortEnough(text, n, issues, limits));
    if (block.kind === 'gantt') {
        const { lines, title } = prepare(block);
        const body = parsePlantUmlGantt(lines, issues);
        if (body.nodes.length) return described('gantt', title, null, body);
        issues.add('empty', lines[0]?.n ?? 0, '');
        return nothing(title);
    }
    if (block.kind !== 'uml') {
        // an outline: a mind map, or (work breakdown structure) a hierarchy chart
        const body = parseOutline(block.lines, issues, limits);
        if (body.nodes.length) return described(block.kind === 'wbs' ? 'hierarchy' : 'mindmap', block.name || issues.title || '', null, body);
        issues.add('empty', block.lines[0]?.n ?? 0, '');
        return nothing(block.name);
    }
    const { lines, title, direction } = prepare(block);
    const type = plantUmlType(lines);
    if (!type) {
        issues.add(lines.length ? 'unrecognised' : 'empty', lines[0]?.n ?? 0, lines[0]?.text ?? '');
        return nothing(title);
    }
    if (type.startsWith('foreign:')) {
        issues.add('unsupported', lines[0]?.n ?? 0, type.slice(8));
        return nothing(title);
    }
    // the relationships of a dynamic C4 diagram are its steps; that it is one is only said by the library it takes the macros from
    if (type === 'c4') return described(type, title, direction, parseDescription(lines, type, issues, { numbered: block.lines.some(({ text }) => /^!include.*C4_Dynamic/i.test(text)) }));
    return described(type, title, direction, type === 'sequence' ? parseSequence(lines, issues) : type === 'activity' ? parseActivity(lines, issues) : type === 'er' ? parseErd(lines, issues) : parseDescription(lines, type, issues));
}
