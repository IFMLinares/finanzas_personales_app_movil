import React, { useCallback } from 'react';
import { ActivityIndicator, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Typography } from '@/components/ui/Typography';
import { SelectModal } from '@/components/ui/SelectModal';
import { VehicleFeedback } from './VehicleScreen';
import { FinanceResourcesController } from '@/hooks/useVehicleFinanceResources';
import { OfficialRateState } from '@/hooks/useVehicleOfficialRate';
import { ExpenseOption, FinancialDraft, FinancialMode, formatMoney, formatMoneyAmount } from '@/utils/vehicleFinance';
import { ExpenseAccountCards, ExpenseAmountHero, ExpenseCategoryCard } from '@/components/finance/ExpenseCreationSections';
import { ExpensePickerScreen } from './ExpensePickerScreen';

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
  onCreateExpense?: () => void;
}

export function FinancialFields(props: Props) {
  const { draft, disabled, onChange } = props;
  const descriptions = { no_cost: 'No modifica tus cuentas. Solo guarda el registro del vehículo.', new_expense: 'Registra el pago en Finanzas y lo asocia al vehículo.', existing_expense: 'Usa un gasto que ya registraste. No vuelve a descontar saldo.' };
  return <>
    {!props.linkOnly && <View className="gap-3">
      <Typography variant="h3" weight="bold">¿Cómo registraste este gasto?</Typography>
      <View className="flex-row gap-2">
        {financialModes.map(({ mode, label }) => <TouchableOpacity key={mode} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: draft.mode === mode, disabled }} disabled={disabled} onPress={() => mode === 'new_expense' && props.onCreateExpense ? props.onCreateExpense() : onChange({ mode })} className={`flex-1 items-center justify-center rounded-2xl border px-2 py-4 gap-2 ${draft.mode === mode ? 'bg-brand-500/20 border-brand-500' : 'bg-white/5 border-white/10'}`}>
          <Ionicons name={mode === 'no_cost' ? 'document-text-outline' : mode === 'new_expense' ? 'add-circle-outline' : 'link-outline'} size={22} color={draft.mode === mode ? '#465fff' : '#94a3b8'} />
          <Typography variant="caption" weight="bold">{mode === 'existing_expense' ? 'Vincular' : label}</Typography>
        </TouchableOpacity>)}
      </View>
      <Typography variant="caption" className="text-gray-400">{descriptions[draft.mode]}</Typography>
    </View>}
    {draft.mode !== 'no_cost' && <OwnedFinancialFields key={draft.mode} {...props} />}
  </>;
}

export function OwnedFinancialFields({ draft, onChange, controller, rateState, disabled, linkOnly }: Props) {
  const [selector, setSelector] = React.useState<'account' | 'category' | 'expense' | null>(null);
  const [conversionOpen, setConversionOpen] = React.useState(false);
  const busy = disabled || controller.loading;
  const cancel = controller.cancel;
  React.useEffect(() => {
    return () => { cancel(); };
  }, [cancel]);

  const openSelector = useCallback((type: 'account' | 'category' | 'expense') => {
    setSelector(type);
  }, []);

  const closeSelector = useCallback(() => {
    controller.cancel();
    setSelector(null);
  }, [controller]);

  const currency = (expense: ExpenseOption) => controller.resources.accounts.find(account => account.id === expense.account)?.currency_detail.code || '';
  const options = selector === 'account' ? controller.resources.accounts.map(account => ({ id: account.id, label: `${account.name} (${account.currency_detail.code === 'VES' ? 'Bs' : 'USD'})` }))
    : selector === 'category' ? controller.resources.categories.map(category => ({ id: category.id, label: category.name }))
      : (controller.resources.expenses || []).map(expense => ({ id: expense.id, label: `${expense.title || `Gasto #${expense.id}`} · ${formatMoneyAmount(expense.amount, currency(expense))}`, sublabel: expense.date }));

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
        rateContext={draft.ves_per_usd ? 'Conversión preparada. Puedes revisarla antes de guardar.' : 'Preparando conversión del gasto.'}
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
      <Button title={`Gasto: ${draft.expense ? `#${draft.expense}` : 'Seleccionar'}`} variant="outline" disabled={busy || linkOnly} onPress={() => openSelector('expense')} />
      {!!draft.expense && <Typography variant="caption">{controller.resources.expenses?.find(item => item.id === draft.expense)?.title || `Gasto #${draft.expense}`} · Vincular no vuelve a descontar saldo.</Typography>}
    </>}
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Revisar conversión" accessibilityState={{ expanded: conversionOpen }} onPress={() => setConversionOpen(value => !value)} className="flex-row items-center justify-between bg-white/5 border border-white/10 rounded-2xl p-4">
      <View className="flex-1"><Typography weight="semibold">Conversión del gasto</Typography><Typography variant="caption" className="text-gray-400">{rateState.loading ? 'Preparando conversión…' : draft.ves_per_usd ? 'Lista · revisar solo si lo necesitas' : 'Necesita tu atención'}</Typography></View>
      <Ionicons name={conversionOpen ? 'chevron-up' : 'chevron-down'} size={18} color="#64748b" />
    </TouchableOpacity>
    {(conversionOpen || (!rateState.loading && !draft.ves_per_usd)) && <View className="bg-white/5 rounded-2xl border border-white/10 p-4 gap-2">
      <Typography variant="caption">Para un gasto anterior, verifica que esta sea la tasa realmente utilizada. La cotización de hoy no representa necesariamente ese pago.</Typography>
      <Input
      label="Bs por 1 USD *"
      value={draft.ves_per_usd || ''}
      keyboardType="decimal-pad"
      editable={!busy}
      trailingAccessory={rateAccessory}
      onChangeText={value => { rateState.markTouched(); onChange({ ...draft, ves_per_usd: value }); }}
    />
    <Typography variant="caption">{rateCaption}</Typography>
    </View>}
    {selector === 'expense' && !disabled && <ExpensePickerScreen parent={controller.parent} resources={controller.resources} selected={draft.expense as number | undefined} onClose={closeSelector} onSelect={expense => {
      controller.includeExpense(expense);
      onChange({ ...draft, expense: expense.id });
      closeSelector();
    }} />}
    <SelectModal
      isVisible={selector !== null && selector !== 'expense' && !disabled}
      title="Seleccionar recurso propio"
      options={options}
      selectedValue={selector ? draft[selector] as number | undefined : undefined}
      onClose={closeSelector}
      onSelect={option => {
        if (!busy && selector) onChange({ ...draft, [selector]: option.id });
        closeSelector();
      }}
    />
  </>;
}

export default FinancialFields;
