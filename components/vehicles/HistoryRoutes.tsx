import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, TextInput, TouchableOpacity, View } from 'react-native';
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
import { useAuth } from '@/contexts/AuthContext';
import { API_BASE_URL } from '@/api/apiBaseUrl';
import { claimExpenseLinkEntry, ExpenseLinkLaunch } from '@/utils/vehicleExpenseLinkEntry';
import { eventLabels, EventCategory, financialNote, MaintenanceTarget, targetStatus, VehicleEvent, VehicleHistoryFilters, vehicleHistoryFilters } from '@/utils/vehicleHistory';
import { HistoryKind, HistoryPage } from '@/services/vehicleHistoryApi';
import { vehicleEvents, vehicleTargets } from '@/services/vehicleService';
import { Account, Category, financeService } from '@/services/financeService';
import { formatMoneyAmount, formatLiters } from '@/utils/vehicleFinance';
import { FAB } from '@/components/ui/FAB';
import { HistoryPagination } from './HistoryPagination';
import { BaseBottomSheet } from '@/components/ui/BaseBottomSheet';

type RecordItem = VehicleEvent | MaintenanceTarget;
type Mode = 'list' | 'create' | 'detail' | 'edit';
function useHistoryApi(parent: number, kind: HistoryKind) {
  return useMemo(() => kind === 'events' ? vehicleEvents(parent) : vehicleTargets(parent), [parent, kind]);
}
function RecordContent({ item }: { item: RecordItem }) {
  const router = useRouter();
  if ('category' in item) {
    const financial = item.financial;
    const paidAmount = financial?.account_amount;
    const paidCurrency = financial?.account_currency;
    const isValidCurrency = paidCurrency === 'USD' || paidCurrency === 'VES';
    const storedEquivalent = paidCurrency === 'USD'
      ? financial?.historical_ves
      : paidCurrency === 'VES'
        ? financial?.historical_usd
        : undefined;
    const equivalentCurrency = paidCurrency === 'USD' ? 'VES' : paidCurrency === 'VES' ? 'USD' : undefined;
    const liveTransactionId = financial?.status === 'linked' && financial?.live_expense?.id && financial?.transaction_id === financial.live_expense.id
      ? financial.live_expense.id
      : null;
    return <>
      <Typography weight="bold">{eventLabels[item.category]}</Typography>
      <Typography>Fecha: {item.date}</Typography>
      <Typography>Kilometraje: {item.odometer_km === null ? 'Sin registrar' : `${item.odometer_km} km`}</Typography>
      {item.category === 'fuel' && <>
        {item.liters_estimated ? (
          <Typography>Litros estimados: {formatLiters(item.liters)} L</Typography>
        ) : item.liters ? (
          <Typography>Litros: {formatLiters(item.liters)} L</Typography>
        ) : (
          <Typography>Litros no registrados</Typography>
        )}
        {item.full_tank !== null && <Typography>{'Tanque\u00a0lleno:\u00a0'}{item.full_tank ? 'Sí' : 'No'}</Typography>}
      </>}
      {paidAmount && isValidCurrency && (
        <>
          <Typography>Pago: {formatMoneyAmount(paidAmount, paidCurrency)}</Typography>
          {storedEquivalent && equivalentCurrency && (
            <Typography variant="caption">Equivale a {formatMoneyAmount(storedEquivalent, equivalentCurrency)}</Typography>
          )}
        </>
      )}
      {!!item.description && <Typography>{item.description}</Typography>}
      {!!item.workshop && <Typography>Taller: {item.workshop}</Typography>}
      {!!item.notes && <Typography>Notas: {item.notes}</Typography>}
      {liveTransactionId && (
        <Button
          title="Gasto registrado"
          variant="outline"
          onPress={() => router.push({ pathname: '/transaction/[id]', params: { id: liveTransactionId } })}
        />
      )}
    </>;
  }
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
            ? formatMoneyAmount(financial.live_expense.amount, financial.live_expense.currency)
            : financial.status === 'linked' ? 'Gasto vinculado · importe no disponible' : 'Asociación financiera registrada';
  return <GlassCard className="p-4 flex-row items-center border border-white/10" intensity="low">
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
  const [page, setPage] = useState<(HistoryPage<VehicleEvent> & { selectedTypesLabel: string }) | null>(null);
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
      setPage({ ...result, selectedTypesLabel: filters.event_categories?.map(category => eventLabels[category]).join(', ') || '' });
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
  const selectedTypes = draft.event_categories || (draft.event_category ? [draft.event_category] : []);
  const toggleType = (category?: EventCategory) => {
    if (loading) return;
    const values = category
      ? selectedTypes.includes(category) ? selectedTypes.filter(value => value !== category) : [...selectedTypes, category]
      : [];
    setDraft({ ...draft, event_category: undefined, event_categories: values.length ? values : undefined });
  };
  const hasAppliedFilters = applied.current.expense_link === 'linked'
    || applied.current.expense_link === 'unlinked'
    || Object.entries(applied.current).some(([key, value]) => key !== 'page_size' && key !== 'expense_link' && value != null && value !== '' && value !== 'all');
  const totalPages = Math.max(1, Math.ceil((page?.count || 0) / (applied.current.page_size || 20)));
  const options = selecting === 'expense'
    ? [{ id: 'all', label: 'Todos' }, { id: 'linked', label: 'Con gasto vinculado' }, { id: 'unlinked', label: 'Sin gasto vinculado' }]
    : selecting === 'account'
      ? [{ id: 'all', label: 'Todas' }, ...accounts.map(item => ({ id: item.id, label: item.name }))]
      : [{ id: 'all', label: 'Todas' }, ...categories.map(item => ({ id: item.id, label: item.name }))];
  const appliedAccount = applied.current.account;
  const appliedCategory = applied.current.finance_category;
  const appliedSummary = [
    applied.current.start_date && `${applied.current.start_date} — ${applied.current.end_date}`,
    applied.current.event_category && eventLabels[applied.current.event_category],
    page?.selectedTypesLabel,
    applied.current.expense_link === 'linked' && 'Con gasto vinculado',
    applied.current.expense_link === 'unlinked' && 'Sin gasto vinculado',
    appliedAccount && `Cuenta: ${accounts.find(item => Number(item.id) === appliedAccount)?.name || `#${appliedAccount}`}`,
    appliedCategory && `Categoría: ${categories.find(item => Number(item.id) === appliedCategory)?.name || `#${appliedCategory}`}`,
  ].filter(Boolean).join(' · ');

  const applyVisible = (value: VehicleHistoryFilters) => {
    setDraft(value);
    if (!filtersOpen) {
      try {
        const filters = vehicleHistoryFilters(value);
        setDraftError('');
        load(filters, undefined, 1, true);
      } catch (cause) { setDraftError(cause instanceof Error ? cause.message : 'Revise los filtros.'); }
    }
  };
  return <VehicleScreen title="Historial" refreshControl={<RefreshControl refreshing={loading && !!page} onRefresh={refresh} />} action={!inaccessible && <FAB onPress={() => router.push({ pathname: '/vehicles/[id]/history/create', params: { id: parent } })} />}>
      <View className="flex-row items-center bg-white/5 border border-white/10 px-4 h-12 rounded-2xl">
        <Ionicons name="search" size={18} color="#64748b" />
        <TextInput accessibilityLabel="Buscar en el historial" placeholder="Buscar por descripción, notas o taller" placeholderTextColor="#4b5563" className="flex-1 ml-3 text-white" value={draft.search || ''} onChangeText={search => applyVisible({ ...draft, search: (filtersOpen ? search : search.trim()) ? search : undefined })} />
      </View>
      {!filtersOpen && !!draftError && <Typography accessibilityRole="alert" className="text-rose-400">{draftError}</Typography>}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Seleccionar rango de fechas" onPress={() => setDateOpen(true)} className="flex-row items-center bg-white/5 border border-white/10 px-4 py-3 rounded-2xl">
        <View className="w-10 h-10 bg-brand-500/10 rounded-xl items-center justify-center mr-3"><Ionicons name="calendar-outline" size={20} color="#465fff" /></View>
        <View className="flex-1"><Typography variant="caption" className="text-gray-500">Rango de fechas</Typography><Typography weight="semibold">{draft.start_date ? `${draft.start_date} — ${draft.end_date || 'Seleccione fin'}` : 'Todas las fechas'}</Typography></View>
        <Ionicons name="options-outline" size={20} color="#64748b" />
      </TouchableOpacity>
    <HistoryPagination page={pageNumber} totalPages={totalPages} previous={!!page?.previous} next={!!page?.next} busy={loading} onPrevious={() => page?.previous && load(applied.current, page.previous, pageNumber - 1)} onNext={() => page?.next && load(applied.current, page.next, pageNumber + 1)} pageSize={draft.page_size} onPageSize={size => applyVisible({ ...draft, page_size: size })} />
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Mostrar filtros" accessibilityState={{ expanded: filtersOpen }} onPress={openFilters} className="flex-row items-center self-start gap-2 px-4 py-3 rounded-2xl bg-white/5 border border-white/10">
      <Ionicons name="options-outline" size={18} color="#94a3b8" /><Typography variant="caption" weight="bold">Filtros{hasAppliedFilters ? ' activos' : ''}</Typography>
    </TouchableOpacity>
    {hasAppliedFilters && !filtersOpen && <Typography variant="caption">Filtros activos: {appliedSummary}</Typography>}
    {filtersOpen && <BaseBottomSheet isVisible title="Filtrar historial" onClose={cancelFilters}>
      <ScrollView className="px-6" keyboardShouldPersistTaps="handled">
      <View className="gap-3 pb-4">
      <Typography weight="bold">Tipos de registro</Typography>
      <Typography variant="caption" className="text-gray-400">Puedes seleccionar más de uno. Se mostrarán los registros de cualquiera de los tipos elegidos.</Typography>
      {([undefined, ...Object.keys(eventLabels)] as (EventCategory | undefined)[]).map(category => {
        const checked = category ? selectedTypes.includes(category) : selectedTypes.length === 0;
        const label = category ? eventLabels[category] : 'Todos';
        return <TouchableOpacity key={category || 'all'} accessibilityRole="checkbox" accessibilityLabel={`Tipo: ${label}`} accessibilityState={{ checked, disabled: loading }} disabled={loading} onPress={() => toggleType(category)} className={`flex-row items-center gap-3 p-4 rounded-2xl border ${checked ? 'bg-brand-500/10 border-brand-500/40' : 'bg-white/5 border-white/10'}`}>
          <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={23} color={checked ? '#465fff' : '#64748b'} />
          <Typography weight={checked ? 'semibold' : 'regular'} className="flex-1">{label}</Typography>
        </TouchableOpacity>;
      })}
      <Typography weight="bold" className="mt-3">Más opciones</Typography>
      <Button title={`Gasto: ${linkLabel}`} variant="outline" onPress={() => setSelecting('expense')} />
      <Button title={`Cuenta: ${selectedAccount}`} variant="outline" disabled={resources.loading} onPress={() => loadResources('account')} />
      <Button title={`Categoría financiera: ${selectedCategory}`} variant="outline" disabled={resources.loading} onPress={() => loadResources('finance')} />
      <Typography variant="caption">Cuenta y categoría se aplican solo a gastos vinculados actualmente; no consultan valores históricos guardados.</Typography>
      {!!draftError && <Typography accessibilityRole="alert" className="text-rose-400">{draftError}</Typography>}
      <VehicleFeedback error={resources.error} />
      <VehicleFeedback loading={loading} error={error} retry={failed ? () => load(failed.filters, failed.link, failed.page, failed.apply) : refresh} />
      </View>
      </ScrollView>
      <View className="px-6 pt-3 gap-3 border-t border-white/10">
      <Button title="Aplicar filtros" disabled={loading} onPress={applyDraft} />
      <Button title="Cancelar" variant="outline" onPress={cancelFilters} />
      </View>
    </BaseBottomSheet>}
    {hasAppliedFilters && <Button title="Limpiar filtros" variant="outline" disabled={loading} onPress={clearFilters} />}
    {!filtersOpen && <VehicleFeedback loading={loading} error={error} retry={failed ? () => load(failed.filters, failed.link, failed.page, failed.apply) : refresh} />}
    {!inaccessible && page?.results.length === 0 && !loading && !error && <Typography>{hasAppliedFilters ? 'No hay registros que coincidan con los filtros.' : 'Aún no hay registros en el historial.'}</Typography>}
    {!inaccessible && page?.results.map(item => <TouchableOpacity key={item.id} accessibilityRole="button" accessibilityLabel={`Ver ${eventLabels[item.category]} del ${item.date}`} onPress={() => router.push({ pathname: '/vehicles/[id]/history/[recordId]', params: { id: parent, recordId: item.id } })}>
      <CompactHistoryRow item={item} />
    </TouchableOpacity>)}
    <DateFilterBottomSheet isVisible={dateOpen} onClose={() => setDateOpen(false)} startDate={draft.start_date || ''} endDate={draft.end_date || ''} onSelectRange={(start_date, end_date) => { setDateOpen(false); applyVisible({ ...draft, start_date: start_date || undefined, end_date: end_date || undefined }); }} />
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
  const [pageNumber, setPageNumber] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const failedPage = useRef(1);
  const [failedNext, setFailedNext] = useState<string | undefined>();
  const { run, reset, loading, error, inaccessible } = useVehicleRequest();
  const load = useCallback((next?: string, targetPage = 1) => {
    reset();
    setFailedNext(next);
    failedPage.current = targetPage;
    void run<HistoryPage<RecordItem>>(signal => api.list(next, signal), result => {
      if (targetPage === 1 && result.results.length) setPageSize(result.results.length);
      setPage(result);
      setPageNumber(targetPage);
    });
  }, [api, reset, run]);
  const refresh = useCallback(() => {
    reset();
    setPage(null);
    load();
  }, [load, reset]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  return <VehicleScreen title="Próximos mantenimientos" refreshControl={<RefreshControl refreshing={loading && !page} onRefresh={refresh} />} action={!inaccessible && <FAB onPress={() => router.push({ pathname: '/vehicles/[id]/targets/create', params: { id: parent } })} />}>
    <Typography variant="caption">Consulta qué necesita atención y abre un mantenimiento para ver sus detalles.</Typography>
    <HistoryPagination page={pageNumber} totalPages={Math.ceil((page?.count || 0) / pageSize)} previous={!!page?.previous} next={!!page?.next} busy={loading} onPrevious={() => page?.previous && load(page.previous, pageNumber - 1)} onNext={() => page?.next && load(page.next, pageNumber + 1)} />
    <VehicleFeedback loading={loading} error={error} retry={inaccessible ? refresh : () => load(failedNext, failedPage.current)} />
    {!inaccessible && <>
      {page?.results.length === 0 && !loading && !error && <Typography>Aún no hay mantenimientos programados.</Typography>}
      {page?.results.map(item => <TouchableOpacity key={item.id} accessibilityRole="button" accessibilityLabel={`Ver mantenimiento ${(item as MaintenanceTarget).name}`} onPress={() => router.push({ pathname: '/vehicles/[id]/targets/[recordId]', params: { id: parent, recordId: item.id } })}>
        <GlassCard intensity="low" className="p-4 flex-row items-center border border-white/10">
          <View className="w-11 h-11 rounded-2xl bg-brand-500/10 items-center justify-center mr-3"><Ionicons name="build-outline" size={20} color="#465fff" /></View>
          <View className="flex-1 gap-1"><Typography weight="bold">{(item as MaintenanceTarget).name}</Typography><Typography variant="caption">{targetStatus(item as MaintenanceTarget)}</Typography><Typography variant="caption">{(item as MaintenanceTarget).due_date || 'Sin fecha'} · {item.odometer_km == null ? 'Sin kilometraje' : `${item.odometer_km} km`}</Typography></View>
          <Ionicons name="chevron-forward" size={18} color="#64748b" />
        </GlassCard>
      </TouchableOpacity>)}
    </>}
    <Button title="Actualizar lista" variant="outline" disabled={loading} onPress={refresh} />
    <Typography variant="caption">Estado calculado por el servidor con el kilometraje manual del perfil y su fecha local. No genera notificaciones ni repetición automática.</Typography>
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

type LinkGateState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; launch: ExpenseLinkLaunch }
  | { status: 'error'; message: string };

function CreateRecord({ parent, kind, linkToken }: { parent: number; kind: HistoryKind; linkToken?: string | null }) {
  const { profile, loading: profileLoading, error: profileError, refresh } = useVehicleProfile(parent);
  const { user } = useAuth();
  const userId = parseVehicleId(user?.id);

  // Route-level gate: validate and claim token BEFORE HistoryForm mounts
  const [gate, setGate] = useState<LinkGateState>(() => {
    if (!linkToken || kind !== 'events') return { status: 'idle' };
    return { status: 'loading' };
  });

  React.useEffect(() => {
    if (!linkToken || kind !== 'events') return;
    if (gate.status !== 'loading') return;

    if (!userId) {
      setGate({ status: 'error', message: 'Usuario no identificado.' });
      return;
    }

    const serverOrigin = API_BASE_URL;
    if (!serverOrigin) {
      setGate({ status: 'error', message: 'Servidor no configurado.' });
      return;
    }

    const claimed = claimExpenseLinkEntry(linkToken, userId, parent, serverOrigin);
    if (!claimed) {
      setGate({ status: 'error', message: 'El enlace de vinculación no es válido o ha expirado.' });
      return;
    }

    setGate({ status: 'ready', launch: claimed });
  }, [linkToken, kind, userId, parent, gate.status]);

  const title = kind === 'events' ? 'Agregar registro' : 'Agregar mantenimiento';

  return <VehicleScreen title={title}>
    <VehicleFeedback loading={profileLoading} error={profileError} retry={refresh} />
    {profile && !profileLoading && (() => {
      if (!linkToken || kind !== 'events') {
        return <HistoryForm parent={parent} kind={kind} />;
      }

      if (gate.status === 'loading') {
        return <VehicleFeedback loading />;
      }

      if (gate.status === 'error') {
        return <VehicleFeedback error={gate.message} />;
      }

      if (gate.status === 'ready') {
        return <HistoryForm parent={parent} kind={kind} launch={gate.launch} />;
      }

      return null;
    })()}
  </VehicleScreen>;
}

export function HistoryRoute({ kind, mode }: { kind: HistoryKind; mode: Mode }) {
  const params = useLocalSearchParams<{ id?: string | string[]; recordId?: string | string[]; linkToken?: string }>();
  const parent = parseVehicleId(params.id);
  const recordId = parseVehicleId(params.recordId);
  const linkToken = typeof params.linkToken === 'string' ? params.linkToken : undefined;
  if (parent === null || ((mode === 'detail' || mode === 'edit') && recordId === null)) {
    return <VehicleScreen title="Vehículo"><VehicleFeedback error="El identificador del vehículo o del registro no es válido." /></VehicleScreen>;
  }
  const key = `${parent}/${kind}/${recordId}/${mode}`;
  if (mode === 'list') return kind === 'events'
    ? <EventHistoryList key={key} parent={parent} />
    : <HistoryList key={key} parent={parent} kind={kind} />;
  if (mode === 'create') return <CreateRecord key={key} parent={parent} kind={kind} linkToken={linkToken} />;
  return <ExistingRecord key={key} parent={parent} kind={kind} recordId={recordId!} edit={mode === 'edit'} />;
}
