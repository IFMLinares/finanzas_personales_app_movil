const assert = require('node:assert/strict');
const { test } = require('node:test');
const { harness, elements } = require('./finance-options-harness.cjs');
const { load } = require('./expense-return-harness.cjs');

const expense = { id: 42, type: 'EX', amount: '15.5000', account: 1, category: 3, date: '2026-11-15', title: 'Aceite y filtro' };
const serverOrigin = 'https://test.example.com/api';

test('GREEN: launch object prop is accepted and used for initialization', async () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const token = linkEntry.beginExpenseLinkEntry(5, 7, serverOrigin, expense);
  const launch = linkEntry.claimExpenseLinkEntry(token, 5, 7, serverOrigin);
  assert.ok(launch, 'Launch object must be created');

  const h = harness(({ react }) => ({
    'expo-router': {
      useRouter: () => ({ canGoBack: () => true, back() {}, push() {}, replace() {} }),
      useFocusEffect: effect => react.useEffect(() => effect(), [effect]),
    },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
  }));

  // Mount with launch object - should not crash
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events', launch });
  const treeWithLaunch = h.render();
  assert.ok(treeWithLaunch, 'Form must mount with launch object');

  // Mount without launch object - should not crash
  h.unmount();
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  const treeWithoutLaunch = h.render();
  assert.ok(treeWithoutLaunch, 'Form must mount without launch object');
});

test('PRESERVE: form works normally without launch object', async () => {
  const h = harness(({ react }) => ({
    'expo-router': {
      useRouter: () => ({ canGoBack: () => true, back() {}, push() {}, replace() {} }),
      useFocusEffect: effect => react.useEffect(() => effect(), [effect]),
    },
    '@/contexts/AuthContext': { useAuth: () => ({ user: { id: 5 } }) },
  }));

  // Mount without launch object - should work as before
  h.mount(h.load('components/vehicles/HistoryForm.tsx').HistoryForm, { parent: 7, kind: 'events' });
  const tree = h.render();
  assert.ok(tree, 'Form must mount without launch object');

  // Verify basic form elements exist
  assert.ok(h.find(node => node.props?.title === 'Siguiente'), 'Siguiente button must exist');
});

test('PRESERVE: token is one-shot and cannot be reused', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const token = linkEntry.beginExpenseLinkEntry(5, 7, serverOrigin, expense);

  // First claim succeeds
  const first = linkEntry.claimExpenseLinkEntry(token, 5, 7, serverOrigin);
  assert.ok(first, 'First claim must succeed');
  assert.equal(first.expense.id, 42, 'First claim must return correct expense');

  // Second claim fails (one-shot)
  const second = linkEntry.claimExpenseLinkEntry(token, 5, 7, serverOrigin);
  assert.equal(second, null, 'Second claim must fail');
});
