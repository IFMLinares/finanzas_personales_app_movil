const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader, uiHarness, elements, text } = require('./binance-harness.cjs');

const httpUrl = 'http://100.94.252.73:8000/api';
const plain = value => JSON.parse(JSON.stringify(value));
const tick = () => new Promise(resolve => setImmediate(resolve));
const flush = async () => { for (let index = 0; index < 12; index += 1) await tick(); };

const makeSecure = ({ store = new Map(), available = true, setItem, getItem } = {}) => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'always',
  isAvailableAsync: async () => available,
  getItemAsync: async key => (getItem ? getItem(key) : (key === 'accessToken' ? 'synthetic-token' : store.get(key) ?? null)),
  setItemAsync: async (key, value) => { if (setItem) await setItem(key, value); else store.set(key, value); },
});

const makeClient = (baseURL = httpUrl) => ({ defaults: { baseURL }, request: async () => ({ data: {} }) });

const consentKey = (userId, serverUrl) =>
  `binance_history_http_consent_v1.${userId}.${serverUrl.split('').map(char => char.charCodeAt(0).toString(16).padStart(4, '0')).join('')}`;

function consentModule(options = {}) {
  const store = options.store ?? new Map();
  const secure = makeSecure({ ...options, store });
  const load = loader({
    '@/api/apiClient': { __esModule: true, default: makeClient(options.baseURL ?? httpUrl) },
    'expo-secure-store': secure,
  });
  return { ...load('services/binanceHttpHistoryConsent.ts'), secure, store };
}

function consentUi(options = {}) {
  const store = options.store ?? new Map();
  const secure = makeSecure({ store, available: options.available ?? true, setItem: options.setItem });
  const h = uiHarness({
    accountId: '42',
    confirmation: {
      boundaries: {
        'expo-secure-store': secure,
        '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 7, authenticated: true }, isLoading: false }) },
      },
    },
  });
  h.setBaseUrl(options.baseURL ?? httpUrl);
  h.setAdapter(async config => {
    if (config.url === '/binance/accounts/42/connection/') {
      return { data: { state: 'verified', public_key: null, key_type: 'Ed25519', last_checked_at: '2026-10-20T18:00:00Z' } };
    }
    if (config.method?.toLowerCase() === 'delete') return { data: {} };
    return { data: { state: 'not_linked', public_key: null, key_type: 'Ed25519', last_checked_at: null } };
  });
  const Control = h.load('components/binance/BinanceSavedHistoryHttpConsent.tsx').BinanceSavedHistoryHttpConsent;
  const props = { accountId: '42', serverUrl: options.baseURL ?? httpUrl, userId: '7', verified: true };
  const render = extra => h.render(Control, { ...props, ...extra });
  return { h, store, secure, render,
    open: async () => { render(); h.focus(); await flush(); },
    switchNode: (tree = render()) => {
      const node = elements(tree).find(candidate => candidate.props.testID === 'binance-saved-history-http-consent');
      assert.ok(node, 'Missing saved History HTTP consent switch');
      return node;
    } };
}

