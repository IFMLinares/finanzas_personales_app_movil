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

const DIGEST = 'a'.repeat(64);
const scope = (overrides = {}) => ({ accountId: '42', userId: '7', serverUrl: 'https://offline.invalid/api', ...overrides });
const nativePick = (overrides = {}) => ({
  name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1', ...overrides,
});
const decisions = () => [
  { line: 3, action: 'new', category_id: 12 },
  { line: 4, action: 'link', transaction_id: 91 },
  { line: 5, action: 'pending' },
];
const receipt = (overrides = {}) => ({
  statement_sha256: DIGEST,
  results: [
    { line: 3, action: 'new', status: 'created', transaction_id: 201 },
    { line: 4, action: 'link', status: 'linked', transaction_id: 91 },
    { line: 5, action: 'pending', status: 'pending', transaction_id: null },
  ],
  ...overrides,
});

function harness(options = {}) {
  const fetchCalls = [];
  const fileConstructions = [];
  let tokenIndex = 0;
  const tokens = options.tokens ?? ['token-a'];
  let responseIndex = 0;
  const responses = options.responses ?? [];
  class FakeFile {
    constructor(uri) { fileConstructions.push(uri); this.uri = uri; this.exists = options.fileExists ?? true; this.size = options.actualSize ?? 184; }
    get name() { return 'native-statement.csv'; }
    get type() { return 'text/csv'; }
  }
  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init });
    if (options.networkError) throw new Error('offline');
    const chosen = responses[responseIndex++] ?? { status: 200, payload: receipt() };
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
        if (options.tokenError) throw new Error('storage unavailable');
        if (key !== 'accessToken') return null;
        return tokens[Math.min(tokenIndex++, tokens.length - 1)];
      },
      setItemAsync: async () => {},
      deleteItemAsync: async () => {},
    },
    'expo/fetch': { fetch: fetchImpl },
    'expo-file-system': { File: FakeFile },
  };
  const load = loader(boundaries, { __DEV__: options.isDev === true, FormData: TestFormData });
  const service = load('services/bancamigaConfirmationService.ts');
  return { service, fetchCalls, fileConstructions };
}

async function confirm(overrides = {}) {
  const h = harness(overrides.harness);
  try {
    const result = await h.service.confirmBancamigaStatement(
      overrides.scope ?? scope(),
      overrides.pick ?? nativePick(),
      { statementSha256: Object.hasOwn(overrides, 'digest') ? overrides.digest : DIGEST, decisions: overrides.decisions ?? decisions() },
      overrides.options ?? {},
    );
    return { ...h, result };
  } catch (error) {
    return { ...h, error };
  }
}

test('confirmation sends the original file, exact digest and explicit decisions in one authenticated POST', async () => {
  const { service, fetchCalls } = harness();
  const result = await service.confirmBancamigaStatement(scope(), nativePick(), {
    statementSha256: DIGEST,
    decisions: decisions(),
  });

  assert.equal(fetchCalls.length, 1, 'exactly one write request and no retry');
  const [call] = fetchCalls;
  assert.equal(call.init.method, 'POST');
  assert.equal(call.url, `https://offline.invalid/api/bank-import/accounts/42/bancamiga/confirm/`);
  assert.equal(call.init.headers.Authorization, 'Bearer token-a');
  assert.equal(call.init.redirect, 'error');
  assert.deepEqual(call.init.body.parts.map(part => part.name), ['file', 'statement_sha256', 'decisions']);
  assert.equal(call.init.body.parts[0].value.uri, nativePick().uri, 'the original picker file is resent');
  assert.equal(call.init.body.parts[1].value, DIGEST);
  assert.equal(call.init.body.parts[2].value, JSON.stringify(decisions()));
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    statementSha256: DIGEST,
    results: [
      { line: 3, action: 'new', status: 'created', transactionId: '201' },
      { line: 4, action: 'link', status: 'linked', transactionId: '91' },
      { line: 5, action: 'pending', status: 'pending', transactionId: null },
    ],
  });
});

test('an individual new decision carries optional notes and never sends blank notes', async () => {
  const noted = await confirm({
    decisions: [{ line: 3, action: 'new', category_id: 12, notes: '  nota individual  ' }],
    harness: { responses: [{ status: 200, payload: {
      statement_sha256: DIGEST,
      results: [{ line: 3, action: 'new', status: 'created', transaction_id: 201 }],
    } }] },
  });
  assert.equal(noted.fetchCalls.length, 1);
  assert.deepEqual(JSON.parse(noted.fetchCalls[0].init.body.parts[2].value), [
    { line: 3, action: 'new', category_id: 12, notes: 'nota individual' },
  ]);

  const blank = await confirm({
    decisions: [{ line: 3, action: 'new', category_id: 12, notes: '   ' }],
    harness: { responses: [{ status: 200, payload: {
      statement_sha256: DIGEST,
      results: [{ line: 3, action: 'new', status: 'created', transaction_id: 201 }],
    } }] },
  });
  assert.deepEqual(JSON.parse(blank.fetchCalls[0].init.body.parts[2].value), [
    { line: 3, action: 'new', category_id: 12 },
  ]);

  const tooLong = await confirm({
    decisions: [{ line: 3, action: 'new', category_id: 12, notes: '😀'.repeat(1001) }],
  });
  assert.equal(tooLong.fetchCalls.length, 0);
  assert.equal(tooLong.error.code, 'invalid_notes');
  assert.match(tooLong.error.message, /1000/);
});

