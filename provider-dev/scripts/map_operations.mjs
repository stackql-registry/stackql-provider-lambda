#!/usr/bin/env node

// Populates stackql_resource_name, stackql_method_name, stackql_verb and
// stackql_object_key in provider-dev/config/all_services.csv from the split
// service specs in provider-dev/source. Deterministic and re-runnable on
// spec refreshes. Manual mapping decisions are applied as rules in
// lib/spec_helpers.mjs, never as hand-edits to the CSV.
//
// all_services.csv is the durable, checked-in record of every operation
// mapping. Rows that already carry a mapping are LOCKED: they are kept
// verbatim so an operation can never silently move to a different resource
// or method between provider versions. Only rows without a resource (new
// upstream operations appended by `analyze`) are mapped by rule. Pass
// --remap to re-derive every row from the rules (a deliberate, reviewed
// breaking change; check_mappings.mjs reports exactly what moved).
//
// Mapping conventions (see CLAUDE.md and lib/spec_helpers.mjs):
//   GET collection ($.data array)  -> SELECT  <resource>.list, objectKey $.data
//   GET single                     -> SELECT  <resource>.get, objectKey $.data
//   GET instance types (keyed map) -> SELECT  instance_types.list, objectKey
//                                     $.data (the map is pivoted to one row
//                                     per type by a response transform added
//                                     in post_process.mjs)
//   GET tickets / attachments      -> SELECT  <resource>.list, objectKey
//                                     $.data.<key> (the array sits one level
//                                     down, beside page_token)
//   POST create                    -> INSERT  <resource>.create
//   POST .../launch                -> INSERT  instances.launch (returns an
//                                     instance_ids array)
//   POST .../restart, terminate    -> EXEC    instances.<action> (take an
//                                     instance_ids array - bulk-capable)
//   POST /instances/{id}, PATCH    -> UPDATE  <resource>.update (partial)
//   PUT /firewall-rules            -> REPLACE firewall_rules.replace (full
//                                     replacement of the rule list)
//   DELETE                         -> DELETE  <resource>.delete
//
// Validates before writing: no duplicate rows, every operation in the split
// specs has a CSV row, every row is mapped or skipped with a reason,
// (resource, method) unique per service, and unique required-parameter
// signatures (path params plus required query params) per (resource,
// sqlVerb). Fails without writing on violations.
//
// Rows whose operation no longer exists upstream are kept (so a returning
// operation regains the same mapping) and reported; --prune drops them.
// --report prints what the rules derive for every operation, beside the
// checked-in mapping, and writes nothing (for designing rules).
//
// Usage: npm run map-operations [-- --remap] [-- --prune] [-- --report] [-- --out other.csv]

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';
import {
  HTTP_VERBS, pathParams, makeResolver, mapOperation
} from './lib/spec_helpers.mjs';
import { parseCsv, csvField } from './lib/csv.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sourceDir = path.join(repoRoot, 'provider-dev', 'source');
const csvPath = path.join(repoRoot, 'provider-dev', 'config', 'all_services.csv');

const args = process.argv.slice(2);
const remap = args.includes('--remap');
const prune = args.includes('--prune');
const report = args.includes('--report');

// ---------------------------------------------------------------------------
// Index every operation in the split service specs
// ---------------------------------------------------------------------------

const ops = new Map(); // `${filename}::${path}::${verb}` -> { op, pathItem, resolve }
const specFiles = fs.readdirSync(sourceDir).filter((f) => f.endsWith('.yaml')).sort();
if (specFiles.length === 0) {
  console.error(`Error: no service specs in ${sourceDir} - run make split first`);
  process.exit(1);
}
for (const filename of specFiles) {
  const spec = yaml.load(fs.readFileSync(path.join(sourceDir, filename), 'utf8'));
  const resolve = makeResolver(spec);
  for (const [pathKey, pathItem] of Object.entries(spec.paths || {})) {
    for (const verb of HTTP_VERBS) {
      if (!pathItem[verb]) continue;
      ops.set(`${filename}::${pathKey}::${verb}`, { op: pathItem[verb], pathItem, resolve });
    }
  }
}

// ---------------------------------------------------------------------------
// CSV read/transform (RFC 4180, preserves column order)
// ---------------------------------------------------------------------------

