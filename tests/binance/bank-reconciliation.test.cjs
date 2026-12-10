const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');

const serverUrl = 'https://offline.invalid/api';
const eventId = 'c0ffee00-1111-4444-8888-222222222222';
const regularId = 'c0ffee00-1111-4444-8888-333333333333';
const eventFingerprint = 'e'.repeat(64);
const statement = '5'.repeat(64);
const candidateFingerprint = '9'.repeat(64);
const tick = () => new Promise(resolve => setImmediate(resolve));
const flush = async () => { for (let index = 0; index < 10; index += 1) await tick(); };
const plain = value => JSON.parse(JSON.stringify(value));

const settings = { default_destination_account: 42, import_from: '2026-01-01T00:00:00Z', revision: 3,
  ledger_currency: 'USD', source_asset: 'USDT' };

const conflict = { candidate_count: 1, more: false, reason: 'possible_bank_import_income' };
const bankEvent = { id: eventId, fingerprint: eventFingerprint, provider_id: 'p2p-1', source: 'p2p', kind: 'transfer',
  status: 'ready', selected: false, original_asset: 'USDT', source_amount: '10.1000', gross_amount: '10.1000',
  reported_fee: '0.1', principal: '10.0000', fee: '0.1', fiat_currency: 'VES', fiat_amount: '950.0000',
  effective_rate: '94.0594', advertised_rate: '94', timestamp: '2026-01-03T12:00:00Z', title: 'Cambio P2P a Banco',
  destination_account: { id: 42, name: 'Bancamiga VES', currency: 'VES' }, reasons: [], history_only: false,
  existing_record_status: 'no_match', bank_import_conflict: conflict };
const regularEvent = { ...bankEvent, id: regularId, fingerprint: 'f'.repeat(64), provider_id: 'p2p-2',
  title: 'Cambio P2P regular', bank_import_conflict: undefined };
const previewOf = events => ({ settings, events, balances: [], history_complete: false, warnings: [] });
const candidate = { transaction_id: 201, statement_sha256: statement, line: 3, fingerprint: candidateFingerprint,
  occurred_at: '2026-01-03T12:00:00Z', amount: '950.0000', currency: 'VES', account_id: 42 };
const transfer = {
  source_account: { id: 12, name: 'Binance USD', currency: 'USD' },
  destination_account: { id: 42, name: 'Bancamiga VES', currency: 'VES' },
  source_amount: '10.1000', destination_amount: '950.0000', exchange_rate: '94.0594',
  occurred_at: '2026-01-03T12:00:00Z',
};
const planPayload = (extra = {}) => ({ event_id: eventId, fingerprint: eventFingerprint, eligible: true, reason: null,
  transfer, bank_delta: '0.0000', candidates: [candidate], truncated: false, ...extra });
const conversionPayload = (extra = {}) => ({ event_id: eventId, transaction_id: 201, status: 'converted',
  source_account: transfer.source_account, destination_account: transfer.destination_account,
  source_amount: '10.1000', destination_amount: '950.0000', exchange_rate: '94.0594', bank_delta: '0.0000', ...extra });

const bankPath = id => `/binance/accounts/42/sync/events/${id}/bank-reconciliation/`;
const loadUtils = () => loader()('utils/binanceBankReconciliation.ts');

