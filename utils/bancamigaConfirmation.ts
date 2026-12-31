import type { BancamigaPreviewRow } from '@/services/bancamigaPreviewService';
import { formatBancamigaExactUnits } from '@/utils/bancamigaDisplayMoney';

export const BANCAMIGA_CONFIRM_MAX_DECISIONS = 100;
// The backend counts Unicode code points, so a 1000-emoji note is exactly at the limit.
export const BANCAMIGA_CONFIRM_MAX_NOTES = 1000;
// The server titles a new movement from the description, then the reference, then its own
// fallback, bounded to 100 Unicode code points.
export const BANCAMIGA_CONFIRM_MAX_TITLE = 100;
export const BANCAMIGA_STATEMENT_SHA256 = /^[0-9a-f]{64}$/;

export type BancamigaDirection = 'IN' | 'EX';
export type BancamigaDecisionAction = 'new' | 'link' | 'pending';

export interface BancamigaNewDecision {
  line: number;
  action: 'new';
  category_id: number;
  notes?: string;
  title?: string;
}

export interface BancamigaLinkDecision {
  line: number;
  action: 'link';
  transaction_id: number;
}

export interface BancamigaPendingDecision {
  line: number;
  action: 'pending';
}

export type BancamigaDecision = BancamigaNewDecision | BancamigaLinkDecision | BancamigaPendingDecision;

export interface BancamigaSelection {
  action: BancamigaDecisionAction;
  categoryId?: string | null;
  transactionId?: string | null;
  notes?: string | null;
}

export type BancamigaSelectionMap = Record<string, BancamigaSelection | undefined>;

const POSITIVE_ID = /^[1-9]\d*$/;
const DECIMAL = /^\d+(?:\.\d+)?$/;

export function isBancamigaStatementSha256(value: unknown): value is string {
  return typeof value === 'string' && BANCAMIGA_STATEMENT_SHA256.test(value);
}

// A credit is stored as an income and a debit as an expense; the bank column wording
// never decides the ledger direction.
export function categoryTypeForRow(row: Pick<BancamigaPreviewRow, 'credit' | 'debit'>): BancamigaDirection {
  return row.credit !== null ? 'IN' : 'EX';
}

export function selectionFor(selections: BancamigaSelectionMap, line: number): BancamigaSelection {
  return selections[String(line)] ?? selections[line] ?? { action: 'pending' };
}

export function countBancamigaNotes(value: string): number {
  return Array.from(value).length;
}

export function limitBancamigaNotes(value: string): string {
  if (typeof value !== 'string') return '';
  return Array.from(value).slice(0, BANCAMIGA_CONFIRM_MAX_NOTES).join('');
}

export function countBancamigaTitle(value: string): number {
  return Array.from(value).length;
}

// The form prefills exactly the title the server would use on its own, so an untouched concept
// keeps the legacy intent and only a real edit travels in the decision.
export function bancamigaStatementTitle(
  row: Pick<BancamigaPreviewRow, 'description' | 'reference'>,
): string {
  const description = typeof row?.description === 'string' ? row.description.trim() : '';
  const reference = typeof row?.reference === 'string' ? row.reference.trim() : '';
  return Array.from(description || reference || 'Bancamiga statement')
    .slice(0, BANCAMIGA_CONFIRM_MAX_TITLE)
    .join('');
}

// A prefilled title that nobody touched is omitted; an edited one must be trimmed, non-empty and
// at most 100 code points.
export function normalizeBancamigaTitle(value: unknown, defaultTitle: string): string | undefined {
  if (typeof value !== 'string') invalid('El concepto no es válido.');
  const trimmed = value.trim();
  if (!trimmed) invalid('El concepto no puede quedar vacío.');
  if (countBancamigaTitle(trimmed) > BANCAMIGA_CONFIRM_MAX_TITLE) {
    invalid(`El concepto admite como máximo ${BANCAMIGA_CONFIRM_MAX_TITLE} caracteres.`);
  }
  return trimmed === defaultTitle ? undefined : trimmed;
}

// Optional notes travel only when they carry text; omitted and blank notes keep the old intent.
export function normalizeBancamigaNotes(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') invalid('Las notas no son válidas.');
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (countBancamigaNotes(trimmed) > BANCAMIGA_CONFIRM_MAX_NOTES) {
    invalid(`Las notas admiten como máximo ${BANCAMIGA_CONFIRM_MAX_NOTES} caracteres.`);
  }
  return trimmed;
}

