/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');
function loader(boundaries = {}) {
  const cache = new Map();
  return function load(relative) {
    const filename = path.resolve(root, relative);
    assert.ok(filename.startsWith(root + path.sep));
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      fileName: filename,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
    }).outputText;
    const localRequire = name => {
      if (Object.hasOwn(boundaries, name)) return boundaries[name];
      assert.ok(name.startsWith('.') || name.startsWith('@/'), `External boundary denied: ${name}`);
      const base = name.startsWith('@/') ? path.resolve(root, name.slice(2)) : path.resolve(path.dirname(filename), name);
      const resolved = ['.ts', '.tsx'].map(ext => base + ext).find(file => fs.existsSync(file));
      assert.ok(resolved, `Local module missing: ${name}`);
      return load(path.relative(root, resolved));
    };
    // No fetch, process, native HTTP, or unrestricted require in executed application code.
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { URL, URLSearchParams, AbortController, console }, { filename })(localRequire, module, module.exports);
    return module.exports;
  };
}
const load = loader();
const plain = value => JSON.parse(JSON.stringify(value));
const finance = load('utils/vehicleFinance.ts');
// Captured from the isolated backend test_recovery.py in-process responses.
const recoveryFixture = require('./backend-recovery.json');

test('money input normalizes comma without binary float or precision loss', () => {
  assert.equal(finance.moneyInput('9999999999999,999999'), '9999999999999.999999');
  assert.equal(finance.moneyInput('0.000001'), '0.000001');
});
test('money input rejects nonpositive, nonfinite, excessive precision and numeric values', () => {
  for (const value of ['0', '-1', 'NaN', 'Infinity', '1e3', '10000000000000', '1.0000001', true, 1.1, '', '1,2.3']) {
    assert.throws(() => finance.moneyInput(value), undefined, String(value));
  }
});
test('backend decimal strings are formatted exactly, including very large projections', () => {
  assert.equal(finance.formatMoney('999999999999999999999999.1234', 'VES'), 'Bs 999.999.999.999.999.999.999.999,1234');
  assert.equal(finance.formatMoney('0.0000', 'USD'), 'USD 0,0000');
});

const resources = {
  accounts: [{ id: 1, name: 'Cash', currency_detail: { code: 'USD' } }, { id: 2, name: 'Bank', currency_detail: { code: 'VES' } }],
  categories: [{ id: 3, name: 'Repairs', type: 'EX' }],
};
const expense = { id: 9, type: 'EX', amount: '999999999999999.9999', account: 1, category: 3, date: '2026-01-01', title: 'Oil', destination_account: null, destination_amount: null, exchange_rate: null };
const draft = { mode: 'new_expense', account: 1, category: 3, original_amount: '2,500000', original_currency: 'USD', ves_per_usd: '40,123456' };
const eventPayload = { category: 'maintenance', date: '2026-09-30', financial: { ...draft, original_amount: '2.500000', ves_per_usd: '40.123456' } };
const scope = { user: 4, vehicle: 7, event: null };

test('three explicit modes whitelist fields and explicit selected rate overrides cached preference', () => {
  assert.deepEqual(plain(finance.buildFinancial({ mode: 'no_cost' }, resources)), { mode: 'no_cost' });
  const payload = finance.buildFinancial({ ...draft, use_cached_bcv: true }, resources);
  assert.equal(payload.original_amount, '2.500000');
  assert.equal(payload.ves_per_usd, '40.123456');
  assert.equal('use_cached_bcv' in payload, false);
  assert.deepEqual(plain(finance.buildFinancial({ mode: 'existing_expense', expense: 9, ves_per_usd: '40' }, { ...resources, expenses: [expense] })), { mode: 'existing_expense', expense: 9, ves_per_usd: '40' });
});
test('financial validation rejects foreign selections, income categories and missing actual historical rate', () => {
  for (const change of [{ account: 99 }, { category: 99 }, { original_currency: 'EUR' }, { ves_per_usd: '' }, { original_amount: '0' }]) {
    assert.throws(() => finance.buildFinancial({ ...draft, ...change }, resources));
  }
  assert.throws(() => finance.buildFinancial({ mode: 'existing_expense', expense: 9 }, { ...resources, expenses: [expense] }));
  assert.throws(() => finance.buildFinancial({ mode: 'existing_expense', expense: 10, ves_per_usd: '40' }, { ...resources, expenses: [expense] }));
  assert.throws(() => finance.buildFinancial({ mode: 'no_cost', original_amount: '1' }, resources));
});
test('expense chooser accepts only positive EX with owned supported account and EX category', () => {
  assert.equal(finance.linkableExpense(expense, resources), true);
  for (const change of [{ type: 'IN' }, { amount: '0' }, { amount: 5 }, { account: 99 }, { category: null }, { category: 99 }, { destination_account: 2 }, { exchange_rate: '1' }]) {
    assert.equal(finance.linkableExpense({ ...expense, ...change }, resources), false);
  }
});
function memoryStorage() {
  const values = new Map();
  return { values, getItem: async key => values.get(key) || null, setItem: async (key, value) => { values.set(key, value); }, removeItem: async key => { values.delete(key); } };
}
test('pending operation is durable before dispatch and lost response replays same frozen payload after remount', async () => {
  const { createPendingStore } = load('utils/vehiclePending.ts');
  const storage = memoryStorage();
  const store = createPendingStore(storage, () => 'operation-1');
  const mutable = plain(eventPayload), requests = [];
  const send = async operation => { assert.equal(storage.values.size, 1); requests.push(plain(operation)); throw new Error('response lost after commit'); };
  await assert.rejects(() => store.submit(scope, 'create', mutable, send));
  mutable.financial.original_amount = '900';
  const remounted = createPendingStore(storage, () => { assert.fail('Must not generate another key'); });
  const recovered = await remounted.recover(scope);
  assert.equal(recovered.key, 'operation-1');
  const result = await remounted.retry(scope, async operation => { requests.push(plain(operation)); return { id: 12 }; });
  assert.equal(result.id, 12);
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(requests[1].payload.financial.original_amount, '2.500000');
  assert.equal(requests[1].payload.financial.idempotency_key, 'operation-1');
  assert.equal(await remounted.recover(scope), null);
});
test('storage failure dispatches nothing; same-frame duplicate and edited pending draft cannot create another charge', async () => {
  const { createPendingStore } = load('utils/vehiclePending.ts');
  const broken = createPendingStore({ ...memoryStorage(), setItem: async () => { throw new Error('disk'); } }, () => 'key');
  let calls = 0;
  await assert.rejects(() => broken.submit(scope, 'create', eventPayload, async () => { calls++; }));
  assert.equal(calls, 0);
  const storage = memoryStorage(), store = createPendingStore(storage, () => 'key');
  let release;
  const held = store.submit(scope, 'create', eventPayload, async () => { calls++; await new Promise(resolve => { release = resolve; }); throw new Error('timeout'); });
  await assert.rejects(() => store.submit(scope, 'create', eventPayload, async () => { calls++; }));
  for (let tick = 0; tick < 30 && !release; tick++) await Promise.resolve();
  release();
  await assert.rejects(() => held);
  await assert.rejects(() => store.submit(scope, 'create', { ...eventPayload, description: 'edited' }, async () => { calls++; }));
  assert.equal(calls, 1);
});
test('resume is user-isolated and malformed persisted routes or scopes never reach transport', async () => {
  const { createPendingStore } = load('utils/vehiclePending.ts');
  const storage = memoryStorage(), store = createPendingStore(storage, () => 'key');
  await assert.rejects(() => store.submit(scope, 'create', eventPayload, async () => { throw new Error('offline'); }));
  assert.equal(await store.recover({ ...scope, user: 5 }), null);
  await assert.rejects(() => store.retry({ ...scope, user: 5 }, async () => assert.fail('Cross-user send')));
  const [key, value] = [...storage.values][0];
  storage.values.set(key, JSON.stringify({ ...JSON.parse(value), url: 'https://evil.test/', user: 5 }));
  await assert.rejects(() => store.retry(scope, async () => assert.fail('Corrupt receipt send')));
});
test('abort after commit and conflict retain key; explicit retry never clears a different receipt', async () => {
  const { createPendingStore } = load('utils/vehiclePending.ts');
  const storage = memoryStorage(), store = createPendingStore(storage, () => 'key');
  const controller = new AbortController();
  await assert.rejects(() => store.submit(scope, 'create', eventPayload, async () => { controller.abort(); return { id: 12 }; }, controller.signal));
  assert.equal((await store.recover(scope)).key, 'key');
  await assert.rejects(() => store.retry(scope, async () => { throw { response: { status: 409 } }; }));
  assert.equal((await store.recover(scope)).key, 'key');
  await store.retry(scope, async () => {
    const [key, value] = [...storage.values][0];
    const other = JSON.parse(value);
    other.key = 'newer'; other.payload.financial.idempotency_key = 'newer';
    storage.values.set(key, JSON.stringify(other));
    return { id: 12 };
  });
  assert.equal((await store.recover(scope)).key, 'newer');
});
test('actual financial API uses nested owner resources, EX pagination and POST unlink, never transaction DELETE', async () => {
  const { createVehicleFinanceApi } = load('services/vehicleFinanceApi.ts');
  const calls = [];
  const api = createVehicleFinanceApi({ request: async config => {
    calls.push(config);
    let data = { id: 12, vehicle: 7 };
    if (config.url === '/finance/accounts/') data = resources.accounts;
    if (config.url === '/finance/categories/') data = resources.categories;
    if (config.url.startsWith('/transactions/')) data = { count: 30, next: 'https://offline.invalid/api/transactions/?page=2&type=EX', previous: null, results: [expense, { ...expense, id: 10, type: 'IN' }] };
    return { data };
  } }, 'https://offline.invalid/api', 7);
  const owned = await api.resources();
  assert.deepEqual(plain(owned), resources);
  const page = await api.expenses(owned);
  assert.deepEqual(plain(page.results), [expense]);
  await api.expenses(owned, page.next);
  await api.execute({ action: 'unlink', event: 12, payload: { idempotency_key: 'unlink-1' } });
  assert.deepEqual(calls.map(call => [call.method, call.url]), [
    ['GET', '/finance/accounts/'], ['GET', '/finance/categories/'], ['GET', '/transactions/?type=EX'],
    ['GET', '/transactions/?type=EX&page=2'], ['POST', '/vehicles/7/events/12/unlink-expense/'],
  ]);
  assert.deepEqual(plain(calls[4].data), { idempotency_key: 'unlink-1' });
  const count = calls.length;
  for (const next of ['https://evil.test/api/transactions/?type=EX', '/transactions/9/', '?type=IN&page=2', '?type=EX&page=2&page=3', '?type=EX&account=99']) {
    await assert.rejects(() => api.expenses(owned, next));
  }
  assert.equal(calls.length, count);
});
test('summary filters validate calendar ranges without UTC drift; incomplete zero is not empty history', () => {
  assert.equal(finance.summaryFilters({ period: 'all' }), '');
  assert.equal(finance.summaryFilters({ period: 'month', month: '2024-02' }), '?start_date=2024-02-01&end_date=2024-02-29');
  assert.equal(finance.summaryFilters({ period: 'custom', start: '2026-10-01', end: '2026-10-31', event_category: 'fuel', finance_category: 3 }), '?start_date=2026-10-01&end_date=2026-10-31&event_category=fuel&finance_category=3');
  for (const input of [{ period: 'custom', start: '2026-02-29', end: '' }, { period: 'custom', start: '2026-10-31', end: '2026-10-01' }, { period: 'month', month: '2026-13' }]) assert.throws(() => finance.summaryFilters(input));
  assert.match(finance.summaryMessage({ status: 'incomplete', excluded_expense_count: 2, included_expense_count: 0 }), /parciales.*2/);
  assert.match(finance.summaryMessage({ status: 'complete', excluded_expense_count: 0, included_expense_count: 0 }), /No hay gastos/);
});

