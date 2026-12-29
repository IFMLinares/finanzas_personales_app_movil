const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');

const serverUrl = 'https://offline.invalid/api';
const uuid1 = '11111111-1111-4111-8111-111111111111';
const uuid2 = '22222222-2222-4222-8222-222222222222';
const uuid3 = '33333333-3333-4333-8333-333333333333';
const fp1 = 'a'.repeat(64);
const fp2 = 'b'.repeat(64);
const fp3 = 'c'.repeat(64);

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

// USD P2P sale requiring destination choice
const usdSale1 = {
  id: uuid1,
  fingerprint: fp1,
  provider_id: 'p2p-usd-1',
  source: 'p2p',
  kind: 'transfer',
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

const usdSale2 = {
  ...usdSale1,
  id: uuid2,
  fingerprint: fp2,
  provider_id: 'p2p-usd-2',
  title: 'Venta P2P USD #2'
};

// Bs P2P sale (unchanged behavior)
const bsSale = {
  id: uuid3,
  fingerprint: fp3,
  provider_id: 'p2p-bs-1',
  source: 'p2p',
  kind: 'transfer',
  status: 'ready',
  selected: false,
  original_asset: 'USDT',
  source_amount: '5000.0000',
  gross_amount: '5000.0000',
  reported_fee: '0.0000',
  principal: '5000.0000',
  fee: '0.0000',
  fiat_currency: 'VES',
  fiat_amount: '5000.0000',
  effective_rate: '1.0000',
  advertised_rate: '1.0000',
  timestamp: '2026-01-03T12:00:00Z',
  title: 'Venta P2P Bs',
  destination_account: { id: 84, name: 'Banco', currency: 'VES' },
  reasons: [],
  history_only: false,
  existing_record_status: 'not_checked'
};

const tick = () => new Promise(resolve => setImmediate(resolve));

// Helper to create harness with USD destination picker boundary
function createHarness(expand = []) {
  return uiHarness({
    expand,
    confirmation: {
      boundaries: {}
    }
  });
}

// RED: USD sale without destination choice is not eligible
test('RED: USD P2P sale without destination choice is not selectable', async () => {
  const harness = createHarness(['BinancePreviewMovements']);
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/')) return { data: settings };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }] };
    if (config.url.endsWith('/sync/preview/')) return {
      data: {
        settings,
        events: [usdSale1],
        balances: [],
        history_complete: false,
        warnings: []
      }
    };
    return { data: {} };
  });

  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl, userId: '7' });
  render();
  harness.focus();
  await tick();

  // Refresh preview
  const refreshBtn = elements(render()).find(e => e.props.title === 'Actualizar vista previa');
  await refreshBtn.props.onPress();
  await tick();

  const tree = render();
  const rendered = text(tree);

  // USD sale shows "Selecciona cuenta destino USD"
  assert.match(rendered, /Selecciona cuenta destino USD/);

  // Event is not selectable (no checkbox)
  const checkboxes = elements(tree).filter(e => e.props.accessibilityRole === 'checkbox');
  assert.equal(checkboxes.length, 0, 'USD sale without destination should not be selectable');

  // "Revisar selección" button is disabled
  const reviewBtn = elements(tree).find(e => e.props.title === 'Revisar selección');
  assert.ok(reviewBtn, 'Review button should exist');
  assert.equal(reviewBtn.props.disabled, true, 'Review button should be disabled');
});

