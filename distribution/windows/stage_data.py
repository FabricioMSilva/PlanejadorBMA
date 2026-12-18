import shutil
import sqlite3
import sys
from pathlib import Path
import re


BLOCKED_NAMES = {"cookies.sqlite", "logins.json", "key4.db", "credentials.json", "secrets.json"}
BLOCKED_SUFFIXES = {".key", ".pfx", ".p12", ".token", "-wal", "-shm", "-journal"}


def copy_data_tree(source: Path, destination: Path) -> int:
    if not source.is_dir():
        raise FileNotFoundError(f"Required data directory is missing: {source}")
    copied = 0
    for path in sorted(source.rglob("*")):
        if not path.is_file() or path.name == ".gitkeep":
            continue
        if path.name.casefold() in BLOCKED_NAMES or path.name.casefold().startswith(".env"):
            raise RuntimeError(f"Authentication material is not allowed in the installer payload: {path.name}")
        if any(path.name.casefold().endswith(suffix) for suffix in BLOCKED_SUFFIXES):
            raise RuntimeError(f"Authentication material is not allowed in the installer payload: {path.name}")
        if path.suffix.casefold() == ".pem" and re.search(
            rb"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----", path.read_bytes(), re.IGNORECASE,
        ):
            raise RuntimeError(f"A private key is not allowed in the installer payload: {path.name}")

        target = destination / path.relative_to(source)
        target.parent.mkdir(parents=True, exist_ok=True)
        if path.suffix.casefold() == ".db":
            source_uri = f"{path.resolve().as_uri()}?mode=ro"
            with sqlite3.connect(source_uri, uri=True) as source_db, sqlite3.connect(target) as target_db:
                source_db.backup(target_db)
        else:
            shutil.copy2(path, target)
        copied += 1
    if copied == 0:
        raise RuntimeError(f"Required data directory is empty: {source}")
    return copied


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("Usage: stage_data.py <project-root> <staging-root>")
    root, staging = map(Path, sys.argv[1:])
    for relative in (Path("database/catalogos"), Path("database/data")):
        count = copy_data_tree(root / relative, staging / relative)
        print(f"Staged {count} data file(s) from {relative.as_posix()}")


if __name__ == "__main__":
    main()