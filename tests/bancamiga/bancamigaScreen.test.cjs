const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { previewHarness, elements, text, root, flatList, footerOf, headerOf,
  screenElements, screenText, byType, byLabel, button, alertNodes, pageRows, renderedRow } = require('./bancamigaPreviewHarness.cjs');

const tick = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const row = (index, overrides = {}) => ({
  line: index + 3,
  reference: `REF-${index}`,
  occurred_at: '2025-01-31T14:05:06',
  description: `Pago ${index}`,
  debit: '1234.5600',
  credit: null,
  balance: '10000.00',
  ...overrides,
});

const candidate = (overrides = {}) => ({
  id: '91',
  kind: 'income',
  occurred_at: '2025-01-31T14:05:06+00:00',
  amount: '1234.5600',
  currency: 'VES',
  ...overrides,
});

const result = ({ rows = [row(0)], issues = [], file = {}, account = {}, reconciliation } = {}) => ({
  account: { id: '42', name: 'Bancamiga VES', currency: 'VES', ...account },
  file: {
    name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: rows.length,
    accepted_rows: rows.length, rejected_rows: issues.length, truncated: false, ...file,
  },
  rows,
  issues,
  ...(reconciliation === undefined ? {} : { reconciliation }),
});

function setup({ accountId = '42', user = { id: 7, authenticated: true }, isLoading = false, origin = 'https://offline.invalid/api', syntheticOrigin = null, isDev = false } = {}) {
  const state = {
    origin,
    syntheticOrigin,
    auth: { user, isLoading },
    pickerResult: { canceled: true, assets: null },
    pickerCalls: [],
    validationError: null,
    serviceCalls: [],
    syntheticCalls: [],
    deferreds: [],
    screen: 'entry',
    resultToken: null,
  };
  class FakePreviewError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  const boundaries = {
    '@/contexts/AuthContext': { useAuth: () => state.auth },
    'react-native': {
      View: 'View',
      ScrollView: 'ScrollView',
      FlatList: 'FlatList',
      TouchableOpacity: 'TouchableOpacity',
      Switch: 'Switch',
      ActivityIndicator: 'ActivityIndicator',
      Text: 'Text',
      Image: 'Image',
      Alert: { alert: () => {} },
      Platform: { OS: 'android' },
    },
    'expo-document-picker': {
      getDocumentAsync: async options => { state.pickerCalls.push(options); return state.pickerResult; },
    },
    '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries: async () => {} }) },
    '@/services/financeService': {
      financeService: {
        getAccount: async id => ({ id, name: 'Bancamiga VES', currency_detail: { code: 'VES', name: 'Bolívar', symbol: 'Bs' } }),
      },
    },
    '@/services/bancamigaPreviewService': {
      BANCAMIGA_PREVIEW_MAX_BYTES: 2 * 1024 * 1024,
      BANCAMIGA_PREVIEW_MAX_ROWS: 5000,
      getBancamigaPreviewOrigin: () => state.origin,
      getBancamigaSyntheticPreviewOrigin: () => state.syntheticOrigin,
      toBancamigaPickedFile: asset => asset ? { ...asset, browserFile: asset.browserFile ?? null } : null,
      validateBancamigaPickedFile: () => state.validationError,
      fetchBancamigaPreview: (scope, file, options) => {
        state.serviceCalls.push({ scope, file, options });
        const request = state.deferreds.shift();
        if (!request) throw new Error('unexpected preview call');
        return request.promise;
      },
      fetchBancamigaSyntheticPreview: (scope, options) => {
        state.syntheticCalls.push({ scope, options });
        const request = state.deferreds.shift();
        if (!request) throw new Error('unexpected synthetic preview call');
        return request.promise;
      },
      BancamigaPreviewError: FakePreviewError,
    },
    '@/services/bancamigaConfirmationService': {
      confirmBancamigaStatement: () => { throw new Error('unexpected confirmation call'); },
      BancamigaConfirmationError: class extends Error {},
    },
  };
  const harness = previewHarness({
    accountId,
    expand: ['AcceptedRow', 'RowReconciliation', 'HistoryPagination'],
    confirmation: { boundaries, globals: { __DEV__: isDev === true } },
  });
  const Entry = harness.load('app/accounts/bancamiga/preview/[id].tsx').default;
  const Result = harness.load('app/accounts/bancamiga/result/[token].tsx').default;
  return { harness, Entry, Result, state };
}

function render(ctx) {
  if (ctx.state.screen === 'result' && ctx.state.resultToken) {
    ctx.harness.setParams({ token: ctx.state.resultToken });
    // The layer renders once and its mount/reset effects run; the second pass shows the
    // post-effect state, exactly what the next frame shows on a device.
    ctx.harness.render('result', ctx.Result, {});
    ctx.harness.focus();
    const tree = ctx.harness.render('result', ctx.Result, {});
    ctx.harness.focus();
    return tree;
  }
  ctx.harness.setParams({ id: ctx.harness.getId() });
  const tree = ctx.harness.render('entry', ctx.Entry, {});
  ctx.harness.focus();
  return tree;
}

const resultPushes = ctx => ctx.harness.calls
  .filter(call => call.push && typeof call.push === 'object' && String(call.push.pathname || '').includes('/accounts/bancamiga/result/'))
  .map(call => call.push);

