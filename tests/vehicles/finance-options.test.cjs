const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, expense, page, elements, text } = require('./finance-options-harness.cjs');
const next = number => `https://offline.invalid/api/transactions/?page=${number}&type=EX`;
const gets = h => h.calls.filter(call => call.url.startsWith('/transactions/'));
async function form(h) {
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  await h.settle();
  h.find(item => item.props.accessibilityLabel === 'Fecha').props.onPress();
  h.find(item => item.type === 'DatePickerBottomSheet' && item.props.isVisible).props.onSelectDate(new Date(2026, 9, 1));
  h.button('Siguiente').props.onPress();
  h.button('Vincular gasto existente').props.onPress();
  await h.settle();
}
async function open(h) { h.button('Gasto: Seleccionar').props.onPress(); await h.settle(); }
const list = h => h.find(item => item.type === 'FlatList');
const close = h => h.find(item => item.type === 'BaseBottomSheet' && item.props.isVisible).props.onClose();
const select = (h, id) => h.find(item => item.type === 'TouchableOpacity' && text(item).includes(`Expense ${id}`)).props.onPress();

test('visible bottom pages serially, deduplicates IDs, and stops repeated canonical cursors', async () => {
  const h = harness(); h.plans.push(page([expense(9)], next(2)), 'hold');
  await form(h);
  assert.equal(gets(h).length, 0, 'Closed selector must not fetch expense pages');
  await open(h);
  assert.equal(elements(h.render()).some(item => item.props.title === 'Cargar más gastos'), false);
  const end = list(h).props.onEndReached; end(); end(); end(); await h.settle();
  assert.equal(gets(h).length, 2);
  h.pending[0].resolve(page([expense(9), expense(10)], '?type=EX&page=2'));
  await h.settle();
  assert.deepEqual(Array.from(list(h).props.data, item => item.id), [9, 10]);
  list(h).props.onEndReached(); await h.settle(); assert.equal(gets(h).length, 2);
});

test('short and empty eligible pages continue only while visible and end without a false empty state', async () => {
  const h = harness(); h.plans.push(page([{ ...expense(9), type: 'IN' }], next(2)), page([], next(3)), page([expense(11)]));
  await form(h); await open(h);
  list(h).props.onLayout({ nativeEvent: { layout: { height: 500 } } });
  list(h).props.onContentSizeChange(300, 0); await h.settle();
  assert.equal(gets(h).length, 3);
  assert.deepEqual(Array.from(list(h).props.data, item => item.id), [11]);
  assert.doesNotMatch(text(h.render()), /No hay gastos/);
  close(h); await h.settle(); assert.equal(gets(h).length, 3);
});

test('failure stops automatic paging until explicit footer retry', async () => {
  const h = harness(); h.plans.push(page([expense(9)], next(2)), 'error', page([expense(10)]));
  await form(h); await open(h); list(h).props.onEndReached(); await h.settle();
  list(h).props.onEndReached(); list(h).props.onEndReached(); await h.settle();
  assert.equal(gets(h).length, 2);
  h.find(item => item.props.accessibilityLabel === 'Reintentar gastos').props.onPress(); await h.settle();
  assert.equal(gets(h).length, 3);
  assert.deepEqual(Array.from(list(h).props.data, item => item.id), [9, 10]);
});

test('close aborts late work, reopening retains options and Datos/Gasto preserves a valid late-page POST', async () => {
  const h = harness(); h.plans.push(page([expense(9)], next(2)), 'hold', page([expense(10)]));
  await form(h); await open(h); list(h).props.onEndReached(); await h.settle();
  close(h); h.render(); assert.equal(h.pending[0].signal.aborted, true);
  h.pending[0].resolve(page([expense(99)])); await h.settle();
  await open(h); list(h).props.onEndReached(); await h.settle();
  assert.deepEqual(Array.from(list(h).props.data, item => item.id), [9, 10]);
  select(h, 10); h.render();
  h.find(item => item.props.label === 'Bs por 1 USD *').props.onChangeText('40,123456');
  h.button('Atrás').props.onPress(); h.button('Siguiente').props.onPress(); await h.settle();
  h.button('Gasto: #10').props.onPress(); await h.settle();
  assert.deepEqual(Array.from(list(h).props.data, item => item.id), [9, 10]); close(h);
  const save = h.button('Guardar').props.onPress; save(); save(); await h.settle();
  const posts = h.calls.filter(call => call.method === 'post'); assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].data).financial, { mode: 'existing_expense', expense: 10, ves_per_usd: '40.123456', idempotency_key: 'offline-key-1' });
  assert.equal(h.storage.size, 0);
});

