import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Typography } from '@/components/ui/Typography';
import { DatePickerBottomSheet } from '@/components/ui/DatePickerBottomSheet';
import { SelectModal } from '@/components/ui/SelectModal';
import { VehicleFeedback } from './VehicleScreen';
import { useVehicleRequest } from '@/hooks/useVehicleRequest';
import { parsePurchaseDate, vehicleError } from '@/utils/vehicleProfiles';
import { buildEventPayload, buildTargetPayload, EventCategory, eventLabels, financialNote, MaintenanceTarget, VehicleEvent } from '@/utils/vehicleHistory';
import { vehicleEvents, vehicleTargets } from '@/services/vehicleService';
import { HistoryKind } from '@/services/vehicleHistoryApi';
import { FinancialFields } from './FinancialFields';
import { buildFinancial, FinancialDraft } from '@/utils/vehicleFinance';
import { PendingFinancial } from './PendingFinancial';
import { useVehicleFinancialOperation } from '@/hooks/useVehicleFinancialOperation';
import { useVehicleFinanceResources } from '@/hooks/useVehicleFinanceResources';
import { useVehicleOfficialRate } from '@/hooks/useVehicleOfficialRate';
import { ExpenseConfirmationButton } from '@/components/finance/ExpenseCreationSections';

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
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={optional ? 'Fecha objetivo' : 'Fecha'}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => {
          if (!disabledRef.current) setVisible(true);
        }}
        className={`bg-white/5 border border-white/10 rounded-2xl h-14 px-4 flex-row items-center ${disabled ? 'opacity-50' : ''}`}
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
    </View>
    <DatePickerBottomSheet isVisible={visible && !disabled} value={selected} title="Seleccionar fecha" onClose={() => setVisible(false)} onSelectDate={date => {
      setVisible(false);
      if (disabledRef.current) return;
      onChange(`${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`);
    }} />
  </>;
}

