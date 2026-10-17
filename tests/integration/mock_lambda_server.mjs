#!/usr/bin/env node

// Mock Lambda Cloud API for the integration suite.
//
// Wire shapes are not hand-written: the catalog endpoints replay responses
// captured from the live API (tests/fixtures/wire/*.json - instance types,
// regions, images and the default firewall rules; public catalog data, no
// account data), and entity bodies (instances, SSH keys, filesystems,
// rulesets, tickets, attachments, audit events) are synthesized from the
// response schemas and their upstream example values in the pinned spec
// snapshot (provider-dev/downloaded/lambda-cloud-api.json).
//
// Behaviour modelled on the real API:
//   - bearer token required; anything but EXPECTED_TOKEN returns 401 in the
//     API's error envelope {error: {code, message, suggestion}}
//   - every success response wraps its payload under `data`
//   - GET /instance-types is the name-keyed map, exactly as captured
//   - launch validates the body, refuses a type with no capacity in the
//     requested region (insufficient-capacity) and returns
//     {data: {instance_ids: [...]}}; instances boot and become active on
//     the second read
//   - restart / terminate take {instance_ids: [...]} and return the
//     affected instances as an array; an unknown id fails the whole request
//   - the filesystem list path is /filesystems (the 2026-10 spec deprecates
//     the older /file-systems spelling; both serve the same list), create /
//     delete are /filesystems; delete returns {data: {deleted_ids: [...]}}
//   - PUT /firewall-rules replaces the whole rule list
//   - launch and terminate write `launched` / `terminated` audit events
//     carrying the instance LRN (lrn:compute:instance:<id>), as the live
//     API does; the seeded instances have launch events too
//   - audit events and tickets paginate with an opaque page_token
//     (audit: {data: [...], page_token}; tickets: {data: {tickets: [...],
//     page_token}}), null on the last page
//
// In-process use (the integration runner and probe.mjs):
//   const { server, port, log, state, reset } = await startMockServer();
// `log` is the list of every request received (method, path, query, body,
// authorization); `reset()` restores the seeded state.
//
// Standalone use (test-only endpoints outside /api/v1: GET/DELETE
// /__requests, POST /__reset):
//   node tests/integration/mock_lambda_server.mjs [--port 8099]

import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const specPath = path.join(repoRoot, 'provider-dev', 'downloaded', 'lambda-cloud-api.json');
const wireDir = path.join(repoRoot, 'tests', 'fixtures', 'wire');
const seedPath = path.join(repoRoot, 'tests', 'fixtures', 'seed.json');

export const EXPECTED_TOKEN = 'mock-lambda-cloud-api-key';
export const PREFIX = '/api/v1';
const AUDIT_PAGE_SIZE = 100;
const TICKET_PAGE_SIZE = 25;

const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
const wire = (name) => JSON.parse(fs.readFileSync(path.join(wireDir, `${name}.json`), 'utf8'));