// GREEN: USD sale with destination choice becomes selectable
test('GREEN: USD P2P sale with destination choice becomes selectable', async () => {
  const harness = createHarness(['BinancePreviewMovements', 'BinanceUsdDestinationPicker']);
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/')) return { data: settings };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }] };
    if (config.url.endsWith('/sync/preview/')) return {
      data: {
        settings,
        events: [usdSale1],
        balances: [],
        history_complete: false,
        warnings: []
      }
    };
    return { data: {} };
  });

  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl, userId: '7' });
  render();
  harness.focus();
  await tick();

  // Refresh preview
  const refreshBtn = elements(render()).find(e => e.props.title === 'Actualizar vista previa');
  await refreshBtn.props.onPress();
  await tick();

  // Find and click destination picker button
  let tree = render();
  const pickerBtn = elements(tree).find(e => e.props.title === 'Seleccionar cuenta destino');
  assert.ok(pickerBtn, 'Destination picker button should exist');
  pickerBtn.props.onPress();
  await tick();

  // Picker modal should be visible
  tree = render();
  const modal = elements(tree).find(e => e.type === 'Modal' && e.props.visible === true);
  assert.ok(modal, 'Picker modal should be visible');

  // Select Zinli (id: 1)
  const zinliBtn = elements(tree).find(e => e.props.accessibilityLabel === 'Seleccionar Zinli como cuenta destino');
  assert.ok(zinliBtn, 'Zinli option should exist');
  zinliBtn.props.onPress();
  await tick();

  // Event should now show destination and be selectable
  tree = render();
  const rendered = text(tree);
  assert.match(rendered, /Destino: Zinli/);

  const checkboxes = elements(tree).filter(e => e.props.accessibilityRole === 'checkbox');
  assert.equal(checkboxes.length, 1, 'USD sale with destination should be selectable');

  // Select the event
  checkboxes[0].props.onPress();
  await tick();

  // "Revisar selección" button should be enabled
  tree = render();
  const reviewBtn = elements(tree).find(e => e.props.title === 'Revisar selección');
  assert.equal(reviewBtn.props.disabled, false, 'Review button should be enabled');
});

// GREEN: Two USD sales can have different destinations
test('GREEN: Two USD P2P sales can have different destinations', async () => {
  const harness = createHarness(['BinancePreviewMovements', 'BinanceUsdDestinationPicker']);
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/')) return { data: settings };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }] };
    if (config.url.endsWith('/sync/preview/')) return {
      data: {
        settings,
        events: [usdSale1, usdSale2],
        balances: [],
        history_complete: false,
        warnings: []
      }
    };
    return { data: {} };
  });

  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl, userId: '7' });
  render();
  harness.focus();
  await tick();

  // Refresh preview
  const refreshBtn = elements(render()).find(e => e.props.title === 'Actualizar vista previa');
  await refreshBtn.props.onPress();
  await tick();

  // Select destination for first sale (Zinli)
  let tree = render();
  let pickerBtns = elements(tree).filter(e => e.props.title === 'Seleccionar cuenta destino');
  assert.equal(pickerBtns.length, 2, 'Should have 2 destination picker buttons');
  pickerBtns[0].props.onPress();
  await tick();

  tree = render();
  let zinliBtn = elements(tree).find(e => e.props.accessibilityLabel === 'Seleccionar Zinli como cuenta destino');
  zinliBtn.props.onPress();
  await tick();

  // Select destination for second sale (PDVSA)
  tree = render();
  pickerBtns = elements(tree).filter(e => e.props.title === 'Seleccionar cuenta destino');
  assert.equal(pickerBtns.length, 1, 'Should have 1 destination picker button remaining');
  pickerBtns[0].props.onPress();
  await tick();

  tree = render();
  const pdvsaBtn = elements(tree).find(e => e.props.accessibilityLabel === 'Seleccionar PDVSA como cuenta destino');
  pdvsaBtn.props.onPress();
  await tick();

  // Both events should show their destinations
  tree = render();
  const rendered = text(tree);
  assert.match(rendered, /Destino: Zinli/);
  assert.match(rendered, /Destino: PDVSA/);

  // Both should be selectable
  const checkboxes = elements(tree).filter(e => e.props.accessibilityRole === 'checkbox');
  assert.equal(checkboxes.length, 2, 'Both USD sales should be selectable');
});

// GREEN: No default even with one account
test('GREEN: No auto-selection even with one USD account', async () => {
  const harness = createHarness(['BinancePreviewMovements']);
  const singleAccountSettings = { ...settings, usd_accounts: [{ id: 1, name: 'Zinli' }] };
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/')) return { data: singleAccountSettings };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }] };
    if (config.url.endsWith('/sync/preview/')) return {
      data: {
        settings: singleAccountSettings,
        events: [usdSale1],
        balances: [],
        history_complete: false,
        warnings: []
      }
    };
    return { data: {} };
  });

  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl, userId: '7' });
  render();
  harness.focus();
  await tick();

  // Refresh preview
  const refreshBtn = elements(render()).find(e => e.props.title === 'Actualizar vista previa');
  await refreshBtn.props.onPress();
  await tick();

  const tree = render();
  const rendered = text(tree);

  // Still shows "Selecciona cuenta destino USD" (not auto-selected)
  assert.match(rendered, /Selecciona cuenta destino USD/);

  // Not selectable
  const checkboxes = elements(tree).filter(e => e.props.accessibilityRole === 'checkbox');
  assert.equal(checkboxes.length, 0, 'USD sale should not be auto-selected');
});

