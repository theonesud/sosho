# Workflow Engine and Web Refactor Plan

Purpose: Specification for an agent to condense `packages/engine` and `packages/web`. Remove the showcase demo. Remove the structural causes of the defects in section 5 and section 6.

Read when: You execute the workflow engine and web refactor.

## 1 Invariants

Apply these invariants in every phase.

- Keep every file at 1000 lines or fewer. `bin/check-file-length.py` checks files only.
- Keep every function at 60 lines or fewer. Check functions by review.
- Write zero comments, unless `.config/comments-allow.toml` lists them. `bin/check-comments.py` checks this rule.
- Pin every dependency to one exact newest stable version. See `docs/standards/code.md` section 11.
- Do not use the following items on external data:
  - `any`
  - `!`
  - `@ts-ignore`
  - `@ts-expect-error`
  - `# type: ignore`
  - `cast`
  - `as`
- Do not weaken, skip, or delete a test to pass a check.
- If a test asserts wrong behavior, fix the test. State the reason in the commit body. See `docs/standards/testing.md` 6.3.
- These tests assert wrong behavior:
  - the reducer test "moves the entry when the entry node is deleted"
  - `canvas/link-rules.test.ts` trigger rule test
  - `run/run-state.test.ts` "lets a settled snapshot beat a lagging running event"
  - the `/design-ref` cases in `route.test.ts`
  - the `/design-ref` cases in `packages/engine/tests/test_web_ui.py:19`
- `packages/engine/tests/test_finished_chains.py:94` calls the removed `/live` route. `test_live.py:185-186` proves that the removal is intended. Delete that line.
- For every repaired defect, write a failing regression test first. See `testing.md` 5.1.
- After each phase, run `make fix`, `make test FAST=1`, and `pnpm --filter @sosho/web build`. Each command must exit with code 0.

## 2 Design Principles

State each principle with the defects that it removes. Defect identifiers come from section 5 and section 6.

1. One owner per concept. Each concept has one definition. Other modules import that definition. The concepts are:
   - node kinds
   - queue names
   - roles
   - run statuses
   - child workflow identifiers
   - event shapes
   - identifier pattern
   - human actions
   - trigger modes
   Removes duplication in E-S1 and W-S1.
2. Pure core, durable shell. These parts are pure functions with no `dbos` import:
   - graph scheduler
   - budget
   - status map
   - template parser
   - validation
   Only `execution/runflow.py` and `execution/nodes.py` call DBOS. Every clock, store, or settings read inside a `@DBOS.workflow` body runs in a step. A test asserts that the pure modules never import `dbos`. Removes E8 and E9.
3. Typed outcomes, no magic dict keys. These items are Pydantic models or Zod schemas with a discriminant:
   - node results
   - failures
   - waits
   - child results
   - events
   - progress
   Removes E7, E13, and W13.
4. Validate once, share the result. Save and run both use one validation entry point. This entry point returns a frozen checked workflow. The web mirrors engine rules through a contract test. It does not use hand copies. Removes E5, E6, E10, E11, W3, and W4.
5. Explicit lifecycles. Every resource that opens also closes on every path. Apply this rule as follows:
   - app lifespan uses `contextlib.AsyncExitStack`
   - event streams close in `finally`
   - subprocess groups die in `finally`
   - drafts die with their workflow
   - window listeners die on pointercancel and unmount
6. State carries its own freshness. A response or an issue list carries the key that it belongs to. The key is one of these:
   - workflow identifier
   - draft fingerprint
   - run attempt
   - request generation
   The user interface (UI) discards data whose key does not match. Removes W1, W5, W8, W12, and W13.
7. Never show internal identifiers. Create one `displayName` helper for each entity. The helper returns a human name or a kind-based fallback. Examples of fallbacks are "Untitled LLM step" and "Deleted workflow." Removes W19.

## 3 Phase 1: Mechanical Condensation (no behavior change)

Phase 1 moves code only. All existing tests must pass after Phase 1. Change only import paths.

### 3.1 Engine: 60 files to 30 files

Current count: 60 `.py` files and 5154 lines in `packages/engine/src/sosho_engine/`.

Target layout. Each target file lists its sources.

- Root:
  - `__init__.py`
  - `__main__.py`
  - `settings.py`
  - `runtime.py`
  - `lifecycle.py`
  - `version.py`
  - `errors.py`
- `spec/`:
  - `__init__.py`
  - `kinds.py`: New kind registry and shared constants. See 4.1.
  - `models.py` merges:
    - `spec.py`
    - `spec_nodes.py`
    - `issues.py`
    - `placement.py`
  - `templating.py` merges:
    - `templating.py`
    - `conditions.py`
    - `graph.py`
  - `validation.py` merges:
    - `validation.py`
    - `validation_extra.py`
  - `catalog.py` merges:
    - `catalog.py`
    - `tools.py`
    - `skills.py`
    - `memory_bridge.py`
- `store/`:
  - `__init__.py`
  - `tables.py` comes from `store_tables.py`.
  - `repository.py` comes from `store.py`.
- `execution/`:
  - `__init__.py`
  - `model.py`: New pure types. See 4.2.
  - `scheduler.py` merges:
    - `scheduler.py`
    - `budget.py`
    - `queues.py`
    - `launch.py`
    - `jobs.py`
  - `runflow.py` merges:
    - `runflow.py`
    - `wave.py`
    - `fanout.py`
    - `chain.py`
    - `events.py`
    - `workflows.py`
    Move `REGISTERED` into this file.
  - `nodes.py` merges:
    - `nodeflow.py`
    - `children.py`
    - `steps.py`
    - `executors.py`
    - `human.py`
    - `models.py`
  - `runs.py` merges:
    - `runs.py`
    - `run_models.py`
    - `run_status.py`
    - `run_delete.py`
    - `step_lookup.py`
