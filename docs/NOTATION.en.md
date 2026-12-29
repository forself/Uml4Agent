# UML 2.0 Notation Checklist (NOTATION)

English | [繁體中文](NOTATION.md)

Basis: OMG UML 2.0 Superstructure Specification, formal/05-07-04 (the Notation subsections and Annex A: Diagrams).
Machine-readable version: `src/frontend/uml/notation/uml2-notation.json`; the elements and relations each diagram allows: `src/frontend/uml/model/diagram-rules.json`.

Every item has an id, and the notation conformance tests (`tests/unit/layout-*.test.mjs`) refer to the items by id; the full-notation samples (`src/frontend/samples/*.uml.json`) cover most items of each diagram, and advanced notation has separate `*-advanced` samples.

Status column: `☐` not implemented, `☑` implemented and tested.

---

## Common (COM)

| # | Notation | Status |
|---|---|---|
| COM-01 | Frame: rectangle + pentagon heading at top left `<kind> <name>`; kind abbreviations `act`, `class`, `cmp`, `dep`, `pkg`, `sd`, `stm`, `uc` (Annex A) | ☑ |
| COM-02 | «stereotype» enclosed in guillemets U+00AB / U+00BB, placed above the name (elements) or at the middle of the line (relations) | ☑ |
| COM-03 | Note: rectangle with the top-right corner folded; the anchor line is dashed, no arrowhead | ☑ |
| COM-04 | Visibility symbols `+` public, `-` private, `#` protected, `~` package | ☑ |
| COM-05 | Multiplicity notation `1`, `0..1`, `*`, `1..*`, `n..m` | ☑ |
| COM-06 | Dashed line = dash `[6,4]`; solid-line lineWidth follows the document style; text font comes from the theme tokens | ☑ |
| COM-07 | Seven arrowhead styles: open (open arrow), filledTriangle (filled triangle), hollowTriangle (hollow triangle), hollowDiamond (hollow diamond), filledDiamond (filled diamond), cross (×), filledCircle (filled circle) | ☑ |
| COM-08 | Containers (subject boundary, package, swimlane, fragment, composite state) are drawn first, then nodes, then edges, with labels and notes last | ☑ |
| COM-09 | Another way to write keywords and members (document setting `style.textForm: "typed"`): `<<stereotype>>`, `- name` | ☑ |

## Class diagram (CLS)

| # | Notation | Status |
|---|---|---|
| CLS-01 | Class: rectangle with three compartments (name / attributes / operations); empty compartments can be collapsed; name bold and centred | ☑ |
| CLS-02 | Abstract class name in italics; abstract operations in italics | ☑ |
| CLS-03 | Attribute format `visibility name : type [multiplicity] = default {property}`; derived attributes prefixed with `/` | ☑ |
| CLS-04 | Operation format `visibility name(direction p : type = default, …) : returnType {property}` | ☑ |
| CLS-05 | Static members underlined | ☑ |
| CLS-06 | Interface: «interface» rectangle; or the circular ball notation (node view `variant: "alternate"`), in which case the realization is drawn as a solid-line lollipop | ☑ |
| CLS-07 | Enumeration: «enumeration» + literals compartment | ☑ |
| CLS-08 | Association: solid line; role names and multiplicities at the ends; open arrowhead at a navigable end; `×` at an end explicitly marked non-navigable | ☑ |
| CLS-09 | Aggregation: hollow diamond at the whole end; composition: filled diamond at the whole end | ☑ |
| CLS-10 | Generalization: solid line + hollow triangle pointing to the parent class | ☑ |
| CLS-11 | Realization: dashed line + hollow triangle pointing to the interface | ☑ |
| CLS-12 | Dependency: dashed line + open arrowhead; may carry a stereotype such as «use» | ☑ |
| CLS-13 | Association name at the middle of the line; a self-association loops around the element's top-right corner | ☑ |
| CLS-14 | Association class: a class attached by a dashed line to the midpoint of the association line (Tier 2). Two ways to write it: a separate class that the association points to with `associationClass`; or the association itself carries `attributes` / `operations` and the class box is generated from the association | ☑ |
| CLS-15 | Package: rectangle with a folder tab; «import» / «merge» as dashed lines with open arrowhead (Tier 2) | ☑ |
| CLS-16 | Template parameters: small dashed box at the class's top-right corner, listing the parameters | ☑ |
| CLS-17 | Qualifier: small box flush against the classifier's edge; the association line starts from the outer side of the box | ☑ |
| CLS-18 | N-ary association: diamond, connected by a solid line to each participating classifier; each end may show a role and a multiplicity; association name beside the diamond | ☑ |
| CLS-19 | Which way the name of an association is read (`nameDirection`): a small filled triangle beside the name that points along the line | ☑ |

## Use case diagram (UC)

