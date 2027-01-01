/**
 * P2P first-seen conflict diagnostic parser and display utilities.
 *
 * This module provides read-only parsing and Spanish UI copy for the backend's
 * first_seen_difference diagnostic. It is strictly backward-compatible: if the
 * diagnostic is absent or malformed, all parsers return null and the UI displays nothing.
 *
 * The diagnostic NEVER includes raw provider values. It only reports:
 * - Allowlisted field names that were compared
 * - Classification of the difference
 * - Safe next action (machine-readable)
 * - Whether historical evidence was verified
 *
 * The diagnostic NEVER:
 * - Widens posting eligibility or amounts
 * - Clears conflict flags
 * - Makes records postable
 * - Infers what differed from a digest
 */

// Valid classification values from the backend
const VALID_CLASSIFICATIONS = new Set([
  'equivalent_representation',
  'financial_difference',
  'non_monetary_difference',
  'insufficient_evidence',
  'no_conflict',
  'no_detectable_difference',
]);

// Valid safe_next_action values from the backend
const VALID_SAFE_NEXT_ACTIONS = new Set([
  'no_conflict_detected',
  'review_required_equivalent_representation',
  'review_required_financial_difference',
  'review_required_non_monetary_difference',
  'review_required_insufficient_evidence',
  'review_required_historical_conflict_unresolved',
]);

// Allowlisted P2P fingerprint fields from the backend (p2p_conflict_review.py)
const ALLOWLISTED_P2P_FIELDS = new Set([
  'amount',
  'takerAmount',
  'takerCommission',
  'totalPrice',
  'unitPrice',
  'totalPaymentFee',
  'currency',
  'asset',
  'fiat',
  'transactionTime',
  'createTime',
  'tradeType',
  'orderStatus',
  'advertisementRole',
  'orderType',
  'fundsDetail',
]);

// Spanish labels for allowlisted P2P fields
const P2P_FIELD_LABELS: Record<string, string> = {
  amount: 'Importe',
  takerAmount: 'Importe taker',
  takerCommission: 'Comisión taker',
  totalPrice: 'Precio total',
  unitPrice: 'Precio unitario',
  totalPaymentFee: 'Comisión total de pago',
  currency: 'Moneda',
  asset: 'Activo',
  fiat: 'Moneda fiat',
  transactionTime: 'Hora de transacción',
  createTime: 'Hora de creación',
  tradeType: 'Tipo de operación',
  orderStatus: 'Estado de orden',
  advertisementRole: 'Rol del anuncio',
  orderType: 'Tipo de orden',
  fundsDetail: 'Detalle de fondos',
};

// Spanish labels for each classification
const CLASSIFICATION_LABELS: Record<string, string> = {
  equivalent_representation: 'Representación numérica equivalente',
  financial_difference: 'Los datos financieros difieren de los vistos antes en Binance',
  non_monetary_difference: 'Datos no monetarios difieren de los vistos antes',
  insufficient_evidence: 'No hay evidencia suficiente del registro original',
  no_detectable_difference: 'Sin diferencia detectable, pero el conflicto histórico persiste',
};

/** A P2P event in review that the resolution flow can act on; the record search is always empty for it. */
export function needsP2pResolution(event: {
  source?: unknown; status?: unknown; reasons?: unknown; existing_record_status?: unknown;
}): boolean {
  return event.source === 'p2p' && event.status === 'review' && Array.isArray(event.reasons) &&
    event.reasons.includes('financial_details_changed_since_first_seen') &&
    event.existing_record_status !== 'linked' && event.existing_record_status !== 'imported';
}

export const P2P_RESOLUTION_HINT = 'Usa «Resolver revisión» para ver los datos actuales y decidir qué hacer.';

export interface P2pConflictDiagnostic {
  classification: string;
  differing_field_names: string[];
  safe_next_action: string;
  historical_evidence_verified: boolean;
}

/**
 * Parse the first_seen_difference diagnostic from the backend.
 * Returns null if the input is missing, malformed, or contains invalid values.
 * Ignores unknown keys (backward-compatible).
 */
