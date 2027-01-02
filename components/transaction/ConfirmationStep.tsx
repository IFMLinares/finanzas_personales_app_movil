import React from 'react';
import { View, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/components/ui/Typography';
import { Button } from '@/components/ui/Button';
import { EntryReceipt, TRANSACTION_TYPE_NAMES } from '@/utils/transactionEntry';
import { ENTRY_TEXT, EntryAmount, EntryHeader } from './EntryChrome';

export function ConfirmationStep({ receipt, onClose, onViewDetail, onRegisterAnother }: {
  receipt: EntryReceipt;
  onClose: () => void;
  onViewDetail: (id: string | number) => void;
  onRegisterAnother: () => void;
}) {
  const { id, type, conversion } = receipt;
  const heading = `${TRANSACTION_TYPE_NAMES[type]} ${type === 'TR' ? 'registrada' : 'registrado'}`;
  const lines = type === 'TR'
    ? [
        `${receipt.accountName} → ${receipt.destinationName}`,
        conversion && `Llegan ${conversion.received} · Tasa ${conversion.rate}`,
      ]
    : [[receipt.categoryName, receipt.accountName].filter(Boolean).join(' · '), receipt.title];

  return (
    <>
      <EntryHeader icon="close" label="Cerrar" onPress={onClose} />
      <ScrollView className="flex-1 px-8" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: 24, gap: 16 }}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="w-20 h-20 rounded-full items-center justify-center bg-success-500/10 border border-success-500/30">
          <Ionicons name="checkmark" size={40} color="#12b76a" />
        </View>
        <Typography accessibilityRole="header" accessibilityLiveRegion="polite" variant="h2" weight="semibold" className="text-white text-center" style={{ fontSize: 24, lineHeight: 30 }}>{heading}</Typography>
        <EntryAmount type={type} amount={receipt.amount} symbol={receipt.symbol} size={42} />
        <View className="items-center gap-1">
          {lines.map((line, index) => line ? (
            <Typography key={index} variant="caption" className="text-ink-secondary text-center" style={ENTRY_TEXT.value}>{line}</Typography>
          ) : null)}
        </View>
        <View className="w-full gap-3 mt-2">
          {id !== null && (
            <Button title="Ver detalle" accessibilityRole="button" accessibilityLabel="Ver detalle" onPress={() => onViewDetail(id)} />
          )}
          <Button title="Registrar otro" accessibilityRole="button" accessibilityLabel="Registrar otro" variant="outline" onPress={onRegisterAnother} />
        </View>
      </ScrollView>
    </>
  );
}
