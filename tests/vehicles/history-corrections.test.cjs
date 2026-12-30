/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const axios = require('axios');

const root = path.resolve(__dirname, '../..');
const accepted = { id: 1, vehicle: 7, category: 'maintenance', date: '2026-05-01', odometer_km: 100, description: 'Registro aceptado', notes: '', workshop: '' };
const replacement = { ...accepted, id: 2, description: 'Respuesta tardía' };
const page = (results = [accepted], count = results.length) => ({ count, next: null, previous: null, results });

function harness(initial = page()) {
  const slots = [], effects = [], cleanups = [], calls = [], pending = [];
  const plans = [initial];
  let cursor = 0;
  const storage = new Map();
  const response = (config, data) => ({ config, data, status: 200, statusText: 'OK', headers: {} });
  const deferred = (config, kind) => new Promise((resolve, reject) => {
    config.signal?.addEventListener('abort', () => reject(new axios.CanceledError('cancelled', config)), { once: true });
    pending.push({ kind, signal: config.signal, resolve: data => resolve(response(config, data)), reject });
  });
  const deferredFailure = (config, status) => new Promise((resolve, reject) => {
    pending.push({
      kind: 'history-error', signal: config.signal, resolve,
      reject: () => reject(Object.assign(new Error('planned late failure'), { config, response: { status, data: { detail: 'planned late failure' } } })),
    });
  });
  const adapter = async config => {
    calls.push({ url: config.url, signal: config.signal });
    if (config.url === '/finance/accounts/' || config.url === '/finance/categories/') return deferred(config, 'resource');
    if (!config.url.startsWith('/vehicles/7/events/')) throw new Error(`Unexpected request: ${config.url}`);
    const plan = plans.shift();
    if (plan === 'defer') return deferred(config, 'history');
    if (plan && plan.deferError) return deferredFailure(config, plan.deferError);
    if (plan && plan.network) throw Object.assign(new Error('planned network failure'), { config });
    if (plan && plan.error) {
      throw Object.assign(new Error('planned failure'), { config, response: { status: plan.error, data: { detail: 'planned failure' } } });
    }
    return response(config, plan || page());
  };
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initialValue => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initialValue === 'function' ? initialValue() : initialValue;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef: initialValue => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initialValue };
      return slots[index];
    },
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useEffect: effect => effects.push(effect),
  };
  const boundaries = {
    react,
    'react-native': { Alert: { alert() {} }, DeviceEventEmitter: { emit() {} }, RefreshControl: 'RefreshControl', TextInput: 'TextInput', TouchableOpacity: 'TouchableOpacity', View: 'View' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    axios: { __esModule: true, isCancel: axios.isCancel, default: { create: config => axios.create({ ...config, adapter }), post: () => { throw new Error('No refresh transport'); } } },
    'expo-secure-store': { getItemAsync: async key => key === 'accessToken' ? 'offline-access' : storage.get(key) || null, setItemAsync: async (key, value) => storage.set(key, value), deleteItemAsync: async key => storage.delete(key) },
    'expo-router': { router: { replace() {} }, useLocalSearchParams: () => ({ id: '7' }), useRouter: () => ({ push() {}, replace() {} }), useFocusEffect: effect => effects.push(effect) },
    '@/components/ui/Button': { Button: 'Button' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' }, '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/FAB': { FAB: 'FAB' },
    '@/components/ui/BaseBottomSheet': { BaseBottomSheet: 'BaseBottomSheet' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' }, '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' }, './HistoryForm': {}, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
    'expo-local-authentication': { authenticateAsync: async () => ({ success: true }), isEnrolledAsync: async () => true, hasHardwareAsync: async () => true },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
    '@/api/apiBaseUrl': { API_BASE_URL: 'https://offline.invalid/api' },
  };
  const cache = new Map();
  function load(relative) {
    const filename = path.resolve(root, relative);
    assert.ok(filename.startsWith(root + path.sep));
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, ...(filename.endsWith('.tsx') ? { jsx: ts.JsxEmit.React } : {}), esModuleInterop: true } }).outputText;
    try {
      vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { AbortController, URL, URLSearchParams, process: { env: { EXPO_PUBLIC_API_URL: 'https://offline.invalid/api' } }, console: { log() {}, error() {} } }, { filename })(name => {
        if (Object.hasOwn(boundaries, name)) return boundaries[name];
        const relativePath = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? path.relative(root, path.resolve(path.dirname(filename), name)) : null;
        assert.ok(relativePath, `Unexpected module: ${name}`);
        if (relativePath.endsWith('.ts') || relativePath.endsWith('.tsx')) return load(relativePath);
        const tsPath = path.resolve(root, `${relativePath}.ts`);
        return load(fs.existsSync(tsPath) ? `${relativePath}.ts` : `${relativePath}.tsx`);
      }, module, module.exports);
    } catch (cause) {
      cause.message = `${relative}: ${cause.message}`;
      throw cause;
    }
    return module.exports;
  }
  boundaries['@/utils/vehicleProfiles'] = load('utils/vehicleProfiles.ts');
  boundaries['@/utils/vehicleHistory'] = load('utils/vehicleHistory.ts');
  boundaries['@/utils/vehicleFinance'] = load('utils/vehicleFinance.ts');
  boundaries['@/services/vehicleService'] = load('services/vehicleService.ts');
  boundaries['@/services/financeService'] = load('services/financeService.ts');
  boundaries['@/hooks/useVehicleRequest'] = load('hooks/useVehicleRequest.ts');
  const HistoryRoute = load('components/vehicles/HistoryRoutes.tsx').HistoryRoute;
  const route = HistoryRoute({ kind: 'events', mode: 'list' });
  const render = () => { cursor = 0; effects.length = 0; return route.type(route.props); };
  const focus = () => effects.splice(0).forEach(effect => cleanups.push(effect()));
  const blur = () => cleanups.splice(0).forEach(cleanup => cleanup?.());
  const settle = async () => { for (let index = 0; index < 80; index++) await Promise.resolve(); };
  return { blur, calls, focus, pending, plans, render, settle };
}

