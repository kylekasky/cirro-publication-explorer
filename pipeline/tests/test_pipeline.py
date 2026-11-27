import gzip
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from pipeline import cli
from pipeline.normalize import companion_subject, normalize_snapshot, rebuild_abstract
from pipeline.validate import ValidationError, check, check_fetch, check_shrink

LONG_ABSTRACT = "Single cell sequencing of tumour infiltrating T cells reveals exhausted and memory states across patients and timepoints."


def work(wid, title, *, type="article", year=2022, doi=None, topic="T1", score=0.95, abstract=True, cites=0, **extra):
    record = {
        "id": f"https://openalex.org/{wid}",
        "title": title,
        "type": type,
        "publication_year": year,
        "publication_date": f"{year}-05-04",
        "doi": f"https://doi.org/{doi}" if doi else None,
        "primary_location": {"source": {"display_name": "Journal", "type": "journal"}, "landing_page_url": None},
        "primary_topic": {"id": f"https://openalex.org/{topic}", "display_name": f"Topic {topic}", "score": score, "subfield": {"display_name": "Immunology"}} if topic else None,
        "abstract_inverted_index": {w: [i] for i, w in enumerate(LONG_ABSTRACT.split())} if abstract else None,
        "cited_by_count": cites,
        "language": "en",
        "authorships": [{"author": {"display_name": "A. Author", "orcid": None}}],
    }
    record.update(extra)
    return record


def by_id(records):
    return {r["id"]: r for r in records}


class AbstractTests(unittest.TestCase):
    def test_rebuilds_words_in_position_order_and_strips_markup(self):
        inverted = {"cells": [1], "<jats:p>T": [0], "expand": [2]} | {f"w{i}": [i + 3] for i in range(20)}
        self.assertTrue(rebuild_abstract(inverted).startswith("T cells expand w0"))

    def test_stub_abstracts_count_as_missing(self):
        self.assertIsNone(rebuild_abstract({"Abstract": [0], "not": [1], "available": [2]}))


class CompanionTitleTests(unittest.TestCase):
    def test_extracts_subject_from_common_companion_titles(self):
        cases = {
            'Decision letter for "Single cell resolution of plasma cells"': "Single cell resolution of plasma cells",
            "Reviewer #1 (Public Review): A single-cell atlas of wounds": "A single-cell atlas of wounds",
            "Faculty Opinions recommendation of Single-cell mapping of thymus": "Single-cell mapping of thymus",
            "Correction: Single-cell sequencing resolves immune cells": "Single-cell sequencing resolves immune cells",
            "eLife Assessment: Multi-omics single-cell analysis": "Multi-omics single-cell analysis",
        }
        for title, subject in cases.items():
            self.assertEqual(companion_subject(title), subject, title)

    def test_ordinary_titles_have_no_subject(self):
        self.assertIsNone(companion_subject("Reviewing single-cell methods in immunology"))


class RelationshipTests(unittest.TestCase):
    def test_preprint_and_published_version_merge_into_one_counted_record(self):
        records, themes = normalize_snapshot([
            work("W1", "Single-cell atlas of T cells", type="preprint", year=2021),
            work("W2", "Single‐Cell Atlas of T Cells.", year=2022, doi="10.1/abc", cites=40),
        ])
        r = by_id(records)
        self.assertTrue(r["W2"]["counted"])
        self.assertFalse(r["W1"]["counted"])
        self.assertEqual(r["W1"]["duplicate_of"], "W2")
        self.assertEqual(r["W2"]["version_ids"], ["W1"])
        self.assertEqual(sum(t["count"] for t in themes), 1)

    def test_same_title_years_apart_are_different_works(self):
        records, _ = normalize_snapshot([work("W1", "Editorial overview", year=2018), work("W2", "Editorial overview", year=2024)])
        self.assertTrue(all(r["counted"] for r in records))

    def test_companions_link_by_doi_suffix_or_title_and_are_not_counted(self):
        records, themes = normalize_snapshot([
            work("W1", "Plasma cell fate programming", doi="10.1002/eji.1"),
            work("W2", 'Decision letter for "Something else"', type="peer-review", doi="10.1002/eji.1/v1/decision1"),
            work("W3", "Correction: Plasma cell fate programming", type="erratum"),
            work("W4", "Correction: A paper outside the collection", type="erratum"),
        ])
        r = by_id(records)
        self.assertEqual(r["W1"]["companion_ids"], ["W2", "W3"])
        self.assertEqual(r["W2"]["about_id"], "W1")
        self.assertIsNone(r["W4"]["about_id"])
        self.assertIn("unlinked_companion", r["W4"]["flags"])
        self.assertEqual(sum(t["count"] for t in themes), 1)

    def test_companion_of_a_merged_version_attaches_to_the_kept_version(self):
        records, _ = normalize_snapshot([
            work("W1", "Clonal ignorance of T cells", type="preprint", year=2020, doi="10.1101/pre"),
            work("W2", "Clonal ignorance of T cells", year=2021, doi="10.1/pub"),
            work("W3", "Review for 'x'", type="peer-review", doi="10.1101/pre/review1"),
        ])
        r = by_id(records)
        self.assertEqual(r["W3"]["about_id"], "W2")

    def test_merging_is_transitive_across_title_and_doi_matches(self):
        records, themes = normalize_snapshot([
            work("W1", "Clonal ignorance of T cells", type="preprint", year=2020),
            work("W2", "Clonal ignorance of T cells", year=2021, doi="10.1/pub"),
            work("W3", "Clonal ignorance of T-cells revisited (corrected title)", year=2021, doi="10.1/pub"),
        ])
        self.assertEqual(sum(r["counted"] for r in records), 1)
        self.assertEqual(sum(t["count"] for t in themes), 1)

    def test_conference_session_code_does_not_hide_the_journal_version(self):
        records, _ = normalize_snapshot([
            work("W1", "ISID1589 - Single-cell RNA sequencing of psoriatic skin", type="other", doi="10.2/conf"),
            work("W2", "Single-cell RNA sequencing of psoriatic skin", doi="10.1/jid"),
        ])
        r = by_id(records)
        self.assertEqual(r["W1"]["duplicate_of"], "W2")

    def test_companion_with_an_ambiguous_title_stays_unlinked(self):
        records, _ = normalize_snapshot([
            work("W1", "Annual immunology review", year=2018),
            work("W2", "Annual immunology review", year=2024),
            work("W3", "Correction: Annual immunology review", type="erratum"),
        ])
        r = by_id(records)
        self.assertIsNone(r["W3"]["about_id"])
        self.assertEqual(r["W1"]["companion_ids"] + r["W2"]["companion_ids"], [])


