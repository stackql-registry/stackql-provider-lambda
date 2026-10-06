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

## 18. Open items

- The cross-provider example in the docs unions `lambda.instance_types.regional_capacity` with `nvidia.nvcf_deployments.cluster_groups`. The Lambda half and the `UNION ALL` mechanics are verified; the NVCF half follows the nvidia provider's documented query and needs NGC credentials to run.
- The provider featured image (`website/static/img/stackql-lambda-provider-featured-image.png`) is the generic StackQL image until a Lambda one is produced.
- Support tickets are covered by the mock only. Opening tickets against a live account is not something a test suite should do.
