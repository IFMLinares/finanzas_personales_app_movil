// require() instead of import(): in development import() downloads a bundle, and once the file picker has sent
// the app to the background Expo Go answers by reloading, which Android blocks, so the app just closed.
import apiClient from '@/api/apiClient';
import { API_BASE_URL } from '@/api/apiBaseUrl';
import { ENDPOINTS } from '@/constants/Endpoints';
import type { BinanceConfirmationBody, BinanceConfirmationScope } from './binancePendingConfirmation';
import type { P2pConflictDiagnostic } from './binanceP2pConflictReview';
import type { BinanceBankImportConflict } from '@/utils/binanceBankReconciliation';

export type BinanceConnectionState = 'not_linked' | 'pending' | 'verified' | 'error';

export interface BinanceConnection {
  state: BinanceConnectionState;
  public_key: string | null;
  key_type: 'Ed25519';
  last_checked_at: string | null;
}

export interface BinanceDiagnostic {
  ok?: boolean;
  source_status?: string | number;
  [key: string]: unknown;
}

export interface BinanceVerifyResponse {
  connection: BinanceConnection;
  diagnostic: BinanceDiagnostic;
}

export interface BinanceHttpPermission {
  readonly accountId: string;
  readonly serverUrl: string;
  readonly purpose?: 'verification' | 'movement_preview' | 'history_preview';
}

interface BinanceVerifyOptions {
  httpPermission?: BinanceHttpPermission | null;
  signal?: AbortSignal;
}

export interface BinanceUsdAccount {
  id: number;
  name: string;
}

export interface BinanceSyncSettings {
  default_destination_account: number | null;
  import_from: string | null;
  revision: number;
  ledger_currency: string;
  source_asset: 'USDT';
  usd_accounts?: BinanceUsdAccount[];
}

export interface BinancePreviewEvent {
  id: string;
  provider_id: string;
  fingerprint: string;
  source: string;
  kind: 'transfer' | 'expense' | 'review';
  status: 'ready' | 'review' | 'history' | 'consumed';
  selected: false;
  original_asset: string | null;
  source_amount: string | null;
  gross_amount: string | null;
  reported_fee: string | null;
  principal: string | null;
  fee: string | null;
  fiat_currency: string | null;
  fiat_amount: string | null;
  effective_rate: string | null;
  advertised_rate: string | null;
  timestamp: string | null;
  title: string | null;
  destination_account: { id: number; name: string; currency: string } | null;
  reasons: string[];
  history_only: boolean;
  existing_record_status: 'not_checked' | 'no_match' | 'imported' | 'linked' | 'possible_legacy_duplicate';
  // Additive, read-only presentation legs. Never used to derive posting eligibility or amounts.
  display_legs?: BinanceDisplayLeg[] | null;
  // Only present when the backend offers the separate, explicit income flow for this event.
  new_income?: BinanceNewIncome | null;
  // Read-only hint that a Bancamiga-imported income may be this P2P deposit. Such an event is
  // never part of ordinary selection or batch confirmation; it has its own dedicated route.
  bank_import_conflict?: BinanceBankImportConflict | null;
  // Read-only P2P first-seen conflict diagnostic. Optional and backward-compatible.
  // If absent or malformed, the UI shows nothing and works as before.
  first_seen_difference?: P2pConflictDiagnostic | null;
}

export interface BinanceNewIncome {
  amount: string;
  account: { id: number; name: string; currency: string };
  fingerprint: string;
  required_confirmations: ['paid_by_someone_else', 'not_previously_recorded'];
}

export interface BinancePreviewDateRange {
  date_from: string;
  date_to: string;
}

function calendarDateMillis(key: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key.startsWith('0000-')) return NaN;
  // UTC is only a scale for calendar arithmetic, not the provider time window.
  const millis = Date.parse(`${key}T00:00:00Z`);
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === key ? millis : NaN;
}

export function previewDateRangeError({ date_from, date_to }: BinancePreviewDateRange): string | null {
  if (!date_from || !date_to) return 'Selecciona las fechas Desde y Hasta.';
  const span = (calendarDateMillis(date_to) - calendarDateMillis(date_from)) / 86400000;
  if (!Number.isFinite(span)) return 'Selecciona fechas válidas.';
  if (span < 0) return 'Hasta no puede ser anterior a Desde.';
  if (span >= 30) return 'El rango debe estar entre 1 y 30 días.';
  return null;
}

export type BinancePreviewFilter = number | BinancePreviewDateRange;

