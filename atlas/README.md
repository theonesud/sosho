# Atlas

Atlas scans a FastAPI, React, Docker, and Compose repository into one DuckDB file.

## Setup

1. Install Python and Node dependencies:

   ```sh
   make -C atlas setup
   ```

2. Verify required and optional tools:

   ```sh
   make -C atlas doctor
   ```

## Runtime Coverage

Atlas reads Python `.coverage` SQLite files and Vitest `coverage-final.json` files when present. Run this command to collect coverage and sync Atlas:

```sh
make -C atlas coverage
```

## Model Context Protocol

The repository registers the Atlas server in `.agents/mcp_config.json`:

```sh
uv run --project atlas atlas mcp
```

## Codemod Templates

Starter codemod templates live in `src/atlas/templates/codemods/`:

- `py_move_module.py`: move a Python module with `rope`.
- `py_extract_service.py`: rename Python identifiers with `libcst`.
- `ts_move_component.ts`: move a TypeScript file with `ts-morph`.
- `sg_rewrite.yml`: rewrite AST patterns with `ast-grep`.

## Intent Notes

Record architectural constraints and bug-fix rationale in `.atlas/intent.yaml` or `docs/adr/*.md` frontmatter. Atlas flags stale notes when the target hash changes.

```yaml
- id: health-public
  target: backend/routes/system/health.py
  target_hash: ""
  summary: Keep health endpoint unauthenticated.
  constraints: Do not add auth middleware to /health.
  source_ref: docs/architecture.md
```

Run `make -C atlas test` to check `ruff`, `pyright`, and `pytest`.
