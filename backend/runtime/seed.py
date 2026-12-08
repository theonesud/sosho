import json
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError

from backend.common.paths import WORKFLOW_PACKAGE_DIR
from backend.packages.workflow.domain.upgrade import upgrade

SEED_DIR = WORKFLOW_PACKAGE_DIR / "workflows"
DEFAULT_URL = "http://127.0.0.1:3000"
TIMEOUT = 30.0
NOT_FOUND = 404


class SeedFile(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_version: Literal[5] = Field(alias="schema")
    id: str
    name: str
    description: str = ""
    nodes: list[JsonValue]
    wires: list[JsonValue]

    def draft(self) -> JsonValue:
        return upgrade(
            {"schema": self.schema_version, "id": self.id, "nodes": self.nodes, "wires": self.wires}
        )


@dataclass
class SeedResult:
    created: list[str] = field(default_factory=list[str])
    kept: list[str] = field(default_factory=list[str])


class SeedError(Exception):
    pass


def load_seed_files(folder: Path = SEED_DIR) -> list[SeedFile]:
    found: list[SeedFile] = []
    for path in sorted(folder.glob("*.json")):
        try:
            seed = SeedFile.model_validate(json.loads(path.read_text(encoding="utf-8")))
        except (ValueError, ValidationError) as error:
            raise SeedError(f"{path.name}: {error}") from error
        if seed.id != path.stem:
            raise SeedError(f"{path.name}: the id {seed.id} differs from the file name.")
        found.append(seed)
    return found


def _add_version(client: httpx.Client, seed: SeedFile) -> None:
    body = {"workflow": seed.draft(), "base_version": 0}
    response = client.post(f"/api/workflow/workflows/{seed.id}/versions", json=body)
    response.raise_for_status()


def seed_workflows(client: httpx.Client, folder: Path = SEED_DIR) -> SeedResult:
    result = SeedResult()
    for seed in load_seed_files(folder):
        found = client.get(f"/api/workflow/workflows/{seed.id}")
        if found.status_code == NOT_FOUND:
            body = {
                "id": seed.id,
                "name": seed.name,
                "description": seed.description,
                "workflow": seed.draft(),
            }
            client.post("/api/workflow/workflows", json=body).raise_for_status()
            result.created.append(seed.id)
            continue
        found.raise_for_status()
        if found.json()["latest_version"] is not None:
            result.kept.append(seed.id)
            continue
        _add_version(client, seed)
        result.created.append(seed.id)
    return result


def main() -> int:
    token = os.environ.get("SOSHO_ENGINE_API_TOKEN", "")
    if not token:
        sys.stderr.write("seed: SOSHO_ENGINE_API_TOKEN is not set.\n")
        return 1
    url = os.environ.get("SOSHO_ENGINE_URL", DEFAULT_URL)
    headers = {"Authorization": f"Bearer {token}"}
    with httpx.Client(base_url=url, headers=headers, timeout=TIMEOUT) as client:
        result = seed_workflows(client)
    sys.stdout.write(f"seed: created {len(result.created)}, kept {len(result.kept)}\n")
    return 0
