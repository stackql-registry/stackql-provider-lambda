#!/usr/bin/env node

// Re-applies the fixes the generator cannot express to the generated
// provider (provider-dev/openapi/src/lambda/v00.00.00000). Runs after every
// `generate`, is idempotent, validates everything first and fails without
// writing on any violation.
//
// Steps:
//   1. Instance type pivot - GET /instance-types returns a map keyed by
//      instance type name ({"data": {"gpu_1x_a10": {instance_type: {...},
//      regions_with_capacity_available: [...]}}}). A keyed map has no
//      columns (DESCRIBE returns nothing and SELECT fails), so two response
//      transforms project it, both generated from the InstanceType,
//      InstanceTypeSpecs and Region schemas of the service document:
//        instance_types.list       one row per instance type - the type's
//                                  properties, its specs flattened to
//                                  columns (vcpus, memory_gib, storage_gib,
//                                  gpus), and regions_with_capacity_available
//                                  as a JSON array column. Types with no
//                                  capacity are rows with an empty array.
//        regional_capacity.list    one row per instance type and region
//                                  that has capacity right now (the same
//                                  columns, region_name and
//                                  region_description in place of the
//                                  array). Types with no capacity have no
//                                  rows here.
//      regional_capacity is a second method on the same operation, so it has
//      no row in all_services.csv (which is keyed by operation); it is
//      declared here and asserted by tests/offline_validation.mjs.
//   2. Bulk-array bindings - restart and terminate take an instance_ids
//      array and return instance arrays. The response objectKey is set to
//      the array ($.data.restarted_instances / $.data.terminated_instances)
//      so EXEC /*+ SHOWRESULTS */ projects one row per instance, and each
//      method description states the wire shape.
//   3. Row projection for writes - INSERT / UPDATE / REPLACE / DELETE
//      responses that carry an entity get objectKey $.data, so RETURNING
//      addresses the entity's properties (RETURNING instance_ids on a
//      launch, RETURNING deleted_ids on a filesystem delete). The generator
//      only emits objectKey for GET operations.
//   4. Pagination - the three token-paginated lists carry their config at
//      service level: audit ($.page_token), support ($.data.page_token) and,
//      since the 2026-10 spec, instances ($.page_token, page_size default
//      50). Every other collection is returned complete.
//   5. Service titles and descriptions (provider.yaml and each service
//      document) from provider-dev/config/service_names.json, and a sorted
//      providerServices map (generate emits the services in readdir order,
//      which differs between Windows and Linux and tripped the CI drift
//      check).
//   6. Invariants - every service keeps the literal server, every SELECT
//      method has an objectKey, every method with a request body uses the
//      naive request body translation, and no other service carries a
//      pagination config.
//
// Usage: node provider-dev/scripts/post_process.mjs [--provider-dir <dir>]

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';
import { SERVER_URL } from './lib/spec_helpers.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const dirIdx = args.indexOf('--provider-dir');
const providerDir = dirIdx !== -1
  ? path.resolve(args[dirIdx + 1])
  : path.join(repoRoot, 'provider-dev', 'openapi', 'src', 'lambda', 'v00.00.00000');
const servicesDir = path.join(providerDir, 'services');
const providerPath = path.join(providerDir, 'provider.yaml');
const serviceNames = JSON.parse(fs.readFileSync(path.join(repoRoot, 'provider-dev', 'config', 'service_names.json'), 'utf8'));

const TRANSFORM_TYPE = 'golang_template_json_v0.3.0';
const PAGINATION = {
  audit: { requestToken: { key: 'page_token', location: 'query' }, responseToken: { key: '$.page_token', location: 'body' } },
  instances: { requestToken: { key: 'page_token', location: 'query' }, responseToken: { key: '$.page_token', location: 'body' } },
  support: { requestToken: { key: 'page_token', location: 'query' }, responseToken: { key: '$.data.page_token', location: 'body' } }
};
// EXEC methods whose response data is a single array of entities
const BULK_EXEC = {
  'instances.restart': { objectKey: '$.data.restarted_instances', note: 'Bulk operation: takes an `instance_ids` array (one or more instance IDs) and returns the restarted instances, one row per instance.' },
  'instances.terminate': { objectKey: '$.data.terminated_instances', note: 'Bulk operation: takes an `instance_ids` array (one or more instance IDs) and returns the terminated instances, one row per instance.' }
};
const LAUNCH_NOTE = 'Returns an `instance_ids` array. The API launches one instance per request; launch requests are limited to one per 12 seconds.';
const CAPACITY_NOTE = 'Capacity is point-in-time: the regions reported are those with capacity at the moment of the request, and they change continuously.';

