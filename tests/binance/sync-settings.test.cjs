const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');

test('settings save carries only the destination and an explicit ISO boundary or start-now choice', async () => {
  const calls = [];
  const load = loader({
    '@/api/apiClient': { __esModule: true, default: { defaults: { baseURL: 'https://offline.invalid/api' }, request: async config => { calls.push(config); return { data: {} }; } } },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: { CONNECTION: id => `/binance/accounts/${id}/connection/`, VERIFY: id => `/binance/accounts/${id}/connection/verify/`, SYNC_SETTINGS: id => `/binance/accounts/${id}/sync/settings/`, SYNC_PREVIEW: id => `/binance/accounts/${id}/sync/preview/` } } },
  });
  const { binanceService } = load('services/binanceService.ts');
  await binanceService.saveSyncSettings(42, { default_destination_account: 9, import_from: '2026-01-31T12:00:00-04:00' });
  assert.deepEqual(calls[0].data, { default_destination_account: 9, import_from: '2026-01-31T12:00:00-04:00' });
});

test('only a verified connection exposes the movement preview entry', async () => {
  const harness = uiHarness();
  harness.setAdapter(async () => ({ data: { state: 'verified', public_key: 'public-only', key_type: 'Ed25519', last_checked_at: null } }));
  const Linking = harness.load('app/accounts/binance/[id].tsx').default;
  harness.render(Linking);
  harness.focus();
  await new Promise(resolve => setImmediate(resolve));
  const tree = harness.render(Linking);
  const previewEntry = elements(tree).find(element => element.props.title === 'Ver movimientos de Binance');
  assert.ok(previewEntry);
  previewEntry.props.onPress();
  assert.ok(harness.calls.some(call => call.push === '/accounts/binance/sync/42'));
});

test('blur cancels settings save, releases busy controls, and next focus reloads saved start-now boundary', async () => {
  const harness = uiHarness();
  const initial = { default_destination_account: null, import_from: null, revision: 0, ledger_currency: 'USD', source_asset: 'USDT' };
  let canonical = initial;
  let finishSave;
  let saveSignal;
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/') && String(config.method).toLowerCase() === 'patch') {
      saveSignal = config.signal;
      canonical = { ...initial, revision: 1, import_from: '2026-12-06T02:34:56+00:00' };
      return new Promise(resolve => { finishSave = () => resolve({ data: canonical }); });
    }
    if (config.url.endsWith('/sync/settings/')) return { data: canonical };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }, { id: 84, name: 'Banco VES', currency_detail: { code: 'VES' } }] };
    return { data: {} };
  });
  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const props = { accountId: '42', serverUrl: 'https://offline.invalid/api' };
  const render = () => harness.render(Screen, props);
  render(); harness.focus();
  await new Promise(resolve => setImmediate(resolve));
  let tree = render();
  assert.match(text(tree), /Banco VES/);
  const startNow = elements(tree).find(element => element.type === 'TouchableOpacity' && text(element).includes('Comenzar desde ahora'));
  assert.ok(startNow);
  startNow.props.onPress();
  tree = render();
  const save = elements(tree).find(element => element.props.title === 'Guardar valores predeterminados');
  assert.equal(dateControl(tree).props.disabled, true);
  const pending = save.props.onPress();
  assert.deepEqual(patchBodies(harness), [{ default_destination_account: null, start_now: true }]);
  assert.equal(elements(render()).find(element => element.props.title === 'Guardar valores predeterminados').props.loading, true);
  harness.blur();
  assert.equal(saveSignal.aborted, true);
  tree = render();
  assert.equal(elements(tree).find(element => element.props.title === 'Guardar valores predeterminados').props.loading, false);
  assert.equal(elements(tree).find(element => element.props.title === 'Actualizar vista previa').props.disabled, false);
  finishSave();
  await pending;
  render(); harness.focus();
  await new Promise(resolve => setImmediate(resolve));
  tree = render();
  assert.equal(displayedDay(tree), '2026-12-05');
  assert.equal(dateControl(tree).props.disabled, false);
});

const dateControl = tree => elements(tree).find(element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel === 'Fecha de inicio de importación');
const displayedDay = tree => text(elements(dateControl(tree)).find(element => element.type === 'Typography'));
const picker = tree => elements(tree).find(element => element.type === 'DatePickerBottomSheet').props;
const button = (tree, title) => elements(tree).find(element => element.props.title === title).props;
const patchBodies = harness => harness.calls.filter(call => call.method === 'patch').map(call => JSON.parse(JSON.stringify(call.data)));
const settle = () => new Promise(resolve => setImmediate(resolve));