- `host/`:
  - `__init__.py`
  - `worker.py` merges:
    - `worker.py`
    - `health.py`
    - `workdir.py`
  - `pi.py` merges:
    - `host_node.py`
    - `pi_process.py`
    - `pi_events.py`
- `api/`:
  - `__init__.py`
  - `app.py` merges:
    - `api_app.py`
    - `api_support.py`
    - `body_limit.py`
    - `web_ui.py`
  - `triggers.py` merges:
    - `triggers.py`
    - `reconcile.py`
    - `ratelimit.py`
  - `routes.py` merges:
    - `routes_workflows.py`
    - `routes_runs.py`
    - `routes_triggers.py`

Rules for the engine layout:

- Keep these `@DBOS.workflow()` function `__qualname__` values unchanged:
  - `run_workflow`
  - `scheduled_run`
  - `node_workflow`
- `RUN_WORKFLOW_NAME` derives from `run_workflow.__qualname__`.
- Each merged source sum is under 600 lines. The largest is `execution/runflow.py`, at about 590 lines.
- Update imports in `packages/engine/tests/` (21 files) and in `tests/integration/`:
  - `test_engine_worker.py`
  - `test_memory_engine_bridge.py`
  - `test_memory_pi_bridge.py`
- Keep `python -m sosho_engine` as the entry point. See `docker/Dockerfile.engine:26` and `bin/worker-service.sh:51,65`.
- The app version is a hash of the package `.py` files. The version changes in this phase. Do not resume old in-flight dev runs across this change.

### 3.2 Web: remove the showcase

- Delete all 17 files in `packages/web/src/showcase/`.
- Delete these showcase-only components in `src/components/`:
  - `app-shell.tsx`
  - `command-palette.tsx`
  - `graph-canvas.tsx`
  - `graph-edge.tsx`
  - `graph-layout.ts`
  - `graph-node.tsx`
  - `graph-path.ts`
  - `inbox-request-card.tsx`
  - `node-kind-badge.tsx`
  - `run-timeline.tsx`
  - `runs-table.tsx`
  - `stat-tile.tsx`
  - `trigger-row.tsx`
  - `use-count-tween.ts`
  - `use-pan-zoom.ts`
  - `workflow-card.tsx`
  - `motion.ts`
- Checks confirm that no kept file imports these components.
- Delete `src/styles/graph.css`. Remove its import at `src/main.tsx:8`.
- `src/types.ts` is not showcase-only. These kept files import it:
  - `meta.ts:2`
  - `run/run-state.ts:3`
  - `components/run-status-badge.tsx:2`
  - `workspace/panel-model.ts:3`
  - `workspace/run-button-model.ts:2`
  - `workspace/run-controls.tsx:9`
- In Phase 1, move the kept types into `api/types.ts`. The kept types include `RunStatus` and every other type that they use.
- In Phase 1, repoint the imports to `api/types.ts`. Then delete `src/types.ts`.
- In Phase 2, move the kept types into `api/schema.ts`. See 4.3.
- Remove the `design-ref` route from these locations:
  - `route.ts:11,23,48-49`
  - `route.test.ts:22`
  - `app.tsx:3,7-8,28,32-34`
  - engine `web_ui.py:10`
  - `packages/engine/tests/test_web_ui.py:19`
- Remove these showcase-only Cascading Style Sheets (CSS) selectors:
  - `.shell*`
  - `.palette*`
  - `.stat-*`
  - `.workflow-card*`
  - `.data-table*`
  - `.inbox-*`
  - `.trigger-row*`
  - `.run-timeline*`
  - `.resolve*`
  - `.graph-*`
- Remove these selectors from the CSS files `layout.css`, `surfaces.css`, `overlays.css`, and `motion.css`.
- Keep these rules, because kept code uses them:
  - `.icon-swap`
  - `.card`
  - `.badge`
  - toast rules

### 3.3 Web: 157 files to about 34 files

Current count after showcase removal: 157 `.ts` and `.tsx` files and 10 CSS files.

Root files stay:

- `main.tsx`
- `app.tsx`
- `route.ts`
- `route.test.ts`
- `meta.ts`
- `css-vars.ts`

Target folders and their sources:

- `api/`:
  - `schema.ts` merges `types.ts` and `guards.ts`. Phase 2 converts it to Zod.
  - `client.ts` merges `client.ts`, `sse.ts`, and `use-fetch.ts`.
  - `api.test.ts` merges `guards.test.ts` and `use-fetch.test.ts`.
  - Delete `api/index.ts`.
- `state/`:
  - `editor.ts` merges `reducer.ts`, `selection.ts`, and `use-editor.ts`.
  - `graph.ts` merges `graph.ts`, `workflow-ops.ts`, and `clipboard-buffer.ts`.
  - `storage.ts` merges `persist.ts` and the storage parts of `run/run-input.ts` and `waiting/chime.ts`. All keys use the prefix `sosho.`.
  - `state.test.ts` merges `reducer.test.ts`, `workflow-ops.test.ts`, `clipboard.test.ts`, and `clipboard-buffer.test.ts`.
