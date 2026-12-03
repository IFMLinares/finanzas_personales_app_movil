/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const axios = require('axios');

const root = path.resolve(__dirname, '../..');
const profile = { id: 7, user: 2, brand: 'Bera', model: 'BR200', nickname: 'Trabajo', purchase_date: '2024-01-02', current_odometer_km: 1200 };
const events = [
  { id: 15, vehicle: 7, category: 'maintenance', date: '2026-10-05', odometer_km: 1200, description: 'Cambio de aceite', notes: '', workshop: '' },
  { id: 14, vehicle: 7, category: 'fuel', date: '2026-10-04', odometer_km: 1180, description: 'Tanque completo', notes: '', workshop: '', liters: '20.5', full_tank: true,
    financial: { status: 'linked', transaction_id: 91, live_expense: { id: 91, amount: '1234.50', currency: 'USD', date: '2026-10-04', status: 'active' } } },
  { id: 13, vehicle: 7, category: 'cleaning', date: '2026-10-03', odometer_km: null, description: '', notes: '', workshop: '', financial: { status: 'expense_deleted', transaction_id: null, live_expense: null } },
  { id: 12, vehicle: 7, category: 'purchase', date: '2026-10-02', odometer_km: null, description: 'Repuesto', notes: '', workshop: '', financial: { status: 'unlinked', transaction_id: null, live_expense: null } },
  { id: 11, vehicle: 7, category: 'mechanic_visit', date: '2026-10-01', odometer_km: 1100, description: 'Diagnóstico', notes: '', workshop: '', financial: { status: 'incompatible_expense', transaction_id: 80, live_expense: { id: 80, amount: '999.00', currency: 'VES', date: '2026-10-01', status: 'active' } } },
];

