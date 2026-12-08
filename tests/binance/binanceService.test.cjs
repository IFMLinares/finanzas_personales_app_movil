const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, root } = require('./binance-harness.cjs');

const connectionFixture = (state = 'not_linked', publicKey = null) => ({
  state,
  public_key: publicKey,
  key_type: 'Ed25519',
  last_checked_at: state === 'verified' ? '2026-10-20T18:00:00Z' : null,
});

function serviceHarness({ verifyResponse } = {}) {
  const calls = [];
  const track = config => {
    calls.push({ method: config.method?.toLowerCase(), url: config.url, data: config.data });
    if (config.url?.endsWith('/connection/verify/') && verifyResponse) {
      return { data: verifyResponse };
    }
    return { data: connectionFixture() };
  };
  const client = {
    request: track,
    get: async url => track({ method: 'get', url }),
    post: async (url, data) => track({ method: 'post', url, data }),
    delete: async url => track({ method: 'delete', url }),
  };
  const load = loader({
    '@/api/apiClient': { __esModule: true, default: client },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: { CONNECTION: id => `/binance/accounts/${id}/connection/`, VERIFY: id => `/binance/accounts/${id}/connection/verify/` } } },
  });
  return { load, calls };
}

test('getConnection rejects invalid account ids before network', async () => {
  const { load, calls } = serviceHarness();
  const { binanceService } = load('services/binanceService.ts');
  for (const id of [null, undefined, '', 'abc', '../1', '1.5', '1,5', true, false, [], ['1'], {}, '9007199254740993']) {
    await assert.rejects(() => binanceService.getConnection(id), /identificador de cuenta no es válido/i);
  }
  assert.equal(calls.length, 0);
});

test('createConnection POSTs empty body and returns pending state', async () => {
  const { load, calls } = serviceHarness();
  const { binanceService } = load('services/binanceService.ts');
  const result = await binanceService.createConnection(42);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'post');
  assert.equal(calls[0].url, '/binance/accounts/42/connection/');
  assert.equal(Object.keys(calls[0].data || {}).length, 0);
  assert.equal(result.state, 'not_linked');
});

test('verifyConnection POSTs api_key and returns bounded response', async () => {
  const { load, calls } = serviceHarness({ verifyResponse: { connection: connectionFixture('verified', 'pubkey-123'), diagnostic: { ok: true } } });
  const { binanceService } = load('services/binanceService.ts');
  const result = await binanceService.verifyConnection(42, 'my-api-key');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'post');
  assert.equal(calls[0].url, '/binance/accounts/42/connection/verify/');
  assert.equal(calls[0].data.api_key, 'my-api-key');
  assert.equal(result.connection.state, 'verified');
});

test('verifyConnection rejects empty or non-string api key', async () => {
  const { load, calls } = serviceHarness();
  const { binanceService } = load('services/binanceService.ts');
  for (const key of ['', '  ', null, undefined, 123]) {
    await assert.rejects(() => binanceService.verifyConnection(42, key), /clave de API no es válida/i);
  }
  assert.equal(calls.length, 0);
});

test('disconnect DELETEs the connection', async () => {
  const { load, calls } = serviceHarness();
  const { binanceService } = load('services/binanceService.ts');
  await binanceService.disconnect(42);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'delete');
  assert.equal(calls[0].url, '/binance/accounts/42/connection/');
});

test('errors are sanitized and do not echo api key, detail or axios config', async () => {
  const client = {
    request: async () => {
      const error = new Error('network');
      error.config = { headers: { Authorization: 'secret' }, data: { api_key: 'leak' } };
      throw error;
    },
  };
  const loadWithError = loader({
    '@/api/apiClient': { __esModule: true, default: client },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: { CONNECTION: id => `/binance/accounts/${id}/connection/`, VERIFY: id => `/binance/accounts/${id}/connection/verify/` } } },
  });
  const { binanceService: serviceError } = loadWithError('services/binanceService.ts');
  try {
    await serviceError.verifyConnection(42, 'my-key');
    assert.fail('Expected rejection');
  } catch (err) {
    assert.equal(err.name, 'BinanceServiceError');
    const serialized = JSON.stringify(err);
    assert.doesNotMatch(serialized, /my-key/);
    assert.doesNotMatch(serialized, /Authorization/);
    assert.doesNotMatch(serialized, /config/);
    assert.doesNotMatch(serialized, /leak/);
    assert.doesNotMatch(err.message, /my-key/);
    assert.doesNotMatch(err.message, /config/);
  }
});

