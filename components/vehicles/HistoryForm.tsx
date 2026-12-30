import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Typography } from '@/components/ui/Typography';
import { DatePickerBottomSheet } from '@/components/ui/DatePickerBottomSheet';
import { SelectModal } from '@/components/ui/SelectModal';
import { VehicleFeedback } from './VehicleScreen';
import { useVehicleRequest } from '@/hooks/useVehicleRequest';
import { parsePurchaseDate, parseVehicleId, vehicleError } from '@/utils/vehicleProfiles';
import { buildEventPayload, buildTargetPayload, EventCategory, eventLabels, financialNote, MaintenanceTarget, VehicleEvent } from '@/utils/vehicleHistory';
import { vehicleEvents, vehicleTargets, fuelPriceService } from '@/services/vehicleService';
import { HistoryKind } from '@/services/vehicleHistoryApi';
import { FinancialFields } from './FinancialFields';
import { buildFinancial, ExpenseOption, FinancialDraft, formatMoneyAmount, linkableExpense } from '@/utils/vehicleFinance';
import { PendingFinancial } from './PendingFinancial';
import { useVehicleFinancialOperation } from '@/hooks/useVehicleFinancialOperation';
import { useVehicleFinanceResources } from '@/hooks/useVehicleFinanceResources';
import { useVehicleOfficialRate } from '@/hooks/useVehicleOfficialRate';
import { ExpenseConfirmationButton } from '@/components/finance/ExpenseCreationSections';
import { GlassCard } from '@/components/ui/GlassCard';
import { beginVehicleExpenseReturn, discardVehicleExpenseReturn, takeVehicleExpenseReturn } from '@/utils/vehicleExpenseReturn';
import { ExpenseLinkLaunch, pendingMatchesLinkIntent } from '@/utils/vehicleExpenseLinkEntry';

// Format liters for display: at least 2 decimals with comma separator, preserve extra decimals, no rounding
function formatLitersDisplay(raw: string): string {
  if (!raw) return raw;
  // Normalize: replace comma with dot for splitting
  const normalized = raw.replace(',', '.');
  const parts = normalized.split('.');
  if (parts.length === 1) {
    return `${parts[0]},00`;
  }
  const [whole, fraction] = parts;
  const padded = fraction.padEnd(2, '0');
  return `${whole},${padded}`;
}

function CalendarInput({ value, onChange, optional, disabled }: { value: string; onChange: (value: string) => void; optional?: boolean; disabled: boolean }) {
  const [visible, setVisible] = useState(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  useEffect(() => {
    if (disabled) setVisible(false);
  }, [disabled]);
  let selected = new Date();
  try {
    if (parsePurchaseDate(value)) {
      const [year, month, day] = value.split('-').map(Number);
      selected = new Date();
      selected.setFullYear(year, month - 1, day);
      selected.setHours(12, 0, 0, 0);
    }
  } catch { /* Keep invalid typed input visible for submit validation. */ }
  return <>
    <View className="mb-6">
      <Typography variant="label" className="text-white/90 mb-2 ml-1">
        {optional ? 'Fecha objetivo (opcional)' : 'Fecha *'}
      </Typography>
      <View className="flex-row gap-2">
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={optional ? 'Fecha objetivo' : 'Fecha'}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => {
          if (!disabledRef.current) setVisible(true);
        }}
        className={`flex-1 bg-white/5 border border-white/10 rounded-2xl h-14 px-4 flex-row items-center ${disabled ? 'opacity-50' : ''}`}
      >
        <Typography className={`flex-1 text-base ${value ? 'text-white' : 'text-white/70'}`}>
          {value || 'AAAA-MM-DD'}
        </Typography>
        {optional && value && <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Borrar fecha objetivo"
          disabled={disabled}
          onPress={event => {
            event.stopPropagation();
            if (!disabledRef.current) onChange('');
          }}
          className="h-full justify-center px-3"
        >
          <Ionicons name="close-circle-outline" size={20} color="rgba(255, 255, 255, 0.7)" />
        </TouchableOpacity>}
        <Ionicons name="calendar-outline" size={20} color="rgba(255, 255, 255, 0.7)" />
      </TouchableOpacity>
      {!optional && <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="Usar fecha de hoy"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => {
          if (disabledRef.current) return;
          const today = new Date();
          onChange(`${String(today.getFullYear()).padStart(4, '0')}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`);
        }}
        className={`h-14 px-4 rounded-2xl border border-white/10 justify-center ${disabled ? 'opacity-50' : 'bg-white/5'}`}
      ><Typography weight="semibold">Hoy</Typography></TouchableOpacity>}
      </View>
    </View>
    <DatePickerBottomSheet isVisible={visible && !disabled} value={selected} title="Seleccionar fecha" onClose={() => setVisible(false)} onSelectDate={date => {
      setVisible(false);
      if (disabledRef.current) return;
      onChange(`${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`);
    }} />
  </>;
}