test('the bank-first hint and plan are validated strictly before the UI offers anything', () => {
  const u = loadUtils();
  const expected = { eventId, fingerprint: eventFingerprint };
  const parsed = u.parseBankReconciliationPlan(planPayload(), expected);
  assert.deepStrictEqual(plain(parsed), {
    eventId, fingerprint: eventFingerprint, eligible: true, reason: null,
    transfer: { sourceAccount: { id: 12, name: 'Binance USD', currency: 'USD' },
      destinationAccount: { id: 42, name: 'Bancamiga VES', currency: 'VES' },
      sourceAmount: '10.1000', destinationAmount: '950.0000', exchangeRate: '94.0594',
      occurredAt: '2026-01-03T12:00:00Z' },
    bankDelta: '0.0000',
    candidates: [{ transactionId: 201, statementSha256: statement, line: 3, fingerprint: candidateFingerprint,
      occurredAt: '2026-01-03T12:00:00Z', amount: '950.0000', currency: 'VES', accountId: 42 }],
    truncated: false,
  });
  assert.deepStrictEqual(plain(u.binanceBankImportConflict(bankEvent)), { candidateCount: 1, more: false,
    reason: 'possible_bank_import_income' });
  assert.deepStrictEqual(plain(u.binanceBankImportConflict({ bank_import_conflict: { candidate_count: 6, more: true,
    reason: 'ambiguous_bank_import_incomes' } })), { candidateCount: 6, more: true, reason: 'ambiguous_bank_import_incomes' });
  for (const invalid of [null, {}, { bank_import_conflict: {} },
    { bank_import_conflict: { candidate_count: 0, more: false, reason: 'possible_bank_import_income' } },
    { bank_import_conflict: { candidate_count: 1, more: false, reason: 'other' } },
    { bank_import_conflict: { candidate_count: 2, more: false, reason: 'possible_bank_import_income' } },
    { bank_import_conflict: { candidate_count: 1, more: true, reason: 'possible_bank_import_income' } },
    { bank_import_conflict: { candidate_count: 1, more: false } }]) {
    assert.equal(u.binanceBankImportConflict(invalid), null);
  }
  // A plan only describes its own previewed event snapshot.
  for (const invalid of [
    planPayload({ event_id: regularId }), planPayload({ fingerprint: 'd'.repeat(64) }),
    planPayload({ eligible: false }), planPayload({ reason: 'already_converted' }),
    planPayload({ bank_delta: '0.0100' }), planPayload({ truncated: true }),
    planPayload({ transfer: { ...transfer, destination_amount: '950.0000', source_amount: 'x' } }),
    planPayload({ transfer: { ...transfer, occurred_at: 'not-a-date' } }),
    planPayload({ candidates: [] }),
    planPayload({ candidates: [candidate, { ...candidate }] }),
    planPayload({ candidates: [candidate, { ...candidate, transaction_id: 202, line: 4 }] }),
    planPayload({ reason: 'no_candidates', eligible: false }),
    planPayload({ reason: 'unknown' }),
    null, [], { ...planPayload(), candidates: 'nope' },
  ]) assert.equal(u.parseBankReconciliationPlan(invalid, expected), null);
  assert.equal(u.parseBankReconciliationPlan(planPayload(), { eventId, fingerprint: 'short' }), null);

  // Ambiguous plans exist but can never be converted.
  const ambiguous = u.parseBankReconciliationPlan(planPayload({ eligible: false, reason: 'ambiguous_candidates',
    candidates: [candidate, { ...candidate, transaction_id: 202, line: 4 }] }), expected);
  assert.equal(ambiguous.eligible, false);
  assert.equal(u.bankReconciliationSummary(ambiguous, { ...ambiguous.candidates[0] }), null);
  assert.equal(u.bankReconciliationIntent(ambiguous, ambiguous.candidates[0]), null);

  const parsedCandidate = parsed.candidates[0];
  const summary = u.bankReconciliationSummary(parsed, parsedCandidate);
  assert.equal(summary.transactionId, 201);
  assert.equal(summary.sourceAmount, '10.1000');
  assert.equal(summary.destinationAmount, '950.0000');
  assert.equal(summary.bankDelta, '0.0000');
  assert.equal(u.bankReconciliationSummary(parsed, null), null);
  assert.equal(u.bankReconciliationSummary(parsed, { ...parsedCandidate, amount: '1.0000' }), null);
  assert.equal(u.bankReconciliationSummary(parsed, { ...parsedCandidate, fingerprint: 'a'.repeat(64) }), null);
  assert.deepStrictEqual(plain(u.bankReconciliationIntent(parsed, parsedCandidate)), { fingerprint: eventFingerprint,
    candidate: { statement_sha256: statement, line: 3, transaction_id: 201,
      transaction_fingerprint: candidateFingerprint } });
  assert.equal(u.bankReconciliationStillCurrent(parsed, { id: eventId, fingerprint: eventFingerprint }), true);
  assert.equal(u.bankReconciliationStillCurrent(parsed, { id: regularId, fingerprint: eventFingerprint }), false);
  assert.match(u.bankReconciliationReasonMessage('ambiguous_candidates'), /varias coincidencias/i);
  assert.match(u.bankReconciliationReasonMessage('connection_not_verified'), /conexión/i);
});

