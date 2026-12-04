import subprocess
from pathlib import Path

from tests.conftest import ROOT

SCRIPT = ROOT / "bin" / "flow-worker-service.sh"
FIXTURE = """# full line comment
; semicolon comment
PLAIN=value
DQ="quoted value"
SQ='single quoted'
export EXP=exported
   INDENT=lead
INLINE=val # kept in value
MIXED="a'b"
TRAIL=val{pad}
QUOTED_TRAIL="q"{pad}
KEEP_SPACE=" in "
EMPTY=
EMPTY_QUOTED=""
LEAD=  x
NO_EQUALS
1BAD=skipped
""".format(pad="   ")
MATCHING_PAIRS = ('"', "'")


def reference_parse(text: str) -> dict[str, str]:
    result: dict[str, str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line[0] in "#;":
            continue
        key, separator, value = line.partition("=")
        key = key.strip()
        if not separator or not key.isidentifier():
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in MATCHING_PAIRS:
            value = value[1:-1]
        result[key] = value
    return result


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


def test_script_parse_matches_systemd_rules(tmp_path: Path) -> None:
    env_file = tmp_path / "fixture.env"
    env_file.write_text(FIXTURE)
    expected = reference_parse(FIXTURE)
    parsed = script_parse(env_file)
    assert expected["DQ"] == "quoted value"
    assert expected["INLINE"] == "val # kept in value"
    assert "EXP" not in expected
    assert {key: parsed.get(key) for key in expected} == expected
    assert "EXP" not in parsed
    assert "export EXP" not in parsed
