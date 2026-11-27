// Shapes of the files in public/data, written by the Python pipeline.
// DATA.md documents each field; keep the two in step.

export const SCHEMA_VERSION = 1;

export type FlagCode =
  | "missing_abstract"
  | "missing_doi"
  | "missing_venue"
  | "low_topic_confidence"
  | "no_topic"
  | "date_may_be_year_only"
  | "non_english"
  | "retracted"
  | "merged_versions"
  | "untitled"
  | "unrecognized_type"
  | "unlinked_companion";

export interface Topic {
  id: string;
  name: string;
  score: number;
  subfield: string | null;
}

export interface Author {
  name: string;
  orcid: string | null;
}

export interface PublicationRecord {
  id: string;
  kind: "publication" | "companion";
  type: string;
  type_label: string;
  title: string | null;
  year: number | null;
  date: string | null;
  date_precision: "day" | "year";
  venue: string | null;
  venue_type: string | null;
  doi: string | null;
  pmid: string | null;
  url: string | null;
  openalex_url: string;
  open_access_url: string | null;
  authors: Author[];
  authors_truncated: boolean;
  abstract: string | null;
  language: string | null;
  topic: Topic | null;
  theme_id: string;
  keywords: string[];
  cited_by_count: number;
  retracted: boolean;
  source_updated: string | null;
  counted: boolean;
  duplicate_of: string | null;
  version_ids: string[];
  about_id: string | null;
  about_title: string | null;
  companion_ids: string[];
  flags: FlagCode[];
}

export interface Theme {
  id: string;
  label: string;
  subfield: string | null;
  topic_ids: string[];
  description: string | null;
  count: number;
}

/** A data file named by its content hash, e.g. publications.1dc868ee36f0d527.json. */
export interface DataFile {
  path: string;
  sha256: string;
}

export interface Manifest {
  schema_version: number;
  collection: {
    id: string;
    title: string;
    description: string;
    selected_at: string;
    source: { api: string; filter: string; sample_size: number; seed: number };
  };
  snapshot: {
    id: string;
    fetched_at: string;
    source: string;
    requested: number;
    returned: number;
    missing_ids: string[];
  };
  counts: {
    records: number;
    publications: number;
    duplicates_merged: number;
    companions: number;
    companions_linked: number;
  };
  years: [number, number];
  flags: Partial<Record<FlagCode, { count: number; message: string }>>;
  files: { publications: DataFile; themes: DataFile };
}

export interface Dataset {
  manifest: Manifest;
  themes: Theme[];
  records: PublicationRecord[];
  byId: Map<string, PublicationRecord>;
}