// The read screen only starts the load; the preview lives in its own pushed layer.
function enterResult(ctx) {
  const pushed = resultPushes(ctx);
  assert.ok(pushed.length, 'a valid read opens the result layer');
  ctx.state.resultToken = pushed[pushed.length - 1].params.token;
  ctx.state.screen = 'result';
}

const entryScreen = ctx => { ctx.state.screen = 'entry'; return render(ctx); };

const candidateToggle = (tree, index) => elements(renderedRow(tree, index))
  .find(node => typeof node.props?.accessibilityLabel === 'string' && /^(Ver|Ocultar) coincidencias/.test(node.props.accessibilityLabel));
const toggleCandidates = (ctx, tree, index) => {
  const toggle = candidateToggle(tree, index);
  assert.ok(toggle, `row ${index} exposes a candidate toggle`);
  toggle.props.onPress();
  return render(ctx);
};

async function pickValidFile(ctx) {
  ctx.state.screen = 'entry';
  ctx.state.pickerResult = { canceled: false, assets: [{ name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1' }] };
  let tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  tree = render(ctx);
  assert.ok(button(tree, 'Leer vista previa'));
  assert.equal(button(tree, 'Leer vista previa').props.disabled, false);
  return tree;
}

async function loadPreview(ctx, payload) {
  const request = deferred();
  ctx.state.deferreds.push(request);
  let tree = entryScreen(ctx);
  const pending = button(tree, 'Leer vista previa').props.onPress();
  request.resolve(payload);
  await pending;
  await tick();
  render(ctx);
  enterResult(ctx);
  return render(ctx);
}

test('account screen shows the pinned account and requires an explicit pick and preview', async () => {
  const ctx = setup();
  let tree = render(ctx);
  assert.match(screenText(tree), /Cuenta #42/);
  assert.match(screenText(tree), /solo lectura/);
  assert.ok(button(tree, 'Seleccionar archivo CSV'));
  assert.equal(button(tree, 'Leer vista previa').props.disabled, true);
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Bancamiga VES/);
  assert.equal(ctx.state.serviceCalls.length, 0);
});

test('document picker is single-file CSV without copying the user source', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  assert.equal(ctx.state.pickerCalls.length, 1);
  const options = ctx.state.pickerCalls[0];
  assert.equal(options.copyToCacheDirectory, false);
  assert.equal(options.multiple, false);
  assert.ok(options.type.includes('text/csv'));
  assert.equal(ctx.state.serviceCalls.length, 0);
});

test('canceling the picker and invalid files stay in safe empty states', async () => {
  const ctx = setup();
  let tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /No se seleccionó ningún archivo/);

  ctx.state.validationError = 'Selecciona un archivo con extensión .csv.';
  ctx.state.pickerResult = { canceled: false, assets: [{ name: 'movements.txt', size: 184, uri: 'content://1' }] };
  tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  tree = render(ctx);
  assert.equal(alertNodes(tree).length, 1);
  assert.match(text(alertNodes(tree)[0]), /extensión \.csv/);
  assert.equal(ctx.state.serviceCalls.length, 0);
});

test('loading and a compact summary keep the counts, issues and truncation readable', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const request = deferred();
  ctx.state.deferreds.push(request);
  const rows = Array.from({ length: 5000 }, (_, index) => row(index));
  const issues = [
    { line: 5002, code: 'invalid_credit', message: 'El crédito no es un importe decimal válido.' },
    { line: 5003, code: 'issues_truncated', message: 'Hay más de 200 filas con errores; se muestran solo las primeras 200.' },
  ];

  let tree = render(ctx);
  const pending = button(tree, 'Leer vista previa').props.onPress();
  tree = render(ctx);
  assert.doesNotMatch(screenText(tree), /Leyendo/,
    'the CSV read action no longer prints separate loading copy');
  assert.equal(screenElements(tree).some(node => node.type === 'ActivityIndicator'), false,
    'no spinner lives outside the button');
  const reading = button(tree, 'Leer vista previa');
  assert.equal(reading.props.loading, true, 'the loader stays inside the read button');
  assert.equal(reading.props.title, 'Leer vista previa', 'the button keeps its static title');
  assert.equal(reading.props.accessibilityLabel, 'Leer la vista previa del archivo seleccionado',
    'the button keeps its static accessibility label');
  assert.equal(reading.props.accessibilityRole, 'button');
  assert.ok(button(tree, 'Cancelar vista previa'));
  assert.equal(ctx.state.serviceCalls.length, 1);
  assert.equal(ctx.state.serviceCalls[0].scope.accountId, '42');
  assert.equal(ctx.state.serviceCalls[0].scope.userId, '7');
  assert.equal(ctx.state.serviceCalls[0].scope.serverUrl, 'https://offline.invalid/api');
  assert.equal(ctx.state.serviceCalls[0].file.name, 'statement.csv');

  request.resolve(result({ rows, issues, file: { data_rows: 5002, accepted_rows: 5000, rejected_rows: 2, truncated: true } }));
  await pending;
  await tick();
  enterResult(ctx);
  tree = render(ctx);
  const summary = screenText(tree);
  assert.match(summary, /Resumen de la lectura/);
  assert.match(summary, /Filas de datos/);
  assert.match(summary, /Aceptadas/);
  assert.match(summary, /Rechazadas/);
  assert.match(summary, /5002/);
  assert.match(summary, /5000/);
  assert.match(summary, /Filas que necesitan revisión/);
  assert.match(summary, /Vista previa parcial/);
  assert.match(summary, /Línea 5002/);
  assert.match(summary, /El crédito no es un importe decimal válido/);
  assert.match(summary, /Hay más de 200 filas con errores/);
  assert.match(summary, /límite de 5000 filas/);
  assert.equal(/Guardar|Registrar|Confirmar|Nuevo Movimiento|Vincular/.test(summary), false);
});

