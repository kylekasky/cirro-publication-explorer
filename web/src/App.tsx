import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DataLoadError, loadDataset } from "./data";
import { buildGrid, EMPTY_FILTERS, filterRecords, selectRecords, sortRecords, TYPE_GROUP_KEYS, TYPE_GROUPS, typeGroupOf, type Filters, type TypeGroup } from "./model";
import { toHash, useRoute } from "./route";
import type { Dataset, FlagCode, PublicationRecord } from "./types";
import { daysSince, FLAG_LABELS, formatTimestamp, plural } from "./format";
import { Heatmap } from "./components/Heatmap";
import { FilterBar } from "./components/FilterBar";
import { ResultList } from "./components/ResultList";
import { PaperDetail } from "./components/PaperDetail";
import { AboutData } from "./components/AboutData";

// Past this age the page warns that the numbers may be out of date.
const STALE_AFTER_DAYS = 14;
const PAGE_SIZE = 25;

function countFlags(records: PublicationRecord[]): Partial<Record<FlagCode, number>> {
  const counts: Partial<Record<FlagCode, number>> = {};
  for (const r of records) for (const f of r.flags) counts[f] = (counts[f] ?? 0) + 1;
  return counts;
}

type LoadState = { status: "loading" } | { status: "error"; error: DataLoadError } | { status: "ready"; dataset: Dataset };

export default function App() {
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: "loading" });
    loadDataset().then(
      (dataset) => !cancelled && setLoad({ status: "ready", dataset }),
      (error: unknown) =>
        !cancelled &&
        setLoad({ status: "error", error: error instanceof DataLoadError ? error : new DataLoadError("The data could not be read.", true) }),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {load.status === "ready" ? (
        <Explorer dataset={load.dataset} />
      ) : (
        <>
          <header className="site-header">
            <div className="wrap">
              <p className="site-name">Publication explorer</p>
            </div>
          </header>
          <main id="main" className="wrap status-page" aria-busy={load.status === "loading"}>
            {load.status === "loading" ? (
              <p className="loading">Loading the collection…</p>
            ) : (
              <div className="banner danger" role="alert">
                <h1>The collection could not be loaded</h1>
                <p>{load.error.message}</p>
                {load.error.retryable && (
                  <button type="button" className="button" onClick={() => setAttempt((n) => n + 1)}>
                    Try again
                  </button>
                )}
              </div>
            )}
          </main>
        </>
      )}
    </>
  );
}

