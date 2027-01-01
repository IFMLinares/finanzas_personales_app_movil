const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');

function service(response = { data: { settings: {}, events: [], balances: [], history_complete: false, warnings: [] } }) {
  const calls = [];
  const client = {
    defaults: { baseURL: 'https://offline.invalid/api' },
    request: async config => { calls.push(config); return response; },
  };
  const load = loader({
    '@/api/apiClient': { __esModule: true, default: client },
    '@/api/apiBaseUrl': { API_BASE_URL: 'https://offline.invalid/api' },
    '@/constants/Endpoints': { ENDPOINTS: { BINANCE: {
      CONNECTION: id => `/binance/accounts/${id}/connection/`,
      VERIFY: id => `/binance/accounts/${id}/connection/verify/`,
      SYNC_SETTINGS: id => `/binance/accounts/${id}/sync/settings/`,
      SYNC_PREVIEW: id => `/binance/accounts/${id}/sync/preview/`,
    }, FINANCE: { ACCOUNTS: '/finance/accounts/' } } },
  });
  return { calls, client, service: load('services/binanceService.ts').binanceService };
}

test('preview calls only the explicit bounded preview endpoint and never a ledger endpoint', async () => {
  const { calls, service: binance } = service();
  await binance.previewMovements('42', 7);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, '/binance/accounts/42/sync/preview/');
  assert.equal(calls[0].data.days, 7);
  assert.equal(calls.some(call => /transactions|finance\/accounts/.test(call.url)), false);
});

test('preview rejects invalid day windows before making a request', async () => {
  const { calls, service: binance } = service();
  for (const days of [0, 31, 1.5, '7', true]) await assert.rejects(() => binance.previewMovements(42, days));
  assert.equal(calls.length, 0);
});

test('HTTP preview permission is purpose-scoped and safe errors discard provider detail', async () => {
  const { calls, client, service: binance } = service();
  client.defaults.baseURL = 'http://offline.invalid/api';
  const permission = { accountId: '42', serverUrl: 'http://offline.invalid/api', purpose: 'movement_preview' };
  await binance.getSyncSettings(42, permission);
  await binance.getPreviewAccounts(42, permission);
  await binance.saveSyncSettings(42, { import_from: '2026-01-31T12:00:00-04:00' }, permission);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[1].url, '/finance/accounts/');
  assert.equal(calls[2].method, 'PATCH');
  for (const invalid of [null, { accountId: '42', serverUrl: permission.serverUrl },
    { ...permission, accountId: '43' }, { ...permission, serverUrl: 'http://else.invalid/api' },
    { ...permission, purpose: 'verification' }]) {
    for (const operation of [
      () => binance.getSyncSettings(42, invalid),
      () => binance.getPreviewAccounts(42, invalid),
      () => binance.saveSyncSettings(42, { start_now: true }, invalid),
      () => binance.previewMovements(42, 7, invalid),
    ]) await assert.rejects(operation, error => error.status === 400);
  }
  assert.equal(calls.length, 3);
});

test('preview failure never surfaces raw server payload', async () => {
  const secretDetail = 'private-provider-response-and-key';
  const { service: binance } = service(Promise.reject(Object.assign(new Error('failure'), {
    response: { status: 502, data: { detail: secretDetail, api_key: secretDetail } },
  })));
  await assert.rejects(() => binance.previewMovements(42, 7), error => {
    assert.doesNotMatch(error.message, /private-provider/);
    assert.doesNotMatch(JSON.stringify(error), /private-provider/);
    return true;
  });
});

