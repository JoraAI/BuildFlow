/**
 * Split-pane mapper: PO lines (left) ↔ stock catalog (right), 1:1 selection.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  TextInput,
  FlatList,
  type ListRenderItem,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { InboundOrderLine } from '@/services/inbound-orders.queries';
import { useMaterials, type Resource } from '@/services/estimate.queries';
import { useViewport } from '@/hooks/useViewport';
import { useInventoryServerSearch } from '@/hooks/useInventoryServerSearch';
import { Badge } from '@/components/ui';

const ROW_H = 72;
const CATALOG_ROW_H = 56;

function lineBadges(line: InboundOrderLine): { label: string; color: 'warning' | 'danger' | 'neutral' }[] {
  const badges: { label: string; color: 'warning' | 'danger' | 'neutral' }[] = [];
  if (line.keep === false) {
    badges.push({ label: 'Dropped', color: 'neutral' });
    return badges;
  }
  if (!line.resourceId) {
    if (line.unmatchedReason?.startsWith('Ambiguous')) {
      badges.push({ label: 'Ambiguous', color: 'warning' });
    } else {
      badges.push({ label: 'Not in master', color: 'warning' });
    }
  } else if (line.matchMethod === 'CUSTOMER_ALIAS') {
    badges.push({ label: 'Customer alias', color: 'neutral' });
  } else if (line.matchMethod === 'COMPANY_ALIAS') {
    badges.push({ label: 'Company alias', color: 'neutral' });
  } else if (line.matchMethod === 'EXACT_SKU' || line.matchMethod === 'NORMALIZED_NAME') {
    badges.push({ label: 'Catalog match', color: 'neutral' });
  } else if (line.matchMethod === 'FUZZY' && (line.confidence ?? 0) >= 0.9) {
    badges.push({ label: 'Auto matched', color: 'neutral' });
  }
  if (line.quantityMismatch) {
    badges.push({ label: 'Qty mismatch', color: 'danger' });
  }
  if (line.unmatchedReason?.includes('Specification conflict')) {
    badges.push({ label: 'Spec conflict', color: 'danger' });
  }
  if (line.unmatchedReason?.includes('Ambiguous alias')) {
    badges.push({ label: 'Ambiguous alias', color: 'warning' });
  }
  return badges;
}

function stubResource(id: string, name: string): Resource {
  return {
    id,
    name,
    type: 'MATERIAL',
    unit: 'nos',
    rate: '0',
    gstRate: '0',
    hsnSacCode: null,
    category: null,
    imageUrl: null,
    lastRateUpdatedAt: null,
    isActive: true,
  };
}

export function InboundPoLineMapper({
  lines,
  setLines,
  editable,
}: {
  lines: InboundOrderLine[];
  setLines: React.Dispatch<React.SetStateAction<InboundOrderLine[]>>;
  editable: boolean;
}) {
  const { isPhone, height } = useViewport();
  /** Side-by-side from tablet width up (including desktop with nav sidebar). */
  const split = !isPhone;
  const paneHeight = Math.min(420, Math.max(280, Math.floor(height * 0.45)));
  const [activeIdx, setActiveIdx] = useState(0);
  const [catalogSearch, setCatalogSearch] = useState('');
  const { apiSearchQuery, isSearchReloading } = useInventoryServerSearch(catalogSearch);
  const [phonePane, setPhonePane] = useState<'lines' | 'catalog'>('lines');
  const catalogListRef = useRef<FlatList<Resource>>(null);

  useEffect(() => {
    const first = lines.findIndex((l) => l.keep !== false && !l.resourceId);
    setActiveIdx(first >= 0 ? first : 0);
  }, []);

  const materialsQ = useMaterials({
    type: 'MATERIAL',
    limit: 500,
    search: apiSearchQuery || undefined,
    enabled: !isSearchReloading,
  });

  const extrasById = useMemo(() => {
    const map = new Map<string, Resource>();
    for (const line of lines) {
      if (line.resourceId) {
        const existing = map.get(line.resourceId);
        map.set(
          line.resourceId,
          existing ?? stubResource(line.resourceId, line.resourceName ?? line.resourceId),
        );
      }
      for (const c of line.catalogCandidates ?? []) {
        if (!map.has(c.id)) map.set(c.id, stubResource(c.id, c.name));
      }
    }
    return map;
  }, [lines]);

  const catalogRows = useMemo(() => {
    const fetched: Resource[] = isSearchReloading ? [] : (materialsQ.data?.data ?? []);
    const ids = new Set(fetched.map((r: Resource) => r.id));
    const merged = [...fetched];
    for (const [id, stub] of extrasById) {
      if (!ids.has(id)) merged.push(stub);
    }
    merged.sort((a, b) => a.name.localeCompare(b.name));
    return merged;
  }, [materialsQ.data?.data, extrasById, isSearchReloading]);

  const activeLine = lines[activeIdx];
  const suggestedIds = useMemo(
    () => new Set((activeLine?.catalogCandidates ?? []).map((c) => c.id)),
    [activeLine],
  );

  const scrollCatalogToTarget = useCallback(
    (line: InboundOrderLine | undefined) => {
      if (!line || catalogRows.length === 0) return;
      let targetId: string | null = line.resourceId ?? null;
      if (!targetId) {
        const first = line.catalogCandidates?.[0];
        if (first) targetId = first.id;
      }
      if (!targetId) {
        catalogListRef.current?.scrollToOffset({ offset: 0, animated: true });
        return;
      }
      const index = catalogRows.findIndex((r) => r.id === targetId);
      if (index >= 0) {
        catalogListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.35 });
      }
    },
    [catalogRows],
  );

  const selectLine = useCallback(
    (idx: number) => {
      setActiveIdx(idx);
      if (isPhone) setPhonePane('catalog');
      setTimeout(() => scrollCatalogToTarget(lines[idx]), 50);
    },
    [isPhone, lines, scrollCatalogToTarget],
  );

  const mapActiveToResource = useCallback(
    (r: Resource) => {
      if (!editable || activeIdx < 0) return;
      setLines((prev) =>
        prev.map((l, i) => {
          if (i !== activeIdx) return l;
          if (l.resourceId === r.id) {
            return {
              ...l,
              resourceId: null,
              resourceName: null,
              unmatchedReason: l.unmatchedReason ?? 'Not in master',
            };
          }
          return {
            ...l,
            resourceId: r.id,
            resourceName: r.name,
            unit: l.unit || r.unit,
            keep: true,
            unmatchedReason: null,
            mappingVerified: true,
          };
        }),
      );
    },
    [activeIdx, editable, setLines],
  );

  const dropLine = useCallback(
    (idx: number) => {
      if (!editable) return;
      setLines((prev) =>
        prev.map((l, i) =>
          i === idx ? { ...l, resourceId: null, resourceName: null, keep: false } : l,
        ),
      );
    },
    [editable, setLines],
  );

  const clearMapping = useCallback(
    (idx: number) => {
      if (!editable) return;
      setLines((prev) =>
        prev.map((l, i) =>
          i === idx
            ? {
                ...l,
                resourceId: null,
                resourceName: null,
                unmatchedReason: l.unmatchedReason ?? 'Not in master',
                keep: true,
              }
            : l,
        ),
      );
    },
    [editable, setLines],
  );

  const renderLine: ListRenderItem<InboundOrderLine> = ({ item, index }) => {
    const badges = lineBadges(item);
    const isActive = index === activeIdx;
    return (
      <Pressable
        onPress={() => selectLine(index)}
        className={`border rounded-lg p-3 mb-2 ${
          isActive ? 'border-primary bg-primary/5' : 'border-border bg-card'
        } ${item.keep === false ? 'opacity-50' : ''}`}
      >
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <View className="flex-row flex-wrap gap-1 mb-1">
              {badges.map((b) => (
                <Badge key={b.label} label={b.label} color={b.color} />
              ))}
            </View>
            <Text className="text-sm font-semibold text-text">{item.description}</Text>
            <Text className="text-xs text-muted mt-0.5">
              Qty {item.quantity}
              {item.docQuantity != null ? ` (doc ${item.docQuantity})` : ''}
              {item.unit ? ` ${item.unit}` : ''}
              {item.rate != null ? ` · ₹${item.rate}` : ''}
              {item.gstRate != null ? ` · GST ${item.gstRate}%` : ''}
            </Text>
            {item.resourceName ? (
              <Text className="text-xs text-primary mt-1" numberOfLines={1}>
                → {item.resourceName}
              </Text>
            ) : item.keep !== false ? (
              <Text className="text-xs text-warning mt-1">No catalog item selected</Text>
            ) : null}
          </View>
          {editable ? (
            <View className="flex-row gap-1">
              {item.resourceId ? (
                <Pressable
                  onPress={() => clearMapping(index)}
                  hitSlop={8}
                  accessibilityLabel="Clear catalog mapping"
                >
                  <Ionicons name="close-circle-outline" size={22} color="#6b7280" />
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => dropLine(index)}
                hitSlop={8}
                accessibilityLabel="Drop line"
              >
                <Ionicons name="trash-outline" size={20} color="#b91c1c" />
              </Pressable>
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const renderCatalog: ListRenderItem<Resource> = ({ item }) => {
    const isSelected = activeLine?.resourceId === item.id;
    const isSuggested = suggestedIds.has(item.id);
    const usedElsewhere = lines.some(
      (l, i) => i !== activeIdx && l.resourceId === item.id && l.keep !== false,
    );
    return (
      <Pressable
        onPress={() => editable && mapActiveToResource(item)}
        disabled={!editable}
        className={`px-3 py-2.5 border-b border-border ${
          isSelected ? 'bg-primary/15' : isSuggested ? 'bg-accent/10' : ''
        }`}
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className={`text-sm ${isSelected ? 'font-bold text-primary' : 'text-text'}`} numberOfLines={2}>
              {isSuggested && !isSelected ? '★ ' : ''}
              {item.name}
            </Text>
            <Text className="text-[11px] text-muted mt-0.5">
              {item.sku ? `SKU ${item.sku} · ` : ''}
              {item.unit} · ₹{item.rate}
            </Text>
          </View>
          {isSelected ? <Ionicons name="checkmark-circle" size={22} color="#2563eb" /> : null}
          {usedElsewhere && !isSelected ? (
            <Text className="text-[10px] text-muted">mapped</Text>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const catalogPane = (
    <View className={split ? 'flex-1 min-w-0' : 'flex-1'}>
      <Text className="text-xs font-semibold text-muted mb-1">Stock catalog</Text>
      {editable ? (
        <TextInput
          className="border border-border rounded-lg px-3 py-2 text-text mb-2 text-sm"
          value={catalogSearch}
          onChangeText={setCatalogSearch}
          placeholder="Search name or SKU"
        />
      ) : null}
      {activeLine ? (
        <Text className="text-[11px] text-muted mb-2" numberOfLines={2}>
          Mapping: {activeLine.description}
        </Text>
      ) : null}
      <FlatList
        ref={catalogListRef}
        data={catalogRows}
        keyExtractor={(r) => r.id}
        renderItem={renderCatalog}
        nestedScrollEnabled
        style={{ flex: 1, height: split ? paneHeight : 280 }}
        getItemLayout={(_, index) => ({
          length: CATALOG_ROW_H,
          offset: CATALOG_ROW_H * index,
          index,
        })}
        onScrollToIndexFailed={(info) => {
          catalogListRef.current?.scrollToOffset({
            offset: info.averageItemLength * info.index,
            animated: true,
          });
        }}
        ListEmptyComponent={
          materialsQ.isLoading ? (
            <Text className="text-xs text-muted p-3">Loading catalog…</Text>
          ) : (
            <Text className="text-xs text-muted p-3">No items match your search.</Text>
          )
        }
      />
    </View>
  );

  const linesPane = (
    <View className={split ? 'flex-[0.4] min-w-0 pr-3 border-r border-border' : 'flex-1'}>
      <Text className="text-xs font-semibold text-muted mb-2">From customer PO</Text>
      <FlatList
        data={lines}
        keyExtractor={(_, i) => `line-${i}`}
        renderItem={renderLine}
        nestedScrollEnabled
        style={{ flex: 1, height: split ? paneHeight : 200 }}
        getItemLayout={(_, index) => ({ length: ROW_H, offset: ROW_H * index, index })}
        ListEmptyComponent={
          <Text className="text-xs text-muted p-3">No lines on this PO yet. Re-upload after fixing errors above.</Text>
        }
      />
    </View>
  );

  if (!split && phonePane === 'catalog') {
    return (
      <View className="min-h-[360px]">
        <Pressable onPress={() => setPhonePane('lines')} className="flex-row items-center gap-1 mb-2">
          <Ionicons name="chevron-back" size={20} color="#2563eb" />
          <Text className="text-sm text-primary font-medium">Back to PO lines</Text>
        </Pressable>
        {catalogPane}
      </View>
    );
  }

  if (split) {
    return (
      <View className="flex-row gap-3 mb-2 w-full" style={{ height: paneHeight }}>
        {linesPane}
        {catalogPane}
      </View>
    );
  }

  return (
    <View className="mb-2">
      {linesPane}
      <Text className="text-xs text-muted mt-2 mb-1">Tap a line to pick from stock catalog.</Text>
    </View>
  );
}