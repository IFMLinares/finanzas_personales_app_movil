const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader } = require('../binance/binance-harness.cjs');

const DIGEST = 'a'.repeat(64);
const scope = { accountId: '42', userId: '7', serverUrl: 'https://offline.invalid/api' };
const pick = { name: 'statement.csv', size: 184, uri: 'content://com.android.providers.downloads/document/1', browserFile: null };
const row = (line, overrides = {}) => ({
  line, reference: `REF-${line}`, occurred_at: '2025-01-31T14:05:06', description: `Pago ${line}`,
  debit: '10.00', credit: null, balance: '1000.00', ...overrides,
});
const candidate = id => ({ id, kind: 'expense', occurred_at: '2025-01-31T14:05:06+00:00', amount: '10.00', currency: 'VES' });

const load = () => loader({})('utils/bancamigaIndividualSession.ts');

function sessionFor(sessionModule, overrides = {}) {
  return sessionModule.createBancamigaIndividualSession({
    scope,
    statementSha256: DIGEST,
    pick,
    rows: [row(3), row(4), row(5)],
    candidates: { 4: [candidate('91')] },
    currency: 'VES',
    accountName: 'Bancamiga VES',
    ...overrides,
  });
}

test('the opaque token is the only route value and the scoped session stays in memory', () => {
  const sessions = load();
  sessions.closeAllBancamigaIndividualSessions();
  const token = sessionFor(sessions);
  assert.match(token, /^bancamiga-individual-[a-z0-9]+$/);
  assert.equal(token.includes(DIGEST), false);
  assert.equal(token.includes('statement.csv'), false);
  assert.equal(token.includes('42'), false, 'the token never embeds the account id');

  const session = sessions.getBancamigaIndividualSession(token);
  assert.ok(session);
  assert.deepEqual(JSON.parse(JSON.stringify(session.scope)), scope);
  assert.equal(session.statementSha256, DIGEST);
  assert.deepEqual(JSON.parse(JSON.stringify(session.pick)), pick, 'the original picker file stays in the in-memory session');
  assert.equal(sessions.getBancamigaIndividualSession('bancamiga-individual-unknown'), null);
});

test('steps follow physical CSV order and skip matched and resolved rows', () => {
  const sessions = load();
  sessions.closeAllBancamigaIndividualSessions();
  const token = sessionFor(sessions);
  let session = sessions.getBancamigaIndividualSession(token);
  let step = sessions.nextBancamigaIndividualStep(session, null);
  assert.equal(step.kind, 'form');
  assert.equal(step.line, 3);

  assert.equal(sessions.markBancamigaIndividualRowResolved(token, 3, 'created', '201'), true);
  session = sessions.getBancamigaIndividualSession(token);
  // Line 4 already has matches: the queue skips it for the preview to link, never a review screen.
  step = sessions.nextBancamigaIndividualStep(session, 3);
  assert.equal(step.kind, 'form');
  assert.equal(step.line, 5);
  assert.equal(sessions.markBancamigaIndividualRowResolved(token, 5, 'created', '202'), true);

  session = sessions.getBancamigaIndividualSession(token);
  assert.equal(sessions.nextBancamigaIndividualStep(session, 5), null);
  assert.deepEqual(JSON.parse(JSON.stringify([...sessions.bancamigaIndividualResolvedLines(session)].sort())), [3, 5]);
  assert.equal(Object.hasOwn(session.resolved, '4'), false, 'a skipped match is never resolved by the form');
});

test('a matched first row never becomes the first step', () => {
  const sessions = load();
  sessions.closeAllBancamigaIndividualSessions();
  const token = sessionFor(sessions, { candidates: { 3: [candidate('812')], 4: [candidate('91')] } });
  const session = sessions.getBancamigaIndividualSession(token);
  const step = sessions.nextBancamigaIndividualStep(session, null);
  assert.deepEqual(JSON.parse(JSON.stringify({ kind: step.kind, line: step.line })), { kind: 'form', line: 5 });
  assert.equal(Object.hasOwn(step, 'candidates'), false, 'no review step is ever produced');
});

test('closing a session makes later saves and stale reads unavailable', () => {
  const sessions = load();
  sessions.closeAllBancamigaIndividualSessions();
  const token = sessionFor(sessions);
  assert.equal(sessions.closeBancamigaIndividualSession(token), true);
  assert.equal(sessions.getBancamigaIndividualSession(token), null);
  assert.equal(sessions.markBancamigaIndividualRowResolved(token, 3, 'created', '201'), false);
  assert.equal(sessions.nextBancamigaIndividualStep(sessions.getBancamigaIndividualSession(token), null), null);
  assert.equal(sessions.closeBancamigaIndividualSession(token), false);

  const first = sessionFor(sessions);
  const second = sessionFor(sessions, { scope: { ...scope, userId: '8' } });
  sessions.closeAllBancamigaIndividualSessions();
  assert.equal(sessions.getBancamigaIndividualSession(first), null);
  assert.equal(sessions.getBancamigaIndividualSession(second), null);
});

test('only an explicit same-scope input starts a session', () => {
  const sessions = load();
  for (const input of [
    { scope: { ...scope, accountId: '0' } },
    { statementSha256: 'A'.repeat(64) },
    { rows: [] },
    { rows: [row(3), row(3)] },
  ]) {
    assert.throws(() => sessionFor(sessions, input), /válid|huella|filas|disponible/i, JSON.stringify(input).slice(0, 80));
  }
});

test('individual decisions carry optional notes bounded by Unicode code points', () => {
  const utils = loader({})('utils/bancamigaConfirmation.ts');
  assert.deepEqual(JSON.parse(JSON.stringify(utils.buildBancamigaIndividualDecision(3, '12', '  '))), {
    line: 3, action: 'new', category_id: 12,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(utils.buildBancamigaIndividualDecision(3, '12', ' nota '))), {
    line: 3, action: 'new', category_id: 12, notes: 'nota',
  });

  const emoji = '😀';
  const atLimit = emoji.repeat(utils.BANCAMIGA_CONFIRM_MAX_NOTES);
  assert.equal(utils.countBancamigaNotes(atLimit), 1000);
  assert.equal(utils.buildBancamigaIndividualDecision(3, 12, atLimit).notes, atLimit);
  assert.throws(() => utils.buildBancamigaIndividualDecision(3, 12, emoji.repeat(1001)), /1000/);
  assert.equal(utils.countBancamigaNotes(utils.limitBancamigaNotes(emoji.repeat(1001))), 1000);
});
