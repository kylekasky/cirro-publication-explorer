// Everything the page shows is derived here from one array of records, so the
// heatmap counts and the result list can never disagree.

import type { FlagCode, PublicationRecord, Theme } from "./types";

export const TYPE_GROUPS = {
  article: { label: "Articles", types: ["article", "letter", "report"] },
  review: { label: "Reviews", types: ["review"] },
  preprint: { label: "Preprints", types: ["preprint"] },
  conference: { label: "Conference items", types: ["conference-abstract", "conference-paper"] },
  other: { label: "Other", types: ["book-chapter", "book", "dissertation", "dataset", "other"] },
} as const;

export type TypeGroup = keyof typeof TYPE_GROUPS;
export const TYPE_GROUP_KEYS = Object.keys(TYPE_GROUPS) as TypeGroup[];

export type SortKey = "newest" | "oldest" | "cited" | "title";

export interface Filters {
  query: string;
  types: TypeGroup[]; // empty means every type
  flag: FlagCode | null;
  theme: string | null;
  year: number | null;
  sort: SortKey;
}

export const EMPTY_FILTERS: Filters = { query: "", types: [], flag: null, theme: null, year: null, sort: "newest" };

export function typeGroupOf(type: string): TypeGroup {
  for (const key of TYPE_GROUP_KEYS) {
    if ((TYPE_GROUPS[key].types as readonly string[]).includes(type)) return key;
  }
  return "other";
}

const searchCache = new WeakMap<PublicationRecord, string>();

export function matchesQuery(record: PublicationRecord, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  let text = searchCache.get(record);
  if (text === undefined) {
    text = [record.title, record.venue, record.doi, record.topic?.name, ...record.keywords, ...record.authors.map((a) => a.name)]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    searchCache.set(record, text);
  }
  return terms.every((term) => text.includes(term));
}

/** Records that pass search, type and data-issue filters (not the theme/year selection). */
export function filterRecords(records: PublicationRecord[], filters: Filters): PublicationRecord[] {
  return records.filter(
    (r) =>
      r.counted &&
      (filters.types.length === 0 || filters.types.includes(typeGroupOf(r.type))) &&
      (filters.flag === null || r.flags.includes(filters.flag)) &&
      matchesQuery(r, filters.query),
  );
}

/** The theme/year selection on top of filterRecords; null means "any". */
export function selectRecords(filtered: PublicationRecord[], theme: string | null, year: number | null): PublicationRecord[] {
  return filtered.filter((r) => (theme === null || r.theme_id === theme) && (year === null || r.year === year));
}

export interface Grid {
  years: number[];
  cells: Record<string, Record<number, number>>;
  rowTotals: Record<string, number>;
  columnTotals: Record<number, number>;
  total: number;
  max: number;
}

/** "Other topics" and "No topic assigned": rows that collect records rather than name a topic. */
export function isBucket(themeId: string): boolean {
  return themeId === "other" || themeId === "unclassified";
}

export function buildGrid(filtered: PublicationRecord[], themes: Theme[], years: [number, number]): Grid {
  const yearList: number[] = [];
  for (let y = years[0]; y <= years[1]; y++) yearList.push(y);
  const cells: Grid["cells"] = {};
  const rowTotals: Grid["rowTotals"] = {};
  const columnTotals: Grid["columnTotals"] = {};
  for (const theme of themes) {
    cells[theme.id] = Object.fromEntries(yearList.map((y) => [y, 0]));
    rowTotals[theme.id] = 0;
  }
  for (const y of yearList) columnTotals[y] = 0;

  for (const r of filtered) {
    if (r.year === null || !(r.theme_id in cells) || !(r.year in columnTotals)) continue;
    cells[r.theme_id][r.year] += 1;
    rowTotals[r.theme_id] += 1;
    columnTotals[r.year] += 1;
  }
  // Bucket rows mix many topics, so they would set the scale for real topics.
  const max = Math.max(0, ...themes.filter((t) => !isBucket(t.id)).flatMap((t) => yearList.map((y) => cells[t.id][y])));
  return { years: yearList, cells, rowTotals, columnTotals, total: filtered.length, max };
}

export function sortRecords(records: PublicationRecord[], sort: SortKey): PublicationRecord[] {
  const byTitle = (a: PublicationRecord, b: PublicationRecord) => (a.title ?? "").localeCompare(b.title ?? "");
  const byDate = (a: PublicationRecord, b: PublicationRecord) => (a.date ?? "").localeCompare(b.date ?? "");
  const sorted = [...records];
  switch (sort) {
    case "newest":
      return sorted.sort((a, b) => byDate(b, a) || byTitle(a, b));
    case "oldest":
      return sorted.sort((a, b) => byDate(a, b) || byTitle(a, b));
    case "cited":
      return sorted.sort((a, b) => b.cited_by_count - a.cited_by_count || byTitle(a, b));
    case "title":
      return sorted.sort(byTitle);
  }
}
