# sosho-flow

sosho-flow is the workflow core of sosho. It holds typed values, nodes, wires, the save-time check, and the dataflow runner. A workflow is a graph of nodes. Each node runs when its inputs have values.

For the system design, see [docs/architecture.md](../../docs/architecture.md). For the product goals, see [docs/product.md](../../docs/product.md). For open work, see [docs/todo.md](../../docs/todo.md). The browser editor is specified in [packages/flow-web/README.md](../flow-web/README.md).

## Run and test

Install the package and its tools with `make setup`. It runs `uv sync --package sosho-flow`.

| Command | Purpose |
| :--- | :--- |
| `make up` | Start the Docker services and the flow worker. |
| `make flow-seed` | Create the predefined workflows that do not exist. |
| `make flow-code-image` | Build the image that runs custom Python code. |
| `make test FAST=1` | Run all checks and all tests that are not marked `live`. |
| `make test` | Run `make up RELOAD=1`, then all checks and all tests, including `live` tests. |

The process entry point is `python -m sosho_flow`. It accepts one of these commands:

- `serve`: the flow API.
- `worker`: the flow worker.
- `seed`: create the predefined workflows.

Source code is in `packages/flow/src/sosho_flow`. Tests are in `packages/flow/tests`.

## Node model

1. Each node works like a function.
2. A setting changes how the node works. A setting is fixed at edit time.
3. An input is an argument. An input can change in each run.
4. An output is a return value. A node can have many outputs.
5. A setting cannot take a wire.
6. Each node has a title.

A node stores its input list and output list with its settings. The check uses these lists to match wires.

A port name matches `^[A-Za-z][A-Za-z0-9_]{0,63}$`. Port names are unique in one node.

## Values and types

A value has one of these types:

- `text`
- `number`
- `yes/no`. The code name is `yes_no`.
- `choice`: one value from a fixed list of unique text options
- `list` of one type
- `object` with named fields

The code has no `any` type. The code has no file type. A file path travels as `text`.

Nodes in one run share one workspace folder. Each run folder is `~/.sosho/runs/<run_id>` by default. An Agent node uses this folder as its working folder.

Types match exactly. The code does not convert a type between nodes. The library has explicit conversion items.

## Wires

1. A wire connects one output to one input.
2. A wire has no settings.
3. An input accepts at most one wire. The check reports `multiple_wires` for a second wire.
4. An output feeds many inputs.
5. An output of an `object` type exposes its fields. A wire can use a path such as `result.title`.
6. An input without a wire uses its fixed value or its default value.
7. An input cannot have a wire and a fixed value. The check reports `wired_and_fixed`.
8. A wire cannot form a cycle. The check reports `cycle`.

To join many values, use a library item such as `join_list` after `make_list`.

## Placeholders

In typed text, each `{name}` creates an input named `name`. This applies to the Agent system prompt, the Agent user prompt, the Human message, and a fixed value of a text input. One name used twice creates one input.

## Node types

There are six node types.

### Start

- Settings: the workflow inputs. Each input has a name, a type, a required flag, and a default.
- Settings: the start method. The methods are `manual`, `webhook`, and `schedule`.
- Outputs: one output for each workflow input.
- A workflow needs exactly one Start node.

### End

- Settings: the workflow outputs. Each output has a name and a type.
- Inputs: one input for each workflow output.
- A workflow has at most one End node.

Start and End make a workflow a function with its own inputs and outputs.

### Agent

- Settings: `role`, `system_prompt`, `user_prompt`, `skills`, `tools`, and `output_fields`.
- The user prompt cannot be empty. The system prompt can be empty.
- Outputs: `answer` of type `text`, when there are no output fields.
- Outputs: the output fields, when there are output fields. The fields replace `answer`.
- With output fields, the model call that gives the output uses a strict JSON schema built from the fields. A prompt instruction alone is not used.
- With output fields and a tool or a skill, the node runs two turns:
  1. The first turn runs with the tools and the skills.
  2. The final turn runs with no tools. It asks for the JSON output.
