/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { loader, root } = require('../binance/binance-harness.cjs');

class TestFormData {
  constructor() { this.parts = []; }
  append(name, value, filename) { this.parts.push({ name, value, filename }); }
  entries() { return this.parts.map(part => [part.name, part.value])[Symbol.iterator](); }
}

const payload = (overrides = {}) => ({
  account: { id: 42, name: 'Bancamiga VES', currency: 'VES' },
  file: { name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: 2, accepted_rows: 2, rejected_rows: 0, truncated: false },
  rows: [
    { line: 3, reference: 'REF-1', occurred_at: '2025-01-31T14:05:06', description: 'Pago servicio', debit: '1234.5600', credit: null, balance: '10000.00' },
    { line: 4, reference: 'REF-1', occurred_at: '2025-02-01T09:00:00', description: 'Deposito', debit: null, credit: '2500.00', balance: '12500.00' },
  ],
  issues: [],
  ...overrides,
});

const scope = (overrides = {}) => ({ accountId: '42', userId: '7', serverUrl: 'https://offline.invalid/api', ...overrides });
const nativePick = (overrides = {}) => ({ name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1', ...overrides });

function harness(options = {}) {
  const fetchCalls = [];
  const fileConstructions = [];
  const storageGets = [];
  const storageSets = [];
  let tokenIndex = 0;
  const tokens = options.tokens ?? ['token-a'];
  let responseIndex = 0;
  const responses = options.responses ?? [];

  class FakeFile {
    constructor(uri) {
      fileConstructions.push(uri);
      this.uri = uri;
      this.exists = options.fileExists ?? true;
      this.size = options.actualSize ?? 184;
    }
    get name() { return 'native-statement.csv'; }
    get type() { return 'text/csv'; }
  }

  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init });
    const chosen = options.responseFactory
      ? options.responseFactory(url, init, fetchCalls.length)
      : responses[responseIndex++] ?? { status: 200, payload: payload() };
    return {
      status: chosen.status,
      url: chosen.url === undefined ? url : chosen.url,
      json: async () => {
        if (chosen.jsonError) throw new Error('invalid json');
        return chosen.payload;
      },
    };
  };

  const baseUrl = options.baseUrl ?? 'https://offline.invalid/api';
  const boundaries = {
    '@/api/apiBaseUrl': { API_BASE_URL: baseUrl },
    '@/api/apiClient': { __esModule: true, default: { defaults: { baseURL: baseUrl } } },
    'react-native': { Platform: { OS: options.platform ?? 'android' } },
    'expo-secure-store': {
      getItemAsync: async key => {
        storageGets.push(key);
        if (options.tokenError) throw new Error('storage unavailable');
        return tokens[Math.min(tokenIndex++, tokens.length - 1)];
      },
      setItemAsync: async (...args) => { storageSets.push(args); },
      deleteItemAsync: async () => {},
    },
    'expo/fetch': { fetch: fetchImpl },
    'expo-file-system': { File: FakeFile },
  };
  const load = loader(boundaries, { __DEV__: options.isDev === true, FormData: TestFormData });
  const service = load('services/bancamigaPreviewService.ts');
  return { service, fetchCalls, fileConstructions, storageGets, storageSets };
}

