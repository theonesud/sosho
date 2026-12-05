import sys
from pathlib import Path

from api_scenarios import SCENARIOS
from api_support import make_client


def main(name: str, folder: Path) -> None:
    skills = folder / "skills" / "demo"
    skills.mkdir(parents=True)
    (skills / "SKILL.md").write_text("---\nname: demo\ndescription: A demo\n  skill.\n---\nBody\n")
    with make_client(folder, folder / "skills") as client:
        SCENARIOS[name](client)


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]))
