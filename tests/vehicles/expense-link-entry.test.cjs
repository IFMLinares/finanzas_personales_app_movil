const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./expense-return-harness.cjs');

const expense = { id: 42, type: 'EX', amount: '15.5000', account: 1, category: 3, date: '2026-11-15', title: 'Aceite y filtro' };
const serverOrigin = 'http://test.local/api';

test('launch token is scoped to user, vehicle, and expense', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);
  assert.equal(typeof token, 'string');
  assert.ok(token.length > 0);

  // Reject mismatched user
  assert.equal(linkEntry.validateExpenseLinkEntry(token, 6, 9, serverOrigin), null);
  // Reject mismatched vehicle
  assert.equal(linkEntry.validateExpenseLinkEntry(token, 5, 10, serverOrigin), null);
  // Reject mismatched server origin
  assert.equal(linkEntry.validateExpenseLinkEntry(token, 5, 9, 'http://other.local/api'), null);
  // Accept matching scope
  const scope = linkEntry.validateExpenseLinkEntry(token, 5, 9, serverOrigin);
  assert.ok(scope);
  assert.equal(scope.expense.id, 42);
  assert.equal(scope.expense.type, 'EX');
  assert.equal(scope.expense.amount, '15.5000');
});

test('launch token is one-shot and invalidated after consumption', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);

  // First consumption succeeds
  const first = linkEntry.consumeExpenseLinkEntry(token, 5, 9, serverOrigin);
  assert.ok(first);
  assert.equal(first.expense.id, 42);

  // Second consumption fails (one-shot)
  const second = linkEntry.consumeExpenseLinkEntry(token, 5, 9, serverOrigin);
  assert.equal(second, null);
});

test('reject invalid or non-eligible expense at token creation', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  // Reject non-EX type
  assert.throws(() => linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, { ...expense, type: 'IN' }));
  // Reject expense with destination (transfer)
  assert.throws(() => linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, { ...expense, destination_account: 2 }));
  // Reject expense without required fields
  assert.throws(() => linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, { ...expense, amount: null }));
  // Reject invalid user/vehicle IDs
  assert.throws(() => linkEntry.beginExpenseLinkEntry(0, 9, serverOrigin, expense));
  assert.throws(() => linkEntry.beginExpenseLinkEntry(5, null, serverOrigin, expense));
});

test('stale or malformed tokens are rejected without fallthrough', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  // Reject non-existent token
  assert.equal(linkEntry.validateExpenseLinkEntry('nonexistent', 5, 9, serverOrigin), null);
  // Reject malformed token format
  assert.equal(linkEntry.validateExpenseLinkEntry('', 5, 9, serverOrigin), null);
  assert.equal(linkEntry.validateExpenseLinkEntry(null, 5, 9, serverOrigin), null);
});

test('user-scope cleanup invalidates pending link entries', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const first = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);
  const second = linkEntry.beginExpenseLinkEntry(6, 9, serverOrigin, expense);

  linkEntry.clearExpenseLinkEntries(5);

  // First token invalidated
  assert.equal(linkEntry.validateExpenseLinkEntry(first, 5, 9, serverOrigin), null);
  // Second token still valid (different user)
  assert.ok(linkEntry.validateExpenseLinkEntry(second, 6, 9, serverOrigin));
});

test('token does not interfere with vehicleExpenseReturn module', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');
  const expenseReturn = load('utils/vehicleExpenseReturn.ts');

  // Create both tokens
  const linkToken = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);
  const returnToken = expenseReturn.beginVehicleExpenseReturn(5, 9);

  // Both work independently
  assert.ok(linkEntry.validateExpenseLinkEntry(linkToken, 5, 9, serverOrigin));
  assert.ok(expenseReturn.getVehicleExpenseReturnScope(returnToken));

  // Consuming one does not affect the other
  linkEntry.consumeExpenseLinkEntry(linkToken, 5, 9, serverOrigin);
  assert.ok(expenseReturn.getVehicleExpenseReturnScope(returnToken));
});
