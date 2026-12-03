const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, text } = require('../vehicles/finance-options-harness.cjs');

function home(storage = new Map(), options = {}) {
  const writes = [];
  const h = harness({
    'expo-secure-store': {
      getItemAsync: async key => options.read ? options.read(key) : storage.get(key) ?? null,
      setItemAsync: async (key, value) => {
        writes.push([key, value]);
        if (options.write) await options.write(key, value);
        storage.set(key, value);
      },
    },
    '@tanstack/react-query': { useQueryClient: () => ({}), useQuery: ({ queryKey }) => ({
      data: ({ dashboardSummary: { balances: { USD: 12345.67 }, monthly_stats: { income_usd: 765.43 } },
        accounts: [{ id: 1, name: 'Cash', balance: '9876.54', currency_detail: { code: 'USD', symbol: '$' } }],
        recentTransactions: [], expenseTemplates: [], categories: [],
      })[queryKey[0]], isLoading: false, refetch() {},
    }) },
    '@/services/financeService': { financeService: {} },
    '@/services/automationService': { automationService: {} },
    '@/components/ui/FAB': { FAB: 'FAB' },
    '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
    '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
    '@/components/ui/FixedExpenseWidget': { FixedExpenseWidget: 'FixedExpenseWidget' },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
  });
  h.mount(h.load('app/(tabs)/index.tsx').default, {});
  const toggle = () => h.find(item => ['Mostrar importes', 'Ocultar importes'].includes(item.props.accessibilityLabel));
  return { ...h, toggle, writes };
}
const amounts = /12\.345,67|9\.876,54|765,43/;

test('Home masks total, account balances and monthly income before preference hydration and by default', async () => {
  const h = home();
  assert.doesNotMatch(text(h.render()), amounts);
  assert.equal(h.toggle().props.disabled, true);
  await h.settle();
  assert.doesNotMatch(text(h.render()), amounts);
  assert.equal(h.toggle().props.disabled, false);
});

test('both visibility choices survive unmount and a new Home instance', async () => {
  const storage = new Map();
  let h = home(storage); await h.settle();
  h.toggle().props.onPress(); await h.settle();
  assert.match(text(h.render()), /12\.345,67/);
  assert.match(text(h.render()), /9\.876,54/);
  assert.match(text(h.render()), /765,43/);
  assert.equal(h.writes.length, 1);
  h.unmount(); h = home(storage);
  assert.doesNotMatch(text(h.render()), amounts);
  await h.settle(); assert.match(text(h.render()), amounts);
  h.toggle().props.onPress();
  assert.doesNotMatch(text(h.render()), amounts, 'Hide immediately, before the write completes');
  await h.settle(); h.unmount(); h = home(storage); await h.settle();
  assert.doesNotMatch(text(h.render()), amounts);
});

test('late preference reads cannot reveal values before hydration; malformed/read failure stays private', async () => {
  let finish;
  const h = home(new Map(), { read: () => new Promise(resolve => { finish = resolve; }) });
  await h.settle(); assert.doesNotMatch(text(h.render()), amounts);
  assert.equal(h.toggle().props.disabled, true);
  finish('visible'); await h.settle(); assert.match(text(h.render()), amounts);
  h.unmount();
  for (const read of [async () => 'garbage', async () => { throw new Error('Unavailable'); }]) {
    const failed = home(new Map(), { read }); await failed.settle();
    assert.doesNotMatch(text(failed.render()), amounts);
    failed.unmount();
  }
});

test('failed writes remain masked, explain persistence failure and prevent overlapping toggles', async () => {
  let reject;
  const h = home(new Map(), { write: () => new Promise((resolve, fail) => { reject = fail; }) });
  await h.settle();
  const press = h.toggle().props.onPress; press(); press(); await h.settle();
  assert.equal(h.writes.length, 1);
  assert.equal(h.toggle().props.disabled, true);
  reject(new Error('Unavailable')); await h.settle();
  assert.doesNotMatch(text(h.render()), amounts);
  assert.match(text(h.render()), /No se pudo guardar/);
});

test('web preference persists both states without invoking native secure storage', async () => {
  const storage = new Map();
  const h = harness({ 'react-native': { Platform: { OS: 'web' } }, 'expo-secure-store': { getItemAsync: () => assert.fail('Native read on web'), setItemAsync: () => assert.fail('Native write on web') } }, {
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  });
  const preference = h.load('services/balanceVisibility.ts');
  assert.equal(await preference.readBalanceVisibility(), false);
  await preference.writeBalanceVisibility(true); assert.equal(await preference.readBalanceVisibility(), true);
  await preference.writeBalanceVisibility(false); assert.equal(await preference.readBalanceVisibility(), false);
});
