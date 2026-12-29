import React from 'react';
import { Modal, ScrollView, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import type { BinanceUsdAccount } from '@/services/binanceService';

interface Props {
  visible: boolean;
  accounts: BinanceUsdAccount[];
  onClose: () => void;
  onSelect: (accountId: number) => void;
}

export function BinanceUsdDestinationPicker({ visible, accounts, onClose, onSelect }: Props) {
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen"
      onRequestClose={onClose}>
      <SafeAreaView className="flex-1 bg-gray-950" edges={['top', 'bottom']} accessibilityViewIsModal>
        <View className="flex-row items-center px-6 pt-4 pb-4 border-b border-white/10">
          <View className="flex-1">
            <Typography accessibilityRole="header" variant="h2" weight="bold" className="text-white">
              Cuenta destino USD
            </Typography>
            <Typography className="text-ink-secondary mt-1">
              Selecciona la cuenta destino para esta venta P2P en USD.
            </Typography>
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cerrar selector de cuenta destino"
            hitSlop={8} onPress={onClose}
            className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 items-center justify-center">
            <Ionicons name="close" size={22} color="white" />
          </TouchableOpacity>
        </View>
        <ScrollView className="flex-1 px-6 pt-4">
          {accounts.map(account => (
            <TouchableOpacity key={account.id} onPress={() => onSelect(account.id)}
              accessibilityRole="button"
              accessibilityLabel={`Seleccionar ${account.name} como cuenta destino`}
              className="border border-white/15 rounded-xl p-4 mb-3">
              <Typography weight="semibold" className="text-white">{account.name}</Typography>
              <Typography variant="caption" className="text-ink-secondary">USD</Typography>
            </TouchableOpacity>
          ))}
          {accounts.length === 0 && (
            <Typography className="text-ink-secondary">No hay cuentas USD disponibles.</Typography>
          )}
          <View className="h-8" />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
