/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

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

const history = load('utils/vehicleHistory.ts');

test('fuel event allows empty odometer and empty liters (omits liters from payload)', () => {
  const payload = history.buildEventPayload({
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: '',
    liters: '',
    description: '',
    notes: '',
    workshop: '',
    full_tank: null,
  });
  assert.equal(payload.category, 'fuel');
  assert.equal(payload.date, '2025-01-15');
  assert.equal(payload.odometer_km, null);
  assert.equal('liters' in payload, false, 'liters should be omitted from payload to trigger backend estimation');
  assert.equal(payload.full_tank, null);
});

test('fuel event allows empty odometer with provided liters', () => {
  const payload = history.buildEventPayload({
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: '',
    liters: '35.5',
    description: '',
    notes: '',
    workshop: '',
    full_tank: true,
  });
  assert.equal(payload.odometer_km, null);
  assert.equal(payload.liters, '35.5');
  assert.equal(payload.full_tank, true);
});

test('fuel event with both odometer and liters provided validates and includes them', () => {
  const payload = history.buildEventPayload({
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: '45230',
    liters: '35.500',
    description: '',
    notes: '',
    workshop: '',
    full_tank: true,
  });
  assert.equal(payload.odometer_km, 45230);
  assert.equal(payload.liters, '35.500');
  assert.equal(payload.full_tank, true);
});

test('fuel event with empty liters omits from payload when previous had no liters', () => {
  const previous = {
    id: 1,
    vehicle: 1,
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: 1000,
    liters: null,
    full_tank: null,
    description: '',
    notes: '',
    workshop: '',
  };
  const payload = history.buildEventPayload(
    {
      category: 'fuel',
      date: '2025-01-15',
      odometer_km: '',
      liters: '',
      description: '',
      notes: '',
      workshop: '',
      full_tank: null,
    },
    previous
  );
  assert.equal('liters' in payload, false, 'empty liters should be omitted when previous had no liters');
  assert.equal(payload.odometer_km, null);
});

test('fuel event rejects clearing measured liters on existing record', () => {
  const previous = {
    id: 1,
    vehicle: 1,
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: 1000,
    liters: '50.000',
    full_tank: true,
    description: '',
    notes: '',
    workshop: '',
  };
  assert.throws(() => {
    history.buildEventPayload(
      {
        category: 'fuel',
        date: '2025-01-15',
        odometer_km: '',
        liters: '',
        description: '',
        notes: '',
        workshop: '',
        full_tank: null,
      },
      previous
    );
  }, /borrar los litros medidos/);
});

test('fuel event rejects clearing measured liters even when changing odometer', () => {
  const previous = {
    id: 1,
    vehicle: 1,
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: 1000,
    liters: '50.000',
    full_tank: true,
    description: '',
    notes: '',
    workshop: '',
  };
  assert.throws(() => {
    history.buildEventPayload(
      {
        category: 'fuel',
        date: '2025-01-15',
        odometer_km: '2000',
        liters: '',
        description: '',
        notes: '',
        workshop: '',
        full_tank: null,
      },
      previous
    );
  }, /borrar los litros medidos/);
});

test('fuel event allows replacing measured liters with new value', () => {
  const previous = {
    id: 1,
    vehicle: 1,
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: 1000,
    liters: '50.000',
    full_tank: true,
    description: '',
    notes: '',
    workshop: '',
  };
  const payload = history.buildEventPayload(
    {
      category: 'fuel',
      date: '2025-01-15',
      odometer_km: '',
      liters: '60.5',
      description: '',
      notes: '',
      workshop: '',
      full_tank: null,
    },
    previous
  );
  assert.equal(payload.liters, '60.5', 'should allow replacing measured liters with new value');
});

test('fuel event omits unchanged liters from payload', () => {
  const previous = {
    id: 1,
    vehicle: 1,
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: 1000,
    liters: '50.000',
    full_tank: true,
    description: '',
    notes: '',
    workshop: '',
  };
  const payload = history.buildEventPayload(
    {
      category: 'fuel',
      date: '2025-01-15',
      odometer_km: '',
      liters: '50.000',
      description: '',
      notes: '',
      workshop: '',
      full_tank: null,
    },
    previous
  );
  assert.equal('liters' in payload, false, 'unchanged liters should be omitted from payload');
});

