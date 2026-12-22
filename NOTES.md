# Engineering Notes

Findings from the build, answered with evidence. Sources: the pinned spec snapshot (`provider-dev/downloaded/lambda-cloud-api.json`, sha256 ef0d59a97dd9..., fetched 2026-09-28), live calls against `https://cloud.lambda.ai/api/v1` on a dedicated account, the any-sdk source, and the sibling builds' notes (reused, not re-derived).

## 1. Spec source and canonical host

- The OpenAPI document is served unauthenticated under the API base as `openapi.json` and `openapi.yaml`. `https://cloud.lambda.ai/api/v1/openapi.json` and `https://cloud.lambdalabs.com/api/v1/openapi.json` return byte-identical documents (same sha256). The spec's own `servers` list names `https://cloud.lambda.ai/` "Production server" and `https://cloud.lambdalabs.com/` "Secondary production server (deprecated)", so `cloud.lambda.ai` is canonical and is the pinned URL and the provider's server.
- Lambda Cloud API 1.10.0, OpenAPI 3.1.0, 24 paths, 34 operations, 77 schemas. It validates with `@apidevtools/swagger-parser` as published.
- The documentation pages (`docs.lambda.ai/api/cloud`, `cloud.lambda.ai/api/v1/docs`) redirect to `docs-api.lambda.ai/api/cloud`, which is rendered from the same document.
- Upstream paths carry the `/api/v1` prefix and the upstream server is the bare host. `clean_specs.mjs` moves the prefix into the server URL, so the provider's server is `https://cloud.lambda.ai/api/v1` and paths read `/instances`.
- Descriptions carry docs-site markup (`:::note{...}` admonition directives, `{#anchor}` heading ids). Both break an MDX build; `clean_specs.mjs` lowers them (3 admonitions, 10 anchors).

## 2. Terraform state

Verified in the Terraform Registry on 2026-09-28: no provider is published by Lambda. Three community-tier providers exist: `elct9620/lambdalabs` (v0.8.2, published 2026-03-19, the most used), `squat/lambda` and `dc-dc-dc/lambda`. `elct9620/lambdalabs` documents three resources (instance, SSH key, filesystem) and five data sources (filesystems, firewall, images, instance types, SSH key) and reads `LAMBDALABS_API_KEY`.

## 3. Credential environment variable

The provider reads `LAMBDA_CLOUD_API_KEY`. CLAUDE.md originally named `LAMBDA_API_KEY`; the variable in use in the development environment is `LAMBDA_CLOUD_API_KEY` and was adopted (the clickhouse precedent). There is no vendor Terraform provider or CLI whose variable name could be matched; the community provider's `LAMBDALABS_API_KEY` carries the domain the vendor has deprecated. The docs show the `--auth` override for reading the key from any other variable. The name lives in one place, `provider-dev/config/provider_config.json`.

Auth on the wire: `Authorization: Bearer <key>`. The spec also declares a basic scheme (the key as the username); not used.

## 4. The keyed-map decision (instance types)

`GET /instance-types` returns `{"data": {"<type name>": {"instance_type": {...}, "regions_with_capacity_available": [...]}}}` - schema `InstanceTypes`, an object with `additionalProperties`.

**The unpivoted map is not usable, so blob projection is not an option.** Generated as-is (objectKey `$.data`), against the live API:

```
DESCRIBE EXTENDED lambda.instance_types.instance_types   -> no rows
SELECT * FROM lambda.instance_types.instance_types       -> aborting DDL run for query
  'create view "lambda.instance_types.instance_types" AS select  from "...InstanceTypes.generation_1"':
  SQL logic error: near "from": syntax error
```

This is the elasticsearch finding reproduced: provider-utils normalize leaves an `additionalProperties` schema alone, and the generated resource declares zero columns.

**Decision: pivot with a response transform.** any-sdk applies a method-level `response.transform` when `overrideMediaType` is also set (`isOverridable` in `operation_store.go`), and types the result against `schema_override`. `post_process.mjs` generates two `golang_template_json_v0.3.0` templates from the `InstanceType`, `InstanceTypeSpecs` and `Region` schemas:

| Resource | Rows | Columns |
|---|---|---|
| `instance_types` | one per instance type, zero-capacity types included | `name`, `description`, `gpu_description`, `price_cents_per_hour`, `architecture`, `vcpus`, `memory_gib`, `storage_gib`, `gpus`, `regions_with_capacity_available` (JSON array of `{name, description}`) |
| `regional_capacity` | one per instance type and region that has capacity | `region_name`, `region_description`, then the same type columns |

