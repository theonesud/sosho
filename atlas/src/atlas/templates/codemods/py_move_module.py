import argparse
from pathlib import Path

from rope.base.fscommands import FileSystemCommands
from rope.base.project import Project
from rope.refactor.move import create_move


def main() -> None:
    parser = argparse.ArgumentParser(description="Move a Python module and update imports.")
    parser.add_argument("--src", required=True, help="Source module path relative to repo root.")
    parser.add_argument("--dst", required=True, help="Destination package path relative to root.")
    args = parser.parse_args()

    project = Project(str(Path.cwd()), ropefolder=None, fscommands=FileSystemCommands())
    try:
        src_res = project.get_resource(args.src)
        dst_res = project.get_resource(args.dst)
        changes = create_move(project, src_res).get_changes(dst_res)
        project.do(changes)
    finally:
        project.close()


if __name__ == "__main__":
    main()
