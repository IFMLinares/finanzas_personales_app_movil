import React from 'react';
import { TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { BancamigaCategoryPicker } from '@/components/bancamiga/BancamigaCategoryPicker';
import type { Category } from '@/services/financeService';
import {
  categoryTypeForRow,
  type BancamigaSelection,
} from '@/utils/bancamigaConfirmation';
import {
  formatBancamigaBalance,
  formatBancamigaMoney,
} from '@/utils/bancamigaDisplayMoney';
import type {
  BancamigaCandidateKind,
  BancamigaPreviewResult,
  BancamigaReconciliationCandidate,
  BancamigaReconciliationRow,
} from '@/services/bancamigaPreviewService';

export const ACTION_LABELS = {
  new: 'Registrar como nuevo',
  link: 'Vincular a un movimiento existente',
  pending: 'Dejar pendiente',
} as const;

export const CANDIDATE_KIND_LABELS: Record<BancamigaCandidateKind, string> = {
  binance_p2p: 'P2P de Binance',
  transfer: 'Transferencia',
  income: 'Ingreso',
  expense: 'Gasto',
};

export const formatOccurredAt = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]} ${match[4]}:${match[5]}:${match[6]}` : 'Fecha no disponible';
};

export const formatFileSize = (size: number) => {
  if (!Number.isSafeInteger(size) || size < 0) return 'Tamaño no disponible';
  return size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KiB`;
};

export const encodingLabel = (encoding: 'utf-8' | 'windows-1252') => encoding === 'windows-1252' ? 'Windows-1252' : 'UTF-8';

// Amounts keep the exact backend value in the data; only the rendered form follows the
// project money convention: two decimals, dot grouping, comma decimals and Bs for VES.
export const amountLabel = (value: string, currency: string, sign: '-' | '+') => {
  const money = formatBancamigaMoney(value, currency);
  if (money === null) return 'Importe no disponible';
  return money.startsWith('-') ? money : `${sign}${money}`;
};
export const balanceLabel = (value: string, currency: string) => formatBancamigaBalance(value, currency) ?? 'Saldo no disponible';
export const moneyLabel = (value: string, currency: string) => formatBancamigaMoney(value, currency) ?? 'Importe no disponible';

const candidateDate = new Intl.DateTimeFormat('es-VE', {
  timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hour12: false,
});

