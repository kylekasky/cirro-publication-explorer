// All view state lives in the URL hash, so every view is linkable, the back
// button works, and a reader can share exactly what they are looking at.
//   #/?theme=T123&year=2022&q=tcr        overview with a selection
//   #/paper/W4221112093?theme=...         one record (filters kept for "back")
//   #/about                               about the data

import { useCallback, useEffect, useState } from "react";
import { EMPTY_FILTERS, TYPE_GROUP_KEYS, type Filters, type SortKey, type TypeGroup } from "./model";
import type { FlagCode } from "./types";

export type Route =
  | { view: "overview"; filters: Filters }
  | { view: "paper"; id: string; filters: Filters }
  | { view: "about"; filters: Filters };

const SORTS: SortKey[] = ["newest", "oldest", "cited", "title"];

export function parseHash(hash: string): Route {
  const [path, search = ""] = hash.replace(/^#/, "").split("?");
  const params = new URLSearchParams(search);
  const year = Number(params.get("year"));
  const sort = params.get("sort") as SortKey;
  const filters: Filters = {
    query: params.get("q") ?? "",
    types: (params.get("types") ?? "").split(",").filter((t): t is TypeGroup => (TYPE_GROUP_KEYS as string[]).includes(t)),
    flag: (params.get("flag") as FlagCode | null) || null,
    theme: params.get("theme") || null,
    year: Number.isInteger(year) && year > 0 ? year : null,
    sort: SORTS.includes(sort) ? sort : EMPTY_FILTERS.sort,
  };
  const paper = path.match(/^\/paper\/(W\d+)$/);
  if (paper) return { view: "paper", id: paper[1], filters };
  if (path === "/about") return { view: "about", filters };
  return { view: "overview", filters };
}

export function toHash(route: Route): string {
  const { filters } = route;
  const params = new URLSearchParams();
  if (filters.query) params.set("q", filters.query);
  if (filters.types.length) params.set("types", filters.types.join(","));
  if (filters.flag) params.set("flag", filters.flag);
  if (filters.theme) params.set("theme", filters.theme);
  if (filters.year) params.set("year", String(filters.year));
  if (filters.sort !== EMPTY_FILTERS.sort) params.set("sort", filters.sort);
  const path = route.view === "paper" ? `/paper/${route.id}` : route.view === "about" ? "/about" : "/";
  const search = params.toString();
  return `#${path}${search ? `?${search}` : ""}`;
}

export function useRoute(): [Route, (route: Route, options?: { replace?: boolean }) => void] {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  const navigate = useCallback((next: Route, options: { replace?: boolean } = {}) => {
    const hash = toHash(next);
    if (options.replace) {
      window.history.replaceState(null, "", hash);
      setRoute(parseHash(hash));
    } else {
      window.location.hash = hash;
    }
  }, []);

  return [route, navigate];
}
