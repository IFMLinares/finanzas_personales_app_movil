import apiClient from '@/api/apiClient';
import { ENDPOINTS } from '@/constants/Endpoints';
import { isConfirmationId, isConfirmationRevision, isPreviewFingerprint,
  type BinanceConfirmationBody } from './binancePendingConfirmation';
import { hasHistoryHttpConsent, historyHttpPermission, readHistoryHttpConsent,
  type HistoryHttpConsentDocument } from './binanceHttpHistoryConsent';
import {
  binanceService, getBinanceServerUrl,
  type BinanceHttpPermission,
  type BinanceMovementPreview,
  type BinancePreviewEvent,
  type BinanceSyncSettings,
} from './binanceService';
import { needsP2pResolution, P2P_RESOLUTION_HINT } from './binanceP2pConflictReview';

// Foreground History proposals. Nothing here posts on its own: discovery and preview
// are read-only, and posting only happens through an explicit user confirmation.
export const HISTORY_PREVIEW_DAYS = 7;
export const HISTORY_AUTO_ATTEMPT_INTERVAL_MS = 60_000;
export const HISTORY_PURPOSE = 'history_preview' as const;

export const HTTP_HISTORY_CONSENT_MESSAGE =
  'Historial necesita HTTPS o el permiso HTTP guardado desde esta cuenta de Binance. Sin ese permiso no se descubren cuentas ni se envían datos de Binance desde Historial.';

export interface HistorySyncAccount {
  accountId: string;
  accountName: string;
}

const isPositiveId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const isAccountKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

// The backend owns this list: only owned accounts with a verified connection and a saved `import_from`.
export function parseSyncAccounts(payload: unknown): HistorySyncAccount[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid sync account list');
  const keys = Object.keys(payload);
  const rows = (payload as { accounts?: unknown }).accounts;
  if (keys.length !== 1 || keys[0] !== 'accounts' || !Array.isArray(rows)) throw new Error('Invalid sync account list');
  const accounts = rows.map(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid sync account');
    const candidate = row as { account_id?: unknown; account_name?: unknown };
    if (Object.keys(candidate).length !== 2 || !isPositiveId(candidate.account_id) ||
        typeof candidate.account_name !== 'string' || candidate.account_name.trim() === '') {
      throw new Error('Invalid sync account');
    }
    return { accountId: String(candidate.account_id), accountName: candidate.account_name };
  });
  if (new Set(accounts.map(account => account.accountId)).size !== accounts.length) throw new Error('Invalid sync account list');
  return accounts.sort((left, right) => Number(left.accountId) - Number(right.accountId));
}

// Discovery is automatic, so it never carries Binance account metadata over plain HTTP.
export async function discoverHistoryAccounts(serverUrl: string | null, signal: AbortSignal): Promise<HistorySyncAccount[]> {
  const currentBackend = getBinanceServerUrl();
  if (!currentBackend || currentBackend !== serverUrl || !currentBackend.startsWith('https://')) {
    throw new Error('History discovery requires the current HTTPS backend');
  }
  const response = await apiClient.request({ baseURL: currentBackend, signal, method: 'GET', url: ENDPOINTS.BINANCE.SYNC_ACCOUNTS });
  if (signal.aborted) throw new Error('History discovery cancelled');
  return parseSyncAccounts(response?.data);
}

export interface HistoryPendingEntry {
  event: BinancePreviewEvent;
  selectable: boolean;
  statusLabel: string;
  explanation: string;
}

export interface HistoryAccountProposals {
  accountId: string;
  accountName: string;
  entries: HistoryPendingEntry[];
  selectable: number;
  reviewOnly: number;
  state: 'pending' | 'review_only' | 'empty';
  message: string;
}

export function historyEventLabel(event: BinancePreviewEvent): string {
  if (event.source === 'p2p') return event.kind === 'transfer' ? 'Venta P2P' : 'Movimiento P2P';
  if (event.source === 'pay') return event.kind === 'expense' ? 'Salida por Binance Pay' : 'Movimiento de Binance Pay';
  return 'Movimiento de Binance';
}

const settledRecord = (event: BinancePreviewEvent) => event.status === 'consumed' ||
  event.existing_record_status === 'linked' || event.existing_record_status === 'imported';