- `canvas/`:
  - `canvas.tsx` merges `canvas.tsx`, `node-layer.tsx`, `node-card.tsx`, `output-handle.tsx`, `edit-api.ts`, `run-api.ts`, and `select-api.ts`.
  - `edges.tsx` merges `edge-group.tsx`, `edge-layer.tsx`, `edge-labels.tsx`, `edge-panel.tsx`, and `edge-path.ts`.
  - `layout.ts` merges `layout.ts`, `sizes.ts`, `use-node-sizes.ts`, and `use-canvas-layout.ts`.
  - `camera.ts` merges `camera.ts`, `use-camera.ts`, `use-camera-follow.ts`, `use-canvas-controls.ts`, and `zoom-controls.tsx`.
  - `interaction.tsx` merges `use-canvas-input.ts`, `use-box-select.ts`, `box-select.ts`, `use-connect-drag.ts`, `shortcuts.ts`, `key-label.ts`, `help-box.tsx`, and `help-rows.ts`.
  - `canvas.test.ts` merges the `box-select`, `camera`, `edge-path`, `help-rows`, `key-label`, `layout`, and `shortcuts` tests.
  - `link-rules.ts` moves to `state/graph.ts`. See 4.4.
  - `link-rules.test.ts` moves to `state/state.test.ts`.
- `form/`:
  - `controls.tsx` merges `value-controls.tsx`, `select-controls.tsx`, and `issue-list.tsx`.
  - `schema-form.tsx` merges `node-form.tsx`, `schema-form.tsx`, `schema-model.ts`, `schema-resolve.ts`, `field-types.ts`, `field-value.ts`, and `choices.ts`.
  - `trigger.tsx` merges `kind-forms.tsx`, `trigger-form.tsx`, `trigger-fields.tsx`, and `webhook-field.tsx`.
  - `trigger-model.ts` merges `trigger-spec.ts`, `trigger-info.ts`, `cron-text.ts`, and `zone-match.ts`.
  - `form.test.ts` merges the `schema-model`, `trigger-spec`, `trigger-info`, `cron-text`, and `zone-match` tests.
  - The split avoids one `trigger.tsx` file of 1017 lines.
  - Keep `use-draft.ts` in Phase 1. Phase 2 deletes it.
- `run/`:
  - `run-state.ts` merges `run-state.ts` and `run-input.ts`, without the storage parts.
  - `use-run.ts` merges `use-run.ts`, `waiting/use-waiting.ts`, `waiting/waiting.ts`, and `waiting/chime.ts`, without the storage parts.
  - `run-views.tsx` merges `run-node-body.tsx`, `node-status.tsx`, `human-panel.tsx`, and `trigger-input.tsx`.
  - `run.test.ts` merges `run-state.test.ts`, `run-input.test.ts`, and `waiting/waiting.test.ts`.
  - Delete the `waiting/` folder.
- `workspace/`:
  - `session.ts` merges `use-actions.ts`, `use-editing.ts`, `use-validation.ts`, `use-run-mode.ts`, `use-trigger-info.ts`, and `use-note.ts`.
  - `workspace.tsx` comes from `canvas/workspace.tsx`. It keeps only the view code.
  - `panel.tsx` merges these files:
    - `workflow-panel.tsx`
    - `panel-tabs.tsx`
    - `panel-rail.tsx`
    - `workflow-tree.tsx`
    - `workflow-group.tsx`
    - `runs-tab.tsx`
    - `use-run-list.ts`
    - `panel-model.ts`
    - `panel-state.ts`
    - `row-menu.tsx`
    - `rename-input.tsx`
    - `delete-dialog.tsx`
    - `delete-flow.ts`
  - `hud.tsx` merges `hud.tsx`, `hud-name.tsx`, `hud-tools.tsx`, `hud-visibility.ts`, `run-controls.tsx`, and `run-button-model.ts`.
  - `workspace.test.ts` merges the `hud-visibility`, `panel-model`, `panel-state`, and `run-button-model` tests.
  - The split avoids one `workspace.tsx` file of 1169 lines.
  - The `panel.tsx` file would be about 877 lines. If `panel.tsx` passes 950 lines, move the contents of `panel-model.ts` and `panel-state.ts` into a new file `workspace/panel-model.ts` and keep `panel.tsx` for components only.
- `ui/`:
  - `primitives.tsx` merges `icon.tsx`, `icon-paths.ts`, `icon-tip.tsx`, `callout.tsx`, `empty-state.tsx`, `copy-button.tsx`, `json-viewer.tsx`, `reveal.tsx`, and `run-status-badge.tsx`.
  - Replace the `toast` calls in these locations:
    - `copy-button.tsx:28,32`
    - `trigger-fields.tsx:257,259`
    - `webhook-field.tsx:26,28,91`
  - For copy feedback, use the `.icon-swap` CSS check mark.
  - For messages, use the local `notify` hook from `use-note.ts`.

## 4 Phase 2: Shared Contracts

Phase 2 adds the single-owner modules. Later repairs depend on these modules.

### 4.1 Engine `spec/kinds.py`

- Create one `KIND_REGISTRY` table. Each row has these fields:
  - kind, which is the row key
  - node model
  - title
  - description
  - placement
  - queue
  - `retry_allowed`
  - `timeout_allowed`
- Derive these names from the table:
  - `NodeKind`
  - `NODE_CLASSES`
  - `KIND_INFO`
  - `QUEUE_KINDS`
  - retry kinds
  - the `/nodes` catalog
- Build the catalog schema once at import. Do not build it on each `GET /nodes` request.
- Create one `QueueName` StrEnum. It replaces these items:
  - `spec_nodes.py:9-10`
  - `catalog.py:28-32` `QUEUES`
  - `queues.py:5` `HOST_QUEUE`
  - the `"host"` literals in `validation.py:141,145`
- Tests that change queues inject them. Tests do not mutate a module global. See `tests/worker_main.py:11`.
- Create one `PiRole` set. Share it between `validation.py:28` `PI_ROLES` and `settings.py:30`.
- These items belong in `spec/kinds.py`:
  - `IDENTIFIER` pattern
  - `HumanAction`
  - `TriggerMode`
  - `OnStatus`
- Delete the copy `ID_RE` at `routes_workflows.py:18`.
- Rename `NodeKind` in `memory_bridge.py:13` to `MemoryNodeKind`.

