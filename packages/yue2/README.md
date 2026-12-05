# YuE2 music service

The YuE2 service generates full songs and ABC scores. It has three parts:

- `yue2-engine`: the audio.cpp CUDA engine. It loads the YuE2-3B model.
- `yue2-gateway`: an asynchronous job API. It queues jobs and controls the GPU handoff with `strata`.
- `generate.sh`: a CLI client for the gateway. The `yue2-music` command links to this script.

The services use the `music` profile in [compose.yaml](../../compose.yaml). For the system view, see [docs/architecture.md](../../docs/architecture.md).

## Start the service

Start the service with the `yue2-music` command. The command starts the services on demand. The first start downloads the model. This can take many minutes.

To start the services by hand, run from the repository root:

```bash
docker compose -p sosho --profile music up -d yue2-engine yue2-gateway
curl -fsS http://127.0.0.1:8021/health/ready
```

To stop the services and free memory:

```bash
docker compose -p sosho stop yue2-gateway yue2-engine
```

The `yue2-model-download` service fills `models/yue2-3b` on the first start. The files come from the Hugging Face repository `audio-cpp/Yue2-3B-GGUF`.

## GPU handoff

The engine loads its model on demand. The engine and `strata` both use the GPU. The gateway waits for `strata` to free its model before a job.

1. The gateway polls `GET http://strata:8080/health` until the response shows `"unloaded": true`.
2. `strata` frees its model after 900 idle seconds. The flag `--auto-unload 900` sets this time.
3. The gateway waits up to `YUE2_LLAMA_UNLOAD_TIMEOUT_SECONDS`, default `960`.
4. After the job, the gateway unloads the engine model when `YUE2_UNLOAD_AFTER_JOB` is `true`.
5. `strata` loads its model again on the next chat request.

The gateway does not call an unload endpoint on `strata`. See [docs/todo.md](../../docs/todo.md) for the open work on this path.

## CLI

Run `generate.sh` or the `yue2-music` command with these options:

| Option | Meaning |
| :--- | :--- |
| `-s`, `--style` | Genre, instruments, vocal timbre, mood, and BPM. Required. |
| `-l`, `--lyrics` | Section-tagged lyrics, one tag on each line. Required. |
| `-o`, `--out` | Audio output path. Default `song.wav`. The gateway returns FLAC. |
| `--score-out` | Save the ABC score to this path. |
| `--cot` | Planning route: `melody`, `full`, or `off`. Default `full`. |
| `--steps` | Inference steps. Default `32`. |
| `--seed` | Integer seed for a repeatable result. |
| `-O`, `--option` | Model option as `key=value`. Repeat the option for more options. |
| `--wait` | Maximum wait in seconds. Default `1800`. |
| `--local` | Skip the gateway. Run a one-shot container. |

Example:

```bash
./packages/yue2/generate.sh \
  --style "acoustic indie pop, soft acoustic guitar, warm female vocal, 95 BPM" \
  --lyrics $'[Verse]\nWalking down the quiet street\n[Chorus]\nStars begin to shine' \
  --out song.flac \
  --score-out song.abc
```

## REST API

The gateway listens on `127.0.0.1:8021`. Submit a job:

```bash
curl -X POST http://127.0.0.1:8021/v1/jobs \
  -H 'Content-Type: application/json' \
  -d '{"style": "synthwave, retro 80s drums, neon synths, male vocals", "lyrics": "[Verse]\nDriving in the neon night", "cot": "melody", "seed": 42}'
```

The reply has status `202 Accepted`, the job `id`, and the `Location` header. A job moves through these states:

- `queued`
- `running`
- `succeeded`, `failed`, `cancelled`, or `truncated`

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/health/live` | `GET` | Gateway process is up. |
| `/health/ready` | `GET` | Gateway and engine are ready. |
| `/v1/models` | `GET` | List the model. |
| `/v1/jobs` | `POST` | Submit a job. Send `Idempotency-Key` to repeat a submit safely. |
| `/v1/jobs` | `GET` | List recent jobs. |
| `/v1/jobs/{id}` | `GET` | Read the job state. |
| `/v1/jobs/{id}/audio` | `GET` | Download the audio. FLAC by default. |
| `/v1/jobs/{id}/score` | `GET` | Download the ABC score. |
| `/v1/jobs/{id}/cancel` | `POST` | Cancel a queued or running job. |

When `YUE2_API_KEY` is set, each request sends `Authorization: Bearer <key>`. The gateway returns `401` for a missing or wrong key. When the queue is full, the gateway returns `429` with `Retry-After: 30`.

## Configuration

The engine reads [server.json](server.json). It is mounted into `yue2-engine` at `/app/server.json`. After you change it, recreate the engine container:

```bash
docker compose -p sosho --profile music up -d --force-recreate yue2-engine
```

The gateway reads these environment variables. The values shown are the defaults in `gateway/app.py`. `compose.yaml` sets the same values.

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `YUE2_MAX_PENDING` | `4` | Maximum queued and running jobs. |
| `YUE2_UNLOAD_AFTER_JOB` | `true` | Unload the engine model after each job. |
| `YUE2_RETENTION_SECONDS` | `86400` | Age after which job files are removed. |
| `YUE2_MAX_GIB` | `5` | Maximum size of stored job files. |
| `YUE2_API_KEY` | unset | Bearer key. Required when `YUE2_BIND_HOST` is not loopback. |
| `YUE2_LLAMA_URL` | `http://strata:8080` | `strata` health URL for the GPU handoff. |

## Rules

- Do not mount `/var/run/docker.sock` into a container.
- Do not run the gateway's ffmpeg conversion on the event loop. The gateway uses `asyncio.to_thread`.

## Tests

`make test` runs the gateway tests in `gateway/test_gateway.py`. To run them alone:

```bash
cd packages/yue2/gateway && pytest -q test_gateway.py
```

Use `./.venv/bin/pytest` when the gateway has a virtual environment.
