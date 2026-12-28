import copy
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("evidence_check", Path(__file__).with_name("check.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

NOW = "2026-12-23T13:00:00+00:00"
URL = "https://example.com/evidence"
DATA = {"snapshot": "2026-12-23", "companies": {}, "nodes": [{"id": "p", "source": "doc"}],
        "edges": [], "sources": {"doc": {"url": URL, "title": "Doc", "checked": "2026-12-23"},
                                  "unused": {"url": "https://example.org/other"}}}
EMPTY = {"schema": 1, "sources": {}}


def observation(digest, normalizer=m.NORMALIZER):
    return {"ok": True, "digest": digest * 64, "normalizer": normalizer,
            "length": 100, "effective_url": URL}


def snap(prev, obs, reviewed=EMPTY, data=DATA, missing=False):
    return m.snapshot(data, prev, reviewed, {"doc": obs}, NOW, missing)


class MonitorTests(unittest.TestCase):
    def test_normalization_ignores_navigation_and_scripts(self):
        main = "An important supplier document with evidence for a configured hardware service. " * 3
        a = f"<html><head><title>Doc</title></head><body><nav>One</nav><main>{main}</main><script>1</script></body></html>"
        b = a.replace("One", "Two").replace("1</script>", "2</script>").replace("service. ", "service.\n ")
        self.assertEqual(m.normalize(a.encode(), "text/html"), m.normalize(b.encode(), "text/html"))
        self.assertNotEqual(m.normalize(a.encode(), "text/html"), m.normalize(a.replace("hardware", "software").encode(), "text/html"))

    def test_challenge_empty_and_fake_pdf_are_not_observations(self):
        with self.assertRaises(ValueError):
            m.normalize(b"<title>Just a moment...</title><body>Verify your browser</body>", "text/html")
        with self.assertRaises(ValueError):
            m.normalize(b"", "text/plain")
        with self.assertRaises(ValueError):
            m.normalize(b"<html>not a PDF</html>", "application/pdf")
        self.assertEqual(m.normalize(b"%PDF-1.7 data", "application/pdf")[0], "pdf-bytes-v1")

    def test_only_declared_https_hosts(self):
        for url in ["http://example.com", "https://user:pass@example.com", "https://127.0.0.1", "https://foo.internal", "https://example.com:8080"]:
            with self.assertRaises(ValueError):
                m.public_host(url)
        self.assertEqual(m.public_host("https://www.example.com/a", {"example.com"}), "www.example.com")
        with self.assertRaises(ValueError):
            m.public_host("https://other.example.net", {"example.com"})

    def test_referenced_sources_excludes_unrelated_documents(self):
        self.assertEqual(list(m.referenced_sources(DATA)), ["doc"])

    def test_new_baseline_then_unchanged(self):
        state, report = snap(EMPTY, observation("a"), missing=True)
        self.assertEqual(report["counts"]["baseline"], 1)
        self.assertTrue(report["baseline_missing"])
        self.assertFalse(report["review_required"])
        _, report = snap(state, observation("a"))
        self.assertEqual(report["counts"]["unchanged"], 1)

    def test_change_persists_until_review_or_reversion(self):
        state, _ = snap(EMPTY, observation("a"))
        state, report = snap(state, observation("b"))
        self.assertTrue(report["review_required"])
        self.assertEqual(report["sources"][0]["baseline_digest"], "a" * 64)
        state, report = snap(state, observation("b"))
        self.assertEqual(report["pending_reviews"], 1)
        _, reverted = snap(state, observation("a"))
        self.assertFalse(reverted["review_required"])
        pin = {"schema": 1, "sources": {"doc": {"url": URL, "normalizer": m.NORMALIZER, "digest": "b" * 64, "at": NOW}}}
        _, accepted = snap(state, observation("b"), reviewed=pin)
        self.assertEqual(accepted["pending_reviews"], 0)

    def test_durable_review_pin_survives_cache_loss(self):
        pin = {"schema": 1, "sources": {"doc": {"url": URL, "normalizer": m.NORMALIZER, "digest": "a" * 64}}}
        _, report = snap(EMPTY, observation("b"), reviewed=pin, missing=True)
        self.assertTrue(report["review_required"])

    def test_failure_retains_fingerprint_and_escalates_after_three(self):
        state, _ = snap(EMPTY, observation("a"))
        for i in range(3):
            state, report = snap(state, {"ok": False, "error": "HTTP 403"})
            self.assertEqual(report["sources"][0]["observed_digest"], "a" * 64)
            self.assertEqual(report["sources"][0]["consecutive_failures"], i + 1)
            self.assertEqual(report["review_required"], i == 2)
        _, report = snap(state, observation("a"))
        self.assertFalse(report["review_required"])

    def test_failure_preserves_pending_review(self):
        state, _ = snap(EMPTY, observation("a"))
        state, _ = snap(state, observation("b"))
        _, report = snap(state, {"ok": False, "error": "HTTP 503"})
        self.assertTrue(report["sources"][0]["pending_review"])
        self.assertTrue(report["review_required"])

    def test_different_document_format_requires_review_until_pin(self):
        state, _ = snap(EMPTY, observation("a"))
        state, report = snap(state, observation("b", "pdf-bytes-v1"))
        self.assertTrue(report["review_required"])
        state, report = snap(state, observation("b", "pdf-bytes-v1"))
        self.assertTrue(report["review_required"])
        pin = {"schema": 1, "sources": {"doc": {"url": URL, "normalizer": "pdf-bytes-v1", "digest": "b" * 64}}}
        _, report = snap(state, observation("b", "pdf-bytes-v1"), pin)
        self.assertFalse(report["review_required"])

    def test_url_change_not_compared_as_old_document(self):
        state, _ = snap(EMPTY, observation("a"))
        newer = copy.deepcopy(DATA)
        newer["sources"]["doc"]["url"] = "https://example.com/other"
        state, report = snap(state, observation("b"), data=newer)
        self.assertTrue(report["review_required"])
        self.assertIn("URL changed", report["sources"][0]["note"])

    def test_reviewed_graph_diff_not_source_checked_dates(self):
        newer = copy.deepcopy(DATA)
        newer["sources"]["doc"]["checked"] = "2026-12-24"
        self.assertEqual(m.compare_catalogs(DATA, newer)["changes"], [])
        newer["nodes"][0]["region"] = "EU"
        self.assertEqual(m.compare_catalogs(DATA, newer)["changes"][0]["kind"], "nodes")

    def test_ack_requires_matching_digest_and_real_success(self):
        from argparse import Namespace
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            data, reviews, report = root / "data.json", root / "reviewed.json", root / "report.json"
            m.write_json(data, DATA)
            m.write_json(reviews, EMPTY)
            _, result = snap(EMPTY, observation("a"))
            m.write_json(report, result)
            args = Namespace(data=data, reviewed=reviews, report=report, source="doc", digest="b" * 64)
            with self.assertRaises(ValueError):
                m.acknowledge(args)
            args.digest = "a" * 64
            self.assertEqual(m.acknowledge(args), 0)
            self.assertEqual(m.read_json(reviews)["sources"]["doc"]["digest"], args.digest)
            result["synthetic"] = True
            m.write_json(report, result)
            with self.assertRaises(ValueError):
                m.acknowledge(args)


if __name__ == "__main__":
    unittest.main()
