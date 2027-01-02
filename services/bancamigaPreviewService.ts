// require() instead of import(): in development import() downloads a bundle, and once the file picker has sent
// the app to the background Expo Go answers by reloading, which Android blocks, so the app just closed.
import apiClient from '@/api/apiClient';
import { API_BASE_URL } from '@/api/apiBaseUrl';
import { ENDPOINTS } from '@/constants/Endpoints';

export const BANCAMIGA_PREVIEW_MAX_BYTES = 2 * 1024 * 1024;
export const BANCAMIGA_PREVIEW_MAX_ROWS = 5000;
export const BANCAMIGA_PREVIEW_MAX_ISSUES = 200;
export const BANCAMIGA_RECONCILIATION_MAX_CANDIDATES = 5;

const REQUEST_TIMEOUT_MS = 20_000;
const SYNTHETIC_FILE_NAME = 'extracto-sintetico.csv';
// Fixed development sandbox route: it never carries a real account or user id.
const SYNTHETIC_PREVIEW_PATH = '/dev/bancamiga/synthetic-preview/';
const SYNTHETIC_ACCOUNT_ID = '1';
// ASCII-only synthetic statement: one metadata row, the Bancamiga headings and two valid movements.
const SYNTHETIC_STATEMENT = [
  '"Cuenta sintetica de prueba";;;',
  'Referencia;Fecha;Hora;Descripcion;Debito;Credito;Saldo',
  'SINT-0001;31/01/25;14:05:06;Compra de prueba;10,00;0;1.000,00',
  'SINT-0002;01/02/25;09:00:00;Abono de prueba;0;25,50;1.025,50',
  '"Saldo Final:0,00"|"Debito Total:0,00"|"Creditos Total:0,00"',
].join('\r\n') + '\r\n';
const SESSION_TOKEN = /^[A-Za-z0-9_.-]+$/;
const POSITIVE_ID = /^[1-9]\d*$/;
const DECIMAL = /^\d+(?:\.\d+)?$/;
const SIGNED_DECIMAL = /^-?\d+(?:\.\d+)?$/;
const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const CANDIDATE_KINDS = new Set(['binance_p2p', 'transfer', 'income', 'expense']);
const STATEMENT_SHA256 = /^[0-9a-f]{64}$/;
const FILE_NAME = /[\u0000-\u001f\u007f]/g;

export type BancamigaPreviewErrorCode =
  | 'invalid_scope'
  | 'invalid_origin'
  | 'session'
  | 'session_changed'
  | 'file_invalid_name'
  | 'file_empty'
  | 'file_too_large'
  | 'file_unreadable'
  | 'cancelled'
  | 'network'
  | 'file_error'
  | 'auth'
  | 'not_found'
  | 'http'
  | 'invalid_response';

export class BancamigaPreviewError extends Error {
  code: BancamigaPreviewErrorCode;

  constructor(code: BancamigaPreviewErrorCode, message: string) {
    super(message);
    this.name = 'BancamigaPreviewError';
    this.code = code;
  }
}

function fail(code: BancamigaPreviewErrorCode, message: string): never {
  throw new BancamigaPreviewError(code, message);
}

export interface BancamigaPreviewScope {
  accountId: string;
  userId: string;
  serverUrl: string;
}

export interface BancamigaPickedFile {
  name: string;
  size: number;
  uri: string;
  browserFile: Blob | null;
}

export interface BancamigaPreviewRow {
  line: number;
  reference: string;
  occurred_at: string;
  description: string;
  debit: string | null;
  credit: string | null;
  balance: string;
}

export interface BancamigaPreviewIssue {
  line: number;
  code: string;
  message: string;
}

export type BancamigaCandidateKind = 'binance_p2p' | 'transfer' | 'income' | 'expense';

export interface BancamigaReconciliationCandidate {
  id: string;
  kind: BancamigaCandidateKind;
  occurred_at: string;
  amount: string;
  currency: string;
}

