import React from 'react';
import { Modal, ScrollView, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';

export interface BancamigaConfirmationItem {
  line: number;
  description: string;
  action: string;
  detail: string;
  delta: string;
}

export interface BancamigaConfirmationReceipt {
  line: number;
  status: string;
  transactionId: string | null;
}

export interface BancamigaConfirmationErrorLine {
  line: number;
  message: string;
}

interface Props {
  visible: boolean;
  items: BancamigaConfirmationItem[];
  totalDelta: string;
  busy: boolean;
  done: boolean;
  error?: string;
  errorLines?: BancamigaConfirmationErrorLine[];
  confirmation?: BancamigaConfirmationReceipt[] | null;
  hasRemainingActionableRows?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onNavigateToLine?: (line: number) => void;
  onContinueReviewing?: () => void;
  onExit?: () => void;
}

// Full-screen review with the same presentation as the Binance selection review: a full-screen
// modal layer with a fixed header, its own scroll view and the single explicit confirm action.
// It is purely presentational: the result screen keeps the only owner of selections, the
// single-flight request and the return to the account. Opening or closing never posts.
export function BancamigaConfirmationReview({ visible, items, totalDelta, busy, done,
  error = '', errorLines = [], confirmation = null, hasRemainingActionableRows = false,
  onClose, onConfirm, onNavigateToLine, onContinueReviewing, onExit }: Props) {
  const count = items.length;
  const countLabel = count === 1 ? '1 fila para confirmar' : `${count} filas para confirmar`;
  const close = () => {
    if (!busy) onClose();
  };
  const statusLabel = (receipt: BancamigaConfirmationReceipt) => {
    if (receipt.status === 'created') return `Línea ${receipt.line}: movimiento creado #${receipt.transactionId ?? '—'}`;
    if (receipt.status === 'linked') return `Línea ${receipt.line}: movimiento #${receipt.transactionId ?? '—'} vinculado`;
    return `Línea ${receipt.line}: queda pendiente`;
  };
  return <Modal visible={visible} animationType="slide" presentationStyle="fullScreen"
    onRequestClose={close}>
    <SafeAreaView className="flex-1 bg-gray-950" edges={['top', 'bottom']} accessibilityViewIsModal>
      <View className="flex-row items-center px-6 pt-4 pb-4 border-b border-white/10">
        <View className="flex-1">
          <Typography accessibilityRole="header" variant="h2" weight="bold" className="text-white">
            Revisión antes de confirmar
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
          Revisa qué se va a crear, qué se va a vincular y cuánto cambia el saldo. Todavía no se ha guardado nada.
        </Typography>
        {items.map(item => <GlassCard key={item.line} intensity="low" className="p-4 mb-3">
          <Typography variant="caption" weight="semibold" className="text-white">{`Línea ${item.line} · ${item.description || 'Sin descripción'}`}</Typography>
          <Typography variant="caption" className="text-white">{item.action}</Typography>
          <Typography variant="caption" className="text-ink-secondary">{item.detail}</Typography>
          <Typography variant="caption" className="text-ink-secondary">{`Cambio en el saldo: ${item.delta}`}</Typography>
        </GlassCard>)}
        <Typography weight="semibold" className="text-white mt-2">
          {`Cambio total en la cuenta: ${totalDelta}`}
        </Typography>
        {error !== '' && <Typography accessibilityRole="alert" accessibilityLiveRegion="polite" className="text-red-400 mt-3">{error}</Typography>}
        {errorLines.length > 0 && <View className="mt-3">
          <Typography accessibilityRole="header" weight="semibold" className="text-red-400 mb-2">
            Filas con conflictos
          </Typography>
          {errorLines.map((errorLine) => (
            <GlassCard key={errorLine.line} intensity="low" className="p-3 mb-2 border border-red-500/30">
              <Typography weight="semibold" className="text-red-400 mb-1">
                Línea {errorLine.line}
              </Typography>
              <Typography className="text-ink-secondary mb-2">
                {errorLine.message}
              </Typography>
              {onNavigateToLine && (
                <Button
                  title={`Ir a la línea ${errorLine.line}`}
                  accessibilityLabel={`Ir a la línea ${errorLine.line}`}
                  onPress={() => onNavigateToLine(errorLine.line)}
                  variant="outline"
                />
              )}
            </GlassCard>
          ))}
        </View>}
        {!!confirmation && <View className="mt-3">
          <Typography accessibilityLiveRegion="polite" weight="semibold" className="text-emerald-400">Confirmación registrada</Typography>
          {confirmation.map(receipt => <Typography key={receipt.line} variant="caption" className="text-ink-secondary">
            {statusLabel(receipt)}
          </Typography>)}
        </View>}
        <Typography variant="caption" className="text-amber-300 mt-3">
          Nada se registra hasta que pulses Confirmar. Si el resultado es incierto no se anuncia un éxito.
        </Typography>
        <View className="mt-4">
          <Button title="Confirmar" accessibilityRole="button"
            accessibilityLabel="Confirmar la importación Bancamiga"
            accessibilityHint="Registra las decisiones de esta vista previa y vuelve a la cuenta."
            accessibilityState={{ disabled: busy || done, busy }}
            onPress={onConfirm} disabled={busy || done} loading={busy} />
        </View>
        {done && hasRemainingActionableRows && onContinueReviewing && onExit && <View className="mt-3 gap-2">
          <Typography variant="caption" className="text-ink-secondary mb-2">
            Quedan filas pendientes por revisar en este extracto.
          </Typography>
          <Button title="Seguir revisando" accessibilityRole="button"
            accessibilityLabel="Continuar revisando las filas pendientes"
            accessibilityHint="Cierra la revisión y permanece en la vista previa para revisar las filas restantes."
            onPress={onContinueReviewing} variant="outline" />
          <Button title="Salir" accessibilityRole="button"
            accessibilityLabel="Salir y volver a la cuenta"
            accessibilityHint="Cierra la revisión y vuelve a la cuenta."
            onPress={onExit} variant="outline" />
        </View>}
        {busy && <Typography accessibilityLiveRegion="polite" variant="caption" className="text-ink-secondary mt-2">
          Confirmando la importación. No cierres esta pantalla.
        </Typography>}
        <View className="h-8" />
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

export default BancamigaConfirmationReview;
