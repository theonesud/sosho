# Workflow package

The target workflow model is in [docs/workflow-ux.md](../../../docs/workflow-ux.md) sections 4, 5, and 9. This file describes the current code. Each step in `docs/todo.md` section "Workflow UX redesign" updates this file when its code lands.

The package `backend/packages/workflow` is the workflow core of sosho. It holds typed values, nodes, wires, the save-time check, and the dataflow runner. A workflow is a graph of nodes. Each node runs when its inputs have values.

For the system design, see [docs/architecture.md](../../../../docs/architecture.md). For the product goals, see [docs/product.md](../../../../docs/product.md). For open work, see [docs/todo.md](../../../../docs/todo.md).

The file [frontend/README.md](../../../../frontend/README.md) describes the browser editor.

## Run and test

Install the backend and its tools with `make setup`. The backend is one uv project in `backend/`.

| Command | Purpose |
| :--- | :--- |
| `make up` | Build the images, start the Docker services and the workflow worker, and seed the predefined workflows. |
| `make test FAST=1` | Run all checks and all tests that are not marked `live`. |
| `make test` | Run `make up RELOAD=1`, then all checks and all tests, including `live` tests. |

The process entry point is `python -m backend`, run from the repository root. It accepts one of these commands:

- `serve`: the workflow API.
- `worker`: the workflow worker.
- `seed`: create the predefined workflows.

Source code is in `backend/packages/workflow`. Tests are in `backend/packages/workflow/tests`.

## Node model

1. Each node works like a function.
2. A setting changes how the node works. The setting cannot change after edit time.
3. An input is an argument. An input can change in each run.
4. An output is a return value. A node can have many outputs.
5. A setting cannot take a wire.
6. Each node has a title.

A saved node does not store its input list or output list. The system derives the ports from the settings and from the incoming wires. It fills them in memory when it loads a workflow. The check uses the derived ports to match wires.

A port name matches `^[A-Za-z][A-Za-z0-9_]{0,63}$`. Port names are unique in one node.

## Schema version

The workflow document has the top-level key `"schema"`. The current schema is 5. A schema 5 document stores nodes with settings, and wires. It does not store `inputs` or `outputs` of a node, a `required` flag of a port, `prompt_base` of an Agent, or `outputs` of an End node.

`upgrade` in `domain/upgrade.py` is a pure function. It runs the steps in order. A document with a higher schema gives a `settings_invalid` problem with the field `schema`.

- Step 1 to 2: a document with no `schema` key becomes schema 2. The step removes the node ports, the `required` flags, and `prompt_base`.
- Step 2 to 3 (`domain/upgrade_names.py`):
  1. Make the node names unique. If two nodes give the same data name, the later node gets the title with " 2", " 3", and so on. An empty title uses the node type with a capital letter, for example "Agent 2".
  2. Rename the output `answer`. A wire from an Agent with no output fields, with `from_port` `answer` or `answer.<field>`, gets the data name of that Agent.
  3. Remove the renames on open nodes. For each wire into an open node, `to_port` becomes the last part of `from_port`. The step rewrites the old name in the node: `{old}` placeholders in the system prompt, the user prompt, the Human message, and typed text values, the typed value keys, and the Human prefill names. The step rewrites all names of one node together, so two names can swap. If the new name is already an input of the node, the step adds `_2`, `_3`, and so on. A suffixed wire shows the problem `renamed_wire`.
  4. Remove `settings.outputs` of the End node.
- Step 3 to 4 (`domain/upgrade_schedule.py`): a schedule `{cron, values}` becomes `{every: "cron", cron, timezone: "UTC"}`. Each value in `values` becomes the default of the Start input with the same name, when that input has no default.
- Step 4 to 5 (`domain/upgrade_human.py`): the Human node loses `allow_reject` and `fields`, and gets `questions`.
  1. A field with a `prefill` that a wire feeds is dropped. The prefill input is now review data. Each wire that leaves the node with the old field name uses the prefill name instead.
  2. Any other field becomes a question with the same name and type. A field with an unwired `prefill` also becomes a question, with no `prefill`.
  3. If a question name equals the name of a wired input, the question gets `_2`, `_3`, and so on. The wires from the old name use the new name.
  4. A wire from the Human node into an open node that now has a different `to_port` is renamed in the same way as in step 2 to 3, with its prompt placeholders.
