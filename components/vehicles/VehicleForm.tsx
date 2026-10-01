import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Typography } from '@/components/ui/Typography';
import { VehicleFeedback, VehicleScreen } from './VehicleScreen';
import { useVehicleProfile, useVehicleRequest } from '@/hooks/useVehicleRequest';
import { buildProfilePayload, VehicleProfile } from '@/utils/vehicleProfiles';
import { vehicleService } from '@/services/vehicleService';

export function VehicleForm({ profile, odometerOnly = false }: { profile?: VehicleProfile; odometerOnly?: boolean }) {
  const router = useRouter();
  const [brand, setBrand] = useState(profile?.brand || '');
  const [model, setModel] = useState(profile?.model || '');
  const [nickname, setNickname] = useState(profile?.nickname || '');
  const [purchaseDate, setPurchaseDate] = useState(profile?.purchase_date || '');
  const [kilometers, setKilometers] = useState(String(profile?.current_odometer_km ?? 0));
  const { run, loading, error, inaccessible } = useVehicleRequest();

  const save = () => {
    void run(async signal => {
      const fields = odometerOnly
        ? { current_odometer_km: kilometers }
        : { brand, model, nickname, purchase_date: purchaseDate, ...(!profile ? { current_odometer_km: kilometers } : {}) };
      const payload = buildProfilePayload(fields, profile);
      if (profile) {
        if (Object.keys(payload).length) await vehicleService.update(profile.id, payload, signal);
        return profile.id;
      }
      const created = await vehicleService.create(payload, signal);
      return created.id;
    }, id => {
      if (profile && router.canGoBack()) router.back();
      else router.replace({ pathname: '/vehicles/[id]', params: { id } });
    });
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View className="gap-3">
        <VehicleFeedback error={error} />
        {!inaccessible && (
          <>
            {!odometerOnly && (
              <>
                <Input label="Marca *" accessibilityLabel="Marca obligatoria" placeholder="Ej.: Bera" value={brand} onChangeText={setBrand} maxLength={100} editable={!loading} />
                <Input label="Modelo *" accessibilityLabel="Modelo obligatorio" placeholder="Ej.: BR200" value={model} onChangeText={setModel} maxLength={100} editable={!loading} />
                <Input label="Alias (opcional)" accessibilityLabel="Alias opcional" value={nickname} onChangeText={setNickname} maxLength={100} editable={!loading} />
                <Input label="Fecha de compra (opcional)" accessibilityLabel="Fecha de compra, año mes día" placeholder="AAAA-MM-DD" value={purchaseDate} onChangeText={setPurchaseDate} autoCapitalize="none" autoCorrect={false} editable={!loading} />
                <Typography variant="caption">Deje la fecha vacía si no la conoce. Se conserva como fecha de calendario, sin conversión de zona horaria.</Typography>
              </>
            )}
            {(odometerOnly || !profile) && (
              <>
                {profile && <Typography>Kilometraje actual: {profile.current_odometer_km} km</Typography>}
                <Input label="Kilometraje (km) *" accessibilityLabel="Kilometraje entero en kilómetros" value={kilometers} onChangeText={setKilometers} keyboardType="number-pad" editable={!loading} />
                <Typography variant="caption">Ingrese un entero entre 0 y 2147483647. Puede corregir el valor a uno menor. Este registro es manual y no crea gastos ni historial.</Typography>
              </>
            )}
            <Button title={odometerOnly ? 'Guardar kilometraje' : 'Guardar perfil'} loading={loading} disabled={loading} onPress={save} />
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

export function ExistingVehicleForm({ id, odometerOnly = false }: { id: number; odometerOnly?: boolean }) {
  const { profile, error, loading, refresh } = useVehicleProfile(id);
  return (
    <VehicleScreen title={odometerOnly ? 'Kilometraje manual' : 'Editar vehículo'}>
      <VehicleFeedback loading={loading} error={error} retry={refresh} />
      {profile && <VehicleForm profile={profile} odometerOnly={odometerOnly} />}
    </VehicleScreen>
  );
}
