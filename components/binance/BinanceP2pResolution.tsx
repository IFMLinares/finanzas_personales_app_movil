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
import { confirmP2pResolution, isResolutionOver, previewP2pResolution, readPendingResolution, resolutionMessage,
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
}

const initialState: ResolutionState = {
  busy: 'loading', preview: null, code: null, uncertain: false, selected: null, acknowledged: false,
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
      : { busy: null, uncertain: true });
    try {
      const permission = await authorize().catch(() => undefined);
      if (!active(current)) return;
      if (permission === undefined) {
        update(current, { busy: null, preview: null, uncertain: !body, code: 'permission_unavailable' });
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
    const transfers = preview.candidates.filter(row => row.kind === 'transfer').map(row => row.transaction_id);
    if (transfers.length && !state?.acknowledged) return;
    return submit({ action: 'register', fingerprint: preview.fingerprint,
      settings_revision: preview.settings_revision, acknowledged_candidates: transfers });
  };

  const link = () => {
    const state = session.current?.state;
    const preview = state?.preview;
    const chosen = preview?.candidates.find(row => row.transaction_id === state?.selected);
    if (!preview?.fingerprint || !chosen || candidateBlock(preview, chosen)) return;
    return submit({ action: 'link', fingerprint: preview.fingerprint, settings_revision: preview.settings_revision,
      transaction_id: chosen.transaction_id, transaction_fingerprint: chosen.transaction_fingerprint });
  };

  const sheet = view && <BinanceP2pResolution event={view.input.event} state={view.state}
    onSelect={selected => { if (session.current && !session.current.state.busy) update(session.current, { selected }); }}
    onAcknowledge={() => {
      const current = session.current;
      if (current && !current.state.busy) update(current, { acknowledged: !current.state.acknowledged });
    }}
    onRegister={register} onLink={link} onRetry={() => submit(null)}
    onRefresh={() => { const current = session.current; if (current && !current.state.busy) return load(current); }}
    onDestinationSettings={() => {
      const current = session.current;
      if (!current || current.state.busy) return;
      reset();
      current.input.onDestinationSettings();
    }}
    onClose={() => {
      const current = session.current;
      if (!current || current.state.busy === 'submitting') return;
      reset();
      if (isResolutionOver(current.state.code)) return current.input.onRefreshList();
    }} />;

  return { isOpen: view !== null, open, reset, sheet };
}

// Mirrors what the server refuses to link, so the choice is explained instead of rejected.
function candidateBlock(preview: ResolutionPreview, row: ResolutionCandidate): string | null {
  const kept = row.kind === 'transfer' ? preview.blockers.filter(code => code === 'overlaps_pay' || code === 'already_recorded')
    : preview.blockers.filter(code => code !== 'bank_income_exists' && code !== 'possible_partial_duplicate');
  if (kept.length) return 'Antes de vincular este movimiento hay que resolver el motivo indicado arriba.';
  if (row.kind === 'transfer') return null;
  if (preview.blockers.includes('possible_partial_duplicate') || preview.candidates.some(other => other.kind === 'transfer')) {
    return resolutionMessage('possible_existing_record');
  }
  return preview.candidates.length > 1 ? resolutionMessage('ambiguous_candidates') : null;
}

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
  let before = show(first_seen, 'first_seen');
  let now = show(current, 'current');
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
  return `${p2pFieldLabel(field)}: antes ${before} · ahora ${now}`;
}

function option({ key, checked, disabled, role, onPress, children }: {
  key?: number; checked: boolean; disabled: boolean; role: 'radio' | 'checkbox'; onPress: () => void;
  children: React.ReactNode;
}) {
  const icon = role === 'radio' ? checked ? 'radio-button-on' : 'radio-button-off' : checked ? 'checkbox' : 'square-outline';
  return <TouchableOpacity key={key} accessibilityRole={role} accessibilityState={{ checked, disabled }} disabled={disabled}
    onPress={onPress} className="flex-row border border-white/15 rounded-xl p-3 mb-2">
    <Ionicons name={icon} size={20} color="#a5b4fc" />
    <View className="flex-1 ml-3">{children}</View>
  </TouchableOpacity>;
}

