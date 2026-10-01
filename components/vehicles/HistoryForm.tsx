import React, { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Typography } from '@/components/ui/Typography';
import { DatePickerBottomSheet } from '@/components/ui/DatePickerBottomSheet';
import { VehicleFeedback } from './VehicleScreen';
import { useVehicleRequest } from '@/hooks/useVehicleRequest';
import { parsePurchaseDate } from '@/utils/vehicleProfiles';
import { buildEventPayload, buildTargetPayload, EventCategory, eventLabels, financialNote, MaintenanceTarget, VehicleEvent } from '@/utils/vehicleHistory';
import { vehicleEvents, vehicleTargets } from '@/services/vehicleService';
import { HistoryKind } from '@/services/vehicleHistoryApi';
import { FinancialDraft, FinancialFields } from './FinancialFields';
import { PendingFinancial } from './PendingFinancial';
import { buildFinancial, FinanceResources } from '@/utils/vehicleFinance';
import { useVehicleFinancialOperation } from '@/hooks/useVehicleFinancialOperation';

function CalendarInput({ value, onChange, optional, disabled }: { value: string; onChange: (value: string) => void; optional?: boolean; disabled: boolean }) {
  const [visible, setVisible] = useState(false);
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
    <Input label={optional ? 'Fecha objetivo (opcional)' : 'Fecha *'} placeholder="AAAA-MM-DD" value={value} onChangeText={onChange} editable={!disabled} autoCapitalize="none" />
    <Button title="Seleccionar fecha" variant="outline" disabled={disabled} onPress={() => setVisible(true)} />
    <DatePickerBottomSheet isVisible={visible} value={selected} title="Seleccionar fecha" onClose={() => setVisible(false)} onSelectDate={date => {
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
  const [financial, setFinancial] = useState<FinancialDraft>({ mode: 'no_cost' });
  const [resources, setResources] = useState<FinanceResources>({ accounts: [], categories: [] });
  const payment = useVehicleFinancialOperation(parent, null, isEvent && !event);
  const mutation = useVehicleRequest();
  const disabled = mutation.loading || payment.blocked;
  const completed = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: isEvent ? '/vehicles/[id]/history' : '/vehicles/[id]/targets', params: { id: parent } });
  };
  const save = () => void mutation.run(async signal => {
    if (isEvent) {
      const payload = buildEventPayload({ category, date, odometer_km: km, description, notes, workshop, liters, full_tank: full }, event);
      const api = vehicleEvents(parent);
      if (event) { if (Object.keys(payload).length) await api.update(event.id, payload, signal); }
      else {
        await payment.ensureNoPending();
        payload.financial = buildFinancial(financial, resources);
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
  return <View className="gap-3">
    <VehicleFeedback error={mutation.error} />
    {isEvent && !event && <VehicleFeedback error={payment.error} loading={payment.pending === undefined && !payment.error} retry={() => void payment.check()} />}
    {isEvent && !event && payment.pending && <PendingFinancial pending={payment.pending} busy={mutation.loading} retry={() => void mutation.run(signal => payment.perform('retry', {}, signal), completed)} correct={() => void mutation.run(() => payment.correctRejected(), () => {})} />}
    {!mutation.inaccessible && <>
      {isEvent && !event && !payment.blocked && <FinancialFields parent={parent} draft={financial} onChange={setFinancial} onResources={setResources} disabled={disabled} />}
      {isEvent ? <>
        <Typography>{event ? financialNote(event) : 'Sin gasto asociado'}</Typography>
        <Typography weight="bold">Tipo de registro *</Typography>
        {(Object.keys(eventLabels) as EventCategory[]).map(value => <Button key={value} title={eventLabels[value]} variant={category === value ? 'primary' : 'outline'} disabled={disabled} onPress={() => setCategory(value)} />)}
        {category === 'purchase' && <Typography variant="caption">Registre la compra aquí. Su uso o instalación se registra por separado como mantenimiento.</Typography>}
      </> : <Input label="Nombre *" value={name} onChangeText={setName} maxLength={100} editable={!disabled} />}
      <CalendarInput value={date} onChange={setDate} optional={!isEvent} disabled={disabled} />
      <Input label={isEvent ? `Kilometraje${category === 'fuel' ? ' *' : ' (opcional)'}` : 'Kilometraje objetivo (opcional)'} value={km} onChangeText={setKm} keyboardType="number-pad" editable={!disabled} />
      <Typography variant="caption">{isEvent ? 'El kilometraje del historial no actualiza el kilometraje manual del perfil.' : 'Indique fecha o kilometraje, o ambos. El estado se calcula con el kilometraje manual del perfil y la fecha local del servidor.'}</Typography>
      {isEvent && <>
        {category === 'fuel' && <>
          <Input label="Litros *" value={liters} onChangeText={setLiters} keyboardType="decimal-pad" editable={!disabled} />
          <Typography variant="caption">Hasta tres decimales. Se admite coma o punto decimal.</Typography>
          <Typography weight="bold">Tanque lleno</Typography>
          {([{ value: null, label: 'Sin especificar' }, { value: true, label: 'Sí' }, { value: false, label: 'No' }] as const).map(option => <Button key={option.label} title={option.label} variant={full === option.value ? 'primary' : 'outline'} disabled={disabled} onPress={() => setFull(option.value)} />)}
        </>}
        <Input label="Descripción (opcional)" value={description} onChangeText={setDescription} editable={!disabled} />
        <Input label="Taller (opcional)" value={workshop} onChangeText={setWorkshop} maxLength={200} editable={!disabled} />
        <Input label="Notas (opcional)" value={notes} onChangeText={setNotes} multiline editable={!disabled} />
      </>}
      <Button title="Guardar" loading={mutation.loading} disabled={disabled} onPress={save} />
      <Button title="Cancelar y salir" variant="outline" disabled={mutation.loading} onPress={completed} />
    </>}
  </View>;
}
