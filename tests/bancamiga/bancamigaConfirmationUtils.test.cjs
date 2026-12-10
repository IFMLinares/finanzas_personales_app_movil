const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader } = require('../binance/binance-harness.cjs');

const load = () => loader({})('utils/bancamigaConfirmation.ts');

const credit = (overrides = {}) => ({
  line: 4, reference: 'REF-2', occurred_at: '2025-02-01T09:00:00', description: 'Deposito',
  debit: null, credit: '25.50', balance: '1025.50', ...overrides,
});
const debit = (overrides = {}) => ({
  line: 3, reference: 'REF-1', occurred_at: '2025-01-31T14:05:06', description: 'Pago servicio',
  debit: '1234.5600', credit: null, balance: '10000.00', ...overrides,
});

test('direction selects the matching category type, never the bank column wording', () => {
  const { categoryTypeForRow } = load();
  assert.equal(categoryTypeForRow(credit()), 'IN');
  assert.equal(categoryTypeForRow(debit()), 'EX');
});

test('decisions default to pending, keep row order and serialize only contract fields', () => {
  const { buildBancamigaDecisions } = load();
  const rows = [debit(), credit({ line: 5 })];
  const decisions = buildBancamigaDecisions(rows, {
    3: { action: 'new', categoryId: '12' },
    5: { action: 'link', transactionId: '91' },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(decisions)), [
    { line: 3, action: 'new', category_id: 12 },
    { line: 5, action: 'link', transaction_id: 91 },
  ]);

  const withPending = buildBancamigaDecisions(rows, { 3: { action: 'pending' } });
  assert.deepEqual(JSON.parse(JSON.stringify(withPending)), [
    { line: 3, action: 'pending' },
    { line: 5, action: 'pending' },
  ]);
});

test('invalid decisions are rejected before any network request', () => {
  const { buildBancamigaDecisions, BANCAMIGA_CONFIRM_MAX_DECISIONS } = load();
  const rows = Array.from({ length: BANCAMIGA_CONFIRM_MAX_DECISIONS + 1 }, (_, index) => credit({ line: index + 3 }));
  const tooMany = Object.fromEntries(rows.map(row => [row.line, { action: 'pending' }]));
  assert.throws(() => buildBancamigaDecisions(rows, tooMany), /100/);

  const invalid = [
    { 3: { action: 'new' } },
    { 3: { action: 'new', categoryId: '0' } },
    { 3: { action: 'new', categoryId: 'x' } },
    { 3: { action: 'link' } },
    { 3: { action: 'link', transactionId: '-1' } },
    { 3: { action: 'unknown' } },
  ];
  for (const selections of invalid) {
    assert.throws(() => buildBancamigaDecisions([debit()], selections), /decisi/i, JSON.stringify(selections));
  }
  assert.throws(() => buildBancamigaDecisions([debit(), credit()], {
    3: { action: 'link', transactionId: '91' },
    4: { action: 'link', transactionId: '91' },
  }), /91/);
});

test('row and total bank deltas stay exact with fixed-point arithmetic', () => {
  const { bancamigaRowDelta, bancamigaTotalDelta } = load();
  const rows = [
    debit({ debit: '1234.5600' }),
    credit({ line: 4, credit: '25.50' }),
    credit({ line: 5, credit: '0.10' }),
  ];
  assert.equal(bancamigaRowDelta(rows[0], { action: 'new' }, 'VES'), '-1.234,56 Bs');
  assert.equal(bancamigaRowDelta(rows[1], { action: 'new' }, 'VES'), '+25,50 Bs');
  assert.equal(bancamigaRowDelta(rows[1], { action: 'link', transactionId: '91' }, 'VES'), '0,00 Bs');
  assert.equal(bancamigaRowDelta(rows[0], { action: 'pending' }, 'VES'), '0,00 Bs');
  assert.equal(bancamigaRowDelta(rows[1], { action: 'new' }, 'USD'), '+25,50 USD');
  assert.equal(bancamigaTotalDelta(rows, {
    3: { action: 'new' },
    4: { action: 'new' },
    5: { action: 'new' },
  }, 'VES'), '-1.208,96 Bs');

  const huge = [
    credit({ line: 3, credit: '9007199254740993.01' }),
    credit({ line: 4, credit: '0.02' }),
  ];
  assert.equal(bancamigaTotalDelta(huge, {
    3: { action: 'new' },
    4: { action: 'new' },
  }, 'VES'), '+9.007.199.254.740.993,03 Bs');
});

