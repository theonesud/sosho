# Flow Build Log

Date: 2026-12-04. Branch: `refactor`. Nothing is pushed.

The build follows `docs/node-design.md` and AGENTS.md rule 4.6. After each step, the coordinator evaluates the diff and runs the checks again.

## Step 1: Model and Check

Commits:

- `e1f68eb` docs: the design and the AGENTS.md index row.
- `1698562` build(strata): RustingStrata `db324c5`. The JSON schema output is enforced.
- `3bbd2e5` fix(config): the comment check passes. The generator writes the strata image line.
- `a541d73` feat(flow): types, model, port derivation, `check_workflow`.
- `765047d` fix(flow): template settings for Function nodes, and the `wired_and_fixed` check.
- `bc0443f` docs(agents): rule 4.6.
- `920baad` docs(flow): rule 3.9.

Evaluation findings, all fixed:

- A subagent removed `{name}` support for Function settings. It was restored in `765047d`.
- An input with a wire and a fixed value was not reported. Fixed in `765047d`.

Checks: `make test FAST=1` exit 0. The flow tests pass: 32 passed.

## Step 2: Runner

Commits:

- `674fe28` feat(flow): the dataflow runner, run records, rerun, `make_list`, `convert_type`.
- `b8ab54b` fix(flow): the review fixes below.

Evaluation findings, all fixed in `b8ab54b`:

- Ready nodes ran in waves. A slow node delayed the successors of a fast node. Now each node runs as a child DBOS workflow. The child sends its result to the run, and the run receives one result at a time. The receive results are recorded, so a replay follows the same path.
- An optional Start input with no value made the run fail.
- A rerun was accepted while the run was still in progress.
- Postgres was not tested. An `integration` test now runs the runner scenario on the live Postgres. It passed once: exit 0.

- A 24-hour limit on the wait for node results would fail a long Human wait. Fixed in `57a3467`: the run waits again until a result arrives.

Checks after `57a3467`: `make test FAST=1` exit 0. Flow tests: 44 passed.

## Step 3: API and Service

Commits:

- `935d469` feat(flow): the API, the catalog, the start methods, the tables, and the tests.
- `f1a3e18` build(flow): the Dockerfile and the compose service `flow-api`.

The service `flow-api` listens on `127.0.0.1:3100`. The variable `SOSHO_FLOW_PORT` changes the host port. It uses the database `sosho_flow` on the existing Postgres server. It has its own DBOS executor id `flow-api`.

Endpoints. Each route needs `Authorization: Bearer <token>`, except `GET /health`:

- `GET /health`
- `POST /workflows`, `GET /workflows`, `GET /workflows/{id}`
- `GET /workflows/{id}/latest`, `GET /workflows/{id}/versions`, `GET /workflows/{id}/versions/{n}`
- `POST /workflows/{id}/versions`. The body has `workflow` and `base_version`.
- `POST /check`
- `GET /catalog/library`, `/catalog/roles`, `/catalog/skills`, `/catalog/prompts`, `/catalog/tools`
- `POST /workflows/{id}/runs`, `GET /workflows/{id}/runs`
- `GET /runs/{id}`, `POST /runs/{id}/nodes/{node}/rerun`, `GET /runs/{id}/events`
- `POST /hooks/{path}`

Design choices that the design doc does not fix:

- The token is `SOSHO_ENGINE_API_TOKEN`. The compose file passes it as `SOSHO_FLOW_API_TOKEN`. The service has no session cookie.
- The webhook route needs the same bearer token. There is no token for each hook. This is an open item.
- The save route forces the workflow `id` to the id in the path.
- A save with `base_version` left out uses the current version, as the engine does.
- A JSON body that does not parse as a workflow is refused with 422. A workflow that parses but has check problems is saved.
- The webhook path check is a new argument of `check_workflow`. The new problem code is `webhook_conflict`.
- If two latest versions claim one path, the hook returns 409 until one workflow changes its path.
- Events use one global sequence number. The event stream polls the table each 0.25 seconds. It ends when the run is not running and no event is left.
- Each event has `kind` (`run_status` or `node_status`) and `status`. A node has the events `running` and then `done`, `failed`, or `not_run`. The store writes each event in the same transaction as the record.
- The schedule workflow `flow_schedule_tick` runs each minute. The run id is `sched-` and the first 32 characters of a SHA-256 hash of the workflow id, the version, and the minute. DBOS starts a workflow with a known id only once.
- Cron uses `croniter` 7.0.0, as the engine does. A schedule matches in UTC.
- The queue name `flow_host` is the seam for the host worker of step 4. The API process listens to no queue except its own.
- The tool catalog is empty. No reliable source for the tools of pi exists. `.pi/settings.json` lists default tools only.

Tests:

- Five scenarios run in separate processes, because the engine tests hold a launched DBOS in the same pytest process. They use SQLite and the test client.
- One `integration` test drives the live `flow-api` on Postgres. It saves, runs, reads the events, and reruns one node.

Checks: `make test FAST=1` exit 0. Flow tests: 51 passed, with 2 integration tests.

Open items:

- No route deletes a workflow or a run. The live test leaves its workflow in the database.
- The body limit uses the declared content length only.
- Fixed in `00712e1`: a schedule accepts only five fields.
- The hooks need a token for each hook before a public use.
- Closed in step 4: the host worker publishes the tool catalog.
- A run record appears a short time after the start. The start route waits up to 5 seconds for it.

## Step 4: Agent Executor and Host Worker

Commits: see the list at the end of this section.

The Agent node now runs. The API process never runs pi. Each Agent node child workflow goes to the queue `flow_host`. The host worker listens on that queue.

Agent executor:

- The system prompt and the user prompt use `render_text`. An empty user prompt fails the node.
- Role `decision`: the worker posts to `{LITELLM_BASE_URL}/chat/completions` with `httpx`. The body has `response_format` with `json_schema`, `strict: true`, and a schema built by `to_json_schema` from the output fields. The node needs output fields.
- Every other role: the worker starts a pi session in raw mode, as the engine does. The arguments are `--provider litellm --model <role>`, `--skill` for each selected skill, `--tools` for the selected tools, and `--system-prompt`. With no tools, the argument is `--no-tools`. If the node has skills, the executor adds the `read` tool, because pi loads a skill with `read`.
- With output fields, the extension `.pi/extensions/flow` adds `response_format` to the provider payload in the hook `before_provider_request`. The schema comes from the variable `SOSHO_FLOW_RESPONSE_FORMAT`.
- The extension skips a request that declares tools. A forced schema would block a tool call. A node with tools and output fields has no forced schema. This is an open item.
- With no output fields, the output `answer` is the final text. With output fields, the executor parses the final text as JSON. It accepts one code fence. The run-time output check validates the result.
- The pi version is the latest. The launcher starts the latest pi with `npx`.

Work folder:

- All nodes of one run share `~/.sosho/runs/flow/<run id>`. This is the pi working directory. The engine uses `~/.sosho/runs`.
- The event log and the error log of each node are in `~/.sosho/runs/flow/logs/<run id>/<node>-<attempt>`.
- The worker does not delete a run folder. This is an open item.

Live progress and usage:

- The new event kinds are `agent_step` and `agent_text`. They use the shape of the node status events, with the status `running`.
- `agent_step` has `outputs.line`. There is one line for each tool call, such as `tool: bash ls`. A read of a `SKILL.md` file shows as `skill: <name>`.
- `agent_text` has `outputs.text`, the text of the current model message. The worker writes at most one each second.
- The node run has a new field `usage`: `input_tokens`, `output_tokens`, `total_tokens`, and `cost`. pi gives the cost. LiteLLM gives it in the header `x-litellm-response-cost`. The cost is `null` when no source reports it. The models in `models.yaml` have a price of zero, so a local pi run reports zero.
- The table `flow_node_runs` has a new column `usage`. `create_tables` adds the column to an existing table. A new table `flow_catalog` holds the tool list.

Placement:

- `bin/flow-worker-service.sh` installs the unit `sosho-flow-worker.service`. It mirrors `bin/worker-service.sh`. `make setup`, `make up`, `make down`, and `make logs` use it.
- The command is `python -m sosho_flow worker`. The executor id is `flow-worker`. The worker finds Postgres with the variables `SOSHO_PG_*`, as the engine worker does.
- Role concurrency comes from `concurrency` in `models.yaml`. The worker holds one semaphore for each role. `local-uncensored` has the limit 1. The queue has the limit 8 in the API and in the worker.
- The engine worker and the flow worker do not share a GPU gate. The `strata` server runs one request at a time.
- A rerun of an Agent node also goes to the queue.
- The API and the worker must run the same source. The application version is a hash of the package source. After a source change, run `docker compose -p sosho up -d --build flow-api` and `bin/flow-worker-service.sh restart`.

Tool catalog:

- At start, the worker runs pi once. The extension writes `pi.getAllTools()` to a file in the hook `session_start` and stops pi before any model call.
- The worker saves the result in `flow_catalog`. `GET /catalog/tools` reads it. The list has 33 tools with pi 1.8.0, extension tools included.
- The catalog is empty until the worker publishes it.

Tests:

- Fast tests cover prompts, the schema, the extension payload, the parsers, the event record, the queue routing, the role gate, and the direct call with a mock transport.
- The `integration` tests use the real pi and local roles. They cover a `decision` Agent with a `choice` field, a `local-uncensored` Agent with an object and a number, a free-text Agent, and a run through the live `flow-api` and the host worker.

Open items:

- The container mode of the pi launcher is not used. The worker uses raw mode, as the engine does.
- A run folder stays after the run.
- No route cancels an Agent node that is in progress.

## Step 4 evaluation fixes

