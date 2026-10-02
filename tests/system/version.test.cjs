/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const axios = require('axios');

const root = path.resolve(__dirname, '../..');
const apiBaseUrl = 'https://offline.invalid/api';

function harness() {
  const requests = [];
  const storageReads = [];
  const storageWrites = [];
  const refreshes = [];
  const redirects = [];
  const events = [];
  const cache = new Map();
  const response = (config, data = {}) => ({ config, data, status: 200, statusText: 'OK', headers: {} });
  const boundaries = {
    axios: {
      __esModule: true,
      isCancel: axios.isCancel,
      default: {
        create: config => axios.create({
          ...config,
          adapter: request => new Promise((resolve, reject) => {
            requests.push({
              config: request,
              resolve: data => resolve(response(request, data)),
              reject,
            });
          }),
        }),
        post: (...args) => {
          refreshes.push(args);
          return Promise.reject(new Error('Unexpected token refresh'));
        },
      },
    },
    'expo-secure-store': {
      getItemAsync: async key => {
        storageReads.push(key);
        return key === 'accessToken' ? 'stale-access' : 'stale-refresh';
      },
      setItemAsync: async (...args) => storageWrites.push(['set', ...args]),
      deleteItemAsync: async (...args) => storageWrites.push(['delete', ...args]),
    },
    'expo-router': { router: { replace: route => redirects.push(route) } },
    'react-native': { DeviceEventEmitter: { emit: (...args) => events.push(args) } },
  };
  const sandbox = {
    URL,
    process: { env: { EXPO_PUBLIC_API_URL: apiBaseUrl } },
    console: { log() {}, error() {} },
  };

  function load(relative) {
    const filename = path.resolve(root, relative);
    assert.ok(filename.startsWith(root + path.sep));
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const localRequire = name => {
      if (Object.hasOwn(boundaries, name)) return boundaries[name];
      const relativePath = name.startsWith('@/') ? name.slice(2) + '.ts'
        : name.startsWith('.') ? path.relative(root, path.resolve(path.dirname(filename), name + '.ts')) : null;
      assert.ok(relativePath, `Unexpected module blocked: ${name}`);
      return load(relativePath);
    };
    vm.runInNewContext(`(function(require, module, exports) {${source}\n})`, sandbox, { filename })(localRequire, module, module.exports);
    return module.exports;
  }

  return {
    service: load('services/systemService.ts').systemService,
    requests,
    storageReads,
    storageWrites,
    refreshes,
    redirects,
    events,
  };
}

async function admitted(h) {
  for (let tick = 0; tick < 50 && h.requests.length === 0; tick++) await Promise.resolve();
  assert.equal(h.requests.length, 1, 'Version request must reach the fake adapter');
  return h.requests[0];
}

function assertNoPrivateAuthEffects(h) {
  assert.deepEqual(h.storageReads, []);
  assert.deepEqual(h.storageWrites, []);
  assert.deepEqual(h.refreshes, []);
  assert.deepEqual(h.redirects, []);
  assert.deepEqual(h.events, []);
}

test('actual version service uses only the unauthenticated transport', async () => {
  const h = harness();
  const pending = h.service.checkAppVersion('android', '1.2.3');
  const request = await admitted(h);

  assert.equal(request.config.baseURL, apiBaseUrl);
  assert.equal(request.config.url, '/appversion/validate/');
  assert.equal(request.config.method, 'post');
  assert.deepEqual(JSON.parse(request.config.data), { plataforma: 'android', version_app: '1.2.3' });
  assert.equal(request.config.headers.get('Authorization'), undefined);
  assertNoPrivateAuthEffects(h);

  const body = { is_valid: true, must_update: false, info: { version_actual: '1.2.3' } };
  request.resolve(body);
  assert.deepEqual(await pending, body);
  assertNoPrivateAuthEffects(h);
});

for (const failure of ['401', 'network']) {
  test(`version ${failure} remains a caller-controlled error without private recovery`, async () => {
    const h = harness();
    const pending = h.service.checkAppVersion('ios', '1.0.0');
    const request = await admitted(h);
    const error = failure === '401'
      ? new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', request.config, null, { status: 401 })
      : new axios.AxiosError('Network Error', 'ERR_NETWORK', request.config);

    const rejected = assert.rejects(pending, candidate => candidate === error);
    request.reject(error);
    await rejected;
    assertNoPrivateAuthEffects(h);
  });
}
