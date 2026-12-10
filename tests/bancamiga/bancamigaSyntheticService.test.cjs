/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { loader, root } = require('../binance/binance-harness.cjs');

const SYNTHETIC_ORIGIN = 'http://100.64.5.7:8000/api';
const SYNTHETIC_CSV = [
  '"Cuenta sintetica de prueba";;;',
  'Referencia;Fecha;Hora;Descripcion;Debito;Credito;Saldo',
  'SINT-0001;31/01/25;14:05:06;Compra de prueba;10,00;0;1.000,00',
  'SINT-0002;01/02/25;09:00:00;Abono de prueba;0;25,50;1.025,50',
  '"Saldo Final:0,00"|"Debito Total:0,00"|"Creditos Total:0,00"',
].join('\r\n') + '\r\n';

class TestFormData {
  constructor() { this.parts = []; }
  append(name, value, filename) { this.parts.push({ name, value, filename }); }
  entries() { return this.parts.map(part => [part.name, part.value])[Symbol.iterator](); }
}

const payload = (overrides = {}) => ({
  account: { id: 1, name: 'Bancamiga sintética', currency: 'VES' },
  file: { name: 'extracto-sintetico.csv', size: 296, encoding: 'utf-8', data_rows: 2, accepted_rows: 2, rejected_rows: 0, truncated: false },
  rows: [
    { line: 3, reference: 'SINT-0001', occurred_at: '2025-01-31T14:05:06', description: 'Compra de prueba', debit: '10.00', credit: null, balance: '1000.00' },
    { line: 4, reference: 'SINT-0002', occurred_at: '2025-02-01T09:00:00', description: 'Abono de prueba', debit: null, credit: '25.50', balance: '1025.50' },
  ],
  issues: [],
  ...overrides,
});

