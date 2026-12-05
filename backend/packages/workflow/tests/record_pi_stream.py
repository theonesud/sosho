import subprocess
import tempfile
from pathlib import Path

from agent_fixtures import agent, write_skill

from backend.packages.workflow.host.agent.pi import build_argv, build_env
from backend.packages.workflow.host.settings import HostSettings

GOLDEN = Path(__file__).parent / "golden" / "pi_stream.jsonl"
SYSTEM = "Use the bash tool to run ls, then read the web-research skill, then answer with one word."
PROMPT = "Say hello."


def record() -> bytes:
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        write_skill(root, "web-research")
        settings = HostSettings(runs_dir=root / "runs", skills_dir=root)
        node = agent("local-uncensored", [], skills=["web-research"], tools=["bash"])
        argv = build_argv(settings, node, SYSTEM, PROMPT)
        done = subprocess.run(  # noqa: S603
            argv,
            env=build_env(settings, node, None),
            cwd=root,
            capture_output=True,
            check=True,
            timeout=600,
        )
        return done.stdout


if __name__ == "__main__":
    GOLDEN.write_bytes(record())
