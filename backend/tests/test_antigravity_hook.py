import json
import os
import subprocess
import uuid
from collections.abc import Mapping
from pathlib import Path
from typing import cast

from backend.tests.conftest import ROOT

HOOK = ROOT / "bin" / "agent-hook-antigravity.sh"
EMPTY: dict[str, object] = {"injectSteps": [], "terminationBehavior": ""}
BAD_CSS = ".zz-hook-probe:active { opacity: 0.5; }\n"
GOOD_CSS = ".zz-hook-probe { opacity: 0.5; }\n"


def call(mode: str, payload: Mapping[str, object], tmp: Path) -> dict[str, object]:
    result = subprocess.run(  # noqa: S603
        [str(HOOK), mode],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        timeout=120,
        env=os.environ | {"TMPDIR": str(tmp)},
        check=False,
    )
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_antigravity_post_and_turn_hooks_report_a_failed_check_once(tmp_path: Path) -> None:
    cid = f"journey-{uuid.uuid4().hex}"
    target = ROOT / "frontend" / "shell" / "styles" / f"zz-hook-probe-{uuid.uuid4().hex}.css"
    post = {
        "conversationId": cid,
        "toolCall": {"name": "write_to_file", "args": {"TargetFile": str(target)}},
    }
    turn = {"conversationId": cid}
    state = tmp_path / "sosho-antigravity" / cid
    try:
        target.write_text(BAD_CSS)
        assert call("post", post, tmp_path) == {}
        assert len(list(state.glob("*.fail"))) == 1

        first = call("turn", turn, tmp_path)
        assert first["terminationBehavior"] == "force_continue"
        steps = cast(list[dict[str, dict[str, object]]], first["injectSteps"])
        text = str(steps[0]["systemMessage"]["systemMessage"])
        assert text.startswith("A check failed after your edit. Fix it before you continue:")
        assert "do not add :active rules" in text

        assert call("turn", turn, tmp_path) == EMPTY

        target.write_text(GOOD_CSS)
        assert call("post", post, tmp_path) == {}
        assert list(state.glob("*.fail")) == []
        reminders = call("turn", turn, tmp_path)
        assert reminders["terminationBehavior"] == ""
        assert call("turn", turn, tmp_path) == EMPTY
    finally:
        target.unlink(missing_ok=True)
