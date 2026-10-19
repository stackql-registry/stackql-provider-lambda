#!/usr/bin/env node

// Cleans the pinned Lambda Cloud API snapshot
// (provider-dev/downloaded/lambda-cloud-api.json, upstream bytes verbatim)
// into the build input (provider-dev/downloaded/cleaned/lambda-cloud-api.json)
// and writes a fix report (provider-dev/config/clean_report.json).
//
// Deterministic fixes, each counted in the report:
//   1. path_prefix_rebased - every upstream path carries the /api/v1 prefix
//      and the upstream server is the bare host. The prefix moves into the
//      server URL (https://cloud.lambda.ai/api/v1), so paths read /instances
//      rather than /api/v1/instances. A path without the prefix is
//      unfixable and fails the run.
//   2. servers_canonicalized - the servers list is reduced to the canonical
//      production host; the deprecated secondary (cloud.lambdalabs.com) is
//      dropped.
//   3. description_admonitions_lowered - the vendor's docs-site admonition
//      blocks (:::note{type="..." title="..."} ... :::) become plain
//      "**<title>:** ..." paragraphs. The directive syntax is not markdown
//      and breaks the MDX build of the generated docs.
//   4. description_heading_anchors_stripped - explicit heading ids
//      ("## Heading {#anchor}") are removed for the same reason (MDX reads
//      the braces as an expression).
//
// Validates the cleaned document with @apidevtools/swagger-parser and fails
// without writing anything if validation fails or an unfixable construct is
// found. Idempotent.
//
// Usage: node provider-dev/scripts/clean_specs.mjs

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import SwaggerParser from '@apidevtools/swagger-parser';
import { SPEC_FILE, PATH_PREFIX, CANONICAL_HOST, SERVER_URL } from './lib/spec_helpers.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const downloadDir = path.join(repoRoot, 'provider-dev', 'downloaded');
const cleanedDir = path.join(downloadDir, 'cleaned');
const reportPath = path.join(repoRoot, 'provider-dev', 'config', 'clean_report.json');

const rawPath = path.join(downloadDir, SPEC_FILE);
if (!fs.existsSync(rawPath)) {
  console.error(`Error: ${rawPath} not found - run npm run fetch-spec first`);
  process.exit(1);
}

const raw = fs.readFileSync(rawPath);
const doc = JSON.parse(raw.toString('utf8'));
const errors = [];
const fixes = {
  path_prefix_rebased: 0,
  servers_canonicalized: 0,
  description_admonitions_lowered: 0,
  description_heading_anchors_stripped: 0
};

// fix 1: move the /api/v1 prefix from the paths into the server URL
const rebased = {};
for (const [pathKey, pathItem] of Object.entries(doc.paths || {})) {
  if (!pathKey.startsWith(`${PATH_PREFIX}/`)) {
    errors.push(`path ${pathKey} does not carry the ${PATH_PREFIX} prefix`);
    continue;
  }
  const shortPath = pathKey.slice(PATH_PREFIX.length);
  if (shortPath in rebased) {
    errors.push(`rebase collision on ${shortPath}`);
    continue;
  }
  rebased[shortPath] = pathItem;
  fixes.path_prefix_rebased++;
}
doc.paths = rebased;

// fix 2: the canonical production host only
const upstreamServers = (doc.servers || []).map((s) => String(s.url).replace(/\/+$/, ''));
if (!upstreamServers.includes(CANONICAL_HOST)) {
  errors.push(`canonical host ${CANONICAL_HOST} is no longer in the upstream servers list (${upstreamServers.join(', ')})`);
}
fixes.servers_canonicalized = upstreamServers.length;
doc.servers = [{ url: SERVER_URL, description: 'Production server' }];

// fixes 3 and 4: docs-site markup in descriptions
function lowerMarkup(text) {
  let out = text.replace(
    /^([ \t]*):::[a-z]+\{([^}\n]*)\}[ \t]*\n([\s\S]*?)\n[ \t]*:::[ \t]*$/gm,
    (match, indent, attrs, body) => {
      fixes.description_admonitions_lowered++;
      const title = (attrs.match(/title="([^"]*)"/) || [])[1] || 'Note';
      const flat = body.split('\n').map((l) => l.trim()).join(' ').replace(/\s+/g, ' ').trim();
      return `${indent}**${title}:** ${flat}`;
    }
  );
  out = out.replace(/^(#{1,6} .*?)[ \t]*\{#[A-Za-z0-9_-]+\}[ \t]*$/gm, (match, heading) => {
    fixes.description_heading_anchors_stripped++;
    return heading;
  });
  return out;
}

function walk(node) {
  if (Array.isArray(node)) {
    node.forEach(walk);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'description' && typeof value === 'string') node[key] = lowerMarkup(value);
    else walk(value);
  }
}
walk(doc);

// anything the fixes above should have removed is unfixable if it is still there
const leftovers = [];
(function scan(node, at) {
  if (Array.isArray(node)) {
    node.forEach((v, i) => scan(v, `${at}/${i}`));
    return;
  }
  if (node === null || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'description' && typeof value === 'string') {
      if (/^[ \t]*:::/m.test(value)) leftovers.push(`${at}/description: admonition directive`);
      if (/^#{1,6} .*\{#[A-Za-z0-9_-]+\}[ \t]*$/m.test(value)) leftovers.push(`${at}/description: heading anchor`);
    } else {
      scan(value, `${at}/${key}`);
    }
  }
})(doc, '');
for (const l of leftovers) errors.push(`unfixable markup left at ${l}`);

try {
  await SwaggerParser.validate(structuredClone(doc));
} catch (err) {
  errors.push(`cleaned spec failed validation - ${err.message}`);
}

if (errors.length > 0) {
  console.error(`FAILED with ${errors.length} error(s), nothing written:`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}

const cleaned = JSON.stringify(doc, null, 2) + '\n';
const report = {
  source: {
    filename: SPEC_FILE,
    sha256: crypto.createHash('sha256').update(raw).digest('hex')
  },
  cleaned: {
    filename: `cleaned/${SPEC_FILE}`,
    sha256: crypto.createHash('sha256').update(cleaned).digest('hex'),
    server: SERVER_URL,
    paths: Object.keys(doc.paths).length
  },
  fixes
};

fs.mkdirSync(cleanedDir, { recursive: true });
fs.writeFileSync(path.join(cleanedDir, SPEC_FILE), cleaned);
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');

console.log(`Cleaned spec written to ${path.join(cleanedDir, SPEC_FILE)} - validation passed`);
for (const [name, count] of Object.entries(fixes)) console.log(`  ${String(count).padStart(4)}  ${name}`);
