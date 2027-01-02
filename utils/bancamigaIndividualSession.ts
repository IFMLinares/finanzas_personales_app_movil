import type {
  BancamigaPickedFile,
  BancamigaPreviewRow,
  BancamigaPreviewScope,
  BancamigaReconciliationCandidate,
} from '@/services/bancamigaPreviewService';
import {
  isBancamigaStatementSha256,
  normalizeBancamigaNotes,
} from '@/utils/bancamigaConfirmation';

export type BancamigaIndividualResolutionStatus = 'created' | 'linked';

export interface BancamigaIndividualResolution {
  status: BancamigaIndividualResolutionStatus;
  transactionId: string;
}

export interface BancamigaIndividualSession {
  readonly token: string;
  readonly scope: BancamigaPreviewScope;
  readonly statementSha256: string;
  readonly pick: BancamigaPickedFile;
  readonly rows: readonly BancamigaPreviewRow[];
  readonly candidates: Readonly<Record<string, readonly BancamigaReconciliationCandidate[]>>;
  readonly currency: string;
  readonly accountName: string;
  readonly resolved: Readonly<Record<string, BancamigaIndividualResolution>>;
  readonly closed: boolean;
}

export interface BancamigaIndividualSessionInput {
  scope: BancamigaPreviewScope;
  statementSha256: string;
  pick: BancamigaPickedFile;
  rows: readonly BancamigaPreviewRow[];
  candidates: Record<string, readonly BancamigaReconciliationCandidate[]>;
  currency: string;
  accountName: string;
}

// The queue is exclusively unresolved rows without existing matches: a matched row is linked
// from the preview's explicit link review, never registered as new from this form.
export type BancamigaIndividualStep = {
  kind: 'form';
  line: number;
  row: BancamigaPreviewRow;
};

interface MutableSession {
  token: string;
  scope: BancamigaPreviewScope;
  statementSha256: string;
  pick: BancamigaPickedFile;
  rows: BancamigaPreviewRow[];
  candidates: Record<string, BancamigaReconciliationCandidate[]>;
  currency: string;
  accountName: string;
  resolved: Record<string, BancamigaIndividualResolution>;
  closed: boolean;
}

const POSITIVE_ID = /^[1-9]\d*$/;
const SESSION_TOKEN = /^bancamiga-individual-[a-z0-9]+$/;
const sessions = new Map<string, MutableSession>();
let sequence = 0;

function snapshot(session: MutableSession): BancamigaIndividualSession {
  return {
    token: session.token,
    scope: session.scope,
    statementSha256: session.statementSha256,
    pick: session.pick,
    rows: session.rows,
    candidates: session.candidates,
    currency: session.currency,
    accountName: session.accountName,
    resolved: session.resolved,
    closed: session.closed,
  };
}

function newToken(): string {
  sequence += 1;
  const entropy = Math.random().toString(36).slice(2, 10);
  return `bancamiga-individual-${Date.now().toString(36)}${sequence.toString(36)}${entropy}`;
}

function invalid(message: string): never {
  throw new Error(message);
}

// Only in-memory: the route carries this opaque token, never the CSV, digest, row data or file.
export function createBancamigaIndividualSession(input: BancamigaIndividualSessionInput): string {
  if (!input || typeof input !== 'object') invalid('El alcance del registro individual no es válido.');
  const { scope, statementSha256, pick, rows, currency, accountName } = input;
  if (!scope || !POSITIVE_ID.test(scope.accountId) || !POSITIVE_ID.test(scope.userId) || typeof scope.serverUrl !== 'string' || !scope.serverUrl) {
    invalid('El alcance del registro individual no es válido.');
  }
  if (!isBancamigaStatementSha256(statementSha256)) invalid('El archivo no tiene una huella válida.');
  if (!pick || typeof pick !== 'object' || typeof pick.name !== 'string' || !pick.name) invalid('El archivo original ya no está disponible.');
  if (!Array.isArray(rows) || rows.length < 1) invalid('No hay filas disponibles para registrar una a una.');
  if (!rows.every(row => row && Number.isSafeInteger(row.line) && row.line > 0)) invalid('Las filas del registro individual no son válidas.');
  const lines = new Set(rows.map(row => row.line));
  if (lines.size !== rows.length) invalid('Las filas del registro individual no son válidas.');
  const candidates: Record<string, BancamigaReconciliationCandidate[]> = {};
  for (const row of rows) {
    const list = input.candidates?.[String(row.line)];
    candidates[String(row.line)] = Array.isArray(list) ? [...list] : [];
  }
  const token = newToken();
  sessions.set(token, {
    token,
    scope: { accountId: scope.accountId, userId: scope.userId, serverUrl: scope.serverUrl },
    statementSha256,
    pick,
    rows: [...rows],
    candidates,
    currency: typeof currency === 'string' ? currency : '',
    accountName: typeof accountName === 'string' ? accountName : '',
    resolved: {},
    closed: false,
  });
  return token;
}

