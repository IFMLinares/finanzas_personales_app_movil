/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const axios = require('axios');
const root = path.resolve(__dirname, '../..');
const resources = {
  accounts: [{ id: 1, name: 'Cash', currency_detail: { code: 'USD' } }],
  categories: [{ id: 3, name: 'Repairs', type: 'EX' }],
};
const expense = id => ({ id, type: 'EX', amount: '2.5000', account: 1, category: 3, date: '2026-10-01', title: `Expense ${id}` });
const page = (results = [], next = null) => ({ count: 60, results, next, previous: null });
const elements = tree => Array.isArray(tree) ? tree.flatMap(elements) : tree && typeof tree === 'object' ? [tree, ...elements(tree.children)] : [];
const text = tree => Array.isArray(tree) ? tree.map(text).join(' ') : tree && typeof tree === 'object' ? text(tree.children) : String(tree ?? '');
function harness(overrides = {}, globals = {}) {
  const calls = [], pending = [], plans = [], ratePlans = [], instances = new Map(), cache = new Map(), storage = new Map();
  let current, cursor, dirty = true, tree, component, props, user = 4, sequence = 0, focused = true;
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const slot = initial => { const index = cursor++; if (!(index in current.slots)) current.slots[index] = initial(); return [current, index]; };
  const react = {
    Fragment: 'Fragment',
    createElement: (type, properties, ...children) => ({ type, props: properties || {}, children }),
    useState: initial => {
      const [instance, index] = slot(() => typeof initial === 'function' ? initial() : initial);
      instance.setters ||= {};
      instance.setters[index] ||= value => {
        const next = typeof value === 'function' ? value(instance.slots[index]) : value;
        if (!Object.is(next, instance.slots[index])) { instance.slots[index] = next; dirty = true; }
      };
      return [instance.slots[index], instance.setters[index]];
    },
    useRef: initial => { const [instance, index] = slot(() => ({ current: initial })); return instance.slots[index]; },
    useMemo: (factory, deps) => {
      const [instance, index] = slot(() => ({}));
      if (!same(instance.slots[index].deps, deps)) instance.slots[index] = { deps, value: factory() };
      return instance.slots[index].value;
    },
    useCallback: (callback, deps) => react.useMemo(() => callback, deps),
    useEffect: (effect, deps) => {
      const [instance, index] = slot(() => ({}));
      const previous = instance.slots[index];
      if (!same(previous.deps, deps)) instance.effects.push(() => {
        previous.cleanup?.(); instance.slots[index] = { deps, cleanup: effect() };
      });
    },
  };
  const response = (config, data) => ({ config, data, status: 200, statusText: 'OK', headers: {} });
  let adapter = async config => {
    calls.push(config);
    assert.equal(config.headers.Authorization, 'Bearer offline-access');
    if (config.url === '/finance/accounts/') return response(config, resources.accounts);
    if (config.url === '/finance/categories/') return response(config, resources.categories);
    if (config.url === '/finance/exchange-rates/official-usd/') {
      const plan = ratePlans.shift() || 'error';
      if (plan === 'hold') return new Promise((resolve, reject) => pending.push({ signal: config.signal, config, resolve: data => resolve(response(config, data)), reject }));
      if (plan === 'error') throw Object.assign(new Error('Rate failure'), { config, response: { status: 503, data: { detail: 'No se pudo obtener la tasa oficial del BCV. Intente nuevamente.' } } });
      return response(config, plan);
    }
    if (config.method === 'post') return response(config, { id: 12, vehicle: 7 });
    assert.ok(config.url.startsWith('/transactions/'), `Unexpected transport: ${config.url}`);
    const plan = plans.shift() || page();
    if (plan === 'hold') return new Promise((resolve, reject) => pending.push({ signal: config.signal, config, resolve: data => resolve(response(config, data)), reject }));
    if (plan === 'error') throw Object.assign(new Error('Offline page failure'), { config });
    return response(config, plan);
  };
  const boundaries = {
    react,
    axios: { __esModule: true, isCancel: axios.isCancel, default: { create: config => axios.create({ ...config, adapter: config => adapter(config) }), post: () => assert.fail('Unexpected auth refresh') } },
    'react-native': Object.fromEntries(['View', 'ScrollView', 'FlatList', 'Modal', 'TouchableOpacity', 'TextInput', 'ActivityIndicator', 'KeyboardAvoidingView'].map(name => [name, name])),
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': { router: { replace() {} }, useRouter: () => ({ canGoBack: () => true, back() {} }), useFocusEffect: effect => react.useEffect(() => focused ? effect() : undefined, [effect, focused]) },
    '@/contexts/AuthContext': { useAuth: () => ({ user: user ? { id: user } : null }) },
    'expo-secure-store': { getItemAsync: async key => key === 'accessToken' ? 'offline-access' : storage.get(key) || null, setItemAsync: async (key, value) => storage.set(key, value), deleteItemAsync: async key => storage.delete(key) },
    'expo-modules-core': { uuid: { v4: () => `offline-key-${++sequence}` } },
    './BaseBottomSheet': { BaseBottomSheet: 'BaseBottomSheet' },
    './VehicleScreen': { VehicleFeedback: 'VehicleFeedback' },
  };
  Object.assign(boundaries['react-native'], { Platform: { OS: 'android' }, Alert: { alert() {} }, DeviceEventEmitter: { emit() {} } });
  for (const name of ['Input', 'Typography', 'Button', 'DatePickerBottomSheet', 'DateFilterBottomSheet', 'GlassCard', 'BaseBottomSheet']) boundaries[`@/components/ui/${name}`] = { [name]: name };
  boundaries['./Typography'] = { Typography: 'Typography' };
  Object.assign(boundaries, typeof overrides === 'function' ? overrides({ react }) : overrides);
  function load(relative) {
    const filename = path.resolve(root, relative);
    assert.ok(filename.startsWith(root + path.sep));
    if (cache.has(filename)) return cache.get(filename).exports;
    const module = { exports: {} }; cache.set(filename, module);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { URL, URLSearchParams, AbortController, console: { log() {}, error() {} }, process: { env: { EXPO_PUBLIC_API_URL: 'https://offline.invalid/api' } }, ...globals }, { filename })(name => {
      if (Object.hasOwn(boundaries, name)) return boundaries[name];
      assert.ok(name.startsWith('.') || name.startsWith('@/'), `Denied boundary: ${name}`);
      const base = name.startsWith('@/') ? path.resolve(root, name.slice(2)) : path.resolve(path.dirname(filename), name);
      return load(path.relative(root, ['.ts', '.tsx'].map(ext => base + ext).find(file => fs.existsSync(file))));
    }, module, module.exports);
    return module.exports;
  }
  const cleanup = instance => instance.slots.forEach(value => value?.cleanup?.());
  function expand(value, key, visited) {
    if (Array.isArray(value)) return value.map((child, index) => expand(child, `${key}/${child?.props?.key ?? index}`, visited));
    if (!value || typeof value !== 'object') return value;
    if (typeof value.type === 'function') {
      key += `:${value.type.name}`; visited.add(key);
      if (!instances.has(key)) instances.set(key, { slots: [], effects: [] });
      current = instances.get(key); cursor = 0;
      return expand(value.type({ ...value.props, children: value.children }), `${key}/result`, visited);
    }
    const children = value.type === 'FlatList'
      ? [value.props.data.map((item, index) => value.props.renderItem({ item, index })), value.props.ListFooterComponent, value.props.ListEmptyComponent]
      : value.children;
    return { ...value, children: expand(children, key, visited) };
  }
  function render() {
    let rounds = 0;
    do {
      assert.ok(rounds++ < 30, 'Render must converge'); dirty = false;
      const visited = new Set(); tree = expand(react.createElement(component, props), 'root', visited);
      for (const [key, instance] of instances) if (!visited.has(key)) { cleanup(instance); instances.delete(key); }
      for (const instance of instances.values()) instance.effects.splice(0).forEach(effect => effect());
    } while (dirty);
    return tree;
  }
  return {
    load, calls, plans, ratePlans, pending, pendingRate: () => pending.find(p => p.config.url === '/finance/exchange-rates/official-usd/'), storage, adapter: value => { adapter = value; }, render, focus: value => { focused = value; return render(); },
    mount: (value, properties) => { component = value; props = properties; return render(); },
    update: properties => { props = { ...props, ...properties }; return render(); },
    user: value => { user = value; return render(); },
    unmount: () => { instances.forEach(cleanup); instances.clear(); },
    settle: async () => { for (let i = 0; i < 100; i++) { await Promise.resolve(); if (dirty) render(); } return tree; },
    find: predicate => { const found = elements(render()).find(predicate); assert.ok(found, 'Expected UI element'); return found; },
    button: title => { const found = elements(render()).find(item => item.props.title === title || item.props.accessibilityLabel === title); assert.ok(found, `Missing button: ${title}`); return found; },
  };
}
// Manual steps render the real shared keypad; the single screen only needs its handlers.
const keypad = (react, load) => ({ CustomNumpad: props => props.confirmBelow
  ? react.createElement(load('components/ui/CustomNumpad.tsx').CustomNumpad, props)
  : react.createElement('CustomNumpad', props) });
module.exports = { harness, resources, expense, page, elements, text, keypad };
