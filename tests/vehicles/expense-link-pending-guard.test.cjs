const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./expense-return-harness.cjs');

const serverOrigin = 'http://test.local/api';

// Test helper to create a pending operation structure
function createPending(operation) {
  return {
    version: 1,
    user: operation.user,
    vehicle: operation.vehicle,
    event: operation.event,
    action: operation.action,
    key: operation.key,
    payload: operation.payload,
    rejection: operation.rejection
  };
}

test('GREEN: pendingMatchesLinkIntent returns true for non-link mode', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const { pendingMatchesLinkIntent } = linkEntry;

  // When not in link-only mode (linkedExpense is null), any pending is acceptable
  const pending = createPending({
    user: 5,
    vehicle: 9,
    event: null,
    action: 'create',
    key: 'test-key',
    payload: {
      date: '2026-12-09',
      financial: {
        mode: 'new_expense',
        account: 1,
        category: 3,
        original_amount: '100.00',
        original_currency: 'USD',
        ves_per_usd: '50.000000'
      }
    }
  });

  assert.equal(pendingMatchesLinkIntent(pending, null), true, 'Non-link mode should accept any pending');
});

test('RED: pendingMatchesLinkIntent rejects different expense ID in link mode', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const { pendingMatchesLinkIntent } = linkEntry;

  const linkedExpense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: '2026-12-09',
    title: 'Aceite y filtro'
  };

  const pending = createPending({
    user: 5,
    vehicle: 9,
    event: null,
    action: 'create',
    key: 'test-key',
    payload: {
      date: '2026-12-09',
      financial: {
        mode: 'existing_expense',
        expense: 99, // Different expense ID
        ves_per_usd: '50.000000'
      }
    }
  });

  assert.equal(pendingMatchesLinkIntent(pending, linkedExpense), false, 'Different expense ID must be rejected');
});

test('RED: pendingMatchesLinkIntent rejects new_expense mode in link mode', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const { pendingMatchesLinkIntent } = linkEntry;

  const linkedExpense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: '2026-12-09',
    title: 'Aceite y filtro'
  };

  const pending = createPending({
    user: 5,
    vehicle: 9,
    event: null,
    action: 'create',
    key: 'test-key',
    payload: {
      date: '2026-12-09',
      financial: {
        mode: 'new_expense', // Wrong mode for link
        account: 1,
        category: 3,
        original_amount: '100.00',
        original_currency: 'USD',
        ves_per_usd: '50.000000'
      }
    }
  });

  assert.equal(pendingMatchesLinkIntent(pending, linkedExpense), false, 'new_expense mode must be rejected in link mode');
});

test('RED: pendingMatchesLinkIntent rejects different date in link mode', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const { pendingMatchesLinkIntent } = linkEntry;

  const linkedExpense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: '2026-12-09',
    title: 'Aceite y filtro'
  };

  const pending = createPending({
    user: 5,
    vehicle: 9,
    event: null,
    action: 'create',
    key: 'test-key',
    payload: {
      date: '2026-12-10', // Different date
      financial: {
        mode: 'existing_expense',
        expense: 42,
        ves_per_usd: '50.000000'
      }
    }
  });

  assert.equal(pendingMatchesLinkIntent(pending, linkedExpense), false, 'Different date must be rejected');
});

test('RED: pendingMatchesLinkIntent rejects non-create action in link mode', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const { pendingMatchesLinkIntent } = linkEntry;

  const linkedExpense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: '2026-12-09',
    title: 'Aceite y filtro'
  };

  const pending = createPending({
    user: 5,
    vehicle: 9,
    event: 123,
    action: 'link', // Wrong action
    key: 'test-key',
    payload: {
      expense: 42
    }
  });

  assert.equal(pendingMatchesLinkIntent(pending, linkedExpense), false, 'Non-create action must be rejected');
});

test('GREEN: pendingMatchesLinkIntent accepts matching pending in link mode', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const { pendingMatchesLinkIntent } = linkEntry;

  const linkedExpense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: '2026-12-09',
    title: 'Aceite y filtro'
  };

  const pending = createPending({
    user: 5,
    vehicle: 9,
    event: null,
    action: 'create',
    key: 'test-key',
    payload: {
      date: '2026-12-09', // Matches linked expense date
      financial: {
        mode: 'existing_expense',
        expense: 42, // Matches linked expense ID
        ves_per_usd: '50.000000'
      }
    }
  });

  assert.equal(pendingMatchesLinkIntent(pending, linkedExpense), true, 'Matching pending must be accepted');
});

test('RED: pendingMatchesLinkIntent rejects pending without financial in link mode', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const { pendingMatchesLinkIntent } = linkEntry;

  const linkedExpense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: '2026-12-09',
    title: 'Aceite y filtro'
  };

  const pending = createPending({
    user: 5,
    vehicle: 9,
    event: null,
    action: 'create',
    key: 'test-key',
    payload: {
      date: '2026-12-09'
      // No financial object
    }
  });

  assert.equal(pendingMatchesLinkIntent(pending, linkedExpense), false, 'Pending without financial must be rejected');
});