// ---------------------------------------------------------------------------
// Schema-driven example synthesis
// ---------------------------------------------------------------------------

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function resolveRef(schema) {
  let node = schema;
  let depth = 0;
  while (node && node.$ref && depth++ < 12) {
    node = node.$ref.replace(/^#\//, '').split('/').reduce((n, p) => n?.[p], spec);
  }
  return node;
}

function exampleFromSchema(input, depth = 0) {
  const ownExamples = input && Array.isArray(input.examples) && input.examples.length > 0 ? input.examples : null;
  const schema = resolveRef(input);
  if (!schema || depth > 10) return null;
  if (ownExamples) return clone(ownExamples[0]);
  if (schema.example !== undefined) return clone(schema.example);
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return clone(schema.examples[0]);
  const variants = schema.anyOf || schema.oneOf;
  if (Array.isArray(variants) && variants.length > 0) {
    const real = variants.find((v) => resolveRef(v)?.type !== 'null');
    return real ? exampleFromSchema(real, depth + 1) : null;
  }
  const type = schema.type || (schema.properties ? 'object' : undefined);
  switch (type) {
    case 'object': {
      if (!schema.properties) return {};
      const out = {};
      for (const [key, prop] of Object.entries(schema.properties)) out[key] = exampleFromSchema(prop, depth + 1);
      return out;
    }
    case 'array': {
      const item = exampleFromSchema(schema.items, depth + 1);
      return item === null || item === undefined ? [] : [item];
    }
    case 'string':
      if (Array.isArray(schema.enum)) return schema.enum[0];
      if (schema.const !== undefined) return schema.const;
      if (schema.format === 'date-time') return '2026-01-30T23:55:00Z';
      return 'string';
    case 'integer':
    case 'number':
      return schema.default ?? schema.minimum ?? 0;
    case 'boolean':
      return schema.default ?? false;
    default:
      return null;
  }
}

const template = (name) => {
  const schema = spec.components.schemas[name];
  if (!schema) throw new Error(`mock: schema ${name} not in the pinned spec`);
  return exampleFromSchema(schema);
};

const TEMPLATES = {
  instance: template('Instance'),
  sshKey: template('SSHKey'),
  filesystem: template('Filesystem'),
  ruleset: template('FirewallRuleset'),
  ticket: template('Ticket'),
  attachment: template('Attachment'),
  auditEvent: template('AuditEvent')
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {};
const log = [];
// 32 hex characters like the real ids, never all digits (so nothing downstream
// mistakes an id for a number)
const hex = (n) => `e${n.toString(16).padStart(31, '0')}`;

function reset() {
  const instanceTypes = wire('instance_types');
  Object.assign(state, {
    nextId: 0x1000,
    authFailures: 0,
    instanceTypes,
    regions: wire('regions').data,
    images: wire('images').data,
    firewallRules: clone(wire('firewall_rules').data),
    globalRuleset: { id: 'global', name: 'Default Workspace Global Rules', rules: clone(wire('firewall_rules').data) },
    instances: new Map(),
    sshKeys: new Map(),
    filesystems: new Map(),
    rulesets: new Map(),
    tickets: new Map(),
    attachments: new Map(),
    auditEvents: []
  });
  for (const item of seed.instances || []) {
    addInstance(item, item.id);
    auditInstance('launched', state.instances.get(item.id), item.launched_at);
  }
  for (const item of seed.ssh_keys || []) state.sshKeys.set(item.id, { ...clone(TEMPLATES.sshKey), ...item });
  for (const item of seed.filesystems || []) state.filesystems.set(item.id, { ...clone(TEMPLATES.filesystem), ...item });
  for (const item of seed.tickets || []) state.tickets.set(item.id, { ...clone(TEMPLATES.ticket), comments: [], ...item });
  const gen = seed.generated?.audit_events;
  for (let i = 0; i < (gen?.count || 0); i++) {
    state.auditEvents.push({
      ...clone(TEMPLATES.auditEvent),
      service_name: 'cloud',
      event_id: hex(0xa000 + i),
      resource_name: gen.resource_names[i % gen.resource_names.length],
      action: gen.actions[i % gen.actions.length],
      event_time: new Date(Date.parse(gen.first_event_time) + i * 60000).toISOString().replace('.000Z', '+00:00')
    });
  }
  const genTickets = seed.generated?.tickets;
  for (let i = 0; i < (genTickets?.count || 0); i++) {
    const id = hex(0xb000 + i);
    state.tickets.set(id, {
      ...clone(TEMPLATES.ticket),
      id,
      subject: `${genTickets.subject_prefix} ${i + 1}`,
      status: genTickets.statuses[i % genTickets.statuses.length],
      comments: []
    });
  }
}

// the audit trail the live API writes for instance launches and terminations
function auditInstance(action, instance, eventTime) {
  const lrn = `lrn:compute:instance:${instance.id}`;
  state.auditEvents.push({
    ...clone(TEMPLATES.auditEvent),
    service_name: 'cloud',
    resource_name: 'instance',
    action,
    event_id: hex(0xd000 + state.auditEvents.length),
    event_time: eventTime || new Date().toISOString().replace('Z', '+00:00'),
    resource_lrns: [lrn],
    surface: 'api',
    additional_details: action === 'launched'
      ? { instance_lrn: lrn, region: instance.region.name, instance_type: instance.instance_type.name }
      : { instance_lrn: lrn, region: instance.region.name }
  });
}

function newId() {
  return hex(state.nextId++);
}

function instanceTypeEntry(name) {
  return state.instanceTypes.data[name] || null;
}

function addInstance(fields, id = newId()) {
  const entry = instanceTypeEntry(fields.instance_type_name);
  const region = state.regions.find((r) => r.name === fields.region_name) || { name: fields.region_name, description: fields.region_name };
  const instance = {
    ...clone(TEMPLATES.instance),
    id,
    name: fields.name ?? null,
    hostname: fields.hostname ?? `${id.slice(-8)}.cloud.lambda.ai`,
    status: fields.status || 'booting',
    // when the instance first became healthy (billing starts); null while
    // booting. Seeded active instances became healthy three minutes after
    // their launch event.
    first_healthy: fields.first_healthy ?? ((fields.status || 'booting') === 'booting' ? null
      : fields.launched_at ? new Date(new Date(fields.launched_at).getTime() + 180000).toISOString().replace('Z', '+00:00') : null),
    ssh_key_names: fields.ssh_key_names || [],
    file_system_names: fields.file_system_names || [],
    file_system_mounts: fields.file_system_mounts || [],
    region,
    instance_type: entry ? clone(entry.instance_type) : clone(TEMPLATES.instance.instance_type),
    tags: fields.tags || [],
    firewall_rulesets: fields.firewall_rulesets || []
  };
  if (instance.status === 'booting') {
    delete instance.ip;
    delete instance.private_ip;
    delete instance.jupyter_token;
    delete instance.jupyter_url;
    instance._reads = 0;
  }
  state.instances.set(id, instance);
  return instance;
}

// instances boot, then become active on the second read
function readInstance(instance) {
  if (instance.status === 'booting') {
    instance._reads += 1;
    if (instance._reads >= 2) {
      instance.status = 'active';
      instance.first_healthy = new Date().toISOString().replace('Z', '+00:00');
      instance.ip = '198.51.100.2';
      instance.private_ip = '10.0.2.100';
    }
  }
  const { _reads, ...wireShape } = instance;
  return wireShape;
}

reset();

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------

class ApiError extends Error {
  constructor(status, code, message, suggestion) {
    super(message);
    this.status = status;
    this.body = { error: { code, message, ...(suggestion ? { suggestion } : {}) } };
  }
}

const notFound = (what) => new ApiError(404, 'global/object-does-not-exist', `${what} does not exist.`);
const invalid = (message, suggestion) => new ApiError(400, 'global/invalid-parameters', message, suggestion);

function requireFields(body, fields) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Invalid request data.', 'Send a JSON object.');
  for (const [name, type] of Object.entries(fields)) {
    const value = body[name];
    const ok = type === 'array' ? Array.isArray(value) : typeof value === type;
    if (!ok) throw invalid(`Invalid request data: ${name} must be ${type === 'array' ? 'an array' : `a ${type}`}.`, `Supply ${name}.`);
  }
}

// the live API refuses source networks that are not public IPv4
const NON_PUBLIC = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^192\.0\.2\./, /^198\.51\.100\./, /^203\.0\.113\./];
function checkRules(rules, at) {
  rules.forEach((rule, i) => {
    if (!rule || typeof rule.protocol !== 'string' || typeof rule.source_network !== 'string') {
      throw invalid(`Error in request body at '${at}[${i}]': protocol and source_network are required`);
    }
    if (rule.source_network !== '0.0.0.0/0' && NON_PUBLIC.some((re) => re.test(rule.source_network))) {
      throw invalid(`Error in request body at '${at}[${i}].source_network': Source network must be a public IPv4 network`);
    }
  });
}

