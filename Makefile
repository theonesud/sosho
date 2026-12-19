.PHONY: setup test fix up down logs memory-init memory-preload memory-audit memory-rollback memory-health

MISE := $(shell command -v mise 2>/dev/null || echo $(HOME)/.local/bin/mise)

NODE_VERSION := $(strip $(shell cat frontend/.nvmrc))
NODE_BIN := $(HOME)/.nvm/versions/node/v$(NODE_VERSION)/bin

RUN := $(MISE) exec --
UV := $(RUN) uv run --project backend
PNPM := $(RUN) pnpm --dir frontend
RUFF_PATHS := backend bin docker
-include local.mk

COMPOSE := docker compose -p sosho

LEGACY := packages/memory packages/memory-graph packages/yue2 docker/Dockerfile.yue2-gateway .pi .agents/skills models
EXCL := $(foreach p,$(LEGACY),':(exclude)$(p)')
EXCL_MD := $(EXCL)
LS := git ls-files -co --exclude-standard
EXISTS := while read -r f; do [ -f "$$f" ] && echo "$$f"; done; true

SH_FILES = $(shell $(LS) -- '*.sh' $(EXCL) | ($(EXISTS)))
DOCKER_FILES = $(shell $(LS) -- ':(glob)**/Dockerfile*' ':(glob)**/*.Dockerfile' $(EXCL) | ($(EXISTS)))
TOML_FILES = $(shell $(LS) -- '*.toml' $(EXCL) | ($(EXISTS)))
PY_FILES = $(shell $(LS) -- '*.py' $(EXCL) ':(exclude)atlas' | ($(EXISTS)))
TSCONFIGS = $(shell $(LS) -- frontend/tsconfig.json | ($(EXISTS)))
MD_FILES = $(shell $(LS) -- '*.md' $(EXCL_MD) | ($(EXISTS)))
ALL_FILES = $(shell $(LS) $(EXCL) | ($(EXISTS)))
SHFMT := $(RUN) shfmt -i 2 -ci

.DEFAULT_GOAL := _usage
_usage:
	@echo "Sosho targets: setup, test (FAST=1, COV=1), fix, up, down, logs, memory-init, memory-preload, memory-audit, memory-rollback, memory-health."
	@echo "make setup: install mise, the pinned tools, dependencies, the workflow worker, and generate model config from models.yaml. Run make up."
	@echo "make test: run make fix, then every check and test. Vale prints warnings only."
	@echo "  Full make test runs make fix and make up RELOAD=1 first, then all checks and all tests."
	@echo "  A live test fails when a service is missing. Tests call only local models."
	@echo "  FAST=1 skips make up and the tests marked live. FAST accepts only empty or 1."
	@echo "  Use COV=1 for coverage."
	@echo "make fix: apply safe auto-fixes (format and lint fixes)."
	@echo "make up: build the images, start the Docker services and the workflow worker, and seed the predefined workflows. The API serves the built UI on port 3000. RELOAD=1 runs the Vite dev server on 3000 and the API on 3001."
	@echo "make down: stop the workflow worker and all Docker services."
	@echo "make logs: follow Docker and workflow worker logs."
	@echo "Music profile: docker compose -p sosho --profile music up -d"
	@echo "Override variables in local.mk (gitignored) or on the command line."

