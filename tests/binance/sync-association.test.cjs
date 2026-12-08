const assert = require('node:assert/strict');
const { test } = require('node:test');
const { uiHarness, elements, text } = require('./binance-harness.cjs');

const serverUrl = 'https://offline.invalid/api';
const id = 'c0ffee00-1111-4444-8888-222222222222';
const fingerprint = 'a'.repeat(64);
const candidate = { transaction_id: 87, fingerprint: 'b'.repeat(64), title: 'Transferencia manual', type: 'TR',
  occurred_at: '2026-01-03T13:00:00Z', source_account: { id: 42, name: 'Binance', currency: 'USD' },
  destination_account: { id: 90, name: 'Banco histórico', currency: 'VES' }, source_amount: '10.1000', destination_amount: '950.0000', reasons: ['same_amount'] };
const settings = { default_destination_account: 84, import_from: '2026-01-01T00:00:00Z', revision: 3, ledger_currency: 'USD', source_asset: 'USDT' };
const ready = { id, fingerprint, source: 'p2p', kind: 'transfer', status: 'ready', title: 'Venta P2P', original_asset: 'USDT',
  timestamp: '2026-01-03T12:00:00Z', source_amount: '10.1000', fiat_amount: '950.0000', fiat_currency: 'VES',
  destination_account: { id: 84, name: 'Banco actual', currency: 'VES' }, existing_record_status: 'not_checked', reasons: [] };
const prefix = `${serverUrl}/binance/accounts/42/sync/events/${id}`;
const tick = () => new Promise(resolve => setImmediate(resolve));
const link = 'Vincular al registro existente';

async function setup({ candidates = [candidate], event = ready, outcome, candidateFingerprint, range } = {}) {
  const requests = [];
  let current = event;
  let rows = candidates;
  let owner = 7;
  const h = uiHarness({ expand: ['BinanceExistingRecordReview', 'BinancePreviewMovements', 'MovementDetails'], confirmation: { boundaries: {
    'expo-secure-store': { isAvailableAsync: async () => true, getItemAsync: async key => key === 'accessToken' ? 'synthetic-token' : null },
    'expo/fetch': { fetch: async (target, options) => {
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer synthetic-token');
      if (target === `${serverUrl}/auth/me/`) return { url: target, status: 200, json: async () => ({ id: owner }) };
      requests.push({ target, method: options.method ?? 'GET', body: options.body });
      if (target === `${serverUrl}/binance/accounts/42/sync/preview/`) {
        assert.equal(options.body, JSON.stringify(range ?? { days: 7 }));
        return { url: target, status: 200, json: async () => ({ settings, events: [current], warnings: [], balances: [] }) };
      }
      if (target === `${prefix}/candidates/`) return { url: target, status: 200,
        json: async () => ({ event_id: id, fingerprint: candidateFingerprint ?? current.fingerprint, candidates: rows }) };
      assert.equal(target, `${prefix}/association/`);
      assert.equal(options.method, 'POST');
      const [status, payload] = outcome ? await outcome(options) : [200, { event_id: id, transaction_id: 87, status: 'linked' }];
      return { url: target, status, json: async () => payload };
    } },
  } } });
  h.setAdapter(async ({ url }) => ({ data: url.endsWith('/sync/settings/') ? settings : url.endsWith('/sync/preview/') ?
    { settings, events: [current], warnings: [], balances: [] } : [] }));
  const screen = h.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => h.render(screen, { accountId: '42', serverUrl, userId: '7' });
  const button = title => elements(render()).find(e => e.props.title === title);
  const press = async title => {
    const action = button(title);
    assert.ok(action && !action.props.disabled, title);
    await action.props.onPress();
  };
  const choose = () => {
    const radio = elements(render()).find(e => e.props.accessibilityRole === 'radio');
    assert.equal(radio?.props.accessibilityState.checked, false);
    radio.props.onPress();
  };
  render(); h.focus(); await tick();
  const pick = (label, day) => {
    const control = elements(render()).find(e => e.props.accessibilityLabel === label);
    assert.ok(control && !control.props.disabled, label);
    control.props.onPress();
    const calendar = elements(render()).find(e => e.type === 'DatePickerBottomSheet').props;
    calendar.onSelectDate(new Date(2025, 11, day, 23));
    calendar.onClose();
  };
  if (range) { pick('Desde', 1); pick('Hasta', 2); }
  await press('Actualizar vista previa');
  return { h, render, pick, button, press, choose, requests, posts: () => requests.filter(r => r.target === `${prefix}/association/`),
    update: (next, records) => { current = next; rows = records; }, changeOwner: next => { owner = next; } };
}

