import React, { useCallback } from 'react';
import { View, ScrollView, TouchableOpacity, TextInput, KeyboardAvoidingView, Platform, BackHandler } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { Typography } from '@/components/ui/Typography';
import { Button } from '@/components/ui/Button';
import { displayRate, errorText, TRANSACTION_TYPE_NAMES, TransactionType } from '@/utils/transactionEntry';
import { ENTRY_TEXT, EntryAmount, EntryHeader, TypeSegmentedControl } from './EntryChrome';

const FIELD_ERRORS = ['amount', 'account', 'destination_account', 'exchange_rate', 'category', 'title', 'notes', 'date'];

const boxClass = (error: unknown) =>
  `px-4 rounded-2xl border ${errorText(error) ? 'border-error-500 bg-error-500/5' : 'border-white/10 bg-white/5'}`;

function FieldLabel({ label, optional }: { label: string; optional?: boolean }) {
  return (
    <Typography weight="semibold" className="text-ink-secondary uppercase ml-1 mb-1" style={ENTRY_TEXT.label}>
      {label}
      {optional ? <Typography className="text-ink-secondary normal-case" style={ENTRY_TEXT.label}> (opcional)</Typography> : null}
    </Typography>
  );
}

function FieldError({ error }: { error: unknown }) {
  const message = errorText(error);
  if (!message) return null;
  return <Typography accessibilityRole="alert" variant="caption" className="text-error-500 mt-1 ml-1" style={ENTRY_TEXT.detail}>{message}</Typography>;
}

function SelectField({ name, label, optional, value, placeholder, detail, error, onPress }: {
  name: string;
  label: string;
  optional?: boolean;
  value?: string;
  placeholder: string;
  detail?: string;
  error?: unknown;
  onPress: () => void;
}) {
  return (
    <View testID={`field-${name}`}>
      <FieldLabel label={label} optional={optional} />
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`${label}${optional ? ' (opcional)' : ''}: ${value || placeholder}`}
        accessibilityHint={detail}
        onPress={onPress}
        className={`flex-row items-center justify-between py-2 ${boxClass(error)}`}
        style={{ minHeight: 54 }}
      >
        <View className="flex-1 mr-2">
          <Typography numberOfLines={1} className={value ? 'text-white' : 'text-ink-secondary'} style={ENTRY_TEXT.value}>{value || placeholder}</Typography>
          {!!detail && <Typography variant="caption" className="text-ink-secondary" style={ENTRY_TEXT.detail}>{detail}</Typography>}
        </View>
        <Ionicons name="chevron-forward" size={18} color="#94a3b8" />
      </TouchableOpacity>
      <FieldError error={error} />
    </View>
  );
}

function TextField({ name, label, value, placeholder, error, onChange }: {
  name: string;
  label: string;
  value: string;
  placeholder: string;
  error?: unknown;
  onChange: (value: string) => void;
}) {
  return (
    <View testID={`field-${name}`}>
      <FieldLabel label={label} optional />
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="#94a3b8"
        className={`text-white ${boxClass(error)}`}
        style={{ height: 54, fontSize: 16, fontFamily: 'Outfit_400Regular' }}
      />
      <FieldError error={error} />
    </View>
  );
}

export interface RateProps {
  source: 'BCV' | 'MANUAL';
  value: string;
  from: string;
  to: string;
  onSourceChange: (source: 'BCV' | 'MANUAL') => void;
  onChange: (value: string) => void;
}

function RateField({ rate, error }: { rate: RateProps; error?: unknown }) {
  return (
    <View testID="field-exchange_rate">
      <FieldLabel label="Tasa de cambio" />
      <View className="p-3 rounded-2xl border border-white/10 bg-white/5">
        <View className="flex-row p-1 gap-1 rounded-xl bg-white/5 mb-2">
          {(['BCV', 'MANUAL'] as const).map(source => {
            const name = source === 'BCV' ? 'Oficial' : 'Manual';
            const selected = rate.source === source;
            return (
              <TouchableOpacity
                key={source}
                accessibilityRole="button"
                accessibilityLabel={`Tasa ${name}`}
                accessibilityState={{ selected }}
                onPress={() => rate.onSourceChange(source)}
                className={`flex-1 rounded-lg items-center justify-center ${selected ? 'bg-brand-500' : ''}`}
                style={{ minHeight: 44 }}
              >
                <Typography weight="semibold" className={selected ? 'text-white' : 'text-ink-secondary'} style={ENTRY_TEXT.control}>{name}</Typography>
              </TouchableOpacity>
            );
          })}
        </View>
        <View className="flex-row items-center gap-2">
          <Typography className="text-ink-secondary" style={ENTRY_TEXT.value}>{`1 ${rate.from} =`}</Typography>
          {rate.source === 'MANUAL' ? (
            <TextInput
              accessibilityLabel="Tasa manual"
              value={rate.value}
              onChangeText={rate.onChange}
              keyboardType="decimal-pad"
              selectTextOnFocus
              placeholder="0,00"
              placeholderTextColor="#94a3b8"
              className="flex-1 min-w-0 px-3 rounded-xl border border-brand-500 bg-gray-950 text-white"
              style={{ height: 48, fontSize: 16, fontFamily: 'Outfit_600SemiBold' }}
            />
          ) : (
            <Typography weight="semibold" className="flex-1 px-3 text-white" style={ENTRY_TEXT.value}>{displayRate(rate.value)}</Typography>
          )}
          <Typography className="text-ink-secondary" style={ENTRY_TEXT.value}>{rate.to}</Typography>
        </View>
      </View>
      <FieldError error={error} />
    </View>
  );
}

