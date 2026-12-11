const assert = require('node:assert/strict');
const { test } = require('node:test');
const { load } = require('./expense-return-harness.cjs');

const serverOrigin = 'http://test.local/api';

test('RED: ISO DateTime is normalized to Caracas date at launch', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  // ISO DateTime: 2026-12-10T02:00:00Z in UTC
  // Caracas is UTC-4, so this is 2026-12-09 22:00:00 in Caracas
  const isoDateTime = '2026-12-10T02:00:00Z';
  const expense = {
    id: 42,
    type: 'EX',
    amount: '15.5000',
    account: 1,
    category: 3,
    date: isoDateTime,
    title: 'Aceite y filtro'
  };

  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);
  const result = linkEntry.claimExpenseLinkEntry(token, 5, 9, serverOrigin);

  assert.ok(result, 'Token must be claimable');
  // Must be normalized to Caracas date, not UTC date
  assert.equal(result.expense.date, '2026-12-09', 'ISO DateTime must be normalized to Caracas date');
});

test('RED: ISO DateTime with different timezone offset normalizes correctly', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  // 2026-12-10T03:00:00-04:00 is already in Caracas timezone (UTC-4)
  // This should normalize to 2026-12-10
  const isoWithOffset = '2026-12-10T03:00:00-04:00';
  const expense = {
    id: 43,
    type: 'EX',
    amount: '20.0000',
    account: 1,
    category: 3,
    date: isoWithOffset
  };

  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);
  const result = linkEntry.claimExpenseLinkEntry(token, 5, 9, serverOrigin);

  assert.ok(result, 'Token must be claimable');
  assert.equal(result.expense.date, '2026-12-10', 'ISO with offset must normalize to Caracas date');
});

test('GREEN: Valid YYYY-MM-DD date is preserved unchanged', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  const expense = {
    id: 44,
    type: 'EX',
    amount: '10.0000',
    account: 1,
    category: 3,
    date: '2026-11-15'
  };

  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);
  const result = linkEntry.claimExpenseLinkEntry(token, 5, 9, serverOrigin);

  assert.ok(result, 'Token must be claimable');
  assert.equal(result.expense.date, '2026-11-15', 'Valid YYYY-MM-DD must be preserved');
});

test('RED: Malformed date is rejected instead of producing wrong day', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  // Invalid date format
  const malformedDate = '2026-13-45';
  const expense = {
    id: 45,
    type: 'EX',
    amount: '10.0000',
    account: 1,
    category: 3,
    date: malformedDate
  };

  assert.throws(
    () => linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense),
    /La fecha del gasto no es válida/,
    'Malformed date must be rejected'
  );
});

test('RED: Non-string date is rejected', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  const expense = {
    id: 46,
    type: 'EX',
    amount: '10.0000',
    account: 1,
    category: 3,
    date: 12345
  };

  assert.throws(
    () => linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense),
    /La fecha del gasto no es válida/,
    'Non-string date must be rejected'
  );
});

test('RED: Empty string date is rejected', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  const expense = {
    id: 47,
    type: 'EX',
    amount: '10.0000',
    account: 1,
    category: 3,
    date: ''
  };

  assert.throws(
    () => linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense),
    /La fecha del gasto no es válida/,
    'Empty string date must be rejected'
  );
});

test('GREEN: Midnight UTC ISO DateTime normalizes to previous day in Caracas', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  // 2026-12-10T00:00:00Z in UTC is 2026-12-09 20:00:00 in Caracas (UTC-4)
  const midnightUTC = '2026-12-10T00:00:00Z';
  const expense = {
    id: 48,
    type: 'EX',
    amount: '10.0000',
    account: 1,
    category: 3,
    date: midnightUTC
  };

  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);
  const result = linkEntry.claimExpenseLinkEntry(token, 5, 9, serverOrigin);

  assert.ok(result, 'Token must be claimable');
  assert.equal(result.expense.date, '2026-12-09', 'Midnight UTC must normalize to previous day in Caracas');
});

test('GREEN: Late evening UTC ISO DateTime normalizes to same day in Caracas', () => {
  const linkEntry = load('utils/vehicleExpenseLinkEntry.ts');

  // 2026-12-10T23:00:00Z in UTC is 2026-12-10 19:00:00 in Caracas (UTC-4)
  const lateEveningUTC = '2026-12-10T23:00:00Z';
  const expense = {
    id: 49,
    type: 'EX',
    amount: '10.0000',
    account: 1,
    category: 3,
    date: lateEveningUTC
  };

  const token = linkEntry.beginExpenseLinkEntry(5, 9, serverOrigin, expense);
  const result = linkEntry.claimExpenseLinkEntry(token, 5, 9, serverOrigin);

  assert.ok(result, 'Token must be claimable');
  assert.equal(result.expense.date, '2026-12-10', 'Late evening UTC must normalize to same day in Caracas');
});
