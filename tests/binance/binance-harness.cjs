/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');

const elements = tree => {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...elements(tree.children)];
};

const text = tree => {
  if (Array.isArray(tree)) return tree.map(text).join(' ');
  if (tree && typeof tree === 'object') return text(tree.children);
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
};

function loader(boundaries = {}, globals = {}) {
  boundaries = { '@/api/apiBaseUrl': { API_BASE_URL: 'https://offline.invalid/api' }, ...boundaries };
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
    vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { URL, URLSearchParams, AbortController, setTimeout, clearTimeout, ...globals, console: { log() {}, error() {}, warn() {} } }, { filename })(localRequire, module, module.exports);
    return module.exports;
  };
}

function uiHarness({ accountId = '42', initialRoute = true, confirmation = {}, expand = [] } = {}) {
  const calls = [];
  const effects = [];
  const cleanups = [];
  let cursor = 0;
  let currentId = accountId;
  let canGoBack = initialRoute;
  let adapter = async () => ({ data: { state: 'not_linked', public_key: null, key_type: 'Ed25519', last_checked_at: null } });
  let alerts = [];
  const clipboardCalls = [];
  let clipboardAdapter = async () => true;

  const track = config => { calls.push({ ...config, method: String(config.method || 'get').toLowerCase(), signal: undefined }); return adapter(config); };
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

  const react = {
    createElement: (type, props, ...children) => expand.includes(type?.name)
      ? type({ ...props, children }) : ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState: initial => {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
    useRef: initial => react.useState({ current: initial })[0],
    useCallback: callback => callback,
    useMemo: factory => factory(),
    useEffect: (effect, deps) => {
      const index = cursor++;
      if (!(index in states)) states[index] = { deps: undefined, cleanup: undefined };
      const previous = states[index];
      if (!same(previous.deps, deps)) {
        effects.push(() => {
          previous.cleanup?.();
          states[index] = { deps, cleanup: effect() };
        });
      }
    },
  };

  const states = [];
  const client = {
    defaults: { baseURL: 'https://offline.invalid/api' },
    request: track,
    get: async url => track({ method: 'get', url }),
    post: async (url, data) => track({ method: 'post', url, data }),
    delete: async url => track({ method: 'delete', url }),
  };

  const boundaries = {
    react,
    '@/contexts/AuthContext': { useAuth: () => ({ user: null, isLoading: false }) },
    'react-native': {
      View: 'View',
      ScrollView: 'ScrollView',
      Modal: 'Modal',
      TextInput: 'TextInput',
      TouchableOpacity: 'TouchableOpacity',
      Switch: 'Switch',
      ActivityIndicator: 'ActivityIndicator',
      Alert: { alert: (...args) => alerts.push(args) },
      Platform: { OS: 'android' },
      Image: 'Image',
    },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView', useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    'expo-router': {
      useRouter: () => ({ canGoBack: () => canGoBack, back: () => calls.push({ back: true }), push: route => calls.push({ push: route }) }),
      useLocalSearchParams: () => ({ id: currentId }),
      useFocusEffect: effect => effects.push(effect),
    },
    '@/api/apiClient': { __esModule: true, default: client },
    'expo-secure-store': {
      WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always',
      isAvailableAsync: async () => true,
      getItemAsync: async key => (key === 'accessToken' ? 'synthetic-token' : null),
      setItemAsync: async () => {},
      deleteItemAsync: async () => {},
    },
    '@/components/ui/Typography': { Typography: 'Typography' },
    '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
    '@/components/ui/Button': { Button: 'Button' },
    '@/components/ui/DatePickerBottomSheet': { DatePickerBottomSheet: 'DatePickerBottomSheet' },
    '@/components/ui/Input': { Input: 'Input' },
    '@/components/ui/BaseBottomSheet': { BaseBottomSheet: 'BaseBottomSheet' },
    './Typography': { Typography: 'Typography' },
    'expo-clipboard': {
      setStringAsync: value => {
        clipboardCalls.push(value);
        return clipboardAdapter(value);
      },
    },
      'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
  };

  const loadUI = loader({ ...boundaries, ...confirmation.boundaries }, confirmation.globals);

  return {
    load: loadUI,
    calls,
    alerts,
    clipboardCalls,
    setClipboardAdapter: adapter => { clipboardAdapter = adapter; },
    setId: id => { currentId = id; },
    setBaseUrl: value => { client.defaults.baseURL = value; },
    setAdapter: fn => { adapter = fn; },
    render: (component, props) => { cursor = 0; effects.length = 0; alerts.length = 0; return component(props); },
    focus: () => effects.forEach(effect => cleanups.push(effect())),
    blur: () => cleanups.splice(0).forEach(cleanup => cleanup?.()),
    unmount: () => {
      cleanups.splice(0).forEach(cleanup => cleanup?.());
      states.forEach(state => {
        if (state && typeof state.cleanup === 'function') state.cleanup();
      });
    },
  };
}

module.exports = { loader, uiHarness, elements, text, root };
