/* The account detail keeps its existing load behaviour and only refreshes immediately when the
   Bancamiga confirmation returns to it with a one-time import refresh marker. */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { uiHarness, elements, text } = require('../binance/binance-harness.cjs');

const tick = () => new Promise(resolve => setImmediate(resolve));

function setup() {
  const state = {
    params: { id: '42' },
    accountCalls: [],
    balance: '1000,00'.replace(',', '.'),
    failure: null,
  };
  const harness = uiHarness({
    expand: [],
    confirmation: {
      boundaries: {
        'expo-router': {
          useRouter: () => ({
            canGoBack: () => true,
            back: () => {},
            push: () => {},
            replace: () => {},
            dismissTo: () => {},
          }),
          useLocalSearchParams: () => state.params,
          useFocusEffect: () => {},
        },
        '@/services/financeService': {
          financeService: {
            getAccount: async id => {
              state.accountCalls.push(String(id));
              if (state.failure) throw state.failure;
              return {
                id,
                name: 'Bancamiga VES',
                balance: state.balance,
                currency_detail: { code: 'VES', name: 'Bolívar', symbol: 'Bs' },
              };
            },
          },
        },
      },
    },
  });
  const Component = harness.load('app/accounts/[id].tsx').default;
  return { harness, Component, state };
}

// Renders, runs the newly scheduled effects and renders again with the settled state.
async function show(ctx, params) {
  if (params) ctx.state.params = params;
  ctx.harness.render(ctx.Component, {});
  ctx.harness.focus();
  await tick();
  return ctx.harness.render(ctx.Component, {});
}

// Re-renders without re-running effects, to prove a plain focus/blur or an unrelated
// re-render does not fetch again.
async function refocus(ctx) {
  ctx.harness.blur();
  ctx.harness.render(ctx.Component, {});
  ctx.harness.focus();
  await tick();
  return ctx.harness.render(ctx.Component, {});
}

test('the detail keeps its single load for a plain visit and never refetches on focus', async () => {
  const ctx = setup();
  let tree = await show(ctx);
  assert.deepEqual(ctx.state.accountCalls, ['42'], 'the initial visit reads the account once');
  assert.match(text(tree), /Bancamiga VES/);
  assert.match(text(tree), /1\.000,00/);

  ctx.state.balance = '2000.00';
  tree = await refocus(ctx);
  assert.deepEqual(ctx.state.accountCalls, ['42'], 'a plain re-render or focus never refetches');
  assert.match(text(tree), /1\.000,00/, 'the screen keeps the data it already loaded');
});

test('a one-time import refresh marker refetches the same account exactly once', async () => {
  const ctx = setup();
  await show(ctx);
  assert.equal(ctx.state.accountCalls.length, 1);

  ctx.state.balance = '2500.75';
  let tree = await show(ctx, { id: '42', importRefresh: '1730000000000' });
  assert.deepEqual(ctx.state.accountCalls, ['42', '42'], 'the return after a registered import refetches the current account');
  assert.match(text(tree), /2\.500,75/, 'the refreshed balance is what the user sees');

  tree = await refocus(ctx);
  assert.equal(ctx.state.accountCalls.length, 2, 'the same marker never refetches twice');

  ctx.state.balance = '3000.00';
  tree = await show(ctx, { id: '42', importRefresh: '1730000000001' });
  assert.deepEqual(ctx.state.accountCalls, ['42', '42', '42'], 'a later import refreshes again with its own marker');
  assert.match(text(tree), /3\.000,00/);
});

test('the import refresh keeps the same account route and survives a failed reload', async () => {
  const ctx = setup();
  await show(ctx);

  ctx.state.failure = new Error('offline');
  const tree = await show(ctx, { id: '42', importRefresh: '1730000000002' });
  assert.deepEqual(ctx.state.accountCalls, ['42', '42']);
  assert.match(text(tree), /Bancamiga VES/, 'a failed refresh keeps the account already shown');
  assert.match(text(tree), /1\.000,00/);

  ctx.state.failure = null;
  ctx.state.balance = '1500.00';
  const retried = await show(ctx, { id: '42', importRefresh: '1730000000003' });
  assert.deepEqual(ctx.state.accountCalls, ['42', '42', '42']);
  assert.match(text(retried), /1\.500,00/);
});

test('a different account id still loads on its own and is not the import refresh path', async () => {
  const ctx = setup();
  await show(ctx);
  const tree = await show(ctx, { id: '43' });
  assert.deepEqual(ctx.state.accountCalls, ['42', '43'], 'the pinned account is what each route loads');
  assert.match(text(tree), /#\s*43/);
});
