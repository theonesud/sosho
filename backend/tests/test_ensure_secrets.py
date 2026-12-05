import re
import subprocess
from pathlib import Path

from backend.tests.conftest import ROOT

SCRIPT = ROOT / "bin" / "ensure-secrets.sh"
KEYS = ("LITELLM_MASTER_KEY", "SOSHO_ENGINE_API_TOKEN")


def run_script(target: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        [str(SCRIPT), str(target)], capture_output=True, text=True, timeout=10, check=True
    )


def values(target: Path) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {key: [] for key in KEYS}
    for line in target.read_text().splitlines():
        key, _, value = line.partition("=")
        if key in found:
            found[key].append(value)
    return found


def test_bootstrap_secrets_journey(tmp_path: Path) -> None:
    created = tmp_path / "created.env"
    first = run_script(created)
    assert created.stat().st_mode & 0o077 == 0
    for key_values in values(created).values():
        assert len(key_values) == 1
        assert re.fullmatch(r"[0-9a-f]{64}", key_values[0])
        assert key_values[0] not in first.stdout + first.stderr
    before = created.read_text()
    assert run_script(created).stdout == ""
    assert created.read_text() == before

    partial = tmp_path / "partial.env"
    partial.write_text("OTHER=1\nSOSHO_ENGINE_API_TOKEN=keep-me\nLITELLM_MASTER_KEY=  # note\n")
    run_script(partial)
    filled = values(partial)
    assert filled["SOSHO_ENGINE_API_TOKEN"] == ["keep-me"]
    assert len(filled["LITELLM_MASTER_KEY"]) == 1
    assert filled["LITELLM_MASTER_KEY"][0] != ""
    assert "OTHER=1" in partial.read_text()
