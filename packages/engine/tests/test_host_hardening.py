import asyncio
import os
import threading
import time
from pathlib import Path

import pytest
from sosho_engine.errors import NodeFailedError
from sosho_engine.execution.scheduler import NodeJob
from sosho_engine.host import pi
from sosho_engine.host.pi import (
    ENV_ALLOWLIST,
    PiOutputError,
    PiRun,
    PiTrace,
    build_env,
    remove_run_workdirs,
    run_pi,
    workdir_for,
)
from sosho_engine.settings import Settings
from sosho_engine.spec.kinds import AgentNode

TOKEN = "fake-engine-token-0123456789"  # noqa: S105


def _job() -> NodeJob:
    node = AgentNode(id="n", kind="agent", role="main", prompt="p")
    return NodeJob(run_id="run-1", node=node, data={}, llm_left=5)


def test_pi_env_is_an_allowlist_that_never_carries_engine_secrets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    secrets = {
        "SOSHO_ENGINE_API_TOKEN": TOKEN,
        "SOSHO_ENGINE_DB_URL": "postgresql://u:p@h/db",
        "SOSHO_PG_PASSWORD": "pw",
        "SOSHO_POSTGRES_PORT": "5432",
        "DATABASE_URL": "postgresql://u:p@h/db",
        "UNRELATED_SECRET": "x",
    }
    for name, value in secrets.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("PI_MODE", "raw")
    monkeypatch.setenv("LITELLM_MASTER_KEY", "litellm-key")
    env = build_env(Settings.model_validate({"api_token": TOKEN}), _job())
    assert not set(secrets) & set(env)
    assert TOKEN not in env.values()
    assert env["PI_MODE"] == "raw"
    assert env["LITELLM_MASTER_KEY"] == "litellm-key"
    assert "PATH" in env
    assert "PATH" in ENV_ALLOWLIST


def test_a_malformed_closing_event_fails_and_other_bad_events_are_counted() -> None:
    trace = PiTrace()
    assert trace.feed(b'{"type":"turn_end","messages":"bad"}\n') is None
    assert trace.dropped == 1
    for kind in ("agent_end", "message_end"):
        with pytest.raises(PiOutputError, match=kind):
            trace.feed(f'{{"type":"{kind}","messages":"bad","message":"bad"}}\n'.encode())


def test_workdir_is_keyed_by_run_node_iteration_and_attempt(tmp_path: Path) -> None:
    paths = {
        workdir_for(tmp_path, "r", "n", iteration, attempt)
        for iteration in (0, 1)
        for attempt in (1, 2)
    }
    assert len(paths) == 4
    assert all(path.is_relative_to(tmp_path.resolve() / "r" / "n") for path in paths)


def test_remove_run_workdirs_deletes_every_node_and_attempt(tmp_path: Path) -> None:
    for run in ("r1", "r2", "keep"):
        workdir_for(tmp_path, run, "n", 0, 1).mkdir(parents=True)
    remove_run_workdirs(tmp_path, ["r1", "r2", "missing"])
    assert sorted(path.name for path in tmp_path.iterdir()) == ["keep"]


def _request(script: str, cwd: Path, timeout: float) -> PiRun:
    async def cancelled() -> bool:
        return False

    return PiRun(
        argv=["sh", "-c", script],
        env={"PATH": os.environ["PATH"]},
        cwd=cwd,
        timeout_seconds=timeout,
        max_turns=1,
        stdout_cap_bytes=10_000,
        line_cap_bytes=10_000,
        poll_seconds=0.05,
        cancelled=cancelled,
    )


def test_the_process_group_dies_when_the_leader_exits_first(tmp_path: Path) -> None:
    pid_file = tmp_path / "pid"
    script = f"sleep 60 & echo $! > {pid_file}; exit 0"
    asyncio.run(run_pi(_request(script, tmp_path, 5)))
    child = int(pid_file.read_text())
    for _ in range(40):
        try:
            os.kill(child, 0)
        except ProcessLookupError:
            return
        time.sleep(0.05)
    os.kill(child, 9)
    pytest.fail("the child of the pi process group is still alive")


def test_a_leader_that_exits_after_agent_end_does_not_wait_for_its_children(
    tmp_path: Path,
) -> None:
    script = """(sleep 8) & echo '{"type":"agent_end","messages":[]}'; exit 0"""
    started = time.monotonic()
    trace = asyncio.run(run_pi(_request(script, tmp_path, 3)))
    assert time.monotonic() - started < 2.5
    assert trace.ended


def test_pi_file_work_runs_off_the_event_loop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: dict[str, bool] = {}

    def off_loop() -> bool:
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return True
        return False

    real_tail = pi.stderr_tail
    real_prepare = pi.prepare_workdir

    def tail(path: Path) -> str:
        seen["tail"] = off_loop()
        return real_tail(path)

    def prepare(path: Path, skills_dir: Path, skills: list[str]) -> Path:
        seen["prepare"] = off_loop()
        return real_prepare(path, skills_dir, skills)

    monkeypatch.setattr(pi, "stderr_tail", tail)
    monkeypatch.setattr(pi, "prepare_workdir", prepare)
    with pytest.raises(NodeFailedError):
        asyncio.run(run_pi(_request("echo oops >&2; exit 3", tmp_path, 5)))
    asyncio.run(pi.prepare_in_thread(tmp_path / "w", tmp_path / "skills", []))
    assert seen == {"tail": True, "prepare": True}
    assert threading.current_thread() is threading.main_thread()
