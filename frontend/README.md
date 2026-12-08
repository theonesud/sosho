# Frontend

The design standard for the editor, the node panels, the canvas, the wires, and the run view is [docs/workflow-ux.md](../docs/workflow-ux.md). Where this file differs from it, this file describes the current code. Follow `docs/workflow-ux.md` for new work.

The `frontend/` folder is the browser user interface for sosho. The owner uses it to edit workflows on a canvas, start runs, and follow run progress. It calls the API under the `/api/workflow` path. The browser URL of a workflow is `/workflow/w/:id`.

Related documents:

- [docs/architecture.md](../docs/architecture.md): system-wide architecture.
- [docs/product.md](../docs/product.md): purpose, users, and UI taste.
- [docs/design.md](../docs/design.md): design system tokens, colors, shapes, and components.
- [docs/standards/design.md](../docs/standards/design.md): visual craft rules and Playwright visual verification procedure.
- [docs/todo.md](../docs/todo.md): open work.
- [backend/packages/workflow/README.md](../backend/packages/workflow/README.md): the workflow spec with node types and the save and run rules.

## Stack

Dependencies come from `frontend/package.json`:

- React 19 and React DOM.
- Vite with the React plugin.
- `@ui-sdk/react` and `@ui-sdk/core`. This is the only UI component library.
- `@dagrejs/dagre`. This is the only layout library. It lays out every graph from top to bottom.
- Zod. It validates data at the API boundary.
- TypeScript in strict mode.

The frontend uses no icon package. Icons are inline SVG paths in `frontend/shell/ui/`. The frontend bundles local variable fonts (`Inter Variable`, `JetBrains Mono Variable`, and `Source Serif 4 Variable`) per [docs/design.md](../docs/design.md) and loads zero external fonts. The motion rules in `frontend/shell/styles/` respect reduced motion.

## Commands

Run these commands from the repository root.

- `make up`: starts the Docker services. `workflow-api` serves the built UI on `http://127.0.0.1:3000`.
- `make up RELOAD=1`: starts the services and the Vite dev server with hot reload on `http://127.0.0.1:3000`. `workflow-api` moves to port 3001, and the Vite proxy adds the bearer token.
- If the dev server serves an old or empty module, run `./run.sh stop`, then run `make up RELOAD=1`.
- `pnpm --dir frontend build`: runs `tsc --noEmit`, then `vite build`.
- `make test FAST=1`: runs the repository checks and the Vitest tests, including the tests in `frontend/packages` and `frontend/shell`.

## Tests

The frontend has no browser tests. Vitest tests sit beside the code that they check. Run them with `make test FAST=1`. Agents visually verify UI changes at `http://127.0.0.1:3000` with the `playwright` MCP server per [docs/standards/design.md](../docs/standards/design.md) without adding automated browser tests. The test standard is in [docs/standards/testing.md](../docs/standards/testing.md).

## Layout

The frontend folder holds these parts:

- `main.tsx`, `app.tsx`, `packages.ts`: the entry point, the application shell, and the package list.
- `packages/workflow/`: the workflow package. Its folders are `model`, `api`, `scene`, `forms`, `parts`, `view`, `editor`, `run`, and `tabs`. `view/` holds `WorkflowView` with its edit mode and run mode. `editor/` and `run/` are thin pages that supply the data and the actions of one mode. They never import from each other. The Zod schemas sit in `model/schema`.
- `shell/`: the generic browser shell. Its folders are `frame`, `sidebar`, `hud`, `canvas`, `inspector`, `ui`, `lib`, `api`, `styles`, and `package.ts`.

The import rules are in [docs/architecture.md](../docs/architecture.md), section 11.4.

The test files sit next to the code that they check.

## Behavior

### Left panel

