const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements, text } = require('../vehicles/finance-options-harness.cjs');

const plain = value => JSON.parse(JSON.stringify(value));
const { historyPeriodRange, historyPeriodLabel } = harness().load('utils/historyPeriods.ts');

test('periods use local calendar days, across months and late in the evening', () => {
  const late = new Date(2027, 0, 1, 23, 50);
  assert.deepEqual(plain(historyPeriodRange('today', late)), { start: '2027-01-01', end: '2027-01-01' });
  assert.deepEqual(plain(historyPeriodRange('last30', late)), { start: '2026-12-03', end: '2027-01-01' });
  assert.deepEqual(plain(historyPeriodRange('month', late)), { start: '2027-01-01', end: '2027-01-31' });
  assert.deepEqual(plain(historyPeriodRange('previousMonth', late)), { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(plain(historyPeriodRange('week', late)), { start: '2026-12-28', end: '2027-01-03' });
  assert.deepEqual(plain(historyPeriodRange('week', new Date(2027, 0, 3, 8))), { start: '2026-12-28', end: '2027-01-03' }, 'Sunday closes its week');
  assert.equal(historyPeriodLabel('custom', { start: '2026-12-05', end: '2027-01-02' }), '5 dic 2026 – 2 ene 2027');
  assert.equal(historyPeriodLabel('custom', { start: '2026-12-05', end: '2026-12-05' }), '5 dic 2026');
});

function history({ count = 45 } = {}) {
  const requests = [], timers = [];
  const rows = [{ id: 1, type: 'EX', title: 'Coffee', amount: '2.50', date: '2026-10-01', account_detail: { name: 'Cash', currency_detail: { symbol: '$' } } }];
  const h = harness(({ react }) => ({
    'react-native': Object.fromEntries(['View', 'ScrollView', 'TouchableOpacity', 'TextInput', 'ActivityIndicator', 'RefreshControl'].map(name => [name, name])),
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' },
    '@/components/ui/SelectModal': { SelectModal: 'SelectModal' },
    '@/services/transactionService': { transactionService: { getTransactions: async params => { requests.push(params); } } },
    '@tanstack/react-query': { useQuery: options => {
      react.useEffect(() => { options.queryFn(); }, [JSON.stringify(options.queryKey)]);
      return { data: { results: count ? rows : [], count }, isLoading: false, refetch: options.queryFn };
    } },
  }), { setTimeout: callback => timers.push(callback), clearTimeout() {} });
  h.mount(h.load('app/(tabs)/history.tsx').default, {});
  const button = label => elements(h.render()).find(node => node.type === 'TouchableOpacity' && node.props.accessibilityLabel === label);
  return {
    h, requests, timers, button,
    press: label => { button(label).props.onPress(); h.render(); },
    modal: type => h.find(node => node.type === type),
    choose: id => { const modal = h.find(node => node.type === 'SelectModal'); modal.props.onSelect({ id }); modal.props.onClose(); h.render(); },
    screen: () => text(h.render()),
  };
}

test('History opens on the last 30 days and says which period and how many movements it shows', () => {
  const ui = history();
  assert.deepEqual(plain(historyPeriodRange('last30', new Date())), { start: ui.requests[0].date_from, end: ui.requests[0].date_to });
  assert.match(ui.screen(), /Últimos 30 días/);
  assert.match(ui.screen(), /45 movimientos/);
  assert.match(history({ count: 1 }).screen(), /1 movimiento(?!s)/);
});

test('the period selector changes the range, returns to page one and marks the choice', () => {
  const ui = history();
  ui.press('Página siguiente');
  assert.equal(ui.requests.at(-1).page, 2);
  ui.press('Período: Últimos 30 días');
  assert.equal(ui.modal('SelectModal').props.isVisible, true);
  assert.equal(ui.modal('SelectModal').props.selectedValue, 'last30');
  ui.choose('previousMonth');
  const range = plain(historyPeriodRange('previousMonth', new Date()));
  assert.equal(ui.requests.at(-1).date_from, range.start);
  assert.equal(ui.requests.at(-1).date_to, range.end);
  assert.equal(ui.requests.at(-1).page, 1);
  assert.ok(ui.button('Período: Mes anterior'));
});

test('custom dates open the calendar and a single chosen day is a complete range', () => {
  const ui = history();
  ui.choose('custom');
  const before = ui.requests.length;
  ui.timers.forEach(run => run());
  ui.h.render();
  assert.equal(ui.modal('DateFilterBottomSheet').props.isVisible, true);
  assert.equal(ui.requests.length, before, 'nothing changes until dates are applied');
  ui.modal('DateFilterBottomSheet').props.onSelectRange('2026-12-05', '');
  ui.h.render();
  assert.equal(ui.requests.at(-1).date_from, '2026-12-05');
  assert.equal(ui.requests.at(-1).date_to, '2026-12-05');
  assert.match(ui.screen(), /5 dic 2026/);
});

test('types filter from one control and pages use the size the server really sends', () => {
  const ui = history();
  for (const [label, type] of [['Gastos', 'EX'], ['Ingresos', 'IN'], ['Transferencias', 'TR'], ['Todos', undefined]]) {
    ui.press(label);
    assert.equal(ui.requests.at(-1).type, type);
    assert.equal(ui.button(label).props.accessibilityState.selected, true);
  }
  assert.match(ui.screen(), /Página\s+1\s+de\s+3/);
  assert.equal(ui.button('Página anterior').props.disabled, true);
  ui.press('Página siguiente'); ui.press('Página siguiente');
  assert.equal(ui.requests.at(-1).page, 3);
  assert.equal(ui.button('Página siguiente').props.disabled, true);
  assert.equal(history({ count: 20 }).button('Página siguiente'), undefined, 'a single page needs no controls');
});