test('invalid amounts or currencies never produce a misleading delta', () => {
  const { bancamigaRowDelta, bancamigaTotalDelta } = load();
  assert.equal(bancamigaRowDelta(credit({ credit: '-1.00' }), { action: 'new' }, 'VES'), null);
  assert.equal(bancamigaRowDelta(credit({ credit: '1,00' }), { action: 'new' }, 'VES'), null);
  assert.equal(bancamigaTotalDelta([credit()], { 4: { action: 'new' } }, ''), null);
});

test('the individual concept defaults to the exact server title and only edits travel', () => {
  const {
    bancamigaStatementTitle, normalizeBancamigaTitle, buildBancamigaIndividualDecision,
    BANCAMIGA_CONFIRM_MAX_TITLE,
  } = load();

  // The server titles a new movement from the description, then the reference, then its own
  // fallback, bounded to 100 code points. The prefilled concept is exactly that value.
  assert.equal(BANCAMIGA_CONFIRM_MAX_TITLE, 100);
  assert.equal(bancamigaStatementTitle({ description: 'Pago servicio', reference: 'REF-1' }), 'Pago servicio');
  assert.equal(bancamigaStatementTitle({ description: '', reference: 'REF-1' }), 'REF-1');
  assert.equal(bancamigaStatementTitle({ description: '', reference: '' }), 'Bancamiga statement');
  const emoji = '😀';
  assert.equal(bancamigaStatementTitle({ description: emoji.repeat(101), reference: '' }), emoji.repeat(100));
  assert.equal(bancamigaStatementTitle({ description: emoji.repeat(100), reference: '' }), emoji.repeat(100));
  assert.equal(bancamigaStatementTitle({ description: '', reference: emoji.repeat(150) }), emoji.repeat(100));

  const defaultTitle = 'Pago servicio';
  assert.equal(normalizeBancamigaTitle(defaultTitle, defaultTitle), undefined, 'an untouched concept is omitted');
  assert.equal(normalizeBancamigaTitle(`  ${defaultTitle}  `, defaultTitle), undefined);
  assert.equal(normalizeBancamigaTitle('  Otro concepto  ', defaultTitle), 'Otro concepto');
  for (const blank of ['', '   ', '\n\t']) {
    assert.throws(() => normalizeBancamigaTitle(blank, defaultTitle), /concepto|vac/i, JSON.stringify(blank));
  }
  assert.throws(() => normalizeBancamigaTitle(emoji.repeat(101), defaultTitle), /100/);
  assert.equal(normalizeBancamigaTitle(emoji.repeat(100), defaultTitle), emoji.repeat(100),
    '100 code points are exactly at the limit');

  assert.deepEqual(JSON.parse(JSON.stringify(buildBancamigaIndividualDecision(3, 12, '', defaultTitle, defaultTitle))), {
    line: 3, action: 'new', category_id: 12,
  }, 'an untouched title keeps the exact legacy decision');
  assert.deepEqual(JSON.parse(JSON.stringify(buildBancamigaIndividualDecision(3, 12, ' nota ', '  Otro  ', defaultTitle))), {
    line: 3, action: 'new', category_id: 12, notes: 'nota', title: 'Otro',
  });
  assert.throws(() => buildBancamigaIndividualDecision(3, 12, '', '   ', defaultTitle), /concepto|vac/i,
    'a cleared concept never reaches the network');
});

test('the statement digest guard accepts only the exact backend form', () => {
  const { isBancamigaStatementSha256 } = load();
  assert.equal(isBancamigaStatementSha256('a'.repeat(64)), true);
  assert.equal(isBancamigaStatementSha256('A'.repeat(64)), false);
  assert.equal(isBancamigaStatementSha256('a'.repeat(63)), false);
  assert.equal(isBancamigaStatementSha256(null), false);
});