export interface BancamigaReconciliationRow {
  line: number;
  candidates: BancamigaReconciliationCandidate[];
  candidate_count: number;
}

export interface BancamigaReconciliation {
  complete: boolean;
  rows: BancamigaReconciliationRow[];
}

export interface BancamigaConfirmedRow {
  line: number;
  status: 'created' | 'linked';
  transactionId: string;
}

export interface BancamigaPreviewResult {
  // Additive: older servers did not return a digest and those previews stay read-only.
  statementSha256: string | null;
  account: { id: string; name: string; currency: string };
  file: {
    name: string;
    size: number;
    encoding: 'utf-8' | 'windows-1252';
    data_rows: number;
    accepted_rows: number;
    rejected_rows: number;
    truncated: boolean;
  };
  rows: BancamigaPreviewRow[];
  issues: BancamigaPreviewIssue[];
  // null means the server did not report a comparison at all; it is never "no matches".
  reconciliation: BancamigaReconciliation | null;
  // Additive receipts for rows already resolved for this digest; an older payload simply has none.
  confirmedRows: BancamigaConfirmedRow[];
}

const ISSUE_MESSAGES: Record<string, string> = {
  invalid_column_count: 'La fila no tiene exactamente siete columnas.',
  field_too_long: 'Un campo supera los 512 caracteres.',
  invalid_date: 'La fecha no es válida (dd/mm/aa).',
  invalid_time: 'La hora no es válida (HH:MM:SS).',
  invalid_debit: 'El débito no es un importe decimal válido.',
  invalid_credit: 'El crédito no es un importe decimal válido.',
  invalid_balance: 'El saldo no es un importe decimal válido.',
  missing_amount: 'El débito y el crédito están vacíos o en cero.',
  ambiguous_amount: 'El débito y el crédito son distintos de cero.',
  row_limit_reached: 'Se alcanzó el límite de 5000 filas.',
  issues_truncated: 'Hay más de 200 filas con errores; se muestran solo las primeras 200.',
};

const FILE_ERRORS: Record<string, string> = {
  missing_file: 'El archivo no se recibió. Vuelve a seleccionarlo.',
  empty_file: 'El archivo está vacío.',
  file_too_large: 'El archivo supera el límite de 2 MiB.',
  unsupported_encoding: 'El archivo no está codificado en UTF-8 ni Windows-1252.',
  invalid_header: 'La segunda fila no contiene los encabezados esperados de Bancamiga.',
  malformed_csv: 'No se pudo leer el CSV.',
};

const FILE_TOO_LARGE = 'El archivo supera el límite de 2 MiB.';
const FILE_EMPTY = 'El archivo está vacío.';
const FILE_NAME_ERROR = 'Selecciona un archivo con extensión .csv.';
const FILE_UNREADABLE = 'No se pudo leer el archivo seleccionado.';

