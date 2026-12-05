from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import backend.tests.runtime_steps as runtime
import backend.tests.shell_steps as shell
from backend.tests.shell_support import make_client


@pytest.fixture
def api(tmp_path: Path) -> Iterator[TestClient]:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>workflow ui</html>")
    (dist / "assets" / "app.js").write_text("console.log(1)")
    with make_client(tmp_path, dist) as client:
        yield client


def test_shell_journey(api: TestClient) -> None:
    local = shell.ui_routes_and_a_reload_serve_the_page_and_set_the_session(api)
    shell.api_routes_need_a_session_or_token(api, local)
    shell.session_cookie_cannot_write_without_an_allowed_origin(local)
    shell.delete_created_workflow(local)
    shell.untrusted_client_gets_no_session_cookie(api)
    shell.error_envelope_and_body_limit_use_one_shape(api)
    shell.settings_read_the_engine_names_and_ignore_the_workflow_names()


def test_runtime_journey() -> None:
    runtime.step_both_processes_use_the_package_version()
    runtime.step_version_problem_names_both_versions()
    runtime.step_worker_does_not_register_or_listen_to_the_schedule_tick()
    runtime.step_api_process_does_not_import_the_host_package()
