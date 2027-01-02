const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');

const serverUrl = 'https://offline.invalid/api';
const httpUrl = 'http://offline.invalid/api';
const tick = () => new Promise(resolve => setImmediate(resolve));
// Values cross a vm boundary, so compare plain data instead of foreign prototypes.
const plain = value => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let index = 0; index < 8; index += 1) await tick(); };

const settings = { default_destination_account: 84, import_from: '2026-01-01T00:00:00Z', revision: 3, ledger_currency: 'USD', source_asset: 'USDT' };
const ready = { id: '11111111-1111-4111-8111-111111111111', fingerprint: 'a'.repeat(64), provider_id: 'p2p-1',
  source: 'p2p', kind: 'transfer', status: 'ready', selected: false, original_asset: 'USDT', source_amount: '10.0000',
  gross_amount: '10.1000', reported_fee: '0.1', principal: '10.0000', fee: '0.1', fiat_currency: 'VES', fiat_amount: '950.0000',
  effective_rate: '95', advertised_rate: '95', timestamp: '2026-01-03T12:00:00Z', title: 'Cambio P2P a Banco',
  destination_account: { id: 84, name: 'Banco', currency: 'VES' }, reasons: [], history_only: false,
  existing_record_status: 'no_match' };
const ambiguous = { ...ready, id: '22222222-2222-4222-8222-222222222222', fingerprint: 'b'.repeat(64), source: 'pay',
  kind: 'review', status: 'review', title: null, destination_account: null, fiat_amount: null, fiat_currency: null,
  reasons: ['unsupported_or_unverified_movement'] };
const historical = { ...ready, id: '33333333-3333-4333-8333-333333333333', fingerprint: 'c'.repeat(64), kind: 'review',
  status: 'history', history_only: true, timestamp: '2025-12-01T12:00:00Z', title: null, destination_account: null };
const legacy = { ...ready, id: '44444444-4444-4444-8444-444444444444', fingerprint: 'd'.repeat(64), status: 'review',
  existing_record_status: 'possible_legacy_duplicate', reasons: ['possible_legacy_duplicate'] };
const consumed = { ...ready, id: '55555555-5555-4555-8555-555555555555', fingerprint: 'e'.repeat(64), status: 'consumed',
  existing_record_status: 'linked' };
const imported = { ...ready, id: '66666666-6666-4666-8666-666666666666', fingerprint: 'f'.repeat(64), status: 'history',
  history_only: true, existing_record_status: 'imported' };
const previewOf = events => ({ settings, events, balances: [], history_complete: false, warnings: [] });

const secureStore = { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
  getItemAsync: async key => (key === 'accessToken' ? 'synthetic-token' : null), setItemAsync: async () => {} };

const consentKey = (userId, serverUrl) =>
  `binance_history_http_consent_v1.${userId}.${serverUrl.split('').map(char => char.charCodeAt(0).toString(16).padStart(4, '0')).join('')}`;

const client = { defaults: { baseURL: serverUrl }, request: async () => ({ data: { accounts: [] } }) };
const loadService = () => loader({ '@/api/apiClient': { __esModule: true, default: client }, 'expo-secure-store': secureStore })('services/binanceHistoryPending.ts');

function runnerHarness(options = {}) {
  const calls = [];
  const consentCalls = [];
  let now = options.now ?? 0;
  let url = options.url ?? serverUrl;
  let consentDoc = options.consent ?? null;
  const accounts = options.accounts ?? [{ accountId: '42', accountName: 'Binance USD' }];
  const previews = options.previews ?? { 42: previewOf([ready]) };
  const { BinanceHistoryPendingRunner } = loadService();
  const runner = new BinanceHistoryPendingRunner({
    userId: options.userId === undefined ? '7' : options.userId,
    serverUrl: () => url,
    now: () => now,
    consent: async scope => {
      consentCalls.push(scope);
      if (options.consentFails) throw new Error('consent storage failed');
      return consentDoc;
    },
    settings: async (accountId, permission, signal) => {
      calls.push({ kind: 'settings', accountId, permission, signal });
      if (options.settingsFor) return options.settingsFor(accountId);
      return options.syncSettings ?? settings;
    },
    previewSavedHttp: async (accountId, days, permission, signal) => {
      calls.push({ kind: 'preview', accountId, days, permission, signal });
      const entry = options.previewFor ? options.previewFor(accountId) : previews[accountId];
      return typeof entry === 'function' ? entry(signal) : entry;
    },
    discover: async (server, signal) => {
      calls.push({ kind: 'discover', server, signal });
      if (options.discoveryFails) throw new Error('discovery failed');
      return accounts;
    },
    preview: async (accountId, days, permission, signal) => {
      calls.push({ kind: 'preview', accountId, days, permission, signal });
      const entry = options.previewFor ? options.previewFor(accountId) : previews[accountId];
      return typeof entry === 'function' ? entry(signal) : entry;
    },
  });
  return { runner, calls, consentCalls,
    advance: ms => { now += ms; },
    setUrl: value => { url = value; },
    setConsent: value => { consentDoc = value; },
    snapshot: () => runner.snapshot() };
}

function summarySetup({ server = serverUrl, userId = '7',
  accounts = [{ account_id: 42, account_name: 'Binance USD' }, { account_id: 77, account_name: 'Binance 2' }],
  previewFor = accountId => (accountId === '42' ? previewOf([ready, ambiguous]) : previewOf([historical])),
  discoveryFails = false } = {}) {
  const h = uiHarness({ expand: ['BinanceHistoryPendingSummary'],
    confirmation: { boundaries: { 'expo-secure-store': secureStore } } });
  h.setBaseUrl(server);
  h.setAdapter(async config => {
    if (config.url === '/binance/sync/accounts/') {
      if (discoveryFails) throw new Error('discovery failed');
      return { data: { accounts } };
    }
    const match = /^\/binance\/accounts\/(\d+)\/sync\/preview\/$/.exec(config.url);
    if (match) return { data: previewFor(match[1]) };
    return { data: [] };
  });
  const render = () => h.render(h.load('components/binance/BinanceHistoryPendingSummary.tsx').BinanceHistoryPendingSummary,
    { userId, serverUrl: server });
  return { h, render, open: async () => { render(); h.focus(); await flush(); } };
}

function pendingSetup({ preview = previewOf([ready, ambiguous]),
  confirm = async () => [200, { receipt_id: '77777777-7777-4777-8777-777777777777', settings_revision: 3, events: [{ id: ready.id, transaction_id: 87 }] }],
  candidates = [], server = serverUrl, consent = null, httpWire = null, screen = false,
  reviewEvent = ambiguous } = {}) {
  const posts = [];
  const fetches = [];
  const store = new Map();
  if (consent) store.set(consentKey(consent.userId, consent.serverUrl), JSON.stringify(consent));
  const h = uiHarness({
    expand: ['BinanceHistoryPending', 'BinanceExistingRecordReview', 'BinancePendingSelectionReview', 'MovementDetails'],
    confirmation: {
      boundaries: {
        '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 7, authenticated: true }, isLoading: false }) },
        'expo-secure-store': { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
          getItemAsync: async key => (key === 'accessToken' ? 'synthetic-token' : store.get(key) ?? null),
          setItemAsync: async (key, value) => store.set(key, value) },
        'expo/fetch': { fetch: async (target, options) => {
          fetches.push({ target, method: options.method ?? 'GET', body: options.body, key: options.headers['Idempotency-Key'],
            authorization: options.headers?.Authorization });
          if (target === `${server}/auth/me/`) {
            const id = httpWire?.identity ? await httpWire.identity() : 7;
            return { url: target, status: 200, json: async () => ({ id }) };
          }
          if (httpWire && target === `${server}/binance/accounts/42/sync/settings/` && (options.method ?? 'GET') === 'GET') {
            const [status, payload] = await httpWire.settings();
            return { url: target, status, json: async () => payload };
          }
          if (httpWire && target === `${server}/binance/accounts/42/sync/preview/` && options.method === 'POST') {
            const [status, payload] = await httpWire.preview();
            return { url: target, status, json: async () => payload };
          }
          if (target.includes('/candidates/')) return { url: target, status: 200, json: async () => ({ event_id: reviewEvent.id, fingerprint: reviewEvent.fingerprint, candidates }) };
          if (target.includes('/association/')) return { url: target, status: 200, json: async () => ({ event_id: reviewEvent.id, transaction_id: candidates[0]?.transaction_id ?? 87, status: 'linked' }) };
          assert.equal(target, `${server}/binance/accounts/42/sync/confirm/`);
          const pendingRequest = { body: options.body, key: options.headers['Idempotency-Key'] };
          posts.push(pendingRequest);
          const [status, payload] = await confirm(pendingRequest);
          return { url: target, status, json: async () => payload };
        } },
      },
      globals: { crypto: { randomUUID: () => '99999999-9999-4999-8999-999999999999' } },
    },
  });
  h.setBaseUrl(server);
  h.setAdapter(async config => {
    if (config.url === '/binance/sync/accounts/') return { data: { accounts: [{ account_id: 42, account_name: 'Binance USD' }] } };
    if (config.url === '/binance/accounts/42/sync/preview/') return { data: preview };
    return { data: [] };
  });
  const posted = [];
  const render = () => (screen
    ? h.render(h.load('app/binance/pending.tsx').default, {})
    : h.render(h.load('components/binance/BinanceHistoryPending.tsx').BinanceHistoryPending,
      { userId: '7', serverUrl: server, onPosted: () => posted.push('posted') }));
  return { h, render, posts, fetches, posted, store,
    open: async () => { render(); h.focus(); await flush(); },
    button: title => elements(render()).find(e => e.props.title === title),
    press: async title => {
      const action = elements(render()).find(e => e.props.title === title);
      assert.ok(action && !action.props.disabled, `enabled action: ${title}`);
      await action.props.onPress();
    } };
}

