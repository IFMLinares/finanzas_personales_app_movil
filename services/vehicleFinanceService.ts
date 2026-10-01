import apiClient from '@/api/apiClient';
import * as SecureStore from 'expo-secure-store';
import { uuid } from 'expo-modules-core';
import { createVehicleFinanceApi } from './vehicleFinanceApi';
import { createPendingStore } from '@/utils/vehiclePending';

export const vehicleFinance = (parent: number) => createVehicleFinanceApi(apiClient, apiClient.defaults.baseURL, parent);
export const vehiclePending = createPendingStore({
  getItem: key => SecureStore.getItemAsync(key),
  setItem: (key, value) => SecureStore.setItemAsync(key, value),
  removeItem: key => SecureStore.deleteItemAsync(key),
}, () => uuid.v4());