Live capture, 2026-09-28 (24 types, 4 with capacity, 7 type-region pairs):

```
SELECT region_name, name, gpu_description, gpus, price_cents_per_hour
FROM lambda.instance_types.regional_capacity ORDER BY price_cents_per_hour, region_name;

us-east-1         gpu_1x_a10        A10 (24 GB PCIe)   1   129
us-west-1         gpu_1x_a10        A10 (24 GB PCIe)   1   129
asia-south-1      gpu_1x_a100_sxm4  A100 (40 GB SXM4)  1   199
us-east-1         gpu_1x_a100_sxm4  A100 (40 GB SXM4)  1   199
us-west-2         gpu_1x_a100_sxm4  A100 (40 GB SXM4)  1   199
us-west-3         gpu_1x_h100_pcie  H100 (80 GB PCIe)  1   329
europe-central-1  gpu_8x_a100       A100 (40 GB SXM4)  8  1592
us-east-1         gpu_8x_a100       A100 (40 GB SXM4)  8  1592
```

Notes on the mechanism:

- The map key and `instance_type.name` are the same value; the row's `name` is taken from the entity.
- Go templates range over a map in sorted key order, so rows arrive ordered by type name. `separator` supplies the commas (the `if $i` idiom does not work on a map, where the first range variable is the key).
- `regional_capacity` is a second method on the same operation. `all_services.csv` is keyed by operation and holds one row for it (`instance_types.list`); `regional_capacity` is declared in `post_process.mjs` and asserted by `tests/offline_validation.mjs`.
- The templates and the row schemas are generated from the service document, and `post_process.mjs` fails if `InstanceTypesItem` gains a property the pivot does not project, so a spec refresh cannot silently drop data.

## 5. Region-capacity arrays: `json_each` or child rows

Both, on evidence. `json_each(t.regions_with_capacity_available)` over `instance_types` works and returns the same 7 pairs as `regional_capacity`. The child-row resource was added because the market query then needs no JSON functions, it aggregates directly (`GROUP BY region_name`), and it unions cleanly with other providers. `instance_types` keeps the array because it is the only projection that shows types with no capacity.

## 6. Bulk-array wire shapes

Asserted in the integration suite against the mock, and restart / terminate live in the gated smoke run:

| Method | SQL | Wire |
|---|---|---|
| `instances.launch` | `INSERT ... SELECT 'us-east-1', 'gpu_1x_a10', '["key"]' ... RETURNING instance_ids` | `POST /instance-operations/launch` `{"region_name": ..., "ssh_key_names": ["key"]}` -> `{"data": {"instance_ids": ["..."]}}` |
| `instances.terminate` | `EXEC /*+ SHOWRESULTS */ ...terminate @instance_ids='["a", "b"]'` | `POST /instance-operations/terminate` `{"instance_ids": ["a", "b"]}` -> `{"data": {"terminated_instances": [{...}, {...}]}}` |
| `instances.restart` | `EXEC /*+ SHOWRESULTS */ ...restart @instance_ids='["a"]'` | `POST /instance-operations/restart` `{"instance_ids": ["a"]}` -> `{"data": {"restarted_instances": [{...}]}}` |

- With the naive request body translation, a JSON array literal in a named `EXEC` argument or an `INSERT` column is sent as a JSON array, not a string.
- `instance_ids` stays a required argument: `EXEC ...terminate` without it is refused before any request (`required param not supplied for exec`). The cost is that `@@json` does not satisfy a required body property (the hetzner finding, reproduced) - the named `@instance_ids` form is the documented one.
- The launch body has no quantity field in API 1.10.0 (the CLAUDE.md expectation of a quantity parameter predates it); the API launches one instance per request and still answers with an array.
- The filesystem delete also answers with an array (`deleted_ids`).

## 7. objectKey on writes

The generator emits `objectKey` for GET operations only. With `response.objectKey: $.data` set on a write method (post_process step 3), `RETURNING` projects the entity's properties: `RETURNING instance_ids`, `RETURNING id, name`, `RETURNING deleted_ids`. Verified on the mock and live. This differs from the hetzner observation, where write responses were left unkeyed and `RETURNING` addressed the top-level keys; here every payload sits under the single `data` key, and keying it is what makes `RETURNING id` possible.

## 8. Update semantics (the keycloak warning)