setup:
	@if [ ! -x "$(MISE)" ]; then \
		echo "mise not found. Installing to $$HOME/.local/bin/mise."; \
		curl -fsSL https://mise.run | sh; \
	fi
	@if [ ! -s "$$HOME/.nvm/nvm.sh" ]; then \
		echo "STOP: nvm not found at $$HOME/.nvm/nvm.sh. Node comes from nvm and frontend/.nvmrc."; \
		echo "Install nvm with the official command from https://github.com/nvm-sh/nvm:"; \
		echo "  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.41.0/install.sh | bash"; \
		echo "Then open a new shell and run make setup again."; \
		exit 1; \
	fi
	@cd "$(CURDIR)/frontend" && bash -c '. "$$HOME/.nvm/nvm.sh" && nvm install && nvm use && test "$$(node --version)" = "v$(NODE_VERSION)"' || { echo "STOP: nvm did not select Node v$(NODE_VERSION). Read the nvm output above."; exit 1; }
	$(MISE) trust
	PATH="$(NODE_BIN):$$PATH" $(MISE) install
	@./bin/ensure-secrets.sh
	@mkdir -p "$$HOME/.local/bin"
	@b="$$HOME/.local/bin"; t="$(CURDIR)/bin/pi-launcher.sh"; \
	if [ -e "$$b/pi" ] && [ ! -L "$$b/pi" ]; then \
		if [ -e "$$b/pi.bak" ]; then echo "STOP: $$b/pi.bak exists. Move $$b/pi aside by hand."; exit 1; fi; \
		mv "$$b/pi" "$$b/pi.bak"; echo "Moved $$b/pi to $$b/pi.bak"; \
	fi; \
	ln -sf "$$t" "$$b/pi"; echo "Linked $$b/pi to $$t"
	@b="$$HOME/.local/bin"; t="$(CURDIR)/packages/yue2/generate.sh"; \
	if [ -e "$$b/yue2-music" ] && [ ! -L "$$b/yue2-music" ]; then \
		if [ -e "$$b/yue2-music.bak" ]; then echo "STOP: $$b/yue2-music.bak exists. Move $$b/yue2-music aside by hand."; exit 1; fi; \
		mv "$$b/yue2-music" "$$b/yue2-music.bak"; echo "Moved $$b/yue2-music to $$b/yue2-music.bak"; \
	fi; \
	ln -sf "$$t" "$$b/yue2-music"; echo "Linked $$b/yue2-music to $$t"
	@changed=""; \
	for pair in zsh:.zshrc bash:.bashrc; do \
		sh=$${pair%%:*}; rc="$$HOME/$${pair#*:}"; \
		if [ ! -e "$$rc" ]; then \
			if [ "$$sh" = zsh ] && [ "$$(basename "$$SHELL")" = zsh ]; then : > "$$rc"; else continue; fi; \
		fi; \
		if grep -q '^# >>> sosho setup >>>' "$$rc"; then echo "Shell setup already present in $$rc"; continue; fi; \
		printf '%s\n' '# >>> sosho setup >>>' \
			'case ":$$PATH:" in *":$$HOME/.local/bin:"*) ;; *) export PATH="$$HOME/.local/bin:$$PATH" ;; esac' \
			"command -v mise >/dev/null 2>&1 && eval \"\$$(mise activate $$sh)\"" \
			'# <<< sosho setup <<<' >> "$$rc"; \
		changed="$$changed $$rc"; echo "Added shell setup to $$rc"; \
	done; \
	if [ -n "$$changed" ]; then echo "Changed files:$$changed. Open a new shell to load them."; \
	else echo "No shell rc file changed."; fi
	@PATH="$(NODE_BIN):$$PATH" $(PNPM) install
	@$(RUN) uv sync --project backend
	@$(UV) python bin/generate-model-config.py
	@./bin/workflow-worker-service.sh install
	@./bin/atlas-service.sh install
	@$(MAKE) --no-print-directory up

COVFLAG := $(if $(COV),--cov)
PYTEST_SELECT := $(if $(filter 1,$(FAST)),-m "not live",)

test:
ifneq ($(FAST),)
ifneq ($(FAST),1)
	$(error FAST must be empty or 1. Got "$(FAST)")
endif
endif
	@$(MAKE) --no-print-directory fix || exit 1
ifeq ($(FAST),)
	@$(MAKE) --no-print-directory up RELOAD=1 || exit 1
	@$(RUN) $(COMPOSE) up -d --wait || exit 1
