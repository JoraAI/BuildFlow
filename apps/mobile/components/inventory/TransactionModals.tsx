import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Modal, ScrollView, Pressable, TextInput, Platform, KeyboardAvoidingView } from 'react-native';
import { Button, Input, Select, Badge, FormRow, DateField } from '@/components/ui';
import { useClearErrorOnChange } from '@/hooks/useClearErrorOnChange';
import { useViewport } from '@/hooks/useViewport';
import { useAuthStore } from '@/stores/auth.store';
import { useCustomers, type PartyRow } from '@/services/party.queries';
import { useResources, type Resource } from '@/services/estimate.queries';
import {
  ResourcePickerSelect,
  useResourcePickCache,
} from '@/components/inventory/ResourcePickerSelect';
import {
  useInvoices,
  useInvoice,
  useBills,
  useBill,
  type InvoiceLineItem,
  type BillLineItem,
} from '@/services/accounting.queries';
import { useStockBalancesLite, type StockBalanceLiteRow } from '@/services/expansion.queries';
import { useSalesOrders, useValidateReturnScan, type DeliveryChallan } from '@/services/sales.queries';
import { useWarehouses, type Warehouse } from '@/services/warehouse.queries';
import { useEffectiveRates } from '@/services/inventory-gtm.queries';
import { BarcodeScannerOverlay } from '@/components/inventory/BarcodeScannerOverlay';
import { Ionicons } from '@expo/vector-icons';
import {
  mrpCapForUnit,
  resolveSellRate,
  toBaseQty,
  usesEventLightingCopy,
} from '@buildflow/shared';
import { useCompany } from '@/services/settings.queries';
import { todayDateOnly } from '@/utils/date-field';

function Sheet({
  title,
  subtitle,
  children,
  saving,
  onClose,
  visible = true,
  fullScreen = false,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  saving: boolean;
  onClose: () => void;
  /** When false the modal is hidden. Prefer unmounting callers when closed. */
  visible?: boolean;
  fullScreen?: boolean;
}) {
  const { isPhone, isTablet, isDesktop } = useViewport();
  const isDialog = isTablet || isDesktop;

  return (
    <Modal
      visible={visible}
      animationType={isPhone ? 'slide' : 'fade'}
      transparent
      onRequestClose={saving ? undefined : onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1"
      >
        <Pressable
          className={`flex-1 bg-black/50 ${
            isDialog
              ? 'items-center justify-center p-4 md:p-6'
              : 'justify-end'
          }`}
          onPress={saving ? undefined : onClose}
        >
          <Pressable
            className={`bg-card w-full overflow-hidden ${
              isDialog
                ? fullScreen
                  ? 'max-w-3xl lg:max-w-5xl xl:max-w-6xl max-h-[92vh] rounded-2xl p-6 shadow-2xl border border-border'
                  : 'max-w-lg max-h-[85vh] rounded-2xl p-6 shadow-2xl border border-border'
                : 'rounded-t-3xl max-h-[94%] p-4 border-t border-border shadow-2xl'
            }`}
            onPress={(e) => e.stopPropagation()}
            style={{ maxHeight: isDialog ? '92%' : '94%' }}
          >
            <View className="flex-row items-start justify-between gap-3 mb-2 pb-2 border-b border-border/40 shrink-0">
              <View className="flex-1 pr-2">
                <Text className="text-lg font-bold text-text">{title}</Text>
                {subtitle ? (
                  <Text className="text-xs text-muted mt-0.5 leading-relaxed">{subtitle}</Text>
                ) : null}
              </View>
              <Pressable
                onPress={saving ? undefined : onClose}
                hitSlop={8}
                className="w-8 h-8 rounded-full bg-surface items-center justify-center border border-border hover:bg-muted/20"
                disabled={saving}
              >
                <Ionicons name="close" size={18} color="#64748B" />
              </Pressable>
            </View>
            {/* Not flex-1: the card only has a maxHeight, so flex-1 sizes the list to its
                content and the clipped card never scrolls (submit buttons unreachable). */}
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1 }}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 32 }}
            >
              {children}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