function previewFilterBody(filter: BinancePreviewFilter): { days: number } | BinancePreviewDateRange {
  if (typeof filter === 'number' && Number.isInteger(filter) && filter >= 1 && filter <= 30) return { days: filter };
  if (filter && typeof filter === 'object') {
    const { date_from, date_to } = filter;
    if (Reflect.ownKeys(filter).length !== 2 ||
        !Object.hasOwn(filter, 'date_from') || !Object.hasOwn(filter, 'date_to') ||
        typeof date_from !== 'string' || typeof date_to !== 'string') {
      throw new BinanceServiceError('El rango de fechas no es válido.', 400);
    }
    const error = previewDateRangeError({ date_from, date_to });
    if (error) throw new BinanceServiceError(error, 400);
    return { date_from, date_to };
  }
  throw new BinanceServiceError('El rango de días no es válido.', 400);
}

interface BinanceRecordAccount { id: number; name: string; currency: string }

export interface BinanceDisplayLeg {
  direction: 'debit' | 'credit';
  amount: string;
  currency: string;
}

export interface BinanceExistingRecord {
  transaction_id: number;
  fingerprint: string;
  title: string | null;
  // IN is an existing income record; it links like any other review candidate and never posts.
  type: 'TR' | 'EX' | 'IN';
  occurred_at: string;
  source_account: BinanceRecordAccount;
  destination_account: BinanceRecordAccount | null;
  source_amount: string;
  destination_amount: string | null;
  reasons: string[];
}

function positiveId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
}

function recordAccount(value: unknown): value is BinanceRecordAccount {
  if (!value || typeof value !== 'object') return false;
  const account = value as BinanceRecordAccount;
  return positiveId(account.id) && typeof account.name === 'string' && typeof account.currency === 'string';
}

const decimalString = (value: unknown) => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value);

const displayCurrency = (value: unknown) => typeof value === 'string' && /^[A-Z0-9]{2,12}$/.test(value);

// The backend owns `display_legs`: an additive, read-only presentation fact for movements that
// this app cannot post (verified incoming Pay, trusted BUY legs). Anything outside the exact
// shape is ignored instead of guessed, and it never widens posting eligibility or amounts.
export function binanceDisplayLegs(event: { display_legs?: unknown } | null | undefined): BinanceDisplayLeg[] | null {
  const legs = event?.display_legs;
  if (!Array.isArray(legs) || legs.length < 1 || legs.length > 2) return null;
  const parsed: BinanceDisplayLeg[] = [];
  for (const leg of legs) {
    if (!leg || typeof leg !== 'object' || Array.isArray(leg)) return null;
    const row = leg as Record<string, unknown>;
    if (Reflect.ownKeys(row).length !== 3 || !Object.hasOwn(row, 'direction') ||
        !Object.hasOwn(row, 'amount') || !Object.hasOwn(row, 'currency')) return null;
    if ((row.direction !== 'debit' && row.direction !== 'credit') || !decimalString(row.amount) ||
        !/[1-9]/.test(row.amount as string) || !displayCurrency(row.currency)) return null;
    parsed.push({ direction: row.direction, amount: row.amount as string, currency: row.currency as string });
  }
  return parsed;
}

function existingRecord(value: unknown, accountId: string, isFingerprint: (value: unknown) => boolean): value is BinanceExistingRecord {
  if (!value || typeof value !== 'object') return false;
  const row = value as BinanceExistingRecord;
  return positiveId(row.transaction_id) && isFingerprint(row.fingerprint) && (row.title === null || typeof row.title === 'string') &&
    typeof row.occurred_at === 'string' && Number.isFinite(Date.parse(row.occurred_at)) && recordAccount(row.source_account) &&
    String(row.source_account.id) === accountId && decimalString(row.source_amount) &&
    ((row.type === 'TR' && recordAccount(row.destination_account) && decimalString(row.destination_amount)) ||
      ((row.type === 'EX' || row.type === 'IN') && row.destination_account === null && row.destination_amount === null)) &&
    Array.isArray(row.reasons) && row.reasons.every(reason => typeof reason === 'string');
}

// The income endpoint is intentionally separate from preview, selection and batch confirmation.
const binanceIncomePath = (accountId: string, eventId: string) =>
  `/binance/accounts/${accountId}/sync/events/${eventId}/income/`;

// Dedicated bank-first route: read-only plan and one explicit conversion. It never posts a
// P2P deposit and never previews a bank balance effect.
const bankReconciliationPath = (accountId: string, eventId: string) =>
  `/binance/accounts/${accountId}/sync/events/${eventId}/bank-reconciliation/`;

const resolutionPath = (accountId: string, eventId: string, step: 'preview' | 'confirm') =>
  `/binance/accounts/${accountId}/sync/events/${eventId}/resolution/${step}/`;

export type BinanceIncomeResult = 'created' | 'already_consumed' | 'stale' | 'unverified';

const incomeAmount = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+\.\d{4}$/.test(value) && /[1-9]/.test(value);

