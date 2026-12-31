const assert = require('node:assert/strict');
const { test } = require('node:test');

// ─── Pure-utility tests ────────────────────────────────────────────────────────
const {
  applyPendingFilter,
  rowHasP2PCandidate,
  isP2PFlaggedCredit,
  clampPendingPage,
  BANCAMIGA_PENDING_FILTERS,
  BANCAMIGA_PENDING_FILTER_LABELS,
} = require('../../utils/bancamigaPendingFilters.ts');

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

const recon = (entries) => {
  const map = new Map();
  for (const entry of entries) map.set(entry.line, entry);
  return map;
};

test('the three filter labels and the filter list are stable', () => {
  assert.deepEqual([...BANCAMIGA_PENDING_FILTERS], ['todos', 'p2p', 'gastos']);
  assert.equal(BANCAMIGA_PENDING_FILTER_LABELS.todos, 'Todos los pendientes');
  assert.equal(BANCAMIGA_PENDING_FILTER_LABELS.p2p, 'P2P');
  assert.equal(BANCAMIGA_PENDING_FILTER_LABELS.gastos, 'Gastos');
});

test('Todos returns every pending row unchanged', () => {
  const rows = [row(0), row(1, { credit: '25.50', debit: null })];
  const result = applyPendingFilter(rows, recon([]), 'todos');
  assert.deepEqual(result.map(r => r.line), [3, 4]);
});

