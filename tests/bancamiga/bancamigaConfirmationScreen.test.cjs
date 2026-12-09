const assert = require('node:assert/strict');
const { test } = require('node:test');
const { uiHarness, elements, text } = require('../binance/binance-harness.cjs');

const DIGEST = 'a'.repeat(64);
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
  kind: 'expense',
  occurred_at: '2025-01-31T14:05:06+00:00',
  amount: '1234.5600',
  currency: 'VES',
  ...overrides,
});

const result = ({ rows = [row(0)], issues = [], file = {}, account = {}, reconciliation, digest } = {}) => ({
  account: { id: '42', name: 'Bancamiga VES', currency: 'VES', ...account },
  file: {
    name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: rows.length,
    accepted_rows: rows.length, rejected_rows: issues.length, truncated: false, ...file,
  },
  rows,
  issues,
  ...(reconciliation === undefined ? {} : { reconciliation }),
  ...(digest === undefined ? {} : { statementSha256: digest }),
});

const categories = [
  { id: 12, name: 'Ingreso', type: 'IN' },
  { id: 13, name: 'Gasto', type: 'EX' },
];

function setup({ accountId = '42', user = { id: 7, authenticated: true }, isLoading = false, origin = 'https://offline.invalid/api', syntheticOrigin = null } = {}) {
  const state = {
    origin,
    syntheticOrigin,
    auth: { user, isLoading },
    pickerResult: { canceled: true, assets: null },
    pickerCalls: [],
    serviceCalls: [],
    syntheticCalls: [],
    previewDeferreds: [],
    confirmCalls: [],
    confirmDeferreds: [],
    categories,
    categoriesCalls: 0,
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
    '@/services/financeService': {
      financeService: {
        getAccount: async id => ({ id, name: 'Bancamiga VES', currency_detail: { code: 'VES', name: 'Bolívar', symbol: 'Bs' } }),
        getCategories: async () => { state.categoriesCalls += 1; return state.categories; },
      },
    },
    '@/services/bancamigaPreviewService': {
      BANCAMIGA_PREVIEW_MAX_BYTES: 2 * 1024 * 1024,
      BANCAMIGA_PREVIEW_MAX_ROWS: 5000,
      getBancamigaPreviewOrigin: () => state.origin,
      getBancamigaSyntheticPreviewOrigin: () => state.syntheticOrigin,
      toBancamigaPickedFile: asset => asset ? { ...asset, browserFile: asset.browserFile ?? null } : null,
      validateBancamigaPickedFile: () => null,
      fetchBancamigaPreview: (scope, file, options) => {
        state.serviceCalls.push({ scope, file, options });
        const request = state.previewDeferreds.shift();
        if (!request) throw new Error('unexpected preview call');
        return request.promise;
      },
      fetchBancamigaSyntheticPreview: (scope, options) => {
        state.syntheticCalls.push({ scope, options });
        const request = state.previewDeferreds.shift();
        if (!request) throw new Error('unexpected synthetic preview call');
        return request.promise;
      },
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
  const harness = uiHarness({
    accountId,
    expand: ['AcceptedRow', 'RowReconciliation', 'HistoryPagination'],
    confirmation: { boundaries },
  });
  const Component = harness.load('app/accounts/bancamiga/preview/[id].tsx').default;
  return { harness, Component, state, FakeConfirmationError };
}

function render(ctx) {
  const tree = ctx.harness.render(ctx.Component, {});
  ctx.harness.focus();
  return tree;
}

const flatList = tree => elements(tree).find(node => node.type === 'FlatList');
const footerOf = tree => flatList(tree)?.props?.ListFooterComponent;
const headerOf = tree => flatList(tree)?.props?.ListHeaderComponent;
const renderedRowElements = tree => (flatList(tree)?.props?.data ?? [])
  .flatMap((_, index) => elements(renderedRow(tree, index)));
const renderedRowText = tree => (flatList(tree)?.props?.data ?? [])
  .map((_, index) => text(renderedRow(tree, index))).join(' ');
const screenElements = tree => {
  const header = headerOf(tree);
  const footer = footerOf(tree);
  return [...elements(tree), ...(header ? elements(header) : []), ...(footer ? elements(footer) : []),
    ...renderedRowElements(tree)];
};
const screenText = tree => text([tree, headerOf(tree), footerOf(tree)].filter(Boolean)) + ` ${renderedRowText(tree)}`;
const byType = (tree, type) => screenElements(tree).filter(node => node.type === type);
const byLabel = (tree, label) => screenElements(tree).find(node => node.props && node.props.accessibilityLabel === label);
const button = (tree, title) => byType(tree, 'Button').find(node => node.props.title === title);
const pageRows = tree => flatList(tree).props.data;
const renderedRow = (tree, index) => flatList(tree).props.renderItem({ item: pageRows(tree)[index], index });

async function pickValidFile(ctx) {
  ctx.state.pickerResult = { canceled: false, assets: [{ name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1' }] };
  let tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  return render(ctx);
}

async function loadPreview(ctx, payload) {
  const request = deferred();
  ctx.state.previewDeferreds.push(request);
  let tree = render(ctx);
  const pending = button(tree, 'Leer vista previa').props.onPress();
  request.resolve(payload);
  await pending;
  await tick();
  tree = render(ctx);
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

async function openReview(ctx, tree) {
  const review = button(tree, 'Revisar confirmación');
  assert.ok(review, 'a separate review is available before posting');
  await review.props.onPress();
  await tick();
  return render(ctx);
}

async function selectNewWithCategory(ctx, tree, line, categoryName = 'Ingreso') {
  tree = await choose(ctx, tree, `Decisión de la línea ${line}: registrar como nuevo`);
  tree = await choose(ctx, tree, `Categoría ${categoryName} para la línea ${line}`);
  return tree;
}

test('the final review names every chosen action and exact signed delta before the single POST', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50', balance: '1025.50' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '100.00', credit: null }),
    row(2, { line: 5, description: 'Sin decidir', debit: '1.00', credit: null }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    file: { data_rows: 3, accepted_rows: 3, rejected_rows: 0 },
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 0, candidates: [] },
      { line: 4, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'expense', amount: '100.00' })] },
      { line: 5, candidate_count: 0, candidates: [] },
    ] },
  }));

  assert.equal(ctx.state.confirmCalls.length, 0);
  assert.match(screenText(tree), /Registrar como nuevo/);
  assert.match(screenText(tree), /Vincular a un movimiento existente/);
  assert.match(screenText(tree), /Dejar pendiente/);

  tree = await selectNewWithCategory(ctx, tree, 3, 'Ingreso');
  assert.equal(byLabel(tree, 'Categoría Gasto para la línea 3'), undefined, 'only IN categories are offered for a credit');
  tree = await choose(ctx, tree, 'Decisión de la línea 4: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 4 con el movimiento 91');
  // line 5 stays pending by default
  assert.equal(ctx.state.confirmCalls.length, 0, 'choosing actions never posts');

  tree = await openReview(ctx, tree);
  const review = screenText(tree);
  assert.match(review, /Registrar como nuevo/);
  assert.match(review, /Categoría: Ingreso/);
  assert.match(review, /Vincular a un movimiento existente/);
  assert.match(review, /Movimiento #91/);
  assert.match(review, /Dejar pendiente/);
  assert.match(review, /\+25\.50 VES/);
  assert.match(review, /0\.00 VES/);
  assert.match(review, /Cambio total en la cuenta: \+25\.50 VES/);
  assert.equal(ctx.state.confirmCalls.length, 0, 'opening the review never posts');

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  assert.equal(ctx.state.confirmCalls.length, 1);
  const call = ctx.state.confirmCalls[0];
  assert.equal(call.scope.accountId, '42');
  assert.equal(call.scope.userId, '7');
  assert.equal(call.scope.serverUrl, 'https://offline.invalid/api');
  assert.equal(call.file.name, 'statement.csv');
  assert.equal(call.payload.statementSha256, DIGEST);
  assert.deepEqual(JSON.parse(JSON.stringify(call.payload.decisions)), [
    { line: 3, action: 'new', category_id: 12 },
    { line: 4, action: 'link', transaction_id: 91 },
    { line: 5, action: 'pending' },
  ]);

  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'new', status: 'created', transactionId: '201' },
    { line: 4, action: 'link', status: 'linked', transactionId: '91' },
    { line: 5, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Confirmación registrada/);
  assert.match(screenText(tree), /Línea 3: movimiento creado #201/);
  assert.match(screenText(tree), /Línea 4: movimiento #91 vinculado/);
  assert.match(screenText(tree), /Línea 5: queda pendiente/);
});