- With no output fields and no tools, the node runs one turn.
- The skill `read` tool is added when the node has skills.
- Each Agent node with a role other than `decision` starts a new pi session. The session runs in the run folder.
- The role `decision` calls the LiteLLM proxy directly. It does not run in pi. It requires output fields. The error text is `The decision role needs output fields.`

Each model role has a concurrency limit from [models.yaml](../../models.yaml). A node waits for its role limit before it runs.

Progress events from pi are stored as events of the run. They show each step of the agent.

### Function

- Settings: one library item and its settings.
- Inputs and outputs come from the library item.
- The item is either a library item or a custom code item. See [Function library](#function-library).

### Human

- Settings: `message`, `fields`, and `allow_reject`.
- Each field has a name, a type, and an optional prefill. A prefill names an input.
- Outputs: one output for each form field.
- The person sends one of these replies:
  - `reply`: the run continues with the values.
  - `reject`: the node stops. The node status becomes `stopped`. The error text is `Rejected by person`. The reject action works only when `allow_reject` is set.
  - `cancel`: the run stops. The node status becomes `not_run`. The error text is `Run stopped by person`.

### Workflow

- Settings: `workflow_id` and `version`.
- The node runs a saved workflow at a fixed version.
- The inputs of the node are the Start inputs of the sub-workflow.
- The outputs of the node are the End outputs of the sub-workflow.
- A workflow cannot contain itself, directly or through other workflows. The check reports `workflow_cycle`.

## Function library

The library has these items:

| Item | Purpose |
| :--- | :--- |
| `make_list` | Make one list from a fixed number of values of one type. |
| `convert_type` | Convert one value to `text`, or to a number. |
| `join_list` | Join a list of text into one text with a separator. |
| `youtube_transcript` | Read a transcript of a YouTube video. |
| `github_repo_info` | Read the information and README of a GitHub repository. |
| `x_posts_fetch` | Fetch X posts. |
| `embed` | Make an embedding with the `embed` role. |
| `write_file` | Write a text file in the run folder. |
| `read_file` | Read a text file from the run folder. |

Text templates are not a library item. Use the placeholder rule instead.

### Custom code

A custom code item is one Python function. The function item is `code:<id>` for a saved item. The function item is `code:inline` for code typed in one node.

- Each parameter becomes an input. A parameter needs a type hint. A parameter without a type hint is refused.
- The return value becomes the outputs. A `TypedDict` return value gives one output for each field. Any other return value gives one output named `result`.
- The type hints map to workflow types as follows:

| Python type | Workflow type |
| :--- | :--- |
| `str` | `text` |
| `int`, `float` | `number` |
| `bool` | `yes_no` |
| `Literal` of text | `choice` |
| `list[...]` | `list` |
| `TypedDict` | `object` |

- The code runs in a Docker container. The limits are in [docs/architecture.md](../../docs/architecture.md#code-sandbox).

## Triggers

A workflow has one Start method.

- `manual`: `POST /workflows/{workflow_id}/runs` starts a run with input values.
- `webhook`: `POST /hooks/{path}` starts a run and returns 202. The path matches the identifier pattern.
  - No workflow has the path: 404.
  - More than one workflow has the path: 409.
  - At save, a path owned by another workflow adds the problem `webhook_conflict`.
- `schedule`: a cron text and fixed values for the inputs.
  - A DBOS schedule runs the tick `flow_schedule_tick` once each minute.
  - The tick starts each due workflow. The cron text uses croniter with the seconds field first.
  - The run ID is made from the workflow ID, the version, and the minute. One minute starts one run for one version.

The Start inputs check the values of each run. A run with values that do not fit the Start inputs is refused with `The run inputs do not fit the Start inputs.`

## Checks

The backend runs one check. The function is `check_workflow` in `packages/flow/src/sosho_flow/check.py`. The editor shows the problems that the backend returns. The editor has no check rules of its own.

The check runs at two times:

- Save: `POST /workflows/{workflow_id}/versions` returns the problems. The version is still stored when the check finds problems.
- Run: a run of a workflow with problems is refused with `The workflow has problems. Fix them first.`

The check reports these problem codes:

- `settings_invalid`: a setting does not match its schema.
- `start_count` and `end_count`: a workflow needs one Start node and at most one End node.
- `duplicate_node`: two nodes share one ID.
- `unknown_function` and `unknown_workflow`: a function item or a workflow does not exist.
- `ports_out_of_date`: the saved inputs or outputs of a node do not match the ports derived from its settings.
- `broken_wire`: a wire uses a node, an output, or an input that does not exist.
- `type_mismatch`: the type of an output does not match the type of an input.
- `multiple_wires`: an input has more than one wire.
- `cycle`: a node is part of a cycle.
- `missing_input`: a required input has no wire, no fixed value, and no default.
- `bad_fixed_value`: a fixed value names no input, or its value does not match the input type.
- `wired_and_fixed`: an input has a wire and a fixed value.
- `decision_needs_outputs`: an Agent node with the role `decision` has no output fields.
- `workflow_cycle`: a workflow contains itself.
- `webhook_conflict`: a webhook path belongs to another workflow.

When a port is removed, its wire becomes `broken_wire`. When a port changes type, its wire becomes `type_mismatch`. The wire stays saved in both cases. The run is refused until the wire is fixed or deleted.

## Runs

1. A node starts when all its required inputs have values.
2. Nodes that are ready run in parallel.
3. A node that fails sets its dependent nodes to `not_run`.
4. Independent nodes continue after a failure.
5. A failed run has the status `failed`. The run record names the failed node and the error.
6. A stopped run has the status `stopped` and the error `stopped by person`. A reject or a cancel in a Human node stops the run.
7. Each node run is one DBOS step.

A rerun repeats one node with the input values stored in the run. Use `POST /runs/{run_id}/nodes/{node_id}/rerun`. The rerun is refused in these cases:

- The run is still active.
- The stored values do not fit the inputs of the node. The refusal names the inputs.

Each run record stores the workflow ID and the version it used. Each node run record stores its input values and its output values.

## Workflow versions

- A save creates the next version number. The request sends `base_version`, the version the editor loaded.
- When `base_version` does not match the latest version, the API returns 409 with the code `version_conflict`. The response includes `current_version`.
- A saved version does not change. Deleting a workflow deletes its versions.
- Each run uses one fixed version.

## Processes and versions of the code

- The flow API and the flow worker each report their package version.
- The API reports the version on `/health` as `app_version`.
- The worker compares its version with the API version at start. A mismatch is logged as an error. Queued runs wait until both use one version.

## Storage

The database URL is set by `SOSHO_ENGINE_DB_URL`. The tables are:

- `flow_workflows`: one row for each workflow.
- `flow_versions`: one row for each saved version.
- `flow_runs`: one row for each run.
- `flow_node_runs`: one row for each node run.
- `flow_events`: progress events of a run.
- `flow_catalog`: catalog entries, keyed by name.
- `flow_library`: the saved custom code items.
- `flow_human_requests`: the open requests of Human nodes.

Each run has a folder at `runs_dir/<run_id>`. The logs of a node run are in `runs_dir/logs/<run_id>/<node_id>-<attempt>`. The default `runs_dir` is `~/.sosho/runs`.

## Prebuilt content

- `packages/flow/prompts/*.md`: prebuilt system prompts. The API lists them.
- `packages/flow/workflows/*.json`: predefined workflows. Each file holds `id`, `name`, `description`, `nodes`, and `wires`.
- `make flow-seed` runs `python -m sosho_flow seed`. For each file, the command creates the workflow when it does not exist. It saves a version when the workflow has no version. A workflow with a version is kept.

## Not in scope

These features are not in the core:

- Branches (`when`).
- Loops.
- Retry.
- Limits.
- Timeouts.
- Wait.
- Router.
- Map.
- Join.
- New node types.

Add a feature as a later addition to the core.

## Tests

The tests of this package are in `tests/`. Tests marked `live` call a local model or need the running stack from `make up`. `make test FAST=1` does not run them. The test standard is in [docs/standards/testing.md](../../docs/standards/testing.md).
