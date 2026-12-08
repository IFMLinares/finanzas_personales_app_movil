import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { Input } from '@/components/ui/Input';
import { Typography } from '@/components/ui/Typography';

type CopyState = 'idle' | 'copying' | 'copied' | 'error';

export function BinancePublicKeyField({ publicKey }: { publicKey: string }) {
  const keyContent = publicKey
    .replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  const [feedback, setFeedback] = useState<{ key: string; state: CopyState }>({
    key: publicKey, state: 'idle',
  });
  const copyState = feedback.key === publicKey ? feedback.state : 'idle';
  const setCopyState = (state: CopyState) => setFeedback({ key: publicKey, state });
  const generation = useRef(0);
  const inFlight = useRef(false);

  useEffect(() => {
    generation.current += 1;
    inFlight.current = false;
    return () => {
      generation.current += 1;
      inFlight.current = false;
    };
  }, [publicKey]);

  const copyPublicKey = async () => {
    if (!keyContent || inFlight.current) return;
    const requestGeneration = generation.current;
    inFlight.current = true;
    setCopyState('copying');
    try {
      const pem = `-----BEGIN PUBLIC KEY-----\n${keyContent}\n-----END PUBLIC KEY-----\n`;
      const copied = await Clipboard.setStringAsync(pem);
      if (generation.current === requestGeneration) {
        setCopyState(copied ? 'copied' : 'error');
      }
    } catch {
      if (generation.current === requestGeneration) setCopyState('error');
    } finally {
      if (generation.current === requestGeneration) inFlight.current = false;
    }
  };

  const busy = copyState === 'copying';

  return (
    <View className="mt-2">
      <Typography variant="caption" className="text-ink-secondary mb-2">
        Clave pública Ed25519
      </Typography>
      <View testID="binance-public-key-row" className="flex-row items-start gap-2">
        <View className="flex-1 min-w-0">
          <Input
            key={publicKey}
            testID="binance-public-key-input"
            accessibilityLabel="Clave pública Ed25519"
            value={keyContent}
            editable={false}
            secureTextEntry
            showSoftInputOnFocus={false}
            autoComplete="off"
            textContentType="none"
            importantForAutofill="no"
            autoCorrect={false}
            style={{ color: '#F9FAFB' }}
          />
        </View>
        <TouchableOpacity
          testID="binance-copy-public-key"
          accessibilityRole="button"
          accessibilityLabel="Copiar clave pública"
          accessibilityHint="Copia la clave pública en formato PEM completo para importarla"
          accessibilityState={{ disabled: busy || !keyContent, busy }}
          disabled={busy || !keyContent}
          onPress={copyPublicKey}
          className="h-14 w-14 rounded-2xl border border-white/10 bg-white/5 items-center justify-center"
        >
          {busy ? <ActivityIndicator size="small" color="#A5B4FC" /> : (
            <Ionicons
              name={copyState === 'copied' ? 'checkmark-outline' : 'clipboard-outline'}
              size={22}
              color={copyState === 'copied' ? '#34D399' : '#E5E7EB'}
            />
          )}
        </TouchableOpacity>
      </View>
      {(copyState === 'copied' || copyState === 'error') && (
        <Typography
          variant="caption"
          accessibilityLiveRegion="polite"
          className="-mt-4 mb-2"
          style={{ color: copyState === 'copied' ? '#34D399' : '#F87171' }}
        >
          {copyState === 'copied' ? 'Clave pública copiada' : 'No se pudo copiar. Intenta nuevamente.'}
        </Typography>
      )}
    </View>
  );
}
