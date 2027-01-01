import * as SecureStore from 'expo-secure-store';
import { authorizeBinanceRequest, binanceService, type BinanceHttpPermission } from './binanceService';
import { isConfirmationId, isConfirmationRevision, isPositiveInteger, makePendingConfirmation,
  type BinanceConfirmationScope, type PendingBinanceConfirmation } from './binancePendingConfirmation';
import { p2pFieldLabel } from './binanceP2pConflictReview';

type Purpose = 'movement_preview' | 'history_preview';

export interface ResolutionProposal {
  source_amount: string;
  source_currency: string;
  fiat_amount: string;
  fiat_currency: string;
  fee: string;
  effective_rate: string | null;
  timestamp: string;
  destination_account: { id: number; name: string; currency: string } | null;
}

export interface ResolutionDifference {
  field: string;
  first_seen: string | null;
  current: string | null;
}

export interface ResolutionCandidate {
  // `transfer` and `bank_income` can be linked; a newer server may send kinds this app does not know.
  kind: string;
  transaction_id: number;
  transaction_fingerprint: string;
  title: string | null;
  date: string;
  amount: string;
  currency: string;
  destination_amount: string | null;
  destination_currency: string | null;
}

export interface ResolutionPreview {
  // Null when Binance returned no single row for the order; nothing can be registered or linked.
  fingerprint: string | null;
  settings_revision: number;
  proposal: ResolutionProposal | null;
  differences: ResolutionDifference[];
  can_register: boolean;
  blockers: string[];
  candidates: ResolutionCandidate[];
}

export type ResolutionBody = { fingerprint: string; settings_revision: number } & (
  { action: 'register'; acknowledged_candidates: number[] } |
  { action: 'link'; transaction_id: number; transaction_fingerprint: string; acknowledged_candidates?: number[] });

export type ResolutionResult =
  | { status: 'done'; action: ResolutionBody['action'] }
  | { status: 'rejected'; code: string }
  | { status: 'uncertain'; code?: string };

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const decimal = (value: unknown): value is string => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value);
const currency = (value: unknown): value is string => typeof value === 'string' && /^[A-Z0-9]{2,12}$/.test(value);
const instant = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const scalar = (value: unknown): value is string | null => value === null || typeof value === 'string';

function proposal(value: unknown, registrable: boolean): value is ResolutionProposal {
  if (!record(value)) return false;
  const destination = value.destination_account;
  return decimal(value.source_amount) && currency(value.source_currency) && decimal(value.fiat_amount) &&
    currency(value.fiat_currency) && decimal(value.fee) && instant(value.timestamp) &&
    (decimal(value.effective_rate) || (!registrable && value.effective_rate === null)) &&
    ((record(destination) && isPositiveInteger(destination.id) && typeof destination.name === 'string' &&
      currency(destination.currency)) || (!registrable && destination === null));
}

const difference = (value: unknown): value is ResolutionDifference => record(value) &&
  typeof value.field === 'string' && Object.hasOwn(value, 'first_seen') && Object.hasOwn(value, 'current') &&
  p2pFieldLabel(value.field) !== null && scalar(value.first_seen) && scalar(value.current);

const knownKinds = new Set(['transfer', 'bank_income', 'partial_transfer', 'manual_income', 'manual_expense']);
export const isKnownCandidate = (row: ResolutionCandidate) => knownKinds.has(row.kind);
export const isLinkableCandidate = (row: ResolutionCandidate) => row.kind === 'transfer' || row.kind === 'bank_income';
// The server requires these ids, and no others, to be acknowledged before registering.
export const needsAcknowledgement = (row: ResolutionCandidate) =>
  row.kind === 'transfer' || row.kind === 'manual_income' || row.kind === 'manual_expense';