function paginate(items, pageSize, token) {
  let start = 0;
  if (token) {
    const decoded = Number(Buffer.from(String(token), 'base64url').toString('utf8'));
    if (!Number.isInteger(decoded) || decoded < 0) throw invalid('Invalid page_token.');
    start = decoded;
  }
  const page = items.slice(start, start + pageSize);
  const next = start + pageSize < items.length ? Buffer.from(String(start + pageSize)).toString('base64url') : null;
  return { page, next };
}

function idList(body) {
  requireFields(body, { instance_ids: 'array' });
  if (body.instance_ids.length === 0 || body.instance_ids.some((id) => typeof id !== 'string')) {
    throw invalid('Invalid request data: instance_ids must be a non-empty array of strings.');
  }
  for (const id of body.instance_ids) if (!state.instances.has(id)) throw notFound(`Instance ${id}`);
  return body.instance_ids;
}

function route(method, p, query, body) {
  const seg = p.split('/').filter(Boolean);
  const [root, a, b, c, d] = seg;

  // --- catalog
  if (method === 'GET' && p === '/instance-types') return [200, state.instanceTypes];
  if (method === 'GET' && p === '/regions') return [200, { data: state.regions }];
  if (method === 'GET' && p === '/images') return [200, { data: state.images }];

  // --- instances
  if (root === 'instances') {
    if (method === 'GET' && seg.length === 1) {
      return [200, { data: [...state.instances.values()].filter((i) => i.status !== 'terminated').map(readInstance) }];
    }
    const instance = state.instances.get(a);
    if (seg.length === 2 && !instance) throw notFound(`Instance ${a}`);
    if (method === 'GET' && seg.length === 2) return [200, { data: readInstance(instance) }];
    if (method === 'POST' && seg.length === 2) {
      if (!body || typeof body !== 'object') throw invalid('Invalid request data.');
      if ('name' in body) instance.name = body.name;
      if ('tags' in body) instance.tags = body.tags;
      return [200, { data: readInstance(instance) }];
    }
  }
  if (root === 'instance-operations' && method === 'POST') {
    if (a === 'launch') {
      requireFields(body, { region_name: 'string', instance_type_name: 'string', ssh_key_names: 'array' });
      const entry = instanceTypeEntry(body.instance_type_name);
      if (!entry) throw new ApiError(400, 'global/invalid-parameters', `Invalid instance type: ${body.instance_type_name}.`);
      for (const name of body.ssh_key_names) {
        if (![...state.sshKeys.values()].some((k) => k.name === name)) throw notFound(`SSH key ${name}`);
      }
      if (!entry.regions_with_capacity_available.some((r) => r.name === body.region_name)) {
        throw new ApiError(400, 'instance-operations/launch/insufficient-capacity',
          'Not enough capacity to fulfill launch request.', 'Choose an instance type with more availability, or try again later.');
      }
      const instance = addInstance(body);
      auditInstance('launched', instance);
      return [200, { data: { instance_ids: [instance.id] } }];
    }
    if (a === 'restart' || a === 'terminate') {
      const affected = idList(body).map((id) => {
        const instance = state.instances.get(id);
        instance.status = a === 'terminate' ? 'terminating' : 'booting';
        instance._reads = 0;
        const { _reads, ...wireShape } = instance;
        if (a === 'terminate') {
          state.instances.delete(id);
          auditInstance('terminated', instance);
        }
        return wireShape;
      });
      return [200, { data: { [a === 'terminate' ? 'terminated_instances' : 'restarted_instances']: affected } }];
    }
  }

  // --- ssh keys
  if (root === 'ssh-keys') {
    if (method === 'GET' && seg.length === 1) return [200, { data: [...state.sshKeys.values()] }];
    if (method === 'POST' && seg.length === 1) {
      requireFields(body, { name: 'string' });
      if ([...state.sshKeys.values()].some((k) => k.name === body.name)) {
        throw new ApiError(400, 'global/invalid-parameters', `An SSH key named ${body.name} already exists.`);
      }
      const key = { id: newId(), name: body.name, public_key: body.public_key || 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGenerated generated' };
      state.sshKeys.set(key.id, key);
      return [200, { data: body.public_key ? key : { ...key, private_key: '-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----\n' } }];
    }
    if (method === 'DELETE' && seg.length === 2) {
      if (!state.sshKeys.delete(a)) throw notFound(`SSH key ${a}`);
      return [200, { data: {} }];
    }
  }

  // --- filesystems (list is /filesystems; /file-systems is the deprecated alias)
  if (method === 'GET' && (p === '/filesystems' || p === '/file-systems')) return [200, { data: [...state.filesystems.values()] }];
  if (root === 'filesystems') {
    if (method === 'POST' && seg.length === 1) {
      requireFields(body, { name: 'string', region: 'string' });
      const region = state.regions.find((r) => r.name === body.region);
      if (!region) throw invalid(`Invalid region: ${body.region}.`);
      const fsys = { ...clone(TEMPLATES.filesystem), id: newId(), name: body.name, mount_point: `/lambda/nfs/${body.name}`, region, is_in_use: false, bytes_used: 0 };
      state.filesystems.set(fsys.id, fsys);
      return [200, { data: fsys }];
    }
    if (method === 'DELETE' && seg.length === 2) {
      if (!state.filesystems.delete(a)) throw notFound(`Filesystem ${a}`);
      return [200, { data: { deleted_ids: [a] } }];
    }
  }

  // --- firewall
  if (p === '/firewall-rules') {
    if (method === 'GET') return [200, { data: state.firewallRules }];
    if (method === 'PUT') {
      requireFields(body, { data: 'array' });
      checkRules(body.data, 'data');
      state.firewallRules = clone(body.data);
      return [200, { data: state.firewallRules }];
    }
  }
  if (root === 'firewall-rulesets') {
    if (method === 'GET' && seg.length === 1) return [200, { data: [...state.rulesets.values()] }];
    if (method === 'POST' && seg.length === 1) {
      requireFields(body, { name: 'string', region: 'string', rules: 'array' });
      checkRules(body.rules, 'rules');
      const region = state.regions.find((r) => r.name === body.region);
      if (!region) throw invalid(`Invalid region: ${body.region}.`);
      const ruleset = { ...clone(TEMPLATES.ruleset), id: newId(), name: body.name, region, rules: clone(body.rules), instance_ids: [] };
      state.rulesets.set(ruleset.id, ruleset);
      return [200, { data: ruleset }];
    }
    if (a === 'global' && seg.length === 2) {
      if (method === 'GET') return [200, { data: state.globalRuleset }];
      if (method === 'PATCH') {
        if (body && Array.isArray(body.rules)) {
          checkRules(body.rules, 'rules');
          state.globalRuleset.rules = clone(body.rules);
        }
        return [200, { data: state.globalRuleset }];
      }
    }
    if (seg.length === 2) {
      const ruleset = state.rulesets.get(a);
      if (!ruleset) throw notFound(`Firewall ruleset ${a}`);
      if (method === 'GET') return [200, { data: ruleset }];
      if (method === 'PATCH') {
        if (body && typeof body.name === 'string') ruleset.name = body.name;
        if (body && Array.isArray(body.rules)) {
          checkRules(body.rules, 'rules');
          ruleset.rules = clone(body.rules);
        }
        return [200, { data: ruleset }];
      }
      if (method === 'DELETE') {
        state.rulesets.delete(a);
        return [200, { data: {} }];
      }
    }
  }

  // --- audit events (token pagination at the top level)
  if (method === 'GET' && p === '/audit-events') {
    let events = state.auditEvents;
    // resource_type is <service_name>.<resource_name> (e.g. cloud.api_key);
    // anything else is refused, as the live API does
    if (query.resource_type) {
      if (!/^[a-z_]+\.[a-z_]+$/.test(query.resource_type)) throw invalid('Invalid resource type');
      events = events.filter((e) => `${e.service_name}.${e.resource_name}` === query.resource_type);
    }
    if (query.start) events = events.filter((e) => Date.parse(e.event_time) >= Date.parse(query.start));
    if (query.end) events = events.filter((e) => Date.parse(e.event_time) < Date.parse(query.end));
    const { page, next } = paginate(events, AUDIT_PAGE_SIZE, query.page_token);
    return [200, { data: page, page_token: next }];
  }

  // --- support tickets (token pagination one level down)
  if (root === 'tickets') {
    if (method === 'GET' && seg.length === 1) {
      let tickets = [...state.tickets.values()];
      if (query.status) tickets = tickets.filter((t) => [].concat(query.status).includes(t.status));
      const { page, next } = paginate(tickets, TICKET_PAGE_SIZE, query.page_token);
      return [200, { data: { tickets: page, page_token: next } }];
    }
    if (method === 'POST' && seg.length === 1) {
      requireFields(body, { subject: 'string', description: 'string', type: 'string' });
      const ticket = { ...clone(TEMPLATES.ticket), id: newId(), subject: body.subject, description: body.description, type: body.type, status: 'open', comments: [] };
      if (body.severity) ticket.severity = body.severity;
      if (body.priority) ticket.priority = body.priority;
      state.tickets.set(ticket.id, ticket);
      const { subject, description, comments, ...created } = ticket;
      return [200, { data: created }];
    }
    const ticket = state.tickets.get(a);
    if (!ticket) throw notFound(`Ticket ${a}`);
    if (seg.length === 2) {
      if (method === 'GET') return [200, { data: ticket }];
      if (method === 'PATCH') {
        for (const k of ['status', 'severity', 'priority']) if (body && body[k]) ticket[k] = body[k];
        if (body && body.comment) ticket.comments.push({ ...clone(TEMPLATES.ticket.comments?.[0] || {}), body: body.comment.body });
        return [202, { data: {} }];
      }
    }
    if (b === 'attachments') {
      const mine = () => [...state.attachments.values()].filter((x) => x._ticket === a);
      const strip = ({ _ticket, ...x }) => x;
      if (method === 'GET' && seg.length === 3) {
        return [200, { data: { attachments: mine().filter((x) => !query.status || x.upload_status === query.status).map(strip) } }];
      }
      if (method === 'POST' && seg.length === 3) {
        requireFields(body, { filename: 'string', content_type: 'string', size_bytes: 'number' });
        const att = { ...clone(TEMPLATES.attachment), id: newId(), filename: body.filename, content_type: body.content_type, size_bytes: body.size_bytes, upload_status: 'pending', _ticket: a };
        delete att.uploaded_at;
        state.attachments.set(att.id, att);
        return [200, { data: { attachment_id: att.id, upload_url: `https://uploads.example.invalid/${att.id}`, upload_method: 'PUT', upload_status: 'pending', expires_in: 900 } }];
      }
      const att = state.attachments.get(c);
      if (!att || att._ticket !== a) throw notFound(`Attachment ${c}`);
      if (method === 'DELETE' && seg.length === 4) {
        state.attachments.delete(c);
        return [200, { data: {} }];
      }
      if (method === 'POST' && d === 'complete' && seg.length === 5) {
        att.upload_status = 'uploaded';
        att.uploaded_at = '2026-01-30T23:56:00Z';
        return [200, { data: strip(att) }];
      }
      if (method === 'GET' && d === 'download' && seg.length === 5) {
        return [200, { data: { download_url: `https://downloads.example.invalid/${att.id}`, expires_in: 900 } }];
      }
    }
  }

  throw new ApiError(404, 'global/not-found', `No route for ${method} ${PREFIX}${p}.`);
}

function handler(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let body = null;
    let bodyError = null;
    if (rawBody) {
      try { body = JSON.parse(rawBody); } catch (e) { bodyError = e; }
    }
    const query = {};
    for (const [k, v] of url.searchParams) query[k] = k in query ? [].concat(query[k], v) : v;
    const send = (status, payload) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    // test-only endpoints
    if (url.pathname === '/__requests') {
      if (req.method === 'DELETE') log.length = 0;
      return send(200, log);
    }
    if (url.pathname === '/__reset' && req.method === 'POST') {
      reset();
      log.length = 0;
      return send(200, { reset: true });
    }

    const entry = {
      method: req.method,
      path: url.pathname,
      query,
      body,
      rawBody,
      contentType: req.headers['content-type'] || null,
      authorization: req.headers.authorization || null
    };
    log.push(entry);

    try {
      if (!url.pathname.startsWith(`${PREFIX}/`)) throw new ApiError(404, 'global/not-found', `No route for ${req.method} ${url.pathname}.`);
      const auth = req.headers.authorization || '';
      const m = auth.match(/^Bearer\s+(.+)$/i);
      if (!m || m[1] !== EXPECTED_TOKEN) {
        state.authFailures++;
        throw new ApiError(401, 'global/invalid-api-key', 'API key was invalid, expired, or deleted.', 'Check your API key or create a new one, then try again.');
      }
      if (bodyError) throw invalid('Invalid request data: the body is not valid JSON.');
      const [status, payload] = route(req.method, url.pathname.slice(PREFIX.length), query, body);
      entry.status = status;
      send(status, payload);
    } catch (e) {
      if (e instanceof ApiError) {
        entry.status = e.status;
        return send(e.status, e.body);
      }
      entry.status = 500;
      send(500, { error: { code: 'global/unknown', message: String(e?.stack || e) } });
    }
  });
}

export function startMockServer(port = 0) {
  reset();
  log.length = 0;
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ server, port: server.address().port, log, state, reset }));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const idx = process.argv.indexOf('--port');
  const port = idx !== -1 ? parseInt(process.argv[idx + 1], 10) : 8099;
  const { port: bound } = await startMockServer(port);
  console.log(`mock Lambda Cloud API listening on http://127.0.0.1:${bound}${PREFIX} (token: ${EXPECTED_TOKEN})`);
}
