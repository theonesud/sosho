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

The design is in [shell-ux.md](shell-ux.md). These items remain.

1. Atlas: show the "snapshot missing" problem in the problems strip. Today it is a full page.
2. Run view: the failed-node tour lists only the nodes that the graph shows. Nodes inside a collapsed sub-workflow are not in the tour. Test it with a real failed run.
3. Editor: the problems strip can sit under a node card that opens near the top center.
4. Run view: add a follow control to the bottom center zone if the owner wants one.
