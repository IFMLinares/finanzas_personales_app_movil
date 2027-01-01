const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');

const serverUrl = 'https://offline.invalid/api';
const eventId = 'c0ffee00-1111-4444-8888-222222222222';
const REASON = 'financial_details_changed_since_first_seen';
const tick = () => new Promise(resolve => setImmediate(resolve));
const flush = async () => { for (let index = 0; index < 12; index += 1) await tick(); };
const plain = value => JSON.parse(JSON.stringify(value));
const keyOf = n => `11111111-2222-4333-8444-${String(n).padStart(12, '5')}`;

const settings = { default_destination_account: 84, import_from: '2026-01-01T00:00:00Z', revision: 3,
  ledger_currency: 'USD', source_asset: 'USDT' };
const conflicted = { id: eventId, fingerprint: 'a'.repeat(64), provider_id: 'p2p-9', source: 'p2p', kind: 'review',
  status: 'review', original_asset: 'USDT', source_amount: '10.0000', gross_amount: '10.1000', fiat_currency: 'VES',
  fiat_amount: '1000.0000', timestamp: '2026-01-03T12:00:00Z', title: null, destination_account: null,
  reasons: [REASON], history_only: false, existing_record_status: 'not_checked' };
const otherReview = { ...conflicted, id: 'c0ffee00-1111-4444-8888-333333333333', source: 'pay',
  reasons: ['unsupported_or_unverified_movement'] };
const otherP2p = { ...conflicted, id: 'c0ffee00-1111-4444-8888-444444444444',
  reasons: ['conflicting_duplicate_provider_id'] };

const proposal = { source_amount: '10.10', source_currency: 'USD', fiat_amount: '1000.00', fiat_currency: 'VES',
  fee: '0.10', effective_rate: '99.0099', timestamp: '2026-01-03T12:00:00+00:00',
  destination_account: { id: 84, name: 'Banco', currency: 'VES' } };
const transfer = { kind: 'transfer', transaction_id: 9, transaction_fingerprint: 'tx-nine', title: 'Cambio manual',
  date: '2026-01-03T13:00:00Z', amount: '10.10', currency: 'USD', destination_amount: '1000.00', destination_currency: 'VES' };
const bankIncome = { kind: 'bank_income', transaction_id: 12, transaction_fingerprint: 'tx-twelve', title: 'Pago móvil',
  date: '2026-01-03T12:30:00Z', amount: '1000.00', currency: 'VES', destination_amount: null, destination_currency: null };
const partial = { ...transfer, kind: 'partial_transfer', transaction_id: 21, title: 'Cambio con otro importe',
  destination_amount: '990.00' };
const manualIncome = { ...bankIncome, kind: 'manual_income', transaction_id: 31, title: 'Cobro a mano' };
const manualExpense = { ...manualIncome, kind: 'manual_expense', transaction_id: 32, title: 'Gasto a mano',
  amount: '10.10', currency: 'USD' };
const previewBody = (patch = {}) => ({ fingerprint: 'snapshot-1', settings_revision: 3, proposal,
  differences: [{ field: 'totalPrice', first_seen: '960', current: '1000' }], can_register: true, blockers: [],
  candidates: [], ...patch });

const CODES = ['order_not_found', 'order_not_completed', 'unsupported_order', 'duplicate_provider_rows',
  'missing_destination', 'destination_currency_mismatch', 'before_import_start', 'overlaps_pay', 'already_recorded',
  'bank_income_exists', 'stale_preview', 'stale_settings', 'stale_transaction', 'transaction_not_eligible',
  'possible_existing_record', 'already_consumed', 'event_not_eligible', 'idempotency_conflict', 'connection_not_verified',
  'possible_partial_duplicate', 'ambiguous_candidates'];

// `kind` is the screen: the account sync movements or the pending history.
function setup(kind, { preview = async () => [200, previewBody()], confirm, events = [conflicted], store = new Map(),
  server = serverUrl, faults = {} } = {}) {
  const resolution = `${server}/binance/accounts/42/sync/events/${eventId}/resolution`;
  const http = server.startsWith('http://');
  const consent = `binance_history_http_consent_v1.7.${server.split('').map(char => char.charCodeAt(0).toString(16).padStart(4, '0')).join('')}`;
  if (http && kind === 'history') store.set(consent, JSON.stringify({ version: 1, userId: '7', serverUrl: server, accounts: ['42'] }));
  const requests = [];
  const posted = [];
  let uuids = 0;
  const h = uiHarness({
    expand: ['BinancePreviewMovements', 'BinanceHistoryPending', 'BinanceP2pResolution', 'MovementDetails'],
    confirmation: {
      boundaries: {
        '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 7, authenticated: true }, isLoading: false }) },
        'expo-secure-store': { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always', isAvailableAsync: async () => true,
          getItemAsync: async key => {
            if (key.startsWith('binance_resolution') && faults.read) throw new Error('locked');
            return key === 'accessToken' ? 'synthetic-token' : store.get(key) ?? null;
          },
          setItemAsync: async (key, value) => {
            if (faults.write === 'throws') throw new Error('full');
            if (faults.write !== 'ignored') store.set(key, value);
          } },
        'expo/fetch': { fetch: async (target, options) => {
          assert.equal(options.redirect, 'error');
          assert.equal(options.headers.Authorization, 'Bearer synthetic-token');
          if (target === `${server}/auth/me/`) return { url: target, status: 200, json: async () => ({ id: faults.identity ?? 7 }) };
          if (target === `${server}/binance/accounts/42/sync/settings/`) return { url: target, status: 200, json: async () => settings };
          if (target === `${server}/binance/accounts/42/sync/preview/`) {
            return { url: target, status: 200, json: async () => ({ settings, events, balances: [], warnings: [], history_complete: false }) };
          }
          const request = { target, method: options.method, body: options.body, key: options.headers['Idempotency-Key'] };
          requests.push(request);
          assert.equal(options.method, 'POST');
          let outcome;
          if (target === `${resolution}/preview/`) outcome = await preview(request);
          else {
            assert.equal(target, `${resolution}/confirm/`);
            assert.ok([...store.values()].some(value => value.includes(request.key)), 'persist before dispatch');
            const body = JSON.parse(request.body);
            outcome = confirm ? await confirm(request)
              : [200, { action: body.action, transaction_id: body.transaction_id ?? 31, receipt_id: 'receipt-1' }];
          }
          const [status, payload] = outcome;
          return { url: target, status, json: async () => {
            if (payload === undefined) throw new Error('not JSON');
            return payload;
          } };
        } },
      },
      globals: { crypto: { randomUUID: () => keyOf(++uuids) } },
    },
  });
  h.setAdapter(async config => {
    if (config.url === '/binance/sync/accounts/') return { data: { accounts: [{ account_id: 42, account_name: 'Binance USD' }] } };
    if (config.url.endsWith('/sync/settings/')) return { data: settings };
    if (config.url.endsWith('/sync/preview/')) return { data: { settings, events, balances: [], warnings: [], history_complete: false } };
    return { data: [] };
  });
  h.setBaseUrl(server);
  const render = kind === 'sync'
    ? () => h.render(h.load('app/accounts/binance/sync/[id].tsx').BinanceMovementPreviewContent,
      { accountId: '42', serverUrl: server, userId: '7' })
    : () => h.render(h.load('components/binance/BinanceHistoryPending.tsx').BinanceHistoryPending,
      { userId: '7', serverUrl: server, onPosted: () => posted.push('posted') });
  const button = title => elements(render()).find(node => node.props.title === title);
  const press = async title => {
    const action = button(title);
    assert.ok(action && !action.props.disabled, `enabled action: ${title} in ${text(render())}`);
    await action.props.onPress();
    await flush();
  };
  const control = role => elements(render()).filter(node => node.props.accessibilityRole === role);
  const listCalls = () => h.calls.filter(call => call.url?.endsWith('/sync/preview/')).length;
  const permission = value => elements(render()).find(node => node.props.purpose === 'movement_preview').props.onPermissionChange(value);
  const open = async () => {
    if (http && kind === 'sync') permission({ accountId: '42', serverUrl: server, purpose: 'movement_preview' });
    render(); h.focus(); await flush();
    if (kind === 'sync') await press('Actualizar vista previa');
  };
  // Withdraws the HTTP permission the way each screen stores it.
  const revoke = () => (kind === 'sync' ? permission(null) : store.delete(consent));
  const sent = suffix => requests.filter(request => request.target === `${resolution}/${suffix}/`);
  return { h, render, button, press, control, listCalls, open, sent, requests, posted, store, revoke,
    keys: () => uuids, screen: () => text(render()), resolve: async () => { await open(); await press('Resolver revisión'); } };
}

