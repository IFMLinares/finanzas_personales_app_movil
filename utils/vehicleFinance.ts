import { parsePurchaseDate, parseVehicleId, VehicleValidationError } from './vehicleProfiles';
import { EventCategory, eventLabels } from './vehicleHistory';

export type CurrencyCode = 'USD' | 'VES';
export type FinancialMode = 'no_cost' | 'new_expense' | 'existing_expense';
export interface FinanceAccount { id: number; name: string; currency_detail: { code: string } }
export interface FinanceCategory { id: number; name: string; type: string }
export interface ExpenseOption {
  id: number; type: string; amount: string; account: number; category: number | null; date: string; title?: string;
  destination_account?: number | null; destination_amount?: string | null; exchange_rate?: string | null;
}
export interface FinanceResources { accounts: FinanceAccount[]; categories: FinanceCategory[]; expenses?: ExpenseOption[] }
export interface OfficialRate {
  id: number;
  currency: 'USD';
  source: 'oficial';
  rate: string;
  provider_updated_at: string;
  publication_date: string;
  fetched_at: string;
  created: boolean;
}
export type FinancialDraft = Record<string, unknown> & { mode: FinancialMode; ves_per_usd?: string; original_amount?: string; original_currency?: string };
export type FinancialIntent = { mode: 'no_cost' } | {
  mode: 'new_expense'; account: number; category: number; original_amount: string; original_currency: CurrencyCode; ves_per_usd: string; idempotency_key?: string;
} | { mode: 'existing_expense'; expense: number; ves_per_usd?: string; idempotency_key?: string };
export interface FinancialSnapshot {
  original_expense_id?: number | null;
  status: string; transaction_id: number | null; mode?: FinancialMode;
  original_amount?: string; original_currency?: string; ves_per_usd?: string;
  historical_usd?: string; historical_ves?: string; account_amount?: string; account_currency?: string;
  snapshot_basis?: 'at_link'; rate_source?: string;
  live_expense?: { id: number; amount: string; currency: string; date: string; status: string;
    projected_usd_at_snapshot_rate?: string; projected_ves_at_snapshot_rate?: string } | null;
}

export function moneyInput(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{1,13}([.,]\d{1,6})?$/.test(value) || !/[1-9]/.test(value)) {
    throw new VehicleValidationError('Ingrese un valor positivo, hasta 13 enteros y 6 decimales; sin redondeo automático.');
  }
  return value.replace(',', '.');
}