function expand(value) { return value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value; }
function flatten(value) {
  value = expand(value);
  return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
}
function text(value) {
  value = expand(value);
  return Array.isArray(value) ? value.map(text).join(' ') : value && typeof value === 'object' ? text(value.children) : String(value ?? '');
}
const button = (tree, title) => flatten(tree).find(item => item.props.title === title || item.props.accessibilityLabel === title);
const feedback = tree => flatten(tree).find(item => item.type === 'VehicleFeedback' && typeof item.props.retry === 'function');
const rowText = tree => text(tree);

async function loaded(h) {
  h.render();
  h.focus();
  await h.settle();
  return h.render();
}

function openFilters(h, tree) {
  button(tree, 'Mostrar filtros').props.onPress();
  return h.render();
}

test('pending apply cancellation fences late history and resource responses while retaining accepted rows', async () => {
  const h = harness();
  let tree = await loaded(h);
  assert.match(rowText(tree), /Registro aceptado/);
  assert.equal(button(tree, 'Mostrar filtros').props.accessibilityState.expanded, false);
  tree = openFilters(h, tree);
  flatten(tree).find(item => item.type === 'TextInput').props.onChangeText('pending');
  tree = h.render();
  h.plans.push('defer');
  button(tree, 'Aplicar filtros').props.onPress();
  await h.settle();
  tree = h.render();
  assert.match(rowText(tree), /Registro aceptado/);
  button(tree, 'Cancelar').props.onPress();
  const pendingHistory = h.pending.find(item => item.kind === 'history');
  assert.equal(pendingHistory.signal.aborted, true);
  pendingHistory.resolve(page([replacement]));
  await h.settle();
  tree = h.render();
  assert.match(rowText(tree), /Registro aceptado/);
  assert.doesNotMatch(rowText(tree), /Respuesta tardía|Texto:\s+pending/);

  tree = openFilters(h, tree);
  button(tree, 'Cuenta: Todas').props.onPress();
  await h.settle();
  button(h.render(), 'Cancelar').props.onPress();
  const resourceRequests = h.pending.filter(item => item.kind === 'resource');
  assert.equal(resourceRequests.length, 2);
  assert.ok(resourceRequests.every(item => item.signal.aborted));
  resourceRequests.forEach((item, index) => item.resolve(index ? [] : [{ id: 4, name: 'Late account', currency_detail: { code: 'VES' } }]));
  await h.settle();
  tree = h.render();
  assert.equal(flatten(tree).find(item => item.type === 'SelectModal').props.isVisible, false);

  tree = openFilters(h, tree);
  button(tree, 'Cuenta: Todas').props.onPress();
  await h.settle();
  const secondResources = h.pending.filter(item => item.kind === 'resource' && !item.signal.aborted);
  assert.equal(secondResources.length, 2);
  button(h.render(), 'Aplicar filtros').props.onPress();
  assert.ok(secondResources.every(item => item.signal.aborted));
  secondResources.forEach(item => item.resolve([]));
  await h.settle();
  tree = h.render();
  assert.equal(flatten(tree).find(item => item.type === 'SelectModal').props.isVisible, false);
  h.blur();
});