test('accepted rows use the Binance/History card structure with exact amounts and accessible labels', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0),
    row(1, { debit: null, credit: '25.50', balance: '1025.50' }),
  ];
  const tree = await loadPreview(ctx, result({ rows, file: { data_rows: 2, accepted_rows: 2, rejected_rows: 0 } }));

  assert.equal(pageRows(tree).length, 2);
  const debitRow = renderedRow(tree, 0);
  assert.match(text(debitRow), /Pago 0/);
  assert.match(text(debitRow), /Línea 3 · REF-0/);
  assert.match(text(debitRow), /31\/01\/2025 14:05:06/);
  assert.match(text(debitRow), /-1\.234,56 Bs/);
  assert.match(text(debitRow), /Saldo: 10\.000,00 Bs/);
  const debitAmount = elements(debitRow).find(node => text(node) === '-1.234,56 Bs');
  assert.ok(debitAmount, 'the debit amount is shown with the project money convention');
  assert.match(debitAmount.props.className, /text-rose-400/);

  const creditRow = renderedRow(tree, 1);
  assert.match(text(creditRow), /\+25,50 Bs/);
  assert.match(text(creditRow), /Saldo: 1\.025,50 Bs/);
  const creditAmount = elements(creditRow).find(node => text(node) === '+25,50 Bs');
  assert.match(creditAmount.props.className, /text-emerald-400/);

  const label = elements(debitRow).find(node => typeof node.props.accessibilityLabel === 'string' && /Línea 3/.test(node.props.accessibilityLabel));
  assert.ok(label, 'the row exposes an accessible text description');
  assert.match(label.props.accessibilityLabel, /débito 1\.234,56 Bs/);
  assert.match(label.props.accessibilityLabel, /saldo 10\.000,00 Bs/);
  assert.doesNotMatch(text(debitRow), /1234\.5600|10000\.00/);
});

test('a complete scan shows a compact P2P badge and reveals facts only after one tap', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [row(0, { description: 'Pago móvil', debit: '1234.5600', credit: null })];
  let tree = await loadPreview(ctx, result({ rows, reconciliation: {
    complete: true,
    rows: [{ line: 3, candidate_count: 1, candidates: [candidate({ kind: 'binance_p2p' })] }],
  } }));

  let rowText = text(renderedRow(tree, 0));
  assert.match(rowText, /Posible P2P de Binance/);
  assert.match(rowText, /Ver coincidencias/);
  assert.doesNotMatch(rowText, /31\/01\/2025 10:05|Sugerencia de solo lectura/);
  assert.doesNotMatch(rowText, /Sin coincidencia/);

  tree = toggleCandidates(ctx, tree, 0);
  rowText = text(renderedRow(tree, 0));
  assert.match(rowText, /P2P de Binance/);
  assert.match(rowText, /31\/01\/2025 10:05/);
  assert.match(rowText, /1\.234,56 Bs/);
  assert.match(rowText, /Ocultar coincidencias/);
  const screen = `${screenText(tree)} ${rowText}`;
  assert.doesNotMatch(screen, /Vincular|Registrar|ya está registrado|asociación automática|misma operación|novedad/i);
  assert.equal(/Guardar|Confirmar/.test(screen), false);

  tree = toggleCandidates(ctx, tree, 0);
  assert.doesNotMatch(text(renderedRow(tree, 0)), /31\/01\/2025 10:05/);
});

test('matched expense and income candidates stay compact and distinct from P2P suggestions', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { description: 'Pago móvil', debit: '100.00', credit: null }),
    row(1, { description: 'Depósito', debit: null, credit: '200.00', balance: '10200.00' }),
  ];
  let tree = await loadPreview(ctx, result({ rows, reconciliation: {
    complete: true,
    rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ kind: 'expense', amount: '100.00' })] },
      { line: 4, candidate_count: 1, candidates: [candidate({ id: '92', kind: 'income', amount: '200.00' })] },
    ],
  } }));

  let collapsed = `${text(renderedRow(tree, 0))} ${text(renderedRow(tree, 1))}`;
  assert.equal((collapsed.match(/Posible coincidencia/g) ?? []).length, 2);
  assert.equal((collapsed.match(/Ver coincidencias/g) ?? []).length, 2);
  assert.doesNotMatch(collapsed, /Gasto|Ingreso|Sin coincidencia/);

  tree = toggleCandidates(ctx, tree, 0);
  tree = toggleCandidates(ctx, tree, 1);
  const expanded = `${text(renderedRow(tree, 0))} ${text(renderedRow(tree, 1))}`;
  assert.match(expanded, /Gasto/);
  assert.match(expanded, /Ingreso/);
  assert.doesNotMatch(expanded, /P2P/);
  assert.doesNotMatch(expanded, /Sin coincidencia/);
});

