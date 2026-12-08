import React from 'react';
import { View } from 'react-native';
import { Typography } from '@/components/ui/Typography';
import { GlassCard } from '@/components/ui/GlassCard';

export function BinanceInstructions() {
  const steps = [
    'Abre Binance en tu navegador o app y ve a "Gestión de API" en tu perfil.',
    'Crea una nueva API seleccionando el tipo de clave Ed25519.',
    'Pega la clave pública que aparece arriba como clave pública Ed25519.',
    'Otorga solo permisos de lectura. Desactiva explícitamente trading, retiros y transferencias.',
    'Guarda y copia la clave de API generada por Binance.',
    'Pega esa clave en el campo de abajo y toca "Verificar conexión".',
  ];

  return (
    <GlassCard intensity="low" className="p-5 mb-6">
      <Typography variant="h3" weight="bold" className="text-white mb-4">
        Pasos en Binance
      </Typography>
      {steps.map((step, index) => (
        <View key={index} className="flex-row mb-3">
          <Typography weight="bold" className="text-brand-400 mr-2">
            {index + 1}.
          </Typography>
          <Typography className="text-ink-secondary flex-1">
            {step}
          </Typography>
        </View>
      ))}
    </GlassCard>
  );
}