function serviceHarness({ get = async () => [200, planPayload()], post = async () => [200, conversionPayload()],
  token = () => 'synthetic-access-token', owner = 7 } = {}) {
  const calls = [];
  const store = { isAvailableAsync: async () => true,
    getItemAsync: async key => key === 'accessToken' ? token() : null, setItemAsync: async () => {} };
  const client = { defaults: { baseURL: serverUrl }, request: async () => ({ data: {} }) };
  let getOutcome = get;
  let postOutcome = post;
  const fetch = async (target, options = {}) => {
    calls.push({ target, method: options.method ?? 'GET', body: options.body, authorization: options.headers?.Authorization });
    if (target === `${serverUrl}/auth/me/`) return { url: target, status: 200, json: async () => ({ id: owner }) };
    if (target === `${serverUrl}${bankPath(eventId)}` && (options.method ?? 'GET') === 'GET') {
      const [status, payload] = await getOutcome();
      return { url: target, status, json: async () => payload };
    }
    if (target === `${serverUrl}${bankPath(eventId)}` && options.method === 'POST') {
      const [status, payload] = await postOutcome();
      return { url: target, status, json: async () => payload };
    }
    throw new Error(`Unexpected request: ${target}`);
  };
  const load = loader({ 'expo/fetch': { fetch }, 'expo-secure-store': store, '@/api/apiClient': { __esModule: true, default: client } });
  const service = load('services/binanceBankReconciliationService.ts');
  return { calls, service, load,
    setGet: value => { getOutcome = value; }, setPost: value => { postOutcome = value; },
    posts: () => calls.filter(call => call.method === 'POST' && call.target === `${serverUrl}${bankPath(eventId)}`) };
}

test('the dedicated plan and conversion use the pinned session transport and exact fingerprints', async () => {
  const h = serviceHarness();
  const scope = { accountId: '42', serverUrl, userId: '7' };
  const event = bankEvent;
  const controller = new AbortController();
  const loaded = await h.service.loadBankReconciliation(scope, event, null, controller.signal);
  assert.equal(loaded.status, 'ready');
  assert.equal(loaded.plan.eligible, true);
  assert.deepStrictEqual(h.calls.filter(call => !call.target.endsWith('/auth/me/')).map(call => [call.method, call.target]),
    [['GET', `${serverUrl}${bankPath(eventId)}`]]);
  assert.equal(h.calls[1].authorization, 'Bearer synthetic-access-token');

  const downgraded = serviceHarness({ get: async () => [200, planPayload({ eligible: false, reason: 'already_converted',
    transfer: null, bank_delta: null, candidates: [] })] });
  const stalePlan = await downgraded.service.loadBankReconciliation(scope, event, null, new AbortController().signal);
  assert.equal(stalePlan.status, 'ready');
  assert.equal(stalePlan.plan.eligible, false);

  const malformed = serviceHarness({ get: async () => [200, { event_id: eventId }] });
  assert.equal((await malformed.service.loadBankReconciliation(scope, event, null, new AbortController().signal)).status, 'malformed');
  const missing = serviceHarness({ get: async () => [404, { detail: 'Evento no encontrado.' }] });
  assert.equal((await missing.service.loadBankReconciliation(scope, event, null, new AbortController().signal)).status, 'unavailable');

  const selected = loaded.plan.candidates[0];
  const converted = await h.service.convertBankReconciliation(scope, event, loaded.plan, selected, null, new AbortController().signal);
  assert.equal(converted, 'converted');
  assert.deepStrictEqual(plain(JSON.parse(h.posts()[0].body)), { fingerprint: eventFingerprint,
    candidate: { statement_sha256: statement, line: 3, transaction_id: 201, transaction_fingerprint: candidateFingerprint } });
  assert.equal(h.posts()[0].authorization, 'Bearer synthetic-access-token');

  // The success body must prove the same record and a zero bank delta.
  for (const payload of [conversionPayload({ transaction_id: 999 }), conversionPayload({ bank_delta: '0.0100' }),
    conversionPayload({ event_id: regularId }), conversionPayload({ source_amount: '10.0000' }),
    conversionPayload({ destination_account: { id: 43, name: 'Otra', currency: 'VES' } }),
    conversionPayload({ status: 'linked' }), {}]) {
    const mismatch = serviceHarness({ post: async () => [200, payload] });
    const plan = (await mismatch.service.loadBankReconciliation(scope, event, null, new AbortController().signal)).plan;
    assert.equal(await mismatch.service.convertBankReconciliation(scope, event, plan, plan.candidates[0], null,
      new AbortController().signal), 'unverified');
  }
  const conflict = serviceHarness({ post: async () => [409, { detail: 'stale_preview' }] });
  const conflictPlan = (await conflict.service.loadBankReconciliation(scope, event, null, new AbortController().signal)).plan;
  assert.equal(await conflict.service.convertBankReconciliation(scope, event, conflictPlan, conflictPlan.candidates[0], null,
    new AbortController().signal), 'stale');

  // A stale event snapshot never dispatches a POST.
  const stale = serviceHarness();
  const staleLoaded = await stale.service.loadBankReconciliation(scope, event, null, new AbortController().signal);
  assert.equal(await stale.service.convertBankReconciliation(scope, { ...event, fingerprint: 'a'.repeat(64) },
    staleLoaded.plan, staleLoaded.plan.candidates[0], null, new AbortController().signal), 'stale');
  assert.equal(stale.posts().length, 0);
});