// The backend owns posting eligibility. Dates, amounts and the local amount format never widen it.
export function historyPendingEntry(event: BinancePreviewEvent): HistoryPendingEntry | null {
  if (settledRecord(event)) return null;
  const selectable = event.status === 'ready' && !event.history_only && event.kind !== 'review' &&
    (event.existing_record_status === 'no_match' || event.existing_record_status === 'not_checked') &&
    isConfirmationId(event.id) && isPreviewFingerprint(event.fingerprint);
  const historical = event.status === 'history' || event.history_only;
  const ambiguous = event.existing_record_status === 'possible_legacy_duplicate' || event.status === 'review';
  const statusLabel = selectable ? 'Nuevo · requiere tu confirmación'
    : historical ? 'Solo historial · puede tener un registro existente'
      : ambiguous ? 'Ambiguo · requiere revisión'
        : 'Requiere revisión';
  const explanation = selectable ? 'Se registra solo si lo seleccionas y confirmas.'
    : needsP2pResolution(event) ? P2P_RESOLUTION_HINT
    : historical ? 'No se puede registrar como nuevo. Busca el registro existente para vincularlo.'
      : 'No se puede registrar como nuevo. Revisa los datos del movimiento.';
  return { event, selectable, statusLabel, explanation };
}

export function historyAccountProposals(preview: BinanceMovementPreview,
  account: { accountId: string; accountName: string }): HistoryAccountProposals {
  const entries = preview.events.map(historyPendingEntry)
    .filter((entry): entry is HistoryPendingEntry => entry !== null);
  const selectable = entries.filter(entry => entry.selectable).length;
  const reviewOnly = entries.length - selectable;
  const state = entries.length === 0 ? 'empty' : selectable === 0 ? 'review_only' : 'pending';
  const message = state === 'empty' ? 'Sin movimientos pendientes en esta consulta.'
    : state === 'review_only' ? 'Solo hay movimientos para revisar; ninguno se puede registrar como nuevo.'
      : `${selectable} ${selectable === 1 ? 'movimiento nuevo' : 'movimientos nuevos'} por confirmar.`;
  return { accountId: account.accountId, accountName: account.accountName, entries, selectable, reviewOnly, state, message };
}

// USD P2P events with sole reason requires_usd_destination_choice need an explicit destination.
export function isUsdDestinationChoice(event: BinancePreviewEvent): boolean {
  return event.source === 'p2p' && event.fiat_currency === 'USD' && event.status === 'review' &&
    event.reasons.length === 1 && event.reasons[0] === 'requires_usd_destination_choice';
}

// Per-event destination choice with fingerprint for snapshot-scoped invalidation.
export interface HistoryDestinationChoice {
  accountId: number;
  fingerprint: string;
}

// Shared scoped guard: USD P2P events are actionable only with an explicit destination choice
// whose fingerprint matches the current preview (invalidated on snapshot refresh/account boundary).
export function isUsdDestinationActionable(
  event: BinancePreviewEvent,
  destinations: ReadonlyMap<string, HistoryDestinationChoice> | undefined
): boolean {
  if (!isUsdDestinationChoice(event)) return false;
  const choice = destinations?.get(event.id);
  return choice !== undefined && choice.fingerprint === event.fingerprint;
}

// Reject locally whatever the confirmation contract would reject; the server revalidates everything.
export function historyConfirmBody(entries: readonly HistoryPendingEntry[], settingsRevision: number,
  destinations?: ReadonlyMap<string, HistoryDestinationChoice>): BinanceConfirmationBody {
  if (!isConfirmationRevision(settingsRevision) || entries.length < 1 || entries.length > 100) {
    throw new Error('Invalid history selection');
  }
  // Each entry must be selectable OR be a USD P2P with an explicit destination choice.
  const validEntries = entries.every(entry => {
    if (entry.selectable) return true;
    return isUsdDestinationActionable(entry.event, destinations);
  });
  if (!validEntries) {
    throw new Error('Invalid history selection');
  }
  const events = entries.map(entry => {
    const destination = destinations?.get(entry.event.id)?.accountId;
    return destination !== undefined
      ? { id: entry.event.id, fingerprint: entry.event.fingerprint, destination_account: destination }
      : { id: entry.event.id, fingerprint: entry.event.fingerprint };
  });
  if (new Set(events.map(event => event.id)).size !== events.length ||
      events.some(event => !isConfirmationId(event.id) || !isPreviewFingerprint(event.fingerprint))) {
    throw new Error('Invalid history selection');
  }
  return { settings_revision: settingsRevision, events };
}

export type HistoryAccountPhase = 'loading' | 'ready' | 'error';

export interface HistoryAccountView {
  accountId: string;
  accountName: string;
  phase: HistoryAccountPhase;
  preview: BinanceMovementPreview | null;
  proposals: HistoryAccountProposals | null;
  message: string;
}

export interface HistoryPendingView {
  phase: 'idle' | 'discovering' | 'ready' | 'error' | 'http_consent';
  accounts: HistoryAccountView[];
  message: string;
}

