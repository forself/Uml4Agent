# Uml4Agent User Guide

English | [繁體中文](GUIDE.md)

Uml4Agent is a diagramming tool with UML 2.0 at its core (built on Bricks4Agent). **A diagram is drawn from JSON, and it is saved as JSON** — every shape you see on the screen corresponds to an element or a relation
in the document (`*.uml.json`); there is nothing that "exists only on the screen".

- Start: `npm run dev` (frontend only, `http://127.0.0.1:8123`) or `npm run backend:run` (frontend + SQLite backend, `http://127.0.0.1:5080`)
- The 13 UML 2.0 diagrams are supported: class, object, package, component, composite structure, deployment, use case, activity, state machine, sequence, communication, interaction overview, timing
- Diagrams beside UML: ER diagram, hierarchy chart, organisation chart, logic circuit, Gantt chart (sections 13 and 14); flowchart, block diagram, mind map, timeline, kanban board, network diagram (section 15);
  charts of numbers (section 16); business diagrams (section 17); BPMN, SDL, requirement, C4, cloud architecture and other diagrams of processes and systems (section 18); packet, railroad, JSON & YAML, electrical circuit, floor plan and rack diagrams (section 19)
- Notation reference table: [NOTATION.en.md](NOTATION.en.md); architecture and JSON format: [PLAN.md](PLAN.md) (in Chinese)

## 1. The screen

