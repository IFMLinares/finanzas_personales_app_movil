const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const { harness, expense, resources, page, text } = require('./finance-options-harness.cjs');
const hash = h => createHash('sha256').update(JSON.stringify([...h.storage])).digest('hex');
const pick = h => h.find(x => x.type === 'Modal');
async function open(h, detail = false) {
  if (detail) {
    h.mount(h.load('components/vehicles/FinancialDetail.tsx').FinancialDetail, { event: { id: 12, vehicle: 7, financial: null }, onChange() {} });
    await h.settle();
    h.button('Vincular gasto existente').props.onPress();
    await h.settle();
  } else {
    h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
    await h.settle();
    h.button('Fecha').props.onPress();
    h.find(x => x.type === 'DatePickerBottomSheet' && x.props.isVisible).props.onSelectDate(new Date(2026, 9, 1));
    h.button('Siguiente').props.onPress();
    h.button('Vincular gasto existente').props.onPress();
    await h.settle();
  }
  h.button('Gasto: Seleccionar').props.onPress();
  await h.settle();
}

test('S3 independent: cancel pending picker and reopen fences the previous response', async () => {
  const h = harness();
  h.plans.push('hold', page([expense(4)]));
  await open(h, true);
  const old = h.pending.find(x => x.config.url.startsWith('/transactions/'));
  const before = hash(h);
  pick(h).props.onRequestClose();
  await h.settle();
  assert.equal(old.signal.aborted, true);
  h.button('Gasto: Seleccionar').props.onPress();
  await h.settle();
  old.resolve(page([expense(99)]));
  await h.settle();
  assert.ok(h.button('Seleccionar Expense 4'));
  assert.equal(text(h.render()).includes('Expense 99'), false);
  assert.equal(hash(h), before);
  h.button('Seleccionar Expense 4').props.onPress();
  await h.settle();
  assert.ok(h.button('Gasto: #4'));
  assert.equal(h.calls.filter(x => x.method === 'post').length, 0);
  h.button('Revisar conversión').props.onPress();
  h.find(x => x.props.label === 'Bs por 1 USD *').props.onChangeText('50,25');
  h.button('Confirmar vínculo').props.onPress();
  await h.settle();
  const post = h.calls.find(x => x.method === 'post');
  assert.equal(post.url, '/vehicles/7/events/12/link-expense/');
  const body = JSON.parse(post.data);
  assert.equal(body.expense, 4);
  assert.equal(body.ves_per_usd, '50.25');
  assert.equal(body.account, undefined);
  assert.equal(body.original_amount, undefined);
});

test('S3 independent: rejected filters have exact errors and unchanged operation storage hash', async () => {
  const h = harness();
  h.storage.set('sentinel', 'keep');
  const api = h.load('services/vehicleFinanceService.ts').vehicleFinance(7);
  const valid = { search: '', date_from: '', date_to: '', page: 1, page_size: 20 };
  for (const [patch, message] of [
    [{ page: 0 }, 'La página de gastos no es válida.'],
    [{ page_size: 11 }, 'La página de gastos no es válida.'],
    [{ date_from: '2026-10-10', date_to: '' }, 'Seleccione un rango de fechas válido.'],
    [{ date_from: '2026-10-10', date_to: '2026-10-01' }, 'Seleccione un rango de fechas válido.'],
  ]) {
    const before = hash(h);
    await assert.rejects(api.searchExpenses(resources, { ...valid, ...patch }), { message });
    assert.equal(hash(h), before);
  }
  assert.equal(h.calls.length, 0);
  h.plans.push(page([expense(1), expense(1), { ...expense(2), type: 'IN' }, { ...expense(3), amount: '0' }]));
  const result = await api.searchExpenses(resources, { ...valid, search: '  oil & filter  ', date_from: '2026-10-01', date_to: '2026-10-31', page: 2, page_size: 10 });
  assert.deepEqual(JSON.parse(JSON.stringify(result.results)), [expense(1)]);
  assert.equal(h.calls[0].url, '/transactions/?type=EX&page=2&page_size=10&search=oil+%26+filter&date_from=2026-10-01&date_to=2026-10-31');
});

test('S6 independent: delayed write, double tap, unmount and web unavailable storage stay safe', async () => {
  let finish, readFinish, latest;
  let writes = 0;
  const h = harness({ 'expo-secure-store': {
    getItemAsync: () => new Promise(resolve => { readFinish = resolve; }),
    setItemAsync: () => { writes++; return new Promise(resolve => { finish = resolve; }); },
  } });
  function Probe() { latest = h.load('hooks/useBalanceVisibility.ts').useBalanceVisibility(); return null; }
  h.mount(Probe, {});
  assert.equal(latest.visible, false);
  assert.equal(latest.ready, false);
  readFinish('visible');
  await h.settle();
  assert.equal(latest.visible, true);
  const toggle = latest.toggle;
  toggle(); toggle(); h.render();
  assert.equal(latest.visible, false);
  assert.equal(writes, 1);
  h.unmount(); finish(); await Promise.resolve();
  for (const value of [null, 'hidden', 'garbage', 'true', 'visible']) {
    const x = harness({ 'react-native': { Platform: { OS: 'web' } } }, { localStorage: { getItem: () => value, setItem() {} } });
    assert.equal(await x.load('services/balanceVisibility.ts').readBalanceVisibility(), value === 'visible');
  }
  const x = harness({ 'react-native': { Platform: { OS: 'web' } } }, { localStorage: { getItem() { throw Error('denied'); }, setItem() { throw Error('quota'); } } });
  const service = x.load('services/balanceVisibility.ts');
  await assert.rejects(service.readBalanceVisibility(), { message: 'denied' });
  await assert.rejects(service.writeBalanceVisibility(true), { message: 'quota' });
});