### 4.2 Engine `execution/model.py` (pure, no `dbos` import)

- Create a `RunStatus` StrEnum. Create one `DBOS_TO_RUN` map.
- An unknown DBOS status raises an error. Do not map it to `FAILED`. See `run_status.py`.
- Replace the `"CANCELLED"` literals at `runs.py:214` and `host_node.py:29`.
- Type `FollowerState.on_status` as `OnStatus`.
- Create one `ACTIVE_STATUSES` set.
- Delete the DBOS-name copy in `launch.py:8`.
- Delete the engine-name copy in `run_delete.py`.
- Create a `ChildId` codec with `build` and `parse`.
- Use these distinct shapes:
  - `{run}:n:{node}:{n}`
  - `{run}:f:{index}`
- The distinct shapes prevent a collision between a node named `finished` and another child identifier. See `runflow.py:139` and `wave.py:92`.
- These files use only the codec:
  - `wave.py`
  - `fanout.py`
  - `runflow.py`
  - `step_lookup.py`
- Create a `NodeOutcome` discriminated union. It has three variants:
  - `Succeeded(output, llm_calls)`
  - `Failed(error, charge)`
  - `Waiting(child_id)`
- Replace the `{"error": ...}` outputs with `Failed`.
- Replace the bare dict for `wait` nodes in `children.py` with `Waiting`.
- Create a `RunEvent` discriminated union by `type`.
- Create one `ProgressSnapshot` model. The writer in `runflow.py` and the reader in `runs.py` both import it.
- Each event carries `attempt` and `seq`.
- Each node in `ProgressSnapshot` carries `status` and `attempt`.
- Add a test. The test imports every module in `spec/`, `execution/model.py`, and `execution/scheduler.py`. It asserts that `dbos` is not imported.

### 4.3 Web `api/schema.ts` (Zod)

- Add `zod` at its newest stable exact version to `packages/web/package.json`.
- Phase 2 moves the kept types from `api/types.ts` into `api/schema.ts`.
- Replace `types.ts` and `guards.ts` with strict Zod schemas. The schemas cover these types:
  - the 11 node kinds
  - `Branch`
  - `Condition`
  - `RetryPolicy`
  - `Edge`
  - `Policy`
  - `WorkflowDraft`
  - `Workflow`
  - `Catalog`
  - `RunSummary`
  - `RunDetail`
  - `RunEvent`
  - `PendingHuman`
  - `TriggerInfo`
  - `ValidateResponse`
  - `RunStatus`
- Infer every type with `z.infer`.
- Export one `RunEvent` and one `JsonValue`. Delete the copy in `components/json-viewer.tsx:3`.
- `PendingHuman.actions` uses the `HumanAction` enum. It does not use a plain string. See `guards.ts:241`.
- `router.branches` and `policy` are strict objects. See `guards.ts:75,105`.
- Every call in `client.ts` parses the response with `schema.safeParse`. Each call returns a typed result.
- `ApiError` has a `kind` discriminant. The kinds are:
  - `network`
  - `http`
  - `validation`
  - `conflict`
  - `unexpected`
- A FastAPI 422 `detail` array maps to `validation` issues. It does not map to "HTTP 422". See `client.ts:49-54`.
- Contract test: a pytest writes one JavaScript Object Notation (JSON) fixture for each response model. The fixtures go into `packages/web/src/api/fixtures/`.
- The pytest fails if the committed fixtures differ.
- `api.test.ts` parses every fixture with the strict Zod schema. This catches drift in both directions.

### 4.4 Web `state/graph.ts` owns every graph invariant

- The graph has one trigger node. `entry` is always that trigger.
- Edge rules mirror engine validation:
  - No edge goes into a trigger from any source. See `validation.py:70`.
  - `when` applies only to router or human sources. See `validation.py:86-92`.
  - Two or more forward inputs require a join. See `validation.py:124-133`.
  - A cycle requires a loop edge. See `validation.py:103-107`.
  - A loop edge requires `max_iterations` and `on_limit`.
  - No duplicate edges.
- `canLink(workflow, source, target)` is the only link check. The reducer `connect` action, the add menu, and edge labels all call it.
- Make identifier changes reference-aware. These operations rewrite every `{{ nodes.<id>... }}` template reference:
  - `renameNode`
  - `removeNodes`
  - `pasteNodes`
- The rewrite rule matches engine `templating.py`.
- A paste remaps references inside the pasted set to the new identifiers.
- Reject a clipboard payload with duplicate identifiers.
- Cap generated identifiers at 64 characters.
- Add contract fixtures from engine validation cases. A pytest writes `{workflow, expected_issue_codes}` cases.
- `state.test.ts` asserts that `graph.ts` rejects the same link cases.

## 5 Engine Defects

Each defect gives its root cause, location, and repair. The title states the root cause. The defect identifiers do not change.

### 5.1 Carried from the first plan

- E1 Store scans in Python.
  - Location: `Store.get_workflow` (`store.py:76-80`) and `Store.finished_triggers` (`store.py:219-224`).
  - Repair: Use SQL `WHERE` in both methods. Add an index on `engine_triggers(mode, ref)`. Delete the unused `Store.replace_triggers` (`store.py:148-152`). The tests `test_live.py:155` and `test_trigger_lifecycle.py:54` use `save_binding`.
- E2 Run list.
  - Location: `runs.py:107-128` fetches every active run with no limit. It runs `_is_waiting` one run at a time. `runs.py:158-159` runs child `PENDING_EVENT` lookups one at a time.
  - Repair: Pass `limit` and `offset` to `DBOS.list_workflows_async`. Run the lookups with `asyncio.gather`.
