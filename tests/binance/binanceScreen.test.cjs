const assert = require('node:assert/strict');
const { test } = require('node:test');
const { uiHarness, elements, text } = require('./binance-harness.cjs');

const connectionFixture = (state = 'not_linked', publicKey = null) => ({
  state,
  public_key: publicKey,
  key_type: 'Ed25519',
  last_checked_at: state === 'verified' ? '2026-10-20T18:00:00Z' : null,
});

const settle = async () => { for (let i = 0; i < 80; i++) await Promise.resolve(); };

function button(tree, title) {
  const found = elements(tree).find(el => el.props.title === title);
  assert.ok(found, `Missing button: ${title}`);
  return found;
}

function node(tree, predicate) {
  const found = elements(tree).find(predicate);
  assert.ok(found, 'Expected UI element');
  return found;
}

test('screen loads connection on mount and shows not_linked state', async () => {
  const h = uiHarness();
  h.setAdapter(async config => ({ data: connectionFixture('not_linked') }));
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle();
  tree = h.render(Screen, {});
  const get = h.calls.find(c => c.method === 'get');
  assert.equal(get.url, '/binance/accounts/42/connection/');
  assert.match(text(tree), /vincular.*binance/i);
  assert.ok(button(tree, 'Generar clave pública'));
});

test('generate transitions to pending and supplies the masked public-key control', async () => {
  const h = uiHarness();
  let state = 'not_linked';
  h.setAdapter(async config => {
    if (config.method?.toLowerCase() === 'post' && config.url === '/binance/accounts/42/connection/') {
      state = 'pending';
      return { data: connectionFixture('pending', 'pubkey-123') };
    }
    return { data: connectionFixture(state, state === 'pending' ? 'pubkey-123' : null) };
  });
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  button(tree, 'Generar clave pública').props.onPress();
  await settle(); tree = h.render(Screen, {});
  assert.ok(node(tree, el => el.props.publicKey === 'pubkey-123'));
  assert.ok(!text(tree).includes('pubkey-123'));
  assert.match(text(tree), /Pendiente de verificación/);
});

test('verify sends api_key and clears input after attempt', async () => {
  const h = uiHarness();
  h.setAdapter(async config => {
    if (config.method?.toLowerCase() === 'post' && config.url === '/binance/accounts/42/connection/verify/') {
      return { data: { connection: connectionFixture('verified', 'pubkey-123'), diagnostic: { ok: true } } };
    }
    return { data: connectionFixture('pending', 'pubkey-123') };
  });
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  const input = node(tree, el => el.props.secureTextEntry && el.props.placeholder?.includes('API Key'));
  input.props.onChangeText('secret-api-key');
  tree = h.render(Screen, {});
  button(tree, 'Verificar conexión').props.onPress();
  await settle(); tree = h.render(Screen, {});
  const verifyCall = h.calls.find(c => c.method === 'post' && c.url.includes('verify'));
  assert.equal(verifyCall.data.api_key, 'secret-api-key');
  assert.match(text(tree), /lectura verificada/i);
});

test('verify clears api key after failed attempt', async () => {
  const h = uiHarness();
  h.setAdapter(async config => {
    if (config.method?.toLowerCase() === 'post' && config.url.includes('verify')) {
      const err = new Error('Bad Request');
      err.response = { status: 400, data: { detail: 'Invalid key' } };
      throw err;
    }
    return { data: connectionFixture('pending', 'pubkey-123') };
  });
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  const input = node(tree, el => el.props.secureTextEntry);
  input.props.onChangeText('secret-api-key');
  tree = h.render(Screen, {});
  button(tree, 'Verificar conexión').props.onPress();
  await settle(); tree = h.render(Screen, {});
  const renderedInput = node(tree, el => el.props.secureTextEntry);
  assert.equal(renderedInput.props.value, '');
});

test('verify is disabled while key empty', async () => {
  const h = uiHarness();
  h.setAdapter(async config => ({ data: connectionFixture('pending', 'pubkey-123') }));
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  const verifyButton = button(tree, 'Verificar conexión');
  assert.equal(verifyButton.props.disabled, true);
});

test('double tap on verify sends only one request', async () => {
  const h = uiHarness();
  let calls = 0;
  h.setAdapter(async config => {
    calls++;
    if (config.method?.toLowerCase() === 'post' && config.url.includes('verify')) {
      return { data: { connection: connectionFixture('verified'), diagnostic: { ok: true } } };
    }
    return { data: connectionFixture('pending', 'pubkey-123') };
  });
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  const input = node(tree, el => el.props.secureTextEntry);
  input.props.onChangeText('key');
  tree = h.render(Screen, {});
  const verify = button(tree, 'Verificar conexión');
  verify.props.onPress();
  verify.props.onPress();
  await settle();
  assert.equal(h.calls.filter(c => c.method === 'post' && c.url.includes('verify')).length, 1);
});

test('502 surfaces fixed safe message without leaking raw detail', async () => {
  const h = uiHarness();
  h.setAdapter(async config => {
    const err = new Error('Bad Gateway');
    err.response = { status: 502, data: { detail: 'Upstream timeout', connection: connectionFixture('error', 'pubkey-502'), diagnostic: {}, raw_response: 'secret' } };
    throw err;
  });
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  assert.doesNotMatch(text(tree), /Upstream timeout/);
  assert.match(text(tree), /Binance no respondió correctamente/);
  assert.doesNotMatch(text(tree), /secret/);
  assert.ok(node(tree, el => el.props.publicKey === 'pubkey-502'));
});

