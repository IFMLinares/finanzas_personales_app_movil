import React, { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { SelectModal } from '@/components/ui/SelectModal';
import { VehicleFeedback, VehicleScreen } from './VehicleScreen';
import { useVehicleProfile, useVehicleRequest } from '@/hooks/useVehicleRequest';
import { vehicleFinance } from '@/services/vehicleFinanceService';
import { parseVehicleId } from '@/utils/vehicleProfiles';
import { EventCategory, eventLabels } from '@/utils/vehicleHistory';
import { FinanceCategory, formatMoneyAmount, SummaryFilterDraft, summaryMessage, SummaryTotals, VehicleSummary } from '@/utils/vehicleFinance';
import { summaryPercentage } from '@/utils/vehicleSummaryChart';

function projectedTotals(totals: SummaryTotals, partial: boolean) {
  return <>
    <Typography weight="bold">{partial ? 'Totales parciales' : 'Totales'} con tasa registrada</Typography>
    <Typography>{formatMoneyAmount(totals.projected_totals.usd, 'USD')} · {formatMoneyAmount(totals.projected_totals.ves, 'VES')}</Typography>
  </>;
}
function rawTotals(totals: SummaryTotals, partial: boolean) {
  return <>
    <Typography variant="caption">Importes actuales por moneda de cuenta (sin sumar monedas distintas):</Typography>
    {totals.raw_totals.map(raw => <Typography key={raw.currency}>{formatMoneyAmount(raw.amount, raw.currency)} · {raw.expense_count} gastos{partial ? ' · parcial' : ''}</Typography>)}
  </>;
}
export function SummaryContent({ summary, filterSummary }: { summary: VehicleSummary; filterSummary?: string }) {
  const partial = summary.status === 'incomplete';
  const [breakdown, setBreakdown] = useState<'event' | 'finance'>('event');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const groups = breakdown === 'event' ? summary.by_event_category : summary.by_finance_category;
  return <>
    <Typography>{summaryMessage(summary)}</Typography>
    <GlassCard intensity="high" className="p-6 gap-3 border border-white/10">
      <Typography variant="caption" className="text-gray-400">{summary.period.start_date || summary.period.end_date ? `${summary.period.start_date || 'Sin inicio'} — ${summary.period.end_date || 'Sin fin'}` : 'Todo el período'}</Typography>
      {!!filterSummary && <Typography variant="caption">{filterSummary}</Typography>}
      <Typography weight="bold">{partial ? 'Totales parciales' : 'Totales'} con tasa registrada</Typography>
      <Typography variant="h2" weight="bold">{formatMoneyAmount(summary.projected_totals.usd, 'USD')}</Typography>
      <Typography className="text-gray-400">Equivalente a {formatMoneyAmount(summary.projected_totals.ves, 'VES')}</Typography>
      <View className="flex-row flex-wrap gap-4 pt-3 border-t border-white/10">
        <View><Typography variant="h3" weight="bold">{summary.included_expense_count}</Typography><Typography variant="caption">Incluidos</Typography></View>
        <View><Typography variant="h3" weight="bold" className={summary.excluded_expense_count ? 'text-amber-400' : 'text-gray-400'}>{summary.excluded_expense_count}</Typography><Typography variant="caption">Excluidos</Typography></View>
        <View><Typography variant="h3" weight="bold">{summary.linked_expense_count}</Typography><Typography variant="caption">Vinculados</Typography></View>
      </View>
    </GlassCard>
    <Typography variant="caption">Fecha actual de la transacción en Finanzas ({summary.period.timezone}); no fecha del historial. Los cambios en Finanzas se reflejan al actualizar.</Typography>
    <Button title={detailsOpen ? 'Ocultar importes por moneda' : 'Ver importes por moneda'} variant="outline" accessibilityState={{ expanded: detailsOpen }} onPress={() => setDetailsOpen(value => !value)} />
    {detailsOpen && <GlassCard className="p-4 gap-1">{rawTotals(summary, partial)}</GlassCard>}
    <Typography weight="bold">Desglose por {breakdown === 'event' ? 'tipo' : 'categoría'}{partial ? ' (parcial)' : ''}</Typography>
    <Typography variant="caption" className="text-gray-400">Distribución del total en USD con la tasa registrada{partial ? ' · datos parciales' : ''}. Los valores en Bs son su equivalente, no un gasto adicional.</Typography>
    <Button title={breakdown === 'event' ? 'Ver por categoría' : 'Ver por tipo'} variant="outline" onPress={() => setBreakdown(value => value === 'event' ? 'finance' : 'event')} />
    {!groups.length && <Typography variant="caption">No hay datos para este desglose.</Typography>}
    {groups.map((group, index) => {
      const label = 'category' in group ? eventLabels[group.category] : group.label;
      const share = summaryPercentage(group.projected_totals.usd, summary.projected_totals.usd);
      const color = ['#465fff', '#14b8a6', '#f59e0b', '#a78bfa', '#f43f5e'][index % 5];
      return <GlassCard key={'category' in group ? group.category : group.category_id} intensity="low" className="p-4 gap-3 border border-white/10">
      <View className="flex-row items-center justify-between gap-3"><Typography weight="semibold" className="flex-1">{label} · {group.expense_count} gastos</Typography><Typography weight="bold">{share}%</Typography></View>
      <View accessibilityRole="progressbar" accessibilityLabel={`${label}: proporción del total en USD${partial ? ' parcial' : ''}`} accessibilityValue={{ min: 0, max: 100, now: share }} className="h-3 rounded-full bg-white/10 overflow-hidden"><View style={{ width: `${share}%`, backgroundColor: color }} className="h-full rounded-full" /></View>
      {projectedTotals(group, partial)}
      {detailsOpen && rawTotals(group, partial)}
    </GlassCard>;
    })}
  </>;
}
export function SummaryScreen({ parent }: { parent: number }) {
  const api = useMemo(() => vehicleFinance(parent), [parent]);
  const [draft, setDraft] = useState<SummaryFilterDraft>({ period: 'all' });
  const applied = useRef<SummaryFilterDraft>({ period: 'all' });
  const [summary, setSummary] = useState<VehicleSummary | null>(null);
  const [categories, setCategories] = useState<FinanceCategory[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selecting, setSelecting] = useState<'period' | 'event' | 'finance' | null>(null);
  const { run, reset, loading, error, inaccessible } = useVehicleRequest();
  const options = useVehicleRequest();
  const load = useCallback((filters: SummaryFilterDraft, onSuccess?: () => void) => {
    setSummary(null);
    void run(signal => api.summary(filters, signal), result => { applied.current = { ...filters }; setSummary(result); onSuccess?.(); });
  }, [api, run]);
  const refresh = useCallback(() => { reset(); load(applied.current); }, [load, reset]);
  // Focus refreshes the last applied filters, not an unsubmitted or invalid draft.
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  const openFilters = () => { setDraft({ ...applied.current }); setFiltersOpen(true); };
  const closeFilters = () => { setDraft({ ...applied.current }); setSelecting(null); setFiltersOpen(false); };
  const selectedPeriod = { all: 'Todo el período', month: 'Mes', custom: 'Fechas personalizadas' }[draft.period];
  const selectedEvent = draft.event_category ? eventLabels[draft.event_category] : 'Todos';
  const selectedFinance = categories.find(category => category.id === draft.finance_category)?.name || (draft.finance_category ? `#${draft.finance_category}` : 'Todas');
  const selectOptions = selecting === 'period'
    ? [{ id: 'all', label: 'Todo el período' }, { id: 'month', label: 'Mes' }, { id: 'custom', label: 'Fechas personalizadas' }]
    : selecting === 'event'
      ? [{ id: 'all', label: 'Todos' }, ...(Object.keys(eventLabels) as EventCategory[]).map(category => ({ id: category, label: eventLabels[category] }))]
      : [{ id: 'all', label: 'Todas' }, ...categories.map(category => ({ id: category.id, label: category.name }))];
  const hasAppliedFilters = applied.current.period !== 'all' || !!applied.current.event_category || applied.current.finance_category != null;
  const filterSummary = `Tipo: ${applied.current.event_category ? eventLabels[applied.current.event_category] : 'Todos'} · Categoría: ${categories.find(category => category.id === applied.current.finance_category)?.name || (applied.current.finance_category ? `#${applied.current.finance_category}` : 'Todas')}`;
  return <VehicleScreen title="Resumen de gastos" refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}>
    <Button title={filtersOpen ? 'Ocultar filtros' : 'Mostrar filtros'} variant="outline" accessibilityState={{ expanded: filtersOpen }} disabled={loading} onPress={filtersOpen ? closeFilters : openFilters} />
    {filtersOpen && <>
      <Button title={`Período: ${selectedPeriod}`} variant="outline" disabled={loading} onPress={() => setSelecting('period')} />
      {draft.period === 'month' && <Input label="Mes (AAAA-MM)" value={draft.month || ''} editable={!loading} onChangeText={month => setDraft({ ...draft, month })} />}
      {draft.period === 'custom' && <>
        <Input label="Inicio (AAAA-MM-DD)" value={draft.start || ''} editable={!loading} onChangeText={start => setDraft({ ...draft, start })} />
        <Input label="Fin (AAAA-MM-DD)" value={draft.end || ''} editable={!loading} onChangeText={end => setDraft({ ...draft, end })} />
      </>}
      <Button title={`Tipo de registro: ${selectedEvent}`} variant="outline" disabled={loading} onPress={() => setSelecting('event')} />
      <Button title={`Categoría financiera: ${selectedFinance}`} variant="outline" disabled={loading || options.loading} onPress={() => void options.run(signal => api.resources(signal), resources => { setCategories(resources.categories); setSelecting('finance'); })} />
      <Button title="Aplicar filtros" disabled={loading} onPress={() => load(draft, () => { setSelecting(null); setFiltersOpen(false); })} />
    </>}
    <SelectModal title={selecting === 'period' ? 'Período' : selecting === 'event' ? 'Tipo de registro' : 'Categoría financiera'} isVisible={selecting !== null} options={selectOptions} onClose={() => setSelecting(null)} onSelect={option => {
      if (selecting === 'period') setDraft({ ...draft, period: option.id as SummaryFilterDraft['period'] });
      else if (selecting === 'event') setDraft({ ...draft, event_category: option.id === 'all' ? '' : option.id as EventCategory });
      else setDraft({ ...draft, finance_category: option.id === 'all' ? null : Number(option.id) });
      setSelecting(null);
    }} />
    <VehicleFeedback error={options.error} />
    {hasAppliedFilters && !filtersOpen && <Button title="Limpiar filtros aplicados" variant="outline" disabled={loading} onPress={() => load({ period: 'all' })} />}
    <VehicleFeedback loading={loading} error={error} retry={() => load(applied.current)} />
    {loading && <Button title="Cancelar consulta" variant="outline" onPress={reset} />}
    {summary && !inaccessible && <SummaryContent summary={summary} filterSummary={filterSummary} />}
    <Button title="Actualizar resumen" variant="outline" disabled={loading} onPress={refresh} />
  </VehicleScreen>;
}
function SummaryGuard({ parent }: { parent: number }) {
  const { profile, loading, error, refresh } = useVehicleProfile(parent);
  if (profile) return <SummaryScreen parent={parent} />;
  return <VehicleScreen title="Resumen de gastos"><VehicleFeedback loading={loading} error={error} retry={refresh} /></VehicleScreen>;
}
export function VehicleSummaryRoute() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const parent = parseVehicleId(params.id);
  return parent === null
    ? <VehicleScreen title="Resumen de gastos"><VehicleFeedback error="El identificador del vehículo no es válido." /></VehicleScreen>
    : <SummaryGuard key={parent} parent={parent} />;
}