async function settingsScreen(importFrom) {
  const harness = uiHarness();
  let saved = { default_destination_account: null, import_from: importFrom, revision: 1, ledger_currency: 'USD', source_asset: 'USDT' };
  harness.setAdapter(async config => {
    if (config.method === 'patch') saved = { ...saved, ...config.data };
    if (config.url.endsWith('/sync/settings/')) return { data: saved };
    if (config.url === '/finance/accounts/') return { data: [
      { id: 42, name: 'Binance', currency_detail: { code: 'USD' } },
      { id: 84, name: 'Banco VES', currency_detail: { code: 'VES' } },
    ] };
    return { data: { settings: saved, warnings: [], balances: [], events: [] } };
  });
  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl: 'https://offline.invalid/api' });
  render(); harness.focus(); await settle();
  return { harness, render };
}

test('manual calendar selection preserves the local calendar day and saves its Caracas start', async () => {
  const { harness, render } = await settingsScreen(null);
  assert.ok(dateControl(render()), 'manual cutoff must open a date-only calendar');
  assert.equal(picker(render()).isVisible, false);
  assert.deepEqual(elements(render()).filter(element => element.type === 'TextInput').map(element => element.props.accessibilityLabel), ['Días de historial']);
  for (const [year, month, day, expected] of [
    [2026, 0, 31, '2026-01-31T04:00:00.000Z'],
    [2016, 4, 1, '2016-05-01T04:30:00.000Z'],
  ]) {
    dateControl(render()).props.onPress();
    const calendar = picker(render());
    assert.equal(calendar.isVisible, true);
    calendar.onSelectDate(new Date(year, month, day, 23, 45));
    calendar.onClose();
    assert.equal(picker(render()).isVisible, false);
    assert.equal(displayedDay(render()), expected.slice(0, 10));
    await button(render(), 'Guardar valores predeterminados').onPress();
    assert.deepEqual(patchBodies(harness).at(-1), { default_destination_account: null, import_from: expected });
  }
});

test('saved cutoffs use Caracas dates without rewriting untouched instants on refresh or destination changes', async () => {
  const original = '2026-02-01T03:59:59.123+00:00';
  const { harness, render } = await settingsScreen(original);
  assert.ok(dateControl(render()), 'saved cutoff must be displayed by the date-only control');
  assert.equal(displayedDay(render()), '2026-01-31');
  dateControl(render()).props.onPress();
  const calendar = picker(render());
  assert.deepEqual([calendar.value.getFullYear(), calendar.value.getMonth(), calendar.value.getDate()], [2026, 0, 31]);
  calendar.onClose();
  assert.equal(picker(render()).isVisible, false);
  assert.deepEqual(patchBodies(harness), []);
  await button(render(), 'Actualizar vista previa').onPress();
  assert.equal(displayedDay(render()), '2026-01-31');
  assert.deepEqual(patchBodies(harness), []);
  const destination = elements(render()).find(element => element.type === 'TouchableOpacity' && text(element).includes('Banco VES'));
  assert.equal(destination.props.disabled, false);
  destination.props.onPress();
  await button(render(), 'Guardar valores predeterminados').onPress();
  assert.deepEqual(patchBodies(harness), [{ default_destination_account: 84, import_from: original }]);
});

test('a late settings load does not overwrite a newer calendar draft', async () => {
  const { harness, render } = await settingsScreen(null);
  let finishLoad;
  harness.setAdapter(async config => config.url.endsWith('/sync/settings/')
    ? new Promise(resolve => { finishLoad = () => resolve({ data: { default_destination_account: null, import_from: '2026-12-06T12:34:56+00:00', revision: 2, ledger_currency: 'USD', source_asset: 'USDT' } }); })
    : { data: [] });
  harness.focus();
  assert.ok(dateControl(render()), 'calendar draft must be editable');
  dateControl(render()).props.onPress();
  picker(render()).onSelectDate(new Date(2027, 1, 3));
  picker(render()).onClose();
  finishLoad(); await settle();
  assert.equal(displayedDay(render()), '2027-02-03');
});

test('a late save response does not overwrite a newer local date draft', async () => {
  const { harness, render } = await settingsScreen(null);
  let finishSave;
  harness.setAdapter(async () => new Promise(resolve => {
    finishSave = () => resolve({ data: { default_destination_account: null, import_from: null, revision: 2, ledger_currency: 'USD', source_asset: 'USDT' } });
  }));
  dateControl(render()).props.onPress();
  const tree = render();
  const calendar = picker(tree);
  const save = button(tree, 'Guardar valores predeterminados').onPress();
  // Model an already-dispatched calendar event arriving before the busy render.
  calendar.onSelectDate(new Date(2027, 1, 3));
  calendar.onClose();
  finishSave(); await save;
  assert.deepEqual(patchBodies(harness), [{ default_destination_account: null, import_from: null }]);
  assert.equal(displayedDay(render()), '2027-02-03');
});
