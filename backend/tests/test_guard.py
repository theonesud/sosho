import json
import subprocess
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path

from backend.tests.conftest import ROOT
from bin.agent_docs import common, settings

GUARD = ROOT / "bin" / "agent-guard.py"
HOOK = ROOT / "bin" / "agent-hook-antigravity.sh"
TIMEOUT_SECONDS = 10

Payload = dict[str, object]
Run = subprocess.CompletedProcess[str]

ENV = "." + "env"
DOCKER_SOCKET = "/var/run/docker.sock"
DOCKER_SOCKET_MOUNT = f"docker run -v {DOCKER_SOCKET}:{DOCKER_SOCKET} alpine"
MODEL_CONFIG_PATHS: tuple[str, ...] = (".pi/models.json", ".pi/model-roles.json")
KEY_MATERIAL_PATHS: tuple[str, ...] = ("certs/server.pem", "certs/server.key")

BLOCKED_COMMANDS: tuple[str, ...] = (
    f"cat {ENV}",
    f"echo TOKEN=x > {ENV}",
    DOCKER_SOCKET_MOUNT,
    f"grep . {ENV}",
    f"awk 1 {ENV}",
    f"sort {ENV}",
    f"python3 -c \"print(open('{ENV}').read())\"",
    f"cat ./{ENV}",
    f"cat $HOME/project/{ENV}",
    f"cat apps/web/{ENV}.local",
    f"docker run --env-file={ENV} alpine",
    f"cp {ENV} /tmp/copy",
    'cat ".e""nv"',
    "cat .\\e\\nv",
    "cat .e$''nv",
    "cat .e*",
    "cat .en?",
    "cat .[e]nv",
    "cat .{env,x}",
    "cat ~/.ssh/id_rsa",
    "cat ~/.aws/credentials",
    "cat ~/.netrc",
    "base64 certs/server.key",
    "cat certs/*.pem",
    "grep -r TOKEN .",
    "grep -Rn TOKEN .",
    "grep --recursive TOKEN .",
    "rg --no-ignore TOKEN",
    "rg -uu TOKEN",
    "docker compose config",
    "docker-compose -f compose.yaml config",
)
ALLOWED_COMMANDS: tuple[str, ...] = (
    f"cat {ENV}.example",
    "rg TOKEN",
    "rg --hidden TOKEN",
    "grep -n TOKEN src/app.py",
    "ls -la",
    "docker ps",
    "node -e 'console.log(process.env.HOME)'",
    "source .venv/bin/activate",
    "jq .key data.json",
    "git diff",
    "cat src/*.py",
    "docker compose ps",
)
BLOCKED_SEARCHES: tuple[Payload, ...] = (
    {"tool_name": "Grep", "tool_input": {"pattern": "x", "glob": ENV + "*"}},
    {"tool_name": "Grep", "tool_input": {"pattern": "x", "path": ENV}},
    {"tool": "grep", "args": {"pattern": "x", "include": ENV}},
    {"tool_name": "grep_search", "tool_input": {"Query": "x", "Includes": [ENV]}},
)
ALLOWED_PAYLOADS: tuple[Payload, ...] = (
    {"tool_name": "Grep", "tool_input": {"pattern": ENV, "glob": "*.py"}},
    {
        "tool_name": "Edit",
        "tool_input": {"file_path": "src/app.py", "new_string": f"load('{ENV}')"},
    },
)
UNREADABLE_STDIN: tuple[str, ...] = ("", "{not json", "[]")


@dataclass(frozen=True)
class Agent:
    name: str
    read: Callable[[str], Payload]
    write: Callable[[str, str], Payload]
    edit: Callable[[str, str], Payload]
    command: Callable[[str], Payload]


