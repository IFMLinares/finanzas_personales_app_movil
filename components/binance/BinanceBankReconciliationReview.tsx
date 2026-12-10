import React from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BaseBottomSheet } from '@/components/ui/BaseBottomSheet';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import type { BinancePreviewEvent } from '@/services/binanceService';
import {
  BANK_RECONCILIATION_BANK_DELTA,
  bankReconciliationReasonMessage,
  bankReconciliationSummary,
  type BankReconciliationCandidate,
  type BankReconciliationPlan,
} from '@/utils/binanceBankReconciliation';
import { formatBinanceMoney, formatBinanceMoneyOr } from '@/utils/binanceDisplayMoney';

// S3/S4: bank-first review. Bancamiga already credited the fiat, so this view shows what will
// be replaced, which exact bank record keeps its id, the verified source debit and a zero
// bank balance change. Nothing is selected or posted automatically.
export interface BinanceBankReconciliationReviewState {
  accountId: string;
  event: BinancePreviewEvent;
  plan: BankReconciliationPlan | null;
  selected: BankReconciliationCandidate | null;
  busy: boolean;
  message: string;
}

const dateLabel = (value: string) => {
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) ? instant.toLocaleString('es', {
    timeZone: 'America/Caracas', year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }) : 'Fecha no disponible';
};

const money = (value: string, currency: string) => formatBinanceMoneyOr(value, currency, 'Importe no disponible');

export function BinanceBankReconciliationReview({ review, onSelect, onConfirm, onClose }: {
  review: BinanceBankReconciliationReviewState;
  onSelect: (candidate: BankReconciliationCandidate) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { plan, selected, busy, message } = review;
  const summary = plan ? bankReconciliationSummary(plan, selected) : null;
  // An explicit tap is always required: a plan with one candidate never becomes a selection by itself.
  const candidate = selected && plan?.candidates.some(row => row.transactionId === selected.transactionId &&
    row.statementSha256 === selected.statementSha256 && row.line === selected.line && row.fingerprint === selected.fingerprint)
    ? selected : null;
  const selectable = Boolean(plan?.eligible && plan.candidates.length === 1 && !plan.truncated);
  const reason = plan && !plan.eligible ? bankReconciliationReasonMessage(plan.reason) : '';
  return <BaseBottomSheet isVisible onClose={busy ? () => {} : onClose}>
    <ScrollView className="px-6" accessibilityViewIsModal>
      <Typography accessibilityRole="header" variant="h3" className="text-white mb-3">
        Revisar coincidencia bancaria
      </Typography>
      <GlassCard intensity="low" className="p-4 mb-4">
        <Typography className="text-white">
          Bancamiga llegó primero y el abono ya está acreditado. Al confirmar, ese ingreso deja de figurar como ingreso
          y el mismo registro pasa a ser el lado bancario de la transferencia. No se crea otro movimiento y el saldo de
          Bancamiga no vuelve a subir.
        </Typography>
        {!plan && <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mt-2">
          Consultando la conciliación bancaria verificada…
        </Typography>}
      </GlassCard>
      {!!plan?.transfer && <GlassCard intensity="low" className="p-4 mb-4">
        <Typography accessibilityRole="header" weight="semibold" className="text-white mb-2">Qué va a cambiar</Typography>
        <Typography className="text-rose-400">
          {`Débito verificado: ${money(plan.transfer.sourceAmount, plan.transfer.sourceAccount.currency)} desde ${plan.transfer.sourceAccount.name}`}
        </Typography>
        <Typography className="text-emerald-400">
          {`Crédito ya acreditado: ${money(plan.transfer.destinationAmount, plan.transfer.destinationAccount.currency)} en ${plan.transfer.destinationAccount.name}`}
        </Typography>
        <Typography variant="caption" className="text-ink-secondary mt-2">
          {`Tasa efectiva verificada: ${plan.transfer.exchangeRate}`}
        </Typography>
        <Typography variant="caption" className="text-ink-secondary">{`Fecha del movimiento: ${dateLabel(plan.transfer.occurredAt)}`}</Typography>
        <Typography accessibilityLiveRegion="polite" weight="semibold" className="text-white mt-2">
          {`Cambio en ${plan.transfer.destinationAccount.name}: ${money(BANK_RECONCILIATION_BANK_DELTA, plan.transfer.destinationAccount.currency)} (sin cambio)`}
        </Typography>
      </GlassCard>}
      <Typography accessibilityRole="header" weight="semibold" className="text-white mb-2">
        Registro bancario que se reemplaza
      </Typography>
      {!!message && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mb-3">{message}</Typography>}
      {!!reason && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mb-3">{reason}</Typography>}
      {plan && plan.candidates.length === 0 && <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mb-3">
        No hay un ingreso de Bancamiga compatible para reemplazar.
      </Typography>}
      {plan && plan.candidates.length > 1 && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mb-3">
        Hay varias coincidencias. No se puede convertir hasta que quede una sola; la app no elige por ti.
      </Typography>}
      {plan?.candidates.map(row => {
        const checked = candidate?.transactionId === row.transactionId;
        return <TouchableOpacity key={`${row.statementSha256}:${row.line}`} accessibilityRole="radio"
          accessibilityState={{ checked, disabled: busy || !selectable }}
          accessibilityLabel={`Ingreso bancario ${row.transactionId}`}
          disabled={busy || !selectable} onPress={() => onSelect(row)}
          className="flex-row border border-white/15 rounded-xl p-3 mb-2">
          <Ionicons name={checked ? 'radio-button-on' : 'radio-button-off'} size={20} color="#a5b4fc" />
          <View className="flex-1 ml-3">
            <Typography weight="semibold" className="text-white">{`Ingreso #${row.transactionId}`}</Typography>
            <Typography className="text-emerald-400">
              {`${money(row.amount, row.currency)} · ${dateLabel(row.occurredAt)}`}
            </Typography>
            <Typography variant="caption" className="text-ink-secondary">
              {`Fila ${row.line} del estado de cuenta · mismo registro, no se duplica`}
            </Typography>
          </View>
        </TouchableOpacity>;
      })}
      {!!candidate && <Typography variant="caption" className="text-ink-secondary mb-2">
        {`Se conserva el registro #${candidate.transactionId} con su identificador.`}
      </Typography>}
      <Button title="Convertir coincidencia bancaria" disabled={busy || !summary} loading={busy} onPress={onConfirm} />
      <Button title="Cerrar revisión" className="mt-2" disabled={busy} onPress={onClose} />
      <Typography variant="caption" className="text-ink-tertiary mt-3">
        Se revalidan el movimiento, la cuenta destino, el comprobante y las huellas exactas antes de enviar. Si algo
        cambió, no se convierte nada.
      </Typography>
    </ScrollView>
  </BaseBottomSheet>;
}

export default BinanceBankReconciliationReview;
