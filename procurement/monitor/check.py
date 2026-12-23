#!/usr/bin/env python3
"""Check public evidence documents; never infer or rewrite supplier facts.

State and reports contain fingerprints and metadata only, not document bodies.
The first successful observation is an unreviewed content baseline. Durable
review acknowledgements are explicit hash pins in the repository.
"""
import argparse
import concurrent.futures
import hashlib
import ipaddress
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA = ROOT / "web/data.json"
DEFAULT_REVIEWED = ROOT / "monitor/reviewed.json"
DEFAULT_SEED = ROOT / "monitor/initial-state.json"
OUT = ROOT / "monitor/out"
SCHEMA = 1
MAX_BYTES = 8 * 1024 * 1024
TIMEOUT = 15
FAILURE_THRESHOLD = 3
HEX = re.compile(r"^[0-9a-f]{64}$")
NORMALIZER = "visible-text-v1"


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def read_json(path, default=None):
    if default is not None and not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    temp.replace(path)


class VisibleText(HTMLParser):
    # Navigation, tracking markup, and JS are intentionally ignored. The
    # fingerprint is a triage signal, not a semantic or compliance classifier.
    SKIP = {"script", "style", "noscript", "svg", "header", "footer", "nav", "template"}
    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link",
            "meta", "param", "source", "track", "wbr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.text = []
        self.main = []
        self.title = []

    def handle_starttag(self, tag, attrs):
        if tag not in self.VOID:
            self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        pass

    def handle_endtag(self, tag):
        if tag in self.stack:
            last = len(self.stack) - 1 - self.stack[::-1].index(tag)
            del self.stack[last:]

    def handle_data(self, text):
        if not text.strip() or any(tag in self.SKIP for tag in self.stack):
            return
        if "title" in self.stack:
            self.title.append(text)
        if "head" in self.stack:
            return
        self.text.append(text)
        if "main" in self.stack or "article" in self.stack:
            self.main.append(text)


def normalize(body, content_type, charset="utf-8"):
    if not body:
        raise ValueError("Empty response")
    if body.startswith(b"%PDF-"):
        return "pdf-bytes-v1", body
    if content_type == "application/pdf":
        raise ValueError("Response claims PDF but is not a PDF")
    if content_type not in {"text/html", "application/xhtml+xml", "text/plain"}:
        raise ValueError("Unsupported response type: " + content_type)
    decoded = body.decode(charset or "utf-8", errors="replace")
    if content_type != "text/plain":
        parser = VisibleText()
        parser.feed(decoded)
        title = " ".join(parser.title).strip()
        if re.search(r"^(access denied|just a moment|attention required|verify (?:that )?you are human|request blocked|robot check|captcha|page not found|forbidden|404)(?:\b|[.!])", title, re.I):
            raise ValueError("Access challenge or error page")
        main = " ".join(parser.main)
        decoded = main if len(main.strip()) >= 80 else " ".join(parser.text)
    normalized = " ".join(decoded.split())
    if len(normalized) < 80:
        raise ValueError("Insufficient visible document text")
    return NORMALIZER, normalized.encode("utf-8")


def public_host(url, hosts=None):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port not in (None, 443):
        raise ValueError("Only ordinary HTTPS evidence URLs are permitted")
    host = parsed.hostname
    if not host or "." not in host or host.endswith((".local", ".internal", ".localhost", ".")):
        raise ValueError("Invalid public evidence hostname")
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        raise ValueError("IP literal evidence URLs are not permitted")
    if hosts is not None and host.removeprefix("www.") not in hosts:
        raise ValueError("Redirect outside declared evidence hosts")
    return host


class EvidenceRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, hosts):
        self.hosts = hosts

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        public_host(newurl, self.hosts)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_source(url, hosts):
    public_host(url, hosts)
    request = urllib.request.Request(url, headers={
        "User-Agent": "EU-AI-Stack-EvidenceMonitor/0.1 (+https://github.com/dunyakirkali/eu_ai_stack)",
        "Accept": "text/html, application/xhtml+xml, application/pdf, text/plain;q=0.8",
        "Accept-Encoding": "identity",
    })
    opener = urllib.request.build_opener(EvidenceRedirect(hosts))
    with opener.open(request, timeout=TIMEOUT) as response:
        public_host(response.geturl(), hosts)
        if response.headers.get("Content-Encoding", "identity").lower() != "identity":
            raise ValueError("Unsupported content encoding")
        body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError("Document exceeds bounded size")
        media = response.headers.get_content_type()
        normalizer, content = normalize(body, media, response.headers.get_content_charset())
        return {
            "digest": hashlib.sha256(content).hexdigest(),
            "normalizer": normalizer,
            "length": len(content),
            "effective_url": response.geturl(),
        }


def referenced_sources(data):
    ids = set()
    for company in data["companies"].values():
        if company.get("countrySource") not in (None, "root_catalog"):
            ids.add(company["countrySource"])
    for node in data["nodes"]:
        for key in ("source", "regionSource", "portabilitySource"):
            if node.get(key):
                ids.add(node[key])
    ids.update(edge["source"] for edge in data["edges"])
    missing = ids - data["sources"].keys()
    if missing:
        raise ValueError("Missing evidence source definitions: " + ", ".join(sorted(missing)))
    return {key: data["sources"][key] for key in sorted(ids)}


def checked(source, fetcher, hosts):
    try:
        result = fetcher(source["url"], hosts)
        if not HEX.fullmatch(result.get("digest", "")) or not result.get("normalizer"):
            raise ValueError("Invalid observation")
        return {"ok": True, **result}
    except (OSError, ValueError, UnicodeError, LookupError) as exc:
        # No response body or remote text in logs. HTTP codes are useful for triage.
        if isinstance(exc, urllib.error.HTTPError):
            reason = "HTTP " + str(exc.code)
        elif isinstance(exc, ValueError):
            reason = str(exc)[:160]
        else:
            reason = type(exc).__name__
        return {"ok": False, "error": reason}


def snapshot(data, previous, reviewed, observations, checked_at, baseline_missing=False):
    if previous.get("schema") != SCHEMA or reviewed.get("schema") != SCHEMA:
        raise ValueError("Unsupported state/review schema")
    states = {}
    report = []
    for sid, source in referenced_sources(data).items():
        url = source["url"]
        old = previous["sources"].get(sid, {})
        pin = reviewed["sources"].get(sid, {})
        # Never compare document hashes from different URLs or normalizers.
        url_changed = bool(old and old.get("url") != url)
        if url_changed:
            old = {"transition": "Source URL changed; manual review required"}
        if pin.get("url") != url:
            pin = {}
        accepted = old.get("baseline")
        last = old.get("last")
        errors = old.get("failures", 0)
        obs = observations[sid]
        status = "unavailable"
        pending = bool(old.get("pending", False))
        transition = old.get("transition")
        note = transition
        if obs["ok"]:
            normalizer = obs["normalizer"]
            if (accepted and accepted["normalizer"] != normalizer) or (pin and pin.get("normalizer") != normalizer):
                accepted = None
                transition = "Document format/normalizer changed; manual review required"
            last = {key: obs[key] for key in ("digest", "normalizer", "length", "effective_url")}
            last["at"] = checked_at
            errors = 0
            valid_pin = pin.get("normalizer") == normalizer and HEX.fullmatch(pin.get("digest", ""))
            # A committed review pin is a durable baseline even after cache loss.
            if valid_pin:
                accepted = {"digest": pin["digest"], "normalizer": normalizer, "at": pin.get("at")}
                if pin["digest"] == last["digest"]:
                    transition = None
            if accepted is None:
                accepted = {"digest": last["digest"], "normalizer": normalizer, "at": checked_at}
                status = "baseline"
                pending = False
            elif accepted["digest"] != last["digest"]:
                status = "changed"
                pending = True
            else:
                status = "unchanged"
                pending = False
            if transition:
                status = "changed"
                pending = True
            note = transition
        else:
            errors += 1
            pending = pending or bool(transition)
        states[sid] = {"url": url, "baseline": accepted, "last": last,
                       "pending": pending, "transition": transition, "failures": errors, "checked_at": checked_at}
        report.append({
            "source_id": sid, "url": url, "status": status, "pending_review": pending,
            "consecutive_failures": errors, "baseline_digest": accepted["digest"] if accepted else None,
            "observed_digest": last["digest"] if last else None,
            "normalizer": last["normalizer"] if last else None,
            "last_success_at": last["at"] if last else None,
            "error": obs.get("error"), "note": note,
            "review_pin_present": bool(pin and last and pin.get("normalizer") == last["normalizer"]),
        })
    pending = sum(row["pending_review"] for row in report)
    degraded = sum(row["consecutive_failures"] >= FAILURE_THRESHOLD for row in report)
    counts = {status: sum(x["status"] == status for x in report)
              for status in ("baseline", "changed", "unchanged", "unavailable")}
    state = {"schema": SCHEMA, "sources": states}
    result = {
        "schema": SCHEMA, "kind": "evidence-monitor", "generated_at": checked_at,
        "catalog_snapshot": data["snapshot"], "baseline_missing": baseline_missing,
        "counts": counts, "pending_reviews": pending, "persistent_failures": degraded,
        "review_required": bool(pending or degraded), "sources": report,
    }
    return state, result


