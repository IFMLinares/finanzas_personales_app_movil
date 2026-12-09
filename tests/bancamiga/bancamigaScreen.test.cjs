const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { uiHarness, elements, text, root } = require('../binance/binance-harness.cjs');

const tick = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const row = (index, overrides = {}) => ({
  line: index + 3,
  reference: `REF-${index}`,
  occurred_at: '2025-01-31T14:05:06',
  description: `Pago ${index}`,
  debit: '1234.5600',
  credit: null,
  balance: '10000.00',
  ...overrides,
});

const result = ({ rows = [row(0)], issues = [], file = {}, account = {} } = {}) => ({
  account: { id: '42', name: 'Bancamiga VES', currency: 'VES', ...account },
  file: {
    name: 'statement.csv', size: 184, encoding: 'utf-8', data_rows: rows.length,
    accepted_rows: rows.length, rejected_rows: issues.length, truncated: false, ...file,
  },
  rows,
  issues,
});

function setup({ accountId = '42', user = { id: 7, authenticated: true }, isLoading = false, origin = 'https://offline.invalid/api', syntheticOrigin = null } = {}) {
  const state = {
    origin,
    syntheticOrigin,
    auth: { user, isLoading },
    pickerResult: { canceled: true, assets: null },
    pickerCalls: [],
    validationError: null,
    serviceCalls: [],
    syntheticCalls: [],
    deferreds: [],
  };
  class FakePreviewError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  const boundaries = {
    '@/contexts/AuthContext': { useAuth: () => state.auth },
    'react-native': {
      View: 'View',
      ScrollView: 'ScrollView',
      FlatList: 'FlatList',
      TouchableOpacity: 'TouchableOpacity',
      Switch: 'Switch',
      ActivityIndicator: 'ActivityIndicator',
      Text: 'Text',
      Image: 'Image',
      Alert: { alert: () => {} },
      Platform: { OS: 'android' },
    },
    'expo-document-picker': {
      getDocumentAsync: async options => { state.pickerCalls.push(options); return state.pickerResult; },
    },
    '@/services/financeService': {
      financeService: {
        getAccount: async id => ({ id, name: 'Bancamiga VES', currency_detail: { code: 'VES', name: 'Bolívar', symbol: 'Bs' } }),
      },
    },
    '@/services/bancamigaPreviewService': {
      BANCAMIGA_PREVIEW_MAX_BYTES: 2 * 1024 * 1024,
      BANCAMIGA_PREVIEW_MAX_ROWS: 5000,
      getBancamigaPreviewOrigin: () => state.origin,
      getBancamigaSyntheticPreviewOrigin: () => state.syntheticOrigin,
      toBancamigaPickedFile: asset => asset ? { ...asset, browserFile: asset.browserFile ?? null } : null,
      validateBancamigaPickedFile: () => state.validationError,
      fetchBancamigaPreview: (scope, file, options) => {
        state.serviceCalls.push({ scope, file, options });
        const request = state.deferreds.shift();
        if (!request) throw new Error('unexpected preview call');
        return request.promise;
      },
      fetchBancamigaSyntheticPreview: (scope, options) => {
        state.syntheticCalls.push({ scope, options });
        const request = state.deferreds.shift();
        if (!request) throw new Error('unexpected synthetic preview call');
        return request.promise;
      },
      BancamigaPreviewError: FakePreviewError,
    },
  };
  const harness = uiHarness({ accountId, expand: ['AcceptedRow'], confirmation: { boundaries } });
  const Component = harness.load('app/accounts/bancamiga/preview/[id].tsx').default;
  return { harness, Component, state };
}

function render(ctx) {
  const tree = ctx.harness.render(ctx.Component, {});
  ctx.harness.focus();
  return tree;
}

const flatList = tree => elements(tree).find(node => node.type === 'FlatList');
const screenElements = tree => {
  const list = flatList(tree);
  const header = list && list.props ? list.props.ListHeaderComponent : null;
  return header ? [...elements(tree), ...elements(header)] : elements(tree);
};
const screenText = tree => {
  const list = flatList(tree);
  const header = list && list.props ? list.props.ListHeaderComponent : null;
  return text(header ? [tree, header] : tree);
};
const byType = (tree, type) => screenElements(tree).filter(node => node.type === type);
const button = (tree, title) => byType(tree, 'Button').find(node => node.props.title === title);
const alertNodes = tree => screenElements(tree).filter(node => node.props && node.props.accessibilityRole === 'alert');

