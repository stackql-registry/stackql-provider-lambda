# `lambda` provider for [`stackql`](https://github.com/stackql/stackql)

This repository generates and documents the `lambda` provider for StackQL, enabling SQL-based query and provisioning operations against the [Lambda Cloud API](https://docs.lambda.ai/api/cloud): instance types with regional capacity and pricing, on-demand instances (launch, update, restart, terminate), SSH keys, filesystems, images, inbound firewall rules and firewall rulesets, audit events and support tickets. The provider is built using the `@stackql/provider-utils` package and follows the layout of [`stackql-provider-TEMPLATE`](https://github.com/stackql-registry/stackql-provider-TEMPLATE); the build procedure is the bundled `stackql-provider-development` skill in `.claude/skills/`, and the project guidance is [AGENTS.md](AGENTS.md).

## Positioning

Lambda does not publish a Terraform provider; Terraform coverage of Lambda Cloud is community-maintained ([`elct9620/lambdalabs`](https://registry.terraform.io/providers/elct9620/lambdalabs/latest), community tier, verified in the Terraform Registry on 2026-09-28). The surface here is generated from the OpenAPI document Lambda publishes: 34 mapped operations across 9 services and 15 resources, one of them a view. The query surfaces that lead are the ones a resource model does not serve: GPU capacity and price by region in one `SELECT`, running instances with their hourly cost, and SSH key and firewall hygiene.

Capacity is point-in-time data. `regions_with_capacity_available` describes the moment of the request and changes continuously; a type with no capacity is a valid row, and a launch can still be refused for a type that showed capacity a moment earlier.

## Design Principles

- **Fixed server, bearer auth** - `https://cloud.lambda.ai/api/v1`, the canonical host (the spec names `cloud.lambdalabs.com` the deprecated secondary; both serve the same document). `Authorization: Bearer` with the key in `LAMBDA_CLOUD_API_KEY`. No scoping variable: the key determines the account.
- **`$.data` envelope, with one keyed map** - every response wraps its payload under `data`. Instance types are returned as a map keyed by type name, which has no columns; a response transform pivots it to one row per type (`instance_types`) and to one row per type and region with capacity (`regional_capacity`).
- **Bulk-array operations mapped as what they are** - launch is an `INSERT` that returns an `instance_ids` array; restart and terminate are `EXEC` methods that take an `@instance_ids` array and return one row per instance.
- **Pagination where the API paginates** - audit events, support tickets and (opt-in, with `page_size`) instances page with a `page_token`; every other collection is returned complete. Confirmed per endpoint in the inventory.
- **A view for the estate query** - `instances.vw_instance_costs` flattens the instance inventory to columns with the price in USD per hour and per day and the hours since each instance became billable; the forgot-to-terminate report needs no `json_extract`.
- **Everything billable is gated** - the smoke suite's default tier is free; the instance and filesystem lifecycles are separate, deliberate targets, and every smoke run starts by terminating any `stackql-smoke-*` instance it finds.
- **Deterministic builds** - every step is a re-runnable `make` target; mapping decisions are rules in scripts, never hand-edits to derived artifacts; `all_services.csv` is committed as the durable record of every operation-to-method mapping, and existing rows are locked.

Sibling-build findings are reused, not re-derived (hetzner, elasticsearch, clickhouse, oci, keycloak, railway, nvidia); they are cited in [NOTES.md](NOTES.md).

## Prerequisites

To build or test the provider you will need:

1. Node.js >= 22.19 and GNU make with bash (for the build pipeline)
2. StackQL CLI installed (see [StackQL](https://github.com/stackql/stackql)) - `$STACKQL`, `./stackql`, or on `PATH`; `bin/start-server.sh` downloads one if none is found
3. Python 3 (a venv with `pystackql` is created on demand for the smoke suite)
4. yarn (for the docs microsite)
5. For live tests only: a dedicated Lambda Cloud account with an API key in `LAMBDA_CLOUD_API_KEY` (see `.env.example`); the mock-backed integration suite and every other layer run without one

The pipeline runs under Linux, macOS and WSL. Under WSL keep the smoke venv off the DrvFs mount: `make smoke VENV=$HOME/.venvs/stackql-lambda`.

## Build with make

Every pipeline stage below is wrapped as a `make` target ([Makefile](Makefile)); `make all` runs the full chain - upstream drift check, clean, inventory, split, mappings, normalize, generate, post-process, all credential-free tests, docs and the website build - and can be used at any stage to produce and test a new provider and docs. `make upgrade` is the same chain but accepts an upstream spec change (re-pins):

```bash
make all              # deps -> fetch-spec (drift check) -> build -> test -> docs -> website
make upgrade          # deps -> refresh-spec (accept upstream) -> build -> test -> docs -> website
make help             # list all targets
```

| Target | Purpose |
|---|---|
| `make deps` | install node dependencies |
| `make fetch-spec` / `make refresh-spec` | download the spec and verify it against the pin / accept the change; both run the clean step |
| `make clean-specs` | re-run the deterministic spec fixes on the pinned snapshot |
| `make inventory` | classify every operation into `endpoint_inventory.csv` |
| `make split` | per-service specs |
| `make mappings` / `make mappings-report` | append new operations to `all_services.csv`, map them by rule, check stability / print what the rules derive without writing |
| `make check-mappings` | fail on breaking mapping changes against the committed baseline |
| `make pre-normalize normalize` | lower OpenAPI 3.1 constructs and polymorphism |
| `make generate` | generate the provider with the views spliced in (runs `post-process` automatically) |
| `make test` | offline + integration + meta-route test layers (no account required) |
| `make start-server` / `make stop-server` / `make server-status` | a local stackql server over `provider-dev/openapi` on `PORT` (default 5444) |
| `make smoke` | live smoke suite, free tier, against the locally generated provider |
| `make smoke-live` | the same against the published provider in the public registry (`--live`) |
| `make smoke-read-only` | live reads only |
| `make smoke-instance` | billable: adds the gated instance launch -> active -> terminate lifecycle |
| `make smoke-filesystem` | billable: adds the gated filesystem create / delete lifecycle |
| `make smoke-cleanup` | the breadcrumb sweep on its own |
| `make docs website` | generate the doc pages and build the microsite |

The smoke targets source a gitignored `.env` file if present (`LAMBDA_CLOUD_API_KEY`; see `.env.example`). `SMOKE_ARGS` passes extra arguments through, so `make smoke-instance SMOKE_ARGS=--live` runs the gated lifecycle against the published provider.

## 0. Fetch, Pin, Clean the Spec (`make fetch-spec`)

Lambda serves the OpenAPI document unauthenticated under the API base, as JSON and YAML; the JSON form is pinned:

```
https://cloud.lambda.ai/api/v1/openapi.json
```

```bash
make fetch-spec       # download + verify against the pin (fails on drift), then clean
make refresh-spec     # download + re-pin (accept the upstream change), then clean
make clean-specs      # the clean step alone, on the pinned snapshot
```

`bin/fetch-spec.sh` downloads the document (the URL and filename are constants in `provider-dev/scripts/lib/spec_helpers.mjs`), `record_spec_pin.mjs` validates it with `@apidevtools/swagger-parser` and records URL, date, sha256 and the operation count in `provider-dev/config/spec_pin.json`. The snapshot in `provider-dev/downloaded/` is the upstream bytes, verbatim. The URL is not versioned, so a refresh is a reviewed diff, never a silent regeneration: run `node .claude/skills/stackql-provider-development/scripts/spec_diff.mjs <pinned> <fetched>` before accepting one and record the summary in `NOTES.md`.

`clean_specs.mjs` then writes the build input (`provider-dev/downloaded/cleaned/`) and a fix report (`provider-dev/config/clean_report.json`). It moves the `/api/v1` prefix from every path into the server URL (24 paths), reduces the servers list to the canonical host (2 entries), and lowers the vendor's docs-site markup in descriptions to plain markdown (3 admonition directives, 10 heading anchors). It fails without writing on anything it cannot fix.

Pinned: Lambda Cloud API 1.10.0 (OpenAPI 3.1.0), 24 paths, 35 operations, fetched 2026-10-06.

## 1. Inventory and Split (`make inventory`, `make split`)

`build_inventory.mjs` classifies every operation into `provider-dev/config/endpoint_inventory.csv`: envelope shape, bulk-array flag, request body, update verb, pagination, billable flag, the proposed service, resource, method and SQL verb, and a skip reason. It fails without writing on a path with no service rule, an envelope it cannot classify, or two operations that draft to the same method.

| Inventory | Count |
|---|---|
| Operations | 35 (34 mapped, 1 skipped: `GET /file-systems`, the deprecated alias of `GET /filesystems`) |
| By SQL verb | 16 `SELECT`, 6 `INSERT`, 4 `UPDATE`, 1 `REPLACE`, 4 `DELETE`, 3 `EXEC` |
| By envelope | 18 object, 10 array, 4 empty, 2 wrapped array, 1 keyed map |
| Paginated | 3 (audit events, tickets, instances with `page_size`) |
| Bulk-array | 4 (launch, restart, terminate, filesystem delete) |
| Billable | 2 (launch, filesystem create) |

Services are assigned by ordered path rules in `provider-dev/config/service_names.json`; the vendor's tags cannot carry the split (instance types are tagged `Instances`).

| Service | Resources | Contents |
|---|---|---|
| `instance_types` | `instance_types`, `regional_capacity` | the instance type catalog with specifications, price and capacity, in two projections |
| `instances` | `instances`, `vw_instance_costs` | inventory, launch, update, restart, terminate; the cost view |
| `regions` | `regions` | regions |
| `images` | `images` | machine images by region |
| `ssh_keys` | `ssh_keys` | SSH keys |
| `filesystems` | `filesystems` | persistent filesystems |
| `firewall` | `firewall_rules`, `firewall_rulesets`, `global_firewall_ruleset` | inbound rules, rulesets, the global ruleset |
| `audit` | `audit_events` | audit events |
| `support` | `tickets`, `ticket_attachments`, `ticket_attachment_download_urls` | support tickets and attachments |

## 2. Generate Mappings (`make mappings`)

```bash
make mappings-report   # what the rules derive for every operation, beside the checked-in mapping
make mappings          # append new operations, map them by rule, check stability
make check-mappings    # the stability check on its own
```

`all_services.csv` is the durable, checked-in record of every operation mapping. `generate-mappings` (provider-utils `analyze`) appends operations that are new upstream; `map_operations.mjs` maps only those rows by rule (`RESOURCE_RULES`, `ACTION_SEGMENTS` and `skipReason` in `lib/spec_helpers.mjs`) and keeps every existing row verbatim, so an operation cannot move to a different resource, method or verb between provider versions. `check_mappings.mjs` compares the result with the committed baseline and fails on anything breaking (an operation removed, moved, re-verbed or re-keyed); `make check-mappings ALLOW_BREAKING=1` is the explicit path for an intended breaking release, and `make remap` re-derives every row from the rules.

| Operation pattern | StackQL verb | Resource / method |
|---|---|---|
| GET collection (`$.data` array) | `SELECT` | `<resource>.list` |
| GET single | `SELECT` | `<resource>.get` |
| GET instance types (`$.data` keyed map) | `SELECT` | `instance_types.list`, `regional_capacity.list` - pivoted by a response transform |
| GET tickets, attachments (`$.data.<key>` array) | `SELECT` | `<resource>.list` |
| POST launch (returns `instance_ids`) | `INSERT` | `instances.launch` |
| POST terminate / restart (`instance_ids` array) | `EXEC` with `@instance_ids` | `instances.terminate` / `instances.restart` |
| POST create | `INSERT` | `<resource>.create` |
| POST `/instances/{id}`, PATCH | `UPDATE` | `<resource>.update` (partial) |
| PUT `/firewall-rules` | `REPLACE` | `firewall_rules.replace` (the whole list) |
| DELETE | `DELETE` | `<resource>.delete` |

The one `PUT` is mapped to `REPLACE` on evidence: the body is the complete rule list, and the live smoke suite confirms that the list after the call is exactly what was sent.

## 3. Normalize the Service Specs (`make pre-normalize normalize`)

```bash
make pre-normalize
make normalize
```

`pre_normalize.mjs` lowers the OpenAPI 3.1 constructs the stackql document loader does not read: nullable unions (`anyOf: [X, {type: 'null'}]`), `const`, `examples` arrays, and the version string. `npm run normalize` (provider-utils) then flattens the remaining composition.

## 4. Generate Provider (`make generate`)

```bash
rm -rf provider-dev/openapi/*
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

Views under `views/<service>/views.yaml` are spliced in by the generator: `views/instances/views.yaml` ships `vw_instance_costs`, with a `sqlite3` form and a `postgres` fallback (see [views/README.md](views/README.md)). The API has no GraphQL surface, so there is no GraphQL merge stage.

`post_process.mjs` applies what the generator cannot express, validating first and failing without writing:

1. **The instance type pivot** - two `golang_template_json_v0.3.0` response transforms on `GET /instance-types`, generated from the `InstanceType`, `InstanceTypeSpecs` and `Region` schemas, each with a `schema_override` describing the rows.
2. **Bulk-array bindings** - `objectKey` on restart and terminate so `EXEC /*+ SHOWRESULTS */` returns one row per instance; the wire shape is stated in each method description.
3. **Row projection for writes** - `objectKey: $.data` on write responses that carry an entity, so `RETURNING` addresses its properties.
4. **Pagination** - service-level token pagination on `audit` (`$.page_token`), `instances` (`$.page_token`) and `support` (`$.data.page_token`).
5. **Service titles and descriptions**, a platform-independent service order in `provider.yaml`, and invariants on every method.

## 5. Test Provider (`make test`, `make smoke`)

Four layers, in order:

```bash
make test-offline       # SHOW / DESCRIBE against the local file registry
make test-integration   # row-level and wire-level assertions against the mock Lambda Cloud API
make test-meta          # meta-route walk against a local stackql server
make smoke              # live, free tier
```

1. **Offline validation** (`tests/offline_validation.mjs`) - the generated surface matches `all_services.csv` plus the derived resources (`regional_capacity`, `vw_instance_costs`); required parameters and column projections on the representative resources.
2. **Integration tests** (`tests/integration/`) - the provider against `mock_lambda_server.mjs`. The catalog endpoints replay responses captured from the live API (`tests/fixtures/capture_wire.sh`); entity bodies are synthesized from the response schemas in the pinned spec, so no account data is committed. Assertions cover `$.data` unwrapping, the keyed-map projection, the view, a launch `INSERT` returning ids, the bulk terminate `EXEC` carrying the `@instance_ids` array on the wire, SSH key, filesystem, firewall and ticket lifecycles, token pagination at both depths, and the bearer token on every request. `npm run probe -- "SELECT ..."` runs ad-hoc SQL against the mock and prints the wire calls.
3. **Meta-route tests** - `make test-meta` starts a local server, walks every service, resource and method with `SHOW` and `DESCRIBE`, and stops the server.
4. **Smoke tests** (`tests/smoke_test.py`, pystackql) against a real account, paced under the rate limit (one request per second, one launch per 12 seconds):

| Tier | Target | Cost | Covers |
|---|---|---|---|
| reads | `make smoke-read-only` | none | the GPU market queries, catalog, inventory, firewall, audit events, tickets |
| free writes | `make smoke` | none | an SSH key, a firewall ruleset, a `REPLACE` of the inbound rules that is restored |
| filesystem | `make smoke-filesystem` | storage; an empty filesystem deleted within the run | filesystem create / delete |
| instance | `make smoke-instance` | one or two billed minutes of the cheapest available type | launch, poll to active, update, terminate |

The instance lifecycle picks the cheapest type with capacity at run time, refuses anything priced above `--max-hourly-cents` (default 200), terminates the instance as soon as it is active or when `--boot-timeout` expires, and is skipped with a notice when no type under the cap has capacity. Lambda bills per minute from the moment an instance passes its health checks, not while it is booting or terminating.

Every smoke run, in every mode, starts with the breadcrumb sweep: any instance named `stackql-smoke-*` is terminated, and leftover `stackql-smoke-*` SSH keys, rulesets, filesystems and firewall rules are removed. The suite never opens support tickets. Never run it against a production account.

Ad hoc queries against the local registry:

```bash
export LAMBDA_CLOUD_API_KEY=...
REG="$(pwd)/provider-dev/openapi"
stackql --registry="{\"url\": \"file://${REG}\", \"localDocRoot\": \"${REG}\", \"verifyConfig\": {\"nopVerify\": true}}" shell
```

```sql
SELECT region_name, name, gpu_description, gpus, price_cents_per_hour / 100.0 AS usd_per_hour
FROM lambda.instance_types.regional_capacity
ORDER BY price_cents_per_hour, region_name;

SELECT name, status, region, instance_type, usd_per_hour, usd_per_day, hours_running
FROM lambda.instances.vw_instance_costs
ORDER BY usd_per_hour DESC;
```

## 6. Publish the Provider

Push the `lambda` directory (`provider-dev/openapi/src/lambda`) to `providers/src` in a feature branch of [`stackql-provider-registry`](https://github.com/stackql/stackql-provider-registry) and follow the [registry release flow](https://github.com/stackql/stackql-provider-registry/blob/dev/docs/build-and-deployment.md). Verify against the dev registry, then run the smoke suite against the published provider:

```bash
export DEV_REG='{ "url": "https://registry-dev.stackql.app/providers" }'
stackql --registry="${DEV_REG}" shell
```

```sql
REGISTRY PULL lambda;
```

```bash
make smoke-live
```

## 7. Generate and Publish the Docs (`make docs`, `make website`)

```bash
make docs       # generate-docs (--snake-case-aliases, --source-project) + sanitize-docs + fix-examples
make website    # yarn install + yarn build in website/
```

`website/` is a Docusaurus 3.10 microsite on the shared StackQL configuration (`stackql/docusaurus-config`, vendored to `website/.shared-config/` at build time; the Providers menu is generated from the catalog at `https://stackql.io/providers.json`). Site-local files are `website/provider.js`, the thin config wrappers, the shared components (copyable code, schema tables, the `stackql-deploy` template dropdown), the registry-branded logos and `static/CNAME` (`lambda-provider.stackql.io`). The landing page copy is authored in `provider-dev/docgen/provider-data/headerContent1.txt` and `headerContent2.txt`; the examples close the page under `## Example Queries`. `website/scripts/sanitize-docs.mjs` is the template's MDX sanitizer; `website/scripts/fix-examples.mjs` then rewrites the three generated examples that do not match the forms the provider accepts (the `@instance_ids` array on restart and terminate, the rule list on the firewall rules `REPLACE`) and fails if docgen's output no longer matches. Every page is date-stamped (`showLastUpdateTime`), so `website/docs` and `website/yarn.lock` are committed after every regeneration.

Publishing the site: the deploy workflows (`prod-web-deploy.yml`, which declares `workflow_dispatch`, and `test-web-deploy.yml`) build from `main` on pushes under `website/**`; GitHub Pages is set to deploy from GitHub Actions with the custom domain, and the first deploy is dispatched by hand:

| Source domain | Record type | Target |
|---|---|---|
| `lambda-provider.stackql.io` | CNAME | `stackql.github.io.` |

```bash
gh workflow run prod-web-deploy.yml -R stackql-registry/stackql-provider-lambda --ref main
```

The site is then added to the provider catalog in the `stackql.io` repository (`src/configs/providers.json`, with `deployedBy: "github"`), which puts it in every provider site's Providers menu on the next menu-sync run.

## 8. CI

`.github/workflows/build-and-test.yml`: on every push and pull request, `npm ci`, `stackql/setup-stackql`, a pin check that warns on upstream drift and builds from the committed pin, a hard failure on uncommitted generation drift (`provider-dev/openapi`, `config`, `source` and `downloaded`), the three credential-free test layers and a docs generation run; the free smoke tier as a job skipped at the job level on pull requests and until the `LAMBDA_CLOUD_API_KEY` secret is configured (with a notice naming the missing secret); the gated lifecycles only on a manual dispatch with the matching input ticked, followed by a sweep that always runs; and a weekly `spec-drift` job that opens a labelled issue with the diff stat when the upstream document no longer matches the pin.

## Contributing

Contributions are welcome - rules in scripts, `make build && make test`, then a pull request.

## Security

Report vulnerabilities privately through the repository's advisory form, never in a public issue - see [SECURITY.md](SECURITY.md).

## License

MIT - see [LICENSE](LICENSE).
