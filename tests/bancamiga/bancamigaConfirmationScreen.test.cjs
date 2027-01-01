const assert = require('node:assert/strict');
const { test } = require('node:test');
const { previewHarness, elements, text, flatList, footerOf, screenElements, screenText,
  byType, byLabel, button, pageRows, renderedRow, modalOf } = require('./bancamigaPreviewHarness.cjs');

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

const result = ({ rows = [row(0)], issues = [], file = {}, account = {}, reconciliation, digest, confirmedRows } = {}) => ({
  account: { id: '42', name: 'Bancamiga VES', currency: 'VES', ...account },
  file: {
    name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: rows.length,
    accepted_rows: rows.length, rejected_rows: issues.length, truncated: false, ...file,
  },
  rows,
  issues,
  ...(reconciliation === undefined ? {} : { reconciliation }),
  ...(digest === undefined ? {} : { statementSha256: digest }),
  ...(confirmedRows === undefined ? {} : { confirmedRows }),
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
    routerCalls: [],
    invalidations: [],
    screen: 'entry',
    resultToken: null,
  };
  class FakePreviewError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  class FakeConfirmationError extends Error {
    constructor(code, message, lines) {
      super(message);
      this.code = code;
      this.name = 'BancamigaConfirmationError';
      if (lines !== undefined) this.lines = lines;
    }
  }
function Button({ title, label, children, ...props }) {
  const text = title || label || (Array.isArray(children) && children.length > 0 ? children[0] : '') || '';
  return {
    type: 'Button',
    props: { ...props, title, label },
    children: [text]
  };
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
    'expo-document-picker': {
      getDocumentAsync: async options => { state.pickerCalls.push(options); return state.pickerResult; },
    },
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
    '@/components/ui/Button': { Button },
  };
  const harness = previewHarness({
    accountId,
    expand: ['AcceptedRow', 'RowReconciliation', 'HistoryPagination', 'BancamigaCategoryPicker', 'BancamigaConfirmationReview', 'Button'],
    confirmation: { boundaries },
  });
  // Router calls share the harness log so both the navigation assertions and the
  // existing push assertions read the same recorded calls.
  state.routerCalls = harness.calls;
  const Entry = harness.load('app/accounts/bancamiga/preview/[id].tsx').default;
  const Result = harness.load('app/accounts/bancamiga/result/[token].tsx').default;
  return { harness, Entry, Result, state, FakeConfirmationError };
}

function render(ctx) {
  if (ctx.state.screen === 'result' && ctx.state.resultToken) {
    ctx.harness.setParams({ token: ctx.state.resultToken });
    // Run the layer once so its mount/reset effects settle, then return the next frame.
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
const resultPushes = ctx => ctx.state.routerCalls.filter(isResultPush).map(call => call.push);

function enterResult(ctx) {
  const pushed = resultPushes(ctx);
  assert.ok(pushed.length, 'a valid read opens the result layer');
  ctx.state.resultToken = pushed[pushed.length - 1].params.token;
  ctx.state.screen = 'result';
}

const entryScreen = ctx => { ctx.state.screen = 'entry'; return render(ctx); };

async function pickValidFile(ctx) {
  ctx.state.screen = 'entry';
  ctx.state.pickerResult = { canceled: false, assets: [{ name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1' }] };
  let tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  return render(ctx);
}

async function loadPreview(ctx, payload) {
  const request = deferred();
  ctx.state.previewDeferreds.push(request);
  let tree = entryScreen(ctx);
  const pending = button(tree, 'Leer vista previa').props.onPress();
  request.resolve(payload);
  await pending;
  await tick();
  render(ctx);
  enterResult(ctx);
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
  assert.match(review, /\+25,50 Bs/);
  assert.match(review, /0,00 Bs/);
  assert.match(review, /Cambio total en la cuenta: \+25,50 Bs/);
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
  assert.match(review, /-1\.234,56 Bs/);
  assert.match(review, /0,00 Bs/);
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
  tree = entryScreen(ctx);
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

const P2P_RECONCILIATION = { complete: true, rows: [{
  line: 3, candidate_count: 1,
  candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '1234.5600', currency: 'VES' })],
}] };

test('link decisions replace the duplicate match expander and keep the P2P badge', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST, reconciliation: P2P_RECONCILIATION }));

  const collapsed = text(renderedRow(tree, 0));
  assert.match(collapsed, /Posible P2P de Binance/);
  assert.doesNotMatch(collapsed, /Ver coincidencias|Ocultar coincidencias/);
  assert.doesNotMatch(collapsed, /31\/01\/2025 10:05/, 'no duplicate candidate facts before choosing the link');

  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  const linked = text(renderedRow(tree, 0));
  assert.match(linked, /Posible P2P de Binance/);
  assert.match(linked, /P2P de Binance/);
  assert.match(linked, /1\.234,56 Bs/);
  assert.match(linked, /31\/01\/2025 10:05/);
  assert.doesNotMatch(linked, /Ver coincidencias|Ocultar coincidencias/);
  assert.ok(byLabel(tree, 'Ver movimiento 91'), 'each selectable candidate offers the movement detail');
});

