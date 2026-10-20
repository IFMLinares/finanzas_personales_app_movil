import React, { useCallback } from 'react';
import { ActivityIndicator, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Typography } from '@/components/ui/Typography';
import { SelectModal } from '@/components/ui/SelectModal';
import { VehicleFeedback } from './VehicleScreen';
import { FinanceResourcesController } from '@/hooks/useVehicleFinanceResources';
import { OfficialRateState } from '@/hooks/useVehicleOfficialRate';
import { ExpenseOption, FinancialDraft, FinancialMode, formatMoney } from '@/utils/vehicleFinance';
import { ExpenseAccountCards, ExpenseAmountHero, ExpenseCategoryCard } from '@/components/finance/ExpenseCreationSections';

export const financialModes: { mode: FinancialMode; label: string }[] = [
  { mode: 'no_cost', label: 'Sin gasto' }, { mode: 'new_expense', label: 'Crear gasto' }, { mode: 'existing_expense', label: 'Vincular gasto existente' },
];

interface Props {
  draft: FinancialDraft;
  onChange: (draft: FinancialDraft) => void;
  controller: FinanceResourcesController;
  rateState: OfficialRateState;
  disabled: boolean;
  linkOnly?: boolean;
}

export function FinancialFields(props: Props) {
  const { draft, disabled, onChange } = props;
  return <>
    {!props.linkOnly && financialModes.map(({ mode, label }) => <Button key={mode} title={label} variant={draft.mode === mode ? 'primary' : 'outline'} disabled={disabled} onPress={() => onChange({ mode })} />)}
    {draft.mode !== 'no_cost' && <OwnedFinancialFields key={draft.mode} {...props} />}
  </>;
}

export function OwnedFinancialFields({ draft, onChange, controller, rateState, disabled, linkOnly }: Props) {
  const [selector, setSelector] = React.useState<'account' | 'category' | 'expense' | null>(null);
  const busy = disabled || controller.loading;
  const controllerRef = React.useRef(controller);
  controllerRef.current = controller;

  React.useEffect(() => {
    return () => { controllerRef.current.cancel(); };
  }, []);

  const openSelector = useCallback((type: 'account' | 'category' | 'expense') => {
    setSelector(type);
    if (type === 'expense') controller.loadExpenses();
  }, [controller]);

  const closeSelector = useCallback(() => {
    controller.cancel();
    setSelector(null);
  }, [controller]);

  const handleEndReached = useCallback(() => {
    if (!controller.loading && !controller.error && controller.next) {
      controller.loadMore();
    }
  }, [controller]);

  const currency = (expense: ExpenseOption) => controller.resources.accounts.find(account => account.id === expense.account)?.currency_detail.code || '';
  const options = selector === 'account' ? controller.resources.accounts.map(account => ({ id: account.id, label: `${account.name} (${account.currency_detail.code === 'VES' ? 'Bs' : 'USD'})` }))
    : selector === 'category' ? controller.resources.categories.map(category => ({ id: category.id, label: category.name }))
      : (controller.resources.expenses || []).map(expense => ({ id: expense.id, label: `${expense.title || `Gasto #${expense.id}`} · ${formatMoney(expense.amount, currency(expense))}`, sublabel: expense.date }));

  const rateAccessory = (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Actualizar tasa BCV"
      disabled={busy || rateState.loading}
      onPress={rateState.refresh}
      className="h-full justify-center pl-2"
    >
      {rateState.loading ? (
        <ActivityIndicator size="small" color="#465fff" />
      ) : (
        <Ionicons name="refresh-outline" size={20} color={busy ? '#64748b' : '#465fff'} />
      )}
    </TouchableOpacity>
  );

  const rateCaption = rateState.error
    ? rateState.error
    : rateState.publicationDate
      ? `Tasa oficial BCV del ${rateState.publicationDate}: ${formatMoney(rateState.rate || undefined, 'VES')} por 1 USD.`
      : 'Tasa manual y editable. Se enviará exactamente el valor visible, no una cotización automática.';

  return <>
    <VehicleFeedback loading={controller.loading} error={controller.error} retry={controller.retry} />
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
        accounts={controller.resources.accounts.map(account => ({ id: account.id, name: account.name, detail: account.currency_detail.code === 'VES' ? 'Bs' : account.currency_detail.code }))}
        selectedId={draft.account as number | undefined}
        disabled={busy}
        loading={controller.loading}
        onSelect={value => onChange({ ...draft, account: value })}
      />
      <ExpenseCategoryCard
        title="¿En qué se usó?"
        name={controller.resources.categories.find(item => item.id === draft.category)?.name}
        subtitle="Gasto"
        accentColor="#f43f5e"
        disabled={busy}
        loading={controller.loading}
        onPress={() => { if (!busy) openSelector('category'); }}
      />
      <Typography variant="caption">El servidor convierte el monto a la moneda de la cuenta y redondea a cuatro decimales. El monto original se conserva.</Typography>
    </> : <>
      <Button title={`Gasto: ${draft.expense ? `#${draft.expense}` : 'Seleccionar'}`} variant="outline" disabled={busy} onPress={() => openSelector('expense')} />
      {!controller.loading && !controller.next && !(controller.resources.expenses || []).length && <Typography>No hay gastos válidos en las páginas cargadas.</Typography>}
      <Typography variant="caption">Vincular no vuelve a descontar saldo. Ingrese la tasa real del gasto; no se puede recuperar una tasa histórica desconocida.</Typography>
    </>}
    <Input
      label="Bs por 1 USD *"
      value={draft.ves_per_usd || ''}
      keyboardType="decimal-pad"
      editable={!busy}
      trailingAccessory={rateAccessory}
      onChangeText={value => { rateState.markTouched(); onChange({ ...draft, ves_per_usd: value }); }}
    />
    <Typography variant="caption">{rateCaption}</Typography>
    <SelectModal
      isVisible={selector !== null && !disabled}
      title="Seleccionar recurso propio"
      options={options}
      selectedValue={selector ? draft[selector] as number | undefined : undefined}
      onClose={closeSelector}
      onSelect={option => {
        if (!busy && selector) onChange({ ...draft, [selector]: option.id });
        closeSelector();
      }}
      paginated={selector === 'expense'}
      onEndReached={selector === 'expense' ? handleEndReached : undefined}
      loadingMore={controller.loading}
      loadingMoreError={controller.error}
      onRetryLoadMore={controller.retry}
      hasMore={!!controller.next}
      next={controller.next}
    />
  </>;
}

export default FinancialFields;
