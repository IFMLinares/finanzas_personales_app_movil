import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { ExistingVehicleForm } from '@/components/vehicles/VehicleForm';
import { VehicleFeedback, VehicleScreen } from '@/components/vehicles/VehicleScreen';
import { parseVehicleId } from '@/utils/vehicleProfiles';

export default function OdometerScreen() {
  const { id: raw } = useLocalSearchParams<{ id?: string | string[] }>();
  const id = parseVehicleId(raw);
  return id === null
    ? <VehicleScreen title="Kilometraje manual"><VehicleFeedback error="El identificador del vehículo no es válido." /></VehicleScreen>
    : <ExistingVehicleForm key={id} id={id} odometerOnly />;
}
