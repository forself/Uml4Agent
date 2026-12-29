# Uml4Agent

English | [繁體中文](README.md)

A diagramming tool with UML 2.0 at its core (a superset of UML): the UML part follows the notation and the legends of UML 2.0; other notation families (the ER model, BPMN, the SysML requirement diagram, C4) each have a legend of their own and are clearly marked in the interface. There are 55 types of diagram.
**Every diagram is rendered from a JSON definition (on Canvas) and saved as JSON.**
Built with the **Bricks4Agent** component library and page generator (no third-party runtime). How the scaffold is referenced — a junction while developing, a snapshot when publishing — is described in [docs/dev-and-publish.md](docs/dev-and-publish.md) (in Chinese).

The tool used to be called UMLMaker. Everything written under that name is still read: documents (`"format": "umlmaker"`), stencil files, the settings and documents kept in the browser, the database file of the backend. It is written back under today's name.

- User guide: [docs/GUIDE.en.md](docs/GUIDE.en.md) (working with the tool, the UML text syntax of the property forms, saving, exporting); Chinese: [docs/GUIDE.md](docs/GUIDE.md)
- Analysis and plan: [docs/PLAN.md](docs/PLAN.md) (in Chinese: architecture, JSON format, phases, decisions; section 14 records what was built)
- UML 2.0 notation checklist: [docs/NOTATION.en.md](docs/NOTATION.en.md) (121 items); Chinese: [docs/NOTATION.md](docs/NOTATION.md)
- JSON Schema of a document: [src/frontend/uml/model/uml-document.schema.json](src/frontend/uml/model/uml-document.schema.json)
- Samples: `src/frontend/samples/*.uml.json` (61 documents: the 13 UML 2.0 diagrams, advanced notation, connectors, layers, groups, curves, line jumps and custom shapes, and one for each of the 42 types that are no UML)
- Code conversion: class diagram ↔ Java / C# / TypeScript / JavaScript (guide, section 8; design notes in the plan, 14.7); ER diagram ↔ SQL (guide, section 13; plan, 14.12)
- Every Markdown document has an `.html` twin that opens in a browser (`npm run docs:html` rebuilds them)

## Features

- **The 13 UML 2.0 diagrams**: class, object, package, component, composite structure, deployment, use case, activity, state machine, sequence, communication, interaction overview, timing.
- **Notation families beside UML**: the ER diagram (crow's foot: entities as tables, primary / foreign / unique keys, required columns and defaults, the cardinality at both ends, identifying and non-identifying relationships;
  or Chen notation: attribute ellipses, relationship diamonds, the double box of a weak entity, the double line of total participation — the two notations draw the same model and can be switched at any time),
  with conversion to and from SQL: `CREATE TABLE` in five dialects, and `.sql` files read back and merged into the diagram.
  Diagram types are listed both by notation family and by functional category; the diagrams and palette entries of a family carry its mark (UML, ER, BPMN, SysML, C4). See the guide, section 13.
- **Diagrams for other purposes** (of no notation family; guide, section 14): hierarchy chart and organisation chart (tree layout, Tab grows the next level),
  logic circuit (gates, flip-flops, wires that attach to pins and route themselves), Gantt chart (placed by dates; summary tasks, milestones, dependencies).
- **Everyday diagrams** (the ones Visio and Mermaid support; guide, section 15): flowchart (11 kinds of step, lanes, layout by lane), block diagram,
  mind map (grows to both sides, Tab adds a topic), timeline and kanban board (drag a card to another column; the board tidies itself), network diagram (11 device pictures).
  A new diagram type is added through the definition tables: `node scripts/add-kinds.mjs <description file>` writes the schema, rules, legend, defaults, forms and strings in one go.
- **Charts** (guide, section 16): pie chart, bar and line chart, radar chart, Sankey diagram, tree map. Fill in the numbers; they decide where things stand and how large they are.
- **Business analysis** (guide, section 17): matrix (SWOT, Ansoff), quadrant chart (priorities, BCG), Wardley map, Cynefin framework, cycle, process steps, pyramid, funnel, Venn diagram, cause-and-effect diagram (fishbone). A drag changes an order, a membership or a value, and the diagram arranges itself again.
- **Processes, requirements and architecture** (guide, section 18): BPMN diagram (pools, lanes, events, gateways, message flows, arranged by lane), SDL diagram, audit diagram, Git graph, event model, user journey, requirement diagram (SysML), C4 diagram, cloud architecture diagram.
- **Special purposes** (guide, section 19): packet diagram, railroad diagram (a syntax drawn from EBNF text), JSON & YAML diagram (paste the data and see them as cards), electrical circuit (27 parts, wires joined to their terminals), floor plan (rooms, walls, doors and windows, 22 pieces of furniture), rack diagram.
- **Editing**: add from the palette, drag to move (snaps to the grid), resize, connect by the rules, waypoints, rename in place, rubber-band selection, undo / redo, auto layout;
  copy / paste (also between documents), align and distribute, alignment guides;
  sequence / timing / communication diagrams are edited by meaning (what changes is the order of messages and the time, not coordinates); each diagram can be made read-only.
