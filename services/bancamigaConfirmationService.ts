// require() instead of import(): in development import() downloads a bundle, and once the file picker has sent
// the app to the background Expo Go answers by reloading, which Android blocks, so the app just closed.
import {
  BancamigaPreviewError,
  checkBancamigaScope,
  prepareBancamigaFile,
  readBancamigaSessionToken,
  type BancamigaPickedFile,
  type BancamigaPreviewScope,
} from '@/services/bancamigaPreviewService';
import {
  BANCAMIGA_CONFIRM_MAX_DECISIONS,
  BANCAMIGA_CONFIRM_MAX_TITLE,
  countBancamigaNotes,
  countBancamigaTitle,
  isBancamigaStatementSha256,
  normalizeBancamigaNotes,
  parseBancamigaErrorLines,
  type BancamigaDecision,
  type BancamigaNewDecision,
} from '@/utils/bancamigaConfirmation';

const REQUEST_TIMEOUT_MS = 20_000;
const POSITIVE_ID = /^[1-9]\d*$/;

const confirmPath = (accountId: string) => `/bank-import/accounts/${accountId}/bancamiga/confirm/`;

export type BancamigaConfirmationErrorCode =
  | 'invalid_scope'
  | 'invalid_origin'
  | 'invalid_statement_sha256'
  | 'invalid_decisions'
  | 'session'
  | 'session_changed'
  | 'file_invalid_name'
  | 'file_empty'
  | 'file_too_large'
  | 'file_unreadable'
  | 'cancelled'
  | 'network'
  | 'auth'
  | 'not_found'
  | 'http'
  | 'invalid_response'
  | 'missing_file'
  | 'too_many_decisions'
  | 'duplicate_decision'
  | 'duplicate_link'
  | 'statement_digest_mismatch'
  | 'row_not_found'
  | 'invalid_category'
  | 'invalid_category_type'
  | 'invalid_notes'
  | 'invalid_title'
  | 'invalid_amount'
  | 'transaction_not_linkable'
  | 'transaction_already_confirmed'
  | 'already_confirmed'
  | 'reconciliation_unavailable'
  | 'binance_p2p_recorded'
  | 'posting_unavailable';

export class BancamigaConfirmationError extends Error {
  code: BancamigaConfirmationErrorCode;
  // Optional per-row error identification from the server: validated line numbers
  // from the current decision set that the server explicitly rejected.
  lines?: number[];

  constructor(code: BancamigaConfirmationErrorCode, message: string, lines?: number[]) {
    super(message);
    this.name = 'BancamigaConfirmationError';
    this.code = code;
    if (lines !== undefined) this.lines = lines;
  }
}

function fail(code: BancamigaConfirmationErrorCode, message: string, lines?: number[]): never {
  throw new BancamigaConfirmationError(code, message, lines);
}

export interface BancamigaConfirmationRequest {
  statementSha256: string;
  decisions: BancamigaDecision[];
}

export type BancamigaConfirmationStatus = 'created' | 'linked' | 'pending';

export interface BancamigaConfirmationRowResult {
  line: number;
  action: BancamigaDecision['action'];
  status: BancamigaConfirmationStatus;
  transactionId: string | null;
}

export interface BancamigaConfirmationResult {
  statementSha256: string;
  results: BancamigaConfirmationRowResult[];
}

type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function positiveInteger(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) return null;
  return value;
}

function hasOnlyKeys(value: UnknownRecord, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function hasOnlyAllowedKeys(
  value: UnknownRecord,
  required: readonly string[],
  allowed: readonly string[],
): boolean {
  return required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => allowed.includes(key));
}

function normalizeDecisionTitle(value: unknown): string {
  if (typeof value !== 'string') fail('invalid_title', 'El concepto no es válido.');
  const trimmed = value.trim();
  if (!trimmed) fail('invalid_title', 'El concepto no puede quedar vacío.');
  if (countBancamigaTitle(trimmed) > BANCAMIGA_CONFIRM_MAX_TITLE) {
    fail('invalid_title', `El concepto admite como máximo ${BANCAMIGA_CONFIRM_MAX_TITLE} caracteres.`);
  }
  return trimmed;
}