test('review compares actual legs and never writes until one record is selected and explicitly linked', async () => {
  const app = await setup();
  assert.deepEqual(app.requests, []);
  await app.press('Revisar');
  assert.deepEqual(app.requests, [{ target: `${prefix}/candidates/`, method: 'GET', body: undefined }]);
  assert.match(text(app.render()), /Transferencia.*2026.*10\.10\s+USD.*950,00\s+Bs.*Transferencia manual.*Banco histórico/s);
  assert.match(text(app.render()), /importe/i);
  assert.equal(app.button(link).props.disabled, true);
  app.choose();
  assert.deepEqual(app.posts(), []);
  const submit = app.button(link).props.onPress;
  await Promise.all([submit(), submit()]);
  assert.deepEqual(app.posts(), [{ target: `${prefix}/association/`, method: 'POST',
    body: JSON.stringify({ fingerprint, transaction_id: 87, transaction_fingerprint: candidate.fingerprint }) }]);
  assert.match(text(app.render()), /Vinculado/);
  assert.equal(app.button('Revisar'), undefined);
  assert.equal(app.button('Revisar selección').props.disabled, true);
  assert.ok(elements(app.render()).find(e => e.type === 'TouchableOpacity' && text(e).includes(ready.title)).props.disabled);
  assert.ok(!app.h.calls.some(call => call.url?.endsWith('/sync/confirm/')));
});

test('empty or unsupported review cannot link or enable new posting', async () => {
  for (const event of [ready, { ...ready, source: 'pay', kind: 'review', status: 'review', title: null }]) {
    const candidates = [];
    const app = await setup({ event, candidates });
    await app.press('Revisar');
    assert.match(text(app.render()), /No hay registros compatibles/);
    assert.deepEqual(app.requests, [{ target: `${prefix}/candidates/`, method: 'GET', body: undefined }]);
    assert.equal(app.button(link).props.disabled, true);
    await app.press('Cerrar revisión');
    assert.equal(app.button('Revisar selección').props.disabled, true);
    assert.deepEqual(app.posts(), []);
  }
});

test('conflict refreshes the movement and candidates, but does not restore the selected record', async () => {
  let app;
  const fresh = 'c'.repeat(64);
  app = await setup({ outcome: async () => {
    app.update({ ...ready, fingerprint: fresh }, [{ ...candidate, fingerprint: 'd'.repeat(64) }]);
    return [409, { detail: 'stale_preview' }];
  } });
  await app.press('Revisar'); app.choose(); await app.press(link);
  assert.equal(app.posts().length, 1);
  assert.equal(app.requests.filter(r => r.method === 'GET').length, 2);
  assert.match(text(app.render()), /vuelve a elegir/i);
  assert.equal(app.button(link).props.disabled, true);
  app.choose();
});

test('stale candidate read or mismatched success cannot link; changed owner cannot dispatch', async () => {
  const stale = await setup({ candidateFingerprint: 'e'.repeat(64) });
  await stale.press('Revisar');
  assert.equal(stale.button(link).props.disabled, true);
  assert.deepEqual(stale.posts(), []);
  const mismatch = await setup({ outcome: async () => [200, { event_id: id, transaction_id: 91, status: 'linked' }] });
  await mismatch.press('Revisar'); mismatch.choose(); await mismatch.press(link);
  assert.doesNotMatch(text(mismatch.render()), /Vinculado/);
  const changed = await setup();
  await changed.press('Revisar'); changed.choose(); changed.changeOwner(8); await changed.press(link);
  assert.deepEqual(changed.posts(), []);
  assert.doesNotMatch(text(changed.render()), /Vinculado/);
});