test('502 response maps fixed safe message and sanitizes connection', async () => {
  const client = {
    request: async () => {
      const error = new Error('Bad Gateway');
      error.response = {
        status: 502,
        data: {
          detail: 'Binance timeout',
          connection: { state: 'error', public_key: 'pubkey-502', key_type: 'Ed25519', last_checked_at: '2026-10-20T18:00:00Z', extra_field: 'drop' },
          diagnostic: { foo: 'bar', ok: true, source_status: 503 },
        },
      };
      throw error;
    },
  };
  const loadWithError = loader({
    '@/api/apiClient': { __esModule: true, default: client },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: { CONNECTION: id => `/binance/accounts/${id}/connection/`, VERIFY: id => `/binance/accounts/${id}/connection/verify/` } } },
  });
  const { binanceService: serviceError } = loadWithError('services/binanceService.ts');
  try {
    await serviceError.verifyConnection(42, 'key');
    assert.fail('Expected rejection');
  } catch (err) {
    assert.equal(err.status, 502);
    assert.doesNotMatch(err.message, /Binance timeout/);
    assert.match(err.message, /Binance no respondió correctamente/);
    assert.equal(err.connection.state, 'error');
    assert.equal(err.connection.public_key, 'pubkey-502');
    assert.equal(err.connection.key_type, 'Ed25519');
    assert.equal('extra_field' in err.connection, false);
    assert.equal('diagnostic' in err, false);
    assert.equal('detail' in err, false);
    const serialized = JSON.stringify(err);
    assert.doesNotMatch(serialized, /Binance timeout/);
    assert.doesNotMatch(serialized, /foo/);
    assert.doesNotMatch(serialized, /bar/);
  }
});

test('502 with malicious detail containing api key does not leak into error', async () => {
  const malicious = 'Bad key: fake-api-key-123';
  const client = {
    request: async () => {
      const error = new Error('Bad Gateway');
      error.response = {
        status: 502,
        data: {
          detail: malicious,
          connection: { state: 'error', public_key: 'pubkey-safe', key_type: 'Ed25519', last_checked_at: null },
          diagnostic: { raw_response: { body: 'fake-api-key-123' } },
        },
      };
      throw error;
    },
  };
  const loadWithError = loader({
    '@/api/apiClient': { __esModule: true, default: client },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: { CONNECTION: id => `/binance/accounts/${id}/connection/`, VERIFY: id => `/binance/accounts/${id}/connection/verify/` } } },
  });
  const { binanceService: serviceError } = loadWithError('services/binanceService.ts');
  try {
    await serviceError.verifyConnection(42, 'submitted-key');
    assert.fail('Expected rejection');
  } catch (err) {
    assert.equal(err.status, 502);
    assert.doesNotMatch(err.message, /fake-api-key-123/);
    assert.doesNotMatch(err.message, /submitted-key/);
    assert.doesNotMatch(JSON.stringify(err), /fake-api-key-123/);
    assert.doesNotMatch(JSON.stringify(err), /submitted-key/);
  }
});

test('503 response reports encryption unavailable safely', async () => {
  const client = {
    request: async () => {
      const error = new Error('Service Unavailable');
      error.response = { status: 503, data: { detail: 'Server encryption not configured' } };
      throw error;
    },
  };
  const loadWithError = loader({
    '@/api/apiClient': { __esModule: true, default: client },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: { CONNECTION: id => `/binance/accounts/${id}/connection/`, VERIFY: id => `/binance/accounts/${id}/connection/verify/` } } },
  });
  const { binanceService: serviceError } = loadWithError('services/binanceService.ts');
  try {
    await serviceError.createConnection(42);
    assert.fail('Expected rejection');
  } catch (err) {
    assert.equal(err.status, 503);
    assert.match(err.message, /encriptación del servidor no está configurada/);
    assert.doesNotMatch(err.message, /Server encryption not configured/);
  }
});

