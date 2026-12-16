# UML 2.0 Notation Checklist (NOTATION)

English | [繁體中文](NOTATION.md)

Basis: OMG UML 2.0 Superstructure Specification, formal/05-07-04 (the Notation subsections and Annex A: Diagrams).
Machine-readable version: `src/frontend/uml/notation/uml2-notation.json`; the elements and relations each diagram allows: `src/frontend/uml/model/diagram-rules.json`.

Every item has an id, and the notation conformance tests (`tests/unit/layout-*.test.mjs`) refer to the items by id; the full-notation samples (`src/frontend/samples/*.uml.json`) cover every item of each diagram, and advanced notation has separate `*-advanced` samples.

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

## Deployment diagram (DEP)

| # | Notation | Status |
|---|---|---|
| DEP-01 | Node: 3D box, name bold; keywords «device», «executionEnvironment» above the name | ☑ |
| DEP-02 | Nodes may be nested; artifacts are drawn inside the node they are deployed on | ☑ |
| DEP-03 | Communication path: solid line between nodes, may carry a name and multiplicities | ☑ |
| DEP-04 | «deploy» (artifact → node), «manifest» (artifact → component): dashed line with open arrowhead | ☑ |
| DEP-05 | Frame `dep` | ☑ |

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
| COM-D-03 | Messages are labelled along the link as `sequence number: message`, each with a small arrow showing its direction; sequence numbers use decimal points for nesting (1.1.2) | ☑ |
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