function candidate(value: unknown): ResolutionCandidate | null {
  if (!record(value) || !filled(value.kind)) return null;
  if (!knownKinds.has(value.kind)) {
    // Keep whatever is readable: it is only shown, never chosen.
    return { kind: value.kind, transaction_id: isPositiveInteger(value.transaction_id) ? value.transaction_id : 0,
      transaction_fingerprint: '', title: typeof value.title === 'string' ? value.title : null,
      date: instant(value.date) ? value.date : '', amount: decimal(value.amount) ? value.amount : '',
      currency: currency(value.currency) ? value.currency : '', destination_amount: null, destination_currency: null };
  }
  const linkable = value.kind === 'transfer' || value.kind === 'bank_income';
  return isPositiveInteger(value.transaction_id) &&
    (linkable ? filled(value.transaction_fingerprint) : scalar(value.transaction_fingerprint)) &&
    scalar(value.title) && instant(value.date) && decimal(value.amount) && currency(value.currency) &&
    ((value.destination_amount === null && value.destination_currency === null) ||
      (decimal(value.destination_amount) && currency(value.destination_currency)))
    ? value as unknown as ResolutionCandidate : null;
}

export function parseResolutionPreview(payload: unknown): ResolutionPreview | null {
  if (!record(payload)) return null;
  const { fingerprint, settings_revision, differences, can_register, blockers, candidates } = payload;
  if (!(filled(fingerprint) || (fingerprint === null && payload.proposal === null && Array.isArray(differences) &&
      !differences.length && Array.isArray(candidates) && !candidates.length && can_register === false)) ||
      !isConfirmationRevision(settings_revision) || typeof can_register !== 'boolean' ||
      !Array.isArray(blockers) || !blockers.every(filled) || can_register !== (blockers.length === 0) ||
      !(payload.proposal === null ? !can_register : proposal(payload.proposal, can_register)) ||
      !Array.isArray(differences) || !differences.every(difference) ||
      !Array.isArray(candidates)) return null;
  const rows = candidates.map(candidate).filter((row): row is ResolutionCandidate => row !== null);
  const known = rows.filter(isKnownCandidate);
  if (rows.length !== candidates.length || new Set(known.map(row => row.transaction_id)).size !== known.length) return null;
  return { fingerprint, settings_revision, proposal: payload.proposal as ResolutionProposal | null,
    differences, can_register, blockers, candidates: rows };
}

const providerFailure = 'Binance no respondió correctamente. Espera un momento y vuelve a consultar.';