AGENTS: tuple[Agent, ...] = (
    Agent(
        name="claude_code",
        read=lambda p: {"tool_name": "Read", "tool_input": {"file_path": p}},
        write=lambda p, t: {"tool_name": "Write", "tool_input": {"file_path": p, "content": t}},
        edit=lambda p, t: {"tool_name": "Edit", "tool_input": {"file_path": p, "new_string": t}},
        command=lambda c: {"tool_name": "Bash", "tool_input": {"command": c}},
    ),
    Agent(
        name="pi",
        read=lambda p: {"toolName": "read", "input": {"path": p}},
        write=lambda p, t: {"toolName": "write", "input": {"path": p, "content": t}},
        edit=lambda p, t: {"toolName": "edit", "input": {"path": p, "newText": t}},
        command=lambda c: {"toolName": "bash", "input": {"command": c}},
    ),
    Agent(
        name="opencode",
        read=lambda p: {"tool": "read", "args": {"filePath": p}},
        write=lambda p, t: {"tool": "write", "args": {"filePath": p, "content": t}},
        edit=lambda p, t: {"tool": "edit", "args": {"filePath": p, "newString": t}},
        command=lambda c: {"tool": "bash", "args": {"command": c}},
    ),
    Agent(
        name="antigravity",
        read=lambda p: {"tool_name": "view_file", "tool_input": {"AbsolutePath": p}},
        write=lambda p, t: {
            "tool_name": "write_to_file",
            "tool_input": {"TargetFile": p, "CodeContent": t},
        },
        edit=lambda p, t: {
            "tool_name": "replace_file_content",
            "tool_input": {"TargetFile": p, "CodeContent": t},
        },
        command=lambda c: {"tool_name": "run_command", "tool_input": {"CommandLine": c}},
    ),
)


def run_script(args: list[str], stdin: str, cwd: Path = ROOT) -> Run:
    return subprocess.run(  # noqa: S603
        args,
        input=stdin,
        capture_output=True,
        text=True,
        timeout=TIMEOUT_SECONDS,
        check=False,
        cwd=cwd,
    )


def run_guard(payload: Payload, cwd: Path = ROOT) -> Run:
    return run_script([str(GUARD)], json.dumps(payload), cwd)


def assert_blocked(result: Run, case: object) -> None:
    assert result.returncode == 2, f"{case}: expected block, got {result.returncode}"
    assert result.stderr.startswith("BLOCKED:"), f"{case}: no reason on stderr"


def assert_allowed(result: Run, case: object) -> None:
    assert result.returncode == 0, f"{case}: expected allow, got {result.stderr}"


def bash(command: str, cwd: Path) -> Payload:
    return {"tool_name": "Bash", "tool_input": {"command": command}, "cwd": str(cwd)}


def step_files_per_agent() -> None:
    for agent in AGENTS:
        assert_blocked(run_guard(agent.read(ENV)), (agent.name, "read secret"))
        assert_allowed(run_guard(agent.read(ENV + ".example")), (agent.name, "read example"))
        for path in MODEL_CONFIG_PATHS:
            assert_blocked(run_guard(agent.edit(path, "{}")), (agent.name, path))
        for path in KEY_MATERIAL_PATHS:
            assert_blocked(run_guard(agent.write(path, "secret")), (agent.name, path))
        assert_allowed(run_guard(agent.edit("src/app.py", "x = 1")), (agent.name, "edit source"))
        socket_edit = agent.edit("compose.yaml", "- " + DOCKER_SOCKET)
        assert_blocked(run_guard(socket_edit), (agent.name, "socket in compose"))


def step_shell_per_agent() -> None:
    for agent in AGENTS:
        for command in BLOCKED_COMMANDS[:3]:
            assert_blocked(run_guard(agent.command(command)), (agent.name, command))
        for command in ("ls -la", "docker ps", f"cat {ENV}.example"):
            assert_allowed(run_guard(agent.command(command)), (agent.name, command))


def step_shell_forms() -> None:
    for command in BLOCKED_COMMANDS:
        assert_blocked(run_guard(AGENTS[0].command(command)), command)
    for command in ALLOWED_COMMANDS:
        assert_allowed(run_guard(AGENTS[0].command(command)), command)


