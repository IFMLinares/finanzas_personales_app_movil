import { parseOdometer, parsePurchaseDate, parseVehicleId, VehicleValidationError } from './vehicleProfiles';
import type { FinancialIntent, FinancialSnapshot } from './vehicleFinance';

export const eventLabels = {
  maintenance: 'Mantenimiento', mechanic_visit: 'Visita al taller', purchase: 'Compra', cleaning: 'Limpieza', fuel: 'Combustible',
};
export type EventCategory = keyof typeof eventLabels;
export type ExpenseLinkFilter = 'all' | 'linked' | 'unlinked';
export interface VehicleHistoryFilters {
  search?: string;
  start_date?: string;
  end_date?: string;
  event_category?: EventCategory;
  event_categories?: EventCategory[];
  expense_link?: ExpenseLinkFilter;
  account?: number;
  finance_category?: number;
  page_size?: 10 | 20 | 50;
}
export interface VehicleEvent {
  id: number;
  vehicle: number;
  category: EventCategory;
  date: string;
  odometer_km: number | null;
  description: string;
  notes: string;
  workshop: string;
  liters: string | null;
  liters_estimated?: boolean;
  full_tank: boolean | null;
  financial?: FinancialSnapshot;
}
export interface MaintenanceTarget {
  id: number;
  vehicle: number;
  name: string;
  due_date: string | null;
  odometer_km: number | null;
  status: 'due' | 'upcoming';
  due_reasons: ('date' | 'odometer')[];
}
export type EventPayload = Partial<Omit<VehicleEvent, 'id' | 'vehicle' | 'financial'>> & { financial?: FinancialIntent };
export type TargetPayload = Partial<Pick<MaintenanceTarget, 'name' | 'due_date' | 'odometer_km'>>;

export function vehicleHistoryFilters(input: VehicleHistoryFilters): VehicleHistoryFilters {
  const filters: VehicleHistoryFilters = {};
  if (input.search !== undefined) {
    if (typeof input.search !== 'string' || !input.search.trim()) throw new VehicleValidationError('Escriba un texto para buscar o elimine el filtro de búsqueda.');
    filters.search = input.search.trim();
  }
  for (const field of ['start_date', 'end_date'] as const) {
    if (input[field] !== undefined) {
      const value = calendarDate(input[field]);
      if (!value) throw new VehicleValidationError('Seleccione un rango de fechas completo.');
      filters[field] = value;
    }
  }
  if ((filters.start_date && !filters.end_date) || (!filters.start_date && filters.end_date) ||
      (filters.start_date && filters.end_date && filters.start_date > filters.end_date)) {
    throw new VehicleValidationError('Seleccione un rango de fechas completo y en orden cronológico.');
  }
  if (input.event_category !== undefined) {
    if (!Object.hasOwn(eventLabels, input.event_category)) throw new VehicleValidationError('Seleccione un tipo de registro válido.');
    filters.event_category = input.event_category;
  }
  if (input.event_categories !== undefined) {
    const categories = input.event_categories;
    if (input.event_category !== undefined || !Array.isArray(categories) || !categories.length ||
        categories.length > Object.keys(eventLabels).length || new Set(categories).size !== categories.length ||
        categories.some(category => typeof category !== 'string' || !Object.hasOwn(eventLabels, category))) {
      throw new VehicleValidationError('Seleccione tipos de registro válidos sin repetirlos.');
    }
    const ordered = (Object.keys(eventLabels) as EventCategory[]).filter(category => categories.includes(category));
    // Keep a single selection compatible with servers supporting the original filter.
    if (ordered.length === 1) filters.event_category = ordered[0];
    else filters.event_categories = ordered;
  }
  if (input.expense_link !== undefined && input.expense_link !== 'all') {
    if (!['linked', 'unlinked'].includes(input.expense_link)) throw new VehicleValidationError('Seleccione un estado de gasto válido.');
    filters.expense_link = input.expense_link;
  }
  for (const field of ['account', 'finance_category'] as const) {
    if (input[field] !== undefined) {
      const value = parseVehicleId(input[field]);
      if (value === null) throw new VehicleValidationError('Seleccione una cuenta y categoría financiera válidas.');
      filters[field] = value;
    }
  }
  if (input.page_size !== undefined) {
    if (![10, 20, 50].includes(input.page_size)) throw new VehicleValidationError('Seleccione 10, 20 o 50 registros por página.');
    filters.page_size = input.page_size;
  }
  return filters;
}

export function parseLiters(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{1,6}([.,]\d{1,3})?$/.test(value) || !/[1-9]/.test(value)) {
    throw new VehicleValidationError('Ingrese litros positivos, hasta 999999,999 y con un máximo de tres decimales.');
  }
  return value.replace(',', '.');
}

