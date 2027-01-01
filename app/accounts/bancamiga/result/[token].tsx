import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/Button';
import { HistoryPagination } from '@/components/vehicles/HistoryPagination';
import {
  AcceptedRow,
  ACTION_LABELS,
  encodingLabel,
  formatFileSize,
} from '@/components/bancamiga/BancamigaPreviewRows';
import { BancamigaConfirmationReview, type BancamigaConfirmationItem, type BancamigaConfirmationErrorLine } from '@/components/bancamiga/BancamigaConfirmationReview';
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
import { getBancamigaPreviewFlow } from '@/utils/bancamigaPreviewFlow';
import {
  BANCAMIGA_CONFIRM_MAX_DECISIONS,
  bancamigaRowDelta,
  bancamigaTotalDelta,
  buildBancamigaDecisions,
  categoryTypeForRow,
  computeLinePage,
  findPreReviewDuplicates,
  isBancamigaStatementSha256,
  selectionFor,
  type BancamigaDecision,
  type BancamigaSelection,
  type BancamigaSelectionMap,
} from '@/utils/bancamigaConfirmation';
import {
  BANCAMIGA_PENDING_FILTERS,
  BANCAMIGA_PENDING_FILTER_LABELS,
  applyPendingFilter,
  clampPendingPage,
  type BancamigaPendingFilter,
} from '@/utils/bancamigaPendingFilters';
import { bancamigaCurrencyLabel } from '@/utils/bancamigaDisplayMoney';
import {
  BANCAMIGA_PREVIEW_MAX_ROWS,
  BancamigaReconciliationRow,
} from '@/services/bancamigaPreviewService';

// Visual chip labels are shorter than the full accessibility labels.
// The screen reader gets the full label via accessibilityLabel; the chip face stays compact.
const CHIP_SHORT_LABELS: Record<BancamigaPendingFilter, string> = {
  todos: 'Todos',
  p2p: 'P2P',
  gastos: 'Gastos',
};

const PENDING_FILTER_HELPER_SUFFIX: Record<BancamigaPendingFilter, string> = {
  todos: 'filas pendientes',
  p2p: 'pendientes con coincidencia P2P',
  gastos: 'gastos pendientes',
};

const ACCOUNT_ID = /^[1-9]\d*$/;
const PAGE_SIZE = 20;

