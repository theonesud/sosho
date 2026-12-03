# Workflow Core Design

Date: 2026-12-04
Status: approved design, not built.

## 1 Purpose

1.1 Build a new workflow core.

1.2 Each node works like a function. A setting changes how the function works. An input is an argument. An output is a return value.

1.3 These features are out of scope for now:

- Branches (`when`)
- Loops
- Retry
- Limits
- Timeouts
- Wait
- Router
- Map
- Join

1.4 Add these features later as additions to the core.

1.5 Build the new version in a separate folder next to the current version.

1.6 Remove the old version after the new version works.

## 2 Values and Types

2.1 A value has one of these types:

- `text`
- `number`
- `yes/no`
- `choice`: one value from a fixed list
- list of a type
- object with named fields

2.2 Do not add an `any` type.

2.3 Do not add a file type. All nodes in one run share one workspace folder. Files stay in the folder. A wire carries a file path as `text`.

## 3 Wires

3.1 A wire connects one output of a node to one input of another node.

3.2 A wire has no settings. There is one wire type.

3.3 One input accepts at most one wire.

3.4 One output feeds many inputs.

3.5 The types at both ends must match. Do not convert types automatically.

3.6 An object output expands on the node. Each field shows as its own output dot. A single field can then be wired.

3.7 To join many values into one input, use a library function. Example: `make list`.

3.8 An input without a wire uses its default value. Or it uses a fixed value typed in the node.

3.9 An input cannot have both a wire and a fixed value. The check reports this as a problem.

## 4 Rules for All Nodes

4.1 A setting sets how a node works. The setting is fixed at edit time.

4.2 An input is what a node works on. An input can change in each run.

4.3 A setting cannot take a wire.

4.4 A setting can define the input list and the output list of a node.

4.5 The node saves its input list and output list with its settings.

4.6 Where you type text, each `{name}` creates an input named `name`. This applies to a text setting and to a fixed value of a text input. One name used twice creates one input.

4.7 If an input or output is removed or changes type, and it has a wire, the wire stays. The wire shows red as broken. The workflow cannot run until you fix or delete the wire.

4.8 Each node has a title.

## 5 Node Types

There are exactly six node types.

### 5.1 Start

- Settings: the workflow inputs. Each workflow input has a name, a type, a default, and a required flag.
- Settings: the run start method. The methods are manual, webhook, and schedule.
- Outputs: one output for each workflow input.
- Manual run: shows a form built from the workflow inputs.
- Webhook: checks the webhook data against the workflow inputs.
- Schedule: each workflow input needs a fixed value or a default value.

### 5.2 End

- Settings: the workflow outputs. Each workflow output has a name and a type.
- Inputs: one input for each workflow output.
- Start and End make the workflow a function with its own inputs and outputs.

### 5.3 Agent

- Settings: model role, system prompt, user prompt, skills, tools, and output fields.
- The system prompt and the user prompt can use `{name}` placeholders, as described in rule 4.6.
- A prebuilt system prompt can be picked. The pick copies the text into the node. The user then changes the text.
- After a change, the node shows "based on: <name> (changed)".
- Outputs: `answer` (text) by default.
- Outputs: the user's own output fields replace `answer`.
- If any output other than the free text `answer` is set, the model call asks for JSON. The JSON matches a JSON schema built from the output fields.
- The model call uses the provider feature that forces structured output. A prompt request alone is not enough.
- The `decision` model role is a normal Agent. It always requires output fields. It calls the LiteLLM proxy directly. It does not run in pi.
- Each Agent node with any other role starts a new pi session. The sessions share only the run folder with other nodes.
- With no skills and no tools, an Agent node makes one model call.

### 5.4 Function

- Settings: pick one library item. Then the node shows the settings of that item.
- Inputs and outputs come from the library item.

### 5.5 Human

- Settings: a message. The message can use `{name}` placeholders.
- Settings: form fields. Each field has a name, a type, and an optional prefill from an input.
- Settings: the option "allow reject".
- Outputs: one output for each form field.
- Reject stops the run. The run status becomes "stopped by person".
- Use cases:

  - Approve a risky action before it runs. Examples: a pentest, or a change to the host machine.
  - Pick results to study.
  - Review and correct a draft.
  - Give personal information.