// The backend owns posting eligibility. This validates the exact additive shape before the UI
// offers anything, and never falls back to the event-level fingerprint or amount.
export function binanceNewIncome(event: { new_income?: unknown } | null | undefined): BinanceNewIncome | null {
  const value = event?.new_income;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Reflect.ownKeys(row).length !== 4 || !Object.hasOwn(row, 'amount') || !Object.hasOwn(row, 'account') ||
      !Object.hasOwn(row, 'fingerprint') || !Object.hasOwn(row, 'required_confirmations') ||
      !incomeAmount(row.amount) || !recordAccount(row.account)) return null;
  const confirmations = row.required_confirmations;
  if (typeof row.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(row.fingerprint) || !Array.isArray(confirmations) ||
      confirmations.length !== 2 || confirmations[0] !== 'paid_by_someone_else' ||
      confirmations[1] !== 'not_previously_recorded') return null;
  return { amount: row.amount, account: row.account as BinanceNewIncome['account'],
    fingerprint: row.fingerprint, required_confirmations: ['paid_by_someone_else', 'not_previously_recorded'] };
}

// Like confirmation, use the exact backend and verified session token, never the shared auto-refresh transport.
async function associationRequest(scope: BinanceConfirmationScope, permission: BinanceHttpPermission | null,
  signal: AbortSignal, path: string, body?: object,
  purpose: 'movement_preview' | 'history_preview' = 'movement_preview',
  incomeResponse = false,
  resolution?: { idempotencyKey?: string; onDispatch?: () => void }): Promise<{ status: number; payload: unknown }> {
  const check = () => {
    checkConfirmationScope(scope);
    if (signal.aborted || authorizeBinanceRequest(scope.accountId, permission, purpose) !== scope.serverUrl) {
      throw new Error('Review scope changed');
    }
  };
  check();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, 20_000);
  try {
    const { readConfirmationSessionToken } = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    const { fetch } = require('expo/fetch') as typeof import('expo/fetch');
    const token = await readConfirmationSessionToken();
    const checkSession = async () => {
      if (await readConfirmationSessionToken() !== token || controller.signal.aborted) throw new Error('Review session changed');
      check();
    };
    check();
    if (controller.signal.aborted) throw new Error('Review cancelled');
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
    const options = { signal: controller.signal, redirect: 'error' as const, headers };
    const identityUrl = `${scope.serverUrl}${ENDPOINTS.AUTH.ME}`;
    const identity = await fetch(identityUrl, options);
    if (identity.url !== identityUrl || identity.status !== 200 ||
        binanceConfirmationUserId((await identity.json())?.id) !== scope.userId) throw new Error('Review identity changed');
    await checkSession();
    check();
    if (controller.signal.aborted) throw new Error('Review cancelled');
    const url = `${scope.serverUrl}${path}`;
    resolution?.onDispatch?.();
    const response = await fetch(url, body ? { ...options, method: 'POST', body: JSON.stringify(body),
      headers: { ...headers, 'Content-Type': 'application/json',
        ...(resolution?.idempotencyKey ? { 'Idempotency-Key': resolution.idempotencyKey } : {}) } } : options);
    if (response.url !== url) throw new Error('Review backend changed');
    // Legacy candidates/association parsing stays byte-for-byte unchanged: a 200 body is
    // required and propagates JSON errors, any other status keeps a null payload. Only the
    // separate income flow opts in to reading its 201 receipt or 409 conflict reason.
    let payload: unknown = null;
    if (response.status === 200) payload = await response.json();
    else if ((incomeResponse && (response.status === 201 || response.status === 409)) ||
        (resolution && [400, 404, 409, 502, 503].includes(response.status))) {
      payload = await response.json().catch(() => null);
    }
    await checkSession();
    return { status: response.status, payload };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}

const associations = new Set<string>();
const incomes = new Set<string>();
const conversions = new Set<string>();

export interface BinanceMovementPreview {
  settings: BinanceSyncSettings;
  events: BinancePreviewEvent[];
  balances: { source: string; asset: string; free: string; classification: string; [key: string]: string }[];
  history_complete: false;
  warnings: string[];
}

function validSyncSettings(value: unknown): value is BinanceSyncSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as BinanceSyncSettings;
  const validUsdAccounts = row.usd_accounts === undefined || Array.isArray(row.usd_accounts);
  return (row.default_destination_account === null || positiveId(row.default_destination_account)) &&
    (row.import_from === null || (typeof row.import_from === 'string' && Number.isFinite(Date.parse(row.import_from)))) &&
    typeof row.revision === 'number' && Number.isSafeInteger(row.revision) && row.revision >= 0 &&
    typeof row.ledger_currency === 'string' && row.source_asset === 'USDT' && validUsdAccounts;
}

function validHistoryPreview(value: unknown): value is BinanceMovementPreview {
  if (!value || typeof value !== 'object') return false;
  const preview = value as BinanceMovementPreview;
  return validSyncSettings(preview.settings) && Array.isArray(preview.events) &&
    Array.isArray(preview.balances) && Array.isArray(preview.warnings) && preview.history_complete === false;
}

export interface BinancePreviewAccount {
  id: string | number;
  name: string;
  currency_detail: { code: string };
}

