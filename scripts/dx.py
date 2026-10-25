"""Portable entrypoints shared by Poe tasks and filename-aware Git hooks."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
QML = ROOT / "app" / "qml"


def run(command: list[str], cwd: Path = ROOT) -> int:
    return subprocess.run(command, cwd=cwd, check=False).returncode


def source_files(names: list[str]) -> list[Path]:
    paths = [Path(name).resolve() for name in names]
    for path in paths:
        if not path.is_relative_to(ROOT) or not path.is_file():
            raise ValueError(f"Expected a source file inside the repository: {path}")
    return paths


def javascript(task: str, names: list[str]) -> int:
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if npm is None:
        raise RuntimeError("Install Node.js 24.19+ and npm, then run setup.ps1.")
    arguments = [str(path) for path in source_files(names)]
    if not arguments and task in {"format", "format:check", "lint", "lint:fix"}:
        arguments = [str(ROOT) if task.startswith("format") else "."]
    return run([npm, "run", task, "--", *arguments], BACKEND)


def qml(task: str, names: list[str]) -> int:
    import PySide6

    assert PySide6.__file__ is not None
    package = Path(PySide6.__file__).resolve().parent
    tool = "qmllint" if task == "lint" else "qmlformat"
    executable = package / (f"{tool}.exe" if os.name == "nt" else f"{tool}")
    if not executable.is_file():
        raise RuntimeError(f"Qt tool missing from the Python environment: {executable}")
    paths = source_files(names) if names else sorted(QML.rglob("*.qml"))
    if not paths:
        return 0
    if task == "lint":
        return run([str(executable), "--max-warnings", "0", "-I", str(QML), *map(str, paths)], QML)
    status = 0
    for path in paths:
        result = subprocess.run(
            [str(executable), "--newline", "unix", str(path)],
            cwd=QML,
            capture_output=True,
            check=False,
        )
        # Native Windows stdout can translate LF even with Qt's unix setting.
        formatted = result.stdout.replace(b"\r\n", b"\n")
        if result.returncode:
            sys.stderr.buffer.write(result.stderr)
            status = 1
        elif formatted != path.read_bytes():
            if task == "format":
                path.write_bytes(formatted)
                print(f"Formatted {path.relative_to(ROOT)}")
            else:
                print(f"Would reformat {path.relative_to(ROOT)}")
                status = 1
    return status


def hygiene(names: list[str]) -> int:
    paths = [str(path) for path in source_files(names)]
    status = 0
    commands = [
        ["trailing-whitespace-fixer", "--markdown-linebreak-ext=md"],
        ["end-of-file-fixer"],
        ["check-merge-conflict"],
    ]
    for command in commands:
        executable = shutil.which(command[0])
        if executable is None:
            raise RuntimeError("Missing development tools; run uv sync --locked.")
        status |= run([executable, *command[1:], *paths])
    return status


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="group", required=True)
    for group, tasks in {
        "js": [
            "format",
            "format:check",
            "lint",
            "lint:fix",
            "typecheck",
            "test",
            "prepare:runtime",
        ],
        "qml": ["format", "format:check", "lint"],
    }.items():
        child = subparsers.add_parser(group)
        child.add_argument("task", choices=tasks)
        child.add_argument("files", nargs="*")
    child = subparsers.add_parser("hygiene")
    child.add_argument("files", nargs="+")
    args = parser.parse_args()
    try:
        if args.group == "js":
            return javascript(args.task, args.files)
        if args.group == "qml":
            return qml(args.task, args.files)
        return hygiene(args.files)
    except (OSError, ValueError, RuntimeError) as error:
        print(error, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