export function parseP2pConflictDiagnostic(value: unknown): P2pConflictDiagnostic | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;

  // Check required fields exist
  if (!('classification' in record) ||
      !('differing_field_names' in record) ||
      !('safe_next_action' in record) ||
      !('historical_evidence_verified' in record)) {
    return null;
  }

  const { classification, differing_field_names, safe_next_action, historical_evidence_verified } = record;

  // Validate classification
  if (typeof classification !== 'string' || !VALID_CLASSIFICATIONS.has(classification)) {
    return null;
  }

  // Validate differing_field_names
  if (!Array.isArray(differing_field_names)) {
    return null;
  }
  for (const field of differing_field_names) {
    if (typeof field !== 'string' || !ALLOWLISTED_P2P_FIELDS.has(field)) {
      return null;
    }
  }

  // Validate safe_next_action
  if (typeof safe_next_action !== 'string' || !VALID_SAFE_NEXT_ACTIONS.has(safe_next_action)) {
    return null;
  }

  // Validate historical_evidence_verified
  if (typeof historical_evidence_verified !== 'boolean') {
    return null;
  }

  return {
    classification,
    differing_field_names,
    safe_next_action,
    historical_evidence_verified,
  };
}

/**
 * Get the Spanish label for a classification.
 * Returns the label or null if the classification is unknown.
 */
export function p2pConflictDiagnosticLabel(classification: string): string | null {
  return CLASSIFICATION_LABELS[classification] ?? null;
}

/**
 * Get the actionable Spanish copy for a classification.
 * For equivalent_representation, the action depends on whether evidence was verified.
 */
export function p2pConflictDiagnosticAction(
  classification: string,
  historicalEvidenceVerified?: boolean,
  eventStatus?: string,
  resolvable?: boolean,
  differingFields: string[] = []
): string | null {
  // A resolvable event is never told to wait or only compare: name the difference and the way out.
  if (resolvable && Object.hasOwn(CLASSIFICATION_LABELS, classification)) {
    const fields = formatDifferingFields(differingFields);
    const difference = !fields ? classification === 'no_detectable_difference'
      ? 'Hoy ningún dato aparece distinto, pero antes sí hubo un cambio.' : 'No se puede identificar qué dato cambió.'
      : classification === 'equivalent_representation' ? `Solo cambió cómo se escribe: ${fields}.`
        : classification === 'insufficient_evidence' ? `No se pudo comparar con seguridad: ${fields}.`
          : `Cambió: ${fields}.`;
    return `${difference} Usa «Resolver revisión» para registrarlo o vincularlo.`;
  }
  switch (classification) {
    case 'equivalent_representation':
      if (eventStatus !== undefined && eventStatus !== 'ready') return 'Revisa los datos del movimiento.';
      return historicalEvidenceVerified
        ? 'Puedes ayudar a confirmar este movimiento.'
        : 'Revisa los datos del movimiento antes de confirmar.';
    case 'financial_difference':
      return 'Compara con tu registro o recibo y deja el movimiento pendiente.';
    case 'non_monetary_difference':
      return 'Verifica los datos no monetarios con tus registros.';
    case 'insufficient_evidence':
      return 'Verifica el movimiento ya registrado sin registrarlo de nuevo.';
    case 'no_detectable_difference':
      return 'Verifica el movimiento ya registrado sin registrarlo de nuevo.';
    default:
      return null;
  }
}

/**
 * Get the Spanish label for an allowlisted P2P field.
 * Returns null if the field is unknown.
 */
export function p2pFieldLabel(fieldName: string): string | null {
  if (typeof fieldName !== 'string') {
    return null;
  }
  return P2P_FIELD_LABELS[fieldName] ?? null;
}

/**
 * Format a list of differing field names with Spanish labels.
 * Unknown fields are ignored. Returns an empty string for empty input.
 */
export function formatDifferingFields(fieldNames: string[]): string {
  if (!Array.isArray(fieldNames) || fieldNames.length === 0) {
    return '';
  }

  const labels = fieldNames
    .map(field => p2pFieldLabel(field))
    .filter((label): label is string => label !== null);

  return labels.join(', ');
}