async function pickValidFile(ctx) {
  ctx.state.pickerResult = { canceled: false, assets: [{ name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1' }] };
  let tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  tree = render(ctx);
  assert.ok(button(tree, 'Leer vista previa'));
  assert.equal(button(tree, 'Leer vista previa').props.disabled, false);
  return tree;
}

test('account screen shows the pinned account and requires an explicit pick and preview', async () => {
  const ctx = setup();
  let tree = render(ctx);
  assert.match(screenText(tree), /Cuenta #42/);
  assert.match(screenText(tree), /solo lectura/);
  assert.ok(button(tree, 'Seleccionar archivo CSV'));
  assert.equal(button(tree, 'Leer vista previa').props.disabled, true);
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Bancamiga VES/);
  assert.equal(ctx.state.serviceCalls.length, 0);
});

test('document picker is single-file CSV without copying the user source', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  assert.equal(ctx.state.pickerCalls.length, 1);
  const options = ctx.state.pickerCalls[0];
  assert.equal(options.copyToCacheDirectory, false);
  assert.equal(options.multiple, false);
  assert.ok(options.type.includes('text/csv'));
  assert.equal(ctx.state.serviceCalls.length, 0);
});

test('canceling the picker and invalid files stay in safe empty states', async () => {
  const ctx = setup();
  let tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /No se seleccionó ningún archivo/);

  ctx.state.validationError = 'Selecciona un archivo con extensión .csv.';
  ctx.state.pickerResult = { canceled: false, assets: [{ name: 'movements.txt', size: 184, uri: 'content://1' }] };
  tree = render(ctx);
  await button(tree, 'Seleccionar archivo CSV').props.onPress();
  await tick();
  tree = render(ctx);
  assert.equal(alertNodes(tree).length, 1);
  assert.match(text(alertNodes(tree)[0]), /extensión \.csv/);
  assert.equal(ctx.state.serviceCalls.length, 0);
});

test('loading, success, partial issues, truncation and 5000 virtualized rows', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const request = deferred();
  ctx.state.deferreds.push(request);
  const rows = Array.from({ length: 5000 }, (_, index) => row(index));
  const issues = [
    { line: 5002, code: 'invalid_credit', message: 'El crédito no es un importe decimal válido.' },
    { line: 5003, code: 'issues_truncated', message: 'Hay más de 200 filas con errores; se muestran solo las primeras 200.' },
  ];

  let tree = render(ctx);
  const pending = button(tree, 'Leer vista previa').props.onPress();
  tree = render(ctx);
  assert.match(screenText(tree), /Leyendo/);
  assert.ok(button(tree, 'Cancelar vista previa'));
  assert.equal(ctx.state.serviceCalls.length, 1);
  assert.equal(ctx.state.serviceCalls[0].scope.accountId, '42');
  assert.equal(ctx.state.serviceCalls[0].scope.userId, '7');
  assert.equal(ctx.state.serviceCalls[0].scope.serverUrl, 'https://offline.invalid/api');
  assert.equal(ctx.state.serviceCalls[0].file.name, 'statement.csv');

  request.resolve(result({ rows, issues, file: { data_rows: 5002, accepted_rows: 5000, rejected_rows: 2, truncated: true } }));
  await pending;
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Filas de datos: 5002 · Aceptadas: 5000 · Rechazadas: 2/);
  assert.match(screenText(tree), /Filas que necesitan revisión/);
  assert.match(screenText(tree), /Vista previa parcial/);
  assert.match(screenText(tree), /El crédito no es un importe decimal válido/);
  assert.match(screenText(tree), /Hay más de 200 filas con errores/);
  assert.match(screenText(tree), /límite de 5000 filas/);
  assert.equal(flatList(tree).props.data.length, 5000);
  assert.ok(flatList(tree).props.initialNumToRender < 5000);
  assert.match(text(flatList(tree).props.renderItem({ item: rows[0], index: 0 })), /Línea 3/);
  assert.match(text(flatList(tree).props.renderItem({ item: rows[0], index: 0 })), /1234\.5600/);
  assert.equal(/Guardar|Registrar|Confirmar|Nuevo Movimiento/.test(screenText(tree)), false);
});

