const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, expense, page, elements } = require('./finance-options-harness.cjs');
const gets = h => h.calls.filter(call => call.url.startsWith('/transactions/'));
const ids = h => elements(h.render()).filter(item => /^Seleccionar Expense \d+$/.test(item.props.accessibilityLabel || '')).map(item => Number(item.props.accessibilityLabel.match(/\d+$/)[0]));

async function open(h) {
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  await h.settle();
  h.button('Fecha').props.onPress();
  h.find(item => item.type === 'DatePickerBottomSheet' && item.props.isVisible).props.onSelectDate(new Date(2026, 9, 1));
  h.button('Siguiente').props.onPress();
  h.button('Vincular gasto existente').props.onPress();
  await h.settle();
  assert.equal(gets(h).length, 0);
  h.button('Gasto: Seleccionar').props.onPress();
  await h.settle();
}

test('full-screen expense picker shares history query names, resets pages on search/dates/size, and never accumulates rows', async () => {
  const h = harness();
  h.plans.push(page([expense(1)], '?type=EX&page=2'), page([expense(2)]), page([expense(3)]), page([expense(4)]), page([expense(5)]));
  await open(h);
  assert.equal(h.find(item => item.type === 'Modal').props.presentationStyle, 'fullScreen');
  h.button('Página siguiente').props.onPress(); await h.settle();
  assert.deepEqual(ids(h), [2]);
  assert.equal(new URLSearchParams(gets(h).at(-1).url.split('?')[1]).get('page'), '2');
  h.button('Buscar gastos').props.onChangeText('aceite & filtro'); await h.settle();
  let query = new URLSearchParams(gets(h).at(-1).url.split('?')[1]);
  assert.equal(query.get('search'), 'aceite & filtro'); assert.equal(query.get('page'), '1'); assert.equal(query.get('type'), 'EX');
  h.button('Filtrar gastos por fecha').props.onPress();
  h.find(item => item.type === 'DateFilterBottomSheet' && item.props.isVisible).props.onSelectRange('2026-10-01', '2026-10-31'); await h.settle();
  query = new URLSearchParams(gets(h).at(-1).url.split('?')[1]);
  assert.equal(query.get('date_from'), '2026-10-01'); assert.equal(query.get('date_to'), '2026-10-31');
  h.button('10 registros por página').props.onPress(); await h.settle();
  query = new URLSearchParams(gets(h).at(-1).url.split('?')[1]);
  assert.equal(query.get('page_size'), '10'); assert.equal(query.get('page'), '1');
  assert.deepEqual(ids(h), [5]);
});

test('changing a filter aborts the obsolete request, removes stale rows and fences late responses', async () => {
  const h = harness(); h.plans.push('hold', page([expense(2)])); await open(h);
  const old = h.pending.find(item => item.config.url.startsWith('/transactions/'));
  h.button('Buscar gastos').props.onChangeText('nuevo'); await h.settle();
  assert.equal(old.signal.aborted, true);
  old.resolve(page([expense(99)])); await h.settle();
  assert.deepEqual(ids(h), [2]);
  h.button('Seleccionar Expense 2').props.onPress(); await h.settle();
  assert.equal(elements(h.render()).some(item => item.type === 'Modal'), false);
  assert.ok(h.button('Gasto: #2'));
});

test('invalid expense dates are rejected before transport without changing stored operations', async () => {
  const h = harness();
  const api = h.load('services/vehicleFinanceService.ts').vehicleFinance(7);
  const before = JSON.stringify([...h.storage]);
  for (const dates of [{ date_from: '2026-02-30', date_to: '2026-03-01' }, { date_from: '2026-10-31', date_to: '2026-10-01' }, { date_from: '2026-10-01', date_to: '' }]) {
    await assert.rejects(api.searchExpenses({ accounts: [], categories: [] }, { search: '', page: 1, page_size: 20, ...dates }));
  }
  assert.equal(gets(h).length, 0);
  assert.equal(JSON.stringify([...h.storage]), before);
});
