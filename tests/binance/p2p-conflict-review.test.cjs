const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loader } = require('./binance-harness.cjs');

// Helper to load the service
const loadService = () => loader()('services/binanceP2pConflictReview.ts');

test('parseP2pConflictDiagnostic returns null for missing or invalid input', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  // Missing input
  assert.equal(parseP2pConflictDiagnostic(null), null);
  assert.equal(parseP2pConflictDiagnostic(undefined), null);
  assert.equal(parseP2pConflictDiagnostic({}), null);

  // Invalid types
  assert.equal(parseP2pConflictDiagnostic('string'), null);
  assert.equal(parseP2pConflictDiagnostic(123), null);
  assert.equal(parseP2pConflictDiagnostic([]), null);

  // Missing required fields
  assert.equal(parseP2pConflictDiagnostic({ classification: 'equivalent_representation' }), null);
  assert.equal(parseP2pConflictDiagnostic({
    classification: 'equivalent_representation',
    differing_field_names: ['amount']
    // missing safe_next_action and historical_evidence_verified
  }), null);
});

test('parseP2pConflictDiagnostic rejects unknown classification values', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  const invalid = {
    classification: 'unknown_classification',
    differing_field_names: ['amount'],
    safe_next_action: 'review_required_equivalent_representation',
    historical_evidence_verified: true,
  };

  assert.equal(parseP2pConflictDiagnostic(invalid), null);
});

test('parseP2pConflictDiagnostic rejects unknown field names', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  const invalid = {
    classification: 'equivalent_representation',
    differing_field_names: ['amount', 'unknown_field'],
    safe_next_action: 'review_required_equivalent_representation',
    historical_evidence_verified: true,
  };

  assert.equal(parseP2pConflictDiagnostic(invalid), null);
});

test('parseP2pConflictDiagnostic rejects invalid safe_next_action', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  const invalid = {
    classification: 'equivalent_representation',
    differing_field_names: ['amount'],
    safe_next_action: 'invalid_action',
    historical_evidence_verified: true,
  };

  assert.equal(parseP2pConflictDiagnostic(invalid), null);
});

test('parseP2pConflictDiagnostic rejects non-boolean historical_evidence_verified', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  const invalid = {
    classification: 'equivalent_representation',
    differing_field_names: ['amount'],
    safe_next_action: 'review_required_equivalent_representation',
    historical_evidence_verified: 'true', // string instead of boolean
  };

  assert.equal(parseP2pConflictDiagnostic(invalid), null);
});

test('parseP2pConflictDiagnostic accepts valid equivalent_representation diagnostic', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  const valid = {
    classification: 'equivalent_representation',
    differing_field_names: ['amount', 'totalPrice'],
    safe_next_action: 'review_required_equivalent_representation',
    historical_evidence_verified: true,
  };

  const result = parseP2pConflictDiagnostic(valid);
  assert.notEqual(result, null);
  assert.equal(result.classification, 'equivalent_representation');
  assert.deepEqual(result.differing_field_names, ['amount', 'totalPrice']);
  assert.equal(result.safe_next_action, 'review_required_equivalent_representation');
  assert.equal(result.historical_evidence_verified, true);
});

test('parseP2pConflictDiagnostic accepts valid financial_difference diagnostic', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  const valid = {
    classification: 'financial_difference',
    differing_field_names: ['amount', 'takerAmount'],
    safe_next_action: 'review_required_financial_difference',
    historical_evidence_verified: true,
  };

  const result = parseP2pConflictDiagnostic(valid);
  assert.notEqual(result, null);
  assert.equal(result.classification, 'financial_difference');
  assert.deepEqual(result.differing_field_names, ['amount', 'takerAmount']);
  assert.equal(result.safe_next_action, 'review_required_financial_difference');
});

test('parseP2pConflictDiagnostic accepts valid insufficient_evidence diagnostic', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  const valid = {
    classification: 'insufficient_evidence',
    differing_field_names: ['amount'],
    safe_next_action: 'review_required_insufficient_evidence',
    historical_evidence_verified: false,
  };

  const result = parseP2pConflictDiagnostic(valid);
  assert.notEqual(result, null);
  assert.equal(result.classification, 'insufficient_evidence');
  assert.equal(result.historical_evidence_verified, false);
});

test('parseP2pConflictDiagnostic accepts empty differing_field_names array', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  const valid = {
    classification: 'no_detectable_difference',
    differing_field_names: [],
    safe_next_action: 'review_required_historical_conflict_unresolved',
    historical_evidence_verified: true,
  };

  const result = parseP2pConflictDiagnostic(valid);
  assert.notEqual(result, null);
  assert.deepEqual(result.differing_field_names, []);
});

