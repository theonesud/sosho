import logging
import sys

import uvicorn

from backend.runtime import context
from backend.runtime.api import create_app
from backend.runtime.seed import main as run_seed
from backend.runtime.settings import Settings

USAGE = "usage: python -m backend [serve|worker|seed|atlas]"


def serve() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    settings = Settings()
    logging.getLogger(__name__).info(
        "workflow starting executor=%s app_version=%s", settings.executor_id, settings.app_version
    )
    uvicorn.run(
        create_app(context.build(settings)),
        host=settings.host,
        port=settings.port,
        log_level="info",
    )


def main(argv: list[str]) -> int:
    command = argv[0] if argv else "serve"
    if command == "worker":
        from backend.runtime.worker import main as run_worker  # noqa: PLC0415

        run_worker()
        return 0
    if command == "atlas":
        from backend.runtime.atlas_host import serve as serve_atlas  # noqa: PLC0415

        serve_atlas()
        return 0
    if command == "seed":
        return run_seed()
    if command != "serve":
        sys.stderr.write(USAGE + "\n")
        return 2
    serve()
    return 0