| Operation | Body | Mapping | Evidence |
|---|---|---|---|
| `POST /instances/{id}` | `name`, `tags`, both optional | `UPDATE` | partial by schema; a rename leaves the tags untouched |
| `PATCH /firewall-rulesets/{id}` | `name`, `rules`, both optional | `UPDATE` | "a partial update" per the description; live: updating `rules` left `name` unchanged |
| `PATCH /firewall-rulesets/global` | `rules` | `UPDATE` | rules only, per the description |
| `PATCH /tickets/{ticket_id}` | status, severity, priority, comment | `UPDATE` | 202, applied asynchronously |
| `PUT /firewall-rules` | `data`: the whole rule list, required | `REPLACE` | live: the list after the call is exactly the list sent; a rule left out is removed |

The rule from the keycloak build is that a write is labelled `REPLACE` only with evidence that omitted content is dropped. The one `PUT` here has that evidence.

## 9. Pagination

Confirmed per endpoint from the inventory: 2 of the 16 reads paginate, both with an opaque `page_token`.

| Read | Request | Response token |
|---|---|---|
| `GET /audit-events` | `page_token` query | `$.page_token` (beside `data`) |
| `GET /tickets` | `page_token` query | `$.data.page_token` (beside `tickets`) |

The token sits at a different depth in each, so the config is set per service by `post_process.mjs` at the document level (`x-stackQL-config.pagination`; the hetzner / k8s finding is that the provider-level fallback is not reliable). A `null` token ends the traversal. The integration suite walks 250 audit events in 3 requests and 60 tickets in 3 requests. No other operation has paging parameters; the other collections are returned complete.

## 10. Rate limits and pacing

The spec states one request per second, and one launch request per 12 seconds (five per minute). The live API sends no rate-limit headers on success responses. The smoke harness paces every statement at 1.1 s and launch attempts at 12.5 s; no 429 was observed in any run. A 429 is reported as a harness bug, not retried. Multi-page reads are issued by stackql without pacing, so audit event queries in the smoke suite are bounded with `start`.

## 11. The gated instance lifecycle

Design, implemented in `tests/smoke_test.py --with-instance` (`make smoke-instance`):

1. The breadcrumb sweep runs first, in every mode: any instance whose name starts with `stackql-smoke-` is terminated (one bulk request) and the harness waits until it is no longer listed.
2. Candidates are read from `regional_capacity` at run time, filtered by `--max-hourly-cents` (default 200) and sorted by price. No candidate under the cap: skipped with a notice, nothing launched (the oci pattern).
3. Up to four candidates are tried, 12.5 s apart. `instance-operations/launch/insufficient-capacity` moves on to the next candidate (the hetzner pattern); quota and account-state refusals skip with a notice; anything else fails.
4. The instance is polled every 10 s until `active`, for at most `--boot-timeout` (default 600 s). Active: the run reads it back joined to its price, renames it (keeping the prefix the sweep matches), and terminates. Not active in time: terminated without the active-state checks, recorded as a skip.
5. Termination is in a `finally` block, followed by a sweep by name - which also catches an instance whose id never came back from a failed statement - and a final assertion that no `stackql-smoke-*` instance is listed.
6. The exit code is non-zero if anything failed or anything may have been left behind.

Billing, from Lambda's billing documentation: on-demand instances are billed in one-minute increments, from the moment the instance passes its health checks until it is terminated; time in `booting` and `terminating` is not billed. The harness estimates cost as billed minutes from the first `active` observation to the terminate request.

Live result, 2026-09-28 (`make smoke-instance`, 46 passed, 0 failed, 0 skipped, 81 statements):

| Step | Observation |
|---|---|
| candidate | `gpu_1x_a10` in `us-east-1`, 129 cents per hour (cap 200) |
| launch | `INSERT ... RETURNING instance_ids` returned one id on the first attempt |
| boot | `booting` -> `active` in 184 s |
| active | listed by the forgot-to-terminate join with its hourly price; renamed with `UPDATE` |
| terminate | `EXEC terminate @instance_ids` returned the instance row; gone from the inventory on the next poll |
| audit log | `launched` 08:33:15 UTC, `terminated` 08:36:29 UTC: 3.2 minutes from launch to terminate, about 10 s of it active |
| cost | one billed minute: 0.02 USD |
| after | no instances, SSH keys, filesystems or rulesets in the account (checked with direct API calls); the inbound rules are the default two |

The instance, SSH key and firewall writes each leave audit events (`cloud.instance launched` / `terminated`, with `additional_details.instance_lrn` = `lrn:compute:instance:<id>`, `instance_type` and `region`), which is what the age and runtime queries in the docs are built on.