- **Connectors are items of their own**: their texts can be dragged, their ends pinned to a connection point or moved to another shape, their direction reversed; a line runs straight, at right angles, automatically round other shapes, or as a curve;
  where lines cross a line jump can be drawn (arc or gap); an association can have attributes and operations of its own (a UML association class) and becomes a class when converted to code.
- **Arranging**: groups (nested), layers (show / hide, lock, order, the layer in use), drawing order.
- **Find and replace**: finds names, members, notes, roles, guards — every text a person wrote; replaces one or all, undone in one step.
- **Custom shape library**: shapes that UML does not have (database, cloud, queue …) are defined in JSON; they can be made from selected shapes, edited as definitions, imported and exported as stencil files,
  and joined to anything with a plain connector. A document carries the definitions it uses.
- **Property forms**: members are edited in UML text syntax (`- id : UUID {readOnly}`, `+ add(item : T) : void`).
- **Storage**: the browser (localStorage, with automatic backup) or the SQLite backend (optimistic locking); open a `.uml.json`, save to a file and write straight back to it.
  A document that cannot be opened is explained and can be corrected on the spot; it affects neither the document you have open nor the start of the Studio.
- **Export**: JSON, PNG, copy the image to the clipboard, PDF (print), ZIP (the JSON and a PNG of every diagram); scale, extent, theme and paper are set under "Export options".
- **Code conversion**: a class diagram produces Java / C# / TypeScript / JavaScript skeletons; source code is imported as a class diagram (declarations only, no build environment needed);
  writing the diagram's changes back into existing source files changes only what differs and keeps method bodies, comments and annotations, with the differences shown first; what is not certain is listed instead of changed, and a file that changed after the preview is not overwritten.
  The parsers are hand-written; there are no third-party dependencies.
- **Import**: PlantUML (`.puml`), Mermaid (`.mmd`), diagram blocks in Markdown and SQL (`.sql`) become the corresponding diagrams
  (the 34 kinds of diagram Mermaid documents, such as `flowchart`, `gantt`, `pie`, `gitGraph`, `journey`, `quadrantChart`, `requirementDiagram`, `C4Context`, `sankey` and `architecture`;
  of PlantUML the UML diagrams, `@startgantt`, `@startwbs`, `@startmindmap`, `@startjson`, `@startyaml` and the C4 macros; the full table is in the guide, section 10); what cannot be read or does not fit is listed item by item,
  and of very large content only as much is imported as the limits allow, so the tab does not freeze.
  `npm run import:corpus -- <folder>` runs a whole folder without a browser (import, validate, lay out) and prints statistics.
- **Interface**: Traditional Chinese / English, light / dark theme.

What the Studio shows and allows is written in JSON definitions, not in code:

| Definition file | What it decides |
|---|---|
| `src/frontend/uml-studio.page.json` | Every control of the page and the command it triggers |
| `src/frontend/uml/notation/uml2-notation.json` | The legend of UML 2.0: the shape, line style and arrowheads of every element / relation |
| `src/frontend/uml/notation/er-notation.json` | The legend of the ER family (entity, relationship, crow's foot ends); merged with the UML legend when loaded, and it cannot redefine a UML entry |
| `src/frontend/uml/notation/legends.json` | The list of legend files: UML is the base, the others (`er`, `tree`, `logic`, `gantt`, `general`, `chart`, `business`, `grammar`, `story`, `facility`, `sysml`, `c4`, `architecture`, `bpmn`, `process`, `data`) are merged into one legend table in this order |
| `src/frontend/uml/model/diagram-rules.json` | What each diagram may contain, what may be connected to what, how a new element is placed, what is a container, the direction of auto layout; which notation family and functional category a diagram type belongs to |
| `src/frontend/uml/model/element-defaults.json` | The default name, size and properties of a new element |
| `src/frontend/studio/uml-element-forms.json` | The property form of every element / relation, and the two dialogs for export options and code options |
| `src/frontend/uml/code/code-languages.json` | The four languages of code conversion: keywords, type mapping, collections, placeholder bodies |
| `src/frontend/uml/sql/sql-dialects.json` | The SQL dialects an ER diagram can be written in: quoting of names, default types, whether a foreign key can be added afterwards; reserved words |
| `src/frontend/studio/code-sync.page.json` | The preview dialog of "write back to folder" |
| `src/frontend/studio/shape-library.page.json` | The shape library dialog |
| `src/frontend/studio/import-report.page.json` | The result dialog after importing PlantUML / Mermaid |
| `src/frontend/studio/document-refused.page.json` | The dialog "This document cannot be opened": the reason, and the text to correct |
| `src/frontend/stencils/basic.stencil.json` | The custom shapes the shape library starts with (each shape is a list of drawing steps) |

## Structure

```
Uml4Agent\
├── lib\                 where the scaffold is mounted (git-ignored): a junction while developing, a snapshot when published
│   ├── ui_components\   the component library (authoritative list: metadata\component-catalog.json)
│   ├── page-generator\  PageDefinition: static code generation and dynamic rendering
│   └── custom_components\ components defined in JSON (definitions + registry)
├── src\frontend\        the application (index.html / app.js / uml-studio.page.json / styles\)
│   ├── studio\          controller (commands), history (undo), storage (two kinds), form-codec + uml-element-forms.json (property forms), exporters, locale,
│   │                    code-options / code-io / code-views (settings, file access and displayed texts of the Code tab), code-sync.page.json (write-back preview dialog),
│   │                    document-check (checks a document before it is opened), safe-start (what is restored at start-up), document-views (contents of the lists), document-refused.page.json
│   ├── samples\         sample documents *.uml.json that show every symbol (shipped with the app, and the input of the tests)
│   ├── stencils\        the built-in custom shapes, basic.stencil.json
│   └── uml\             the diagram engine (pure modules):
│       ├── model\       schema, diagram-rules, element-defaults, validate, document, edit (the only way a document changes), find (find and replace), stencil (shape definitions)
│       ├── notation\    legends.json (the list of legend files), one *-notation.json per family or group of types, merge (into one table)
│       ├── layout\      measuring, edges (straight / right-angled / routed round shapes / curved), line jumps, the semantic layouts of sequence and timing diagrams, auto-layout (layers, trees, pools and lanes), names that keep clear
│       │   └── charts\  the diagrams whose content decides where things stand: one file per type (pie, xy, radar, sankey, treemap, matrix, venn, fishbone, git-graph, rack …), index is the register
│       ├── render\      RenderPlan, the Canvas painter, formatting and parsing of UML text, drawing and capturing custom shapes
│       ├── sql\         ER diagram ↔ SQL: parse-sql (reads DDL), sql-model (model → tables, inferring foreign key columns), emit-sql, to-er (merging into the model), sql-dialects.json
│       ├── import\      PlantUML / Mermaid / SQL import: plantuml, mermaid (text → neutral description; the readers of the other types are in mermaid-*.js, registered in mermaid-kinds), build (description → diagram, everything through edit.js), limits (how much is imported)
│       ├── code\        code conversion: code-languages.json, tokenizer, parse-clike (Java / C#), parse-script (TS / JS), spec, emit, to-uml, diff,
│       │                sync (the write-back plan) and its match / type-edit / modifiers / params-edit / placement / source-scan, folder (reading and writing a folder)
│       └── components\UmlDiagram\   the Canvas component (viewing + editor.js for editing)
├── backend\             .NET 10 Minimal API + BaseOrm + SQLite (stores documents and serves the frontend from the same origin)
├── scripts\             dev-link / dev / sync-lib / publish / verify-sealed (from the template) + check-samples / audit-project / static-server / sync-backend-lib / build-docs-html / add-kinds / import-corpus (this project)
├── docs\                user guide, plan, notation, the document on the scaffold mechanism
├── tests\               unit (node --test), browser (the system's Edge), backend (real HTTP), golden (RenderPlan JSON, PNG, generated source files), fixtures (source files for the tests)
└── dist\                what is published (git-ignored; made by publish.mjs)
```

## Quick start

[Open the studio](https://bricks4agent.japaneast.cloudapp.azure.com/uml4agent/) · [Download the offline ZIP](https://github.com/forself/Uml4Agent/releases/latest/download/Uml4Agent.zip) (both are built for a release; what is newer on `main` is in them from the next release on)

Extract the entire archive, then open `index.html` in Chrome or Edge. The browser edition includes Bricks4Agent components and all 61 samples. No Node.js installation is required to use it. The offline edition disables server access. Export JSON to keep backups. On narrow screens, swipe the palette and scroll below the canvas for properties.

For development, place Bricks4Agent next to this repository. The browser packages were tested with `94c0747a71fd6581c6784191b1cf6e8492003b56`. Run the following commands from the project root.

```powershell
npm ci                         # install testing and packaging tools
npm run dev:link               # link Bricks4Agent
npm run pack:browser           # build out/web, the offline ZIP and checksums
npm run test:packed            # exercise the web build and offline ZIP, measure shifts and verify exports
npm run dev                    # frontend only: http://127.0.0.1:8123 (documents are kept in the browser)
npm run backend:run            # backend + frontend on one origin: http://127.0.0.1:5080 (SQLite at backend\App_Data\uml4agent.db)

npm test                       # samples against the schema and the diagram rules + CSP / SVG / colour audit + node unit tests (with golden RenderPlan JSON)
npm run test:browser           # runs in the system's Edge: golden PNG comparison + editing flows with real mouse and keyboard (--update rebuilds the golden images)
npm run test:backend           # builds the backend and tests the API over real HTTP + SQLite
npm run test:all               # all of the above
npm run test:dist              # publishes dist\ and checks that it boots on its own

node scripts/publish.mjs       # publish: dist\ (snapshot + SNAPSHOT.json certificate + sealing check)
npm run backend:sync           # refresh the copy of backend\Data\BaseOrm.cs from the scaffold (--check only compares)
npm run docs:html              # rebuild README.html and docs\*.html from the Markdown (npm test checks they are in step)
```

Options of the browser test: `--headed` shows the browser, `--only <sample>` runs one diagram, `--edit-only` skips the golden images,
`--section "<block>"` runs the named editing blocks only (several separated by commas), `--dist` tests what was published.

Backend API: `GET /health`, `GET|POST /api/documents`, `GET|PUT|DELETE /api/documents/{id}` (PUT carries `version` for optimistic locking; a mismatch answers 409).
BaseOrm is a single-file copy by default (only the SQLite package is referenced); `dotnet build backend/Uml4AgentApi.csproj -p:UseBaseOrmProject=true` references the BaseOrm project of Bricks4Agent instead.
To have the backend serve what was published, set `Frontend:ProjectRoot` to the path of `dist`.

## Continuous integration (CI)

`.github/workflows/ci.yml` runs three jobs on every push to `main` and on every pull request:

| Job | What it does | Where |
|---|---|---|
| checks | `npm test`: samples, audit, whether the `.html` twins of the documents are in step, unit tests | Ubuntu, Node 22 |
| backend | `npm run test:backend`: builds the backend and tests the API over real HTTP and SQLite | Ubuntu, .NET 10 |
| browser | `npm run test:browser -- --edit-only`: the editing flows with real mouse and keyboard | Edge on Windows |

- `lib/` is not in the repository: a job that needs it checks Bricks4Agent out beside the project, points the environment variable `B4A_ROOT` at it and runs `node scripts/dev-link.mjs`.
  A fresh checkout on your own machine is set up the same way. The version of Bricks4Agent the tests use is `B4A_REF` in that file.
- The golden images (PNG) depend on the fonts of the machine that made them and differ on any other machine, so CI skips them with `--edit-only`; they are compared locally only.
- Text files have LF line ends in the repository and in every checkout (`.gitattributes`), so that generated files are the same on every system.

## Rules

1. Use `lib\ui_components` only, and import with **relative paths** (as many levels as the file is deep below the project root; root-absolute `/lib/` and `../Bricks4Agent/` are forbidden — the publish check refuses them).

2. A component that is missing is added to the Bricks4Agent repository (following its AGENT-UI-GUIDE.md); with the junction it is available at once. The `UmlDiagram` canvas component of this project lives in `src/frontend/uml/components/` for now, written to the Bricks4Agent contract, to be moved upstream later.

3. Styles use `var(--cl-*)` tokens only; every dynamic string goes through escapeHtml; no inline script or style (CSP); **everything visual is Canvas, SVG is not used** (`npm run audit` refuses it).

4. The entry point for using components is `AGENT-UI-GUIDE.md` of Bricks4Agent; the tool's interface must be a JSON ToolPageDefinition (`uml-studio.page.json`) rendered by `DynamicPageRenderer({ mode: 'tool' })`; property forms are JSON field definitions (`uml-element-forms.json`) rendered by `DynamicPageRenderer({ mode: 'form' })`; themes are customised with Theme Studio (`tools/theme-studio/`), whose `theme.custom.css` goes into this project and is loaded last.

5. Code conversion (`src/frontend/uml/code/`) reads and writes declarations only and brings in no compiler of any language; to support a new language, add a table to `code-languages.json` and the dialect to the parser and the generator.

6. Every change to a document goes through `src/frontend/uml/model/edit.js` (which enforces `diagram-rules.json`); to support a new element or relation, change the schema, the legend table, the rules table, the defaults table and the form definitions first (`node scripts/add-kinds.mjs <description file>` writes them in one go) — `npm test` checks that these tables agree.

7. `customized` in `scripts/mechanism.json` lists the template scripts this project has changed (`dev.mjs`, `verify-sealed.mjs`); they are not overwritten when the mechanism is upgraded.
