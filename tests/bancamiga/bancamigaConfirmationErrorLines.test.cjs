const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader } = require('../binance/binance-harness.cjs');

const load = () => loader({})('utils/bancamigaConfirmation.ts');

// ---------------------------------------------------------------------------
// parseBancamigaErrorLines — typed per-row error mapping
// ---------------------------------------------------------------------------

test('parseBancamigaErrorLines returns validated line numbers when the server sends lines for current decisions', () => {
  const { parseBancamigaErrorLines } = load();
  const submitted = new Set([3, 4, 5]);

  // Server rejects lines 3 and 5 with a per-row error
  const payload = { code: 'binance_p2p_recorded', lines: [3, 5] };
  const result = parseBancamigaErrorLines(payload, submitted);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [3, 5]);
});

test('parseBancamigaErrorLines rejects line numbers not in the submitted set', () => {
  const { parseBancamigaErrorLines } = load();
  const submitted = new Set([3, 4, 5]);

  // Server claims line 99 was rejected, but 99 was never submitted
  const payload = { code: 'already_confirmed', lines: [99] };
  const result = parseBancamigaErrorLines(payload, submitted);
  assert.equal(result, null, 'stale lines from another account or old file must be rejected');
});

test('parseBancamigaErrorLines rejects non-integer, negative or zero line numbers', () => {
  const { parseBancamigaErrorLines } = load();
  const submitted = new Set([3, 4, 5]);

  for (const bad of [
    { code: 'x', lines: [0] },
    { code: 'x', lines: [-1] },
    { code: 'x', lines: [3.5] },
    { code: 'x', lines: ['3'] },
    { code: 'x', lines: [null] },
    { code: 'x', lines: [NaN] },
  ]) {
    assert.equal(parseBancamigaErrorLines(bad, submitted), null, JSON.stringify(bad.lines));
  }
});

test('parseBancamigaErrorLines returns null when lines is absent, empty, or not an array', () => {
  const { parseBancamigaErrorLines } = load();
  const submitted = new Set([3, 4, 5]);

  assert.equal(parseBancamigaErrorLines({ code: 'x' }, submitted), null, 'absent lines → generic fallback');
  assert.equal(parseBancamigaErrorLines({ code: 'x', lines: [] }, submitted), null, 'empty lines → generic fallback');
  assert.equal(parseBancamigaErrorLines({ code: 'x', lines: '3' }, submitted), null, 'non-array → generic fallback');
  assert.equal(parseBancamigaErrorLines({ code: 'x', lines: {} }, submitted), null, 'object → generic fallback');
  assert.equal(parseBancamigaErrorLines(null, submitted), null, 'null payload → generic fallback');
});

test('parseBancamigaErrorLines filters out any invalid line and returns null if none remain', () => {
  const { parseBancamigaErrorLines } = load();
  const submitted = new Set([3, 4]);

  // Mix of valid (3) and invalid (99) — if at least one is valid, return the valid ones
  const result = parseBancamigaErrorLines({ code: 'x', lines: [3, 99] }, submitted);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [3]);

  // All invalid → null
  assert.equal(parseBancamigaErrorLines({ code: 'x', lines: [99, 100] }, submitted), null);
});

// ---------------------------------------------------------------------------
// findPreReviewDuplicates — duplicate-current-line linking
// ---------------------------------------------------------------------------

test('findPreReviewDuplicates identifies lines sharing the same reconciliation candidate', () => {
  const { findPreReviewDuplicates } = load();
  const reconciliation = [
    { line: 3, candidate_count: 1, candidates: [{ id: '50', kind: 'transfer', occurred_at: '2025-01-01T00:00:00', amount: '100.00', currency: 'VES' }] },
    { line: 4, candidate_count: 1, candidates: [{ id: '50', kind: 'transfer', occurred_at: '2025-01-01T00:00:00', amount: '100.00', currency: 'VES' }] },
  ];
  const submittedLines = new Set([3, 4]);
  const result = findPreReviewDuplicates(reconciliation, submittedLines);
  // Both lines 3 and 4 share candidate '50' — both should be flagged
  assert.equal(result.size, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(result.get(3))), [4]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.get(4))), [3]);
});

test('findPreReviewDuplicates returns empty map when no candidates are shared', () => {
  const { findPreReviewDuplicates } = load();
  const reconciliation = [
    { line: 3, candidate_count: 1, candidates: [{ id: '50', kind: 'transfer', occurred_at: '2025-01-01T00:00:00', amount: '100.00', currency: 'VES' }] },
    { line: 4, candidate_count: 1, candidates: [{ id: '51', kind: 'transfer', occurred_at: '2025-01-02T00:00:00', amount: '200.00', currency: 'VES' }] },
  ];
  const submittedLines = new Set([3, 4]);
  const result = findPreReviewDuplicates(reconciliation, submittedLines);
  assert.equal(result.size, 0);
});

