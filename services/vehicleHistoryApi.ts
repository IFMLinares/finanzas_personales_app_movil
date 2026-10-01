import { Transport, vehiclePagePath } from './vehicleApi';
import { parseVehicleId, VehicleValidationError } from '../utils/vehicleProfiles';
import { EventPayload, MaintenanceTarget, TargetPayload, VehicleEvent } from '../utils/vehicleHistory';

export type HistoryKind = 'events' | 'maintenance-targets';
export interface HistoryPage<T> { count: number; next: string | null; previous: string | null; results: T[] }
export function createVehicleHistoryApi<T extends VehicleEvent | MaintenanceTarget>(transport: Transport, baseURL: string | undefined, rawParent: unknown, kind: HistoryKind) {
  const parent = parseVehicleId(rawParent);
  if (parent === null || !['events', 'maintenance-targets'].includes(kind)) throw new VehicleValidationError('El vehículo o el recurso no es válido.');
  const path = `/vehicles/${parent}/${kind}/`;
  const pagePath = (link?: string) => vehiclePagePath(baseURL, path, link);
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
    async list(next?: string, signal?: AbortSignal): Promise<HistoryPage<T>> {
      const page = await request<HistoryPage<T>>('GET', pagePath(next), signal);
      return { ...page, results: page.results.map(item => checked(item)), next: page.next ? pagePath(page.next) : null, previous: page.previous ? pagePath(page.previous) : null };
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