test('pre-cutoff expense can be reviewed and a server-linked row cannot be selected', async () => {
  const expense = { ...ready, kind: 'expense', source: 'pay', status: 'history', history_only: true, fiat_amount: null, destination_account: null };
  const record = { ...candidate, type: 'EX', destination_account: null, destination_amount: null, reasons: ['unrecognized_code'] };
  const app = await setup({ event: expense, candidates: [record] });
  assert.equal(app.button('Revisar selección').props.disabled, true);
  await app.press('Revisar');
  assert.match(text(app.render()), /Gasto.*Coincide el importe de salida/s);
  assert.doesNotMatch(text(app.render()), /unrecognized_code/);
  app.choose(); await app.press(link);
  assert.equal(app.posts().length, 1);
  const consumed = await setup({ event: { ...ready, status: 'consumed', existing_record_status: 'linked' } });
  assert.match(text(consumed.render()), /Vinculado/);
  assert.equal(consumed.button('Revisar'), undefined);
  assert.equal(consumed.button('Revisar selección').props.disabled, true);
  assert.deepEqual(consumed.requests, []);
});

const historicalP2P = { ...ready, timestamp: '2025-12-01T12:00:00Z', kind: 'review', status: 'history', history_only: true,
  title: null, destination_account: null, source_amount: '10.0000', principal: '10', gross_amount: '10.10000000', fee: '0.1',
  reasons: ['before_import_boundary'] };
const historicalPay = { ...historicalP2P, source: 'pay', source_amount: '3.1234', principal: '3.1234', gross_amount: null,
  fiat_amount: null, fiat_currency: null, fee: '0' };
const legacyMatch = { ...historicalP2P, status: 'review', history_only: false, timestamp: ready.timestamp,
  reasons: ['possible_legacy_duplicate'], existing_record_status: 'possible_legacy_duplicate' };
const wireTransfer = { ...candidate, reasons: ['within_24_hours', 'source_amount_matches', 'destination_amount_matches'] };
const wireExpense = { ...wireTransfer, title: 'Pago manual', type: 'EX', source_amount: '3.1234', destination_amount: null,
  destination_account: null, reasons: ['within_24_hours', 'source_amount_matches'] };

for (const [name, event, record, comparison] of [
  ['pre-cutoff P2P', historicalP2P, { ...wireTransfer, occurred_at: '2025-12-01T13:00:00Z' }, /Transferencia.*Débito total de Binance:\s*10\.10\s+USDT.*Principal:\s*10\.00\s+USDT.*Entrada reportada:\s*950,00\s+Bs.*Banco histórico/s],
  ['pre-cutoff Pay', historicalPay, { ...wireExpense, occurred_at: '2025-12-01T13:00:00Z' }, /Gasto.*Binance Pay.*Salida de Binance:\s*3\.12\s+USDT.*Pago manual/s],
  ['possible current legacy duplicate', legacyMatch, wireTransfer, /Transferencia.*Débito total de Binance:\s*10\.10\s+USDT.*Banco histórico/s],
]) {
  test(`${name}: backend-projected review finds candidates without enabling new posting`, async () => {
    const app = await setup({ event, candidates: [record] });
    assert.equal(app.button('Revisar selección').props.disabled, true);
    await app.press('Revisar');
    assert.deepEqual(app.requests, [{ target: `${prefix}/candidates/`, method: 'GET', body: undefined }]);
    const sheet = elements(app.render()).find(e => e.type === 'BaseBottomSheet');
    assert.match(text(sheet), comparison);
    assert.doesNotMatch(text(sheet), /Débito total de Binance:\s*10\.00\s+USDT/);
    assert.equal(app.button(link).props.disabled, true);
    app.choose();
    assert.deepEqual(app.posts(), []);
    await app.press(link);
    assert.deepEqual(app.posts(), [{ target: `${prefix}/association/`, method: 'POST',
      body: JSON.stringify({ fingerprint, transaction_id: 87, transaction_fingerprint: record.fingerprint }) }]);
    assert.match(text(app.render()), /Vinculado/);
    assert.equal(app.button('Revisar selección').props.disabled, true);
  });
}

test('nullable backend title is shown as Sin título and keeps the original association IDs', async () => {
  const app = await setup({ candidates: [{ ...wireTransfer, title: null }] });
  await app.press('Revisar');
  assert.match(text(app.render()), /Sin título/);
  assert.equal(app.button(link).props.disabled, true);
  app.choose(); await app.press(link);
  assert.deepEqual(app.posts(), [{ target: `${prefix}/association/`, method: 'POST',
    body: JSON.stringify({ fingerprint, transaction_id: 87, transaction_fingerprint: wireTransfer.fingerprint }) }]);
});