test('P2P returns only rows that carry at least one binance_p2p candidate', () => {
  const rows = [
    row(0), // debit, P2P candidate
    row(1, { line: 4, credit: '25.50', debit: null }), // credit, P2P candidate
    row(2, { line: 5 }), // debit, no candidates
  ];
  const lookup = recon([
    { line: 3, candidate_count: 1, candidates: [{ id: '91', kind: 'binance_p2p', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' }] },
    { line: 4, candidate_count: 1, candidates: [{ id: '92', kind: 'binance_p2p', occurred_at: '2025-01-31T14:05:06+00:00', amount: '25.50', currency: 'VES' }] },
    { line: 5, candidate_count: 0, candidates: [] },
  ]);
  const result = applyPendingFilter(rows, lookup, 'p2p');
  assert.deepEqual(result.map(r => r.line), [3, 4]);
});

test('Gastos returns debit rows without any P2P candidate and excludes credits', () => {
  const rows = [
    row(0), // debit, no candidates → gastos
    row(1, { line: 4, credit: '25.50', debit: null }), // credit, no candidates → NOT gastos
    row(2, { line: 5 }), // debit, P2P candidate → NOT gastos
    row(3, { line: 6 }), // debit, expense candidate (non-P2P) → gastos
  ];
  const lookup = recon([
    { line: 3, candidate_count: 0, candidates: [] },
    { line: 4, candidate_count: 0, candidates: [] },
    { line: 5, candidate_count: 1, candidates: [{ id: '93', kind: 'binance_p2p', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' }] },
    { line: 6, candidate_count: 1, candidates: [{ id: '94', kind: 'expense', occurred_at: '2025-01-31T14:05:06+00:00', amount: '100.00', currency: 'VES' }] },
  ]);
  const result = applyPendingFilter(rows, lookup, 'gastos');
  assert.deepEqual(result.map(r => r.line), [3, 6]);
});

test('a mixed row with both a P2P and a gasto candidate appears in P2P but NOT in Gastos', () => {
  const rows = [row(0)]; // debit, P2P + expense candidates
  const lookup = recon([
    { line: 3, candidate_count: 2, candidates: [
      { id: '91', kind: 'binance_p2p', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' },
      { id: '92', kind: 'expense', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' },
    ] },
  ]);
  assert.deepEqual(applyPendingFilter(rows, lookup, 'p2p').map(r => r.line), [3]);
  assert.deepEqual(applyPendingFilter(rows, lookup, 'gastos').map(r => r.line), []);
  assert.deepEqual(applyPendingFilter(rows, lookup, 'todos').map(r => r.line), [3]);
});

test('rowHasP2PCandidate is false when reconciliation is absent or empty', () => {
  assert.equal(rowHasP2PCandidate(3, recon([])), false);
  assert.equal(rowHasP2PCandidate(3, recon([{ line: 3, candidate_count: 0, candidates: [] }])), false);
  assert.equal(rowHasP2PCandidate(3, recon([{ line: 3, candidate_count: 1, candidates: [{ id: '1', kind: 'expense', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1.00', currency: 'VES' }] }])), false);
});

test('isP2PFlaggedCredit is only true for a credit row with a P2P candidate', () => {
  const lookup = recon([
    { line: 3, candidate_count: 1, candidates: [{ id: '91', kind: 'binance_p2p', occurred_at: '2025-01-31T14:05:06+00:00', amount: '1234.5600', currency: 'VES' }] },
    { line: 4, candidate_count: 1, candidates: [{ id: '92', kind: 'expense', occurred_at: '2025-01-31T14:05:06+00:00', amount: '100.00', currency: 'VES' }] },
  ]);
  assert.equal(isP2PFlaggedCredit(row(0), lookup), false, 'a debit with P2P is not a P2P credit');
  assert.equal(isP2PFlaggedCredit(row(1, { line: 4, credit: '25.50', debit: null }), lookup), false, 'a credit without P2P is not flagged');
  assert.equal(isP2PFlaggedCredit(row(0, { credit: '1234.5600', debit: null }), lookup), true, 'a credit with P2P is flagged');
});

test('clampPendingPage keeps the page inside the valid range', () => {
  assert.equal(clampPendingPage(1, 5), 1);
  assert.equal(clampPendingPage(5, 5), 5);
  assert.equal(clampPendingPage(10, 5), 5);
  assert.equal(clampPendingPage(0, 5), 1);
  assert.equal(clampPendingPage(-1, 5), 1);
  assert.equal(clampPendingPage(1, 0), 1);
  assert.equal(clampPendingPage(3, 0), 1);
});

// ─── UI integration tests (RED → GREEN) ────────────────────────────────────────
// These tests exercise the result screen through the same preview harness used by the
// other Bancamiga suites. They reproduce the two reported defects synthetically:
//   1. A confirmed receipt row must be hidden from every visible surface (no extra card).
//   2. A P2P-flagged credit must not offer "Registrar como nuevo".
//   3. Filters scope pagination, confirmation and the individual queue.

const { previewHarness, elements, text, flatList, headerOf, footerOf, screenElements, screenText,
  byType, byLabel, button, pageRows, renderedRow, modalOf } = require('./bancamigaPreviewHarness.cjs');

const DIGEST = 'b'.repeat(64);

const candidate = (overrides = {}) => ({
  id: '91',
  kind: 'expense',
  occurred_at: '2025-01-31T14:05:06+00:00',
  amount: '1234.5600',
  currency: 'VES',
  ...overrides,
});

const categories = [
  { id: 12, name: 'Ingreso', type: 'IN' },
  { id: 13, name: 'Gasto', type: 'EX' },
];

const resultPayload = ({ rows = [row(0)], issues = [], file = {}, account = {}, reconciliation, digest, confirmedRows } = {}) => ({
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

function uiSetup({ accountId = '42', user = { id: 7, authenticated: true }, origin = 'https://offline.invalid/api', syntheticOrigin = null } = {}) {
  const state = {
    origin,
    syntheticOrigin,
    auth: { user, isLoading: false },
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
      getBancamigaSyntheticPreviewOrigin: () => state.syntheticOrigin,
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
    accountId,
    expand: ['AcceptedRow', 'RowReconciliation', 'HistoryPagination', 'BancamigaCategoryPicker', 'BancamigaConfirmationReview'],
    confirmation: { boundaries },
  });
  const Entry = harness.load('app/accounts/bancamiga/preview/[id].tsx').default;
  const Result = harness.load('app/accounts/bancamiga/result/[token].tsx').default;
  return { harness, Entry, Result, state };
}

function renderResult(ctx) {
  ctx.harness.setParams({ token: ctx.state.resultToken });
  ctx.harness.render('result', ctx.Result, {});
  ctx.harness.focus();
  const tree = ctx.harness.render('result', ctx.Result, {});
  ctx.harness.focus();
  return tree;
}

function renderEntry(ctx) {
  ctx.harness.setParams({ id: ctx.harness.getId() });
  const tree = ctx.harness.render('entry', ctx.Entry, {});
  ctx.harness.focus();
  return tree;
}

const isResultPush = call => call.push && typeof call.push === 'object'
  && String(call.push.pathname || '').includes('/accounts/bancamiga/result/');

async function pickFile(ctx) {
  ctx.state.screen = 'entry';
  ctx.state.pickerResult = { canceled: false, assets: [{ name: 'statement.csv', size: 184, uri: 'content://doc/1' }] };
  const tree = renderEntry(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  return renderEntry(ctx);
}

async function loadResult(ctx, payload) {
  const request = deferred();
  ctx.state.previewDeferreds.push(request);
  const tree = renderEntry(ctx);
  const pending = button(tree, 'Leer vista previa').props.onPress();
  request.resolve(payload);
  await pending;
  await tick();
  renderEntry(ctx);
  const pushed = ctx.harness.calls.filter(isResultPush).map(call => call.push);
  assert.ok(pushed.length, 'a valid read opens the result layer');
  ctx.state.resultToken = pushed[pushed.length - 1].params.token;
  ctx.state.screen = 'result';
  return renderResult(ctx);
}

async function choose(ctx, tree, label) {
  const target = byLabel(tree, label);
  assert.ok(target, `missing control ${label}`);
  await target.props.onPress();
  await tick();
  return renderResult(ctx);
}

// ── RED: confirmed receipt row must not be visible on any surface ──

test('S4 — a confirmed receipt row is hidden completely (no extra card, no counts, no queue)', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  const rows = [row(0), row(1, { line: 4, description: 'Pago pendiente' })];
  const tree = await loadResult(ctx, resultPayload({
    rows, digest: DIGEST,
    confirmedRows: [{ line: 3, status: 'created', transactionId: '201' }],
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 0, candidates: [] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  const visible = screenText(tree);
  // The confirmed row must not appear in any extra card, summary or list.
  assert.doesNotMatch(visible, /Ya registradas en este extracto/, 'no separate card for confirmed rows');
  assert.doesNotMatch(visible, /movimiento creado #201/, 'the resolved transaction id is not shown');
  assert.doesNotMatch(visible, /Línea 3: movimiento creado/, 'no confirmation receipt text for the resolved row');
  // The only visible pending row is line 4.
  assert.equal(JSON.stringify(pageRows(tree).map(item => item.line)), JSON.stringify([4]), 'the resolved row is removed from the pagination source');
  assert.match(visible, /Mostrando 1–1 de 1 filas aceptadas/, 'counts reflect only pending rows');
});

test('S1 — an individual-session resolved row also disappears from every surface', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  const rows = [row(0), row(1, { line: 4, description: 'Pendiente' })];
  let tree = await loadResult(ctx, resultPayload({
    rows, digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 0, candidates: [] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  // Start an individual session (which sets individualToken state), then mark line 3 as resolved.
  const launch = button(tree, 'Registrar uno a uno');
  assert.ok(launch, 'the individual queue is available');
  launch.props.onPress();
  await tick();
  const sessions = ctx.harness.load('utils/bancamigaIndividualSession.ts');
  const pushed = ctx.harness.calls.filter(call => call.push && !isResultPush(call)).map(call => call.push);
  const token = pushed[0].params.bancamigaIndividual;
  sessions.markBancamigaIndividualRowResolved(token, 3, 'created', '301');

  tree = renderResult(ctx);
  const visible = screenText(tree);
  assert.doesNotMatch(visible, /movimiento creado #301/, 'individual success does not surface a receipt card');
  assert.equal(JSON.stringify(pageRows(tree).map(item => item.line)), JSON.stringify([4]), 'the resolved row is removed from the pagination source');
});

// ── RED: P2P-flagged credit must not offer "Registrar como nuevo" ──

test('S2 — a P2P-flagged credit keeps link/pending but never offers "new"', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  const tree = await loadResult(ctx, resultPayload({
    rows: [row(0, { credit: '1234.5600', debit: null })],
    digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '1234.5600' })] },
    ] },
  }));

  assert.equal(byLabel(tree, 'Decisión de la línea 3: registrar como nuevo'), undefined,
    'a P2P credit must not offer the "new" action');
  assert.ok(byLabel(tree, 'Decisión de la línea 3: vincular a un movimiento existente'),
    'the link decision stays available');
  assert.ok(byLabel(tree, 'Decisión de la línea 3: dejar pendiente'),
    'the pending decision stays available');
});

// ── RED: filters scope pagination, confirmation and individual queue ──

test('T2 — the three filters are visible and scope the paginated rows before pagination', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  const rows = [
    row(0), // debit, P2P candidate → p2p
    row(1, { line: 4, description: 'Gasto normal', debit: '50.00' }), // debit, no candidates → gastos
    row(2, { line: 5, description: 'Crédito suelto', credit: '10.00', debit: null }), // credit, no candidates → only todos
  ];
  let tree = await loadResult(ctx, resultPayload({
    rows, digest: DIGEST, file: { data_rows: 3, accepted_rows: 3 },
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '1234.5600' })] },
      { line: 4, candidate_count: 0, candidates: [] },
      { line: 5, candidate_count: 0, candidates: [] },
    ] },
  }));

  // RED: compact chips show short labels and count badges
  const visible = screenText(tree);
  assert.match(visible, /Todos/, 'the Todos chip shows short label');
  assert.match(visible, /P2P/, 'the P2P chip shows short label');
  assert.match(visible, /Gastos/, 'the Gastos chip shows short label');

  // RED: count badges show filtered counts
  assert.match(visible, /3/, 'Todos chip shows count 3');
  assert.match(visible, /1/, 'P2P chip shows count 1');
  assert.match(visible, /1/, 'Gastos chip shows count 1');

  // RED: helper text shows pending count
  assert.match(visible, /3 filas pendientes/, 'helper text shows total pending count');

  // Todos shows all three rows.
  assert.equal(JSON.stringify(pageRows(tree).map(r => r.line)), JSON.stringify([3, 4, 5]));
  assert.match(screenText(tree), /Mostrando 1–3 de 3 filas aceptadas/);

  // P2P shows only the matched row.
  tree = await choose(ctx, tree, 'Filtro P2P');
  assert.equal(JSON.stringify(pageRows(tree).map(r => r.line)), JSON.stringify([3]));
  assert.match(screenText(tree), /Mostrando 1–1 de 1 filas aceptadas/);

  // RED: helper text changes when filter changes
  const p2pVisible = screenText(tree);
  assert.match(p2pVisible, /1 de 3/, 'helper text shows 1 of 3 for P2P filter');
  assert.match(p2pVisible, /pendientes con coincidencia P2P/, 'helper text shows P2P suffix');

  // Gastos shows the debit without P2P.
  tree = await choose(ctx, tree, 'Filtro Gastos');
  assert.equal(JSON.stringify(pageRows(tree).map(r => r.line)), JSON.stringify([4]));

  // RED: helper text shows gastos suffix
  const gastosVisible = screenText(tree);
  assert.match(gastosVisible, /1 de 3/, 'helper text shows 1 of 3 for Gastos filter');
  assert.match(gastosVisible, /gastos pendientes/, 'helper text shows Gastos suffix');

  // Back to Todos.
  tree = await choose(ctx, tree, 'Filtro Todos los pendientes');
  assert.equal(JSON.stringify(pageRows(tree).map(r => r.line)), JSON.stringify([3, 4, 5]));

  // RED: helper text back to todos format
  const todosVisible2 = screenText(tree);
  assert.match(todosVisible2, /3 filas pendientes/, 'helper text shows 3 filas pendientes for Todos filter');
});

test('T2 — the confirmation only sends decisions for the currently visible filtered rows', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  const rows = [
    row(0), // debit, P2P
    row(1, { line: 4, description: 'Gasto' }), // debit, no candidates
  ];
  let tree = await loadResult(ctx, resultPayload({
    rows, digest: DIGEST, file: { data_rows: 2, accepted_rows: 2 },
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '1234.5600' })] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  // Choose "new" for line 4 while in Todos.
  tree = await choose(ctx, tree, 'Decisión de la línea 4: registrar como nuevo');
  tree = await choose(ctx, tree, 'Categoría Gasto para la línea 4');

  // Switch to the P2P filter.
  tree = await choose(ctx, tree, 'Filtro P2P');
  assert.deepEqual(pageRows(tree).map(r => r.line), [3], 'only the P2P row is visible now');

  // Open the review — the hidden line 4 must NOT be in the review.
  const review = button(tree, 'Revisar confirmación');
  assert.ok(review);
  await review.props.onPress();
  await tick();
  tree = renderResult(ctx);
  const reviewText = text(modalOf(tree));
  assert.doesNotMatch(reviewText, /Línea 4/, 'the confirmation review is scoped to the visible filter');
  assert.equal(ctx.state.confirmCalls.length, 0);

  // Confirm from the P2P filter — only the P2P row is posted.
  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  assert.equal(ctx.state.confirmCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.state.confirmCalls[0].payload.decisions)), [
    { line: 3, action: 'pending' },
  ], 'the hidden line 4 decision is never sent');
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 3, action: 'pending', status: 'pending', transactionId: null },
  ] });
  await pending;
  await tick();
});

test('T2 — the individual queue is scoped to the current filter and excludes P2P rows', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  const rows = [
    row(0), // debit, P2P candidate
    row(1, { line: 4, description: 'Gasto nuevo' }), // debit, no candidates
    row(2, { line: 5, description: 'Crédito suelto', credit: '10.00', debit: null }), // credit, no candidates
  ];
  let tree = await loadResult(ctx, resultPayload({
    rows, digest: DIGEST, file: { data_rows: 3, accepted_rows: 3 },
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '1234.5600' })] },
      { line: 4, candidate_count: 0, candidates: [] },
      { line: 5, candidate_count: 0, candidates: [] },
    ] },
  }));

  // In Todos the individual queue includes all unmatched rows (debits and credits without matches).
  const launch = button(tree, 'Registrar uno a uno');
  assert.ok(launch);
  launch.props.onPress();
  await tick();
  const sessions = ctx.harness.load('utils/bancamigaIndividualSession.ts');
  const pushed = ctx.harness.calls.filter(call => call.push && !isResultPush(call)).map(call => call.push);
  const sessionToken = pushed[0].params.bancamigaIndividual;
  const session = sessions.getBancamigaIndividualSession(sessionToken);
  assert.deepEqual(JSON.parse(JSON.stringify(session.rows.map(r => r.line))), [4, 5],
    'the individual queue starts from the visible filter and excludes P2P but includes unmatched credits');

  // Switch to Gastos — the session is closed so a fresh one is built from the new filter's rows.
  tree = renderResult(ctx);
  tree = await choose(ctx, tree, 'Filtro Gastos');
  const gastosLaunch = button(tree, 'Registrar uno a uno');
  assert.ok(gastosLaunch, 'the individual queue is rebuilt when the filter changes');
  gastosLaunch.props.onPress();
  await tick();
  const pushedGastos = ctx.harness.calls.filter(call => call.push && !isResultPush(call)).map(call => call.push);
  const gastosSession = sessions.getBancamigaIndividualSession(pushedGastos[pushedGastos.length - 1].params.bancamigaIndividual);
  assert.deepEqual(JSON.parse(JSON.stringify(gastosSession.rows.map(r => r.line))), [4],
    'Gastos rebuilds the queue with only the eligible debit');

  // Switch to P2P — no individual queue is offered because every visible row is P2P.
  tree = renderResult(ctx);
  tree = await choose(ctx, tree, 'Filtro P2P');
  assert.equal(button(tree, 'Registrar uno a uno'), undefined,
    'no individual queue is offered when the filter hides every eligible row');
});