export function resolveBancamigaPreviewOrigin(configured: unknown): string | null {
  if (typeof configured !== 'string' || !configured) return null;
  try {
    const url = new URL(configured);
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getBancamigaPreviewOrigin(): string | null {
  const configured = apiClient.defaults?.baseURL ?? API_BASE_URL;
  return resolveBancamigaPreviewOrigin(configured);
}

const CANONICAL_IPV4_OCTET = /^(?:0|[1-9]\d{0,2})$/;

function canonicalIpv4(hostname: string): number[] | null {
  const parts = hostname.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!CANONICAL_IPV4_OCTET.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    octets.push(value);
  }
  return octets;
}

function isSyntheticHost(hostname: string): boolean {
  const octets = canonicalIpv4(hostname);
  if (!octets) return false;
  return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

function rawHostname(value: string): string | null {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(value);
  if (!match) return null;
  const authority = match[1];
  if (authority.includes('@')) return null;
  const withoutPort = authority.startsWith('[') ? match[1] : authority.split(':')[0];
  return withoutPort || null;
}

export function resolveBancamigaSyntheticPreviewOrigin(
  configured: unknown,
  explicit: unknown,
  isDev: boolean,
): string | null {
  if (!isDev) return null;
  if (typeof explicit !== 'string' || !explicit) return null;
  if (typeof configured !== 'string' || !configured) return null;
  try {
    const url = new URL(explicit);
    const active = new URL(configured);
    if (url.protocol !== 'http:') return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (active.username || active.password || active.search || active.hash) return null;
    if (!isSyntheticHost(url.hostname)) return null;
    if (rawHostname(explicit) !== url.hostname) return null;
    const normalized = url.href.replace(/\/+$/, '');
    if (active.href.replace(/\/+$/, '') !== normalized) return null;
    return normalized;
  } catch {
    return null;
  }
}

export function getBancamigaSyntheticPreviewOrigin(): string | null {
  const configured = apiClient.defaults?.baseURL ?? API_BASE_URL;
  const isDev = (globalThis as { __DEV__?: unknown }).__DEV__ === true;
  return resolveBancamigaSyntheticPreviewOrigin(
    configured,
    process.env.EXPO_PUBLIC_BANCAMIGA_SYNTHETIC_HTTP_ORIGIN,
    isDev,
  );
}

export function safeBancamigaFileName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const base = value.split(/[\\/]/).pop()?.replace(FILE_NAME, '').trim() ?? '';
  if (!base || base.length > 255 || !base.toLowerCase().endsWith('.csv')) return null;
  return base;
}

export function toBancamigaPickedFile(asset: unknown): BancamigaPickedFile | null {
  if (!asset || typeof asset !== 'object') return null;
  const value = asset as { name?: unknown; size?: unknown; uri?: unknown; file?: unknown };
  const name = safeBancamigaFileName(value.name);
  if (!name) return null;
  const browserFile = value.file && typeof value.file === 'object' ? value.file as Blob : null;
  const browserSize = browserFile && Number.isSafeInteger(browserFile.size) ? browserFile.size : -1;
  const pickerSize = Number.isSafeInteger(value.size) && (value.size as number) >= 0 ? value.size as number : -1;
  const size = pickerSize >= 0 ? pickerSize : browserSize;
  return { name, size, uri: typeof value.uri === 'string' ? value.uri : '', browserFile };
}

export function validateBancamigaPickedFile(file: BancamigaPickedFile | null): string | null {
  const name = file ? safeBancamigaFileName(file.name) : null;
  if (!file || !name) return FILE_NAME_ERROR;
  if (file.size !== -1 && (!Number.isSafeInteger(file.size) || file.size < 0)) return FILE_UNREADABLE;
  if (file.size === 0) return FILE_EMPTY;
  if (file.size > BANCAMIGA_PREVIEW_MAX_BYTES) return FILE_TOO_LARGE;
  return null;
}

async function readSessionToken(): Promise<string> {
  try {
    const SecureStore = require('expo-secure-store') as typeof import('expo-secure-store');
    const token = await SecureStore.getItemAsync('accessToken');
    if (!token || !SESSION_TOKEN.test(token)) fail('session', 'Tu sesión no está disponible. Inicia sesión nuevamente.');
    return token;
  } catch (error) {
    if (error instanceof BancamigaPreviewError) throw error;
    fail('session', 'Tu sesión no está disponible. Inicia sesión nuevamente.');
  }
}

function checkScope(scope: BancamigaPreviewScope): string {
  if (!scope || !POSITIVE_ID.test(scope.accountId) || !POSITIVE_ID.test(scope.userId)) {
    fail('invalid_scope', 'El alcance de la cuenta no es válido.');
  }
  const configured = apiClient.defaults?.baseURL ?? API_BASE_URL;
  const current = resolveBancamigaPreviewOrigin(configured);
  if (!current || current !== scope.serverUrl) {
    fail('invalid_origin', 'La dirección del servidor configurada no es válida. No se enviará el archivo.');
  }
  return current;
}

function checkSyntheticScope(scope: BancamigaPreviewScope, isDev: boolean): string {
  if (!scope || !POSITIVE_ID.test(scope.accountId) || !POSITIVE_ID.test(scope.userId)) {
    fail('invalid_scope', 'El alcance de la cuenta no es válido.');
  }
  const configured = apiClient.defaults?.baseURL ?? API_BASE_URL;
  const current = resolveBancamigaSyntheticPreviewOrigin(
    configured,
    process.env.EXPO_PUBLIC_BANCAMIGA_SYNTHETIC_HTTP_ORIGIN,
    isDev,
  );
  if (!current || current !== scope.serverUrl) {
    fail('invalid_origin', 'El origen sintético de desarrollo no está habilitado.');
  }
  return current;
}

function checkFileSize(size: number) {
  if (!Number.isSafeInteger(size) || size < 0) fail('file_unreadable', FILE_UNREADABLE);
  if (size === 0) fail('file_empty', FILE_EMPTY);
  if (size > BANCAMIGA_PREVIEW_MAX_BYTES) fail('file_too_large', FILE_TOO_LARGE);
}

async function prepareFile(pick: BancamigaPickedFile): Promise<{ name: string; entry: Blob }> {
  const name = safeBancamigaFileName(pick?.name);
  if (!name) fail('file_invalid_name', FILE_NAME_ERROR);
  const { Platform } = require('react-native') as typeof import('react-native');
  if (pick.size !== -1) checkFileSize(pick.size);
  if (Platform.OS === 'web') {
    if (!pick.browserFile || typeof pick.browserFile !== 'object') fail('file_unreadable', FILE_UNREADABLE);
    checkFileSize(pick.browserFile.size);
    return { name, entry: pick.browserFile };
  }
  if (typeof pick.uri !== 'string' || !/^(?:file|content):\/\//.test(pick.uri)) {
    fail('file_unreadable', FILE_UNREADABLE);
  }
  try {
    const { File } = require('expo-file-system') as typeof import('expo-file-system');
    const entry = new File(pick.uri);
    if (!entry.exists) fail('file_unreadable', FILE_UNREADABLE);
    checkFileSize(entry.size);
    return { name, entry: entry as unknown as Blob };
  } catch (error) {
    if (error instanceof BancamigaPreviewError) throw error;
    fail('file_unreadable', FILE_UNREADABLE);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const safeInteger = (value: unknown, min = 0): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min ? value : null;

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length <= max ? value : null;
}

function decimal(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 64 && DECIMAL.test(value) ? value : null;
}

function signedDecimal(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 64 && SIGNED_DECIMAL.test(value) ? value : null;
}

function parseRow(value: unknown): BancamigaPreviewRow | null {
  if (!isRecord(value)) return null;
  const line = safeInteger(value.line, 1);
  const reference = text(value.reference, 512);
  const occurredAt = typeof value.occurred_at === 'string' && LOCAL_DATE_TIME.test(value.occurred_at) ? value.occurred_at : null;
  const description = text(value.description, 512);
  const debit = value.debit === null ? null : decimal(value.debit);
  const credit = value.credit === null ? null : decimal(value.credit);
  const balance = signedDecimal(value.balance);
  if (line === null || reference === null || occurredAt === null || description === null || balance === null) return null;
  if (value.debit !== null && debit === null) return null;
  if (value.credit !== null && credit === null) return null;
  return { line, reference, occurred_at: occurredAt, description, debit, credit, balance };
}

function parseCandidate(value: unknown): BancamigaReconciliationCandidate | null {
  if (!isRecord(value)) return null;
  const id = safeInteger(value.id, 1);
  const kind = typeof value.kind === 'string' && CANDIDATE_KINDS.has(value.kind) ? value.kind as BancamigaCandidateKind : null;
  const occurredAt = typeof value.occurred_at === 'string' && ISO_DATE_TIME.test(value.occurred_at) &&
    Number.isFinite(new Date(value.occurred_at).getTime()) ? value.occurred_at : null;
  const amount = decimal(value.amount);
  const currency = text(value.currency, 16);
  if (id === null || kind === null || occurredAt === null || amount === null || currency === null) return null;
  return { id: String(id), kind, occurred_at: occurredAt, amount, currency };
}

function parseReconciliation(
  value: unknown,
  acceptedRows: BancamigaPreviewRow[],
): BancamigaReconciliation | null {
  if (value === undefined || value === null) return null;
  // The comparison is additive: any malformed projection degrades to unavailable
  // without invalidating the bank preview itself.
  if (!isRecord(value) || typeof value.complete !== 'boolean') return null;
  // An incomplete comparison carries no usable suggestion set: never render it as no matches.
  if (!value.complete) return { complete: false, rows: [] };
  if (!Array.isArray(value.rows) || value.rows.length !== acceptedRows.length ||
      value.rows.length > BANCAMIGA_PREVIEW_MAX_ROWS) return null;
  const acceptedLines = new Set(acceptedRows.map(row => row.line));
  const seenLines = new Set<number>();
  const rows: BancamigaReconciliationRow[] = [];
  for (const raw of value.rows) {
    if (!isRecord(raw)) return null;
    const line = safeInteger(raw.line, 1);
    const candidateCount = safeInteger(raw.candidate_count, 0);
    if (line === null || candidateCount === null || candidateCount > BANCAMIGA_PREVIEW_MAX_ROWS ||
        !acceptedLines.has(line) || seenLines.has(line) || !Array.isArray(raw.candidates) ||
        raw.candidates.length !== Math.min(candidateCount, BANCAMIGA_RECONCILIATION_MAX_CANDIDATES)) {
      return null;
    }
    seenLines.add(line);
    const candidates: BancamigaReconciliationCandidate[] = [];
    const seenIds = new Set<string>();
    for (const rawCandidate of raw.candidates) {
      const parsed = parseCandidate(rawCandidate);
      if (!parsed || seenIds.has(parsed.id)) return null;
      seenIds.add(parsed.id);
      candidates.push(parsed);
    }
    rows.push({ line, candidates, candidate_count: candidateCount });
  }
  // Equal lengths plus unique membership means every accepted line is covered exactly once.
  return { complete: true, rows };
}

function parseConfirmedRows(value: unknown): BancamigaConfirmedRow[] {
  if (!Array.isArray(value)) return [];
  const rows: BancamigaConfirmedRow[] = [];
  const seenLines = new Set<number>();
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const line = safeInteger(raw.line, 1);
    const transactionId = safeInteger(raw.transaction_id, 1);
    const status = raw.status === 'created' || raw.status === 'linked' ? raw.status : null;
    if (line === null || transactionId === null || status === null || seenLines.has(line)) continue;
    seenLines.add(line);
    rows.push({ line, status, transactionId: String(transactionId) });
  }
  return rows;
}

function parseIssue(value: unknown): BancamigaPreviewIssue {
  const row = isRecord(value) ? value : {};
  const line = safeInteger(row.line, 1) ?? 0;
  const code = typeof row.code === 'string' && Object.hasOwn(ISSUE_MESSAGES, row.code) ? row.code : 'unknown';
  return { line, code, message: ISSUE_MESSAGES[code] ?? 'La fila se rechazó por un motivo no especificado.' };
}

function parsePreview(value: unknown, requestedAccountId: string): BancamigaPreviewResult {
  if (!isRecord(value) || !isRecord(value.account) || !isRecord(value.file) ||
      !Array.isArray(value.rows) || !Array.isArray(value.issues)) {
    fail('invalid_response', 'El servidor devolvió una vista previa no válida.');
  }
  const accountRaw = value.account;
  const fileRaw = value.file;
  const accountId = String(accountRaw.id ?? '');
  const accountName = text(accountRaw.name, 255);
  const currency = text(accountRaw.currency, 16);
  const fileName = text(fileRaw.name, 255);
  const fileSize = safeInteger(fileRaw.size);
  const encoding = fileRaw.encoding === 'utf-8' || fileRaw.encoding === 'windows-1252' ? fileRaw.encoding : null;
  const dataRows = safeInteger(fileRaw.data_rows);
  const acceptedRows = safeInteger(fileRaw.accepted_rows);
  const rejectedRows = safeInteger(fileRaw.rejected_rows);
  const truncated = typeof fileRaw.truncated === 'boolean' ? fileRaw.truncated : null;
  if (accountId !== requestedAccountId || accountName === null || currency === null || fileName === null ||
      fileSize === null || fileSize > BANCAMIGA_PREVIEW_MAX_BYTES || encoding === null ||
      dataRows === null || acceptedRows === null || rejectedRows === null || truncated === null) {
    fail('invalid_response', 'El servidor devolvió una vista previa no válida.');
  }
  if (value.rows.length > BANCAMIGA_PREVIEW_MAX_ROWS || acceptedRows !== value.rows.length ||
      value.issues.length > BANCAMIGA_PREVIEW_MAX_ISSUES) {
    fail('invalid_response', 'El servidor devolvió una vista previa no válida.');
  }
  const rows: BancamigaPreviewRow[] = [];
  for (const raw of value.rows) {
    const parsed = parseRow(raw);
    if (!parsed) fail('invalid_response', 'El servidor devolvió una vista previa no válida.');
    rows.push(parsed);
  }
  const statementSha256 = typeof value.statement_sha256 === 'string' && STATEMENT_SHA256.test(value.statement_sha256)
    ? value.statement_sha256 : null;
  return {
    statementSha256,
    account: { id: requestedAccountId, name: accountName, currency },
    file: { name: fileName, size: fileSize, encoding, data_rows: dataRows, accepted_rows: acceptedRows, rejected_rows: rejectedRows, truncated },
    rows,
    issues: value.issues.map(parseIssue),
    reconciliation: parseReconciliation(value.reconciliation, rows),
    confirmedRows: parseConfirmedRows(value.confirmed_rows),
  };
}

async function parsePreviewResponse(response: { json: () => Promise<unknown> }, accountId: string) {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    fail('invalid_response', 'El servidor devolvió una vista previa no válida.');
  }
  return parsePreview(payload, accountId);
}