test('parseP2pConflictDiagnostic ignores unknown keys', () => {
  const { parseP2pConflictDiagnostic } = loadService();

  const valid = {
    classification: 'equivalent_representation',
    differing_field_names: ['amount'],
    safe_next_action: 'review_required_equivalent_representation',
    historical_evidence_verified: true,
    unknown_key: 'should be ignored',
    another_unknown: 123,
  };

  const result = parseP2pConflictDiagnostic(valid);
  assert.notEqual(result, null);
  assert.equal(result.classification, 'equivalent_representation');
  assert.equal(result.unknown_key, undefined);
});

test('p2pConflictDiagnosticLabel returns Spanish labels for each classification', () => {
  const { p2pConflictDiagnosticLabel } = loadService();

  assert.equal(
    p2pConflictDiagnosticLabel('equivalent_representation'),
    'Representación numérica equivalente'
  );
  assert.equal(
    p2pConflictDiagnosticLabel('financial_difference'),
    'Los datos financieros difieren de los vistos antes en Binance'
  );
  assert.equal(
    p2pConflictDiagnosticLabel('non_monetary_difference'),
    'Datos no monetarios difieren de los vistos antes'
  );
  assert.equal(
    p2pConflictDiagnosticLabel('insufficient_evidence'),
    'No hay evidencia suficiente del registro original'
  );
  assert.equal(
    p2pConflictDiagnosticLabel('no_detectable_difference'),
    'Sin diferencia detectable, pero el conflicto histórico persiste'
  );
});

test('p2pConflictDiagnosticAction returns actionable Spanish copy for each classification', () => {
  const { p2pConflictDiagnosticAction } = loadService();

  assert.equal(
    p2pConflictDiagnosticAction('equivalent_representation', true),
    'Puedes ayudar a confirmar este movimiento.'
  );
  assert.equal(
    p2pConflictDiagnosticAction('equivalent_representation', false),
    'Revisa los datos del movimiento antes de confirmar.'
  );
  assert.equal(
    p2pConflictDiagnosticAction('financial_difference'),
    'Compara con tu registro o recibo y deja el movimiento pendiente.'
  );
  assert.equal(
    p2pConflictDiagnosticAction('non_monetary_difference'),
    'Verifica los datos no monetarios con tus registros.'
  );
  assert.equal(
    p2pConflictDiagnosticAction('insufficient_evidence'),
    'Verifica el movimiento ya registrado sin registrarlo de nuevo.'
  );
  assert.equal(
    p2pConflictDiagnosticAction('no_detectable_difference'),
    'Verifica el movimiento ya registrado sin registrarlo de nuevo.'
  );
});

test('p2pFieldLabel returns Spanish labels for allowlisted P2P fields', () => {
  const { p2pFieldLabel } = loadService();

  assert.equal(p2pFieldLabel('amount'), 'Importe');
  assert.equal(p2pFieldLabel('takerAmount'), 'Importe taker');
  assert.equal(p2pFieldLabel('takerCommission'), 'Comisión taker');
  assert.equal(p2pFieldLabel('totalPrice'), 'Precio total');
  assert.equal(p2pFieldLabel('unitPrice'), 'Precio unitario');
  assert.equal(p2pFieldLabel('totalPaymentFee'), 'Comisión total de pago');
  assert.equal(p2pFieldLabel('currency'), 'Moneda');
  assert.equal(p2pFieldLabel('asset'), 'Activo');
  assert.equal(p2pFieldLabel('fiat'), 'Moneda fiat');
  assert.equal(p2pFieldLabel('transactionTime'), 'Hora de transacción');
  assert.equal(p2pFieldLabel('createTime'), 'Hora de creación');
  assert.equal(p2pFieldLabel('tradeType'), 'Tipo de operación');
  assert.equal(p2pFieldLabel('orderStatus'), 'Estado de orden');
  assert.equal(p2pFieldLabel('advertisementRole'), 'Rol del anuncio');
  assert.equal(p2pFieldLabel('orderType'), 'Tipo de orden');
  assert.equal(p2pFieldLabel('fundsDetail'), 'Detalle de fondos');
});

test('p2pFieldLabel returns null for unknown fields', () => {
  const { p2pFieldLabel } = loadService();

  assert.equal(p2pFieldLabel('unknown_field'), null);
  assert.equal(p2pFieldLabel(''), null);
  assert.equal(p2pFieldLabel(null), null);
});

test('formatDifferingFields formats field names with Spanish labels', () => {
  const { formatDifferingFields } = loadService();

  assert.equal(
    formatDifferingFields(['amount', 'totalPrice']),
    'Importe, Precio total'
  );
  assert.equal(
    formatDifferingFields(['amount']),
    'Importe'
  );
  assert.equal(
    formatDifferingFields([]),
    ''
  );
});

test('formatDifferingFields ignores unknown fields', () => {
  const { formatDifferingFields } = loadService();

  assert.equal(
    formatDifferingFields(['amount', 'unknown_field', 'totalPrice']),
    'Importe, Precio total'
  );
});