export function formatCandidateOccurredAt(value: string) {
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return 'Fecha no disponible';
  const parts = candidateDate.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('day')}/${part('month')}/${part('year')} ${part('hour')}:${part('minute')}`;
}

export interface RowDecisionState {
  selection: BancamigaSelection;
  categories: Category[];
  candidates: BancamigaReconciliationCandidate[];
  disabled: boolean;
  categoryQuery: string;
  categoryPage: number;
  onCategoryQueryChange: (query: string) => void;
  onCategoryPageChange: (page: number) => void;
  onChange: (selection: BancamigaSelection) => void;
  onOpenMovement: (transactionId: string) => void;
}

function rowDecisionControls(row: BancamigaPreviewResult['rows'][number], decision: RowDecisionState) {
  const { selection } = decision;
  const categoryType = categoryTypeForRow(row);
  // A credit that the server flagged with a Binance P2P candidate must keep link/pending but
  // never be offered "Registrar como nuevo" — the same server mapping that hides confirmed
  // receipts also tells us which credits are already matched P2P exchanges.
  const p2pFlaggedCredit = row.credit !== null && decision.candidates.some(candidate => candidate.kind === 'binance_p2p');
  const option = (action: keyof typeof ACTION_LABELS, disabled = false, hidden = false) => {
    if (hidden) return null;
    return <TouchableOpacity
    key={action}
    accessibilityRole="radio"
    accessibilityState={{ checked: selection.action === action, disabled: decision.disabled || disabled }}
    accessibilityLabel={`Decisión de la línea ${row.line}: ${ACTION_LABELS[action].toLowerCase()}`}
    disabled={decision.disabled || disabled}
    onPress={() => decision.onChange(action === 'new'
      ? { action, categoryId: selection.action === 'new' ? selection.categoryId ?? null : null }
      : action === 'link'
        ? { action, transactionId: selection.action === 'link' ? selection.transactionId ?? null : null }
        : { action })}
    className={`flex-row items-center rounded-xl border px-3 py-3 mb-2 ${selection.action === action ? 'border-indigo-400 bg-indigo-500/10' : 'border-white/10'}`}>
    <Ionicons name={selection.action === action ? 'radio-button-on' : 'radio-button-off'} size={20} color={decision.disabled || disabled ? '#6b7280' : '#a5b4fc'} />
    <Typography variant="caption" weight="semibold" className={decision.disabled || disabled ? 'text-ink-tertiary ml-3' : 'text-white ml-3'}>{ACTION_LABELS[action]}</Typography>
  </TouchableOpacity>;
};
  return <View className="border-t border-white/10 mt-3 pt-3">
    <Typography variant="caption" weight="semibold" className="text-white mb-2">Decisión para esta fila</Typography>
    {option('new', false, p2pFlaggedCredit)}
    {selection.action === 'new' && <View className="mb-2">
      <Typography variant="caption" className="text-ink-secondary mb-2">
        {categoryType === 'IN'
          ? 'Un crédito se guarda como ingreso, con la categoría que elijas.'
          : 'Un débito se guarda como gasto, con la categoría que elijas.'}
      </Typography>
      <BancamigaCategoryPicker
        line={row.line}
        categoryType={categoryType}
        categories={decision.categories}
        selectedId={selection.categoryId ?? null}
        query={decision.categoryQuery}
        page={decision.categoryPage}
        disabled={decision.disabled}
        onQueryChange={decision.onCategoryQueryChange}
        onPageChange={decision.onCategoryPageChange}
        onSelect={categoryId => decision.onChange({ action: 'new', categoryId })}
      />
    </View>}
    {option('link', decision.candidates.length === 0)}
    {selection.action === 'link' && <View className="mb-2">
      {!decision.candidates.length && <Typography variant="caption" className="text-amber-300">
        No hay movimientos coincidentes para vincular en esta fila.
      </Typography>}
      {decision.candidates.map(candidate => {
        const checked = String(selection.transactionId ?? '') === candidate.id;
        return <View key={candidate.id}
          className={`flex-row items-center rounded-xl border px-3 py-2 mb-2 ${checked ? 'border-indigo-400 bg-indigo-500/10' : 'border-white/10'}`}>
          <TouchableOpacity accessibilityRole="radio"
            accessibilityState={{ checked, disabled: decision.disabled }}
            accessibilityLabel={`Vincular la línea ${row.line} con el movimiento ${candidate.id}`}
            disabled={decision.disabled} onPress={() => decision.onChange({ action: 'link', transactionId: candidate.id })}
            className="flex-1 pr-2">
            <Typography variant="caption" weight="semibold" className="text-white">
              {`${CANDIDATE_KIND_LABELS[candidate.kind]} · ${moneyLabel(candidate.amount, candidate.currency)}`}
            </Typography>
            <Typography variant="caption" className="text-ink-secondary">{formatCandidateOccurredAt(candidate.occurred_at)}</Typography>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: decision.disabled }}
            accessibilityLabel={`Ver movimiento ${candidate.id}`} disabled={decision.disabled}
            onPress={() => decision.onOpenMovement(candidate.id)}
            className={`w-11 h-11 items-center justify-center rounded-none border ${decision.disabled ? 'border-white/10' : 'border-emerald-400/60 bg-emerald-500/10'}`}>
            <Ionicons name={checked ? 'eye' : 'eye-outline'} size={20}
              color={decision.disabled ? '#64748b' : '#34d399'} />
          </TouchableOpacity>
        </View>;
      })}
    </View>}
    {option('pending')}
    <Typography variant="caption" className="text-ink-tertiary">
      {selection.action === 'pending'
        ? 'No se guarda ni se vincula nada.'
        : selection.action === 'link'
          ? 'La fila queda conciliada con ese movimiento. No se crea otro registro ni se vuelve a tocar el saldo.'
          : 'Se creará un movimiento nuevo con la categoría elegida.'}
    </Typography>
  </View>;
}

// Read-only suggestion block: it reports existing facts only when the user expands it,
// and it never links, confirms or registers anything.
function RowReconciliation({ entry, direction, currency, expanded, onToggle }: {
  entry: BancamigaReconciliationRow | undefined;
  direction: 'Entrada' | 'Salida';
  currency: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  if (!entry) return <Typography variant="caption" className="text-ink-tertiary mt-3">
    Comparación no disponible para esta fila.
  </Typography>;
  if (!entry.candidates.length) return <Typography variant="caption" className="text-ink-secondary mt-3">
    {`Sin coincidencia · ${direction}`}
  </Typography>;
  const summary = reconciliationSummary(entry, direction);
  const multiple = entry.candidate_count > 1;
  const toggleLabel = expanded ? 'Ocultar coincidencias' : 'Ver coincidencias';
  return <View className="border-t border-white/10 mt-3 pt-3">
    <View className="flex-row items-center justify-between">
      <View className="flex-row items-center flex-1">
        <Ionicons name={summary.icon} size={16} color={summary.color} />
        <Typography variant="caption" weight="semibold" className={`${summary.tone} ml-2`}>{summary.text}</Typography>
      </View>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${toggleLabel} de la línea ${entry.line}`}
        accessibilityState={{ expanded }} onPress={onToggle} className="flex-row items-center gap-2 min-h-12 px-1">
        <Typography variant="caption" className="text-indigo-300">{toggleLabel}</Typography>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color="#a5b4fc" />
      </TouchableOpacity>
    </View>
    {expanded && <View>
      {multiple && entry.candidate_count > entry.candidates.length && <Typography variant="caption" className="text-ink-tertiary mt-1">
        {`Se muestran ${entry.candidates.length} de ${entry.candidate_count}`}
      </Typography>}
      {entry.candidates.map((candidate, index) => <View key={`${candidate.id}-${index}`} className="mt-2">
        <Typography variant="caption" className="text-white">
          {`${CANDIDATE_KIND_LABELS[candidate.kind]} · ${formatCandidateOccurredAt(candidate.occurred_at)}`}
        </Typography>
        <Typography variant="caption" className="text-ink-secondary">
          {moneyLabel(candidate.amount, candidate.currency || currency)}
        </Typography>
      </View>)}
      <Typography variant="caption" className="text-ink-tertiary mt-2">Sugerencia de solo lectura; no confirma ni registra un movimiento.</Typography>
    </View>}
  </View>;
}

