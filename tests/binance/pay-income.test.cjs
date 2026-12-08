const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');

const serverUrl = 'https://offline.invalid/api';
const accountId = '42';
const eventId = 'c0ffee00-1111-4444-8888-222222222222';
const eventFingerprint = 'a'.repeat(64);
const incomeFingerprint = 'b'.repeat(64);
const settings = { default_destination_account: 84, import_from: '2026-01-01T00:00:00Z', revision: 3, ledger_currency: 'USD', source_asset: 'USDT' };
const income = { amount: '3.0012', account: { id: 42, name: 'Binance USD', currency: 'USD' }, fingerprint: incomeFingerprint,
  required_confirmations: ['paid_by_someone_else', 'not_previously_recorded'] };
const incoming = { id: eventId, fingerprint: eventFingerprint, provider_id: 'pay-1', source: 'pay', kind: 'review',
  status: 'review', title: null, original_asset: 'USDT', source_amount: '3.0000', timestamp: '2026-01-03T12:00:00Z',
  destination_account: null, fiat_amount: null, fiat_currency: null, history_only: false,
  existing_record_status: 'not_checked', reasons: ['incoming_pay_link_only'],
  display_legs: [{ direction: 'credit', amount: '3.0000', currency: 'USD' }], new_income: income };
const previewOf = events => ({ settings, events, balances: [], history_complete: false, warnings: [] });
const tick = () => new Promise(resolve => setImmediate(resolve));
const flush = async () => { for (let index = 0; index < 8; index += 1) await tick(); };
const checkboxTitles = ['Confirmo que fue un pago de otra persona.', 'Confirmo que no lo registré antes.'];
const body = JSON.stringify({ fingerprint: incomeFingerprint, paid_by_someone_else: true, not_previously_recorded: true });

const secureStore = { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
  getItemAsync: async key => (key === 'accessToken' ? 'synthetic-token' : null), setItemAsync: async () => {} };

function serviceSetup(outcome = async () => [201, { event_id: eventId, transaction_id: 91, status: 'created' }]) {
  const requests = [];
  const client = { defaults: { baseURL: serverUrl }, request: async () => ({ data: {} }) };
  const h = loader({ '@/api/apiClient': { __esModule: true, default: client }, 'expo-secure-store': secureStore,
    'expo/fetch': { fetch: async (target, options) => {
      if (target === `${serverUrl}/auth/me/`) return { url: target, status: 200, json: async () => ({ id: 7 }) };
      requests.push({ target, method: options.method, body: options.body });
      const [status, payload] = await outcome(options);
      return { url: target, status, json: async () => payload };
    } } });
  return { requests, ...h('services/binanceService.ts') };
}

test('new_income is accepted only in its exact backend shape', () => {
  const service = serviceSetup();
  assert.deepEqual(JSON.parse(JSON.stringify(service.binanceNewIncome(incoming))), income);
  for (const invalid of [
    null, {}, { new_income: null },
    { new_income: { ...income, amount: '3.00' } },
    { new_income: { ...income, amount: '0.0000' } },
    { new_income: { ...income, fingerprint: 'B'.repeat(64) } },
    { new_income: { ...income, account: { ...income.account, id: 0 } } },
    { new_income: { ...income, extra: true } },
    { new_income: { ...income, required_confirmations: ['paid_by_someone_else'] } },
    { new_income: { ...income, required_confirmations: ['not_previously_recorded', 'paid_by_someone_else'] } },
  ]) assert.equal(service.binanceNewIncome(invalid), null);
});

test('posting sends only the new_income fingerprint and both attestations to the dedicated endpoint', async () => {
  const app = serviceSetup();
  const scope = { accountId, serverUrl, userId: '7' };
  const result = await app.binanceService.registerNewIncome(scope, incoming, null, new AbortController().signal);
  assert.equal(result, 'created');
  assert.deepEqual(app.requests, [{ target: `${serverUrl}/binance/accounts/42/sync/events/${eventId}/income/`,
    method: 'POST', body }]);
  assert.ok(!app.requests.some(request => request.target.includes('/sync/confirm/')));
  assert.ok(!app.requests.some(request => request.target.includes('/association/')));
});

test('already_consumed is reported without retrying and the event fingerprint is never used', async () => {
  const app = serviceSetup(async () => [409, { detail: 'already_consumed' }]);
  const scope = { accountId, serverUrl, userId: '7' };
  const result = await app.binanceService.registerNewIncome(scope, incoming, null, new AbortController().signal);
  assert.equal(result, 'already_consumed');
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].body, body);
  const stale = serviceSetup(async () => [409, { detail: 'stale_preview' }]);
  assert.equal(await stale.binanceService.registerNewIncome(scope, incoming, null, new AbortController().signal), 'stale');
});

