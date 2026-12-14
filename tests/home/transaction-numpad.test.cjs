const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements, text } = require('../vehicles/finance-options-harness.cjs');

test('compact numpad hides trash/clear button and keeps single ⌫', () => {
  const h = harness();
  h.mount(h.load('components/ui/CustomNumpad.tsx').CustomNumpad, {
    onPress: () => {},
    onDelete: () => {},
    onClear: () => {},
    onConfirm: () => {},
    compact: true,
  });
  const tree = h.render();
  const trashButtons = elements(tree).filter(node =>
    node.type === 'Ionicons' && node.props.name === 'trash-outline'
  );
  assert.equal(trashButtons.length, 0, 'Compact mode must not render trash button');
  const backspace = elements(tree).find(node =>
    node.type === 'Ionicons' && node.props.name === 'backspace-outline'
  );
  assert.ok(backspace, 'Compact mode must keep ⌫ button');
});

test('compact numpad keeps 00 key and calls onPress with "00"', () => {
  const pressed = [];
  const h = harness();
  h.mount(h.load('components/ui/CustomNumpad.tsx').CustomNumpad, {
    onPress: key => pressed.push(key),
    onDelete: () => {},
    onConfirm: () => {},
    compact: true,
  });
  const tree = h.render();
  const zeroZeroButton = elements(tree).find(node =>
    node.type === 'TouchableOpacity' && text(node).includes('00')
  );
  assert.ok(zeroZeroButton, 'Compact mode must keep 00 button');
  zeroZeroButton.props.onPress();
  assert.deepEqual(pressed, ['00']);
});

test('default numpad (no compact prop) keeps trash button for backward compatibility', () => {
  const h = harness();
  h.mount(h.load('components/ui/CustomNumpad.tsx').CustomNumpad, {
    onPress: () => {},
    onDelete: () => {},
    onClear: () => {},
    onConfirm: () => {},
  });
  const tree = h.render();
  const trashButtons = elements(tree).filter(node =>
    node.type === 'Ionicons' && node.props.name === 'trash-outline'
  );
  assert.equal(trashButtons.length, 1, 'Default mode must keep trash button');
});

test('compact numpad confirm button fills right column with text label', () => {
  const h = harness();
  h.mount(h.load('components/ui/CustomNumpad.tsx').CustomNumpad, {
    onPress: () => {},
    onDelete: () => {},
    onClear: () => {},
    onConfirm: () => {},
    compact: true,
    confirmLabel: 'CONFIRMAR',
  });
  const tree = h.render();
  const confirmButton = elements(tree).find(node =>
    node.type === 'TouchableOpacity' && text(node).includes('CONFIRMAR')
  );
  assert.ok(confirmButton, 'Compact mode must render confirm button with text');
  // In compact mode, confirm should fill the column vertically
  assert.match(confirmButton.props.className || '', /flex-1/, 'Confirm button must fill available vertical space');
});

test('compact numpad still triggers onConfirm when confirm button pressed', () => {
  let confirmed = false;
  const h = harness();
  h.mount(h.load('components/ui/CustomNumpad.tsx').CustomNumpad, {
    onPress: () => {},
    onDelete: () => {},
    onConfirm: () => { confirmed = true; },
    compact: true,
    confirmLabel: 'CONFIRMAR',
  });
  const tree = h.render();
  const confirmButton = elements(tree).find(node =>
    node.type === 'TouchableOpacity' && text(node).includes('CONFIRMAR')
  );
  confirmButton.props.onPress();
  assert.equal(confirmed, true, 'Confirm button must trigger onConfirm callback');
});