type ReconciliationSummary = {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  color: string;
  tone: string;
  text: string;
};

function reconciliationSummary(entry: BancamigaReconciliationRow, direction: 'Entrada' | 'Salida'): ReconciliationSummary {
  if (!entry.candidates.length) {
    return { icon: 'remove-circle-outline', color: '#6b7280', tone: 'text-ink-secondary', text: `Sin coincidencia · ${direction}` };
  }
  const multiple = entry.candidate_count > 1;
  const singleP2p = entry.candidate_count === 1 && entry.candidates[0].kind === 'binance_p2p';
  return {
    icon: singleP2p ? 'logo-bitcoin' : 'git-compare-outline',
    color: singleP2p ? '#fbbf24' : '#a5b4fc',
    tone: singleP2p ? 'text-amber-300' : 'text-indigo-300',
    text: multiple
      ? `Varias coincidencias · ${entry.candidate_count}`
      : singleP2p ? 'Posible P2P de Binance' : 'Posible coincidencia',
  };
}

// Compact badge used when the row already offers the link decisions: the exact candidate
// facts live in the selectable rows, so the same data is not repeated behind a second toggle.
function reconciliationBadge(entry: BancamigaReconciliationRow | undefined, direction: 'Entrada' | 'Salida') {
  if (!entry) return <Typography variant="caption" className="text-ink-tertiary mt-3">
    Comparación no disponible para esta fila.
  </Typography>;
  const summary = reconciliationSummary(entry, direction);
  return <View className="flex-row items-center mt-3">
    <Ionicons name={summary.icon} size={16} color={summary.color} />
    <Typography variant="caption" weight="semibold" className={`${summary.tone} ml-2`}>{summary.text}</Typography>
  </View>;
}

