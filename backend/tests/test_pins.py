import re
import subprocess
import tomllib
from pathlib import Path

import yaml
from pydantic import BaseModel

from backend.tests.conftest import ROOT

EXACT_SEMVER = re.compile(r"^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$")
EXACT_PY = re.compile(r"^[A-Za-z0-9_.\-]+(\[[A-Za-z0-9_,\-]+\])?==[0-9][0-9A-Za-z.]*$")
EXACT_IMAGE_TAG = re.compile(r"(\d+\.\d+)|(-b\d+)|(-\d{8}-[0-9a-f]{7,})")
PI_PACKAGE_PREFIX = "@earendil-works/pi-"


class PackageJson(BaseModel):
    dependencies: dict[str, str] = {}
    devDependencies: dict[str, str] = {}  # noqa: N815
    optionalDependencies: dict[str, str] = {}  # noqa: N815


def tracked(pattern: str) -> list[Path]:
    out = subprocess.run(  # noqa: S603
        ["git", "ls-files", "-co", "--exclude-standard", pattern],  # noqa: S607
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return [ROOT / line for line in out.splitlines() if (ROOT / line).is_file()]


def image_is_pinned(image: str) -> bool:
    if "@sha256:" in image:
        return True
    name = image.rsplit("/", 1)[-1]
    if ":" not in name:
        return False
    tag = name.split(":", 1)[1]
    return tag != "latest" and EXACT_IMAGE_TAG.search(tag) is not None


def npm_version_ok(name: str, version: str) -> bool:
    if version.startswith("workspace:") or EXACT_SEMVER.match(version):
        return True
    return name.startswith(PI_PACKAGE_PREFIX) and version == "latest"


def unpinned_deps(deps: dict[str, str]) -> list[str]:
    return [f"{n}@{v}" for n, v in deps.items() if not npm_version_ok(n, v)]


def pyproject_specs(path: Path) -> list[str]:
    data = tomllib.loads(path.read_text())
    specs: list[str] = list(data.get("project", {}).get("dependencies", []))
    for group in data.get("dependency-groups", {}).values():
        specs.extend(spec for spec in group if isinstance(spec, str))
    specs.extend(data.get("build-system", {}).get("requires", []))
    return specs


def relative(path: Path) -> str:
    return str(path.relative_to(ROOT))


def step_policy_helper() -> None:
    assert unpinned_deps({"@earendil-works/pi-coding-agent": "latest"}) == []
    assert unpinned_deps({"example-package": "latest"}) == ["example-package@latest"]
    assert unpinned_deps({"@earendil-works/pi-coding-agent": "^1.6.0"}) == [
        "@earendil-works/pi-coding-agent@^1.6.0"
    ]


def step_dependency_files() -> None:
    bad: list[str] = []
    for path in tracked("*package.json"):
        data = PackageJson.model_validate_json(path.read_text())
        deps = data.dependencies | data.devDependencies | data.optionalDependencies
        bad += [f"{relative(path)}: {dep}" for dep in unpinned_deps(deps)]
    for path in tracked("*pyproject.toml"):
        bad += [f"{relative(path)}: {s}" for s in pyproject_specs(path) if not EXACT_PY.match(s)]
    for path in tracked("*requirements*.txt"):
        lines = [line.strip() for line in path.read_text().splitlines()]
        bad += [
            f"{relative(path)}: {line}"
            for line in lines
            if line and not line.startswith("#") and not EXACT_PY.match(line)
        ]
    assert bad == []


def step_mise_and_node() -> None:
    tools = tomllib.loads((ROOT / ".config" / "mise.toml").read_text())["tools"]
    bad = [f"{n}={v}" for n, v in tools.items() if not EXACT_SEMVER.match(v)]
    assert bad == []
    assert EXACT_SEMVER.match((ROOT / "frontend" / ".nvmrc").read_text().strip().removeprefix("v"))
    assert "node" not in tools


def step_images_and_inline_installs() -> None:
    for name in ("compose.yaml", "compose.mac.yaml"):
        services = yaml.safe_load((ROOT / name).read_text())["services"]
        images = [s["image"] for s in services.values() if "image" in s and "build" not in s]
        assert [image for image in images if not image_is_pinned(image)] == []
    text = (ROOT / "compose.yaml").read_text()
    bad: list[str] = []
    for path in tracked("docker/Dockerfile*"):
        images = [
            line.split()[1]
            for line in path.read_text().splitlines()
            if line.upper().startswith("FROM ")
        ]
        bad.extend(f"{path.name}: {image}" for image in images if not image_is_pinned(image))
    assert bad == []
    packages = re.findall(r"pip install [^\n]*?\"([^\"]+)\"", text)
    assert packages
    assert [pkg for pkg in packages if not EXACT_PY.match(pkg)] == []


def test_dependency_pins_journey() -> None:
    step_policy_helper()
    step_dependency_files()
    step_mise_and_node()
    step_images_and_inline_installs()