function createHarness({ eventPage, deferEvents = false, profileFailure } = {}) {
  const slots = [], effects = [], cleanups = [], pushes = [], replacements = [], alerts = [], calls = [];
  const pendingEvents = [];
  const storage = new Map();
  const backend = {
    profile: { ...profile },
    records: [...(eventPage?.results || events)],
    nextId: 100,
    pageNext: eventPage ? eventPage.next : '/vehicles/7/events/?page=2',
  };
  let cursor = 0;
  let params = { id: '7' };
  const parseBody = data => typeof data === 'string' ? JSON.parse(data) : data;
  const response = (config, data, status = 200) => ({ config, data, status, statusText: 'OK', headers: {} });
  const adapter = async config => {
    const method = config.method.toUpperCase();
    const data = parseBody(config.data);
    calls.push({ method, url: config.url, data, signal: config.signal, authorization: config.headers?.Authorization });
    const profileMatch = config.url.match(/^\/vehicles\/(\d+)\/$/);
    const detailMatch = config.url.match(/^\/vehicles\/(\d+)\/events\/(\d+)\/$/);
    const listMatch = config.url.match(/^\/vehicles\/(\d+)\/events\/$/);
    if (method === 'GET' && profileMatch) {
      if (profileFailure) throw Object.assign(new Error('Profile unavailable'), { config, response: { status: profileFailure.response?.status || 404 } });
      return response(config, { ...backend.profile, id: Number(profileMatch[1]) });
    }
    if (method === 'DELETE' && profileMatch) return response(config, null, 204);
    if (method === 'GET' && listMatch) {
      const parent = Number(listMatch[1]);
      const page = { count: eventPage?.count ?? backend.records.length, next: backend.pageNext, previous: null, results: backend.records.map(item => ({ ...item })) };
      if (!deferEvents) return response(config, page);
      return new Promise((resolve, reject) => {
        config.signal?.addEventListener('abort', () => reject(new axios.CanceledError('Intentional cancellation', config)), { once: true });
        pendingEvents.push({ parent, signal: config.signal, resolve: value => resolve(response(config, value)), reject });
      });
    }
    if (method === 'POST' && listMatch) {
      const created = { id: backend.nextId++, vehicle: Number(listMatch[1]), ...data };
      if (created.financial?.mode === 'no_cost') delete created.financial;
      backend.records.unshift(created);
      return response(config, created, 201);
    }
    if (detailMatch) {
      const parent = Number(detailMatch[1]);
      const id = Number(detailMatch[2]);
      const index = backend.records.findIndex(item => item.id === id && item.vehicle === parent);
      if (index < 0) throw Object.assign(new Error('Not found'), { config, response: { status: 404 } });
      if (method === 'GET') return response(config, { ...backend.records[index] });
      if (method === 'PATCH') {
        backend.records[index] = { ...backend.records[index], ...data };
        return response(config, { ...backend.records[index] });
      }
      if (method === 'DELETE') {
        backend.records.splice(index, 1);
        return response(config, null, 204);
      }
    }
    throw new Error(`Unexpected fake-adapter request: ${method} ${config.url}`);
  };
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef: initial => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useCallback: callback => callback,
    useEffect: effect => effects.push({ kind: 'passive', effect }),
    useMemo: factory => factory(),
  };
  const cache = new Map();
  const boundaries = {
    react,
    'react-native': {
      Alert: { alert: (...args) => alerts.push(args) },
      ActivityIndicator: 'ActivityIndicator',
      DeviceEventEmitter: { emit() {} },
      KeyboardAvoidingView: 'KeyboardAvoidingView',
      Platform: { OS: 'android' },
      RefreshControl: 'RefreshControl',
      TouchableOpacity: 'TouchableOpacity',
      View: 'View',
    },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    axios: { __esModule: true, isCancel: axios.isCancel, default: {
      create: config => axios.create({ ...config, adapter }),
      post: () => { throw new Error('Refresh transport is forbidden in this harness'); },
    } },
    'expo-secure-store': {
      getItemAsync: async key => key === 'accessToken' ? 'offline-access' : storage.get(key) || null,
      setItemAsync: async (key, value) => storage.set(key, value),
      deleteItemAsync: async key => storage.delete(key),
    },
    'expo-modules-core': { uuid: { v4: () => 'offline-operation-key' } },
    'expo-router': {
      router: { replace: route => replacements.push(route) },
      useLocalSearchParams: () => params,
      useRouter: () => ({ canGoBack: () => true, back: () => pushes.push('BACK'), push: route => pushes.push(route), replace: route => replacements.push(route) }),
      useFocusEffect: effect => effects.push({ kind: 'focus', effect }),
    },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 2 } }) },
    '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
    '@/components/ui/Button': { Button: 'Button' },
    '@/components/ui/FAB': { FAB: 'FAB' },
    '@/components/ui/BaseBottomSheet': { BaseBottomSheet: 'BaseBottomSheet' },
    '@/components/ui/Input': { Input: 'Input' },
    '@/components/ui/DatePickerBottomSheet': { DatePickerBottomSheet: 'DatePickerBottomSheet' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' },
    '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/financeService': { financeService: { getAccounts: async () => [], getCategories: async () => [] } },
    '@/components/vehicles/VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' },
    './FinancialFields': { FinancialFields: 'FinancialFields' },
    './PendingFinancial': { PendingFinancial: 'PendingFinancial' },
    './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  };
  function load(relative) {
    const filename = path.resolve(root, relative);
    assert.ok(filename.startsWith(root + path.sep));
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} };
    cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
        ...(filename.endsWith('.tsx') ? { jsx: ts.JsxEmit.React } : {}), esModuleInterop: true },
    }).outputText;
    try {
      vm.runInNewContext(`(function(require,module,exports){${source}\n})`, {
        AbortController, URL,
        process: { env: { EXPO_PUBLIC_API_URL: 'https://offline.invalid/api' } },
        console: { log() {}, error() {} },
      }, { filename })(name => {
        if (Object.hasOwn(boundaries, name)) return boundaries[name];
        const relativePath = name.startsWith('@/') ? name.slice(2) : name.startsWith('.') ? path.relative(root, path.resolve(path.dirname(filename), name)) : null;
        assert.ok(relativePath, `Unexpected module: ${name}`);
        if (relativePath.endsWith('.ts') || relativePath.endsWith('.tsx')) return load(relativePath);
        return load(fs.existsSync(path.resolve(root, `${relativePath}.ts`)) ? `${relativePath}.ts` : `${relativePath}.tsx`);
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
  boundaries['@/hooks/useVehicleRequest'] = load('hooks/useVehicleRequest.ts');
  const Route = load('app/vehicles/[id]/index.tsx').default;
  const materialize = value => {
    if (Array.isArray(value)) return value.map(materialize);
    if (!value || typeof value !== 'object') return value;
    if (typeof value.type === 'function') return materialize(value.type(value.props));
    return { ...value, children: materialize(value.children) };
  };
  const render = () => {
    cursor = 0;
    effects.length = 0;
    const route = Route();
    return materialize(typeof route.type === 'function' ? route.type(route.props) : route);
  };
  const renderComponent = (component, props) => {
    cursor = 0;
    effects.length = 0;
    return materialize(component(props));
  };
  const focus = (tree, skip = 0) => {
    for (const entry of effects.splice(skip)) cleanups.push(entry.effect());
    effects.length = 0;
    return tree;
  };
  const runEffects = kind => {
    for (const entry of effects.filter(item => item.kind === kind)) cleanups.push(entry.effect());
    effects.length = 0;
  };
  const blur = () => cleanups.splice(0).forEach(cleanup => cleanup?.());
  const settle = async () => { for (let tick = 0; tick < 100; tick++) await Promise.resolve(); };
  const remount = () => { blur(); slots.length = 0; effects.length = 0; cursor = 0; };
  return { alerts, backend, blur, calls, effectCount: () => effects.length, focus, load, pendingEvents, pushes, remount, render, renderComponent, replacements, runEffects, settle,
    setParams: value => { params = value; slots.length = 0; }, slots };
}

function expand(value) {
  return value && typeof value === 'object' && typeof value.type === 'function' ? value.type(value.props) : value;
}
function flatten(value) {
  value = expand(value);
  return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.children)] : [];
}
function renderedText(value) {
  value = expand(value);
  return Array.isArray(value) ? value.map(renderedText).join(' ') : value && typeof value === 'object' ? renderedText(value.children) : String(value ?? '');
}
async function loaded(h) {
  let tree = h.render();
  const mountedEffects = h.effectCount();
  h.focus(tree);
  await h.settle();
  tree = h.render();
  h.focus(tree, mountedEffects);
  await h.settle();
  return h.render();
}

