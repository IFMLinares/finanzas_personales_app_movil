import React, { useCallback, useRef, useState } from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BaseBottomSheet } from '@/components/ui/BaseBottomSheet';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import { movementDate } from '@/components/binance/BinanceExistingRecordReview';
import type { BinanceHttpPermission, BinancePreviewEvent } from '@/services/binanceService';
import type { BinanceConfirmationScope } from '@/services/binancePendingConfirmation';
import { p2pFieldLabel } from '@/services/binanceP2pConflictReview';
import { confirmP2pResolution, isKnownCandidate, isLinkableCandidate, isResolutionOver, needsAcknowledgement,
  previewP2pResolution, readPendingResolution, resolutionMessage,
  type ResolutionBody, type ResolutionCandidate, type ResolutionDifference,
  type ResolutionPreview } from '@/services/binanceP2pResolution';
import { formatBinanceMoney, formatBinanceMoneyOr } from '@/utils/binanceDisplayMoney';

export interface ResolutionRequest {
  scope: BinanceConfirmationScope;
  event: BinancePreviewEvent;
  purpose: 'movement_preview' | 'history_preview';
  // Re-read before every request, so a withdrawn HTTP permission stops the next one.
  authorize: () => Promise<BinanceHttpPermission | null>;
  onResolved: (action: ResolutionBody['action']) => void | Promise<void>;
  onDestinationSettings: () => void;
  onRefreshList: () => void | Promise<void>;
  onOpenTransaction: (transactionId: number) => void;
}

export const resolutionNotice = (action: ResolutionBody['action']) => action === 'register'
  ? 'Movimiento registrado.' : 'Vinculado al movimiento existente. No se movió dinero de nuevo.';

interface ResolutionState {
  busy: 'loading' | 'submitting' | null;
  preview: ResolutionPreview | null;
  code: string | null;
  uncertain: boolean;
  selected: number | null;
  acknowledged: boolean;
  acknowledgedExpenses: boolean;
}

const initialState: ResolutionState = {
  busy: 'loading', preview: null, code: null, uncertain: false, selected: null, acknowledged: false,
  acknowledgedExpenses: false,
};

interface Session { request: AbortController; input: ResolutionRequest; state: ResolutionState }