test('preview screen uses manual refresh, keeps review rows unselectable, and exposes no posting action', async () => {
  const harness = uiHarness({ expand: ['BinancePreviewMovements'] });
  harness.setAdapter(async config => {
    if (config.url.endsWith('/sync/settings/')) return { data: { default_destination_account: null, import_from: null, revision: 0, ledger_currency: 'USD', source_asset: 'USDT' } };
    if (config.url === '/finance/accounts/') return { data: [{ id: 42, name: 'Binance', currency_detail: { code: 'USD' } }, { id: 84, name: 'Banco', currency_detail: { code: 'VES' } }] };
    if (config.url.endsWith('/sync/preview/')) return { data: {
      settings: { default_destination_account: 84, import_from: null, revision: 0, ledger_currency: 'USD', source_asset: 'USDT' },
      events: [
        { id: 'opaque-ready', provider_id: 'p2p-1', source: 'p2p', kind: 'transfer', status: 'ready', selected: false, original_asset: 'USDT', source_amount: '10', gross_amount: '10.1', reported_fee: '0.1', principal: '10', fee: '0.1', fiat_currency: 'VES', fiat_amount: '950', effective_rate: '95', advertised_rate: '95', timestamp: '2026-01-01T00:00:00+00:00', title: 'Cambio P2P a Banco', destination_account: { id: 84, name: 'Banco', currency: 'VES' }, reasons: [], history_only: false, fingerprint: 'fp1', existing_record_status: 'not_checked' },
        { id: 'opaque-review', provider_id: 'pay-2', source: 'pay', kind: 'review', status: 'review', selected: false, original_asset: 'USDT', source_amount: '-1', gross_amount: null, reported_fee: null, principal: null, fee: null, fiat_currency: null, fiat_amount: null, effective_rate: null, advertised_rate: null, timestamp: null, title: null, destination_account: null, reasons: ['unsupported_or_unverified_movement'], history_only: false, fingerprint: 'fp2', existing_record_status: 'not_checked' },
      ], balances: [], history_complete: false, warnings: ['Cobertura incompleta'],
    } };
    return { data: {} };
  });
  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  harness.render(Screen, { accountId: '42', serverUrl: 'https://offline.invalid/api' });
  harness.focus();
  await new Promise(resolve => setImmediate(resolve));
  let tree = harness.render(Screen, { accountId: '42', serverUrl: 'https://offline.invalid/api' });
  const refresh = elements(tree).find(element => element.props.title === 'Actualizar vista previa');
  assert.ok(refresh, `the preview is refreshed only by an explicit button: ${text(tree)}; calls=${JSON.stringify(harness.calls)}`);
  await refresh.props.onPress();
  tree = harness.render(Screen, { accountId: '42', serverUrl: 'https://offline.invalid/api' });
  const rendered = text(tree);
  assert.match(rendered, /Cambio P2P a Banco/);
  assert.match(rendered, /Requiere revisión/);
  assert.match(rendered, /Cobertura incompleta/);
  assert.match(rendered, /Banco\s+·\s+VES/);
  assert.doesNotMatch(rendered, /Confirmar|Publicar movimiento/);
  const review = elements(tree).find(element => element.type === 'TouchableOpacity' && element.props.disabled === true);
  assert.ok(review, 'review items are not selectable');
  assert.equal(harness.calls.some(call => call.url?.includes('/transactions/')), false);
});
const filters = tree => {
  const all = elements(tree);
  return {
    control: label => all.find(element => element.props.accessibilityLabel === label)?.props,
    button: title => all.find(element => element.props.title === title)?.props,
    calendar: all.find(element => element.type === 'DatePickerBottomSheet').props,
  };
};
const settle = () => new Promise(resolve => setImmediate(resolve));

async function rangeScreen(preview = async () => ({ data: { warnings: [], balances: [], events: [] } })) {
  const harness = uiHarness({
    expand: ['BinancePreviewMovements', 'MovementDetails', 'BinanceCurrentBalances'],
    confirmation: { boundaries: { 'expo-secure-store': { isAvailableAsync: async () => true, getItemAsync: async () => null } } },
  });
  const saved = { default_destination_account: 84, import_from: '2026-03-16T03:59:59Z', revision: 1, ledger_currency: 'USD' };
  harness.setAdapter(async config => {
    if (config.method === 'POST' && config.url.endsWith('/sync/preview/')) {
      const { data } = await preview(config);
      return { data: { settings: saved, ...data } };
    }
    if (config.method === 'GET') return { data: config.url.endsWith('/settings/') ? saved : [] };
    assert.fail('Unexpected write: ' + config.method + ' ' + config.url);
  });
  const Screen = harness.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent;
  const render = () => harness.render(Screen, { accountId: '42', serverUrl: 'https://offline.invalid/api', userId: '7' });
  render(); harness.focus(); await settle();
  const pick = (label, y, m, d) => {
    const control = filters(render()).control(label);
    assert.ok(control, 'missing calendar control: ' + label);
    assert.equal(control.disabled, false);
    control.onPress();
    const calendar = filters(render()).calendar;
    assert.equal(calendar.isVisible, true);
    assert.equal(calendar.title, label);
    calendar.onSelectDate(new Date(y, m - 1, d, 23, 45));
    calendar.onClose();
  };
  return {
    harness, render, pick,
    refresh: () => filters(render()).button('Actualizar vista previa').onPress(),
    writes: () => harness.calls.filter(call => call.method !== 'get')
      .map(({ method, url, baseURL, data }) => JSON.parse(JSON.stringify({ method, url, baseURL, data }))),
  };
}

