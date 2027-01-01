import React from 'react';
import { TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import { movementLegViews, movementLegs } from '@/components/binance/BinanceExistingRecordReview';
import type { BinanceMovementPreview, BinancePreviewEvent } from '@/services/binanceService';
import { formatBinanceMoney } from '@/utils/binanceDisplayMoney';
import {
  parseP2pConflictDiagnostic,
  p2pConflictDiagnosticLabel,
  p2pConflictDiagnosticAction,
  formatDifferingFields,
} from '@/services/binanceP2pConflictReview';

const caracasDate = new Intl.DateTimeFormat('es-VE', {
  timeZone: 'America/Caracas', day: 'numeric', month: 'long', year: 'numeric',
});

const reviewReasons = new Map([
  ['rounded_for_ledger', 'Se aplica redondeo a cuatro decimales en el libro mayor.'],
  ['possible_legacy_duplicate', 'Puede corresponder a un registro existente.'],
  ['unsupported_or_unverified_movement', 'No se pudo verificar el tipo de movimiento.'],
  ['missing_provider_timestamp', 'Binance no informó la fecha del movimiento.'],
  ['unsupported_ledger_currency', 'La moneda de la cuenta en la app no es compatible.'],
  ['amount_rounds_to_zero_at_ledger_precision', 'El importe se redondea a cero con la precisión de la app.'],
  ['missing_default_destination', 'No hay una cuenta destino predeterminada.'],
  ['destination_fiat_currency_mismatch', 'La moneda de la cuenta destino no coincide con la moneda del pago.'],
  ['conflicting_duplicate_provider_id', 'Binance devolvió datos distintos para un mismo identificador.'],
  ['before_import_boundary', 'El movimiento es anterior al límite de importación.'],
  ['overlaps_p2p_order', 'El movimiento hace referencia a una orden P2P de la vista previa.'],
  ['financial_details_changed_since_first_seen', 'Los datos financieros difieren de los vistos antes en Binance.'],
  ['requires_usd_destination_choice', 'Selecciona la cuenta destino en USD para este movimiento.'],
  ['already_consumed', 'Ya está registrado o vinculado a un movimiento.'],
]);

function movementLabel(event: BinancePreviewEvent) {
  if (event.source === 'p2p') return event.kind === 'transfer' ? 'Venta P2P' : 'Movimiento P2P';
  if (event.source === 'pay') {
    if (event.kind === 'expense') return 'Salida por Binance Pay';
    const value = event.source_amount ?? '';
    if (/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) && /[1-9]/.test(value)) {
      return value.startsWith('-') ? 'Salida por Binance Pay' : 'Entrada por Binance Pay';
    }
    return 'Movimiento de Binance Pay';
  }
  return 'Movimiento de Binance';
}

// S25: view money always shows two decimals (`14.06 USD`, `15.000,00 Bs`). Rates and provider
// identifiers are not monetary amounts and stay exactly as reported.
const amount = (value: string | null, currency: string | null) =>
  value ? formatBinanceMoney(value, currency) : null;

function movementDate(timestamp: string | null) {
  const instant = timestamp ? new Date(timestamp) : null;
  return instant && Number.isFinite(instant.getTime()) ? caracasDate.format(instant) : 'Fecha no disponible';
}

function MovementDetails({ event }: { event: BinancePreviewEvent }) {
  const fields = [
    ['ID de Binance', event.provider_id], ['ID de vista previa', event.id], ['Fecha y hora original', event.timestamp],
    ['Propuesta', event.title], ['Cuenta destino propuesta', event.destination_account?.name],
    ['Importe informado', amount(event.source_amount, event.original_asset)],
    ['Importe bruto', amount(event.gross_amount, event.original_asset)],
    ['Principal', amount(event.principal, event.original_asset)],
    ['Comisión reportada', amount(event.reported_fee, event.original_asset)],
    ['Comisión validada', amount(event.fee, event.original_asset)],
    ['Importe en moneda de destino', amount(event.fiat_amount, event.fiat_currency)],
    ['Tasa efectiva', event.effective_rate], ['Tasa publicada', event.advertised_rate],
  ];
  return <View className="border-t border-white/10 pt-3">
    {fields.map(([label, value]) => (
      <Typography key={label} variant="caption" className="text-ink-secondary mb-1">{`${label}: ${value || 'No informado'}`}</Typography>
    ))}
  </View>;
}

const walletFields = [['locked', 'Bloqueado'], ['freeze', 'Congelado'], ['withdrawing', 'En retiro']] as const;

