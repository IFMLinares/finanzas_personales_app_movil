import React, { useState, useEffect } from 'react';
import { View, ScrollView, TouchableOpacity, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Typography } from '@/components/ui/Typography';
import { CustomNumpad } from '@/components/ui/CustomNumpad';
import { CreateCategoryModal } from '@/components/ui/CreateCategoryModal';
import { SelectModal } from '@/components/ui/SelectModal';
import { DatePickerBottomSheet } from '@/components/ui/DatePickerBottomSheet';
import { financeService } from '@/services/financeService';
import { transactionService } from '@/services/transactionService';
import { appendMoneyDigit, deleteMoneyDigit } from '@/utils/moneyInput';
import { ExpenseAccountCards, ExpenseAmountHero, ExpenseCategoryCard, ExpenseConfirmationButton } from '@/components/finance/ExpenseCreationSections';

export default function CreateTransactionScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();

  // Core State
  const [step, setStep] = useState<'amount' | 'details'>('amount');
  const [type, setType] = useState<'EX' | 'IN'>('EX');
  const [amount, setAmount] = useState('0.00');
  const [date, setDate] = useState(new Date());
  const [inputCurrency, setInputCurrency] = useState<'USD' | 'VES'>('USD');
  const [bcvRate, setBcvRate] = useState(36.15); // Default, should load from API

  const [selectedAccountId, setSelectedAccountId] = useState<number | string | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | string | null>(null);
  const [notes, setNotes] = useState('');
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [showCreateCategoryModal, setShowCreateCategoryModal] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);

  // Queries
  const { data: dashboardData } = useQuery({
    queryKey: ['dashboardSummary'],
    queryFn: () => financeService.getDashboardSummary(),
  });

  const { data: accounts = [], isLoading: loadingAccounts } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => financeService.getAccounts(),
  });

  const { data: categories = [], isLoading: loadingCategories } = useQuery({
    queryKey: ['categories'],
    queryFn: () => financeService.getCategories(),
  });

  // Prefill first account and category when they load
  useEffect(() => {
    if (accounts.length > 0 && !selectedAccountId) {
      setSelectedAccountId(accounts[0].id);
    }
  }, [accounts]);

  useEffect(() => {
    // try to find a default category based on type or just pick the first one
    const applicableCategories = categories.filter(c => c.type === type);
    const selectedCategoryIsValid = applicableCategories.some(c => c.id === selectedCategoryId);
    if (applicableCategories.length > 0 && !selectedCategoryIsValid) {
      setSelectedCategoryId(applicableCategories[0].id);
    } else if (applicableCategories.length === 0 && selectedCategoryId) {
      setSelectedCategoryId(null);
    }
  }, [categories, selectedCategoryId, type]);

  useEffect(() => {
    if (dashboardData?.rates?.USD) {
      setBcvRate(dashboardData.rates.USD);
    }
  }, [dashboardData]);

  const mutation = useMutation({
    mutationFn: (data: any) => transactionService.createTransaction(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dashboardSummary'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['recentTransactions'] });
      router.back();
    },
    onError: (error: any) => {
      const errorMsg = error.response?.data?.detail || error.response?.data?.message || 'Error al procesar la transacción.';
      Alert.alert('Error', errorMsg);
    }
  });

  const handleNumpadPress = (key: string) => {
    setAmount(prev => key.split('').reduce((next, digit) => appendMoneyDigit(next, digit), prev));
  };

  const handleNumpadDelete = () => {
    setAmount(prev => deleteMoneyDigit(prev));
  };

  const handleNumpadClear = () => {
    setAmount('0.00');
  };

  const toggleCurrency = () => {
    setInputCurrency(prev => prev === 'USD' ? 'VES' : 'USD');
    setAmount('0.00');
  };

  const numericAmount = parseFloat(amount) || 0;

  const handleNext = () => {
    if (numericAmount <= 0) {
      Alert.alert('Incompleto', 'Ingresa un monto mayor a 0');
      return;
    }
    setStep('details');
  };

  const handleSave = () => {
    if (!selectedAccountId) {
      Alert.alert('Incompleto', 'Selecciona una cuenta origen.');
      return;
    }

    const selectedCategoryIsValid = categories.some(c => c.id === selectedCategoryId && c.type === type);
    if (!selectedCategoryIsValid) {
      Alert.alert('Incompleto', 'Selecciona una categoría válida.');
      return;
    }

    let baseAmountUsd = numericAmount;
    if (inputCurrency === 'VES') {
      baseAmountUsd = numericAmount / bcvRate;
    }

    mutation.mutate({
      account: selectedAccountId,
      category: selectedCategoryId,
      type,
      amount: parseFloat(baseAmountUsd.toFixed(2)),
      date: date.toISOString(),
      notes: notes || null,
    });
  };

  const handleCreateCategory = async (name: string, icon: string) => {
    try {
      const newCategory = await financeService.createCategory({
        name,
        type: type,
        icon
      });
      if (newCategory) {
        queryClient.invalidateQueries({ queryKey: ['categories'] });
        setSelectedCategoryId(newCategory.id);
        setShowCreateCategoryModal(false);
      }
    } catch (error) {
      console.error('Error creating category:', error);
      Alert.alert('Error', 'No se pudo crear la categoría.');
    }
  };

  const isExpense = type === 'EX';
  const isIncome = type === 'IN';
  const colorBase = isExpense ? '#f43f5e' : '#10b981';

  const secondaryAmount = inputCurrency === 'USD' 
    ? (numericAmount * bcvRate).toFixed(2) 
    : (numericAmount / bcvRate).toFixed(2);
  const secondarySymbol = inputCurrency === 'USD' ? 'BS' : '$';
  const formattedDate = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium' }).format(date);

  return (
    <SafeAreaView className="flex-1 bg-gray-950">
      
      {/* Header Tabs */}
      <View className="flex-row items-center justify-between px-6 py-4">
        <TouchableOpacity 
          onPress={() => {
            if (step === 'details') setStep('amount');
            else router.back();
          }} 
          className="w-10 h-10 rounded-full bg-white/5 items-center justify-center border border-white/10"
        >
          <Ionicons name={step === 'details' ? "arrow-back" : "close"} size={20} color="white" />
        </TouchableOpacity>

        {step === 'amount' && (
          <View className="flex-row bg-surface-overlay rounded-2xl p-1 border border-white/5">
            <TouchableOpacity 
              onPress={() => setType('EX')}
              className={`px-6 py-2.5 rounded-xl transition-all ${isExpense ? 'bg-rose-500/20 border border-rose-500/30' : ''}`}
            >
              <Typography variant="label" weight="bold" className={isExpense ? 'text-rose-400' : 'text-ink-tertiary'}>
                Enviar
              </Typography>
            </TouchableOpacity>
            <TouchableOpacity 
              onPress={() => setType('IN')}
              className={`px-6 py-2.5 rounded-xl transition-all ${isIncome ? 'bg-emerald-500/20 border border-emerald-500/30' : ''}`}
            >
              <Typography variant="label" weight="bold" className={isIncome ? 'text-emerald-400' : 'text-ink-tertiary'}>
                Recibir
              </Typography>
            </TouchableOpacity>
          </View>
        )}
        {step === 'details' && (
          <Typography variant="h3" weight="bold" className="text-white">
            Detalles
          </Typography>
        )}

        <View className="w-10 h-10" />
      </View>

      {/* Main Display Sector (Always Visible) */}
      <ExpenseAmountHero
        amount={amount}
        currency={inputCurrency}
        accentColor={colorBase}
        compact={step === 'details'}
        showCurrencySelector={step === 'amount'}
        onCurrencyChange={toggleCurrency}
        secondaryAmount={secondaryAmount}
        secondarySymbol={secondarySymbol}
        rateContext={step === 'amount' ? `Tasa BCV: ${bcvRate.toFixed(2)} VES/USD` : undefined}
      />

      {/* Dynamic Bottom Area */}
      {step === 'amount' ? (
        <View className="pb-8 pt-4 px-2 bg-gray-950">
          <CustomNumpad 
            onPress={handleNumpadPress} 
            onDelete={handleNumpadDelete}
            onClear={handleNumpadClear}
            onConfirm={handleNext}
            confirmColor={colorBase}
          />
        </View>
      ) : (
        <View className="flex-1 bg-surface-overlay rounded-t-[40px] px-6 pt-8 border-t border-white/5 shadow-2xl">
           <ScrollView showsVerticalScrollIndicator={false} className="flex-1">
             
             {/* Cuentas */}
              <ExpenseAccountCards
                title="¿De dónde sale?"
                accounts={accounts.map(acc => ({
                  id: acc.id,
                  name: acc.name,
                  detail: `${acc.currency_detail?.symbol} ${typeof acc.balance === 'number' ? acc.balance.toFixed(2) : parseFloat(acc.balance).toFixed(2)}`,
                }))}
                selectedId={selectedAccountId}
                onSelect={setSelectedAccountId}
                loading={loadingAccounts}
                accentColor={colorBase}
              />

              {/* Categorías */}
              <View className="mb-8">
                <ExpenseCategoryCard
                  title="¿En qué se usó?"
                  name={categories.find(c => c.id === selectedCategoryId)?.name}
                  subtitle={isExpense ? 'Gasto' : 'Ingreso'}
                  icon={categories.find(c => c.id === selectedCategoryId)?.icon}
                  accentColor={colorBase}
                  loading={loadingCategories}
                  onPress={() => setShowCategoryModal(true)}
                />

                {!loadingCategories && <TouchableOpacity
                  onPress={() => setShowCreateCategoryModal(true)}
                  className="mt-3 flex-row items-center self-end px-4 py-2 bg-white/5 rounded-full border border-dashed border-white/20"
                >
                  <Ionicons name="add" size={14} color="#64748b" className="mr-1" />
                  <Typography variant="caption" className="text-ink-tertiary">Nueva</Typography>
                </TouchableOpacity>}
              </View>

              <Typography variant="h3" weight="bold" className="mb-4 text-white">Fecha</Typography>
              <TouchableOpacity
                onPress={() => setShowDatePicker(true)}
                className="mb-8 flex-row items-center justify-between bg-white/5 border border-white/10 p-5 rounded-2xl"
              >
                <View className="flex-row items-center">
                  <View className="w-10 h-10 rounded-xl bg-white/5 justify-center items-center mr-4">
                    <Ionicons name="calendar-outline" size={20} color={colorBase} />
                  </View>
                  <Typography weight="bold" className="text-white">{formattedDate}</Typography>
                </View>
                <Ionicons name="chevron-forward" size={18} color="#475569" />
              </TouchableOpacity>

            </ScrollView>

           <View className="pb-8 pt-4">
             <ExpenseConfirmationButton title="Confirmar Transacción" accentColor={colorBase} onPress={handleSave} loading={mutation.isPending} />
          </View>
        </View>
      )}

      <SelectModal 
        isVisible={showCategoryModal} 
        onClose={() => setShowCategoryModal(false)} 
        title="Selecciona Categoría" 
        options={financeService.getHierarchicalCategories(categories, type)} 
        selectedValue={selectedCategoryId || undefined} 
        onSelect={(opt) => setSelectedCategoryId(opt.id)}
        footerLabel="Gestionar Categorías"
        onFooterPress={() => {
          setShowCategoryModal(false);
          router.push('/category' as any);
        }}
      />

      <CreateCategoryModal
        isVisible={showCreateCategoryModal}
        onClose={() => setShowCreateCategoryModal(false)}
        onSubmit={handleCreateCategory}
        type={type}
      />

      <DatePickerBottomSheet
        isVisible={showDatePicker}
        onClose={() => setShowDatePicker(false)}
        value={date}
        onSelectDate={setDate}
      />
    </SafeAreaView>
  );
}