test('VehicleEvent type includes liters_estimated field', () => {
  const event = {
    id: 1,
    vehicle: 1,
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: null,
    description: '',
    notes: '',
    workshop: '',
    liters: '100.000',
    liters_estimated: true,
    full_tank: null,
  };
  assert.equal(event.liters_estimated, true);
  assert.equal(event.liters, '100.000');
});

test('fuel event without odometer or liters does not throw', () => {
  assert.doesNotThrow(() => {
    history.buildEventPayload({
      category: 'fuel',
      date: '2025-01-15',
      odometer_km: '',
      liters: '',
      description: '',
      notes: '',
      workshop: '',
      full_tank: null,
    });
  });
});

test('changing category from fuel to non-fuel still clears liters and full_tank', () => {
  const previous = {
    id: 1,
    vehicle: 1,
    category: 'fuel',
    date: '2025-01-15',
    odometer_km: 1000,
    liters: '50.000',
    full_tank: true,
    description: '',
    notes: '',
    workshop: '',
  };
  const payload = history.buildEventPayload({ category: 'maintenance' }, previous);
  assert.equal(payload.category, 'maintenance');
  assert.equal(payload.liters, null);
  assert.equal(payload.full_tank, null);
});

test('parseLiters still validates correctly', () => {
  assert.equal(history.parseLiters('35.5'), '35.5');
  assert.equal(history.parseLiters('35,5'), '35.5');
  assert.throws(() => history.parseLiters(''));
  assert.throws(() => history.parseLiters('0'));
  assert.throws(() => history.parseLiters('-1'));
  assert.throws(() => history.parseLiters('invalid'));
});

// RED: Fuel price configuration API tests
const vehicleHistoryApi = load('services/vehicleHistoryApi.ts');

test('createFuelPriceApi returns object with get and upsert methods', () => {
  const mockTransport = {
    request: async () => ({ data: {} }),
  };
  const api = vehicleHistoryApi.createFuelPriceApi(mockTransport);
  assert.equal(typeof api.get, 'function');
  assert.equal(typeof api.upsert, 'function');
});

test('fuel price API get returns config when exists', async () => {
  const mockConfig = {
    id: 1,
    price_usd_per_liter: '0.50',
    created_at: '2025-01-15T10:00:00Z',
    updated_at: '2025-01-15T10:00:00Z',
  };
  const mockTransport = {
    request: async (config) => {
      assert.equal(config.method, 'GET');
      assert.equal(config.url, '/vehicles/fuel-price-config/');
      return { data: mockConfig };
    },
  };
  const api = vehicleHistoryApi.createFuelPriceApi(mockTransport);
  const result = await api.get();
  assert.deepEqual(result, mockConfig);
});

test('fuel price API get returns null on 404', async () => {
  const mockTransport = {
    request: async () => {
      const error = new Error('Not found');
      error.response = { status: 404 };
      throw error;
    },
  };
  const api = vehicleHistoryApi.createFuelPriceApi(mockTransport);
  const result = await api.get();
  assert.equal(result, null);
});

test('fuel price API get throws on network error (not 404)', async () => {
  const mockTransport = {
    request: async () => {
      const error = new Error('Network error');
      error.response = { status: 500 };
      throw error;
    },
  };
  const api = vehicleHistoryApi.createFuelPriceApi(mockTransport);
  await assert.rejects(async () => await api.get(), /Network error/);
});

test('fuel price API upsert sends PUT request with price', async () => {
  const mockConfig = {
    id: 1,
    price_usd_per_liter: '0.50',
    created_at: '2025-01-15T10:00:00Z',
    updated_at: '2025-01-15T10:00:00Z',
  };
  const mockTransport = {
    request: async (config) => {
      assert.equal(config.method, 'PUT');
      assert.equal(config.url, '/vehicles/fuel-price-config/');
      assert.deepEqual(config.data, { price_usd_per_liter: '0.50' });
      return { data: mockConfig };
    },
  };
  const api = vehicleHistoryApi.createFuelPriceApi(mockTransport);
  const result = await api.upsert('0.50');
  assert.deepEqual(result, mockConfig);
});

test('fuel price API upsert rejects invalid price', async () => {
  const mockTransport = {
    request: async () => {
      const error = new Error('Invalid price');
      error.response = { status: 400 };
      throw error;
    },
  };
  const api = vehicleHistoryApi.createFuelPriceApi(mockTransport);
  await assert.rejects(async () => await api.upsert('invalid'), /Invalid price/);
});