test('origin accepts HTTPS and HTTP only for the exact configured server and still rejects unsafe forms', () => {
  const { service } = harness();
  const resolve = service.resolveBancamigaPreviewOrigin;
  assert.equal(resolve('https://api.example.com/api', false), 'https://api.example.com/api');
  assert.equal(resolve('https://api.example.com', false), 'https://api.example.com');
  assert.equal(resolve('http://192.168.1.5:8000/api', false), 'http://192.168.1.5:8000/api', 'a LAN server over HTTP is allowed outside development');
  assert.equal(resolve('http://144.91.101.243:8000/api', false), 'http://144.91.101.243:8000/api', 'a configured server without a domain is allowed outside development');
  assert.equal(resolve('http://localhost:8000/api', false), 'http://localhost:8000/api');
  assert.equal(resolve('http://10.0.2.2:8000/api', true), 'http://10.0.2.2:8000/api');
  assert.equal(resolve('http://192.168.1.5:8000/api/', false), 'http://192.168.1.5:8000/api', 'trailing slashes normalize');
  assert.equal(resolve('https://user:secret@api.example.com/api', false), null);
  assert.equal(resolve('http://user:secret@192.168.1.5:8000/api', false), null);
  assert.equal(resolve('https://api.example.com/api?target=other', false), null);
  assert.equal(resolve('http://192.168.1.5:8000/api?target=other', false), null);
  assert.equal(resolve('https://api.example.com/api#fragment', false), null);
  assert.equal(resolve('http://192.168.1.5:8000/api#fragment', false), null);
  assert.equal(resolve('ftp://api.example.com/api', false), null);
  assert.equal(resolve('file:///etc/passwd', false), null);
  assert.equal(resolve('javascript:alert(1)', false), null);
  assert.equal(resolve('not a url', false), null);
  assert.equal(resolve('http://', false), null);
  assert.equal(resolve('', false), null);
  assert.equal(resolve(undefined, false), null);
  assert.equal(resolve(42, false), null);
});

test('a configured non-loopback HTTP server outside development sends the normal authenticated preview', async () => {
  const origin = 'http://192.168.1.5:8000/api';
  const h = harness({ baseUrl: origin, isDev: false });
  const result = await h.service.fetchBancamigaPreview(
    { accountId: '42', userId: '7', serverUrl: origin },
    nativePick(),
  );

  assert.equal(h.fetchCalls.length, 1, 'exactly one request and no retry');
  const { url, init } = h.fetchCalls[0];
  assert.equal(url, `${origin}/bank-import/accounts/42/bancamiga/preview/`);
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers.Authorization, 'Bearer token-a');
  assert.equal(init.headers.Accept, 'application/json');
  assert.equal(init.headers['Content-Type'], undefined);
  assert.equal('credentials' in init, false, 'the normal HTTP upload keeps its default cookie behavior');
  assert.equal(init.body.parts.length, 1);
  assert.equal(init.body.parts[0].name, 'file');
  assert.equal(init.body.parts[0].value.uri, nativePick().uri);
  assert.deepEqual(h.storageGets, ['accessToken', 'accessToken']);
  assert.deepEqual(h.storageSets, []);
  assert.deepEqual(h.fileConstructions, [nativePick().uri]);
  assert.equal(result.account.id, '42');
});

test('the HTTP normal origin still pins the exact configured server before any file work', async () => {
  const configured = 'http://192.168.1.5:8000/api';
  const otherServer = harness({ baseUrl: 'http://192.168.1.6:8000/api', isDev: false });
  await assert.rejects(
    () => otherServer.service.fetchBancamigaPreview({ accountId: '42', userId: '7', serverUrl: configured }, nativePick()),
    error => error.code === 'invalid_origin',
  );
  assert.equal(otherServer.fetchCalls.length, 0);
  assert.deepEqual(otherServer.fileConstructions, []);

  const unsafeForms = [
    'http://user:secret@192.168.1.5:8000/api',
    'http://192.168.1.5:8000/api?target=other',
    'http://192.168.1.5:8000/api#fragment',
    'ftp://192.168.1.5:8000/api',
    'not a url',
  ];
  for (const baseUrl of unsafeForms) {
    const h = harness({ baseUrl, isDev: false });
    await assert.rejects(
      () => h.service.fetchBancamigaPreview({ accountId: '42', userId: '7', serverUrl: baseUrl }, nativePick()),
      error => error.code === 'invalid_origin',
      `${baseUrl} must be rejected`,
    );
    assert.equal(h.fetchCalls.length, 0);
    assert.deepEqual(h.fileConstructions, []);
  }
});