Fixes:

- A node with tools or skills and with output fields now runs two pi turns in one session. Skills add the `read` tool.
- Turn 1 uses the tools, with `--session-dir <log folder>/session`. The extension adds no `response_format`.
- Turn 2 uses `--continue` with the same session folder and `--no-tools`. The extension forces `response_format` from the output fields. The prompt asks for the result as JSON.
- A node without tools keeps one turn with the forced schema. The usage and the event log cover both turns.
- The pi timeout of 900 seconds is removed, with the setting `pi_timeout_seconds`. A pi session runs until it exits. The design scope excludes timeouts.
- The direct `decision` call keeps its HTTP client timeout of 120 seconds. It matches the timeout in `docker/litellm.yaml`.
- The start-up run of the worker that dumps the tool catalog now passes `--provider litellm --model decision`. The extension stops pi at `session_start`, before any model call. It never names a cloud role.
- Tests: a fast test checks the arguments and the extension flags of both turns. An `integration` test runs a `local-uncensored` Agent that reads a file with the `read` tool and returns object fields.

Records:

- An earlier call that used the cloud role `main` is "not verified". The LiteLLM logs show no request lines.
- Commit `3e6e0d3` mixes test files into a docs commit. A commit-msg hook failure caused it. The history is not rewritten.

## Step 5 custom Python code

Custom code is a library item. The parser never runs the code. Only the host worker runs it, in a locked container.

Parser (`code_parse.py`):

- `parse_code` reads the source with `ast`. It returns the function name, the inputs, the outputs, and a list of problems.
- The code needs exactly one public top-level function. Private helpers, imports, and `TypedDict` classes are allowed. A public class that is not a `TypedDict` is refused.
- Type map: `str` is text. `int` and `float` are number. `bool` is yes/no. `Literal["a", "b"]` is choice. `list[T]` is list. A `TypedDict` class is object. Nesting is allowed.
- Each parameter is an input. A parameter default must be a literal. It makes the input optional with that default. The default `None` is refused.
- The parser refuses a missing type hint, `*args`, `**kwargs`, a positional-only parameter, an async function, a missing return hint, and an unsupported type. It lists every problem.
- A `TypedDict` return gives one output for each field. Any other return gives the output `result`.

Storage and API:

- The table `flow_library` holds immutable versions. The key is the item id and the version. `create_tables` creates it.
- A node uses the item `code:<id>` with the setting `version`. It uses the item `code:inline` with the setting `code` for "Use only in this workflow".
- The code setting is not a template setting. Braces in code never create inputs.
- Endpoints: `POST /library/code/parse`, `POST /library/code`, `GET /library/code`, `GET /library/code/{id}`, `GET /library/code/{id}/versions`, and `GET /library/code/{id}/versions/{version}`.
- A save with problems returns status 422 and the code `code_invalid`. A parse never saves.
- `GET /catalog/library` lists the latest version of each saved item. The inline item is not listed.
- The check reads the exact version from `flow_library`. A missing version is a `settings_invalid` problem.

Execution:

- `queue_for` sends each Function node with a `code:` item to the queue `flow_host`. The API process never runs the code. A code node outside the worker fails with "Code nodes run only in the flow host worker."
- The image `sosho-flow-code:latest` comes from `docker/Dockerfile.flow-code`. It uses `python:3.13.18-slim-trixie`, `numpy` 2.5.5, `pandas` 3.1.2, `requests` 2.34.2, and `beautifulsoup4` 4.15.0. The user is 10002.
- `docker/flow_code_runner.py` reads the code, the function name, and the inputs as JSON on stdin. It writes one JSON reply on stdout. It discards the output that the user code prints.
- `docker_argv` sets `--network none`, `--read-only`, a tmpfs `/tmp`, `--cap-drop ALL`, `--security-opt no-new-privileges`, the host user and group, `--pids-limit 256`, `--memory 4g` with the same swap limit, and `--cpus 4`. It mounts only the run folder at `/work`. The constant `CODE_TIMEOUT_SECONDS` is 1800. See the step 5 evaluation fixes.
- On timeout or cancel, the worker runs `docker rm --force` for the named container.
- A Python exception becomes the node error with the last traceback line. Example: `Node code: ValueError: bad value 7`. The run-time output check then validates the result.
- `make flow-code-image` builds the image with `docker compose build flow-code`. `make setup` runs it. The compose service `flow-code` has the profile `tools`, so `make up` does not start it.
- The setting `SOSHO_FLOW_CODE_IMAGE` changes the image name.

Tests:

- Fast tests: the parser (every mapping and every refusal), the API parse, save, version, list, and catalog, the check with braces and with a missing version, the runner script, the routing, and the exact `docker run` argv.
- `integration` tests with Docker and no model: a library item with `numpy` and `pandas` through the live `flow-api` and the worker, a `TypedDict` output, a blocked network with a clean node error, and an exception as a node failure.

Open items:

- No route deletes or edits a library item. A new save adds a version.
- The node does not show "update available" for a newer code version. The UI has not started this.
- A test run leaves library items and workflows in the live database.

## Step 5 evaluation fixes

- The code node shares the run folder with the Agent node. `code_exec.py` calls `run_folder` from `agent_executor.py` and creates the folder if it is missing.
- `docker_argv` mounts only that folder, read-write, at `/work`. `/work` is the working directory. The container sets `HOME=/tmp`.
- The container runs as the uid and gid of the worker user. Files that code writes belong to that user on the host. The old fixed user 10002 is no longer used.
- All other limits stay: `--network none`, `--read-only`, `--cap-drop ALL`, and `--security-opt no-new-privileges`. No other path is mounted. `docker.sock` and the repository are not mounted.
- New limits: memory `4g` with the same swap limit, `--cpus 4`, `--pids-limit 256`, and `CODE_TIMEOUT_SECONDS` 1800. Each limit is a named constant.
- `run_in_container` takes a `Sandbox` value with the image, the folder, the timeout, and an optional container name. Tests set a 2 second timeout and a known name.
- Defect found by the new test: `docker kill` returned before the `--rm` removal finished. The timeout path now runs `docker rm --force`, which removes the container before it returns.
- New `integration` tests: code that sleeps past a 2 second timeout fails with "The code ran longer than 2 seconds." and leaves no container. Code reads a file from the run folder and writes a new file that the host finds. A run through the API and worker writes a file in the run folder.
- After a source change, rebuild `flow-api` and restart the worker. If the application versions differ, runs wait and never start.
- Open item removed: the container now has a per-run folder.

## Step 5 service fixes

- Cause A: DBOS starts the scheduler in every process that uses the same application name. A tick goes to the internal queue, and any process of the same version can take it. The worker took ticks and failed with `ServiceNotInstalledError`. This was checked in the DBOS 3.7.0 source, `_scheduler.py` and `_queue.py`.
- Fix A: `flow_schedule_tick` now uses the queue `flow_ticks`. Only `flow-api` listens to it. `ticker.register_schedule` is the only place that makes the schedule. The worker no longer imports `ticker`. `launch` and `shutdown` moved to `api/launch.py`.
- Cause B: The application version was a hash of the package source. Two processes with different source never took each other's queued workflows.
- Fix B: `package_version` reads the `sosho-flow` package version. Both processes use it. Change the version in `packages/flow/pyproject.toml` when the workflow code changes. A source change alone no longer changes the application version.
- At start, the worker reads `/health` from `SOSHO_FLOW_API_URL`. The default is `http://127.0.0.1:3100`. If the versions differ, it logs an error with both versions.
- Fast tests are in `tests/test_flow_versions.py`.
- Live check: after the worker restart, the journal showed no error. A schedule due in the next minute started exactly one run through the live API.

## Step 6 Human node

The Human node runs in the `flow-api` process. It has no queue. The package version is now 0.1.1, because the workflow code changed.

Executor (`human.py`):

- The node runs as three parts inside the child workflow `flow_node`. A DBOS receive call works only in a workflow, not in a step. So the node does not use the one-step path of other nodes.
- Step `human_open` checks the inputs. It fills `{name}` in the message with `render_text`. It sets the start value of each field from its prefill input. It saves a pending request and writes a node status event with the status `waiting`.
- The workflow then waits with `DBOS.recv_async` on the topic `human_reply`. The loop is the same as `runner._next_record`. The wait has no time limit.
- Step `human_close` builds the node record. A reply sets the outputs to the field values. The run-time output check `fit_outputs` validates them. A wrong value gives a failed node.
- A rerun of a Human node uses the same code through `flow_rerun`. It opens a new request with the next attempt number. The rerun route returns the new request, not a node record. It does not wait for the person.

Storage:

- The table `flow_human_requests` holds each request. The key is `run_id:node_id:attempt`. It also holds the workflow id of the node, the message, the fields with types and start values, `allow_reject`, the status, the answer, and the times.
- The request status is `pending`, `replied`, or `rejected`. A single update that needs the status `pending` claims the request. This makes a double answer return 409 without a race.
- If the send to DBOS fails after the claim, the request returns to `pending`.

Endpoints:

- `GET /human/requests` lists the pending requests of all runs.
- `GET /runs/{run_id}/human/requests` lists the pending requests of one run. An unknown run gives 404.
- `GET /human/requests/{id}` returns one request with any status.
- `POST /human/requests/{id}/reply` takes `{"values": {...}}`. The check uses `check_value` with an object type of the fields. A wrong, missing, or unknown value gives 422 with the code `reply_invalid` and a list of problems. The node keeps waiting.
- `POST /human/requests/{id}/reject` gives 409 if `allow_reject` is false.
- A reply or reject on an answered request gives 409.

Reject:

- The rejected node records the status `stopped` and the error "Rejected by person". The choice is `stopped`, not `failed`, because the person stopped the run on purpose. No node failed.
- New statuses: the node status `stopped`, the run status `stopped`, the event status `stopped`, and the event status `waiting`.
- The run driver sets a stop flag. It starts no new node. Running nodes finish, and their records are saved. Then each node that did not start becomes `not_run`, with the message that names the rejected node.
- The run summary has the status `stopped` and the error "stopped by person". The failed node field stays empty. The events show `waiting`, `stopped`, the `not_run` nodes, and a last run event `stopped`. `read_run` shows the same records.
- A node status `stopped` blocks its downstream nodes, as `failed` does.

Tests:

- Fast tests in `tests/human_scenarios.py` run through `tests/test_flow_api.py`, with SQLite and the test client. They check the message and the prefill, a reply that continues the run with outputs wired downstream, an invalid reply with 422 that keeps waiting, a reject that makes the unstarted nodes `not_run`, a reject that is not allowed, a double reply, a reply after a reject, the `waiting` event, and a rerun that opens a new request.
- The `integration` test `tests/test_flow_human_live.py` runs Start, Human, End, with a reply, on the live `flow-api`.

Open items:

- Another Human node that waits during a stop stays pending until a person answers it. The design says running nodes finish. A cancel of waiting requests is not built.
- A crash between the claim and the send leaves a claimed request with no reply sent. The window is small. A repair path is not built.
- A test run leaves workflows and runs in the live database.

## Step 6 evaluation fixes

Package version 0.1.2. Two review findings are fixed.

Stop leaves other Human nodes waiting:

- The bug reproduced. A test with two parallel Human nodes and a reject on one of them left the other request pending. The run did not finish. The run driver waited on the other node.
- The driver now cancels every other pending request of the run when a stop starts. The store sets the status `cancelled`. The workflow then sends a cancel reply on the topic `human_reply`. The wait of that node ends.
- A cancelled node records the status `not_run` and the error "Run stopped by person". The choice is `not_run`, because the person did not answer it and it did not run to an end.
- The run reaches `stopped` at once. A reply or reject on a cancelled request gives 409. Running Agent and code nodes finish as before.

Lost reply after the claim:

- The send now uses the DBOS idempotency key. The key is the request id. A second send of the same reply does not add a second message.
- The claim already stores the reply values in the `answer` column. The status gives the action.
- `repair_replies` sends again the stored reply of each answered request whose node run record does not exist. `flow-api` runs it at start.
- A reply or reject on a request that has the same answer also sends it again. The call still gives 409.

Tests:

- New fast scenarios in `tests/human_stop_scenarios.py`: reject cancels the other request, a claim without a send is repaired once, and a repeated same reply repairs a claim.

Open items:

- A test run leaves workflows and runs in the live database.

## Step 6 late request fix

Package version 0.1.3. A Human node that opens its request after a stop starts is now cancelled.

- The table `flow_runs` has the new column `stopping`. The run driver sets it in the step `stop_mark`, before the first cancel.
- The step `human_open` checks `is_stopping` before it opens a request. A run is stopping when its status is `running` and `stopping` is set.
- If the run is stopping, the node ends at once as `not_run` with "Run stopped by person". The step opens no request.
- The step checks again after it saves the request. If a stop started in between, it claims the request as `cancelled`. A cancel that won the claim sends the reply instead. No request stays pending.
- A rerun in a finished run is not affected, because the run status is not `running`.
- A run with a cancelled node now ends as `stopped`, not `done`. The summary counts a `not_run` node with the cancel message as a stop.
- Fast test: the scenario `human_late` marks a waiting run as stopping, replies to the first request, and checks the second node.

## Step 7 Workflow node

Package version 0.2.0. The Workflow node runs in the `flow-api` process. It has no queue.

Executor (`subflow.py`):

- The node runs inside the child workflow `flow_node`, as three parts. The step `sub_open` checks the inputs, reads the saved version, and runs `check_workflow` on it. Problems become a failed node with the list of problems. No sub-run starts.
- The workflow then starts the DBOS child workflow `flow_run` with a fixed id, and waits for its result. The step `sub_close` reads the sub-run from the store and builds the node record.
- Id: `sub-` and the first 32 characters of the SHA-256 of `run_id:node_id:attempt`. The id is deterministic. The run tables hold ids of at most 64 characters, and a readable id grows with each level. The sub-run holds `parent_run_id` and `parent_node_id` for the link.
- Node inputs are the Start inputs of the sub-workflow. Node outputs are the End inputs of the sub-workflow. The run-time output check `fit_outputs` validates the outputs.
- `RunPayload` moved to `run_payload.py` and has the optional `parent_run_id` and `parent_node_id`.

Results of the sub-run:

- `done`: the node is `done` with the outputs.
- `failed`: the node fails. The message has the form "Node sub: workflow fails failed in node bad. Node bad: ...". It names the inner node and the error. Nested levels add one prefix each.
- `stopped` because a person rejected inside it: the node records `stopped`, and the parent run ends `stopped` with the same rules as a Human reject in the parent. The driver starts no new node, cancels every pending request, and marks the nodes that did not start as `not_run`.
- The cancel rule reaches the whole tree. `cancel_requests` and `pending_requests` of a run cover the run and all its sub-runs. A sibling sub-run gets its request cancelled. Its node records `not_run` with "Run stopped by person". The status `stopped` of that sub-run does not come from a reject.
- A run with a cancelled node ends `stopped`. A sub-run with a reject inside gives a `stopped` node. A sub-run with only a cancel gives a `not_run` node.
- `is_stopping` also checks the parent runs. A Human node in a sub-run that opens after the parent starts to stop is cancelled.

Records and API:

- New columns: `flow_runs.parent_run_id`, `flow_runs.parent_node_id`, `flow_node_runs.sub_run_id`, and `flow_events.sub_run_id`. `create_tables` adds them to an old database.
- `GET /runs/{id}` and `read_run` show `sub_run_id` on each Workflow node run.
- `GET /workflows/{id}/runs` lists only top-level runs. The query parameter `include_sub_runs=true` adds the sub-runs.
- The SSE stream of a run carries the events of all nested sub-runs, live and in the replay, in the order of `seq`. Each event has its `run_id`. The `running` event of a Workflow node has `sub_run_id`, so the UI can link the frame to the inner events. `Last-Event-ID` works across the tree.
- `GET /runs/{id}/human/requests` includes the requests of sub-runs. `GET /human/requests` lists them as before.
- A rerun of a Workflow node starts a new sub-run with the next attempt number.
- "Update available": the save response and the check response have the new field `updates`. It maps each Workflow node id to `workflow_id`, `version`, `latest_version`, and `update_available`.

Tests:

- Fast scenarios in `tests/sub_scenarios.py`: `sub_nested` (two levels, outputs, run list, events and replay, rerun), `sub_failure` (inner error, bad sub-workflow), `sub_reject` (reject stops the parent, the request list, a cancel of a sibling sub-run), and `sub_update`.
- The `integration` test `tests/test_flow_sub_live.py` runs a parent with a Workflow node whose sub-workflow uses `make_list`, on the live `flow-api`.
- After the rebuild and the worker restart, the worker journal shows `app_version=0.2.0`. The `/health` reply shows `app_version` 0.2.0.

Evaluation against design 5.6:

- "Runs another saved workflow": done.
- "The node is a highlighted frame with all inner nodes": the backend gives the data (sub-run link, nested events). The UI is not built.
- "Inner nodes are read only", "An Open button": UI items. Not built.
- "Frame inputs are the Start inputs, frame outputs are the End outputs": done, through the derived ports and the run-time check.
- "Fixed version, update available": done in the save and check responses.
- "A workflow cannot contain itself": the check from step 2 stays. A sub-workflow is checked again before it starts.
- "Inner nodes show run data like other nodes": done. Each inner node has its node runs and events in the sub-run.

Open items:

- This item is fixed. See "Step 7 evaluation fixes".
- The node record of a Workflow node has no summed usage of the inner Agent nodes.
- A test run leaves workflows and runs in the live database.

## Step 7 evaluation fixes

- `POST /runs/{id}/nodes/{node}/rerun` starts the rerun and returns 202 at once. The body has `node_run_id`, `attempt`, and the status `running`. The Human rerun returns its new request.
- The rerun writes the node status events to the run event stream. The events of the sub-run of a Workflow node rerun appear too.
- The event stream stays open while a rerun of the run is active. It ends after the last rerun finishes. `active_reruns` reads the DBOS workflows `flow_rerun` that are pending or enqueued.
- A second rerun of a node is refused with 409 while one rerun of that node is active.
- `read_run` returns the newest attempt of each node in `node_runs`. The new field `history` has all attempts.
- The package version is 0.3.0. The tests wait for the new attempt in `history`.
- Fast tests: the 202 before a slow executor ends, the events after the run is done, the stream end, and the 409.

## Step 8 Editor UI

The new package is `packages/flow-web`. It has no dependency on `packages/web`. It uses the same pinned versions of React, ui-sdk, dagre, zod, Vite, and TypeScript. The dev server listens on `127.0.0.1:5174`.

Files:

- `packages/flow-web/src/api`: zod schemas for every API reply, and the fetch client. `ApiError` carries the status, the code, and the problems.
- `packages/flow-web/src/derive`: port derivation in TypeScript. It matches `derive.py`, including the built-in `make_list` and `convert_type`.
- `packages/flow-web/src/layout`: the dagre layout from left to right, the rows of each node, and the wire geometry.
- `packages/flow-web/src/problems/marks.ts`: the map from backend problems to marks.
- `packages/flow-web/src/state`: the reducer of the editor and the pure workflow operations.
- `packages/flow-web/src/editor`: the canvas, the node card, the camera, the toolbar, and one panel for each node type.
- `packages/flow-web/src/ui`: the ui-sdk controls, the value field, and the type editor.
- `bin/flow-web.sh`: starts and stops the dev server. It reads the token from the `flow-api` container, as `run.sh` does for the engine. It never prints the token.
- `packages/flow-web/vite.config.ts`: the proxy `/api` to `flow-api`. It adds the bearer token from `SOSHO_ENGINE_API_TOKEN`.