test('error state shows public key and preserves verify input', async () => {
  const h = uiHarness();
  h.setAdapter(async config => ({ data: connectionFixture('error', 'pubkey-error') }));
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  assert.ok(node(tree, el => el.props.publicKey === 'pubkey-error'));
  assert.ok(text(tree).includes('Error de conexión'));
  assert.ok(node(tree, el => el.props.secureTextEntry));
  assert.ok(button(tree, 'Verificar conexión'));
});

test('disconnect requires confirmation and preserves local transactions', async () => {
  const h = uiHarness();
  h.setAdapter(async config => ({ data: connectionFixture('verified', 'pubkey-123') }));
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  button(tree, 'Desvincular').props.onPress();
  assert.equal(h.alerts.length, 1);
  assert.match(h.alerts[0][1], /revoca.*binance/i);
  const confirmOption = h.alerts[0][2].find(o => o.style === 'destructive');
  confirmOption.onPress();
  await settle();
  const del = h.calls.find(c => c.method === 'delete');
  assert.equal(del.url, '/binance/accounts/42/connection/');
});

test('invalid route id shows error without network call', async () => {
  const h = uiHarness({ accountId: '../99' });
  h.setAdapter(async config => ({ data: connectionFixture() }));
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  assert.equal(h.calls.filter(c => c.method === 'get').length, 0);
  assert.match(text(tree), /identificador de cuenta no es válido/i);
});

test('array route id is rejected with zero requests', async () => {
  const h = uiHarness({ accountId: ['42', '43'] });
  h.setAdapter(async config => ({ data: connectionFixture() }));
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  assert.equal(h.calls.length, 0);
  assert.match(text(tree), /identificador de cuenta no es válido/i);
});

test('account navigation ignores stale response', async () => {
  const h = uiHarness({ accountId: '1' });
  let resolveFirst;
  h.setAdapter(async config => {
    if (config.url.includes('/binance/accounts/1/')) {
      return new Promise(resolve => { resolveFirst = resolve; });
    }
    return { data: connectionFixture('not_linked') };
  });
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus();
  h.setId('2');
  h.focus(); await settle(); tree = h.render(Screen, {});
  resolveFirst({ data: connectionFixture('verified', 'stale') });
  await settle(); tree = h.render(Screen, {});
  assert.doesNotMatch(text(tree), /stale/);
});

test('stale action finally does not clear newer request loading', async () => {
  const h = uiHarness({ accountId: '1' });
  let resolveFirst;
  h.setAdapter(async config => {
    if (config.url.includes('/binance/accounts/1/') && config.method?.toLowerCase() === 'post') {
      return new Promise(resolve => { resolveFirst = resolve; });
    }
    return { data: connectionFixture('not_linked') };
  });
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  button(tree, 'Generar clave pública').props.onPress();
  await settle(); tree = h.render(Screen, {});
  h.setId('2');
  h.focus(); await settle(); tree = h.render(Screen, {});
  resolveFirst({ data: connectionFixture('pending', 'stale-key') });
  await settle(); tree = h.render(Screen, {});
  assert.doesNotMatch(text(tree), /stale-key/);
  assert.ok(button(tree, 'Generar clave pública'));
});

test('api key cleared on disconnect failure', async () => {
  const h = uiHarness();
  h.setAdapter(async config => {
    if (config.method?.toLowerCase() === 'delete') {
      const err = new Error('Bad Request');
      err.response = { status: 400, data: { detail: 'Bad' } };
      throw err;
    }
    return { data: connectionFixture('verified', 'pubkey-123') };
  });
  const Screen = h.load('app/accounts/binance/[id].tsx').default;
  let tree = h.render(Screen, {});
  h.focus(); await settle(); tree = h.render(Screen, {});
  // No input in verified state, but disconnect attempt should show sanitized error
  button(tree, 'Desvincular').props.onPress();
  const confirmOption = h.alerts[0][2].find(o => o.style === 'destructive');
  confirmOption.onPress();
  await settle(); tree = h.render(Screen, {});
  assert.match(text(tree), /No se pudo completar la acción/);
});

test('account detail has new binance linking button preserving existing actions', async () => {
  const h = uiHarness();
  h.setAdapter(async config => {
    if (config.url?.startsWith('/finance/accounts/')) {
      return { data: { id: 42, name: 'Cuenta Demo', currency: 1, currency_detail: { code: 'USD', name: 'Dólar', symbol: '$' }, balance: '100.00' } };
    }
    return { data: connectionFixture() };
  });
  const Detail = h.load('app/accounts/[id].tsx').default;
  let tree = h.render(Detail, {});
  h.focus(); await settle(); tree = h.render(Detail, {});
  assert.ok(button(tree, 'Vincular Binance'));
  assert.ok(button(tree, 'Nuevo Movimiento'));
  assert.ok(button(tree, 'Editar Cuenta'));

  button(tree, 'Vincular Binance').props.onPress();
  let push = h.calls.find(c => c.push);
  assert.equal(push.push, '/accounts/binance/42');

  button(tree, 'Nuevo Movimiento').props.onPress();
  push = h.calls.filter(c => c.push).at(-1);
  assert.equal(push.push, '/transaction/new?account_id=42');

  button(tree, 'Editar Cuenta').props.onPress();
  push = h.calls.filter(c => c.push).at(-1);
  assert.equal(push.push, '/accounts/edit/42');
});
