from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.routes import atlas, workflow
from backend.routes.errors import install_error_handlers
from backend.routes.middleware import ApiPrefixMiddleware, BodyLimitMiddleware
from backend.routes.system import health, ui
from backend.runtime.context import AppContext
from backend.runtime.startup import launch, shutdown


def create_app(ctx: AppContext) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        del app
        await launch(ctx)
        try:
            yield
        finally:
            await shutdown(ctx)

    app = FastAPI(title="Sosho workflow", lifespan=lifespan)
    app.state.settings = ctx.settings
    app.add_middleware(BodyLimitMiddleware, max_bytes=ctx.settings.max_body_bytes)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=ctx.settings.origins(),
        allow_methods=["*"],
        allow_headers=["Authorization", "Content-Type", "Last-Event-ID"],
    )
    app.add_middleware(ApiPrefixMiddleware)
    install_error_handlers(app)
    app.include_router(health.router)
    app.include_router(atlas.router)
    app.include_router(workflow.router)
    ui.install_ui(app, ctx.settings)
    return app