test('a complete scan without candidates shows the movement direction as Sin coincidencia', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { description: 'Pago móvil', debit: '100.00', credit: null }),
    row(1, { description: 'Depósito', debit: null, credit: '200.00', balance: '10200.00' }),
  ];
  const tree = await loadPreview(ctx, result({ rows, reconciliation: {
    complete: true,
    rows: [
      { line: 3, candidate_count: 0, candidates: [] },
      { line: 4, candidate_count: 0, candidates: [] },
    ],
  } }));

  const screen = `${text(renderedRow(tree, 0))} ${text(renderedRow(tree, 1))}`;
  assert.match(screen, /Sin coincidencia · Salida/);
  assert.match(screen, /Sin coincidencia · Entrada/);
  assert.doesNotMatch(screen, /Posible coincidencia|P2P de Binance|Ver coincidencias/);
  assert.doesNotMatch(screen, /Vincular|Registrar|ya está registrado/i);
});

test('several candidates show the exact count collapsed and every read-only fact after one tap', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [row(0, { description: 'Pago móvil', debit: '1234.5600', credit: null })];
  const candidates = [
    candidate({ id: '91', kind: 'income', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600' }),
    candidate({ id: '92', kind: 'expense', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600' }),
    candidate({ id: '93', kind: 'transfer', occurred_at: '2025-02-01T03:00:00+00:00', amount: '1234.5600' }),
    candidate({ id: '94', kind: 'binance_p2p', occurred_at: '2025-01-31T03:00:00+00:00', amount: '1234.5600' }),
    candidate({ id: '95', kind: 'income', occurred_at: '2025-02-01T14:05:06+00:00', amount: '1234.5600' }),
  ];
  let tree = await loadPreview(ctx, result({ rows, reconciliation: {
    complete: true,
    rows: [{ line: 3, candidate_count: 9, candidates }],
  } }));

  let rowText = text(renderedRow(tree, 0));
  assert.match(rowText, /Varias coincidencias · 9/);
  assert.match(rowText, /Ver coincidencias/);
  assert.doesNotMatch(rowText, /Se muestran|31\/01\/2025 10:05/);

  tree = toggleCandidates(ctx, tree, 0);
  rowText = text(renderedRow(tree, 0));
  assert.match(rowText, /Varias coincidencias · 9/);
  assert.match(rowText, /Se muestran 5 de 9/);
  assert.match(rowText, /Ingreso/);
  assert.match(rowText, /Gasto/);
  assert.match(rowText, /Transferencia/);
  assert.match(rowText, /P2P de Binance/);
  assert.match(rowText, /31\/01\/2025 10:05/);
  assert.match(rowText, /30\/01\/2025 23:00/);
  assert.doesNotMatch(rowText, /Sin coincidencia/);
});

test('absent or incomplete reconciliation stays unavailable and never becomes no matches', async () => {
  const absent = setup();
  await pickValidFile(absent);
  let tree = await loadPreview(absent, result({ rows: [row(0)] }));
  assert.match(screenText(tree), /Comparación no disponible/);
  assert.doesNotMatch(screenText(tree), /Sin coincidencia|Posible coincidencia|P2P de Binance/);
  assert.equal(candidateToggle(tree, 0), undefined);

  const incomplete = setup();
  await pickValidFile(incomplete);
  tree = await loadPreview(incomplete, result({ rows: [row(0)], reconciliation: {
    complete: false,
    rows: [{ line: 3, candidate_count: 1, candidates: [candidate({ kind: 'binance_p2p' })] }],
  } }));
  assert.match(screenText(tree), /Comparación no disponible/);
  assert.doesNotMatch(screenText(tree), /Sin coincidencia|Posible coincidencia|P2P de Binance/);
  assert.equal(candidateToggle(tree, 0), undefined);
});

test('candidate summaries keep the existing 20-row pagination without refetching', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = Array.from({ length: 45 }, (_, index) => row(index));
  const reconciliation = {
    complete: true,
    rows: rows.map((entry, index) => ({
      line: entry.line,
      candidate_count: index === 0 ? 2 : 1,
      candidates: index === 0
        ? [candidate({ id: '91', kind: 'income' }), candidate({ id: '92', kind: 'expense' })]
        : [candidate({ id: String(100 + index), kind: index % 2 ? 'expense' : 'income' })],
    })),
  };
  let tree = await loadPreview(ctx, result({ rows, reconciliation }));

  assert.equal(ctx.state.serviceCalls.length, 1, 'candidate rendering never refetches');
  assert.equal(pageRows(tree).length, 20);
  assert.match(screenText(tree), /Mostrando 1–20 de 45 filas aceptadas/);
  assert.match(text(renderedRow(tree, 0)), /Varias coincidencias · 2/);
  assert.match(text(renderedRow(tree, 0)), /Ver coincidencias/);
  assert.match(text(renderedRow(tree, 1)), /Posible coincidencia/);
  assert.doesNotMatch(text(renderedRow(tree, 0)), /31\/01\/2025 10:05/);

  byLabel(tree, 'Página siguiente').props.onPress();
  tree = render(ctx);
  assert.equal(pageRows(tree).length, 20);
  assert.match(screenText(tree), /Mostrando 21–40 de 45 filas aceptadas/);
  assert.match(text(renderedRow(tree, 0)), /REF-20/);
  assert.match(text(renderedRow(tree, 19)), /REF-39/);
  assert.equal(ctx.state.serviceCalls.length, 1);
});

test('candidate expansion starts collapsed and resets on page change, new preview and session', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = Array.from({ length: 25 }, (_, index) => row(index));
  const reconciliation = {
    complete: true,
    rows: rows.map((entry, index) => ({
      line: entry.line,
      candidate_count: 1,
      candidates: [candidate({ id: String(100 + index), kind: 'income' })],
    })),
  };
  let tree = await loadPreview(ctx, result({ rows, reconciliation }));
  assert.doesNotMatch(text(renderedRow(tree, 0)), /31\/01\/2025 10:05/);

  tree = toggleCandidates(ctx, tree, 0);
  assert.match(text(renderedRow(tree, 0)), /31\/01\/2025 10:05/);

  byLabel(tree, 'Página siguiente').props.onPress();
  tree = render(ctx);
  assert.equal(pageRows(tree)[0].line, 23);
  assert.doesNotMatch(text(renderedRow(tree, 0)), /31\/01\/2025 10:05/);

  byLabel(tree, 'Página anterior').props.onPress();
  tree = render(ctx);
  assert.equal(pageRows(tree)[0].line, 3);
  assert.doesNotMatch(text(renderedRow(tree, 0)), /31\/01\/2025 10:05/);

  tree = toggleCandidates(ctx, tree, 0);
  assert.match(text(renderedRow(tree, 0)), /31\/01\/2025 10:05/);
  const request = deferred();
  ctx.state.deferreds.push(request);
  tree = entryScreen(ctx);
  const pending = button(tree, 'Leer vista previa').props.onPress();
  request.resolve(result({ rows, reconciliation }));
  await pending;
  await tick();
  render(ctx);
  enterResult(ctx);
  tree = render(ctx);
  assert.doesNotMatch(text(renderedRow(tree, 0)), /31\/01\/2025 10:05/);

  tree = toggleCandidates(ctx, tree, 0);
  assert.match(text(renderedRow(tree, 0)), /31\/01\/2025 10:05/);
  ctx.state.auth = { user: { id: 8, authenticated: true }, isLoading: false };
  entryScreen(ctx);
  tree = entryScreen(ctx);
  assert.equal(flatList(tree), undefined, 'a session change drops the open read');
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);
  await pickValidFile(ctx);
  const restored = await loadPreview(ctx, result({ rows, reconciliation }));
  assert.doesNotMatch(text(renderedRow(restored, 0)), /31\/01\/2025 10:05/);
});

