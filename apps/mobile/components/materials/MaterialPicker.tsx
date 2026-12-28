/**
 * BuildFlow - Material picker.
 *
 * Shows project-relevant materials first (on-hand stock + BOQ-linked),
 * then falls back to the full company catalog via search.
 *
 * Peer alignment (Procore / Fieldwire / PlanGrid): supervisors logging a
 * daily report primarily consume materials already committed to the project.
 * Showing all 500+ catalog items is cognitive overload; the catalog search
 * remains available as a secondary "add one-off" path.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SearchBar } from '@/components/ui';
import {
  useMaterialsInfinite,
  MATERIALS_PAGE_SIZE,
  type Resource,
  type ResourceKindFilter,
} from '@/services/estimate.queries';
import { useInventoryServerSearch } from '@/hooks/useInventoryServerSearch';
import { MaterialThumbnail } from './MaterialThumbnail';

export interface ProjectMaterial {
  id: string;
  name: string;
  unit: string;
  type?: 'MATERIAL' | 'LABOUR' | 'EQUIPMENT' | 'SUBCONTRACTOR';
  category?: string | null;
  /** Optional on-hand balance to surface inline. */
  balance?: number;
}

export type PickerResourceKind = 'MATERIAL' | 'LABOUR' | 'EQUIPMENT' | 'SUBCONTRACTOR';

const KIND_CHIPS: Array<{ value: ResourceKindFilter; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'MATERIAL', label: 'Material' },
  { value: 'LABOUR', label: 'Labour' },
  { value: 'EQUIPMENT', label: 'Equipment' },
  { value: 'SUBCONTRACTOR', label: 'Subcontract' },
];

