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
