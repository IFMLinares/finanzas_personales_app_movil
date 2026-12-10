import React, { useCallback, useEffect, useRef, useState } from 'react';
import { TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/contexts/AuthContext';
import { financeService } from '@/services/financeService';
import {
  closeBancamigaPreviewFlow,
  createBancamigaPreviewFlow,
} from '@/utils/bancamigaPreviewFlow';
import {
  BancamigaPickedFile,
  BancamigaPreviewError,
  fetchBancamigaPreview,
  fetchBancamigaSyntheticPreview,
  getBancamigaPreviewOrigin,
  getBancamigaSyntheticPreviewOrigin,
  toBancamigaPickedFile,
  validateBancamigaPickedFile,
} from '@/services/bancamigaPreviewService';
import { formatFileSize } from '@/components/bancamiga/BancamigaPreviewRows';

const CSV_TYPES = ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain'];
const ACCOUNT_ID = /^[1-9]\d*$/;

// First layer of the Bancamiga preview: it only pins the account, picks the file and starts the
// explicit read. Every result lives in its own pushed screen, so reading never mixes the
// selection controls with the preview data.
export default function BancamigaPreviewScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams();
  const { user, isLoading: authLoading } = useAuth();
  const accountId = typeof id === 'string' ? id : '';
  const userId = !authLoading && user?.authenticated === true && user?.id !== undefined ? String(user.id) : '';
  const origin = getBancamigaPreviewOrigin();
  const syntheticOrigin = getBancamigaSyntheticPreviewOrigin();
  const syntheticAvailable = !!syntheticOrigin && syntheticOrigin === origin;
  const [account, setAccount] = useState<{ name: string; currency: string } | null>(null);
  const [picked, setPicked] = useState<BancamigaPickedFile | null>(null);
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const requestAbort = useRef<AbortController | null>(null);
  // The result screen receives this opaque token only; the preview data never leaves memory.
  const flowToken = useRef<string | null>(null);

  const closeFlow = useCallback(() => {
    if (flowToken.current) closeBancamigaPreviewFlow(flowToken.current);
    flowToken.current = null;
  }, []);

  useEffect(() => {
    if (!ACCOUNT_ID.test(accountId)) {
      setAccount(null);
      return;
    }
    let active = true;
    financeService.getAccount(accountId)
      .then(data => {
        if (active) setAccount({ name: data.name, currency: data.currency_detail?.code ?? '' });
      })
      .catch(() => {
        if (active) setAccount(null);
      });
    return () => { active = false; };
  }, [accountId]);

  useEffect(() => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
    if (flowToken.current) closeBancamigaPreviewFlow(flowToken.current);
    flowToken.current = null;
    setPicked(null);
    setError('');
    setNotice('');
    setLoading(false);
    setPicking(false);
  }, [accountId, origin, syntheticOrigin, userId]);

  useEffect(() => () => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
    if (flowToken.current) closeBancamigaPreviewFlow(flowToken.current);
    flowToken.current = null;
  }, []);

  const accountValid = ACCOUNT_ID.test(accountId);
  const blocked = authLoading ? '' : !userId
    ? 'Inicia sesión para leer un archivo Bancamiga.'
    : !accountValid
      ? 'El identificador de cuenta no es válido.'
      : !origin
        ? 'La dirección del servidor configurada no es válida o no está disponible. Revisa la configuración de la app. No se enviará el archivo.'
        : '';
  const canUse = !blocked && !!userId && accountValid && !!origin;

  const handlePick = useCallback(async () => {
    if (!canUse || picking || loading) return;
    closeFlow();
    setError('');
    setNotice('');
    setPicking(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: CSV_TYPES,
        copyToCacheDirectory: false,
        multiple: false,
        base64: false,
      });
      if (result.canceled) {
        setNotice('No se seleccionó ningún archivo.');
        return;
      }
      const file = toBancamigaPickedFile(result.assets?.[0]);
      const validation = validateBancamigaPickedFile(file);
      if (!file || validation) {
        setPicked(null);
        setError(validation ?? 'No se pudo leer el archivo seleccionado.');
        return;
      }
      if (file.browserFile && file.uri.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(file.uri);
      }
      setPicked(file);
      setNotice('');
    } catch {
      setPicked(null);
      setError('No se pudo abrir el selector de archivos.');
    } finally {
      setPicking(false);
    }
  }, [canUse, picking, loading, closeFlow]);

  // Only one place opens the result layer, and it always does so after a valid read.
  const openResult = useCallback((token: string) => {
    router.push({ pathname: '/accounts/bancamiga/result/[token]', params: { token } } as any);
  }, [router]);

  const handlePreview = useCallback(async () => {
    if (!picked || loading || !canUse || !origin) return;
    const current = generation.current + 1;
    generation.current = current;
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
    closeFlow();
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await fetchBancamigaPreview({ accountId, userId, serverUrl: origin }, picked, { signal: controller.signal });
      if (generation.current !== current) return;
      const token = createBancamigaPreviewFlow({
        scope: { accountId, userId, serverUrl: origin },
        preview: result,
        pick: picked,
        currency: result.account.currency || account?.currency || '',
        accountName: result.account.name || account?.name || '',
      });
      flowToken.current = token;
      openResult(token);
    } catch (err) {
      if (generation.current !== current) return;
      const code = err instanceof BancamigaPreviewError ? err.code : '';
      if (code === 'cancelled') {
        setNotice('Vista previa cancelada.');
        return;
      }
      setError(err instanceof BancamigaPreviewError ? err.message : 'No se pudo obtener la vista previa.');
    } finally {
      if (generation.current === current) {
        setLoading(false);
        requestAbort.current = null;
      }
    }
  }, [picked, loading, canUse, origin, accountId, userId, account, closeFlow, openResult]);

  const handleSyntheticPreview = useCallback(async () => {
    if (!syntheticAvailable || !syntheticOrigin || loading || !canUse) return;
    const current = generation.current + 1;
    generation.current = current;
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
    closeFlow();
    setLoading(true);
    setError('');
    setNotice('');
    setPicked(null);
    try {
      const result = await fetchBancamigaSyntheticPreview(
        { accountId, userId, serverUrl: syntheticOrigin },
        { signal: controller.signal },
      );
      if (generation.current !== current) return;
      const token = createBancamigaPreviewFlow({
        scope: { accountId, userId, serverUrl: syntheticOrigin },
        preview: result,
        pick: null,
        currency: result.account.currency || account?.currency || '',
        accountName: result.account.name || account?.name || '',
      });
      flowToken.current = token;
      openResult(token);
    } catch (err) {
      if (generation.current !== current) return;
      const code = err instanceof BancamigaPreviewError ? err.code : '';
      if (code === 'cancelled') {
        setNotice('Vista previa cancelada.');
        return;
      }
      setError(err instanceof BancamigaPreviewError ? err.message : 'No se pudo obtener la vista previa sintética.');
    } finally {
      if (generation.current === current) {
        setLoading(false);
        requestAbort.current = null;
      }
    }
  }, [syntheticAvailable, syntheticOrigin, loading, canUse, accountId, userId, account, closeFlow, openResult]);

  const handleCancel = useCallback(() => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
    closeFlow();
    setLoading(false);
    setError('');
    setNotice('Vista previa cancelada.');
  }, [closeFlow]);

  const displayAccountName = account?.name ?? '';

  return <SafeAreaView className="flex-1 bg-gray-950">
    <View className="flex-1 px-6">
      <View className="flex-row items-center justify-between mt-6 mb-8">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Volver" onPress={() => router.back()}
          className="w-10 h-10 rounded-xl bg-white/5 justify-center items-center">
          <Ionicons name="arrow-back" size={20} color="white" />
        </TouchableOpacity>
        <Typography variant="h3" weight="bold" className="text-white">Vista previa Bancamiga</Typography>
        <View className="w-10 h-10" />
      </View>

      <Typography className="text-ink-secondary mb-6">
        Esta vista previa es de solo lectura y no guarda movimientos. Selecciona el CSV de esta cuenta y pide la lectura explícitamente.
      </Typography>

      <GlassCard intensity="low" className="p-5 mb-6">
        <Typography accessibilityRole="header" weight="bold" className="text-white mb-2">{`Cuenta #${accountId || 'sin identificar'}`}</Typography>
        {!!displayAccountName && <Typography className="text-ink-secondary">{displayAccountName}</Typography>}
        {!account && accountValid && <Typography className="text-ink-tertiary">No se pudo cargar el nombre; la cuenta sigue fijada por la ruta.</Typography>}
      </GlassCard>

      {!!blocked && <Typography accessibilityRole="alert" className="text-red-400 mb-4">{blocked}</Typography>}
      {!!error && <Typography accessibilityRole="alert" className="text-red-400 mb-4">{error}</Typography>}
      {!!notice && <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mb-4">{notice}</Typography>}

      {syntheticAvailable && <Typography className="text-ink-secondary mb-6">
        Prueba sintética opcional: envía un extracto de ejemplo incluido en la app, sin tu sesión ni credenciales. No usa tu archivo real.
      </Typography>}

      <View className="gap-4 mb-6">
        <Button title="Seleccionar archivo CSV" accessibilityRole="button" accessibilityLabel={`Seleccionar archivo CSV para la cuenta ${accountId}`}
          variant="outline" onPress={handlePick} disabled={!canUse || loading || picking} loading={picking} />
        {picked && <Typography className="text-ink-secondary">{`Archivo seleccionado: ${picked.name} (${formatFileSize(picked.size)})`}</Typography>}
        {!picked && <Typography className="text-ink-tertiary">No hay ningún archivo seleccionado.</Typography>}
        <Button title="Leer vista previa" accessibilityRole="button" accessibilityLabel="Leer la vista previa del archivo seleccionado"
          onPress={handlePreview} disabled={!picked || !canUse || loading} loading={loading && !picking} />
        {syntheticAvailable && <Button title="Probar con CSV sintético" accessibilityRole="button" accessibilityLabel="Probar la vista previa con el extracto sintético incluido, sin credenciales"
          variant="outline" onPress={handleSyntheticPreview} disabled={!canUse || loading} />}
        {loading && <Button title="Cancelar vista previa" accessibilityRole="button" accessibilityLabel="Cancelar la vista previa en curso"
          variant="outline" onPress={handleCancel} />}
      </View>

      <Typography variant="caption" className="text-ink-tertiary">
        Al leer, el resultado se abre en una vista aparte con el resumen, las filas aceptadas y las decisiones de confirmación.
      </Typography>
    </View>
  </SafeAreaView>;
}