endif
	@rc=0; \
	echo "== agent docs"; ./bin/check-agent-docs.sh || rc=1; \
	echo "== comments"; $(UV) python bin/check-comments.py $(ALL_FILES) || rc=1; \
	echo "== motion"; $(UV) python bin/check-motion.py $(ALL_FILES) || rc=1; \
	echo "== test rules"; $(UV) python bin/check-tests.py $(ALL_FILES) || rc=1; \
	echo "== file length"; $(UV) python bin/check-file-length.py $(ALL_FILES) || rc=1; \
	echo "== biome"; $(PNPM) exec biome check --no-errors-on-unmatched . || rc=1; \
	echo "== tsc"; \
	if [ -z "$(TSCONFIGS)" ]; then echo "NOTE: no TypeScript project found. Skip tsc."; \
	else $(PNPM) exec tsc -p tsconfig.json --noEmit || rc=1; fi; \
	echo "== ruff"; $(UV) ruff format --config backend/pyproject.toml --check $(RUFF_PATHS) || rc=1; $(UV) ruff check --config backend/pyproject.toml $(RUFF_PATHS) || rc=1; \
	echo "== model config"; $(UV) python bin/generate-model-config.py --check || rc=1; \
	echo "== pyright"; \
	if [ -z "$(PY_FILES)" ]; then echo "NOTE: no Python file found. Skip Pyright."; \
	else $(UV) pyright --project backend $(PY_FILES) || rc=1; fi; \
	echo "== shell"; \
	if [ -z "$(SH_FILES)" ]; then echo "NOTE: no in-scope shell file. Skip shell checks."; \
	else $(RUN) shellcheck $(SH_FILES) || rc=1; $(SHFMT) -d $(SH_FILES) || rc=1; fi; \
	echo "== hadolint"; \
	if [ -z "$(DOCKER_FILES)" ]; then echo "NOTE: no in-scope Dockerfile. Skip hadolint."; \
	else $(RUN) hadolint $(DOCKER_FILES) || rc=1; fi; \
	echo "== taplo"; \
	if [ -z "$(TOML_FILES)" ]; then echo "NOTE: no in-scope TOML file. Skip taplo."; \
	else $(RUN) taplo check --no-schema $(TOML_FILES) || rc=1; $(RUN) taplo fmt --check $(TOML_FILES) || rc=1; fi; \
	echo "== vitest"; $(PNPM) exec vitest run --passWithNoTests $(if $(COV),--coverage) || rc=1; \
	echo "== pytest"; \
	(cd backend && $(RUN) uv run pytest -q -rs $(PYTEST_SELECT) $(COVFLAG)); t=$$?; \
	if [ $$t -eq 5 ]; then echo "NOTE: no pytest tests found. Skip."; elif [ $$t -ne 0 ]; then rc=1; fi; \
	echo "== atlas"; (cd atlas && $(RUN) uv run pyright && $(RUN) uv run pytest -q) || rc=1; \
	if [ -z "$(FAST)" ]; then \
		echo "== outdated dependencies (warnings only)"; \
		$(PNPM) outdated || true; \
		(cd backend && $(RUN) uv pip list --outdated) || true; \
	fi; \
	echo "== vale (warnings only)"; \
	if [ -z "$(MD_FILES)" ]; then echo "NOTE: no in-scope Markdown file. Skip Vale."; \
	else $(RUN) vale --config .config/vale/vale.ini --no-exit $(MD_FILES) || true; fi; \
	exit $$rc

fix:
	$(PNPM) exec biome check --write --no-errors-on-unmatched .
	$(UV) ruff format --config backend/pyproject.toml $(RUFF_PATHS)
	$(UV) ruff check --fix --config backend/pyproject.toml $(RUFF_PATHS)
	@if [ -n "$(SH_FILES)" ]; then $(SHFMT) -w $(SH_FILES); fi
	@if [ -n "$(TOML_FILES)" ]; then $(RUN) taplo fmt $(TOML_FILES); fi