// Accepted movement card: the same compact structure as the normal Historial and Binance rows.
export function AcceptedRow({ row, currency, showComparison, reconciliation, expandedCandidates, onToggleCandidates, decision, isErrored, errorMessage }: {
  row: BancamigaPreviewResult['rows'][number];
  currency: string;
  showComparison: boolean;
  reconciliation?: BancamigaReconciliationRow;
  expandedCandidates: boolean;
  onToggleCandidates: () => void;
  decision?: RowDecisionState;
  isErrored?: boolean;
  errorMessage?: string;
}) {
  const isCredit = row.credit !== null;
  const amount = amountLabel((isCredit ? row.credit : row.debit) ?? '', currency, isCredit ? '+' : '-');
  const debit = row.debit === null ? '—' : moneyLabel(row.debit, currency);
  const credit = row.credit === null ? '—' : moneyLabel(row.credit, currency);
  const direction = isCredit ? 'Entrada' : 'Salida';
  const errorSuffix = isErrored ? `, con error: ${errorMessage || 'conflicto detectado'}` : '';
  return <GlassCard intensity="low" className={`p-4 mb-3 border ${isErrored ? 'border-red-500/50 bg-red-500/5' : 'border-white/5'}`} accessible
    accessibilityLabel={`Línea ${row.line}, ${formatOccurredAt(row.occurred_at)}, ${row.description || 'sin descripción'}, débito ${debit}, crédito ${credit}, saldo ${moneyLabel(row.balance, currency)}${errorSuffix}`}>
    <View className="flex-row items-center">
      <View className={`w-12 h-12 rounded-2xl justify-center items-center mr-4 ${isCredit ? 'bg-emerald-500/15' : 'bg-rose-500/15'}`}>
        <Ionicons name={isCredit ? 'arrow-down-circle' : 'arrow-up-circle'} size={22} color={isCredit ? '#10b981' : '#f43f5e'} />
      </View>
      <View className="flex-1">
        <Typography weight="bold" className="text-white" numberOfLines={1}>{row.description || 'Sin descripción'}</Typography>
        <Typography variant="caption" className="text-ink-secondary" numberOfLines={1}>{`Línea ${row.line} · ${row.reference || 'Sin referencia'}`}</Typography>
        <Typography variant="caption" className="text-ink-tertiary">{formatOccurredAt(row.occurred_at)}</Typography>
      </View>
      <View className="items-end ml-3">
        <Typography weight="bold" className={isCredit ? 'text-emerald-400' : 'text-rose-400'}>{amount}</Typography>
        <Typography variant="caption" className="text-ink-tertiary">{balanceLabel(row.balance, currency)}</Typography>
      </View>
    </View>
    {showComparison && (decision
      ? reconciliationBadge(reconciliation, direction)
      : <RowReconciliation entry={reconciliation} direction={direction} currency={currency}
        expanded={expandedCandidates} onToggle={onToggleCandidates} />)}
    {decision && rowDecisionControls(row, decision)}
    {isErrored && (
      <View className="mt-3 pt-3 border-t border-red-500/30">
        <Typography variant="caption" weight="semibold" className="text-red-400">
          {`con error: ${errorMessage || 'conflicto detectado'}`}
        </Typography>
      </View>
    )}
  </GlassCard>;
}
