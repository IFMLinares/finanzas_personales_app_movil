import React, { useEffect, useRef, useState } from 'react';
import { View, TouchableOpacity, ScrollView, FlatList, ActivityIndicator, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from './Typography';
import { BaseBottomSheet } from './BaseBottomSheet';

const SEARCH_THRESHOLD = 8;

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

interface Option {
  id: string | number;
  label: string;
  sublabel?: string;
  /** Short figure shown on the right, such as a balance. */
  value?: string;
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
  const [query, setQuery] = useState('');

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
      setQuery('');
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

  // A paginated list only holds the loaded pages, so a local search would miss results.
  const searchable = !paginated && options.length >= SEARCH_THRESHOLD;
  const term = searchable ? normalize(query) : '';
  const parentOf = (option: Option) => option.parentId ? options.find(item => item.id === option.parentId) : undefined;
  const matches = (option?: Option) => !!option &&
    [option.label, option.sublabel, option.value].some(text => !!text && normalize(text).includes(term));

  const visibleOptions = options.filter(option => term
    ? matches(option) || matches(parentOf(option))
    : !option.parentId || expandedParents[option.parentId]);

  const renderOption = (option: Option) => {
    const isSelected = selectedValue === option.id;
    const isChild = !!option.parentId;
    const isExpanded = !!expandedParents[option.id];
    const detail = option.sublabel || (term ? parentOf(option)?.label : undefined);

    return (
      <View
        key={option.id}
        className={`flex-row items-center rounded-2xl ${isSelected ? 'bg-brand-500/20' : ''}`}
      >
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={[option.label, detail, option.value].filter(Boolean).join(', ')}
          accessibilityState={{ selected: isSelected }}
          onPress={() => {
            onSelect(option);
            onClose();
          }}
          activeOpacity={0.7}
          className="flex-1 flex-row items-center py-2 pr-3"
          style={{ minHeight: isChild ? 50 : 58, paddingLeft: isChild && !term ? 62 : 12 }}
        >
          {option.icon && (!isChild || !!term) && (
            <View
              className="w-10 h-10 rounded-xl justify-center items-center mr-3"
              style={{ backgroundColor: option.color ? `${option.color}20` : 'rgba(255,255,255,0.06)' }}
            >
              <Ionicons
                name={option.icon as any}
                size={20}
                color={option.color || (isSelected ? '#a5b1ff' : '#94a3b8')}
              />
            </View>
          )}
          <View className="flex-1 mr-2">
            <Typography weight={isSelected ? 'semibold' : 'regular'} className="text-white" style={{ fontSize: 16, lineHeight: 22 }}>
              {option.label}
            </Typography>
            {!!detail && (
              <Typography className="text-ink-secondary" style={{ fontSize: 14, lineHeight: 19 }}>{detail}</Typography>
            )}
          </View>
          {!!option.value && (
            <Typography className="text-ink-secondary" style={{ fontSize: 15, lineHeight: 20, fontVariant: ['tabular-nums'] }}>{option.value}</Typography>
          )}
          <View className="w-5 ml-2 items-center">
            {isSelected && <Ionicons name="checkmark" size={18} color="#a5b1ff" />}
          </View>
        </TouchableOpacity>

        {option.hasChildren && !isChild && !term && (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`${isExpanded ? 'Contraer' : 'Expandir'} ${option.label}`}
            accessibilityState={{ expanded: isExpanded }}
            onPress={() => toggleExpand(option.id)}
            className="items-center justify-center"
            style={{ width: 48, minHeight: 58 }}
          >
            <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={18} color="#94a3b8" />
          </TouchableOpacity>
        )}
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
      backgroundColor="bg-surface-base"
      avoidKeyboard={searchable}
    >
      <View className="px-4 shrink">
        {searchable && (
          <View className="flex-row items-center mb-2 px-4 rounded-2xl border border-white/10 bg-white/5">
            <Ionicons name="search" size={18} color="#94a3b8" />
            <TextInput
              accessibilityLabel="Buscar"
              value={query}
              onChangeText={setQuery}
              placeholder="Buscar"
              placeholderTextColor="#94a3b8"
              autoCorrect={false}
              className="flex-1 ml-2 text-white"
              style={{ height: 50, fontSize: 16, fontFamily: 'Outfit_400Regular' }}
            />
            {!!query && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Borrar búsqueda" onPress={() => setQuery('')} className="w-11 h-11 -mr-3 items-center justify-center">
                <Ionicons name="close-circle" size={18} color="#94a3b8" />
              </TouchableOpacity>
            )}
          </View>
        )}
        {paginated ? (
          <FlatList
            data={options}
            keyExtractor={item => String(item.id)}
            renderItem={({ item }) => renderOption(item)}
            showsVerticalScrollIndicator={false}
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ paddingBottom: 8 }}
            onLayout={event => setLayoutHeight(event.nativeEvent.layout.height)}
            onContentSizeChange={(_, height) => setContentHeight(height)}
            onEndReached={onEndReached}
            onEndReachedThreshold={0.5}
            ListFooterComponent={paginationFooter() ?? undefined}
          />
        ) : (
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ flexGrow: 0, flexShrink: 1 }}
            contentContainerStyle={{ paddingBottom: 8 }}
          >
            {visibleOptions.map(renderOption)}
            {!!term && visibleOptions.length === 0 && (
              <Typography accessibilityLiveRegion="polite" className="text-ink-secondary text-center py-6" style={{ fontSize: 16, lineHeight: 22 }}>
                {`Sin resultados para «${query.trim()}»`}
              </Typography>
            )}
          </ScrollView>
        )}

        {footerLabel && (
          <TouchableOpacity
            onPress={() => {
              onClose();
              onFooterPress?.();
            }}
            accessibilityRole="button"
            className="mt-2 flex-row items-center justify-center rounded-2xl border border-brand-500/40"
            style={{ minHeight: 52 }}
          >
            <Ionicons name="add-circle-outline" size={20} color="#a5b1ff" />
            <Typography weight="semibold" className="ml-2" style={{ color: '#a5b1ff', fontSize: 16, lineHeight: 22 }}>{footerLabel}</Typography>
          </TouchableOpacity>
        )}
      </View>
    </BaseBottomSheet>
  );
}

export default SelectModal;
