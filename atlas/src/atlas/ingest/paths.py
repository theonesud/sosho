import re

PLACEHOLDER = re.compile(r"\$\{[^}]*\}|\{[^}]*\}")


def normalize(path: str, strip_prefix: str | None = None) -> str:
    cleaned = path.split("?", 1)[0].split("#", 1)[0]
    cleaned = PLACEHOLDER.sub("{param}", cleaned)
    if strip_prefix and (cleaned == strip_prefix or cleaned.startswith(strip_prefix + "/")):
        cleaned = cleaned[len(strip_prefix) :]
    cleaned = cleaned.rstrip("/")
    return cleaned or "/"


def join(*parts: str) -> str:
    joined = "".join(part for part in parts if part)
    return "/" + joined.strip("/") if joined.strip("/") else ""
