import React from 'react';
import { TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from '@/components/ui/Typography';
import { HistoryPagination } from '@/components/vehicles/HistoryPagination';
import type { Category } from '@/services/financeService';

export const BANCAMIGA_CATEGORY_PAGE_SIZE = 5;

// Matching is deliberately presentation-only: lowercase, accent-free and trimmed so a
// partial name finds the category without changing the stored name or the chosen id.
export const normalizeCategoryQuery = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .trim();

export function filterBancamigaCategories(categories: readonly Category[], query: string) {
  const needle = normalizeCategoryQuery(query);
  if (!needle) return [...categories];
  return categories.filter(category => normalizeCategoryQuery(category.name).includes(needle));
}

export function paginateBancamigaCategories(categories: readonly Category[], page: number) {
  const totalPages = Math.max(1, Math.ceil(categories.length / BANCAMIGA_CATEGORY_PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, Number.isFinite(page) ? page : 1), totalPages);
  const start = (currentPage - 1) * BANCAMIGA_CATEGORY_PAGE_SIZE;
  return {
    currentPage,
    totalPages,
    start,
    rows: categories.slice(start, start + BANCAMIGA_CATEGORY_PAGE_SIZE),
  };
}

export function BancamigaCategoryPicker({ line, categoryType, categories, selectedId, query, page, disabled,
  onQueryChange, onPageChange, onSelect }: {
  line: number;
  categoryType: 'IN' | 'EX';
  categories: readonly Category[];
  selectedId: string | null;
  query: string;
  page: number;
  disabled: boolean;
  onQueryChange: (query: string) => void;
  onPageChange: (page: number) => void;
  onSelect: (categoryId: string) => void;
}) {
  const directionLabel = categoryType === 'IN' ? 'ingreso' : 'gasto';
  const typeCategories = categories.filter(category => category.type === categoryType);
  const matches = filterBancamigaCategories(typeCategories, query);
  const { currentPage, totalPages, start, rows } = paginateBancamigaCategories(matches, page);
  const selected = selectedId === null
    ? undefined
    : typeCategories.find(category => String(category.id) === String(selectedId));
  const selectedOnPage = !!selected && rows.some(category => String(category.id) === String(selected.id));
  const option = (category: Category) => {
    const checked = !!selected && String(selected.id) === String(category.id);
    return <TouchableOpacity key={String(category.id)} accessibilityRole="radio"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={`Categoría ${category.name} para la línea ${line}`}
      disabled={disabled} onPress={() => onSelect(String(category.id))}
      className={`flex-row items-center rounded-xl border px-3 py-2 mb-2 ${checked ? 'border-emerald-400 bg-emerald-500/10' : 'border-white/10'}`}>
      <Ionicons name={checked ? 'radio-button-on' : 'radio-button-off'} size={18} color="#34d399" />
      <Typography variant="caption" className="text-white ml-3">{category.name}</Typography>
    </TouchableOpacity>;
  };

  return <View accessibilityLabel={`Categorías para la línea ${line}`}>
    <TextInput
      accessibilityLabel={`Buscar categoría para la línea ${line}`}
      accessibilityHint={`Filtra las categorías de ${directionLabel} por coincidencia en el nombre`}
      placeholder="Buscar categoría por nombre"
      placeholderTextColor="#64748b"
      value={query}
      editable={!disabled}
      autoCapitalize="none"
      autoCorrect={false}
      returnKeyType="search"
      onChangeText={onQueryChange}
      className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-white mb-2"
    />
    {!typeCategories.length && <Typography accessibilityRole="alert" variant="caption" className="text-amber-300">
      {`No hay categorías de ${directionLabel} disponibles. Crea una categoría primero.`}
    </Typography>}
    {!!typeCategories.length && !!matches.length && <Typography variant="caption" className="text-ink-secondary mb-2">
      {`Mostrando ${start + 1}–${start + rows.length} de ${matches.length} categorías`}
    </Typography>}
    {!!typeCategories.length && !matches.length && <Typography accessibilityRole="alert" variant="caption" className="text-amber-300 mb-2">
      No se encontraron categorías que coincidan con la búsqueda.
    </Typography>}
    {!!selected && !selectedOnPage && <View className="mb-2">
      <Typography variant="caption" className="text-ink-tertiary mb-1">Categoría elegida</Typography>
      {option(selected)}
    </View>}
    {rows.map(option)}
    {totalPages > 1 && <HistoryPagination
      page={currentPage}
      totalPages={totalPages}
      previous={currentPage > 1}
      next={currentPage < totalPages}
      busy={disabled}
      onPrevious={() => onPageChange(currentPage - 1)}
      onNext={() => onPageChange(currentPage + 1)}
    />}
  </View>;
}
