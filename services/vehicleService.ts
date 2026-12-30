import apiClient from '@/api/apiClient';
import { createVehicleApi } from './vehicleApi';
import { createVehicleHistoryApi, createFuelPriceApi } from './vehicleHistoryApi';
import { MaintenanceTarget, VehicleEvent } from '@/utils/vehicleHistory';

// The existing authenticated client base already includes /api.
export const vehicleService = createVehicleApi(apiClient, apiClient.defaults.baseURL);
export const vehicleEvents = (id: number) => createVehicleHistoryApi<VehicleEvent>(apiClient, apiClient.defaults.baseURL, id, 'events');
export const vehicleTargets = (id: number) => createVehicleHistoryApi<MaintenanceTarget>(apiClient, apiClient.defaults.baseURL, id, 'maintenance-targets');
export const fuelPriceService = createFuelPriceApi(apiClient);
