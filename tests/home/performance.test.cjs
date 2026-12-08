const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements, text } = require('../vehicles/finance-options-harness.cjs');
const { QueryClient, QueryObserver } = require('@tanstack/react-query');

function clock() {
  let now = 0, id = 0;
  const timers = new Map();
  return {
    setTimeout(fn, delay) { timers.set(++id, { fn, at: now + delay }); return id; },
    clearTimeout(key) { timers.delete(key); },
    advance(ms) {
      now += ms;
      for (const [key, timer] of [...timers]) {
        if (timer.at <= now) { timers.delete(key); timer.fn(); }
      }
    },
    pending: () => timers.size,
  };
}

const rows = [
  { id: 1, type: 'EX', title: 'Coffee', amount: '2.50', date: '2026-10-01', account_detail: { currency_detail: { symbol: '$' } } },
  { id: 2, type: 'IN', title: 'Salary', amount: '500', date: '2026-10-02', account_detail: { currency_detail: { symbol: '$' } } },
];

function history() {
  const timer = clock(), requests = [], routes = [];
  let dateFormatters = 0;
  const h = harness(({ react }) => ({
    'react-native': { View: 'View', ScrollView: 'ScrollView', TouchableOpacity: 'TouchableOpacity', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator', RefreshControl: 'RefreshControl' },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    'expo-router': { useRouter: () => ({ push: route => routes.push(route) }) },
    '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
    '@/services/transactionService': { transactionService: { getTransactions: async params => { requests.push(params); return { results: rows, count: 60 }; } } },
    '@tanstack/react-query': { useQuery: options => {
      react.useEffect(() => { options.queryFn(); }, [JSON.stringify(options.queryKey)]);
      return { data: { results: rows, count: 60 }, isLoading: false, refetch: options.queryFn };
    } },
  }), {
    setTimeout: timer.setTimeout, clearTimeout: timer.clearTimeout,
    Intl: { NumberFormat: Intl.NumberFormat, DateTimeFormat: function (...args) { dateFormatters++; return new Intl.DateTimeFormat(...args); } },
  });
  h.mount(h.load('app/(tabs)/history.tsx').default, {});
  return {
    ...h, timer, requests, routes, dateFormatters: () => dateFormatters,
    input: () => h.find(item => item.type === 'TextInput'),
    pressIcon: name => h.find(item => item.type === 'TouchableOpacity' && elements(item).some(child => child.props.name === name)).props.onPress(),
    pressText: label => h.find(item => item.type === 'TouchableOpacity' && text(item) === label).props.onPress(),
  };
}

test('history debounces typing for 300 ms, keeps input immediate and resets pagination with the committed search', () => {
  const h = history();
  h.pressIcon('chevron-forward'); h.render();
  assert.equal(h.requests.at(-1).page, 2);
  const before = h.requests.length;
  h.input().props.onChangeText('c'); h.render();
  assert.equal(h.input().props.value, 'c');
  h.timer.advance(200); h.render();
  h.input().props.onChangeText('coffee'); h.render();
  h.timer.advance(299); h.render();
  assert.equal(h.requests.length, before, 'No intermediate search or old-search page reset request');
  h.timer.advance(1); h.render();
  assert.equal(h.requests.length, before + 1);
  assert.equal(h.requests.at(-1).search, 'coffee');
  assert.equal(h.requests.at(-1).page, 1);
  h.unmount();
});

test('clearing history search is immediate and cancels pending text on clear or unmount', () => {
  const h = history();
  h.input().props.onChangeText('coffee'); h.render(); h.timer.advance(300); h.render();
  h.input().props.onChangeText('unfinished'); h.render();
  h.pressIcon('close-circle'); h.render();
  assert.equal(h.input().props.value, '');
  assert.equal(h.requests.at(-1).search, '');
  const count = h.requests.length;
  h.timer.advance(300); h.render(); assert.equal(h.requests.length, count);
  h.input().props.onChangeText('salary'); h.render(); h.timer.advance(300); h.render();
  h.input().props.onChangeText(''); h.render();
  assert.equal(h.requests.at(-1).search, '', 'Keyboard deletion also clears immediately');
  h.input().props.onChangeText('pending'); h.render();
  h.unmount(); assert.equal(h.timer.pending(), 0);
});

test('history retains filters, page size, navigation, refresh and exact date output while reusing its formatter', async () => {
  const h = history();
  const dates = rows.map(tx => new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long' }).format(new Date(tx.date)));
  for (const date of dates) assert.ok(text(h.render()).includes(date));
  h.pressText('Gastos'); h.render(); assert.equal(h.requests.at(-1).type, 'EX');
  h.pressText('50'); h.render(); assert.equal(h.requests.at(-1).page_size, 50);
  h.find(item => item.type === 'DateFilterBottomSheet').props.onSelectRange('2026-10-01', '2026-10-31'); h.render();
  assert.equal(h.requests.at(-1).date_from, '2026-10-01');
  assert.equal(h.requests.at(-1).date_to, '2026-10-31');
  h.find(item => item.type === 'TouchableOpacity' && text(item).includes('Coffee')).props.onPress();
  assert.equal(h.routes.at(-1), '/transaction/1');
  const before = h.requests.length;
  await h.find(item => item.type === 'ScrollView').props.refreshControl.props.onRefresh();
  assert.equal(h.requests.length, before + 1);
  h.render(); assert.equal(h.dateFormatters(), 1, 'One formatter for all rows and renders');
  h.unmount();
});

const dashboardData = {
  dashboardSummary: { balances: { USD: 12345.67 }, rates: { USD: 40 }, monthly_stats: { income_usd: 765.43 } },
  accounts: [{ id: 1, name: 'Cash', balance: '9876.54', currency_detail: { code: 'USD', symbol: '$' } }],
  recentTransactions: [{ id: 1, display_title: 'Coffee', display_type: 'expense', amount: 2.5 }],
  expenseTemplates: [{ id: 1, name: 'Lunch', amount: 10, category: 3 }],
  categories: [{ id: 3, icon: 'restaurant' }],
};

function dashboard(overrides = {}) {
  const states = {}, calls = [];
  for (const [key, data] of Object.entries(dashboardData)) states[key] = { data, isLoading: false, isError: false, ...overrides[key] };
  const h = harness({
    '@tanstack/react-query': { useQueryClient: () => ({}), useQuery: ({ queryKey }) => ({ ...states[queryKey[0]], refetch: async () => calls.push(queryKey[0]) }) },
    '@/services/financeService': { financeService: {} },
    '@/services/automationService': { automationService: {} },
    '@/hooks/useBalanceVisibility': { useBalanceVisibility: () => ({ visible: true, ready: true, saving: false, toggle() {} }) },
    '@/components/ui/FAB': { FAB: 'FAB' },
    '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
    '@/components/ui/FixedExpenseWidget': { FixedExpenseWidget: 'FixedExpenseWidget' },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
  });
  h.mount(h.load('app/(tabs)/index.tsx').default, {});
  return { ...h, states, calls };
}

test('dashboard renders available sections while each independent query is loading', () => {
  for (const key of Object.keys(dashboardData)) {
    const h = dashboard({ [key]: { data: undefined, isLoading: true } });
    const output = text(h.render());
    assert.match(output, /Panel Central/);
    assert.ok(elements(h.render()).some(item => item.type === 'ActivityIndicator'));
    if (key !== 'dashboardSummary') assert.match(output, /12\.345,67/);
    else { assert.doesNotMatch(output, /BCV: 0\.00/); assert.doesNotMatch(output, /MENSUAL/); }
    if (key !== 'accounts') assert.match(output, /Cash/);
    else assert.doesNotMatch(output, /Vincular cuenta/);
    if (key !== 'recentTransactions') assert.match(output, /Coffee/);
    else assert.doesNotMatch(output, /Sin movimientos registrados/);
    h.states[key] = { ...h.states[key], data: dashboardData[key], isLoading: false };
    assert.match(text(h.render()), /12\.345,67/);
    assert.match(text(h.render()), /Cash/);
    assert.match(text(h.render()), /Coffee/);
    h.unmount();
  }
});

test('dashboard isolates initial query errors and retries without showing false zeroes or empty states', async () => {
  for (const key of Object.keys(dashboardData)) {
    const h = dashboard({ [key]: { data: undefined, isError: true } });
    const output = text(h.render());
    assert.match(output, /Panel Central/);
    assert.match(output, /No se pudo cargar/);
    if (key === 'dashboardSummary') assert.doesNotMatch(output, /BCV: 0\.00|MENSUAL/);
    if (key === 'accounts') assert.doesNotMatch(output, /Vincular cuenta/);
    if (key === 'recentTransactions') assert.doesNotMatch(output, /Sin movimientos registrados/);
    await h.find(item => item.type === 'TouchableOpacity' && text(item).includes('Reintentar')).props.onPress();
    assert.ok(h.calls.includes(key));
    h.unmount();
  }
});

test('dashboard preserves loaded amounts, empty states and all five refreshes', async () => {
  const h = dashboard();
  const output = text(h.render());
  assert.match(output, /12\.345,67/); assert.match(output, /9\.876,54/); assert.match(output, /765,43/);
  await h.find(item => item.type === 'ScrollView' && item.props.refreshControl).props.refreshControl.props.onRefresh();
  assert.deepEqual(h.calls.sort(), Object.keys(dashboardData).sort());
  h.states.accounts.data = []; h.states.recentTransactions.data = []; h.states.expenseTemplates.data = [];
  assert.match(text(h.render()), /Vincular cuenta/);
  assert.match(text(h.render()), /Sin movimientos registrados/);
  assert.doesNotMatch(text(h.render()), /Acciones Rápidas/);
  h.unmount();
});

test('Home tab uses its new title and home icons without changing the other tabs', () => {
  const h = harness({
    'expo-router': { Tabs: { Screen: 'TabScreen' }, useRouter: () => ({ push() {} }) },
  });
  h.mount(h.load('app/(tabs)/_layout.tsx').default, {});
  const homeTab = h.find(item => item.type === 'TabScreen' && item.props.name === 'index');
  assert.equal(homeTab.props.options.title, 'Home');
  for (const focused of [true, false]) {
    const icon = elements(homeTab.props.options.tabBarIcon({ color: '#465fff', focused })).find(item => item.type === 'Ionicons');
    assert.equal(icon.props.name, focused ? 'home' : 'home-outline');
    assert.equal(icon.props.color, '#465fff');
  }
  assert.equal(h.find(item => item.type === 'TabScreen' && item.props.name === 'history').props.options.title, 'Historial');
  assert.equal(h.find(item => item.type === 'TabScreen' && item.props.name === 'settings').props.options.title, 'Más');
  h.unmount();
});

test('recent activity shows only the first ten API-ordered records, or all records when fewer exist', () => {
  for (const count of [3, 10, 17]) {
    const transactions = Array.from({ length: count }, (_, index) => ({
      ...dashboardData.recentTransactions[0], id: index + 1, display_title: `Recent #${index + 1}!`,
      date: `2026-10-${String(31 - index).padStart(2, '0')}`,
    }));
    const h = dashboard({ recentTransactions: { data: transactions } });
    const tree = h.render();
    const titles = elements(tree).filter(item => item.type === 'Typography' && /^Recent #\d+!$/.test(text(item))).map(item => text(item));
    assert.deepEqual(titles, transactions.slice(0, 10).map(tx => tx.display_title));
    assert.equal(elements(tree).filter(item => item.type === 'TouchableOpacity' && elements(item).some(child => child.type === 'Typography' && /^Recent #/.test(text(child)))).length, Math.min(count, 10));
    assert.match(text(tree), /Ver todo/);
    h.unmount();
  }
});

function observedHistory() {
  const timer = clock(), requests = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const h = harness(({ react }) => ({
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
    '@/services/transactionService': { transactionService: {
      getTransactions: params => new Promise(resolve => requests.push({ params, resolve })),
    } },
    '@tanstack/react-query': { useQuery: options => {
      const observer = react.useMemo(() => new QueryObserver(client, options), [JSON.stringify(options.queryKey)]);
      const [, update] = react.useState(0);
      react.useEffect(() => observer.subscribe(() => update(value => value + 1)), [observer]);
      return observer.getCurrentResult();
    } },
  }), { setTimeout: timer.setTimeout, clearTimeout: timer.clearTimeout });
  h.mount(h.load('app/(tabs)/history.tsx').default, {});
  return {
    ...h, requests, timer,
    type(value) { h.find(item => item.type === 'TextInput').props.onChangeText(value); h.render(); },
    press(label) { h.find(item => item.type === 'TouchableOpacity' && text(item) === label).props.onPress(); h.render(); },
    async resolve(index, title) {
      requests[index].resolve({ count: 60, results: [{ ...rows[0], title }] });
      await h.settle();
    },
    close() { h.unmount(); client.clear(); },
  };
}

test('real query observers keep latest search results when older responses arrive after search or clear', async () => {
  const h = observedHistory();
  try {
    await h.resolve(0, 'Initial');
    h.type('old'); h.timer.advance(300); h.render();
    h.type('new'); h.timer.advance(300); h.render();
    await h.resolve(2, 'NEW_RESPONSE'); await h.resolve(1, 'OLD_RESPONSE');
    assert.match(text(h.render()), /NEW_RESPONSE/);
    assert.doesNotMatch(text(h.render()), /OLD_RESPONSE/);
    h.type('later'); h.timer.advance(300); h.render();
    h.type(''); await h.resolve(3, 'LATE_RESPONSE');
    assert.equal(h.requests.at(-1).params.search, '');
    assert.doesNotMatch(text(h.render()), /LATE_RESPONSE/);
  } finally { h.close(); }
});

test('filter changes retain their parameters and do not restart a pending search deadline', async () => {
  const h = observedHistory();
  try {
    await h.resolve(0, 'Initial');
    h.type('café'); h.timer.advance(200);
    h.press('Gastos'); h.press('50');
    h.find(item => item.type === 'DateFilterBottomSheet').props.onSelectRange('2026-09-01', '2026-10-31'); h.render();
    assert.equal(h.requests.at(-1).params.search, '');
    const before = h.requests.length;
    h.timer.advance(99); h.render(); assert.equal(h.requests.length, before);
    h.timer.advance(1); h.render();
    assert.deepEqual(JSON.parse(JSON.stringify(h.requests.at(-1).params)), {
      search: 'café', type: 'EX', date_from: '2026-09-01', date_to: '2026-10-31', page: 1, page_size: 50,
    });
    assert.equal(h.requests.length, before + 1);
  } finally { h.close(); }
});
