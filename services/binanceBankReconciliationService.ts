import { binanceService,
  type BinanceHttpPermission, type BinancePreviewEvent } from '@/services/binanceService';
import { isConfirmationId, isPreviewFingerprint,
  type BinanceConfirmationScope } from '@/services/binancePendingConfirmation';
import {
  BANK_RECONCILIATION_BANK_DELTA,
  bankReconciliationIntent,
  bankReconciliationStillCurrent,
  parseBankReconciliationPlan,
  type BankReconciliationAccount,
  type BankReconciliationCandidate,
  type BankReconciliationPlan,
} from '@/utils/binanceBankReconciliation';

type Purpose = 'movement_preview' | 'history_preview';

export type BankReconciliationLoad =
  | { status: 'ready'; plan: BankReconciliationPlan }
  | { status: 'unavailable' }
  | { status: 'malformed' };

export type BankConversionResult = 'converted' | 'stale' | 'unverified';

const settled = (event: BinancePreviewEvent) => event.status === 'consumed' ||
  event.existing_record_status === 'linked' || event.existing_record_status === 'imported';

// The plan is read-only: no event, receipt, transaction or balance is touched. It is accepted
// only for the exact previewed event snapshot, so a changed account/server/session or a stale
// preview never yields a usable plan.
export async function loadBankReconciliation(scope: BinanceConfirmationScope, event: BinancePreviewEvent,
  permission: BinanceHttpPermission | null, signal: AbortSignal, purpose: Purpose = 'movement_preview'):
Promise<BankReconciliationLoad> {
  if (!isConfirmationId(event.id) || !isPreviewFingerprint(event.fingerprint) || settled(event)) {
    return { status: 'unavailable' };
  }
  const { status, payload } = await binanceService.getBankReconciliation(scope, event.id, permission, signal, purpose);
  if (status !== 200) return { status: 'unavailable' };
  const plan = parseBankReconciliationPlan(payload, { eventId: event.id, fingerprint: event.fingerprint });
  return plan ? { status: 'ready', plan } : { status: 'malformed' };
}

const DECIMAL = /^\d+(?:\.\d+)?$/;
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function sameAccount(value: unknown, expected: BankReconciliationAccount): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return row.id === expected.id && row.name === expected.name && row.currency === expected.currency;
}

// The success body must prove the exact replacement: same event, the same bank record id, the
// verified source debit and destination credit, and a zero bank balance change.
export function bankConversionMatches(payload: unknown, plan: BankReconciliationPlan,
  candidate: BankReconciliationCandidate): boolean {
  if (!plan.transfer || !payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const row = payload as Record<string, unknown>;
  return row.event_id === plan.eventId && row.status === 'converted' &&
    row.transaction_id === candidate.transactionId && row.bank_delta === BANK_RECONCILIATION_BANK_DELTA &&
    sameAccount(row.source_account, plan.transfer.sourceAccount) &&
    sameAccount(row.destination_account, plan.transfer.destinationAccount) &&
    typeof row.source_amount === 'string' && DECIMAL.test(row.source_amount) &&
    row.source_amount === plan.transfer.sourceAmount &&
    typeof row.destination_amount === 'string' && DECIMAL.test(row.destination_amount) &&
    row.destination_amount === plan.transfer.destinationAmount &&
    typeof row.exchange_rate === 'string' && DECIMAL.test(row.exchange_rate) &&
    row.exchange_rate === plan.transfer.exchangeRate;
}

// One explicit conversion. It revalidates the exact preview fingerprint, the owned bank row
// and candidate fingerprints, and sends only the documented fields. The transport is the same
// pinned session/identity/origin path as confirmation, and a scope change aborts it.
export async function convertBankReconciliation(scope: BinanceConfirmationScope, event: BinancePreviewEvent,
  plan: BankReconciliationPlan, candidate: BankReconciliationCandidate | null,
  permission: BinanceHttpPermission | null, signal: AbortSignal,
  purpose: Purpose = 'movement_preview'): Promise<BankConversionResult> {
  if (!isConfirmationId(event.id) || settled(event) || !bankReconciliationStillCurrent(plan, event)) return 'stale';
  const intent = bankReconciliationIntent(plan, candidate);
  if (!intent || !candidate || !positive(candidate.transactionId)) return 'stale';
  const { status, payload } = await binanceService.convertBankReconciliation(
    scope, event.id, intent, permission, signal, purpose,
  );
  if (status === 409) return 'stale';
  if (status !== 200) return 'unverified';
  return bankConversionMatches(payload, plan, candidate) ? 'converted' : 'unverified';
}
