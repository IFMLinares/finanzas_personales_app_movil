import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { GlassCard } from '@/components/ui/GlassCard';
import { Typography } from '@/components/ui/Typography';
import { getBinanceServerUrl } from '@/services/binanceService';
import {
  grantHistoryHttpConsent,
  hasHistoryHttpConsent,
  readHistoryHttpConsent,
  revokeHistoryHttpConsent,
} from '@/services/binanceHttpHistoryConsent';

interface Props {
  accountId: string;
  serverUrl: string;
  userId: string | null;
  verified: boolean;
  disabled?: boolean;
}

// Environments that provide a reduced router stub still mount once through the same effect shape.
function useMountEffect(callback: () => void | (() => void)) {
  useEffect(() => callback(), [callback]);
}
const useConsentFocus: typeof useFocusEffect = typeof useFocusEffect === 'function' ? useFocusEffect : useMountEffect;

const validAccount = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

// A saved, revocable, device-local opt-in for foreground History. It is distinct from the
// temporary verification/preview permission and never stores a token or financial data.
export function BinanceSavedHistoryHttpConsent({ accountId, serverUrl, userId, verified, disabled = false }: Props) {
  const [granted, setGranted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);

  const exactScope = verified && Boolean(userId && validAccount(userId)) && validAccount(accountId) &&
    serverUrl.startsWith('http://') && getBinanceServerUrl() === serverUrl;
  const scope = useMemo(() => (userId ? { userId, serverUrl } : null), [userId, serverUrl]);

  const load = useCallback(async () => {
    if (!exactScope || !scope) {
      setLoading(false);
      setGranted(false);
      return;
    }
    const current = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const document = await readHistoryHttpConsent(scope);
      if (generation.current !== current) return;
      setGranted(Boolean(document && hasHistoryHttpConsent(document, accountId)));
      setLoading(false);
    } catch {
      if (generation.current !== current) return;
      setGranted(false);
      setLoading(false);
      setError('No se pudo leer el permiso HTTP guardado en este dispositivo.');
    }
  }, [accountId, exactScope, scope]);

  useConsentFocus(useCallback(() => {
    load();
    const current = generation.current;
    return () => {
      if (generation.current === current) generation.current += 1;
    };
  }, [load]));

  const enable = async () => {
    if (!scope || busy || disabled) return;
    const current = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const document = await grantHistoryHttpConsent(scope, accountId);
      if (generation.current !== current) return;
      setGranted(hasHistoryHttpConsent(document, accountId));
      setNotice('HTTP guardado activo para Historial.');
    } catch {
      if (generation.current !== current) return;
      setGranted(false);
      setError('No se pudo guardar el permiso HTTP en este dispositivo. No se activó.');
    } finally {
      if (generation.current === current) setBusy(false);
    }
  };

  const disable = async () => {
    if (!scope || busy) return;
    const current = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const document = await revokeHistoryHttpConsent(scope, accountId);
      if (generation.current !== current) return;
      setGranted(hasHistoryHttpConsent(document, accountId));
      setNotice('Permiso HTTP eliminado de este dispositivo.');
    } catch {
      if (generation.current !== current) return;
      setError('No se pudo borrar el permiso HTTP guardado. Vuelve a intentarlo.');
      try {
        const document = await readHistoryHttpConsent(scope);
        if (generation.current === current) {
          setGranted(Boolean(document && hasHistoryHttpConsent(document, accountId)));
        }
      } catch {
        if (generation.current === current) setGranted(false);
      }
    } finally {
      if (generation.current === current) setBusy(false);
    }
  };

  const change = (allow: boolean) => {
    if (loading || busy) return;
    if (!allow) {
      disable();
      return;
    }
    if (disabled || granted || !exactScope) return;
    const requested = generation.current;
    Alert.alert(
      '¿Permitir HTTP guardado para Historial?',
      `Historial consultará los movimientos de esta cuenta de Binance sin HTTPS. HTTP no cifra los datos ni el token de sesión de la app. No se envían claves de API de Binance desde este dispositivo para Historial. El permiso cubre solo esta cuenta y este servidor, se guarda en este dispositivo y puedes desactivarlo aquí.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Activar permiso',
          style: 'destructive',
          onPress: () => {
            if (generation.current !== requested || granted) return;
            enable();
          },
        },
      ]
    );
  };

  if (!exactScope) return null;

  return (
    <GlassCard intensity="low" className="p-5 mb-6">
      <View className="flex-row items-center gap-3">
        <Typography weight="semibold" className="text-white flex-1">
          Permiso HTTP guardado para Historial
        </Typography>
        <Switch
          testID="binance-saved-history-http-consent"
          accessibilityLabel="Permiso HTTP guardado para Historial"
          value={granted}
          onValueChange={change}
          disabled={disabled || loading || busy}
          trackColor={{ false: '#374151', true: '#B45309' }}
          thumbColor="#F9FAFB"
        />
      </View>
      <Typography variant="caption" className="text-ink-secondary mt-3">
        Apagado por defecto. Solo se aplica a esta cuenta y a este servidor, y no reemplaza el permiso temporal de verificación o vista previa.
      </Typography>
      <Typography variant="caption" className="text-ink-secondary mt-2">
        Historial solo consultará esta cuenta mientras tenga el foco; no se ejecuta con la app cerrada. HTTP no cifra los datos ni el token de sesión de la app.
      </Typography>
      {granted && (
        <Typography accessibilityLiveRegion="polite" variant="caption" className="text-amber-300 mt-2">
          HTTP guardado activo. Puedes desactivarlo en cualquier momento.
        </Typography>
      )}
      {error !== '' && (
        <Typography accessibilityLiveRegion="polite" variant="caption" className="text-rose-300 mt-2">
          {error}
        </Typography>
      )}
      {notice !== '' && (
        <Typography accessibilityLiveRegion="polite" variant="caption" className="text-white mt-2">
          {notice}
        </Typography>
      )}
    </GlassCard>
  );
}

export default BinanceSavedHistoryHttpConsent;
