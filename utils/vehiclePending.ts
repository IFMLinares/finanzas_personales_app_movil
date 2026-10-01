import { buildEventPayload } from './vehicleHistory';
import { moneyInput } from './vehicleFinance';
import { parseVehicleId, VehicleValidationError } from './vehicleProfiles';

export interface PendingStorage { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void>; removeItem(key: string): Promise<void> }
export interface OperationScope { user: number; vehicle: number; event: number | null }
export type FinancialAction = 'create' | 'link' | 'unlink';
interface RejectedOutcome { outcome: 'rejected_no_effect'; user_id: number; vehicle_id: number; event_id: number | null; action: FinancialAction; idempotency_key: string }
export interface PendingOperation extends OperationScope { version: 1; action: FinancialAction; key: string; payload: Record<string, unknown>; rejection?: RejectedOutcome }
type Sender<T> = (operation: PendingOperation) => Promise<T>;
export const pendingExplanation = 'Hay una operación pendiente. Se conserva la solicitud original; reintente para confirmar su resultado sin crear otro pago. Salir o cancelar no la elimina.';

// Shared across remounts/store instances, acquired before the first asynchronous storage read.
const activeScopes = new Set<string>();
function storageKey(scope: OperationScope): string {
  if (!parseVehicleId(scope.user) || !parseVehicleId(scope.vehicle) || (scope.event !== null && !parseVehicleId(scope.event))) {
    throw new VehicleValidationError('La sesión o el registro no es válido.');
  }
  // Link/unlink share one event slot: an unknown result blocks the opposite action too.
  return `vehicles.pending.v1.${scope.user}.${scope.vehicle}.${scope.event === null ? 'create' : `event.${scope.event}`}`;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new VehicleValidationError('La operación guardada no es válida. No se enviará.');
  return value as Record<string, unknown>;
}
function only(value: Record<string, unknown>, keys: string[]) {
  if (Object.keys(value).some(key => !keys.includes(key))) throw new VehicleValidationError('La operación contiene campos no admitidos. No se enviará.');
}

