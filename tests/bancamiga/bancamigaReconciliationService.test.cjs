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

const candidate = (overrides = {}) => ({
  id: 91,
  kind: 'expense',
  occurred_at: '2025-01-31T14:05:06+00:00',
  amount: '1234.5600',
  currency: 'VES',
  ...overrides,
});

function harness(options = {}) {
  const fetchCalls = [];
  let responseIndex = 0;
  const responses = options.responses ?? [];
  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init });
    const chosen = responses[responseIndex++] ?? { status: 200, payload: payload() };
    return {
      status: chosen.status,
      url: chosen.url === undefined ? url : chosen.url,
      json: async () => chosen.payload,
    };
  };

  class FakeFile {
    constructor(uri) { this.uri = uri; this.exists = true; this.size = 184; }
    get name() { return 'native-statement.csv'; }
    get type() { return 'text/csv'; }
  }

  const boundaries = {
    '@/api/apiBaseUrl': { API_BASE_URL: 'https://offline.invalid/api' },
    '@/api/apiClient': { __esModule: true, default: { defaults: { baseURL: 'https://offline.invalid/api' } } },
    'react-native': { Platform: { OS: 'android' } },
    'expo-secure-store': {
      getItemAsync: async () => 'token-a',
      setItemAsync: async () => {},
      deleteItemAsync: async () => {},
    },
    'expo/fetch': { fetch: fetchImpl },
    'expo-file-system': { File: FakeFile },
  };
  const load = loader(boundaries, { __DEV__: false, FormData: TestFormData });
  const service = load('services/bancamigaPreviewService.ts');
  return { service, fetchCalls };
}

async function read(options) {
  const h = harness(options);
  const result = await h.service.fetchBancamigaPreview(scope(), nativePick());
  return { result, fetchCalls: h.fetchCalls };
}

test('optional reconciliation keeps exact read-only candidates and finite counts', async () => {
  const { result, fetchCalls } = await read({ responses: [{ status: 200, payload: payload({
    reconciliation: {
      complete: true,
      rows: [
        {
          line: 3,
          candidate_count: 1,
          candidates: [candidate({ opaque_note: 'secret source text', provider_id: 'order-1' })],
        },
        {
          line: 4,
          candidate_count: 2,
          candidates: [
            candidate({ id: 92, kind: 'binance_p2p', occurred_at: '2025-02-01T03:00:00.123456+00:00', amount: '2500.0000' }),
            candidate({ id: 93, kind: 'income', occurred_at: '2025-02-01T09:00:00Z', amount: '2500.00' }),
          ],
        },
      ],
    },
  }) }] });

  assert.equal(fetchCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(result.reconciliation)), {
    complete: true,
    rows: [
      {
        line: 3,
        candidate_count: 1,
        candidates: [{ id: '91', kind: 'expense', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' }],
      },
      {
        line: 4,
        candidate_count: 2,
        candidates: [
          { id: '92', kind: 'binance_p2p', occurred_at: '2025-02-01T03:00:00.123456+00:00', amount: '2500.0000', currency: 'VES' },
          { id: '93', kind: 'income', occurred_at: '2025-02-01T09:00:00Z', amount: '2500.00', currency: 'VES' },
        ],
      },
    ],
  });
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('secret source text'), false);
  assert.equal(serialized.includes('order-1'), false);
  assert.equal(serialized.includes('opaque_note'), false);
});

test('absent or incomplete reconciliation stays unavailable instead of reporting no matches', async () => {
  const absent = await read({ responses: [{ status: 200, payload: payload() }] });
  assert.equal(absent.result.reconciliation, null);

  const explicitNull = await read({ responses: [{ status: 200, payload: payload({ reconciliation: null }) }] });
  assert.equal(explicitNull.result.reconciliation, null);

  const incomplete = await read({ responses: [{ status: 200, payload: payload({ reconciliation: { complete: false, rows: [] } }) }] });
  assert.deepEqual(JSON.parse(JSON.stringify(incomplete.result.reconciliation)), { complete: false, rows: [] });
});