### 5.6 Workflow

- Runs another saved workflow.
- On the canvas, the node is a highlighted frame. The frame shows all inner nodes.
- Inner nodes are read only inside the frame.
- An "Open" button opens the source workflow for edit.
- Frame inputs are the Start inputs of the sub-workflow.
- Frame outputs are the End outputs of the sub-workflow.
- The node uses a fixed version of the sub-workflow. When the source changes, the node shows "update available".
- A workflow cannot contain itself. This applies directly and through other workflows.
- Inner nodes show run data like other nodes.

## 6 Function Library

6.1 The library has these groups:

- Data helpers. Examples: `make list`, convert type.
- Capabilities. Examples: YouTube transcript, X posts fetch, GitHub repo info.
- Model calls that are not agents. Examples: embed, rerank, speech to text, text to speech, image generation.
- Custom code.

6.2 Text templates are not a library item. Use the `{name}` rule in section 4 instead.

6.3 To create custom code, the user pastes a Python function into the node.

- Each parameter becomes an input.
- The return value becomes the outputs.
- Type hints are required. A parameter without a type hint is refused.

6.4 The Python types map to workflow types as follows:

| Python type | Workflow type |
| :--- | :--- |
| `str` | text |
| `int`, `float` | number |
| `bool` | `yes/no` |
| `Literal` | `choice` |
| `list[...]` | list |
| `TypedDict` | object |

6.5 A `TypedDict` return value gives one output for each field. Any other return value gives one output named `result`.

6.6 When the user saves custom code, the user picks one option:

- "Add to library"
- "Use only in this workflow"

6.7 Custom code supports Python only.

6.8 The code runs in a locked container. The container has a fixed set of packages.

## 7 Checks

7.1 One check function runs on the backend. The UI has no check rules of its own.

7.2 The UI shows the marks that the backend returns.

7.3 Edit work stays in the browser. The backend needs no change during edit work.

7.4 UI fields match the data type. A wrong type cannot be entered:

- `number`: a number field.
- `yes/no`: a toggle.
- `choice`: a dropdown.
- List: rows with add and remove controls.
- `text`: a text field.
- Object: one field for each named field of the object.

7.5 The backend check runs at save time. It checks these items:

- Settings
- Wires
- Type mismatches
- Required inputs without a value
- Broken wires

7.6 The backend check runs at run time. It checks input values before a node starts. It checks output values after a node finishes.

## 8 Runs

8.1 A node starts when all its required inputs have values.

8.2 Nodes that are ready run in parallel.

8.3 If a node fails, nodes that depend on it show "not run".

8.4 Independent nodes continue after a failure.

8.5 The run status becomes "failed". The run record shows which node failed and why.

8.6 Each node run is recorded with its input values and output values. The record links to the workflow version. An old run opens with the graph and the values of its workflow version.

8.7 Click a wire to see its value.

8.8 Rerun one node with the same inputs. If the inputs no longer fit, the check refuses the rerun. The refusal names the input.

8.9 Each node run is one DBOS step.

8.10 All model calls go through the LiteLLM proxy. Chat model calls run as pi sessions. Calls to the `decision` and `embed` roles go directly to LiteLLM. They do not run in pi.

## 9 Canvas

9.1 Each node shows its results under its title. The user does not open the node to see them.

9.2 Each output shows a short preview of about 3 lines. A "show all" control expands the preview in place.

9.3 An Agent node in progress shows live text. It also shows one short line for each step. Example: `skill: web-research -> 14 pages`.

9.4 Each wire shows a short label with its value. Hover over a wire to see the full value.

9.5 The node header shows these items:

- Status color for these states: `waiting`, `running`, `done`, or `failed`.
- Time.
- Cost, for cloud models.

9.6 The layout stays automatic, from left to right. Do not use a wrap layout.

## 10 Open Items

10.1 Check these items for JSON schema support in structured output. Test one call for each item before the build:

| Item | Status |
| :--- | :--- |
| pi | not verified |
| LiteLLM | not verified |
| Local RustingStrata model | not verified |

10.2 The build order is not decided.

10.3 The folder names are not decided.