let rows = parseCsv(fs.readFileSync(csvPath, 'utf8'));
const header = rows[0];
const col = Object.fromEntries(header.map((h, i) => [h, i]));
for (const required of ['filename', 'path', 'verb', 'operationId', 'stackql_resource_name', 'stackql_method_name', 'stackql_verb', 'stackql_object_key']) {
  if (!(required in col)) {
    console.error(`Missing expected CSV column: ${required}`);
    process.exit(1);
  }
}

const errors = [];
const reportRows = [];
const seenKeys = new Set();
const stale = [];
const pinned = [];
const stats = { select: 0, insert: 0, update: 0, replace: 0, delete: 0, exec: 0, skipped: 0 };
const counts = { locked: 0, mapped: 0 };
const skipsByReason = {};
const rowKey = (row) => `${row[col.filename]}::${row[col.path]}::${row[col.verb]}`;
const isLocked = (row) => row[col.stackql_resource_name] === 'skip_this_resource'
  || (row[col.stackql_resource_name] && row[col.stackql_method_name] && row[col.stackql_verb]);

for (const row of rows.slice(1)) {
  const key = rowKey(row);
  if (seenKeys.has(key)) {
    errors.push(`duplicate CSV row for ${key}`);
    continue;
  }
  seenKeys.add(key);
  const entry = ops.get(key);
  if (!entry) {
    stale.push(row);
    continue;
  }
  const m = mapOperation(row[col.path], row[col.verb], entry.op, entry.resolve);
  if (report) {
    const service = row[col.filename].replace(/\.yaml$/, '');
    const current = !row[col.stackql_resource_name] ? '(unmapped)'
      : row[col.stackql_resource_name] === 'skip_this_resource' ? 'skip_this_resource'
        : `${row[col.stackql_resource_name]}.${row[col.stackql_method_name]} (${row[col.stackql_verb]})`;
    const derived = m.skip ? `skip: ${m.skip}` : `${m.resource}.${m.method} (${m.sqlVerb})${m.objectKey ? ` objectKey ${m.objectKey}` : ''}`;
    reportRows.push({ key: `${row[col.verb].toUpperCase()} ${row[col.path]}`, service, current, derived, same: current === derived.replace(/ objectKey .*$/, '') || (m.skip && current === 'skip_this_resource') });
  }

  if (isLocked(row) && !remap) {
    counts.locked++;
    const current = row[col.stackql_resource_name] === 'skip_this_resource'
      ? 'skip_this_resource'
      : `${row[col.stackql_resource_name]}.${row[col.stackql_method_name]} (${row[col.stackql_verb]})`;
    const derived = m.skip ? 'skip_this_resource' : `${m.resource}.${m.method} (${m.sqlVerb})`;
    if (current !== derived) pinned.push(`${key}: locked as ${current}, rules now derive ${derived}`);
    if (row[col.stackql_resource_name] === 'skip_this_resource') stats.skipped++;
    else stats[row[col.stackql_verb]]++;
    continue;
  }

  counts.mapped++;
  if (m.skip) {
    stats.skipped++;
    skipsByReason[m.skip] = (skipsByReason[m.skip] || 0) + 1;
    // Only the resource column marks the skip. The method, verb and object
    // key keep the analyzer's draft values so provider-utils analyze sees a
    // complete mapping and does not append the row again on the next run
    // (generate-provider ignores skip_this_resource rows regardless).
    row[col.stackql_resource_name] = 'skip_this_resource';
    continue;
  }
  row[col.stackql_resource_name] = m.resource;
  row[col.stackql_method_name] = m.method;
  row[col.stackql_verb] = m.sqlVerb;
  row[col.stackql_object_key] = m.objectKey;
  stats[m.sqlVerb]++;
}

// every spec operation must have a CSV row (else generate-provider misses it)
for (const key of ops.keys()) {
  if (!seenKeys.has(key)) errors.push(`in spec but not in CSV (run make mappings): ${key}`);
}

if (prune && stale.length > 0) {
  const staleSet = new Set(stale);
  rows = rows.filter((r) => !staleSet.has(r));
}

// ---------------------------------------------------------------------------
// Consistency checks (live rows only)
// ---------------------------------------------------------------------------