// Validate persisted data independently of resource discovery; URLs are never persisted or trusted.
export function validateOperation(value: unknown, scope: OperationScope): PendingOperation {
  storageKey(scope);
  const data = object(value);
  only(data, ['version', 'user', 'vehicle', 'event', 'action', 'key', 'payload', 'rejection']);
  if (data.version !== 1 || data.user !== scope.user || data.vehicle !== scope.vehicle || data.event !== scope.event ||
      typeof data.key !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.key) ||
      !['create', 'link', 'unlink'].includes(String(data.action)) || (data.action === 'create') !== (scope.event === null)) {
    throw new VehicleValidationError('La operación guardada no corresponde a esta sesión o registro.');
  }
  const payload = object(data.payload);
  if (data.action === 'unlink') {
    only(payload, ['idempotency_key']);
    if (payload.idempotency_key !== data.key) throw new VehicleValidationError('La clave de la operación no coincide.');
  } else {
    const financial = data.action === 'create' ? object(payload.financial) : payload;
    if (data.action === 'create') {
      only(payload, ['category', 'date', 'odometer_km', 'description', 'notes', 'workshop', 'liters', 'full_tank', 'financial']);
      buildEventPayload(payload);
    }
    if (financial.idempotency_key !== data.key) throw new VehicleValidationError('La clave de la operación no coincide.');
    if (financial.mode === 'new_expense' && data.action === 'create') {
      only(financial, ['mode', 'account', 'category', 'original_amount', 'original_currency', 'ves_per_usd', 'idempotency_key']);
      if (!parseVehicleId(financial.account) || !parseVehicleId(financial.category) || !['USD', 'VES'].includes(String(financial.original_currency))) throw new VehicleValidationError('Selección financiera inválida.');
      moneyInput(financial.original_amount);
      moneyInput(financial.ves_per_usd);
    } else if (financial.mode === 'existing_expense') {
      only(financial, ['mode', 'expense', 'ves_per_usd', 'idempotency_key']);
      if (!parseVehicleId(financial.expense)) throw new VehicleValidationError('Gasto inválido.');
      if (data.action === 'create' || financial.ves_per_usd !== undefined) moneyInput(financial.ves_per_usd);
    } else throw new VehicleValidationError('Seleccione una operación financiera válida.');
  }
  const operation = data as unknown as PendingOperation;
  if (data.rejection !== undefined && !matchingRejection(data.rejection, operation)) throw new VehicleValidationError('El rechazo guardado no corresponde a la operación.');
  return operation;
}
function matchingRejection(value: unknown, operation: PendingOperation): value is RejectedOutcome {
  if (!value || typeof value !== 'object') return false;
  const outcome = value as RejectedOutcome;
  return outcome.outcome === 'rejected_no_effect' && outcome.user_id === operation.user &&
    outcome.vehicle_id === operation.vehicle && outcome.event_id === operation.event &&
    outcome.action === operation.action && outcome.idempotency_key === operation.key;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
function notAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new VehicleValidationError(pendingExplanation);
}
export function createPendingStore(storage: PendingStorage, generateKey: () => string) {
  async function recover(scope: OperationScope): Promise<PendingOperation | null> {
    const stored = await storage.getItem(storageKey(scope));
    return stored === null ? null : freeze(validateOperation(JSON.parse(stored), scope));
  }
  async function locked<T>(scope: OperationScope, operation: (key: string) => Promise<T>): Promise<T> {
    const key = storageKey(scope);
    if (activeScopes.has(key)) throw new VehicleValidationError('Ya hay una operación en curso.');
    activeScopes.add(key);
    try { return await operation(key); } finally { activeScopes.delete(key); }
  }
  async function dispatch<T>(scope: OperationScope, operation: PendingOperation, send: Sender<T>, signal?: AbortSignal): Promise<T> {
    notAborted(signal);
    if (operation.rejection) throw new VehicleValidationError('La operación fue rechazada sin efecto. Confirme Corregir datos para continuar.');
    let result: T;
    try {
      result = await send(operation);
    } catch (cause) {
      const response = (cause as { response?: { status?: number; data?: { vehicle_operation?: unknown } } })?.response;
      const outcome = response?.data?.vehicle_operation;
      if (!signal?.aborted && [400, 409].includes(response?.status || 0) && matchingRejection(outcome, operation)) {
        const current = await recover(scope);
        if (current?.key === operation.key) {
          // Keep the original intent until the user explicitly acknowledges the
          // durable server rejection; a failed write never unlocks the form.
          await storage.setItem(storageKey(scope), JSON.stringify({ ...operation, rejection: outcome }));
        }
      }
      throw cause;
    }
    // A blurred form must recover the receipt even if an adapter resolves after abort.
    notAborted(signal);
    const current = await recover(scope);
    if (current?.key === operation.key) await storage.removeItem(storageKey(scope));
    return result;
  }
  return {
    recover,
    dismissRejected(scope: OperationScope, expectedKey: string): Promise<void> {
      return locked(scope, async key => {
        const pending = await recover(scope);
        if (!pending?.rejection || pending.key !== expectedKey) throw new VehicleValidationError('No hay un rechazo confirmado para corregir esta operación.');
        await storage.removeItem(key);
      });
    },
    submit<T>(scope: OperationScope, action: FinancialAction, payload: Record<string, unknown>, send: Sender<T>, signal?: AbortSignal): Promise<T> {
      // Snapshot synchronously: edits during the storage await cannot alter semantics.
      const snapshot = JSON.parse(JSON.stringify(payload));
      return locked(scope, async key => {
        notAborted(signal);
        if (await recover(scope)) throw new VehicleValidationError(pendingExplanation);
        const operationKey = generateKey();
        if (action === 'create') snapshot.financial = { ...object(snapshot.financial), idempotency_key: operationKey };
        else snapshot.idempotency_key = operationKey;
        const operation = freeze(validateOperation({ ...scope, version: 1, action, key: operationKey, payload: snapshot }, scope));
        await storage.setItem(key, JSON.stringify(operation));
        return dispatch(scope, operation, send, signal);
      });
    },
    retry<T>(scope: OperationScope, send: Sender<T>, signal?: AbortSignal): Promise<T> {
      return locked(scope, async () => {
        const operation = await recover(scope);
        if (!operation) throw new VehicleValidationError('No hay una operación pendiente para esta sesión.');
        return dispatch(scope, operation, send, signal);
      });
    },
  };
}