function uiHarness({ sharedStorage, userId = 4 } = {}) {
  const states = [], effects = [], calls = [], cleanups = [];
  let cursor = 0;
  let keySequence = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }), Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useRef: initial => react.useState({ current: initial })[0],
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useEffect: effect => effect(),
  };
  const storage = sharedStorage || memoryStorage();
  let adapter = async config => ({ data: { id: 12, vehicle: 7 } });
  const client = { defaults: { baseURL: 'https://offline.invalid/api' }, request: async config => { calls.push(plain({ ...config, signal: undefined })); return adapter(config); } };
  const boundaries = {
    react, 'react-native': { View: 'View', ScrollView: 'ScrollView', TextInput: 'TextInput', TouchableOpacity: 'TouchableOpacity', ActivityIndicator: 'ActivityIndicator', KeyboardAvoidingView: 'KeyboardAvoidingView', Platform: { OS: 'android' }, RefreshControl: 'RefreshControl', Alert: { alert: (...args) => calls.push({ alert: args }) } },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useFocusEffect: effect => effects.push(effect), useRouter: () => ({ canGoBack: () => true, back: () => calls.push({ back: true }) }), useLocalSearchParams: () => ({ id: '7' }) },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: userId } }) },
    '@/api/apiClient': { __esModule: true, default: client },
    'expo-secure-store': { getItemAsync: storage.getItem, setItemAsync: storage.setItem, deleteItemAsync: storage.removeItem },
    'expo-modules-core': { uuid: { v4: () => `native-uuid-${++keySequence}` } },
  };
  const financeResources = { accounts: [], categories: [], expenses: [] };
  const financeController = { resources: financeResources, loading: false, error: '', next: null, loadExpenses() {}, loadMore() {}, retry() {}, cancel() {} };
  const officialRateState = { rate: null, publicationDate: null, providerUpdatedAt: null, fetchedAt: null, loading: false, error: '', refresh() {}, markTouched() {} };
  boundaries['@/hooks/useVehicleFinanceResources'] = { useVehicleFinanceResources: () => financeController };
  boundaries['@/hooks/useVehicleOfficialRate'] = { useVehicleOfficialRate: () => officialRateState };
  for (const name of ['Button', 'Input', 'Typography', 'SelectModal', 'DatePickerBottomSheet', 'GlassCard']) boundaries[`@/components/ui/${name}`] = { [name]: name };
  boundaries['./VehicleScreen'] = { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' };
  boundaries['./ExpensePickerScreen'] = { ExpensePickerScreen: 'ExpensePickerScreen' };
  boundaries['@/components/vehicles/VehicleScreen'] = boundaries['./VehicleScreen'];
  const loadUI = loader(boundaries);
  return { load: loadUI, calls, storage, states, controller: financeController, rateState: officialRateState,
    adapter: value => { adapter = value; },
    render: (component, props) => { cursor = 0; effects.length = 0; return component(props); },
    focus: () => effects.forEach(effect => cleanups.push(effect())),
    blur: () => cleanups.splice(0).forEach(cleanup => cleanup?.()),
  };
}
function elements(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...elements(tree.children)];
}
const settle = async () => { for (let tick = 0; tick < 80; tick++) await Promise.resolve(); };
test('actual create form starts on Datos while metadata edit remains one payment-free form', async () => {
  const h = uiHarness(), Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;
  let tree = h.render(Form, { parent: 7, kind: 'events' });
  h.focus(); await settle(); tree = h.render(Form, { parent: 7, kind: 'events' });
  assert.match(text(tree), /1\. Datos/);
  assert.ok(button(tree, 'Siguiente'));
  assert.equal(elements(tree).some(element => element.type?.name === 'FinancialFields'), false);
  assert.equal(elements(tree).some(element => element.props.title === 'Guardar'), false);
  h.blur();
  const edit = uiHarness();
  tree = edit.render(edit.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events', previous: { ...eventPayload, id: 12, vehicle: 7 } });
  assert.equal(elements(tree).some(element => element.type?.name === 'FinancialFields'), false);
  assert.equal(elements(tree).some(element => element.props.title === 'Siguiente'), false);
  assert.ok(button(tree, 'Guardar'));
});

const paidEvent = { id: 12, vehicle: 7, category: 'maintenance', date: '2026-09-30', financial: {
  mode: 'new_expense', status: 'linked', transaction_id: 9, original_expense_id: 9, original_amount: '2.500000', original_currency: 'USD', ves_per_usd: '40.000000', historical_usd: '2.5000', historical_ves: '100.0000',
  live_expense: { id: 9, amount: '120.0000', currency: 'VES', date: '2026-10-01', status: 'linked', projected_usd_at_snapshot_rate: '3.0000', projected_ves_at_snapshot_rate: '120.0000' },
} };
function text(tree) {
  if (Array.isArray(tree)) return tree.map(text).join(' ');
  if (tree && typeof tree === 'object') return text(tree.children);
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
}
test('actual detail preserves unlink action without redundant content', async () => {
  const h = uiHarness(), Detail = h.load('components/vehicles/FinancialDetail.tsx').FinancialDetail;
  const props = { event: paidEvent, onChange() {} };
  h.render(Detail, props); h.focus(); await settle();
  const tree = h.render(Detail, props);
  // Financial note is removed from FinancialDetail (now only in first card)
  assert.doesNotMatch(text(tree), /Gasto vinculado/);
  // Redundant content has been removed
  assert.doesNotMatch(text(tree), /Original registrado/);
  assert.doesNotMatch(text(tree), /Finanzas: importe actual/);
  assert.doesNotMatch(text(tree), /tasa registrada/);
  assert.doesNotMatch(text(tree), /Histórico:/);
  // Unlink action is preserved
  const unlink = elements(tree).find(element => element.props.title === 'Desvincular gasto');
  assert.ok(unlink);
  unlink.props.onPress();
  const confirmation = h.calls.find(call => call.alert).alert;
  assert.match(confirmation[1], /el gasto y saldo se conservan/);
  h.blur();
});
test('actual summary displays two-decimal projections and one switchable breakdown while original data stays exact', () => {
  const h = uiHarness(), Summary = h.load('components/vehicles/VehicleSummary.tsx').SummaryContent;
  const totals = { raw_totals: [{ currency: 'USD', amount: '2.5000', expense_count: 1 }, { currency: 'VES', amount: '40.0000', expense_count: 1 }], projected_totals: { basis: 'projected_at_snapshot_rate', usd: '3.5000', ves: '140.0000' } };
  const summary = { ...totals, vehicle_id: 7, status: 'incomplete', included_expense_count: 2, excluded_expense_count: 1, linked_expense_count: 3, period: { basis: 'finance_transaction_date', timezone: 'America/Caracas' }, by_event_category: [{ ...totals, category: 'fuel', expense_count: 2 }], by_finance_category: [{ ...totals, category_id: 3, label: 'Repairs', expense_count: 2 }] };
  let tree = h.render(Summary, { summary });
  assert.match(text(tree), /parciales.*1 gastos excluidos/);
  assert.match(text(tree), /USD 3,50.*Bs 140,00/);
  assert.match(text(tree), /Desglose por\s+tipo/);
  assert.match(text(tree), /Combustible/);
  assert.doesNotMatch(text(tree), /Repairs/);
  assert.doesNotMatch(text(tree), /USD 2,50/);
  const callsBeforeSwitch = h.calls.length;
  button(tree, 'Ver por categoría').props.onPress();
  tree = h.render(Summary, { summary });
  assert.match(text(tree), /Desglose por\s+categoría/);
  assert.match(text(tree), /Repairs/);
  assert.doesNotMatch(text(tree), /Combustible/);
  assert.equal(h.calls.length, callsBeforeSwitch, 'Breakdown switching is local');
  assert.ok(button(tree, 'Ver por tipo'));
  button(tree, 'Ver importes por moneda').props.onPress();
  tree = h.render(Summary, { summary });
  assert.match(text(tree), /USD 2,50.*Bs 40,00/);
  assert.equal(summary.projected_totals.usd, '3.5000');
  assert.equal(summary.raw_totals[0].amount, '2.5000');
  assert.match(text(tree), /parciales.*1 gastos excluidos/, 'Incomplete warning remains visible after expanding details');
});

function node(tree, predicate) {
  const found = elements(tree).find(predicate);
  assert.ok(found, 'Expected element must exist');
  return found;
}
const button = (tree, title) => node(tree, element => {
  const t = element.props.title || element.props.accessibilityLabel || '';
  if (title instanceof RegExp) return title.test(t);
  return t === title;
});
async function createForm(h) {
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;
  const props = { parent: 7, kind: 'events' };
  h.render(Form, props); h.focus(); await settle();
  return { render: () => h.render(Form, props), Form, props, controller: h.controller, rateState: h.rateState };
}
function choose(tree, title) {
  button(tree, title).props.onPress();
}
function selectModal(tree, title, id) {
  node(tree, element => {
    if (element.type !== 'SelectModal') return false;
    const t = element.props.title || '';
    if (title instanceof RegExp) return title.test(t);
    return t === title;
  }).props.onSelect({ id, label: String(id) });
}
function selectCalendarDate(tree, year, month, day) {
  const calendar = node(tree, element => element.type?.name === 'CalendarInput');
  const dateField = calendar.type(calendar.props);
  node(dateField, element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel === (calendar.props.optional ? 'Fecha objetivo' : 'Fecha')).props.onPress();
  node(dateField, element => element.type === 'DatePickerBottomSheet').props.onSelectDate(new Date(year, month - 1, day, 12));
}
function enterValidEventData(form, category = 'maintenance') {
  let tree = form.render();
  selectCalendarDate(tree, 2026, 9, 30);
  tree = form.render();
  if (category !== 'maintenance') {
    choose(tree, 'Tipo de registro: Mantenimiento');
    tree = form.render(); selectModal(tree, 'Tipo de registro', category);
  }
  if (category === 'fuel') {
    tree = form.render(); node(tree, element => element.props.label?.startsWith('Kilometraje')).props.onChangeText('123');
    tree = form.render(); node(tree, element => element.props.label === 'Litros (opcional)').props.onChangeText('5,125');
    tree = form.render(); choose(tree, /Tanque\s+lleno:/);
    tree = form.render(); selectModal(tree, /Tanque\s+lleno/, 'false');
  }
}
function advanceToExpense(form) {
  let tree = form.render();
  button(tree, 'Siguiente').props.onPress();
  return form.render();
}
// Fuel records read the shared price per liter; that read is the only request these flows may add.
const withoutFuelPriceReads = calls => calls.filter(call => !(call.method === 'GET' && call.url === '/vehicles/fuel-price-config/'));
test('Datos validates locally, preserves drafts and optional details, and reaches Gasto without writes', async () => {
  const h = uiHarness(), form = await createForm(h);
  let tree = form.render();
  button(tree, 'Siguiente').props.onPress();
  tree = form.render();
  assert.match(node(tree, element => element.type === 'VehicleFeedback' && element.props.error).props.error, /fecha es obligatoria/i);
  assert.deepEqual(withoutFuelPriceReads(h.calls), []);
  assert.equal(h.storage.values.size, 0);
  assert.equal(button(tree, 'Ocultar detalles opcionales').props.accessibilityState.expanded, true);

  enterValidEventData(form, 'fuel');
  tree = form.render(); node(tree, element => element.props.label === 'Notas (opcional)').props.onChangeText('Conservar nota');
  tree = form.render(); button(tree, 'Ocultar detalles opcionales').props.onPress();
  tree = form.render(); assert.equal(elements(tree).some(element => element.props.label === 'Notas (opcional)'), false);
  button(tree, 'Agregar detalles opcionales').props.onPress();
  tree = form.render(); assert.equal(node(tree, element => element.props.label === 'Notas (opcional)').props.value, 'Conservar nota');
  tree = advanceToExpense(form);
  assert.match(text(tree), /2\. Gasto/);
  assert.deepEqual(withoutFuelPriceReads(h.calls), []);
  assert.equal(h.storage.values.size, 0);
  const fields = node(tree, element => element.type?.name === 'FinancialFields');
  assert.equal(fields.props.draft.mode, 'no_cost');
  fields.props.onChange({ mode: 'existing_expense', expense: 9, ves_per_usd: '40' });
  form.controller.resources = { ...resources, expenses: [expense] };
  tree = form.render(); button(tree, 'Atrás').props.onPress(); tree = form.render();
  assert.equal(node(tree, element => element.props.label === 'Notas (opcional)').props.value, 'Conservar nota');
  assert.equal(node(tree, element => element.props.label === 'Litros (opcional)').props.value, '5,125');
  assert.match(button(tree, /Tanque\s+lleno:\s+No/).props.title, /No/);
  tree = advanceToExpense(form);
  assert.equal(node(tree, element => element.type?.name === 'FinancialFields').props.draft.ves_per_usd, '40');
  h.blur();
});
test('final save preserves every category and all three existing financial payload modes', async () => {
  const cases = [
    ...['maintenance', 'mechanic_visit', 'purchase', 'cleaning', 'fuel'].map(category => ({ category, financial: { mode: 'no_cost' } })),
    { category: 'maintenance', financial: draft },
    { category: 'maintenance', financial: { mode: 'existing_expense', expense: 9, ves_per_usd: '40' } },
  ];
  for (const expected of cases) {
    const h = uiHarness(), form = await createForm(h);
    enterValidEventData(form, expected.category);
    let tree = advanceToExpense(form);
    const fields = node(tree, element => element.type?.name === 'FinancialFields');
    fields.props.onChange(expected.financial);
    form.controller.resources = expected.financial.mode === 'existing_expense' ? { ...resources, expenses: [expense] } : resources;
    tree = form.render(); button(tree, 'Guardar').props.onPress(); await settle();
    const request = h.calls.find(call => call.method === 'POST');
    assert.equal(request.data.category, expected.category);
    assert.equal(request.data.date, '2026-09-30');
    assert.equal(request.data.financial.mode, expected.financial.mode);
    if (expected.category === 'fuel') {
      assert.equal(request.data.liters, '5.125');
      assert.equal(request.data.full_tank, false);
    }
    h.blur();
  }
});
test('actual financial form double tap sends once, freezes unknown result and remount retries without edits', async () => {
  const h = uiHarness();
  h.adapter(async () => { throw new Error('server committed but response lost'); });
  const form = await createForm(h);
  let tree = form.render();
  enterValidEventData(form);
  tree = advanceToExpense(form);
  const fields = node(tree, element => element.type?.name === 'FinancialFields');
  fields.props.onChange(draft); form.controller.resources = resources;
  tree = form.render();
  button(tree, 'Guardar').props.onPress(); button(tree, 'Guardar').props.onPress();
  await settle();
  assert.equal(h.calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(h.storage.values.size, 1);
  tree = form.render();
  assert.equal(button(tree, 'Guardar').props.disabled, true);
  assert.equal(button(tree, 'Atrás').props.disabled, true);
  const pending = node(tree, element => element.type?.name === 'PendingFinancial');
  assert.equal(pending.props.pending.payload.financial.original_amount, '2.500000');
  h.blur();
  const remount = uiHarness({ sharedStorage: h.storage });
  const resumed = await createForm(remount);
  assert.equal(remount.calls.length, 0, 'Recovery must not automatically contact API');
  tree = resumed.render();
  node(tree, element => element.type?.name === 'PendingFinancial').props.retry();
  await settle();
  assert.equal(remount.calls.filter(call => call.method === 'POST').length, 1);
  assert.deepEqual(remount.calls[0].data, h.calls[0].data);
  assert.equal(remount.storage.values.size, 0);
  assert.ok(remount.calls.some(call => call.back));
  remount.blur();
});
test('actual no-cost save cannot bypass recovered financial operation and another user cannot resume it', async () => {
  const storage = memoryStorage();
  const store = load('utils/vehiclePending.ts').createPendingStore(storage, () => 'old-key');
  await assert.rejects(() => store.submit(scope, 'create', eventPayload, async () => { throw new Error('timeout'); }));
  const h = uiHarness({ sharedStorage: storage }), form = await createForm(h);
  let tree = form.render();
  assert.equal(button(tree, 'Siguiente').props.disabled, true);
  assert.ok(elements(tree).some(element => element.type?.name === 'PendingFinancial'));
  enterValidEventData(form);
  tree = form.render(); button(tree, 'Siguiente').props.onPress(); await settle();
  assert.equal(h.calls.length, 0);
  h.blur();
  const other = uiHarness({ sharedStorage: storage, userId: 5 }), otherForm = await createForm(other);
  tree = otherForm.render();
  assert.equal(elements(tree).some(element => element.type?.name === 'PendingFinancial'), false);
  assert.ok(button(tree, 'Siguiente'));
  assert.equal(storage.values.size, 1);
  other.blur();
});
test('actual metadata form stays single-step, opens existing details and PATCHes no finance', async () => {
  const h = uiHarness(), Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;
  const props = { parent: 7, kind: 'events', previous: { ...paidEvent, odometer_km: null, description: '', notes: 'Existing', workshop: '', liters: null, full_tank: null } };
  h.render(Form, props); h.focus(); await settle();
  let tree = h.render(Form, props);
  assert.equal(elements(tree).some(element => element.props.title === 'Siguiente'), false);
  assert.equal(button(tree, 'Ocultar detalles opcionales').props.accessibilityState.expanded, true);
  selectCalendarDate(tree, 2024, 2, 29);
  tree = h.render(Form, props);
  node(tree, element => element.props.label === 'Notas (opcional)').props.onChangeText('Changed metadata');
  tree = h.render(Form, props); button(tree, 'Guardar').props.onPress(); await settle();
  assert.deepEqual(h.calls[0], { method: 'PATCH', url: '/vehicles/7/events/12/', data: { date: '2024-02-29', notes: 'Changed metadata' } });
  assert.equal(h.storage.values.size, 0);
  h.blur();
});
test('actual metadata fuel switch clears fuel fields and targets keep their single form', async () => {
  const h = uiHarness(), Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;
  const props = { parent: 7, kind: 'events', previous: { id: 12, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 0, liters: '5.125', full_tank: false, description: '', notes: '', workshop: '' } };
  h.render(Form, props); h.focus(); await settle();
  let tree = h.render(Form, props);
  choose(tree, 'Tipo de registro: Combustible');
  tree = h.render(Form, props); selectModal(tree, 'Tipo de registro', 'cleaning');
  tree = h.render(Form, props); button(tree, 'Guardar').props.onPress(); await settle();
  assert.deepEqual(withoutFuelPriceReads(h.calls)[0], { method: 'PATCH', url: '/vehicles/7/events/12/', data: { category: 'cleaning', liters: null, full_tank: null } });
  h.blur();

  const targetHarness = uiHarness();
  const targetTree = targetHarness.render(targetHarness.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'maintenance-targets' });
  assert.equal(elements(targetTree).some(element => element.props.title === 'Siguiente' || element.props.title === 'Atrás'), false);
  assert.ok(button(targetTree, 'Guardar'));
});
test('automatic quote controls replace suggestion buttons and refresh icon stays editable', async () => {
  const h = uiHarness(), Fields = h.load('components/vehicles/FinancialFields.tsx').OwnedFinancialFields;
  const changes = [];
  h.controller.resources = { ...resources, expenses: [expense] };
  const props = { draft: { mode: 'existing_expense', ves_per_usd: '40' }, disabled: false, onChange: value => changes.push(plain(value)), controller: h.controller, rateState: h.rateState };
  let tree = h.render(Fields, props);
  assert.equal(elements(tree).some(element => element.props.title === 'Consultar sugerencia BCV guardada'), false);
  assert.equal(elements(tree).some(element => element.props.title === 'Usar esta sugerencia y revisar'), false);
  assert.equal(elements(tree).some(element => element.props.title === 'Actualizar opciones'), false);
  assert.equal(elements(tree).some(element => element.props.title === 'Cargar más gastos'), false);
  assert.equal(elements(tree).some(element => element.props.label === 'Bs por 1 USD *'), false);
  button(tree, 'Revisar conversión').props.onPress();
  tree = h.render(Fields, props);
  const rateInput = node(tree, element => element.props.label === 'Bs por 1 USD *');
  assert.equal(rateInput.props.editable, true);
  assert.equal(rateInput.props.value, '40');
  rateInput.props.onChangeText('41');
  assert.equal(changes.at(-1).ves_per_usd, '41');
  h.blur();
});
test('actual detail unlink/relink uses original expense only for generated and existing modes', async () => {
  for (const mode of ['new_expense', 'existing_expense']) {
    const h = uiHarness(), Detail = h.load('components/vehicles/FinancialDetail.tsx').FinancialDetail;
    let current = { ...paidEvent, financial: { ...paidEvent.financial, mode } };
    const props = () => ({ event: current, onChange: value => { current = value; } });
    h.adapter(async config => {
      const linked = config.url.endsWith('/link-expense/');
      return { data: { ...current, financial: { ...current.financial, status: linked ? 'linked' : 'unlinked', transaction_id: linked ? 9 : null, live_expense: null } } };
    });
    h.render(Detail, props()); h.focus(); await settle();
    let tree = h.render(Detail, props()); button(tree, 'Desvincular gasto').props.onPress();
    h.calls.find(call => call.alert).alert[2].find(option => option.text === 'Desvincular').onPress();
    await settle();
    const unlink = h.calls.find(call => call.method === 'POST');
    assert.equal(unlink.url, '/vehicles/7/events/12/unlink-expense/');
    assert.deepEqual(Object.keys(unlink.data), ['idempotency_key']);
    tree = h.render(Detail, props());
    button(tree, 'Volver a vincular gasto original #9').props.onPress(); await settle();
    const relink = h.calls.filter(call => call.method === 'POST').at(-1);
    assert.equal(relink.url, '/vehicles/7/events/12/link-expense/');
    assert.equal(relink.data.expense, 9);
    assert.notEqual(relink.data.idempotency_key, unlink.data.idempotency_key);
    assert.equal('ves_per_usd' in relink.data, false, 'Relink preserves original rate');
    assert.equal(h.calls.some(call => call.method === 'DELETE'), false);
    h.blur();
  }
  const h = uiHarness(), Detail = h.load('components/vehicles/FinancialDetail.tsx').FinancialDetail;
  const tree = h.render(Detail, { event: { ...paidEvent, financial: { ...paidEvent.financial, original_expense_id: null, status: 'unlinked', transaction_id: null } }, onChange() {} });
  assert.match(text(tree), /no informa el identificador original/);
  assert.equal(elements(tree).some(element => element.type?.name === 'FinancialFields'), false);
});

test('metadata service refuses financial PATCH before transport even if a caller supplies it', async () => {
  const { createVehicleHistoryApi } = load('services/vehicleHistoryApi.ts');
  let dispatched = false;
  const api = createVehicleHistoryApi({ request: async () => { dispatched = true; return { data: paidEvent }; } }, 'https://offline.invalid/api', 7, 'events');
  await assert.rejects(() => api.update(12, { financial: { mode: 'new_expense' } }));
  assert.equal(dispatched, false);
});
const emptySummary = { vehicle_id: 7, status: 'complete', linked_expense_count: 0, included_expense_count: 0, excluded_expense_count: 0, period: { start_date: null, end_date: null, basis: 'finance_transaction_date', timezone: 'America/Caracas' }, raw_totals: [], projected_totals: { basis: 'projected_at_snapshot_rate', usd: '0.0000', ves: '0.0000' }, by_event_category: [], by_finance_category: [] };
test('actual summary screen collapses filters and uses the returned period until a draft is applied', async () => {
  const h = uiHarness(), Screen = h.load('components/vehicles/VehicleSummary.tsx').SummaryScreen;
  const serverMonth = { ...emptySummary, period: { ...emptySummary.period, start_date: '2024-01-01', end_date: '2024-01-31' } };
  h.adapter(async () => ({ data: serverMonth }));
  h.render(Screen, { parent: 7 }); h.focus(); await settle();
  let tree = h.render(Screen, { parent: 7 });
  assert.equal(h.calls[0].url, '/vehicles/7/summary/');
  assert.equal(node(tree, element => element.type?.name === 'SummaryContent').props.summary.included_expense_count, 0);
  assert.deepEqual(plain(node(tree, element => element.type?.name === 'SummaryContent').props.summary.period), serverMonth.period);
  assert.equal(elements(tree).some(element => element.props.title === 'Aplicar filtros'), false);
  const show = button(tree, 'Mostrar filtros');
  assert.equal(show.props.accessibilityState.expanded, false);
  show.props.onPress(); tree = h.render(Screen, { parent: 7 });
  assert.equal(button(tree, 'Ocultar filtros').props.accessibilityState.expanded, true);
  button(tree, 'Período: Todo el período').props.onPress(); tree = h.render(Screen, { parent: 7 });
  const period = node(tree, element => element.type === 'SelectModal' && element.props.title === 'Período');
  period.props.onSelect({ id: 'month', label: 'Mes' });
  tree = h.render(Screen, { parent: 7 });
  node(tree, element => element.props.label === 'Mes (AAAA-MM)').props.onChangeText('2024-02');
  tree = h.render(Screen, { parent: 7 }); button(tree, 'Ocultar filtros').props.onPress();
  tree = h.render(Screen, { parent: 7 });
  assert.deepEqual(plain(node(tree, element => element.type?.name === 'SummaryContent').props.summary.period), serverMonth.period, 'Closing filters cannot relabel old totals with a draft period');
  button(tree, 'Mostrar filtros').props.onPress(); tree = h.render(Screen, { parent: 7 });
  button(tree, 'Período: Todo el período').props.onPress(); tree = h.render(Screen, { parent: 7 });
  node(tree, element => element.type === 'SelectModal' && element.props.title === 'Período').props.onSelect({ id: 'month', label: 'Mes' });
  tree = h.render(Screen, { parent: 7 }); node(tree, element => element.props.label === 'Mes (AAAA-MM)').props.onChangeText('2024-02');
  h.adapter(async () => ({ data: { ...emptySummary, period: { ...emptySummary.period, start_date: '2024-02-01', end_date: '2024-02-29' } } }));
  tree = h.render(Screen, { parent: 7 }); button(tree, 'Aplicar filtros').props.onPress(); await settle();
  assert.equal(h.calls.at(-1).url, '/vehicles/7/summary/?start_date=2024-02-01&end_date=2024-02-29');
  tree = h.render(Screen, { parent: 7 });
  assert.deepEqual(plain(node(tree, element => element.type?.name === 'SummaryContent').props.summary.period), { ...emptySummary.period, start_date: '2024-02-01', end_date: '2024-02-29' });
  assert.equal(button(tree, 'Mostrar filtros').props.accessibilityState.expanded, false);
  h.blur();
});
test('actual summary keeps invalid and failed filter drafts open until a successful correction', async () => {
  const h = uiHarness(), Screen = h.load('components/vehicles/VehicleSummary.tsx').SummaryScreen;
  const appliedMonth = { ...emptySummary, period: { ...emptySummary.period, start_date: '2024-01-01', end_date: '2024-01-31' } };
  h.adapter(async () => ({ data: appliedMonth }));
  h.render(Screen, { parent: 7 }); h.focus(); await settle();
  let tree = h.render(Screen, { parent: 7 });
  button(tree, 'Mostrar filtros').props.onPress(); tree = h.render(Screen, { parent: 7 });
  h.focus(); await settle(); tree = h.render(Screen, { parent: 7 });
  assert.equal(button(tree, 'Ocultar filtros').props.accessibilityState.expanded, true, 'Focus refresh does not close the user-opened panel');
  button(tree, 'Período: Todo el período').props.onPress(); tree = h.render(Screen, { parent: 7 });
  node(tree, element => element.type === 'SelectModal' && element.props.title === 'Período').props.onSelect({ id: 'custom', label: 'Fechas personalizadas' });
  tree = h.render(Screen, { parent: 7 });
  node(tree, element => element.props.label === 'Inicio (AAAA-MM-DD)').props.onChangeText('2024-02-01');
  tree = h.render(Screen, { parent: 7 });
  node(tree, element => element.props.label === 'Fin (AAAA-MM-DD)').props.onChangeText('2024-02-30');
  tree = h.render(Screen, { parent: 7 }); button(tree, 'Aplicar filtros').props.onPress(); await settle();
  tree = h.render(Screen, { parent: 7 });
  assert.equal(h.calls.length, 2, 'Invalid dates never reach the API');
  assert.equal(button(tree, 'Ocultar filtros').props.accessibilityState.expanded, true);
  assert.equal(node(tree, element => element.props.label === 'Inicio (AAAA-MM-DD)').props.value, '2024-02-01');
  assert.equal(node(tree, element => element.props.label === 'Fin (AAAA-MM-DD)').props.value, '2024-02-30');
  assert.equal(elements(tree).some(element => element.type?.name === 'SummaryContent'), false, 'Old totals are not relabeled as the invalid period');

  node(tree, element => element.props.label === 'Fin (AAAA-MM-DD)').props.onChangeText('2024-02-29');
  h.adapter(async () => { throw new Error('offline'); });
  tree = h.render(Screen, { parent: 7 }); button(tree, 'Aplicar filtros').props.onPress(); await settle();
  tree = h.render(Screen, { parent: 7 });
  assert.equal(h.calls.at(-1).url, '/vehicles/7/summary/?start_date=2024-02-01&end_date=2024-02-29');
  assert.equal(button(tree, 'Ocultar filtros').props.accessibilityState.expanded, true);
  assert.equal(node(tree, element => element.props.label === 'Fin (AAAA-MM-DD)').props.value, '2024-02-29');
  assert.equal(elements(tree).some(element => element.type?.name === 'SummaryContent'), false, 'Old totals are not relabeled after request failure');

  const corrected = { ...emptySummary, period: { ...emptySummary.period, start_date: '2024-02-01', end_date: '2024-02-29' } };
  h.adapter(async () => ({ data: corrected }));
  button(tree, 'Aplicar filtros').props.onPress(); await settle(); tree = h.render(Screen, { parent: 7 });
  assert.equal(h.calls.at(-1).url, '/vehicles/7/summary/?start_date=2024-02-01&end_date=2024-02-29');
  assert.equal(button(tree, 'Mostrar filtros').props.accessibilityState.expanded, false);
  assert.deepEqual(plain(node(tree, element => element.type?.name === 'SummaryContent').props.summary.period), corrected.period);
  h.blur();
});
test('actual summary refresh, retry and cancel preserve applied request callbacks', async () => {
  const h = uiHarness(), Screen = h.load('components/vehicles/VehicleSummary.tsx').SummaryScreen;
  h.adapter(async () => ({ data: emptySummary }));
  h.render(Screen, { parent: 7 }); h.focus(); await settle();
  let tree = h.render(Screen, { parent: 7 });
  h.adapter(async () => { throw new Error('offline'); });
  tree = h.render(Screen, { parent: 7 }); button(tree, 'Actualizar resumen').props.onPress(); await settle();
  tree = h.render(Screen, { parent: 7 });
  assert.equal(elements(tree).some(element => element.type?.name === 'SummaryContent'), false);
  const feedback = node(tree, element => element.type === 'VehicleFeedback' && element.props.error);
  h.adapter(async () => ({ data: emptySummary })); feedback.props.retry(); await settle();
  tree = h.render(Screen, { parent: 7 });
  assert.ok(elements(tree).some(element => element.type?.name === 'SummaryContent'));
  let resolve;
  h.adapter(() => new Promise(done => { resolve = done; }));
  button(tree, 'Actualizar resumen').props.onPress(); await settle();
  tree = h.render(Screen, { parent: 7 }); button(tree, 'Cancelar consulta').props.onPress();
  resolve({ data: emptySummary }); await settle(); tree = h.render(Screen, { parent: 7 });
  assert.equal(elements(tree).some(element => element.type?.name === 'SummaryContent'), false);
  h.blur();
});
test('summary API rejects malformed filters before transport and wrong-owner response before display', async () => {
  const { createVehicleFinanceApi } = load('services/vehicleFinanceApi.ts');
  let calls = 0;
  const api = createVehicleFinanceApi({ request: async () => { calls++; return { data: { ...emptySummary, vehicle_id: 99 } }; } }, 'https://offline.invalid/api', 7);
  await assert.rejects(() => api.summary({ period: 'custom', start: '2026-04-31', end: '2026-05-01' }));
  assert.equal(calls, 0);
  await assert.rejects(() => api.summary({ period: 'all' }));
  assert.equal(calls, 1);
  for (const id of [null, ['7'], 0, '../7', '9007199254740992']) assert.throws(() => createVehicleFinanceApi({}, 'https://offline.invalid/api', id));
});
test('actual no-cost detail explicitly links existing expense with an actual rate and no new debit endpoint', async () => {
  const h = uiHarness(), Detail = h.load('components/vehicles/FinancialDetail.tsx').FinancialDetail;
  const props = { event: { id: 12, vehicle: 7, category: 'maintenance', date: '2026-09-30' }, onChange() {} };
  h.render(Detail, props); h.focus(); await settle();
  let tree = h.render(Detail, props); button(tree, 'Vincular gasto existente').props.onPress();
  tree = h.render(Detail, props);
  const fields = node(tree, element => element.type?.name === 'FinancialFields');
  assert.equal(fields.props.linkOnly, true);
  fields.props.onChange({ mode: 'existing_expense', expense: 9, ves_per_usd: '40,123456' });
  h.controller.resources = { ...resources, expenses: [expense] };
  tree = h.render(Detail, props); button(tree, 'Confirmar vínculo').props.onPress(); await settle();
  assert.equal(h.calls[0].url, '/vehicles/7/events/12/link-expense/');
  assert.deepEqual(h.calls[0].data, { mode: 'existing_expense', expense: 9, ves_per_usd: '40.123456', idempotency_key: 'native-uuid-1' });
  h.blur();
});
test('409 surfaces conflict without manufacturing a new operation key', () => {
  assert.match(load('utils/vehicleProfiles.ts').vehicleError({ response: { status: 409 } }), /Conflicto.*clave original/);
});

function boundRejection(fixture, operation, status) {
  // Rebind only fixture IDs/key to this test's authenticated operation.
  return { response: { status, data: { ...fixture, vehicle_operation: {
    ...fixture.vehicle_operation, user_id: operation.user, vehicle_id: operation.vehicle,
    event_id: operation.event, action: operation.action, idempotency_key: operation.key,
  } } } };
}
test('P1 verified rejection persists across new stores; explicit correction clears before a new operation', async () => {
  for (const [status, fixture] of [[400, recoveryFixture.roundedZero], [409, recoveryFixture.duplicateLink]]) {
    const storage = memoryStorage();
    const store = load('utils/vehiclePending.ts').createPendingStore(storage, () => 'old-key');
    await assert.rejects(() => store.submit(scope, 'create', eventPayload, async operation => { throw boundRejection(fixture, operation, status); }));
    const pending = await store.recover(scope);
    assert.equal(pending.rejection?.outcome, 'rejected_no_effect');
    const remount = load('utils/vehiclePending.ts').createPendingStore(storage, () => 'new-key');
    assert.equal((await remount.recover(scope)).rejection.outcome, 'rejected_no_effect');
    await assert.rejects(() => remount.submit(scope, 'create', eventPayload, async () => assert.fail('Needs confirmation')));
    await remount.dismissRejected(scope, 'old-key');
    assert.equal(await remount.recover(scope), null);
    await remount.submit(scope, 'create', eventPayload, async operation => { assert.equal(operation.key, 'new-key'); return paidEvent; });
  }
});
test('P2 fresh unlinked backend response remount offers only the durable original ID; deleted never recreates', async () => {
  const h = uiHarness({ userId: 1 }), Detail = h.load('components/vehicles/FinancialDetail.tsx').FinancialDetail;
  const props = { event: recoveryFixture.unlinked, onChange() {} };
  h.render(Detail, props); h.focus(); await settle();
  const tree = h.render(Detail, props);
  const relink = button(tree, 'Volver a vincular gasto original #1');
  assert.equal(relink.props.disabled, false);
  h.adapter(async () => ({ data: { ...recoveryFixture.unlinked, financial: { ...recoveryFixture.unlinked.financial, status: 'linked', transaction_id: 1 } } }));
  relink.props.onPress(); await settle();
  assert.equal(h.calls[0].url, '/vehicles/1/events/1/link-expense/');
  assert.deepEqual(h.calls[0].data, { mode: 'existing_expense', expense: 1, idempotency_key: 'native-uuid-1' });
  assert.equal('ves_per_usd' in h.calls[0].data, false);
  h.blur();
  const deleted = uiHarness({ userId: 1 });
  const deletedTree = deleted.render(deleted.load('components/vehicles/FinancialDetail.tsx').FinancialDetail, { ...props, event: { ...props.event, financial: { ...props.event.financial, status: 'expense_deleted' } } });
  assert.equal(elements(deletedTree).some(element => element.props.title?.startsWith('Volver a vincular')), false);
});

test('P1 uncertain, generic, mismatched and aborted rejections cannot unlock an operation', async () => {
  const cases = [
    () => new Error('timeout after commit'),
    () => ({ response: { status: 400, data: { detail: 'Unknown rejection' } } }),
    () => ({ response: { status: 409, data: { detail: 'Key conflict or deleted successful event' } } }),
    operation => boundRejection(recoveryFixture.roundedZero, operation, 500),
    ...['user_id', 'vehicle_id', 'event_id', 'action', 'idempotency_key'].map(field => operation => {
      const error = boundRejection(recoveryFixture.roundedZero, operation, 400);
      error.response.data.vehicle_operation[field] = 'different';
      return error;
    }),
  ];
  for (const errorFor of cases) {
    const storage = memoryStorage(), store = load('utils/vehiclePending.ts').createPendingStore(storage, () => 'blocked-key');
    await assert.rejects(() => store.submit(scope, 'create', eventPayload, async operation => { throw errorFor(operation); }));
    assert.equal((await store.recover(scope)).rejection, undefined);
    await assert.rejects(() => store.dismissRejected(scope, 'blocked-key'));
    assert.equal(storage.values.size, 1);
  }
  const storage = memoryStorage(), store = load('utils/vehiclePending.ts').createPendingStore(storage, () => 'aborted-key');
  const controller = new AbortController();
  await assert.rejects(() => store.submit(scope, 'create', eventPayload, async operation => {
    controller.abort(); throw boundRejection(recoveryFixture.roundedZero, operation, 400);
  }, controller.signal));
  assert.equal((await store.recover(scope)).rejection, undefined);
});
test('P1 rejection write, clear and recovery failures preserve intent; different users cannot dismiss', async () => {
  const storage = memoryStorage();
  let writes = 0;
  const faulty = { ...storage, setItem: async (key, value) => { if (++writes === 2) throw new Error('Rejection write failed'); await storage.setItem(key, value); } };
  const store = load('utils/vehiclePending.ts').createPendingStore(faulty, () => 'storage-key');
  const reject = async operation => { throw boundRejection(recoveryFixture.roundedZero, operation, 400); };
  await assert.rejects(() => store.submit(scope, 'create', eventPayload, reject));
  assert.equal((await store.recover(scope)).rejection, undefined);
  await assert.rejects(() => store.dismissRejected(scope, 'storage-key'));
  await assert.rejects(() => store.retry(scope, reject));
  assert.equal((await store.recover(scope)).rejection.outcome, 'rejected_no_effect');
  await assert.rejects(() => store.dismissRejected({ ...scope, user: 5 }, 'storage-key'));
  await assert.rejects(() => store.dismissRejected(scope, 'wrong-key'));
  const failedClear = load('utils/vehiclePending.ts').createPendingStore({ ...storage, removeItem: async () => { throw new Error('Clear failed'); } }, () => assert.fail('New key'));
  await assert.rejects(() => failedClear.dismissRejected(scope, 'storage-key'));
  assert.equal((await store.recover(scope)).key, 'storage-key');
  const failedRead = load('utils/vehiclePending.ts').createPendingStore({ ...storage, getItem: async () => { throw new Error('Recovery failed'); } }, () => assert.fail('New key'));
  await assert.rejects(() => failedRead.retry(scope, async () => assert.fail('Dispatch')));
  await assert.rejects(() => failedRead.dismissRejected(scope, 'storage-key'));
  assert.equal(storage.values.size, 1);
});
test('P1 lost response retry may recover only a sealed matching outcome, with no automatic replacement', async () => {
  const storage = memoryStorage(), store = load('utils/vehiclePending.ts').createPendingStore(storage, () => 'unknown-key');
  const calls = [];
  await assert.rejects(() => store.submit(scope, 'create', eventPayload, async operation => { calls.push(plain(operation)); throw new Error('lost response'); }));
  await assert.rejects(() => store.retry(scope, async operation => { calls.push(plain(operation)); throw boundRejection(recoveryFixture.duplicateLink, operation, 409); }));
  assert.deepEqual(calls[0], calls[1]);
  assert.equal((await store.recover(scope)).rejection.outcome, 'rejected_no_effect');
  await assert.rejects(() => store.retry(scope, async () => assert.fail('Rejected key must not be sent automatically')));
});
test('P1 actual form requires Corregir datos before editing a classified 400 or 409 and saving a fresh key', async () => {
  for (const [status, fixture] of [[400, recoveryFixture.roundedZero], [409, recoveryFixture.duplicateLink]]) {
    const h = uiHarness(), form = await createForm(h);
    h.adapter(async config => {
      const operation = { ...scope, action: 'create', key: config.data.financial.idempotency_key };
      throw boundRejection(fixture, operation, status);
    });
    let tree = form.render();
    enterValidEventData(form);
    tree = advanceToExpense(form);
    const fields = node(tree, element => element.type?.name === 'FinancialFields');
    fields.props.onChange(status === 400 ? { ...draft, original_amount: '0.000001' } : { mode: 'existing_expense', expense: 9, ves_per_usd: '40' });
    form.controller.resources = { ...resources, expenses: [expense] };
    tree = form.render(); button(tree, 'Guardar').props.onPress(); await settle();
    tree = form.render();
    const pending = node(tree, element => element.type?.name === 'PendingFinancial');
    assert.equal(pending.props.pending.rejection.outcome, 'rejected_no_effect');
    assert.equal(button(tree, 'Guardar').props.disabled, true);
    const pendingUI = h.load('components/vehicles/PendingFinancial.tsx').PendingFinancial(pending.props);
    assert.match(text(pendingUI), /rechazada sin efecto/);
    button(pendingUI, 'Corregir datos').props.onPress(); await settle();
    assert.equal(h.calls.length, 1, 'Correction acknowledgment performs no HTTP');
    tree = form.render(); assert.equal(button(tree, 'Guardar').props.disabled, false);
    const editable = node(tree, element => element.type?.name === 'FinancialFields');
    editable.props.onChange({ ...draft, original_amount: '1' }); form.controller.resources = resources;
    h.adapter(async () => ({ data: paidEvent }));
    tree = form.render(); button(tree, 'Guardar').props.onPress(); await settle();
    assert.equal(h.calls[1].data.financial.idempotency_key, 'native-uuid-2');
    assert.equal(h.calls[1].headers['X-Vehicle-Rejection-Recovery'], '1');
    h.blur();
  }
});
test('P1 remounted rejected form permits no-cost only after explicit acknowledgment and successful storage clear', async () => {
  const storage = memoryStorage(), store = load('utils/vehiclePending.ts').createPendingStore(storage, () => 'rejected-key');
  await assert.rejects(() => store.submit(scope, 'create', eventPayload, async operation => { throw boundRejection(recoveryFixture.roundedZero, operation, 400); }));
  const h = uiHarness({ sharedStorage: storage }), form = await createForm(h);
  let tree = form.render();
  assert.equal(button(tree, 'Siguiente').props.disabled, true);
  const pending = node(tree, element => element.type?.name === 'PendingFinancial');
  pending.props.correct(); await settle(); tree = form.render();
  assert.equal(button(tree, 'Siguiente').props.disabled, false);
  enterValidEventData(form);
  tree = advanceToExpense(form); button(tree, 'Guardar').props.onPress(); await settle();
  assert.deepEqual(h.calls[0].data.financial, { mode: 'no_cost' });
  h.blur();
});

test('NAV04 new expense renders the shared hero, account strip and category card in reference order', async () => {
  const h = uiHarness(), Fields = h.load('components/vehicles/FinancialFields.tsx').OwnedFinancialFields;
  h.adapter(async config => ({ data: config.url === '/finance/accounts/' ? resources.accounts : config.url === '/finance/categories/' ? resources.categories : {} }));
  const props = { draft, disabled: false, onChange() {}, controller: h.controller, rateState: h.rateState };
  h.render(Fields, props); h.focus(); await settle();
  const tree = h.render(Fields, props);
  const names = elements(tree).map(element => element.type?.name).filter(Boolean);
  const hero = names.indexOf('ExpenseAmountHero');
  const accounts = names.indexOf('ExpenseAccountCards');
  const category = names.indexOf('ExpenseCategoryCard');
  assert.ok(hero >= 0 && hero < accounts && accounts < category, names.join(', '));
  assert.doesNotMatch(text(tree), /Fecha|Descripción|Taller|Notas/);
  h.blur();
});

test('NAV04 exact amount hero preserves six decimals, comma input and large strings across account and currency choices', async () => {
  const h = uiHarness(), Fields = h.load('components/vehicles/FinancialFields.tsx').OwnedFinancialFields;
  const changes = [];
  h.adapter(async config => ({ data: config.url === '/finance/accounts/' ? resources.accounts : config.url === '/finance/categories/' ? resources.categories : {} }));
  let current = { ...draft, original_amount: '0.000001' };
  const props = () => ({ draft: current, disabled: false, onChange: value => { changes.push(plain(value)); current = value; }, controller: h.controller, rateState: h.rateState });
  h.render(Fields, props()); h.focus(); await settle();
  let tree = h.render(Fields, props());
  let hero = node(tree, element => element.type?.name === 'ExpenseAmountHero');
  for (const value of ['0.000001', '2,500000', '9999999999999999999']) {
    hero.props.onAmountChange(value);
    assert.equal(changes.at(-1).original_amount, value);
    current = changes.at(-1);
    tree = h.render(Fields, props());
    hero = node(tree, element => element.type?.name === 'ExpenseAmountHero');
    assert.equal(hero.props.amount, value);
    const heroTree = hero.type(hero.props);
    assert.equal(node(heroTree, element => element.type === 'TextInput').props.value, value);
  }
  node(tree, element => element.type?.name === 'ExpenseAccountCards').props.onSelect(2);
  assert.equal(changes.at(-1).account, 2);
  assert.equal(changes.at(-1).original_amount, '9999999999999999999');
  assert.equal(changes.at(-1).original_currency, 'USD');
  current = changes.at(-1);
  tree = h.render(Fields, props());
  node(tree, element => element.type?.name === 'ExpenseAmountHero').props.onCurrencyChange('VES');
  assert.equal(changes.at(-1).original_currency, 'VES');
  assert.equal(changes.at(-1).original_amount, '9999999999999999999');
  assert.equal(changes.at(-1).account, 2);
  h.blur();
});

test('NAV04 empty exact amount stays empty, shows its visual placeholder and fails save before transport', async () => {
  const h = uiHarness(), Fields = h.load('components/vehicles/FinancialFields.tsx').OwnedFinancialFields;
  h.adapter(async config => ({ data: config.url === '/finance/accounts/' ? resources.accounts : config.url === '/finance/categories/' ? resources.categories : {} }));
  const emptyDraft = { ...draft, original_amount: '' };
  const props = { draft: emptyDraft, disabled: false, onChange() {}, controller: h.controller, rateState: h.rateState };
  h.render(Fields, props); h.focus(); await settle();
  const tree = h.render(Fields, props);
  const hero = node(tree, element => element.type?.name === 'ExpenseAmountHero');
  const input = node(hero.type(hero.props), element => element.type === 'TextInput');
  assert.equal(input.props.value, '');
  assert.equal(input.props.placeholder, '0.00');
  assert.equal(input.props.placeholderTextColor, '#f43f5e');
  h.blur();

  const saveHarness = uiHarness(), form = await createForm(saveHarness);
  enterValidEventData(form);
  let saveTree = advanceToExpense(form);
  const fields = node(saveTree, element => element.type?.name === 'FinancialFields');
  fields.props.onChange(emptyDraft); form.controller.resources = resources;
  saveTree = form.render();
  node(saveTree, element => element.type?.name === 'ExpenseConfirmationButton').props.onPress();
  await settle();
  assert.equal(saveHarness.calls.filter(call => call.method === 'POST').length, 0);
  assert.equal(saveHarness.storage.values.size, 0);
  saveHarness.blur();
});

test('NAV04 category card opens the existing modal and all new controls inherit the busy gate', async () => {
  const h = uiHarness(), Fields = h.load('components/vehicles/FinancialFields.tsx').OwnedFinancialFields;
  h.adapter(async config => ({ data: config.url === '/finance/accounts/' ? resources.accounts : config.url === '/finance/categories/' ? resources.categories : {} }));
  const props = { draft, disabled: true, onChange() { assert.fail('Disabled controls cannot change the draft'); }, controller: h.controller, rateState: h.rateState };
  const tree = h.render(Fields, props);
  const hero = node(tree, element => element.type?.name === 'ExpenseAmountHero');
  const accounts = node(tree, element => element.type?.name === 'ExpenseAccountCards');
  const category = node(tree, element => element.type?.name === 'ExpenseCategoryCard');
  assert.equal(hero.props.disabled, true);
  assert.equal(accounts.props.disabled, true);
  assert.equal(category.props.disabled, true);
  assert.equal(elements(tree).some(element => element.type === 'SelectModal' && element.props.isVisible), false);

  const enabled = uiHarness(), EnabledFields = enabled.load('components/vehicles/FinancialFields.tsx').OwnedFinancialFields;
  const changes = [];
  enabled.adapter(async config => ({ data: config.url === '/finance/accounts/' ? resources.accounts : config.url === '/finance/categories/' ? resources.categories : {} }));
  const enabledProps = { draft, disabled: false, onChange: value => changes.push(plain(value)), controller: enabled.controller, rateState: enabled.rateState };
  enabled.render(EnabledFields, enabledProps); enabled.focus(); await settle();
  let enabledTree = enabled.render(EnabledFields, enabledProps);
  node(enabledTree, element => element.type?.name === 'ExpenseCategoryCard').props.onPress();
  enabledTree = enabled.render(EnabledFields, enabledProps);
  const modal = node(enabledTree, element => element.type === 'SelectModal' && element.props.title === 'Seleccionar recurso propio');
  assert.equal(modal.props.isVisible, true);
  modal.props.onSelect({ id: 3, label: 'Repairs' });
  assert.equal(changes.at(-1).category, 3);
  assert.equal(changes.at(-1).original_amount, '2,500000');
  assert.equal(changes.at(-1).original_currency, 'USD');
  enabled.blur();
});

test('NAV04 HistoryForm uses shared rose confirmation only for new expense and keeps the same save handler', async () => {
  const h = uiHarness(), form = await createForm(h);
  enterValidEventData(form);
  let tree = advanceToExpense(form);
  const fields = node(tree, element => element.type?.name === 'FinancialFields');
  fields.props.onChange(draft); form.controller.resources = resources;
  tree = form.render();
  const confirmation = node(tree, element => element.type?.name === 'ExpenseConfirmationButton');
  assert.equal(confirmation.props.title, 'Guardar');
  confirmation.props.onPress(); await settle();
  assert.equal(h.calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(h.calls[0].data.financial.original_amount, '2.500000');
  h.blur();

  const noCost = uiHarness(), noCostForm = await createForm(noCost);
  enterValidEventData(noCostForm);
  const noCostTree = advanceToExpense(noCostForm);
  assert.equal(elements(noCostTree).some(element => element.type?.name === 'ExpenseConfirmationButton'), false);
  assert.ok(button(noCostTree, 'Guardar'));
  noCost.blur();
});

function transactionCreateHarness() {
  const states = [], mutations = [], pushes = [];
  let cursor = 0;
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }), Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useEffect: effect => effect(),
  };
  const originalAccounts = [
    { id: 1, name: 'Cash', balance: '10.00', currency_detail: { code: 'USD', symbol: '$' } },
    { id: 2, name: 'Bank', balance: '200.00', currency_detail: { code: 'VES', symbol: 'Bs' } },
  ];
  const originalCategories = [{ id: 3, name: 'Repairs', type: 'EX', icon: 'construct-outline' }, { id: 4, name: 'Salary', type: 'IN', icon: 'cash-outline' }];
  const financeService = {
    getDashboardSummary: async () => ({}), getAccounts: async () => originalAccounts, getCategories: async () => originalCategories,
    getHierarchicalCategories: items => items.map(item => ({ id: item.id, label: item.name })), createCategory: async () => null,
  };
  const boundaries = {
    react,
    'react-native': { View: 'View', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', TouchableOpacity: 'TouchableOpacity', ActivityIndicator: 'ActivityIndicator', Alert: { alert() {} } },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useRouter: () => ({ back() {}, push: value => pushes.push(value) }) },
    '@tanstack/react-query': {
      useQueryClient: () => ({ invalidateQueries() {} }),
      useQuery: ({ queryKey }) => queryKey[0] === 'accounts' ? { data: originalAccounts, isLoading: false }
        : queryKey[0] === 'categories' ? { data: originalCategories, isLoading: false }
          : { data: { rates: { USD: 36.15 } } },
      useMutation: () => ({ isPending: false, mutate: payload => mutations.push(plain(payload)) }),
    },
    '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/CreateCategoryModal': { CreateCategoryModal: 'CreateCategoryModal' },
    '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/components/ui/DatePickerBottomSheet': { DatePickerBottomSheet: 'DatePickerBottomSheet' },
    '@/services/financeService': { financeService },
    '@/services/transactionService': { transactionService: { createTransaction: async payload => payload } },
  };
  const loadTransaction = loader(boundaries);
  const Screen = loadTransaction('app/transaction/create.tsx').default;
  return { mutations, pushes, render: () => { cursor = 0; return Screen({}); } };
}

