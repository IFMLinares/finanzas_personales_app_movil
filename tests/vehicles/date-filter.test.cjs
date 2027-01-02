/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');

function transpile(relative, boundaries, react, context = {}) {
  const filename = path.resolve(root, relative);
  const module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  vm.runInNewContext(`(function(require,module,exports){${source}\n})`, { Date, Intl, console, ...context }, { filename })(name => {
    assert.ok(Object.hasOwn(boundaries, name), `Unexpected module: ${name}`);
    return boundaries[name];
  }, module, module.exports);
  return module.exports;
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

test('actual DateFilterBottomSheet returns local calendar days without UTC drift', () => {
  const previousTZ = process.env.TZ;
  process.env.TZ = 'Asia/Tokyo';
  try {
    const slots = [];
    let cursor = 0;
    const selected = [];
    const react = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
      useState: initial => {
        const index = cursor++;
        if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
        return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
      },
      useEffect() {},
    };
    const boundaries = {
      react, 'react-native': { View: 'View', TouchableOpacity: 'TouchableOpacity', ScrollView: 'ScrollView' },
      '@expo/vector-icons': { Ionicons: 'Ionicons' }, './Typography': { Typography: 'Typography' }, './BaseBottomSheet': { BaseBottomSheet: 'BaseBottomSheet' },
    };
    const Component = transpile('components/ui/DateFilterBottomSheet.tsx', boundaries, react).DateFilterBottomSheet;
    const props = { isVisible: true, startDate: '', endDate: '', onClose() {}, onSelectRange: (...range) => selected.push(range) };
    const render = () => { cursor = 0; return Component(props); };
    let tree = render();
    const calendarDays = flatten(tree).filter(item => item.type === 'TouchableOpacity' && item.props.className?.includes('w-[14.28%] h-12'));
    calendarDays[0].props.onPress();
    tree = render();
    flatten(tree).filter(item => item.type === 'TouchableOpacity' && item.props.className?.includes('w-[14.28%] h-12'))[1].props.onPress();
    tree = render();
    flatten(tree).find(item => item.type === 'TouchableOpacity' && /Aplicar Rango/.test(text(item))).props.onPress();
    const now = new Date();
    const prefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    assert.deepEqual(selected, [[`${prefix}-01`, `${prefix}-02`]]);
  } finally {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  }
});

test('ordinary finance history forwards selected local dates to unchanged transaction parameters', async () => {
  const slots = [];
  let cursor = 0;
  let query;
  const requests = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: initial => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    // This probe does not edit search; debounce effects are covered by home/performance.test.cjs.
    useEffect() {},
    useRef: value => ({ current: value }),
  };
  const boundaries = {
    react,
    'react-native': { View: 'View', ScrollView: 'ScrollView', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator', RefreshControl: 'RefreshControl' },
    '@/utils/formatters': { formatCurrency() {}, formatCurrencyWithSymbol() {} },
    'expo-router': { useRouter: () => ({ push() {} }) },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    '@tanstack/react-query': { useQuery: options => { query = options; return { data: { count: 0, results: [] }, isLoading: false, refetch: async () => {} }; } },
    '@/components/ui/Typography': { Typography: 'Typography' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
    '@/services/transactionService': { transactionService: { getTransactions: async params => { requests.push(params); return { count: 0, results: [] }; } } },
    '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
    '@/components/ui/DateFilterBottomSheet': { DateFilterBottomSheet: 'DateFilterBottomSheet' },
    '@/components/ui/SelectModal': { SelectModal: 'SelectModal' }, '@/components/ui/SegmentedControl': { SegmentedControl: 'SegmentedControl' },
    '@/utils/historyPeriods': transpile('utils/historyPeriods.ts'),
    '@/utils/binanceTransactionNotes': transpile('utils/binanceTransactionNotes.ts'),
  };
  const Screen = transpile('app/(tabs)/history.tsx', boundaries, react).default;
  const render = () => { cursor = 0; return Screen(); };
  let tree = render();
  const picker = flatten(tree).find(item => item.type === 'DateFilterBottomSheet');
  picker.props.onSelectRange('2026-04-01', '2026-04-30');
  tree = render();
  await query.queryFn();
  assert.equal(requests[0].date_from, '2026-04-01');
  assert.equal(requests[0].date_to, '2026-04-30');
  assert.equal(requests[0].page, 1);
  assert.equal(requests[0].page_size, 20);
});
