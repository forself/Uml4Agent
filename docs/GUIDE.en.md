# Uml4Agent User Guide

English | [繁體中文](GUIDE.md)

Uml4Agent is a diagramming tool with UML 2.0 at its core (built on Bricks4Agent). **A diagram is drawn from JSON, and it is saved as JSON** — every shape you see on the screen corresponds to an element or a relation
in the document (`*.uml.json`); there is nothing that "exists only on the screen".

- Start: `npm run dev` (frontend only, `http://127.0.0.1:8123`) or `npm run backend:run` (frontend + SQLite backend, `http://127.0.0.1:5080`)
- The 13 UML 2.0 diagrams are supported: class, object, package, component, composite structure, deployment, use case, activity, state machine, sequence, communication, interaction overview, timing
- Diagrams beside UML: ER diagram (crow's foot and Chen notation), hierarchy chart, organisation chart, logic circuit, Gantt chart, flowchart, block diagram, mind map, timeline, kanban board, network diagram (sections 13 to 15)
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
  stereotypes, documentation, the names of diagrams…; fields that identify things, such as ids and kinds, are not searched, so replacing cannot break the references between elements.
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

### Timing and communication diagrams

- Timing diagram: each lifeline is a row; states and changes are edited as text in the "Props" tab (see below); messages are dragged from one row to another, and the horizontal position is the time.
  The "Timeline notation" of a timeline can be switched to **value lifeline** (a single band, with the values written between the crossings; suited to the values of a bus). "Duration constraint", clicked at some time on a row,
  marks an interval starting there; its start, length and text are adjusted in the properties.
- Communication diagram: messages are dragged from one lifeline to another; if there is no link between the two yet, one is created automatically, and the sequence numbers are assigned automatically.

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
Interfaces, actors and interaction uses can be switched between the standard and the alternate notation under "Notation" (the ball of an interface, the «actor» box of an actor…).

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
| PlantUML: `.puml` `.plantuml` `.pu` `.iuml` `.wsd` | Every `@startuml … @enduml` section in the file |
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
| SQL: `.sql` `.ddl` (`CREATE TABLE`, `ALTER TABLE … ADD`) | One new ER diagram for every file: tables are entities, foreign keys are relationships. See section 13 |
| The C4 macros of PlantUML (`Person`, `System`, `Container`, `Component`, `Rel`, `…_Boundary`) | Component diagram: persons and databases use custom shapes, systems / containers are components with a stereotype, boundaries are packages |

Things to know:

- **Positions are not imported** (these two formats have no coordinates in the first place): sequence diagrams are laid out by meaning, the other diagrams by auto layout; a connector whose straight line would pass through other shapes is changed automatically to "Automatic" routing.
- A PlantUML file does not state which kind of diagram it is; the system judges from the content; what it cannot judge is listed in the result.
- A decision diamond shows no name in UML, so the question in the diamond of a PlantUML activity diagram is put into the guards of the branches (for example `[In stock? yes]`) and is also kept as the name of the decision node.
- A Mermaid `flowchart` is imported as a flowchart (not as an activity diagram); a node that is mentioned inside a subgraph belongs to that subgraph.
- Shapes that UML does not have, such as database, cloud, queue, folder and person, are drawn with the custom shapes of the shape library (see section 9); when the shape library does not have one, a UML element with a stereotype is used instead.
- The notes of a sequence diagram are placed at the right of the diagram; they do not stay beside their original messages.
- Styling (`skinparam`, colours, `classDef`, `style`) is always skipped.
- What cannot be imported yet (Gantt charts, pie charts, Git graphs, user journeys…) is left out; the result says so.
- Every diagram type can contain only the elements and relations its rules allow; what does not fit is listed, not forced in.
- When one diagram fails to be read, the others are imported all the same; the one that failed is listed in the result.

### How much can be imported at once

A very small text can describe a very large diagram (one line `a & b & … --> c & d & …` stands for thousands of lines), so there are limits that keep the tab from freezing.
**What is over a limit is not imported; the result says what it was, from which line on, and how much was left out.** Ordinary files are far below the limits.

| What | Limit |
|---|---|
| One file | 1,000,000 characters (of a Markdown file only the diagrams in it count, not the prose and not embedded pictures) and 500 diagrams; once all its diagrams together have 3,000 shapes or 4,000 lines, the remaining ones are not imported |
| One line of text | 10,000 characters |
| One diagram | 1,500 shapes (lifelines and notes included), 2,000 lines (in a sequence diagram: messages, `ref` and fragments) |
| Nesting | 60 levels; what is deeper is moved outwards |
| Automatic routing | When too many lines have to go around shapes, the rest are drawn straight |
| SQL | 1,500 tables, 2,000 foreign keys; the length of the file is not limited |

A file that reaches the limits takes a few seconds, and about ten when the names in it are as long as is allowed, too.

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

- **Notation family**: UML, ER model. A family has a mark (UML, ER), which means that a diagram of this type is validated by the rules of that standard and drawn with the legend of that standard.
- **Functional category**: Structure & data, Architecture & deployment, Process & state, Interaction, Requirements, Organisation & hierarchy, Planning & schedule, Circuits & logic, General & blocks, Ideas & notes.

Not every diagram type belongs to a notation family: the hierarchy chart, organisation chart, Gantt chart and logic circuit (section 14) and the flowchart, block diagram, mind map, timeline, kanban board and network diagram (section 15) have no family; they are listed under a functional category only and have no mark either.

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

Not available for now: working out dates automatically from the dependencies, a working calendar (holidays), resource load, importing the Gantt charts of Mermaid / PlantUML.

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
  When the "Orientation" of the lanes is changed to horizontal, the flow runs from left to right instead. Lines that would pass through other steps are changed automatically to route round them.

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
