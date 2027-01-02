import React from 'react';
import { View, ScrollView, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/components/ui/Typography';
import { CustomNumpad } from '@/components/ui/CustomNumpad';
import { TransactionType } from '@/utils/transactionEntry';
import { ENTRY_TEXT, EntryAmount, EntryHeader, TypeSegmentedControl } from './EntryChrome';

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
      <View className="shrink-0 mx-5 mb-3">
        <CustomNumpad
          confirmBelow
          onPress={onKey}
          onDelete={onDelete}
          onConfirm={onContinue}
          confirmLabel="Continuar"
          confirmDisabled={!canContinue}
        />
      </View>
    </>
  );
}
