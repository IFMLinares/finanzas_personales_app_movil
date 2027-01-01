import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, TextInput, TouchableOpacity, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { BinanceHttpPermissionControl } from '@/components/binance/BinanceHttpPermissionControl';
import { BinanceExistingRecordReview, type BinanceReviewState } from '@/components/binance/BinanceExistingRecordReview';
import { BinanceNewIncomeReview, emptyIncomeConfirmations, incomeConfirmationsComplete,
  type BinanceIncomeReviewState, type IncomeConfirmation } from '@/components/binance/BinanceNewIncomeReview';
import { BinanceCurrentBalances, BinancePreviewMovements, postedAmounts } from '@/components/binance/BinancePreviewMovements';
import { BinanceBankReconciliationReview,
  type BinanceBankReconciliationReviewState } from '@/components/binance/BinanceBankReconciliationReview';
import { DatePickerBottomSheet } from '@/components/ui/DatePickerBottomSheet';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import { useAuth } from '@/contexts/AuthContext';
import {
  authorizeBinanceRequest, binanceConfirmationUserId, binanceNewIncome, binanceService, getBinanceServerUrl, previewDateRangeError,
  type BinanceHttpPermission, type BinanceMovementPreview, type BinancePreviewFilter, type BinancePreviewAccount, type BinancePreviewEvent, type BinanceSyncSettings,
} from '@/services/binanceService';
import { convertBankReconciliation, loadBankReconciliation } from '@/services/binanceBankReconciliationService';
import { binanceBankImportConflict } from '@/utils/binanceBankReconciliation';
import { BinanceUsdDestinationPicker } from '@/components/binance/BinanceUsdDestinationPicker';
import { resolutionNotice, useBinanceP2pResolution } from '@/components/binance/BinanceP2pResolution';
import { needsP2pResolution } from '@/services/binanceP2pConflictReview';

const accountingDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit',
});

const dateKey = (year: number, month: number, day: number) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

// The picker carries device-local calendar fields, not an instant to save.
const pickerDateParts = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()] as const;
const previewDateFields = [['date_from', 'Desde'], ['date_to', 'Hasta']] as const;
type PickerField = 'cutoff' | typeof previewDateFields[number][0];
const emptyRange = { date_from: '', date_to: '' };

function accountingDay(instant: Date) {
  const parts = accountingDate.formatToParts(instant);
  const part = (type: 'year' | 'month' | 'day') => Number(parts.find(entry => entry.type === type)?.value);
  return dateKey(part('year'), part('month'), part('day'));
}

function startOfAccountingDay(date: Date) {
  const [year, month, day] = pickerDateParts(date);
  const selected = dateKey(year, month, day);
  const reference = new Date(0);
  reference.setUTCFullYear(year, month - 1, day);
  // Find the first second of the Caracas day; its offset can change historically.
  let first = reference.getTime() / 1000 - 86400;
  let last = first + 2 * 86400;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (accountingDay(new Date(middle * 1000)) < selected) first = middle + 1;
    else last = middle;
  }
  return new Date(first * 1000).toISOString();
}

const positiveLedgerAmount = (value: string | null) => typeof value === 'string' &&
  /^\d+\.\d{4}$/.test(value) && /[1-9]/.test(value);

const linked = (event: BinancePreviewEvent) => event.existing_record_status === 'linked';
const reviewable = (event: BinancePreviewEvent) => !linked(event) && event.status !== 'consumed' && event.existing_record_status !== 'imported';

// USD P2P events with sole reason requires_usd_destination_choice are actionable only when the
// user picks a destination. The backend sends them with status 'review'; once a destination is
// chosen they become selectable exactly like status 'ready' events.
function isUsdDestinationChoice(event: BinancePreviewEvent): boolean {
  return event.source === 'p2p' && event.fiat_currency === 'USD' && event.status === 'review' &&
    event.reasons.length === 1 && event.reasons[0] === 'requires_usd_destination_choice';
}

function eligible(event: BinancePreviewEvent, settings: BinanceSyncSettings, destinationChoices?: ReadonlyMap<string, number>) {
  // A bank-first conflict always uses the dedicated reconciliation route; it is never part of
  // ordinary bulk selection or batch confirmation.
  if (binanceBankImportConflict(event) || !settings.import_from || !reviewable(event) || event.history_only ||
      event.existing_record_status === 'possible_legacy_duplicate' || event.original_asset !== 'USDT' ||
      !positiveLedgerAmount(event.source_amount)) return false;
  // USD P2P sale: actionable only when the sole disqualifying reason is the destination choice
  // and the user has picked one. No default, no automatic first choice.
  if (isUsdDestinationChoice(event)) return Boolean(destinationChoices?.has(event.id));
  return event.status === 'ready' && (
    (event.source === 'p2p' && event.kind === 'transfer' && event.destination_account &&
      event.destination_account.id === settings.default_destination_account &&
      event.destination_account.currency === event.fiat_currency && positiveLedgerAmount(event.fiat_amount)) ||
    (event.source === 'pay' && event.kind === 'expense')
  );
}

export default function BinanceMovementPreviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const accountId = typeof id === 'string' ? id : '';
  const serverUrl = getBinanceServerUrl();
  const { user, isLoading } = useAuth();
  const userId = !isLoading && user?.authenticated === true ? binanceConfirmationUserId(user.id) : null;
  return <BinanceMovementPreviewContent key={JSON.stringify([accountId, serverUrl, userId])} accountId={accountId} serverUrl={serverUrl} userId={userId} />;
}

