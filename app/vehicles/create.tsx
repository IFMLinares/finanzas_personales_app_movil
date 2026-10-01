import React from 'react';
import { VehicleScreen } from '@/components/vehicles/VehicleScreen';
import { VehicleForm } from '@/components/vehicles/VehicleForm';

export default function CreateVehicleScreen() {
  return <VehicleScreen title="Agregar vehículo"><VehicleForm /></VehicleScreen>;
}
