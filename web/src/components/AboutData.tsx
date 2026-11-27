import { toHash } from "../route";
import { EMPTY_FILTERS, type Filters } from "../model";
import type { Dataset, FlagCode } from "../types";
import { FLAG_LABELS, formatDay, formatTimestamp, plural } from "../format";

interface Props {
  dataset: Dataset;
  filters: Filters;
  flagCounts: Partial<Record<FlagCode, number>>;
}

export function AboutData({ dataset, filters, flagCounts }: Props) {
  const { manifest } = dataset;
  const { counts, snapshot, collection } = manifest;
  const flags = Object.keys(manifest.flags) as FlagCode[];

  return (
    <article className="paper about">
      <a className="back-link" href={toHash({ view: "overview", filters })}>
        ← Back to the overview
      </a>
      <h1 tabIndex={-1}>About this data</h1>
      <p>{collection.description}</p>

      <section aria-labelledby="where">
        <h2 id="where">Where it comes from</h2>
        <p>
          The records come from <a href="https://openalex.org">OpenAlex</a>, an open index of scholarly works. The collection’s
          members were drawn once, on {formatDay(collection.selected_at)}, as a random sample (seed {collection.source.seed}) of works
          matching <code>{collection.source.filter}</code>. After that, each refresh downloads the same members again, so their
          metadata stays current while the set of works stays fixed.
        </p>
        <p>
          Last refresh: <strong>{formatTimestamp(snapshot.fetched_at)}</strong>. OpenAlex returned {snapshot.returned} of the{" "}
          {snapshot.requested} works requested.
          {snapshot.missing_ids.length > 0 && ` Missing (deleted or merged upstream): ${snapshot.missing_ids.join(", ")}.`}
        </p>
      </section>

      <section aria-labelledby="counting">
        <h2 id="counting">What gets counted</h2>
        <table className="data-table">
          <tbody>
            <tr>
              <th scope="row">Records received</th>
              <td>{counts.records}</td>
            </tr>
            <tr>
              <th scope="row">Records about another work: peer reviews, corrections, covers and comments</th>
              <td>− {counts.companions}</td>
            </tr>
            <tr>
              <th scope="row">Extra versions of a work already counted (for example a preprint and its published paper)</th>
              <td>− {counts.duplicates_merged}</td>
            </tr>
            <tr className="total">
              <th scope="row">Publications counted in the overview</th>
              <td>{counts.publications}</td>
            </tr>
          </tbody>
        </table>
        <p>
          Records that aren’t counted are still kept. A peer review or correction appears on the page of the publication it is about.{" "}
          {plural(counts.companions_linked, "is", "are")} linked that way; the other {counts.companions - counts.companions_linked} are
          about works outside this collection.
        </p>
        <p>
          Topics come from OpenAlex’s automatic classifier. The {dataset.themes.filter((t) => t.id !== "other").length} most common topics
          get their own row; the rest share the “Other topics” row.
        </p>
      </section>

      <section aria-labelledby="issues">
        <h2 id="issues">Known gaps and oddities</h2>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Issue</th>
              <th scope="col">What it means</th>
              <th scope="col">Records</th>
            </tr>
          </thead>
          <tbody>
            {flags.map((flag) => (
              <tr key={flag}>
                <th scope="row">{FLAG_LABELS[flag]}</th>
                <td>{manifest.flags[flag]!.message}</td>
                <td>
                  {flagCounts[flag] ? (
                    <a href={toHash({ view: "overview", filters: { ...EMPTY_FILTERS, flag } })}>
                      {plural(flagCounts[flag]!, "publication")}
                    </a>
                  ) : (
                    plural(manifest.flags[flag]!.count, "record")
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </article>
  );
}