test('a same-tick double tap posts once and a completed replay is not counted again', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(ctx, tree);
  assert.equal(ctx.state.confirmCalls.length, 0);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const confirm = button(tree, 'Confirmar');
  const first = confirm.props.onPress();
  const second = confirm.props.onPress();
  assert.equal(ctx.state.confirmCalls.length, 1, 'same-tick double tap stays single-flight');
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await Promise.all([first, second]);
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Confirmación registrada/);

  const replay = button(tree, 'Confirmar');
  assert.ok(replay, 'the final action remains visible as already completed');
  assert.equal(replay.props.disabled, true);
  await replay.props.onPress();
  await tick();
  tree = render(ctx);
  assert.equal(ctx.state.confirmCalls.length, 1, 'a completed confirmation is never resent');
  assert.match(screenText(tree), /ya se registró|ya está confirmada/i);
});

test('a rejected confirmation stays failed, never claims success and allows an explicit retry', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(ctx, tree);

  const failed = deferred();
  ctx.state.confirmDeferreds.push(failed);
  let pending = button(tree, 'Confirmar').props.onPress();
  failed.reject(new ctx.FakeConfirmationError('statement_digest_mismatch', 'El archivo no coincide con la vista previa. Vuelve a leerlo.'));
  await pending;
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /no coincide con la vista previa/i);
  assert.doesNotMatch(screenText(tree), /Confirmación registrada/);
  assert.equal(ctx.state.confirmCalls.length, 1);
  assert.equal(button(tree, 'Confirmar').props.disabled, false, 'a failed attempt can be retried explicitly');

  const success = deferred();
  ctx.state.confirmDeferreds.push(success);
  pending = button(tree, 'Confirmar').props.onPress();
  assert.equal(ctx.state.confirmCalls.length, 2);
  success.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Confirmación registrada/);
});