test('an empty preview and a request error are explicit accessible states', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const emptyRequest = deferred();
  ctx.state.deferreds.push(emptyRequest);
  let tree = render(ctx);
  let pending = button(tree, 'Leer vista previa').props.onPress();
  emptyRequest.resolve(result({ rows: [], issues: [{ line: 3, code: 'invalid_date', message: 'La fecha no es válida (dd/mm/aa).' }], file: { data_rows: 1, accepted_rows: 0, rejected_rows: 1 } }));
  await pending;
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /No se encontraron filas aceptadas/);
  assert.equal(flatList(tree).props.data.length, 0);

  const failedRequest = deferred();
  ctx.state.deferreds.push(failedRequest);
  pending = button(tree, 'Leer vista previa').props.onPress();
  failedRequest.reject(new Error('No se pudo obtener la vista previa.'));
  await pending;
  await tick();
  tree = render(ctx);
  assert.equal(alertNodes(tree).length, 1);
  assert.match(text(alertNodes(tree)[0]), /No se pudo obtener la vista previa/);
});

test('canceling aborts the request and a stale response never replaces the new preview', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const first = deferred();
  const second = deferred();
  ctx.state.deferreds.push(first);
  let tree = render(ctx);
  const firstPending = button(tree, 'Leer vista previa').props.onPress();
  tree = render(ctx);
  assert.equal(ctx.state.serviceCalls[0].options.signal.aborted, false);

  await button(tree, 'Cancelar vista previa').props.onPress();
  await tick();
  assert.equal(ctx.state.serviceCalls[0].options.signal.aborted, true);
  tree = render(ctx);
  assert.match(screenText(tree), /Vista previa cancelada/);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);

  ctx.state.deferreds.push(second);
  const secondPending = button(tree, 'Leer vista previa').props.onPress();
  assert.equal(ctx.state.serviceCalls.length, 2);
  first.resolve(result({ rows: [row(0)], file: { data_rows: 1, accepted_rows: 1, rejected_rows: 0 } }));
  await firstPending;
  await tick();
  tree = render(ctx);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);

  second.resolve(result({ rows: [row(1, { description: 'Segunda vista' })], file: { data_rows: 1, accepted_rows: 1, rejected_rows: 0 } }));
  await secondPending;
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Filas aceptadas/);
  assert.equal(flatList(tree).props.data.length, 1);
  assert.match(text(flatList(tree).props.renderItem({ item: flatList(tree).props.data[0], index: 0 })), /Segunda vista/);
});

test('account, origin and session changes clear the previous preview', async () => {
  const accountCtx = setup();
  await pickValidFile(accountCtx);
  let request = deferred();
  accountCtx.state.deferreds.push(request);
  let tree = render(accountCtx);
  let pending = button(tree, 'Leer vista previa').props.onPress();
  request.resolve(result({ rows: [row(0)] }));
  await pending;
  await tick();
  tree = render(accountCtx);
  assert.match(screenText(tree), /Filas aceptadas/);
  accountCtx.harness.setId('43');
  tree = render(accountCtx);
  tree = render(accountCtx);
  assert.match(screenText(tree), /Cuenta #43/);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);

  const originCtx = setup();
  await pickValidFile(originCtx);
  request = deferred();
  originCtx.state.deferreds.push(request);
  tree = render(originCtx);
  pending = button(tree, 'Leer vista previa').props.onPress();
  request.resolve(result({ rows: [row(0)] }));
  await pending;
  await tick();
  tree = render(originCtx);
  assert.match(screenText(tree), /Filas aceptadas/);
  originCtx.state.origin = 'https://other.invalid/api';
  tree = render(originCtx);
  tree = render(originCtx);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);

  const sessionCtx = setup();
  await pickValidFile(sessionCtx);
  request = deferred();
  sessionCtx.state.deferreds.push(request);
  tree = render(sessionCtx);
  pending = button(tree, 'Leer vista previa').props.onPress();
  request.resolve(result({ rows: [row(0)] }));
  await pending;
  await tick();
  tree = render(sessionCtx);
  assert.match(screenText(tree), /Filas aceptadas/);
  sessionCtx.state.auth = { user: { id: 8, authenticated: true }, isLoading: false };
  tree = render(sessionCtx);
  tree = render(sessionCtx);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);
});

