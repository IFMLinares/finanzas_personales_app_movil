import React, { useState } from 'react';
import { Alert } from 'react-native';
import { Button } from '@/components/ui/Button';
import { Typography } from '@/components/ui/Typography';
import { VehicleEvent } from '@/utils/vehicleHistory';
import { buildFinancial, FinancialDraft } from '@/utils/vehicleFinance';
import { useVehicleRequest } from '@/hooks/useVehicleRequest';
import { useVehicleFinancialOperation } from '@/hooks/useVehicleFinancialOperation';
import { FinancialFields } from './FinancialFields';
import { PendingFinancial } from './PendingFinancial';
import { VehicleFeedback } from './VehicleScreen';
import { parseVehicleId } from '@/utils/vehicleProfiles';
import { useVehicleFinanceResources } from '@/hooks/useVehicleFinanceResources';
import { useVehicleOfficialRate } from '@/hooks/useVehicleOfficialRate';

export function FinancialDetail({ event, onChange }: { event: VehicleEvent; onChange: (event: VehicleEvent) => void }) {
  const financial = event.financial;
  const originalExpense = parseVehicleId(financial?.original_expense_id);
  const [linking, setLinking] = useState(false);
  const [draft, setDraft] = useState<FinancialDraft>({ mode: 'existing_expense' });
  const payment = useVehicleFinancialOperation(event.vehicle, event.id);
  const controller = useVehicleFinanceResources(event.vehicle, linking);
  const rateState = useVehicleOfficialRate(event.vehicle, draft, setDraft, linking && !financial && !payment.blocked);
  const mutation = useVehicleRequest();
  const busy = mutation.loading || payment.blocked;
  const completed = (result: VehicleEvent) => { setLinking(false); onChange(result); };
  const unlink = () => Alert.alert('Desvincular gasto', '¿Desea desvincular este registro? el gasto y saldo se conservan, incluso si el gasto se creó desde Vehículos. Solo Finanzas puede cancelarlo.', [
    { text: 'Cancelar', style: 'cancel' },
    { text: 'Desvincular', onPress: () => void mutation.run(signal => {
      return payment.perform('unlink', {}, signal);
    }, completed) },
  ]);
  return <>
    <VehicleFeedback loading={mutation.loading || (payment.pending === undefined && !payment.error)} error={mutation.error || payment.error} retry={payment.error ? () => void payment.check() : undefined} />
    {payment.pending && <PendingFinancial pending={payment.pending} busy={mutation.loading} retry={() => void mutation.run(signal => payment.perform('retry', {}, signal), completed)} correct={() => void mutation.run(() => payment.correctRejected(), () => {})} />}
    {!payment.pending && !mutation.inaccessible && <>
      {financial?.transaction_id && <Button title="Desvincular gasto" disabled={busy} onPress={unlink} />}
      {!financial && <Button title="Vincular gasto existente" disabled={busy} onPress={() => setLinking(true)} />}
      {!financial && linking && <>
        <FinancialFields draft={draft} onChange={setDraft} controller={controller} rateState={rateState} disabled={busy} linkOnly />
        <Button title="Confirmar vínculo" disabled={busy} onPress={() => void mutation.run(signal => payment.perform('link', buildFinancial(draft, controller.resources), signal), completed)} />
        <Button title="Cancelar vínculo" variant="outline" disabled={mutation.loading} onPress={() => setLinking(false)} />
      </>}
      {financial?.status === 'unlinked' && <>
        <Typography>Solo se puede volver a vincular el gasto original; no se permite reemplazarlo.</Typography>
        {originalExpense
          ? <Button title={`Volver a vincular gasto original #${originalExpense}`} disabled={busy} onPress={() => void mutation.run(signal => payment.perform('link', { mode: 'existing_expense', expense: originalExpense }, signal), completed)} />
          : <Typography variant="caption">La API no informa el identificador original después de desvincular. No se ofrecerá otro gasto ni se intentará adivinarlo.</Typography>}
      </>}
    </>}
  </>;
}
