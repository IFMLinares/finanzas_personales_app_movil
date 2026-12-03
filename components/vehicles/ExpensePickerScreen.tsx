import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/Button';
import { DateFilterBottomSheet } from '@/components/ui/DateFilterBottomSheet';
import { vehicleFinance } from '@/services/vehicleFinanceService';
import { ExpenseOption, FinanceResources, formatMoneyAmount } from '@/utils/vehicleFinance';
import { vehicleError } from '@/utils/vehicleProfiles';
import { HistoryPage } from '@/services/vehicleHistoryApi';
import { HistoryPagination } from './HistoryPagination';

export function ExpensePickerScreen({ parent, resources, selected, onSelect, onClose }: {
  parent: number; resources: FinanceResources; selected?: number;
  onSelect: (expense: ExpenseOption) => void; onClose: () => void;
}) {
  const api = useMemo(() => vehicleFinance(parent), [parent]);
  const [search, setSearch] = useState('');
  const [dates, setDates] = useState({ date_from: '', date_to: '' });
  const [dateOpen, setDateOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<10 | 20 | 50>(20);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; data: HistoryPage<ExpenseOption> }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const navigating = useRef(false);
  const key = JSON.stringify([search, dates.date_from, dates.date_to, page, pageSize, revision]);
  useEffect(() => {
    const request = new AbortController();
    let active = true;
    api.searchExpenses(resources, { search, ...dates, page, page_size: pageSize }, request.signal)
      .then(data => { if (active) { setResult({ key, data }); setFailure(undefined); } })
      .catch(cause => { if (active) setFailure({ key, message: vehicleError(cause) }); })
      .finally(() => { if (active) navigating.current = false; });
    return () => { active = false; request.abort(); };
  }, [api, resources, search, dates, page, pageSize, revision, key]);
  const current = result?.key === key ? result.data : undefined;
  const error = failure?.key === key ? failure.message : '';
  const busy = !current && !error;
  const totalPages = Math.max(1, Math.ceil((current?.count || 0) / pageSize));
  const navigate = (direction: -1 | 1) => {
    if (busy || navigating.current || (direction === -1 ? page <= 1 : !current?.next || page >= totalPages)) return;
    navigating.current = true;
    setPage(value => value + direction);
  };
  return <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
    <SafeAreaView className="flex-1 bg-gray-950">
      <View className="px-6 pt-4 pb-2 gap-4">
        <View className="flex-row items-center gap-3">
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver al registro" onPress={onClose} className="w-10 h-10 rounded-2xl bg-white/5 items-center justify-center border border-white/10"><Ionicons name="chevron-back" size={22} color="white" /></TouchableOpacity>
          <Typography variant="h2" weight="bold" className="flex-1">Seleccionar gasto</Typography>
        </View>
        <Typography variant="caption">Vincula un gasto ya registrado. No se vuelve a descontar de tu cuenta.</Typography>
        <View className="flex-row items-center bg-white/5 border border-white/10 px-4 h-12 rounded-2xl">
          <Ionicons name="search" size={18} color="#64748b" />
          <TextInput accessibilityLabel="Buscar gastos" placeholder="Buscar por nota o categoría..." placeholderTextColor="#64748b" value={search} onChangeText={value => { setSearch(value); setPage(1); }} className="flex-1 ml-3 text-white" />
          {!!search && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Limpiar búsqueda" onPress={() => { setSearch(''); setPage(1); }}><Ionicons name="close-circle" size={18} color="#64748b" /></TouchableOpacity>}
        </View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Filtrar gastos por fecha" onPress={() => setDateOpen(true)} className="flex-row items-center bg-white/5 border border-white/10 px-4 py-3 rounded-2xl">
          <View className="w-10 h-10 bg-brand-500/10 rounded-xl items-center justify-center mr-3"><Ionicons name="calendar-outline" size={20} color="#465fff" /></View>
          <View className="flex-1"><Typography variant="caption" className="text-gray-500">Rango de fechas</Typography><Typography weight="semibold">{dates.date_from ? `${dates.date_from} — ${dates.date_to}` : 'Todas las fechas'}</Typography></View>
          <Ionicons name="options-outline" size={20} color="#64748b" />
        </TouchableOpacity>
        <HistoryPagination page={page} totalPages={totalPages} previous={page > 1} next={!!current?.next && page < totalPages} busy={busy} onPrevious={() => navigate(-1)} onNext={() => navigate(1)} pageSize={pageSize} onPageSize={size => { setPageSize(size); setPage(1); }} />
      </View>
      <ScrollView className="flex-1 px-6" keyboardShouldPersistTaps="handled">
        {busy && <ActivityIndicator accessibilityLabel="Cargando gastos" color="#465fff" className="mt-8" />}
        {!!error && <View className="gap-3 py-6"><Typography accessibilityRole="alert" className="text-rose-400">{error}</Typography><Button title="Reintentar gastos" onPress={() => setRevision(value => value + 1)} /></View>}
        {!busy && !error && current && <>
          {!current.results.length && <Typography className="text-gray-400 py-8">{current.count ? 'No hay gastos compatibles en esta página. Puedes revisar otra página.' : 'No hay gastos que coincidan con los filtros.'}</Typography>}
          {current.results.map(expense => {
            const account = resources.accounts.find(item => item.id === expense.account);
            const category = resources.categories.find(item => item.id === expense.category);
            return <TouchableOpacity key={expense.id} accessibilityRole="button" accessibilityLabel={`Seleccionar ${expense.title || `gasto #${expense.id}`}`} accessibilityState={{ selected: expense.id === selected }} onPress={() => onSelect(expense)}>
              <GlassCard intensity="low" className="mb-3 p-4 flex-row items-center border border-white/10">
                <View className="w-11 h-11 bg-rose-500/10 rounded-2xl items-center justify-center mr-3"><Ionicons name="arrow-up-circle" size={22} color="#f43f5e" /></View>
                <View className="flex-1 mr-3"><Typography weight="bold">{expense.title || category?.name || `Gasto #${expense.id}`}</Typography><Typography variant="caption" className="text-gray-400">{account?.name} · {expense.date}</Typography></View>
                <Typography weight="bold" className="text-rose-400">{formatMoneyAmount(expense.amount, account?.currency_detail.code || '')}</Typography>
                {expense.id === selected && <Ionicons name="checkmark-circle" size={20} color="#465fff" />}
              </GlassCard>
            </TouchableOpacity>;
          })}
          <Typography variant="caption" className="text-gray-500 mb-8">Solo se pueden elegir gastos compatibles de cuentas USD o Bs y categorías de gasto.</Typography>
        </>}
      </ScrollView>
      <DateFilterBottomSheet isVisible={dateOpen} onClose={() => setDateOpen(false)} startDate={dates.date_from} endDate={dates.date_to} onSelectRange={(date_from, date_to) => { setDates({ date_from, date_to }); setPage(1); setDateOpen(false); }} />
    </SafeAreaView>
  </Modal>;
}