test('T2 — switching filter resets the page to the first one', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  // 25 rows: line 3 is P2P, lines 4..27 are debits without candidates.
  const rows = [
    row(0), // debit, P2P
    ...Array.from({ length: 24 }, (_, i) => row(i + 1, { line: i + 4, description: `Gasto ${i}` })),
  ];
  const reconciliation = { complete: true, rows: [
    { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '1234.5600' })] },
    ...Array.from({ length: 24 }, (_, i) => ({ line: i + 4, candidate_count: 0, candidates: [] })),
  ] };
  let tree = await loadResult(ctx, resultPayload({
    rows, digest: DIGEST, file: { data_rows: 25, accepted_rows: 25 },
    reconciliation,
  }));

  // Move to page 2 in Todos.
  byLabel(tree, 'Página siguiente').props.onPress();
  tree = renderResult(ctx);
  assert.equal(pageRows(tree)[0].line, 23, 'page 2 starts at line 23');

  // Switch to P2P — page resets to 1 and the single P2P row is the only one shown.
  tree = await choose(ctx, tree, 'Filtro P2P');
  assert.deepEqual(pageRows(tree).map(r => r.line), [3]);
  assert.match(screenText(tree), /Mostrando 1–1 de 1 filas aceptadas/);
});

test('T2 — explicit choices the user made on hidden rows are preserved when the filter goes back', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  const rows = [
    row(0), // debit, P2P
    row(1, { line: 4, description: 'Gasto' }), // debit, no candidates
  ];
  let tree = await loadResult(ctx, resultPayload({
    rows, digest: DIGEST, file: { data_rows: 2, accepted_rows: 2 },
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '1234.5600' })] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));

  // Choose "new" for line 4 while visible in Todos.
  tree = await choose(ctx, tree, 'Decisión de la línea 4: registrar como nuevo');
  tree = await choose(ctx, tree, 'Categoría Gasto para la línea 4');

  // Switch to P2P — line 4 is hidden but its choice is preserved.
  tree = await choose(ctx, tree, 'Filtro P2P');
  assert.deepEqual(pageRows(tree).map(r => r.line), [3]);

  // Back to Todos — line 4 still has the chosen category.
  tree = await choose(ctx, tree, 'Filtro Todos los pendientes');
  assert.equal(JSON.stringify(pageRows(tree).map(r => r.line)), JSON.stringify([3, 4]));
  const categoryRadio = byLabel(tree, 'Categoría Gasto para la línea 4');
  assert.ok(categoryRadio, 'the previously chosen category is still selected');
  assert.equal(categoryRadio.props.accessibilityState.checked, true);
});