test('exact backend reason codes explain date, gross and principal matches without exposing unknown codes', async () => {
  const event = { ...ready, gross_amount: '10.1000', principal: '10', fee: '0.1' };
  const app = await setup({ event, candidates: [{ ...wireTransfer, reasons: [...wireTransfer.reasons, 'unknown_backend_code'] },
    { ...wireTransfer, transaction_id: 88, source_amount: '10.0000', reasons: ['within_24_hours', 'source_principal_matches', 'destination_amount_matches'] }] });
  await app.press('Revisar');
  const [gross, principal] = elements(app.render()).filter(e => e.props.accessibilityRole === 'radio').map(text);
  assert.match(gross, /24 horas.*Coincide el importe de salida.*Coincide el importe de entrada/s);
  assert.doesNotMatch(gross, /unknown_backend_code/);
  assert.match(principal, /Coincide el principal.*no incluye la comisión.*Coincide el importe de entrada/s);
  assert.doesNotMatch(principal, /Verifica el importe de salida|no coincide/i);
  assert.deepEqual(app.posts(), []);
});

test('closing during association ignores a late success and never retries automatically', async () => {
  let finish;
  const app = await setup({ outcome: () => new Promise(resolve => { finish = resolve; }) });
  await app.press('Revisar'); app.choose();
  const result = app.press(link);
  await tick();
  assert.equal(app.posts().length, 1);
  await app.press('Cerrar revisión');
  finish([200, { event_id: id, transaction_id: 87, status: 'linked' }]);
  await result;
  assert.equal(app.button(link), undefined);
  assert.doesNotMatch(text(app.render()), /Vinculado/);
  assert.equal(app.button('Revisar selección').props.disabled, true);
  assert.equal(app.posts().length, 1);
});

test('historical range conflict refresh stays pinned to the displayed range and requires a fresh choice', async () => {
  const range = { date_from: '2025-12-01', date_to: '2025-12-02' };
  const event = { ...ready, timestamp: '2025-12-01T14:00:00Z', status: 'history', history_only: true };
  const app = await setup({ event, range, outcome: async () => [409, null] });
  assert.equal(app.button('Revisar selección').props.disabled, true);
  await app.press('Revisar'); app.choose(); await app.press(link);
  assert.deepEqual(app.requests.filter(r => r.target.endsWith('/preview/')).map(r => r.body), [JSON.stringify(range)]);
  assert.match(text(app.render()), /vuelve a elegir/);
  assert.equal(app.button(link).props.disabled, true);
  app.pick('Hasta', 3);
  assert.equal(app.button(link), undefined);
  assert.equal(app.button('Revisar selección'), undefined);
  assert.equal(app.posts().length, 1);
});

test('editing history while association waits aborts the request and ignores late success', async () => {
  let signal, finish, dispatched;
  const started = new Promise(resolve => { dispatched = resolve; });
  const app = await setup({ outcome: options => new Promise(resolve => {
    signal = options.signal;
    finish = () => resolve([200, { event_id: id, transaction_id: 87, status: 'linked' }]);
    dispatched();
  }) });
  await app.press('Revisar'); app.choose();
  const linkRequest = app.press(link);
  await started;
  app.pick('Desde', 1);
  assert.equal(signal.aborted, true);
  assert.equal(app.button(link), undefined);
  finish(); await linkRequest;
  assert.equal(app.posts().length, 1);
  assert.doesNotMatch(text(app.render()), /Vinculado/);
  assert.equal(app.button('Revisar selección'), undefined);
});

test('both preview transports reject malformed filter shapes before any dispatch', async () => {
  const app = await setup();
  const service = app.h.load('services/binanceService.ts').binanceService;
  const scope = { accountId: '42', serverUrl, userId: '7' };
  const initial = app.h.calls.length;
  const valid = { date_from: '2026-01-01', date_to: '2026-01-30' };
  for (const invalid of [{ ...valid, days: 7 }, { ...valid, date_to: '2026-01-31' }, { ...valid, date_from: '2026-02-29' }, { date_to: '2026-01-01' }, 31]) {
    const normal = await service.previewMovements('42', invalid).catch(error => error);
    const pinned = await service.refreshAssociationPreview(scope, invalid, null, new AbortController().signal).catch(error => error);
    assert.equal(normal.status, 400);
    assert.equal(pinned.status, 400);
    assert.equal(pinned.message, normal.message);
  }
  assert.equal(app.h.calls.length, initial);
  assert.deepEqual(app.requests, []);
});