test('Ver movimiento opens the registered detail without selecting or submitting', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST, reconciliation: P2P_RECONCILIATION }));
  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');

  const radioLabel = 'Vincular la línea 3 con el movimiento 91';
  assert.equal(byLabel(tree, radioLabel).props.accessibilityState.checked, false);
  assert.doesNotMatch(text(renderedRow(tree, 0)), /Ver movimiento/, 'the control is icon-only');
  const movement = byLabel(tree, 'Ver movimiento 91');
  const square = String(movement.props.className);
  assert.match(square, /(?:^|\s)w-11(?:\s|$)/, 'fixed 44px width');
  assert.match(square, /(?:^|\s)h-11(?:\s|$)/, 'fixed 44px height');
  assert.match(square, /items-center/);
  assert.match(square, /justify-center/);
  assert.equal(text(movement), '', 'no visible label replaces the eye');
  const movementIcon = elements(movement).find(node => node.type === 'Ionicons');
  assert.ok(movementIcon, 'the movement control renders an eye icon');
  assert.equal(movementIcon.props.name, 'eye-outline');
  assert.equal(movementIcon.props.color, '#34d399', 'same emerald tone as the credited amount');
  assert.equal(movement.props.disabled, false);

  await movement.props.onPress();
  await tick();
  assert.deepEqual(ctx.harness.calls.filter(call => call.push && !isResultPush(call)).map(call => call.push), ['/transaction/91']);
  assert.equal(ctx.state.confirmCalls.length, 0);
  tree = render(ctx);
  assert.equal(byLabel(tree, radioLabel).props.accessibilityState.checked, false,
    'opening the detail never selects or links the candidate');
  assert.ok(button(tree, 'Revisar confirmación'), 'no confirmation is triggered by opening the detail');

  tree = await choose(ctx, tree, radioLabel);
  tree = render(ctx);
  assert.equal(byLabel(tree, radioLabel).props.accessibilityState.checked, true,
    'the chosen link survives leaving and returning from the detail');
  assert.equal(elements(byLabel(tree, 'Ver movimiento 91')).find(node => node.type === 'Ionicons').props.name, 'eye',
    'the chosen candidate uses the filled eye without changing the control');

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  tree = await openReview(ctx, tree);
  assert.match(screenText(tree), /Movimiento #91/);
  const pending = button(tree, 'Confirmar').props.onPress();
  assert.equal(ctx.state.confirmCalls.length, 1, 'the preserved selection is what gets confirmed');
  const disabledMovement = byLabel(render(ctx), 'Ver movimiento 91');
  assert.equal(disabledMovement.props.disabled, true, 'a confirming screen disables the movement control');
  assert.equal(elements(disabledMovement).find(node => node.type === 'Ionicons').props.color, '#64748b',
    'the eye is muted only while disabled');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.state.confirmCalls[0].payload.decisions)), [
    { line: 3, action: 'link', transaction_id: 91 },
  ]);
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'link', status: 'linked', transactionId: '91' },
  ] });
  await pending;
  await tick();
  assert.match(screenText(render(ctx)), /Línea 3: movimiento #91 vinculado/);
});

test('a row without candidates keeps the direction badge and cannot link', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST, reconciliation: {
    complete: true, rows: [{ line: 3, candidate_count: 0, candidates: [] }],
  } }));
  const rowText = text(renderedRow(tree, 0));
  assert.match(rowText, /Sin coincidencia · Salida/);
  assert.doesNotMatch(rowText, /Ver coincidencias|Ver movimiento/);
  assert.equal(byLabel(tree, 'Decisión de la línea 3: vincular a un movimiento existente').props.disabled, true);
});

test('every amount in the confirmation view uses Bs with dot grouping and two decimals', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '10000', balance: '10000.00' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '1234.5600', credit: null, balance: '8765.44' }),
  ];
  let tree = await loadPreview(ctx, result({ rows, digest: DIGEST, file: { data_rows: 2, accepted_rows: 2, rejected_rows: 0 }, reconciliation: {
    complete: true,
    rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'income', amount: '10000.00', currency: 'VES' })] },
      { line: 4, candidate_count: 1, candidates: [candidate({ id: '92', kind: 'expense', amount: '1234.5600', currency: 'VES' })] },
    ],
  } }));

  const screen = screenText(tree);
  assert.match(screen, /\+10\.000,00 Bs/);
  assert.match(screen, /-1\.234,56 Bs/);
  assert.match(screen, /Saldo: 8\.765,44 Bs/);
  assert.doesNotMatch(screen, /\d VES\b/);
  const label = elements(renderedRow(tree, 1)).find(node => typeof node.props.accessibilityLabel === 'string' && /Línea 4/.test(node.props.accessibilityLabel));
  assert.match(label.props.accessibilityLabel, /débito 1\.234,56 Bs/);
  assert.match(label.props.accessibilityLabel, /saldo 8\.765,44 Bs/);

  tree = await choose(ctx, tree, 'Decisión de la línea 4: vincular a un movimiento existente');
  assert.match(text(renderedRow(tree, 1)), /1\.234,56 Bs/);
});

// ---- Returning to the owning account after a registered confirmation ----

const navigationCalls = ctx => ctx.state.routerCalls
  .filter(call => !isResultPush(call))
  .map(call => 'dismissTo' in call ? { dismissTo: call.dismissTo }
    : 'replace' in call ? { replace: call.replace }
      : 'push' in call ? { push: call.push }
        : 'back' in call ? { back: true } : null)
  .filter(Boolean);

