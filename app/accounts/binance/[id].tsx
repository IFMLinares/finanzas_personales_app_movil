import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, ScrollView, Alert, ActivityIndicator, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { BinanceInstructions } from '@/components/binance/BinanceInstructions';
import { BinancePublicKeyField } from '@/components/binance/BinancePublicKeyField';
import { BinanceHttpPermissionControl } from '@/components/binance/BinanceHttpPermissionControl';
import { BinanceSavedHistoryHttpConsent } from '@/components/binance/BinanceSavedHistoryHttpConsent';
import { useAuth } from '@/contexts/AuthContext';
import { revokeHistoryHttpConsent } from '@/services/binanceHttpHistoryConsent';
import {
  binanceService,
  binanceConfirmationUserId,
  BinanceConnection,
  BinanceConnectionState,
  BinanceError,
  BinanceHttpPermission,
  getBinanceServerUrl,
} from '@/services/binanceService';

const STATE_LABELS: Record<BinanceConnectionState, string> = {
  not_linked: 'Sin vincular',
  pending: 'Pendiente de verificación',
  verified: 'Lectura verificada',
  error: 'Error de conexión',
};

export default function BinanceLinkingScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams();
  const { user, isLoading: authLoading } = useAuth();
  const [connection, setConnection] = useState<BinanceConnection | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>('');
  const [apiKey, setApiKey] = useState('');
  const requestGen = useRef(0);
  const currentGen = useRef(0);
  const isSubmitting = useRef(false);
  const httpPermission = useRef<BinanceHttpPermission | null>(null);
  const httpVerification = useRef<AbortController | null>(null);
  const serverUrl = getBinanceServerUrl();
  const historyUserId = !authLoading && user?.authenticated === true ? binanceConfirmationUserId(user.id) : null;

  const accountId = typeof id === 'string' ? id : '';

  const isValidAccountId = useCallback((value: string): boolean => {
    return /^\d+$/.test(value) && Number(value) > 0 && Number(value) <= Number.MAX_SAFE_INTEGER;
  }, []);

  const startRequest = useCallback((): number => {
    currentGen.current += 1;
    return currentGen.current;
  }, []);

  const isActiveRequest = useCallback((gen: number): boolean => {
    return gen === currentGen.current;
  }, []);

  const invalidateRequests = useCallback(() => {
    currentGen.current += 1;
    isSubmitting.current = false;
  }, []);

  const updateHttpPermission = useCallback((permission: BinanceHttpPermission | null) => {
    httpPermission.current = permission;
    if (!permission && httpVerification.current) {
      httpVerification.current.abort();
      httpVerification.current = null;
      invalidateRequests();
      setLoading(false);
    }
  }, [invalidateRequests]);

  useEffect(() => {
    httpPermission.current = null;
    httpVerification.current?.abort();
    httpVerification.current = null;
    setApiKey('');
    invalidateRequests();
    setConnection(null);
    setError('');
    setLoading(false);
  }, [accountId, invalidateRequests]);

  useEffect(() => {
    return () => {
      httpPermission.current = null;
      httpVerification.current?.abort();
      httpVerification.current = null;
      invalidateRequests();
      setApiKey('');
    };
  }, [invalidateRequests]);

  const loadConnection = useCallback(async () => {
    if (!isValidAccountId(accountId)) {
      setError('El identificador de cuenta no es válido.');
      return;
    }

    invalidateRequests();
    setLoading(true);
    setError('');
    const gen = startRequest();

    try {
      const data = await binanceService.getConnection(accountId);
      if (isActiveRequest(gen)) {
        setConnection(data);
      }
    } catch (err) {
      if (isActiveRequest(gen)) {
        const safe = err as BinanceError;
        setError(safe.message || 'No se pudo cargar el estado de la conexión.');
        if (safe.status === 502 && safe.connection) {
          setConnection(safe.connection);
        }
      }
    } finally {
      if (isActiveRequest(gen)) {
        setLoading(false);
      }
    }
  }, [accountId, isValidAccountId, invalidateRequests, startRequest, isActiveRequest]);

  useEffect(() => {
    loadConnection();
  }, [loadConnection]);

  const handleGenerate = useCallback(async () => {
    if (!isValidAccountId(accountId) || isSubmitting.current) return;

    invalidateRequests();
    setLoading(true);
    setError('');
    isSubmitting.current = true;
    const gen = startRequest();

    try {
      const data = await binanceService.createConnection(accountId);
      if (isActiveRequest(gen)) {
        setConnection(data);
      }
    } catch (err) {
      if (isActiveRequest(gen)) {
        const safe = err as BinanceError;
        setError(safe.message || 'No se pudo generar la clave pública.');
        if (safe.status === 502 && safe.connection) {
          setConnection(safe.connection);
        }
      }
    } finally {
      if (isActiveRequest(gen)) {
        isSubmitting.current = false;
        setLoading(false);
      }
    }
  }, [accountId, isValidAccountId, invalidateRequests, startRequest, isActiveRequest]);

  const handleVerify = useCallback(async () => {
    if (!isValidAccountId(accountId) || isSubmitting.current || !apiKey.trim()) return;

    invalidateRequests();
    setLoading(true);
    setError('');
    isSubmitting.current = true;
    const gen = startRequest();
    const submittedKey = apiKey.trim();
    const permission = httpPermission.current;
    const controller = permission ? new AbortController() : null;
    httpVerification.current = controller;
    setApiKey('');

    try {
      const data = await binanceService.verifyConnection(accountId, submittedKey, {
        httpPermission: permission,
        signal: controller?.signal,
      });
      if (isActiveRequest(gen)) {
        setConnection(data.connection);
      }
    } catch (err) {
      if (isActiveRequest(gen)) {
        const safe = err as BinanceError;
        setError(safe.message || 'No se pudo verificar la conexión.');
        if (safe.status === 502 && safe.connection) {
          setConnection(safe.connection);
        }
      }
    } finally {
      if (httpVerification.current === controller) httpVerification.current = null;
      if (isActiveRequest(gen)) {
        isSubmitting.current = false;
        setLoading(false);
      }
    }
  }, [accountId, apiKey, isValidAccountId, invalidateRequests, startRequest, isActiveRequest]);

  const performDisconnect = useCallback(async () => {
    if (!isValidAccountId(accountId) || isSubmitting.current) return;

    invalidateRequests();
    setLoading(true);
    setError('');
    isSubmitting.current = true;
    setApiKey('');
    const gen = startRequest();

    try {
      await binanceService.disconnect(accountId);
      let revokeError = '';
      if (historyUserId && serverUrl?.startsWith('http://')) {
        try {
          await revokeHistoryHttpConsent({ userId: historyUserId, serverUrl }, accountId);
        } catch {
          revokeError = 'La conexión se desvinculó, pero no se pudo borrar el permiso HTTP guardado en este dispositivo. Desactívalo desde esta cuenta antes de cambiar de servidor.';
        }
      }
      if (isActiveRequest(gen)) {
        setConnection({
          state: 'not_linked',
          public_key: null,
          key_type: 'Ed25519',
          last_checked_at: null,
        });
        if (revokeError) setError(revokeError);
      }
    } catch (err) {
      if (isActiveRequest(gen)) {
        const safe = err as BinanceError;
        setError(safe.message || 'No se pudo desvincular la cuenta.');
      }
    } finally {
      if (isActiveRequest(gen)) {
        isSubmitting.current = false;
        setLoading(false);
      }
    }
  }, [accountId, historyUserId, isValidAccountId, invalidateRequests, startRequest, isActiveRequest, serverUrl]);

  const handleDisconnect = useCallback(() => {
    Alert.alert(
      'Desvincular Binance',
      'Se eliminará la conexión de lectura de esta app. Tus movimientos locales no se borran. Para mayor seguridad, revoca también la clave de API desde la sección "Gestión de API" de Binance.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Desvincular', style: 'destructive', onPress: performDisconnect },
      ]
    );
  }, [performDisconnect]);

  const canVerify = !loading && apiKey.trim().length > 0;

  if (!isValidAccountId(accountId)) {
    return (
      <SafeAreaView className="flex-1 bg-gray-950 justify-center items-center px-6">
        <Typography variant="h3" weight="bold" className="text-white mb-4">
          Cuenta no válida
        </Typography>
        <Typography className="text-ink-secondary text-center">
          El identificador de cuenta no es válido.
        </Typography>
        <Button title="Volver" variant="outline" onPress={() => router.back()} className="mt-8" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-gray-950">
      <ScrollView className="flex-1 px-6" showsVerticalScrollIndicator={false}>
        <View className="flex-row items-center mt-6 mb-8">
          <TouchableOpacity
            onPress={() => router.back()}
            className="w-12 h-12 rounded-2xl bg-white/5 justify-center items-center border border-white/10"
          >
            <Ionicons name="arrow-back" size={20} color="white" />
          </TouchableOpacity>
          <Typography variant="h3" weight="bold" className="text-white ml-4">
            Vincular Binance
          </Typography>
        </View>

        {loading && !connection && (
          <View className="items-center py-12">
            <ActivityIndicator size="large" color="#465fff" />
            <Typography variant="caption" className="text-ink-secondary mt-4">
              Cargando estado de la conexión...
            </Typography>
          </View>
        )}

        {error !== '' && (
          <GlassCard intensity="low" className="p-5 mb-6 border-error-500/30">
            <View className="flex-row items-start">
              <Ionicons name="alert-circle" size={20} color="#ef4444" className="mt-0.5 mr-3" />
              <View className="flex-1">
                <Typography weight="semibold" className="text-white mb-1">
                  No se pudo completar la acción
                </Typography>
                <Typography variant="caption" className="text-ink-secondary">
                  {error}
                </Typography>
              </View>
            </View>
            <Button title="Reintentar" variant="outline" onPress={loadConnection} className="mt-4" />
          </GlassCard>
        )}

        {connection && (
          <>
            <GlassCard intensity="medium" className="p-6 mb-6">
              <Typography variant="label" className="text-ink-tertiary mb-2">
                ESTADO
              </Typography>
              <View className="flex-row items-center mb-4">
                <View
                  className={`w-2.5 h-2.5 rounded-full mr-2 ${
                    connection.state === 'verified'
                      ? 'bg-emerald-500'
                      : connection.state === 'error'
                      ? 'bg-error-500'
                      : connection.state === 'pending'
                      ? 'bg-amber-500'
                      : 'bg-gray-500'
                  }`}
                />
                <Typography weight="bold" className="text-white">
                  {STATE_LABELS[connection.state]}
                </Typography>
              </View>

              {connection.state === 'verified' && (
                <Typography variant="caption" className="text-ink-secondary">
                  La conexión de solo lectura está activa. Esto solo prueba que podemos consultar los endpoints habilitados; no verifica que hayas desactivado trading, retiros o transferencias en Binance. La sincronización automática y los cambios en el libro mayor aún no están habilitados.
                </Typography>
              )}

              {(connection.state === 'pending' || connection.state === 'error') && connection.public_key && (
                <BinancePublicKeyField
                  key={`${accountId}:${connection.public_key}`}
                  publicKey={connection.public_key}
                />
              )}

              {connection.last_checked_at && (
                <Typography variant="caption" className="text-ink-tertiary mt-4">
                  Última verificación: {new Date(connection.last_checked_at).toLocaleString('es-VE')}
                </Typography>
              )}
            </GlassCard>

            {connection.state === 'not_linked' && (
              <>
                <GlassCard intensity="low" className="p-5 mb-6">
                  <Typography className="text-ink-secondary mb-4">
                    Vincula esta cuenta con Binance para probar una conexión de solo lectura. El servidor genera y guarda encriptado el par de claves; la clave privada nunca se muestra ni se almacena en el dispositivo. La clave pública es la que debes pegar en Binance.
                  </Typography>
                  <Typography variant="caption" className="text-ink-tertiary">
                    Al crear la API key en Binance debes desactivar manualmente trading, retiros y transferencias; esta app no puede hacerlo por ti.
                  </Typography>
                </GlassCard>
                <Button
                  title="Generar clave pública"
                  loading={loading}
                  onPress={handleGenerate}
                  disabled={loading || isSubmitting.current}
                />
              </>
            )}

            {(connection.state === 'pending' || connection.state === 'error') && (
              <>
                <BinanceInstructions />
                {serverUrl?.startsWith('http://') && (
                  <BinanceHttpPermissionControl
                    key={`${accountId}:${serverUrl}`}
                    accountId={accountId}
                    serverUrl={serverUrl}
                    disabled={loading}
                    onPermissionChange={updateHttpPermission}
                  />
                )}
                <Input
                  label="Clave de API de Binance"
                  placeholder="Pega aquí tu API Key"
                  value={apiKey}
                  onChangeText={setApiKey}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!loading}
                />
                <Button
                  title="Verificar conexión"
                  loading={loading}
                  onPress={handleVerify}
                  disabled={!canVerify}
                />
                <Button
                  title="Desvincular"
                  variant="outline"
                  onPress={handleDisconnect}
                  disabled={loading || isSubmitting.current}
                  className="mt-4"
                />
              </>
            )}

              {connection.state === 'verified' && (
                <>
                <BinanceSavedHistoryHttpConsent
                  accountId={accountId}
                  serverUrl={serverUrl ?? ''}
                  userId={historyUserId}
                  verified
                  disabled={loading || isSubmitting.current}
                />
                <GlassCard intensity="low" className="p-5 mb-6">
                  <Typography className="text-ink-secondary mb-4">
                    La conexión de solo lectura funciona. Recuerda: esto solo prueba el acceso a los endpoints habilitados. No estamos sincronizando automáticamente tu historial, billetera ni movimientos P2P.
                  </Typography>
                  <Typography variant="caption" className="text-ink-tertiary">
                    Tus movimientos locales se conservan si desvinculas.
                  </Typography>
                </GlassCard>
                <Button
                  title="Ver movimientos de Binance"
                  variant="outline"
                  onPress={() => router.push(`/accounts/binance/sync/${accountId}`)}
                  className="mb-4"
                />
                <Button
                  title="Desvincular"
                  variant="outline"
                  onPress={handleDisconnect}
                  disabled={loading || isSubmitting.current}
                />
              </>
            )}
          </>
        )}

        <View className="h-20" />
      </ScrollView>
    </SafeAreaView>
  );
}