const messages: Record<string, string> = {
  order_not_found: 'Binance ya no devuelve esta orden en su fecha. Comprueba el número de orden en Binance y vuelve a consultar más tarde.',
  order_not_completed: 'La orden no figura como completada en Binance. Cuando se complete, vuelve a consultar.',
  unsupported_order: 'Esta orden no es una venta P2P de USDT que la app pueda registrar. Revísala en Binance y anótala a mano si corresponde.',
  duplicate_provider_rows: 'Binance devolvió varias filas distintas para este número de orden y no se sabe cuál es la correcta. Vuelve a consultar más tarde.',
  missing_destination: 'Falta la cuenta destino. Elige una cuenta destino predeterminada en la configuración de Binance y vuelve a consultar.',
  destination_currency_mismatch: 'La moneda de la cuenta destino no coincide con la moneda en que cobraste. Elige una cuenta destino con esa moneda y vuelve a consultar.',
  before_import_start: 'La orden es anterior a tu fecha de inicio de importación. Si quieres registrarla, adelanta esa fecha en la configuración de Binance y vuelve a consultar.',
  overlaps_pay: 'La orden coincide con un movimiento de Binance Pay. Revisa ese movimiento para no contar el dinero dos veces.',
  already_recorded: 'Esta orden ya tiene un movimiento registrado en la app. No la registres otra vez; búscala en tu Historial.',
  bank_income_exists: 'Ya hay un ingreso bancario que parece ser el cobro de esta orden. Vincúlalo en «Ya lo registré»; si no aparece ahí, revisa tus ingresos del banco.',
  stale_preview: 'Los datos de la orden cambiaron desde que los viste. Vuelve a consultar y revísalos antes de decidir.',
  stale_settings: 'La configuración de Binance cambió. Vuelve a consultar para usar la configuración actual.',
  stale_transaction: 'El movimiento que elegiste cambió o ya no existe. Vuelve a consultar y elige de nuevo.',
  transaction_not_eligible: 'Ese movimiento no se puede vincular con esta orden. Vuelve a consultar y elige otro.',
  possible_existing_record: 'Hay un movimiento que podría ser esta operación. Vuelve a consultar, revisa la lista y decide después.',
  possible_partial_duplicate: 'Tienes un movimiento cercano en fecha que coincide solo en uno de los dos importes. Revísalo y corrígelo, o elimínalo si está mal, y vuelve a consultar.',
  ambiguous_candidates: 'El servidor no pudo elegir entre los ingresos bancarios. Vuelve a consultar e inténtalo de nuevo.',
  already_consumed: 'Esta orden ya está registrada. No hace falta hacer nada más: cierra y actualiza la lista.',
  event_not_eligible: 'Este movimiento ya no admite resolver la revisión. Actualiza la lista para ver su estado.',
  idempotency_conflict: 'El servidor ya recibió esta solicitud con otros datos. Revisa tu Historial y vuelve a consultar antes de decidir.',
  connection_not_verified: 'La conexión con Binance no está verificada. Verifícala en la cuenta de Binance y vuelve a consultar.',
  invalid_request: 'El servidor no aceptó la solicitud. Actualiza la app y vuelve a consultar.',
  outbound_policy_blocked: 'El entorno del servidor bloqueó las consultas a Binance. Revisa el servidor y vuelve a consultar.',
  rate_limited: 'Binance limitó las consultas. Espera unos minutos y vuelve a consultar.',
  access_denied: 'Binance rechazó el acceso. Revisa la clave de API en la cuenta de Binance y vuelve a consultar.',
  http_error: providerFailure,
  invalid_response: providerFailure,
  api_rejected: providerFailure,
  transport_error: providerFailure,
  provider_unavailable: providerFailure,
  connection_unprepared: 'El servidor no pudo preparar la conexión con Binance. Revisa la clave de API en la cuenta de Binance e inténtalo de nuevo.',
  not_found: 'El movimiento o la cuenta ya no existe. Vuelve a consultar y elige de nuevo.',
  storage_unavailable: 'No se puede resolver sin almacenamiento privado en este dispositivo. No se envió nada.',
  unsupported_server: 'El servidor todavía no permite resolver revisiones. Actualiza el servidor e inténtalo de nuevo.',
  event_missing: 'Este movimiento o su cuenta de Binance ya no existe en el servidor. Cierra y actualiza la lista.',
  server_error: 'El servidor tuvo un error al consultar la orden. Espera un momento y vuelve a consultar.',
  server_busy: 'El servidor recibió demasiadas consultas seguidas. Espera unos minutos y vuelve a consultar.',
  unreadable_response: 'El servidor devolvió datos que la app no reconoce. Actualiza la app y vuelve a consultar.',
  query_failed: 'No se pudo consultar la orden. Revisa tu conexión y vuelve a consultar.',
  permission_unavailable: 'El permiso HTTP guardado para esta cuenta no está disponible. Actívalo desde la cuenta de Binance.',
  not_sent: 'No se pudo preparar la solicitud de forma segura y no se envió nada. Vuelve a consultar.',
  retry_busy: 'El servidor recibió demasiadas solicitudes. Espera unos minutos y reintenta.',
  retry_server_error: 'El servidor tuvo un error. Espera un momento y reintenta.',
  retry_provider: 'Binance no respondió. Espera un momento y reintenta.',
  retry_access_denied: 'Binance rechazó el acceso. Revisa la clave de API en la cuenta de Binance y reintenta.',
  retry_blocked: 'El entorno del servidor bloqueó las consultas a Binance. Revisa el servidor y reintenta.',
  retry_no_permission: 'No se envió nada nuevo: el permiso HTTP de esta cuenta no está disponible o cambió el servidor. Actívalo desde la cuenta de Binance y reintenta.',
  retry_no_storage: 'No se envió nada nuevo: no se pudo leer la solicitud guardada en este dispositivo. Vuelve a intentarlo.',
  retry_no_session: 'No se envió nada nuevo: no se pudo comprobar tu sesión con el servidor. Revisa tu conexión o inicia sesión de nuevo y reintenta.',
  retry_in_flight: 'No se envió nada nuevo: la solicitud anterior todavía se está enviando. Espera unos segundos y reintenta.',
  retry_gone: 'No se envió nada nuevo: ya no hay una solicitud guardada. Vuelve a consultar para ver el estado.',
};

const providerCodes = new Set(['outbound_policy_blocked', 'rate_limited', 'access_denied', 'http_error',
  'invalid_response', 'api_rejected', 'transport_error', 'provider_unavailable']);

