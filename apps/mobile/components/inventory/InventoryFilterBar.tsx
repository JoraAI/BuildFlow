/**
 * Sticky search + optional status chips for inventory list screens.
 * Phone: search full-width; long status filters use a horizontal chip scroller.
 * Desktop: search + chips on one row.
 */
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Input, Button } from '@/components/ui';
import { useViewport } from '@/hooks/useViewport';
import { SegmentedTabsInline, type SegmentedTab } from '@/components/inventory/SegmentedTabs';
import { HorizontalChipTabs } from '@/components/inventory/HorizontalChipTabs';

export function InventoryFilterBar<S extends string, K extends string = string>({
  query,
  onQueryChange,
  placeholder,
  statusTabs,
  status,
  onStatusChange,
  kindTabs,
  kind,
  onKindChange,
  rightSlot,
  resultCount,
  onClear,
  isFiltered,
}: {
  query: string;
  onQueryChange: (next: string) => void;
  placeholder: string;
  statusTabs?: readonly SegmentedTab<S>[];
  status?: S;
  onStatusChange?: (next: S) => void;
  /** Optional secondary segment (e.g. manufacturer Finished / Materials). */
  kindTabs?: readonly SegmentedTab<K>[];
  kind?: K;
  onKindChange?: (next: K) => void;
  rightSlot?: React.ReactNode;
  resultCount?: { shown: number; total: number };
  onClear?: () => void;
  isFiltered?: boolean;
}) {
  const { isPhone } = useViewport();
  const showStatus = Boolean(statusTabs?.length && status != null && onStatusChange);
  const showKind = Boolean(kindTabs?.length && kind != null && onKindChange);

  const searchRow = (
    <View className="flex-row items-center gap-2">
      <View className="flex-1 min-w-0">
        <Input
          label=""
          compact
          fullWidth
          value={!query || query === 'undefined' || query === 'null' ? '' : query}
          onChangeText={onQueryChange}
          placeholder={placeholder}
          autoCapitalize="none"
          accessibilityLabel={placeholder}
        />
      </View>
      {rightSlot}
      {isFiltered && onClear && !isPhone ? (
        <Button label="Clear" variant="ghost" size="sm" onPress={onClear} />
      ) : null}
    </View>
  );

  const kindRow =
    showKind && kindTabs && kind != null && onKindChange ? (
      <SegmentedTabsInline tabs={kindTabs} value={kind} onChange={onKindChange} className="gap-2" />
    ) : null;

  const statusRow =
    showStatus && statusTabs && status != null && onStatusChange ? (
      isPhone && statusTabs.length > 3 ? (
        <HorizontalChipTabs
          tabs={statusTabs}
          value={status}
          onChange={onStatusChange}
          size="sm"
          inset={0}
        />
      ) : (
        <SegmentedTabsInline tabs={statusTabs} value={status} onChange={onStatusChange} className="gap-2" />
      )
    ) : null;

  return (
    <View className={`px-4 pb-2 gap-2 ${isPhone ? '' : 'shrink-0'}`}>
      {isPhone ? (
        <>
          {searchRow}
          {kindRow}
          {statusRow}
        </>
      ) : (
        <View className="flex-row flex-wrap items-center gap-3">
          <View className="flex-1 min-w-[220px]">{searchRow}</View>
          {kindRow}
          {statusRow}
        </View>
      )}
      <View className="flex-row items-center justify-between gap-2">
        {resultCount ? (
          <Text className="text-[11px] text-muted">
            Showing {resultCount.shown} of {resultCount.total}
          </Text>
        ) : (
          <View />
        )}
        {isFiltered && onClear && isPhone ? (
          <Pressable onPress={onClear} accessibilityRole="button">
            <Text className="text-xs font-bold text-primary">Clear filters</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
