/**
 * mermaid-kinds.js — the kinds of Mermaid diagrams that have a reader of their own, by the word their text begins with.
 *
 * A reader is a function ({ first, line, lines, setting, issues, limits }) → a part of the IR of common.js:
 *   first, line   the line with the word (`pie showData title Shelves`) and its number
 *   lines         what follows: [{ n, text, indent }] — without comments, directives, front matter and blank lines
 *   rest          what follows, line by line as it is written — for a reader with `raw`, which gets no `lines`
 *   setting(name) what the front matter or a directive sets under that name (`bitsPerRow: 16`), as text, or null
 *   issues        issues.add('unparsed', n, text) for a line that is not understood
 *   → { name?, direction?, settings?, nodes, links, notes }   (type, when it is not the one of the table)
 * What only concerns the look (classDef, style, class, click …: isStyling) is the reader's to skip.
 */
import { parsePie, parseXyChart, parseRadar, parseSankey, parseTreemap } from './mermaid-charts.js';
import { parseQuadrant, parseWardley, parseCynefin } from './mermaid-maps.js';
import { parseEbnf, parseAbnf, parsePeg, parseRailroad } from './mermaid-grammar.js';
import { parseVenn, parseIshikawa } from './mermaid-business.js';
import { parseJourney, parseGitGraph, parsePacket, parseEventModel } from './mermaid-story.js';
import { parseRequirement, parseC4Text, parseArchitecture } from './mermaid-architecture.js';
import { parseBlock, parseGantt } from './mermaid-plan.js';
import { parseZenuml } from './mermaid-zenuml.js';
import { parseUseCase } from './mermaid-usecase.js';
import { parseMermaidData } from './data-text.js';

const READERS = {
    pie: { type: 'pie', parse: parsePie },
    quadrantChart: { type: 'quadrant', parse: parseQuadrant },
    wardley: { type: 'wardley', parse: parseWardley },
    cynefin: { type: 'cynefin', parse: parseCynefin },
    'railroad-ebnf': { type: 'railroad', parse: parseEbnf },
    'railroad-abnf': { type: 'railroad', parse: parseAbnf },
    'railroad-peg': { type: 'railroad', parse: parsePeg },
    railroad: { type: 'railroad', parse: parseRailroad },
    venn: { type: 'venn', parse: parseVenn }, ishikawa: { type: 'fishbone', parse: parseIshikawa },
    journey: { type: 'journey', parse: parseJourney },
    gitGraph: { type: 'gitGraph', parse: parseGitGraph },
    packet: { type: 'packet', parse: parsePacket },
    eventmodeling: { type: 'eventModel', parse: parseEventModel },
    xychart: { type: 'xyChart', parse: parseXyChart },
    radar: { type: 'radar', parse: parseRadar },
    sankey: { type: 'sankey', parse: parseSankey },
    treemap: { type: 'treemap', parse: parseTreemap },
    requirementDiagram: { type: 'requirement', parse: parseRequirement },
    C4Context: { type: 'c4', parse: parseC4Text },
    C4Container: { type: 'c4', parse: parseC4Text },
    C4Component: { type: 'c4', parse: parseC4Text },
    C4Dynamic: { type: 'c4', parse: parseC4Text },
    C4Deployment: { type: 'c4', parse: parseC4Text },
    architecture: { type: 'architecture', parse: parseArchitecture },
    gantt: { type: 'gantt', parse: parseGantt },
    block: { type: 'block', parse: parseBlock },
    zenuml: { type: 'sequence', parse: parseZenuml },
    usecase: { type: 'usecase', parse: parseUseCase },
    json: { type: 'data', parse: parseMermaidData, raw: true },
    yaml: { type: 'data', parse: parseMermaidData, raw: true },
};

/** A line that says how something looks or what a click does: skipped. */
export const isStyling = (text) => /^(classDef|class|style|linkStyle|click|callback|themeVariables)\b/i.test(text);

/** The words, as they stand at the beginning of a text. */
export const MERMAID_WORDS = Object.keys(READERS);

/**
 * The reader for a text by its first line, or null. Upper and lower case are the same, as for Mermaid's older kinds;
 * a new kind is called `…-beta` for a while, and texts written then keep that name.
 */
export function readerFor(first) {
    const word = /^[A-Za-z][\w-]*/.exec(first)?.[0].toLowerCase().replace(/-beta$/, '');
    const name = MERMAID_WORDS.find((entry) => entry.toLowerCase() === word);
    return name ? READERS[name] : null;
}