if (!fs.existsSync(servicesDir)) {
  console.error(`Error: ${servicesDir} not found - run make generate first`);
  process.exit(1);
}

const decodeRef = (ref) => {
  const m = String(ref).match(/^#\/paths\/(.+)\/([a-z]+)$/);
  return m ? { pathKey: m[1].replace(/~1/g, '/').replace(/~0/g, '~'), verb: m[2] } : null;
};
const clone = (v) => JSON.parse(JSON.stringify(v));
const errors = [];

// ---------------------------------------------------------------------------
// Step 1: the instance type pivot
// ---------------------------------------------------------------------------

function resolveLocal(doc, schema, depth = 0) {
  if (!schema || depth > 12) return schema;
  if (schema.$ref) {
    const node = schema.$ref.replace(/^#\//, '').split('/').reduce((n, p) => n?.[p], doc);
    return resolveLocal(doc, node, depth + 1);
  }
  return schema;
}

// column definition without docs-only or 3.1 leftovers
function column(doc, prop, description) {
  const r = clone(resolveLocal(doc, prop) || {});
  delete r.title;
  const out = { ...r };
  const desc = description || prop.description || r.description;
  if (desc) out.description = desc;
  return out;
}

function buildInstanceTypePivot(doc, fail) {
  const schemas = doc.components?.schemas || {};
  const item = schemas.InstanceTypesItem;
  const type = schemas.InstanceType;
  const specs = schemas.InstanceTypeSpecs;
  const region = schemas.Region;
  if (!item?.properties?.instance_type || !item?.properties?.regions_with_capacity_available) {
    fail('InstanceTypesItem no longer has instance_type and regions_with_capacity_available');
    return null;
  }
  if (!type?.properties?.specs || !specs?.properties || !region?.properties?.name) {
    fail('InstanceType / InstanceTypeSpecs / Region schemas are not in the expected shape');
    return null;
  }
  const extraItemKeys = Object.keys(item.properties).filter((k) => !['instance_type', 'regions_with_capacity_available'].includes(k));
  if (extraItemKeys.length > 0) {
    fail(`InstanceTypesItem has properties the pivot does not project: ${extraItemKeys.join(', ')}`);
    return null;
  }

  const typeCols = Object.keys(type.properties).filter((k) => k !== 'specs');
  const specCols = Object.keys(specs.properties);
  const clash = specCols.filter((k) => typeCols.includes(k));
  if (clash.length > 0) {
    fail(`specs properties clash with instance type properties when flattened: ${clash.join(', ')}`);
    return null;
  }
  if (!typeCols.includes('name')) {
    fail('InstanceType has no name property');
    return null;
  }

  // shared column fragments: {"col": <json>, ...} for the type and its specs
  const typeFields = typeCols.map((c) => `${JSON.stringify(c)}:{{ toJson (index $t ${JSON.stringify(c)}) }}`);
  const specFields = specCols.map((c) => `${JSON.stringify(c)}:{{ toJson (index $s ${JSON.stringify(c)}) }}`);
  const head = '{{- $sep := separator "," -}}{{- range $key, $item := index . "data" -}}{{- $t := index $item "instance_type" -}}{{- $s := index $t "specs" -}}';

  const perType = `{"data":[${head}{{ call $sep }}{${[...typeFields, ...specFields, '"regions_with_capacity_available":{{ toJson (index $item "regions_with_capacity_available") }}'].join(',')}}{{- end -}}]}`;
  const perRegion = `{"data":[${head}{{- range $r := index $item "regions_with_capacity_available" -}}{{ call $sep }}{${['"region_name":{{ toJson (index $r "name") }}', '"region_description":{{ toJson (index $r "description") }}', ...typeFields, ...specFields].join(',')}}{{- end -}}{{- end -}}]}`;

  const typeProps = {};
  for (const c of typeCols) typeProps[c] = column(doc, type.properties[c]);
  for (const c of specCols) typeProps[c] = column(doc, specs.properties[c]);

  const rowSchema = (properties, description) => ({
    type: 'object',
    required: ['data'],
    properties: { data: { type: 'array', items: { type: 'object', description, properties } } }
  });

  return {
    schemas: {
      InstanceTypeRows: rowSchema({
        ...typeProps,
        regions_with_capacity_available: {
          type: 'array',
          description: `The regions in which this instance type has capacity (name, description). Empty when there is none. ${CAPACITY_NOTE}`,
          items: { $ref: '#/components/schemas/Region' }
        }
      }, 'An instance type with its specifications, price and the regions that have capacity.'),
      RegionalCapacityRows: rowSchema({
        region_name: column(doc, region.properties.name, 'The code of a region in which the instance type has capacity.'),
        region_description: column(doc, region.properties.description, 'The location represented by the region code.'),
        ...typeProps
      }, 'An instance type and one region in which it has capacity.')
    },
    perType,
    perRegion
  };
}

function applyInstanceTypePivot(doc, fail, stats) {
  const resources = doc.components['x-stackQL-resources'];
  const list = resources.instance_types?.methods?.list;
  if (!list) {
    fail('instance_types.list not found');
    return;
  }
  const pivot = buildInstanceTypePivot(doc, fail);
  if (!pivot) return;
  Object.assign(doc.components.schemas, pivot.schemas);

  const response = (schemaName, body) => ({
    mediaType: 'application/json',
    openAPIDocKey: list.response.openAPIDocKey,
    overrideMediaType: 'application/json',
    objectKey: '$.data',
    schema_override: { $ref: `#/components/schemas/${schemaName}` },
    transform: { type: TRANSFORM_TYPE, body }
  });
  list.response = response('InstanceTypeRows', pivot.perType);

  resources.regional_capacity = {
    id: 'lambda.instance_types.regional_capacity',
    name: 'regional_capacity',
    title: 'Regional Capacity',
    methods: {
      list: { operation: clone(list.operation), response: response('RegionalCapacityRows', pivot.perRegion) }
    },
    sqlVerbs: {
      select: [{ $ref: '#/components/x-stackQL-resources/regional_capacity/methods/list' }],
      insert: [],
      update: [],
      delete: [],
      replace: []
    }
  };

  const target = decodeRef(list.operation.$ref);
  const op = doc.paths?.[target.pathKey]?.[target.verb];
  if (op && !String(op.description || '').includes(CAPACITY_NOTE)) {
    op.description = `${op.description || ''}\n\n${CAPACITY_NOTE}`.trim();
  }
  stats.pivots += 2;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const outputs = [];
const totals = { methods: 0, pivots: 0, bulkKeys: 0, writeKeys: 0, pagination: 0 };
const serviceMeta = serviceNames.services || {};

for (const file of fs.readdirSync(servicesDir).filter((f) => f.endsWith('.yaml')).sort()) {
  const service = file.replace(/\.yaml$/, '');
  const filePath = path.join(servicesDir, file);
  const doc = yaml.load(fs.readFileSync(filePath, 'utf8'));
  const fail = (msg) => errors.push(`${file}: ${msg}`);
  const stats = { pivots: 0, bulkKeys: 0, writeKeys: 0, pagination: 0 };

  if (doc.servers?.length !== 1 || doc.servers[0].url !== SERVER_URL) {
    fail(`expected the single literal server ${SERVER_URL}, found ${JSON.stringify(doc.servers)}`);
  }

  // step 5: titles and descriptions
  const meta = serviceMeta[service];
  if (!meta?.title || !meta?.description) fail(`no title / description for service ${service} in service_names.json`);
  else doc.info = { ...doc.info, title: meta.title, description: meta.description };

  // step 4: pagination
  if (PAGINATION[service]) {
    doc['x-stackQL-config'] = { ...(doc['x-stackQL-config'] || {}), pagination: clone(PAGINATION[service]) };
    stats.pagination++;
  } else if (doc['x-stackQL-config']?.pagination) {
    fail('unexpected service-level pagination config');
  }

  const resources = doc.components?.['x-stackQL-resources'] || {};
  if (service === 'instance_types') applyInstanceTypePivot(doc, fail, stats);

  let sawPageToken = false;
  for (const [resourceName, resource] of Object.entries(resources)) {
    const refsOf = (verb) => new Set((resource.sqlVerbs?.[verb] || []).map((r) => r.$ref));
    const selectRefs = refsOf('select');
    const writeRefs = new Set([...refsOf('insert'), ...refsOf('update'), ...refsOf('replace'), ...refsOf('delete')]);
    const sqlRefs = new Set(Object.values(resource.sqlVerbs || {}).flat().map((r) => r.$ref));
    for (const [methodName, method] of Object.entries(resource.methods || {})) {
      totals.methods++;
      const label = `${resourceName}.${methodName}`;
      const ref = `#/components/x-stackQL-resources/${resourceName}/methods/${methodName}`;
      const target = decodeRef(method.operation?.$ref || '');
      const op = target && doc.paths?.[target.pathKey]?.[target.verb];
      if (!op) {
        fail(`${label}: operation ${method.operation?.$ref} not found`);
        continue;
      }
      const response = op.responses?.[method.response?.openAPIDocKey];
      if (!response) {
        fail(`${label}: response ${method.response?.openAPIDocKey} not found`);
        continue;
      }
      const dataSchema = resolveLocal(doc, resolveLocal(doc, response.content?.['application/json']?.schema)?.properties?.data);
      const dataKeys = Object.keys(dataSchema?.properties || {});
      const isExec = !sqlRefs.has(ref);
      const isSelect = selectRefs.has(ref);

      // step 2: bulk-array bindings
      const bulk = BULK_EXEC[`${resourceName}.${methodName}`];
      if (bulk) {
        const key = bulk.objectKey.split('.').pop();
        if (!isExec) fail(`${label}: expected an EXEC method`);
        else if (!dataKeys.includes(key)) fail(`${label}: response data no longer carries ${key}`);
        else if (!op.requestBody?.content?.['application/json']?.schema) fail(`${label}: no request body`);
        else {
          if (method.response.objectKey !== bulk.objectKey) stats.bulkKeys++;
          method.response.objectKey = bulk.objectKey;
          if (!String(op.description || '').includes(bulk.note)) op.description = `${op.description || ''}\n\n${bulk.note}`.trim();
        }
      }
      if (resourceName === 'instances' && methodName === 'launch') {
        if (!dataKeys.includes('instance_ids')) fail(`${label}: response data no longer carries instance_ids`);
        else if (!String(op.description || '').includes(LAUNCH_NOTE)) op.description = `${op.description || ''}\n\n${LAUNCH_NOTE}`.trim();
      }

      // step 3: row projection for writes that return an entity
      if (writeRefs.has(ref) && (dataKeys.length > 0 || dataSchema?.type === 'array')) {
        if (method.response.objectKey !== '$.data') stats.writeKeys++;
        method.response.objectKey = '$.data';
      }

      // step 6: invariants
      if (isSelect && !method.response.objectKey) fail(`${label}: SELECT method without an objectKey`);
      if (op.requestBody && method.config?.requestBodyTranslate?.algorithm !== 'naive') {
        fail(`${label}: request body without requestBodyTranslate naive`);
      }
      if (isSelect && (op.parameters || []).some((p) => p.in === 'query' && p.name === 'page_token')) {
        sawPageToken = true;
        if (!PAGINATION[service]) fail(`${label}: page_token parameter on a service without a pagination config`);
      }
    }
  }
  if (PAGINATION[service] && !sawPageToken) fail('pagination configured but no SELECT method takes page_token');

  for (const key of Object.keys(stats)) totals[key] += stats[key];
  outputs.push({ file, filePath, doc, stats });
}

// provider.yaml: service titles and descriptions
const provider = yaml.load(fs.readFileSync(providerPath, 'utf8'));
for (const [service, entry] of Object.entries(provider.providerServices || {})) {
  const meta = serviceMeta[service];
  if (!meta) {
    errors.push(`provider.yaml: no title / description for service ${service} in service_names.json`);
    continue;
  }
  entry.title = meta.title;
  entry.description = meta.description;
}
for (const service of Object.keys(serviceMeta)) {
  if (!provider.providerServices?.[service]) errors.push(`service_names.json describes ${service}, which was not generated`);
}
// Platform-independent order: sort the providerServices map by key.
provider.providerServices = Object.fromEntries(
  Object.entries(provider.providerServices || {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
);

if (errors.length > 0) {
  console.error(`FAILED with ${errors.length} error(s), nothing written:`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}

const dump = (doc) => yaml.dump(doc, { lineWidth: -1, noRefs: true, sortKeys: false });
const summary = (s) => `${s.pivots} pivot transform(s), ${s.bulkKeys} bulk objectKey(s) set, ${s.writeKeys} write objectKey(s) set, ${s.pagination} pagination config(s)`;
for (const { file, filePath, doc, stats } of outputs) {
  fs.writeFileSync(filePath, dump(doc));
  console.log(`${file}: ${summary(stats)}`);
}
fs.writeFileSync(providerPath, dump(provider));
console.log(`Post-process complete: ${outputs.length} service(s), ${totals.methods} methods checked, ${summary(totals)}`);
