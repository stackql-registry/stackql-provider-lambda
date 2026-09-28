#!/usr/bin/env node

// Builds the endpoint inventory (provider-dev/config/endpoint_inventory.csv)
// from the cleaned spec: one row per operation with the response envelope
// shape ($.data array / keyed map / wrapped array / single object / empty),
// the bulk-array flag (instance_ids in or out), request body presence, the
// update verb where the operation is an update, pagination parameters and
// the response token location, the billable flag (launches, filesystems),
// the proposed service (from provider-dev/config/service_names.json), a
// draft resource / method / StackQL verb, and a skip reason where an
// operation is not mapped.
//
// Also verifies the API conventions and reports every deviation:
//   - every success response wraps its payload under `data`
//   - a page_token query parameter is paired with a page_token in the
//     response, and nothing else paginates
//
// The proposed columns are groundwork drafts - map_operations.mjs produces
// the authoritative mapping from the same shared helpers. Fails without
// writing if any path lacks a service rule, an envelope cannot be
// classified, or two operations draft to the same method.
//
// Usage: npm run build-inventory

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  HTTP_VERBS, SPEC_FILE, pathParams, makeResolver, makeServiceResolver,
  classifyEnvelope, bulkArray, pagination, billable, mapOperation
} from './lib/spec_helpers.mjs';
import { csvField } from './lib/csv.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const specPath = path.join(repoRoot, 'provider-dev', 'downloaded', 'cleaned', SPEC_FILE);
const outPath = path.join(repoRoot, 'provider-dev', 'config', 'endpoint_inventory.csv');

if (!fs.existsSync(specPath)) {
  console.error(`Error: ${specPath} not found - run npm run fetch-spec first`);
  process.exit(1);
}

const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const resolve = makeResolver(spec);
const resolveService = makeServiceResolver();

const rows = [];
const errors = [];
const deviations = [];
const paginated = [];
const stats = { byService: {}, byVerb: {}, byEnvelope: {}, byDisposition: {}, billable: 0, bulk: 0 };
const bump = (obj, key) => { obj[key] = (obj[key] || 0) + 1; };

for (const [pathKey, pathItem] of Object.entries(spec.paths || {})) {
  for (const verb of HTTP_VERBS) {
    const op = pathItem[verb];
    if (!op) continue;
    const label = `${verb.toUpperCase()} ${pathKey}`;

    const service = resolveService(pathKey);
    if (!service) {
      errors.push(`no service rule matches ${label}`);
      continue;
    }
    const { envelope, key } = classifyEnvelope(op, resolve, verb);
    if (envelope === 'unexpected' || envelope === 'non-json' || envelope === 'none') {
      errors.push(`${label}: success response is not a {data: ...} JSON envelope (${envelope})`);
      continue;
    }

    const m = mapOperation(pathKey, verb, op, resolve);
    const skip = m.skip || '';
    const bulk = bulkArray(op, resolve);
    const paging = pagination(op, pathItem, resolve, verb);
    const bill = billable(pathKey, verb);
    const queryParams = [...(pathItem.parameters || []), ...(op.parameters || [])]
      .map((p) => resolve(p))
      .filter((p) => p && p.in === 'query')
      .map((p) => p.name + (p.required ? '*' : ''));

    // pagination convention: page_token in, page_token out - and only that
    const hasTokenParam = paging.params.includes('page_token');
    if (hasTokenParam !== !!paging.responseToken) {
      deviations.push(`${label}: page_token query parameter ${hasTokenParam ? 'without' : 'missing for'} a page_token in the response`);
    }
    const otherPaging = paging.params.filter((n) => n !== 'page_token');
    if (otherPaging.length > 0) deviations.push(`${label}: paging-style query parameters ${otherPaging.join(', ')}`);
    if (hasTokenParam && paging.responseToken) paginated.push(`${label}: page_token -> ${paging.responseToken}`);
    if (verb === 'get' && envelope === 'data-empty') deviations.push(`${label}: read with an empty data object`);

    rows.push({
      method: verb,
      path: pathKey,
      operation_id: op.operationId,
      tag: (op.tags || []).join(';'),
      path_params: pathParams(pathKey).join(';'),
      query_params: queryParams.join(';'),
      has_request_body: op.requestBody ? 'y' : 'n',
      envelope,
      envelope_key: key,
      bulk_array: bulk.join(';'),
      update_verb: !skip && ['update', 'replace'].includes(m.sqlVerb) ? verb : '',
      pagination: hasTokenParam && paging.responseToken ? `page_token -> ${paging.responseToken}` : '',
      billable: bill,
      proposed_service: service,
      proposed_resource: skip ? '' : m.resource,
      proposed_method: skip ? '' : m.method,
      proposed_verb: skip ? '' : m.sqlVerb,
      skip_reason: skip
    });

    bump(stats.byEnvelope, envelope);
    bump(stats.byDisposition, skip ? `skipped: ${skip}` : 'mapped');
    if (!skip) {
      bump(stats.byService, service);
      bump(stats.byVerb, m.sqlVerb);
    }
    if (bill) stats.billable++;
    if (bulk.length > 0) stats.bulk++;
  }
}

// draft (service, resource, method) must be unique - a collision here means
// the naming rules are wrong, not the spec
const draftSeen = new Map();
for (const r of rows) {
  if (r.skip_reason) continue;
  const k = `${r.proposed_service}.${r.proposed_resource}.${r.proposed_method}`;
  if (draftSeen.has(k)) errors.push(`duplicate draft mapping ${k} (${draftSeen.get(k)} and ${r.method} ${r.path})`);
  draftSeen.set(k, `${r.method} ${r.path}`);
}

if (errors.length > 0) {
  console.error(`FAILED with ${errors.length} error(s), nothing written:`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}

const columns = Object.keys(rows[0]);
const csv = [columns.join(',')]
  .concat(rows.map((r) => columns.map((c) => csvField(String(r[c] ?? ''))).join(',')))
  .join('\n') + '\n';
fs.writeFileSync(outPath, csv);

console.log(`Endpoint inventory written to ${outPath} (${rows.length} operations)\n`);
const printStats = (title, obj) => {
  console.log(title);
  for (const [k, v] of Object.entries(obj).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) console.log(`  ${String(v).padStart(4)}  ${k}`);
};
printStats('By disposition:', stats.byDisposition);
printStats('\nMapped operations by proposed service:', stats.byService);
printStats('\nMapped operations by StackQL verb:', stats.byVerb);
printStats('\nBy envelope shape:', stats.byEnvelope);
console.log(`\nBillable operations (gated in the smoke suite): ${stats.billable}`);
console.log(`Bulk-array operations (instance_ids in or out): ${stats.bulk}`);
console.log(`\nPagination (${paginated.length} of ${rows.length} operations; every other collection is returned complete):`);
for (const p of paginated) console.log(`  ${p}`);
if (deviations.length > 0) {
  console.log(`\nDeviations from the API conventions (${deviations.length}):`);
  for (const d of deviations) console.log(`  ${d}`);
} else {
  console.log('\nNo deviations from the API conventions.');
}
