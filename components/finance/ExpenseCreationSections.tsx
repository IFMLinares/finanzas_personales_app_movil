import React from 'react';
import { ActivityIndicator, ScrollView, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/components/ui/Typography';
import { formatCurrency } from '@/utils/formatters';

export type ExpenseCurrency = 'USD' | 'VES';

interface ExpenseAmountHeroProps {
  amount: string;
  currency?: ExpenseCurrency;
  accentColor: string;
  compact?: boolean;
  showCurrencySelector?: boolean;
  disabled?: boolean;
  onAmountChange?: (value: string) => void;
  onCurrencyChange?: (currency: ExpenseCurrency) => void;
  secondaryAmount?: string;
  secondarySymbol?: string;
  rateContext?: string;
}

export function ExpenseAmountHero({
  amount,
  currency,
  accentColor,
  compact = false,
  showCurrencySelector = true,
  disabled = false,
  onAmountChange,
  onCurrencyChange,
  secondaryAmount,
  secondarySymbol,
  rateContext,
}: ExpenseAmountHeroProps) {
  const fontSize = compact ? 48 : onAmountChange
    ? amount.length > 18 ? 28 : amount.length > 12 ? 36 : amount.length > 6 ? 48 : 64
    : amount.length > 6 ? 64 : 80;
  const symbol = currency === 'USD' ? '$' : currency === 'VES' ? 'BS' : '';
  const nextCurrency: ExpenseCurrency = currency === 'VES' ? 'USD' : 'VES';

  return <View className={`justify-center items-center px-4 ${compact ? 'py-8' : 'flex-1'}`}>
    {showCurrencySelector && <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Cambiar moneda original"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => onCurrencyChange?.(nextCurrency)}
      activeOpacity={0.7}
      className="bg-white/5 px-4 py-2 rounded-full border border-white/10 mb-6 flex-row items-center"
    >
      <Ionicons name="swap-vertical" size={14} color="#94a3b8" />
      <Typography className="text-ink-tertiary ml-2 uppercase text-xs" weight="bold">
        {currency ? `Entrada en ${currency}` : 'Seleccionar moneda'}
      </Typography>
    </TouchableOpacity>}

    <View className="flex-row items-center justify-center max-w-full px-2">
      <Typography className="tracking-tighter" weight="bold" style={{ fontSize, color: accentColor }}>
        {symbol}{symbol ? ' ' : ''}
      </Typography>
      {onAmountChange ? <TextInput
        accessibilityLabel="Monto original"
        value={amount}
        placeholder="0.00"
        placeholderTextColor={accentColor}
        onChangeText={onAmountChange}
        editable={!disabled}
        keyboardType="decimal-pad"
        selectionColor={accentColor}
        className="tracking-tighter font-outfitBold text-center"
        style={{ fontSize, color: accentColor, width: '85%' }}
      /> : <Typography className="tracking-tighter shrink" weight="bold" numberOfLines={1} adjustsFontSizeToFit style={{ fontSize, color: accentColor }}>
        {formatCurrency(amount)}
      </Typography>}
    </View>

    {secondaryAmount !== undefined && <Typography variant={compact ? 'caption' : 'h3'} className="text-ink-muted mt-2" weight="semibold">
      ~ {secondarySymbol} {formatCurrency(secondaryAmount)}
    </Typography>}
    {rateContext && <View className="flex-row items-center mt-6">
      <Ionicons name="information-circle-outline" size={14} color="#64748b" />
      <Typography variant="caption" className="text-ink-tertiary ml-1">{rateContext}</Typography>
    </View>}
  </View>;
}

export interface ExpenseAccountChoice {
  id: string | number;
  name: string;
  detail: string;
}

interface ExpenseAccountCardsProps {
  title: string;
  accounts: ExpenseAccountChoice[];
  selectedId: string | number | null | undefined;
  onSelect: (id: string | number) => void;
  disabled?: boolean;
  loading?: boolean;
  accentColor?: string;
}

export function ExpenseAccountCards({ title, accounts, selectedId, onSelect, disabled = false, loading = false, accentColor = '#10b981' }: ExpenseAccountCardsProps) {
  return <>
    <Typography variant="h3" weight="bold" className="mb-4 text-white">{title}</Typography>
    {loading ? <ActivityIndicator color={accentColor} /> : <ScrollView horizontal showsHorizontalScrollIndicator={false} className="mb-8 flex-row" contentContainerStyle={{ gap: 12 }}>
      {accounts.map(account => {
        const selected = selectedId === account.id;
        return <TouchableOpacity
          key={account.id}
          accessibilityRole="button"
          accessibilityState={{ selected, disabled }}
          disabled={disabled}
          onPress={() => onSelect(account.id)}
          className={`px-5 py-4 rounded-2xl border ${selected ? 'border-emerald-500 bg-emerald-500/10' : 'border-white/5 bg-white/5'}`}
        >
          <Typography variant="label" weight="bold" className={selected ? 'text-white' : 'text-ink-tertiary'}>{account.name}</Typography>
          <Typography variant="caption" className={selected ? 'text-white/80' : 'text-ink-muted'}>{account.detail}</Typography>
        </TouchableOpacity>;
      })}
    </ScrollView>}
  </>;
}

interface ExpenseCategoryCardProps {
  title: string;
  name?: string;
  subtitle: string;
  icon?: string;
  accentColor: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
}

export function ExpenseCategoryCard({ title, name, subtitle, icon = 'grid-outline', accentColor, onPress, disabled = false, loading = false }: ExpenseCategoryCardProps) {
  return <>
    <Typography variant="h3" weight="bold" className="mb-4 text-white">{title}</Typography>
    {loading ? <ActivityIndicator color={accentColor} /> : <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Seleccionar categoría financiera"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className="flex-row items-center justify-between bg-white/5 border border-white/10 p-5 rounded-2xl"
    >
      <View className="flex-row items-center">
        <View className="w-10 h-10 rounded-xl bg-white/5 justify-center items-center mr-4">
          <Ionicons name={icon as any} size={20} color={accentColor} />
        </View>
        <View>
          <Typography weight="bold" className="text-white">{name || 'Seleccionar Categoría'}</Typography>
          <Typography variant="caption" className="text-ink-tertiary">{subtitle}</Typography>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={18} color="#475569" />
    </TouchableOpacity>}
  </>;
}

interface ExpenseConfirmationButtonProps {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  accentColor?: string;
}

export function ExpenseConfirmationButton({ title, onPress, disabled = false, loading = false, accentColor = '#f43f5e' }: ExpenseConfirmationButtonProps) {
  return <TouchableOpacity
    accessibilityRole="button"
    className={`w-full h-16 rounded-2xl justify-center items-center flex-row ${disabled || loading ? 'opacity-50' : ''}`}
    style={{ backgroundColor: accentColor }}
    activeOpacity={0.8}
    onPress={onPress}
    disabled={disabled || loading}
  >
    {loading ? <ActivityIndicator color="#fff" /> : <>
      <Ionicons name="checkmark-circle" size={24} color="white" className="mr-2" />
      <Typography variant="h3" weight="bold" className="text-white">{title}</Typography>
    </>}
  </TouchableOpacity>;
}