function Explorer({ dataset }: { dataset: Dataset }) {
  const [route, navigate] = useRoute();
  const { manifest, themes } = dataset;

  // Links outlive releases. A topic that has since been folded into "Other
  // topics" maps to that row, and unknown values are dropped, rather than
  // showing an empty list under a misleading label.
  const filters = useMemo(() => {
    const raw = route.filters;
    const theme = raw.theme === null ? null : (themes.find((t) => t.id === raw.theme || t.topic_ids.includes(raw.theme!))?.id ?? null);
    const flag = raw.flag !== null && raw.flag in FLAG_LABELS ? raw.flag : null;
    return theme === raw.theme && flag === raw.flag ? raw : { ...raw, theme, flag };
  }, [route.filters, themes]);

  const setFilters = useCallback(
    (next: Partial<Filters>, options?: { replace?: boolean }) => navigate({ view: "overview", filters: { ...filters, ...next } }, options),
    [filters, navigate],
  );

  const counted = useMemo(() => dataset.records.filter((r) => r.counted), [dataset]);
  const filtered = useMemo(() => filterRecords(dataset.records, filters), [dataset, filters]);
  const grid = useMemo(() => buildGrid(filtered, themes, manifest.years), [filtered, themes, manifest.years]);
  const selected = useMemo(
    () => sortRecords(selectRecords(filtered, filters.theme, filters.year), filters.sort),
    [filtered, filters.theme, filters.year, filters.sort],
  );

  // Option counts reflect the other active filters, so each number is what you get by choosing it.
  const typeCounts = useMemo(() => {
    const counts = Object.fromEntries(TYPE_GROUP_KEYS.map((k) => [k, 0])) as Record<TypeGroup, number>;
    for (const r of filterRecords(dataset.records, { ...filters, types: [] })) counts[typeGroupOf(r.type)] += 1;
    return counts;
  }, [dataset, filters]);
  const flagCounts = useMemo(() => countFlags(filterRecords(dataset.records, { ...filters, flag: null })), [dataset, filters]);
  const allFlagCounts = useMemo(() => countFlags(counted), [counted]);

  // How far the list is expanded survives a visit to a record page, so "back" returns to the same place.
  const listKey = JSON.stringify([filters.query, filters.types, filters.flag, filters.theme, filters.year]);
  const [expanded, setExpanded] = useState({ key: listKey, shown: PAGE_SIZE });
  const shown = expanded.key === listKey ? expanded.shown : PAGE_SIZE;

  const themeLabel = themes.find((t) => t.id === filters.theme)?.label;
  const scope = [
    themeLabel ?? "All topics",
    filters.year ?? "all years",
    filters.query && `matching “${filters.query}”`,
    filters.types.length > 0 && filters.types.map((t) => TYPE_GROUPS[t].label).join(" or "),
    filters.flag && `with issue: ${FLAG_LABELS[filters.flag]}`,
  ]
    .filter(Boolean)
    .join(" · ");

  // Focus follows navigation, as it would on a page load: a new view focuses
  // its heading, and returning to the overview puts focus (and the screen)
  // back on the record you came from.
  const viewKey = route.view === "paper" ? `paper/${route.id}` : route.view;
  const lastOpened = useRef<string | null>(null);
  // The browser's own restoration would fight the positioning below.
  useEffect(() => {
    window.history.scrollRestoration = "manual";
  }, []);
  useEffect(() => {
    if (viewKey !== "overview") {
      if (route.view === "paper") lastOpened.current = route.id;
      window.scrollTo(0, 0);
      document.querySelector<HTMLElement>("main h1")?.focus();
      return;
    }
    const link = lastOpened.current && document.querySelector<HTMLElement>(`.result-title[href*="/paper/${lastOpened.current}"]`);
    if (link) {
      link.focus({ preventScroll: true });
      link.scrollIntoView({ block: "center", behavior: "instant" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per view change by design
  }, [viewKey]);

  const age = daysSince(manifest.snapshot.fetched_at);

  return (
    <>
      <header className="site-header">
        <div className="wrap header-row">
          <div>
            <p className="site-name">
              <a href={toHash({ view: "overview", filters: EMPTY_FILTERS })}>Publication explorer</a>
            </p>
            <p className="freshness">
              {manifest.collection.title} · {plural(manifest.counts.publications, "publication")} · data from OpenAlex, updated{" "}
              {formatTimestamp(manifest.snapshot.fetched_at)}
            </p>
          </div>
          <nav aria-label="Site">
            <a href={toHash({ view: "about", filters })} aria-current={route.view === "about" ? "page" : undefined}>
              About this data
            </a>
          </nav>
        </div>
      </header>

      {age > STALE_AFTER_DAYS && (
        <div className="wrap">
          <p className="banner warning" role="note">
            This data was last updated {age} days ago. Counts, citations and topics may have changed since.
          </p>
        </div>
      )}

      <main id="main" className="wrap">
        {route.view === "paper" ? (
          <PaperDetail key={route.id} id={route.id} dataset={dataset} filters={filters} />
        ) : route.view === "about" ? (
          <AboutData dataset={dataset} filters={filters} flagCounts={allFlagCounts} />
        ) : (
          <>
            <h1 className="visually-hidden">{manifest.collection.title}</h1>
            <FilterBar filters={filters} flagCounts={flagCounts} typeCounts={typeCounts} onChange={setFilters} />
            <p className="visually-hidden" aria-live="polite">
              {plural(selected.length, "publication")}: {scope}
            </p>
            <div className="overview">
              <section className="panel" aria-labelledby="overview-heading">
                <h2 id="overview-heading">Topics over time</h2>
                <p className="panel-note">
                  {plural(grid.total, "publication")}
                  {grid.total !== counted.length && ` of ${counted.length} match the filters`}. Each is counted once, under its main topic.{" "}
                  <a href={toHash({ view: "about", filters })}>How records are counted</a>
                </p>
                <Heatmap
                  grid={grid}
                  themes={themes}
                  theme={filters.theme}
                  year={filters.year}
                  onSelect={(theme, year) => {
                    setFilters({ theme, year });
                    // Stacked layout: the list is below the chart, so bring it into view.
                    if ((theme || year) && window.matchMedia("(max-width: 1099px)").matches) {
                      requestAnimationFrame(() => document.getElementById("results-heading")?.scrollIntoView({ block: "start" }));
                    }
                  }}
                />
              </section>
              <ResultList
                records={selected}
                shown={shown}
                onShowMore={() => setExpanded({ key: listKey, shown: shown + PAGE_SIZE })}
                scope={scope}
                filters={filters}
                onSort={(sort) => setFilters({ sort }, { replace: true })}
                onClear={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })}
              />
            </div>
          </>
        )}
      </main>

      <footer className="site-footer wrap">
        <p>
          Metadata from <a href="https://openalex.org">OpenAlex</a> (CC0). Snapshot {manifest.snapshot.id}.
        </p>
      </footer>
    </>
  );
}
