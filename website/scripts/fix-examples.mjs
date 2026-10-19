#!/usr/bin/env node

// Provider-specific example rewrites for the generated docs. Runs after
// `generate-docs` and `sanitize-docs` (`make docs` does all three).
//
// docgen renders a generic example for every method; two of the Lambda
// provider's methods accept only a form the generic example does not show
// (verified against the mock and the live API, NOTES.md findings 6 and 8):
//
//   - restart / terminate take the instance ids as the named @instance_ids
//     argument, a JSON array literal sent as an array. docgen renders every
//     EXEC body as @@json, which does not satisfy a required body property.
//   - REPLACE of the firewall rules takes the complete rule list in SET;
//     docgen repeats the required body property in a WHERE clause.
//
// The rewrites are keyed on the exact generated text, so a docgen change
// cannot silently return the examples to the forms that do not work: the
// run fails when the count of rewrites is neither the expected number nor
// zero, and when it is zero but the @@json form is still present. Every
// other line is left byte-for-byte untouched; sanitize-docs.mjs stays the
// template's script.
//
// Usage: node website/scripts/fix-examples.mjs

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const docsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const EXPECTED_REWRITES = 3; // restart, terminate, firewall rules

let rewrites = 0;
function rewriteExamples(text) {
  let out = text.replace(
    /^EXEC (lambda\.instances\.instances\.(?:restart|terminate)) ?\n@@json=\n'\{\n"instance_ids": "\{\{ instance_ids \}\}"\n\}'\n;/gm,
    (m, method) => {
      rewrites++;
      return `EXEC /*+ SHOWRESULTS */ ${method}\n@instance_ids='["{{ instance_id }}", "{{ another_instance_id }}"]' --required, a JSON array of one or more instance IDs\n;`;
    }
  );
  out = out.replace(
    /^(REPLACE lambda\.firewall\.firewall_rules\nSET ?\n)data = '\{\{ data \}\}'\nWHERE ?\ndata = '\{\{ data \}\}' --required\n/gm,
    (m, head) => {
      rewrites++;
      return `${head}data = '[{"protocol": "{{ protocol }}", "port_range": [{{ from_port }}, {{ to_port }}], "source_network": "{{ source_network }}", "description": "{{ description }}"}]' --required, the complete rule list\n`;
    }
  );
  return out;
}

let filesChanged = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (entry.name.endsWith('.md') || entry.name.endsWith('.mdx')) {
      const before = fs.readFileSync(p, 'utf8');
      const after = rewriteExamples(before);
      if (after !== before) { fs.writeFileSync(p, after); filesChanged++; }
    }
  }
}

if (!fs.existsSync(docsDir)) {
  console.error(`fix-examples: ${docsDir} does not exist - run generate-docs first`);
  process.exit(1);
}
walk(docsDir);
console.log(`fix-examples: ${rewrites} example(s) rewritten across ${filesChanged} file(s)`);
if (rewrites !== EXPECTED_REWRITES && rewrites !== 0) {
  console.error(`fix-examples: expected ${EXPECTED_REWRITES} example rewrites (restart, terminate, firewall rules), made ${rewrites}`);
  process.exit(1);
}
if (rewrites === 0) {
  const probe = path.join(docsDir, 'services', 'instances', 'instances', 'index.md');
  if (fs.existsSync(probe) && /^@@json=/m.test(fs.readFileSync(probe, 'utf8'))) {
    console.error('fix-examples: the restart / terminate examples still use @@json - the rewrite no longer matches the generated text');
    process.exit(1);
  }
}