test('static selector retains ScrollView, hierarchy, selection and footer behavior', () => {
  const h = harness(), selected = []; let closed = 0, footer = 0;
  h.mount(h.load('components/ui/SelectModal.tsx').SelectModal, { isVisible: true, title: 'Static', options: [{ id: 1, label: 'Parent', hasChildren: true }, { id: 2, label: 'Child', parentId: 1 }], selectedValue: 2, onClose: () => closed++, onSelect: item => selected.push(item.id), footerLabel: 'Add', onFooterPress: () => footer++ });
  assert.ok(elements(h.render()).some(item => item.type === 'ScrollView'));
  assert.equal(elements(h.render()).some(item => item.type === 'FlatList'), false);
  h.find(item => item.type === 'TouchableOpacity' && text(item).includes('Child')).props.onPress();
  assert.deepEqual(selected, [2]); assert.equal(closed, 1);
  h.find(item => item.type === 'TouchableOpacity' && text(item).includes('Add')).props.onPress();
  assert.equal(footer, 1); assert.equal(closed, 2); assert.equal(h.calls.length, 0);
});

const rateFixture = (rate, publicationDate = '2026-10-13') => ({
  id: 1572, currency: 'USD', source: 'oficial', rate,
  provider_updated_at: `${publicationDate}T04:00:00+00:00`,
  publication_date: publicationDate,
  fetched_at: '2026-10-13T19:50:03.557490+00:00',
  created: true,
});
const rateInput = h => h.find(item => item.props.label === 'Bs por 1 USD *');
async function newExpenseForm(h) {
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  await h.settle();
  h.find(item => item.props.accessibilityLabel === 'Fecha').props.onPress();
  h.find(item => item.type === 'DatePickerBottomSheet' && item.props.isVisible).props.onSelectDate(new Date(2026, 9, 1));
  h.button('Siguiente').props.onPress();
  h.button('Crear gasto').props.onPress();
  await h.settle();
}
const paidEvent = {
  id: 12, vehicle: 7, category: 'maintenance', date: '2026-09-30', financial: {
    mode: 'new_expense', status: 'linked', transaction_id: 9, original_expense_id: 9,
    original_amount: '2.500000', original_currency: 'USD', ves_per_usd: '40.000000',
    historical_usd: '2.5000', historical_ves: '100.0000',
  },
};

test('auto-fills exact six-decimal official rate with real publication metadata', async () => {
  const h = harness(); h.ratePlans.push(rateFixture('876.797600', '2026-10-13'));
  await newExpenseForm(h); await h.settle();
  assert.equal(rateInput(h).props.value, '876.797600');
  assert.match(text(h.render()), /Tasa oficial BCV del 2026-10-13/);
  assert.match(text(h.render()), /876,797600/);
});

test('503 rate failure leaves draft empty and allows manual link', async () => {
  const h = harness(); h.plans.push(page([expense(9)])); h.ratePlans.push('error');
  await form(h); await h.settle();
  assert.equal(rateInput(h).props.value, '');
  assert.match(text(h.render()), /No se pudo obtener la tasa oficial/);
  h.button('Gasto: Seleccionar').props.onPress(); await h.settle();
  select(h, 9); h.render();
  rateInput(h).props.onChangeText('42,123456');
  h.button('Guardar').props.onPress(); await h.settle();
  const posts = h.calls.filter(call => call.method === 'post');
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].data).financial, { mode: 'existing_expense', expense: 9, ves_per_usd: '42.123456', idempotency_key: 'offline-key-1' });
});