test('malformed reconciliation degrades to unavailable without losing the bank preview', async () => {
  const rows = payload().rows;
  const valid = () => ({ complete: true, rows: [
    { line: 3, candidates: [candidate()], candidate_count: 1 },
    { line: 4, candidates: [], candidate_count: 0 },
  ] });
  const five = Array.from({ length: 5 }, (_, index) => candidate({ id: index + 1 }));
  const variants = [
    ['non-object', 'not-an-object'],
    ['complete missing', { rows: [] }],
    ['complete not boolean', { complete: 'true', rows: [] }],
    ['rows not array', { complete: true, rows: {} }],
    ['missing accepted row', { complete: true, rows: [
      { line: 3, candidates: [], candidate_count: 0 },
    ] }],
    ['line zero', { complete: true, rows: [
      { line: 0, candidates: [], candidate_count: 0 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['line string', { complete: true, rows: [
      { line: '3', candidates: [], candidate_count: 0 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['line not accepted', { complete: true, rows: [
      { line: 3, candidates: [], candidate_count: 0 },
      { line: 99, candidates: [], candidate_count: 0 },
    ] }],
    ['duplicate line', { complete: true, rows: [
      { line: 3, candidates: [], candidate_count: 0 },
      { line: 3, candidates: [], candidate_count: 0 },
    ] }],
    ['candidates not array', { complete: true, rows: [
      { line: 3, candidates: {}, candidate_count: 0 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['candidate id zero', { complete: true, rows: [
      { line: 3, candidates: [candidate({ id: 0 })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['candidate id string', { complete: true, rows: [
      { line: 3, candidates: [candidate({ id: '91' })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['candidate id fraction', { complete: true, rows: [
      { line: 3, candidates: [candidate({ id: 9.5 })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['duplicate candidate ids', { complete: true, rows: [
      { line: 3, candidates: [candidate(), candidate()], candidate_count: 2 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['unknown kind', { complete: true, rows: [
      { line: 3, candidates: [candidate({ kind: 'crypto' })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['bad occurred_at', { complete: true, rows: [
      { line: 3, candidates: [candidate({ occurred_at: '2025-01-31' })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['impossible occurred_at', { complete: true, rows: [
      { line: 3, candidates: [candidate({ occurred_at: '2025-13-40T25:61:61+00:00' })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['negative amount', { complete: true, rows: [
      { line: 3, candidates: [candidate({ amount: '-1.00' })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['comma amount', { complete: true, rows: [
      { line: 3, candidates: [candidate({ amount: '1,00' })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['currency not text', { complete: true, rows: [
      { line: 3, candidates: [candidate({ currency: 86 })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['too many shown', { complete: true, rows: [
      { line: 3, candidates: Array.from({ length: 6 }, (_, index) => candidate({ id: index + 1 })), candidate_count: 6 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['count below shown', { complete: true, rows: [
      { line: 3, candidates: [candidate(), candidate({ id: 92 })], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['count above five without five shown', { complete: true, rows: [
      { line: 3, candidates: [candidate()], candidate_count: 5 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['positive count with empty shown list', { complete: true, rows: [
      { line: 3, candidates: [], candidate_count: 1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['count too large', { complete: true, rows: [
      { line: 3, candidates: five, candidate_count: 5001 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['count negative', { complete: true, rows: [
      { line: 3, candidates: [], candidate_count: -1 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['count fraction', { complete: true, rows: [
      { line: 3, candidates: [], candidate_count: 1.5 },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['count string', { complete: true, rows: [
      { line: 3, candidates: [], candidate_count: '1' },
      { line: 4, candidates: [], candidate_count: 0 },
    ] }],
    ['more entries than rows', { complete: true, rows: [
      { line: 3, candidates: [], candidate_count: 0 },
      { line: 4, candidates: [], candidate_count: 0 },
      { line: 5, candidates: [], candidate_count: 0 },
    ] }],
  ];
  for (const [label, reconciliation] of variants) {
    const { result, fetchCalls } = await read({ responses: [{ status: 200, payload: payload({ reconciliation }) }] });
    assert.equal(result.reconciliation, null, label);
    assert.equal(result.rows.length, rows.length, `${label}: the base preview is intact`);
    assert.equal(fetchCalls.length, 1, `${label}: no retry`);
  }

  const accepted = await read({ responses: [{ status: 200, payload: payload({ reconciliation: valid() }) }] });
  assert.equal(accepted.result.reconciliation.rows.length, 2);
  assert.equal(accepted.result.rows.length, rows.length);

  const fiveShown = await read({ responses: [{ status: 200, payload: payload({ reconciliation: {
    complete: true,
    rows: [
      { line: 3, candidates: five, candidate_count: 5 },
      { line: 4, candidates: [], candidate_count: 0 },
    ],
  } }) }] });
  assert.equal(fiveShown.result.reconciliation.rows[0].candidates.length, 5);
  assert.equal(fiveShown.result.reconciliation.rows[0].candidate_count, 5);
});

test('an incomplete comparison ignores partial entries instead of exposing them', async () => {
  for (const rows of [
    [{ line: 3, candidates: [candidate()], candidate_count: 1 }],
    'not-an-array',
  ]) {
    const { result } = await read({ responses: [{ status: 200, payload: payload({ reconciliation: { complete: false, rows } }) }] });
    assert.deepEqual(JSON.parse(JSON.stringify(result.reconciliation)), { complete: false, rows: [] });
    assert.equal(result.rows.length, 2);
  }
});

test('reconciliation parsing keeps the existing upload and response behavior intact', async () => {
  const h = harness({ responses: [{ status: 200, payload: payload({ reconciliation: { complete: true, rows: [
    { line: 3, candidates: [], candidate_count: 0 },
    { line: 4, candidates: [], candidate_count: 0 },
  ] } }) }] });
  const result = await h.service.fetchBancamigaPreview(scope(), nativePick());
  assert.equal(h.fetchCalls.length, 1);
  assert.equal(h.fetchCalls[0].init.method, 'POST');
  assert.equal(h.fetchCalls[0].init.body.parts.length, 1);
  assert.equal(h.fetchCalls[0].init.body.parts[0].name, 'file');
  assert.equal(h.fetchCalls[0].init.headers.Authorization, 'Bearer token-a');
  assert.equal(result.rows[0].debit, '1234.5600');
  assert.equal(result.rows[1].credit, '2500.00');
  assert.deepEqual(Array.from(result.reconciliation.rows, row => row.line), [3, 4]);
});

test('the reconciliation parser never logs or persists anything', () => {
  const source = fs.readFileSync(path.join(root, 'services/bancamigaPreviewService.ts'), 'utf8');
  assert.equal(/console\./.test(source), false);
  assert.equal(/AsyncStorage|localStorage|sessionStorage/.test(source), false);
});
