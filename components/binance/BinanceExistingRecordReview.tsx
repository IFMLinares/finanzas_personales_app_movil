import React from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BaseBottomSheet } from '@/components/ui/BaseBottomSheet';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import type { BinanceExistingRecord, BinancePreviewEvent } from '@/services/binanceService';
import { binanceDisplayLegs } from '@/services/binanceService';
import { formatBinanceMoney, formatBinanceMoneyOr } from '@/utils/binanceDisplayMoney';

export type MovementLegDirection = 'debit' | 'credit';

export interface MovementLeg {
  direction: MovementLegDirection;
  label: string;
  amount: string;
  currency: string;
  account?: string;
}

// Historial colors outgoing amounts red and incoming amounts green, and the direction always
// stays in the text. Both the pending list and the comparison sheet reuse these rules.
export const legTextClass = (direction: MovementLegDirection) => direction === 'credit' ? 'text-emerald-400' : 'text-rose-400';

// Postable proposals always use their exact reported legs. Review rows only show the
// backend-trusted `display_legs`; nothing is inferred from dates or other fields.
export function movementLegs(event: BinancePreviewEvent, currency: string): MovementLeg[] {
  if (event.kind === 'transfer') {
    const legs: MovementLeg[] = [];
    if (event.source_amount) {
      legs.push({ direction: 'debit', label: 'Débito', amount: event.source_amount, currency });
    }
    if (event.fiat_amount) {
      legs.push({ direction: 'credit', label: 'Crédito', amount: event.fiat_amount, currency: event.fiat_currency ?? '',
        account: event.destination_account?.name ?? 'Destino propuesto' });
    }
    return legs;
  }
  if (event.kind === 'expense') {
    return event.source_amount ? [{ direction: 'debit', label: 'Gasto', amount: event.source_amount, currency }] : [];
  }
  return (binanceDisplayLegs(event) ?? []).map(leg => ({
    direction: leg.direction,
    label: leg.direction === 'credit' ? 'Crédito' : 'Débito',
    amount: leg.amount,
    currency: leg.currency,
  }));
}

// S25: the view always shows two decimals (`14.06 USD`, `15.000,00 Bs`) while the exact
// provider/ledger strings stay untouched for transport, comparison and confirmation.
export function movementLegViews(legs: readonly MovementLeg[]) {
  return legs.map((leg, index) => <Typography key={`${leg.direction}-${index}`} variant="caption"
    className={legTextClass(leg.direction)}>
    {`${leg.label} ${formatBinanceMoneyOr(leg.amount, leg.currency, 'Importe no disponible')}${leg.account ? ` · ${leg.account}` : ''}`}
  </Typography>);
}

export const movementType = (event: BinancePreviewEvent) => event.kind === 'transfer' ? 'Transferencia' :
  event.kind === 'expense' ? 'Gasto' : event.source === 'p2p' ? 'P2P sin clasificar' :
    event.source === 'pay' ? 'Binance Pay sin clasificar' : 'Movimiento sin clasificar';

