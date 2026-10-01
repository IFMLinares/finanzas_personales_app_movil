/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const axios = require('axios');

const root = path.resolve(__dirname, '../..');
const page = { count: 0, next: null, previous: null, results: [] };
const response = (config, data = page) => ({ config, data, status: 200, statusText: 'OK', headers: {} });

function harness({ refreshToken = null } = {}) {
  let accessToken = 'original-access';
  const requests = [], events = [], redirects = [], storageReads = [], storageWrites = [], refreshes = [], logs = [];
  const states = [], effects = [], cleanups = [];
  const cache = new Map();
  const refreshClient = axios.create({ adapter: async config => {
    refreshes.push(config);
    return response(config, { access: 'replacement-access' });
  } });
  const boundaries = {
    axios: { __esModule: true, isCancel: axios.isCancel, default: {
      create: config => axios.create({ ...config, adapter: request => new Promise((resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(new axios.CanceledError('Intentional cancellation', request)), { once: true });
        requests.push({ config: request, reject, resolve: data => resolve(response(request, data)) });
      }) }),
      post: (...args) => refreshClient.post(...args),
    } },
    'react-native': { DeviceEventEmitter: { emit: (name, data) => events.push({ name, data }) } },
    'expo-secure-store': {
      getItemAsync: async key => { storageReads.push(key); return key === 'refreshToken' ? refreshToken : accessToken; },
      setItemAsync: async (key, value) => { storageWrites.push([key, value]); if (key === 'accessToken') accessToken = value; },
      deleteItemAsync: async key => storageWrites.push(['delete', key]),
    },
    'expo-router': {
      router: { replace: route => redirects.push(route) },
      useFocusEffect: effect => effects.push(effect),
    },
    // Only React's hook storage/lifecycle boundary is simulated; the production hook executes unchanged.
    react: {
      useCallback: callback => callback,
      useRef: current => ({ current }),
      useState: initial => {
        const index = states.length;
        states.push(typeof initial === 'function' ? initial() : initial);
        return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
      },
    },
  };
  const sandbox = {
    AbortController, URL,
    process: { env: { EXPO_PUBLIC_API_URL: 'https://offline.invalid/api' } },
    console: { log() {}, error: (...args) => logs.push(args) },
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
  const services = load('services/vehicleService.ts');
  const service = services.vehicleService;
  const hook = load('hooks/useVehicleRequest.ts').useVehicleRequest();
  const focus = () => effects.forEach(effect => cleanups.push(effect()));
  const blur = () => cleanups.splice(0).forEach(cleanup => cleanup?.());
  focus();
  return { service, services, hook, focus, blur, states, requests, events, redirects, storageReads, storageWrites, refreshes, logs };
}

async function admitted(h, count = 1) {
  for (let tick = 0; tick < 50 && h.requests.length < count; tick++) await Promise.resolve();
  assert.equal(h.requests.length, count, 'Request must reach the fake adapter, never a network adapter');
  return h.requests[count - 1];
}

function assertNoAuthEffects(h) {
  assert.equal(h.storageReads.includes('refreshToken'), false);
  assert.equal(h.refreshes.length, 0);
  assert.equal(h.redirects.length, 0);
  assert.equal(h.storageWrites.length, 0);
}

for (const action of ['blur', 'reset']) {
  test(`actual vehicle hook ${action} cancels Axios without a global connection event or stale success`, async () => {
    const h = harness();
    const successes = [];
    const pending = h.hook.run(signal => h.service.list(undefined, signal), () => successes.push('stale'));
    const first = await admitted(h);
    assert.equal(first.config.headers.Authorization, 'Bearer original-access');
    if (action === 'blur') h.blur();
    else h.hook.reset();
    assert.equal(first.config.signal.aborted, true);
    if (action === 'blur') h.focus();
    const replacement = h.hook.run(signal => h.service.list(undefined, signal), () => successes.push('current'));
    const second = await admitted(h, 2);
    second.resolve(page);
    await Promise.all([pending, replacement]);
    assert.deepEqual(successes, ['current']);
    assert.equal(h.states[1], false, 'Loading belongs to the replacement request');
    assert.equal(h.states[2], '', 'Canceled request must not set local error');
    assertNoAuthEffects(h);
    assert.equal(h.events.length, 0, 'Intentional cancellation must not emit a connection toast');
    assert.equal(h.logs.length, 0);
    h.blur();
  });
}

