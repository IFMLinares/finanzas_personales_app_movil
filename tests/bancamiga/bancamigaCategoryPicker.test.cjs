const assert = require('node:assert/strict');
const { test } = require('node:test');
const { previewHarness, elements, text, flatList, screenElements, byLabel, button, pageRows, renderedRow } = require('./bancamigaPreviewHarness.cjs');

const DIGEST = 'b'.repeat(64);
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
  description: `Movimiento ${index}`,
  debit: '10.00',
  credit: null,
  balance: '10000.00',
  ...overrides,
});

const result = ({ rows = [row(0)], reconciliation, digest = DIGEST } = {}) => ({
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

const expenseCategories = [
  { id: 101, name: 'Alimentación', type: 'EX' },
  { id: 102, name: 'Transporte', type: 'EX' },
  { id: 103, name: 'Servicios', type: 'EX' },
  { id: 104, name: 'Salud', type: 'EX' },
  { id: 105, name: 'Educación', type: 'EX' },
  { id: 106, name: 'Entretenimiento', type: 'EX' },
  { id: 107, name: 'Hogar', type: 'EX' },
];
const incomeCategories = [
  { id: 201, name: 'Salario', type: 'IN' },
  { id: 202, name: 'Freelance', type: 'IN' },
  { id: 203, name: 'Ventas', type: 'IN' },
  { id: 204, name: 'Intereses', type: 'IN' },
  { id: 205, name: 'Reembolso', type: 'IN' },
  { id: 206, name: 'Regalo', type: 'IN' },
  { id: 207, name: 'Bono', type: 'IN' },
];
const categories = [...expenseCategories, ...incomeCategories];

function setup() {
  const state = {
    origin: 'https://offline.invalid/api',
    auth: { user: { id: 7, authenticated: true }, isLoading: false },
    pickerResult: { canceled: true, assets: null },
    previewDeferreds: [],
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
      getDocumentAsync: async () => state.pickerResult,
    },
    '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries: async () => {} }) },
    '@/services/financeService': {
      financeService: {
        getAccount: async id => ({ id, name: 'Bancamiga VES', currency_detail: { code: 'VES' } }),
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
      confirmBancamigaStatement: () => { throw new Error('unexpected confirmation call'); },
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

function enterResult(ctx) {
  const pushed = ctx.harness.calls.filter(isResultPush).map(call => call.push);
  assert.ok(pushed.length, 'a valid read opens the result layer');
  ctx.state.resultToken = pushed[pushed.length - 1].params.token;
  ctx.state.screen = 'result';
}

const entryScreen = ctx => { ctx.state.screen = 'entry'; return render(ctx); };

function pickerRoot(tree, line) {
  return byLabel(tree, `Categorías para la línea ${line}`);
}
const pickerNodes = (tree, line) => {
  const root = pickerRoot(tree, line);
  return root ? elements(root) : [];
};
const pickerByLabel = (tree, line, label) => pickerNodes(tree, line)
  .find(node => node.props && node.props.accessibilityLabel === label);
const pickerText = (tree, line) => text(pickerRoot(tree, line) ?? []);
const categoryControl = (tree, line, name) => pickerByLabel(tree, line, `Categoría ${name} para la línea ${line}`);

async function choose(ctx, tree, label) {
  const target = byLabel(tree, label);
  assert.ok(target, `missing control ${label}`);
  await target.props.onPress();
  await tick();
  return render(ctx);
}

async function selectNew(ctx, tree, line) {
  return choose(ctx, tree, `Decisión de la línea ${line}: registrar como nuevo`);
}

async function setQuery(ctx, tree, line, value) {
  const input = pickerByLabel(tree, line, `Buscar categoría para la línea ${line}`);
  assert.ok(input, `missing category search for line ${line}`);
  await input.props.onChangeText(value);
  await tick();
  return render(ctx);
}

async function pressPickerPage(ctx, tree, line, label) {
  const target = pickerByLabel(tree, line, label);
  assert.ok(target, `missing ${label} for line ${line}`);
  await target.props.onPress();
  await tick();
  return render(ctx);
}

async function pickValidFile(ctx) {
  ctx.state.screen = 'entry';
  ctx.state.pickerResult = { canceled: false, assets: [{ name: 'statement.csv', size: 184, uri: 'content://doc/1' }] };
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
  render(ctx);
  enterResult(ctx);
  return render(ctx);
}

async function openTwoRows(ctx) {
  await pickValidFile(ctx);
  const rows = [row(0), row(1, { line: 4, debit: null, credit: '20.00' })];
  let tree = await loadPreview(ctx, result({
    rows,
    reconciliation: { complete: true, rows: [
      { line: 3, candidate_count: 0, candidates: [] },
      { line: 4, candidate_count: 0, candidates: [] },
    ] },
  }));
  tree = await selectNew(ctx, tree, 3);
  tree = await selectNew(ctx, tree, 4);
  return tree;
}

test('the new-movement picker shows five matching categories per page and filters before paginating', async () => {
  const ctx = setup();
  let tree = await openTwoRows(ctx);

  assert.ok(pickerRoot(tree, 3), 'the row exposes its own category picker');
  assert.match(pickerText(tree, 3), /Mostrando 1–5 de 7 categorías/);
  assert.ok(categoryControl(tree, 3, 'Alimentación'));
  assert.ok(categoryControl(tree, 3, 'Educación'));
  assert.equal(categoryControl(tree, 3, 'Entretenimiento'), undefined, 'the sixth match stays on the next page');
  assert.equal(categoryControl(tree, 3, 'Salario'), undefined, 'the opposite direction is filtered out');

  tree = await pressPickerPage(ctx, tree, 3, 'Página siguiente');
  assert.match(pickerText(tree, 3), /Mostrando 6–7 de 7 categorías/);
  assert.ok(categoryControl(tree, 3, 'Entretenimiento'));
  assert.ok(categoryControl(tree, 3, 'Hogar'));
  assert.equal(categoryControl(tree, 3, 'Alimentación'), undefined);

  tree = await setQuery(ctx, tree, 3, '  ALIMENTACION ');
  assert.match(pickerText(tree, 3), /Mostrando 1–1 de 1 categorías/);
  assert.ok(categoryControl(tree, 3, 'Alimentación'), 'case, accents and surrounding spaces are ignored');
  assert.equal(categoryControl(tree, 3, 'Transporte'), undefined);
  assert.doesNotMatch(pickerText(tree, 3), /Página\s+2\s+\/\s+2/, 'the query returns to the first page');

  tree = await setQuery(ctx, tree, 3, 'transport');
  assert.ok(categoryControl(tree, 3, 'Transporte'));
  assert.equal(categoryControl(tree, 3, 'Alimentación'), undefined);

  tree = await setQuery(ctx, tree, 3, 'educ');
  assert.ok(categoryControl(tree, 3, 'Educación'));
});

test('each statement row keeps its own search and page while the chosen category survives off-page and off-query', async () => {
  const ctx = setup();
  let tree = await openTwoRows(ctx);

  tree = await setQuery(ctx, tree, 3, 'salud');
  assert.match(pickerText(tree, 4), /Mostrando 1–5 de 7 categorías/, 'the other row keeps its own unfiltered page');
  assert.ok(categoryControl(tree, 4, 'Salario'));

  tree = await setQuery(ctx, tree, 3, '');
  tree = await pressPickerPage(ctx, tree, 3, 'Página siguiente');
  assert.match(pickerText(tree, 3), /Página\s+2\s+\/\s+2/);
  assert.match(pickerText(tree, 4), /Página\s+1\s+\/\s+2/, 'paging one row never pages another');
  tree = await choose(ctx, tree, 'Categoría Entretenimiento para la línea 3');

  tree = await setQuery(ctx, tree, 3, 'zzz');
  assert.match(pickerText(tree, 3), /No se encontraron categorías que coincidan con la búsqueda/);
  assert.ok(categoryControl(tree, 3, 'Entretenimiento'), 'the chosen category is retained off-query');
  assert.equal(categoryControl(tree, 4, 'Regalo'), undefined, 'the other row stays on its own first page');

  tree = await setQuery(ctx, tree, 3, '');
  assert.match(pickerText(tree, 3), /Página\s+1\s+\/\s+2/, 'changing the query resets to the first page');
  assert.ok(categoryControl(tree, 3, 'Entretenimiento'), 'the chosen category stays visible even off-page');
  assert.equal(categoryControl(tree, 3, 'Entretenimiento').props.accessibilityState.checked, true);

  const review = button(tree, 'Revisar confirmación');
  await review.props.onPress();
  await tick();
  tree = render(ctx);
  assert.match(screenElements(tree).map(node => text(node)).join(' '), /Categoría: Entretenimiento/);
});

test('a fresh statement preview clears the per-row search and page state', async () => {
  const ctx = setup();
  let tree = await openTwoRows(ctx);

  tree = await setQuery(ctx, tree, 3, 'salud');
  tree = await setQuery(ctx, tree, 3, '');
  tree = await pressPickerPage(ctx, tree, 3, 'Página siguiente');
  assert.match(pickerText(tree, 3), /Página\s+2\s+\/\s+2/);

  tree = await pickValidFile(ctx);
  tree = await loadPreview(ctx, result({
    rows: [row(0)],
    reconciliation: { complete: true, rows: [{ line: 3, candidate_count: 0, candidates: [] }] },
  }));
  tree = await selectNew(ctx, tree, 3);

  assert.match(pickerText(tree, 3), /Mostrando 1–5 de 7 categorías/);
  assert.match(pickerText(tree, 3), /Página\s+1\s+\/\s+2/);
  assert.ok(categoryControl(tree, 3, 'Alimentación'));
  assert.equal(categoryControl(tree, 3, 'Entretenimiento'), undefined);
});