const accountReturn = ctx => {
  const calls = navigationCalls(ctx);
  assert.equal(calls.length, 1, `expected exactly one navigation, got ${JSON.stringify(calls)}`);
  assert.ok('dismissTo' in calls[0], `expected a dismissal to the owning account, got ${JSON.stringify(calls[0])}`);
  const href = calls[0].dismissTo;
  assert.equal(typeof href, 'object', 'the owning account is addressed by route and params');
  assert.equal(href.pathname, '/accounts/[id]', 'the return stays on the same account detail route');
  assert.equal(href.params.id, '42', 'the return stays on the same account');
  assert.equal(typeof href.params.importRefresh, 'string');
  assert.ok(href.params.importRefresh.length > 0, 'the one-time import refresh marker is present');
  return href;
};

const findParent = (node, target) => {
  if (!node || typeof node !== 'object') return null;
  const children = [node.children ?? []].flat(Infinity);
  for (const child of children) {
    if (child === target) return node;
    const found = findParent(child, target);
    if (found) return found;
  }
  return null;
};

const accepted = overrides => ({ statementSha256: DIGEST, results: [
  { line: 3, action: 'pending', status: 'pending', transactionId: null, ...overrides },
] });

async function confirmOnce(ctx, tree, outcome) {
  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  if (outcome.resolve) request.resolve(outcome.resolve);
  else request.reject(outcome.reject);
  await pending;
  await tick();
  return render(ctx);
}

test('a registered confirmation returns once to the owning account detail and refreshes account data', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(ctx, tree);
  assert.deepEqual(navigationCalls(ctx), [], 'opening the review never leaves the screen');

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  assert.deepEqual(navigationCalls(ctx), [], 'a pending confirmation never leaves the screen');

  request.resolve(accepted({ status: 'created', transactionId: '201' }));
  await pending;
  await tick();
  tree = render(ctx);

  const target = accountReturn(ctx);
  assert.deepEqual(Object.keys(target.params).sort(), ['id', 'importRefresh'],
    'the owning account detail is the only target, reached without a second stack entry');
  assert.equal(ctx.state.confirmCalls.length, 1, 'returning to the account never posts again');
  assert.ok(ctx.state.invalidations.includes('accounts'), 'the account list balances are invalidated in the shared query cache');
  assert.ok(ctx.state.invalidations.includes('dashboardSummary'), 'the dashboard balances are invalidated in the shared query cache');

  const replay = button(tree, 'Confirmar');
  assert.equal(replay.props.disabled, true);
  await replay.props.onPress();
  await tick();
  accountReturn(ctx);
  assert.deepEqual(navigationCalls(ctx).length, 1, 'a second tap never navigates twice');
  assert.equal(ctx.state.confirmCalls.length, 1, 'a second tap never writes again');
});

test('an accepted result without any newly created row still returns once to the account', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(ctx, tree);
  tree = await confirmOnce(ctx, tree, { resolve: accepted({ status: 'linked', action: 'link', transactionId: '91' }) });
  assert.match(screenText(tree), /Confirmación registrada/);
  accountReturn(ctx);
  assert.equal(ctx.state.confirmCalls.length, 1);
});

test('a failed, cancelled or stale confirmation never returns to the account', async () => {
  const failed = setup();
  await pickValidFile(failed);
  let tree = await loadPreview(failed, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(failed, tree);
  tree = await confirmOnce(failed, tree, {
    reject: new failed.FakeConfirmationError('statement_digest_mismatch', 'El archivo no coincide con la vista previa. Vuelve a leerlo.'),
  });
  assert.deepEqual(navigationCalls(failed), [], 'a rejected confirmation stays on the screen');
  assert.deepEqual(failed.state.invalidations, [], 'a rejected confirmation refreshes nothing');
  assert.match(screenText(tree), /no coincide con la vista previa/i);

  const cancelled = setup();
  await pickValidFile(cancelled);
  tree = await loadPreview(cancelled, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(cancelled, tree);
  await confirmOnce(cancelled, tree, { reject: new cancelled.FakeConfirmationError('cancelled', 'Confirmación cancelada.') });
  assert.deepEqual(navigationCalls(cancelled), [], 'a cancelled confirmation stays on the screen');
  assert.deepEqual(cancelled.state.invalidations, [], 'a cancelled confirmation refreshes nothing');

  const stale = setup();
  await pickValidFile(stale);
  tree = await loadPreview(stale, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(stale, tree);
  const request = deferred();
  stale.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  stale.state.pickerResult = { canceled: true, assets: null };
  tree = entryScreen(stale);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  request.resolve(accepted({ status: 'created', transactionId: '201' }));
  await pending;
  await tick();
  assert.deepEqual(navigationCalls(stale), [], 'a stale response for a changed file never navigates');
  assert.deepEqual(stale.state.invalidations, [], 'a stale response refreshes nothing');
});

test('the final CTA keeps the shared filled button styling, a spacing wrapper and an accessible busy state', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST }));
  tree = await openReview(ctx, tree);

  const confirm = button(tree, 'Confirmar');
  assert.equal(confirm.props.className, undefined,
    'the CTA never overrides the shared filled button classes with a bare spacing class');
  const wrapper = findParent(modalOf(tree), confirm);
  assert.ok(wrapper, 'the CTA is wrapped');
  assert.equal(wrapper.type, 'View', 'the spacing lives in a wrapper instead of the shared button');
  assert.match(String(wrapper.props.className), /(?:^|\s)mt-4(?:\s|$)/);
  assert.equal(confirm.props.disabled, false);
  assert.deepEqual({ ...confirm.props.accessibilityState }, { disabled: false, busy: false });

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending2 = button(render(ctx), 'Confirmar').props.onPress();
  tree = render(ctx);
  const busy = button(tree, 'Confirmar');
  assert.equal(busy.props.loading, true);
  assert.equal(busy.props.disabled, true);
  assert.deepEqual({ ...busy.props.accessibilityState }, { disabled: true, busy: true });
  assert.match(screenText(tree), /Confirmando la importación/);

  request.resolve(accepted({ status: 'created', transactionId: '201' }));
  await pending2;
  await tick();
  tree = render(ctx);
  const done = button(tree, 'Confirmar');
  assert.equal(done.props.disabled, true, 'a registered confirmation cannot be sent again');
  assert.deepEqual({ ...done.props.accessibilityState }, { disabled: true, busy: false });
});

