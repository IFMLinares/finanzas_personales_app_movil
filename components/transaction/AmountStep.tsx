import React from 'react';
import { View, ScrollView, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/components/ui/Typography';
import { Button } from '@/components/ui/Button';
import { TransactionType } from '@/utils/transactionEntry';
import { ENTRY_TEXT, EntryAmount, EntryHeader, TypeSegmentedControl } from './EntryChrome';

const KEY_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['00', '0', '⌫'],
];

export function AmountStep({ type, amount, symbol, account, onTypeChange, onPickAccount, onKey, onDelete, onContinue, onClose }: {
  type: TransactionType;
  amount: string;
  symbol: string;
  account: { name: string } | null;
  onTypeChange: (type: TransactionType) => void;
  onPickAccount: () => void;
  onKey: (key: string) => void;
  onDelete: () => void;
  onContinue: () => void;
  onClose: () => void;
}) {
  const role = type === 'TR' ? 'Desde' : 'Cuenta';
  const accountName = account ? [account.name, symbol].filter(Boolean).join(' · ') : '';
  const canContinue = Number(amount) > 0 && !!account;

  return (
    <>
      <EntryHeader icon="close" label="Cerrar" onPress={onClose} title="Nuevo movimiento" />
      <TypeSegmentedControl value={type} onChange={onTypeChange} />
      <ScrollView className="flex-1 px-5" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 8 }}>
        <Typography variant="label" weight="bold" className="text-ink-secondary mb-2" style={ENTRY_TEXT.label}>Monto</Typography>
        <EntryAmount type={type} amount={amount} symbol={symbol} size={56} />
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={account ? `${role}: ${accountName}` : 'Elegir cuenta'}
          onPress={onPickAccount}
          className="flex-row items-center mt-4 px-5 rounded-full border border-white/10 bg-white/5"
          style={{ minHeight: 50, maxWidth: '100%' }}
        >
          {!!account && <Typography className="text-ink-secondary mr-2" style={ENTRY_TEXT.value}>{role}</Typography>}
          <Typography weight="semibold" numberOfLines={1} className="text-white shrink" style={ENTRY_TEXT.value}>
            {account ? accountName : 'Elegir cuenta'}
          </Typography>
          <Ionicons name="chevron-down" size={18} color="#94a3b8" style={{ marginLeft: 6 }} />
        </TouchableOpacity>
      </ScrollView>
      <View className="shrink-0 mx-5 mb-3 p-3 gap-2 rounded-3xl bg-surface-base border border-white/10">
        {KEY_ROWS.map(row => (
          <View key={row[0]} className="flex-row gap-2">
            {row.map(key => (
              <TouchableOpacity
                key={key}
                accessibilityRole="button"
                accessibilityLabel={key === '⌫' ? 'Borrar' : key}
                onPress={() => key === '⌫' ? onDelete() : onKey(key)}
                className="flex-1 items-center justify-center rounded-2xl bg-gray-900 border border-gray-800 active:bg-gray-800"
                style={{ height: 58 }}
              >
                {key === '⌫'
                  ? <Ionicons name="backspace-outline" size={24} color="#94a3b8" />
                  : <Typography weight="semibold" className="text-white" style={{ fontSize: 26, lineHeight: 32 }}>{key}</Typography>}
              </TouchableOpacity>
            ))}
          </View>
        ))}
        <Button
          title="Continuar"
          accessibilityRole="button"
          accessibilityLabel="Continuar"
          accessibilityState={{ disabled: !canContinue }}
          disabled={!canContinue}
          onPress={onContinue}
        />
      </View>
    </>
  );
}
