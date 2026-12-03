const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements, text } = require('./finance-options-harness.cjs');

function lists(kind) {
  const calls = [];
  const event = { id: 1, vehicle: 7, category: 'maintenance', date: '2026-10-01', odometer_km: 500, description: 'Oil', financial: null };
  const target = { id: 1, vehicle: 7, name: 'Oil', due_date: '2026-10-01', odometer_km: 500, status: 'due', due_reasons: ['date'] };
  const api = { list: async input => {
    calls.push(input);
    const second = typeof input === 'string' && input.includes('page=2');
    return { count: 2, next: second ? null : `?page=2`, previous: second ? '?page=1' : null, results: [{ ...(kind === 'events' ? event : target), id: second ? 2 : 1 }] };
  } };
  const h = harness(({ react }) => ({
    'expo-router': { useLocalSearchParams: () => ({ id: '7' }), useRouter: () => ({ push() {} }), useFocusEffect: effect => react.useEffect(effect, [effect]) },
    '@/services/vehicleService': { vehicleEvents: () => api, vehicleTargets: () => api },
    '@/services/financeService': { financeService: {} },
    '@/components/ui/FAB': { FAB: 'FAB' },
    '@/components/ui/GlassCard': { GlassCard: 'GlassCard' },
    './VehicleScreen': { VehicleScreen: 'VehicleScreen', VehicleFeedback: 'VehicleFeedback' },
    './HistoryForm': { HistoryForm: 'HistoryForm' }, './FinancialDetail': { FinancialDetail: 'FinancialDetail' },
  }));
  // Mount the selected route body; focus hooks are exercised by the existing history regression suite.
  const route = h.load('components/vehicles/HistoryRoutes.tsx').HistoryRoute({ kind, mode: 'list' });
  h.mount(route.type, route.props);
  return { ...h, calls };
}

test('vehicle history keeps search and dates visible and uses a separate floating creation action', () => {
  const h = lists('events');
  assert.ok(elements(h.render()).some(item => item.type === 'TextInput' && item.props.accessibilityLabel === 'Buscar en el historial'));
  assert.ok(elements(h.render()).some(item => item.props.accessibilityLabel === 'Seleccionar rango de fechas'));
  assert.equal(elements(h.render()).some(item => item.type === 'Button' && item.props.title === 'Agregar registro'), false);
  const screen = h.find(item => item.type === 'VehicleScreen');
  assert.ok(screen.props.action, 'Creation belongs outside list filters');
  assert.match(text(h.render()), /Página\s+1/);
});

test('event type filters live in a checkbox window and apply multiple choices together', async () => {
  const h = lists('events');
  await h.settle();
  assert.equal(elements(h.render()).some(item => item.props.accessibilityLabel === 'Tipo: Mantenimiento'), false);
  h.button('Mostrar filtros').props.onPress();
  const maintenance = h.find(item => item.props.accessibilityLabel === 'Tipo: Mantenimiento');
  assert.equal(maintenance.props.accessibilityRole, 'checkbox');
  maintenance.props.onPress();
  h.button('Tipo: Combustible').props.onPress();
  assert.equal(h.button('Tipo: Mantenimiento').props.accessibilityState.checked, true);
  assert.equal(h.button('Tipo: Combustible').props.accessibilityState.checked, true);
  const count = h.calls.length;
  h.button('Aplicar filtros').props.onPress();
  await h.settle();
  assert.equal(h.calls.length, count + 1);
  assert.deepEqual(Array.from(h.calls.at(-1).filters.event_categories), ['maintenance', 'fuel']);
  assert.match(text(h.render()), /Filtros activos:.*Mantenimiento, Combustible/);
  assert.equal(elements(h.render()).some(item => item.props.accessibilityLabel === 'Tipo: Mantenimiento'), false);
  h.button('Mostrar filtros').props.onPress();
  h.button('Tipo: Combustible').props.onPress();
  h.button('Cancelar').props.onPress();
  assert.match(text(h.render()), /Filtros activos:.*Mantenimiento, Combustible/);
  h.button('Mostrar filtros').props.onPress();
  assert.equal(h.button('Tipo: Combustible').props.accessibilityState.checked, true);
});

test('maintenance uses explicit page navigation rather than accumulating with load-more', async () => {
  const h = lists('maintenance-targets');
  await h.settle();
  const next = h.find(item => item.props.accessibilityLabel === 'Página siguiente');
  next.props.onPress(); await h.settle();
  assert.equal(h.calls.length, 2);
  assert.equal(elements(h.render()).some(item => item.props.title === 'Cargar más'), false);
  assert.match(text(h.render()), /Página\s+2/);
  assert.ok(h.find(item => item.props.accessibilityLabel === 'Ver mantenimiento Oil'));
});

test('expense choices explain their effect, and automatic rate editing is secondary', async () => {
  const h = harness({ '@/components/ui/GlassCard': { GlassCard: 'GlassCard' } });
  h.ratePlans.push({ id: 1, currency: 'USD', source: 'oficial', rate: '50.000000', publication_date: '2026-10-13', provider_updated_at: '2026-10-13T04:00:00Z', fetched_at: '2026-10-13T19:00:00Z', created: false });
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  await h.settle();
  h.find(item => item.props.accessibilityLabel === 'Fecha').props.onPress();
  h.find(item => item.type === 'DatePickerBottomSheet' && item.props.isVisible).props.onSelectDate(new Date(2026, 9, 1));
  h.button('Siguiente').props.onPress();
  assert.match(text(h.render()), /No modifica tus cuentas/);
  h.find(item => item.props.accessibilityLabel === 'Vincular gasto existente').props.onPress(); await h.settle();
  assert.equal(elements(h.render()).some(item => item.props.label === 'Bs por 1 USD *'), false);
  h.find(item => item.props.accessibilityLabel === 'Revisar conversión').props.onPress();
  assert.ok(h.find(item => item.props.label === 'Bs por 1 USD *'));
});

test('summary presents a readable chart from one projected currency and preserves partial warnings', () => {
  const h = harness({ '@/components/ui/GlassCard': { GlassCard: 'GlassCard' } });
  const totals = (usd, ves) => ({ raw_totals: [], projected_totals: { usd, ves, basis: 'projected_at_snapshot_rate' } });
  h.mount(h.load('components/vehicles/VehicleSummary.tsx').SummaryContent, { summary: {
    ...totals('100.00', '5000.00'), status: 'incomplete', included_expense_count: 2, excluded_expense_count: 1, linked_expense_count: 3,
    period: { start_date: null, end_date: null, timezone: 'America/Caracas' },
    by_event_category: [{ ...totals('75.00', '3750.00'), category: 'maintenance', expense_count: 1 }, { ...totals('25.00', '1250.00'), category: 'fuel', expense_count: 1 }], by_finance_category: [],
  } });
  const bars = elements(h.render()).filter(item => item.props.accessibilityRole === 'progressbar');
  assert.equal(bars.length, 2);
  assert.equal(bars[0].props.accessibilityValue.now, 75);
  assert.match(text(h.render()), /parcial/);
  assert.match(text(h.render()), /excluidos/);
  h.button('Ver por categoría').props.onPress();
  assert.equal(elements(h.render()).filter(item => item.props.accessibilityRole === 'progressbar').length, 0);
});
