import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { createRequestGate, vehicleError, VehicleProfile } from '@/utils/vehicleProfiles';
import { vehicleService } from '@/services/vehicleService';

export function useVehicleRequest() {
  const [gate] = useState(createRequestGate);
  const active = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [inaccessible, setInaccessible] = useState(false);

  useFocusEffect(useCallback(() => {
    active.current = true;
    setLoading(false);
    return () => {
      active.current = false;
      gate.cancel();
    };
  }, [gate]));

  const reset = useCallback(() => {
    gate.cancel();
    setLoading(false);
    setError('');
    setInaccessible(false);
  }, [gate]);

  const run = useCallback(async <T,>(operation: (signal: AbortSignal) => Promise<T>, onSuccess: (value: T) => void) => {
    if (!active.current) return;
    const request = gate.begin();
    if (!request) return;
    setLoading(true);
    setError('');
    try {
      const result = await operation(request.signal);
      if (request.isCurrent()) onSuccess(result);
    } catch (cause) {
      if (request.isCurrent()) {
        setError(vehicleError(cause));
        const status = (cause as { response?: { status?: number } })?.response?.status;
        setInaccessible(status === 401 || status === 403 || status === 404);
      }
    } finally {
      if (request.isCurrent()) setLoading(false);
      request.finish();
    }
  }, [gate]);

  return { run, reset, loading, error, inaccessible };
}

export function useVehicleProfile(id: number) {
  const [profile, setProfile] = useState<VehicleProfile | null>(null);
  const { run, reset, loading, error } = useVehicleRequest();
  const refresh = useCallback(() => {
    reset();
    setProfile(null);
    void run(signal => vehicleService.get(id, signal), setProfile);
  }, [id, run, reset]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  return { profile, refresh, loading, error };
}