test('an empty preview and a request error are explicit accessible states', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const emptyRequest = deferred();
  ctx.state.deferreds.push(emptyRequest);
  let tree = render(ctx);
  let pending = button(tree, 'Leer vista previa').props.onPress();
  emptyRequest.resolve(result({ rows: [], issues: [{ line: 3, code: 'invalid_date', message: 'La fecha no es válida (dd/mm/aa).' }], file: { data_rows: 1, accepted_rows: 0, rejected_rows: 1 } }));
  await pending;
  await tick();
  enterResult(ctx);
  tree = render(ctx);
  assert.match(screenText(tree), /No se encontraron filas aceptadas/);
  assert.equal(pageRows(tree).length, 0);
  assert.equal(byLabel(tree, 'Página siguiente'), undefined, 'an empty preview has no pagination controls');

  const failedRequest = deferred();
  ctx.state.deferreds.push(failedRequest);
  tree = entryScreen(ctx);
  pending = button(tree, 'Leer vista previa').props.onPress();
  failedRequest.reject(new Error('No se pudo obtener la vista previa.'));
  await pending;
  await tick();
  tree = render(ctx);
  assert.equal(alertNodes(tree).length, 1);
  assert.match(text(alertNodes(tree)[0]), /No se pudo obtener la vista previa/);
});

test('canceling aborts the request and a stale response never replaces the new preview', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const first = deferred();
  const second = deferred();
  ctx.state.deferreds.push(first);
  let tree = render(ctx);
  const firstPending = button(tree, 'Leer vista previa').props.onPress();
  tree = render(ctx);
  assert.equal(ctx.state.serviceCalls[0].options.signal.aborted, false);

  await button(tree, 'Cancelar vista previa').props.onPress();
  await tick();
  assert.equal(ctx.state.serviceCalls[0].options.signal.aborted, true);
  tree = render(ctx);
  assert.match(screenText(tree), /Vista previa cancelada/);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);

  ctx.state.deferreds.push(second);
  const secondPending = button(tree, 'Leer vista previa').props.onPress();
  assert.equal(ctx.state.serviceCalls.length, 2);
  first.resolve(result({ rows: [row(0)], file: { data_rows: 1, accepted_rows: 1, rejected_rows: 0 } }));
  await firstPending;
  await tick();
  tree = render(ctx);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);

  second.resolve(result({ rows: [row(1, { description: 'Segunda vista' })], file: { data_rows: 1, accepted_rows: 1, rejected_rows: 0 } }));
  await secondPending;
  await tick();
  enterResult(ctx);
  tree = render(ctx);
  assert.match(screenText(tree), /Filas aceptadas/);
  assert.equal(pageRows(tree).length, 1);
  assert.match(text(renderedRow(tree, 0)), /Segunda vista/);
});