const SCREENS = ['sync', 'history'];
const blocked = (blockers, patch = {}) => previewBody({ proposal: null, can_register: false, blockers, ...patch });
const searchTitle = { sync: 'Revisar', history: 'Buscar registro existente' };

for (const kind of SCREENS) {
  test(`${kind}: only a changed-details P2P event replaces the record search with one primary «Resolver revisión»`, async () => {
    const app = setup(kind, { events: [conflicted, otherReview, otherP2p] });
    await app.open();
    const titles = elements(app.render()).map(node => node.props.title).filter(Boolean);
    assert.equal(titles.filter(title => title === 'Resolver revisión').length, 1);
    assert.equal(titles.filter(title => title === searchTitle[kind]).length, 2);
    assert.equal(app.button('Resolver revisión').props.variant ?? 'primary', 'primary');
    assert.deepEqual(app.requests, []);
  });

  test(`${kind}: the review shows current values, what changed and registers only on an explicit tap`, async () => {
    const app = setup(kind);
    await app.resolve();
    assert.deepEqual(app.sent('preview').map(request => request.body), ['{}']);
    const screen = app.screen();
    assert.match(screen, /Salida:\s*10\.10 USD/);
    assert.match(screen, /Comisión:\s*0\.10 USD/);
    assert.match(screen, /Entrada:\s*1\.000,00 Bs/);
    assert.match(screen, /Tasa efectiva:\s*99\.0099/);
    assert.match(screen, /Fecha:\s*3 ene/);
    assert.match(screen, /Cuenta destino:\s*Banco/);
    assert.match(screen, /Qué cambió/);
    assert.match(screen, /Precio total: antes 960,00 Bs · ahora 1\.000,00 Bs/);
    assert.match(screen, /Todavía no lo registré/);
    assert.match(screen, /Ya lo registré/);
    assert.doesNotMatch(screen, /\bVES\b/);
    assert.equal(app.control('checkbox').length, 0);
    assert.deepEqual(app.sent('confirm'), []);
    const lists = app.listCalls();
    await app.press('Registrar movimiento');
    assert.deepEqual(app.sent('confirm').map(({ body, key }) => ({ body: JSON.parse(body), key })), [{ key: keyOf(1),
      body: { action: 'register', fingerprint: 'snapshot-1', settings_revision: 3, acknowledged_candidates: [] } }]);
    assert.match(app.screen(), /Movimiento registrado\./);
    assert.doesNotMatch(app.screen(), /Vinculado a un registro existente/);
    assert.equal(app.listCalls(), lists + 1);
    assert.equal(app.button('Registrar movimiento'), undefined);
    assert.equal(app.posted.length, kind === 'history' ? 1 : 0);
    assert.deepEqual([...app.store.values()], ['null']);
  });

  test(`${kind}: compatible transfers require an explicit acknowledgement before registering`, async () => {
    const app = setup(kind, { preview: async () => [200, previewBody({
      candidates: [transfer, { ...transfer, transaction_id: 10, title: null }] })] });
    await app.resolve();
    assert.equal(app.button('Registrar movimiento').props.disabled, true);
    await app.button('Registrar movimiento').props.onPress();
    await flush();
    assert.deepEqual(app.sent('confirm'), []);
    const [check] = app.control('checkbox').filter(node => text(node).includes('Ninguno de estos movimientos es esta operación'));
    assert.equal(check.props.accessibilityState.checked, false);
    check.props.onPress();
    await app.press('Registrar movimiento');
    assert.deepEqual(JSON.parse(app.sent('confirm')[0].body).acknowledged_candidates, [9, 10]);
  });

  test(`${kind}: linking needs a chosen candidate, explains bank income and never registers`, async () => {
    const app = setup(kind, { preview: async () => [200, previewBody({ can_register: false,
      blockers: ['bank_income_exists'], candidates: [bankIncome] })] });
    await app.resolve();
    assert.match(app.screen(), /se convierte en la transferencia sin sumar el dinero otra vez/);
    assert.match(app.screen(), /1\.000,00 Bs/);
    assert.equal(app.button('Registrar movimiento'), undefined);
    assert.equal(app.button('Vincular').props.disabled, true);
    const [radio] = app.control('radio');
    assert.equal(radio.props.accessibilityState.checked, false);
    radio.props.onPress();
    const lists = app.listCalls();
    await app.press('Vincular');
    assert.deepEqual(JSON.parse(app.sent('confirm')[0].body), { action: 'link', fingerprint: 'snapshot-1',
      settings_revision: 3, transaction_id: 12, transaction_fingerprint: 'tx-twelve' });
    assert.match(app.screen(), /Vinculado al movimiento existente\./);
    assert.equal(app.listCalls(), lists + 1);
    assert.equal(app.posted.length, kind === 'history' ? 1 : 0);
  });

  test(`${kind}: blockers say what to do and a missing destination leads to the destination settings`, async () => {
    const app = setup(kind, { preview: async () => [200, previewBody({ proposal: null, differences: [], can_register: false,
      blockers: ['missing_destination', 'some_future_code'] })] });
    await app.resolve();
    const screen = app.screen();
    assert.match(screen, /Falta la cuenta destino/);
    assert.match(screen, /no se puede resolver/i);
    assert.match(screen, /No se puede identificar qué cambió antes/);
    assert.doesNotMatch(screen, /missing_destination|some_future_code/);
    assert.equal(app.button('Registrar movimiento'), undefined);
    await app.press('Configurar cuenta destino');
    assert.equal(app.button('Configurar cuenta destino'), undefined, 'the sheet closes');
    if (kind === 'history') assert.deepEqual(app.h.calls.filter(call => call.push).map(call => call.push), ['/accounts/binance/sync/42']);
    else assert.match(app.screen(), /Elige la cuenta destino predeterminada/);
    assert.deepEqual(app.sent('confirm'), []);
  });

  test(`${kind}: a stale rejection offers «Volver a consultar» and the next attempt uses a new key`, async () => {
    let previews = 0;
    let confirms = 0;
    const app = setup(kind, {
      preview: async () => [200, previewBody({ fingerprint: `snapshot-${++previews}` })],
      confirm: async () => (++confirms === 1 ? [409, { detail: 'stale_preview' }]
        : [200, { action: 'register', transaction_id: 31, receipt_id: 'receipt-2' }]),
    });
    await app.resolve();
    await app.press('Registrar movimiento');
    assert.match(app.screen(), /Los datos de la orden cambiaron/);
    assert.equal(app.button('Registrar movimiento'), undefined);
    assert.equal(app.button('Reintentar'), undefined);
    await app.press('Volver a consultar');
    assert.equal(app.sent('preview').length, 2);
    await app.press('Registrar movimiento');
    assert.deepEqual(app.sent('confirm').map(request => [request.key, JSON.parse(request.body).fingerprint]),
      [[keyOf(1), 'snapshot-1'], [keyOf(2), 'snapshot-2']]);
  });

  test(`${kind}: double taps post once and an uncertain result only retries the exact request`, async () => {
    const store = new Map();
    let release;
    const first = setup(kind, { store, confirm: () => new Promise((resolve, reject) => { release = reject; }) });
    await first.resolve();
    const register = first.button('Registrar movimiento');
    const taps = [register.props.onPress(), register.props.onPress()];
    await flush();
    assert.equal(first.sent('confirm').length, 1);
    assert.equal(first.button('Cerrar revisión').props.disabled, true);
    release(new Error('connection reset'));
    await Promise.all(taps);
    await flush();
    assert.match(first.screen(), /No sabemos si el servidor recibió la solicitud/);
    assert.equal(first.button('Registrar movimiento'), undefined);
    assert.equal(first.button('Vincular'), undefined);
    assert.equal(first.button('Volver a consultar'), undefined);
    await first.press('Cerrar revisión');
    await first.press('Resolver revisión');
    assert.equal(first.sent('preview').length, 1, 'a pending request is not replaced by a new attempt');
    assert.equal(first.button('Registrar movimiento'), undefined);

    const restarted = setup(kind, { store });
    await restarted.resolve();
    assert.deepEqual(restarted.sent('preview'), []);
    await restarted.press('Reintentar');
    assert.deepEqual(restarted.sent('confirm').map(({ body, key }) => ({ body, key })),
      first.sent('confirm').map(({ body, key }) => ({ body, key })));
    assert.equal(restarted.keys(), 0);
    assert.match(restarted.screen(), /Movimiento registrado\./);
    assert.deepEqual([...store.values()], ['null']);
  });

  test(`${kind}: a server without the endpoint is reported without crashing`, async () => {
    const app = setup(kind, { preview: async () => [404, undefined] });
    await app.resolve();
    assert.match(app.screen(), /El servidor todavía no permite resolver revisiones/);
    assert.equal(app.button('Registrar movimiento'), undefined);
    assert.equal(app.button('Vincular'), undefined);
    await app.press('Cerrar revisión');
    assert.doesNotMatch(app.screen(), /todavía no permite/);
  });

  test(`${kind}: an unreadable response or a failed query offers no action except asking again`, async () => {
    for (const preview of [
      async () => [200, previewBody({ proposal: { ...proposal, source_amount: 10.1 } })],
      async () => [502, { detail: 'rate_limited' }],
      async () => { throw new Error('offline'); },
    ]) {
      const app = setup(kind, { preview });
      await app.resolve();
      assert.equal(app.button('Registrar movimiento'), undefined);
      assert.equal(app.button('Vincular'), undefined);
      assert.ok(app.button('Volver a consultar'), app.screen());
    }
  });

  test(`${kind}: a partial duplicate says to correct that movement and query again`, async () => {
    let previews = 0;
    const app = setup(kind, { preview: async () => [200, ++previews === 1
      ? previewBody({ can_register: false, blockers: ['possible_partial_duplicate'] }) : previewBody()] });
    await app.resolve();
    assert.match(app.screen(), /coincide solo en uno de los dos importes\. Revísalo y corrígelo/);
    assert.equal(app.button('Registrar movimiento'), undefined);
    await app.press('Volver a consultar');
    assert.ok(app.button('Registrar movimiento'));
  });

  test(`${kind}: without a fingerprint neither registering nor linking is offered`, async () => {
    for (const [blocker, copy] of [['order_not_found', /Binance ya no devuelve esta orden/],
      ['duplicate_provider_rows', /varias filas distintas/]]) {
      const app = setup(kind, { preview: async () => [200, blocked([blocker], { fingerprint: null, differences: [] })] });
      await app.resolve();
      assert.match(app.screen(), copy);
      assert.equal(app.button('Registrar movimiento'), undefined);
      assert.equal(app.button('Vincular'), undefined);
      assert.doesNotMatch(app.screen(), /Ya lo registré/);
      assert.ok(app.button('Volver a consultar'));
    }
  });

  test(`${kind}: a USD sale offers only linking, never the destination settings`, async () => {
    const app = setup(kind, { events: [{ ...conflicted, fiat_currency: 'USD' }], preview: async () => [200,
      blocked(['missing_destination'], { candidates: [{ ...transfer, destination_currency: 'USD' }] })] });
    await app.resolve();
    assert.match(app.screen(), /Desde aquí solo puedes vincular una transferencia que ya tengas/);
    assert.doesNotMatch(app.screen(), /cuenta destino predeterminada en la configuración/);
    assert.equal(app.button('Configurar cuenta destino'), undefined);
    assert.equal(app.button('Registrar movimiento'), undefined);
    app.control('radio')[0].props.onPress();
    await app.press('Vincular');
    assert.equal(JSON.parse(app.sent('confirm')[0].body).action, 'link');
  });

  test(`${kind}: bank incomes the server would refuse cannot be chosen and say why`, async () => {
    for (const [patch, copy] of [
      [{ candidates: [transfer, bankIncome], blockers: ['bank_income_exists'] }, /podría ser esta operación/],
      [{ candidates: [bankIncome], blockers: ['bank_income_exists', 'possible_partial_duplicate'] }, /podría ser esta operación/],
      [{ candidates: [bankIncome], blockers: ['before_import_start', 'bank_income_exists'] }, /resolver el motivo indicado arriba/],
    ]) {
      const app = setup(kind, { preview: async () => [200, previewBody({ can_register: false, ...patch })] });
      await app.resolve();
      assert.match(app.screen(), copy);
      for (const radio of app.control('radio').filter(node => text(node).includes('Ingreso bancario'))) {
        assert.equal(radio.props.disabled, true);
      }
    }
  });

  test(`${kind}: an ambiguous bank match rejected on confirm is explained`, async () => {
    const app = setup(kind, { preview: async () => [200, previewBody({ can_register: false, blockers: ['bank_income_exists'],
      candidates: [bankIncome] })], confirm: async () => [409, { detail: 'ambiguous_candidates' }] });
    await app.resolve();
    app.control('radio')[0].props.onPress();
    await app.press('Vincular');
    assert.match(app.screen(), /El servidor no pudo elegir entre los ingresos bancarios/);
    assert.ok(app.button('Volver a consultar'));
  });

  test(`${kind}: provider setup failures and a missing movement are not reported as an old server`, async () => {
    const unprepared = setup(kind, { preview: async () => [503, { detail: 'No se pudo preparar la conexión de Binance.' }] });
    await unprepared.resolve();
    assert.match(unprepared.screen(), /El servidor no pudo preparar la conexión con Binance/);
    const gone = setup(kind, { confirm: async () => [404, undefined] });
    await gone.resolve();
    await gone.press('Registrar movimiento');
    assert.match(gone.screen(), /El movimiento o la cuenta ya no existe/);
    assert.ok(gone.button('Volver a consultar'));
  });

  test(`${kind}: no diagnostic leaves a resolvable event pending; each names the difference and the action`, async () => {
    for (const [classification, fields, copy] of [
      ['financial_difference', ['amount', 'totalPrice'], /Cambió: Importe, Precio total\./],
      ['non_monetary_difference', ['orderStatus'], /Cambió: Estado de orden\./],
      ['equivalent_representation', ['amount'], /Solo cambió cómo se escribe: Importe\./],
      ['insufficient_evidence', ['unitPrice'], /No se pudo comparar con seguridad: Precio unitario\./],
      ['insufficient_evidence', [], /No se puede identificar qué dato cambió\./],
      ['no_detectable_difference', [], /Hoy ningún dato aparece distinto, pero antes sí hubo un cambio\./],
    ]) {
      const first_seen_difference = { classification, differing_field_names: fields,
        safe_next_action: 'review_required_historical_conflict_unresolved', historical_evidence_verified: true };
      const app = setup(kind, { events: [{ ...conflicted, first_seen_difference }] });
      await app.open();
      const screen = app.screen();
      assert.doesNotMatch(screen, /deja el movimiento pendiente|Compara con tu registro|Verifica (los datos|el movimiento)|Puedes ayudar/);
      assert.match(screen, copy);
      assert.equal(screen.match(/Usa «Resolver revisión» para registrarlo o vincularlo\./g)?.length, 1);
      assert.equal(screen.match(/Usa «Resolver revisión»/g).length, 1);
      assert.ok(app.button('Resolver revisión'));
    }
  });

  const shown = async (patch, event = conflicted) => {
    const app = setup(kind, { events: [event], preview: async () => [200, previewBody(patch)] });
    await app.resolve();
    return app.screen();
  };
  const change = (field, first_seen, current) => ({ field, first_seen, current });

  test(`${kind}: «Qué cambió» shows Spanish words, never provider codes`, async () => {
    const screen = await shown({ differences: [change('orderStatus', 'TRADING', 'COMPLETED'), change('fiat', 'USD', 'VES')] });
    assert.doesNotMatch(screen, /TRADING|COMPLETED|\bVES\b/);
    assert.match(screen, /Estado de orden: antes En curso · ahora Completada/);
    assert.match(screen, /Moneda fiat: antes \$ · ahora Bs/);
    const rest = await shown({ differences: [change('currency', 'USD', 'XTS_RAW'), change('asset', null, 'USDT'),
      change('tradeType', 'BUY', 'SELL'), change('advertisementRole', 'MAKER', 'TAKER'), change('orderType', 'RAW_A', 'toString')] });
    assert.match(rest, /Moneda: antes \$ · ahora otro valor/);
    assert.match(rest, /Activo: antes no informado · ahora USDT/);
    assert.match(rest, /Tipo de operación: antes Compra · ahora Venta/);
    assert.match(rest, /Rol del anuncio: antes Anunciante · ahora Tomador/);
    assert.match(rest, /Tipo de orden: el valor cambió/);
    assert.doesNotMatch(rest, /antes otro valor · ahora otro valor/);
    assert.doesNotMatch(rest, /XTS_RAW|RAW_A|toString|\b(BUY|SELL|MAKER|TAKER)\b/);
  });

  test(`${kind}: fiat changes keep Bs without a proposal`, async () => {
    const patch = { proposal: null, can_register: false, blockers: ['missing_destination'],
      differences: [change('totalPrice', '960', '1000')] };
    assert.match(await shown(patch), /Precio total: antes 960,00 Bs · ahora 1\.000,00 Bs/);
    const fromDifference = await shown({ ...patch, differences: [...patch.differences, change('fiat', 'USD', 'VES')] },
      { ...conflicted, fiat_currency: null });
    assert.match(fromDifference, /Precio total: antes 960\.00 USD · ahora 1\.000,00 Bs/);
  });

  test(`${kind}: values that differ below a cent stay distinguishable`, async () => {
    const screen = await shown({ differences: [change('totalPrice', '1000.001', '1000.004'),
      change('amount', '10.00000001', '10.00000002'), change('takerAmount', '10.1', '10.1049')] });
    assert.match(screen, /Precio total: antes 1\.000,001 Bs · ahora 1\.000,004 Bs/);
    assert.match(screen, /Importe: antes 10\.00000001 USDT · ahora 10\.00000002 USDT/);
    assert.match(screen, /Importe taker: antes 10\.100 USDT · ahora 10\.104 USDT/);
  });

  test(`${kind}: without a proposal the order is compared with its gross amount, not the net one`, async () => {
    const event = { ...conflicted, source_amount: '10.00000000', gross_amount: '10.10000000' };
    const app = setup(kind, { events: [event], preview: async () => [200, previewBody({ proposal: null, can_register: false,
      blockers: ['missing_destination', 'possible_partial_duplicate'], candidates: [partial] })] });
    await app.resolve();
    assert.match(app.screen(), /La orden\s+Salida: 10\.10 USD/);
  });

  test(`${kind}: an equal number written differently is not shown as two identical values`, async () => {
    const screen = await shown({ differences: [change('totalPrice', '1000', '1000.00'),
      change('amount', '010.10000000', '10.1'), change('unitPrice', '99', '99.00')] });
    assert.match(screen, /Precio total: solo cambió el formato del número; el importe es el mismo \(1\.000,00 Bs\)/);
    assert.match(screen, /Importe: solo cambió el formato del número; el importe es el mismo \(10\.10 USDT\)/);
    assert.match(screen, /Precio unitario: solo cambió el formato del número; el valor es el mismo \(99\.00\)/);
    assert.doesNotMatch(screen, /(Precio total|Importe|Precio unitario): antes/);
    // The same digits in another currency are not the same amount.
    const converted = await shown({ differences: [change('totalPrice', '1000', '1000.00'), change('unitPrice', '99', '99.00'),
      change('fiat', 'USD', 'VES')] });
    assert.match(converted, /Precio total: antes 1000\.00 USD · ahora 1\.000,00 Bs/);
    assert.match(converted, /Precio unitario: antes 99 · ahora 99\.00/);
  });

  test(`${kind}: candidates a fraction of a cent off the proposal can still be linked`, async () => {
    for (const [candidate, blockers] of [[{ ...transfer, amount: '10.1049', destination_amount: '999.9960' }, []],
      [{ ...bankIncome, amount: '1000.0040' }, ['bank_income_exists']]]) {
      const app = setup(kind, { preview: async () => [200, previewBody({ candidates: [candidate], blockers,
        can_register: !blockers.length })] });
      await app.resolve();
      assert.equal(app.control('radio')[0].props.disabled, false);
      app.control('radio')[0].props.onPress();
      await app.press('Vincular');
      assert.match(app.screen(), /Vinculado al movimiento existente\./);
    }
  });

  test(`${kind}: a connection the server could not prepare is a known rejection on the first attempt`, async () => {
    const unprepared = [503, { detail: 'No se pudo preparar la conexión de Binance.' }];
    const app = setup(kind, { confirm: async () => unprepared });
    await app.resolve();
    await app.press('Registrar movimiento');
    assert.match(app.screen(), /El servidor no pudo preparar la conexión con Binance/);
    assert.doesNotMatch(app.screen(), /No sabemos/);
    assert.equal(app.button('Reintentar'), undefined);
    assert.ok(app.button('Volver a consultar'));
    assert.deepEqual([...app.store.values()], ['null']);

    let attempts = 0;
    const retried = setup(kind, { confirm: async () => { if (++attempts === 1) throw new Error('reset'); return unprepared; } });
    await retried.resolve();
    await retried.press('Registrar movimiento');
    await retried.press('Reintentar');
    assert.match(retried.screen(), /El servidor no pudo preparar la conexión con Binance/);
    assert.ok(retried.button('Reintentar'), 'the first request is still unanswered');
    assert.notDeepEqual([...retried.store.values()], ['null']);
  });

  test(`${kind}: server errors and rate limits are not blamed on the connection`, async () => {
    for (const [status, copy] of [[500, /El servidor tuvo un error/], [429, /demasiadas consultas/]]) {
      const app = setup(kind, { preview: async () => [status, undefined] });
      await app.resolve();
      assert.match(app.screen(), copy);
      assert.doesNotMatch(app.screen(), /Revisa tu conexión/);
      assert.ok(app.button('Volver a consultar'));
    }
  });

  test(`${kind}: a missing event or an already recorded order only offer closing and refreshing`, async () => {
    const consumed = [409, { detail: 'already_consumed' }];
    for (const [options, register, copy] of [
      [{ preview: async () => [404, { detail: 'Evento no encontrado.' }] }, false, /ya no existe/],
      [{ preview: async () => consumed }, false, /Esta orden ya está registrada/],
      [{ confirm: async () => consumed }, true, /Esta orden ya está registrada/],
    ]) {
      const app = setup(kind, options);
      await app.resolve();
      if (register) await app.press('Registrar movimiento');
      assert.match(app.screen(), copy);
      assert.doesNotMatch(app.screen(), /todavía no permite/);
      assert.equal(app.button('Volver a consultar'), undefined);
      assert.equal(app.button('Cerrar revisión'), undefined);
      const lists = app.listCalls();
      await app.press('Cerrar y actualizar lista');
      assert.equal(app.listCalls(), lists + 1);
      assert.equal(app.button('Cerrar y actualizar lista'), undefined);
    }
  });

  test(`${kind}: a consumed P2P movement is described as already recorded, not as an unknown reason`, async () => {
    const app = setup(kind, { events: [{ ...conflicted, status: 'consumed', reasons: ['already_consumed'],
      existing_record_status: 'consumed' }] });
    await app.open();
    assert.doesNotMatch(app.screen(), /motivo de revisión sin descripción/);
    assert.equal(app.button('Resolver revisión'), undefined);
    // The pending history never lists consumed movements.
    if (kind === 'sync') assert.match(app.screen(), /Ya está registrado o vinculado a un movimiento\./);
    else assert.doesNotMatch(app.screen(), /Movimiento P2P/);
  });

  const withCandidates = (candidates, patch = {}) => ({ preview: async () => [200, previewBody({ candidates,
    ...(patch.blockers ? { can_register: false } : {}), ...patch })] });

  test(`${kind}: every matching bank income can be chosen and they are explained as equivalent`, async () => {
    const app = setup(kind, withCandidates([bankIncome, { ...bankIncome, transaction_id: 13, transaction_fingerprint: 'tx-13' }],
      { blockers: ['bank_income_exists'] }));
    await app.resolve();
    assert.match(app.screen(), /mismo importe: elijas el que elijas, los saldos quedan igual/);
    const radios = app.control('radio');
    assert.deepEqual(radios.map(node => node.props.disabled), [false, false]);
    radios[1].props.onPress();
    await app.press('Vincular');
    assert.equal(JSON.parse(app.sent('confirm')[0].body).transaction_id, 13);
  });

  test(`${kind}: a partial transfer is compared with the order, cannot be chosen and opens its detail`, async () => {
    for (const patch of [{ blockers: ['possible_partial_duplicate'] },
      { blockers: ['missing_destination', 'possible_partial_duplicate'], proposal: null }]) {
      const app = setup(kind, withCandidates([partial], patch));
      await app.resolve();
      const screen = app.screen();
      assert.match(screen, /Movimiento parecido que no coincide/);
      assert.match(screen, /Corrige o elimina este movimiento y vuelve a consultar\./);
      assert.match(screen, /Este movimiento\s+Salida: 10\.10 USD\s+Entrada: 990,00 Bs\s+La orden\s+Salida: 10\.(10|00) USD\s+Entrada: 1\.000,00 Bs/);
      assert.equal(app.control('radio').length, 0);
      assert.equal(app.control('checkbox').length, 0);
      assert.equal(app.button('Registrar movimiento'), undefined);
      assert.ok(app.button('Volver a consultar'));
      const row = app.control('button').find(node => node.props.accessibilityLabel === 'Ver movimiento: Cambio con otro importe');
      row.props.onPress();
      assert.deepEqual(app.h.calls.filter(call => call.push).map(call => call.push), ['/transaction/21']);
      assert.equal(app.button('Cerrar revisión'), undefined, 'the sheet does not cover the detail');
    }
  });

  test(`${kind}: hand-typed movements are shown apart and count for the acknowledgement`, async () => {
    const app = setup(kind, withCandidates([transfer, manualIncome, manualExpense]));
    await app.resolve();
    const screen = app.screen();
    assert.match(screen, /Puede que ya lo hayas cargado a mano/);
    assert.match(screen, /elimínalo primero para no contar el dinero dos veces.*Si no lo es, puedes continuar\./);
    assert.match(screen, /Cobro a mano\s+Ingreso · .*1\.000,00 Bs/);
    assert.match(screen, /Gasto a mano\s+Gasto · .*10\.10 USD/);
    assert.equal(app.control('radio').length, 1);
    assert.ok(app.button('Volver a consultar'));
    assert.equal(app.button('Registrar movimiento').props.disabled, true);
    app.control('checkbox')[0].props.onPress();
    await app.press('Registrar movimiento');
    assert.deepEqual(JSON.parse(app.sent('confirm')[0].body).acknowledged_candidates, [9, 31, 32]);

    const only = setup(kind, withCandidates([manualExpense]));
    await only.resolve();
    assert.equal(only.button('Registrar movimiento').props.disabled, true);
    assert.equal(only.button('Vincular'), undefined);
  });

  const check = (app, label) => app.control('checkbox').find(node => text(node).includes(label));
  const registerCheck = 'Ninguno de estos movimientos es esta operación';
  const expenseCheck = 'puede ser esta misma operación y al convertir se debitaría Binance dos veces';

  test(`${kind}: converting a bank income with a hand-typed expense needs its own acknowledgement`, async () => {
    let failures = 0;
    const app = setup(kind, { ...withCandidates([bankIncome, manualIncome, manualExpense]),
      confirm: async request => {
        if (++failures === 1) throw new Error('reset');
        return [200, { action: 'link', transaction_id: JSON.parse(request.body).transaction_id, receipt_id: 'r' }];
      } });
    await app.resolve();
    assert.equal(check(app, expenseCheck), undefined, 'asked only once a bank income is chosen');
    app.control('radio')[0].props.onPress();
    assert.equal(check(app, expenseCheck).props.accessibilityState.checked, false);
    assert.equal(app.button('Vincular').props.disabled, true);
    check(app, registerCheck).props.onPress();
    assert.equal(check(app, expenseCheck).props.accessibilityState.checked, false);
    assert.equal(app.button('Vincular').props.disabled, true);
    await app.button('Vincular').props.onPress();
    await flush();
    assert.deepEqual(app.sent('confirm'), []);
    check(app, registerCheck).props.onPress();
    check(app, expenseCheck).props.onPress();
    assert.equal(check(app, registerCheck).props.accessibilityState.checked, false);
    assert.equal(app.button('Registrar movimiento').props.disabled, true);
    await app.press('Vincular');
    await app.press('Reintentar');
    const [sent, retried] = app.sent('confirm');
    assert.deepEqual(JSON.parse(sent.body), { action: 'link', fingerprint: 'snapshot-1', settings_revision: 3,
      transaction_id: 12, transaction_fingerprint: 'tx-twelve', acknowledged_candidates: [32] });
    assert.deepEqual([retried.body, retried.key], [sent.body, sent.key]);
    assert.match(app.screen(), /Vinculado al movimiento existente\./);
  });

  test(`${kind}: asking again clears both acknowledgements`, async () => {
    const app = setup(kind, withCandidates([bankIncome, manualExpense]));
    await app.resolve();
    app.control('radio')[0].props.onPress();
    check(app, registerCheck).props.onPress();
    check(app, expenseCheck).props.onPress();
    await app.press('Volver a consultar');
    assert.equal(check(app, registerCheck).props.accessibilityState.checked, false);
    app.control('radio')[0].props.onPress();
    assert.equal(check(app, expenseCheck).props.accessibilityState.checked, false);
    assert.equal(app.button('Vincular').props.disabled, true);
  });

  test(`${kind}: linking a transfer never sends acknowledged candidates`, async () => {
    const app = setup(kind, withCandidates([transfer, manualExpense]));
    await app.resolve();
    app.control('radio')[0].props.onPress();
    assert.equal(check(app, expenseCheck), undefined);
    await app.press('Vincular');
    assert.equal(Object.hasOwn(JSON.parse(app.sent('confirm')[0].body), 'acknowledged_candidates'), false);
  });

  test(`${kind}: an unknown candidate kind is shown, cannot be chosen and blocks registering`, async () => {
    for (const future of [{ kind: 'future_kind' }, { ...manualIncome, kind: 'future_kind', title: 'Algo nuevo' }]) {
      const app = setup(kind, withCandidates([transfer, future]));
      await app.resolve();
      assert.match(app.screen(), /no reconoce este tipo de movimiento.*Actualiza la app/);
      assert.doesNotMatch(app.screen(), /future_kind/);
      assert.equal(app.control('radio').length, 1);
      assert.equal(app.control('checkbox').length, 0);
      assert.equal(app.button('Registrar movimiento'), undefined);
    }
  });

  test(`${kind}: a transfer can only be linked when the server would accept it`, async () => {
    for (const [blocker, allowed] of [['order_not_found', false], ['order_not_completed', false], ['unsupported_order', false],
      ['duplicate_provider_rows', false], ['overlaps_pay', false], ['already_recorded', false], ['missing_destination', true],
      ['destination_currency_mismatch', true], ['before_import_start', true], ['bank_income_exists', true],
      ['possible_partial_duplicate', true]]) {
      const app = setup(kind, withCandidates([transfer], { blockers: [blocker] }));
      await app.resolve();
      const [radio] = app.control('radio');
      assert.equal(radio.props.disabled, !allowed, blocker);
      radio.props.onPress();
      assert.equal(app.button('Vincular').props.disabled, !allowed, blocker);
      await app.button('Vincular').props.onPress();
      await flush();
      assert.equal(app.sent('confirm').length, allowed ? 1 : 0, blocker);
    }
  });

  test(`${kind}: an unanswered request keeps its retry and says how to help it`, async () => {
    for (const [outcome, hint, retryOnly] of [
      [[429, undefined], /demasiadas solicitudes\. Espera unos minutos y reintenta/],
      [[500, undefined], /El servidor tuvo un error\. Espera un momento y reintenta/],
      [[502, { detail: 'rate_limited' }], /Binance no respondió\. Espera un momento y reintenta/, true],
      [[502, { detail: 'access_denied' }], /Revisa la clave de API en la cuenta de Binance y reintenta/, true],
      [[502, { detail: 'outbound_policy_blocked' }], /Revisa el servidor y reintenta/, true],
    ]) {
      let attempts = 0;
      const app = setup(kind, { confirm: async () => {
        if (retryOnly && ++attempts === 1) throw new Error('reset');
        return outcome;
      } });
      await app.resolve();
      await app.press('Registrar movimiento');
      if (retryOnly) await app.press('Reintentar');
      assert.match(app.screen(), hint);
      assert.ok(app.button('Reintentar'));
      assert.equal(app.button('Volver a consultar'), undefined);
      assert.notDeepEqual([...app.store.values()], ['null']);
    }
  });

  test(`${kind}: a retry that cannot be sent says so and why`, async () => {
    for (const [fail, reason] of [
      [app => { app.faults.read = true; }, /no se pudo leer la solicitud guardada/],
      [app => { app.faults.identity = 8; }, /no se pudo comprobar tu sesión/],
      [app => { app.h.setBaseUrl('https://other.invalid/api'); }, /cambió el servidor/],
    ]) {
      const faults = {};
      const app = setup(kind, { faults, confirm: async () => { throw new Error('reset'); } });
      await app.resolve();
      await app.press('Registrar movimiento');
      const saved = [...app.store.values()];
      fail({ faults, h: app.h });
      await app.press('Reintentar');
      assert.match(app.screen(), /No se envió nada nuevo/);
      assert.match(app.screen(), reason);
      assert.equal(app.sent('confirm').length, 1);
      assert.ok(app.button('Reintentar'));
      assert.deepEqual([...app.store.values()], saved);
    }
  });

  test(`${kind}: a retry whose saved request is gone says nothing new was sent and asks again`, async () => {
    const app = setup(kind, { confirm: async () => { throw new Error('reset'); } });
    await app.resolve();
    await app.press('Registrar movimiento');
    app.store.clear();
    await app.press('Reintentar');
    assert.match(app.screen(), /No se envió nada nuevo: ya no hay una solicitud guardada/);
    assert.equal(app.sent('confirm').length, 1);
    await app.press('Volver a consultar');
    assert.equal(app.sent('preview').length, 2);
  });

  test(`${kind}: leaving the screen during confirm drops the sheet and keeps only the exact retry`, async () => {
    let release;
    const app = setup(kind, { confirm: () => new Promise(resolve => { release = resolve; }) });
    await app.resolve();
    const submitted = app.button('Registrar movimiento').props.onPress();
    await flush();
    const lists = app.listCalls();
    app.h.blur();
    assert.equal(app.button('Cerrar revisión'), undefined);
    await app.open();
    await app.press('Resolver revisión');
    await app.press('Reintentar');
    assert.match(app.screen(), /No se envió nada nuevo: la solicitud anterior todavía se está enviando/);
    release([200, { action: 'register', transaction_id: 31, receipt_id: 'late' }]);
    await submitted;
    await flush();
    assert.doesNotMatch(app.screen(), /Movimiento registrado/);
    assert.equal(app.posted.length, 0);
    assert.equal(app.sent('confirm').length, 1);
    assert.notDeepEqual([...app.store.values()], ['null']);
    if (kind === 'history') assert.equal(app.listCalls(), lists);
  });

  test(`${kind}: permission withdrawn before confirming or retrying sends nothing`, async () => {
    const server = 'http://offline.invalid/api';
    const first = setup(kind, { server });
    await first.resolve();
    first.revoke();
    const register = first.button('Registrar movimiento');
    if (register) await first.press('Registrar movimiento');
    assert.deepEqual(first.sent('confirm'), []);
    if (kind === 'history') assert.match(first.screen(), /permiso HTTP guardado para esta cuenta no está disponible/);

    const retried = setup(kind, { server, confirm: async () => { throw new Error('reset'); } });
    await retried.resolve();
    await retried.press('Registrar movimiento');
    const saved = retried.store.size;
    retried.revoke();
    const retry = retried.button('Reintentar');
    if (retry) await retried.press('Reintentar');
    assert.equal(retried.sent('confirm').length, 1);
    if (kind === 'history') {
      assert.match(retried.screen(), /No se envió nada nuevo: el permiso HTTP/);
      assert.equal(retried.store.size, saved - 1, 'only the consent was removed');
    } else assert.equal(retry, undefined, 'revoking closes the sheet');
  });

  test(`${kind}: a secure storage write failure sends nothing`, async () => {
    for (const write of ['throws', 'ignored']) {
      const app = setup(kind, { faults: { write } });
      await app.resolve();
      await app.press('Registrar movimiento');
      assert.match(app.screen(), /no se envió nada/);
      assert.deepEqual(app.sent('confirm'), []);
      assert.ok(app.button('Volver a consultar'));
    }
  });
}