test('actual hook still emits a global connection event and local error on adapter network failure', async () => {
  const h = harness();
  let success = false;
  const pending = h.hook.run(signal => h.service.list(undefined, signal), () => { success = true; });
  const request = await admitted(h);
  request.reject(new axios.AxiosError('Network Error', 'ERR_NETWORK', request.config));
  await pending;
  assert.equal(success, false);
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0].name, 'global-connection-error');
  assert.match(h.states[2], /conexión/);
  assertNoAuthEffects(h);
  h.blur();
});

test('configless Axios cancellation remains the original rejection, not an interceptor TypeError', async () => {
  const h = harness();
  const cancellation = new axios.CanceledError();
  const pending = h.service.list();
  const rejected = assert.rejects(pending, error => error === cancellation && axios.isCancel(error));
  (await admitted(h)).reject(cancellation);
  await rejected;
  assert.equal(h.events.length, 0);
  assertNoAuthEffects(h);
  h.blur();
});

test('a real 401 without a refresh token still redirects and rejects without a network toast', async () => {
  const h = harness();
  const pending = h.service.list();
  const request = await admitted(h);
  const unauthorized = new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', request.config, null, { ...response(request.config), status: 401 });
  const rejected = assert.rejects(pending, error => error === unauthorized);
  request.reject(unauthorized);
  await rejected;
  assert.deepEqual(h.redirects, ['/(auth)/login']);
  assert.equal(h.storageReads.includes('refreshToken'), true);
  assert.equal(h.events.length, 0);
  assert.equal(h.refreshes.length, 0);
  h.blur();
});

test('a real 401 with a refresh token still refreshes and retries using fake adapters only', async () => {
  const h = harness({ refreshToken: 'offline-refresh' });
  const pending = h.service.list();
  const first = await admitted(h);
  first.reject(new axios.AxiosError('Unauthorized', 'ERR_BAD_REQUEST', first.config, null, { ...response(first.config), status: 401 }));
  const retried = await admitted(h, 2);
  assert.equal(retried.config.headers.Authorization, 'Bearer replacement-access');
  retried.resolve(page);
  assert.equal((await pending).count, 0);
  assert.equal(h.refreshes.length, 1);
  assert.equal(h.refreshes[0].url, 'https://offline.invalid/api/auth/refresh/');
  assert.deepEqual(h.storageWrites, [['accessToken', 'replacement-access']]);
  assert.equal(h.redirects.length, 0);
  assert.equal(h.events.length, 0);
  h.blur();
});

for (const factory of ['vehicleEvents', 'vehicleTargets']) {
  test(`actual ${factory} delete is retryable after failure and inert after blur cancellation`, async () => {
    const h = harness();
    const service = h.services[factory](7);
    let loaded = { id: 3, vehicle: 7 };
    const original = loaded;
    const first = h.hook.run(signal => service.remove(3, signal), () => { loaded = null; });
    const failed = await admitted(h);
    assert.equal(failed.config.method, 'delete');
    assert.equal(failed.config.url, `/vehicles/7/${factory === 'vehicleEvents' ? 'events' : 'maintenance-targets'}/3/`);
    failed.reject(new axios.AxiosError('Server error', 'ERR_BAD_RESPONSE', failed.config, null, { ...response(failed.config), status: 500 }));
    await first;
    assert.equal(loaded, original);
    assert.ok(h.states[2]);
    const second = h.hook.run(signal => service.remove(3, signal), () => { loaded = null; });
    const canceled = await admitted(h, 2);
    h.blur();
    await second;
    assert.equal(canceled.config.signal.aborted, true);
    assert.equal(loaded, original);
    assert.equal(h.events.length, 0);
    h.focus();
    const retry = h.hook.run(signal => service.remove(3, signal), () => { loaded = null; });
    (await admitted(h, 3)).resolve(null);
    await retry;
    assert.equal(loaded, null);
    h.blur();
  });
}
