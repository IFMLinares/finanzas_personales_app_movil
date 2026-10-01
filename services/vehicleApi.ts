import { parseVehicleId, ProfilePayload, VehicleProfile, VehicleValidationError } from '../utils/vehicleProfiles';

export interface VehiclePage {
  count: number;
  next: string | null;
  previous: string | null;
  results: VehicleProfile[];
}

export interface Transport {
  request<T>(config: { method: string; url: string; data?: object; signal?: AbortSignal; headers?: Record<string, string> }): Promise<{ data: T }>;
}

export function vehiclePagePath(baseURL: string | undefined, path: string, link = path): string {
  const invalid = () => new VehicleValidationError('El enlace de paginación no es válido. Actualice la lista.');
  if (!baseURL || /[\\\s#]/.test(link) || link.startsWith('//')) throw invalid();
  const base = new URL(baseURL.replace(/\/+$/, '') + '/');
  const collection = new URL(path.slice(1), base);
  const target = new URL(link.startsWith(path) ? link.slice(1) : link, link.startsWith('?') ? collection : base);
  if (!['https:', 'http:'].includes(base.protocol) || target.origin !== base.origin ||
      target.username || target.password || target.hash || target.pathname !== collection.pathname) throw invalid();
  const entries = Array.from(target.searchParams.entries());
  if (entries.length && (entries.length !== 1 || entries[0][0] !== 'page' || !parseVehicleId(entries[0][1]))) throw invalid();
  return path + target.search;
}

export function createVehicleApi(transport: Transport, baseURL?: string) {
  const pagePath = (link?: string) => vehiclePagePath(baseURL, '/vehicles/', link);

  function detailPath(raw: unknown) {
    const id = parseVehicleId(raw);
    if (id === null) throw new VehicleValidationError('El identificador del vehículo no es válido.');
    return `/vehicles/${id}/`;
  }

  const request = async <T>(method: string, url: string, signal?: AbortSignal, data?: ProfilePayload): Promise<T> =>
    (await transport.request<T>({ method, url, data, signal })).data;

  return {
    async list(next?: string, signal?: AbortSignal): Promise<VehiclePage> {
      const page = await request<VehiclePage>('GET', pagePath(next), signal);
      return { ...page, next: page.next ? pagePath(page.next) : null, previous: page.previous ? pagePath(page.previous) : null };
    },
    async get(id: unknown, signal?: AbortSignal): Promise<VehicleProfile> {
      const profile = await request<VehicleProfile>('GET', detailPath(id), signal);
      if (profile.id !== parseVehicleId(id)) throw new VehicleValidationError('La respuesta no corresponde al vehículo solicitado.');
      return profile;
    },
    async create(data: ProfilePayload, signal?: AbortSignal): Promise<VehicleProfile> {
      return request('POST', '/vehicles/', signal, data);
    },
    async update(id: unknown, data: ProfilePayload, signal?: AbortSignal): Promise<VehicleProfile> {
      return request('PATCH', detailPath(id), signal, data);
    },
    async remove(id: unknown, signal?: AbortSignal): Promise<void> {
      await request('DELETE', detailPath(id), signal);
    },
  };
}
