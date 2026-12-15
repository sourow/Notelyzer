"""Migrate legacy upload directories and usage.jsonl into SQLite idempotently."""
import argparse
import json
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


def migrate_uploads(root, usage_file=None, dry_run=False):
    root = Path(root)
    migrated = skipped = usage_rows = 0
    if root.is_dir():
        for folder in sorted(root.iterdir()):
            if not folder.is_dir() or len(folder.name) != 12 or not folder.name.islower():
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
                document_repository.ensure_document(folder.name, payload, source_bytes, mime)
                db.mark_migration_complete(f"document:{folder.name}")
            migrated += 1

    if usage_file and Path(usage_file).is_file() and not db.migration_complete(f"usage:{usage_file}"):
        with Path(usage_file).open(encoding="utf-8") as source:
            for line in source:
                if not line.strip():
                    continue
                usage_rows += 1
                if not dry_run:
                    document_repository.record_usage(json.loads(line))
        if not dry_run:
            db.mark_migration_complete(f"usage:{usage_file}")
    return {"documents_migrated": migrated, "documents_skipped": skipped, "usage_rows": usage_rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=document_service.UPLOADS_ROOT)
    parser.add_argument("--usage-file", type=Path, default=None)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    result = migrate_uploads(args.root, args.usage_file, args.dry_run)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
