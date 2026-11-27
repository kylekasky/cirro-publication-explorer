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
  B -->|all checks pass| P[web/public/data/<br/>publications.HASH.json, themes.HASH.json, manifest.json]
  B -->|any check fails| X[stop; published files untouched]
  P --> UI[static site]
```

The files are kept in three layers. Each layer has one job:

| Layer | Path | Format | Written by | Purpose |
|---|---|---|---|---|
| Definition | `collection/collection.json` | JSON | a person, through a pull request | Which works are in the collection, and how they were chosen |
| Raw | `data/raw/<snapshot>/works.jsonl.gz`, `fetch.json` | gzipped JSON Lines | `python -m pipeline fetch` | The source's records exactly as received. Never edited, so any build can be reproduced and audited |
| Served | `web/public/data/manifest.json`, `publications.<hash>.json`, `themes.<hash>.json` | JSON | `python -m pipeline build` | What the site reads |

## Why these formats

- **The served files are JSON.** The browser parses JSON natively, so the site needs no parser library. The records are
  nested (a record has authors, a topic, and links to other records), and CSV can't represent that without a second file
  and joins. At this size (300 records, about 250 KB gzipped) Parquet or SQLite-in-WASM would add a dependency and a
  loading step without any benefit. If the collection grew past about 20k records, I would switch the served data to
  Parquet with DuckDB-WASM, or put a small query API in front of it.
- **The raw snapshots are gzipped JSON Lines.** There is one source record per line, unchanged. The pipeline can read
  them one record at a time, they compress well (1.3 MB for 300 full OpenAlex records), and every line is exactly what
  the API returned.
- **The heatmap totals are not stored in a file.** The site computes them from the publications file at load time. A stored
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
- `files`: the name and SHA-256 of each data file. The data files are named by their content hash
  (`publications.1dc868ee36f0d527.json`), so a new release never overwrites a file that a reader or a cache already
  holds. Caches can keep them forever, and the browser rejects any file whose hash doesn't match. A reader therefore
  never sees a manifest from one build paired with records from another.

### `themes.<hash>.json`

These are the rows of the heatmap. The `max_themes` most common OpenAlex topics each get a row. The rest go into one
`other` row, which lists its member `topic_ids`. A `unclassified` row appears only when some counted record has no topic.
Each theme carries its `count`, and the build checks that these counts add up to the number of counted publications.

### `publications.<hash>.json`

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
| The same work appears more than once: a preprint and its journal version, or a conference posting and its journal abstract | 1 pair in this sample: `ISID1589 - Single-cell RNA sequencing analysis of human psoriatic skin…`, posted by the conference with its session code, and the same abstract in the *Journal of Investigative Dermatology* | Two records are the same work if they share a DOI, or if their titles match (ignoring case, punctuation and a leading session code such as `ISID1589 -`) and they were published within two years of each other. Matches are grouped with union-find, so a chain such as preprint → article → second DOI collapses into one record. The kept version is chosen in this order: journal over conference over preprint, has a venue, has a DOI, has an abstract, most cited. The others get `duplicate_of` |
| No abstract | 60 counted | `missing_abstract`. The record page says so instead of showing a blank |
| No DOI | 15 | `missing_doi`. The record is still linked to OpenAlex |
| The topic classifier wasn't confident (score < 0.5) | 22 counted | `low_topic_confidence`. The record is still placed by its topic, and its page shows the score |
| The date is January 1 | 14 | `date_may_be_year_only`. The site shows only the year |
| Not in English, or no venue | 4, 3 | Flagged and shown on the record page |
| Retracted | 0 | `retracted`. A red badge on the result and a warning on the record page |
| A member is no longer returned by OpenAlex (deleted, or merged into another ID) | 0 | Recorded in `manifest.snapshot.missing_ids`. The build refuses to publish until a person confirms the removal (`--allow-missing`) |
| A companion's subject title matches more than one publication | 0 | It is left unlinked rather than attached to a guess |
| A long tail of topics, each with only a few records | 29 topics, 68 publications | Everything outside the 10 most common topics goes into "Other topics". The heatmap shades that row gray so it doesn't set the color scale for the named topics. Old links to a topic that has since been folded into that row open the "Other topics" row |

## Checks before publishing

`pipeline/validate.py` runs on every build. If any check fails, the build stops and the files already published stay
as they are.

- Every raw work becomes exactly one record, and record IDs are unique.
- Every link (`duplicate_of`, `version_ids`, `about_id`, `companion_ids`) points at a record that exists, and the record
  at the other end links back.
- Only publications that are not merged are counted, every counted record has a year and a defined theme, and the theme
  counts add up to the total counted.
- The fetch returned every member of the collection. A missing member could be a deletion upstream or a dropped
  response, so a person has to confirm it with `--allow-missing`.
- A refresh cannot lose more than 10% of the counted publications compared with what is currently published, unless
  someone runs it with `--allow-shrink`. A sudden large drop is more likely a bad upstream response than real change.
