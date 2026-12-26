/**
 * Inventory shell - Stock home.
 *
 * Stock summary for the tenant's default STORE project. Tap an item for history.
 * Supports manual stock issue (OUT) with selling price → draft sales invoice.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  RefreshControl,
  Pressable,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, EmptyState, LoadingSkeleton, Input, Select, toast, BusyOverlay } from '@/components/ui';
import { useAuthStore } from '@/stores/auth.store';
import { useViewport } from '@/hooks/useViewport';
import { useRouter } from 'expo-router';
import { getInventoryLabel, getInventoryLabelMode, hasInventoryFeature, type SubscriptionPlanKey } from '@buildflow/shared';
import { AdjustStockModal, OpeningStockModal, MultiIssueStockModal } from '@/components/inventory/StockModals';
import { CheckoutCart } from '@/components/inventory/CheckoutCart';
import {
  inventoryInvoiceDetailHref,
  inventoryMaterialsHref,
  inventorySalesHref,
  inventoryStockItemHref,
} from '@/utils/navigation-paths';
import { useCreateScheduledSale } from '@/services/sales.queries';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
import {
  inventorySearchHint,
  useInventoryServerSearch,
} from '@/hooks/useInventoryServerSearch';
import { useWarehouses, useBarcodeLookup, type Warehouse } from '@/services/warehouse.queries';
import DashboardCards, { KiranaKpiCards } from '@/components/inventory/DashboardCards';
import AnomalyStrip from '@/components/inventory/AnomalyStrip';
import { BarcodeScannerOverlay } from '@/components/inventory/BarcodeScannerOverlay';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { InventoryPageHeader } from '@/components/inventory/InventoryPageHeader';
import { StockHero, formatHeroMoney } from '@/components/inventory/StockHero';
import { StockRow } from '@/components/inventory/StockRow';
import { InventoryScreenList } from '@/components/inventory/InventoryScreenList';
import { useInventoryDashboard } from '@/services/inventory-analytics.queries';
import { useExpirySummary } from '@/services/expansion.queries';
import {
  useStockBalancesLite,
  useStockSummaryInfinite,
  STOCK_SUMMARY_PAGE_SIZE,
  useIssueStock,
  useConfirmCheckoutMailroomSale,
  useAdjustStock,
  useImportOpeningStock,
  expansionKeys,
  type StockBalanceLiteRow,
  type StockSummaryRow,
} from '@/services/expansion.queries';
import { isEnterpriseImSurface } from '@/constants/enterprise-surface';
import { COLORS } from '@/constants';

/** Shared desktop stock-table column widths (header + rows must match). */
const STOCK_COL = {
  name: { flexGrow: 2.4, flexShrink: 1, flexBasis: 0, minWidth: 148, marginRight: 8 } satisfies ViewStyle,
  balance: { flexGrow: 0.85, flexShrink: 0, flexBasis: 0, minWidth: 72 } satisfies ViewStyle,
  money: { flexGrow: 1, flexShrink: 0, flexBasis: 0, minWidth: 84 } satisfies ViewStyle,
  actions: { flexGrow: 1.45, flexShrink: 0, flexBasis: 0, minWidth: 168 } satisfies ViewStyle,
} as const;

function StockColumnLabels() {
  return (
    <View className="flex-row items-center py-3 px-4" style={{ backgroundColor: COLORS.surface }}>
      <Text style={STOCK_COL.name} className="text-[11px] font-bold text-muted uppercase">
        Name
      </Text>
      <Text
        style={STOCK_COL.balance}
        className="text-[11px] font-bold text-muted uppercase text-right"
      >
        Balance
      </Text>
      <Text style={STOCK_COL.money} className="text-[11px] font-bold text-muted uppercase text-right">
        Cost
      </Text>
      <Text style={STOCK_COL.money} className="text-[11px] font-bold text-muted uppercase text-right">
        Sell
      </Text>
      <Text style={STOCK_COL.money} className="text-[11px] font-bold text-muted uppercase text-right">
        WAC
      </Text>
      <Text style={STOCK_COL.money} className="text-[11px] font-bold text-muted uppercase text-right">
        Value
      </Text>
      <Text
        style={STOCK_COL.actions}
        className="text-[11px] font-bold text-muted uppercase text-right"
      >
        Actions
      </Text>
    </View>
  );
}


async function bufferUntil(
  run: () => Promise<unknown>,
  predicate: () => boolean,
  timeoutMs = 12000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await run();
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  await run();
  return predicate();
}

