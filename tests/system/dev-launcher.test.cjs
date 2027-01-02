/* global __dirname */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const projectPackage = path.join(root, 'package.json');
const launcherSource = path.join(root, 'scripts/start-dev.mjs');

const fakeExpoCli = `#!/usr/bin/env node
const fs = require('node:fs');
fs.writeFileSync(process.env.FAKE_EXPO_OUTPUT, JSON.stringify({
  argv: process.argv.slice(2),
  cwd: process.cwd(),
  apiUrl: process.env.EXPO_PUBLIC_API_URL === undefined ? null : process.env.EXPO_PUBLIC_API_URL,
  packagerHostname: process.env.REACT_NATIVE_PACKAGER_HOSTNAME === undefined ? null : process.env.REACT_NATIVE_PACKAGER_HOSTNAME,
  devApiUrl: process.env.EXPO_PUBLIC_DEV_API_URL === undefined ? null : process.env.EXPO_PUBLIC_DEV_API_URL,
  noDotenv: process.env.EXPO_NO_DOTENV === undefined ? null : process.env.EXPO_NO_DOTENV,
}));
process.exit(Number(process.env.FAKE_EXPO_EXIT || 0));
`;

const fakeTailscale = `#!/bin/sh
if [ -n "$FAKE_TAILSCALE_LOG" ]; then printf '%s\\n' "$*" >> "$FAKE_TAILSCALE_LOG"; fi
case "$FAKE_TAILSCALE_MODE" in
  fail) exit 1 ;;
  sleep) sleep 30; exit 0 ;;
esac
if [ -n "$FAKE_TAILSCALE_IP" ]; then printf '%s\\n' "$FAKE_TAILSCALE_IP"; fi
exit 0
`;

function createScratch() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-launcher-'));
  const project = path.join(base, 'project');
  const home = path.join(base, 'home');
  const bin = path.join(base, 'bin');
  fs.mkdirSync(path.join(project, 'scripts'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.copyFileSync(projectPackage, path.join(project, 'package.json'));
  if (fs.existsSync(launcherSource)) {
    fs.copyFileSync(launcherSource, path.join(project, 'scripts/start-dev.mjs'));
  }
  const expoDir = path.join(project, 'node_modules/expo');
  fs.mkdirSync(path.join(expoDir, 'bin'), { recursive: true });
  fs.writeFileSync(
    path.join(expoDir, 'package.json'),
    JSON.stringify({ name: 'expo', version: '0.0.0-fake', bin: { expo: 'bin/cli' } }),
  );
  fs.writeFileSync(path.join(expoDir, 'bin/cli'), fakeExpoCli);
  fs.writeFileSync(path.join(bin, 'tailscale'), fakeTailscale, { mode: 0o755 });
  return {
    base,
    project,
    home,
    bin,
    expoOutput: path.join(base, 'expo-output.json'),
    tailscaleLog: path.join(base, 'tailscale.log'),
  };
}

function runDev(scratch, { args = [], env = {} } = {}) {
  const childEnv = {
    PATH: `${scratch.bin}${path.delimiter}${process.env.PATH}`,
    HOME: scratch.home,
    TMPDIR: scratch.base,
    NO_COLOR: '1',
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
    FAKE_EXPO_OUTPUT: scratch.expoOutput,
    FAKE_TAILSCALE_LOG: scratch.tailscaleLog,
    ...env,
  };
  const started = Date.now();
  const result = spawnSync('npm', ['run', 'dev', '--', ...args], {
    cwd: scratch.project,
    env: childEnv,
    encoding: 'utf8',
    timeout: 60_000,
  });
  return {
    ...result,
    elapsed: Date.now() - started,
    expo: fs.existsSync(scratch.expoOutput)
      ? JSON.parse(fs.readFileSync(scratch.expoOutput, 'utf8'))
      : null,
    tailscaleCalls: fs.existsSync(scratch.tailscaleLog)
      ? fs.readFileSync(scratch.tailscaleLog, 'utf8').trim().split('\n').filter(Boolean)
      : [],
  };
}

function snapshot(dir) {
  const entries = [];
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      const relative = path.relative(dir, full);
      if (entry.isDirectory()) {
        entries.push(`${relative}/`);
        walk(full);
      } else if (entry.isSymbolicLink()) {
        entries.push(`${relative} -> ${fs.readlinkSync(full)}`);
      } else {
        const digest = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        entries.push(`${relative} ${digest}`);
      }
    }
  };
  walk(dir);
  return entries.sort();
}

function withScratch(t) {
  const scratch = createScratch();
  t.after(() => fs.rmSync(scratch.base, { recursive: true, force: true }));
  return scratch;
}

