import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGrid, EMPTY_FILTERS, filterRecords, selectRecords, type Filters } from "./model";
import { parseHash, toHash } from "./route";
import type { Manifest, PublicationRecord, Theme } from "./types";

// Run against the real published files: the guarantee readers rely on is that
// the overview's numbers match the lists behind them for *this* data.
const read = (name: string) => JSON.parse(readFileSync(new URL(`../public/data/${name}`, import.meta.url), "utf8"));
const manifest = read("manifest.json") as Manifest;
const records = read(manifest.files.publications.path).records as PublicationRecord[];
const themes = read(manifest.files.themes.path).themes as Theme[];

const scenarios: Filters[] = [
  EMPTY_FILTERS,
  { ...EMPTY_FILTERS, query: "t cell" },
  { ...EMPTY_FILTERS, types: ["preprint", "review"] },
  { ...EMPTY_FILTERS, flag: "missing_abstract" },
];

describe("overview and list agree", () => {
  it.each(scenarios)("every count equals the records it opens (%o)", (filters) => {
    const filtered = filterRecords(records, filters);
    const grid = buildGrid(filtered, themes, manifest.years);
    for (const theme of themes) {
      expect(grid.rowTotals[theme.id]).toBe(selectRecords(filtered, theme.id, null).length);
      for (const year of grid.years) {
        expect(grid.cells[theme.id][year]).toBe(selectRecords(filtered, theme.id, year).length);
      }
    }
    for (const year of grid.years) expect(grid.columnTotals[year]).toBe(selectRecords(filtered, null, year).length);
    // Nothing counted falls outside the grid.
    expect(Object.values(grid.rowTotals).reduce((a, b) => a + b, 0)).toBe(filtered.length);
  });

  it("matches the totals the pipeline recorded", () => {
    const grid = buildGrid(filterRecords(records, EMPTY_FILTERS), themes, manifest.years);
    expect(grid.total).toBe(manifest.counts.publications);
    for (const theme of themes) expect(grid.rowTotals[theme.id]).toBe(theme.count);
  });

  it("never counts peer reviews, corrections or merged versions", () => {
    const filtered = filterRecords(records, EMPTY_FILTERS);
    expect(filtered.every((r) => r.kind === "publication" && r.duplicate_of === null)).toBe(true);
  });
});

describe("URL state", () => {
  it("round-trips a full selection", () => {
    const route = {
      view: "paper" as const,
      id: "W123",
      filters: { query: "tcr & bcr", types: ["preprint" as const], flag: "missing_doi" as const, theme: "T1", year: 2021, sort: "cited" as const },
    };
    expect(parseHash(toHash(route))).toEqual(route);
  });

  it("ignores unknown or malformed values instead of failing", () => {
    expect(parseHash("#/?types=bogus,review&year=abc&sort=sideways")).toEqual({
      view: "overview",
      filters: { ...EMPTY_FILTERS, types: ["review"] },
    });
  });
});