// A USD sale needs a per-sale destination that the resolution cannot carry.
const usdDestination = 'Esta venta se cobró en USD y aquí no se puede elegir su cuenta destino. Desde aquí solo puedes vincular una transferencia que ya tengas; si no existe, créala a mano y vuelve a consultar.';

// Nothing left to decide for these: asking again cannot change the answer.
export const isResolutionOver = (code: string | null) => code === 'already_consumed' || code === 'event_missing';

export function resolutionMessage(code: string, fiatCurrency?: string | null): string {
  if (code === 'missing_destination' && fiatCurrency === 'USD') return usdDestination;
  return Object.hasOwn(messages, code) ? messages[code]
    : 'Por ahora esta revisión no se puede resolver. Vuelve a consultar más tarde o actualiza la app.';
}

// The sync preview answers a missing connection with a sentence instead of a code.
function errorCode(payload: unknown): string | null {
  if (!record(payload) || typeof payload.detail !== 'string') return null;
  if (payload.detail === 'No se pudo preparar la conexión de Binance.') return 'connection_unprepared';
  return payload.detail === 'Se requiere una conexión verificada.' ? 'connection_not_verified' : payload.detail;
}

export async function previewP2pResolution(scope: BinanceConfirmationScope, eventId: string,
  permission: BinanceHttpPermission | null, signal: AbortSignal, purpose: Purpose):
Promise<{ status: 'ready'; preview: ResolutionPreview } | { status: 'error'; code: string }> {
  const { status, payload } = await binanceService.previewP2pResolution(scope, eventId, permission, signal, purpose);
  if (status === 200) {
    const preview = parseResolutionPreview(payload);
    return preview ? { status: 'ready', preview } : { status: 'error', code: 'unreadable_response' };
  }
  const code = errorCode(payload);
  // A missing record answers with a `detail`; a server without the route answers with an error page.
  if (status === 404) return { status: 'error', code: code === null ? 'unsupported_server' : 'event_missing' };
  if (status === 429) return { status: 'error', code: 'server_busy' };
  if (status >= 500) return { status: 'error', code: code && Object.hasOwn(messages, code) ? code : 'server_error' };
  return { status: 'error', code: code ?? 'query_failed' };
}

const storageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

const pendingKey = ({ accountId, serverUrl, userId }: BinanceConfirmationScope, eventId: string) =>
  `binance_resolution_v1.${userId}.${accountId}.${eventId}.${serverUrl.split('').map(char => char.charCodeAt(0).toString(16).padStart(4, '0')).join('')}`;

// Rebuilt field by field so the stored request is byte-for-byte what a retry sends.
function serializeResolution(value: unknown): string {
  if (!record(value) || !filled(value.fingerprint) || !isConfirmationRevision(value.settings_revision)) {
    throw new Error('Invalid resolution');
  }
  const { action, fingerprint, settings_revision } = value;
  const acknowledged = value.acknowledged_candidates;
  if (action === 'register' && Array.isArray(acknowledged) && acknowledged.every(isPositiveInteger)) {
    return JSON.stringify({ action, fingerprint, settings_revision, acknowledged_candidates: acknowledged });
  }
  if (action === 'link' && isPositiveInteger(value.transaction_id) && filled(value.transaction_fingerprint) &&
      (acknowledged === undefined || (Array.isArray(acknowledged) && acknowledged.every(isPositiveInteger)))) {
    // An undefined list is left out of the JSON, which is what a link without expenses must send.
    return JSON.stringify({ action, fingerprint, settings_revision, transaction_id: value.transaction_id,
      transaction_fingerprint: value.transaction_fingerprint, acknowledged_candidates: acknowledged });
  }
  throw new Error('Invalid resolution');
}

export async function readPendingResolution(scope: BinanceConfirmationScope,
  eventId: string): Promise<PendingBinanceConfirmation | null> {
  if (!(await SecureStore.isAvailableAsync())) throw new Error('Secure storage unavailable');
  const stored = await SecureStore.getItemAsync(pendingKey(scope, eventId), storageOptions);
  if (stored === null || stored === 'null') return null;
  const pending = JSON.parse(stored) as PendingBinanceConfirmation;
  if (!pending || !isConfirmationId(pending.key) || pending.body !== serializeResolution(JSON.parse(pending.body))) {
    throw new Error('Invalid stored resolution');
  }
  return pending;
}

