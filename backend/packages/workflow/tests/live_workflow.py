from collections.abc import Generator
from contextlib import contextmanager

import httpx
import live_rows
from api_support import dump, parse_events
from live_support import RUN_SECONDS, api_client, new_prefix
from pydantic import JsonValue

from backend.database.workflow.records import EventRecord, RunDetail
from backend.packages.workflow.domain.nodes import Workflow
from backend.packages.workflow.engine.paths import remove_run_folders, run_folder
from backend.packages.workflow.host.settings import HostSettings


class Live:
    def __init__(self, client: httpx.Client, prefix: str) -> None:
        self.client = client
        self.prefix = prefix
        self.workflows: list[str] = []
        self.run_ids: list[str] = []
        self.cleaned = False

    def name(self, label: str) -> str:
        return f"{self.prefix}_{label}"

    def save(self, workflow: Workflow) -> None:
        body = {"id": workflow.id, "name": workflow.id}
        assert self.client.post("/api/workflow/workflows", json=body).status_code == 201
        self.workflows.append(workflow.id)
        saved = self.client.post(
            f"/api/workflow/workflows/{workflow.id}/versions",
            json={"workflow": dump(workflow), "base_version": 0},
        )
        assert saved.status_code == 201, saved.text
        assert saved.json()["version"] == 1

    def start(self, workflow_id: str, inputs: dict[str, JsonValue]) -> str:
        started = self.client.post(
            f"/api/workflow/workflows/{workflow_id}/runs", json={"inputs": inputs}
        )
        assert started.status_code == 202, started.text
        run_id = str(started.json()["run_id"])
        self.run_ids.append(run_id)
        return run_id

    def delete(self, workflow_id: str) -> None:
        assert self.client.delete(f"/api/workflow/workflows/{workflow_id}").status_code == 204
        assert self.client.get(f"/api/workflow/workflows/{workflow_id}").status_code == 404
        self.workflows.remove(workflow_id)

    def events(self, run_id: str, last: int = 0, seconds: int = RUN_SECONDS) -> list[EventRecord]:
        headers = {"Last-Event-ID": str(last)} if last else {}
        with self.client.stream(
            "GET", f"/api/workflow/runs/{run_id}/events", headers=headers, timeout=seconds
        ) as response:
            assert response.status_code == 200
            return parse_events("".join(response.iter_text()))

    def detail(self, run_id: str) -> RunDetail:
        return RunDetail.model_validate(self.client.get(f"/api/workflow/runs/{run_id}").json())

    def wait(self, run_id: str, seconds: int = RUN_SECONDS) -> RunDetail:
        self.events(run_id, seconds=seconds)
        return self.detail(run_id)

    def run(
        self, workflow: Workflow, inputs: dict[str, JsonValue], seconds: int = RUN_SECONDS
    ) -> RunDetail:
        self.save(workflow)
        return self.wait(self.start(workflow.id, inputs), seconds)

    def cleanup(self) -> None:
        self.cleaned = True
        runs = live_rows.runs_of(self.prefix)
        run_ids = sorted({run_id for run_id, _, _ in runs} | set(self.run_ids))
        for run_id, status, parent in runs:
            if status == "running" and parent is None:
                self.client.post(f"/api/workflow/runs/{run_id}/cancel")
        for workflow_id in list(self.workflows):
            self.delete(workflow_id)
        remove_run_folders(HostSettings().runs_dir, run_ids)
        for run_id in run_ids:
            assert not run_folder(HostSettings().runs_dir, run_id).exists()
        assert live_rows.rows_left(self.prefix, run_ids) == {}


@contextmanager
def live_session() -> Generator[Live]:
    with api_client() as client:
        live = Live(client, new_prefix())
        try:
            yield live
        finally:
            if not live.cleaned:
                live.cleanup()