- A schema 5 document passes through unchanged.

The system applies `upgrade` when it reads a document: at `parse_workflow`, when it reads a stored version, and when the engine reads a payload. Stored rows do not change. A save stores schema 5 with `stored_form`. The upgrade does not change the node ports in a stored run payload. A run that a schema 4 worker started and a schema 5 worker resumes is not supported.

A workflow that uses a sub-workflow reads the End outputs of the saved version of the sub-workflow. The upgrade renames these outputs. The upgrade does not rewrite the wires that leave a Workflow node in other workflows.

`load_workflow` in `domain/load.py` upgrades, parses, and fills the node ports with `fill_ports`. The engine runs `fill_ports` before it starts a run or a rerun. The version routes return the stored schema 5 form from `stored_form`, with no node ports. The catalog and library routes return the plain models. A port has no `required` flag in any response.

## Data names

`data_name(title, type)` in `domain/names.py` turns a node title into an identifier:

1. Make the text lowercase.
2. Change each run of characters that are not a letter or a digit into one `_`.
3. Remove `_` at the start and at the end.
4. If the result is empty, use the node type.
5. If the result starts with a digit, put the letter `n` before it.
6. Cut the result to 64 characters.

The node "Review report" gives `review_report`. The data names of all nodes in a workflow are unique. The check reports `duplicate_name` for each later node with a name that is already in use.

A wire never renames data. The name of a wire into an open node is the last part of `from_port`. For the path `result.title` the name is `title`.

`rename_node(workflow, node_id, title)` in `domain/rename.py` sets the title. If the node is an Agent with no output fields, it also rewrites the references in the same way as step 3 of the upgrade, for the wires that leave this node. It returns the new workflow, or the problem `duplicate_name` when another node has the same data name. `POST /api/workflow/rename-node` takes `{workflow, node, title}`. It returns `{workflow}` in the stored form, or HTTP 422 with the problems.

## Node kinds

`domain/kinds.py` holds the node-kind registry `KINDS`. It has one entry for each node type. Each entry has:

- `ports`: the function that derives the inputs and outputs from the settings and from the incoming wires. It receives the node, the resolver, and one `Feed` for each incoming wire. A `Feed` holds the wire and the type of the source output.
- `checks`: the function that checks the settings of the node.
- `open`: `True` for Agent, Human, and End. `False` for Start, Function, and Workflow.

`derive_ports` and the settings check read the registry. Code does not switch on the node type.

`derive_workflow` in `domain/derive.py` derives the ports of all nodes in the order of the wires, so each node sees the output types of its sources. A node in a cycle sees only the sources that are known. Derive runs one time for each node.

An open node takes its inputs from its wires. The name of an input is `to_port` of the wire, and its type is the type of the source output. A fixed node binds a wire to a slot by `to_port`. A wire into an open node must have `to_port` equal to the name of the source. The check reports `renamed_wire` for a wire that differs.

## Input states

`value_source(port, wire, fixed)` in `domain/sources.py` gives the state of one input:

- `wired`: a wire gives the value.
- `typed`: a fixed value exists.
- `default`: the port has a default.
- `missing`: no source gives a value.

The check rule `missing_input`, the input fit in `domain/fit.py`, and the input bind in `domain/readiness.py` use this function. A port has no `required` flag. A derived port can have `optional` set to `true`. The system sets it for the free trailing slot of `make_list`. `value_source` gives `default` for such a port. An input without a default is required. An input with a default is optional. A port is missing when `value_source` gives `missing`. The check response has `sources`. It maps a node ID and an input name to one of the four states.

## Values and types

A value has one of these types:

- `text`
- `number`
- `yes/no`. The code name is `yes_no`.
- `choice`: one value from a fixed list of unique text options
- `list` of one type
- `object` with named fields

The code has no `any` type. The code has no file type. A file path travels as `text`.

