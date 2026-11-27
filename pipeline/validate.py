"""Checks a build must pass before its files may be published.

A failed check stops the build and leaves the previously published data in
place, so a bad upstream response never reaches readers.
"""

from __future__ import annotations

from typing import Optional

# A refresh that loses more than this share of counted publications is more
# likely an upstream outage or a partial fetch than real change.
MAX_SHRINK = 0.10


class ValidationError(Exception):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


def check(records: list[dict], themes: list[dict], raw_count: int) -> None:
    problems: list[str] = []
    ids = [r["id"] for r in records]
    by_id = {r["id"]: r for r in records}
    theme_ids = {t["id"] for t in themes}

    if len(ids) != len(set(ids)):
        problems.append("duplicate record ids")
    if len(records) != raw_count:
        problems.append(f"{raw_count} raw works became {len(records)} records; every raw work must be kept")

    for r in records:
        rid = r["id"]
        if r["counted"]:
            if r["kind"] != "publication" or r["duplicate_of"]:
                problems.append(f"{rid}: only unmerged publications may be counted")
            if not isinstance(r["year"], int):
                problems.append(f"{rid}: counted record has no year")
            if r["theme_id"] not in theme_ids:
                problems.append(f"{rid}: theme {r['theme_id']!r} is not defined")
        for ref in [r["duplicate_of"], r["about_id"], *r["version_ids"], *r["companion_ids"]]:
            if ref is not None and ref not in by_id:
                problems.append(f"{rid}: points at missing record {ref}")
        if r["duplicate_of"] and rid not in by_id[r["duplicate_of"]]["version_ids"]:
            problems.append(f"{rid}: duplicate link is one-way")
        if r["about_id"] and rid not in by_id[r["about_id"]]["companion_ids"]:
            problems.append(f"{rid}: companion link is one-way")

    counted = sum(1 for r in records if r["counted"])
    if counted == 0:
        problems.append("no publications to show")
    if sum(t["count"] for t in themes) != counted:
        problems.append("theme counts do not add up to the counted publications")

    if problems:
        raise ValidationError(problems)


def check_shrink(previous_manifest: Optional[dict], counted: int) -> None:
    if not previous_manifest:
        return
    before = previous_manifest["counts"]["publications"]
    if before and (before - counted) / before > MAX_SHRINK:
        raise ValidationError(
            [
                f"counted publications fell from {before} to {counted} "
                f"(more than {MAX_SHRINK:.0%}); rerun with --allow-shrink if this is expected"
            ]
        )
