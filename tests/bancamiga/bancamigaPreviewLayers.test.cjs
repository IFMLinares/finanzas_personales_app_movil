const assert = require('node:assert/strict');
const { test } = require('node:test');
const { previewHarness, elements, text, flatList, screenText, byLabel, button,
  pageRows, renderedRow, modalOf } = require('./bancamigaPreviewHarness.cjs');

const DIGEST = 'c'.repeat(64);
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

const result = ({ rows = [row(0)], digest = DIGEST, reconciliation } = {}) => ({
  account: { id: '42', name: 'Bancamiga VES', currency: 'VES' },
  file: {
    name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: rows.length,
    accepted_rows: rows.length, rejected_rows: 0, truncated: false,
  },
  rows,
  issues: [],
  ...(reconciliation === undefined ? {} : { reconciliation }),
  ...(digest === undefined ? {} : { statementSha256: digest }),
});

const categories = [
  { id: 12, name: 'Ingreso', type: 'IN' },
  { id: 13, name: 'Gasto', type: 'EX' },
];

function setup() {
  const state = {
    origin: 'https://offline.invalid/api',
    auth: { user: { id: 7, authenticated: true }, isLoading: false },
    pickerResult: { canceled: true, assets: null },
    previewDeferreds: [],
    confirmCalls: [],
    confirmDeferreds: [],
    invalidations: [],
    categories,
    screen: 'entry',
    resultToken: null,
  };
  class FakePreviewError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  class FakeConfirmationError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  const boundaries = {
    '@/contexts/AuthContext': { useAuth: () => state.auth },
    'react-native': {
      View: 'View',
      ScrollView: 'ScrollView',
      Modal: 'Modal',
      FlatList: 'FlatList',
      TextInput: 'TextInput',
      TouchableOpacity: 'TouchableOpacity',
      Switch: 'Switch',
      ActivityIndicator: 'ActivityIndicator',
      Text: 'Text',
      Image: 'Image',
      Alert: { alert: () => {} },
      Platform: { OS: 'android' },
    },
    'expo-document-picker': { getDocumentAsync: async () => state.pickerResult },
    '@tanstack/react-query': {
      useQueryClient: () => ({
        invalidateQueries: options => {
          state.invalidations.push(options && options.queryKey ? options.queryKey[0] : null);
          return Promise.resolve();
        },
      }),
    },
    '@/services/financeService': {
      financeService: {
        getAccount: async id => ({ id, name: 'Bancamiga VES', currency_detail: { code: 'VES', name: 'Bolívar', symbol: 'Bs' } }),
        getCategories: async () => state.categories,
      },
    },
    '@/services/bancamigaPreviewService': {
      BANCAMIGA_PREVIEW_MAX_BYTES: 2 * 1024 * 1024,
      BANCAMIGA_PREVIEW_MAX_ROWS: 5000,
      getBancamigaPreviewOrigin: () => state.origin,
      getBancamigaSyntheticPreviewOrigin: () => null,
      toBancamigaPickedFile: asset => asset ? { ...asset, browserFile: asset.browserFile ?? null } : null,
      validateBancamigaPickedFile: () => null,
      fetchBancamigaPreview: () => {
        const request = state.previewDeferreds.shift();
        if (!request) throw new Error('unexpected preview call');
        return request.promise;
      },
      fetchBancamigaSyntheticPreview: () => { throw new Error('unexpected synthetic preview call'); },
      BancamigaPreviewError: FakePreviewError,
    },
    '@/services/bancamigaConfirmationService': {
      confirmBancamigaStatement: (scope, file, payload, options) => {
        state.confirmCalls.push({ scope, file, payload, options });
        const request = state.confirmDeferreds.shift();
        if (!request) throw new Error('unexpected confirmation call');
        return request.promise;
      },
      BancamigaConfirmationError: FakeConfirmationError,
    },
  };
  const harness = previewHarness({
    accountId: '42',
    expand: ['AcceptedRow', 'RowReconciliation', 'HistoryPagination', 'BancamigaCategoryPicker', 'BancamigaConfirmationReview'],
    confirmation: { boundaries },
  });
  const Entry = harness.load('app/accounts/bancamiga/preview/[id].tsx').default;
  const Result = harness.load('app/accounts/bancamiga/result/[token].tsx').default;
  return { harness, Entry, Result, state };
}

