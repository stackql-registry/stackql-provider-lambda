#!/usr/bin/env node

// Lowers the OpenAPI 3.1 constructs in the split service specs
// (provider-dev/source/*.yaml) to their OpenAPI 3.0 equivalents, in place,
// before `normalize`. The upstream Lambda Cloud spec is OpenAPI 3.1.0; the
// stackql document loader is 3.0 based and rejects 3.1-only schema forms.
//
// Rewrites (each counted and reported per file):
//   1. nullable unions  anyOf: [X, {type: 'null'}]  -> X, nullable: true
//                       (the form the upstream generator uses for every
//                       optional-and-nullable property, e.g. page_token)
//   2. type arrays      type: [string, 'null']      -> type: string, nullable: true
//                       type: 'null'                -> nullable: true (type dropped)
//   3. const            const: x                    -> enum: [x]
//   4. examples         examples: [a, ...]          -> example: a (schema objects only)
//   5. numeric exclusiveMinimum / exclusiveMaximum -> minimum / maximum plus
//                       the 3.0 boolean form
//   6. prefixItems      tuple arrays                -> items: { type: string }
//   7. openapi          3.1.x                       -> 3.0.3
//
// Validates every rewritten document for leftover 3.1 constructs and fails
// without writing anything if any remain. Idempotent: a second run is a no-op.
//
// Usage: node provider-dev/scripts/pre_normalize.mjs [--api-dir provider-dev/source]

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const dirIdx = args.indexOf('--api-dir');
const apiDir = dirIdx !== -1 ? path.resolve(args[dirIdx + 1]) : path.join(repoRoot, 'provider-dev', 'source');

const TARGET_OPENAPI = '3.0.3';
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Keys whose value is a map of arbitrary names to schemas/objects - the map
// itself is not a schema, so keyword rewrites must not apply to its keys
// (a property may legitimately be called "type", "const" or "examples").
const NAME_MAPS = new Set(['properties', 'patternProperties', 'schemas', 'parameters', 'headers', 'responses', 'requestBodies', 'securitySchemes', 'examples', 'paths', 'content', 'callbacks', 'links']);

function lower(node, stats, inNameMap = false) {
  if (Array.isArray(node)) {
    for (const item of node) lower(item, stats);
    return;
  }
  if (!isObject(node)) return;

  if (!inNameMap) {
    for (const kw of ['anyOf', 'oneOf']) {
      if (!Array.isArray(node[kw])) continue;
      const isNull = (v) => isObject(v) && v.type === 'null' && Object.keys(v).length === 1;
      if (!node[kw].some(isNull)) continue;
      const rest = node[kw].filter((v) => !isNull(v));
      delete node[kw];
      node.nullable = true;
      if (rest.length === 1) {
        // a sibling keyword on the union (description, examples) wins over
        // the member's own
        for (const [k, v] of Object.entries(rest[0])) if (!(k in node)) node[k] = v;
      } else if (rest.length > 1) {
        node[kw] = rest;
      }
      stats.nullableUnions++;
    }

    if (Array.isArray(node.type)) {
      const nonNull = node.type.filter((t) => t !== 'null');
      if (node.type.includes('null')) node.nullable = true;
      if (nonNull.length === 0) {
        delete node.type;
      } else {
        if (nonNull.length > 1) stats.lossyTypeUnions.push(nonNull.join('|'));
        node.type = nonNull[0];
      }
      stats.typeArrays++;
    } else if (node.type === 'null') {
      delete node.type;
      node.nullable = true;
      stats.typeArrays++;
    }

    if (Array.isArray(node.prefixItems)) {
      delete node.prefixItems;
      if (!isObject(node.items)) node.items = { type: 'string' };
      stats.prefixItems++;
    }

    if ('const' in node && !isObject(node.const)) {
      if (!Array.isArray(node.enum)) node.enum = [node.const];
      delete node.const;
      stats.consts++;
    }

    // schema-level examples array (parameter/media-type `examples` is a
    // name map, which is valid 3.0 and left alone)
    if (Array.isArray(node.examples)) {
      if (!('example' in node) && node.examples.length > 0) node.example = node.examples[0];
      delete node.examples;
      stats.examples++;
    }

    for (const [kw, bound] of [['exclusiveMinimum', 'minimum'], ['exclusiveMaximum', 'maximum']]) {
      if (typeof node[kw] === 'number') {
        node[bound] = node[kw];
        node[kw] = true;
        stats.exclusiveBounds++;
      }
    }
  }

  for (const [key, value] of Object.entries(node)) {
    lower(value, stats, !inNameMap && NAME_MAPS.has(key) && isObject(value));
  }
}

