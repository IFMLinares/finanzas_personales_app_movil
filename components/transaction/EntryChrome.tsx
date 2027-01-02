import React from 'react';
import { View, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/components/ui/Typography';
import { formatCurrency } from '@/utils/formatters';
import { TRANSACTION_TYPE_NAMES, TransactionType } from '@/utils/transactionEntry';

// Exact sizes: NativeWind resolves rem against 14 on native, so `text-xs` would render at 10.5.
export const ENTRY_TEXT = {
  title: { fontSize: 18, lineHeight: 24 },
  value: { fontSize: 16, lineHeight: 22 },
  control: { fontSize: 15, lineHeight: 20 },
  detail: { fontSize: 14, lineHeight: 19 },
  label: { fontSize: 13, lineHeight: 18 },
} as const;

export function EntryHeader({ icon, label, onPress, title, subtitle, disabled }: {
  icon: 'close' | 'arrow-back';
  label: string;
  onPress: () => void;
  title?: string;
  subtitle?: string;
  disabled?: boolean;
}) {
  return (
    <View className="flex-row items-center justify-between px-5 py-2">
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={disabled === undefined ? undefined : { disabled }}
        disabled={disabled}
        onPress={onPress}
        className="w-11 h-11 rounded-xl bg-white/5 items-center justify-center"
      >
        <Ionicons name={icon} size={22} color="white" />
      </TouchableOpacity>
      <View className="items-center">
        {!!title && <Typography accessibilityRole="header" weight="semibold" className="text-white" style={ENTRY_TEXT.title}>{title}</Typography>}
        {!!subtitle && <Typography className="text-ink-secondary" style={ENTRY_TEXT.label}>{subtitle}</Typography>}
      </View>
      <View className="w-11" />
    </View>
  );
}

export function TypeSegmentedControl({ value, onChange, locked }: {
  value: TransactionType;
  onChange: (type: TransactionType) => void;
  locked?: boolean;
}) {
  return (
    <View accessibilityLabel="Tipo de movimiento" className="flex-row mx-5 p-1 gap-1 rounded-2xl bg-white/5">
      {(['EX', 'IN', 'TR'] as const).map(type => (
        <TouchableOpacity
          key={type}
          accessibilityRole="button"
          accessibilityLabel={TRANSACTION_TYPE_NAMES[type]}
          accessibilityState={locked ? { selected: value === type, disabled: true } : { selected: value === type }}
          disabled={locked}
          onPress={() => onChange(type)}
          className={`flex-auto px-1 rounded-xl items-center justify-center ${locked ? 'flex-row ' : ''}${value === type ? 'bg-brand-500' : ''}`}
          style={{ minHeight: 48 }}
        >
          {locked && value === type && <Ionicons name="lock-closed-outline" size={14} color="white" style={{ marginRight: 4 }} />}
          <Typography weight="semibold" numberOfLines={1} className={value === type ? 'text-white' : 'text-ink-secondary'} style={ENTRY_TEXT.control}>
            {TRANSACTION_TYPE_NAMES[type]}
          </Typography>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const AMOUNT_COLORS: Record<TransactionType, string> = { EX: '#f43f5e', IN: '#12b76a', TR: '#8b9aff' };
const AMOUNT_SIGNS: Record<TransactionType, string> = { EX: '- ', IN: '+ ', TR: '' };

export function EntryAmount({ type, amount, symbol, size }: {
  type: TransactionType;
  amount: string;
  symbol: string;
  size: number;
}) {
  const filled = Number(amount) > 0;
  return (
    <Typography
      testID="entry-amount"
      variant="h1"
      weight="bold"
      numberOfLines={1}
      adjustsFontSizeToFit
      style={{ color: filled ? AMOUNT_COLORS[type] : '#94a3b8', fontSize: size, lineHeight: size * 1.2, fontVariant: ['tabular-nums'] }}
    >
      {filled ? AMOUNT_SIGNS[type] : ''}
      {symbol ? <Typography weight="bold" style={{ color: filled ? AMOUNT_COLORS[type] : '#94a3b8', fontSize: size * 0.58, lineHeight: size * 1.2 }}>{symbol} </Typography> : null}
      {formatCurrency(amount)}
    </Typography>
  );
}