test('findPreReviewDuplicates only considers lines in the submitted set', () => {
  const { findPreReviewDuplicates } = load();
  const reconciliation = [
    { line: 3, candidate_count: 1, candidates: [{ id: '50', kind: 'transfer', occurred_at: '2025-01-01T00:00:00', amount: '100.00', currency: 'VES' }] },
    { line: 4, candidate_count: 1, candidates: [{ id: '50', kind: 'transfer', occurred_at: '2025-01-01T00:00:00', amount: '100.00', currency: 'VES' }] },
  ];
  // Only line 3 is submitted — no duplicate to flag
  const result = findPreReviewDuplicates(reconciliation, new Set([3]));
  assert.equal(result.size, 0);
});

test('findPreReviewDuplicates handles multiple candidates per row', () => {
  const { findPreReviewDuplicates } = load();
  const reconciliation = [
    { line: 3, candidate_count: 2, candidates: [
      { id: '50', kind: 'transfer', occurred_at: '2025-01-01T00:00:00', amount: '100.00', currency: 'VES' },
      { id: '51', kind: 'income', occurred_at: '2025-01-02T00:00:00', amount: '200.00', currency: 'VES' },
    ]},
    { line: 4, candidate_count: 1, candidates: [
      { id: '50', kind: 'transfer', occurred_at: '2025-01-01T00:00:00', amount: '100.00', currency: 'VES' },
    ]},
  ];
  const submittedLines = new Set([3, 4]);
  const result = findPreReviewDuplicates(reconciliation, submittedLines);
  // Line 3 and 4 share candidate '50'
  assert.equal(result.size, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(result.get(3))), [4]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.get(4))), [3]);
});

test('findPreReviewDuplicates handles three lines sharing the same candidate', () => {
  const { findPreReviewDuplicates } = load();
  const shared = { id: '50', kind: 'transfer', occurred_at: '2025-01-01T00:00:00', amount: '100.00', currency: 'VES' };
  const reconciliation = [
    { line: 3, candidate_count: 1, candidates: [shared] },
    { line: 4, candidate_count: 1, candidates: [shared] },
    { line: 5, candidate_count: 1, candidates: [shared] },
  ];
  const result = findPreReviewDuplicates(reconciliation, new Set([3, 4, 5]));
  assert.equal(result.size, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(result.get(3))), [4, 5]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.get(4))), [3, 5]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.get(5))), [3, 4]);
});

test('findPreReviewDuplicates returns empty map for empty or null input', () => {
  const { findPreReviewDuplicates } = load();
  assert.equal(findPreReviewDuplicates([], new Set([3])).size, 0);
  assert.equal(findPreReviewDuplicates(null, new Set([3])).size, 0);
  assert.equal(findPreReviewDuplicates(undefined, new Set([3])).size, 0);
});

// ---------------------------------------------------------------------------
// Pagination and filter navigation helpers
// ---------------------------------------------------------------------------

test('computeLinePage returns the 1-based page where a line lives within filtered rows', () => {
  const { computeLinePage } = load();
  const filteredLines = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
  const PAGE_SIZE = 20;

  assert.equal(computeLinePage(3, filteredLines, PAGE_SIZE), 1, 'first page');
  assert.equal(computeLinePage(22, filteredLines, PAGE_SIZE), 1, 'last item on first page');
  assert.equal(computeLinePage(23, filteredLines, PAGE_SIZE), 2, 'first item on second page');
});

test('computeLinePage returns null when the line is not in the filtered set', () => {
  const { computeLinePage } = load();
  assert.equal(computeLinePage(99, [3, 4, 5], 20), null, 'line not in filtered rows');
  assert.equal(computeLinePage(3, [], 20), null, 'empty filtered rows');
});

// ---------------------------------------------------------------------------
// Integration: error lines from service are validated against decisions
// ---------------------------------------------------------------------------

test('a server error with lines is attached to the error only when all lines are in the submitted set', () => {
  const { parseBancamigaErrorLines } = load();
  const submitted = new Set([3, 4, 5]);

  // Valid: all lines in submitted set
  const valid = parseBancamigaErrorLines({ code: 'binance_p2p_recorded', lines: [3, 5] }, submitted);
  assert.deepEqual(JSON.parse(JSON.stringify(valid)), [3, 5]);

  // Invalid: line 99 not submitted
  const invalid = parseBancamigaErrorLines({ code: 'binance_p2p_recorded', lines: [3, 99] }, submitted);
  assert.deepEqual(JSON.parse(JSON.stringify(invalid)), [3], 'valid subset is kept, invalid lines filtered out');
});
