"""Turn raw OpenAlex works into the records the explorer serves.

Pure functions only: no I/O, no clock. The same raw snapshot always produces
the same output, so a rebuild can be diffed and audited.
"""

from __future__ import annotations

import html
import re
from collections import Counter, defaultdict
from typing import Optional

from .openalex import short_id

# --- Record types -----------------------------------------------------------

# Standalone scholarly outputs. These are what the visualization counts.
PUBLICATION_TYPES = {
    "article": "Article",
    "review": "Review",
    "preprint": "Preprint",
    "conference-abstract": "Conference abstract",
    "conference-paper": "Conference paper",
    "book-chapter": "Book chapter",
    "book": "Book",
    "dissertation": "Dissertation",
    "dataset": "Dataset",
    "report": "Report",
    "letter": "Letter",
    "other": "Other",
}

# Records *about* another work: reviews of it, corrections, covers, comments.
# Counting them would inflate a topic with one paper's paperwork, so they are
# kept and linked to their subject instead of counted.
COMPANION_TYPES = {
    "peer-review": "Peer review",
    "erratum": "Correction",
    "paratext": "Cover or front matter",
    "editorial": "Editorial comment",
    "retraction": "Retraction notice",
    "supplementary-materials": "Supplementary material",
}

# Title shapes used by companion records to name the work they are about.
# Order matters: the first match wins.
COMPANION_TITLE_PATTERNS = [
    re.compile(r"^reviewer #\d+ \(public reviews?\)\s*:\s*(?P<t>.+)$", re.I),
    re.compile(r"^(?:decision letter|review|prereview)\b\s*(?:for|of)?\s*:?\s*(?P<t>.+)$", re.I),
    re.compile(r"^(?:author response|author reply to peer reviews of|elife assessment)\s*:?\s*(?P<t>.+)$", re.I),
    re.compile(r"^faculty opinions recommendation of\s+(?P<t>.+)$", re.I),
    re.compile(r"^(?:correction|corrigendum|erratum|retraction(?: note)?|front cover|back cover|cover image)\s*:\s*(?P<t>.+)$", re.I),
    re.compile(r"^(?:editorial comment to|comment on)\s+(?P<t>.+)$", re.I),
]

# DOIs that extend another DOI, e.g. 10.1002/eji.202149216/v1/decision1.
DOI_SUFFIX = re.compile(r"^(?P<base>10\.\d{4,9}/[^/]+)/(?:v\d+/)?(?:decision|review|reply|response)\d*", re.I)

LOW_TOPIC_CONFIDENCE = 0.5
MIN_ABSTRACT_CHARS = 80
OTHER_THEME_ID = "other"
UNCLASSIFIED_THEME_ID = "unclassified"

FLAG_MESSAGES = {
    "missing_abstract": "The source has no abstract for this record.",
    "missing_doi": "No DOI is registered, so the record cannot be cross-checked against publisher metadata.",
    "missing_venue": "The source does not say where this was published.",
    "low_topic_confidence": "The topic was assigned automatically with low confidence; treat it as a hint.",
    "no_topic": "The source has not assigned a topic.",
    "date_may_be_year_only": "Only the year is reliable; the source date is January 1, which usually stands in for an unknown day.",
    "non_english": "Not written in English.",
    "retracted": "This work has been retracted.",
    "merged_versions": "Several records describe this same work; they were merged and are listed under Versions.",
    "untitled": "The source has no title for this record.",
    "unrecognized_type": "The source reported a record type this pipeline does not recognize.",
    "unlinked_companion": "This record is about another work that is not in the collection.",
}


# --- Text helpers -----------------------------------------------------------

TAG = re.compile(r"<[^>]+>")
SPACE = re.compile(r"\s+")


def clean_text(value: Optional[str]) -> Optional[str]:
    """Strip markup and collapse whitespace; empty strings become None."""
    if not value:
        return None
    text = SPACE.sub(" ", html.unescape(TAG.sub(" ", value))).strip()
    return text or None


def title_key(title: Optional[str]) -> str:
    """Comparison key for matching the same title written differently."""
    if not title:
        return ""
    text = clean_text(title) or ""
    text = text.lower().replace("‐", "-").replace("‑", "-")
    text = re.sub(r"[‘’“”\"'`]", "", text)
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def rebuild_abstract(inverted: Optional[dict]) -> Optional[str]:
    """OpenAlex ships abstracts as {word: [positions]}; put the words back in order."""
    if not inverted:
        return None
    positions = [(pos, word) for word, spots in inverted.items() for pos in spots]
    text = clean_text(" ".join(word for _, word in sorted(positions)))
    if not text or len(text) < MIN_ABSTRACT_CHARS:
        return None
    return text


