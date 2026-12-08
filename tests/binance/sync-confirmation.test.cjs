const assert = require('node:assert/strict');
const { test } = require('node:test');
const { uiHarness, elements, text } = require('./binance-harness.cjs');

const serverUrl = 'https://offline.invalid/api';
const eventId = 'c0ffee00-1111-4444-8888-222222222222';
const uuid = '11111111-2222-4333-8444-555555555551';
const fingerprint = 'a'.repeat(64);
const body = JSON.stringify({ settings_revision: 3, events: [{ id: eventId, fingerprint }] });
const success = { receipt_id: uuid, settings_revision: 3, events: [{ id: eventId, transaction_id: 87 }] };
const settings = { default_destination_account: 84, import_from: '2026-01-01T00:00:00Z', revision: 3, ledger_currency: 'USD', source_asset: 'USDT' };
const ready = { id: eventId, fingerprint, source: 'p2p', kind: 'transfer', status: 'ready', provider_id: 'p2p-1', title: 'Cambio P2P a Banco', original_asset: 'USDT', source_amount: '10.1000', gross_amount: '10.100011', principal: '10', fee: '0.100011', fiat_amount: '950.0000', fiat_currency: 'VES', destination_account: { id: 84, name: 'Banco', currency: 'VES' }, existing_record_status: 'not_checked', reasons: ['rounded_for_ledger'] };
const pay = { ...ready, id: 'c0ffee00-1111-4444-8888-333333333333', source: 'pay', kind: 'expense', title: 'Binance Pay', source_amount: '3.1234', gross_amount: '3.12345', fiat_amount: null, destination_account: null };
const review = { ...pay, id: 'c0ffee00-1111-4444-8888-444444444444', kind: 'review', status: 'review', title: 'Tarjeta sin cobertura' };
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup({ store = new Map(), outcome, canWrite = true, canGenerate = true, expoUuid, owner = 7, userId = '7', accountId = '42', url = serverUrl } = {}) {
  const posts = [];
  let token = 'synthetic-access-token';
  let currentOwner = owner;
  let observedKeys = 0;
  const h = uiHarness({ expand: ['BinancePreviewMovements', 'MovementDetails'], confirmation: { boundaries: {
    // The service reads the native generator from globalThis.expo.uuidv4; the test
    // boundary injects it below through the harness globals, not as a module boundary.
    'expo-secure-store': {
      isAvailableAsync: async () => true,
      getItemAsync: async key => key === 'accessToken' ? token : store.get(key) ?? null,
      setItemAsync: async (key, value) => { if (!canWrite) throw Error('not durable'); store.set(key, value); },
    },
    'expo/fetch': { fetch: async (target, options) => {
      if (target.endsWith('/auth/me/')) return { url: target, status: 200, json: async () => ({ id: currentOwner }) };
      assert.equal(target, `${url}/binance/accounts/${accountId}/sync/confirm/`);
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer synthetic-access-token');
      assert.equal(options.method, 'POST');
      assert.ok([...store.values()].some(value => value.includes(options.headers['Idempotency-Key'])), 'persist before dispatch');
      posts.push({ data: options.body, key: options.headers['Idempotency-Key'] });
      const [status, payload] = outcome ? await outcome(options) : [200, success];
      return { status, url: target, json: async () => payload };
    } },
  }, globals: { crypto: canGenerate ? { randomUUID: () => `11111111-2222-4333-8444-${String(++observedKeys).padStart(12, '5')}` } : undefined,
    expo: expoUuid === undefined ? undefined : { uuidv4: () => { if (typeof expoUuid !== 'string') throw Error('Native UUID unavailable'); return expoUuid; } } } } });
  h.setBaseUrl(url);
  h.setAdapter(async config => ({ data: config.url.endsWith('/sync/settings/') ? settings : config.url.endsWith('/sync/preview/') ? { settings, events: [ready, pay, review], balances: [], warnings: [] } : [] }));
  const screen = h.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => h.render(screen, { accountId, serverUrl: url, userId });
  const button = title => elements(render()).find(e => e.props.title === title);
  const press = async title => {
    const action = button(title);
    assert.ok(action && !action.props.disabled, title);
    await action.props.onPress();
  };
  const open = async () => { render(); h.focus(); await tick(); };
  const selectRow = title => {
    const row = elements(render()).find(e => e.type === 'TouchableOpacity' && text(e).includes(title));
    assert.ok(row && !row.props.disabled);
    row.props.onPress();
  };
  const select = async () => {
    await press('Actualizar vista previa');
    selectRow(ready.title);
  };
  const confirm = async () => { await press('Revisar selección'); await press('Confirmar registro'); };
  return { h, render, button, press, open, selectRow, select, confirm, posts, store, keys: () => observedKeys,
    changeSession: () => { token = 'other-synthetic-access-token'; currentOwner = 8; } };
}

