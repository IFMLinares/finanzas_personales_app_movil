import apiClient from '@/api/apiClient';
import { createVehicleApi } from './vehicleApi';

// The existing authenticated client base already includes /api.
export const vehicleService = createVehicleApi(apiClient, apiClient.defaults.baseURL);
