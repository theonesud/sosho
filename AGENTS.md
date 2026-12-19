# Agent Standard

## 1 Scope

1.1 This file is the single standard for these tools on this repository:

- Claude Code
- pi
- OpenCode
- Antigravity

1.2 Tool adapter files add tool facts only. Adapter files never copy rules from this file.

## 2 Output Standard

2.1 Write all prose in ASD-STE100 Simplified Technical English. This covers replies, plans, reports, commit messages, documents, and code comments.

2.2 Language rules:

- Limit an instruction sentence to 20 words. Limit a descriptive sentence to 25 words.
- Write one instruction in each sentence. Start it with an imperative verb.
- Put the condition before the command.
- Use the active voice. Use simple tenses only.
- Do not use "-ing" forms as verbs or nouns.
- Use one term for one meaning. Do not use synonyms for variety.
- Explain an abbreviation at its first use only if it is not commonly known.
- Do not use idioms, slang, or contractions.
- Use a vertical list for three or more items.
- Do not put necessary information in parentheses.
- Do not use a dash or a slash to join ideas. Write "or".

2.3 Quality rules:

- Give the answer or the result first.
- State only verified facts. Write "not verified" for all other facts.
- Report failures and skipped steps plainly.
- Do not use filler or praise.
- Quote exact error text.
- Write a code reference as `path:line`.

2.4 Audience and tone:

- Address the owner as a business user.
- Focus on outcomes and business impact.
- Keep each reply short and crisp.
- Write replies to the owner as bullet points.
- Do not repeat information that the owner already has from an earlier reply.
- Report only the result, the problems, and the decisions that the owner must make.
- Avoid technical jargon.
- Mention file names, folder names, or code details only when the task needs them.

2.5 NOTE: Code, identifiers, commands, paths, and quoted text are exempt from section 2.

## 3 Safety Rules

WARNING: Do not read or edit `.env`. Do not print secrets.

3.1 Do not commit secrets.

WARNING: Do not mount `/var/run/docker.sock` into a container.

3.2 Do not edit `.pi/models.json` or `.pi/model-roles.json` unless the owner asks.

CAUTION: A weak test hides a defect.

3.3 Do not weaken a test, an assertion, or a type to pass a check. Do not add `@ts-ignore`, `@ts-expect-error`, `as any`, or `# type: ignore`.

3.4 Do not claim that a check passes unless you ran it in this session and saw exit code 0.

CAUTION: Destructive and outward-facing actions are hard to undo.

3.5 Ask the owner before you push, publish, or delete files outside the task scope.

3.6 Ask the owner before you stop a shared Docker service. Ask the owner before you delete a Docker volume. Ask the owner before you bypass an install policy, for example a release-age block.

## 4 Work Procedure

4.1 Orient. Read each file in section 6 whose "Read when" entry matches the task.

4.2 Plan. Before a task with more than one step, state the plan. The plan lists the files to change, the invariants to keep, and the checks to run.

4.3 Implement. Make small diffs that stay within the task scope. Section 9.1 defines the scope.

4.3.1 Debug, fix, and test by the shortest path:

1. Reproduce the defect with the smallest test or command. Quote the exact error.
2. Find the code with the `atlas` MCP server first. Use `atlas_blast` for callers and `atlas_slice` for a domain.
3. If `atlas` has no answer, use one direct text search.
4. Read only the code on the failure path. Do not read whole folders.
5. Fix the cause, not the symptom. Keep the diff small.
6. Run the failing test again. Then run `atlas_verify` to list the affected tests, and run only those.
7. Use `uv run pytest <path>` or `pnpm exec vitest run <path>` for targeted tests.
8. If the same fix fails two times, stop. Check the cause again before the next try.

4.4 Verify. Run the checks from section 5 and from each standard that applies.

4.5 Follow these behavior rules in every task:

- Write output to the exact path that the user names. Follow the order that the user specifies.
- Account for every item before you report a batch as complete. Compare the result with the source before you report a multi-item task as done.
- Do not write more than 100 lines in one tool call. Write large tool output to a file. Read that file in parts.
- Write a code comment only if it is necessary. Pin each dependency to its newest stable exact version. Follow `docs/standards/code.md` sections 7 and 11. Exception: always use the latest version of pi and pi extensions.

4.6 Do work with more than one step one step at a time:

- Finish, verify, and commit each step before you start the next step.
- Before each commit, run the targeted tests that cover the step. Run `make test FAST=1` on important steps only, such as shared contracts, cross-package refactors, or the end of a milestone.
- If a subagent did the step, evaluate the result yourself. Do not trust the subagent report.
- To evaluate, read the diff, compare it with the plan item by item, and run the checks again.

4.7 Use subagents when your tool supports them:

- The main session plans, writes briefs, reviews diffs, and runs the final checks. Give the other work to subagents.
- Do a task in the main session only if it needs one tool call.
- Use a strong coding model for code, tests, and configs. Use a small fast model for searches, reads, docs, and reports.
- Use as many subagents as the work allows, to finish faster.
- Split a task into parts that do not share files. Start a subagent for each part at the same time.
- If two parts change the same file, run them one after the other.
- Do not do the same work in the main session and in a subagent.

4.8 Reuse subagent context:

- Before you start a new subagent, check for a live subagent that already knows the area. Send the task to it.
- Keep one subagent for each area in a session, for example backend and frontend. Send it the follow-up fixes for that area.
- Start a new subagent when the area changes or when large changes make the old context out of date.

4.9 Write each subagent brief with these items:

- The goal.
- The files and the `atlas` entry points.
- What is already ruled out.
- The parts that must stay unchanged.
- The tests to run.

Ask each subagent for a short result: the changed files, the test result with exit code, and the open issues.

## 5 Verification

5.1 After a change, run the targeted tests that cover the change. Run `make test FAST=1` on important steps only, not on every step. Run `make test` only when the owner asks or at the end of a big task list. The pre-push hook runs `make test FAST=1`.

5.2 Use these commands. Make is the entry point.

| Command | Purpose |
| :--- | :--- |
| `make setup` | Install tools, dependencies, and git hooks. Run it one time on each machine. |
| `make test` | Run `make fix` and `make up RELOAD=1`, then all checks and all tests, including `live` tests. |
| `make test FAST=1` | Run `make fix`, then all checks and all tests that are not marked `live`. No model call, no live stack. |
| `make fix` | Format and fix files. |

5.3 These actions run automatically in every agent through its adapter file. Section 7 lists the adapter files.

- Before each read, search, edit, write, or shell command, `bin/agent-guard.py` runs. It blocks access to secret files.
- After each edit, `bin/agent-post-edit.sh` runs. It runs `bin/check-tests.py` and `bin/check-comments.py` on the edited file. It blocks the edit if a check fails. After a frontend edit, it reminds you to check layout, interaction states, and state transitions. Then `bin/agent-format.sh` formats the edited file.
- Before a full `make test`, `bin/agent-guard.py` asks the owner to confirm in Claude Code. In pi, OpenCode, and Antigravity, it blocks the command.
- At pre-commit, the hook fixes and re-stages staged files. It also scans for secrets and warns on prose.
- At commit-msg, the hook checks the Conventional Commits format.
- At pre-push, the hook runs `make test FAST=1`.

5.4 The hooks must pass. Never use `--no-verify`.
5.5 After a change in `frontend/` that alters layout, styles, or visible controls, inspect both layout and interaction states at `http://127.0.0.1:3000` with the `playwright` MCP server. Follow [docs/standards/design.md](docs/standards/design.md) sections 3 to 6. Use `playwright` MCP for visual inspection only. Include the closing, loading, error, and pending states in the visual inspection. Do not write browser tests.

## 6 Reference Index

