import React from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BaseBottomSheet } from '@/components/ui/BaseBottomSheet';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import type { BinanceNewIncome, BinancePreviewEvent } from '@/services/binanceService';

// Both attestations start unchecked and are independent: the backend only accepts the exact
// pair, so the UI can never fall back to a default or pre-selected confirmation.
export const incomeConfirmations = ['paid_by_someone_else', 'not_previously_recorded'] as const;
export type IncomeConfirmation = typeof incomeConfirmations[number];

export interface BinanceIncomeReviewState {
  accountId: string;
  event: BinancePreviewEvent;
  income: BinanceNewIncome;
  confirmed: Readonly<Record<IncomeConfirmation, boolean>>;
  busy: boolean;
  message: string;
}

export const emptyIncomeConfirmations = (): Record<IncomeConfirmation, boolean> => ({
  paid_by_someone_else: false,
  not_previously_recorded: false,
});

export const incomeConfirmationsComplete = (confirmed: Readonly<Record<IncomeConfirmation, boolean>>) =>
  incomeConfirmations.every(key => confirmed[key] === true);

const statements: Record<IncomeConfirmation, string> = {
  paid_by_someone_else: 'Confirmo que fue un pago de otra persona.',
  not_previously_recorded: 'Confirmo que no lo registré antes.',
};

export function BinanceNewIncomeReview({ review, onToggle, onConfirm, onClose }: {
  review: BinanceIncomeReviewState;
  onToggle: (confirmation: IncomeConfirmation) => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { income, confirmed, busy, message } = review;
  const ready = incomeConfirmationsComplete(confirmed);
  return <BaseBottomSheet isVisible onClose={onClose}>
    <ScrollView className="px-6" accessibilityViewIsModal>
      <Typography accessibilityRole="header" variant="h3" className="text-white mb-3">
        Registrar ingreso de Binance Pay
      </Typography>
      <GlassCard intensity="low" className="p-4 mb-4">
        <Typography weight="semibold" className="text-white">{`Importe: ${income.amount} ${income.account.currency}`}</Typography>
        <Typography className="text-emerald-400">{`Cuenta: ${income.account.name} · ${income.account.currency}`}</Typography>
        <Typography variant="caption" className="text-ink-secondary mt-2">
          El servidor usará este importe, la fecha y la cuenta de la vista previa revisada. Nada se registra automáticamente.
        </Typography>
      </GlassCard>
      <Typography className="text-white mb-2">Antes de guardar, confirma cada punto por separado.</Typography>
      {incomeConfirmations.map(confirmation => {
        const checked = confirmed[confirmation] === true;
        return <TouchableOpacity key={confirmation} accessibilityRole="checkbox"
          accessibilityState={{ checked, disabled: busy }} disabled={busy} onPress={() => onToggle(confirmation)}
          className="flex-row items-start border border-white/15 rounded-xl p-3 mb-2">
          <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={20} color="#a5b4fc" />
          <Typography className="text-white ml-3 flex-1">{statements[confirmation]}</Typography>
        </TouchableOpacity>;
      })}
      {!!message && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mb-3">{message}</Typography>}
      <Button title="Registrar ingreso" disabled={busy || !ready} loading={busy} onPress={onConfirm} />
      <Button title="Cancelar" className="mt-2" disabled={busy} onPress={onClose} />
      <Typography variant="caption" className="text-ink-tertiary mt-3">
        Si ya lo registraste antes, cancela y usa Vincular al registro existente.
      </Typography>
    </ScrollView>
  </BaseBottomSheet>;
}

export default BinanceNewIncomeReview;