test('accepted rows are paginated in stable 20-row pages without losing data', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = Array.from({ length: 45 }, (_, index) => row(index));
  let tree = await loadPreview(ctx, result({ rows, file: { data_rows: 45, accepted_rows: 45, rejected_rows: 0 } }));

  assert.equal(ctx.state.serviceCalls.length, 1, 'pagination never refetches');
  assert.equal(pageRows(tree).length, 20);
  assert.match(screenText(tree), /Página\s+1\s+\/\s+3/);
  assert.match(screenText(tree), /Mostrando 1–20 de 45 filas aceptadas/);
  assert.match(text(renderedRow(tree, 0)), /REF-0/);
  assert.match(text(renderedRow(tree, 19)), /REF-19/);
  assert.equal(byLabel(tree, 'Página anterior').props.disabled, true);
  assert.equal(byLabel(tree, 'Página siguiente').props.disabled, false);

  byLabel(tree, 'Página siguiente').props.onPress();
  tree = render(ctx);
  assert.equal(pageRows(tree).length, 20);
  assert.match(screenText(tree), /Página\s+2\s+\/\s+3/);
  assert.match(screenText(tree), /Mostrando 21–40 de 45 filas aceptadas/);
  assert.match(text(renderedRow(tree, 0)), /REF-20/);
  assert.match(text(renderedRow(tree, 19)), /REF-39/);
  assert.equal(byLabel(tree, 'Página anterior').props.disabled, false);
  assert.equal(byLabel(tree, 'Página siguiente').props.disabled, false);

  byLabel(tree, 'Página siguiente').props.onPress();
  tree = render(ctx);
  assert.equal(pageRows(tree).length, 5);
  assert.match(screenText(tree), /Página\s+3\s+\/\s+3/);
  assert.match(screenText(tree), /Mostrando 41–45 de 45 filas aceptadas/);
  assert.match(text(renderedRow(tree, 0)), /REF-40/);
  assert.match(text(renderedRow(tree, 4)), /REF-44/);
  assert.equal(byLabel(tree, 'Página siguiente').props.disabled, true);

  byLabel(tree, 'Página anterior').props.onPress();
  tree = render(ctx);
  assert.match(screenText(tree), /Página\s+2\s+\/\s+3/);
  assert.match(text(renderedRow(tree, 0)), /REF-20/);

  byLabel(tree, 'Página anterior').props.onPress();
  tree = render(ctx);
  assert.match(screenText(tree), /Página\s+1\s+\/\s+3/);
  assert.match(text(renderedRow(tree, 0)), /REF-0/);
  assert.equal(pageRows(tree).length, 20);
  assert.equal(ctx.state.serviceCalls.length, 1);
});

test('a new preview, a new upload and a scope change reset pagination to the first page', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const firstRows = Array.from({ length: 45 }, (_, index) => row(index));
  let tree = await loadPreview(ctx, result({ rows: firstRows, file: { data_rows: 45, accepted_rows: 45, rejected_rows: 0 } }));
  byLabel(tree, 'Página siguiente').props.onPress();
  tree = render(ctx);
  assert.match(screenText(tree), /Página\s+2\s+\/\s+3/);

  tree = await pickValidFile(ctx);
  assert.equal(flatList(tree), undefined, 'a new file selection drops the previous preview');
  tree = await loadPreview(ctx, result({ rows: firstRows.slice(0, 30) }));
  assert.match(screenText(tree), /Página\s+1\s+\/\s+2/);
  assert.match(text(renderedRow(tree, 0)), /REF-0/);

  byLabel(tree, 'Página siguiente').props.onPress();
  tree = render(ctx);
  assert.match(screenText(tree), /Página\s+2\s+\/\s+2/);

  const second = deferred();
  ctx.state.deferreds.push(second);
  tree = entryScreen(ctx);
  const pending = button(tree, 'Leer vista previa').props.onPress();
  second.resolve(result({ rows: firstRows.slice(0, 25) }));
  await pending;
  await tick();
  enterResult(ctx);
  tree = render(ctx);
  assert.match(screenText(tree), /Página\s+1\s+\/\s+2/);
  assert.match(text(renderedRow(tree, 0)), /REF-0/);

  byLabel(tree, 'Página siguiente').props.onPress();
  tree = render(ctx);
  assert.match(screenText(tree), /Página\s+2\s+\/\s+2/);

  const staleToken = ctx.state.resultToken;
  ctx.harness.setId('43');
  tree = entryScreen(ctx);
  tree = entryScreen(ctx);
  assert.match(screenText(tree), /Cuenta #43/);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);
  assert.equal(flatList(tree), undefined);
  ctx.state.screen = 'result';
  ctx.state.resultToken = staleToken;
  assert.match(screenText(render(ctx)), /Vista previa no disponible/, 'the read of the previous account cannot be reopened');

  await pickValidFile(ctx);
  const restored = await loadPreview(ctx, result({ rows: firstRows.slice(0, 25) }));
  assert.match(screenText(restored), /Página\s+1\s+\/\s+2/);
  byLabel(restored, 'Página siguiente').props.onPress();
  const paged = render(ctx);
  assert.match(screenText(paged), /Página\s+2\s+\/\s+2/);
  ctx.state.auth = { user: { id: 8, authenticated: true }, isLoading: false };
  entryScreen(ctx);
  const sessionTree = entryScreen(ctx);
  assert.equal(/Filas aceptadas/.test(screenText(sessionTree)), false);
  assert.equal(flatList(sessionTree), undefined);

  const originCtx = setup();
  await pickValidFile(originCtx);
  const originRows = Array.from({ length: 25 }, (_, index) => row(index));
  let originTree = await loadPreview(originCtx, result({ rows: originRows }));
  byLabel(originTree, 'Página siguiente').props.onPress();
  originTree = render(originCtx);
  assert.match(screenText(originTree), /Página\s+2\s+\/\s+2/);
  originCtx.state.origin = 'https://other.invalid/api';
  entryScreen(originCtx);
  originTree = entryScreen(originCtx);
  assert.equal(/Filas aceptadas/.test(screenText(originTree)), false);
  assert.equal(flatList(originTree), undefined);
});