test('an individual new decision carries an optional edited title and rejects invalid ones', async () => {
  const titled = await confirm({
    decisions: [{ line: 3, action: 'new', category_id: 12, title: '  Concepto editado  ' }],
    harness: { responses: [{ status: 200, payload: {
      statement_sha256: DIGEST,
      results: [{ line: 3, action: 'new', status: 'created', transaction_id: 201 }],
    } }] },
  });
  assert.equal(titled.fetchCalls.length, 1);
  assert.deepEqual(JSON.parse(titled.fetchCalls[0].init.body.parts[2].value), [
    { line: 3, action: 'new', category_id: 12, title: 'Concepto editado' },
  ]);

  const both = await confirm({
    decisions: [{ line: 3, action: 'new', category_id: 12, notes: 'nota', title: 'Concepto' }],
    harness: { responses: [{ status: 200, payload: {
      statement_sha256: DIGEST,
      results: [{ line: 3, action: 'new', status: 'created', transaction_id: 201 }],
    } }] },
  });
  assert.deepEqual(JSON.parse(both.fetchCalls[0].init.body.parts[2].value), [
    { line: 3, action: 'new', category_id: 12, notes: 'nota', title: 'Concepto' },
  ]);

  const untouched = await confirm({
    decisions: [{ line: 3, action: 'new', category_id: 12 }],
    harness: { responses: [{ status: 200, payload: {
      statement_sha256: DIGEST,
      results: [{ line: 3, action: 'new', status: 'created', transaction_id: 201 }],
    } }] },
  });
  assert.deepEqual(JSON.parse(untouched.fetchCalls[0].init.body.parts[2].value), [
    { line: 3, action: 'new', category_id: 12 },
  ], 'an untouched title keeps the exact legacy decision');

  for (const title of ['   ', '', '😀'.repeat(101)]) {
    const invalid = await confirm({ decisions: [{ line: 3, action: 'new', category_id: 12, title }] });
    assert.equal(invalid.fetchCalls.length, 0, JSON.stringify(title.slice(0, 4)));
    assert.equal(invalid.error.code, 'invalid_title');
    assert.match(invalid.error.message, /concepto|100/i);
  }
});

test('a missing or malformed digest can never post', async () => {
  for (const digest of [undefined, null, '', 'A'.repeat(64), 'a'.repeat(63), 'g'.repeat(64)]) {
    const result = await confirm({ digest });
    assert.equal(result.fetchCalls.length, 0, String(digest));
    assert.equal(result.error.code, 'invalid_statement_sha256');
    assert.match(result.error.message, /archivo/i);
  }
});

test('invalid, excessive or duplicate decisions are rejected before any request', async () => {
  const variants = [
    [],
    [{ line: 3, action: 'unknown' }],
    [{ line: 0, action: 'pending' }],
    [{ line: 3, action: 'new' }],
    [{ line: 3, action: 'new', category_id: 0 }],
    [{ line: 3, action: 'link', transaction_id: -1 }],
    [{ line: 3, action: 'pending', category_id: 1 }],
    [{ line: 3, action: 'pending' }, { line: 3, action: 'pending' }],
  ];
  for (const value of variants) {
    const result = await confirm({ decisions: value });
    assert.equal(result.fetchCalls.length, 0, JSON.stringify(value).slice(0, 80));
    assert.equal(result.error.code, 'invalid_decisions', JSON.stringify(value).slice(0, 80));
  }

  const duplicateLink = await confirm({ decisions: [
    { line: 3, action: 'link', transaction_id: 91 },
    { line: 4, action: 'link', transaction_id: 91 },
  ] });
  assert.equal(duplicateLink.fetchCalls.length, 0);
  assert.equal(duplicateLink.error.code, 'duplicate_link');

  const tooMany = await confirm({ decisions: Array.from({ length: 101 }, (_, index) => ({ line: index + 3, action: 'pending' })) });
  assert.equal(tooMany.fetchCalls.length, 0);
  assert.equal(tooMany.error.code, 'too_many_decisions');
});

test('the configured origin and current session are rechecked before and after the write', async () => {
  const mismatch = await confirm({ scope: scope({ serverUrl: 'https://other.invalid/api' }) });
  assert.equal(mismatch.fetchCalls.length, 0);
  assert.equal(mismatch.error.code, 'invalid_origin');

  const expired = await confirm({ harness: { tokens: ['token-a', 'token-b'] } });
  assert.equal(expired.fetchCalls.length, 1);
  assert.equal(expired.error.code, 'session_changed');
});