test('native preview sends exactly one authenticated file part to the pinned preview endpoint', async () => {
  const h = harness();
  const result = await h.service.fetchBancamigaPreview(scope(), nativePick());
  assert.equal(h.fetchCalls.length, 1);
  const { url, init } = h.fetchCalls[0];
  assert.equal(url, 'https://offline.invalid/api/bank-import/accounts/42/bancamiga/preview/');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers.Authorization, 'Bearer token-a');
  assert.equal(init.headers.Accept, 'application/json');
  assert.equal(init.headers['Content-Type'], undefined);
  assert.equal(init.body.parts.length, 1);
  assert.equal(init.body.parts[0].name, 'file');
  assert.equal(init.body.parts[0].value.uri, nativePick().uri);
  assert.deepEqual(h.fileConstructions, [nativePick().uri]);
  assert.deepEqual(h.storageGets, ['accessToken', 'accessToken']);
  assert.deepEqual(h.storageSets, []);
  assert.equal(result.rows[0].debit, '1234.5600');
  assert.equal(result.rows[1].credit, '2500.00');
  assert.equal(result.rows[0].credit, null);
});

test('web preview uses the browser File and never instantiates the native File', async () => {
  const browserFile = { name: 'statement.csv', size: 184, type: 'text/csv' };
  const h = harness({ platform: 'web' });
  await h.service.fetchBancamigaPreview(scope(), { ...nativePick({ uri: 'blob:https://app.invalid/1' }), browserFile });
  assert.deepEqual(h.fileConstructions, []);
  assert.equal(h.fetchCalls[0].init.body.parts.length, 1);
  assert.equal(h.fetchCalls[0].init.body.parts[0].value, browserFile);
  assert.equal(h.fetchCalls[0].init.body.parts[0].filename, 'statement.csv');
});

test('invalid scope, origin, account, user and session fail closed before any request', async () => {
  const cases = [
    [scope({ accountId: '0' }), {}],
    [scope({ accountId: 'x' }), {}],
    [scope({ userId: 'abc' }), {}],
    [scope({ serverUrl: 'https://other.invalid/api' }), {}],
    [scope(), { tokens: [null] }],
    [scope(), { tokens: ['bad token with spaces'] }],
    [scope(), { tokenError: true }],
  ];
  for (const [requestScope, options] of cases) {
    const h = harness(options);
    await assert.rejects(() => h.service.fetchBancamigaPreview(requestScope, nativePick()), error => error.code === 'session' || error.code === 'invalid_scope' || error.code === 'invalid_origin');
    assert.equal(h.fetchCalls.length, 0);
  }
  const otherProtocol = harness({ baseUrl: 'ftp://offline.invalid/api', isDev: false });
  await assert.rejects(() => otherProtocol.service.fetchBancamigaPreview(scope({ serverUrl: 'ftp://offline.invalid/api' }), nativePick()), error => error.code === 'invalid_origin');
  assert.equal(otherProtocol.fetchCalls.length, 0);
});

test('file validation rejects empty, oversized, non-CSV and unreadable files before upload', async () => {
  const tooLargePicker = harness();
  await assert.rejects(() => tooLargePicker.service.fetchBancamigaPreview(scope(), nativePick({ size: 2 * 1024 * 1024 + 1 })), error => error.code === 'file_too_large');
  assert.equal(tooLargePicker.fetchCalls.length, 0);

  const tooLargeActual = harness({ actualSize: 2 * 1024 * 1024 + 1 });
  await assert.rejects(() => tooLargeActual.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'file_too_large');
  assert.equal(tooLargeActual.fetchCalls.length, 0);

  const empty = harness();
  await assert.rejects(() => empty.service.fetchBancamigaPreview(scope(), nativePick({ size: 0 })), error => error.code === 'file_empty');
  assert.equal(empty.fetchCalls.length, 0);

  const notCsv = harness();
  await assert.rejects(() => notCsv.service.fetchBancamigaPreview(scope(), nativePick({ name: 'movements.txt' })), error => error.code === 'file_invalid_name');
  assert.equal(notCsv.fetchCalls.length, 0);

  const missing = harness({ fileExists: false });
  await assert.rejects(() => missing.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'file_unreadable');
  assert.equal(missing.fetchCalls.length, 0);
});

