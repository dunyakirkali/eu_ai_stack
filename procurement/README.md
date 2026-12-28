# Procurement explorer

A research prototype for assessing AI supplier relationships, not a sovereignty
rating or legal/compliance decision tool. Curated as of 23 December 2026:
22 offerings from 13 provider organizations (including a US baseline and a Swiss
provider), 11 technology supplier nodes, 35 typed relationships and 39 public
evidence sources. The original 451-company directory is unmodified.

## Run

```sh
nix run path:./procurement/nix
```

Open <http://127.0.0.1:4179>. Alternatively, use Node.js 20+ and run
`node procurement/serve.mjs` from the repository root. No npm dependencies,
databases, credentials, or remote lookup APIs. The contents of `web/` can be
deployed to an ordinary static host; all assets are relative.

## Try it

1. Select **GPU concentration** to compare independent cloud vendors that list
   the same GPU supplier. Pick TSMC in the supplier selector for corporate-level
   upstream disclosure paths.
2. Select **Inference options** and trace Meta. Toggle optional relationships
   off: model catalog options are not mandatory runtime dependencies.
3. Choose an offering in the alternatives panel and swap it for a same-category
   candidate. Announced / preview offerings are marked. A missing path is
   explicitly not evidence of independence or replacement feasibility.
4. Click a node to inspect linked public evidence and procurement questions,
   or download the evidence brief for the selected offerings and supplier.

## Data and graph semantics

`web/data.json` is a deliberately bounded, separately sourced snapshot rather
than an attempt to attach invented dependencies to the entire company catalog.

| Record | Purpose |
| --- | --- |
| companies | Provider identity; references original directory where possible |
| nodes | Product offerings and named supplier / technology entities |
| edges | Directed relationships from consuming offering to supplier/technology, or technology supplier to upstream corporate supplier |
| sources | Link, document type, and checked date for each cited claim |

Edge types: listed hardware, validated hardware option, model catalog option,
software integration option, and corporate upstream supplier. Only hardware
paths can traverse corporate-upstream edges, preserving the distinction between
a model developer and that company's hardware supply chain. Optionality is
carried through upstream paths. The graph does not assume exclusivity or that
any buyer actually uses all supported configurations. Counts refer to distinct
nodes or selected offerings in this snapshot, not risk/probability scores.

Provider country is the HQ/catalog geography, not a determination of controlling
jurisdiction or ownership. Supplier country is a research geography label, not
fabrication location. Region and portability are narrow documented claims;
otherwise explicitly unknown. Verify controlling legal entity, exact region
and configuration, licensing, capacity, customer terms and portability directly
before procurement. Source-backed means a public document supports the scoped
statement, not that vendor claims were independently audited. Sources can change.

## Test

```sh
cd procurement
nix develop path:./nix
node --test test/*.test.mjs
```

Graph tests exercise provenance integrity, catalog references, typed traversal,
cycles, optionality, candidate alternatives and geography; HTTP smoke tests
verify the allowlisted UI assets. Extend dataset review and add freshness
tracking before making this a service.

## Supplier evidence monitoring

The daily GitHub Actions workflow **Supplier evidence monitor** checks only
sources referenced by offering, provider or edge records. It runs at 06:17 UTC
on the default branch once this PR is merged (or manually via workflow
dispatch). GitHub may delay scheduled runs, and inactive public repositories
can have schedules disabled. The workflow has read-only repository permissions
and does not create issues, push commits, or modify graph facts.

### Local and CI check

```sh
cd procurement
nix develop path:./nix
python3 monitor/check.py check
python3 monitor/check.py flag
```

The check fetches the declared HTTPS URLs using four workers, bounded response
size and timeouts. HTML fingerprints use normalized visible document text,
excluding common navigation, scripts and markup; PDF fingerprints use bytes.
Other media, access challenges, and fetch errors are unavailable, never evidence
of lost suppliers. It does not bypass access restrictions. A content change
could be copy, pricing, layout or a real supplier change; it is **only a review
candidate**. Corporate scope is preserved when matching changes to offerings.

Output:

- `monitor/out/report.json`: importable, current observations and review signals.
- `monitor/out/summary.md`: readable run summary.
- `monitor/out/state.json`: last successful observation, baseline and failure counts.
  State/report contain hashes and metadata, not copies of source documents.
- `monitor/reviewed.json`: durable, explicit review pins tracked in Git.

The first successful observation establishes a content baseline, not a
verification that the underlying claim is still true. The committed
`monitor/initial-state.json` contains 26 successful initial observations
from the first live run on 23 December 2026; 11 of the 37 referenced documents
could not be fetched in that run. It stores fingerprints only and is not a
reviewed set of facts. On an empty local/cache state, the seed is used. Later observations are
compared with the last acknowledged baseline. Changes remain pending even if
the document stays unchanged in subsequent runs. One fetch failure is displayed
but not treated as a supplier change; three consecutive failures trigger review.
A missing cache is reported and the committed initial observation seed is used.
Without committed review pins, cache eviction can still reset history for sources
that had no successful initial observation, and can restore older baselines. The scheduled job preserves state and
uploads its reports before flagging pending reviews or persistent failures.
To receive notifications, enable GitHub Actions failure notifications in your
GitHub settings. No messages are sent to external recipients automatically.

### Browser watchlist

Select offerings and choose **Save current stack**. The watchlist stays on
your browser, not in GitHub or the report. Import the `report.json` artifact
from a completed workflow to map its review signals to watched offerings.
Click **Try simulated changes** to see a clearly labelled sample without
running live checks. The browser uses the existing graph's path semantics:
optional model links do not imply hardware foundry exposure. Any mismatched
or unrecognized source URL is omitted rather than trusted.

### Review a document change

1. Open the source in the report, read the current document and validate
   the exact existing claims. Make any factual corrections to `web/data.json`
   with supporting evidence. Review URLs that became inaccessible.
2. Pin only the exact, successful fingerprint you reviewed:
   `python3 monitor/check.py acknowledge --source SOURCE_ID --digest SHA256`.
   Use the observed digest from the report; add `--report /path/to/report.json`
   if it came from a CI artifact.
3. Review and commit `monitor/reviewed.json` (and any factual data changes).
   Acknowledging a hash never rewrites supplier edges. Committed pins survive
   cache loss. Pin the initial baselines you have actually reviewed for durable
   monitoring, too.

To compare two independently reviewed catalogs:

```sh
python3 monitor/check.py diff old-data.json new-data.json
```

The semantic diff reports added/removed/changed provider, offering, edge
and source records; checking a source on a new date alone is ignored.
A raw webpage fingerprint change is not a semantic catalog change.

### Monitoring tests

```sh
node --test test/*.test.mjs
python3 -m unittest discover -s monitor -p 'test_*.py'
```

The monitor tests use deterministic fixtures: first baseline, unchanged and
changed documents, persistent failures, review pins, cache loss, format/URL
transitions, and typed graph impact. They require no network. GitHub Actions
schedule behavior can only be verified once the workflow is on the default branch.

## Next experiments

Interview CTOs and procurement teams using the explorer; find which supplier
questions actually unblock decisions. Expand to independently reviewed ownership
and region-specific facts, richer source history and reviewed semantic alerts before charging
for monitoring or procurement reports. Avoid a single numeric sovereignty score
without a validated framework.
