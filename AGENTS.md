# Project guidance

This file is the canonical, tool-neutral guidance for work in this repository. Claude Code ([CLAUDE.md](CLAUDE.md)) and GitHub Copilot ([.github/copilot-instructions.md](.github/copilot-instructions.md)) refer here; Codex uses this file directly. Keep project rules here rather than duplicating them in tool-specific files.

## Project scope and architecture

- This repository builds and documents the StackQL `lambda` provider for the [Lambda Cloud API](https://docs.lambda.ai/api/cloud) at `https://cloud.lambda.ai/api/v1`: instance types with regional capacity and pricing, on-demand instances (launch, update, restart, terminate), SSH keys, filesystems, images, inbound firewall rules and rulesets, regions, audit events and support tickets. There is no other Lambda surface in scope.
- Archetype: DIRECT. Lambda serves the OpenAPI document unauthenticated under the API base (`https://cloud.lambda.ai/api/v1/openapi.json`, unversioned); `cloud.lambda.ai` is the canonical host and `cloud.lambdalabs.com` the deprecated secondary serving the same bytes. The pin (URL, date, sha256) in `provider-dev/config/spec_pin.json` plus the committed snapshot is the record of what was built.
- The build procedure is the `stackql-provider-development` skill in `.claude/skills/stackql-provider-development/` (`SKILL.md` is the map, `references/*.md` the step procedures, `references/uplift-checklist.md` the entry point for a refresh). Read the reference file for a step before executing it. The repository follows `stackql-registry/stackql-provider-TEMPLATE`; sibling-build NOTES.md findings (hetzner, elasticsearch, railway, clickhouse, oci, keycloak, nvidia) are reused, not re-derived - deviate only with a documented reason in [NOTES.md](NOTES.md).
- Positioning: no official Terraform provider exists; coverage is community-maintained (`elct9620/lambdalabs`, verified 2026-09-28). The citation appears once per document, factually. The queries this provider exists for are the GPU capacity-and-price query (`instance_types.regional_capacity`), the forgot-to-terminate report (`instances.vw_instance_costs`), and SSH key and firewall hygiene. Comparisons are capability statements and runnable examples, never editorializing.

## Spec and generated artifacts

- `bin/fetch-spec.sh` downloads the document (constants in `provider-dev/scripts/lib/spec_helpers.mjs`), `record_spec_pin.mjs` validates it with `@apidevtools/swagger-parser` and verifies the sha256 against the pin, failing without writing on drift; the snapshot in `provider-dev/downloaded/` is the upstream bytes verbatim. `clean_specs.mjs` derives the build input (`provider-dev/downloaded/cleaned/`) with counted fix classes (the `/api/v1` prefix moved into the server URL, the servers list reduced to the canonical host, docs-site markup in descriptions lowered to markdown) and a fix report in `provider-dev/config/clean_report.json`. A refresh is a reviewed diff (`make refresh-spec` after `node .claude/skills/stackql-provider-development/scripts/spec_diff.mjs <pinned> <fetched>`), recorded in NOTES.md, never a silent regeneration. A new construct gets a new fix class; never hand-edit the snapshot.
- Nine services are assigned by ordered path rules in `provider-dev/config/service_names.json` (the vendor's tags cannot carry the split). Mapping decisions are rules in `lib/spec_helpers.mjs` (`RESOURCE_RULES`, `ACTION_SEGMENTS`, `skipReason`); never hand-edit generated specs, provider output or mapping CSVs.
- `provider-dev/config/all_services.csv` is the durable operation-to-resource.method record and its mapped rows are locked: `map_operations.mjs` maps only rows that have no mapping yet, and `make check-mappings` fails on a moved, re-verbed, re-keyed or removed operation. A breaking mapping change is made deliberately (`make remap`, `ALLOW_BREAKING=1`) and reviewed. `make mappings-report` prints what the rules derive without writing.
- Every script validates its inputs and fails without writing. A regeneration reproduces the committed artifacts byte-for-byte; CI checks `provider-dev/openapi`, `provider-dev/config`, `provider-dev/source` and `provider-dev/downloaded`. After any regeneration, run `make test` before committing.

## Settled provider behavior (evidence in NOTES.md)

- **Authentication** - bearer, `LAMBDA_CLOUD_API_KEY`, configured in one place (`provider-dev/config/provider_config.json`). No vendor Terraform provider or CLI exists whose variable name could be matched; the docs show the `--auth` override for any other variable.
- **Scoping** - none, fixed host: `provider-dev/config/servers.json` is the literal `https://cloud.lambda.ai/api/v1`. No path carries an account identifier; the key determines the account.
- **The flagship mapping** - `GET /instance-types` returns a name-keyed map with no columns as generated. Two `golang_template_json_v0.3.0` response transforms in `post_process.mjs` pivot it: `instance_types.instance_types` (one row per type, specs flattened, capacity regions as a JSON array) and `instance_types.regional_capacity` (one row per type and region with capacity). `regional_capacity` is a second method on an operation the CSV already maps and is declared in post-process.
- **Bulk-array operations, mapped honestly** - launch is an `INSERT` returning an `instance_ids` array; terminate and restart are `EXEC` with `@instance_ids` (a JSON array literal, sent as an array) returning one row per instance (`objectKey` on the response array). The wire shape is stated on each method; never disguised as a single-row verb.
- **Casing** - every wire property and parameter is snake_case; no aliases or `nativeCasing` needed.
- **Pagination** - token pagination configured per service in `post_process.mjs` where the API paginates: audit events (`$.page_token`), instances (`$.page_token`, opt-in since the 2026-10 spec), tickets (`$.data.page_token`). Every other collection is returned complete (confirmed per endpoint in the inventory).
- **Update semantics** - `POST /instances/{id}` and every PATCH are partial and map to `UPDATE`. The one PUT (`/firewall-rules`) maps to `REPLACE` on live evidence that omitted rules are removed.
- **objectKey on writes** - `$.data` on write responses that carry an entity, so `RETURNING` projects it (`RETURNING instance_ids`, `RETURNING deleted_ids`).
- **Views** - `views/instances/views.yaml` ships `vw_instance_costs`, the running-instance estate with the nested region and instance type flattened and the price in USD per hour and per day (sqlite3 form plus a postgres fallback). Views are prefixed `vw_` and tested in the offline and integration layers.
- **Skip codes** - one: `GET /file-systems`, the deprecated alias of `GET /filesystems` (`skipReason` in `lib/spec_helpers.mjs`), kept in the CSV as `skip_this_resource`.
- **Capacity is data, and it changes** - `regions_with_capacity_available` is point-in-time; the docs say so, and the smoke suite treats zero-capacity results and `insufficient-capacity` launch refusals as skips, not failures.
- **Rate limit** - one request per second, one launch per 12 seconds. The smoke harness paces statements at 1.1 s and launches at 12.5 s; a 429 is a harness bug, not a retry case. Never run two live suites at once (CI serialises the live jobs).
- **Engine typing** - `UPDATE` marshals every `SET` value as a string, `INSERT` and `EXEC` send typed JSON, booleans are stored as 0 / 1, and `ORDER BY` is not combined with `LIMIT` (the limit is applied before the sort). Documented, not worked around.

## Toolchain and validation

- Latest `@stackql/provider-utils`, `@stackql/pgwire-lite` and `@apidevtools/swagger-parser` (check npm before starting; never pin an old minor); `js-yaml` stays on 4.x (provider-utils emits with it). Node >= 22.19, `type: module`. `package-lock.json` pins what CI installs; a toolchain bump is an explicit commit that regenerates the artifacts.
- The Makefile is the operator surface (`make help`); use its targets rather than invoking steps ad hoc. The two provider-utils CLI entry points are npm scripts invoked through `node`, never `.bin` shims; flags go after `--`. `make all` is the whole non-live chain and `make upgrade` the same accepting an upstream spec change.
- Linux, macOS or WSL (on Windows run the pipeline under WSL with the latest `stackql` release on its PATH; keep the smoke venv off the DrvFs mount: `make smoke VENV=$HOME/.venvs/stackql-lambda`).
- Four test layers, in order: `make test-offline` (`SHOW` / `DESCRIBE` against the local file registry), `make test-integration` (the mock in `tests/integration/mock_lambda_server.mjs`: catalog responses replayed from live captures, entities synthesized from the pinned spec, no account data committed; `npm run probe -- "<sql>"` for ad-hoc binding checks), `make test-meta` (the meta-route walk; a resource with no columns fails it - fix the mapping, never the test), then the live smoke suite (`tests/smoke_test.py`, pystackql) from `.env`.
- Smoke tiers: `make smoke` is free (reads, an SSH key, a firewall ruleset, a restored `REPLACE` of the inbound rules); `make smoke-filesystem` and `make smoke-instance` are separately gated and billable (the instance lifecycle launches the cheapest type with capacity under `--max-hourly-cents`, polls to active and terminates within the run); `make smoke-live` runs against the published provider. Every run starts with the sweep that terminates any `stackql-smoke-*` instance. The suite never opens support tickets. Never run against a production account.

## Documentation and publishing

- `make docs` (docgen with `--snake-case-aliases` and `--source-project`, then the template's `sanitize-docs`, then `fix-examples.mjs` for the three bulk-array examples docgen cannot render - restart, terminate, the firewall rules `REPLACE`) and `make website`; `website/docs` is committed after every regeneration so pages stamp with their regeneration date. The landing page copy is `provider-dev/docgen/provider-data/headerContent1.txt` and `headerContent2.txt`; the examples close `headerContent2.txt` under `## Example Queries` (one intro sentence, then an H3 per example with a one-sentence lead-in and one or two `sql` blocks) and every example is verified against the mock or live before it is published. Site-local files are limited to `website/provider.js`, the thin config wrappers, the shared components and `static/` (CNAME `lambda-provider.stackql.io`).
- Publishing the provider is a separate, human-in-the-loop step: push `provider-dev/openapi/src/lambda` to `providers/src` in a feature branch of `stackql/stackql-provider-registry`, follow the release flow, verify from the dev registry, then `make smoke-live`. Publishing the site: GitHub Pages from `prod-web-deploy.yml` (which declares `workflow_dispatch`), then the stackql.io provider catalog entry.

## Writing conventions

These apply to every piece of text the build generates: README, docs headers and examples, NOTES, this file, code comments, commit messages, console output, CSV columns, mock fixtures. Text the vendor owns (operation summaries, schema and parameter descriptions) passes through as written; the only alteration is the MDX escaping `sanitize-docs` applies.

- Measured, precise copy; no hyperbole. Third-person or passive framing for descriptive copy.
- No em dashes and no `--` as a dash; use `-`. No characters that are not on a QWERTY keyboard (no emoji, no typographic quotes); `->` for arrows. No stacked headings.
- Sample queries are realistic and runnable against the generated surface: snake_case names, `json_extract` for nested fields, reserved words such as `"end"` double-quoted.

## Non-negotiables

1. Latest `@stackql/provider-utils`, `@stackql/pgwire-lite` and `@apidevtools/swagger-parser`, always
2. The template and the skill are the procedure; sibling-build findings are reused, not re-derived - deviate only with a documented reason in NOTES.md
3. Instance launches never run outside the gated job, the gated job terminates within the run, and the breadcrumb sweep terminates any `stackql-smoke` instance it finds - a stranded GPU instance is the most expensive failure mode in the portfolio
4. Bulk-array wire shapes are stated on their methods - never disguised as single-row verbs
5. Deterministic scripts, never hand-edits to derived artifacts
6. Mapped rows in `all_services.csv` are locked - a breaking mapping change is made deliberately (`make remap`, `ALLOW_BREAKING=1`) and reviewed
7. Every regeneration is followed by `make test` before commit
8. Test harnesses pace under the rate limit - a 429 in CI is a harness bug; smoke tests clean up everything they create and restore anything they toggle
