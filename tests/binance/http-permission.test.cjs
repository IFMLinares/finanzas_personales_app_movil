const assert = require('node:assert/strict');
const { test } = require('node:test');
const { uiHarness, elements, text } = require('./binance-harness.cjs');

const HTTP_SERVER = 'http://100.94.252.73:8000/api';
const switchFor = tree => {
  const control = elements(tree).find(node => node.props.testID === 'binance-http-permission');
  assert.ok(control, 'Missing HTTP permission switch');
  return control;
};

function permissionHarness() {
  const h = uiHarness();
  const changes = [];
  const Control = h.load('components/binance/BinanceHttpPermissionControl.tsx').BinanceHttpPermissionControl;
  const props = {
    accountId: '42', serverUrl: HTTP_SERVER,
    onPermissionChange: value => changes.push(value),
  };
  const render = extra => h.render(Control, { ...props, ...extra });
  render(); h.focus();
  changes.length = 0;
  return { h, changes, render };
}

test('HTTP permission defaults off and requires an explicit warning confirmation', () => {
  const { h, changes, render } = permissionHarness();
  let tree = render();
  assert.equal(switchFor(tree).props.value, false);
  assert.match(text(tree), /100\.94\.252\.73:8000/);
  assert.equal(changes.length, 0);
  switchFor(tree).props.onValueChange(true);
  assert.equal(h.alerts.length, 1);
  assert.match(h.alerts[0][1], /sin HTTPS/);
  assert.match(h.alerts[0][1], /Tailscale/);
  const confirm = h.alerts[0][2].find(action => action.text === 'Permitir HTTP');
  assert.ok(confirm);
  assert.equal(changes.length, 0);
  confirm.onPress(); tree = render();
  assert.equal(switchFor(tree).props.value, true);
  assert.equal(changes.at(-1).accountId, '42');
  assert.equal(changes.at(-1).serverUrl, HTTP_SERVER);
  switchFor(tree).props.onValueChange(false); tree = render();
  assert.equal(switchFor(tree).props.value, false);
  assert.equal(changes.at(-1), null);
});

test('cancel leaves HTTP permission disabled', () => {
  const { h, changes, render } = permissionHarness();
  switchFor(render()).props.onValueChange(true);
  const cancel = h.alerts[0][2].find(action => action.style === 'cancel');
  assert.ok(cancel);
  cancel.onPress?.();
  assert.equal(switchFor(render()).props.value, false);
  assert.equal(changes.length, 0);
});

test('account or server change revokes permission and rejects stale confirmation', () => {
  for (const extra of [{ accountId: '43' }, { serverUrl: 'http://other.invalid/api' }]) {
    const { h, changes, render } = permissionHarness();
    switchFor(render()).props.onValueChange(true);
    const oldConfirm = h.alerts[0][2].find(action => action.text === 'Permitir HTTP');
    render(extra); h.focus(); oldConfirm.onPress();
    assert.equal(switchFor(render(extra)).props.value, false);
    assert.ok(changes.every(value => value === null));
  }
});

test('leaving the screen revokes consent and cannot persist an old dialog decision', () => {
  const { h, changes, render } = permissionHarness();
  switchFor(render()).props.onValueChange(true);
  const oldConfirm = h.alerts[0][2].find(action => action.text === 'Permitir HTTP');
  h.unmount(); oldConfirm.onPress();
  assert.ok(changes.every(value => value === null));
});

test('blur and refocus require new consent even when returning to the same account', () => {
  const { h, changes, render } = permissionHarness();
  switchFor(render()).props.onValueChange(true);
  const oldConfirm = h.alerts[0][2].find(action => action.text === 'Permitir HTTP');
  h.blur(); render(); h.focus(); oldConfirm.onPress();
  assert.equal(switchFor(render()).props.value, false);
  assert.ok(changes.every(value => value === null));
});

test('the account screen forwards consent to exactly its verification request', async () => {
  const h = uiHarness(); h.setBaseUrl(HTTP_SERVER);
  h.setAdapter(async config => ({ data: config.url.endsWith('/verify/') ? {
    connection: { state: 'verified', public_key: 'PUBLIC', key_type: 'Ed25519', last_checked_at: null },
    diagnostic: { status: 'ok' },
  } : { state: 'pending', public_key: 'PUBLIC', key_type: 'Ed25519', last_checked_at: null } }));
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  h.render(Screen, {}); h.focus();
  for (let i = 0; i < 80; i++) await Promise.resolve();
  let tree = h.render(Screen, {});
  const controlProps = elements(tree).find(node => node.props.serverUrl === HTTP_SERVER).props;
  const child = uiHarness();
  const Control = child.load('components/binance/BinanceHttpPermissionControl.tsx').BinanceHttpPermissionControl;
  child.render(Control, controlProps); child.focus();
  switchFor(child.render(Control, controlProps)).props.onValueChange(true);
  child.alerts[0][2].find(action => action.text === 'Permitir HTTP').onPress();
  elements(tree).find(node => node.props.placeholder?.includes('API Key')).props.onChangeText('GeneratedOnlyApiKey123456');
  tree = h.render(Screen, {});
  elements(tree).find(node => node.props.title === 'Verificar conexión').props.onPress();
  for (let i = 0; i < 80; i++) await Promise.resolve();
  const calls = h.calls.filter(call => call.url?.endsWith('/verify/'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].baseURL, HTTP_SERVER);
  assert.deepEqual(Object.keys(calls[0].data), ['api_key']);
  assert.equal(calls[0].data.api_key, 'GeneratedOnlyApiKey123456');
  assert.match(text(h.render(Screen, {})), /Lectura verificada/);
  child.unmount();
});

test('service pins approval to the actual selected backend rather than a stale environment URL', async () => {
  const h = uiHarness();
  h.setBaseUrl(HTTP_SERVER);
  const { binanceService, getBinanceServerUrl } = h.load('services/binanceService.ts');
  await assert.rejects(binanceService.verifyConnection(42, 'GeneratedOnlyApiKey123456'));
  assert.equal(h.calls.length, 0);
  const httpPermission = { accountId: '42', serverUrl: getBinanceServerUrl() };
  h.setBaseUrl('http://other.invalid/api');
  await assert.rejects(binanceService.verifyConnection(42, 'GeneratedOnlyApiKey123456', { httpPermission }));
  assert.equal(h.calls.length, 0);
});

test('HTTP consent does not permit unsupported or credential-bearing URL schemes', async () => {
  for (const serverUrl of ['ftp://offline.invalid/api', 'http://user:password@offline.invalid/api',
    'http://offline.invalid/api?token=dummy', 'http://offline.invalid/api#fragment']) {
    const h = uiHarness(); h.setBaseUrl(serverUrl);
    const { binanceService } = h.load('services/binanceService.ts');
    await assert.rejects(binanceService.verifyConnection(42, 'GeneratedOnlyApiKey123456', {
      httpPermission: { accountId: '42', serverUrl },
    }));
    assert.equal(h.calls.length, 0);
  }
});