// ---- Individual registration through the normal movement form ----

test('confirmed rows are excluded from batch decisions and only pending rows stay actionable', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [row(0), row(1, { line: 4, description: 'Pago pendiente' })];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    confirmedRows: [{ line: 3, status: 'created', transactionId: '201' }],
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 0, candidates: [] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  assert.equal(JSON.stringify(pageRows(tree).map(item => item.line)), JSON.stringify([4]), 'the resolved row is no longer actionable');
  // S4: confirmed receipt rows are hidden completely — no separate card, no receipt text.
  assert.doesNotMatch(screenText(tree), /Ya registradas en este extracto/, 'no separate card for confirmed rows');
  assert.doesNotMatch(screenText(tree), /Línea 3: movimiento creado #201/, 'no confirmation receipt text for the resolved row');
  tree = await openReview(ctx, tree);
  const review = text(modalOf(tree));
  assert.match(review, /Línea 4/);
  assert.doesNotMatch(review, /Línea 3/);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.state.confirmCalls[0].payload.decisions)), [
    { line: 4, action: 'pending' },
  ]);
  request.resolve({ statementSha256: DIGEST, results: [{ line: 4, action: 'pending', status: 'pending', transactionId: null }] });
  await pending;
  await tick();
});

test('the one-by-one launch passes only an opaque token and a new file closes that session', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const tree = await loadPreview(ctx, result({
    rows: [row(0)], digest: DIGEST,
    reconciliation: { complete: true, rows: [{ line: 3, candidate_count: 0, candidates: [] }] },
  }));
  const launch = button(tree, 'Registrar uno a uno');
  assert.ok(launch);
  launch.props.onPress();
  await tick();
  const pushed = ctx.state.routerCalls.filter(call => call.push && !isResultPush(call)).map(call => call.push);
  assert.equal(pushed.length, 1);
  assert.equal(typeof pushed[0], 'object');
  assert.equal(pushed[0].pathname, '/transaction/new');
  assert.deepEqual(Object.keys(pushed[0].params), ['bancamigaIndividual']);
  const token = pushed[0].params.bancamigaIndividual;
  assert.match(token, /^bancamiga-individual-/);
  assert.equal(token.includes(DIGEST), false);
  assert.equal(token.includes('statement.csv'), false);

  const sessions = ctx.harness.load('utils/bancamigaIndividualSession.ts');
  const session = sessions.getBancamigaIndividualSession(token);
  assert.ok(session);
  assert.equal(session.statementSha256, DIGEST);
  assert.equal(session.pick.name, 'statement.csv');
  assert.equal(session.rows.length, 1);

  // Leaving the result layer ends the scoped run before another file can start one.
  render(ctx);
  ctx.harness.unmount();
  assert.equal(sessions.getBancamigaIndividualSession(token), null, 'leaving the result layer closes the scoped individual session');
});

test('individual registration stays hidden without a complete comparison', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST }));
  assert.equal(button(tree, 'Registrar uno a uno'), undefined);
  assert.match(screenText(tree), /no está disponible sin una comparación completa/i);
});

test('the one-by-one queue is only unresolved rows without matches and keeps matched rows linkable', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [row(0), row(1, { line: 4, description: 'Pago nuevo', credit: '25.50', debit: null })];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '812', kind: 'binance_p2p' })] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  // The matched first row keeps its explicit link decision in the preview.
  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  assert.ok(byLabel(tree, 'Vincular la línea 3 con el movimiento 812'), 'the matched row stays linkable');
  // The individual queue includes any unmatched row (debit or credit) without candidates.
  // Line 4 is a credit with no candidates, so it enters the queue.
  const launch = button(tree, 'Registrar uno a uno');
  assert.ok(launch, 'the individual queue is offered for unmatched credits');
  launch.props.onPress();
  await tick();
  const pushed = ctx.state.routerCalls.filter(call => call.push && !isResultPush(call)).map(call => call.push);
  assert.equal(pushed.length, 1);
  assert.deepEqual(Object.keys(pushed[0].params), ['bancamigaIndividual']);

  const sessions = ctx.harness.load('utils/bancamigaIndividualSession.ts');
  const session = sessions.getBancamigaIndividualSession(pushed[0].params.bancamigaIndividual);
  assert.deepEqual(JSON.parse(JSON.stringify(session.rows.map(item => item.line))), [4],
    'only the unmatched credit enters the queue; the matched row stays linkable but does not enter');
  assert.equal(ctx.state.confirmCalls.length, 0, 'skipping the matched row never posts for it');
});