- E3 Webhook limiter before verification.
  - Location: `triggers.py:210-221` calls `webhook_limiter.allow` before the store lookup. `ratelimit.py:15-23` never deletes empty keys.
  - Repair: Look up the row and compare the token with `hmac.compare_digest` first. An unknown or wrong token gives `NotFoundError("webhook not found")`. Call `allow` only after success. Delete empty deques. Delete the dead fallback at `triggers.py:216-217`.
- E4 Blocking IO in async code.
  - Location: `web_ui.py:20` calls `index.is_file()`. `host_node.py:158` calls `prepare_workdir`. `pi_process.py:73-84` and `118-142` write files and call `_tail`. `lifecycle.py` shutdown calls `DBOS.destroy()` on the event loop.
  - Repair: Use `asyncio.to_thread` for these calls.
- E5 Version-blind references.
  - Location: `routes_workflows.py:90` validates as version 1. `validation.py:222` misses cross-version self-reference. `api_support.py:91-101` `check_references` does not check child policy.
  - Repair: Validate against the real next version. Forbid any node with `node.workflow_id == spec.id`. Add an `inherited: Policy` parameter to `check_policy` (`validation.py:190`). Report the issue `child_policy_denied`.
- E6 Trigger state lacks node identity.
  - Location: `ScheduleState` and `FollowerState` (`triggers.py:27-43`) have no `node_id`.
  - Repair: Add `node_id` and set it in `trigger_state` (`triggers.py:181-196`).

### 5.2 New: durability and correctness

- E7 Failure is data.
  - Location: Under `continue_on_error`, a failure becomes an ordinary output. `scheduler.py:43` matches edges with `output.get("branch")`. A failed router kills every branch. The run can end `succeeded`.
  - Repair: Use `NodeOutcome` (4.2). The scheduler marks out-edges of a `Failed` router as failed-path. It records the failure in run output.
- E8 Nondeterminism in workflow bodies.
  - Location: `wave.py:37` calls `time.time()` in `RunContext.remaining`. `wave.py:166-169` `_child_timeout` reads the store. `wave.py:95-100` `_is_child` reads settings. All three are reached from `runflow.py:105`.
  - Repair: Compute the deadline and placement in one step at run start. Store them in run state.
- E9 Quadratic step inputs.
  - Location: `scheduler.py:122-125` `node_data` copies every output into each `NodeJob` (`wave.py:79`).
  - Repair: Copy only the outputs that the parsed template of the node references.
- E10 Silent empty templates.
  - Location: `templating.py:24-25` renders a missing path as `""`. `validation.py:229-233` checks existence only. Upstream reachability is checked only for router conditions (`validation_extra.py:109-116`).
  - Repair: Parse templates at save into typed references. Check upstream reachability for every template field. A missing path at run time fails the node.
- E11 Validation gaps.
  - Location: No duplicate-edge check exists (`validation.py:56-84`). Two identical edges therefore satisfy a join. Tool `args` are not checked against the tool schema (`validation.py:271-273`). `TriggerNode` is one class with mode-dependent fields (`spec_nodes.py:71-74`). Router branch names and human action names may repeat. Skill names in `skills.py:10-18` accept names that `SKILL_NAME` rejects. Duplicate skills raise `FileExistsError` at run time.
  - Repair: Reject duplicate edges and names. Validate args with the tool parameter model. Make `TriggerNode` a discriminated union by `mode`. Filter the skill catalog with `SKILL_NAME`.
- E12 Tool retry safety.
  - Location: `ToolSpec` (`tools.py:15`) has no idempotency flag. Users may set `retry`.
  - Repair: Add a required `idempotent: bool`. Validation refuses `retry` on a non-idempotent tool.
- E13 Event sequence restarts.
  - Location: `events.py:20-21` keeps `Telemetry.seq` in memory. It restarts at 1 on resume or replay. The web drops repeated `seq` values.
  - Repair: Each event carries `attempt` from the DBOS recovery attempt, plus `seq`. The client keys events by both. See W13.
- E14 Stream close is not guaranteed.
  - Location: `runflow.py:143-147` starts follow-ups before `tel.close()`. It has no `finally`.
  - Repair: Close the stream in `finally`. Start follow-ups after close.
- E15 Reply to a dead run.
  - Location: `runs.py:166-168` `run_detail` lists pending humans with no status gate. `send_input` (`runs.py:186-188`) trusts that list. `cancel_run` (`runs.py:204-206`) does not clear `PENDING_EVENT`. Only `human.py:79` clears it.
  - Repair: Create one `is_waiting(status, pending)` function in `execution/runs.py`. Use it in list, detail, and `send_input`. Reject replies unless the run is running.
- E16 Phantom run index rows.
  - Location: `runs.py:70-71` registers the run before `DBOS.start_workflow_async`. Delete calls `get_status` for each indexed identifier (`run_delete.py:25`). `runs.py:131-134` raises `NotFoundError` for a missing DBOS row. The workflow can never be deleted.
  - Repair: Either register the run after a successful start, or remove the row on start failure. Treat a missing DBOS row as already deleted.

### 5.3 New: store

- E17 Version race.
  - Location: `routes_workflows.py:103,106` and `store.py:101-104` compute the next version twice.
  - Repair: `add_version(workflow_id, base_version, spec)` runs the validation input and the insert in one transaction. It takes a unique constraint on `(workflow_id, version)`. When `base_version` is stale, it returns 409 `ConflictError` with the current version. Otherwise, it returns the stored spec.
- E18 Schema drift.
  - Location: `store.py:38` `METADATA.create_all` never alters existing tables. `store.py:40` drops `engine_live`.
  - Repair: Store a `SCHEMA_VERSION` in a meta table. On mismatch, refuse to start with a clear error. Delete the `engine_live` drop.
  - The owner accepts a delete and recreate of the dev database after a schema change. Add Alembic migrations after development is complete.
