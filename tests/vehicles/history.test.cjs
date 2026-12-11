/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Same offline, in-memory boundary as profiles.test: no native client imports.
const root = path.resolve(__dirname, '../..');
const cache = new Map();
function load(relative) {
  const filename = path.resolve(root, relative);
  assert.ok(filename.startsWith(root + path.sep));
  if (cache.has(filename)) return cache.get(filename).exports;
  const module = { exports: {} };
  cache.set(filename, module);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const localRequire = name => {
    assert.ok(name.startsWith('.'), `Non-local import blocked: ${name}`);
    return load(path.relative(root, path.resolve(path.dirname(filename), name + '.ts')));
  };
  vm.runInThisContext(`(function(require, module, exports) {${source}\n})`, { filename })(localRequire, module, module.exports);
  return module.exports;
}
const history = load('utils/vehicleHistory.ts');
const event = { id: 3, vehicle: 7, category: 'fuel', date: '2026-09-30', odometer_km: 0, liters: '5.125', full_tank: false, description: '', notes: '', workshop: '' };
const target = { id: 4, vehicle: 7, name: 'Oil', due_date: '2026-10-01', odometer_km: 0, status: 'due', due_reasons: ['odometer'] };

test('liters preserves decimal strings and normalizes comma without rounding', () => {
  for (const [input, expected] of [['5,125', '5.125'], ['0.001', '0.001'], ['999999.999', '999999.999'], ['5.100', '5.100']]) {
    assert.equal(history.parseLiters(input), expected);
  }
});
test('liters rejects nonpositive/nonfinite/overprecision and non-string values', () => {
  for (const value of ['0', '0.000', '-1', '1e2', 'Infinity', 'NaN', '1000000', '0.0001', '1.0000', '1,2.3', '', true, 1.5, null]) {
    assert.throws(() => history.parseLiters(value), undefined, String(value));
  }
});
test('all categories create metadata only with explicit no-cost intent', () => {
  for (const category of ['maintenance', 'mechanic_visit', 'purchase', 'cleaning', 'fuel']) {
    const body = history.buildEventPayload({ ...event, category, financial: { mode: 'new_expense' }, user: 99 });
    assert.equal(body.category, category);
    assert.deepEqual(body.financial, { mode: 'no_cost' });
    assert.equal('user' in body, false);
    assert.equal('vehicle' in body, false);
  }
});
test('event requires strict calendar date, category and fuel mileage/liters', () => {
  for (const fields of [{ date: '' }, { date: '2026-02-29' }, { category: 'usage' }, { odometer_km: '' }, { odometer_km: true }, { liters: '' }, { full_tank: 'false' }]) {
    assert.throws(() => history.buildEventPayload({ ...event, ...fields }));
  }
  assert.equal(history.buildEventPayload({ ...event, date: '2024-02-29' }).date, '2024-02-29');
  assert.equal(history.buildEventPayload({ category: 'purchase', date: event.date }).odometer_km, undefined);
});
test('metadata patch omits finance and unchanged values; fuel transition explicitly clears false', () => {
  assert.deepEqual(history.buildEventPayload({ notes: 'Updated', financial: { mode: 'no_cost' } }, event), { notes: 'Updated' });
  assert.deepEqual(history.buildEventPayload({ category: 'cleaning' }, event), { category: 'cleaning', liters: null, full_tank: null });
  assert.deepEqual(history.buildEventPayload({ full_tank: null }, event), { full_tank: null });
  assert.deepEqual(history.buildEventPayload({ full_tank: true }, event), { full_tank: true });
  assert.deepEqual(history.buildEventPayload({}, event), {});
  assert.throws(() => history.buildEventPayload({ category: 'fuel' }, { ...event, category: 'purchase', liters: null, odometer_km: null }));
});
test('target accepts zero, requires one effective threshold and validates merged PATCH clears', () => {
  assert.deepEqual(history.buildTargetPayload({ name: ' Oil ', odometer_km: '0' }), { name: 'Oil', odometer_km: 0 });
  assert.deepEqual(history.buildTargetPayload({ due_date: '' }, target), { due_date: null });
  assert.deepEqual(history.buildTargetPayload({ odometer_km: '' }, target), { odometer_km: null });
  assert.deepEqual(history.buildTargetPayload({}, target), {});
  for (const input of [{ name: 'Oil' }, { name: ' ' , odometer_km: 0 }, { name: 'x'.repeat(101), odometer_km: 0 }, { name: 'Oil', odometer_km: true }, { name: 'Oil', due_date: '2026-04-31' }]) {
    assert.throws(() => history.buildTargetPayload(input));
  }
  assert.throws(() => history.buildTargetPayload({ due_date: '', odometer_km: '' }, target));
  assert.throws(() => history.buildTargetPayload({ odometer_km: '' }, { ...target, due_date: null }));
});