- The panel is 15 rem wide. Its collapsed rail is 3 rem wide. The widths come from the tokens `--panel-width` and `--panel-rail-width` in the styles of `frontend/shell/styles/`.
- The panel has two tabs: Workflows and Runs. The Workflows tab is the first tab.
- The Workflows tab shows one group for each workflow. The group header shows the workflow name. A click opens the latest version and expands its saved versions while closing other workflows. The version rows under the header list the saved versions, newest first.
- The group header has a menu with Rename, Duplicate, and Delete. Delete asks for confirmation. If the API returns 409, the dialog shows "This workflow has an active run. Cancel the run, then delete the workflow."
- A workflow row shows an amber dot when `waiting_runs` in the workflow list is above 0. The dot has the label "N runs wait for you".
- The Runs tab shows a count of waiting runs. The panel checks for waiting runs every 5 seconds.

### Heads-up display

The HUD floats at the top of the canvas. It holds these controls:

- The workflow name. A pencil icon appears on hover and on focus. A click opens an input. Enter or blur keeps the change. Escape cancels. The input has no save icon.
- Undo and redo. They show while the owner can edit. They are disabled when idle.
- Add node.
- `Ctrl+S` and `Cmd+S` save the draft, also while a field has focus, and block the browser save dialog (`isSaveKey` in `parts/shortcuts.ts`). Closing the tab with unsaved changes shows the browser warning (`useLeaveGuard` and `unloadBlocked`).
- The save icon button. It shows only when the owner has unsaved edits or the opened version is 0.
- The run button. It reads "Run" for a saved version and "Save and run" when the owner has unsaved edits. It saves the edit first, then runs it. It reads "Cancel" while a run is active and "Edit" after the run ends or stops.

Controls show only when the owner can use them. A hidden control does not take focus.

### Canvas and nodes

- The dagre layout places the nodes from top to bottom. A fresh open uses this layout. A fresh open is a page reload, a switch to another workflow, or a choice of another version.
- A plain left click on one node opens the floating right sidepanel. In edit mode it holds the node form. In run mode it holds the status, output, error, and human reply controls. The camera eases with the panel.
- Drag any node to move it. The drag starts after the pointer moves 4 px. A plain click still selects the node.
- A drag on a selected node moves the whole selection.
- A node inside a frame stays inside its frame. A frame drag moves its children.
- Nodes do not lift or scale during a drag. The cursor shows grabbing.
- A node drag or wire drag near the canvas edge scrolls the canvas.
- Moved node positions exist in memory only. They are never saved.
- Moved nodes keep their position through edits and saves. Unmoved nodes take the automatic position.
- Layout changes glide to their new positions. The glide covers edits, undo, redo, tidy layout, and frame expand or collapse. It uses `--duration-tween` and `--ease-out`.
- The run page also allows node drag. Node moves on the run page have no undo.
- Left drag on empty canvas box-selects. Shift+click, Shift+drag, and Ctrl/Cmd+drag add to the selection. Ctrl/Cmd+click toggles a node. `Ctrl/Cmd+A` selects all.
- Wheel pans up and down. Shift+wheel pans sideways. Ctrl/Cmd+wheel or trackpad pinch zooms about the cursor.
- Right drag, middle drag, and Space+drag pan. The cursor shows grabbing. On the read-only run page, left drag also pans.
- Right-click without a drag opens a context menu. The menu appears in the editor only.
  - Empty canvas:
    - Paste.
    - New node.
    - Select all.
    - Tidy layout. It clears all manual node positions. It is one undo step. Key `t` runs the same action.
  - Node: Copy, Paste, Duplicate, and Delete.
  - Wire: Delete wire.
