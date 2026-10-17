#!/usr/bin/env node

// Integration tests: run the generated lambda provider (local file registry)
// against the mock Lambda Cloud API and assert row-level results for each
// operation archetype:
//   - the bearer token on every request (the mock 401s anything else)
//   - $.data array unwrapping (lists) and $.data object unwrapping (reads)
//   - the keyed-map instance type projection: one row per type with specs
//     flattened and the capacity regions as a JSON array, zero-capacity
//     types included; and the per-region projection (regional_capacity)
//   - the vw_instance_costs view: region and instance type flattened, price
//     in USD, hours since first_healthy, one wire read
//   - a launch INSERT sending array-valued fields and returning instance_ids
//   - insufficient capacity surfaced as the API's error code
//   - bulk restart / terminate EXEC carrying the @instance_ids array on the
//     wire and projecting one row per instance
//   - the instance update spelled as POST, carrying only the SET columns
//   - an SSH key lifecycle (supplied key, generated key, delete)
//   - filesystems: the hyphenated list path, create, delete returning
//     deleted_ids
//   - firewall: REPLACE of the inbound rule list, a ruleset lifecycle, the
//     global ruleset singleton
//   - token pagination at both depths (audit events, tickets) and query
//     parameter pass-through
//   - a support ticket and attachment round trip (mock only - the smoke
//     suite never opens tickets)
//   - API errors surfaced (401, 404, 400)
//
// Expectations for catalog data are derived from the captured fixtures
// (tests/fixtures/wire), so a re-capture never invalidates the suite.
//
// Requires a stackql binary: $STACKQL, ./stackql, or `stackql` on PATH.
//
// Usage: node tests/integration/run_integration_tests.mjs [--verbose]

import fs from 'fs';
import path from 'path';
import { startMockServer, EXPECTED_TOKEN } from './mock_lambda_server.mjs';
import { buildTestRegistry, registryArg, makeRunSql, findStackql, repoRoot } from './harness.mjs';

const verbose = process.argv.includes('--verbose');
const t0 = Date.now();

