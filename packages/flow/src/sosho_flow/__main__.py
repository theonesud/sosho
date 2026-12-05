import logging
import sys

import uvicorn

from sosho_flow import service
from sosho_flow.api.app import create_app
from sosho_flow.config import Settings
from sosho_flow.seed import main as run_seed
from sosho_flow.worker import main as run_worker

USAGE = "usage: python -m sosho_flow [serve|worker|seed]"


def serve() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    settings = Settings()
    logging.getLogger(__name__).info(
        "flow starting executor=%s app_version=%s", settings.executor_id, settings.app_version
    )
    uvicorn.run(
        create_app(service.build(settings)),
        host=settings.host,
        port=settings.port,
        log_level="info",
    )


def main(argv: list[str]) -> int:
    command = argv[0] if argv else "serve"
    if command == "worker":
        run_worker()
        return 0
    if command == "seed":
        return run_seed()
    if command != "serve":
        sys.stderr.write(USAGE + "\n")
        return 2
    serve()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
