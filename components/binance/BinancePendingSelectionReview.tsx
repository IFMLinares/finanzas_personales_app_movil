import React from 'react';
import { Modal, ScrollView, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';

export interface BinanceSelectionReviewItem {
  id: string;
  title: string;
  dateLabel: string;
  sourceAccount: string;
  destinationAccount: string | null;
  // Already formatted debit/credit legs. They keep Historial colors and exactly two decimals.
  legs: React.ReactNode;
}

interface Props {
  visible: boolean;
  items: BinanceSelectionReviewItem[];
  busy: boolean;
  error?: string;
  notice?: string;
  onClose: () => void;
  onConfirm: () => void;
}

// S27 full-screen review. It is purely presentational: the pending route keeps the single
// owner of selection, runner, session and the exact durable confirmation/retry transport.
// Opening or closing this view never posts; only the explicit CTA does.
export function BinancePendingSelectionReview({ visible, items, busy, error = '', notice = '',
  onClose, onConfirm }: Props) {
  const count = items.length;
  const countLabel = count === 1 ? '1 movimiento seleccionado' : `${count} movimientos seleccionados`;
  const close = () => {
    if (!busy) onClose();
  };
  return <Modal visible={visible} animationType="slide" presentationStyle="fullScreen"
    onRequestClose={close}>
    <SafeAreaView className="flex-1 bg-gray-950" edges={['top', 'bottom']} accessibilityViewIsModal>
      <View className="flex-row items-center px-6 pt-4 pb-4 border-b border-white/10">
        <View className="flex-1">
          <Typography accessibilityRole="header" variant="h2" weight="bold" className="text-white">
            Revisar selección
          </Typography>
          <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mt-1">
            {countLabel}
          </Typography>
        </View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cerrar revisión sin confirmar"
          accessibilityState={{ disabled: busy }} disabled={busy} hitSlop={8} onPress={close}
          className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 items-center justify-center">
          <Ionicons name="close" size={22} color="white" />
        </TouchableOpacity>
      </View>
      <ScrollView className="flex-1 px-6 pt-4">
        <Typography className="text-white mb-3">
          {`Se registrará ${count === 1 ? '1 movimiento' : `${count} movimientos`}. `}
          Verifica los importes antes de confirmar.
        </Typography>
        {items.map(item => <GlassCard key={item.id} intensity="low" className="p-4 mb-3">
          <Typography weight="semibold" className="text-white">{item.title}</Typography>
          <Typography variant="caption" className="text-ink-secondary">{`Fecha: ${item.dateLabel}`}</Typography>
          <Typography variant="caption" className="text-ink-secondary">{`Origen: ${item.sourceAccount}`}</Typography>
          {!!item.destinationAccount && <Typography variant="caption" className="text-ink-secondary">
            {`Destino: ${item.destinationAccount}`}
          </Typography>}
          <View className="mt-2">{item.legs}</View>
        </GlassCard>)}
        {error !== '' && <Typography accessibilityLiveRegion="polite" className="text-rose-300 mb-3">{error}</Typography>}
        {notice !== '' && <Typography accessibilityLiveRegion="polite" className="text-white mb-3">{notice}</Typography>}
        <Typography variant="caption" className="text-amber-300 mb-3">
          No se registra automáticamente. Si el resultado es incierto se conserva la solicitud exacta para reintentarla.
        </Typography>
        <Button title="Confirmar registro" loading={busy} disabled={busy || count === 0} onPress={onConfirm} />
        <View className="h-8" />
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

export default BinancePendingSelectionReview;
