---
name: atlas
description: Audit cross-stack drift and code bloat across the FastAPI backend, the React frontend, Docker, and compose. Use before and after a refactor, cleanup, rename, or delete task to measure API drift, env drift, and linter findings.
---

# Atlas

Atlas scans the repository into one DuckDB file. SQL views report the drift. Run every command from the `atlas/` folder.

## Procedure

1. Record a baseline before a refactor, cleanup, rename, or delete task:

   ```sh
   cd atlas && uv run atlas sync --deep && uv run atlas audit --save baseline
   ```

2. To orient, run `uv run atlas map`. Then run `uv run atlas slice <domain>` for the domain you change.
3. Before you edit a file or symbol, run `uv run atlas blast <target>`. Read the callers and the HTTP routes it lists.
4. For a custom question, run `uv run atlas query "<sql>"`. Use the tables and views below.
5. Before you edit more than 3 files, run `uv run atlas checkpoint`. Prefer a `libcst`, `ts-morph`, or `ast-grep` script from `src/atlas/templates/codemods/` with `uv run atlas codemod <script> --dry-run` over manual edits.
6. Record non-obvious architectural constraints in `.atlas/intent.yaml` or `docs/adr/*.md` frontmatter. Run `make -C atlas coverage` when you need runtime test coverage in `test_coverage`.
6. After you change a FastAPI route or Pydantic model when `openapi_app` is set, run `uv run atlas sync-contracts`.
7. Make the change in small commits.
8. To verify, run `uv run atlas compare --deep`. Exit code 1 means a count rose. Fix each rise. Exit code 0 is required.

## Commands

| Command | Use |
| :--- | :--- |
| `atlas sync [--deep] [--force]` | Rebuild the database. `--deep` adds the SCIP symbol graph. |
| `atlas audit [--save NAME]` | Print all findings. `--save` writes the counts to `<data>/NAME.json`. |
| `atlas compare [--deep] [--baseline NAME]` | Sync, then compare each count with the baseline. |
| `atlas map [SUBDIR]` | Print units, hot spots, routes, entry points, and all drift. Needs deep data. |
| `atlas blast TARGET [--depth 3]` | List callers of a `path`, `path:Name`, or symbol. The walk crosses from a route to the frontend calls. Needs deep data. |
| `atlas slice [DOMAIN]` | List domains, or print one domain. Needs deep data. |
| `atlas query SQL` | Run read-only SQL. |
| `atlas doctor` | Check required and optional Atlas tools. |
| `atlas checkpoint [LABEL]` | Save a VCS snapshot, baseline counts, and `symbols_prev`. |
| `atlas codemod SCRIPT` | Run a `.py`, `.ts`, or `.yml` codemod in a snapshot with `--dry-run` or `--auto-rollback`. |
| `atlas sync-contracts` | Export OpenAPI, regenerate TypeScript client, and run `tsc --noEmit`. |
| `atlas rollback [LABEL]` | Restore the working tree to a saved checkpoint. |
| `atlas test-affected` | List or run tests affected by uncommitted changes. |
| `atlas why TARGET` | Print intent notes and git co-change partners for a file or symbol. |
| `atlas hotspots` | Rank top refactor targets by churn, coupling, lint, and coverage. |
| `atlas mcp` | Run the Atlas Model Context Protocol server over stdio. |
| `atlas explore init\|compare\|promote` | Create, score, and promote parallel refactor workspaces. |
| `atlas gate [--baseline REF]` | Fail only if metrics regress relative to a baseline Git ref. |

## Deep cache

- Atlas hashes the tracked files of each SCIP project. It stores the hashes in `<data>/meta.json`.
- If the hash and the `.scip` file match, atlas prints `scip <project>: reused` and skips the indexer.
- Use `--force` to reindex all projects. A corrupt `meta.json` is an error. Delete the file to continue.
- A `compare` between a fast baseline and a deep sync skips the deep-only keys. It prints them in one line.
- Use `--limit` to change the lines in each section.

## Tables and views