// Second layer of the Bancamiga preview: its own pushed screen with its own back action. It
// only knows the opaque flow token of the read it displays, so no CSV data, file, digest or
// identifier arrives through the route.
export default function BancamigaPreviewResultScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams();
  const token = typeof params.token === 'string' ? params.token : '';
  const [flow, setFlow] = useState(() => getBancamigaPreviewFlow(token));
  const [page, setPage] = useState(1);
  const [expandedLines, setExpandedLines] = useState<ReadonlySet<number>>(() => new Set());
  const [pendingFilter, setPendingFilter] = useState<BancamigaPendingFilter>('todos');
  const [notice, setNotice] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryPickers, setCategoryPickers] = useState<Record<string, { query: string; page: number }>>({});
  const [selections, setSelections] = useState<BancamigaSelectionMap>({});
  const [reviewing, setReviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState<BancamigaConfirmationResult | null>(null);
  const [confirmationError, setConfirmationError] = useState('');
  const [confirmationErrorLines, setConfirmationErrorLines] = useState<BancamigaConfirmationErrorLine[]>([]);
  const [individualToken, setIndividualToken] = useState<string | null>(null);
  const [, setIndividualTick] = useState(0);
  const [hasRemainingAfterConfirm, setHasRemainingAfterConfirm] = useState(false);
  // Locally resolved lines are keyed to the flow identity to prevent cross-preview leakage.
  // When the route token changes (CSV A → CSV B), the old evidence is ignored immediately.
  const [locallyResolved, setLocallyResolved] = useState<{
    identity: string | null;
    lines: ReadonlySet<number>;
  }>(() => ({ identity: null, lines: new Set() }));
  const confirmationEpoch = useRef(0);
  const confirmInFlight = useRef(false);
  const confirmAbort = useRef<AbortController | null>(null);
  const confirmedSignature = useRef('');
  const returnedToAccount = useRef(false);

  useEffect(() => {
    // Keep the same snapshot object, so a re-render never re-fetches the category list.
    setFlow(current => (current && current.token === token ? current : getBancamigaPreviewFlow(token)));
  }, [token]);

  // The flow can be closed by the screen that started it when the account, the file or the
  // session change. A result screen for a replaced read never offers actions again.
  const live = !!flow && getBancamigaPreviewFlow(token) !== null;
  const preview = flow?.preview ?? null;
  const scope = flow?.scope ?? null;
  const picked = flow?.pick ?? null;
  const currency = preview?.account.currency || flow?.currency || '';
  const displayCurrency = bancamigaCurrencyLabel(currency);
  const previewDigest = preview?.statementSha256 ?? null;
  const confirmationAvailable = !!scope && !!picked && isBancamigaStatementSha256(previewDigest);

  useEffect(() => {
    setPage(1);
    setExpandedLines(new Set());
    setSelections({});
    setCategoryPickers({});
    setReviewing(false);
    setNotice('');
    setConfirmation(null);
    setConfirmationError('');
    setConfirmationErrorLines([]);
    setPendingFilter('todos');
    // Reset locally resolved evidence when the route token changes
    setLocallyResolved({ identity: null, lines: new Set() });
  }, [token]);

  useEffect(() => () => {
    if (individualToken) closeBancamigaIndividualSession(individualToken);
  }, [individualToken]);

  useEffect(() => () => {
    confirmationEpoch.current += 1;
    confirmAbort.current?.abort();
    confirmAbort.current = null;
    confirmInFlight.current = false;
  }, []);

  useFocusEffect(useCallback(() => {
    setIndividualTick(current => current + 1);
  }, []));

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    if (!confirmationAvailable || !scope) {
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
  }, [confirmationAvailable, scope]);

  const updateSelection = useCallback((line: number, selection: BancamigaSelection) => {
    setSelections(current => ({ ...current, [String(line)]: selection }));
    setConfirmationError('');
    setConfirmationErrorLines(current => current.filter(errorLine => errorLine.line !== line));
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

  const acceptedRows = preview?.rows ?? [];
  // Compute the flow identity for scoping locally resolved evidence.
  // Mismatched identities are ignored immediately, not only after an effect.
  const previewIdentity = token && previewDigest && scope
    ? `${token}::${previewDigest}::${scope.accountId}`
    : null;
  // S4: confirmed receipt rows are hidden completely — no extra card, no counts, no queue.
  // The hiding is driven by the server's current-line mapping (confirmedRows) and the
  // individual session's resolved keys (status: created/linked), never by amount or candidate.
  // Check for individual sessions that match the current preview's scope and statementSha256,
  // even if individualToken state is not set (for test scenarios).
  const individualSession = individualToken
    ? getBancamigaIndividualSession(individualToken)
    : null;
  // Validate that the individual session belongs to the current preview.
  // Mismatched sessions are ignored immediately.
  const sessionMatchesPreview = individualSession
    && previewDigest && scope
    && individualSession.statementSha256 === previewDigest
    && individualSession.scope.accountId === scope.accountId;
  const resolvedLines = new Set<number>();
  if (preview?.confirmedRows) {
    for (const item of preview.confirmedRows) resolvedLines.add(item.line);
  }
  if (sessionMatchesPreview && individualSession) {
    for (const line of Object.keys(individualSession.resolved)) resolvedLines.add(Number(line));
  }
  // Preserve resolved line evidence from closed sessions to prevent confirmed rows from
  // reappearing when switching filters before server refresh.
  // Only use evidence if the identity matches the current preview.
  if (locallyResolved.identity && previewIdentity && locallyResolved.identity === previewIdentity) {
    for (const line of locallyResolved.lines) resolvedLines.add(line);
  }
  const actionableRows = acceptedRows.filter(row => !resolvedLines.has(row.line));
  const comparisonComplete = preview?.reconciliation?.complete === true;
  // One lookup per accepted row for this render, instead of scanning the projection for every row.
  const reconciliationByLine = new Map<number, BancamigaReconciliationRow>();
  if (comparisonComplete && preview?.reconciliation) {
    for (const entry of preview.reconciliation.rows) reconciliationByLine.set(entry.line, entry);
  }
  // T2: filters scope the visible rows before pagination. The filter never posts a hidden row,
  // never auto-advances into hidden rows, and never surfaces a P2P row through the individual queue.
  const filteredRows = applyPendingFilter(actionableRows, reconciliationByLine, pendingFilter);
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const currentPage = clampPendingPage(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageRows = filteredRows.slice(pageStart, pageStart + PAGE_SIZE);
  // The individual queue is exclusively unresolved rows without existing matches from the
  // current filter. A matched row (P2P or otherwise) keeps its explicit link decision here and
  // is never registered as new. The filter semantics determine visibility: Gastos excludes
  // unmatched credits from the visible list, but the individual queue itself accepts any
  // unmatched row (credit or debit) from the visible set.
  const individualRows = comparisonComplete
    ? filteredRows.filter(row => (reconciliationByLine.get(row.line)?.candidates.length ?? 0) === 0)
    : [];
  const matchedPendingRows = filteredRows.length - individualRows.length;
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
  // account, session or screen scope changes. Only rows without matches are queued, so the form
  // never has to stop at an existing movement: those stay linkable in this preview.
  const handleStartIndividual = useCallback(() => {
    if (!confirmationAvailable || !scope || !previewDigest || !picked || !individualRows.length) return;
    const existing = individualToken ? getBancamigaIndividualSession(individualToken) : null;
    // S1–S3: never reuse a session whose token/statement/account don't match this preview.
    const existingMatches = !!existing && sessionMatchesPreview;
    let nextToken = existingMatches ? existing.token : null;
    if (!nextToken) {
      const candidates: Record<string, BancamigaReconciliationRow['candidates']> = {};
      for (const row of individualRows) {
        candidates[String(row.line)] = reconciliationByLine.get(row.line)?.candidates ?? [];
      }
      try {
        nextToken = createBancamigaIndividualSession({
          scope,
          statementSha256: previewDigest,
          pick: picked,
          rows: individualRows,
          candidates,
          currency,
          accountName: preview?.account.name || flow?.accountName || '',
        });
      } catch (err) {
        setNotice(err instanceof Error ? err.message : 'No se pudo iniciar el registro individual.');
        return;
      }
      setIndividualToken(nextToken);
      setNotice('');
    }
    router.push({ pathname: '/transaction/new', params: { bancamigaIndividual: nextToken } } as any);
  }, [confirmationAvailable, scope, previewDigest, picked, individualRows, individualToken,
    sessionMatchesPreview, reconciliationByLine, currency, preview, flow, router]);

  const changePendingFilter = useCallback((filter: BancamigaPendingFilter) => {
    if (filter === pendingFilter) return;
    setPendingFilter(filter);
    setPage(1);
    setExpandedLines(new Set());
    // T2: the individual queue is scoped to the current filter. When the filter changes, the
    // existing session is closed and a new one will be created with the new filter's eligible rows.
    // Preserve resolved line evidence before closing to prevent confirmed rows from reappearing.
    // S1–S3: evidence is keyed to the current preview identity so it never leaks across CSV flows.
    if (individualToken) {
      const session = getBancamigaIndividualSession(individualToken);
      if (session) {
        const resolved = new Set<number>();
        for (const line of Object.keys(session.resolved)) resolved.add(Number(line));
        setLocallyResolved(prev => {
          const next = new Set(prev.lines);
          for (const line of resolved) next.add(line);
          return { identity: previewIdentity ?? prev.identity, lines: next };
        });
      }
      closeBancamigaIndividualSession(individualToken);
      setIndividualToken(null);
    }
  }, [individualToken, pendingFilter, previewIdentity]);

  const handleConfirm = useCallback(async () => {
    if (confirmInFlight.current || !confirmationAvailable || !scope || !previewDigest || !picked) return;
    // T2: the confirmation only sends decisions for the currently visible filtered rows.
    // Hidden rows (under a different filter) are never posted, even if the user chose actions for them.
    let decisions: BancamigaDecision[];
    try {
      decisions = buildBancamigaDecisions(filteredRows, selections);
    } catch (err) {
      setConfirmationError(err instanceof Error ? err.message : 'Revisa las decisiones antes de confirmar.');
      return;
    }
    if (decisions.length > BANCAMIGA_CONFIRM_MAX_DECISIONS) {
      setConfirmationError(`No se pueden confirmar más de ${BANCAMIGA_CONFIRM_MAX_DECISIONS} filas por lote.`);
      return;
    }
    for (const decision of decisions) {
      const row = filteredRows.find(item => item.line === decision.line);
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
        scope,
        picked,
        { statementSha256: previewDigest, decisions },
        { signal: controller.signal },
      );
      if (confirmationEpoch.current !== epoch) return;
      // The read that this screen belongs to may already be replaced: a stale success is discarded.
      if (getBancamigaPreviewFlow(token) === null) return;
      confirmedSignature.current = signature;
      setConfirmation(result);
      // T3/S3: update locally resolved with terminal statuses from the response.
      // Only 'created' and 'linked' are terminal; 'pending' remains actionable.
      const terminalLines = new Set<number>();
      for (const row of result.results) {
        if (row.status === 'created' || row.status === 'linked') {
          terminalLines.add(row.line);
        }
      }
      if (terminalLines.size > 0) {
        setLocallyResolved(prev => {
          // T3/S3 parent review: reuse prev.lines only when the same non-null previewIdentity matches;
          // otherwise start from a fresh set so stale identity state is not carried forward.
          const reusePrev = previewIdentity != null && previewIdentity === prev.identity;
          const next = reusePrev ? new Set<number>(prev.lines as Iterable<number>) : new Set<number>();
          for (const line of terminalLines) next.add(line);
          return { identity: previewIdentity ?? prev.identity, lines: next };
        });
      }
      setNotice('Confirmación registrada.');
      refreshAccountBalances();
      // T3/S3 parent review: derive remaining actionable rows from the render-time actionableRows
      // minus the terminal lines just confirmed. This avoids recomputing merged resolved state
      // from preview/session/local sources and is equivalent because actionableRows already
      // excludes every resolved line at render time, and the confirmation only adds terminalLines.
      const remainingActionableRows = actionableRows.filter(row => !terminalLines.has(row.line));
      const hasRemaining = remainingActionableRows.length > 0;
      setHasRemainingAfterConfirm(hasRemaining);

      // T3/S3 parent review: auto-switch filter if current filter becomes empty
      const filteredAfterConfirm = applyPendingFilter(remainingActionableRows, reconciliationByLine, pendingFilter);
      if (filteredAfterConfirm.length === 0 && remainingActionableRows.length > 0 && pendingFilter !== 'todos') {
        setPendingFilter('todos');
        setPage(1);
      }

      // A registered result returns to the owning account exactly once when there are no remaining rows.
      // With remaining rows, the user must explicitly choose to stay or exit.
      if (!hasRemaining && !returnedToAccount.current) {
        returnedToAccount.current = true;
        returnToAccount(scope.accountId);
      }
    } catch (err) {
      if (confirmationEpoch.current !== epoch) return;
      if (err instanceof BancamigaConfirmationError) {
        const errorLines = Array.isArray(err.lines) && err.lines.length > 0
          ? err.lines.map(line => ({ line, message: err.message }))
          : [];
        setConfirmationErrorLines(errorLines);
        setConfirmationError(err.message);
      } else {
        setConfirmationErrorLines([]);
        setConfirmationError('No se pudo confirmar la importación. No se confirmó el resultado.');
      }
    } finally {
      if (confirmationEpoch.current === epoch) {
        setConfirming(false);
        confirmAbort.current = null;
      }
      confirmInFlight.current = false;
    }
  }, [confirmationAvailable, scope, previewDigest, picked, filteredRows, selections, categories,
    comparisonComplete, reconciliationByLine, token, refreshAccountBalances, returnToAccount]);

  const reviewItems: BancamigaConfirmationItem[] = filteredRows.map(row => {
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
    return {
      line: row.line,
      description: row.description,
      action: ACTION_LABELS[selection.action],
      detail,
      delta: bancamigaRowDelta(row, selection, currency) ?? 'No disponible',
    };
  });
  const totalDelta = bancamigaTotalDelta(filteredRows, selections, currency) ?? 'No disponible';

  // Per-line error indicators for rows the server rejected, and pre-review duplicate warnings
  // for rows that share reconciliation candidates with other filtered rows.
  const erroredLineMap = new Map<number, string>();
  for (const errorLine of confirmationErrorLines) erroredLineMap.set(errorLine.line, errorLine.message);
  const preReviewDuplicates = findPreReviewDuplicates(
    preview?.reconciliation?.rows ?? null,
    new Set(filteredRows.map(r => r.line)),
    selections,
  );

  // Navigate to a specific line from the review modal: switch to 'todos', set the correct
  // page, and scroll to the target row without posting or losing prior decisions.
  const flatListRef = useRef<FlatList>(null);
  const [scrollTargetLine, setScrollTargetLine] = useState<number | null>(null);
  const navigateToLine = useCallback((line: number) => {
    setPendingFilter('todos');
    setExpandedLines(new Set());
    const todosRows = applyPendingFilter(actionableRows, reconciliationByLine, 'todos');
    const todosLines = todosRows.map(r => r.line);
    const targetPage = computeLinePage(line, todosLines, PAGE_SIZE);
    if (targetPage !== null) {
      setPage(targetPage);
      setScrollTargetLine(line);
    }
    setReviewing(false);
  }, [actionableRows, reconciliationByLine]);

  // Scroll to the target line after the page changes
  useEffect(() => {
    if (scrollTargetLine === null || !pageRows.some(r => r.line === scrollTargetLine)) return;
    const indexInPage = pageRows.findIndex(r => r.line === scrollTargetLine);
    if (indexInPage >= 0) {
      try {
        flatListRef.current?.scrollToIndex?.({ index: indexInPage, animated: true, viewPosition: 0.5 });
      } catch {}
      setScrollTargetLine(null);
    }
  }, [scrollTargetLine, pageRows]);

  const goBack = useCallback(() => router.back(), [router]);

  if (!live && !confirmation) {
    return <SafeAreaView className="flex-1 bg-gray-950 justify-center items-center px-6">
      <Ionicons name="document-outline" size={32} color="#a5b4fc" />
      <Typography accessibilityRole="header" weight="bold" className="text-white mt-4 mb-2">Vista previa no disponible</Typography>
      <Typography accessibilityRole="alert" className="text-ink-secondary text-center">
        Esta lectura ya no está disponible. Vuelve a seleccionar el archivo y lee la vista previa otra vez.
      </Typography>
      <Button title="Volver" variant="outline" onPress={goBack} className="mt-8" />
    </SafeAreaView>;
  }

  if (!preview || !scope) return null;

  const header = <View>
    <View className="flex-row items-center justify-between mt-6 mb-4">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver" onPress={goBack}
        className="w-10 h-10 rounded-xl bg-white/5 justify-center items-center">
        <Ionicons name="arrow-back" size={20} color="white" />
      </TouchableOpacity>
      <Typography variant="h3" weight="bold" className="text-white">Vista previa Bancamiga</Typography>
      <View className="w-10 h-10" />
    </View>

    <Typography accessibilityRole="header" weight="semibold" className="text-white mb-4">
      {`Archivo seleccionado: ${preview.file.name} (${formatFileSize(preview.file.size)})`}
    </Typography>

    {!!notice && <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mb-4">{notice}</Typography>}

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

    <Typography accessibilityRole="header" weight="semibold" className="text-white mb-3">Filas aceptadas</Typography>
    {preview.reconciliation?.complete !== true && <GlassCard intensity="low" className="p-4 mb-4">
      <Typography variant="caption" weight="semibold" className="text-white">Comparación no disponible</Typography>
      <Typography variant="caption" className="text-ink-secondary mt-1">
        El servidor no informó una comparación completa de esta lectura. No se puede saber si hay coincidencias.
      </Typography>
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
    {!acceptedRows.length && <Typography className="text-ink-secondary mb-3">No se encontraron filas aceptadas en el archivo.</Typography>}
    {!!acceptedRows.length && !actionableRows.length && <Typography className="text-ink-secondary mb-3">No hay filas aceptadas pendientes en el archivo.</Typography>}
    {!!actionableRows.length && confirmationAvailable && comparisonComplete && <View className="mb-4">
      <View
        accessibilityRole="none"
        accessibilityLabel="Filtrar filas pendientes"
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 12 }}
      >
        {BANCAMIGA_PENDING_FILTERS.map(filter => {
          const active = pendingFilter === filter;
          const count = applyPendingFilter(actionableRows, reconciliationByLine, filter).length;
          return <TouchableOpacity
            key={filter}
            accessibilityRole="button"
            accessibilityLabel={`Filtro ${BANCAMIGA_PENDING_FILTER_LABELS[filter]}`}
            accessibilityState={{ selected: active }}
            onPress={() => changePendingFilter(filter)}
            style={{
              height: 44,
              paddingHorizontal: 16,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: active ? '#465fff' : 'rgba(255,255,255,0.1)',
              backgroundColor: active ? '#465fff' : 'transparent',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Typography
              weight="semibold"
              style={{ fontSize: 13, color: active ? '#ffffff' : '#94a3b8' }}
            >
              {CHIP_SHORT_LABELS[filter]}
            </Typography>
            <View style={{
              paddingHorizontal: 6,
              paddingVertical: 1,
              borderRadius: 8,
              backgroundColor: active ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.08)',
            }}>
              <Typography
                weight="bold"
                style={{ fontSize: 11, color: active ? '#ffffff' : '#64748b' }}
              >
                {String(count)}
              </Typography>
            </View>
          </TouchableOpacity>;
        })}
      </View>
      <Typography
        variant="caption"
        className="text-ink-tertiary"
        accessibilityLiveRegion="polite"
      >
        {pendingFilter === 'todos'
          ? `${actionableRows.length === 1 ? '1 fila pendiente' : `${actionableRows.length} filas pendientes`}`
          : `${filteredRows.length} de ${actionableRows.length} ${PENDING_FILTER_HELPER_SUFFIX[pendingFilter]}`}
      </Typography>
      <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.04)', marginTop: 8 }} />
    </View>}
  </View>;

  const footer = filteredRows.length ? <View className="mt-2 mb-6">
    <Typography variant="caption" className="text-ink-secondary mb-3" accessibilityLiveRegion="polite">
      {`Mostrando ${pageStart + 1}–${pageStart + pageRows.length} de ${filteredRows.length} filas aceptadas`}
    </Typography>
    <HistoryPagination
      page={currentPage}
      totalPages={totalPages}
      previous={currentPage > 1}
      next={currentPage < totalPages}
      busy={false}
      onPrevious={() => { setPage(Math.max(1, currentPage - 1)); setExpandedLines(new Set()); }}
      onNext={() => { setPage(Math.min(totalPages, currentPage + 1)); setExpandedLines(new Set()); }}
    />
    {confirmationAvailable && comparisonComplete && <View className="mt-4">
      {individualRows.length > 0 && <View>
        <Button title={individualSession ? 'Continuar registro individual' : 'Registrar uno a uno'}
          accessibilityRole="button" accessibilityLabel={individualSession ? 'Continuar el registro individual de las filas' : 'Registrar las filas una a una en el formulario normal'}
          variant="outline" onPress={handleStartIndividual} disabled={confirming} />
        <Typography variant="caption" className="text-ink-tertiary mt-2">
          {'Abre el formulario normal con la fecha, cuenta, concepto, dirección y monto del CSV ya cargados. '}
          {matchedPendingRows > 0
            ? 'Las filas con coincidencias no entran al registro individual: se vinculan desde esta vista previa.'
            : 'Solo entran las filas sin coincidencias.'}
        </Typography>
      </View>}
    </View>}
    {confirmationAvailable && !comparisonComplete && <Typography variant="caption" className="text-amber-300 mt-4">
      El registro uno a uno no está disponible sin una comparación completa de coincidencias.
    </Typography>}
    {confirmationAvailable && <GlassCard intensity="low" className="p-4 mt-4 border border-white/10">
      <Button title="Revisar confirmación" accessibilityRole="button"
        accessibilityLabel="Revisar la confirmación antes de guardar"
        onPress={() => { setReviewing(true); setConfirmationError(''); }}
        disabled={confirming} />
      <Typography variant="caption" className="text-ink-tertiary mt-2">
        La revisión se abre en una vista aparte. Nada se envía hasta pulsar Confirmar.
      </Typography>
    </GlassCard>}
  </View> : null;

  const handleContinueReviewing = useCallback(() => {
    setReviewing(false);
    setHasRemainingAfterConfirm(false);
    setConfirmation(null);
    setConfirmationError('');
    setConfirmationErrorLines([]);
  }, []);

  const handleExit = useCallback(() => {
    setReviewing(false);
    setHasRemainingAfterConfirm(false);
    if (!returnedToAccount.current && scope) {
      returnedToAccount.current = true;
      returnToAccount(scope.accountId);
    }
  }, [scope, returnToAccount]);

  return <SafeAreaView className="flex-1 bg-gray-950">
    <FlatList
      ref={flatListRef}
      className="flex-1 px-6"
      data={pageRows}
      keyExtractor={item => `${item.line}`}
      renderItem={({ item }) => {
        const duplicateLines = preReviewDuplicates.get(item.line);
        return <View>
          <AcceptedRow row={item} currency={currency}
            showComparison={comparisonComplete} reconciliation={reconciliationByLine.get(item.line)}
            expandedCandidates={expandedLines.has(item.line)} onToggleCandidates={() => toggleCandidates(item.line)}
            isErrored={erroredLineMap.has(item.line)} errorMessage={erroredLineMap.get(item.line)}
            decision={confirmationAvailable ? {
              selection: selectionFor(selections, item.line),
              categories,
              candidates: reconciliationByLine.get(item.line)?.candidates ?? [],
              disabled: confirming || !!confirmation,
              categoryQuery: categoryPickers[String(item.line)]?.query ?? '',
              categoryPage: categoryPickers[String(item.line)]?.page ?? 1,
              onCategoryQueryChange: query => updateCategoryQuery(item.line, query),
              onCategoryPageChange: pageNumber => updateCategoryPage(item.line, pageNumber),
              onChange: selection => updateSelection(item.line, selection),
              onOpenMovement: openMovement,
            } : undefined} />
          {duplicateLines && duplicateLines.length > 0 && <Typography variant="caption"
            className="text-amber-300 mb-3 ml-4"
            accessibilityLiveRegion="polite"
            accessibilityLabel={`Línea ${item.line} comparte candidatos con las líneas ${duplicateLines.join(', ')}`}>
            {`Comparte candidatos con la${duplicateLines.length > 1 ? 's' : ''} línea${duplicateLines.length > 1 ? 's' : ''} ${duplicateLines.join(', ')}`}
          </Typography>}
        </View>;
      }}
      ListHeaderComponent={header}
      ListFooterComponent={footer ?? undefined}
      initialNumToRender={PAGE_SIZE}
      maxToRenderPerBatch={PAGE_SIZE}
      windowSize={5}
      showsVerticalScrollIndicator={false}
      accessibilityLabel="Filas aceptadas de la vista previa Bancamiga"
    />
    {confirmationAvailable && <BancamigaConfirmationReview
      visible={reviewing}
      items={reviewItems}
      totalDelta={totalDelta}
      busy={confirming}
      done={!!confirmation}
      error={confirmationError}
      errorLines={confirmationErrorLines}
      confirmation={confirmation?.results ?? null}
      hasRemainingActionableRows={hasRemainingAfterConfirm && !!confirmation}
      onClose={() => {
        if (!confirming) {
          // T3/S3 parent review: if confirmation is set, closing the modal should behave like
          // "Seguir revisando" - clear the confirmation state so user can continue reviewing
          if (confirmation && hasRemainingAfterConfirm) {
            handleContinueReviewing();
          } else {
            setReviewing(false);
          }
        }
      }}
      onConfirm={() => { void handleConfirm(); }}
      onNavigateToLine={navigateToLine}
      onContinueReviewing={handleContinueReviewing}
      onExit={handleExit}
    />}
  </SafeAreaView>;
}