test('400 invalid api key surfaces fixed safe message without echo', async () => {
  const client = {
    request: async () => {
      const error = new Error('Bad Request');
      error.response = { status: 400, data: { detail: 'Invalid API key format', api_key: 'leak' } };
      throw error;
    },
  };
  const loadWithError = loader({
    '@/api/apiClient': { __esModule: true, default: client },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: { CONNECTION: id => `/binance/accounts/${id}/connection/`, VERIFY: id => `/binance/accounts/${id}/connection/verify/` } } },
  });
  const { binanceService: serviceError } = loadWithError('services/binanceService.ts');
  try {
    await serviceError.verifyConnection(42, 'bad-key');
    assert.fail('Expected rejection');
  } catch (err) {
    assert.equal(err.status, 400);
    assert.match(err.message, /La solicitud no es válida/);
    assert.doesNotMatch(err.message, /Invalid API key format/);
    assert.doesNotMatch(JSON.stringify(err), /leak/);
  }
});

test('404 missing account returns fixed safe not found', async () => {
  const client = {
    request: async () => {
      const error = new Error('Not Found');
      error.response = { status: 404, data: { detail: 'Account not found' } };
      throw error;
    },
  };
  const loadWithError = loader({
    '@/api/apiClient': { __esModule: true, default: client },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: { CONNECTION: id => `/binance/accounts/${id}/connection/`, VERIFY: id => `/binance/accounts/${id}/connection/verify/` } } },
  });
  const { binanceService: serviceError } = loadWithError('services/binanceService.ts');
  try {
    await serviceError.getConnection(99);
    assert.fail('Expected rejection');
  } catch (err) {
    assert.equal(err.status, 404);
    assert.match(err.message, /Cuenta no encontrada/);
    assert.doesNotMatch(err.message, /Account not found/);
  }
});

test('409 existing connection returns fixed safe conflict', async () => {
  const client = {
    request: async () => {
      const error = new Error('Conflict');
      error.response = { status: 409, data: { detail: 'Already exists' } };
      throw error;
    },
  };
  const loadWithError = loader({
    '@/api/apiClient': { __esModule: true, default: client },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: { CONNECTION: id => `/binance/accounts/${id}/connection/`, VERIFY: id => `/binance/accounts/${id}/connection/verify/` } } },
  });
  const { binanceService: serviceError } = loadWithError('services/binanceService.ts');
  try {
    await serviceError.createConnection(42);
    assert.fail('Expected rejection');
  } catch (err) {
    assert.equal(err.status, 409);
    assert.match(err.message, /La conexión ya existe/);
  }
});

test('display legs accept only the exact additive shape and never invent them', () => {
  const { binanceDisplayLegs } = serviceHarness().load('services/binanceService.ts');
  // Values cross a vm boundary, so compare plain data instead of foreign prototypes.
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepStrictEqual(plain(binanceDisplayLegs({ display_legs: [{ direction: 'credit', amount: '9.7500', currency: 'USDT' }] })),
    [{ direction: 'credit', amount: '9.7500', currency: 'USDT' }]);
  assert.deepStrictEqual(plain(binanceDisplayLegs({ display_legs: [
    { direction: 'credit', amount: '10.0000', currency: 'USDT' },
    { direction: 'debit', amount: '950.0000', currency: 'VES' }] })), [
    { direction: 'credit', amount: '10.0000', currency: 'USDT' },
    { direction: 'debit', amount: '950.0000', currency: 'VES' }]);
  for (const event of [{}, { display_legs: null }, { display_legs: [] }, { display_legs: 'credit' },
    { display_legs: [{ direction: 'Debit', amount: '1.0000', currency: 'USDT' }] },
    { display_legs: [{ direction: 'credit', amount: '-1.0000', currency: 'USDT' }] },
    { display_legs: [{ direction: 'credit', amount: 1, currency: 'USDT' }] },
    { display_legs: [{ direction: 'credit', amount: '1e3', currency: 'USDT' }] },
    { display_legs: [{ direction: 'credit', amount: '0.0000', currency: 'USDT' }] },
    { display_legs: [{ direction: 'credit', amount: '1.0000', currency: 'usdt' }] },
    { display_legs: [{ direction: 'credit', amount: '1.0000', currency: '' }] },
    { display_legs: [{ direction: 'credit', amount: '1.0000', currency: 'USDT', account: 'Banco' }] },
    { display_legs: [{ direction: 'credit', amount: '1.0000' }] },
    { display_legs: [{ direction: 'credit', amount: '1.0000', currency: 'USDT' },
      { direction: 'debit', amount: '1.0000', currency: 'USDT' },
      { direction: 'credit', amount: '2.0000', currency: 'USDT' }] }]) {
    assert.equal(binanceDisplayLegs(event), null);
  }
});
