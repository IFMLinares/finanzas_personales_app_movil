import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/Button';
import { HistoryPagination } from '@/components/vehicles/HistoryPagination';
import { BancamigaCategoryPicker } from '@/components/bancamiga/BancamigaCategoryPicker';
import { useAuth } from '@/contexts/AuthContext';
import { financeService, type Category } from '@/services/financeService';
import {
  BancamigaConfirmationError,
  confirmBancamigaStatement,
  type BancamigaConfirmationResult,
} from '@/services/bancamigaConfirmationService';
import {
  createBancamigaIndividualSession,
  getBancamigaIndividualSession,
  closeBancamigaIndividualSession,
} from '@/utils/bancamigaIndividualSession';
import {
  BANCAMIGA_CONFIRM_MAX_DECISIONS,
  bancamigaRowDelta,
  bancamigaTotalDelta,
  buildBancamigaDecisions,
  categoryTypeForRow,
  isBancamigaStatementSha256,
  selectionFor,
  type BancamigaDecision,
  type BancamigaSelection,
  type BancamigaSelectionMap,
} from '@/utils/bancamigaConfirmation';
import {
  bancamigaCurrencyLabel,
  formatBancamigaBalance,
  formatBancamigaMoney,
} from '@/utils/bancamigaDisplayMoney';
import {
  BANCAMIGA_PREVIEW_MAX_ROWS,
  BancamigaCandidateKind,
  BancamigaPickedFile,
  BancamigaPreviewError,
  BancamigaPreviewResult,
  BancamigaReconciliationRow,
  fetchBancamigaPreview,
  fetchBancamigaSyntheticPreview,
  getBancamigaPreviewOrigin,
  getBancamigaSyntheticPreviewOrigin,
  toBancamigaPickedFile,
  validateBancamigaPickedFile,
} from '@/services/bancamigaPreviewService';

const CSV_TYPES = ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain'];
const ACCOUNT_ID = /^[1-9]\d*$/;
const PAGE_SIZE = 20;

const formatOccurredAt = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]} ${match[4]}:${match[5]}:${match[6]}` : 'Fecha no disponible';
};

const formatFileSize = (size: number) => {
  if (!Number.isSafeInteger(size) || size < 0) return 'Tamaño no disponible';
  return size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KiB`;
};

const encodingLabel = (encoding: 'utf-8' | 'windows-1252') => encoding === 'windows-1252' ? 'Windows-1252' : 'UTF-8';

// Amounts keep the exact backend value in the data; only the rendered form follows the
// project money convention: two decimals, dot grouping, comma decimals and Bs for VES.
const amountLabel = (value: string, currency: string, sign: '-' | '+') => {
  const money = formatBancamigaMoney(value, currency);
  if (money === null) return 'Importe no disponible';
  return money.startsWith('-') ? money : `${sign}${money}`;
};
const balanceLabel = (value: string, currency: string) => formatBancamigaBalance(value, currency) ?? 'Saldo no disponible';
const moneyLabel = (value: string, currency: string) => formatBancamigaMoney(value, currency) ?? 'Importe no disponible';

const CANDIDATE_KIND_LABELS: Record<BancamigaCandidateKind, string> = {
  binance_p2p: 'P2P de Binance',
  transfer: 'Transferencia',
  income: 'Ingreso',
  expense: 'Gasto',
};

type BancamigaCandidate = BancamigaReconciliationRow['candidates'][number];

interface RowDecisionState {
  selection: BancamigaSelection;
  categories: Category[];
  candidates: BancamigaCandidate[];
  disabled: boolean;
  categoryQuery: string;
  categoryPage: number;
  onCategoryQueryChange: (query: string) => void;
  onCategoryPageChange: (page: number) => void;
  onChange: (selection: BancamigaSelection) => void;
  onOpenMovement: (transactionId: string) => void;
}

const ACTION_LABELS = {
  new: 'Registrar como nuevo',
  link: 'Vincular a un movimiento existente',
  pending: 'Dejar pendiente',
} as const;