test('requires explicit selection and confirmation, shows exact posted legs, and sends no other financial fields', async () => {
  const app = setup();
  await app.open();
  assert.deepEqual(app.posts, []);
  await app.press('Actualizar vista previa');
  assert.ok(!app.button('Revisar selección') || app.button('Revisar selección').props.disabled);
  const rendered = text(app.render());
  assert.match(rendered, /Débito\s+10\.10\s+USD/);
  assert.match(rendered, /Crédito\s+950,00\s+Bs/);
  assert.match(rendered, /Gasto\s+3\.12\s+USD/);
  assert.match(rendered, /redondeo/i);
  assert.match(rendered, /cobertura.*tarjeta/i);
  assert.ok(elements(app.render()).find(e => e.type === 'TouchableOpacity' && text(e).includes(review.title)).props.disabled);
  await app.select();
  await app.press('Revisar selección');
  assert.deepEqual(app.posts, []);
  await app.press('Confirmar registro');
  assert.deepEqual(app.posts, [{ data: body, key: uuid }]);
  assert.match(text(app.render()), /Registro confirmado/);
  assert.equal(app.button('Reintentar confirmación'), undefined);
});

test('uncertain response is kept on restart and only explicit same-scope retry sends identical bytes and key', async () => {
  const first = setup({ outcome: async () => { throw Error('lost response'); } });
  await first.open(); await first.select(); await first.confirm();
  assert.deepEqual(first.posts, [{ data: body, key: uuid }]);
  for (const scope of [{ accountId: '43' }, { userId: '8', owner: 8 }, { url: 'https://offline.invalid/other-api' }]) {
    const other = setup({ ...scope, store: first.store });
    await other.open();
    assert.equal(other.button('Reintentar confirmación'), undefined);
    assert.deepEqual(other.posts, []);
  }
  const persisted = [...first.store];
  elements(first.render()).find(e => e.props.accessibilityLabel === 'Días de historial').props.onChangeText('8');
  assert.deepEqual([...first.store], persisted);
  assert.deepEqual(first.posts, [{ data: body, key: uuid }]);
  assert.ok(first.button('Reintentar confirmación'));
  const restart = setup({ store: first.store, canGenerate: false });
  await restart.open();
  assert.deepEqual(restart.posts, []);
  restart.changeSession();
  await restart.press('Reintentar confirmación');
  assert.deepEqual(restart.posts, []);
  const same = setup({ store: first.store, canGenerate: false });
  await same.open(); await same.press('Reintentar confirmación');
  assert.deepEqual(same.posts, first.posts);
  assert.equal(same.keys(), 0);
  const cleared = setup({ store: first.store });
  await cleared.open();
  assert.equal(cleared.button('Reintentar confirmación'), undefined);
});

test('blur cancels a dispatched request and an HTTP restart needs fresh scoped consent to replay it', async () => {
  const url = 'http://offline.invalid/api';
  let finish;
  let dispatched;
  const started = new Promise(resolve => { dispatched = resolve; });
  const app = setup({ url, outcome: ({ signal }) => new Promise(resolve => {
    finish = () => { assert.equal(signal.aborted, true); resolve([200, success]); };
    dispatched();
  }) });
  const permissionControl = instance => elements(instance.render()).find(e => e.props.purpose === 'movement_preview');
  const permission = { accountId: '42', serverUrl: url, purpose: 'movement_preview' };
  await app.open();
  assert.equal(app.h.calls.length, 0);
  permissionControl(app).props.onPermissionChange(permission);
  await app.open();
  await app.select();
  const attempt = app.confirm();
  await started;
  app.h.blur();
  finish();
  await attempt;
  const restart = setup({ url, store: app.store });
  await restart.open();
  assert.equal(restart.button('Reintentar confirmación').props.disabled, true);
  assert.deepEqual(restart.posts, []);
  for (const invalid of [{ ...permission, purpose: 'verification' }, { ...permission, accountId: '43' },
    { ...permission, serverUrl: 'http://else.invalid/api' }]) {
    permissionControl(restart).props.onPermissionChange(invalid);
    const retry = restart.button('Reintentar confirmación');
    assert.equal(retry.props.disabled, true);
    await retry.props.onPress();
    assert.deepEqual(restart.posts, []);
  }
  permissionControl(restart).props.onPermissionChange(permission);
  await restart.open();
  await restart.press('Reintentar confirmación');
  assert.deepEqual(restart.posts, app.posts);
});

test('native Expo without Web Crypto persists the platform UUID before sending exactly one confirmation', async () => {
  const expoUuid = '22222222-3333-4444-8555-666666666666';
  const app = setup({ canGenerate: false, expoUuid });
  await app.open();
  await app.select();
  await app.confirm();
  assert.deepEqual(app.posts.map(post => post.key), [expoUuid]);
  assert.deepEqual(JSON.parse(app.posts[0].data), { settings_revision: 3, events: [{ id: eventId, fingerprint }] });
});