function calendarDate(value: unknown): string | null {
  try { return parsePurchaseDate(value); } catch {
    throw new VehicleValidationError('Ingrese una fecha válida con el formato AAAA-MM-DD.');
  }
}
function optionalKm(value: unknown) { return value === '' || value === null ? null : parseOdometer(value); }
function text(value: unknown, label: string, max?: number, required = false): string {
  if (typeof value !== 'string' || (required && !value.trim()) || (max !== undefined && Array.from(value.trim()).length > max)) {
    throw new VehicleValidationError(`Revise el campo ${label}${max ? ` (máximo ${max} caracteres)` : ''}.`);
  }
  return value.trim();
}

// Whitelisted metadata only. Existing financial associations are never written by this form.
export function buildEventPayload(input: Record<string, unknown>, previous?: VehicleEvent): EventPayload {
  const payload: EventPayload = {};
  const category = 'category' in input ? input.category : previous?.category;
  if (typeof category !== 'string' || !Object.hasOwn(eventLabels, category)) throw new VehicleValidationError('Seleccione un tipo de registro válido.');
  if (!previous || category !== previous.category) payload.category = category as EventCategory;
  if ('date' in input || !previous) {
    const date = calendarDate(input.date);
    if (!date) throw new VehicleValidationError('La fecha es obligatoria.');
    if (date !== previous?.date) payload.date = date;
  }
  for (const field of ['description', 'notes', 'workshop'] as const) {
    if (field in input) {
      const value = text(input[field], field === 'workshop' ? 'taller' : field === 'notes' ? 'notas' : 'descripción', field === 'workshop' ? 200 : undefined);
      if (value !== previous?.[field]) payload[field] = value;
    }
  }
  if ('odometer_km' in input) {
    const km = optionalKm(input.odometer_km);
    if (km !== previous?.odometer_km) payload.odometer_km = km;
  }
  if (category === 'fuel') {
    if ('liters' in input) {
      // Empty liters means omit from payload on create (backend estimates).
      // On edit: if previous had measured liters and user cleared, reject.
      // Estimated liters can be omitted to preserve the estimate.
      if (typeof input.liters === 'string' && input.liters !== '') {
        const liters = parseLiters(input.liters);
        if (liters !== previous?.liters) payload.liters = liters;
      } else if (input.liters === '' && previous?.liters && !previous.liters_estimated) {
        throw new VehicleValidationError('No se puede borrar los litros medidos de un registro existente. Ingrese un nuevo valor o cancele la edición.');
      }
    }
    if ('full_tank' in input) {
      const full = input.full_tank;
      if (full !== null && typeof full !== 'boolean') throw new VehicleValidationError('Seleccione lleno, parcial o sin especificar.');
      if (full !== previous?.full_tank) payload.full_tank = full;
    }
  } else if (previous?.category === 'fuel') {
    payload.liters = null;
    payload.full_tank = null;
  }
  if (!previous) payload.financial = { mode: 'no_cost' };
  return payload;
}

export function buildTargetPayload(input: Record<string, unknown>, previous?: MaintenanceTarget): TargetPayload {
  const payload: TargetPayload = {};
  if ('name' in input || !previous) {
    const name = text(input.name, 'nombre', 100, true);
    if (name !== previous?.name) payload.name = name;
  }
  if ('due_date' in input) {
    const date = calendarDate(input.due_date);
    if (date !== previous?.due_date) payload.due_date = date;
  }
  if ('odometer_km' in input) {
    const km = optionalKm(input.odometer_km);
    if (km !== previous?.odometer_km) payload.odometer_km = km;
  }
  const merged = { ...previous, ...payload };
  if (merged.due_date == null && merged.odometer_km == null) throw new VehicleValidationError('Indique una fecha o un kilometraje objetivo, o ambos.');
  return payload;
}

export function financialNote(event: VehicleEvent): string {
  if (!event.financial) return 'Sin gasto asociado';
  const labels: Record<string, string> = { linked: 'Gasto vinculado', unlinked: 'Gasto desvinculado', expense_deleted: 'Gasto eliminado en Finanzas', incompatible_expense: 'Gasto vinculado incompatible' };
  return `${labels[event.financial.status] || 'Asociación financiera registrada'}. Solo se edita el historial; el gasto no se modifica.`;
}

export function targetStatus(target: MaintenanceTarget): string {
  const reasons = target.due_reasons.map(reason => reason === 'date' ? 'fecha' : 'kilometraje');
  return target.status === 'due' ? `Vencido${reasons.length ? ` por ${reasons.join(' y ')}` : ''}` : 'Próximo';
}