test('actual profile preserves the approved card and renders five compact actions with exact routes', async () => {
  const h = createHarness();
  const tree = await loaded(h);
  const text = renderedText(tree);
  assert.match(text, /Bera\s+BR200/);
  assert.match(text, /Alias:\s+Trabajo/);
  assert.match(text, /Fecha de compra:\s+2024-01-02/);
  assert.match(text, /Kilometraje actual:\s+1200\s+km/);
  const actions = flatten(tree).filter(item => item.type === 'TouchableOpacity' && ['Editar', 'Actualizar km', 'Historial', 'Resumen de gastos', 'Próximos mantenimientos'].includes(item.props.accessibilityLabel));
  assert.equal(actions.length, 5);
  const expected = ['/vehicles/[id]/edit', '/vehicles/[id]/odometer', '/vehicles/[id]/history', '/vehicles/[id]/summary', '/vehicles/[id]/targets'];
  actions.forEach(action => action.props.onPress());
  assert.deepEqual(h.pushes.slice(0, 5).map(route => [route.pathname, route.params.id]), expected.map(pathname => [pathname, 7]));
  assert.equal(flatten(tree).filter(item => item.type === 'Button' && ['Editar perfil', 'Actualizar kilometraje', 'Historial', 'Resumen de gastos', 'Próximos mantenimientos'].includes(item.props.title)).length, 0);
  assert.equal(h.calls.filter(call => call.method === 'DELETE').length, 0);
  h.blur();
});

test('recent activity keeps backend order, bounds the preview, and distinguishes live money from non-live states', async () => {
  const h = createHarness();
  const tree = await loaded(h);
  const text = renderedText(tree);
  assert.match(text, /Actividad reciente/i);
  assert.ok(text.indexOf('Cambio de aceite') < text.indexOf('Tanque completo'));
  assert.match(text, /Sin gasto/);
  assert.match(text, /USD 1\.234,50/);
  assert.match(text, /Gasto eliminado/);
  assert.match(text, /Gasto desvinculado/);
  assert.doesNotMatch(text, /Diagnóstico|VES 999,00|(?:^|\s)[+-]\s*(?:USD|Bs|VES)?\s*0(?:[,.]0+)?(?:\s|$)/);
  const rows = flatten(tree).filter(item => item.type === 'TouchableOpacity' && item.props.accessibilityLabel?.startsWith('Ver registro'));
  assert.equal(rows.length, 4);
  rows[1].props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(h.pushes.at(-1))), { pathname: '/vehicles/[id]/history/[recordId]', params: { id: 7, recordId: 14 } });
  h.blur();

  const incompatible = createHarness({ eventPage: { count: 1, next: null, previous: null, results: [events[4]] } });
  const incompatibleText = renderedText(await loaded(incompatible));
  assert.match(incompatibleText, /Gasto incompatible/);
  assert.doesNotMatch(incompatibleText, /VES 999,00/);
  incompatible.blur();
});

