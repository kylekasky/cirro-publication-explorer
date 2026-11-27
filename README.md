# Single-cell immunology publication explorer

This is a full-stack system that takes raw, inconsistent publication metadata and turns it into an explorer a reader can
trust. The collection is a random sample of 300 single-cell immunology works from 2018–2025, drawn from
[OpenAlex](https://openalex.org).

**Live demo:** https://kylekasky.github.io/cirro-publication-explorer/

![Overview: topics by year, with one cell selected and the matching publications listed](docs/overview.png)

## What a reader can do

- **See patterns.** A heatmap shows topic by year and prints every count in its cell. Selecting a cell, a topic or a
  year lists exactly the publications behind that number. The heatmap and the list are computed from the same records,
  so they always agree, and a test checks this against the real data.
- **Narrow down.** Search across titles, authors, journals and keywords, then filter by record type or by data issue.
  Every filter updates the heatmap too.
- **Inspect a record.** The record page shows the abstract, authors and links (DOI, PubMed, free full text, OpenAlex).
  It also shows which heatmap cell the record is counted in, with a link back to that cell, the topic classifier's
  confidence, and any related records such as peer reviews, corrections or merged versions.
- **Trust what they see.**
  - Every page shows when the data was fetched.
  - A banner appears if the data is more than 14 days old.
  - Each record lists its data-quality issues in plain language.
  - [About this data](https://kylekasky.github.io/cirro-publication-explorer/#/about) explains how the collection was
    chosen, which records are counted and which aren't, and every known gap, each with a link to the affected records.
- **Share a view.** All state lives in the URL, so links can be shared and the back button works.

![A record page: where it is counted, its topic confidence, and a linked peer review](docs/record.png)

## Repository layout

```
collection/collection.json   which works are in the collection, and how they were chosen
pipeline/                    Python (standard library only): fetch, normalize, validate, build
  openalex.py                API client with retry and backoff
  normalize.py               cleaning, duplicate merging, companion linking, topic rows (pure functions)
  validate.py                checks that must pass before anything is published
  tests/                     unittest suite
data/raw/<snapshot>/         raw source records, exactly as fetched (gzipped JSON Lines)
web/                         React + TypeScript + Vite; D3 for the color scale
  public/data/               the served data files, produced by the pipeline
  src/model.ts               filtering and counting; the single source of every number on screen
DATA.md                      data structure, file formats, and how messy data is handled
AWS-PLAN.md                  production plan: hosting, storage, updates, permissions, failures
```

## Run it

You need Python 3.9 or newer and Node 20 or newer.

```sh
# Pipeline: rebuild the site data from the committed raw snapshot (works offline)
python3 -m pipeline build
python3 -m unittest discover -s pipeline/tests -t .

# Refresh from OpenAlex: fetch the members' current metadata, then build
OPENALEX_MAILTO=you@example.com python3 -m pipeline refresh

# Site
cd web
npm install
npm run dev        # http://localhost:5173
npm test           # checks that the heatmap and the lists agree, and the URL state
npm run build      # static files in web/dist
```

## Key decisions

- **Real data with its real mess, rather than a cleaned or synthetic set.**
  - 28 of the 300 records aren't publications at all. They are peer reviews, decision letters, corrections and journal
    covers, and they would inflate whichever topic their paper belongs to.
  - One work appears twice: a conference posting titled `ISID1589 - …` and the same abstract in a journal. The pipeline
    merges them and counts the journal version once.
  - Of the 271 publications counted, 60 have no abstract, 15 have no DOI, and 22 have a low-confidence topic.
  - The pipeline keeps every raw record, decides which ones count, and explains each decision in the data itself. See
    [DATA.md](DATA.md).
- **The collection's membership is fixed, and its metadata is refreshed.** The sample was drawn once with a seed. A
  refresh re-fetches those same works, so citation counts, topics and retractions stay current without the set of works
  changing underneath the reader. Adding or removing works is a reviewed edit to `collection/collection.json`. The demo
  refreshes weekly through GitHub Actions (`.github/workflows/refresh.yml`), behind the same validation gate as the AWS
  design.
- **Topics come from OpenAlex, not from me.** Each record goes into the row for its OpenAlex primary topic. The 10 most
  common topics get their own row, and the rest go into "Other topics". I didn't write a topic classifier, because it
  would have been less accountable than the source's. Instead the site shows the classifier's confidence, flags the
  uncertain cases, and shades "Other topics" gray so a mixed row doesn't set the color scale.
- **The heatmap's numbers are computed, not stored.** There is no file of precomputed totals that could disagree with
  the records. Both views are derived from one array.
- **Publishing is all-or-nothing, and the browser checks it.**
  - The build is deterministic, so the same snapshot always produces identical bytes, and CI checks that the committed
    data matches the code.
  - Data files are named by their SHA-256, so a new release never overwrites a file a reader or cache already holds.
    The browser also rejects a file whose hash doesn't match the manifest.
  - A build never replaces the published data if it fails validation, is missing collection members, or suddenly loses
    more than 10% of the counted publications.
- **No runtime backend.** The data is public, read-only and about 250 KB gzipped, so a static site on a CDN is the
  simplest and most robust option. The backend's job is keeping the data correct over time. See
  [AWS-PLAN.md](AWS-PLAN.md).
- **Accessibility.**
  - The heatmap is a real table with row and column headers, and every count is printed rather than shown only as color.
  - Every interactive element is a native button or link.
  - Focus moves to the heading when the view changes. Coming back to the overview returns focus, and the screen, to the
    record you opened.
  - Result counts are announced in a live region.
  - Every heatmap count's text color is chosen by computed contrast, and a unit test holds every count to 4.5:1.
  - axe-core (WCAG 2.2 AA rules) reported no violations on any view when run in Chromium during development. This check
    isn't part of CI.

## Limitations and next steps

- Author names are not reconciled across records. In a random sample of 300, few authors appear more than once. In a
  curated collection, I would group authors by their OpenAlex author ID and add an author page.
- Keyboard users reach heatmap cells with Tab. A roving tabindex with arrow keys would make moving around the grid
  faster.
- Trends use raw counts. A share-of-year view would correct for the overall growth in publications.

## How this was built

As the brief encouraged, I built this with an AI coding agent. The decisions above are mine, and I can explain or
change any part of it.

## License

MIT. See [LICENSE](LICENSE). The data comes from OpenAlex and is released under CC0.
