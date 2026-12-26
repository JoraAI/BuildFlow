/**
 * BuildFlow Inventory shell - Warehouse hub (INVENTORY_HORIZONTAL_PLATFORM Phase 3).
 *
 * Three sub-tabs:
 *   Locations - warehouse CRUD (create / edit / deactivate / set default).
 *   Transfers - stock transfer orders (dispatch = stock OUT, receive = stock IN).
 *   Counts    - stock counts / stocktake (approve writes STOCKTAKE adjustments).
 * Responsive: useViewport modals (phone bottom sheet, desktop max-w-lg).
 */
import React, { useMemo, useState } from 'react';
import { View, Text } from 'react-native';
import {
  Card,
  Badge,
  Button,
  EmptyState,
  LoadingSkeleton,
  toast,
  BusyOverlay,
  useBusy,
  type OverflowMenuItem,
} from '@/components/ui';
import { RowActionsMenu } from '@/components/inventory/RowActionsMenu';
import { confirmThenRun } from '@/utils/confirm';
import { useViewport } from '@/hooks/useViewport';
import { InventoryScreenList } from '@/components/inventory/InventoryScreenList';
import {
  useWarehouses,
  useCreateWarehouse,
  useUpdateWarehouse,
  useTransfers,
  useCreateTransfer,
  useTransferAction,
  useStockCounts,
  useCreateStockCount,
  useStockCountAction,
  type Warehouse,
  type TransferOrder,
  type StockCount,
} from '@/services/warehouse.queries';
import { WarehouseModal, TransferModal, CountModal } from '@/components/inventory/WarehouseModals';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { SegmentedTabsInline, type SegmentedTab } from '@/components/inventory/SegmentedTabs';
import { InventoryFilterBar } from '@/components/inventory/InventoryFilterBar';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
import { inventorySearchHint } from '@/hooks/useInventoryServerSearch';
import { useFocusedRow } from '@/hooks/useFocusedRow';
import { matchesStatus, matchesText } from '@/utils/inventory-filters';

type Tab = 'locations' | 'transfers' | 'counts';

const TABS: readonly SegmentedTab<Tab>[] = [
  { value: 'locations', label: 'Locations' },
  { value: 'transfers', label: 'Transfers' },
  { value: 'counts', label: 'Stock counts' },
];

/** Locations have no status column - ACTIVE/INACTIVE is derived from isActive. */
const STATUS_TABS: Record<Tab, readonly SegmentedTab<string>[]> = {
  locations: [
    { value: 'ALL', label: 'All' },
    { value: 'ACTIVE', label: 'Active' },
    { value: 'INACTIVE', label: 'Inactive' },
  ],
  transfers: [
    { value: 'ALL', label: 'All' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'IN_TRANSIT', label: 'In transit' },
    { value: 'RECEIVED', label: 'Received' },
    { value: 'CANCELLED', label: 'Cancelled' },
  ],
  counts: [
    { value: 'ALL', label: 'All' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'APPROVED', label: 'Approved' },
    { value: 'CANCELLED', label: 'Cancelled' },
  ],
};

const SEARCH_PLACEHOLDER: Record<Tab, string> = {
  locations: 'Search warehouse, code, address…',
  transfers: 'Search transfer #, route, item…',
  counts: 'Search count #, location, date…',
};

const STATUS_COLOR: Record<string, 'success' | 'warning' | 'neutral' | 'danger'> = {
  DRAFT: 'neutral',
  IN_TRANSIT: 'warning',
  RECEIVED: 'success',
  APPROVED: 'success',
  CANCELLED: 'danger',
};

