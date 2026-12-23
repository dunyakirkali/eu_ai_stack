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

## Next experiments

Interview CTOs and procurement teams using the explorer; find which supplier
questions actually unblock decisions. Expand to independently reviewed ownership
and region-specific facts, change detection and source history before charging
for monitoring or procurement reports. Avoid a single numeric sovereignty score
without a validated framework.