export function movementDate(value: string | null) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString('es', {
    timeZone: 'America/Caracas', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : 'Fecha no disponible';
}

const reasonLabels: Record<string, string> = {
  same_amount: 'Coincide el importe.',
  source_amount_match: 'Coincide el importe de salida.',
  destination_amount_match: 'Coincide el importe de entrada.',
  same_source_account: 'Es de la misma cuenta de origen.',
  same_type: 'Es del mismo tipo de registro.',
  date_close: 'La fecha es cercana.',
  nearby_date: 'La fecha es cercana.',
  within_24_hours: 'Las fechas están a no más de 24 horas de distancia.',
  source_amount_matches: 'Coincide el importe de salida.',
  source_principal_matches: 'Coincide el principal: ese importe no incluye la comisión de Binance.',
  destination_amount_matches: 'Coincide el importe de entrada.',
};

const comparableAmount = (value: string | null) => value?.replace(/^(0+)(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

export interface BinanceReviewState {
  event: BinancePreviewEvent;
  candidates: BinanceExistingRecord[];
  selected: BinanceExistingRecord | null;
  busy: boolean;
  message: string;
}

export function BinanceExistingRecordReview({ review, currency, onSelect, onConfirm, onClose }: {
  review: BinanceReviewState;
  currency: string;
  onSelect: (candidate: BinanceExistingRecord) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { event, candidates, selected, busy, message } = review;
  const historicalTransfer = event.kind === 'review' && event.source === 'p2p' &&
    candidates.length > 0 && candidates.every(candidate => candidate.type === 'TR');
  const reviewedPay = event.kind === 'review' && event.source === 'pay' &&
    candidates.length > 0 && candidates.every(candidate => candidate.type === 'EX');
  const trustedLegs = event.kind === 'review' ? binanceDisplayLegs(event) ?? [] : [];
  // A verified incoming Pay credit is labeled as an abono even before any candidate is reviewed.
  const incomeLeg = event.source === 'pay' && trustedLegs.length === 1 && trustedLegs[0].direction === 'credit';
  const reviewedIncome = incomeLeg || (event.kind === 'review' && event.source === 'pay' &&
    candidates.length > 0 && candidates.every(candidate => candidate.type === 'IN'));
  const typeLabel = historicalTransfer ? 'Transferencia P2P' : reviewedIncome ? 'Abono · Binance Pay'
    : reviewedPay ? 'Gasto · Binance Pay' : movementType(event);
  const sourceUnit = event.kind === 'review' ? event.original_asset ?? '' : currency;
  const sourceAmount = historicalTransfer ? event.gross_amount : event.source_amount ?? event.gross_amount;
  const sourceLabel = historicalTransfer ? 'Débito total de Binance'
    : reviewedIncome ? 'Abono reportado'
      : event.kind !== 'review' || reviewedPay ? 'Salida de Binance' : 'Importe reportado';
  return <BaseBottomSheet isVisible onClose={onClose}>
    <ScrollView className="px-6" accessibilityViewIsModal>
      <Typography accessibilityRole="header" variant="h3" className="text-white mb-3">Revisar movimiento de Binance</Typography>
      <GlassCard intensity="low" className="p-4 mb-4">
        <Typography weight="semibold" className="text-white">{typeLabel} · {movementDate(event.timestamp)}</Typography>
        <Typography className={reviewedIncome ? legTextClass('credit') : 'text-white'}>{`${sourceLabel}: ${formatBinanceMoneyOr(sourceAmount, sourceUnit, 'No disponible')}`}</Typography>
        {event.kind === 'review' && movementLegViews(movementLegs(event, currency))}
        {historicalTransfer && event.principal != null && <Typography className="text-white">
          {`Principal: ${formatBinanceMoneyOr(event.principal, sourceUnit, 'No disponible')} (sin comisión)`}
        </Typography>}
        {(event.kind === 'transfer' || event.fiat_amount != null) && <Typography className="text-white">
          {`Entrada reportada: ${formatBinanceMoneyOr(event.fiat_amount, event.fiat_currency, 'No disponible')}`}
        </Typography>}
        {!!event.destination_account && <Typography variant="caption" className="text-ink-secondary">Destino propuesto, no verificado: {event.destination_account.name}</Typography>}
      </GlassCard>
      <Typography accessibilityRole="header" weight="semibold" className="text-white mb-2">Registros existentes</Typography>
      <Typography className="text-ink-secondary mb-3">Los importes y fechas cercanos no prueban que sea el mismo movimiento. Vincular no crea un registro ni cambia los saldos.</Typography>
      {!!message && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mb-3">{message}</Typography>}
      {!busy && !message && candidates.length === 0 && <Typography accessibilityLiveRegion="polite" className="text-white mb-3">No hay registros compatibles. El movimiento queda para revisión.</Typography>}
      {candidates.map(candidate => {
        const checked = candidate.transaction_id === selected?.transaction_id;
        const explanations = [...new Set(candidate.reasons.map(reason => {
          if (reason === 'source_amount_matches' && event.source === 'p2p' && candidate.type === 'TR') {
            return 'Coincide el importe de salida total, incluida la comisión de Binance cuando corresponde.';
          }
          return Object.hasOwn(reasonLabels, reason) ? reasonLabels[reason] : null;
        }).filter(Boolean))];
        const sameSource = currency === candidate.source_account.currency && comparableAmount(sourceAmount) === comparableAmount(candidate.source_amount);
        const sameDestination = candidate.type === 'TR' && event.fiat_currency === candidate.destination_account?.currency &&
          comparableAmount(event.fiat_amount) === comparableAmount(candidate.destination_amount);
        return <TouchableOpacity key={candidate.transaction_id} accessibilityRole="radio" accessibilityState={{ checked, disabled: busy }}
          disabled={busy} onPress={() => onSelect(candidate)} className="flex-row border border-white/15 rounded-xl p-3 mb-2">
          <Ionicons name={checked ? 'radio-button-on' : 'radio-button-off'} size={20} color="#a5b4fc" />
          <View className="flex-1 ml-3">
            <Typography weight="semibold" className="text-white">{candidate.title?.trim() || 'Sin título'}</Typography>
            <Typography className="text-white">
              {`${candidate.type === 'TR' ? 'Transferencia' : candidate.type === 'IN' ? 'Ingreso' : 'Gasto'} · ${movementDate(candidate.occurred_at)}`}
            </Typography>
            <Typography className={legTextClass(candidate.type === 'IN' ? 'credit' : 'debit')}>
              {`${candidate.type === 'IN' ? 'Ingreso' : 'Salida'}: ${formatBinanceMoneyOr(candidate.source_amount, candidate.source_account.currency, 'Importe no disponible')} · ${candidate.source_account.name}`}
            </Typography>
            {candidate.destination_account && <Typography className="text-white">
              {`Entrada: ${formatBinanceMoneyOr(candidate.destination_amount, candidate.destination_account.currency, 'Importe no disponible')} · ${candidate.destination_account.name}`}
            </Typography>}
            <Typography variant="caption" className="text-ink-secondary">{explanations.length ? explanations.join(' ') : `Mismo tipo y cuenta de origen. ${sameSource ? 'Coincide el importe de salida. ' : 'Verifica el importe de salida. '}${sameDestination ? 'Coincide el importe de entrada.' : 'Compara la fecha y los demás datos.'}`}</Typography>
          </View>
        </TouchableOpacity>;
      })}
      <Button title="Vincular al registro existente" disabled={busy || !selected} loading={busy} onPress={onConfirm} />
      <Button title="Cerrar revisión" className="mt-2" onPress={onClose} />
      <Typography variant="caption" className="text-ink-tertiary mt-3">Referencia de Binance: {event.provider_id ?? 'No disponible'}. Activo original: {event.original_asset ?? 'no informado'} · bruto: {formatBinanceMoney(event.gross_amount, event.original_asset) ?? 'no informado'} · comisión reportada: {formatBinanceMoney(event.reported_fee, event.original_asset) ?? 'no informada'}.</Typography>
    </ScrollView>
  </BaseBottomSheet>;
}
