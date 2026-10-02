/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Transpile only local pure modules in memory; never import the native HTTP client.
const root = path.resolve(__dirname, '../..');
const cache = new Map();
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
    assert.ok(name.startsWith('.'), `Non-local import blocked: ${name}`);
    return load(path.relative(root, path.resolve(path.dirname(filename), name + '.ts')));
  };
  vm.runInThisContext(`(function(require, module, exports) {${source}\n})`, { filename })(localRequire, module, module.exports);
  return module.exports;
}

const profiles = load('utils/vehicleProfiles.ts');

test('odometer rejects negative, fractional, boolean, empty and malformed values', () => {
  for (const value of [-1, 1.5, true, false, null, undefined, '', ' ', '1.2', '-1', '1e3', '0x10', '1,000', [], {}, NaN, Infinity, 2147483648]) {
    assert.throws(() => profiles.parseOdometer(value), undefined, String(value));
  }
});

test('odometer accepts integer boundaries and explicit downward corrections', () => {
  for (const value of [0, 2147483647, '0', '1200', '2147483647']) {
    assert.equal(profiles.parseOdometer(value), Number(value));
  }
  assert.deepEqual(profiles.buildProfilePayload({ current_odometer_km: '900' }, { current_odometer_km: 1200 }), { current_odometer_km: 900 });
});

test('IDs reject arrays and unsafe conversion rather than choosing another profile', () => {
  assert.equal(profiles.parseVehicleId('12'), 12);
  for (const value of [undefined, ['12'], ['12', '13'], true, '0', '-1', '1.2', '1e2', ' 1', '9007199254740992', '1/2']) {
    assert.equal(profiles.parseVehicleId(value), null, String(value));
  }
});

test('calendar dates validate leap years without timezone conversion', () => {
  for (const date of ['2024-02-29', '2026-09-01', '2000-02-29', '0001-01-01']) {
    assert.equal(profiles.parsePurchaseDate(date), date);
  }
  assert.equal(profiles.parsePurchaseDate(''), null);
  assert.equal(profiles.parsePurchaseDate(null), null);
  for (const date of ['2026-02-29', '1900-02-29', '2026-04-31', '0000-01-01', '2026-13-01', '2026-00-01', '2026-01-00', '2026-9-1', '2026-09-01T00:00:00Z', true]) {
    assert.throws(() => profiles.parsePurchaseDate(date), undefined, String(date));
  }
});

const vehicle = { id: 7, user: 2, brand: 'Bera', model: 'BR200', nickname: '', purchase_date: null, current_odometer_km: 1200 };
test('profile create requires brand/model, bounds text, trims and omits unknown fields', () => {
  assert.deepEqual(profiles.buildProfilePayload({ brand: ' Bera ', model: ' BR200 ', nickname: '', purchase_date: '', current_odometer_km: '0', user: 99 }), {
    brand: 'Bera', model: 'BR200', nickname: '', purchase_date: null, current_odometer_km: 0,
  });
  for (const body of [{}, { brand: '', model: 'M' }, { brand: 'B', model: ' ' }, { brand: 'B'.repeat(101), model: 'M' }, { brand: 'B', model: 'M', nickname: 'n'.repeat(101) }]) {
    assert.throws(() => profiles.buildProfilePayload(body));
  }
  assert.equal(profiles.buildProfilePayload({ brand: 'B'.repeat(100), model: 'M'.repeat(100) }).brand.length, 100);
});

test('PATCH preserves unspecified and unchanged fields, including odometer during profile edits', () => {
  assert.deepEqual(profiles.buildProfilePayload({ brand: 'Bera', model: 'BR250', nickname: '', purchase_date: null }, vehicle), { model: 'BR250' });
  assert.deepEqual(profiles.buildProfilePayload({ nickname: '', purchase_date: '' }, { ...vehicle, nickname: 'Old', purchase_date: '2024-01-01' }), { nickname: '', purchase_date: null });
  assert.deepEqual(profiles.buildProfilePayload({}, vehicle), {});
});

const { createVehicleApi } = load('services/vehicleApi.ts');
function fakeApi(reply = vehicle) {
  const calls = [];
  const transport = { request: async config => { calls.push(config); return { data: typeof reply === 'function' ? reply(config) : reply }; } };
  return { api: createVehicleApi(transport, 'https://api.example.test/api'), calls };
}

test('CRUD uses authenticated-client relative paths and PATCH only supplied data', async () => {
  const { api, calls } = fakeApi();
  await api.get('7');
  await api.create({ brand: 'Bera', model: 'BR200' });
  await api.update('7', { current_odometer_km: 900 });
  await api.remove('7');
  assert.deepEqual(calls.map(({ method, url }) => [method, url]), [
    ['GET', '/vehicles/7/'], ['POST', '/vehicles/'], ['PATCH', '/vehicles/7/'], ['DELETE', '/vehicles/7/'],
  ]);
  assert.deepEqual(calls[2].data, { current_odometer_km: 900 });
});

test('invalid IDs never reach transport for reads, writes or deletion', async () => {
  const { api, calls } = fakeApi();
  for (const id of [['7'], '0', '../8', '9007199254740992']) {
    await assert.rejects(() => api.get(id));
    await assert.rejects(() => api.update(id, { nickname: '' }));
    await assert.rejects(() => api.remove(id));
  }
  assert.equal(calls.length, 0);
});