| # | Notation | Status |
|---|---|---|
| UC-01 | Actor: stick figure, name below; alternative notation «actor» rectangle (node view `variant: "alternate"`) | ☑ |
| UC-02 | Use case: ellipse, name centred and may wrap; extension points listed in the lower half of the ellipse, below a dividing line | ☑ |
| UC-03 | Subject (system boundary): rectangle, name inside the top edge | ☑ |
| UC-04 | Association between actor and use case: solid line, no arrowhead | ☑ |
| UC-05 | «include»: dashed line with open arrowhead, from the base use case to the included use case | ☑ |
| UC-06 | «extend»: dashed line with open arrowhead, from the extending use case to the base use case; extension point and condition may be shown beside the line or in a note | ☑ |
| UC-07 | Generalization between actors and between use cases: solid line with hollow triangle | ☑ |
| UC-08 | Frame `uc` | ☑ |

## Sequence diagram (SD)

| # | Notation | Status |
|---|---|---|
| SD-01 | Lifeline: rectangle `name : Class` at the top + vertical dashed line; actor lifelines use a stick figure | ☑ |
| SD-02 | Execution specification: thin rectangle on the lifeline; may be nested and stacked (offset to the right) | ☑ |
| SD-03 | Synchronous message: solid line + filled triangle | ☑ |
| SD-04 | Asynchronous message: solid line + open arrowhead | ☑ |
| SD-05 | Reply message: dashed line + open arrowhead | ☑ |
| SD-06 | Create message: dashed line + open arrowhead, pointing to the head rectangle of the created lifeline (the head rectangle moves down to the height of the message) | ☑ |
| SD-07 | Destruction: `×` at the bottom end of the lifeline; the delete message is a solid line with filled triangle | ☑ |
| SD-08 | Lost message: small filled circle at the end; found message: small filled circle at the start | ☑ |
| SD-09 | Self message: polyline looping back to the same lifeline | ☑ |
| SD-10 | Combined fragment: rectangle + operator in a pentagon at top left; operands separated by dashed lines; guard `[cond]` at the top left of the operand | ☑ |
| SD-11 | Supported operators alt, opt, loop, par, break, critical, neg, assert, strict, seq, ignore, consider | ☑ |
| SD-12 | Interaction use: rectangle with a `ref` pentagon heading, covering several lifelines | ☑ |
| SD-13 | State invariant: rounded rectangle `{condition}` on the lifeline | ☑ |
| SD-14 | Messages are laid out top to bottom by `order`; frame `sd` | ☑ |
| SD-15 | Gate: one end of the message lies on the frame border (`sourceGate` / `targetGate`), without the lost / found dot | ☑ |
| SD-16 | Continuation: rounded label spanning the lifelines it covers; placed in sequence in the same way as messages; may be put inside an operand | ☑ |
| SD-17 | Coregion: a par on a single lifeline shown as a pair of square brackets (`isCoregion`) | ☑ |
| SD-18 | Time constraint `{t..t+3}` shown at the receiving end of the message; a duration constraint is a double-headed dimension line between two messages, plus the constraint text | ☑ |
| SD-19 | Nested combined fragments: the inner one is drawn inside the outer operand and inset; the outer one's operand separator comes after the inner one | ☑ |
| SD-20 | Execution specifications set by hand (`executions`: from which message to which) instead of those derived from the messages | ☑ |

## Activity diagram (ACT)

| # | Notation | Status |
|---|---|---|
| ACT-01 | Initial node: filled circle | ☑ |
| ACT-02 | Activity final: bull's-eye (filled circle with a ring around it) | ☑ |
| ACT-03 | Flow final: `×` in a circle | ☑ |
| ACT-04 | Action: rounded rectangle | ☑ |
| ACT-05 | Decision / merge: diamond; guard `[cond]` on a decision's outgoing edges | ☑ |
| ACT-06 | Fork / join: thick black horizontal or vertical bar | ☑ |
| ACT-07 | Object node: rectangle, may show a state `name [state]` | ☑ |
| ACT-08 | Send signal: convex pentagon; accept event: concave pentagon; time event: hourglass | ☑ |
| ACT-09 | Control flow / object flow: solid line with open arrowhead | ☑ |
| ACT-10 | Partition (swimlane): long vertical or horizontal rectangle, name at the head end; may be nested | ☑ |
| ACT-11 | Frame `act` | ☑ |
| ACT-12 | Pin: small square on the action's border, name beside it; object flows connect to pins | ☑ |
| ACT-13 | Expansion region: dashed rounded rectangle, with «parallel» / «iterative» / «stream» at top left; an expansion node is a row of small cells on the border | ☑ |
| ACT-14 | Call behaviour action: rake symbol at the bottom-right corner (`isCallBehavior`) | ☑ |
| ACT-15 | Interruptible region: dashed rounded rectangle; an interrupting edge (`isInterrupting`) is drawn as a lightning-bolt line | ☑ |
| ACT-16 | Nested partitions: a partition that has sub-partitions is drawn as a header band spanning its child swimlanes | ☑ |