test('recent heading exposes complete history and add-record navigation without loading more pages', async () => {
  const h = createHarness();
  const tree = await loaded(h);
  const controls = flatten(tree).filter(item => item.type === 'TouchableOpacity');
  controls.find(item => item.props.accessibilityLabel === 'Ver historial completo').props.onPress();
  controls.find(item => item.props.accessibilityLabel === 'Agregar registro').props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(h.pushes.slice(-2))), [
    { pathname: '/vehicles/[id]/history', params: { id: 7 } },
    { pathname: '/vehicles/[id]/history/create', params: { id: 7 } },
  ]);
  const eventReads = h.calls.filter(call => call.method === 'GET' && call.url === '/vehicles/7/events/');
  assert.equal(eventReads.length, 1);
  assert.equal(h.calls.some(call => call.url.includes('page=2')), false);
  assert.equal(eventReads[0].authorization, 'Bearer offline-access');
  h.blur();
});

test('recent loading, empty and error states do not erase the valid profile card and retry is scoped', async () => {
  const empty = createHarness({ eventPage: { count: 0, next: null, previous: null, results: [] } });
  let tree = await loaded(empty);
  assert.match(renderedText(tree), /Bera\s+BR200[\s\S]*Aún no hay registros recientes/);
  empty.blur();

  const delayed = createHarness({ deferEvents: true });
  let initial = delayed.render();
  const mountedEffects = delayed.effectCount();
  delayed.focus(initial);
  await delayed.settle();
  tree = delayed.render();
  delayed.focus(tree, mountedEffects);
  await delayed.settle();
  tree = delayed.render();
  assert.match(renderedText(tree), /Bera\s+BR200/);
  assert.doesNotMatch(renderedText(tree), /Aún no hay registros recientes/);
  const request = delayed.pendingEvents[0];
  request.reject(new Error('offline'));
  await delayed.settle();
  tree = delayed.render();
  assert.match(renderedText(tree), /Bera\s+BR200/);
  const retry = flatten(tree).find(item => item.type === 'Button' && item.props.title === 'Reintentar actividad');
  assert.ok(retry);
  retry.props.onPress();
  await delayed.settle();
  assert.equal(delayed.calls.filter(call => call.method === 'GET' && call.url === '/vehicles/7/events/').length, 2);
  delayed.blur();
});

test('invalid or unavailable profiles never request recent events', async () => {
  const invalid = createHarness();
  invalid.setParams({ id: '../7' });
  const invalidTree = invalid.render();
  assert.match(flatten(invalidTree).find(item => item.type === 'VehicleFeedback').props.error, /identificador del vehículo no es válido/i);
  assert.equal(invalid.calls.length, 0);

  const unavailable = createHarness({ profileFailure: { response: { status: 404 } } });
  unavailable.focus(unavailable.render());
  await unavailable.settle();
  const unavailableTree = unavailable.render();
  assert.match(flatten(unavailableTree).find(item => item.type === 'VehicleFeedback' && item.props.error).props.error, /vehículo no existe|no se encontró/i);
  assert.equal(unavailable.calls.filter(call => call.url?.includes('/events/')).length, 0);
  unavailable.blur();
});

test('focus reloads recent events while blur and vehicle remount fence late responses', async () => {
  const h = createHarness({ deferEvents: true });
  let tree = h.render();
  let mountedEffects = h.effectCount();
  h.focus(tree);
  await h.settle();
  tree = h.render();
  h.focus(tree, mountedEffects);
  await h.settle();
  const first = h.pendingEvents[0];
  h.blur();
  assert.equal(first.signal.aborted, true);

  tree = h.render();
  h.runEffects('focus');
  await h.settle();
  tree = h.render();
  h.runEffects('passive');
  await h.settle();
  const reloaded = h.pendingEvents[1];
  assert.equal(reloaded.parent, 7);
  h.blur();
  assert.equal(reloaded.signal.aborted, true);

  h.setParams({ id: '8' });
  tree = h.render();
  mountedEffects = h.effectCount();
  h.focus(tree);
  await h.settle();
  tree = h.render();
  h.focus(tree, mountedEffects);
  await h.settle();
  const second = h.pendingEvents[2];
  assert.equal(second.parent, 8);
  first.resolve({ count: 1, next: null, previous: null, results: [events[0]] });
  second.resolve({ count: 1, next: null, previous: null, results: [events[0]] });
  await h.settle();
  tree = h.render();
  assert.doesNotMatch(renderedText(tree), /Cambio de aceite/);
  assert.match(renderedText(tree), /respuesta no corresponde/i);
  h.blur();
});

