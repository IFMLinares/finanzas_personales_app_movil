/* global __dirname */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');

// ---------- helpers ----------

function transpile(filename) {
  const source = fs.readFileSync(filename, 'utf8');
  return ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
}

function makeApi() {
  // Deferred API: accounts/categories resolve on demand, expenses resolve on demand.
  let resolveResources;
  let resolveExpenses;
  const resourcesPromise = new Promise(res => { resolveResources = res; });
  const expensesPromise = new Promise(res => { resolveExpenses = res; });

  const accounts = [{ id: 10, name: 'Cuenta USD', currency_detail: { code: 'USD' } }];
  const categories = [{ id: 20, name: 'Mantenimiento', type: 'EX' }];

  return {
    accounts,
    categories,
    resolveResources: () => resolveResources({ accounts, categories, expenses: [] }),
    resolveExpenses: (page) => resolveExpenses({ results: page || [], next: null }),
    resourcesPromise,
    expensesPromise,
  };
}

function createReactHarness() {
  const states = new Map();
  const stateKeys = [];
  let effectQueue = [];
  let focusEffectCleanup = null;

  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    useState(initial) {
      const key = stateKeys.length;
      stateKeys.push(key);
      if (!states.has(key)) states.set(key, typeof initial === 'function' ? initial() : initial);
      const idx = key;
      return [states.get(idx), (value) => {
        const prev = states.get(idx);
        const next = typeof value === 'function' ? value(prev) : value;
        states.set(idx, next);
      }];
    },
    useRef(initial) {
      const key = stateKeys.length;
      stateKeys.push(key);
      if (!states.has(key)) states.set(key, { current: initial });
      return states.get(key);
    },
    useCallback(callback) { return callback; },
    useMemo(factory) { return factory(); },
    useEffect(effect) { effectQueue.push(effect); },
  };

  // useFocusEffect: call factory, store cleanup
  function useFocusEffect(callback) {
    focusEffectCleanup = callback();
  }

  function flushEffects() {
    const queue = effectQueue;
    effectQueue = [];
    for (const effect of queue) effect();
  }

  function activateFocus() {
    // useFocusEffect factory runs on mount
  }

  function getState() {
    // Return the last state set for a given useState index.
    // states: Map<key, value> where keys are in order of hook calls.
    // First useState is index 0 (resources), second is index 1 (next), etc.
    return states;
  }

  return { react, useFocusEffect, flushEffects, activateFocus, getState, getFocusCleanup: () => focusEffectCleanup };
}

function loadHook(harness, api) {
  const boundaries = {
    react: harness.react,
    'expo-router': { useFocusEffect: harness.useFocusEffect },
    '@/services/vehicleFinanceService': {
      vehicleFinance: () => ({
        resources: (signal) => api.resourcesPromise,
        expenses: (currentResources, path, signal) => api.expensesPromise,
      }),
    },
    '@/utils/vehicleProfiles': {
      createRequestGate: () => {
        let current = null;
        return {
          begin() {
            if (current) return null;
            const ctrl = { aborted: false };
            current = ctrl;
            return {
              signal: ctrl,
              isCurrent: () => current === ctrl && !ctrl.aborted,
              finish: () => { if (current === ctrl) current = null; },
            };
          },
          cancel() { current = null; },
        };
      },
      vehicleError: (cause) => String(cause?.message || cause),
    },
    '@/utils/vehicleFinance': {
      linkableExpense: (item, resources) => {
        return !!item.id && item.type === 'EX' && typeof item.amount === 'string' &&
          /^\d{1,15}(\.\d{1,4})?$/.test(item.amount) && /[1-9]/.test(item.amount) &&
          resources.accounts.some(a => a.id === item.account && ['USD', 'VES'].includes(a.currency_detail?.code)) &&
          resources.categories.some(c => c.id === item.category && c.type === 'EX') &&
          item.destination_account == null && item.destination_amount == null && item.exchange_rate == null;
      },
    },
  };

  const cache = new Map();
  function localRequire(name) {
    if (Object.hasOwn(boundaries, name)) return boundaries[name];
    assert.fail(`Unexpected boundary: ${name}`);
  }

  const filename = path.resolve(root, 'hooks/useVehicleFinanceResources.ts');
  const source = transpile(filename);
  const module = { exports: {} };
  const context = vm.createContext({
    require: localRequire,
    module,
    exports: module.exports,
    console,
    Promise,
    AbortController: class { constructor() { this.signal = { aborted: false }; } abort() { this.signal.aborted = true; } },
  });
  vm.runInContext(source, context);
  return module.exports.useVehicleFinanceResources;
}