| Area | Contents |
|---|---|
| Toolbar, first row | Document name (● = there are unsaved changes), New, Open file, import PlantUML / Mermaid files (see section 10), Save, Save to file, Samples, switch diagram, Add diagram, Delete diagram, Language |
| Toolbar, second row | Undo / Redo / Delete, Copy / Paste, Arrange (align, distribute, drawing order, group, reverse and reset connectors), Auto layout, Fit, zoom, Grid / Snap / Frame / Dark, export (JSON, PNG, Copy image, PDF, ZIP), Export options, status bar |
| Palette on the left | The elements and relations this diagram type **may contain** (decided by `diagram-rules.json`; another diagram type has different entries), and also **Custom shapes** and "Shape library…" (see section 9) |
| Canvas in the middle | The diagram itself (Canvas) |
| Tabs on the right | **Props** (the form of the selected item), **Outline** (the tree of diagrams / elements / relations), **Layers**, **Find** (find and replace), **JSON** (the document, directly editable), **Code** (conversion to and from Java / C# / TypeScript / JavaScript, see section 8), **Issues** (validation results), **Docs** (saved documents) |

## 2. Working on the canvas

| Action | How |
|---|---|
| Select | Click; `Shift` / `Ctrl` + click = add to / remove from the selection; `Shift` + drag on an empty area = rubber-band selection; `Ctrl+A` selects everything; `Esc` clears the selection |
| Move | Drag (snaps to the grid); arrow keys = move one grid step, `Shift` + arrow keys = 1 px. With several selected, dragging one of them moves them together; clicking without dragging selects only that one |
| Copy / paste | `Ctrl+C`, `Ctrl+X`, `Ctrl+V`, or "Copy" and "Paste" on the toolbar; `Ctrl+D` = duplicate in place |
| Align / distribute | Select two or more shapes and choose Align left / centre / right / top / middle / bottom under "Arrange…" on the toolbar; three or more can be distributed evenly |
| Group | `Ctrl+G` groups, `Ctrl+Shift+G` ungroups; one click selects the whole group, a second click selects one of its shapes |
| Drawing order | `Ctrl+]` / `Ctrl+[` bring forward / send backward one step; with `Shift`, bring to the front / send to the back; or the "Arrange…" menu |
| Find and replace | `Ctrl+F` (or the "Find" tab on the right) |
| Resize | Select a single node and drag one of the 8 handles (it never gets smaller than its contents need) |
| Rename | Double-click (or select and press `Enter` / `F2`) to edit in place; `Enter` confirms, `Esc` discards. A note is confirmed with `Ctrl+Enter` |
| Delete | `Delete` / `Backspace`, or "Delete" on the toolbar. Connected relations, messages and note anchors are deleted with it |
| Pan | Drag an empty area, drag with the middle mouse button held down, or drag with `Space` held down |
| Zoom | Mouse wheel (centred on the pointer); `−` / `+` / Fit on the toolbar |
| Undo / redo | `Ctrl+Z` / `Ctrl+Y` (or `Ctrl+Shift+Z`), up to 100 steps |
| Save | `Ctrl+S` |

### Adding elements

1. Click a kind of element in the palette (the pointer becomes a crosshair).
2. Click on the canvas; the element is placed there and named automatically (Class1, Class2…).
3. After placing, the tool goes back to "Select"; turn on "Keep tool armed" at the top of the palette to place the same kind again and again.

Elements placed inside a container (package, subject, partition, node, composite state…) become its members: they move when the container moves; dragging one out releases it.

### Connecting

1. Click a kind of relation under "Relations" in the palette.
2. **Drag** from the source element to the target element. While dragging, a green outline on the target means it is allowed, a red one means the rules do not allow it (for example, the target of a "Realization" must be an interface).
3. A connection that breaks the rules is not created; the reason is explained at the bottom of the screen.

With a line selected: drag the hollow circle at the midpoint of a segment = add a waypoint; drag a filled circle = move the waypoint; double-click a filled circle = remove it.

### Copy, paste, align

- **Copy** takes the selected shapes, the members inside containers, and the relations whose two ends are both copied (including the roles and multiplicities on the relation and its own members). Selecting only a line copies nothing.
- **Paste** places the copy two grid steps to the lower right of the original position; pasting again moves one more step outwards. What is pasted are new elements (new ids) with the same names.
- The clipboard is kept in this browser, so you can paste into another document or another tab. Pasting into another diagram type pastes only what that diagram type can contain.
- The positions of the items of sequence and timing diagrams are decided by their meaning; they cannot be copied.
- **Align** goes by the outlines of the selected shapes (left = aligned to the leftmost edge); **distribute** keeps the two outermost shapes where they are and makes the gaps in between equal.
  When a container and its members are selected together, the members go with the container and are not aligned on their own.
- **Alignment guides**: while dragging, a red line appears when an edge or centre line of the shape lines up with another shape. With "Snap" on, the grid decides where the shape lands and the red line is only a hint;
  with "Snap" off, the shape moves freely and is pulled to the edge or centre line of another shape when it comes close (about 6 px).

### Connectors are items of their own

Every connector can be selected on its own, has a property form of its own, and can be adjusted on its own:

| To do | How |
|---|---|
| Select | Click the line, any text on the line, or the association's own class box |
| Move a text | Drag the name, role, multiplicity or stereotype on the line directly |
| Pin a connection point | Select the line and drag the diamond handle at an end along the edge of the shape; double-click the diamond = hand it back to the system to decide automatically |
| Connect to another shape | Drag the diamond at an end onto another shape and release. A green outline on the target means the rules allow it, a red one that they do not |
| Line routing | The property "Line routing": Straight, Orthogonal, **Automatic** (orthogonal, and round the shapes in the way; the path is found again when shapes move), or **Curved** (see "Curves and line jumps") |
| Appearance | The properties "Line colour" and "Line width"; the connection side at the source / target can also be chosen in the properties |
| Reverse the direction | "Arrange…" on the toolbar → "Reverse connector" (the roles and multiplicities of the two ends are swapped as well; a direction the rules do not allow is refused) |
| Restore | "Arrange…" → "Reset connector": clears the waypoints, the pinned connection points and the positions of texts that were moved |

Waypoints added by hand take precedence over "Orthogonal" and "Automatic"; clear the waypoints and the path is computed automatically again.

### An association is an entity too (association class)

An association can have **attributes and operations of its own**. Select an association and fill in "Attributes" and "Operations" in its property form (the syntax is the same as for a class, see section 3);
the association then becomes a UML association class: a dashed line leads from the midpoint of the line to a class box, and the box holds the name, attributes and operations of the association.

- The box belongs to the line: clicking the box selects the association, dragging the box only changes where it is placed.
- Clear both the attributes and the operations and the box disappears; it is an ordinary association again.
- Only an "Association" can do this (a rule of UML 2.0); connectors such as generalization, dependency and flows have a name, stereotypes and an appearance, but no members.
- Converted to code it is a class, containing fields that point to the classes at the two ends and its own members (see section 8).
- The sample "Class — connectors" demonstrates the association as an entity, auto routing and pinned connection points.

If the association class also needs relations of its own (for example, another class inherits from it), write it the other way: draw a separate class
and point to it with `associationClass` on the association in the JSON (Enrollment in the sample "Class — advanced notation").

### Groups

Tie several shapes together into a group, then select and move them as one.

| To do | How |
|---|---|
| Create a group | Select two or more shapes and press `Ctrl+G`, or "Arrange…" on the toolbar → "Group" |
| Select the whole group | Click any shape of the group (an extra thin dashed outline shows that the whole group is selected) |
| Select only one shape of the group | With the whole group selected, click that shape once more |
| Ungroup | `Ctrl+Shift+G`, or "Arrange…" → "Ungroup" |

- A group can enclose another group: group shapes that already form a group together with other shapes, and the original group goes into the new group as a whole; ungrouping takes one level apart at a time.
- Align and distribute treat a group that is selected as a whole as one shape; the relative positions inside the group do not change.
- When a whole group is copied, what is pasted is a group too; a group left with only one shape after members are deleted is dissolved automatically.
- A group is a way of arranging this diagram, not part of the UML model: it is stored in `diagram.groups` and affects neither the relations between elements nor code conversion.
- A group has no resize handles of its own; to resize, select a single shape of the group.

### Layers

The "Layers" tab on the right manages the layers of this diagram. The list runs **from top to bottom = from front to back**: an upper layer is drawn over the layers below it.

| To do | How |
|---|---|
| Start layering | "Add layer". The first time, it creates both the bottom layer (holding all the shapes there are) and a new layer |
| Choose the layer in use | Click a row of the list. Shapes and connectors added or pasted from then on go on this layer |
| Move shapes to a layer | Select shapes or connectors, click that layer, press "Move selection here" |
| Hide / show | The "Visible" switch. A hidden layer is not drawn, **and exported images and PDFs do not have it either** |
| Lock / unlock | The "Locked" switch. A locked layer is shown as usual, but what is on it cannot be clicked or rubber-band selected, and `Ctrl+A` does not select it either |
| Rename, change the order | Fill in "Layer name" and press "Apply name"; "Up" and "Down" change the front-to-back order of the layers |
| Select everything on a layer | "Select what is on it" |
| Delete a layer | "Delete layer". The items on it are not deleted; they move to the lowest layer that remains |

- Layers apply to shapes (nodes) and connectors. The positions of the lifelines, messages and fragments of sequence and timing diagrams are decided by their meaning; they are not layered.
- A connector has a layer of its own, not necessarily the same as its two ends. When one of its two ends is hidden, the line is not drawn either (there is nothing to attach it to).
- If the layer in use is hidden or locked, shapes cannot be added to it or moved to it; the system explains why.
- While there is a locked layer, "Auto layout" is refused (it would move every shape); unlock it first.
- Clicking an item that is on a hidden / locked layer in the outline or in the list of issues tells you which layer it is on, instead of silently doing nothing.

### Drawing order

Within one layer, shapes and connectors each go by "whichever is drawn later" to decide which is on top.

| To do | Menu (Arrange…) | Shortcut |
|---|---|---|
| Move to the very front | Bring to front | `Ctrl+Shift+]` |
| Move one step forward | Bring forward | `Ctrl+]` |
| Move one step backward | Send backward | `Ctrl+[` |
| Move to the very back | Send to back | `Ctrl+Shift+[` |

- Where shapes overlap, a click hits the one drawn on top.
- A container (package, partition, subject, deployment node…) is always drawn behind the shapes it holds; changing the order does not make a container cover its members.
- The front-to-back order across layers is decided by the layers; "Bring forward" passes the next item within the same layer.
- The order of connectors also decides which one hops over which where they cross (see the next part).

### Curves and line jumps

- **Curves**: choose "Curved" for the connector's property "Line routing". The line leaves the shapes at both ends at right angles, with a smooth curve in between; when there is a pinned connection point it starts from that point.
  With the line selected, drag the small dot in the middle of the line to add a waypoint; the curve **passes through** every waypoint; double-click a waypoint to remove it. Arrowheads, texts and the area that responds to clicks all follow the curve.
- **Line jumps**: with nothing selected, the Props tab shows the properties of this diagram; among them, "Where connectors cross (line jumps)" has three options:
  Nothing (the default), Arc, Gap. Where two lines cross, **the one drawn later** gives way — a horizontal line arches upwards, a vertical line arches to the right.
  To have the other line do the hopping instead, select it and "Bring to front". A curve can be hopped over, but does not hop itself.
  A crossing too close to a corner or to the end of a line has no room; no jump is drawn there.

### Find and replace

The "Find" tab on the right, or press `Ctrl+F` (`Ctrl+H` does the same).

- Searching starts as soon as you type. What is searched is **text written by people**: names, attributes and operations (including types and parameters), note text, roles and multiplicities, guards, triggers,
  stereotypes, documentation, the names of diagrams, the titles and categories on charts and matrices…; fields that identify things, such as ids and kinds, are not searched, so replacing cannot break the references between elements.
- Each row of the result list is one piece of text: the content above, and below it which field of which item it belongs to. Clicking a row jumps to that item (and switches to another diagram if it is there).
- Options: "Match case", "Whole word" (`Order` does not find `OrderItem`), "This diagram only".
- "Replace" changes only the selected row; "Replace all" changes everything in the list and counts as **one** undo step. If the document is not valid after replacing (for example, an attribute name replaced by nothing),
  the whole action is rolled back and the reason is explained.
- Nothing can be replaced in a read-only diagram.

### Sequence diagrams (semantic layout)

Positions in a sequence diagram are decided by meaning; things cannot be placed at will:

- A **lifeline** can only be moved left and right; choose "Lifeline" in the palette and click the canvas to add one.
- **Messages**: choose a kind of message (synchronous, asynchronous, reply, create, delete, lost, found) and **drag** from the source lifeline to the target lifeline;
  the height at which you release decides between which two messages it is placed. Dragging back to the same lifeline = a self call. A "lost" message can end on an empty area, a "found" message can start from an empty area.
- Dragging a message up or down = changing the order in time. Execution specifications (the bars on the lifelines), the lowering of a lifeline when it is created, and the × of a deletion are all derived automatically.
- **Setting the executions yourself**: write one per line under "Executions" in the properties of the lifeline, `first message id -> last message id`; emptying the field goes back to deriving them from the messages.
- **Combined fragment**: choose "Combined fragment" and click a message, and it is wrapped; to wrap several, select those messages first and then place it. The operator and the operands are changed in the "Props" tab.
- **State invariant / interaction use / continuation**: click on the lifeline at the height where it should go. When a continuation is to span several lifelines, add the ids of the other lifelines under "Covered lifelines" in "Props".
- **Duration constraint**: select two messages first (`Shift` + click), then choose "Duration constraint" and click on the lifeline where it should be marked; with nothing selected, the two messages nearest above and below the place clicked are taken.
  The **time constraint** of a message itself (for example `{t..t+3}`) is filled in in the properties of the message and is marked at the receiving end.
- **Gates**: a message enters or leaves through the edge of the frame. First draw a message with only one end using "Lost message" or "Found message", then turn on "Target is a gate" or "Source is a gate" in the properties,
  and that end sticks to the frame; the message kind can then be changed to synchronous, asynchronous or reply.
- **Coregion**: for a `par` fragment that covers only one lifeline, turn on "Show as coregion" in the properties, and it is drawn as a pair of square brackets on the lifeline instead.
- Combined fragments can be nested: when the messages of the inner fragment are also listed in an operand of the outer one, the inner one is drawn inside the outer one.

### Advanced notation of activity diagrams

- **Pins**: choose "Pin" and click on the edge of an action; the pin then belongs to that action and moves with it. An object flow is drawn from pin to pin.
- **Expansion regions** and **interruptible regions** are containers with a dashed, rounded outline; nodes placed inside become members; the mode of an expansion region (iterative / parallel / stream) is chosen in the properties.
  **Expansion nodes** are placed on the edge of an expansion region.
- **Interrupting edge**: select a control flow that leads out of an interruptible region and turn on "Interrupting edge" in the properties; the line is drawn as a lightning bolt.
- **Call behaviour**: turn on "Calls a behaviour" in the properties of an action; a rake symbol appears at the bottom right.
- **Nested swimlanes**: put a partition inside another partition and the outer one becomes a header that spans the sub-lanes; auto layout arranges them as columns on several levels.

### N-ary associations in class diagrams

Place an "N-ary association" diamond, then draw an "Association" from the diamond to each of the participating classes; the role and multiplicity of each end are filled in in the properties as for an ordinary association.

### Which way a name is read

Under "Name is read" an association can say source to target (▶) or target to source (◀): a small triangle beside the name shows from which side to which it is read. Nothing is shown by default.

### Timing and communication diagrams

- Timing diagram: each lifeline is a row; states and changes are edited as text in the "Props" tab (see below); messages are dragged from one row to another, and the horizontal position is the time.
  The "Timeline notation" of a timeline can be switched to **value lifeline** (a single band, with the values written between the crossings; suited to the values of a bus). "Duration constraint", clicked at some time on a row,
  marks an interval starting there; its start, length and text are adjusted in the properties.
- Communication diagram: messages are dragged from one lifeline to another; if there is no link between the two yet, one is created automatically, and the sequence numbers are assigned automatically.
  The small arrow beside a message is drawn as in a sequence diagram: a filled triangle for a synchronous message, an open arrow for an asynchronous one, dashed with an open arrow for a reply.

### Auto layout

"Auto layout" on the toolbar arranges the current diagram in levels according to its relations: parent classes above child classes, use case diagrams from left to right, the partitions of an activity diagram become swimlanes,
containers enclose their members. Sequence and timing diagrams are laid out by meaning anyway; they need no rearranging and are not rearranged. The whole layout is one undo step.

## 3. The property form

Select an item and the "Props" tab shows its form; with nothing selected it shows the properties of **this diagram and the document** (name, whether it is editable, frame, grid, font size, line width…).
After changing something, press "Save" to apply it; "Cancel" restores the current values. The fields of the forms are defined in `studio/uml-element-forms.json`.

Members are edited in **UML text syntax**, one per line:

| Field | Syntax | Examples |
|---|---|---|
| Attributes | `visibility /name : type [multiplicity] = default {properties}` | `- id : UUID {readOnly}`, `+ /total : Money = 0`, `# count : int {static}` |
| Operations | `visibility name(direction parameter : type = default, …) : return type {properties}` | `+ add(item : T)`, `# validate(strict : Boolean = true) : Result {abstract}` |
| Slots (object diagram) | `name = value` | `id = 1042` |
| Internal transitions (state) | `trigger [guard] / effect` | `tick [enabled] / count()` |
| Regions (composite state) | `name: member ids, …` | `payment: st_pending, st_paid` |
| Operands (combined fragment) | `[guard] message ids, …` | `[x > 0] m_1, m_2` |
| State changes (timing diagram) | `time: state / event` | `4: Waiting / placeOrder` |

Visibility: `+` public, `-` private, `#` protected, `~` package. A leading `/` = derived attribute.
`{static}` is drawn underlined, `{abstract}` in italics; `{readOnly}` / `{query}` and other properties are shown in the braces as they are written.
When a line cannot be parsed, the whole field is not applied, and the number of the line is given.

Each of the two ends of an association has a role, a multiplicity (`1`, `0..1`, `*`, `1..*`), navigability, aggregation (shared = hollow diamond, composite = filled diamond) and a qualifier.
Interfaces, actors, interaction uses, components and artifacts can be switched between the standard and the alternate notation under "Notation" (the ball of an interface, the «actor» box of an actor; a component without «component», an artifact without «artifact» and without its icon).

With nothing selected, "Keywords and members written as" decides whether the whole document says `«keyword»` and `-name`, or `<<keyword>>` and `- name` (as some textbooks do).

## 4. Read-only diagrams

"Editable" is **a property of each diagram itself** (`diagram.editable`; editable by default). With it turned off, the diagram can only be viewed, zoomed and exported:
the palette keeps only "Select", dragging pans, and moving the pointer over an element shows its kind and name. To edit again, turn it back on in the property form of the diagram.

## 5. The JSON tab and the Issues tab

- **JSON**: shows the whole document. You can change it directly and press "Apply JSON"; syntax errors and content that does not conform to the schema or the diagram rules are refused, with the reason explained.
- **Issues**: live validation results (Structure = JSON Schema; Semantics = whether references exist, whether this diagram type can contain this kind of element…). Clicking an entry jumps to the item concerned.
  The number on the tab label is the total number of issues.

Any edit (canvas, form, JSON) that would leave the document with more validation errors than it had is not applied.

## 6. Saving and opening

- **Save** stores the document in the place chosen in the "Docs" tab:
  - **This browser** (localStorage) — works with the frontend alone;
  - **Backend database (SQLite)** — can be chosen when started with `npm run backend:run`. A save carries a version number; if the document has been changed elsewhere, overwriting is refused and you are told.
- "Save as new" creates a new entry; clicking a document in the list opens it; "Delete selected" asks for confirmation first.
- Every change is backed up automatically in the browser; after a reload, or a tab closed by accident, the unsaved work of last time is restored.
  When the storage of the browser is full and nothing can be backed up, you are told once: use "Save to file", or delete documents you do not need in the "Docs" tab.
- When several tabs are open at the same time, each has a backup of its own, and none overwrites another. After all of them were closed, the next start restores one; the unsaved work of the others
  is put into the "Docs" tab under the name "Rescued" and the date, and you are told.
- "Open file" reads a `.uml.json` file; "New" creates a blank class diagram. If there are unsaved changes, you are asked first.
- **Files from before the renaming**: this tool used to be called UMLMaker. Old `.uml.json` files (`format` is `umlmaker`), old stencil files, and the settings and documents already in the browser are all read as usual;
  when saved again they are written with today's format code, `uml4agent`.
- **Save to file** writes the document as a `.uml.json` file on the computer. The first time it asks where to save; pressing it again afterwards writes straight back to the same file (the
  File System Access API of Edge / Chrome); browsers that do not support it download instead. After another document is opened, it asks again.

### Documents that cannot be opened

When a file is damaged, or something it needs is missing, the dialog "This document cannot be opened" says where, in which diagram and at which step it went wrong, and shows the whole text of the document.
**The document you have open is not affected.** In the dialog you can:

- change the text and press "Open again with this text";
- take it elsewhere with "Copy text" or "Download text".

When you changed the text and close the dialog, you are asked first, because the changes are not kept. `Ctrl+S` does nothing while the dialog is open.

Small problems (an end of a relation that does not exist, a name that is too long, an unknown field) do not keep a document from opening; they are listed in the "Issues" tab as usual. Neither do these, and you are told about them:

- **A shape has no position**: it is put in the top left corner of the diagram (0, 0); move it where it belongs.
- **One of the diagrams cannot be drawn**: the others can be used as usual. That diagram is marked "cannot be drawn" in the list of diagrams, and the reason is in the "Issues" tab. Only when no diagram at all can be drawn is the document not opened.
- **No code can be generated**: only the "Code" tab says why; everything else works as usual.

The work that is restored at start-up goes through the same check. When it cannot be opened, the Studio starts all the same, shows a sample, and explains in the same dialog;
what was there is first kept in the "Docs" tab, under the name "Rescued" and the date, where you can delete it once you do not need it.

- **A document that was not opened completely**: when the tab froze during the last start, or was reloaded at just that moment, the same document is not opened again by itself; you are asked first. "Open again with this text" opens it as usual.
- When the browser has no room for the "Rescued" copy, what was there stays where it is, and nothing is backed up automatically during this session (the status bar says "not kept automatically"). Download that text first, and save your further work with "Save to file".
  When you then open a corrected text from the dialog, you are asked whether to download the original as a file first, because the corrected text takes its place.

## 7. Exporting

| Format | Contents |
|---|---|
| JSON | The document itself (`name.uml.json`); it can be opened again and put under version control |
| PNG | The current diagram, at 2× resolution, without selection frames and grid |
| Copy image | The same PNG put on the clipboard; it can be pasted straight into slides or documents |
| PDF | Opens the print dialog of the browser (choose "Save as PDF"); a single A4 page, the orientation decided automatically by the proportions of the diagram |
| ZIP | The document JSON + one PNG for every diagram |

Images are always rendered anew from the JSON, so an exported image is exactly what is on the screen. SVG is not offered (scaffold policy: everything visual is Canvas).

"Export options" lets you adjust: the image scale (1x to 4x), the extent of PNG / copy image (the whole diagram or the current view), the image theme (always light by default, so an export in dark mode does not have a black background either;
it can be changed to the same as the screen), the PDF paper (A4 / A3 / Letter / Legal), orientation and margin. The settings are kept in this browser and still apply the next time it is opened. PDF and ZIP always output the whole diagram.

## 8. Converting between code and class diagrams

A class diagram can be turned into code skeletons in Java, C#, TypeScript and JavaScript, and a class diagram can be read back from source code in these four languages.
All of it is in the "**Code**" tab on the right; the other kinds of UML diagram (sequence diagram, activity diagram…) take no part in the conversion.
When the current diagram is an ER diagram, this tab shows **SQL** instead (see "Converting between ER diagrams and SQL" in section 13).

| Control | What it does |
|---|---|
| Language | The language used for the preview, export and write-back; an import switches automatically to the language of the files |
| Upload icon | **Import source files**, several at once (`.java` `.cs` `.ts` `.mts` `.cts` `.js` `.mjs` `.cjs`) |
| Import folder | Reads all the source files under a folder (skipping `node_modules`, `bin`, `obj`, `dist`, `target` and the like) |
| Write back to folder | Writes the changes of the diagram into existing source files: the differences are shown first, and nothing is done until you press "Write files" |
| Export | Downloads all the source files generated from the diagram (ZIP) |
| Options | The scope of the conversion, whether fields are drawn as associations when importing, whether members the diagram does not have are deleted when writing back |

The lower half of the tab is a live preview: with nothing selected it lists all the files; with a class selected it shows only the file of that class. As soon as the diagram changes, the preview changes with it.

### Diagram → code

- Every class, interface, enumeration and data type becomes a file of its own. A class placed in a package is written with a `package` / `namespace`, and the file goes into the corresponding folder.
  A class whose name is written `Outer.Inner` is a nested type.
- Attributes and operations are mapped to declarations according to their UML text: visibility, `{static}`, `{abstract}`, `{readOnly}`, multiplicity (`*` is written as a collection, `0..1` as nullable),
  default values, parameter direction (`out` / `ref` in C#). An attribute with no visibility written is taken as private, an operation as public.
- Generalization is written as `extends`, realization as `implements` (in C# both go in the same base list).
- Associations: an end that has a role name and is not marked "not navigable" produces a field in **the class at the other end** — the name is the role, the type is the class at this end, the multiplicity is that of the end.
  An end marked navigable but without a role name uses the class name (with a lower-case first letter) as the field name.
- Derived attributes (`/total`) are written as read-only accessors. Method bodies are always empty shells that throw a "not implemented" exception: the diagram says what a method is, not how it does it.
- Type names are replaced by the way the language writes them (`String` is `string` in C# and TypeScript, `Integer` is `int` / `number`…).
  The mapping table is in `src/frontend/uml/code/code-languages.json`; names not in the table are output as they are.

### Code → diagram

Only declarations are read, not method bodies, so no build environment is needed, and syntax errors in the source files do not stop the import.
You are told which files were not read (too large, cannot be opened, not a supported language), and why. Files that are not UTF-8 are imported all the same, with a warning that characters outside plain English may be wrong.

- The imported types are shown on **the current class diagram**; when the current diagram is not a class diagram (or is read-only), a new class diagram is added.
- Classes the model already has (same package and same name; or the name occurs only once in both the model and the code) are **updated in place**; position, colour and documentation are left alone.
  The rest are added and arranged below the existing content; a blank diagram is auto-laid-out as a whole.
- For the types that are imported, the code has the last word: attributes, operations and inheritance relations that are not in the code are removed from the model. Types that are not imported are not affected.
- Information the code cannot express is kept: the diamonds of aggregation / composition, more precise multiplicities such as `1..*`, `{ordered}`, default arguments that Java cannot write…
- A field whose type is "a class or interface in the model" is drawn as a navigable association (role = field name); the other fields are attributes. This behaviour can be turned off under "Options".
- The whole import is one undo step. Importing the same code a second time changes nothing.
- An association with members of its own (an association class) is a class in the code; when the code declares this class, the import updates that association and does not add another class.

| Language | What is read |
|---|---|
| Java | Classes, interfaces, enums, records, nested types, generics and bounds, varargs; `List<T>` and arrays are `[*]`, `Optional<T>` is `[0..1]` |
| C# | Classes, interfaces, structs (data types), enums, records, partial classes (merged into one), properties (get-only is read-only, expression-bodied is a derived attribute), `out` / `ref` parameters, `T?` is `[0..1]`, static classes («utility») |
| TypeScript | Classes, interfaces, enums, namespaces (treated as packages), constructor parameter properties, getters / setters, overload signatures; `T[]` is `[*]`, `T | null` and `?` are `[0..1]` |
| JavaScript | Classes and `#private` members; types come from JSDoc (`@type`, `@param`, `@returns`, `@implements`, `@interface`, `@abstract`…) and from `this.x = …` in the constructor; a constant object of `Object.freeze({…})` is read as an enumeration |

### Write back to folder (only what differs is changed)

"Write back to folder" asks you to choose a folder (Edge or Chrome is needed, and editing has to be allowed when the browser asks), compares the source files of the chosen language in it with the diagram one by one,
and then lists **the files that would change, the differences and the notes**. Nothing is changed before you press "Write files". What has been written cannot be undone from the Studio, so put the folder under version control or make a backup first.

**What is changed**

- Of an existing member only the piece that differs is replaced: one modifier, one type, one parameter, one entry of the inheritance list. Its method body, initial value, comments, annotations and formatting are left alone.
  A default value that was changed on the diagram for an existing member is not written back either.
- A member the diagram has and the code does not is added as an empty shell; for a class the code does not have, a new file is created beside the other files of the same package. The `import` / `using` they need are added as well.
- Members the code has and the diagram does not are **kept by default**, because a diagram usually draws only the main points. They are deleted only when "delete members the diagram does not have" is turned on under "Options", together with their method bodies, comments and annotations; constructors and accessors are never deleted.
  When it is turned on, the members that were not deleted are listed in the notes, with the reason.
- Line ends (LF / CRLF) and the byte order mark at the beginning of a file stay as they are.
- For a diagram that has just been imported from code, writing back to the same folder straight away produces no change.

**Notes** — where it is not certain that a change is right, nothing is changed; it is listed, with the reason in brackets, and you decide. The notes are shown even when there is no file to write.

| Marked | Meaning |
|---|---|
| Left as it is | It is not certain that the change would be right, or the language does not allow it, so the code stays as it is. For example: several classes or methods have the same name and it is not clear which is which; the name is in use already; the diagram and the code disagree on the kind (class / interface / enumeration); a method the diagram marks abstract has a body in the code; a required parameter would follow one that has a default value; the brackets of the file do not match (the note says from which line on) |
| Not read | This file was not read, so it is not written either: it is not UTF-8 (Big5, for example), larger than 1 MB, or cannot be opened. No new file is created for a class that seems to be declared in such a file |
| Check after writing | This is written but needs a look: an import that could not be added automatically, a parameter that was renamed while the method body still uses the old name. After writing the dialog stays open and lists only these |

**When writing**

- Every file is read again first. If even one of them has changed since the preview, **nothing at all is written**, and those files are named. "Compare again" makes a new preview from what the files hold now.
- Writing starts only after this check. When a file cannot be written (read-only, locked by another program, the disk is full), the others are written all the same; the dialog lists which were written, which were not, and why.
- When writing was not allowed, nothing is written.

### Limitations

- Only the content of class diagrams is handled. The logic inside methods is not on the diagram, so the methods generated are all empty shells.
- Code cannot tell aggregation from composition, nor whether a field should be drawn as an attribute or as an association — the latter is decided by the rule above.
- Renames cannot be tracked: a member renamed on the diagram is, on write-back, a new member added under the new name, and the old one stays in the code.
- JavaScript has no type syntax: write-back does not change JSDoc; it only adds members and adjusts `static`, parameter names and `extends` (with the `import` this needs).
- TypeScript / JavaScript have no packages, so folders are not treated as packages. In these two languages nested types are written after the outer type
  (`export namespace Outer { … }`, `Outer.Inner = class … { }`), and are recognised in the same way when read back.
- `.tsx`, `.jsx` and `.d.ts` files are not read, and you are not told about them. A class declared in one of them counts as missing from the code, so write-back may create a second file of the same name; look through the list before you write.
- At most 2,000 source files of a folder are read. When there are more, you are told, and no new files are created.
- In a browser without the API for reading and writing folders, use "Import source files" and "Export ZIP" instead.

## 9. Custom shapes and the shape library

Shapes that UML does not have (database, cloud, queue, person, document…) can be defined by yourself. **A shape is one JSON definition**: a series of drawing steps in a box of `w × h`.
Placed on a diagram it is scaled to the size of the node; the definitions that are used are stored in the document (`shapes`), so the document can be drawn wherever it is taken.

### Using them

- "Custom shapes" at the very bottom of the palette on the left lists the shapes of the shape library; click one, then click the canvas, and it is placed. What is placed is an element of the kind `shape`;
  it can be renamed (double-click), given another fill and line colour, resized, and also copied, grouped and put on layers.
- The **plain connector** ("Plain connector" under "Relations" in the palette) joins a custom shape to any shape. Its line style (solid, dashed, dotted),
  the arrowheads at the two ends and its routing are all chosen in the property form.
- A plain connector **needs a custom shape at one end at least**; between two UML elements only the relations of UML can be used. This is deliberate: custom shapes are pictures in the nature of annotations
  and do not make the UML part non-conformant. Sequence and timing diagrams have no plain connector.
- Custom shapes take no part in code conversion.

### The shape library

"Shape library…" in the palette opens the shape library: on the left the list of shapes, on the right a preview of the selected shape (drawn by the same component that draws the diagrams) and its JSON definition.

| Button | What it does |
|---|---|
| From the selection | Makes a new shape out of the shapes selected on the canvas (including the connectors between them). Select first, then open the shape library |
| New blank shape | Adds a rounded box as a starting point; then change its definition |
| Apply definition | Saves the JSON edited on the right back to the shape library. If the `id` in the definition is the same as that of an existing shape, it replaces it; if it is different, it is another new shape |
| Delete shape | Removes it from the shape library (what has already been placed in documents is not affected) |
| Import a stencil file | Reads a `*.stencil.json` (or the definition of a single shape). Shapes with the same `id` are replaced, the others are added |
| Export library | Downloads `uml4agent-shapes.stencil.json`, which can be given to someone else or put under version control |
| Restore built-in shapes | Goes back to the built-in set of shapes |

- The shape library is kept in this browser (shared by all documents); the built-in shapes come from `src/frontend/stencils/basic.stencil.json`.
- What a document keeps is the definition **as it was when the shape was placed**. Changing the same shape in the shape library afterwards does not change diagrams already drawn; when it is placed again,
  the document gets one more, new definition (`_2` appended to the `id`), and the two exist side by side.
- "From the selection" is not a screenshot: it lays out the selection on its own once, moves the drawing instructions the canvas really uses to 0,0 and stores them as a definition, so it does not blur when enlarged.
- A definition that is not valid (missing fields, unknown steps, not a valid colour…) is refused, and the step that is at fault is pointed out.

### Writing a definition

```json
{
  "id": "database", "name": "Database", "w": 80, "h": 90, "label": "below", "outline": "rect",
  "ops": [
    { "op": "path", "d": "M 0 12 L 0 78 C 0 94 80 94 80 78 L 80 12 C 80 -4 0 -4 0 12 Z", "fill": "@fill" },
    { "op": "path", "d": "M 0 12 C 0 28 80 28 80 12" }
  ]
}
```

| Field | Meaning |
|---|---|
| `id`, `name` | Identifier and display name |
| `w`, `h` | The box the definition is written in; the coordinates in `ops` all lie within 0…w, 0…h |
| `label` | Where the name of the element goes: `center` (the centre of the shape, the default), `below` (below the shape), `none` (not shown) |
| `outline` | Which kind of outline connectors attach to: `rect` (the default), `ellipse`, `diamond` |
| `ops` | The drawing steps, drawn in order |

| Step `op` | Fields needed |
|---|---|
| `rect`, `roundRect` | `x` `y` `w` `h` (`roundRect` also has `radius`) |
| `ellipse` | `cx` `cy` `rx` `ry` |
| `line` | `x1` `y1` `x2` `y2` |
| `polyline`, `polygon` | `points`: `[{ "x": …, "y": … }, …]` |
| `path` | `d`: path data (`M L H V C S Q T A Z`), the coordinates likewise within the box. `x` `y` `rotate` `scale` can be added; `fixed: true` means that this path is not distorted when the shape is scaled and only moves along (used for arrowheads) |
| `text` | `x` `y` `text`; `size` `bold` `italic` `align` can be added |

Every step can have `stroke` (line colour, default `@stroke`), `fill` (fill colour, default no fill), `lineWidth`, `dash`; `text` uses `color`.
A colour can be:

- `@stroke`, `@fill`, `@text`: the line, fill and text colour of **this node** — the shape follows the theme and the node's own style; using these first is recommended;
- a theme token, for example `--cl-primary-light`;
- a hexadecimal colour code, for example `#336699`;
- `none`.

The format of a shape library file (a stencil):

```json
{ "format": "uml4agent-stencil", "formatVersion": 1, "name": "My shapes", "shapes": [ { "id": "…", "w": 100, "h": 60, "ops": [ … ] } ] }
```

The sample "Deployment — layers, groups, curves, line jumps, custom shapes" puts this section and the groups, layers, curves and line jumps of section 2 on one diagram.

## 10. Importing PlantUML and Mermaid

The "TXT" upload button on the first row of the toolbar (tooltip "Import PlantUML / Mermaid files") lets you choose several files at once. Every diagram that can be read becomes **a new diagram of this document**
(the existing diagrams are not changed), and the whole import counts as one undo step. After the import the first new diagram is shown, together with the import result: which diagrams were imported, which were not, and which lines were skipped.

| File | What is read |
|---|---|
| PlantUML: `.puml` `.plantuml` `.pu` `.iuml` `.wsd` | Every `@startuml … @enduml` section in the file (also `@startmindmap`, `@startwbs`, `@startgantt`, `@startjson`, `@startyaml`) |
| Mermaid: `.mmd` `.mermaid` | The whole file is one diagram |
| Markdown: `.md` `.markdown` | The ` ```mermaid ` and ` ```plantuml ` blocks in it |

| Source | Becomes |
|---|---|
| PlantUML sequence diagram, Mermaid `sequenceDiagram` | Sequence diagram: lifelines, synchronous / asynchronous / reply / create / delete / lost / found messages, fragments such as `alt` `opt` `loop` `par` with their operands, `ref` |
| PlantUML class diagram, Mermaid `classDiagram` | Class diagram: classes, interfaces, enumerations, packages, members, generalization, realization, associations (with roles, multiplicities, aggregation / composition, navigability), dependencies, notes |
| Mermaid `erDiagram`; PlantUML diagrams written with `entity` and ends such as `||--o{` | ER diagram: entities and attributes (with primary, foreign and unique keys), relationships with a cardinality at both ends, non-identifying relationships (dashed). See section 13 |
| PlantUML state diagram, Mermaid `stateDiagram` | State machine diagram: states, composite states and regions, initial / final / choice, the trigger / guard / effect of transitions |
| PlantUML activity diagram | Activity diagram: actions, decisions, merges, forks / joins, partitions, control flows |
| Mermaid `flowchart` / `graph` | Flowchart: every node becomes a step of the kind its brackets stand for (process, decision, start / end, data, database, predefined process…), subgraphs are boundaries, and the text, dashed lines and arrowheads of the lines are all kept. See section 15 |
| Mermaid `mindmap`, PlantUML `@startmindmap` | Mind map: the indentation (in PlantUML the number of `*`) decides what is under what |
| PlantUML `@startwbs` | Hierarchy chart: written in the same way |
| Mermaid `timeline` | Timeline: one column for every period, with its events below it (`section` is not kept) |
| Mermaid `kanban` | Kanban board: columns and cards, with the assignee (`assigned`), ticket (`ticket`) and priority (`priority`) of a card |
| PlantUML use case diagram, component diagram, deployment diagram, object diagram | The corresponding UML diagram |
| Mermaid `swimlane` | Flowchart: the outermost `subgraph`s are lanes, those inside them boundaries; with `LR` or `RL` the lanes lie flat |
| Mermaid `agentflow` | Flowchart: a `flow` is a boundary; the shapes called `task`, `tool`, `input`, `decision`, `refdoc`, `action` become process, subprocess, data, decision, document and preparation; the steps in `global` belong to no boundary, a `connector` is an ordinary step. What else is said in `@{ … }` (`instruction`, `model`, `params`, `connectorRef` …) goes into the "Documentation" of the step |
| Mermaid `usecase` | Use case diagram: actors, use cases, `systemBoundary` as the subject; associations, `include`, `extend`, generalizations, notes |
| Mermaid `treeView` | Hierarchy chart: the indentation or `├──` says what is under what; the text behind `##` goes into "Documentation" |
| Mermaid `pie` | Pie chart: the name and value of every slice, the title, `showData` |
| Mermaid `gantt` | Gantt chart: tasks, milestones (`milestone`, `vert`, tasks that take no time), a `section` is a summary task, `after` and `until` are dependencies, `done` is 100% complete, `active` counts as 50%, `crit` is a red outline. The dates are worked out during the import, with `excludes`, `includes`, `weekend`, `dateFormat` and `inclusiveEndDates`. See section 14 |
| PlantUML `@startgantt` | Gantt chart, written in sentences (`requires`, `lasts`, `starts`, `ends`, `happens`, `then`, `->`, `as`): the four kinds of dependency (FS, SS, FF, SF) with their lag (`2 working days after` counts working days only), `is 40% completed`, `on {Ann:50%}` (the assignee; the share counts for the duration), days off (`saturday are closed`, `2026-04-03 to 2026-04-06 is closed`), `today is` (the status date) and notes are read; `-- separator --` is a summary task |
| Mermaid `block` | Block diagram, **with the columns and rows of the source**: `columns`, `space`, `a:2` (two columns wide); the brackets decide the kind (ellipse, rounded, hexagon, diamond, cylinder, arrow), `block … end` is a boundary, and the text, dashes and arrowheads of the lines are kept |
| Mermaid `zenuml` | Sequence diagram: `A.m() { … }` is a synchronous message, and what stands between the braces is sent by A; `x = A.m()`, `return` and `@return` are replies, `new A()` creates, `A->B: …` is asynchronous; `if` / `else`, `while` / `for` / `forEach` / `loop`, `opt`, `par` and `critical` are fragments, `try` / `catch` / `finally` is drawn as `alt`, `ref(…)` is a `ref` |
| Mermaid `xychart` (`xychart-beta`) | Bar and line chart: every `bar` and `line` is a series, with its name, the categories, the titles of both axes and `horizontal` |
| Mermaid `radar` (`radar-beta`) | Radar chart: `axis` is an axis, `curve` a series (in order, or as `axis: value`); `min`, `max`, `graticule` and `showLegend` are kept |
| Mermaid `sankey` (`sankey-beta`) | Sankey diagram: every line `source,target,value` is a flow, the same name is the same node |
| Mermaid `treemap` (`treemap-beta`) | Tree map: the indentation decides what is in what, `"Name": value` is an item that holds nothing |
| Mermaid `quadrantChart` | Quadrant chart: the position of every point, the names of the four quadrants and of the ends of the axes |
| Mermaid `wardley` | Wardley map: components and anchors at their positions, links and flows, sourcing, inertia, `evolve`, the names of the phases; the variants of a `pipeline` become components just below their parent, linked to it; `note`, `annotation`, `accelerator` and `deaccelerator` become notes beside the map |
| Mermaid `cynefin` | Cynefin framework: what stands in the domains and the moves from one thing to another; moves between two domains are listed in one note |
| Mermaid `railroad-ebnf`, `railroad-abnf`, `railroad-peg`, `railroad` | Railroad diagram: the definition of every rule. EBNF is kept as it is written; ABNF, PEG and calls (`choice(…)`) are rewritten as EBNF |
| Mermaid `json`, `yaml`; PlantUML `@startjson`, `@startyaml` | JSON & YAML diagram: the content is kept as it is written, with its comments and blank lines; `path@{ view: collapsed }` becomes a folded part |
| Mermaid `venn` (`venn-beta`) | Venn diagram: `set` is a set (label, size), `union` an overlap, a `text` below one of them is added to its text, `title` is the name of the diagram |
| Mermaid `ishikawa` (`ishikawa-beta`) | Cause-and-effect diagram: the first line is the effect; the indentation of the others decides what is a cause of what |
| Mermaid `journey` | User journey: sections, tasks, scores, actors |
| Mermaid `gitGraph` | Git graph: branches (with `order`), `id`, `type` and `tag` of the commits, `merge`, `cherry-pick`, and `LR`, `TB` |
| Mermaid `packet` (`packet-beta`) | Packet diagram: every range (`0-15`, `16`, `+8`) is a field |
| Mermaid `eventmodeling` | Event model: the steps of `tf` and `rf` with their sources (`->> 01`), example data (`[[Name]]` with a `data` block, or `{…}` written after the step) |
| Mermaid `requirementDiagram` | Requirement diagram: requirements (kind, id, text, risk, verification), elements (type, reference) and the seven relationships |
| Mermaid `C4Context`, `C4Container`, `C4Component`, `C4Dynamic`, `C4Deployment`; the C4 macros of PlantUML (`Person`, `System`, `Container`, `Component`, `…_Boundary`, `Deployment_Node`, `Rel`…) | C4 diagram: persons, systems, containers and components (`Db` and `Queue` are the shape, `_Ext` is external), boundaries, deployment nodes, relationships and technologies; the relationships of a dynamic diagram get their order in front of the text |
| Mermaid `architecture` (`architecture-beta`) | Cloud architecture: groups are boundaries, a service becomes the kind the name of its icon speaks of (a server when it is not recognised), junctions, links and their arrowheads |
| SQL: `.sql` `.ddl` (`CREATE TABLE`, `ALTER TABLE … ADD`) | One new ER diagram for every file: tables are entities, foreign keys are relationships. See section 13 |

Things to know:

- **Most sources have no positions to import**: sequence diagrams are laid out by meaning, Gantt charts by their dates, a Mermaid `block` diagram by its columns and rows, the other diagrams by auto layout; a connector whose straight line would pass through other shapes is changed automatically to "Automatic" routing.
- A PlantUML file does not state which kind of diagram it is; the system judges from the content; what it cannot judge is listed in the result.
- A decision diamond shows no name in UML, so the question in the diamond of a PlantUML activity diagram is put into the guards of the branches (for example `[In stock? yes]`) and is also kept as the name of the decision node.
- In a PlantUML activity diagram `:text; <<sendSignal>>`, `<<acceptEvent>>`, `<<timeEvent>>`, `<<object>>` and the SDL forms `:text>` and `:text<` become the UML symbols they stand for; `-[dashed]->` and `-[dotted]->` stay dashed and dotted.
- In a PlantUML sequence diagram `activate` / `deactivate` become executions; in a class diagram the `>` or `<` in the name of an association (`: owns >`) becomes the way the name is read.
- The lines of a Mermaid `usecase` diagram: an arrowhead means navigable, a cross not navigable; a circle has no counterpart and is not drawn. A `json` table has no place in a use case diagram and is listed. The icons of a `treeView` are not kept.
- In a flowchart `@{ … }` may go over several lines and is read as YAML; what cannot be read goes into the "Documentation" as it stands. In an `agentflow` a `flow` that is folded (`view: "collapsed"`) is shown open; a `connectorRef` is only written into the documentation, no line is drawn for it.
- A Mermaid `flowchart` is imported as a flowchart (not as an activity diagram); a node that is mentioned inside a subgraph belongs to that subgraph.
- Shapes that UML does not have, such as database, cloud, queue, folder and person, are drawn with the custom shapes of the shape library (see section 9); when the shape library does not have one, a UML element with a stereotype is used instead.
- The notes of a sequence diagram are placed at the right of the diagram; they do not stay beside their original messages.
- Styling (`skinparam`, colours, `classDef`, `style`) is always skipped.
- What cannot be imported yet (such as the Salt and network diagrams of PlantUML) is left out; the result says so.
- Every diagram type can contain only the elements and relations its rules allow; what does not fit is listed, not forced in.
- When one diagram fails to be read, the others are imported all the same; the one that failed is listed in the result.

### How much can be imported at once

A very small text can describe a very large diagram (one line `a & b & … --> c & d & …` stands for thousands of lines), so there are limits that keep the tab from freezing.
**What is over a limit is not imported; the result says what it was, from which line on, and how much was left out.** Ordinary files are far below the limits.

| What | Limit |
|---|---|
| One file | 1,000,000 characters (of a Markdown file only the diagrams in it count, not the prose and not embedded pictures) and 500 diagrams; once all its diagrams together have 3,000 shapes or 4,000 lines, the remaining ones are not imported |
| One line of text | 10,000 characters |
| One name, one piece of text | 512 characters for a name, 4,000 for a note or a documentation; what is longer is cut, without being listed |
| One piece of JSON or YAML | 100,000 characters; of a longer one the lines that fit are kept, and it is listed. The limit for one line does not hold here |
| One diagram | 1,500 shapes (lifelines and notes included), 2,000 lines (in a sequence diagram: messages, `ref` and fragments) |
| Nesting | 60 levels; what is deeper is moved outwards |
| Automatic routing | When too many lines have to go around shapes, the rest are drawn straight |
| SQL | 1,500 tables, 2,000 foreign keys; the length of the file is not limited |

A file that reaches the limits takes a few seconds, and about ten when the names in it are as long as is allowed, too.

### What does not stay as it was

What is not mentioned here is kept. "Listed" means that the import result names it.

- **A Gantt chart counts whole days.** Hours and minutes are rounded up to days; the result says how many tasks that concerns. Days off are only used to work out the dates during the import: the diagram has no calendar, and moving a task later does not avoid them. A plan that names no day at all begins today, and the result says so.
- A milestone that is reached when a task ends stands on the last day of that task (the source counts midnight of the next day), so its dependency has a lag of −1 day.
- Not read from a Gantt chart: the scale and its format (`axisFormat`, `tickInterval`, `todayMarker`, `printscale`, `projectscale`), colours, links and `click`; `pauses on`, the holidays of a resource, deleted tasks and upright separators (`Separator just …`) of PlantUML are listed as lines not understood.
- Shapes a block diagram does not have become the nearest one: `[[ ]]`, `[/ /]` and `> ]` a box, a double circle an ellipse; of an arrow with several directions the first counts, `x` is to the right and `y` down. Invisible lines (`~~~`) are not drawn.
- A call of which ZenUML does not say who makes it enters through the frame. A call without a result gets a reply without text, too, so that the execution bar ends where it should. Comments, colours and the box of a `group` are not kept; kinds such as `@Database` become a stereotype, only `@Actor` has a figure of its own.

- For `xychart`, `radar`, `sankey` and `treemap`: colours, styles and settings (`classDef`, `:::name`, what is in `config`) are not kept. The values of a series, the categories and the axes are at most 1,000 each; the result says what was left out.
- `xychart`: the text behind a value (`540 "low"`) is not kept. A range on the `x-axis` (`2000 --> 2020`) becomes categories shared out evenly.
  The range of the `y-axis` only makes the axis longer; with bars it still begins at 0. Several `bar`s stand side by side here; Mermaid draws them in the same place, one over the other.
- `radar`: `ticks` is not kept (the rings are at round numbers), and curves are drawn as straight lines from point to point.
- `sankey`: a value has to be greater than 0; a line where it is not is left out and listed in the result with its number.
- `treemap`: the value of an item that also holds others does not count; the sum of those does.

- `quadrantChart`: `radius` and `color` of a point, and `classDef`. Coordinates outside 0–1 become the value at the edge.
- `wardley`: `size`, `label [x, y]` (names find their places by themselves), the widths of the phases (`@0.2`), the box of a `pipeline`, the coordinates of notes. `(market)` has no counterpart and is listed in the result. Coordinates above 1 are taken for percent.
- Railroad diagrams:
  - A number of repetitions (`3*5A`) is written out item by item, up to 5; more of them, or what would get too long, is said in words (`? 1 to 63 times: atext ?`).
  - Character ranges of ABNF, character classes of PEG, `&A` and `!A` are said in words (`? 0 – 9 ?`, `? [a-z] ?`, `? not followed by A ?`); the common `!A .` of PEG becomes "any character - A".
  - Two ways of writing EBNF get another meaning, without a warning: the `3 * A` of ISO (three times) is read as a rule called `3`, repeated, and then `A`; the `[a-z]` of the W3C (a class of characters) as a rule called `a-z` that may be left out.
  - Rules that cannot be read are listed in the result and keep their text: the definition as it was (EBNF), or words in a hexagon (the other three). Rules whose definition is longer than 4,000 characters are left out and named.

- `json`, `yaml`: `direction` (always from left to right), `classDef`, `class`, `style`, and the `#highlight` and styles of PlantUML are not kept. Content that cannot be read is imported all the same; the result names the line.

- `venn`: `style`, the size of a `union` (how far the discs overlap is decided by the layout) and the ids of `text` lines are not kept; a `union` with neither a label nor a `text` does not become an item (the discs overlap anyway). A set that only a `union` names is created.

- `journey`: a score is a whole number from 1 to 5; another one becomes the nearest (listed).
- `gitGraph`: upwards (`BT`) becomes top to bottom (listed). Of the settings only the name and the order of the main branch are read (`mainBranchName`, `mainBranchOrder`). A commit with an `id` and a message shows the `id`; the message goes into its documentation. A commit without an `id` gets no number of its own. The `parent` of a `cherry-pick` is not kept (listed).
- `packet`: where ranges leave a gap or overlap (listed) the fields still follow each other, with the number of bits as written. Of the settings `bitsPerRow` becomes "Bits per row".
- `eventmodeling`: a step without a source comes from the last step before it that makes sense (UI or processor → command → event → read model → UI or processor); `rf` begins anew. The namespace of an event (`Loans.BookReturned`) becomes its stream; the other kinds of steps keep the whole name. The format of the data (`` `json` ``) is not kept; any other syntax is listed as not understood.

- Requirement diagram: colours (`style`, `classDef`, `:::`). An element cannot derive or copy a requirement; such a relationship becomes "Traces to" and is listed in the result.
- C4: sprites, tags, links, colours, the legend and layout settings (`Update…`, `LAYOUT_…`, `SHOW_LEGEND`, `Lay_…`) and the direction hints of relationships (`Rel_U` and the like; `Rel_Back` is turned round). The descriptions of boundaries, deployment nodes and relationships go into "Documentation" and are not shown on the diagram.
- What a PlantUML file has beside the C4 macros (`actor`, `database`, `cloud`, `A --> B`, notes…) is read as well: what has a counterpart becomes a box or relationship of C4; clouds, folders and the like become custom shapes, joined with plain connectors.
- Cloud architecture: the `T`, `B`, `L`, `R` of a line only decide the direction of the layout and what stands before what, they do not fix its ends; the icons of groups and `align` are not kept.

### Bulk testing

A whole folder can be run without opening a browser: every diagram goes through import, validation (structure and diagram rules), layout and the drawing plan, and statistics are printed at the end.

```
npm run import:corpus -- <file or folder> [more…] [--out <folder>] [--report <report.json>] [--quiet]
```

- The report contains: how many diagrams were imported, the number of each diagram type, which were not imported and why, how often each kind of "skipped / approximated" occurred, the layout time (median, 95%, slowest), the few largest diagrams.
- `--out` saves the document imported from each file as a `.uml.json`, which can be opened in the Studio to look at it.
- When a file makes the program fail, produces a document that is not valid, or cannot be laid out, the exit code is 1 and the file names and errors are listed.

## 11. Language and theme

The toolbar switches between Traditional Chinese and English (the page is reloaded; unsaved work is restored from the automatic backup); "Dark" switches to the dark theme, and the diagram is redrawn in the colours of the theme.
The fill and line colour of an element can be chosen from the theme tokens in the property form, so the colours change with the theme.

## 12. Embedding a diagram in another page

`UmlDiagram` is a stand-alone Bricks4Agent component; give it the document JSON and it draws:

```js
import { UmlDiagram } from './uml/components/UmlDiagram/index.js';

new UmlDiagram({
    document: doc,            // the *.uml.json object
    diagramId: 'd_domain',    // omitted = the first diagram
    notation,                 // uml/notation/uml2-notation.json
    rules,                    // uml/model/diagram-rules.json
    editable: false,          // view only
}).mount('#host');
```

In a JSON page definition (ToolPageDefinition) it is `{ "type": "component", "component": "UmlDiagram", "options": { … } }`,
after it has been registered with `ComponentFactory.register('UmlDiagram', UmlDiagram)`.

## 13. Diagram types: families beside UML, and the ER diagram

Uml4Agent has UML 2.0 at its core and also takes in other diagrams that have a clearly specified notation. Diagram types are classified in two ways:

- **Notation family**: UML, ER model, BPMN, SysML (only its requirement diagram so far), C4 model. A family has a mark (UML, ER, BPMN, SysML, C4), which means that a diagram of this type is validated by the rules of that standard and drawn with the legend of that standard.
- **Functional category**: Structure & data, Architecture & deployment, Process & state, Interaction, Requirements, Organisation & hierarchy, Planning & schedule, Circuits & logic, General & blocks, Ideas & notes, Charts, Business analysis, Space & equipment.

Not every diagram type belongs to a notation family: of the diagrams in sections 14 to 19 only BPMN, the requirement diagram and the C4 diagram do; the others are listed under a functional category only and have no mark either.

The "Add diagram…" menu on the toolbar lists the families first (`UML › Class diagram`, `ER model › ER diagram (crow’s foot)`, `ER model › ER diagram (Chen)`),
and then the functional categories (`Structure & data › Class diagram · UML`, `Structure & data › ER diagram (crow’s foot) · ER`). The same diagram type is the same whichever side it is chosen from; the mark after it tells you which family it belongs to.

The mark also appears in:

- The list of diagrams: `Lending · ER diagram (crow’s foot) · ER`.
- The palette: the small text after the name of each entry. Note and Note anchor exist in every family and go with the diagram they are on; custom shapes and plain connectors belong to no family and have no mark.
- The status bar: when a diagram holds items from outside the family (custom shapes, plain connectors), it shows "N item(s) outside UML". The diagram is still valid; this only reminds you that it is not purely a diagram of that family.

The mark is in the interface only; it is not drawn into the diagram and does not appear in exported image files.

### ER diagram (crow's foot)

Sample: "ER, crow’s foot — Library lending" under "Samples…".

| Item | How it is drawn | Property form |
|---|---|---|
| Entity | A table: the name on top, below it one row for every attribute, with the columns aligned — the keys it belongs to, name, type (with the default value), `NN` (required); the name of a primary key is bold | "Attributes", one per line, with the keys written in front |
| Weak entity | The same, with rounded corners | Turn on "Weak entity" |
| Relationship | A line between two entities, with the cardinality drawn at each end; the text on the line is the name of the relationship | "Cardinality at the source", "Cardinality at the target" |
| Non-identifying relationship | A dashed line (an identifying relationship is a solid line) | Turn off "Identifying" |

How the attributes are written:

```
PK id : int
FK memberId : int
PK,FK loanId : int
UK cardNumber : char(10) not null
name : varchar(80) not null
takenOn : date = CURRENT_DATE not null
```

The keys are `PK` (primary key), `FK` (foreign key), `UK` (unique key); several can be written, separated by commas; the type can be left out. `= default` and `not null` can follow (required, marked `NN` on the diagram; a primary key is required anyway and need not say so).

The cardinality at the two ends:

| Option | Symbol drawn at the end |
|---|---|
| Exactly one | Two short bars |
| Zero or one | A circle and one short bar |
| One or many | One short bar and a crow's foot |
| Zero or many | A circle and a crow's foot |
| Not shown | No symbol |

A newly drawn relationship is "Exactly one" to "Zero or many" (one-to-many). A relationship can only join two entities, and it can also lead back to the same entity (for example, the manager of an employee is an employee too).
An ER diagram has no UML relations (association, generalization…), and a class diagram has no entities: the rules of the two families are not mixed. To add a comment to an ER diagram use a note; to place pictures such as a database or a cloud use custom shapes.

A `/` in front of an attribute makes it a derived attribute (computed from other data, for example `/age : int`); `[*]` after the type makes it a multivalued attribute (for example `phones : varchar(20) [*]`).

### ER diagram (Chen notation)

The second diagram type of the ER family is **an optional, other way of drawing**: the model is exactly the same (the same entities, attributes, relationships, cardinalities); it is only drawn differently.
Sample: "ER, Chen notation — Library lending" under "Samples…".

| Item | How Chen notation draws it |
|---|---|
| Entity | A box, with the name inside |
| Weak entity | A double box |
| Attribute | An ellipse, joined to the entity by a line; arranged automatically round the entity, keeping clear of the directions of the relationship lines |
| Key attribute (PK) | The name is underlined; the partial key of a weak entity has a dashed underline |
| Derived attribute (`/name`) | A dashed ellipse |
| Multivalued attribute (`[*]`) | A double ellipse |
| Foreign key attribute (FK) | **Not drawn** — the relationship itself already expresses it |
| Relationship | A diamond in the middle of the line, with the name written inside |
| Identifying relationship (to a weak entity) | A double diamond |
| Cardinality | `1` or `N` written at the two ends; when both ends are many, the source end is written `M` |
| Total participation | The stretch from the entity to the diamond is drawn as a double line: it means that every instance of that entity takes part in the relationship (when the cardinality at the other end is "Exactly one" or "One or many") |

How to get a diagram in Chen notation:

- **Add**: choose `ER model › ER diagram (Chen)` under "Add diagram…". The palette is the same as that of a crow's foot diagram (entity, note, relationship…); what is placed is drawn the Chen way.
- **Switch**: with nothing selected, the property form holds the properties of the diagram, and there "Notation" switches between "Crow’s foot" and "Chen".
  The model, the positions and the routing of the connectors do not change; only the sizes of the entities are reset (a table and a box differ in size). After switching you usually need to press "Auto layout" once, because the attribute ellipses need more room.
- **Side by side**: the same entity can be on a crow's foot diagram and on a Chen diagram at the same time; change it on one side and the other side changes with it.

Differences in handling: the attribute ellipses cannot be dragged one by one; their positions are decided by the program (they are arranged again after an entity is moved or a relationship is changed); clicking an ellipse is the same as clicking its entity, clicking a diamond the same as clicking that relationship.
The `1` / `N` at the two ends of a relationship can be dragged somewhere else.

### Converting between ER diagrams and SQL

When the current diagram is an ER diagram, the "**Code**" tab on the right shows what this diagram looks like written as SQL: one `CREATE TABLE` for every entity.

| Control | What it does for an ER diagram |
|---|---|
| Language / SQL dialect | ANSI SQL, PostgreSQL, MySQL / MariaDB, SQLite, SQL Server. They differ in how names are quoted, which type a column without a type gets, and how the foreign keys of tables that refer to each other are written |
| Upload icon | **Import `.sql` / `.ddl` files**, several at once; merged into the current ER diagram |
| Export | Downloads one `.sql` file |
| Options | The scope of the conversion: the entities of the whole document, or only those on the current diagram |
| Import folder, Write back to folder | Not offered for SQL |

With nothing selected the preview is the whole script; with an entity selected it shows only the table of that entity. As soon as the diagram changes, the preview changes with it.

**Diagram → SQL**

- Attributes become columns: the type is output exactly as it is written on the diagram (types are not converted between dialects); a column without a type gets the default type of the dialect, with a comment at the end of the script.
- `PK` becomes `PRIMARY KEY`, `UK` becomes `UNIQUE`, required (and a primary key) becomes `NOT NULL`, a default value becomes `DEFAULT`.
- A relationship becomes a `FOREIGN KEY`, placed in the entity at the "many" end. **Which columns they are is found by name**: if the primary key of the other side is called `id` and the other entity is called `Member`,
  `memberId` (or `member_id`) is looked for; if that is not found, a column with the same name as the primary key (`isbn`), and then a column that ends in one of them (`homeBranchId`).
  Columns marked `FK` come first, and a column belongs to one relationship only. When the names do not show it, fill in "Key columns" in the form of the relationship: `origin -> code` (several columns are separated by commas).
- When a relationship is "Exactly one" at the parent end, the foreign key column is `NOT NULL` automatically — the child end must have a parent.
- **When the entity has no corresponding column at all** (common in conceptual models; a diagram in Chen notation does not draw foreign keys in the first place), the relationship brings the column along by itself:
  it uses the primary key of the other side, named after the other entity (`Member_id`), with a comment `-- column added:` at the end of the script.
  If it is an identifying relationship and the child end is a weak entity, this column becomes the first part of the primary key of the child end.
  It is not brought along automatically only when the entity **does have** columns marked `FK` and yet none of them fits — that means one of them is the right one, only the name does not show it, and you are to specify it on the relationship.
- A relationship that is "many" at both ends has no column to go in: one more table is produced, made up of the primary keys of both sides.
- A multivalued attribute likewise produces one more table (the primary key of the entity plus that value); a derived attribute is not written into the table (it is computed), with a comment at the end.
- Tables are output in the order of reference (the referenced one first). When two tables refer to each other, one of the foreign keys is added at the end with `ALTER TABLE` instead (SQLite does not support that, so it stays written inside the table).
- What cannot be written (the other side has no primary key, the foreign key column is not found…) is not forced together: there are `-- not written:` comments at the end of the script, and the top of the tab also tells you how many places there are.
- Names are quoted only when necessary (they contain a space, are a reserved word, or start with a digit).

**SQL → diagram**

Reads `CREATE TABLE` (columns, types, `NOT NULL`, `DEFAULT`, and the primary, unique and foreign keys written on a column or at table level) and `ALTER TABLE … ADD` (a key or a column).
Every dialect is read alike: names can be written with `"…"`, `` `…` ``, `[…]`; the schema in front of a table name is dropped.

- When a table name is the same as an existing entity, **that entity is updated**; otherwise one is added; entities and relationships the script does not mention are not touched, and nothing is deleted. The whole import is one undo step.
- A foreign key becomes a relationship, drawn from the referenced table to the table that holds the foreign key: when the foreign key is `NOT NULL` the parent end is "Exactly one", otherwise "Zero or one";
  when the foreign key itself is unique the child end is "Zero or one", otherwise "Zero or many"; when the foreign key lies wholly within the primary key it is an identifying relationship (solid line) and the child end is marked as a weak entity.
- **Reading back the SQL the tool wrote itself changes nothing**. Something changes only where the script differs from "what the diagram would be written as": a column that is unchanged keeps its original attribute;
  an end of a relationship changes only when the foreign key becomes required / not required or unique / not unique (SQL cannot tell "One or many" from "Zero or many", so the "One or many" you drew is not changed).
  What the diagram brought along by itself — the foreign key columns brought along by relationships, the tables of many-to-many relationships and of multivalued attributes — is recognised when read back and does not become new attributes or entities; derived attributes and multivalued attributes are not deleted either because the SQL does not have them.
- The other statements (`INSERT`, `CREATE INDEX`, `SET`, check constraints, auto-numbering…) have nothing to do with the structure of tables and are not read; the import result lists, by kind, how many were skipped.

Importing a `.sql` with the "TXT" upload button on the toolbar is another use: every file becomes **a new ER diagram**, and the existing entities are not touched (see section 10).

Limitations: unique keys of several columns, check constraints, indexes, `ON DELETE` actions and auto-numbering have no place on the diagram and are skipped on import (and listed);
the constraint names of foreign keys are not kept and are always `fk_table_column` on output; there is no feature that compares two structures and produces an `ALTER TABLE` migration script.
At most 1,500 tables and 2,000 foreign keys are imported at once; you are told about the rest (see section 10).

## 14. Diagrams for other purposes: hierarchy chart, organisation chart, logic circuit, Gantt chart

These four diagram types belong to no notation family, and in the "Add diagram…" menu they appear under functional categories only: `Organisation & hierarchy › Hierarchy chart`, `Organisation & hierarchy › Organisation chart`,
`Circuits & logic › Logic circuit`, `Planning & schedule › Gantt chart`. Their elements and lines all have kinds (item, position, gate, task…) and are not arbitrary shapes,
so they have rules, forms and auto layout of their own. Each has a sample document.

### Hierarchy chart

Use: site maps, work breakdown, classification, any structure of "levels above and below".

- An "Item" is a rounded box; a "Parent of" line is drawn from the upper level to the lower level and has no arrowhead.
- **An item can have only one parent**, and the lines cannot lead round in a circle either — a violation is refused, with the reason explained.
- The children of the same parent share one horizontal bar (the routing of the lines is orthogonal by default).
- **Grow the tree with the keyboard**: select an item and press `Tab` to add an item below it; the whole tree is tidied automatically and you go straight into naming it; `Shift+Tab` adds one on the same level beside it.
- "Auto layout" arranges the whole diagram as a tidy tree: one row for every level, each parent centred above its children.

### Organisation chart

The same as the hierarchy chart, but every box is a "Position": three lines — name (bold), title, department / unit; blank ones take up no room.

- With "Vacant" turned on, the box is dashed.
- Besides parent and child there is also the "Dotted-line report": a second reporting line, drawn dashed, which can have a text; it does not count in the structure of the tree, so the limit of "only one parent" does not apply to it.

### Logic circuit

| Tool | How it is drawn |
|---|---|
| AND / OR / NOT / NAND / NOR / XOR / XNOR gate, buffer | Each has its own shape; those that invert (NOT, NAND, NOR, XNOR) have a small circle at the output |
| Input, Output | A label with a pointed tip; the tip points towards the circuit / is entered from the circuit |
| D, JK, T, SR flip-flop | A box, with the pin names written inside; the clock pin has a small triangle, the inverted output (Q̄) has a bar over its name |
| Function block | A box with pins of your own (multiplexer, decoder…): fill in the input and output pins in the form, separated by commas; a name that starts with `/` is an inverted pin |
| Wire | From an output pin to an input pin |

- **Wires attach to pins**: dragging with the wire tool from one part to another connects the output of the source to "the next free input" of the target. An input can take only one wire; when the inputs are all taken, the wire is refused.
  To change the pin, drag the end of the wire along the edge of the part, or change "Pin at the source" / "Pin at the target" in the form of the wire.
- The number of inputs of a gate is changed in the form (2 to 8; an inverter and a buffer always have 1).
- Wires run orthogonally and round other parts automatically; where one output branches there is a dot; where the wires of different outputs cross there is no dot (meaning they are not joined).
- "Auto layout" arranges from left to right: every part to the right of the parts that drive it.

For now this only draws the circuit; logic values are not computed, and there is no truth table.

### Gantt chart

Positions in a Gantt chart are **decided by dates**, not placed freely: one row for every task; the left edge of the bar is the start date, its length the number of days. So it has no "Auto layout".

| Item | Description |
|---|---|
| Task | Start date, end date (that day included), done (%), assigned to. The filled part of the bar is how much is done, and the assignee is written after the bar |
| Milestone | Has only one date; drawn as a diamond |
| Summary task | A task with subtasks under it: drawn as a bracket whose extent is decided by the subtasks (its own dates do not count); how much is done is the average of the subtasks weighted by length |
| Dependency ("Precedes") | Drawn from one row to another, meaning that the latter has to wait for the former. Kinds: Finish to start (FS, the default), Start to start (SS), Finish to finish (FF), Start to finish (SF); a lag in days can be added |

Handling:

- **Add**: click the "Task" or "Milestone" tool, then click on the chart — the day you click on is the day it starts; the row you click on is the row it is inserted before.
- **Change the dates**: drag a bar left or right (in whole days); drag the left or right edge of a bar to change its length; or use the arrow keys `←` `→`, one day at a time; the dates can also be filled in directly in the form (`YYYY-MM-DD`).
- **Change the order**: the arrow keys `↑` `↓` move a row up or down within the same level.
- **Subtasks**: select a row and press `Tab`, and it becomes a subtask of the task above it; `Shift+Tab` moves it out again. Dragging a summary task takes the tasks under it along.
- **Scale**: with nothing selected, the form holds the properties of the chart — the time scale (days / weeks / months), the width of a day, whether weekends are marked, the status date (a line is drawn after that day).

The "Issues" tab points out: an end date earlier than the start date (an error; it is blocked); dates that do not respect a dependency (a warning; it is not blocked — a plan may well be inconsistent for a while).

Not available for now: working out dates automatically from the dependencies, a working calendar (holidays; the import counts them, the diagram does not remember them), resource load.

## 15. Everyday diagrams: flowchart, block diagram, mind map, timeline, kanban board, network diagram

These six are diagrams that are common in both Visio and Mermaid and that UML does not have. They belong to no notation family, and in the "Add diagram…" menu they are listed under functional categories:
`Process & state › Flowchart`, `General & blocks › Block diagram`, `Ideas & notes › Mind map`, `Planning & schedule › Timeline`, `Planning & schedule › Kanban board`, `Architecture & deployment › Network diagram`. Each has a sample document.

### Flowchart

| Item | Description |
|---|---|
| Step | The palette has one tool for every kind of step: Process, Decision, Start / end, Data (input / output), Document, Predefined process, Database, Connector, Preparation, Manual input, Manual operation |
| Flow | An arrow between two steps; orthogonal by default. The line style, the arrowheads at the two ends and the text on the line are all changed in the form |
| Lane | A column (or a row) that stands for a role or a department; a step belongs to the lane it is placed on |
| Boundary | A dashed box that rings several steps together |

- **The kind of a step is a property**: after it has been placed it can be changed to another shape under "Kind of step" in the form; the connections are not affected.
- The size of a step adjusts to its name; a long name wraps automatically.
- **Auto layout**: without lanes, in levels from top to bottom; with lanes, every step goes in the row of "how many steps into the flow it is" and in the column of its own lane; the lanes are next to each other and as long as the whole flow.
  A boundary in a lane has the rows it goes through to itself; other steps of these rows stand beside it. When the "Orientation" of the lanes is changed to horizontal, the flow runs from left to right instead. Lines that would pass through other steps are changed automatically to route round them.

### Block diagram

Blocks (box, rounded box, ellipse, diamond, triangle, hexagon, cylinder, cloud, arrows in the four directions) plus plain connectors. Blocks can be joined to each other directly with the "Plain connector"
(line style, arrowheads and text as you choose); no custom shape is needed. Here too the shape can be changed afterwards in the form.

### Mind map

- It uses the "Item" and "Parent of" of the hierarchy chart, drawn differently: rounded topics, curved branches, spreading out to the left and right of the central topic.
- Select a topic and press `Tab` to grow a subtopic and name it straight away; `Shift+Tab` grows a topic on the same level. The positions are tidied again every time.
- "Auto layout" divides the branches of the central topic evenly between the left and the right side.

### Timeline and kanban board

Both are diagrams of "column after column": the columns of a timeline are **periods**, and in the columns are **events**; the columns of a kanban board are **columns**, and in the columns are **cards** (name, ticket, assigned to, priority).

- Drag a card (or an event) to another column and it belongs to that column; drag it between two cards and it goes between them. After it is dropped the whole board tidies itself: cards as wide as the column, even spacing, every column the same height.
- The left-to-right order of the columns is their left-to-right order on the diagram: drag a column to the other side of another column and the order has changed.
- Text that is too long wraps; the card gets taller, not wider.

### Network diagram

- **Network device**: router, switch, firewall, server, workstation, laptop, printer, cloud / Internet, storage, access point, phone. The icons have a fixed size, with the name below.
- **Network link**: a line between devices, orthogonal by default and without arrowheads; the line style can be changed (for example, dashed for wireless), and text such as the bandwidth can be written on the line.
- **Boundary**: a dashed box that marks out a network segment or a zone; the devices placed inside belong to it.

These icons are simple pictures drawn by this tool itself, not the icon set of any vendor.

## 16. Charts: pie, bar and line, radar, Sankey, tree map

What these five look like is decided by **numbers**. They belong to no notation family and are listed under `Charts` in the "Add diagram…" menu; each has a sample document.
Positions follow from the content: there are no coordinates and there is no "Auto layout"; dragging changes the order or what an item belongs to. Notes and custom shapes can still be placed freely.

### Pie chart

What share of the whole each part has, for example the kinds of media in a library (`Charts › Pie chart`).

| To do this | Do this |
|---|---|
| Add a slice | The "Slice" tool; it goes in where you click. Its value is filled in under "Value" in the form; the slice is as large as its share of the sum |
| Change the order | Drag a slice, or use the arrow keys; the order runs clockwise from the top |
| Ring, values | With nothing selected: "Ring (open middle)" and "Write the values" in the form of the diagram |

- The share is written in the slice, or beside its name where the slice is too narrow; names stand outside and are moved apart, with a thin line back to the slice, where they are close together.
- Items whose value is 0, negative or missing have no slice and do not count for the sum; they stand in dashed boxes below the chart.

### Bar and line chart

The values of one or more series over the same categories, such as the loans of every month (`Charts › Bar and line chart`).

| To do this | Do that |
|---|---|
| Add a series | Three tools: "Bars", "Line" and "Area". "Drawn as" in the form changes one into another afterwards; a chart may mix them, for example bars and a line for the target |
| Give the values | "Values" of the series, separated by commas, in the order of the categories: `3, 5, -, 4`. `-` is no value: that place stays empty, and a line is broken there |
| Give the categories | With nothing selected: "Categories" in the form of the diagram, one per line. Without any they are counted: 1, 2, 3 … |
| Horizontal, stacked | In the form of the diagram. "Horizontal": bars from left to right; "Stacked": on each other instead of side by side, negative values on the other side of the zero |
| Change the value axis | The ticks are round numbers by themselves. "Value axis from" and "Value axis to" only make the range larger, they never cut data off; with bars or areas the zero is always on the axis |
| Write the values | "Write the values" in the form of the diagram. What there is no room for is left out; the data stay as they are |

- **Order**: drag a bar before or behind another series, press an arrow key while it is selected, or drag the series onto a name in the legend. The colour belongs to the series and stays with it.
- Lines are always drawn over bars, whatever the order is.
- A new series begins with a value for each category (from the middle of the axis); change them into yours.
- The legend appears where one is needed and can be switched off. A single series has none: its name is written at the value axis.
- Long names of categories wrap; when there is still no room, only every second one is written, every third …
- Positions and sizes follow from the data, so nothing can be stretched and there is no "Auto layout".

### Radar chart

How several things do on the same list of points, one axis for each point (`Charts › Radar chart`).

| To do this | Do that |
|---|---|
| Choose the axes | "Axes" in the form of the diagram, one per line; the first points up, the others follow clockwise |
| Add something to compare | The "Series" tool. "Values" are in the order of the axes; `-` is no value, and the line is broken there |
| Change the scale | The middle is 0, the outermost ring a round number. For marks from 1 to 5, set "Value axis from" to 1 and "Value axis to" to 5 |
| Change the rings | "Rings as polygons"; off = circles |

- Drag a series onto a name in the legend to change the order, or use the arrow keys.
- With many axes the whole chart grows until their names are clear of each other; with still more only some of them are written.
- Fewer than three axes are drawn as well, but there is no shape to see: a bar chart suits them better.

### Sankey diagram

How much flows from where to where, such as where a budget comes from and what it is spent on (`Charts › Sankey diagram`).

| To do this | Do that |
|---|---|
| Add a node | The "Node" tool |
| Add a flow | Drag with the "Flow" tool from one node to another. "Amount" in the form is its value; the ribbon is as thick as that |
| Show the total of a node | "Write the values" in the form of the diagram: what comes in or what goes out, the larger of the two, behind the name |
| Make a ribbon stand out | It has the colour of the node it comes from, as a light wash; "Line colour" gives it another, "Line width" draws its edges |

- The column a node stands in follows from the flows and cannot be chosen. Within a column nodes can be dragged up and down or moved with `↑` `↓`; where another order lets less cross, that one is used.
- A flow to an earlier node runs back below the whole diagram. A flow cannot lead to the node it comes from.
- A flow without an amount counts as 1, and no number is written on it.
- Nothing warns you when what comes in is not what goes out: the bar is as high as the larger of the two, and part of its other side stays empty.

### Tree map

What a whole consists of and how much each part is: every item is a rectangle, as large as its value (`Charts › Tree map`).

| To do this | Do that |
|---|---|
| Add an item | The "Item" tool: click in a rectangle and it goes into that item; outside all of them it is on the top level |
| Add one after the other | Select an item: `Tab` adds one inside it, `Shift+Tab` one beside it, ready to be named (as in the mind map) |
| Give the value | "Value" in the form. An item that holds others is worth their sum; its own value does not count |
| Move it into another item | Drag the rectangle there. One with a heading takes it in; one that held nothing yet gets a heading |

- **An item with no value and nothing in it is drawn as small as can be seen** (at least 18 px each way where there is room); that is not its size. The same goes for values that are too small.
- Every item on the top level has a colour, and what is in it has the same. When there is only one, it is a plain frame and the items one level below have the colours.
- Rectangles are set from large to small, and their places follow from the values: within a level they cannot be swapped.
- A name that does not fit is shortened or left out; the item can still be selected, and the form shows the whole name.
- Headings and gaps take room too, so rectangles within one item compare exactly, those in different items only roughly.

## 17. Business analysis: matrix, quadrant chart, Wardley map, Cynefin framework, cycle, process steps, pyramid, funnel, Venn diagram, cause-and-effect diagram

These ten are listed under `Business analysis` in the "Add diagram…" menu; they belong to no notation family, and each has a sample document. Their picture, too, **follows from their content**: there are no coordinates and there is no "Auto layout";
dragging changes the order, what an item belongs to or its values, and the whole diagram is arranged again when it is dropped. Notes and custom shapes can still be placed freely, and plain connectors can join them to the items.

The cycle, the process steps, the pyramid and the funnel use the same element, the "Stage" (a name and the text under it), so the same stages can be drawn in another way: with nothing selected, the form of the diagram has "Drawn as",
which switches between the four. The stages themselves do not change.

### Matrix (SWOT, Ansoff)

Points sorted into a few cells to be compared: SWOT, the Ansoff matrix, an analysis of stakeholders (`Business analysis › Matrix (SWOT …)`). The sample document holds one of each of the first two.

| To do this | Do that |
|---|---|
| Add a point | The "Bullet point" tool: it belongs to the cell you click and goes where you click. Long text wraps |
| Add a cell | The "Cell" tool; cells fill the grid from left to right and from top to bottom |
| Move | Drag a point to another cell, or between two points of the same one; drag a cell onto another and it takes its place |
| How many columns | "Cells side by side" in the form of the diagram (blank is 2) |
| Titles of columns and rows | "Titles above the columns" and "Titles left of the rows" in the form of the diagram, one per line; `-` leaves one out |

- A new matrix is a SWOT with one point in each cell: change the text and it is yours.
- Arrow keys: `↑` `↓` change the order within a cell, `←` `→` lead to the cell before or after; with a cell selected they move the cell.
- Cells cannot be resized: those of a row are equally high, as high as the fullest one needs. A colour belongs to its cell, not to the place; you can choose your own in the form.

### Quadrant chart (priorities, BCG)

Things on a square by two scales, with four fields that say what to do about them: priorities, a BCG portfolio, risks (`Business analysis › Quadrant chart (BCG …)`).

| To do this | Do that |
|---|---|
| Add a point | The "Point" tool: it stands where you click |
| Move | Drag it, or press the arrow keys (0.01 at a time); for exact numbers fill in "Across" and "Upward" (0 to 1) in the form |
| Show a third quantity by size | Fill in "Value": the point becomes a bubble whose area goes by the value, the larger ones behind. "Write the values" in the form of the diagram puts the numbers behind the names |
| Names of the quadrants and axes | The form of the diagram: "Names of the quadrants", one per line, in the order top right, top left, bottom left, bottom right (`-` = none); each axis has a name for either end |

- Names are put beside their points by themselves, never on another name or point. Where points crowd, their names stand in a column on either side, with thin lines leading to them; when there is no room at all, the square grows.
- A point without a position stands in the middle.

### Wardley map

What a value chain is made of, how much of it the user sees (upwards) and how far each part has evolved (to the right): the ground for deciding what to build, buy or outsource (`Business analysis › Wardley map`).

| To do this | Do that |
|---|---|
| A user or a need | The "Anchor" tool: a name in bold, nothing else |
| A component | The "Component" tool: a circle with its name. Dragging it changes "Visibility to the user" and "Evolution", the arrow keys by 0.01 |
| What needs what | The "Needs / flows to" tool, from the upper one to the lower one. In the form it can be made a flow (an arrow) and be given a text |
| How one comes by it | "Sourcing" in the form: build, buy or outsource — a ring around the circle, each stronger than the one before |
| Where it is moving to | "Evolves to" (0–1) in the form: a dashed arrow to that place. "Inertia" adds a short thick bar beside it |
| Other names for the phases | "Phases of evolution" in the form of the diagram, one per line; there need not be four |

- The marks that are used are explained below the map, the others are not listed.
- The diagram decides the way of a link (a straight line); there are no bend points. Names find their places by themselves: never on another component or name, and off the lines where they can be.

### Cynefin framework

What you have to deal with, sorted into five domains by whether cause and effect can be seen; each domain has its own way to act (`Business analysis › Cynefin framework`).

| To do this | Do that |
|---|---|
| Add something | The "Situation" tool: it belongs to the domain you click |
| Another domain, another order | Drag it, or press the arrow keys: `↑` `↓` change the order within a domain and lead over its border at the end, `←` `→` lead to the domain beside it. Or choose "Domain" in the form |
| Nobody knows yet where it belongs | Put it into "Confusion" in the middle; what has no domain stands there too |
| Something changes its domain | The "Move" tool, from one card to another: a dashed arrow that can say why. It goes around the cards in between |

- The domains grow with their cards, which stand in rows from the top and never on each other. The borders are soft curves, not the axes of a chart.
- The names of the domains and the ways to act (probe – sense – respond …) are fixed English words from the legend file `business-notation.json`.

### Cycle

For a process that repeats itself, such as plan, do, check, improve.

| Item | Description |
|---|---|
| Stage | Rounded boxes of one size, clockwise from the top of a ring; the name is bold, with the text under it |
| Arrows | From each stage to the next along the ring; drawn automatically, they cannot be selected |
| Adding, reordering | Place (or drag) it between two stages on the ring and it goes between them; the arrow keys move it one place on or back |

With more text the boxes grow, and the ring with them, so the arrows can always be seen. Two to twelve stages read best.

### Process steps

For a process from left to right without branches (with branches, use a flowchart).

| Item | Description |
|---|---|
| Stage | A chevron with the name inside and the text below; the first one has a straight back |
| Rows | What is wider than about 1000 pixels goes on in further rows, all about equally long |
| Adding, reordering | On the left half of a chevron it goes before that one, on the right half after it |

### Pyramid

For levels that rank above one another.

| Item | Description |
|---|---|
| Stage | Layers of equal height, the first at the top. A name stands in its layer where it fits, otherwise to the right at the end of a line; the text always stands to the right |
| Upside down | "Upside down (on its tip)" in the form of the diagram |
| Adding, reordering | Place (or drag) it between two layers |

### Funnel

For a number that gets smaller step by step, such as from the people who saw a poster to those who became members.

| Item | Description |
|---|---|
| Stage | Its upper edge is as wide as its value; name and value stand inside, or to the right where they do not fit |
| Value | Entered in the form of the stage. Without any values the funnel narrows evenly; a single stage without one is as wide as the stage before it and shows no number |
| Percentages | "Share of the first stage in %" in the form of the diagram |

### Venn diagram

For what several sets have in common.

| Item | Description |
|---|---|
| Set | A translucent disc: two side by side, three and more on a ring. Up to five sets have a part in the middle that all of them share |
| Overlap | Only a text, written in the middle of the area that belongs to exactly these sets |
| Which sets it belongs to | Those whose discs overlap where it is placed; the form has a switch for every set as well |
| Size | The areas are to scale only when **every** set has a "Size"; if one has none, all discs are equal |
| Order of the sets | Drag a set along the ring to another place |

- Four and more discs cannot show every combination: of four, two opposite ones have no area that belongs to them alone. The text then stands beside the discs, at the end of a line, with the sets it is about (`A ∩ C`).
  A text that is too long for its area also goes beside the discs.
- When a set is deleted its overlaps stay and belong to the remaining sets.

### Cause-and-effect diagram

For finding the causes of an effect (fishbone or Ishikawa diagram).

| Item | Description |
|---|---|
| Effect | The item without a parent: the head, on the right. With several of them each is a fish of its own, one below the other |
| Category | A child of the effect: a box at the end of a slanted bone, from the tail to the head, by turns above and below |
| Cause | A child of a category: a level bone with the text on it. What causes a cause is written smaller, on a twig beside the bone, and can be divided further and further |

- It uses the "Item" and "Parent of" of the hierarchy chart and the mind map; a new diagram begins with an effect and four categories.
- **It grows from the keyboard**: select an item and press `Tab` to add one under it and name it straight away; `Shift+Tab` adds one on the same level.
- Placed on the head or the spine an item becomes a category, on the box of a category a cause of it, on the text of a cause a cause of that; between two causes it goes between them, and away from the fish it is another effect. Dragging works the same way.
- Arrow keys: a cause moves up or down one place; a category moves left or right along its side, and up or down to the other side.
- The bones are the "Parent of" lines: they can be selected and given another colour and width. A cause has no box, so its line colour is that of its bone and its fill lies behind the text.

## 18. Processes, requirements and architecture: BPMN, SDL, audit diagram, Git graph, event model, user journey, requirement diagram, C4 diagram, cloud architecture

BPMN, the requirement diagram (SysML) and the C4 diagram each belong to a notation family and carry its mark; the others are listed under functional categories only. Each has a sample document.

### BPMN diagram

What it is for: showing a business process — who does what, in which order, where it branches or waits, and which messages are exchanged with others.
Under `BPMN › BPMN diagram` (also listed under `Process & state`); the sample is "BPMN diagram — a cake to order".

| Item | Description |
|---|---|
| Pool, Lane | A pool is a participant, a lane a department or role in it; the name runs up the left side. A step belongs to what it is placed on. For somebody whose inside is not shown, an empty pool is enough |
| Event | Four tools: start (thin ring), intermediate (catching or throwing, double ring), end (thick ring). Choose message, timer, error … under "Trigger" and the ring gets a mark: outlined when it catches, filled when it throws or ends |
| Task | A rounded box. "Kind of task" (user, service, manual …) puts a mark in the top left corner; repetition, a collapsed sub-process and compensation put one at the bottom; a call of a process defined elsewhere has a thick border |
| Sub-process (expanded) | A large rounded box with its name at the top; put its steps into it |
| Gateway | A diamond, five tools: exclusive (×), inclusive (○), parallel (+), complex (∗), event-based (a pentagon in a ring). The name stands outside |
| Data, Text annotation, Group | Data comes as object, input, output and store; an annotation is text with a bracket on its left; a group is a dash-dotted frame that only marks something and owns nothing |
| Sequence flow | A solid line with a filled arrowhead between events, tasks, sub-processes and gateways. "Condition": conditional puts a small diamond at the start, default a slash; the condition itself is the name of the line |
| Message flow | A dashed line, a small circle at the start and an open triangle at the end: joins pools, or events, tasks and sub-processes of another pool |
| Association | A dotted line, at least one end is data or an annotation. With the "Direction" to the target it has an open arrowhead: which way the data goes |

- **Boundary event**: drag an "Intermediate event (catching)" onto the border of a task or sub-process; it then belongs to it and moves along. With "Does not interrupt" the ring is dashed.
- **Lines that break the rules are refused**: a sequence flow never leaves an end event, enters a start event or joins data; a message flow does not join a gateway, leaves only events that throw or end and enters only events that start or catch. When the kind of an event is changed while lines are there already, they stay and the Issues tab says so.
- **Lines and names make room by themselves**: a sequence flow leaves ahead and enters from behind, the branches of a gateway that lead up or down leave at its upper and lower corner, a message flow runs straight and takes the gap beside what is in its way.
  The name of an event or gateway stands below it and moves above or beside it when a line leaves there. Once you have fixed an end, added a bend or moved the text of a line, it is yours.
- **Auto layout**: all pools share one set of columns, a column being "how many steps into the flow"; the longest way runs in a straight line with the branches above and below it. Lanes lie against each other and fill their pool, an empty pool becomes a narrow band, data and annotations stand next to their step.
  Set the "Orientation" of a pool to vertical: its lanes stand upright as well and the whole process runs from top to bottom. With several pools the first one that has steps in it decides.

Not checked: whether a sequence flow leaves its pool, whether the two ends of a message flow are in different pools, and whether a trigger fits the kind of event. There are no choreography or conversation diagrams.

### SDL diagram

What it is for: showing which signals a process waits for in each state, what it does then and which state comes next — a protocol, a door lock.
Under `Process & state › SDL diagram`; the sample is "SDL diagram — a ticket gate".

| Item | Description |
|---|---|
| SDL symbol | One tool each: start, state, input (a notch on the right), output (a point on the right), task, decision, save, procedure call, procedure start, procedure return, create request, stop, connector |
| Flow | The arrow of the flowchart |

- Below a state come the inputs it waits for; each is a way of its own and ends at the next state. A state may be on the diagram several times: one symbol each, with the same name.
- The kind can be changed afterwards under "Kind of symbol" in the form. The names of a procedure return and a stop stand outside the symbol.
- "Auto layout" runs from top to bottom; ways that are not joined to each other are kept apart, from left to right.

These are the symbols commonly used for SDL processes (ITU-T Z.100), not checked against the standard; the grammar of SDL is not checked either.

### Audit diagram

What it is for: showing how documents, files and checks pass through a piece of work, for internal control and audit papers.
Under `Process & state › Audit diagram`; the sample is "Audit diagram — checking a supplier's invoices".

| Item | Description |
|---|---|
| Step, Flow, Lane, Boundary | As in a flowchart |
| Audit symbol | One tool each: tagged process and tagged document (a black corner), multiple documents, manual file, clerical operation, transaction file, tape, disk storage, merge file, extract file, sort, check (✓), keying, display |

- The small symbols (manual, merge and extract file, tape, sort, check) have their name outside; it moves aside when a line leaves there.
- The black corner only says that there is a remark; write the remark as a note and join it with a note anchor.
- "Auto layout" runs from top to bottom; with lanes every step stays in its lane, and the lanes lie against each other.

The symbols are drawn by this tool the way they are commonly drawn; they were not checked against any standard.

### Git graph

What it is for: showing how the branches and merges of a project came about. It is a drawing; no Git repository is read. Under `Process & state › Git graph`; the sample is "Git graph — Releases of a catalogue site".

| Item | What it is |
|---|---|
| Branch | A lane, with the name in a box at its start |
| Commit | Every commit has a place of its own in time, **in one order across all branches**. Kinds: normal (dot), reverse (crossed), highlight (square), cherry-pick (cherries) |
| Tag | Filled in in the form of the commit, written in a small box above it |
| Branch off / merge | A line between two commits; which of them is the older one is decided by their order in time, whichever end it is drawn from. To the first commit of a branch it is where the branch starts; to a branch that has commits before it it is a merge, and that commit gets a double ring by itself; to a cherry-pick it is dashed |

- The commits of one branch are joined by themselves; no line has to be drawn for that.
- Drag a commit sideways to change its place in time, into another lane to put it on that branch; the arrow keys do the same. Drag the name of a branch to change the order of the lanes.
- The program finds the way of the lines, clear of other commits and of text; to join a line to another commit drag one of its ends. Lines cannot lead round in a circle; such a line is refused.
- With nothing selected, "Direction" in the form turns the graph from top to bottom.

### Event model

What it is for: telling what happens in a system from left to right, in the manner of event modeling. Under `Process & state › Event model`; the sample is "Event model — Reserving a book".

| Item | What it is |
|---|---|
| Step | A tool for each kind in the palette: UI, processor, command, read model, event. The kind stands above the name and has a colour of its own; every step has a column to itself |
| Lanes | They follow from the kind of step: UI and processors on top, commands and read models in the middle, events below |
| Stream | Filled in in the form of an event; every stream has a lane of its own, events without one share a lane |
| Example data | Text of several lines in the form, written under the name. It only explains; its format is not checked |
| Flow | An arrow between two steps; it runs between the lanes and never through another step |

- Drag sideways to change the order. A step stays in the lane of its kind wherever it is dropped; **an event dropped in the lane of another stream belongs to that stream**.
- Any kind of step can lead to any other; whether the story makes sense is not judged.

### User journey

What it is for: laying out from left to right what somebody goes through to get something done, to see which steps go well and which do not. Under `Requirements › User journey`; the sample is "User journey — A first loan".

| Item | What it is |
|---|---|
| Section | A heading over a few tasks; the tasks of one section share its colour. A task may also stand in no section (grey) |
| Task | The name in a box, and a face under it: its height is the score from 1 to 5, the higher the better, and the look on it changes with the score; a line joins the faces in order |
| Actors | Names in the form of the task, separated by commas. Everybody has a row of dots below the chart that shows which tasks they take part in, with the name on the left |

- The places follow from the content, so there is no "Auto layout". **Drag a task sideways to change the order, under another section to put it there; drag it up or down to change the score.** The arrow keys `↑` `↓` change the score as well, `←` `→` the order.
- A new task gets the score of the height you click at; among the names it gets 3.
- Drag the heading of a section and the whole section moves with its tasks.
- An actor is only a name, not an item of the diagram; to rename somebody use "Find and replace".

### Requirement diagram

Lists the requirements a system has to meet, and how requirements relate to each other, to the design and to the tests (the requirement diagram of SysML 1.x).
Sample: "Requirement — the vaccine fridge of a clinic" under "Samples…".

| Item | How it is used |
|---|---|
| Requirement | A box: its kind («requirement», «functionalRequirement»…) and name on top; under the line its id, text, risk and verification. What is not filled in is not shown |
| Element | A block, a document, a test case…: whatever satisfies or verifies a requirement. "Element type" in the form is its keyword; without it the keyword is «element» |
| Contains (⊕) | Drawn from the larger requirement to a part of it; the ⊕ is at the larger one. A requirement belongs to one other at most, and never round in a circle |
| Derived from, Copy of | Drawn from the derived one (or the copy) to the original; both ends must be requirements |
| Satisfies, Verifies, Refines | Drawn from the element (or a requirement) to the requirement, where the arrowhead is |
| Traces to | Only says that two are related: requirements and elements at either end |

- A long text wraps: the box becomes taller, not wider.
- "Auto layout" puts what contains, is satisfied or is derived from above; the parts of one requirement share a bar.
- A requirement diagram holds requirements and elements only, no classes or use cases. To point at one of those, write its name on an element and where it is found in "Document reference".

### C4 diagram

Describes a software system with one set of boxes: who uses it, which applications and databases it is made of, what is inside them, where they run (the C4 model).
Sample: "C4 — the cake orders of a bakery" under "Samples…", with two diagrams, the system context and the containers.

| Item | How it is used |
|---|---|
| Person, Software system, Container, Component | A box with its name, what it is and its technology in square brackets (`[Container: C#]`), and a description. Every kind has its own colour; "External" makes it grey; a fill you choose yourself goes first |
| Database, queue | Choose "Shape" in the form: a cylinder (database) or a cylinder on its side (queue). The texts stay the same |
| Boundary | A dashed box round what belongs to one system, company or container; its second line says what it bounds |
| Deployment node | A solid box: a server, a runtime, a phone. One can stand inside another |
| Relationship | Drawn from the one that uses to the one that is used; the text says what for, and the line below it, in square brackets, with what technology. "Both ways" gives it an arrowhead at both ends |

- System context, container, component, deployment and dynamic diagrams are one type here; they differ in what you put on them. Nothing checks that a diagram stays on one level.
- "Container" is the word of the C4 model for an application or a database that runs on its own. It is neither a Docker container nor a box to put things in.
- The text of a relationship wraps. When the middle of the line is taken by a box or another text, it moves along the line to a free place; drag it to move it further.
- C4 says what a box tells, not how it looks: the shapes and colours are choices of this program. No key is drawn beside the diagram; use a note when you need one.
- What you copy to another diagram is a new box that only has the same name; changing one does not change the other.

### Cloud architecture

Shows which services of a cloud (or of your own data centre) a system uses and how they are joined. It belongs to no notation family.
Sample: "Cloud architecture — the online reservations of a library" under "Samples…".

| Item | How it is used |
|---|---|
| Service | One tool on the palette for every kind: server, database, disk, cloud, internet, function, container, queue, storage, cache, load balancer, gateway, user, mobile device, monitoring, identity. The icon has a fixed size and its name below; "Kind" in the form can be changed later |
| Boundary | A dashed box round an account, a network or a region; one can stand inside another |
| Junction | A small dot where three or more lines meet |
| Network link | The line between services, junctions and boundaries: right-angled and without arrowheads at first; line style, arrowheads and text can be changed. To choose the side of an icon it leaves at, use "Source connection side" and "Target connection side" in the form, or drag the end of the line |

- The middles of the icons are in line with each other on the grid of 10 px, so with "Snap" on, services side by side are joined by straight lines.
- **No icons of vendors**: those of AWS, Azure and Google Cloud belong to the companies and are not here. These are simple drawings made for this program. They stand for a role ("this is a database"), not for a product.
  When you have the right to use a set of icons, make them custom shapes (section 9) and join them to the other services with a plain connector.

## 19. Special purposes: packet diagram, railroad diagram, JSON & YAML diagram, electrical circuit, floor plan, rack diagram

These six belong to no notation family; each has a sample document.

### Packet diagram

What it is for: saying which bits of a message or a header each field takes. Under `Structure & data › Packet diagram`; the sample is "Packet diagram — A shelf sensor's message".

| Item | What it is |
|---|---|
| Field | Boxes one after the other, as wide as they have bits; above each the numbers of its first and last bit (from 0) |
| Bits | Filled in in the form of the field. The numbers are worked out: put a field in between and all that follow move on |
| Bits per row | In the form of the diagram, with nothing selected; empty means 32 |

- A field that does not fit in a row goes on in the next one: the cut edges are dashed, the name stands in the largest piece, the other pieces have it in faint italics.
- Of a field that takes five rows or more only the first two and the last are drawn, with "⋮" for those between; the numbers go on correctly.
- Drag a field or use the arrow keys to change the order.

### Railroad (syntax) diagram

A grammar drawn as tracks: every way from the left end to the right one is something the grammar allows. For the syntax of a query, a file format, the options of a command (`Structure & data › Railroad (syntax) diagram`).

A "Grammar rule" has a name and a "Definition". The track is drawn from the definition alone; change the text and it is drawn again:

| In the definition | Meaning | Drawn as |
|---|---|---|
| `"text"` or `'text'` | exactly this text | a rounded box |
| `name`, `<a name>` | another rule (in angle brackets when the name has blanks) | a square box |
| `A B` or `A , B` | one after the other | boxes in a row |
| `A \| B` | one of them | branches below each other |
| `[ A ]` or `A?` | may be left out | a way over it |
| `{ A }` or `A*` | any number of times, also none | a way back under it, and one over it |
| `A+` | at least once | a way back under it |
| `( A )` | a group | |
| `A - B` | A, but not when it is B | in italics in a box |
| `? words ?` | said in words | a hexagon |
| `(* … *)`, `/* … */` | a comment | not drawn |

- A definition may have many lines. A track that gets too long goes on in the next row by itself.
- **A definition that cannot be read does not disappear**: it is shown as typed in a dashed box, the character where reading ended is underlined in red, and its line and place are given.
- The rules stand one below the other; drag them or press `↑` `↓` to change the order.
- A hyphen inside a name belongs to the name (`local-part`); a `-` that takes something away has a blank beside it.

### JSON & YAML diagram

A piece of JSON or YAML as cards that show what holds what: a settings file, what an interface returns, sample data (`Structure & data › JSON & YAML diagram`).

| To do this | Do that |
|---|---|
| Add data | The "Data (JSON or YAML)" tool, then paste the text into "Content" in the form. There is no need to say which of the two it is |
| Leave a part folded | "Folded parts" in the form, one path per line: `address`, `branches[0].hours`, `["a key with blanks"]`; `$` is all of it |
| Another order | A diagram may hold several pieces of data, one below the other; drag them or press `↑` `↓` |

- A map or a list is a card with a row for every key; the items of a list are counted from 0, as in a path. A map or a list within it is another card further right, joined by a line.
- What is empty reads `{ }` or `[ ]`; what is folded only says how much there is, such as `{ 3 }`.
- A text that would be a number, `true` or `null` without its quotes keeps them (`"0071"`). Four lines of a text are shown at most; the form has all of it.
- **What cannot be read does not get lost**: it stands in a dashed box as it was typed, the place where reading ended underlined in red and named by line and character. Most often a comma is missing.
- Of YAML the blocks by indentation, texts over several lines behind `|` and `>`, comments, `&name` and `*name` and several documents separated by `---` are read; keys that are lists or maps themselves (`? `) are not.
- The content may have 100,000 characters. Of very much data the first 1,200 rows are drawn; the rest is given as a number.

### Electrical circuit

How a battery, switches, resistors and transistors are wired together (`Circuits & logic › Electrical circuit`).

| To do this | Do that |
|---|---|
| Part | 27 kinds, each with a tool of its own. The name is numbered by kind (resistor `R1`, capacitor `C1`, transistor `Q1`); the "Value of the part" (`10 kΩ`) is written under it |
| Turn a part | "Turned" in the form; the text stays upright and the wires follow the terminals |
| Wire | Drag with the "Wire" tool from one part to another: it joins the terminal nearest to where you pressed to the one nearest to where you let go (one that has wires already can take more) |
| Another terminal | Select the wire and drag its end to another terminal (of the same part or of another), or change "Pin at the source" / "Pin at the target" in the form |
| Several wires joined | Lead them to the same terminal, or place a "Junction" (a dot) first and lead them all to it |

- Wires run at right angles and go round the parts and their names. **A dot means joined**: there is one where wires that are joined part, and none where wires only cross; as long as there is room, wires that are not joined are kept apart instead of running on top of each other.
- A wire always ends at a terminal; it cannot be led to the middle of another wire — put a junction there.
- "Auto layout" arranges from left to right, which is a start; habits such as "supply at the top, ground at the bottom" are yours to follow. Bends you add by hand are joined as they are, not at right angles ("Arrange… › Reset connector" undoes them).
- The symbols are the common ones (in the style of IEC 60617 where two are in use); they have not been checked against the standard. This only draws the circuit: nothing is simulated, and the wiring is not checked.

### Floor plan

Rooms, walls, doors, windows and furniture seen from above: the layout of an office, a classroom, a shop (`Space & equipment › Floor plan`).

| To do this | Do that |
|---|---|
| Room | The "Room" tool; stretch it to the size you want. The name and the "Area" (text of your own, such as `24 m²`) are written inside; when a table is to stand in the middle, set "Place of the name" to the top or the bottom |
| Two rooms that share a wall | A wall is exactly one step of the grid (10 px) thick: let the edges of the two rooms overlap by one step |
| Partition, extra wall | The "Wall" tool: a solid bar; stretch it to its length, across or upright |
| Doors and windows | Door, double door, sliding door, window, passage. Put it on a wall and the wall under it is cut; its direction is "Turned" in the form |
| Furniture | Desk, chair, bookshelf, counter, sink, stairs, lift … 22 kinds, simple plan views. They can be turned and stretched; a name, if there is one, is written below |

- **What lies on top of what is fixed**: rooms at the bottom, then walls, then doors and windows, furniture on top, whatever order they were added in.
- A room does not "hold" anything: when it is moved, the furniture in it stays. To move them together, select them together or make a group.
- Do you keep dragging the room instead of the furniture? Add a layer in the "Layers" tab, move the furniture to it and lock the one below, where the rooms, walls and openings stay.
- The positions are what this diagram says, so there is no "Auto layout". There is no scale on the drawing and areas are not computed; the sample uses 40 px for a metre.

### Rack diagram

The racks of a server room and the devices in them, from the front (`Space & equipment › Rack diagram`).

| To do this | Do that |
|---|---|
| Rack | The "Rack" tool; its height (U) is in the form, 24 by default. Racks stand side by side on one floor, and the numbers on the left count from the bottom |
| Place a device | The "Rack device" tool: it goes into the rack and the unit you click on. Its height (U) and its type (server, switch, patch panel, UPS …) are in the form |
| Move a device | Drag it; or press `↑` `↓` for the next place it fits, `←` `→` for the next rack |
| Change the order of the racks | Drag a rack, or select it and press `←` `→` |

- "Position" is the lowest unit a device takes. A device without a position stands in the lowest free place.
- **Nothing disappears for want of room**: a device whose place is taken, or that would stick out of the rack, is drawn in the nearest free place with a dashed outline; one for which the whole rack has no room is drawn below the racks.
- The type decides the colour and the small sign on the right; you can also choose a colour of your own.
- Positions follow from the units, so there is no "Auto layout" and nothing to stretch.
