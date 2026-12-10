const assert = require('node:assert/strict');
const { test } = require('node:test');
const { uiHarness, elements } = require('../binance/binance-harness.cjs');

const tick = () => new Promise(resolve => setImmediate(resolve));

test('account detail preserves existing actions and adds the account-scoped Bancamiga preview entry', async () => {
  const harness = uiHarness({
    accountId: '42',
    confirmation: {
      boundaries: {
        '@/services/financeService': {
          financeService: {
            getAccount: async id => ({
              id,
              name: 'Bancamiga VES',
              balance: '100.00',
              currency: 1,
              currency_detail: { id: 1, code: 'VES', name: 'Bolívar', symbol: 'Bs' },
            }),
          },
        },
      },
    },
  });
  const Component = harness.load('app/accounts/[id].tsx').default;
  let tree = harness.render(Component, {});
  harness.focus();
  await tick();
  tree = harness.render(Component, {});
  const buttons = elements(tree).filter(node => node.type === 'Button');
  const titles = buttons.map(node => node.props.title);
  assert.ok(titles.includes('Nuevo Movimiento'));
  assert.ok(titles.includes('Vincular Binance'));
  assert.ok(titles.includes('Editar Cuenta'));
  assert.ok(titles.includes('Vista previa CSV Bancamiga'));

  await buttons.find(node => node.props.title === 'Vista previa CSV Bancamiga').props.onPress();
  assert.ok(harness.calls.some(call => call.push === '/accounts/bancamiga/preview/42'));
  await buttons.find(node => node.props.title === 'Nuevo Movimiento').props.onPress();
  assert.ok(harness.calls.some(call => call.push === '/transaction/new?account_id=42'));
  await buttons.find(node => node.props.title === 'Vincular Binance').props.onPress();
  assert.ok(harness.calls.some(call => call.push === '/accounts/binance/42'));
});