test('the frozen discovery payload is validated strictly and ordered by account id', () => {
  const { parseSyncAccounts } = loadService();
  assert.deepStrictEqual(plain(parseSyncAccounts({ accounts: [{ account_id: 77, account_name: 'B' }, { account_id: 42, account_name: 'A' }] })),
    [{ accountId: '42', accountName: 'A' }, { accountId: '77', accountName: 'B' }]);
  assert.deepStrictEqual(plain(parseSyncAccounts({ accounts: [] })), []);
  for (const invalid of [null, [], {}, { accounts: {} }, { accounts: [{ account_id: '42', account_name: 'A' }] },
    { accounts: [{ account_id: 42 }] }, { accounts: [{ account_id: 0, account_name: 'A' }] },
    { accounts: [{ account_id: 1.5, account_name: 'A' }] }, { accounts: [{ account_id: 42, account_name: '' }] },
    { accounts: [{ account_id: 42, account_name: 'A', extra: true }] },
    { accounts: [{ account_id: 42, account_name: 'A' }, { account_id: 42, account_name: 'B' }] },
    { accounts: [], extra: true }]) {
    assert.throws(() => parseSyncAccounts(invalid));
  }
});

test('pending proposals keep ambiguous, historical, linked and consumed events out of new selection', () => {
  const { historyAccountProposals, historyConfirmBody } = loadService();
  const account = { accountId: '42', accountName: 'Binance USD' };
  const proposals = historyAccountProposals(previewOf([ready, ambiguous, historical, legacy, consumed, imported]), account);
  assert.equal(proposals.state, 'pending');
  assert.deepStrictEqual(plain(proposals.entries.map(entry => entry.event.id)), [ready.id, ambiguous.id, historical.id, legacy.id]);
  assert.deepStrictEqual(plain(proposals.entries.map(entry => entry.selectable)), [true, false, false, false]);
  assert.equal(proposals.selectable, 1);
  assert.equal(proposals.reviewOnly, 3);
  const labels = new Map(proposals.entries.map(entry => [entry.event.id, entry.statusLabel]));
  assert.match(labels.get(ready.id), /Nuevo/);
  assert.match(labels.get(ambiguous.id), /revisi/);
  assert.match(labels.get(historical.id), /historial/i);
  assert.notEqual(labels.get(ambiguous.id), labels.get(historical.id));

  const empty = historyAccountProposals(previewOf([]), account);
  assert.equal(empty.state, 'empty');
  const reviewOnly = historyAccountProposals(previewOf([ambiguous, historical]), account);
  assert.equal(reviewOnly.state, 'review_only');
  assert.equal(reviewOnly.selectable, 0);
  assert.notEqual(empty.message, reviewOnly.message);

  assert.deepStrictEqual(plain(historyConfirmBody([proposals.entries[0]], 3)),
    { settings_revision: 3, events: [{ id: ready.id, fingerprint: ready.fingerprint }] });
  assert.throws(() => historyConfirmBody([], 3));
  assert.throws(() => historyConfirmBody([proposals.entries[1]], 3));
  assert.throws(() => historyConfirmBody([proposals.entries[0], proposals.entries[0]], 3));
  assert.throws(() => historyConfirmBody([{ ...proposals.entries[0], event: { ...ready, fingerprint: 'short' } }], 3));
  assert.throws(() => historyConfirmBody([proposals.entries[0]], -1));
});

test('https focus discovers configured accounts and requests one bounded seven day preview per account', async () => {
  const h = runnerHarness({ accounts: [{ accountId: '42', accountName: 'Binance USD' }, { accountId: '77', accountName: 'Binance 2' }],
    previews: { 42: previewOf([ready]), 77: previewOf([]) } });
  await h.runner.focus();
  assert.deepEqual(h.calls.map(call => [call.kind, call.accountId]), [['discover', undefined], ['preview', '42'], ['preview', '77']]);
  assert.equal(h.calls[0].server, serverUrl);
  for (const call of h.calls.filter(candidate => candidate.kind === 'preview')) assert.equal(call.days, 7);
  assert.equal(h.snapshot().phase, 'ready');
  assert.deepEqual(h.snapshot().accounts.map(account => account.phase), ['ready', 'ready']);
  assert.equal(h.snapshot().accounts[1].proposals.state, 'empty');
});

test('automatic focus repeats no account request within sixty seconds and never runs two previews per account', async () => {
  const h = runnerHarness({ accounts: [{ accountId: '42', accountName: 'Binance USD' }, { accountId: '77', accountName: 'Binance 2' }],
    previews: { 42: previewOf([ready]), 77: previewOf([]) } });
  await h.runner.focus();
  assert.equal(h.calls.length, 3);
  h.runner.stop();
  await h.runner.focus();
  assert.equal(h.calls.length, 3);
  h.advance(60_000);
  await h.runner.focus();
  assert.equal(h.calls.length, 6);

  let release;
  const held = new Promise(resolve => { release = resolve; });
  const blocked = runnerHarness({ accounts: [{ accountId: '42', accountName: 'Binance USD' }], previewFor: () => () => held });
  const first = blocked.runner.focus();
  await tick();
  const second = blocked.runner.focus();
  await tick();
  assert.equal(blocked.calls.filter(call => call.kind === 'preview').length, 1);
  release(previewOf([ready]));
  await Promise.all([first, second]);
});

test('blur aborts in-flight work, discards late results and ignores a changed backend', async () => {
  let captured;
  const h = runnerHarness({ previewFor: () => signal => new Promise(resolve => { captured = { signal, resolve }; }) });
  const running = h.runner.focus();
  await tick();
  assert.ok(captured);
  h.runner.stop();
  assert.equal(captured.signal.aborted, true);
  captured.resolve(previewOf([ready]));
  await running;
  assert.equal(h.snapshot().accounts.find(account => account.accountId === '42')?.proposals ?? null, null);

  let late;
  const moved = runnerHarness({ previewFor: () => signal => new Promise(resolve => { late = { signal, resolve }; }) });
  const pending = moved.runner.focus();
  await tick();
  moved.setUrl('https://other.invalid/api');
  late.resolve(previewOf([ready]));
  await pending;
  assert.equal(moved.snapshot().accounts.find(account => account.accountId === '42')?.proposals ?? null, null);
});

test('http History performs no automatic discovery or preview', async () => {
  const h = runnerHarness({ url: httpUrl });
  await h.runner.focus();
  assert.deepEqual(h.calls, []);
  assert.equal(h.snapshot().phase, 'http_consent');
  assert.match(text(h.snapshot().message), /permiso/i);
  await h.runner.focus();
  assert.deepEqual(h.calls, []);
});