test('invalid intent and concurrent submissions never dispatch a second income', async () => {
  let finish;
  const app = serviceSetup(() => new Promise(resolve => { finish = resolve; }));
  const scope = { accountId, serverUrl, userId: '7' };
  const withoutIncome = { ...incoming, new_income: { ...income, amount: '3.00' } };
  await assert.rejects(app.binanceService.registerNewIncome(scope, withoutIncome, null, new AbortController().signal), /Invalid income intent/);
  const first = app.binanceService.registerNewIncome(scope, incoming, null, new AbortController().signal);
  await assert.rejects(app.binanceService.registerNewIncome(scope, incoming, null, new AbortController().signal), /Income already running/);
  await flush();
  assert.equal(app.requests.length, 1);
  finish([201, { event_id: eventId, transaction_id: 91, status: 'created' }]);
  assert.equal(await first, 'created');
});

function historySetup({ result = [201, { event_id: eventId, transaction_id: 91, status: 'created' }], afterPost = null } = {}) {
  const requests = [];
  const fetches = [];
  let currentPreview = previewOf([incoming]);
  const store = new Map();
  const h = uiHarness({ expand: ['BinanceHistoryPending', 'BinanceNewIncomeReview'],
    confirmation: { boundaries: {
      '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 7, authenticated: true }, isLoading: false }) },
      'expo-secure-store': { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
        getItemAsync: async key => (key === 'accessToken' ? 'synthetic-token' : store.get(key) ?? null),
        setItemAsync: async (key, value) => store.set(key, value) },
      'expo/fetch': { fetch: async (target, options) => {
        fetches.push({ target, method: options.method ?? 'GET', body: options.body,
          authorization: options.headers?.Authorization });
        if (target === `${serverUrl}/auth/me/`) return { url: target, status: 200, json: async () => ({ id: 7 }) };
        assert.equal(target, `${serverUrl}/binance/accounts/42/sync/events/${eventId}/income/`);
        assert.equal(options.method, 'POST');
        requests.push({ target, body: options.body });
        const [status, payload] = await result;
        if (afterPost) currentPreview = afterPost;
        return { url: target, status, json: async () => payload };
      } },
    } } });
  h.setBaseUrl(serverUrl);
  h.setAdapter(async config => {
    if (config.url === '/binance/sync/accounts/') return { data: { accounts: [{ account_id: 42, account_name: 'Binance USD' }] } };
    if (config.url === '/binance/accounts/42/sync/preview/') return { data: currentPreview };
    return { data: [] };
  });
  const render = () => h.render(h.load('components/binance/BinanceHistoryPending.tsx').BinanceHistoryPending,
    { userId: '7', serverUrl, onPosted: () => {} });
  const button = title => elements(render()).find(e => e.props.title === title);
  const press = async title => {
    const action = button(title);
    assert.ok(action && !action.props.disabled, `enabled action: ${title}`);
    await action.props.onPress();
  };
  const pressText = async label => {
    const action = elements(render()).find(e => e.type === 'TouchableOpacity' && text(e).includes(label));
    assert.ok(action && !action.props.disabled, `enabled text action: ${label}`);
    await action.props.onPress();
  };
  return { h, render, button, press, pressText, requests, fetches,
    open: async () => { render(); h.focus(); await flush(); } };
}

test('History shows the exact amount and account and requires both untouched confirmations before posting', async () => {
  const app = historySetup();
  await app.open();
  assert.equal(app.button('Registrar como ingreso').props.disabled, false);
  assert.match(text(app.render()), /Abono por Binance Pay/);
  await app.press('Registrar como ingreso');
  assert.match(text(app.render()), /Importe:\s*3\.0012\s+USD/);
  assert.doesNotMatch(text(app.render()), /Importe:\s*3\.00\s+USD/);
  assert.match(text(app.render()), /Cuenta:\s*Binance USD\s*·\s*USD/);
  assert.equal(app.button('Registrar ingreso').props.disabled, true);
  for (const title of checkboxTitles) {
    assert.ok(elements(app.render()).some(e => text(e) === title));
  }
  await app.pressText(checkboxTitles[0]);
  assert.equal(app.button('Registrar ingreso').props.disabled, true);
  await app.pressText(checkboxTitles[1]);
  assert.equal(app.button('Registrar ingreso').props.disabled, false);
  assert.deepEqual(app.requests, []);
  await app.press('Registrar ingreso');
  assert.deepEqual(app.requests, [{ target: `${serverUrl}/binance/accounts/42/sync/events/${eventId}/income/`, body }]);
  assert.match(text(app.render()), /Ingreso registrado/);
  assert.ok(!app.fetches.some(request => request.target.includes('/sync/confirm/')));
  assert.ok(app.h.calls.filter(call => call.url?.endsWith('/sync/preview/')).length >= 2, 'refreshes after posting');
});

