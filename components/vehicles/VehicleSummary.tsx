import React, { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl } from 'react-native';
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
import { FinanceCategory, formatMoney, SummaryFilterDraft, summaryMessage, SummaryTotals, VehicleSummary } from '@/utils/vehicleFinance';

function totalsContent(totals: SummaryTotals, partial: boolean) {
  return <>
    <Typography weight="bold">{partial ? 'Totales parciales' : 'Totales'} con tasa registrada</Typography>
    <Typography>{formatMoney(totals.projected_totals.usd, 'USD')} · {formatMoney(totals.projected_totals.ves, 'VES')}</Typography>
    <Typography variant="caption">Importes actuales por moneda de cuenta (sin sumar monedas distintas):</Typography>
    {totals.raw_totals.map(raw => <Typography key={raw.currency}>{formatMoney(raw.amount, raw.currency)} · {raw.expense_count} gastos{partial ? ' · parcial' : ''}</Typography>)}
  </>;
}
export function SummaryContent({ summary }: { summary: VehicleSummary }) {
  const partial = summary.status === 'incomplete';
  return <>
    <Typography>{summaryMessage(summary)}</Typography>
    <Typography>Incluidos: {summary.included_expense_count} · Excluidos: {summary.excluded_expense_count} · Vinculados: {summary.linked_expense_count}</Typography>
    <Typography>Período aplicado: {summary.period.start_date || 'Sin inicio'} — {summary.period.end_date || 'Sin fin'}</Typography>
    <Typography variant="caption">Fecha actual de la transacción en Finanzas ({summary.period.timezone}); no fecha del historial. Los cambios en Finanzas se reflejan al actualizar.</Typography>
    <GlassCard className="p-5 gap-2">{totalsContent(summary, partial)}</GlassCard>
    <Typography weight="bold">Por tipo de registro{partial ? ' (parcial)' : ''}</Typography>
    {summary.by_event_category.map(group => <GlassCard key={group.category} className="p-5 gap-2">
      <Typography>{eventLabels[group.category]} · {group.expense_count} gastos</Typography>{totalsContent(group, partial)}
    </GlassCard>)}
    <Typography weight="bold">Por categoría financiera{partial ? ' (parcial)' : ''}</Typography>
    {summary.by_finance_category.map(group => <GlassCard key={group.category_id} className="p-5 gap-2">
      <Typography>{group.label} · {group.expense_count} gastos</Typography>{totalsContent(group, partial)}
    </GlassCard>)}
  </>;
}
export function SummaryScreen({ parent }: { parent: number }) {
  const api = useMemo(() => vehicleFinance(parent), [parent]);
  const [draft, setDraft] = useState<SummaryFilterDraft>({ period: 'all' });
  const applied = useRef<SummaryFilterDraft>({ period: 'all' });
  const [summary, setSummary] = useState<VehicleSummary | null>(null);
  const [categories, setCategories] = useState<FinanceCategory[]>([]);
  const [selecting, setSelecting] = useState(false);
  const { run, reset, loading, error, inaccessible } = useVehicleRequest();
  const options = useVehicleRequest();
  const load = useCallback((filters: SummaryFilterDraft) => {
    setSummary(null);
    void run(signal => api.summary(filters, signal), result => { applied.current = filters; setSummary(result); });
  }, [api, run]);
  const refresh = useCallback(() => { reset(); load(applied.current); }, [load, reset]);
  // Focus refreshes the last applied filters, not an unsubmitted or invalid draft.
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  return <VehicleScreen title="Resumen de gastos" refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}>
    {(['all', 'month', 'custom'] as const).map(period => <Button key={period} title={{ all: 'Todo el período', month: 'Mes', custom: 'Fechas personalizadas' }[period]} variant={draft.period === period ? 'primary' : 'outline'} disabled={loading} onPress={() => setDraft({ ...draft, period })} />)}
    {draft.period === 'month' && <Input label="Mes (AAAA-MM)" value={draft.month || ''} editable={!loading} onChangeText={month => setDraft({ ...draft, month })} />}
    {draft.period === 'custom' && <>
      <Input label="Inicio (AAAA-MM-DD)" value={draft.start || ''} editable={!loading} onChangeText={start => setDraft({ ...draft, start })} />
      <Input label="Fin (AAAA-MM-DD)" value={draft.end || ''} editable={!loading} onChangeText={end => setDraft({ ...draft, end })} />
    </>}
    <Button title="Todos los tipos de registro" variant={!draft.event_category ? 'primary' : 'outline'} disabled={loading} onPress={() => setDraft({ ...draft, event_category: '' })} />
    {(Object.keys(eventLabels) as EventCategory[]).map(category => <Button key={category} title={eventLabels[category]} variant={draft.event_category === category ? 'primary' : 'outline'} disabled={loading} onPress={() => setDraft({ ...draft, event_category: category })} />)}
    <Button title={`Categoría financiera: ${categories.find(category => category.id === draft.finance_category)?.name || 'Todas'}`} variant="outline" disabled={loading || options.loading} onPress={() => void options.run(signal => api.resources(signal), resources => { setCategories(resources.categories); setSelecting(true); })} />
    <SelectModal title="Categoría financiera" isVisible={selecting} options={[{ id: 'all', label: 'Todas' }, ...categories.map(category => ({ id: category.id, label: category.name }))]} onClose={() => setSelecting(false)} onSelect={option => { setDraft({ ...draft, finance_category: option.id === 'all' ? null : Number(option.id) }); setSelecting(false); }} />
    <VehicleFeedback error={options.error} />
    <Button title="Aplicar filtros" disabled={loading} onPress={() => load(draft)} />
    <VehicleFeedback loading={loading} error={error} retry={() => load(draft)} />
    {loading && <Button title="Cancelar consulta" variant="outline" onPress={reset} />}
    {summary && !inaccessible && <SummaryContent summary={summary} />}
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