export function BinanceMovementPreviewContent({ accountId, serverUrl, userId = null }: { accountId: string; serverUrl: string | null; userId?: string | null }) {
  const router = useRouter();
  const resolution = useBinanceP2pResolution();
  const resetResolution = resolution.reset;
  const scrollView = useRef<ScrollViewInstance>(null);
  const [httpPermission, setHttpPermission] = useState<BinanceHttpPermission | null>(null);
  const [settings, setSettings] = useState<BinanceSyncSettings | null>(null);
  const [accounts, setAccounts] = useState<BinancePreviewAccount[]>([]);
  const [preview, setPreview] = useState<BinanceMovementPreview | null>(null);
  const [selectedDestination, setSelectedDestination] = useState<string>('');
  const [cutoff, setCutoff] = useState('');
  const [pickerField, setPickerField] = useState<PickerField | null>(null);
  const [startNow, setStartNow] = useState(false);
  const [days, setDays] = useState('7');
  const [dateRange, setDateRange] = useState(emptyRange);
  const [refreshing, setRefreshing] = useState(false);
  const previewRequest = useRef<AbortController | null>(null);
  const previewEpoch = useRef(0);
  const [expandedEvents, setExpandedEvents] = useState<Set<string>>(new Set());
  const [selectedEvents, setSelectedEvents] = useState<Set<string>>(new Set());
  const [destinationChoices, setDestinationChoices] = useState<Map<string, number>>(new Map());
  const [pickerEventId, setPickerEventId] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(serverUrl && !serverUrl.startsWith('http://')));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<'loading' | 'none' | 'pending' | 'unavailable'>('loading');
  const [reviewing, setReviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const confirmationInFlight = useRef(false);
  const [recordReview, setRecordReview] = useState<BinanceReviewState | null>(null);
  const [incomeReview, setIncomeReview] = useState<BinanceIncomeReviewState | null>(null);
  const [bankReview, setBankReview] = useState<BinanceBankReconciliationReviewState | null>(null);
  const bankRequest = useRef<AbortController | null>(null);
  const bankInFlight = useRef(false);
  const recordSession = useRef<{ request: AbortController; gen: number; state: BinanceReviewState; filter: BinancePreviewFilter } | null>(null);
  const associationInFlight = useRef(false);
  const incomeRequest = useRef<AbortController | null>(null);
  const incomeInFlight = useRef(false);
  const heldForReview = useRef(new Set<string>());
  const linkedHere = useRef(new Set<string>());
  const displayedFilter = useRef<BinancePreviewFilter | null>(null);
  const generation = useRef(0);
  const requests = useRef<AbortController[]>([]);
  const settingsDraftRevision = useRef(0);
  const appliedDraftRevision = useRef(0);
  const canonicalRevision = useRef<number | null>(null);

  const reconcileSettings = useCallback((saved: BinanceSyncSettings, draftRevision: number | null) => {
    if (canonicalRevision.current !== null && saved.revision < canonicalRevision.current) return false;
    canonicalRevision.current = saved.revision;
    setSettings(saved);
    if (settingsDraftRevision.current === draftRevision) {
      setSelectedDestination(saved.default_destination_account === null ? '' : String(saved.default_destination_account));
      setCutoff(saved.import_from || '');
      setStartNow(false);
      appliedDraftRevision.current = draftRevision;
    }
    return true;
  }, []);

  const abortAll = useCallback(() => {
    generation.current += 1;
    requests.current.forEach(request => request.abort());
    requests.current = [];
  }, []);
  const begin = useCallback(() => {
    const request = new AbortController();
    requests.current.push(request);
    return { request, gen: generation.current };
  }, []);
  const active = useCallback((gen: number) => gen === generation.current, []);
  const transport = useCallback(() => authorizeBinanceRequest(accountId, httpPermission, 'movement_preview'), [accountId, httpPermission]);
  const closeRecordReview = useCallback(() => {
    recordSession.current?.request.abort();
    recordSession.current = null;
    setRecordReview(null);
  }, []);
  const closeIncomeReview = useCallback(() => {
    if (incomeInFlight.current) return;
    incomeRequest.current?.abort();
    incomeRequest.current = null;
    setIncomeReview(null);
  }, []);
  const closeBankReview = useCallback(() => {
    if (bankInFlight.current) return;
    bankRequest.current?.abort();
    bankRequest.current = null;
    setBankReview(null);
  }, []);
  const clearPreview = useCallback(() => {
    previewEpoch.current += 1;
    previewRequest.current?.abort();
    previewRequest.current = null;
    displayedFilter.current = null;
    closeRecordReview();
    closeIncomeReview();
    closeBankReview();
    resetResolution();
    setRefreshing(false);
    setPreview(null);
    setSelectedEvents(new Set());
    setExpandedEvents(new Set());
    setDestinationChoices(new Map());
    setReviewing(false);
  }, [closeRecordReview, closeIncomeReview, closeBankReview, resetResolution]);
  const editFilter = () => {
    clearPreview();
    setError('');
    setNotice('');
  };
  const updatePermission = useCallback((permission: BinanceHttpPermission | null) => {
    abortAll();
    incomeRequest.current?.abort();
    incomeRequest.current = null;
    incomeInFlight.current = false;
    setIncomeReview(null);
    bankRequest.current?.abort();
    bankRequest.current = null;
    bankInFlight.current = false;
    setBankReview(null);
    clearPreview();
    setPickerField(null);
    setHttpPermission(permission);
    setLoading(permission !== null);
    setSaving(false);
    setConfirming(false);
  }, [abortAll, clearPreview]);

  useFocusEffect(useCallback(() => {
    try { transport(); } catch { return; }
    const { request, gen } = begin();
    const requestedDraftRevision = settingsDraftRevision.current;
    Promise.all([binanceService.getSyncSettings(accountId, httpPermission, request.signal), binanceService.getPreviewAccounts(accountId, httpPermission, request.signal)])
      .then(([saved, accountRows]) => {
        if (!active(gen) || request.signal.aborted) return;
        reconcileSettings(saved, requestedDraftRevision);
        setAccounts(accountRows);
      })
      .catch(() => { if (active(gen)) setError('No se pudo cargar la configuración de vista previa.'); })
      .finally(() => { if (active(gen)) setLoading(false); });
    return () => request.abort();
  }, [accountId, httpPermission, transport, begin, active, reconcileSettings]));

  useFocusEffect(useCallback(() => () => {
    abortAll();
    incomeRequest.current?.abort();
    incomeRequest.current = null;
    incomeInFlight.current = false;
    setIncomeReview(null);
    bankRequest.current?.abort();
    bankRequest.current = null;
    bankInFlight.current = false;
    setBankReview(null);
    clearPreview();
    setPickerField(null);
    setHttpPermission(null);
    setLoading(false);
    setSaving(false);
    setReviewing(false);
    setConfirming(false);
  }, [abortAll, clearPreview]));

  useFocusEffect(useCallback(() => {
    if (!userId || !serverUrl) return;
    let focused = true;
    setPending('loading');
    binanceService.hasPendingConfirmation({ accountId, userId, serverUrl })
      .then(exists => { if (focused && !confirmationInFlight.current) setPending(exists ? 'pending' : 'none'); })
      .catch(() => { if (focused) setPending('unavailable'); });
    return () => { focused = false; };
  }, [accountId, serverUrl, userId]));

  const saveSettings = useCallback(async () => {
    if (saving || loading || confirmationInFlight.current || recordSession.current || associationInFlight.current) return;
    clearPreview();
    setSaving(true); setError('');
    const { request, gen } = begin();
    const submittedDraftRevision = settingsDraftRevision.current;
    try {
      transport();
      const body = startNow ? { default_destination_account: selectedDestination ? Number(selectedDestination) : null, start_now: true as const }
        : { default_destination_account: selectedDestination ? Number(selectedDestination) : null, import_from: cutoff || null };
      const updated = await binanceService.saveSyncSettings(accountId, body, httpPermission, request.signal);
      if (active(gen) && !request.signal.aborted) reconcileSettings(updated, submittedDraftRevision);
    } catch { if (active(gen)) setError('No se pudieron guardar los valores predeterminados. Revisa la fecha y la cuenta.'); }
    finally { if (active(gen)) setSaving(false); }
  }, [accountId, selectedDestination, cutoff, startNow, httpPermission, saving, loading, transport, begin, active, reconcileSettings, clearPreview]);

  const usesDates = Boolean(dateRange.date_from || dateRange.date_to);
  const busy = loading || refreshing;
  const refreshPreview = async () => {
    if (loading || saving || previewRequest.current || confirmationInFlight.current || recordSession.current || associationInFlight.current) return;
    const dayCount = Number(days);
    const validationError = usesDates ? previewDateRangeError(dateRange)
      : !Number.isInteger(dayCount) || dayCount < 1 || dayCount > 30 ? 'El rango debe estar entre 1 y 30 días.' : null;
    if (validationError) { setError(validationError); return; }
    const filter = usesDates ? dateRange : dayCount;
    clearPreview();
    setRefreshing(true); setError('');
    const request = new AbortController();
    previewRequest.current = request;
    const draftRevision = settingsDraftRevision.current === appliedDraftRevision.current ? appliedDraftRevision.current : null;
    try {
      if (transport() !== serverUrl) throw new Error('Backend de vista previa cambiado.');
      const data = await binanceService.previewMovements(accountId, filter, httpPermission, request.signal);
      if (previewRequest.current !== request || serverUrl !== getBinanceServerUrl()) return;
      if (reconcileSettings(data.settings, draftRevision)) {
        displayedFilter.current = filter;
        setPreview(data);
      } else setError('La configuración cambió. Actualiza la vista previa de Binance.');
    } catch { if (previewRequest.current === request) setError('No se pudo actualizar la vista previa de Binance.'); }
    finally {
      if (previewRequest.current === request) {
        previewRequest.current = null;
        setRefreshing(false);
      }
    }
  };

  const renderedEpoch = previewEpoch.current;
  const currentPreview = () => renderedEpoch === previewEpoch.current && displayedFilter.current !== null;
  const toggleEvent = (eventId: string) => setSelectedEvents(current => {
    const next = new Set(current);
    if (next.has(eventId)) next.delete(eventId); else next.add(eventId);
    return next;
  });

  const canPostEvent = (event: BinancePreviewEvent, config: BinanceSyncSettings) =>
    !heldForReview.current.has(event.id) && !linkedHere.current.has(event.id) && eligible(event, config, destinationChoices);
  const selected = preview?.events.filter(event => selectedEvents.has(event.id) && canPostEvent(event, preview.settings)) ?? [];
  const transportReady = Boolean(serverUrl && (serverUrl.startsWith('https://') ||
    (httpPermission?.accountId === accountId && httpPermission.serverUrl === serverUrl && httpPermission.purpose === 'movement_preview')));
  const canReview = Boolean(userId && transportReady && preview && settings?.revision === preview.settings.revision &&
    pending === 'none' && !busy && !saving && !confirming && !recordReview && !resolution.isOpen && selected.length > 0 && selected.length <= 100);
  const scope = userId && serverUrl ? { accountId, serverUrl, userId } : null;
  const canOpenRecordReview = Boolean(scope && transportReady && preview && !busy && !saving && !confirming && !reviewing && pending === 'none' && !incomeReview && !bankReview && !resolution.isOpen);
  type RecordSession = NonNullable<typeof recordSession.current>;
  const reviewActive = (session: RecordSession) => recordSession.current === session && active(session.gen) &&
    !session.request.signal.aborted && getBinanceServerUrl() === serverUrl;
  const updateReview = (session: RecordSession, patch: Partial<BinanceReviewState>) => {
    if (!reviewActive(session)) return;
    session.state = { ...session.state, ...patch };
    setRecordReview(session.state);
  };
  const loadCandidates = async (session: RecordSession, refresh = false) => {
    if (!scope) return;
    const signal = session.request.signal;
    try {
      let event = session.state.event;
      if (refresh) {
        const draftRevision = settingsDraftRevision.current === appliedDraftRevision.current ? appliedDraftRevision.current : null;
        const data = await binanceService.refreshAssociationPreview(scope, session.filter, httpPermission, signal);
        if (!reviewActive(session)) return;
        if (!reconcileSettings(data.settings, draftRevision)) throw new Error('Review settings changed');
        setPreview(data);
        setSelectedEvents(new Set());
        setExpandedEvents(new Set());
        const refreshed = data.events.find(row => row.id === event.id);
        if (!refreshed || !reviewable(refreshed)) {
          if (refreshed && linked(refreshed)) linkedHere.current.add(refreshed.id);
          closeRecordReview();
          setNotice(refreshed && linked(refreshed) ? 'Vinculado a un registro existente.' : 'El movimiento ya no está disponible para vincular.');
          return;
        }
        event = refreshed;
        updateReview(session, { event });
      }
      // Posting classification can be downgraded for historical or possible duplicate events.
      // The scoped candidates endpoint owns association compatibility.
      const result = await binanceService.getExistingRecords(scope, event.id, httpPermission, signal);
      if (!reviewActive(session)) return;
      if (!result || result.fingerprint !== event.fingerprint) {
        if (!refresh) await loadCandidates(session, true);
        else updateReview(session, { busy: false, message: 'El movimiento cambió. Cierra la revisión y actualiza la vista previa.' });
        return;
      }
      const { candidates } = result;
      updateReview(session, { candidates, busy: false, message: refresh && candidates.length ?
        'Se actualizaron los datos. Compara los importes y vuelve a elegir un registro.' : '' });
    } catch {
      updateReview(session, { busy: false, message: 'No se pudieron verificar los registros. Cierra la revisión y actualiza la vista previa.' });
    }
  };
  const openRecordReview = async (event: BinancePreviewEvent) => {
    const filter = displayedFilter.current;
    if (filter === null || !currentPreview() || !canOpenRecordReview || recordSession.current || associationInFlight.current || confirmationInFlight.current ||
        !reviewable(event) || linkedHere.current.has(event.id) || getBinanceServerUrl() !== serverUrl) return;
    heldForReview.current.add(event.id);
    setSelectedEvents(current => { const next = new Set(current); next.delete(event.id); return next; });
    setNotice('');
    const session = { ...begin(), filter, state: { event, candidates: [], selected: null, busy: true, message: 'Buscando registros compatibles…' } };
    recordSession.current = session;
    setRecordReview(session.state);
    await loadCandidates(session);
  };
  const submitAssociation = async () => {
    const session = recordSession.current;
    if (!scope || !session || !reviewActive(session) || associationInFlight.current || confirmationInFlight.current || session.state.busy) return;
    const { event, selected: candidate } = session.state;
    if (!candidate) return;
    associationInFlight.current = true;
    updateReview(session, { busy: true, message: 'Verificando el vínculo…' });
    try {
      const result = await binanceService.associateExistingRecord(scope, event, candidate, httpPermission, session.request.signal);
      if (!reviewActive(session)) return;
      if (result === 'linked') {
        linkedHere.current.add(event.id);
        setPreview(current => current && ({ ...current, events: current.events.map(row => row.id === event.id ?
          { ...row, status: 'consumed', existing_record_status: 'linked' } : row) }));
        closeRecordReview();
        setNotice('Vinculado a un registro existente.');
      } else if (result === 'stale') {
        updateReview(session, { candidates: [], selected: null, message: 'Actualizando los datos de revisión…' });
        await loadCandidates(session, true);
      } else {
        updateReview(session, { candidates: [], selected: null, busy: false, message: 'No se pudo verificar el vínculo. Cierra la revisión y actualiza la vista previa.' });
      }
    } catch {
      updateReview(session, { candidates: [], selected: null, busy: false, message: 'No se pudo verificar el vínculo. Cierra la revisión y actualiza la vista previa.' });
    } finally { associationInFlight.current = false; }
  };

  const openResolution = (event: BinancePreviewEvent) => {
    if (!scope || !canOpenRecordReview || recordSession.current || !currentPreview() ||
        linkedHere.current.has(event.id) || getBinanceServerUrl() !== serverUrl) return;
    setError('');
    setNotice('');
    return resolution.open({ scope, event, purpose: 'movement_preview',
      authorize: async () => httpPermission,
      onResolved: async action => {
        if (action === 'link') linkedHere.current.add(event.id);
        setNotice(resolutionNotice(action));
        await refreshPreview();
      },
      onDestinationSettings: () => {
        setNotice('Elige la cuenta destino predeterminada arriba, guarda y vuelve a actualizar la vista previa.');
        scrollView.current?.scrollTo({ y: 0, animated: true });
      },
      onRefreshList: refreshPreview,
      onOpenTransaction: transactionId => router.push(`/transaction/${transactionId}` as never) });
  };

  const openBankReview = async (event: BinancePreviewEvent) => {
    const conflict = binanceBankImportConflict(event);
    if (!conflict || !scope || !canOpenRecordReview || bankRequest.current || bankInFlight.current ||
        confirmationInFlight.current || associationInFlight.current || recordSession.current ||
        !currentPreview() || !reviewable(event) || linkedHere.current.has(event.id) ||
        getBinanceServerUrl() !== serverUrl) return;
    setError('');
    setNotice('');
    const { request, gen } = begin();
    bankRequest.current = request;
    setBankReview({ accountId, event, plan: null, selected: null, busy: true, message: 'Consultando la conciliación bancaria…' });
    try {
      const result = await loadBankReconciliation(scope, event, httpPermission, request.signal);
      if (!active(gen) || request.signal.aborted || bankRequest.current !== request) return;
      setBankReview(current => current && current.event.id === event.id ? {
        ...current,
        plan: result.status === 'ready' ? result.plan : null,
        busy: false,
        message: result.status === 'ready' ? ''
          : result.status === 'malformed' ? 'La conciliación bancaria no tiene un formato válido. No se puede convertir.'
            : 'No se pudo consultar la conciliación bancaria. Actualiza la vista previa.' } : current);
    } catch {
      if (!active(gen) || request.signal.aborted) return;
      setBankReview(current => current && current.event.id === event.id ? {
        ...current, plan: null, busy: false,
        message: 'No se pudo consultar la conciliación bancaria. Actualiza la vista previa.',
      } : current);
    } finally {
      if (bankRequest.current === request) bankRequest.current = null;
    }
  };

  const submitBankConversion = async () => {
    const current = bankReview;
    if (!scope || !current || !current.plan || !current.selected || current.busy || bankInFlight.current ||
        confirmationInFlight.current || associationInFlight.current || !transportReady) return;
    if (current.plan.fingerprint !== current.event.fingerprint) {
      setBankReview(null);
      setError('El movimiento cambió. Actualiza la vista previa antes de convertir.');
      return;
    }
    bankInFlight.current = true;
    const { request, gen } = begin();
    setBankReview({ ...current, busy: true, message: '' });
    try {
      const result = await convertBankReconciliation(scope, current.event, current.plan, current.selected, httpPermission, request.signal);
      if (!active(gen) || request.signal.aborted) return;
      setBankReview(null);
      if (result === 'converted') {
        setNotice('Coincidencia convertida. No se creó otro registro.');
        await refreshPreview();
      } else if (result === 'stale') {
        setError('Los datos cambiaron. Actualiza la vista previa antes de convertir.');
        clearPreview();
      } else {
        setError('No se pudo verificar la conversión. Actualiza la vista previa y revisa el estado antes de intentarlo de nuevo.');
        clearPreview();
      }
    } catch {
      if (!active(gen) || request.signal.aborted) return;
      setBankReview({ ...current, busy: false, message: 'No se pudo verificar la conversión. Revisa el estado antes de intentarlo de nuevo.' });
    } finally {
      bankInFlight.current = false;
      if (bankRequest.current === request) bankRequest.current = null;
    }
  };

  const openIncomeReview = (event: BinancePreviewEvent) => {
    const income = binanceNewIncome(event);
    if (!income || !canOpenRecordReview || incomeReview || incomeInFlight.current || !currentPreview() ||
        !reviewable(event) || linkedHere.current.has(event.id) || getBinanceServerUrl() !== serverUrl) return;
    setError('');
    setNotice('');
    setIncomeReview({ accountId, event, income, confirmed: emptyIncomeConfirmations(), busy: false, message: '' });
  };

  const toggleIncomeConfirmation = (confirmation: IncomeConfirmation) => {
    setIncomeReview(current => (current && !current.busy && !incomeInFlight.current
      ? { ...current, confirmed: { ...current.confirmed, [confirmation]: !current.confirmed[confirmation] } } : current));
  };

  const submitIncome = async () => {
    const current = incomeReview;
    if (!scope || !current || current.busy || incomeInFlight.current || !transportReady || !preview || busy || saving ||
        confirming || reviewing || pending !== 'none' || recordReview ||
        !incomeConfirmationsComplete(current.confirmed) || !currentPreview()) return;
    const income = binanceNewIncome(current.event);
    if (!income || income.fingerprint !== current.income.fingerprint) {
      setIncomeReview(null);
      setError('El movimiento cambió. Actualiza la vista previa antes de registrar el ingreso.');
      return;
    }
    incomeInFlight.current = true;
    const { request, gen } = begin();
    incomeRequest.current = request;
    setIncomeReview({ ...current, busy: true, message: '' });
    try {
      const result = await binanceService.registerNewIncome(scope, current.event, httpPermission, request.signal);
      if (!active(gen) || request.signal.aborted) return;
      setIncomeReview(null);
      if (result === 'created') {
        setNotice('Ingreso registrado.');
        await refreshPreview();
      } else if (result === 'already_consumed') {
        setNotice('Ese pago ya estaba registrado. No se creó otro ingreso.');
        await refreshPreview();
      } else if (result === 'stale') {
        setError('Los datos cambiaron. Actualiza la vista previa antes de registrar el ingreso.');
        clearPreview();
      } else {
        setError('No se pudo verificar el ingreso. Actualiza la vista previa y revisa el estado antes de intentarlo de nuevo.');
        clearPreview();
      }
    } catch {
      if (!active(gen) || request.signal.aborted) return;
      setIncomeReview({ ...current, busy: false, message: 'No se pudo verificar el ingreso. Revisa el estado antes de intentarlo de nuevo.' });
    } finally {
      incomeInFlight.current = false;
      if (incomeRequest.current === request) incomeRequest.current = null;
    }
  };

  const submitConfirmation = async (retry: boolean) => {
    if (!userId || !serverUrl || !transportReady || confirmationInFlight.current || recordSession.current || associationInFlight.current ||
      bankReview ||
      (retry ? pending !== 'pending' : !reviewing || !canReview || !preview || !currentPreview())) return;
    confirmationInFlight.current = true;
    setConfirming(true); setError(''); setNotice('');
    const { request, gen } = begin();
    const scope = { accountId, serverUrl, userId };
    try {
      const body = retry || !preview ? null : { settings_revision: preview.settings.revision,
        events: selected.map(({ id, fingerprint }) => {
          const destination = destinationChoices.get(id);
          return destination !== undefined ? { id, fingerprint, destination_account: destination } : { id, fingerprint };
        }) };
      const result = await binanceService.confirmMovements(scope, body, httpPermission, request.signal);
      if (!active(gen)) return;
      clearPreview();
      if (result === 'confirmed' || result === 'rejected') {
        setPending('none');
        if (result === 'confirmed') setNotice('Registro confirmado.');
        else setError('El servidor rechazó el registro. Actualiza la vista previa y confirma una nueva selección.');
      } else {
        setPending('pending');
        setError(result === 'conflict' ? 'El servidor informó un conflicto de confirmación. No se generará una clave nueva.' :
          'No se pudo verificar el resultado. Reintenta únicamente la confirmación guardada.');
      }
    } catch {
      const state = await binanceService.hasPendingConfirmation(scope).then(exists => exists ? 'pending' as const : 'none' as const, () => 'unavailable' as const);
      if (active(gen)) {
        setPending(state); setReviewing(false);
        setError('No se pudo confirmar con una sesión y un almacenamiento seguros.');
      }
    } finally {
      confirmationInFlight.current = false;
      if (active(gen)) setConfirming(false);
      else {
        // If a refocus raced cancellation, reload durable state without sending anything.
        const current = generation.current;
        binanceService.hasPendingConfirmation(scope).then(exists => {
          if (active(current) && !confirmationInFlight.current) setPending(exists ? 'pending' : 'none');
        }, () => { if (active(current)) setPending('unavailable'); });
      }
    }
  };

  const cutoffDay = useMemo(() => cutoff && Number.isFinite(Date.parse(cutoff)) ? accountingDay(new Date(cutoff)) : '', [cutoff]);
  const pickerDay = (pickerField && pickerField !== 'cutoff'
    ? dateRange[pickerField] || dateRange.date_from || dateRange.date_to
    : cutoffDay) || accountingDay(new Date());
  const pickerValue = useMemo(() => {
    const [year, month, day] = pickerDay.split('-').map(Number);
    const localDate = new Date();
    localDate.setHours(12, 0, 0, 0);
    localDate.setFullYear(year, month - 1, day);
    return localDate;
  }, [pickerDay]);
  const datePickerDisabled = saving || loading || (pickerField === 'cutoff' && (startNow || refreshing || confirming || Boolean(recordReview)));
  const pickerGeneration = generation.current;

  const destinations = accounts.filter(account => String(account.id) !== accountId);
  const serverConsent = serverUrl?.startsWith('http://') ? (
    <BinanceHttpPermissionControl
      key={`${accountId}:${serverUrl}:movement_preview`}
      accountId={accountId} serverUrl={serverUrl} purpose="movement_preview" disabled={busy || saving || confirming}
      warningText={`Se enviarán datos financieros de vista previa, revisión, vinculación y confirmación a ${serverUrl} sin HTTPS. Se usa tu sesión de la app, no tus claves de API de Binance. Verifica tu red privada; el permiso solo dura esta vista y esta cuenta.`}
      onPermissionChange={updatePermission}
    />
  ) : null;

  return (
    <SafeAreaView className="flex-1 bg-gray-950">
      <ScrollView ref={scrollView} className="flex-1 px-6" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-center mt-6 mb-6">
          <TouchableOpacity onPress={() => router.back()} className="w-12 h-12 rounded-2xl bg-white/5 justify-center items-center">
            <Ionicons name="arrow-back" size={20} color="white" />
          </TouchableOpacity>
          <Typography variant="h3" weight="bold" className="text-white ml-4">Movimientos de Binance</Typography>
        </View>
        {serverConsent}
        <GlassCard intensity="low" className="p-5 mb-5">
          <Typography className="text-white mb-3">La vista previa no modifica el libro mayor. Solo se registran los movimientos que selecciones y confirmes.</Typography>
          <Typography variant="caption" className="text-amber-300 mb-4">Tus datos actuales de desarrollo y producción no están sincronizados. Elige desde cuándo considerar movimientos nuevos; los registros manuales anteriores no se vinculan automáticamente.</Typography>
          <Typography weight="semibold" className="text-white mb-2">Cuenta destino predeterminada</Typography>
          {destinations.map(account => (
             <TouchableOpacity key={String(account.id)} disabled={saving || busy} onPress={() => { settingsDraftRevision.current += 1; setSelectedDestination(String(account.id)); }} className="flex-row items-center py-3">
              <Ionicons name={selectedDestination === String(account.id) ? 'radio-button-on' : 'radio-button-off'} size={20} color="#a5b4fc" />
              <Typography className="text-white ml-3">{account.name} · {account.currency_detail.code}</Typography>
            </TouchableOpacity>
          ))}
          <Typography variant="caption" className="text-ink-secondary mt-2">Límite inicial de importación</Typography>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Fecha de inicio de importación" accessibilityValue={{ text: cutoffDay || 'Sin fecha seleccionada' }} disabled={startNow || saving || busy || confirming || Boolean(recordReview)} onPress={() => setPickerField('cutoff')} className="flex-row items-center justify-between border border-white/15 rounded-xl px-3 py-3 mt-2">
            <Typography className="text-white">{cutoffDay || 'Seleccionar fecha'}</Typography>
            <Ionicons name="calendar-outline" size={20} color="#a5b4fc" />
          </TouchableOpacity>
          <TouchableOpacity disabled={saving || busy} onPress={() => { settingsDraftRevision.current += 1; setPickerField(null); setStartNow(true); setCutoff(''); }} className="flex-row items-center py-3">
            <Ionicons name={startNow ? 'checkbox' : 'square-outline'} size={20} color="#a5b4fc" />
            <Typography className="text-white ml-3">Comenzar desde ahora</Typography>
          </TouchableOpacity>
          <Button title="Guardar valores predeterminados" loading={saving} disabled={saving || busy} onPress={saveSettings} className="mt-2" />
          {settings && <Typography variant="caption" className="text-ink-tertiary mt-2">Configuración v{settings.revision} · USDT nominal a {settings.ledger_currency}</Typography>}
        </GlassCard>
        <GlassCard intensity="low" className="p-5 mb-5">
          <Typography weight="semibold" className="text-white mb-2">Actualizar vista previa</Typography>
          <Typography variant="caption" className="text-ink-secondary mb-2">Usa días recientes o elige Desde y Hasta (1 a 30 fechas inclusive). Solo se consulta una página por fuente; el historial puede estar incompleto.</Typography>
          {!usesDates && <TextInput value={days} onChangeText={value => {
            if (value === days) return;
            editFilter();
            setDays(value);
          }} keyboardType="number-pad" accessibilityLabel="Días de historial" className="text-white border border-white/15 rounded-xl px-3 py-3 mb-3" />}
          {previewDateFields.map(([field, label]) => (
            <TouchableOpacity key={field} accessibilityRole="button" accessibilityLabel={label}
              accessibilityValue={{ text: dateRange[field] || 'Sin fecha seleccionada' }}
              disabled={saving || loading} onPress={() => setPickerField(field)}
              className="flex-row items-center justify-between border border-white/15 rounded-xl px-3 py-3 mb-3">
              <Typography className="text-white">{label}: {dateRange[field] || 'Seleccionar fecha'}</Typography>
              <Ionicons name="calendar-outline" size={20} color="#a5b4fc" />
            </TouchableOpacity>
          ))}
          {usesDates && <Button title="Usar días de historial" disabled={saving || loading} onPress={() => {
            editFilter();
            setPickerField(null);
            setDateRange(emptyRange);
          }} />}
          <Button title="Actualizar vista previa" loading={busy} disabled={busy || saving || confirming || Boolean(recordReview)} onPress={refreshPreview} />
        </GlassCard>
        {error !== '' && <Typography accessibilityLiveRegion="polite" className="text-rose-300 mb-4">{error}</Typography>}
        {notice !== '' && <Typography accessibilityLiveRegion="polite" className="text-white mb-4">{notice}</Typography>}
        {!!userId && pending === 'unavailable' && <Typography className="text-amber-300 mb-4">La confirmación no está disponible sin almacenamiento privado.</Typography>}
        {pending === 'pending' && <GlassCard intensity="low" className="p-4 mb-3">
          <Typography className="text-white mb-2">Hay una confirmación guardada. El reintento envía solo la solicitud original.</Typography>
          <Button title="Reintentar confirmación" disabled={!transportReady || confirming || busy || saving} loading={confirming} onPress={() => submitConfirmation(true)} />
        </GlassCard>}
        <Typography variant="caption" className="text-ink-tertiary mb-3">Sin cobertura de tarjeta verificada. Los movimientos ambiguos quedan para revisión.</Typography>
        {busy && <ActivityIndicator color="#a5b4fc" />}
        {preview?.warnings.map(warning => <Typography key={warning} variant="caption" className="text-amber-300 mb-2">{warning}</Typography>)}
        {preview && <BinancePreviewMovements preview={preview} selectedEvents={selectedEvents} expandedEvents={expandedEvents}
          describe={event => {
            const isLinked = linked(event) || linkedHere.current.has(event.id);
            const conflict = binanceBankImportConflict(event);
            const selectable = !conflict && canPostEvent(event, preview.settings);
            const historical = event.status === 'history' || event.history_only;
            const income = !conflict && !isLinked && reviewable(event) && Boolean(binanceNewIncome(event));
            const resolvable = !isLinked && needsP2pResolution(event);
            const needsDestination = isUsdDestinationChoice(event);
            const hasValidUsdAccounts = preview.settings.usd_accounts?.some(a => typeof a.id === 'number' && typeof a.name === 'string') ?? false;
            const chosenDestinationId = destinationChoices.get(event.id);
            const chosenDestination = chosenDestinationId !== undefined
              ? preview.settings.usd_accounts?.find(a => a.id === chosenDestinationId)?.name ?? null
              : null;
            const status = isLinked ? 'Vinculado a un registro existente' :
              event.existing_record_status === 'imported' ? 'Ya importado' : event.status === 'consumed' ? 'Ya procesado' :
                conflict ? 'Coincide con un ingreso de Bancamiga · revisa la conciliación bancaria' :
                  needsDestination ? (chosenDestination ? `Destino: ${chosenDestination}` : 'Selecciona cuenta destino USD') :
                    selectable ? 'Disponible para revisar como nuevo' : historical ?
                      'Solo historial · no se puede registrar como nuevo' : 'Requiere revisión';
            const dialogBusy = busy || saving || reviewing || pending !== 'none' || confirming ||
              Boolean(recordReview) || Boolean(incomeReview) || Boolean(bankReview);
            return { isLinked, selectable, status,
              selectionDisabled: dialogBusy,
              showResolution: resolvable,
              resolutionDisabled: !canOpenRecordReview || Boolean(recordReview),
              showReview: !resolvable && !conflict && !isLinked && reviewable(event) && !needsDestination,
              reviewDisabled: !canOpenRecordReview || Boolean(recordReview) || Boolean(incomeReview) || Boolean(bankReview),
              showIncome: income,
              incomeDisabled: !canOpenRecordReview || Boolean(recordReview) || Boolean(incomeReview) || Boolean(bankReview),
              showBankReconciliation: Boolean(conflict) && !isLinked && reviewable(event),
              bankReconciliationDisabled: !canOpenRecordReview || Boolean(recordReview) || Boolean(incomeReview) || Boolean(bankReview),
              showDestinationPicker: needsDestination && !isLinked && !conflict && hasValidUsdAccounts,
              onChooseDestination: needsDestination && !isLinked && !conflict && hasValidUsdAccounts ? () => setPickerEventId(event.id) : undefined,
              chosenDestination };
          }}
          onSelect={event => {
            if (currentPreview() && !recordSession.current && !confirmationInFlight.current && canPostEvent(event, preview.settings)) toggleEvent(event.id);
          }}
          onReview={openRecordReview}
          onIncome={openIncomeReview}
          onBankReconciliation={openBankReview}
          onResolve={openResolution}
          onToggleDetails={id => setExpandedEvents(current => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
          })} />}
        {preview && !!userId && pending === 'none' && !reviewing && <Button title="Revisar selección" disabled={!canReview} onPress={() => { if (canReview && currentPreview()) setReviewing(true); }} />}
        {preview && reviewing && pending === 'none' && <GlassCard intensity="low" className="p-4 mb-3">
          <Typography className="text-white mb-2">Se registrarán {selected.length} movimientos seleccionados. Verifica los importes antes de confirmar.</Typography>
          {selected.map(event => <View key={event.id} className="mb-2">
            <Typography className="text-white">{event.title ?? event.source}</Typography>
            {isUsdDestinationChoice(event) && destinationChoices.get(event.id) && (
              <Typography className="text-indigo-300">
                {`Destino: ${preview.settings.usd_accounts?.find(a => a.id === destinationChoices.get(event.id))?.name ?? ''}`}
              </Typography>
            )}
            {postedAmounts(event, preview.settings.ledger_currency)}
          </View>)}
          <Button title="Confirmar registro" disabled={!canReview} loading={confirming} onPress={() => submitConfirmation(false)} />
          <Button title="Volver a la selección" disabled={confirming} onPress={() => setReviewing(false)} />
        </GlassCard>}
        {!!preview?.balances.length && <BinanceCurrentBalances balances={preview.balances} />}
        <View className="h-16" />
      </ScrollView>
      <DatePickerBottomSheet
        isVisible={pickerField !== null && !datePickerDisabled}
        value={pickerValue}
        title={pickerField === 'date_from' ? 'Desde' : pickerField === 'date_to' ? 'Hasta' : 'Seleccionar fecha de inicio'}
        onClose={() => setPickerField(null)}
        onSelectDate={date => {
          if (!pickerField || datePickerDisabled || !active(pickerGeneration)) return;
          if (pickerField === 'cutoff') {
            settingsDraftRevision.current += 1;
            setCutoff(startOfAccountingDay(date));
            return;
          }
          const key = dateKey(...pickerDateParts(date));
          if (key === dateRange[pickerField]) return;
          editFilter();
          setDateRange(current => ({ ...current, [pickerField]: key }));
        }}
      />
      {recordReview && preview && <BinanceExistingRecordReview review={recordReview} currency={preview.settings.ledger_currency}
        onClose={closeRecordReview} onConfirm={submitAssociation} onSelect={candidate => {
          const session = recordSession.current;
          if (session && !session.state.busy && !associationInFlight.current && session.state.candidates.includes(candidate)) {
            updateReview(session, { selected: candidate });
          }
        }} />}
      {incomeReview && <BinanceNewIncomeReview review={incomeReview} onToggle={toggleIncomeConfirmation}
        onConfirm={submitIncome} onClose={closeIncomeReview} />}
      {bankReview && <BinanceBankReconciliationReview review={bankReview}
        onClose={closeBankReview}
        onSelect={candidate => {
          if (!bankInFlight.current) setBankReview(current => (current && !current.busy ? { ...current, selected: candidate } : current));
        }}
        onConfirm={submitBankConversion} />}
      {resolution.sheet}
      {pickerEventId && preview?.settings.usd_accounts && (
        <BinanceUsdDestinationPicker
          visible={pickerEventId !== null}
          accounts={preview.settings.usd_accounts.filter(a => typeof a.id === 'number' && typeof a.name === 'string')}
          onClose={() => setPickerEventId(null)}
          onSelect={accountId => {
            if (pickerEventId) {
              setDestinationChoices(prev => new Map(prev).set(pickerEventId, accountId));
            }
            setPickerEventId(null);
          }}
        />
      )}
    </SafeAreaView>
  );
}
