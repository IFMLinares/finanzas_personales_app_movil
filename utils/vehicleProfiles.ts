export interface VehicleProfile {
  id: number;
  user: number;
  brand: string;
  model: string;
  nickname: string;
  purchase_date: string | null;
  current_odometer_km: number;
}

export type ProfilePayload = Partial<Omit<VehicleProfile, 'id' | 'user'>>;

export class VehicleValidationError extends Error {}

export function parseOdometer(value: unknown): number {
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      (typeof value === 'string' && !/^\d+$/.test(value)) ||
      !Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 2147483647) {
    throw new VehicleValidationError('El kilometraje debe ser un entero entre 0 y 2147483647.');
  }
  return Number(value);
}

export function parseVehicleId(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (!/^[1-9]\d*$/.test(String(value))) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

export function parsePurchaseDate(value: unknown): string | null {
  if (value === '' || value === null) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]) return value;
  }
  throw new VehicleValidationError('La fecha de compra debe ser válida y tener el formato AAAA-MM-DD.');
}

// Only changed, explicitly supplied fields are sent on PATCH; profile edits never reset mileage.
export function buildProfilePayload(input: Record<string, unknown>, previous?: ProfilePayload): ProfilePayload {
  const payload: ProfilePayload = {};
  const labels = { brand: 'marca', model: 'modelo', nickname: 'alias' };
  for (const field of ['brand', 'model', 'nickname'] as const) {
    if (!(field in input) && (previous || field === 'nickname')) continue;
    const raw = input[field];
    if (typeof raw !== 'string' || (field !== 'nickname' && !raw.trim()) || Array.from(raw.trim()).length > 100) {
      throw new VehicleValidationError(`El campo ${labels[field]} ${field === 'nickname' ? 'admite hasta 100 caracteres' : 'es obligatorio y admite hasta 100 caracteres'}.`);
    }
    const value = raw.trim();
    if (!previous || value !== previous[field]) payload[field] = value;
  }
  if ('purchase_date' in input) {
    const value = parsePurchaseDate(input.purchase_date);
    if (!previous || value !== previous.purchase_date) payload.purchase_date = value;
  }
  if ('current_odometer_km' in input) {
    const value = parseOdometer(input.current_odometer_km);
    if (!previous || value !== previous.current_odometer_km) payload.current_odometer_km = value;
  }
  return payload;
}

export function vehicleError(error: unknown): string {
  if (error instanceof VehicleValidationError) return error.message;
  const response = (error as { response?: { status?: number; data?: Record<string, unknown> } })?.response;
  if (response?.status === 401) return 'La sesión venció. Inicie sesión nuevamente.';
  if (response?.status === 403) return 'No tiene permiso para acceder a este vehículo.';
  if (response?.status === 404) {
    const config = (error as { config?: { url?: string; method?: string } })?.config;
    const method = config?.method?.toLowerCase();
    let path = '';
    try {
      // Classify only the path; never include origins, query strings or credentials in UI copy.
      if (config?.url) path = new URL(config.url, 'https://local.invalid').pathname;
    } catch { /* Unknown request paths use the generic message below. */ }
    if (/^\/(?:api\/)?vehicles\/$/.test(path) && (method === 'get' || method === 'post')) {
      return 'El módulo de vehículos no está disponible en el servidor configurado. Revise la dirección de la API.';
    }
    if (/^\/(?:api\/)?vehicles\/[1-9]\d*\/$/.test(path) && ['get', 'patch', 'put', 'delete'].includes(method || '')) {
      return 'El vehículo no existe o ya no está disponible.';
    }
    if (/^\/(?:api\/)?vehicles\/[1-9]\d*\/(?:events|maintenance-targets|summary)\/(?:[1-9]\d*\/)?$/.test(path)) {
      return 'El recurso de vehículos solicitado no está disponible en el servidor configurado.';
    }
    return 'No se encontró el recurso solicitado. Revise la dirección de la API.';
  }
  if (response?.status === 409) return 'Conflicto: esta operación o gasto ya existe, cambió o fue eliminado. La clave original se conserva; no se generará otro pago automáticamente. Revise el historial y Finanzas antes de reintentar.';
  if (response?.status === 400) {
    if (response.data?.history) return 'No se puede eliminar un vehículo con historial o metas de mantenimiento. El perfil se conserva.';
    const fields: Record<string, string> = {
      brand: 'marca', model: 'modelo', nickname: 'alias', purchase_date: 'fecha de compra', current_odometer_km: 'kilometraje',
    };
    const labels = Object.keys(response.data || {}).map(key => fields[key]).filter(Boolean);
    return labels.length ? `Revise los campos rechazados: ${labels.join(', ')}.` : 'El servidor rechazó los datos del vehículo. Revise los valores e intente nuevamente.';
  }
  return response ? 'No se pudo completar la operación del vehículo. Intente nuevamente.' : 'No se pudo conectar. Revise su conexión e intente nuevamente.';
}

// Synchronous ownership prevents double taps before React updates; cancellation also fences late results.
export function createRequestGate() {
  let current: AbortController | null = null;
  return {
    begin() {
      if (current) return null;
      const controller = new AbortController();
      current = controller;
      return {
        signal: controller.signal,
        isCurrent: () => current === controller && !controller.signal.aborted,
        finish: () => { if (current === controller) current = null; },
      };
    },
    cancel() {
      current?.abort();
      current = null;
    },
  };
}
