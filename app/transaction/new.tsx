import React, { useState, useEffect, useRef } from 'react';
import { View, ScrollView, TouchableOpacity, Alert, TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Typography } from '@/components/ui/Typography';
import { Button } from '@/components/ui/Button';
import { SelectModal } from '@/components/ui/SelectModal';
import { CustomNumpad } from '@/components/ui/CustomNumpad';
import { DatePickerBottomSheet } from '@/components/ui/DatePickerBottomSheet';
import { CreateCategoryModal } from '@/components/ui/CreateCategoryModal';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { financeService, DashboardResponse } from '@/services/financeService';
import { transactionService } from '@/services/transactionService';
import { useToast } from '@/contexts/ToastContext';
import { formatCurrency, getCurrencySymbol } from '@/utils/formatters';
import { appendMoneyDigit, deleteMoneyDigit, normalizeMoneyDisplay } from '@/utils/moneyInput';
import { useAuth } from '@/contexts/AuthContext';
import { parseVehicleId } from '@/utils/vehicleProfiles';
import { formatBancamigaMoney } from '@/utils/bancamigaDisplayMoney';
import { completeVehicleExpenseReturn, discardVehicleExpenseReturn, getVehicleExpenseReturnScope } from '@/utils/vehicleExpenseReturn';
import { joinBinanceTransactionNotes, splitBinanceTransactionNotes } from '@/utils/binanceTransactionNotes';
import { BancamigaConfirmationError, confirmBancamigaStatement } from '@/services/bancamigaConfirmationService';
import {
  BANCAMIGA_CONFIRM_MAX_NOTES,
  buildBancamigaIndividualDecision,
  categoryTypeForRow,
  countBancamigaNotes,
  limitBancamigaNotes,
} from '@/utils/bancamigaConfirmation';
import {
  closeBancamigaIndividualSession,
  getBancamigaIndividualSession,
  markBancamigaIndividualRowResolved,
  nextBancamigaIndividualStep,
} from '@/utils/bancamigaIndividualSession';

