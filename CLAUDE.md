# CLAUDE.md

## Project

This repository builds and documents the `lambda` provider for [StackQL](https://github.com/stackql/stackql), enabling SQL-based query and provisioning operations against the Lambda Cloud API - instance types with regional capacity and pricing, instances (launch, update, restart, terminate), SSH keys, filesystems, images, firewall rules and rulesets, regions, audit events, and support tickets.

This is the neocloud entry build of the AI-estate campaign - the hetzner of GPU clouds: a small, clean, vendor-specced API over a product the ML community actually uses. The `nvidia` build's positioning applies to the category; this build supplies the first rentable-GPU control plane alongside it.

The provider is built using the `@stackql/provider-utils` package and follows the repository pattern established in [`stackql-registry/stackql-provider-k8s`](https://github.com/stackql-registry/stackql-provider-k8s/tree/feature/provider-dev) (branch `feature/provider-dev`), as carried forward by the hetzner, clickhouse and nvidia builds (Makefile pipeline, locked mapping rows, four test layers). Sibling-build NOTES.md findings are reused, not re-derived - hetzner (the lean fixed-host mould this build follows), elasticsearch (keyed-map responses), railway (the working keyed-map pivot), clickhouse (gated billable lifecycles), oci (capacity-contention skip-with-notice), keycloak (REPLACE-vs-UPDATE warning). What this build found is in [NOTES.md](NOTES.md); read it before changing the pipeline.

## Positioning context

No official Terraform provider exists - coverage is community-maintained (`elct9620/lambdalabs`, verified 2026-09-28; cited once in the README and once in the docs). The surfaces that lead are the market-shaped ones the resource model does not serve: **the GPU capacity-and-price query** (which instance types have capacity in which regions right now, at what cents-per-hour - a single `SELECT` against `lambda.instance_types.regional_capacity`), fleet inventory (running instances by type, region, age and hourly cost - the forgot-to-terminate report), and SSH key and firewall hygiene. Comparisons are expressed through capability statements and runnable examples, never editorializing.

## Spec source

Lambda serves the Cloud API OpenAPI spec unauthenticated under the API base: `https://cloud.lambda.ai/api/v1/openapi.json` (the pinned URL). `cloud.lambda.ai` is the canonical host; `cloud.lambdalabs.com` is the deprecated secondary and serves the same bytes. `bin/fetch-spec.sh` downloads, validates with `@apidevtools/swagger-parser`, and pins (URL, date, hash) in `provider-dev/config/spec_pin.json`; the snapshot is the upstream bytes verbatim, and `clean_specs.mjs` derives the build input from it. Refreshes are reviewed diffs, never silent regenerations.

## Design principles

- **Fixed server, bearer auth** - `https://cloud.lambda.ai/api/v1`; `Authorization: Bearer` with `LAMBDA_CLOUD_API_KEY`. No server variables. The variable name lives in one place: `provider-dev/config/provider_config.json`.
- **`$.data` envelope, with one keyed map** - responses wrap under `data`. Lists are arrays (`objectKey` `$.data`); tickets and attachments sit one level down (`$.data.tickets`). **Instance types return a name-keyed map**, which has no columns as generated; two response transforms pivot it: `instance_types` (one row per type, specs flattened, capacity regions as a JSON array) and `regional_capacity` (one row per type and region with capacity).
- **Bulk-array operations mapped honestly** - launch is an `INSERT` returning an `instance_ids` array; terminate and restart are `EXEC` with `@instance_ids` (a JSON array literal, sent as an array) returning one row per instance. The wire shape is stated on each method.
- **Pagination where the API paginates** - audit events (`$.page_token`) and tickets (`$.data.page_token`), configured per service in `post_process.mjs`. Every other collection is returned complete; confirmed per endpoint by the inventory.
- **Capacity is data, and it changes** - `regions_with_capacity_available` is point-in-time; the docs say so, and the smoke suite treats zero-capacity results as valid rows, not failures.
- **Reads and writes** - the full lifecycle of every resource. Everything billable is gated (see testing).
- **Stable user surface** - `provider-dev/config/all_services.csv` is the durable record of every operation mapping. Existing rows are locked; `make check-mappings` fails on a moved, re-verbed, re-keyed or removed operation.

## Toolchain rules

- Use the **latest** `@stackql/provider-utils` and `@stackql/pgwire-lite` (see npm). Check for newer versions before starting work; do not pin to an old minor.
- Node.js >= 20. `type: module` in package.json.
- Wrap the two CLI entry points (`provider-dev-utils.mjs`, `docgen-utils.mjs`) as npm scripts, invoked through `node` (not `.bin` shims). Pass flags with npm's `--` separator.
- Every stage is a `make` target; `make all` is the whole non-live chain and `make upgrade` the same accepting an upstream spec change.
- A local `stackql` binary is required for testing (`$STACKQL`, `./stackql`, or on `PATH`). On Windows, run the pipeline under WSL.
- The API allows one request per second (one launch per 12 seconds). Do not run two live suites at once.

## Repository layout

```
Makefile               # every pipeline stage, test layer and smoke tier
provider-dev/
  downloaded/          # pinned spec snapshot (verbatim) and cleaned/ (build input)
  source/              # split per-service specs (build artifacts)
  config/              # spec_pin.json, clean_report.json, service_names.json, servers.json,
                       # provider_config.json, endpoint_inventory.csv, all_services.csv
  openapi/src/lambda/  # generated provider output
  scripts/             # record_spec_pin, clean_specs, build_inventory, map_operations,
                       # check_mappings, pre_normalize, post_process; lib/ (shared rules)
  docgen/provider-data/  # headerContent1.txt, headerContent2.txt
bin/                   # thin shell/node wrappers for npm scripts
tests/
  offline_validation.mjs
  integration/         # mock Lambda Cloud server, harness, probe, row-level assertions
  fixtures/            # seed.json, capture_wire.sh, wire/ (captured public catalog responses)
  smoke_test.py        # pystackql smoke suite
website/               # Docusaurus 3.10 microsite
.github/workflows/     # build-and-test, web deploy
CLAUDE.md
NOTES.md               # findings, with evidence
README.md              # steps 0-8
```

## Build pipeline

Every step is deterministic and re-runnable. Manual mapping decisions are applied as rules in scripts (`provider-dev/scripts/lib/spec_helpers.mjs`), never hand-edits to CSVs or specs. Validate-and-fail-without-writing is the standard for every script.

### 0. Fetch, pin, clean (`make fetch-spec`)

`bin/fetch-spec.sh` per the spec-source section, then `clean_specs.mjs`: the `/api/v1` prefix moves from the paths into the server URL, the servers list is reduced to the canonical host, and the vendor's docs-site markup in descriptions is lowered to markdown. Fix report in `provider-dev/config/clean_report.json`.

### 1. Inventory and split (`make inventory`, `make split`)

Nine services, assigned by ordered path rules in `provider-dev/config/service_names.json` (the vendor's tags cannot carry the split):

`instance_types`, `instances`, `regions`, `images`, `ssh_keys`, `filesystems`, `firewall` (`firewall_rules`, `firewall_rulesets`, `global_firewall_ruleset`), `audit` (`audit_events`), `support` (`tickets`, `ticket_attachments`, `ticket_attachment_download_urls`)

### 2. Generate mappings (`make mappings`)

| Operation pattern | StackQL verb | Resource / method |
|---|---|---|
| GET collection (`$.data` array) | `SELECT` | `<resource>.list` |
| GET single | `SELECT` | `<resource>.get` |
| GET instance types (`$.data` keyed map) | `SELECT` | `instance_types.list`, `regional_capacity.list` |
| POST launch (returns `instance_ids`) | `INSERT` | `instances.launch` |
| POST terminate / restart (`instance_ids` array) | `EXEC` with `@instance_ids` | `instances.terminate` / `.restart` |
| POST create | `INSERT` | `<resource>.create` |
| POST `/instances/{id}`, PATCH (partial) | `UPDATE` | `<resource>.update` |
| PUT `/firewall-rules` (the whole list) | `REPLACE` | `firewall_rules.replace` |
| DELETE | `DELETE` | `<resource>.delete` |

Resource names are plural snake_case; the one singleton (`global_firewall_ruleset`) is singular. `map_operations.mjs` maps only rows that have no mapping yet and validates: every operation mapped or skipped with a reason code, method names unique per resource, overloaded SQL verbs have unique required-parameter signatures. `regional_capacity` is a second projection of an operation the CSV already maps; it is declared in `post_process.mjs`.

### 3. Normalize (`make pre-normalize normalize`)

`pre_normalize.mjs` lowers OpenAPI 3.1 constructs (nullable unions, `const`, `examples`), then `npm run normalize -- --api-dir provider-dev/source`.

### 4. Generate the provider (`make generate`)

```bash
rm -rf provider-dev/openapi/src
npm run generate-provider -- \
  --provider-name lambda \
  --input-dir provider-dev/source \
  --output-dir provider-dev/openapi/src/lambda \
  --config-path provider-dev/config/all_services.csv \
  --servers provider-dev/config/servers.json \
  --provider-config provider-dev/config/provider_config.json \
  --naive-req-body-translate \
  --overwrite
npm run post-process
```

`post_process.mjs`: the instance type pivot, bulk-array bindings, `objectKey` on writes (so `RETURNING` projects the entity), pagination on `audit` and `support`, service titles, invariants.

### 5. Test (`make test`, `make smoke*`)

Four layers, in order:

1. **Offline validation** (`make test-offline`) - the generated surface against `all_services.csv`, `DESCRIBE EXTENDED` on representative resources
2. **Meta-route tests** (`make test-meta`)
3. **Integration tests** (`make test-integration`) - `tests/integration/mock_lambda_server.mjs`; catalog responses are replayed from live captures, entities are synthesized from the pinned spec (no account data is committed)
4. **Smoke tests** (`tests/smoke_test.py`, pystackql) against a real account: **ungated** (`make smoke`) - reads and cost-free writes (an SSH key, a firewall ruleset, a restored `REPLACE` of the inbound rules); **separately gated** - `make smoke-instance` (launch the cheapest type with capacity under `--max-hourly-cents`, poll to active, terminate at once; one or two billed minutes) and `make smoke-filesystem`; no capacity under the cap is a skip with a notice; `stackql-smoke-<stamp>` naming; **every run starts with the sweep, which terminates any `stackql-smoke-*` instance it finds**; `--live` (`make smoke-live`) runs against the published provider

The suite never opens support tickets. Never run tests against a production account.

### 6. Publish

Push the `lambda` dir to `providers/src` in a feature branch of [`stackql-provider-registry`](https://github.com/stackql/stackql-provider-registry) and follow the registry release flow. Verify with `registry pull lambda` against the dev registry, then `make smoke-live`.

### 7. Docs microsite (`make docs`, `make website`)

`website/` is Docusaurus 3.10 following the shared architecture: shared `stackql/docusaurus-config` vendored to `.shared-config/`; site-local files limited to `website/provider.js` (`providerName = 'lambda'`, `providerTitle = 'Lambda Cloud'`), thin config wrappers, shared components, and `static/CNAME` pinning `lambda-provider.stackql.io`. Pages are date-stamped (`showLastUpdateTime`).

- Landing page copy is authored in `provider-dev/docgen/provider-data/headerContent1.txt` / `headerContent2.txt`
- `npm run generate-docs`, then `npm run sanitize-docs`
- Publish via GitHub Pages, DNS: `lambda-provider.stackql.io` CNAME -> `stackql.github.io.`

The docs examples lead with the queries this provider exists for: the GPU market query, the forgot-to-terminate report (by hourly cost, and by age through the audit log), SSH key and firewall hygiene, filesystem inventory, and the cross-provider query unioning Lambda capacity with the NVCF GPU inventory. Every example is verified against the mock or live before it is published; `ORDER BY` is not combined with `LIMIT` (see NOTES.md).

### 8. CI

`.github/workflows/build-and-test.yml`: build from the committed pin and fail on uncommitted generation drift, the three credential-free test layers, the ungated smoke tier where the `LAMBDA_CLOUD_API_KEY` secret is set, the gated lifecycles on manual dispatch only (followed by a sweep that always runs), and a weekly spec-drift job.

## Writing conventions

- README and docs copy: measured, precise, no hyperbole. Third-person or passive framing for descriptive copy. The community-provider citation appears once per document, factually - never as a refrain.
- No em dashes; use `-`. No characters not on a QWERTY keyboard; use `->` for arrows.
- Sample queries follow the k8s README style: realistic, runnable, `json_extract` for nested fields.

## Non-negotiables

1. Latest `@stackql/provider-utils` and `@stackql/pgwire-lite`, always
2. The k8s `feature/provider-dev` repo is the reference pattern; sibling-build NOTES.md findings are reused, not re-derived - deviate only with a documented reason in the README
3. Instance launches never run outside the gated job, the gated job terminates within the run, and the breadcrumb sweep terminates any `stackql-smoke` instance it finds - a stranded GPU instance is the most expensive failure mode in the portfolio
4. Bulk-array wire shapes are stated on their methods - never disguised as single-row verbs
5. Deterministic scripts, never hand-edits to derived artifacts
6. Mapped rows in `all_services.csv` are locked - a breaking mapping change is made deliberately (`make remap`, `ALLOW_BREAKING=1`) and reviewed
7. Every regeneration is followed by the integration test suite before commit