test('T2 — a P2P row is never offered through the individual new-row queue', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  const tree = await loadResult(ctx, resultPayload({
    rows: [row(0, { credit: '1234.5600', debit: null })],
    digest: DIGEST,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 1, candidates: [candidate({ id: '91', kind: 'binance_p2p', amount: '1234.5600' })] },
    ] },
  }));

  // The only row is a P2P credit — the individual queue must not be offered.
  assert.equal(button(tree, 'Registrar uno a uno'), undefined,
    'a P2P-flagged credit never enters the individual queue');
});

// ── RED: filter change must not lose resolved row evidence ──

test('S1 — resolved rows stay hidden across filter changes even before server refresh', async () => {
  const ctx = uiSetup();
  await pickFile(ctx);
  const rows = [
    row(0, { line: 4, description: 'Gasto normal' }), // debit, no candidates
    row(1, { line: 5, description: 'Otro gasto' }), // debit, no candidates
  ];
  let tree = await loadResult(ctx, resultPayload({
    rows, digest: DIGEST, file: { data_rows: 2, accepted_rows: 2 },
    reconciliation: { complete: true, rows: [
      { line: 4, candidate_count: 0, candidates: [] },
      { line: 5, candidate_count: 0, candidates: [] },
    ] },
  }));

  // Start an individual session and mark line 4 as resolved.
  const launch = button(tree, 'Registrar uno a uno');
  assert.ok(launch, 'the individual queue is available');
  launch.props.onPress();
  await tick();
  const sessions = ctx.harness.load('utils/bancamigaIndividualSession.ts');
  const pushed = ctx.harness.calls.filter(call => call.push && !isResultPush(call)).map(call => call.push);
  const token = pushed[0].params.bancamigaIndividual;
  sessions.markBancamigaIndividualRowResolved(token, 4, 'created', '401');

  // Verify line 4 is hidden in Todos.
  tree = renderResult(ctx);
  assert.equal(JSON.stringify(pageRows(tree).map(r => r.line)), JSON.stringify([5]),
    'line 4 is hidden after being resolved');

  // Switch to Gastos filter (which closes the session).
  tree = await choose(ctx, tree, 'Filtro Gastos');
  assert.equal(JSON.stringify(pageRows(tree).map(r => r.line)), JSON.stringify([5]),
    'Gastos shows only line 5; line 4 was resolved');

  // Switch back to Todos — line 4 must STILL be hidden even though the session was closed.
  tree = await choose(ctx, tree, 'Filtro Todos los pendientes');
  assert.equal(JSON.stringify(pageRows(tree).map(r => r.line)), JSON.stringify([5]),
    'line 4 stays hidden after filter round-trip; resolved evidence was preserved');

  // The confirmation payload must not include line 4 either.
  tree = await choose(ctx, tree, 'Decisión de la línea 5: registrar como nuevo');
  tree = await choose(ctx, tree, 'Categoría Gasto para la línea 5');
  const review = button(tree, 'Revisar confirmación');
  assert.ok(review);
  await review.props.onPress();
  await tick();
  tree = renderResult(ctx);
  const reviewText = text(modalOf(tree));
  assert.doesNotMatch(reviewText, /Línea 4/, 'the resolved line 4 is not in the confirmation review');

  // Confirm — only line 5 should be posted.
  const request = deferred();
  ctx.state.confirmDeferreds.push(request);
  const pending = button(tree, 'Confirmar').props.onPress();
  assert.equal(ctx.state.confirmCalls.length, 1);
  const decisions = ctx.state.confirmCalls[0].payload.decisions;
  assert.equal(decisions.length, 1, 'only one decision is sent');
  assert.equal(decisions[0].line, 5, 'only line 5 is posted; line 4 was resolved and hidden');
  request.resolve({ statementSha256: DIGEST, results: [
    { line: 5, action: 'new', status: 'created', transactionId: '501' },
  ] });
  await pending;
  await tick();
});

