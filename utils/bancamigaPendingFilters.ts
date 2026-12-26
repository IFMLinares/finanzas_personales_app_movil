import type { BancamigaReconciliationRow } from '@/services/bancamigaPreviewService';

export type BancamigaPendingFilter = 'todos' | 'p2p' | 'gastos';

export const BANCAMIGA_PENDING_FILTERS: readonly BancamigaPendingFilter[] = ['todos', 'p2p', 'gastos'] as const;

export const BANCAMIGA_PENDING_FILTER_LABELS: Record<BancamigaPendingFilter, string> = {
  todos: 'Todos los pendientes',
  p2p: 'P2P',
  gastos: 'Gastos',
};

export interface BancamigaPendingFilterRow {
  line: number;
  credit: string | null;
  debit: string | null;
}

interface ReconciliationLookup {
  get(line: number): BancamigaReconciliationRow | undefined;
}

// True when the server reports at least one Binance P2P candidate for this line.
// It never infers P2P from the amount or description — only from the reconciliation kind.
export function rowHasP2PCandidate(
  line: number,
  reconciliationByLine: ReconciliationLookup,
): boolean {
  const entry = reconciliationByLine.get(line);
  if (!entry || !entry.candidates) return false;
  return entry.candidates.some(candidate => candidate.kind === 'binance_p2p');
}

// A credit that the server already flagged with a Binance P2P match: it must keep its
// link/pending decisions but never be offered "Registrar como nuevo" in either the batch or
// the individual queue.
export function isP2PFlaggedCredit(
  row: BancamigaPendingFilterRow,
  reconciliationByLine: ReconciliationLookup,
): boolean {
  return row.credit !== null && rowHasP2PCandidate(row.line, reconciliationByLine);
}

// Filter rules (S2–S3):
// - **Todos**: every row the server still considers pending (the full actionable set).
// - **P2P**: any row that carries at least one `binance_p2p` candidate, including mixed rows
//   that also match a gasto candidate.
// - **Gastos**: any debit row that has no P2P candidate, including an unmatched debit.
//   Unmatched credits are excluded from gastos (they only appear in **Todos**).
export function applyPendingFilter<T extends BancamigaPendingFilterRow>(
  rows: readonly T[],
  reconciliationByLine: ReconciliationLookup,
  filter: BancamigaPendingFilter,
): T[] {
  switch (filter) {
    case 'todos':
      return [...rows];
    case 'p2p':
      return rows.filter(row => rowHasP2PCandidate(row.line, reconciliationByLine));
    case 'gastos':
      return rows.filter(row => row.debit !== null && !rowHasP2PCandidate(row.line, reconciliationByLine));
    default:
      return [...rows];
  }
}

export function clampPendingPage(page: number, totalPages: number): number {
  if (totalPages < 1) return 1;
  if (page < 1) return 1;
  if (page > totalPages) return totalPages;
  return page;
}