function normalizeDecisions(value: unknown): BancamigaDecision[] {
  if (!Array.isArray(value) || value.length < 1) fail('invalid_decisions', 'La lista de decisiones no es válida.');
  if (value.length > BANCAMIGA_CONFIRM_MAX_DECISIONS) {
    fail('too_many_decisions', `No se pueden confirmar más de ${BANCAMIGA_CONFIRM_MAX_DECISIONS} filas por lote.`);
  }
  const lines = new Set<number>();
  const linked = new Set<number>();
  return value.map((raw): BancamigaDecision => {
    if (!isRecord(raw)) fail('invalid_decisions', 'La lista de decisiones no es válida.');
    const line = positiveInteger(raw.line);
    if (line === null || lines.has(line)) {
      fail('invalid_decisions', line === null ? 'La lista de decisiones no es válida.' : 'Hay dos decisiones para la misma línea.');
    }
    lines.add(line);
    if (raw.action === 'pending' && hasOnlyKeys(raw, ['line', 'action'])) {
      return { line, action: 'pending' };
    }
    if (raw.action === 'new' && hasOnlyAllowedKeys(
      raw,
      ['line', 'action', 'category_id'],
      ['line', 'action', 'category_id', 'notes', 'title'],
    )) {
      const categoryId = positiveInteger(raw.category_id);
      if (categoryId === null) fail('invalid_decisions', 'La lista de decisiones no es válida.');
      const decision: BancamigaNewDecision = { line, action: 'new', category_id: categoryId };
      if (Object.hasOwn(raw, 'notes')) {
        if (typeof raw.notes !== 'string' || countBancamigaNotes(raw.notes.trim()) > 1000) {
          fail('invalid_notes', 'Las notas admiten como máximo 1000 caracteres.');
        }
        const notes = normalizeBancamigaNotes(raw.notes);
        if (notes !== undefined) decision.notes = notes;
      }
      if (Object.hasOwn(raw, 'title')) decision.title = normalizeDecisionTitle(raw.title);
      return decision;
    }
    if (raw.action === 'link' && hasOnlyKeys(raw, ['line', 'action', 'transaction_id'])) {
      const transactionId = positiveInteger(raw.transaction_id);
      if (transactionId === null) fail('invalid_decisions', 'La lista de decisiones no es válida.');
      if (linked.has(transactionId)) fail('duplicate_link', 'El mismo movimiento no puede vincularse dos veces.');
      linked.add(transactionId);
      return { line, action: 'link', transaction_id: transactionId };
    }
    return fail('invalid_decisions', 'La lista de decisiones no es válida.');
  });
}