test('without an eligible row the preview explains the state instead of opening the form', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const tree = await loadPreview(ctx, result({
    rows: [row(0)], digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '812', kind: 'binance_p2p' })] },
    ] },
  }));

  assert.equal(button(tree, 'Registrar uno a uno'), undefined, 'no substitute screen is offered');
  assert.doesNotMatch(screenText(tree), /Sin filas para el registro uno a uno|Ninguna fila pendiente está libre de coincidencias/,
    'the informational banner is gone');
  assert.match(screenText(tree), /Vincular a un movimiento existente/, 'the row keeps its explicit link decision');
  assert.deepEqual(ctx.state.routerCalls.filter(call => call.push && !isResultPush(call)), []);
  assert.equal(ctx.state.confirmCalls.length, 0);
});

// Per-line error identification after server 409
// Note: Tests use ctx.FakeConfirmationError (the injected class) with lines parameter

test('a server 409 with per-line error lines highlights affected rows and shows error cards in review', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '100.00' }),
    row(2, { line: 5, description: 'Otro pago', debit: '50.00' }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 0, candidates: [] },
      { line: 4, candidate_count: 0, candidates: [] },
      { line: 5, candidate_count: 0, candidates: [] },
    ] },
  }));

  // Select "new" for all rows
  tree = await selectNewWithCategory(ctx, tree, 3, 'Ingreso');
  tree = await selectNewWithCategory(ctx, tree, 4, 'Gasto');
  tree = await selectNewWithCategory(ctx, tree, 5, 'Gasto');

  tree = await openReview(ctx, tree);
  assert.equal(ctx.state.confirmCalls.length, 0);

  const failed = deferred();
  ctx.state.confirmDeferreds.push(failed);
  const pending = button(tree, 'Confirmar').props.onPress();
  failed.reject(new ctx.FakeConfirmationError(
    'binance_p2p_recorded',
    'Un P2P de Binance ya registra este crédito',
    [3, 5]
  ));
  await pending;
  await tick();
  tree = render(ctx);

  // Error message is shown
  assert.match(screenText(tree), /Un P2P de Binance ya registra este crédito/);

  // Reopen review to see error cards
  tree = await openReview(ctx, tree);
  const reviewText = screenText(tree);
  assert.match(reviewText, /Filas con conflictos/);
  assert.match(reviewText, /Línea 3/);
  assert.match(reviewText, /Línea 5/);
  assert.match(reviewText, /Ir a la línea 3/);
  assert.match(reviewText, /Ir a la línea 5/);

  // Affected rows have error indicators
  const row0Text = text(renderedRow(tree, 0));
  assert.match(row0Text, /con error/, 'first row shows error indicator');
  const row2Text = text(renderedRow(tree, 2));
  assert.match(row2Text, /con error/, 'third row shows error indicator');

  // Non-affected row does not have error indicator
  const row1Text = text(renderedRow(tree, 1));
  assert.doesNotMatch(row1Text, /con error/, 'second row does not show error');
});

test('"Ir a la línea" navigates to correct page and filter without posting', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  // Create 25 rows so line 23 is on page 2
  const rows = Array.from({ length: 25 }, (_, index) => row(index, index % 2 ? { debit: null, credit: '10.00' } : {}));
  const reconciliation = { complete: true, rows: rows.map(entry => ({
    line: entry.line,
    candidate_count: 0,
    candidates: [],
  })) };
  let tree = await loadPreview(ctx, result({ rows, digest: DIGEST, reconciliation }));

  // Select "new" for all rows on page 1
  tree = await selectNewWithCategory(ctx, tree, 3, 'Gasto');

  // Go to page 2 and select line 23
  byLabel(tree, 'Página siguiente').props.onPress();
  tree = render(ctx);
  assert.equal(pageRows(tree)[0].line, 23);
  tree = await selectNewWithCategory(ctx, tree, 23, 'Gasto');

  tree = await openReview(ctx, tree);
  assert.equal(ctx.state.confirmCalls.length, 0);

  const failed = deferred();
  ctx.state.confirmDeferreds.push(failed);
  const pending = button(tree, 'Confirmar').props.onPress();
  failed.reject(new ctx.FakeConfirmationError(
    'already_confirmed',
    'La línea ya se confirmó con otra decisión',
    [23]
  ));
  await pending;
  await tick();
  tree = render(ctx);

  // We're still on page 2 after the error
  assert.equal(pageRows(tree)[0].line, 23);

  // Reopen review and click "Ir a la línea 23"
  tree = await openReview(ctx, tree);
  const irButton = button(tree, 'Ir a la línea 23');
  assert.ok(irButton, 'jump button is available');
  assert.equal(ctx.state.confirmCalls.length, 1, 'only one POST was made');

  await irButton.props.onPress();
  await tick();
  tree = render(ctx);

  // Review modal is closed
  const modal = modalOf(tree);
  assert.ok(modal, 'review modal exists');
  assert.equal(modal.props.visible, false, 'review modal is closed');

  // Filter is 'todos' and page is set to page 2 (where line 23 is)
  assert.equal(pageRows(tree)[0].line, 23, 'navigated to the correct page');

  // No new POST was made
  assert.equal(ctx.state.confirmCalls.length, 1, 'navigation does not trigger a new POST');
});