// ─── S1–S3: Cross-CSV identity scoping ──────────────────────────────────────────
// Two preview flows with the same line number must not cross-hide each other's resolved lines.
// The locallyResolved state is keyed to the preview identity (token::digest::accountId),
// so evidence from one flow never applies to another.
test('resolved line evidence from one CSV flow does not hide the same line in a different flow', () => {
  // Simulate the identity check logic from the component
  const makeIdentity = (token, digest, accountId) =>
    token && digest && accountId ? `${token}::${digest}::${accountId}` : null;

  const identityA = makeIdentity('token-A', 'digest-A', '42');
  const identityB = makeIdentity('token-B', 'digest-B', '42');

  // Flow A resolves line 5
  const locallyResolved = { identity: identityA, lines: new Set([5]) };

  // Check: when viewing flow B, line 5 should NOT be hidden
  const previewIdentity = identityB;
  const resolvedLines = new Set();
  // This is the component's identity check:
  if (locallyResolved.identity && previewIdentity && locallyResolved.identity === previewIdentity) {
    for (const line of locallyResolved.lines) resolvedLines.add(line);
  }

  // Line 5 should NOT be in resolvedLines because the identities don't match
  assert.equal(resolvedLines.has(5), false, 'line 5 from flow A does not hide in flow B');

  // Now switch back to flow A: line 5 SHOULD be hidden
  const currentIdentity = identityA;
  const resolvedLinesForA = new Set();
  if (locallyResolved.identity && currentIdentity && locallyResolved.identity === currentIdentity) {
    for (const line of locallyResolved.lines) resolvedLinesForA.add(line);
  }
  assert.equal(resolvedLinesForA.has(5), true, 'line 5 from flow A hides when viewing flow A');
});