const { createVehicleHistoryApi } = load('services/vehicleHistoryApi.ts');
function fakeApi(kind = 'events', reply = event) {
  const calls = [];
  const api = createVehicleHistoryApi({ request: async config => {
    calls.push(config);
    return { data: typeof reply === 'function' ? reply(config) : reply };
  } }, 'https://api.example.test/api', 7, kind);
  return { api, calls };
}
test('nested event and target CRUD preserves signal and metadata-only PATCH', async () => {
  for (const [kind, item] of [['events', event], ['maintenance-targets', target]]) {
    const { api, calls } = fakeApi(kind, item);
    const controller = new AbortController();
    await api.get(item.id, controller.signal);
    await api.create({ name: 'Oil' }, controller.signal);
    await api.update(item.id, { notes: 'Updated' }, controller.signal);
    await api.remove(item.id, controller.signal);
    assert.deepEqual(calls.map(({ method, url }) => [method, url]), [
      ['GET', `/vehicles/7/${kind}/${item.id}/`], ['POST', `/vehicles/7/${kind}/`],
      ['PATCH', `/vehicles/7/${kind}/${item.id}/`], ['DELETE', `/vehicles/7/${kind}/${item.id}/`],
    ]);
    assert.ok(calls.every(call => call.signal === controller.signal));
    assert.deepEqual(calls[2].data, { notes: 'Updated' });
  }
});
test('nested pagination retains backend order/status and accepts only its own collection', async () => {
  const page = { count: 21, next: 'https://api.example.test/api/vehicles/7/events/?page=2', previous: null, results: [event, { ...event, id: 2 }] };
  const { api, calls } = fakeApi('events', page);
  const result = await api.list();
  assert.deepEqual(result.results, page.results);
  assert.equal(result.next, '/vehicles/7/events/?page=2');
  for (const next of [result.next, '?page=2', page.next, '/api/vehicles/7/events/?page=2']) await api.list(next);
  assert.equal(calls.length, 5);
  const targets = fakeApi('maintenance-targets', { ...page, next: null, results: [target] });
  assert.deepEqual((await targets.api.list()).results, [target]);
});
test('history list encodes applied filters and accepts only pagination links that preserve them', async () => {
  const filteredPage = {
    count: 21,
    next: 'https://api.example.test/api/vehicles/7/events/?search=aceite&start_date=2026-05-01&end_date=2026-05-31&event_category=maintenance&expense_link=linked&account=4&finance_category=8&page_size=10&page=2',
    previous: null,
    results: [event],
  };
  const { api, calls } = fakeApi('events', filteredPage);
  const filters = {
    search: 'aceite', start_date: '2026-05-01', end_date: '2026-05-31',
    event_category: 'maintenance', expense_link: 'linked', account: 4,
    finance_category: 8, page_size: 10,
  };
  const first = await api.list({ filters });
  assert.match(calls[0].url, /^\/vehicles\/7\/events\/\?/);
  for (const pair of ['search=aceite', 'start_date=2026-05-01', 'end_date=2026-05-31', 'event_category=maintenance', 'expense_link=linked', 'account=4', 'finance_category=8', 'page_size=10']) {
    assert.ok(calls[0].url.includes(pair), pair);
  }
  assert.ok(first.next.endsWith('page=2'));
  await api.list({ filters, link: first.next });
  await assert.rejects(() => api.list({ filters, link: first.next.replace('search=aceite', 'search=fuel') }));
  await assert.rejects(() => api.list({ filters, link: first.next + '&page=3' }));
  assert.equal(calls.length, 2);
});
test('foreign/context pagination and malformed route IDs are denied before transport', async () => {
  const { api, calls } = fakeApi('events', { count: 0, next: null, previous: null, results: [] });
  for (const next of ['https://evil.test/api/vehicles/7/events/', '//api.example.test/api/vehicles/7/events/', '/api/vehicles/8/events/', '/api/vehicles/7/maintenance-targets/', '/api/vehicles/', '/api/vehicles/7/events/?vehicle=8', '?page=0', '?page=2&page=3', '?page=2#x']) {
    await assert.rejects(() => api.list(next), undefined, next);
  }
  for (const id of [['3'], '0', '../3', true]) {
    await assert.rejects(() => api.get(id));
    await assert.rejects(() => api.update(id, {}));
    await assert.rejects(() => api.remove(id));
  }
  assert.equal(calls.length, 0);
  for (const parent of [['7'], 0, true]) {
    assert.throws(() => createVehicleHistoryApi({ request() { assert.fail('transport'); } }, 'https://api.example.test/api', parent, 'events'));
  }
});
test('wrong-parent responses cannot appear as a requested history record', async () => {
  await assert.rejects(() => fakeApi('events', { ...event, vehicle: 8 }).api.get(3));
});
test('failed delete retains loaded content; cancellation fences late delete completion', async () => {
  const { createRequestGate } = load('utils/vehicleProfiles.ts');
  const failure = new Error('offline');
  const frozen = Object.freeze({ ...event });
  const { api } = fakeApi('events', ({ method }) => { if (method === 'DELETE') throw failure; return frozen; });
  const loaded = await api.get(3);
  await assert.rejects(() => api.remove(3), cause => cause === failure);
  assert.equal(loaded, frozen);
  const gate = createRequestGate();
  const request = gate.begin();
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const slow = fakeApi('events', () => pending);
  let removed = false;
  const completion = slow.api.remove(3, request.signal).then(() => { if (request.isCurrent()) removed = true; });
  gate.cancel();
  resolve();
  await completion;
  assert.equal(removed, false);
  assert.equal(loaded, frozen);
});

test('status and finance labels reflect backend truth without local due calculations', () => {
  assert.equal(history.targetStatus({ ...target, status: 'upcoming', due_date: '2000-01-01', odometer_km: 0, due_reasons: [] }), 'Próximo');
  assert.equal(history.targetStatus(target), 'Vencido por kilometraje');
  assert.equal(history.targetStatus({ ...target, due_reasons: ['date', 'odometer'] }), 'Vencido por fecha y kilometraje');
  for (const [status, label] of [['linked', 'Gasto vinculado'], ['unlinked', 'Gasto desvinculado'], ['expense_deleted', 'Gasto eliminado'], ['incompatible_expense', 'incompatible']]) {
    const note = history.financialNote({ ...event, financial: { status, transaction_id: 10 } });
    assert.ok(note.includes(label));
    assert.doesNotMatch(note, /Sin gasto asociado/);
  }
});