Parity of the derivation:

- The file `packages/flow/tests/golden/derive_cases.json` holds 18 cases. Python generated the expected values once. The file is now the shared contract.
- `packages/flow/tests/test_flow_derive_golden.py` and `packages/flow-web/src/derive/derive.test.ts` read the same file.
- The vitest test found one drift at once: the outputs of a Start node drop `required` and `default`. This is fixed.
- Two cases compare only that conflicts exist. The text of a pydantic message cannot match in TypeScript.

Design choices:

- A new workflow opens with one Start node and one End node. The first save has `base_version` 0.
- The UI keeps the saved ports in each node. After each edit, the reducer derives the ports again. A fixed value whose input vanished is removed. A wire whose port vanished stays.
- A new wire replaces the older wire on the same input and removes the fixed value of that input. Any pair of types is allowed. The backend reports a mismatch.
- A wire that has no matching dot draws red and dashed to the edge of the node. This is only geometry. The reason comes from the backend.
- The marks come from the save response. An edit drops the marks of that node and of its wires. A refused save (422) gives problems with the text `nodes.N.` in the message. The UI maps them to the node by its position.
- A name field keeps only identifier characters. This is an input mask, not a check rule.
- A 409 shows "This workflow changed elsewhere" with a Reload button only.
- The save button appears only when the workflow has changes. The panel, the expand button, and the delete wire button appear only when they apply.
- Custom code uses the parse endpoint. "Add to library" saves the item under the name of the function and uses its new version. "Use only in this workflow" keeps the code in the node.
- The "based on" note of a prebuilt prompt is not saved. After a reload, the note shows only when the prompt text equals a catalog prompt.

Tests: 5 vitest files with 34 tests. They cover the derivation parity, the zod schemas, the layout, the mapping of problems, and the editor reducer.

Browser check with Playwright on the live `flow-api`: Start with `topic`, Function `make_list` with a fixed value, End with `items`, three wires made by drag, an Agent node with `{tone}` that adds the `tone` dot, and a save with no problem. A wire from a list output to the text input `tone` saved as version 2 with a red wire and the tooltip "The output type does not match the input type of tone." A stale save showed the 409 message. A custom code check showed the inputs and outputs. An object field expanded to its field dots. Screenshots are in `/tmp/flow-web/step8-*.png`.

Evaluation against the design:

- 3.1 to 3.3, 3.5: done. The wires are made by drag. The backend checks the types and the count.
- 3.4: done. An output dot can have many wires.
- 3.6: done. An object output expands in nested levels. A wire from a field opens its path by itself.
- 3.7: done through the `make_list` item.
- 3.8, 3.9: done. The panel shows the fixed value of an input with no wire. A wire removes the fixed value.
- 4.1 to 4.3: done. A setting is a field in the panel. Only inputs show dots.
- 4.4, 4.5: done. The reducer derives the ports and saves them with the node.
- 4.6: done. The `{name}` rule works in prompts, messages, and fixed text values. The browser check shows the dot at once.
- 4.7: done. A wire stays and shows red. The wire mark comes from the backend.
- 4.8: done. Each node has a title.
- 5.1 to 5.6: all six node types have a panel with the fields of the design. The Workflow frame (5.6) is step 10. The node shows "update available" from the save response.
- 7.1, 7.2: done. The only local rules are the input mask for names and the geometry of a dangling wire.
- 7.3: done. Edits stay in the browser until Save.
- 7.4: done. Number field, toggle, dropdown, rows with add and remove, one field for each object field, and a text field.

Open items:

- The panel of the Workflow node shows versions from `/workflows/{id}/versions` and does not show the inner nodes. Step 10 adds the frame.
- The tool list is empty until the host worker publishes it.
- The browser logs a console error for each expected HTTP 409 and 404 reply. The page code raises no error.
- A test run leaves workflows in the live database. The workflow `pw_step8_demo` is one of them.
- No undo and no copy. The task did not ask for them.

## Step 8 evaluation fixes

- The Agent setting `prompt_base` holds the name of the prebuilt system prompt. The field never creates inputs and has no effect at run time. The package version is 0.3.1. The panel shows "based on: <name>" and adds " (changed)" when the text differs from the catalog text. It clears the field when the prompt is empty.

## Step 9 Run view

The run view is in `packages/flow-web/src/run`. It reuses the canvas, the layout, the panel and the controls of step 8. The route `#/w/<workflow>/runs/<run>` opens it. The optional query `?node=<id>` selects a node.

Files:

- `api/run-schema.ts` and `api/client.ts`: zod schemas and calls for runs, events, human requests, rerun and reply. `ApiError` also carries the `inputs` of a 422 refusal.
- `run/run-state.ts`: the pure reducer of the event stream. It keeps one record for each run id, so nested `run_id` events route to their own run. It keeps all attempts of each node, the agent step lines, the agent text and the `sub_run_id` links for step 10. It ignores an event with an old `seq`.
- `run/events.ts` and `run/stream.ts`: a small server sent events parser and a fetch reader. The reader sends `Last-Event-ID`, so a rerun or a dropped link continues from the last event.
- `run/use-run.ts`: the stream, the run detail (for the usage and the inputs), the pending requests of the run, and a clock for running nodes.
- `run/shape.ts` and `layout/layout.ts`: the layout takes an optional shape for each node. A node in the run view stacks its rows. Each output has a preview block under its row. The lead block holds the error, the live agent text or the "Answer" prompt.
- `run/run-node.tsx`, `run/value-block.tsx`, `run/wire-labels.tsx`: the node card, the preview with "show all", and the wire labels.
- `run/run-panel.tsx`, `run/human-form.tsx`, `run/typed-form.tsx`, `run/forms.ts`: the node panel, the Human form and the typed fields.
- `run/start-dialog.tsx`: the Run control and its form.
- `run/history.tsx`, `run/pending.tsx`, `run/run-toolbar.tsx`, `run/run-page.tsx`, `run/use-target.ts`: the run list, the global indicator, the toolbar and the page.

Design choices:

- One code path for live and old runs. The page always reads the event stream from the start. A finished run replays and ends.
- The cost shows only when the usage cost is more than zero. Local models report zero.
- The Human form is in the node panel. The node shows "Waiting for an answer" and an Answer button. The indicator at the top right lists the pending requests of all runs and opens the run with the node selected.
- A wire label shows the value of the source output at the wire path. Hover shows the full value in a ui-sdk tooltip. A click pins the full value in a card. The pin is the wire selection.
- A node in the run view has a fixed height for its state. The live block has a fixed height, so the layout does not move while the text grows.
- A 422 refusal of a run start shows the input problems on the form. The problems of the workflow show on the form too. In the editor they also become marks on the canvas.
- The Run control is off when the editor has unsaved changes or the viewed run is not the latest version. The run view has no edit control.

Tests: 3 new vitest files with 7 tests: the event reducer with the frame parser, the values and the layout shape, and the form fields.

Browser check with Playwright on the live `flow-api`, console clean on a fresh load: refusal on the form, a run of Start, `make_list` and End with previews, wire labels, pin and rerun with two attempts, a Human run answered with a 422 on a missing field, a Human reject with `stopped` and `not_run`, a `convert_type` failure with "abc", the global indicator, run history, and an old run of version 2 while version 3 exists. One Agent run with `local-uncensored` and `read` and one rerun of it. Screenshots are in `/tmp/flow-web/step9-*.png`.

Evaluation against the design:

- 8.6: done. The page loads the workflow version of the run. The old run shows the old graph and values.
- 8.7: done. Click pins the full value of a wire.
- 8.8: done. The rerun uses the 202 reply and the events. A 422 refusal shows the input problems in the panel. Not seen live with a bad input.
- 9.1: done. Each output shows its value under the node title row.
- 9.2: done. About 3 lines, "show all" expands in place, up to 12 lines, then it scrolls.
- 9.3: partly verified. The "Working" block showed live. The events carry steps and text, and the panel showed the step line. The browser tool was too slow to capture a live step line or text on the canvas.
- 9.4: done for the label and the pin. The tooltip is the ui-sdk tooltip. A screenshot of the open tooltip is not taken.
- 9.5: done. Status color, time and cost. The cost never showed, because local runs cost zero.

Open items:

- The frame of a Workflow node is step 10. The data (`subRuns`, nested run records) is kept.
- A request inside a sub-run opens the root run and selects no inner node.
- The test runs leave `pw9_*` workflows and runs in the live database.

## Step 9 evaluation fixes

Backend:

- `HumanRequest.workflow_id` now holds the workflow of the run, also in a sub-run. The new field `dbos_id` holds the DBOS workflow that receives the reply. `deliver` sends to `dbos_id`. A rerun has a DBOS id that differs from the request id, so the two fields stay apart.
- `create_tables` adds the column `dbos_id` to old databases. It copies the old `workflow_id` into `dbos_id` and reads the workflow from the run. The package version is 0.3.2. The API was rebuilt and `sosho-flow-worker.service` was restarted. `/health` shows `0.3.2`.
- The FAST scenarios `human_reply` and `sub_reject` assert `workflow_id` and `dbos_id` for a top-level run and for a sub-run.
- The pending indicator uses `workflow_id` again to open the run.

