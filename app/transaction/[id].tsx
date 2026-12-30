import React, { useRef, useState } from 'react';
import { View, ScrollView, TouchableOpacity, ActivityIndicator, Share, Alert } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { SelectModal } from '@/components/ui/SelectModal';
import { useToast } from '@/contexts/ToastContext';
import { useAuth } from '@/contexts/AuthContext';
import { formatCurrency, formatCurrencyWithSymbol } from '@/utils/formatters';
import { beginExpenseLinkEntry } from '@/utils/vehicleExpenseLinkEntry';
import { vehicleService } from '@/services/vehicleService';
import { VehicleProfile } from '@/utils/vehicleProfiles';
import apiClient from '@/api/apiClient';
import ViewShot from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system';
import { Typography } from '@/components/ui/Typography';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { BackgroundAura } from '@/components/ui/BackgroundAura';
import { transactionService } from '@/services/transactionService';
import { visibleBinanceTransactionNotes } from '@/utils/binanceTransactionNotes';

export default function TransactionDetailScreen() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { user } = useAuth();
  const viewShotRef = useRef<any>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showVehiclePicker, setShowVehiclePicker] = useState(false);
  const [vehicles, setVehicles] = useState<VehicleProfile[]>([]);
  const [linkingError, setLinkingError] = useState<string | null>(null);

  const { data: tx, isLoading } = useQuery({
    queryKey: ['transaction', id],
    queryFn: () => transactionService.getTransactionById(id as string),
  });

  const deleteMutation = useMutation({
    mutationFn: () => transactionService.deleteTransaction(id as string),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['recentTransactions'] });
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['dashboardSummary'] });
      showToast({ message: 'Transacción eliminada correctamente', type: 'success' });
      router.back();
    },
    onError: () => {
      showToast({ message: 'Error al eliminar la transacción', type: 'error' });
    }
  });

  const getTransactionLabel = (type: string) => {
    switch (type) {
      case 'IN': return { title: 'Ingreso Recibido', color: '#10b981', icon: 'arrow-down-circle' };
      case 'EX': return { title: 'Gasto Realizado', color: '#f43f5e', icon: 'arrow-up-circle' };
      case 'TR': return { title: 'Transferencia', color: '#3b82f6', icon: 'swap-horizontal' };
      default: return { title: 'Transacción', color: '#64748b', icon: 'help-circle' };
    }
  };

  const formatCurrency = (amount: number | string) => {
    return new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(typeof amount === 'string' ? parseFloat(amount) : amount);
  };

  const handleShare = async () => {
    if (!tx || !viewShotRef.current) return;
    try {
      // Intentar primero compartir imagen (ticket profesional)
      const uri = await viewShotRef.current.capture();
      const isSharingAvailable = await Sharing.isAvailableAsync();
      
      if (isSharingAvailable) {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle: 'Compartir Ticket Digital',
          UTI: 'public.png'
        });
      } else {
        // Fallback a texto si sharing no está disponible
        await Share.share({
          message: `${tx.title || 'Movimiento'}: ${tx.account_detail?.currency_detail?.symbol || '$'} ${tx.amount} en ${tx.account_detail?.name || 'Cuenta'}.`,
        });
      }
    } catch (error) {
      console.error('Error al compartir:', error);
      Alert.alert('Error', 'No se pudo generar la imagen del ticket.');
    }
  };

  // Check if expense is eligible for vehicle linking using domain validation
  const isEligibleForLinking = () => {
    if (!tx) return false;

    // Basic eligibility checks
    if (tx.type !== 'EX') return false;
    if (tx.destination_account || tx.destination_amount || tx.exchange_rate) return false;

    // Check account currency is USD or VES
    const accountCurrency = tx.account_detail?.currency_detail?.code;
    if (accountCurrency !== 'USD' && accountCurrency !== 'VES') return false;

    // Check amount is valid
    const amount = String(tx.amount);
    if (!/^\d+(\.\d+)?$/.test(amount)) return false;

    return true;
  };

  // Open vehicle picker for linking
  const handleLinkToVehicle = async () => {
    setLinkingError(null);
    setShowVehiclePicker(true);
    try {
      const response = await vehicleService.list();
      setVehicles(response.results);
    } catch (error) {
      setLinkingError('No se pudieron cargar los vehículos. Intente nuevamente.');
      setShowVehiclePicker(false);
    }
  };

  // Handle vehicle selection and navigate with scope validation
  const handleVehicleSelected = (vehicle: VehicleProfile) => {
    setShowVehiclePicker(false);
    if (!user || !tx) return;

    // Validate scope: ensure transaction is still eligible and data hasn't changed
    if (!isEligibleForLinking()) {
      setLinkingError('El gasto ya no es elegible para vincular. Verifique que sea un gasto real con categoría y monto válidos.');
      return;
    }

    // Validate account ID exists
    if (!tx.account_detail?.id) {
      setLinkingError('El gasto no tiene una cuenta asociada válida.');
      return;
    }

    try {
      const serverOrigin = apiClient.defaults.baseURL || '';
      const expense = {
        id: tx.id,
        type: tx.type,
        amount: String(tx.amount),
        account: tx.account_detail.id,
        category: tx.category_detail?.id,
        date: tx.date,
        title: tx.title,
      };
      const token = beginExpenseLinkEntry(user.id, vehicle.id, serverOrigin, expense);
      router.push({
        pathname: '/vehicles/[id]/history/create',
        params: { id: vehicle.id, linkToken: token }
      });
    } catch (error) {
      setLinkingError('No se pudo iniciar el vínculo. Verifique los datos del gasto.');
    }
  };

  if (isLoading) {
    return (
      <View className="flex-1 bg-gray-950 items-center justify-center">
        <ActivityIndicator size="large" color="#465fff" />
      </View>
    );
  }

  if (!tx) {
    return (
      <View className="flex-1 bg-gray-950 items-center justify-center p-6">
        <Typography className="text-white text-center">No se pudo cargar la transacción</Typography>
        <TouchableOpacity onPress={() => router.back()} className="mt-4 bg-white/10 px-6 py-2 rounded-xl">
          <Typography className="text-white">Regresar</Typography>
        </TouchableOpacity>
      </View>
    );
  }

  const config = getTransactionLabel(tx.type);
  const visibleNotes = visibleBinanceTransactionNotes(tx.notes);

  return (
    <SafeAreaView className="flex-1 bg-gray-950">
      <BackgroundAura 
        color={config.color} 
        size={500} 
        opacity={0.15} 
        top={-150}
        right={-100}
      />

      <View className="px-6 flex-row justify-between items-center py-4">
        <TouchableOpacity 
          onPress={() => router.back()}
          className="w-10 h-10 rounded-full bg-white/5 items-center justify-center border border-white/10"
        >
          <Ionicons name="chevron-back" size={24} color="white" />
        </TouchableOpacity>
        <Typography variant="h3" weight="bold" className="text-white">Detalle</Typography>
        <TouchableOpacity 
          onPress={handleShare}
          className="w-10 h-10 rounded-full bg-white/5 items-center justify-center border border-white/10"
        >
          <Ionicons name="share-outline" size={22} color="white" />
        </TouchableOpacity>
      </View>

      <ScrollView className="flex-1 px-6 pt-10" showsVerticalScrollIndicator={false}>
        {/* Digital Ticket Container */}
        <ViewShot ref={viewShotRef} options={{ format: 'png', quality: 0.9 }}>
          <View className="bg-white rounded-3xl overflow-hidden p-0">
            <View className="p-8 items-center border-b border-gray-100 border-dashed">
              <View 
                className="w-16 h-16 rounded-full items-center justify-center mb-4"
                style={{ backgroundColor: `${config.color}15` }}
              >
                <Ionicons name={config.icon as any} size={32} color={config.color} />
              </View>
              
              <Typography variant="caption" weight="bold" style={{ color: config.color }} className="uppercase tracking-widest mb-4">
                {config.title}
              </Typography>

              {tx.title && (
                <Typography variant="h3" weight="bold" className="text-gray-900 text-center mb-2 px-4" style={{ fontSize: 24 }}>
                  {tx.title}
                </Typography>
              )}
              
              <View className="flex-row items-center justify-center mb-2">
                <Typography weight="bold" className="text-gray-900 text-5xl" style={{ fontFamily: 'monospace' }}>
                  {formatCurrencyWithSymbol(tx.amount, tx.account_detail?.currency_detail?.symbol)}
                </Typography>
              </View>
              
              <Typography variant="caption" className="text-gray-400 italic">
                ID: TX-{tx.id.toString().padStart(6, '0')}
              </Typography>
            </View>

            <View className="p-8 pb-10">
              <View className="flex-row justify-between mb-6">
                <View className="flex-1">
                  <Typography variant="caption" className="text-gray-400 mb-1">FECHA</Typography>
                  <Typography weight="semibold" className="text-gray-800">
                    {new Intl.DateTimeFormat('es-ES', { dateStyle: 'long' }).format(new Date(tx.date))}
                  </Typography>
                </View>
                <View className="flex-1 items-end">
                  <Typography variant="caption" className="text-gray-400 mb-1">CUENTA</Typography>
                  <Typography weight="semibold" className="text-gray-800">{tx.account_detail?.name || '-'}</Typography>
                </View>
              </View>

              <View className="flex-row justify-between mb-6">
                <View className="flex-1">
                  <Typography variant="caption" className="text-gray-400 mb-1">CATEGORÍA</Typography>
                  <Typography weight="semibold" className="text-gray-800">{tx.category_detail?.name || 'Sin categoría'}</Typography>
                </View>
                <View className="flex-1 items-end">
                  <Typography variant="caption" className="text-gray-400 mb-1">ESTADO</Typography>
                  <View className="bg-emerald-50 px-2 py-0.5 rounded-md flex-row items-center">
                    <View className="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5" />
                    <Typography variant="caption" weight="bold" className="text-emerald-600">Completada</Typography>
                  </View>
                </View>
              </View>

              {tx.type === 'TR' && (
                <View className="bg-blue-50/50 p-4 rounded-2xl mb-6 border border-blue-100 border-dashed">
                  <View className="flex-row items-center justify-between">
                    <View className="flex-1">
                      <Typography variant="caption" className="text-blue-400">PARA</Typography>
                      <Typography weight="bold" className="text-blue-900" numberOfLines={1}>{tx.destination_account_detail?.name || 'Otra cuenta'}</Typography>
                    </View>
                    <Ionicons name="arrow-forward" size={16} color="#3b82f6" className="mx-2" />
                    <View className="items-end flex-1">
                      <Typography variant="caption" className="text-blue-400">RECIBIDO</Typography>
                      <Typography weight="bold" className="text-blue-900">
                        {tx.destination_account_detail?.currency_detail?.symbol || '$'} {formatCurrency(tx.destination_amount || tx.amount)}
                      </Typography>
                    </View>
                  </View>
                </View>
              )}

              <View className="mb-8">
                <Typography variant="caption" className="text-gray-400 mb-1">NOTAS</Typography>
                <Typography className="text-gray-700 leading-5">
                  {visibleNotes || 'Ninguna descripción adjunta a este movimiento.'}
                </Typography>
              </View>

              {/* Perforated Divider */}
              <View className="flex-row justify-between items-center overflow-hidden h-6 mb-4">
                {Array.from({ length: 15 }).map((_, i) => (
                  <View key={i} className="w-3 h-3 rounded-full bg-gray-950 mx-1" />
                ))}
              </View>

              <View className="items-center">
                <Typography variant="caption" className="text-gray-300 italic uppercase tracking-widest text-[8px]" weight="bold">
                  Finanzas App • Digital Receipt
                </Typography>
              </View>
            </View>
          </View>
        </ViewShot>

        <View className="flex-row gap-3 mt-8 mb-4">
          <TouchableOpacity 
            className="flex-1 bg-white/5 border border-white/10 p-4 rounded-2xl flex-row items-center justify-center"
            onPress={() => router.push(`/transaction/new?id=${id}` as any)}
          >
            <Ionicons name="create-outline" size={20} color="#60a5fa" />
            <Typography className="text-blue-400 ml-2" weight="bold">Editar</Typography>
          </TouchableOpacity>

          <TouchableOpacity 
            className="flex-1 bg-rose-500/10 border border-rose-500/20 p-4 rounded-2xl flex-row items-center justify-center"
            onPress={() => setShowDeleteConfirm(true)}
          >
            <Ionicons name="trash-outline" size={20} color="#f43f5e" />
            <Typography className="text-rose-500 ml-2" weight="bold">Eliminar</Typography>
          </TouchableOpacity>
        </View>

        {isEligibleForLinking() && (
          <View className="mt-4 mb-20">
            <Button
              title="Vincular a vehículo"
              variant="outline"
              onPress={handleLinkToVehicle}
              style={{ borderColor: '#465fff', borderWidth: 1 }}
            />
          </View>
        )}

        {linkingError && (
          <View className="bg-rose-500/10 border border-rose-500/20 p-4 rounded-2xl mb-20">
            <Typography className="text-rose-500 text-center">{linkingError}</Typography>
          </View>
        )}
      </ScrollView>

      <ConfirmModal
        isVisible={showDeleteConfirm}
        title="Eliminar Movimiento"
        description="¿Estás seguro de que deseas borrar este registro? Esta acción no se puede deshacer y afectará el saldo de tus cuentas."
        confirmText="Sí, eliminar"
        type="danger"
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={() => {
          setShowDeleteConfirm(false);
          deleteMutation.mutate();
        }}
      />

      <SelectModal
        isVisible={showVehiclePicker}
        title="Seleccionar vehículo"
        options={vehicles.map(v => ({
          id: v.id,
          label: v.nickname ? `${v.nickname} (${v.brand} ${v.model})` : `${v.brand} ${v.model}`
        }))}
        onClose={() => setShowVehiclePicker(false)}
        onSelect={(option) => {
          const vehicle = vehicles.find(v => v.id === option.id);
          if (vehicle) handleVehicleSelected(vehicle);
        }}
      />
    </SafeAreaView>
  );
}
