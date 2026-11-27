import { SCHEMA_VERSION, type DataFile, type Dataset, type Manifest, type PublicationRecord, type Theme } from "./types";

const DATA_URL = `${import.meta.env.BASE_URL}data/`;

export class DataLoadError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

async function fetchText(path: string, cache: RequestCache): Promise<string> {
  let response: Response;
  try {
    response = await fetch(DATA_URL + path, { cache });
  } catch {
    throw new DataLoadError("The data could not be downloaded. Check your connection and try again.", true);
  }
  if (!response.ok) {
    throw new DataLoadError(`The data file ${path.split("?")[0]} could not be loaded (HTTP ${response.status}).`, true);
  }
  return response.text();
}

async function sha256(text: string): Promise<string | null> {
  // crypto.subtle only exists on HTTPS and localhost; elsewhere skip the check.
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Load the manifest, then the files it names, and check they belong together.
 *
 * The manifest is always revalidated. Data files carry their content hash in
 * their name, so caches can keep them forever, a new release never overwrites
 * a file a reader already has, and the two can never be mixed.
 */
export async function loadDataset(): Promise<Dataset> {
  const manifest = JSON.parse(await fetchText("manifest.json", "no-cache")) as Manifest;
  if (manifest.schema_version !== SCHEMA_VERSION) {
    throw new DataLoadError(
      `The data uses format version ${manifest.schema_version}, but this page reads version ${SCHEMA_VERSION}. Reload to get the latest page.`,
      false,
    );
  }

  const load = async ({ path, sha256: expected }: DataFile) => {
    let text = await fetchText(path, "default");
    const first = await sha256(text);
    if (first !== null && first !== expected) {
      // The browser cache may hold a truncated copy; ask the server directly once.
      text = await fetchText(path, "reload");
      const actual = await sha256(text);
      if (actual !== null && actual !== expected) {
        throw new DataLoadError("A data file arrived damaged or incomplete, so nothing is shown rather than wrong numbers. Try again.", true);
      }
    }
    return JSON.parse(text);
  };

  const [publications, themes] = await Promise.all([load(manifest.files.publications), load(manifest.files.themes)]);
  const records = publications.records as PublicationRecord[];
  return {
    manifest,
    themes: themes.themes as Theme[],
    records,
    byId: new Map(records.map((r) => [r.id, r])),
  };
}
