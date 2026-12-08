import subprocess
import sys
from pathlib import Path

from backend.tests.conftest import ROOT

MOTION = ROOT / "bin" / "check-motion.py"

GOOD_CSS = """@layer motion {
  .a { transition: opacity var(--duration-fast) var(--ease-out); }
  .b { scale: 1; transition: scale var(--duration-instant) var(--ease-linear); }
  .c { &[data-on] { animation: spin var(--duration-spin) var(--ease-linear) infinite; } }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .c[data-on] { animation: none; } }
}
"""
GOOD_TOKENS = ":root { --duration-x: 120ms; --ease-x: cubic-bezier(0.1, 0.2, 0.3, 0.4); }\n"
GOOD_TS = (
    'const a = { transition: "opacity var(--duration-fast) var(--ease-out)" };\n'
    "const b = Math.max(1, 2);\n"
)
GOOD_PRESS = """@layer motion {
  :is(button, a[href], [role="button"], [role="tab"], .nav-link):active:not(:disabled) {
    background-image: linear-gradient(var(--press-tint), var(--press-tint));
  }
}
"""
GOOD_TSX = (
    'const a = <div onClick={() => go()} role="button" />;\n'
    "const b = <button onClick={() => go()}>x</button>;\n"
    "const c = <Card onClick={() => go()} />;\n"
    'const e = <div data-press="none" onClick={() => go()} />;\n'
    'const f = <div role="tab" onDoubleClick={() => go()} />;\n'
    'const g = <div className={on ? `x nav-link ${y}` : "x"} onClick={() => go()} />;\n'
    'const d = <div className="a" onKeyDown={() => go()} />;\n'
)
GOOD_FILES: tuple[tuple[str, str], ...] = (
    ("frontend/shell/styles/a.css", GOOD_CSS),
    ("frontend/shell/styles/tokens.css", GOOD_TOKENS),
    ("frontend/shell/a.ts", GOOD_TS),
    ("frontend/shell/styles/motion.css", GOOD_PRESS),
    ("frontend/shell/b.tsx", GOOD_TSX),
    ("frontend/shell/canvas/camera.ts", "const f = requestAnimationFrame(() => 1);\n"),
    ("frontend/node_modules/p/a.css", ".a { transition: all 1s ease; }\n"),
    ("frontend/shell/a.test.ts", 'const x = { transition: "all 200ms ease" };\n'),
    ("other/a.css", ".a { transition: all 1s ease; }\n"),
)

BAD_CASES: tuple[tuple[str, str, str, int], ...] = (
    ("frontend/a.css", ".a { transition: opacity 200ms var(--ease-out); }\n", "raw time", 1),
    ("frontend/a.css", ".a {\n  animation-duration: 1.5s;\n}\n", "raw time", 2),
    ("frontend/a.css", ".a { transition: opacity var(--duration-fast) ease; }\n", "bare easing", 1),
    ("frontend/a.css", ".a { transition-timing-function: linear; }\n", "bare easing", 1),
    (
        "frontend/a.css",
        ".a { transition: opacity var(--duration-fast) steps(3); }\n",
        "raw curve",
        1,
    ),
    (
        "frontend/a.css",
        ".a {\n  animation-timing-function: cubic-bezier(0, 0, 1, 1);\n}\n",
        "raw curve",
        2,
    ),
    ("frontend/a.css", ".a:hover { scale: 1.2; }\n", "raw scale", 1),
    ("frontend/a.css", ".a:hover { transform: translate(1px) scale(0.9); }\n", "raw scale", 1),
    (
        "frontend/a.css",
        ".a { animation: spin var(--duration-spin) var(--ease-linear) infinite; }\n",
        "no animation: none",
        1,
    ),
    (
        "frontend/a.css",
        ".a { animation: spin 1s infinite; }\n"
        "@media (prefers-reduced-motion: reduce) { .a { animation: none; } }\n",
        "raw time",
        1,
    ),
    ("frontend/a.css", ".a:active { opacity: 0.5; }\n", "do not add :active rules", 1),
    (
        "frontend/shell/styles/motion.css",
        ".a:active { background-image: var(--x); opacity: 0.5; }\n",
        "do not add :active rules",
        1,
    ),
    ("frontend/a.css", ".a { --b: var(--press-scale); }\n", "--press-scale and --grow-scale", 1),
    (
        "frontend/a.css",
        ".a {\n  scale: var(--grow-scale);\n}\n",
        "--press-scale and --grow-scale",
        2,
    ),
    ("frontend/a.tsx", "const a = <div onClick={() => go()} />;\n", "clickable <div>", 1),
    (
        "frontend/a.tsx",
        "const a = (\n  <span\n    className={`a ${b}`}\n    onClick={(e) => go(e)}\n  />\n);\n",
        "clickable <span>",
        2,
    ),
    ("frontend/a.ts", 'const a = { transition: "opacity 200ms ease" };\n', "raw duration", 1),
    ("frontend/a.tsx", "const a = { transition: `opacity ${ms}ms` };\n", "raw duration", 1),
    ("frontend/a.ts", 'el.style.animation = "x cubic-bezier(0, 0, 1, 1)";\n', "raw duration", 1),
    ("frontend/a.ts", "const f = requestAnimationFrame(() => 1);\n", "requestAnimationFrame", 1),
)