test('S2 independent: optional form metadata survives hide/show and failed next does not persist', async () => {
  const h = harness();
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  await h.settle();
  const before = hash(h);
  h.button('Siguiente').props.onPress(); await h.settle();
  assert.equal(hash(h), before);
  assert.equal(h.calls.filter(x => x.method === 'post').length, 0);
  h.button('Ocultar detalles opcionales').props.onPress();
  h.button('Agregar detalles opcionales').props.onPress();
  for (const [label, value] of [['Descripción (opcional)', 'Oil'], ['Taller (opcional)', 'Garage'], ['Notas (opcional)', 'Receipt'], ['Kilometraje (opcional)', '123']]) {
    h.find(x => x.props.label === label).props.onChangeText(value);
  }
  h.button('Ocultar detalles opcionales').props.onPress();
  h.button('Agregar detalles opcionales').props.onPress();
  assert.equal(h.find(x => x.props.label === 'Notas (opcional)').props.value, 'Receipt');
  h.button('Fecha').props.onPress();
  h.find(x => x.type === 'DatePickerBottomSheet' && x.props.isVisible).props.onSelectDate(new Date(2026, 9, 1));
  h.button('Siguiente').props.onPress(); h.button('Guardar').props.onPress(); await h.settle();
  const body = JSON.parse(h.calls.find(x => x.method === 'post').data);
  assert.equal(body.notes, 'Receipt');
  assert.equal(body.workshop, 'Garage');
  assert.equal(body.odometer_km, 123);
  assert.equal(body.financial.mode, 'no_cost');
});

test('S4 independent: exact mixed raw currencies and incomplete zero subtotal are retained', () => {
  const h = harness();
  const totals = { raw_totals: [{ currency: 'USD', amount: '12.3400', expense_count: 1 }, { currency: 'VES', amount: '650.0000', expense_count: 1 }], projected_totals: { usd: '25.3400', ves: '1267.0000', basis: 'projected_at_snapshot_rate' } };
  h.mount(h.load('components/vehicles/VehicleSummary.tsx').SummaryContent, { summary: { ...totals, status: 'incomplete', included_expense_count: 2, excluded_expense_count: 1, linked_expense_count: 3, period: { start_date: null, end_date: null, timezone: 'America/Caracas' }, by_event_category: [{ ...totals, category: 'fuel', expense_count: 2 }], by_finance_category: [] } });
  assert.match(text(h.render()), /USD 25,34/);
  assert.match(text(h.render()), /Bs 1\.267,00/);
  assert.match(text(h.render()), /Totales y desgloses parciales: 1 gastos excluidos por datos incompatibles\. Un subtotal cero no significa ausencia de gastos\./);
  h.button('Ver importes por moneda').props.onPress();
  assert.match(text(h.render()), /USD 12,34/);
  assert.match(text(h.render()), /Bs 650,00/);
  assert.equal(totals.projected_totals.usd, '25.3400');
  const percentage = h.load('utils/vehicleSummaryChart.ts').summaryPercentage;
  for (const [value, total, expected] of [['0', '0', 0], ['1', '4', 25], ['0.1', '0.3', 33.33]]) assert.equal(percentage(value, total), expected);
});