function render(ctx) {
  if (ctx.state.screen === 'result' && ctx.state.resultToken) {
    ctx.harness.setParams({ token: ctx.state.resultToken });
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

const isResultPush = call => call.push && typeof call.push === 'object'
  && String(call.push.pathname || '').includes('/accounts/bancamiga/result/');
const resultPushes = ctx => ctx.harness.calls.filter(isResultPush).map(call => call.push);
const otherPushes = ctx => ctx.harness.calls.filter(call => call.push && !isResultPush(call)).map(call => call.push);

function enterResult(ctx) {
  const pushed = resultPushes(ctx);
  assert.ok(pushed.length, 'a valid read opens the result layer');
  ctx.state.resultToken = pushed[pushed.length - 1].params.token;
  ctx.state.screen = 'result';
}

const entryScreen = ctx => { ctx.state.screen = 'entry'; return render(ctx); };

async function pickValidFile(ctx) {
  ctx.state.screen = 'entry';
  ctx.state.pickerResult = { canceled: false, assets: [{ name: 'statement.csv', size: 184, uri: 'content://doc/1' }] };
  const tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  return render(ctx);
}

async function loadPreview(ctx, payload) {
  const request = deferred();
  ctx.state.previewDeferreds.push(request);
  const tree = entryScreen(ctx);
  const pending = button(tree, 'Leer vista previa').props.onPress();
  request.resolve(payload);
  await pending;
  await tick();
  render(ctx);
  enterResult(ctx);
  return render(ctx);
}

async function press(ctx, tree, title) {
  const target = button(tree, title);
  assert.ok(target, `missing ${title}`);
  await target.props.onPress();
  await tick();
  return render(ctx);
}

async function choose(ctx, tree, label) {
  const target = byLabel(tree, label);
  assert.ok(target, `missing control ${label}`);
  await target.props.onPress();
  await tick();
  return render(ctx);
}

test('a valid read opens its own result layer that carries only an opaque token', async () => {
  const ctx = setup();
  const entry = await pickValidFile(ctx);
  assert.match(screenText(entry), /Archivo seleccionado: statement\.csv/);
  assert.equal(resultPushes(ctx).length, 0, 'selecting a file never opens the result layer');

  await loadPreview(ctx, result({
    rows: [row(0, { description: 'Pago confidencial 9911', debit: '1234.5600' })],
    reconciliation: { complete: true, rows: [{ line: 3, candidate_count: 0, candidates: [] }] },
  }));
  const pushed = resultPushes(ctx);
  assert.equal(pushed.length, 1, 'the result layer is opened by exactly one push');
  assert.equal(typeof pushed[0], 'object', 'the layer is addressed by route and params');
  assert.equal(pushed[0].pathname, '/accounts/bancamiga/result/[token]');
  assert.deepEqual(Object.keys(pushed[0].params), ['token'], 'only the opaque token travels in the route');
  const token = pushed[0].params.token;
  assert.match(token, /^bancamiga-preview-/);
  assert.equal(token.includes(DIGEST), false, 'the digest never reaches the route');
  assert.equal(token.includes('statement.csv'), false, 'the file name never reaches the route');
  assert.equal(token.includes('42'), false, 'the account id never reaches the route');
  assert.equal(token.includes('9911'), false, 'row data never reaches the route');

  const flows = ctx.harness.load('utils/bancamigaPreviewFlow.ts');
  const flow = flows.getBancamigaPreviewFlow(token);
  assert.ok(flow, 'the read lives in the in-memory flow store');
  assert.equal(flow.scope.accountId, '42');
  assert.equal(flow.preview.rows[0].description, 'Pago confidencial 9911');
});

test('the result layer starts with the selected file and the reading summary, and goes back', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const tree = await loadPreview(ctx, result({ rows: [row(0), row(1, { line: 4, description: 'Pago servicio' })] }));

  const screen = screenText(tree);
  assert.match(screen, /Archivo seleccionado: statement\.csv/);
  assert.match(screen, /Resumen de la lectura/);
  assert.ok(screen.indexOf('Archivo seleccionado') < screen.indexOf('Resumen de la lectura'),
    'the selected file precedes the reading summary');
  assert.match(screen, /Filas que necesitan revisión/);
  assert.match(screen, /Filas aceptadas/);
  assert.equal(pageRows(tree).length, 2);
  assert.match(text(renderedRow(tree, 1)), /Pago servicio/);

  assert.equal(button(tree, 'Seleccionar archivo CSV'), undefined, 'the read controls stay on the first layer');
  assert.equal(button(tree, 'Leer vista previa'), undefined);
  const back = byLabel(tree, 'Volver');
  assert.ok(back, 'the result layer has its own back action');
  const backBefore = ctx.harness.calls.filter(call => call.back).length;
  await back.props.onPress();
  await tick();
  assert.equal(ctx.harness.calls.filter(call => call.back).length, backBefore + 1,
    'back leaves this layer instead of staying inline');
});

test('the confirmation is its own full-screen layer copied from the Binance review', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({
    reconciliation: { complete: true, rows: [{ line: 3, candidate_count: 0, candidates: [] }] },
  }));

  const modal = modalOf(tree);
  assert.ok(modal, 'a modal layer exists');
  assert.equal(modal.props.presentationStyle, 'fullScreen', 'the same full-screen presentation as Binance');
  assert.equal(modal.props.animationType, 'slide');
  assert.equal(modal.props.visible, false, 'the confirmation is closed until it is opened');
  assert.equal(button(tree, 'Confirmar').props.disabled, false);
  assert.equal(ctx.state.confirmCalls.length, 0);

  tree = await choose(ctx, tree, 'Decisión de la línea 3: registrar como nuevo');
  tree = await choose(ctx, tree, 'Categoría Gasto para la línea 3');
  tree = await press(ctx, tree, 'Revisar confirmación');
  assert.equal(modalOf(tree).props.visible, true, 'opening the review shows its own layer');
  assert.equal(ctx.state.confirmCalls.length, 0, 'opening the review never posts');
  assert.match(screenText(tree), /Revisión antes de confirmar/);
  assert.match(screenText(tree), /1 fila para confirmar/);
  assert.ok(byLabel(tree, 'Cerrar revisión sin confirmar'), 'the review can be closed without confirming');

  // Closing the layer keeps every chosen row decision.
  await byLabel(tree, 'Cerrar revisión sin confirmar').props.onPress();
  await tick();
  tree = render(ctx);
  assert.equal(modalOf(tree).props.visible, false);
  assert.equal(byLabel(tree, 'Categoría Gasto para la línea 3').props.accessibilityState.checked, true,
    'the chosen category survives closing the review');
  tree = await press(ctx, tree, 'Revisar confirmación');
  assert.match(screenText(tree), /Categoría: Gasto/);
  assert.equal(ctx.state.confirmCalls.length, 0, 'reopening the review still never posts');
});

