import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BinanceExistingRecordReview, movementLegViews, movementLegs,
  type BinanceReviewState } from '@/components/binance/BinanceExistingRecordReview';
import { BinanceNewIncomeReview, emptyIncomeConfirmations, incomeConfirmationsComplete,
  type BinanceIncomeReviewState, type IncomeConfirmation } from '@/components/binance/BinanceNewIncomeReview';
import { BinanceBankReconciliationReview,
  type BinanceBankReconciliationReviewState } from '@/components/binance/BinanceBankReconciliationReview';
import { BinancePendingSelectionReview,
  type BinanceSelectionReviewItem } from '@/components/binance/BinancePendingSelectionReview';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import { binanceConfirmationUserId, binanceDisplayLegs, binanceNewIncome, binanceService, getBinanceServerUrl,
  type BinancePreviewEvent } from '@/services/binanceService';
import { convertBankReconciliation, loadBankReconciliation } from '@/services/binanceBankReconciliationService';
import { binanceBankImportConflict } from '@/utils/binanceBankReconciliation';
import { useAuth } from '@/contexts/AuthContext';
import { BinanceUsdDestinationPicker } from '@/components/binance/BinanceUsdDestinationPicker';
import { resolutionNotice, useBinanceP2pResolution } from '@/components/binance/BinanceP2pResolution';
import { isPositiveInteger } from '@/services/binancePendingConfirmation';
import {
  BinanceHistoryPendingRunner, HISTORY_PURPOSE, historyConfirmBody, historyEventLabel,
  isUsdDestinationActionable, isUsdDestinationChoice,
  type HistoryAccountView, type HistoryDestinationChoice, type HistoryPendingEntry, type HistoryPendingView,
} from '@/services/binanceHistoryPending';
import {
  parseP2pConflictDiagnostic,
  p2pConflictDiagnosticLabel,
  p2pConflictDiagnosticAction,
  formatDifferingFields,
  needsP2pResolution,
} from '@/services/binanceP2pConflictReview';

interface Props {
  // Optional explicit scope for tests; Historial resolves the session and backend itself.
  userId?: string | null;
  serverUrl?: string | null;
  onPosted?: () => void;
  now?: () => number; // Optional clock for tests; defaults to Date.now()
}

type ReviewState = BinanceReviewState & { accountId: string };

// Historial is a tab, so the section follows focus. Environments that provide a reduced
// router stub still mount once through the same effect shape.
function useMountEffect(callback: () => void | (() => void)) {
  useEffect(() => callback(), [callback]);
}
const useSectionFocus: typeof useFocusEffect = typeof useFocusEffect === 'function' ? useFocusEffect : useMountEffect;

// The exact legs are shown inline, mirroring the preview wording, so Historial does not
// pull the whole preview list module (and its formatters) into the history feed. Incoming
// verified Pay and trusted BUY rows only display the backend-provided read-only legs.
function postedLegs(event: BinancePreviewEvent, currency: string) {
  return movementLegViews(movementLegs(event, currency));
}

// A single backend-trusted credit leg identifies a verified incoming Pay movement.
function incomingPay(event: BinancePreviewEvent): boolean {
  if (event.source !== 'pay' || event.kind !== 'review') return false;
  const legs = binanceDisplayLegs(event) ?? [];
  return legs.length === 1 && legs[0].direction === 'credit';
}

function entryLabel(event: BinancePreviewEvent): string {
  return incomingPay(event) ? 'Abono por Binance Pay' : historyEventLabel(event);
}

function sortableTimestamp(value: string | null): number {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY;
}

const pendingDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', year: 'numeric',
});

function pendingDateLabel(value: string | null): string {
  const instant = value ? new Date(value) : null;
  return instant && Number.isFinite(instant.getTime()) ? pendingDateFormatter.format(instant) : 'Sin fecha informada';
}

