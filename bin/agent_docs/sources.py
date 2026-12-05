import json
import os
import re
from pathlib import Path

from .common import (
    JSON_FILES,
    REQUIRED,
    expand,
    fail,
    read,
    rel_glob,
    rule_files,
)


def check_required_files(root: Path) -> None:
    for f in REQUIRED:
        if not (root / f).is_file():
            fail(f"missing file {f}")
    for f in ["CLAUDE.md", "GEMINI.md", ".codex", ".pi/skills", ".pi/SYSTEM.md"]:
        if (root / f).exists():
            fail(f"{f} must not exist")
    for f in [*rel_glob(root, "bin/agent-*.sh"), "bin/check-agent-docs.sh"]:
        if (root / f).is_file() and not os.access(root / f, os.X_OK):
            fail(f"{f} must be executable")


def check_claude_md(root: Path) -> None:
    if (root / "AGENTS.md").is_file() and len(read(str(root / "AGENTS.md")).splitlines()) > 1000:
        fail("AGENTS.md has more than 1000 lines")
    if (root / ".claude/CLAUDE.md").is_file():
        body = [x.strip() for x in read(str(root / ".claude/CLAUDE.md")).splitlines() if x.strip()]
        if len(body) > 1000:
            fail(".claude/CLAUDE.md has more than 1000 lines")
        if not body or body[0] != "@../AGENTS.md":
            fail(".claude/CLAUDE.md first line must be @../AGENTS.md")


def check_rule_files(root: Path) -> None:
    link = root / ".claude/skills"
    if not link.is_symlink() or os.path.realpath(link) != os.path.realpath(root / ".agents/skills"):
        fail(".claude/skills must be a symlink to .agents/skills")
    for f in rule_files(root):
        if len(read(str(root / f)).splitlines()) > 1000:
            fail(f"{f} has more than 1000 lines")
    for f in rel_glob(root, ".agents/rules/*.md"):
        head = read(str(root / f)).splitlines()[:4]
        if (
            len(head) < 4
            or head[0] != "---"
            or head[1] != "trigger: glob"
            or not head[2].startswith("globs: ")
            or head[3] != "---"
        ):
            fail(f"{f} must start with trigger: glob and globs: lines")


def check_files_and_sizes(root: Path) -> None:
    check_required_files(root)
    check_claude_md(root)
    check_rule_files(root)


def check_json_and_links(root: Path) -> None:
    for f in JSON_FILES:
        try:
            json.loads(read(str(root / f)))
        except (OSError, ValueError) as e:
            fail(f"{f} is not valid JSON: {e}")
    docs = [
        "AGENTS.md",
        ".claude/CLAUDE.md",
        *rel_glob(root, "docs/standards/*.md"),
        *rule_files(root),
    ]
    for f in docs:
        if (root / f).is_file():
            check_links(root, f)


def check_links(root: Path, f: str) -> None:
    text = read(str(root / f))
    refs = re.findall(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", text) + re.findall(
        r"^@(\S+)\s*$", text, re.MULTILINE
    )
    for target in refs:
        if re.match(r"^[a-z]+:", target):
            continue
        if not (root / os.path.normpath(os.path.join(os.path.dirname(f), target))).exists():
            fail(f"{f} has a broken link {target}")


def claude_globs(text: str) -> list[str]:
    block = text.split("---", 2)[1] if text.startswith("---") else ""
    return re.findall(r'^\s+-\s+"?([^"\n]+?)"?\s*$', block, re.MULTILINE)


def antigravity_globs(text: str) -> list[str]:
    m = re.search(r"^globs:\s*(.+)$", text, re.MULTILINE)
    return m.group(1).strip().strip('"').split(",") if m else []


def normal_globs(globs: list[str]) -> set[str]:
    return {p.strip() for g in globs for p in expand(g.strip()) if p.strip()}


def rule_names(root: Path, directory: str) -> set[str]:
    return {os.path.basename(p) for p in rel_glob(root, directory + "/*.md")}


def check_rule_parity(root: Path) -> None:
    claude = rule_names(root, ".claude/rules")
    antigravity = rule_names(root, ".agents/rules")
    if claude != antigravity:
        fail(f"rule file names differ: {sorted(claude ^ antigravity)}")
    for n in sorted(claude & antigravity):
        c = normal_globs(claude_globs(read(str(root / ".claude/rules" / n))))
        a = normal_globs(antigravity_globs(read(str(root / ".agents/rules" / n))))
        if c != a:
            fail(f"rule {n} globs differ: Claude {sorted(c)} vs Antigravity {sorted(a)}")


def frontmatter(text: str) -> dict[str, str]:
    lines = text.splitlines()
    end = next((i for i in range(1, len(lines)) if lines[i].strip() == "---"), 0)
    pairs = (re.match(r"^([A-Za-z_-]+):\s*(.*)$", x) for x in lines[1:end])
    return {m.group(1): m.group(2).strip().strip('"') for m in pairs if m}


def check_skills(root: Path) -> None:
    for d in [f + "/" for f in rel_glob(root, ".agents/skills/*/")]:
        name = os.path.basename(d.rstrip("/"))
        path = os.path.join(d, "SKILL.md")
        if not (root / path).is_file():
            fail(f"{d} has no SKILL.md")
            continue
        fm = frontmatter(read(str(root / path)))
        if fm.get("name") != name:
            fail(f"{path} frontmatter name must be {name}")
        if not fm.get("description"):
            fail(f"{path} frontmatter needs a non-empty description")


def check_append_and_compose(root: Path) -> None:
    append = root / ".pi/APPEND_SYSTEM.md"
    if append.is_file() and "ASD-STE100" in read(str(append)):
        fail(".pi/APPEND_SYSTEM.md repeats the style rules. Keep them in AGENTS.md only")
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if x not in {"node_modules", "models", ".git"}]
        for n in files:
            path = os.path.join(d, n)
            if re.match(r"(docker-)?compose.*\.ya?ml$", n) and "/var/run/docker.sock" in read(path):
                fail(f"./{os.path.relpath(path, root)} mounts /var/run/docker.sock")
