#!/usr/bin/env node

// Quick offline validation of the generated provider against the local file
// registry - no network, no server. Runs SHOW SERVICES / SHOW RESOURCES /
// SHOW METHODS and DESCRIBE EXTENDED over representative resources and
// asserts expected counts and mappings. The expected surface is read from
// the durable mapping record (provider-dev/config/all_services.csv), so this
// also proves the generated provider matches the checked-in mappings.
// Exit 1 on any failure.
//
// Usage: node tests/offline_validation.mjs
// Binary resolution: $STACKQL, ./stackql(.exe), then PATH.

import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseCsv } from '../provider-dev/scripts/lib/csv.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const regPath = path.join(repoRoot, 'provider-dev', 'openapi').replace(/\\/g, '/');
const registry = JSON.stringify({ url: `file://${regPath}`, localDocRoot: regPath, verifyConfig: { nopVerify: true } });

// Resources declared outside the CSV: regional_capacity (post_process.mjs, a
// second projection of an operation the CSV already maps) and the
// vw_instance_costs view (views/instances/views.yaml, no operation of its
// own - its methods are not counted below)
const DERIVED = {
  instance_types: { regional_capacity: [{ method: 'list', verb: 'SELECT' }] },
  instances: { vw_instance_costs: [] }
};
const isView = (resource) => resource.startsWith('vw_');

function findBinary() {
  if (process.env.STACKQL && fs.existsSync(process.env.STACKQL)) return process.env.STACKQL;
  for (const name of ['stackql', 'stackql.exe']) {
    const local = path.join(repoRoot, name);
    if (fs.existsSync(local)) return local;
  }
  return 'stackql'; // PATH
}
const bin = findBinary();

function runSql(sql) {
  return new Promise((resolve) => {
    // no credentials are needed for the meta routes; a placeholder keeps the
    // bearer auth config satisfied
    const env = { ...process.env, LAMBDA_CLOUD_API_KEY: process.env.LAMBDA_CLOUD_API_KEY || 'offline-validation' };
    const child = spawn(bin, [`--registry=${registry}`, 'exec', sql, '--output', 'json'], { cwd: repoRoot, env });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => {
      let rows = [];
      try { rows = JSON.parse(stdout) ?? []; } catch { rows = []; }
      resolve({ code, rows, stdout, stderr });
    });
    child.on('error', (err) => resolve({ code: -1, rows: [], stdout: '', stderr: String(err) }));
  });
}

const results = [];
function check(name, cond, note = '') {
  results.push({ name, pass: !!cond, note });
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  [${String(note).slice(0, 240)}]`}`);
}

// expected surface, from the durable mapping record
const csv = parseCsv(fs.readFileSync(path.join(repoRoot, 'provider-dev', 'config', 'all_services.csv'), 'utf8'));
const col = Object.fromEntries(csv[0].map((h, i) => [h, i]));
const expected = new Map(); // service -> resource -> [{ method, verb }]
for (const row of csv.slice(1)) {
  const resource = row[col.stackql_resource_name];
  if (!resource || resource === 'skip_this_resource') continue;
  const service = row[col.filename].replace(/\.yaml$/, '');
  if (!expected.has(service)) expected.set(service, new Map());
  if (!expected.get(service).has(resource)) expected.get(service).set(resource, []);
  expected.get(service).get(resource).push({ method: row[col.stackql_method_name], verb: row[col.stackql_verb].toUpperCase() });
}
for (const [service, resources] of Object.entries(DERIVED)) {
  for (const [resource, methods] of Object.entries(resources)) expected.get(service)?.set(resource, methods);
}
const services = [...expected.keys()].sort();
const resourceTotal = [...expected.values()].reduce((n, m) => n + m.size, 0);
const methodTotal = [...expected.values()].reduce((n, m) => n + [...m.values()].reduce((k, l) => k + l.length, 0), 0);

