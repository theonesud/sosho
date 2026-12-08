# Architecture

This file describes the system as it runs now. It covers the services, the model path, the host worker, and the trust limits. Rules for agents live in [AGENTS.md](../AGENTS.md).

## 1 Overview

sosho is a local-first system. One owner uses it on one machine with one graphics processing unit. The short form is GPU. Model calls go through one gateway. Chat models run as pi sessions.

The system has these parts:

- `workflow-api`: the application programming interface and the built web user interface. The short forms are API and UI. It runs in Docker.
- Workflow host worker: a systemd user service on the host. It runs the nodes that need the host.
- Code sandbox: a short-lived Docker container. It runs code nodes with no network.
- Postgres: stores workflow state and Phoenix traces.
- LiteLLM: the model gateway. Every model call passes through it.
- `strata`: serves the local GPU chat model.
- `llama-cpp`: serves the small models for routing and embeddings. These models run on the central processing unit. The short form is CPU.
- Phoenix: the trace viewer.
- YuE2 services: optional music generation. They run only with the `music` profile.

## 2 Services

The file [compose.yaml](../compose.yaml) defines all services. Project name: `sosho`.

| Service | Purpose | Host port | Profile | GPU |
| :--- | :--- | :--- | :--- | :--- |
| `postgres` | Database server. | `127.0.0.1:5432` | none | No |
| `phoenix-db-init` | One-shot. Creates the `phoenix` database. | none | none | No |
| `model-download` | One-shot. Downloads the chat, routing, and embedding model files. | none | none | No |
| `llama-cpp` | Serves the `decision` and `embed` models. | none | none | No |
| `strata` | Serves the `local-uncensored` model. | none | none | Yes |
| `litellm` | Model gateway. | `127.0.0.1:4000` | none | No |
| `phoenix` | Trace viewer. | `127.0.0.1:6006` | none | No |
| `workflow-api` | API and built web UI. | `127.0.0.1:3000` | none | No |
| `workflow-code` | Build only. Makes the code sandbox image. | none | `tools` | No |
| `yue2-model-download` | One-shot. Downloads the YuE2 model files. | none | `music` | No |
| `yue2-engine` | Music generation engine. | none | `music` | Yes |
| `yue2-gateway` | Music API. | `127.0.0.1:8021` | `music` | No |

Notes:

- Every published port binds to `127.0.0.1`. No service listens on a public address.
- `llama-cpp` and `strata` publish no host port. Only services on the `sosho-net` network reach them.
- The variable `SOSHO_ENGINE_PORT` changes the `workflow-api` port. The default is `3000`.
- `make up` starts the Docker services and the host worker. `make up RELOAD=1` runs the web dev server on port `3000`. In that mode the API runs on port `3001`.
- `make down` stops the host worker and all Docker services.
- Add the `music` profile to start the YuE2 services.

## 3 Host worker

The host worker runs as the systemd user unit `sosho-workflow-worker.service`. The unit starts `python -m backend worker` from the `.venv` of the `backend/` project. It reads the `.env` file. It restarts on failure after 5 seconds.

The script [bin/workflow-worker-service.sh](../bin/workflow-worker-service.sh) manages the unit:

- `install`: writes the unit file to `~/.config/systemd/user`, then enables and starts it.
- `restart`: restarts the unit.
- `stop`: stops the unit.
- `logs`: follows the journal of the unit.
- `uninstall`: stops the unit and removes the unit file.

### Queues

The worker listens on these queues:

- `workflow_host`: runs agent nodes, code nodes, and capability nodes. The default concurrency is 8. Set it with `SOSHO_WORKFLOW_HOST_QUEUE_CONCURRENCY`.
- A schedule ticker queue: runs the schedule ticks with a concurrency of 1.

Other nodes do not use these queues. See [backend/packages/workflow](../backend/packages/workflow).

### Per-role limits

The file `models.yaml` sets a `concurrency` value for each role. The file [backend/packages/workflow/host/gate.py](../backend/packages/workflow/host/gate.py) reads these values. The table in section 4 lists them.

### Why pi runs on the host

The worker starts pi with `bin/pi-launcher.sh --raw`. Raw mode runs pi on the host, not in a container. Host-level skills need host access. These skills include `dokobot`, `social-x`, `youtube-digest`, `sys-admin`, and the `security-lab` network probe.

### Code sandbox

Each code node runs in a new Docker container from the image `sosho-workflow-code:latest`. The worker starts the container with these limits:

- No network.
- A read-only root file system. `/tmp` is a 64 MB `noexec` tmpfs.
- All Linux capabilities dropped. `no-new-privileges` set.
- Runs as a non-root user.
- 4 CPUs, 4 GB of memory, and 256 processes at most.

`make up` builds the image.

## 4 Model calls

The file [models.yaml](../models.yaml) is the source for model settings. Each role has one backend.

| Role | Backend | Device | Concurrency |
| :--- | :--- | :--- | :--- |
| `main` | `deepinfra` | cloud | 2 |
| `subagent` | `deepinfra` | cloud | 3 |
| `subagent-code` | `deepinfra` | cloud | 3 |
| `decision` | `llama` | CPU | 4 |
| `embed` | `llama` | CPU | 4 |
| `local-uncensored` | `strata` | GPU | 1 |
| `cloud-uncensored` | `refuseless` | cloud | 2 |

### Call paths

- Chat calls run as pi sessions. A pi session calls LiteLLM.
- The `decision` and `embed` roles go to LiteLLM directly. They do not run in pi.
- Local roles have no cloud fallback. The only LiteLLM fallback is `main` to `subagent`. Both are cloud roles.
- The `cloud-uncensored` role sends prompts to a cloud provider. The prompts leave the machine.

### Generated files

Edit `models.yaml` only. Then run `make setup` or `uv run python bin/generate-model-config.py`. The generator writes these files:

- `docker/litellm.yaml`
- `docker/llama-models.ini`
- `.pi/models.json`
- `.pi/model-roles.json`
- `opencode.json`
- The `strata` service block in `compose.yaml`

`make test` checks that these files match `models.yaml`. Do not edit the generated files by hand.

## 5 GPU and memory

The service `strata` is the only GPU user in the chat stack. The service `yue2-engine` uses a GPU only with the `music` profile.

### Local chat model

The `strata` service serves the model with the alias `Qwen3.6-35B-A3B`. The model file is in `./models/Qwen3.6-35B-A3B-heretic`. The service uses these settings from [compose.yaml](../compose.yaml):

- Context: 65536 tokens. Key-value cache type: `q8`.
- Video memory margin: `--vram-margin 512`.
- Sampling: temperature 0.6, top-p 0.95, top-k 20, min-p 0, presence penalty 0, repeat penalty 1.
- CPU prefill: `STRATA_CPU_PF_ROWS` set to `8`, `STRATA_CPU_PF_MAX_TOKENS` set to `1024`.

The `local-uncensored` role allows one request at a time.

### Idle unload

Each idle model unloads from memory:

- `strata` unloads after 900 seconds. The flag is `--auto-unload 900`.
- `llama-cpp` unloads the `decision` and `embed` models after 900 seconds. The setting is `sleep-idle-seconds` in `docker/llama-models.ini`.
- The YuE2 gateway unloads the music model after each job. The default is `YUE2_UNLOAD_AFTER_JOB=true`.

The YuE2 gateway can also stop the chat model in `strata` during a music job. The default is `YUE2_STOP_LLAMA=true`.

### Tuning record

The owner tuned the `strata` settings. The record is in [PLAN.md](../.agents/skills/local-inference-tuning/campaigns/qwen36-35b-a3b-heretic-q4km__rustingstrata__beast/PLAN.md). The tuned config ran without `rustingstrata calibrate`. The tuning record rejects the tested `--mtp` draft settings.

### Strata image

The Dockerfile [docker/Dockerfile.strata](../docker/Dockerfile.strata) builds the image `sosho-strata:db324c5`. The image contains a custom RustingStrata build at a pinned commit. The build sets `target-cpu=native`. The image runs only on the CPU type of the build machine.

## 6 pi

pi is the agent runtime for chat models. Two launch modes exist. The launcher is [bin/pi-launcher.sh](../bin/pi-launcher.sh).

- `container`: the default mode. It runs pi in the `pi-sandbox:latest` image. The file [docker/Dockerfile.pi](../docker/Dockerfile.pi) builds the image. The container joins `sosho-net`. Its model URLs point at the Compose services.
- `raw`: runs pi on the host. Model URLs point at the host, for example `127.0.0.1:4000`. The workflow host worker uses this mode.

Set `PI_MODE` to choose the mode. Pass `--raw` to select raw mode for one launch.

### Launch