test('history: the resolution hint is not repeated by the diagnostic', async () => {
  const diagnostic = { classification: 'no_detectable_difference', differing_field_names: [],
    safe_next_action: 'review_required_historical_conflict_unresolved', historical_evidence_verified: true };
  const app = setup('history', { events: [{ ...conflicted, first_seen_difference: diagnostic }] });
  await app.open();
  assert.equal(app.screen().match(/Usa «Resolver revisión»/g).length, 1);
});

test('review diagnostics point to «Resolver revisión»; confirmation wording is only for ready events', () => {
  const { p2pConflictDiagnosticAction: action } = loader()('services/binanceP2pConflictReview.ts');
  assert.equal(action('equivalent_representation', true, 'ready'), 'Puedes ayudar a confirmar este movimiento.');
  assert.doesNotMatch(action('equivalent_representation', true, 'review'), /confirmar|Resolver revisión/);
  for (const classification of ['equivalent_representation', 'no_detectable_difference', 'insufficient_evidence',
    'financial_difference', 'non_monetary_difference']) {
    const copy = action(classification, true, 'review', true);
    assert.match(copy, /«Resolver revisión»/);
    assert.doesNotMatch(copy, /confirmar|sin registrarlo de nuevo|pendiente|Compara|Verifica/);
  }
});