// PRESERVE: Bs P2P unaffected
test('PRESERVE: Bs P2P sales unaffected by USD destination feature', async () => {
  const harness = createHarness(['BinancePreviewMovements']);
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/')) return { data: settings };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }] };
    if (config.url.endsWith('/sync/preview/')) return {
      data: {
        settings,
        events: [bsSale],
        balances: [],
        history_complete: false,
        warnings: []
      }
    };
    return { data: {} };
  });

  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl, userId: '7' });
  render();
  harness.focus();
  await tick();

  // Refresh preview
  const refreshBtn = elements(render()).find(e => e.props.title === 'Actualizar vista previa');
  await refreshBtn.props.onPress();
  await tick();

  const tree = render();
  const rendered = text(tree);

  // Bs sale is selectable immediately (no destination picker needed)
  assert.match(rendered, /Disponible para revisar como nuevo/);

  const checkboxes = elements(tree).filter(e => e.props.accessibilityRole === 'checkbox');
  assert.equal(checkboxes.length, 1, 'Bs sale should be selectable');

  // No destination picker button for Bs sale
  const pickerBtn = elements(tree).find(e => e.props.title === 'Seleccionar cuenta destino');
  assert.equal(pickerBtn, undefined, 'Bs sale should not have destination picker');
});

// PRESERVE: Confirmation body includes destination_account for USD, omits for Bs
test('PRESERVE: Confirmation body includes destination_account per event', async () => {
  const posts = [];
  const store = new Map();
  let token = 'synthetic-access-token';
  let observedKeys = 0;
  const harness = uiHarness({
    expand: ['BinancePreviewMovements', 'BinanceUsdDestinationPicker'],
    confirmation: {
      boundaries: {
        'expo-secure-store': {
          WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always',
          isAvailableAsync: async () => true,
          getItemAsync: async key => key === 'accessToken' ? token : store.get(key) ?? null,
          setItemAsync: async (key, value) => { store.set(key, value); },
        },
        'expo/fetch': { fetch: async (target, options) => {
          if (target.endsWith('/auth/me/')) return { url: target, status: 200, json: async () => ({ id: 7 }) };
          assert.ok(target.endsWith('/sync/confirm/'), `Unexpected fetch target: ${target}`);
          assert.equal(options.method, 'POST');
          assert.ok([...store.values()].some(value => value.includes(options.headers['Idempotency-Key'])), 'persist before dispatch');
          posts.push(JSON.parse(options.body));
          const body = JSON.parse(options.body);
          const receipt = {
            receipt_id: 'receipt-123',
            settings_revision: body.settings_revision,
            events: body.events.map(e => ({
              id: e.id, transaction_id: e.id === usdSale1.id ? 101 : 102
            }))
          };
          return { status: 200, url: target, json: async () => receipt };
        } },
      },
      globals: {
        crypto: { randomUUID: () => `11111111-2222-4333-8444-${String(++observedKeys).padStart(12, '5')}` }
      }
    }
  });
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/')) return { data: settings };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }] };
    if (config.url.endsWith('/sync/preview/')) return {
      data: {
        settings,
        events: [usdSale1, bsSale],
        balances: [],
        history_complete: false,
        warnings: []
      }
    };
    return { data: {} };
  });

  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl, userId: '7' });
  render();
  harness.focus();
  await tick();

  // Refresh preview
  const refreshBtn = elements(render()).find(e => e.props.title === 'Actualizar vista previa');
  await refreshBtn.props.onPress();
  await tick();

  // Select destination for USD sale
  let tree = render();
  const pickerBtn = elements(tree).find(e => e.props.title === 'Seleccionar cuenta destino');
  pickerBtn.props.onPress();
  await tick();

  tree = render();
  const zinliBtn = elements(tree).find(e => e.props.accessibilityLabel === 'Seleccionar Zinli como cuenta destino');
  zinliBtn.props.onPress();
  await tick();

  // Select both events
  tree = render();
  const checkboxes = elements(tree).filter(e => e.props.accessibilityRole === 'checkbox');
  checkboxes.forEach(cb => cb.props.onPress());
  await tick();

  // Review and confirm
  tree = render();
  const reviewBtn = elements(tree).find(e => e.props.title === 'Revisar selección');
  reviewBtn.props.onPress();
  await tick();

  tree = render();
  const confirmBtn = elements(tree).find(e => e.props.title === 'Confirmar registro');
  await confirmBtn.props.onPress();
  await tick();

  // Verify confirmation body
  assert.equal(posts.length, 1, 'Should have one confirmation post');
  const body = posts[0];
  assert.equal(body.settings_revision, settings.revision);
  assert.equal(body.events.length, 2);

  // USD sale has destination_account
  const usdEvent = body.events.find(e => e.id === usdSale1.id);
  assert.ok(usdEvent, 'USD sale should be in confirmation');
  assert.equal(usdEvent.destination_account, 1, 'USD sale should have destination_account: 1');
  assert.equal(usdEvent.fingerprint, fp1);

  // Bs sale omits destination_account
  const bsEvent = body.events.find(e => e.id === bsSale.id);
  assert.ok(bsEvent, 'Bs sale should be in confirmation');
  assert.equal(bsEvent.destination_account, undefined, 'Bs sale should omit destination_account');
  assert.equal(bsEvent.fingerprint, fp3);
});

