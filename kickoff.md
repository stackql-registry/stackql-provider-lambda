# Kickoff prompt - stackql-provider-lambda

Read CLAUDE.md in full before doing anything else. It defines the provider name (`lambda`), the build's shape (the hetzner of GPU clouds - small vendor-specced API, fixed host, bearer auth), the spec source (published OpenAPI - canonical artifact URL and canonical host recorded this session, noting the lambdalabs.com -> lambda.ai transition), the two mapping specifics (the name-keyed instance-types map per the elasticsearch finding; bulk `instance_ids` arrays on launch/terminate mapped honestly), the capacity-is-point-in-time posture, and the strictest cost rule in the portfolio (a stranded GPU instance is the most expensive failure mode - the sweep terminates anything it finds). The reference implementation is https://github.com/stackql-registry/stackql-provider-k8s (branch `feature/provider-dev`) - clone it locally and study its README, `bin/` scripts, `provider-dev/scripts/`, `tests/`, and `website/` before writing anything. Sibling NOTES.md to read first: hetzner (the mould), elasticsearch (keyed-map projection), clickhouse (gated billable lifecycles), vsphere/oci (capacity skip-with-notice), keycloak (REPLACE-vs-UPDATE warning).

This session is Phase 1: spec acquisition, endpoint inventory, the keyed-map decision, and mapping groundwork across the full (small) surface. Do not generate the full provider or the docs site yet. A Lambda Cloud account with an API key (`LAMBDA_API_KEY`) is required; this session's live checks are all cost-free (reads, SSH keys) - no instances are launched.

Tasks, in order:

1. Scaffold the repo per the layout in CLAUDE.md: package.json (latest `@stackql/provider-utils` - check npm for the current version first), npm scripts through `node`, `bin/` wrappers, directory skeleton, MIT license, .gitignore.

2. Fetch and pin the spec. Locate the canonical OpenAPI artifact (and record the canonical API host - lambda.ai vs lambdalabs.com), download via `bin/fetch-spec.sh`, validate with `@apidevtools/swagger-parser`, and pin (URL, date, hash) in `provider-dev/config/spec_pin.json`. Report the spec's version, path count, operation count, and validation status. Also verify and record the Terraform-provider state factually (community-only expected) for the positioning citation.

3. Build the endpoint inventory. Write `provider-dev/scripts/build_inventory.mjs` producing `provider-dev/config/endpoint_inventory.csv`: method, path, envelope shape (`$.data` array / keyed map / single), bulk-array flag (`instance_ids` in or out), request body (y/n), update verb if present, billable flag (launches, filesystems), proposed service, proposed resource, proposed StackQL verb, skip reason where applicable. Report counts by service, verb, envelope shape, billable count, and disposition - and confirm the no-pagination expectation per endpoint.

4. Resolve the keyed-map decision with evidence. Against the live instance-types endpoint: pivot the name-keyed map to one-row-per-type (name, specs, price, capacity regions as columns/extractable) vs blob projection - decided on projection quality per the elasticsearch finding, recorded with the live output. This is the flagship resource - the GPU market query's shape depends on it.

5. From the inventory, propose the final service split (the candidate list in CLAUDE.md is small - adjust only if the spec's natural groups differ) and write `provider-dev/config/service_names.json`.

6. Run the pilot mappings end to end through split -> generate-mappings -> map_operations.mjs across three services: `instance_types` (the keyed-map flagship), `instances` (launch `INSERT` and bulk terminate/restart `EXEC` shapes - mapped and mock-asserted this session, live-tested only in the gated job later), and `ssh_keys` (the cost-free CRUD vector, proven live). Produce the mapping CSV. Do not proceed to normalize/generate.

7. Write up open questions in NOTES.md as you hit them. Known ones to confirm with evidence:
   - the keyed-map decision from task 4 with the live capture.
   - bulk-array wire shapes: launch's `instance_ids` return and terminate's `@instance_ids` request, asserted in the mock; the honest method documentation drafted.
   - region-capacity arrays: `json_extract` vs child-row projection per quality.
   - update semantics on any plain-update resources per the keycloak warning.
   - rate limits observed and the pacing constant.
   - the gated instance-lifecycle job design: cheapest type selection at runtime (capacity-aware), launch-poll-terminate timing budget, skip-with-notice on zero capacity, and the sweep rule (terminate any `stackql-smoke` instance found) implemented in the harness from the start.
   - filesystem billing behaviour recorded for the gated design.

Working rules for this and every session: deterministic scripts over hand edits, validate-and-fail-without-writing, commit at each numbered step with a conventional commit message, and keep README.md growing in the style of the k8s provider README as steps are completed - including the community-provider citation (once) and the capacity note from the first commit. No hyperbole anywhere, no em dashes, `->` for arrows. Capability statements and runnable examples, never editorializing.

Stop after task 6 (or a blocking finding in task 7) and summarize: the spec pin and canonical-host finding, the Terraform-state citation as verified, inventory stats (operations by service/verb/envelope, billable count, pagination confirmation, mapped vs skipped), the keyed-map decision with its capture, the service split, pilot mapping results including the bulk-shape assertions and the live SSH key lifecycle, and the answers or blockers from the open questions.