interface PreviewPart {
  name: string;
  value: unknown;
  filename?: string;
}

// The synthetic branch is the only one allowed to skip the real session and account id.
type PreviewAuth = { mode: 'account' } | { mode: 'synthetic' };

async function sendBancamigaPreview(
  scope: BancamigaPreviewScope,
  origin: string,
  auth: PreviewAuth,
  options: { signal?: AbortSignal },
  prepare: () => Promise<PreviewPart> | PreviewPart,
  recheck: () => void,
): Promise<BancamigaPreviewResult> {
  if (options.signal?.aborted) fail('cancelled', 'Vista previa cancelada.');
  const synthetic = auth.mode === 'synthetic';
  const token = synthetic ? null : await readSessionToken();
  const part = await prepare();
  const controller = new AbortController();
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);
  try {
    if (options.signal?.aborted || controller.signal.aborted) fail('cancelled', 'Vista previa cancelada.');
    const { fetch } = require('expo/fetch') as typeof import('expo/fetch');
    const form = new FormData();
    if (part.filename === undefined) {
      form.append(part.name, part.value as Blob);
    } else {
      form.append(part.name, part.value as Blob, part.filename);
    }
    const url = synthetic
      ? `${origin}${SYNTHETIC_PREVIEW_PATH}`
      : `${origin}${ENDPOINTS.BANK_IMPORT.BANCAMIGA_PREVIEW(scope.accountId)}`;
    const response = await fetch(url, {
      method: 'POST',
      body: form,
      headers: token === null
        ? { Accept: 'application/json' }
        : { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      ...(synthetic ? { credentials: 'omit' as const } : {}),
      redirect: 'error',
      signal: controller.signal,
    });
    if (response.url !== url) fail('invalid_response', 'El servidor devolvió una vista previa no válida.');
    if (token !== null) {
      const currentToken = await readSessionToken();
      if (currentToken !== token) fail('session_changed', 'La sesión cambió. Vuelve a leer la vista previa.');
    }
    recheck();

    if (response.status === 200) {
      return await parsePreviewResponse(response, synthetic ? SYNTHETIC_ACCOUNT_ID : scope.accountId);
    }
    if (response.status === 400) {
      let payload: unknown = null;
      try { payload = await response.json(); } catch { payload = null; }
      const code = isRecord(payload) && typeof payload.code === 'string' ? payload.code : '';
      fail('file_error', FILE_ERRORS[code] ?? 'El archivo no se pudo leer.');
    }
    if (response.status === 401 || response.status === 403) fail('auth', 'Tu sesión expiró. Inicia sesión nuevamente.');
    if (response.status === 404) {
      fail('not_found', 'El servidor respondió HTTP 404 para la vista previa. Puede faltar la ruta en el servidor configurado o la cuenta no existe.');
    }
    return fail('http', 'No se pudo obtener la vista previa. Intenta nuevamente.');
  } catch (error) {
    if (error instanceof BancamigaPreviewError) throw error;
    if (controller.signal.aborted) {
      fail('cancelled', options.signal?.aborted ? 'Vista previa cancelada.' : 'La vista previa tardó demasiado. Intenta nuevamente.');
    }
    return fail('network', 'No se pudo contactar al servidor.');
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abort);
  }
}