- The context menu disables an item that cannot run.
- Camera moves ease. Reduced motion makes the camera jump.
- Copy and paste use `localStorage` under the key `sosho.clipboard`. Paste acts at once and opens no menu. Paste and duplicate skip Start and End nodes and show a toast. Call `useToast()` from `frontend/shell/lib/toast.tsx`. See [docs/design.md](../docs/design.md#toasts) for the tones.
- The zoom controls sit at the bottom right of the canvas. The Shortcuts button sits at the bottom left. It opens a popover that lists keyboard shortcuts only.

### Wires

- A wire that skips a rank follows the dagre route around the nodes. The route bends when nodes move.
- A wire to a target above or level with its source takes an S-path beside the nodes.
- The draft wire draws above the nodes.
- Drag from a wired input dot to lift that wire end.
- Drop the wire end on another input to reconnect it. Drop it on an open node to make the input with the name of the source. The open nodes are Agent, Human, and End.
- Drop the wire end on empty canvas to remove the wire. Each reconnect or removal is one undo step.
- Escape cancels a wire drag.
- During a wire drag, an input is invalid when the wire would have one of these faults:
  - A self-loop.
  - A missing port.
  - A type mismatch. This applies to Function and Workflow nodes only. An open node takes any type.
  - A cycle.
  - An open node that already has an input with the source name.
- An invalid input looks disabled and refuses the drop.
- The draft end snaps to the nearest valid input inside the drop radius.
- A wire that the drop would replace shows dashed in a warning color.
- A drop on an open node works on the whole card and on its input strip. The card gets an outline while the pointer is over it. The wire gets `to_port` equal to the last part of `from_port`. The editor never makes a wire that renames data.

### Ports and the draft check

The frontend does not derive ports. A stored version and the draft in the editor hold nodes with settings and fixed values only. They hold no `inputs` or `outputs`.

- `useDraftCheck` in `editor/use-draft-check.ts` sends the draft to `POST /api/workflow/check`. It sends at once for the first load of a version. It sends about 150 ms after the last change at other times.
- The hook ignores a stale answer. The last result stays on screen until a newer answer arrives. `parts/draft-check.ts` holds this logic as a pure reducer.
- The result has `problems`, `derived`, and `updates`. `derived` maps a node ID to its input and output ports. `withPorts` in `model/ports.ts` adds these ports to the draft nodes in memory. The canvas, the wire drag rules, and the panels read the ports from this view.
- The sub-workflow frames and the run page get their ports from one check of the stored version. The call is `api.portedVersion`.
- `draftOf` in `model/ports.ts` builds the body for save and check. It has schema 5 and no node ports.
- `withPorts` adds the input of a new wire to an open node at once. The name is the last part of `from_port` and the type is the type of the source output. The next check replaces it. The End node shows no outputs on the canvas, because they equal its inputs.
- The node-kind registry `model/kinds.ts` holds the label, the icon, the default settings, the unique flag, the open flag, the flag that shows outputs, the rerun flag, and the run lead block of each node type. Code does not switch on the node type for these facts.
- An input without a default is required. The start run dialog marks an input as required when its default is `null`.

### Node names

- The node title is the data name of the node. A new node gets a title that no other node has, for example "Agent 2".
- The title in the panel is an `InlineName`. It keeps a change on Enter or on blur. It calls `POST /api/workflow/rename-node` through `api.renameNode`. The answer replaces the draft with the `replace` action. This is one undo step. The backend rewrites each reference to the old name. A refused name shows the first problem message in a toast.
- The End panel has one section, Outputs. It lists each output that a wire brings, with its name, its type, and the link "from <node title> → <name>". A click on the link selects the source node and opens its panel. The list is read only. With no wire, the panel says "Connect a wire to End to make a workflow output."

### Start panel

- The title is an `InlineName`. The sections are Trigger and Inputs.
- Trigger is a segmented control with Manual, Webhook, and Schedule. Manual says "Press Run to start the workflow."
- Webhook shows `WebhookUrl` in `view/webhook-url.tsx`. It shows the full URL as read-only text with a copy button, and the hint "Send the API token in the Authorization header." The URL is the browser origin, `/api/workflow/hooks/`, and the path. The Advanced section has the field "Path". An empty path means the workflow id. The `webhook_conflict` problem shows on this field. `webhookUrl` in `model/trigger.ts` builds the URL.
- Schedule shows `SchedulePicker` in `view/schedule-picker.tsx`. The select "Repeat" offers Every hour, Every day, Every weekday, Every week, and Custom cron. The controls that follow depend on the choice. Hourly has the minute. Daily, weekday, and weekly have the time. Weekly also has the day of week. Custom cron has a cron field. A line below the controls says the schedule in plain words and the time zone, for example "Every day at 09:00, Asia/Kolkata". The functions in `model/trigger.ts` map each control to the structure and make this line.
- Picking Schedule sets the time zone from `Intl.DateTimeFormat().resolvedOptions().timeZone`. The Advanced section "Time zone" changes it. A cron problem shows on the cron field.
- The Inputs section has the hint "Values you give when the workflow starts." and the button "Add input". Each input is a summary row with the name, the type, and "default: <value>" when a default exists. When the trigger is Schedule, the row also shows `PortState` as default or missing. One row is open at a time. A new input opens at once with its name field focused. The open row has Name and Type side by side, the nested type editors, and Default. Problems from `problemsAt` show on the matching field.
- A scheduled run uses the defaults. The panel has no scheduled values.

### Agent panel

`editor/panel/agent-panel.tsx` has these sections in this order:

- Task: the `PromptEditor` for the user prompt, in `editor/panel/prompt-editor.tsx`. The text is plain `{name}` text. The Insert row has one chip for each input whose check state is `wired`. A click on a chip puts `{name}` at the cursor of the text area (`insertAtCursor` in `editor/panel/agent-logic.ts`). Below the text area, an amber chip "{name} not connected" shows for each input whose state is `missing`. The expand icon opens the focus dialog. Problems at `["settings", "user_prompt"]` show under the text area.
- Model: a select with no field label under the heading. The control keeps the accessible name "Model". It lists only the roles with `node` set to `true` (`nodeRoles` in `editor/catalog.ts`). It shows the role `label` and uses the role description as the hint. There is no prompt template.
- Skills: the chip picker with no field label under the heading. The controls keep an accessible name. Each chip shows the skill description in a tooltip.
- Outputs: `OutputFields` in `editor/panel/output-fields.tsx`. With no output fields, it says "Gives one output: <data name>." and offers the button "Add output fields". With output fields, each field is a summary row with the name and the type. The open row has Name and Type side by side. The plus icon adds a field. The remove icon removes it.
- Inputs: `InputValues` with `PortState`. The panel passes it in, so it shows before Advanced.
- Advanced: the system prompt and the extra tools. Skills bring their tools. The summary is "Nothing set" or text such as "System prompt set, 2 tools".

### Human panel

`editor/panel/human-panel.tsx` has these sections in this order. The panel has no Behavior section. A review can always reject.

- Message: the `PromptEditor`, as in the Agent panel.
- Data to review: a read-only list of the wired inputs, each with its state dot, its type, and its source. The reviewer can edit each value. `reviewRows` in `editor/panel/human-logic.ts` builds the list.
- Other inputs: `InputValues` for the inputs that no wire gives, for example a `{name}` in the message. It shows only when such an input exists.
- Extra questions: add or remove a question. Each question has a name and a type. The answers are outputs. A name that an input already has shows the problem "This name is already in use."

### Function panel

`editor/panel/function-panel.tsx` has these sections in this order:

- What it does: the select "Function" for the library item, with its description. A custom code item shows a preview and the button "Edit code".
- Inputs: `InputValues` with `slots` set. A wired slot shows its source, for example `url ← video_link`.
- Outputs: `OutputSlots` in `editor/panel/slot-lists.tsx` lists the output slots.
- Advanced: the tuning settings, each with its default as the hint. The summary is "Defaults" or "<names> changed". The items `make_list` and `convert_type` have no setting here. The backend derives their settings from the wire types.

### Workflow panel

`editor/panel/workflow-panel.tsx` has these sections in this order:

- What it does: the select "Workflow".
- Inputs: `InputValues` with `slots` set.
- Outputs: the End outputs of the chosen workflow, as read-only output slots.
- Advanced: the select "Version". A `version` of `null` means the node follows the latest version. The summary reads "Follows the latest version" or "Pinned to vN". The button "Use version N" shows when a pinned node has a newer version. The sub-workflow frame shows "Latest" for a node with no pinned version, and `useSubs` loads the latest version for it.

### Problems and errors

- The editor marks nodes and ports that have problems. A node with a problem shows a red border. Each port or node badge shows its messages in a tooltip.
- A problem has `node`, `port`, `wire`, `field`, and `severity`. The severity is `error` or `missing`. `marksOf` and `problemsAt(problems, nodeId, field, severity)` in `model/problems.ts` read these keys. No code reads a location from the message text. One exception exists. `problemsByField` in `forms/forms.ts` reads the field name from each message of a Human `reply_invalid` reply. That reply has no structure.
- `Field` in `shell/ui/controls.tsx` shows a label above the control, an optional hint, and an optional problem line. An error problem uses the danger color. A missing problem uses the warning color. `fieldProblem` in `model/problems.ts` picks the problem of a node and a field path.
- `Advanced` in `view/advanced.tsx` is a section that starts closed and shows a one-line summary. `PortState` in `view/port-state.tsx` shows one input state as a dot. The check result `sources` maps a node ID and an input name to `wired`, `typed`, `default`, or `missing`. The Inputs section of the edit panel shows `PortState` next to each input.
- The editor shows a callout named "Workflow problem" when the workflow has problems.

### Run view

- The run page draws the run from the stored `workflow` of the run detail. It reads the workflow version only when `workflow` is `null` (`drawnSource` in `run/run-facts.ts`).
- A run node card has a fixed size. It shows the status dot, the time, the cost, and one line of output with an ellipsis (`nodeLine` in `run/shape.ts`). Long values show in the panel and in the focus view.
- The panel shows the record in the section order of edit mode (`run/run-record.tsx`):
  - Start: the trigger and the start values.
  - Agent: the prompt as sent, the inputs, the outputs, the transcript, and the details (time, model, tokens, cost).
  - Human: the request, the data to review, and the answer or the rejection.
  - Function: the inputs, the outputs, and the error.
  - Workflow: the inner run status and a button to open the inner run.
  - End: the outputs.
- `FocusView` in `view/focus-view.tsx` is the focus view. `TextBlock` in `run/value-rows.tsx` opens a long value in it.
- The run bar shows the stop reason in plain words, the total tokens, the Results button, and a bell button. A failed run selects the failed node on open and centers the camera on it (`centerOn` in the canvas probe).
- The Results view (`run/results.tsx`) shows the workflow outputs first. Then it lists the run folder files with name, size, and time. A click opens a file in the focus view. Text and JSON show as text, images show inline, and other types give a download link. A text file above 1 MB gives a download link. The view shows loading, empty, and error states.
- The bell button asks for browser notification permission. It runs only from a click. When permission is granted and the page is hidden or not focused, a notice shows when the open run starts to wait for a person or ends (`noticeFor`).

### Save conflicts

- Save sends the latest known version as `base_version`.
- A 409 response shows the callout "This workflow changed elsewhere." It has one action, "Reload", which discards local edits.

### Undo

- Undo and redo keep up to 100 steps.
- Consecutive edits with the same merge key join one undo step.
- Undo and redo include node moves. One drag is one undo step.
- A node move does not mark the workflow unsaved.
- Escape during a node drag puts the nodes back.

## UI rules

These rules apply to every change in `frontend/`. The code follows each rule below.

Shell and layout:

- Use one left panel, one canvas, and one floating right sidepanel for the selected node.
- Use the two tabs Workflows and Runs in the left panel.
- Use a menu with Rename, Duplicate, and Delete for each workflow.
- Show the workflow name and the node title as text with `InlineName`. A pencil icon appears on hover and on focus. A click opens an input. Enter or blur keeps the change. Escape cancels.
- Use the word "node" in the UI.
- Show names in the UI. Do not show internal ids.
- Show the right-click context menu only in the editor. Disable an item that cannot run.
- Format dates and times in local time, for example "4:30pm 12 Jun".

Controls:

- Show a control only when the owner can use it.
- Use an icon button with a tooltip for an action.
- Use the `ui-sdk` tooltip for every tooltip. Do not use the `title` attribute.
- Paste acts at once.
- Triggers have no enable switch. A trigger is always live.
- Use a number input for number fields.
- Put each non-obvious choice in a closed Advanced section with a one-line summary.
- Do not show a run delete control.

Run button and run state:

- The run button runs the saved edit after it saves the current edit. It does not open a save prompt.
- The run button shows Cancel while a run is active. It shows Edit after the run ends or stops.
- Use the danger tone for a failed status. The Cancelled status has no strike-through.
