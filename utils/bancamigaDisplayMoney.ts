// Display-only money formatting for Bancamiga screens.
// The wire contract always keeps the exact decimal string the backend reported;
// this module only decides how that value is shown to the user.
export const BANCAMIGA_MONEY_FRACTION_DIGITS = 2;

const WIRE_DECIMAL = /^-?\d+(?:\.\d+)?$/;

// VES is shown as "Bs"; any other currency keeps its own label.
export function bancamigaCurrencyLabel(currency: unknown): string {
  if (typeof currency !== 'string') return '';
  const trimmed = currency.trim();
  if (!trimmed) return '';
  return trimmed.toUpperCase() === 'VES' ? 'Bs' : trimmed;
}

function group(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// Exact decimal string -> "1.234,56" with exactly two decimals.
// Returns null for anything that is not a plain decimal, so the caller never
// shows a value it cannot state exactly.
export function formatBancamigaAmount(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!WIRE_DECIMAL.test(text)) return null;
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const fractionDigits = fraction.slice(0, BANCAMIGA_MONEY_FRACTION_DIGITS).padEnd(BANCAMIGA_MONEY_FRACTION_DIGITS, '0');
  let hundredths = BigInt(`${whole}${fractionDigits}`);
  if (fraction.length > BANCAMIGA_MONEY_FRACTION_DIGITS && fraction[BANCAMIGA_MONEY_FRACTION_DIGITS] >= '5') {
    hundredths += 1n;
  }
  const digits = hundredths.toString().padStart(BANCAMIGA_MONEY_FRACTION_DIGITS + 1, '0');
  const wholeDigits = digits.slice(0, -BANCAMIGA_MONEY_FRACTION_DIGITS).replace(/^0+(?=\d)/, '');
  const decimalDigits = digits.slice(-BANCAMIGA_MONEY_FRACTION_DIGITS);
  const sign = negative && hundredths !== 0n ? '-' : '';
  return `${sign}${group(wholeDigits)},${decimalDigits}`;
}

export function formatBancamigaMoney(value: unknown, currency: unknown): string | null {
  const amount = formatBancamigaAmount(value);
  if (amount === null) return null;
  const label = bancamigaCurrencyLabel(currency);
  return label ? `${amount} ${label}` : amount;
}

export function formatBancamigaBalance(value: unknown, currency: unknown): string | null {
  const money = formatBancamigaMoney(value, currency);
  return money === null ? null : `Saldo: ${money}`;
}

// Exact fixed-point sum/difference (already validated by the caller) -> display money.
export function formatBancamigaExactUnits(units: bigint, scale: number, currency: unknown, plus: boolean): string {
  const rawScale = Number.isSafeInteger(scale) && scale >= 0 ? scale : BANCAMIGA_MONEY_FRACTION_DIGITS;
  const safeScale = Math.max(rawScale, BANCAMIGA_MONEY_FRACTION_DIGITS);
  const negative = units < 0n;
  const magnitude = (negative ? -units : units).toString().padStart(safeScale + 1, '0');
  const plain = `${negative ? '-' : ''}${magnitude.slice(0, -safeScale)}.${magnitude.slice(-safeScale)}`;
  const amount = formatBancamigaAmount(plain) ?? plain;
  const sign = !negative && plus && units > 0n ? '+' : '';
  const label = bancamigaCurrencyLabel(currency);
  return `${sign}${amount}${label ? ` ${label}` : ''}`;
}
