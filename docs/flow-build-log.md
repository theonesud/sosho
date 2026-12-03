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
- A schedule with a seconds field that is not zero never matches, because the tick has a granularity of one minute.
- The hooks need a token for each hook before a public use.
- The tool catalog needs a reliable source.
- A run record appears a short time after the start. The start route waits up to 5 seconds for it.
