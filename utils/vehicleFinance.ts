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

// Preserve every backend decimal digit, including projections larger than safe JS integers.
export function formatMoney(value: string | undefined, currency: string): string {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) return 'No disponible';
  const [whole, fraction] = value.split('.');
  return `${currency === 'VES' ? 'Bs' : currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${fraction === undefined ? '' : `,${fraction}`}`;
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
