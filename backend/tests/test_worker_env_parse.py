import subprocess
from pathlib import Path

from backend.tests.conftest import ROOT

SCRIPT = ROOT / "bin" / "workflow-worker-service.sh"
PAD = "   "
FIXTURE = f"""# full line comment
; semicolon comment
PLAIN=value
DQ="quoted value"
SQ='single quoted'
export EXP=exported
   INDENT=lead
INLINE=val # kept in value
MIXED="a'b"
TRAIL=val{PAD}
QUOTED_TRAIL="q"{PAD}
KEEP_SPACE=" in "
EMPTY=
EMPTY_QUOTED=""
LEAD=  x
NO_EQUALS
1BAD=skipped
"""
EXPECTED = {
    "PLAIN": "value",
    "DQ": "quoted value",
    "SQ": "single quoted",
    "INDENT": "lead",
    "INLINE": "val # kept in value",
    "MIXED": "a'b",
    "TRAIL": "val",
    "QUOTED_TRAIL": "q",
    "KEEP_SPACE": " in ",
    "EMPTY": "",
    "EMPTY_QUOTED": "",
    "LEAD": "x",
}
REJECTED = ("EXP", "export EXP", "NO_EQUALS", "1BAD")


def script_parse(env_file: Path) -> dict[str, str]:
    command = f'source "{SCRIPT}"; load_secrets; env -0'
    completed = subprocess.run(  # noqa: S603
        [
            "/usr/bin/env",
            "-i",
            "HOME=/nonexistent",
            f"SOSHO_SECRETS_FILE={env_file}",
            "bash",
            "-c",
            command,
        ],
        capture_output=True,
        text=True,
        timeout=10,
        check=True,
    )
    pairs = (item.partition("=") for item in completed.stdout.split("\0") if item)
    return {key: value for key, _, value in pairs}


def test_worker_env_parse_journey(tmp_path: Path) -> None:
    env_file = tmp_path / "fixture.env"
    env_file.write_text(FIXTURE)
    parsed = script_parse(env_file)
    assert {key: parsed.get(key) for key in EXPECTED} == EXPECTED
    for name in REJECTED:
        assert name not in parsed
