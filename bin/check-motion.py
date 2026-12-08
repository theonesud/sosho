import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

CSS_SKIPPED_NAMES = {"tokens.css"}
SKIPPED_DIRS = {"node_modules", "dist", "build"}
CAMERA_FILE = "frontend/shell/canvas/camera.ts"
RAF_ALLOWED = {
    CAMERA_FILE,
    "frontend/packages/workflow/editor/panel/human-panel.tsx",
    "frontend/packages/workflow/editor/panel/start-panel.tsx",
    "frontend/packages/workflow/forms/type-editor.tsx",
}
TIMING_PROPERTIES = {
    "transition",
    "transition-duration",
    "transition-timing-function",
    "transition-delay",
    "animation",
    "animation-duration",
    "animation-timing-function",
    "animation-delay",
}
RAW_TIME = re.compile(r"(?<![\w.-])\d*\.?\d+m?s(?![\w-])")
RAW_CURVE = re.compile(r"cubic-bezier\(|steps\(")
BARE_EASING = re.compile(r"(?<![\w-])(ease|ease-in|ease-out|ease-in-out|linear)(?![\w-])")
SCALE_CALL = re.compile(r"scale\(([^)]*)\)")
NUMBER = re.compile(r"-?\d*\.?\d+")
VAR_CALL = re.compile(r"var\([^()]*\)")
COMMENT = re.compile(r"/\*.*?\*/", re.DOTALL)
TS_TIMING = re.compile(
    r"\b(?:transition|animation)[A-Za-z-]*[\"']?\s*[:=]\s*[`\"'][^`\"']*"
    r"(?:(?:\d|\})\s*m?s\b|cubic-bezier\()"
)
TS_SUFFIXES = {".ts", ".tsx", ".mts"}
RAF_PATTERN = re.compile(r"\brequestAnimationFrame\b")
PRESS_FILE = "frontend/shell/styles/motion.css"
PRESS_TINT = "var(--press-tint)"
REMOVED_SCALE = re.compile(r"--(?:press|grow)-scale\b")
JSX_TAG = re.compile(r"(?<![\w)\]}.$])<([a-z][\w.-]*)(?=[\s/>])")
JSX_NATIVE_PRESS = {"button", "a", "input", "select", "textarea", "label", "summary", "option"}
ON_CLICK = re.compile(r"(?<![\w-])on(?:Double)?Click(?![\w-])")
ROLE_PROP = re.compile(r"(?<![\w-])role(?![\w-])")
ROLE_LITERAL = re.compile(
    r"(?<![\w-])role=(?:\"([^\"]*)\"|'([^']*)'|\{\s*[\"']([^\"']*)[\"']\s*\})"
)
CLASS_PROP = re.compile(r"(?<![\w-])className=")
LITERAL_TEXT = re.compile(r"\"([^\"]*)\"|'([^']*)'|`([^`]*)`")
RULE_ROLE = re.compile(r"\[role=\"([^\"]+)\"\]")
RULE_CLASS = re.compile(r"(?<![\w\[\"-])\.([A-Za-z_][\w-]*)")
PRESS_NONE = re.compile(r"(?<![\w-])data-press=\"none\"")


@dataclass
class Block:
    selectors: list[str]
    reduced: bool
    keyframes: bool
    declarations: list[tuple[int, str, str]] = field(default_factory=list[tuple[int, str, str]])


def blank_comments(source: str) -> str:
    return COMMENT.sub(lambda match: re.sub(r"[^\n]", " ", match.group()), source)


def normalize(selector: str) -> str:
    return re.sub(r"\s+", " ", selector.strip())


def resolve(prelude: str, parents: list[str]) -> list[str]:
    parts = [normalize(part) for part in re.split(r",(?![^()\[\]]*[)\]])", prelude)]
    if not parents:
        return parts
    return [
        part.replace("&", parent) if "&" in part else f"{parent} {part}"
        for parent in parents
        for part in parts
    ]


def parse_css(source: str) -> list[Block]:
    text = blank_comments(source)
    blocks: list[Block] = []
    stack: list[Block] = []
    start = 0
    depth = 0
    quote = ""
    for index, char in enumerate(text + "}"):
        if quote:
            quote = "" if char == quote else quote
            continue
        if char in "\"'":
            quote = char
        elif char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        elif depth > 0:
            continue
        elif char == "{":
            prelude = text[start:index].strip()
            start = index + 1
            parent = stack[-1] if stack else None
            parents = parent.selectors if parent else []
            at_rule = prelude.startswith("@")
            reduced = bool(parent and parent.reduced) or (
                at_rule and "prefers-reduced-motion: reduce" in prelude
            )
            keyframes = bool(parent and parent.keyframes) or prelude.startswith("@keyframes")
            selectors = parents if at_rule or keyframes else resolve(prelude, parents)
            block = Block(selectors, reduced, keyframes)
            blocks.append(block)
            stack.append(block)
        elif char in ";}":
            declaration = text[start:index]
            if stack and ":" in declaration:
                line = text.count("\n", 0, start + len(declaration) - len(declaration.lstrip())) + 1
                name, value = declaration.split(":", 1)
                stack[-1].declarations.append((line, name.strip().lower(), value.strip()))
            start = index + 1
            if char == "}" and stack:
                stack.pop()
    return blocks


