import re

Descriptor = tuple[str, str]

TS_SCHEME = "scip-typescript "
COUNTER = re.compile(r"\d+$")
IDENT = re.compile(r"[A-Za-z0-9_+\-$]+")
SCIP_KINDS = {7: "class", 11: "enum", 17: "function", 21: "interface", 26: "method", 55: "type"}


def split_header(symbol: str) -> str:
    parts = symbol.split(" ", 4)
    return parts[4] if len(parts) == 5 else ""


def read_name(text: str, pos: int) -> tuple[str, int]:
    if text[pos] == "`":
        out: list[str] = []
        pos += 1
        while pos < len(text):
            if text[pos] == "`":
                if text[pos + 1 : pos + 2] == "`":
                    out.append("`")
                    pos += 2
                    continue
                return "".join(out), pos + 1
            out.append(text[pos])
            pos += 1
        raise ValueError(f"unterminated escaped name in SCIP symbol: {text}")
    found = IDENT.match(text, pos)
    if found is None:
        raise ValueError(f"unreadable SCIP symbol: {text}")
    return found.group(0), found.end()


def closing(text: str, pos: int, close: str) -> tuple[str, int]:
    if pos < len(text) and text[pos] == "`":
        name, next_pos = read_name(text, pos)
        if next_pos < len(text) and text[next_pos] == close:
            return name, next_pos + 1
        end = text.find(close, next_pos)
        if end < 0:
            raise ValueError(f"unterminated descriptor in SCIP symbol: {text}")
        return text[pos:end], end + 1
    end = text.find(close, pos)
    if end < 0:
        raise ValueError(f"unterminated descriptor in SCIP symbol: {text}")
    return text[pos:end], end + 1


def descriptors(symbol: str) -> list[Descriptor]:
    text = split_header(symbol)
    out: list[Descriptor] = []
    pos = 0
    while pos < len(text):
        if text[pos] == "(":
            name, pos = closing(text, pos + 1, ")")
            out.append((name, "param"))
        elif text[pos] == "[":
            name, pos = closing(text, pos + 1, "]")
            out.append((name, "typeparam"))
        else:
            name, pos = read_name(text, pos)
            suffix = text[pos : pos + 1]
            if suffix == "(":
                _, pos = closing(text, pos + 1, ")")
                suffix = "()"
            pos += 1
            out.append((name, suffix))
            if suffix == "()" and text[pos - 1 : pos] != ".":
                raise ValueError(f"unreadable method descriptor in SCIP symbol: {symbol}")
    return out


def term_kind(found: list[Descriptor], scip_kind: int) -> str:
    kind = SCIP_KINDS.get(scip_kind)
    if any(s == ":" for _, s in found[:-1]):
        return "attribute"
    if kind in ("function", "method"):
        return kind
    return "attribute" if any(s == "#" for _, s in found[:-1]) else "variable"


def describe(symbol: str, scip_kind: int) -> tuple[str, str]:
    found = descriptors(symbol)
    if not found:
        return "module", symbol
    name, suffix = found[-1]
    if suffix == "()":
        return ("method" if any(s == "#" for _, s in found[:-1]) else "function"), name
    if suffix == "#":
        return SCIP_KINDS.get(scip_kind, "class"), name
    if suffix == ".":
        return term_kind(found, scip_kind), name
    if suffix == ":" and symbol.startswith(TS_SCHEME):
        return "property", COUNTER.sub("", name)
    return (suffix if suffix in ("param", "typeparam") else "module"), name