test('NAV04 original FAB still opens active create route and its fixed-cent flow submits the unchanged baseline payload once', () => {
  const pushes = [];
  function Tabs() {}
  Tabs.Screen = 'Tabs.Screen';
  const layoutReact = { createElement: (type, props, ...children) => ({ type, props: props || {}, children }), Fragment: 'Fragment' };
  const Layout = loader({
    react: layoutReact,
    'react-native': { Platform: { OS: 'android' }, View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'expo-router': { Tabs, useRouter: () => ({ push: value => pushes.push(value) }) },
  })('app/(tabs)/_layout.tsx').default;
  const layout = Layout({});
  const fab = node(layout, element => element.props.name === 'create_action');
  let prevented = false;
  fab.props.listeners().tabPress({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(pushes, ['/transaction/create']);

  const h = transactionCreateHarness();
  let tree = h.render();
  const keypadNode = node(tree, element => element.type?.name === 'CustomNumpad');
  const keypad = keypadNode.type(keypadNode.props);
  assert.match(text(keypad), /00/);
  assert.doesNotMatch(text(keypad), /\./);
  keypadNode.props.onPress('100');
  tree = h.render();
  node(tree, element => element.type?.name === 'CustomNumpad').props.onConfirm();
  tree = h.render();
  assert.ok(node(tree, element => element.type?.name === 'ExpenseAccountCards'));
  assert.ok(node(tree, element => element.type?.name === 'ExpenseCategoryCard'));
  node(tree, element => element.type?.name === 'ExpenseAccountCards').props.onSelect(2);
  tree = h.render();
  node(tree, element => element.type?.name === 'ExpenseCategoryCard').props.onPress();
  tree = h.render();
  node(tree, element => element.type === 'SelectModal' && element.props.title === 'Selecciona Categoría').props.onSelect({ id: 3, label: 'Repairs' });
  tree = h.render();
  node(tree, element => element.type?.name === 'ExpenseConfirmationButton').props.onPress();
  assert.equal(h.mutations.length, 1);
  assert.deepEqual({ ...h.mutations[0], date: '<iso>' }, { account: 2, category: 3, type: 'EX', amount: 1, date: '<iso>', notes: null });
});