test('failed draft keeps accepted page, cancel restores it, and inaccessible refresh hides it', async () => {
  const h = harness();
  let tree = await loaded(h);
  tree = openFilters(h, tree);
  flatten(tree).find(item => item.type === 'TextInput').props.onChangeText('stale');
  tree = h.render();
  h.plans.push({ error: 400 });
  button(tree, 'Aplicar filtros').props.onPress();
  await h.settle();
  tree = h.render();
  assert.match(rowText(tree), /Registro aceptado/);
  assert.ok(button(tree, 'Cancelar'));
  button(tree, 'Cancelar').props.onPress();
  tree = h.render();
  assert.match(rowText(tree), /Registro aceptado/);
  assert.doesNotMatch(rowText(tree), /Texto:\s+stale/);

  h.plans.push({ error: 403 });
  tree.props.refreshControl.props.onRefresh();
  await h.settle();
  tree = h.render();
  assert.doesNotMatch(rowText(tree), /Registro aceptado/);
  h.blur();

  const empty = harness({ error: 500 });
  tree = empty.render();
  empty.focus();
  await empty.settle();
  tree = empty.render();
  assert.doesNotMatch(rowText(tree), /Aún no hay registros|No hay registros que coincidan/);
  assert.ok(flatten(tree).some(item => item.type === 'VehicleFeedback' && item.props.error));
  empty.blur();
});

for (const status of [403, 404]) {
  test(`${status} invalidates accepted rows across retry cancellation until a fresh authorized result`, async () => {
    const h = harness();
    let tree = await loaded(h);
    tree = openFilters(h, tree);
    flatten(tree).find(item => item.type === 'TextInput').props.onChangeText('revoked');
    h.plans.push({ error: status });
    button(h.render(), 'Aplicar filtros').props.onPress();
    await h.settle();
    tree = h.render();
    assert.doesNotMatch(rowText(tree), /Registro aceptado/);

    h.plans.push('defer');
    feedback(tree).props.retry();
    await h.settle();
    tree = h.render();
    assert.doesNotMatch(rowText(tree), /Registro aceptado/);
    button(tree, 'Cancelar').props.onPress();
    assert.equal(h.pending.find(item => item.kind === 'history').signal.aborted, true);
    tree = h.render();
    assert.doesNotMatch(rowText(tree), /Registro aceptado/);

    h.plans.push('defer');
    tree.props.refreshControl.props.onRefresh();
    await h.settle();
    tree = h.render();
    assert.doesNotMatch(rowText(tree), /Registro aceptado|Respuesta tardía/);
    const fresh = h.pending.filter(item => item.kind === 'history' && !item.signal.aborted).at(-1);
    fresh.resolve(page([replacement]));
    await h.settle();
    tree = h.render();
    assert.doesNotMatch(rowText(tree), /Registro aceptado/);
    assert.match(rowText(tree), /Respuesta tardía/);
    h.blur();
  });
}