test('leaving the screen aborts the in-flight request', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const request = deferred();
  ctx.state.deferreds.push(request);
  let tree = render(ctx);
  button(tree, 'Leer vista previa').props.onPress();
  assert.equal(ctx.state.serviceCalls[0].options.signal.aborted, false);
  ctx.harness.unmount();
  assert.equal(ctx.state.serviceCalls[0].options.signal.aborted, true);
});

test('missing session blocks the picker and an invalid origin shows an actionable message without claiming HTTPS is required', async () => {
  const noSession = setup({ user: null });
  let tree = render(noSession);
  assert.match(screenText(tree), /Inicia sesión/);
  assert.equal(button(tree, 'Seleccionar archivo CSV').props.disabled, true);

  const insecure = setup({ origin: null });
  tree = render(insecure);
  assert.match(screenText(tree), /dirección del servidor/i);
  assert.doesNotMatch(screenText(tree), /requiere HTTPS/i);
  assert.equal(button(tree, 'Seleccionar archivo CSV').props.disabled, true);
});

test('a plain-HTTP configured server keeps the picker and preview usable with no connection warning', async () => {
  const ctx = setup({ origin: 'http://192.168.1.5:8000/api' });
  let tree = render(ctx);
  assert.doesNotMatch(screenText(tree), /requiere HTTPS/i);
  assert.doesNotMatch(screenText(tree), /sin cifrar|no está cifrada|Aviso:/i);
  assert.equal(alertNodes(tree).length, 0);
  const picker = button(tree, 'Seleccionar archivo CSV');
  assert.ok(picker);
  assert.equal(picker.props.disabled, false);

  tree = await pickValidFile(ctx);
  assert.ok(alertNodes(tree).length === 0);
  tree = await loadPreview(ctx, result({ rows: [row(0)], file: { data_rows: 1, accepted_rows: 1, rejected_rows: 0 } }));
  assert.match(screenText(tree), /Filas aceptadas/);
  assert.doesNotMatch(screenText(tree), /sin cifrar|no está cifrada/i);
});

test('no build shows a connection warning or connection diagnostics', async () => {
  for (const origin of ['http://192.168.1.5:8000/api', SYNTHETIC_ORIGIN]) {
    for (const isDev of [true, false]) {
      const ctx = setup({ origin, syntheticOrigin: isDev ? origin : null, isDev });
      const tree = render(ctx);
      const screen = screenText(tree);
      assert.doesNotMatch(screen, /Comprobar conexión|Diagnóstico de conexión|Servidor configurado|sin cifrar|no está cifrada/i, `no connection UI for ${origin} dev=${isDev}`);
      for (const label of ['Comprobar conexión']) assert.equal(button(tree, label), undefined);
      assert.equal(byLabel(tree, 'Comprobar si el servidor configurado recibe una petición sin sesión ni archivo'), undefined);
    }
  }
});

test('a demo HTTP config keeps the regular picker and exposes the synthetic action separately', async () => {
  const ctx = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN });
  let tree = render(ctx);
  const picker = button(tree, 'Seleccionar archivo CSV');
  assert.ok(picker, 'the regular picker is still available with a demo config');
  assert.equal(picker.props.disabled, false);
  const synthetic = button(tree, 'Probar con CSV sintético');
  assert.ok(synthetic, 'the credential-free synthetic action stays explicitly available');
  assert.equal(synthetic.props.disabled, false);
  assert.match(screenText(tree), /sin tu sesión|sin credenciales/i);
  assert.doesNotMatch(screenText(tree), /requiere HTTPS/i);
  assert.equal(alertNodes(tree).length, 0);
});

test('the preview layers have no logging, storage, telemetry, ledger or connection-diagnostic path', () => {
  const sources = [
    'app/accounts/bancamiga/preview/[id].tsx',
    'app/accounts/bancamiga/result/[token].tsx',
    'utils/bancamigaPreviewFlow.ts',
  ].map(relative => [relative, fs.readFileSync(path.join(root, relative), 'utf8')]);
  for (const [relative, source] of sources) {
    assert.equal(/console\.|AsyncStorage|SecureStore|localStorage|sessionStorage|telemetry/.test(source), false, relative);
    assert.equal(/transactionService|ENDPOINTS\.TRANSACTIONS|\/transactions|classification|dedup/i.test(source), false, relative);
    assert.equal(/Probe|probe|insecureTransport|sin cifrar|Diagnóstico de conexión|Servidor configurado/.test(source), false, relative);
  }
});

