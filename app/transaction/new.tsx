import React, { useState, useEffect, useRef, useCallback } from 'react';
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
import { completeVehicleExpenseReturn, discardVehicleExpenseReturn, getVehicleExpenseReturnScope } from '@/utils/vehicleExpenseReturn';
import { joinBinanceTransactionNotes, splitBinanceTransactionNotes } from '@/utils/binanceTransactionNotes';
import { BancamigaConfirmationError, confirmBancamigaStatement } from '@/services/bancamigaConfirmationService';
import {
  BANCAMIGA_CONFIRM_MAX_NOTES,
  BANCAMIGA_CONFIRM_MAX_TITLE,
  buildBancamigaIndividualDecision,
  categoryTypeForRow,
  countBancamigaNotes,
  countBancamigaTitle,
} from '@/utils/bancamigaConfirmation';
import {
  closeBancamigaIndividualSession,
  getBancamigaIndividualSession,
  markBancamigaIndividualRowResolved,
  nextBancamigaIndividualStep,
} from '@/utils/bancamigaIndividualSession';
import { AmountStep } from '@/components/transaction/AmountStep';
import { ConfirmationStep } from '@/components/transaction/ConfirmationStep';
import { DataStep } from '@/components/transaction/DataStep';
import { readLastTransactionAccount, writeLastTransactionAccount } from '@/services/lastTransactionAccount';
import { currencyLabel, displayRate, EntryReceipt, formatMoneyLabel, parseRate, TransactionType } from '@/utils/transactionEntry';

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
  // Manual creation is entered in steps; every other mode keeps the single screen.
  const stepsMode = !id && !returnToken && !individualToken;
  const { amount: pAmount, category: pCategory, account: pAccount, title: pTitle, type: pType } = useLocalSearchParams();
  const accountParam = pAccount && !['null', 'undefined'].includes(pAccount.toString()) ? pAccount.toString() : null;

  const [step, setStep] = useState<'amount' | 'data' | 'done'>(() =>
    stepsMode && Number(normalizeMoneyDisplay(pAmount?.toString())) > 0 ? 'data' : 'amount');
  const [receipt, setReceipt] = useState<EntryReceipt | null>(null);
  const [saving, setSaving] = useState(false);
  const saveStarted = useRef(false);
  const pendingReceipt = useRef<Omit<EntryReceipt, 'id'> | null>(null);
  // Params prefill once; a user choice also settles the field.
  const prefillPending = useRef({ fields: true, account: true, category: true });
  const originSettled = useRef(false);
  const [rememberedAccount, setRememberedAccount] = useState<string | null>(null);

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
  
  const [rateSource, setRateSource] = useState<'BCV' | 'MANUAL'>('BCV');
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
      if (stepsMode && pendingReceipt.current) {
        const saved = pendingReceipt.current;
        originSettled.current = true;
        // Remembering the account is a convenience; its failure must not affect the saved movement.
        if (userId) writeLastTransactionAccount(userId, saved.accountId).catch(() => {});
        setReceipt({ ...saved, id: createdTransaction?.id ?? null });
        setSaving(false);
        setStep('done');
        return;
      }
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
      if (stepsMode) {
        saveStarted.current = false;
        setSaving(false);
        setStep('data');
      }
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
    setTitle('');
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
  useEffect(() => {
    if (!isEditing && (pAmount || pCategory || accountParam || pTitle)) {
      const pending = prefillPending.current;
      if (pending.fields) {
        pending.fields = false;
        if (pAmount) setAmount(normalizeMoneyDisplay(pAmount.toString()));
        if (pTitle) setTitle(pTitle.toString());
        if (pType && !contextualExpense) setType(pType as any);
      }

      if (pending.account && accountParam && accounts.length > 0) {
        const acc = accounts.find(a => a.id.toString() === accountParam);
        if (acc) {
          pending.account = false;
          setSelectedAccount(acc);
        }
      }

      if (pending.category && pCategory && categories.length > 0) {
        const cat = categories.find(c => c.id.toString() === pCategory.toString());
        if (cat) {
          pending.category = false;
          setSelectedCategory({
            id: cat.id,
            label: cat.name,
            icon: cat.icon || 'bookmark-outline'
          });
        }
      }
    }
  }, [pAmount, pCategory, accountParam, pTitle, pType, accounts, categories, isEditing, contextualExpense]);

  useEffect(() => {
    if (!stepsMode || !userId || accountParam) return;
    let active = true;
    readLastTransactionAccount(userId)
      .then(value => { if (active) setRememberedAccount(value); })
      .catch(() => {});
    return () => { active = false; };
  }, [stepsMode, userId, accountParam]);

  useEffect(() => {
    if (!rememberedAccount || originSettled.current) return;
    const account = accounts.find(a => a.id.toString() === rememberedAccount);
    if (!account || account.id === selectedDestinationAccount?.id) return;
    originSettled.current = true;
    setSelectedAccount(account);
  }, [rememberedAccount, accounts]);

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
    }
  }, [rateSource, selectedAccount, selectedDestinationAccount, summary, type]);

  const calculateDestinationAmount = () => {
    const val = parseFloat(amount || '0');
    const parsedRate = parseRate(exchangeRate);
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
    if (stepsMode && saveStarted.current) return;
    let newErrors: Record<string, string> = {};
    if (!selectedAccount) newErrors.account = 'Debes seleccionar una cuenta';
    if (parseFloat(amount) <= 0) newErrors.amount = 'El monto debe ser mayor a 0';
    if (type === 'TR' && !selectedDestinationAccount) newErrors.destination_account = 'Selecciona la cuenta destino';
    const parsedExchangeRate = parseRate(exchangeRate);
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
    // Omitting the field on a PATCH would keep the stored category of the previous type.
    else if (isEditing && editingTx && type !== editingTx.type) payload.category = null;

    if (isTransfer) {
      payload.destination_account = selectedDestinationAccount?.id;
      payload.exchange_rate = parsedExchangeRate;
      payload.destination_amount = parseFloat(calculateDestinationAmount());
    }

    if (stepsMode) {
      saveStarted.current = true;
      setSaving(true);
      const destinationSymbol = currencyLabel(selectedDestinationAccount?.currency_detail?.code);
      const crossCurrency = isTransfer && selectedAccount.currency_detail?.code !== selectedDestinationAccount.currency_detail?.code;
      pendingReceipt.current = {
        type,
        amount,
        symbol: currencyLabel(selectedAccount.currency_detail?.code),
        accountId: selectedAccount.id,
        accountName: selectedAccount.name,
        categoryName: isTransfer ? undefined : selectedCategory?.label,
        title: isTransfer ? undefined : title,
        destinationName: isTransfer ? selectedDestinationAccount.name : undefined,
        conversion: crossCurrency
          ? { received: formatMoneyLabel(destinationSymbol, payload.destination_amount), rate: displayRate(payload.exchange_rate) }
          : undefined,
      };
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
    const trimmedTitle = title.trim();
    const csvDescription = typeof row.description === 'string' ? row.description.trim() : '';
    const handwrittenNote = notes.trim();

    // Compute outgoing title and notes based on whether concept is present
    let outgoingTitle: string | undefined;
    let outgoingNotes: string | undefined;

    if (trimmedTitle) {
      // With concept: title travels, notes combine CSV description and handwritten note
      outgoingTitle = trimmedTitle;
      if (csvDescription && handwrittenNote) {
        outgoingNotes = `${csvDescription}\n${handwrittenNote}`;
      } else if (csvDescription) {
        outgoingNotes = csvDescription;
      } else if (handwrittenNote) {
        outgoingNotes = handwrittenNote;
      }
      // else: both empty → no notes
    } else {
      // Without concept: no title, only handwritten notes
      outgoingNotes = handwrittenNote || undefined;
    }

    // Validate outgoing title length
    if (outgoingTitle && countBancamigaTitle(outgoingTitle) > BANCAMIGA_CONFIRM_MAX_TITLE) {
      setIndividualError(`El concepto admite como máximo ${BANCAMIGA_CONFIRM_MAX_TITLE} caracteres.`);
      setErrors(current => ({ ...current, title: `Máximo ${BANCAMIGA_CONFIRM_MAX_TITLE} caracteres` }));
      return;
    }

    // Validate outgoing notes length
    if (outgoingNotes !== undefined && countBancamigaNotes(outgoingNotes) > BANCAMIGA_CONFIRM_MAX_NOTES) {
      setIndividualError(`Las notas admiten como máximo ${BANCAMIGA_CONFIRM_MAX_NOTES} caracteres.`);
      setErrors(current => ({ ...current, notes: `Máximo ${BANCAMIGA_CONFIRM_MAX_NOTES} caracteres` }));
      return;
    }

    let decision;
    try {
      decision = buildBancamigaIndividualDecision(
        individualLine,
        selectedCategory.id,
        outgoingNotes,
        outgoingTitle,
        '',  // defaultTitle: empty so normalizeBancamigaTitle never matches and always sends
      );
    } catch (error) {
      setIndividualError(error instanceof Error ? error.message : 'Revisa la categoría, el concepto y las notas.');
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
        prefillPending.current.category = false;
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

  const changeType = (next: TransactionType) => {
    if (next === type) return;
    setType(next);
    // A category belongs to one type.
    setSelectedCategory(null);
    prefillPending.current.category = false;
    if (stepsMode) {
      setSelectedDestinationAccount(null);
      setErrors({});
    }
  };

  const clearError = (field: string) => setErrors(prev => ({ ...prev, [field]: '' }));

  const selectAccount = (accountId: string | number) => {
    const account = accounts.find(a => a.id === accountId);
    originSettled.current = true;
    prefillPending.current.account = false;
    setSelectedAccount(account);
    if (stepsMode) {
      clearError('account');
      if (account && selectedDestinationAccount?.id === account.id) setSelectedDestinationAccount(null);
    }
  };

  const showAmountStep = useCallback(() => setStep('amount'), []);

  const resetEntry = () => {
    const used = accounts.find(a => a.id === receipt?.accountId);
    if (used) setSelectedAccount(used);
    prefillPending.current = { fields: false, account: false, category: false };
    saveStarted.current = false;
    setType('EX');
    setAmount('0.00');
    setTitle('');
    setNotes('');
    setDate(new Date());
    setSelectedCategory(null);
    setSelectedDestinationAccount(null);
    setRateSource('BCV');
    setExchangeRate('1');
    setErrors({});
    setReceipt(null);
    setStep('amount');
  };

  const accountOptions = (list: typeof accounts, icon: string) => list.map(a => ({
    id: a.id,
    label: a.name,
    sublabel: stepsMode
      ? formatMoneyLabel(currencyLabel(a.currency_detail?.code), a.balance)
      : `${getCurrencySymbol(a.currency_detail.code)} ${formatCurrency(a.balance)}`,
    icon,
  }));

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

  const modals = (
    <>
      <SelectModal isVisible={showAccountModal} onClose={() => setShowAccountModal(false)} title="Seleccionar Cuenta" options={accountOptions(accounts, 'briefcase-outline')} selectedValue={selectedAccount?.id} onSelect={(opt) => selectAccount(opt.id)} />
      <SelectModal isVisible={showDestinationAccountModal} onClose={() => setShowDestinationAccountModal(false)} title="Hacia (Destino)" options={accountOptions(stepsMode ? accounts.filter(a => a.id !== selectedAccount?.id) : accounts, 'swap-horizontal-outline')} selectedValue={selectedDestinationAccount?.id} onSelect={(opt) => setSelectedDestinationAccount(accounts.find(a => a.id === opt.id))} />
      <SelectModal
        isVisible={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        title="Selecciona Categoría"
        options={financeService.getHierarchicalCategories(categories, type as 'IN' | 'EX')}
        selectedValue={selectedCategory?.id}
        onSelect={(opt) => { prefillPending.current.category = false; setSelectedCategory(opt); }}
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
    </>
  );

  if (stepsMode) {
    // Balances are read from the latest list; the selection itself only holds the choice.
    const origin = selectedAccount && (accounts.find(a => a.id === selectedAccount.id) ?? selectedAccount);
    const destination = selectedDestinationAccount;
    const originCode = origin?.currency_detail?.code;
    const destinationCode = destination?.currency_detail?.code;
    const symbol = currencyLabel(originCode);
    const destinationSymbol = currencyLabel(destinationCode);
    const crossCurrency = isTransfer && !!origin && !!destination && originCode !== destinationCode;
    const validRate = parseRate(exchangeRate) > 0;
    const openAccounts = () => setShowAccountModal(true);

    return (
      <SafeAreaView className="flex-1 bg-gray-950" edges={['top', 'bottom']}>
        {step === 'amount' && (
          <AmountStep
            type={type}
            amount={amount}
            symbol={symbol}
            account={origin}
            onTypeChange={changeType}
            onPickAccount={openAccounts}
            onKey={handleNumpadPress}
            onDelete={handleNumpadDelete}
            onContinue={() => setStep('data')}
            onClose={() => router.back()}
          />
        )}
        {step === 'data' && (
          <DataStep
            type={type}
            amount={amount}
            symbol={symbol}
            errors={errors}
            saving={saving}
            dateLabel={date.toDateString() === new Date().toDateString() ? `Hoy, ${formattedDate}` : formattedDate}
            categoryName={selectedCategory?.label}
            accountName={origin ? [origin.name, symbol].filter(Boolean).join(' · ') : undefined}
            accountDetail={isTransfer && origin ? `Disponible: ${formatMoneyLabel(symbol, origin.balance)}` : undefined}
            destinationName={destination ? [destination.name, destinationSymbol].filter(Boolean).join(' · ') : undefined}
            destinationDetail={destination && origin && (!crossCurrency || validRate) ? `Llega: ${formatMoneyLabel(destinationSymbol, destinationAmount)}` : undefined}
            rate={crossCurrency ? {
              source: rateSource,
              value: exchangeRate,
              from: originCode === 'VES' ? destinationSymbol : symbol,
              to: originCode === 'VES' ? symbol : destinationSymbol,
              onSourceChange: source => { setRateSource(source); clearError('exchange_rate'); },
              onChange: value => { setExchangeRate(value); clearError('exchange_rate'); },
            } : null}
            title={title}
            notes={notes}
            onTypeChange={changeType}
            onBack={showAmountStep}
            onPickCategory={() => { setShowCategoryModal(true); clearError('category'); }}
            onPickAccount={openAccounts}
            onPickDestination={() => { setShowDestinationAccountModal(true); clearError('destination_account'); }}
            onPickDate={() => setShowDatePicker(true)}
            onTitleChange={value => { setTitle(value); clearError('title'); }}
            onNotesChange={value => { setNotes(value); clearError('notes'); }}
            onSave={handleSave}
          />
        )}
        {step === 'done' && receipt && (
          <ConfirmationStep
            receipt={receipt}
            onClose={() => router.back()}
            onViewDetail={createdId => router.replace(`/transaction/${createdId}` as any)}
            onRegisterAnother={resetEntry}
          />
        )}
        {modals}
      </SafeAreaView>
    );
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

        {!contextualExpense && <View className="flex-row bg-gray-900 p-1 rounded-2xl">
          {(['EX', 'IN', 'TR'] as const).map((t) => (
            <TouchableOpacity
              key={t}
              disabled={individualMode}
              accessibilityRole="button"
              accessibilityState={{ disabled: individualMode, selected: type === t }}
              onPress={() => { if (!individualMode) changeType(t); }}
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
              {individualMode
                ? <Ionicons name="lock-closed-outline" size={16} color="#4b5563" />
                : <Ionicons name="chevron-forward" size={16} color="#4b5563" />}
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
                {individualMode
                  ? <Ionicons name="lock-closed-outline" size={16} color="#4b5563" />
                  : <Ionicons name="chevron-forward" size={16} color="#4b5563" />}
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
                    {(['BCV', 'MANUAL'] as const).map((s) => (
                      <TouchableOpacity
                        key={s}
                        onPress={() => setRateSource(s)}
                        className={`flex-1 py-1.5 rounded-lg items-center ${rateSource === s ? 'bg-blue-600' : ''}`}
                      >
                        <Typography variant="label" weight="bold" className={rateSource === s ? 'text-white' : 'text-gray-500'} style={{ fontSize: 9 }}>
                          {s === 'BCV' ? 'OFICIAL' : 'MANUAL'}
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
                          keyboardType="decimal-pad"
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

              {/* Individual Bancamiga: show original CSV description as read-only */}
              {individualMode && individualSession && individualLine !== null && (() => {
                const currentRow = individualSession.rows.find(item => item.line === individualLine);
                const csvDescription = typeof currentRow?.description === 'string' ? currentRow.description.trim() : '';
                return (
                  <View className="border px-4 py-3 rounded-2xl bg-white/5 border-white/5">
                    <Typography variant="caption" className="text-gray-500 font-bold uppercase text-[10px] mb-1">
                      Descripción del CSV
                    </Typography>
                    {csvDescription ? (
                      <Typography className="text-white">{csvDescription}</Typography>
                    ) : (
                      <Typography className="text-ink-tertiary">Sin descripción en el extracto</Typography>
                    )}
                  </View>
                );
              })()}

              <View>
                <View className={`border px-4 h-14 rounded-2xl flex-row items-center transition-colors ${errors.title ? 'border-error-500/50 bg-error-500/5' : 'bg-white/5 border-white/5'}`}>
                  <Ionicons name="pricetag-outline" size={18} color="#64748b" style={{ marginRight: 12 }} />
                  <TextInput 
                    value={title} 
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
                      setNotes(text);
                      setErrors(prev => ({...prev, notes: ''}));
                    }}
                    placeholder="Notas adicionales (opcional)"
                    placeholderTextColor="#4b5563" 
                    className="flex-1 text-white font-medium h-full" 
                    style={{ fontFamily: 'Outfit_400Regular' }} 
                  />
                </View>
                {individualMode && <Typography variant="caption" className="text-ink-tertiary mt-1 ml-1">
                  {`${(() => {
                    if (!individualSession || individualLine === null) return countBancamigaNotes(notes.trim());
                    const currentRow = individualSession.rows.find(item => item.line === individualLine);
                    const trimmedConcept = title.trim();
                    const handwritten = notes.trim();
                    if (!trimmedConcept) return countBancamigaNotes(handwritten);
                    const csvDesc = typeof currentRow?.description === 'string' ? currentRow.description.trim() : '';
                    let combined: string;
                    if (csvDesc && handwritten) combined = `${csvDesc}\n${handwritten}`;
                    else combined = csvDesc || handwritten;
                    return countBancamigaNotes(combined);
                  })()}/${BANCAMIGA_CONFIRM_MAX_NOTES} caracteres`}
                </Typography>}
                {errors.notes && <Typography variant="caption" className="text-error-500 mt-1 ml-1">{errors.notes}</Typography>}
              </View>
            </>
          )}
        </View>

      </ScrollView>
        {individualMode ? <View className="shrink-0 px-3 py-2 bg-gray-950 border-t border-white/10">
          <Button title="Guardar y continuar" accessibilityRole="button" accessibilityLabel="Guardar y continuar con la siguiente fila"
            onPress={handleIndividualSave} loading={individualSaving} disabled={individualSaving}
            accessibilityState={{ busy: individualSaving, disabled: individualSaving }} />
          <View className="flex-row gap-3 mt-2">
            <View className="flex-1">
              <Button title="Omitir" accessibilityRole="button" accessibilityLabel="Omitir esta fila y continuar"
                variant="outline" onPress={handleIndividualSkip} disabled={individualSaving} />
            </View>
            <View className="flex-1">
              <Button title="Salir" accessibilityRole="button" accessibilityLabel="Salir del registro individual"
                variant="outline" onPress={() => router.back()} disabled={individualSaving} />
            </View>
          </View>
          {individualSaving && <Typography accessibilityLiveRegion="polite" variant="caption" className="text-ink-secondary mt-2">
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
            compact={!isEditing && !returnToken}
          />
        </View>}

      {modals}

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
