# @sosho/memory

`@sosho/memory` is the TypeScript memory package in use today. It stores memory as Markdown records with a rebuildable SQLite index. It serves memory to `pi` through an extension and to other agents through an MCP server.

The replacement is [packages/memory-graph](../memory-graph/README.md). The cutover is open work. See [docs/todo.md](../../docs/todo.md).

## Run and test

Run these commands in `packages/memory`:

| Command | Purpose |
| :--- | :--- |
| `npm run typecheck` | Check the types. |
| `npm test` | Run the two test files in `test/`. |
| `npm run mcp` | Start the MCP server on standard input and output. |

`make test FAST=1` runs the same two test files from the repository root.

## Files

- `src/store.ts`: write, search, archive, inbox drain, and profile.
- `src/markdown.ts`: record files, scope paths, and atomic writes.
- `src/fts.ts`: SQLite index with FTS5.
- `src/vectors.ts`: embedding client.
- `src/entities.ts`: entity graph recall.
- `src/redaction.ts`: secret redaction.
- `src/mcp.ts`: MCP server.
- `src/types.ts`: shared types.
- `test/memory.test.ts` and `test/capture.test.ts`: unit tests.

## Scopes and storage

Two scopes exist:

- Global scope: `$SOSHO_GLOBAL_MEMORY_DIR`, or `~/.sosho/memory` when the variable is unset. It holds personal preferences.
- Project scope: `<cwd>/.pi/memory`. It holds repository facts, decisions, and session summaries.

Each scope has these folders:

- `core`
- `semantic`
- `procedural`
- `episodic`
- `entities`
- `inbox`
- `archive`

The file `core/profile.md` holds the profile. The file `inbox/events.jsonl` holds captured events. The file `index.sqlite` in each scope root holds the index. Delete the index to rebuild it. The source of truth is the Markdown records.

## Writes

- Redaction runs on every title and content before storage. It covers private keys, JSON Web Tokens, bearer headers, API keys, and credential URLs. Redaction applies to global and project scope.
- Every Markdown record and profile write uses a temporary file, `fsync`, and an atomic rename.
- Capture appends to `inbox/events.jsonl`. The drain renames that file to a unique batch file. It then deduplicates events by SHA-256 hash and writes the records. The drain refreshes `core/profile.md`.
- An archive call moves the record to `archive`. It does not delete the record.

## Search

Search combines these signals:

- FTS5 BM25 full-text rank.
- Cosine similarity of embeddings.
- Entity graph recall, one hop.
- Time decay, confidence, and importance.
- Access count, which search increments.

The embedding endpoint defaults to `http://127.0.0.1:4000/v1/embeddings`. Set `SOSHO_EMBED_URL` to change it. Port `4000` is the LiteLLM proxy. When a record or query has no embedding, its vector score is `0`. Search then uses the FTS5 score alone.

## MCP server

The server name is `sosho-memory`, version `0.1.0`. It exposes three tools:

| Tool | Purpose |
| :--- | :--- |
| `memory_search` | Search global and project memory. |
| `memory_add` | Store a durable record in global or project scope. |
| `memory_archive` | Move a record to `archive`. |

These files start or use the package:

- `.mcp.json` and `.agents/mcp_config.json` start `src/mcp.ts` with `tsx`.
- `.pi/extensions/memory/src/index.ts` imports `src/store.ts`.

## Rules

- Write each record through the store functions. Do not write record files in place.
- Run typecheck and both test files after each change.