up:
	@./bin/ensure-secrets.sh
	@if [ "$(RELOAD)" = "1" ]; then \
		export SOSHO_ENGINE_PORT=3001; export SOSHO_WEB_PORT=13000; \
		SOSHO_WEB_PORT=3000 ./run.sh stop || true; \
		$(RUN) $(COMPOSE) --profile tools build || exit 1; \
		$(RUN) $(COMPOSE) up -d --wait postgres workflow-api || exit 1; \
		$(RUN) $(COMPOSE) up --no-deps phoenix-db-init || exit 1; \
		$(RUN) $(COMPOSE) up --no-start --no-deps litellm phoenix || exit 1; \
		./bin/workflow-seed.sh || exit 1; \
		if [ -f "$$HOME/.config/systemd/user/sosho-workflow-worker.service" ]; then ./bin/workflow-worker-service.sh restart; else ./bin/workflow-worker-service.sh install; fi; \
		./bin/atlas-service.sh install || exit 1; \
		if [ "$$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:13000/)" != 200 ]; then SOSHO_ENGINE_PORT=3001 SOSHO_WEB_PORT=13000 PATH="$(NODE_BIN):$$PATH" $(RUN) ./run.sh start; else echo "Web dev server already running: http://127.0.0.1:13000/"; fi; \
		PATH="$(NODE_BIN):$$PATH" $(RUN) ./bin/idle-proxy-service.sh restart --with-vite || exit 1; \
		echo "Sosho UI:    http://127.0.0.1:3000"; \
	else \
		./bin/idle-proxy-service.sh stop || true; \
		SOSHO_WEB_PORT=13000 ./run.sh stop || true; \
		if ! curl -s --max-time 2 http://127.0.0.1:3000/health | grep -q '"status"'; then SOSHO_WEB_PORT=3000 ./run.sh stop || true; fi; \
		$(RUN) $(COMPOSE) --profile tools build || exit 1; \
		$(RUN) $(COMPOSE) up -d --wait postgres workflow-api || exit 1; \
		$(RUN) $(COMPOSE) up --no-deps phoenix-db-init || exit 1; \
		$(RUN) $(COMPOSE) up --no-start --no-deps litellm phoenix || exit 1; \
		./bin/workflow-seed.sh || exit 1; \
		if [ -f "$$HOME/.config/systemd/user/sosho-workflow-worker.service" ]; then ./bin/workflow-worker-service.sh restart; else ./bin/workflow-worker-service.sh install; fi; \
		./bin/atlas-service.sh install || exit 1; \
		$(RUN) ./bin/idle-proxy-service.sh restart || exit 1; \
		echo "Sosho UI:    http://127.0.0.1:$(or $(SOSHO_ENGINE_PORT),3000)"; \
	fi
	@echo "Phoenix:     http://127.0.0.1:6006"
	@echo "LiteLLM:     http://127.0.0.1:4000"

down:
	@./bin/idle-proxy-service.sh stop || true
	@SOSHO_WEB_PORT=13000 ./run.sh stop || true
	@SOSHO_WEB_PORT=3000 ./run.sh stop || true
	@./bin/workflow-worker-service.sh stop
	@./bin/atlas-service.sh stop
	$(RUN) $(COMPOSE) --profile music down

logs:
	@trap 'kill 0' INT TERM EXIT; \
	if [ -f "$$HOME/.config/systemd/user/sosho-workflow-worker.service" ] || [ -f /tmp/sosho-worker/worker.log ]; then ./bin/workflow-worker-service.sh logs & fi; \
	if [ -f "$$HOME/.config/systemd/user/sosho-atlas.service" ] || [ -f /tmp/sosho-atlas/atlas.log ]; then ./bin/atlas-service.sh logs & fi; \
	$(RUN) $(COMPOSE) --profile music logs -f $(S); \
	wait

memory-init:
	$(UV) python -m sosho_memory.cli init $(if $(P),--project $(P))

memory-preload:
	$(UV) python -m sosho_memory.cli preload-conceptnet --input $(INPUT) $(if $(P),--project $(P))

memory-audit:
	$(UV) python -m sosho_memory.cli audit $(if $(P),--project $(P)) $(if $(S),--session-id $(S)) $(if $(TX),--transaction-id $(TX))

memory-rollback:
	$(UV) python -m sosho_memory.cli rollback $(if $(P),--project $(P)) $(if $(S),--session-id $(S)) $(if $(TX),--transaction-id $(TX))

memory-health:
	$(UV) python -m sosho_memory.cli health $(if $(P),--project $(P))