for (const [name, failure] of [['400', { error: 400 }], ['network', { network: true }]]) {
  test(`${name} failure retains the accepted history page`, async () => {
    const h = harness();
    let tree = await loaded(h);
    tree = openFilters(h, tree);
    flatten(tree).find(item => item.type === 'TextInput').props.onChangeText('recoverable');
    h.plans.push(failure);
    button(h.render(), 'Aplicar filtros').props.onPress();
    await h.settle();
    tree = h.render();
    assert.match(rowText(tree), /Registro aceptado/);
    assert.ok(button(tree, 'Cancelar'));
    h.blur();
  });
}

test('cancelled obsolete 403 cannot erase a newer accepted result', async () => {
  const h = harness();
  let tree = await loaded(h);
  tree = openFilters(h, tree);
  h.plans.push({ deferError: 403 });
  button(tree, 'Aplicar filtros').props.onPress();
  await h.settle();
  const obsolete = h.pending.find(item => item.kind === 'history-error');
  button(h.render(), 'Cancelar').props.onPress();
  assert.equal(obsolete.signal.aborted, true);

  h.plans.push(page([replacement]));
  tree = h.render();
  tree.props.refreshControl.props.onRefresh();
  await h.settle();
  tree = h.render();
  assert.match(rowText(tree), /Respuesta tardía/);
  assert.doesNotMatch(rowText(tree), /Registro aceptado/);

  obsolete.reject();
  await h.settle();
  tree = h.render();
  assert.match(rowText(tree), /Respuesta tardía/);
  assert.doesNotMatch(rowText(tree), /Registro aceptado/);
  h.blur();
});

test('link-only filters are active and clearable with distinct empty messaging', async () => {
  for (const link of ['linked', 'unlinked']) {
    const h = harness();
    let tree = await loaded(h);
    tree = openFilters(h, tree);
    button(tree, 'Gasto: Todos').props.onPress();
    tree = h.render();
    const modal = flatten(tree).find(item => item.type === 'SelectModal');
    modal.props.onSelect({ id: link });
    tree = h.render();
    h.plans.push(page([]));
    button(tree, 'Aplicar filtros').props.onPress();
    await h.settle();
    tree = h.render();
    assert.match(rowText(tree), link === 'linked' ? /Filtros activos:\s+Con gasto vinculado/ : /Filtros activos:\s+Sin gasto vinculado/);
    assert.ok(button(tree, 'Limpiar filtros'));
    assert.match(rowText(tree), /No hay registros que coincidan con los filtros/);
    h.blur();
  }
});

test('visible primary history filters expose selected chips and truthful pending refresh feedback', async () => {
  const h = harness();
  let tree = await loaded(h);
  assert.equal(button(tree, 'Agregar registro'), undefined);
  assert.equal(tree.props.action.type, 'FAB');
  assert.ok(button(tree, 'Mostrar filtros'));
  assert.equal(flatten(tree).some(item => item.type === 'TextInput'), true);
  tree = openFilters(h, tree);
  const allType = flatten(tree).find(item => item.props.accessibilityLabel === 'Tipo: Todos');
  const maintenance = flatten(tree).find(item => item.props.accessibilityLabel === 'Tipo: Mantenimiento');
  const size20 = flatten(tree).find(item => item.props.accessibilityLabel === '20 registros por página');
  assert.equal(allType.props.accessibilityState.checked, true);
  assert.equal(maintenance.props.accessibilityState.checked, false);
  assert.equal(size20.props.accessibilityState.selected, true);
  maintenance.props.onPress();
  tree = h.render();
  assert.equal(flatten(tree).find(item => item.props.accessibilityLabel === 'Tipo: Mantenimiento').props.accessibilityState.checked, true);
  button(tree, 'Cancelar').props.onPress();
  tree = h.render();
  h.plans.push('defer');
  tree.props.refreshControl.props.onRefresh();
  await h.settle();
  tree = h.render();
  assert.equal(tree.props.refreshControl.props.refreshing, true);
  assert.match(rowText(tree), /Registro aceptado/);
  h.blur();
});
