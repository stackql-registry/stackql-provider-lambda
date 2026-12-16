// Shared helpers for the Lambda Cloud spec scripts (clean_specs.mjs,
// build_inventory.mjs, map_operations.mjs, bin/split.mjs): service
// resolution, response envelope classification, bulk-array and pagination
// detection, and the resource / method / verb derivation. Single-sourced so
// the inventory and the authoritative mapping can never disagree.
//
// The Lambda Cloud API is small and mostly regular (paths shown after the
// /api/v1 prefix moved into the server URL):
//   GET    /<r>                       list, envelope {data: [...]}
//   POST   /<r>                       create, envelope {data: {...}}
//   GET    /<r>/{id}                  get, envelope {data: {...}}
//   PATCH  /<r>/{id}                  partial update
//   DELETE /<r>/{id}                  delete
// with these irregular shapes, each handled by a named rule below:
//   GET  /instance-types              {data: {<name>: {...}, ...}} - a map
//                                     keyed by instance type name
//   POST /instance-operations/<op>    launch / restart / terminate, array
//                                     first (instance_ids in or out)
//   POST /instances/{id}              partial update spelled as POST
//   PUT  /firewall-rules              full replacement of the rule list
//   GET  /file-systems                the list path is hyphenated, the
//                                     create / delete paths are /filesystems
//   GET  /tickets, .../attachments    {data: {<key>: [...], page_token}}

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pluralize from 'pluralize';

export const HTTP_VERBS = ['get', 'post', 'put', 'patch', 'delete'];

// The spec source: served unauthenticated under the API base, unversioned,
// so the pin in provider-dev/config/spec_pin.json is the record of what was
// built (bin/fetch-spec.sh reads these three constants).
export const SPEC_NAME = 'lambda-cloud-api';
export const SPEC_URL = 'https://cloud.lambda.ai/api/v1/openapi.json';
export const SPEC_FILE = 'lambda-cloud-api.json';
export const PATH_PREFIX = '/api/v1';
export const CANONICAL_HOST = 'https://cloud.lambda.ai';
export const SERVER_URL = `${CANONICAL_HOST}${PATH_PREFIX}`;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const serviceNamesPath = path.join(repoRoot, 'provider-dev', 'config', 'service_names.json');

export const snake = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[-. ]/g, '_').toLowerCase();

export function pathParams(pathKey) {
  return (pathKey.match(/\{[^}]+\}/g) || []).map((s) => s.slice(1, -1));
}

export const normalizePath = (pathKey) => pathKey.replace(/\{[^}]+\}/g, '{}');