test('real payload builders reach nested transport without finance edits or automatic profile writes', async () => {
  const { api, calls } = fakeApi();
  await api.create(history.buildEventPayload({ ...event, liters: '5,125' }));
  await api.update(3, history.buildEventPayload({ category: 'purchase' }, event));
  assert.deepEqual(calls[0].data.financial, { mode: 'no_cost' });
  assert.equal(calls[0].data.liters, '5.125');
  assert.deepEqual(calls[1].data, { category: 'purchase', liters: null, full_tank: null });
  assert.ok(calls.every(call => call.url.startsWith('/vehicles/7/events/')));
  const targets = fakeApi('maintenance-targets', target);
  await targets.api.update(4, history.buildTargetPayload({ due_date: '' }, target));
  assert.deepEqual(targets.calls[0].data, { due_date: null });
});

test('explicit null category cannot silently retain previous category', () => {
  assert.throws(() => history.buildEventPayload({ category: null }, event));
});

test('actual route entry gates reject malformed parent/record params and auth stack stays unmounted', () => {
  let params = {};
  let auth = { isLoading: false, user: null };
  const boundaries = {
    react: { createElement: (type, props, ...children) => ({ type, props, children }) },
    'react-native': {}, '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => params, Stack: 'Stack' },
    '@/contexts/AuthContext': { useAuth: () => auth },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'),
    '@/utils/vehicleHistory': history,
    '@/services/vehicleService': { vehicleEvents() { assert.fail('Route gate must not request'); }, vehicleTargets() { assert.fail('Route gate must not request'); } },
    '@/hooks/useVehicleRequest': {},
    '@/components/ui/Button': {}, '@/components/ui/GlassCard': {}, '@/components/ui/Typography': {},
    '@/components/ui/FAB': {}, './HistoryPagination': {},
    '@/components/ui/BaseBottomSheet': {},
    '@/components/ui/DateFilterBottomSheet': {}, '@/components/ui/SelectModal': {},
    '@/services/financeService': { financeService: {} }, '@/utils/vehicleFinance': {},
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' },
    './HistoryForm': {},
    './FinancialDetail': {},
    '@/api/apiBaseUrl': { API_BASE_URL: 'https://offline.invalid/api' },
    '@/utils/vehicleExpenseLinkEntry': { claimExpenseLinkEntry: () => null },
  };
  function entry(file) {
    const filename = path.resolve(root, file);
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
    }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => {
      assert.ok(Object.hasOwn(boundaries, name), `Unexpected UI import: ${name}`);
      return boundaries[name];
    }, module, module.exports);
    return module.exports;
  }
  const { HistoryRoute } = entry('components/vehicles/HistoryRoutes.tsx');
  for (const kind of ['events', 'maintenance-targets']) {
    for (const invalid of [undefined, ['7'], '0', '9007199254740992']) {
      params = { id: invalid, recordId: '3' };
      for (const mode of ['list', 'create', 'detail', 'edit']) assert.equal(HistoryRoute({ kind, mode }).type, 'VehicleScreen');
      params = { id: '7', recordId: invalid };
      for (const mode of ['detail', 'edit']) assert.equal(HistoryRoute({ kind, mode }).type, 'VehicleScreen');
    }
    params = { id: '7', recordId: '3' };
    const route = HistoryRoute({ kind, mode: 'edit' });
    assert.equal(route.props.parent, 7);
    assert.equal(route.props.recordId, 3);
    assert.equal(route.props.kind, kind);
  }
  const Layout = entry('app/vehicles/_layout.tsx').default;
  assert.equal(Layout(), null);
  auth = { isLoading: true, user: { id: 7 } };
  assert.equal(Layout(), null);
  auth.isLoading = false;
  assert.equal(Layout().type, 'Stack');
  assert.equal(Layout().props.key, '7');
});

test('actual target list focus reloads backend status after manual mileage changes', async () => {
  const states = [], effects = [], calls = [];
  let cursor = 0;
  let responseItem = { ...target, status: 'upcoming', due_reasons: [] };
  const react = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useRef: initial => react.useState({ current: initial })[0],
  };
  const services = { vehicleTargets: parent => createVehicleHistoryApi({ request: async config => {
    calls.push(config);
    return { data: { count: 1, next: null, previous: null, results: [responseItem] } };
  } }, 'https://offline.invalid/api', parent, 'maintenance-targets') };
  const boundaries = {
    react, 'react-native': { RefreshControl: 'RefreshControl' }, '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => ({ id: '7' }), useRouter: () => ({}), useFocusEffect: effect => effects.push(effect) },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'), '@/utils/vehicleHistory': history,
    '@/services/vehicleService': services,
    '@/components/ui/FAB': { FAB: 'FAB' }, './HistoryPagination': { HistoryPagination: 'HistoryPagination' },
    '@/components/ui/BaseBottomSheet': { BaseBottomSheet: 'BaseBottomSheet' },
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: {} }, '@/utils/vehicleFinance': { formatMoney: () => 'money' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': {},
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
    '@/api/apiBaseUrl': { API_BASE_URL: 'https://offline.invalid/api' },
    '@/utils/vehicleExpenseLinkEntry': { claimExpenseLinkEntry: () => null },
  };
  function entry(file) {
    const filename = path.resolve(root, file);
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
    }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => {
      assert.ok(Object.hasOwn(boundaries, name), `Unexpected module: ${name}`);
      return boundaries[name];
    }, module, module.exports);
    return module.exports;
  }
  boundaries['@/hooks/useVehicleRequest'] = entry('hooks/useVehicleRequest.ts');
  const route = entry('components/vehicles/HistoryRoutes.tsx').HistoryRoute({ kind: 'maintenance-targets', mode: 'list' });
  route.type(route.props);
  let cleanups = effects.map(effect => effect());
  for (let tick = 0; tick < 20; tick++) await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(states.find(state => state?.results)?.results[0].status, 'upcoming');
  cleanups.forEach(cleanup => cleanup?.());
  // The response changes at the server; the list must not retain or calculate a local status.
  responseItem = { ...target };
  cursor = 0;
  effects.length = 0;
  route.type(route.props);
  cleanups = effects.map(effect => effect());
  for (let tick = 0; tick < 20; tick++) await Promise.resolve();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, '/vehicles/7/maintenance-targets/');
  assert.equal(states.find(state => state?.results)?.results[0].status, 'due');
  cleanups.forEach(cleanup => cleanup?.());
});