test('only the explicit confirm posts and a registered result returns to the same account', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({
    reconciliation: { complete: true, rows: [{ line: 3, candidate_count: 0, candidates: [] }] },
  }));
  tree = await choose(ctx, tree, 'Decisión de la línea 3: registrar como nuevo');
  tree = await choose(ctx, tree, 'Categoría Gasto para la línea 3');
  tree = await press(ctx, tree, 'Revisar confirmación');
  assert.equal(ctx.state.confirmCalls.length, 0);
  assert.deepEqual(otherPushes(ctx), [], 'nothing else was pushed before confirming');

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  assert.equal(ctx.state.confirmCalls.length, 1, 'Confirmar is the only action that posts');
  assert.equal(ctx.state.confirmCalls[0].file.name, 'statement.csv', 'the original file and scope are reused');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.state.confirmCalls[0].payload.decisions)), [
    { line: 3, action: 'new', category_id: 13 },
  ]);
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'new', status: 'created', transactionId: '201' },
  ] });
  await pending;
  await tick();
  tree = render(ctx);

  const target = ctx.harness.calls.filter(call => call.dismissTo).map(call => call.dismissTo);
  assert.equal(target.length, 1);
  assert.equal(target[0].pathname, '/accounts/[id]');
  assert.equal(target[0].params.id, '42', 'the return stays on the same account');
  assert.ok(ctx.state.invalidations.includes('accounts'));
  assert.ok(ctx.state.invalidations.includes('dashboardSummary'));
  assert.match(screenText(tree), /Confirmación registrada/);
  assert.equal(button(tree, 'Confirmar').props.disabled, true, 'a registered confirmation cannot be sent again');
});