test('T1 reason codes render their own Spanish explanations without exposing codes or implying a direction', async () => {
  const cases = [
    ['unsupported_or_unverified_movement', 'No se pudo verificar el tipo de movimiento.'],
    ['missing_provider_timestamp', 'Binance no informó la fecha del movimiento.'],
    ['unsupported_ledger_currency', 'La moneda de la cuenta en la app no es compatible.'],
    ['amount_rounds_to_zero_at_ledger_precision', 'El importe se redondea a cero con la precisión de la app.'],
    ['missing_default_destination', 'No hay una cuenta destino predeterminada.'],
    ['destination_fiat_currency_mismatch', 'La moneda de la cuenta destino no coincide con la moneda del pago.'],
    ['conflicting_duplicate_provider_id', 'Binance devolvió datos distintos para un mismo identificador.'],
    ['before_import_boundary', 'El movimiento es anterior al límite de importación.'],
    ['overlaps_p2p_order', 'El movimiento hace referencia a una orden P2P de la vista previa.'],
    ['financial_details_changed_since_first_seen', 'Los datos financieros difieren de los vistos antes en Binance.'],
  ];
  let reasons;
  const { render, refresh } = await rangeScreen(async () => ({ data: {
    warnings: [], balances: [], events: [{ id: 'review', source: 'p2p', kind: 'review', status: 'review', reasons }],
  } }));
  const missing = [];
  for (const [code, explanation] of cases) {
    reasons = [code];
    await refresh();
    const tree = render();
    const rendered = text(tree);
    if (!elements(tree).some(node => text(node.children) === explanation)) missing.push(code);
    assert.equal(rendered.includes(code), false);
    assert.doesNotMatch(rendered, /Venta P2P|Compra P2P|Ya importado|Listo para revisar/);
    assert.equal(elements(tree).some(node => node.props.accessibilityRole === 'checkbox'), false);
  }
  assert.deepEqual(missing, [], 'each known code needs a specific explanation');
});

test('technical details expand independently of selection and unknown reasons stay generic', async () => {
  const { render, refresh, writes } = await rangeScreen(async () => ({ data: {
    warnings: [], balances: [], events: [
      { id: 'opaque-history', provider_id: 'technical-1', source: 'p2p', kind: 'transfer', status: 'history', history_only: true, existing_record_status: 'imported', reasons: ['future_code', 'toString'], timestamp: '2026-03-16T03:59:59Z', reported_fee: '0.01000000', effective_rate: '95.12345678' },
    ],
  } }));
  await refresh();
  const details = () => filters(render()).control('Detalles del movimiento: Venta P2P');
  assert.match(text(render()), /Solo historial/);
  assert.match(text(render()), /Ya importado/);
  assert.equal(text(render()).match(/Hay un motivo de revisión sin descripción disponible\./g)?.length, 1);
  assert.doesNotMatch(text(render()), /future_code|toString|technical-1|opaque-history|03:59:59|0\.01000000|95\.12345678/);
  assert.equal(elements(render()).some(node => node.props.accessibilityRole === 'checkbox'), false);
  assert.equal(details().accessibilityRole, 'button');
  assert.equal(details().accessibilityState.expanded, false);
  details().onPress();
  assert.equal(details().accessibilityState.expanded, true);
  assert.match(text(render()), /technical-1/);
  assert.match(text(render()), /opaque-history/);
  assert.match(text(render()), /2026-03-16T03:59:59Z/);
  assert.match(text(render()), /Comisión reportada\s*:\s*0\.01\b/);
  assert.match(text(render()), /95\.12345678/);
  assert.match(text(render()), /Tasa publicada\s*:\s*No informado/);
  details().onPress();
  assert.equal(details().accessibilityState.expanded, false);
  assert.doesNotMatch(text(render()), /technical-1/);
  details().onPress();
  await refresh();
  assert.equal(details().accessibilityState.expanded, false);
  assert.deepEqual(writes().map(call => call.data), [{ days: 7 }, { days: 7 }]);
});

