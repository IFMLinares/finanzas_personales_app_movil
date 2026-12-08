/**
 * S25 presentation helper for Binance movements (preview, pending, comparison, confirmation).
 *
 * Every user-facing monetary amount shows exactly two decimals: USD keeps a decimal dot
 * (`14.06 USD`) and VES groups with dots, uses a decimal comma and displays `Bs`
 * (`15.000,00 Bs`).
 *
 * This module only *renders* money. The exact provider/ledger strings keep flowing untouched
 * through transport, comparison and provider accounting, so the amount is normalized with
 * string arithmetic instead of `parseFloat`: a large exact decimal never loses precision and
 * a malformed value returns `null` (never a silent zero).
 */

export type BinanceMoneyInput = string | null | undefined;
export type BinanceMoneyCurrency = string | null | undefined;

const DECIMAL_STRING = /^([+-])?(\d+)(?:\.(\d+))?$/;

const BOLIVAR_CODES = new Set(['VES', 'BS', 'BS.', 'BS.S', 'VES.', 'BOLIVARES', 'BOLÍVARES']);

/** True when the account/currency code is a bolívar, which displays as `Bs`. */
export function isBolivarCurrency(currency: BinanceMoneyCurrency): boolean {
  return typeof currency === 'string' && BOLIVAR_CODES.has(currency.trim().toUpperCase());
}

function incrementDigits(digits: string): { digits: string; carry: boolean } {
  const next = digits.split('');
  for (let index = next.length - 1; index >= 0; index -= 1) {
    if (next[index] === '9') {
      next[index] = '0';
      continue;
    }
    next[index] = String(Number(next[index]) + 1);
    return { digits: next.join(''), carry: false };
  }
  return { digits: next.join(''), carry: true };
}

// Half-up rounding on the exact decimal string; no binary float conversion.
function roundFraction(fraction: string): { fraction: string; carry: boolean } {
  const head = fraction.slice(0, 2).padEnd(2, '0');
  const rest = fraction.slice(2);
  if (rest === '' || rest[0] < '5') return { fraction: head, carry: false };
  const incremented = incrementDigits(head);
  return { fraction: incremented.digits, carry: incremented.carry };
}

function groupThousands(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Formats an exact decimal string for display: `14.06 USD`, `15.000,00 Bs`, `9.75 USDT`.
 * Returns `null` for anything that is not a plain decimal string, so the caller can render an
 * explicit "no disponible" instead of an invented zero.
 */
export function formatBinanceMoney(value: BinanceMoneyInput, currency: BinanceMoneyCurrency): string | null {
  if (typeof value !== 'string') return null;
  const match = DECIMAL_STRING.exec(value);
  if (!match) return null;
  let integer = match[2].replace(/^0+(?=\d)/, '');
  const { fraction, carry } = roundFraction(match[3] ?? '');
  if (carry) {
    const carried = incrementDigits(integer);
    integer = carried.carry ? `1${carried.digits}` : carried.digits;
  }
  const bolivar = isBolivarCurrency(currency);
  const label = bolivar ? 'Bs' : typeof currency === 'string' ? currency.trim() : '';
  const grouped = bolivar ? groupThousands(integer) : integer;
  const negative = match[1] === '-' && (integer !== '0' || fraction !== '00');
  return `${negative ? '-' : ''}${grouped}${bolivar ? ',' : '.'}${fraction}${label === '' ? '' : ` ${label}`}`;
}

/** Same as {@link formatBinanceMoney}, with an explicit fallback for unusable values. */
export function formatBinanceMoneyOr(value: BinanceMoneyInput, currency: BinanceMoneyCurrency, fallback: string): string {
  return formatBinanceMoney(value, currency) ?? fallback;
}