- E19 Integrity.
  - Location: `engine_triggers`, `engine_webhook_tokens`, `engine_runs`, and `engine_replies` have no foreign keys. Versions have no `ON DELETE`. `store.py:91-97` deletes rows in a manual order.
  - Repair: Add foreign keys with `ON DELETE CASCADE`. Add a `name` column on versions. `list_versions` (`store.py:139-145`) then does not parse every spec. Use one timestamp type for every `created_at`.
- E20 Create is two calls.
  - Location: The web calls `createWorkflow` and then `saveVersion` (`use-actions.ts:55-56`). No rollback exists.
  - Repair: `POST /workflows` accepts the first draft. It creates the workflow and version 1 in one transaction.
  - Owner decision: confirmed.

### 5.4 New: API and host

- E21 Secret leak to pi.
  - Location: `host_node.py:87` sets `env = dict(os.environ)`. That environment goes to every pi subprocess (`host_node.py:161`).
  - Repair: Build the child environment from an explicit allowlist in `host/pi.py`. Never copy `SOSHO_ENGINE_*` secrets or database connection strings.
    Read `bin/pi-launcher.sh`, `bin/pi-model-prep.sh`, `bin/pi-container-config.sh`, and `.pi/settings.json` to find the variables pi needs. Allow `PATH`, `HOME`, `LANG`, `TERM`, all `PI_*` variables, `SOSHO_ROOT`, and the LiteLLM proxy URL and key that pi uses. Never pass `SOSHO_ENGINE_*`, `SOSHO_PG_*`, `SOSHO_POSTGRES_*`, or any database URL. Define the allowlist as one constant in `host/pi.py`. List the final allowlist in the commit body. Add a unit test that sets a fake `SOSHO_ENGINE_API_TOKEN` and asserts that the child environment does not contain it.
  - Owner decision: confirmed.
- E22 Process group survives.
  - Location: `pi_process.py:55-56` and `:67` return early when the leader process has exited. Children that hold the pipe keep `_read` open until the 900 second timeout.
  - Repair: Signal the process group in `finally` on every path.
- E23 Lifespan leak.
  - Location: `api_app.py:32` calls `reconcile_triggers()` before the `try` block. A failure leaves DBOS and the store open.
  - Repair: Use `AsyncExitStack` in `api/app.py` and in `lifecycle.launch`.
- E24 Origin check.
  - Location: `api_support.py:29` and `api_app.py:18` accept any loopback port. Each file has its own regex copy.
  - Repair: Use exact allowed origins from settings. Define them once.
- E25 Identifier check.
  - Location: `routes_workflows.py:59` `ID_RE.match` accepts `"wf\n"`.
  - Repair: Validate identifiers with the Pydantic `IDENTIFIER` field and `fullmatch`.
- E26 Error envelope.
  - Location: Routes return `{"detail"}`, `{"error"}`, FastAPI 422 responses, and plain text 404 responses.
  - Repair: Use one envelope, `{"error": {"code", "message", "issues"}}`. Build it only in exception handlers.
- E27 Swallowed pi events.
  - Location: `pi_events.py` drops tracked events that fail validation.
  - Repair: Count the dropped events. A malformed `agent_end` or `message_end` fails the node with a clear error.
- E28 Workdir reuse.
  - Location: Loop iterations reuse the workdir keyed by run and node only. Workdirs are never cleaned.
  - Repair: Key workdirs by run, node, and attempt. Delete workdirs when the run is deleted.
  - Owner decision: no age based cleanup now. Add an age limit later only if disk use becomes a problem.
- E29 Small API issues.
  - Location:
    - An unknown schedule action returns 404 instead of 422.
    - `DELETE /schedules/{name}` duplicates the POST delete action.
    - Cross-Origin Resource Sharing (CORS) allows `X-Sosho-Token`, but auth reads only `Authorization`.
    - `api_support.py` `_invalid` has a dead 500 branch.
  - Repair: Keep one delete action.
- E30 Container has no skills and no UI.
  - Location: `docker/Dockerfile.engine:15-19` copies no `.agents/skills` and no `packages/web/dist`. The container therefore has no skills and no UI.
  - Repair: Add a web build stage that runs the `@sosho/web` build. Copy `packages/web/dist` into the image. Copy `.agents/skills` into the path that `settings.skills_path()` resolves.
  - Verify with `docker build -f docker/Dockerfile.engine .`. Do not run model calls in this check.
- E31 Worker env file parsing differs from systemd.
  - Location: `bin/worker-service.sh:34` exports each env file line verbatim. `KEY="value"` keeps its quotes. An inline `# comment` stays in the value. systemd `EnvironmentFile` does not keep them.
  - Repair: Parse the env file with the same rules as systemd `EnvironmentFile`. Strip one pair of matching single or double quotes. Drop full-line comments. Handle the `export` prefix the same way in both modes. Add a test in `tests/unit/` that compares both parse results on a fixture file.

### 5.5 Structural duplication to remove (E-S1)

Remove these duplicates:

- run status names in several modules
- two active-status sets
- queue names in three modules
- the placement rule in four files (`placement.py`, `wave.py`, `children.py`, `validation.py`)
- the child identifier scheme in four places, plus a regex parser
- event keys as free strings
- `LOOPBACK` constants in `worker.py`
- `draft_to_workflow` called three times on save
- dead `assert_valid`, `is_valid_workflow_id`, and `workflow_json`

Sections 4.1 and 4.2 remove these duplicates.

## 6 Web Defects

Each defect gives its root cause, location, and repair. The title states the root cause. The defect identifiers do not change.

### 6.1 Carried from the first plan