def strip_vars(value: str) -> str:
    previous = None
    while previous != value:
        previous = value
        value = VAR_CALL.sub(" ", value)
    return value


def timing_problems(name: str, value: str) -> list[str]:
    bare = strip_vars(value)
    found: list[str] = []
    if RAW_TIME.search(bare):
        found.append(f"raw time in {name}. Use a --duration-* token, or add one to tokens.css.")
    if RAW_CURVE.search(bare):
        found.append(f"raw curve in {name}. Use an --ease-* token, or add one to tokens.css.")
    if BARE_EASING.search(bare):
        found.append(
            f"bare easing keyword in {name}. Use an --ease-* token, or add one to tokens.css."
        )
    return found


def scale_problems(name: str, value: str) -> list[str]:
    bare = strip_vars(value)
    candidates = [bare] if name == "scale" and "calc(" not in bare else []
    candidates += [
        match.group(1) for match in SCALE_CALL.finditer(bare) if "calc(" not in match.group(1)
    ]
    for candidate in candidates:
        for number in NUMBER.findall(candidate):
            if float(number) not in (0.0, 1.0):
                return [
                    f"raw scale {number} in {name}. Use a scale token, or add one to tokens.css."
                ]
    return []


def stopped_selectors(blocks: list[Block]) -> set[str]:
    stopped: set[str] = set()
    for block in blocks:
        for _, name, value in block.declarations:
            if (
                block.reduced
                and name in {"animation", "animation-name"}
                and value.startswith("none")
            ):
                stopped.update(block.selectors)
    return stopped


def css_violations(path: Path, blocks: list[Block], stopped: set[str]) -> list[str]:
    found: list[str] = []
    for block in blocks:
        if block.keyframes:
            continue
        for line, name, value in block.declarations:
            problems: list[str] = []
            if name in TIMING_PROPERTIES:
                problems += timing_problems(name, value)
            if name in {"scale", "transform"}:
                problems += scale_problems(name, value)
            found += [f"{path}:{line}: {problem}" for problem in problems]
            looping = name in {"animation", "animation-iteration-count"} and "infinite" in value
            missing = [selector for selector in block.selectors if selector not in stopped]
            if looping and not block.reduced and missing:
                found.append(
                    f"{path}:{line}: looping animation on {missing[0]} has no animation: none "
                    "rule in a prefers-reduced-motion block. Add one."
                )
    return found


def press_violations(path: Path, blocks: list[Block]) -> list[str]:
    found: list[str] = []
    for block in blocks:
        if block.keyframes or not block.declarations:
            continue
        if not any(":active" in selector for selector in block.selectors):
            continue
        only = len(block.declarations) == 1 and block.declarations[0][1:] == (
            "background-image",
            f"linear-gradient({PRESS_TINT}, {PRESS_TINT})",
        )
        if path.as_posix() == PRESS_FILE and only:
            continue
        found.append(
            f"{path}:{block.declarations[0][0]}: press feedback: do not add :active rules. "
            f"The central press rule in {PRESS_FILE} darkens every button, link, and role "
            "control. Use a <button>, <a href>, or a role, or add the selector to that rule."
        )
    return found


def scale_token_violations(path: Path, source: str) -> list[str]:
    return [
        f"{path}:{number}: press feedback: --press-scale and --grow-scale are removed. "
        "Press feedback is darken only. Use --press-tint."
        for number, line in enumerate(blank_comments(source).splitlines(), start=1)
        if REMOVED_SCALE.search(line)
    ]


def jsx_tag_end(source: str, start: int) -> tuple[int, str]:
    depth = 0
    quote = ""
    top: list[str] = []
    for index in range(start, len(source)):
        char = source[index]
        if quote:
            quote = "" if char == quote else quote
        elif char in "\"'`":
            quote = char
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
        elif char == ">" and depth == 0 and source[index - 1] != "=":
            return index, "".join(top)
        if depth == 0 and not quote and char not in "{}\"'`":
            top.append(char)
    return len(source), "".join(top)