| Name | Content |
| :--- | :--- |
| `api_edges` | Backend routes and frontend calls: `side`, `method`, `path`, `path_norm`, `file`, `line`. |
| `env_vars` | Env reads and definitions: `name`, `role`, `file`, `line`. The role is `read_py`, `read_ts`, `read_compose`, or `defined_*`. |
| `infra_wiring` | Compose services, ports, health checks, and Dockerfile `EXPOSE` lines. |
| `diagnostics` | Linter findings: `tool`, `code`, `category`, `message`, `file`, `line`, `top_dir`. |
| `modules` | Source files: `lang`, `path`, `unit`, `loc`. |
| `module_edges` | Imports: `lang`, `src`, `dst`, `external`, `line`. The `line` is 0 for TypeScript. |
| `v_api_drift` | `orphan_endpoint` and `broken_call` rows. |
| `v_env_drift` | `missing_in_infra`, `dead_in_infra`, and `public_secret` rows. |
| `v_tightening_summary` | Linter finding counts by tool, category, and top folder. |
| `v_cycles` | Import cycles of up to 8 files. |
| `v_module_metrics` | Fan in, fan out, instability, and `god` flag for each file. |
| `symbols` | Definitions from SCIP (`sync --deep` only): `lang`, `symbol`, `kind`, `name`, `file`, `line`, `end_line`. |
| `symbols_prev` | Symbol snapshot saved by `atlas checkpoint` or before `atlas codemod`. |
| `v_symbol_diff` | Added, removed, moved, and renamed symbols between `symbols_prev` and `symbols`. |
| `symbol_refs` | Occurrences from SCIP: `lang`, `symbol`, `file`, `line`, `role`, `caller`. |
| `v_dead_symbols` | Defined symbols with no ref or import row. Entrypoints, tests, and overrides are excluded. |
| `duplicates` | jscpd clones, two rows for each pair: `clone_id`, `lang`, `file`, `start_line`, `end_line`, `tokens`, `is_test`. |
| `functions` | Every Python and TypeScript function: `loc`, `params`, `branches`, `max_depth`, `is_test`. Tree-sitter measures them. |
| `v_duplicates` | One row for each clone with both locations. Counts skip clones that touch a test file. |
| `v_complexity` | `long_function`, `complex_function`, `deep_nesting`, `many_params`, and `large_file` rows. Limits are fields in `atlas.toml`. Tests are skipped. |
| `v_untested` | Function, method, class, and property symbols that no test reaches within 6 call hops (deep data). |
| `v_test_only` | Symbols whose refs all come from test files (deep data). |
| `doc_refs` | References in non-excluded `.md` files: `doc`, `line`, `kind`, `target`, `ok`. The kinds are `path`, `make`, `route`, `env`, and `symbol`. |
| `v_doc_drift` | `doc_refs` rows where `ok` is false. `symbol` rows need `sync --deep`. Only clear code forms count: `name()`, `name(...)`, `Name.attr`, and a bare name on a line that also has a `.py`, `.ts`, or `.tsx` path. A name is ok when SCIP or a whole word in a code file has it. |
| `config_refs` | References in compose, Dockerfile, Makefile, pyproject, and code: `source`, `line`, `kind`, `target`, `ok`. |
| `v_config_drift` | `config_refs` rows where `ok` is false. Kinds: `compose_service`, `compose_port`, `healthcheck_route`, `docker_copy`, `entry_module`, `script_path`. |
| `api_schemas` | Fields of pydantic models and zod schemas that a route or call reaches: `side`, `model`, `field`, `type_kind`, `optional`, `file`, `line`. Backend fields use the wire name (alias rule applied). |
| `api_contracts` | A backend route linked to the zod schema of a frontend `call(calls.x(...), respSchema, reqSchema?)`: `method`, `path_norm`, `backend_model`, `frontend_schema`, locations, `strict`. A `[]` suffix marks a list. Nested models resolve up to 4 levels. |
| `v_type_drift` | `missing_in_frontend` (strict schema only), `ignored_by_frontend` (same gap in a non-strict schema), `unknown_in_backend`, `optional_mismatch`, and `kind_mismatch` rows. |
| `v_arch_violations` | `against_flow`, `mutual`, and `unit_cycle` rows between units. |
| `test_coverage` | Per-test Python `.coverage` and TypeScript Vitest coverage hit counts. |
| `git_cochange` | File pairs changed together in recent git history with coupling score. |
| `file_churn` | Commit count per file over the last 12 months. |
| `intent_notes` | Architectural intent notes and constraints from `intent.yaml` and ADRs. |
| `v_hidden_coupling` | High-coupling `git_cochange` pairs with no import or API edge. |
| `v_untested_hotspots` | Non-test modules ranked by churn, degree, lint findings, and coverage. |
| `v_stale_intent` | `intent_notes` whose target hash no longer matches the codebase. |

## Limits

- Type drift compares responses (`response_model=` or the return type) and request bodies (`call(calls.x(...), respSchema, reqSchema)`), matched by class name. A frontend `.nullable()` counts as optional. On the backend, response `optional_mismatch` checks nullable types (`| None` or `Optional[...]`) against frontend `.optional()` or `.nullable()` in both directions.
- Atlas lists files with `git ls-files -co --exclude-standard`. The root must be a git work tree, and ignored files are skipped.
- The `query` command opens the database in read-only mode.
- Atlas reads TypeScript imports with dependency-cruiser. Run `pnpm --dir atlas install` first.
- Atlas needs jscpd for duplicates. Run `pnpm --dir atlas install` first. The minimum clone size is `dup_min_tokens` (70).
- A test that calls an HTTP route does not reach the handler by static refs. Run `make -C atlas coverage` so `.coverage` marks covered handlers as tested in `v_untested`.
- Docs drift skips fenced code blocks. A relative path also resolves by its tail, so `a/b.ts` is ok when any file ends with `/a/b.ts`. Check each row: paths to generated or excluded folders and tool names can be false.
- `entry_module` checks the attribute (`app` in `a.b:app`) only with deep data. A `localhost:PORT` literal passes when compose publishes, exposes, or passes `--port` for it.
- Atlas skips deptry and knip when they are not installed.
- Some `dead_in_infra` rows are OS or shell variables, for example `HOME`. Check a row before you delete a variable.
