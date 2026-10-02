import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, TouchableOpacity } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import { VehicleFeedback, VehicleScreen } from './VehicleScreen';
import { HistoryForm } from './HistoryForm';
import { FinancialDetail } from './FinancialDetail';
import { useVehicleProfile, useVehicleRequest } from '@/hooks/useVehicleRequest';
import { parseVehicleId } from '@/utils/vehicleProfiles';
import { eventLabels, financialNote, MaintenanceTarget, targetStatus, VehicleEvent } from '@/utils/vehicleHistory';
import { HistoryKind, HistoryPage } from '@/services/vehicleHistoryApi';
import { vehicleEvents, vehicleTargets } from '@/services/vehicleService';

type RecordItem = VehicleEvent | MaintenanceTarget;
type Mode = 'list' | 'create' | 'detail' | 'edit';
function useHistoryApi(parent: number, kind: HistoryKind) {
  return useMemo(() => kind === 'events' ? vehicleEvents(parent) : vehicleTargets(parent), [parent, kind]);
}
function RecordContent({ item }: { item: RecordItem }) {
  if ('category' in item) return <>
    <Typography weight="bold">{eventLabels[item.category]}</Typography>
    <Typography>Fecha: {item.date}</Typography>
    <Typography>Kilometraje: {item.odometer_km === null ? 'Sin registrar' : `${item.odometer_km} km`}</Typography>
    {!!item.description && <Typography>{item.description}</Typography>}
    {!!item.workshop && <Typography>Taller: {item.workshop}</Typography>}
    {!!item.notes && <Typography>Notas: {item.notes}</Typography>}
    {item.category === 'fuel' && <Typography>{item.liters} litros · Tanque lleno: {item.full_tank === null ? 'Sin especificar' : item.full_tank ? 'Sí' : 'No'}</Typography>}
    <Typography variant="caption">{financialNote(item)}</Typography>
  </>;
  return <>
    <Typography weight="bold">{item.name}</Typography>
    <Typography>Fecha objetivo: {item.due_date || 'Sin especificar'}</Typography>
    <Typography>Kilometraje objetivo: {item.odometer_km === null ? 'Sin especificar' : `${item.odometer_km} km`}</Typography>
    <Typography>{targetStatus(item)}</Typography>
  </>;
}

function CompactHistoryRow({ item }: { item: VehicleEvent }) {
  const shortFinancialStatus = financialNote(item).split('.')[0];
  return <GlassCard className="p-4 gap-1">
    <Typography weight="bold">{eventLabels[item.category]} · {item.date}</Typography>
    <Typography variant="caption">{item.odometer_km === null ? 'Sin kilometraje' : `${item.odometer_km} km`} · {shortFinancialStatus}</Typography>
    {!!item.description && <Typography numberOfLines={1}>{item.description}</Typography>}
    <Typography variant="caption" accessibilityElementsHidden>›</Typography>
  </GlassCard>;
}

