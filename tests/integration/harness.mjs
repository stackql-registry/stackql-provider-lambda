// Shared harness for the integration runner and probe.mjs: locates the
// stackql binary, materialises a test copy of the generated provider with
// the server URL pointed at the mock, and runs SQL through `stackql exec`.
//
// The provider's server is the literal https://cloud.lambda.ai/api/v1 and
// cannot address the mock, so a TEST COPY of provider-dev/openapi is written
// to tests/integration/.registry-tmp (gitignored, recreated each run) with
// the server URL rewritten. provider-dev/** is never modified.

import { spawn } from 'child_process';
import { existsSync, rmSync, cpSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';
import { EXPECTED_TOKEN, PREFIX } from './mock_lambda_server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '..', '..');
export const PROVIDER = 'lambda';
export const API_BASE = 'https://cloud.lambda.ai/api/v1';

// Binary resolution: $STACKQL, ./stackql(.exe), then PATH
export function findStackql() {
  if (process.env.STACKQL) return process.env.STACKQL;
  const local = path.join(repoRoot, process.platform === 'win32' ? 'stackql.exe' : 'stackql');
  if (existsSync(local)) return local;
  return 'stackql';
}

export function registryArg(regDir) {
  const regPath = regDir.split(path.sep).join('/');
  return JSON.stringify({ url: `file://${regPath}`, localDocRoot: regPath, verifyConfig: { nopVerify: true } });
}

export function buildTestRegistry(port) {
  const srcDir = path.join(repoRoot, 'provider-dev', 'openapi');
  const tmpDir = path.join(here, '.registry-tmp');
  rmSync(tmpDir, { recursive: true, force: true });
  cpSync(srcDir, tmpDir, { recursive: true });
  const servicesDir = path.join(tmpDir, 'src', PROVIDER, 'v00.00.00000', 'services');
  const base = `http://127.0.0.1:${port}${PREFIX}`;
  for (const f of readdirSync(servicesDir)) {
    if (!f.endsWith('.yaml')) continue;
    const fp = path.join(servicesDir, f);
    const doc = yaml.load(readFileSync(fp, 'utf8'));
    if (doc.servers?.[0]?.url !== API_BASE) throw new Error(`${f}: expected the literal server ${API_BASE}, found ${doc.servers?.[0]?.url}`);
    doc.servers[0].url = base;
    writeFileSync(fp, yaml.dump(doc, { lineWidth: -1, noRefs: true }));
  }
  return tmpDir;
}

// `omnisdk: ... <method> needs <input>` is the stackql v1.0+ (omnisdk) missing-input refusal
const ERRISH = /http response status code: [45]|error|panic|FindRoute|no matching operation|cannot find matching operation|disallowed|cannot find any viable servers|not supported|required param not supplied|omnisdk: .* needs \w+/i;

// stackql --output json renders every scalar as a string ("true", "60");
// normalise so assertions can compare typed values
const typed = (v) => (v === 'true' ? true : v === 'false' ? false : (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) ? Number(v) : v);

// IMPORTANT: async (spawn, not spawnSync) - the mock server runs on this
// process's event loop, so a synchronous wait for stackql deadlocks.
export function makeRunSql(registry, { verbose = false, extraArgs = [] } = {}) {
  const bin = findStackql();
  return function runSql(sql, envOverrides = {}, statementArgs = []) {
    return new Promise((resolve) => {
      const env = { ...process.env, LAMBDA_CLOUD_API_KEY: EXPECTED_TOKEN, ...envOverrides };
      for (const [k, v] of Object.entries(envOverrides)) if (v === undefined) delete env[k];
      const child = spawn(bin, [`--registry=${registry}`, ...extraArgs, ...statementArgs, 'exec', sql, '--output', 'json'], { cwd: repoRoot, env });
      let stdout = '', stderr = '';
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      const timer = setTimeout(() => child.kill(), 120000);
      child.on('error', (e) => { clearTimeout(timer); resolve({ rows: null, err: String(e), stdout: '', stderr: String(e) }); });
      child.on('close', () => {
        clearTimeout(timer);
        stdout = stdout.trim();
        stderr = stderr.trim();
        if (verbose) console.log(`    sql: ${sql}\n    out: ${stdout.slice(0, 400)}${stderr ? `\n    err: ${stderr.slice(0, 400)}` : ''}`);
        if (ERRISH.test(stderr)) return resolve({ rows: null, err: stderr, stdout, stderr });
        if (!stdout) return resolve({ rows: [], err: null, stdout, stderr });
        try {
          const parsed = JSON.parse(stdout);
          const rows = Array.isArray(parsed)
            ? parsed.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typed(v)])))
            : parsed ?? []; // literal null for zero rows
          resolve({ rows, err: null, stdout, stderr });
        } catch {
          // DML status text
          resolve({ rows: [{ _text: stdout }], err: ERRISH.test(stdout) ? stdout : null, stdout, stderr });
        }
      });
    });
  };
}
