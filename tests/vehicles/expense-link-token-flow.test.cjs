const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./expense-return-harness.cjs');

test('consumeExpenseLinkEntry returns expense data for valid token', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  // Create a valid token
  const expense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: '2026-11-15',
    title: 'Aceite y filtro'
  };
  const serverOrigin = 'http://test.local/api';

  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);
  assert.ok(token, 'Token should be created');

  // Consume the token
  const result = linkEntry.consumeExpenseLinkEntry(token, 5, 9, serverOrigin);
  assert.ok(result, 'Result should exist');
  assert.ok(result.expense, 'Expense should exist');
  assert.equal(result.expense.id, 42, 'Expense ID should match');
  assert.equal(result.expense.title, 'Aceite y filtro', 'Expense title should match');
});

test('consumeExpenseLinkEntry returns null for invalid token', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const serverOrigin = 'http://test.local/api';

  // Try to consume with invalid token
  const result = linkEntry.consumeExpenseLinkEntry('invalid-token', 5, 9, serverOrigin);
  assert.equal(result, null, 'Result should be null for invalid token');
});

test('consumeExpenseLinkEntry returns null for wrong user/vehicle', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  const expense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: '2026-11-15',
    title: 'Aceite y filtro'
  };
  const serverOrigin = 'http://test.local/api';

  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);

  // Try to consume with wrong user
  const result1 = linkEntry.consumeExpenseLinkEntry(token, 6, 9, serverOrigin);
  assert.equal(result1, null, 'Result should be null for wrong user');

  // Try to consume with wrong vehicle
  const result2 = linkEntry.consumeExpenseLinkEntry(token, 5, 10, serverOrigin);
  assert.equal(result2, null, 'Result should be null for wrong vehicle');
});

test('consumeExpenseLinkEntry is one-shot', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  const expense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: '2026-11-15',
    title: 'Aceite y filtro'
  };
  const serverOrigin = 'http://test.local/api';

  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);

  // First consumption should succeed
  const result1 = linkEntry.consumeExpenseLinkEntry(token, 5, 9, serverOrigin);
  assert.ok(result1, 'First consumption should succeed');

  // Second consumption should fail
  const result2 = linkEntry.consumeExpenseLinkEntry(token, 5, 9, serverOrigin);
  assert.equal(result2, null, 'Second consumption should fail');
});
