---
name: atlas
description: Audit cross-stack drift and code bloat across the FastAPI backend, the React frontend, Docker, and compose. Use before and after a refactor, cleanup, rename, or delete task to measure API drift, env drift, and linter findings.
---

# Atlas

Atlas scans the repository into one DuckDB file. SQL views report the drift. Run every command from the `atlas/` folder.

## Procedure

1. Before a refactor, cleanup, or tightening task, record a baseline:

   ```sh
   cd atlas && uv run atlas sync && uv run atlas audit --save baseline
   ```

2. Before you delete or rename an endpoint, an env variable, or a file, check its cross-stack use with SQL:

   ```sh
   uv run atlas query "SELECT * FROM api_edges WHERE path_norm LIKE '/workflow/runs%'"
   ```

3. Make the change in small commits.
4. After the change, run `uv run atlas compare`. Exit code 1 means a count went up. Fix each regression before you report the task as done.

## Navigation commands

These commands read the existing database. They need `uv run atlas sync --deep`. Without deep data, they exit with an error.

| Command | Use |
| :--- | :--- |
| `atlas map [SUBDIR]` | Read this first. It prints units, god modules, cycles, violations, routes, entry points, dead symbols, duplicates, complexity hotspots, and untested symbols. |
| `atlas blast TARGET [--depth 3]` | Before an edit, list callers of a `path`, `path:Name`, or symbol. The walk crosses from a backend route to the frontend calls. |
| `atlas slice [DOMAIN]` | List domains, or print the files, routes, env reads, boundary edges, and health of one domain. |

A `~` after a frontend symbol means atlas chose the nearest preceding symbol. Use `--limit` to change the lines in each section.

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
| `symbol_refs` | Occurrences from SCIP: `lang`, `symbol`, `file`, `line`, `role`, `caller`. |
| `v_dead_symbols` | Defined symbols with no ref or import row. Entrypoints, tests, and overrides are excluded. |
| `duplicates` | jscpd clones, two rows for each pair: `clone_id`, `lang`, `file`, `start_line`, `end_line`, `tokens`, `is_test`. |
| `functions` | Every Python and TypeScript function: `loc`, `params`, `branches`, `max_depth`, `is_test`. Tree-sitter measures them. |
| `v_duplicates` | One row for each clone with both locations. Counts skip clones that touch a test file. |
| `v_complexity` | `long_function`, `complex_function`, `deep_nesting`, `many_params`, and `large_file` rows. Limits are fields in `atlas.toml`. Tests are skipped. |
| `v_untested` | Function, method, class, and property symbols that no test reaches within 6 call hops (deep data). |
| `v_test_only` | Symbols whose refs all come from test files (deep data). |
| `v_arch_violations` | `against_flow`, `mutual`, and `unit_cycle` rows between units. |

## Limits

- The `query` command opens the database in read-only mode.
- Atlas reads TypeScript imports with dependency-cruiser. Run `pnpm --dir atlas install` first.
- Atlas needs jscpd for duplicates. Run `pnpm --dir atlas install` first. The minimum clone size is `dup_min_tokens` (70).
- A test that calls an HTTP route does not reach the handler by refs. Such a handler shows in `v_untested`.
- Atlas skips deptry and knip when they are not installed.
- Some `dead_in_infra` rows are OS or shell variables, for example `HOME`. Check a row before you delete a variable.
