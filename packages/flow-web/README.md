# flow-web

`flow-web` is the browser user interface for sosho flows. The owner uses it to edit workflows on a canvas, start runs, and follow run progress. It calls the `flow-api` service under the `/api` path.

Related documents:

- [docs/architecture.md](../../docs/architecture.md): system-wide architecture.
- [docs/product.md](../../docs/product.md): purpose, users, and UI taste.
- [docs/todo.md](../../docs/todo.md): open work.
- [packages/flow/README.md](../flow/README.md): the flow spec with node types and the save and run rules.

## Stack

Dependencies come from `packages/flow-web/package.json`:

- React 19 and React DOM.
- Vite with the React plugin.
- `@ui-sdk/react` and `@ui-sdk/core`. This is the only UI component library.
- `@dagrejs/dagre`. This is the only layout library. It lays out every graph from left to right.
- Zod. It validates data at the API boundary.
- TypeScript in strict mode.

The package uses no icon package and no font package. Icons are inline SVG paths in `src/ui/primitives.tsx`. The motion rules in `src/styles/motion.css` and `src/styles/canvas.css` respect reduced motion.

## Commands

Run these commands from the repository root.

- `make up`: starts the Docker services. `flow-api` serves the built UI on `http://127.0.0.1:3000`.
- `make up RELOAD=1`: starts the services and the Vite dev server with hot reload on `http://127.0.0.1:3000`. `flow-api` moves to port 3001, and the Vite proxy adds the bearer token.
- `pnpm --filter @sosho/flow-web build`: runs `tsc --noEmit`, then `vite build`. The output goes to `packages/flow-web/dist`.
- `make test FAST=1`: runs the repository checks and the Vitest tests, including the tests in `packages/flow-web/src`.

## Browser checks

The browser checks in `e2e/` run through `playwright-core`. They need Google Chrome and a running stack. They are not part of `make test`.

- `pnpm --filter @sosho/flow-web exec tsx e2e/run-view.ts`: serves synthetic runs through `page.route` and a local event stream.
- `pnpm --filter @sosho/flow-web exec tsx e2e/sub-workflow.ts`: runs on the live `flow-api`. It makes workflows with the prefix `pw10_` and starts runs. It starts no model call.
- `pnpm --filter @sosho/flow-web exec tsx e2e/shell.ts`: runs on the live `flow-api`. It makes workflows with the prefix `pw14_`, then checks routes, controls, shortcuts, and workflow management.
- `pnpm --filter @sosho/flow-web exec tsx e2e/wire-drags.ts`: runs on the live `flow-api`. It makes one workflow with the prefix `pw13_` and drags five wires in a row. It starts no run and makes no model call.

The live scripts delete the workflows that they make. They cancel an active run first. The deletion also runs after a failure. The browser base URL is `http://127.0.0.1:3000`. Set `FLOW_WEB_URL` to change it.

## Layout

The `src/` folder holds these parts:

- `app.tsx` and `main.tsx`: the application shell and entry point.
- `route.ts` and `nav/`: client routes and the leave-page guard for unsaved edits.
- `workspace/`: the left panel, the heads-up display (HUD), the run button, and the rename control.
- `editor/`: the canvas, the node cards, the camera, and the node settings panels in `editor/panel/`.
- `run/`: the run view, run state, and the event stream.
- `state/`: the editor state, undo history, clipboard, and workflow operations.
- `layout/`: the dagre layout and drop targets.
- `derive/`: derives node ports and signatures from the workflow. It also holds the built-in function library.
- `problems/`: the problem marks shown on nodes and ports.
- `api/`: the HTTP client, the Zod schemas, and the API paths.
- `ui/`: shared primitives, form controls, and callouts.
- `styles/`: the CSS tokens, motion rules, and component styles.

The test files sit next to the code that they check.

## Behavior

### Left panel

- The panel is 15 rem wide. Its collapsed rail is 3 rem wide. The widths come from the tokens `--panel-width` and `--panel-rail-width` in `src/styles/tokens.css`.
- The panel has two tabs: Workflows and Runs. The Workflows tab is the first tab.
- The Workflows tab shows one group for each workflow. The group header shows the workflow name. A click opens the latest version. The version rows under the header list the saved versions, newest first.
- The group header has a menu with Rename, Duplicate, and Delete. Delete asks for confirmation. If `flow-api` returns 409, the dialog shows "This workflow has an active run. Cancel the run, then delete the workflow."
- The Runs tab shows a count of waiting runs. The panel checks for waiting runs every 5 seconds.

### Heads-up display

The HUD floats at the top of the canvas. It holds these controls:

- The workflow name. A pencil icon appears on hover. A click opens an input with a save icon.
- Undo and redo.
- Copy, paste, duplicate, and delete for the selection.
- Select all and the select tool.
- The save icon button. It shows only when the owner has unsaved edits or the opened version is 0.
- The run button. It reads "Run" for a saved version and "Save and run" when edits are unsaved. It saves the edit first, then runs it. It reads "Cancel" while a run is active and "Edit" after the run ends or stops.

Controls show only when the owner can use them. A hidden control does not take focus.

### Canvas and nodes

- The dagre layout places the nodes from left to right.
- A click on one node expands it into a card. The card holds the node form in edit mode. In run mode it holds the status, output, error, and human reply controls.
- Selection supports Shift+click, Shift+drag for a box, `Ctrl+A`, and the select tool.
- Copy and paste use `localStorage` under the key `sosho.clipboard`. Paste acts at once and opens no menu.
- The Shortcuts text button sits at the bottom left of the canvas. It opens a popover with the keyboard shortcuts.

### Problems and errors

- The editor marks nodes and ports that have problems. A node with a problem shows a red border. Each port or node badge shows its messages in a tooltip.
- The editor shows a callout named "Workflow problem" when the workflow has problems.

### Save conflicts

- Save sends the latest known version as `base_version`.
- A 409 response shows the callout "This workflow changed elsewhere." It has one action, "Reload", which discards local edits.

### Undo

- Undo and redo keep up to 100 steps.
- Consecutive edits with the same merge key join one undo step.

## UI rules

These rules apply to every change in `src/`. The code follows each rule below.

Shell and layout:

- Use one left panel and one canvas. Show node details on the node. Do not add an inspector panel.
- Use the two tabs Workflows and Runs in the left panel.
- Use a menu with Rename, Duplicate, and Delete for each workflow.
- Show the workflow name as text. A pencil icon appears on hover. A click opens an input with a save icon.
- Use the word "node" in the UI.
- Show names in the UI. Do not show internal ids.
- Do not add a right-click menu.
- Format dates and times in local time, for example "4:30pm 12 Jun".

Controls:

- Show a control only when the owner can use it.
- Use an icon button with a tooltip for an action.
- Use the `ui-sdk` tooltip for every tooltip. Do not use the `title` attribute.
- Paste acts at once.
- Triggers have no enable switch. A trigger is always live.
- Use a number input for number fields.
- Do not add an Advanced section to a node form.
- Do not show a run delete control.

Run button and run state:

- The run button runs the saved edit after it saves the current edit. It does not open a save prompt.
- The run button shows Cancel while a run is active. It shows Edit after the run ends or stops.
- Use the danger tone for a failed status. The Cancelled status has no strike-through.
