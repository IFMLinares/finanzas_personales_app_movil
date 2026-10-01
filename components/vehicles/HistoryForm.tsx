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
  const mutation = useVehicleRequest();
  const save = () => void mutation.run(async signal => {
    if (isEvent) {
      const payload = buildEventPayload({ category, date, odometer_km: km, description, notes, workshop, liters, full_tank: full }, event);
      const api = vehicleEvents(parent);
      if (event) { if (Object.keys(payload).length) await api.update(event.id, payload, signal); }
      else await api.create(payload, signal);
    } else {
      const payload = buildTargetPayload({ name, due_date: date, odometer_km: km }, target);
      const api = vehicleTargets(parent);
      if (target) { if (Object.keys(payload).length) await api.update(target.id, payload, signal); }
      else await api.create(payload, signal);
    }
  }, () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: isEvent ? '/vehicles/[id]/history' : '/vehicles/[id]/targets', params: { id: parent } });
  });
  return <View className="gap-3">
    <VehicleFeedback error={mutation.error} />
    {!mutation.inaccessible && <>
      {isEvent ? <>
        <Typography>{event ? financialNote(event) : 'Sin gasto asociado'}</Typography>
        <Typography weight="bold">Tipo de registro *</Typography>
        {(Object.keys(eventLabels) as EventCategory[]).map(value => <Button key={value} title={eventLabels[value]} variant={category === value ? 'primary' : 'outline'} disabled={mutation.loading} onPress={() => setCategory(value)} />)}
        {category === 'purchase' && <Typography variant="caption">Registre la compra aquí. Su uso o instalación se registra por separado como mantenimiento.</Typography>}
      </> : <Input label="Nombre *" value={name} onChangeText={setName} maxLength={100} editable={!mutation.loading} />}
      <CalendarInput value={date} onChange={setDate} optional={!isEvent} disabled={mutation.loading} />
      <Input label={isEvent ? `Kilometraje${category === 'fuel' ? ' *' : ' (opcional)'}` : 'Kilometraje objetivo (opcional)'} value={km} onChangeText={setKm} keyboardType="number-pad" editable={!mutation.loading} />
      <Typography variant="caption">{isEvent ? 'El kilometraje del historial no actualiza el kilometraje manual del perfil.' : 'Indique fecha o kilometraje, o ambos. El estado se calcula con el kilometraje manual del perfil y la fecha local del servidor.'}</Typography>
      {isEvent && <>
        {category === 'fuel' && <>
          <Input label="Litros *" value={liters} onChangeText={setLiters} keyboardType="decimal-pad" editable={!mutation.loading} />
          <Typography variant="caption">Hasta tres decimales. Se admite coma o punto decimal.</Typography>
          <Typography weight="bold">Tanque lleno</Typography>
          {([{ value: null, label: 'Sin especificar' }, { value: true, label: 'Sí' }, { value: false, label: 'No' }] as const).map(option => <Button key={option.label} title={option.label} variant={full === option.value ? 'primary' : 'outline'} disabled={mutation.loading} onPress={() => setFull(option.value)} />)}
        </>}
        <Input label="Descripción (opcional)" value={description} onChangeText={setDescription} editable={!mutation.loading} />
        <Input label="Taller (opcional)" value={workshop} onChangeText={setWorkshop} maxLength={200} editable={!mutation.loading} />
        <Input label="Notas (opcional)" value={notes} onChangeText={setNotes} multiline editable={!mutation.loading} />
      </>}
      <Button title="Guardar" loading={mutation.loading} disabled={mutation.loading} onPress={save} />
    </>}
  </View>;
}