const methodSeen = new Map();
const sigSeen = new Map();
for (const row of rows.slice(1)) {
  const resource = row[col.stackql_resource_name];
  if (!resource || resource === 'skip_this_resource') continue;
  const entry = ops.get(rowKey(row));
  if (!entry) continue;
  const service = row[col.filename].replace(/\.yaml$/, '');
  const methodKey = `${service}.${resource}.${row[col.stackql_method_name]}`;
  if (methodSeen.has(methodKey)) {
    errors.push(`duplicate method ${methodKey} (${methodSeen.get(methodKey)} and ${row[col.path]}:${row[col.verb]})`);
  }
  methodSeen.set(methodKey, `${row[col.path]}:${row[col.verb]}`);

  const sqlVerb = row[col.stackql_verb];
  if (!(sqlVerb in stats)) {
    errors.push(`${methodKey}: unknown stackql_verb "${sqlVerb}"`);
    continue;
  }
  if (sqlVerb === 'exec') continue;
  // signature = required inputs: path params plus required query params
  const requiredQuery = [...(entry.pathItem?.parameters || []), ...(entry.op.parameters || [])]
    .map((p) => entry.resolve(p))
    .filter((p) => p && p.in === 'query' && p.required)
    .map((p) => p.name);
  const sig = [...pathParams(row[col.path]), ...requiredQuery].sort().join(',');
  const sigKey = `${service}.${resource}.${sqlVerb}::${sig}`;
  if (sigSeen.has(sigKey)) {
    errors.push(`signature clash on ${service}.${resource} ${sqlVerb} [${sig}] (${sigSeen.get(sigKey)} and ${row[col.stackql_method_name]})`);
  }
  sigSeen.set(sigKey, row[col.stackql_method_name]);
}

if (report) {
  console.log(`Derived mappings for ${reportRows.length} operation(s) (nothing written):`);
  const w = Math.max(...reportRows.map((r) => r.key.length));
  for (const r of reportRows.sort((a, b) => a.service.localeCompare(b.service) || a.key.localeCompare(b.key))) {
    console.log(`  ${r.service.padEnd(16)} ${r.key.padEnd(w)}  -> ${r.derived}${r.same ? '' : `   [checked in: ${r.current}]`}`);
  }
  if (errors.length > 0) {
    console.log(`
${errors.length} validation error(s):`);
    for (const e of errors) console.log(`  ${e}`);
  }
  process.exit(0);
}

if (errors.length > 0) {
  console.error(`FAILED with ${errors.length} error(s), nothing written:`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}

// stable order (service file, path, verb) so refreshes produce minimal diffs
const body = rows.slice(1).sort((a, b) => (
  a[col.filename].localeCompare(b[col.filename])
  || a[col.path].localeCompare(b[col.path])
  || HTTP_VERBS.indexOf(a[col.verb]) - HTTP_VERBS.indexOf(b[col.verb])
));

const outArgIdx = args.indexOf('--out');
const outPath = outArgIdx !== -1 ? path.resolve(args[outArgIdx + 1]) : csvPath;
const out = [header, ...body].map((r) => r.map(csvField).join(',')).join('\n') + '\n';
fs.writeFileSync(outPath, out);

// summary
const resourcesByService = new Map();
for (const row of body) {
  const resource = row[col.stackql_resource_name];
  if (!resource || resource === 'skip_this_resource') continue;
  const service = row[col.filename].replace(/\.yaml$/, '');
  if (!resourcesByService.has(service)) resourcesByService.set(service, new Set());
  resourcesByService.get(service).add(resource);
}
console.log(`Rows: ${counts.locked} locked (kept verbatim), ${counts.mapped} mapped by rule${remap ? ' (--remap)' : ''}`);
console.log(`Verbs: select ${stats.select}, insert ${stats.insert}, update ${stats.update}, replace ${stats.replace}, delete ${stats.delete}, exec ${stats.exec}; skipped ${stats.skipped}${stats.skipped ? ` (${Object.entries(skipsByReason).map(([k, v]) => `${k}: ${v}`).join(', ')})` : ''}`);
console.log('Resources per service:');
for (const [service, resources] of [...resourcesByService.entries()].sort()) {
  console.log(`  ${service}: ${resources.size} (${[...resources].sort().join(', ')})`);
}
if (pinned.length > 0) {
  console.log(`\nLocked rows that differ from the current rules (${pinned.length}, kept as checked in):`);
  for (const p of pinned) console.log(`  ${p}`);
}
if (stale.length > 0) {
  console.log(`\nRows whose operation is no longer in the upstream spec (${stale.length}, ${prune ? 'pruned' : 'kept - pass --prune to drop'}):`);
  for (const row of stale) console.log(`  ${rowKey(row)} -> ${row[col.stackql_resource_name]}.${row[col.stackql_method_name]}`);
}