class ThemeTests(unittest.TestCase):
    def test_rare_topics_fold_into_other_and_missing_topics_are_kept(self):
        works = [work(f"W{i}", f"Paper {i}", topic="TA") for i in range(3)]
        works += [work("W10", "Rare one", topic="TB"), work("W11", "Rare two", topic="TC"), work("W12", "Unsorted", topic=None)]
        records, themes = normalize_snapshot(works, max_themes=1)
        self.assertEqual([t["id"] for t in themes], ["TA", "other", "unclassified"])
        self.assertEqual([t["count"] for t in themes], [3, 2, 1])
        self.assertIn("no_topic", by_id(records)["W12"]["flags"])

    def test_low_confidence_and_year_only_dates_are_flagged(self):
        records, _ = normalize_snapshot([work("W1", "Paper", score=0.2, publication_date="2020-01-01", abstract=False, doi=None)])
        self.assertEqual(records[0]["flags"], ["date_may_be_year_only", "low_topic_confidence", "missing_abstract", "missing_doi"])


class ValidationTests(unittest.TestCase):
    def setUp(self):
        self.records, self.themes = normalize_snapshot([work("W1", "Paper one"), work("W2", "Paper two")])

    def test_valid_build_passes(self):
        check(self.records, self.themes, raw_count=2)

    def test_dropped_record_fails(self):
        with self.assertRaises(ValidationError):
            check(self.records, self.themes, raw_count=3)

    def test_dangling_link_fails(self):
        self.records[0]["companion_ids"] = ["W999"]
        with self.assertRaises(ValidationError):
            check(self.records, self.themes, raw_count=2)

    def test_large_drop_against_previous_build_fails(self):
        previous = {"counts": {"publications": 100}}
        check_shrink(previous, 95)
        with self.assertRaises(ValidationError):
            check_shrink(previous, 80)

    def test_dangling_merge_link_is_reported_not_crashed(self):
        self.records[0]["duplicate_of"] = "W999"
        self.records[0]["counted"] = False
        with self.assertRaises(ValidationError) as caught:
            check(self.records, self.themes, raw_count=2)
        self.assertTrue(any("missing record W999" in p for p in caught.exception.problems))

    def test_one_way_link_from_the_kept_side_fails(self):
        self.records[0]["version_ids"] = ["W2"]
        with self.assertRaises(ValidationError):
            check(self.records, self.themes, raw_count=2)

    def test_incomplete_fetch_is_refused(self):
        check_fetch({"requested": 3, "returned": 3, "missing_ids": []})
        with self.assertRaises(ValidationError):
            check_fetch({"requested": 3, "returned": 2, "missing_ids": ["W3"]})


class BuildTests(unittest.TestCase):
    def test_build_is_byte_identical_for_the_same_snapshot_and_refuses_a_bad_refresh(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            collection = tmp / "collection.json"
            collection.write_text(json.dumps({
                "id": "c", "title": "C", "description": "d", "source": {}, "selected_at": "2026-01-01",
                "max_themes": 8, "members": [f"W{i}" for i in range(20)],
            }))
            raw = tmp / "raw"
            for name, count in (("s1", 20), ("s2", 10)):
                (raw / name).mkdir(parents=True)
                with gzip.open(raw / name / "works.jsonl.gz", "wt") as fh:
                    for i in range(count):
                        fh.write(json.dumps(work(f"W{i}", f"Paper {i}")) + "\n")
                # s2 is a complete fetch of a collection that shrank by half.
                (raw / name / "fetch.json").write_text(json.dumps({"fetched_at": "2026-01-01T00:00:00Z", "requested": count, "returned": count, "missing_ids": []}))

            out = tmp / "out"
            with mock.patch.object(cli, "COLLECTION_FILE", collection), mock.patch.object(cli, "RAW_DIR", raw):
                cli.main(["build", "--snapshot", "s1", "--out", str(out)])
                first = {p.name: p.read_bytes() for p in out.iterdir()}
                cli.main(["build", "--snapshot", "s1", "--out", str(out)])
                self.assertEqual(first, {p.name: p.read_bytes() for p in out.iterdir()})

                with self.assertRaises(SystemExit):
                    cli.main(["build", "--snapshot", "s2", "--out", str(out)])
                self.assertEqual(first, {p.name: p.read_bytes() for p in out.iterdir()})


if __name__ == "__main__":
    unittest.main()