test('profile deletion remains a guarded secondary action and only dispatches after confirmation', async () => {
  const h = createHarness();
  const tree = await loaded(h);
  const deletion = flatten(tree).find(item => item.type === 'TouchableOpacity' && item.props.accessibilityLabel === 'Eliminar perfil');
  assert.ok(deletion);
  assert.equal(h.calls.filter(call => call.method === 'DELETE').length, 0);
  deletion.props.onPress();
  assert.match(h.alerts[0][1], /historial ni metas de mantenimiento/);
  assert.equal(h.calls.filter(call => call.method === 'DELETE').length, 0);
  h.alerts[0][2].find(action => action.text === 'Eliminar').onPress();
  await h.settle();
  assert.equal(h.calls.filter(call => call.method === 'DELETE').length, 1);
  assert.deepEqual(h.replacements, ['/vehicles']);
  h.blur();
});

test('actual create, edit and delete flows refresh the profile preview through authenticated services', async () => {
  const h = createHarness({ eventPage: { count: 0, next: null, previous: null, results: [] } });
  const Form = h.load('components/vehicles/HistoryForm.tsx').HistoryForm;
  const formProps = { parent: 7, kind: 'events' };

  let tree = h.renderComponent(Form, formProps);
  h.focus(tree);
  await h.settle();
  tree = h.renderComponent(Form, formProps);
  flatten(tree).find(item => item.type === 'TouchableOpacity' && item.props.accessibilityLabel === 'Fecha').props.onPress();
  tree = h.renderComponent(Form, formProps);
  flatten(tree).find(item => item.type === 'DatePickerBottomSheet').props.onSelectDate(new Date(2026, 9, 6, 12));
  tree = h.renderComponent(Form, formProps);
  flatten(tree).find(item => item.props?.title === 'Agregar detalles opcionales').props.onPress();
  tree = h.renderComponent(Form, formProps);
  flatten(tree).find(item => item.props?.label === 'Descripción (opcional)').props.onChangeText('Registro creado desde formulario');
  tree = h.renderComponent(Form, formProps);
  flatten(tree).find(item => item.props?.title === 'Siguiente').props.onPress();
  tree = h.renderComponent(Form, formProps);
  flatten(tree).find(item => item.props?.title === 'Guardar').props.onPress();
  await h.settle();

  const created = h.backend.records[0];
  const createCall = h.calls.find(call => call.method === 'POST' && call.url === '/vehicles/7/events/');
  assert.ok(createCall);
  assert.equal(createCall.data.financial.mode, 'no_cost');
  assert.equal(createCall.authorization, 'Bearer offline-access');
  assert.equal(created.description, 'Registro creado desde formulario');

  h.remount();
  tree = await loaded(h);
  assert.match(renderedText(tree), /Registro creado desde formulario/);

  h.remount();
  const editProps = { parent: 7, kind: 'events', previous: created };
  tree = h.renderComponent(Form, editProps);
  h.focus(tree);
  await h.settle();
  tree = h.renderComponent(Form, editProps);
  flatten(tree).find(item => item.props?.label === 'Descripción (opcional)').props.onChangeText('Registro editado desde formulario');
  tree = h.renderComponent(Form, editProps);
  flatten(tree).find(item => item.props?.title === 'Guardar').props.onPress();
  await h.settle();
  const patchCall = h.calls.find(call => call.method === 'PATCH' && call.url === `/vehicles/7/events/${created.id}/`);
  assert.deepEqual(patchCall.data, { description: 'Registro editado desde formulario' });

  h.remount();
  tree = await loaded(h);
  assert.match(renderedText(tree), /Registro editado desde formulario/);
  assert.doesNotMatch(renderedText(tree), /Registro creado desde formulario/);

  h.remount();
  h.setParams({ id: '7', recordId: String(created.id) });
  const HistoryRoute = h.load('components/vehicles/HistoryRoutes.tsx').HistoryRoute;
  const detail = HistoryRoute({ kind: 'events', mode: 'detail' });
  tree = h.renderComponent(detail.type, detail.props);
  h.focus(tree);
  await h.settle();
  tree = h.renderComponent(detail.type, detail.props);
  flatten(tree).find(item => item.props?.title === 'Eliminar').props.onPress();
  const confirmation = h.alerts.at(-1);
  confirmation[2].find(action => action.text === 'Eliminar').onPress();
  await h.settle();
  assert.ok(h.calls.some(call => call.method === 'DELETE' && call.url === `/vehicles/7/events/${created.id}/`));

  h.remount();
  h.setParams({ id: '7' });
  tree = await loaded(h);
  assert.doesNotMatch(renderedText(tree), /Registro editado desde formulario/);
  assert.equal(h.backend.records.some(item => item.id === created.id), false);
});
