export interface VehicleExpenseResult {
  id: number;
  type: 'EX';
  amount: string;
  account: number;
  category: number;
  date: string;
  title?: string;
  destination_account?: number | null;
  destination_amount?: string | null;
  exchange_rate?: string | null;
}

interface ReturnContext {
  user: number;
  vehicle: number;
  expense?: VehicleExpenseResult;
}

const contexts = new Map<string, ReturnContext>();
let sequence = 0;

function validId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function parsedId(value: unknown): number | null {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^[1-9]\d*$/.test(String(value))) return null;
  const id = Number(value);
  return validId(id) ? id : null;
}

function normalizeExpense(value: unknown): VehicleExpenseResult | null {
  if (!value || typeof value !== 'object') return null;
  const expense = value as Record<string, unknown>;
  const id = parsedId(expense.id);
  const account = parsedId(expense.account);
  const category = parsedId(expense.category);
  const amount = typeof expense.amount === 'string' ? expense.amount : typeof expense.amount === 'number' && Number.isFinite(expense.amount) ? String(expense.amount) : null;
  if (!id || expense.type !== 'EX' || !amount || !account || !category || typeof expense.date !== 'string' ||
    (expense.title != null && typeof expense.title !== 'string')) return null;
  return {
    id,
    type: 'EX',
    amount,
    account,
    category,
    date: expense.date,
    ...(typeof expense.title === 'string' ? { title: expense.title } : {}),
    ...(expense.destination_account !== undefined ? { destination_account: expense.destination_account as number | null } : {}),
    ...(expense.destination_amount !== undefined ? { destination_amount: expense.destination_amount as string | null } : {}),
    ...(expense.exchange_rate !== undefined ? { exchange_rate: expense.exchange_rate as string | null } : {}),
  };
}

export function beginVehicleExpenseReturn(user: number, vehicle: number): string {
  if (!validId(user) || !validId(vehicle)) throw new Error('No se puede iniciar el retorno del gasto sin un usuario y vehículo válidos.');
  const token = `vehicle-expense-${++sequence}`;
  contexts.set(token, { user, vehicle });
  return token;
}

export function getVehicleExpenseReturnScope(token: string): { user: number; vehicle: number } | null {
  const context = contexts.get(token);
  return context ? { user: context.user, vehicle: context.vehicle } : null;
}

export function completeVehicleExpenseReturn(token: string, user: number, vehicle: number, expense: unknown): boolean {
  const context = contexts.get(token);
  const normalized = normalizeExpense(expense);
  if (!context || context.user !== user || context.vehicle !== vehicle || !normalized || context.expense) return false;
  context.expense = normalized;
  return true;
}

export function takeVehicleExpenseReturn(token: string, user: number, vehicle: number): VehicleExpenseResult | null {
  const context = contexts.get(token);
  if (!context || context.user !== user || context.vehicle !== vehicle || !context.expense) return null;
  contexts.delete(token);
  return context.expense;
}

export function discardVehicleExpenseReturn(token: string, user: number, vehicle: number): boolean {
  const context = contexts.get(token);
  if (!context || context.user !== user || context.vehicle !== vehicle) return false;
  contexts.delete(token);
  return true;
}

export function clearVehicleExpenseReturns(user: number): void {
  for (const [token, context] of contexts) if (context.user === user) contexts.delete(token);
}