export type BinanceConfirmationResult = 'confirmed' | 'rejected' | 'pending' | 'conflict';

const confirming = new Set<string>();
const confirmationRejections = new Set([
  'connection_not_verified', 'stale_settings', 'stale_preview', 'event_not_eligible', 'already_consumed',
]);

export function binanceConfirmationUserId(id: unknown): string | null {
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  const value = String(id);
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? value : null;
}

function checkConfirmationScope(scope: BinanceConfirmationScope) {
  if (binanceConfirmationUserId(scope.accountId) !== scope.accountId ||
      binanceConfirmationUserId(scope.userId) !== scope.userId || scope.serverUrl !== getBinanceServerUrl()) {
    throw new Error('Invalid confirmation scope');
  }
}

function matchesReceipt(payload: unknown, body: BinanceConfirmationBody, isUuid: (value: unknown) => boolean): boolean {
  if (!payload || typeof payload !== 'object' || Object.keys(payload).length !== 3) return false;
  const receipt = payload as { receipt_id: unknown; settings_revision: unknown; events: unknown };
  if (typeof receipt.receipt_id !== 'string' || !receipt.receipt_id.trim() || receipt.settings_revision !== body.settings_revision ||
      !Array.isArray(receipt.events) || receipt.events.length !== body.events.length) return false;
  const ids = new Set(body.events.map(event => event.id));
  const transactionIds = new Set<number>();
  return receipt.events.every(event => {
    if (!event || typeof event !== 'object' || Object.keys(event).length !== 2 || !isUuid(event.id) ||
        !Number.isSafeInteger(event.transaction_id) || event.transaction_id <= 0 || !ids.delete(event.id) ||
        transactionIds.has(event.transaction_id)) return false;
    transactionIds.add(event.transaction_id);
    return true;
  });
}

export interface BinanceError extends Error {
  status?: number;
  connection?: BinanceConnection;
}

const SAFE_MESSAGES: Record<number, string> = {
  400: 'La solicitud no es válida. Revisa la clave de API e intenta nuevamente.',
  404: 'Cuenta no encontrada.',
  409: 'La conexión ya existe.',
  502: 'Binance no respondió correctamente. Revisa el estado de la clave de API.',
  503: 'La encriptación del servidor no está configurada.',
};

function validateAccountId(id: unknown): string {
  if (typeof id === 'string') {
    if (!/^\d+$/.test(id)) {
      throw new BinanceServiceError('El identificador de cuenta no es válido.', 400);
    }
    const numeric = Number(id);
    if (numeric <= 0 || numeric > Number.MAX_SAFE_INTEGER) {
      throw new BinanceServiceError('El identificador de cuenta no es válido.', 400);
    }
    return id;
  }

  if (typeof id === 'number') {
    if (!Number.isInteger(id) || id <= 0 || id > Number.MAX_SAFE_INTEGER) {
      throw new BinanceServiceError('El identificador de cuenta no es válido.', 400);
    }
    return String(id);
  }

  throw new BinanceServiceError('El identificador de cuenta no es válido.', 400);
}

function validateApiKey(key: unknown): string {
  if (typeof key !== 'string' || key.trim().length === 0) {
    throw new BinanceServiceError('La clave de API no es válida.', 400);
  }
  return key.trim();
}

export function getBinanceServerUrl(): string | null {
  const configured = apiClient.defaults?.baseURL ?? API_BASE_URL;
  if (typeof configured !== 'string') return null;
  try {
    const url = new URL(configured);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      return null;
    }
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function authorizeBinanceRequest(accountId: string, permission?: BinanceHttpPermission | null,
  purpose: 'verification' | 'movement_preview' | 'history_preview' = 'verification'): string {
  const serverUrl = getBinanceServerUrl();
  if (serverUrl?.startsWith('https://')) return serverUrl;
  if (serverUrl?.startsWith('http://') && permission?.accountId === accountId && permission.serverUrl === serverUrl &&
      (purpose === 'verification' ? (permission.purpose === undefined || permission.purpose === purpose) : permission.purpose === purpose)) {
    return serverUrl;
  }
  throw new BinanceServiceError(
    'La conexión requiere HTTPS o que actives el permiso HTTP para esta prueba. No se envió la clave de API.',
    400
  );
}

export function isBinanceError(error: unknown): error is BinanceError {
  return error instanceof BinanceServiceError;
}

class BinanceServiceError extends Error implements BinanceError {
  status?: number;
  connection?: BinanceConnection;

  constructor(message: string, status?: number, connection?: BinanceConnection) {
    super(message);
    this.name = 'BinanceServiceError';
    this.status = status;
    this.connection = connection;
  }
}

function isValidConnectionState(state: unknown): state is BinanceConnectionState {
  return state === 'not_linked' || state === 'pending' || state === 'verified' || state === 'error';
}

function sanitizeConnection(data: unknown): BinanceConnection | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const raw = data as Record<string, unknown>;
  const state = raw.state;
  if (!isValidConnectionState(state)) return undefined;

  const publicKey = typeof raw.public_key === 'string' ? raw.public_key : null;
  const keyType = raw.key_type === 'Ed25519' ? 'Ed25519' : 'Ed25519';
  const lastChecked = typeof raw.last_checked_at === 'string' ? raw.last_checked_at : null;

  return {
    state,
    public_key: publicKey,
    key_type: keyType,
    last_checked_at: lastChecked,
  };
}

