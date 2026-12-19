# Todo

This file lists open work only. Each item has one line. The file groups the items by area. Done work is not listed here.

## 1 Workflow

- Access control per workflow or node: tools, secrets, network, paths, budgets, and approvals. No code exists in `backend/packages/workflow`.
- Triggers from chat, from MCP, and from file watchers. Manual, schedule, and webhook triggers exist in `backend/packages/workflow/domain/triggers.py`.
- Daily research digest test workflow on role `local-uncensored`. It starts on a schedule and on a webhook. It searches with Agent nodes that use skill `dokobot`. It waits for human approval before publication. No file exists in `backend/packages/workflow/workflows/`.
- A Workflow node does not sum the usage of its inner nodes. Agent nodes record usage in `backend/packages/workflow/host/agent/executor.py`. `backend/packages/workflow/engine/subflow_node.py` has no usage sum.
- No route edits or deletes a library item. `backend/routes/workflow/library.py` has POST and GET routes only.
- Webhooks use the global `SOSHO_ENGINE_API_TOKEN`. A hook has no secret of its own. Code path: `backend/routes/auth.py`.
- No prompt-injection defense exists for workflows that process outside content. No code exists.
- Not verified: a schedule starts a run by itself. Run a live check.
- Not verified: recovery after a crash of Postgres. Run a live check.
- Not verified: a SIGKILL of the worker during a live pi session leaves no orphan pi process. Run a live check.
- Not verified: JSON schema support in structured output for pi, LiteLLM, and the local RustingStrata model. Test one call for each before the build.

## 2 Workflow UI

## 3 Models and GPU

- The YuE2 gateway waits up to `YUE2_LLAMA_UNLOAD_TIMEOUT_SECONDS`, default 960, before a music job. RustingStrata has no unload call. Code path: `packages/yue2/gateway/app.py:56`. Idea: add an unload endpoint to the RustingStrata fork. The owner approves first.
- The `cost_input` and `cost_output` fields of roles `main`, `subagent`, `subagent-code`, and `cloud-uncensored` are 0 in `models.yaml`. Real prices are not set. The owner gives the prices.
- Three old RustingStrata images use disk space: `rustingstrata:v1.3.7`, `rustingstrata:c12`, and `rustingstrata:c12b`. The owner decides before removal.
- Cleanup candidates outside the repository: the folder `~/rustingstrata-bench` and the Rust toolchain in `~/.rustup` and `~/.cargo`. Their state is not verified. The owner decides before removal.

## 4 Memory

- Memory layer and self-improvement. The owner approves before work starts. The graph package is `packages/memory-graph`.
- Live stack verification and the cutover from the legacy `packages/memory` to `packages/memory-graph`. The owner approves before work starts.
- Memory nodes in flows. The node types in `backend/packages/workflow/domain/nodes.py` have no memory type. Workflow memory and global memory are not reachable from flows.
- Memory tool names do not match. The pi extension registers `memory_save` and `memory_forget` in `.pi/extensions/memory`. The MCP server registers `memory_add` and `memory_archive` in `packages/memory/src/mcp.ts`. Pick one set of names.

## 5 Dev tools

- Alembic migrations. Add them after development ends. Until then, drop and recreate the database on a schema change. This rule applies to database tables. The saved workflow document has its own schema version and an upgrade on read. See `docs/workflow-ux.md` section 9. No Alembic code exists in the repository.
- Review the tests outside the coverage set. Check each test by hand before deletion. The coverage data cannot see child processes.
- Legacy paths in the `LEGACY` variable at `Makefile:13` must meet the standards. Otherwise, delete them. The paths are `packages/memory`, `packages/yue2`, `docker/Dockerfile.yue2-gateway`, `.pi`, `.agents/skills`, and `models`.
- Inside the repository, `LLM_CTX_SIZE` in `.env` has no effect. The launcher runs `sync_llama_context` only when `ROOT_STATE` is 0. Code path: `bin/pi-launcher.sh:205`.
- The scratchpad extension writes to `.pi/scratchpad` in the session folder. Code path: `.pi/extensions/scratchpad/src/index.ts:76`.
- Not verified: the memory extension writes to `.pi/memory`.
- Not verified: `sosho-workflow-worker` starts at boot. This needs `loginctl enable-linger`.
- Not verified: OpenCode works through LiteLLM.
- Not verified: container-mode pi works.