Run view:

- Design 9.3 is verified. `packages/flow-web/e2e/run-view.ts` serves a synthetic run through `page.route`. The event stream comes from a local server with slow events: node running, four `agent_step` events, growing `agent_text`, then done. The screenshots `/tmp/flow-web/step9-fix-live-*.png` show the step lines and the live text in the node. It found no bug. The check is not in `make test`. The script needs `bin/flow-web.sh` and `playwright-core` with Google Chrome.
- The pinned value card is opaque, sits above the nodes, and opens under the lower of the two nodes of the wire. It does not cover the port labels of these nodes. It closes with Escape and with the close button.
- The script checks that no preview covers a port label. The Start layout had no overlap in the synthetic run.
- The tooltip shows only when the full value differs from the label. The same short value does not show twice.
- Wire labels that collide stack vertically. `run/label-layout.ts` has a unit test.
- Screenshots: `/tmp/flow-web/step9-fix-labels.png`, `step9-fix-tooltip.png` and `step9-fix-pinned.png`.

Open items that remain: the frame of a Workflow node (step 10), a request inside a sub-run that selects no inner node, and the `pw9_*` test data in the live database.

## Step 10 Workflow node frame

The Workflow node draws as a frame with the inner nodes and wires of its sub-workflow at the fixed version. The frame works in the editor and in the run view.

Files in `packages/flow-web/src`:

- `layout/layout.ts`: the compound layout. `layoutGraph(workflow, open, options)` takes `shape` and `frames`. It lays out each sub-workflow with dagre first, then uses its size as the size of the frame node in the outer dagre graph. A frame contains its nodes and nothing overlaps. Nested frames work to depth 8. A node path joins the ids with `/`, for example `sub/sub/lst`. `wireEnds` takes a path prefix. `wiredKeys` lists the wired dots of all scopes.
- `layout/subs.ts` and `editor/use-subs.ts`: find the missing sub-workflow versions, then load them with `GET /workflows/{id}/versions/{n}`. A version never changes, so the loader caches it.
- `editor/canvas-nodes.tsx`, `editor/read-only.ts`: the card of each node, and the rights of a node by depth. `editor/frame-controls.tsx`: the version, "Use vN", "Open" and collapse controls. `editor/use-collapse.ts`: the collapsed frames.
- `editor/camera.ts`: `anchorView` keeps the toggled node at its screen position, so a collapse or an expand does not jump.
- `run/run-state.ts`: `scopeRun` follows the `sub_run_id` of the latest attempt of each frame to the run of its inner nodes. `run/scope-view.ts`: status, attempt and label scopes by node path. `run/use-run-layout.ts`, `run/use-detail.ts`: layout shapes by path, and the attempts of an inner node.
- `run/use-target.ts`: a request in a sub-run gives the chain of `parent_node_id` up to the root run. The node path is the chain and the waiting node.
- `state/workflow-ops.ts`: `pendingUpdate` and `switchVersion`.

Design choices:

- A Workflow node with a loaded sub-workflow is a frame. Before the load, it is a plain card. A failed load or a cycle gives a frame with a message. See "Step 10 evaluation fixes".
- The frame inputs are the node inputs, which are the Start inputs of the sub-workflow. The frame outputs are the End outputs. They sit in two columns at the left and right edge of the frame. The inner Start and End nodes are drawn too.
- Inner nodes get the path as id. The path is the key of the open ports, the expand state, the selection and the wire pin.
- Inner nodes are read only: no select, no wire start, no delete, no switch. Their dots carry `data-readonly`, so a drop of a wire ignores them. Inner wires have no hit area.
- "Open" is a button in the frame header. In the editor it is disabled with the tip "Save your changes before you open another workflow." when the workflow has unsaved edits. This is the same pattern as the run history and the Run control. The run view has no unsaved edits, so it is always on.
- "Update available" shows from the `updates` field of the save response. The note and the "Use vN" button show only when the latest version is newer than the node version and the workflow is the same. The switch is a patch of the node, so the workflow is dirty until the next save. The panel button uses the same function.
- The frame loads the version that the node names. An old run loads the root workflow of its version, so each frame shows the sub-workflow version of that run.
- The inner node state comes from the run of the frame, found through the `sub_run_id` of its latest attempt. A rerun of a Workflow node has a new `sub_run_id`, so the frame shows the new sub-run. A frame that never started shows its inner nodes as "not run". The cards carry `data-run` with the run id.
- A request in a sub-run opens the root run with `?node=sub/ask`. The page rewrites the hash with the root run id, so a reload keeps the selection.
- An inner node can be rerun in its sub-run. See "Step 10 evaluation fixes".
- Collapse is a toggle in the frame header. The default is expanded. Collapsed frames are plain cards with an expand control.

Tests: 6 new vitest files. The flow-web package has 61 tests in total. They cover the compound layout (containment, no overlap in every scope, two levels, order, collapse, missing sub-workflow and a cycle), the frame ports, the read-only rules, the update switch, the routing of nested run state, the missing references and the camera anchor.

Browser checks on the live `flow-api` with `e2e/sub-workflow.ts`, console clean: a sub-workflow with Start, `make_list` and End, a parent with a Workflow node that the script adds and wires in the editor, a run of the parent with the inner results in the frame, a new sub-workflow version with the note after a save, the switch and the second save, "Open" disabled with unsaved edits and the navigation to the source workflow, old runs with v1 and v2, a Human node in a sub-workflow answered from the pending indicator with the inner node selected, a nesting of two levels, the rerun of a frame node with a new sub-run, and a collapse and expand with a jump of 0 px. `e2e/run-view.ts` has a new scene where an inner Agent shows live steps and text in the frame. Screenshots are in `/tmp/flow-web/step10-*.png`.

Evaluation against design 5.6:

- "Runs another saved workflow": done.
- "The node is a highlighted frame with all inner nodes": done. Inner nodes and wires come from the API at the fixed version.
- "Inner nodes are read only": done in the editor.
- "An Open button": done. It follows the unsaved edit rule.
- "Frame inputs are the Start inputs, frame outputs are the End outputs": done. Outer wires end at these dots.
- "Fixed version, update available": done. The switch is local and the next save applies it.
- "A workflow cannot contain itself": the backend check stays. The layout also stops a cycle.
- "Inner nodes show run data": done. Status, previews and wire labels show in the browser. The live Agent steps and text show in a synthetic run. A live Agent run in a frame was not started, because no model call is allowed in this step.

Open items:

- The marks of the backend are shown for the nodes of the open workflow only, not for inner nodes.
- The test runs leave `pw10_*` workflows and runs in the live database.

## Step 10 evaluation fixes

A. Guard for unsaved edits.

- `src/nav/guard.ts` holds one guard. `createGuard` keeps the dirty flag and the held move. `attempt(go)` runs the move at once when the editor is clean. Otherwise it holds the move. `discard` clears the flag and runs the held move. `stay` drops it.
- Every navigation of `app.tsx` goes through `attempt`: the Back control, "Open", the run history, the pending indicator and the list. The editor sets the flag with `useLeaveGuard(dirty)`.
- The browser back button changes the hash first. `handleHashChange` pushes the hash of the editor again, so the URL stays. It then holds the move to the new hash.
- `beforeunload` calls `unloadBlocked`. A tab close or a reload with unsaved edits shows the browser prompt.
- `src/nav/leave.tsx` shows a ui-sdk alert dialog with "Stay" and "Discard changes".
- Tests: `src/nav/guard.test.ts` has 5 tests. `e2e/sub-workflow.ts` checks the Back control, the browser back button and the tab close.

B. A frame that fails to load.

- `useSubs.failed` is a map from the version key to the error message. `layoutGraph` takes it as `frames.failures`.
- A failed load gives a frame with the message "This workflow version could not be loaded" and the reason. A cycle gives a frame with the message "This workflow contains itself". Both have the ports, the "Open" control and a fixed message area. They have no collapse control. A load in progress is still a plain card.
- Tests: 2 new tests in `src/layout/compound.test.ts`. The e2e script mocks a 404 for the load and a self-containing version for the cycle. The 404 console errors of that step are expected and filtered.

C. Rerun of inner nodes.

- `POST /runs/{sub_run_id}/nodes/{node}/rerun` already worked. A sub-run is a normal run with its own workflow id and version. The new attempt is stored in the sub-run.
- One backend gap: the event stream of the root run ended when only the sub-run had a rerun in progress. `api/events.py` now checks the whole run tree with `_tree_busy`. The package version is 0.3.3. `flow-api` was rebuilt and `sosho-flow-worker.service` was restarted. `/health` shows `0.3.3`.
- Backend test: the scenario `sub_nested` reruns `pack` in the inner sub-run. It reads the events of the root run and sees the running and done events.
- Web: `run-page.tsx` sends the rerun to the sub-run id of the scope of the node. The control is off while the sub-run runs.
- The parent run after an inner rerun: the frame shows the new attempt of the inner node. The parent node keeps attempt 1 with its old outputs, and the parent outputs do not change. The panel of the inner node lists both attempts. To pass the new result on, rerun the frame node.

D. Port labels of a frame.

- `layout.ts` sizes the input column and the output column from the longest name plus type, with a minimum of 96 px. `FrameInfo` has `inCol` and `outCol`. The frame width and the inner offset use them. The cards use them as grid columns and show the full text.
- Test: the frame port columns hold long names and the inner nodes stay between the columns.

Screenshots are in `/tmp/flow-web/step10-fix-*.png`.

Open items:

- The marks of the backend are shown for the nodes of the open workflow only, not for inner nodes.
- The test runs leave `pw10_*` workflows and runs in the live database.

## Step 11 Capability functions