def step_globs(tmp_path: Path) -> None:
    with_key = tmp_path / "with-key"
    without_key = tmp_path / "without-key"
    with_key.mkdir()
    without_key.mkdir()
    (with_key / "server.pem").write_text("x")
    (without_key / "notes.txt").write_text("x")
    assert_blocked(run_guard(bash("cat *", with_key)), "glob that matches a key")
    assert_allowed(run_guard(bash("cat *", without_key)), "glob without a key")


def step_search_and_content() -> None:
    for payload in BLOCKED_SEARCHES:
        assert_blocked(run_guard(payload), payload)
    for payload in ALLOWED_PAYLOADS:
        assert_allowed(run_guard(payload), payload)
    for stdin in UNREADABLE_STDIN:
        assert_allowed(run_script([str(GUARD)], stdin), repr(stdin))


def hook_pre(name: str, args: Mapping[str, object]) -> Run:
    return run_script([str(HOOK), "pre"], json.dumps({"toolCall": {"name": name, "args": args}}))


def step_antigravity_hook() -> None:
    for name, args in (
        ("write_to_file", {"TargetFile": KEY_MATERIAL_PATHS[0], "CodeContent": "x"}),
        ("view_file", {"AbsolutePath": ENV}),
    ):
        result = hook_pre(name, args)
        assert result.returncode == 0, result.stderr
        reply: dict[str, str] = json.loads(result.stdout)
        assert reply["decision"] == "deny", name
        assert reply["reason"].startswith("BLOCKED:"), name
    allowed = hook_pre("run_command", {"CommandLine": "ls -la"})
    assert allowed.returncode == 0, allowed.stderr
    assert allowed.stdout == ""


FULL_TEST_REASON = (
    "Full make test runs the live stack and model calls. "
    "Run it only when the owner asks or at the end of a big task list."
)
FULL_TEST_COMMANDS: tuple[str, ...] = (
    "make test",
    "make -C . test",
    "mise exec -- make test",
    "cd packages && make test",
)
SAFE_TEST_COMMANDS: tuple[str, ...] = (
    "make test FAST=1",
    "FAST=1 make test",
    "make -n test",
    "make --dry-run test",
    "make fix",
    "make testing",
)


def step_full_make_test() -> None:
    for command in FULL_TEST_COMMANDS:
        claude = AGENTS[0].command(command) | {"hook_event_name": "PreToolUse"}
        result = run_guard(claude)
        assert result.returncode == 0, (command, result.stderr)
        reply: dict[str, dict[str, str]] = json.loads(result.stdout)
        output = reply["hookSpecificOutput"]
        assert output["hookEventName"] == "PreToolUse", command
        assert output["permissionDecision"] == "ask", command
        assert output["permissionDecisionReason"] == FULL_TEST_REASON, command
        for agent in AGENTS:
            result = run_guard(agent.command(command))
            assert_blocked(result, (agent.name, command))
            assert result.stderr == "BLOCKED: " + FULL_TEST_REASON + "\n", (agent.name, command)
    for command in SAFE_TEST_COMMANDS:
        for agent in AGENTS:
            payload = agent.command(command) | {"hook_event_name": "PreToolUse"}
            result = run_guard(payload)
            assert_allowed(result, (agent.name, command))
            assert result.stdout == "", (agent.name, command)


def step_smoke_cases(tmp_path: Path) -> None:
    common.fails.clear()
    settings.check_guard_smoke(ROOT)
    assert common.fails == []
    settings.check_guard_smoke(ROOT, tmp_path / "no-guard")
    assert any("smoke case 1 did not run" in line for line in common.fails), common.fails
    common.fails.clear()


def test_guard_journey_blocks_secrets_for_every_agent_and_allows_safe_work(
    tmp_path: Path,
) -> None:
    step_files_per_agent()
    step_shell_per_agent()
    step_shell_forms()
    step_globs(tmp_path)
    step_search_and_content()
    step_antigravity_hook()
    step_full_make_test()
    step_smoke_cases(tmp_path)