// Shared verbatim by the confirmation write path so both requests enforce the same origin,
// session and file policy.
export const readBancamigaSessionToken = readSessionToken;
export const prepareBancamigaFile = prepareFile;
export const checkBancamigaScope = checkScope;

function syntheticBytes(): Uint8Array {
  const bytes = new Uint8Array(SYNTHETIC_STATEMENT.length);
  for (let index = 0; index < SYNTHETIC_STATEMENT.length; index += 1) {
    bytes[index] = SYNTHETIC_STATEMENT.charCodeAt(index);
  }
  return bytes;
}

async function prepareSyntheticPart(): Promise<PreviewPart> {
  const { Platform } = require('react-native') as typeof import('react-native');
  if (Platform.OS === 'web') {
    return {
      name: 'file',
      value: new Blob([SYNTHETIC_STATEMENT], { type: 'text/csv' }),
      filename: SYNTHETIC_FILE_NAME,
    };
  }
  return {
    name: 'file',
    value: {
      name: SYNTHETIC_FILE_NAME,
      type: 'text/csv',
      bytes: async () => syntheticBytes(),
    },
  };
}

export async function fetchBancamigaSyntheticPreview(
  scope: BancamigaPreviewScope,
  options: { signal?: AbortSignal } = {},
): Promise<BancamigaPreviewResult> {
  const isDev = (globalThis as { __DEV__?: unknown }).__DEV__ === true;
  const origin = checkSyntheticScope(scope, isDev);
  return sendBancamigaPreview(
    scope,
    origin,
    { mode: 'synthetic' },
    options,
    prepareSyntheticPart,
    () => { checkSyntheticScope(scope, isDev); },
  );
}

export async function fetchBancamigaPreview(
  scope: BancamigaPreviewScope,
  pick: BancamigaPickedFile,
  options: { signal?: AbortSignal } = {},
): Promise<BancamigaPreviewResult> {
  const origin = checkScope(scope);
  return sendBancamigaPreview(
    scope,
    origin,
    { mode: 'account' },
    options,
    async () => {
      const prepared = await prepareFile(pick);
      return { name: 'file', value: prepared.entry, filename: prepared.name };
    },
    () => { checkScope(scope); },
  );
}
