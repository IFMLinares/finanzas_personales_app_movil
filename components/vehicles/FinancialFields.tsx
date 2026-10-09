import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Typography } from '@/components/ui/Typography';
import { SelectModal } from '@/components/ui/SelectModal';
import { VehicleFeedback } from './VehicleScreen';
import { useVehicleRequest } from '@/hooks/useVehicleRequest';
import { vehicleFinance } from '@/services/vehicleFinanceService';
import { ExpenseOption, FinanceResources, FinancialMode, formatMoney } from '@/utils/vehicleFinance';
import { ExpenseAccountCards, ExpenseAmountHero, ExpenseCategoryCard } from '@/components/finance/ExpenseCreationSections';

export type FinancialDraft = Record<string, unknown> & { mode: FinancialMode; ves_per_usd?: string; original_amount?: string; original_currency?: string };
export const financialModes: { mode: FinancialMode; label: string }[] = [
  { mode: 'no_cost', label: 'Sin gasto' }, { mode: 'new_expense', label: 'Crear gasto' }, { mode: 'existing_expense', label: 'Vincular gasto existente' },
];
interface Props { parent: number; draft: FinancialDraft; onChange: (draft: FinancialDraft) => void; onResources: (resources: FinanceResources) => void; disabled: boolean; linkOnly?: boolean }
export function FinancialFields(props: Props) {
  const { draft, disabled, onChange, linkOnly } = props;
  return <>
    {!linkOnly && financialModes.map(({ mode, label }) => <Button key={mode} title={label} variant={draft.mode === mode ? 'primary' : 'outline'} disabled={disabled} onPress={() => onChange({ mode })} />)}
    {draft.mode !== 'no_cost' && <OwnedFinancialFields key={draft.mode} {...props} />}
  </>;
}
export function OwnedFinancialFields({ parent, draft, onChange, onResources, disabled }: Props) {
  const api = useMemo(() => vehicleFinance(parent), [parent]);
  const [resources, setResources] = useState<FinanceResources>({ accounts: [], categories: [], expenses: [] });
  const [next, setNext] = useState<string | null>(null);
  const [selector, setSelector] = useState<'account' | 'category' | 'expense' | null>(null);
  const [suggestion, setSuggestion] = useState<string | null | undefined>();
  const seen = useRef(new Set<string>());
  const request = useVehicleRequest();
  const { run, reset } = request;
  const publish = useCallback((value: FinanceResources) => { setResources(value); onResources(value); }, [onResources]);
  const refresh = useCallback(() => {
    reset(); seen.current.clear(); setNext(null);
    publish({ accounts: [], categories: [], expenses: [] });
    void run(async signal => {
      const owned = await api.resources(signal);
      const page = draft.mode === 'existing_expense' ? await api.expenses(owned, undefined, signal) : null;
      return { owned: { ...owned, expenses: page?.results || [] }, next: page?.next || null };
    }, result => { publish(result.owned); setNext(result.next); });
  }, [api, draft.mode, publish, reset, run]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  const loadMore = () => {
    if (!next) return;
    const path = next;
    void run(signal => api.expenses(resources, path, signal), page => {
      seen.current.add(path);
      const expenses = [...new Map([...(resources.expenses || []), ...page.results].map(item => [item.id, item])).values()];
      publish({ ...resources, expenses });
      setNext(page.next && !seen.current.has(page.next) ? page.next : null);
    });
  };
  const busy = disabled || request.loading;
  const currency = (expense: ExpenseOption) => resources.accounts.find(account => account.id === expense.account)?.currency_detail.code || '';
  const options = selector === 'account' ? resources.accounts.map(account => ({ id: account.id, label: `${account.name} (${account.currency_detail.code === 'VES' ? 'Bs' : 'USD'})` }))
    : selector === 'category' ? resources.categories.map(category => ({ id: category.id, label: category.name }))
      : (resources.expenses || []).map(expense => ({ id: expense.id, label: `${expense.title || `Gasto #${expense.id}`} · ${formatMoney(expense.amount, currency(expense))}`, sublabel: expense.date }));
  return <>
    <VehicleFeedback loading={request.loading} error={request.error} retry={refresh} />
    {draft.mode === 'new_expense' ? <>
      <ExpenseAmountHero
        amount={draft.original_amount || ''}
        currency={draft.original_currency === 'USD' || draft.original_currency === 'VES' ? draft.original_currency : undefined}
        accentColor="#f43f5e"
        disabled={busy}
        onAmountChange={value => onChange({ ...draft, original_amount: value })}
        onCurrencyChange={value => onChange({ ...draft, original_currency: value })}
        rateContext={draft.ves_per_usd ? `Tasa real: ${draft.ves_per_usd} VES/USD` : 'Ingrese la tasa real usada para este gasto.'}
      />
      <ExpenseAccountCards
        title="¿De dónde sale?"
        accounts={resources.accounts.map(account => ({ id: account.id, name: account.name, detail: account.currency_detail.code === 'VES' ? 'Bs' : account.currency_detail.code }))}
        selectedId={draft.account as number | undefined}
        disabled={busy}
        loading={request.loading}
        onSelect={value => onChange({ ...draft, account: value })}
      />
      <ExpenseCategoryCard
        title="¿En qué se usó?"
        name={resources.categories.find(item => item.id === draft.category)?.name}
        subtitle="Gasto"
        accentColor="#f43f5e"
        disabled={busy}
        loading={request.loading}
        onPress={() => { if (!busy) setSelector('category'); }}
      />
      <Typography variant="caption">El servidor convierte el monto a la moneda de la cuenta y redondea a cuatro decimales. El monto original se conserva.</Typography>
    </> : <>
      <Button title={`Gasto: ${draft.expense ? `#${draft.expense}` : 'Seleccionar'}`} variant="outline" disabled={busy} onPress={() => setSelector('expense')} />
      {!request.loading && !resources.expenses?.length && <Typography>No hay gastos válidos en las páginas cargadas.</Typography>}
      {next && <Button title="Cargar más gastos" variant="outline" disabled={busy} onPress={loadMore} />}
      <Typography variant="caption">Vincular no vuelve a descontar saldo. Ingrese la tasa real del gasto; no se puede recuperar una tasa histórica desconocida.</Typography>
    </>}
    <Input label="Bs por 1 USD *" value={draft.ves_per_usd || ''} keyboardType="decimal-pad" editable={!busy} onChangeText={value => onChange({ ...draft, ves_per_usd: value })} />
    <Typography variant="caption">Tasa manual y editable. Se enviará exactamente el valor visible, no una cotización automática.</Typography>
    <Button title="Consultar sugerencia BCV guardada" variant="outline" disabled={busy} onPress={() => void run(signal => api.suggestion(signal), setSuggestion)} />
    {suggestion === null && <Typography>No hay una sugerencia verificable. Ingrese la tasa real manualmente.</Typography>}
    {suggestion && <>
      <Typography>Sugerencia del backend: {formatMoney(suggestion, 'VES')} por 1 USD. No acredita la tasa histórica y puede tener precisión limitada.</Typography>
      <Button title="Usar esta sugerencia y revisar" variant="outline" disabled={busy} onPress={() => onChange({ ...draft, ves_per_usd: suggestion })} />
    </>}
    <Button title="Actualizar opciones" variant="outline" disabled={busy} onPress={refresh} />
    <SelectModal isVisible={selector !== null && !busy} title="Seleccionar recurso propio" options={options} selectedValue={selector ? draft[selector] as number | undefined : undefined} onClose={() => setSelector(null)} onSelect={option => {
      if (!busy && selector) onChange({ ...draft, [selector]: option.id });
      setSelector(null);
    }} />
  </>;
}