const service = () => loader({ '@/api/apiClient': { __esModule: true, default: {} }, 'expo-secure-store': {} })
  ('services/binanceP2pResolution.ts');

test('the preview response is validated strictly and keeps money as strings', () => {
  const { parseResolutionPreview } = service();
  const parsed = parseResolutionPreview(previewBody({ candidates: [transfer, bankIncome] }));
  assert.deepEqual(plain(parsed), previewBody({ candidates: [transfer, bankIncome] }));
  const others = [partial, manualIncome, manualExpense];
  assert.deepEqual(plain(parseResolutionPreview(previewBody({ candidates: others })).candidates), others);
  assert.equal(parseResolutionPreview(previewBody({ candidates: [transfer, { kind: 'future_kind' }] })).candidates.length, 2);
  assert.ok(parseResolutionPreview(previewBody({ proposal: null, can_register: false, blockers: ['order_not_found'] })));
  assert.ok(parseResolutionPreview(blocked(['order_not_found'], { fingerprint: null, differences: [] })));
  const invalid = [null, [], {}, previewBody({ fingerprint: '' }), previewBody({ fingerprint: null }),
    blocked(['order_not_found'], { fingerprint: null }),
    blocked(['order_not_found'], { fingerprint: null, differences: [], candidates: [transfer] }), previewBody({ settings_revision: '3' }),
    previewBody({ settings_revision: -1 }), previewBody({ proposal: null }),
    previewBody({ proposal: { ...proposal, fiat_amount: 1000 } }), previewBody({ proposal: { ...proposal, fee: '1e3' } }),
    previewBody({ proposal: { ...proposal, timestamp: 'ayer' } }), previewBody({ proposal: { ...proposal, destination_account: null } }),
    previewBody({ differences: [{ field: 'secret', first_seen: '1', current: '2' }] }),
    previewBody({ differences: [{ field: 'amount', first_seen: 1, current: '2' }] }),
    previewBody({ can_register: false }), previewBody({ blockers: ['order_not_found'] }),
    previewBody({ candidates: [transfer, transfer] }), previewBody({ candidates: [{ ...partial, amount: 10 }] }),
    previewBody({ candidates: [{ ...transfer, transaction_fingerprint: '' }] }),
    previewBody({ candidates: [{ ...transfer, amount: 10 }] }), previewBody({ candidates: null })];
  for (const payload of invalid) assert.equal(parseResolutionPreview(payload), null, JSON.stringify(payload));
});

test('every blocker and conflict code has its own Spanish sentence and unknown codes are safe', () => {
  const { resolutionMessage } = service();
  const fallback = resolutionMessage('brand_new_code');
  assert.match(fallback, /no se puede resolver/i);
  assert.equal(resolutionMessage('toString'), fallback);
  const messages = CODES.map(code => resolutionMessage(code));
  assert.equal(new Set([...messages, fallback]).size, CODES.length + 1);
  for (const [index, message] of messages.entries()) {
    assert.equal(message.includes(CODES[index]), false);
    assert.match(message, /\.$/);
  }
});

test('a receipt that does not match the request stays uncertain and keeps the saved request', async () => {
  for (const receipt of [{ action: 'link', transaction_id: 31, receipt_id: 'r' }, { action: 'register', transaction_id: 0, receipt_id: 'r' },
    { action: 'register', transaction_id: 31, receipt_id: ' ' }, {}]) {
    const app = setup('history', { confirm: async () => [200, receipt] });
    await app.resolve();
    await app.press('Registrar movimiento');
    assert.ok(app.button('Reintentar'), JSON.stringify(receipt));
    assert.equal(app.posted.length, 0);
    assert.notDeepEqual([...app.store.values()], ['null']);
  }
});