export function MaterialPicker({
  selectedId,
  onSelect,
  maxHeight = 240,
  emptyLabel = 'No materials found',
  /**
   * Materials relevant to the current project (from stock summary + BOQ).
   * When provided, these are shown in a "On this project" section above the
   * catalog search. Omit to keep the legacy catalog-only behaviour.
   */
  projectMaterials,
  kinds,
}: {
  selectedId?: string;
  onSelect: (resource: Resource) => void;
  maxHeight?: number;
  emptyLabel?: string;
  projectMaterials?: ProjectMaterial[];
  /**
   * Resource kinds to offer. When set, the picker shows type filter chips and
   * searches the whole catalog (materials, labour, equipment, subcontract).
   * Omit for the legacy materials-only picker.
   */
  kinds?: PickerResourceKind[];
}) {
  const multiKind = !!kinds && kinds.length > 0;
  const chips = useMemo(
    () => (multiKind ? KIND_CHIPS.filter((c) => c.value === 'ALL' || kinds!.includes(c.value as PickerResourceKind)) : []),
    [multiKind, kinds],
  );
  const [kind, setKind] = useState<ResourceKindFilter>(multiKind ? 'ALL' : 'MATERIAL');
  const noun = multiKind ? 'resource' : 'material';
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const { apiSearchQuery, isSearchReloading } = useInventoryServerSearch(search);

  const hasProjectMaterials = !!projectMaterials && projectMaterials.length > 0;
  const q = apiSearchQuery.toLowerCase();
  // Picking a specific kind chip reveals the catalog for that kind right away
  // (e.g. Labour / Equipment rarely live in the "On this project" list).
  const kindChosen = multiKind && kind !== 'ALL';
  const showCatalogSection =
    !hasProjectMaterials || showAll || apiSearchQuery.length > 0 || kindChosen;

  const catalogQ = useMaterialsInfinite({
    search: apiSearchQuery,
    limit: MATERIALS_PAGE_SIZE,
    type: kind,
    enabled: showCatalogSection && !isSearchReloading,
  });
  const catalogMaterials = useMemo(
    () => catalogQ.data?.pages.flatMap((p) => p.data) ?? [],
    [catalogQ.data?.pages],
  );
  const total = catalogQ.data?.pages[0]?.meta.total ?? catalogMaterials.length;
  const isLoading = catalogQ.isLoading;
  const isFetching = catalogQ.isFetching;

  // Project section is filtered by the active search term and kind chip.
  const filteredProjectMaterials = useMemo(() => {
    if (!projectMaterials) return [];
    return projectMaterials.filter((m) => {
      if (kind !== 'ALL' && (m.type ?? 'MATERIAL') !== kind) return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || (m.category ?? '').toLowerCase().includes(q);
    });
  }, [projectMaterials, q, kind]);

  const showProjectSection = hasProjectMaterials && filteredProjectMaterials.length > 0;

  const footer = useMemo(() => {
    if (isLoading) return null;
    if (total === 0 && !showProjectSection) return emptyLabel;
    if (catalogQ.hasNextPage && showCatalogSection) {
      return `Showing ${catalogMaterials.length} of ${total} — scroll for more`;
    }
    if (showCatalogSection) return `${total} ${noun}${total === 1 ? '' : 's'}`;
    return null;
  }, [emptyLabel, isLoading, catalogMaterials.length, total, showProjectSection, showCatalogSection]);

  // MOB-PICK1: Polished row with checkmark when selected
  const renderRow = (
    r: { id: string; name: string; unit: string; type?: Resource['type']; category?: string | null },
    balance?: number,
  ) => {
    const isSelected = selectedId === r.id;
    return (
    <Pressable
      key={r.id}
      onPress={() =>
        onSelect({
          id: r.id,
          name: r.name,
          unit: r.unit,
          type: r.type ?? 'MATERIAL',
          rate: '0',
          category: r.category ?? null,
        } as Resource)
      }
      className={`flex-row items-center gap-3 p-2.5 rounded-lg border mb-1 active:bg-surface ${
        isSelected ? 'border-primary bg-primary/5' : 'border-border bg-card'
      }`}
    >
      <MaterialThumbnail material={r as Resource} size={40} />
      <View className="flex-1 min-w-0">
        <Text className={`text-sm ${isSelected ? 'font-semibold text-primary' : 'text-text'}`} numberOfLines={1}>
          {r.name}
        </Text>
        <Text className="text-xs text-muted">
          {r.unit}
          {r.category ? ` · ${r.category}` : ''}
        </Text>
      </View>
      {balance !== undefined && (
        <View className="px-2 py-0.5 rounded bg-success/10">
          <Text className="text-[10px] text-success font-medium">
            {balance} on hand
          </Text>
        </View>
      )}
      {/* MOB-PICK1: Checkmark when selected */}
      {isSelected && (
        <Ionicons name="checkmark-circle" size={20} color="#1E3A5F" />
      )}
    </Pressable>
    );
  };

  return (
    <View className="gap-2">
      <SearchBar value={search} onChangeText={setSearch} placeholder={`Search ${noun}s...`} />

      {chips.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View className="flex-row gap-1.5">
            {chips.map((c) => {
              const active = kind === c.value;
              return (
                <Pressable
                  key={c.value}
                  onPress={() => setKind(c.value)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  className={`px-3 py-1.5 rounded-full border ${
                    active ? 'bg-primary border-primary' : 'bg-card border-border'
                  }`}
                >
                  <Text className={`text-xs font-medium ${active ? 'text-white' : 'text-text'}`}>{c.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      ) : null}

      {isLoading && showCatalogSection ? (
        <ActivityIndicator className="py-4" />
      ) : showProjectSection || showCatalogSection ? (
        <ScrollView
          style={{ maxHeight }}
          nestedScrollEnabled
          scrollEventThrottle={200}
          onScroll={(e) => {
            if (!showCatalogSection || !catalogQ.hasNextPage || catalogQ.isFetchingNextPage) return;
            const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent;
            if (layoutMeasurement.height + contentOffset.y >= contentSize.height - 32) {
              void catalogQ.fetchNextPage();
            }
          }}
        >
          {/* Project-relevant materials first */}
          {showProjectSection && (
            <View className="mb-2">
              <Text className="text-[10px] font-semibold text-muted uppercase tracking-wide mb-1">
                On this project
              </Text>
              {filteredProjectMaterials.map((m) => renderRow(m, m.balance))}
            </View>
          )}

          {/* Full catalog (secondary) */}
          {showCatalogSection && (
            <View>
              {hasProjectMaterials && !showAll && apiSearchQuery.length === 0 && !kindChosen ? null : (
                <>
                  {hasProjectMaterials && (
                    <Text className="text-[10px] font-semibold text-muted uppercase tracking-wide mb-1 mt-1">
                      {multiKind ? 'Full catalog' : 'All materials'}
                    </Text>
                  )}
                  {catalogMaterials.length === 0 ? (
                    <Text className="text-sm text-muted py-2">{emptyLabel}</Text>
                  ) : (
                    catalogMaterials.map((r: Resource) => renderRow(r))
                  )}
                  {catalogQ.isFetchingNextPage ? (
                    <ActivityIndicator className="py-2" />
                  ) : null}
                </>
              )}
            </View>
          )}
        </ScrollView>
      ) : (
        <Text className="text-sm text-muted py-2">{emptyLabel}</Text>
      )}

      <View className="flex-row items-center justify-between">
        {footer ? (
          <Text className="text-[10px] text-muted flex-1">
            {footer}
            {isFetching && !isLoading ? ' · updating…' : ''}
          </Text>
        ) : (
          <View className="flex-1" />
        )}
        {hasProjectMaterials && !showAll && apiSearchQuery.length === 0 && !kindChosen && (
          <Pressable
            onPress={() => setShowAll(true)}
            className="px-2 py-1 rounded bg-surface border border-border"
          >
            <Text className="text-[10px] text-primary font-medium">
              {multiKind ? 'Browse full catalog' : 'Browse all materials'}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}