def summarize(report):
    lines = ["# EU AI Stack evidence monitor", "",
             "Observed at: " + report["generated_at"], "",
             "Document changes are review candidates, not verified changes to supplier facts.", "",
             "| Baselines | Changed | Unchanged | Unavailable | Pending review | Persistent failures |",
             "| ---: | ---: | ---: | ---: | ---: | ---: |",
             "| {baseline} | {changed} | {unchanged} | {unavailable} | {pending_reviews} | {persistent_failures} |".format(**report["counts"], pending_reviews=report["pending_reviews"], persistent_failures=report["persistent_failures"]), ""]
    if report["baseline_missing"]:
        lines += ["**No previous local/cache state:** use committed initial observations and review pins where present; new baselines are not historical comparisons.", ""]
    signals = [r for r in report["sources"] if r["pending_review"] or r["status"] == "unavailable" or r["note"]]
    if signals:
        lines += ["## Review signals", ""]
        for r in signals:
            label = "Pending content review" if r["pending_review"] else r["status"]
            # Source IDs are repository controlled. Do not interpolate remote response text.
            lines.append("- " + r["source_id"] + ": " + label + " (" + str(r["consecutive_failures"]) + " consecutive fetch failures). See JSON artifact for the evidence URL and fingerprints.")
    else:
        lines += ["No review signals on this run."]
    return "\n".join(lines) + "\n"


def run_check(args):
    data = read_json(args.data)
    sources = referenced_sources(data)
    hosts = {public_host(s["url"]).removeprefix("www.") for s in sources.values()}
    missing = not args.state.exists()
    previous = read_json(args.state, read_json(args.seed, {"schema": SCHEMA, "sources": {}}))
    reviewed = read_json(args.reviewed)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
        observations = dict(zip(sources, executor.map(lambda s: checked(s, fetch_source, hosts), sources.values())))
    state, report = snapshot(data, previous, reviewed, observations, now(), missing)
    write_json(args.state, state)
    write_json(args.report, report)
    args.summary.parent.mkdir(parents=True, exist_ok=True)
    args.summary.write_text(summarize(report), encoding="utf-8")
    print(summarize(report), end="")
    return 0