function sanitizeDiagnostic(data: unknown): BinanceDiagnostic | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const raw = data as Record<string, unknown>;
  const diagnostic: BinanceDiagnostic = {};
  if (typeof raw.ok === 'boolean') diagnostic.ok = raw.ok;
  if (typeof raw.source_status === 'string' || typeof raw.source_status === 'number') {
    diagnostic.source_status = raw.source_status;
  }
  return diagnostic;
}

function sanitizeError(error: unknown): BinanceError {
  if (error instanceof BinanceServiceError) {
    return error;
  }

  const axiosError = error as {
    response?: { status?: number; data?: { detail?: string; connection?: unknown; diagnostic?: unknown } };
    config?: unknown;
    message?: string;
  } | undefined;

  if (axiosError?.response) {
    const status = axiosError.response.status ?? 500;
    const data = axiosError.response.data || {};
    const safeConnection = status === 502 ? sanitizeConnection(data.connection) : undefined;
    const safeDiagnostic = status === 502 ? sanitizeDiagnostic(data.diagnostic) : undefined;

    if (status === 502) {
      return new BinanceServiceError(
        data.detail === 'outbound_policy_blocked'
          ? 'El entorno del servidor bloqueó las consultas a Binance. No se pudo realizar la verificación.'
          : SAFE_MESSAGES[502],
        502,
        safeConnection || { state: 'error', public_key: null, key_type: 'Ed25519', last_checked_at: null }
      );
    }

    const message = SAFE_MESSAGES[status] || 'Error inesperado del servidor.';
    return new BinanceServiceError(message, status);
  }

  return new BinanceServiceError('No se pudo contactar al servidor. Verifica tu conexión.', undefined);
}

class BinanceService {
  async getConnection(accountId: string | number): Promise<BinanceConnection> {
    const id = validateAccountId(accountId);
    try {
      const response = await apiClient.request<BinanceConnection>({
        method: 'GET',
        url: ENDPOINTS.BINANCE.CONNECTION(id),
      });
      return response.data;
    } catch (error) {
      throw sanitizeError(error);
    }
  }

  async createConnection(accountId: string | number): Promise<BinanceConnection> {
    const id = validateAccountId(accountId);
    try {
      const response = await apiClient.request<BinanceConnection>({
        method: 'POST',
        url: ENDPOINTS.BINANCE.CONNECTION(id),
        data: {},
      });
      return response.data;
    } catch (error) {
      throw sanitizeError(error);
    }
  }

  async verifyConnection(accountId: string | number, apiKey: string, options?: BinanceVerifyOptions): Promise<BinanceVerifyResponse> {
    const id = validateAccountId(accountId);
    const key = validateApiKey(apiKey);
    const baseURL = authorizeBinanceRequest(id, options?.httpPermission);
    try {
      const response = await apiClient.request<BinanceVerifyResponse>({
        baseURL,
        signal: options?.signal,
        method: 'POST',
        url: ENDPOINTS.BINANCE.VERIFY(id),
        data: { api_key: key },
      });
      return response.data;
    } catch (error) {
      throw sanitizeError(error);
    }
  }

  async getSyncSettings(accountId: string | number, permission?: BinanceHttpPermission | null, signal?: AbortSignal): Promise<BinanceSyncSettings> {
    const id = validateAccountId(accountId);
    try {
      const baseURL = authorizeBinanceRequest(id, permission, 'movement_preview');
      const response = await apiClient.request<BinanceSyncSettings>({
        baseURL, signal, method: 'GET', url: ENDPOINTS.BINANCE.SYNC_SETTINGS(id),
      });
      return response.data;
    } catch (error) { throw sanitizeError(error); }
  }

  async getPreviewAccounts(accountId: string | number, permission?: BinanceHttpPermission | null, signal?: AbortSignal): Promise<BinancePreviewAccount[]> {
    const id = validateAccountId(accountId);
    try {
      const baseURL = authorizeBinanceRequest(id, permission, 'movement_preview');
      const response = await apiClient.request<BinancePreviewAccount[]>({
        baseURL, signal, method: 'GET', url: ENDPOINTS.FINANCE.ACCOUNTS,
      });
      return Array.isArray(response.data) ? response.data : [];
    } catch (error) { throw sanitizeError(error); }
  }

