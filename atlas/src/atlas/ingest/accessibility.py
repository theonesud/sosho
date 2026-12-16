import re
from pathlib import Path

import duckdb

from atlas.config import Config
from atlas.ingest.files import copy_rows, walk_files

Row = tuple[str, str, str, int, str]

IMG_TAG = re.compile(r"<img\b[^>]*>", re.IGNORECASE)
NON_INTERACTIVE_CLICK = re.compile(r"<(div|span)\b([^>]*\bonClick\s*=[^>]*)>")
POS_TABINDEX = re.compile(
    r"\btabIndex\s*=\s*(?:\{\s*([1-9]\d*)\s*\}|[\"']([1-9]\d*)[\"'])", re.IGNORECASE
)
AUTOFOCUS = re.compile(r"\bautoFocus\b", re.IGNORECASE)


def _is_test(rel: str) -> bool:
    name = rel.rsplit("/", 1)[-1]
    return (
        "/tests/" in f"/{rel}/" or name.startswith("test_") or ".test." in name or ".spec." in name
    )


def ingest(con: duckdb.DuckDBPyConnection, root: Path, config: Config) -> int:
    rows: list[Row] = []
    for rel in walk_files(root, config):
        if _is_test(rel) or not rel.endswith((".tsx", ".jsx", ".html")):
            continue
        text = (root / rel).read_text(encoding="utf-8", errors="replace")
        for idx, line in enumerate(text.splitlines(), start=1):
            rows.extend(
                ("img_missing_alt", "warning", rel, idx, "<img> missing alt attribute")
                for tag in IMG_TAG.findall(line)
                if "alt=" not in tag.lower()
            )
            for elem, attrs in NON_INTERACTIVE_CLICK.findall(line):
                lower = attrs.lower()
                if "role=" not in lower and "onkeydown=" not in lower and "onkeyup=" not in lower:
                    rows.append(
                        (
                            "clickable_non_interactive",
                            "warning",
                            rel,
                            idx,
                            f"<{elem}> with onClick lacks role or keyboard handler",
                        )
                    )
            tab = POS_TABINDEX.search(line)
            if tab:
                val = tab.group(1) or tab.group(2) or ""
                rows.append(("positive_tabindex", "warning", rel, idx, f"Positive tabIndex={val}"))
            if AUTOFOCUS.search(line):
                rows.append(
                    ("autofocus_usage", "warning", rel, idx, "autoFocus steals initial focus")
                )
    copy_rows(con, "a11y_issues", rows)
    return len(rows)