test('file errors map to safe Spanish messages without echoing raw payload', async () => {
  const h = harness({ responses: [{ status: 400, payload: { code: 'invalid_header', detail: 'raw secret csv row' } }] });
  await assert.rejects(() => h.service.fetchBancamigaPreview(scope(), nativePick()), error => {
    assert.equal(error.code, 'file_error');
    assert.match(error.message, /encabezados/i);
    assert.equal(error.message.includes('raw secret'), false);
    return true;
  });
  assert.equal(h.fetchCalls.length, 1);

  const notFound = harness({ responses: [{ status: 404, payload: { detail: 'other user account' } }] });
  await assert.rejects(() => notFound.service.fetchBancamigaPreview(scope(), nativePick()), error => {
    assert.equal(error.code, 'not_found');
    assert.equal(error.message.includes('other user'), false);
    assert.match(error.message, /HTTP 404/, 'the ordinary preview 404 reports the actual status');
    assert.match(error.message, /ruta|servidor/i, 'a 404 also covers a missing route or a different configured server');
    return true;
  });
  assert.equal(notFound.fetchCalls.length, 1);
});

test('failed requests are never retried and session changes discard the response', async () => {
  const failed = harness({ responses: [{ status: 500, payload: { detail: 'raw backend failure' } }] });
  await assert.rejects(() => failed.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'http');
  assert.equal(failed.fetchCalls.length, 1);

  const changed = harness({ tokens: ['token-a', 'token-b'] });
  await assert.rejects(() => changed.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'session_changed');
  assert.equal(changed.fetchCalls.length, 1);
});

test('response URL mismatch and malformed bodies fail closed', async () => {
  const redirected = harness({ responses: [{ status: 200, url: 'https://evil.invalid/api/bank-import/accounts/42/bancamiga/preview/', payload: payload() }] });
  await assert.rejects(() => redirected.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'invalid_response');

  const malformed = harness({ responses: [{ status: 200, payload: { ...payload(), rows: 'not-an-array' } }] });
  await assert.rejects(() => malformed.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'invalid_response');

  const invalidJson = harness({ responses: [{ status: 200, jsonError: true }] });
  await assert.rejects(() => invalidJson.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'invalid_response');
});

test('preview sanitizes row issue messages and preserves decimal strings exactly', async () => {
  const h = harness({ responses: [{
    status: 200,
    payload: payload({
      rows: [{ line: 3, reference: 'REF-1', occurred_at: '2025-01-31T14:05:06', description: 'Pago', debit: '0001234.5600', credit: null, balance: '10000.00' }],
      file: { name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: 2, accepted_rows: 1, rejected_rows: 1, truncated: false },
      issues: [
        { line: 5, code: 'invalid_credit', message: 'RAW SECRET 999', raw: '999' },
        { line: 6, code: 'future_code', message: 'RAW SECRET 1000' },
      ],
    }),
  }] });
  const result = await h.service.fetchBancamigaPreview(scope(), nativePick());
  assert.equal(result.rows[0].debit, '0001234.5600');
  assert.equal(result.issues[0].message, 'El crédito no es un importe decimal válido.');
  assert.equal(result.issues[1].message, 'La fila se rechazó por un motivo no especificado.');
  assert.equal(JSON.stringify(result).includes('RAW SECRET'), false);
  assert.equal('raw' in result.issues[0], false);
});