export function HistoryForm({ parent, kind, previous, launch }: { parent: number; kind: HistoryKind; previous?: VehicleEvent | MaintenanceTarget; launch?: ExpenseLinkLaunch }) {
  const router = useRouter();
  const { user } = useAuth();
  const userId = parseVehicleId(user?.id);
  const isEvent = kind === 'events';
  const event = isEvent ? previous as VehicleEvent | undefined : undefined;
  const target = !isEvent ? previous as MaintenanceTarget | undefined : undefined;

  // Use launch directly - token already consumed at route level
  const linkedExpenseData = launch?.expense ?? null;
  const linkOnly = !!linkedExpenseData;

  const [category, setCategory] = useState<EventCategory>(event?.category || 'maintenance');
  const [date, setDate] = useState(event?.date || target?.due_date || linkedExpenseData?.date || '');
  const [km, setKm] = useState(String(previous?.odometer_km ?? ''));
  const [name, setName] = useState(target?.name || '');
  const [description, setDescription] = useState(event?.description || '');
  const [notes, setNotes] = useState(event?.notes || '');
  const [workshop, setWorkshop] = useState(event?.workshop || '');
  const [liters, setLiters] = useState(event?.liters || '');
  const [litersFocused, setLitersFocused] = useState(false);
  const [full, setFull] = useState<boolean | null>(event?.full_tank ?? null);
  const [fuelPriceConfig, setFuelPriceConfig] = useState<{ price: string | null; loading: boolean; error: string | null }>({ price: null, loading: true, error: null });
  const [fuelPriceEdit, setFuelPriceEdit] = useState('');
  const [fuelPriceOpen, setFuelPriceOpen] = useState(false);
  const [step, setStep] = useState<'data' | 'expense'>('data');
  const [detailsOpen, setDetailsOpen] = useState(Boolean(event && (event.description || event.workshop || event.notes)));
  const [categoryPicker, setCategoryPicker] = useState(false);
  const [tankPicker, setTankPicker] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [financial, setFinancial] = useState<FinancialDraft>(
    linkedExpenseData ? { mode: 'existing_expense', expense: linkedExpenseData.id, ves_per_usd: '' } : { mode: 'no_cost' }
  );
  const [returnedExpense, setReturnedExpense] = useState<ExpenseOption | null>(null);
  const [returnError, setReturnError] = useState('');
  const [returnPendingUi, setReturnPendingUi] = useState(false);
  const [acceptedReturnExpenseId, setAcceptedReturnExpenseId] = useState<number | null>(linkedExpenseData?.id ?? null);
  const returnToken = useRef<string | null>(null);
  const returnGeneration = useRef(0);
  const returnSaveLock = useRef(false);
  const acceptedReturnExpense = useRef<number | null>(linkedExpenseData?.id ?? null);
  const payment = useVehicleFinancialOperation(parent, null, isEvent && !event);
  const mutation = useVehicleRequest();
  const disabled = mutation.loading || payment.blocked;

  if (linkedExpenseData) {
    acceptedReturnExpense.current = linkedExpenseData.id;
  }
  const completed = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: isEvent ? '/vehicles/[id]/history' : '/vehicles/[id]/targets', params: { id: parent } });
  };

  const eventFields = () => ({ category, date, odometer_km: km, description, notes, workshop, liters, full_tank: full });
  const next = () => {
    if (disabled) return;
    try {
      buildEventPayload(eventFields());
      setValidationError('');
      setStep('expense');
    } catch (cause) {
      setDetailsOpen(true);
      setValidationError(vehicleError(cause));
    }
  };
  const save = () => {
    if (disabled) return;

    // Validate link context before allowing save
    if (linkOnly && linkedExpenseData) {
      // Forbid writes if financial fields don't match linked expense exactly
      if (financial.mode !== 'existing_expense' || financial.expense !== linkedExpenseData.id) {
        return;
      }
      // Forbid writes if date was changed from linked expense date
      if (date !== linkedExpenseData.date) {
        return;
      }
      // Re-check that pending operation matches this intent (not unrelated)
      if (payment.pending && payment.pending.vehicle !== parent) {
        return;
      }
    }

    if (creatingEvent && step === 'expense' && (
      returnSaveLock.current || returnedExpense !== null || !!returnError ||
      (acceptedReturnExpense.current !== null && (financial.mode !== 'existing_expense' || financial.expense !== acceptedReturnExpense.current))
    )) return;
    let createPayload: ReturnType<typeof buildEventPayload> | undefined;
    if (isEvent && !event) {
      try {
        createPayload = buildEventPayload(eventFields());
        setValidationError('');
      } catch (cause) {
        setDetailsOpen(true);
        setStep('data');
        setValidationError(vehicleError(cause));
        return;
      }
    }
    let editPayload: ReturnType<typeof buildEventPayload> | undefined;
    if (isEvent && event) {
      try {
        editPayload = buildEventPayload(eventFields(), event);
        setValidationError('');
      } catch (cause) {
        setDetailsOpen(true);
        setValidationError(vehicleError(cause));
        return;
      }
    }
    void mutation.run(async signal => {
      if (isEvent) {
        const payload = createPayload || editPayload || buildEventPayload(eventFields(), event);
        const api = vehicleEvents(parent);
        if (event) { if (Object.keys(payload).length) await api.update(event.id, payload, signal); }
        else {
          await payment.ensureNoPending();
          payload.financial = buildFinancial(financial, controller.resources);
          if (payload.financial.mode === 'no_cost') await api.create(payload, signal);
          else await payment.perform('create', payload, signal);
        }
      } else {
        const payload = buildTargetPayload({ name, due_date: date, odometer_km: km }, target);
        const api = vehicleTargets(parent);
        if (target) { if (Object.keys(payload).length) await api.update(target.id, payload, signal); }
        else await api.create(payload, signal);
      }
    }, completed);
  };
  const creatingEvent = isEvent && !event;
  const resourcesEnabled = creatingEvent && step === 'expense';
  const rateEnabled = resourcesEnabled && (financial.mode === 'new_expense' || financial.mode === 'existing_expense') && !payment.blocked;
  const controller = useVehicleFinanceResources(parent, resourcesEnabled);
  const rateState = useVehicleOfficialRate(parent, financial, setFinancial, rateEnabled);

  // Include linked expense in controller resources when available (stable dependency)
  useEffect(() => {
    if (linkedExpenseData && resourcesEnabled) {
      controller.includeExpense(linkedExpenseData);
    }
  }, [linkedExpenseData, resourcesEnabled]);
  const returnBlocksSave = creatingEvent && step === 'expense' && (
    returnPendingUi || returnedExpense !== null || !!returnError ||
    (acceptedReturnExpenseId !== null && (financial.mode !== 'existing_expense' || financial.expense !== acceptedReturnExpenseId))
  );
  const saveDisabled = disabled || returnBlocksSave;
  useEffect(() => {
    const acceptedSelectionIsCurrent = acceptedReturnExpenseId !== null && financial.mode === 'existing_expense' && financial.expense === acceptedReturnExpenseId;
    returnSaveLock.current = returnPendingUi || returnedExpense !== null || !!returnError || (acceptedReturnExpenseId !== null && !acceptedSelectionIsCurrent);
  }, [acceptedReturnExpenseId, financial, returnError, returnPendingUi, returnedExpense]);
  useEffect(() => () => {
    returnGeneration.current++;
    returnSaveLock.current = false;
    acceptedReturnExpense.current = null;
    const token = returnToken.current;
    if (token && userId) discardVehicleExpenseReturn(token, userId, parent);
  }, [parent, userId]);

  const needsFuelPrice = isEvent && category === 'fuel';
  useEffect(() => {
    if (!needsFuelPrice) return;
    let cancelled = false;
    setFuelPriceConfig({ price: null, loading: true, error: null });
    fuelPriceService.get()
      .then(config => {
        if (!cancelled) {
          if (config) {
            setFuelPriceConfig({ price: config.price_usd_per_liter, loading: false, error: null });
            setFuelPriceEdit(config.price_usd_per_liter);
          } else {
            setFuelPriceConfig({ price: null, loading: false, error: null });
          }
        }
      })
      .catch(err => {
        if (!cancelled) {
          const status = (err as { response?: { status?: number } })?.response?.status;
          if (status === 404) {
            setFuelPriceConfig({ price: null, loading: false, error: null });
          } else {
            setFuelPriceConfig({ price: null, loading: false, error: vehicleError(err) });
          }
        }
      });
    return () => { cancelled = true; };
  }, [needsFuelPrice]);
  const applyReturnedExpense = useCallback(async (expense: ExpenseOption) => {
    const generation = returnGeneration.current;
    const scopedUser = userId;
    const scopedVehicle = parent;
    returnSaveLock.current = true;
    setReturnPendingUi(true);
    setReturnedExpense(expense);
    setReturnError('');
    try {
      const owned = await controller.refreshResources();
      if (returnGeneration.current !== generation || userId !== scopedUser || parent !== scopedVehicle || !scopedUser) return;
      if (!linkableExpense(expense, owned)) throw new Error('El gasto creado no es compatible con este vehículo. Revisa su cuenta y categoría de gasto.');
      controller.includeExpense(expense);
      acceptedReturnExpense.current = expense.id;
      setAcceptedReturnExpenseId(expense.id);
      setFinancial({ mode: 'existing_expense', expense: expense.id });
      setReturnedExpense(null);
      setReturnError('');
      setReturnPendingUi(false);
    } catch (cause) {
      if (returnGeneration.current !== generation || userId !== scopedUser || parent !== scopedVehicle) return;
      setReturnError(vehicleError(cause));
      setReturnPendingUi(false);
    }
  }, [controller, parent, userId]);
  useFocusEffect(useCallback(() => {
    const token = returnToken.current;
    if (!token || !userId || !creatingEvent) return;
    returnToken.current = null;
    const expense = takeVehicleExpenseReturn(token, userId, parent);
    if (expense) void applyReturnedExpense(expense as ExpenseOption);
    else discardVehicleExpenseReturn(token, userId, parent);
  }, [applyReturnedExpense, creatingEvent, parent, userId]));
  const createExpense = () => {
    if (disabled || !userId || !creatingEvent) return;
    const token = beginVehicleExpenseReturn(userId, parent);
    returnToken.current = token;
    router.push({ pathname: '/transaction/new', params: { type: 'EX', vehicleExpenseReturn: token } } as any);
  };

  const saveFuelPrice = async () => {
    const price = fuelPriceEdit.trim().replace(',', '.');
    if (!price || !/^\d+(\.\d+)?$/.test(price) || parseFloat(price) <= 0) {
      setFuelPriceConfig(prev => ({ ...prev, error: 'Ingrese un precio válido mayor a cero.' }));
      return;
    }
    setFuelPriceConfig(prev => ({ ...prev, loading: true, error: null }));
    try {
      const config = await fuelPriceService.upsert(price);
      setFuelPriceConfig({ price: config.price_usd_per_liter, loading: false, error: null });
      setFuelPriceEdit(config.price_usd_per_liter);
      setFuelPriceOpen(false);
    } catch (err) {
      setFuelPriceConfig(prev => ({ ...prev, loading: false, error: vehicleError(err) }));
    }
  };
  const showingData = !creatingEvent || step === 'data';
  const tankValue = full === null ? 'Sin especificar' : full ? 'Sí' : 'No';
  const tankLabel = full === null ? 'Sin\u00a0especificar' : full ? 'Sí' : 'No';
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View className="gap-3">
    <VehicleFeedback error={mutation.error} />
    <VehicleFeedback error={validationError} />
    {creatingEvent && <VehicleFeedback error={payment.error} loading={payment.pending === undefined && !payment.error} retry={() => void payment.check()} />}
    {creatingEvent && payment.pending && (() => {
      const matches = pendingMatchesLinkIntent(payment.pending, linkedExpenseData);
      if (!matches) {
        return (
          <View className="gap-3">
            <Typography weight="semibold" className="text-rose-400">Operación pendiente incompatible</Typography>
            <Typography>Hay una operación pendiente que no coincide con el gasto vinculado. Debe resolverla desde el historial del vehículo antes de continuar.</Typography>
            <Button title="Ir al historial" variant="outline" onPress={() => router.replace({ pathname: '/vehicles/[id]/history', params: { id: parent } })} />
          </View>
        );
      }
      return (
        <PendingFinancial
          pending={payment.pending}
          busy={mutation.loading}
          retry={() => {
            if (!pendingMatchesLinkIntent(payment.pending, linkedExpenseData)) return;
            void mutation.run(signal => payment.perform('retry', {}, signal), completed);
          }}
          correct={() => {
            if (!pendingMatchesLinkIntent(payment.pending, linkedExpenseData)) return;
            void mutation.run(() => payment.correctRejected(), () => {});
          }}
        />
      );
    })()}
    {!mutation.inaccessible && <>
      {creatingEvent && <View className="gap-3 mb-2">
        <View className="flex-row gap-2">{['data', 'expense'].map((value, index) => <View key={value} className={`h-1 flex-1 rounded-full ${step === value || step === 'expense' ? 'bg-brand-500' : 'bg-white/10'}`} />)}</View>
        <Typography weight="bold">{step === 'data' ? '1. Datos' : '2. Gasto'}</Typography>
        <Typography variant="caption" className="text-gray-400">{step === 'data' ? 'Empieza por el tipo y la fecha. Agrega más información solo si la necesitas.' : 'Decide si este registro tiene un pago asociado.'}</Typography>
      </View>}
      {showingData && <>
        {isEvent ? <>
          {event && <Typography>{financialNote(event)}</Typography>}
          <Button title={`Tipo de registro: ${eventLabels[category]}`} variant="outline" disabled={disabled} onPress={() => setCategoryPicker(true)} accessibilityLabel="Seleccionar tipo de registro" />
          <SelectModal isVisible={categoryPicker && !disabled} title="Tipo de registro" options={(Object.keys(eventLabels) as EventCategory[]).map(value => ({ id: value, label: eventLabels[value] }))} selectedValue={category} onClose={() => setCategoryPicker(false)} onSelect={option => {
            if (!disabled) {
              setCategory(option.id as EventCategory);
            }
            setCategoryPicker(false);
          }} />
          {category === 'purchase' && <Typography variant="caption">Registre la compra aquí. Su uso o instalación se registra por separado como mantenimiento.</Typography>}
        </> : <Input label="Nombre *" value={name} onChangeText={setName} maxLength={100} editable={!disabled} />}
        <CalendarInput value={date} onChange={setDate} optional={!isEvent} disabled={disabled || linkOnly} />
        {(!isEvent || category === 'fuel') && <>
          <Input label={isEvent ? 'Kilometraje (opcional)' : 'Kilometraje objetivo (opcional)'} value={km} onChangeText={setKm} keyboardType="number-pad" editable={!disabled} />
          <Typography variant="caption">{isEvent ? 'Este kilometraje se guarda solo en el historial; no cambia el kilometraje del perfil.' : 'Indique fecha o kilometraje, o ambos. El estado se calcula con el kilometraje manual del perfil y la fecha local del servidor.'}</Typography>
        </>}
        {isEvent && <>
          {category === 'fuel' && <>
            <Input label="Litros (opcional)" value={litersFocused || !liters ? liters : formatLitersDisplay(liters)} onChangeText={setLiters} onFocus={() => setLitersFocused(true)} onBlur={() => setLitersFocused(false)} keyboardType="decimal-pad" editable={!disabled} />
            <Typography variant="caption">
              {event?.liters && !event?.liters_estimated
                ? 'Hasta tres decimales. Se admite coma o punto decimal. No se puede borrar un valor de litros medido; ingrese un nuevo valor o cancele la edición.'
                : event?.liters_estimated
                ? 'Hasta tres decimales. Se admite coma o punto decimal. Si se deja vacío, se conservará el valor estimado actual.'
                : 'Hasta tres decimales. Se admite coma o punto decimal. Si se deja vacío en un registro nuevo elegible, el servidor estimará los litros con el precio configurado y la tasa BCV de la fecha.'}
            </Typography>
            {fuelPriceConfig.loading ? (
              <Typography variant="caption">Cargando configuración de precio…</Typography>
            ) : fuelPriceConfig.error ? (
              <Typography variant="caption" className="text-rose-400">{fuelPriceConfig.error}</Typography>
            ) : !fuelPriceOpen ? (
              <View className="gap-2">
                <Typography variant="caption">
                  {fuelPriceConfig.price
                    ? `Precio configurado: USD ${fuelPriceConfig.price} por litro`
                    : 'No hay precio de combustible configurado. Configure uno para habilitar la estimación automática de litros.'}
                </Typography>
                <Button
                  title={fuelPriceConfig.price ? 'Editar precio de combustible' : 'Configurar precio de combustible'}
                  variant="outline"
                  disabled={disabled}
                  onPress={() => setFuelPriceOpen(true)}
                />
              </View>
            ) : (
              <View className="gap-2">
                <Input
                  label="Precio USD por litro"
                  value={fuelPriceEdit}
                  onChangeText={setFuelPriceEdit}
                  keyboardType="decimal-pad"
                  editable={!disabled && !fuelPriceConfig.loading}
                  placeholder="0.50"
                />
                <View className="flex-row gap-2">
                  <Button
                    title="Guardar"
                    disabled={disabled || fuelPriceConfig.loading}
                    onPress={saveFuelPrice}
                  />
                  <Button
                    title="Cancelar"
                    variant="outline"
                    disabled={fuelPriceConfig.loading}
                    onPress={() => {
                      setFuelPriceOpen(false);
                      setFuelPriceEdit(fuelPriceConfig.price || '');
                    }}
                  />
                </View>
              </View>
            )}
            <Button title={`Tanque\u00a0lleno:\u00a0${tankLabel}`} variant="outline" disabled={disabled} onPress={() => setTankPicker(true)} accessibilityLabel={`Tanque lleno: ${tankValue}`} />
            <SelectModal isVisible={tankPicker && !disabled} title="Tanque lleno" options={[{ id: 'unspecified', label: 'Sin especificar' }, { id: 'true', label: 'Sí' }, { id: 'false', label: 'No' }]} selectedValue={full === null ? 'unspecified' : String(full)} onClose={() => setTankPicker(false)} onSelect={option => {
              if (!disabled) setFull(option.id === 'unspecified' ? null : option.id === 'true');
              setTankPicker(false);
            }} />
          </>}
          <GlassCard intensity="low" className="p-4 gap-3 border border-white/10">
            <View className="flex-row items-center gap-3"><Ionicons name="document-text-outline" size={22} color="#64748b" /><View className="flex-1"><Typography weight="semibold">Detalles del registro</Typography><Typography variant="caption" className="text-gray-400">Opcional · {category === 'fuel' ? 'Descripción, taller y notas' : 'Kilometraje, descripción, taller y notas'}</Typography></View></View>
            <Button title={detailsOpen ? 'Ocultar detalles opcionales' : 'Agregar detalles opcionales'} variant="outline" disabled={disabled} accessibilityState={{ expanded: detailsOpen }} onPress={() => setDetailsOpen(value => !value)} />
          {detailsOpen && <View className="pt-2">
            {category !== 'fuel' && <><Input label="Kilometraje (opcional)" value={km} onChangeText={setKm} keyboardType="number-pad" editable={!disabled} /><Typography variant="caption" className="mb-4">Se guarda en el historial; no cambia el kilometraje del perfil.</Typography></>}
            <Input label="Descripción (opcional)" value={description} onChangeText={setDescription} editable={!disabled} />
            <Input label="Taller (opcional)" value={workshop} onChangeText={setWorkshop} maxLength={200} editable={!disabled} />
            <Input label="Notas (opcional)" value={notes} onChangeText={setNotes} multiline editable={!disabled} />
          </View>}
          </GlassCard>
        </>}
      </>}
      {creatingEvent && step === 'expense' && (
        <>
          {linkedExpenseData && (
            <GlassCard intensity="low" className="p-4 gap-2 border border-brand-500/30">
              <View className="flex-row items-center gap-2">
                <Ionicons name="link-outline" size={20} color="#465fff" />
                <Typography weight="semibold">Gasto vinculado</Typography>
              </View>
              {linkedExpenseData.title && <Typography weight="semibold">{linkedExpenseData.title}</Typography>}
              <Typography variant="caption">
                Fecha: {new Intl.DateTimeFormat('es-ES', { dateStyle: 'long' }).format(new Date(linkedExpenseData.date))}
              </Typography>
              <Typography variant="caption">
                Monto: {formatMoneyAmount(linkedExpenseData.amount, 'USD')}
              </Typography>
            </GlassCard>
          )}
          {!payment.blocked && !linkOnly && <>
            {returnError ? <VehicleFeedback error={returnError} /> : null}
            {returnedExpense && <Button title="Reintentar cargar el gasto creado" variant="outline" disabled={disabled || controller.loading || returnPendingUi} onPress={() => void applyReturnedExpense(returnedExpense)} />}
          </>}
          <FinancialFields
            draft={financial}
            onChange={draft => {
              if (acceptedReturnExpense.current !== null && (draft.mode !== 'existing_expense' || draft.expense !== acceptedReturnExpense.current)) {
                acceptedReturnExpense.current = null;
                setAcceptedReturnExpenseId(null);
              }
              setFinancial(draft);
            }}
            controller={controller}
            rateState={rateState}
            disabled={disabled}
            linkOnly={linkOnly}
            onCreateExpense={linkOnly ? undefined : createExpense}
          />
        </>
      )}
      {creatingEvent && step === 'data' && <Button title="Siguiente" disabled={disabled} onPress={next} />}
      {creatingEvent && step === 'expense' && <Button title="Atrás" variant="outline" disabled={disabled} onPress={() => setStep('data')} />}
      {creatingEvent && step === 'expense' && financial.mode === 'new_expense'
        ? <ExpenseConfirmationButton title="Guardar" loading={mutation.loading} disabled={saveDisabled} onPress={save} />
        : (!creatingEvent || step === 'expense') && <Button title="Guardar" loading={mutation.loading} disabled={saveDisabled} onPress={save} />}
      <Button title="Cancelar y salir" variant="outline" disabled={mutation.loading} onPress={completed} />
    </>}
    </View>
  </KeyboardAvoidingView>;
}
