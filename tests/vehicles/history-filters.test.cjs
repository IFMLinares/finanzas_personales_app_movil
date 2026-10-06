/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const axios = require('axios');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');

function actualServiceHarness(reply, baseURL = 'https://offline.invalid/api') {
  const calls = [];
  const adapter = async config => {
    calls.push({ url: config.url, method: config.method, signal: config.signal, authorization: config.headers?.Authorization });
    return { config, data: await reply(config), status: 200, statusText: 'OK', headers: {} };
  };
  const cache = new Map();
  const boundaries = {
    'react-native': { DeviceEventEmitter: { emit() {} } },
    'expo-router': { router: { replace() {} } },
    'expo-secure-store': {
      getItemAsync: async key => key === 'accessToken' ? 'offline-access' : null,
      setItemAsync: async () => {}, deleteItemAsync: async () => {},
    },
    axios: { __esModule: true, isCancel: axios.isCancel, default: {
      create: config => axios.create({ ...config, adapter }),
      post: () => { throw new Error('Refresh transport is forbidden'); },
    } },
  };
  function load(relative) {
    const filename = path.resolve(root, relative);
    assert.ok(filename.startsWith(root + path.sep));
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, {
      AbortController, URL, URLSearchParams,
      process: { env: { EXPO_PUBLIC_API_URL: baseURL } },
      console: { log() {}, error() {} },
    }, { filename })(name => {
      if (Object.hasOwn(boundaries, name)) return boundaries[name];
      const relativePath = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? path.relative(root, path.resolve(path.dirname(filename), name)) : null;
      assert.ok(relativePath, `Unexpected module: ${name}`);
      if (relativePath.endsWith('.ts')) return load(relativePath);
      return load(`${relativePath}.ts`);
    }, module, module.exports);
    return module.exports;
  }
  return { calls, services: load('services/vehicleService.ts'), finance: load('services/financeService.ts').financeService };
}

function actualBackendFixture() {
  const workspace = path.resolve(root, '..');
  const backend = path.join(workspace, 'vehicles-history-backend');
  const runner = path.join(workspace, 'vehicle-test-tools', 'run_tests.py');
  const result = spawnSync('/usr/bin/env', [
    '-i', 'PATH=/usr/bin:/bin', 'PYTHONDONTWRITEBYTECODE=1',
    'PYTEST_DISABLE_PLUGIN_AUTOLOAD=1', '/usr/bin/python3', runner,
    'apps/vehicles/tests/test_history_filters.py',
  ], { cwd: backend, encoding: 'utf8', timeout: 120000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const prefix = 'VEHICLE_HISTORY_FILTER_FIXTURE=';
  const marker = result.stdout.split('\n').find(line => line.includes(prefix));
  assert.ok(marker, result.stdout);
  return JSON.parse(marker.slice(marker.indexOf(prefix) + prefix.length));
}

test('actual authenticated service encodes the backend filter contract and preserves filtered page identity', async () => {
  const firstEvent = { id: 41, vehicle: 7, category: 'maintenance', date: '2026-05-10', odometer_km: 100, description: 'Aceite', notes: '', workshop: '' };
  const secondEvent = { ...firstEvent, id: 40 };
  const filters = {
    search: 'aceite', start_date: '2026-05-01', end_date: '2026-05-31',
    event_category: 'maintenance', expense_link: 'linked', account: 4,
    finance_category: 8, page_size: 10,
  };
  const h = actualServiceHarness(config => {
    const url = new URL(config.url, 'https://offline.invalid');
    if (url.searchParams.get('page') === '2') {
      return { count: 11, next: null, previous: config.url.replace('page=2', 'page=1'), results: [secondEvent] };
    }
    return {
      count: 11,
      next: `https://offline.invalid/api${config.url}&page=2`,
      previous: null,
      results: [firstEvent],
    };
  });
  const api = h.services.vehicleEvents(7);
  const first = await api.list({ filters });
  assert.deepEqual(JSON.parse(JSON.stringify(first.results)), [firstEvent]);
  const request = h.calls[0];
  assert.equal(request.method, 'get');
  assert.equal(request.authorization, 'Bearer offline-access');
  for (const [key, value] of Object.entries(filters)) assert.equal(new URL(request.url, 'https://offline.invalid').searchParams.get(key), String(value));
  const second = await api.list({ filters, link: first.next });
  assert.deepEqual(JSON.parse(JSON.stringify(second.results)), [secondEvent]);
  assert.equal(new URL(h.calls[1].url, 'https://offline.invalid').searchParams.get('page'), '2');
  assert.ok(second.previous.endsWith('page=1'));
});

test('actual service rejects changed filters and wrong-parent rows before exposure', async () => {
  const filters = { search: 'aceite', page_size: 20 };
  const h = actualServiceHarness(() => ({
    count: 1, next: null, previous: null,
    results: [{ id: 9, vehicle: 8, category: 'cleaning', date: '2026-05-10', odometer_km: null, description: '', notes: '', workshop: '' }],
  }));
  const api = h.services.vehicleEvents(7);
  await assert.rejects(() => api.list({ filters }));
  await assert.rejects(() => api.list({ filters, link: '/vehicles/7/events/?search=changed&page_size=20&page=2' }));
  assert.equal(h.calls.length, 1);
});

test('actual mobile service consumes the actual isolated DRF page envelopes and raw links', async () => {
  const fixture = actualBackendFixture();
  const h = actualServiceHarness(config => {
    const requested = new URL(config.url, fixture.base_url);
    return requested.searchParams.get('page') === '2' ? fixture.page_2 : fixture.page_1;
  }, fixture.base_url);
  const api = h.services.vehicleEvents(fixture.vehicle_id);
  const first = await api.list({ filters: fixture.filters });
  const second = await api.list({ filters: fixture.filters, link: first.next });
  assert.deepEqual(JSON.parse(JSON.stringify(first.results)), fixture.page_1.results);
  assert.deepEqual(JSON.parse(JSON.stringify(second.results)), fixture.page_2.results);
  assert.deepEqual([...first.results, ...second.results].map(item => item.id), [
    ...fixture.page_1.results, ...fixture.page_2.results,
  ].map(item => item.id));
  assert.equal(first.count, 12);
  assert.equal(second.next, null);
  assert.equal(new URL(first.next, fixture.base_url).searchParams.get('page'), '2');
  assert.equal(new URL(second.previous, fixture.base_url).searchParams.get('page'), null);
});

test('actual finance service forwards and honors AbortSignal for account and category reads', async () => {
  const h = actualServiceHarness(config => new Promise((resolve, reject) => {
    config.signal.addEventListener('abort', () => reject(new axios.CanceledError('cancelled', config)), { once: true });
  }));
  const controller = new AbortController();
  const reads = [h.finance.getAccounts(controller.signal), h.finance.getCategories(controller.signal)];
  for (let tick = 0; tick < 20 && h.calls.length < 2; tick++) await Promise.resolve();
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls.every(call => call.signal === controller.signal));
  controller.abort();
  const results = await Promise.allSettled(reads);
  assert.ok(results.every(result => result.status === 'rejected' && axios.isCancel(result.reason)));
});