test('http focus loads only the saved consent accounts and previews each through settings plus its exact per-account grant', async () => {
  const h = runnerHarness({ url: httpUrl,
    consent: { version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42', '77'] },
    previews: { 42: previewOf([ready]), 77: previewOf([]) } });
  await h.runner.focus();
  assert.equal(h.calls.filter(call => call.kind === 'discover').length, 0);
  assert.deepStrictEqual(h.calls.filter(call => call.kind === 'settings').map(call => call.accountId).sort(), ['42', '77']);
  assert.deepStrictEqual(h.calls.filter(call => call.kind === 'preview').map(call => call.accountId).sort(), ['42', '77']);
  for (const call of h.calls) {
    assert.deepStrictEqual(plain(call.permission),
      { accountId: call.accountId, serverUrl: httpUrl, purpose: 'history_preview' });
    assert.equal(call.days ?? 7, 7);
  }
  assert.equal(h.snapshot().phase, 'ready');
  assert.deepStrictEqual(h.snapshot().accounts.map(account => account.accountId), ['42', '77']);

  await assert.rejects(h.runner.authorizeAccount('43'));
  assert.deepStrictEqual(plain(await h.runner.authorizeAccount('42')),
    { accountId: '42', serverUrl: httpUrl, purpose: 'history_preview' });
  assert.equal(h.calls.filter(call => call.kind === 'preview').length, 2);
});

test('http focus fails closed without saved consent, on storage errors and after blur or a changed backend', async () => {
  const none = runnerHarness({ url: httpUrl });
  await none.runner.focus();
  assert.deepStrictEqual(none.calls, []);
  assert.equal(none.snapshot().phase, 'http_consent');
  assert.match(text(none.snapshot().message), /permiso/i);

  const denied = runnerHarness({ url: httpUrl, consentFails: true });
  await denied.runner.focus();
  assert.deepStrictEqual(denied.calls, []);
  assert.equal(denied.snapshot().phase, 'error');
  assert.match(text(denied.snapshot().message), /permiso HTTP guardado/);

  const empty = runnerHarness({ url: httpUrl, consent: { version: 1, userId: '7', serverUrl: httpUrl, accounts: [] } });
  await empty.runner.focus();
  assert.deepStrictEqual(empty.calls, []);
  assert.equal(empty.snapshot().phase, 'http_consent');

  let captured;
  const blurred = runnerHarness({ url: httpUrl,
    consent: { version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42'] },
    previewFor: () => signal => new Promise(resolve => { captured = { signal, resolve }; }) });
  const running = blurred.runner.focus();
  await tick();
  assert.ok(captured);
  blurred.runner.stop();
  assert.equal(captured.signal.aborted, true);
  captured.resolve(previewOf([ready]));
  await running;
  assert.equal(blurred.snapshot().accounts.find(account => account.accountId === '42')?.proposals ?? null, null);
});

test('http re-reads the per-account grant before each dispatch and keeps individual automatic throttles', async () => {
  const consent = { version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42', '77'] };
  const h = runnerHarness({ url: httpUrl, consent,
    previews: { 42: previewOf([ready]), 77: previewOf([]) } });
  await h.runner.focus();
  assert.equal(h.calls.filter(call => call.kind === 'preview').length, 2);
  const readsAfterFirst = h.consentCalls.length;
  h.runner.stop();
  await h.runner.focus();
  assert.equal(h.calls.filter(call => call.kind === 'preview').length, 2);
  assert.equal(h.calls.filter(call => call.kind === 'settings').length, 2);
  assert.ok(h.consentCalls.length > readsAfterFirst);

  h.runner.stop();
  h.advance(60_000);
  h.setConsent({ ...consent, accounts: ['42'] });
  await h.runner.focus();
  assert.deepStrictEqual(h.calls.filter(call => call.kind === 'preview').map(call => call.accountId), ['42', '77', '42']);
  assert.deepStrictEqual(h.calls.filter(call => call.kind === 'settings').map(call => call.accountId), ['42', '77', '42']);
  assert.deepStrictEqual(h.snapshot().accounts.map(account => account.accountId), ['42']);

  h.setConsent({ ...consent, accounts: [] });
  await assert.rejects(h.runner.authorizeAccount('42'));
  assert.equal(h.calls.filter(call => call.kind === 'preview').length, 3);
});

test('http saved consent never dispatches preview without a saved cutoff, verified settings or fresh grant', async () => {
  const consent = { version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42'] };
  const noCutoff = runnerHarness({ url: httpUrl, consent, syncSettings: { ...settings, import_from: null } });
  await noCutoff.runner.focus();
  assert.equal(noCutoff.calls.filter(call => call.kind === 'settings').length, 1);
  assert.equal(noCutoff.calls.filter(call => call.kind === 'preview').length, 0);
  assert.match(text(noCutoff.snapshot().accounts[0].message), /límite de importación/);

  const unverified = runnerHarness({ url: httpUrl, consent,
    settingsFor: async () => { throw new Error('connection_not_verified'); } });
  await unverified.runner.focus();
  assert.equal(unverified.calls.filter(call => call.kind === 'preview').length, 0);
  assert.equal(unverified.snapshot().accounts[0].phase, 'error');

  let revoked;
  revoked = runnerHarness({ url: httpUrl, consent,
    settingsFor: async () => {
      revoked.setConsent({ ...consent, accounts: [] });
      return settings;
    } });
  await revoked.runner.focus();
  assert.equal(revoked.calls.filter(call => call.kind === 'preview').length, 0);
  assert.equal(revoked.snapshot().accounts[0].phase, 'error');

  let aborted;
  let releaseSettings;
  const settingsGate = new Promise(resolve => { releaseSettings = resolve; });
  aborted = runnerHarness({ url: httpUrl, consent, settingsFor: () => settingsGate });
  const running = aborted.runner.focus();
  for (let index = 0; index < 20 && !aborted.calls.some(call => call.kind === 'settings'); index += 1) await tick();
  assert.ok(aborted.calls.some(call => call.kind === 'settings'));
  aborted.runner.stop();
  releaseSettings(settings);
  await running;
  assert.equal(aborted.calls.filter(call => call.kind === 'preview').length, 0);
  assert.equal(aborted.snapshot().accounts.find(account => account.accountId === '42')?.proposals ?? null, null);
});

test('saved HTTP consent wires settings and provider preview through the pinned transport, never Axios', async () => {
  const app = pendingSetup({ server: httpUrl,
    consent: { version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42'] }, preview: previewOf([ready]),
    httpWire: { settings: async () => [200, settings], preview: async () => [200, previewOf([ready])] } });
  await app.open();
  assert.equal(app.h.calls.filter(call => call.url === '/binance/sync/accounts/').length, 0);
  assert.equal(app.h.calls.filter(call => call.url === '/binance/accounts/42/sync/preview/').length, 0);
  const settingsCall = app.fetches.find(call => call.target === `${httpUrl}/binance/accounts/42/sync/settings/`);
  const previewCall = app.fetches.find(call => call.target === `${httpUrl}/binance/accounts/42/sync/preview/`);
  assert.equal(settingsCall.method, 'GET');
  assert.equal(previewCall.method, 'POST');
  assert.deepStrictEqual(plain(JSON.parse(previewCall.body)), { days: 7 });
  assert.ok(app.fetches.indexOf(settingsCall) < app.fetches.indexOf(previewCall));
  for (const call of [settingsCall, previewCall]) {
    assert.equal(call.authorization, 'Bearer synthetic-token');
    assert.equal(call.target.startsWith(httpUrl), true);
  }
  assert.ok(app.fetches.filter(call => call.target === `${httpUrl}/auth/me/`).length >= 2);
  assert.match(text(app.render()), /Movimientos de Binance pendientes/);

  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  selectable.props.onPress();
  await app.press('Revisar selección');
  await app.press('Confirmar registro');
  await flush();
  assert.equal(app.posts.length, 1);
  assert.ok(app.fetches.some(call => call.target === `${httpUrl}/binance/accounts/42/sync/confirm/`));
  assert.equal(app.posted.length, 1);
});

test('saved HTTP consent does not POST provider preview when cutoff, verification, grant, backend or user changed', async () => {
  const consent = { version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42'] };
  let app = pendingSetup({ server: httpUrl, consent, httpWire: {
    settings: async () => [200, { ...settings, import_from: null }], preview: async () => [200, previewOf([ready])] } });
  await app.open();
  assert.equal(app.fetches.filter(call => call.target === `${httpUrl}/binance/accounts/42/sync/preview/`).length, 0);
  assert.equal(app.h.calls.filter(call => call.url === '/binance/accounts/42/sync/preview/').length, 0);
  assert.match(text(app.render()), /límite de importación/);

  app = pendingSetup({ server: httpUrl, consent, httpWire: {
    settings: async () => [409, { detail: 'Se requiere una conexión verificada.' }],
    preview: async () => [200, previewOf([ready])] } });
  await app.open();
  assert.equal(app.fetches.filter(call => call.target === `${httpUrl}/binance/accounts/42/sync/preview/`).length, 0);

  app = pendingSetup({ server: httpUrl, consent, httpWire: {
    settings: async () => {
      app.store.set(consentKey('7', httpUrl), JSON.stringify({ ...consent, accounts: [] }));
      return [200, settings];
    },
    preview: async () => [200, previewOf([ready])] } });
  await app.open();
  assert.equal(app.fetches.filter(call => call.target === `${httpUrl}/binance/accounts/42/sync/preview/`).length, 0);

  app = pendingSetup({ server: httpUrl, consent, httpWire: {
    settings: async () => {
      app.h.setBaseUrl('http://other.invalid/api');
      return [200, settings];
    },
    preview: async () => [200, previewOf([ready])] } });
  await app.open();
  assert.equal(app.fetches.filter(call => call.target === `${httpUrl}/binance/accounts/42/sync/preview/`).length, 0);

  let identities = 0;
  app = pendingSetup({ server: httpUrl, consent, httpWire: {
    settings: async () => [200, settings],
    preview: async () => [200, previewOf([ready])],
    identity: async () => { identities += 1; return identities === 1 ? 7 : 8; } } });
  await app.open();
  assert.equal(app.fetches.filter(call => call.target === `${httpUrl}/binance/accounts/42/sync/preview/`).length, 0);
});

test('saved HTTP consent supplies the fresh per-account grant to existing-record review', async () => {
  const candidate = { transaction_id: 87, fingerprint: 'b'.repeat(64), title: 'Transferencia manual', type: 'TR',
    occurred_at: '2026-01-03T13:00:00Z', source_account: { id: 42, name: 'Binance USD', currency: 'USD' },
    destination_account: { id: 84, name: 'Banco', currency: 'VES' }, source_amount: '10.0000', destination_amount: '950.0000',
    reasons: ['within_24_hours', 'source_amount_matches', 'destination_amount_matches'] };
  const app = pendingSetup({ server: httpUrl,
    consent: { version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42'] },
    preview: previewOf([ambiguous]), candidates: [candidate],
    httpWire: { settings: async () => [200, settings], preview: async () => [200, previewOf([ambiguous])] } });
  await app.open();
  await app.press('Buscar registro existente');
  await flush();
  const call = app.fetches.find(fetch => fetch.target.includes('/candidates/'));
  assert.equal(call.target, `${httpUrl}/binance/accounts/42/sync/events/${ambiguous.id}/candidates/`);
  assert.equal(elements(app.render()).find(node => node.props.accessibilityRole === 'radio')?.props.accessibilityState.checked, false);
});

test('History-only previews and confirmations never reuse a Binance-screen preview grant', async () => {
  const httpClient = { defaults: { baseURL: httpUrl }, request: async config => { httpClient.calls.push(config); return { data: {} }; } };
  httpClient.calls = [];
  const { binanceService } = loader({ '@/api/apiClient': { __esModule: true, default: httpClient }, 'expo-secure-store': secureStore })('services/binanceService.ts');
  const historyGrant = { accountId: '42', serverUrl: httpUrl, purpose: 'history_preview' };
  const previewGrant = { accountId: '42', serverUrl: httpUrl, purpose: 'movement_preview' };
  await binanceService.previewMovements(42, 7, historyGrant, undefined, 'history_preview');
  assert.equal(httpClient.calls.length, 1);
  await binanceService.previewMovements(42, 7, previewGrant);
  assert.equal(httpClient.calls.length, 2);
  await assert.rejects(() => binanceService.previewMovements(42, 7, previewGrant, undefined, 'history_preview'),
    error => error.status === 400);
  await assert.rejects(() => binanceService.previewMovements(42, 7, historyGrant), error => error.status === 400);
  assert.equal(httpClient.calls.length, 2);
});

test('pending consultation help is hidden until its information button is tapped', async () => {
  const app = pendingSetup();
  await app.open();
  const help = () => elements(app.render()).find(node => node.props.accessibilityLabel === 'Información sobre movimientos pendientes');
  assert.doesNotMatch(text(app.render()), /Se consultan al abrir Historial/);
  assert.equal(help().props.accessibilityState.expanded, false);
  help().props.onPress();
  assert.match(text(app.render()), /Se consultan al abrir Historial/);
  assert.match(text(app.render()), /últimos 7 días/);
  assert.equal(help().props.accessibilityState.expanded, true);
  help().props.onPress();
  assert.doesNotMatch(text(app.render()), /Se consultan al abrir Historial/);
});

test('pending cards are newest first, with undated cards last', async () => {
  const app = pendingSetup({ preview: previewOf([
    { ...ambiguous, timestamp: null },
    ready,
    { ...historical, timestamp: '2026-01-04T12:00:00Z' },
  ]) });
  await app.open();
  assert.deepEqual(text(app.render()).match(/Fecha: (?:\d{2}\/\d{2}\/\d{4}|Sin fecha informada)/g), [
    'Fecha: 04/01/2026', 'Fecha: 03/01/2026', 'Fecha: Sin fecha informada',
  ]);
  assert.equal(app.posts.length, 0);
});

test('pending section shows exact amounts, review-only rows search existing records and posting stays explicit', async () => {
  const app = pendingSetup();
  await app.open();
  const discovery = app.h.calls.filter(call => call.url === '/binance/sync/accounts/');
  assert.equal(discovery.length, 1);
  assert.deepEqual(discovery[0].method, 'get');
  const previews = app.h.calls.filter(call => call.url === '/binance/accounts/42/sync/preview/');
  assert.equal(previews.length, 1);
  assert.deepStrictEqual(plain(previews[0].data), { days: 7 });
  assert.ok(!app.h.calls.some(call => /transactions|finance\/accounts/.test(call.url)));

  const rendered = text(app.render());
  assert.match(rendered, /Movimientos de Binance pendientes/);
  assert.match(rendered, /Débito\s+10\.00\s+USD/);
  assert.match(rendered, /Crédito\s+950,00\s+Bs\s+·\s+Banco/);
  assert.match(rendered, /Fecha: 03\/01\/2026/);
  assert.match(rendered, /Seleccionar para registrar como nuevo/);
  assert.equal(app.posts.length, 0);

  const review = elements(app.render()).find(node => node.props.title === 'Buscar registro existente');
  assert.ok(review);
  assert.equal(review.props.title, 'Buscar registro existente');
  assert.match(review.props.accessibilityLabel, /^Buscar registro existente:/);
  assert.doesNotMatch(review.props.accessibilityLabel, /coincide|vinculad|asociad/i);

  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  assert.equal(selectable.props.accessibilityState.checked, false);
  selectable.props.onPress();
  await app.press('Revisar selección');
  assert.match(text(app.render()), /Se registrará\s+1 movimiento/);
  assert.equal(app.posts.length, 0);
  await app.press('Confirmar registro');
  await flush();
  assert.equal(app.posts.length, 1);
  assert.deepEqual(JSON.parse(app.posts[0].body), { settings_revision: 3, events: [{ id: ready.id, fingerprint: ready.fingerprint }] });
  assert.match(app.posts[0].key, /^99999999-9999-4999-8999-999999999999$/);
  assert.equal(app.posted.length, 1);
  assert.doesNotMatch(text(app.render()), /Se registrará\s+1 movimiento/);
});

test('S27 Revisar selección stays visible but disabled until a valid item is selected and never posts on navigation', async () => {
  const app = pendingSetup();
  await app.open();
  const reviewAction = () => elements(app.render()).find(node => node.props.title === 'Revisar selección');
  assert.ok(reviewAction(), 'the footer action is always rendered');
  assert.equal(reviewAction().props.disabled, true);
  assert.equal(app.posts.length, 0);

  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  selectable.props.onPress();
  assert.equal(reviewAction().props.disabled, false);
  assert.equal(app.posts.length, 0);

  await app.press('Revisar selección');
  await flush();
  assert.equal(app.posts.length, 0);
  assert.equal(app.posted.length, 0);
  assert.equal(app.h.calls.filter(call => call.url === '/binance/accounts/42/sync/preview/').length, 1);
  const modal = elements(app.render()).find(node => node.type === 'Modal');
  assert.ok(modal, 'full-screen review mounts under the current pending route');
  assert.equal(modal.props.visible, true);
  assert.equal(modal.props.presentationStyle, 'fullScreen');
  assert.equal(typeof modal.props.onRequestClose, 'function');
});

test('S27 the full-screen review shows the selected count, date, title, accounts and exact formatted legs without totals', async () => {
  const app = pendingSetup();
  await app.open();
  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  selectable.props.onPress();
  await app.press('Revisar selección');
  await flush();
  const modal = elements(app.render()).find(node => node.type === 'Modal');
  const reviewed = text(modal);
  assert.match(reviewed, /Revisar selección/);
  assert.match(reviewed, /1 movimiento seleccionado/);
  assert.match(reviewed, /Fecha: 03\/01\/2026/);
  assert.match(reviewed, /Cambio P2P a Banco/);
  assert.match(reviewed, /Origen: Binance USD/);
  assert.match(reviewed, /Destino: Banco/);
  assert.match(reviewed, /Débito\s+10\.00\s+USD/);
  assert.match(reviewed, /Crédito\s+950,00\s+Bs\s+·\s+Banco/);
  assert.doesNotMatch(reviewed, /14\.0600|15000\.0000|0\.05000000/);
  assert.doesNotMatch(reviewed, /Total|total|Suma|suma/);
  assert.equal(elements(modal).filter(node => node.props.title === 'Confirmar registro').length, 1);
  assert.equal(app.posts.length, 0);
});

test('S27 back or close keeps a valid selection and can reopen the exact review without posting', async () => {
  const app = pendingSetup();
  await app.open();
  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  selectable.props.onPress();
  await app.press('Revisar selección');
  await flush();
  const modal = () => elements(app.render()).find(node => node.type === 'Modal');
  modal().props.onRequestClose();
  assert.equal(modal()?.props.visible ?? false, false);
  assert.equal(app.posts.length, 0);

  const checkbox = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  assert.equal(checkbox.props.accessibilityState.checked, true);
  assert.equal(elements(app.render()).find(node => node.props.title === 'Revisar selección').props.disabled, false);
  await app.press('Revisar selección');
  await flush();
  assert.equal(modal().props.visible, true);
  const close = elements(modal()).find(node => node.props.accessibilityLabel === 'Cerrar revisión sin confirmar');
  assert.ok(close);
  close.props.onPress();
  assert.equal(modal()?.props.visible ?? false, false);
  assert.equal(elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox')
    .props.accessibilityState.checked, true);
  assert.equal(app.posts.length, 0);
});

test('S27 an invalidated selection never posts and busy blocks duplicate confirmation and close', async () => {
  const app = pendingSetup();
  await app.open();
  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  selectable.props.onPress();
  await app.press('Revisar selección');
  await flush();

  // Unselecting under the review invalidates it: the CTA is disabled and onPress cannot post.
  elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox').props.onPress();
  const stale = elements(app.render()).find(node => node.props.title === 'Confirmar registro');
  assert.equal(stale.props.disabled, true);
  stale.props.onPress();
  await flush();
  assert.equal(app.posts.length, 0);
});

test('S27 busy state disables the review, prevents a second POST and ignores Android back', async () => {
  let release;
  const app = pendingSetup({ confirm: async () => new Promise(resolve => { release = resolve; }) });
  await app.open();
  elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox').props.onPress();
  await app.press('Revisar selección');
  await flush();
  const confirmAction = () => elements(app.render()).find(node => node.props.title === 'Confirmar registro');
  const first = confirmAction().props.onPress();
  const second = confirmAction().props.onPress();
  await flush();
  assert.equal(app.posts.length, 1);
  const modal = () => elements(app.render()).find(node => node.type === 'Modal');
  assert.equal(confirmAction().props.disabled, true);
  const close = elements(modal()).find(node => node.props.accessibilityLabel === 'Cerrar revisión sin confirmar');
  assert.equal(close.props.accessibilityState.disabled, true);
  modal().props.onRequestClose();
  assert.equal(modal().props.visible, true);
  release([200, { receipt_id: '99999999-9999-4999-8999-999999999999', settings_revision: 3,
    events: [{ id: ready.id, transaction_id: 87 }] }]);
  await first;
  await second;
  await flush();
  assert.equal(app.posts.length, 1);
  assert.equal(app.posted.length, 1);
});

test('S27 an uncertain confirmation keeps the saved request, retry action and valid selection feedback', async () => {
  let attempts = 0;
  const app = pendingSetup({ confirm: async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('connection reset');
    return [200, { receipt_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', settings_revision: 3,
      events: [{ id: ready.id, transaction_id: 87 }] }];
  } });
  await app.open();
  elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox').props.onPress();
  await app.press('Revisar selección');
  await app.press('Confirmar registro');
  await flush();
  assert.equal(app.posts.length, 1);
  assert.equal(app.posted.length, 0);
  assert.ok(elements(app.render()).find(node => node.props.title === 'Reintentar confirmación'));
  assert.match(text(app.render()), /No se pudo verificar el resultado/);
  const checkbox = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  assert.equal(checkbox.props.accessibilityState.checked, true);
  await app.press('Reintentar confirmación');
  await flush();
  assert.equal(app.posts.length, 2);
  assert.equal(app.posts[1].key, app.posts[0].key);
  assert.equal(app.posts[1].body, app.posts[0].body);
  assert.equal(app.posted.length, 1);
});

test('a lost confirmation response keeps the exact request and key and refreshes the ledger only after success', async () => {
  let attempts = 0;
  const app = pendingSetup({ confirm: async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('connection reset');
    return [200, { receipt_id: '88888888-8888-4888-8888-888888888888', settings_revision: 3, events: [{ id: ready.id, transaction_id: 87 }] }];
  } });
  await app.open();
  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  selectable.props.onPress();
  await app.press('Revisar selección');
  await app.press('Confirmar registro');
  await flush();
  assert.equal(app.posts.length, 1);
  assert.equal(app.posted.length, 0);
  assert.ok(elements(app.render()).find(node => node.props.title === 'Reintentar confirmación'));
  assert.doesNotMatch(text(app.render()), /Se registrará\s+1 movimiento/);
  await app.press('Reintentar confirmación');
  await flush();
  assert.equal(app.posts.length, 2);
  assert.equal(app.posts[1].key, app.posts[0].key);
  assert.equal(app.posts[1].body, app.posts[0].body);
  assert.equal(app.posted.length, 1);
});

test('reviewing a pending movement links an existing record without touching the ledger', async () => {
  const candidate = { transaction_id: 87, fingerprint: 'b'.repeat(64), title: 'Transferencia manual', type: 'TR',
    occurred_at: '2026-01-03T13:00:00Z', source_account: { id: 42, name: 'Binance USD', currency: 'USD' },
    destination_account: { id: 84, name: 'Banco', currency: 'VES' }, source_amount: '10.0000', destination_amount: '950.0000',
    reasons: ['within_24_hours', 'source_amount_matches', 'destination_amount_matches'] };
  const app = pendingSetup({ preview: previewOf([ambiguous]), candidates: [candidate] });
  await app.open();
  assert.equal(app.posts.length, 0);
  await app.press('Buscar registro existente');
  await flush();
  assert.ok(app.fetches.some(call => call.method === 'GET' && call.target.endsWith(`/sync/events/${ambiguous.id}/candidates/`)));
  const radio = elements(app.render()).find(node => node.props.accessibilityRole === 'radio');
  assert.equal(radio?.props.accessibilityState.checked, false);
  radio.props.onPress();
  await app.press('Vincular al registro existente');
  await flush();
  const link = app.fetches.find(call => call.method === 'POST');
  assert.equal(link.target, `${serverUrl}/binance/accounts/42/sync/events/${ambiguous.id}/association/`);
  assert.deepStrictEqual(plain(JSON.parse(link.body)),
    { fingerprint: ambiguous.fingerprint, transaction_id: 87, transaction_fingerprint: candidate.fingerprint });
  assert.equal(app.posted.length, 0);
  assert.equal(app.posts.length, 0);
  assert.match(text(app.render()), /Vinculado a un registro existente/);
  assert.match(text(app.render()), /Sin movimientos pendientes/);
});

test('http Historial shows only a noninteractive HTTPS notice and never mounts setup or requests accounts', async () => {
  const h = uiHarness({
    expand: ['BinanceHistoryPending', 'BinanceHttpPermissionControl', 'BinanceExistingRecordReview', 'MovementDetails'],
    confirmation: { boundaries: { 'expo-secure-store': secureStore } },
  });
  h.setBaseUrl(httpUrl);
  h.setAdapter(async config => {
    if (config.url === '/finance/accounts/') return { data: [
      { id: 42, name: 'Binance USD', currency_detail: { code: 'USD' } },
      { id: 84, name: 'Banco', currency_detail: { code: 'VES' } }] };
    if (config.url === '/binance/accounts/42/sync/preview/') return { data: previewOf([ready]) };
    return { data: { accounts: [] } };
  });
  const posted = [];
  const render = () => h.render(h.load('components/binance/BinanceHistoryPending.tsx').BinanceHistoryPending,
    { userId: '7', serverUrl: httpUrl, onPosted: () => posted.push('posted') });
  // Repeat the focus/render cycle: the removed permission control used to feed its revoke
  // callback back into this parent on every render, so this also exercises that shape.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    render();
    h.focus();
    await flush();
  }
  const tree = render();
  const rendered = text(tree);
  assert.match(rendered, /HTTPS/);
  assert.doesNotMatch(rendered, /Permitir HTTP|Servidor de esta prueba|Elige una cuenta|Cuenta de Binance:/);
  assert.doesNotMatch(rendered, /http:\/\//);
  assert.equal(elements(tree).filter(node => node.props.accessibilityRole === 'radio').length, 0);
  assert.equal(elements(tree).filter(node => node.props.testID === 'binance-http-permission').length, 0);
  assert.equal(elements(tree).filter(node => node.props.title === 'Permitir HTTP').length, 0);
  assert.equal(h.alerts.length, 0);
  assert.deepEqual(h.calls, []);
  h.blur();
  await flush();
  assert.deepEqual(h.calls, []);
  assert.equal(posted.length, 0);
});

test('Historial summary shows only the pending count from the automatic bounded preview and one navigation action', async () => {
  const app = summarySetup();
  await app.open();
  assert.equal(app.h.calls.filter(call => call.url === '/binance/sync/accounts/').length, 1);
  const previews = app.h.calls.filter(call => call.url === '/binance/accounts/42/sync/preview/');
  assert.equal(previews.length, 1);
  assert.deepStrictEqual(plain(previews[0].data), { days: 7 });
  assert.equal(app.h.calls.filter(call => call.url === '/binance/accounts/77/sync/preview/').length, 1);

  const rendered = text(app.render());
  assert.match(rendered, /Movimientos de Binance pendientes: 3/);
  assert.doesNotMatch(rendered, /Débito|Crédito|10\.0000|950\.0000|0\.1/);
  assert.doesNotMatch(rendered, /Binance USD|Binance 2/);
  assert.doesNotMatch(rendered, /Buscar registro existente|Nuevo|Ambiguo|Solo historial|Confirmar registro/);

  const tree = app.render();
  assert.equal(elements(tree).filter(node => node.props.accessibilityRole === 'checkbox').length, 0);
  assert.equal(elements(tree).filter(node => node.props.title === 'Buscar registro existente').length, 0);
  const actions = elements(tree).filter(node => node.props.accessibilityRole === 'button');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].props.accessibilityLabel, 'Ver movimientos de Binance pendientes');
  assert.match(text(actions[0]), /Movimientos de Binance pendientes: 3/);
  assert.ok(elements(actions[0]).some(node => node.props.className?.includes('text-emerald-400')));
  assert.doesNotMatch(text(tree), /Ver movimientos de Binance pendientes/);
  actions[0].props.onPress();
  assert.deepStrictEqual(plain(app.h.calls.filter(call => call.push).map(call => call.push)), ['/binance/pending']);
  assert.equal(app.h.calls.filter(call => /transactions|confirm|association|candidates/.test(call.url ?? '')).length, 0);
});

test('Historial summary count follows the mocked previews and ignores settled movements', async () => {
  const empty = summarySetup({ accounts: [{ account_id: 42, account_name: 'Binance USD' }], previewFor: () => previewOf([]) });
  await empty.open();
  assert.match(text(empty.render()), /No hay movimientos de Binance pendientes/);
  assert.doesNotMatch(text(empty.render()), /Movimientos de Binance pendientes:\s*\d/);
  assert.equal(elements(empty.render()).filter(node => node.props.accessibilityRole === 'button').length, 1);

  const settled = summarySetup({ accounts: [{ account_id: 42, account_name: 'Binance USD' }],
    previewFor: () => previewOf([consumed, imported]) });
  await settled.open();
  assert.match(text(settled.render()), /No hay movimientos de Binance pendientes/);

  const two = summarySetup({ accounts: [{ account_id: 42, account_name: 'Binance USD' }, { account_id: 77, account_name: 'Binance 2' }],
    previewFor: accountId => (accountId === '42' ? previewOf([ready]) : previewOf([ready, ambiguous, historical, legacy])) });
  await two.open();
  assert.match(text(two.render()), /Movimientos de Binance pendientes: 5/);
});

test('Historial summary keeps loading, HTTP and error states neutral without movements or counts', async () => {
  const loading = summarySetup();
  loading.render();
  loading.h.focus();
  assert.match(text(loading.render()), /Consultando/);
  assert.doesNotMatch(text(loading.render()), /Movimientos de Binance pendientes:\s*\d/);
  assert.equal(elements(loading.render()).filter(node => node.props.accessibilityRole === 'button').length, 0);
  await flush();
  assert.match(text(loading.render()), /Movimientos de Binance pendientes: 3/);

  const http = summarySetup({ server: httpUrl });
  await http.open();
  assert.match(text(http.render()), /permiso|HTTPS/i);
  assert.doesNotMatch(text(http.render()), /Movimientos de Binance pendientes:\s*\d|Débito|Crédito|Binance USD/);
  assert.equal(http.h.calls.filter(call => call.url === '/binance/sync/accounts/').length, 0);

  const failed = summarySetup({ discoveryFails: true });
  await failed.open();
  assert.match(text(failed.render()), /No se pudieron consultar/);
  assert.doesNotMatch(text(failed.render()), /Movimientos de Binance pendientes:\s*\d|Débito|Crédito|Binance USD/);
});

test('the dedicated Binance pending screen reuses the audited flows and returns to Historial', async () => {
  const app = pendingSetup({ screen: true });
  await app.open();
  const rendered = text(app.render());
  assert.match(rendered, /Movimientos de Binance pendientes/);
  assert.match(rendered, /Débito\s+10\.00\s+USD/);
  assert.match(rendered, /Crédito\s+950,00\s+Bs/);
  assert.doesNotMatch(rendered, /Permitir HTTP|Elige una cuenta|Servidor de esta prueba|Cuenta de Binance:|http:\/\//);
  const tree = app.render();
  assert.equal(elements(tree).filter(node => node.props.accessibilityRole === 'radio').length, 0);
  assert.equal(elements(tree).filter(node => node.props.testID === 'binance-http-permission').length, 0);
  assert.equal(elements(tree).filter(node => node.props.title === 'Permitir HTTP').length, 0);

  const back = elements(tree).find(node => node.props.accessibilityLabel === 'Volver al Historial');
  assert.ok(back);
  back.props.onPress();
  assert.ok(app.h.calls.some(call => call.back === true));

  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  assert.equal(selectable.props.accessibilityState.checked, false);
  selectable.props.onPress();
  await app.press('Revisar selección');
  assert.equal(app.posts.length, 0);
  await app.press('Confirmar registro');
  await flush();
  assert.equal(app.posts.length, 1);
  assert.deepStrictEqual(JSON.parse(app.posts[0].body), { settings_revision: 3, events: [{ id: ready.id, fingerprint: ready.fingerprint }] });
});

test('History keeps its feed, filters and pagination and adds the pending section without touching the ledger', async () => {
  const requests = [];
  const rows = [{ id: 1, type: 'EX', title: 'Café', amount: '2.50', date: '2026-10-01', account_detail: { name: 'Banco', currency_detail: { symbol: '$' } } }];
  const build = authUser => {
    const h = uiHarness({
      expand: ['BinanceHistoryPendingSummary'],
      confirmation: { boundaries: {
        'expo-secure-store': secureStore,
        '@/contexts/AuthContext': { useAuth: () => ({ user: authUser, isLoading: false }) },
        '@/services/transactionService': { transactionService: { getTransactions: async params => { requests.push(params); return { results: rows, count: 60 }; } } },
        '@tanstack/react-query': { useQuery: options => {
          options.queryFn();
          return { data: { results: rows, count: 60 }, isLoading: false, refetch: options.queryFn };
        } },
        '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
        '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
        '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' },
      } },
    });
    h.setAdapter(async config => {
      if (config.url === '/binance/sync/accounts/') return { data: { accounts: [{ account_id: 42, account_name: 'Binance USD' }] } };
      if (config.url === '/binance/accounts/42/sync/preview/') return { data: previewOf([ready]) };
      return { data: [] };
    });
    const render = () => h.render(h.load('app/(tabs)/history.tsx').default, {});
    render();
    h.focus();
    return { h, render };
  };

  const signedIn = build({ id: 7, authenticated: true });
  await flush();
  // The section is loaded on demand; react-navigation runs its focus effect on mount.
  signedIn.render();
  signedIn.h.focus();
  await flush();
  assert.ok(requests.length >= 1);
  assert.equal(requests[0].type, undefined);
  assert.equal(requests[0].page, 1);
  assert.equal(requests[0].page_size, 20);
  assert.ok(requests[0].date_from && requests[0].date_to);
  assert.ok(requests.every(params => JSON.stringify(params) === JSON.stringify(requests[0])));
  const rendered = text(signedIn.render());
  assert.match(rendered, /Historial/);
  assert.match(rendered, /Café/);
  assert.match(rendered, /Movimientos de Binance pendientes: 1/);
  assert.doesNotMatch(rendered, /Débito|Crédito|10\.0000|Buscar registro existente|Confirmar registro/);
  assert.equal(elements(signedIn.render()).filter(node => node.props.accessibilityRole === 'checkbox').length, 0);
  const nav = elements(signedIn.render()).filter(node => node.props.accessibilityRole === 'button' && /Binance/.test(node.props.accessibilityLabel));
  assert.equal(nav.length, 1);
  assert.equal(nav[0].props.accessibilityLabel, 'Ver movimientos de Binance pendientes');
  assert.equal(signedIn.h.calls.filter(call => call.url === '/binance/sync/accounts/').length, 1);
  assert.ok(!signedIn.h.calls.some(call => /transactions/.test(call.url)));

  requests.length = 0;
  const anonymous = build(null);
  await flush();
  assert.ok(requests.length >= 1);
  assert.equal(requests[0].page, 1);
  assert.match(text(anonymous.render()), /Café/);
  assert.deepEqual(anonymous.h.calls, []);
});

// S20/S21 fixtures: only the backend-provided additive display legs describe a trusted
// non-posting movement (incoming Pay credit, or the two visual legs of a BUY).
const payIncome = { ...ambiguous, id: '77777777-7777-4777-8777-777777777777', fingerprint: 'b'.repeat(64),
  source: 'pay', kind: 'review', status: 'review', original_asset: 'USDT', source_amount: '9.7500', gross_amount: '9.7500',
  display_legs: [{ direction: 'credit', amount: '9.7500', currency: 'USDT' }] };
const incomeCandidate = { transaction_id: 91, fingerprint: '1'.repeat(64), title: 'Ingreso manual', type: 'IN',
  occurred_at: '2026-01-03T13:00:00Z', source_account: { id: 42, name: 'Binance USD', currency: 'USD' },
  destination_account: null, destination_amount: null, source_amount: '9.7500', reasons: ['same_amount', 'within_24_hours'] };
const buy = { ...ready, id: '88888888-8888-4888-8888-888888888888', fingerprint: 'c'.repeat(64), source: 'p2p',
  kind: 'review', status: 'review', title: 'Compra de USDT con bolívares', destination_account: null,
  fiat_amount: null, fiat_currency: null, display_legs: [
    { direction: 'credit', amount: '10.0000', currency: 'USDT' },
    { direction: 'debit', amount: '950.0000', currency: 'VES' }] };
const payExpense = { ...ready, id: '99999999-9999-4999-8999-999999999999', fingerprint: 'd'.repeat(64), source: 'pay',
  kind: 'expense', status: 'ready', title: 'Binance Pay', source_amount: '3.1234', gross_amount: '3.12345',
  fiat_amount: null, fiat_currency: null, destination_account: null,
  display_legs: [{ direction: 'credit', amount: '99.0000', currency: 'USDT' }] };

const legNode = (tree, expected) => elements(tree).find(node => text(node) === expected);

test('incoming verified Binance Pay renders as a credit and links an existing income without posting', async () => {
  const app = pendingSetup({ preview: previewOf([payIncome]), candidates: [incomeCandidate], reviewEvent: payIncome });
  await app.open();
  const rendered = text(app.render());
  assert.match(rendered, /Abono por Binance Pay/);
  assert.match(rendered, /Crédito\s+9\.75\s+USDT/);
  assert.doesNotMatch(rendered, /Débito/);
  assert.doesNotMatch(rendered, /Seleccionar para registrar como nuevo|Confirmar registro/);
  assert.match(legNode(app.render(), 'Crédito 9.75 USDT').props.className, /text-emerald-400/);
  assert.doesNotMatch(legNode(app.render(), 'Crédito 9.75 USDT').props.className, /text-rose-400/);
  assert.equal(elements(app.render()).filter(node => node.props.accessibilityRole === 'checkbox').length, 0);
  assert.equal(app.posts.length, 0);

  await app.press('Buscar registro existente');
  await flush();
  const reviewTree = app.render();
  const reviewed = text(reviewTree);
  assert.match(reviewed, /Abono · Binance Pay/);
  assert.match(reviewed, /Abono reportado:\s*9\.75\s+USDT/);
  assert.match(reviewed, /Ingreso\s*·/);
  assert.match(reviewed, /Ingreso:\s*9\.75\s+USD\s+·\s+Binance USD/);
  assert.match(legNode(reviewTree, 'Ingreso: 9.75 USD · Binance USD').props.className, /text-emerald-400/);
  const incomeRadio = elements(reviewTree).find(node => node.props.accessibilityRole === 'radio');
  assert.equal(incomeRadio.props.accessibilityState.checked, false);
  incomeRadio.props.onPress();
  const selectedTree = app.render();
  assert.equal(elements(selectedTree).find(node => node.props.accessibilityRole === 'radio').props.accessibilityState.checked, true);
  assert.match(legNode(selectedTree, 'Ingreso: 9.75 USD · Binance USD').props.className, /text-emerald-400/);
  await app.press('Vincular al registro existente');
  await flush();
  const link = app.fetches.find(call => call.method === 'POST');
  assert.equal(link.target, `${serverUrl}/binance/accounts/42/sync/events/${payIncome.id}/association/`);
  assert.deepStrictEqual(plain(JSON.parse(link.body)),
    { fingerprint: payIncome.fingerprint, transaction_id: 91, transaction_fingerprint: incomeCandidate.fingerprint });
  assert.equal(app.posts.length, 0);
  assert.equal(app.posted.length, 0);
  assert.match(text(app.render()), /Vinculado a un registro existente/);
});

test('a trusted BUY shows credit then debit legs in Historial colors while staying read-only', async () => {
  const app = pendingSetup({ preview: previewOf([ready, buy]) });
  await app.open();
  const tree = app.render();
  const rendered = text(tree);
  assert.match(rendered, /Débito\s+10\.00\s+USD/);
  assert.match(rendered, /Crédito\s+950,00\s+Bs\s+·\s+Banco/);
  assert.match(legNode(tree, 'Débito 10.00 USD').props.className, /text-rose-400/);
  assert.match(legNode(tree, 'Crédito 950,00 Bs · Banco').props.className, /text-emerald-400/);
  const buyCredit = legNode(tree, 'Crédito 10.00 USDT');
  const buyDebit = legNode(tree, 'Débito 950,00 Bs');
  assert.match(buyCredit.props.className, /text-emerald-400/);
  assert.match(buyDebit.props.className, /text-rose-400/);
  assert.ok(elements(tree).indexOf(buyCredit) < elements(tree).indexOf(buyDebit));
  assert.equal(elements(tree).filter(node => node.props.accessibilityRole === 'checkbox').length, 1);
  assert.equal(elements(tree).filter(node => node.props.title === 'Buscar registro existente').length, 1);
  assert.equal(app.posts.length, 0);

  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  selectable.props.onPress();
  await app.press('Revisar selección');
  await app.press('Confirmar registro');
  await flush();
  assert.equal(app.posts.length, 1);
  assert.deepStrictEqual(plain(JSON.parse(app.posts[0].body)),
    { settings_revision: 3, events: [{ id: ready.id, fingerprint: ready.fingerprint }] });
  assert.doesNotMatch(app.posts[0].body, new RegExp(buy.id));
});

test('a postable expense keeps its exact red debit and never renders untrusted display legs', async () => {
  const app = pendingSetup({ preview: previewOf([payExpense]) });
  await app.open();
  const tree = app.render();
  const rendered = text(tree);
  assert.match(rendered, /Gasto\s+3\.12\s+USD/);
  assert.doesNotMatch(rendered, /99\.0000|Crédito/);
  assert.match(legNode(tree, 'Gasto 3.12 USD').props.className, /text-rose-400/);
  assert.equal(elements(tree).filter(node => node.props.accessibilityRole === 'checkbox').length, 1);
  const selectable = elements(tree).find(node => node.props.accessibilityRole === 'checkbox');
  selectable.props.onPress();
  await app.press('Revisar selección');
  await app.press('Confirmar registro');
  await flush();
  assert.deepStrictEqual(plain(JSON.parse(app.posts[0].body)),
    { settings_revision: 3, events: [{ id: payExpense.id, fingerprint: payExpense.fingerprint }] });
});

test('review-only movements with malformed or missing display legs stay plain review rows', async () => {
  const untrusted = { ...ambiguous, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', fingerprint: 'e'.repeat(64),
    display_legs: [{ direction: 'credit', amount: '-9.7500', currency: 'USDT' }, { direction: 'credit', amount: 'x', currency: 'USDT' }] };
  const app = pendingSetup({ preview: previewOf([untrusted]) });
  await app.open();
  const rendered = text(app.render());
  assert.match(rendered, /Movimiento de Binance Pay/);
  assert.doesNotMatch(rendered, /Crédito|Débito|Abono/);
  assert.match(rendered, /No se puede registrar como nuevo/);
  assert.equal(app.posts.length, 0);
});

// S25: pending cards, the comparison sheet and the confirmation summary are view money.
// USD shows a decimal dot, VES shows dot grouping, a decimal comma and `Bs`, always with two
// decimals. The confirmation body still carries only the ids and fingerprints.
test('S25 pending cards, comparison sheet and confirmation summary format USD and Bs amounts', async () => {
  const moneyEvent = { ...ready, source_amount: '14.06', gross_amount: '14.11000000', reported_fee: '0.05',
    principal: '14.06', fee: '0.05000000', fiat_amount: '15000.0000', title: 'Cambio P2P a Bancamiga',
    destination_account: { id: 84, name: 'Bancamiga', currency: 'VES' } };
  const moneyReview = { ...moneyEvent, id: 'aaaaaaaa-1111-4111-8111-111111111111', fingerprint: '9'.repeat(64),
    kind: 'review', status: 'review', reasons: ['unsupported_or_unverified_movement'] };
  const candidate = { transaction_id: 87, fingerprint: 'b'.repeat(64), title: 'Cambio P2P a Bancamiga', type: 'TR',
    occurred_at: '2026-01-03T13:00:00Z', source_account: { id: 42, name: 'Binance USD', currency: 'USD' },
    destination_account: { id: 84, name: 'Bancamiga', currency: 'VES' }, source_amount: '14.0600',
    destination_amount: '15000.0000', reasons: ['within_24_hours', 'source_amount_matches', 'destination_amount_matches'] };
  const app = pendingSetup({ preview: previewOf([moneyEvent, moneyReview]), candidates: [candidate], reviewEvent: moneyReview });
  await app.open();

  const tree = app.render();
  const rendered = text(tree);
  assert.match(rendered, /Débito\s+14\.06\s+USD/);
  assert.match(rendered, /Crédito\s+15\.000,00\s+Bs\s+·\s+Bancamiga/);
  assert.doesNotMatch(rendered, /14\.0600|15000\.0000|14\.11000000|0\.05000000/);
  assert.match(legNode(tree, 'Débito 14.06 USD').props.className, /text-rose-400/);
  assert.match(legNode(tree, 'Crédito 15.000,00 Bs · Bancamiga').props.className, /text-emerald-400/);

  await app.press('Buscar registro existente');
  await flush();
  const sheet = text(app.render());
  assert.match(sheet, /Débito total de Binance:\s*14\.11\s+USDT/);
  assert.match(sheet, /Principal:\s*14\.06\s+USDT/);
  assert.match(sheet, /Entrada reportada:\s*15\.000,00\s+Bs/);
  assert.match(sheet, /Salida:\s*14\.06\s+USD\s+·\s+Binance USD/);
  assert.match(sheet, /Entrada:\s*15\.000,00\s+Bs\s+·\s+Bancamiga/);
  assert.match(sheet, /bruto:\s*14\.11\s+USDT/);
  assert.match(sheet, /comisión reportada:\s*0\.05\s+USDT/);
  assert.doesNotMatch(sheet, /14\.0600|15000\.0000|14\.11000000/);
  const incomeLeg = legNode(app.render(), 'Salida: 14.06 USD · Binance USD');
  assert.match(incomeLeg.props.className, /text-rose-400/);

  await app.press('Cerrar revisión');
  await flush();
  const selectable = elements(app.render()).find(node => node.props.accessibilityRole === 'checkbox');
  selectable.props.onPress();
  await app.press('Revisar selección');
  const summary = text(app.render());
  assert.match(summary, /Débito\s+14\.06\s+USD/);
  assert.match(summary, /Crédito\s+15\.000,00\s+Bs\s+·\s+Bancamiga/);
  assert.equal(app.h.calls.filter(call => call.url === '/binance/accounts/42/sync/preview/').length, 1);
  await app.press('Confirmar registro');
  await flush();
  assert.deepStrictEqual(plain(JSON.parse(app.posts[0].body)),
    { settings_revision: 3, events: [{ id: moneyEvent.id, fingerprint: moneyEvent.fingerprint }] });
  // The confirmed ledger refresh re-asks the same bounded preview and never a money payload.
  assert.deepStrictEqual(app.h.calls.filter(call => call.url === '/binance/accounts/42/sync/preview/')
    .map(call => plain(call.data)), [{ days: 7 }, { days: 7 }]);
});

// ── T2 integration: P2P conflict diagnostic display in history ──
test('P2P conflict diagnostic is shown in history entries with Spanish copy', async () => {
  const diagnostic = {
    classification: 'financial_difference',
    differing_field_names: ['amount', 'takerAmount'],
    safe_next_action: 'review_required_financial_difference',
    historical_evidence_verified: true,
  };
  const eventWithDiag = { ...ready, id: 'diag-hist-1', first_seen_difference: diagnostic, status: 'review',
    reasons: ['financial_details_changed_since_first_seen'] };
  const app = pendingSetup({ preview: previewOf([eventWithDiag]) });
  await app.open();
  const rendered = text(app.render());
  // Diagnostic classification label
  assert.match(rendered, /Los datos financieros difieren de los vistos antes en Binance/);
  // Differing fields with Spanish labels
  assert.match(rendered, /Campos: Importe, Importe taker/);
  // Actionable copy
  assert.doesNotMatch(rendered, /Compara con tu registro|deja el movimiento pendiente/);
  assert.match(rendered, /Cambió: Importe, Importe taker\. Usa «Resolver revisión» para registrarlo o vincularlo\./);
  // No raw provider values
  assert.doesNotMatch(rendered, /financial_difference|review_required_financial_difference/);
});

test('P2P conflict diagnostic with insufficient_evidence shows no-evidence copy in history', async () => {
  const diagnostic = {
    classification: 'insufficient_evidence',
    differing_field_names: ['amount'],
    safe_next_action: 'review_required_insufficient_evidence',
    historical_evidence_verified: false,
  };
  const eventWithDiag = { ...ready, id: 'diag-hist-2', first_seen_difference: diagnostic, status: 'review',
    reasons: [] };
  const app = pendingSetup({ preview: previewOf([eventWithDiag]) });
  await app.open();
  const rendered = text(app.render());
  assert.match(rendered, /No hay evidencia suficiente del registro original/);
  assert.match(rendered, /Verifica el movimiento ya registrado sin registrarlo de nuevo/);
});

test('P2P conflict diagnostic absent or malformed does not break history', async () => {
  const eventNoDiag = { ...ready, id: 'no-diag-hist', status: 'review', reasons: [] };
  const eventBadDiag = { ...ready, id: 'bad-diag-hist', status: 'review', reasons: [],
    first_seen_difference: { classification: 'invalid', differing_field_names: [], safe_next_action: 'invalid', historical_evidence_verified: 'not_boolean' } };
  const app = pendingSetup({ preview: previewOf([eventNoDiag, eventBadDiag]) });
  await app.open();
  const rendered = text(app.render());
  // No diagnostic block shown for absent or malformed (check for "Campos:" which is only in diagnostic block)
  assert.doesNotMatch(rendered, /Campos:/);
  // History still renders
  assert.match(rendered, /Requiere revisión|Ambiguo/);
});

test('P2P conflict diagnostic with no_conflict classification is not shown in history', async () => {
  const diagnostic = {
    classification: 'no_conflict',
    differing_field_names: [],
    safe_next_action: 'no_conflict_detected',
    historical_evidence_verified: true,
  };
  const eventWithDiag = { ...ready, id: 'no-conflict-hist', first_seen_difference: diagnostic, status: 'ready',
    reasons: [] };
  const app = pendingSetup({ preview: previewOf([eventWithDiag]) });
  await app.open();
  const rendered = text(app.render());
  // No diagnostic shown for no_conflict
  assert.doesNotMatch(rendered, /Campos:/);
  assert.doesNotMatch(rendered, /Representación numérica|Los datos financieros|No hay evidencia/);
});