## 12. Filesystem billing

Filesystems are billed per GiB used per month, in one-hour increments, for as long as the filesystem exists, mounted or not. The gated lifecycle creates an empty filesystem and deletes it within the run: nothing measurable. Live: `make smoke-filesystem` created and deleted a filesystem in `europe-central-1`; `DELETE ... RETURNING deleted_ids` returned the id.

## 13. Behaviours recorded from the live runs

- `resource_type` on audit events takes the form `<service_name>.<resource_name>` (`cloud.api_key`); a bare resource name is refused with `400 global/invalid-parameters: Invalid resource type`.
- Firewall rule `source_network` must be a public IPv4 network: documentation ranges (`192.0.2.0/24`) and private ranges are refused with `400 ... Source network must be a public IPv4 network`. The smoke rules use a single public address on an unused port.
- The list path for filesystems is `/file-systems`; create and delete are `/filesystems`. One resource covers both spellings.
- Error envelope: `{"error": {"code", "message", "suggestion"?, "request_id"?}}`. stackql surfaces the body, so the code is visible in the error text (`global/object-does-not-exist`, `instance-operations/launch/insufficient-capacity`).
- The instance entity has no creation timestamp. Age comes from the audit log: `cloud.instance` `launched` events carry the instance LRN, and the docs join the inventory to them (verified against the mock, which writes the same events; the pairing of `launched` and `terminated` events is verified live).
- The account's default inbound rules are TCP 22 and ICMP from `0.0.0.0/0`; the global firewall ruleset carries the same rules.

## 14. stackql behaviours worth knowing (v0.12.718)

- **`ORDER BY` with `LIMIT`**: the limit is applied to the rows as they arrive and the result is not the sorted top n. `SELECT name, price_cents_per_hour FROM lambda.instance_types.instance_types ORDER BY price_cents_per_hour LIMIT 5` returned the first five types in name order (20, 20, 129, 199, 199) rather than the five cheapest (20, 20, 69, 109, 129). `ORDER BY` without `LIMIT` sorts correctly. The docs examples sort and filter, and do not combine the two.
- **Booleans** are stored as 0 / 1: `WHERE is_in_use = 0` matches, `WHERE is_in_use = false` and `= 'false'` match nothing, `WHERE NOT is_in_use` is rejected (`unsupported constraint in anysdk filter`).
- `end` is a reserved word; the audit event parameter is written `"end"`.
- `json_each`, `json_array_length`, joins across resources, `UNION ALL` and aggregates behave as in SQLite.

## 15. Toolchain notes

- `@stackql/provider-utils` 0.7.10 and `@stackql/pgwire-lite` 1.0.2, the latest at build time. The generator accepts `replace` as a SQL verb and file paths for `--servers` and `--provider-config`.
- `analyze` appends operations that are new upstream to an existing `all_services.csv` and leaves mapped rows alone; `map_operations.mjs` relies on that for the locked-rows behaviour.
- pystackql manages its own stackql binary. The smoke harness requires v0.12.718 or later (the release the transforms and the keyed writes were verified with) and upgrades the managed binary if it is older. It calls the executor directly, because the result formatter drops stderr when stdout is non-empty and stackql prints `null` to stdout beside an API error.
- Line endings: everything is LF (`.gitattributes`); the shell scripts run under WSL and Linux CI.
- The smoke venv on `/mnt/c` under WSL takes about eight minutes to create, once.

## 16. any-sdk features considered and not used

- **Query parameter pushdown** (`queryParamPushdown`): nothing to configure. The API has no projection, filter-expression, or limit parameters. Its filter parameters are plain query parameters, which stackql routes from the `WHERE` clause as generated (`cluster_id` on instances; `start`, `end`, `resource_type` on audit events; `status`, `type`, `severity`, `priority`, `device_serial` on tickets). Tickets sort with two parameters (`order_by`, `direction`); the `orderBy` pushdown syntaxes (`odata`, `prefix`, `suffix`) each express the direction inside a single parameter, so `ORDER BY` stays client-side and the two parameters remain available in `WHERE`.
- **`x-stackQL-envVar` server variables**: nothing to default. No path carries an account, organization or project identifier; the API key determines the account.
- **`nativeCasing` / snake_case aliases**: not needed. Every property and parameter on the wire is already snake_case.
- **GraphQL**: the API has none.
- **Request transforms, non-JSON bodies**: every request and response is JSON.