  async saveSyncSettings(accountId: string | number, data: { default_destination_account?: number | null; import_from?: string | null; start_now?: true }, permission?: BinanceHttpPermission | null, signal?: AbortSignal): Promise<BinanceSyncSettings> {
    const id = validateAccountId(accountId);
    try {
      const baseURL = authorizeBinanceRequest(id, permission, 'movement_preview');
      const response = await apiClient.request<BinanceSyncSettings>({
        baseURL, signal, method: 'PATCH', url: ENDPOINTS.BINANCE.SYNC_SETTINGS(id), data,
      });
      return response.data;
    } catch (error) { throw sanitizeError(error); }
  }

  async previewMovements(accountId: string | number, filter: BinancePreviewFilter, permission?: BinanceHttpPermission | null, signal?: AbortSignal,
    purpose: 'movement_preview' | 'history_preview' = 'movement_preview'): Promise<BinanceMovementPreview> {
    const id = validateAccountId(accountId);
    const data = previewFilterBody(filter);
    try {
      const baseURL = authorizeBinanceRequest(id, permission, purpose);
      const response = await apiClient.request<BinanceMovementPreview>({
        baseURL, signal, method: 'POST', url: ENDPOINTS.BINANCE.SYNC_PREVIEW(id), data,
      });
      return response.data;
    } catch (error) { throw sanitizeError(error); }
  }

  // Saved-consent History HTTP reads settings through the same pinned session/user/origin
  // transport as confirmation, never the shared auto-refresh Axios client.
  async getHistoryHttpSettings(scope: BinanceConfirmationScope, permission: BinanceHttpPermission,
    signal: AbortSignal): Promise<BinanceSyncSettings> {
    const { status, payload } = await associationRequest(scope, permission, signal,
      ENDPOINTS.BINANCE.SYNC_SETTINGS(scope.accountId), undefined, 'history_preview');
    if (status !== 200 || !validSyncSettings(payload)) throw new Error('History settings unavailable');
    return payload;
  }

  async previewHistoryHttpMovements(scope: BinanceConfirmationScope, filter: BinancePreviewFilter,
    permission: BinanceHttpPermission, signal: AbortSignal): Promise<BinanceMovementPreview> {
    const data = previewFilterBody(filter);
    const { status, payload } = await associationRequest(scope, permission, signal,
      ENDPOINTS.BINANCE.SYNC_PREVIEW(scope.accountId), data, 'history_preview');
    if (status !== 200 || !validHistoryPreview(payload)) throw new Error('History preview unavailable');
    return payload;
  }

  async getExistingRecords(scope: BinanceConfirmationScope, eventId: string, permission: BinanceHttpPermission | null,
    signal: AbortSignal, purpose: 'movement_preview' | 'history_preview' = 'movement_preview'): Promise<{ fingerprint: string; candidates: BinanceExistingRecord[] } | null> {
    const { isConfirmationId, isPreviewFingerprint } = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    if (!isConfirmationId(eventId)) throw new Error('Invalid event ID');
    const { status, payload } = await associationRequest(scope, permission, signal,
      ENDPOINTS.BINANCE.SYNC_CANDIDATES(scope.accountId, eventId), undefined, purpose);
    if (status === 404 || status === 409) return null;
    if (status !== 200 || !payload || typeof payload !== 'object') throw new Error('Invalid candidates response');
    const result = payload as { event_id: unknown; fingerprint: unknown; candidates: unknown };
    if (result.event_id !== eventId || !isPreviewFingerprint(result.fingerprint) || !Array.isArray(result.candidates) ||
        result.candidates.length > 10 || !result.candidates.every(row => existingRecord(row, scope.accountId, isPreviewFingerprint)) ||
        new Set(result.candidates.map(row => row.transaction_id)).size !== result.candidates.length) throw new Error('Invalid candidates response');
    return { fingerprint: result.fingerprint, candidates: result.candidates };
  }

  async refreshAssociationPreview(scope: BinanceConfirmationScope, filter: BinancePreviewFilter, permission: BinanceHttpPermission | null,
    signal: AbortSignal): Promise<BinanceMovementPreview> {
    const data = previewFilterBody(filter);
    const { status, payload } = await associationRequest(scope, permission, signal, ENDPOINTS.BINANCE.SYNC_PREVIEW(scope.accountId), data);
    if (status !== 200 || !payload || typeof payload !== 'object') throw new Error('Review preview unavailable');
    const preview = payload as BinanceMovementPreview;
    if (!preview.settings || !Array.isArray(preview.events) || !Array.isArray(preview.balances) || !Array.isArray(preview.warnings)) {
      throw new Error('Invalid review preview');
    }
    return preview;
  }

