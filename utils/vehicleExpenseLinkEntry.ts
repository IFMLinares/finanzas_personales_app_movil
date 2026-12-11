interface ExpenseOption {
  id: number;
  type: string;
  amount: string;
  account: number;
  category: number | null;
  date: string;
  title?: string;
  destination_account?: number | null;
  destination_amount?: string | null;
  exchange_rate?: string | null;
}

export interface ExpenseLinkLaunch {
  expense: ExpenseOption;
}

interface LinkContext {
  user: number;
  vehicle: number;
  serverOrigin: string;
  expense: ExpenseOption;
  consumed: boolean;
  createdAt: number;
}

const contexts = new Map<string, LinkContext>();
let sequence = 0;

function validId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function parsedId(value: unknown): number | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^[1-9]\d*$/.test(String(value))) return null;
  const id = Number(value);
  return validId(id) ? id : null;
}

// Normalize date to YYYY-MM-DD format in Caracas timezone
// Accepts: YYYY-MM-DD (preserved) or ISO DateTime (normalized to Caracas date)
// Rejects: malformed dates, invalid formats
function normalizeDate(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('La fecha del gasto no es válida.');
  }

  // Already YYYY-MM-DD format - validate and preserve
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      throw new Error('La fecha del gasto no es válida.');
    }
    return value;
  }

  // ISO DateTime format - normalize to Caracas date
  // Example: 2026-12-10T02:00:00Z → 2026-12-09 in Caracas (UTC-4)
  try {
    const date = new Date(value);
    if (isNaN(date.getTime())) {
      throw new Error('La fecha del gasto no es válida.');
    }

    // Format to Caracas timezone using Intl.DateTimeFormat
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });

    const parts = formatter.formatToParts(date);
    const year = parts.find(p => p.type === 'year')?.value;
    const month = parts.find(p => p.type === 'month')?.value;
    const day = parts.find(p => p.type === 'day')?.value;

    if (!year || !month || !day) {
      throw new Error('La fecha del gasto no es válida.');
    }

    return `${year}-${month}-${day}`;
  } catch {
    throw new Error('La fecha del gasto no es válida.');
  }
}

function validateExpenseFields(expense: unknown): ExpenseOption {
  if (!expense || typeof expense !== 'object') {
    throw new Error('El gasto no es válido para vincular.');
  }
  const item = expense as Record<string, unknown>;
  const id = parsedId(item.id);
  const account = parsedId(item.account);
  const category = item.category !== null ? parsedId(item.category) : null;

  if (!id || !account || !category) {
    throw new Error('El gasto no tiene identificadores válidos.');
  }
  if (item.type !== 'EX') {
    throw new Error('Solo se pueden vincular gastos reales (EX).');
  }
  if (typeof item.amount !== 'string' || !/^\d+(\.\d+)?$/.test(item.amount)) {
    throw new Error('El monto del gasto no es válido.');
  }
  const normalizedDate = normalizeDate(item.date);
  if (item.destination_account != null || item.destination_amount != null || item.exchange_rate != null) {
    throw new Error('No se pueden vincular transferencias o gastos con conversión.');
  }

  return {
    id,
    type: 'EX',
    amount: item.amount,
    account,
    category,
    date: normalizedDate,
    title: typeof item.title === 'string' ? item.title : undefined,
  };
}

export function beginExpenseLinkEntry(user: number, vehicle: number, serverOrigin: string, expense: unknown): string {
  if (!validId(user) || !validId(vehicle)) {
    throw new Error('No se puede iniciar el vínculo sin un usuario y vehículo válidos.');
  }
  if (typeof serverOrigin !== 'string' || !serverOrigin) {
    throw new Error('No se puede iniciar el vínculo sin un servidor válido.');
  }
  const validated = validateExpenseFields(expense);
  const token = `expense-link-${++sequence}`;
  contexts.set(token, { user, vehicle, serverOrigin, expense: validated, consumed: false, createdAt: Date.now() });
  return token;
}

export function validateExpenseLinkEntry(token: unknown, user: number, vehicle: number, serverOrigin: string): ExpenseLinkLaunch | null {
  if (typeof token !== 'string' || !token) return null;
  const context = contexts.get(token);
  if (!context || context.consumed || context.user !== user || context.vehicle !== vehicle || context.serverOrigin !== serverOrigin) return null;
  return { expense: context.expense };
}

export function lookupExpenseLinkEntry(token: unknown, user: number, vehicle: number, serverOrigin: string): ExpenseLinkLaunch | null {
  return validateExpenseLinkEntry(token, user, vehicle, serverOrigin);
}

export function claimExpenseLinkEntry(token: unknown, user: number, vehicle: number, serverOrigin: string): ExpenseLinkLaunch | null {
  const validated = validateExpenseLinkEntry(token, user, vehicle, serverOrigin);
  if (!validated) return null;
  const context = contexts.get(token as string)!;
  context.consumed = true;
  return validated;
}

export function consumeExpenseLinkEntry(token: unknown, user: number, vehicle: number, serverOrigin: string): ExpenseLinkLaunch | null {
  return claimExpenseLinkEntry(token, user, vehicle, serverOrigin);
}

export function clearExpenseLinkEntries(user: number): void {
  for (const [token, context] of contexts) {
    if (context.user === user) contexts.delete(token);
  }
}

// Check if pending operation matches the link intent
export function pendingMatchesLinkIntent(pending: any, linkedExpense: ExpenseOption | null): boolean {
  if (!linkedExpense) return true; // Not in link-only mode

  // In link-only mode, pending must match the link intent
  if (pending.action !== 'create') return false;

  const financial = pending.payload?.financial;
  if (!financial || financial.mode !== 'existing_expense') return false;
  if (financial.expense !== linkedExpense.id) return false;

  // Check date matches
  if (pending.payload.date !== linkedExpense.date) return false;

  return true;
}