test('History double tap posts once and already_consumed refreshes without creating another income', async () => {
  let finish;
  const app = historySetup({ result: new Promise(resolve => { finish = resolve; }),
    afterPost: previewOf([{ ...incoming, status: 'consumed', existing_record_status: 'linked', new_income: undefined }]) });
  await app.open();
  await app.press('Registrar como ingreso');
  await app.pressText(checkboxTitles[0]);
  await app.pressText(checkboxTitles[1]);
  const submit = app.button('Registrar ingreso').props.onPress;
  const both = Promise.all([submit(), submit()]);
  await flush();
  assert.equal(app.requests.length, 1);
  finish([409, { detail: 'already_consumed' }]);
  await both;
  assert.match(text(app.render()), /ya estaba registrado/);
  assert.equal(app.button('Registrar como ingreso'), undefined);
  assert.ok(app.h.calls.filter(call => call.url?.endsWith('/sync/preview/')).length >= 2, 'refreshes after conflict');
  assert.equal(app.requests.length, 1);
});

function syncSetup({ result = [201, { event_id: eventId, transaction_id: 91, status: 'created' }] } = {}) {
  const requests = [];
  const h = uiHarness({ expand: ['BinancePreviewMovements', 'BinanceNewIncomeReview'], confirmation: { boundaries: {
    'expo-secure-store': { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
      getItemAsync: async key => (key === 'accessToken' ? 'synthetic-token' : null), setItemAsync: async () => {} },
    'expo/fetch': { fetch: async (target, options) => {
      if (target === `${serverUrl}/auth/me/`) return { url: target, status: 200, json: async () => ({ id: 7 }) };
      requests.push({ target, method: options.method, body: options.body });
      const [status, payload] = await result;
      return { url: target, status, json: async () => payload };
    } },
  } } });
  h.setBaseUrl(serverUrl);
  h.setAdapter(async config => ({ data: config.url.endsWith('/sync/settings/') ? settings
    : config.url.endsWith('/sync/preview/') ? previewOf([incoming]) : [] }));
  const render = () => h.render(h.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent,
    { accountId, serverUrl, userId: '7' });
  const button = title => elements(render()).find(e => e.props.title === title);
  const press = async title => {
    const action = button(title);
    assert.ok(action && !action.props.disabled, `enabled action: ${title}`);
    await action.props.onPress();
  };
  const pressText = async label => {
    const action = elements(render()).find(e => e.type === 'TouchableOpacity' && text(e).includes(label));
    assert.ok(action && !action.props.disabled, `enabled text action: ${label}`);
    await action.props.onPress();
  };
  return { h, render, button, press, pressText, requests,
    open: async () => { render(); h.focus(); await flush(); await press('Actualizar vista previa'); } };
}

test('Binance sync offers the separate income flow without selecting the movement', async () => {
  const app = syncSetup();
  await app.open();
  assert.equal(app.button('Registrar como ingreso').props.disabled, false);
  await app.press('Registrar como ingreso');
  assert.match(text(app.render()), /Importe:\s*3\.0012\s+USD/);
  assert.doesNotMatch(text(app.render()), /Importe:\s*3\.00\s+USD/);
  assert.match(text(app.render()), /Cuenta:\s*Binance USD\s*·\s*USD/);
  assert.equal(app.button('Registrar ingreso').props.disabled, true);
  await app.pressText(checkboxTitles[0]);
  assert.equal(app.button('Registrar ingreso').props.disabled, true);
  await app.pressText(checkboxTitles[1]);
  await app.press('Registrar ingreso');
  assert.deepEqual(app.requests, [{ target: `${serverUrl}/binance/accounts/42/sync/events/${eventId}/income/`,
    method: 'POST', body }]);
  assert.match(text(app.render()), /Ingreso registrado/);
  assert.ok(!app.requests.some(request => request.target.includes('/sync/confirm/')));
});
