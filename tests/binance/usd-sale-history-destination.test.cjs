const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');

const serverUrl = 'https://offline.invalid/api';
const tick = () => new Promise(resolve => setImmediate(resolve));
const flush = async () => { for (let index = 0; index < 8; index += 1) await tick(); };

const usdAccounts = [
  { id: 1, name: 'Zinli' },
  { id: 2, name: 'PDVSA' }
];

const settings = {
  default_destination_account: 84,
  import_from: '2026-01-01T00:00:00Z',
  revision: 3,
  ledger_currency: 'USD',
  source_asset: 'USDT',
  usd_accounts: usdAccounts
};

const uuid1 = '11111111-1111-4111-8111-111111111111';
const fp1 = 'a'.repeat(64);
const fp2 = 'b'.repeat(64);

// USD P2P sale requiring destination choice
const usdSale = {
  id: uuid1,
  fingerprint: fp1,
  provider_id: 'p2p-usd-1',
  source: 'p2p',
  kind: 'review',
  status: 'review',
  selected: false,
  original_asset: 'USDT',
  source_amount: '100.0000',
  gross_amount: '100.0000',
  reported_fee: '0.0000',
  principal: '100.0000',
  fee: '0.0000',
  fiat_currency: 'USD',
  fiat_amount: '100.0000',
  effective_rate: '1.0000',
  advertised_rate: '1.0000',
  timestamp: '2026-01-03T12:00:00Z',
  title: 'Venta P2P USD #1',
  destination_account: null,
  reasons: ['requires_usd_destination_choice'],
  history_only: false,
  existing_record_status: 'not_checked'
};

const previewOf = events => ({ settings, events, balances: [], history_complete: false, warnings: [] });

const secureStore = { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
  getItemAsync: async key => (key === 'accessToken' ? 'synthetic-token' : null), setItemAsync: async () => {} };

const consentKey = (userId, serverUrl) =>
  `binance_history_http_consent_v1.${userId}.${serverUrl.split('').map(char => char.charCodeAt(0).toString(16).padStart(4, '0')).join('')}`;

const client = { defaults: { baseURL: serverUrl }, request: async () => ({ data: { accounts: [] } }) };
const loadService = () => loader({ '@/api/apiClient': { __esModule: true, default: client }, 'expo-secure-store': secureStore })('services/binanceHistoryPending.ts');

