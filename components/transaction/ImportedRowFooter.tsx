import React from 'react';
import { View } from 'react-native';
import { Typography } from '@/components/ui/Typography';
import { Button } from '@/components/ui/Button';
import { ENTRY_TEXT } from './EntryChrome';

export function ImportedRowFooter({ saving, onSave, onSkip }: {
  saving: boolean;
  onSave: () => void;
  onSkip: () => void;
}) {
  return (
    <>
      <View className="flex-row gap-3">
        <View style={{ width: 108 }}>
          <Button title="Omitir" accessibilityRole="button" accessibilityLabel="Omitir esta fila y continuar"
            variant="outline" onPress={onSkip} disabled={saving} />
        </View>
        <View className="flex-1">
          <Button title="Guardar y continuar" accessibilityRole="button" accessibilityLabel="Guardar y continuar con la siguiente fila"
            onPress={onSave} loading={saving} disabled={saving}
            accessibilityState={{ busy: saving, disabled: saving }} />
        </View>
      </View>
      {saving && <Typography accessibilityLiveRegion="polite" variant="caption" className="text-ink-secondary mt-2" style={ENTRY_TEXT.detail}>
        Registrando esta fila. No cierres esta pantalla.
      </Typography>}
    </>
  );
}