test('a server error without per-line lines shows generic fallback without error cards', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  let tree = await loadPreview(ctx, result({ rows: [row(0)], digest: DIGEST }));
  tree = await selectNewWithCategory(ctx, tree, 3, 'Gasto');
  tree = await openReview(ctx, tree);

  const failed = deferred();
  ctx.state.confirmDeferreds.push(failed);
  const pending = button(tree, 'Confirmar').props.onPress();
  // Error without lines field (old backend)
  failed.reject(new ctx.FakeConfirmationError('statement_digest_mismatch', 'El archivo no coincide con la vista previa. Vuelve a leerlo.'));
  await pending;
  await tick();
  tree = render(ctx);

  // Error message is shown
  assert.match(screenText(tree), /no coincide con la vista previa/i);

  // No per-line error cards
  tree = await openReview(ctx, tree);
  const reviewText = screenText(tree);
  assert.doesNotMatch(reviewText, /Filas con conflictos/, 'no error cards section');
  assert.doesNotMatch(reviewText, /Ir a la línea/, 'no jump buttons');
});

test('error lines are cleared after editing a selection', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [row(0), row(1, { line: 4 })];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 0, candidates: [] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  tree = await selectNewWithCategory(ctx, tree, 3, 'Gasto');
  tree = await selectNewWithCategory(ctx, tree, 4, 'Gasto');
  tree = await openReview(ctx, tree);

  const failed = deferred();
  ctx.state.confirmDeferreds.push(failed);
  const pending = button(tree, 'Confirmar').props.onPress();
  failed.reject(new ctx.FakeConfirmationError('already_confirmed', 'Conflicto', [3]));
  await pending;
  await tick();
  tree = render(ctx);

  // Error indicator is shown on line 3
  const row0TextBefore = text(renderedRow(tree, 0));
  assert.match(row0TextBefore, /con error/, 'error indicator shown');

  // Edit the selection for line 3
  tree = await choose(ctx, tree, 'Decisión de la línea 3: dejar pendiente');
  tree = render(ctx);

  // Error indicator is cleared
  const row0TextAfter = text(renderedRow(tree, 0));
  assert.doesNotMatch(row0TextAfter, /con error/, 'error indicator cleared after edit');
});

test('editing one row clears only its error indicator, not others from the same 409', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [row(0), row(1, { line: 4 })];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 0, candidates: [] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  tree = await selectNewWithCategory(ctx, tree, 3, 'Gasto');
  tree = await selectNewWithCategory(ctx, tree, 4, 'Gasto');
  tree = await openReview(ctx, tree);

  const failed = deferred();
  ctx.state.confirmDeferreds.push(failed);
  const pending = button(tree, 'Confirmar').props.onPress();
  // 409 with TWO error lines
  failed.reject(new ctx.FakeConfirmationError('already_confirmed', 'Conflicto', [3, 4]));
  await pending;
  await tick();
  tree = render(ctx);

  // Both rows show error indicators
  const row0TextBefore = text(renderedRow(tree, 0));
  assert.match(row0TextBefore, /con error/, 'line 3 shows error indicator');
  const row1TextBefore = text(renderedRow(tree, 1));
  assert.match(row1TextBefore, /con error/, 'line 4 shows error indicator');

  // Edit only line 3
  tree = await choose(ctx, tree, 'Decisión de la línea 3: dejar pendiente');
  tree = render(ctx);

  // Line 3 indicator clears, line 4 persists
  const row0TextAfter = text(renderedRow(tree, 0));
  assert.doesNotMatch(row0TextAfter, /con error/, 'line 3 indicator cleared after edit');
  const row1TextAfter = text(renderedRow(tree, 1));
  assert.match(row1TextAfter, /con error/, 'line 4 indicator persists');

  // Selections retained and only one POST made
  assert.equal(ctx.state.confirmCalls.length, 1, 'only one POST after editing a row');
});

test('pre-review duplicate lines show warnings when both select link to same candidate', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const sharedCandidate = candidate({ id: '91', kind: 'expense', amount: '1234.5600' });
  const rows = [row(0), row(1, { line: 4 })];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [sharedCandidate] },
      { line: 4, candidate_count: 1, candidates: [sharedCandidate] },
    ] },
  }));

  // Both rows select link to the same candidate 91
  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  tree = await choose(ctx, tree, 'Decisión de la línea 4: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 4 con el movimiento 91');
  tree = render(ctx);

  const row0Text = text(renderedRow(tree, 0));
  assert.match(row0Text, /Comparte candidatos con la línea 4/, 'first row shows duplicate warning');

  const row1Text = text(renderedRow(tree, 1));
  assert.match(row1Text, /Comparte candidatos con la línea 3/, 'second row shows duplicate warning');
});

