/**
 * S3/S4 presentation contract for the dedicated Binance bank-reconciliation route.
 *
 * A Bancamiga-imported income that is the deposit side of a verified P2P SELL can be
 * converted into the one normalized transfer. Bancamiga already credited the fiat, so the
 * bank balance never changes; the existing income row keeps its id and stops being an
 * income. Everything here is read-only: it validates the backend plan, builds the exact
 * explicit conversion intent and never selects or posts on its own.
 */

export const BANK_RECONCILIATION_BANK_DELTA = '0.0000';
export const BANK_RECONCILIATION_MAX_CANDIDATES = 10;

const FINGERPRINT = /^[0-9a-f]{64}$/;
const DECIMAL = /^\d+(?:\.\d+)?$/;
const CURRENCY = /^[A-Z0-9]{2,12}$/;

export type BankReconciliationConflictReason =
  | 'possible_bank_import_income'
  | 'ambiguous_bank_import_incomes';

export interface BinanceBankImportConflict {
  candidateCount: number;
  more: boolean;
  reason: BankReconciliationConflictReason;
}

// The preview hint is additive and optional. Anything outside its exact documented shape is
// ignored, so a malformed hint never blocks ordinary posting by accident.
export function binanceBankImportConflict(event: { bank_import_conflict?: unknown } | null | undefined):
BinanceBankImportConflict | null {
  const value = event?.bank_import_conflict;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!Object.hasOwn(row, 'candidate_count') || !Object.hasOwn(row, 'more') || !Object.hasOwn(row, 'reason')) return null;
  if (typeof row.candidate_count !== 'number' || !Number.isSafeInteger(row.candidate_count) ||
      row.candidate_count < 1 || row.candidate_count > 5000 || typeof row.more !== 'boolean') return null;
  const ambiguous = row.reason === 'ambiguous_bank_import_incomes';
  if (!ambiguous && row.reason !== 'possible_bank_import_income') return null;
  // The backend prefers the ambiguous label whenever the candidate list is not conclusive.
  if ((row.candidate_count > 1 || row.more) !== ambiguous) return null;
  return { candidateCount: row.candidate_count, more: row.more, reason: row.reason as BankReconciliationConflictReason };
}

export type BankReconciliationReason =
  | 'connection_not_verified'
  | 'missing_settings'
  | 'missing_default_destination'
  | 'already_converted'
  | 'event_not_eligible'
  | 'no_candidates'
  | 'ambiguous_candidates';

const REASONS = new Set<string>([
  'connection_not_verified', 'missing_settings', 'missing_default_destination',
  'already_converted', 'event_not_eligible', 'no_candidates', 'ambiguous_candidates',
]);

export interface BankReconciliationAccount {
  id: number;
  name: string;
  currency: string;
}

export interface BankReconciliationTransfer {
  sourceAccount: BankReconciliationAccount;
  destinationAccount: BankReconciliationAccount;
  sourceAmount: string;
  destinationAmount: string;
  exchangeRate: string;
  occurredAt: string;
}

export interface BankReconciliationCandidate {
  transactionId: number;
  statementSha256: string;
  line: number;
  fingerprint: string;
  occurredAt: string;
  amount: string;
  currency: string;
  accountId: number;
}

export interface BankReconciliationPlan {
  eventId: string;
  fingerprint: string;
  eligible: boolean;
  reason: BankReconciliationReason | null;
  transfer: BankReconciliationTransfer | null;
  bankDelta: string | null;
  candidates: BankReconciliationCandidate[];
  truncated: boolean;
}

export interface BankReconciliationExpectation {
  eventId: string;
  fingerprint: string;
}

const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const fingerprint = (value: unknown): value is string => typeof value === 'string' && FINGERPRINT.test(value);

const decimal = (value: unknown): value is string =>
  typeof value === 'string' && DECIMAL.test(value) && /[1-9]/.test(value);

const currency = (value: unknown): value is string => typeof value === 'string' && CURRENCY.test(value);

const currencyCode = (value: unknown): value is string =>
  typeof value === 'string' && CURRENCY.test(value) && /[A-Z]/.test(value);

const instant = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && Number.isFinite(Date.parse(value));

