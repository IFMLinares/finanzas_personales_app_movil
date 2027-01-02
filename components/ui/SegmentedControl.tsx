import React from 'react';
import { View, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from './Typography';

export interface Segment<T> {
  value: T;
  label: string;
  /** Full name for screen readers when the label is shortened. */
  accessibilityLabel?: string;
}

export function SegmentedControl<T extends string | undefined>({ label, segments, value, onChange, locked, className = '' }: {
  label: string;
  segments: readonly Segment<T>[];
  value: T;
  onChange: (value: T) => void;
  locked?: boolean;
  className?: string;
}) {
  return (
    <View accessibilityLabel={label} className={`flex-row p-1 gap-1 rounded-2xl bg-white/5 ${className}`}>
      {segments.map(segment => {
        const selected = value === segment.value;
        return (
          <TouchableOpacity
            key={segment.label}
            accessibilityRole="button"
            accessibilityLabel={segment.accessibilityLabel || segment.label}
            accessibilityState={locked ? { selected, disabled: true } : { selected }}
            disabled={locked}
            onPress={() => onChange(segment.value)}
            className={`flex-auto px-1 rounded-xl items-center justify-center ${locked ? 'flex-row ' : ''}${selected ? 'bg-brand-500' : ''}`}
            style={{ minHeight: 48 }}
          >
            {locked && selected && <Ionicons name="lock-closed-outline" size={14} color="white" style={{ marginRight: 4 }} />}
            <Typography weight="semibold" numberOfLines={1} className={selected ? 'text-white' : 'text-ink-secondary'} style={{ fontSize: 15, lineHeight: 20 }}>
              {segment.label}
            </Typography>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}