test('shared suggestions but distinct or nonlink selections do NOT cause duplicate warning', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const sharedCandidate = candidate({ id: '91', kind: 'expense', amount: '1234.5600' });
  const rows = [row(0), row(1, { line: 4 })];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [sharedCandidate] },
      { line: 4, candidate_count: 1, candidates: [sharedCandidate] },
    ] },
  }));

  // Both rows share candidate 91 but neither selects link (both remain pending)
  const row0Text = text(renderedRow(tree, 0));
  assert.doesNotMatch(row0Text, /Comparte candidatos/, 'no duplicate warning when both are pending');

  const row1Text = text(renderedRow(tree, 1));
  assert.doesNotMatch(row1Text, /Comparte candidatos/, 'no duplicate warning when both are pending');

  // One selects link, other selects new — still no conflict
  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  tree = await selectNewWithCategory(ctx, tree, 4, 'Gasto');
  tree = render(ctx);

  const row0TextAfter = text(renderedRow(tree, 0));
  assert.doesNotMatch(row0TextAfter, /Comparte candidatos/, 'no warning when only one links');

  const row1TextAfter = text(renderedRow(tree, 1));
  assert.doesNotMatch(row1TextAfter, /Comparte candidatos/, 'no warning when only one links');
});

// ---- T3/S3: "Seguir revisando" / "Salir" after batch confirmation ----

test('after confirming a batch with remaining actionable rows, show "Seguir revisando" and "Salir" buttons', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '100.00' }),
    row(2, { line: 5, description: 'Otro pago', debit: '50.00' }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    file: { data_rows: 3, accepted_rows: 3, rejected_rows: 0 },
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '25.50' })] },
      { line: 4, candidate_count: 0, candidates: [] },
      { line: 5, candidate_count: 0, candidates: [] },
    ] },
  }));

  // Select link for P2P row (line 3)
  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  // Leave lines 4 and 5 as pending
  tree = await openReview(ctx, tree);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'link', status: 'linked', transactionId: '91' },
    { line: 4, action: 'pending', status: 'pending', transactionId: null },
    { line: 5, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
  tree = render(ctx);

  // After successful confirmation, should show "Seguir revisando" and "Salir" buttons
  const reviewText = screenText(tree);
  assert.match(reviewText, /Confirmación registrada/);
  assert.match(reviewText, /Seguir revisando/);
  assert.match(reviewText, /Salir/);

  // Should NOT auto-navigate to account
  assert.deepEqual(navigationCalls(ctx), [], 'does not auto-navigate when rows remain');
});

test('"Seguir revisando" closes modal and stays on the same screen with remaining rows actionable', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '100.00' }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '25.50' })] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  tree = await openReview(ctx, tree);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'link', status: 'linked', transactionId: '91' },
    { line: 4, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
  tree = render(ctx);

  // Click "Seguir revisando"
  const continuar = button(tree, 'Seguir revisando');
  assert.ok(continuar, 'continuar button exists');
  await continuar.props.onPress();
  await tick();
  tree = render(ctx);

  // Modal should be closed
  const modal = modalOf(tree);
  assert.ok(modal, 'review modal exists');
  assert.equal(modal.props.visible, false, 'review modal is closed');

  // Should still be on the same screen with line 4 actionable
  assert.match(screenText(tree), /Pago servicio/);
  assert.equal(pageRows(tree).length, 1, 'one row remains actionable');
  assert.equal(pageRows(tree)[0].line, 4, 'line 4 is the remaining row');

  // Should NOT have navigated to account
  assert.deepEqual(navigationCalls(ctx), [], 'stays on the same screen');
});

test('"Salir" closes modal and returns to account once', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '100.00' }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '25.50' })] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  tree = await openReview(ctx, tree);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'link', status: 'linked', transactionId: '91' },
    { line: 4, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
  tree = render(ctx);

  // Click "Salir"
  const salir = button(tree, 'Salir');
  assert.ok(salir, 'salir button exists');
  await salir.props.onPress();
  await tick();

  // Should navigate to account once
  accountReturn(ctx);
  assert.equal(ctx.state.confirmCalls.length, 1, 'only one POST was made');
});

test('after confirming all rows with no remaining, return to account immediately', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50' }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '25.50' })] },
    ] },
  }));

  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  tree = await openReview(ctx, tree);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'link', status: 'linked', transactionId: '91' },
  ] });
  await pending;
  await tick();
  tree = render(ctx);

  // Should auto-navigate to account immediately
  accountReturn(ctx);

  // Should NOT show "Seguir revisando" or "Salir" buttons
  const reviewText = screenText(tree);
  assert.doesNotMatch(reviewText, /Seguir revisando/);
  assert.doesNotMatch(reviewText, /Salir/);
});

test('after "Seguir revisando", can complete another batch with remaining rows', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '100.00' }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '25.50' })] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  // First batch: confirm line 3
  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  tree = await openReview(ctx, tree);

  const request1 = deferred();
  ctx.state.confirmDeferreds.push(request1);
  const pending1 = button(tree, 'Confirmar').props.onPress();
  request1.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'link', status: 'linked', transactionId: '91' },
    { line: 4, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending1;
  await tick();
  tree = render(ctx);

  // Click "Seguir revisando"
  await button(tree, 'Seguir revisando').props.onPress();
  await tick();
  tree = render(ctx);

  // Second batch: confirm line 4
  tree = await selectNewWithCategory(ctx, tree, 4, 'Gasto');
  tree = await openReview(ctx, tree);

  const request2 = deferred();
  ctx.state.confirmDeferreds.push(request2);
  const pending2 = button(tree, 'Confirmar').props.onPress();
  request2.resolve({ statementSha256: DIGEST, results: [
    { line: 4, action: 'new', status: 'created', transactionId: '202' },
  ] });
  await pending2;
  await tick();

  // Should auto-navigate to account now (no remaining rows)
  accountReturn(ctx);
  assert.equal(ctx.state.confirmCalls.length, 2, 'two batches were confirmed');
});