test('explicit API URL and packager hostname are kept exactly and args are forwarded', t => {
  const scratch = withScratch(t);
  const result = runDev(scratch, {
    args: ['--clear', '--port', '8087'],
    env: {
      EXPO_PUBLIC_API_URL: 'http://192.168.1.50:8443/api',
      REACT_NATIVE_PACKAGER_HOSTNAME: '192.168.1.50',
    },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(result.expo.argv, ['start', '--clear', '--port', '8087']);
  assert.equal(result.expo.apiUrl, 'http://192.168.1.50:8443/api');
  assert.equal(result.expo.devApiUrl, 'http://192.168.1.50:8443/api');
  assert.equal(result.expo.packagerHostname, '192.168.1.50');
  assert.equal(result.expo.noDotenv, '1');
  assert.deepEqual(result.tailscaleCalls, []);
});

test('defaults to the Tailscale IPv4 on Docker port 8000', t => {
  const scratch = withScratch(t);
  const result = runDev(scratch, {
    env: { FAKE_TAILSCALE_IP: '100.95.37.127' },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(result.expo.argv, ['start']);
  assert.equal(result.expo.apiUrl, 'http://100.95.37.127:8000/api');
  assert.equal(result.expo.devApiUrl, 'http://100.95.37.127:8000/api');
  assert.equal(result.expo.packagerHostname, '100.95.37.127');
  assert.equal(result.expo.noDotenv, '1');
  assert.deepEqual(result.tailscaleCalls, ['ip -4']);
});

test('explicit API URL still uses Tailscale only for the Metro hostname', t => {
  const scratch = withScratch(t);
  const result = runDev(scratch, {
    env: {
      EXPO_PUBLIC_API_URL: 'http://127.0.0.1:8000/api',
      FAKE_TAILSCALE_IP: '100.101.102.103',
    },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.expo.apiUrl, 'http://127.0.0.1:8000/api');
  assert.equal(result.expo.packagerHostname, '100.101.102.103');
  assert.deepEqual(result.tailscaleCalls, ['ip -4']);
});

test('explicit packager hostname is preserved when the API URL is derived', t => {
  const scratch = withScratch(t);
  const result = runDev(scratch, {
    env: {
      REACT_NATIVE_PACKAGER_HOSTNAME: 'my.metro.test',
      FAKE_TAILSCALE_IP: '100.64.0.1',
    },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.expo.apiUrl, 'http://100.64.0.1:8000/api');
  assert.equal(result.expo.packagerHostname, 'my.metro.test');
});

test('falls back to loopback when Tailscale is unavailable', t => {
  const scratch = withScratch(t);
  const result = runDev(scratch, { env: { FAKE_TAILSCALE_MODE: 'fail' } });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.expo.apiUrl, 'http://127.0.0.1:8000/api');
  assert.equal(result.expo.packagerHostname, null);
  assert.deepEqual(result.tailscaleCalls, ['ip -4']);
});

test('ignores Tailscale output outside the CGNAT block', t => {
  const scratch = withScratch(t);
  const result = runDev(scratch, { env: { FAKE_TAILSCALE_IP: '203.0.113.9' } });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.expo.apiUrl, 'http://127.0.0.1:8000/api');
  assert.equal(result.expo.packagerHostname, null);
});

test('bounds the Tailscale probe with a short timeout', t => {
  const scratch = withScratch(t);
  const result = runDev(scratch, { env: { FAKE_TAILSCALE_MODE: 'sleep' } });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.expo.apiUrl, 'http://127.0.0.1:8000/api');
  assert.ok(result.elapsed < 20_000, `launcher took ${result.elapsed}ms`);
});

test('rejects unsafe explicit API URLs without launching Expo', async t => {
  for (const url of [
    'http://144.91.101.243:8000/api',
    'https://api.example.test/api',
    'ftp://example.test/api',
    'https://user:pass@example.test/api',
    'https://example.test/api?token=secret',
    'not a url',
    '',
  ]) {
    await t.test(url || '(empty)', () => {
      const scratch = withScratch(t);
      const result = runDev(scratch, { env: { EXPO_PUBLIC_API_URL: url } });
      assert.notEqual(result.status, 0);
      assert.equal(result.expo, null);
      assert.match(
        result.stderr,
        /EXPO_PUBLIC_API_URL/,
        `expected actionable message, got: ${result.stderr}`,
      );
    });
  }
});

test('propagates the Expo exit code', t => {
  const scratch = withScratch(t);
  const result = runDev(scratch, { env: { FAKE_EXPO_EXIT: '7', FAKE_TAILSCALE_IP: '100.95.37.127' } });
  assert.equal(result.status, 7);
});

test('creates no dotenv files and leaves project files untouched', t => {
  const scratch = withScratch(t);
  const before = snapshot(scratch.project);
  assert.ok(!fs.existsSync(path.join(scratch.project, '.env')));
  const result = runDev(scratch, { env: { FAKE_TAILSCALE_IP: '100.95.37.127' } });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(snapshot(scratch.project), before);
  assert.ok(!fs.existsSync(path.join(scratch.project, '.env')));
});