export function postedAmounts(event: BinancePreviewEvent, currency: string) {
  return <>
    {movementLegViews(movementLegs(event, currency))}
    {event.reasons.includes('rounded_for_ledger') && <Typography variant="caption" className="text-amber-300">Se aplica redondeo a cuatro decimales en el libro mayor.</Typography>}
  </>;
}

type RowActions = {
  status: string;
  isLinked: boolean;
  selectable: boolean;
  selectionDisabled: boolean;
  showReview: boolean;
  reviewDisabled: boolean;
  showIncome: boolean;
  incomeDisabled: boolean;
  showBankReconciliation?: boolean;
  bankReconciliationDisabled?: boolean;
  showDestinationPicker?: boolean;
  onChooseDestination?: () => void;
  chosenDestination?: string | null;
  showResolution?: boolean;
  resolutionDisabled?: boolean;
};

export function BinancePreviewMovements({ preview, selectedEvents, expandedEvents, describe, onSelect, onReview, onIncome, onBankReconciliation, onResolve, onToggleDetails }: {
  preview: BinanceMovementPreview;
  selectedEvents: ReadonlySet<string>;
  expandedEvents: ReadonlySet<string>;
  describe: (event: BinancePreviewEvent) => RowActions;
  onSelect: (event: BinancePreviewEvent) => void;
  onReview: (event: BinancePreviewEvent) => void;
  onIncome: (event: BinancePreviewEvent) => void;
  onBankReconciliation?: (event: BinancePreviewEvent) => void;
  onResolve?: (event: BinancePreviewEvent) => void;
  onToggleDetails: (id: string) => void;
}) {
  return <>
    <Typography accessibilityRole="header" weight="semibold" className="text-white mb-3">Movimientos de la vista previa</Typography>
    {!preview.events.length && <Typography className="text-ink-secondary mb-3">No se encontraron movimientos en la consulta.</Typography>}
    {preview.events.map(event => {
      const label = movementLabel(event);
      const { status, isLinked, selectable, selectionDisabled, showReview, reviewDisabled, showIncome, incomeDisabled,
        showBankReconciliation, bankReconciliationDisabled, showDestinationPicker, onChooseDestination, chosenDestination,
        showResolution, resolutionDisabled } = describe(event);
      const checked = selectable && selectedEvents.has(event.id);
      const disabled = !selectable || selectionDisabled;
      const expanded = expandedEvents.has(event.id);
      const date = movementDate(event.timestamp);
      const originalAmount = amount(event.gross_amount ?? event.source_amount, event.original_asset);
      const fiatAmount = amount(event.fiat_amount, event.fiat_currency);
      const rowContext = [label, originalAmount, date].filter(Boolean).join(', ');
      const reasons = new Set(event.reasons.filter(reason => !selectable || reason !== 'rounded_for_ledger')
        .map(reason => reviewReasons.get(reason) ?? 'Hay un motivo de revisión sin descripción disponible.'));
      return <GlassCard key={event.id} intensity="low" className="p-4 mb-3">
        <TouchableOpacity disabled={disabled} accessibilityRole={selectable ? 'checkbox' : undefined}
          accessibilityLabel={selectable ? `Seleccionar como nuevo: ${rowContext}` : undefined}
          accessibilityState={{ disabled, ...(selectable ? { checked } : {}) }}
          onPress={() => { if (!disabled) onSelect(event); }} className="flex-row items-start">
          <Ionicons name={isLinked ? 'checkmark-circle-outline' : selectable ? checked ? 'checkbox' : 'square-outline' : 'alert-circle-outline'}
            size={21} color={isLinked || selectable ? '#a5b4fc' : '#fbbf24'} />
          <View className="flex-1 ml-3">
            <Typography weight="semibold" className="text-white">{label}</Typography>
            <Typography variant="h3" weight="bold" className="text-white mt-1">{originalAmount ?? 'Importe no disponible'}</Typography>
            {event.title && event.title !== label && <Typography variant="caption" className="text-ink-secondary">{event.title}</Typography>}
            <Typography variant="caption" className="text-ink-secondary mt-1">{date}</Typography>
            <Typography variant="caption" weight="semibold" className={selectable ? 'text-indigo-300 mt-2' : 'text-amber-300 mt-2'}>{status}</Typography>
            {event.existing_record_status === 'imported' && (event.history_only || event.status === 'history') &&
              <Typography variant="caption" className="text-ink-secondary">Solo historial</Typography>}
            {postedAmounts(event, preview.settings.ledger_currency)}
            {!selectable && fiatAmount &&
              <Typography variant="caption" className="text-ink-secondary">{`Importe en destino: ${fiatAmount}`}</Typography>}
            {/* P2P conflict diagnostic - shows classification, action, and differing fields */}
            {(() => {
              const diagnostic = parseP2pConflictDiagnostic(event.first_seen_difference);
              if (!diagnostic || diagnostic.classification === 'no_conflict') return null;
              const label = p2pConflictDiagnosticLabel(diagnostic.classification);
              const action = p2pConflictDiagnosticAction(diagnostic.classification, diagnostic.historical_evidence_verified,
                event.status, showResolution, diagnostic.differing_field_names);
              const fields = formatDifferingFields(diagnostic.differing_field_names);
              return (
                <View className="mt-2 p-2 rounded-lg bg-amber-500/10 border border-amber-500/30">
                  {label && <Typography variant="caption" weight="semibold" className="text-amber-300">{label}</Typography>}
                  {fields ? <Typography variant="caption" className="text-ink-secondary mt-1">{`Campos: ${fields}`}</Typography> : null}
                  {action && <Typography variant="caption" className="text-ink-secondary mt-1">{action}</Typography>}
                </View>
              );
            })()}
            {[...reasons].map(reason => <Typography key={reason} variant="caption" className="text-ink-secondary mt-1">{reason}</Typography>)}
          </View>
        </TouchableOpacity>
        <View className="flex-row flex-wrap gap-x-4 mt-2">
          {showResolution && onResolve && <Button title="Resolver revisión" accessibilityLabel={`Resolver revisión: ${label}`}
            disabled={resolutionDisabled} onPress={() => onResolve(event)} />}
          {showIncome && <Button title="Registrar como ingreso" accessibilityLabel={`Registrar como ingreso: ${event.title || label}`}
            disabled={incomeDisabled} onPress={() => onIncome(event)} />}
          {showBankReconciliation && onBankReconciliation && <Button title="Revisar coincidencia bancaria"
            accessibilityLabel={`Revisar coincidencia bancaria: ${event.title || label}`}
            disabled={bankReconciliationDisabled} onPress={() => onBankReconciliation(event)} />}
          {showReview && <Button title="Revisar" accessibilityLabel={`Revisar ${event.title || label}`}
            disabled={reviewDisabled} onPress={() => onReview(event)} />}
          {showDestinationPicker && onChooseDestination && (
            <Button title={chosenDestination ? `Destino: ${chosenDestination} · Cambiar` : 'Seleccionar cuenta destino'}
              accessibilityLabel={`Seleccionar cuenta destino: ${event.title || label}`}
              onPress={onChooseDestination} />
          )}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Detalles del movimiento: ${label}`}
            accessibilityHint={[originalAmount, date].filter(Boolean).join(', ')} accessibilityState={{ expanded }}
            onPress={() => onToggleDetails(event.id)} className="flex-row items-center gap-2 min-h-12">
            <Typography variant="caption" className="text-indigo-300">{expanded ? 'Ocultar detalles' : 'Ver detalles'}</Typography>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color="#a5b4fc" />
          </TouchableOpacity>
        </View>
        {expanded && <MovementDetails event={event} />}
      </GlassCard>;
    })}
  </>;
}

export function BinanceCurrentBalances({ balances }: { balances: BinanceMovementPreview['balances'] }) {
  return <GlassCard intensity="low" className="p-4 mb-3">
      <Typography accessibilityRole="header" weight="semibold" className="text-white">Saldos actuales de Binance</Typography>
      <Typography variant="caption" className="text-ink-secondary mt-1">Instantáneas de las billeteras. No corresponden al cierre del rango ni al saldo de la app.</Typography>
      {balances.map((balance, index) => <View key={`${balance.source}-${balance.asset}-${index}`} className="border-t border-white/10 mt-3 pt-3">
        <Typography variant="caption" className="text-ink-secondary">{balance.source === 'spot' ? 'Spot' : balance.source === 'funding' ? 'Fondos' : 'Billetera de Binance'}</Typography>
        <Typography weight="semibold" className="text-white">{`${formatBinanceMoney(balance.free, balance.asset) ?? 'Importe no disponible'} disponible`}</Typography>
        {walletFields.map(([field, label]) => balance[field] != null && (
          <Typography key={field} variant="caption" className="text-ink-secondary">{`${label}: ${formatBinanceMoney(balance[field], balance.asset) ?? 'Importe no disponible'}`}</Typography>
        ))}
      </View>)}
    </GlassCard>;
}