test('the selected scope and configured server are validated independently of the picker file', async () => {
  for (const bad of [
    scope({ accountId: '0' }),
    scope({ accountId: '1.5' }),
    scope({ userId: '' }),
  ]) {
    const result = await confirm({ scope: bad });
    assert.equal(result.fetchCalls.length, 0);
    assert.equal(result.error.code, 'invalid_scope');
  }

  const missing = await confirm({ harness: { fileExists: false } });
  assert.equal(missing.fetchCalls.length, 0);
  assert.equal(missing.error.code, 'file_unreadable');
});

test('successful results are validated against the exact digest, order and action', async () => {
  const variants = [
    receipt({ statement_sha256: 'b'.repeat(64) }),
    receipt({ results: [] }),
    receipt({ results: receipt().results.slice(0, 2) }),
    receipt({ results: [receipt().results[0], receipt().results[1], { line: 5, action: 'link', status: 'pending', transaction_id: null }] }),
    receipt({ results: [receipt().results[0], receipt().results[1], { line: 5, action: 'pending', status: 'pending', transaction_id: 9 }] }),
    receipt({ results: [receipt().results[0], receipt().results[1], { line: 5, action: 'pending', status: 'created', transaction_id: null }] }),
    receipt({ results: [{ line: 3, action: 'new', status: 'created', transaction_id: '201' }, receipt().results[1], receipt().results[2]] }),
  ];
  for (const payload of variants) {
    const result = await confirm({ harness: { responses: [{ status: 200, payload }] } });
    assert.equal(result.fetchCalls.length, 1);
    assert.equal(result.error.code, 'invalid_response', JSON.stringify(payload).slice(0, 100));
  }
});

test('server rejections stay explicit, safe and never claim success', async () => {
  const cases = [
    [400, { code: 'invalid_decisions', detail: 'raw body must not leak' }, /decisi/i],
    [409, { code: 'statement_digest_mismatch', detail: 'raw body must not leak' }, /archivo|digest|cambi/i],
    [409, { code: 'already_confirmed', detail: 'raw body must not leak' }, /confirm/i],
    [409, { code: 'binance_p2p_recorded', detail: 'raw body must not leak' }, /P2P|Binance/i],
    [401, { code: 'authentication_failed', detail: 'raw body must not leak' }, /sesi/i],
    [404, { code: 'not_found', detail: 'raw body must not leak' }, /404|cuenta|ruta/i],
  ];
  for (const [status, payload, pattern] of cases) {
    const result = await confirm({ harness: { responses: [{ status, payload }] } });
    assert.equal(result.fetchCalls.length, 1, `${status} no retry`);
    assert.equal(typeof result.error?.message, 'string');
    assert.match(result.error.message, pattern);
    assert.equal(result.error.message.includes('raw body must not leak'), false);
    assert.equal(result.error.message.includes('created'), false);
  }

  const unavailable = await confirm({ harness: { responses: [{ status: 500, payload: {} }] } });
  assert.equal(unavailable.error.code, 'http');

  const network = await confirm({ harness: { networkError: true } });
  assert.equal(network.fetchCalls.length, 1);
  assert.equal(network.error.code, 'network');
});

test('server note validation is exposed as a bounded note error without echoing the body', async () => {
  const result = await confirm({ harness: { responses: [{ status: 400, payload: { code: 'invalid_notes', detail: 'raw body must not leak' } }] } });
  assert.equal(result.fetchCalls.length, 1);
  assert.equal(result.error.code, 'invalid_notes');
  assert.match(result.error.message, /1000/);
  assert.equal(result.error.message.includes('raw body must not leak'), false);
});

test('server title validation is exposed as a safe concept error without echoing the body', async () => {
  for (const [code, pattern] of [['invalid_title', /concepto/i], ['title_too_long', /100/]]) {
    const result = await confirm({ harness: { responses: [{ status: 400, payload: { code, detail: 'raw body must not leak' } }] } });
    assert.equal(result.fetchCalls.length, 1, code);
    assert.equal(result.error.code, 'invalid_title');
    assert.match(result.error.message, pattern);
    assert.equal(result.error.message.includes('raw body must not leak'), false);
  }
});

test('an aborted or stale confirmation is reported as cancelled, not success', async () => {
  const controller = new AbortController();
  const h = harness({ responses: [{ status: 200, payload: receipt() }] });
  controller.abort();
  await assert.rejects(
    h.service.confirmBancamigaStatement(scope(), nativePick(), { statementSha256: DIGEST, decisions: decisions() }, { signal: controller.signal }),
    error => error.code === 'cancelled',
  );
  assert.equal(h.fetchCalls.length, 0);
});

test('the confirmation service never logs, stores or retries', () => {
  const source = fs.readFileSync(path.join(root, 'services/bancamigaConfirmationService.ts'), 'utf8');
  assert.equal(/console\./.test(source), false);
  assert.equal(/AsyncStorage|SecureStore\.setItem|localStorage|sessionStorage/.test(source), false);
  assert.equal(/setTimeout\([^)]*fetch|retry/i.test(source), false);
});