const SERVER_ERRORS: Partial<Record<string, [BancamigaConfirmationErrorCode, string]>> = {
  missing_file: ['missing_file', 'El archivo no se recibió. Vuelve a seleccionarlo.'],
  invalid_statement_sha256: ['invalid_statement_sha256', 'El archivo no tiene una huella válida. Vuelve a leer la vista previa.'],
  missing_decisions: ['invalid_decisions', 'La lista de decisiones no es válida.'],
  invalid_decisions: ['invalid_decisions', 'La lista de decisiones no es válida.'],
  too_many_decisions: ['too_many_decisions', `No se pueden confirmar más de ${BANCAMIGA_CONFIRM_MAX_DECISIONS} filas por lote.`],
  duplicate_decision: ['duplicate_decision', 'Hay dos decisiones para la misma línea.'],
  duplicate_link: ['duplicate_link', 'El mismo movimiento no puede vincularse dos veces.'],
  statement_digest_mismatch: ['statement_digest_mismatch', 'El archivo ya no coincide con la vista previa. Vuelve a leerlo.'],
  row_not_found: ['row_not_found', 'Una línea elegida ya no existe en el archivo. Vuelve a leer la vista previa.'],
  invalid_category: ['invalid_category', 'La categoría elegida ya no está disponible. Elige otra.'],
  invalid_notes: ['invalid_notes', 'Las notas admiten como máximo 1000 caracteres.'],
  notes_too_long: ['invalid_notes', 'Las notas admiten como máximo 1000 caracteres.'],
  invalid_title: ['invalid_title', 'El concepto no es válido.'],
  title_too_long: ['invalid_title', `El concepto admite como máximo ${BANCAMIGA_CONFIRM_MAX_TITLE} caracteres.`],
  invalid_category_type: ['invalid_category_type', 'La categoría no coincide con el ingreso o gasto de la fila. Elige otra.'],
  invalid_amount: ['invalid_amount', 'El importe de una fila está fuera del rango permitido.'],
  transaction_not_linkable: ['transaction_not_linkable', 'El movimiento elegido ya no es una coincidencia válida para esa línea.'],
  transaction_already_confirmed: ['transaction_already_confirmed', 'Ese movimiento ya está vinculado a otra línea.'],
  already_confirmed: ['already_confirmed', 'La línea ya se confirmó con otra decisión.'],
  reconciliation_unavailable: ['reconciliation_unavailable', 'La comparación no está disponible; no se puede validar el vínculo.'],
  binance_p2p_recorded: ['binance_p2p_recorded', 'Un P2P de Binance ya registra este crédito; vincúlalo en lugar de crearlo.'],
  posting_unavailable: ['posting_unavailable', 'El servidor no puede confirmar movimientos ahora mismo. No se guardó nada.'],
};

function parseResult(payload: unknown, request: BancamigaConfirmationRequest): BancamigaConfirmationResult {
  if (!isRecord(payload) || payload.statement_sha256 !== request.statementSha256 || !Array.isArray(payload.results) ||
      payload.results.length !== request.decisions.length) {
    fail('invalid_response', 'El servidor devolvió una confirmación no válida.');
  }
  const results: BancamigaConfirmationRowResult[] = [];
  for (let index = 0; index < request.decisions.length; index += 1) {
    const decision = request.decisions[index];
    const raw = payload.results[index];
    if (!isRecord(raw) || raw.line !== decision.line || raw.action !== decision.action) {
      fail('invalid_response', 'El servidor devolvió una confirmación no válida.');
    }
    if (decision.action === 'pending') {
      if (raw.status !== 'pending' || raw.transaction_id !== null) {
        fail('invalid_response', 'El servidor devolvió una confirmación no válida.');
      }
      results.push({ line: decision.line, action: 'pending', status: 'pending', transactionId: null });
      continue;
    }
    const expectedStatus = decision.action === 'new' ? 'created' : 'linked';
    const transactionId = positiveInteger(raw.transaction_id);
    if (raw.status !== expectedStatus || transactionId === null) {
      fail('invalid_response', 'El servidor devolvió una confirmación no válida.');
    }
    results.push({ line: decision.line, action: decision.action, status: expectedStatus, transactionId: String(transactionId) });
  }
  return { statementSha256: request.statementSha256, results };
}

async function readErrorPayload(response: { json: () => Promise<unknown> }): Promise<UnknownRecord | null> {
  try {
    const payload = await response.json();
    return isRecord(payload) ? payload : null;
  } catch {
    return null;
  }
}