async function writePendingResolution(scope: BinanceConfirmationScope, eventId: string,
  pending: PendingBinanceConfirmation | null) {
  const key = pendingKey(scope, eventId);
  const value = JSON.stringify(pending);
  await SecureStore.setItemAsync(key, value, storageOptions);
  if (await SecureStore.getItemAsync(key, storageOptions) !== value) throw new Error('Secure storage write not verified');
}

function receiptMatches(payload: unknown, body: ResolutionBody): boolean {
  return record(payload) && payload.action === body.action && isPositiveInteger(payload.transaction_id) &&
    (body.action !== 'link' || payload.transaction_id === body.transaction_id) && filled(payload.receipt_id);
}

// The saved request stays; these only say what could help the next retry.
function retryHint(status: number, code: string | null): string | undefined {
  if (status === 429) return 'retry_busy';
  if (status === 500) return 'retry_server_error';
  if (status !== 502 || code === null || !providerCodes.has(code)) return undefined;
  return code === 'access_denied' ? 'retry_access_denied' : code === 'outbound_policy_blocked' ? 'retry_blocked' : 'retry_provider';
}

const resolving = new Set<string>();

// A null body is an explicit retry of the saved request. Anything thrown means nothing was sent; a retry
// answers that case with a reason instead.
export async function confirmP2pResolution(scope: BinanceConfirmationScope, eventId: string,
  body: ResolutionBody | null, permission: BinanceHttpPermission | null, signal: AbortSignal,
  purpose: Purpose): Promise<ResolutionResult> {
  if (!isConfirmationId(eventId)) throw new Error('Invalid event ID');
  const slot = pendingKey(scope, eventId);
  const retry = body === null;
  if (resolving.has(slot)) {
    if (retry) return { status: 'uncertain', code: 'retry_in_flight' };
    throw new Error('Resolution already running');
  }
  resolving.add(slot);
  try {
    const check = () => {
      if (signal.aborted || authorizeBinanceRequest(scope.accountId, permission, purpose) !== scope.serverUrl) {
        throw new Error('Resolution scope changed');
      }
    };
    let unsent = 'retry_no_permission';
    let pending: PendingBinanceConfirmation | null;
    try {
      check();
      unsent = 'retry_no_storage';
      pending = await readPendingResolution(scope, eventId);
    } catch (error) {
      if (retry) return { status: 'uncertain', code: unsent };
      throw error;
    }
    if (pending && !retry) return { status: 'uncertain' };
    if (!pending) {
      if (!body) return { status: 'rejected', code: 'retry_gone' };
      pending = await makePendingConfirmation(serializeResolution(body));
      check();
      await writePendingResolution(scope, eventId, pending);
    }
    const sent = JSON.parse(pending.body) as ResolutionBody;
    let response: { status: number; payload: unknown };
    let dispatched = false;
    try {
      response = await binanceService.confirmP2pResolution(scope, eventId, sent, pending.key, permission, signal, purpose,
        () => { dispatched = true; });
    } catch {
      return { status: 'uncertain', code: retry && !dispatched ? 'retry_no_session' : undefined };
    }
    const { status, payload } = response;
    const code = errorCode(payload);
    let result: ResolutionResult;
    if (status === 200 && receiptMatches(payload, sent)) result = { status: 'done', action: sent.action };
    // The preview already proved the endpoint exists, so this is a missing record.
    else if (status === 404) result = { status: 'rejected', code: 'not_found' };
    else if (code !== null && (status === 409 || (status === 400 && code === 'invalid_request') ||
      // On a retry a provider failure says nothing about what the first request did.
      (status === 502 && !retry && providerCodes.has(code)))) result = { status: 'rejected', code };
    else if (status === 503 && code === 'connection_unprepared') {
      // Raised while querying Binance, before any write; an earlier unanswered request may still land.
      if (retry) return { status: 'uncertain', code };
      result = { status: 'rejected', code };
    } else return { status: 'uncertain', code: retryHint(status, code) };
    // If clearing fails, the next retry just gets the same answer again.
    await writePendingResolution(scope, eventId, null).catch(() => {});
    return result;
  } finally {
    resolving.delete(slot);
  }
}