test('selections survive pagination and the review covers rows from every page before posting', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = Array.from({ length: 25 }, (_, index) => row(index, index % 2 ? { debit: null, credit: '10.00' } : {}));
  const reconciliation = { complete: true, rows: rows.map(entry => ({
    line: entry.line,
    candidate_count: entry.line === 23 ? 1 : 0,
    candidates: entry.line === 23 ? [candidate({ id: '92', kind: 'income', amount: '10.00' })] : [],
  })) };
  let tree = await loadPreview(ctx, result({ rows, digest: DIGEST, reconciliation }));

  tree = await selectNewWithCategory(ctx, tree, 3, 'Gasto');
  byLabel(tree, 'Página siguiente').props.onPress();
  tree = render(ctx);
  assert.equal(pageRows(tree)[0].line, 23);
  tree = await choose(ctx, tree, 'Decisión de la línea 23: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 23 con el movimiento 92');
  assert.equal(ctx.state.confirmCalls.length, 0);

  tree = await openReview(ctx, tree);
  const review = screenText(tree);
  assert.match(review, /Línea 3/);
  assert.match(review, /Categoría: Gasto/);
  assert.match(review, /Línea 23/);
  assert.match(review, /Movimiento #92/);
  assert.match(review, /-1234\.5600 VES/);
  assert.match(review, /0\.00 VES/);
  assert.equal(ctx.state.confirmCalls.length, 0);
});

test('invalid or missing choices block the POST instead of sending a partial decision', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [row(0, { debit: null, credit: '25.50' })];
  let tree = await loadPreview(ctx, result({ rows, digest: DIGEST, reconciliation: {
    complete: true, rows: [{ line: 3, candidate_count: 0, candidates: [] }],
  } }));
  tree = await choose(ctx, tree, 'Decisión de la línea 3: registrar como nuevo');
  tree = await openReview(ctx, tree);

  let pending = button(tree, 'Confirmar').props.onPress();
  await pending;
  await tick();
  tree = render(ctx);
  assert.equal(ctx.state.confirmCalls.length, 0, 'a new row without a category is not posted');
  assert.match(screenText(tree), /categoría/i);

  const noCandidate = byLabel(tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  assert.ok(noCandidate);
  assert.equal(noCandidate.props.disabled, true, 'a row without suggestions cannot link');
});

test('a stale confirmation response after a file change never reports success', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(ctx, tree);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  assert.equal(ctx.state.confirmCalls.length, 1);

  ctx.state.pickerResult = { canceled: true, assets: null };
  tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
  tree = render(ctx);
  assert.doesNotMatch(screenText(tree), /Confirmación registrada/);
  assert.equal(ctx.state.confirmCalls.length, 1);
  assert.equal(button(tree, 'Revisar confirmación'), undefined, 'a new file requires a fresh preview');
});

test('an older preview without a digest stays read-only with no decision or confirmation path', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const tree = await loadPreview(ctx, result({ rows: [row(0)] }));
  assert.equal(button(tree, 'Revisar confirmación'), undefined);
  assert.equal(byLabel(tree, 'Decisión de la línea 3: registrar como nuevo'), undefined);
  assert.equal(byLabel(tree, 'Decisión de la línea 3: vincular a un movimiento existente'), undefined);
  assert.equal(ctx.state.confirmCalls.length, 0);
  assert.equal(ctx.state.categoriesCalls, 0, 'the category list is not fetched for an older payload');
});

test('leaving the screen aborts a pending confirmation', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(ctx, tree);
  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  button(tree, 'Confirmar').props.onPress();
  assert.equal(ctx.state.confirmCalls[0].options.signal.aborted, false);
  ctx.harness.unmount();
  assert.equal(ctx.state.confirmCalls[0].options.signal.aborted, true);
});