const scope = (overrides = {}) => ({ accountId: '42', userId: '7', serverUrl: SYNTHETIC_ORIGIN, ...overrides });
const nativePick = (overrides = {}) => ({ name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1', ...overrides });
const textOf = async blob => Buffer.from(await blob.arrayBuffer()).toString('utf8');

function harness(options = {}) {
  const state = { baseUrl: options.baseUrl ?? SYNTHETIC_ORIGIN };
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

  const env = {};
  if (options.envOrigin !== undefined) env.EXPO_PUBLIC_BANCAMIGA_SYNTHETIC_HTTP_ORIGIN = options.envOrigin;
  const boundaries = {
    '@/api/apiBaseUrl': { API_BASE_URL: options.baseUrl ?? SYNTHETIC_ORIGIN },
    '@/api/apiClient': { __esModule: true, default: { defaults: { get baseURL() { return state.baseUrl; } } } },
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
  const load = loader(boundaries, { __DEV__: options.isDev === true, FormData: TestFormData, process: { env }, Blob });
  const service = load('services/bancamigaPreviewService.ts');
  return { service, state, fetchCalls, fileConstructions, storageGets, storageSets };
}

test('synthetic origin is gated by development, explicit config and exact active base equality', () => {
  const { service } = harness();
  const resolve = service.resolveBancamigaSyntheticPreviewOrigin;
  assert.equal(resolve(SYNTHETIC_ORIGIN, SYNTHETIC_ORIGIN, false), null, 'production must never allow the synthetic origin');
  assert.equal(resolve(SYNTHETIC_ORIGIN, SYNTHETIC_ORIGIN, true), SYNTHETIC_ORIGIN);
  assert.equal(resolve(SYNTHETIC_ORIGIN, undefined, true), null, 'no explicit configuration means no synthetic origin');
  assert.equal(resolve(SYNTHETIC_ORIGIN, '', true), null);
  assert.equal(resolve('http://100.64.5.7:8001/api', SYNTHETIC_ORIGIN, true), null, 'a different port is not the active base');
  assert.equal(resolve('http://100.64.5.7:8000/api/v2', SYNTHETIC_ORIGIN, true), null, 'a different path is not the active base');
  assert.equal(resolve('https://100.64.5.7:8000/api', SYNTHETIC_ORIGIN, true), null, 'the synthetic demo is HTTP only');
  assert.equal(resolve(SYNTHETIC_ORIGIN, 'http://100.64.5.7:8001/api', true), null);
  assert.equal(resolve('http://100.64.5.7:8000/api', SYNTHETIC_ORIGIN + '/', true), SYNTHETIC_ORIGIN, 'trailing slashes normalize like the normal resolver');
});

test('synthetic origin accepts only canonical IPv4 inside 100.64.0.0/10', () => {
  const { service } = harness();
  const resolve = service.resolveBancamigaSyntheticPreviewOrigin;
  const accepts = value => assert.equal(resolve(value, value, true), value);
  const rejects = value => assert.equal(resolve(value, value, true), null);

  accepts('http://100.64.0.1:8000/api');
  accepts('http://100.127.255.254:8000/api');
  rejects('http://100.63.255.255:8000/api');
  rejects('http://100.128.0.1:8000/api');
  rejects('http://10.0.2.2:8000/api');
  rejects('http://192.168.1.5:8000/api');
  rejects('http://127.0.0.1:8000/api');
  rejects('http://100.064.0.1:8000/api');
  rejects('http://0100.64.0.1:8000/api');
  rejects('http://100.64.0.256:8000/api');
  rejects('http://100.64.0001:8000/api');
  rejects('http://100.64.0.1.:8000/api');
  rejects('http://user:password@100.64.0.1:8000/api');
  rejects('http://100.64.0.1:8000/api?redirect=https://example.invalid');
  rejects('http://100.64.0.1:8000/api#fragment');
  rejects('http://*.100.64.0.1:8000/api');
  rejects('https://100.64.0.1:8000/api');
});

test('the synthetic getter reads the inline Expo variable and the active base', () => {
  const enabled = harness({ isDev: true, envOrigin: SYNTHETIC_ORIGIN });
  assert.equal(enabled.service.getBancamigaSyntheticPreviewOrigin(), SYNTHETIC_ORIGIN);

  const production = harness({ isDev: false, envOrigin: SYNTHETIC_ORIGIN });
  assert.equal(production.service.getBancamigaSyntheticPreviewOrigin(), null);

  const unset = harness({ isDev: true });
  assert.equal(unset.service.getBancamigaSyntheticPreviewOrigin(), null);

  const otherBase = harness({ isDev: true, envOrigin: SYNTHETIC_ORIGIN, baseUrl: 'http://100.64.5.8:8000/api' });
  assert.equal(otherBase.service.getBancamigaSyntheticPreviewOrigin(), null);
});

test('the real-file preview accepts the exact configured HTTP server even when it is the demo origin', async () => {
  const h = harness({
    isDev: true,
    envOrigin: SYNTHETIC_ORIGIN,
    responses: [{ status: 200, payload: payload({ account: { id: 42, name: 'Bancamiga VES', currency: 'VES' } }) }],
  });
  const result = await h.service.fetchBancamigaPreview(scope(), nativePick());

  assert.equal(h.fetchCalls.length, 1);
  const { url, init } = h.fetchCalls[0];
  assert.equal(url, `${SYNTHETIC_ORIGIN}/bank-import/accounts/42/bancamiga/preview/`, 'the normal preview keeps its account route');
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers.Authorization, 'Bearer token-a');
  assert.equal('credentials' in init, false);
  assert.equal(init.body.parts[0].name, 'file');
  assert.equal(init.body.parts[0].value.uri, nativePick().uri);
  assert.deepEqual(h.storageGets, ['accessToken', 'accessToken']);
  assert.deepEqual(h.fileConstructions, [nativePick().uri]);
  assert.equal(result.account.id, '42');

  const otherScope = harness({ isDev: true, envOrigin: SYNTHETIC_ORIGIN });
  await assert.rejects(
    () => otherScope.service.fetchBancamigaPreview(scope({ serverUrl: 'http://100.64.5.8:8000/api' }), nativePick()),
    error => error.code === 'invalid_origin',
  );
  assert.equal(otherScope.fetchCalls.length, 0, 'a different origin is never accepted for the normal preview');
});

test('the synthetic preview posts to the fixed dev route without credentials or caller identifiers', async () => {
  const h = harness({ isDev: true, envOrigin: SYNTHETIC_ORIGIN });
  const result = await h.service.fetchBancamigaSyntheticPreview({ accountId: '42', userId: '7', serverUrl: SYNTHETIC_ORIGIN });

  assert.equal(h.fetchCalls.length, 1);
  const { url, init } = h.fetchCalls[0];
  assert.equal(url, `${SYNTHETIC_ORIGIN}/dev/bancamiga/synthetic-preview/`);
  assert.equal(url.includes('/accounts/'), false, 'the synthetic route never carries a real account id');
  assert.equal(new URL(url).pathname, '/api/dev/bancamiga/synthetic-preview/');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.headers.Authorization, undefined, 'the synthetic request never sends a bearer token');
  assert.equal(init.headers.Cookie, undefined);
  assert.equal(init.headers.Accept, 'application/json');
  assert.equal(init.headers['Content-Type'], undefined);
  assert.equal(init.body.parts.length, 1);

  const part = init.body.parts[0];
  assert.equal(part.name, 'file');
  assert.equal(part.filename, undefined, 'native parts carry their own filename');
  assert.equal(part.value.name, 'extracto-sintetico.csv');
  assert.equal(part.value.type, 'text/csv');
  assert.equal(typeof part.value.bytes, 'function');
  assert.equal('uri' in part.value, false);
  assert.deepEqual(Buffer.from(await part.value.bytes()), Buffer.from(SYNTHETIC_CSV, 'utf8'));

  assert.deepEqual(h.fileConstructions, []);
  assert.deepEqual(h.storageGets, [], 'the synthetic path never reads the real session');
  assert.deepEqual(h.storageSets, []);
  assert.equal(result.account.id, '1', 'the backend reports the synthetic account id');
  assert.equal(result.rows[0].debit, '10.00');
});

test('the synthetic preview on web uses a browser Blob with the same embedded statement', async () => {
  const h = harness({ isDev: true, envOrigin: SYNTHETIC_ORIGIN, platform: 'web' });
  await h.service.fetchBancamigaSyntheticPreview(scope());

  const part = h.fetchCalls[0].init.body.parts[0];
  assert.equal(part.filename, 'extracto-sintetico.csv');
  assert.equal(part.value instanceof Blob, true);
  assert.equal(part.value.type, 'text/csv');
  assert.equal(await textOf(part.value), SYNTHETIC_CSV);
  assert.deepEqual(h.fileConstructions, []);
});

test('the synthetic preview keeps cancellation, origin and no-retry invariants', async () => {
  const notDev = harness({ isDev: false, envOrigin: SYNTHETIC_ORIGIN });
  await assert.rejects(() => notDev.service.fetchBancamigaSyntheticPreview(scope()), error => error.code === 'invalid_origin');
  assert.equal(notDev.fetchCalls.length, 0);

  const noSession = harness({ isDev: true, envOrigin: SYNTHETIC_ORIGIN, tokens: [null] });
  const result = await noSession.service.fetchBancamigaSyntheticPreview(scope());
  assert.equal(result.account.id, '1', 'the synthetic demo does not require a real session');
  assert.equal(noSession.fetchCalls.length, 1);
  assert.deepEqual(noSession.storageGets, []);

  const aborted = harness({ isDev: true, envOrigin: SYNTHETIC_ORIGIN });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => aborted.service.fetchBancamigaSyntheticPreview(scope(), { signal: controller.signal }), error => error.code === 'cancelled');
  assert.equal(aborted.fetchCalls.length, 0);

  const originChanged = harness({
    isDev: true,
    envOrigin: SYNTHETIC_ORIGIN,
    responseFactory: () => {
      originChanged.state.baseUrl = 'http://100.64.5.8:8000/api';
      return { status: 200, payload: payload() };
    },
  });
  await assert.rejects(() => originChanged.service.fetchBancamigaSyntheticPreview(scope()), error => error.code === 'invalid_origin');
  assert.equal(originChanged.fetchCalls.length, 1);

  const redirected = harness({ isDev: true, envOrigin: SYNTHETIC_ORIGIN, responses: [{ status: 200, url: 'http://evil.invalid/api', payload: payload() }] });
  await assert.rejects(() => redirected.service.fetchBancamigaSyntheticPreview(scope()), error => error.code === 'invalid_response');

  const failed = harness({ isDev: true, envOrigin: SYNTHETIC_ORIGIN, responses: [{ status: 500, payload: { detail: 'raw backend failure' } }] });
  await assert.rejects(() => failed.service.fetchBancamigaSyntheticPreview(scope()), error => error.code === 'http');
  assert.equal(failed.fetchCalls.length, 1, 'a failed synthetic request is never retried');
});