test('current wallet snapshots are separate and follow movements, even for a date range', async () => {
  const { render, pick, refresh } = await rangeScreen(async () => ({ data: {
    warnings: ['Cobertura incompleta'],
    events: [{ id: 'movement', source: 'pay', kind: 'review', status: 'review', source_amount: '2', original_asset: 'USDT', reasons: [] }],
    balances: [{ source: 'spot', asset: 'USDT', free: '123.4500', locked: '0', classification: 'provider_internal_code' }],
  } }));
  pick('Desde', 2026, 3, 7);
  pick('Hasta', 2026, 3, 7);
  await refresh();
  const rendered = text(render());
  assert.match(rendered, /Cobertura incompleta.*Entrada por Binance Pay.*Saldos actuales de Binance.*123\.45 USDT/);
  assert.match(rendered, /No corresponden al cierre del rango ni al saldo de la app\./);
  assert.match(rendered, /Bloqueado\s*:\s*0\.00 USDT/);
  assert.doesNotMatch(rendered, /provider_internal_code/);
});

test('date range sends exactly the selected calendar keys on refresh, never changes cutoff, and keeps days', async () => {
  const { render, pick, refresh, writes } = await rangeScreen();
  pick('Desde', 2026, 3, 7);
  pick('Hasta', 2026, 4, 5);
  assert.equal(filters(render()).control('Desde').accessibilityValue.text, '2026-03-07');
  assert.equal(filters(render()).control('Hasta').accessibilityValue.text, '2026-04-05');
  assert.equal(filters(render()).control('Fecha de inicio de importación').accessibilityValue.text, '2026-03-15');
  assert.deepEqual(writes(), []);
  await refresh();
  pick('Hasta', 2026, 3, 7);
  await refresh();
  filters(render()).button('Usar días de historial').onPress();
  assert.equal(filters(render()).control('Desde').accessibilityValue.text, 'Sin fecha seleccionada');
  assert.equal(filters(render()).control('Hasta').accessibilityValue.text, 'Sin fecha seleccionada');
  await refresh();
  assert.deepEqual(writes(), [
    { method: 'post', url: '/binance/accounts/42/sync/preview/', baseURL: 'https://offline.invalid/api', data: { date_from: '2026-03-07', date_to: '2026-04-05' } },
    { method: 'post', url: '/binance/accounts/42/sync/preview/', baseURL: 'https://offline.invalid/api', data: { date_from: '2026-03-07', date_to: '2026-03-07' } },
    { method: 'post', url: '/binance/accounts/42/sync/preview/', baseURL: 'https://offline.invalid/api', data: { days: 7 } },
  ]);
  assert.equal(filters(render()).control('Fecha de inicio de importación').accessibilityValue.text, '2026-03-15');
});

test('incomplete, reversed and 31-date selections display errors without sending a request', async () => {
  const { render, pick, refresh, writes } = await rangeScreen();
  pick('Desde', 2026, 3, 7);
  await refresh();
  assert.ok(elements(render()).some(node => text(node.children) === 'Selecciona las fechas Desde y Hasta.'));
  pick('Hasta', 2026, 3, 6);
  await refresh();
  assert.ok(elements(render()).some(node => text(node.children) === 'Hasta no puede ser anterior a Desde.'));
  pick('Hasta', 2026, 4, 6);
  await refresh();
  assert.ok(elements(render()).some(node => text(node.children) === 'El rango debe estar entre 1 y 30 días.'));
  assert.deepEqual(writes(), []);
});

