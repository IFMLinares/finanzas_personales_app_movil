import { Transport } from './vehicleApi';
import { HistoryPage } from './vehicleHistoryApi';
import { parsePurchaseDate, parseVehicleId, VehicleValidationError } from '../utils/vehicleProfiles';
import { ExpenseOption, FinanceAccount, FinanceCategory, FinanceResources, linkableExpense, moneyInput, OfficialRate, SummaryFilterDraft, summaryFilters, supportedAccount, validateOfficialRate, VehicleSummary } from '../utils/vehicleFinance';
import { VehicleEvent } from '../utils/vehicleHistory';
import { FinancialAction } from '../utils/vehiclePending';

function expensePage(baseURL: string | undefined, link?: string): string {
  const fail = () => new VehicleValidationError('El enlace de gastos no es válido. Actualice la lista.');
  if (!baseURL) throw fail();
  if (!link) return '/transactions/?type=EX';
  if (/[\\\s#]/.test(link) || link.startsWith('//')) throw fail();
  const base = new URL(baseURL.replace(/\/+$/, '') + '/');
  const collection = new URL('transactions/', base);
  const target = new URL(link.startsWith('/transactions/') ? link.slice(1) : link, link.startsWith('?') ? collection : base);
  if (!['http:', 'https:'].includes(base.protocol) || target.origin !== base.origin || target.username || target.password || target.pathname !== collection.pathname) throw fail();
  const entries = [...target.searchParams];
  if (entries.some(([key]) => !['type', 'page'].includes(key)) || target.searchParams.getAll('type').length !== 1 || target.searchParams.get('type') !== 'EX' || target.searchParams.getAll('page').length > 1) throw fail();
  const page = target.searchParams.get('page');
  if (page !== null && !parseVehicleId(page)) throw fail();
  return `/transactions/?type=EX${page ? `&page=${page}` : ''}`;
}
export function createVehicleFinanceApi(transport: Transport, baseURL: string | undefined, rawParent: unknown) {
  const parent = parseVehicleId(rawParent);
  if (!parent) throw new VehicleValidationError('El vehículo no es válido.');
  const request = async <T>(url: string, signal?: AbortSignal, data?: object): Promise<T> =>
    (await transport.request<T>({ method: data ? 'POST' : 'GET', url, data, signal,
      ...(data ? { headers: { 'X-Vehicle-Rejection-Recovery': '1' } } : {}),
    })).data;
  return {
    async resources(signal?: AbortSignal): Promise<FinanceResources> {
      const accounts = await request<FinanceAccount[]>('/finance/accounts/', signal);
      const categories = await request<FinanceCategory[]>('/finance/categories/', signal);
      return { accounts: accounts.filter(supportedAccount), categories: categories.filter(item => item.type === 'EX' && !!parseVehicleId(item.id)) };
    },
    async expenses(resources: FinanceResources, next?: string, signal?: AbortSignal): Promise<HistoryPage<ExpenseOption>> {
      const page = await request<HistoryPage<ExpenseOption>>(expensePage(baseURL, next), signal);
      return { ...page, results: page.results.filter(item => linkableExpense(item, resources)), next: page.next ? expensePage(baseURL, page.next) : null, previous: page.previous ? expensePage(baseURL, page.previous) : null };
    },
    async searchExpenses(resources: FinanceResources, filters: { search: string; date_from: string; date_to: string; page: number; page_size: 10 | 20 | 50 }, signal?: AbortSignal): Promise<HistoryPage<ExpenseOption>> {
      if (!parseVehicleId(filters.page) || ![10, 20, 50].includes(filters.page_size)) throw new VehicleValidationError('La página de gastos no es válida.');
      const start = parsePurchaseDate(filters.date_from);
      const end = parsePurchaseDate(filters.date_to);
      if ((start && !end) || (!start && end) || (start && end && start > end)) throw new VehicleValidationError('Seleccione un rango de fechas válido.');
      // Same query names used by the existing Finance history. Never follow a server URL here.
      const query = new URLSearchParams({ type: 'EX', page: String(filters.page), page_size: String(filters.page_size) });
      if (filters.search.trim()) query.set('search', filters.search.trim());
      if (start && end) { query.set('date_from', start); query.set('date_to', end); }
      const page = await request<HistoryPage<ExpenseOption>>(`/transactions/?${query}`, signal);
      return { ...page, results: [...new Map(page.results.filter(item => linkableExpense(item, resources)).map(item => [item.id, item])).values()] };
    },
    async suggestion(signal?: AbortSignal): Promise<string | null> {
      // Existing authenticated endpoint reads stored rates only; it falls back to 1 when absent.
      const data = await request<{ rates: { USD: number } }>('/finance/dashboard/summary/', signal);
      const rate = data.rates?.USD;
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 1) return null;
      try { return moneyInput(String(rate)); } catch { return null; }
    },
    async officialUsd(signal?: AbortSignal): Promise<OfficialRate> {
      const data = await request<unknown>('/finance/exchange-rates/official-usd/', signal);
      return validateOfficialRate(data);
    },
    async execute(operation: { action: FinancialAction; event: number | null; payload: object }, signal?: AbortSignal): Promise<VehicleEvent> {
      const { action, event, payload } = operation;
      if (!['create', 'link', 'unlink'].includes(action) || (action !== 'create' && !parseVehicleId(event)) || (action === 'create' && event !== null)) throw new VehicleValidationError('La acción financiera no es válida.');
      const path = `/vehicles/${parent}/events/${action === 'create' ? '' : `${event}/${action === 'link' ? 'link-expense' : 'unlink-expense'}/`}`;
      const result = await request<VehicleEvent>(path, signal, payload);
      if (result.vehicle !== parent || !parseVehicleId(result.id) || (event !== null && result.id !== event)) throw new VehicleValidationError('La respuesta no corresponde al registro. Se conserva la operación para reintentar.');
      return result;
    },
    async summary(filters: SummaryFilterDraft, signal?: AbortSignal): Promise<VehicleSummary> {
      const result = await request<VehicleSummary>(`/vehicles/${parent}/summary/${summaryFilters(filters)}`, signal);
      if (result.vehicle_id !== parent) throw new VehicleValidationError('El resumen no corresponde al vehículo.');
      return result;
    },
  };
}
