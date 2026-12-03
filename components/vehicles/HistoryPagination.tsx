import React from 'react';
import { TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/components/ui/Typography';

export function HistoryPagination({ page, totalPages, previous, next, busy, onPrevious, onNext, pageSize, onPageSize }: {
  page: number; totalPages: number; previous: boolean; next: boolean; busy: boolean;
  onPrevious: () => void; onNext: () => void; pageSize?: number; onPageSize?: (size: 10 | 20 | 50) => void;
}) {
  return <View className="flex-row flex-wrap items-center justify-between gap-3">
    <View className="flex-row items-center bg-white/5 border border-white/10 rounded-2xl px-1 py-1">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Página anterior" disabled={!previous || busy} onPress={onPrevious} className={`w-10 h-10 items-center justify-center ${!previous || busy ? 'opacity-30' : ''}`}>
        <Ionicons name="chevron-back" size={20} color="white" />
      </TouchableOpacity>
      <Typography variant="caption" weight="bold" className="px-2">Página {page} / {Math.max(1, totalPages)}</Typography>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Página siguiente" disabled={!next || busy} onPress={onNext} className={`w-10 h-10 items-center justify-center ${!next || busy ? 'opacity-30' : ''}`}>
        <Ionicons name="chevron-forward" size={20} color="white" />
      </TouchableOpacity>
    </View>
    {onPageSize && <View className="flex-row items-center bg-white/5 border border-white/10 rounded-2xl p-1">
      {([10, 20, 50] as const).map(size => <TouchableOpacity key={size} accessibilityRole="button" accessibilityLabel={`${size} registros por página`} accessibilityState={{ selected: pageSize === size }} disabled={busy} onPress={() => onPageSize(size)} className={`w-9 h-10 rounded-xl items-center justify-center ${pageSize === size ? 'bg-brand-500/20' : ''}`}>
        <Typography variant="caption" weight="bold" className={pageSize === size ? 'text-brand-500' : 'text-gray-400'}>{size}</Typography>
      </TouchableOpacity>)}
    </View>}
  </View>;
}
