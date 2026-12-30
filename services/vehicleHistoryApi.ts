import { Transport, vehiclePagePath } from './vehicleApi';
import { parseVehicleId, VehicleValidationError } from '../utils/vehicleProfiles';
import { EventPayload, MaintenanceTarget, TargetPayload, VehicleEvent, VehicleHistoryFilters, vehicleHistoryFilters } from '../utils/vehicleHistory';

export interface FuelPriceConfig {
  id: number;
  price_usd_per_liter: string;
  created_at: string;
  updated_at: string;
}

export function createFuelPriceApi(transport: Transport) {
  const path = '/vehicles/fuel-price-config/';
  const request = async <R>(method: string, url: string, signal?: AbortSignal, data?: object): Promise<R> =>
    (await transport.request<R>({ method, url, data, signal })).data;

  return {
    async get(signal?: AbortSignal): Promise<FuelPriceConfig | null> {
      try {
        return await request<FuelPriceConfig>('GET', path, signal);
      } catch (error) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        if (status === 404) return null;
        throw error;
      }
    },
    async upsert(price_usd_per_liter: string, signal?: AbortSignal): Promise<FuelPriceConfig> {
      return request<FuelPriceConfig>('PUT', path, signal, { price_usd_per_liter });
    },
  };
}

export type HistoryKind = 'events' | 'maintenance-targets';
export interface HistoryPage<T> { count: number; next: string | null; previous: string | null; results: T[] }
export interface HistoryListRequest { filters: VehicleHistoryFilters; link?: string }
export function createVehicleHistoryApi<T extends VehicleEvent | MaintenanceTarget>(transport: Transport, baseURL: string | undefined, rawParent: unknown, kind: HistoryKind) {
  const parent = parseVehicleId(rawParent);
  if (parent === null || !['events', 'maintenance-targets'].includes(kind)) throw new VehicleValidationError('El vehículo o el recurso no es válido.');
  const path = `/vehicles/${parent}/${kind}/`;
  const filteredPath = (request: HistoryListRequest) => {
    if (kind !== 'events') throw new VehicleValidationError('Los filtros solo corresponden al historial del vehículo.');
    const filters = vehicleHistoryFilters(request.filters);
    const expected = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) expected.set(key, String(value));
    if (!request.link) return path + (expected.size ? `?${expected}` : '');
    if (!baseURL || /[\\\s#]/.test(request.link) || request.link.startsWith('//')) throw new VehicleValidationError('El enlace de paginación no es válido. Actualice la lista.');
    const base = new URL(baseURL.replace(/\/+$/, '') + '/');
    const collection = new URL(path.slice(1), base);
    const target = new URL(request.link.startsWith(path) ? request.link.slice(1) : request.link, request.link.startsWith('?') ? collection : base);
    if (!['https:', 'http:'].includes(base.protocol) || target.origin !== base.origin || target.username || target.password || target.hash || target.pathname !== collection.pathname) {
      throw new VehicleValidationError('El enlace de paginación no es válido. Actualice la lista.');
    }
    const keys = Array.from(new Set(target.searchParams.keys()));
    if (Array.from(target.searchParams.entries()).length !== keys.length || keys.some(key => key !== 'page' && !expected.has(key)) ||
        Array.from(expected).some(([key, value]) => target.searchParams.get(key) !== value) ||
        keys.some(key => key !== 'page' && target.searchParams.get(key) !== expected.get(key)) ||
        (target.searchParams.has('page') && !parseVehicleId(target.searchParams.get('page')))) {
      throw new VehicleValidationError('El enlace de paginación no es válido. Actualice la lista.');
    }
    return path + target.search;
  };
  const pagePath = (request?: string | HistoryListRequest) => typeof request === 'object' && request !== null ? filteredPath(request) : vehiclePagePath(baseURL, path, request);
  const detailPath = (raw: unknown) => {
    const id = parseVehicleId(raw);
    if (id === null) throw new VehicleValidationError('El identificador del registro no es válido.');
    return `${path}${id}/`;
  };
  const request = async <R>(method: string, url: string, signal?: AbortSignal, data?: object): Promise<R> =>
    (await transport.request<R>({ method, url, data, signal })).data;
  function checked(item: T, id?: unknown): T {
    if (item.vehicle !== parent || !parseVehicleId(item.id) || (id !== undefined && item.id !== parseVehicleId(id))) {
      throw new VehicleValidationError('La respuesta no corresponde al registro solicitado.');
    }
    return item;
  }
  return {
    async list(next?: string | HistoryListRequest, signal?: AbortSignal): Promise<HistoryPage<T>> {
      const page = await request<HistoryPage<T>>('GET', pagePath(next), signal);
      const filters = typeof next === 'object' && next !== null ? next.filters : null;
      const guard = (link: string) => pagePath(filters ? { filters, link } : link);
      return { ...page, results: page.results.map(item => checked(item)), next: page.next ? guard(page.next) : null, previous: page.previous ? guard(page.previous) : null };
    },
    async get(id: unknown, signal?: AbortSignal) { return checked(await request<T>('GET', detailPath(id), signal), id); },
    async create(data: EventPayload | TargetPayload, signal?: AbortSignal) { return checked(await request<T>('POST', path, signal, data)); },
    async update(id: unknown, data: EventPayload | TargetPayload, signal?: AbortSignal) {
      if ('financial' in data) throw new VehicleValidationError('Las ediciones del historial no admiten instrucciones financieras.');
      return checked(await request<T>('PATCH', detailPath(id), signal, data), id);
    },
    async remove(id: unknown, signal?: AbortSignal): Promise<void> { await request('DELETE', detailPath(id), signal); },
  };
}