## 6 Legacy gaps

Each item is a feature of the old Studio app that the current packages lack.

- Host check `bin/doctor.sh`. No file exists in `bin/`.
- `bin/autotune.sh`. No file exists in `bin/`.
- SSH target for `bin/pi-launcher.sh`. The launcher has no SSH option.
- Warm-up modes for `bin/pi-launcher.sh`. Only skip exists: `--no-warmup` and `PI_SKIP_WARMUP`, at `bin/pi-launcher.sh:28` and `:33`.
- Playground page. No code exists in `frontend/`.
- Services page. No code exists in `frontend/`.
- Memory UI. No code exists in `frontend/`.
- Memory HTTP API. No route exists in `packages/memory/src`.
- Music UI. No code exists in `frontend/`.
- Shell tool node and HTTP tool node. The node types in `backend/packages/workflow/domain/nodes.py` have neither type.
- Run rollback. No route exists in `backend/routes/workflow/runs.py`.
- Command palette. The package `cmdk` is not in `frontend/package.json`.
- Timeline view. No code exists in `frontend/`.

## 7 Restructure

- Regenerate `backend/uv.lock` and `frontend/pnpm-lock.yaml`. Not verified: the locks match the new layout.
- Run `make fix` and `make test FAST=1` on the restructure. Not verified: the checks pass.
- Move the memory package into the new layout. The memory package has no new location yet.

## 8 Workflow UX redesign

The design is in [workflow-ux.md](workflow-ux.md). Open items for this redesign:

1. Show the End card value on old runs. A run of `uc_assistant` version 2 shows an empty End card, but the run has the output `reply`.
2. Give a pasted or duplicated node a unique name. Today the copy keeps the name and gives a `duplicate_name` problem.
3. Rewrite the wires that leave a Workflow node when a schema upgrade renames the inner workflow outputs.
4. Cache the sub-workflow frames for a Workflow node that follows the latest version. Today they load again each time the canvas mounts.
5. Show the port names on a card with more than five ports. Today the pills get very narrow, and only the tooltip shows the name.
6. Owner decision: remove the unused `allow_reject` column of `workflow_human_requests`. The code writes `true` to it and never reads it.
7. Owner decision: put the run folders on a volume. The `workflow-api` container has no mounts, and the run folders are in `/tmp/.sosho/runs`. A rebuild deletes them.

## 9 Shell redesign

The design is in [shell-ux.md](shell-ux.md). Do these steps in order. Finish, check, and commit each step before the next step.

1. Full-screen canvas. The canvas fills the screen, and the current sidebar and the right sidepanel float over it.
2. Shell registry, camera, and Escape. Add the section registry, the shared camera with a memory for each section, the zoom level, the minimap switch, and the one Escape handler.
3. Rail and side panel. Add the rail with Workflows, Atlas, Bell, Settings, and User. Add the hide-on-click rule and the pin. Remove the tabs.
4. Workflows panel. Add search, the New menu, the Running group, and runs under each workflow. Remove the Runs tab and the versions under each row.
5. Zones. Move the top bar, the main action, the problems strip, the bottom tools, and the help button to their zones. Show one main action in the run view.
6. Cards. Replace the right sidepanel with the small card and the large card. Move Rerun to the card. Update the sidepanel and toast rules in `docs/design.md`.
7. Commands. Add one command list, the `?` help sheet, and the Mod+K command box. Add Mod+S, Space pan, and the arrow keys.
8. Notifications. Add the Bell list, the unread badge, and the desktop notice.
9. Atlas panel. Add the repository switcher, Fix first, Health, the History timeline, and the fixed copy button. Align labels left.
10. Tours. Move the Atlas tour to the shared player. Add the failed-node tour for a failed run.
11. Settings and user. Add the settings dialog with General, Repositories, and Shortcuts. Add the user menu with the profile name and the avatar.
