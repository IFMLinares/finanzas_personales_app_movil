import React, { useEffect, useRef, useState } from 'react';
import { View, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, RefreshControl } from 'react-native';
import { formatCurrency, formatCurrencyWithSymbol } from '@/utils/formatters';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { transactionService } from '@/services/transactionService';
import { BackgroundAura } from '@/components/ui/BackgroundAura';
import { DateFilterBottomSheet } from '@/components/ui/DateFilterBottomSheet';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { SelectModal } from '@/components/ui/SelectModal';
import { DateRange, HISTORY_PERIODS, HistoryPeriodId, historyPeriodLabel, historyPeriodRange } from '@/utils/historyPeriods';
import { visibleBinanceTransactionNotes } from '@/utils/binanceTransactionNotes';

const transactionDateFormatter = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'long',
});

// The server always answers with pages of 20.
const PAGE_SIZE = 20;
const TYPE_FILTERS = [
  { value: undefined, label: 'Todos' },
  { value: 'EX', label: 'Gastos' },
  { value: 'IN', label: 'Ingresos' },
  { value: 'TR', label: 'Transf.', accessibilityLabel: 'Transferencias' },
] as const;

export default function HistoryScreen() {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [type, setType] = useState<'IN' | 'EX' | 'TR' | undefined>(undefined);
  const [period, setPeriod] = useState<HistoryPeriodId>('last30');
  const [customRange, setCustomRange] = useState<DateRange>(() => historyPeriodRange('last30', new Date()));
  const [showPeriodModal, setShowPeriodModal] = useState(false);
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(1);
  const [pendingSection, setPendingSection] = useState<React.ComponentType | null>(null);
  const router = useRouter();
  const listRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Worked out on every render so a screen left open overnight does not keep yesterday's range.
  const range = period === 'custom' ? customRange : historyPeriodRange(period, new Date());
  const periodLabel = historyPeriodLabel(period, range);

  // Loaded on demand so opening Historial in unrelated flows never pulls the Binance module graph.
  // Historial only renders a neutral pending count and a navigation action; the flows live on
  // the dedicated /binance/pending screen.
  useEffect(() => {
    let cancelled = false;
    import('@/components/binance/BinanceHistoryPendingSummary')
      .then(module => {
        if (!cancelled) setPendingSection(() => module.BinanceHistoryPendingSummary);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (search === debouncedSearch) return;
    const timeout = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timeout);
  }, [search, debouncedSearch]);

  const onSearchChange = (text: string) => {
    setSearch(text);
    if (text === '') {
      setDebouncedSearch('');
      setPage(1);
    }
  };

  const getAuraColor = () => {
    switch (type) {
      case 'IN': return '#10b981';
      case 'EX': return '#f43f5e';
      case 'TR': return '#3b82f6';
      default: return '#465fff';
    }
  };

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', { search: debouncedSearch, type, startDate: range.start, endDate: range.end, page }],
    queryFn: () => transactionService.getTransactions({
      search: debouncedSearch,
      type,
      date_from: range.start,
      date_to: range.end,
      page,
      page_size: PAGE_SIZE
    }),
  });

  const transactions = data?.results || [];
  const totalCount = data?.count || 0;
  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  const goToPage = (next: number) => {
    setPage(next);
    listRef.current?.scrollTo?.({ y: 0, animated: false });
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  };

  const getTransactionIcon = (type: string) => {
    switch (type) {
      case 'IN': return { name: 'arrow-down-circle', color: '#10b981' };
      case 'EX': return { name: 'arrow-up-circle', color: '#f43f5e' };
      case 'TR': return { name: 'swap-horizontal-outline', color: '#465fff' };
      default: return { name: 'help-circle-outline', color: '#64748b' };
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-gray-950" edges={['top']}>
      <BackgroundAura
        color={getAuraColor()}
        size={400}
        opacity={0.12}
        top={-100}
        right={-100}
      />

      <View className="px-6 pt-4 pb-2">
        <Typography variant="h2" weight="bold" className="text-white mb-4">Historial</Typography>

        <View className="flex-row gap-2 mb-2">
          <View className="flex-1 flex-row items-center bg-white/5 border border-white/10 pl-4 rounded-2xl" style={{ height: 50 }}>
            <TextInput
              accessibilityLabel="Buscar por nota o categoría"
              placeholder="Buscar por nota o categoría..."
              placeholderTextColor="#94a3b8"
              className="flex-1 text-white"
              value={search}
              onChangeText={onSearchChange}
              style={{ fontFamily: 'Outfit_400Regular', fontSize: 16 }}
            />
            {search.length > 0 && (
              <TouchableOpacity accessibilityLabel="Borrar búsqueda" onPress={() => onSearchChange('')} className="w-11 h-11 items-center justify-center">
                <Ionicons name="close-circle" size={18} color="#94a3b8" />
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Período: ${periodLabel}`}
            onPress={() => setShowPeriodModal(true)}
            className="items-center justify-center bg-white/5 border border-white/10 rounded-2xl"
            style={{ width: 50, height: 50 }}
          >
            <Ionicons name="calendar-outline" size={22} color="white" />
          </TouchableOpacity>
        </View>

        <SegmentedControl
          label="Tipo de movimiento"
          segments={TYPE_FILTERS}
          value={type}
          onChange={next => { setType(next); setPage(1); }}
        />

        <View className="flex-row justify-between mt-2">
          <Typography className="text-ink-secondary" style={{ fontSize: 14, lineHeight: 19 }}>{periodLabel}</Typography>
          {!!data && (
            <Typography className="text-ink-secondary" style={{ fontSize: 14, lineHeight: 19 }}>
              {`${totalCount} ${totalCount === 1 ? 'movimiento' : 'movimientos'}`}
            </Typography>
          )}
        </View>
      </View>

      <ScrollView
        ref={listRef}
        className="flex-1 px-6"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#465fff" />
        }
      >
        {pendingSection && React.createElement(pendingSection, { key: 'binance-pending-summary' })}
        {isLoading ? (
          <ActivityIndicator size="large" color="#465fff" style={{ marginTop: 40 }} />
        ) : transactions.length > 0 ? (
          <>
            {transactions.map((tx, index) => {
              const iconConfig = getTransactionIcon(tx.type);
              const notePreview = visibleBinanceTransactionNotes(tx.notes);
              return (
                <TouchableOpacity
                  key={tx.id}
                  onPress={() => router.push(`/transaction/${tx.id}` as any)}
                  activeOpacity={0.7}
                >
                  <GlassCard
                    className="mb-3 p-4 flex-row items-center border border-white/5"
                    intensity="low"
                  >
                    <View
                      className="w-12 h-12 rounded-2xl justify-center items-center mr-4"
                      style={{ backgroundColor: `${iconConfig.color}15` }}
                    >
                      <Ionicons name={iconConfig.name as any} size={22} color={iconConfig.color} />
                    </View>

                    <View className="flex-1">
                      <Typography weight="bold" className="text-white">{tx.title || tx.category_detail?.name || 'Varios'}</Typography>
                      <Typography variant="caption" className="text-gray-500" numberOfLines={1}>
                        {notePreview || (tx.type === 'TR' ? `Transferencia ${tx.account_detail?.name}` : tx.account_detail?.name)}
                      </Typography>
                    </View>

                    <View className="items-end">
                      <Typography weight="bold" style={{ color: iconConfig.color }}>
                        {tx.type === 'IN' ? '+' : tx.type === 'EX' ? '-' : ''}
                        {formatCurrencyWithSymbol(tx.amount, tx.account_detail?.currency_detail?.symbol)}
                      </Typography>
                      <Typography variant="caption" className="text-gray-600">
                        {transactionDateFormatter.format(new Date(tx.date))}
                      </Typography>
                    </View>
                  </GlassCard>
                </TouchableOpacity>
              );
            })}
            {totalPages > 1 && (
              <View className="flex-row items-center justify-center mt-2">
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Página anterior"
                  accessibilityState={{ disabled: page === 1 }}
                  disabled={page === 1}
                  onPress={() => goToPage(Math.max(1, page - 1))}
                  className={`w-12 h-12 rounded-2xl bg-white/5 border border-white/10 items-center justify-center ${page === 1 ? 'opacity-30' : ''}`}
                >
                  <Ionicons name="chevron-back" size={20} color="white" />
                </TouchableOpacity>
                <Typography weight="semibold" className="text-white mx-5" style={{ fontSize: 15, lineHeight: 20 }}>
                  {`Página ${page} de ${totalPages}`}
                </Typography>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Página siguiente"
                  accessibilityState={{ disabled: page >= totalPages }}
                  disabled={page >= totalPages}
                  onPress={() => goToPage(Math.min(totalPages, page + 1))}
                  className={`w-12 h-12 rounded-2xl bg-white/5 border border-white/10 items-center justify-center ${page >= totalPages ? 'opacity-30' : ''}`}
                >
                  <Ionicons name="chevron-forward" size={20} color="white" />
                </TouchableOpacity>
              </View>
            )}
          </>
        ) : (
          <View className="items-center justify-center pt-20">
            <Ionicons name="document-text-outline" size={64} color="#1e293b" />
            <Typography className="text-gray-500 mt-4" weight="semibold">No hay movimientos encontrados</Typography>
          </View>
        )}
        <View className="h-20" />
      </ScrollView>

      <SelectModal
        isVisible={showPeriodModal}
        onClose={() => setShowPeriodModal(false)}
        title="Período"
        options={HISTORY_PERIODS}
        selectedValue={period}
        onSelect={option => {
          if (option.id === 'custom') {
            // iOS cannot present a second modal while the first one is still closing.
            setTimeout(() => setShowFilterModal(true), 300);
            return;
          }
          setPeriod(option.id as HistoryPeriodId);
          setPage(1);
        }}
      />

      <DateFilterBottomSheet
        isVisible={showFilterModal}
        onClose={() => setShowFilterModal(false)}
        startDate={range.start}
        endDate={range.end}
        onSelectRange={(start, end) => {
          if (!start) return;
          setCustomRange({ start, end: end || start });
          setPeriod('custom');
          setPage(1);
        }}
      />
    </SafeAreaView>
  );
}
