import re
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from sosho_flow.host_settings import HostSettings
from sosho_flow.run_folder import inside

DATABASE = "sosho_flow"
SERVICE_LABEL = "label=com.docker.compose.service=postgres"
WORKFLOW_PREFIXES = (
    "agent_",
    "caps_",
    "code_",
    "human_",
    "inner_",
    "outer_",
    "live_",
    "pw_",
    "pw9_",
    "pw10_",
    "pw13_",
    "schedchk_",
    "e2e_",
)
LIBRARY_PREFIXES = ("avg_",)
SAFE_ID = re.compile(r"^[A-Za-z0-9_]+$")
SAFE_RUN_ID = re.compile(r"^[0-9a-f]{32}$")
SELECT_WORKFLOWS = "select id from flow_workflows"
SELECT_LIBRARY = "select distinct item_id from flow_library"


@dataclass(frozen=True)
class Snapshot:
    workflows: frozenset[str]
    library: frozenset[str]


def _docker(*args: str, stdin: str | None = None) -> subprocess.CompletedProcess[str] | None:
    docker = shutil.which("docker")
    if docker is None:
        return None
    result = subprocess.run(  # noqa: S603
        [docker, *args], input=stdin, capture_output=True, text=True, check=False, timeout=60
    )
    return result if result.returncode == 0 else None


def _container() -> str | None:
    found = _docker("ps", "-q", "--filter", SERVICE_LABEL)
    if found is None:
        return None
    names = found.stdout.split()
    return names[0] if names else None


def _query(container: str, sql: str, *, stdin: str | None = None) -> list[str] | None:
    command = ["exec", "-i", container, "psql", "-U", "postgres", "-d", DATABASE, "-At"]
    command += ["-v", "ON_ERROR_STOP=1"]
    result = _docker(*command, *([] if stdin is not None else ["-c", sql]), stdin=stdin)
    return None if result is None else result.stdout.splitlines()


def snapshot() -> Snapshot | None:
    container = _container()
    if container is None:
        return None
    workflows = _query(container, SELECT_WORKFLOWS)
    library = _query(container, SELECT_LIBRARY)
    if workflows is None or library is None:
        return None
    return Snapshot(frozenset(workflows), frozenset(library))


def _literals(ids: list[str]) -> str:
    return ", ".join(f"'{item}'" for item in ids)


def _delete(table: str, where: str) -> str:
    return f"delete from {table} where {where};"  # noqa: S608


def doomed_runs_sql(workflows: list[str]) -> str:
    return (
        "with recursive r(id) as ("  # noqa: S608
        f" select id from flow_runs where workflow_id in ({_literals(workflows) or "''"})"
        " union select c.id from flow_runs c join r on c.parent_run_id = r.id)"
        " select id from r;"
    )


def remove_run_folders(runs_dir: Path, run_ids: list[str]) -> int:
    removed = 0
    for run_id in run_ids:
        if not SAFE_RUN_ID.match(run_id):
            continue
        for folder in (inside(runs_dir, run_id), inside(runs_dir, "logs", run_id)):
            if folder.is_dir() and not folder.is_symlink():
                shutil.rmtree(folder)
                removed += 1
    return removed


def delete_script(workflows: list[str], library: list[str]) -> str:
    workflow_list = _literals(workflows) or "''"
    library_list = _literals(library) or "''"
    doomed = "(select id from doomed_runs)"
    by_run = f"workflow_uuid in {doomed} or split_part(workflow_uuid, ':', 1) in {doomed}"
    dbos = ("operation_outputs", "workflow_input", "workflow_output", "external_objects")
    collect = (
        "create temp table doomed_runs on commit drop as with recursive r(id) as ("  # noqa: S608
        f" select id from flow_runs where workflow_id in ({workflow_list})"
        " union select c.id from flow_runs c join r on c.parent_run_id = r.id)"
        " select id from r;"
    )
    lines = [
        "begin;",
        collect,
        _delete("flow_events", f"run_id in {doomed}"),
        _delete("flow_human_requests", f"run_id in {doomed}"),
        _delete("flow_node_runs", f"run_id in {doomed}"),
        *[_delete(f"dbos.{table}", by_run) for table in dbos],
        _delete("dbos.workflow_status", by_run),
        _delete("flow_runs", f"id in {doomed}"),
        _delete("flow_versions", f"workflow_id in ({workflow_list})"),
        _delete("flow_workflows", f"id in ({workflow_list})"),
        _delete("flow_library", f"item_id in ({library_list})"),
        "commit;",
    ]
    return "\n".join(lines) + "\n"


def forget_new_test_rows(before: Snapshot) -> int:
    now = snapshot()
    if now is None:
        return 0
    workflows = sorted(
        item
        for item in now.workflows - before.workflows
        if item.startswith(WORKFLOW_PREFIXES) and SAFE_ID.match(item)
    )
    library = sorted(
        item
        for item in now.library - before.library
        if item.startswith(LIBRARY_PREFIXES) and SAFE_ID.match(item)
    )
    if not workflows and not library:
        return 0
    container = _container()
    if container is None:
        return 0
    run_ids = _query(container, doomed_runs_sql(workflows)) if workflows else []
    done = _query(container, "", stdin=delete_script(workflows, library))
    if done is not None and run_ids:
        remove_run_folders(HostSettings().runs_dir, run_ids)
    return len(workflows) + len(library)