test('S1/S5 independent: visible controls change request filters and replace pages; maintenance trusts server status', async () => {
  for (const kind of ['events', 'maintenance-targets']) {
    const calls = [];
    const item = kind === 'events'
      ? { id: 1, vehicle: 7, category: 'maintenance', date: '2026-10-01', odometer_km: 12, financial: null }
      : { id: 1, vehicle: 7, name: 'Oil', due_date: '2000-01-01', odometer_km: 12, status: 'upcoming', due_reasons: [] };
    const api = { list: async query => {
      calls.push(query);
      const number = typeof query === 'string' || query?.link ? 2 : 1;
      return { count: 40, next: number === 1 ? '?page=2' : null, previous: number === 1 ? null : '?page=1', results: [{ ...item, id: number }] };
    } };
    const h = harness(({ react }) => ({
      'expo-router': { useLocalSearchParams: () => ({ id: '7' }), useRouter: () => ({ push() {} }), useFocusEffect: effect => react.useEffect(effect, [effect]) },
      '@/services/vehicleService': { vehicleEvents: () => api, vehicleTargets: () => api },
      '@/services/financeService': { financeService: {} }, '@/components/ui/FAB': { FAB: 'FAB' },
      './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' },
      './HistoryForm': { HistoryForm: 'HistoryForm' }, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
    }));
    const route = h.load('components/vehicles/HistoryRoutes.tsx').HistoryRoute({ kind, mode: 'list' });
    h.mount(route.type, route.props); await h.settle();
    if (kind === 'events') {
      h.button('Buscar en el historial').props.onChangeText('oil'); await h.settle();
      assert.equal(calls.at(-1).filters.search, 'oil');
      h.button('Seleccionar rango de fechas').props.onPress();
      h.find(x => x.type === 'DateFilterBottomSheet' && x.props.isVisible).props.onSelectRange('2026-10-01', '2026-10-31');
      await h.settle(); assert.equal(calls.at(-1).filters.start_date, '2026-10-01');
    } else assert.match(text(h.render()), /Próximo/);
    h.button('Página siguiente').props.onPress(); await h.settle();
    assert.match(text(h.render()), /Página\s+2/);
    assert.ok(h.find(x => x.type === 'VehicleScreen').props.action);
  }
});

test('S6 independent: Home renders no requested amounts until hydration and masks all three on hide', async () => {
  let finish;
  const h = harness({
    'expo-secure-store': { getItemAsync: () => new Promise(resolve => { finish = resolve; }), setItemAsync: async () => {} },
    '@tanstack/react-query': { useQueryClient: () => ({}), useQuery: ({ queryKey }) => ({ data: ({ dashboardSummary: { balances: { USD: 12345.67 }, monthly_stats: { income_usd: 765.43 } }, accounts: [{ id: 1, name: 'Cash', balance: '9876.54', currency_detail: { code: 'USD', symbol: '$' } }], recentTransactions: [], expenseTemplates: [], categories: [] })[queryKey[0]], isLoading: false, refetch() {} }) },
    '@/services/financeService': { financeService: {} }, '@/services/automationService': { automationService: {} },
    '@/components/ui/FAB': { FAB: 'FAB' }, '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
    '@/components/ui/BackgroundAura': { BackgroundAura: 'BackgroundAura' }, '@/components/ui/FixedExpenseWidget': { FixedExpenseWidget: 'FixedExpenseWidget' },
    'expo-linear-gradient': { LinearGradient: 'LinearGradient' },
  });
  h.mount(h.load('app/(tabs)/index.tsx').default, {});
  assert.doesNotMatch(text(h.render()), /12\.345,67|9\.876,54|765,43/);
  await h.settle(); assert.doesNotMatch(text(h.render()), /12\.345,67|9\.876,54|765,43/);
  finish('visible'); await h.settle();
  for (const amount of ['12.345,67', '9.876,54', '765,43']) assert.ok(text(h.render()).includes(amount));
  h.button('Ocultar importes').props.onPress();
  assert.doesNotMatch(text(h.render()), /12\.345,67|9\.876,54|765,43/);
});

test('S6 independent: failed reads and writes report exact private errors', async () => {
  for (const mode of ['read', 'write', 'malformed']) {
    let value;
    const h = harness({ 'expo-secure-store': {
      getItemAsync: async () => { if (mode === 'read') throw Error('offline'); return mode === 'malformed' ? 'unexpected' : 'visible'; },
      setItemAsync: async () => { throw Error('quota'); },
    } });
    function Probe() { value = h.load('hooks/useBalanceVisibility.ts').useBalanceVisibility(); return null; }
    h.mount(Probe, {}); await h.settle();
    if (mode === 'write') {
      assert.equal(value.visible, true); value.toggle(); await h.settle();
      assert.equal(value.error, 'No se pudo guardar tu preferencia. Los importes están ocultos por ahora; vuelve a intentarlo antes de salir.');
    }
    if (mode === 'read') assert.equal(value.error, 'No se pudo leer tu preferencia. Los importes siguen ocultos.');
    assert.equal(value.visible, false);
    assert.equal(value.ready, true);
    assert.equal(value.saving, false);
    h.unmount();
  }
});

test('S3 independent: a filtered-away selection remains valid after cancel', async () => {
  const h = harness(); h.plans.push(page([expense(4)])); await open(h, true);
  h.button('Seleccionar Expense 4').props.onPress(); await h.settle();
  h.plans.push(page([]), page([])); h.button('Gasto: #4').props.onPress(); await h.settle();
  h.button('Buscar gastos').props.onChangeText('unrelated'); await h.settle();
  pick(h).props.onRequestClose(); await h.settle();
  assert.ok(h.button('Gasto: #4'));
  h.button('Revisar conversión').props.onPress();
  h.find(x => x.props.label === 'Bs por 1 USD *').props.onChangeText('50');
  h.button('Confirmar vínculo').props.onPress(); await h.settle();
  const posts = h.calls.filter(x => x.method === 'post');
  assert.equal(posts.length, 1);
  assert.equal(JSON.parse(posts[0].data).expense, 4);
});