| Read when | File |
| :--- | :--- |
| You write or change any code | [docs/standards/code.md](docs/standards/code.md) |
| You edit a `.ts` or `.tsx` file | [docs/standards/typescript.md](docs/standards/typescript.md) |
| You edit a `.py` file | [docs/standards/python.md](docs/standards/python.md) |
| You write or change a test | [docs/standards/testing.md](docs/standards/testing.md) |
| You commit | [docs/standards/git.md](docs/standards/git.md) |
| You need system context | [docs/architecture.md](docs/architecture.md) and [docs/product.md](docs/product.md) |
| You plan or pick up work | [docs/todo.md](docs/todo.md) |
| You edit code in `backend/packages/workflow` | [backend/packages/workflow/README.md](backend/packages/workflow/README.md) |
| You edit code in `frontend/` | [frontend/README.md](frontend/README.md) |
| You edit code in `frontend/` | [docs/design.md](docs/design.md) |
| You edit a `.css` file, UI layout, or design token | [docs/standards/design.md](docs/standards/design.md) and [docs/design.md](docs/design.md) |
| You change the workflow editor, node panels, canvas, wires, run view, or workflow model | [docs/workflow-ux.md](docs/workflow-ux.md) |
| You change the app shell: rail, side panel, zones, cards, camera, tours, notifications, shortcuts, or settings | [docs/shell-ux.md](docs/shell-ux.md) |
| You edit code in `frontend/` | `frontend/node_modules/@ui-sdk/react/docs/llms.txt` |
| You edit `packages/memory-graph` or memory bridge code | [packages/memory-graph/README.md](packages/memory-graph/README.md) |
| You add a package, move code between folders, or add an import across folders | [docs/architecture.md](docs/architecture.md) section "Code structure" |

6.1 Before you use ui-sdk, follow the `ui-sdk` skill when your tool lists the skill. Read `frontend/node_modules/@ui-sdk/react/docs/llms.txt`.

6.2 To build a new component, search `frontend/node_modules/@ui-sdk/react/docs/core.md` by heading. Read `rendering.md` in the same folder.

6.3 `docs/design.md` is the visual design authority. Do not replace it during a redesign. Update it in place.

## 7 Tool Adapters

| Tool | Files it reads in this repo |
| :--- | :--- |
| Claude Code | `.claude/CLAUDE.md`, `.claude/settings.json`, `.claude/rules/*.md`, `.claude/skills`, `.mcp.json` |
| pi | `AGENTS.md`, `.pi/APPEND_SYSTEM.md`, `.pi/settings.json`, `.pi/mcp.json`, `.pi/extensions/`, `bin/pi-launcher.sh`, `bin/pi-model-prep.sh`, `bin/pi-container-config.sh` |
| OpenCode | `AGENTS.md`, `opencode.json`, `.opencode/plugins/` |
| Antigravity | `AGENTS.md`, `.agents/rules/*.md`, `.agents/hooks.json`, `.agents/mcp_config.json` |
| All agents | `AGENTS.md`, `.agents/skills`, `bin/agent-guard.py`, `bin/agent-post-edit.sh`, `bin/agent-format.sh` |

7.1 Put only tool-specific facts in adapter files.

## 8 Project Rules

8.1 Architecture:

- Send every model call through the LiteLLM proxy. Do not add direct access to a provider or to llama.cpp. Claude Code is the only exception. It calls Anthropic directly.
- Run every chat model call as a pi session. Do not add a second call path beside pi.
- Exception: calls to the `decision` and `embed` roles go directly to LiteLLM. They do not run in pi.
- Local roles never fall back to a cloud model.
- Build the backend first. Do not start the memory layer or self-improvement work until the owner approves it.

8.2 Models and GPU:

- Keep the `decision` and `embed` models on the central processing unit. Do not use the graphics processing unit for them. The short forms are CPU and GPU. Their `n_gpu_layers` is 0 in `models.yaml`.
- Edit model params in `models.yaml`. Run `make setup` or `uv run python bin/generate-model-config.py` to generate the derived files. `make test` checks that the derived files match `models.yaml`.
- Serve the `local-uncensored` role with the `strata` service. The `strata` service runs a custom build of RustingStrata. The build file is `docker/Dockerfile.strata`. The generator writes the tuned flags into `compose.yaml`. The `strata` service is the only GPU user in the chat stack.
- Let each idle model unload from memory.
- Before you propose a change to the `local-uncensored` role or the GPU, read these files and logs:
  - `models.yaml`
  - the `strata` service in `compose.yaml`
  - the git log of these files
  - `.agents/skills/local-inference-tuning/campaigns/qwen36-35b-a3b-heretic-q4km__rustingstrata__beast/PLAN.md`

  The owner tuned these settings. The PLAN.md file records the tuning.
- Before you propose a change to the `decision` or `embed` models, read these files and logs:
  - `models.yaml`
  - `docker/llama-models.ini`
  - the git log of these files
  - the current llama.cpp docs
- Ask the owner before you run a benchmark.

8.3 Tests:

1. Run targeted tests after each step. Run `make test FAST=1` on important steps only. Run `make test` only when the owner asks or at the end of a big task list.
2. Call only local models in a test. Do not call a cloud model in a test.
3. Do not monkeypatch, mock, or fake a dependency. Use the real dependency.
   - Pass a real dependency as an argument.
   - You may use plain data and plain functions that return data.
   - Spies and call recorders are not allowed.
4. Do not skip a test. Do not add a fallback unless the test checks that fallback. A missing service fails the test.
5. A test that writes to a database deletes its own rows as its last step.
6. Put a backend package test in `backend/packages/<name>/tests/`. Put a frontend test next to its code in `frontend/packages/<name>/`. Put a repo-wide backend test in `backend/tests/`.
7. Write user journey tests. Use few tests with ordered steps. Delete each duplicate, namesake, and always-passing test.
8. Mark a test `live` only when it calls a model or needs the running stack.
9. Do not write browser tests.

## 9 Work Style

9.1 Scope. Change only what the owner asks. Do not change these parts unless the owner asks:

- The UI shell. It is the sidebar with workflows and runs, the heads-up display, the bottom buttons, and the shortcuts. The short form of heads-up display is HUD.
- The scripts.
- The ports.
- The docs.

The owner approved the changes to the UI shell and the docs that `docs/workflow-ux.md` specifies. Make them only inside a step of the section "Workflow UX redesign" in `docs/todo.md`. The owner also approved the shell changes that `docs/shell-ux.md` specifies. Make them only inside a step of the section "Shell redesign" in `docs/todo.md`.

In a subagent brief, list the parts that must stay unchanged. Check the diff for changes outside the scope.

9.2 Before a non-trivial task, state the plan. Ask the open questions. Wait for the answers. Ask only the decisions that belong to the owner. For other decisions, pick a sensible default. State the default. Do not ask again about a rule in `docs/workflow-ux.md`. The owner already decided it.

9.3 Number every question and every option. The owner answers by number.

9.4 Explain in plain words. Use concrete terms. Avoid abstract terms.

9.5 Push only when the owner asks. If `make test FAST=1` already passed on the same diff, do not run it again before the commit.

9.6 A subagent runs only the tests that cover its change. Section 5.1 applies to each subagent.

9.7 Unless the owner asks, do not propose `when` branches, loops, retry logic, or new node types.

9.8 Keep docs at the current state only. Do not write history, dates of past changes, or decision logs. Write open work in `docs/todo.md` only.

9.9 Check the current official docs for tool and config syntax. Do not rely on memory for syntax.

9.10 When the owner is away, use few tokens. Write short briefs. Do not read the same file again.

## 10 Limits

10.1 Keep this file compact. Do not add architecture facts to this file. Put them in [docs/architecture.md](docs/architecture.md).
