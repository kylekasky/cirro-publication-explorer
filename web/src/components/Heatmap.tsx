import { scaleSequential } from "d3-scale";
import { interpolateBlues } from "d3-scale-chromatic";
import { isBucket, type Grid } from "../model";
import type { Theme } from "../types";
import { plural } from "../format";

interface Props {
  grid: Grid;
  themes: Theme[];
  theme: string | null;
  year: number | null;
  onSelect: (theme: string | null, year: number | null) => void;
}

/**
 * Topic-by-year counts as a real table: screen readers get row and column
 * headers for free, and every count is printed, not just encoded as color.
 */
export function Heatmap({ grid, themes, theme, year, onSelect }: Props) {
  // Start the scale a little above white so a count of 1 is still visible.
  const color = scaleSequential((t: number) => interpolateBlues(0.08 + t * 0.85)).domain([0, Math.max(grid.max, 1)]);
  const darkText = (value: number) => value / Math.max(grid.max, 1) < 0.55;
  const toggle = (nextTheme: string | null, nextYear: number | null) =>
    nextTheme === theme && nextYear === year ? onSelect(null, null) : onSelect(nextTheme, nextYear);

  return (
    <div className="heatmap-scroll" tabIndex={0} role="region" aria-labelledby="heatmap-caption">
      <table className="heatmap">
        <caption id="heatmap-caption">
          Publications by topic and year. Select a count, a topic or a year to list those publications.
        </caption>
        <thead>
          <tr>
            <th scope="col" className="corner">
              <button type="button" className="axis-button" aria-pressed={theme === null && year === null} onClick={() => onSelect(null, null)}>
                All topics
                <span className="axis-total">{grid.total}</span>
              </button>
            </th>
            {grid.years.map((y) => (
              <th scope="col" key={y}>
                <button
                  type="button"
                  className="axis-button year"
                  aria-pressed={theme === null && year === y}
                  aria-label={`${y}: ${plural(grid.columnTotals[y], "publication")}`}
                  onClick={() => toggle(null, y)}
                >
                  {y}
                  <span className="axis-total">{grid.columnTotals[y]}</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {themes.map((t) => (
            <tr key={t.id} className={[isBucket(t.id) && "bucket-row", theme === t.id && "selected-row"].filter(Boolean).join(" ") || undefined}>
              <th scope="row">
                <button
                  type="button"
                  className="axis-button topic"
                  aria-pressed={theme === t.id && year === null}
                  aria-label={`${t.label}: ${plural(grid.rowTotals[t.id], "publication")}`}
                  title={t.description ?? undefined}
                  onClick={() => toggle(t.id, null)}
                >
                  <span className="topic-label">
                    {t.label}
                    {t.id === "other" && <span className="topic-note"> {t.topic_ids.length} topics, shaded gray</span>}
                  </span>
                  <span className="axis-total">{grid.rowTotals[t.id]}</span>
                </button>
              </th>
              {grid.years.map((y) => {
                const value = grid.cells[t.id][y];
                const selected = theme === t.id && year === y;
                return (
                  <td key={y}>
                    <button
                      type="button"
                      className={`cell${selected ? " selected" : ""}${value === 0 ? " empty" : ""}`}
                      style={value > 0 && !isBucket(t.id) ? { background: color(value), color: darkText(value) ? "#0b2545" : "#fff" } : undefined}
                      aria-pressed={selected}
                      aria-label={`${t.label}, ${y}: ${plural(value, "publication")}`}
                      disabled={value === 0 && !selected}
                      onClick={() => toggle(t.id, y)}
                    >
                      {value === 0 ? <span aria-hidden="true">·</span> : value}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