export function BinanceP2pResolution({ event, state, onSelect, onAcknowledge, onRegister, onLink, onRetry, onRefresh,
  onDestinationSettings, onClose }: {
  event: BinancePreviewEvent;
  state: ResolutionState;
  onSelect: (transactionId: number) => void;
  onAcknowledge: () => void;
  onRegister: () => void;
  onLink: () => void;
  onRetry: () => void;
  onRefresh: () => void;
  onDestinationSettings: () => void;
  onClose: () => void;
}) {
  const { busy, preview, code, uncertain, selected, acknowledged } = state;
  const submitting = busy === 'submitting';
  const disabled = busy !== null;
  const proposal = preview?.proposal;
  const transfers = preview?.candidates.filter(row => row.kind === 'transfer') ?? [];
  const over = isResolutionOver(code);
  const needsDestination = event.fiat_currency !== 'USD' &&
    destinationCodes.some(value => value === code || preview?.blockers.includes(value));
  const explain = (value: string) => resolutionMessage(value, event.fiat_currency);
  const heading = (title: string) =>
    <Typography accessibilityRole="header" weight="semibold" className="text-white mb-2">{title}</Typography>;
  const line = (label: string, value: string) => <Typography className="text-white">{`${label}: ${value}`}</Typography>;
  const money = (value: string, currency: string) => formatBinanceMoneyOr(value, currency, 'Importe no disponible');
  const candidateRow = (row: ResolutionCandidate) => {
    const block = preview ? candidateBlock(preview, row) : null;
    return option({ key: row.transaction_id, role: 'radio', checked: selected === row.transaction_id,
      disabled: disabled || block !== null, onPress: () => onSelect(row.transaction_id), children: <>
    <Typography weight="semibold" className="text-white">{row.title?.trim() || 'Sin título'}</Typography>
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
        {heading('Todavía no lo registré')}
        {preview.blockers.map(blocker => <Typography key={blocker} className="text-amber-300 mb-2">{explain(blocker)}</Typography>)}
      </>}
      {needsDestination && <Button title="Configurar cuenta destino" disabled={disabled} className="mb-3" onPress={onDestinationSettings} />}
      {preview?.fingerprint && <>
        {preview.can_register && <View className="mb-4">
          <Typography className="text-ink-secondary mb-2">Se crea la transferencia con los datos actuales.</Typography>
          {transfers.length > 0 && option({ role: 'checkbox', checked: acknowledged, disabled, onPress: onAcknowledge,
            children: <Typography className="text-white">Ninguno de estos movimientos es esta operación</Typography> })}
          <Button title="Registrar movimiento" disabled={disabled || (transfers.length > 0 && !acknowledged)} onPress={onRegister} />
        </View>}
        {heading('Ya lo registré')}
        {preview.candidates.length ? <>
          <Typography className="text-ink-secondary mb-2">Elige el movimiento que corresponde. Vincular no mueve dinero otra vez.</Typography>
          {preview.candidates.map(candidateRow)}
          <Button title="Vincular" disabled={disabled || selected === null} onPress={onLink} />
        </> : <Typography className="text-ink-secondary mb-2">No hay movimientos compatibles para vincular.</Typography>}
      </>}
      {(!!code || preview?.can_register === false) && !busy && !uncertain && !over && code !== 'unsupported_server' &&
        <Button title="Volver a consultar" className="mt-2" onPress={onRefresh} />}
      <Button title={over ? 'Cerrar y actualizar lista' : 'Cerrar revisión'} className="mt-2" disabled={submitting} onPress={onClose} />
    </ScrollView>
  </BaseBottomSheet>;
}
