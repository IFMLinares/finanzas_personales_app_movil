#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TAILSCALE_TIMEOUT_MS = 1200;
const DOCKER_API_PORT = '8000';
const LOOPBACK_ORIGIN = `http://127.0.0.1:${DOCKER_API_PORT}/api`;
const CGNAT_PATTERN = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.(\d{1,3})\.(\d{1,3})$/;

// Keep in step with api/apiBaseUrl.ts, which enforces the same rule inside the app.
const LOCAL_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2})$/;

function fail(message) {
  process.stderr.write(`start-dev: ${message}\n`);
  process.exit(1);
}

function originProblem(value) {
  if (typeof value !== 'string' || value.length === 0) return 'it is empty';
  if (value.trim() !== value) return 'it has surrounding whitespace';
  let url;
  try {
    url = new URL(value);
  } catch {
    return 'it is not an absolute URL';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'it must use http:// or https://';
  if (url.username || url.password) return 'it must not include credentials';
  if (url.search) return 'it must not include a query string';
  if (url.hash) return 'it must not include a fragment';
  if (!url.hostname) return 'it must include a host';
  if (!LOCAL_HOST.test(url.hostname)) return 'development only connects to a local backend, never to a remote server';
  return null;
}

function firstCgnatAddress(output) {
  for (const line of output.split(/\r?\n/)) {
    const candidate = line.trim();
    const match = CGNAT_PATTERN.exec(candidate);
    if (!match) continue;
    if (match.slice(2).every(octet => Number(octet) <= 255)) return candidate;
  }
  return null;
}

function detectTailscaleIp() {
  return new Promise(resolve => {
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    let probe;
    try {
      probe = spawn('tailscale', ['ip', '-4'], {
        stdio: ['ignore', 'pipe', 'ignore'],
        shell: false,
      });
    } catch {
      return finish(null);
    }

    let stdout = '';
    probe.stdout.setEncoding('utf8');
    probe.stdout.on('data', chunk => {
      stdout += chunk;
    });
    probe.on('error', () => finish(null));
    probe.on('close', code => finish(code === 0 ? firstCgnatAddress(stdout) : null));

    const timer = setTimeout(() => {
      probe.kill('SIGKILL');
      finish(null);
    }, TAILSCALE_TIMEOUT_MS);
    timer.unref?.();
    probe.on('close', () => clearTimeout(timer));
  });
}

function resolveExpoCli() {
  const requireFromProject = createRequire(path.join(projectRoot, 'package.json'));
  try {
    const packagePath = requireFromProject.resolve('expo/package.json');
    const metadata = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    const bin =
      typeof metadata.bin === 'string' ? metadata.bin : metadata.bin && metadata.bin.expo;
    if (typeof bin === 'string' && bin.length > 0) {
      const cliPath = path.resolve(path.dirname(packagePath), bin);
      if (fs.existsSync(cliPath)) return cliPath;
    }
  } catch {
    return null;
  }
  return null;
}

const explicitOrigin = process.env.EXPO_PUBLIC_API_URL;
let apiOrigin = null;
if (explicitOrigin !== undefined) {
  const problem = originProblem(explicitOrigin);
  if (problem) {
    fail(
      `EXPO_PUBLIC_API_URL is invalid: ${problem}. ` +
        `Unset it to use the local Docker API automatically, or set an absolute local http(s) origin ` +
        `without credentials, query, or fragment (for example ${LOOPBACK_ORIGIN}).`,
    );
  }
  apiOrigin = explicitOrigin;
}

const explicitPackagerHostname = process.env.REACT_NATIVE_PACKAGER_HOSTNAME;
const hasPackagerHostname =
  typeof explicitPackagerHostname === 'string' && explicitPackagerHostname.length > 0;

const needsTailscale = apiOrigin === null || !hasPackagerHostname;
const tailscaleIp = needsTailscale ? await detectTailscaleIp() : null;

if (apiOrigin === null) {
  apiOrigin = tailscaleIp
    ? `http://${tailscaleIp}:${DOCKER_API_PORT}/api`
    : LOOPBACK_ORIGIN;
}

const childEnv = {
  ...process.env,
  EXPO_PUBLIC_API_URL: apiOrigin,
  // The app reads this one in development: the environment file cannot override it.
  EXPO_PUBLIC_DEV_API_URL: apiOrigin,
  EXPO_NO_DOTENV: '1',
};
if (!hasPackagerHostname) {
  if (tailscaleIp) childEnv.REACT_NATIVE_PACKAGER_HOSTNAME = tailscaleIp;
  else delete childEnv.REACT_NATIVE_PACKAGER_HOSTNAME;
}

const cliPath = resolveExpoCli();
if (!cliPath) {
  fail('Expo CLI was not found in this project. Run "npm ci" and retry.');
}

process.stderr.write(`start-dev: Expo API origin ${apiOrigin} (EXPO_NO_DOTENV=1)\n`);

try {
  await fetch(apiOrigin, { signal: AbortSignal.timeout(1500) });
} catch {
  process.stderr.write(
    `start-dev: the local backend is not answering at ${apiOrigin}. Start it with "docker compose up -d" in the backend folder.\n`,
  );
}

const child = spawn(process.execPath, [cliPath, 'start', ...process.argv.slice(2)], {
  cwd: projectRoot,
  env: childEnv,
  stdio: 'inherit',
});

child.on('error', error => {
  fail(`could not start Expo: ${error.message}`);
});

child.on('close', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code === null ? 1 : code);
});
