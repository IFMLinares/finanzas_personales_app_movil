import * as SecureStore from 'expo-secure-store';
import { getBinanceServerUrl } from './binanceService';
import type { BinanceHttpPermission } from './binanceService';

// A saved History-only HTTP grant is device-local consent scope, not an authentication
// grant. It never stores a token, API key or financial payload.
export const HISTORY_HTTP_CONSENT_VERSION = 1 as const;
export const HISTORY_HTTP_CONSENT_MAX_ACCOUNTS = 100;

export interface HistoryHttpConsentScope {
  userId: string;
  serverUrl: string;
}

export interface HistoryHttpConsentDocument {
  version: typeof HISTORY_HTTP_CONSENT_VERSION;
  userId: string;
  serverUrl: string;
  accounts: string[];
}

const storageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

const isAccountId = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

const isUserId = isAccountId;

const encodeStoragePart = (value: string) =>
  value.split('').map(char => char.charCodeAt(0).toString(16).padStart(4, '0')).join('');

function validateScope(scope: HistoryHttpConsentScope): HistoryHttpConsentScope {
  if (!scope || typeof scope !== 'object' || !isUserId(scope.userId) ||
      typeof scope.serverUrl !== 'string' || !scope.serverUrl.startsWith('http://') ||
      getBinanceServerUrl() !== scope.serverUrl) {
    throw new Error('History consent requires the current authenticated HTTP backend');
  }
  return { userId: scope.userId, serverUrl: scope.serverUrl };
}

export function historyHttpConsentStorageKey(scope: HistoryHttpConsentScope): string {
  const valid = validateScope(scope);
  return `binance_history_http_consent_v1.${valid.userId}.${encodeStoragePart(valid.serverUrl)}`;
}

function emptyDocument(scope: HistoryHttpConsentScope): HistoryHttpConsentDocument {
  return {
    version: HISTORY_HTTP_CONSENT_VERSION,
    userId: scope.userId,
    serverUrl: scope.serverUrl,
    accounts: [],
  };
}

function parseDocument(stored: string, scope: HistoryHttpConsentScope): HistoryHttpConsentDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(stored);
  } catch {
    throw new Error('Invalid stored History HTTP consent');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid stored History HTTP consent');
  const keys = Object.keys(raw);
  const document = raw as Partial<HistoryHttpConsentDocument>;
  if (keys.length !== 4 || !keys.includes('version') || !keys.includes('userId') ||
      !keys.includes('serverUrl') || !keys.includes('accounts') ||
      document.version !== HISTORY_HTTP_CONSENT_VERSION ||
      document.userId !== scope.userId || document.serverUrl !== scope.serverUrl ||
      !Array.isArray(document.accounts) || document.accounts.length > HISTORY_HTTP_CONSENT_MAX_ACCOUNTS ||
      document.accounts.some(account => !isAccountId(account)) ||
      new Set(document.accounts).size !== document.accounts.length) {
    throw new Error('Invalid stored History HTTP consent');
  }
  return {
    version: HISTORY_HTTP_CONSENT_VERSION,
    userId: scope.userId,
    serverUrl: scope.serverUrl,
    accounts: document.accounts.slice().sort((left, right) => Number(left) - Number(right)),
  };
}

async function readDocument(scope: HistoryHttpConsentScope): Promise<HistoryHttpConsentDocument | null> {
  if (!(await SecureStore.isAvailableAsync())) throw new Error('Secure storage unavailable');
  const stored = await SecureStore.getItemAsync(historyHttpConsentStorageKey(scope), storageOptions);
  if (stored === null) return null;
  return parseDocument(stored, scope);
}

export async function readHistoryHttpConsent(scope: HistoryHttpConsentScope): Promise<HistoryHttpConsentDocument | null> {
  return readDocument(validateScope(scope));
}

// All updates of the single per-user/backend document run one at a time so two accounts
// cannot overwrite each other's grant.
let updateQueue: Promise<unknown> = Promise.resolve();

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const result = updateQueue.then(task, task);
  updateQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function writeDocument(scope: HistoryHttpConsentScope, document: HistoryHttpConsentDocument) {
  const key = historyHttpConsentStorageKey(scope);
  const value = JSON.stringify(document);
  await SecureStore.setItemAsync(key, value, storageOptions);
  if (await SecureStore.getItemAsync(key, storageOptions) !== value) {
    throw new Error('Secure storage write not verified');
  }
  return parseDocument(value, scope);
}

export async function grantHistoryHttpConsent(scope: HistoryHttpConsentScope, accountId: string): Promise<HistoryHttpConsentDocument> {
  const valid = validateScope(scope);
  if (!isAccountId(accountId)) throw new Error('Invalid History consent account');
  return serialize(async () => {
    const current = await readDocument(valid);
    const accounts = new Set(current?.accounts ?? []);
    accounts.add(accountId);
    if (accounts.size > HISTORY_HTTP_CONSENT_MAX_ACCOUNTS) throw new Error('History consent is full');
    return writeDocument(valid, {
      ...emptyDocument(valid),
      accounts: [...accounts].sort((left, right) => Number(left) - Number(right)),
    });
  });
}

export async function revokeHistoryHttpConsent(scope: HistoryHttpConsentScope, accountId?: string): Promise<HistoryHttpConsentDocument> {
  const valid = validateScope(scope);
  if (accountId !== undefined && !isAccountId(accountId)) throw new Error('Invalid History consent account');
  return serialize(async () => {
    const current = await readDocument(valid);
    const accounts = current
      ? (accountId === undefined ? [] : current.accounts.filter(account => account !== accountId))
      : [];
    return writeDocument(valid, { ...emptyDocument(valid), accounts });
  });
}

export function hasHistoryHttpConsent(document: HistoryHttpConsentDocument, accountId: string): boolean {
  return isAccountId(accountId) && document.accounts.includes(accountId);
}

export function historyHttpPermission(document: HistoryHttpConsentDocument, accountId: string): BinanceHttpPermission {
  if (!hasHistoryHttpConsent(document, accountId)) throw new Error('History HTTP consent does not include this account');
  return { accountId, serverUrl: document.serverUrl, purpose: 'history_preview' };
}
