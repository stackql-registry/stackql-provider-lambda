# CLAUDE.md

## Project

This repository builds and documents the `lambda` provider for [StackQL](https://github.com/stackql/stackql), enabling SQL-based query and provisioning operations against the Lambda Cloud API - instances (launch, restart, terminate), instance types with regional capacity and pricing, SSH keys, filesystems, images, and firewall rules.

This is the neocloud entry build of the AI-estate campaign - the hetzner of GPU clouds: a small, clean, vendor-specced API over a product the ML community actually uses. The `nvidia` build's positioning applies to the category; this build supplies the first rentable-GPU control plane alongside it.

The provider is built using the `@stackql/provider-utils` package and follows the repository pattern established in [`stackql-registry/stackql-provider-k8s`](https://github.com/stackql-registry/stackql-provider-k8s/tree/feature/provider-dev) (branch `feature/provider-dev`). Sibling-build NOTES.md findings are reused, not re-derived - hetzner (the lean fixed-host mould this build follows), elasticsearch (keyed-map responses - instance types return a name-keyed map), clickhouse (gated billable lifecycles), vsphere/oci (capacity-contention skip-with-notice), keycloak (REPLACE-vs-UPDATE warning if plain updates exist).

## Positioning context

No official Terraform provider exists - coverage is community-maintained (verify the current state factually in phase 1 and cite it once). The surfaces that lead are the market-shaped ones the resource model does not serve: **the GPU capacity-and-price query** (which instance types have capacity in which regions right now, at what cents-per-hour - the instance-types endpoint carries `regions_with_capacity_available` and pricing in one response, so the neocloud market view is a single `SELECT`), fleet inventory (running instances by type, region, and age - the forgot-to-terminate report is GPU FinOps at its most literal), and SSH key and firewall hygiene. Comparisons are expressed through capability statements and runnable examples, never editorializing.

## Spec source

Lambda publishes the Cloud API OpenAPI spec (the API docs are generated from it; canonical artifact URL recorded in phase 1 - candidates include the spec served under the API base and the docs site's linked artifact; note the lambdalabs.com -> lambda.ai domain transition and record which host is canonical). `bin/fetch-spec.sh` downloads, validates with `@apidevtools/swagger-parser`, and pins (URL, date, hash) in `provider-dev/config/spec_pin.json`. Refreshes are reviewed diffs, never silent regenerations.

## Design principles

- **Fixed server, bearer auth** - `https://cloud.lambda.ai/api/v1` (or the canonical host per the phase 1 finding); `Authorization: Bearer` with `LAMBDA_API_KEY`. No server variables, no dotted-host concern.
- **`$.data` envelope, with one keyed map** - responses wrap under `data`. Lists are arrays (`{"data": [...]}` - `objectKey` `$.data`); **instance types return a name-keyed map** (`{"data": {"gpu_1x_a100": {...}, ...}}`) - the elasticsearch keyed-map finding governs the projection (pivoted rows expected and preferred here: one row per type, with capacity regions and price as columns - decided on evidence, documented plainly).
- **Bulk-array operations mapped honestly** - launch returns `instance_ids` arrays and terminate/restart take `instance_ids` arrays. Launch maps as `INSERT` (single-instance examples lead; the quantity parameter documented); terminate and restart map as `EXEC` with `@instance_ids` (bulk-capable, the wire shape stated) - per-shape decisions recorded, never disguised as single-row verbs if the wire is array-first.
- **No pagination** - collections are bounded; confirmed per endpoint in phase 1 and recorded, never assumed.
- **Capacity is data, and it changes** - `regions_with_capacity_available` is point-in-time; the docs say so, and the smoke suite treats zero-capacity results as valid rows, not failures.
- **Reads and writes** - full lifecycle: instance launch/restart/terminate, SSH key CRUD, filesystem create/delete, firewall rule management, image reads. Everything billable is gated (see testing).

## Toolchain rules

- Use the **latest** `@stackql/provider-utils` (see [npm](https://www.npmjs.com/package/@stackql/provider-utils)). Check for a newer version before starting work; do not pin to an old minor.
- Node.js >= 20. `type: module` in package.json.
- Wrap the two CLI entry points (`provider-dev-utils.mjs`, `docgen-utils.mjs`) as npm scripts, invoked through `node` (not `.bin` shims). Pass flags with npm's `--` separator.
- A local `stackql` binary is required for testing (`$STACKQL`, `./stackql`, or on `PATH`).

## Repository layout

```
provider-dev/
  downloaded/          # pinned spec snapshot
  source/              # cleaned + split per-service specs (build artifacts)
  config/              # spec pin, service names, all_services.csv
  openapi/src/lambda/  # generated provider output
  scripts/             # clean_specs.mjs, map_operations.mjs, pre_normalize.mjs, post_process.mjs
bin/                   # thin shell/node wrappers for npm scripts (mirror k8s repo)
tests/
  integration/         # mock Lambda Cloud server + row-level assertions
  fixtures/            # seed definitions (ssh keys, firewall rules)
  smoke_test.py        # pystackql smoke suite
website/               # Docusaurus 3.10 microsite
CLAUDE.md
README.md              # k8s-README style, steps 0-8, incl the community-provider citation (once)
```

## Build pipeline

Every step is deterministic and re-runnable. Manual mapping decisions are applied as rules in scripts, never hand-edits to CSVs or specs. Validate-and-fail-without-writing is the standard for every script.

### 0. Fetch, pin, clean

`bin/fetch-spec.sh` per the spec-source section. `clean_specs.mjs` validates with `@apidevtools/swagger-parser`, applies deterministic fixes with a fix report, fails without writing on anything unfixable.

### 1. Split into service specs

`npm run split` with `--provider-name lambda`. The API is small - services follow the natural resource groups (final decision from the endpoint inventory, recorded in `provider-dev/config/service_names.json`):

`instances` (instances, launch, restart, terminate), `instance_types` (types with capacity and pricing), `ssh_keys`, `filesystems`, `images`, `firewall` (rules/rulesets per the spec's shape)

### 2. Generate mappings

`npm run generate-mappings`, then `node provider-dev/scripts/map_operations.mjs`:

| Operation pattern | StackQL verb | Resource / method |
|---|---|---|
| GET collection (`$.data` array) | `SELECT` | `<resource>.list` |
| GET single | `SELECT` | `<resource>.get` |
| GET instance types (`$.data` keyed map) | `SELECT` | `instance_types.list`, projection per the keyed-map decision |
| POST launch (returns `instance_ids`) | `INSERT` | `instances.launch` |
| POST terminate / restart (`instance_ids` array) | `EXEC` with `@instance_ids` | `instances.terminate` / `.restart` |
| POST create (ssh keys, filesystems, firewall rules) | `INSERT` | `<resource>.create` |
| PUT/PATCH updates if present (semantics per resource; keycloak warning) | `UPDATE`/`REPLACE` per finding | `<resource>.update` |
| DELETE | `DELETE` | `<resource>.delete` |

Resource names are plural snake_case (`instances`, `instance_types`, `ssh_keys`, `firewall_rules`), consistent with the sibling builds. The script validates: every generator-relevant operation mapped or explicitly skipped with a reason code, method names unique per resource, overloaded SQL verbs have unique required-parameter signatures. Fail without writing on any violation.

### 3. Normalize

`node provider-dev/scripts/pre_normalize.mjs`, then `npm run normalize -- --api-dir provider-dev/source`. The instance-type map pivots per the phase 1 decision; nested specs (vCPUs, memory, storage, price) as columns; region-capacity arrays via `json_extract` or child rows per projection quality.

### 4. Generate the provider

```bash
rm -rf provider-dev/openapi/*
npm run generate-provider -- \
  --provider-name lambda \
  --input-dir provider-dev/source \
  --output-dir provider-dev/openapi/src/lambda \
  --config-path provider-dev/config/all_services.csv \
  --servers '[{"url": "https://cloud.lambda.ai/api/v1"}]' \
  --provider-config '{"auth": {"type": "bearer", "credentialsenvvar": "LAMBDA_API_KEY"}}' \
  --naive-req-body-translate \
  --overwrite
```

No pagination config (per the phase 1 confirmation). Then `node provider-dev/scripts/post_process.mjs`: the keyed-map projection and bulk-array bindings, plus whatever the integration tests surface.

### 5. Test

Same four layers as the k8s repo, in order:

1. **Offline validation** - local file registry, `SHOW SERVICES/RESOURCES/METHODS`, `DESCRIBE EXTENDED` on representative resources (`lambda.instance_types.instance_types`, `lambda.instances.instances`, `lambda.ssh_keys.ssh_keys`)
2. **Meta-route tests** - `npm run start-server` / `npm run test-meta-routes -- lambda --verbose` / `npm run stop-server`
3. **Integration tests** - `tests/integration/mock_lambda_server.mjs` serving real wire shapes; assert row-level results per archetype: `$.data` array unwrapping, the keyed-map instance-type projection, a launch `INSERT` returning ids, a bulk terminate `EXEC` carrying the `@instance_ids` array on the wire, an SSH key lifecycle, and the bearer token throughout
4. **Smoke tests** - `tests/smoke_test.py` (pystackql) against a real account: **ungated** - reads (instance types with live capacity/pricing rows, images, running instances) and cost-free writes (an SSH key, firewall rules, created and deleted); **separately gated** - the instance lifecycle (launch the cheapest available type, poll to active, terminate within minutes - real money per the clickhouse precedent) and a filesystem create/delete (storage bills); capacity contention on cheap types handled skip-with-notice (the vsphere/oci pattern); `stackql-smoke-<stamp>` naming, breadcrumbs swept first - **the sweep terminates any instance it finds** (a stranded GPU instance is the most expensive failure mode in the portfolio); `--registry public` variant doubles as post-publish verification

Never run tests against a production account.

### 6. Publish

Push the `lambda` dir to `providers/src` in a feature branch of [`stackql-provider-registry`](https://github.com/stackql/stackql-provider-registry) and follow the registry release flow. Verify with `registry pull lambda` against the dev registry.

### 7. Docs microsite

`website/` is Docusaurus 3.10 following the shared architecture: shared `stackql/docusaurus-config` vendored to `.shared-config/`; site-local files limited to `website/provider.js` (`providerName = 'lambda'`, `providerTitle = 'Lambda Cloud'`), thin config wrappers, shared components, and `static/CNAME` pinning `lambda-provider.stackql.io`.

- Author `headerContent1.txt` / `headerContent2.txt` in `provider-dev/docgen/provider-data/` (installation, API key creation, `LAMBDA_API_KEY`, the capacity-is-point-in-time note, the community-provider citation once, example queries)
- `npm run generate-docs`, then `node website/scripts/sanitize-docs.mjs`
- Publish via GitHub Pages, DNS: `lambda-provider.stackql.io` CNAME -> `stackql.github.io.`

Lead the docs examples with the queries this provider exists for: **the GPU market query** (instance types with capacity by region and price per hour, sorted - the flagship, and the campaign's opening demo), the forgot-to-terminate report (running instances by age and hourly cost), fleet inventory joined to SSH keys and firewall exposure, filesystem inventory - and the cross-provider campaign queries: Lambda capacity/pricing unioned with the NVCF GPU inventory and, as the siblings land, runpod and coreweave - the rentable-GPU market in one `SELECT`.

### 8. CI

GitHub Actions: fetch + pin check + clean + build, integration tests against the mock, meta-route tests, (secret-gated) the ungated-tier smokes, and the separately gated instance-lifecycle job. Spec-drift job against the pin. Model on the k8s repo's `build-and-test.yml`.

## Writing conventions

- README and docs copy: measured, precise, no hyperbole. Third-person or passive framing for descriptive copy. The community-provider citation appears once, factually - never as a refrain.
- No em dashes; use `-`. No characters not on a QWERTY keyboard; use `->` for arrows.
- Sample queries follow the k8s README style: realistic, runnable, `json_extract` for nested fields.

## Non-negotiables

1. Latest `@stackql/provider-utils`, always
2. The k8s `feature/provider-dev` repo is the reference pattern; sibling-build NOTES.md findings are reused, not re-derived - deviate only with a documented reason in the README
3. Instance launches never run outside the gated job, the gated job terminates within the run, and the breadcrumb sweep terminates any `stackql-smoke` instance it finds - a stranded GPU instance is the most expensive failure mode in the portfolio
4. Bulk-array wire shapes are stated on their methods - never disguised as single-row verbs
5. Deterministic scripts, never hand-edits to derived artifacts
6. Every regeneration is followed by the integration test suite before commit