// One owner of the flow for both screens.
export function useBinanceP2pResolution() {
  const session = useRef<Session | null>(null);
  const [view, setView] = useState<{ input: ResolutionRequest; state: ResolutionState } | null>(null);

  const reset = useCallback(() => {
    session.current?.request.abort();
    session.current = null;
    setView(null);
  }, []);
  const active = (current: Session) => session.current === current && !current.request.signal.aborted;
  const update = (current: Session, patch: Partial<ResolutionState>) => {
    if (!active(current)) return;
    current.state = { ...current.state, ...patch };
    setView({ input: current.input, state: current.state });
  };

  const load = async (current: Session) => {
    const { scope, event, purpose, authorize } = current.input;
    update(current, initialState);
    try {
      // An unanswered request is retried as it was sent, never replaced by a new one.
      const pending = await readPendingResolution(scope, event.id).catch(() => undefined);
      if (pending !== null) {
        update(current, pending ? { busy: null, uncertain: true } : { busy: null, code: 'storage_unavailable' });
        return;
      }
      const permission = await authorize().catch(() => undefined);
      if (permission === undefined) {
        update(current, { busy: null, code: 'permission_unavailable' });
        return;
      }
      const result = await previewP2pResolution(scope, event.id, permission, current.request.signal, purpose);
      update(current, result.status === 'ready' ? { busy: null, preview: result.preview }
        : { busy: null, code: result.code });
    } catch {
      update(current, { busy: null, code: 'query_failed' });
    }
  };

  const open = async (input: ResolutionRequest) => {
    if (session.current) return;
    const current = { request: new AbortController(), input, state: initialState };
    session.current = current;
    setView({ input, state: current.state });
    await load(current);
  };

  const submit = async (body: ResolutionBody | null) => {
    const current = session.current;
    if (!current || current.state.busy) return;
    const { scope, event, purpose, authorize, onResolved } = current.input;
    update(current, { busy: 'submitting', code: null });
    const unsent = () => update(current, body ? { busy: null, preview: null, code: 'not_sent' }
      : { busy: null, uncertain: true, code: 'retry_no_storage' });
    try {
      const permission = await authorize().catch(() => undefined);
      if (!active(current)) return;
      if (permission === undefined) {
        update(current, { busy: null, preview: null, uncertain: !body,
          code: body ? 'permission_unavailable' : 'retry_no_permission' });
        return;
      }
      const result = await confirmP2pResolution(scope, event.id, body, permission, current.request.signal, purpose);
      if (!active(current)) return;
      if (result.status === 'done') {
        reset();
        await onResolved(result.action);
      } else if (result.status === 'rejected') {
        update(current, { busy: null, preview: null, uncertain: false, code: result.code });
      } else {
        update(current, { busy: null, preview: null, uncertain: true, code: result.code ?? null });
      }
    } catch {
      unsent();
    }
  };

  const register = () => {
    const state = session.current?.state;
    const preview = state?.preview;
    if (!preview?.can_register || !preview.fingerprint) return;
    if (!preview.candidates.every(isKnownCandidate)) return;
    const acknowledged = preview.candidates.filter(needsAcknowledgement).map(row => row.transaction_id);
    if (acknowledged.length && !state?.acknowledged) return;
    return submit({ action: 'register', fingerprint: preview.fingerprint,
      settings_revision: preview.settings_revision, acknowledged_candidates: acknowledged });
  };

  const link = () => {
    const state = session.current?.state;
    const preview = state?.preview;
    const chosen = preview?.candidates.find(row => isLinkableCandidate(row) && row.transaction_id === state?.selected);
    if (!preview?.fingerprint || !chosen || candidateBlock(preview, chosen)) return;
    const expenses = expensesToAcknowledge(preview, chosen);
    if (expenses.length && !state?.acknowledgedExpenses) return;
    return submit({ action: 'link', fingerprint: preview.fingerprint, settings_revision: preview.settings_revision,
      transaction_id: chosen.transaction_id, transaction_fingerprint: chosen.transaction_fingerprint,
      ...(expenses.length ? { acknowledged_candidates: expenses } : {}) });
  };

  const sheet = view && <BinanceP2pResolution event={view.input.event} state={view.state}
    onSelect={selected => { if (session.current && !session.current.state.busy) update(session.current, { selected }); }}
    onAcknowledge={() => {
      const current = session.current;
      if (current && !current.state.busy) update(current, { acknowledged: !current.state.acknowledged });
    }}
    onAcknowledgeExpenses={() => {
      const current = session.current;
      if (current && !current.state.busy) update(current, { acknowledgedExpenses: !current.state.acknowledgedExpenses });
    }}
    onRegister={register} onLink={link} onRetry={() => submit(null)}
    onRefresh={() => { const current = session.current; if (current && !current.state.busy) return load(current); }}
    onDestinationSettings={() => {
      const current = session.current;
      if (!current || current.state.busy) return;
      reset();
      current.input.onDestinationSettings();
    }}
    onOpenTransaction={transactionId => {
      const current = session.current;
      if (!current || current.state.busy) return;
      // The sheet is a modal, so it would cover the screen it opens.
      reset();
      current.input.onOpenTransaction(transactionId);
    }}
    onClose={() => {
      const current = session.current;
      if (!current || current.state.busy === 'submitting') return;
      reset();
      if (isResolutionOver(current.state.code)) return current.input.onRefreshList();
    }} />;

  return { isOpen: view !== null, open, reset, sheet };
}

// Blockers that also stop `_link_transfer` on the server; the rest only restrict new movements.
const transferLinkBlockers = new Set(['order_not_found', 'order_not_completed', 'unsupported_order',
  'duplicate_provider_rows', 'overlaps_pay', 'already_recorded']);

// Mirrors what the server refuses to link, so the choice is explained instead of rejected.
function candidateBlock(preview: ResolutionPreview, row: ResolutionCandidate): string | null {
  const kept = row.kind === 'transfer' ? preview.blockers.filter(code => transferLinkBlockers.has(code))
    : preview.blockers.filter(code => code !== 'bank_income_exists' && code !== 'possible_partial_duplicate');
  if (kept.length) return 'Antes de vincular este movimiento hay que resolver el motivo indicado arriba.';
  if (row.kind === 'transfer') return null;
  return preview.blockers.includes('possible_partial_duplicate') || preview.candidates.some(other => other.kind === 'transfer')
    ? resolutionMessage('possible_existing_record') : null;
}