## State machine diagram (STM)

| # | Notation | Status |
|---|---|---|
| STM-01 | State: rounded rectangle; name compartment + internal activities compartment (`entry /`, `exit /`, `do /`) and internal transitions | ☑ |
| STM-02 | Composite state: rounded rectangle containing one or more regions; regions separated by dashed lines; each region may have its own initial / final | ☑ |
| STM-03 | Submachine state: "spectacles" icon at the bottom-right corner | ☑ |
| STM-04 | Initial: filled circle; final: bull's-eye; terminate: `×` | ☑ |
| STM-05 | Choice: diamond; junction: small filled circle | ☑ |
| STM-06 | Shallow history `H`, deep history `H*` (text in a circle) | ☑ |
| STM-07 | Entry point: hollow circle on the composite state's border; exit point: `×` in a circle on the border | ☑ |
| STM-08 | Transition: solid line with open arrowhead, label `trigger [guard] / effect` (missing parts omitted) | ☑ |
| STM-09 | Frame `stm` | ☑ |

## Package diagram (PKG)

| # | Notation | Status |
|---|---|---|
| PKG-01 | Package: rectangle with a tab at top left; when the contents are not shown, the name is centred in the body (bold) and the tab is a small box | ☑ |
| PKG-02 | When members are shown, the name moves into the tab and the members are drawn in the body; «stereotype» above the name | ☑ |
| PKG-03 | «import» / «merge» / «access» / «use»: dashed line with open arrowhead, plus the keyword | ☑ |
| PKG-04 | Containment: solid line, with a cross in a circle ⊕ at the container end | ☑ |
| PKG-05 | Frame `pkg` | ☑ |

## Object diagram (OBJ)

| # | Notation | Status |
|---|---|---|
| OBJ-01 | Instance: rectangle; the name compartment is an underlined `name : Class`; an anonymous instance is written `:Class` | ☑ |
| OBJ-02 | Slot compartment: `name = value` | ☑ |
| OBJ-03 | Link: solid line, may carry a name and end roles | ☑ |

## Component diagram (CMP)

| # | Notation | Status |
|---|---|---|
| CMP-01 | Component: «component» rectangle, component icon at the top-right corner (a box with two small tabs) | ☑ |
| CMP-02 | Assembly connector: the socket semicircle on the required side clasps the ball on the provided side; interface name shown beside it | ☑ |
| CMP-03 | Unconnected interfaces are drawn on the component: a provided interface is a lollipop (ball) on the right side, a required interface is a socket on the left side | ☑ |
| CMP-04 | Artifact: «artifact» rectangle plus a document icon; a realization to an «interface» rectangle is a dashed line with hollow triangle | ☑ |
| CMP-05 | Delegation connector: solid line with open arrowhead, plus «delegate»; a port is a small square on the border | ☑ |
| CMP-06 | Frame `cmp` | ☑ |
| CMP-07 | Alternate notation (`variant: "alternate"`): only the icon in the top-right corner, without «component» | ☑ |

## Deployment diagram (DEP)

| # | Notation | Status |
|---|---|---|
| DEP-01 | Node: 3D box, name bold; keywords «device», «executionEnvironment» above the name | ☑ |
| DEP-02 | Nodes may be nested; artifacts are drawn inside the node they are deployed on | ☑ |
| DEP-03 | Communication path: solid line between nodes, may carry a name and multiplicities | ☑ |
| DEP-04 | «deploy» (artifact → node), «manifest» (artifact → component): dashed line with open arrowhead | ☑ |
| DEP-05 | Frame `dep` | ☑ |
| DEP-06 | Alternate notation of an artifact (`variant: "alternate"`): a rectangle with the name only | ☑ |

## Composite structure diagram (CST)

| # | Notation | Status |
|---|---|---|
| CST-01 | Structured classifier: internal structure compartment below the name header; a part is a rectangle `name : Type [multiplicity]` | ☑ |
| CST-02 | Port: small square on the classifier's border, name beside it | ☑ |
| CST-03 | Connector: solid line between parts, may carry a name; delegation is an open arrowhead plus «delegate» | ☑ |
| CST-04 | Collaboration: dashed ellipse, name at the top separated by a dashed line, with the roles inside | ☑ |

## Communication diagram (COM-D)

| # | Notation | Status |
|---|---|---|
| COM-D-01 | Lifelines are freely placed rectangles `name : Class` (no time axis); actors use a stick figure | ☑ |
| COM-D-02 | Link: solid line between lifelines | ☑ |
| COM-D-03 | Messages are labelled along the link as `sequence number: message`, each with a small arrow showing its direction, drawn by the kind of message (synchronous: filled triangle, asynchronous: open arrow, reply: dashed with an open arrow); sequence numbers use decimal points for nesting (1.1.2) | ☑ |
| COM-D-04 | Frame `sd` | ☑ |

