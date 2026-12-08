const assert = require('node:assert/strict');
const { test } = require('node:test');
const { uiHarness, elements, text } = require('./binance-harness.cjs');

const PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\nExample+Public/Key=\n-----END PUBLIC KEY-----\n';
const PUBLIC_KEY_CONTENT = 'Example+Public/Key=';
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const find = (tree, id) => {
  const result = elements(tree).find(node => node.props.testID === id);
  assert.ok(result, `Missing control: ${id}`);
  return result;
};

function setup() {
  const h = uiHarness();
  const Field = h.load('components/binance/BinancePublicKeyField.tsx').BinancePublicKeyField;
  const render = (publicKey = PUBLIC_KEY) => h.render(Field, { publicKey });
  render(); h.focus();
  return { h, render };
}

test('public key is a readable, masked, read-only input with an adjacent copy button', () => {
  const { h, render } = setup();
  const tree = render();
  const input = find(tree, 'binance-public-key-input');
  const copy = find(tree, 'binance-copy-public-key');
  assert.equal(input.props.value, PUBLIC_KEY_CONTENT);
  assert.equal(input.props.secureTextEntry, true);
  assert.equal(input.props.editable, false);
  assert.equal(input.props.showSoftInputOnFocus, false);
  assert.equal(input.props.style.color, '#F9FAFB');
  assert.match(find(tree, 'binance-public-key-row').props.className, /flex-row/);
  assert.equal(copy.props.accessibilityLabel, 'Copiar clave pública');
  assert.equal(copy.props.disabled, false);
  assert.equal(h.clipboardCalls.length, 0);
  assert.ok(!text(tree).includes('BEGIN PUBLIC KEY'));
});

test('the reused Input eye reveals and hides the read-only public key', () => {
  const { render } = setup();
  const props = find(render(), 'binance-public-key-input').props;
  const inputHarness = uiHarness();
  const Input = inputHarness.load('components/ui/Input.tsx').Input;
  const renderInput = () => inputHarness.render(Input, props);
  let tree = renderInput();
  const nativeInput = () => elements(tree).find(node => node.type === 'TextInput');
  const eye = () => elements(tree).find(node => node.type === 'TouchableOpacity');
  assert.equal(nativeInput().props.secureTextEntry, true);
  eye().props.onPress(); tree = renderInput();
  assert.equal(nativeInput().props.secureTextEntry, false);
  assert.equal(nativeInput().props.value, PUBLIC_KEY_CONTENT);
  assert.equal(nativeInput().props.style.color, '#F9FAFB');
  eye().props.onPress(); tree = renderInput();
  assert.equal(nativeInput().props.secureTextEntry, true);
});

test('copy exports complete PEM and confirms after clipboard success', async () => {
  const { h, render } = setup();
  let resolve;
  h.setClipboardAdapter(() => new Promise(done => { resolve = done; }));
  const pending = find(render(), 'binance-copy-public-key').props.onPress();
  let tree = render();
  assert.deepEqual(h.clipboardCalls, [PUBLIC_KEY]);
  assert.equal(find(tree, 'binance-copy-public-key').props.disabled, true);
  assert.doesNotMatch(text(tree), /Clave pública copiada/);
  resolve(true); await pending; await settle(); tree = render();
  assert.match(text(tree), /Clave pública copiada/);
  assert.ok(elements(tree).some(node => node.props.name === 'checkmark-outline'));
  assert.ok(elements(tree).some(node => node.props.accessibilityLiveRegion === 'polite'));
});

test('display stays clean while clipboard includes one complete PEM envelope', async () => {
  for (const publicKey of [
    PUBLIC_KEY,
    PUBLIC_KEY.replace(/\n/g, '\r\n'),
    '-----BEGIN PUBLIC KEY-----\nExample+Public/\nKey=\n-----END PUBLIC KEY-----',
    PUBLIC_KEY_CONTENT,
  ]) {
    const { h, render } = setup();
    render(publicKey); h.focus();
    const tree = render(publicKey);
    assert.equal(find(tree, 'binance-public-key-input').props.value, PUBLIC_KEY_CONTENT);
    await find(tree, 'binance-copy-public-key').props.onPress();
    assert.deepEqual(h.clipboardCalls, [PUBLIC_KEY]);
    assert.equal(h.clipboardCalls[0].split('\n')[1], PUBLIC_KEY_CONTENT);
  }
});

for (const failure of ['false', 'rejection']) {
  test(`clipboard ${failure} shows a safe error and allows retry`, async () => {
    const { h, render } = setup();
    h.setClipboardAdapter(async () => {
      if (failure === 'rejection') throw new Error('private-platform-error');
      return false;
    });
    await find(render(), 'binance-copy-public-key').props.onPress();
    let tree = render();
    assert.match(text(tree), /No se pudo copiar/);
    assert.doesNotMatch(text(tree), /copiada|private-platform-error/);
    assert.equal(find(tree, 'binance-copy-public-key').props.disabled, false);
    h.setClipboardAdapter(async () => true);
    await find(tree, 'binance-copy-public-key').props.onPress(); tree = render();
    assert.match(text(tree), /Clave pública copiada/);
  });
}

test('same-frame repeated presses issue only one clipboard write', async () => {
  const { h, render } = setup();
  let resolve;
  h.setClipboardAdapter(() => new Promise(done => { resolve = done; }));
  const press = find(render(), 'binance-copy-public-key').props.onPress;
  const first = press(); const second = press();
  assert.equal(h.clipboardCalls.length, 1);
  resolve(true); await first; await second;
});

test('a changed key cannot receive stale copied feedback from the previous key', async () => {
  const { h, render } = setup();
  let resolve;
  h.setClipboardAdapter(() => new Promise(done => { resolve = done; }));
  const pending = find(render(), 'binance-copy-public-key').props.onPress();
  render('new-public-key'); h.focus();
  resolve(true); await pending; await settle();
  const tree = render('new-public-key');
  assert.doesNotMatch(text(tree), /Clave pública copiada/);
  assert.equal(find(tree, 'binance-public-key-input').props.key, 'new-public-key');
});

test('copy completion after unmount does not report success', async () => {
  const { h, render } = setup();
  let resolve;
  h.setClipboardAdapter(() => new Promise(done => { resolve = done; }));
  const pending = find(render(), 'binance-copy-public-key').props.onPress();
  h.unmount(); resolve(true); await pending; await settle();
  assert.doesNotMatch(text(render()), /Clave pública copiada/);
});