test('leaving the screen aborts the in-flight request', async () => {
  const ctx = setup();
  await pickValidFile(ctx);
  const request = deferred();
  ctx.state.deferreds.push(request);
  let tree = render(ctx);
  button(tree, 'Leer vista previa').props.onPress();
  assert.equal(ctx.state.serviceCalls[0].options.signal.aborted, false);
  ctx.harness.unmount();
  assert.equal(ctx.state.serviceCalls[0].options.signal.aborted, true);
});

test('missing session blocks the picker and an invalid origin shows an actionable message without claiming HTTPS is required', async () => {
  const noSession = setup({ user: null });
  let tree = render(noSession);
  assert.match(screenText(tree), /Inicia sesión/);
  assert.equal(button(tree, 'Seleccionar archivo CSV').props.disabled, true);

  const insecure = setup({ origin: null });
  tree = render(insecure);
  assert.match(screenText(tree), /dirección del servidor/i);
  assert.doesNotMatch(screenText(tree), /requiere HTTPS/i);
  assert.equal(button(tree, 'Seleccionar archivo CSV').props.disabled, true);
});

test('a plain-HTTP configured server keeps the picker and preview usable with a non-blocking warning', async () => {
  const ctx = setup({ origin: 'http://192.168.1.5:8000/api' });
  let tree = render(ctx);
  assert.doesNotMatch(screenText(tree), /requiere HTTPS/i);
  assert.match(screenText(tree), /HTTP/);
  assert.match(screenText(tree), /sin cifrar/i);
  assert.match(screenText(tree), /token/i);
  assert.equal(alertNodes(tree).length, 0, 'the warning must not block or present as an error');
  const picker = button(tree, 'Seleccionar archivo CSV');
  assert.ok(picker);
  assert.equal(picker.props.disabled, false);

  tree = await pickValidFile(ctx);
  assert.ok(alertNodes(tree).length === 0);
});

test('a demo HTTP config keeps the regular picker and exposes the synthetic action separately', async () => {
  const ctx = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN });
  let tree = render(ctx);
  const picker = button(tree, 'Seleccionar archivo CSV');
  assert.ok(picker, 'the regular picker is still available with a demo config');
  assert.equal(picker.props.disabled, false);
  const synthetic = button(tree, 'Probar con CSV sintético');
  assert.ok(synthetic, 'the credential-free synthetic action stays explicitly available');
  assert.equal(synthetic.props.disabled, false);
  assert.match(screenText(tree), /sin tu sesión|sin credenciales/i);
  assert.doesNotMatch(screenText(tree), /requiere HTTPS/i);
  assert.equal(alertNodes(tree).length, 0);
});

test('the preview screen has no logging, storage, telemetry or ledger path', () => {
  const source = fs.readFileSync(path.join(root, 'app/accounts/bancamiga/preview/[id].tsx'), 'utf8');
  assert.equal(/console\.|AsyncStorage|SecureStore|localStorage|sessionStorage|telemetry/.test(source), false);
  assert.equal(/transactionService|ENDPOINTS\.TRANSACTIONS|\/transactions|classification|dedup/i.test(source), false);
});

const SYNTHETIC_ORIGIN = 'http://100.64.5.7:8000/api';