Package version 0.4.0. The library has six new items. Each item has a typed signature, a Pydantic settings model, a settings schema for the UI, and a clear `NodeError` text. No item has a template setting, because no item has a typed text setting. Each text value is an input.

Placement. All six items run on the `flow_host` queue. `queues.queue_for` routes a Function node with an item in `HOST_ITEMS`. The items need the network, the host tools, the run folder, or the LiteLLM key. `make_list` and `convert_type` stay in the API. The flow-api container cannot see the run folder of the host, so the file items are host items.

Items:

- `youtube_transcript`: input `url`. Outputs `title`, `transcript`, `segments` (a list of objects with `start` and `text`). Setting `language`. It loads `.agents/skills/youtube-digest/scripts/yt-transcribe.py` by path and reuses `extract_video_id`. It then calls `youtube-transcript-api` for the timed segments, as the script does. The title comes from the YouTube oEmbed endpoint. The package `youtube-transcript-api==1.2.6` is a new dependency of `sosho-flow`.
- `github_repo_info`: input `repo` (`owner/name`, a URL, a URL with a path, or `git@github.com:owner/name.git`). Outputs `description`, `stars`, `language`, `topics`, `readme`. Setting `readme_max_chars`. It uses `gh api` when `gh` is on the PATH, and the public REST API when `gh` is missing or not logged in. It never reads or prints a token. The github-scout scripts read the repo page through Dokobot and give no typed fields, so they are not reused.
- `x_posts_fetch`: input `query` (not present when the source is `bookmarks`). Output `posts` (the distilled markdown of the harvest). Settings `source` (`user`, `search`, `bookmarks`) and `screens`. It runs `.agents/skills/social-x/scripts/x-harvest.sh` with `--out` in a temporary folder. If the script fails, if `dokobot` is missing, or if the page shows a login wall, it fails with "X needs your logged-in Chrome session".
- `embed`: input `text`. Output `vector`. It posts to the LiteLLM `/embeddings` route with the role `embed`, directly, holds the role gate, and records the token usage.
- `write_file`: inputs `path`, `content`. Output `path`.
- `read_file`: input `path`. Output `content`. Both use the run folder of the run (`run_folder`, now in `run_folder.py`). `safe_path` refuses an empty path, a null character, an absolute path, `~`, a backslash start, a drive letter, any `..` part, and a symlink that leaves the folder. A file larger than 10 MiB or not UTF-8 text is refused on read.

New files: `capabilities.py` (the registry), `function_item.py` (the base class `HostItem`), `cap_youtube.py`, `cap_github.py`, `cap_x.py`, `cap_embed.py`, `cap_files.py`, `run_folder.py`.

Model functions that wait for models. `models.yaml` has no rerank, speech to text, text to speech, or image generation role. No fake items exist. These four items are waiting for the models.

Tests:

- Fast: `test_flow_capabilities.py` (signatures, schemas, URL forms, path safety, queue routing, a write and read in a temporary run folder) and `test_flow_capability_errors.py` (the error mapping with fakes of the script calls, the HTTP transport, the `gh` choice, and a fake `dokobot` that runs the real `x-harvest.sh`).
- Integration: `test_flow_capabilities_live.py` runs one workflow on the live `flow-api` and the host worker with YouTube, GitHub, embed, `write_file` and `read_file`. A second workflow checks the error of a path with `..`.
- X was tried once by hand with `dokobot` on the PATH. Result: "No local bridge running." The X item is not verified against a real session. The service PATH of `sosho-flow-worker.service` has no `dokobot`, because it is in `~/.nvm/versions/node/v24.15.0/bin`. The X item fails with "X needs your logged-in Chrome session. The dokobot command is not on the PATH." until the owner adds that folder to the PATH of the unit.
- Fix: `bin/flow-worker-service.sh` now resolves the folders of `dokobot`, `node` and `pi` with `command -v` in a login shell (with a scan of the nvm folders as a fallback) and puts them in the unit PATH.
- The video `jNQXAC9IJBo` gave `VideoUnavailable`. The integration test uses `dQw4w9WgXcQ`.

Deploy: the version is 0.4.0. `flow-api` was rebuilt and the worker was restarted. `/health` shows `0.4.0`. The worker journal shows `app_version=0.4.0`.

UI: no change in `packages/flow-web`. The picker and the settings form read the catalog. A Playwright check on the live flow-api with the dev server on 5174 showed the six new items in the picker. The settings showed "Readme Max Chars" for GitHub, and "Source" with "Screens" for X. The screenshot is `/tmp/flow-web/step11-library.png`.

Evaluation against design section 6:

- 6.1 Data helpers: done in step 2.
- 6.1 Capabilities: YouTube transcript and GitHub repo info are done and verified live. X posts fetch is built and not verified.
- 6.1 Model calls: embed is done and verified live. Rerank, speech to text, text to speech and image generation wait for the models.
- 6.1 Custom code: done in step 5.
- 6.2 Text templates are not an item: kept.
- 6.3 to 6.8 Custom code rules: not changed in this step.

Open items:

- The X item needs the owner to log in and to start the Dokobot bridge. The worker PATH needs the `dokobot` folder.
- `youtube_transcript` can fail with `RequestBlocked` or `IpBlocked` from a cloud IP address. Not seen on this host.
- The unauthenticated GitHub API has a limit of 60 requests each hour. `gh` login raises it.
- The live tests leave `caps_*` workflows in the live database.

## Step 12 Migration and removal of the old system

The owner approved this step. The package version is 0.5.0. The old engine and web UI are gone. The inventory is in `/tmp/step12-inventory.md`, which is not part of the repository.

Decisions:

- Workflows. The 22 `workflows/uc-*.json` templates are now `packages/flow/workflows/uc_*.json`. All 22 pass `check_workflow` with no problem. Mapping: trigger to Start, agent to Agent, llm to Agent with no skills, human to Human with "allow reject", tool `echo` and `text_join` to nothing (they only passed text on), router to nothing. An old llm node got its input through a wire and a `{name}` placeholder. A Human node gets a prefilled field and its reviewed text feeds the next node, so the next node waits for the approval. Nothing was marked not migratable. `packages/flow/workflows/README.md` lists the changes.
- Router. `uc_myth_research` had two branches with the same condition. The router never chose. The Agent `report` follows the Agent `investigate`.
- Schedules. The three cron workflows (`uc_webscraper`, `uc_x_posts`, `uc_youtube`) had no input values for the schedule. They start manual. The description tells how to set a schedule.
- Lost old settings: `max_turns`, `thinking`, node timeouts, and the wait limit of Human nodes. They have no equivalent in the new scope.
- Seed. `python -m sosho_flow seed` reads the files and calls the API. It creates each workflow that has no version. A workflow that has a version stays as the owner left it. `bin/flow-seed.sh` runs it. `make setup` and `make flow-seed` call it. Two runs gave "created 22, kept 0" and "created 0, kept 22".
- Token. `SOSHO_ENGINE_API_TOKEN` is now `SOSHO_FLOW_API_TOKEN`. `bin/ensure-secrets.sh` copies the old value when the new key is missing, so the token did not change. The old key stays in the secrets file. The port variable `SOSHO_ENGINE_PORT` is gone.
- Ported: the flow live tests, the flow-web proxy, the pi launcher secret filter, and the worker env test (now on `bin/flow-worker-service.sh`).
- Removed without a port: the `role_defaults.json` target of `bin/generate-model-config.py` (only the old engine read it), `tests/integration/test_engine.py`, `test_engine_worker.py`, `test_memory_engine_bridge.py`, and `test_memory_pi_bridge.py`. The two memory tests used the engine adapter. The memory layer stays deferred, so no flow adapter exists. No MCP tool or pi extension used the engine API.
- Services. The `engine` container and the image `sosho-engine:latest` are removed. The unit `sosho-worker.service` was uninstalled with its own script, which is deleted with `run.sh` and `docker/Dockerfile.engine`. The database `sosho_engine` in the `postgres` service was not dropped. Its data stays in place. The `strata`, `litellm`, `llama-cpp`, and `postgres` services and their volumes were not touched.
- Make. `make up` starts the compose services, the flow worker, and the flow-web dev server. `make down` stops all three. `make logs` follows the compose and worker logs. The `RELOAD` mode is gone.
- Port. The flow-web dev server runs on 5173. The flow-api CORS list already had 5173.
- Docs. `docs/web.md` and `docs/workflow-refactor-plan.md` are deleted. `docs/HANDOFF.md` also had facts about the owner decisions, the traps, and the local inference work, so it stays. Its engine parts are replaced. The rows and rules of `AGENTS.md` point to `packages/flow` and `packages/flow-web`.

- Dev dependency. `httpx2==2.17.1` is new in the root dev group. The old engine pulled it in without a pin. The starlette `TestClient` needs it for types, and pyright gave 310 errors without it.

Checks: `make test FAST=1` exit code 0 after the last commit of this step. `rg` finds the old names only in this log, in the token migration of `bin/ensure-secrets.sh`, and in its test.

Open items:

- The live workflow database holds the 22 seeded workflows, plus the `pw10_*`, `caps_*` and `live_*` test leftovers of earlier steps.
- Runs of the old engine are not readable in the new UI. Their data stays in `sosho_engine`.
- The old pi tests of the engine (fault proxy and the prompt order) have no flow version.

## Final state

The flow system is the only workflow system. The package version is 0.5.1.

### What works, verified

- The pi tests of the old engine have a flow version. File `packages/flow/tests/test_flow_agent_pi_live.py` has three `integration` tests. All three passed in one run, 3 passed in 18.47 seconds.
  - A provider error from a fault proxy fails the Agent node with "pi model error: ". The proxy saw one request.
  - An unknown role fails the Agent node. The error names the role.
  - Pi gets the system prompt before the user prompt. The test reads `events.jsonl` of the node.
