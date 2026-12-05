import re
import sys
import tomllib
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

import yaml
from pydantic import BaseModel, Field, ValidationError

ROOT = Path(__file__).resolve().parents[1]
MODELS = ROOT / "models.yaml"
ALLOW_FILE = Path(".config/tests-allow.toml")

PY_TEST_NAME = re.compile(r"(?:test_.*|.*_test|conftest)\.py")
TS_TEST_NAME = re.compile(r".*\.test\.tsx?")
PY_IN_TESTS_DIR = re.compile(r"(?:.*/)?tests/.*\.py")
LIVE_MARK = re.compile(r"pytest\.mark\.live\b")
TEST_LOCATION = re.compile(
    r"(?:(?:backend/)?(?:tests|packages/[^/]+/tests)|frontend/(?:shell|packages/[^/]+)"
    r"|\.pi/extensions/[^/]+/src)/.*"
)

Rule = tuple[str, str, re.Pattern[str]]

PY_RULES: tuple[Rule, ...] = (
    (
        "mock",
        "Do not use a mock or a monkeypatch. Use the real object.",
        re.compile(
            r"\b(?:monkeypatch|mocker|MagicMock|MockTransport)\b|unittest\.mock"
            r"|from\s+unittest\s+import\s+.*\bmock\b"
        ),
    ),
    (
        "skip",
        "Do not skip a test. Fix the test or the service.",
        re.compile(r"pytest\.skip|mark\.skip\b|skipif|importorskip|xfail"),
    ),
    (
        "fallback",
        "Do not catch a broad error or read an environment variable with a default.",
        re.compile(r"except\s+Exception|except\s*:|os\.environ\.get\(|os\.getenv\("),
    ),
)
TS_RULES: tuple[Rule, ...] = (
    (
        "mock",
        "Do not use a mock or a stub. Use the real object.",
        re.compile(r"\bvi\.(?:mock|spyOn|fn|stubGlobal|stubEnv|doMock)\b"),
    ),
    (
        "skip",
        "Do not skip or focus a test. Fix the test or the service.",
        re.compile(r"\.(?:skip|skipIf|runIf|todo|only)\("),
    ),
    (
        "fallback",
        "Do not read an environment variable with a default.",
        re.compile(r"process\.env(?:\.\w+|\[[^\]]+\])\s*(?:\?\?|\|\|)"),
    ),
)
COMMON_RULES: tuple[Rule, ...] = (
    (
        "marker",
        "Do not use an integration marker or LIVE_STRICT in a test file.",
        re.compile(r"mark\.integration|LIVE_STRICT"),
    ),
    (
        "browser",
        "Do not drive a browser in a test.",
        re.compile(
            r"(?:^|\s)(?:import|from)\s+[\"']?(?:@?playwright|puppeteer|selenium)\b"
            r"|require\(\s*[\"'](?:@?playwright|puppeteer|selenium)"
        ),
    ),
)


@dataclass(frozen=True)
class Finding:
    path: str
    line: int
    rule: str
    message: str


class AllowEntry(BaseModel):
    path: str
    rule: str
    reason: str = Field(min_length=20)


class AllowFile(BaseModel):
    allow: list[AllowEntry] = []


def relative(path: Path) -> str:
    resolved = path.resolve()
    try:
        return resolved.relative_to(Path.cwd().resolve()).as_posix()
    except ValueError:
        return path.as_posix()


def is_python_test(rel: str) -> bool:
    name = rel.rsplit("/", 1)[-1]
    if not rel.endswith(".py"):
        return False
    return bool(PY_TEST_NAME.fullmatch(name) or PY_IN_TESTS_DIR.fullmatch(rel))


def is_ts_test(rel: str) -> bool:
    return bool(TS_TEST_NAME.fullmatch(rel.rsplit("/", 1)[-1]))


def cloud_patterns() -> list[re.Pattern[str]]:
    source = yaml.safe_load(MODELS.read_text(encoding="utf-8"))
    roles: dict[str, dict[str, object]] = source["roles"]
    patterns: list[re.Pattern[str]] = []
    for name, role in roles.items():
        if role["backend"] in source:
            continue
        patterns.append(re.compile(r"[\"'`]" + re.escape(name) + r"[\"'`]"))
        if "-" in name:
            patterns.append(re.compile(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])"))
        model = str(role["litellm_model"]).removeprefix("openai/")
        parts = {model, model.rsplit("/", 1)[-1]}
        patterns.extend(re.compile(re.escape(part), re.IGNORECASE) for part in parts)
    return patterns


def scan(rel: str, source: str, clouds: list[re.Pattern[str]]) -> list[Finding]:
    rules = list(PY_RULES if rel.endswith(".py") else TS_RULES) + list(COMMON_RULES)
    found: list[Finding] = []
    live = rel.endswith(".py") and LIVE_MARK.search(source) is not None
    for number, line in enumerate(source.splitlines(), start=1):
        for rule, message, pattern in rules:
            if pattern.search(line):
                found.append(Finding(rel, number, rule, message))
        if live and any(pattern.search(line) for pattern in clouds):
            message = "Do not name a cloud role or a cloud model."
            found.append(Finding(rel, number, "cloud", message))
    if not TEST_LOCATION.fullmatch(rel):
        message = (
            "Move the test file into backend/tests/, backend/packages/*/tests/,"
            " frontend/shell/, or a frontend/packages/* folder."
        )
        found.append(Finding(rel, 1, "location", message))
    return found


def load_allow(path: Path) -> list[AllowEntry]:
    if not path.exists():
        return []
    return AllowFile.model_validate(tomllib.loads(path.read_text(encoding="utf-8"))).allow


def check(paths: Iterable[Path], allow: list[AllowEntry]) -> list[str]:
    allowed = {(entry.path, entry.rule) for entry in allow}
    used: set[tuple[str, str]] = set()
    clouds = cloud_patterns()
    errors: list[str] = []
    checked: set[str] = set()
    for path in paths:
        rel = relative(path)
        if not (is_python_test(rel) or is_ts_test(rel)):
            continue
        checked.add(rel)
        for finding in scan(rel, path.read_text(encoding="utf-8"), clouds):
            key = (finding.path, finding.rule)
            if key in allowed:
                used.add(key)
            else:
                errors.append(f"{finding.path}:{finding.line}: {finding.rule}: {finding.message}")
    errors.extend(
        f"{ALLOW_FILE}: stale entry for {entry.path}: {entry.rule}"
        for entry in allow
        if entry.path in checked and (entry.path, entry.rule) not in used
    )
    return errors


def main(argv: list[str]) -> int:
    paths = [Path(arg) for arg in argv if Path(arg).is_file()]
    try:
        allow = load_allow(ALLOW_FILE)
    except ValidationError as error:
        sys.stderr.write(
            f"{ALLOW_FILE} is not valid. Each entry needs path, rule, and a reason "
            f"of 20 or more characters.\n{error}\n"
        )
        return 1
    errors = check(paths, allow)
    for error in errors:
        sys.stderr.write(error + "\n")
    if errors:
        sys.stderr.write(
            f"{len(errors)} test rule problem(s). Fix each one. If a test has a real need, "
            f"add its path, rule, and reason to {ALLOW_FILE}. See docs/standards/testing.md.\n"
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