test('storage or secure UUID failure does not dispatch', async () => {
  for (const failure of [{ canWrite: false }, { canGenerate: false }, { canGenerate: false, expoUuid: 'not-a-uuid' }]) {
    const app = setup(failure);
    await app.open(); await app.select(); await app.confirm();
    assert.deepEqual(app.posts, []);
    assert.equal(app.store.size, 0);
    assert.match(text(app.render()), /No se pudo/);
  }
});

test('a refresh after stale settings reconciles the preview revision and requires selection and confirmation again', async () => {
  const latest = { ...settings, revision: 4, import_from: '2026-02-01T00:00:00Z' };
  let stale = false;
  const app = setup({ outcome: async () => {
    if (!stale) { stale = true; return [409, { detail: 'stale_settings' }]; }
    return [200, { ...success, settings_revision: latest.revision }];
  } });
  app.h.setAdapter(async config => ({ data: config.url.endsWith('/sync/settings/') ? settings : config.url.endsWith('/sync/preview/') ? {
    settings: stale ? latest : settings, events: [ready, pay, review], balances: [], warnings: [],
  } : [] }));
  await app.open(); await app.select(); await app.confirm();
  assert.match(text(app.render()), /Actualiza la vista previa y confirma una nueva selección/);
  assert.equal(app.button('Reintentar confirmación'), undefined);
  await app.press('Actualizar vista previa');
  assert.equal(app.button('Revisar selección').props.disabled, true);
  assert.equal(app.posts.length, 1);
  app.selectRow(ready.title);
  assert.equal(app.button('Revisar selección').props.disabled, false);
  assert.match(text(app.render()), /Configuración v\s*4/);
  assert.equal(elements(app.render()).find(e => e.props.accessibilityLabel === 'Fecha de inicio de importación').props.accessibilityValue.text, '2026-01-31');
  await app.press('Revisar selección');
  assert.equal(app.posts.length, 1);
  await app.press('Confirmar registro');
  assert.equal(app.posts.length, 2);
  assert.deepEqual(JSON.parse(app.posts[1].data), { ...JSON.parse(body), settings_revision: latest.revision });
  assert.notEqual(app.posts[1].key, app.posts[0].key);
  assert.match(text(app.render()), /Registro confirmado/);
});

test('a duplicate transaction ID in a multi-event receipt keeps the exact intent across restart', async () => {
  const duplicate = { ...success, events: [...success.events, { id: pay.id, transaction_id: 87 }] };
  const app = setup({ outcome: async () => [200, duplicate] });
  await app.open(); await app.select(); app.selectRow(pay.title); await app.confirm();
  assert.equal(app.posts.length, 1);
  assert.deepEqual(JSON.parse(app.posts[0].data).events, [{ id: eventId, fingerprint }, { id: pay.id, fingerprint }]);
  assert.match(text(app.render()), /No se pudo verificar el resultado/);
  const restart = setup({ store: app.store, canGenerate: false, outcome: async () => [200, {
    ...duplicate, events: [{ id: pay.id, transaction_id: 88 }, ...success.events],
  }] });
  await restart.open();
  assert.deepEqual(restart.posts, []);
  await restart.press('Reintentar confirmación');
  assert.deepEqual(restart.posts, app.posts);
  assert.match(text(restart.render()), /Registro confirmado/);
  assert.equal(restart.button('Reintentar confirmación'), undefined);
});

test('accepts a nonempty opaque receipt ID and clears the resolved intent', async () => {
  const app = setup({ outcome: async () => [200, { ...success, receipt_id: 'receipt-xyz' }] });
  await app.open(); await app.select(); await app.confirm();
  assert.deepEqual(app.posts, [{ data: body, key: uuid }]);
  assert.match(text(app.render()), /Registro confirmado/);
  const restart = setup({ store: app.store });
  await restart.open();
  assert.equal(restart.button('Reintentar confirmación'), undefined);
  assert.deepEqual(restart.posts, []);
});

test('keeps intent for invalid receipts and idempotency conflicts; clears known definitive rejections only', async () => {
  for (const [status, payload, retained] of [
    [200, { ...success, events: [{ id: pay.id, transaction_id: 87 }] }, true],
    [200, { ...success, settings_revision: 2 }, true],
    [200, { ...success, receipt_id: '' }, true],
    [200, { ...success, receipt_id: '   ' }, true],
    [200, { ...success, receipt_id: 87 }, true],
    [409, { detail: 'idempotency_conflict' }, true],
    [409, { detail: 'unknown' }, true],
    [401, { detail: 'invalid_request' }, true],
    [409, { detail: 'stale_settings' }, false],
    [400, { detail: 'invalid_request' }, false],
  ]) {
    const app = setup({ outcome: async () => [status, payload] });
    await app.open(); await app.select(); await app.confirm();
    assert.equal(app.posts.length, 1);
    const restarted = setup({ store: app.store });
    await restarted.open();
    assert.equal(Boolean(restarted.button('Reintentar confirmación')), retained);
    assert.deepEqual(restarted.posts, []);
  }
});
