import React from 'react';
import { Alert } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/Button';
import { VehicleFeedback, VehicleScreen } from '@/components/vehicles/VehicleScreen';
import { useVehicleProfile, useVehicleRequest } from '@/hooks/useVehicleRequest';
import { parseVehicleId } from '@/utils/vehicleProfiles';
import { vehicleService } from '@/services/vehicleService';

function ProfileDetail({ id }: { id: number }) {
  const router = useRouter();
  const { profile, loading, error, refresh } = useVehicleProfile(id);
  const deletion = useVehicleRequest();
  const confirmDelete = () => Alert.alert(
    'Eliminar vehículo',
    '¿Desea eliminar este perfil? Solo se pueden eliminar vehículos sin historial ni metas de mantenimiento. Esta acción no se puede deshacer.',
    [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Eliminar', style: 'destructive', onPress: () => {
        void deletion.run(signal => vehicleService.remove(id, signal), () => router.replace('/vehicles'));
      } },
    ],
  );

  return (
    <VehicleScreen title="Perfil del vehículo">
      <VehicleFeedback loading={loading} error={error} retry={refresh} />
      <VehicleFeedback error={deletion.error} />
      {profile && !deletion.inaccessible && (
        <>
          <GlassCard className="p-6 gap-3">
            <Typography variant="h3" weight="bold">{profile.brand} {profile.model}</Typography>
            <Typography>Alias: {profile.nickname || 'Sin alias'}</Typography>
            <Typography>Fecha de compra: {profile.purchase_date || 'Sin registrar'}</Typography>
            <Typography weight="bold">Kilometraje actual: {profile.current_odometer_km} km</Typography>
          </GlassCard>
          <Button title="Editar perfil" disabled={deletion.loading} onPress={() => router.push({ pathname: '/vehicles/[id]/edit', params: { id } })} />
          <Button title="Actualizar kilometraje" disabled={deletion.loading} onPress={() => router.push({ pathname: '/vehicles/[id]/odometer', params: { id } })} />
          <Button title="Historial" disabled={deletion.loading} onPress={() => router.push({ pathname: '/vehicles/[id]/history', params: { id } })} />
          <Button title="Resumen de gastos" disabled={deletion.loading} onPress={() => router.push({ pathname: '/vehicles/[id]/summary', params: { id } })} />
          <Button title="Próximos mantenimientos" disabled={deletion.loading} onPress={() => router.push({ pathname: '/vehicles/[id]/targets', params: { id } })} />
          <Button title="Eliminar perfil" variant="outline" loading={deletion.loading} disabled={deletion.loading} onPress={confirmDelete} />
        </>
      )}
    </VehicleScreen>
  );
}

export default function VehicleDetailRoute() {
  const { id: raw } = useLocalSearchParams<{ id?: string | string[] }>();
  const id = parseVehicleId(raw);
  return id === null
    ? <VehicleScreen title="Vehículo"><VehicleFeedback error="El identificador del vehículo no es válido." /></VehicleScreen>
    : <ProfileDetail key={id} id={id} />;
}