def bare_doi(doi: Optional[str]) -> Optional[str]:
    if not doi:
        return None
    return re.sub(r"^https?://(dx\.)?doi\.org/", "", doi.strip(), flags=re.I).lower() or None


# --- Single record ----------------------------------------------------------


def normalize_work(work: dict) -> dict:
    """Map one OpenAlex work to an explorer record (relationships come later)."""
    raw_type = work.get("type") or "other"
    if raw_type in COMPANION_TYPES:
        kind, type_label = "companion", COMPANION_TYPES[raw_type]
    else:
        kind, type_label = "publication", PUBLICATION_TYPES.get(raw_type, "Other")

    flags: list[str] = []
    if raw_type not in PUBLICATION_TYPES and raw_type not in COMPANION_TYPES:
        flags.append("unrecognized_type")

    title = clean_text(work.get("title") or work.get("display_name"))
    if not title:
        flags.append("untitled")

    abstract = rebuild_abstract(work.get("abstract_inverted_index"))
    if abstract is None and kind == "publication":
        flags.append("missing_abstract")

    doi = bare_doi(work.get("doi"))
    if doi is None:
        flags.append("missing_doi")

    location = work.get("primary_location") or {}
    source = location.get("source") or {}
    venue = clean_text(source.get("display_name")) or clean_text(location.get("raw_source_name"))
    if venue is None:
        flags.append("missing_venue")

    date = work.get("publication_date")
    date_precision = "day"
    if date and date.endswith("-01-01"):
        date_precision = "year"
        flags.append("date_may_be_year_only")

    topic = None
    primary = work.get("primary_topic")
    if primary:
        topic = {
            "id": short_id(primary["id"]),
            "name": primary["display_name"],
            "score": round(float(primary.get("score") or 0), 3),
            "subfield": (primary.get("subfield") or {}).get("display_name"),
        }
        if topic["score"] < LOW_TOPIC_CONFIDENCE:
            flags.append("low_topic_confidence")
    elif kind == "publication":
        flags.append("no_topic")

    language = work.get("language")
    if language and language != "en":
        flags.append("non_english")
    if work.get("is_retracted"):
        flags.append("retracted")

    open_access = work.get("open_access") or {}
    ids = work.get("ids") or {}
    authorships = work.get("authorships") or []

    return {
        "id": short_id(work["id"]),
        "kind": kind,
        "type": raw_type,
        "type_label": type_label,
        "title": title,
        "year": work.get("publication_year"),
        "date": date,
        "date_precision": date_precision,
        "venue": venue,
        "venue_type": source.get("type"),
        "doi": doi,
        "pmid": short_id(ids["pmid"]) if ids.get("pmid") else None,
        "url": location.get("landing_page_url") or (f"https://doi.org/{doi}" if doi else None),
        "openalex_url": work["id"],
        "open_access_url": open_access.get("oa_url") if open_access.get("is_oa") else None,
        "authors": [
            {
                "name": clean_text((a.get("author") or {}).get("display_name")) or clean_text(a.get("raw_author_name")) or "Unknown author",
                "orcid": (a.get("author") or {}).get("orcid"),
            }
            for a in authorships
        ],
        "authors_truncated": bool(work.get("is_authors_truncated")),
        "abstract": abstract,
        "language": language,
        "topic": topic,
        "theme_id": None,
        "keywords": [k["display_name"] for k in (work.get("keywords") or [])[:6]],
        "cited_by_count": work.get("cited_by_count") or 0,
        "retracted": bool(work.get("is_retracted")),
        "source_updated": (work.get("updated_date") or "")[:10] or None,
        "counted": kind == "publication",
        "duplicate_of": None,
        "version_ids": [],
        "about_id": None,
        "about_title": None,
        "companion_ids": [],
        "flags": flags,
    }


# --- Relationships ----------------------------------------------------------


def companion_subject(title: Optional[str]) -> Optional[str]:
    """For a companion title like 'Correction: X', return 'X'."""
    text = clean_text(title)
    if not text:
        return None
    for pattern in COMPANION_TITLE_PATTERNS:
        match = pattern.match(text)
        if match:
            return match.group("t").strip().strip("\"“”")
    return None


def _version_rank(record: dict) -> tuple:
    """Prefer the peer-reviewed version with a DOI and the most citations."""
    return (
        record["type"] != "preprint",
        record["doi"] is not None,
        record["abstract"] is not None,
        record["cited_by_count"],
        record["id"],
    )