function leftovers(node, found, p = '', inNameMap = false) {
  if (Array.isArray(node)) {
    node.forEach((item, i) => leftovers(item, found, `${p}/${i}`));
    return;
  }
  if (!isObject(node)) return;
  if (!inNameMap) {
    if (Array.isArray(node.type) || node.type === 'null') found.push(`${p}: type ${JSON.stringify(node.type)}`);
    for (const kw of ['anyOf', 'oneOf']) {
      if (Array.isArray(node[kw]) && node[kw].some((v) => isObject(v) && v.type === 'null')) found.push(`${p}: ${kw} with a null member`);
    }
    if (Array.isArray(node.prefixItems)) found.push(`${p}: prefixItems`);
    if ('const' in node && !isObject(node.const)) found.push(`${p}: const`);
    if (Array.isArray(node.examples)) found.push(`${p}: examples array`);
    if (typeof node.exclusiveMinimum === 'number' || typeof node.exclusiveMaximum === 'number') found.push(`${p}: numeric exclusive bound`);
    if (node.type === 'array' && !isObject(node.items)) found.push(`${p}: array without items`);
  }
  for (const [key, value] of Object.entries(node)) {
    leftovers(value, found, `${p}/${key}`, !inNameMap && NAME_MAPS.has(key) && isObject(value));
  }
}

const files = fs.existsSync(apiDir)
  ? fs.readdirSync(apiDir).filter((f) => /\.ya?ml$/.test(f)).sort()
  : [];
if (files.length === 0) {
  console.error(`Error: no service specs in ${apiDir} - run make split first`);
  process.exit(1);
}

const errors = [];
const outputs = [];
for (const file of files) {
  const filePath = path.join(apiDir, file);
  const doc = yaml.load(fs.readFileSync(filePath, 'utf8'));
  const stats = { nullableUnions: 0, typeArrays: 0, prefixItems: 0, consts: 0, examples: 0, exclusiveBounds: 0, lossyTypeUnions: [], openapi: '' };

  lower(doc, stats);
  if (typeof doc.openapi === 'string' && doc.openapi.startsWith('3.1')) {
    stats.openapi = `${doc.openapi} -> ${TARGET_OPENAPI}`;
    doc.openapi = TARGET_OPENAPI;
  }

  const found = [];
  leftovers(doc, found);
  if (typeof doc.openapi !== 'string' || !doc.openapi.startsWith('3.0')) found.push(`openapi version ${doc.openapi}`);
  for (const f of found) errors.push(`${file}${f.startsWith('/') ? '' : ': '}${f}`);
  outputs.push({ file, filePath, doc, stats });
}

if (errors.length > 0) {
  console.error(`FAILED with ${errors.length} leftover construct(s), nothing written:`);
  for (const e of errors.slice(0, 50)) console.error(`  ${e}`);
  if (errors.length > 50) console.error(`  ... and ${errors.length - 50} more`);
  process.exit(1);
}

for (const { file, filePath, doc, stats } of outputs) {
  fs.writeFileSync(filePath, yaml.dump(doc, { lineWidth: -1, noRefs: true }));
  const lossy = [...new Set(stats.lossyTypeUnions)];
  console.log(`${file}: ${stats.nullableUnions} nullable union(s), ${stats.typeArrays} type array(s), ${stats.prefixItems} prefixItems, ${stats.consts} const, ${stats.examples} examples, ${stats.exclusiveBounds} exclusive bound(s)${stats.openapi ? `, openapi ${stats.openapi}` : ''}${lossy.length ? `, lossy unions: ${lossy.join(', ')}` : ''}`);
}
console.log(`Pre-normalize complete: ${outputs.length} file(s) lowered to OpenAPI ${TARGET_OPENAPI}`);