// ---------- tests ----------

test('includeExpense before resources resolve preserves expense after resources publish', async () => {
  const harness = createReactHarness();
  const api = makeApi();
  const useHook = loadHook(harness, api);

  // Call hook with enabled=true → triggers refresh (async API call)
  const controller = useHook(1, true);

  // Flush effects (useEffect for initial refresh runs)
  harness.flushEffects();

  // At this point, resources are { accounts: [], categories: [], expenses: [] }
  // API call is in flight.

  // Call includeExpense BEFORE resources resolve (simulating the link-entry race)
  const expense = {
    id: 42,
    type: 'EX',
    amount: '100.00',
    account: 10,  // matches api.accounts[0].id
    category: 20, // matches api.categories[0].id
    date: '2024-01-15',
    destination_account: null,
    destination_amount: null,
    exchange_rate: null,
  };
  controller.includeExpense(expense);

  // Now resolve the API resources (accounts + categories become available)
  await api.resolveResources();

  // Allow microtasks to flush (the .then in refresh fires publish)
  await new Promise(r => setTimeout(r, 0));

  // Read the final resources from the harness state
  // The first useState in the hook is resources (index 0 in states map)
  const states = harness.getState();
  // Find the resources state: it's the first key in the map
  const stateKeys = [...states.keys()];
  // The hook's first useState is resources
  const resources = states.get(stateKeys[0]);

  // After resources resolve, the expense should be in resources.expenses
  // (merged via publish because linkableExpense now passes with accounts/categories present)
  assert.ok(resources.expenses, 'resources.expenses should exist after resources resolve');
  assert.ok(
    resources.expenses.some(e => e.id === expense.id),
    `Expected expense id=${expense.id} to be in resources.expenses after resources resolve. ` +
    `Got expenses: ${JSON.stringify(resources.expenses)}`
  );
});

test('includeExpense after resources resolve still works (no regression)', async () => {
  const harness = createReactHarness();
  const api = makeApi();
  const useHook = loadHook(harness, api);

  const controller = useHook(1, true);
  harness.flushEffects();

  // Resolve resources first
  await api.resolveResources();
  await new Promise(r => setTimeout(r, 0));

  // Now includeExpense should work immediately
  const expense = {
    id: 99,
    type: 'EX',
    amount: '50.00',
    account: 10,
    category: 20,
    date: '2024-02-01',
    destination_account: null,
    destination_amount: null,
    exchange_rate: null,
  };
  controller.includeExpense(expense);

  const states = harness.getState();
  const stateKeys = [...states.keys()];
  const resources = states.get(stateKeys[0]);

  assert.ok(resources.expenses, 'resources.expenses should exist');
  assert.ok(
    resources.expenses.some(e => e.id === expense.id),
    `Expected expense id=${expense.id} to be in resources.expenses. Got: ${JSON.stringify(resources.expenses)}`
  );
});

test('includeExpense validates owner/category/account — rejects invalid expense', async () => {
  const harness = createReactHarness();
  const api = makeApi();
  const useHook = loadHook(harness, api);

  const controller = useHook(1, true);
  harness.flushEffects();

  // Resolve resources
  await api.resolveResources();
  await new Promise(r => setTimeout(r, 0));

  // Expense with wrong account (not in resources)
  const badExpense = {
    id: 77,
    type: 'EX',
    amount: '25.00',
    account: 999,  // not in api.accounts
    category: 20,
    date: '2024-03-01',
    destination_account: null,
    destination_amount: null,
    exchange_rate: null,
  };
  controller.includeExpense(badExpense);

  const states = harness.getState();
  const stateKeys = [...states.keys()];
  const resources = states.get(stateKeys[0]);

  // Expense should NOT be in resources because account doesn't match
  assert.ok(
    !resources.expenses || !resources.expenses.some(e => e.id === badExpense.id),
    'Invalid expense (wrong account) should not be in resources.expenses'
  );
});
