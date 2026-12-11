import argparse
from pathlib import Path
from typing import override

import libcst as cst


class RenameIdentifier(cst.CSTTransformer):
    def __init__(self, old: str, new: str) -> None:
        self.old = old
        self.new = new

    @override
    def leave_Name(self, original_node: cst.Name, updated_node: cst.Name) -> cst.Name:
        if original_node.value == self.old:
            return updated_node.with_changes(value=self.new)
        return updated_node


def main() -> None:
    parser = argparse.ArgumentParser(description="Rename a Python identifier with libcst.")
    parser.add_argument("--old", required=True, help="Existing identifier name.")
    parser.add_argument("--new", required=True, help="New identifier name.")
    parser.add_argument("paths", nargs="+", help="Python files to transform.")
    args = parser.parse_args()

    transformer = RenameIdentifier(args.old, args.new)
    for raw in args.paths:
        path = Path(raw)
        tree = cst.parse_module(path.read_text(encoding="utf-8"))
        updated = tree.visit(transformer)
        if updated.code != tree.code:
            path.write_text(updated.code, encoding="utf-8")


if __name__ == "__main__":
    main()
