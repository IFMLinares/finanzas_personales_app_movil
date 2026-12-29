import * as SecureStore from 'expo-secure-store';

export const isConfirmationId = (value: unknown): value is string => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
export const isPreviewFingerprint = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
export const isConfirmationRevision = (value: unknown): value is number => typeof value === 'number' &&
  Number.isSafeInteger(value) && value >= 0;

export interface BinanceConfirmationBody {
  settings_revision: number;
  events: { id: string; fingerprint: string; destination_account?: number }[];
}

export interface BinanceConfirmationScope {
  accountId: string;
  serverUrl: string;
  userId: string;
}

export interface PendingBinanceConfirmation {
  key: string;
  body: string;
}

export const confirmationStorageKey = ({ accountId, serverUrl, userId }: BinanceConfirmationScope) =>
  `binance_confirm_v1.${userId}.${accountId}.${serverUrl.split('').map(char => char.charCodeAt(0).toString(16).padStart(4, '0')).join('')}`;

export const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export function serializeConfirmation(body: BinanceConfirmationBody): string {
  if (!isConfirmationRevision(body.settings_revision) || !Array.isArray(body.events) ||
      body.events.length < 1 || body.events.length > 100 ||
      body.events.some(event => !isConfirmationId(event?.id) || !isPreviewFingerprint(event?.fingerprint) ||
        (event.destination_account !== undefined && !isPositiveInteger(event.destination_account))) ||
      new Set(body.events.map(event => event.id)).size !== body.events.length) {
    throw new Error('Invalid confirmation');
  }
  return JSON.stringify({ settings_revision: body.settings_revision,
    events: body.events.map(({ id, fingerprint, destination_account }) =>
      destination_account !== undefined ? { id, fingerprint, destination_account } : { id, fingerprint }) });
}

export async function makePendingConfirmation(body: string): Promise<PendingBinanceConfirmation> {
  const crypto = globalThis.crypto;
  let key: string;
  if (typeof crypto?.randomUUID === 'function') {
    key = crypto.randomUUID();
  } else if (typeof crypto?.getRandomValues === 'function') {
    // Use only the platform's cryptographic random source; never Math.random.
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    key = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } else {
    // Hermes need not provide Web Crypto. The global Expo module object exposes the
    // platform's native UUID v4 generator in both the remote Expo 54 and the dev Expo 58
    // baselines (expo-modules-core CoreModule installs it as globalThis.expo.uuidv4).
    const nativeExpo = (globalThis as { expo?: { uuidv4?: () => string } }).expo;
    if (typeof nativeExpo?.uuidv4 !== 'function') throw new Error('Secure UUID unavailable');
    key = nativeExpo.uuidv4();
  }
  if (!isConfirmationId(key) || key[14] !== '4' || !/[89ab]/.test(key[19])) throw new Error('Invalid UUID');
  return { key, body };
}

const storageOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export async function readPendingConfirmation(scope: BinanceConfirmationScope): Promise<PendingBinanceConfirmation | null> {
  if (!(await SecureStore.isAvailableAsync())) throw new Error('Secure storage unavailable');
  const stored = await SecureStore.getItemAsync(confirmationStorageKey(scope), storageOptions);
  if (stored === null || stored === 'null') return null;
  const pending = JSON.parse(stored) as PendingBinanceConfirmation;
  if (!pending || !isConfirmationId(pending.key) || typeof pending.body !== 'string' ||
      pending.body !== serializeConfirmation(JSON.parse(pending.body))) throw new Error('Invalid stored confirmation');
  return pending;
}

export async function writePendingConfirmation(scope: BinanceConfirmationScope, pending: PendingBinanceConfirmation | null) {
  // Replace atomically in the same private slot; never clear another scope or delete before replacing.
  const key = confirmationStorageKey(scope);
  const value = JSON.stringify(pending);
  await SecureStore.setItemAsync(key, value, storageOptions);
  if (await SecureStore.getItemAsync(key, storageOptions) !== value) throw new Error('Secure storage write not verified');
}

export async function readConfirmationSessionToken(): Promise<string> {
  const token = await SecureStore.getItemAsync('accessToken');
  if (!token || !/^[A-Za-z0-9_.-]+$/.test(token)) throw new Error('No pinned session');
  return token;
}