- Each launch warms the local model. Set `PI_SKIP_WARMUP=1` or pass `--no-warmup` to skip the warm-up.
- The worker sets `SOSHO_PI_STATE=root`. In that case pi state and cache live in the repository `.pi` folder.
- In container mode, the launcher writes the container config to `.pi/run/container`.

### Configuration

- The file [.pi/settings.json](../.pi/settings.json) sets the default provider `litellm` and the default model `local-uncensored`.
- The host worker loads these pi extensions: `guard`, `phoenix`, and `flow`. The source is in `.pi/extensions`.
- Skills live in [.agents/skills](../.agents/skills). The folder `.claude/skills` links to it.

## 7 Data

### Databases

The Postgres server holds two databases:

- `sosho_workflow`: used by `workflow-api` and by the host worker.
- `phoenix`: used by Phoenix.

The database user comes from `SOSHO_PG_USER`. The default user is `postgres`.

### Volumes and folders

- `./models`: model weight files on the host. The folder mounts into the containers at `/models`. The subfolders are `Qwen3.6-35B-A3B-heretic`, `Qwen3-1.7B`, `embeddinggemma-300M`, and `yue2-3b`.
- `sosho_postgres`: Postgres data.
- `phoenix-data`: Phoenix data.
- `hf-cache`: the Hugging Face download cache.
- `strata-cache`: the cache of the `strata` service.
- `yue2-data`: music files and state of the YuE2 gateway.
- `~/.sosho/runs`: run folders on the host. The host worker writes them here.

### Secrets

The file `.env` at the repository root holds the secret values. The script [bin/ensure-secrets.sh](../bin/ensure-secrets.sh) creates these keys when a key does not exist:

- `LITELLM_MASTER_KEY`
- `SOSHO_ENGINE_API_TOKEN`
- `SOSHO_PG_PASSWORD`

Do not print the values. Do not commit the file.

## 8 Observability

Phoenix is the trace viewer. The UI runs at `http://127.0.0.1:6006`. The project name is `sosho`. Phoenix stores its data in the `phoenix` database.

- LiteLLM sends its traces to Phoenix. The LiteLLM config uses the `arize_phoenix` callback.
- Each pi session sends spans to Phoenix through the `phoenix` pi extension. The spans carry the attribute `session.id`.
- Phoenix auth is off. The Phoenix port binds to `127.0.0.1` only.

The command `make logs` follows the Docker service logs and the host worker logs.

## 9 Agent tooling

The rules for agents live in [AGENTS.md](../AGENTS.md). This section lists only the hooks and the files that run them.

### Claude Code

The file [.claude/settings.json](../.claude/settings.json) defines these hooks:

- `PreToolUse` on `Read`, `Edit`, `Write`, `Bash`, and `Grep`: runs [bin/agent-guard.py](../bin/agent-guard.py).
- `PostToolUse` on `Edit` and `Write`: runs [bin/agent-post-edit.sh](../bin/agent-post-edit.sh), then [bin/agent-format.sh](../bin/agent-format.sh).

### Antigravity

The file [.agents/hooks.json](../.agents/hooks.json) runs [bin/agent-hook-antigravity.sh](../bin/agent-hook-antigravity.sh) before and after each tool call.

### Git stages

The file [.config/lefthook.yml](../.config/lefthook.yml) defines these stages:

- `pre-commit`: formatters, linters, `gitleaks`, and `vale`.
- `commit-msg`: runs [bin/check-commit-msg.sh](../bin/check-commit-msg.sh).
- `pre-push`: runs `make test FAST=1`.

### Adapter files

Each agent tool reads its own files:

- Claude Code: `.claude/`.
- pi: `.pi/`.
- OpenCode: `opencode.json` and `.opencode/`.
- Antigravity: `.agents/rules/` and `.agents/mcp_config.json`.

## 10 Known limits

- Host pi sessions run with host access. The owner accepts the risk of prompt injection into these sessions for now.
- One token guards the API. `SOSHO_ENGINE_API_TOKEN` guards every route of `workflow-api`, including the webhook routes. A webhook has no secret of its own.
- The `cloud-uncensored` role sends prompts to a cloud provider.
- The `strata` image runs only on the CPU type that built it. See section 5.
- Phoenix has no auth. Only the loopback address reaches it.

## 11 Code structure

This section lists the folders of the code. Use it before you add a package, move code between folders, or add an import across folders.

### 11.1 Backend tree

The tree lists folders to depth 3. It lists files to depth 2. The contents of `tests/`, `prompts/`, and `workflows/` are not listed.