- The full test run is `make test`. The first run exited with code 2. Pyright found one type error in the new test file, and the fix is in the test code. The second run exited with code 0. The pytest step reported "475 passed in 253.45s" and the yue2 step "4 passed". No live test uses a cloud role.
- The live database cleans itself. `packages/flow/tests/conftest.py` takes a snapshot before the session. It deletes the new test rows after the session, through `packages/flow/tests/live_cleanup.py`. The second full run left no test workflow in the database.
- One cleanup removed the old test rows from `sosho_flow`. It deleted 188 workflows, 244 versions, 201 runs, 633 node runs, 1662 events, 17 human requests, 19 library rows and 815 DBOS status rows. The 22 `uc_*` workflows stayed. The list is in `/tmp/step12-cleanup.md`, which is not part of the repository.
- The demo workflow "YouTube summary" (id `youtube_summary`, version 3) was built in the browser on port 5173. Flow: Start with `url`, Function `youtube_transcript`, Agent with role `local-uncensored` and the `summarizer` prompt, Function `write_file`, End. The save gave "No problems".
- Run `266fc7cf4954487b9e1c2252571a3dd8` used the video `jNQXAC9IVRw`. The live view showed the nodes while they ran. The run ended `done` with `title` "Me at the zoo" and three `points`. The file `summary.md` holds "# Me at the zoo". It is in `~/.sosho/runs/flow/266fc7cf4954487b9e1c2252571a3dd8/`. Screenshots: `/tmp/flow-web/final-01-editor-empty.png` to `/tmp/flow-web/final-06-done.png`.
- The demo workflow stays as an example for the owner. Version 4 joins the points and writes the title and the points to `summary.md` (see the polish evidence).

### Owner actions

- Log in to X in the host Chrome session. The X function fails without it. It failed clearly in the tests.
- Start the Dokobot bridge. The functions and skills that use Dokobot need it. Not verified in this step.
- Run the strata calibration and the speed check from `~/rustingstrata/tasks.md`. Not verified in this step.
- Set the schedules again for `uc_webscraper`, `uc_x_posts` and `uc_youtube`. They start manual now. Their descriptions tell how to set a schedule.
- Remove the old key `SOSHO_ENGINE_API_TOKEN` from the secrets file when you no longer need it. The new key `SOSHO_FLOW_API_TOKEN` has the same value.
- Drop the database `sosho_engine` when you no longer need the old run data. It was not touched.

### Deferred features

- Branches
- Loops
- Retry
- Limits
- The memory layer
- Rerank
- Speech to text
- Text to speech
- Image generation

### Known open items

- A Function input that no longer exists keeps its wire in the editor. The wire shows a red mark with "Input points does not exist." The save then reports one problem. A wire that you add back and delete clears it. A test of the editor requires this behavior, so it is not changed.
- A wire from a list output to a text input is a problem. The editor accepts the wire. The save reports it. Use the `join_list` item to turn a list into text.
- The editor moves the nodes after each edit. A script that drags wires needs a new screenshot after each wire.
- Runs of the old engine are not readable in the new UI. Their data stays in `sosho_engine`.

### Polish evidence

- Wire drag. The cause was motion, not the pointer events. After a wire, the nodes slid to new places for 240 ms and the camera fitted the new layout with a tween. The wires moved at once. The drop test read the dot under the pointer, so a drop on a moving dot missed. A press on a moving dot missed too. An unhandled `pointercancel` could also leave a gesture open. Fix in `packages/flow-web/src/editor`: the nodes and the camera move at once after an edit (`styles/motion.css`, `camera.ts`). The press and the drop use the final layout with an 18 pixel radius (`layout/drop.ts`, `canvas.tsx`). The old hit test on the page stays as a fallback. `pointercancel` ends the gesture. Test: `e2e/wire-drags.ts` makes 5 drags in a row with no wait and passed 4 runs in a row. Before the fix it failed at drag 2 every time. Vitest: `layout/drop.test.ts`.
- Wire labels. A label sat at the middle of its wire, so it could cover a node or a frame. `run/label-layout.ts` now takes the node boxes and the frame rings as obstacles. It tries points along the wire and then stacks. The chip width limit is 104 pixels, which fits the gap between two columns. Tests: `run/label-layout.test.ts` and a check in `e2e/run-view.ts` that no chip covers a node or a frame header. Screenshot: `/tmp/flow-web/polish-labels.png`.
- Tick pruning. DBOS 3.7.0 has `DBOS.list_workflows_async` and `DBOS.delete_workflows_async`, which delete the steps too. Each tick calls `prune_ticks` in `ticker.py`. It lists only finished workflows with the name `flow_schedule_tick`, older than 24 hours, 500 at most, and deletes them without children. The run workflows stay. FAST test: `tests/test_flow_tick_prune.py`. After the rebuild the live ticks end with `SUCCESS`. The oldest live tick is 14 hours old, so no live row was deleted yet. Not verified on a live row older than 24 hours.
- Deploy. Version 0.5.1. `docker compose up -d --build flow-api` ran and the worker restarted. `/health` shows `0.5.1`. The worker journal shows `app_version=0.5.1`.
- Run folders. `/tmp/polish-folders.md` lists 54 folders (47 run folders and 7 log folders) whose run id was not in `flow_runs`. They are deleted. The `_catalog` and `logs` folders and the folders of the one existing run stay. `tests/live_cleanup.py` now deletes the run folders and log folders of the runs that it deletes. FAST test: `tests/test_flow_live_cleanup.py`.
- `join_list`. New data helper in `functions.py` and `derive/library.ts`. Input `items` (list of text), setting `separator` (default a newline), output `text`. FAST tests: `tests/test_flow_functions.py` and `derive/library.test.ts`. The demo "YouTube summary" is version 4. A Function step `join_list` turns `points` into text. The `write_file` content is `# {title}\n\n{points}`. One rerun with the role `local-uncensored`, run `30426805365342bcaa754a3c046e4e72`, ended `done`. `summary.md` holds "# Me at the zoo" and the four points.

## Repair R1 Restore the old app shell

The first flow-web build replaced the app shell without the owner asking. R1 restores the old shell from `packages/web` at commit `f592672`. Only the node and wire internals stay new.

Restored parts:

- Path routes `/` and `/w/:id?v=N&run=ID` and a not-found page. The extra `node` query parameter keeps deep links to a node.
- Left panel with the Workflows and Runs tabs, collapse that survives a reload, a run list with a waiting badge, a 5 second poll, and a sound toggle with a chime.
- Panel workflow management: New, Import, rename, duplicate, export, and delete with a confirm dialog.
- HUD with rename, undo, redo, copy, paste, duplicate, delete, select all, select tool, run history, Add node, Save, and Run. Run starts at once when Start has no inputs. It opens the input form only when Start has inputs.
- Bottom controls "Zoom in", "Zoom out", "Fit graph", and the Shortcuts popover. All old shortcuts work on the new nodes and wires. Undo and redo cover nodes, wires, settings, and fixed values.
- Primitives `Hint` and `IconTip`. The separate list page, the pending indicator, and both old toolbars are removed.

Backend routes added in `packages/flow` version 0.5.2: `PATCH /workflows/{id}` renames, `DELETE /workflows/{id}` deletes with its runs and refuses while a run is active, and `GET /runs` lists all runs. Four tests in `tests/test_flow_api_admin.py` cover them. The `flow-api` image is rebuilt and the worker is restarted.

Evidence: e2e scripts `shell.ts`, `run-view.ts`, `sub-workflow.ts`, and `wire-drags.ts` pass against the live stack. Screenshots are in `/tmp/flow-web/r1-*.png`.

Remaining differences from the old shell:

- Version rows show no time. The versions API returns integers only.
- Run mode has no Resume or Cancel. No cancel API exists, and reruns are per node.
- Waiting runs come from pending human requests.
- Run folders on the host stay after a workflow delete. The `flow-api` container is read-only and has no runs mount. Compose is not changed.
- Copy and paste move nodes and the wires between them. A lone wire is not copied.
- Two help rows differ: "Connect two dots" and "Add a node from the bar".
- A Save button sits beside Run, because the old HUD had none.
- Run deletion has no UI, as the owner decided.

Open items: a runs mount for the `flow-api` container, and version timestamps in the versions API.

### Repair R1 evaluation fixes

Four review findings came from the check of R1. Version 0.6.0 of `packages/flow` carries the backend changes. The `flow-api` image is rebuilt, the worker is restarted, and `/health` and the worker log both report 0.6.0.

A. Version times.

- `GET /workflows/{id}/versions` returns `{version, created_at}` for each version. The `flow_versions` table already stored `created_at`, so no new column or backfill is needed.
- The panel version rows show the time with `formatTimestamp`, for example "9:21am 4 Dec". This is the old `format-time` code. The hint also names the time.
- `api_scenarios.py` checks the new shape and the order of the times.

B. Cancel and Resume.