  async associateExistingRecord(scope: BinanceConfirmationScope, event: BinancePreviewEvent, candidate: BinanceExistingRecord,
    permission: BinanceHttpPermission | null, signal: AbortSignal,
    purpose: 'movement_preview' | 'history_preview' = 'movement_preview'): Promise<'linked' | 'stale' | 'unverified'> {
    const { isConfirmationId, isPreviewFingerprint } = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    if (!isConfirmationId(event.id) || !isPreviewFingerprint(event.fingerprint) || !existingRecord(candidate, scope.accountId, isPreviewFingerprint) ||
        event.status === 'consumed' || event.existing_record_status === 'linked' || event.existing_record_status === 'imported') {
      throw new Error('Invalid association intent');
    }
    const key = JSON.stringify([scope.userId, scope.serverUrl, scope.accountId, event.id]);
    if (associations.has(key)) throw new Error('Association already running');
    associations.add(key);
    try {
      const { status, payload } = await associationRequest(scope, permission, signal, ENDPOINTS.BINANCE.SYNC_ASSOCIATION(scope.accountId, event.id),
        { fingerprint: event.fingerprint, transaction_id: candidate.transaction_id, transaction_fingerprint: candidate.fingerprint }, purpose);
      if (status === 404 || status === 409) return 'stale';
      const result = payload as { event_id?: unknown; transaction_id?: unknown; status?: unknown } | null;
      return status === 200 && result?.event_id === event.id && result.transaction_id === candidate.transaction_id && result.status === 'linked'
        ? 'linked' : 'unverified';
    } finally {
      associations.delete(key);
    }
  }

  // The dedicated bank-first plan is read-only and shares the pinned confirmation transport.
  async getBankReconciliation(scope: BinanceConfirmationScope, eventId: string,
    permission: BinanceHttpPermission | null, signal: AbortSignal,
    purpose: 'movement_preview' | 'history_preview' = 'movement_preview'): Promise<{ status: number; payload: unknown }> {
    const { isConfirmationId } = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    if (!isConfirmationId(eventId)) throw new Error('Invalid event ID');
    return associationRequest(scope, permission, signal, bankReconciliationPath(scope.accountId, eventId), undefined, purpose);
  }

  // One explicit conversion with the exact plan and candidate fingerprints. A repeated tap or
  // a second caller for the same event is refused while the first request is in flight.
  async convertBankReconciliation(scope: BinanceConfirmationScope, eventId: string, body: object,
    permission: BinanceHttpPermission | null, signal: AbortSignal,
    purpose: 'movement_preview' | 'history_preview' = 'movement_preview'): Promise<{ status: number; payload: unknown }> {
    const { isConfirmationId } = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    if (!isConfirmationId(eventId)) throw new Error('Invalid event ID');
    const key = JSON.stringify([scope.userId, scope.serverUrl, scope.accountId, eventId]);
    if (conversions.has(key)) throw new Error('Conversion already running');
    conversions.add(key);
    try {
      return await associationRequest(scope, permission, signal, bankReconciliationPath(scope.accountId, eventId), body, purpose);
    } finally {
      conversions.delete(key);
    }
  }

  async previewP2pResolution(scope: BinanceConfirmationScope, eventId: string,
    permission: BinanceHttpPermission | null, signal: AbortSignal,
    purpose: 'movement_preview' | 'history_preview' = 'movement_preview'): Promise<{ status: number; payload: unknown }> {
    const { isConfirmationId } = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    if (!isConfirmationId(eventId)) throw new Error('Invalid event ID');
    return associationRequest(scope, permission, signal, resolutionPath(scope.accountId, eventId, 'preview'), {},
      purpose, false, {});
  }

  async confirmP2pResolution(scope: BinanceConfirmationScope, eventId: string, body: object, idempotencyKey: string,
    permission: BinanceHttpPermission | null, signal: AbortSignal,
    purpose: 'movement_preview' | 'history_preview' = 'movement_preview',
    onDispatch?: () => void): Promise<{ status: number; payload: unknown }> {
    const { isConfirmationId } = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    if (!isConfirmationId(eventId)) throw new Error('Invalid event ID');
    return associationRequest(scope, permission, signal, resolutionPath(scope.accountId, eventId, 'confirm'), body,
      purpose, false, { idempotencyKey, onDispatch });
  }

  // One explicit verified Pay credit. Never part of selection or batch confirmation.
  async registerNewIncome(scope: BinanceConfirmationScope, event: BinancePreviewEvent,
    permission: BinanceHttpPermission | null, signal: AbortSignal,
    purpose: 'movement_preview' | 'history_preview' = 'movement_preview'): Promise<BinanceIncomeResult> {
    const { isConfirmationId, isPreviewFingerprint } = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    const income = binanceNewIncome(event);
    if (!isConfirmationId(event.id) || !isPreviewFingerprint(event.fingerprint) || !income ||
        !isPreviewFingerprint(income.fingerprint) || event.status === 'consumed' ||
        event.existing_record_status === 'linked' || event.existing_record_status === 'imported') {
      throw new Error('Invalid income intent');
    }
    const key = JSON.stringify([scope.userId, scope.serverUrl, scope.accountId, event.id]);
    if (incomes.has(key)) throw new Error('Income already running');
    incomes.add(key);
    try {
      const { status, payload } = await associationRequest(scope, permission, signal,
        binanceIncomePath(scope.accountId, event.id),
        { fingerprint: income.fingerprint, paid_by_someone_else: true, not_previously_recorded: true }, purpose, true);
      if (status === 409) {
        const detail = payload && typeof payload === 'object' ? (payload as { detail?: unknown }).detail : null;
        return detail === 'already_consumed' ? 'already_consumed' : 'stale';
      }
      if (status !== 201) return 'unverified';
      const result = payload as { event_id?: unknown; transaction_id?: unknown; status?: unknown } | null;
      return result?.event_id === event.id && Number.isSafeInteger(result.transaction_id) && (result.transaction_id as number) > 0 &&
        result.status === 'created' ? 'created' : 'unverified';
    } finally {
      incomes.delete(key);
    }
  }