test('actual history list uses compact rows while detail retains every record field', async () => {
  const states = [], effects = [], pushes = [];
  let cursor = 0;
  let params = { id: '7' };
  const detailed = { ...event, description: 'Cambio de aceite y filtro', workshop: 'Taller Central', notes: 'Usar repuesto original', financial: { status: 'linked', transaction_id: 10 } };
  const requests = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useRef: initial => react.useState({ current: initial })[0],
  };
  const request = async config => {
    requests.push(config.url);
    if (config.url.endsWith('/3/')) return { data: detailed };
    if (config.url.includes('page=2')) {
      const previous = new URLSearchParams(config.url.split('?')[1]);
      previous.set('page', '1');
      return { data: { count: 21, next: null, previous: `/vehicles/7/events/?${previous}`, results: [{ ...detailed, id: 2 }] } };
    }
    const query = config.url.split('?')[1] || '';
    return { data: { count: 21, next: `https://offline.invalid/api/vehicles/7/events/?${query ? `${query}&` : ''}page=2`, previous: null, results: [detailed] } };
  };
  const services = { vehicleEvents: parent => createVehicleHistoryApi({ request }, 'https://offline.invalid/api', parent, 'events'), vehicleTargets() { assert.fail('Not a target test'); } };
  const boundaries = {
    react, 'react-native': { RefreshControl: 'RefreshControl', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', View: 'View', Alert: { alert() {} } },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => params, useRouter: () => ({ push: route => pushes.push(route) }), useFocusEffect: effect => effects.push(effect) },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'), '@/utils/vehicleHistory': history,
    '@/services/vehicleService': services,
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } }, '@/utils/vehicleFinance': { formatMoney: () => 'money', formatMoneyAmount: (value, currency) => `${currency} ${value}`, formatLiters: (value) => value ? parseFloat(value).toFixed(2).replace('.', ',') : 'Sin registrar' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  };
  function entry() {
    const filename = path.resolve(root, 'components/vehicles/HistoryRoutes.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  }
  boundaries['@/hooks/useVehicleRequest'] = (() => {
    const filename = path.resolve(root, 'hooks/useVehicleRequest.ts');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  boundaries['@/components/ui/FAB'] = { FAB: 'FAB' };
  boundaries['@/components/ui/BaseBottomSheet'] = { BaseBottomSheet: 'BaseBottomSheet' };
  boundaries['./HistoryPagination'] = (() => {
    const filename = path.resolve(root, 'components/vehicles/HistoryPagination.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  const { HistoryRoute } = entry();
  const listRoute = HistoryRoute({ kind: 'events', mode: 'list' });
  let tree = listRoute.type(listRoute.props);
  effects.splice(0).forEach(effect => effect());
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  cursor = 0; effects.length = 0; tree = listRoute.type(listRoute.props);
  const expand = value => value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value;
  const flatten = value => {
    value = expand(value);
    return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
  };
  const renderedText = value => {
    value = expand(value);
    return Array.isArray(value) ? value.map(renderedText).join(' ') : value && typeof value === 'object' ? renderedText(value.children) : String(value ?? '');
  };
  assert.equal(tree.props.action.type, 'FAB');
  assert.equal(flatten(tree).some(element => element.type === 'TextInput'), true);
  flatten(tree).find(element => element.props?.accessibilityLabel === 'Mostrar filtros').props.onPress();
  cursor = 0; effects.length = 0; tree = listRoute.type(listRoute.props);
  const listText = renderedText(tree);
  assert.ok(flatten(tree).some(element => element.props.accessibilityLabel === 'Buscar en el historial'));
  assert.match(listText, /Todos/);
  assert.match(listText, /Página\s+1\s+\/\s+2/);
  assert.match(listText, /Combustible.*2026-09-30.*0 km.*Gasto vinculado.*Cambio de aceite y filtro/);
  assert.doesNotMatch(listText, /Taller Central|Usar repuesto original|5\.125 litros|Tanque lleno/);
  flatten(tree).find(element => element.type === 'TextInput').props.onChangeText('aceite');
  cursor = 0; effects.length = 0; tree = listRoute.type(listRoute.props);
  flatten(tree).find(element => element.props?.title === 'Aplicar filtros').props.onPress();
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  assert.equal(requests.at(-1), '/vehicles/7/events/?search=aceite&page_size=20');
  cursor = 0; effects.length = 0; tree = listRoute.type(listRoute.props);
  assert.match(renderedText(tree), /Filtros activos:\s+Texto:\s+aceite/);
  flatten(tree).find(element => element.props?.accessibilityLabel === 'Mostrar filtros').props.onPress();
  cursor = 0; effects.length = 0; tree = listRoute.type(listRoute.props);
  flatten(tree).find(element => element.type === 'TextInput').props.onChangeText('   ');
  cursor = 0; effects.length = 0; tree = listRoute.type(listRoute.props);
  const callsBeforeInvalidApply = requests.length;
  flatten(tree).find(element => element.props?.title === 'Aplicar filtros').props.onPress();
  cursor = 0; effects.length = 0; tree = listRoute.type(listRoute.props);
  assert.equal(requests.length, callsBeforeInvalidApply);
  assert.match(renderedText(tree), /Escriba un texto/);
  flatten(tree).find(element => element.props?.title === 'Cancelar').props.onPress();
  cursor = 0; effects.length = 0; tree = listRoute.type(listRoute.props);
  tree.props.refreshControl.props.onRefresh();
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  assert.equal(requests.at(-1), '/vehicles/7/events/?search=aceite&page_size=20');
  const row = flatten(tree).find(element => element.type === 'TouchableOpacity' && element.props.accessibilityLabel?.startsWith('Ver Combustible'));
  assert.ok(row);
  row.props.onPress();
  assert.equal(pushes[0].params.recordId, 3);
  assert.equal(flatten(tree).some(element => element.props?.title === 'Cargar más'), false);
  flatten(tree).find(element => element.props?.accessibilityLabel === 'Página siguiente').props.onPress();
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  assert.equal(requests.at(-1), '/vehicles/7/events/?search=aceite&page_size=20&page=2');
  cursor = 0; effects.length = 0; tree = listRoute.type(listRoute.props);
  tree.props.refreshControl.props.onRefresh();
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  assert.equal(requests.at(-1), '/vehicles/7/events/?search=aceite&page_size=20');

  states.length = 0; effects.length = 0; cursor = 0;
  params = { id: '7', recordId: '3' };
  const detailRoute = HistoryRoute({ kind: 'events', mode: 'detail' });
  tree = detailRoute.type(detailRoute.props);
  effects.splice(0).forEach(effect => effect());
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  cursor = 0; effects.length = 0; tree = detailRoute.type(detailRoute.props);
  const detailText = renderedText(tree);
  assert.match(detailText, /Taller Central/);
  assert.match(detailText, /Usar repuesto original/);
  assert.match(detailText, /5,13\s+litros/);
  assert.ok(flatten(tree).some(element => element.type === 'FinancialDetail'));
});

test('first card shows paid amount with stored equivalent and navigates to transaction', async () => {
  const states = [], effects = [], pushes = [];
  let cursor = 0;
  const usdPaymentEvent = { ...event, category: 'maintenance', financial: {
    status: 'linked', transaction_id: 42, account_amount: '100.00', account_currency: 'USD',
    historical_ves: '4000.00', live_expense: { id: 42, amount: '100.00', currency: 'USD', date: '2026-09-30', status: 'linked' }
  }};
  const requests = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useRef: initial => react.useState({ current: initial })[0],
  };
  const request = async config => {
    requests.push(config.url);
    if (config.url.endsWith('/3/')) return { data: usdPaymentEvent };
    return { data: { count: 1, next: null, previous: null, results: [usdPaymentEvent] } };
  };
  const services = { vehicleEvents: parent => createVehicleHistoryApi({ request }, 'https://offline.invalid/api', parent, 'events'), vehicleTargets() { assert.fail('Not a target test'); } };
  const boundaries = {
    react, 'react-native': { RefreshControl: 'RefreshControl', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', View: 'View', Alert: { alert() {} } },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => ({ id: '7', recordId: '3' }), useRouter: () => ({ push: route => pushes.push(route) }), useFocusEffect: effect => effects.push(effect) },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'), '@/utils/vehicleHistory': history,
    '@/services/vehicleService': services,
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } },
    '@/utils/vehicleFinance': { formatMoney: () => 'money', formatMoneyAmount: (value, currency) => `${currency} ${value}`, formatLiters: (value) => value ? parseFloat(value).toFixed(2).replace('.', ',') : 'Sin registrar' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  };
  function entry() {
    const filename = path.resolve(root, 'components/vehicles/HistoryRoutes.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  }
  boundaries['@/hooks/useVehicleRequest'] = (() => {
    const filename = path.resolve(root, 'hooks/useVehicleRequest.ts');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  boundaries['@/components/ui/FAB'] = { FAB: 'FAB' };
  boundaries['@/components/ui/BaseBottomSheet'] = { BaseBottomSheet: 'BaseBottomSheet' };
  boundaries['./HistoryPagination'] = (() => {
    const filename = path.resolve(root, 'components/vehicles/HistoryPagination.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  const { HistoryRoute } = entry();
  const detailRoute = HistoryRoute({ kind: 'events', mode: 'detail' });
  let tree = detailRoute.type(detailRoute.props);
  effects.splice(0).forEach(effect => effect());
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  cursor = 0; effects.length = 0; tree = detailRoute.type(detailRoute.props);
  const expand = value => value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value;
  const flatten = value => {
    value = expand(value);
    return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
  };
  const renderedText = value => {
    value = expand(value);
    return Array.isArray(value) ? value.map(renderedText).join(' ') : value && typeof value === 'object' ? renderedText(value.children) : String(value ?? '');
  };
  const detailText = renderedText(tree);
  // First card shows paid amount in USD
  assert.match(detailText, /USD 100\.00/);
  // First card shows stored VES equivalent
  assert.match(detailText, /VES 4000\.00/);
  // First card shows "Gasto registrado" button
  const gastoButton = flatten(tree).find(element => element.props?.title === 'Gasto registrado');
  assert.ok(gastoButton, 'Gasto registrado button must exist');
  // Button navigates to transaction detail
  gastoButton.props.onPress();
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0], { pathname: '/transaction/[id]', params: { id: 42 } });
});

test('first card shows VES payment with USD equivalent when applicable', async () => {
  const states = [], effects = [];
  let cursor = 0;
  const vesPaymentEvent = { ...event, category: 'fuel', financial: {
    status: 'linked', transaction_id: 99, account_amount: '4000.00', account_currency: 'VES',
    historical_usd: '100.00', live_expense: { id: 99, amount: '4000.00', currency: 'VES', date: '2026-09-30', status: 'linked' }
  }};
  const requests = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useRef: initial => react.useState({ current: initial })[0],
  };
  const request = async config => {
    requests.push(config.url);
    if (config.url.endsWith('/3/')) return { data: vesPaymentEvent };
    return { data: { count: 1, next: null, previous: null, results: [vesPaymentEvent] } };
  };
  const services = { vehicleEvents: parent => createVehicleHistoryApi({ request }, 'https://offline.invalid/api', parent, 'events'), vehicleTargets() { assert.fail('Not a target test'); } };
  const boundaries = {
    react, 'react-native': { RefreshControl: 'RefreshControl', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => ({ id: '7', recordId: '3' }), useRouter: () => ({ push: () => {} }), useFocusEffect: effect => effects.push(effect) },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'), '@/utils/vehicleHistory': history,
    '@/services/vehicleService': services,
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } },
    '@/utils/vehicleFinance': { formatMoney: () => 'money', formatMoneyAmount: (value, currency) => `${currency} ${value}`, formatLiters: (value) => value ? parseFloat(value).toFixed(2).replace('.', ',') : 'Sin registrar' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  };
  function entry() {
    const filename = path.resolve(root, 'components/vehicles/HistoryRoutes.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  }
  boundaries['@/hooks/useVehicleRequest'] = (() => {
    const filename = path.resolve(root, 'hooks/useVehicleRequest.ts');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  boundaries['@/components/ui/FAB'] = { FAB: 'FAB' };
  boundaries['@/components/ui/BaseBottomSheet'] = { BaseBottomSheet: 'BaseBottomSheet' };
  boundaries['./HistoryPagination'] = (() => {
    const filename = path.resolve(root, 'components/vehicles/HistoryPagination.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  const { HistoryRoute } = entry();
  const detailRoute = HistoryRoute({ kind: 'events', mode: 'detail' });
  let tree = detailRoute.type(detailRoute.props);
  effects.splice(0).forEach(effect => effect());
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  cursor = 0; effects.length = 0; tree = detailRoute.type(detailRoute.props);
  const expand = value => value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value;
  const flatten = value => {
    value = expand(value);
    return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
  };
  const renderedText = value => {
    value = expand(value);
    return Array.isArray(value) ? value.map(renderedText).join(' ') : value && typeof value === 'object' ? renderedText(value.children) : String(value ?? '');
  };
  const detailText = renderedText(tree);
  // First card shows paid amount in VES
  assert.match(detailText, /VES 4000\.00/);
  // First card shows stored USD equivalent
  assert.match(detailText, /USD 100\.00/);
  // First card shows "Gasto registrado" button
  const gastoButton = flatten(tree).find(element => element.props?.title === 'Gasto registrado');
  assert.ok(gastoButton, 'Gasto registrado button must exist');
});

test('first card omits navigation button when no valid live expense exists', async () => {
  const states = [], effects = [];
  let cursor = 0;
  const noLinkEvent = { ...event, category: 'maintenance', financial: { status: 'unlinked', transaction_id: null } };
  const requests = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useRef: initial => react.useState({ current: initial })[0],
  };
  const request = async config => {
    requests.push(config.url);
    if (config.url.endsWith('/3/')) return { data: noLinkEvent };
    return { data: { count: 1, next: null, previous: null, results: [noLinkEvent] } };
  };
  const services = { vehicleEvents: parent => createVehicleHistoryApi({ request }, 'https://offline.invalid/api', parent, 'events'), vehicleTargets() { assert.fail('Not a target test'); } };
  const boundaries = {
    react, 'react-native': { RefreshControl: 'RefreshControl', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => ({ id: '7', recordId: '3' }), useRouter: () => ({ push: () => {} }), useFocusEffect: effect => effects.push(effect) },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'), '@/utils/vehicleHistory': history,
    '@/services/vehicleService': services,
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } },
    '@/utils/vehicleFinance': { formatMoney: () => 'money', formatMoneyAmount: (value, currency) => `${currency} ${value}`, formatLiters: (value) => value ? parseFloat(value).toFixed(2).replace('.', ',') : 'Sin registrar' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  };
  function entry() {
    const filename = path.resolve(root, 'components/vehicles/HistoryRoutes.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  }
  boundaries['@/hooks/useVehicleRequest'] = (() => {
    const filename = path.resolve(root, 'hooks/useVehicleRequest.ts');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  boundaries['@/components/ui/FAB'] = { FAB: 'FAB' };
  boundaries['@/components/ui/BaseBottomSheet'] = { BaseBottomSheet: 'BaseBottomSheet' };
  boundaries['./HistoryPagination'] = (() => {
    const filename = path.resolve(root, 'components/vehicles/HistoryPagination.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  const { HistoryRoute } = entry();
  const detailRoute = HistoryRoute({ kind: 'events', mode: 'detail' });
  let tree = detailRoute.type(detailRoute.props);
  effects.splice(0).forEach(effect => effect());
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  cursor = 0; effects.length = 0; tree = detailRoute.type(detailRoute.props);
  const expand = value => value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value;
  const flatten = value => {
    value = expand(value);
    return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
  };
  // No "Gasto registrado" button when unlinked
  const gastoButton = flatten(tree).find(element => element.props?.accessibilityLabel === 'Ver gasto registrado');
  assert.equal(gastoButton, undefined, 'Gasto registrado button must not exist when unlinked');
});

test('first card omits financialNote duplicate status labels', async () => {
  const states = [], effects = [];
  let cursor = 0;
  const linkedEvent = { ...event, category: 'maintenance', financial: {
    status: 'linked', transaction_id: 42, account_amount: '100.00', account_currency: 'USD',
    historical_ves: '4000.00', live_expense: { id: 42, amount: '100.00', currency: 'USD', date: '2026-09-30', status: 'linked' }
  }};
  const requests = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useRef: initial => react.useState({ current: initial })[0],
  };
  const request = async config => {
    requests.push(config.url);
    if (config.url.endsWith('/3/')) return { data: linkedEvent };
    return { data: { count: 1, next: null, previous: null, results: [linkedEvent] } };
  };
  const services = { vehicleEvents: parent => createVehicleHistoryApi({ request }, 'https://offline.invalid/api', parent, 'events'), vehicleTargets() { assert.fail('Not a target test'); } };
  const boundaries = {
    react, 'react-native': { RefreshControl: 'RefreshControl', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => ({ id: '7', recordId: '3' }), useRouter: () => ({ push: () => {} }), useFocusEffect: effect => effects.push(effect) },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'), '@/utils/vehicleHistory': history,
    '@/services/vehicleService': services,
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } },
    '@/utils/vehicleFinance': { formatMoney: () => 'money', formatMoneyAmount: (value, currency) => `${currency} ${value}`, formatLiters: (value) => value ? parseFloat(value).toFixed(2).replace('.', ',') : 'Sin registrar' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  };
  function entry() {
    const filename = path.resolve(root, 'components/vehicles/HistoryRoutes.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  }
  boundaries['@/hooks/useVehicleRequest'] = (() => {
    const filename = path.resolve(root, 'hooks/useVehicleRequest.ts');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  boundaries['@/components/ui/FAB'] = { FAB: 'FAB' };
  boundaries['@/components/ui/BaseBottomSheet'] = { BaseBottomSheet: 'BaseBottomSheet' };
  boundaries['./HistoryPagination'] = (() => {
    const filename = path.resolve(root, 'components/vehicles/HistoryPagination.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  const { HistoryRoute } = entry();
  const detailRoute = HistoryRoute({ kind: 'events', mode: 'detail' });
  let tree = detailRoute.type(detailRoute.props);
  effects.splice(0).forEach(effect => effect());
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  cursor = 0; effects.length = 0; tree = detailRoute.type(detailRoute.props);
  const expand = value => value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value;
  const flatten = value => {
    value = expand(value);
    return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
  };
  const renderedText = value => {
    value = expand(value);
    return Array.isArray(value) ? value.map(renderedText).join(' ') : value && typeof value === 'object' ? renderedText(value.children) : String(value ?? '');
  };
  const detailText = renderedText(tree);
  // First card must NOT show redundant status labels
  assert.doesNotMatch(detailText, /Gasto vinculado/, 'First card must not show redundant "Gasto vinculado"');
  assert.doesNotMatch(detailText, /Gasto desvinculado/, 'First card must not show redundant "Gasto desvinculado"');
  assert.doesNotMatch(detailText, /Original registrado/, 'First card must not show redundant "Original registrado"');
});

test('first card validates transaction_id and rejects mismatched live_expense', async () => {
  const states = [], effects = [], pushes = [];
  let cursor = 0;
  const mismatchedEvent = { ...event, category: 'maintenance', financial: {
    status: 'linked', transaction_id: 42, account_amount: '100.00', account_currency: 'USD',
    historical_ves: '4000.00', live_expense: { id: 99, amount: '100.00', currency: 'USD', date: '2026-09-30', status: 'linked' }
  }};
  const requests = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useRef: initial => react.useState({ current: initial })[0],
  };
  const request = async config => {
    requests.push(config.url);
    if (config.url.endsWith('/3/')) return { data: mismatchedEvent };
    return { data: { count: 1, next: null, previous: null, results: [mismatchedEvent] } };
  };
  const services = { vehicleEvents: parent => createVehicleHistoryApi({ request }, 'https://offline.invalid/api', parent, 'events'), vehicleTargets() { assert.fail('Not a target test'); } };
  const boundaries = {
    react, 'react-native': { RefreshControl: 'RefreshControl', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => ({ id: '7', recordId: '3' }), useRouter: () => ({ push: route => pushes.push(route) }), useFocusEffect: effect => effects.push(effect) },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'), '@/utils/vehicleHistory': history,
    '@/services/vehicleService': services,
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } },
    '@/utils/vehicleFinance': { formatMoney: () => 'money', formatMoneyAmount: (value, currency) => `${currency} ${value}`, formatLiters: (value) => value ? parseFloat(value).toFixed(2).replace('.', ',') : 'Sin registrar' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  };
  function entry() {
    const filename = path.resolve(root, 'components/vehicles/HistoryRoutes.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  }
  boundaries['@/hooks/useVehicleRequest'] = (() => {
    const filename = path.resolve(root, 'hooks/useVehicleRequest.ts');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  boundaries['@/components/ui/FAB'] = { FAB: 'FAB' };
  boundaries['@/components/ui/BaseBottomSheet'] = { BaseBottomSheet: 'BaseBottomSheet' };
  boundaries['./HistoryPagination'] = (() => {
    const filename = path.resolve(root, 'components/vehicles/HistoryPagination.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  const { HistoryRoute } = entry();
  const detailRoute = HistoryRoute({ kind: 'events', mode: 'detail' });
  let tree = detailRoute.type(detailRoute.props);
  effects.splice(0).forEach(effect => effect());
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  cursor = 0; effects.length = 0; tree = detailRoute.type(detailRoute.props);
  const expand = value => value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value;
  const flatten = value => {
    value = expand(value);
    return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
  };
  // Must NOT show "Gasto registrado" button when transaction_id and live_expense.id mismatch
  const gastoButton = flatten(tree).find(element => element.props?.accessibilityLabel === 'Ver gasto registrado');
  assert.equal(gastoButton, undefined, 'Gasto registrado button must not exist when transaction_id and live_expense.id mismatch');
});

test('first card omits payment display for no-cost records', async () => {
  const states = [], effects = [];
  let cursor = 0;
  const noCostEvent = { ...event, category: 'maintenance', financial: { mode: 'no_cost', status: 'no_cost' } };
  const requests = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useRef: initial => react.useState({ current: initial })[0],
  };
  const request = async config => {
    requests.push(config.url);
    if (config.url.endsWith('/3/')) return { data: noCostEvent };
    return { data: { count: 1, next: null, previous: null, results: [noCostEvent] } };
  };
  const services = { vehicleEvents: parent => createVehicleHistoryApi({ request }, 'https://offline.invalid/api', parent, 'events'), vehicleTargets() { assert.fail('Not a target test'); } };
  const boundaries = {
    react, 'react-native': { RefreshControl: 'RefreshControl', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => ({ id: '7', recordId: '3' }), useRouter: () => ({ push: () => {} }), useFocusEffect: effect => effects.push(effect) },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'), '@/utils/vehicleHistory': history,
    '@/services/vehicleService': services,
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } },
    '@/utils/vehicleFinance': { formatMoney: () => 'money', formatMoneyAmount: (value, currency) => `${currency} ${value}`, formatLiters: (value) => value ? parseFloat(value).toFixed(2).replace('.', ',') : 'Sin registrar' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  };
  function entry() {
    const filename = path.resolve(root, 'components/vehicles/HistoryRoutes.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  }
  boundaries['@/hooks/useVehicleRequest'] = (() => {
    const filename = path.resolve(root, 'hooks/useVehicleRequest.ts');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  boundaries['@/components/ui/FAB'] = { FAB: 'FAB' };
  boundaries['@/components/ui/BaseBottomSheet'] = { BaseBottomSheet: 'BaseBottomSheet' };
  boundaries['./HistoryPagination'] = (() => {
    const filename = path.resolve(root, 'components/vehicles/HistoryPagination.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  const { HistoryRoute } = entry();
  const detailRoute = HistoryRoute({ kind: 'events', mode: 'detail' });
  let tree = detailRoute.type(detailRoute.props);
  effects.splice(0).forEach(effect => effect());
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  cursor = 0; effects.length = 0; tree = detailRoute.type(detailRoute.props);
  const expand = value => value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value;
  const flatten = value => {
    value = expand(value);
    return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
  };
  const renderedText = value => {
    value = expand(value);
    return Array.isArray(value) ? value.map(renderedText).join(' ') : value && typeof value === 'object' ? renderedText(value.children) : String(value ?? '');
  };
  const detailText = renderedText(tree);
  // Must NOT show "Pago:" for no-cost records
  assert.doesNotMatch(detailText, /Pago:/, 'First card must not show payment for no-cost records');
});

test('first card omits invalid currency and missing equivalent display', async () => {
  const states = [], effects = [];
  let cursor = 0;
  const invalidCurrencyEvent = { ...event, category: 'maintenance', financial: {
    status: 'linked', transaction_id: 42, account_amount: '100.00', account_currency: 'EUR',
    historical_ves: '4000.00', live_expense: { id: 42, amount: '100.00', currency: 'EUR', date: '2026-09-30', status: 'linked' }
  }};
  const requests = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useRef: initial => react.useState({ current: initial })[0],
  };
  const request = async config => {
    requests.push(config.url);
    if (config.url.endsWith('/3/')) return { data: invalidCurrencyEvent };
    return { data: { count: 1, next: null, previous: null, results: [invalidCurrencyEvent] } };
  };
  const services = { vehicleEvents: parent => createVehicleHistoryApi({ request }, 'https://offline.invalid/api', parent, 'events'), vehicleTargets() { assert.fail('Not a target test'); } };
  const boundaries = {
    react, 'react-native': { RefreshControl: 'RefreshControl', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { useLocalSearchParams: () => ({ id: '7', recordId: '3' }), useRouter: () => ({ push: () => {} }), useFocusEffect: effect => effects.push(effect) },
    '@/utils/vehicleProfiles': load('utils/vehicleProfiles.ts'), '@/utils/vehicleHistory': history,
    '@/services/vehicleService': services,
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } },
    '@/utils/vehicleFinance': { formatMoney: () => 'money', formatMoneyAmount: (value, currency) => `${currency} ${value}`, formatLiters: (value) => value ? parseFloat(value).toFixed(2).replace('.', ',') : 'Sin registrar' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  };
  function entry() {
    const filename = path.resolve(root, 'components/vehicles/HistoryRoutes.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  }
  boundaries['@/hooks/useVehicleRequest'] = (() => {
    const filename = path.resolve(root, 'hooks/useVehicleRequest.ts');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  boundaries['@/components/ui/FAB'] = { FAB: 'FAB' };
  boundaries['@/components/ui/BaseBottomSheet'] = { BaseBottomSheet: 'BaseBottomSheet' };
  boundaries['./HistoryPagination'] = (() => {
    const filename = path.resolve(root, 'components/vehicles/HistoryPagination.tsx');
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(name => boundaries[name], module, module.exports);
    return module.exports;
  })();
  const { HistoryRoute } = entry();
  const detailRoute = HistoryRoute({ kind: 'events', mode: 'detail' });
  let tree = detailRoute.type(detailRoute.props);
  effects.splice(0).forEach(effect => effect());
  for (let tick = 0; tick < 30; tick++) await Promise.resolve();
  cursor = 0; effects.length = 0; tree = detailRoute.type(detailRoute.props);
  const expand = value => value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value;
  const flatten = value => {
    value = expand(value);
    return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
  };
  const renderedText = value => {
    value = expand(value);
    return Array.isArray(value) ? value.map(renderedText).join(' ') : value && typeof value === 'object' ? renderedText(value.children) : String(value ?? '');
  };
  const detailText = renderedText(tree);
  // Must NOT show payment for invalid currency
  assert.doesNotMatch(detailText, /EUR/, 'First card must not show invalid currency EUR');
  assert.doesNotMatch(detailText, /Pago:/, 'First card must not show payment for invalid currency');
});
