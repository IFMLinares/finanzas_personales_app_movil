import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, TouchableOpacity, View } from 'react-native';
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
  BANCAMIGA_PREVIEW_MAX_ROWS,
  BancamigaPickedFile,
  BancamigaPreviewError,
  BancamigaPreviewResult,
  fetchBancamigaPreview,
  fetchBancamigaSyntheticPreview,
  getBancamigaPreviewOrigin,
  getBancamigaSyntheticPreviewOrigin,
  toBancamigaPickedFile,
  validateBancamigaPickedFile,
} from '@/services/bancamigaPreviewService';

const CSV_TYPES = ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain'];
const ACCOUNT_ID = /^[1-9]\d*$/;

const formatOccurredAt = (value: string) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]} ${match[4]}:${match[5]}:${match[6]}` : 'Fecha no disponible';
};

const formatFileSize = (size: number) => {
  if (!Number.isSafeInteger(size) || size < 0) return 'Tamaño no disponible';
  return size < 1024 ? `${size} B` : `${(size / 1024).toFixed(1)} KiB`;
};

const encodingLabel = (encoding: 'utf-8' | 'windows-1252') => encoding === 'windows-1252' ? 'Windows-1252' : 'UTF-8';

function AcceptedRow({ row, currency }: { row: BancamigaPreviewResult['rows'][number]; currency: string }) {
  const debit = row.debit ?? '—';
  const credit = row.credit ?? '—';
  return <GlassCard intensity="low" className="p-4 mb-3" accessible
    accessibilityLabel={`Línea ${row.line}, ${formatOccurredAt(row.occurred_at)}, ${row.description || 'sin descripción'}, débito ${debit} ${currency}, crédito ${credit} ${currency}, saldo ${row.balance} ${currency}`}>
    <Typography weight="semibold" className="text-white">{`Línea ${row.line} · ${row.reference || 'Sin referencia'}`}</Typography>
    <Typography variant="caption" className="text-ink-secondary mb-2">{formatOccurredAt(row.occurred_at)}</Typography>
    <Typography className="text-white mb-2">{row.description || 'Sin descripción'}</Typography>
    <Typography variant="caption" className="text-ink-secondary">{`Débito: ${debit} ${currency}`}</Typography>
    <Typography variant="caption" className="text-ink-secondary">{`Crédito: ${credit} ${currency}`}</Typography>
    <Typography variant="caption" className="text-white">{`Saldo: ${row.balance} ${currency}`}</Typography>
  </GlassCard>;
}

export default function BancamigaPreviewScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams();
  const { user, isLoading: authLoading } = useAuth();
  const accountId = typeof id === 'string' ? id : '';
  const userId = !authLoading && user?.authenticated === true && user?.id !== undefined ? String(user.id) : '';
  const origin = getBancamigaPreviewOrigin();
  const syntheticOrigin = getBancamigaSyntheticPreviewOrigin();
  const syntheticAvailable = !!syntheticOrigin && syntheticOrigin === origin;
  const insecureTransport = !!origin && origin.startsWith('http://');
  const [account, setAccount] = useState<{ name: string; currency: string } | null>(null);
  const [picked, setPicked] = useState<BancamigaPickedFile | null>(null);
  const [preview, setPreview] = useState<BancamigaPreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const requestAbort = useRef<AbortController | null>(null);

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
    setPicked(null);
    setPreview(null);
    setError('');
    setNotice('');
    setLoading(false);
    setPicking(false);
  }, [accountId, origin, syntheticOrigin, userId]);

  useEffect(() => () => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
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
        setPreview(null);
        setError(validation ?? 'No se pudo leer el archivo seleccionado.');
        return;
      }
      if (file.browserFile && file.uri.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(file.uri);
      }
      setPicked(file);
      setPreview(null);
      setNotice('');
    } catch {
      setPicked(null);
      setPreview(null);
      setError('No se pudo abrir el selector de archivos.');
    } finally {
      setPicking(false);
    }
  }, [canUse, picking, loading]);

  const handlePreview = useCallback(async () => {
    if (!picked || loading || !canUse || !origin) return;
    const current = generation.current + 1;
    generation.current = current;
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
    setLoading(true);
    setError('');
    setNotice('');
    setPreview(null);
    try {
      const result = await fetchBancamigaPreview({ accountId, userId, serverUrl: origin }, picked, { signal: controller.signal });
      if (generation.current !== current) return;
      setPreview(result);
      if (!result.rows.length) setNotice('No se encontraron filas aceptadas en el archivo.');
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
  }, [picked, loading, canUse, origin, accountId, userId]);

  const handleSyntheticPreview = useCallback(async () => {
    if (!syntheticAvailable || !syntheticOrigin || loading || !canUse) return;
    const current = generation.current + 1;
    generation.current = current;
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
    setLoading(true);
    setError('');
    setNotice('');
    setPreview(null);
    setPicked(null);
    try {
      const result = await fetchBancamigaSyntheticPreview(
        { accountId, userId, serverUrl: syntheticOrigin },
        { signal: controller.signal },
      );
      if (generation.current !== current) return;
      setPreview(result);
      if (!result.rows.length) setNotice('No se encontraron filas aceptadas en el extracto sintético.');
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
  }, [syntheticAvailable, syntheticOrigin, loading, canUse, accountId, userId]);

  const handleCancel = useCallback(() => {
    generation.current += 1;
    requestAbort.current?.abort();
    requestAbort.current = null;
    setLoading(false);
    setPreview(null);
    setError('');
    setNotice('Vista previa cancelada.');
  }, []);

  const currency = preview?.account.currency || account?.currency || '';
  const header = <View>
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
      {account && <Typography className="text-ink-secondary">{`${account.name}${account.currency ? ` · ${account.currency}` : ''}`}</Typography>}
      {!account && accountValid && <Typography className="text-ink-tertiary">No se pudo cargar el nombre; la cuenta sigue fijada por la ruta.</Typography>}
    </GlassCard>

    {!!blocked && <Typography accessibilityRole="alert" className="text-red-400 mb-4">{blocked}</Typography>}
    {!!error && <Typography accessibilityRole="alert" className="text-red-400 mb-4">{error}</Typography>}
    {!!notice && <Typography accessibilityLiveRegion="polite" className="text-ink-secondary mb-4">{notice}</Typography>}

    {insecureTransport && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mb-6">
      Aviso: la conexión con el servidor no está cifrada (HTTP). Si envías tu extracto real, el archivo y tu token de sesión viajarán sin cifrar; continúa solo en una red de confianza.
    </Typography>}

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

    {loading && <View accessibilityLiveRegion="polite" className="flex-row items-center mb-4">
      <ActivityIndicator color="#465fff" />
      <Typography className="text-ink-secondary ml-3">Leyendo el archivo. No se guarda ningún movimiento.</Typography>
    </View>}

    {preview && <View>
      <Typography accessibilityRole="header" weight="semibold" className="text-white mb-2">Resumen de la lectura</Typography>
      <Typography className="text-white mb-1">{`Cuenta: ${preview.account.name} · ${preview.account.currency} · #${preview.account.id}`}</Typography>
      <Typography className="text-white mb-1">{`Filas de datos: ${preview.file.data_rows} · Aceptadas: ${preview.file.accepted_rows} · Rechazadas: ${preview.file.rejected_rows}`}</Typography>
      <Typography className="text-ink-secondary mb-3">{`Codificación: ${encodingLabel(preview.file.encoding)} · ${preview.file.name} (${formatFileSize(preview.file.size)})`}</Typography>
      {(preview.file.rejected_rows > 0 || preview.file.truncated) && <Typography accessibilityLiveRegion="polite" className="text-amber-300 mb-3">
        Vista previa parcial: revisa las filas rechazadas y los avisos de truncamiento.
      </Typography>}
      {preview.file.truncated && <Typography accessibilityRole="alert" className="text-amber-300 mb-3">
        {`El archivo supera el límite de ${BANCAMIGA_PREVIEW_MAX_ROWS} filas; solo se leyó una parte.`}
      </Typography>}

      <Typography accessibilityRole="header" weight="semibold" className="text-white mb-2">Filas que necesitan revisión</Typography>
      {!preview.issues.length && <Typography className="text-ink-secondary mb-3">No hay filas rechazadas.</Typography>}
      {preview.issues.map((issue, index) => <Typography key={`${issue.line}-${issue.code}-${index}`} className="text-ink-secondary mb-1">
        {`Línea ${issue.line}: ${issue.message}`}
      </Typography>)}

      <Typography accessibilityRole="header" weight="semibold" className="text-white mt-4 mb-2">Filas aceptadas</Typography>
      {!preview.rows.length && <Typography className="text-ink-secondary mb-3">No se encontraron filas aceptadas en el archivo.</Typography>}
    </View>}
  </View>;

  return <SafeAreaView className="flex-1 bg-gray-950">
    <FlatList
      className="flex-1 px-6"
      data={preview?.rows ?? []}
      keyExtractor={(item, index) => `${item.line}-${index}`}
      renderItem={({ item }) => <AcceptedRow row={item} currency={currency} />}
      ListHeaderComponent={header}
      initialNumToRender={12}
      maxToRenderPerBatch={16}
      windowSize={7}
      showsVerticalScrollIndicator={false}
      accessibilityLabel="Filas aceptadas de la vista previa Bancamiga"
    />
  </SafeAreaView>;
}
