#!/usr/bin/env node

// Helper for bin/fetch-spec.sh: validates the freshly downloaded Lambda Cloud
// API spec with @apidevtools/swagger-parser, verifies it against
// provider-dev/config/spec_pin.json, and writes the snapshot.
//
// Pin semantics:
//   - sha256 is the hash of the raw downloaded bytes, and the snapshot in
//     provider-dev/downloaded/ is those bytes verbatim; drift against the
//     pin fails the run without writing anything (pass --update to
//     bin/fetch-spec.sh to accept a refresh as a reviewed diff).
//   - Validation failure fails the run without writing anything.
//   - `fetched` is the date the pinned content was first recorded; an
//     unchanged re-fetch rewrites nothing, so `make all` on unchanged
//     upstream content produces no diff.
//
// Reports the spec's stated version, path count and operation count on every
// run. Inputs via environment: UPDATE, TMP_DIR, DOWNLOAD_DIR, PIN_FILE.
// Arguments: one "name|url|filename" entry per spec.

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import SwaggerParser from '@apidevtools/swagger-parser';

const HTTP_VERBS = ['get', 'post', 'put', 'delete', 'patch'];

const update = process.env.UPDATE === 'true';
const tmpDir = process.env.TMP_DIR;
const downloadDir = process.env.DOWNLOAD_DIR;
const pinFile = process.env.PIN_FILE;

if (!tmpDir || !downloadDir || !pinFile) {
  console.error('record_spec_pin.mjs: missing TMP_DIR / DOWNLOAD_DIR / PIN_FILE');
  process.exit(1);
}

const specs = process.argv.slice(2).map((entry) => {
  const [name, url, filename] = entry.split('|');
  return { name, url, filename };
});

let pin = { specs: {} };
if (fs.existsSync(pinFile)) {
  pin = JSON.parse(fs.readFileSync(pinFile, 'utf8'));
}

const today = new Date().toISOString().slice(0, 10);
const errors = [];
const results = [];

for (const spec of specs) {
  const raw = fs.readFileSync(path.join(tmpDir, spec.filename));
  const sha256 = crypto.createHash('sha256').update(raw).digest('hex');
  const existing = pin.specs[spec.name];

  if (existing && existing.sha256 !== sha256 && !update) {
    errors.push(
      `${spec.name}: upstream content changed (pinned ${existing.sha256.slice(0, 12)}..., ` +
      `fetched ${sha256.slice(0, 12)}...). Re-run with --update to accept the refresh.`
    );
    continue;
  }

  let doc;
  try {
    doc = JSON.parse(raw.toString('utf8'));
  } catch (err) {
    errors.push(`${spec.name}: not valid JSON - ${err.message}`);
    continue;
  }

  // validate before anything is pinned or written (validate() dereferences
  // in place, so hand it a deep copy)
  try {
    await SwaggerParser.validate(structuredClone(doc));
  } catch (err) {
    errors.push(`${spec.name}: spec validation failed - ${err.message}`);
    continue;
  }

  let operations = 0;
  for (const pathItem of Object.values(doc.paths || {})) {
    for (const verb of HTTP_VERBS) {
      if (pathItem[verb]) operations++;
    }
  }

  const unchanged = existing && existing.sha256 === sha256;
  results.push({
    name: spec.name,
    raw,
    entry: {
      url: spec.url,
      filename: spec.filename,
      sha256,
      bytes: raw.length,
      fetched: unchanged ? existing.fetched : today,
      openapi: doc.openapi,
      title: doc.info?.title,
      version: doc.info?.version,
      servers: (doc.servers || []).map((s) => s.url),
      paths: Object.keys(doc.paths || {}).length,
      operations
    },
    status: !existing ? 'pinned' : unchanged ? 'unchanged' : 'updated'
  });
}

if (errors.length > 0) {
  console.error('Spec pin verification FAILED, nothing written:');
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}

for (const r of results) {
  fs.writeFileSync(path.join(downloadDir, r.entry.filename), r.raw);
  pin.specs[r.name] = r.entry;
  console.log(`  ${r.name}: ${r.status} (sha256 ${r.entry.sha256.slice(0, 12)}..., ${r.entry.bytes} bytes)`);
  console.log(`    ${r.entry.title} ${r.entry.version} (openapi ${r.entry.openapi}), ${r.entry.paths} paths, ${r.entry.operations} operations - validation passed`);
}

fs.mkdirSync(path.dirname(pinFile), { recursive: true });
fs.writeFileSync(pinFile, JSON.stringify(pin, null, 2) + '\n');