test('filtered P2P submit succeeds, other pending rows remain and are reachable', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '100.00' }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '25.50' })] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  // Filter to P2P only
  tree = await choose(ctx, tree, 'Filtro P2P');
  tree = render(ctx);
  assert.equal(pageRows(tree).length, 1, 'only P2P row is visible');
  assert.equal(pageRows(tree)[0].line, 3, 'P2P row is line 3');

  // Confirm P2P row
  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  tree = await openReview(ctx, tree);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'link', status: 'linked', transactionId: '91' },
    { line: 4, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
  tree = render(ctx);

  // After confirmation, P2P filter is empty (0 P2P), but line 4 remains actionable
  // Click "Seguir revisando" to stay on screen
  await button(tree, 'Seguir revisando').props.onPress();
  await tick();
  tree = render(ctx);

  // P2P filter is still active but empty; switch to Todos to reach line 4
  tree = await choose(ctx, tree, 'Filtro Todos los pendientes');
  tree = render(ctx);

  // Should now see line 4 visible and actionable
  assert.match(screenText(tree), /Pago servicio/);
  assert.equal(pageRows(tree)[0].line, 4, 'line 4 is now visible after filter switch');

  // Line 4 is actionable (can be selected)
  const decision = byLabel(tree, 'Decisión de la línea 4: dejar pendiente');
  assert.ok(decision, 'line 4 is still actionable');
  assert.equal(decision.props.disabled, false, 'line 4 can be decided');
});

// ---- T3/S3 parent review: dead-end and filter regression tests ----

test('header Close after partial success clears confirmation and allows continuing (not dead-end)', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '100.00' }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '25.50' })] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  // Select link for P2P row (line 3)
  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  tree = await openReview(ctx, tree);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'link', status: 'linked', transactionId: '91' },
    { line: 4, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
  tree = render(ctx);

  // Modal shows receipt with "Seguir revisando" and "Salir" buttons
  assert.match(screenText(tree), /Confirmación registrada/);
  assert.ok(button(tree, 'Seguir revisando'), 'continue button shown');
  assert.ok(button(tree, 'Salir'), 'exit button shown');

  // User closes modal via header Close (Android back or X button)
  const closeBtn = byLabel(tree, 'Cerrar revisión sin confirmar');
  assert.ok(closeBtn, 'header close button exists');
  await closeBtn.props.onPress();
  await tick();
  tree = render(ctx);

  // Modal is closed
  const modal = modalOf(tree);
  assert.equal(modal.props.visible, false, 'modal is closed');

  // CRITICAL: User can still open review again and make decisions (not dead-end)
  const reviewBtn = button(tree, 'Revisar confirmación');
  assert.ok(reviewBtn, 'review button is still available');
  assert.equal(reviewBtn.props.disabled, false, 'review button is not disabled after header close');

  // User can continue with remaining rows
  tree = await selectNewWithCategory(ctx, tree, 4, 'Gasto');
  tree = await openReview(ctx, tree);
  assert.match(screenText(tree), /Línea 4/);
  assert.match(screenText(tree), /Categoría: Gasto/);
});

test('after confirming P2P filter that becomes empty, auto-switch to Todos when other rows remain', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const rows = [
    row(0, { debit: null, credit: '25.50' }),
    row(1, { line: 4, description: 'Pago servicio', debit: '100.00' }),
  ];
  let tree = await loadPreview(ctx, result({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '25.50' })] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  // Switch to P2P filter first
  tree = await choose(ctx, tree, 'Filtro P2P');
  tree = render(ctx);
  assert.equal(pageRows(tree).length, 1, 'only P2P row visible');
  assert.equal(pageRows(tree)[0].line, 3, 'line 3 is P2P');

  // Select link for P2P row
  tree = await choose(ctx, tree, 'Decisión de la línea 3: vincular a un movimiento existente');
  tree = await choose(ctx, tree, 'Vincular la línea 3 con el movimiento 91');
  tree = await openReview(ctx, tree);

  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'link', status: 'linked', transactionId: '91' },
    { line: 4, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
  tree = render(ctx);

  // Click "Seguir revisando"
  await button(tree, 'Seguir revisando').props.onPress();
  await tick();
  tree = render(ctx);

  // CRITICAL: Auto-switched to Todos because P2P filter is now empty
  // Line 4 should be visible immediately (no manual filter switch needed)
  assert.match(screenText(tree), /Pago servicio/);
  assert.equal(pageRows(tree)[0].line, 4, 'line 4 is visible after auto-switch to Todos');

  // Verify filter is now Todos
  const todosChip = byLabel(tree, 'Filtro Todos los pendientes');
  assert.ok(todosChip, 'Todos filter chip exists');
  const gastosChip = byLabel(tree, 'Filtro Gastos');
  assert.ok(gastosChip, 'Gastos filter chip exists');
});
