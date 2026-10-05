import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { createRequestGate, vehicleError, VehicleProfile } from '@/utils/vehicleProfiles';
import { VehicleEvent } from '@/utils/vehicleHistory';
import { vehicleEvents, vehicleService } from '@/services/vehicleService';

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
  const [revision, setRevision] = useState(0);
  const { run, reset, loading, error } = useVehicleRequest();
  const refresh = useCallback(() => {
    reset();
    setProfile(null);
    void run(signal => vehicleService.get(id, signal), value => {
      setProfile(value);
      setRevision(current => current + 1);
    });
  }, [id, run, reset]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  return { profile, revision, refresh, loading, error };
}

export function useVehicleRecentEvents(id: number, enabled: boolean, refreshKey: number, limit = 4) {
  const [events, setEvents] = useState<VehicleEvent[] | null>(null);
  const { run, reset, loading, error } = useVehicleRequest();
  const refresh = useCallback(() => {
    reset();
    setEvents(null);
    if (!enabled) return;
    void run(signal => vehicleEvents(id).list(undefined, signal), page => setEvents(page.results.slice(0, limit)));
  }, [enabled, id, limit, reset, run]);
  useEffect(() => {
    refresh();
    return reset;
  }, [refresh, refreshKey, reset]);
  return { events, refresh, loading, error };
}