const account = (value: unknown): value is BankReconciliationAccount => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return positiveInteger(row.id) && typeof row.name === 'string' && row.name.trim() !== '' &&
    typeof row.currency === 'string' && currencyCode(row.currency);
};

const transfer = (value: unknown): value is BankReconciliationTransfer => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return account(row.source_account) && account(row.destination_account) &&
    decimal(row.source_amount) && decimal(row.destination_amount) &&
    decimal(row.exchange_rate) && instant(row.occurred_at);
};

const candidate = (value: unknown): value is BankReconciliationCandidate => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return positiveInteger(row.transaction_id) && fingerprint(row.statement_sha256) &&
    positiveInteger(row.line) && fingerprint(row.fingerprint) && instant(row.occurred_at) &&
    decimal(row.amount) && currencyCode(row.currency) && positiveInteger(row.account_id);
};

function parsedAccount(raw: Record<string, unknown>): BankReconciliationAccount {
  return { id: raw.id as number, name: raw.name as string, currency: raw.currency as string };
}

function parsedTransfer(raw: Record<string, unknown>): BankReconciliationTransfer {
  return {
    sourceAccount: parsedAccount(raw.source_account as Record<string, unknown>),
    destinationAccount: parsedAccount(raw.destination_account as Record<string, unknown>),
    sourceAmount: raw.source_amount as string,
    destinationAmount: raw.destination_amount as string,
    exchangeRate: raw.exchange_rate as string,
    occurredAt: raw.occurred_at as string,
  };
}

function parsedCandidate(raw: Record<string, unknown>): BankReconciliationCandidate {
  return {
    transactionId: raw.transaction_id as number,
    statementSha256: raw.statement_sha256 as string,
    line: raw.line as number,
    fingerprint: raw.fingerprint as string,
    occurredAt: raw.occurred_at as string,
    amount: raw.amount as string,
    currency: raw.currency as string,
    accountId: raw.account_id as number,
  };
}

// The plan binds the exact previewed event: a different event id or preview fingerprint is a
// stale snapshot, not a usable plan. Unknown fields are ignored, never guessed.
export function parseBankReconciliationPlan(payload: unknown,
  expected: BankReconciliationExpectation): BankReconciliationPlan | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const raw = payload as Record<string, unknown>;
  if (raw.event_id !== expected.eventId || !fingerprint(expected.fingerprint) ||
      raw.fingerprint !== expected.fingerprint || typeof raw.eligible !== 'boolean' ||
      typeof raw.truncated !== 'boolean' || raw.truncated !== false && raw.reason !== 'ambiguous_candidates') {
    return null;
  }
  const reason = raw.reason;
  if (reason !== null && (typeof reason !== 'string' || !REASONS.has(reason))) return null;
  if (!Array.isArray(raw.candidates) || raw.candidates.length > BANK_RECONCILIATION_MAX_CANDIDATES ||
      !raw.candidates.every(candidate)) return null;
  const candidates = (raw.candidates as unknown as Record<string, unknown>[]).map(parsedCandidate);
  if (new Set(candidates.map(row => row.transactionId)).size !== candidates.length ||
      new Set(candidates.map(row => `${row.statementSha256}:${row.line}`)).size !== candidates.length) {
    return null;
  }
  const bankDelta = raw.bank_delta;
  if (bankDelta !== null && bankDelta !== BANK_RECONCILIATION_BANK_DELTA) return null;
  let facts: BankReconciliationTransfer | null = null;
  if (raw.transfer !== null && raw.transfer !== undefined) {
    if (!transfer(raw.transfer)) return null;
    facts = parsedTransfer(raw.transfer as unknown as Record<string, unknown>);
  }
  if (raw.eligible) {
    // A convertible plan always has one unambiguous candidate, the verified transfer facts
    // and the zero bank delta. Anything else is a contradiction, never a weaker plan.
    if (reason !== null || raw.truncated !== false || candidates.length !== 1 || !facts ||
        bankDelta !== BANK_RECONCILIATION_BANK_DELTA) return null;
  } else if (reason === null || reason === 'no_candidates' && candidates.length !== 0 ||
    reason === 'ambiguous_candidates' && candidates.length < 1 ||
    (reason !== 'no_candidates' && reason !== 'ambiguous_candidates' && candidates.length !== 0)) {
    return null;
  }
  return {
    eventId: raw.event_id as string,
    fingerprint: raw.fingerprint as string,
    eligible: raw.eligible,
    reason: reason as BankReconciliationReason | null,
    transfer: facts,
    bankDelta: bankDelta as string | null,
    candidates,
    truncated: raw.truncated,
  };
}

