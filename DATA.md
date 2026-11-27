# Data

This document covers which files exist, why they are shaped the way they are, and how the pipeline deals with messy source
metadata.

## Flow

```mermaid
flowchart LR
  C[collection/collection.json<br/>who is in the collection] --> F[fetch]
  O[(OpenAlex API)] --> F
  F --> R[data/raw/&lt;snapshot&gt;/<br/>works.jsonl.gz + fetch.json]
  R --> B[build: normalize, link, validate]
  B -->|all checks pass| P[web/public/data/<br/>publications.json, themes.json, manifest.json]
  B -->|any check fails| X[stop; published files untouched]
  P --> UI[static site]
```

The files are kept in three layers. Each layer has one job:

| Layer | Path | Format | Written by | Purpose |
|---|---|---|---|---|
| Definition | `collection/collection.json` | JSON | a person, through a pull request | Which works are in the collection, and how they were chosen |
| Raw | `data/raw/<snapshot>/works.jsonl.gz`, `fetch.json` | gzipped JSON Lines | `python -m pipeline fetch` | The source's records exactly as received. Never edited, so any build can be reproduced and audited |
| Served | `web/public/data/*.json` | JSON | `python -m pipeline build` | What the site reads |

## Why these formats

- **The served files are JSON.** The browser parses JSON natively, so the site needs no parser library. The records are
  nested (a record has authors, a topic, and links to other records), and CSV can't represent that without a second file
  and joins. At this size (300 records, about 250 KB gzipped) Parquet or SQLite-in-WASM would add a dependency and a
  loading step without any benefit. If the collection grew past about 20k records, I would switch the served data to
  Parquet with DuckDB-WASM, or put a small query API in front of it.
- **The raw snapshots are gzipped JSON Lines.** There is one source record per line, unchanged. The pipeline can read
  them one record at a time, they compress well (1.3 MB for 300 full OpenAlex records), and every line is exactly what
  the API returned.
- **The heatmap totals are not stored in a file.** The site computes them from `publications.json` at load time. A stored
  copy of the totals is a second place where the numbers could disagree with the records. Computing 300 records takes
  under a millisecond. Because the heatmap and the list are built from the same array, a count and the list it opens
  cannot drift apart. A test checks this against the real data (`web/src/model.test.ts`).

## Served files

### `manifest.json`

This is the entry point and the only file the site always revalidates. It contains:

- `collection`: the definition, including the exact OpenAlex filter, sample size, seed, and selection date.
- `snapshot`: when the data was fetched, how many works were requested and returned, and the IDs of any members OpenAlex
  no longer returns.
- `counts`: records received, publications counted, companion records, and merged duplicates.
- `flags`: for each data-quality issue, how many records have it and a plain-language explanation. The site shows
  these messages, so each explanation is written once, in the pipeline.
- `files`: the SHA-256 of each data file. The site requests `publications.json?v=<hash>`, which lets caches keep that
  URL forever, and it rejects a file whose hash does not match. A reader therefore never sees a manifest from one build
  paired with records from another.

### `themes.json`

These are the rows of the heatmap. The `max_themes` most common OpenAlex topics each get a row. The rest go into one
`other` row, which lists its member `topic_ids`. A `unclassified` row appears only when some counted record has no topic.
Each theme carries its `count`, and the build checks that these counts add up to the number of counted publications.

### `publications.json`

This file is `{schema_version, records: [...]}`. It holds one record per raw work. Nothing is dropped: records that are
not counted are kept and explained.