console.log(`stackql: ${bin}`);
let r = await runSql('SHOW SERVICES IN lambda');
check(`SHOW SERVICES (${services.length})`, r.rows.length === services.length && services.every((s) => r.rows.some((x) => x.name === s)), r.stderr || JSON.stringify(r.rows.map((x) => x.name)));
check('9 services', services.length === 9, String(services.length));
check('services carry their titles', r.rows.some((x) => x.name === 'instance_types' && x.title === 'Instance Types'), JSON.stringify(r.rows.map((x) => x.title)));

let seenResources = 0;
for (const service of services) {
  r = await runSql(`SHOW RESOURCES IN lambda.${service}`);
  const names = r.rows.map((x) => x.name).sort();
  const want = [...expected.get(service).keys()].sort();
  seenResources += names.length;
  check(`SHOW RESOURCES IN lambda.${service} (${want.length}: ${want.join(', ')})`, JSON.stringify(names) === JSON.stringify(want), r.stderr || JSON.stringify(names));
}
check(`${resourceTotal} resources in total`, seenResources === resourceTotal, String(seenResources));

// every mapped method is present with the mapped SQL verb
let seenMethods = 0;
const verbMismatches = [];
for (const service of services) {
  for (const [resource, methods] of expected.get(service)) {
    if (isView(resource)) continue;
    r = await runSql(`SHOW METHODS IN lambda.${service}.${resource}`);
    const byName = Object.fromEntries(r.rows.map((m) => [m.MethodName, m]));
    seenMethods += r.rows.length;
    for (const { method, verb } of methods) {
      if (byName[method]?.SQLVerb !== verb) verbMismatches.push(`${service}.${resource}.${method}: want ${verb}, got ${byName[method]?.SQLVerb}`);
    }
  }
}
check(`${methodTotal} methods, each on its mapped resource with its mapped SQL verb`, seenMethods === methodTotal && verbMismatches.length === 0, `methods=${seenMethods} ${verbMismatches.slice(0, 5).join('; ')}`);

// Since stackql v1.0 (omnisdk) SHOW METHODS lists required request-body fields
// with the `data__` prefix (data__name); INSERT columns, REPLACE SET columns and
// EXEC @params still take the plain names (the integration suite asserts the
// wire bodies). Path and query parameters are listed unprefixed.
const required = (m) => String(m?.RequiredParams || '').split(',').map((s) => s.trim()).filter(Boolean).sort().join(',');
const methodsOf = async (fqrn) => Object.fromEntries((await runSql(`SHOW METHODS IN ${fqrn}`)).rows.map((m) => [m.MethodName, m]));

// instances: lifecycle operations live on the instances resource
const inst = await methodsOf('lambda.instances.instances');
check('instances: list/get SELECT, launch INSERT, update UPDATE, restart/terminate EXEC', inst.list?.SQLVerb === 'SELECT' && inst.get?.SQLVerb === 'SELECT' && inst.launch?.SQLVerb === 'INSERT' && inst.update?.SQLVerb === 'UPDATE' && inst.restart?.SQLVerb === 'EXEC' && inst.terminate?.SQLVerb === 'EXEC', JSON.stringify(Object.values(inst).map((m) => [m.MethodName, m.SQLVerb])));
check('instances.list has no required params; instances.get requires id', required(inst.list) === '' && required(inst.get) === 'id', JSON.stringify([inst.list, inst.get]));
check('instances.launch requires instance_type_name, region_name, ssh_key_names', required(inst.launch) === 'data__instance_type_name,data__region_name,data__ssh_key_names', required(inst.launch));
check('bulk operations state their wire shape: restart / terminate require instance_ids', required(inst.restart) === 'data__instance_ids' && required(inst.terminate) === 'data__instance_ids', JSON.stringify([required(inst.restart), required(inst.terminate)]));

