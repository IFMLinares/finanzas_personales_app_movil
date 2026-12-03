import React from 'react';
import { ActivityIndicator, Alert, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/Button';
import { VehicleFeedback, VehicleScreen } from '@/components/vehicles/VehicleScreen';
import { useVehicleProfile, useVehicleRecentEvents, useVehicleRequest } from '@/hooks/useVehicleRequest';
import { parseVehicleId } from '@/utils/vehicleProfiles';
import { vehicleService } from '@/services/vehicleService';
import { eventLabels, VehicleEvent } from '@/utils/vehicleHistory';
import { formatMoneyAmount } from '@/utils/vehicleFinance';

const quickActions = [
  { label: 'Editar', icon: 'create-outline', pathname: '/vehicles/[id]/edit' },
  { label: 'Actualizar km', icon: 'speedometer-outline', pathname: '/vehicles/[id]/odometer' },
  { label: 'Historial', icon: 'time-outline', pathname: '/vehicles/[id]/history' },
  { label: 'Resumen de gastos', icon: 'pie-chart-outline', pathname: '/vehicles/[id]/summary' },
  { label: 'Próximos mantenimientos', icon: 'construct-outline', pathname: '/vehicles/[id]/targets' },
] as const;

const eventIcons: Record<VehicleEvent['category'], keyof typeof Ionicons.glyphMap> = {
  maintenance: 'build-outline', mechanic_visit: 'construct-outline', purchase: 'cart-outline', cleaning: 'sparkles-outline', fuel: 'water-outline',
};

function recentFinancialText(event: VehicleEvent): string {
  const financial = event.financial;
  if (!financial) return 'Sin gasto';
  if (financial.status === 'unlinked') return 'Gasto desvinculado';
  if (financial.status === 'expense_deleted') return 'Gasto eliminado';
  if (financial.status === 'incompatible_expense') return 'Gasto incompatible';
  if (financial.status === 'linked' && financial.live_expense) {
    const amount = formatMoneyAmount(financial.live_expense.amount, financial.live_expense.currency);
    return amount === 'No disponible' ? 'Gasto vinculado · importe no disponible' : amount;
  }
  return financial.status === 'linked' ? 'Gasto vinculado · importe no disponible' : 'Asociación financiera registrada';
}

function RecentActivity({ id, enabled, refreshKey }: { id: number; enabled: boolean; refreshKey: number }) {
  const router = useRouter();
  const { events, loading, error, refresh } = useVehicleRecentEvents(id, enabled, refreshKey);
  return <View className="gap-3">
    <View className="flex-row items-end justify-between gap-3">
      <View className="flex-1">
        <Typography variant="label" weight="bold">Historial</Typography>
        <Typography variant="h3" weight="bold">Actividad reciente</Typography>
      </View>
      <View className="flex-row gap-3">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Agregar registro" onPress={() => router.push({ pathname: '/vehicles/[id]/history/create', params: { id } })} className="min-h-11 justify-center">
          <Typography variant="caption" weight="bold" className="text-brand-500">Agregar</Typography>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Ver historial completo" onPress={() => router.push({ pathname: '/vehicles/[id]/history', params: { id } })} className="min-h-11 justify-center">
          <Typography variant="caption" weight="bold" className="text-ink-tertiary">Ver todo</Typography>
        </TouchableOpacity>
      </View>
    </View>
    {loading && events === null && <ActivityIndicator accessibilityLabel="Cargando actividad reciente" color="#465fff" />}
    {!!error && <View className="gap-2">
      <Typography accessibilityRole="alert" className="text-rose-400">{error}</Typography>
      <Button title="Reintentar actividad" variant="outline" onPress={refresh} disabled={loading} />
    </View>}
    {events?.length === 0 && !loading && !error && <GlassCard className="p-6 items-center"><Typography className="text-ink-muted">Aún no hay registros recientes.</Typography></GlassCard>}
    {!!events?.length && <GlassCard intensity="medium" className="px-4">
      {events.map((event, index) => <TouchableOpacity
        key={event.id}
        accessibilityRole="button"
        accessibilityLabel={`Ver registro ${eventLabels[event.category]} del ${event.date}`}
        onPress={() => router.push({ pathname: '/vehicles/[id]/history/[recordId]', params: { id, recordId: event.id } })}
        className={`flex-row items-center py-4 min-h-16 ${index !== events.length - 1 ? 'border-b border-white/5' : ''}`}
      >
        <View className="w-11 h-11 rounded-2xl bg-white/5 border border-white/5 items-center justify-center">
          <Ionicons name={eventIcons[event.category]} size={20} color="#94a3b8" />
        </View>
        <View className="flex-1 ml-3 mr-2">
          <Typography weight="bold" numberOfLines={1}>{eventLabels[event.category]}</Typography>
          <Typography variant="caption" numberOfLines={1}>{event.date}{event.description ? ` · ${event.description}` : ''}</Typography>
        </View>
        <View className="items-end max-w-[38%]">
          <Typography variant="caption" weight="bold" numberOfLines={2} className="text-ink-secondary">{recentFinancialText(event)}</Typography>
          <Ionicons name="chevron-forward" size={14} color="#475569" />
        </View>
      </TouchableOpacity>)}
    </GlassCard>}
  </View>;
}

function ProfileDetail({ id }: { id: number }) {
  const router = useRouter();
  const { profile, revision, loading, error, refresh } = useVehicleProfile(id);
  const recentEnabled = !!profile;
  const deletion = useVehicleRequest();
  const confirmDelete = () => Alert.alert(
    'Eliminar vehículo',
    '¿Desea eliminar este perfil? Solo se pueden eliminar vehículos sin historial ni metas de mantenimiento. Esta acción no se puede deshacer.',
    [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Eliminar', style: 'destructive', onPress: () => {
        void deletion.run(signal => vehicleService.remove(id, signal), () => router.replace('/vehicles'));
      } },
    ],
  );

  return (
    <VehicleScreen title="Perfil del vehículo">
      <VehicleFeedback loading={loading} error={error} retry={refresh} />
      <VehicleFeedback error={deletion.error} />
      {profile && !deletion.inaccessible && (
        <>
          <GlassCard className="p-6 gap-3">
            <Typography variant="h3" weight="bold">{profile.brand} {profile.model}</Typography>
            <Typography>Alias: {profile.nickname || 'Sin alias'}</Typography>
            <Typography>Fecha de compra: {profile.purchase_date || 'Sin registrar'}</Typography>
            <Typography weight="bold">Kilometraje actual: {profile.current_odometer_km} km</Typography>
          </GlassCard>
          <RecentActivity id={id} enabled={recentEnabled} refreshKey={revision} />
          <View className="gap-3">
            <Typography variant="label" weight="bold">Acciones rápidas</Typography>
            <View className="flex-row flex-wrap gap-3">
              {quickActions.map(action => <TouchableOpacity
                key={action.label}
                accessibilityRole="button"
                accessibilityLabel={action.label}
                disabled={deletion.loading}
                onPress={() => router.push({ pathname: action.pathname, params: { id } })}
                className="basis-[47%] min-h-16 px-3 py-3 rounded-2xl bg-white/5 border border-white/5 flex-row items-center"
              >
                <Ionicons name={action.icon} size={19} color="#94a3b8" />
                <Typography variant="caption" weight="bold" numberOfLines={2} className="ml-2 flex-1">{action.label}</Typography>
              </TouchableOpacity>)}
            </View>
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Eliminar perfil" disabled={deletion.loading} onPress={confirmDelete} className="self-start min-h-11 justify-center px-2">
            {deletion.loading ? <ActivityIndicator color="#f43f5e" /> : <Typography variant="caption" weight="bold" className="text-rose-400">Eliminar perfil</Typography>}
          </TouchableOpacity>
        </>
      )}
    </VehicleScreen>
  );
}

export default function VehicleDetailRoute() {
  const { id: raw } = useLocalSearchParams<{ id?: string | string[] }>();
  const id = parseVehicleId(raw);
  return id === null
    ? <VehicleScreen title="Vehículo"><VehicleFeedback error="El identificador del vehículo no es válido." /></VehicleScreen>
    : <ProfileDetail key={id} id={id} />;
}
