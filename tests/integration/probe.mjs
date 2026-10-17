#!/usr/bin/env node

// Developer probe: start the mock Lambda Cloud API, materialise the test
// registry (as run_integration_tests.mjs does) and run the SQL statements
// given on the command line, printing stackql's stdout/stderr and the wire
// calls the mock saw for each. Handy when a binding misbehaves.
//
// Usage: npm run probe -- "SELECT ..." "EXEC ..." [--env KEY=VALUE ...] [--unset KEY] [--arg --http.response.pageLimit=2]

import { startMockServer } from './mock_lambda_server.mjs';
import { buildTestRegistry, registryArg, makeRunSql, findStackql } from './harness.mjs';

const args = process.argv.slice(2);
const sqls = [];
const envOverrides = {};
const extraArgs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--env') { const [k, ...v] = args[++i].split('='); envOverrides[k] = v.join('='); }
  else if (args[i] === '--unset') { envOverrides[args[++i]] = undefined; }
  else if (args[i] === '--arg') { extraArgs.push(args[++i]); }
  else sqls.push(args[i]);
}
if (sqls.length === 0) {
  console.error('usage: npm run probe -- "SELECT ..." ["EXEC ..."] [--env KEY=VALUE] [--unset KEY] [--arg <stackql flag>]');
  process.exit(2);
}

const { server, port, log } = await startMockServer();
const runSql = makeRunSql(registryArg(buildTestRegistry(port)), { extraArgs });
console.log(`mock Lambda Cloud API on 127.0.0.1:${port}, stackql: ${findStackql()}`);

try {
  for (const sql of sqls) {
    const mark = log.length;
    const { stdout, stderr } = await runSql(sql, envOverrides);
    console.log(`\n=== ${sql}`);
    console.log(`stdout: ${stdout.slice(0, 1500)}`);
    if (stderr) console.log(`stderr: ${stderr.slice(0, 800)}`);
    for (const e of log.slice(mark)) console.log(`wire: ${e.method} ${e.path} query=${JSON.stringify(e.query)} ct=${e.contentType} body=${JSON.stringify(e.body)}`);
  }
} finally {
  server.close();
}