const keys = await methodsOf('lambda.ssh_keys.ssh_keys');
check('ssh_keys: list SELECT, create INSERT (name), delete DELETE (id)', keys.list?.SQLVerb === 'SELECT' && keys.create?.SQLVerb === 'INSERT' && required(keys.create) === 'data__name' && keys.delete?.SQLVerb === 'DELETE' && required(keys.delete) === 'id', JSON.stringify(Object.values(keys)));
const fsys = await methodsOf('lambda.filesystems.filesystems');
check('filesystems: list, create (name, region), delete (id) on one resource despite the two path spellings', required(fsys.list) === '' && required(fsys.create) === 'data__name,data__region' && required(fsys.delete) === 'id', JSON.stringify(Object.values(fsys)));
const rules = await methodsOf('lambda.firewall.firewall_rules');
check('firewall_rules: the PUT is REPLACE, requiring the full rule list (data)', rules.replace?.SQLVerb === 'REPLACE' && required(rules.replace) === 'data__data' && rules.list?.SQLVerb === 'SELECT', JSON.stringify(Object.values(rules)));
const rulesets = await methodsOf('lambda.firewall.firewall_rulesets');
check('firewall_rulesets: list/get/create/update/delete', rulesets.list?.SQLVerb === 'SELECT' && required(rulesets.get) === 'id' && required(rulesets.create) === 'data__name,data__region,data__rules' && rulesets.update?.SQLVerb === 'UPDATE' && required(rulesets.update) === 'id' && rulesets.delete?.SQLVerb === 'DELETE', JSON.stringify(Object.values(rulesets)));
const global = await methodsOf('lambda.firewall.global_firewall_ruleset');
check('global_firewall_ruleset: get and update take no parameters', global.get?.SQLVerb === 'SELECT' && required(global.get) === '' && global.update?.SQLVerb === 'UPDATE' && required(global.update) === '', JSON.stringify(Object.values(global)));
const att = await methodsOf('lambda.support.ticket_attachments');
check('ticket_attachments: list by ticket, complete is EXEC', required(att.list) === 'ticket_id' && att.complete?.SQLVerb === 'EXEC' && required(att.complete) === 'attachment_id,ticket_id', JSON.stringify(Object.values(att)));