// GREEN: Malformed usd_accounts entries are filtered
test('GREEN: Malformed usd_accounts entries are filtered', async () => {
  const harness = createHarness(['BinancePreviewMovements', 'BinanceUsdDestinationPicker']);
  const malformedSettings = {
    ...settings,
    usd_accounts: [
      { id: 1, name: 'Zinli' },
      { id: null, name: 'Invalid' }, // malformed
      { name: 'No ID' }, // malformed
      { id: 2 } // malformed (no name)
    ]
  };
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/')) return { data: malformedSettings };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }] };
    if (config.url.endsWith('/sync/preview/')) return {
      data: {
        settings: malformedSettings,
        events: [usdSale1],
        balances: [],
        history_complete: false,
        warnings: []
      }
    };
    return { data: {} };
  });

  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl, userId: '7' });
  render();
  harness.focus();
  await tick();

  // Refresh preview
  const refreshBtn = elements(render()).find(e => e.props.title === 'Actualizar vista previa');
  await refreshBtn.props.onPress();
  await tick();

  // Open picker
  let tree = render();
  const pickerBtn = elements(tree).find(e => e.props.title === 'Seleccionar cuenta destino');
  pickerBtn.props.onPress();
  await tick();

  // Only valid account should be shown
  tree = render();
  const zinliBtn = elements(tree).find(e => e.props.accessibilityLabel === 'Seleccionar Zinli como cuenta destino');
  assert.ok(zinliBtn, 'Valid account should be shown');

  const invalidBtn = elements(tree).find(e => e.props.accessibilityLabel?.includes('Invalid'));
  assert.equal(invalidBtn, undefined, 'Malformed accounts should be filtered');

  const noIdBtn = elements(tree).find(e => e.props.accessibilityLabel?.includes('No ID'));
  assert.equal(noIdBtn, undefined, 'Malformed accounts should be filtered');
});

// GREEN: Picker shows "No hay cuentas USD disponibles" when usd_accounts is empty
test('GREEN: Picker shows empty message when no USD accounts', async () => {
  const harness = createHarness(['BinancePreviewMovements', 'BinanceUsdDestinationPicker']);
  const emptySettings = { ...settings, usd_accounts: [] };
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/')) return { data: emptySettings };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }] };
    if (config.url.endsWith('/sync/preview/')) return {
      data: {
        settings: emptySettings,
        events: [usdSale1],
        balances: [],
        history_complete: false,
        warnings: []
      }
    };
    return { data: {} };
  });

  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl, userId: '7' });
  render();
  harness.focus();
  await tick();

  // Refresh preview
  const refreshBtn = elements(render()).find(e => e.props.title === 'Actualizar vista previa');
  await refreshBtn.props.onPress();
  await tick();

  // Event should show "Selecciona cuenta destino USD" but no picker button
  let tree = render();
  const rendered = text(tree);
  assert.match(rendered, /Selecciona cuenta destino USD/);

  const pickerBtn = elements(tree).find(e => e.props.title === 'Seleccionar cuenta destino');
  assert.equal(pickerBtn, undefined, 'No picker button when no USD accounts');
});
