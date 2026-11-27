"""Command line: select | fetch | build | refresh.

  select   Draw the collection's members once and save them to collection/collection.json.
  fetch    Download the members' current metadata into a new raw snapshot.
  build    Turn the newest (or a named) raw snapshot into the files the site serves.
  refresh  fetch, then build: what a scheduled job runs.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from . import openalex
from .normalize import FLAG_MESSAGES, normalize_snapshot
from .validate import ValidationError, check, check_fetch, check_shrink

ROOT = Path(__file__).resolve().parent.parent
COLLECTION_FILE = ROOT / "collection" / "collection.json"
RAW_DIR = ROOT / "data" / "raw"
OUT_DIR = ROOT / "web" / "public" / "data"
SCHEMA_VERSION = 1


# --- Files ------------------------------------------------------------------


def to_json(value: object, compact: bool = False) -> bytes:
    if compact:
        text = json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    else:
        text = json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True)
    return (text + "\n").encode("utf-8")


def write_atomic(path: Path, data: bytes) -> None:
    """Write via a temp file and rename, so a reader never sees half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def write_json(path: Path, value: object) -> None:
    write_atomic(path, to_json(value))


def write_addressed(out: Path, stem: str, value: object) -> dict:
    """Write `<stem>.<hash>.json`: a new version gets a new name, never overwriting a cached one."""
    data = to_json(value, compact=True)
    digest = hashlib.sha256(data).hexdigest()
    name = f"{stem}.{digest[:16]}.json"
    write_atomic(out / name, data)
    return {"path": name, "sha256": digest}


def read_json(path: Path) -> Optional[dict]:
    return json.loads(path.read_text("utf-8")) if path.exists() else None


def load_collection() -> dict:
    return json.loads(COLLECTION_FILE.read_text("utf-8"))


def latest_snapshot() -> Path:
    snapshots = sorted(p for p in RAW_DIR.iterdir() if (p / "fetch.json").exists())
    if not snapshots:
        sys.exit("no raw snapshots; run `python -m pipeline fetch` first")
    return snapshots[-1]


# --- Commands ---------------------------------------------------------------


def cmd_select(args: argparse.Namespace) -> None:
    collection = load_collection()
    if collection.get("members") and not args.force:
        sys.exit("collection already has members; pass --force to redraw them")
    source = collection["source"]
    members = openalex.sample_ids(source["filter"], source["sample_size"], source["seed"])
    collection["members"] = sorted(members)
    collection["selected_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    write_json(COLLECTION_FILE, collection)
    print(f"selected {len(members)} members")


def cmd_fetch(args: argparse.Namespace) -> Path:
    collection = load_collection()
    requested = collection["members"]
    fetched_at = datetime.now(timezone.utc)
    works = list(openalex.fetch_works(requested))
    returned = {openalex.short_id(w["id"]) for w in works}
    snapshot = RAW_DIR / fetched_at.strftime("%Y%m%dT%H%M%SZ")
    snapshot.mkdir(parents=True)
    with gzip.open(snapshot / "works.jsonl.gz", "wt", encoding="utf-8") as fh:
        for work in sorted(works, key=lambda w: w["id"]):
            fh.write(json.dumps(work, ensure_ascii=False, sort_keys=True) + "\n")
    write_json(
        snapshot / "fetch.json",
        {
            "fetched_at": fetched_at.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "source": "OpenAlex works API",
            "requested": len(requested),
            "returned": len(works),
            # Members OpenAlex no longer returns (deleted, or merged into another ID).
            "missing_ids": sorted(set(requested) - returned),
        },
    )
    print(f"snapshot {snapshot.name}: {len(works)}/{len(requested)} works")
    return snapshot


def cmd_build(args: argparse.Namespace) -> None:
    snapshot = RAW_DIR / args.snapshot if args.snapshot else latest_snapshot()
    out = Path(args.out) if args.out else OUT_DIR
    collection = load_collection()
    fetch_meta = json.loads((snapshot / "fetch.json").read_text("utf-8"))
    with gzip.open(snapshot / "works.jsonl.gz", "rt", encoding="utf-8") as fh:
        works = [json.loads(line) for line in fh]

    records, themes = normalize_snapshot(works, collection["max_themes"])
    counted = [r for r in records if r["counted"]]
    try:
        check(records, themes, raw_count=len(works))
        if not args.allow_missing:
            check_fetch(fetch_meta)
        if not args.allow_shrink:
            check_shrink(read_json(out / "manifest.json"), len(counted))
    except ValidationError as err:
        print("build refused; published data left unchanged:", file=sys.stderr)
        for problem in err.problems:
            print(f"  - {problem}", file=sys.stderr)
        sys.exit(1)

    companions = [r for r in records if r["kind"] == "companion"]
    flag_counts: dict[str, int] = {}
    for record in records:
        for flag in record["flags"]:
            flag_counts[flag] = flag_counts.get(flag, 0) + 1
    years = sorted(r["year"] for r in counted)

    files = {
        "publications": write_addressed(out, "publications", {"schema_version": SCHEMA_VERSION, "records": records}),
        "themes": write_addressed(out, "themes", {"schema_version": SCHEMA_VERSION, "themes": themes}),
    }
    # The manifest goes last: it names the files above, so readers only ever
    # see a manifest whose data files are already in place.
    write_json(
        out / "manifest.json",
        {
            "schema_version": SCHEMA_VERSION,
            "collection": {k: collection[k] for k in ("id", "title", "description", "source", "selected_at")},
            "snapshot": {"id": snapshot.name, **fetch_meta},
            "counts": {
                "records": len(records),
                "publications": len(counted),
                "duplicates_merged": sum(1 for r in records if r["duplicate_of"]),
                "companions": len(companions),
                "companions_linked": sum(1 for r in companions if r["about_id"]),
            },
            "years": [years[0], years[-1]],
            "flags": {
                code: {"count": flag_counts[code], "message": FLAG_MESSAGES[code]}
                for code in sorted(flag_counts)
            },
            "files": files,
        },
    )
    # Locally, older versions live on in git history, so only the current files
    # are kept. In production the publish step keeps them for readers who still
    # hold the previous manifest (see AWS-PLAN.md).
    current = {f["path"] for f in files.values()}
    for stale in [*out.glob("publications*.json"), *out.glob("themes*.json")]:
        if stale.name not in current:
            stale.unlink()
    print(f"built {len(counted)} publications ({len(records)} records) from {snapshot.name} into {out}")


def main(argv: Optional[list[str]] = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m pipeline", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    select = sub.add_parser("select")
    select.add_argument("--force", action="store_true")
    sub.add_parser("fetch")
    for name in ("build", "refresh"):
        p = sub.add_parser(name)
        p.add_argument("--snapshot", help="raw snapshot directory name (default: newest)")
        p.add_argument("--out", help=f"output directory (default: {OUT_DIR.relative_to(ROOT)})")
        p.add_argument("--allow-shrink", action="store_true", help="accept a large drop in counted publications")
        p.add_argument("--allow-missing", action="store_true", help="accept members OpenAlex no longer returns")
    args = parser.parse_args(argv)

    if args.command == "select":
        cmd_select(args)
    elif args.command == "fetch":
        cmd_fetch(args)
    elif args.command == "build":
        cmd_build(args)
    else:
        args.snapshot = cmd_fetch(args).name
        cmd_build(args)


if __name__ == "__main__":
    main()
