#!/usr/bin/env node

// Guards the stability of the user surface between provider versions.
//
// provider-dev/config/all_services.csv is the durable, checked-in record of
// every operation mapping (operation -> service.resource.method, SQL verb,
// objectKey). This script compares the working copy against a baseline (the
// committed version by default) and classifies every difference:
//
//   added      operation newly mapped                          - allowed
//   removed    operation no longer mapped                      - BREAKING
//   moved      same operation, different resource or method    - BREAKING
//   reverbed   same operation, different SQL verb              - BREAKING
//   rekeyed    same operation, different objectKey             - BREAKING
//              (changes the row shape of the result)
//
// Breaking differences fail the run (exit 1) unless --allow-breaking is
// passed (make check-mappings ALLOW_BREAKING=1), which is the explicit,
// reviewed path for an intended breaking release. Read-only in every mode.
//
// Usage:
//   node provider-dev/scripts/check_mappings.mjs
//     [--baseline <git ref>]   default HEAD
//     [--baseline-file <csv>]  compare against a file instead of a git ref
//     [--allow-breaking]

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { parseCsv } from './lib/csv.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const csvRel = 'provider-dev/config/all_services.csv';
const csvPath = path.join(repoRoot, csvRel);

const args = process.argv.slice(2);
const getArg = (flag) => {
  const i = args.indexOf(flag);
  return i !== -1 ? args[i + 1] : null;
};
const allowBreaking = args.includes('--allow-breaking');
const baselineRef = getArg('--baseline') || 'HEAD';
const baselineFile = getArg('--baseline-file');

function load(text, label) {
  const rows = parseCsv(text);
  const col = Object.fromEntries(rows[0].map((h, i) => [h, i]));
  for (const required of ['filename', 'path', 'verb', 'stackql_resource_name', 'stackql_method_name', 'stackql_verb', 'stackql_object_key']) {
    if (!(required in col)) {
      console.error(`${label}: missing expected CSV column ${required}`);
      process.exit(1);
    }
  }
  const map = new Map();
  for (const row of rows.slice(1)) {
    const resource = row[col.stackql_resource_name];
    if (!resource || resource === 'skip_this_resource') continue;
    const service = row[col.filename].replace(/\.ya?ml$/, '');
    map.set(`${row[col.verb].toUpperCase()} ${row[col.path]}`, {
      service,
      target: `${service}.${resource}.${row[col.stackql_method_name]}`,
      sqlVerb: row[col.stackql_verb],
      objectKey: row[col.stackql_object_key] || ''
    });
  }
  return map;
}

if (!fs.existsSync(csvPath)) {
  console.error(`Error: ${csvRel} not found - run make mappings first`);
  process.exit(1);
}

let baselineText;
let baselineLabel;
if (baselineFile) {
  baselineText = fs.readFileSync(path.resolve(baselineFile), 'utf8');
  baselineLabel = baselineFile;
} else {
  baselineLabel = `${baselineRef}:${csvRel}`;
  try {
    baselineText = execFileSync('git', ['show', `${baselineRef}:${csvRel}`], {
      cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (err) {
    console.log(`No baseline at ${baselineLabel} (${String(err.stderr || err.message).trim().split('\n')[0]})`);
    console.log('Nothing to compare against - treating every mapping as new.');
    process.exit(0);
  }
}

const baseline = load(baselineText, baselineLabel);
const current = load(fs.readFileSync(csvPath, 'utf8'), csvRel);

const added = [];
const breaking = [];
for (const [op, cur] of current) {
  const base = baseline.get(op);
  if (!base) {
    added.push(`${op} -> ${cur.target} (${cur.sqlVerb})`);
    continue;
  }
  if (base.target !== cur.target) breaking.push(`moved     ${op}: ${base.target} -> ${cur.target}`);
  if (base.sqlVerb !== cur.sqlVerb) breaking.push(`reverbed  ${op} (${cur.target}): ${base.sqlVerb} -> ${cur.sqlVerb}`);
  if (base.objectKey !== cur.objectKey) breaking.push(`rekeyed   ${op} (${cur.target}): "${base.objectKey}" -> "${cur.objectKey}"`);
}
for (const [op, base] of baseline) {
  if (!current.has(op)) breaking.push(`removed   ${op}: was ${base.target} (${base.sqlVerb})`);
}

const resources = (map) => new Set([...map.values()].map((m) => m.target.split('.').slice(0, 2).join('.')));
const baseResources = resources(baseline);
const curResources = resources(current);
const newResources = [...curResources].filter((r) => !baseResources.has(r)).sort();
const lostResources = [...baseResources].filter((r) => !curResources.has(r)).sort();

console.log(`Mapping check against ${baselineLabel}`);
console.log(`  baseline: ${baseline.size} mapped operations, ${baseResources.size} resources`);
console.log(`  current:  ${current.size} mapped operations, ${curResources.size} resources`);
console.log(`  added: ${added.length}, breaking: ${breaking.length}`);
if (newResources.length > 0) console.log(`  new resources: ${newResources.join(', ')}`);
if (lostResources.length > 0) console.log(`  removed resources: ${lostResources.join(', ')}`);
if (added.length > 0) {
  console.log('\nAdded (non-breaking):');
  for (const a of added) console.log(`  ${a}`);
}
if (breaking.length > 0) {
  console.log('\nBreaking:');
  for (const b of breaking) console.log(`  ${b}`);
  if (!allowBreaking) {
    console.error(`\nFAILED: ${breaking.length} breaking mapping change(s). Revert them, or re-run with`);
    console.error('ALLOW_BREAKING=1 (--allow-breaking) to accept an intended breaking release.');
    process.exit(1);
  }
  console.log('\nBreaking changes accepted (--allow-breaking).');
} else {
  console.log('\nNo breaking mapping changes.');
}