function pendingSetup({ preview = previewOf([usdSale]),
  confirm = async () => [200, { receipt_id: '77777777-7777-4777-8777-777777777777', settings_revision: 3, events: [{ id: usdSale.id, transaction_id: 87 }] }],
  server = serverUrl,
  clock } = {}) {
  const posts = [];
  const fetches = [];
  const store = new Map();
  const h = uiHarness({
    expand: ['BinanceHistoryPending', 'BinanceUsdDestinationPicker', 'BinancePendingSelectionReview', 'MovementDetails'],
    confirmation: {
      boundaries: {
        '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 7, authenticated: true }, isLoading: false }) },
        'expo-secure-store': { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
          getItemAsync: async key => (key === 'accessToken' ? 'synthetic-token' : store.get(key) ?? null),
          setItemAsync: async (key, value) => store.set(key, value) },
        'expo/fetch': { fetch: async (target, options) => {
          fetches.push({ target, method: options.method ?? 'GET', body: options.body, key: options.headers['Idempotency-Key'] });
          if (target === `${server}/auth/me/`) return { url: target, status: 200, json: async () => ({ id: 7 }) };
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
  const render = () => h.render(h.load('components/binance/BinanceHistoryPending.tsx').BinanceHistoryPending,
    { userId: '7', serverUrl: server, onPosted: () => posted.push('posted'), now: clock?.now });
  return { h, render, posts, fetches, posted, store,
    open: async () => { render(); h.focus(); await flush(); },
    button: title => elements(render()).find(e => e.props.title === title),
    press: async title => {
      const action = elements(render()).find(e => e.props.title === title);
      assert.ok(action && !action.props.disabled, `enabled action: ${title}`);
      await action.props.onPress();
    } };
}

// RED: USD P2P event with destination choice can be toggled
test('RED: USD P2P event with destination choice can be toggled for selection', async () => {
  const app = pendingSetup();
  await app.open();

  // USD sale shows "Selecciona cuenta destino USD"
  let tree = app.render();
  let rendered = text(tree);
  assert.match(rendered, /Selecciona cuenta destino USD/);

  // Click destination picker button
  let pickerBtn = elements(tree).find(e => e.props.title === 'Seleccionar cuenta destino');
  assert.ok(pickerBtn, 'Destination picker button should exist');
  pickerBtn.props.onPress();
  await tick();

  // Select Zinli (id: 1)
  tree = app.render();
  const zinliBtn = elements(tree).find(e => e.props.accessibilityLabel === 'Seleccionar Zinli como cuenta destino');
  assert.ok(zinliBtn, 'Zinli option should exist');
  zinliBtn.props.onPress();
  await tick();

  // Event should now show destination and be selectable
  tree = app.render();
  rendered = text(tree);
  assert.match(rendered, /Destino: Zinli/);

  // Should be selectable now (checkbox should exist)
  const checkboxes = elements(tree).filter(e => e.props.accessibilityRole === 'checkbox');
  assert.equal(checkboxes.length, 1, 'USD sale with destination should be selectable after choice');

  // Toggle should work
  checkboxes[0].props.onPress();
  await tick();

  // Checkbox should now be checked
  tree = app.render();
  const checkbox = elements(tree).find(e => e.props.accessibilityRole === 'checkbox');
  assert.equal(checkbox.props.accessibilityState.checked, true, 'USD sale should be toggled/selected');

  // "Revisar selección" button should be enabled
  const reviewBtn = elements(tree).find(e => e.props.title === 'Revisar selección');
  assert.equal(reviewBtn.props.disabled, false, 'Review button should be enabled after USD sale selection');
});

// RED: historyConfirmBody accepts USD P2P entries with destination choice
test('RED: historyConfirmBody accepts USD P2P entries with destination choice', () => {
  const { historyPendingEntry, historyConfirmBody } = loadService();

  const entry = historyPendingEntry(usdSale);
  assert.ok(entry, 'Entry should be created');
  assert.equal(entry.selectable, false, 'USD P2P entry should not be selectable by default');

  const destinations = new Map([[usdSale.id, { accountId: 1, fingerprint: fp1 }]]);

  // This should NOT throw - USD P2P with destination choice should be accepted
  const body = historyConfirmBody([entry], settings.revision, destinations);

  assert.equal(body.settings_revision, settings.revision);
  assert.equal(body.events.length, 1);
  assert.equal(body.events[0].id, usdSale.id);
  assert.equal(body.events[0].fingerprint, fp1);
  assert.equal(body.events[0].destination_account, 1);
});

// RED: destinationChoices reset on preview refresh
test('RED: destinationChoices reset when preview refreshes with different fingerprint', async () => {
  // Use a deterministic clock to control throttle expiration
  let currentTime = Date.now();
  const clock = { now: () => currentTime };

  const app = pendingSetup({ clock });
  await app.open();

  // Select destination for USD sale
  let tree = app.render();
  let pickerBtn = elements(tree).find(e => e.props.title === 'Seleccionar cuenta destino');
  pickerBtn.props.onPress();
  await tick();

  tree = app.render();
  const zinliBtn = elements(tree).find(e => e.props.accessibilityLabel === 'Seleccionar Zinli como cuenta destino');
  zinliBtn.props.onPress();
  await tick();

  // Event should show destination
  tree = app.render();
  let rendered = text(tree);
  assert.match(rendered, /Destino: Zinli/);

  // Simulate preview refresh with different fingerprint
  const updatedSale = { ...usdSale, fingerprint: fp2 };
  app.h.setAdapter(async config => {
    if (config.url === '/binance/sync/accounts/') return { data: { accounts: [{ account_id: 42, account_name: 'Binance USD' }] } };
    if (config.url === '/binance/accounts/42/sync/preview/') return { data: previewOf([updatedSale]) };
    return { data: [] };
  });

  // Advance clock beyond 60s throttle to force a fresh fetch
  currentTime += 61_000;

  // Refresh via blur/focus - need two cycles: first to fetch new data, second to trigger invalidation effect
  app.h.blur();
  await tick();
  app.h.focus();
  await flush();
  app.render();
  app.h.focus();
  await flush();

  // Choice should be invalidated (no destination shown)
  tree = app.render();
  rendered = text(tree);
  assert.match(rendered, /Selecciona cuenta destino USD/, 'Choice should be invalidated after fingerprint change');
  assert.doesNotMatch(rendered, /Destino: Zinli/, 'Old destination should not be shown after refresh');
});

// RED: destinationChoices reset on confirmation success
test('RED: destinationChoices reset after successful confirmation', async () => {
  const app = pendingSetup();
  await app.open();

  // Select destination
  let tree = app.render();
  let pickerBtn = elements(tree).find(e => e.props.title === 'Seleccionar cuenta destino');
  pickerBtn.props.onPress();
  await tick();

  tree = app.render();
  const zinliBtn = elements(tree).find(e => e.props.accessibilityLabel === 'Seleccionar Zinli como cuenta destino');
  zinliBtn.props.onPress();
  await tick();

  // Select event
  tree = app.render();
  const checkbox = elements(tree).find(e => e.props.accessibilityRole === 'checkbox');
  checkbox.props.onPress();
  await tick();

  // Confirm
  await app.press('Revisar selección');
  await flush();
  await app.press('Confirmar registro');
  await flush();

  assert.equal(app.posts.length, 1);
  assert.equal(app.posted.length, 1);

  // After success, choices should be cleared
  // If we refresh the preview, the old choice should not be reused
  app.h.blur();
  await tick();
  app.render();
  app.h.focus();
  await flush();

  tree = app.render();
  const rendered = text(tree);
  assert.match(rendered, /Selecciona cuenta destino USD/, 'Choice should be cleared after successful confirmation');
});

// PRESERVE: USD P2P without destination choice remains non-selectable
test('PRESERVE: USD P2P event without destination choice remains non-selectable', async () => {
  const app = pendingSetup();
  await app.open();

  const tree = app.render();
  const rendered = text(tree);
  assert.match(rendered, /Selecciona cuenta destino USD/);

  // Should NOT be selectable (no checkbox)
  const checkboxes = elements(tree).filter(e => e.props.accessibilityRole === 'checkbox');
  assert.equal(checkboxes.length, 0, 'USD sale without destination should not be selectable');

  // "Revisar selección" button should be disabled
  const reviewBtn = elements(tree).find(e => e.props.title === 'Revisar selección');
  assert.equal(reviewBtn.props.disabled, true, 'Review button should be disabled without destination choice');
});

// PRESERVE: historyConfirmBody rejects entries without required destination
test('PRESERVE: historyConfirmBody rejects USD P2P entries without destination choice', () => {
  const { historyPendingEntry, historyConfirmBody } = loadService();

  const entry = historyPendingEntry(usdSale);
  assert.ok(entry, 'Entry should be created');
  assert.equal(entry.selectable, false, 'USD P2P entry should not be selectable by default');

  // Without destination, should throw
  assert.throws(() => historyConfirmBody([entry], settings.revision),
    /Invalid history selection/, 'Should reject USD P2P without destination');
});

// PRESERVE: historyConfirmBody rejects entries with mismatched fingerprint
test('PRESERVE: historyConfirmBody rejects USD P2P entries with mismatched fingerprint', () => {
  const { historyPendingEntry, historyConfirmBody } = loadService();

  const entry = historyPendingEntry(usdSale);
  assert.ok(entry, 'Entry should be created');

  // Destination with wrong fingerprint
  const destinations = new Map([[usdSale.id, { accountId: 1, fingerprint: fp2 }]]);

  // Should throw because fingerprint doesn't match
  assert.throws(() => historyConfirmBody([entry], settings.revision, destinations),
    /Invalid history selection/, 'Should reject USD P2P with mismatched fingerprint');
});