export function validateOfficialRate(value: unknown): OfficialRate {
  if (!value || typeof value !== 'object') {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  const data = value as Record<string, unknown>;
  if (data.currency !== 'USD' || data.source !== 'oficial') {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  if (typeof data.id !== 'number' || !Number.isInteger(data.id) || data.id <= 0) {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  if (
    typeof data.rate !== 'string' ||
    !/^(?!0+\.0+$)\d{1,13}\.\d{6}$/.test(data.rate)
  ) {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  if (
    typeof data.publication_date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(data.publication_date)
  ) {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  let calendarDate: string | null;
  try { calendarDate = parsePurchaseDate(data.publication_date); } catch { calendarDate = null; }
  if (!calendarDate) {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  const awareIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
  if (typeof data.provider_updated_at !== 'string' || !awareIso.test(data.provider_updated_at)) {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  if (typeof data.fetched_at !== 'string' || !awareIso.test(data.fetched_at)) {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  const providerUpdatedAt = Date.parse(data.provider_updated_at);
  const fetchedAt = Date.parse(data.fetched_at);
  if (Number.isNaN(providerUpdatedAt) || Number.isNaN(fetchedAt)) {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  const providerDate = new Date(data.provider_updated_at).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
  if (providerDate !== data.publication_date) {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  if (typeof data.created !== 'boolean') {
    throw new VehicleValidationError('La cotización oficial no tiene el formato esperado.');
  }
  return data as unknown as OfficialRate;
}

// Preserve every backend decimal digit, including projections larger than safe JS integers.
export function formatMoney(value: string | undefined, currency: string): string {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) return 'No disponible';
  const [whole, fraction] = value.split('.');
  return `${currency === 'VES' ? 'Bs' : currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${fraction === undefined ? '' : `,${fraction}`}`;
}
// Monetary presentation only; keep exact rates, snapshots and submitted values unchanged.
export function formatMoneyAmount(value: string | undefined, currency: string): string {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) return 'No disponible';
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const digits = fraction.padEnd(3, '0');
  const cents = BigInt(whole) * 100n + BigInt(digits.slice(0, 2)) + (digits[2] >= '5' ? 1n : 0n);
  return formatMoney(`${negative ? '-' : ''}${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`, currency);
}
// Liters display: exactly 2 decimals with comma separator, no silent rounding of backend precision.
export function formatLiters(value: string | null | undefined): string {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) return 'Sin registrar';
  const [whole, fraction = ''] = value.split('.');
  const digits = fraction.padEnd(3, '0');
  const cents = BigInt(whole) * 100n + BigInt(digits.slice(0, 2)) + (digits[2] >= '5' ? 1n : 0n);
  const resultWhole = cents / 100n;
  const resultFraction = String(cents % 100n).padStart(2, '0');
  return `${resultWhole},${resultFraction}`;
}
export function supportedAccount(account: FinanceAccount): boolean {
  return !!parseVehicleId(account.id) && ['USD', 'VES'].includes(account.currency_detail?.code);
}
export function linkableExpense(item: ExpenseOption, resources: FinanceResources): boolean {
  return !!parseVehicleId(item.id) && item.type === 'EX' && typeof item.amount === 'string' &&
    /^\d{1,15}(\.\d{1,4})?$/.test(item.amount) && /[1-9]/.test(item.amount) &&
    resources.accounts.some(account => account.id === item.account && supportedAccount(account)) &&
    resources.categories.some(category => category.id === item.category && category.type === 'EX') &&
    item.destination_account == null && item.destination_amount == null && item.exchange_rate == null;
}
export function buildFinancial(input: Record<string, unknown>, resources: FinanceResources): FinancialIntent {
  if (input.mode === 'no_cost') {
    if (Object.keys(input).some(key => key !== 'mode')) throw new VehicleValidationError('Sin gasto no admite instrucciones de pago.');
    return { mode: 'no_cost' };
  }
  const ves_per_usd = moneyInput(input.ves_per_usd);
  if (input.mode === 'existing_expense') {
    const expense = resources.expenses?.find(item => item.id === input.expense && linkableExpense(item, resources));
    if (!expense) throw new VehicleValidationError('Seleccione un gasto válido de sus cuentas y categorías.');
    return { mode: 'existing_expense', expense: expense.id, ves_per_usd };
  }
  const account = resources.accounts.find(item => item.id === input.account && supportedAccount(item));
  const category = resources.categories.find(item => item.id === input.category && item.type === 'EX');
  if (input.mode !== 'new_expense' || !account || !category || !['USD', 'VES'].includes(String(input.original_currency))) {
    throw new VehicleValidationError('Seleccione una cuenta USD/Bs, una categoría de gasto y una moneda original válidas.');
  }
  return { mode: 'new_expense', account: account.id, category: category.id,
    original_amount: moneyInput(input.original_amount), original_currency: input.original_currency as CurrencyCode, ves_per_usd };
}

export interface SummaryFilterDraft { period: 'all' | 'month' | 'custom'; month?: string; start?: string; end?: string; event_category?: EventCategory | ''; finance_category?: number | null }
export interface SummaryTotals { raw_totals: { currency: string; amount: string; expense_count: number }[]; projected_totals: { basis: 'projected_at_snapshot_rate'; usd: string; ves: string } }
export interface VehicleSummary extends SummaryTotals {
  vehicle_id: number; status: 'complete' | 'incomplete'; linked_expense_count: number; included_expense_count: number; excluded_expense_count: number;
  period: { start_date: string | null; end_date: string | null; basis: string; timezone: string };
  by_event_category: (SummaryTotals & { category: EventCategory; label: string; expense_count: number })[];
  by_finance_category: (SummaryTotals & { category_id: number; label: string; expense_count: number })[];
}
export function summaryFilters(input: SummaryFilterDraft): string {
  const query = new URLSearchParams();
  let start = '', end = '';
  if (input.period === 'month') {
    if (!/^\d{4}-\d{2}$/.test(input.month || '')) throw new VehicleValidationError('Ingrese un mes válido: AAAA-MM.');
    start = `${input.month}-01`;
    parsePurchaseDate(start);
    // Calendar arithmetic, not Date/UTC serialization.
    const [year, month] = input.month!.split('-').map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    end = `${input.month}-${days}`;
  } else if (input.period === 'custom') {
    start = parsePurchaseDate(input.start || '') || '';
    end = parsePurchaseDate(input.end || '') || '';
    if (!start || !end || start > end) throw new VehicleValidationError('Indique inicio y fin válidos, en orden cronológico.');
  } else if (input.period !== 'all') throw new VehicleValidationError('Seleccione un período válido.');
  if (start) query.set('start_date', start);
  if (end) query.set('end_date', end);
  if (input.event_category) {
    if (!Object.hasOwn(eventLabels, input.event_category)) throw new VehicleValidationError('Tipo de registro inválido.');
    query.set('event_category', input.event_category);
  }
  if (input.finance_category != null) {
    if (!parseVehicleId(input.finance_category)) throw new VehicleValidationError('Categoría financiera inválida.');
    query.set('finance_category', String(input.finance_category));
  }
  return query.size ? `?${query}` : '';
}
export function summaryMessage(summary: Pick<VehicleSummary, 'status' | 'included_expense_count' | 'excluded_expense_count'>): string {
  if (summary.status === 'incomplete') return `Totales y desgloses parciales: ${summary.excluded_expense_count} gastos excluidos por datos incompatibles. Un subtotal cero no significa ausencia de gastos.`;
  return summary.included_expense_count === 0 ? 'No hay gastos vinculados para estos filtros.' : 'Importes actuales de Finanzas con tasa registrada; no son cotizaciones actuales ni los montos originales.';
}