export function getBancamigaIndividualSession(token: unknown): BancamigaIndividualSession | null {
  if (typeof token !== 'string' || !SESSION_TOKEN.test(token)) return null;
  const session = sessions.get(token);
  if (!session || session.closed) return null;
  return snapshot(session);
}

export function closeBancamigaIndividualSession(token: unknown): boolean {
  if (typeof token !== 'string') return false;
  const session = sessions.get(token);
  if (!session) return false;
  session.closed = true;
  sessions.delete(token);
  return true;
}

export function closeAllBancamigaIndividualSessions(): void {
  for (const session of sessions.values()) session.closed = true;
  sessions.clear();
}

// Advances in physical CSV order. Resolved lines, skipped lines already behind the cursor and
// every line with existing matches are never revisited nor resolved: matches stay linkable in the
// preview, so this queue only ever hands the normal form a row that can be created as new.
export function nextBancamigaIndividualStep(
  session: BancamigaIndividualSession | null,
  afterLine: number | null,
): BancamigaIndividualStep | null {
  if (!session || session.closed) return null;
  const start = afterLine === null
    ? 0
    : session.rows.findIndex(row => row.line === afterLine) + 1;
  for (let index = Math.max(0, start); index < session.rows.length; index += 1) {
    const row = session.rows[index];
    if (Object.hasOwn(session.resolved, String(row.line))) continue;
    if ((session.candidates[String(row.line)] ?? []).length > 0) continue;
    return { kind: 'form', line: row.line, row };
  }
  return null;
}

// Position among the rows this queue can register; resolved rows keep counting so the total is stable.
export function bancamigaIndividualPosition(session: BancamigaIndividualSession, line: number | null) {
  const queue = session.rows.filter(row => (session.candidates[String(row.line)] ?? []).length === 0);
  return { position: queue.findIndex(row => row.line === line) + 1, total: queue.length };
}

export function markBancamigaIndividualRowResolved(
  token: unknown,
  line: number,
  status: BancamigaIndividualResolutionStatus,
  transactionId: unknown,
): boolean {
  if (typeof token !== 'string' || !Number.isSafeInteger(line) || line < 1) return false;
  const session = sessions.get(token);
  if (!session || session.closed) return false;
  if (status !== 'created' && status !== 'linked') return false;
  const id = typeof transactionId === 'number' ? String(transactionId) : transactionId;
  if (typeof id !== 'string' || !POSITIVE_ID.test(id)) return false;
  session.resolved[String(line)] = { status, transactionId: id };
  return true;
}

export function bancamigaIndividualResolvedLines(session: BancamigaIndividualSession | null): Set<number> {
  if (!session) return new Set();
  return new Set(Object.keys(session.resolved).map(line => Number(line)).filter(line => Number.isSafeInteger(line)));
}

export function bancamigaIndividualCandidateLines(session: BancamigaIndividualSession | null): Set<number> {
  if (!session) return new Set();
  return new Set(Object.entries(session.candidates)
    .filter(([, candidates]) => candidates.length > 0)
    .map(([line]) => Number(line)));
}

// Kept for callers that trim notes before building the single decision.
export const normalizeBancamigaIndividualNotes = normalizeBancamigaNotes;