## Interaction overview diagram (IOD)

| # | Notation | Status |
|---|---|---|
| IOD-01 | Interaction use: frame with a `ref` pentagon tab, name centred | ☑ |
| IOD-02 | Inline interaction: frame with an `sd` tab (node view `variant: "alternate"`) | ☑ |
| IOD-03 | Control nodes and flows are taken over from the activity diagram: initial, decision / merge, fork / join, activity final, control flow and guards | ☑ |
| IOD-04 | Frame `sd` | ☑ |

## Timing diagram (TIM)

| # | Notation | Status |
|---|---|---|
| TIM-01 | Each lifeline is a horizontal band, with its name and possible states listed on the left | ☑ |
| TIM-02 | State timeline: stepped line, turning vertically at each state change; event name shown beside the turn | ☑ |
| TIM-03 | Time axis at the bottom, with ticks and unit marked according to `timeAxis.step` | ☑ |
| TIM-04 | Message: arrow connecting two state lines at the moment it occurs | ☑ |
| TIM-05 | Frame `sd` | ☑ |
| TIM-06 | Value lifeline (general value lifeline, `display: "value"`): a single band whose two border lines cross at each change, with the value written between crossings | ☑ |
| TIM-07 | Duration constraint: double-headed dimension line above the constrained interval, plus the constraint text | ☑ |

## Outside UML: custom shapes and plain connectors

These two are not UML 2.0 notation; they are annotation-like items added so that pictures UML does not have (database, cloud, queue…) can be put on a diagram, and so they are not in the checklist above.

| Item | How it is drawn | Boundary with UML |
|---|---|---|
| Custom shape (`shape`) | Drawn from the definition in the document's `shapes` (a list of drawing steps), scaled to the node size | Can be placed on every diagram type; takes no part in code conversion |
| Plain connector (`connector`) | Solid / dashed / dotted line, arrowheads at both ends freely chosen | **At least one end must be a custom shape**; between UML elements only UML relations may be used. Not offered in sequence and timing diagrams |

UML relations cannot have their line style or arrowheads chosen freely (the validator rejects it); how they are drawn is determined solely by the legend table `uml2-notation.json`.

## ER family: entity-relationship diagram (crow's foot notation)

Not part of UML 2.0, and not counted among the UML items above. The machine-readable version is a separate file, `src/frontend/uml/notation/er-notation.json`
(merged with the UML legend table at load time; it cannot overwrite UML entries); the tests are in `tests/unit/er.test.mjs`.

| Id | Notation | Status |
|---|---|---|
| ER-01 | Entity: box, name at the top (bold, centred), one row per attribute below | ☑ |
| ER-02 | Attribute rows are aligned in three columns: the key the attribute belongs to (PK / FK / UK), name, type; unused columns take up no space | ☑ |
| ER-03 | The name of a primary key attribute is bold | ☑ |
| ER-04 | Weak entity (identified through another entity): rounded box | ☑ |
| ER-05 | Relationship: line between two entities, with the relationship name on the line; may connect back to the same entity | ☑ |
| ER-06 | Cardinality at a relationship end: exactly one (two short bars), zero or one (circle plus bar), one or many (bar plus crow's foot), zero or many (circle plus crow's foot) | ☑ |
| ER-07 | Identifying relationships are solid lines, non-identifying relationships are dashed lines | ☑ |
| ER-08 | Relationships connect only entities; UML relations do not appear in ER diagrams, and entities do not appear in UML diagrams | ☑ |
| ER-09 | Required (NOT NULL) attributes are marked `NN` in the last column; a primary key is required anyway and is not marked separately | ☑ |
| ER-10 | An attribute's default value follows the type: `date = CURRENT_DATE` | ☑ |

Another way of drawing the same model — **Chen notation** (diagram type `erChen`; legend under `diagrams.erChen` in the same file; tests in `tests/unit/chen.test.mjs`):

| Id | Notation | Status |
|---|---|---|
| CH-01 | Entity: box with the name inside | ☑ |
| CH-02 | Weak entity: double box | ☑ |
| CH-03 | Attribute: ellipse, connected to the entity by a line | ☑ |
| CH-04 | Key attribute: name underlined; the partial key of a weak entity has a dashed underline | ☑ |
| CH-05 | Derived attribute: dashed ellipse | ☑ |
| CH-06 | Multivalued attribute: double ellipse | ☑ |
| CH-07 | Relationship: diamond at the middle of the line, with the name inside | ☑ |
| CH-08 | Identifying relationship (connected to a weak entity): double diamond | ☑ |
| CH-09 | Cardinality ratio: `1` / `N` marked at the two ends, `M` / `N` for many-to-many | ☑ |
| CH-10 | Total participation: double line between the entity and the diamond; partial participation is a single line | ☑ |