export interface BinanceHistoryPendingOptions {
  userId: string | null;
  serverUrl: () => string | null;
  now?: () => number;
  discover?: (serverUrl: string, signal: AbortSignal) => Promise<HistorySyncAccount[]>;
  preview?: (accountId: string, days: number, permission: BinanceHttpPermission | null, signal: AbortSignal) => Promise<BinanceMovementPreview>;
  settings?: (accountId: string, permission: BinanceHttpPermission, signal: AbortSignal) => Promise<BinanceSyncSettings>;
  previewSavedHttp?: (accountId: string, days: number, permission: BinanceHttpPermission, signal: AbortSignal) => Promise<BinanceMovementPreview>;
  consent?: (scope: { userId: string; serverUrl: string }) => Promise<HistoryHttpConsentDocument | null>;
}

type HistoryPendingListener = (view: HistoryPendingView) => void;

const emptyView: HistoryPendingView = { phase: 'idle', accounts: [], message: '' };

// Runs only while Historial is focused. Every attempt is bound to the exact user, backend and account.
export class BinanceHistoryPendingRunner {
  private view: HistoryPendingView = emptyView;
  private readonly listeners = new Set<HistoryPendingListener>();
  private readonly attempts = new Map<string, number>();
  private readonly discoveryAttempts = new Map<string, number>();
  private readonly inFlight = new Map<string, AbortController>();
  private discoveryController: AbortController | null = null;
  private httpScope: string | null = null;
  private epoch = 0;
  private readonly now: () => number;
  private readonly discover: NonNullable<BinanceHistoryPendingOptions['discover']>;
  private readonly preview: NonNullable<BinanceHistoryPendingOptions['preview']>;
  private readonly settings: NonNullable<BinanceHistoryPendingOptions['settings']>;
  private readonly previewSavedHttp: NonNullable<BinanceHistoryPendingOptions['previewSavedHttp']>;
  private readonly consent: NonNullable<BinanceHistoryPendingOptions['consent']>;

  constructor(private readonly options: BinanceHistoryPendingOptions) {
    this.now = options.now ?? (() => Date.now());
    this.discover = options.discover ?? discoverHistoryAccounts;
    this.preview = options.preview ?? ((accountId, days, permission, signal) =>
      binanceService.previewMovements(accountId, days, permission, signal, HISTORY_PURPOSE));
    this.settings = options.settings ?? ((accountId, permission, signal) => {
      if (!options.userId) return Promise.reject(new Error('History user unavailable'));
      return binanceService.getHistoryHttpSettings(
        { accountId, serverUrl: permission.serverUrl, userId: options.userId }, permission, signal);
    });
    this.previewSavedHttp = options.previewSavedHttp ?? ((accountId, days, permission, signal) => {
      if (!options.userId) return Promise.reject(new Error('History user unavailable'));
      return binanceService.previewHistoryHttpMovements(
        { accountId, serverUrl: permission.serverUrl, userId: options.userId }, days, permission, signal);
    });
    this.consent = options.consent ?? readHistoryHttpConsent;
  }

  snapshot(): HistoryPendingView {
    return this.view;
  }

