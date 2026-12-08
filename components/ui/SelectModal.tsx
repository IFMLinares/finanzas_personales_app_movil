import React, { useEffect, useRef, useState } from 'react';
import { View, TouchableOpacity, ScrollView, FlatList, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from './Typography';
import { BaseBottomSheet } from './BaseBottomSheet';

interface Option {
  id: string | number;
  label: string;
  sublabel?: string;
  icon?: string;
  color?: string;
  parentId?: string | number | null;
  hasChildren?: boolean;
}

interface SelectModalProps {
  isVisible: boolean;
  onClose: () => void;
  onSelect: (option: Option) => void;
  title: string;
  options: Option[];
  selectedValue?: string | number;
  footerLabel?: string;
  onFooterPress?: () => void;
  paginated?: boolean;
  onEndReached?: () => void;
  loadingMore?: boolean;
  loadingMoreError?: string;
  onRetryLoadMore?: () => void;
  hasMore?: boolean;
  next?: string | null;
}

export function SelectModal({
  isVisible,
  onClose,
  onSelect,
  title,
  options,
  selectedValue,
  footerLabel,
  onFooterPress,
  paginated = false,
  onEndReached,
  loadingMore = false,
  loadingMoreError = '',
  onRetryLoadMore,
  hasMore = false,
  next = null,
}: SelectModalProps) {
  const [expandedParents, setExpandedParents] = useState<Record<string | number, boolean>>({});
  const [layoutHeight, setLayoutHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(-1);
  const autoTriggered = useRef<{ layout: number; content: number; next: string | null } | null>(null);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (isVisible) {
      // Auto-expand the parent of the selected value if it exists
      if (selectedValue) {
        const selectedOption = options.find(o => o.id === selectedValue);
        if (selectedOption?.parentId) {
          setExpandedParents((prev: Record<string | number, boolean>) => ({ ...prev, [selectedOption.parentId!]: true }));
        }
      }
    } else {
      autoTriggered.current = null;
      setLayoutHeight(0);
      setContentHeight(0);
    }
  }, [isVisible, selectedValue, options]);

  useEffect(() => {
    if (!paginated || !onEndReached || !hasMore || loadingMore || loadingMoreError || layoutHeight <= 0 || contentHeight < 0 || contentHeight >= layoutHeight) {
      return;
    }
    if (
      autoTriggered.current?.layout === layoutHeight &&
      autoTriggered.current?.content === contentHeight &&
      autoTriggered.current?.next === next
    ) {
      return;
    }
    autoTriggered.current = { layout: layoutHeight, content: contentHeight, next };
    onEndReached();
  }, [paginated, onEndReached, hasMore, loadingMore, loadingMoreError, layoutHeight, contentHeight, next]);

  const toggleExpand = (parentId: string | number) => {
    setExpandedParents((prev: Record<string | number, boolean>) => ({
      ...prev,
      [parentId]: !prev[parentId]
    }));
  };

  const visibleOptions = options.filter(option => {
    if (!option.parentId) return true;
    return expandedParents[option.parentId];
  });

  const renderOption = (option: Option) => {
    const isSelected = selectedValue === option.id;
    const isParent = option.hasChildren;
    const isChild = !!option.parentId;
    const isExpanded = expandedParents[option.id];

    return (
      <View key={option.id} className={isChild ? "ml-6 mt-1" : "mt-2"}>
        <View
          className={`flex-row items-center rounded-3xl border ${
            isSelected
              ? 'bg-brand-500/10 border-brand-500'
              : 'bg-white/5 border-white/5'
          }`}
        >
          <TouchableOpacity
            onPress={() => {
              onSelect(option);
              onClose();
            }}
            activeOpacity={0.7}
            className="flex-1 flex-row items-center p-5"
          >
            {option.icon && (
              <View
                className="w-10 h-10 rounded-2xl justify-center items-center mr-4"
                style={{ backgroundColor: option.color ? `${option.color}20` : 'rgba(255,255,255,0.05)' }}
              >
                <Ionicons
                  name={option.icon as any}
                  size={20}
                  color={option.color || (isSelected ? '#465fff' : '#94a3b8')}
                />
              </View>
            )}
            <View className="flex-1">
              <Typography
                variant="body"
                weight={isSelected ? "bold" : "semibold"}
                className={isSelected ? 'text-brand-500' : 'text-white'}
              >
                {option.label}
              </Typography>
              {option.sublabel && (
                <Typography variant="caption" className="text-ink-tertiary mt-0.5">
                  {option.sublabel}
                </Typography>
              )}
            </View>

            {isSelected && (
              <View className="w-5 h-5 rounded-full bg-brand-500 justify-center items-center ml-2">
                <Ionicons name="checkmark" size={12} color="white" />
              </View>
            )}
          </TouchableOpacity>

          {isParent && !isChild && (
            <TouchableOpacity
              onPress={() => toggleExpand(option.id)}
              className="pr-5 py-5 pl-2"
            >
              <Ionicons
                name={isExpanded ? "chevron-up" : "chevron-down"}
                size={18}
                color="#64748b"
              />
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  const paginationFooter = () => {
    if (loadingMore) {
      return (
        <View className="py-4 items-center">
          <ActivityIndicator color="#465fff" />
        </View>
      );
    }
    if (loadingMoreError) {
      return (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Reintentar gastos"
          onPress={onRetryLoadMore}
          className="py-4 items-center"
        >
          <Typography className="text-error-500" weight="bold">Reintentar</Typography>
        </TouchableOpacity>
      );
    }
    return null;
  };

  return (
    <BaseBottomSheet
      isVisible={isVisible}
      onClose={onClose}
      title={title}
      maxHeight="85%"
    >
      <View className="px-8 mb-4">
        {paginated ? (
          <FlatList
            data={options}
            keyExtractor={item => String(item.id)}
            renderItem={({ item }) => renderOption(item)}
            showsVerticalScrollIndicator={false}
            style={{ maxHeight: '70%' }}
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) }}
            onLayout={event => setLayoutHeight(event.nativeEvent.layout.height)}
            onContentSizeChange={(_, height) => setContentHeight(height)}
            onEndReached={onEndReached}
            onEndReachedThreshold={0.5}
            ListFooterComponent={paginationFooter() ?? undefined}
          />
        ) : (
          <ScrollView
            showsVerticalScrollIndicator={false}
            className="gap-3"
            style={{ maxHeight: '70%' }}
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) }}
          >
            {visibleOptions.map(renderOption)}
          </ScrollView>
        )}

        {footerLabel && (
          <TouchableOpacity
            onPress={() => {
              onClose();
              onFooterPress?.();
            }}
            className="mt-6 flex-row items-center justify-center py-4 bg-brand-500/10 rounded-2xl border border-brand-500/20"
          >
            <Ionicons name="add-circle-outline" size={20} color="#465fff" className="mr-2" />
            <Typography weight="bold" className="text-brand-500 ml-2">{footerLabel}</Typography>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          onPress={onClose}
          className="mt-3 py-4 bg-white/5 rounded-2xl items-center border border-white/5 mb-4"
        >
          <Typography weight="bold" className="text-ink-secondary">Cancelar</Typography>
        </TouchableOpacity>
      </View>
    </BaseBottomSheet>
  );
}

export default SelectModal;