- W1 Second copy of the draft.
  - Location: `form/use-draft.ts` holds a 350 millisecond delayed copy. Its callers are `node-form.tsx:63` and `trigger-form.tsx:39`.
  - Repair: Delete `use-draft.ts`. Both forms dispatch `updateNode` on each change. Add a history merge rule in `state/editor.ts`. Use `lastEdit: {nodeId, at}` and a 500 millisecond window. Any other action clears `lastEdit`. Inject the clock for tests.
- W2 Shared seed objects.
  - Location: `form/field-value.ts:5-8` `seedArray` reuses one object. `seedValue` seeds invalid values.
  - Repair: Call the seed function inside the `Array.from` callback. Seed `"branch_1"` for patterned identifiers. Seed `"input.value"` for `path`.
- W3 Trigger status by position.
  - Location: `NextRun` and `FollowerLine` (`webhook-field.tsx:157-190`) read index 0.
  - Repair: Match `entry.node_id === node.id`. When the draft differs from the saved trigger, show "Save to schedule this trigger."
- W4 Hard-coded `disabled={false}`.
  - Location: `run/trigger-input.tsx:25` and `canvas/edge-panel.tsx:28,42,53` hard-code `disabled={false}`. The Loop toggle omits `max_iterations`.
  - Repair: Pass `disabled`. When Loop turns on, dispatch `{loop: true, max_iterations: edge.max_iterations ?? 3, on_limit: edge.on_limit ?? "exit"}`. Use `Segmented` for `on_limit`.
- W5 Run list pagination.
  - Location: `use-run-list.ts:19-37` resets `more` on each refetch. It uses offsets on a live list. It computes `hasMore` from the first page.
  - Repair: Use one window `limit` that starts at 50. Refetch the whole window. Compute `hasMore` from the last page size. A generation token discards late pages.
- W6 Tool setup.
  - Location: `vite.config.ts:5` `API_PATHS` lacks `webhooks`. The `@vitest/coverage-v8` package is missing.
  - Repair: Add `webhooks`. Add `@vitest/coverage-v8` at `5.1.1`, which matches `vitest` `5.1.1`. Add a `coverage` block to `vitest.config.ts`. Update `docs/standards/testing.md:80`.

### 6.2 New: editor state

- W7 Edits lost during save.
  - Location: `state/reducer.ts:260` `markSaved` sets `baseline: state.workflow`. `use-editor.ts:31-32` clears the stored draft.
  - Repair: `markSaved({version, saved})` sets `baseline = saved`. Dirty state is a structural compare, not a reference compare (`reducer.ts:86-88`).
- W8 Stale template references.
  - Location: Rename, delete, paste, and duplicate do not rewrite `{{ nodes.<id> }}`. See `reducer.ts:123-144` and `graph.ts:69-86`.
  - Repair: See 4.4.
- W9 Entry becomes a non-trigger.
  - Location: `reducer.ts:153` picks `nodes[0]`.
  - Repair: See the graph invariant in 4.4.
- W10 Link rules only in the menu.
  - Location: `link-rules.ts:5-7` filters only the add menu (`output-handle.tsx:51`). Drag-connect uses `use-connect-drag.ts:76` and the reducer `connect` action at `164-170`. It checks nothing. `edge-labels.tsx:79` offers a condition on every edge.
  - Repair: Use `canLink` (4.4) in every path.
- W11 Save without base version.
  - Location: `client.ts:125-126` `saveVersion` sends no base version. A stale tab replaces newer work.
  - Repair: Send `base_version`. On 409, show a conflict callout with one action, "Reload latest". The action discards the local edits and opens the latest version. This repair needs E17.
- W12 Stale issues.
  - Location: `canvas/workspace.tsx:119` uses `checked.length > 0 ? checked : actions.issues`. `workflow-ops.ts:37-48` keeps workflow-level issues forever. `use-validation.ts` does not reset on workflow switch.
  - Repair: Make the issue state a union: `unchecked | checked | refused`. Each state has the draft fingerprint and the workflow identifier. Show the issues only when both values match.
- W13 Drafts and storage.
  - Location: Delete does not clear drafts (`use-actions.ts:148-166`). `persist.ts:31,44,56,68` swallow errors. No `beforeunload` handler exists. `run-sent` keys never prune. Two key styles exist: `sosho:mute` and `sosho.run-input.`.
  - Repair: `state/storage.ts` owns every key with the prefix `sosho.`. Drafts are a Zod-validated envelope: `{workflowId, baseVersion, workflow}`. Delete clears drafts. A storage failure shows a notice. Add `beforeunload` when the editor is dirty. Prune `run-sent` entries.

### 6.3 New: run view

- W14 Resume shows the old status and drops new events.
  - Location: `run-state.ts:72-74` returns the last `run_finished` status, even when the detail shows running. `use-run.ts:117-120` `reopen` keeps old events. `run-state.ts:34` drops events with an existing `seq`.
  - Repair: Derive the run status from the detail only. Key events by `(attempt, seq)`. Clear events on reopen.
- W15 Node status heuristic.
  - Location: `run-state.ts:84-89` lets a settled snapshot beat a running event. A loop iteration therefore shows succeeded.
  - Repair: Use the per-node `{status, attempt}` from `ProgressSnapshot` (4.2). The higher attempt wins.
- W16 Stale detail.
  - Location: `use-run.ts:40-45` dispatches a detail for a run that is no longer open.
  - Repair: Check the run identifier and generation before dispatch. Abort on change.
- W17 Double human reply.
  - Location: `human-panel.tsx:35-41` enables the buttons again while the stale detail still lists the request.
  - Repair: Keep the request marked as sent until a detail without it arrives.
- W18 Auto-expand once per run.
  - Location: `use-run-mode.ts:76-82` dedupes by run identifier.
  - Repair: Dedupe by `(run_id, node_id)`.
