# Product

This file states the purpose, the users, the workflow concept, the use cases, and the user interface taste of Sosho.

## 1 Purpose

Sosho is a local workbench for AI workflows. It runs on one graphics processing unit, or GPU, workstation. The owner builds, runs, inspects, and changes workflows in one user interface, or UI.

The owner wants one system that can build any kind of agent workflow. A workflow must:

- Recover from failure.
- Ask the owner for approval before it continues.
- Change over time.
- Improve from past runs. Planned.
- Use a workflow memory and a global memory. Planned.
- Use skills, tools, access control, and checkpoints.
- Run for 24 hours or more, on a schedule, or on a trigger.

The owner wants the fewest moving parts that do the most work. Each feature must earn its place. The owner adds a skill for each use case or capability, not for each tool.

Out of scope:

- Work that needs a high level of model intelligence.
- Work on a large or complex codebase.

## 2 Users

The product has two kinds of users.

- The owner. One human user. The owner builds the workflows, starts the runs, and answers human approval requests.
- Agents. Agent nodes run pi sessions. Each session uses a model role, skills, and tools. An agent acts inside a run. An agent does not use the UI.

The product is local-first. The database, the run folders, and the model calls stay on the workstation. Model calls use the LiteLLM proxy. Do not send run data to an outside service unless the owner asks.

The owner opens the UI at `http://127.0.0.1:3000`. The same port serves the API.

## 3 What a workflow is

A workflow is a graph of nodes and wires. The owner edits a workflow in the UI. Each save creates a new version. A saved version does not change. Each run uses one version.

Each node works like a function. An input is an argument. An output is a return value. An option changes how the function works.

A workflow is also a function. A Workflow node runs another workflow as one node.

Node types:

- Start. Begins a run. Starts by hand, by webhook, or on a schedule.
- End. Returns the output of a run.
- Agent. Runs a pi session with a model role and skills.
- Function. Runs a fixed function from the function library.
- Human. Waits for a reply from the owner.
- Workflow. Runs another workflow.

The full specification is in [backend/packages/workflow/README.md](../backend/packages/workflow/README.md).

## 4 Use cases

Each use case has a seeded workflow in `backend/packages/workflow/workflows/`. The status key is:

- Works now. The seeded workflow and its skill exist in this repository. A live run is not verified in this file.
- Planned. The code for the use case does not exist yet.

| Use case | Status | Code evidence |
| :--- | :--- | :--- |
| In-depth web research on trends and comparisons | Works now | `uc_web_research.json`, skill `dokobot` |
| In-depth research on myths and conspiracies | Works now | `uc_myth_research.json`, role `local-uncensored`, skill `dokobot` |
| Quick scripts for any task | Works now | `uc_quick_script.json`, role `subagent-code`, human review |
| Iterative data science | Works now | `uc_data_science.json`, skill `data-lab` |
| Small machine learning and deep learning models | Works now | `uc_small_ml.json`, skill `data-lab`, human review |
| Small games and simulations | Works now | `uc_game_sim.json`, skill `creative-canvas` |
| Generative art | Works now | `uc_gen_art.json`, skill `creative-canvas` |
| Web scrapers | Works now | `uc_webscraper.json`, skill `dokobot` |
| Security analysis of owned devices on the local network | Works now | `uc_security.json`, role `local-uncensored`, skill `security-lab`, human review |
| Small Next.js and FastAPI web apps | Works now | `uc_webapp.json`, skill `web-craft` |
| Lean proofs | Works now | `uc_lean_proof.json`, skill `lean-proofs`, human review |
| Cryptography, steganography, and security research | Works now | `uc_crypto.json`, role `local-uncensored`, skill `security-lab` |
| Three.js graphics and animations | Works now | `uc_threejs.json`, skills `creative-canvas` and `libdocs` |
| Graph manipulation and graph algorithms | Works now | `uc_graph.json`, skill `data-lab` |
| Presentations as websites | Works now | `uc_presentation.json`, skill `web-craft` |
| Host Linux optimization, install, and debug | Works now | `uc_host_opt.json`, skill `sys-admin`, human confirm |
| X.com post extraction | Works now | `uc_x_posts.json`, skill `social-x`. Needs a logged-in host Chrome. |
| YouTube transcript summaries | Works now | `uc_youtube.json`, skill `youtube-digest` |
| GitHub repo research | Works now | `uc_github.json`, skill `github-scout` |
| Hugging Face tasks | Works now | `uc_hf.json`, skill `hf-cli` |
| Music generation | Works now | `uc_music.json`, skill `yue2-music`. Needs the `music` profile of `compose.yaml`. |
| Personal assistant with memory of the owner | Planned | `uc_assistant.json` has one agent and no memory. `backend/packages/workflow` has no memory node. |
| Visual speaker calibration to a Harman target | Planned | No workflow, skill, or code exists. |
| Voice, reranker, image, and video models | Planned | No role for these models exists in `models.yaml`. |
| Separate models per agent role, with a fast decision model | Works now | Roles in `models.yaml`: `main`, `subagent`, `subagent-code`, `decision`, `embed`, `local-uncensored`, `cloud-uncensored`. |

### 4.1 Run controls

| Capability | Status | Code evidence |
| :--- | :--- | :--- |
| Human approval before a run continues | Works now | Human node, `backend/routes/workflow/human.py` |
| Resume a run | Works now | `backend/routes/workflow/runs.py` |
| Rerun one node | Works now | `backend/routes/workflow/runs.py` |
| Start by hand, by webhook, or on a schedule | Works now | `backend/packages/workflow/domain/triggers.py` |
| Start from chat, from MCP, or on file changes | Planned | Not in `backend/packages/workflow/domain/triggers.py` |
| Recovery after a crash of the database or the worker | Not verified | No live test |
| Improve from past runs | Planned | No code |
| Workflow memory and global memory | Planned | `packages/memory-graph` is not used by `backend/packages/workflow` |
| Access control per tool, node, path, or budget | Planned | No policy code in `backend/packages/workflow` |
| Runs of 24 hours or more | Not verified | No live test |

## 5 User interface taste

The UI is dark, sleek, and minimal. Each state change has a short, smooth animation. Each interaction has a short transition. The UI respects reduced motion.

The owner wants the UI to be beautiful, detailed, and simple at the same time.

Rules for the UI:

- Use the fewest controls that do the most work.
- Prefer automatic behavior over switches.
- Show a control only when the user can use it. Otherwise hide the control and set `inert`.
- Show names. Do not show internal identifiers. Exception: a webhook URL shows the workflow id, because the owner copies the URL.
- Use icon buttons with tooltips for actions.
- Use glass only on floating layers.
- Keep text and item sizes fixed on a state change. Nothing jumps.

The design standard for the workflow editor and the run view is in [workflow-ux.md](workflow-ux.md).

The layout rules are in [frontend/README.md](../frontend/README.md).