Not implemented: composite attributes (an attribute divided further into sub-attributes), attributes of a relationship itself, relationships of degree three or higher, (min,max) notation, specialization / generalization (EER), IDEF1X end symbols.

## BPMN family: business process diagram

Not part of UML 2.0. Shapes and lines follow the process and collaboration diagrams of BPMN 2.0 (OMG formal/2011-01-03); choreography and conversation diagrams are not here.
The machine-readable version is `src/frontend/uml/notation/bpmn-notation.json`; the tests are in `tests/unit/bpmn.test.mjs`.

| Id | Notation | Status |
|---|---|---|
| BP-01 | Pool, lane: a long frame, the name written upwards in a band on the left (upright ones: on top); lanes lie against each other; a pool with nothing in it is an empty frame | ☑ |
| BP-02 | Event: a circle, thin for a start, double for an intermediate, thick for an end; dashed when it does not interrupt; the name outside | ☑ |
| BP-03 | Trigger: the mark in the circle (message, timer, error, escalation, cancel, compensation, conditional, link, signal, terminate, multiple, parallel multiple), outlined when catching, filled when throwing or ending | ☑ |
| BP-04 | Boundary event: an intermediate (catching) event across the border of a task or sub-process | ☑ |
| BP-05 | Task: a rounded box with the mark of its kind at the top left (user, service, send, receive, manual, script, business rule); a call activity has a thick border | ☑ |
| BP-06 | Marks at the bottom of a task: loop, several instances (upright bars in parallel, level bars in sequence), compensation, collapsed sub-process (⊞); an expanded sub-process is a rounded frame around its steps | ☑ |
| BP-07 | Gateway: a diamond, exclusive ×, inclusive ○, parallel +, complex ∗, event-based a pentagon in a double circle; the name outside | ☑ |
| BP-08 | Data object: a sheet with a folded corner, an outlined arrow for input, a filled one for output, three bars for a collection; data store: a cylinder; text annotation: an open bracket on the left; group: a dash-dotted rounded frame | ☑ |
| BP-09 | Sequence flow: a solid line with a filled arrowhead; a small diamond at the start when conditional, a slash when default | ☑ |
| BP-10 | Message flow: a dashed line, a small circle at the start, an open triangle at the end; association: a dotted line, with an open arrowhead when it has a direction | ☑ |

## SysML family: requirement diagram

Not part of UML 2.0. The machine-readable version is `src/frontend/uml/notation/sysml-notation.json`; the tests are in `tests/unit/architecture.test.mjs`.

It follows the requirement diagram of OMG SysML 1.x; the kinds of requirement, the risk and the way to verify it are non-normative extensions of that standard. Not drawn: relationships in callouts, compartments that list relationships, tables of requirements. The other diagrams of SysML are not here.

| Id | Notation | Status |
|---|---|---|
| RQ-01 | Requirement: a box with the keyword (its kind) and the name (bold) on top; under a line, left-aligned, `Id = "…"`, `Text = "…"`, `Risk = …`, `Verification = …`, only those that are filled in | ☑ |
| RQ-02 | Element: a box whose keyword is the type of the element («element» without one), the name, and under a line `Doc = …` | ☑ |
| RQ-03 | Containment: a solid line with ⊕ at the containing end; the lines of one requirement share a bar | ☑ |
| RQ-04 | The other relationships: a dashed line with an open arrowhead and the keyword «deriveReqt», «satisfy», «verify», «refine», «trace» or «copy»; the arrowhead is at the original (the satisfied) requirement | ☑ |

## C4 family: C4 diagram

Not part of UML 2.0. The machine-readable version is `src/frontend/uml/notation/c4-notation.json`; the tests are in `tests/unit/architecture.test.mjs`.

The C4 model says what is written, not how it looks; the C4 mark means that boxes and relationships are filled in as the C4 model asks, while the shapes and colours are choices of this program.

| Id | Notation | Status |
|---|---|---|
| C4-01 | Person: a rounded box with a round head on its upper edge; software system, container, component: a box, or a cylinder (database) or a cylinder on its side (queue) | ☑ |
| C4-02 | The texts of a box: the name (bold), `[kind: technology]` (small), the description; the colour goes by the kind, grey when it is external | ☑ |
| C4-03 | Boundary: a dashed box; deployment node: a solid box; at the upper left the name and in a second line `[what it bounds]` or `[technology]` | ☑ |
| C4-04 | Relationship: a solid line with a filled arrowhead, at both ends when it goes both ways; `[technology]` in the line below the text, which wraps when it is long | ☑ |

## Diagrams outside the standard families

These diagram types have no formal notation standard and follow common practice. The machine-readable version is one legend file each (`src/frontend/uml/notation/legends.json` lists them all).