function rowDecisionControls(row: BancamigaPreviewResult['rows'][number], decision: RowDecisionState) {
  const { selection } = decision;
  const categoryType = categoryTypeForRow(row);
  const option = (action: keyof typeof ACTION_LABELS, disabled = false) => <TouchableOpacity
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
  return <View className="border-t border-white/10 mt-3 pt-3">
    <Typography variant="caption" weight="semibold" className="text-white mb-2">Decisión para esta fila</Typography>
    {option('new')}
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

const candidateDate = new Intl.DateTimeFormat('es-VE', {
  timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hour12: false,
});

function formatCandidateOccurredAt(value: string) {
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return 'Fecha no disponible';
  const parts = candidateDate.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('day')}/${part('month')}/${part('year')} ${part('hour')}:${part('minute')}`;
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
function AcceptedRow({ row, currency, showComparison, reconciliation, expandedCandidates, onToggleCandidates, decision }: {
  row: BancamigaPreviewResult['rows'][number];
  currency: string;
  showComparison: boolean;
  reconciliation?: BancamigaReconciliationRow;
  expandedCandidates: boolean;
  onToggleCandidates: () => void;
  decision?: RowDecisionState;
}) {
  const isCredit = row.credit !== null;
  const amount = amountLabel((isCredit ? row.credit : row.debit) ?? '', currency, isCredit ? '+' : '-');
  const debit = row.debit === null ? '—' : moneyLabel(row.debit, currency);
  const credit = row.credit === null ? '—' : moneyLabel(row.credit, currency);
  const direction = isCredit ? 'Entrada' : 'Salida';
  return <GlassCard intensity="low" className="p-4 mb-3 border border-white/5" accessible
    accessibilityLabel={`Línea ${row.line}, ${formatOccurredAt(row.occurred_at)}, ${row.description || 'sin descripción'}, débito ${debit}, crédito ${credit}, saldo ${moneyLabel(row.balance, currency)}`}>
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
  </GlassCard>;
}

export default function BancamigaPreviewScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams();
  const { user, isLoading: authLoading } = useAuth();
  const accountId = typeof id === 'string' ? id : '';
  const userId = !authLoading && user?.authenticated === true && user?.id !== undefined ? String(user.id) : '';
  const origin = getBancamigaPreviewOrigin();
  const syntheticOrigin = getBancamigaSyntheticPreviewOrigin();
  const syntheticAvailable = !!syntheticOrigin && syntheticOrigin === origin;
  const [account, setAccount] = useState<{ name: string; currency: string } | null>(null);
  const [picked, setPicked] = useState<BancamigaPickedFile | null>(null);
  const [preview, setPreview] = useState<BancamigaPreviewResult | null>(null);
  const [page, setPage] = useState(1);
  const [expandedLines, setExpandedLines] = useState<ReadonlySet<number>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryPickers, setCategoryPickers] = useState<Record<string, { query: string; page: number }>>({});
  const [selections, setSelections] = useState<BancamigaSelectionMap>({});
  const [reviewing, setReviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState<BancamigaConfirmationResult | null>(null);
  const [confirmationError, setConfirmationError] = useState('');
  const [individualToken, setIndividualToken] = useState<string | null>(null);
  const [, setIndividualTick] = useState(0);
  const generation = useRef(0);
  const requestAbort = useRef<AbortController | null>(null);
  const confirmationEpoch = useRef(0);
  const confirmInFlight = useRef(false);
  const confirmAbort = useRef<AbortController | null>(null);
  const confirmedSignature = useRef('');
  const returnedToAccount = useRef(false);

  const resetConfirmation = useCallback(() => {
    setIndividualToken(current => {
      if (current) closeBancamigaIndividualSession(current);
      return null;
    });
    confirmationEpoch.current += 1;
    confirmAbort.current?.abort();
    confirmAbort.current = null;
    confirmInFlight.current = false;
    confirmedSignature.current = '';
    returnedToAccount.current = false;
    setConfirming(false);
    setCategories([]);
    setCategoryPickers({});
    setSelections({});
    setReviewing(false);
    setConfirmation(null);
    setConfirmationError('');
  }, []);

  const invalidateConfirmation = useCallback(() => {
    confirmationEpoch.current += 1;
    confirmAbort.current?.abort();
    confirmAbort.current = null;
    confirmInFlight.current = false;
    returnedToAccount.current = false;
    setConfirming(false);
  }, []);

  useEffect(() => {
    if (!ACCOUNT_ID.test(accountId)) {
      setAccount(null);
      return;
    }
    let active = true;
    financeService.getAccount(accountId)
      .then(data => {
        if (active) setAccount({ name: data.name, currency: data.currency_detail?.code ?? '' });
      })
      .catch(() => {
        if (active) setAccount(null);
      });
    return () => { active = false; };
  }, [accountId]);

  useEffect(() => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
    setPicked(null);
    setPreview(null);
    setPage(1);
    setExpandedLines(new Set());
    setError('');
    setNotice('');
    setLoading(false);
    setPicking(false);
    resetConfirmation();
  }, [accountId, origin, syntheticOrigin, userId]);

  useFocusEffect(useCallback(() => {
    setIndividualTick(current => current + 1);
  }, []));

  useEffect(() => () => {
    if (individualToken) closeBancamigaIndividualSession(individualToken);
  }, [individualToken]);

  useEffect(() => () => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
    confirmationEpoch.current += 1;
    confirmAbort.current?.abort();
    confirmAbort.current = null;
    confirmInFlight.current = false;
  }, []);

  const accountValid = ACCOUNT_ID.test(accountId);
  const blocked = authLoading ? '' : !userId
    ? 'Inicia sesión para leer un archivo Bancamiga.'
    : !accountValid
      ? 'El identificador de cuenta no es válido.'
      : !origin
        ? 'La dirección del servidor configurada no es válida o no está disponible. Revisa la configuración de la app. No se enviará el archivo.'
        : '';
  const canUse = !blocked && !!userId && accountValid && !!origin;
  const previewDigest = preview?.statementSha256 ?? null;
  // A preview without the additive digest stays read-only: it can never authorize a write.
  const confirmationAvailable = isBancamigaStatementSha256(previewDigest) && !!picked && canUse && !!origin;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    if (!confirmationAvailable || !previewDigest) {
      setCategories([]);
      return () => { active = false; controller.abort(); };
    }
    const loadCategories = financeService.getCategories;
    if (typeof loadCategories !== 'function') {
      setCategories([]);
      return () => { active = false; controller.abort(); };
    }
    Promise.resolve(loadCategories.call(financeService, controller.signal))
      .then((items: Category[]) => {
        if (!active) return;
        const valid = Array.isArray(items) ? items.filter(item => item &&
          (typeof item.id === 'number' || typeof item.id === 'string') &&
          typeof item.name === 'string' && (item.type === 'IN' || item.type === 'EX')) : [];
        setCategories(valid);
      })
      .catch(() => { if (active) setCategories([]); });
    return () => { active = false; controller.abort(); };
  }, [confirmationAvailable, previewDigest, origin, userId]);

  const updateSelection = useCallback((line: number, selection: BancamigaSelection) => {
    confirmationEpoch.current += 1;
    setSelections(current => ({ ...current, [String(line)]: selection }));
    setConfirmation(null);
    setConfirmationError('');
  }, []);

  // Search and page live per statement line, so paging or searching one row never moves another.
  const updateCategoryQuery = useCallback((line: number, query: string) => {
    setCategoryPickers(current => ({ ...current, [String(line)]: { query, page: 1 } }));
  }, []);

  const updateCategoryPage = useCallback((line: number, page: number) => {
    setCategoryPickers(current => ({
      ...current,
      [String(line)]: { query: current[String(line)]?.query ?? '', page },
    }));
  }, []);

  const handlePick = useCallback(async () => {
    if (!canUse || picking || loading) return;
    invalidateConfirmation();
    setError('');
    setNotice('');
    setPicking(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: CSV_TYPES,
        copyToCacheDirectory: false,
        multiple: false,
        base64: false,
      });
      if (result.canceled) {
        setNotice('No se seleccionó ningún archivo.');
        return;
      }
      const file = toBancamigaPickedFile(result.assets?.[0]);
      const validation = validateBancamigaPickedFile(file);
      if (!file || validation) {
        resetConfirmation();
        setPicked(null);
        setPreview(null);
        setPage(1);
        setExpandedLines(new Set());
        setError(validation ?? 'No se pudo leer el archivo seleccionado.');
        return;
      }
      if (file.browserFile && file.uri.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(file.uri);
      }
      resetConfirmation();
      setPicked(file);
      setPreview(null);
      setPage(1);
      setExpandedLines(new Set());
      setNotice('');
    } catch {
      resetConfirmation();
      setPicked(null);
      setPreview(null);
      setPage(1);
      setExpandedLines(new Set());
      setError('No se pudo abrir el selector de archivos.');
    } finally {
      setPicking(false);
    }
  }, [canUse, picking, loading, invalidateConfirmation, resetConfirmation]);

  const handlePreview = useCallback(async () => {
    if (!picked || loading || !canUse || !origin) return;
    const current = generation.current + 1;
    generation.current = current;
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
    resetConfirmation();
    setLoading(true);
    setError('');
    setNotice('');
    setPreview(null);
    setPage(1);
    setExpandedLines(new Set());
    try {
      const result = await fetchBancamigaPreview({ accountId, userId, serverUrl: origin }, picked, { signal: controller.signal });
      if (generation.current !== current) return;
      setPreview(result);
      setPage(1);
      setExpandedLines(new Set());
      if (!result.rows.length) setNotice('No se encontraron filas aceptadas en el archivo.');
    } catch (err) {
      if (generation.current !== current) return;
      const code = err instanceof BancamigaPreviewError ? err.code : '';
      if (code === 'cancelled') {
        setNotice('Vista previa cancelada.');
        return;
      }
      setError(err instanceof BancamigaPreviewError ? err.message : 'No se pudo obtener la vista previa.');
    } finally {
      if (generation.current === current) {
        setLoading(false);
        requestAbort.current = null;
      }
    }
  }, [picked, loading, canUse, origin, accountId, userId, resetConfirmation]);

  const handleSyntheticPreview = useCallback(async () => {
    if (!syntheticAvailable || !syntheticOrigin || loading || !canUse) return;
    const current = generation.current + 1;
    generation.current = current;
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
    resetConfirmation();
    setLoading(true);
    setError('');
    setNotice('');
    setPreview(null);
    setPage(1);
    setExpandedLines(new Set());
    setPicked(null);
    try {
      const result = await fetchBancamigaSyntheticPreview(
        { accountId, userId, serverUrl: syntheticOrigin },
        { signal: controller.signal },
      );
      if (generation.current !== current) return;
      setPreview(result);
      setPage(1);
      setExpandedLines(new Set());
      if (!result.rows.length) setNotice('No se encontraron filas aceptadas en el extracto sintético.');
    } catch (err) {
      if (generation.current !== current) return;
      const code = err instanceof BancamigaPreviewError ? err.code : '';
      if (code === 'cancelled') {
        setNotice('Vista previa cancelada.');
        return;
      }
      setError(err instanceof BancamigaPreviewError ? err.message : 'No se pudo obtener la vista previa sintética.');
    } finally {
      if (generation.current === current) {
        setLoading(false);
        requestAbort.current = null;
      }
    }
  }, [syntheticAvailable, syntheticOrigin, loading, canUse, accountId, userId, resetConfirmation]);

  const handleCancel = useCallback(() => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
    resetConfirmation();
    setLoading(false);
    setPreview(null);
    setPage(1);
    setExpandedLines(new Set());
    setError('');
    setNotice('Vista previa cancelada.');
  }, [resetConfirmation]);

  const currency = preview?.account.currency || account?.currency || '';
  const displayCurrency = bancamigaCurrencyLabel(currency);
  const acceptedRows = preview?.rows ?? [];
  const confirmedRows = preview?.confirmedRows ?? [];
  const individualSession = individualToken ? getBancamigaIndividualSession(individualToken) : null;
  const resolvedLines = new Set<number>(confirmedRows.map(item => item.line));
  if (individualSession) {
    for (const line of Object.keys(individualSession.resolved)) resolvedLines.add(Number(line));
  }
  const actionableRows = acceptedRows.filter(row => !resolvedLines.has(row.line));
  const totalPages = Math.max(1, Math.ceil(actionableRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageRows = actionableRows.slice(pageStart, pageStart + PAGE_SIZE);
  const comparisonComplete = preview?.reconciliation?.complete === true;
  // One lookup per accepted row for this render, instead of scanning the projection for every row.
  const reconciliationByLine = new Map<number, BancamigaReconciliationRow>();
  if (comparisonComplete && preview?.reconciliation) {
    for (const entry of preview.reconciliation.rows) reconciliationByLine.set(entry.line, entry);
  }
  const toggleCandidates = (line: number) => setExpandedLines(current => {
    const next = new Set(current);
    if (next.has(line)) next.delete(line); else next.add(line);
    return next;
  });
  // Opening the registered movement is read-only navigation: it never selects, links or submits.
  const openMovement = useCallback((transactionId: string) => {
    if (!ACCOUNT_ID.test(transactionId)) return;
    router.push(`/transaction/${transactionId}` as any);
  }, [router]);

  // The owning account detail is one screen below in the stack: dismissing to it keeps the
  // history depth unchanged instead of pushing a second copy of the same account. The marker is
  // unique per registered confirmation, so the detail refetches once for this return and never
  // for a plain visit.
  const returnToAccount = useCallback((targetAccountId: string) => {
    const target = {
      pathname: '/accounts/[id]',
      params: { id: targetAccountId, importRefresh: String(Date.now()) },
    } as any;
    const navigation = router as unknown as {
      dismissTo?: (href: any) => void;
      replace?: (href: any) => void;
    };
    if (typeof navigation.dismissTo === 'function') navigation.dismissTo(target);
    else if (typeof navigation.replace === 'function') navigation.replace(target);
    else router.back();
  }, [router]);

  // Same invalidation the other account mutations already use, so the list and dashboard
  // balances are not shown from a stale cache after an import.
  const refreshAccountBalances = useCallback(() => {
    if (!queryClient || typeof queryClient.invalidateQueries !== 'function') return;
    void queryClient.invalidateQueries({ queryKey: ['accounts'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboardSummary'] });
  }, [queryClient]);

  // Individual mode receives only this opaque token: no CSV data, digest or account values move
  // through route params, storage or logs. The scoped session lives in memory until the file,
  // account, session or screen scope changes.
  const handleStartIndividual = useCallback(() => {
    if (!confirmationAvailable || !comparisonComplete || !previewDigest || !picked || !actionableRows.length) return;
    const existing = individualToken ? getBancamigaIndividualSession(individualToken) : null;
    let token = existing?.token ?? null;
    if (!token) {
      const candidates: Record<string, BancamigaReconciliationRow['candidates']> = {};
      for (const row of actionableRows) {
        candidates[String(row.line)] = reconciliationByLine.get(row.line)?.candidates ?? [];
      }
      try {
        token = createBancamigaIndividualSession({
          scope: { accountId, userId, serverUrl: origin },
          statementSha256: previewDigest,
          pick: picked,
          rows: actionableRows,
          candidates,
          currency,
          accountName: preview?.account.name || account?.name || '',
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo iniciar el registro individual.');
        return;
      }
      setIndividualToken(token);
      setNotice('');
    }
    router.push({ pathname: '/transaction/new', params: { bancamigaIndividual: token } } as any);
  }, [confirmationAvailable, comparisonComplete, previewDigest, picked, actionableRows, individualToken,
    reconciliationByLine, accountId, userId, origin, currency, preview, account, router]);

  const handleConfirm = useCallback(async () => {
    if (confirmInFlight.current || !confirmationAvailable || !previewDigest || !picked || !origin) return;
    let decisions: BancamigaDecision[];
    try {
      decisions = buildBancamigaDecisions(actionableRows, selections);
    } catch (err) {
      setConfirmationError(err instanceof Error ? err.message : 'Revisa las decisiones antes de confirmar.');
      return;
    }
    if (decisions.length > BANCAMIGA_CONFIRM_MAX_DECISIONS) {
      setConfirmationError(`No se pueden confirmar más de ${BANCAMIGA_CONFIRM_MAX_DECISIONS} filas por lote.`);
      return;
    }
    for (const decision of decisions) {
      const row = actionableRows.find(item => item.line === decision.line);
      if (!row) {
        setConfirmationError(`La línea ${decision.line} ya no está disponible. Vuelve a leer la vista previa.`);
        return;
      }
      if (decision.action === 'new') {
        const category = categories.find(item => String(item.id) === String(decision.category_id));
        if (!category || category.type !== categoryTypeForRow(row)) {
          setConfirmationError(`Elige una categoría de ${categoryTypeForRow(row) === 'IN' ? 'ingreso' : 'gasto'} para la línea ${decision.line}.`);
          return;
        }
      }
      if (decision.action === 'link') {
        const candidate = comparisonComplete
          ? reconciliationByLine.get(decision.line)?.candidates.find(item => String(item.id) === String(decision.transaction_id))
          : undefined;
        if (!candidate) {
          setConfirmationError(`Elige un movimiento coincidente para la línea ${decision.line}.`);
          return;
        }
      }
    }
    const signature = `${previewDigest}:${JSON.stringify(decisions)}`;
    if (confirmedSignature.current === signature) {
      setNotice('Esta confirmación ya se registró. No se envía de nuevo.');
      return;
    }
    confirmInFlight.current = true;
    const epoch = confirmationEpoch.current;
    const controller = new AbortController();
    confirmAbort.current = controller;
    setConfirming(true);
    setConfirmationError('');
    setNotice('');
    try {
      const result = await confirmBancamigaStatement(
        { accountId, userId, serverUrl: origin },
        picked,
        { statementSha256: previewDigest, decisions },
        { signal: controller.signal },
      );
      if (confirmationEpoch.current !== epoch) return;
      confirmedSignature.current = signature;
      setConfirmation(result);
      setNotice('Confirmación registrada. Volviendo a la cuenta.');
      refreshAccountBalances();
      // A registered result returns to the owning account exactly once: a replay, a second tap
      // or a repeated result never navigates again.
      if (!returnedToAccount.current) {
        returnedToAccount.current = true;
        returnToAccount(accountId);
      }
    } catch (err) {
      if (confirmationEpoch.current !== epoch) return;
      setConfirmationError(err instanceof BancamigaConfirmationError
        ? err.message
        : 'No se pudo confirmar la importación. No se confirmó el resultado.');
    } finally {
      if (confirmationEpoch.current === epoch) {
        setConfirming(false);
        confirmAbort.current = null;
      }
      confirmInFlight.current = false;
    }
  }, [confirmationAvailable, previewDigest, picked, origin, actionableRows, selections, categories,
    comparisonComplete, reconciliationByLine, accountId, userId, refreshAccountBalances, returnToAccount]);

  const confirmationStatus = (line: number, status: string, transactionId: string | null) => {
    if (status === 'created') return `Línea ${line}: movimiento creado #${transactionId ?? '—'}`;
    if (status === 'linked') return `Línea ${line}: movimiento #${transactionId ?? '—'} vinculado`;
    return `Línea ${line}: queda pendiente`;
  };

  const reviewView = <View className="mt-4">
    <Typography accessibilityRole="header" weight="semibold" className="text-white mb-2">Revisión antes de confirmar</Typography>
    <Typography variant="caption" className="text-ink-secondary mb-3">
      Revisa qué se va a crear, qué se va a vincular y cuánto cambia el saldo. Todavía no se ha guardado nada.
    </Typography>
    {actionableRows.map(row => {
      const selection = selectionFor(selections, row.line);
      const category = selection.action === 'new'
        ? categories.find(item => String(item.id) === String(selection.categoryId ?? ''))
        : undefined;
      const candidate = selection.action === 'link'
        ? reconciliationByLine.get(row.line)?.candidates.find(item => item.id === selection.transactionId)
        : undefined;
      const detail = selection.action === 'new'
        ? `Categoría: ${category?.name ?? 'Sin elegir'}`
        : selection.action === 'link'
          ? `Movimiento #${candidate?.id ?? selection.transactionId ?? 'sin elegir'}`
          : 'No se guarda ni se vincula nada.';
      return <View key={row.line} className="border-t border-white/10 py-2">
        <Typography variant="caption" weight="semibold" className="text-white">{`Línea ${row.line} · ${row.description || 'Sin descripción'}`}</Typography>
        <Typography variant="caption" className="text-white">{ACTION_LABELS[selection.action]}</Typography>
        <Typography variant="caption" className="text-ink-secondary">{detail}</Typography>
        <Typography variant="caption" className="text-ink-secondary">
          {`Cambio en el saldo: ${bancamigaRowDelta(row, selection, currency) ?? 'No disponible'}`}
        </Typography>
      </View>;
    })}
    <Typography weight="semibold" className="text-white mt-2">
      {`Cambio total en la cuenta: ${bancamigaTotalDelta(actionableRows, selections, currency) ?? 'No disponible'}`}
    </Typography>
    {!!confirmationError && <Typography accessibilityRole="alert" className="text-red-400 mt-3">{confirmationError}</Typography>}
    {!!confirmation && <View className="mt-3">
      <Typography accessibilityLiveRegion="polite" weight="semibold" className="text-emerald-400">Confirmación registrada</Typography>
      {confirmation.results.map(result => <Typography key={result.line} variant="caption" className="text-ink-secondary">
        {confirmationStatus(result.line, result.status, result.transactionId)}
      </Typography>)}
    </View>}
    <View className="mt-4">
      <Button title="Confirmar" accessibilityRole="button"
        accessibilityLabel="Confirmar la importación Bancamiga"
        accessibilityHint="Registra las decisiones de esta vista previa y vuelve a la cuenta."
        accessibilityState={{ disabled: confirming || !!confirmation, busy: confirming }}
        onPress={handleConfirm} disabled={confirming || !!confirmation} loading={confirming} />
      {confirming && <Typography accessibilityLiveRegion="polite" variant="caption" className="text-ink-secondary mt-2">
        Confirmando la importación. No cierres esta pantalla.
      </Typography>}
    </View>
  </View>;

  const header = <View>
    <View className="flex-row items-center justify-between mt-6 mb-8">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver" onPress={() => router.back()}
        className="w-10 h-10 rounded-xl bg-white/5 justify-center items-center">
        <Ionicons name="arrow-back" size={20} color="white" />
      </TouchableOpacity>
      <Typography variant="h3" weight="bold" className="text-white">Vista previa Bancamiga</Typography>
      <View className="w-10 h-10" />
    </View>

    <Typography className="text-ink-secondary mb-6">
      Esta vista previa es de solo lectura y no guarda movimientos. Selecciona el CSV de esta cuenta y pide la lectura explícitamente.
    </Typography>

    <GlassCard intensity="low" className="p-5 mb-6">
      <Typography accessibilityRole="header" weight="bold" className="text-white mb-2">{`Cuenta #${accountId || 'sin identificar'}`}</Typography>
      {account && <Typography className="text-ink-secondary">{`${account.name}${displayCurrency ? ` · ${displayCurrency}` : ''}`}</Typography>}
      {!account && accountValid && <Typography className="text-ink-tertiary">No se pudo cargar el nombre; la cuenta sigue fijada por la ruta.</Typography>}
    </GlassCard>

    {!!blocked && <Typography accessibilityRole="alert" className="text-red-400 mb-4">{blocked}</Typography>}
    {!!error && <Typography accessibilityRole="alert" className="text-red-400 mb-4">{error}</Typography>}
    {!!notice && <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mb-4">{notice}</Typography>}

    {syntheticAvailable && <Typography className="text-ink-secondary mb-6">
      Prueba sintética opcional: envía un extracto de ejemplo incluido en la app, sin tu sesión ni credenciales. No usa tu archivo real.
    </Typography>}

    <View className="gap-4 mb-6">
      <Button title="Seleccionar archivo CSV" accessibilityRole="button" accessibilityLabel={`Seleccionar archivo CSV para la cuenta ${accountId}`}
        variant="outline" onPress={handlePick} disabled={!canUse || loading || picking} loading={picking} />
      {picked && <Typography className="text-ink-secondary">{`Archivo seleccionado: ${picked.name} (${formatFileSize(picked.size)})`}</Typography>}
      {!picked && <Typography className="text-ink-tertiary">No hay ningún archivo seleccionado.</Typography>}
      <Button title="Leer vista previa" accessibilityRole="button" accessibilityLabel="Leer la vista previa del archivo seleccionado"
        onPress={handlePreview} disabled={!picked || !canUse || loading} loading={loading && !picking} />
      {syntheticAvailable && <Button title="Probar con CSV sintético" accessibilityRole="button" accessibilityLabel="Probar la vista previa con el extracto sintético incluido, sin credenciales"
        variant="outline" onPress={handleSyntheticPreview} disabled={!canUse || loading} />}
      {loading && <Button title="Cancelar vista previa" accessibilityRole="button" accessibilityLabel="Cancelar la vista previa en curso"
        variant="outline" onPress={handleCancel} />}
    </View>

    {loading && <View accessibilityLiveRegion="polite" className="flex-row items-center mb-4">
      <ActivityIndicator color="#465fff" />
      <Typography className="text-ink-secondary ml-3">Leyendo el archivo. No se guarda ningún movimiento.</Typography>
    </View>}

    {preview && <View>
      <GlassCard intensity="low" className="p-4 mb-4" accessible accessibilityLabel={
        `Resumen de la lectura: ${preview.file.data_rows} filas de datos, ${preview.file.accepted_rows} aceptadas, ${preview.file.rejected_rows} rechazadas`
      }>
        <View className="flex-row items-center mb-2">
          <Ionicons name="document-text-outline" size={18} color="#a5b4fc" />
          <Typography accessibilityRole="header" weight="semibold" className="text-white ml-3 flex-1">Resumen de la lectura</Typography>
        </View>
        <Typography className="text-white mb-1">{`${preview.account.name}${displayCurrency ? ` · ${displayCurrency}` : ''} · #${preview.account.id}`}</Typography>
        <Typography variant="caption" className="text-ink-secondary mb-3">{`${encodingLabel(preview.file.encoding)} · ${preview.file.name} (${formatFileSize(preview.file.size)})`}</Typography>
        <View className="flex-row gap-2">
          {([
            ['Filas de datos', preview.file.data_rows],
            ['Aceptadas', preview.file.accepted_rows],
            ['Rechazadas', preview.file.rejected_rows],
          ] as const).map(([label, value]) => <View key={label} className="flex-1 bg-white/5 border border-white/10 rounded-2xl px-3 py-2">
            <Typography weight="bold" className="text-white">{String(value)}</Typography>
            <Typography variant="caption" className="text-ink-secondary">{label}</Typography>
          </View>)}
        </View>
        {(preview.file.rejected_rows > 0 || preview.file.truncated) && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mt-3">
          Vista previa parcial: revisa las filas rechazadas y los avisos de truncamiento.
        </Typography>}
        {preview.file.truncated && <Typography accessibilityRole="alert" className="text-amber-300 mt-2">
          {`El archivo supera el límite de ${BANCAMIGA_PREVIEW_MAX_ROWS} filas; solo se leyó una parte.`}
        </Typography>}
      </GlassCard>

      {!!confirmedRows.length && <GlassCard intensity="low" className="p-4 mb-4">
        <View className="flex-row items-center mb-2">
          <Ionicons name="checkmark-circle-outline" size={18} color="#34d399" />
          <Typography accessibilityRole="header" weight="semibold" className="text-white ml-3 flex-1">Ya registradas en este extracto</Typography>
        </View>
        {confirmedRows.map(item => <View key={item.line} className="flex-row items-center border-t border-white/10 pt-2 mt-2">
          <Typography variant="caption" className="text-ink-secondary flex-1">
            {`Línea ${item.line}: ${item.status === 'linked' ? 'movimiento vinculado' : 'movimiento creado'} #${item.transactionId}`}
          </Typography>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Ver movimiento ${item.transactionId}`}
            onPress={() => openMovement(item.transactionId)} className="w-11 h-11 items-center justify-center border border-emerald-400/60 bg-emerald-500/10">
            <Ionicons name="eye-outline" size={20} color="#34d399" />
          </TouchableOpacity>
        </View>)}
      </GlassCard>}

      <GlassCard intensity="low" className="p-4 mb-4">
        <View className="flex-row items-center mb-2">
          <Ionicons name="alert-circle-outline" size={18} color="#fbbf24" />
          <Typography accessibilityRole="header" weight="semibold" className="text-white ml-3 flex-1">Filas que necesitan revisión</Typography>
        </View>
        {!preview.issues.length && <Typography className="text-ink-secondary">No hay filas rechazadas.</Typography>}
        {preview.issues.map((issue, index) => <View key={`${issue.line}-${issue.code}-${index}`}
          className={index ? 'border-t border-white/10 pt-2 mt-2' : ''}>
          <Typography variant="caption" weight="semibold" className="text-amber-300">{`Línea ${issue.line}`}</Typography>
          <Typography variant="caption" className="text-ink-secondary">{issue.message}</Typography>
        </View>)}
      </GlassCard>

      <Typography accessibilityRole="header" weight="semibold" className="text-white mb-3">Filas aceptadas</Typography>
      {preview.reconciliation?.complete !== true && <GlassCard intensity="low" className="p-4 mb-4">
        <Typography variant="caption" weight="semibold" className="text-white">Comparación no disponible</Typography>
        <Typography variant="caption" className="text-ink-secondary mt-1">
          El servidor no informó una comparación completa de esta lectura. No se puede saber si hay coincidencias.
        </Typography>
      </GlassCard>}
      {!actionableRows.length && <Typography className="text-ink-secondary mb-3">No hay filas aceptadas pendientes en el archivo.</Typography>}
    </View>}
  </View>;

  const footer = preview && actionableRows.length ? <View className="mt-2 mb-6">
    <Typography variant="caption" className="text-ink-secondary mb-3" accessibilityLiveRegion="polite">
      {`Mostrando ${pageStart + 1}–${pageStart + pageRows.length} de ${actionableRows.length} filas aceptadas`}
    </Typography>
    <HistoryPagination
      page={currentPage}
      totalPages={totalPages}
      previous={currentPage > 1}
      next={currentPage < totalPages}
      busy={loading}
      onPrevious={() => { setPage(Math.max(1, currentPage - 1)); setExpandedLines(new Set()); }}
      onNext={() => { setPage(Math.min(totalPages, currentPage + 1)); setExpandedLines(new Set()); }}
    />
    {confirmationAvailable && comparisonComplete && actionableRows.length > 0 && <View className="mt-4">
      <Button title={individualSession ? 'Continuar registro individual' : 'Registrar uno a uno'}
        accessibilityRole="button" accessibilityLabel={individualSession ? 'Continuar el registro individual de las filas' : 'Registrar las filas una a una en el formulario normal'}
        variant="outline" onPress={handleStartIndividual} disabled={confirming} />
      <Typography variant="caption" className="text-ink-tertiary mt-2">
        Abre el formulario normal con la fecha, cuenta, concepto, dirección y monto del CSV ya cargados. Las filas con coincidencias se revisan y se vinculan desde aquí.
      </Typography>
    </View>}
    {confirmationAvailable && !comparisonComplete && <Typography variant="caption" className="text-amber-300 mt-4">
      El registro uno a uno no está disponible sin una comparación completa de coincidencias.
    </Typography>}
    {confirmationAvailable && <GlassCard intensity="low" className="p-4 mt-4 border border-white/10">
      {!reviewing && <Button title="Revisar confirmación" accessibilityRole="button"
        accessibilityLabel="Revisar la confirmación antes de guardar"
        onPress={() => { setReviewing(true); setConfirmationError(''); setNotice(''); }}
        disabled={confirming} />}
      {reviewing && reviewView}
    </GlassCard>}
  </View> : null;

  return <SafeAreaView className="flex-1 bg-gray-950">
    <FlatList
      className="flex-1 px-6"
      data={pageRows}
      keyExtractor={item => `${item.line}`}
      renderItem={({ item }) => <AcceptedRow row={item} currency={currency}
        showComparison={comparisonComplete} reconciliation={reconciliationByLine.get(item.line)}
        expandedCandidates={expandedLines.has(item.line)} onToggleCandidates={() => toggleCandidates(item.line)}
        decision={confirmationAvailable ? {
          selection: selectionFor(selections, item.line),
          categories,
          candidates: reconciliationByLine.get(item.line)?.candidates ?? [],
          disabled: confirming || !!confirmation,
          categoryQuery: categoryPickers[String(item.line)]?.query ?? '',
          categoryPage: categoryPickers[String(item.line)]?.page ?? 1,
          onCategoryQueryChange: query => updateCategoryQuery(item.line, query),
          onCategoryPageChange: page => updateCategoryPage(item.line, page),
          onChange: selection => updateSelection(item.line, selection),
          onOpenMovement: openMovement,
        } : undefined} />}
      ListHeaderComponent={header}
      ListFooterComponent={footer ?? undefined}
      initialNumToRender={PAGE_SIZE}
      maxToRenderPerBatch={PAGE_SIZE}
      windowSize={5}
      showsVerticalScrollIndicator={false}
      accessibilityLabel="Filas aceptadas de la vista previa Bancamiga"
    />
  </SafeAreaView>;
}