test('paginated collection preserves envelope and normalizes trusted next links', async () => {
  const page = { count: 21, next: 'https://api.example.test/api/vehicles/?page=2', previous: null, results: [vehicle] };
  const { api, calls } = fakeApi(page);
  const result = await api.list();
  assert.equal(result.count, 21);
  assert.deepEqual(result.results, [vehicle]);
  assert.equal(result.previous, null);
  assert.equal(result.next, '/vehicles/?page=2');
  for (const next of [result.next, '/api/vehicles/?page=2', '?page=2', 'vehicles/?page=2', page.next]) await api.list(next);
  assert.deepEqual(calls.map(call => call.url), ['/vehicles/', ...Array(5).fill('/vehicles/?page=2')]);
});

test('untrusted pagination is rejected before transport, including same-origin other resources', async () => {
  const { api, calls } = fakeApi({ count: 0, next: null, previous: null, results: [] });
  for (const next of ['https://evil.test/api/vehicles/?page=2', '//evil.test/api/vehicles/', 'http://api.example.test/api/vehicles/', 'https://user:pass@api.example.test/api/vehicles/', '/api/transactions/', '/api/vehicles/7/', '/api/vehicles/?page=-1', '/api/vehicles/?page=2&page=3', '/api/vehicles/?page=2#bad', '\\evil.test', 'https://api.example.test.evil.test/api/vehicles/']) {
    await assert.rejects(() => api.list(next), undefined, next);
  }
  assert.equal(calls.length, 0);
});

test('missing/inaccessible or mismatched details cannot masquerade as the requested profile', async () => {
  const { api } = fakeApi({ ...vehicle, id: 8 });
  await assert.rejects(() => api.get('7'));
});

test('server errors are scoped Spanish and retain history/target deletion explanation', () => {
  assert.match(profiles.vehicleError({ response: { status: 400, data: { history: ['Protected'] } } }), /historial.*mantenimiento/i);
  assert.equal(profiles.vehicleError({ response: { status: 404 } }), 'No se encontró el recurso solicitado. Revise la dirección de la API.');
  assert.match(profiles.vehicleError({ response: { status: 403 } }), /permiso/i);
  assert.match(profiles.vehicleError({ response: { status: 400, data: { brand: ['Invalid'] } } }), /marca/i);
  assert.match(profiles.vehicleError({}), /conexión/i);
});

test('request gate blocks same-frame duplicate and makes late completion inert after blur/reload', () => {
  const gate = profiles.createRequestGate();
  const first = gate.begin();
  assert.ok(first);
  assert.equal(gate.begin(), null);
  gate.cancel();
  assert.equal(first.signal.aborted, true);
  assert.equal(first.isCurrent(), false);
  const second = gate.begin();
  first.finish();
  assert.equal(gate.begin(), null);
  assert.equal(second.isCurrent(), true);
  second.finish();
  assert.ok(gate.begin());
});

test('HTTP API bases with trailing slash still issue relative /vehicles paths and forward cancellation', async () => {
  const calls = [];
  const controller = new AbortController();
  const api = createVehicleApi({ request: async config => {
    calls.push(config);
    return { data: { count: 0, next: null, previous: null, results: [] } };
  } }, 'http://api.example.test:8000/api/');
  const page = await api.list('http://api.example.test:8000/api/vehicles/?page=2', controller.signal);
  assert.deepEqual(page, { count: 0, next: null, previous: null, results: [] });
  assert.equal(calls[0].url, '/vehicles/?page=2');
  assert.equal(calls[0].signal, controller.signal);
});

test('protected deletion and failed writes propagate server errors without modifying the loaded profile', async () => {
  const loaded = Object.freeze({ ...vehicle });
  const error = { response: { status: 400, data: { history: ['Protected'] } } };
  const api = createVehicleApi({ request: async ({ method }) => {
    if (method === 'GET') return { data: loaded };
    throw error;
  } }, 'https://api.example.test/api');
  const profile = await api.get('7');
  await assert.rejects(() => api.remove('7'), cause => cause === error);
  await assert.rejects(() => api.update('7', { current_odometer_km: 900 }), cause => cause === error);
  assert.deepEqual(profile, vehicle);
});

test('a delayed response after cancellation cannot trigger success/navigation; a later request can succeed', async () => {
  const gate = profiles.createRequestGate();
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const first = gate.begin();
  const outcomes = [];
  const completion = pending.then(value => { if (first.isCurrent()) outcomes.push(value); first.finish(); });
  gate.cancel();
  const second = gate.begin();
  resolve('stale navigation');
  await completion;
  assert.deepEqual(outcomes, []);
  assert.equal(second.isCurrent(), true);
  if (second.isCurrent()) outcomes.push('current navigation');
  assert.deepEqual(outcomes, ['current navigation']);
});

test('untrusted server next link is not returned as a load-more capability', async () => {
  const { api, calls } = fakeApi({ count: 1, next: 'https://evil.test/api/vehicles/?page=2', previous: null, results: [vehicle] });
  await assert.rejects(() => api.list());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/vehicles/');
});