test('a double tap cannot dispatch a second conversion and a changed session never posts', async () => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const h = serviceHarness({ post: async () => { await held; return [200, conversionPayload()]; } });
  const scope = { accountId: '42', serverUrl, userId: '7' };
  const plan = (await h.service.loadBankReconciliation(scope, bankEvent, null, new AbortController().signal)).plan;
  const controller = new AbortController();
  const first = h.service.convertBankReconciliation(scope, bankEvent, plan, plan.candidates[0], null, controller.signal);
  await assert.rejects(h.service.convertBankReconciliation(scope, bankEvent, plan, plan.candidates[0], null, controller.signal),
    /already running/);
  release();
  assert.equal(await first, 'converted');
  assert.equal(h.posts().length, 1);

  let reads = 0;
  const changed = serviceHarness({ token: () => (reads++ < 4 ? 'synthetic-access-token' : 'other-token') });
  const changedPlan = (await changed.service.loadBankReconciliation(scope, bankEvent, null, new AbortController().signal)).plan;
  await assert.rejects(changed.service.convertBankReconciliation(scope, bankEvent, changedPlan, changedPlan.candidates[0], null,
    new AbortController().signal), /session changed/);
  assert.equal(changed.posts().length, 0);

  const aborted = serviceHarness();
  const abortedPlan = (await aborted.service.loadBankReconciliation(scope, bankEvent, null, new AbortController().signal)).plan;
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(aborted.service.convertBankReconciliation(scope, bankEvent, abortedPlan, abortedPlan.candidates[0], null,
    cancelled.signal));
  assert.equal(aborted.posts().length, 0);
});

function previewScreen({ plan = async () => [200, planPayload()], convert = async () => [200, conversionPayload()],
  events = [bankEvent, regularEvent] } = {}) {
  const posts = [];
  const gets = [];
  const store = new Map();
  const h = uiHarness({ expand: ['BinancePreviewMovements', 'BinanceBankReconciliationReview'], confirmation: {
    boundaries: {
      'expo-secure-store': { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
        getItemAsync: async key => (key === 'accessToken' ? 'synthetic-access-token' : store.get(key) ?? null),
        setItemAsync: async (key, value) => store.set(key, value) },
      'expo/fetch': { fetch: async (target, options = {}) => {
        if (target === `${serverUrl}/auth/me/`) return { url: target, status: 200, json: async () => ({ id: 7 }) };
        if (target === `${serverUrl}${bankPath(eventId)}` && (options.method ?? 'GET') === 'GET') {
          gets.push({ target });
          const [status, payload] = await plan();
          return { url: target, status, json: async () => payload };
        }
        if (target === `${serverUrl}${bankPath(eventId)}` && options.method === 'POST') {
          posts.push({ body: options.body, key: options.headers['Idempotency-Key'] });
          const [status, payload] = await convert();
          return { url: target, status, json: async () => payload };
        }
        if (target === `${serverUrl}/binance/accounts/42/sync/confirm/`) {
          posts.push({ confirm: options.body });
          return { url: target, status: 200, json: async () => ({ receipt_id: '11111111-2222-4333-8444-555555555551',
            settings_revision: 3, events: [{ id: regularId, transaction_id: 88 }] }) };
        }
        throw new Error(`Unexpected request: ${target}`);
      } },
    },
    globals: { crypto: { randomUUID: () => '99999999-9999-4999-8999-999999999999' } },
  } });
  h.setBaseUrl(serverUrl);
  h.setAdapter(async config => ({ data: config.url.endsWith('/sync/settings/') ? settings
    : config.url.endsWith('/sync/preview/') ? previewOf(events) : [] }));
  const screen = h.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => h.render(screen, { accountId: '42', serverUrl, userId: '7' });
  const button = title => elements(render()).find(e => e.props.title === title);
  const press = async title => {
    const action = button(title);
    assert.ok(action, `present: ${title}`);
    assert.ok(!action.props.disabled, `enabled: ${title}`);
    await action.props.onPress();
  };
  const row = title => elements(render()).find(e => e.type === 'TouchableOpacity' &&
    text(e).includes(title) && (e.props.accessibilityRole === 'checkbox' || e.props.disabled !== undefined));
  return { h, render, button, press, row, gets, posts,
    open: async () => { render(); h.focus(); await flush(); },
    preview: async () => { await press('Actualizar vista previa'); await flush(); } };
}