def press_rule_lists() -> tuple[set[str], set[str]]:
    press_file = Path(PRESS_FILE)
    if not press_file.is_file():
        return set(), set()
    for block in parse_css(press_file.read_text(encoding="utf-8")):
        if block.keyframes or not _is_press_block(block):
            continue
        selector = ", ".join(block.selectors)
        start = selector.find(":is(")
        if start < 0:
            continue
        depth = 0
        for index in range(start + 3, len(selector)):
            depth += {"(": 1, ")": -1}.get(selector[index], 0)
            if depth == 0:
                inner = selector[start + 4 : index]
                return set(RULE_ROLE.findall(inner)), set(RULE_CLASS.findall(inner))
    return set(), set()


def _is_press_block(block: Block) -> bool:
    return (
        any(":active" in selector for selector in block.selectors)
        and len(block.declarations) == 1
        and block.declarations[0][1:]
        == ("background-image", f"linear-gradient({PRESS_TINT}, {PRESS_TINT})")
    )


def jsx_value(text: str, start: int) -> tuple[int, str]:
    if text[start : start + 1] != "{":
        end = text.find(text[start : start + 1], start + 1)
        return end, text[start : end + 1]
    depth = 0
    for index in range(start, len(text)):
        depth += {"{": 1, "}": -1}.get(text[index], 0)
        if depth == 0:
            return index, text[start : index + 1]
    return len(text), text[start:]


def press_covered(attrs: str, text: str, roles: set[str], classes: set[str]) -> bool:
    if ROLE_PROP.search(attrs):
        literal = ROLE_LITERAL.search(text)
        if literal and next(group for group in literal.groups() if group is not None) in roles:
            return True
    for match in CLASS_PROP.finditer(text):
        _, expression = jsx_value(text, match.end())
        for literal in LITERAL_TEXT.finditer(expression):
            names = re.sub(r"\$\{[^}]*\}", " ", next(g for g in literal.groups() if g is not None))
            if classes.intersection(names.split()):
                return True
    return False


def press_tag_violations(path: Path, source: str) -> list[str]:
    found: list[str] = []
    roles, classes = press_rule_lists()
    for match in JSX_TAG.finditer(source):
        tag = match.group(1)
        if tag in JSX_NATIVE_PRESS:
            continue
        end, attrs = jsx_tag_end(source, match.end())
        text = source[match.end() : end]
        if PRESS_NONE.search(text):
            continue
        if ON_CLICK.search(attrs) and not press_covered(attrs, text, roles, classes):
            number = source.count("\n", 0, match.start()) + 1
            dynamic = bool(ROLE_PROP.search(attrs) and not ROLE_LITERAL.search(text))
            hint = " Write the role as a literal string." if dynamic else ""
            found.append(
                f"{path}:{number}: clickable <{tag}> gets no press feedback. "
                "Use <button> or <a href>, or a role from the central press rule in "
                f"{PRESS_FILE} ({', '.join(sorted(roles))}).{hint} "
                'Use data-press="none" only on a background surface that is not a control.'
            )
    return found


def ts_violations(path: Path, source: str) -> list[str]:
    found: list[str] = []
    allowed = path.as_posix() in RAF_ALLOWED
    for number, line in enumerate(source.splitlines(), start=1):
        if TS_TIMING.search(line):
            found.append(
                f"{path}:{number}: raw duration or curve in a transition or animation string. "
                "Read tokens with tokenTiming or use a CSS token."
            )
        if RAF_PATTERN.search(line) and not allowed:
            found.append(
                f"{path}:{number}: requestAnimationFrame outside {CAMERA_FILE}. "
                "Use a CSS transition, or add the file to RAF_ALLOWED in bin/check-motion.py."
            )
    return found


def in_scope(path: Path) -> bool:
    return (
        bool(path.parts)
        and path.parts[0] == "frontend"
        and not SKIPPED_DIRS.intersection(path.parts)
        and path.is_file()
    )


def violations(names: list[str]) -> list[str]:
    paths = [Path(name) for name in names if in_scope(Path(name))]
    parsed = {
        path: parse_css(path.read_text(encoding="utf-8"))
        for path in paths
        if path.suffix == ".css" and path.name not in CSS_SKIPPED_NAMES
    }
    stopped: set[str] = set()
    for blocks in parsed.values():
        stopped |= stopped_selectors(blocks)
    found: list[str] = []
    for path, blocks in parsed.items():
        found += css_violations(path, blocks, stopped)
        found += press_violations(path, blocks)
    for path in paths:
        if path.suffix == ".css":
            found += scale_token_violations(path, path.read_text(encoding="utf-8"))
    for path in paths:
        if path.suffix in TS_SUFFIXES and ".test." not in path.name:
            source = path.read_text(encoding="utf-8")
            found += ts_violations(path, source)
            if path.suffix == ".tsx":
                found += press_tag_violations(path, source)
    return found


def main() -> int:
    found = violations(sys.argv[1:])
    for entry in found:
        sys.stderr.write(entry + "\n")
    if found:
        sys.stderr.write(
            f"{len(found)} motion problem(s). See docs/standards/design.md section 7.\n"
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