```text
backend/
  __main__.py
  app.py
  conftest.py
  pyproject.toml
  stack_support.py
  tests/
  runtime/
    api.py  cli.py  context.py  dbos_boot.py  seed.py  settings.py  startup.py  worker.py
  routes/
    auth.py  errors.py  middleware.py  settings.py
    system/    health.py  ui.py
    workflow/  catalog.py  errors.py  events.py  hooks.py  human.py  library.py  runs.py  workflows.py
  packages/
    workflow/
      domain/  engine/  host/  library/  services/
      prompts/  workflows/  tests/  README.md
  database/
    codec.py  engine.py  event_log.py  migrate.py  schema.py  versioned.py
    workflow/  library.py  records.py  store.py  tables.py  versions.py
  common/
    clock.py  errors.py  paths.py
```

Each top folder has one role:

- `__main__.py` and `app.py`: the entry. `__main__.py` runs the command line interface. The short form is CLI. `app.py` builds the FastAPI application.
- `runtime/`: the settings, the `AppContext`, the API startup, the host worker, the CLI, and the seed data.
- `routes/`: the HTTP routes. `system/` holds the health check and the UI. `workflow/` holds the workflow API under `/api/workflow`.
- `packages/<name>/`: one product package. The workflow package has `domain`, `library`, `engine`, `host`, and `services`.
- `database/`: the engine, the schema, the table setup in `migrate.py`, the versioned repository, and the event log. `database/<name>/` holds the tables of one package.
- `common/`: the errors, the clock, and the paths.

### 11.2 Backend import ladder

The ladder lists the layers from top to bottom:

1. Entry: `backend/__main__.py` and `backend/app.py`.
2. `backend/runtime/`.
3. `backend/routes/`.
4. `backend/packages/<name>/`.
5. `backend/database/`.
6. `backend/common/`.

The rules are:

- A layer imports only the layers below it.
- `database/` stores the data of a package as `JsonValue`. It never imports `packages/`.
- A package never imports another package.
- Only `runtime/worker.py` imports `packages/workflow/host/`. The API process never loads host code. The test in `backend/tests/runtime_steps.py` checks this.
- Tests import any layer.

### 11.3 Frontend tree

The tree lists folders to depth 3. The contents of `node_modules/` and `dist/` are not listed.

```text
frontend/
  main.tsx
  app.tsx
  packages.ts
  package.json  vite.config.ts  vitest.config.ts  tsconfig.json  biome.json
  packages/
    workflow/
      index.ts
      model/    schema/ (json.ts, run.ts, workflow.ts)
      api/
      scene/
      forms/
      parts/
      view/
      editor/   panel/
      run/
      tabs/
      styles/
  shell/
    package.ts
    frame/  sidebar/  hud/  canvas/  inspector/  ui/  lib/  api/  styles/
```

The entry files have these roles:

- `main.tsx`: the entry. It mounts `App` into `#root`.
- `app.tsx`: the application shell. It renders the frame and the screens of each package.
- `packages.ts`: the list of `ShellPackage` objects.

The `shell/` folder is the generic browser shell. Its parts are:

- `frame/`: the routing and the frame.
- `sidebar/`: the left panel.
- `hud/`: the controls at the top of the canvas.
- `canvas/`: the graph canvas.
- `inspector/`: the floating panel.
- `ui/`: the shared controls.
- `lib/`: the small helpers.
- `api/`: the HTTP calls.
- `styles/`: the CSS files.
- `package.ts`: the `ShellPackage` contract.

The `packages/workflow/` folder is the workflow package. Its parts are:

- `model/`: the data types. `model/schema/` holds the Zod schemas.
- `api/`: the API client.
- `scene/`: the layout of nodes and wires.
- `forms/`: the input forms.
- `parts/`: the pure logic and small helpers that the editor and the run page share.
- `view/`: `WorkflowView` and the parts that both modes use. These are the canvas, the node card, the panel shell, the panel section, the HUD controls, the run control, the run history, the frame controls, and the panel parts `Advanced` and `PortState`.
- `editor/`: the edit page. It supplies the edit data and the edit actions to `WorkflowView`.
- `run/`: the run page. It supplies the run data and the run actions to `WorkflowView`.
- `tabs/`: the sidebar tabs and the workspace screen.
- `styles/`: the CSS of the package.
- `index.ts`: exports `workflowPackage`.

### 11.4 Frontend import ladder

The ladder lists the layers from top to bottom:

1. Entry files: `main.tsx`, `app.tsx`, and `packages.ts`.
2. `packages/<name>/`.
3. `shell/`.
4. `shell/lib/` and `shell/api/`.

The rules are:

- `shell/` never imports `packages/`.
- A package never imports another package.

Inside `packages/workflow/`, the folders form this ladder from bottom to top:

1. `model/`.
2. `api/`.
3. `scene/` and `forms/`.
4. `parts/`.
5. `view/`.
6. `editor/` and `run/`.

`editor/` and `run/` never import from each other. Each imports `view/` and the layers below it.
7. `tabs/`.

The frontend does not derive ports. The backend owns the port rules. The editor sends the draft to `POST /api/workflow/check` and reads the ports, the problems, and the updates from the answer. `model/kinds.ts` is the frontend node-kind registry. `frontend/README.md` section "Ports and the draft check" has the details.

Step 4 in `docs/todo.md` section "Workflow UX redesign" replaces the separate `editor` and `run` layers with one workflow view.

A folder imports only the folders below it in the ladder. `index.ts` imports any folder. Tests import any folder.

### 11.5 Add a package

Use this checklist to add a package named `<name>`:

1. Create `backend/packages/<name>/` with a `tests/` folder.
2. Put the table definitions in `backend/database/<name>/`.
3. Put the routes in `backend/routes/<name>/`. Set the router prefix to `/<name>`. The `ApiPrefixMiddleware` removes the `/api` prefix from each request path before routing.
4. Register the router in `backend/runtime/api.py` with `app.include_router`.
5. Create `frontend/packages/<name>/`. Export one `ShellPackage` from `index.ts`.
6. Read `frontend/shell/package.ts`. The `ShellPackage` fields are `id`, `tabs`, `screens`, and `routes`. The fields `Provider` and `Footer` are optional.
7. Add the package to the list in `frontend/packages.ts`.
8. Run `make test FAST=1`.

### 11.6 How to place code

Use these rules when you add code. Read sections 11.2 and 11.4 for the import ladders.

#### Folders

1. Give each folder one role. Name the folder for that role with a noun, for example `engine` or `routes`.
2. Place each folder by the direction of its imports. Put code that other code needs lower in the ladder. Put code that uses many other parts higher in the ladder.
3. Put shared code in the lowest layer that all its users can import. Do not copy code between packages. Move it down to one of these folders:
   - `common/`
   - `database/`
   - `shell/`
4. If two folders import each other, move the shared part into a lower folder. The `parts/` folder in the workflow frontend package shows this.
5. Put generic code in a shared folder from rule 3. Generic code knows no product. Put code with a product concept, such as a workflow node, in `packages/<name>/`.
6. Split the code of a backend package by how it runs. Use these folders:
   - `domain`: pure data rules with no input or output.
   - `library`: item specs.
   - `engine`: durable run logic.
   - `host`: code that only the worker process runs, such as processes and containers.
   - `services`: operations that the routes call.

#### Files

1. Keep one concept in each file. Name the file for that concept. A concept is one of these:
   - one model
   - one route group
   - one repository
   - one component
   - one set of related pure functions
2. Keep each file short. Split a file before it reaches the limit in `docs/standards/code.md` section 2.2. `make test` checks this limit.
3. Put each frontend test file next to its source file. Put each backend test in the `tests/` folder of its package.

#### Classes

1. Use a class when data and the operations on that data belong together and the object lives for some time. Examples are:
   - `RunLoop`
   - `VersionedRepo`
   - `EventLog`
   - `AppContext`
2. Use a pydantic model or a frozen dataclass for plain data. In the frontend, use a TypeScript type or a zod schema for plain data.
3. Do not make a class only to group functions. Use a module for that.
4. Pass each dependency as an argument or through the context object, such as `AppContext`. Do not import a global object from a higher layer.

#### Functions

1. Write logic as plain functions. A plain function takes data and returns data. Keep these side effects at the edges:
   - input
   - output
   - time
   - randomness
2. Keep React hooks and components thin. A hook calls plain functions for each decision. Test the plain functions. The project has no browser or component tests.
3. Give each function one job. Keep each function at 60 lines or fewer. `docs/standards/code.md` section 2.1 sets this limit.
4. Name a function that acts with a verb. Name a function that returns a value with a noun phrase.
5. See `docs/standards/code.md` section 4 for the error rules. Raise a typed error. Use an error from `common/errors.py` or from the `errors.py` file of the package. Do not return error text as a normal value. Do not read error text to make a decision.
