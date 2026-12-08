import React from 'react';
import { ScrollView, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { BinanceHistoryPending } from '@/components/binance/BinanceHistoryPending';
import { Typography } from '@/components/ui/Typography';

export const HISTORY_TAB_ROUTE = '/(tabs)/history';

// Dedicated Binance pending screen. It only reuses the already audited foreground flows:
// the automatic bounded preview, existing-record review/association and the explicit
// confirmation transports. There is no setup UI, no scheduler and no automatic posting.
export default function BinancePendingScreen() {
  const router = useRouter();

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.push(HISTORY_TAB_ROUTE as never);
  };

  return (
    <SafeAreaView className="flex-1 bg-gray-950" edges={['top']}>
      <View className="flex-row items-center px-6 pt-4 pb-4">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver al Historial" onPress={goBack}
          className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 items-center justify-center">
          <Ionicons name="chevron-back" size={22} color="white" />
        </TouchableOpacity>
        <Typography variant="h2" weight="bold" className="text-white ml-3 flex-1" numberOfLines={1}
          accessibilityRole="header">
          Movimientos de Binance pendientes
        </Typography>
      </View>

      <ScrollView className="flex-1 px-6">
        <BinanceHistoryPending />
        <View className="h-20" />
      </ScrollView>
    </SafeAreaView>
  );
}
