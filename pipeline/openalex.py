"""Minimal OpenAlex client (stdlib only).

Only two calls are needed: drawing the initial sample that defines the
collection, and re-fetching the collection's members by ID on refresh.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Iterable, Iterator

API = "https://api.openalex.org/works"
USER_AGENT = "cirro-publication-explorer (https://github.com/kylekasky)"
# OpenAlex accepts up to 100 OR-ed values in one filter.
ID_BATCH = 100
RETRY_STATUSES = {429, 500, 502, 503, 504}


class OpenAlexError(RuntimeError):
    pass


def _params(extra: dict) -> dict:
    params = dict(extra)
    mailto = os.environ.get("OPENALEX_MAILTO")
    api_key = os.environ.get("OPENALEX_API_KEY")
    if mailto:
        params["mailto"] = mailto
    if api_key:
        params["api_key"] = api_key
    return params


def _get(params: dict, attempts: int = 5) -> dict:
    url = API + "?" + urllib.parse.urlencode(_params(params))
    delay = 2.0
    for attempt in range(1, attempts + 1):
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.load(response)
        except urllib.error.HTTPError as err:
            if err.code not in RETRY_STATUSES or attempt == attempts:
                raise OpenAlexError(f"OpenAlex HTTP {err.code} for {url}") from err
        except (urllib.error.URLError, TimeoutError) as err:
            if attempt == attempts:
                raise OpenAlexError(f"OpenAlex unreachable: {err}") from err
        time.sleep(delay)
        delay *= 2
    raise AssertionError("unreachable")


def sample_ids(filter_expr: str, size: int, seed: int) -> list[str]:
    """Draw a reproducible random sample of work IDs matching a filter."""
    ids: list[str] = []
    page = 1
    while len(ids) < size:
        data = _get(
            {
                "filter": filter_expr,
                "sample": str(size),
                "seed": str(seed),
                "per_page": "200",
                "page": str(page),
                "select": "id",
            }
        )
        results = data["results"]
        if not results:
            break
        ids.extend(short_id(work["id"]) for work in results)
        page += 1
    return ids[:size]


def fetch_works(ids: Iterable[str]) -> Iterator[dict]:
    """Yield full work records for the given IDs, in batches."""
    batch: list[str] = []
    for work_id in ids:
        batch.append(work_id)
        if len(batch) == ID_BATCH:
            yield from _fetch_batch(batch)
            batch = []
    if batch:
        yield from _fetch_batch(batch)


def _fetch_batch(ids: list[str]) -> list[dict]:
    data = _get({"filter": "openalex:" + "|".join(ids), "per_page": str(ID_BATCH)})
    return data["results"]


def short_id(openalex_url: str) -> str:
    return openalex_url.rsplit("/", 1)[-1]