// Resolves local $refs against the containing spec document
export function makeResolver(spec) {
  return function resolve(schema, depth = 0) {
    if (!schema || depth > 12) return schema;
    if (schema.$ref) {
      const parts = schema.$ref.replace(/^#\//, '').split('/');
      let node = spec;
      for (const p of parts) node = node?.[p];
      return resolve(node, depth + 1);
    }
    return schema;
  };
}

// Service resolution from the ordered path rules in service_names.json (the
// vendor's tags cannot carry the split: instance types are tagged
// "Instances"). Every operation path must match a rule; a miss is an error
// the caller must surface (fail without writing).
export function makeServiceResolver() {
  const config = JSON.parse(fs.readFileSync(serviceNamesPath, 'utf8'));
  const rules = config.rules.map((r) => ({ re: new RegExp(r.pathRegex), service: r.service }));
  return function resolveService(pathKey) {
    for (const rule of rules) {
      if (rule.re.test(pathKey)) return rule.service;
    }
    return null;
  };
}

export function success2xx(op) {
  const codes = Object.keys(op.responses || {}).filter((c) => /^2\d\d$/.test(c)).sort();
  for (const code of codes) {
    const content = op.responses[code].content || {};
    const json = content['application/json'];
    if (json?.schema) return { code, schema: json.schema, mediaTypes: Object.keys(content) };
    if (Object.keys(content).length > 0) return { code, schema: null, mediaTypes: Object.keys(content) };
  }
  return { code: codes[0] || null, schema: null, mediaTypes: [] };
}

const isArraySchema = (s) => !!s && (s.type === 'array' || (s.items && !s.properties));

// Response envelope styles. Every success response wraps its payload under
// `data`; the styles differ in what `data` holds:
//   data-array          {data: [...]}                       collection reads
//   data-keyed-map      {data: {<name>: {...}, ...}}        instance types
//   data-wrapped-array  {data: {<key>: [...], page_token}}  tickets, attachments
//   data-object         {data: {...}}                       single reads, writes
//   data-empty          {data: {}}                          deletes, async updates
//   unexpected          anything else - fails the inventory
// `key` doubles as stackql_object_key on the reads.
export function classifyEnvelope(op, resolve, verb = 'get') {
  const { schema, mediaTypes } = success2xx(op);
  if (!schema) return { envelope: mediaTypes.length > 0 ? 'non-json' : 'none', key: '', isList: false };
  const s = resolve(schema);
  const props = (s && s.properties) || {};
  if (!('data' in props)) return { envelope: 'unexpected', key: '', isList: false };
  const data = resolve(props.data);
  const pageTokenAt = 'page_token' in props ? '$.page_token' : '';

  if (isArraySchema(data)) return { envelope: 'data-array', key: '$.data', isList: true, pageTokenAt };
  const dataProps = (data && data.properties) || {};
  const dataKeys = Object.keys(dataProps);
  if (dataKeys.length === 0) {
    // a union of object variants (the SSH key create returns the key with
    // or without a generated private_key) is still a single object
    if (data && (data.anyOf || data.oneOf || data.allOf)) {
      return { envelope: 'data-object', key: '$.data', isList: false, pageTokenAt, arrayKeys: [] };
    }
    if (data && data.additionalProperties && typeof data.additionalProperties === 'object') {
      return { envelope: 'data-keyed-map', key: '$.data', isList: true, pageTokenAt };
    }
    return { envelope: 'data-empty', key: '', isList: false, pageTokenAt };
  }
  // a GET whose data object is one array plus paging companions is a list
  const arrayKeys = dataKeys.filter((k) => isArraySchema(resolve(dataProps[k])));
  const companions = dataKeys.filter((k) => !arrayKeys.includes(k));
  if (verb === 'get' && arrayKeys.length === 1 && companions.every((k) => k === 'page_token')) {
    return {
      envelope: 'data-wrapped-array',
      key: `$.data.${arrayKeys[0]}`,
      isList: true,
      pageTokenAt: companions.includes('page_token') ? '$.data.page_token' : pageTokenAt
    };
  }
  return { envelope: 'data-object', key: '$.data', isList: false, pageTokenAt, arrayKeys };
}

// Bulk-array wire shapes: `in` when the request body carries an instance id
// array, `out` when the response data carries id or instance arrays.
export function bulkArray(op, resolve) {
  const flags = [];
  const body = resolve(op.requestBody?.content?.['application/json']?.schema);
  if (body?.properties?.instance_ids && isArraySchema(resolve(body.properties.instance_ids))) flags.push('instance_ids:in');
  const { schema } = success2xx(op);
  // out: the response data is nothing but the array (an entity that merely
  // has an instance_ids attribute, like a firewall ruleset, does not count)
  const data = resolve(resolve(schema)?.properties?.data);
  const dataProps = Object.entries(data?.properties || {});
  if (dataProps.length === 1) {
    const [name, prop] = dataProps[0];
    if (/(^|_)(ids|instances)$/.test(name) && isArraySchema(resolve(prop))) flags.push(`${name}:out`);
  }
  return flags;
}

// Token pagination: a page_token query parameter paired with a page_token
// in the response. Anything else that looks like paging is reported by the
// inventory as a finding, not configured.
const PAGING_PARAM_NAMES = ['page_token', 'page', 'per_page', 'limit', 'offset', 'cursor', 'next_token'];
export function pagination(op, pathItem, resolve, verb = 'get') {
  const params = [...(pathItem?.parameters || []), ...(op.parameters || [])]
    .map((p) => resolve(p))
    .filter((p) => p && p.in === 'query')
    .map((p) => p.name)
    .filter((n) => PAGING_PARAM_NAMES.includes(n));
  const { pageTokenAt } = classifyEnvelope(op, resolve, verb);
  return { params, responseToken: pageTokenAt || '' };
}

// Operations that start or extend billing. Everything here is gated in the
// smoke suite (tests/smoke_test.py).
const BILLABLE = [
  { verb: 'post', re: /^\/instance-operations\/launch$/, reason: 'instance_hours' },
  { verb: 'post', re: /^\/filesystems$/, reason: 'filesystem_storage' }
];
export function billable(pathKey, verb) {
  return BILLABLE.find((b) => b.verb === verb && b.re.test(pathKey))?.reason || '';
}

// ---------------------------------------------------------------------------
// Resource and method derivation
// ---------------------------------------------------------------------------

// POST on these trailing static segments is an operation on the parent
// resource, not a create. `sqlVerb` is the mapped StackQL verb.
//   launch     INSERT - creates instances and returns their ids
//   restart,
//   terminate  EXEC   - take an instance_ids array (bulk-capable)
//   complete   EXEC   - marks an attachment upload complete
export const ACTION_SEGMENTS = {
  launch: { sqlVerb: 'insert' },
  restart: { sqlVerb: 'exec' },
  terminate: { sqlVerb: 'exec' },
  complete: { sqlVerb: 'exec' }
};

// Explicit resource names where the mechanical derivation is wrong, matched
// on the normalized path (path parameters collapsed to {}). First match
// wins; add rules here, never edit the CSV.
export const RESOURCE_RULES = [
  // the list path is spelled /file-systems, create and delete /filesystems
  { re: /^\/file-systems$/, resource: 'filesystems' },
  // launch / restart / terminate are lifecycle operations on instances
  { re: /^\/instance-operations\/[a-z_-]+$/, resource: 'instances' },
  // a singleton: exactly one global ruleset per account. It cannot share
  // firewall_rulesets (its read takes no parameters, like the list)
  { re: /^\/firewall-rulesets\/global$/, resource: 'global_firewall_ruleset' },
  // returns {download_url, expires_in}, not the attachment
  { re: /^\/tickets\/\{\}\/attachments\/\{\}\/download$/, resource: 'ticket_attachment_download_urls' }
];

// Mechanical name: the static segments in snake_case, a parent singularized
// when a child collection follows its id (/tickets/{id}/attachments ->
// ticket_attachments); a trailing action segment names a method on the
// parent chain instead of a resource.
export function deriveResource(pathKey, verb) {
  const norm = normalizePath(pathKey);
  const rule = RESOURCE_RULES.find((r) => r.re.test(norm));
  const segs = pathKey.split('/').filter(Boolean);
  const isParam = (s) => s.startsWith('{');
  const lastSeg = segs[segs.length - 1];
  const action = verb === 'post' && !isParam(lastSeg) && ACTION_SEGMENTS[lastSeg] ? lastSeg : '';
  const chain = [];
  const body = action ? segs.slice(0, -1) : segs;
  for (let i = 0; i < body.length; i++) {
    if (isParam(body[i])) {
      if (i + 1 < body.length && !isParam(body[i + 1]) && chain.length > 0) {
        chain[chain.length - 1] = pluralize.singular(chain[chain.length - 1]);
      }
      continue;
    }
    chain.push(snake(body[i]));
  }
  return { resource: rule ? rule.resource : chain.join('_'), action, endsOnParam: isParam(lastSeg) };
}

// Skip rules for operations that stay visible in the CSV artifacts but are
// not mapped to StackQL methods. Every operation in the API is exposed
// except documented duplicates and the out-of-scope services below.
//   GET /file-systems - deprecated upstream (2026-10 spec) in favour of
//   GET /filesystems, the spelling every other filesystem operation uses;
//   the two return identical responses, so the deprecated path would only
//   produce a duplicate filesystems.list.
//   iam - the identity, access and workspace operations the 2026-12 spec
//   added (account, current identity, identities, API keys, groups, roles,
//   workspaces, their memberships and role assignments: 42 operations).
//   They are outside the provider's documented scope (AGENTS.md) until a
//   reviewed change maps them (NOTES.md finding 20). The service_names.json
//   rule routes them to `iam` so the inventory and the split stay complete;
//   generate leaves iam.yaml out (provider-dev/config/skip_files.json).
export const OUT_OF_SCOPE_SERVICES = {
  iam: 'identity and access surface added upstream 2026-12 - out of scope pending review (NOTES.md finding 20)'
};
let resolveSkipService;
export function skipReason(pathKey, verb) {
  if (verb === 'get' && pathKey === '/file-systems') return 'deprecated alias of GET /filesystems';
  resolveSkipService ??= makeServiceResolver();
  return OUT_OF_SCOPE_SERVICES[resolveSkipService(pathKey)] || '';
}

// Maps one operation to { resource, method, sqlVerb, objectKey } or
// { skip: reason }.
//   GET list shapes               -> SELECT  <resource>.list
//   GET single                    -> SELECT  <resource>.get
//   POST collection               -> INSERT  <resource>.create
//   POST .../launch               -> INSERT  instances.launch
//   POST .../restart, terminate,
//        .../complete             -> EXEC    <resource>.<action>
//   POST /<r>/{id}                -> UPDATE  <resource>.update (the instance
//                                    update is spelled POST; the body is
//                                    partial - every property optional)
//   PATCH                         -> UPDATE  <resource>.update (partial)
//   PUT                           -> REPLACE <resource>.replace (the only PUT,
//                                    firewall rules, overwrites the full list;
//                                    mapping it to UPDATE would read as a
//                                    partial edit - the keycloak finding)
//   DELETE                        -> DELETE  <resource>.delete
export function mapOperation(pathKey, verb, op, resolve) {
  const skip = skipReason(pathKey, verb);
  if (skip) return { skip };
  const { resource, action, endsOnParam } = deriveResource(pathKey, verb);
  const { key, isList } = classifyEnvelope(op, resolve, verb);

  if (verb === 'get') {
    return { resource, method: isList ? 'list' : 'get', sqlVerb: 'select', objectKey: key };
  }
  if (verb === 'post') {
    if (action) return { resource, method: snake(action), sqlVerb: ACTION_SEGMENTS[action].sqlVerb, objectKey: '' };
    if (endsOnParam) return { resource, method: 'update', sqlVerb: 'update', objectKey: '' };
    return { resource, method: 'create', sqlVerb: 'insert', objectKey: '' };
  }
  if (verb === 'patch') return { resource, method: 'update', sqlVerb: 'update', objectKey: '' };
  if (verb === 'put') return { resource, method: 'replace', sqlVerb: 'replace', objectKey: '' };
  if (verb === 'delete') return { resource, method: 'delete', sqlVerb: 'delete', objectKey: '' };
  return { skip: `unhandled verb ${verb}` };
}
