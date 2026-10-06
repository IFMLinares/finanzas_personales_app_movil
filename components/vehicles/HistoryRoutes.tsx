import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import { DateFilterBottomSheet } from '@/components/ui/DateFilterBottomSheet';
import { SelectModal } from '@/components/ui/SelectModal';
import { VehicleFeedback, VehicleScreen } from './VehicleScreen';
import { HistoryForm } from './HistoryForm';
import { FinancialDetail } from './FinancialDetail';
import { useVehicleProfile, useVehicleRequest } from '@/hooks/useVehicleRequest';
import { parseVehicleId } from '@/utils/vehicleProfiles';
import { eventLabels, EventCategory, financialNote, MaintenanceTarget, targetStatus, VehicleEvent, VehicleHistoryFilters, vehicleHistoryFilters } from '@/utils/vehicleHistory';
import { HistoryKind, HistoryPage } from '@/services/vehicleHistoryApi';
import { vehicleEvents, vehicleTargets } from '@/services/vehicleService';
import { Account, Category, financeService } from '@/services/financeService';
import { formatMoney } from '@/utils/vehicleFinance';

type RecordItem = VehicleEvent | MaintenanceTarget;
type Mode = 'list' | 'create' | 'detail' | 'edit';
function useHistoryApi(parent: number, kind: HistoryKind) {
  return useMemo(() => kind === 'events' ? vehicleEvents(parent) : vehicleTargets(parent), [parent, kind]);
}
function RecordContent({ item }: { item: RecordItem }) {
  if ('category' in item) return <>
    <Typography weight="bold">{eventLabels[item.category]}</Typography>
    <Typography>Fecha: {item.date}</Typography>
    <Typography>Kilometraje: {item.odometer_km === null ? 'Sin registrar' : `${item.odometer_km} km`}</Typography>
    {!!item.description && <Typography>{item.description}</Typography>}
    {!!item.workshop && <Typography>Taller: {item.workshop}</Typography>}
    {!!item.notes && <Typography>Notas: {item.notes}</Typography>}
    {item.category === 'fuel' && <Typography>{item.liters} litros · Tanque lleno: {item.full_tank === null ? 'Sin especificar' : item.full_tank ? 'Sí' : 'No'}</Typography>}
    <Typography variant="caption">{financialNote(item)}</Typography>
  </>;
  return <>
    <Typography weight="bold">{item.name}</Typography>
    <Typography>Fecha objetivo: {item.due_date || 'Sin especificar'}</Typography>
    <Typography>Kilometraje objetivo: {item.odometer_km === null ? 'Sin especificar' : `${item.odometer_km} km`}</Typography>
    <Typography>{targetStatus(item)}</Typography>
  </>;
}

function CompactHistoryRow({ item }: { item: VehicleEvent }) {
  const financial = item.financial;
  const financialText = !financial ? 'Sin gasto'
    : financial.status === 'unlinked' ? 'Gasto desvinculado'
      : financial.status === 'expense_deleted' ? 'Gasto eliminado'
        : financial.status === 'incompatible_expense' ? 'Gasto incompatible'
          : financial.status === 'linked' && financial.live_expense
            ? formatMoney(financial.live_expense.amount, financial.live_expense.currency)
            : financial.status === 'linked' ? 'Gasto vinculado · importe no disponible' : 'Asociación financiera registrada';
  return <GlassCard className="p-4 flex-row items-center border border-white/5" intensity="low">
    <View className="w-11 h-11 rounded-2xl bg-brand-500/10 items-center justify-center mr-3">
      <Ionicons name="car-sport-outline" size={20} color="#465fff" />
    </View>
    <View className="flex-1 gap-1">
      <Typography weight="bold">{eventLabels[item.category]} · {item.date}</Typography>
      <Typography variant="caption">{item.odometer_km === null ? 'Sin kilometraje' : `${item.odometer_km} km`} · {financialText}</Typography>
      {!!item.description && <Typography numberOfLines={1}>{item.description}</Typography>}
    </View>
    <Ionicons name="chevron-forward" size={18} color="#64748b" accessibilityElementsHidden />
  </GlassCard>;
}

const emptyHistoryFilters: VehicleHistoryFilters = { expense_link: 'all', page_size: 20 };