| Id | Diagram type | Notation | Status |
|---|---|---|---|
| TR-01 | Hierarchy chart | Item: rounded box; parent of: orthogonal line, the children of one parent share a horizontal bar, no arrowhead | ☑ |
| TR-02 | Organisation chart | Position: box containing name (bold), job title, unit; a vacancy is a dashed box; a dotted-line report is a dashed line | ☑ |
| LG-01 | Logic circuit | AND: flat back, round front; OR: curved back, pointed front; XOR: OR plus an extra back arc; NOT / buffer: triangle | ☑ |
| LG-02 | Logic circuit | Inverted output (NOT, NAND, NOR, XNOR): small circle at the output | ☑ |
| LG-03 | Logic circuit | Flip-flop / function block: box, pin names inside; small triangle at a clock pin; overline on the name of an inverted pin | ☑ |
| LG-04 | Logic circuit | Wire: orthogonal line from pin to pin; a dot where one output branches, no dot where wires cross without connecting | ☑ |
| GT-01 | Gantt chart | Two-tier header (month / day, month / week, year / month); weekends shaded; the status date is a dashed line | ☑ |
| GT-02 | Gantt chart | Task: bar, completed part filled; summary task: bracket; milestone: diamond | ☑ |
| GT-03 | Gantt chart | Precedes: orthogonal arrow from the predecessor's finish (or start) to the successor's start (or finish) (FS / SS / FF / SF) | ☑ |
| FL-01 | Flowchart | Process: rectangle; decision: diamond; start / end: bar with semicircular ends; data: parallelogram; document: wavy bottom edge; subprocess: rectangle with a vertical line at each side | ☑ |
| FL-02 | Flowchart | Database: cylinder; connector: circle; preparation: hexagon; manual input: slanted top edge; manual operation: trapezium wider at the top than at the bottom | ☑ |
| FL-03 | Flowchart | Flow: line with a filled arrowhead, text written on the line; line style and the arrowheads at both ends can be chosen freely | ☑ |
| FL-04 | Flowchart | Lane: long box with a title band, lanes adjacent to one another; boundary: dashed box, name inside the top edge | ☑ |
| BK-01 | Block diagram | Block: rectangle, rounded rectangle, ellipse, diamond, triangle, hexagon, cylinder, cloud, arrows in the four directions; connected with plain connectors | ☑ |
| MM-01 | Mind map | Topic: rounded box; branch: curve, spreading from the central topic to the left and right sides, no arrowhead | ☑ |
| TL-01 | Timeline | Period: column with a title band, left to right; event: rounded card inside the column, top to bottom | ☑ |
| KB-01 | Kanban board | Column: a column with a title band; card: name (bold), ticket, assignee (italic), priority | ☑ |
| NW-01 | Network diagram | Network device: picture, name below (a cloud's name is inside it); network link: line without arrowheads, may be dashed; boundary: dashed box | ☑ |
| PI-01 | Pie chart | Slice: clockwise from the top, as large as its share; the share in the slice, the name outside; the middle may be open (donut) | ☑ |
| SL-01 | SDL diagram | Start: a bar with semicircular ends; state: a bar with bulging sides; stop: a cross; connector: a circle | ☑ |
| SL-02 | SDL diagram | Input: a rectangle with a notch on the right; output: a rectangle with a point on the right; save: a parallelogram | ☑ |
| SL-03 | SDL diagram | Task: a rectangle; decision: a diamond; create request: a rectangle with a line along its top and its bottom | ☑ |
| SL-04 | SDL diagram | Procedure call: a rectangle with a line at each side; procedure start: a bar with a line at each side; procedure return: a cross in a circle | ☑ |
| AU-01 | Audit diagram | Tagged process, tagged document: a rectangle and a document with a black corner at the top right; multiple documents: three in a stack | ☑ |
| AU-02 | Audit diagram | Manual file: a triangle on its tip with a line near the tip; merge file: a triangle on its tip; extract file: a triangle; sort: a diamond with a line through its middle | ☑ |
| AU-03 | Audit diagram | Clerical operation: a trapezium narrower at the top; transaction file: a rectangle with its top left corner cut; keying: both sides curved inwards; display: pointed on the left, round on the right | ☑ |
| AU-04 | Audit diagram | Tape: a circle with a line to the right at its foot; disk storage: a cylinder on its side; check: a tick. The other steps, flow, lanes and boundaries as in a flowchart | ☑ |
| AR-01 | Cloud architecture | Service: sixteen icons drawn for this program, the name below; lines end at the icon itself | ☑ |
| AR-02 | Cloud architecture | Junction: a small filled dot; boundary: a dashed box with its name inside the upper edge | ☑ |
| AR-03 | Cloud architecture | Link: a right-angled line, without arrowheads at first; line style and arrowheads are free to choose | ☑ |
| FP-01 | Floor plan | Room: a rectangle whose outline is its walls (thick solid line), the name (bold) and the area inside; wall: a solid bar | ☑ |
| FP-02 | Floor plan | Door: a gap in the wall, the leaf and a quarter circle (two of each for a double door); sliding door: two leaves, one behind the other; window: a narrow frame in the gap with a line along its middle; passage: two dashed lines | ☑ |
| FP-03 | Floor plan | Furniture: a simple plan view with the name below | ☑ |
| EC-01 | Electrical circuit | Part: a symbol of its own, the ends of its leads are its terminals; the name and the value stand on a side without a lead and stay upright when the part is turned | ☑ |
| EC-02 | Electrical circuit | Wire: a right-angled line from terminal to terminal, no arrowhead; a dot where wires are joined (a junction, or the point where the wires of one terminal part), none where they only cross | ☑ |
| RK-01 | Rack diagram | Rack: an upright frame, the name on top, the units on the left counted from the bottom | ☑ |
| RK-02 | Rack diagram | Device: a panel as high as the units it takes; its colour and the small sign on the right show its type; a dashed outline when it cannot stand where it says | ☑ |
| UJ-01 | User journey | Section: heading over its tasks, which share its colour; task: box, grey when it stands in no section | ☑ |
| UJ-02 | User journey | Score: a face on one of five faint lines, the higher the better, with a look that changes with the score; one line joins them in order | ☑ |
| UJ-03 | User journey | Actors: a row of dots for each below the chart, the name on the left; one colour each, in the order they first appear | ☑ |
| GG-01 | Git graph | Branch: a lane, the name in a box at its start; commit: a place of its own in time, those of one branch joined by a line in its colour | ☑ |
| GG-02 | Git graph | Marks of a commit: normal a dot, reverse crossed out, highlight a square, cherry-pick a pair of cherries; tag: a small box | ☑ |
| GG-03 | Git graph | Branching off and merging: a line with rounded corners; a merge has a double ring; from what is cherry-picked the line is dashed; left to right or top to bottom | ☑ |
| PK-01 | Packet diagram | Field: box as wide as it has bits, above it the numbers of the first and the last bit (from 0), a gap between fields | ☑ |
| PK-02 | Packet diagram | A field over several rows: the cut edges are dashed, the name is in the largest piece, in the others in faint italics; the middle of a very long one is left out with ⋮ | ☑ |
| EM-01 | Event model | Step: rounded box in a column of its own, its kind above the name, example data below; a colour for each of the five kinds | ☑ |
| EM-02 | Event model | Lanes: UI / automation, commands / read models, events (one for each stream), names on the left; flow: filled arrowhead, runs between the lanes | ☑ |
| CY-01 | Cycle | Stage: rounded boxes of one size on a circle, clockwise from the top; name (bold), text; an arrow along the circle from each to the next | ☑ |
| PS-01 | Process steps | Stage: chevron, the first with a straight back; name inside, text below; continued in further rows when too long | ☑ |
| PY-01 | Pyramid | Stage: layers of equal height, the first at the top; may stand on its tip; name in the layer or to the right at the end of a line | ☑ |
| FU-01 | Funnel | Stage: trapezium, its upper edge proportional to the value; name, value and (optional) share of the first stage in % | ☑ |
| VN-01 | Venn diagram | Set: translucent disc, two side by side, three and more on a ring; areas to scale when every set has a size | ☑ |
| VN-02 | Venn diagram | Overlap: text in the middle of the area that belongs to exactly those sets; where there is no such area, or no room, beside the discs at the end of a line | ☑ |
| FB-01 | Cause-and-effect diagram | Effect: the head at the right end of a spine with an arrowhead; category: box at the end of a slanted bone, alternating above and below | ☑ |
| FB-02 | Cause-and-effect diagram | Cause: level bone with the text on it; further levels in smaller type on twigs parallel to the slanted bone | ☑ |
| MX-01 | Matrix | Cell: a light area under an outline of the same colour, a bold heading at the top left; cells fill the grid row by row, those of a row are equally high. Point: a line below the heading with a small dot before it. Titles of the columns and rows (optional): bold, above and left of the cells | ☑ |
| QD-01 | Quadrant chart | A square in four fields, their names (bold) at the upper edge of each, or at the lower one when something is in the way; each axis has a name at either end | ☑ |
| QD-02 | Quadrant chart | Point: a filled dot with its name beside it; with a value a bubble whose area goes by the value, the larger ones behind; where points crowd, thin lines lead to the names | ☑ |
| WD-01 | Wardley map | Axes "Visibility" (up) and "Evolution" (right) with arrowheads; four phases of equal width, separated by dashed lines, their names below the axis | ☑ |
| WD-02 | Wardley map | Component: a circle with its name beside it; anchor: its name in bold, nothing else; build / buy / outsource: a ring around the circle, each stronger than the one before | ☑ |
| WD-03 | Wardley map | Need: a straight line without arrowheads; flow: a filled arrowhead; inertia: a short thick bar; evolution: a dashed arrow in the accent colour that ends in an open circle. The marks that are used are explained below the map | ☑ |
| CF-01 | Cynefin framework | Complex top left, Complicated top right, Chaotic bottom left, Clear bottom right, Confusion in the middle; curved borders; the way to act below each name | ☑ |
| CF-02 | Cynefin framework | Situation: a rounded card; move: a dashed line with an open arrowhead, its text on the line, around the other cards | ☑ |
| RR-01 | Railroad diagram | Rule: a name in bold and below it a track with two short strokes at either end; literal text: a rounded box; another rule: a square box; said in words: a hexagon, in italics; an exception: written out in italics in a box | ☑ |
| RR-02 | Railroad diagram | Choice: branches below each other; may be left out: a way over it; repetition: a way back under it with an arrowhead; a track that gets too long goes on in the next row | ☑ |
| RR-03 | Railroad diagram | A definition that cannot be read: its text in a dashed box, the place where reading ended underlined in red and named | ☑ |
| XY-01 | Bar and line chart | Bars: from the zero line, round at the end; the series of a category side by side or on each other, 2 px apart | ☑ |
| XY-02 | Bar and line chart | Line: 2 px, with a dot at every value; broken where there is none | ☑ |
| XY-03 | Bar and line chart | Area: a light wash between the zero line and the line; can be stacked | ☑ |
| XY-04 | Bar and line chart | Ticks at round numbers with hairlines, the zero line darker; a legend for two series or more, the name of a single one at the value axis | ☑ |
| RD-01 | Radar chart | Axes: the first points up, then clockwise; rings as circles or polygons, their numbers beside the first axis | ☑ |
| RD-02 | Radar chart | Series: closed line, dots, light wash; open where there is no value | ☑ |
| SK-01 | Sankey diagram | Node: bar as high as what comes in or what goes out, the larger of the two; name beside it, with the total if wanted | ☑ |
| SK-02 | Sankey diagram | Flow: ribbon as thick as its amount, a light wash of the colour of its source, the amount written on it; back to an earlier node below everything | ☑ |
| TM-01 | Tree map | Item that holds nothing: rectangle as large as its value, name and value at the top left | ☑ |
| TM-02 | Tree map | Item that holds others: frame with a heading, the name (bold) on the left, the sum on the right | ☑ |
| JY-01 | JSON & YAML diagram | A map or a list: a card with a row for every key, the keys in a light column on the left; the items of a list have their number (from 0). A map or a list within it: a dot at the right end of the row and a line to a card further right | ☑ |
| JY-02 | JSON & YAML diagram | Empty and folded: `{ }`, `[ ]`, `{ 3 }`, `[ 5 ]` in italics; a text that would be something else without its quotes keeps them | ☑ |
| JY-03 | JSON & YAML diagram | Content that cannot be read: its text in a dashed box, the place where reading ended underlined in red and named | ☑ |

There is no formal standard for the pie chart; where the shares and the names stand is a choice of this program.
There is no formal standard for bar and line charts, radar charts, Sankey diagrams and tree maps to be compared with; they are drawn the way spreadsheets and presentations commonly do.
There is no formal standard for matrices, quadrant charts, Wardley maps, the Cynefin framework and railroad diagrams. The Wardley map and the Cynefin framework follow the usual pictures; they have not been compared with a source item by item.
There is no formal standard for the JSON & YAML diagram; the look of the cards is a choice of this program.
There is no formal standard for cycles, process steps, pyramids, funnels, Venn and cause-and-effect diagrams to be compared with; they are drawn the way presentations and texts on quality management commonly do.
The circuit symbols are the common ones (in the style of IEC 60617 where two are in use, such as the resistor); they have not been checked against the standard and no conformance is claimed. Floor plans and rack diagrams have no formal notation standard. The drawings are in `facility-notation.json`.
SDL and audit diagrams use the common symbols (legend `process-notation.json`); they have not been compared with a standard item by item.
There is no standard for the cloud architecture diagram; the icons stand for a role and are not the icon set of any vendor.

The logic gates here use the common "distinctive shape" style; no conformance to the IEEE / IEC symbol standards is claimed (that would need an item-by-item comparison, which has not been done).
The flowchart symbols are the common ones described in ISO 5807; again there has been no item-by-item comparison and conformance is not claimed; the network device icons are simple drawings of our own.
How flowchart steps, blocks and network devices are drawn is written in `drawings` in `general-notation.json` (one per kind).

## Not yet implemented

| Notation | Remarks |
|---|---|
| Activity diagram exception handlers, data store nodes, stream / exception parameter markers | The schema has no corresponding fields yet |
| Sequence diagram time observations, general constraints other than state invariants, execution specification annotations other than creation / destruction | As above |
| Two-dimensional partitions crossing horizontally and vertically (swimlane grid) | Only nesting in a single direction is supported |
| Nested ports and behaviour port markers for component / composite structure | Only ordinary ports |