- W19 Internal identifiers shown.
  - Location:
    - `run-controls.tsx:116` shows "Fork from <node id>".
    - `kind-forms.tsx:30` falls back to `node.id`.
    - `webhook-field.tsx:183-184` and `trigger-fields.tsx:229` fall back to the workflow identifier.
    - `panel-model.ts:293-295` falls back to `workflow_id`.
  - Repair: Use `displayName` helpers (principle 7).
- W20 Stream link.
  - Location: `api/sse.ts` has no `onopen` handler. The link shows the polling mode until the next message arrives.
  - Repair: Set the link to live when the stream opens.

### 6.4 New: form and canvas

- W21 Exclusive minimum treated as inclusive.
  - Location: `schema-model.ts:37` treats `exclusiveMinimum` as inclusive. The form therefore allows `timeout_seconds = 0`, which the engine rejects.
  - Repair: Keep an exclusive flag.
- W22 Empty required number.
  - Location: `schema-form.tsx:72` writes `min ?? 0`.
  - Repair: Store `undefined`. Validation reports the missing value.
- W23 Canvas keeps the old camera on workflow switch.
  - Location: `<Canvas>` has no key (`canvas/workspace.tsx:353`). `use-camera-follow.ts:35,53-59` fits the camera once.
  - Repair: Key the canvas by workflow identifier.
- W24 Listener leaks.
  - Location: `use-camera.ts:93-94`, `use-connect-drag.ts:68-69`, and `use-box-select.ts:76-77` remove window listeners only on pointerup.
  - Repair: Create one `usePointerDrag` primitive in `canvas/interaction.tsx`. It cleans up on pointerup, pointercancel, and unmount.
- W25 Keyboard.
  - Location: `use-editing.ts:98-100` runs undo before the form-target guard at `:101`. Escape is handled in two places. `shortcuts.ts:44` holds a dead branch. `use-canvas-controls.ts:126-134` handles Escape without a text entry guard.
  - Repair: Create one keyboard resolver. It applies the text entry and form guards first.
- W26 Small items.
  - `use-node-sizes.ts` never prunes deleted identifiers.
  - `waiting.ts:7` comparator gives `NaN` for a null `created_at`. Its per-workflow map is unused. Return a flat list instead.
  - `choices.ts` `cronHint` and the `model` branch are dead code.
  - `reducer.ts` `replace` and `updateEdge` actions have no production use.
  - `trigger-fields.tsx` `jumpToZone` dispatches a synthetic `PointerEvent`. Replace it with a direct highlight state.
  - `rename-input.tsx` and `hud-name.tsx` duplicate one rename state machine. Merge them into one `InlineRename`.
  - Owner decision: the UI does not offer run deletion. Keep the engine route `DELETE /runs/{id}` for API use only, and document it as API only in `packages/engine/README.md`.
  - `app.tsx:35` shows the workspace for unknown routes. Show a not-found state instead.
  - Trigger fetch errors are hidden in `use-trigger-info.ts`.

## 7 Owner Decisions and Deferred Items

The owner made these decisions on 2026-11-28.

Do not change these items in this refactor.

- Upstream model text flows into prompts of pi sessions that can run host tools. This is a prompt injection path by design.
  - Owner decision: accepted for now. Revisit when workflows process outside content.
- `memory_bridge.py` writes use a new timestamp and transaction identifier on each call. A replayed step therefore duplicates memory writes. The memory layer is deferred by owner decision.
  - Owner decision: fix later, together with the memory layer work. Planned repair: derive the transaction id from the DBOS workflow id and step id so a replay writes the same id.
- Follower chains have only a per-hop depth limit. They have no chain-wide budget. This is not verified.
  - Owner decision: no change.
- `settings.py` default `db_url` is a relative SQLite path. `REPO_ROOT` uses `parents[3]`.
  - Owner decision: no change. The engine always starts from the repository root.

## 8 Documentation Updates

After the moves, update these references:

- `docs/web.md:11`: update the test counts.
- `docs/web.md:26`: change `src/components/icon-paths.ts` to `src/ui/primitives.tsx`.
- `docs/web.md:109`: change `web_ui.py` to `api/app.py`.
- `docs/web.md:111`: change `reconcile.py` to `api/triggers.py`.
- `docs/memory.md:10,61`: change `memory_bridge` to `spec/catalog.py` and `sosho_engine.spec.catalog`.
- `docs/HANDOFF.md:20-21,40,60,66,217`: update these lines.
- `packages/engine/README.md:183,189,235`: document these items:
  - the error envelope
  - `base_version`
  - `POST /workflows` with the first draft
  - `idempotent` tools
  - event `attempt`
  - `DELETE /runs/{id}` is API only. The UI does not offer run deletion.
  - E30 deployment steps: this README has no deployment section. Do not add one for E30 in this refactor.
- `docs/standards/testing.md:80`: update the coverage reference.

## 9 Execution Order

Each step ends when `make fix`, `make test FAST=1`, and `pnpm --filter @sosho/web build` all exit with code 0. Create one commit for each step.

1. Phase 1 engine (3.1). Run these checks:
   - `uv run pytest packages/engine/tests -m "not integration" -q`
   - `uv run pyright`
2. Phase 1 web (3.2 and 3.3). Run these checks:
   - `pnpm exec tsc -p packages/web/tsconfig.json --noEmit`
   - `pnpm exec vitest run`
3. Phase 2 engine contracts (4.1 and 4.2). Write the fixture writer for 4.3 and 4.4.
4. Phase 2 web contracts (4.3 and 4.4).
5. Engine defects E1 to E31.
6. Web defects W1 to W26. These web items depend on engine changes:
   - W11 needs E17.
   - W14 and W15 need E13 and 4.2.
   - W3 needs E6.
   - The create flow needs E20.
7. Documentation updates (section 8).