## 17. Re-pin of 2026-10-06

The upstream spec moved (sha256 `ebfed42bb61d...`, 276655 bytes, still version 1.10.0),
so the pin check failed the CI run of the sidebar-link commit. Re-pinned with
`make refresh-spec` and rebuilt with `ALLOW_BREAKING=1 make build` (the mapping check
reads the move of `filesystems.list` to a new path as a breaking change; the SQL
surface is unchanged). The diff:

- `GET /api/v1/filesystems` is the new canonical list path; `GET /api/v1/file-systems`
  is deprecated (`listFileSystemsDeprecated`) and the two return identical responses.
  `filesystems.list` now reads `/filesystems`; the deprecated path is the provider's
  first skip rule (`skipReason` in `lib/spec_helpers.mjs`) and sits in
  `all_services.csv` as `skip_this_resource`. The skip row keeps the analyzer's draft
  method and verb so `provider-utils analyze` treats it as mapped and does not append
  it again on every run (`map_operations.mjs`).
- `GET /api/v1/instances` gained opt-in cursor pagination (`page_size` 1-100, default
  50, and `page_token`; the response carries `page_token`). The instances service now
  has the same service-level pagination config as audit (`$.page_token`); without
  `page_size` the API still returns every instance in one response with a null token.
- `Instance` gained `first_healthy` (required, nullable date-time).

The mock serves the list on both spellings and the integration suite asserts the
canonical one. Offline validation (38/38), the mock integration suite (71/71) and the
meta-route walk (0 errors, under WSL on stackql v0.12.732) pass; a second build leaves
the tree unchanged. Docs: the instances page gains the pagination parameters and the
`first_healthy` column.

## 18. Blockers and open items

- **Publishing.** The provider is in neither the public nor the dev registry (`registry list lambda` returns nothing on either, checked 2026-10-17), so `make smoke-live` cannot run until the registry PR is merged (README step 6).
- **The site.** `lambda-provider.stackql.io` does not resolve (2026-10-17). The deploy workflows are enabled and `prod-web-deploy.yml` declares `workflow_dispatch`; GitHub Pages (source: GitHub Actions, custom domain) and the DNS CNAME to `stackql.github.io.` are account settings, then the first deploy is `gh workflow run prod-web-deploy.yml -R stackql-registry/stackql-provider-lambda --ref main`, then the catalog entry in `stackql.io/src/configs/providers.json` (`deployedBy: github`).
- **The featured image.** `website/static/img/stackql-lambda-provider-featured-image.png` (2026-10-19) follows the sibling layout - the STACKQL>> wordmark at the left of the 1200x627 canvas, the vendor logo at the right - with Lambda's vertical lockup in the dark (terminal) colour. Lambda's brand guidelines (lambda.ai/brand-guidelines, read 2026-10-19) list "Don't use the symbol or wordmark by itself" under common mistakes with a single-symbol example, name the horizontal lockup primary and the vertical lockup the form for space or size constraints (the right-hand slot beside the STACKQL wordmark is one: the horizontal lockup would render about 60 px tall there), reserve the dark logo (`#0B0B0B`, from `logo-dark.svg`) for light backgrounds, and set the vertical lockup's digital minimum at 60 px (the image uses 210 px). The bare lambda mark the other sites' symbol-only placement would suggest is therefore not used. Source: `lambda-logo-v.png` from the brand guidelines page, recoloured to `#0B0B0B` with its alpha preserved.
- **The cross-provider example** unions `lambda.instance_types.regional_capacity` with `nvidia.nvcf_deployments.vw_gpu_capacity`. The Lambda half and the `UNION ALL` mechanics are verified; the NVCF half follows the nvidia provider's documented view and needs NGC credentials to run.
- **Support tickets** are covered by the mock only. Opening tickets against a live account is not something a test suite should do.
- **The identity and access surface** (42 operations, 2026-12 spec) is skipped pending a scope decision (finding 20). Mapping it means: remove the `iam` entry from `OUT_OF_SCOPE_SERVICES` and `skip_files.json`, give the rule a title and description (or split it into several services), and add pagination config, mock routes and docs examples. Converting the 42 `skip_this_resource` rows needs `make remap` and review.
- **The production host** is now `cloud.lambda.com`; `cloud.lambda.ai`, which the provider uses, is listed as deprecated (finding 20). Moving `CANONICAL_HOST`, `SPEC_URL` and `servers.json` is a deliberate change, to verify live with `make smoke`.
- **The gated instance lifecycle** was last run live on 2026-09-28 (finding 11) and was not re-run for the 2026-10-17 uplift, which did not change the launch, restart or terminate bindings. `make smoke-instance` costs about 0.02 USD when a fresh live confirmation is wanted before publishing.

