#!/usr/bin/env python3
import sys
from pathlib import Path

from agent_docs import run


def main() -> int:
    code, lines = run(Path(__file__).resolve().parent.parent)
    sys.stdout.write("\n".join(lines) + "\n")
    return code


if __name__ == "__main__":
    sys.exit(main())