  async hasPendingConfirmation(scope: BinanceConfirmationScope): Promise<boolean> {
    checkConfirmationScope(scope);
    const { readPendingConfirmation } = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    return (await readPendingConfirmation(scope)) !== null;
  }

  // A null body is an explicit retry. A new selection cannot overwrite an unresolved intent.
  async confirmMovements(scope: BinanceConfirmationScope, body: BinanceConfirmationBody | null,
    permission: BinanceHttpPermission | null, signal: AbortSignal,
    purpose: 'movement_preview' | 'history_preview' = 'movement_preview'): Promise<BinanceConfirmationResult> {
    const durable = require('./binancePendingConfirmation') as typeof import('./binancePendingConfirmation');
    const check = () => {
      checkConfirmationScope(scope);
      if (signal.aborted || authorizeBinanceRequest(scope.accountId, permission, purpose) !== scope.serverUrl) {
        throw new Error('Confirmation scope changed');
      }
    };
    check();
    const key = durable.confirmationStorageKey(scope);
    if (confirming.has(key)) throw new Error('Confirmation already running');
    confirming.add(key);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(cancel, 20_000);
    try {
      let pending = await durable.readPendingConfirmation(scope);
      if (pending && body !== null) return 'pending';
      if (!pending && body === null) throw new Error('No pending confirmation');
      const serialized = body && durable.serializeConfirmation(body);
      const { fetch } = require('expo/fetch') as typeof import('expo/fetch');
      const token = await durable.readConfirmationSessionToken();
      check();
      const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
      const options = { signal: controller.signal, redirect: 'error' as const, headers };
      // Verify the identity at this exact backend using the very token the POST will use.
      // No shared Axios interceptors, token refresh, or automatic replays on this transport.
      const identityUrl = `${scope.serverUrl}${ENDPOINTS.AUTH.ME}`;
      const identity = await fetch(identityUrl, options);
      if (identity.status !== 200 || identity.url !== identityUrl ||
          binanceConfirmationUserId((await identity.json())?.id) !== scope.userId) throw new Error('Confirmation identity changed');
      check();
      if (controller.signal.aborted) throw new Error('Confirmation cancelled');
      if (!pending && serialized) {
        pending = await durable.makePendingConfirmation(serialized);
        check();
        if (controller.signal.aborted) throw new Error('Confirmation cancelled');
        await durable.writePendingConfirmation(scope, pending);
      }
      if (!pending || await durable.readConfirmationSessionToken() !== token) throw new Error('Confirmation session changed');
      check();
      if (controller.signal.aborted) throw new Error('Confirmation cancelled');
      const target = `${scope.serverUrl}${ENDPOINTS.BINANCE.SYNC_CONFIRM(scope.accountId)}`;
      try {
        const response = await fetch(target, { ...options, method: 'POST', body: pending.body,
          headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': pending.key } });
        if (response.url !== target || controller.signal.aborted) return 'pending';
        const payload = await response.json();
        if (controller.signal.aborted) return 'pending';
        const definitive = payload && typeof payload === 'object' && Object.keys(payload).length === 1 && typeof payload.detail === 'string';
        if (response.status === 409 && definitive && payload.detail === 'idempotency_conflict') return 'conflict';
        const confirmed = response.status === 200 && matchesReceipt(payload, JSON.parse(pending.body), durable.isConfirmationId);
        const rejected = definitive && ((response.status === 400 && payload.detail === 'invalid_request') ||
          (response.status === 409 && confirmationRejections.has(payload.detail)));
        if (!confirmed && !rejected) return 'pending';
        await durable.writePendingConfirmation(scope, null);
        return confirmed ? 'confirmed' : 'rejected';
      } catch {
        return 'pending';
      }
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      confirming.delete(key);
    }
  }

  async disconnect(accountId: string | number): Promise<void> {
    const id = validateAccountId(accountId);
    try {
      await apiClient.request({
        method: 'DELETE',
        url: ENDPOINTS.BINANCE.CONNECTION(id),
      });
    } catch (error) {
      throw sanitizeError(error);
    }
  }
}

export const binanceService = new BinanceService();
export default binanceService;
