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
  const pendingStorage = new Map();
  const cache = new Map();
  const refreshClient = axios.create({ adapter: async config => {
    refreshes.push(config);
    return response(config, { access: 'replacement-access' });
  } });
  const boundaries = {
    axios: { __esModule: true, isCancel: axios.isCancel, default: {
      create: config => axios.create({ ...config, adapter: request => new Promise((resolve, reject) => {
        request.signal?.addEventListener('abort', () => reject(new axios.CanceledError('Intentional cancellation', request)), { once: true });
        requests.push({ config: request, reject, resolve: (data, status = 200) => resolve({ ...response(request, data), status }) });
      }) }),
      post: (...args) => refreshClient.post(...args),
    } },
    'react-native': { DeviceEventEmitter: { emit: (name, data) => events.push({ name, data }) } },
    'expo-secure-store': {
      getItemAsync: async key => { storageReads.push(key); return key.startsWith('vehicles.pending.') ? pendingStorage.get(key) || null : key === 'refreshToken' ? refreshToken : accessToken; },
      setItemAsync: async (key, value) => { storageWrites.push([key, value]); if (key === 'accessToken') accessToken = value; else if (key.startsWith('vehicles.pending.')) pendingStorage.set(key, value); },
      deleteItemAsync: async key => { storageWrites.push(['delete', key]); pendingStorage.delete(key); },
    },
    'expo-modules-core': { uuid: { v4: () => 'native-operation-key' } },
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
  return { service, services, hook, focus, blur, states, requests, events, redirects, storageReads, storageWrites, refreshes, logs, load, pendingStorage };
}

async function admitted(h, count = 1) {
  for (let tick = 0; tick < 50 && h.requests.length < count; tick++) await Promise.resolve();
  assert.equal(h.requests.length, count, 'Request must reach the fake adapter, never a network adapter');
  return h.requests[count - 1];
}

test('actual hook and service accept isolated DRF profile create/list/detail response fixtures', async () => {
  // Captured from the network-denying diagnose_profiles.py generator, not invented responses.
  const fixture = require('./backend-profiles.json');
  const h = harness();
  const operations = [
    [signal => h.service.create({ brand: 'Synthetic', model: 'Fixture' }, signal), fixture.created, 201],
    [signal => h.service.list(undefined, signal), fixture.listing, 200],
    [signal => h.service.get(String(fixture.created.id), signal), fixture.detail, 200],
  ];
  for (const [index, [operation, data, status]] of operations.entries()) {
    let accepted;
    const pending = h.hook.run(operation, value => { accepted = value; });
    (await admitted(h, index + 1)).resolve(data, status);
    await pending;
    assert.deepEqual(JSON.parse(JSON.stringify(accepted)), data);
    assert.equal(h.states[2], '');
  }
  h.blur();
});

for (const operation of ['list', 'create']) {
  test(`actual hook collection ${operation} 404 reports unavailable module, not a missing vehicle`, async () => {
    const h = harness();
    const pending = h.hook.run(signal => operation === 'list'
      ? h.service.list(undefined, signal)
      : h.service.create({ brand: 'Synthetic', model: 'Fixture' }, signal));
    const request = await admitted(h);
    assert.equal(request.config.url, '/vehicles/');
    request.reject(new axios.AxiosError('Not Found', 'ERR_BAD_REQUEST', request.config, null,
      { ...response(request.config), status: 404 }));
    await pending;
    assert.equal(h.states[2], 'El módulo de vehículos no está disponible en el servidor configurado. Revise la dirección de la API.');
    assertNoAuthEffects(h);
    h.blur();
  });
}

test('404 messaging distinguishes detail, nested and ambiguous request paths without exposing URLs', () => {
  const { vehicleError } = harness().load('utils/vehicleProfiles.ts');
  const message = (url, method = 'get') => vehicleError(new axios.AxiosError('Not Found', 'ERR_BAD_REQUEST',
    { url, method }, null, { status: 404 }));
  assert.equal(message('/vehicles/7/'), 'El vehículo no existe o ya no está disponible.');
  assert.equal(message('https://offline.invalid/api/vehicles/7/?token=never-display'), message('/vehicles/7/'));
  for (const url of ['/vehicles/7/events/', '/vehicles/7/maintenance-targets/', '/vehicles/7/events/2/', '/vehicles/7/summary/']) {
    assert.equal(message(url), 'El recurso de vehículos solicitado no está disponible en el servidor configurado.');
  }
  for (const url of [undefined, '/unknown/', 'not a url', '/vehicles/7/extra/unknown/']) {
    assert.equal(message(url), 'No se encontró el recurso solicitado. Revise la dirección de la API.');
  }
  assert.equal(message('/vehicles/', 'GET'), message('/api/vehicles/?page=2'));
  assert.equal(message('/vehicles/7/', 'post'), message(undefined));
  assert.equal(vehicleError({ response: { status: 404 } }), message(undefined));
  assert.equal(vehicleError({ response: { status: 403 } }), 'No tiene permiso para acceder a este vehículo.');
  assert.equal(vehicleError({ response: { status: 500 } }), 'No se pudo completar la operación del vehículo. Intente nuevamente.');
});

test('actual financial binding persists before authenticated Axios dispatch and replays a lost response unchanged', async () => {
  const h = harness();
  const { vehicleFinance, vehiclePending } = h.load('services/vehicleFinanceService.ts');
  const api = vehicleFinance(7);
  const scope = { user: 4, vehicle: 7, event: null };
  const payload = { category: 'fuel', date: '2026-09-30', odometer_km: 0, liters: '5.125', financial: { mode: 'new_expense', account: 1, category: 3, original_amount: '9999999999999.999999', original_currency: 'USD', ves_per_usd: '40.123456' } };
  const first = vehiclePending.submit(scope, 'create', payload, operation => api.execute(operation));
  const rejected = assert.rejects(() => first);
  const request = await admitted(h);
  assert.equal(h.pendingStorage.size, 1);
  assert.equal(request.config.headers.Authorization, 'Bearer original-access');
  assert.equal(request.config.headers['X-Vehicle-Rejection-Recovery'], '1');
  assert.equal(request.config.url, '/vehicles/7/events/');
  assert.equal(JSON.parse(request.config.data).financial.original_amount, '9999999999999.999999');
  request.reject(new axios.AxiosError('Response lost', 'ECONNABORTED', request.config));
  await rejected;
  const retry = vehiclePending.retry(scope, operation => api.execute(operation));
  const replay = await admitted(h, 2);
  assert.equal(replay.config.data, request.config.data);
  replay.resolve({ id: 12, vehicle: 7 });
  assert.equal((await retry).id, 12);
  assert.equal(h.pendingStorage.size, 0);
  h.blur();
});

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