test('manual rate edit wins against a late auto-fill response', async () => {
  const h = harness(); h.ratePlans.push('hold');
  await newExpenseForm(h); await h.settle();
  const pending = h.pendingRate();
  assert.ok(pending, 'Rate request must be in flight');
  rateInput(h).props.onChangeText('50');
  pending.resolve(rateFixture('876.797600'));
  await h.settle();
  assert.equal(rateInput(h).props.value, '50');
});

test('explicit refresh does not overwrite a later manual edit', async () => {
  const h = harness(); h.ratePlans.push(rateFixture('100.000000'), 'hold');
  await newExpenseForm(h); await h.settle();
  assert.equal(rateInput(h).props.value, '100.000000');
  rateInput(h).props.trailingAccessory.props.onPress();
  await h.settle();
  rateInput(h).props.onChangeText('60');
  h.pendingRate().resolve(rateFixture('200.000000'));
  await h.settle();
  assert.equal(rateInput(h).props.value, '60');
});

test('mode change to no_cost cancels a late auto-fill response', async () => {
  const h = harness(); h.ratePlans.push('hold');
  await newExpenseForm(h); await h.settle();
  const pending = h.pendingRate();
  h.button('Sin gasto').props.onPress(); await h.settle();
  pending.resolve(rateFixture('876.797600'));
  await h.settle();
  assert.equal(elements(h.render()).some(item => item.props.label === 'Bs por 1 USD *'), false);
  h.button('Guardar').props.onPress(); await h.settle();
  const posts = h.calls.filter(call => call.method === 'post');
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].data).financial, { mode: 'no_cost' });
});

test('historical relink reuses original expense and never requests a quote', async () => {
  const h = harness();
  h.mount(h.load('components/vehicles/FinancialDetail.tsx').FinancialDetail, { event: { ...paidEvent, financial: { ...paidEvent.financial, status: 'unlinked', transaction_id: null } }, onChange() {} });
  await h.settle();
  h.button('Volver a vincular gasto original #9').props.onPress(); await h.settle();
  const rateGets = h.calls.filter(call => call.url === '/finance/exchange-rates/official-usd/');
  assert.equal(rateGets.length, 0);
  const posts = h.calls.filter(call => call.method === 'post');
  assert.equal(posts.length, 1);
  const data = JSON.parse(posts[0].data);
  assert.equal(data.mode, 'existing_expense');
  assert.equal(data.expense, 9);
  assert.equal('ves_per_usd' in data, false);
});

test('expense paging and quote load independently without blocking each other', async () => {
  const h = harness(); h.plans.push('hold'); h.ratePlans.push('hold');
  await form(h); await open(h); await h.settle();
  assert.ok(h.pendingRate(), 'Rate request must be in flight');
  const txPending = h.pending.find(p => p.config.url.startsWith('/transactions/'));
  assert.ok(txPending, 'Transaction page request must be in flight');
  txPending.resolve(page([expense(9)]));
  await h.settle();
  assert.deepEqual(Array.from(list(h).props.data, item => item.id), [9]);
  h.pendingRate().resolve(rateFixture('55.000000'));
  await h.settle();
  assert.equal(rateInput(h).props.value, '55.000000');
});

test('Input password behavior is unchanged by optional trailing accessory', () => {
  const h = harness();
  h.mount(h.load('components/ui/Input.tsx').Input, { label: 'Password', secureTextEntry: true, value: 'secret', onChangeText() {}, trailingAccessory: { type: 'RefreshIcon' } });
  const input = h.find(item => item.type === 'TextInput');
  assert.equal(input.props.secureTextEntry, true);
  assert.equal(input.props.autoCapitalize, 'none');
  assert.ok(elements(h.render()).some(item => item.type === 'RefreshIcon'));
});