export default function InventoryWarehouseScreen() {
  const { translate } = useInventoryLanguage();
  const { busy, run } = useBusy();
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop/tablet tables.
  const { isPhone, isTablet, isDesktop } = useViewport();
  const tableMode = isTablet || isDesktop;
  const filters = useInventoryListFilters({ defaultTab: 'locations' });
  const tab = (TABS.some((t) => t.value === filters.tab) ? filters.tab : 'locations') as Tab;
  const [whOpen, setWhOpen] = useState(false);
  const [editingWh, setEditingWh] = useState<Warehouse | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [countOpen, setCountOpen] = useState(false);

  const warehouses = useWarehouses();
  const createWh = useCreateWarehouse();
  const updateWh = useUpdateWarehouse();
  const transfers = useTransfers();
  const createTransfer = useCreateTransfer();
  const transferAction = useTransferAction();
  const counts = useStockCounts();
  const createCount = useCreateStockCount();
  const countAction = useStockCountAction();

  const headerLabel =
    tab === 'locations' ? 'New location'
    : tab === 'transfers' ? 'New transfer'
    : 'New count';
  const headerAction = () => {
    if (tab === 'locations') {
      setEditingWh(null);
      setWhOpen(true);
    } else if (tab === 'transfers') setTransferOpen(true);
    else setCountOpen(true);
  };

  const warehousePageActions = (): OverflowMenuItem[] => [
    {
      key: 'create',
      label: headerLabel,
      icon: 'add-circle-outline',
      tone: 'accent',
      onPress: headerAction,
    },
  ];

  const locationMenuItems = (item: Warehouse): OverflowMenuItem[] => {
    const items: OverflowMenuItem[] = [
      {
        key: 'edit',
        label: 'Edit',
        icon: 'create-outline',
        onPress: () => {
          setEditingWh(item);
          setWhOpen(true);
        },
      },
    ];
    if (!item.isDefault) {
      items.push({
        key: 'default',
        label: 'Set as default',
        icon: 'star-outline',
        onPress: () =>
          void run(async () => {
            await updateWh.mutateAsync({ id: item.id, isDefault: true });
            toast.success('Default warehouse updated');
          }),
      });
    }
    if (item.isActive && !item.isDefault) {
      items.push({
        key: 'deactivate',
        label: 'Deactivate',
        icon: 'ban-outline',
        tone: 'danger',
        onPress: () =>
          void confirmThenRun(
            'Deactivate this warehouse?',
            'It stays in history but can no longer receive stock.',
            () =>
              run(async () => {
                await updateWh.mutateAsync({ id: item.id, isActive: false });
                toast.success('Warehouse deactivated');
              }),
          ),
      });
    }
    return items;
  };

  const transferMenuItems = (item: TransferOrder): OverflowMenuItem[] => {
    const items: OverflowMenuItem[] = [];
    if (item.status === 'DRAFT') {
      items.push({
        key: 'dispatch',
        label: 'Dispatch (stock OUT)',
        icon: 'arrow-forward-outline',
        tone: 'accent',
        onPress: () =>
          void confirmThenRun(
            'Dispatch this transfer?',
            'Stock will leave the source warehouse.',
            () =>
              run(async () => {
                await transferAction.mutateAsync({ id: item.id, action: 'dispatch' });
                toast.success('Dispatched - stock moved OUT');
              }),
          ),
      });
      items.push({
        key: 'cancel',
        label: 'Cancel transfer',
        icon: 'close-circle-outline',
        tone: 'danger',
        onPress: () =>
          void run(async () => {
            await transferAction.mutateAsync({ id: item.id, action: 'cancel' });
            toast.info('Transfer cancelled');
          }),
      });
    }
    if (item.status === 'IN_TRANSIT') {
      items.push({
        key: 'receive',
        label: 'Receive (stock IN)',
        icon: 'download-outline',
        tone: 'accent',
        onPress: () =>
          void confirmThenRun(
            'Receive this transfer?',
            'Stock will land in the destination warehouse.',
            () =>
              run(async () => {
                await transferAction.mutateAsync({ id: item.id, action: 'receive' });
                toast.success('Received - stock landed at destination');
              }),
          ),
      });
    }
    return items;
  };

  const countMenuItems = (item: StockCount): OverflowMenuItem[] => {
    if (item.status !== 'DRAFT') return [];
    return [
      {
        key: 'approve',
        label: 'Approve (write adjustments)',
        icon: 'checkmark-circle-outline',
        tone: 'accent',
        onPress: () =>
          void confirmThenRun(
            'Approve this stock count?',
            'The counted quantities will be written as STOCKTAKE adjustments.',
            () =>
              run(async () => {
                await countAction.mutateAsync({ id: item.id, action: 'approve' });
                toast.success('Stock count approved');
              }),
          ),
      },
      {
        key: 'cancel',
        label: 'Cancel count',
        icon: 'close-circle-outline',
        tone: 'danger',
        onPress: () =>
          void run(async () => {
            await countAction.mutateAsync({ id: item.id, action: 'cancel' });
            toast.info('Count cancelled');
          }),
      },
    ];
  };

  const renderLocation = ({ item }: { item: Warehouse }) => {
    const skus = item.balances.filter((b) => Number(b.quantity) !== 0).length;
    // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop row.
    if (tableMode) {
      return (
        <View className={`mb-2 flex-row items-center rounded-xl border border-border bg-card px-4 py-4 ${focusedClassName(item.id)}`}>
          <View className="flex-[1.6] min-w-0 pr-2">
            <View className="flex-row items-center gap-2">
              <Text className="text-sm font-semibold text-text" numberOfLines={1}>{item.name}</Text>
              {item.isDefault ? <Badge color="accent" label="Default" /> : null}
            </View>
            <Text className="text-[11px] text-muted mt-0.5">{[item.code, item.address].filter(Boolean).join(' · ') || '-'}</Text>
          </View>
          <Text className="flex-1 text-sm text-text text-right">{skus} item(s)</Text>
          <View className="flex-1 items-end">
            <Badge color={item.isActive ? 'success' : 'danger'} label={item.isActive ? 'Active' : 'Inactive'} />
          </View>
          <View className="flex-[1.4] flex-row justify-end pl-2">
            <RowActionsMenu items={locationMenuItems(item)} title={item.name} />
          </View>
        </View>
      );
    }
    return (
      <Card className={`mb-2 p-4 ${focusedClassName(item.id)}`}>
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <View className="flex-row items-center gap-2 flex-wrap">
              <Text className="text-sm font-bold text-text">{item.name}</Text>
              {item.isDefault ? <Badge color="accent" label="Default" /> : null}
              {!item.isActive ? <Badge color="danger" label="Inactive" /> : null}
            </View>
            <Text className="text-xs text-muted mt-0.5">
              {[item.code, item.address].filter(Boolean).join(' · ') || 'No code / address'}
            </Text>
            <Text className="text-[11px] text-muted mt-0.5">{skus} item(s) with stock</Text>
          </View>
        </View>
        <View className="flex-row justify-end mt-3">
          <RowActionsMenu items={locationMenuItems(item)} title={item.name} />
        </View>
      </Card>
    );
  };
  const renderTransfer = ({ item }: { item: TransferOrder }) => {
    // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop row.
    if (tableMode) {
      return (
        <View className={`mb-2 flex-row items-center rounded-xl border border-border bg-card px-4 py-4 ${focusedClassName(item.id)}`}>
          <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.transferNumber}</Text>
          <Text className="flex-[1.6] text-sm text-text pr-2" numberOfLines={1}>
            {item.fromLocation.name} → {item.toLocation.name}
          </Text>
          <View className="flex-1">
            <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
          </View>
          <Text className="flex-1 text-sm text-muted text-right">{item.lines.length} line(s)</Text>
          <View className="flex-[1.6] flex-row justify-end pl-2">
            <RowActionsMenu items={transferMenuItems(item)} title={item.transferNumber} />
          </View>
        </View>
      );
    }
    return (
      <Card className={`mb-2 p-4 ${focusedClassName(item.id)}`}>
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1 min-w-0">
          <Text className="text-sm font-bold text-text">{item.transferNumber}</Text>
          <Text className="text-xs text-muted">
            {item.fromLocation.name} → {item.toLocation.name}
          </Text>
          <Text className="text-[11px] text-muted mt-0.5">
            {item.lines.length} line(s) · {item.lines.map((l) => `${l.itemName} ×${l.quantity}${l.unit}`).join(', ')}
          </Text>
        </View>
        <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
      </View>
      <View className="flex-row justify-end mt-3">
        <RowActionsMenu items={transferMenuItems(item)} title={item.transferNumber} />
      </View>
    </Card>
  );
  };

  const renderCount = ({ item }: { item: StockCount }) => {
    const variance = item.lines.reduce((s, l) => s + Math.abs(Number(l.variance)), 0);
    // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop row.
    if (tableMode) {
      return (
        <View className={`mb-2 flex-row items-center rounded-xl border border-border bg-card px-4 py-4 ${focusedClassName(item.id)}`}>
          <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.countNumber}</Text>
          <Text className="flex-[1.4] text-sm text-text pr-2" numberOfLines={1}>{item.location.name}</Text>
          <Text className="flex-1 text-sm text-muted">{item.countDate}</Text>
          <View className="flex-1">
            <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
          </View>
          <Text className="flex-1 text-sm text-text text-right">
            {variance > 0 ? `variance ${variance.toFixed(2)}` : 'no variance'}
          </Text>
          <View className="flex-[1.4] flex-row justify-end pl-2">
            <RowActionsMenu items={countMenuItems(item)} title={item.countNumber} />
          </View>
        </View>
      );
    }
    return (
      <Card className={`mb-2 p-4 ${focusedClassName(item.id)}`}>
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className="text-sm font-bold text-text">{item.countNumber}</Text>
            <Text className="text-xs text-muted">{item.location.name} · {item.countDate}</Text>
            <Text className="text-[11px] text-muted mt-0.5">
              {item.lines.length} line(s) · {variance > 0 ? `variance ${variance.toFixed(2)}` : 'no variance'}
            </Text>
          </View>
          <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
        </View>
        {item.status === 'DRAFT' ? (
          <View className="flex-row justify-end mt-3">
            <RowActionsMenu items={countMenuItems(item)} title={item.countNumber} />
          </View>
        ) : null}
      </Card>
    );
  };

  const allDataForTab: any[] =
    tab === 'locations' ? (warehouses.data ?? [])
    : tab === 'transfers' ? (transfers.data ?? [])
    : (counts.data ?? []);

  const haystack = (row: any): Array<string | null | undefined> => {
    if (tab === 'locations') return [row.name, row.code, row.address];
    if (tab === 'transfers') {
      return [
        row.transferNumber,
        row.fromLocation?.name,
        row.toLocation?.name,
        ...(row.lines ?? []).map((l: { itemName: string }) => l.itemName),
      ];
    }
    return [row.countNumber, row.location?.name, row.countDate];
  };

  const rowStatus = (row: any): string =>
    tab === 'locations' ? (row.isActive ? 'ACTIVE' : 'INACTIVE') : row.status;

  const query = filters.apiSearchQuery;
  const status = filters.status;
  const dataForTab = useMemo(() => {
    if (filters.isSearchReloading) return [];
    return allDataForTab.filter(
      (row) =>
        (!query || matchesText(haystack(row), query)) && matchesStatus(rowStatus(row), status),
    );
  }, [allDataForTab, query, status, tab, filters.isSearchReloading]);

  const { listRef, focusedClassName } = useFocusedRow<{ id: string }>({
    focusId: filters.focusId,
    data: dataForTab,
    clearFocus: filters.clearFocus,
  });

  const loading =
    (tab === 'locations' && warehouses.isLoading) ||
    (tab === 'transfers' && transfers.isLoading) ||
    (tab === 'counts' && counts.isLoading);

  const renderRow = ({ item }: { item: any }) => {
    if (tab === 'locations') return renderLocation({ item: item as Warehouse });
    if (tab === 'transfers') return renderTransfer({ item: item as TransferOrder });
    return renderCount({ item: item as StockCount });
  };

  const pageChrome = (
    <>
      <View className="px-4 pt-4 pb-2 flex-row flex-wrap items-center justify-between gap-2">
        <View className="flex-1 min-w-[180px] mr-2">
          <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>
            {translate('inventory.page.warehouse', 'Warehouse')}
          </Text>
          <Text className="text-sm text-muted mt-0.5">
            Multi-location stock, transfers and stock counts.
          </Text>
        </View>
        <RowActionsMenu items={warehousePageActions()} title="Warehouse actions" />
      </View>

      <SegmentedTabsInline
        tabs={TABS}
        value={tab}
        onChange={filters.setTab}
        className="px-4 pb-2 gap-2"
      />

      <InventoryFilterBar
        query={filters.query}
        onQueryChange={filters.setQuery}
        placeholder={SEARCH_PLACEHOLDER[tab]}
        statusTabs={STATUS_TABS[tab]}
        status={filters.status}
        onStatusChange={filters.setStatus}
        resultCount={{ shown: dataForTab.length, total: allDataForTab.length }}
        isFiltered={filters.isFiltered}
        onClear={filters.clearAll}
        searchHint={inventorySearchHint(
          filters.query,
          filters.isSearchBelowMin,
          filters.isSearchReloading,
        )}
      />
    </>
  );

  return (
    <View className="flex-1 min-h-0 bg-surface">
      <BusyOverlay visible={busy} title={translate('inventory.page.warehouse', 'Warehouse')} />
      <InventoryScreenList
        listRef={listRef}
        className="flex-1"
        chrome={pageChrome}
        data={loading ? [] : dataForTab}
        keyExtractor={(item) => item.id}
        renderItem={renderRow}
        onScrollToIndexFailed={() => undefined}
        stickySubheader={
            tableMode && dataForTab.length > 0 ? (
              tab === 'locations' ? (
                <View className="flex-row items-center px-4 py-2">
                  <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase">Warehouse</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Items</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Status</Text>
                  <Text className="flex-[1.4] text-[11px] font-bold text-muted uppercase text-right">Actions</Text>
                </View>
              ) : tab === 'transfers' ? (
                <View className="flex-row items-center px-4 py-2">
                  <Text className="flex-[1.2] text-[11px] font-bold text-muted uppercase">Transfer</Text>
                  <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase">Route</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase">Status</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Lines</Text>
                  <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase text-right">Actions</Text>
                </View>
              ) : (
                <View className="flex-row items-center px-4 py-2">
                  <Text className="flex-[1.2] text-[11px] font-bold text-muted uppercase">Count</Text>
                  <Text className="flex-[1.4] text-[11px] font-bold text-muted uppercase">Location</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase">Date</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase">Status</Text>
                  <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Result</Text>
                  <Text className="flex-[1.4] text-[11px] font-bold text-muted uppercase text-right">Actions</Text>
                </View>
              )
            ) : null
          }
          ListEmptyComponent={
            loading ? (
              <View className="gap-3">
                {[1, 2, 3].map((i) => <LoadingSkeleton key={i} className="rounded-xl h-16" />)}
              </View>
            ) : filters.isFiltered ? (
              <EmptyState
                title="No matching records"
                description="Try a different search term or clear the filters."
              />
            ) : (
              <EmptyState
                title={
                  tab === 'locations' ? 'No warehouses yet'
                  : tab === 'transfers' ? 'No stock transfers yet'
                  : 'No stock counts yet'
                }
                description={
                  tab === 'locations' ? 'Create a second warehouse to split stock across locations.'
                  : tab === 'transfers' ? 'Move stock between warehouses - dispatch then receive.'
                  : 'Count a warehouse and approve to write stock adjustments.'
                }
              />
            )
          }
        />

      {whOpen || editingWh ? (
        <WarehouseModal
          open
          initial={editingWh}
          onClose={() => {
            setWhOpen(false);
            setEditingWh(null);
          }}
          onSubmit={async (input) => {
            await run(async () => {
              if (editingWh) {
                await updateWh.mutateAsync({ id: editingWh.id, ...input });
                toast.success('Warehouse updated');
              } else {
                await createWh.mutateAsync(input);
                toast.success('Warehouse created');
              }
              setWhOpen(false);
              setEditingWh(null);
            });
          }}
        />
      ) : null}
      {transferOpen ? (
        <TransferModal
          open
          warehouses={warehouses.data ?? []}
          onClose={() => setTransferOpen(false)}
          onSubmit={async (input) => {
            await run(async () => {
              await createTransfer.mutateAsync(input);
              toast.success('Transfer created - dispatch to move stock');
              setTransferOpen(false);
            });
          }}
        />
      ) : null}
      {countOpen ? (
        <CountModal
          open
          warehouses={warehouses.data ?? []}
          onClose={() => setCountOpen(false)}
          onSubmit={async (input) => {
            await run(async () => {
              await createCount.mutateAsync(input);
              toast.success('Stock count created - approve to write adjustments');
              setCountOpen(false);
            });
          }}
        />
      ) : null}
    </View>
  );
}

