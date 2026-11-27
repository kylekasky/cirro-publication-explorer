import { useState } from "react";
import { toHash } from "../route";
import type { Filters } from "../model";
import type { Dataset, PublicationRecord } from "../types";
import { FLAG_LABELS, formatDay, formatPublished, formatTimestamp, plural } from "../format";

const AUTHORS_SHOWN = 12;

interface Props {
  id: string;
  dataset: Dataset;
  filters: Filters;
}

function RecordLink({ record, filters }: { record: PublicationRecord; filters: Filters }) {
  return (
    <a href={toHash({ view: "paper", id: record.id, filters })}>
      {record.title ?? "Untitled record"}
      <span className="muted"> · {record.type_label}{record.year ? `, ${record.year}` : ""}</span>
    </a>
  );
}

export function PaperDetail({ id, dataset, filters }: Props) {
  const [allAuthors, setAllAuthors] = useState(false);
  const record = dataset.byId.get(id);
  const back = (
    <a className="back-link" href={toHash({ view: "overview", filters })}>
      ← Back to the overview
    </a>
  );

  if (!record) {
    return (
      <article className="paper">
        {back}
        <h1 tabIndex={-1}>Record not found</h1>
        <p>
          There is no record <code>{id}</code> in the data fetched {formatTimestamp(dataset.manifest.snapshot.fetched_at)}. It may have
          been removed from the collection, or the link may be mistyped.
        </p>
      </article>
    );
  }

  const theme = dataset.themes.find((t) => t.id === record.theme_id);
  const canonical = record.duplicate_of ? dataset.byId.get(record.duplicate_of) : undefined;
  const subject = record.about_id ? dataset.byId.get(record.about_id) : undefined;
  const versions = record.version_ids.map((v) => dataset.byId.get(v)!);
  const companions = record.companion_ids.map((c) => dataset.byId.get(c)!);
  const authors = allAuthors ? record.authors : record.authors.slice(0, AUTHORS_SHOWN);
  const cellFilters: Filters = { ...filters, query: "", types: [], flag: null, theme: record.theme_id, year: record.year };

  return (
    <article className="paper">
      {back}
      {record.retracted && (
        <p className="banner danger" role="note">
          <strong>Retracted.</strong> This work has been retracted. Do not rely on its findings.
        </p>
      )}
      <p className="eyebrow">{record.type_label}</p>
      <h1 tabIndex={-1}>{record.title ?? "Untitled record"}</h1>

      <dl className="facts">
        <div>
          <dt>Authors</dt>
          <dd>
            {record.authors.length === 0 ? (
              "Not listed by the source"
            ) : (
              <>
                {authors.map((a) => a.name).join(", ")}
                {record.authors.length > AUTHORS_SHOWN && (
                  <button type="button" className="link-button" onClick={() => setAllAuthors((v) => !v)}>
                    {allAuthors ? "Show fewer" : `Show all ${record.authors.length}`}
                  </button>
                )}
                {record.authors_truncated && <span className="muted"> (the source lists only the first authors)</span>}
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>Published in</dt>
          <dd>{record.venue ?? "Not stated by the source"}</dd>
        </div>
        <div>
          <dt>Date</dt>
          <dd>
            {formatPublished(record)}
            {record.date_precision === "year" && <span className="muted"> (exact day unknown)</span>}
          </dd>
        </div>
        <div>
          <dt>Citations</dt>
          <dd>
            {record.cited_by_count.toLocaleString("en-US")} <span className="muted">as of {formatDay(dataset.manifest.snapshot.fetched_at)}</span>
          </dd>
        </div>
        <div>
          <dt>Links</dt>
          <dd className="links">
            {record.doi && <a href={`https://doi.org/${record.doi}`}>DOI {record.doi}</a>}
            {record.pmid && <a href={`https://pubmed.ncbi.nlm.nih.gov/${record.pmid}/`}>PubMed {record.pmid}</a>}
            {record.open_access_url && <a href={record.open_access_url}>Free full text</a>}
            <a href={record.openalex_url}>OpenAlex record</a>
          </dd>
        </div>
      </dl>

      <section aria-labelledby="placement">
        <h2 id="placement">Where it appears in the overview</h2>
        {record.counted && theme && record.year ? (
          <p>
            Counted once under <strong>{theme.label}</strong>, {record.year}.{" "}
            <a href={toHash({ view: "overview", filters: cellFilters })}>Show the publications in that cell</a>
          </p>
        ) : canonical ? (
          <p>
            Not counted separately: it is another version of <RecordLink record={canonical} filters={filters} />, which is counted instead.
          </p>
        ) : record.kind === "companion" ? (
          <p>Not counted: this is a {record.type_label.toLowerCase()} about another work, not a publication of its own.</p>
        ) : (
          <p>Not counted.</p>
        )}
        {record.topic ? (
          <p className="muted">
            OpenAlex classified it as “{record.topic.name}” with {Math.round(record.topic.score * 100)}% confidence
            {record.theme_id === "other" && "; that topic is rare in this collection, so it is grouped under Other topics"}.
          </p>
        ) : (
          <p className="muted">OpenAlex has not assigned it a topic yet.</p>
        )}
      </section>

      <section aria-labelledby="abstract">
        <h2 id="abstract">Abstract</h2>
        {record.abstract ? <p className="abstract">{record.abstract}</p> : <p className="muted">The source has no abstract for this record.</p>}
        {record.keywords.length > 0 && (
          <p className="result-tags">
            {record.keywords.map((k) => (
              <span key={k} className="tag">
                {k}
              </span>
            ))}
          </p>
        )}
      </section>

      {(versions.length > 0 || companions.length > 0 || record.kind === "companion") && (
        <section aria-labelledby="related">
          <h2 id="related">Related records</h2>
          {record.kind === "companion" && (
            <p>
              About:{" "}
              {subject ? (
                <RecordLink record={subject} filters={filters} />
              ) : (
                <>
                  “{record.about_title ?? "an unidentified work"}” <span className="muted">(not in this collection)</span>
                </>
              )}
            </p>
          )}
          {versions.length > 0 && (
            <>
              <h3>Other versions merged into this record</h3>
              <ul>
                {versions.map((v) => (
                  <li key={v.id}>
                    <RecordLink record={v} filters={filters} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {companions.length > 0 && (
            <>
              <h3>{plural(companions.length, "record")} about this publication</h3>
              <ul>
                {companions.map((c) => (
                  <li key={c.id}>
                    <RecordLink record={c} filters={filters} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      <section aria-labelledby="data-notes">
        <h2 id="data-notes">About this record’s data</h2>
        {record.flags.length > 0 ? (
          <ul className="notes">
            {record.flags.map((f) => (
              <li key={f}>
                <strong>{FLAG_LABELS[f]}.</strong> {dataset.manifest.flags[f]?.message}
              </li>
            ))}
          </ul>
        ) : (
          <p>No data issues were found in this record.</p>
        )}
        <p className="muted">
          Source: OpenAlex record {record.id}
          {record.source_updated && `, last changed by OpenAlex on ${formatDay(record.source_updated)}`}. Fetched{" "}
          {formatTimestamp(dataset.manifest.snapshot.fetched_at)}.
        </p>
      </section>
    </article>
  );
}