function positiveInteger(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : value;
  if (typeof text !== 'string' || !POSITIVE_ID.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function invalid(message: string): never {
  throw new Error(message);
}

export function buildBancamigaDecisions(
  rows: readonly BancamigaPreviewRow[],
  selections: BancamigaSelectionMap,
): BancamigaDecision[] {
  if (!rows.length) invalid('No hay filas aceptadas para confirmar.');
  if (rows.length > BANCAMIGA_CONFIRM_MAX_DECISIONS) {
    invalid(`No se pueden confirmar más de ${BANCAMIGA_CONFIRM_MAX_DECISIONS} filas por lote.`);
  }
  const lines = new Set<number>();
  const linked = new Set<number>();
  return rows.map(row => {
    if (!Number.isSafeInteger(row.line) || row.line < 1) invalid('La fila no tiene un número de línea válido.');
    if (lines.has(row.line)) invalid('Hay dos decisiones para la misma línea.');
    lines.add(row.line);
    const selection = selectionFor(selections, row.line);
    if (selection.action === 'pending') return { line: row.line, action: 'pending' };
    if (selection.action === 'new') {
      const categoryId = positiveInteger(selection.categoryId);
      if (categoryId === null) invalid(`La decisión de la línea ${row.line} necesita una categoría válida.`);
      const notes = normalizeBancamigaNotes(selection.notes);
      return notes === undefined
        ? { line: row.line, action: 'new', category_id: categoryId }
        : { line: row.line, action: 'new', category_id: categoryId, notes };
    }
    if (selection.action === 'link') {
      const transactionId = positiveInteger(selection.transactionId);
      if (transactionId === null) invalid(`La decisión de la línea ${row.line} necesita un movimiento válido.`);
      if (linked.has(transactionId)) invalid(`El movimiento #${transactionId} está vinculado a más de una línea.`);
      linked.add(transactionId);
      return { line: row.line, action: 'link', transaction_id: transactionId };
    }
    return invalid(`La decisión de la línea ${row.line} no es válida.`);
  });
}

interface ExactDecimal {
  units: bigint;
  scale: number;
}

function parseExactDecimal(value: unknown): ExactDecimal | null {
  if (typeof value !== 'string' || !DECIMAL.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  return { units: BigInt(digits || '0'), scale: fraction.length };
}

function rescale(value: ExactDecimal, scale: number): bigint {
  return value.units * (10n ** BigInt(scale - value.scale));
}

function addExact(left: ExactDecimal, right: ExactDecimal): ExactDecimal {
  const scale = Math.max(left.scale, right.scale);
  return { units: rescale(left, scale) + rescale(right, scale), scale };
}

function formatExact(value: ExactDecimal, currency: string, plus: boolean): string {
  return formatBancamigaExactUnits(value.units, value.scale, currency, plus);
}

export function buildBancamigaIndividualDecision(
  line: number,
  categoryId: unknown,
  notes: unknown,
  title?: unknown,
  defaultTitle?: string,
): BancamigaNewDecision {
  if (!Number.isSafeInteger(line) || line < 1) invalid('La fila no tiene un número de línea válido.');
  const parsedCategory = positiveInteger(categoryId);
  if (parsedCategory === null) invalid(`La decisión de la línea ${line} necesita una categoría válida.`);
  const normalizedNotes = normalizeBancamigaNotes(notes);
  const normalizedTitle = title === undefined
    ? undefined
    : normalizeBancamigaTitle(title, typeof defaultTitle === 'string' ? defaultTitle : '');
  const decision: BancamigaNewDecision = { line, action: 'new', category_id: parsedCategory };
  if (normalizedNotes !== undefined) decision.notes = normalizedNotes;
  if (normalizedTitle !== undefined) decision.title = normalizedTitle;
  return decision;
}

export function bancamigaRowDelta(
  row: Pick<BancamigaPreviewRow, 'credit' | 'debit'>,
  selection: BancamigaSelection,
  currency: string,
): string | null {
  if (typeof currency !== 'string' || !currency) return null;
  if (!selection || selection.action !== 'new') return formatExact({ units: 0n, scale: 2 }, currency, false);
  const credit = row.credit !== null;
  const amount = parseExactDecimal(credit ? row.credit : row.debit);
  if (!amount) return null;
  return formatExact({ units: credit ? amount.units : -amount.units, scale: amount.scale }, currency, true);
}

export function bancamigaTotalDelta(
  rows: readonly BancamigaPreviewRow[],
  selections: BancamigaSelectionMap,
  currency: string,
): string | null {
  if (typeof currency !== 'string' || !currency) return null;
  let total: ExactDecimal = { units: 0n, scale: 2 };
  for (const row of rows) {
    const selection = selectionFor(selections, row.line);
    if (selection.action !== 'new') continue;
    const credit = row.credit !== null;
    const amount = parseExactDecimal(credit ? row.credit : row.debit);
    if (!amount) return null;
    total = addExact(total, { units: credit ? amount.units : -amount.units, scale: amount.scale });
  }
  return formatExact(total, currency, true);
}

// ---------------------------------------------------------------------------
// Per-line error parsing and pre-review duplicate detection
// ---------------------------------------------------------------------------

/**
 * Parse optional `lines: number[]` from a server error response.
 * Returns validated line numbers that are in the submitted set, or null if absent/invalid.
 * Never trusts line numbers from another account or old file.
 */
export function parseBancamigaErrorLines(
  payload: unknown,
  submittedLines: ReadonlySet<number>,
): number[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const lines = record.lines;
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const valid: number[] = [];
  for (const line of lines) {
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1) continue;
    if (!submittedLines.has(line)) continue;
    valid.push(line);
  }
  return valid.length > 0 ? valid : null;
}

/**
 * Find lines in the current decision set that share the same reconciliation candidate
 * AND have both selected link to that candidate.
 * Returns a map: line → [other lines sharing a candidate with actual link conflict].
 * Only considers lines in the submitted set with actual link selections.
 */
export function findPreReviewDuplicates(
  reconciliation: readonly { line: number; candidates: readonly { id: string }[] }[] | null | undefined,
  submittedLines: ReadonlySet<number>,
  selections?: BancamigaSelectionMap,
): Map<number, number[]> {
  if (!reconciliation || reconciliation.length === 0) return new Map();
  // If selections not provided, fall back to old behavior (for backward compatibility)
  if (selections === undefined) {
    const candidateToLines = new Map<string, number[]>();
    for (const row of reconciliation) {
      if (!submittedLines.has(row.line)) continue;
      for (const candidate of row.candidates) {
        const list = candidateToLines.get(candidate.id) ?? [];
        list.push(row.line);
        candidateToLines.set(candidate.id, list);
      }
    }
    const duplicates = new Map<number, number[]>();
    for (const list of candidateToLines.values()) {
      if (list.length < 2) continue;
      for (const line of list) {
        const others = list.filter(other => other !== line);
        const existing = duplicates.get(line) ?? [];
        const merged = Array.from(new Set([...existing, ...others])).sort((a, b) => a - b);
        duplicates.set(line, merged);
      }
    }
    return duplicates;
  }
  // New behavior: only flag lines that have both selected link to the same candidate
  const lineToSelectedCandidate = new Map<number, string>();
  for (const [lineStr, selection] of Object.entries(selections)) {
    if (selection?.action === 'link' && selection.transactionId) {
      const line = Number(lineStr);
      if (submittedLines.has(line)) {
        lineToSelectedCandidate.set(line, selection.transactionId);
      }
    }
  }
  const candidateToLines = new Map<string, number[]>();
  for (const [line, candidateId] of lineToSelectedCandidate.entries()) {
    const list = candidateToLines.get(candidateId) ?? [];
    list.push(line);
    candidateToLines.set(candidateId, list);
  }
  const duplicates = new Map<number, number[]>();
  for (const list of candidateToLines.values()) {
    if (list.length < 2) continue;
    for (const line of list) {
      const others = list.filter(other => other !== line);
      const existing = duplicates.get(line) ?? [];
      const merged = Array.from(new Set([...existing, ...others])).sort((a, b) => a - b);
      duplicates.set(line, merged);
    }
  }
  return duplicates;
}

/**
 * Compute the 1-based page number where a line lives within filtered rows.
 * Returns null if the line is not in the filtered set.
 */
export function computeLinePage(
  line: number,
  filteredLines: readonly number[],
  pageSize: number,
): number | null {
  const index = filteredLines.indexOf(line);
  if (index === -1) return null;
  return Math.floor(index / pageSize) + 1;
}
