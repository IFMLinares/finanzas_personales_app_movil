import { formatCurrency, getCurrencySymbol } from '@/utils/formatters';

export type TransactionType = 'EX' | 'IN' | 'TR';

export const TRANSACTION_TYPE_NAMES: Record<TransactionType, string> = {
  EX: 'Gasto',
  IN: 'Ingreso',
  TR: 'Transferencia',
};

export interface EntryReceipt {
  id: string | number | null;
  type: TransactionType;
  amount: string;
  symbol: string;
  accountId: string | number;
  accountName: string;
  categoryName?: string;
  title?: string;
  destinationName?: string;
  /** Only set when the transfer crosses currencies. */
  conversion?: { received: string; rate: string };
}

// No symbol without an account, and bolivars are always "Bs".
export const currencyLabel = (code: string | null | undefined) => {
  if (!code) return '';
  const symbol = getCurrencySymbol(code);
  return symbol === 'BS' ? 'Bs' : symbol;
};

export const formatMoneyLabel = (symbol: string, value: string | number) =>
  [symbol, formatCurrency(value)].filter(Boolean).join(' ');

// Accepts one comma or dot as the decimal separator; anything else is NaN instead of being truncated.
export const parseRate = (value: string) => {
  const text = value.trim();
  return /^(\d+([.,]\d*)?|[.,]\d+)$/.test(text) ? Number(text.replace(',', '.')) : NaN;
};

export const displayRate = (value: string | number) => String(value).replace('.', ',');

// Server validation errors arrive as arrays of strings.
export const errorText = (value: unknown) =>
  Array.isArray(value) ? value.join(' ') : value ? String(value) : '';