test('the real-file preview keeps the authenticated account upload unchanged', async () => {
  const normalOrigin = 'https://api.example.test/api';
  const h = harness({
    baseUrl: normalOrigin,
    responses: [{ status: 200, payload: payload({ account: { id: 42, name: 'Bancamiga VES', currency: 'VES' } }) }],
  });
  const result = await h.service.fetchBancamigaPreview(
    { accountId: '42', userId: '7', serverUrl: normalOrigin },
    nativePick(),
  );

  assert.equal(h.fetchCalls.length, 1);
  const { url, init } = h.fetchCalls[0];
  assert.equal(url, `${normalOrigin}/bank-import/accounts/42/bancamiga/preview/`);
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers.Authorization, 'Bearer token-a');
  assert.equal(init.headers.Accept, 'application/json');
  assert.equal('credentials' in init, false, 'the normal upload keeps its default cookie behavior');
  assert.deepEqual(h.storageGets, ['accessToken', 'accessToken']);
  assert.deepEqual(h.fileConstructions, [nativePick().uri]);
  assert.equal(init.body.parts[0].value.uri, nativePick().uri);
  assert.equal(result.account.id, '42');
});

test('the synthetic path never logs, stores or reads caller files', () => {
  const source = fs.readFileSync(path.join(root, 'services/bancamigaPreviewService.ts'), 'utf8');
  assert.equal(/console\./.test(source), false);
  assert.equal(/setItemAsync|AsyncStorage|localStorage|sessionStorage/.test(source), false);
  assert.match(source, /process\.env\.EXPO_PUBLIC_BANCAMIGA_SYNTHETIC_HTTP_ORIGIN/);
});