export async function confirmBancamigaStatement(
  scope: BancamigaPreviewScope,
  pick: BancamigaPickedFile,
  request: BancamigaConfirmationRequest,
  options: { signal?: AbortSignal } = {},
): Promise<BancamigaConfirmationResult> {
  if (!request || !isBancamigaStatementSha256(request.statementSha256)) {
    fail('invalid_statement_sha256', 'El archivo no tiene una huella válida. Vuelve a leer la vista previa.');
  }
  const decisions = normalizeDecisions(request?.decisions);
  if (options.signal?.aborted) fail('cancelled', 'Confirmación cancelada.');

  let origin: string;
  try {
    origin = checkBancamigaScope(scope);
  } catch (error) {
    if (error instanceof BancamigaPreviewError) {
      fail(error.code === 'invalid_origin' ? 'invalid_origin' : 'invalid_scope', error.message);
    }
    throw error;
  }

  let token: string;
  try {
    token = await readBancamigaSessionToken();
  } catch (error) {
    if (error instanceof BancamigaPreviewError) fail('session', error.message);
    throw error;
  }

  let prepared: { name: string; entry: Blob };
  try {
    prepared = await prepareBancamigaFile(pick);
  } catch (error) {
    if (error instanceof BancamigaPreviewError) fail(error.code as BancamigaConfirmationErrorCode, error.message);
    throw error;
  }
  if (options.signal?.aborted) fail('cancelled', 'Confirmación cancelada.');

  const controller = new AbortController();
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);
  const url = `${origin}${confirmPath(scope.accountId)}`;
  try {
    const { fetch } = require('expo/fetch') as typeof import('expo/fetch');
    const form = new FormData();
    form.append('file', prepared.entry as Blob, prepared.name);
    form.append('statement_sha256', request.statementSha256);
    form.append('decisions', JSON.stringify(decisions));
    const response = await fetch(url, {
      method: 'POST',
      body: form,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error',
      signal: controller.signal,
    });
    if (response.url !== url) fail('invalid_response', 'El servidor devolvió una confirmación no válida.');
    const currentToken = await readBancamigaSessionToken();
    if (currentToken !== token) fail('session_changed', 'La sesión cambió. Vuelve a confirmar.');
    try {
      checkBancamigaScope(scope);
    } catch (error) {
      if (error instanceof BancamigaPreviewError) fail('invalid_origin', error.message);
      throw error;
    }

    if (response.status === 200) {
      let payload: unknown;
      try { payload = await response.json(); } catch { fail('invalid_response', 'El servidor devolvió una confirmación no válida.'); }
      return parseResult(payload, { statementSha256: request.statementSha256, decisions });
    }
    if (response.status === 400 || response.status === 401 || response.status === 403 ||
        response.status === 404 || response.status === 409) {
      const payload = await readErrorPayload(response);
      const code = payload && typeof payload.code === 'string' ? payload.code : '';
      if (response.status === 401 || response.status === 403) fail('auth', 'Tu sesión expiró o no tiene permiso. Inicia sesión nuevamente.');
      if (response.status === 404) {
        fail('not_found', 'El servidor respondió HTTP 404 para la confirmación. Puede faltar la ruta o la cuenta no existe. No se guardó nada.');
      }
      // Extract per-line error identification from the server response
      const submittedLineSet = new Set(decisions.map(d => d.line));
      const errorLines = parseBancamigaErrorLines(payload, submittedLineSet) ?? undefined;
      if (Object.hasOwn(SERVER_ERRORS, code)) {
        const [mappedCode, message] = SERVER_ERRORS[code]!;
        fail(mappedCode, message, errorLines);
      }
      throw new BancamigaConfirmationError('http', 'No se pudo confirmar la importación. No se guardó nada. Intenta nuevamente.', errorLines);
    }
    throw new BancamigaConfirmationError('http', 'No se pudo confirmar la importación. No se guardó nada. Intenta nuevamente.');
  } catch (error) {
    if (error instanceof BancamigaConfirmationError) throw error;
    if (controller.signal.aborted) {
      fail('cancelled', options.signal?.aborted ? 'Confirmación cancelada.' : 'La confirmación tardó demasiado. No se confirmó el resultado.');
    }
    return fail('network', 'No se pudo contactar al servidor. No se confirmó el resultado.');
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}