test('a demo HTTP origin exposes the explicit synthetic action without opening the picker', async () => {
  const ctx = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN });
  let tree = render(ctx);
  assert.match(screenText(tree), /prueba sintética/i);
  assert.ok(button(tree, 'Seleccionar archivo CSV'), 'the regular picker remains available');
  assert.equal(alertNodes(tree).length, 0);

  const synthetic = button(tree, 'Probar con CSV sintético');
  assert.ok(synthetic, 'the synthetic demo action is explicit');
  assert.equal(synthetic.props.disabled, false);

  const request = deferred();
  ctx.state.deferreds.push(request);
  const pending = synthetic.props.onPress();
  tree = render(ctx);
  assert.match(screenText(tree), /Leyendo/);
  assert.ok(button(tree, 'Cancelar vista previa'));

  assert.equal(ctx.state.syntheticCalls.length, 1);
  assert.equal(ctx.state.serviceCalls.length, 0);
  assert.equal(ctx.state.pickerCalls.length, 0);
  assert.equal(ctx.state.syntheticCalls[0].scope.accountId, '42');
  assert.equal(ctx.state.syntheticCalls[0].scope.userId, '7');
  assert.equal(ctx.state.syntheticCalls[0].scope.serverUrl, SYNTHETIC_ORIGIN);
  assert.equal(ctx.state.syntheticCalls[0].options.signal.aborted, false);

  request.resolve(result());
  await pending;
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Filas aceptadas/);
  assert.equal(flatList(tree).props.data.length, 1);
});

test('a demo config clears stale selections and previews on account, origin and session changes', async () => {
  const regular = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN });
  let tree = await pickValidFile(regular);
  assert.match(screenText(tree), /Archivo seleccionado/);

  regular.state.origin = null;
  regular.state.syntheticOrigin = null;
  tree = render(regular);
  tree = render(regular);
  assert.match(screenText(tree), /dirección del servidor/i);
  assert.equal(button(tree, 'Seleccionar archivo CSV').props.disabled, true);
  assert.equal(/Archivo seleccionado/.test(screenText(tree)), false);
  assert.equal(button(tree, 'Probar con CSV sintético'), undefined);
  assert.equal(regular.state.serviceCalls.length, 0);

  const ctx = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN });
  let request = deferred();
  ctx.state.deferreds.push(request);
  tree = render(ctx);
  let pending = button(tree, 'Probar con CSV sintético').props.onPress();
  request.resolve(result());
  await pending;
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Filas aceptadas/);

  ctx.state.auth = { user: { id: 8, authenticated: true }, isLoading: false };
  tree = render(ctx);
  tree = render(ctx);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);

  request = deferred();
  ctx.state.deferreds.push(request);
  tree = render(ctx);
  pending = button(tree, 'Probar con CSV sintético').props.onPress();
  request.resolve(result());
  await pending;
  await tick();
  tree = render(ctx);
  assert.match(screenText(tree), /Filas aceptadas/);

  ctx.state.origin = 'https://other.invalid/api';
  ctx.state.syntheticOrigin = null;
  tree = render(ctx);
  tree = render(ctx);
  assert.equal(/Filas aceptadas/.test(screenText(tree)), false);
  assert.equal(button(tree, 'Probar con CSV sintético'), undefined);
  assert.equal(ctx.state.pickerCalls.length, 0);

  const noSession = setup({ origin: SYNTHETIC_ORIGIN, syntheticOrigin: SYNTHETIC_ORIGIN, user: null });
  tree = render(noSession);
  assert.match(screenText(tree), /Inicia sesión/);
  assert.equal(button(tree, 'Probar con CSV sintético').props.disabled, true);
  assert.equal(button(tree, 'Seleccionar archivo CSV').props.disabled, true);
});

test('an HTTPS or loopback origin keeps the picker and hides the synthetic action unless it matches the same origin', async () => {
  const ctx = setup({ syntheticOrigin: SYNTHETIC_ORIGIN });
  let tree = render(ctx);
  assert.ok(button(tree, 'Seleccionar archivo CSV'));
  assert.equal(button(tree, 'Probar con CSV sintético'), undefined);
  assert.match(screenText(tree), /No hay ningún archivo seleccionado/);

  await pickValidFile(ctx);
  tree = render(ctx);
  assert.equal(button(tree, 'Probar con CSV sintético'), undefined);
  assert.equal(button(tree, 'Leer vista previa').props.disabled, false);
});