test('changing preview filters clears selection, aborts in-flight refresh and ignores its late response', async () => {
  let signal, finish, count = 0;
  const data = { data: { warnings: ['Aviso de rango anterior'], balances: [], events: [
    { id: 'same', title: 'Fila de rango', status: 'ready', reasons: [], source: 'pay', kind: 'expense',
      original_asset: 'USDT', source_amount: '2.0000', existing_record_status: 'not_checked' },
  ] } };
  const { render, pick, refresh } = await rangeScreen(config => {
    count++;
    if (count !== 2) return { ...data, data: { ...data.data, warnings: [] } };
    signal = config.signal;
    return new Promise(resolve => { finish = () => resolve(data); });
  });
  pick('Desde', 2026, 3, 7);
  pick('Hasta', 2026, 3, 8);
  await refresh();
  const row = () => elements(render()).find(node => node.props.accessibilityRole === 'checkbox');
  row().props.onPress();
  assert.equal(elements(row()).find(node => node.type === 'Ionicons').props.name, 'checkbox');
  pick('Hasta', 2026, 3, 9);
  assert.equal(row(), undefined);
  const pending = refresh();
  pick('Hasta', 2026, 3, 10);
  assert.equal(signal.aborted, true);
  await refresh();
  finish(); await pending;
  assert.equal(elements(row()).find(node => node.type === 'Ionicons').props.name, 'square-outline');
  assert.doesNotMatch(text(render()), /Aviso de rango anterior/);
});

test('range service rejects malformed or mixed fields and preserves scoped consent and abort plumbing', async () => {
  const { calls, client, service: binance } = service();
  const range = { date_from: '2024-02-29', date_to: '2024-03-01' };
  for (const invalid of [{ date_from: range.date_from }, { ...range, days: 7 }, { ...range, unused: 1 },
    { ...range, date_from: '2023-02-29' }, { ...range, date_to: '2024-3-01' },
    { ...range, date_to: '2024-03-01T00:00:00Z' }, { ...range, date_to: '2024-02-28' },
    { ...range, date_to: '2024-03-30' }]) {
    await assert.rejects(() => binance.previewMovements(42, invalid), { status: 400 });
  }
  client.defaults.baseURL = 'http://offline.invalid/api';
  const permission = { accountId: '42', serverUrl: 'http://offline.invalid/api', purpose: 'movement_preview' };
  for (const invalid of [null, { ...permission, accountId: '43' },
    { ...permission, serverUrl: 'http://other.invalid/api' }, { ...permission, purpose: 'verification' }]) {
    await assert.rejects(() => binance.previewMovements(42, range, invalid), { status: 400 });
  }
  assert.equal(calls.length, 0);
  const controller = new AbortController();
  await binance.previewMovements(42, range, permission, controller.signal);
  assert.equal(calls[0].signal, controller.signal);
  assert.equal(calls[0].baseURL, permission.serverUrl);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].data)), range);
});

// S25: Binance view money always shows exactly two decimals. USD keeps a decimal dot; VES
// groups with dots, uses a decimal comma and displays `Bs`. It is presentation only, so the
// exact provider/ledger strings are never rewritten or converted through a float.
test('S25 binance display money keeps two decimals, separators and exact large strings', () => {
  const { formatBinanceMoney, formatBinanceMoneyOr } = loader()('utils/binanceDisplayMoney.ts');
  assert.equal(formatBinanceMoney('14.06', 'USD'), '14.06 USD');
  assert.equal(formatBinanceMoney('14.060000', 'USD'), '14.06 USD');
  assert.equal(formatBinanceMoney('14', 'USD'), '14.00 USD');
  assert.equal(formatBinanceMoney('15000', 'VES'), '15.000,00 Bs');
  assert.equal(formatBinanceMoney('15000.004', 'VES'), '15.000,00 Bs');
  assert.equal(formatBinanceMoney('15000.005', 'VES'), '15.000,01 Bs');
  assert.equal(formatBinanceMoney('999.999', 'VES'), '1.000,00 Bs');
  assert.equal(formatBinanceMoney('0.005', 'USD'), '0.01 USD');
  assert.equal(formatBinanceMoney('9.7500', 'USDT'), '9.75 USDT');
  assert.equal(formatBinanceMoney('-9.75', 'USDT'), '-9.75 USDT');
  // Exact strings far beyond float precision keep every digit that matters.
  assert.equal(formatBinanceMoney('123456789012345678.901234567890123456789', 'VES'),
    '123.456.789.012.345.678,90 Bs');
  assert.equal(formatBinanceMoney('123456789012345678.901234567890123456789', 'USD'),
    '123456789012345678.90 USD');
  // Malformed provider values are never displayed as zero.
  for (const malformed of ['', ' ', 'abc', '1e3', 'NaN', 'Infinity', '--1', '1,5', null, undefined]) {
    assert.equal(formatBinanceMoney(malformed, 'USD'), null, String(malformed));
  }
  assert.equal(formatBinanceMoneyOr('abc', 'USD', 'Importe no disponible'), 'Importe no disponible');
  assert.equal(formatBinanceMoneyOr('14.06', 'USD', 'Importe no disponible'), '14.06 USD');
  assert.equal(formatBinanceMoney('14.06', null), '14.06');
});

