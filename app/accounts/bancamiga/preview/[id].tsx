import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/Button';
import { HistoryPagination } from '@/components/vehicles/HistoryPagination';
import { useAuth } from '@/contexts/AuthContext';
import { financeService } from '@/services/financeService';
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

// Amounts stay exactly as the backend reported them: the sign only marks the column that carries them.
const amountLabel = (value: string, currency: string, sign: '-' | '+') => `${sign}${value}${currency ? ` ${currency}` : ''}`;
const balanceLabel = (value: string, currency: string) => `Saldo: ${value}${currency ? ` ${currency}` : ''}`;

const CANDIDATE_KIND_LABELS: Record<BancamigaCandidateKind, string> = {
  binance_p2p: 'P2P de Binance',
  transfer: 'Transferencia',
  income: 'Ingreso',
  expense: 'Gasto',
};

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
function RowReconciliation({ entry, direction, expanded, onToggle }: {
  entry: BancamigaReconciliationRow | undefined;
  direction: 'Entrada' | 'Salida';
  expanded: boolean;
  onToggle: () => void;
}) {
  if (!entry) return <Typography variant="caption" className="text-ink-tertiary mt-3">
    Comparación no disponible para esta fila.
  </Typography>;
  if (!entry.candidates.length) return <Typography variant="caption" className="text-ink-secondary mt-3">
    {`Sin coincidencia · ${direction}`}
  </Typography>;
  const multiple = entry.candidate_count > 1;
  const singleP2p = entry.candidate_count === 1 && entry.candidates[0].kind === 'binance_p2p';
  const heading = multiple
    ? `Varias coincidencias · ${entry.candidate_count}`
    : singleP2p ? 'Posible P2P de Binance' : 'Posible coincidencia';
  const toggleLabel = expanded ? 'Ocultar coincidencias' : 'Ver coincidencias';
  return <View className="border-t border-white/10 mt-3 pt-3">
    <View className="flex-row items-center justify-between">
      <View className="flex-row items-center flex-1">
        <Ionicons name={singleP2p ? 'logo-bitcoin' : 'git-compare-outline'} size={16} color={singleP2p ? '#fbbf24' : '#a5b4fc'} />
        <Typography variant="caption" weight="semibold" className={singleP2p ? 'text-amber-300 ml-2' : 'text-indigo-300 ml-2'}>{heading}</Typography>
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
          {`${candidate.amount}${candidate.currency ? ` ${candidate.currency}` : ''}`}
        </Typography>
      </View>)}
      <Typography variant="caption" className="text-ink-tertiary mt-2">Sugerencia de solo lectura; no confirma ni registra un movimiento.</Typography>
    </View>}
  </View>;
}

// Accepted movement card: the same compact structure as the normal Historial and Binance rows.
function AcceptedRow({ row, currency, showComparison, reconciliation, expandedCandidates, onToggleCandidates }: {
  row: BancamigaPreviewResult['rows'][number];
  currency: string;
  showComparison: boolean;
  reconciliation?: BancamigaReconciliationRow;
  expandedCandidates: boolean;
  onToggleCandidates: () => void;
}) {
  const isCredit = row.credit !== null;
  const amount = amountLabel((isCredit ? row.credit : row.debit) ?? '—', currency, isCredit ? '+' : '-');
  const debit = row.debit ?? '—';
  const credit = row.credit ?? '—';
  return <GlassCard intensity="low" className="p-4 mb-3 border border-white/5" accessible
    accessibilityLabel={`Línea ${row.line}, ${formatOccurredAt(row.occurred_at)}, ${row.description || 'sin descripción'}, débito ${debit} ${currency}, crédito ${credit} ${currency}, saldo ${row.balance} ${currency}`}>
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
    {showComparison && <RowReconciliation entry={reconciliation} direction={isCredit ? 'Entrada' : 'Salida'}
      expanded={expandedCandidates} onToggle={onToggleCandidates} />}
  </GlassCard>;
}

export default function BancamigaPreviewScreen() {
  const router = useRouter();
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
  const generation = useRef(0);
  const requestAbort = useRef<AbortController | null>(null);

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
  }, [accountId, origin, syntheticOrigin, userId]);

  useEffect(() => () => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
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

  const handlePick = useCallback(async () => {
    if (!canUse || picking || loading) return;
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
      setPicked(file);
      setPreview(null);
      setPage(1);
      setExpandedLines(new Set());
      setNotice('');
    } catch {
      setPicked(null);
      setPreview(null);
      setPage(1);
      setExpandedLines(new Set());
      setError('No se pudo abrir el selector de archivos.');
    } finally {
      setPicking(false);
    }
  }, [canUse, picking, loading]);

  const handlePreview = useCallback(async () => {
    if (!picked || loading || !canUse || !origin) return;
    const current = generation.current + 1;
    generation.current = current;
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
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
  }, [picked, loading, canUse, origin, accountId, userId]);

  const handleSyntheticPreview = useCallback(async () => {
    if (!syntheticAvailable || !syntheticOrigin || loading || !canUse) return;
    const current = generation.current + 1;
    generation.current = current;
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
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
  }, [syntheticAvailable, syntheticOrigin, loading, canUse, accountId, userId]);

  const handleCancel = useCallback(() => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
    setLoading(false);
    setPreview(null);
    setPage(1);
    setExpandedLines(new Set());
    setError('');
    setNotice('Vista previa cancelada.');
  }, []);

  const currency = preview?.account.currency || account?.currency || '';
  const acceptedRows = preview?.rows ?? [];
  const totalPages = Math.max(1, Math.ceil(acceptedRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageRows = acceptedRows.slice(pageStart, pageStart + PAGE_SIZE);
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
      {account && <Typography className="text-ink-secondary">{`${account.name}${account.currency ? ` · ${account.currency}` : ''}`}</Typography>}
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
        <Typography className="text-white mb-1">{`${preview.account.name} · ${preview.account.currency} · #${preview.account.id}`}</Typography>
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
      {!acceptedRows.length && <Typography className="text-ink-secondary mb-3">No se encontraron filas aceptadas en el archivo.</Typography>}
    </View>}
  </View>;

  const footer = preview && acceptedRows.length ? <View className="mt-2 mb-6">
    <Typography variant="caption" className="text-ink-secondary mb-3" accessibilityLiveRegion="polite">
      {`Mostrando ${pageStart + 1}–${pageStart + pageRows.length} de ${acceptedRows.length} filas aceptadas`}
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
  </View> : null;

  return <SafeAreaView className="flex-1 bg-gray-950">
    <FlatList
      className="flex-1 px-6"
      data={pageRows}
      keyExtractor={item => `${item.line}`}
      renderItem={({ item }) => <AcceptedRow row={item} currency={currency}
        showComparison={comparisonComplete} reconciliation={reconciliationByLine.get(item.line)}
        expandedCandidates={expandedLines.has(item.line)} onToggleCandidates={() => toggleCandidates(item.line)} />}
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
