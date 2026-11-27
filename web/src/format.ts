import type { Author, FlagCode, PublicationRecord } from "./types";

// Short labels for the badges on result rows; the full explanation comes from
// the manifest so the pipeline stays the one place that defines each issue.
export const FLAG_LABELS: Record<FlagCode, string> = {
  missing_abstract: "No abstract",
  missing_doi: "No DOI",
  missing_venue: "No venue",
  low_topic_confidence: "Uncertain topic",
  no_topic: "No topic",
  date_may_be_year_only: "Year only",
  non_english: "Not in English",
  retracted: "Retracted",
  merged_versions: "Merged versions",
  untitled: "No title",
  unrecognized_type: "Unknown type",
  unlinked_companion: "Subject not in collection",
};

// Issues worth a badge in the result list; the rest show on the record page.
export const LIST_FLAGS: FlagCode[] = ["retracted", "missing_abstract", "low_topic_confidence", "merged_versions", "non_english"];

const dayFormat = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

export function formatPublished(record: PublicationRecord): string {
  if (!record.date || record.date_precision === "year") return record.year ? String(record.year) : "Date unknown";
  return dayFormat.format(new Date(`${record.date}T00:00:00Z`));
}

export function formatTimestamp(iso: string): string {
  return timeFormat.format(new Date(iso));
}

export function formatDay(isoDate: string): string {
  return dayFormat.format(new Date(`${isoDate.slice(0, 10)}T00:00:00Z`));
}

export function authorLine(authors: Author[], max = 3): string {
  if (authors.length === 0) return "Authors not listed";
  const names = authors.slice(0, max).map((a) => a.name);
  return authors.length > max ? `${names.join(", ")} + ${authors.length - max} more` : names.join(", ");
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

export function daysSince(iso: string, now = new Date()): number {
  return Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
}