Nodes in one run share one workspace folder. Each run folder is `runs_dir/<run_id>`. An Agent node uses this folder as its working folder.

Types match exactly. `same_type` in `domain/types.py` compares them. The code does not convert a type between nodes. The library has explicit conversion items.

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

In typed text, each `{name}` creates an input named `name`. This applies to the Agent system prompt, the Agent user prompt, the Human message, and a fixed value of a text input. One name used twice creates one input. If a wire gives the same name, the type of the wire is the type of the input.

An Agent input that a wire gives and that no prompt names with a placeholder is added at the end of the user prompt. Each such input is a block. The block starts with the input name on its own line. The value follows on the next line. Blocks are separated by one empty line. An input with a typed value, a default, or a placeholder in a prompt is not added.

## Node types

There are six node types.

### Start

- Settings: the workflow inputs. Each input has a name, a type, and a default. An input without a default is required.
- Settings: the start method. The methods are `manual`, `webhook`, and `schedule`. See [Triggers](#triggers).
- Outputs: one output for each workflow input.
- A workflow needs exactly one Start node.

### End

- Settings: none.
- Inputs: one input for each incoming wire. The name is the source name. The type is the type of the source output.
- Outputs: the workflow outputs. They have the same names and types as the inputs. The signature of a sub-workflow reads these outputs.
- A workflow has at most one End node.

Start and End make a workflow a function with its own inputs and outputs.

### Agent

- Settings: `role`, `system_prompt`, `user_prompt`, `skills`, `tools`, and `output_fields`.
- The user prompt cannot be empty. The system prompt can be empty.
- Inputs: the incoming wires and the `{name}` placeholders.
- Outputs: one output of type `text` with the data name of the node, when there are no output fields. The node "Research" gives `research`.
- Outputs: the output fields, when there are output fields. The fields replace the output with the data name of the node.
- With output fields, the model call that gives the output uses a strict JSON schema built from the fields. A prompt instruction alone is not used.
- With output fields and a tool or a skill, the node runs two turns:
  1. The first turn runs with the tools and the skills.
  2. The final turn runs with no tools. It asks for the JSON output.
- With no output fields and no tools, the node runs one turn.
- The system adds the skill `read` tool when the node has skills.
- Each Agent node with a role other than `decision` starts a new pi session. The session runs in the run folder.
- The role `decision` calls the LiteLLM proxy directly. It does not run in pi. It requires output fields. The error text is `The decision role needs output fields.`

Each role in [models.yaml](../../../../models.yaml) has a `label` and a `node` flag:

| Role | Label | `node` |
| :--- | :--- | :--- |
| `main` | Smart | `true` |
| `subagent` | Fast | `true` |
| `subagent-code` | Code | `true` |
| `local-uncensored` | Private, on this machine | `true` |
| `cloud-uncensored` | Unrestricted, cloud | `true` |
| `decision` | Decision | `false` |
| `embed` | Embedding | `false` |

`bin/generate-model-config.py` fails when a role has no `label` or no boolean `node`. `read_roles` in `library/roles.py` reads both keys. `GET /api/workflow/catalog/roles` returns them with each role. An Agent node can use only a role with `node` set to `true`. The editor offers only these roles and shows the label. An Agent node has no prompt template.

Each model role has a concurrency limit from [models.yaml](../../../../models.yaml). A node waits for its role limit before it runs.

The run stores each progress event from pi. The events show each step of the agent.

### Function

- Settings: one library item and its settings.
- Inputs and outputs come from the library item.
- The wires decide some settings. The derive step passes the type of each wire into a slot to the library item as `wired`. `wired_settings` of the item then gives the effective settings.
  - `make_list`: a slot is filled when a wire or a typed value gives it a value. `item_type` is the type of the wire into the lowest wired slot `itemN`. The slot count is the larger of 2 and the highest filled `N` plus 1. A stored `count` has no effect.
    - A slot below the highest filled slot that is not filled is missing.
    - A slot after the highest filled slot is free. Its port has `optional` set to `true`. It has the state `default`, gives no problem, and the run skips it.
    - A wire on the free trailing slot fills it, and the next slot is free.
    - The `list` output holds the filled slots in the order of their index.
  - `convert_type`: `source` is the kind of the wire into `value`. `target` follows from the source: `text` gives `number`, `number` gives `text`, `yes_no` gives `text`.
  - The engine applies `wired_settings` with the node input ports before it runs the item.
- The item is either a library item or a custom code item. See [Function library](#function-library).

### Human

- Settings: `message` and `questions`. Each question has a name and a type.
- Inputs: the incoming wires and the `{name}` placeholders in the message.
- The review form is the data that the node receives through its wires. The reviewer can edit each value. The form also has one field for each question.
- Outputs: one output for each wired input, with the same name and type, then one output for each question. A question with the name of a wired input gives the check problem `settings_invalid`.
- The request that the run sends has one field for each output. A field of a wired input holds the received value. A question field holds no value.
- The person sends one of these replies:
  - `reply`: the run continues with the values.
  - `reject`: the node stops. The node status becomes `stopped`. The error text is `Rejected by person`. A review can always reject.
  - `cancel`: the run stops. The node status becomes `not_run`. The error text is `Run stopped by person`.

### Workflow

- Settings: `workflow_id` and `version`.
- A `version` of `null` means the node follows the latest version. The check and the run resolve it to the latest saved version at that time. A number pins the node to that version. The check response `updates` gives `update_available` `false` for a node with a `null` version.
- The node runs a saved workflow.
- The inputs of the node are the Start inputs of the sub-workflow.
- The outputs of the node are the End outputs of the sub-workflow.
- A workflow cannot contain itself, directly or through other workflows. The check reports `workflow_cycle`.

## Function library

The library has these items:

| Item | Purpose |
| :--- | :--- |
| `make_list` | Make one list from the filled item slots of one type. |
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

- Each parameter becomes an input. A parameter needs a type hint. The system refuses a parameter without a type hint.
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

- The code runs in a Docker container. The limits are in [docs/architecture.md](../../../../docs/architecture.md#code-sandbox).

## Triggers

A workflow has one Start method.

- `manual`: `POST /api/workflow/workflows/{workflow_id}/runs` starts a run with input values.
- `webhook`: `POST /api/workflow/hooks/{path}` starts a run and returns 202.
  - The setting `path` is optional. An empty `path` means the workflow ID. The effective path is `hook_path` in `domain/webhook.py`. A non-empty `path` matches the identifier pattern.
  - The route prefix `/api/workflow/hooks/` is fixed. The editor builds the full URL from the browser origin, the prefix, and the effective path. The check response has no extra field for it.
  - A webhook call needs the API token in the `Authorization` header. The editor says this. It never shows the token.
  - No workflow has the path: 404.
  - More than one workflow has the path: 409.
  - At save, an effective path owned by another workflow adds the problem `webhook_conflict` with the field `["settings", "method", "path"]`.
- `schedule`: a structure, `ScheduleMethod` in `domain/nodes.py`.
  - `every` is `hour`, `day`, `weekday`, `week`, or `cron`.
  - `at` is `HH:MM`. It applies to `day`, `weekday`, and `week`.
  - `minute` is 0 to 59. It applies to `hour`.
  - `weekday` is 0 to 6. 0 is Sunday. It applies to `week`.
  - `cron` is a cron text with 5 fields. It applies to `cron` only.
  - `timezone` is an IANA time zone name. The editor sets it to the time zone of the browser when the owner picks Schedule.
  - `schedule_cron` in `domain/schedule.py` turns the structure into a cron text and a time zone.
  - A scheduled run uses the defaults of the Start inputs. A schedule has no values.
  - A DBOS schedule enqueues the tick on the queue `workflow_ticks` once each minute.
  - The tick starts each workflow that is due. `is_due` in `domain/triggers.py` matches the cron text against the minute in the time zone of the schedule.
  - The system makes the run ID from the workflow ID, the version, and the minute. One minute starts one run for one version.

The Start inputs check the values of each run. The system refuses a run with values that do not fit the Start inputs. The message is `The run inputs do not fit the Start inputs.`

## Checks

The backend runs one check. The function is `check_workflow` in `backend/packages/workflow/domain/check/__init__.py`. The editor shows the problems that the backend returns. The editor has no check rules of its own.

The check runs at two times:

- Save: `POST /api/workflow/workflows/{workflow_id}/versions` returns HTTP 422 with the code `workflow_invalid` when the check finds problems. The system stores nothing.
- Run: the system refuses a run of a workflow with problems. The message is `The workflow has problems. Fix them first.`

The function returns the problems and the ports that it derived for each node. The service reuses these ports. Derive runs one time for each check.

The check reads the role names and the skill names from catalogs that the service passes in. When no catalogs are passed, the check skips the role and skill rules. The run check passes none.

Each problem has these keys:

- `code`: the problem code.
- `message`: the text.
- `node`: the node ID, or `null`.
- `port`: the input or output name, or `null`.
- `wire`: the wire, or `null`.
- `field`: the path inside the node, for example `["settings", "method", "cron"]`, or `null`. A Pydantic error that has no node gives the full location.
- `severity`: `error`, or `missing` for `missing_input`.

The check reports these problem codes:

- `settings_invalid`: a setting does not match its schema. A cron text must have 5 fields, and `croniter` must accept it. The field is `["settings", "method", "cron"]`. A time zone must exist. The field is `["settings", "method", "timezone"]`. The Agent `role` must be in the role catalog. The role must have `node` set to `true`, or the check gives the message "The role <name> is not for Agent nodes." The field is `["settings", "role"]`. Each Agent skill must be in the skill catalog.
- `start_count` and `end_count`: a workflow needs one Start node and at most one End node.
- `duplicate_node`: two nodes share one ID.
- `unknown_function` and `unknown_workflow`: a function item or a workflow does not exist.
- `broken_wire`: a wire uses a node, an output, or an input that does not exist.
- `type_mismatch`: the type of an output does not match the type of an input.
- `multiple_wires`: an input has more than one wire.
- `cycle`: a node is part of a cycle.
- `missing_input`: a required input has no wire, no fixed value, and no default. On a workflow with a schedule, each Start input without a default gives this problem with the severity `missing`, the field `["settings", "inputs", i, "default"]`, and the message `A scheduled workflow needs a default for this input.`
- `bad_fixed_value`: a fixed value names no input, or its value does not match the input type.
- `wired_and_fixed`: an input has a wire and a fixed value.
- `decision_needs_outputs`: an Agent node with the role `decision` has no output fields.
- `workflow_cycle`: a workflow contains itself.
- `webhook_conflict`: an effective webhook path belongs to another workflow.
- `duplicate_name`: the data name of a node is already in use. The field is `["title"]`.
- `renamed_wire`: a wire into an open node has a `to_port` that differs from the source name.

When you remove a port, its wire becomes `broken_wire`. When a port changes type, its wire becomes `type_mismatch`. A save with either problem returns HTTP 422 with the code `workflow_invalid`. The system stores nothing.

## Runs

1. A node starts when all its required inputs have values.
2. Nodes that are ready run in parallel.
3. A node that fails sets its dependent nodes to `not_run`.
4. Independent nodes continue after a failure.
5. A failed run has the status `failed`. The run record names the failed node and the error.
6. A stopped run has the status `stopped` and the error `stopped by person`. A reject or a cancel in a Human node stops the run.
7. Each node run is one DBOS step.

A rerun repeats one node with the input values stored in the run. Use `POST /api/workflow/runs/{run_id}/nodes/{node_id}/rerun`. The system refuses the rerun in these cases:

- The run is still active.
- The stored values do not fit the inputs of the node. The refusal names the inputs.

Each run record stores the workflow ID and the version it used. Each node run record stores its input values and its output values.

## Run view

`GET /api/workflow/runs/{run_id}` (also `cancel` and `resume`) returns the run record, `node_runs`, `history`, and `dbos_status`. It also returns these fields:

| Field | Shape |
| :--- | :--- |
| `outputs` | The End values of the run, by name. The same object as `run.outputs`. |
| `failed_node` | The ID of the node that failed, or `null`. |
| `stop_reason` | `null` while the run is `running`. Else `{"code": ..., "error": text or null}`. |
| `tokens` | `{"total": Usage, "nodes": {node_id: Usage}}`. |
| `workflow` | The workflow document of the run, with the node ports filled in. `null` if the version no longer exists. |

- `stop_reason.code` is one of `completed`, `failed`, `rejected`, `cancelled`, `stopped`. A `stopped` run with a rejected node gives `rejected`. A `stopped` run with a cancelled node gives `cancelled`. Any other `stopped` run gives `stopped`. `error` is `run.error`.
- `Usage` is `{"input_tokens", "output_tokens", "total_tokens", "cost"}`. The engine stores it on each node run (`usage`) from the pi session result or from the `decision` call. `tokens` adds the usage of all attempts in `history`. A node with no usage is not in `nodes`.
- `workflow` is the stored version of the run, read through `upgrade` and `load_workflow`. The run view draws from this document and from the stored node runs, not from the latest version.
- A run that an older schema recorded can hold old port names. When the stored version has a schema below 5 and the keys of a node run do not match the upgraded document, `node_runs`, `history`, and `run.outputs` use the upgraded names. The system pairs each stored wire with its upgraded wire, and maps the old `answer` output of an Agent to its data name. Stored rows do not change.

The run folder is `runs_dir/workflow/<run_id>`. Two routes read it. Both return 404 for an unknown run.

- `GET /api/workflow/runs/{run_id}/files` returns a list of `{"path", "name", "size", "media_type", "modified_at"}`. It walks the folder, sorted by `path`, with at most 1000 entries. `path` is relative with `/` separators. A symlink that points outside the folder is not listed.
- `GET /api/workflow/runs/{run_id}/files/{path}` returns the bytes of one file with its media type and `X-Content-Type-Options: nosniff`. The route resolves the path. A path outside the run folder, an absolute path, or a symlink that points outside gives 422 with the error code `path_refused`. A missing file or a folder gives 404.

`GET /api/workflow/workflows` returns each workflow summary with `waiting_runs`. It counts the root runs that have at least one pending Human request, including requests in sub-runs. The count goes to the workflow of the root run.

## Workflow versions

- A save creates the next version number. The request sends `base_version`, the version the editor loaded.
- When `base_version` does not match the latest version, the API returns 409 with the code `version_conflict`. The response includes `current_version`.
- A saved version does not change. Deleting a workflow deletes its versions.
- Each run uses one fixed version.

## Processes and versions of the code

- The workflow API and the workflow worker each report their package version.
- The API reports the version on `/api/health` as `app_version`.
- The worker compares its version with the API version at start. The worker logs a mismatch as an error. Queued runs wait until both use one version.

## Storage

The variable `SOSHO_ENGINE_DB_URL` sets the database URL. The tables are:

- `workflow_workflows`: one row for each workflow.
- `workflow_versions`: one row for each saved version.
- `workflow_runs`: one row for each run.
- `workflow_node_runs`: one row for each node run.
- `workflow_run_events`: progress events of a run.
- `workflow_catalog`: catalog entries, keyed by name.
- `workflow_library`: the saved custom code items.
- `workflow_human_requests`: the open requests of Human nodes.

Each run has a folder at `runs_dir/<run_id>`. The logs of a node run are in `runs_dir/logs/<run_id>/<node_id>-<attempt>`. The default `runs_dir` is `~/.sosho/runs`.

## Prebuilt content

- `backend/packages/workflow/workflows/*.json`: predefined workflows. Each file holds `schema`, `id`, `name`, `description`, `nodes`, and `wires`. The `schema` value is 5.
- `make up` runs `bin/workflow-seed.sh`. The script runs `python -m backend seed`. For each file, the command creates the workflow when it does not exist. It saves a version when the workflow has no version. The command keeps a workflow that has a version.

## Not in scope

These features are not in the core:

- Branches with the keyword `when`.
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

The tests of this package are in `tests/`. Tests marked `live` call a local model or need the running stack from `make up`. `make test FAST=1` does not run them. The test standard is in [docs/standards/testing.md](../../../../docs/standards/testing.md).