const SYNTHETIC_ORIGIN = 'http://100.64.5.7:8000/api';

test('a demo HTTP origin exposes the explicit synthetic action without opening the picker', async () => {
  const ctx = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN });
  let tree = render(ctx);
  assert.match(screenText(tree), /prueba sintética/i);
  assert.ok(button(tree, 'Seleccionar archivo CSV'), 'the regular picker remains available');
  assert.equal(alertNodes(tree).length, 0);

  const synthetic = button(tree, 'Probar con CSV sintético');
  assert.ok(synthetic, 'the synthetic demo action is explicit');
  assert.equal(synthetic.props.disabled, false);

  const request = deferred();
  ctx.state.deferreds.push(request);
  const pending = synthetic.props.onPress();
  tree = render(ctx);
  assert.doesNotMatch(screenText(tree), /Leyendo/,
    'the read action no longer prints separate loading copy');
  assert.equal(screenElements(tree).some(node => node.type === 'ActivityIndicator'), false,
    'no spinner lives outside the buttons');
  assert.equal(button(tree, 'Leer vista previa').props.loading, true,
    'the in-flight read shows its loader only inside the read button');
  assert.ok(button(tree, 'Cancelar vista previa'));

  assert.equal(ctx.state.syntheticCalls.length, 1);
  assert.equal(ctx.state.serviceCalls.length, 0);
  assert.equal(ctx.state.pickerCalls.length, 0);
  assert.equal(ctx.state.syntheticCalls[0].scope.accountId, '42');
  assert.equal(ctx.state.syntheticCalls[0].scope.userId, '7');
  assert.equal(ctx.state.syntheticCalls[0].scope.serverUrl, SYNTHETIC_ORIGIN);
  assert.equal(ctx.state.syntheticCalls[0].options.signal.aborted, false);

  request.resolve(result());
  await pending;
  await tick();
  enterResult(ctx);
  tree = render(ctx);
  assert.match(screenText(tree), /Filas aceptadas/);
  assert.equal(pageRows(tree).length, 1);
  assert.match(screenText(tree), /Página\s+1\s+\/\s+1/);
});

test('a demo config clears stale selections and previews on account, origin and session changes', async () => {
  const regular = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN });
  let tree = await pickValidFile(regular);
  assert.match(screenText(tree), /Archivo seleccionado/);

  regular.state.origin = null;
  regular.state.syntheticOrigin = null;
  tree = render(regular);
  tree = render(regular);
  assert.match(screenText(tree), /dirección del servidor/i);
  assert.equal(button(tree, 'Seleccionar archivo CSV').props.disabled, true);
  assert.equal(/Archivo seleccionado/.test(screenText(tree)), false);
  assert.equal(button(tree, 'Probar con CSV sintético'), undefined);
  assert.equal(regular.state.serviceCalls.length, 0);

  const ctx = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN });
  let request = deferred();
  ctx.state.deferreds.push(request);
  tree = render(ctx);
  let pending = button(tree, 'Probar con CSV sintético').props.onPress();
  request.resolve(result());
  await pending;
  await tick();
  enterResult(ctx);
  tree = render(ctx);
  assert.match(screenText(tree), /Filas aceptadas/);

  ctx.state.auth = { user: { id: 8, authenticated: true }, isLoading: false };
  entryScreen(ctx);
  tree = entryScreen(ctx);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);

  request = deferred();
  ctx.state.deferreds.push(request);
  tree = entryScreen(ctx);
  pending = button(tree, 'Probar con CSV sintético').props.onPress();
  request.resolve(result());
  await pending;
  await tick();
  enterResult(ctx);
  tree = render(ctx);
  assert.match(screenText(tree), /Filas aceptadas/);

  ctx.state.origin = 'https://other.invalid/api';
  ctx.state.syntheticOrigin = null;
  entryScreen(ctx);
  tree = entryScreen(ctx);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);
  assert.equal(button(tree, 'Probar con CSV sintético'), undefined);
  assert.equal(ctx.state.pickerCalls.length, 0);

  const noSession = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN, user: null });
  tree = render(noSession);
  assert.match(screenText(tree), /Inicia sesión/);
  assert.equal(button(tree, 'Probar con CSV sintético').props.disabled, true);
  assert.equal(button(tree, 'Seleccionar archivo CSV').props.disabled, true);
});

test('an HTTPS or loopback origin keeps the picker and hides the synthetic action unless it matches the same origin', async () => {
  const ctx = setup({ syntheticOrigin: SYNTHETIC_ORIGIN });
  let tree = render(ctx);
  assert.ok(button(tree, 'Seleccionar archivo CSV'));
  assert.equal(button(tree, 'Probar con CSV sintético'), undefined);
  assert.match(screenText(tree), /No hay ningún archivo seleccionado/);

  await pickValidFile(ctx);
  tree = render(ctx);
  assert.equal(button(tree, 'Probar con CSV sintético'), undefined);
  assert.equal(button(tree, 'Leer vista previa').props.disabled, false);
});