export function DataStep({
  type, amount, symbol, errors, saving, dateLabel, categoryName, accountName, accountDetail,
  destinationName, destinationDetail, rate, title, notes,
  onTypeChange, onBack, onPickCategory, onPickAccount, onPickDestination, onPickDate, onTitleChange, onNotesChange, onSave,
}: {
  type: TransactionType;
  amount: string;
  symbol: string;
  errors: Record<string, unknown>;
  saving: boolean;
  dateLabel: string;
  categoryName?: string;
  accountName?: string;
  accountDetail?: string;
  destinationName?: string;
  destinationDetail?: string;
  rate: RateProps | null;
  title: string;
  notes: string;
  onTypeChange: (type: TransactionType) => void;
  onBack: () => void;
  onPickCategory: () => void;
  onPickAccount: () => void;
  onPickDestination: () => void;
  onPickDate: () => void;
  onTitleChange: (value: string) => void;
  onNotesChange: (value: string) => void;
  onSave: () => void;
}) {
  // Focus-scoped so a screen pushed on top keeps its own hardware back.
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]));

  const isTransfer = type === 'TR';
  const saveLabel = `Guardar ${TRANSACTION_TYPE_NAMES[type].toLowerCase()}`;
  const otherErrors = Object.keys(errors).filter(key => !FIELD_ERRORS.includes(key)).map(key => errorText(errors[key])).filter(Boolean);
  // A rate error must stay visible even if the rate field is not.
  const hiddenRateError = rate ? '' : errorText(errors.exchange_rate);

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} className="flex-1">
      <EntryHeader icon="arrow-back" label="Volver al monto" onPress={onBack} title="Nuevo movimiento" />
      <TypeSegmentedControl value={type} onChange={onTypeChange} />
      <ScrollView className="flex-1 px-5" keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12, gap: 12 }}>
        <View className="items-center mt-2">
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Editar monto" onPress={onBack} className="items-center px-4 py-1" style={{ minHeight: 44 }}>
            <EntryAmount type={type} amount={amount} symbol={symbol} size={42} />
            <Typography className="text-ink-secondary" style={ENTRY_TEXT.label}>Tocar para editar</Typography>
          </TouchableOpacity>
          <FieldError error={errors.amount} />
        </View>
        <FieldError error={[...otherErrors, hiddenRateError].filter(Boolean).join(' ')} />

        {isTransfer ? (
          <>
            <SelectField name="account" label="Desde" value={accountName} placeholder="Seleccionar cuenta" detail={accountDetail} error={errors.account} onPress={onPickAccount} />
            <SelectField name="destination_account" label="Hacia" value={destinationName} placeholder="Seleccionar cuenta" detail={destinationDetail} error={errors.destination_account} onPress={onPickDestination} />
            {rate && <RateField rate={rate} error={errors.exchange_rate} />}
          </>
        ) : (
          <>
            <SelectField name="category" label="Categoría" optional value={categoryName} placeholder="Seleccionar categoría" error={errors.category} onPress={onPickCategory} />
            <SelectField name="account" label="Cuenta" value={accountName} placeholder="Seleccionar cuenta" error={errors.account} onPress={onPickAccount} />
            <TextField name="title" label="Concepto" value={title} placeholder={type === 'IN' ? 'Ej. Quincena, Venta' : 'Ej. Almuerzo, Gasolina'} error={errors.title} onChange={onTitleChange} />
            <TextField name="notes" label="Notas" value={notes} placeholder="Notas adicionales" error={errors.notes} onChange={onNotesChange} />
          </>
        )}
        <SelectField name="date" label="Fecha" value={dateLabel} placeholder="Seleccionar fecha" error={errors.date} onPress={onPickDate} />
      </ScrollView>
      <View className="shrink-0 px-5 py-3">
        <Button
          title={saveLabel}
          accessibilityRole="button"
          accessibilityLabel={saveLabel}
          accessibilityState={{ disabled: saving, busy: saving }}
          loading={saving}
          disabled={saving}
          onPress={onSave}
        />
      </View>
    </KeyboardAvoidingView>
  );
}