// DESCRIBE EXTENDED on the representative resources
const describe = async (fqrn) => (await runSql(`DESCRIBE EXTENDED ${fqrn}`)).rows;
const has = (rows, names) => names.every((c) => rows.some((x) => x.name === c));
const typeOf = (rows, name) => rows.find((x) => x.name === name)?.type;
let d = await describe('lambda.instance_types.instance_types');
check('DESCRIBE instance_types: the keyed map is pivoted to columns (name, price, specs flattened, capacity regions)', has(d, ['name', 'description', 'gpu_description', 'price_cents_per_hour', 'architecture', 'vcpus', 'memory_gib', 'storage_gib', 'gpus', 'regions_with_capacity_available']) && d.length === 10, JSON.stringify(d.map((c) => c.name)));
check('instance_types: price and specs are integers, capacity regions an array', ['price_cents_per_hour', 'vcpus', 'memory_gib', 'storage_gib', 'gpus'].every((c) => typeOf(d, c) === 'integer') && typeOf(d, 'regions_with_capacity_available') === 'array', JSON.stringify(d.map((c) => [c.name, c.type])));
check('instance_types: the capacity column says it is point-in-time', /point-in-time/.test(d.find((x) => x.name === 'regions_with_capacity_available')?.description || ''), JSON.stringify(d.find((x) => x.name === 'regions_with_capacity_available')));
d = await describe('lambda.instance_types.regional_capacity');
check('DESCRIBE regional_capacity: one row per type and region (region_name, region_description, type columns)', has(d, ['region_name', 'region_description', 'name', 'gpu_description', 'price_cents_per_hour', 'vcpus', 'memory_gib', 'storage_gib', 'gpus']) && !d.some((x) => x.name === 'regions_with_capacity_available'), JSON.stringify(d.map((c) => c.name)));
d = await describe('lambda.instances.instances');
check('DESCRIBE instances (id, name, status, ip, region, instance_type, ssh_key_names, tags, firewall_rulesets)', has(d, ['id', 'name', 'status', 'ip', 'private_ip', 'hostname', 'region', 'instance_type', 'ssh_key_names', 'file_system_names', 'tags', 'firewall_rulesets', 'actions']), JSON.stringify(d.map((c) => c.name)));
check('instances: nested objects are lowered to JSON columns (region, instance_type)', typeOf(d, 'region') === 'object' && typeOf(d, 'instance_type') === 'object' && typeOf(d, 'ssh_key_names') === 'array', JSON.stringify(d.map((c) => [c.name, c.type])));
d = await describe('lambda.instances.vw_instance_costs');
check('DESCRIBE vw_instance_costs (the view: region, instance_type, gpus, usd_per_hour, usd_per_day, first_healthy, hours_running)', has(d, ['id', 'name', 'status', 'region', 'instance_type', 'gpu_description', 'gpus', 'price_cents_per_hour', 'usd_per_hour', 'usd_per_day', 'first_healthy', 'hours_running', 'ip', 'ssh_key_names']) && d.length === 14, JSON.stringify(d.map((c) => c.name)));
r = await runSql('SHOW METHODS IN lambda.instances.vw_instance_costs');
check('vw_instance_costs has no required parameters (an unparameterised view)', r.code === 0 && (r.rows || []).every((m) => !(m.RequiredParams || m.required_params)), r.stderr || JSON.stringify(r.rows));
d = await describe('lambda.ssh_keys.ssh_keys');
check('DESCRIBE ssh_keys (id, name, public_key)', has(d, ['id', 'name', 'public_key']), JSON.stringify(d.map((c) => c.name)));
d = await describe('lambda.filesystems.filesystems');
check('DESCRIBE filesystems (id, name, mount_point, region, is_in_use, bytes_used, created)', has(d, ['id', 'name', 'mount_point', 'region', 'is_in_use', 'bytes_used', 'created', 'created_by']), JSON.stringify(d.map((c) => c.name)));
d = await describe('lambda.images.images');
check('DESCRIBE images (id, name, family, version, architecture, region)', has(d, ['id', 'name', 'family', 'version', 'architecture', 'region', 'created_time']), JSON.stringify(d.map((c) => c.name)));
d = await describe('lambda.firewall.firewall_rules');
check('DESCRIBE firewall_rules (protocol, port_range, source_network, description)', has(d, ['protocol', 'port_range', 'source_network', 'description']), JSON.stringify(d.map((c) => c.name)));
d = await describe('lambda.firewall.firewall_rulesets');
check('DESCRIBE firewall_rulesets (id, name, region, rules, instance_ids, created)', has(d, ['id', 'name', 'region', 'rules', 'instance_ids', 'created']), JSON.stringify(d.map((c) => c.name)));
d = await describe('lambda.audit.audit_events');
check('DESCRIBE audit_events projects the event rows, not the envelope', has(d, ['event_id', 'event_time', 'action', 'resource_name', 'actor_email', 'client_ip']) && !d.some((x) => x.name === 'page_token'), JSON.stringify(d.map((c) => c.name)));
d = await describe('lambda.support.tickets');
check('DESCRIBE tickets projects the ticket rows from $.data.tickets', has(d, ['id', 'subject', 'status', 'created_at']) && !d.some((x) => x.name === 'page_token' || x.name === 'tickets'), JSON.stringify(d.map((c) => c.name)));
d = await describe('lambda.regions.regions');
check('DESCRIBE regions (name, description)', has(d, ['name', 'description']), JSON.stringify(d.map((c) => c.name)));

const failed = results.filter((x) => !x.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) process.exit(1);