## 19. Uplift to the template standard (2026-10-17)

The repository was brought in line with `stackql-registry/stackql-provider-TEMPLATE` and its `stackql-provider-development` skill (copied into `.claude/skills/`), working from the skill's `uplift-checklist.md`. The upstream spec was unchanged against the pin (sha256 `ebfed42bb61d...`).

- **Toolchain.** `@apidevtools/swagger-parser` 12.1 -> 13.1.0 (requires Node >= 22.19; the WSL toolchain runs Node 24.4.1 and stackql v0.12.778); `@stackql/provider-utils` 0.7.12 and `@stackql/pgwire-lite` 1.0.2 confirmed latest on npm; Node >= 22.19 in `engines`, the Makefile header, the README and every `setup-node` step. The pinned spec validates identically under swagger-parser 13: `clean_report.json`, the inventory, the mappings and the generated provider are byte-identical to the previous build, apart from the view below.
- **Template alignment.** Generic files copied from the template: `bin/server-status.sh`, `bin/start-server.sh`, `bin/test-meta-routes.cjs` (emoji removed from console output), the website chrome (`docusaurus.config.js`, `sanitize-docs.mjs`, components, theme, `global.css`, `sidebars.js`, both `.gitignore` files), the issue and pull request templates, `SECURITY.md`. Docusaurus boilerplate removed (`website/README.md`, `HomepageFeatures`, the undraw images). `kickoff.md` (the build session's prompt) removed. `AGENTS.md` is the canonical guidance with `CLAUDE.md` and `.github/copilot-instructions.md` as pointers (the supabase pattern). Added: the `probe` npm script with a usage guard, `make mappings-report` (`map_operations.mjs --report`, prints what the rules derive beside the checked-in mapping, writes nothing), `make start-server` / `stop-server` / `server-status` on `PORT`, and the spec constants single-sourced in `lib/spec_helpers.mjs` (`SPEC_NAME`, `SPEC_URL`, `SPEC_FILE`, read by `bin/fetch-spec.sh`).
- **Deviation kept, documented.** The snapshot in `provider-dev/downloaded/` stays the upstream bytes verbatim with `clean_specs.mjs` deriving the build input (finding 1), rather than the template's fix classes applied inside `record_spec_pin.mjs`. Both forms are deterministic and counted; this one keeps the pinned sha256 equal to the served bytes, which is what the drift check compares, and the derived `cleaned/` document is part of the CI generation-drift check for the same reason.
- **`--snake-case-aliases` on `make docs`** has no effect on the generated pages (every wire name is already snake_case, finding 16); passed for parity with the template.
- **`sanitize-docs`.** The template's version escapes `<br />` inside description cells to `&lt;br /&gt;`. docgen emits `<br />` for a blank line in a vendor description (the firewall rules note carries two), so the copy here restores that one tag after escaping - the only local change to the template script, and a candidate for upstreaming. The previous lambda sanitizer also rewrote three generated examples (the `@instance_ids` array form on restart and terminate, the rule list on the firewall rules `REPLACE`; findings 6 and 8); those rewrites now live in `website/scripts/fix-examples.mjs`, run by `make docs` after the sanitizer, with the same guards (the run fails when the rewrite count is neither 3 nor 0, or when 0 and the `@@json` form is still present). The template sanitizer alone had put the `@@json` form back into the instances page, which finding 6 shows does not work.
- **The view.** `views/instances/views.yaml` ships `instances.vw_instance_costs` (the estate query of this provider: region and instance type flattened, `price_cents_per_hour`, `usd_per_hour`, `usd_per_day`, `first_healthy`, `hours_running`), with a `sqlite3` form and a `postgres` fallback. Evidence: the generator reports `instances: merged 1 view(s)`; offline `DESCRIBE` returns the 14 columns and `SHOW METHODS` one unparameterised method; the meta-route walk passes; the integration suite gets three rows with `region = 'us-east-1'`, `instance_type = 'gpu_1x_a10'`, the price in cents, USD per hour and per day from one `GET /instances`, and the run-rate aggregate groups by instance type. Field descriptions in `views.yaml` must be block-style YAML: a flow mapping `{name: x, description: a, b}` splits on the commas and produced extra keys in the first attempt.
- **`first_healthy`.** The property the 2026-10 spec added to `Instance` (finding 17) is the moment billing starts, so the forgot-to-terminate report by age no longer needs the audit-log join (finding 13 predates it); the audit pairing stays as the runtime ledger example. The mock now sets `first_healthy`: null while booting, the current time on the transition to active, and three minutes after the launch event for seeded instances.
- **CI.** `build-and-test.yml` follows the template: the pin check warns on drift and the build runs from the committed pin (`make clean-specs inventory split mappings pre-normalize normalize generate`); the smoke job is skipped at the job level through a `smoke_creds` output of the build job (no runner consumed, a notice names the missing secret); the gated lifecycles stay a manual-dispatch job with an always-run sweep; the weekly job is `spec-drift` with the `spec-drift` label and the diff stat in the issue body; Node 22 on every `setup-node`. The deploy workflows match the template (`actions/deploy-pages` takes no `working-directory` input; the one carried here was ignored by the action).
- **Docs.** `headerContent2.txt` restructured to the standard shape: `## Account scope` (none - the key determines the account) and `## Known limitations` sections, then `## Example Queries` last with the intro sentence and 22 H3 examples, each a one-sentence lead-in and one or two `sql` blocks. The forgot-to-terminate report leads with the view; the cross-provider example unions with nvidia's `vw_gpu_capacity` view. `site.webmanifest` named the AWS provider; corrected.
- **Results.** Offline validation 40/40, integration 76/76 (5 s), meta-route walk 0 failures (stackql v0.12.778 under WSL), `make website` green on the vendored shared config (catalog: 7 categories, 42 providers), `website/yarn.lock` unchanged; a second `make all` from the working tree exits 0 and leaves the generated artifacts unchanged. Live, 2026-10-17 (`make smoke`, free tier, including the two view reads): 39 passed, 0 failed, 0 skipped, 45 statements, estimated cost 0.00 USD, on pystackql's managed stackql v0.12.718. The gated lifecycles were not re-run (finding 18).

## 20. Re-pin of 2026-12-16 and stackql v1.2

The upstream spec moved again (sha256 `ebfed42bb61d...` -> `077ca5cc0ea9...`, 276655 -> 537095 bytes, still `info.version` 1.10.0 and OpenAPI 3.1.0), so the pin check failed the CI run of the docs-site plugins branch. Re-pinned with `make refresh-spec`. `spec_diff.mjs`: 35 -> 77 operations (24 -> 48 paths), 42 added, none removed or renamed; schemas 77 -> 106 (29 added), 9 changed. The diff:

- **An identity, access and workspace surface** (42 operations): `GET /account`; `GET` / `PATCH /identity` (the caller); identities (list, create, get, update, delete, plus their API keys, groups, role assignments and workspaces); API keys (list, get, delete); groups (list, create, get, update, delete, plus memberships, role assignments and workspaces); roles (list, get); workspaces (list, create, get, update, delete, plus memberships). The lists paginate with `page_size` / `page_token`.
- **Workspaces reach the existing resources.** `Instance`, `SSHKey`, `GeneratedSSHKey`, `Filesystem`, `FirewallRuleset` and `GlobalFirewallRuleset` gain `workspace_id`. The lists of instances, instance types, images, SSH keys, filesystems (both spellings), firewall rulesets and the global ruleset take an optional `workspace_id` query parameter. The instance launch, SSH key create, filesystem create, ruleset create and global ruleset update take an optional `workspace_id` body field. New error schemas cover a filesystem outside the VPC, an unavailable IAM resource, a disallowed service identity and a workspace in use.
- **A new production host.** The servers list now reads `https://cloud.lambda.com/` (Production server), `https://cloud.lambda.ai/` (Secondary production server, deprecated), `https://cloud.lambdalabs.com/` (Tertiary production server, deprecated). `https://cloud.lambda.com/api/v1/openapi.json` serves the same bytes (sha256 `077ca5cc0ea9...`, checked 2026-12-16). `clean_specs.mjs` still reduces the list to `cloud.lambda.ai` (`servers_canonicalized` 2 -> 3), so the provider keeps the host it was verified against.

**Decision: the identity and access surface is not mapped in this refresh.** AGENTS.md scopes the provider to the nine services, and mapping 42 operations is a design change: service and resource names, pagination per service, mock coverage and docs examples. It is also security-relevant: API keys are created and returned, identities and role assignments are mutated. It needs its own reviewed change. Until then, a `service_names.json` rule routes those paths to an `iam` service so the inventory and the split stay complete. `skipReason` in `lib/spec_helpers.mjs` skips every operation that rule routes (`OUT_OF_SCOPE_SERVICES`), and the 42 rows sit in `all_services.csv` as `skip_this_resource`. `make generate` passes `--skip-files provider-dev/config/skip_files.json` (`["iam.yaml"]`), so no empty service ships. The `iam` rule has no title or description because `post_process.mjs` requires both only for generated services. `make check-mappings`: 34 mapped operations and 13 resources before and after, nothing added or breaking. The optional `workspace_id` parameters and columns on the nine services pass through as generated.

**Toolchain.** `@stackql/provider-utils` 0.7.12 -> 0.8.0 (each docs page gets its own front-matter description).

**stackql v1.2.1028.** CI installs the latest stackql, whose engine is omnisdk (it replaced any-sdk at v1.0). Re-checked against the mock:

- `SHOW METHODS` lists required body fields with a `data__` prefix (`data__instance_type_name`, `data__instance_ids`, `data__data`, ...). INSERT columns, REPLACE `SET` columns and EXEC `@` parameters still take the plain names, and the wire bodies are unchanged. The six offline expectations now use the prefixed names.
- An EXEC missing a required input is refused before any request with `omnisdk: exec (...): terminate needs instance_ids`. The harness's error pattern recognises it.
- `EXEC /*+ SHOWRESULTS */` returns no rows for restart, terminate and `ticket_attachments.complete`. stackql prints `The operation was despatched successfully` although the response carries the instances (`objectKey` `$.data.restarted_instances` / `$.data.terminated_instances`). The requests are correct (one POST with the `instance_ids` array). Three integration checks fail on this.
- Booleans no longer compare as 0 / 1: `WHERE is_in_use = 0` matches nothing and `WHERE is_in_use = false` matches, the reverse of finding 14. The getting-started page's unmounted-filesystems example (`= 0`) returns no rows. One integration check fails on this.
- `DESCRIBE EXTENDED` returns an empty `description` for every column of every resource, including the point-in-time note on `regions_with_capacity_available`. The provider documents still carry it (`post_process.mjs` `CAPACITY_NOTE`). One offline check fails on this.

The last three were engine regressions, reported upstream: the EXEC rows (stackql #992) and the descriptions (stackql #993) are fixed in stackql PR #1005, open on 2026-12-20; the 0 / 1 booleans are fixed in omnisdk (#82). The tests were left as written. Results on stackql v1.2.1028 (2026-12-16): offline 39/40, integration 72/76, meta-route walk 9 services / 15 resources / 36 methods with no failures; docs regenerate (fix-examples rewrites its 3 examples). On a build of stackql main at 796cd6f (omnisdk v0.1.16-beta20) plus stackql PR #1005 (2026-12-20) every layer passes. CI needs a stackql release after v1.2.1028 that includes PR #1005.

## 21. Re-pin of 2026-12-21

The scheduled spec-drift job opened issue #2: the served spec moved again (sha256 `077ca5cc0ea9...` -> `fe4c4cff0118...`, 537095 -> 537160 bytes, still `info.version` 1.10.0 and OpenAPI 3.1.0). Re-pinned with `make refresh-spec` and rebuilt with `make inventory split mappings pre-normalize normalize generate`. `spec_diff.mjs`: 77 -> 77 operations, none added, removed or renamed; schemas 106 -> 106, one changed (`AuditEvent`). The only change is the description of `AuditEvent.source`, which now lists a `scim` value (the SCIM API, called by an identity provider) beside `console`, `api` and `system`; the field stays a nullable string with no enum. The provider delta is that column description in `audit.yaml` and its docs page. `make check-mappings`: nothing added or breaking. Results on stackql v1.2.1139: offline 40/40, integration 76/76, meta-route walk with no failures; docs regenerate (fix-examples rewrites its 3 examples).

## Testing requirements

- `make test` green after every regeneration (offline, integration, meta-route); CI fails on uncommitted generation drift.
- `make smoke` (free: reads, an SSH key, a firewall ruleset, a restored `REPLACE`) against the dedicated dev account before a publish; `make smoke-live` after. Under WSL: `make smoke VENV=$HOME/.venvs/stackql-lambda`.
- Budget: `make smoke` and `make smoke-filesystem` cost nothing measurable; `make smoke-instance` is one or two billed minutes of the cheapest type under `--max-hourly-cents` (0.02 USD on 2026-09-28). One live suite at a time: the API allows one request per second.