// Foreground-only Binance proposals inside Historial. Read-only until the user selects
// eligible movements and confirms; there is no scheduler, background polling or auto-posting.
export function BinanceHistoryPending({ userId: explicitUserId, serverUrl: explicitServerUrl, onPosted, now }: Props) {
  const { user, isLoading: authLoading } = useAuth();
  const userId = explicitUserId !== undefined ? explicitUserId
    : (!authLoading && user?.authenticated === true ? binanceConfirmationUserId(user.id) : null);
  const serverUrl = explicitServerUrl !== undefined ? explicitServerUrl : getBinanceServerUrl();
  const scopeKey = JSON.stringify([userId, serverUrl]);
  const runnerRef = useRef<{ key: string; runner: BinanceHistoryPendingRunner } | null>(null);
  if (!runnerRef.current || runnerRef.current.key !== scopeKey) {
    runnerRef.current = {
      key: scopeKey,
      runner: new BinanceHistoryPendingRunner({ userId, serverUrl: () => serverUrl, now }),
    };
  }
  const runner = runnerRef.current.runner;
  const [view, setView] = useState<HistoryPendingView>(() => runner.snapshot());
  const [selection, setSelection] = useState<{ accountId: string; ids: string[] } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [pendingAccounts, setPendingAccounts] = useState<string[]>([]);
  const [review, setReview] = useState<ReviewState | null>(null);
  const [incomeReview, setIncomeReview] = useState<BinanceIncomeReviewState | null>(null);
  const [bankReview, setBankReview] = useState<BinanceBankReconciliationReviewState | null>(null);
  // USD destination choices: eventId -> { accountId, fingerprint }. USD P2P events require an explicit choice
  // before they become selectable. No default, no automatic first choice. Fingerprint invalidates on snapshot refresh.
  const [destinationChoices, setDestinationChoices] = useState<Map<string, HistoryDestinationChoice>>(new Map());
  const [pickerEventId, setPickerEventId] = useState<string | null>(null);
  const confirmInFlight = useRef(false);
  const confirmRequest = useRef<AbortController | null>(null);
  const reviewRequest = useRef<AbortController | null>(null);
  const incomeRequest = useRef<AbortController | null>(null);
  const incomeInFlight = useRef(false);
  const bankRequest = useRef<AbortController | null>(null);
  const bankInFlight = useRef(false);
  const lifecycle = useRef(0);
  const resolution = useBinanceP2pResolution();
  const router = useRouter();

  useEffect(() => {
    setView(runner.snapshot());
    return runner.subscribe(setView);
  }, [runner]);

  // Invalidate destination choices when the preview snapshot changes (different fingerprint).
  // This ensures we never silently reuse a choice for another snapshot.
  useEffect(() => {
    setDestinationChoices(prev => {
      const next = new Map(prev);
      let changed = false;
      for (const [eventId, choice] of next.entries()) {
        // Find the current event across all accounts
        const currentEvent = view.accounts
          .flatMap(account => account.preview?.events ?? [])
          .find(event => event.id === eventId);
        // Remove choice if event no longer exists or fingerprint changed
        if (!currentEvent || currentEvent.fingerprint !== choice.fingerprint) {
          next.delete(eventId);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [view]);

  useEffect(() => {
    const token = lifecycle.current;
    return () => {
      if (lifecycle.current === token) lifecycle.current += 1;
      reviewRequest.current?.abort();
      reviewRequest.current = null;
      incomeRequest.current?.abort();
      incomeRequest.current = null;
      incomeInFlight.current = false;
      setIncomeReview(null);
      bankRequest.current?.abort();
      bankRequest.current = null;
      bankInFlight.current = false;
      setBankReview(null);
      confirmRequest.current?.abort();
      confirmRequest.current = null;
      resolution.reset();
    };
  }, []);

  useSectionFocus(useCallback(() => {
    runner.focus().catch(() => {});
    return () => {
      runner.stop();
      reviewRequest.current?.abort();
      reviewRequest.current = null;
      incomeRequest.current?.abort();
      incomeRequest.current = null;
      incomeInFlight.current = false;
      setIncomeReview(null);
      bankRequest.current?.abort();
      bankRequest.current = null;
      bankInFlight.current = false;
      setBankReview(null);
      setReview(null);
      setReviewing(false);
      resolution.reset();
    };
  }, [runner]));

  // Historial never offers an HTTP account chooser, permission switch or server details.
  // Repeat renders must not trigger a permission callback or any account/preview request.
  const accountSignature = view.accounts.map(account => account.accountId).join(',');
  useEffect(() => {
    if (!userId || !serverUrl || accountSignature === '') return;
    let cancelled = false;
    (async () => {
      const found: string[] = [];
      for (const accountId of accountSignature.split(',')) {
        try {
          if (await binanceService.hasPendingConfirmation({ accountId, serverUrl, userId })) found.push(accountId);
        } catch {
          // Durable state unavailable: keep the rest of the section usable, never retry blindly.
        }
      }
      if (!cancelled) setPendingAccounts(found);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountSignature, userId, serverUrl]);

  const scopeFor = (accountId: string) => (userId && serverUrl ? { accountId, serverUrl, userId } : null);

  const toggleSelect = (accountId: string, eventId: string) => {
    const entry = view.accounts.find(account => account.accountId === accountId)?.proposals?.entries
      .find(row => row.event.id === eventId);
    // A bank-first conflict never joins the ordinary batch, even if a stale proposal said so.
    if (!entry || binanceBankImportConflict(entry.event)) return;
    // USD P2P events with requires_usd_destination_choice become selectable at the component level
    // once the user picks a destination with matching fingerprint. The service-level selectable flag
    // remains false for these events; the shared guard checks both choice existence and fingerprint.
    const usdChoice = isUsdDestinationChoice(entry.event);
    if (usdChoice) {
      if (!isUsdDestinationActionable(entry.event, destinationChoices)) return;
    } else if (!entry.selectable) {
      return;
    }
    setSelection(current => {
      const base = current && current.accountId === accountId ? current.ids : [];
      const ids = base.includes(eventId) ? base.filter(id => id !== eventId) : [...base, eventId];
      return ids.length ? { accountId, ids } : null;
    });
    setNotice('');
    setError('');
  };

  const selectedAccount: HistoryAccountView | null = selection
    ? view.accounts.find(account => account.accountId === selection.accountId) ?? null
    : null;
  const selectedEntries: HistoryPendingEntry[] = selectedAccount?.proposals
    ? selectedAccount.proposals.entries.filter(entry => {
      if (!selection?.ids.includes(entry.event.id)) return false;
      if (binanceBankImportConflict(entry.event)) return false;
      // USD P2P events arrive with status 'review' (selectable: false from service) but become
      // selectable at the component level once the user picks a destination with matching fingerprint.
      if (isUsdDestinationChoice(entry.event)) return isUsdDestinationActionable(entry.event, destinationChoices);
      return entry.selectable;
    })
    : [];
  const selectedCurrency = selectedAccount?.preview?.settings.ledger_currency ?? 'USD';
  const usdAccounts = selectedAccount?.preview?.settings.usd_accounts ?? [];
  const reviewItems: BinanceSelectionReviewItem[] = selectedAccount
    ? selectedEntries.map(entry => {
      const chosenDestination = isUsdDestinationChoice(entry.event)
        ? usdAccounts.find(a => a.id === destinationChoices.get(entry.event.id)?.accountId)?.name ?? null
        : null;
      return {
        id: entry.event.id,
        title: entry.event.title ?? entryLabel(entry.event),
        dateLabel: pendingDateLabel(entry.event.timestamp),
        sourceAccount: selectedAccount.accountName,
        destinationAccount: chosenDestination ?? entry.event.destination_account?.name ?? null,
        legs: postedLegs(entry.event, selectedCurrency),
      };
    })
    : [];

  const openReview = async (account: HistoryAccountView, event: BinancePreviewEvent) => {
    const scope = scopeFor(account.accountId);
    if (!scope || reviewRequest.current || confirmInFlight.current || review) return;
    let permission: Awaited<ReturnType<typeof runner.authorizeAccount>>;
    try {
      permission = await runner.authorizeAccount(account.accountId);
    } catch {
      setError('El permiso HTTP guardado para esta cuenta no está disponible. Actívalo desde la cuenta de Binance.');
      return;
    }
    const controller = new AbortController();
    reviewRequest.current = controller;
    setError('');
    setNotice('');
    setReview({ accountId: account.accountId, event, candidates: [], selected: null, busy: true, message: 'Buscando registros compatibles…' });
    try {
      const result = await binanceService.getExistingRecords(scope, event.id, permission, controller.signal, HISTORY_PURPOSE);
      if (reviewRequest.current !== controller || controller.signal.aborted) return;
      if (!result || result.fingerprint !== event.fingerprint) {
        setReview({ accountId: account.accountId, event, candidates: [], selected: null, busy: false,
          message: 'El movimiento cambió. Cierra la revisión y actualiza la lista antes de vincular.' });
        return;
      }
      setReview({ accountId: account.accountId, event, candidates: result.candidates, selected: null, busy: false,
        message: result.candidates.length ? '' : 'No hay registros compatibles. El movimiento queda para revisión.' });
    } catch {
      if (reviewRequest.current !== controller) return;
      setReview({ accountId: account.accountId, event, candidates: [], selected: null, busy: false,
        message: 'No se pudieron verificar los registros existentes.' });
    } finally {
      if (reviewRequest.current === controller) reviewRequest.current = null;
    }
  };

  const submitAssociation = async () => {
    if (!review || !review.selected || review.busy || confirmInFlight.current) return;
    const scope = scopeFor(review.accountId);
    if (!scope) return;
    let permission: Awaited<ReturnType<typeof runner.authorizeAccount>>;
    try {
      permission = await runner.authorizeAccount(review.accountId);
    } catch {
      setReview({ ...review, busy: false, message: 'El permiso HTTP guardado para esta cuenta no está disponible.' });
      return;
    }
    const controller = new AbortController();
    reviewRequest.current = controller;
    setReview({ ...review, busy: true, message: 'Verificando el vínculo…' });
    try {
      const result = await binanceService.associateExistingRecord(scope, review.event, review.selected,
        permission, controller.signal, HISTORY_PURPOSE);
      if (reviewRequest.current !== controller || controller.signal.aborted) return;
      setReview(null);
      if (result === 'linked') {
        runner.markLinked(review.accountId, review.event.id);
        setNotice('Vinculado a un registro existente. No se creó ningún registro nuevo.');
      } else if (result === 'stale') {
        await runner.refreshAccount(review.accountId);
        setNotice('Los datos cambiaron. Revisa los movimientos actualizados antes de vincular.');
      } else {
        setError('No se pudo verificar el vínculo. La lista se actualizará y puedes intentarlo de nuevo.');
      }
    } catch {
      if (reviewRequest.current !== controller) return;
      setReview({ ...review, candidates: [], selected: null, busy: false, message: 'No se pudo verificar el vínculo.' });
    } finally {
      if (reviewRequest.current === controller) reviewRequest.current = null;
    }
  };

  const openResolution = (account: HistoryAccountView, event: BinancePreviewEvent) => {
    const scope = scopeFor(account.accountId);
    if (!scope || confirmInFlight.current || review || incomeReview || bankReview) return;
    setError('');
    setNotice('');
    return resolution.open({ scope, event, purpose: HISTORY_PURPOSE,
      authorize: () => runner.authorizeAccount(account.accountId),
      onResolved: async action => {
        setNotice(resolutionNotice(action));
        runner.markLinked(account.accountId, event.id);
        onPosted?.();
        await runner.refreshAccount(account.accountId);
      },
      onDestinationSettings: () => router.push(`/accounts/binance/sync/${account.accountId}` as never),
      onRefreshList: () => runner.refreshAccount(account.accountId),
      onOpenTransaction: transactionId => router.push(`/transaction/${transactionId}` as never) });
  };

  const openIncomeReview = async (account: HistoryAccountView, event: BinancePreviewEvent) => {
    const income = binanceNewIncome(event);
    const scope = scopeFor(account.accountId);
    if (!income || !scope || incomeRequest.current || incomeInFlight.current || confirmInFlight.current ||
        review || incomeReview || event.status === 'consumed' || event.existing_record_status === 'linked' ||
        event.existing_record_status === 'imported') return;
    try {
      await runner.authorizeAccount(account.accountId);
    } catch {
      setError('El permiso HTTP guardado para esta cuenta no está disponible. Actívalo desde la cuenta de Binance.');
      return;
    }
    setError('');
    setNotice('');
    setIncomeReview({ accountId: account.accountId, event, income, confirmed: emptyIncomeConfirmations(), busy: false, message: '' });
  };

  const toggleIncomeConfirmation = (confirmation: IncomeConfirmation) => {
    setIncomeReview(current => (current && !current.busy && !incomeInFlight.current
      ? { ...current, confirmed: { ...current.confirmed, [confirmation]: !current.confirmed[confirmation] } } : current));
  };

  const closeIncomeReview = () => {
    if (incomeInFlight.current) return;
    incomeRequest.current?.abort();
    incomeRequest.current = null;
    setIncomeReview(null);
  };

  const submitIncome = async () => {
    const current = incomeReview;
    if (!current || current.busy || incomeInFlight.current || !incomeConfirmationsComplete(current.confirmed)) return;
    const scope = scopeFor(current.accountId);
    const income = binanceNewIncome(current.event);
    if (!scope || !income || income.fingerprint !== current.income.fingerprint) {
      setIncomeReview(null);
      setError('El movimiento cambió. Actualiza la lista antes de registrar el ingreso.');
      return;
    }
    let permission: Awaited<ReturnType<typeof runner.authorizeAccount>>;
    // Claim before the first await so repeated taps cannot dispatch a second income.
    incomeInFlight.current = true;
    try {
      permission = await runner.authorizeAccount(current.accountId);
    } catch {
      incomeInFlight.current = false;
      setIncomeReview({ ...current, busy: false, message: 'El permiso HTTP guardado para esta cuenta no está disponible.' });
      return;
    }
    const token = lifecycle.current;
    const controller = new AbortController();
    incomeRequest.current = controller;
    setIncomeReview({ ...current, busy: true, message: '' });
    try {
      const result = await binanceService.registerNewIncome(scope, current.event, permission, controller.signal, HISTORY_PURPOSE);
      if (lifecycle.current !== token || incomeRequest.current !== controller || controller.signal.aborted) return;
      setIncomeReview(null);
      if (result === 'created') {
        setNotice('Ingreso registrado.');
        onPosted?.();
        await runner.refreshAccount(current.accountId);
      } else if (result === 'already_consumed') {
        setNotice('Ese pago ya estaba registrado. No se creó otro ingreso.');
        await runner.refreshAccount(current.accountId);
      } else if (result === 'stale') {
        setError('Los datos cambiaron. Revisa los movimientos actualizados antes de registrar el ingreso.');
        await runner.refreshAccount(current.accountId);
      } else {
        setError('No se pudo verificar el ingreso. Revisa la lista actualizada antes de intentarlo de nuevo.');
        await runner.refreshAccount(current.accountId);
      }
    } catch {
      if (lifecycle.current !== token || incomeRequest.current !== controller) return;
      setIncomeReview({ ...current, busy: false, message: 'No se pudo verificar el ingreso. Revisa la lista antes de intentarlo de nuevo.' });
    } finally {
      incomeInFlight.current = false;
      if (incomeRequest.current === controller) incomeRequest.current = null;
    }
  };

  const openBankReview = async (account: HistoryAccountView, event: BinancePreviewEvent) => {
    const conflict = binanceBankImportConflict(event);
    const scope = scopeFor(account.accountId);
    if (!conflict || !scope || bankRequest.current || bankInFlight.current || confirmInFlight.current ||
        review || incomeReview || bankReview || event.status === 'consumed' ||
        event.existing_record_status === 'linked' || event.existing_record_status === 'imported') return;
    let permission: Awaited<ReturnType<typeof runner.authorizeAccount>>;
    try {
      permission = await runner.authorizeAccount(account.accountId);
    } catch {
      setError('El permiso HTTP guardado para esta cuenta no está disponible. Actívalo desde la cuenta de Binance.');
      return;
    }
    const token = lifecycle.current;
    const controller = new AbortController();
    bankRequest.current = controller;
    setError('');
    setNotice('');
    setBankReview({ accountId: account.accountId, event, plan: null, selected: null, busy: true,
      message: 'Consultando la conciliación bancaria…' });
    try {
      const result = await loadBankReconciliation(scope, event, permission, controller.signal, HISTORY_PURPOSE);
      if (lifecycle.current !== token || bankRequest.current !== controller || controller.signal.aborted) return;
      setBankReview(current => current && current.event.id === event.id ? {
        ...current,
        plan: result.status === 'ready' ? result.plan : null,
        busy: false,
        message: result.status === 'ready' ? ''
          : result.status === 'malformed' ? 'La conciliación bancaria no tiene un formato válido. No se puede convertir.'
            : 'No se pudo consultar la conciliación bancaria. Actualiza la lista.',
      } : current);
    } catch {
      if (lifecycle.current !== token || bankRequest.current !== controller) return;
      setBankReview(current => current && current.event.id === event.id ? {
        ...current, plan: null, busy: false,
        message: 'No se pudo consultar la conciliación bancaria. Actualiza la lista.',
      } : current);
    } finally {
      if (bankRequest.current === controller) bankRequest.current = null;
    }
  };

  const closeBankReview = () => {
    if (bankInFlight.current) return;
    bankRequest.current?.abort();
    bankRequest.current = null;
    setBankReview(null);
  };

  const submitBankConversion = async () => {
    const current = bankReview;
    if (!current || !current.plan || !current.selected || current.busy || bankInFlight.current ||
        confirmInFlight.current || !userId || !serverUrl) return;
    const scope = scopeFor(current.accountId);
    if (!scope || current.plan.fingerprint !== current.event.fingerprint) {
      setBankReview(null);
      setError('El movimiento cambió. Actualiza la lista antes de convertir.');
      return;
    }
    let permission: Awaited<ReturnType<typeof runner.authorizeAccount>>;
    // Claim before the first await so a double tap cannot dispatch a second conversion.
    bankInFlight.current = true;
    try {
      permission = await runner.authorizeAccount(current.accountId);
    } catch {
      bankInFlight.current = false;
      setBankReview({ ...current, busy: false, message: 'El permiso HTTP guardado para esta cuenta no está disponible.' });
      return;
    }
    const token = lifecycle.current;
    const controller = new AbortController();
    bankRequest.current = controller;
    setBankReview({ ...current, busy: true, message: '' });
    try {
      const result = await convertBankReconciliation(scope, current.event, current.plan, current.selected,
        permission, controller.signal, HISTORY_PURPOSE);
      if (lifecycle.current !== token || bankRequest.current !== controller || controller.signal.aborted) return;
      setBankReview(null);
      if (result === 'converted') {
        setNotice('Coincidencia convertida. No se creó otro registro.');
        onPosted?.();
        await runner.refreshAccount(current.accountId);
      } else if (result === 'stale') {
        setError('Los datos cambiaron. Revisa los movimientos actualizados antes de convertir.');
        await runner.refreshAccount(current.accountId);
      } else {
        setError('No se pudo verificar la conversión. Revisa la lista actualizada antes de intentarlo de nuevo.');
        await runner.refreshAccount(current.accountId);
      }
    } catch {
      if (lifecycle.current !== token || bankRequest.current !== controller) return;
      setBankReview({ ...current, busy: false, message: 'No se pudo verificar la conversión. Revisa la lista antes de intentarlo de nuevo.' });
    } finally {
      bankInFlight.current = false;
      if (bankRequest.current === controller) bankRequest.current = null;
    }
  };

  const submitConfirmation = async (retry: boolean) => {
    if (!userId || !serverUrl || confirmInFlight.current || bankReview) return;
    const accountId = retry ? pendingAccounts[0] : selection?.accountId;
    if (!accountId) return;
    const scope = scopeFor(accountId);
    const preview = view.accounts.find(account => account.accountId === accountId)?.preview ?? null;
    if (!scope || (!retry && (!reviewing || !preview || selectedEntries.length === 0))) {
      if (!retry) {
        setError('La selección no es válida. Vuelve a elegir los movimientos.');
        setReviewing(false);
      }
      return;
    }
    let body: ReturnType<typeof historyConfirmBody> | null = null;
    if (!retry) {
      if (!preview) return;
      try {
        body = historyConfirmBody(selectedEntries, preview.settings.revision, destinationChoices);
      } catch {
        setError('La selección no es válida. Vuelve a elegir los movimientos.');
        setReviewing(false);
        return;
      }
    }
    const token = lifecycle.current;
    // Claim the confirmation before any await so a second tap or an Android back cannot
    // dispatch another POST while the exact saved request is still in flight.
    confirmInFlight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const controller = new AbortController();
    confirmRequest.current = controller;
    try {
      let permission: Awaited<ReturnType<typeof runner.authorizeAccount>>;
      try {
        permission = await runner.authorizeAccount(accountId);
      } catch {
        if (lifecycle.current === token) {
          setError('El permiso HTTP guardado para esta cuenta no está disponible. Actívalo desde la cuenta de Binance.');
        }
        return;
      }
      const result = await binanceService.confirmMovements(scope, body, permission, controller.signal, HISTORY_PURPOSE);
      if (lifecycle.current !== token) return;
      if (result === 'confirmed' || result === 'rejected') {
        setPendingAccounts(current => current.filter(id => id !== accountId));
        setSelection(null);
        setReviewing(false);
        // Clear destination choices for confirmed events (leaves already-persisted retry body intact)
        setDestinationChoices(prev => {
          const next = new Map(prev);
          selectedEntries.forEach(entry => next.delete(entry.event.id));
          return next;
        });
        await runner.refreshAccount(accountId);
        if (lifecycle.current !== token) return;
        if (result === 'confirmed') {
          setNotice('Registro confirmado.');
          onPosted?.();
        } else {
          setError('El servidor rechazó el registro. Revisa los movimientos actualizados y confirma una nueva selección.');
        }
      } else if (result === 'conflict') {
        setError('El servidor informó un conflicto de confirmación. No se generará una clave nueva.');
      } else {
        setPendingAccounts(current => (current.includes(accountId) ? current : [...current, accountId]));
        setReviewing(false);
        setNotice('No se pudo verificar el resultado. Reintenta únicamente la confirmación guardada.');
      }
    } catch {
      if (lifecycle.current !== token) return;
      const durable = scope ? await binanceService.hasPendingConfirmation(scope).catch(() => false) : false;
      if (lifecycle.current !== token) return;
      if (durable) setPendingAccounts(current => (current.includes(accountId) ? current : [...current, accountId]));
      setError('No se pudo confirmar con una sesión y un almacenamiento seguros.');
    } finally {
      confirmInFlight.current = false;
      if (confirmRequest.current === controller) confirmRequest.current = null;
      if (lifecycle.current === token) setBusy(false);
    }
  };

  if (!userId || !serverUrl) return null;

  const http = serverUrl.startsWith('http://');
  if (http && view.phase === 'http_consent') return <GlassCard intensity="low" className="p-5 mb-5">
    <Typography accessibilityRole="header" weight="semibold" className="text-white">Movimientos de Binance pendientes</Typography>
    <Typography accessibilityLiveRegion="polite" variant="caption" className="text-ink-secondary mt-2">
      {view.message || 'Los movimientos de Binance requieren HTTPS o el permiso HTTP guardado desde la cuenta de Binance.'}
    </Typography>
  </GlassCard>;

  const renderEntry = (account: HistoryAccountView, entry: HistoryPendingEntry) => {
    const label = entryLabel(entry.event);
    const movementDate = pendingDateLabel(entry.event.timestamp);
    const currency = account.preview?.settings.ledger_currency ?? 'USD';
    const conflict = binanceBankImportConflict(entry.event);
    const usdChoice = isUsdDestinationChoice(entry.event);
    const chosenDestinationId = destinationChoices.get(entry.event.id)?.accountId;
    const entryUsdAccounts = account.preview?.settings.usd_accounts ?? [];
    const chosenDestination = chosenDestinationId !== undefined
      ? entryUsdAccounts.find(a => a.id === chosenDestinationId)?.name ?? null
      : null;
    // USD P2P events with requires_usd_destination_choice become selectable only after the
    // user explicitly picks a destination. No default, no automatic first choice.
    // The shared guard checks both the choice existence and fingerprint match.
    const usdActionable = isUsdDestinationActionable(entry.event, destinationChoices);
    const componentSelectable = (entry.selectable || usdActionable) && !conflict;
    const body = <View className="flex-row items-start">
      <Ionicons name={componentSelectable ? (selection?.accountId === account.accountId && selection.ids.includes(entry.event.id)
        ? 'checkbox' : 'square-outline') : 'alert-circle-outline'}
        size={20} color={componentSelectable ? '#a5b4fc' : '#fbbf24'} />
      <View className="flex-1 ml-3">
        <Typography weight="semibold" className="text-white">{label}</Typography>
        <Typography variant="caption" className="text-ink-secondary">{`Fecha: ${movementDate}`}</Typography>
        {!!entry.event.title && entry.event.title !== label &&
          <Typography variant="caption" className="text-ink-secondary">{entry.event.title}</Typography>}
        <Typography variant="caption" weight="semibold" className={componentSelectable ? 'text-indigo-300 mt-1' : 'text-amber-300 mt-1'}>
          {conflict ? 'Coincide con un ingreso de Bancamiga · no se registra como nuevo'
            : usdChoice ? (chosenDestination ? `Destino: ${chosenDestination}` : 'Selecciona cuenta destino USD')
              : entry.statusLabel}
        </Typography>
        {postedLegs(entry.event, currency)}
        {(!componentSelectable || conflict) && !usdChoice && !(needsP2pResolution(entry.event) &&
          (parseP2pConflictDiagnostic(entry.event.first_seen_difference)?.classification ?? 'no_conflict') !== 'no_conflict') && <Typography variant="caption" className="text-ink-secondary mt-1">
          {conflict ? 'Revisa la conciliación bancaria para reemplazar el ingreso ya acreditado.' : entry.explanation}
        </Typography>}
        {/* P2P conflict diagnostic - shows classification, action, and differing fields */}
        {(() => {
          const diagnostic = parseP2pConflictDiagnostic(entry.event.first_seen_difference);
          if (!diagnostic || diagnostic.classification === 'no_conflict') return null;
          const label = p2pConflictDiagnosticLabel(diagnostic.classification);
          const action = p2pConflictDiagnosticAction(diagnostic.classification, diagnostic.historical_evidence_verified,
            entry.event.status, needsP2pResolution(entry.event), diagnostic.differing_field_names);
          const fields = formatDifferingFields(diagnostic.differing_field_names);
          return (
            <View className="mt-2 p-2 rounded-lg bg-amber-500/10 border border-amber-500/30">
              {label && <Typography variant="caption" weight="semibold" className="text-amber-300">{label}</Typography>}
              {fields ? <Typography variant="caption" className="text-ink-secondary mt-1">{`Campos: ${fields}`}</Typography> : null}
              {action && <Typography variant="caption" className="text-ink-secondary mt-1">{action}</Typography>}
            </View>
          );
        })()}
      </View>
    </View>;
    if (componentSelectable) {
      const checked = Boolean(selection?.accountId === account.accountId && selection.ids.includes(entry.event.id));
      return <TouchableOpacity key={entry.event.id} accessibilityRole="checkbox"
        accessibilityLabel={`Seleccionar como nuevo: ${label}`}
        accessibilityState={{ checked, disabled: busy }}
        disabled={busy}
        onPress={() => toggleSelect(account.accountId, entry.event.id)}
        className="border border-white/15 rounded-xl p-3 mt-2">
        {body}
        {usdChoice && <Button title={chosenDestination ? `Destino: ${chosenDestination} · Cambiar` : 'Seleccionar cuenta destino'}
          accessibilityLabel={`Seleccionar cuenta destino: ${label}`}
          disabled={busy} onPress={() => setPickerEventId(entry.event.id)} />}
        <Typography variant="caption" weight="semibold" className="text-indigo-300 mt-2">
          {checked ? 'Seleccionado para registrar como nuevo' : 'Seleccionar para registrar como nuevo'}
        </Typography>
      </TouchableOpacity>;
    }
    // USD destination choice events without a chosen destination show a picker button.
    if (usdChoice && !conflict) {
      return <View key={entry.event.id} className="border border-white/15 rounded-xl p-3 mt-2">
        {body}
        <View className="mt-2 gap-2">
          <Button title="Seleccionar cuenta destino"
            accessibilityLabel={`Seleccionar cuenta destino: ${label}`}
            disabled={busy || Boolean(review) || Boolean(incomeReview) || Boolean(bankReview)}
            onPress={() => setPickerEventId(entry.event.id)} />
        </View>
      </View>;
    }
    if (needsP2pResolution(entry.event)) {
      return <View key={entry.event.id} className="border border-white/15 rounded-xl p-3 mt-2">
        {body}
        <View className="mt-2">
          <Button title="Resolver revisión" accessibilityLabel={`Resolver revisión: ${label}`}
            disabled={busy || resolution.isOpen || Boolean(review) || Boolean(incomeReview) || Boolean(bankReview)}
            onPress={() => openResolution(account, entry.event)} />
        </View>
      </View>;
    }
    return <View key={entry.event.id} className="border border-white/15 rounded-xl p-3 mt-2">
      {body}
      <View className="mt-2 gap-2">
        {!!conflict && <Button title="Revisar coincidencia bancaria"
          accessibilityLabel={`Revisar coincidencia bancaria: ${label}`}
          disabled={busy || Boolean(review) || Boolean(incomeReview) || Boolean(bankReview)}
          onPress={() => openBankReview(account, entry.event)} />}
        {!conflict && !!binanceNewIncome(entry.event) && <Button title="Registrar como ingreso"
          accessibilityLabel={`Registrar como ingreso: ${label}`}
          disabled={busy || Boolean(review) || Boolean(incomeReview) || Boolean(bankReview)} onPress={() => openIncomeReview(account, entry.event)} />}
        {!conflict && <Button title="Buscar registro existente" accessibilityLabel={`Buscar registro existente: ${label}`}
          disabled={busy || Boolean(review) || Boolean(incomeReview) || Boolean(bankReview)} onPress={() => openReview(account, entry.event)} />}
      </View>
    </View>;
  };

  const pickerAccount = pickerEventId
    ? view.accounts.find(acc => acc.preview?.events?.some(event => event.id === pickerEventId)) ?? null
    : null;
  const pickerUsdAccounts = pickerAccount?.preview?.settings.usd_accounts ?? [];

  return <GlassCard intensity="low" className="p-5 mb-5">
    <View className="flex-row items-center">
      <Typography accessibilityRole="header" weight="semibold" className="text-white flex-shrink">
        Movimientos de Binance pendientes
      </Typography>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Información sobre movimientos pendientes"
        accessibilityState={{ expanded: showInfo }} hitSlop={8} onPress={() => setShowInfo(open => !open)} className="ml-2 p-2">
        <Ionicons name="information-circle-outline" size={20} color="#a5b4fc" />
      </TouchableOpacity>
    </View>
    {showInfo && <View className="mt-1 mb-2 p-3 rounded-xl bg-white/5 border border-white/10">
      <Typography accessibilityLiveRegion="polite" variant="caption" className="text-ink-secondary">
        Se consultan al abrir Historial las cuentas de Binance con conexión verificada y límite guardado (últimos 7 días).
        Nada se registra sin tu selección y confirmación explícitas.
      </Typography>
    </View>}
    {view.phase === 'discovering' && <View className="flex-row items-center mt-3">
      <ActivityIndicator color="#a5b4fc" />
      <Typography variant="caption" className="text-ink-secondary ml-3">{view.message}</Typography>
    </View>}
    {view.phase === 'error' && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mt-3">{view.message}</Typography>}
    {view.phase === 'ready' && !view.accounts.length &&
      <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mt-3">{view.message}</Typography>}
    {view.accounts.map(account => <View key={account.accountId} className="mt-4 border-t border-white/10 pt-3">
      <Typography weight="semibold" className="text-white">{account.accountName}</Typography>
      {account.phase === 'loading' && <Typography variant="caption" className="text-ink-secondary mt-1">Consultando movimientos…</Typography>}
      {account.phase === 'error' && <Typography accessibilityLiveRegion="polite" variant="caption" className="text-amber-300 mt-1">
        {account.message}
      </Typography>}
      {account.phase === 'ready' && account.proposals && <>
        <Typography variant="caption" className="text-ink-secondary mt-1">{account.proposals.message}</Typography>
        {[...account.proposals.entries].sort((a, b) => (
          sortableTimestamp(b.event.timestamp) - sortableTimestamp(a.event.timestamp)
        ) || 0).map(entry => renderEntry(account, entry))}
      </>}
      {pendingAccounts.includes(account.accountId) && <View className="mt-3">
        <Typography className="text-white">
          Hay una confirmación guardada para esta cuenta. El reintento envía solo la solicitud original.
        </Typography>
        <Button title="Reintentar confirmación" className="mt-2" disabled={busy} onPress={() => submitConfirmation(true)} />
      </View>}
    </View>)}
    {!reviewing && <Button title="Revisar selección" className="mt-4"
      disabled={busy || selectedEntries.length === 0} onPress={() => setReviewing(true)} />}
    {reviewing && <BinancePendingSelectionReview visible items={reviewItems} busy={busy} error={error}
      onClose={() => setReviewing(false)} onConfirm={() => submitConfirmation(false)} />}
    {error !== '' && <Typography accessibilityLiveRegion="polite" className="text-rose-300 mt-3">{error}</Typography>}
    {notice !== '' && <Typography accessibilityLiveRegion="polite" className="text-white mt-3">{notice}</Typography>}
    {review && <BinanceExistingRecordReview review={review}
      currency={view.accounts.find(account => account.accountId === review.accountId)?.preview?.settings.ledger_currency ?? 'USD'}
      onClose={() => {
        reviewRequest.current?.abort();
        reviewRequest.current = null;
        setReview(null);
      }}
      onSelect={candidate => setReview(current => (current ? { ...current, selected: candidate } : current))}
      onConfirm={submitAssociation} />}
    {incomeReview && <BinanceNewIncomeReview review={incomeReview} onToggle={toggleIncomeConfirmation}
      onConfirm={submitIncome} onClose={closeIncomeReview} />}
    {bankReview && <BinanceBankReconciliationReview review={bankReview}
      onClose={closeBankReview}
      onSelect={candidate => setBankReview(current => (current && !current.busy && !bankInFlight.current
        ? { ...current, selected: candidate } : current))}
      onConfirm={submitBankConversion} />}
    {resolution.sheet}
    {pickerEventId && pickerUsdAccounts.length > 0 && (
      <BinanceUsdDestinationPicker
        visible={pickerEventId !== null}
        accounts={pickerUsdAccounts.filter(a => typeof a.id === 'number' && typeof a.name === 'string')}
        onClose={() => setPickerEventId(null)}
        onSelect={accountId => {
          if (pickerEventId) {
            // Find the event to get its current fingerprint
            const pickerEvent = view.accounts
              .flatMap(account => account.preview?.events ?? [])
              .find(event => event.id === pickerEventId);
            if (pickerEvent) {
              // Store both accountId and fingerprint for snapshot-scoped invalidation
              setDestinationChoices(prev => new Map(prev).set(pickerEventId, { accountId, fingerprint: pickerEvent.fingerprint }));
            }
          }
          setPickerEventId(null);
        }}
      />
    )}
  </GlassCard>;
}

export default BinanceHistoryPending;
