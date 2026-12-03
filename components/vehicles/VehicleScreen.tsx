import React from 'react';
import { ActivityIndicator, ScrollView, ScrollViewProps, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Typography } from '@/components/ui/Typography';
import { Button } from '@/components/ui/Button';

export function VehicleScreen({ title, children, refreshControl, action }: React.PropsWithChildren<{
  title: string;
  refreshControl?: ScrollViewProps['refreshControl'];
  action?: React.ReactNode;
}>) {
  const router = useRouter();
  return (
    <SafeAreaView className="flex-1 bg-gray-950">
      <View className="flex-row items-center px-6 py-4">
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Volver"
          onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/settings')}
          className="w-10 h-10 rounded-full bg-white/5 items-center justify-center mr-4"
        >
          <Ionicons name="chevron-back" size={24} color="white" />
        </TouchableOpacity>
        <Typography variant="h2" weight="bold">{title}</Typography>
      </View>
      <ScrollView className="flex-1 px-6" keyboardShouldPersistTaps="handled" refreshControl={refreshControl}>
        <View className={`gap-4 ${action ? 'pb-28' : 'pb-10'}`}>{children}</View>
      </ScrollView>
      {action}
    </SafeAreaView>
  );
}

export function VehicleFeedback({ loading, error, retry }: { loading?: boolean; error?: string; retry?: () => void }) {
  return (
    <>
      {loading && <ActivityIndicator accessibilityLabel="Cargando vehículos" color="#465fff" />}
      {!!error && (
        <View className="gap-3">
          <Typography accessibilityRole="alert" className="text-rose-400">{error}</Typography>
          {retry && <Button title="Reintentar" variant="outline" onPress={retry} disabled={loading} />}
        </View>
      )}
    </>
  );
}