test('a bank-first conflict is offered only through its dedicated review and never joins ordinary confirmation', async () => {
  const app = previewScreen();
  await app.open();
  await app.preview();
  assert.equal(app.posts.length, 0);
  assert.equal(app.button('Registrar como ingreso: Cambio P2P a Banco'), undefined);
  const bankRow = app.row('Cambio P2P a Banco');
  assert.ok(bankRow);
  assert.equal(bankRow.props.disabled, true);
  assert.equal(bankRow.props.accessibilityRole, undefined);
  assert.match(text(app.render()), /Coincide con un ingreso de Bancamiga/);
  assert.ok(app.button('Revisar coincidencia bancaria'));
  // Even if the rendered row were pressed, it never gets selected.
  assert.ok(app.button('Revisar selección').props.disabled);

  await app.press('Revisar coincidencia bancaria');
  await flush();
  assert.equal(app.gets.length, 1);
  assert.equal(app.posts.length, 0);
  assert.match(text(app.render()), /Débito verificado: 10\.10 USD/);
  assert.match(text(app.render()), /Crédito ya acreditado: 950,00 Bs/);
  assert.match(text(app.render()), /Cambio en Bancamiga VES: 0,00 Bs \(sin cambio\)/);
  // One candidate is not selected automatically and cannot be posted by itself.
  assert.ok(app.button('Convertir coincidencia bancaria').props.disabled);

  const radio = elements(app.render()).find(e => e.props.accessibilityLabel === 'Ingreso bancario 201');
  assert.ok(radio);
  radio.props.onPress();
  assert.match(text(app.render()), /Se conserva el registro #201/);
  assert.ok(!app.button('Convertir coincidencia bancaria').props.disabled);

  const convert = app.button('Convertir coincidencia bancaria');
  // Two taps in the same render frame; only one POST may leave.
  const first = convert.props.onPress();
  await convert.props.onPress();
  await first;
  await flush();
  assert.match(text(app.render()), /Coincidencia convertida\. No se creó otro registro\./);
});

test('a stale, ambiguous or malformed bank plan never converts and ordinary rows still confirm', async () => {
  for (const plan of [
    async () => [200, planPayload({ eligible: false, reason: 'already_converted', transfer: null, bank_delta: null, candidates: [] })],
    async () => [200, planPayload({ eligible: false, reason: 'ambiguous_candidates',
      candidates: [candidate, { ...candidate, transaction_id: 202, line: 4 }] })],
    async () => [200, {}],
  ]) {
    const app = previewScreen({ plan });
    await app.open();
    await app.preview();
    await app.press('Revisar coincidencia bancaria');
    await flush();
    assert.equal(app.posts.length, 0);
    assert.ok(app.button('Convertir coincidencia bancaria').props.disabled);
    assert.match(text(app.render()), /ya fue convertida|varias coincidencias|formato válido/i);
  }

  const app = previewScreen();
  await app.open();
  await app.preview();
  const regularRow = app.row('Cambio P2P regular');
  assert.equal(regularRow.props.accessibilityRole, 'checkbox');
  regularRow.props.onPress();
  await app.press('Revisar selección');
  await app.press('Confirmar registro');
  await flush();
  assert.deepStrictEqual(plain(app.posts), [{ confirm: JSON.stringify({ settings_revision: 3,
    events: [{ id: regularId, fingerprint: 'f'.repeat(64) }] }) }]);
  assert.match(text(app.render()), /Registro confirmado/);
});

function historyHarness({ events = [bankEvent, regularEvent] } = {}) {
  const posts = [];
  const gets = [];
  const store = new Map();
  const h = uiHarness({ expand: ['BinanceHistoryPending', 'BinanceBankReconciliationReview', 'BinancePendingSelectionReview'], confirmation: {
    boundaries: {
      '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 7, authenticated: true }, isLoading: false }) },
      'expo-secure-store': { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
        getItemAsync: async key => (key === 'accessToken' ? 'synthetic-token' : store.get(key) ?? null),
        setItemAsync: async (key, value) => store.set(key, value) },
      'expo/fetch': { fetch: async (target, options = {}) => {
        if (target === `${serverUrl}/auth/me/`) return { url: target, status: 200, json: async () => ({ id: 7 }) };
        if (target === `${serverUrl}${bankPath(eventId)}` && (options.method ?? 'GET') === 'GET') {
          gets.push({ target });
          return { url: target, status: 200, json: async () => planPayload() };
        }
        if (target === `${serverUrl}${bankPath(eventId)}` && options.method === 'POST') {
          posts.push({ body: options.body });
          return { url: target, status: 200, json: async () => conversionPayload() };
        }
        if (target === `${serverUrl}/binance/accounts/42/sync/confirm/`) {
          posts.push({ confirm: options.body });
          return { url: target, status: 200, json: async () => ({ receipt_id: '11111111-2222-4333-8444-555555555551',
            settings_revision: 3, events: [{ id: regularId, transaction_id: 88 }] }) };
        }
        throw new Error(`Unexpected request: ${target}`);
      } },
    },
    globals: { crypto: { randomUUID: () => '99999999-9999-4999-8999-999999999999' } },
  } });
  h.setBaseUrl(serverUrl);
  h.setAdapter(async config => {
    if (config.url === '/binance/sync/accounts/') return { data: { accounts: [{ account_id: 42, account_name: 'Binance USD' }] } };
    if (config.url === '/binance/accounts/42/sync/preview/') return { data: previewOf(events) };
    return { data: [] };
  });
  const render = () => h.render(h.load('components/binance/BinanceHistoryPending.tsx').BinanceHistoryPending,
    { userId: '7', serverUrl });
  const button = title => elements(render()).find(e => e.props.title === title);
  const press = async title => {
    const action = button(title);
    assert.ok(action, `present: ${title}`);
    assert.ok(!action.props.disabled, `enabled: ${title}`);
    await action.props.onPress();
  };
  return { h, render, button, press, gets, posts,
    open: async () => { render(); h.focus(); await flush(); } };
}

test('History blocks a bank-first conflict from the ordinary batch and converts it explicitly', async () => {
  const app = historyHarness();
  await app.open();
  const bankRow = elements(app.render()).find(e => e.type === 'TouchableOpacity' && text(e).includes('Cambio P2P a Banco') &&
    e.props.accessibilityRole === 'checkbox');
  assert.equal(bankRow, undefined);
  assert.ok(app.button('Revisar coincidencia bancaria'));
  assert.match(text(app.render()), /Coincide con un ingreso de Bancamiga/);

  // Ordinary selection still works for the non-conflict row and never includes the bank conflict.
  const regularRow = elements(app.render()).find(e => e.type === 'TouchableOpacity' &&
    text(e).includes('Cambio P2P regular') && e.props.accessibilityRole === 'checkbox');
  regularRow.props.onPress();
  await app.press('Revisar selección');
  await app.press('Confirmar registro');
  await flush();
  assert.deepStrictEqual(plain(app.posts), [{ confirm: JSON.stringify({ settings_revision: 3,
    events: [{ id: regularId, fingerprint: 'f'.repeat(64) }] }) }]);

  await app.press('Revisar coincidencia bancaria');
  await flush();
  assert.equal(app.gets.length, 1);
  assert.equal(app.posts.length, 1);
  assert.ok(app.button('Convertir coincidencia bancaria').props.disabled);
  elements(app.render()).find(e => e.props.accessibilityLabel === 'Ingreso bancario 201').props.onPress();
  await app.press('Convertir coincidencia bancaria');
  await flush();
  assert.equal(app.posts.length, 2);
  assert.deepStrictEqual(plain(JSON.parse(app.posts[1].body)), { fingerprint: eventFingerprint,
    candidate: { statement_sha256: statement, line: 3, transaction_id: 201, transaction_fingerprint: candidateFingerprint } });
  assert.match(text(app.render()), /Coincidencia convertida\. No se creó otro registro\./);
});