def run(workdir: Path, *names: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603
        [sys.executable, str(MOTION), *names],
        cwd=workdir,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def write(root: Path, name: str, source: str) -> None:
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(source)


def step_good_files(tmp_path: Path) -> None:
    good = tmp_path / "good"
    for name, source in GOOD_FILES:
        write(good, name, source)
    result = run(good, *(name for name, _ in GOOD_FILES), "missing.css")
    assert result.returncode == 0, result.stderr
    assert result.stderr == ""


def step_bad_files(tmp_path: Path) -> None:
    for index, (name, source, rule, line) in enumerate(BAD_CASES):
        folder = tmp_path / f"bad-{index}"
        write(folder, name, source)
        result = run(folder, name)
        assert result.returncode == 1, (name, rule)
        assert f"{name}:{line}: " in result.stderr, (name, rule, result.stderr)
        assert rule in result.stderr, (name, rule, result.stderr)
        assert "1 motion problem(s)" in result.stderr, result.stderr


def step_press_roles(tmp_path: Path) -> None:
    cases = (
        ('<div role="group" onClick={() => go()} />', 1),
        ('<div role="tab" onClick={() => go()} />', 0),
        ('<div className="a nav-link" onClick={() => go()} />', 0),
        ("<div role={x} onClick={() => go()} />", 1),
        ('<div role="group" onDoubleClick={() => go()} />', 1),
    )
    for index, (element, code) in enumerate(cases):
        folder = tmp_path / f"role-{index}"
        write(folder, "frontend/shell/styles/motion.css", GOOD_PRESS)
        write(folder, "frontend/b.tsx", f"const a = {element};\n")
        result = run(folder, "frontend/b.tsx")
        assert result.returncode == code, (element, result.stderr)
        if code:
            assert "clickable <div>" in result.stderr, result.stderr
            assert "(nav-link, tab)" not in result.stderr
            assert "(button, tab)" in result.stderr, result.stderr


def step_cross_file_reduced_block(tmp_path: Path) -> None:
    folder = tmp_path / "cross"
    write(
        folder,
        "frontend/a.css",
        ".a { animation: spin var(--duration-spin) var(--ease-linear) infinite; }\n",
    )
    write(
        folder,
        "frontend/b.css",
        "@media (prefers-reduced-motion: reduce) { .a { animation: none; } }\n",
    )
    assert run(folder, "frontend/a.css").returncode == 1
    assert run(folder, "frontend/a.css", "frontend/b.css").returncode == 0


def step_allow_list(tmp_path: Path) -> None:
    folder = tmp_path / "allow"
    name = "frontend/packages/workflow/forms/type-editor.tsx"
    write(folder, name, "requestAnimationFrame(() => 1);\n")
    assert run(folder, name).returncode == 0


def test_motion_checker_journey(tmp_path: Path) -> None:
    step_good_files(tmp_path)
    step_bad_files(tmp_path)
    step_press_roles(tmp_path)
    step_cross_file_reduced_block(tmp_path)
    step_allow_list(tmp_path)
