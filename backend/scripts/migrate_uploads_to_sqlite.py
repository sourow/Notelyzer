"""Migrate legacy upload directories and usage.jsonl into SQLite idempotently."""
import argparse
import json
import re
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from service import db, document_repository, document_service


def _source_for(folder):
    for candidate in folder.iterdir():
        if candidate.is_file() and candidate.name.startswith("source."):
            kind = {
                "pdf": "pdf", "jpg": "jpeg", "jpeg": "jpeg", "png": "png", "webp": "webp",
            }.get(candidate.suffix.lstrip("."))
            if kind:
                return candidate.read_bytes(), document_service.content_type_for(kind)
    return b"", "application/octet-stream"


def migrate_uploads(root, usage_file=None, dry_run=False, *, owner_email=None):
    user_id = None
    if not dry_run:
        if not owner_email:
            raise ValueError("An existing account must be specified with --owner-email")
        with db.transaction() as connection:
            account = connection.execute(
                "SELECT id FROM users WHERE email=?", (owner_email.strip().casefold(),),
            ).fetchone()
        if account is None:
            raise ValueError("The specified owner account does not exist")
        user_id = account["id"]

    root = Path(root)
    migrated = skipped = usage_rows = 0
    if root.is_dir():
        for folder in sorted(root.iterdir()):
            if not folder.is_dir() or not re.fullmatch(r"[0-9a-f]{12}", folder.name):
                continue
            sidecar = folder / "pages.json"
            if not sidecar.is_file():
                continue
            payload = json.loads(sidecar.read_text(encoding="utf-8"))
            if db.migration_complete(f"document:{folder.name}"):
                skipped += 1
                continue
            if not dry_run:
                source_bytes, mime = _source_for(folder)
                if not document_repository.import_document(
                    folder.name, payload, source_bytes, mime, user_id=user_id,
                ):
                    skipped += 1
                    continue
            migrated += 1

    if usage_file and Path(usage_file).is_file() and not db.migration_complete(f"usage:{usage_file}"):
        with Path(usage_file).open(encoding="utf-8") as source:
            rows = (json.loads(line) for line in source if line.strip())
            if dry_run:
                usage_rows = sum(1 for _ in rows)
            else:
                usage_rows = document_repository.import_usage(rows, f"usage:{usage_file}", user_id=user_id)
    return {"documents_migrated": migrated, "documents_skipped": skipped, "usage_rows": usage_rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=document_service.UPLOADS_ROOT)
    parser.add_argument("--usage-file", type=Path, default=None)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--owner-email", help="Existing account for imported documents and usage")
    args = parser.parse_args()
    try:
        result = migrate_uploads(args.root, args.usage_file, args.dry_run, owner_email=args.owner_email)
    except ValueError as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