| Field | Type | Notes |
|---|---|---|
| `id` | string | OpenAlex work ID, e.g. `W2775205191`. Stable across refreshes |
| `kind` | `publication` \| `companion` | `companion` = a record *about* another work (see below) |
| `type`, `type_label` | string | Source type and a readable label |
| `counted` | bool | True only for publications that are not merged into another record. The heatmap counts exactly these |
| `title` | string \| null | HTML tags stripped, whitespace collapsed |
| `year`, `date`, `date_precision` | | `date_precision: "year"` when the source date is January 1 (see flags) |
| `venue`, `venue_type` | | Journal or repository name, and its kind |
| `doi`, `pmid`, `url`, `openalex_url`, `open_access_url` | | Bare DOI (lowercase, no `https://doi.org/`) |
| `authors[]` | `{name, orcid}` | In source order. `authors_truncated` is set when the source cut the list short |
| `abstract` | string \| null | Rebuilt from OpenAlex's word-position index. Stubs under 80 characters count as missing |
| `topic` | `{id, name, score, subfield}` \| null | The OpenAlex primary topic. `score` is the classifier's confidence |
| `theme_id` | string | The heatmap row this record belongs to |
| `keywords[]`, `cited_by_count`, `language`, `retracted`, `source_updated` | | `source_updated` = when OpenAlex last changed this record |
| `duplicate_of`, `version_ids[]` | | Links between versions of one work; both directions are stored |
| `about_id`, `about_title`, `companion_ids[]` | | Links between a companion and its subject; both directions are stored |
| `flags[]` | string[] | Data-quality issues (below) |

Records are sorted by `id`, and each file is written with sorted keys. Rebuilding the same snapshot produces
byte-identical files, so a refresh shows up as a readable diff.

## Messy and unusual data, and what the pipeline does about it

All of the cases below come from this sample. None were invented.

| What happens in the source | How common here | What the pipeline does |
|---|---|---|
| Peer reviews, decision letters, "Faculty Opinions" recommendations, corrections, journal covers and editorial comments are listed as works, usually with the reviewed paper's title inside their own | 28 of 300 | They are marked `companion` and not counted. The pipeline pulls the subject's title out of the companion's title (for example `Decision letter for "X"` or `Correction: X`), and also matches DOIs that extend the subject's DOI (`10.1002/eji.x/v1/decision1`). Each companion is then linked to its subject when the subject is in the collection (2 are) and flagged `unlinked_companion` when it isn't |
| The same work appears more than once (a preprint and its journal version, or two DOIs) | 0 in this sample | Records with the same normalized title, or the same DOI, published within two years of each other are merged. The kept version is chosen in this order: peer-reviewed, has a DOI, has an abstract, most cited. The others get `duplicate_of`. Covered by tests even though this sample has none |
| No abstract | 61 | `missing_abstract`. The record page says so instead of showing a blank |
| No DOI | 15 | `missing_doi`. The record is still linked to OpenAlex |
| The topic classifier wasn't confident (score < 0.5) | 22 | `low_topic_confidence`. The record is still placed by its topic, and its page shows the score |
| The date is January 1 | 14 | `date_may_be_year_only`. The site shows only the year |
| Not in English, or no venue | 4, 3 | Flagged and shown on the record page |
| Retracted | 0 | `retracted`. A red badge on the result and a warning on the record page |
| A member is no longer returned by OpenAlex (deleted, or merged into another ID) | 0 | Listed in `manifest.snapshot.missing_ids` and on the About page |
| A long tail of topics, each with only a few records | 31 topics, 88 publications | Everything outside the 8 most common topics goes into "Other topics". The heatmap shades that row gray so it doesn't set the color scale for the named topics |

## Checks before publishing

`pipeline/validate.py` runs on every build. If any check fails, the build stops and the files already published stay
as they are.

- Every raw work becomes exactly one record, and record IDs are unique.
- Every link (`duplicate_of`, `version_ids`, `about_id`, `companion_ids`) points at a record that exists, and the
  reverse link is stored too.
- Only publications that are not merged are counted, every counted record has a year and a defined theme, and the theme
  counts add up to the total counted.
- A refresh cannot lose more than 10% of the counted publications compared with what is currently published, unless
  someone runs it with `--allow-shrink`. A sudden large drop is more likely a partial upstream response than real change.
