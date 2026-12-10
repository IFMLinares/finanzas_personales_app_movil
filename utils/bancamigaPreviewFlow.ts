import type {
  BancamigaPickedFile,
  BancamigaPreviewResult,
  BancamigaPreviewScope,
} from '@/services/bancamigaPreviewService';

// The preview result lives in this in-memory store while the user moves between the
// selection screen and the result screen. Routes only ever carry the opaque token, so no
// CSV row, file, digest, account or amount is serialized into a route, storage or log.
export interface BancamigaPreviewFlow {
  readonly token: string;
  readonly scope: BancamigaPreviewScope;
  readonly preview: BancamigaPreviewResult;
  readonly pick: BancamigaPickedFile | null;
  readonly currency: string;
  readonly accountName: string;
  readonly closed: boolean;
}

export interface BancamigaPreviewFlowInput {
  scope: BancamigaPreviewScope;
  preview: BancamigaPreviewResult;
  pick: BancamigaPickedFile | null;
  currency: string;
  accountName: string;
}

interface MutableFlow {
  token: string;
  scope: BancamigaPreviewScope;
  preview: BancamigaPreviewResult;
  pick: BancamigaPickedFile | null;
  currency: string;
  accountName: string;
  closed: boolean;
}

const POSITIVE_ID = /^[1-9]\d*$/;
export const BANCAMIGA_PREVIEW_FLOW_TOKEN = /^bancamiga-preview-[a-z0-9]+$/;
const flows = new Map<string, MutableFlow>();
let sequence = 0;

function snapshot(flow: MutableFlow): BancamigaPreviewFlow {
  return {
    token: flow.token,
    scope: flow.scope,
    preview: flow.preview,
    pick: flow.pick,
    currency: flow.currency,
    accountName: flow.accountName,
    closed: flow.closed,
  };
}

function newToken(): string {
  sequence += 1;
  const entropy = Math.random().toString(36).slice(2, 10);
  return `bancamiga-preview-${Date.now().toString(36)}${sequence.toString(36)}${entropy}`;
}

function invalid(message: string): never {
  throw new Error(message);
}

function isPickedFile(value: unknown): value is BancamigaPickedFile {
  return !!value && typeof value === 'object'
    && typeof (value as BancamigaPickedFile).name === 'string'
    && (value as BancamigaPickedFile).name.length > 0
    && typeof (value as BancamigaPickedFile).uri === 'string';
}

function isPreview(value: unknown): value is BancamigaPreviewResult {
  if (!value || typeof value !== 'object') return false;
  const preview = value as BancamigaPreviewResult;
  if (!preview.account || !POSITIVE_ID.test(String(preview.account.id))) return false;
  if (!preview.file || typeof preview.file.name !== 'string' || !preview.file.name) return false;
  if (!Array.isArray(preview.rows) || !Array.isArray(preview.issues)) return false;
  return true;
}

export function createBancamigaPreviewFlow(input: BancamigaPreviewFlowInput): string {
  if (!input || typeof input !== 'object') invalid('La vista previa no es válida.');
  const { scope, preview, pick } = input;
  if (!scope || !POSITIVE_ID.test(scope.accountId) || !POSITIVE_ID.test(scope.userId)
    || typeof scope.serverUrl !== 'string' || !scope.serverUrl) {
    invalid('El alcance de la vista previa no es válido.');
  }
  if (!isPreview(preview)) invalid('La vista previa no es válida.');
  if (pick !== null && !isPickedFile(pick)) invalid('El archivo original ya no está disponible.');
  const token = newToken();
  flows.set(token, {
    token,
    scope: { accountId: scope.accountId, userId: scope.userId, serverUrl: scope.serverUrl },
    preview,
    pick: pick ?? null,
    currency: typeof input.currency === 'string' ? input.currency : '',
    accountName: typeof input.accountName === 'string' ? input.accountName : '',
    closed: false,
  });
  return token;
}

export function isBancamigaPreviewFlowToken(token: unknown): token is string {
  return typeof token === 'string' && BANCAMIGA_PREVIEW_FLOW_TOKEN.test(token);
}

export function getBancamigaPreviewFlow(token: unknown): BancamigaPreviewFlow | null {
  if (!isBancamigaPreviewFlowToken(token)) return null;
  const flow = flows.get(token);
  if (!flow || flow.closed) return null;
  return snapshot(flow);
}

export function closeBancamigaPreviewFlow(token: unknown): boolean {
  if (typeof token !== 'string') return false;
  const flow = flows.get(token);
  if (!flow) return false;
  flow.closed = true;
  flows.delete(token);
  return true;
}

export function closeAllBancamigaPreviewFlows(): void {
  for (const flow of flows.values()) flow.closed = true;
  flows.clear();
}