type DraftLine = {
  key: string;
  resourceId: string;
  quantity: string;
  rate: string;
  gstRate: string;
  unit: string;
  returnKind: 'GOOD' | 'DAMAGED';
};
type CatalogResource = {
  id: string;
  name: string;
  unit: string;
  rate?: number | string | null;
  mrp?: number | string | null;
  gstRate?: number | string | null;
  customerRate?: number | string | null;
  distributorRate?: number | string | null;
  units?: Array<{
    unitName: string;
    isBase?: boolean;
    conversionToBase?: number;
    rate?: number | null;
    distributorRate?: number | null;
    customerRate?: number | null;
  }> | null;
};
type BuyerRole = 'DISTRIBUTOR' | 'CUSTOMER' | null;
const newKey = () => `l-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function unitFactor(resource: CatalogResource | undefined, unitName: string): number {
  if (!resource) return 1;
  const row = (resource.units ?? []).find((u) => u.unitName === unitName);
  if (row) return Number(row.conversionToBase) || 1;
  return 1;
}

/** Null when ok; otherwise a human-readable MRP violation for the line unit. */
export function lineMrpIssue(
  resource: CatalogResource | undefined,
  unitName: string,
  rate: number,
): string | null {
  if (!resource || !Number.isFinite(rate) || rate < 0) return null;
  const unit = unitName || resource.unit;
  const factor = unitFactor(resource, unit);
  const cap = mrpCapForUnit(
    resource.mrp == null ? null : Number(resource.mrp),
    factor,
  );
  if (cap == null || rate <= cap + 1e-9) return null;
  return `${resource.name}: selling price cannot be above MRP ₹${cap.toFixed(2)}${
    factor !== 1 ? ` / ${unit}` : ''
  }.`;
}

function defaultWarehouseId(warehouses: Warehouse[] | undefined): string {
  if (!warehouses?.length) return '';
  return (warehouses.find((w) => w.isDefault) ?? warehouses[0]).id;
}

function resourcesIncluding(
  resources: CatalogResource[],
  extra?: CatalogResource | Resource | null,
): CatalogResource[] {
  if (!extra) return resources;
  if (resources.some((x) => x.id === extra.id)) return resources;
  return [...resources, extra];
}

/** Walk-in / no party → customer ₹. Selected distributor → distributor ₹. Price list wins via overrides. */
function resolveLineRate(
  resourceId: string,
  resources: CatalogResource[],
  rateOverrides?: Record<string, number>,
  buyerRole?: BuyerRole,
  unitName?: string | null,
): string {
  const override = rateOverrides?.[resourceId];
  const r = resources.find((x) => x.id === resourceId);
  if (!r) {
    if (override != null && override > 0) return String(override);
    return '';
  }
  const n = resolveSellRate({
    resource: {
      unit: r.unit,
      rate: Number(r.rate) || 0,
      distributorRate: r.distributorRate == null ? null : Number(r.distributorRate),
      customerRate: r.customerRate == null ? null : Number(r.customerRate),
      units: r.units ?? undefined,
    },
    unitName: unitName || r.unit,
    buyerRole,
    priceListOverride: override != null && override > 0 ? override : null,
  });
  return n > 0 ? String(n) : '';
}

function resourceUnitOptions(r: CatalogResource | undefined, multiUnitOn: boolean) {
  if (!r) return [] as Array<{ title: string; value: string }>;
  const units = r.units ?? [];
  if (multiUnitOn && units.length > 0) {
    return units.map((u) => ({
      title:
        u.isBase || Number(u.conversionToBase) === 1
          ? `${u.unitName} (base)`
          : `${u.unitName} (= ${u.conversionToBase} ${r.unit})`,
      value: u.unitName,
    }));
  }
  return [{ title: r.unit, value: r.unit }];
}

function asParties(rows: unknown): PartyRow[] {
  return Array.isArray(rows) ? (rows as PartyRow[]) : [];
}

function partyOptions(customers: PartyRow[] | undefined) {
  return (customers ?? []).map((c) => ({
    title: c.businessName ? `${c.name} · ${c.businessName}` : c.name,
    value: c.id,
    subtitle: c.buyerRole === 'DISTRIBUTOR' ? 'Distributor prices' : 'Customer prices',
  }));
}

function useProjectStockBalances(locationId?: string, enabled = true) {
  const projectId = useAuthStore((s) => s.user?.defaultProjectId ?? '');
  const { data } = useStockBalancesLite(projectId, { locationId, enabled: enabled && !!projectId });
  return useMemo<Map<string, number>>(
    () =>
      new Map(
        (data ?? []).map((r: StockBalanceLiteRow) => [r.resourceId, Number(r.balance) || 0]),
      ),
    [data],
  );
}

export type InvoiceDraftLine = DraftLine;

export function emptyDraftLine(): DraftLine {
  return { key: newKey(), resourceId: '', quantity: '', rate: '', gstRate: '18', unit: '', returnKind: 'GOOD' };
}

function initialDraftLines(): DraftLine[] {
  return [emptyDraftLine()];
}

/** Changing fulfillment warehouse invalidates line picks and on-hand hints for the prior store. */
function applyFulfillmentWarehouseChange(
  nextId: string,
  prevId: string,
  setLocationId: (id: string) => void,
  setLines: React.Dispatch<React.SetStateAction<DraftLine[]>>,
  clearError?: () => void,
) {
  if (prevId && prevId !== nextId) {
    setLines(initialDraftLines());
    clearError?.();
  }
  setLocationId(nextId);
}

/** Inline add control — bottom-right, directly under the line table or card list. */
export function LineAddRowButton({
  onPress,
  label = 'Add line',
  accessibilityLabel,
  disabled,
  className,
}: {
  onPress: () => void;
  label?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <View className={`mt-2 flex-row justify-end ${className ?? ''}`}>
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        className={`flex-row items-center gap-2 rounded-xl border border-dashed border-border bg-surface px-3 py-2 active:opacity-90 ${disabled ? 'opacity-50' : ''}`}
      >
        <View className="h-7 w-7 items-center justify-center rounded-full bg-accent">
          <Ionicons name="add" size={18} color="#fff" />
        </View>
        <Text className="text-sm font-semibold text-accent">{label}</Text>
      </Pressable>
    </View>
  );
}

export function LineEditor({
  lines,
  setLines,
  showKind,
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 9.1): customer price-list overrides.
  rateOverrides,
  allowedResourceIds,
  /** When set, item picker is limited to these ids and subtitles show max returnable qty. */
  qtyCapByResourceId,
  locationId,
  warehouseName,
  buyerRole,
  priceHint,
  layoutMode = 'auto',
  rateLabel = 'Selling ₹',
  pickCache: externalPickCache,
  onResourcePicked: externalRemember,
  addLinePlacement = 'footer',
}: {
  lines: DraftLine[];
  setLines: React.Dispatch<React.SetStateAction<DraftLine[]>>;
  showKind?: boolean;
  rateOverrides?: Record<string, number>;
  allowedResourceIds?: string[];
  qtyCapByResourceId?: Record<string, number>;
  locationId?: string;
  warehouseName?: string;
  buyerRole?: BuyerRole;
  priceHint?: string;
  /** Use stacked cards inside narrow modals; table on wide desktop when auto. */
  layoutMode?: 'auto' | 'stacked' | 'table';
  rateLabel?: string;
  pickCache?: Map<string, Resource>;
  onResourcePicked?: (resource: Resource) => void;
  /** Header button, footer row under lines, or neither. */
  addLinePlacement?: 'header' | 'footer' | 'none';
}) {
  const { isPhone } = useViewport();
  const tableMode =
    layoutMode === 'stacked' ? false : layoutMode === 'table' ? true : !isPhone;
  const internalPick = useResourcePickCache();
  const pickCache = externalPickCache ?? internalPick.cache;
  const remember = useCallback(
    (resource: Resource) => {
      if (!externalPickCache) internalPick.remember(resource);
      externalRemember?.(resource);
    },
    [externalPickCache, externalRemember, internalPick],
  );
  const { data: company } = useCompany();
  const multiUnitOn = Boolean(company?.multiUnitEnabled);
  const balances = useProjectStockBalances(locationId);
  const returnMode = qtyCapByResourceId != null;
  const resources: CatalogResource[] = useMemo(() => {
    const list: CatalogResource[] = [];
    for (const l of lines) {
      if (!l.resourceId) continue;
      const r = pickCache.get(l.resourceId);
      if (r) list.push(r);
    }
    return list;
  }, [lines, pickCache]);
  const subtitleFor = useCallback(
    (r: Resource) => {
      if (returnMode) {
        const cap = qtyCapByResourceId?.[r.id];
        return `On doc ${cap ?? 0} ${r.unit || ''}`.trim();
      }
      const bal = balances.get(r.id);
      return bal != null ? `On hand ${bal} ${r.unit || ''}`.trim() : r.sku ?? undefined;
    },
    [returnMode, qtyCapByResourceId, balances],
  );
  const metaFor = useCallback(
    (r: Resource) => {
      const catalog = resourcesIncluding(resources, r);
      const shown = resolveLineRate(r.id, catalog, rateOverrides, buyerRole);
      return shown ? `₹${Number(shown).toLocaleString('en-IN')}` : undefined;
    },
    [resources, rateOverrides, buyerRole],
  );

  type LineFocusField = 'quantity' | 'rate' | 'gstRate';
  const focusedLineFieldRef = useRef<{ lineKey: string; field: LineFocusField } | null>(null);
  const lineInputRefs = useRef<Record<string, Partial<Record<LineFocusField, TextInput | null>>>>(
    {},
  );
  const setLineInputRef = useCallback(
    (lineKey: string, field: LineFocusField) => (el: TextInput | null) => {
      if (!lineInputRefs.current[lineKey]) lineInputRefs.current[lineKey] = {};
      lineInputRefs.current[lineKey][field] = el;
    },
    [],
  );
  const rememberLineFocus = useCallback((lineKey: string, field: LineFocusField) => {
    focusedLineFieldRef.current = { lineKey, field };
  }, []);
  const restoreLineFocus = useCallback(() => {
    const snap = focusedLineFieldRef.current;
    if (!snap) return;
    requestAnimationFrame(() => {
      lineInputRefs.current[snap.lineKey]?.[snap.field]?.focus();
    });
  }, []);
  const focusLineField = useCallback((lineKey: string, field: LineFocusField) => {
    requestAnimationFrame(() => {
      setTimeout(() => lineInputRefs.current[lineKey]?.[field]?.focus(), 0);
    });
  }, []);

  const patch = (key: string, field: keyof DraftLine, value: string) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, [field]: value } : l)));

  const applyItem = (
    lineKey: string,
    resourceId: string,
    unitName?: string,
    picked?: Resource,
  ) => {
    if (picked) remember(picked);
    const r = picked ?? pickCache.get(resourceId);
    const unit = unitName || r?.unit || 'nos';
    const catalog = resourcesIncluding(resources, r);
    const nextRate = resolveLineRate(resourceId, catalog, rateOverrides, buyerRole, unit);
    setLines((prev) =>
      prev.map((l) =>
        l.key === lineKey
          ? {
              ...l,
              resourceId,
              unit,
              gstRate: r?.gstRate != null ? String(r.gstRate) : l.gstRate,
              // Always take the resolved rate for this unit (even "0"); do not keep prior unit rate.
              rate: nextRate,
            }
          : l,
      ),
    );
    focusLineField(lineKey, 'quantity');
  };

  const applyUnit = (lineKey: string, unitName: string) => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== lineKey || !l.resourceId) return l;
        const r = pickCache.get(l.resourceId);
        const catalog = resourcesIncluding(resources, r);
        return {
          ...l,
          unit: unitName,
          rate: resolveLineRate(l.resourceId, catalog, rateOverrides, buyerRole, unitName),
        };
      }),
    );
  };

  const clearLineItem = (lineKey: string) =>
    setLines((prev) =>
      prev.map((l) =>
        l.key === lineKey
          ? { ...l, resourceId: '', unit: '', rate: '', quantity: l.quantity }
          : l,
      ),
    );

  useEffect(() => {
    if (!rateOverrides && buyerRole !== 'DISTRIBUTOR' && buyerRole !== 'CUSTOMER') return;
    setLines((prev) =>
      prev.map((l) => {
        if (!l.resourceId) return l;
        const r = pickCache.get(l.resourceId);
        const catalog = resourcesIncluding(
          prev
            .map((row) => (row.resourceId ? pickCache.get(row.resourceId) : undefined))
            .filter((x): x is Resource => Boolean(x)),
          r,
        );
        const next = resolveLineRate(l.resourceId, catalog, rateOverrides, buyerRole, l.unit);
        if (!next || next === l.rate) return l;
        return { ...l, rate: next };
      }),
    );
    restoreLineFocus();
    // Retag when the party (or their price book) changes — not on every catalog refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyerRole, rateOverrides, restoreLineFocus]);

  const addLine = () =>
    setLines((prev) => [
      ...prev,
      { key: newKey(), resourceId: '', quantity: '', rate: '', gstRate: '18', unit: '', returnKind: 'GOOD' },
    ]);

  const kindRow = (l: DraftLine) =>
    showKind ? (
      <View className="flex-row gap-2 mt-2">
        {(['GOOD', 'DAMAGED'] as const).map((k) => {
          const active = (l.returnKind ?? 'GOOD') === k;
          return (
            <Pressable
              key={k}
              onPress={() => patch(l.key, 'returnKind', k)}
              className={`px-3 py-1.5 rounded-lg border ${active ? 'bg-primary border-primary' : 'bg-card border-border'}`}
            >
              <Text className={`text-xs font-medium ${active ? 'text-white' : 'text-muted'}`}>
                {k === 'GOOD' ? 'Good → restock' : 'Damaged → scrap'}
              </Text>
            </Pressable>
          );
        })}
      </View>
    ) : null;

  return (
    <View className="gap-2 mt-3">
      <View className="flex-row items-end justify-between gap-2">
        <View className="flex-1 min-w-0">
          <Text className="text-sm font-bold text-text">Items</Text>
          <Text className="text-[11px] text-muted mt-0.5">
            {priceHint ??
              (buyerRole === 'DISTRIBUTOR'
                ? 'Selling ₹ uses distributor prices for this party.'
                : buyerRole === 'CUSTOMER'
                  ? 'Selling ₹ uses customer prices for this party.'
                  : 'Add items, quantities and selling ₹.')}
          </Text>
        </View>
        {addLinePlacement === 'header' ? (
          <Button label="Add item" variant="secondary" size="sm" onPress={addLine} />
        ) : null}
      </View>

      {tableMode ? (
        <View className="rounded-xl border border-border overflow-hidden bg-card">
          <View className="flex-row items-center px-3 py-2 bg-surface border-b border-border gap-2">
            <Text className="flex-[2.2] text-[11px] font-bold text-muted uppercase">Item</Text>
            {multiUnitOn && !returnMode ? (
              <Text className="w-[88px] text-[11px] font-bold text-muted uppercase">Unit</Text>
            ) : null}
            <Text className="w-[72px] text-[11px] font-bold text-muted uppercase text-right">
              {returnMode ? 'On doc' : 'Stock'}
            </Text>
            <Text className="w-[84px] text-[11px] font-bold text-muted uppercase">Qty</Text>
            <Text className="w-[100px] text-[11px] font-bold text-muted uppercase">{rateLabel}</Text>
            <Text className="w-[72px] text-[11px] font-bold text-muted uppercase">GST %</Text>
            <View className="w-8" />
          </View>
          {lines.map((l, idx) => {
            const r = l.resourceId ? pickCache.get(l.resourceId) : undefined;
            const unitOpts = resourceUnitOptions(r, multiUnitOn);
            const showUnitPicker = multiUnitOn && !returnMode && unitOpts.length > 1;
            const factor =
              r?.units?.find((u) => u.unitName === l.unit)?.conversionToBase ??
              (l.unit === r?.unit ? 1 : 1);
            const onHand = l.resourceId ? (balances.get(l.resourceId) ?? 0) : 0;
            const docCap = l.resourceId && returnMode ? (qtyCapByResourceId?.[l.resourceId] ?? 0) : null;
            const shownStock = returnMode ? docCap : onHand;
            const qtyNum = Number(l.quantity) || 0;
            const stockNeed = returnMode ? qtyNum : toBaseQty(qtyNum, Number(factor) || 1);
            const isOver =
              Boolean(l.resourceId) &&
              shownStock != null &&
              stockNeed > shownStock + 1e-9;
            const baseHint =
              !returnMode && multiUnitOn && l.resourceId && qtyNum > 0 && Number(factor) !== 1
                ? `Stock will move ${toBaseQty(qtyNum, Number(factor) || 1)} ${r?.unit || 'base'}`
                : null;
            return (
              <View key={l.key} className="border-b border-border/60 last:border-b-0">
                <View className="flex-row items-start px-3 py-2 gap-2">
                  <View className="flex-[2.2] min-w-[120px]">
                    <ResourcePickerSelect
                      compact
                      value={l.resourceId || undefined}
                      allowedResourceIds={allowedResourceIds}
                      subtitleFor={subtitleFor}
                      metaFor={metaFor}
                      onResourcePicked={(picked) => applyItem(l.key, picked.id, undefined, picked)}
                      onChange={(v) => {
                        if (!v) clearLineItem(l.key);
                      }}
                      placeholder={`Item ${idx + 1}`}
                    />
                  </View>
                  {multiUnitOn && !returnMode ? (
                    <View className="w-[88px]">
                      {showUnitPicker ? (
                        <Select
                          compact
                          value={l.unit || undefined}
                          options={unitOpts}
                          onChange={(v) => v && applyUnit(l.key, v)}
                          placeholder="Unit"
                        />
                      ) : (
                        <Text className="text-xs text-muted pt-3">{l.unit || r?.unit || '—'}</Text>
                      )}
                    </View>
                  ) : null}
                  <Text className={`w-[72px] text-xs text-right pt-3 ${isOver ? 'text-warning font-semibold' : 'text-muted'}`}>
                    {l.resourceId
                      ? `${shownStock} ${returnMode ? l.unit : r?.unit || l.unit}`
                      : '—'}
                  </Text>
                  <View className="w-[84px]">
                    <Input
                      compact
                      fullWidth
                      label=""
                      accessibilityLabel="Quantity"
                      value={l.quantity}
                      onChangeText={(v) => patch(l.key, 'quantity', v)}
                      keyboardType="numeric"
                      placeholder="0"
                      inputRef={setLineInputRef(l.key, 'quantity')}
                      onFocus={() => rememberLineFocus(l.key, 'quantity')}
                    />
                  </View>
                  <View className="w-[100px]">
                    <Input
                      compact
                      fullWidth
                      label=""
                      accessibilityLabel={rateLabel}
                      value={l.rate}
                      onChangeText={(v) => patch(l.key, 'rate', v)}
                      keyboardType="numeric"
                      placeholder="0"
                      inputRef={setLineInputRef(l.key, 'rate')}
                      onFocus={() => rememberLineFocus(l.key, 'rate')}
                    />
                  </View>
                  <View className="w-[72px]">
                    <Input
                      compact
                      fullWidth
                      label=""
                      accessibilityLabel="GST percent"
                      value={l.gstRate}
                      onChangeText={(v) => patch(l.key, 'gstRate', v)}
                      keyboardType="numeric"
                      inputRef={setLineInputRef(l.key, 'gstRate')}
                      onFocus={() => rememberLineFocus(l.key, 'gstRate')}
                    />
                  </View>
                  <Pressable
                    onPress={() => setLines((prev) => prev.filter((x) => x.key !== l.key || prev.length === 1))}
                    className="w-8 h-10 items-center justify-center"
                    hitSlop={6}
                  >
                    <Text className="text-sm font-semibold text-danger">✕</Text>
                  </Pressable>
                </View>
                {baseHint ? (
                  <Text className="text-[11px] text-muted px-3 pb-1">{baseHint}</Text>
                ) : null}
                {isOver ? (
                  <Text className="text-[11px] font-semibold text-warning px-3 pb-2">
                    {returnMode
                      ? `Qty exceeds on-doc quantity (${docCap} ${l.unit})`
                      : `Qty exceeds ${warehouseName ? `${warehouseName} ` : ''}stock (${onHand} ${r?.unit || ''})`}
                  </Text>
                ) : null}
                {showKind ? <View className="px-3 pb-2">{kindRow(l)}</View> : null}
              </View>
            );
          })}
          {addLinePlacement === 'footer' ? (
            <View className="px-3 py-2 border-t border-border">
              <LineAddRowButton
                className="mt-0"
                onPress={addLine}
                label="Add line"
                accessibilityLabel="Add item line"
              />
            </View>
          ) : null}
        </View>
      ) : (
        <View className="gap-2">
          {lines.map((l, idx) => {
            const r = l.resourceId ? pickCache.get(l.resourceId) : undefined;
            const unitOpts = resourceUnitOptions(r, multiUnitOn);
            const showUnitPicker = multiUnitOn && !returnMode && unitOpts.length > 1;
            const factor =
              r?.units?.find((u) => u.unitName === l.unit)?.conversionToBase ?? 1;
            const onHand = l.resourceId ? (balances.get(l.resourceId) ?? 0) : 0;
            const docCap = l.resourceId && returnMode ? (qtyCapByResourceId?.[l.resourceId] ?? 0) : null;
            const shownStock = returnMode ? docCap : onHand;
            const qtyNum = Number(l.quantity) || 0;
            const stockNeed = returnMode ? qtyNum : toBaseQty(qtyNum, Number(factor) || 1);
            const isOver =
              Boolean(l.resourceId) &&
              shownStock != null &&
              stockNeed > shownStock + 1e-9;
            return (
              <View key={l.key} className="bg-surface rounded-xl border border-border p-3">
                <ResourcePickerSelect
                  value={l.resourceId || undefined}
                  allowedResourceIds={allowedResourceIds}
                  subtitleFor={subtitleFor}
                  metaFor={metaFor}
                  onResourcePicked={(picked) => applyItem(l.key, picked.id, undefined, picked)}
                  onChange={(v) => {
                    if (!v) clearLineItem(l.key);
                  }}
                  placeholder={`Item ${idx + 1}`}
                />
                {showUnitPicker ? (
                  <View className="mt-2">
                    <Select
                      label="Unit"
                      value={l.unit || undefined}
                      options={unitOpts}
                      onChange={(v) => v && applyUnit(l.key, v)}
                      placeholder="Select unit"
                    />
                  </View>
                ) : null}
                <View className="flex-row gap-2 mt-2">
                  <View className="flex-1">
                    <Input
                      label="Qty"
                      value={l.quantity}
                      onChangeText={(v) => patch(l.key, 'quantity', v)}
                      keyboardType="numeric"
                      placeholder="0"
                      inputRef={setLineInputRef(l.key, 'quantity')}
                      onFocus={() => rememberLineFocus(l.key, 'quantity')}
                    />
                  </View>
                  <View className="flex-1">
                    <Input
                      label={rateLabel}
                      value={l.rate}
                      onChangeText={(v) => patch(l.key, 'rate', v)}
                      keyboardType="numeric"
                      placeholder="0"
                      inputRef={setLineInputRef(l.key, 'rate')}
                      onFocus={() => rememberLineFocus(l.key, 'rate')}
                    />
                  </View>
                  <View className="w-[80px]">
                    <Input
                      label="GST %"
                      value={l.gstRate}
                      onChangeText={(v) => patch(l.key, 'gstRate', v)}
                      keyboardType="numeric"
                      inputRef={setLineInputRef(l.key, 'gstRate')}
                      onFocus={() => rememberLineFocus(l.key, 'gstRate')}
                    />
                  </View>
                  <Pressable
                    onPress={() => setLines((prev) => prev.filter((x) => x.key !== l.key || prev.length === 1))}
                    className="justify-end pb-1"
                  >
                    <Text className="text-sm font-semibold text-danger">✕</Text>
                  </Pressable>
                </View>
                {l.resourceId ? (
                  <View className="mt-1 px-0.5 gap-0.5">
                    <View className="flex-row items-center justify-between">
                      <Text className="text-[11px] text-muted">
                        {returnMode
                          ? 'On doc:'
                          : warehouseName
                            ? `${warehouseName} on-hand:`
                            : 'Store on-hand:'}{' '}
                        <Text className="font-semibold text-text">
                          {shownStock} {returnMode ? l.unit : r?.unit || l.unit}
                        </Text>
                      </Text>
                      {isOver ? (
                        <Text className="text-[11px] font-semibold text-warning">
                          {returnMode ? 'Qty exceeds on-doc qty' : 'Qty exceeds stock'}
                        </Text>
                      ) : null}
                    </View>
                    {!returnMode && multiUnitOn && qtyNum > 0 && Number(factor) !== 1 ? (
                      <Text className="text-[11px] text-muted">
                        Stock will move {toBaseQty(qtyNum, Number(factor) || 1)} {r?.unit || 'base'}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                {kindRow(l)}
              </View>
            );
          })}
          {addLinePlacement === 'footer' ? (
            <LineAddRowButton onPress={addLine} label="Add line" accessibilityLabel="Add item line" />
          ) : null}
        </View>
      )}
    </View>
  );
}
/* ── New sales order ──────────────────────────────────────────────── */

export function NewSalesOrderModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: {
    customerId?: string;
    customerName: string;
    orderDate: string;
    locationId?: string;
    notes?: string;
    lines: Array<{ resourceId: string; quantity: number; unit: string; rate: number; gstRate?: number }>;
  }) => Promise<void>;
}) {
  const { isPhone } = useViewport();
  const { data: customersRaw } = useCustomers();
  const customers = asParties(customersRaw);
  const { data: warehouses } = useWarehouses();
  const { data: resourceData } = useResources({ enabled: open });
  const resources: CatalogResource[] = Array.isArray(resourceData)
    ? resourceData
    : (resourceData?.data ?? []);
  const [customerId, setCustomerId] = useState('');
  const [locationId, setLocationId] = useState('');
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 9.1): effective-rate prefill.
  const { data: effectiveRates } = useEffectiveRates(customerId || undefined);
  const [customerName, setCustomerName] = useState('');
  const [orderDate, setOrderDate] = useState(todayDateOnly());
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setCustomerId('');
    setCustomerName('');
    setOrderDate(todayDateOnly());
    setNotes('');
    setLines(initialDraftLines());
    setError('');
    setLocationId('');
  }, [open]);
  useEffect(() => {
    if (!open || locationId) return;
    const id = defaultWarehouseId(warehouses);
    if (id) setLocationId(id);
  }, [open, warehouses, locationId]);

  useClearErrorOnChange(error, () => setError(''), [customerId, customerName, lines, locationId, orderDate]);

  const selectedParty = (customers ?? []).find((c) => c.id === customerId);
  // Walk-in / no party → retailer (CUSTOMER) prices; distributors opt in via party role.
  const buyerRole: BuyerRole =
    selectedParty?.buyerRole === 'DISTRIBUTOR' ? 'DISTRIBUTOR' : 'CUSTOMER';
  const customerOptions = partyOptions(customers);
  const selectedWarehouse = (warehouses ?? []).find((w: Warehouse) => w.id === locationId);

  const submit = async () => {
    setError('');
    const name = selectedParty?.name ?? customerName.trim();
    const goodLines = lines.filter((l) => l.resourceId && Number(l.quantity) > 0);
    if (!name || goodLines.length === 0) {
      setError('Choose or type a customer and add at least one item with quantity.');
      return;
    }
    for (const l of goodLines) {
      const r = resources.find((x) => x.id === l.resourceId);
      const mrpProblem = lineMrpIssue(r, l.unit || r?.unit || '', Number(l.rate) || 0);
      if (mrpProblem) {
        setError(mrpProblem);
        return;
      }
    }
    setSaving(true);
    try {
      const warehouseNote = selectedWarehouse ? `[Fulfillment Store: ${selectedWarehouse.name}]` : '';
      const finalNotes = [warehouseNote, notes.trim()].filter(Boolean).join(' ');

      await onSubmit({
        ...(customerId ? { customerId } : {}),
        customerName: name,
        orderDate,
        ...(locationId ? { locationId } : {}),
        ...(finalNotes ? { notes: finalNotes } : {}),
        lines: goodLines.map((l) => ({
          resourceId: l.resourceId,
          quantity: Number(l.quantity),
          unit: l.unit || 'no',
          rate: Number(l.rate) || 0,
          gstRate: Number(l.gstRate) || 0,
        })),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create sales order');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <Sheet visible={open} title="New sales order" subtitle="Draft → confirm → challan → invoice. Items are dispatched from selected warehouse." saving={saving} onClose={onClose} fullScreen>
      <FormRow gap="gap-3">
        <Select
          label="Dispatch From Warehouse / Store"
          value={locationId || undefined}
          options={(warehouses ?? []).map((w: Warehouse) => ({
            title: `${w.name}${w.isDefault ? ' (Default Store)' : ''}${w.code ? ` · ${w.code}` : ''}`,
            value: w.id,
          }))}
          onChange={(v) => {
            if (!v) return;
            applyFulfillmentWarehouseChange(v, locationId, setLocationId, setLines, () => setError(''));
          }}
          placeholder="Select Warehouse / Store"
          helper="Changing warehouse clears line items so stock checks match the selected store."
        />
        <Select
          label="Customer / distributor"
          value={customerId || undefined}
          options={customerOptions}
          clearable
          onChange={(v) => {
            setCustomerId(v ?? '');
            if (!v) return;
            const c = (customers ?? []).find((x) => x.id === v);
            if (c) setCustomerName(c.name);
          }}
          placeholder="Pick from parties"
          helper="Clear to type a walk-in name. Prices follow the party's role."
        />
      </FormRow>
      <Input
        label="Customer name"
        value={customerId ? (selectedParty?.name ?? customerName) : customerName}
        onChangeText={setCustomerName}
        editable={!customerId}
        placeholder="Walk-in / not in master"
        helper={
          customerId
            ? selectedParty?.buyerRole === 'DISTRIBUTOR'
              ? `Distributor prices for ${selectedParty?.name ?? 'this party'}. Clear party above to type a walk-in name.`
              : `Customer prices for ${selectedParty?.name ?? 'this party'}. Clear party above to type a walk-in name.`
            : 'No party selected — customer prices apply.'
        }
      />
      <FormRow gap="gap-3">
        <DateField label="Order date" value={orderDate} onChange={setOrderDate} fullWidth />
        <Input label="Notes (optional)" value={notes} onChangeText={setNotes} />
      </FormRow>
      <LineEditor
        key={locationId || 'warehouse'}
        lines={lines}
        setLines={setLines}
        rateOverrides={effectiveRates}
        locationId={locationId}
        warehouseName={selectedWarehouse?.name}
        buyerRole={buyerRole}
        priceHint={
          buyerRole === 'DISTRIBUTOR'
            ? `Selling ₹ is the distributor price for ${selectedParty?.name ?? 'this party'}.`
            : 'Selling ₹ is the customer price. Select a distributor to switch.'
        }
      />
      {error ? <Text className="text-sm text-danger mt-2">{error}</Text> : null}
      <View className="flex-row flex-wrap gap-2 mt-4 mb-4">
        <Button label="Cancel" variant="secondary" className="flex-1 min-w-[120px]" disabled={saving} onPress={onClose} />
        <Button label={saving ? 'Saving…' : 'Create order'} variant="accent" className="flex-1" loading={saving} onPress={submit} />
      </View>
    </Sheet>
  );
}

/* ── New delivery challan (from a confirmed SO) ───────────────────── */

export function NewChallanModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: {
    salesOrderId: string;
    locationId?: string;
    notes?: string;
    // INVENTORY_HORIZONTAL_PLATFORM (Phase 9.6): subset lines + per-line batch.
    lines?: Array<{ salesOrderLineId: string; quantity: number; batchCode?: string }>;
  }) => Promise<void>;
}) {
  const { isPhone } = useViewport();
  const { data: orders } = useSalesOrders();
  const { data: warehouses } = useWarehouses();
  const [salesOrderId, setSalesOrderId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [notes, setNotes] = useState('');
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.3/9.6): per-line qty + batch.
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>({});
  const [batchByLine, setBatchByLine] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const balances = useProjectStockBalances(locationId, open);

  useEffect(() => {
    if (!open) return;
    setSalesOrderId('');
    setNotes('');
    setQtyByLine({});
    setBatchByLine({});
    setError('');
    setLocationId('');
  }, [open]);
  useEffect(() => {
    if (!open || locationId) return;
    const id = defaultWarehouseId(warehouses);
    if (id) setLocationId(id);
  }, [open, warehouses, locationId]);

  useClearErrorOnChange(error, () => setError(''), [salesOrderId, locationId, qtyByLine, batchByLine]);

  const eligible = useMemo(
    () =>
      (orders ?? []).filter((o: { id: string; status: string; soNumber: string; customerName: string; lines: Array<{ quantity: string; deliveredQty: string }> }) => {
        if (o.status !== 'CONFIRMED') return false;
        return o.lines.some((l) => Number(l.quantity) - Number(l.deliveredQty) > 0);
      }),
    [orders],
  );

  const selectedOrder = eligible.find((o: { id: string }) => o.id === salesOrderId);
  const selectedWarehouse = (warehouses ?? []).find((w: Warehouse) => w.id === locationId);

  const remainingFor = (l: { quantity: string; deliveredQty: string }): number => {
    const rem = Number(l.quantity) - Number(l.deliveredQty);
    return rem > 0 ? rem : 0;
  };

  const submit = async () => {
    setError('');
    if (!salesOrderId) {
      setError('Pick a confirmed sales order.');
      return;
    }
    const so = eligible.find((o: { id: string }) => o.id === salesOrderId);
    const lines = (so?.lines ?? [])
      .filter((l: { id: string; quantity: string; deliveredQty: string }) => remainingFor(l) > 0)
      .map((l: { id: string; quantity: string; deliveredQty: string }) => {
        const qty = qtyByLine[l.id] !== undefined ? Number(qtyByLine[l.id]) : remainingFor(l);
        return {
          salesOrderLineId: l.id,
          quantity: qty,
          ...(batchByLine[l.id]?.trim() ? { batchCode: batchByLine[l.id].trim() } : {}),
        };
      })
      .filter((l: { quantity: number }) => l.quantity > 0);
    if (lines.length === 0) {
      setError('Choose at least one line with quantity.');
      return;
    }
    setSaving(true);
    try {
      const warehouseNote = selectedWarehouse ? `[Dispatched from: ${selectedWarehouse.name}]` : '';
      const finalNotes = [warehouseNote, notes.trim()].filter(Boolean).join(' ');

      await onSubmit({
        salesOrderId,
        ...(locationId ? { locationId } : {}),
        ...(finalNotes ? { notes: finalNotes } : {}),
        lines,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create challan');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <Sheet
      visible={open}
      title="New delivery challan"
      subtitle="Pick undelivered lines to ship from the selected warehouse. Dispatch moves stock OUT."
      fullScreen
      saving={saving}
      onClose={onClose}
    >
      <Select
        label="Dispatch From Warehouse / Store"
        value={locationId || undefined}
        options={(warehouses ?? []).map((w: Warehouse) => ({
          title: `${w.name}${w.isDefault ? ' (Default Store)' : ''}${w.code ? ` · ${w.code}` : ''}`,
          value: w.id,
        }))}
        onChange={(v) => v && setLocationId(v)}
        placeholder="Select Warehouse"
      />
      <Select
        label="Sales order"
        value={salesOrderId || undefined}
        options={eligible.map((o: { id: string; soNumber: string; customerName: string }) => ({ title: `${o.soNumber} · ${o.customerName}`, value: o.id }))}
        onChange={(v) => {
          setSalesOrderId(v ?? '');
          setQtyByLine({});
          setBatchByLine({});
        }}
        placeholder="Confirmed orders only"
      />
      {selectedOrder ? (
        <View className="bg-surface rounded-xl border border-border p-3 mt-2">
          <Text className="text-xs font-semibold text-muted uppercase mb-1.5">Lines to ship</Text>
          {(selectedOrder.lines as Array<{
            id: string;
            resourceId?: string;
            itemName: string;
            unit: string;
            quantity: string;
            deliveredQty: string;
          }>)
            .filter((l) => remainingFor(l) > 0)
            .map((l) => {
              const rem = remainingFor(l);
              const onHandInWh = l.resourceId ? (balances.get(l.resourceId) ?? 0) : 0;
              const requested = qtyByLine[l.id] !== undefined ? Number(qtyByLine[l.id]) : rem;
              const isInsufficient = l.resourceId && requested > onHandInWh;

              return (
                <View key={l.id} className="mb-2 pb-2 border-b border-border/40">
                  <View className="flex-row items-center gap-2">
                    <View className="flex-1">
                      <Text className="text-xs font-semibold text-text" numberOfLines={1}>
                        {l.itemName}
                      </Text>
                      <Text className="text-[11px] text-muted">
                        Remaining: {rem} {l.unit} {l.resourceId ? `· ${selectedWarehouse?.name || 'Store'} on-hand: ${onHandInWh} ${l.unit}` : ''}
                      </Text>
                    </View>
                    <View className="w-24">
                      <Input
                        label=""
                        placeholder={String(rem)}
                        value={qtyByLine[l.id] ?? ''}
                        onChangeText={(v) => setQtyByLine((prev) => ({ ...prev, [l.id]: v }))}
                        keyboardType="numeric"
                      />
                    </View>
                  </View>
                  {isInsufficient ? (
                    <Text className="text-[11px] font-semibold text-warning mt-0.5">
                      ⚠️ Requested {requested} exceeds on-hand ({onHandInWh}) in {selectedWarehouse?.name || 'warehouse'}
                    </Text>
                  ) : null}
                  {/* INVENTORY_HORIZONTAL_PLATFORM (Phase 8.3/9.6): per-line batch. */}
                  <View className="mt-1">
                    <Input
                      label="Batch / lot code (optional)"
                      value={batchByLine[l.id] ?? ''}
                      onChangeText={(v) => setBatchByLine((prev) => ({ ...prev, [l.id]: v }))}
                      autoCapitalize="characters"
                      placeholder="e.g. LOT-2026-A - copied to the OUT movement on dispatch"
                    />
                  </View>
                </View>
              );
            })}
        </View>
      ) : null}
      <Input label="Notes (optional)" value={notes} onChangeText={setNotes} multiline />
      {error ? <Text className="text-sm text-danger mt-2">{error}</Text> : null}
      <View className={`flex-row gap-2 mt-4 mb-4 ${isPhone ? '' : ''}`}>
        <Button label="Cancel" variant="secondary" className="flex-1" disabled={saving} onPress={onClose} />
        <Button label={saving ? 'Saving…' : 'Create challan'} variant="accent" className="flex-1" loading={saving} onPress={submit} />
      </View>
    </Sheet>
  );
}

/* ── New quote (Phase 9.2: quote → sales order) ───────────────────── */

export function NewQuoteModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: {
    customerId?: string;
    customerName: string;
    quoteDate?: string;
    validUntil?: string;
    notes?: string;
    lines: Array<{ resourceId: string; quantity: number; unit: string; rate: number; gstRate?: number }>;
  }) => Promise<void>;
}) {
  const { data: customersRaw } = useCustomers();
  const customers = asParties(customersRaw);
  const { data: warehouses } = useWarehouses();
  const { data: resourceData } = useResources({ enabled: open });
  const resources: CatalogResource[] = Array.isArray(resourceData)
    ? resourceData
    : (resourceData?.data ?? []);
  const user = useAuthStore((s) => s.user);
  const eventLightingCopy = usesEventLightingCopy(user?.inventoryProfile, user?.inventoryVertical);
  const [customerId, setCustomerId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [quoteDate, setQuoteDate] = useState(todayDateOnly());
  const [validUntil, setValidUntil] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 9.1): effective-rate prefill on quotes too.
  const { data: effectiveRates } = useEffectiveRates(customerId || undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setCustomerId('');
    setCustomerName('');
    setQuoteDate(todayDateOnly());
    setValidUntil('');
    setNotes('');
    setLines(initialDraftLines());
    setError('');
    setLocationId('');
  }, [open]);
  useEffect(() => {
    if (!open || locationId) return;
    const id = defaultWarehouseId(warehouses);
    if (id) setLocationId(id);
  }, [open, warehouses, locationId]);

  useClearErrorOnChange(error, () => setError(''), [customerId, customerName, lines, locationId, quoteDate, validUntil]);

  const selectedParty = (customers ?? []).find((c) => c.id === customerId);
  // Walk-in / no party → retailer (CUSTOMER) prices; distributors opt in via party role.
  const buyerRole: BuyerRole =
    selectedParty?.buyerRole === 'DISTRIBUTOR' ? 'DISTRIBUTOR' : 'CUSTOMER';
  const customerOptions = partyOptions(customers);
  const selectedWarehouse = (warehouses ?? []).find((w: Warehouse) => w.id === locationId);

  const submit = async () => {
    setError('');
    const name = selectedParty?.name ?? customerName.trim();
    const goodLines = lines.filter((l) => l.resourceId && Number(l.quantity) > 0);
    if (!name || goodLines.length === 0) {
      setError('Pick a customer and add at least one item with quantity.');
      return;
    }
    for (const l of goodLines) {
      const r = resources.find((x) => x.id === l.resourceId);
      const mrpProblem = lineMrpIssue(r, l.unit || r?.unit || '', Number(l.rate) || 0);
      if (mrpProblem) {
        setError(mrpProblem);
        return;
      }
    }
    setSaving(true);
    try {
      await onSubmit({
        ...(customerId ? { customerId } : {}),
        customerName: name,
        quoteDate,
        ...(validUntil.trim() ? { validUntil: validUntil.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        lines: goodLines.map((l) => ({
          resourceId: l.resourceId,
          quantity: Number(l.quantity),
          unit: l.unit || 'no',
          rate: Number(l.rate) || 0,
          gstRate: Number(l.gstRate) || 0,
        })),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create quote');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <Sheet
      visible={open}
      title={eventLightingCopy ? 'New Event / Client Quote' : 'New Quote'}
      subtitle={
        eventLightingCopy
          ? 'Draft → Send → Accept → Convert to Sales Order. Item rates and event requirements are itemized below.'
          : 'Draft → Send → Accept → Convert to Sales Order. Add line items and rates below.'
      }
      saving={saving}
      onClose={onClose}
      fullScreen
    >
      <Select
        label="Check Stock Availability from Warehouse / Store"
        value={locationId || undefined}
        options={(warehouses ?? []).map((w: Warehouse) => ({
          title: `${w.name}${w.isDefault ? ' (Default Store)' : ''}${w.code ? ` · ${w.code}` : ''}`,
          value: w.id,
        }))}
        onChange={(v) => {
          if (!v) return;
          applyFulfillmentWarehouseChange(v, locationId, setLocationId, setLines, () => setError(''));
        }}
        placeholder="Select Warehouse"
        helper="Changing warehouse clears line items so stock checks match the selected store."
      />
      <Select
        label="Customer / Client"
        value={customerId || undefined}
        options={customerOptions}
        clearable
        onChange={(v) => {
          setCustomerId(v ?? '');
          if (!v) return;
          const c = (customers ?? []).find((x) => x.id === v);
          if (c) setCustomerName(c.name);
        }}
        placeholder="Pick from parties"
        helper="Clear to type a walk-in name. Prices follow the party's role."
      />
      <Input
        label="Customer / Client name"
        value={customerId ? (selectedParty?.name ?? customerName) : customerName}
        onChangeText={setCustomerName}
        editable={!customerId}
        placeholder="Walk-in / not in master"
        helper={
          customerId
            ? selectedParty?.buyerRole === 'DISTRIBUTOR'
              ? `Distributor prices for ${selectedParty?.name ?? 'this party'}. Clear party above to type a walk-in name.`
              : `Customer prices for ${selectedParty?.name ?? 'this party'}. Clear party above to type a walk-in name.`
            : 'No party selected — customer prices apply.'
        }
      />
      <FormRow>
        <DateField label="Quote date" value={quoteDate} onChange={setQuoteDate} fullWidth />
        <DateField
          label="Valid until"
          value={validUntil}
          onChange={setValidUntil}
          minimumDate={quoteDate || undefined}
          placeholder="Optional"
          clearable
          fullWidth
        />
      </FormRow>
      <Input
        label={
          eventLightingCopy
            ? 'Event / Occasion / Reference (e.g. Wedding Stage Lighting Setup)'
            : 'Reference / notes (optional)'
        }
        value={notes}
        onChangeText={setNotes}
        multiline
      />
      <LineEditor
        key={locationId || 'warehouse'}
        lines={lines}
        setLines={setLines}
        rateOverrides={effectiveRates}
        locationId={locationId}
        warehouseName={selectedWarehouse?.name}
        buyerRole={buyerRole}
        priceHint={
          buyerRole === 'DISTRIBUTOR'
            ? `Selling ₹ is the distributor price for ${selectedParty?.name ?? 'this party'}.`
            : 'Selling ₹ is the customer price. Select a distributor to switch.'
        }
      />
      {error ? <Text className="text-sm text-danger mt-2">{error}</Text> : null}
      <View className="flex-row gap-2 mt-4 mb-4">
        <Button label="Cancel" variant="secondary" className="flex-1" disabled={saving} onPress={onClose} />
        <Button
          label={saving ? 'Saving…' : eventLightingCopy ? 'Create event quote' : 'Create quote'}
          variant="accent"
          className="flex-1"
          loading={saving}
          onPress={submit}
        />
      </View>
    </Sheet>
  );
}

/* ── Dispatch a draft challan (warehouse picker, Phase 8.6) ────────── */

export function DispatchChallanSheet({
  open,
  dcNumber,
  onClose,
  onDispatch,
}: {
  open: boolean;
  dcNumber: string | null;
  onClose: () => void;
  onDispatch: (locationId?: string) => Promise<void>;
}) {
  const { data: warehouses } = useWarehouses();
  const [locationId, setLocationId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setLocationId('');
    setError('');
    setSaving(false);
  }, [open]);
  useEffect(() => {
    if (!open || locationId) return;
    const id = defaultWarehouseId(warehouses);
    if (id) setLocationId(id);
  }, [open, warehouses, locationId]);

  if (!open) return null;

  return (
    <Sheet
      visible={open}
      title={`Dispatch ${dcNumber ?? 'challan'}`}
      subtitle="Stock moves OUT from the selected warehouse for all challan lines."
      fullScreen
      saving={saving}
      onClose={onClose}
    >
      <Select
        label="Dispatch from Warehouse / Store"
        value={locationId || undefined}
        onChange={(v) => setLocationId(v ?? '')}
        options={(warehouses ?? []).map((w: Warehouse) => ({
          title: `${w.name}${w.isDefault ? ' (Default Store)' : ''}${w.code ? ` · ${w.code}` : ''}`,
          value: w.id,
        }))}
        placeholder="Select Warehouse"
      />
      {error ? <Text className="text-sm text-danger mt-2">{error}</Text> : null}
      <View className="flex-row flex-wrap gap-2 mt-4 mb-4">
        <Button label="Cancel" variant="secondary" className="flex-1 min-w-[120px]" disabled={saving} onPress={onClose} />
        <Button
          label={saving ? 'Dispatching…' : 'Dispatch (stock OUT)'}
          variant="accent"
          className="flex-1 min-w-[140px]"
          loading={saving}
          onPress={() => {
            void (async () => {
              setSaving(true);
              setError('');
              try {
                await onDispatch(locationId || undefined);
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Could not dispatch');
              } finally {
                setSaving(false);
              }
            })();
          }}
        />
      </View>
    </Sheet>
  );
}

/* ── Delivery Challan Pre-Invoice Return (On-Site / Buffer Return) ── */

export function ChallanReturnModal({
  open,
  challan,
  onClose,
  onSubmit,
}: {
  open: boolean;
  challan: DeliveryChallan | null;
  onClose: () => void;
  onSubmit: (input: {
    lines: Array<{ resourceId: string; quantity: number; reason?: string; returnKind?: 'GOOD' | 'DAMAGED' }>;
    locationId?: string;
  }) => Promise<void>;
}) {
  const { isPhone } = useViewport();
  const { data: warehouses } = useWarehouses();
  const { data: resourceData } = useResources({ enabled: open });
  const resources: Array<{ id: string; name: string; unit: string; barcode?: string | null; sku?: string | null }> =
    Array.isArray(resourceData) ? resourceData : (resourceData?.data ?? []);

  const [locationId, setLocationId] = useState('');
  const [reason, setReason] = useState('Unconsumed site buffer return');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [scanBuffer, setScanBuffer] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanToast, setScanToast] = useState('');

  useEffect(() => {
    if (open && challan) {
      setLocationId('');
      setReason('Unconsumed site buffer return');
      setLines(
        challan.lines.map((l: { resourceId: string; rate?: string | number; unit?: string }) => ({
          key: newKey(),
          resourceId: l.resourceId,
          quantity: '',
          rate: String(l.rate ?? 0),
          gstRate: '18',
          unit: l.unit || 'no',
          returnKind: 'GOOD',
        })),
      );
      setError('');
      setScanBuffer('');
      setScanToast('');
    }
  }, [open, challan]);

  const handleBarcodeScan = (code: string) => {
    const trimmed = code.trim().toLowerCase();
    if (!trimmed || !challan) return;
    setError('');
    setScanToast('');

    const catalogMatch = resources.find(
      (r) =>
        r.barcode?.toLowerCase() === trimmed ||
        r.sku?.toLowerCase() === trimmed ||
        r.name.toLowerCase().includes(trimmed),
    );

    if (!catalogMatch) {
      setError(`No item found matching "${code.trim()}".`);
      return;
    }

    const dcLine = challan.lines.find((l: { resourceId: string }) => l.resourceId === catalogMatch.id);
    if (!dcLine) {
      setError(
        `Item "${catalogMatch.name}" was not dispatched on Delivery Challan ${challan.dcNumber}. Only items on this challan can be returned.`,
      );
      return;
    }

    const maxDispatched = Number(dcLine.quantity);

    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.resourceId === catalogMatch.id);
      if (existingIdx >= 0) {
        const current = prev[existingIdx];
        const currQty = Number(current.quantity) || 0;
        const nextQty = Math.min(currQty + 1, maxDispatched);
        if (nextQty === currQty && currQty >= maxDispatched) {
          setError(`Max return limit (${maxDispatched} ${dcLine.unit}) reached for "${catalogMatch.name}".`);
          return prev;
        }
        const updated = [...prev];
        updated[existingIdx] = { ...current, quantity: String(nextQty) };
        return updated;
      }
      return [
        ...prev,
        {
          key: newKey(),
          resourceId: catalogMatch.id,
          quantity: '1',
          unit: dcLine.unit || 'no',
          rate: String(dcLine.rate ?? 0),
          gstRate: '18',
          returnKind: 'GOOD',
        },
      ];
    });

    setScanToast(`Scanned: ${catalogMatch.name}`);
    setScanBuffer('');
  };

  useClearErrorOnChange(error, () => setError(''), [locationId, reason, lines]);

  const submit = async () => {
    setError('');
    if (!challan) return;
    const returnItems = lines.filter((l) => l.resourceId && Number(l.quantity) > 0);
    if (returnItems.length === 0) {
      setError('Enter return quantities for at least one item.');
      return;
    }

    // Validate quantities against dispatched lines
    for (const item of returnItems) {
      const dcLine = challan.lines.find((l: { resourceId: string }) => l.resourceId === item.resourceId);
      if (!dcLine) {
        setError(`Item is not on challan ${challan.dcNumber}.`);
        return;
      }
      if (Number(item.quantity) > Number(dcLine.quantity)) {
        setError(`Cannot return ${item.quantity} ${item.unit} of "${dcLine.itemName}"; only ${dcLine.quantity} was dispatched.`);
        return;
      }
    }

    setSaving(true);
    try {
      await onSubmit({
        locationId: locationId || undefined,
        lines: returnItems.map((l) => ({
          resourceId: l.resourceId,
          quantity: Number(l.quantity),
          reason: reason.trim() || undefined,
          returnKind: l.returnKind,
        })),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record return');
    } finally {
      setSaving(false);
    }
  };

  if (!open || !challan) return null;

  return (
    <Sheet
      visible={open}
      title={`Return on Challan ${challan.dcNumber}`}
      subtitle={`Customer: ${challan.customerName}. Good items immediately restock to warehouse (Stock IN). Final invoice will bill the net accepted quantity.`}
      fullScreen
      saving={saving}
      onClose={onClose}
    >
      {/* Scanner Bar */}
      <View className="bg-primary/5 rounded-xl border border-primary/20 p-3 mb-3">
        <View className="flex-row items-center justify-between mb-2">
          <View className="flex-row items-center gap-1.5">
            <Ionicons name="barcode-outline" size={18} color="#0284c7" />
            <Text className="text-xs font-bold text-primary uppercase tracking-wide">Scan Returned Item</Text>
          </View>
          <Pressable
            onPress={() => setScannerOpen(true)}
            className="flex-row items-center gap-1 bg-primary px-2.5 py-1 rounded-md active:opacity-80"
          >
            <Ionicons name="camera-outline" size={14} color="#ffffff" />
            <Text className="text-xs font-semibold text-white">Camera Scan</Text>
          </Pressable>
        </View>
        <View className="flex-row gap-2">
          <View className="flex-1">
            <TextInput
              value={scanBuffer}
              onChangeText={setScanBuffer}
              onSubmitEditing={() => handleBarcodeScan(scanBuffer)}
              placeholder="Scan barcode / SKU on challan..."
              placeholderTextColor="#94a3b8"
              className="bg-card text-text border border-border rounded-lg px-3 py-2 text-sm"
              returnKeyType="search"
            />
          </View>
          <Button
            label="Lookup"
            size="sm"
            variant="secondary"
            onPress={() => handleBarcodeScan(scanBuffer)}
            disabled={!scanBuffer.trim()}
          />
        </View>
        {scanToast ? (
          <View className="flex-row items-center gap-1.5 mt-2 bg-success/10 border border-success/20 px-2.5 py-1.5 rounded-md">
            <Ionicons name="checkmark-circle" size={14} color="#16a34a" />
            <Text className="text-xs text-success font-medium flex-1">{scanToast}</Text>
          </View>
        ) : null}
      </View>

      <Select
        label="Restock into warehouse (optional)"
        value={locationId || undefined}
        onChange={(v) => setLocationId(v ?? '')}
        options={(warehouses ?? []).map((w: Warehouse) => ({ title: w.name, value: w.id }))}
        placeholder="Company default warehouse"
      />

      <Input label="Return Reason" value={reason} onChangeText={setReason} placeholder="e.g. Unconsumed site buffer, rejected finish" />

      <Text className="text-xs font-bold text-muted uppercase mt-3 mb-1">Items Dispatched on Challan</Text>
      <View className="gap-2">
        {challan.lines.map((dcL: { id: string; resourceId: string; itemName: string; unit: string; quantity: string | number }) => {
          const lineState = lines.find((l) => l.resourceId === dcL.resourceId);
          const returnQty = lineState?.quantity ?? '';
          const returnKind = lineState?.returnKind ?? 'GOOD';

          return (
            <View key={dcL.id} className="bg-surface rounded-xl border border-border p-3">
              <View className="flex-row items-center justify-between mb-1">
                <Text className="text-sm font-semibold text-text flex-1">{dcL.itemName}</Text>
                <Text className="text-xs text-muted">Dispatched: {dcL.quantity} {dcL.unit}</Text>
              </View>
              <View className="flex-row items-center gap-2 mt-2">
                <View className="flex-1">
                  <Input
                    label={`Return Qty (${dcL.unit})`}
                    value={returnQty}
                    onChangeText={(val) => {
                      setLines((prev) =>
                        prev.map((l) => (l.resourceId === dcL.resourceId ? { ...l, quantity: val } : l)),
                      );
                    }}
                    placeholder={`Max ${dcL.quantity}`}
                    keyboardType="numeric"
                  />
                </View>
                <View className="flex-row gap-1 pt-4">
                  {(['GOOD', 'DAMAGED'] as const).map((k) => {
                    const active = returnKind === k;
                    return (
                      <Pressable
                        key={k}
                        onPress={() => {
                          setLines((prev) =>
                            prev.map((l) => (l.resourceId === dcL.resourceId ? { ...l, returnKind: k } : l)),
                          );
                        }}
                        className={`px-2.5 py-1.5 rounded-lg border ${active ? 'bg-primary border-primary' : 'bg-card border-border'}`}
                      >
                        <Text className={`text-xs font-medium ${active ? 'text-white' : 'text-muted'}`}>
                          {k === 'GOOD' ? 'Restock' : 'Damaged'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>
          );
        })}
      </View>

      {error ? (
        <View className="flex-row items-center gap-1.5 mt-3 p-2 bg-danger/10 border border-danger/20 rounded-lg">
          <Ionicons name="alert-circle" size={16} color="#dc2626" />
          <Text className="text-xs text-danger font-medium flex-1">{error}</Text>
        </View>
      ) : null}

      <View className="flex-row gap-2 mt-4 mb-4">
        <Button label="Cancel" variant="secondary" className="flex-1" disabled={saving} onPress={onClose} />
        <Button label={saving ? 'Restocking…' : 'Restock Returned Items (Stock IN)'} variant="accent" className="flex-1" loading={saving} onPress={submit} />
      </View>

      {scannerOpen ? (
        <BarcodeScannerOverlay
          open={scannerOpen}
          onClose={() => setScannerOpen(false)}
          onScanned={(code) => {
            setScannerOpen(false);
            handleBarcodeScan(code);
          }}
        />
      ) : null}
    </Sheet>
  );
}

/* ── Sales return (from a sent/paid invoice or quick scan) ────────── */
export function SalesReturnModal({
  open,
  projectId,
  onClose,
  onSubmit,
}: {
  open: boolean;
  projectId: string;
  onClose: () => void;
  onSubmit: (input: {
    invoiceId: string;
    returnDate: string;
    reason?: string;
    lines: Array<{
      resourceId: string;
      quantity: number;
      unit: string;
      rate: number;
      gstRate?: number;
      returnKind: 'GOOD' | 'DAMAGED';
    }>;
  }) => Promise<void>;
}) {
  const { data: invoices } = useInvoices(projectId);
  const { data: resourceData } = useResources({ enabled: open });
  const resources: Array<{ id: string; name: string; unit: string; barcode?: string | null; sku?: string | null }> =
    Array.isArray(resourceData) ? resourceData : (resourceData?.data ?? []);

  const [invoiceId, setInvoiceId] = useState('');
  const [returnDate, setReturnDate] = useState(todayDateOnly());
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [scanBuffer, setScanBuffer] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanToast, setScanToast] = useState('');

  const validateScan = useValidateReturnScan();
  // List endpoint omits lineItems — load detail after pick so we only show invoiced SKUs.
  const { data: invoiceDetail, isLoading: invoiceDetailLoading } = useInvoice(invoiceId);

  useEffect(() => {
    if (open) {
      setInvoiceId('');
      setReturnDate(todayDateOnly());
      setReason('');
      setLines([emptyDraftLine()]);
      setError('');
      setScanBuffer('');
      setScanToast('');
    }
  }, [open]);

  useClearErrorOnChange(error, () => setError(''), [invoiceId, returnDate, reason, lines]);

  const invoiceOptions = useMemo(
    () =>
      (invoices ?? [])
        .filter((i: { status: string }) => ['SENT', 'PAID', 'OVERDUE'].includes(i.status))
        .map((i: { id: string; invoiceNumber: string; clientName: string; status: string }) => ({
          title: `${i.invoiceNumber} · ${i.clientName} · ${i.status}`,
          value: i.id,
        })),
    [invoices],
  );

  const invoiceLines = useMemo(() => {
    const items: InvoiceLineItem[] = invoiceDetail?.lineItems ?? [];
    return items.filter(
      (l: InvoiceLineItem): l is InvoiceLineItem & { resourceId: string } => Boolean(l.resourceId),
    );
  }, [invoiceDetail]);

  const invoiceResourceIds = useMemo(
    () => invoiceLines.map((l: InvoiceLineItem & { resourceId: string }) => l.resourceId),
    [invoiceLines],
  );

  const qtyCapByResourceId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const l of invoiceLines) {
      map[l.resourceId] = (map[l.resourceId] ?? 0) + Number(l.quantity);
    }
    return map;
  }, [invoiceLines]);

  // Seed return lines from the filed invoice (rates/units/GST; qty blank until user fills).
  useEffect(() => {
    if (!invoiceId || !invoiceDetail || invoiceDetail.id !== invoiceId) return;
    const linked = (invoiceDetail.lineItems ?? []).filter(
      (l: InvoiceLineItem): l is InvoiceLineItem & { resourceId: string } => Boolean(l.resourceId),
    );
    if (linked.length === 0) {
      setLines([emptyDraftLine()]);
      return;
    }
    setLines(
      linked.map((l: InvoiceLineItem & { resourceId: string }) => ({
        key: newKey(),
        resourceId: l.resourceId,
        quantity: '',
        rate: String(l.rate ?? 0),
        gstRate: String(l.gstRate ?? 18),
        unit: l.unit || 'no',
        returnKind: 'GOOD' as const,
      })),
    );
  }, [invoiceId, invoiceDetail?.id]);

  // Handle barcode / fast scan
  const handleBarcodeScan = async (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    setError('');
    setScanToast('');

    try {
      const result = await validateScan.mutateAsync({
        barcode: trimmed,
        invoiceId: invoiceId || undefined,
      });

      if (!result.isValidDispatch || result.matchingLines.length === 0) {
        setError(`"${result.resource.name}" was not found in dispatches.`);
        return;
      }

      // If an invoice was already chosen, only allow items on that invoice.
      if (invoiceId) {
        const onInvoice = invoiceResourceIds.includes(result.resource.id);
        if (!onInvoice) {
          setError(
            `Item "${result.resource.name}" was not found on invoice ${invoiceDetail?.invoiceNumber ?? ''}. Only invoiced items can be returned.`,
          );
          return;
        }
      }

      // Auto-lock invoice if not chosen yet (scan API only matches filed invoices).
      if (!invoiceId && result.matchingLines.length > 0) {
        setInvoiceId(result.matchingLines[0].invoiceId);
      }

      const match = result.matchingLines[0];
      const cap =
        qtyCapByResourceId[result.resource.id] != null
          ? Math.min(qtyCapByResourceId[result.resource.id], result.maxReturnable)
          : result.maxReturnable;
      setLines((prev) => {
        const clean = prev.filter((l) => l.resourceId);
        const existingIdx = clean.findIndex((l) => l.resourceId === result.resource.id);
        if (existingIdx >= 0) {
          const current = clean[existingIdx];
          const currQty = Number(current.quantity) || 0;
          const nextQty = Math.min(currQty + 1, cap);
          if (nextQty === currQty && currQty >= cap) {
            setError(`Max returnable (${cap} ${result.resource.unit}) reached for "${result.resource.name}".`);
            return clean;
          }
          const updated = [...clean];
          updated[existingIdx] = { ...current, quantity: String(nextQty) };
          return updated;
        }

        const initQty = Math.min(1, cap);
        return [
          ...clean,
          {
            key: newKey(),
            resourceId: result.resource.id,
            quantity: String(initQty),
            unit: result.resource.unit || 'no',
            rate: String(match.rate),
            gstRate: String(match.gstRate ?? 18),
            returnKind: 'GOOD',
          },
        ];
      });

      setScanToast(`Scanned: ${result.resource.name} (${match.invoiceNumber})`);
      setScanBuffer('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Item verification failed');
    }
  };

  // Hardware scanner key listener on Web
  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof window === 'undefined') return;
    let buffer = '';
    let lastKeyTime = Date.now();

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return;
      const now = Date.now();
      if (now - lastKeyTime > 100) buffer = '';
      lastKeyTime = now;
      if (e.key === 'Enter') {
        if (buffer.length >= 2) {
          void handleBarcodeScan(buffer);
          buffer = '';
        }
      } else if (e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, invoiceId]);

  const submit = async () => {
    setError('');
    if (!invoiceId) {
      setError('Pick a sent / paid invoice or scan an item to link the return.');
      return;
    }
    if (invoiceResourceIds.length === 0 && !invoiceDetailLoading) {
      setError('This invoice has no catalog-linked lines to return.');
      return;
    }
    const goodLines = lines.filter((l) => l.resourceId && Number(l.quantity) > 0);
    if (goodLines.length === 0) {
      setError('Add at least one returned item with quantity.');
      return;
    }
    for (const l of goodLines) {
      if (!invoiceResourceIds.includes(l.resourceId)) {
        setError('Only items from the selected invoice can be returned.');
        return;
      }
      const cap = qtyCapByResourceId[l.resourceId];
      if (cap != null && Number(l.quantity) > cap + 1e-9) {
        const name = resources.find((r) => r.id === l.resourceId)?.name ?? 'Item';
        setError(`Return qty for "${name}" cannot exceed invoiced ${cap} ${l.unit || ''}.`.trim());
        return;
      }
    }
    setSaving(true);
    try {
      await onSubmit({
        invoiceId,
        returnDate,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        lines: goodLines.map((l) => ({
          resourceId: l.resourceId,
          quantity: Number(l.quantity),
          unit: l.unit || 'no',
          rate: Number(l.rate) || 0,
          gstRate: Number(l.gstRate) || 0,
          returnKind: l.returnKind,
        })),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create return');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <Sheet
      visible={open}
      title="New sales return"
      subtitle="Only sent / paid invoices. Items and rates come from that invoice. Good restocks; damaged scraps. Creates a credit note."
      fullScreen
      saving={saving}
      onClose={onClose}
    >
      {/* Fast POS Barcode Scanner Section */}
      <View className="bg-primary/5 rounded-xl border border-primary/20 p-3 mb-3">
        <View className="flex-row items-center justify-between mb-2">
          <View className="flex-row items-center gap-1.5">
            <Ionicons name="barcode-outline" size={18} color="#0284c7" />
            <Text className="text-xs font-bold text-primary uppercase tracking-wide">POS Scan & Match</Text>
          </View>
          <Pressable
            onPress={() => setScannerOpen(true)}
            className="flex-row items-center gap-1 bg-primary px-2.5 py-1 rounded-md active:opacity-80"
          >
            <Ionicons name="camera-outline" size={14} color="#ffffff" />
            <Text className="text-xs font-semibold text-white">Camera Scan</Text>
          </Pressable>
        </View>
        <View className="flex-row gap-2">
          <View className="flex-1">
            <TextInput
              value={scanBuffer}
              onChangeText={setScanBuffer}
              onSubmitEditing={() => handleBarcodeScan(scanBuffer)}
              placeholder="Scan barcode / enter SKU..."
              placeholderTextColor="#94a3b8"
              className="bg-card text-text border border-border rounded-lg px-3 py-2 text-sm"
              returnKeyType="search"
            />
          </View>
          <Button
            label="Lookup"
            size="sm"
            variant="secondary"
            onPress={() => handleBarcodeScan(scanBuffer)}
            disabled={!scanBuffer.trim()}
          />
        </View>
        {scanToast ? (
          <View className="flex-row items-center gap-1.5 mt-2 bg-success/10 border border-success/20 px-2.5 py-1.5 rounded-md">
            <Ionicons name="checkmark-circle" size={14} color="#16a34a" />
            <Text className="text-xs text-success font-medium flex-1">{scanToast}</Text>
          </View>
        ) : null}
      </View>

      <Select
        label="Target Tax Invoice"
        value={invoiceId || undefined}
        options={invoiceOptions}
        onChange={(v) => {
          setInvoiceId(v ?? '');
          setLines([emptyDraftLine()]);
          setError('');
        }}
        placeholder="Select sent / paid / overdue invoice"
      />
      {invoiceId && invoiceDetailLoading ? (
        <Text className="text-xs text-muted mt-1 mb-2">Loading invoice lines…</Text>
      ) : null}
      {invoiceId && !invoiceDetailLoading && invoiceLines.length > 0 ? (
        <Text className="text-xs text-muted mt-1 mb-2">
          Invoiced: {invoiceLines.map((l) => `${l.description} × ${l.quantity} ${l.unit}`).join(', ')}
        </Text>
      ) : null}
      {invoiceId && !invoiceDetailLoading && invoiceLines.length === 0 ? (
        <Text className="text-xs text-warning mt-1 mb-2">
          This invoice has no catalog-linked lines. Only items linked to the catalog can be returned here.
        </Text>
      ) : null}

      <FormRow className="mt-1">
        <DateField label="Return date" value={returnDate} onChange={setReturnDate} fullWidth />
        <Input label="Reason (optional)" value={reason} onChangeText={setReason} placeholder="e.g. excess return, defective" />
      </FormRow>

      <LineEditor
        lines={lines}
        setLines={setLines}
        showKind
        allowedResourceIds={invoiceId ? invoiceResourceIds : undefined}
        qtyCapByResourceId={invoiceId ? qtyCapByResourceId : undefined}
        priceHint={
          invoiceId
            ? 'Only items from this invoice. Qty cannot exceed invoiced quantity.'
            : 'Pick a filed invoice first, then set return quantities.'
        }
      />

      {error ? (
        <View className="flex-row items-center gap-1.5 mt-3 p-2 bg-danger/10 border border-danger/20 rounded-lg">
          <Ionicons name="alert-circle" size={16} color="#dc2626" />
          <Text className="text-xs text-danger font-medium flex-1">{error}</Text>
        </View>
      ) : null}

      <View className="flex-row gap-2 mt-4 mb-4">
        <Button label="Cancel" variant="secondary" className="flex-1" disabled={saving} onPress={onClose} />
        <Button label={saving ? 'Saving…' : 'Record return & credit note'} variant="accent" className="flex-1" loading={saving} onPress={submit} />
      </View>

      {scannerOpen ? (
        <BarcodeScannerOverlay
          open={scannerOpen}
          onClose={() => setScannerOpen(false)}
          onScanned={(code) => {
            setScannerOpen(false);
            void handleBarcodeScan(code);
          }}
        />
      ) : null}
    </Sheet>
  );
}

/* ── Purchase return (from a bill or fast SKU match) ─────────────── */

export function PurchaseReturnModal({
  open,
  projectId,
  onClose,
  onSubmit,
}: {
  open: boolean;
  projectId: string;
  onClose: () => void;
  onSubmit: (input: {
    billId: string;
    returnDate: string;
    reason?: string;
    lines: Array<{ resourceId: string; quantity: number; unit: string; rate: number; gstRate?: number }>;
  }) => Promise<void>;
}) {
  const { data: bills } = useBills(projectId);
  const { data: resourceData } = useResources({ enabled: open });
  const resources: Array<{ id: string; name: string; unit: string; barcode?: string | null; sku?: string | null; rate?: number | string | null; gstRate?: number | string | null }> =
    Array.isArray(resourceData) ? resourceData : (resourceData?.data ?? []);

  const [billId, setBillId] = useState('');
  const [returnDate, setReturnDate] = useState(todayDateOnly());
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [scanBuffer, setScanBuffer] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanToast, setScanToast] = useState('');

  const { data: billDetail, isLoading: billDetailLoading } = useBill(billId);

  useEffect(() => {
    if (open) {
      setBillId('');
      setReturnDate(todayDateOnly());
      setReason('');
      setLines([emptyDraftLine()]);
      setError('');
      setScanBuffer('');
      setScanToast('');
    }
  }, [open]);

  useClearErrorOnChange(error, () => setError(''), [billId, returnDate, reason, lines]);

  const billOptions = useMemo(
    () =>
      (bills ?? [])
        .filter((b: { status: string }) => ['APPROVED', 'PAID'].includes(b.status))
        .map((b: { id: string; billNumber: string; vendorName: string; status: string }) => ({
          title: `${b.billNumber} · ${b.vendorName} · ${b.status}`,
          value: b.id,
        })),
    [bills],
  );

  const billLines = useMemo(() => {
    const items: BillLineItem[] = billDetail?.lines ?? [];
    return items.filter(
      (l: BillLineItem): l is BillLineItem & { resourceId: string } => Boolean(l.resourceId),
    );
  }, [billDetail]);

  const billResourceIds = useMemo(
    () => billLines.map((l: BillLineItem & { resourceId: string }) => l.resourceId),
    [billLines],
  );

  const qtyCapByResourceId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const l of billLines) {
      map[l.resourceId] = (map[l.resourceId] ?? 0) + Number(l.quantity);
    }
    return map;
  }, [billLines]);

  useEffect(() => {
    if (!billId || !billDetail || billDetail.id !== billId) return;
    const linked = (billDetail.lines ?? []).filter(
      (l: BillLineItem): l is BillLineItem & { resourceId: string } => Boolean(l.resourceId),
    );
    if (linked.length === 0) {
      setLines([emptyDraftLine()]);
      return;
    }
    setLines(
      linked.map((l: BillLineItem & { resourceId: string }) => ({
        key: newKey(),
        resourceId: l.resourceId,
        quantity: '',
        rate: String(l.rate ?? 0),
        gstRate: String(l.gstRate ?? 18),
        unit: l.unit || 'no',
        returnKind: 'GOOD' as const,
      })),
    );
  }, [billId, billDetail?.id]);

  const handleBarcodeScan = (code: string) => {
    const trimmed = code.trim().toLowerCase();
    if (!trimmed) return;
    setError('');
    setScanToast('');

    if (!billId) {
      setError('Pick an approved / paid vendor bill first.');
      return;
    }

    const match = resources.find(
      (r) =>
        r.barcode?.toLowerCase() === trimmed ||
        r.sku?.toLowerCase() === trimmed ||
        r.name.toLowerCase().includes(trimmed),
    );

    if (!match) {
      setError(`No catalog item found matching "${code.trim()}".`);
      return;
    }

    if (!billResourceIds.includes(match.id)) {
      setError(`Item "${match.name}" is not on this vendor bill. Only billed items can be returned.`);
      return;
    }

    const cap = qtyCapByResourceId[match.id] ?? Number.POSITIVE_INFINITY;

    setLines((prev) => {
      const clean = prev.filter((l) => l.resourceId);
      const existingIdx = clean.findIndex((l) => l.resourceId === match.id);
      if (existingIdx >= 0) {
        const current = clean[existingIdx];
        const currQty = Number(current.quantity) || 0;
        const nextQty = Math.min(currQty + 1, cap);
        if (nextQty === currQty) {
          setError(`Max returnable (${cap} ${match.unit}) reached for "${match.name}".`);
          return clean;
        }
        const updated = [...clean];
        updated[existingIdx] = { ...current, quantity: String(nextQty) };
        return updated;
      }

      const billLine = billLines.find((l) => l.resourceId === match.id);
      return [
        ...clean,
        {
          key: newKey(),
          resourceId: match.id,
          quantity: '1',
          unit: billLine?.unit || match.unit || 'no',
          rate: billLine != null ? String(billLine.rate) : match.rate != null ? String(match.rate) : '',
          gstRate: billLine?.gstRate != null ? String(billLine.gstRate) : match.gstRate != null ? String(match.gstRate) : '18',
          returnKind: 'GOOD',
        },
      ];
    });

    setScanToast(`Scanned: ${match.name}`);
    setScanBuffer('');
  };

  const submit = async () => {
    setError('');
    if (!billId) {
      setError('Pick a vendor bill to return goods against.');
      return;
    }
    if (billResourceIds.length === 0 && !billDetailLoading) {
      setError('This bill has no catalog-linked lines to return.');
      return;
    }
    const goodLines = lines.filter((l) => l.resourceId && Number(l.quantity) > 0);
    if (goodLines.length === 0) {
      setError('Add at least one returned item with quantity.');
      return;
    }
    for (const l of goodLines) {
      if (!billResourceIds.includes(l.resourceId)) {
        setError('Only items from the selected vendor bill can be returned.');
        return;
      }
      const cap = qtyCapByResourceId[l.resourceId];
      if (cap != null && Number(l.quantity) > cap + 1e-9) {
        const name = resources.find((r) => r.id === l.resourceId)?.name ?? 'Item';
        setError(`Return qty for "${name}" cannot exceed billed ${cap} ${l.unit || ''}.`.trim());
        return;
      }
    }
    setSaving(true);
    try {
      await onSubmit({
        billId,
        returnDate,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        lines: goodLines.map((l) => ({
          resourceId: l.resourceId,
          quantity: Number(l.quantity),
          unit: l.unit || 'no',
          rate: Number(l.rate) || 0,
          gstRate: Number(l.gstRate) || 0,
        })),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create return');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <Sheet
      visible={open}
      title="New purchase return"
      subtitle="Only approved / paid bills. Items come from that bill. Stock OUT + draft debit note."
      fullScreen
      saving={saving}
      onClose={onClose}
    >
      {/* Fast Barcode / SKU Scanner Section */}
      <View className="bg-primary/5 rounded-xl border border-primary/20 p-3 mb-3">
        <View className="flex-row items-center justify-between mb-2">
          <View className="flex-row items-center gap-1.5">
            <Ionicons name="barcode-outline" size={18} color="#0284c7" />
            <Text className="text-xs font-bold text-primary uppercase tracking-wide">Barcode / SKU Scanner</Text>
          </View>
          <Pressable
            onPress={() => setScannerOpen(true)}
            className="flex-row items-center gap-1 bg-primary px-2.5 py-1 rounded-md active:opacity-80"
          >
            <Ionicons name="camera-outline" size={14} color="#ffffff" />
            <Text className="text-xs font-semibold text-white">Camera Scan</Text>
          </Pressable>
        </View>
        <View className="flex-row gap-2">
          <View className="flex-1">
            <TextInput
              value={scanBuffer}
              onChangeText={setScanBuffer}
              onSubmitEditing={() => handleBarcodeScan(scanBuffer)}
              placeholder="Scan barcode / enter SKU / product name..."
              placeholderTextColor="#94a3b8"
              className="bg-card text-text border border-border rounded-lg px-3 py-2 text-sm"
              returnKeyType="search"
            />
          </View>
          <Button
            label="Lookup"
            size="sm"
            variant="secondary"
            onPress={() => handleBarcodeScan(scanBuffer)}
            disabled={!scanBuffer.trim()}
          />
        </View>
        {scanToast ? (
          <View className="flex-row items-center gap-1.5 mt-2 bg-success/10 border border-success/20 px-2.5 py-1.5 rounded-md">
            <Ionicons name="checkmark-circle" size={14} color="#16a34a" />
            <Text className="text-xs text-success font-medium flex-1">{scanToast}</Text>
          </View>
        ) : null}
      </View>

      <Select
        label="Vendor Bill"
        value={billId || undefined}
        options={billOptions}
        onChange={(v) => {
          setBillId(v ?? '');
          setLines([emptyDraftLine()]);
          setError('');
        }}
        placeholder="Select approved / paid vendor bill"
      />
      {billId && billDetailLoading ? (
        <Text className="text-xs text-muted mt-1 mb-2">Loading bill lines…</Text>
      ) : null}
      {billId && !billDetailLoading && billLines.length > 0 ? (
        <Text className="text-xs text-muted mt-1 mb-2">
          Billed: {billLines.map((l) => `${l.description} × ${l.quantity} ${l.unit}`).join(', ')}
        </Text>
      ) : null}
      {billId && !billDetailLoading && billLines.length === 0 ? (
        <Text className="text-xs text-warning mt-1 mb-2">
          This bill has no catalog-linked lines. Only items linked to the catalog can be returned here.
        </Text>
      ) : null}
      <FormRow className="mt-1">
        <DateField label="Return date" value={returnDate} onChange={setReturnDate} fullWidth />
        <Input label="Reason (optional)" value={reason} onChangeText={setReason} placeholder="e.g. transit damage, rejected spec" />
      </FormRow>

      <LineEditor
        lines={lines}
        setLines={setLines}
        allowedResourceIds={billId ? billResourceIds : undefined}
        qtyCapByResourceId={billId ? qtyCapByResourceId : undefined}
        priceHint={
          billId
            ? 'Only items from this bill. Qty cannot exceed billed quantity.'
            : 'Pick an approved / paid bill first, then set return quantities.'
        }
      />

      {error ? (
        <View className="flex-row items-center gap-1.5 mt-3 p-2 bg-danger/10 border border-danger/20 rounded-lg">
          <Ionicons name="alert-circle" size={16} color="#dc2626" />
          <Text className="text-xs text-danger font-medium flex-1">{error}</Text>
        </View>
      ) : null}

      <View className="flex-row gap-2 mt-4 mb-4">
        <Button label="Cancel" variant="secondary" className="flex-1" disabled={saving} onPress={onClose} />
        <Button label={saving ? 'Saving…' : 'Record return & debit note'} variant="accent" className="flex-1" loading={saving} onPress={submit} />
      </View>

      {scannerOpen ? (
        <BarcodeScannerOverlay
          open={scannerOpen}
          onClose={() => setScannerOpen(false)}
          onScanned={(code) => {
            setScannerOpen(false);
            handleBarcodeScan(code);
          }}
        />
      ) : null}
    </Sheet>
  );
}