export function HistoryForm({ parent, kind, previous }: { parent: number; kind: HistoryKind; previous?: VehicleEvent | MaintenanceTarget }) {
  const router = useRouter();
  const isEvent = kind === 'events';
  const event = isEvent ? previous as VehicleEvent | undefined : undefined;
  const target = !isEvent ? previous as MaintenanceTarget | undefined : undefined;
  const [category, setCategory] = useState<EventCategory>(event?.category || 'maintenance');
  const [date, setDate] = useState(event?.date || target?.due_date || '');
  const [km, setKm] = useState(String(previous?.odometer_km ?? ''));
  const [name, setName] = useState(target?.name || '');
  const [description, setDescription] = useState(event?.description || '');
  const [notes, setNotes] = useState(event?.notes || '');
  const [workshop, setWorkshop] = useState(event?.workshop || '');
  const [liters, setLiters] = useState(event?.liters || '');
  const [full, setFull] = useState<boolean | null>(event?.full_tank ?? null);
  const [step, setStep] = useState<'data' | 'expense'>('data');
  const [detailsOpen, setDetailsOpen] = useState(Boolean(event && (event.description || event.workshop || event.notes)));
  const [categoryPicker, setCategoryPicker] = useState(false);
  const [tankPicker, setTankPicker] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [financial, setFinancial] = useState<FinancialDraft>({ mode: 'no_cost' });
  const payment = useVehicleFinancialOperation(parent, null, isEvent && !event);
  const mutation = useVehicleRequest();
  const disabled = mutation.loading || payment.blocked;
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
    void mutation.run(async signal => {
      if (isEvent) {
        const payload = createPayload || buildEventPayload(eventFields(), event);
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
  const showingData = !creatingEvent || step === 'data';
  const tankLabel = full === null ? 'Sin especificar' : full ? 'Sí' : 'No';
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View className="gap-3">
    <VehicleFeedback error={mutation.error} />
    <VehicleFeedback error={validationError} />
    {creatingEvent && <VehicleFeedback error={payment.error} loading={payment.pending === undefined && !payment.error} retry={() => void payment.check()} />}
    {creatingEvent && payment.pending && <PendingFinancial pending={payment.pending} busy={mutation.loading} retry={() => void mutation.run(signal => payment.perform('retry', {}, signal), completed)} correct={() => void mutation.run(() => payment.correctRejected(), () => {})} />}
    {!mutation.inaccessible && <>
      {creatingEvent && <Typography weight="bold">{step === 'data' ? '1. Datos' : '2. Gasto'}</Typography>}
      {showingData && <>
        {isEvent ? <>
          {event && <Typography>{financialNote(event)}</Typography>}
          <Button title={`Tipo de registro: ${eventLabels[category]}`} variant="outline" disabled={disabled} onPress={() => setCategoryPicker(true)} accessibilityLabel="Seleccionar tipo de registro" />
          <SelectModal isVisible={categoryPicker && !disabled} title="Tipo de registro" options={(Object.keys(eventLabels) as EventCategory[]).map(value => ({ id: value, label: eventLabels[value] }))} selectedValue={category} onClose={() => setCategoryPicker(false)} onSelect={option => {
            if (!disabled) setCategory(option.id as EventCategory);
            setCategoryPicker(false);
          }} />
          {category === 'purchase' && <Typography variant="caption">Registre la compra aquí. Su uso o instalación se registra por separado como mantenimiento.</Typography>}
        </> : <Input label="Nombre *" value={name} onChangeText={setName} maxLength={100} editable={!disabled} />}
        <CalendarInput value={date} onChange={setDate} optional={!isEvent} disabled={disabled} />
        <Input label={isEvent ? `Kilometraje${category === 'fuel' ? ' *' : ' (opcional)'}` : 'Kilometraje objetivo (opcional)'} value={km} onChangeText={setKm} keyboardType="number-pad" editable={!disabled} />
        <Typography variant="caption">{isEvent ? 'Este kilometraje se guarda solo en el historial; no cambia el kilometraje del perfil.' : 'Indique fecha o kilometraje, o ambos. El estado se calcula con el kilometraje manual del perfil y la fecha local del servidor.'}</Typography>
        {isEvent && <>
          {category === 'fuel' && <>
            <Input label="Litros *" value={liters} onChangeText={setLiters} keyboardType="decimal-pad" editable={!disabled} />
            <Typography variant="caption">Hasta tres decimales. Se admite coma o punto decimal.</Typography>
            <Button title={`Tanque lleno: ${tankLabel}`} variant="outline" disabled={disabled} onPress={() => setTankPicker(true)} accessibilityLabel="Seleccionar estado de tanque lleno" />
            <SelectModal isVisible={tankPicker && !disabled} title="Tanque lleno" options={[{ id: 'unspecified', label: 'Sin especificar' }, { id: 'true', label: 'Sí' }, { id: 'false', label: 'No' }]} selectedValue={full === null ? 'unspecified' : String(full)} onClose={() => setTankPicker(false)} onSelect={option => {
              if (!disabled) setFull(option.id === 'unspecified' ? null : option.id === 'true');
              setTankPicker(false);
            }} />
          </>}
          <Button title={detailsOpen ? 'Ocultar detalles opcionales' : 'Agregar detalles opcionales'} variant="outline" disabled={disabled} accessibilityState={{ expanded: detailsOpen }} onPress={() => setDetailsOpen(value => !value)} />
          {detailsOpen && <>
            <Input label="Descripción (opcional)" value={description} onChangeText={setDescription} editable={!disabled} />
            <Input label="Taller (opcional)" value={workshop} onChangeText={setWorkshop} maxLength={200} editable={!disabled} />
            <Input label="Notas (opcional)" value={notes} onChangeText={setNotes} multiline editable={!disabled} />
          </>}
        </>}
      </>}
      {creatingEvent && step === 'expense' && !payment.blocked && <FinancialFields draft={financial} onChange={setFinancial} controller={controller} rateState={rateState} disabled={disabled} />}
      {creatingEvent && step === 'data' && <Button title="Siguiente" disabled={disabled} onPress={next} />}
      {creatingEvent && step === 'expense' && <Button title="Atrás" variant="outline" disabled={disabled} onPress={() => setStep('data')} />}
      {creatingEvent && step === 'expense' && financial.mode === 'new_expense'
        ? <ExpenseConfirmationButton title="Guardar" loading={mutation.loading} disabled={disabled} onPress={save} />
        : (!creatingEvent || step === 'expense') && <Button title="Guardar" loading={mutation.loading} disabled={disabled} onPress={save} />}
      <Button title="Cancelar y salir" variant="outline" disabled={mutation.loading} onPress={completed} />
    </>}
    </View>
  </KeyboardAvoidingView>;
}
