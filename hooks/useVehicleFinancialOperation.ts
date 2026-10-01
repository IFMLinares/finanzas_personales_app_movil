import { useCallback, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useAuth } from '@/contexts/AuthContext';
import { vehicleFinance, vehiclePending } from '@/services/vehicleFinanceService';
import { FinancialAction, PendingOperation, pendingExplanation } from '@/utils/vehiclePending';
import { parseVehicleId, vehicleError, VehicleValidationError } from '@/utils/vehicleProfiles';

// Recovery reads local storage only. A pending request is never automatically dispatched.
export function useVehicleFinancialOperation(parent: number, event: number | null, enabled = true) {
  const { user } = useAuth();
  const userId = parseVehicleId(user?.id);
  const scope = useMemo(() => ({ user: userId || 0, vehicle: parent, event }), [userId, parent, event]);
  const api = useMemo(() => vehicleFinance(parent), [parent]);
  const [pending, setPending] = useState<PendingOperation | null | undefined>(undefined);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const check = useCallback(async () => {
    const version = ++generation.current;
    setPending(undefined);
    setError('');
    try {
      const result = await vehiclePending.recover(scope);
      if (generation.current === version) setPending(result);
    } catch (cause) {
      if (generation.current === version) setError(`No se pudo recuperar la operación guardada. No se enviará ningún pago. ${vehicleError(cause)}`);
    }
  }, [scope]);
  useFocusEffect(useCallback(() => {
    if (enabled) void check();
    return () => { generation.current++; };
  }, [check, enabled]));
  async function perform(action: FinancialAction | 'retry', payload: Record<string, unknown>, signal: AbortSignal) {
    if (!userId || pending === undefined) throw new VehicleValidationError('Espere la recuperación de operaciones pendientes antes de continuar.');
    const version = generation.current;
    try {
      return action === 'retry'
        ? await vehiclePending.retry(scope, operation => api.execute(operation, signal), signal)
        : await vehiclePending.submit(scope, action, payload, operation => api.execute(operation, signal), signal);
    } finally {
      if (generation.current === version) await check();
    }
  }
  async function ensureNoPending() {
    if (!userId || pending === undefined || await vehiclePending.recover(scope)) throw new VehicleValidationError(pendingExplanation);
  }
  async function correctRejected() {
    if (!pending?.rejection) throw new VehicleValidationError('No hay un rechazo confirmado para corregir.');
    try { await vehiclePending.dismissRejected(scope, pending.key); }
    finally { await check(); }
  }
  return { pending, error, check, perform, ensureNoPending, correctRejected, blocked: enabled && pending !== null };
}