test('S25 preview cards, details and balances show formatted money and keep the request payload exact', async () => {
  const event = { id: 'money-1', provider_id: 'p2p-9', source: 'p2p', kind: 'transfer', status: 'ready', selected: false,
    original_asset: 'USDT', source_amount: '14.06', gross_amount: '14.11000000', reported_fee: '0.05', principal: '14.06',
    fee: '0.05000000', fiat_currency: 'VES', fiat_amount: '15000.0000', effective_rate: '1066.8647',
    advertised_rate: '1066.9', timestamp: '2026-03-08T12:00:00Z', title: 'Cambio P2P a Bancamiga',
    destination_account: { id: 84, name: 'Bancamiga', currency: 'VES' }, reasons: [], history_only: false,
    existing_record_status: 'no_match' };
  const malformed = { ...event, id: 'money-2', provider_id: 'p2p-10', title: 'Movimiento sin importe',
    source_amount: null, gross_amount: null, principal: null, fiat_amount: null };
  const { render, refresh, writes } = await rangeScreen(async () => ({ data: { warnings: [], events: [event, malformed],
    balances: [{ source: 'spot', asset: 'USDT', free: '14.06000000', locked: '0.00000000', freeze: null, withdrawing: null }] } }));
  await refresh();
  let tree = render();
  const rendered = text(tree);
  assert.match(rendered, /14\.06 USD/);
  assert.match(rendered, /15\.000,00 Bs\s+·\s+Bancamiga/);
  assert.match(rendered, /14\.11 USDT/);
  assert.doesNotMatch(rendered, /14\.11000000|15000\.0000|15\.000\.00|0\.05000000/);
  assert.match(rendered, /Importe no disponible/);
  assert.match(rendered, /14\.06 USDT disponible/);

  const details = elements(tree).find(node => node.props.accessibilityLabel === 'Detalles del movimiento: Venta P2P');
  assert.ok(details, text(tree));
  details.props.onPress();
  tree = render();
  const detailText = text(tree);
  assert.match(detailText, /Importe informado:\s*14\.06 USDT/);
  assert.match(detailText, /Importe bruto:\s*14\.11 USDT/);
  assert.match(detailText, /Principal:\s*14\.06 USDT/);
  assert.match(detailText, /Comisión reportada:\s*0\.05 USDT/);
  assert.match(detailText, /Comisión validada:\s*0\.05 USDT/);
  assert.match(detailText, /Importe en moneda de destino:\s*15\.000,00 Bs/);
  // Exchange rates and provider identifiers are not monetary amounts.
  assert.match(detailText, /Tasa efectiva:\s*1066\.8647/);
  assert.match(detailText, /Tasa publicada:\s*1066\.9/);
  assert.match(detailText, /ID de Binance:\s*p2p-9/);
  assert.match(detailText, /Bloqueado:\s*0\.00 USDT/);
  // Transport and the provider payload keep the exact reported strings.
  assert.deepEqual(writes(), [{ method: 'post', url: '/binance/accounts/42/sync/preview/',
    baseURL: 'https://offline.invalid/api', data: { days: 7 } }]);
  assert.equal(event.source_amount, '14.06');
  assert.equal(event.fiat_amount, '15000.0000');
});

// ── T2 integration: P2P conflict diagnostic display ──
test('P2P conflict diagnostic is shown in preview cards with Spanish copy and allowlisted labels', async () => {
  const diagnostic = {
    classification: 'financial_difference',
    differing_field_names: ['amount', 'totalPrice'],
    safe_next_action: 'review_required_financial_difference',
    historical_evidence_verified: true,
  };
  const { render, refresh } = await rangeScreen(async () => ({ data: {
    warnings: [], balances: [], events: [
      { id: 'diag-1', provider_id: 'p2p-diag', source: 'p2p', kind: 'transfer', status: 'review',
        history_only: false, existing_record_status: 'not_checked', reasons: ['financial_details_changed_since_first_seen'],
        first_seen_difference: diagnostic },
    ],
  } }));
  await refresh();
  const rendered = text(render());
  // Diagnostic classification label
  assert.match(rendered, /Los datos financieros difieren de los vistos antes en Binance/);
  // Differing fields with Spanish labels
  assert.match(rendered, /Campos: Importe, Precio total/);
  // Actionable copy
  assert.doesNotMatch(rendered, /Compara con tu registro|deja el movimiento pendiente/);
  assert.match(rendered, /Cambió: Importe, Precio total\. Usa «Resolver revisión» para registrarlo o vincularlo\./);
  // No raw provider values
  assert.doesNotMatch(rendered, /financial_difference|review_required_financial_difference/);
});

