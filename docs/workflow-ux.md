# Workflow UX

This file is the design standard for the workflow editor, the node panels, the canvas, the wires, and the run view. Follow it for all new work on these parts. The owner approved each rule in this file. Do not ask the owner about these rules again.

The code does not follow all of these rules yet. `docs/todo.md` section "Workflow UX redesign" lists the steps that move the code to this design. Where a code fact in another doc differs from this file, the other doc describes the current code. Use this file for new work.

## 1 Core idea

"Name the work. Draw the flow. The system does the rest."

The owner makes three kinds of decisions:

- What each step must do.
- How the steps connect.
- What the workflow gives back.

The system makes all other decisions and shows each one as a fact. A non-obvious choice is available under Advanced. Advanced starts closed.

Why: The owner wants the fewest controls that do the most work. Many current settings came from the code model and not from a user need. A good design takes the obvious decisions for the user.

## 2 Surfaces

- The canvas is the map. It shows the shape of the workflow and its health.
- The panel is the specification in edit mode. The panel is the record in run mode. Both modes use the same sections in the same order.
- The panel shows as a card near the clicked node. [shell-ux.md](shell-ux.md) section 5 sets the card rules.
- The focus view is a dialog of the standard dialog size. It shows long or rich content: the prompt editor, the code editor, the full agent transcript, a file, or a full value.
- The Results layer shows what a run gives back: the workflow outputs, the files, and the links.

Why: Edit mode and run mode show the same node. The layout must not change between them. Only the content changes.

## 3 Information layers

Each fact has one layer where the owner changes it. Other layers show the fact read-only, with a link to its home.

| Layer | Purpose | Edit mode | Run mode |
| :--- | :--- | :--- | :--- |
| L0 Side panel | What needs me | Name, trigger mark | Status, "waiting for you" first, time |
| L1 Run bar | The whole workflow | Name, version, unsaved dot, Run | Status, elapsed time, cost, Cancel or Resume, Results |
| L2 Canvas | Shape and health | Node name, type icon, data names, input state dots, one summary line | Node status, time, one line of output |
| L3 Card | One step in full | Specification | Record |
| L4 Large card | Long or rich content | Prompt editor, code editor | Transcript, file viewer, full value |
| L5 Results | What the run gave back | None | Workflow outputs, files, links |

Rules:

- A node card has a fixed size. It shows one line of output with an ellipsis.
- A wire label shows only on hover or selection.
- The full value is in the panel or in the focus view. One value does not show in three places at once.
- The Results layer opens from the run bar.

Why: The output text showed on the card, in the panel, and on the wire at the same time. Cards grew and covered other cards. The product rule says that nothing jumps.

## 4 Data rules

### 4.1 One name from the source

- The single output of an Agent node takes the name of the node. The node "Research" gives `research`. No output has the name `answer`.
- An Agent with output fields gives one output for each field. The owner names each field.
- Node names are unique in a workflow. The data name is the node name as an identifier. "Review report" gives `review_report`.
- A wire never renames data.
- A node rename changes its data name and every reference to it in later prompts, messages, and End outputs.

Why: A wire rename gave one value three names, for example `answer`, then `scan_results`, then `report`. The rename came from the code model. It was not a user need.

### 4.2 Open nodes and fixed nodes

- Agent, Human, and End are open nodes. A wire that the owner drops on an open node creates an input with the source name and type.
- The fixed nodes are Function and Workflow. They have a signature with slots. A wire fills a slot. The slot shows its source, for example `url ← video_link`. This is argument passing, not a rename.
- In a prompt, the owner inserts a connected input as a chip, for example `{research}`. The stored text stays plain `{name}`.
- A chip with no matching wire shows amber with the text "not connected".

Why: Structure is drawn on the canvas. Values are typed in the panel. One fact has one home.

### 4.3 Required and defaults

- An input without a default is required. An input with a default is optional.
- No Required switch exists.
- A scheduled run uses the defaults. No "scheduled values" exist. An input without a default on a scheduled workflow shows amber.

Why: The engine used the required flag only when no default existed. The default already holds the decision.

### 4.4 Input states

Each input has one of four states. Each state looks the same on the canvas and in the panel.

| State | Dot | Meaning |
| :--- | :--- | :--- |
| Wired | Filled | The value comes from a wire. |
| Typed | Filled with a ring | The owner typed a value in the panel. The code calls this a fixed value. |
| Default | Hollow | The default applies when no value arrives. |
| Missing | Amber | No source gives a value. The owner must act. |

Why: Missing and default looked the same before. Typed and wired looked the same before.

## 5 Decisions the system makes