def merge_duplicates(records: list[dict]) -> None:
    """Collapse records describing the same work (same DOI, or same title within two years).

    The best version stays counted; the others point at it with duplicate_of.
    """
    publications = [r for r in records if r["kind"] == "publication" and r["title"]]
    groups: dict[str, list[dict]] = defaultdict(list)
    for record in publications:
        groups[title_key(record["title"])].append(record)
    by_doi: dict[str, list[dict]] = defaultdict(list)
    for record in publications:
        if record["doi"]:
            by_doi[record["doi"]].append(record)

    seen: set[str] = set()
    for group in list(groups.values()) + list(by_doi.values()):
        members = [r for r in group if r["id"] not in seen]
        if len(members) < 2:
            continue
        years = [r["year"] for r in members if r["year"]]
        if years and max(years) - min(years) > 2:
            continue
        keep = max(members, key=_version_rank)
        for record in members:
            seen.add(record["id"])
            if record is keep:
                continue
            record["duplicate_of"] = keep["id"]
            record["counted"] = False
            keep["version_ids"].append(record["id"])
        keep["version_ids"].sort()
        keep["flags"].append("merged_versions")


def link_companions(records: list[dict]) -> None:
    """Attach each companion record to the publication it is about, if present."""
    by_title = {
        title_key(r["title"]): r
        for r in records
        if r["kind"] == "publication" and r["duplicate_of"] is None and r["title"]
    }
    by_doi = {r["doi"]: r for r in records if r["kind"] == "publication" and r["doi"]}

    for record in records:
        if record["kind"] != "companion":
            continue
        record["about_title"] = companion_subject(record["title"])
        target = None
        match = DOI_SUFFIX.match(record["doi"] or "")
        if match:
            target = by_doi.get(match.group("base").lower())
        if target is None and record["about_title"]:
            target = by_title.get(title_key(record["about_title"]))
        if target is not None and target["duplicate_of"]:
            target = next(r for r in records if r["id"] == target["duplicate_of"])
        if target is None:
            record["flags"].append("unlinked_companion")
            continue
        record["about_id"] = target["id"]
        target["companion_ids"].append(record["id"])
    for record in records:
        record["companion_ids"].sort()


def assign_themes(records: list[dict], max_themes: int) -> list[dict]:
    """Pick the most common topics as visualization rows; fold the rest into 'Other'."""
    counted = [r for r in records if r["counted"]]
    tally = Counter(r["topic"]["id"] for r in counted if r["topic"])
    names = {r["topic"]["id"]: r["topic"] for r in counted if r["topic"]}
    # Ties broken by name so the row order is stable across rebuilds.
    ranked = sorted(tally.items(), key=lambda item: (-item[1], names[item[0]]["name"]))
    leading = {topic_id for topic_id, _ in ranked[:max_themes]}

    themes = [
        {
            "id": topic_id,
            "label": names[topic_id]["name"],
            "subfield": names[topic_id]["subfield"],
            "topic_ids": [topic_id],
            "description": None,
        }
        for topic_id, _ in ranked[:max_themes]
    ]
    folded = sorted({topic_id for topic_id, _ in ranked[max_themes:]}, key=lambda t: names[t]["name"])
    if folded:
        themes.append(
            {
                "id": OTHER_THEME_ID,
                "label": "Other topics",
                "subfield": None,
                "topic_ids": folded,
                "description": f"{len(folded)} less common topics, each with few records.",
            }
        )

    has_unclassified = False
    for record in records:
        if record["topic"] is None:
            record["theme_id"] = UNCLASSIFIED_THEME_ID
            has_unclassified = has_unclassified or record["counted"]
        elif record["topic"]["id"] in leading:
            record["theme_id"] = record["topic"]["id"]
        else:
            record["theme_id"] = OTHER_THEME_ID
    if has_unclassified:
        themes.append(
            {
                "id": UNCLASSIFIED_THEME_ID,
                "label": "No topic assigned",
                "subfield": None,
                "topic_ids": [],
                "description": "The source has not classified these records yet.",
            }
        )
    for theme in themes:
        theme["count"] = sum(1 for r in counted if r["theme_id"] == theme["id"])
    return themes


def normalize_snapshot(works: list[dict], max_themes: int = 8) -> tuple[list[dict], list[dict]]:
    """Full transform: raw works -> (records, themes), sorted for stable output."""
    records = sorted((normalize_work(w) for w in works), key=lambda r: r["id"])
    merge_duplicates(records)
    link_companions(records)
    themes = assign_themes(records, max_themes)
    for record in records:
        record["flags"] = sorted(set(record["flags"]))
    return records, themes
