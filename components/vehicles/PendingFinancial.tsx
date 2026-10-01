import React from 'react';
import { Button } from '@/components/ui/Button';
import { Typography } from '@/components/ui/Typography';
import { PendingOperation, pendingExplanation } from '@/utils/vehiclePending';
import { formatMoney } from '@/utils/vehicleFinance';

export function PendingFinancial({ pending, busy, retry, correct }: { pending: PendingOperation; busy: boolean; retry: () => void; correct: () => void }) {
  const data = pending.action === 'create' ? pending.payload.financial as Record<string, unknown> : pending.payload;
  return <>
    <Typography>{pending.rejection ? 'El servidor confirmó que esta operación fue rechazada sin efecto y bloqueó su clave. Confirme Corregir datos para desbloquear el formulario. No se enviará ningún pago automáticamente.' : pendingExplanation}</Typography>
    <Typography variant="caption">Referencia: {pending.key}</Typography>
    {pending.action === 'create' && <Typography>Fecha del registro original: {String(pending.payload.date)}. Los campos del formulario no cambian esta solicitud guardada.</Typography>}
    <Typography>{pending.action === 'unlink' ? 'Desvinculación pendiente; el gasto y saldo se conservan.' : data.mode === 'new_expense' ? `Crear gasto: ${formatMoney(data.original_amount as string, data.original_currency as string)}` : `Vincular gasto #${data.expense}`}</Typography>
    {typeof data.ves_per_usd === 'string' && <Typography>{formatMoney(data.ves_per_usd, 'VES')} por 1 USD (solicitud original)</Typography>}
    {pending.rejection
      ? <Button title="Corregir datos" loading={busy} disabled={busy} onPress={correct} />
      : <Button title="Reintentar operación original" loading={busy} disabled={busy} onPress={retry} />}
  </>;
}
