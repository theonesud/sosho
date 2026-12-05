# Architecture

This file describes the system as it runs now. It covers the services, the model path, the host worker, and the trust limits. Rules for agents live in [AGENTS.md](../AGENTS.md).

## 1 Overview

sosho is a local-first system. One owner uses it on one machine with one graphics processing unit (GPU). Model calls go through one gateway. Chat models run as pi sessions.

The system has these parts:

- `flow-api`: the application programming interface (API) and the built web user interface (UI). It runs in Docker.
- Flow host worker: a systemd user service on the host. It runs the nodes that need the host.
- Code sandbox: a short-lived Docker container. It runs code nodes with no network.
- Postgres: stores flow state and Phoenix traces.
- LiteLLM: the model gateway. Every model call passes through it.
- `strata`: serves the local GPU chat model.
- `llama-cpp`: serves the small central processing unit (CPU) models for routing and embeddings.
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
| `flow-api` | API and built web UI. | `127.0.0.1:3000` | none | No |
| `flow-code` | Build only. Makes the code sandbox image. | none | `tools` | No |
| `yue2-model-download` | One-shot. Downloads the YuE2 model files. | none | `music` | No |
| `yue2-engine` | Music generation engine. | none | `music` | Yes |
| `yue2-gateway` | Music API. | `127.0.0.1:8021` | `music` | No |

Notes:

- Every published port binds to `127.0.0.1`. No service listens on a public address.
- `llama-cpp` and `strata` publish no host port. Only services on the `sosho-net` network reach them.
- The variable `SOSHO_ENGINE_PORT` changes the `flow-api` port. The default is `3000`.
- `make up` starts the Docker services and the host worker. `make up RELOAD=1` runs the web dev server on port `3000`. In that mode the API runs on port `3001`.
- `make down` stops the host worker and all Docker services.
- Add the `music` profile to start the YuE2 services.

## 3 Host worker

The host worker runs as the systemd user unit `sosho-flow-worker.service`. The unit starts `python -m sosho_flow worker` from the repository `.venv`. It reads the `.env` file. It restarts on failure after 5 seconds.

The script [bin/flow-worker-service.sh](../bin/flow-worker-service.sh) manages the unit:

- `install`: writes the unit file to `~/.config/systemd/user`, then enables and starts it.
- `restart`: restarts the unit.
- `stop`: stops the unit.
- `logs`: follows the journal of the unit.
- `uninstall`: stops the unit and removes the unit file.

### Queues

The worker listens on these queues:

- `flow_host`: runs agent nodes, code nodes, and capability nodes. The default concurrency is 8. Set it with `SOSHO_FLOW_HOST_QUEUE_CONCURRENCY`.
- A schedule ticker queue: runs the schedule ticks with a concurrency of 1.

Other nodes do not use these queues. See [packages/flow](../packages/flow).

### Per-role limits

The file `models.yaml` sets a `concurrency` value for each role. The file [packages/flow/src/sosho_flow/agent_gate.py](../packages/flow/src/sosho_flow/agent_gate.py) reads these values. The table in section 4 lists them.

### Why pi runs on the host

The worker starts pi with `bin/pi-launcher.sh --raw`. Raw mode runs pi on the host, not in a container. Host-level skills need host access. These skills include `dokobot`, `social-x`, `youtube-digest`, `sys-admin`, and the `security-lab` network probe.

### Code sandbox

Each code node runs in a new Docker container from the image `sosho-flow-code:latest`. The worker starts the container with these limits:

- No network.
- A read-only root file system. `/tmp` is a 64 MB `noexec` tmpfs.
- All Linux capabilities dropped. `no-new-privileges` set.
- Runs as a non-root user.
- 4 CPUs, 4 GB of memory, and 256 processes at most.

Build the image with `make flow-code-image`.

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

- Context: 65536 tokens. Key-value (KV) cache type: `q8`.
- Video memory (VRAM) margin: `--vram-margin 512`.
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

The image `sosho-strata:db324c5` is built from [docker/Dockerfile.strata](../docker/Dockerfile.strata). It is a custom build of RustingStrata at a pinned commit. The build uses `target-cpu=native`. The image runs only on the CPU type that built it.

## 6 pi

pi is the agent runtime for chat models. Two launch modes exist. The launcher is [bin/pi-launcher.sh](../bin/pi-launcher.sh).

- `container`: the default mode. It runs pi in the `pi-sandbox:latest` image. The image is built from [docker/Dockerfile.pi](../docker/Dockerfile.pi). The container joins `sosho-net`. Its model URLs point at the Compose services.
- `raw`: runs pi on the host. Model URLs point at the host, for example `127.0.0.1:4000`. The flow host worker uses this mode.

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

- `sosho_flow`: used by `flow-api` and by the host worker.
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

The file `.env` at the repository root holds the secret values. The script [bin/ensure-secrets.sh](../bin/ensure-secrets.sh) creates these keys when they are missing:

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
- One token guards the API. `SOSHO_ENGINE_API_TOKEN` guards every route of `flow-api`, including the webhook routes. A webhook has no secret of its own.
- The `cloud-uncensored` role sends prompts to a cloud provider.
- The `strata` image runs only on the CPU type that built it. See section 5.
- Phoenix has no auth. Only the loopback address reaches it.
