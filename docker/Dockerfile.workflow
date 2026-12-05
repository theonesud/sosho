FROM node:26.13.1-trixie-slim AS web
RUN npm install --global pnpm@12.26.0
WORKDIR /build/frontend
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml frontend/.npmrc ./
RUN pnpm install --frozen-lockfile
COPY frontend ./
COPY backend/packages/workflow/tests/golden ../backend/packages/workflow/tests/golden
RUN pnpm build

FROM python:3.13.18-slim-trixie

COPY --from=ghcr.io/astral-sh/uv:0.13.9 /uv /usr/local/bin/uv

RUN useradd --system --uid 10001 --home-dir /tmp workflow

WORKDIR /app
ENV UV_PYTHON_DOWNLOADS=never \
    UV_COMPILE_BYTECODE=1 \
    UV_PROJECT_ENVIRONMENT=/app/.venv \
    PYTHONUNBUFFERED=1 \
    HOME=/tmp \
    SOSHO_ENGINE_WEB_DIST=/web-dist \
    SOSHO_WORKFLOW_MODELS_FILE=/app/models.yaml \
    SOSHO_ENGINE_SKILLS_DIR=/app/.agents/skills \
    SOSHO_WORKFLOW_PROMPTS_DIR=/app/backend/packages/workflow/prompts

COPY backend/pyproject.toml backend/uv.lock ./backend/
RUN uv sync --frozen --no-dev --project backend
COPY backend ./backend
COPY --from=web /build/frontend/dist /web-dist
COPY .agents/skills /app/.agents/skills
COPY models.yaml /app/models.yaml

EXPOSE 3000
USER 10001:10001
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=10 \
    CMD ["/app/.venv/bin/python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:3000/health', timeout=2)"]
CMD ["/app/.venv/bin/python", "-m", "backend"]