  subscribe(listener: HistoryPendingListener): () => void {
    this.listeners.add(listener);
    listener(this.view);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private publish(view: HistoryPendingView) {
    this.view = view;
    this.listeners.forEach(listener => listener(view));
  }

  private current(epoch: number, serverUrl: string): boolean {
    return epoch === this.epoch && this.options.serverUrl() === serverUrl;
  }

  private patchAccount(account: HistorySyncAccount, patch: Partial<HistoryAccountView>) {
    const accounts = this.view.accounts.slice();
    const index = accounts.findIndex(row => row.accountId === account.accountId);
    const base: HistoryAccountView = index >= 0 ? accounts[index] : {
      accountId: account.accountId, accountName: account.accountName, phase: 'loading', preview: null, proposals: null, message: '',
    };
    const next = { ...base, ...patch };
    if (index >= 0) accounts[index] = next;
    else accounts.push(next);
    this.publish({ ...this.view, accounts });
  }

  stop() {
    this.epoch += 1;
    this.discoveryController?.abort();
    this.discoveryController = null;
    this.inFlight.forEach(controller => controller.abort());
    this.inFlight.clear();
    // Throttle state (attempts, discoveryAttempts) is intentionally preserved across stop/focus
    // so the 60-second automatic throttle survives blur→refocus within the same session.
    // Stale UI choices (e.g. USD destination picks) are invalidated separately by the component
    // through fingerprint-scoped state when the view changes, or by explicit manual refresh.
  }

  revoke() {
    this.stop();
    this.publish({ phase: 'http_consent', accounts: [], message: HTTP_HISTORY_CONSENT_MESSAGE });
  }

  async focus(): Promise<void> {
    const serverUrl = this.options.serverUrl();
    const userId = this.options.userId;
    if (!userId || !serverUrl) {
      this.stop();
      this.publish(emptyView);
      return;
    }
    if (serverUrl.startsWith('http://')) {
      await this.focusHttp(userId, serverUrl);
      return;
    }
    if (!serverUrl.startsWith('https://')) {
      this.stop();
      this.publish({ phase: 'error', accounts: [], message: 'La conexión de Historial no es compatible.' });
      return;
    }
    // HTTPS needs no consent, and an HTTP-only grant never carries over to it.
    this.httpScope = null;
    const discoveryKey = `${userId}|${serverUrl}`;
    const lastDiscovery = this.discoveryAttempts.get(discoveryKey);
    if (lastDiscovery !== undefined && this.now() - lastDiscovery < HISTORY_AUTO_ATTEMPT_INTERVAL_MS && this.view.accounts.length) {
      const cached = this.view.accounts.map(({ accountId, accountName }) => ({ accountId, accountName }));
      await this.loadAccounts(cached, true, serverUrl);
      return;
    }
    this.discoveryAttempts.set(discoveryKey, this.now());
    const epoch = ++this.epoch;
    const controller = new AbortController();
    this.discoveryController = controller;
    this.publish({ phase: 'discovering', accounts: [], message: 'Consultando las cuentas de Binance configuradas…' });
    try {
      const discovered = await this.discover(serverUrl, controller.signal);
      if (controller.signal.aborted || !this.current(epoch, serverUrl)) return;
      this.discoveryController = null;
      this.publish({
        phase: 'ready',
        accounts: discovered.map(account => ({
          accountId: account.accountId, accountName: account.accountName, phase: 'loading', preview: null, proposals: null, message: '',
        })),
        message: discovered.length ? '' : 'No hay cuentas de Binance con conexión verificada y límite de importación guardado.',
      });
      await this.loadAccounts(discovered, true, serverUrl);
    } catch {
      if (!this.current(epoch, serverUrl) || controller.signal.aborted) return;
      this.discoveryController = null;
      this.publish({ phase: 'error', accounts: [], message: 'No se pudieron consultar las cuentas de Binance configuradas.' });
    }
  }

  // HTTP: load only the saved consent for this exact user/backend, then preview only
  // those approved account IDs. There is no bulk account discovery over HTTP.
  private async focusHttp(userId: string, serverUrl: string): Promise<void> {
    this.stop();
    const epoch = ++this.epoch;
    const scopeKey = `${userId}|${serverUrl}`;
    const sameScope = this.httpScope === scopeKey;
    this.httpScope = scopeKey;
    let document: HistoryHttpConsentDocument | null;
    try {
      document = await this.consent({ userId, serverUrl });
    } catch {
      if (this.current(epoch, serverUrl)) {
        this.publish({ phase: 'error', accounts: [], message: 'No se pudo leer el permiso HTTP guardado en este dispositivo.' });
      }
      return;
    }
    if (!this.current(epoch, serverUrl)) return;
    if (!document || document.accounts.length === 0) {
      this.publish({ phase: 'http_consent', accounts: [], message: HTTP_HISTORY_CONSENT_MESSAGE });
      return;
    }
    const accounts = document.accounts.map(accountId => ({ accountId, accountName: `Cuenta Binance ${accountId}` }));
    const unchanged = sameScope && this.view.phase === 'ready' && this.view.accounts.length === accounts.length &&
      accounts.every(account => this.view.accounts.some(row => row.accountId === account.accountId));
    if (!unchanged) {
      this.publish({
        phase: 'ready',
        accounts: accounts.map(account => ({
          accountId: account.accountId, accountName: account.accountName, phase: 'loading', preview: null, proposals: null, message: '',
        })),
        message: '',
      });
    }
    await this.loadAccounts(accounts, true, serverUrl);
  }

  // Re-read the exact saved grant immediately before any History request or action.
  private async httpPermission(accountId: string): Promise<BinanceHttpPermission> {
    const userId = this.options.userId;
    const serverUrl = this.options.serverUrl();
    if (!userId || !serverUrl || !serverUrl.startsWith('http://')) {
      throw new Error('History HTTP consent is unavailable');
    }
    const document = await this.consent({ userId, serverUrl });
    if (!document || !hasHistoryHttpConsent(document, accountId) ||
        this.options.userId !== userId || this.options.serverUrl() !== serverUrl) {
      throw new Error('History HTTP consent does not cover this account');
    }
    return historyHttpPermission(document, accountId);
  }

  async authorizeAccount(accountId: string): Promise<BinanceHttpPermission | null> {
    if (!isAccountKey(accountId)) throw new Error('Invalid History account');
    const serverUrl = this.options.serverUrl();
    if (!serverUrl) throw new Error('History backend unavailable');
    if (serverUrl.startsWith('https://')) return null;
    if (!serverUrl.startsWith('http://')) throw new Error('History backend is not supported');
    return this.httpPermission(accountId);
  }

  // Explicit user action, so it bypasses the automatic window but never the exact-scope checks.
  async refreshAccount(accountId: string): Promise<void> {
    const serverUrl = this.options.serverUrl();
    const view = this.view.accounts.find(row => row.accountId === accountId);
    if (!serverUrl || !view) return;
    await this.loadAccount({ accountId: view.accountId, accountName: view.accountName }, false, serverUrl, this.epoch);
  }

  markLinked(accountId: string, eventId: string) {
    const view = this.view.accounts.find(row => row.accountId === accountId);
    if (!view?.preview) return;
    const preview: BinanceMovementPreview = {
      ...view.preview,
      events: view.preview.events.map(event => (event.id === eventId
        ? { ...event, status: 'consumed' as const, existing_record_status: 'linked' as const }
        : event)),
    };
    this.patchAccount({ accountId, accountName: view.accountName }, {
      preview, proposals: historyAccountProposals(preview, view),
    });
  }

  private async loadAccounts(accounts: HistorySyncAccount[], auto: boolean, serverUrl: string) {
    const epoch = this.epoch;
    await Promise.all(accounts.map(account => this.loadAccount(account, auto, serverUrl, epoch)));
  }

  private async loadAccount(account: HistorySyncAccount, auto: boolean, serverUrl: string, epoch: number) {
    const userId = this.options.userId;
    if (!userId || !this.current(epoch, serverUrl) || this.inFlight.has(account.accountId)) return;
    const attemptKey = `${userId}|${serverUrl}|${account.accountId}`;
    if (auto) {
      const last = this.attempts.get(attemptKey);
      if (last !== undefined && this.now() - last < HISTORY_AUTO_ATTEMPT_INTERVAL_MS) return;
    }
    const controller = new AbortController();
    this.inFlight.set(account.accountId, controller);
    this.patchAccount(account, { phase: 'loading', message: '' });
    try {
      let preview: BinanceMovementPreview;
      if (serverUrl.startsWith('http://')) {
        const initialPermission = await this.httpPermission(account.accountId);
        this.attempts.set(attemptKey, this.now());
        if (controller.signal.aborted || !this.current(epoch, serverUrl)) return;
        const saved = await this.settings(account.accountId, initialPermission, controller.signal);
        if (controller.signal.aborted || !this.current(epoch, serverUrl)) return;
        if (!saved || typeof saved.import_from !== 'string' || saved.import_from === '' ||
            !Number.isFinite(Date.parse(saved.import_from))) {
          throw new Error('History cutoff unavailable');
        }
        const permission = await this.httpPermission(account.accountId);
        if (controller.signal.aborted || !this.current(epoch, serverUrl)) return;
        preview = await this.previewSavedHttp(account.accountId, HISTORY_PREVIEW_DAYS, permission, controller.signal);
      } else {
        this.attempts.set(attemptKey, this.now());
        if (controller.signal.aborted || !this.current(epoch, serverUrl)) return;
        preview = await this.preview(account.accountId, HISTORY_PREVIEW_DAYS, null, controller.signal);
      }
      if (controller.signal.aborted || !this.current(epoch, serverUrl)) return;
      if (!preview || typeof preview !== 'object' || !preview.settings || !Array.isArray(preview.events)) {
        throw new Error('Invalid history preview');
      }
      this.patchAccount(account, {
        phase: 'ready',
        preview,
        proposals: historyAccountProposals(preview, account),
        message: Array.isArray(preview.warnings) ? preview.warnings[0] ?? '' : '',
      });
    } catch (error) {
      if (controller.signal.aborted || !this.current(epoch, serverUrl)) return;
      const message = error instanceof Error && error.message === 'History cutoff unavailable'
        ? 'Esta cuenta no tiene un límite de importación guardado. Configúralo en la cuenta de Binance antes de consultar HTTP.'
        : 'No se pudo consultar esta cuenta de Binance.';
      this.patchAccount(account, { phase: 'error', preview: null, proposals: null, message });
    } finally {
      if (this.inFlight.get(account.accountId) === controller) this.inFlight.delete(account.accountId);
    }
  }
}
