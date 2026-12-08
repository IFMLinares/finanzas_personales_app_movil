import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import type { BinanceHttpPermission } from '@/services/binanceService';

interface Props {
  accountId: string;
  serverUrl: string;
  disabled?: boolean;
  onPermissionChange: (permission: BinanceHttpPermission | null) => void;
  purpose?: 'verification' | 'movement_preview' | 'history_preview';
  warningText?: string;
}

export function BinanceHttpPermissionControl({ accountId, serverUrl, disabled = false, onPermissionChange, purpose = 'verification', warningText }: Props) {
  const scope = JSON.stringify([accountId, serverUrl, purpose]);
  const [permission, setPermission] = useState({ scope, enabled: false });
  const activeScope = useRef<string | null>(null);
  const generation = useRef(0);
  const enabled = permission.scope === scope && permission.enabled;

  const revoke = useCallback(() => {
    generation.current += 1;
    activeScope.current = null;
    onPermissionChange(null);
  }, [onPermissionChange]);

  useEffect(() => revoke, [revoke]);

  useFocusEffect(useCallback(() => {
    generation.current += 1;
    activeScope.current = scope;
    onPermissionChange(null);
    setPermission({ scope, enabled: false });
    return revoke;
  }, [scope, onPermissionChange, revoke]));

  const changePermission = (allow: boolean) => {
    if (activeScope.current !== scope) return;
    if (!allow) {
      onPermissionChange(null);
      setPermission({ scope, enabled: false });
      return;
    }
    if (disabled) return;
    const requestedGeneration = generation.current;
    Alert.alert(
      '¿Permitir HTTP para esta prueba?',
       warningText || (purpose === 'verification'
         ? `La clave de API se enviará a ${serverUrl} sin HTTPS. Una URL no verifica que Tailscale esté activo: usa este permiso solo si comprobaste que ambos equipos están conectados a tu red privada. Se aplica únicamente a esta cuenta y servidor, y se desactiva al salir de la pantalla.`
         : purpose === 'history_preview'
           ? `Los movimientos de esta cuenta de Binance se consultarán desde Historial sin HTTPS. Se usa tu sesión de la app, no tus claves de API. El permiso solo se aplica a esta cuenta, este servidor y esta sesión de Historial, y se desactiva al salir.`
           : `Los datos financieros de Binance se enviarán a ${serverUrl} sin HTTPS. No se enviará ninguna clave de API desde este dispositivo. Una URL no verifica que Tailscale esté activo; confirma tu red privada. El permiso solo se aplica a esta cuenta, servidor y vista previa, y se desactiva al salir.`),
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Permitir HTTP', style: 'destructive', onPress: () => {
            if (activeScope.current !== scope || generation.current !== requestedGeneration) return;
            onPermissionChange(purpose === 'verification'
              ? { accountId, serverUrl }
              : { accountId, serverUrl, purpose });
            setPermission({ scope, enabled: true });
          },
        },
      ]
    );
  };

  if (!serverUrl.startsWith('http://')) return null;

  return (
    <GlassCard intensity="low" className="p-5 mb-6">
      <View className="flex-row items-center gap-3">
        <Typography weight="semibold" className="text-white flex-1">
          Permitir HTTP para esta prueba
        </Typography>
        <Switch
          testID="binance-http-permission"
          accessibilityLabel="Permitir HTTP para esta prueba"
          value={enabled}
          onValueChange={changePermission}
          disabled={disabled && !enabled}
          trackColor={{ false: '#374151', true: '#B45309' }}
          thumbColor="#F9FAFB"
        />
      </View>
      <Typography variant="caption" className="text-ink-secondary mt-3">
        HTTPS es la opción recomendada. Este permiso está apagado por defecto y no comprueba el estado de Tailscale.
      </Typography>
      <Typography variant="caption" className="text-ink-secondary mt-2">
        Servidor de esta prueba: {serverUrl}
      </Typography>
      {enabled && (
        <Typography accessibilityLiveRegion="polite" variant="caption" className="text-amber-300 mt-2">
          HTTP permitido solo para esta cuenta y este servidor. Puedes desactivarlo en cualquier momento.
        </Typography>
      )}
    </GlassCard>
  );
}