test('a replaced reading is closed and can never act or post again', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  await loadPreview(ctx, result({
    reconciliation: { complete: true, rows: [{ line: 3, candidate_count: 0, candidates: [] }] },
  }));
  const staleToken = ctx.state.resultToken;

  // A new file selection on the first layer replaces the previous read.
  await pickValidFile(ctx);
  ctx.state.screen = 'result';
  ctx.state.resultToken = staleToken;
  const stale = render(ctx);
  assert.match(screenText(stale), /Vista previa no disponible/);
  assert.equal(byLabel(stale, 'Volver') !== undefined || button(stale, 'Volver') !== undefined, true,
    'the expired layer still offers a way back');
  assert.equal(button(stale, 'Revisar confirmación'), undefined, 'no confirmation is offered for a replaced read');
  assert.equal(button(stale, 'Registrar uno a uno'), undefined, 'no individual run is offered for a replaced read');
  assert.equal(ctx.state.confirmCalls.length, 0);
});

test('the individual run is restored when the result layer is shown again', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({
    reconciliation: { complete: true, rows: [{ line: 3, candidate_count: 0, candidates: [] }] },
  }));
  const launch = button(tree, 'Registrar uno a uno');
  assert.ok(launch);
  await launch.props.onPress();
  await tick();
  tree = render(ctx);
  const pushed = otherPushes(ctx);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].pathname, '/transaction/new');
  assert.deepEqual(Object.keys(pushed[0].params), ['bancamigaIndividual']);
  const continuation = button(tree, 'Continuar registro individual');
  assert.ok(continuation, 'the open run is restored on the same layer');
  await continuation.props.onPress();
  await tick();
  const tokens = otherPushes(ctx).map(call => call.params.bancamigaIndividual);
  assert.equal(tokens[0], tokens[1], 'the same scoped run is reused');
});

test('the obsolete inline banner is gone while every result and pagination control stays', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [row(0), row(1, { line: 4, description: 'Pago nuevo', credit: '25.50', debit: null })];
  const tree = await loadPreview(ctx, result({
    rows,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [{ id: '812', kind: 'binance_p2p', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' }] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  const screen = screenText(tree);
  assert.doesNotMatch(screen, /Sin filas para el registro uno a uno/);
  assert.doesNotMatch(screen, /Ninguna fila pendiente está libre de coincidencias/);
  assert.match(screen, /Las filas con coincidencias no entran al registro individual/);
  assert.ok(button(tree, 'Registrar uno a uno'), 'the eligible rows still offer the individual run');
  assert.equal(byLabel(tree, 'Página siguiente').props.disabled, true, 'a single page keeps the pagination control disabled');
  assert.match(screen, /Mostrando 1–2 de 2 filas aceptadas/);
  assert.ok(byLabel(tree, 'Decisión de la línea 3: vincular a un movimiento existente'),
    'the matched row keeps its explicit link decision');
});