- Old rule from `f592672`: the run button was Cancel while the run was pending, running, or waiting, and Edit at all other times. The Resume icon showed when the run was cancelled or the DBOS status was `MAX_RECOVERY_ATTEMPTS_EXCEEDED`. The new UI uses the same rule. Status `pending` does not exist in the new run model.
- `POST /runs/{id}/cancel` calls DBOS cancel with `cancel_children=True`. Then it records status `cancelled` on the run and on each running sub-run. Each node with no record gets a `not_run` record with the message "Node X did not finish because a person cancelled the run." Events are written for both. A Workflow node keeps a link to its sub-run. The run error is "Run cancelled by person".
- A pending Human request of the run tree is closed with status `cancelled`, the same status a stop uses. A reply to it gives 409.
- A node that ends after the cancel does not write its record.
- `POST /runs/{id}/resume` clears the cancel marks and the node records that the cancel wrote. It sets the run to `running` again and opens the closed Human requests as pending. Then it resumes the cancelled child workflows on their own queues, and the run last. It also resumes a run that has DBOS status `MAX_RECOVERY_ATTEMPTS_EXCEEDED`. `GET /runs/{id}` returns `dbos_status` for that case.
- A cancel of a sub-run gives 409. A cancel or resume of a run in the wrong state gives 409.
- The UI shows a Cancel button in run mode while the run is active, and the Resume icon beside the status badge. Resume reopens the event stream.
- Tests: `tests/test_flow_api_cancel.py` has three FAST tests. `test_flow_human_live.py` has an integration test on the live `flow-api`. It cancels a waiting Human run, checks the records, resumes it, replies, and sees the run finish. `shell.ts` checks the buttons in the browser. Vitest covers `availableActions` and the Cancel view.

C. Test data.

- `e2e/cleanup.ts` deletes the workflows that a script made, also after a failure. It cancels active runs first and uses the DELETE route. `shell.ts`, `sub-workflow.ts`, and `wire-drags.ts` call it from `finally`. `run-view.ts` makes no workflow.
- The import step of `shell.ts` left a workflow, because the wait matched the URL of the duplicate. The wait is fixed.
- The leftovers on the live database are in `/tmp/r1-cleanup.md`. All were deleted through the API. The panel lists only `uc_*` and `youtube_summary`. Screenshot: `/tmp/flow-web/r1-fix-panel.png`.

D. Copy and paste of one wire. The old UI did not support it. `copySelection` in `f592672` copied nodes and the wires between them only. The behavior stays as it is.

## Repair R2 Restore the dev setup and the port 3000

The flow build changed the dev setup without a request. R2 restores the old behavior from commit `f592672`, with `flow-api` and `flow-web` in place of the old engine and web. The package version is 0.7.0. The code of `flow-api` changed, so the version changed.

Changes:

- Default mode. `make up` starts the compose services and the flow worker. `flow-api` serves the built UI and the API on `127.0.0.1:3000`. The code is in `packages/flow/src/sosho_flow/api/ui.py`, ported from `install_ui` of the old engine. `Dockerfile.flow` has a new `web` stage that builds `packages/flow-web` into `/web-dist`.
- Routes. The UI owns `/`, `/w/{page}` and `/assets`. The API owns `/workflows`, `/runs`, `/catalog`, `/library`, `/human`, `/hooks`, `/check` and `/health`. No path is in both lists. A GET that finds no route and sends `Accept: text/html` gets the page, so a reload on a UI route works. A path under an API prefix still gives the JSON 404. The test `tests/test_flow_api_ui.py` checks this.
- Prefix and session. The UI calls the API under `/api`. A middleware removes that prefix. The page sets the cookie `sosho_session` for a client on `127.0.0.1`, `::1`, `localhost` or the compose gateway. The cookie replaces the bearer token for that client. A write with the cookie needs an allowed origin. The bearer token still works for all clients.
- Dev mode. `make up RELOAD=1` runs Vite on port 3000 and `flow-api` on port 3001. The Vite proxy points at port 3001. The Makefile branch is the old branch with the new service names.
- `run.sh`. It is restored with the old commands `start`, `stop`, `status`, `logs` and `build`, and the old defaults: API port 3000 and Vite port 5173 when `SOSHO_WEB_PORT` is not set. It starts `flow-api` with compose, checks the token on `GET /workflows`, and checks the proxy on `/api/workflows`. `bin/flow-web.sh` is deleted. The entries for `run.sh` in `.config/comments-allow.toml` were already correct.
- Names. `SOSHO_ENGINE_API_TOKEN` and `SOSHO_ENGINE_PORT` replace `SOSHO_FLOW_API_TOKEN` and `SOSHO_FLOW_PORT` in the flow settings, the worker settings, compose, flow-web, the scripts, the tests and the example secrets file. `SOSHO_FLOW_WEB_PORT` is now `SOSHO_WEB_PORT`. `bin/ensure-secrets.sh` and its test are back to the old version, with no copy of a token. The worker reads `SOSHO_ENGINE_PORT` to find the API for the version check. `SOSHO_FLOW_API_URL` still takes precedence.
- Ports. Compose, the Dockerfile, the e2e scripts, the Vite config, `docs/HANDOFF.md` and the e2e README use port 3000. The Vite script `dev` has no fixed port. Older parts of this log keep the old numbers as history.
- Unchanged: the strata image line, the worker unit PATH, and the UI shell.

Limit: the systemd unit reads only the secrets file. In dev mode the worker version check uses port 3000 unless `SOSHO_ENGINE_PORT` is in that file. The old setup had the same limit.

Adaptations to the old code:

- Switch from dev mode to default mode. The old check read the status code of `GET /health` on port 3000. Vite answers every path with the page, so the code was 200 and the Vite server stayed. The Makefile now checks that the body of `/health` holds `"status"`.
- Docker build. `tsc` in the `web` stage reads `packages/flow/tests/golden/derive_cases.json`. The stage copies that folder.
- Session hosts. The compose gateway of `sosho-net` is `172.18.0.1` on this host. The list `SOSHO_FLOW_SESSION_CLIENT_HOSTS` has it and the old `172.19.0.1`.
- e2e scripts. They call the API without a bearer token. They load the page first to get the cookie, and send an `Origin` header on writes. `cleanup.ts` now reports a failed list call, so the first error shows.

Evidence:

- Deploy. `docker compose -p sosho up -d --build flow-api` and `bin/flow-worker-service.sh restart`. `GET /health` gave `{"status":"ok","app_version":"0.7.0"}`. The worker log shows `app_version=0.7.0` and no version error. The unit file did not change.
- Port 3000 gave the page (200) and a cookie. A reload on `/w/youtube_summary?v=1` gave the page. `GET /api/workflows` with no cookie gave 401.
- Dev mode. `make up RELOAD=1` gave Vite on port 3000 (200), `flow-api` on port 3001 (`/health` 200), and `/api/workflows` through Vite 200. A stale Vite server of the old `bin/flow-web.sh` held port 5173 and blocked the start. It was stopped with `SOSHO_WEB_PORT=5173 ./run.sh stop`. Then `make up` put the default mode back.
- e2e: `run-view.ts`, `shell.ts`, `sub-workflow.ts` and `wire-drags.ts` pass against port 3000.
- Owner action: none. The secrets file already had `SOSHO_ENGINE_API_TOKEN`, because compose started without an error. Set `SOSHO_ENGINE_PORT` there only to change the host port.

## Repair R3 Restore the owner docs, comments, test, and env names

The flow build changed files that it had no reason to touch. This repair restores them from commit `f592672`.

Changes:

- `docs/workflow-refactor-plan.md` is restored with no change.
- `docs/web.md` is restored. Only package names, paths, the service name `flow-api`, and the `/api` route prefix changed.
- `docs/HANDOFF.md` has its removed items back: the section "Workflow Engine and Web Condensation and Defect Repair", the prompt order note, "Daily research digest workflow", and five trap or test notes. Only package names and paths changed. The `SOSHO_ENGINE_DIRECT_ROLES` name is not restored, because that variable has no equivalent now.
- `docs/memory.md` is restored. The added sentences are removed. The test count is six, because the old engine bridge test stays deleted. The Layer 3 row is back.
- `AGENTS.md` section 8.1 has its old line. In section 6, the rows for `packages/flow` and `packages/flow-web` are now two rows. The row for `packages/flow-web` also names `docs/web.md`.
- `models.yaml` has its 3-line header. `bin/generate-model-config.py` has its docstring and 4 comments. Seven entries in `.config/comments-allow.toml` allow them.
- `tests/integration/test_memory_pi_bridge.py` is restored and ported. It seeds memory, builds the context with `MemoryBridge`, and runs an Agent node of `packages/flow` with the real pi on `local-uncensored`. The node has one text output field, because without it the model can spend its whole token limit on thinking and return no text.

Env names:

- The old names are restored: `SOSHO_ENGINE_DB_URL`, `SOSHO_ENGINE_HOST`, `SOSHO_ENGINE_SESSION_CLIENT_HOSTS`, `SOSHO_ENGINE_WEB_DIST`, `SOSHO_ENGINE_SKILLS_DIR`, and `SOSHO_ENGINE_URL` in place of `SOSHO_FLOW_URL`. Both settings classes now use the prefix `SOSHO_ENGINE_`. This also restores the old names of the other fields, for example `SOSHO_ENGINE_RUNS_DIR`.
- The launcher filter in `bin/pi-launcher.sh` blocks `SOSHO_ENGINE_*` again.
- New names with no old equivalent stay: `SOSHO_FLOW_MODELS_FILE`, `SOSHO_FLOW_PROMPTS_DIR`, `SOSHO_FLOW_HOST_QUEUE_CONCURRENCY`, `SOSHO_FLOW_API_URL`, `SOSHO_FLOW_CODE_IMAGE`, `SOSHO_FLOW_TEXT_INTERVAL_SECONDS`, `SOSHO_FLOW_DIRECT_TIMEOUT_SECONDS`, `SOSHO_FLOW_RESPONSE_FORMAT`, and `SOSHO_FLOW_TOOLS_FILE`.
- Older parts of this log keep the names that were true at that time.

Evidence: `flow-api` was rebuilt and `sosho-flow-worker.service` was restarted. `GET /health` and `GET /` on port 3000 gave 200.
