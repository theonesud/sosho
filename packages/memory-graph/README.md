# sosho-memory

`sosho-memory` is the graph memory layer for sosho. It stores user and project memory as a graph in SurrealDB with SurrealKV storage. It serves memory to `pi` through an MCP server and a bridge. It also provides a CLI for store operations.

Flows do not call this package yet. See [docs/todo.md](../../docs/todo.md). The memory that `pi` uses today is the legacy package in [packages/memory/README.md](../memory/README.md).

For the system view, see [docs/architecture.md](../../docs/architecture.md).

## Run and test

Run `make setup` one time on each machine.

| Command | Purpose |
| :--- | :--- |
| `make test FAST=1` | Run the offline tests. No model call and no live stack. |
| `make test` | Run all tests. The integration tests need the stack. Run `make up` first. |
| `make memory-init` | Create the store and the scopes. Set `P=<project_id>` for a project scope. |
| `make memory-preload INPUT=<path>` | Load the filtered ConceptNet spine and lateral edges. Set `P` for a project scope. |
| `make memory-audit` | Print audit log entries. Set `S=<session_id>` or `TX=<transaction_id>`. |
| `make memory-rollback` | Undo the mutations of one session or one transaction. Set `S` or `TX`, not both. |
| `make memory-health` | Print node counts, edge counts, and orphan node counts. |

The offline tests are in `packages/memory-graph/tests/`. The integration tests are in `tests/integration/test_memory_*.py` at the repository root. They use local `embed` and `decision` models. Integration tests skip a service that does not answer. Set `LIVE_STRICT=1` to fail instead.

## Package layout

- `src/sosho_memory/config.py`: settings from `SOSHO_MEMORY_*` environment variables.
- `src/sosho_memory/schema.py`: table, field, and index definitions.
- `src/sosho_memory/store.py`: SurrealDB access and scope creation.
- `src/sosho_memory/litellm_client.py`: `embed` and `decision` calls.
- `src/sosho_memory/write_gate.py`, `write_service.py`, `audit.py`: validated writes and rollback.
- `src/sosho_memory/retriever.py`, `surreal_queries.py`, `subgraph_compressor.py`: retrieval and context packs.
- `src/sosho_memory/maintenance.py`: duplicates, episodes, decay, and health.
- `src/sosho_memory/conceptnet_*.py`, `ontology_curator.py`: ontology preload.
- `src/sosho_memory/bridge.py`, `mcp_server.py`, `cli.py`: entry points.

Install dependencies with `uv`. The package requires Python 3.13. The build uses Hatchling.

## Configuration

Each variable uses the prefix `SOSHO_MEMORY_`.

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `SOSHO_MEMORY_SURREAL_URL` | `surrealkv://.cache/sosho-memory` | Store location. |
| `SOSHO_MEMORY_NAMESPACE` | `sosho` | SurrealDB namespace. |
| `SOSHO_MEMORY_USER_DATABASE` | `user_memory` | Database for user memory. |
| `SOSHO_MEMORY_PROJECT_PREFIX` | `project_` | Prefix for project databases. |
| `SOSHO_MEMORY_EMBEDDING_DIMENSIONS` | `768` | Vector size of the HNSW index. Match the `embed` model output. |
| `SOSHO_MEMORY_LITELLM_URL` | `http://127.0.0.1:4000` | LiteLLM proxy URL. |
| `SOSHO_MEMORY_LITELLM_API_KEY` | unset | LiteLLM key. Secret. |
| `SOSHO_MEMORY_EMBED_ROLE` | `embed` | Model role for embeddings. |
| `SOSHO_MEMORY_DECISION_ROLE` | `decision` | Model role for verification decisions. |
| `SOSHO_MEMORY_MODEL_TIMEOUT_SECONDS` | `60` | Timeout for each model call. |

A project database name is `project_` followed by the project id. Hyphens in the id become underscores.

## Graph model

Node tables:

- `entity`
- `concept`
- `preference`
- `error`
- `fix`
- `episode`

ConceptNet edge tables:

- `IsA`
- `PartOf`
- `UsedFor`
- `Causes`
- `HasPrerequisite`
- `Antonym`

Workflow edge tables:

- `PrefersOver`
- `FixedBy`
- `ViolatesRule`
- `Supersedes`
- `DependsOn`

Every node and edge stores these provenance fields:

- `valid_from`
- `valid_to`
- `confidence`
- `agent_id`
- `agent_role`
- `session_id`
- `timestamp`

Two more tables exist. `audit_log` stores audit entries for writes. `ontology_metadata` stores the state of each ConceptNet load.

Each node has a unique `key`, a `label`, `content`, and an optional embedding. Each node table has an HNSW index on `embedding` and a BM25 full-text index on `content`.

## Writes and safety gates

Every write passes these checks before storage or index update:

- Secret check: `assert_no_secrets` rejects secret patterns in node keys, labels, content, and edge keys.
- Relation check: `validate_relation_name` accepts only the approved ConceptNet and workflow relations.
- Provenance check: `validate_write_provenance` requires `agent_id`, `agent_role`, `session_id`, and a timezone-aware `timestamp`.

Each write appends an audit entry. The entry holds the state before and after the write. Rollback uses these entries to restore the prior state. Select the rollback target by `transaction_id` or by `session_id`.

## Ontology preload

The preload loads a filtered English ConceptNet graph:

- Only `/c/en/` concepts are kept.
- Both endpoints of an edge must pass the noun check when the check applies.
- The filter takes a `min_degree` option. The default is `5`.
- Each concept gets an abstractness score.
- The `IsA` edges are reduced to a directed acyclic graph with `networkx` transitive reduction.
- Each concept keeps one parent. The parent with the greatest depth and score wins.

Run the preload with `make memory-preload INPUT=<path>`. The input is a ConceptNet TSV file.

## Retrieval

`memory_context` returns ranked context within a token budget. The default budget is `600` tokens in the MCP tool. The bridge uses `800` tokens for the coordinator role and `400` tokens for the subagent role.

Retrieval runs three searches in one query:

- HNSW vector search on `embedding`.
- BM25 full-text search on `content`.
- Graph traversal over the active edges around the seed nodes.

The context pack ranks `preference` nodes first. It also adds error and fix pairs for the matched nodes.

`memory_expand` returns the subgraph around one node as compressed paths. The packer marks the result as truncated when it drops content to fit the budget.

## Maintenance

`GraphMaintenanceService` runs these operations:

- Duplicate detection: candidate pairs with embedding similarity at or above `0.90`. The `decision` model confirms each pair. A confirmed pair merges, and its edges move to the kept node.
- Episode consolidation: episodes that link the same error and the same fix form a group. A group with at least `2` episodes becomes a `fix` rule.
- Edge decay: each edge weight decays with a half-life of `30` days. Only edges with weight at or below `1.5` decay.
- Health: node counts, edge counts, and orphan node counts per database.

## Model calls

The package sends every model call through the LiteLLM proxy.

- `embed` calls `POST /v1/embeddings`.
- `decision` calls `POST /v1/chat/completions`. The client validates the JSON reply with a Pydantic model.

Do not add a direct call to a provider or to llama.cpp. Do not add a chat call path beside `pi`. The `embed` and `decision` models run on the CPU. See [docs/architecture.md](../../docs/architecture.md).

## MCP server

Run the server with `python -m sosho_memory.mcp_server`. It reads JSON-RPC messages from standard input and writes replies to standard output.

| Tool | Purpose |
| :--- | :--- |
| `memory_context` | Return ranked user and project context within a token budget. |
| `memory_expand` | Return the compressed paths around one node. |
| `memory_write_node` | Write an audited node after the secret and provenance checks. |
| `memory_write_edge` | Write an audited edge with an approved relation name. |
| `memory_audit` | Return audit entries for a session or a transaction. |
| `memory_rollback` | Undo the mutations of one transaction or one session. |

The CLI provides the `init`, `preload-conceptnet`, `audit`, `rollback`, and `health` commands. Run it with `python -m sosho_memory.cli`.