function HistoryList({ parent, kind }: { parent: number; kind: HistoryKind }) {
  const router = useRouter();
  const api = useHistoryApi(parent, kind);
  const [page, setPage] = useState<HistoryPage<RecordItem> | null>(null);
  const seen = useRef(new Set<string>());
  const [failedNext, setFailedNext] = useState<string | undefined>();
  const { run, reset, loading, error, inaccessible } = useVehicleRequest();
  const load = useCallback((next?: string) => {
    setFailedNext(next);
    void run<HistoryPage<RecordItem>>(signal => api.list(next, signal), result => {
      seen.current.add(next || `/vehicles/${parent}/${kind}/`);
      setPage(previous => ({ ...result,
        next: result.next && !seen.current.has(result.next) ? result.next : null,
        results: next && previous ? Array.from(new Map([...previous.results, ...result.results].map(item => [item.id, item])).values()) : result.results,
      }));
    });
  }, [api, kind, parent, run]);
  const refresh = useCallback(() => {
    reset();
    seen.current.clear();
    setPage(null);
    load();
  }, [load, reset]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  const isEvent = kind === 'events';
  return <VehicleScreen title={isEvent ? 'Historial' : 'Próximos mantenimientos'} refreshControl={<RefreshControl refreshing={loading && !page} onRefresh={refresh} />}>
    {!inaccessible && <Button title={isEvent ? 'Agregar registro' : 'Agregar mantenimiento'} disabled={loading} onPress={() => router.push({ pathname: isEvent ? '/vehicles/[id]/history/create' : '/vehicles/[id]/targets/create', params: { id: parent } })} />}
    {!isEvent && <Typography variant="caption">Estado calculado por el servidor con el kilometraje manual del perfil y su fecha local. No genera notificaciones ni repetición automática.</Typography>}
    <VehicleFeedback loading={loading} error={error} retry={inaccessible ? refresh : () => load(failedNext)} />
    {!inaccessible && <>
      {page?.results.length === 0 && !loading && !error && <Typography>{isEvent ? 'Aún no hay registros en el historial.' : 'Aún no hay mantenimientos programados.'}</Typography>}
      {page?.results.map(item => <TouchableOpacity key={item.id} accessibilityRole="button" accessibilityLabel={isEvent ? `Ver ${eventLabels[(item as VehicleEvent).category]} del ${(item as VehicleEvent).date}` : `Ver mantenimiento ${(item as MaintenanceTarget).name}`} onPress={() => router.push({ pathname: isEvent ? '/vehicles/[id]/history/[recordId]' : '/vehicles/[id]/targets/[recordId]', params: { id: parent, recordId: item.id } })}>
        {isEvent ? <CompactHistoryRow item={item as VehicleEvent} /> : <GlassCard className="p-5 gap-2"><RecordContent item={item} /></GlassCard>}
      </TouchableOpacity>)}
      {page?.next && !error && <Button title="Cargar más" variant="outline" disabled={loading} onPress={() => load(page.next!)} />}
    </>}
    <Button title="Actualizar lista" variant="outline" disabled={loading} onPress={refresh} />
  </VehicleScreen>;
}

function ExistingRecord({ parent, kind, recordId, edit }: { parent: number; kind: HistoryKind; recordId: number; edit: boolean }) {
  const router = useRouter();
  const api = useHistoryApi(parent, kind);
  const [item, setItem] = useState<RecordItem | null>(null);
  // One request gate owns read, refresh and delete; refresh cannot race a mutation.
  const { run, reset, loading, error, inaccessible } = useVehicleRequest();
  const refresh = useCallback(() => {
    reset();
    setItem(null);
    void run(signal => api.get(recordId, signal), setItem);
  }, [api, recordId, run, reset]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  const isEvent = kind === 'events';
  const confirmDelete = () => Alert.alert('Eliminar registro', isEvent
    ? '¿Desea eliminar este registro? Eliminar el historial no elimina su gasto ni modifica saldos. Solo una acción explícita en Finanzas cancela el gasto.'
    : '¿Desea eliminar este objetivo de mantenimiento? Esta acción no se puede deshacer.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Eliminar', style: 'destructive', onPress: () => void run(signal => api.remove(recordId, signal), () => router.replace({ pathname: isEvent ? '/vehicles/[id]/history' : '/vehicles/[id]/targets', params: { id: parent } })) },
  ]);
  return <VehicleScreen title={edit ? 'Editar registro' : isEvent ? 'Detalle del historial' : 'Objetivo de mantenimiento'}>
    <VehicleFeedback loading={loading} error={error} retry={!item ? refresh : undefined} />
    {item && !inaccessible && (edit ? <HistoryForm parent={parent} kind={kind} previous={item} /> : <>
      <GlassCard className="p-5 gap-2"><RecordContent item={item} /></GlassCard>
      {isEvent && <FinancialDetail key={item.id} event={item as VehicleEvent} onChange={setItem} />}
      <Button title="Editar" disabled={loading} onPress={() => router.push({ pathname: isEvent ? '/vehicles/[id]/history/[recordId]/edit' : '/vehicles/[id]/targets/[recordId]/edit', params: { id: parent, recordId } })} />
      <Button title="Eliminar" variant="outline" loading={loading} disabled={loading} onPress={confirmDelete} />
    </>)}
  </VehicleScreen>;
}

function CreateRecord({ parent, kind }: { parent: number; kind: HistoryKind }) {
  const { profile, loading, error, refresh } = useVehicleProfile(parent);
  return <VehicleScreen title={kind === 'events' ? 'Agregar registro' : 'Agregar mantenimiento'}>
    <VehicleFeedback loading={loading} error={error} retry={refresh} />
    {profile && <HistoryForm parent={parent} kind={kind} />}
  </VehicleScreen>;
}

export function HistoryRoute({ kind, mode }: { kind: HistoryKind; mode: Mode }) {
  const params = useLocalSearchParams<{ id?: string | string[]; recordId?: string | string[] }>();
  const parent = parseVehicleId(params.id);
  const recordId = parseVehicleId(params.recordId);
  if (parent === null || ((mode === 'detail' || mode === 'edit') && recordId === null)) {
    return <VehicleScreen title="Vehículo"><VehicleFeedback error="El identificador del vehículo o del registro no es válido." /></VehicleScreen>;
  }
  const key = `${parent}/${kind}/${recordId}/${mode}`;
  if (mode === 'list') return <HistoryList key={key} parent={parent} kind={kind} />;
  if (mode === 'create') return <CreateRecord key={key} parent={parent} kind={kind} />;
  return <ExistingRecord key={key} parent={parent} kind={kind} recordId={recordId!} edit={mode === 'edit'} />;
}