const results = [];
function check(name, cond, note = '') {
  results.push({ name, pass: !!cond, note });
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && note ? `  [${String(note).slice(0, 300)}]` : ''}`);
}

const { server, port, log, state } = await startMockServer();
const runSql = makeRunSql(registryArg(buildTestRegistry(port)), { verbose });
console.log(`mock Lambda Cloud API on 127.0.0.1:${port}, stackql: ${findStackql()}`);

const calls = (mark, method, p) => log.slice(mark).filter((e) => e.method === method && e.path === `/api/v1${p}`);
const note = (r) => r.err || JSON.stringify(r.rows);
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
// key-order-insensitive JSON comparison (the transform emits sorted keys)
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

// expectations from the captured catalog
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests', 'fixtures', 'wire', `${name}.json`), 'utf8')).data;
const typeMap = fixture('instance_types');
const typeNames = Object.keys(typeMap);
const withCapacity = typeNames.filter((n) => typeMap[n].regions_with_capacity_available.length > 0);
const withoutCapacity = typeNames.filter((n) => typeMap[n].regions_with_capacity_available.length === 0);
const capacityPairs = typeNames.reduce((n, k) => n + typeMap[k].regions_with_capacity_available.length, 0);
const regionCount = fixture('regions').length;
const imageCount = fixture('images').length;

try {
  check('fixture has instance types with and without capacity', withCapacity.length > 0 && withoutCapacity.length > 0, `${withCapacity.length} with, ${withoutCapacity.length} without`);
  const launchType = withCapacity[0];
  const launchRegion = typeMap[launchType].regions_with_capacity_available[0].name;
  const dryType = withoutCapacity[0];

  // --- meta sanity
  let r = await runSql('SHOW SERVICES IN lambda');
  check('show services (9)', r.rows && r.rows.length === 9, r.err || `got ${r.rows?.length}`);

  // --- bearer auth + $.data array unwrapping
  let mark = log.length;
  r = await runSql('SELECT id, name, status FROM lambda.instances.instances');
  check('instances list unwraps $.data (3 rows) on GET /api/v1/instances', r.rows && r.rows.length === 3 && r.rows.some((x) => x.name === 'training-a10') && calls(mark, 'GET', '/instances').length === 1, note(r));
  const first = calls(mark, 'GET', '/instances')[0];
  check('bearer token sent (Authorization: Bearer $LAMBDA_CLOUD_API_KEY)', first && first.authorization === `Bearer ${EXPECTED_TOKEN}`, JSON.stringify(first?.authorization));
  r = await runSql('SELECT id FROM lambda.instances.instances', { LAMBDA_CLOUD_API_KEY: 'wrong-key' });
  check('wrong key -> 401 surfaced with the API error code', r.err && /401/.test(r.err) && /global\/invalid-api-key/.test(r.err), r.err || 'no error');
  const authFailuresAfterNegativeTest = state.authFailures;

  // --- the vw_instance_costs view: nested objects flattened, price in USD
  mark = log.length;
  r = await runSql('SELECT id, name, status, region, instance_type, gpu_description, gpus, price_cents_per_hour, usd_per_hour, usd_per_day, first_healthy, hours_running, ssh_key_names FROM lambda.instances.vw_instance_costs');
  const a10 = r.rows?.find((x) => x.name === 'training-a10');
  const a10Cents = typeMap.gpu_1x_a10.instance_type.price_cents_per_hour;
  check('vw_instance_costs: one row per instance with region and instance type flattened (3 rows)', r.rows && r.rows.length === 3 && a10?.region === 'us-east-1' && a10?.instance_type === 'gpu_1x_a10' && a10?.gpu_description === typeMap.gpu_1x_a10.instance_type.gpu_description && a10?.gpus === typeMap.gpu_1x_a10.instance_type.specs.gpus, note(r));
  check('vw_instance_costs: price in cents, USD per hour and USD per day', a10?.price_cents_per_hour === a10Cents && a10?.usd_per_hour === a10Cents / 100 && a10?.usd_per_day === a10Cents * 24 / 100, note(r));
  check('vw_instance_costs: hours_running from first_healthy (seeded active instances)', r.rows && r.rows.every((x) => x.first_healthy && typeof x.hours_running === 'number' && x.hours_running > 0), note(r));
  check('vw_instance_costs issued one instances read', calls(mark, 'GET', '/instances').length === 1, JSON.stringify(log.slice(mark).map((e) => e.path)));
  r = await runSql('SELECT instance_type, COUNT(*) AS instances, SUM(usd_per_hour) AS usd_per_hour FROM lambda.instances.vw_instance_costs GROUP BY instance_type');
  check('vw_instance_costs aggregates: run rate by instance type', r.rows && r.rows.length >= 1 && r.rows.find((x) => x.instance_type === 'gpu_1x_a10')?.instances >= 1, note(r));

  // --- single-object read and nested objects
  mark = log.length;
  r = await runSql(`SELECT id, name, status, json_extract(instance_type, '$.name') AS instance_type, json_extract(instance_type, '$.price_cents_per_hour') AS cents, json_extract(region, '$.name') AS region, ssh_key_names FROM lambda.instances.instances WHERE id = '0000000000000000000000000000a001'`);
  check('instance get unwraps $.data as one row; nested objects addressed with json_extract', r.rows && r.rows.length === 1 && r.rows[0].instance_type === 'gpu_1x_a10' && r.rows[0].region === 'us-east-1' && r.rows[0].cents === typeMap.gpu_1x_a10.instance_type.price_cents_per_hour && parse(r.rows[0].ssh_key_names)[0] === 'laptop' && calls(mark, 'GET', '/instances/0000000000000000000000000000a001').length === 1, note(r));
  mark = log.length;
  r = await runSql(`SELECT id FROM lambda.instances.instances WHERE cluster_id = 'c-1'`);
  check('cluster_id passed through as a query parameter', r.rows && calls(mark, 'GET', '/instances')[0]?.query.cluster_id === 'c-1', note(r));
  r = await runSql(`SELECT id FROM lambda.instances.instances WHERE id = 'missing'`);
  check('unknown instance -> 404 surfaced with the API error code', r.err && /404/.test(r.err) && /object-does-not-exist/.test(r.err), r.err || JSON.stringify(r.rows));

  // --- the keyed-map instance type projection
  mark = log.length;
  r = await runSql('SELECT name, description, gpu_description, price_cents_per_hour, architecture, vcpus, memory_gib, storage_gib, gpus, regions_with_capacity_available FROM lambda.instance_types.instance_types');
  check(`instance types: one row per key of the map (${typeNames.length})`, r.rows && r.rows.length === typeNames.length && new Set(r.rows.map((x) => x.name)).size === typeNames.length && calls(mark, 'GET', '/instance-types').length === 1, r.err || `rows=${r.rows?.length}`);
  const typeRows = Object.fromEntries((r.rows || []).map((x) => [x.name, x]));
  check('instance types: every row matches the wire entry (price, specs flattened to columns)', typeNames.every((n) => {
    const w = typeMap[n].instance_type;
    const x = typeRows[n];
    return x && x.price_cents_per_hour === w.price_cents_per_hour && x.vcpus === w.specs.vcpus && x.memory_gib === w.specs.memory_gib
      && x.storage_gib === w.specs.storage_gib && x.gpus === w.specs.gpus && x.architecture === w.architecture && x.gpu_description === w.gpu_description;
  }), JSON.stringify(typeRows[typeNames[0]]));
  check('instance types: capacity regions are a JSON array column matching the wire', typeNames.every((n) => canon(parse(typeRows[n]?.regions_with_capacity_available ?? 'null')) === canon(typeMap[n].regions_with_capacity_available)), JSON.stringify(typeRows[launchType]));
  check(`instance types: zero-capacity types are rows with an empty array (${withoutCapacity.length})`, withoutCapacity.every((n) => parse(typeRows[n]?.regions_with_capacity_available ?? 'null')?.length === 0), JSON.stringify(typeRows[dryType]));
  r = await runSql(`SELECT name, price_cents_per_hour FROM lambda.instance_types.instance_types WHERE json_array_length(regions_with_capacity_available) > 0 ORDER BY price_cents_per_hour`);
  const expectedOrder = [...withCapacity].sort((a, b) => typeMap[a].instance_type.price_cents_per_hour - typeMap[b].instance_type.price_cents_per_hour).map((n) => typeMap[n].instance_type.price_cents_per_hour);
  check('GPU market query: types with capacity sorted by price', r.rows && r.rows.length === withCapacity.length && JSON.stringify(r.rows.map((x) => x.price_cents_per_hour)) === JSON.stringify(expectedOrder), note(r));
  r = await runSql(`SELECT t.name, json_extract(c.value, '$.name') AS region FROM lambda.instance_types.instance_types t, json_each(t.regions_with_capacity_available) c`);
  check(`capacity regions expanded with json_each (${capacityPairs} rows)`, r.rows && r.rows.length === capacityPairs, r.err || `rows=${r.rows?.length}`);

  mark = log.length;
  r = await runSql('SELECT region_name, region_description, name, gpu_description, gpus, vcpus, memory_gib, price_cents_per_hour FROM lambda.instance_types.regional_capacity');
  check(`regional capacity: one row per type and region with capacity (${capacityPairs}), from the same GET /instance-types`, r.rows && r.rows.length === capacityPairs && calls(mark, 'GET', '/instance-types').length === 1, r.err || `rows=${r.rows?.length}`);
  check('regional capacity: rows match the wire and exclude zero-capacity types', r.rows && r.rows.every((x) => typeMap[x.name]?.regions_with_capacity_available.some((g) => g.name === x.region_name && g.description === x.region_description) && x.price_cents_per_hour === typeMap[x.name].instance_type.price_cents_per_hour) && !r.rows.some((x) => withoutCapacity.includes(x.name)), note(r));
  r = await runSql(`SELECT region_name, COUNT(*) AS types, MIN(price_cents_per_hour) AS cheapest FROM lambda.instance_types.regional_capacity GROUP BY region_name`);
  check('regional capacity aggregates by region', r.rows && r.rows.length === new Set(withCapacity.flatMap((n) => typeMap[n].regions_with_capacity_available.map((g) => g.name))).size && r.rows.every((x) => x.types >= 1 && x.cheapest > 0), note(r));

  // --- catalog lists
  r = await runSql('SELECT name, description FROM lambda.regions.regions');
  check(`regions list (${regionCount})`, r.rows && r.rows.length === regionCount && r.rows.every((x) => x.name && x.description), r.err || `rows=${r.rows?.length}`);
  r = await runSql(`SELECT id, name, family, version, architecture, json_extract(region, '$.name') AS region FROM lambda.images.images`);
  check(`images list (${imageCount}) with the nested region`, r.rows && r.rows.length === imageCount && r.rows.every((x) => x.id && x.family && x.region), r.err || `rows=${r.rows?.length}`);
  r = await runSql(`SELECT i.name, a.event_time AS launched_at, ROUND((julianday('2026-09-28T00:00:00Z') - julianday(a.event_time)) * 24, 1) AS hours_running, json_extract(i.instance_type, '$.price_cents_per_hour') / 100.0 AS usd_per_hour FROM lambda.instances.instances i INNER JOIN lambda.audit.audit_events a ON json_extract(a.additional_details, '$.instance_lrn') = 'lrn:compute:instance:' || i.id WHERE a.resource_type = 'cloud.instance' AND a.action = 'launched'`);
  check('forgot-to-terminate report by age: instances joined to their launch audit event', r.rows && r.rows.length === 3 && r.rows.find((x) => x.name === 'big-8x')?.hours_running === 1380 && r.rows.find((x) => x.name === 'training-a10')?.hours_running === 183, note(r));
  r = await runSql(`SELECT i.name, json_extract(i.instance_type, '$.name') AS instance_type, t.price_cents_per_hour, t.gpus FROM lambda.instances.instances i INNER JOIN lambda.instance_types.instance_types t ON json_extract(i.instance_type, '$.name') = t.name`);
  check('instance inventory joined to instance types (hourly cost per instance)', r.rows && r.rows.length === 3 && r.rows.every((x) => x.price_cents_per_hour === typeMap[x.instance_type].instance_type.price_cents_per_hour), note(r));

  // --- SSH key lifecycle
  mark = log.length;
  r = await runSql(`INSERT INTO lambda.ssh_keys.ssh_keys (name, public_key) SELECT 'stackql-it-key', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample stackql-it' RETURNING id, name, public_key`);
  const keyCall = calls(mark, 'POST', '/ssh-keys')[0];
  check('ssh key INSERT ... RETURNING projects the key (objectKey $.data on the write)', r.rows && r.rows.length === 1 && r.rows[0].name === 'stackql-it-key' && /^[0-9a-f]{32}$/.test(String(r.rows[0].id)) && keyCall?.body.public_key.startsWith('ssh-ed25519') && keyCall?.contentType === 'application/json', note(r));
  const keyId = r.rows?.[0]?.id;
  r = await runSql(`SELECT id, name, public_key FROM lambda.ssh_keys.ssh_keys WHERE name = 'stackql-it-key'`);
  check('ssh key read back from the list', r.rows && r.rows.length === 1 && r.rows[0].id === keyId, note(r));
  r = await runSql(`INSERT INTO lambda.ssh_keys.ssh_keys (name, public_key) SELECT 'stackql-it-key', 'ssh-ed25519 AAAA dup'`);
  check('duplicate key name -> 400 surfaced', r.err && /400/.test(r.err), r.err || 'no error');
  mark = log.length;
  r = await runSql(`INSERT INTO lambda.ssh_keys.ssh_keys (name) SELECT 'stackql-it-generated' RETURNING id, name, private_key`);
  check('ssh key INSERT without public_key returns the generated private_key once', r.rows && r.rows.length === 1 && String(r.rows[0].private_key).includes('PRIVATE KEY') && !('public_key' in (calls(mark, 'POST', '/ssh-keys')[0]?.body || {})), r.err || JSON.stringify(Object.keys(r.rows?.[0] || {})));
  const generatedId = r.rows?.[0]?.id;
  mark = log.length;
  r = await runSql(`DELETE FROM lambda.ssh_keys.ssh_keys WHERE id = '${keyId}'`);
  check('ssh key DELETE', !r.err && calls(mark, 'DELETE', `/ssh-keys/${keyId}`).length === 1, r.err);
  r = await runSql(`DELETE FROM lambda.ssh_keys.ssh_keys WHERE id = '${generatedId}'`);
  r = await runSql(`SELECT name FROM lambda.ssh_keys.ssh_keys`);
  check('ssh keys are back to the seeded set', r.rows && r.rows.length === 3 && !r.rows.some((x) => String(x.name).startsWith('stackql-it')), note(r));

  // --- launch INSERT (array-first response) and capacity contention
  mark = log.length;
  r = await runSql(`INSERT INTO lambda.instances.instances (region_name, instance_type_name, ssh_key_names, name, tags) SELECT '${launchRegion}', '${launchType}', '["laptop"]', 'stackql-it-1', '[{"key": "managed-by", "value": "stackql-it"}]' RETURNING instance_ids`);
  const launch = calls(mark, 'POST', '/instance-operations/launch')[0];
  check('launch INSERT sends typed arrays (ssh_key_names, tags) in a JSON body', launch && launch.contentType === 'application/json' && Array.isArray(launch.body.ssh_key_names) && launch.body.ssh_key_names[0] === 'laptop' && launch.body.tags[0].value === 'stackql-it' && launch.body.instance_type_name === launchType, JSON.stringify(launch?.body));
  const launchedIds = r.rows?.[0] ? parse(r.rows[0].instance_ids) : null;
  check('launch INSERT ... RETURNING instance_ids returns the id array', Array.isArray(launchedIds) && launchedIds.length === 1 && /^[0-9a-f]{32}$/.test(launchedIds[0]), note(r));
  const launchedId = launchedIds?.[0];
  r = await runSql(`SELECT id, name, status FROM lambda.instances.instances WHERE id = '${launchedId}'`);
  check('launched instance starts as booting', r.rows && r.rows[0]?.status === 'booting' && r.rows[0]?.name === 'stackql-it-1', note(r));
  r = await runSql(`SELECT id, status, ip FROM lambda.instances.instances WHERE id = '${launchedId}'`);
  check('launched instance reaches active on a later poll', r.rows && r.rows[0]?.status === 'active' && r.rows[0]?.ip, note(r));
  mark = log.length;
  r = await runSql(`INSERT INTO lambda.instances.instances (region_name, instance_type_name, ssh_key_names) SELECT '${launchRegion}', '${dryType}', '["laptop"]'`);
  check('launch of a type with no capacity -> insufficient-capacity surfaced', r.err && /insufficient-capacity/.test(r.err) && calls(mark, 'POST', '/instance-operations/launch').length === 1, r.err || 'no error');

  // --- instance update (spelled POST on the wire)
  mark = log.length;
  r = await runSql(`UPDATE lambda.instances.instances SET name = 'stackql-it-1-renamed' WHERE id = '${launchedId}' RETURNING id, name`);
  const upd = calls(mark, 'POST', `/instances/${launchedId}`)[0];
  check('instance UPDATE is a POST carrying only the SET columns', r.rows && r.rows[0]?.name === 'stackql-it-1-renamed' && upd && JSON.stringify(Object.keys(upd.body)) === '["name"]', r.err || JSON.stringify(upd?.body));

  // --- bulk restart / terminate EXEC
  mark = log.length;
  r = await runSql(`EXEC /*+ SHOWRESULTS */ lambda.instances.instances.restart @instance_ids='["${launchedId}"]'`);
  const restart = calls(mark, 'POST', '/instance-operations/restart')[0];
  check('EXEC restart carries the @instance_ids array on the wire and projects the instance row', r.rows && r.rows.length === 1 && r.rows[0].id === launchedId && Array.isArray(restart?.body.instance_ids) && restart.body.instance_ids[0] === launchedId, r.err || JSON.stringify(restart?.body));
  mark = log.length;
  r = await runSql(`EXEC /*+ SHOWRESULTS */ lambda.instances.instances.terminate @instance_ids='["${launchedId}", "0000000000000000000000000000a003"]'`);
  const term = calls(mark, 'POST', '/instance-operations/terminate')[0];
  check('EXEC terminate is bulk: two ids in one instance_ids array, one request', term && JSON.stringify(term.body) === JSON.stringify({ instance_ids: [launchedId, '0000000000000000000000000000a003'] }) && calls(mark, 'POST', '/instance-operations/terminate').length === 1, r.err || JSON.stringify(term?.body));
  check('EXEC terminate projects one row per terminated instance', r.rows && r.rows.length === 2 && r.rows.every((x) => x.status === 'terminating') && new Set(r.rows.map((x) => x.id)).size === 2, note(r));
  r = await runSql(`SELECT json_extract(l.additional_details, '$.instance_type') AS instance_type, ROUND((julianday(t.event_time) - julianday(l.event_time)) * 1440, 1) AS minutes FROM lambda.audit.audit_events l INNER JOIN lambda.audit.audit_events t ON json_extract(t.additional_details, '$.instance_lrn') = json_extract(l.additional_details, '$.instance_lrn') WHERE l.resource_type = 'cloud.instance' AND t.resource_type = 'cloud.instance' AND l.action = 'launched' AND t.action = 'terminated'`);
  check('instance runtime ledger: launched and terminated audit events paired by instance LRN', r.rows && r.rows.length === 2 && r.rows.every((x) => x.minutes >= 0) && r.rows.some((x) => x.instance_type === launchType), note(r));
  r = await runSql('SELECT id FROM lambda.instances.instances');
  check('terminated instances are gone from the inventory', r.rows && r.rows.length === 2 && !r.rows.some((x) => x.id === launchedId), note(r));
  r = await runSql(`EXEC lambda.instances.instances.terminate @instance_ids='["missing"]'`);
  check('terminate of an unknown id -> 404 surfaced', r.err && /404/.test(r.err), r.err || 'no error');
  r = await runSql(`EXEC lambda.instances.instances.terminate`);
  check('terminate without @instance_ids is refused before any request', r.err && /instance_ids/.test(r.err), r.err || 'no error');

  // --- filesystems
  mark = log.length;
  r = await runSql(`SELECT id, name, mount_point, is_in_use, bytes_used, json_extract(region, '$.name') AS region FROM lambda.filesystems.filesystems`);
  check('filesystems list reads the canonical path GET /filesystems (not the deprecated /file-systems)', r.rows && r.rows.length === 2 && calls(mark, 'GET', '/filesystems').length === 1 && calls(mark, 'GET', '/file-systems').length === 0 && r.rows.some((x) => x.name === 'datasets' && x.region === 'us-east-1'), note(r));
  // booleans are stored as 0 / 1: `= false` matches nothing, `= 0` does
  r = await runSql(`SELECT name FROM lambda.filesystems.filesystems WHERE is_in_use = 0`);
  check('unmounted filesystems (paying for storage nothing uses; boolean compared as 0)', r.rows && r.rows.length === 1 && r.rows[0].name === 'scratch', note(r));
  mark = log.length;
  r = await runSql(`INSERT INTO lambda.filesystems.filesystems (name, region) SELECT 'stackql-it-fs', 'us-east-1' RETURNING id, name, mount_point`);
  check('filesystem INSERT posts to /filesystems and returns the entity', r.rows && r.rows.length === 1 && r.rows[0].name === 'stackql-it-fs' && calls(mark, 'POST', '/filesystems')[0]?.body.region === 'us-east-1', note(r));
  const fsId = r.rows?.[0]?.id;
  mark = log.length;
  r = await runSql(`DELETE FROM lambda.filesystems.filesystems WHERE id = '${fsId}' RETURNING deleted_ids`);
  check('filesystem DELETE ... RETURNING deleted_ids', r.rows && r.rows.length === 1 && parse(r.rows[0].deleted_ids)[0] === fsId && calls(mark, 'DELETE', `/filesystems/${fsId}`).length === 1, note(r));

  // --- firewall
  r = await runSql('SELECT protocol, port_range, source_network, description FROM lambda.firewall.firewall_rules');
  check('firewall rules list (the captured defaults)', r.rows && r.rows.length === fixture('firewall_rules').length && r.rows.some((x) => x.protocol === 'tcp' && JSON.stringify(parse(x.port_range)) === '[22,22]'), note(r));
  mark = log.length;
  r = await runSql(`REPLACE lambda.firewall.firewall_rules SET data = '[{"protocol": "tcp", "port_range": [22, 22], "source_network": "8.8.8.0/24", "description": "ssh from the office"}]' RETURNING protocol, source_network`);
  const put = calls(mark, 'PUT', '/firewall-rules')[0];
  check('firewall rules REPLACE is a PUT carrying the whole list under data', put && Array.isArray(put.body.data) && put.body.data.length === 1 && put.body.data[0].port_range[0] === 22 && r.rows && r.rows.length === 1 && r.rows[0].source_network === '8.8.8.0/24', r.err || JSON.stringify(put?.body));
  r = await runSql('SELECT protocol, source_network FROM lambda.firewall.firewall_rules');
  check('the rule list is exactly what was sent (rules left out are gone)', r.rows && r.rows.length === 1 && r.rows[0].source_network === '8.8.8.0/24', note(r));
  r = await runSql(`REPLACE lambda.firewall.firewall_rules SET data = '[{"protocol": "tcp", "port_range": [22, 22], "source_network": "10.0.0.0/8", "description": "private"}]'`);
  check('a non-public source network -> 400 surfaced, the rule list untouched', r.err && /400/.test(r.err) && /public IPv4/.test(r.err) && state.firewallRules.length === 1, r.err || 'no error');
  r = await runSql(`SELECT description FROM lambda.firewall.firewall_rules WHERE source_network = '0.0.0.0/0'`);
  check('rules open to the world: none after the replace', r.rows && r.rows.length === 0, note(r));

  mark = log.length;
  r = await runSql(`INSERT INTO lambda.firewall.firewall_rulesets (name, region, rules) SELECT 'stackql-it-rs', 'us-east-1', '[{"protocol": "tcp", "port_range": [443, 443], "source_network": "0.0.0.0/0", "description": "https"}]' RETURNING id, name, json_extract(region, '$.name') AS region`);
  check('firewall ruleset INSERT with a rules array', r.rows && r.rows.length === 1 && r.rows[0].region === 'us-east-1' && calls(mark, 'POST', '/firewall-rulesets')[0]?.body.rules[0].port_range[1] === 443, note(r));
  const rsId = r.rows?.[0]?.id;
  mark = log.length;
  r = await runSql(`UPDATE lambda.firewall.firewall_rulesets SET name = 'stackql-it-rs-renamed' WHERE id = '${rsId}' RETURNING id, name, rules`);
  const patch = calls(mark, 'PATCH', `/firewall-rulesets/${rsId}`)[0];
  check('firewall ruleset UPDATE is a partial PATCH (rules untouched)', r.rows && r.rows[0]?.name === 'stackql-it-rs-renamed' && parse(r.rows[0].rules).length === 1 && patch && JSON.stringify(Object.keys(patch.body)) === '["name"]', r.err || JSON.stringify(patch?.body));
  r = await runSql(`SELECT id, name, instance_ids FROM lambda.firewall.firewall_rulesets WHERE id = '${rsId}'`);
  check('firewall ruleset get by id', r.rows && r.rows.length === 1 && r.rows[0].name === 'stackql-it-rs-renamed', note(r));
  r = await runSql('SELECT id, name FROM lambda.firewall.firewall_rulesets');
  check('firewall rulesets list', r.rows && r.rows.length === 1 && r.rows[0].id === rsId, note(r));
  r = await runSql(`DELETE FROM lambda.firewall.firewall_rulesets WHERE id = '${rsId}'`);
  check('firewall ruleset DELETE', !r.err, r.err);
  mark = log.length;
  r = await runSql('SELECT id, name, rules FROM lambda.firewall.global_firewall_ruleset');
  check('global firewall ruleset is a singleton read (GET /firewall-rulesets/global)', r.rows && r.rows.length === 1 && r.rows[0].id === 'global' && calls(mark, 'GET', '/firewall-rulesets/global').length === 1, note(r));
  mark = log.length;
  r = await runSql(`UPDATE lambda.firewall.global_firewall_ruleset SET rules = '[{"protocol": "icmp", "source_network": "0.0.0.0/0", "description": "ping"}]' RETURNING id, rules`);
  check('global firewall ruleset UPDATE (PATCH, rules array)', r.rows && parse(r.rows[0]?.rules)?.[0]?.protocol === 'icmp' && calls(mark, 'PATCH', '/firewall-rulesets/global')[0]?.body.rules.length === 1, note(r));

  // --- token pagination
  mark = log.length;
  r = await runSql('SELECT event_id, action, resource_name, event_time FROM lambda.audit.audit_events');
  let pages = calls(mark, 'GET', '/audit-events');
  // 250 generated events plus the launch / terminate events written above
  const eventCount = state.auditEvents.length;
  check(`audit events: every page traversed (${eventCount} rows, unique ids)`, r.rows && eventCount > 250 && r.rows.length === eventCount && new Set(r.rows.map((x) => x.event_id)).size === eventCount, r.err || `rows=${r.rows?.length}`);
  check('audit events: page_token from $.page_token is sent back as a query parameter; traversal stops on null', pages.length === 3 && pages[0].query.page_token === undefined && pages.slice(1).every((p) => typeof p.query.page_token === 'string' && p.query.page_token.length > 0), JSON.stringify(pages.map((p) => p.query)));
  mark = log.length;
  r = await runSql(`SELECT event_id FROM lambda.audit.audit_events WHERE resource_type = 'cloud.ssh_key' AND start = '2026-09-01T00:00:00Z' AND "end" = '2026-09-01T02:00:00Z'`);
  const auditCall = calls(mark, 'GET', '/audit-events')[0];
  check('audit events: resource_type / start / end passed through as query parameters', r.rows && r.rows.length === 24 && auditCall?.query.resource_type === 'cloud.ssh_key' && auditCall?.query.start === '2026-09-01T00:00:00Z' && auditCall?.query.end === '2026-09-01T02:00:00Z', `${r.err || r.rows?.length} ${JSON.stringify(auditCall?.query)}`);
  r = await runSql(`SELECT event_id FROM lambda.audit.audit_events WHERE resource_type = 'ssh_key'`);
  check('audit events: a resource_type without the service prefix -> 400 surfaced', r.err && /400/.test(r.err) && /Invalid resource type/.test(r.err), r.err || 'no error');
  mark = log.length;
  r = await runSql('SELECT id, subject, status FROM lambda.support.tickets');
  pages = calls(mark, 'GET', '/tickets');
  check('tickets: rows unwrapped from $.data.tickets across pages (60 rows, token at $.data.page_token)', r.rows && r.rows.length === 60 && new Set(r.rows.map((x) => x.id)).size === 60 && pages.length === 3 && pages.slice(1).every((p) => p.query.page_token), `${r.err || r.rows?.length} ${JSON.stringify(pages.map((p) => p.query))}`);
  mark = log.length;
  r = await runSql(`SELECT id, status FROM lambda.support.tickets WHERE status = 'open'`);
  check('tickets: status filter passed through', r.rows && r.rows.length === 20 && r.rows.every((x) => x.status === 'open') && calls(mark, 'GET', '/tickets')[0]?.query.status === 'open', `${r.err || r.rows?.length}`);

  // --- support ticket and attachment round trip
  mark = log.length;
  r = await runSql(`INSERT INTO lambda.support.tickets (subject, description, type, severity) SELECT 'stackql-it ticket', 'integration test', 'service_request', 'sev_3' RETURNING id, status, type`);
  check('ticket INSERT ... RETURNING', r.rows && r.rows.length === 1 && r.rows[0].status === 'open' && calls(mark, 'POST', '/tickets')[0]?.body.severity === 'sev_3', note(r));
  const ticketId = r.rows?.[0]?.id;
  mark = log.length;
  r = await runSql(`UPDATE lambda.support.tickets SET status = 'solved', comment = '{"body": "resolved"}' WHERE ticket_id = '${ticketId}'`);
  const tpatch = calls(mark, 'PATCH', `/tickets/${ticketId}`)[0];
  check('ticket UPDATE (PATCH, 202 Accepted) sends the nested comment object', !r.err && tpatch?.status === 202 && tpatch.body.status === 'solved' && tpatch.body.comment?.body === 'resolved', r.err || JSON.stringify(tpatch?.body));
  r = await runSql(`SELECT id, subject, status, comments FROM lambda.support.tickets WHERE ticket_id = '${ticketId}'`);
  check('ticket get by ticket_id reflects the update', r.rows && r.rows.length === 1 && r.rows[0].status === 'solved' && parse(r.rows[0].comments).length === 1, note(r));
  mark = log.length;
  r = await runSql(`INSERT INTO lambda.support.ticket_attachments (ticket_id, filename, content_type, size_bytes) SELECT '${ticketId}', 'nvidia-smi.txt', 'text/plain', 2048 RETURNING attachment_id, upload_url, upload_method`);
  check('attachment INSERT sends size_bytes as a number and returns the upload URL', r.rows && r.rows.length === 1 && r.rows[0].upload_method === 'PUT' && calls(mark, 'POST', `/tickets/${ticketId}/attachments`)[0]?.body.size_bytes === 2048, note(r));
  const attId = r.rows?.[0]?.attachment_id;
  r = await runSql(`EXEC /*+ SHOWRESULTS */ lambda.support.ticket_attachments.complete @ticket_id='${ticketId}', @attachment_id='${attId}'`);
  check('EXEC ticket_attachments.complete', r.rows && r.rows.length === 1 && parse(JSON.stringify(r.rows[0])) && /uploaded/.test(JSON.stringify(r.rows[0])), note(r));
  r = await runSql(`SELECT id, filename, upload_status FROM lambda.support.ticket_attachments WHERE ticket_id = '${ticketId}'`);
  check('attachments list unwraps $.data.attachments', r.rows && r.rows.length === 1 && r.rows[0].id === attId && r.rows[0].upload_status === 'uploaded', note(r));
  r = await runSql(`SELECT download_url, expires_in FROM lambda.support.ticket_attachment_download_urls WHERE ticket_id = '${ticketId}' AND attachment_id = '${attId}'`);
  check('attachment download URL read', r.rows && r.rows.length === 1 && String(r.rows[0].download_url).startsWith('https://') && r.rows[0].expires_in > 0, note(r));
  r = await runSql(`DELETE FROM lambda.support.ticket_attachments WHERE ticket_id = '${ticketId}' AND attachment_id = '${attId}'`);
  check('attachment DELETE', !r.err, r.err);

  // --- the token was on every request
  const unauthenticated = log.filter((e) => e.authorization !== `Bearer ${EXPECTED_TOKEN}`);
  check(`bearer token on every request (${log.length} requests; the one deliberate wrong-key request aside)`, unauthenticated.length === 1 && state.authFailures === authFailuresAfterNegativeTest && authFailuresAfterNegativeTest === 1, `${unauthenticated.length} unauthenticated, authFailures=${state.authFailures}`);
} catch (e) {
  check('harness error', false, e.stack || String(e));
} finally {
  server.close();
}

const failed = results.filter((x) => !x.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (failed.length) {
  console.log('Failures:');
  for (const f of failed) console.log(`  ${f.name}  [${String(f.note).slice(0, 300)}]`);
  process.exit(1);
}