test('P2P conflict diagnostic with equivalent_representation shows different copy', async () => {
  const diagnostic = {
    classification: 'equivalent_representation',
    differing_field_names: ['amount'],
    safe_next_action: 'review_required_equivalent_representation',
    historical_evidence_verified: true,
  };
  const { render, refresh } = await rangeScreen(async () => ({ data: {
    warnings: [], balances: [], events: [
      { id: 'diag-2', provider_id: 'p2p-eq', source: 'p2p', kind: 'transfer', status: 'review',
        history_only: false, existing_record_status: 'not_checked', reasons: [],
        first_seen_difference: diagnostic },
    ],
  } }));
  await refresh();
  const rendered = text(render());
  assert.match(rendered, /Representación numérica equivalente/);
  assert.match(rendered, /Campos: Importe/);
  assert.doesNotMatch(rendered, /Puedes ayudar a confirmar/);
  assert.match(rendered, /Revisa los datos del movimiento\./);
});

test('P2P conflict diagnostic with insufficient_evidence shows no-evidence copy', async () => {
  const diagnostic = {
    classification: 'insufficient_evidence',
    differing_field_names: ['amount'],
    safe_next_action: 'review_required_insufficient_evidence',
    historical_evidence_verified: false,
  };
  const { render, refresh } = await rangeScreen(async () => ({ data: {
    warnings: [], balances: [], events: [
      { id: 'diag-3', provider_id: 'p2p-insuf', source: 'p2p', kind: 'transfer', status: 'review',
        history_only: false, existing_record_status: 'not_checked', reasons: [],
        first_seen_difference: diagnostic },
    ],
  } }));
  await refresh();
  const rendered = text(render());
  assert.match(rendered, /No hay evidencia suficiente del registro original/);
  assert.match(rendered, /Verifica el movimiento ya registrado sin registrarlo de nuevo/);
});

test('P2P conflict diagnostic absent or malformed does not break preview', async () => {
  const { render, refresh } = await rangeScreen(async () => ({ data: {
    warnings: [], balances: [], events: [
      { id: 'no-diag', provider_id: 'p2p-no', source: 'p2p', kind: 'transfer', status: 'review',
        history_only: false, existing_record_status: 'not_checked', reasons: [] },
      { id: 'bad-diag', provider_id: 'p2p-bad', source: 'p2p', kind: 'transfer', status: 'review',
        history_only: false, existing_record_status: 'not_checked', reasons: [],
        first_seen_difference: { classification: 'invalid_classification', differing_field_names: [], safe_next_action: 'invalid', historical_evidence_verified: 'not_boolean' } },
    ],
  } }));
  await refresh();
  const rendered = text(render());
  // No diagnostic block shown for absent or malformed (check for "Campos:" which is only in diagnostic block)
  assert.doesNotMatch(rendered, /Campos:/);
  // Preview still renders
  assert.match(rendered, /Requiere revisión/);
});

test('P2P conflict diagnostic with no_conflict classification is not shown', async () => {
  const diagnostic = {
    classification: 'no_conflict',
    differing_field_names: [],
    safe_next_action: 'no_conflict_detected',
    historical_evidence_verified: true,
  };
  const { render, refresh } = await rangeScreen(async () => ({ data: {
    warnings: [], balances: [], events: [
      { id: 'no-conflict', provider_id: 'p2p-nc', source: 'p2p', kind: 'transfer', status: 'ready',
        history_only: false, existing_record_status: 'no_match', reasons: [],
        first_seen_difference: diagnostic },
    ],
  } }));
  await refresh();
  const rendered = text(render());
  // No diagnostic shown for no_conflict
  assert.doesNotMatch(rendered, /Representación numérica|Los datos financieros|No hay evidencia/);
});
