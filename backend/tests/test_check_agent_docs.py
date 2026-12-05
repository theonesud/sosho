import json
import subprocess
import sys
from pathlib import Path

import pytest

from backend.tests.conftest import ROOT
from bin.agent_docs import common, run, settings, sources

SCRIPT = ROOT / "bin" / "check-agent-docs.py"
ENV_FILE = "." + "env"


def put(root: Path, name: str, text: str = "") -> None:
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def put_json(root: Path, name: str, data: object) -> None:
    put(root, name, json.dumps(data))


def fresh(tmp_path: Path, name: str) -> Path:
    common.fails.clear()
    common.notes.clear()
    root = tmp_path / name
    root.mkdir()
    return root


def failed(*parts: str) -> bool:
    return any(all(p in line for p in parts) for line in common.fails)


def step_real_repo_and_script(tmp_path: Path) -> None:
    common.fails.clear()
    code, lines = run(ROOT)
    assert code == 0, lines
    assert "PASS: agent configuration is valid" in lines[-1]
    result = subprocess.run(  # noqa: S603
        [sys.executable, str(SCRIPT)],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "PASS" in result.stdout


def step_empty_tree_and_required_files(tmp_path: Path) -> None:
    root = fresh(tmp_path, "empty")
    code, lines = run(root)
    assert code == 1
    assert "FAIL: missing file AGENTS.md" in lines[-1]
    root = fresh(tmp_path, "required")
    put(root, "GEMINI.md")
    put(root, "bin/agent-format.sh")
    sources.check_required_files(root)
    assert failed("missing file .claude/CLAUDE.md")
    assert failed("GEMINI.md must not exist")
    assert failed("bin/agent-format.sh must be executable")


def step_claude_md(tmp_path: Path) -> None:
    root = fresh(tmp_path, "claude-import")
    put(root, ".claude/CLAUDE.md", "# Title\n")
    sources.check_claude_md(root)
    assert failed("first line must be @../AGENTS.md")
    root = fresh(tmp_path, "claude-limit")
    put(root, ".claude/CLAUDE.md", "@../AGENTS.md\n" + "x\n" * 1001)
    put(root, "AGENTS.md", "x\n" * 1001)
    sources.check_claude_md(root)
    assert failed("AGENTS.md has more than 1000 lines")
    assert failed(".claude/CLAUDE.md has more than 1000 lines")


def step_rule_files_and_parity(tmp_path: Path) -> None:
    root = fresh(tmp_path, "rules-bad")
    put(root, ".agents/rules/a.md", "---\ntrigger: always\n---\n")
    sources.check_rule_files(root)
    assert failed(".claude/skills must be a symlink")
    assert failed(".agents/rules/a.md must start with trigger: glob")
    root = fresh(tmp_path, "rules-good")
    put(root, ".agents/rules/a.md", '---\ntrigger: glob\nglobs: "*.py"\n---\nbody\n')
    (root / ".agents/skills").mkdir()
    (root / ".claude").mkdir()
    (root / ".claude/skills").symlink_to("../.agents/skills")
    sources.check_rule_files(root)
    assert common.fails == []
    root = fresh(tmp_path, "parity-names")
    put(root, ".claude/rules/a.md", '---\npaths:\n  - "**/*.{ts,tsx}"\n---\n')
    put(root, ".agents/rules/a.md", "---\ntrigger: glob\nglobs: **/*.ts,**/*.tsx\n---\n")
    put(root, ".claude/rules/b.md", '---\npaths:\n  - "x"\n---\n')
    put(root, ".agents/rules/c.md", "---\ntrigger: glob\nglobs: x\n---\n")
    sources.check_rule_parity(root)
    assert failed("rule file names differ")
    assert not failed("rule a.md globs differ")
    root = fresh(tmp_path, "parity-globs")
    put(root, ".claude/rules/a.md", '---\npaths:\n  - "x"\n---\n')
    put(root, ".agents/rules/a.md", "---\ntrigger: glob\nglobs: y\n---\n")
    sources.check_rule_parity(root)
    assert failed("rule a.md globs differ")
    assert sorted(common.expand("{a,b}/{c,d}")) == ["a/c", "a/d", "b/c", "b/d"]
    assert common.expand("a") == ["a"]
    assert sorted(common.expand("*.{ts,tsx}")) == ["*.ts", "*.tsx"]


def step_links_skills_and_append(tmp_path: Path) -> None:
    root = fresh(tmp_path, "links")
    put(root, ".mcp.json", "{not json")
    put(root, "AGENTS.md", "See [a](docs/a.md) and [b](https://x.test) and [c](#top).\n")
    put(root, ".claude/CLAUDE.md", "@../missing.md\n")
    put(root, "docs/a.md")
    put(root, "docs/standards/code.md", "[gone](nowhere.md#h)\n")
    sources.check_json_and_links(root)
    assert failed(".mcp.json is not valid JSON")
    assert failed(".claude/CLAUDE.md has a broken link ../missing.md")
    assert failed("docs/standards/code.md has a broken link nowhere.md")
    assert not failed("AGENTS.md has a broken link")
    root = fresh(tmp_path, "skills")
    put(root, ".agents/skills/good/SKILL.md", "---\nname: good\ndescription: ok\n---\n")
    put(root, ".agents/skills/bad/SKILL.md", "---\nname: other\ndescription:\n---\n")
    (root / ".agents/skills/empty").mkdir(parents=True)
    sources.check_skills(root)
    assert failed(".agents/skills/bad/SKILL.md frontmatter name must be bad")
    assert failed("bad/SKILL.md frontmatter needs a non-empty description")
    assert failed(".agents/skills/empty/ has no SKILL.md")
    assert not failed("good")
    root = fresh(tmp_path, "append")
    put(root, ".pi/APPEND_SYSTEM.md", "Use ASD-STE100.\n")
    put(root, "docker/compose.yaml", "volumes:\n  - /var/run/docker.sock:/s\n")
    put(root, "models/compose.yaml", "/var/run/docker.sock\n")
    sources.check_append_and_compose(root)
    assert failed(".pi/APPEND_SYSTEM.md repeats the style rules")
    assert failed("docker/compose.yaml mounts /var/run/docker.sock")
    assert not failed("models/compose.yaml")


def step_hooks(tmp_path: Path) -> None:
    root = fresh(tmp_path, "hooks-bad")
    put_json(root, ".claude/settings.json", {"hooks": {"PreToolUse": [{"matcher": "Read|Edit"}]}})
    put(root, ".opencode/plugins/guard.ts", "agent-guard.py")
    settings.check_hooks(root)
    assert failed(".claude/settings.json hooks do not call agent-post-edit.sh")
    assert failed("PreToolUse matcher lacks Bash")
    assert failed("OpenCode adapter .opencode/plugins/guard.ts does not call agent-format.sh")
    assert failed(".agents/hooks.json PostToolUse does not call agent-hook-antigravity.sh")
    root = fresh(tmp_path, "hooks-good")
    commands = [{"hooks": [{"command": f"bin/{s}"}]} for s in common.SCRIPTS]
    matcher = {"matcher": "Read|Edit|Write|Bash", "hooks": commands}
    put_json(root, ".claude/settings.json", {"hooks": {"PreToolUse": [matcher]}})
    entry = {"command": "bin/agent-hook-antigravity.sh"}
    put_json(root, ".agents/hooks.json", {"PreToolUse": [entry], "PostToolUse": [entry]})
    settings.check_hooks(root)
    assert common.fails == []


def step_pi_paths(tmp_path: Path) -> None:
    root = fresh(tmp_path, "pi-paths")
    put_json(
        root,
        ".pi/settings.json",
        {"extensions": ["./here", "../gone", "npm:pkg", 3], "skills": ["./nope"]},
    )
    (root / ".pi/here").mkdir(parents=True)
    settings.check_pi_paths(root)
    assert failed("extensions entry ../gone does not resolve")
    assert failed("skills entry ./nope does not resolve")
    assert not failed("./here")


def step_secret_rules(tmp_path: Path) -> None:
    root = fresh(tmp_path, "secrets-bad")
    put_json(root, ".claude/settings.json", {"permissions": {"deny": [f"Read(./{ENV_FILE})"]}})
    put_json(
        root,
        "opencode.json",
        {"permission": {"read": "allow", "edit": {"*": "allow", ".pi/models.json": "deny"}}},
    )
    settings.check_secrets(root)
    assert failed(f"permissions.deny lacks Edit(./{ENV_FILE})")
    assert failed("permissions.deny lacks Edit(./.pi/model-roles.json)")
    assert failed(f"opencode.json does not deny edit of {ENV_FILE}")
    assert failed(f"opencode.json does not deny read of {ENV_FILE}")
    assert failed("opencode.json does not deny edit of .pi/model-roles.json")
    assert not failed("does not deny edit of .pi/models.json")
    root = fresh(tmp_path, "secrets-good")
    configs = [".pi/models.json", ".pi/model-roles.json"]
    deny = [f"Read(./{ENV_FILE})", f"Edit(./{ENV_FILE})", *[f"Edit(./{c})" for c in configs]]
    put_json(root, ".claude/settings.json", {"permissions": {"deny": deny}})
    rules = [{"action": "edit", "resource": r, "effect": "deny"} for r in [ENV_FILE, *configs]]
    put_json(root, "opencode.json", {"permissions": rules})
    settings.check_secrets(root)
    assert common.fails == []


def step_legacy_terms_and_model_tiers(tmp_path: Path) -> None:
    root = fresh(tmp_path, "legacy")
    put(root, "AGENTS.md", "Read REFACTOR_PLAN.md first.\n")
    put(root, ".agents/skills/s/SKILL.md", "See .pi/skills/x.\n")
    put(root, ".agents/skills/impeccable/a.md", "PRODUCT.md\n")
    put(root, ".pi/notes.md", "legacy/ path\n")
    put(root, ".pi/models.json", "legacy/\n")
    settings.check_legacy_refs(root)
    assert failed("AGENTS.md refers to REFACTOR_PLAN.md")
    assert failed(".pi/notes.md refers to legacy/")
    assert failed("SKILL.md refers to .pi/skills/")
    assert not failed("impeccable")
    assert not failed(".pi/models.json refers")
    root = fresh(tmp_path, "tiers")
    chat = {"provider": "litellm", "model": "m1", "fallback": {"model": "zz"}}
    roles = {"roles": {"decision": {"provider": "litellm", "model": "m1"}, "chat": chat}}
    models = {"providers": {"litellm": {"models": [{"id": "m1"}, {"id": "orphan"}]}}}
    put_json(root, ".pi/model-roles.json", roles)
    put_json(root, ".pi/models.json", models)
    put(root, ".pi/model-roles.next.json", "{}")
    settings.check_model_tiers(root)
    assert failed("model role chat fallback uses None zz")
    assert failed("litellm model orphan has no role")
    assert not failed("model role decision")
    assert any("model-roles.next.json" in n for n in common.notes)


def step_helpers(tmp_path: Path) -> None:
    root = fresh(tmp_path, "helpers")
    put(root, "bad.json", "[1]")
    assert common.jload(root, "bad.json") == {}
    assert common.jload(root, "absent.json") == {}
    assert common.as_obj(None) == {}
    assert common.as_list("x") == []
    assert common.files_under(root, "absent") == []
    put(root, "d/e/f.txt")
    assert common.files_under(root, "d") == [str(Path("d/e/f.txt"))]
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)  # noqa: S607
    put(root, ".gitignore", "d/skip.txt\n")
    put(root, "d/skip.txt")
    assert sorted(common.files_under(root, "d")) == [str(Path("d/e/f.txt"))]
    paths = [p for p, _ in common.walk({"a": [{"b": 1}, 2], "c": 3})]
    assert paths == [("a", "b"), ("a",), ("c",)]
    text = '---\nname: "x"\nlist: a: b\n---\nbody: no\n'
    assert sources.frontmatter(text) == {"name": "x", "list": "a: b"}
    assert sources.frontmatter("no header") == {}
    assert settings.argv({"command": "x", "args": ["1"]}) == ["x", "1"]
    assert settings.argv({"command": ["x", "1"]}) == ["x", "1"]
    rules: list[settings.Rule] = [("edit", "*.md", "allow"), ("edit", "a.md", "deny")]
    assert settings.effect(rules, "edit", "a.md") == "deny"
    assert settings.effect(rules, "edit", "b.md") == "allow"
    assert settings.effect(rules, "edit", "b.py") is None


@pytest.fixture(autouse=True)
def clean_state() -> None:
    common.fails.clear()
    common.notes.clear()


def test_agent_docs_gate_journey(tmp_path: Path) -> None:
    step_real_repo_and_script(tmp_path)
    step_empty_tree_and_required_files(tmp_path)
    step_claude_md(tmp_path)
    step_rule_files_and_parity(tmp_path)
    step_links_skills_and_append(tmp_path)
    step_hooks(tmp_path)
    step_pi_paths(tmp_path)
    step_secret_rules(tmp_path)
    step_legacy_terms_and_model_tiers(tmp_path)
    step_helpers(tmp_path)