// Converting a bank income debits Binance, which a hand-typed expense may already have done.
const expensesToAcknowledge = (preview: ResolutionPreview, row: ResolutionCandidate) => row.kind !== 'bank_income' ? []
  : preview.candidates.filter(other => other.kind === 'manual_expense').map(other => other.transaction_id);

const destinationCodes = ['missing_destination', 'destination_currency_mismatch'];

const currencyWords: Record<string, string> = { VES: 'Bs', USD: '$', EUR: '€', USDT: 'USDT' };

// Provider codes are never shown; one without a Spanish word reads «otro valor».
const codeWords: Record<string, Record<string, string>> = {
  orderStatus: { PENDING: 'Pendiente', TRADING: 'En curso', BUYER_PAYED: 'Pagada por el comprador',
    DISTRIBUTING: 'Liberando', COMPLETED: 'Completada', IN_APPEAL: 'En apelación', CANCELLED: 'Cancelada',
    CANCELLED_BY_SYSTEM: 'Cancelada por el sistema' },
  tradeType: { BUY: 'Compra', SELL: 'Venta' },
  advertisementRole: { MAKER: 'Anunciante', TAKER: 'Tomador' },
  orderType: {},
  fiat: currencyWords, currency: currencyWords, asset: currencyWords,
};

// Extends the two-decimal display with exact digits, without converting the amount to a float.
const moneyWithDecimals = (value: string, unit: string, decimals: number) => {
  const [whole, fraction = ''] = value.split('.');
  return formatBinanceMoney(whole, unit)?.replace(/([.,])00(?= |$)/, `$1${fraction.padEnd(decimals, '0').slice(0, decimals)}`);
};

const numericFields = new Set(['amount', 'takerAmount', 'takerCommission', 'totalPrice', 'totalPaymentFee', 'unitPrice']);

// Comparable spelling of a decimal string, without converting it to a float.
const canonicalNumber = (value: string | null) => {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value ?? '');
  return match && `${match[1].replace(/^0+(?=\d)/, '')}.${(match[2] ?? '').replace(/0+$/, '')}`;
};

// Amounts use the domain formatter; rates stay as reported.
function differenceLine(difference: ResolutionDifference, preview: ResolutionPreview, eventFiat: string | null) {
  const { field, first_seen, current } = difference;
  const other = (name: string, side: 'first_seen' | 'current') =>
    preview.differences.find(row => row.field === name)?.[side] ?? null;
  const unit = (side: 'first_seen' | 'current') => {
    if (field === 'amount' || field === 'takerAmount' || field === 'takerCommission') return other('asset', side) ?? 'USDT';
    if (field === 'totalPrice' || field === 'totalPaymentFee') {
      return other('fiat', side) ?? preview.proposal?.fiat_currency ?? other('fiat', 'current') ?? eventFiat;
    }
    return null;
  };
  const show = (value: string | null, side: 'first_seen' | 'current') => {
    if (value === null) return 'no informado';
    if (Object.hasOwn(codeWords, field)) {
      return Object.hasOwn(codeWords[field], value) ? codeWords[field][value] : 'otro valor';
    }
    if (field === 'createTime' || field === 'transactionTime') {
      return /^\d{13}$/.test(value) ? movementDate(new Date(Number(value)).toISOString()) : value;
    }
    const money = unit(side);
    return money ? formatBinanceMoney(value, money) ?? value : value;
  };
  const label = p2pFieldLabel(field);
  let before = show(first_seen, 'first_seen');
  let now = show(current, 'current');
  // The unit price has no unit of its own, so a changed fiat currency is checked apart.
  const sameCurrency = unit('first_seen') === unit('current') &&
    !(field === 'unitPrice' && preview.differences.some(row => row.field === 'fiat'));
  if (numericFields.has(field) && sameCurrency && canonicalNumber(first_seen) !== null &&
      canonicalNumber(first_seen) === canonicalNumber(current)) {
    return `${label}: solo cambió el formato del número; el ${field === 'unitPrice' ? 'valor' : 'importe'} es el mismo (${now})`;
  }
  if (before === 'otro valor' && now === 'otro valor') return `${label}: el valor cambió`;
  if (before === now && first_seen !== null && current !== null && !Object.hasOwn(codeWords, field)) {
    const [beforeUnit, nowUnit] = [unit('first_seen'), unit('current')];
    if (beforeUnit && nowUnit) {
      // Two decimals can hide the change: add only as many as tell the values apart.
      const longest = Math.max(...[first_seen, current].map(value => value.split('.')[1]?.length ?? 0));
      for (let decimals = 3; decimals <= longest && before === now; decimals += 1) {
        const exact = [moneyWithDecimals(first_seen, beforeUnit, decimals), moneyWithDecimals(current, nowUnit, decimals)];
        if (exact[0] && exact[1] && exact[0] !== exact[1]) [before, now] = [exact[0], exact[1]];
      }
    } else if (first_seen !== current) [before, now] = [first_seen, current];
  }
  return `${label}: antes ${before} · ahora ${now}`;
}

