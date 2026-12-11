.PHONY: setup doctor sync coverage test

BACKEND_DIR ?= ../backend
FRONTEND_DIR ?= ../frontend

setup:
	uv sync --project .
	pnpm install

doctor:
	uv run atlas doctor

sync:
	uv run atlas sync --deep

coverage:
	cd $(BACKEND_DIR) && uv run pytest -q -m "not live" --cov --cov-context=test
	pnpm --dir $(FRONTEND_DIR) exec vitest run --coverage
	uv run atlas sync --deep

test:
	uv run ruff check src tests
	uv run pyright
	uv run pytest -q