export function bankReconciliationReasonMessage(reason: BankReconciliationReason | null): string {
  switch (reason) {
    case 'connection_not_verified': return 'La conexión de Binance ya no está verificada.';
    case 'missing_settings': return 'Falta la configuración de importación de Binance.';
    case 'missing_default_destination': return 'Falta la cuenta destino predeterminada de Binance.';
    case 'already_converted': return 'Esta venta P2P ya fue convertida o asociada.';
    case 'event_not_eligible': return 'El movimiento ya no cumple las condiciones para convertirse.';
    case 'no_candidates': return 'No hay un ingreso de Bancamiga compatible para reemplazar.';
    case 'ambiguous_candidates': return 'Hay varias coincidencias bancarias. Resuélvelas en Bancamiga antes de convertir.';
    default: return '';
  }
}

const sameCandidate = (left: BankReconciliationCandidate, right: BankReconciliationCandidate) =>
  left.transactionId === right.transactionId && left.statementSha256 === right.statementSha256 &&
  left.line === right.line && left.fingerprint === right.fingerprint;

// The plan only describes its own previewed event snapshot.
export function bankReconciliationStillCurrent(plan: BankReconciliationPlan,
  event: { id: string; fingerprint: string }): boolean {
  return plan.eventId === event.id && plan.fingerprint === event.fingerprint;
}

export interface BankReconciliationSummary {
  transactionId: number;
  source: BankReconciliationAccount;
  destination: BankReconciliationAccount;
  sourceAmount: string;
  destinationAmount: string;
  exchangeRate: string;
  bankDelta: string;
  replacesIncome: true;
}

// Before any POST, confirm the exact replacement: the selected candidate is one of the
// plan's exact rows, it is the verified destination fiat amount, the source debit exists and
// the bank balance does not change.
export function bankReconciliationSummary(plan: BankReconciliationPlan,
  candidate: BankReconciliationCandidate | null): BankReconciliationSummary | null {
  if (!candidate || !plan.eligible || plan.truncated || plan.reason !== null ||
      plan.bankDelta !== BANK_RECONCILIATION_BANK_DELTA || !plan.transfer ||
      plan.candidates.length !== 1 || !sameCandidate(plan.candidates[0], candidate)) return null;
  const { sourceAccount, destinationAccount, sourceAmount, destinationAmount, exchangeRate } = plan.transfer;
  if (candidate.accountId !== destinationAccount.id || candidate.currency !== destinationAccount.currency ||
      candidate.amount !== destinationAmount) return null;
  return {
    transactionId: candidate.transactionId,
    source: sourceAccount,
    destination: destinationAccount,
    sourceAmount,
    destinationAmount,
    exchangeRate,
    bankDelta: BANK_RECONCILIATION_BANK_DELTA,
    replacesIncome: true,
  };
}

export interface BankReconciliationIntent {
  fingerprint: string;
  candidate: {
    statement_sha256: string;
    line: number;
    transaction_id: number;
    transaction_fingerprint: string;
  };
}

// Only the exact documented POST fields. The event fingerprint and the candidate's own
// fingerprint are never recomputed or inferred locally.
export function bankReconciliationIntent(plan: BankReconciliationPlan,
  candidate: BankReconciliationCandidate | null): BankReconciliationIntent | null {
  const summary = bankReconciliationSummary(plan, candidate);
  if (!summary || !candidate) return null;
  return {
    fingerprint: plan.fingerprint,
    candidate: {
      statement_sha256: candidate.statementSha256,
      line: candidate.line,
      transaction_id: candidate.transactionId,
      transaction_fingerprint: candidate.fingerprint,
    },
  };
}
