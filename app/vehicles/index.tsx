import React, { useCallback, useRef, useState } from 'react';
import { RefreshControl, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/Button';
import { VehicleFeedback, VehicleScreen } from '@/components/vehicles/VehicleScreen';
import { useVehicleRequest } from '@/hooks/useVehicleRequest';
import { VehiclePage } from '@/services/vehicleApi';
import { vehicleService } from '@/services/vehicleService';

export default function VehiclesScreen() {
  const router = useRouter();
  const [page, setPage] = useState<VehiclePage | null>(null);
  const seen = useRef(new Set<string>());
  const { run, reset, loading, error } = useVehicleRequest();
  const [failedNext, setFailedNext] = useState<string | undefined>();

  const load = useCallback((next?: string) => {
    setFailedNext(next);
    void run(signal => vehicleService.list(next, signal), result => {
      seen.current.add(next || '/vehicles/');
      setPage(previous => ({
        ...result,
        next: result.next && !seen.current.has(result.next) ? result.next : null,
        results: next && previous
          ? Array.from(new Map([...previous.results, ...result.results].map(item => [item.id, item])).values())
          : result.results,
      }));
    });
  }, [run]);

  const refresh = useCallback(() => {
    reset();
    seen.current.clear();
    setPage(null);
    load();
  }, [load, reset]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));

  return (
    <VehicleScreen title="Vehículos" refreshControl={<RefreshControl refreshing={loading && !page} onRefresh={refresh} tintColor="#465fff" />}>
      <Button title="Agregar vehículo" onPress={() => router.push('/vehicles/create')} />
      <VehicleFeedback loading={loading} error={error} retry={() => load(failedNext)} />
      {page && <Typography variant="caption">{page.count} vehículos registrados</Typography>}
      {page?.results.length === 0 && !loading && !error && (
        <GlassCard className="p-6">
          <Typography weight="bold">Aún no hay vehículos</Typography>
          <Typography>Agregue un perfil para registrar su kilometraje manualmente.</Typography>
        </GlassCard>
      )}
      {page?.results.map(profile => (
        <TouchableOpacity key={profile.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/vehicles/[id]', params: { id: profile.id } })}>
          <GlassCard className="p-5">
            <Typography weight="bold">{profile.brand} {profile.model}</Typography>
            {!!profile.nickname && <Typography>{profile.nickname}</Typography>}
            <Typography variant="caption">{profile.current_odometer_km} km</Typography>
          </GlassCard>
        </TouchableOpacity>
      ))}
      {page?.next && !error && <Button title="Cargar más" variant="outline" disabled={loading} onPress={() => load(page.next!)} />}
      <View className="mt-2">
        <Button title="Actualizar lista" variant="outline" disabled={loading} onPress={refresh} />
      </View>
    </VehicleScreen>
  );
}