test('preview rejects responses for another account or beyond the accepted bounds', async () => {
  const otherAccount = harness({ responses: [{ status: 200, payload: payload({ account: { id: 43, name: 'Otra', currency: 'VES' } }) }] });
  await assert.rejects(() => otherAccount.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'invalid_response');

  const manyRows = Array.from({ length: 5001 }, (_, index) => ({
    line: index + 3, reference: `R-${index}`, occurred_at: '2025-01-31T14:05:06', description: 'Pago', debit: '1.00', credit: null, balance: '2.00',
  }));
  const tooMany = harness({ responses: [{ status: 200, payload: payload({ rows: manyRows, file: { name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: 5001, accepted_rows: 5001, rejected_rows: 0, truncated: false } }) }] });
  await assert.rejects(() => tooMany.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'invalid_response');

  const tooManyIssues = harness({ responses: [{ status: 200, payload: payload({ issues: Array.from({ length: 201 }, (_, index) => ({ line: index + 1, code: 'invalid_date', message: 'x' })) }) }] });
  await assert.rejects(() => tooManyIssues.service.fetchBancamigaPreview(scope(), nativePick()), error => error.code === 'invalid_response');
});

test('an already aborted request sends nothing', async () => {
  const h = harness();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => h.service.fetchBancamigaPreview(scope(), nativePick(), { signal: controller.signal }), error => error.code === 'cancelled');
  assert.equal(h.fetchCalls.length, 0);
});

test('the service never logs or persists the CSV, response or session', () => {
  const source = fs.readFileSync(path.join(root, 'services/bancamigaPreviewService.ts'), 'utf8');
  assert.equal(/console\./.test(source), false);
  assert.equal(/setItemAsync|AsyncStorage|localStorage|sessionStorage/.test(source), false);
});

test('the additive statement digest is exposed exactly and older or malformed payloads stay null', async () => {
  const digest = 'a'.repeat(64);
  const present = harness({ responses: [{ status: 200, payload: payload({ statement_sha256: digest }) }] });
  assert.equal((await present.service.fetchBancamigaPreview(scope(), nativePick())).statementSha256, digest);

  const older = harness({ responses: [{ status: 200, payload: payload() }] });
  assert.equal((await older.service.fetchBancamigaPreview(scope(), nativePick())).statementSha256, null);

  for (const statement_sha256 of ['A'.repeat(64), 'a'.repeat(63), '', null, 42]) {
    const malformed = harness({ responses: [{ status: 200, payload: payload({ statement_sha256 }) }] });
    assert.equal((await malformed.service.fetchBancamigaPreview(scope(), nativePick())).statementSha256, null, String(statement_sha256));
  }
});

test('the additive confirmed rows expose owned receipts and ignore old or malformed shapes', async () => {
  const confirmed = harness({ responses: [{ status: 200, payload: payload({
    confirmed_rows: [
      { line: 3, status: 'created', transaction_id: 201 },
      { line: 4, status: 'linked', transaction_id: 91 },
      { line: 3, status: 'created', transaction_id: 202 },
      { line: 5, status: 'pending', transaction_id: 0 },
      { line: 'x', status: 'created', transaction_id: 1 },
    ],
  }) }] });
  const result = await confirmed.service.fetchBancamigaPreview(scope(), nativePick());
  assert.deepEqual(JSON.parse(JSON.stringify(result.confirmedRows)), [
    { line: 3, status: 'created', transactionId: '201' },
    { line: 4, status: 'linked', transactionId: '91' },
  ]);

  const older = harness({ responses: [{ status: 200, payload: payload() }] });
  assert.deepEqual(JSON.parse(JSON.stringify((await older.service.fetchBancamigaPreview(scope(), nativePick())).confirmedRows)), []);

  for (const confirmed_rows of [null, 'raw', 42, {}]) {
    const malformed = harness({ responses: [{ status: 200, payload: payload({ confirmed_rows }) }] });
    const parsed = await malformed.service.fetchBancamigaPreview(scope(), nativePick());
    assert.deepEqual(JSON.parse(JSON.stringify(parsed.confirmedRows)), [], String(confirmed_rows));
    assert.equal(parsed.rows.length, 2, 'the bank preview stays valid');
  }
});

