import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import { binanceConfirmationUserId, getBinanceServerUrl } from '@/services/binanceService';
import { BinanceHistoryPendingRunner, type HistoryPendingView } from '@/services/binanceHistoryPending';
import { useAuth } from '@/contexts/AuthContext';

// Compact Historial entry point. It performs exactly the same automatic bounded preview as the
// dedicated screen, but only surfaces a neutral count and one navigation action: no amounts,
// accounts, statuses or per-event buttons live in the main History tab.
export const BINANCE_PENDING_ROUTE = '/binance/pending';
export const PENDING_COUNT_PREFIX = 'Movimientos de Binance pendientes';
export const PENDING_NAVIGATION_LABEL = 'Ver movimientos de Binance pendientes';
export const PENDING_LOADING_MESSAGE = 'Consultando movimientos de Binance pendientes…';
export const PENDING_EMPTY_MESSAGE = 'No hay movimientos de Binance pendientes.';
export const PENDING_PARTIAL_MESSAGE = 'Algunas cuentas de Binance no se pudieron consultar.';

export function pendingProposalCount(view: HistoryPendingView): number {
  return view.accounts.reduce((total, account) => total + (account.proposals?.entries.length ?? 0), 0);
}

export function pendingCountLabel(count: number): string {
  return `${PENDING_COUNT_PREFIX}: ${count}`;
}

interface Props {
  // Optional explicit scope for tests; Historial resolves the session and backend itself.
  userId?: string | null;
  serverUrl?: string | null;
}

function useMountEffect(callback: () => void | (() => void)) {
  useEffect(() => callback(), [callback]);
}
const useSectionFocus: typeof useFocusEffect = typeof useFocusEffect === 'function' ? useFocusEffect : useMountEffect;

export function BinanceHistoryPendingSummary({ userId: explicitUserId, serverUrl: explicitServerUrl }: Props) {
  const { user, isLoading: authLoading } = useAuth();
  const userId = explicitUserId !== undefined ? explicitUserId
    : (!authLoading && user?.authenticated === true ? binanceConfirmationUserId(user.id) : null);
  const serverUrl = explicitServerUrl !== undefined ? explicitServerUrl : getBinanceServerUrl();
  const scopeKey = JSON.stringify([userId, serverUrl]);
  const runnerRef = useRef<{ key: string; runner: BinanceHistoryPendingRunner } | null>(null);
  if (!runnerRef.current || runnerRef.current.key !== scopeKey) {
    runnerRef.current = {
      key: scopeKey,
      runner: new BinanceHistoryPendingRunner({ userId, serverUrl: () => serverUrl }),
    };
  }
  const runner = runnerRef.current.runner;
  const [view, setView] = useState<HistoryPendingView>(() => runner.snapshot());
  const router = useRouter();

  useEffect(() => {
    setView(runner.snapshot());
    return runner.subscribe(setView);
  }, [runner]);

  useSectionFocus(useCallback(() => {
    runner.focus().catch(() => {});
    return () => runner.stop();
  }, [runner]));

  if (!userId || !serverUrl) return null;

  const loading = view.phase === 'idle' || view.phase === 'discovering' ||
    view.accounts.some(account => account.phase === 'loading');
  const someFailed = view.accounts.some(account => account.phase === 'error');
  const count = pendingProposalCount(view);
  const ready = view.phase === 'ready' && !loading;

  const message = loading ? PENDING_LOADING_MESSAGE
    : view.phase === 'ready' ? (count > 0 ? pendingCountLabel(count) : PENDING_EMPTY_MESSAGE)
      : view.message;

  if (ready) return <TouchableOpacity accessibilityRole="button" accessibilityLabel={PENDING_NAVIGATION_LABEL}
    accessibilityValue={{ text: message }} accessibilityHint={someFailed ? PENDING_PARTIAL_MESSAGE : undefined}
    onPress={() => router.push(BINANCE_PENDING_ROUTE as never)} className="mb-5">
    <GlassCard intensity="low" className={count > 0 ? 'p-4 border-emerald-500/40' : 'p-4'}>
      <View className="flex-row items-center">
        <Ionicons name="sync-outline" size={18} color={count > 0 ? '#34d399' : '#64748b'} />
        <Typography weight="semibold" className={count > 0 ? 'text-emerald-400 ml-3 flex-1' : 'text-white ml-3 flex-1'}>
          {message}
        </Typography>
        <Ionicons name="chevron-forward" size={18} color={count > 0 ? '#34d399' : '#64748b'} />
      </View>
    </GlassCard>
  </TouchableOpacity>;

  return <GlassCard intensity="low" className="p-4 mb-5">
    <View className="flex-row items-center">
      {loading
        ? <ActivityIndicator color="#a5b4fc" />
        : <Ionicons name="sync-outline" size={18} color="#64748b" />}
      <Typography accessibilityRole="header" accessibilityLiveRegion="polite"
        weight="semibold" className="text-white ml-3 flex-1">
        {message}
      </Typography>
    </View>
  </GlassCard>;
}

export default BinanceHistoryPendingSummary;