def acknowledge(args):
    report = read_json(args.report)
    data = read_json(args.data)
    source = referenced_sources(data).get(args.source)
    row = next((r for r in report.get("sources", []) if r.get("source_id") == args.source), None)
    if report.get("schema") != SCHEMA or report.get("kind") != "evidence-monitor" or report.get("synthetic") or not source or not row:
        raise ValueError("Unknown source or unsupported monitor report")
    if row["url"] != source["url"] or row["status"] == "unavailable":
        raise ValueError("Only a successful observation of the current source URL can be acknowledged")
    if not HEX.fullmatch(args.digest) or row.get("observed_digest") != args.digest:
        raise ValueError("Review the current fingerprint and explicitly supply its digest")
    if row.get("normalizer") not in {NORMALIZER, "pdf-bytes-v1"}:
        raise ValueError("Unsupported document normalizer")
    reviewed = read_json(args.reviewed)
    if reviewed.get("schema") != SCHEMA:
        raise ValueError("Unsupported review schema")
    reviewed["sources"][args.source] = {
        "url": source["url"], "digest": args.digest, "normalizer": row["normalizer"],
        "at": now(),
    }
    write_json(args.reviewed, reviewed)
    print("Pinned review fingerprint for " + args.source + ". Review and commit reviewed.json separately; no graph facts were changed.")
    return 0


def compare_catalogs(before, after):
    """Report reviewed graph changes, not webpage fingerprints.

    Source checked dates alone are not topology or fact changes.
    """
    def records(data):
        return {
            "providers": data["companies"],
            "nodes": {n["id"]: n for n in data["nodes"]},
            "relationships": {"|".join((e["from"], e["to"], e["type"])): e for e in data["edges"]},
            "sources": {key: {k: v for k, v in value.items() if k != "checked"}
                        for key, value in data["sources"].items()},
        }
    old, new = records(before), records(after)
    changes = []
    for kind in old:
        for ident in sorted(old[kind].keys() | new[kind].keys()):
            a, b = old[kind].get(ident), new[kind].get(ident)
            if a != b:
                changes.append({"kind": kind, "id": ident,
                                "change": "added" if a is None else "removed" if b is None else "modified",
                                "before": a, "after": b})
    return {"schema": SCHEMA, "kind": "reviewed-catalog-diff", "before": before["snapshot"],
            "after": after["snapshot"], "changes": changes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    check = sub.add_parser("check", help="Fetch evidence and compare fingerprints")
    check.add_argument("--data", type=Path, default=DEFAULT_DATA)
    check.add_argument("--state", type=Path, default=OUT / "state.json")
    check.add_argument("--reviewed", type=Path, default=DEFAULT_REVIEWED)
    check.add_argument("--seed", type=Path, default=DEFAULT_SEED)
    check.add_argument("--report", type=Path, default=OUT / "report.json")
    check.add_argument("--summary", type=Path, default=OUT / "summary.md")
    ack = sub.add_parser("acknowledge", help="Pin one manually reviewed source fingerprint")
    ack.add_argument("--data", type=Path, default=DEFAULT_DATA)
    ack.add_argument("--reviewed", type=Path, default=DEFAULT_REVIEWED)
    ack.add_argument("--report", type=Path, default=OUT / "report.json")
    ack.add_argument("--source", required=True)
    ack.add_argument("--digest", required=True)
    compare = sub.add_parser("diff", help="Compare two independently reviewed catalog snapshots")
    compare.add_argument("before", type=Path)
    compare.add_argument("after", type=Path)
    flag = sub.add_parser("flag", help="Return nonzero if the report needs review")
    flag.add_argument("--report", type=Path, default=OUT / "report.json")
    args = parser.parse_args()
    if args.command == "check":
        return run_check(args)
    if args.command == "acknowledge":
        return acknowledge(args)
    if args.command == "diff":
        print(json.dumps(compare_catalogs(read_json(args.before), read_json(args.after)), indent=2))
        return 0
    report = read_json(args.report)
    if report.get("kind") != "evidence-monitor" or report.get("schema") != SCHEMA:
        raise ValueError("Unsupported monitor report")
    if report["review_required"]:
        print("Supplier evidence needs review. See the report artifact; no catalog data was changed.")
        return 2
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError) as exc:
        print("Monitor error:", str(exc), file=sys.stderr)
        sys.exit(1)
