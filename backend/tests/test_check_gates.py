import subprocess
import sys
from pathlib import Path

import yaml

from backend.tests.conftest import ROOT

COMMENTS = ROOT / "bin" / "check-comments.py"
LENGTH = ROOT / "bin" / "check-file-length.py"
TEST_RULES = ROOT / "bin" / "check-tests.py"
LIMIT = 1000

RULE_SOURCES: tuple[tuple[str, str, str], ...] = (
    ("tests/test_a.py", "mock", "def test_a(monkey" + "patch) -> None:\n    pass\n"),
    ("tests/test_a.py", "skip", "import pytest\npytest" + '.skip("x")\n'),
    ("tests/test_a.py", "fallback", "try:\n    x = 1\nexcept Exc" + "eption:\n    x = 2\n"),
    ("tests/test_a.py", "fallback", "import os\nx = os.getenv" + '("A")\n'),
    (
        "tests/test_a.py",
        "marker",
        "import pytest\n@pytest.mark" + ".integration\ndef test_a(): ...\n",
    ),
    ("tests/test_a.py", "browser", "import play" + "wright\n"),
    ("a.test.ts", "mock", "vi" + '.mock("./x");\n'),
    ("a.test.ts", "skip", "it" + '.skip("x", () => {});\n'),
    ("a.test.ts", "fallback", "const a = process.env" + ".A ?? 'x';\n"),
    ("a.test.ts", "browser", 'import { chromium } from "play' + 'wright";\n'),
    ("tests/test_a.py", "location", "x = 1\n"),
)

CLEAN_SOURCES: tuple[tuple[str, str], ...] = (
    ("a.py", 'x = "# text in a string"\n'),
    ("b.py", "#!/usr/bin/env python\nx = 1  # noqa: S101\n"),
    ("a.ts", 'const url = "http://host"; const re = /a\\/\\/b/;\n'),
    ("a.sh", '#!/bin/sh\necho "# not a comment"\n# shellcheck disable=SC2086\n'),
    ("a.yaml", "run: |\n  # shell inside a block scalar\n  echo hi\n"),
    ("Dockerfile", "# syntax=docker/dockerfile:1\nFROM alpine:3.22.2\n"),
)
COMMENTED_SOURCES: tuple[tuple[str, str, int], ...] = (
    ("a.py", "x = 1  # set x\n", 1),
    ("b.py", 'def f() -> None:\n    """Do f."""\n', 2),
    ("a.tsx", "const a = 1;\n/* block */\n", 2),
    ("a.toml", "[a]\nb = 1 # why\n", 2),
    ("Makefile", "all:\n\techo hi\n# note\n", 3),
    (".gitignore", "# section\nnode_modules\n", 1),
)
LENGTH_NAMES: tuple[str, ...] = ("a.py", "a.ts", "a.sh", "a.tsx", "a.js")
SKIPPED_NAMES: tuple[str, ...] = (
    "a.json",
    "a.md",
    "a.yaml",
    "uv.lock",
    "a.png",
    "a.d.ts",
    "node_modules/p/a.js",
    "vendor/a.py",
)