| Old choice | System decision | Owner override |
| :--- | :--- | :--- |
| Required switch | No default means required | None |
| Output named `answer` | The node name | Rename the node |
| Wire rename | The source name | None |
| Agent tools | Come from the skills | Advanced |
| Prompt templates and "Based on" | Removed | None |
| Role names | Purpose labels. The `decision` and `embed` roles are hidden from Agent nodes. | Model section |
| Webhook path | Made from the workflow id. The panel shows the full URL, a copy button, and the auth note. | Advanced |
| Cron in UTC | A schedule picker, for example "Every day at 09:00", in the local time zone of the workstation | Custom cron |
| Scheduled values | The defaults | None |
| Human "Allow reject" | A review can always reject | None |
| Human prefill | The review form is the data it receives. The owner can edit it. | Extra questions |
| Function settings that the wires decide | Set from the wires | None |
| Function tuning values | Defaults | Advanced |
| Sub-workflow version | The latest version | Advanced: pin a version |
| Place of a new node | Below the selected node. Its panel opens. With no selection, the center of the visible canvas. | Drag the node |

## 6 Interaction rules

- Draw structure on the canvas. Type values in the panel.
- Click-to-edit applies only to names: the node name and the workflow name. Enter or blur keeps the change. Escape cancels. No tick or save icon is shown next to the field.
- A behavior setting is always an open field.
- Each change goes into the draft at once. Undo reverses it. Ctrl+S and the Save button create a version.
- Closing a tab with unsaved changes shows a warning.
- Labels go above fields. A switch has its label on the left.
- Each panel uses this section order:
  1. Name.
  2. What the node does.
  3. Inputs.
  4. Outputs.
  5. Advanced, closed, with a one-line summary, for example "2 skills, latest version".
- Prevent, then repair, then report:
  - Prevent: menus offer only valid choices. A wire drag lights up only the inputs that accept it.
  - Repair: check a field when it loses focus. Show one line under the field. Show a missing input at once.
  - Report: each saved problem goes to its field and to its node. A click on a canvas mark opens the panel at that field.
- When a run waits for the owner, or a long run ends, the UI notifies the owner and marks the workflow list.
- The selected node stays visible when its card opens.

## 7 Color

- Color shows status only.
- Red means broken or failed.
- Amber means "needs you": a missing value, or a run that waits for an answer.
- Green means done.
- A node type shows by its icon on a neutral card. No node type has its own color.

Why: The Human node was red, and red also means error. Start and End had the same green.

## 8 Node types

| Node | Specification in edit mode | Record in run mode |
| :--- | :--- | :--- |
| Start | Trigger: Manual, Schedule, or Webhook. Inputs: name, type, default. | Start values and the trigger that started the run |
| Agent | Task prompt with chips. Model by purpose. Skills. Output fields only when the node needs more than one output. | Transcript of steps and tool calls, outputs, files, time, tokens, cost, attempts |
| Human | Message. The data to review. Optional extra questions. | The request, the answer or the rejection, and the time |
| Function | Library item. Settings under Advanced. | Inputs, outputs, errors |
| Workflow | The workflow. Its inputs and outputs as slots. | The inner run status, with a link to open it |
| End | No settings. The panel lists the outputs that the wires bring. | The workflow result |

The End outputs are the outputs of the workflow. A Workflow node in another workflow shows them as its output slots.

## 9 Architecture rules

- The backend owns the workflow rules: port derivation, checks, defaults, and problem text.
- A saved version stores nodes with settings, and wires. It does not store ports. Ports are always derived.
- The editor gets ports, input states, and problems from `POST /api/workflow/check`. It sends the draft about 150 ms after the last change and keeps the last result on screen.
- The editor may add the input of a new wire at once, because its name and type equal the source. The check confirms it.
- The frontend keeps only the instant wire-drag rules: type match and no cycle.
- The workflow document has a schema version. One pure function upgrades an old version when the system reads it. Stored rows do not change.
- A problem has a node, a field path, and a severity: `error` or `missing`. No code reads a location from message text.
- Each side has one node-kind registry. Code does not switch on the node type in many places.
- One workflow view serves edit mode and run mode.
- The backend lists and serves the files of a run folder. It serves only paths inside the run folder.

Why: The frontend and the backend each had a copy of the rules. Each rule change had to happen twice, and the copies could drift.

## 10 Terms

| Term | Meaning |
| :--- | :--- |
| Specification | The panel content in edit mode |
| Record | The panel content in run mode |
| Open node | A node whose inputs come from wires: Agent, Human, End |
| Fixed node | A node with a signature of slots: Function, Workflow |
| Slot | A named input or output of a fixed node |
| Data name | The name of a value. It comes from its source. |
| Wired, typed, default, missing | The four input states in section 4.4 |
| Advanced | A closed panel section for non-obvious choices |
| Results | The layer with the workflow outputs, files, and links of a run |