test('saved History HTTP consent is absent by default and stores only the exact user/account/backend scope', async () => {
  const module = consentModule();
  const scope = { userId: '7', serverUrl: httpUrl };
  assert.equal(await module.readHistoryHttpConsent(scope), null);
  const doc = await module.grantHistoryHttpConsent(scope, '42');
  assert.deepStrictEqual(plain(doc), { version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42'] });
  assert.equal(module.store.size, 1);
  const [[key, value]] = [...module.store.entries()];
  assert.match(key, /^binance_history_http_consent_v1\.7\./);
  assert.deepStrictEqual(Object.keys(JSON.parse(value)).sort(), ['accounts', 'serverUrl', 'userId', 'version']);
  assert.doesNotMatch(value, /token|api_key|secret|amount|balance|credential/i);
  assert.deepStrictEqual(plain(await module.readHistoryHttpConsent(scope)), plain(doc));
  assert.equal(module.hasHistoryHttpConsent(doc, '42'), true);
  assert.equal(module.hasHistoryHttpConsent(doc, '43'), false);
  assert.deepStrictEqual(plain(module.historyHttpPermission(doc, '42')),
    { accountId: '42', serverUrl: httpUrl, purpose: 'history_preview' });
});

test('a different user, HTTP backend or HTTPS session never inherits another grant', async () => {
  const module = consentModule();
  await module.grantHistoryHttpConsent({ userId: '7', serverUrl: httpUrl }, '42');
  assert.equal(await module.readHistoryHttpConsent({ userId: '8', serverUrl: httpUrl }), null);
  const otherBackend = 'http://other.invalid/api';
  const other = consentModule({ baseURL: otherBackend });
  assert.equal(await other.readHistoryHttpConsent({ userId: '7', serverUrl: otherBackend }), null);
  assert.throws(() => module.historyHttpConsentStorageKey({ userId: '7', serverUrl: 'http://other.invalid/api' }));
  assert.throws(() => module.historyHttpConsentStorageKey({ userId: '7', serverUrl: 'https://offline.invalid/api' }));
  assert.throws(() => module.historyHttpConsentStorageKey({ userId: '0', serverUrl: httpUrl }));
});

test('corrupt, mismatched or unavailable secure storage fails closed and never claims a save', async () => {
  const corrupt = consentModule();
  const scope = { userId: '7', serverUrl: httpUrl };
  const key = corrupt.historyHttpConsentStorageKey(scope);
  const store = new Map([[key, '{"version":1,"userId":"7","serverUrl":"http://100.94.252.73:8000/api","accounts":["42"],"token":"body"}' ]]);
  const corruptModule = consentModule({ store });
  await assert.rejects(corruptModule.readHistoryHttpConsent(scope));
  await assert.rejects(corruptModule.grantHistoryHttpConsent(scope, '43'));
  assert.equal(store.get(key).includes('43'), false);

  const unavailable = consentModule({ available: false });
  await assert.rejects(unavailable.readHistoryHttpConsent(scope));
  await assert.rejects(unavailable.grantHistoryHttpConsent(scope, '42'));

  const unverified = consentModule({ setItem: async () => {} });
  await assert.rejects(unverified.grantHistoryHttpConsent(scope, '42'));
});

test('updates serialize into one bounded document and revoke removes only the requested account', async () => {
  const module = consentModule();
  const scope = { userId: '7', serverUrl: httpUrl };
  await Promise.all(['42', '77', '84'].map(accountId => module.grantHistoryHttpConsent(scope, accountId)));
  assert.deepStrictEqual(plain((await module.readHistoryHttpConsent(scope)).accounts), ['42', '77', '84']);
  assert.equal(module.store.size, 1);

  const remaining = await module.revokeHistoryHttpConsent(scope, '77');
  assert.deepStrictEqual(plain(remaining.accounts), ['42', '84']);
  assert.deepStrictEqual(plain((await module.readHistoryHttpConsent(scope)).accounts), ['42', '84']);
  const empty = await module.revokeHistoryHttpConsent(scope);
  assert.deepStrictEqual(plain(empty.accounts), []);
  assert.deepStrictEqual(plain((await module.readHistoryHttpConsent(scope)).accounts), []);
  await assert.rejects(module.grantHistoryHttpConsent(scope, '../42'));
});

test('the account setting starts off, warns before enabling, verifies the save and revokes on switch off', async () => {
  const app = consentUi();
  const scope = { userId: '7', serverUrl: httpUrl };
  await app.open();
  assert.equal(app.switchNode().props.value, false);
  app.switchNode().props.onValueChange(true);
  assert.equal(app.h.alerts.length, 1);
  assert.match(app.h.alerts[0][1], /sin HTTPS/);
  assert.match(app.h.alerts[0][1], /token de sesión/);
  assert.match(app.h.alerts[0][1], /No se envían claves de API de Binance desde este dispositivo/);
  assert.match(app.h.alerts[0][1], /solo esta cuenta y este servidor/);
  assert.equal(app.store.size, 0);
  const cancel = app.h.alerts[0][2].find(action => action.style === 'cancel');
  cancel.onPress?.();
  assert.equal(app.switchNode().props.value, false);
  assert.equal(app.store.size, 0);

  app.switchNode().props.onValueChange(true);
  const confirm = app.h.alerts[0][2].find(action => action.text === 'Activar permiso');
  assert.ok(confirm);
  confirm.onPress();
  await flush();
  assert.equal(app.switchNode().props.value, true);
  const doc = JSON.parse([...app.store.values()][0]);
  assert.deepStrictEqual(plain(doc), { version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42'] });
  assert.match(text(app.render()), /HTTP guardado activo/);

  app.switchNode().props.onValueChange(false);
  await flush();
  assert.equal(app.switchNode().props.value, false);
  assert.deepStrictEqual(plain(JSON.parse([...app.store.values()][0]).accounts), []);
  assert.match(text(app.render()), /Permiso HTTP eliminado/);
});

test('a storage failure is shown as an error and never presented as an enabled or revoked grant', async () => {
  const failingWrite = consentUi({ setItem: async () => { throw new Error('secure storage denied'); } });
  await failingWrite.open();
  failingWrite.switchNode().props.onValueChange(true);
  failingWrite.h.alerts[0][2].find(action => action.text === 'Activar permiso').onPress();
  await flush();
  assert.equal(failingWrite.switchNode().props.value, false);
  assert.match(text(failingWrite.render()), /No se pudo guardar el permiso HTTP/);
  assert.doesNotMatch(text(failingWrite.render()), /HTTP guardado activo/);

  const store = new Map();
  const failingRead = consentUi({ store, available: false });
  store.set('ignored', 'value');
  await failingRead.open();
  assert.equal(failingRead.switchNode().props.value, false);
  assert.match(text(failingRead.render()), /No se pudo leer el permiso HTTP guardado/);
  assert.doesNotMatch(text(failingRead.render()), /HTTP guardado activo/);
});

test('only a verified authenticated account on the exact HTTP backend mounts the saved History control', async () => {
  const h = uiHarness({
    confirmation: { boundaries: {
      'expo-secure-store': makeSecure(),
      '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 7, authenticated: true }, isLoading: false }) },
    } },
  });
  h.setBaseUrl(httpUrl);
  let state = 'verified';
  h.setAdapter(async config => {
    if (config.method?.toLowerCase() === 'delete') return { data: {} };
    return { data: { state, public_key: state === 'verified' ? null : 'PUBLIC', key_type: 'Ed25519', last_checked_at: null } };
  });
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  const render = () => h.render(Screen, {});
  const savedControl = tree => elements(tree).find(node => typeof node.type === 'function' && node.type.name === 'BinanceSavedHistoryHttpConsent');
  render(); h.focus(); await flush();
  assert.ok(savedControl(render()));
  assert.equal(elements(render()).filter(node => node.props.testID === 'binance-http-permission').length, 0);

  state = 'pending';
  render(); h.focus(); await flush();
  assert.equal(savedControl(render()), undefined);
});

test('a confirmed local disconnect revokes only that account saved History HTTP grant', async () => {
  const store = new Map();
  store.set(consentKey('7', httpUrl), JSON.stringify({ version: 1, userId: '7', serverUrl: httpUrl, accounts: ['42', '77'] }));
  const app = consentUi({ store });
  const Screen = app.h.load('app/accounts/binance/[id].tsx').default;
  let tree = app.h.render(Screen, {});
  app.h.focus();
  await flush();
  tree = app.h.render(Screen, {});
  const disconnect = elements(tree).find(node => node.props.title === 'Desvincular');
  assert.ok(disconnect);
  disconnect.props.onPress();
  const confirm = app.h.alerts[0][2].find(action => action.style === 'destructive');
  assert.ok(confirm);
  confirm.onPress();
  await flush();
  assert.deepStrictEqual(plain(JSON.parse(store.get(consentKey('7', httpUrl))).accounts), ['77']);
});
