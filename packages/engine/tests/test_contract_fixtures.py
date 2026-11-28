import json
import os
import types
from pathlib import Path
from typing import Union, get_args, get_origin

from contract_samples import response_samples
from fastapi.routing import APIRoute
from pydantic import BaseModel, JsonValue
from sosho_engine.api import routes

FIXTURES = Path(__file__).parents[2] / "web" / "src" / "api" / "fixtures"
REGENERATE = "SOSHO_WRITE_FIXTURES"
ROUTERS = (
    routes.workflows_router,
    routes.runs_router,
    routes.triggers_router,
    routes.webhook_router,
)


def _classes(annotation: object) -> set[type[BaseModel]]:
    origin = get_origin(annotation)
    if origin in (list, Union, types.UnionType):
        found: set[type[BaseModel]] = set()
        for part in get_args(annotation):
            found |= _classes(part)
        return found
    if isinstance(annotation, type) and issubclass(annotation, BaseModel):
        return {annotation}
    return set()


def _render(model: BaseModel) -> str:
    return json.dumps(model.model_dump(mode="json"), indent=2, ensure_ascii=False) + "\n"


def _committed() -> dict[str, JsonValue]:
    return {path.stem: json.loads(path.read_text()) for path in sorted(FIXTURES.glob("*.json"))}


def test_every_response_model_has_a_fixture_sample() -> None:
    sampled = {type(sample) for sample in response_samples().values()}
    returned: set[type[BaseModel]] = set()
    for router in ROUTERS:
        for route in router.routes:
            if isinstance(route, APIRoute):
                returned |= _classes(route.response_model)
    assert {model.__name__ for model in returned - sampled} == set()


def test_committed_fixtures_match_the_response_models() -> None:
    samples = response_samples()
    if os.environ.get(REGENERATE):
        FIXTURES.mkdir(parents=True, exist_ok=True)
        for stale in FIXTURES.glob("*.json"):
            stale.unlink()
        for name, sample in samples.items():
            (FIXTURES / f"{name}.json").write_text(_render(sample))
    expected = {name: json.loads(_render(sample)) for name, sample in samples.items()}
    assert _committed() == expected, f"run with {REGENERATE}=1 to regenerate {FIXTURES}"