def check(script: Path, workdir: Path, *names: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        [sys.executable, str(script), *names],
        cwd=workdir,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def write_lines(path: Path, lines: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("x\n" * lines)


def write_allow(root: Path, path: str, text: str, reason: str) -> None:
    entry = f'[[comment]]\npath = "{path}"\ntext = "{text}"\nreason = "{reason}"\n'
    (root / ".config").mkdir(exist_ok=True)
    (root / ".config" / "comments-allow.toml").write_text(entry)


def step_comment_checker(tmp_path: Path) -> None:
    clean = tmp_path / "clean"
    clean.mkdir()
    for name, source in CLEAN_SOURCES:
        (clean / name).write_text(source)
        result = check(COMMENTS, clean, name)
        assert result.returncode == 0, f"{name}: {result.stderr}"
    for index, (name, source, line) in enumerate(COMMENTED_SOURCES):
        folder = tmp_path / f"commented-{index}"
        folder.mkdir()
        (folder / name).write_text(source)
        result = check(COMMENTS, folder, name)
        assert result.returncode == 1, name
        assert f"{name}:{line}:" in result.stderr, result.stderr


def step_allow_list(tmp_path: Path) -> None:
    allowed = tmp_path / "allowed"
    allowed.mkdir()
    (allowed / "a.sh").write_text("echo hi # keep\n")
    write_allow(allowed, "a.sh", "# keep", "The external tool needs this exact marker.")
    assert check(COMMENTS, allowed, "a.sh").returncode == 0
    weak = tmp_path / "weak"
    weak.mkdir()
    (weak / "a.sh").write_text("echo hi # keep\n")
    write_allow(weak, "a.sh", "# keep", "needed")
    result = check(COMMENTS, weak, "a.sh")
    assert result.returncode == 1
    assert "is not valid" in result.stderr
    stale = tmp_path / "stale"
    stale.mkdir()
    (stale / "a.sh").write_text("echo hi\n")
    write_allow(stale, "a.sh", "# gone", "This comment was removed from the file.")
    result = check(COMMENTS, stale, "a.sh")
    assert result.returncode == 1
    assert "stale entry" in result.stderr


def step_length_limit(tmp_path: Path) -> None:
    folder = tmp_path / "length"
    folder.mkdir()
    for name in LENGTH_NAMES:
        write_lines(folder / name, LIMIT)
        assert check(LENGTH, folder, name).returncode == 0, name
        write_lines(folder / name, LIMIT + 1)
        result = check(LENGTH, folder, name)
        assert result.returncode == 1, name
        assert result.stdout.strip() == f"{name}:{LIMIT + 1} (limit {LIMIT})"
    for name in SKIPPED_NAMES:
        write_lines(folder / name, LIMIT + 100)
        assert check(LENGTH, folder, name).returncode == 0, name


def step_length_report(tmp_path: Path) -> None:
    folder = tmp_path / "report"
    folder.mkdir()
    write_lines(folder / "a.py", 1005)
    write_lines(folder / "b.tsx", 1010)
    result = check(LENGTH, folder, "a.py", "b.tsx")
    assert result.returncode == 1
    assert result.stdout.splitlines() == ["a.py:1005 (limit 1000)", "b.tsx:1010 (limit 1000)"]
    assert check(LENGTH, folder, "missing.py").returncode == 0


def test_comment_and_file_length_gates_journey(tmp_path: Path) -> None:
    step_comment_checker(tmp_path)
    step_allow_list(tmp_path)
    step_length_limit(tmp_path)
    step_length_report(tmp_path)


LIVE_HEADER = "import pytest\npytestmark = pytest.mark" + ".live\n"


def cloud_role() -> str:
    source = yaml.safe_load((ROOT / "models.yaml").read_text(encoding="utf-8"))
    return next(name for name, role in source["roles"].items() if role["backend"] not in source)


def write_test_allow(root: Path, path: str, rule: str, reason: str) -> None:
    entry = f'[[allow]]\npath = "{path}"\nrule = "{rule}"\nreason = "{reason}"\n'
    (root / ".config").mkdir(exist_ok=True)
    (root / ".config" / "tests-allow.toml").write_text(entry)


def step_test_rules(tmp_path: Path) -> None:
    clean = tmp_path / "rules-clean"
    (clean / "tests").mkdir(parents=True)
    (clean / "tests" / "test_a.py").write_text("def test_a() -> None:\n    assert 1 + 1 == 2\n")
    (clean / "frontend" / "packages" / "x").mkdir(parents=True)
    (clean / "frontend" / "packages" / "x" / "a.test.ts").write_text(
        "it('a', () => expect(1).toBe(1));\n"
    )
    (clean / "other.py").write_text("import pytest\n")
    names = ("tests/test_a.py", "frontend/packages/x/a.test.ts", "other.py")
    assert check(TEST_RULES, clean, *names).returncode == 0
    naming = f'ROLE = "{cloud_role()}"\n'
    fast = tmp_path / "rules-fast-cloud"
    (fast / "tests").mkdir(parents=True)
    (fast / "tests" / "test_a.py").write_text(naming)
    (fast / "a.test.ts").write_text(f"const role = {naming[7:]}")
    assert check(TEST_RULES, fast, "tests/test_a.py").returncode == 0
    assert "cloud" not in check(TEST_RULES, fast, "a.test.ts").stderr
    cases = [*RULE_SOURCES, ("tests/test_a.py", "cloud", LIVE_HEADER + naming)]
    for index, (name, rule, source) in enumerate(cases):
        folder = tmp_path / f"rule-{index}"
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        placed = "test_a.py" if rule == "location" else name
        (folder / placed).write_text(source)
        result = check(TEST_RULES, folder, placed)
        assert result.returncode == 1, (name, rule)
        assert f": {rule}: " in result.stderr, (name, rule, result.stderr)
        assert placed + ":" in result.stderr, result.stderr


def step_test_rules_allow_list(tmp_path: Path) -> None:
    allowed = tmp_path / "rules-allowed"
    (allowed / "tests").mkdir(parents=True)
    (allowed / "tests" / "test_a.py").write_text(LIVE_HEADER + f'ROLE = "{cloud_role()}"\n')
    reason = "The test must name this role to check how it is routed."
    write_test_allow(allowed, "tests/test_a.py", "cloud", reason)
    assert check(TEST_RULES, allowed, "tests/test_a.py").returncode == 0
    weak = tmp_path / "rules-weak"
    (weak / "tests").mkdir(parents=True)
    (weak / "tests" / "test_a.py").write_text(LIVE_HEADER + f'ROLE = "{cloud_role()}"\n')
    write_test_allow(weak, "tests/test_a.py", "cloud", "needed")
    result = check(TEST_RULES, weak, "tests/test_a.py")
    assert result.returncode == 1
    assert "is not valid" in result.stderr
    stale = tmp_path / "rules-stale"
    (stale / "tests").mkdir(parents=True)
    (stale / "tests" / "test_a.py").write_text("x = 1\n")
    write_test_allow(stale, "tests/test_a.py", "cloud", reason)
    result = check(TEST_RULES, stale, "tests/test_a.py")
    assert result.returncode == 1
    assert "stale entry" in result.stderr


def test_test_rule_checker_journey(tmp_path: Path) -> None:
    step_test_rules(tmp_path)
    step_test_rules_allow_list(tmp_path)
