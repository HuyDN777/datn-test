"""Inspect Finora's local upload volume. Dry-run by default."""

import argparse
from collections import Counter
import hashlib
from heapq import nsmallest
import json
from pathlib import Path
import re
import stat
import subprocess
import time
from urllib.parse import unquote

MEDIA_DIRS = ("avatars", "group-messages", "receipts")
REFERENCE_COLUMNS = {
    "attachments": ("storage_key",),
    "child_chores": ("proof_image_key",),
    "child_spend_requests": ("image_key",),
    "child_wallets": ("avatar_key",),
    "group_expenses": ("receipt_key",),
    "group_message_attachments": ("file_key", "storage_key", "thumbnail_key"),
    "groups": ("avatar_key",),
    "receipts": ("image_url", "storage_key"),
    "transactions": ("receipt_url", "uploaded_receipt_path"),
    "user_profiles": ("avatar_key",),
    "users": ("avatar_url",),
}
REQUIRED = {("group_message_attachments", "file_key"), ("receipts", "image_url"),
            ("transactions", "receipt_url"), ("users", "avatar_url")}
VARIANT = re.compile(r"([a-zA-Z0-9_-]+\.(?:jpe?g|png|gif|webp))\.v[0-9a-f]+-[0-9a-f]+-[0-9a-f]+\.(?:jpg|png)")
TEMPORARY = re.compile(r"\.image-\d+\.tmp")


def reference_names(command):
    # Use a single read-only snapshot, including soft-deleted rows.
    statements = []
    for table, columns in REFERENCE_COLUMNS.items():
        for column in columns:
            kind = "required" if (table, column) in REQUIRED else "optional"
            statements.append(f"""
              SELECT COALESCE(
                (SELECT format('SELECT to_json(%I)::text FROM core.%I WHERE %I IS NOT NULL',
                               column_name, table_name, column_name)
                 FROM information_schema.columns
                 WHERE table_schema='core' AND table_name='{table}' AND column_name='{column}'),
                'SELECT ''{kind}''') AS sql
            """)
    sql = "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"
    # Optional columns vary across deployed schema versions.
    sql += "\nUNION ALL\n".join(statements) + "\n\\gexec\nCOMMIT;\n"
    result = subprocess.run([*command, "-XqAt", "-v", "ON_ERROR_STOP=1"], input=sql,
                            text=True, encoding="utf-8", capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError("PostgreSQL reference inventory failed")
    names = set()
    for line in result.stdout.splitlines():
        if line == "required":
            raise RuntimeError("PostgreSQL media reference schema is incomplete")
        if line == "optional":
            continue
        value = json.loads(line)
        names.update(re.findall(r"[A-Za-z0-9_.-]+", unquote(unquote(value))))
    return names


def directory(path):
    return not path.is_symlink() and path.is_dir()


def file_state(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISREG(info.st_mode):
        return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns
    return None


def entries(root, cursor, limit):
    def candidates():
        for name in MEDIA_DIRS:
            for folder in (root / name, root / name / ".thumbnails"):
                if not directory(root / name) or not directory(folder):
                    continue
                for path in folder.iterdir():
                    key = hashlib.sha256(path.relative_to(root).as_posix().encode()).hexdigest()
                    if key > cursor and file_state(path) is not None:
                        yield key, path

    return nsmallest(limit, candidates())


def classify(path, references, cutoff):
    state = file_state(path)
    if state is None:
        return "changed"
    if path.name in references:
        return "referenced"
    if max(state[-2:]) > cutoff:
        return "within_grace"
    if path.parent.name != ".thumbnails":
        return "source_review_only"
    if TEMPORARY.fullmatch(path.name):
        return "abandoned_temp"
    variant = VARIANT.fullmatch(path.name)
    if variant:
        source = variant.group(1)
        if source in references:
            return "referenced"
        original = path.parent.parent / source
        if original.exists() or original.is_symlink():
            return "source_present"
        return "orphan_variant"
    return "legacy_review_only"


def inventory(root, command, cutoff, limit, cursor, apply=False):
    references = reference_names(command)
    batch = entries(root, cursor, limit)
    counts = Counter()
    removable = []
    for key, path in batch:
        state = file_state(path)
        kind = classify(path, references, cutoff)
        counts[kind] += 1
        if apply and state and kind in {"abandoned_temp", "orphan_variant"}:
            removable.append((path, state, kind))
    if removable:
        references = reference_names(command)
        for path, state, kind in removable:
            if (directory(path.parent.parent) and directory(path.parent)
                    and classify(path, references, cutoff) == kind and file_state(path) == state):
                path.unlink(missing_ok=True)
                counts["removed"] += 1
    return {"mode": "apply" if apply else "dry-run", "scanned": len(batch),
            "next_cursor": batch[-1][0] if len(batch) == limit else None, "counts": dict(counts)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upload_root", type=Path)
    parser.add_argument("--postgres-container", help="Use psql via docker exec instead of the local psql")
    parser.add_argument("--database")
    parser.add_argument("--user")
    parser.add_argument("--grace-hours", type=int, default=72)
    parser.add_argument("--limit", type=int, default=100)
    parser.add_argument("--after", default="", help="Cursor from the previous batch")
    parser.add_argument("--delete-sidecars", action="store_true",
                        help="Collect eligible generated sidecars with media writers stopped")
    args = parser.parse_args()
    if not directory(args.upload_root) or not 1 <= args.limit <= 500 or args.grace_hours < 24:
        parser.error("Use an existing upload directory, batch of 1–500 and grace of at least 24 hours")
    if args.after and not re.fullmatch(r"[0-9a-f]{64}", args.after):
        parser.error("Invalid inventory cursor")
    command = (["docker", "exec", "-i", args.postgres_container, "psql"]
               if args.postgres_container else ["psql"])
    for option, value in (("--dbname", args.database), ("--username", args.user)):
        if value:
            command.append(f"{option}={value}")
    try:
        cutoff = time.time_ns() - args.grace_hours * 3600 * 10**9
        report = inventory(args.upload_root.resolve(), command, cutoff, args.limit,
                           args.after, args.delete_sidecars)
    except (OSError, RuntimeError, ValueError):
        parser.exit(1, "Media inventory failed. Check volume access and the PostgreSQL schema/connection.\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