export default function InventoryStockScreen() {
  const user = useAuthStore((s) => s.user);
  const router = useRouter();
  const qc = useQueryClient();
  const { isDesktop, isPhone } = useViewport();
  const projectId = user?.defaultProjectId ?? '';

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 3.1): multi-warehouse - the stock
  // home shows one warehouse at a time (default = company default location).
  const multiWarehouseEnabled = hasInventoryFeature(
    (user?.subscriptionPlan ?? 'INVENTORY') as SubscriptionPlanKey,
    'multi_warehouse',
  );
  const barcodeEnabled = hasInventoryFeature(
    (user?.subscriptionPlan ?? 'INVENTORY') as SubscriptionPlanKey,
    'barcode',
  );
  // INVENTORY_KIRANA_RETAIL_WHOLESALE & HORIZONTAL PARITY:
  // POS counter checkout cart is enabled for all inventory plans
  // (Kirana, Electronics, Hardware, Retail, Wholesale, etc.).
  const posCheckoutEnabled = hasInventoryFeature(
    (user?.subscriptionPlan ?? 'INVENTORY') as SubscriptionPlanKey,
    'pos_checkout',
  );
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.4): Kirana-vertical KPI row.
  const kiranaVertical = user?.inventoryVertical === 'RETAILER';
  const { data: warehouses }: { data?: Warehouse[] } = useWarehouses();
  const [selectedLocationId, setSelectedLocationId] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!selectedLocationId && warehouses && warehouses.length > 0) {
      const def = warehouses.find((w) => w.isDefault);
      setSelectedLocationId(def?.id ?? warehouses[0].id);
    }
  }, [warehouses, selectedLocationId]);

  const [stockSearch, setStockSearch] = useState('');
  const {
    apiSearchQuery,
    isSearchBelowMin,
    isSearchReloading,
  } = useInventoryServerSearch(stockSearch);
  const stockSearchHint = inventorySearchHint(stockSearch, isSearchBelowMin, isSearchReloading);
  const { query: paramQuery } = useInventoryListFilters();
  useEffect(() => {
    if (paramQuery) setStockSearch(paramQuery);
  }, [paramQuery]);

  const [issueOpen, setIssueOpen] = useState(false);
  /** When opened from a row CTA, prefill the multi sheet with this one material. */
  const [issueInitialResourceId, setIssueInitialResourceId] = useState<string | null>(null);
  const [buffering, setBuffering] = useState(false);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  /** Desktop: pin column labels under chrome after the hero scrolls away. */
  const [preColsHeight, setPreColsHeight] = useState(0);
  const [colsHeight, setColsHeight] = useState(44);
  const [colsPinned, setColsPinned] = useState(false);
  const isSearchActive = apiSearchQuery.length > 0;

  // Camera Scan (or paste of a full barcode into search after scan) → API lookup → item detail.
  const [barcodeQuery, setBarcodeQuery] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const barcodeLookup = useBarcodeLookup(barcodeQuery);
  useEffect(() => {
    if (barcodeLookup.data) {
      const id = barcodeLookup.data.id;
      const name = barcodeLookup.data.name;
      setBarcodeQuery('');
      toast.success(`${name} found`);
      router.push(inventoryStockItemHref(id, selectedLocationId) as never);
    }
  }, [barcodeLookup.data, router, selectedLocationId]);
  useEffect(() => {
    if (barcodeQuery && barcodeLookup.isError) {
      setBarcodeQuery('');
      toast.error('No item found with this barcode');
    }
  }, [barcodeQuery, barcodeLookup.isError]);

  const enterpriseImCheckout = isEnterpriseImSurface();
  const issueStock = useIssueStock(projectId);
  const confirmCheckoutMailroom = useConfirmCheckoutMailroomSale(projectId);
  const createScheduledSale = useCreateScheduledSale();
  const adjustStock = useAdjustStock();
  const importOpening = useImportOpeningStock();
  const [adjustRow, setAdjustRow] = useState<StockSummaryRow | null>(null);
  const [openingOpen, setOpeningOpen] = useState(false);
  // Phase 1.3/1.4 flags - shipped for INVENTORY this pass.
  const stockAdjustEnabled = hasInventoryFeature(
    (user?.subscriptionPlan ?? 'INVENTORY') as SubscriptionPlanKey,
    'stock_adjustments',
  );

  const {
    data: stockSummaryInfinite,
    isLoading: stockListLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch: refetchStockList,
    isError,
    error,
  } = useStockSummaryInfinite(projectId, {
    locationId: selectedLocationId,
    search: apiSearchQuery,
    limit: STOCK_SUMMARY_PAGE_SIZE,
    enabled: !!projectId && !isSearchReloading,
  });
  const { data: expiry, refetch: refetchExpiry } = useExpirySummary();

  const catalogTotal = stockSummaryInfinite?.pages[0]?.meta.total ?? 0;
  const totalOnHandUnits = stockSummaryInfinite?.pages[0]?.meta.totalOnHandUnits;
  const hasLoadedPages = (stockSummaryInfinite?.pages.length ?? 0) > 0;
  const isLoading = !!projectId && stockListLoading && !hasLoadedPages;

  const stockListRows = useMemo(() => {
    if (isSearchReloading) return [];
    return stockSummaryInfinite?.pages.flatMap((p) => p.data) ?? [];
  }, [stockSummaryInfinite, isSearchReloading]);

  const checkoutBalancesNeeded = issueOpen || !!adjustRow || buffering || openingOpen;
  const { data: balancesLite, refetch: refetchBalances } = useStockBalancesLite(projectId, {
    locationId: selectedLocationId,
    enabled: checkoutBalancesNeeded,
  });

  const checkoutStockRows = useMemo((): StockSummaryRow[] => {
    const byId = new Map(stockListRows.map((r) => [r.resourceId, r]));
    if (!balancesLite?.length) return stockListRows;
    return balancesLite.map((lite: StockBalanceLiteRow) => {
      const row = byId.get(lite.resourceId);
      if (row) return row;
      return {
        resourceId: lite.resourceId,
        name: 'Item',
        unit: '—',
        catalogRate: 0,
        received: 0,
        issued: 0,
        balance: Number(lite.balance) || 0,
        reorderPoint: Number(lite.reorderPoint) || 0,
        nextExpiryAt: lite.nextExpiryAt,
      };
    });
  }, [balancesLite, stockListRows]);

  const rowByResourceId = useMemo(() => {
    const map = new Map<string, StockSummaryRow>();
    for (const r of stockListRows) map.set(r.resourceId, r);
    for (const r of checkoutStockRows) {
      if (!map.has(r.resourceId)) map.set(r.resourceId, r);
    }
    return map;
  }, [stockListRows, checkoutStockRows]);

  const totals = useMemo(
    () => ({
      items: catalogTotal,
      onHand: totalOnHandUnits ?? 0,
    }),
    [catalogTotal, totalOnHandUnits],
  );

  /** Checkout stays available when the catalog has items (delivery-later may skip stock). */
  const hasIssuableStock = catalogTotal > 0;

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 0): profile-based wording.
  const labelMode = getInventoryLabelMode(user?.inventoryProfile ?? null);
  const itemLabel = getInventoryLabel('item', labelMode);

  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.3): shared counter-sale submit
  // handler used by BOTH the POS checkout cart (Kirana) and the legacy multi
  // issue modal (non-Kirana). After commit: buffer until balances settle,
  // toast (incl. server FEFO lot allocations), invalidate stock/sales/invoices
  // (expiry + dashboard handled by useIssueStock.onSuccess), then open the
  // draft invoice when one was auto-created.
  const handleCounterSale = async (input: {
    lines: Array<{
      resourceId: string;
      quantity: number;
      unit?: string;
      unitPrice?: number;
      batchCode?: string;
    }>;
    customerId?: string;
    customerName?: string;
    customerPhone?: string;
    customerAddress?: string;
    notes?: string;
    allowExpired?: boolean;
    taxMode?: 'GST' | 'NON_GST';
    cgstRate?: number | null;
    sgstRate?: number | null;
    /** "Delivery will be later": schedule an order instead of issuing stock now. */
    delivery?: {
      date: string;
      advanceAmount?: number;
      advanceMethod?: 'CASH' | 'UPI' | 'BANK';
    };
  }) => {
    if (input.delivery) {
      await handleScheduledSale({ ...input, delivery: input.delivery });
      return;
    }
    if (enterpriseImCheckout) {
      try {
        const result = await confirmCheckoutMailroom.mutateAsync({
          ...input,
          ...(selectedLocationId ? { locationId: selectedLocationId } : {}),
        });
        const names = input.lines
          .map((l) => {
            const row = rowByResourceId.get(l.resourceId);
            return `${row?.name ?? 'Item'} ${l.quantity} ${l.unit ?? row?.unit ?? ''}`;
          })
          .join(', ');
        toast.success(
          `Order ${result.soNumber} queued for dispatch · ${names.trim()}${result.draftInvoiceId ? ' · draft invoice saved' : ''}`,
        );
        setIssueOpen(false);
        setIssueInitialResourceId(null);
        router.push('/inventory/mailroom?stage=to_be_dispatched' as never);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not confirm for dispatch');
        throw e;
      }
      return;
    }
    const prevBalances = new Map<string, number>();
    for (const l of input.lines) {
      const row = rowByResourceId.get(l.resourceId);
      prevBalances.set(l.resourceId, row ? Number(row.balance) : 0);
    }
    setBuffering(true);
    try {
      const result = await issueStock.mutateAsync({
        ...input,
        ...(selectedLocationId ? { locationId: selectedLocationId } : {}),
      });
      // Prefer server-reported on-hand after issue (already in base units).
      const expectedOnHand = new Map(
        result.lines.map((l) => [l.resourceId, Number(l.quantityOnHand)]),
      );
      await bufferUntil(
        async () => {
          await refetchStockList();
          await refetchBalances();
          await qc.refetchQueries({ queryKey: ['invoices', 'list', projectId] });
          await qc.refetchQueries({ queryKey: ['transactions', 'sales-orders'] });
        },
        () => {
          const rows =
            (qc.getQueryData([
              ...expansionKeys.stockBalancesLite(projectId),
              selectedLocationId ?? 'all',
            ]) as StockBalanceLiteRow[] | undefined) ?? [];
          const balanceById = new Map(rows.map((r) => [r.resourceId, Number(r.balance) || 0]));
          return input.lines.every((l) => {
            const onHand = balanceById.get(l.resourceId);
            if (onHand == null) return false;
            const expected = expectedOnHand.get(l.resourceId);
            if (expected != null) {
              return onHand <= expected + 0.001;
            }
            const prev = prevBalances.get(l.resourceId) ?? 0;
            return onHand <= prev - l.quantity + 0.001;
          });
        },
      );
      const names = result.lines
        .map((l) => `${l.resourceName} ${l.quantityIssued} ${l.unit}`)
        .join(', ');
      // 11.3.5: server-side FEFO lot allocations - warnings/feedback only.
      const lotSummary = result.lines
        .filter((l) => l.allocations && l.allocations.length > 0)
        .map((l) => l.allocations!.map((a) => `${a.batchCode}×${a.quantity}`).join(', '))
        .join(' · ');
      toast.success(
        result.draftInvoiceId
          ? `Issued ${names} · counter sale on Sales · draft invoice created${lotSummary ? ` · from batch ${lotSummary}` : ''}`
          : `Issued ${names}${lotSummary ? ` · from batch ${lotSummary}` : ''}`,
      );
      setIssueOpen(false);
      setIssueInitialResourceId(null);
      if (result.draftInvoiceId) {
        router.push(
          inventoryInvoiceDetailHref(result.draftInvoiceId, '/inventory') as never,
        );
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Issue failed');
      throw e;
    } finally {
      setBuffering(false);
    }
  };
  // Checkout with "Delivery will be later": no stock moves now; an order + invoice
  // are created for the chosen day and show up on Sales > Schedule.
  const handleScheduledSale = async (input: {
    lines: Array<{ resourceId: string; quantity: number; unit?: string; unitPrice?: number }>;
    customerId?: string;
    customerName?: string;
    customerPhone?: string;
    customerAddress?: string;
    notes?: string;
    taxMode?: 'GST' | 'NON_GST';
    cgstRate?: number | null;
    sgstRate?: number | null;
    delivery: { date: string; advanceAmount?: number; advanceMethod?: 'CASH' | 'UPI' | 'BANK' };
  }) => {
    try {
      const result = await createScheduledSale.mutateAsync({
        lines: input.lines,
        customerId: input.customerId,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        customerAddress: input.customerAddress,
        notes: input.notes,
        taxMode: input.taxMode,
        cgstRate: input.cgstRate,
        sgstRate: input.sgstRate,
        deliveryDate: input.delivery.date,
        advanceAmount: input.delivery.advanceAmount,
        advanceMethod: input.delivery.advanceMethod,
      });
      toast.success(
        `Order ${result.soNumber} scheduled for ${result.expectedDelivery ?? input.delivery.date}` +
          (result.advancePaid > 0 ? ` · advance ₹${result.advancePaid.toFixed(2)} received` : ''),
      );
      setIssueOpen(false);
      setIssueInitialResourceId(null);
      router.push(
        inventorySalesHref({ tab: 'schedule', focus: result.expectedDelivery ?? input.delivery.date }) as never,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not schedule the order');
    }
  };
  const itemPluralLabel = getInventoryLabel('item_plural', labelMode);
  const { translate } = useInventoryLanguage();
  const localizedItemsLabel =
    itemPluralLabel === 'Materials'
      ? translate('inventory.materials', 'Materials')
      : itemPluralLabel === 'Items'
        ? translate('inventory.items', 'Items')
        : itemPluralLabel;

  const { data: dashboard } = useInventoryDashboard();
  const [overviewOpen, setOverviewOpen] = useState(false);

  const warehouseName =
    warehouses?.find((w) => w.id === selectedLocationId)?.name ??
    (multiWarehouseEnabled
      ? translate('inventory.stock.allStores', 'All stores')
      : translate('inventory.stock.oneStore', '1 store'));

  const heroPrimaryLabel = kiranaVertical
    ? translate('inventory.stock.counterSalesToday', 'Counter sales today')
    : translate('inventory.stock.inventoryValue', 'Inventory value');
  const heroPrimaryValue = kiranaVertical
    ? formatHeroMoney(dashboard?.salesToday)
    : formatHeroMoney(dashboard?.inventoryValue);

  const attentionParts: string[] = [];
  if ((dashboard?.lowStockCount ?? 0) > 0) {
    attentionParts.push(`${dashboard!.lowStockCount} low stock`);
  }
  if (kiranaVertical && expiry && expiry['0_30'] > 0) {
    attentionParts.push(`${Math.round(expiry['0_30'])} expiring soon`);
  }
  const attentionLabel = attentionParts.length ? attentionParts.join(' · ') : null;

  const onRefresh = () => {
    setPullRefreshing(true);
    void Promise.all([refetchStockList(), refetchExpiry()]).finally(() => setPullRefreshing(false));
  };

  const checkoutLabel = posCheckoutEnabled
    ? translate('inventory.stock.checkout', 'Checkout')
    : translate('inventory.stock.bulkIssue', 'Bulk issue');

  /** Warehouse only - search + Scan live in the sticky search row (no Find button). */
  const filtersBlock = multiWarehouseEnabled ? (
    <View className={isPhone ? 'mb-3' : undefined}>
      <Select
        label={translate('inventory.stock.warehouse', 'Warehouse')}
        value={selectedLocationId}
        options={(warehouses ?? []).map((w) => ({ title: `${w.name}${w.isDefault ? ' (default)' : ''}`, value: w.id }))}
        onChange={(v) => v && setSelectedLocationId(v)}
        placeholder={translate('inventory.stock.allStores', 'All stores')}
      />
    </View>
  ) : null;

  const listHeader = (
    <View className="pb-2">
      <View onLayout={(e) => setPreColsHeight(e.nativeEvent.layout.height)}>
        {isPhone ? filtersBlock : null}

        <StockHero
          companyName={user?.companyName}
          warehouseLabel={warehouseName}
          primaryLabel={heroPrimaryLabel}
          primaryValue={heroPrimaryValue}
          supportLeft={{
            label: localizedItemsLabel,
            value: String(totals.items),
          }}
          supportRight={{
            label: translate('inventory.stock.onHand', 'On hand'),
            value: String(totals.onHand),
          }}
          attentionLabel={attentionLabel}
          onAttentionPress={attentionLabel ? () => setOverviewOpen(true) : undefined}
        />

        <AnomalyStrip />

        <Pressable
          onPress={() => setOverviewOpen((v) => !v)}
          className="mb-2 flex-row items-center justify-between py-1"
        >
          <Text className="text-xs font-semibold text-muted uppercase tracking-wide">
            {overviewOpen
              ? translate('inventory.stock.hideOverview', 'Hide overview')
              : translate('inventory.stock.showOverview', 'Show overview')}
          </Text>
          <Text className="text-xs font-bold text-primary">{overviewOpen ? '−' : '+'}</Text>
        </Pressable>
        {overviewOpen ? (
          <View className="mb-3">
            {kiranaVertical ? <KiranaKpiCards /> : <DashboardCards />}
          </View>
        ) : null}

        <Text className="text-sm font-bold text-text mt-3 mb-2">
          {translate('inventory.stock.summary', 'Stock summary')}
        </Text>
      </View>

      {isDesktop && stockListRows.length > 0 ? (
        colsPinned ? (
          <View style={{ height: colsHeight }} />
        ) : (
          <View onLayout={(e) => setColsHeight(e.nativeEvent.layout.height)}>
            <StockColumnLabels />
          </View>
        )
      ) : null}
    </View>
  );

  const onStockScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!isDesktop || stockListRows.length === 0) return;
    const y = e.nativeEvent.contentOffset.y;
    const next = y >= Math.max(0, preColsHeight - 1);
    setColsPinned((prev) => (prev === next ? prev : next));
  };

  const pageChrome = (
    <View
      style={{
        backgroundColor: COLORS.surface,
        zIndex: 40,
        elevation: 8,
      }}
    >
      <InventoryPageHeader
        title={translate('inventory.stock.title', 'Stock')}
        subtitle={
          isPhone
            ? undefined
            : [
                user?.companyName,
                multiWarehouseEnabled
                  ? warehouses?.find((w) => w.id === selectedLocationId)?.name ??
                    translate('inventory.stock.allStores', 'All stores')
                  : translate('inventory.stock.oneStore', '1 store'),
              ]
                .filter(Boolean)
                .join(' · ')
        }
        primaryLabel={checkoutLabel}
        primaryDisabled={buffering || !hasIssuableStock}
        onPrimary={() => {
          setIssueInitialResourceId(null);
          setIssueOpen(true);
        }}
        secondaryLabel={isPhone ? undefined : localizedItemsLabel}
        onSecondary={
          isPhone
            ? undefined
            : () => router.push(inventoryMaterialsHref({ q: stockSearch.trim() || undefined }) as never)
        }
        tertiaryLabel={
          !isPhone && stockAdjustEnabled
            ? translate('inventory.stock.importOpening', 'Import opening stock')
            : undefined
        }
        onTertiary={
          !isPhone && stockAdjustEnabled ? () => setOpeningOpen(true) : undefined
        }
        tertiaryDisabled={buffering}
      />

      {!isPhone && multiWarehouseEnabled ? (
        <View className="px-4 pb-3 shrink-0">{filtersBlock}</View>
      ) : null}

      <View className="px-4 pb-2">
        <View className="flex-row items-center gap-2">
          <View className="flex-1 min-w-0">
            <Input
              label=""
              compact
              fullWidth
              accessibilityLabel={`Search ${localizedItemsLabel.toLowerCase()}`}
              value={stockSearch}
              onChangeText={setStockSearch}
              autoCapitalize="none"
              placeholder={translate(
                'inventory.stock.searchPlaceholder',
                `Search ${localizedItemsLabel.toLowerCase()} (name, SKU, barcode)…`,
              )}
            />
          </View>
          {barcodeEnabled ? (
            <Button
              label={translate('inventory.stock.scan', 'Scan')}
              variant="secondary"
              size="sm"
              disabled={buffering}
              onPress={() => setScannerOpen(true)}
            />
          ) : null}
        </View>
        {stockSearchHint ? (
          <Text className="text-xs text-muted mt-1">{stockSearchHint}</Text>
        ) : null}
        {isPhone ? (
          <View className="flex-row flex-wrap gap-2 mt-2">
            <Button
              label={localizedItemsLabel}
              variant="ghost"
              size="sm"
              disabled={buffering}
              onPress={() =>
                router.push(inventoryMaterialsHref({ q: stockSearch.trim() || undefined }) as never)
              }
            />
            {stockAdjustEnabled ? (
              <Button
                label={translate('inventory.stock.importOpening', 'Import opening')}
                variant="ghost"
                size="sm"
                disabled={buffering}
                onPress={() => setOpeningOpen(true)}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );

  return (
    <View className="flex-1 bg-surface min-h-0">
      <BusyOverlay
        visible={buffering}
        title={translate('inventory.stock.title', 'Stock')}
        subtitle="Please wait until stock and the sale refresh. Do not tap again."
      />

      <InventoryScreenList
        className="flex-1"
        style={{ flex: 1, minHeight: 0 }}
        chrome={pageChrome}
        stickySubheader={
          isDesktop && colsPinned && stockListRows.length > 0 ? (
            <View style={{ paddingHorizontal: 24 }}>
              <StockColumnLabels />
            </View>
          ) : null
        }
        data={isLoading ? [] : stockListRows}
        keyExtractor={(item) => item.resourceId}
        onScroll={onStockScroll}
        scrollEventThrottle={16}
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage && !isSearchReloading) void fetchNextPage();
        }}
        onEndReachedThreshold={0.35}
        refreshControl={
          <RefreshControl
            // User pull-to-refresh; no background stock polling.
            refreshing={pullRefreshing}
            onRefresh={onRefresh}
            tintColor="#1E3A5F"
          />
        }
        listHeader={listHeader}
          renderItem={({ item }) => {
            const isLowStock =
              item.reorderPoint != null &&
              Number(item.reorderPoint) > 0 &&
              Number(item.balance) < Number(item.reorderPoint);
            if (isDesktop) {
              const rowIssueLabel = posCheckoutEnabled
                ? translate('inventory.stock.checkoutRow', 'Checkout')
                : translate('inventory.stock.issue', 'Issue');
              // Card-style rows (same spacing language as Items list) for every inventory vertical.
              return (
                <Pressable
                  disabled={buffering}
                  onPress={() =>
                    router.push(inventoryStockItemHref(item.resourceId, selectedLocationId) as never)
                  }
                  className="mb-2 flex-row items-center rounded-xl border border-border bg-card px-4 py-4 active:bg-primary/5"
                >
                  <View style={STOCK_COL.name} className="min-w-0 pr-2">
                    <Text className="text-sm font-semibold text-text" numberOfLines={1}>
                      {item.name}
                    </Text>
                    <View className="flex-row items-center gap-1.5 mt-1 flex-wrap">
                      <Text className="text-[11px] text-muted">{item.unit}</Text>
                      {item.sku ? (
                        <Text className="text-[11px] text-muted">· SKU {item.sku}</Text>
                      ) : null}
                      {isLowStock ? (
                        <Badge color="danger" label={`Low (reorder ${Number(item.reorderPoint)})`} />
                      ) : null}
                    </View>
                  </View>
                  <Text
                    style={STOCK_COL.balance}
                    className="text-sm font-bold text-primary text-right"
                  >
                    {item.balance}
                  </Text>
                  <Text style={STOCK_COL.money} className="text-xs text-muted text-right">
                    {item.costPrice != null && Number(item.costPrice) > 0
                      ? `₹${Number(item.costPrice).toFixed(2)}`
                      : '-'}
                  </Text>
                  <Text style={STOCK_COL.money} className="text-xs text-muted text-right">
                    {Number(item.catalogRate) > 0
                      ? `₹${Number(item.catalogRate).toFixed(2)}`
                      : '-'}
                  </Text>
                  <Text style={STOCK_COL.money} className="text-xs text-muted text-right">
                    {Number(item.unitCost) > 0 ? `₹${Number(item.unitCost).toFixed(2)}` : '-'}
                  </Text>
                  <Text style={STOCK_COL.money} className="text-sm text-text text-right">
                    {Number(item.inventoryValue) > 0
                      ? `₹${Number(item.inventoryValue).toFixed(2)}`
                      : '-'}
                  </Text>
                  <View style={STOCK_COL.actions} className="flex-row flex-wrap justify-end gap-2 pl-2">
                    <Button
                      label={rowIssueLabel}
                      size="sm"
                      variant="secondary"
                      disabled={buffering || Number(item.balance) <= 0}
                      onPress={() => {
                        setIssueInitialResourceId(item.resourceId);
                        setIssueOpen(true);
                      }}
                    />
                    {stockAdjustEnabled ? (
                      <Button
                        label={translate('inventory.stock.adjust', 'Adjust')}
                        size="sm"
                        variant="secondary"
                        disabled={buffering}
                        onPress={() => setAdjustRow(item)}
                      />
                    ) : null}
                  </View>
                </Pressable>
              );
            }
            return (
              <StockRow
                name={item.name}
                unit={item.unit}
                balance={item.balance}
                sellRate={Number(item.catalogRate) || 0}
                sku={item.sku}
                isLowStock={isLowStock}
                reorderPoint={item.reorderPoint}
                primaryLabel={
                  posCheckoutEnabled
                    ? translate('inventory.stock.checkoutRow', 'Checkout')
                    : translate('inventory.stock.issue', 'Issue')
                }
                disabled={buffering}
                onPress={() =>
                  router.push(inventoryStockItemHref(item.resourceId, selectedLocationId) as never)
                }
                onPrimary={() => {
                  setIssueInitialResourceId(item.resourceId);
                  setIssueOpen(true);
                }}
                onAdjust={stockAdjustEnabled ? () => setAdjustRow(item) : undefined}
              />
            );
          }}
          ListEmptyComponent={
            isLoading ? (
              <View className="gap-3">
                {[1, 2, 3].map((i) => (
                  <LoadingSkeleton key={i} className="rounded-xl h-16" />
                ))}
              </View>
            ) : isError ? (
              <EmptyState
                title="Could not load stock"
                description={error instanceof Error ? error.message : 'Check your connection and try again.'}
              />
            ) : isSearchReloading ? (
              <View className="gap-3">
                {[1, 2, 3].map((i) => (
                  <LoadingSkeleton key={i} className="rounded-xl h-16" />
                ))}
              </View>
            ) : isSearchActive ? (
              <EmptyState
                title="No items match"
                description={`No ${localizedItemsLabel.toLowerCase()} match “${apiSearchQuery}”. Try a name, SKU, barcode or unit.`}
              />
            ) : (
              <EmptyState
                title="No stock yet"
                description={`Add ${localizedItemsLabel.toLowerCase()}, create a purchase order, and record a GRN to bring stock in. Then ${posCheckoutEnabled ? 'checkout' : 'issue'} when you sell.`}
              />
            )
          }
          contentContainerStyle={{
            paddingHorizontal: isDesktop ? 24 : 16,
            paddingBottom: isPhone ? undefined : isDesktop ? 48 : 32,
            paddingTop: isDesktop ? 8 : 0,
            flexGrow: 1,
          }}
        />

      {posCheckoutEnabled ? (
        <CheckoutCart
          open={issueOpen}
          submitting={
            issueStock.isPending ||
            confirmCheckoutMailroom.isPending ||
            buffering ||
            createScheduledSale.isPending
          }
          rows={checkoutStockRows}
          itemLabel={itemLabel}
          initialResourceId={issueInitialResourceId}
          submitMode={enterpriseImCheckout ? 'mailroom' : 'issue'}
          onClose={() => {
            if (!buffering && !confirmCheckoutMailroom.isPending) {
              setIssueOpen(false);
              setIssueInitialResourceId(null);
            }
          }}
          onSubmit={handleCounterSale}
        />
      ) : (
        <MultiIssueStockModal
          open={issueOpen}
          submitting={issueStock.isPending || buffering}
          rows={checkoutStockRows}
          initialResourceId={issueInitialResourceId}
          itemLabel={itemLabel}
          onClose={() => {
            if (!buffering) {
              setIssueOpen(false);
              setIssueInitialResourceId(null);
            }
          }}
          onSubmit={handleCounterSale}
        />
      )}

      <AdjustStockModal
        row={adjustRow}
        open={!!adjustRow}
        onClose={() => {
          if (!buffering) setAdjustRow(null);
        }}
        onSubmit={async (input) => {
          setBuffering(true);
          try {
            const result = await adjustStock.mutateAsync({
              ...input,
              ...(selectedLocationId ? { locationId: selectedLocationId } : {}),
            });
            await refetchStockList();
            toast.success(
              `Adjusted ${result.resourceName} by ${result.delta > 0 ? '+' : ''}${result.delta} ${result.unit} ` +
                `(${result.reason.replace(/_/g, ' ').toLowerCase()}) · on hand ${result.quantityOnHand}`,
            );
            setAdjustRow(null);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Adjustment failed');
            throw e;
          } finally {
            setBuffering(false);
          }
        }}
      />

      <OpeningStockModal
        open={openingOpen}
        onClose={() => {
          if (!buffering) setOpeningOpen(false);
        }}
        onSubmit={async (lines) => {
          setBuffering(true);
          try {
            const result = await importOpening.mutateAsync({
              lines,
              ...(selectedLocationId ? { locationId: selectedLocationId } : {}),
            });
            await refetchStockList();
            toast.success(
              result.applied > 0
                ? `Opening stock applied to ${result.applied} item(s)` +
                    (result.missed > 0 ? ` · ${result.missed} not matched` : '')
                : 'No items matched - check names/SKUs',
            );
            setOpeningOpen(false);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Import failed');
            throw e;
          } finally {
            setBuffering(false);
          }
        }}
      />

      <BarcodeScannerOverlay
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanned={(code) => {
          setStockSearch(code);
          setBarcodeQuery(code);
          setScannerOpen(false);
          toast.success(`Scanned ${code} - finding item…`);
        }}
      />
    </View>
  );
}