function EventHistoryList({ parent }: { parent: number }) {
  const router = useRouter();
  const api = useMemo(() => vehicleEvents(parent), [parent]);
  const [page, setPage] = useState<HistoryPage<VehicleEvent> | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [draft, setDraft] = useState<VehicleHistoryFilters>(emptyHistoryFilters);
  const applied = useRef<VehicleHistoryFilters>(emptyHistoryFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [selecting, setSelecting] = useState<'expense' | 'account' | 'finance' | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [draftError, setDraftError] = useState('');
  const [failed, setFailed] = useState<{ filters: VehicleHistoryFilters; link?: string; page: number; apply?: boolean }>();
  const { run, reset, loading, error, inaccessible } = useVehicleRequest();
  const resources = useVehicleRequest();

  const load = useCallback((filters: VehicleHistoryFilters, link?: string, targetPage = 1, apply = false) => {
    reset();
    setFailed({ filters, link, page: targetPage, apply });
    void run(async signal => {
      try {
        return await api.list({ filters, link }, signal);
      } catch (cause) {
        const status = (cause as { response?: { status?: number } })?.response?.status;
        if (!signal.aborted && (status === 403 || status === 404)) setPage(null);
        throw cause;
      }
    }, result => {
      if (apply) applied.current = { ...filters };
      setPage(result);
      setPageNumber(targetPage);
      setFailed(undefined);
      if (apply) {
        setDraft({ ...filters });
        setFiltersOpen(false);
      }
    });
  }, [api, reset, run]);
  const refresh = useCallback(() => load(applied.current), [load]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  useFocusEffect(useCallback(() => () => {
    setSelecting(null);
    setDateOpen(false);
  }, []));

  const dismissResourceSelectors = () => {
    resources.reset();
    setSelecting(null);
    setDateOpen(false);
  };

  const applyDraft = () => {
    try {
      const filters = vehicleHistoryFilters(draft);
      setDraftError('');
      dismissResourceSelectors();
      load(filters, undefined, 1, true);
    } catch (cause) {
      setDraftError(cause instanceof Error ? cause.message : 'Revise los filtros.');
    }
  };
  const clearFilters = () => {
    const filters = { ...emptyHistoryFilters };
    setDraft(filters);
    setDraftError('');
    dismissResourceSelectors();
    load(filters, undefined, 1, true);
  };
  const openFilters = () => {
    setDraft({ ...applied.current });
    setDraftError('');
    setFiltersOpen(true);
  };
  const cancelFilters = () => {
    reset();
    dismissResourceSelectors();
    setFailed(undefined);
    setDraft({ ...applied.current });
    setDraftError('');
    setFiltersOpen(false);
  };
  const loadResources = (selector: 'account' | 'finance') => {
    if (accounts.length || categories.length) {
      setSelecting(selector);
      return;
    }
    void resources.run(async signal => {
      const [ownedAccounts, ownedCategories] = await Promise.all([
        financeService.getAccounts(signal), financeService.getCategories(signal),
      ]);
      return { accounts: ownedAccounts, categories: ownedCategories.filter(category => category.type === 'EX') };
    }, value => {
      setAccounts(value.accounts);
      setCategories(value.categories);
      setSelecting(selector);
    });
  };
  const selectedAccount = accounts.find(item => Number(item.id) === draft.account)?.name || (draft.account ? `#${draft.account}` : 'Todas');
  const selectedCategory = categories.find(item => Number(item.id) === draft.finance_category)?.name || (draft.finance_category ? `#${draft.finance_category}` : 'Todas');
  const linkLabel = draft.expense_link === 'linked' ? 'Con gasto vinculado' : draft.expense_link === 'unlinked' ? 'Sin gasto vinculado' : 'Todos';
  const hasAppliedFilters = applied.current.expense_link === 'linked'
    || applied.current.expense_link === 'unlinked'
    || Object.entries(applied.current).some(([key, value]) => key !== 'page_size' && key !== 'expense_link' && value != null && value !== '' && value !== 'all');
  const totalPages = Math.max(1, Math.ceil((page?.count || 0) / (applied.current.page_size || 20)));
  const options = selecting === 'expense'
    ? [{ id: 'all', label: 'Todos' }, { id: 'linked', label: 'Con gasto vinculado' }, { id: 'unlinked', label: 'Sin gasto vinculado' }]
    : selecting === 'account'
      ? [{ id: 'all', label: 'Todas' }, ...accounts.map(item => ({ id: item.id, label: item.name }))]
      : [{ id: 'all', label: 'Todas' }, ...categories.map(item => ({ id: item.id, label: item.name }))];
  const appliedSummary = [
    applied.current.search && `Texto: ${applied.current.search}`,
    applied.current.start_date && `${applied.current.start_date} — ${applied.current.end_date}`,
    applied.current.event_category && eventLabels[applied.current.event_category],
    applied.current.expense_link === 'linked' && 'Con gasto vinculado',
    applied.current.expense_link === 'unlinked' && 'Sin gasto vinculado',
    applied.current.account && `Cuenta #${applied.current.account}`,
    applied.current.finance_category && `Categoría #${applied.current.finance_category}`,
  ].filter(Boolean).join(' · ');

  return <VehicleScreen title="Historial" refreshControl={<RefreshControl refreshing={loading && !!page} onRefresh={refresh} />}>
    {!inaccessible && <Button title="Agregar registro" disabled={loading} onPress={() => router.push({ pathname: '/vehicles/[id]/history/create', params: { id: parent } })} />}
    <Button title={filtersOpen ? 'Ocultar filtros' : 'Mostrar filtros'} variant="outline" accessibilityState={{ expanded: filtersOpen }} onPress={filtersOpen ? cancelFilters : openFilters} />
    {hasAppliedFilters && !filtersOpen && <Typography variant="caption">Filtros activos: {appliedSummary}</Typography>}
    {filtersOpen && <GlassCard className="p-4 gap-4">
      <Typography weight="bold">Buscar en el historial</Typography>
      <View className="flex-row items-center bg-white/5 border border-white/10 px-4 h-12 rounded-2xl">
        <Ionicons name="search" size={18} color="#64748b" />
        <TextInput accessibilityLabel="Buscar en el historial" placeholder="Buscar por descripción, notas o taller" placeholderTextColor="#4b5563" className="flex-1 ml-3 text-white" value={draft.search || ''} onChangeText={search => setDraft({ ...draft, search: search || undefined })} />
      </View>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Seleccionar rango de fechas" onPress={() => setDateOpen(true)} className="flex-row items-center bg-white/5 border border-white/10 px-4 py-3 rounded-2xl">
        <Ionicons name="calendar-outline" size={20} color="#465fff" />
        <Typography className="ml-3" weight="semibold">{draft.start_date ? `${draft.start_date} — ${draft.end_date || 'Seleccione fin'}` : 'Todas las fechas'}</Typography>
      </TouchableOpacity>
      <Typography weight="bold">Todos los registros</Typography>
      <View className="flex-row flex-wrap gap-2">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Tipo: Todos" accessibilityState={{ selected: !draft.event_category }} onPress={() => setDraft({ ...draft, event_category: undefined })} className={`px-3 py-2 rounded-xl border ${!draft.event_category ? 'bg-brand-500 border-brand-500' : 'bg-white/5 border-white/10'}`}><Typography className={!draft.event_category ? 'text-white' : 'text-gray-400'}>Todos</Typography></TouchableOpacity>
        {(Object.keys(eventLabels) as EventCategory[]).map(category => {
          const selected = draft.event_category === category;
          return <TouchableOpacity key={category} accessibilityRole="button" accessibilityLabel={`Tipo: ${eventLabels[category]}`} accessibilityState={{ selected }} onPress={() => setDraft({ ...draft, event_category: category })} className={`px-3 py-2 rounded-xl border ${selected ? 'bg-brand-500 border-brand-500' : 'bg-white/5 border-white/10'}`}><Typography className={selected ? 'text-white' : 'text-gray-400'}>{eventLabels[category]}</Typography></TouchableOpacity>;
        })}
      </View>
      <Button title={`Gasto: ${linkLabel}`} variant="outline" onPress={() => setSelecting('expense')} />
      <Button title={`Cuenta: ${selectedAccount}`} variant="outline" disabled={resources.loading} onPress={() => loadResources('account')} />
      <Button title={`Categoría financiera: ${selectedCategory}`} variant="outline" disabled={resources.loading} onPress={() => loadResources('finance')} />
      <Typography variant="caption">Cuenta y categoría se aplican solo a gastos vinculados actualmente; no consultan valores históricos guardados.</Typography>
      <View className="flex-row gap-2">
        {[10, 20, 50].map(size => {
          const selected = draft.page_size === size;
          return <TouchableOpacity key={size} accessibilityRole="button" accessibilityLabel={`${size} registros por página`} accessibilityState={{ selected }} onPress={() => setDraft({ ...draft, page_size: size as 10 | 20 | 50 })} className={`px-4 py-2 rounded-xl border ${selected ? 'bg-brand-500 border-brand-500' : 'bg-white/5 border-white/10'}`}><Typography className={selected ? 'text-white' : 'text-gray-400'}>{size}</Typography></TouchableOpacity>;
        })}
      </View>
      {!!draftError && <Typography accessibilityRole="alert" className="text-rose-400">{draftError}</Typography>}
      <VehicleFeedback error={resources.error} />
      <Button title="Aplicar filtros" disabled={loading} onPress={applyDraft} />
      <Button title="Cancelar" variant="outline" onPress={cancelFilters} />
    </GlassCard>}
    {hasAppliedFilters && <Button title="Limpiar filtros" variant="outline" disabled={loading} onPress={clearFilters} />}
    <VehicleFeedback loading={loading} error={error} retry={failed ? () => load(failed.filters, failed.link, failed.page, failed.apply) : refresh} />
    {!inaccessible && page?.results.length === 0 && !loading && !error && <Typography>{hasAppliedFilters ? 'No hay registros que coincidan con los filtros.' : 'Aún no hay registros en el historial.'}</Typography>}
    {!inaccessible && page?.results.map(item => <TouchableOpacity key={item.id} accessibilityRole="button" accessibilityLabel={`Ver ${eventLabels[item.category]} del ${item.date}`} onPress={() => router.push({ pathname: '/vehicles/[id]/history/[recordId]', params: { id: parent, recordId: item.id } })}>
      <CompactHistoryRow item={item} />
    </TouchableOpacity>)}
    {!inaccessible && !!page && <View className="flex-row items-center justify-between">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Página anterior" disabled={!page.previous || loading} onPress={() => page.previous && load(applied.current, page.previous, pageNumber - 1)}><Ionicons name="chevron-back" size={22} color={page.previous ? 'white' : '#334155'} /></TouchableOpacity>
      <Typography variant="caption" weight="bold">Página {pageNumber} / {totalPages}</Typography>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Página siguiente" disabled={!page.next || loading} onPress={() => page.next && load(applied.current, page.next, pageNumber + 1)}><Ionicons name="chevron-forward" size={22} color={page.next ? 'white' : '#334155'} /></TouchableOpacity>
    </View>}
    <DateFilterBottomSheet isVisible={dateOpen} onClose={() => setDateOpen(false)} startDate={draft.start_date || ''} endDate={draft.end_date || ''} onSelectRange={(start_date, end_date) => setDraft({ ...draft, start_date: start_date || undefined, end_date: end_date || undefined })} />
    <SelectModal title={selecting === 'expense' ? 'Relación con gastos' : selecting === 'account' ? 'Cuenta actual' : 'Categoría financiera actual'} isVisible={selecting !== null} options={options} onClose={() => setSelecting(null)} onSelect={option => {
      if (selecting === 'expense') setDraft({ ...draft, expense_link: option.id as VehicleHistoryFilters['expense_link'] });
      else if (selecting === 'account') setDraft({ ...draft, account: option.id === 'all' ? undefined : Number(option.id) });
      else setDraft({ ...draft, finance_category: option.id === 'all' ? undefined : Number(option.id) });
      setSelecting(null);
    }} />
  </VehicleScreen>;
}

function HistoryList({ parent, kind }: { parent: number; kind: HistoryKind }) {
  const router = useRouter();
  const api = useHistoryApi(parent, kind);
  const [page, setPage] = useState<HistoryPage<RecordItem> | null>(null);
  const seen = useRef(new Set<string>());
  const [failedNext, setFailedNext] = useState<string | undefined>();
  const { run, reset, loading, error, inaccessible } = useVehicleRequest();
  const load = useCallback((next?: string) => {
    setFailedNext(next);
    void run<HistoryPage<RecordItem>>(signal => api.list(next, signal), result => {
      seen.current.add(next || `/vehicles/${parent}/${kind}/`);
      setPage(previous => ({ ...result,
        next: result.next && !seen.current.has(result.next) ? result.next : null,
        results: next && previous ? Array.from(new Map([...previous.results, ...result.results].map(item => [item.id, item])).values()) : result.results,
      }));
    });
  }, [api, kind, parent, run]);
  const refresh = useCallback(() => {
    reset();
    seen.current.clear();
    setPage(null);
    load();
  }, [load, reset]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  return <VehicleScreen title="Próximos mantenimientos" refreshControl={<RefreshControl refreshing={loading && !page} onRefresh={refresh} />}>
    {!inaccessible && <Button title="Agregar mantenimiento" disabled={loading} onPress={() => router.push({ pathname: '/vehicles/[id]/targets/create', params: { id: parent } })} />}
    <Typography variant="caption">Estado calculado por el servidor con el kilometraje manual del perfil y su fecha local. No genera notificaciones ni repetición automática.</Typography>
    <VehicleFeedback loading={loading} error={error} retry={inaccessible ? refresh : () => load(failedNext)} />
    {!inaccessible && <>
      {page?.results.length === 0 && !loading && !error && <Typography>Aún no hay mantenimientos programados.</Typography>}
      {page?.results.map(item => <TouchableOpacity key={item.id} accessibilityRole="button" accessibilityLabel={`Ver mantenimiento ${(item as MaintenanceTarget).name}`} onPress={() => router.push({ pathname: '/vehicles/[id]/targets/[recordId]', params: { id: parent, recordId: item.id } })}>
        <GlassCard className="p-5 gap-2"><RecordContent item={item} /></GlassCard>
      </TouchableOpacity>)}
      {page?.next && !error && <Button title="Cargar más" variant="outline" disabled={loading} onPress={() => load(page.next!)} />}
    </>}
    <Button title="Actualizar lista" variant="outline" disabled={loading} onPress={refresh} />
  </VehicleScreen>;
}

function ExistingRecord({ parent, kind, recordId, edit }: { parent: number; kind: HistoryKind; recordId: number; edit: boolean }) {
  const router = useRouter();
  const api = useHistoryApi(parent, kind);
  const [item, setItem] = useState<RecordItem | null>(null);
  // One request gate owns read, refresh and delete; refresh cannot race a mutation.
  const { run, reset, loading, error, inaccessible } = useVehicleRequest();
  const refresh = useCallback(() => {
    reset();
    setItem(null);
    void run(signal => api.get(recordId, signal), setItem);
  }, [api, recordId, run, reset]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  const isEvent = kind === 'events';
  const confirmDelete = () => Alert.alert('Eliminar registro', isEvent
    ? '¿Desea eliminar este registro? Eliminar el historial no elimina su gasto ni modifica saldos. Solo una acción explícita en Finanzas cancela el gasto.'
    : '¿Desea eliminar este objetivo de mantenimiento? Esta acción no se puede deshacer.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Eliminar', style: 'destructive', onPress: () => void run(signal => api.remove(recordId, signal), () => router.replace({ pathname: isEvent ? '/vehicles/[id]/history' : '/vehicles/[id]/targets', params: { id: parent } })) },
  ]);
  return <VehicleScreen title={edit ? 'Editar registro' : isEvent ? 'Detalle del historial' : 'Objetivo de mantenimiento'}>
    <VehicleFeedback loading={loading} error={error} retry={!item ? refresh : undefined} />
    {item && !inaccessible && (edit ? <HistoryForm parent={parent} kind={kind} previous={item} /> : <>
      <GlassCard className="p-5 gap-2"><RecordContent item={item} /></GlassCard>
      {isEvent && <FinancialDetail key={item.id} event={item as VehicleEvent} onChange={setItem} />}
      <Button title="Editar" disabled={loading} onPress={() => router.push({ pathname: isEvent ? '/vehicles/[id]/history/[recordId]/edit' : '/vehicles/[id]/targets/[recordId]/edit', params: { id: parent, recordId } })} />
      <Button title="Eliminar" variant="outline" loading={loading} disabled={loading} onPress={confirmDelete} />
    </>)}
  </VehicleScreen>;
}

function CreateRecord({ parent, kind }: { parent: number; kind: HistoryKind }) {
  const { profile, loading, error, refresh } = useVehicleProfile(parent);
  return <VehicleScreen title={kind === 'events' ? 'Agregar registro' : 'Agregar mantenimiento'}>
    <VehicleFeedback loading={loading} error={error} retry={refresh} />
    {profile && <HistoryForm parent={parent} kind={kind} />}
  </VehicleScreen>;
}

export function HistoryRoute({ kind, mode }: { kind: HistoryKind; mode: Mode }) {
  const params = useLocalSearchParams<{ id?: string | string[]; recordId?: string | string[] }>();
  const parent = parseVehicleId(params.id);
  const recordId = parseVehicleId(params.recordId);
  if (parent === null || ((mode === 'detail' || mode === 'edit') && recordId === null)) {
    return <VehicleScreen title="Vehículo"><VehicleFeedback error="El identificador del vehículo o del registro no es válido." /></VehicleScreen>;
  }
  const key = `${parent}/${kind}/${recordId}/${mode}`;
  if (mode === 'list') return kind === 'events'
    ? <EventHistoryList key={key} parent={parent} />
    : <HistoryList key={key} parent={parent} kind={kind} />;
  if (mode === 'create') return <CreateRecord key={key} parent={parent} kind={kind} />;
  return <ExistingRecord key={key} parent={parent} kind={kind} recordId={recordId!} edit={mode === 'edit'} />;
}
