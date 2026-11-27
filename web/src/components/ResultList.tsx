import { useEffect, useState } from "react";
import { toHash } from "../route";
import type { Filters, SortKey } from "../model";
import type { PublicationRecord } from "../types";
import { authorLine, FLAG_LABELS, formatPublished, LIST_FLAGS, plural } from "../format";

const PAGE_SIZE = 25;

interface Props {
  records: PublicationRecord[];
  scope: string;
  filters: Filters;
  onSort: (sort: SortKey) => void;
  onClear: () => void;
}

export function ResultList({ records, scope, filters, onSort, onClear }: Props) {
  const [shown, setShown] = useState(PAGE_SIZE);
  // A new selection starts again from the top of the list.
  useEffect(() => setShown(PAGE_SIZE), [records]);

  return (
    <section className="results" aria-labelledby="results-heading">
      <div className="results-header">
        <div>
          <h2 id="results-heading">{plural(records.length, "publication")}</h2>
          <p className="results-scope">{scope}</p>
        </div>
        <div className="field inline">
          <label htmlFor="sort">Sort</label>
          <select id="sort" value={filters.sort} onChange={(e) => onSort(e.target.value as SortKey)}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="cited">Most cited</option>
            <option value="title">Title A–Z</option>
          </select>
        </div>
      </div>

      {records.length === 0 ? (
        <div className="empty-state">
          <p>No publications match these filters.</p>
          <button type="button" className="button" onClick={onClear}>
            Clear filters and selection
          </button>
        </div>
      ) : (
        <>
          <ol className="result-list">
            {records.slice(0, shown).map((r) => (
              <li key={r.id} className="result">
                <a className="result-title" href={toHash({ view: "paper", id: r.id, filters })}>
                  {r.title ?? "Untitled record"}
                </a>
                <p className="result-meta">
                  <span>{authorLine(r.authors)}</span>
                  <span>{r.venue ?? "Venue unknown"}</span>
                  <span>{formatPublished(r)}</span>
                </p>
                <p className="result-tags">
                  <span className="tag type">{r.type_label}</span>
                  {r.topic && <span className="tag topic">{r.topic.name}</span>}
                  {r.flags
                    .filter((f) => LIST_FLAGS.includes(f))
                    .map((f) => (
                      <span key={f} className={`tag flag flag-${f}`}>
                        {FLAG_LABELS[f]}
                      </span>
                    ))}
                </p>
              </li>
            ))}
          </ol>
          {shown < records.length && (
            <button type="button" className="button show-more" onClick={() => setShown((n) => n + PAGE_SIZE)}>
              Show {Math.min(PAGE_SIZE, records.length - shown)} more of {records.length - shown} remaining
            </button>
          )}
        </>
      )}
    </section>
  );
}
