from collections.abc import Iterator
from pathlib import Path

import pytest
from api_support import make_client
from fastapi.testclient import TestClient


@pytest.fixture
def api(tmp_path: Path) -> Iterator[TestClient]:
    skills = tmp_path / "skills" / "demo"
    skills.mkdir(parents=True)
    (skills / "SKILL.md").write_text("---\nname: demo\ndescription: A demo\n  skill.\n---\nBody\n")
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>workflow ui</html>")
    (dist / "assets" / "app.js").write_text("console.log(1)")
    with make_client(tmp_path, tmp_path / "skills", dist) as client:
        yield client