export default function NewTransactionScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { type: initialType, id, vehicleExpenseReturn, bancamigaIndividual } = useLocalSearchParams();
  const returnToken = typeof vehicleExpenseReturn === 'string' ? vehicleExpenseReturn : null;
  const individualToken = typeof bancamigaIndividual === 'string' ? bancamigaIndividual : null;
  const { user } = useAuth();
  const userId = parseVehicleId(user?.id);
  const vehicleReturnScope = returnToken ? getVehicleExpenseReturnScope(returnToken) : null;
  const invalidReturnRoute = !!returnToken && !!id;
  const contextualExpense = !!returnToken && !id && !!vehicleReturnScope && vehicleReturnScope.user === userId;
  const isEditing = !!id && !returnToken;

  const [type, setType] = useState<'IN' | 'EX' | 'TR'>(contextualExpense ? 'EX' : (initialType as any) || 'EX');
  const [amount, setAmount] = useState('0.00');
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(new Date());

  const { showToast } = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const contextualSaveStarted = useRef(false);

  const [selectedAccount, setSelectedAccount] = useState<any>(null);
  const [selectedDestinationAccount, setSelectedDestinationAccount] = useState<any>(null);
  const [selectedCategory, setSelectedCategory] = useState<any>(null);
  
  const [rateSource, setRateSource] = useState<'BCV' | 'PARALLEL' | 'MANUAL'>('BCV');
  const [exchangeRate, setExchangeRate] = useState('1');

  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showDestinationAccountModal, setShowDestinationAccountModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showCreateCategoryModal, setShowCreateCategoryModal] = useState(false);

  // Import mode uses the normal form, but its scope lives only in memory behind an opaque token.
  const individualSession = individualToken ? getBancamigaIndividualSession(individualToken) : null;
  const individualStart = individualSession ? nextBancamigaIndividualStep(individualSession, null) : null;
  const [individualLine, setIndividualLine] = useState<number | null>(() => individualStart?.line ?? null);
  const [individualFinished, setIndividualFinished] = useState(() => !!individualSession && individualStart === null);
  const [individualSaving, setIndividualSaving] = useState(false);
  const [individualError, setIndividualError] = useState('');
  const [individualNotice, setIndividualNotice] = useState('');
  const individualInFlight = useRef(false);
  const individualEpoch = useRef(0);
  const individualMounted = useRef(true);
  const individualAbort = useRef<AbortController | null>(null);

  // Queries
  const { data: summary } = useQuery({
    queryKey: ['dashboardSummary'],
    queryFn: () => financeService.getDashboardSummary(),
  });

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => financeService.getAccounts(),
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: () => financeService.getCategories(),
  });

  // Query para cargar la transacción si estamos editando
  const { data: editingTx, isLoading: loadingTx } = useQuery({
    queryKey: ['transaction', id],
    queryFn: () => transactionService.getTransactionById(id as string),
    enabled: isEditing,
  });

  const mutation = useMutation({
    mutationFn: (data: any) => {
      if (returnToken) {
        const scope = getVehicleExpenseReturnScope(returnToken);
        if (invalidReturnRoute || !contextualExpense || !scope || scope.user !== userId || scope.vehicle !== vehicleReturnScope?.vehicle || type !== 'EX') {
          throw new Error('El retorno al registro del vehículo ya no está disponible.');
        }
      }
      return isEditing
        ? transactionService.updateTransaction(id as string, data)
        : transactionService.createTransaction(data);
    },
    onSuccess: (createdTransaction: any) => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['recentTransactions'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummary'] });
      if (returnToken && contextualExpense && vehicleReturnScope) {
        const published = completeVehicleExpenseReturn(returnToken, userId!, vehicleReturnScope.vehicle, createdTransaction);
        if (!published) {
          showToast({ message: 'El gasto se guardó, pero no se pudo devolver al registro del vehículo. Vuelve y selecciónalo desde Finanzas.', type: 'error' });
          return;
        }
      }
      showToast({ message: isEditing ? 'Movimiento actualizado' : 'Movimiento guardado exitosamente', type: 'success' });
      router.back();
    },
    onError: (error: any) => {
      if (contextualExpense) contextualSaveStarted.current = false;
      console.error('Error creating transaction:', error.response?.data);
      const data = error.response?.data;
      let errorMsg = 'No se pudo registrar el movimiento.';

      if (data) {
        if (typeof data === 'string') {
          errorMsg = data;
        } else if (data.detail) {
          errorMsg = data.detail;
        } else {
          setErrors(data);
          errorMsg = 'Revisa los campos en rojo para continuar.';
        }
      }

      showToast({ message: errorMsg, type: 'error' });
    }
  });

  useEffect(() => {
    individualMounted.current = true;
    return () => {
      individualMounted.current = false;
      individualEpoch.current += 1;
      individualAbort.current?.abort();
      individualAbort.current = null;
    };
  }, []);

  useEffect(() => {
    if (!individualToken || !individualSession) return;
    if (!user || user.id === undefined || String(user.id) !== individualSession.scope.userId) {
      individualEpoch.current += 1;
      individualAbort.current?.abort();
      individualAbort.current = null;
      individualInFlight.current = false;
      closeBancamigaIndividualSession(individualToken);
    }
  }, [individualToken, user]);

  useEffect(() => {
    if (!individualSession || individualLine === null) return;
    const row = individualSession.rows.find(item => item.line === individualLine);
    if (!row) {
      setIndividualFinished(true);
      setIndividualLine(null);
      return;
    }
    setType(categoryTypeForRow(row));
    setAmount(normalizeMoneyDisplay((row.credit !== null ? row.credit : row.debit) ?? '0'));
    setTitle(row.description || 'Movimiento Bancamiga');
    setNotes('');
    setSelectedCategory(null);
    setErrors({});
    setDate(new Date(row.occurred_at));
    setIndividualError('');
    setIndividualNotice('');
  }, [individualToken, individualLine]);

  useEffect(() => {
    if (!individualSession || !Array.isArray(accounts)) return;
    const match = accounts.find(item => String(item.id) === individualSession.scope.accountId);
    if (match) setSelectedAccount(match);
  }, [individualToken, accounts]);

  // Efecto para cargar los datos de la transacción en modo edición
  useEffect(() => {
    if (isEditing && editingTx) {
      setType(editingTx.type);
      setAmount(normalizeMoneyDisplay(editingTx.amount));
      setTitle(editingTx.title || '');
      setNotes(splitBinanceTransactionNotes(editingTx.notes).handwritten);
      setDate(new Date(editingTx.date));
      
      if (editingTx.account_detail) {
        setSelectedAccount(editingTx.account_detail);
      }
      
      if (editingTx.category_detail) {
        setSelectedCategory({
          id: editingTx.category_detail.id,
          label: editingTx.category_detail.name,
          icon: editingTx.category_detail.icon || 'bookmark-outline'
        });
      }

      if (editingTx.type === 'TR') {
        if (editingTx.destination_account_detail) {
          setSelectedDestinationAccount(editingTx.destination_account_detail);
        }
        if (editingTx.exchange_rate) {
          setExchangeRate(editingTx.exchange_rate.toString());
          setRateSource('MANUAL'); // Siempre manual al editar para no romper lo guardado
        }
      }
    }
  }, [isEditing, editingTx]);

  // Efecto para pre-rellenar desde una plantilla (Acciones Rápidas)
  const { amount: pAmount, category: pCategory, account: pAccount, title: pTitle, type: pType } = useLocalSearchParams();
  
  useEffect(() => {
    if (!isEditing && (pAmount || pCategory || pAccount || pTitle)) {
      if (pAmount) setAmount(normalizeMoneyDisplay(pAmount.toString()));
      if (pTitle) setTitle(pTitle.toString());
      if (pType && !contextualExpense) setType(pType as any);

      if (pAccount && accounts.length > 0) {
        const acc = accounts.find(a => a.id.toString() === pAccount.toString());
        if (acc) setSelectedAccount(acc);
      }

      if (pCategory && categories.length > 0) {
        const cat = categories.find(c => c.id.toString() === pCategory.toString());
        if (cat) {
          setSelectedCategory({
            id: cat.id,
            label: cat.name,
            icon: cat.icon || 'bookmark-outline'
          });
        }
      }
    }
  }, [pAmount, pCategory, pAccount, pTitle, pType, accounts, categories, isEditing, contextualExpense]);

  // Lógica de tasas automáticas
  useEffect(() => {
    if (type !== 'TR' || !selectedAccount || !selectedDestinationAccount) return;

    const sourceCurrency = selectedAccount.currency_detail?.code;
    const destCurrency = selectedDestinationAccount.currency_detail?.code;

    // Si son la misma moneda, tasa es 1
    if (sourceCurrency === destCurrency) {
      setExchangeRate('1');
      return;
    }

    // Identificar la divisa que no es BS para buscar la tasa
    type RateKey = keyof DashboardResponse['rates'];
    const otherCurrency = (sourceCurrency !== 'VES' ? sourceCurrency : destCurrency) as RateKey;
    
    if (rateSource === 'BCV') {
      const rate = summary?.rates?.[otherCurrency] || 1;
      setExchangeRate(rate.toString());
    } else if (rateSource === 'PARALLEL') {
      const bcv = summary?.rates?.[otherCurrency] || 1;
      const rate = (bcv * 1.12).toFixed(2); // Spread simulado si no hay monitor explícito
      setExchangeRate(rate);
    }
  }, [rateSource, selectedAccount, selectedDestinationAccount, summary, type]);

  const calculateDestinationAmount = () => {
    const val = parseFloat(amount || '0');
    const parsedRate = parseFloat(exchangeRate);
    const rate = Number.isFinite(parsedRate) && parsedRate > 0 ? parsedRate : 1;
    if (!selectedAccount || !selectedDestinationAccount) return val.toFixed(2);

    const sourceCurrency = selectedAccount.currency_detail?.code;
    const destCurrency = selectedDestinationAccount.currency_detail?.code;

    if (sourceCurrency === 'VES' && destCurrency !== 'VES') {
      // Bs -> USD/EUR: Se divide
      return (val / rate).toFixed(2);
    } else {
      // USD -> Bs o Misma Moneda: Se multiplica
      return (val * rate).toFixed(2);
    }
  };

  const handleNumpadPress = (key: string) => {
    setAmount(prev => key.split('').reduce((next, digit) => appendMoneyDigit(next, digit), prev));
  };

  const handleNumpadDelete = () => {
    setAmount(prev => deleteMoneyDigit(prev));
  };

  const handleNumpadClear = () => {
    setAmount('0.00');
  };

  const formattedDate = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium' }).format(date);

  const handleSave = () => {
    if (invalidReturnRoute) {
      showToast({ message: 'Este retorno de vehículo no puede editar una transacción existente. Cierra la pantalla y vuelve al formulario del vehículo.', type: 'error' });
      return;
    }
    if (contextualExpense && contextualSaveStarted.current) return;
    let newErrors: Record<string, string> = {};
    if (!selectedAccount) newErrors.account = 'Debes seleccionar una cuenta';
    if (parseFloat(amount) <= 0) newErrors.amount = 'El monto debe ser mayor a 0';
    if (type === 'TR' && !selectedDestinationAccount) newErrors.destination_account = 'Selecciona la cuenta destino';
    const parsedExchangeRate = parseFloat(exchangeRate);
    if (type === 'TR' && (!Number.isFinite(parsedExchangeRate) || parsedExchangeRate <= 0)) {
      newErrors.exchange_rate = 'La tasa debe ser mayor a 0';
    }
    if (contextualExpense && selectedAccount && !['USD', 'VES'].includes(selectedAccount.currency_detail?.code)) {
      newErrors.account = 'Selecciona una cuenta USD o Bs para vincular el gasto al vehículo';
    }
    if (contextualExpense && (!selectedCategory || !categories.some(category => category.id === selectedCategory.id && category.type === 'EX'))) {
      newErrors.category = 'Selecciona una categoría de gasto válida para vincularlo al vehículo';
    }

    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      showToast({ message: 'Por favor, completa los campos marcados en rojo', type: 'error' });
      return;
    }

    setErrors({});
    if (contextualExpense) contextualSaveStarted.current = true;

    const isTransfer = type === 'TR';

    // Objeto base
    const payload: any = {
      account: selectedAccount.id,
      type,
      amount: parseFloat(amount),
      date: date.toISOString(),
    };

    // Campos opcionales/condicionales (solo se añaden si existen/aplican)
    if (title) payload.title = title;
    const notesPayload = isEditing
      ? joinBinanceTransactionNotes(editingTx?.notes, notes)
      : notes;
    if (notesPayload) payload.notes = notesPayload;
    if (!isTransfer && selectedCategory) payload.category = selectedCategory.id;

    if (isTransfer) {
      payload.destination_account = selectedDestinationAccount?.id;
      payload.exchange_rate = parsedExchangeRate;
      payload.destination_amount = parseFloat(calculateDestinationAmount());
    }

    mutation.mutate(payload);
  };

  const advanceIndividual = (token: string, afterLine: number) => {
    const fresh = getBancamigaIndividualSession(token);
    const next = nextBancamigaIndividualStep(fresh, afterLine);
    if (!next) {
      setIndividualLine(null);
      setIndividualFinished(true);
      return;
    }
    setIndividualLine(next.line);
  };

  const handleIndividualSave = () => {
    if (!individualSession || individualLine === null || individualInFlight.current || individualSaving) return;
    const row = individualSession.rows.find(item => item.line === individualLine);
    if (!row) {
      setIndividualError('La fila ya no está disponible. Vuelve a la vista previa.');
      return;
    }
    if (!selectedCategory || !categories.some(category => String(category.id) === String(selectedCategory.id) && category.type === categoryTypeForRow(row))) {
      setIndividualError(`Elige una categoría de ${categoryTypeForRow(row) === 'IN' ? 'ingreso' : 'gasto'} para esta fila.`);
      setErrors(current => ({ ...current, category: 'Selecciona una categoría válida' }));
      return;
    }
    const notesLength = countBancamigaNotes(notes.trim());
    if (notesLength > BANCAMIGA_CONFIRM_MAX_NOTES) {
      setIndividualError(`Las notas admiten como máximo ${BANCAMIGA_CONFIRM_MAX_NOTES} caracteres.`);
      setErrors(current => ({ ...current, notes: `Máximo ${BANCAMIGA_CONFIRM_MAX_NOTES} caracteres` }));
      return;
    }
    let decision;
    try {
      decision = buildBancamigaIndividualDecision(individualLine, selectedCategory.id, notes);
    } catch (error) {
      setIndividualError(error instanceof Error ? error.message : 'Revisa la categoría y las notas.');
      return;
    }
    const token = individualSession.token;
    const epoch = individualEpoch.current + 1;
    individualEpoch.current = epoch;
    individualInFlight.current = true;
    const controller = new AbortController();
    individualAbort.current = controller;
    setIndividualSaving(true);
    setIndividualError('');
    setIndividualNotice('');
    setErrors({});
    confirmBancamigaStatement(
      individualSession.scope,
      individualSession.pick,
      { statementSha256: individualSession.statementSha256, decisions: [decision] },
      { signal: controller.signal },
    ).then(result => {
      if (!individualMounted.current || individualEpoch.current !== epoch) return;
      const fresh = getBancamigaIndividualSession(token);
      if (!fresh || !fresh.scope || fresh.scope.accountId !== individualSession.scope.accountId) {
        setIndividualError('El registro individual ya no está disponible. Vuelve a la vista previa.');
        return;
      }
      const lineResult = result.results.find(item => item.line === individualLine);
      if (!lineResult || lineResult.action !== 'new' || lineResult.status !== 'created' || !lineResult.transactionId) {
        setIndividualError('El servidor no confirmó la creación de esta fila. Vuelve a la vista previa.');
        return;
      }
      if (!markBancamigaIndividualRowResolved(token, individualLine, 'created', lineResult.transactionId)) {
        setIndividualError('El registro individual ya no está disponible. Vuelve a la vista previa.');
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['recentTransactions'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummary'] });
      showToast({ message: `Línea ${individualLine}: movimiento registrado`, type: 'success' });
      advanceIndividual(token, individualLine);
    }).catch(error => {
      if (!individualMounted.current || individualEpoch.current !== epoch) return;
      setIndividualError(error instanceof BancamigaConfirmationError
        ? error.message
        : 'No se pudo registrar esta fila. Vuelve a intentarlo.');
    }).finally(() => {
      if (!individualMounted.current || individualEpoch.current !== epoch) return;
      individualInFlight.current = false;
      individualAbort.current = null;
      setIndividualSaving(false);
    });
  };

  const handleIndividualSkip = () => {
    if (!individualSession || individualLine === null || individualSaving || individualInFlight.current) return;
    setIndividualNotice(`Línea ${individualLine}: queda pendiente.`);
    advanceIndividual(individualSession.token, individualLine);
  };

  const handleCreateCategory = async (name: string, icon: string) => {
    if (type === 'TR') return;
    try {
      const newCategory = await financeService.createCategory({
        name,
        type: type, // 'IN' or 'EX'
        icon
      });
      
      if (newCategory) {
        // Invalida cache para refrescar la lista
        queryClient.invalidateQueries({ queryKey: ['categories'] });
        
        // Selecciona la nueva categoría automáticamente
        setSelectedCategory({
          id: newCategory.id,
          label: newCategory.name,
          icon: newCategory.icon || 'bookmark-outline'
        });
      }
      
      setShowCreateCategoryModal(false);
    } catch (error) {
      console.error('Error creating category:', error);
      showToast({ message: 'No se pudo crear la categoría.', type: 'error' });
    }
  };

  const isExpense = type === 'EX';
  const isIncome = type === 'IN';
  const isTransfer = type === 'TR';
  const accentColor = isIncome ? '#12b76a' : isExpense ? '#f04438' : '#465fff';
  const destinationAmount = calculateDestinationAmount();
  const individualMode = !!individualToken;
  const individualRow = individualSession && individualLine !== null
    ? individualSession.rows.find(item => item.line === individualLine) ?? null
    : null;
  const individualCandidates = individualSession && individualRow
    ? individualSession.candidates[String(individualRow.line)] ?? []
    : [];

  if (individualMode && !individualSession) {
    return <SafeAreaView className="flex-1 bg-gray-950" edges={['top', 'bottom']}>
      <View className="flex-row items-center px-5 py-4 border-b border-white/5">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver a la vista previa" onPress={() => router.back()}>
          <Ionicons name="close" size={24} color="white" />
        </TouchableOpacity>
      </View>
      <View className="px-5 pt-6">
        <Typography weight="bold" className="text-white mb-2">Registro individual no disponible</Typography>
        <Typography className="text-ink-secondary" accessibilityRole="alert">
          La sesión de este registro individual se cerró o cambió el archivo. Vuelve a la vista previa para empezar de nuevo.
        </Typography>
      </View>
    </SafeAreaView>;
  }

  if (individualSession && individualFinished) {
    const resolvedCount = Object.keys(individualSession.resolved).length;
    return <SafeAreaView className="flex-1 bg-gray-950" edges={['top', 'bottom']}>
      <View className="flex-row items-center px-5 py-4 border-b border-white/5">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver a la vista previa" onPress={() => router.back()}>
          <Ionicons name="close" size={24} color="white" />
        </TouchableOpacity>
      </View>
      <View className="px-5 pt-6">
        <Typography weight="bold" className="text-white mb-2">Registro individual terminado</Typography>
        <Typography className="text-ink-secondary mb-4">
          {`Se registraron ${resolvedCount} ${resolvedCount === 1 ? 'fila' : 'filas'} en este recorrido. Las filas omitidas siguen pendientes en la vista previa.`}
        </Typography>
        <Button title="Volver a la vista previa" accessibilityRole="button" accessibilityLabel="Volver a la vista previa"
          onPress={() => router.back()} />
      </View>
    </SafeAreaView>;
  }

  if (individualSession && individualRow && individualCandidates.length > 0) {
    return <SafeAreaView className="flex-1 bg-gray-950" edges={['top', 'bottom']}>
      <View className="flex-row items-center px-5 py-4 border-b border-white/5">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver a la vista previa" onPress={() => router.back()}>
          <Ionicons name="close" size={24} color="white" />
        </TouchableOpacity>
      </View>
      <ScrollView className="flex-1 px-5" contentContainerStyle={{ paddingBottom: 24 }}>
        <Typography weight="bold" className="text-white mb-2">Esta fila tiene coincidencias</Typography>
        <Typography className="text-ink-secondary mb-4">
          {`Línea ${individualRow.line} · ${individualRow.description || 'Sin descripción'}`}
        </Typography>
        <Typography className="text-ink-secondary mb-3">
          No se registra como nuevo desde este formulario. Vuelve a la vista previa para vincularla a uno de los movimientos existentes.
        </Typography>
        {individualCandidates.map(candidate => {
          const amount = formatBancamigaMoney(candidate.amount, candidate.currency) ?? 'Importe no disponible';
          return <View key={candidate.id} className="border border-white/10 rounded-2xl px-4 py-3 mb-3 flex-row items-center">
            <View className="flex-1 pr-3">
              <Typography weight="semibold" className="text-white">{`Movimiento #${candidate.id}`}</Typography>
              <Typography variant="caption" className="text-ink-secondary">{`${candidate.kind} · ${amount}`}</Typography>
              <Typography variant="caption" className="text-ink-tertiary">{candidate.occurred_at}</Typography>
            </View>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Ver movimiento ${candidate.id}`}
              onPress={() => router.push(`/transaction/${candidate.id}` as any)}
              className="w-11 h-11 items-center justify-center border border-emerald-400/60 bg-emerald-500/10">
              <Ionicons name="eye-outline" size={20} color="#34d399" />
            </TouchableOpacity>
          </View>;
        })}
        {!!individualNotice && <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mb-3">{individualNotice}</Typography>}
        <View className="gap-3 mt-2">
          <Button title="Volver a la vista previa" accessibilityRole="button" accessibilityLabel="Volver a la vista previa"
            onPress={() => router.back()} />
          <Button title="Omitir y continuar" accessibilityRole="button" accessibilityLabel="Omitir y continuar"
            variant="outline" onPress={handleIndividualSkip} />
        </View>
      </ScrollView>
    </SafeAreaView>;
  }

  return (
    <SafeAreaView className="flex-1 bg-gray-950" edges={['top', 'bottom']}>
      {/* Header */}
      <View className="flex-row items-center justify-between px-5 py-4 border-b border-white/5">
        <TouchableOpacity onPress={() => {
          if (returnToken && contextualExpense && vehicleReturnScope) discardVehicleExpenseReturn(returnToken, userId!, vehicleReturnScope.vehicle);
          router.back();
        }}>
          <Ionicons name="close" size={24} color="white" />
        </TouchableOpacity>

        {individualMode && <Typography weight="bold" className="text-white">Registro individual</Typography>}

        {!contextualExpense && !individualMode && <View className="flex-row bg-gray-900 p-1 rounded-2xl">
          {(['EX', 'IN', 'TR'] as const).map((t) => (
            <TouchableOpacity
              key={t}
              onPress={() => setType(t)}
              className={`px-3 py-2 rounded-xl border ${type === t ? (t === 'IN' ? 'bg-success-500/20 border-success-500/30' : t === 'EX' ? 'bg-error-500/20 border-error-500/30' : 'bg-blue-500/20 border-blue-500/30') : 'border-transparent'}`}
            >
              <Typography variant="label" weight="bold" className={type === t ? (t === 'IN' ? 'text-success-500' : t === 'EX' ? 'text-error-500' : 'text-blue-500') : 'text-gray-500'} style={{ fontSize: 11 }}>
                {t === 'EX' ? 'GASTO' : t === 'IN' ? 'INGRESO' : 'TRANSF'}
              </Typography>
            </TouchableOpacity>
          ))}
        </View>}
        <View className="w-6">
          {isEditing && (
            <TouchableOpacity onPress={() => setShowDeleteConfirm(true)}>
              <Ionicons name="trash-outline" size={22} color="#f43f5e" />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView className="flex-1 px-5 pt-3" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 12 }}>
        {invalidReturnRoute && <Typography variant="caption" className="text-error-500 mb-4">Este retorno de vehículo no puede editar una transacción existente. Cierra la pantalla y vuelve al formulario del vehículo.</Typography>}
        {individualMode && <View className="mb-4">
          <Typography className="text-ink-secondary mb-1">
            {`Línea ${individualRow?.line ?? individualLine ?? '—'} del extracto. La fecha, la cuenta, el concepto, la dirección y el monto vienen del CSV y no se editan.`}
          </Typography>
          <Typography className="text-ink-tertiary">Elige la categoría y, si quieres, agrega notas. Al guardar pasas a la siguiente fila.</Typography>
        </View>}
        {!!individualError && <Typography accessibilityRole="alert" className="text-error-500 mb-3">{individualError}</Typography>}
        {!!individualNotice && <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mb-3">{individualNotice}</Typography>}
        {/* Amount Display */}
        <View className="items-center mb-4">
          <Typography variant="label" weight="bold" className={`mb-2 uppercase tracking-wide ${errors.amount ? 'text-error-500' : 'text-gray-500'}`}>Monto</Typography>
          <Typography variant="h1" weight="bold" style={{ color: errors.amount ? '#f04438' : accentColor, fontSize: 52, lineHeight: 56 }} className="tracking-tighter py-1">
            {isIncome ? '+ ' : isExpense ? '- ' : ''}{getCurrencySymbol(selectedAccount?.currency_detail?.code)}{formatCurrency(amount)}
          </Typography>
          {errors.amount && <Typography variant="caption" className="text-error-500 mt-2">{errors.amount}</Typography>}
        </View>

        {/* Dynamic Fields */}
        <View className="gap-2 mb-3">
          <View>
            <TouchableOpacity
              disabled={individualMode}
              accessibilityState={{ disabled: individualMode }}
              onPress={() => { if (!individualMode) setShowDatePicker(true); }}
              className="flex-row items-center justify-between border p-3 rounded-2xl bg-white/5 border-white/5"
            >
              <View className="flex-row items-center">
                <View className="w-8 h-8 rounded-full bg-white/5 justify-center items-center mr-3">
                  <Ionicons name="calendar-outline" size={16} color={accentColor} />
                </View>
                <View>
                  <Typography variant="caption" className="text-gray-500 font-bold uppercase text-[10px]">Fecha</Typography>
                  <Typography className="text-white" weight="semibold">{formattedDate}</Typography>
                </View>
              </View>
              {!individualMode && <Ionicons name="chevron-forward" size={16} color="#4b5563" />}
            </TouchableOpacity>
          </View>

          {!isTransfer && (
            <View>
              <TouchableOpacity
                disabled={individualMode}
                accessibilityState={{ disabled: individualMode }}
                onPress={() => { if (!individualMode) { setShowAccountModal(true); setErrors(prev => ({...prev, account: ''})); } }}
                className={`flex-row items-center justify-between border p-3 rounded-2xl ${errors.account ? 'border-error-500/50 bg-error-500/5' : 'bg-white/5 border-white/5'}`}
              >
                <View className="flex-row items-center">
                  <View className="w-8 h-8 rounded-full bg-white/5 justify-center items-center mr-3">
                    <Ionicons name="wallet-outline" size={16} color={accentColor} />
                  </View>
                  <View>
                    <Typography variant="caption" className="text-gray-500 font-bold uppercase text-[10px]">Cuenta</Typography>
                    <Typography className={selectedAccount ? 'text-white' : 'text-gray-400'} weight="semibold">
                      {selectedAccount ? (selectedAccount as any).name : (individualSession ? individualSession.accountName || `Cuenta #${individualSession.scope.accountId}` : 'Seleccionar cuenta')}
                    </Typography>
                  </View>
                </View>
                {!individualMode && <Ionicons name="chevron-forward" size={16} color="#4b5563" />}
              </TouchableOpacity>
              {errors.account && <Typography variant="caption" className="text-error-500 mt-1 ml-1">{errors.account}</Typography>}
            </View>
          )}

          {isTransfer && (
            <>
              <View className="flex-row items-center gap-2">
                <View className="flex-1">
                  <TouchableOpacity onPress={() => { setShowAccountModal(true); setErrors(prev => ({...prev, account: ''})); }} className={`border p-3 rounded-2xl h-20 justify-center ${errors.account ? 'border-error-500/50 bg-error-500/5' : 'bg-white/5 border-white/5'}`}>
                    <Typography variant="caption" className="text-gray-500 font-bold uppercase text-[9px]">Desde</Typography>
                    <Typography className={selectedAccount ? 'text-white' : 'text-gray-400'} weight="semibold" numberOfLines={1}>{selectedAccount ? selectedAccount.name : 'Origen'}</Typography>
                    {selectedAccount && <Typography className="text-blue-500 text-[10px] font-bold">{getCurrencySymbol(selectedAccount.currency_detail.code)} {formatCurrency(selectedAccount.balance)}</Typography>}
                  </TouchableOpacity>
                  {errors.account && <Typography variant="caption" className="text-error-500 mt-1 ml-1">{errors.account}</Typography>}
                </View>

                <View className="bg-gray-900 w-8 h-8 rounded-full items-center justify-center border border-white/5 z-10 mx-[-4px]">
                  <Ionicons name="swap-horizontal" size={14} color="#64748b" />
                </View>

                <View className="flex-1">
                  <TouchableOpacity onPress={() => { setShowDestinationAccountModal(true); setErrors(prev => ({...prev, destination_account: ''})); }} className={`border p-3 rounded-2xl h-20 justify-center ${errors.destination_account ? 'border-error-500/50 bg-error-500/5' : 'bg-white/5 border-white/5'}`}>
                    <Typography variant="caption" className="text-gray-500 font-bold uppercase text-[9px]">Hacia</Typography>
                    <Typography className={selectedDestinationAccount ? 'text-white' : 'text-gray-400'} weight="semibold" numberOfLines={1}>{selectedDestinationAccount ? selectedDestinationAccount.name : 'Destino'}</Typography>
                    {selectedDestinationAccount && <Typography className="text-blue-500 text-[10px] font-bold">Llega: {getCurrencySymbol(selectedDestinationAccount.currency_detail.code)} {formatCurrency(destinationAmount)}</Typography>}
                  </TouchableOpacity>
                  {errors.destination_account && <Typography variant="caption" className="text-error-500 mt-1 ml-1">{errors.destination_account}</Typography>}
                </View>
              </View>

              {/* Selector de Tasa - Solo si las monedas son distintas */}
              {selectedAccount && selectedDestinationAccount && selectedAccount.currency_detail?.code !== selectedDestinationAccount.currency_detail?.code && (
                <View className="bg-white/5 border border-white/10 p-3 rounded-2xl">
                  <View className="flex-row bg-gray-900/50 p-1 rounded-xl mb-3 border border-white/5">
                    {(['BCV', 'PARALLEL', 'MANUAL'] as const).map((s) => (
                      <TouchableOpacity
                        key={s}
                        onPress={() => setRateSource(s)}
                        className={`flex-1 py-1.5 rounded-lg items-center ${rateSource === s ? 'bg-blue-600' : ''}`}
                      >
                        <Typography variant="label" weight="bold" className={rateSource === s ? 'text-white' : 'text-gray-500'} style={{ fontSize: 9 }}>
                          {s === 'BCV' ? 'OFICIAL' : s === 'PARALLEL' ? 'MONITOR' : 'MANUAL'}
                        </Typography>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <View className="flex-row items-center justify-between">
                    <View className="flex-1">
                      <Typography variant="caption" className="text-gray-500 font-bold uppercase text-[9px] mb-1">Tasa de Cambio</Typography>
                      <View className="flex-row items-center">
                        <Typography className="text-gray-400 text-xs mr-2">1 USD =</Typography>
                        <TextInput 
                          value={exchangeRate} 
                          onChangeText={setExchangeRate} 
                          editable={rateSource === 'MANUAL'}
                          keyboardType="numeric" 
                          className={`text-white text-base font-bold flex-1 p-0 ${rateSource === 'MANUAL' ? 'text-blue-400' : ''}`} 
                          placeholder="0.00" 
                          placeholderTextColor="#4b5563" 
                          style={{ fontFamily: 'Outfit_600SemiBold', height: 24 }} 
                        />
                        <Typography className="text-gray-400 text-xs ml-2">BS</Typography>
                      </View>
                    </View>
                    {rateSource === 'MANUAL' && (
                      <View className="bg-blue-500/20 p-1.5 rounded-full">
                        <Ionicons name="pencil" size={12} color="#3b82f6" />
                      </View>
                    )}
                  </View>
                </View>
              )}
            </>
          )}

          {!isTransfer && (
            <>
              <View>
                <TouchableOpacity onPress={() => { setShowCategoryModal(true); setErrors(prev => ({...prev, category: ''})); }} className={`flex-row items-center justify-between border p-3 rounded-2xl ${errors.category ? 'border-error-500/50 bg-error-500/5' : 'bg-white/5 border-white/5'}`}>
                  <View className="flex-row items-center">
                    <View className="w-8 h-8 rounded-full bg-white/5 justify-center items-center mr-3">
                      <Ionicons name={selectedCategory?.icon || "grid-outline"} size={16} color={accentColor} />
                    </View>
                    <View>
                      <Typography variant="caption" className="text-gray-500 font-bold uppercase text-[10px]">Categoría</Typography>
                      <Typography className={selectedCategory ? 'text-white' : 'text-gray-400'} weight="semibold">{selectedCategory ? selectedCategory.label : 'Seleccionar categoría'}</Typography>
                    </View>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color="#4b5563" />
                </TouchableOpacity>
                {errors.category && <Typography variant="caption" className="text-error-500 mt-1 ml-1">{errors.category}</Typography>}
              </View>

              <View>
                <View className={`border px-4 h-14 rounded-2xl flex-row items-center transition-colors ${errors.title ? 'border-error-500/50 bg-error-500/5' : 'bg-white/5 border-white/5'}`}>
                  <Ionicons name="pricetag-outline" size={18} color="#64748b" style={{ marginRight: 12 }} />
                  <TextInput 
                    value={title} 
                    editable={!individualMode}
                    onChangeText={text => { setTitle(text); setErrors(prev => ({...prev, title: ''})); }} 
                    placeholder="Concepto (ej. Almuerzo, Gasolina)" 
                    placeholderTextColor="#4b5563" 
                    className="flex-1 text-white font-medium h-full" 
                    style={{ fontFamily: 'Outfit_400Regular' }} 
                  />
                </View>
                {errors.title && <Typography variant="caption" className="text-error-500 mt-1 ml-1">{errors.title}</Typography>}
              </View>

              <View>
                <View className={`border px-4 h-14 rounded-2xl flex-row items-center transition-colors ${errors.notes ? 'border-error-500/50 bg-error-500/5' : 'bg-white/5 border-white/5'}`}>
                  <Ionicons name="document-text-outline" size={18} color="#64748b" style={{ marginRight: 12 }} />
                  <TextInput 
                    value={notes}
                    onChangeText={text => {
                      const next = individualMode ? limitBancamigaNotes(text) : text;
                      setNotes(next);
                      setErrors(prev => ({...prev, notes: ''}));
                    }}
                    placeholder="Notas adicionales (opcional)"
                    placeholderTextColor="#4b5563" 
                    className="flex-1 text-white font-medium h-full" 
                    style={{ fontFamily: 'Outfit_400Regular' }} 
                  />
                </View>
                {individualMode && <Typography variant="caption" className="text-ink-tertiary mt-1 ml-1">
                  {`${countBancamigaNotes(notes)}/${BANCAMIGA_CONFIRM_MAX_NOTES} caracteres`}
                </Typography>}
                {errors.notes && <Typography variant="caption" className="text-error-500 mt-1 ml-1">{errors.notes}</Typography>}
              </View>
            </>
          )}
        </View>

      </ScrollView>
        {individualMode ? <View className="shrink-0 px-5 py-4 bg-gray-950 border-t border-white/10 gap-3">
          <Button title="Guardar y continuar" accessibilityRole="button" accessibilityLabel="Guardar y continuar con la siguiente fila"
            onPress={handleIndividualSave} loading={individualSaving} disabled={individualSaving}
            accessibilityState={{ busy: individualSaving, disabled: individualSaving }} />
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Button title="Omitir" accessibilityRole="button" accessibilityLabel="Omitir esta fila y continuar"
                variant="outline" onPress={handleIndividualSkip} disabled={individualSaving} />
            </View>
            <View className="flex-1">
              <Button title="Salir" accessibilityRole="button" accessibilityLabel="Salir del registro individual"
                variant="outline" onPress={() => router.back()} disabled={individualSaving} />
            </View>
          </View>
          {individualSaving && <Typography accessibilityLiveRegion="polite" variant="caption" className="text-ink-secondary">
            Registrando esta fila. No cierres esta pantalla.
          </Typography>}
        </View> : <View className="shrink-0 px-3 py-1 bg-gray-950 border-t border-white/10">
          <CustomNumpad 
            onPress={handleNumpadPress} 
            onDelete={handleNumpadDelete}
            onClear={handleNumpadClear}
            onConfirm={handleSave}
            confirmColor={accentColor}
            confirmLabel={isEditing ? "GUARDAR" : "CONFIRMAR"}
          />
        </View>}

      <SelectModal isVisible={showAccountModal} onClose={() => setShowAccountModal(false)} title="Seleccionar Cuenta" options={accounts.map(a => ({ id: a.id, label: a.name, sublabel: `${getCurrencySymbol(a.currency_detail.code)} ${formatCurrency(a.balance)}`, icon: 'briefcase-outline' }))} selectedValue={selectedAccount?.id} onSelect={(opt) => setSelectedAccount(accounts.find(a => a.id === opt.id))} />
      <SelectModal isVisible={showDestinationAccountModal} onClose={() => setShowDestinationAccountModal(false)} title="Hacia (Destino)" options={accounts.map(a => ({ id: a.id, label: a.name, sublabel: `${getCurrencySymbol(a.currency_detail.code)} ${formatCurrency(a.balance)}`, icon: 'swap-horizontal-outline' }))} selectedValue={selectedDestinationAccount?.id} onSelect={(opt) => setSelectedDestinationAccount(accounts.find(a => a.id === opt.id))} />
      <SelectModal 
        isVisible={showCategoryModal} 
        onClose={() => setShowCategoryModal(false)} 
        title="Selecciona Categoría" 
        options={financeService.getHierarchicalCategories(categories, type as 'IN' | 'EX')} 
        selectedValue={selectedCategory?.id} 
        onSelect={(opt) => setSelectedCategory(opt)}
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
        type={type === 'IN' ? 'IN' : 'EX'}
      />

      <DatePickerBottomSheet
        isVisible={showDatePicker}
        onClose={() => setShowDatePicker(false)}
        value={date}
        onSelectDate={setDate}
      />

      <ConfirmModal
        isVisible={showDeleteConfirm}
        title="Eliminar Transacción"
        description="¿Estás seguro de que deseas eliminar este registro? Esta acción no se puede deshacer."
        confirmText="Sí, eliminar"
        type="danger"
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={async () => {
          try {
            await transactionService.deleteTransaction(id as string);
            queryClient.invalidateQueries({ queryKey: ['accounts'] });
            queryClient.invalidateQueries({ queryKey: ['recentTransactions'] });
            queryClient.invalidateQueries({ queryKey: ['dashboardSummary'] });
            setShowDeleteConfirm(false);
            showToast({ message: 'Transacción eliminada exitosamente', type: 'success' });
            router.dismissAll();
            router.replace('/(tabs)');
          } catch (e) {
            showToast({ message: 'Error eliminando la transacción', type: 'error' });
            setShowDeleteConfirm(false);
          }
        }}
      />
    </SafeAreaView>
  );
}