function option({ key, checked, disabled, role, onPress, children }: {
  key?: string; checked: boolean; disabled: boolean; role: 'radio' | 'checkbox'; onPress: () => void;
  children: React.ReactNode;
}) {
  const icon = role === 'radio' ? checked ? 'radio-button-on' : 'radio-button-off' : checked ? 'checkbox' : 'square-outline';
  return <TouchableOpacity key={key} accessibilityRole={role} accessibilityState={{ checked, disabled }} disabled={disabled}
    onPress={onPress} className="flex-row border border-white/15 rounded-xl p-3 mb-2">
    <Ionicons name={icon} size={20} color="#a5b4fc" />
    <View className="flex-1 ml-3">{children}</View>
  </TouchableOpacity>;
}

export function BinanceP2pResolution({ event, state, onSelect, onAcknowledge, onAcknowledgeExpenses, onRegister, onLink, onRetry, onRefresh,
  onDestinationSettings, onOpenTransaction, onClose }: {
  event: BinancePreviewEvent;
  state: ResolutionState;
  onSelect: (transactionId: number) => void;
  onAcknowledge: () => void;
  onAcknowledgeExpenses: () => void;
  onRegister: () => void;
  onLink: () => void;
  onRetry: () => void;
  onRefresh: () => void;
  onDestinationSettings: () => void;
  onOpenTransaction: (transactionId: number) => void;
  onClose: () => void;
}) {
  const { busy, preview, code, uncertain, selected, acknowledged, acknowledgedExpenses } = state;
  const submitting = busy === 'submitting';
  const disabled = busy !== null;
  const proposal = preview?.proposal;
  const candidates = preview?.candidates ?? [];
  const linkable = candidates.filter(isLinkableCandidate);
  const partial = candidates.filter(row => row.kind === 'partial_transfer');
  const manual = candidates.filter(row => row.kind === 'manual_income' || row.kind === 'manual_expense');
  const unknown = candidates.filter(row => !isKnownCandidate(row));
  const toAcknowledge = candidates.some(needsAcknowledgement);
  const chosen = linkable.find(row => row.transaction_id === selected);
  const expenses = preview && chosen ? expensesToAcknowledge(preview, chosen).length : 0;
  const canLink = preview !== null && chosen !== undefined && candidateBlock(preview, chosen) === null &&
    (!expenses || acknowledgedExpenses);
  const over = isResolutionOver(code);
  const needsDestination = event.fiat_currency !== 'USD' &&
    destinationCodes.some(value => value === code || preview?.blockers.includes(value));
  const explain = (value: string) => resolutionMessage(value, event.fiat_currency);
  const heading = (title: string) =>
    <Typography accessibilityRole="header" weight="semibold" className="text-white mb-2">{title}</Typography>;
  const line = (label: string, value: string) => <Typography className="text-white">{`${label}: ${value}`}</Typography>;
  const money = (value: string, currency: string) => formatBinanceMoneyOr(value, currency, 'Importe no disponible');
  const title = (row: ResolutionCandidate) => row.title?.trim() || 'Sin título';
  const legs = (heading: string, out: [string, string], into: [string, string] | null) => <View className="flex-1 mr-2">
    <Typography variant="caption" weight="semibold" className="text-ink-secondary">{heading}</Typography>
    <Typography className="text-white">{`Salida: ${money(...out)}`}</Typography>
    {into && <Typography className="text-white">{`Entrada: ${money(...into)}`}</Typography>}
  </View>;
  // The order's own amounts, from the current proposal or, without one, from the listed event.
  const orderSource: [string, string] = proposal ? [proposal.source_amount, proposal.source_currency]
    : [event.gross_amount ?? event.source_amount ?? '', 'USD'];
  const orderFiat: [string, string] = proposal ? [proposal.fiat_amount, proposal.fiat_currency]
    : [event.fiat_amount ?? '', event.fiat_currency ?? ''];
  const partialRow = (row: ResolutionCandidate) => <TouchableOpacity key={row.transaction_id} accessibilityRole="button"
    accessibilityLabel={`Ver movimiento: ${title(row)}`} disabled={disabled} onPress={() => onOpenTransaction(row.transaction_id)}
    className="border border-amber-500/30 rounded-xl p-3 mb-2">
    <Typography weight="semibold" className="text-white">{title(row)}</Typography>
    <Typography className="text-white">{movementDate(row.date)}</Typography>
    <View className="flex-row mt-2">
      {legs('Este movimiento', [row.amount, row.currency], row.destination_amount !== null && row.destination_currency !== null
        ? [row.destination_amount, row.destination_currency] : null)}
      {legs('La orden', orderSource, orderFiat)}
    </View>
    <Typography variant="caption" className="text-indigo-300 mt-2">Ver movimiento</Typography>
  </TouchableOpacity>;
  const readOnlyRow = (row: ResolutionCandidate, index: number, type: string) =>
    <View key={`${row.kind}-${row.transaction_id}-${index}`} className="border border-white/15 rounded-xl p-3 mb-2">
      <Typography weight="semibold" className="text-white">{title(row)}</Typography>
      <Typography className="text-white">{`${type} · ${movementDate(row.date)}`}</Typography>
      <Typography className="text-white">{money(row.amount, row.currency)}</Typography>
    </View>;
  const candidateRow = (row: ResolutionCandidate) => {
    const block = preview ? candidateBlock(preview, row) : null;
    return option({ key: String(row.transaction_id), role: 'radio', checked: selected === row.transaction_id,
      disabled: disabled || block !== null, onPress: () => onSelect(row.transaction_id), children: <>
    <Typography weight="semibold" className="text-white">{title(row)}</Typography>
    <Typography className="text-white">
      {`${row.kind === 'transfer' ? 'Transferencia' : 'Ingreso bancario'} · ${movementDate(row.date)}`}
    </Typography>
    <Typography className="text-white">{money(row.amount, row.currency)}</Typography>
    {row.destination_amount !== null && row.destination_currency !== null &&
      <Typography className="text-white">{`Entrada: ${money(row.destination_amount, row.destination_currency)}`}</Typography>}
    {row.kind === 'bank_income' && <Typography variant="caption" className="text-amber-300">
      Este ingreso se convierte en la transferencia sin sumar el dinero otra vez.
    </Typography>}
    {block && <Typography variant="caption" className="text-amber-300">{block}</Typography>}
    </> });
  };

  return <BaseBottomSheet isVisible onClose={onClose}>
    <ScrollView className="px-6" accessibilityViewIsModal>
      <Typography accessibilityRole="header" variant="h3" className="text-white mb-1">Resolver revisión</Typography>
      <Typography variant="caption" className="text-ink-secondary mb-3">
        {`Orden P2P ${event.provider_id ?? 'sin referencia'} · ${movementDate(event.timestamp)}`}
      </Typography>
      {busy && <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mb-3">
        {submitting ? 'Enviando tu decisión…' : 'Consultando la orden en Binance…'}
      </Typography>}
      {!!code && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mb-3">{explain(code)}</Typography>}
      {uncertain && !submitting && <>
        <Typography accessibilityLiveRegion="polite" className="text-amber-300 mb-3">
          No sabemos si el servidor recibió la solicitud. No registres este movimiento a mano: al reintentar se envía la misma solicitud y no se crea un segundo movimiento.
        </Typography>
        <Button title="Reintentar" disabled={disabled} onPress={onRetry} />
      </>}
      {preview && <>
        <GlassCard intensity="low" className="p-4 mb-4">
          {heading('Datos actuales en Binance')}
          {proposal ? <>
            {line('Salida', money(proposal.source_amount, proposal.source_currency))}
            {line('Comisión', money(proposal.fee, proposal.source_currency))}
            {line('Entrada', money(proposal.fiat_amount, proposal.fiat_currency))}
            {line('Tasa efectiva', proposal.effective_rate ?? 'No disponible')}
            {line('Fecha', movementDate(proposal.timestamp))}
            {line('Cuenta destino', proposal.destination_account?.name ?? 'Sin elegir')}
          </> : <Typography className="text-white">Con los datos actuales de la orden no se puede armar la transferencia.</Typography>}
        </GlassCard>
        <GlassCard intensity="low" className="p-4 mb-4">
          {heading('Qué cambió')}
          {preview.differences.length ? preview.differences.map(difference => <Typography key={difference.field} className="text-white">
            {differenceLine(difference, preview, event.fiat_currency)}
          </Typography>) : <Typography className="text-white">
            No se puede identificar qué cambió antes: solo quedó constancia de que los datos fueron distintos.
          </Typography>}
        </GlassCard>
        {partial.length > 0 && <View className="mb-4">
          {heading('Movimiento parecido que no coincide')}
          <Typography className="text-amber-300 mb-2">Los importes no coinciden con la orden. Corrige o elimina este movimiento y vuelve a consultar.</Typography>
          {partial.map(partialRow)}
        </View>}
        {manual.length > 0 && <View className="mb-4">
          {heading('Puede que ya lo hayas cargado a mano')}
          <Typography className="text-amber-300 mb-2">Si es esta operación, elimínalo primero para no contar el dinero dos veces y vuelve a consultar. Si no lo es, puedes continuar.</Typography>
          {manual.map((row, index) => readOnlyRow(row, index, row.kind === 'manual_income' ? 'Ingreso' : 'Gasto'))}
        </View>}
        {unknown.length > 0 && <View className="mb-4">
          {heading('Otro movimiento')}
          <Typography className="text-amber-300 mb-2">Esta versión de la app no reconoce este tipo de movimiento y no permite registrar la orden. Actualiza la app.</Typography>
          {unknown.map((row, index) => readOnlyRow(row, index, 'Movimiento'))}
        </View>}
        {heading('Todavía no lo registré')}
        {preview.blockers.map(blocker => <Typography key={blocker} className="text-amber-300 mb-2">{explain(blocker)}</Typography>)}
      </>}
      {needsDestination && <Button title="Configurar cuenta destino" disabled={disabled} className="mb-3" onPress={onDestinationSettings} />}
      {preview?.fingerprint && <>
        {preview.can_register && unknown.length === 0 && <View className="mb-4">
          <Typography className="text-ink-secondary mb-2">Se crea la transferencia con los datos actuales.</Typography>
          {toAcknowledge && option({ role: 'checkbox', checked: acknowledged, disabled, onPress: onAcknowledge,
            children: <Typography className="text-white">Ninguno de estos movimientos es esta operación</Typography> })}
          <Button title="Registrar movimiento" disabled={disabled || (toAcknowledge && !acknowledged)} onPress={onRegister} />
        </View>}
        {heading('Ya lo registré')}
        {linkable.length ? <>
          <Typography className="text-ink-secondary mb-2">Elige el movimiento que corresponde. Vincular no mueve dinero otra vez.</Typography>
          {linkable.filter(row => row.kind === 'bank_income').length > 1 && <Typography className="text-ink-secondary mb-2">
            Los ingresos bancarios tienen el mismo importe: elijas el que elijas, los saldos quedan igual y los demás siguen disponibles para otras órdenes.
          </Typography>}
          {linkable.map(candidateRow)}
          {expenses > 0 && option({ role: 'checkbox', checked: acknowledgedExpenses, disabled, onPress: onAcknowledgeExpenses,
            children: <Typography className="text-white">
              {expenses === 1
                ? 'El gasto que cargaste a mano puede ser esta misma operación y al convertir se debitaría Binance dos veces. Confirmo que no es esta operación.'
                : 'Alguno de los gastos que cargaste a mano puede ser esta misma operación y al convertir se debitaría Binance dos veces. Confirmo que ninguno es esta operación.'}
            </Typography> })}
          <Button title="Vincular" disabled={disabled || !canLink} onPress={onLink} />
        </> : <Typography className="text-ink-secondary mb-2">No hay movimientos compatibles para vincular.</Typography>}
      </>}
      {(!!code || preview?.can_register === false || partial.length + manual.length + unknown.length > 0) && !busy && !uncertain && !over && code !== 'unsupported_server' &&
        <Button title="Volver a consultar" className="mt-2" onPress={onRefresh} />}
      <Button title={over ? 'Cerrar y actualizar lista' : 'Cerrar revisión'} className="mt-2" disabled={submitting} onPress={onClose} />
    </ScrollView>
  </BaseBottomSheet>;
}