test('a negative balance is accepted and preserves its exact signed decimal transport string', async () => {
  const h = harness({ responses: [{
    status: 200,
    payload: payload({
      rows: [
        { line: 3, reference: 'REF-1', occurred_at: '2025-01-31T14:05:06', description: 'Pago', debit: '1234.5600', credit: null, balance: '-12.34' },
        { line: 4, reference: 'REF-2', occurred_at: '2025-02-01T09:00:00', description: 'Abono', debit: null, credit: '25.50', balance: '10000.00' },
      ],
      file: { name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: 2, accepted_rows: 2, rejected_rows: 0, truncated: false },
    }),
  }] });
  const result = await h.service.fetchBancamigaPreview(scope(), nativePick());
  assert.equal(h.fetchCalls.length, 1, 'exactly one request');
  assert.equal(result.rows[0].balance, '-12.34', 'the signed transport string is preserved');
  assert.equal(result.rows[1].balance, '10000.00', 'positive balances are still preserved');
});

test('a negative balance keeps its full transport precision', async () => {
  const h = harness({ responses: [{
    status: 200,
    payload: payload({
      rows: [{ line: 3, reference: 'REF-1', occurred_at: '2025-01-31T14:05:06', description: 'Pago', debit: '1.00', credit: null, balance: '-1234.5600' }],
      file: { name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: 2, accepted_rows: 1, rejected_rows: 1, truncated: false },
    }),
  }] });
  const result = await h.service.fetchBancamigaPreview(scope(), nativePick());
  assert.equal(result.rows[0].balance, '-1234.5600', 'the signed transport precision is preserved');
});

test('a malformed signed balance still invalidates the whole preview', async () => {
  const cases = [
    ['-', 'lone minus'],
    ['--1.00', 'double minus'],
    ['+1.00', 'explicit positive sign'],
    ['1.00-', 'trailing minus'],
    ['- 1.00', 'space after minus'],
    ['-.', 'minus and dot'],
    ['-1.2.3', 'multiple dots'],
  ];
  for (const [badBalance, label] of cases) {
    const h = harness({ responses: [{
      status: 200,
      payload: payload({
        rows: [{ line: 3, reference: 'REF-1', occurred_at: '2025-01-31T14:05:06', description: 'Pago', debit: '1.00', credit: null, balance: badBalance }],
        file: { name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: 2, accepted_rows: 1, rejected_rows: 1, truncated: false },
      }),
    }] });
    await assert.rejects(
      () => h.service.fetchBancamigaPreview(scope(), nativePick()),
      error => error.code === 'invalid_response',
      `${label}: ${badBalance}`,
    );
    assert.equal(h.fetchCalls.length, 1, `${label}: the request was made`);
  }
});

test('debit and credit keep their unsigned validation even when balance is signed', async () => {
  const negativeDebit = harness({ responses: [{
    status: 200,
    payload: payload({
      rows: [{ line: 3, reference: 'REF-1', occurred_at: '2025-01-31T14:05:06', description: 'Pago', debit: '-12.34', credit: null, balance: '-12.34' }],
      file: { name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: 2, accepted_rows: 1, rejected_rows: 1, truncated: false },
    }),
  }] });
  await assert.rejects(
    () => negativeDebit.service.fetchBancamigaPreview(scope(), nativePick()),
    error => error.code === 'invalid_response',
    'a negative debit is rejected',
  );

  const negativeCredit = harness({ responses: [{
    status: 200,
    payload: payload({
      rows: [{ line: 3, reference: 'REF-1', occurred_at: '2025-01-31T14:05:06', description: 'Pago', debit: null, credit: '-12.34', balance: '-12.34' }],
      file: { name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: 2, accepted_rows: 1, rejected_rows: 1, truncated: false },
    }),
  }] });
  await assert.rejects(
    () => negativeCredit.service.fetchBancamigaPreview(scope(), nativePick()),
    error => error.code === 'invalid_response',
    'a negative credit is rejected',
  );
});
