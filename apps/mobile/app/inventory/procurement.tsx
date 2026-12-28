/**
 * Inventory shell - Procurement hub.
 *
 * Indent (requisition) → Purchase Order → GRN lifecycle scoped to the tenant's
 * default STORE project. Reuses the same backend endpoints as the construction
 * ProcurementTab, without the project picker.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, FlatList, Pressable, Modal, ScrollView, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Badge, Button, Input, EmptyState, LoadingSkeleton, Select, toast, BusyOverlay, FormRow, DateField } from '@/components/ui';
import { useAuthStore } from '@/stores/auth.store';
import { useViewport } from '@/hooks/useViewport';
import { COLORS } from '@/constants';
import {
  indentAvailableForNewPo,
  poAvailableForNewGrn,
  poRemainingByResource,
  getInventoryLabel,
  getInventoryLabelMode,
  getIndentPlural,
  resolveBuyCost,
} from '@buildflow/shared';
import {
  useRequisitionsInfinite,
  useCreateRequisition,
  useCreatePurchaseOrder,
  useApprovePurchaseOrder,
  useCreateGRN,
  useNextProcurementNumbers,
  type Requisition,
} from '@/services/expansion.queries';
import { useResources, type Resource } from '@/services/estimate.queries';
import { useCompany } from '@/services/settings.queries';
import { useWarehouses, type Warehouse } from '@/services/warehouse.queries';
import { downloadReportPdf } from '@/services/report-download';
import { useReorderSuggestions, useOrderReorderItems, type ReorderSuggestion } from '@/services/reorder.queries';
import { confirmAsync } from '@/utils/confirm';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { SegmentedTabsInline, type SegmentedTab } from '@/components/inventory/SegmentedTabs';
import { LineAddRowButton } from '@/components/inventory/TransactionModals';
import { InventoryFilterBar } from '@/components/inventory/InventoryFilterBar';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
import { matchesText } from '@/utils/inventory-filters';
import { inventoryBillsHref } from '@/utils/navigation-paths';
import { useVendors, type PartyRow } from '@/services/party.queries';
import { DocumentLines, ExpandHint, PartyLabel, type PreviewLine } from '@/components/inventory/DocumentLinePreview';
import {
  InventoryScrollChrome,
  inventoryPageListPadding,
} from '@/components/inventory/InventoryScreenList';
import { ScanInvoiceModal } from '@/components/inventory/ScanInvoiceModal';
import { todayDateOnly } from '@/utils/date-field';

const APPROVAL_COLOR: Record<string, 'warning' | 'success' | 'danger' | 'neutral'> = {
  DRAFT: 'neutral',
  SUBMITTED: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
};

type Section = 'indents' | 'orders' | 'grns' | 'reorder';

const SECTIONS: readonly Section[] = ['indents', 'orders', 'grns', 'reorder'];

const SEARCH_PLACEHOLDER: Record<Section, string> = {
  indents: 'Search request #, notes, item…',
  orders: 'Search PO #, vendor, item…',
  grns: 'Search GRN #, PO #…',
  reorder: 'Search item, vendor…',
};

/** Poll refetch until the list shows the expected change (or timeout). */
async function bufferUntilVisible(
  refetch: () => Promise<{ data?: Requisition[] | undefined }>,
  predicate: (list: Requisition[]) => boolean,
  timeoutMs = 6000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await refetch();
    if (predicate(result.data ?? [])) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  const last = await refetch();
  return predicate(last.data ?? []);
}

export default function InventoryProcurementScreen() {
  const { translate } = useInventoryLanguage();
  const { isPhone } = useViewport();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const projectId = user?.defaultProjectId ?? '';
  const filters = useInventoryListFilters({ defaultTab: 'indents' });
  const section = (SECTIONS.includes(filters.tab as Section) ? filters.tab : 'indents') as Section;
  const setSection = filters.setTab;
  const [createIndentOpen, setCreateIndentOpen] = useState(false);
  const [createPoOpen, setCreatePoOpen] = useState(false);
  const [recordGrnOpen, setRecordGrnOpen] = useState(false);
  /** Preselects for the Create PO / Record GRN modals opened from row CTAs. */
  const [prefillRequisitionId, setPrefillRequisitionId] = useState<string | null>(null);
  const [prefillPurchaseOrderId, setPrefillPurchaseOrderId] = useState<string | null>(null);
  const [scanInvoiceOpen, setScanInvoiceOpen] = useState(false);
  /** Blocks list chrome, row actions, and modal fields until save + list refresh finish. */
  const [buffering, setBuffering] = useState(false);

  const requisitionsQ = useRequisitionsInfinite(projectId);
  const requisitions = useMemo(
    () => requisitionsQ.data?.pages.flatMap((p) => p.data) ?? [],
    [requisitionsQ.data?.pages],
  );
  const reqLoading = requisitionsQ.isLoading;
  const loadMoreRequisitions = () => {
    if (buffering) return;
    if (requisitionsQ.hasNextPage && !requisitionsQ.isFetchingNextPage) {
      void requisitionsQ.fetchNextPage();
    }
  };
  const refetchRequisitionsList = async () => {
    const result = await requisitionsQ.refetch();
    return { data: result.data?.pages.flatMap((p) => p.data) ?? [] };
  };
  const catalogNeeded =
    createIndentOpen || createPoOpen || recordGrnOpen || scanInvoiceOpen;
  const { data: resources } = useResources({ enabled: catalogNeeded });
  const createRequisition = useCreateRequisition(projectId);
  const createPo = useCreatePurchaseOrder(projectId);
  const approvePo = useApprovePurchaseOrder(projectId);
  const createGrn = useCreateGRN(projectId);
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 4.2/4.3): low-stock reorder queue.
  const { data: suggestions, isLoading: reorderLoading, refetch: refetchReorder } = useReorderSuggestions();
  const orderReorder = useOrderReorderItems();

  const resourceList = resources?.data ?? [];

  // INVENTORY_HORIZONTAL_PLATFORM (Phase 0): profile-based wording.
  // Generic tenants see "Purchase request(s)"; MATERIAL_SUPPLIER keeps "Indent(s)".
  const labelMode = getInventoryLabelMode(user?.inventoryProfile ?? null);
  const indentLabel = getInventoryLabel('indent', labelMode);
  const indentLabelPlural = getIndentPlural(labelMode);

  // Locked picker rules (PROCUREMENT_PICKER_PERF + INVENTORY_UX_POLISH D3/D4):
  // New PO lists APPROVED indents with zero POs; Record GRN lists POs with qty left.
  const eligiblePoIndents = requisitions.filter(indentAvailableForNewPo);
  const eligibleGrnPos = allPurchaseOrders(requisitions).filter(poAvailableForNewGrn);

  /** Open the PO modal on this screen so tab changes cannot dismiss it. */
  const openCreatePoForIndent = (requisitionId: string) => {
    setPrefillRequisitionId(requisitionId);
    setCreatePoOpen(true);
  };

  /** Open the GRN modal on this screen so tab changes cannot dismiss it. */
  const openRecordGrnForPo = (purchaseOrderId: string) => {
    setPrefillPurchaseOrderId(purchaseOrderId);
    setRecordGrnOpen(true);
  };

  const closeCreatePo = () => {
    if (buffering) return;
    setCreatePoOpen(false);
    setPrefillRequisitionId(null);
  };

  const closeRecordGrn = () => {
    if (buffering) return;
    setRecordGrnOpen(false);
    setPrefillPurchaseOrderId(null);
  };

  const sectionTabs = useMemo<readonly SegmentedTab<Section>[]>(
    () =>
      isPhone
        ? [
            { value: 'indents', label: indentLabelPlural },
            { value: 'orders', label: 'Orders' },
            { value: 'grns', label: 'GRNs' },
            { value: 'reorder', label: 'Reorder' },
          ]
        : [
            { value: 'indents', label: indentLabelPlural },
            { value: 'orders', label: 'Purchase orders' },
            { value: 'grns', label: 'Goods receipts' },
            { value: 'reorder', label: 'Reorder' },
          ],
    [indentLabelPlural, isPhone],
  );

  const pageChrome = (
    <>
      <View className="px-4 pt-4 pb-2">
        <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>
          {translate('inventory.page.procurement', 'Procurement')}
        </Text>
        <Text className="text-sm text-muted mt-0.5">{indentLabel} → Create PO → Record GRN</Text>
      </View>

      <View
        pointerEvents={buffering ? 'none' : 'auto'}
        className={buffering ? 'opacity-50' : ''}
      >
        <SegmentedTabsInline
          tabs={sectionTabs}
          value={section}
          onChange={setSection}
          className="px-4 pb-2 gap-2"
        />
      </View>
      <View className="flex-row flex-wrap px-4 pb-2 gap-2 items-center justify-end">
        <Button
          label="Scan supplier invoice"
          variant="secondary"
          size="sm"
          disabled={buffering}
          onPress={() => setScanInvoiceOpen(true)}
        />
        {section === 'indents' && (
          <Button
            label={`New ${indentLabel}`}
            variant="accent"
            size="sm"
            disabled={buffering}
            onPress={() => setCreateIndentOpen(true)}
          />
        )}
        {section === 'orders' && (
          <Button
            label="New PO"
            variant="accent"
            size="sm"
            disabled={buffering || eligiblePoIndents.length === 0}
            onPress={() => {
              setPrefillRequisitionId(null);
              setCreatePoOpen(true);
            }}
          />
        )}
        {section === 'grns' && (
          <Button
            label="Record GRN"
            variant="accent"
            size="sm"
            disabled={buffering || eligibleGrnPos.length === 0}
            onPress={() => {
              setPrefillPurchaseOrderId(null);
              setRecordGrnOpen(true);
            }}
          />
        )}
      </View>

      <InventoryFilterBar
        query={filters.query}
        onQueryChange={filters.setQuery}
        placeholder={SEARCH_PLACEHOLDER[section]}
        isFiltered={filters.isFiltered}
        onClear={filters.clearAll}
      />
    </>
  );

  const scrollingChrome = (
    <InventoryScrollChrome slot="scroll">
      <View className="-mx-4">{pageChrome}</View>
    </InventoryScrollChrome>
  );

  return (
    <View className="flex-1 min-h-0 bg-surface">
      <InventoryScrollChrome slot="sticky">{pageChrome}</InventoryScrollChrome>

      <BusyOverlay
        visible={buffering}
        title={translate('inventory.page.procurement', 'Procurement')}
        subtitle="Please wait until the list refreshes. Do not edit lines or tap again."
      />

      {section === 'indents' && (
        <IndentsSection
          listChrome={scrollingChrome}
          isLoading={reqLoading}
          requisitions={requisitions}
          query={filters.debouncedQuery}
          indentLabel={indentLabel}
          indentLabelPlural={indentLabelPlural}
          onCreatePo={openCreatePoForIndent}
          onLoadMore={loadMoreRequisitions}
          actionsDisabled={buffering}
        />
      )}

      {section === 'orders' && (
        <OrdersSection
          listChrome={scrollingChrome}
          requisitions={requisitions}
          query={filters.debouncedQuery}
          isLoading={reqLoading}
          onRecordGrn={openRecordGrnForPo}
          actionsDisabled={buffering}
          onApprovePo={async (poId) => {
            setBuffering(true);
            try {
              await approvePo.mutateAsync(poId);
              await bufferUntilVisible(refetchRequisitionsList, (list) =>
                allPurchaseOrders(list).some((p) => p.id === poId && p.status === 'APPROVED'),
              );
              toast.success('Purchase order approved');
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Could not approve purchase order');
            } finally {
              setBuffering(false);
            }
          }}
          onGoToIndents={() => setSection('indents')}
          indentLabel={indentLabel}
          indentLabelPlural={indentLabelPlural}
          itemLabel={getInventoryLabel('item', labelMode)}
          onLoadMore={loadMoreRequisitions}
        />
      )}

      {section === 'grns' && (
        <GrnsSection
          listChrome={scrollingChrome}
          requisitions={requisitions}
          query={filters.debouncedQuery}
          isLoading={reqLoading}
          onGoToOrders={() => setSection('orders')}
          onLoadMore={loadMoreRequisitions}
        />
      )}

      {section === 'reorder' && (
        <ReorderSection
          listChrome={scrollingChrome}
          suggestions={suggestions ?? []}
          query={filters.debouncedQuery}
          isLoading={reorderLoading}
          ordering={orderReorder.isPending || buffering}
          itemLabel={getInventoryLabel('item', labelMode)}
          onOrder={async (resourceIds) => {
            const ok = await confirmAsync(
              'Create purchase order?',
              'An auto-approved purchase request plus a PO (preferred vendor + reorder qty) will be created for the selected low-stock items.',
            );
            if (!ok) return;
            setBuffering(true);
            try {
              const result = await orderReorder.mutateAsync(resourceIds);
              await bufferUntilVisible(refetchRequisitionsList, (list) =>
                allPurchaseOrders(list).some((p) => p.poNumber === result.purchaseOrder.poNumber),
              );
              toast.success(
                result.purchaseOrder.status === 'APPROVED'
                  ? `${result.suggestionCount} item(s) ordered - ${result.purchaseOrder.poNumber} approved`
                  : `${result.suggestionCount} item(s) ordered - ${result.purchaseOrder.poNumber} pending approval`,
              );
              setSection('orders');
            } catch (e) {
              toast.error(e instanceof Error ? e.message : 'Could not create purchase order');
            } finally {
              setBuffering(false);
            }
          }}
        />
      )}

      <CreateIndentModal
        open={createIndentOpen}
        flowLocked={buffering}
        onClose={() => {
          if (!buffering) setCreateIndentOpen(false);
        }}
        resources={resourceList}
        indentLabel={indentLabel}
        itemLabel={getInventoryLabel('item', labelMode)}
        onSubmit={async (lines, notes) => {
          setBuffering(true);
          try {
            const created = await createRequisition.mutateAsync({ lines, notes });
            await bufferUntilVisible(refetchRequisitionsList, (list) => list.some((r) => r.id === created.id));
            toast.success(`${indentLabel} created & approved`);
            setCreateIndentOpen(false);
            setPrefillRequisitionId(created.id);
            setCreatePoOpen(true);
          } finally {
            setBuffering(false);
          }
        }}
      />

      <CreatePOModal
        open={createPoOpen}
        flowLocked={buffering}
        onClose={closeCreatePo}
        projectId={projectId}
        requisitions={requisitions ?? []}
        initialRequisitionId={prefillRequisitionId}
        indentLabel={indentLabel}
        indentLabelPlural={indentLabelPlural}
        itemLabel={getInventoryLabel('item', labelMode)}
        onSubmit={async (input) => {
          setBuffering(true);
          try {
            const po = (await createPo.mutateAsync(input)) as { id?: string; poNumber?: string };
            const poId = po?.id;
            const poNumber = po?.poNumber ?? input.poNumber;
            await bufferUntilVisible(refetchRequisitionsList, (list) =>
              allPurchaseOrders(list).some(
                (p) => (poId && p.id === poId) || (poNumber != null && p.poNumber === poNumber),
              ),
            );
            toast.success('Purchase order created');
            setCreatePoOpen(false);
            setPrefillRequisitionId(null);
            setSection('orders');
          } finally {
            setBuffering(false);
          }
        }}
      />

      <RecordGrnModal
        open={recordGrnOpen}
        flowLocked={buffering}
        onClose={closeRecordGrn}
        projectId={projectId}
        requisitions={requisitions ?? []}
        initialPurchaseOrderId={prefillPurchaseOrderId}
        onSubmit={async (input) => {
          setBuffering(true);
          try {
            const grn = (await createGrn.mutateAsync(input)) as { id?: string; grnNumber?: string };
            const grnId = grn?.id;
            const grnNumber = grn?.grnNumber ?? input.grnNumber;
            await bufferUntilVisible(refetchRequisitionsList, (list) =>
              allPurchaseOrders(list).some((p) =>
                (p.goodsReceipts ?? []).some(
                  (g) => (grnId && g.id === grnId) || (grnNumber != null && g.grnNumber === grnNumber),
                ),
              ),
            );
            toast.success('GRN recorded · draft vendor bill created');
            setRecordGrnOpen(false);
            setPrefillPurchaseOrderId(null);
            router.push(inventoryBillsHref({ status: 'DRAFT' }) as never);
          } finally {
            setBuffering(false);
          }
        }}
      />
      <ScanInvoiceModal open={scanInvoiceOpen} onClose={() => setScanInvoiceOpen(false)} />
    </View>
  );
}

function IndentsSection({
  listChrome,
  isLoading,
  requisitions,
  query,
  indentLabel,
  indentLabelPlural,
  onCreatePo,
  onLoadMore,
  actionsDisabled = false,
}: {
  listChrome?: React.ReactNode;
  isLoading: boolean;
  requisitions: Requisition[];
  query: string;
  indentLabel: string;
  indentLabelPlural: string;
  onCreatePo: (requisitionId: string) => void;
  onLoadMore?: () => void;
  actionsDisabled?: boolean;
}) {
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop/tablet tables.
  const { isTablet, isDesktop } = useViewport();
  const tableMode = isTablet || isDesktop;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const rows = useMemo(
    () =>
      requisitions.filter((r) =>
        matchesText([r.reqNumber, r.notes, ...r.lines.map((l) => l.resource?.name)], query),
      ),
    [requisitions, query],
  );
  const indentLines = (item: Requisition): PreviewLine[] =>
    item.lines.map((l) => ({
      key: l.id,
      name: l.resource?.name ?? 'Item',
      qty: `${Number(l.quantity)} ${l.unit}`,
    }));
  const toggle = (id: string) => setExpandedId((cur) => (cur === id ? null : id));
  return (
    <View className="flex-1 min-h-0">
      {tableMode && rows.length > 0 ? (
        <View
          className="shrink-0"
          style={{
            zIndex: 30,
            elevation: 8,
            backgroundColor: COLORS.surface,
            borderBottomWidth: 1,
            borderBottomColor: COLORS.border,
          }}
        >
          <View className="flex-row items-center px-4 py-2">
            <Text className="flex-[1.2] text-[11px] font-bold text-muted uppercase">Requisition</Text>
            <Text className="flex-[1.4] text-[11px] font-bold text-muted uppercase">Notes</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Lines</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Date</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Status</Text>
            <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase text-right">Action</Text>
          </View>
        </View>
      ) : null}
    <FlatList
      className="flex-1"
      data={rows}
      keyExtractor={(r) => r.id}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      onEndReached={onLoadMore}
      onEndReachedThreshold={0.4}
      ListHeaderComponent={listChrome ? <>{listChrome}</> : null}
      renderItem={({ item }) => {
        const canCreatePo = indentAvailableForNewPo(item);
        // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop row.
        const expanded = expandedId === item.id;
        if (tableMode) {
          return (
            <View className="mb-2 rounded-xl border border-border bg-card overflow-hidden">
              <View className="flex-row items-center px-4 py-4">
                <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.reqNumber}</Text>
                <Text className="flex-[1.4] text-sm text-muted pr-2" numberOfLines={1}>{item.notes || '-'}</Text>
                <Text className="flex-1 text-sm text-text text-right">{item.lines.length}</Text>
                <Text className="flex-1 text-sm text-muted text-right">{new Date(item.createdAt).toLocaleDateString('en-IN')}</Text>
                <View className="flex-1 items-end">
                  <Badge color={APPROVAL_COLOR[item.status] ?? 'neutral'} label={item.status} />
                </View>
                <View className="flex-[1.6] items-end pl-2">
                  {canCreatePo ? (
                    <Button
                      label="Create PO"
                      size="sm"
                      disabled={actionsDisabled}
                      onPress={() => onCreatePo(item.id)}
                    />
                  ) : item.status === 'APPROVED' ? (
                    <Text className="text-[11px] text-muted text-right">PO created</Text>
                  ) : null}
                </View>
              </View>
              <View className="px-4 pb-3">
                <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggle(item.id)} />
                {expanded ? <DocumentLines lines={indentLines(item)} /> : null}
              </View>
            </View>
          );
        }
        return (
          <Card className="mb-3 p-4">
            <View className="flex-row items-center justify-between">
              <Text className="text-sm font-bold text-text">{item.reqNumber}</Text>
              <Badge color={APPROVAL_COLOR[item.status] ?? 'neutral'} label={item.status} />
            </View>
            {item.notes ? <Text className="text-xs text-muted mt-1">{item.notes}</Text> : null}
            <Text className="text-xs text-muted mt-1">
              {new Date(item.createdAt).toLocaleDateString('en-IN')} · vendor chosen on the PO
            </Text>
            <View className="mt-2">
              <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggle(item.id)} />
              {expanded ? <DocumentLines lines={indentLines(item)} /> : null}
            </View>
            {canCreatePo ? (
              <View className="mt-3">
                <Button
                  label="Create PO"
                  size="sm"
                  disabled={actionsDisabled}
                  onPress={() => onCreatePo(item.id)}
                />
              </View>
            ) : item.status === 'APPROVED' ? (
              <Text className="text-xs text-muted mt-3">
                Purchase order already created for this {indentLabel.toLowerCase()}.
              </Text>
            ) : null}
          </Card>
        );
      }}
      ListEmptyComponent={
        isLoading ? (
          <View className="gap-3">
            {[1, 2].map((i) => <LoadingSkeleton key={i} className="rounded-xl h-20" />)}
          </View>
        ) : query.trim() ? (
          <EmptyState
            title={`No matching ${indentLabelPlural.toLowerCase()}`}
            description="Try a different search term or clear the filters."
          />
        ) : (
          <EmptyState
            title={`No ${indentLabelPlural.toLowerCase()} yet`}
            description={`Create a ${indentLabel.toLowerCase()} and it is approved instantly - then raise a purchase order against it.`}
          />
        )
      }
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: inventoryPageListPadding(), flexGrow: 1 }}
    />
    </View>
  );
}

function CreateIndentModal({
  open,
  onClose,
  resources,
  indentLabel,
  itemLabel,
  flowLocked = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  flowLocked?: boolean;
  resources: Array<{
    id: string;
    name: string;
    unit: string;
    units?: Array<{ unitName: string; isBase?: boolean; conversionToBase?: number }> | null;
  }>;
  /** INVENTORY_HORIZONTAL_PLATFORM (Phase 0): 'Indent' | 'Purchase request'. */
  indentLabel: string;
  /** INVENTORY_HORIZONTAL_PLATFORM (Phase 0): 'Material' | 'Item'. */
  itemLabel: string;
  onSubmit: (lines: Array<{ resourceId: string; quantity: number; unit: string }>, notes?: string) => Promise<void>;
}) {
  type DraftIndentLine = { key: string; resourceId: string; quantity: string; unit: string };
  const newKey = () => `line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const { isPhone } = useViewport();
  const tableMode = !isPhone;
  const { data: company } = useCompany();
  const multiUnitOn = Boolean(company?.multiUnitEnabled);

  const [lines, setLines] = useState<DraftIndentLine[]>([]);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const formLocked = saving || flowLocked;

  // INVENTORY_UX_POLISH (D9): multi-material draft editor. Reset each open.
  useEffect(() => {
    if (!open) return;
    setLines([{ key: newKey(), resourceId: '', quantity: '1', unit: '' }]);
    setNotes('');
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const updateLine = (key: string, patch: Partial<DraftIndentLine>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const addLine = () => {
    setError('');
    setLines((prev) => [...prev, { key: newKey(), resourceId: '', quantity: '1', unit: '' }]);
  };

  const removeLine = (key: string) =>
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));

  const resourceFor = (resourceId: string) => resources.find((r) => r.id === resourceId);
  const unitOptionsFor = (resourceId: string) => {
    const r = resourceFor(resourceId);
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
  };

  /** Options for one line: single-unit excludes SKUs already picked; multi-unit allows repeats. */
  const optionsFor = (line: DraftIndentLine) => {
    const taken = multiUnitOn
      ? new Set<string>()
      : new Set(lines.filter((l) => l.key !== line.key).map((l) => l.resourceId));
    return resources
      .filter((r) => !taken.has(r.id))
      .map((r) => ({ title: `${r.name} (${r.unit})`, value: r.id }));
  };

  const submit = async () => {
    setError('');
    const itemLower = itemLabel.toLowerCase();
    const indentLower = indentLabel.toLowerCase();
    const used = new Set<string>();
    for (const l of lines) {
      if (!l.resourceId) {
        setError(`Choose a ${itemLower} for every line.`);
        return;
      }
      if (!multiUnitOn && used.has(l.resourceId)) {
        setError(`Each ${itemLower} can appear only once per ${indentLower}.`);
        return;
      }
      used.add(l.resourceId);
      const qty = Number(l.quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        setError('Enter a positive quantity for every line.');
        return;
      }
    }
    setSaving(true);
    try {
      await onSubmit(
        lines.map((l) => ({
          resourceId: l.resourceId,
          quantity: Number(l.quantity),
          unit: l.unit || resourceFor(l.resourceId)?.unit || 'no',
        })),
        notes || undefined,
      );
      setLines([{ key: newKey(), resourceId: '', quantity: '1', unit: '' }]);
      setNotes('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create indent');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open={open} onClose={onClose} title={`New ${indentLabel}`} closeDisabled={formLocked} fullScreen>
      <Text className="text-xs text-muted mb-3">
        Create a {indentLabel === 'Indent' ? 'material requisition' : 'purchase request'}. It is
        approved instantly - you can raise a purchase order against it right away. Add multiple{' '}
        {indentLabel === 'Indent' ? 'materials' : 'items'} to procure them in one go.
      </Text>
      <View className="mb-2">
        <Text className="text-sm font-bold text-text">Items</Text>
        <Text className="text-[11px] text-muted mt-0.5">
          Add {itemLabel.toLowerCase()}s and quantities to request.
        </Text>
      </View>
      {tableMode ? (
        <View className="rounded-xl border border-border overflow-hidden bg-card mb-3">
          <View className="flex-row items-center px-3 py-2 bg-surface border-b border-border gap-2">
            <Text className="flex-[2.4] text-[11px] font-bold text-muted uppercase">{itemLabel}</Text>
            <Text className="w-[100px] text-[11px] font-bold text-muted uppercase">Qty</Text>
            <Text className={`${multiUnitOn ? 'w-[110px]' : 'w-[64px]'} text-[11px] font-bold text-muted uppercase`}>
              Unit
            </Text>
            <View className="w-8" />
          </View>
          {lines.map((line, idx) => {
            const r = resourceFor(line.resourceId);
            const unitOpts = unitOptionsFor(line.resourceId);
            const showUnitPicker = multiUnitOn && unitOpts.length > 1;
            return (
              <View key={line.key} className="flex-row items-start px-3 py-2 gap-2 border-b border-border/60 last:border-b-0">
                <View className="flex-[2.4] min-w-0">
                  <Select
                    compact
                    value={line.resourceId || undefined}
                    onChange={(v) => {
                      if (!v) return;
                      if (
                        !multiUnitOn &&
                        lines.some((l) => l.key !== line.key && l.resourceId === v)
                      ) {
                        setError(`Each ${itemLabel.toLowerCase()} can appear only once per ${indentLabel.toLowerCase()}.`);
                        return;
                      }
                      setError('');
                      updateLine(line.key, {
                        resourceId: v,
                        unit: resourceFor(v)?.unit ?? '',
                      });
                    }}
                    options={optionsFor(line)}
                    placeholder={`${itemLabel} ${idx + 1}`}
                    disabled={formLocked}
                  />
                </View>
                <View className="w-[100px]">
                  <Input
                    compact
                    fullWidth
                    label=""
                    accessibilityLabel="Quantity"
                    value={line.quantity}
                    onChangeText={(t) => updateLine(line.key, { quantity: t })}
                    keyboardType="numeric"
                    placeholder="0"
                    editable={!formLocked}
                  />
                </View>
                {showUnitPicker ? (
                  <View className="w-[110px]">
                    <Select
                      compact
                      value={line.unit || undefined}
                      options={unitOpts}
                      onChange={(v) => v && updateLine(line.key, { unit: v })}
                      placeholder="Unit"
                      disabled={formLocked}
                    />
                  </View>
                ) : (
                  <Text className={`${multiUnitOn ? 'w-[110px]' : 'w-[64px]'} text-xs text-muted pt-3`}>
                    {line.unit || r?.unit || '—'}
                  </Text>
                )}
                <Pressable
                  disabled={formLocked}
                  onPress={() => removeLine(line.key)}
                  className="w-8 h-10 items-center justify-center"
                  hitSlop={6}
                >
                  <Text className="text-sm font-semibold text-danger">✕</Text>
                </Pressable>
              </View>
            );
          })}
          <View className="px-3 py-2 border-t border-border">
            <LineAddRowButton
              className="mt-0"
              onPress={addLine}
              label={`Add ${itemLabel.toLowerCase()}`}
              accessibilityLabel={`Add ${itemLabel.toLowerCase()}`}
              disabled={formLocked || lines.some((l) => !l.resourceId)}
            />
          </View>
        </View>
      ) : (
        <View className="gap-2 mb-3">
          {lines.map((line, idx) => {
            const r = resourceFor(line.resourceId);
            const unitOpts = unitOptionsFor(line.resourceId);
            const showUnitPicker = multiUnitOn && unitOpts.length > 1;
            return (
              <View key={line.key} className="rounded-xl border border-border p-3">
                <View className="flex-row items-center justify-between mb-1">
                  <Text className="text-xs font-bold text-text">{itemLabel} {idx + 1}</Text>
                  {lines.length > 1 ? (
                    <Pressable disabled={formLocked} onPress={() => removeLine(line.key)} className="px-2 py-1">
                      <Text className="text-xs font-semibold text-danger">Remove</Text>
                    </Pressable>
                  ) : null}
                </View>
                <Select
                  label={itemLabel}
                  value={line.resourceId || undefined}
                  onChange={(v) => {
                    if (!v) return;
                    if (
                      !multiUnitOn &&
                      lines.some((l) => l.key !== line.key && l.resourceId === v)
                    ) {
                      setError(`Each ${itemLabel.toLowerCase()} can appear only once per ${indentLabel.toLowerCase()}.`);
                      return;
                    }
                    setError('');
                    updateLine(line.key, {
                      resourceId: v,
                      unit: resourceFor(v)?.unit ?? '',
                    });
                  }}
                  options={optionsFor(line)}
                  placeholder={`Choose ${itemLabel.toLowerCase()}`}
                  disabled={formLocked}
                />
                {showUnitPicker ? (
                  <View className="mt-2">
                    <Select
                      label="Unit"
                      value={line.unit || undefined}
                      options={unitOpts}
                      onChange={(v) => v && updateLine(line.key, { unit: v })}
                      placeholder="Unit"
                      disabled={formLocked}
                    />
                  </View>
                ) : null}
                <View className="mt-2">
                  <Input
                    label={
                      line.unit || r?.unit
                        ? `Quantity (${line.unit || r?.unit})`
                        : 'Quantity'
                    }
                    value={line.quantity}
                    onChangeText={(t) => updateLine(line.key, { quantity: t })}
                    keyboardType="numeric"
                    editable={!formLocked}
                  />
                </View>
              </View>
            );
          })}
          <LineAddRowButton
            onPress={addLine}
            label={`Add ${itemLabel.toLowerCase()}`}
            accessibilityLabel={`Add ${itemLabel.toLowerCase()}`}
            disabled={formLocked || lines.some((l) => !l.resourceId)}
          />
        </View>
      )}
      <Input
        label="Notes (optional)"
        value={notes}
        onChangeText={setNotes}
        multiline
        editable={!formLocked}
      />
      {error ? <Text className="text-danger text-sm mt-2">{error}</Text> : null}
      <View className="h-4" />
      <Button
        label={`Create ${indentLabel.toLowerCase()}`}
        onPress={submit}
        loading={formLocked}
        disabled={formLocked}
        fullWidth
      />
    </ModalShell>
  );
}

function ModalShell({
  open,
  onClose,
  title,
  children,
  closeDisabled = false,
  fullScreen = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  closeDisabled?: boolean;
  fullScreen?: boolean;
}) {
  const { isPhone, isTablet, isDesktop } = useViewport();
  const isDialog = isTablet || isDesktop;
  const dismiss = () => {
    if (!closeDisabled) onClose();
  };
  return (
    <Modal
      visible={open}
      transparent
      animationType={isPhone ? 'slide' : 'fade'}
      onRequestClose={dismiss}
    >
      <Pressable
        className={`flex-1 bg-black/50 ${
          isDialog
            ? 'items-center justify-center p-4 md:p-6'
            : 'justify-end'
        }`}
        onPress={dismiss}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className={`bg-card w-full overflow-hidden ${
            isDialog
              ? fullScreen
                ? 'max-w-2xl lg:max-w-3xl xl:max-w-4xl max-h-[90vh] rounded-2xl shadow-2xl border border-border'
                : 'max-w-lg max-h-[85vh] rounded-2xl shadow-2xl border border-border'
              : 'rounded-t-3xl max-h-[94%] border-t border-border shadow-2xl'
          }`}
          style={{ maxHeight: isDialog ? '90%' : '94%' }}
        >
          <View className="px-5 pt-4 pb-3 border-b border-border flex-row items-center justify-between shrink-0">
            <Text className="text-base font-bold text-text">{title}</Text>
            {!closeDisabled ? (
              <Pressable onPress={dismiss} className="p-1">
                <Text className="text-muted text-xl">×</Text>
              </Pressable>
            ) : (
              <ActivityIndicator size="small" />
            )}
          </View>
          <ScrollView className="flex-1 p-5" keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/** Flatten all POs across requisitions. */
function allPurchaseOrders(requisitions: Requisition[]) {
  return requisitions.flatMap((r) => (r.purchaseOrders ?? []));
}

function OrdersSection({
  listChrome,
  requisitions,
  query,
  isLoading,
  onRecordGrn,
  onApprovePo,
  onGoToIndents,
  indentLabel,
  indentLabelPlural,
  itemLabel,
  onLoadMore,
  actionsDisabled = false,
}: {
  listChrome?: React.ReactNode;
  requisitions: Requisition[];
  query: string;
  isLoading?: boolean;
  onRecordGrn: (purchaseOrderId: string) => void;
  onApprovePo: (purchaseOrderId: string) => Promise<void>;
  onGoToIndents: () => void;
  indentLabel: string;
  indentLabelPlural: string;
  itemLabel: string;
  onLoadMore?: () => void;
  actionsDisabled?: boolean;
}) {
  const router = useRouter();
  const pos = useMemo(
    () =>
      allPurchaseOrders(requisitions).filter((po) =>
        matchesText([po.poNumber, po.vendorName, ...po.lines.map((l) => l.resource?.name)], query),
      ),
    [requisitions, query],
  );
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop/tablet tables.
  const { isTablet, isDesktop } = useViewport();
  const tableMode = isTablet || isDesktop;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const toggle = (id: string) => setExpandedId((cur) => (cur === id ? null : id));
  const poLines = (item: (typeof pos)[number]): PreviewLine[] =>
    item.lines.map((l) => ({
      key: l.id,
      name: l.resource?.name ?? 'Item',
      qty: `${Number(l.quantity)} ${l.unit}`,
      meta: `₹${Number(l.rate).toLocaleString('en-IN')}`,
    }));
  return (
    <View className="flex-1 min-h-0">
      {tableMode && pos.length > 0 ? (
        <View
          className="shrink-0"
          style={{
            zIndex: 30,
            elevation: 8,
            backgroundColor: COLORS.surface,
            borderBottomWidth: 1,
            borderBottomColor: COLORS.border,
          }}
        >
          <View className="flex-row items-center px-4 py-2">
            <Text className="flex-[1.2] text-[11px] font-bold text-muted uppercase">PO</Text>
            <Text className="flex-[1.4] text-[11px] font-bold text-muted uppercase">Vendor</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Amount</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">GRNs</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Status</Text>
            <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase text-right">Actions</Text>
          </View>
        </View>
      ) : null}
    <FlatList
      className="flex-1"
      data={pos}
      keyExtractor={(po) => po.id}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      onEndReached={onLoadMore}
      onEndReachedThreshold={0.4}
      ListHeaderComponent={listChrome ? <>{listChrome}</> : null}
      renderItem={({ item }) => {
        const draftBills = (item.bills ?? []).filter((b) => b.status === 'DRAFT');
        const canRecordGrn = poAvailableForNewGrn(item);
        const expanded = expandedId === item.id;
        // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop row.
        if (tableMode) {
          return (
            <View className="mb-2 rounded-xl border border-border bg-card overflow-hidden">
              <View className="flex-row items-center px-4 py-4">
                <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.poNumber}</Text>
                <Text className="flex-[1.4] text-sm text-text pr-2" numberOfLines={1}>
                  {item.vendorName ?? 'Vendor not set'}
                  {draftBills.length > 0 ? <Text className="text-[11px] text-warning"> · {draftBills.length} draft bill(s)</Text> : null}
                </Text>
                <Text className="flex-1 text-sm text-text text-right">₹{Number(item.totalAmount ?? 0).toLocaleString('en-IN')}</Text>
                <Text className="flex-1 text-sm text-success text-right">
                  {item.goodsReceipts && item.goodsReceipts.length > 0 ? `${item.goodsReceipts.length} GRN(s)` : '-'}
                </Text>
                <View className="flex-1 items-end">
                  <Badge label={item.status ?? 'DRAFT'} color={item.status === 'SUBMITTED' ? 'warning' : undefined} />
                </View>
                <View className="flex-[1.6] flex-row flex-wrap justify-end gap-2 pl-2">
                  {draftBills.length > 0 ? (
                    <Button
                      label="Open bills"
                      size="sm"
                      variant="secondary"
                      onPress={() =>
                        router.push(
                          inventoryBillsHref({ status: 'DRAFT', focus: draftBills[0]?.id }) as never,
                        )
                      }
                    />
                  ) : null}
                  {item.status === 'SUBMITTED' ? (
                    <Button
                      label="Approve PO"
                      size="sm"
                      variant="accent"
                      disabled={actionsDisabled}
                      onPress={() => void onApprovePo(item.id)}
                    />
                  ) : null}
                  {canRecordGrn ? (
                    <Button
                      label="Record GRN"
                      size="sm"
                      disabled={actionsDisabled}
                      onPress={() => onRecordGrn(item.id)}
                    />
                  ) : null}
                </View>
              </View>
              <View className="px-4 pb-3">
                <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggle(item.id)} />
                {expanded ? <DocumentLines lines={poLines(item)} /> : null}
              </View>
            </View>
          );
        }
        return (
          <Card className="mb-3 p-4">
            <View className="flex-row items-center justify-between">
              <Text className="text-sm font-bold text-text">{item.poNumber}</Text>
              <Badge label={item.status ?? 'DRAFT'} color={item.status === 'SUBMITTED' ? 'warning' : undefined} />
            </View>
            <PartyLabel kind="vendor" name={item.vendorName} />
            <Text className="text-xs text-muted mt-1">
              ₹{Number(item.totalAmount ?? 0).toLocaleString('en-IN')}
            </Text>
            <View className="mt-2">
              <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggle(item.id)} />
              {expanded ? <DocumentLines lines={poLines(item)} /> : null}
            </View>
            {item.goodsReceipts && item.goodsReceipts.length > 0 ? (
              <Text className="text-xs text-success mt-1">
                {item.goodsReceipts.length} GRN{item.goodsReceipts.length === 1 ? '' : 's'} received
              </Text>
            ) : null}
            {draftBills.length > 0 ? (
              <View className="mt-2 flex-row items-center gap-2 flex-wrap">
                <Badge color="warning" label={`Draft bill${draftBills.length > 1 ? `s (${draftBills.length})` : ''}`} />
                <Button
                  label="Open bills"
                  size="sm"
                  variant="secondary"
                  onPress={() =>
                    router.push(
                      inventoryBillsHref({ status: 'DRAFT', focus: draftBills[0]?.id }) as never,
                    )
                  }
                />
              </View>
            ) : null}
            {/* INVENTORY_HORIZONTAL_PLATFORM (Phase 4.4): approve a SUBMITTED PO. */}
            {item.status === 'SUBMITTED' ? (
              <View className="mt-3 flex-row flex-wrap gap-2">
                <Button
                  label="Approve PO"
                  size="sm"
                  variant="accent"
                  disabled={actionsDisabled}
                  onPress={() => void onApprovePo(item.id)}
                />
                <Text className="text-[11px] text-muted w-full">
                  This order is above your auto-approve threshold and needs approval before a GRN can be recorded.
                </Text>
              </View>
            ) : null}
            {canRecordGrn ? (
              <View className="mt-3">
                <Button
                  label="Record GRN"
                  size="sm"
                  disabled={actionsDisabled}
                  onPress={() => onRecordGrn(item.id)}
                />
              </View>
            ) : null}
          </Card>
        );
      }}
      ListEmptyComponent={
        isLoading ? (
          <View className="gap-3">
            {[1, 2].map((i) => (
              <LoadingSkeleton key={i} className="rounded-xl h-20" />
            ))}
          </View>
        ) : query.trim() ? (
          <EmptyState
            title="No matching purchase orders"
            description="Try a different search term or clear the filters."
          />
        ) : (
          <EmptyState
            title="No purchase orders"
            description={`Create a PO from an approved ${indentLabel.toLowerCase()} to order ${itemLabel.toLowerCase()}s.`}
            action={
              <Button
                label={`Go to ${indentLabelPlural}`}
                variant="secondary"
                size="sm"
                onPress={onGoToIndents}
              />
            }
          />
        )
      }
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: inventoryPageListPadding(), flexGrow: 1 }}
    />
    </View>
  );
}

function GrnsSection({
  listChrome,
  requisitions,
  query,
  isLoading,
  onGoToOrders,
  onLoadMore,
}: {
  listChrome?: React.ReactNode;
  requisitions: Requisition[];
  query: string;
  isLoading?: boolean;
  onGoToOrders: () => void;
  onLoadMore?: () => void;
}) {
  const router = useRouter();
  const grns = useMemo(
    () =>
      allPurchaseOrders(requisitions)
        .flatMap((po) =>
          (po.goodsReceipts ?? []).map((g) => ({
            ...g,
            poNumber: po.poNumber,
            vendorName: po.vendorName,
            poLines: po.lines,
          })),
        )
        .filter((g) => matchesText([g.grnNumber, g.poNumber, g.vendorName], query)),
    [requisitions, query],
  );
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop/tablet tables.
  const { isTablet, isDesktop } = useViewport();
  const tableMode = isTablet || isDesktop;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const toggle = (id: string) => setExpandedId((cur) => (cur === id ? null : id));
  const grnLines = (item: (typeof grns)[number]): PreviewLine[] =>
    item.lines.map((l, idx) => {
      const named = item.poLines.find((p) => p.resourceId === l.resourceId)?.resource?.name;
      return {
        key: `${item.id}-${l.resourceId}-${idx}`,
        name: named ?? 'Item',
        qty: `${Number(l.quantity)} ${l.unit}`,
      };
    });
  return (
    <View className="flex-1 min-h-0">
      {tableMode && grns.length > 0 ? (
        <View
          className="shrink-0"
          style={{
            zIndex: 30,
            elevation: 8,
            backgroundColor: COLORS.surface,
            borderBottomWidth: 1,
            borderBottomColor: COLORS.border,
          }}
        >
          <View className="flex-row items-center px-4 py-2">
            <Text className="flex-[1.2] text-[11px] font-bold text-muted uppercase">GRN</Text>
            <Text className="flex-[1.4] text-[11px] font-bold text-muted uppercase">Vendor</Text>
            <Text className="flex-[1.2] text-[11px] font-bold text-muted uppercase">PO</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Lines</Text>
            <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Date</Text>
            <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase text-right">Actions</Text>
          </View>
        </View>
      ) : null}
    <FlatList
      className="flex-1"
      data={grns}
      keyExtractor={(g) => g.id}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      onEndReached={onLoadMore}
      onEndReachedThreshold={0.4}
      ListHeaderComponent={listChrome ? <>{listChrome}</> : null}
      renderItem={({ item }) => {
        const expanded = expandedId === item.id;
        // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.6.6): desktop row.
        if (tableMode) {
          return (
            <View className="mb-2 rounded-xl border border-border bg-card overflow-hidden">
              <View className="flex-row items-center px-4 py-4">
                <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.grnNumber}</Text>
                <Text className="flex-[1.4] text-sm text-text pr-2" numberOfLines={1}>{item.vendorName || 'Vendor not set'}</Text>
                <Text className="flex-[1.2] text-sm text-muted" numberOfLines={1}>{item.poNumber || '-'}</Text>
                <Text className="flex-1 text-sm text-text text-right">{item.lines.length}</Text>
                <Text className="flex-1 text-sm text-muted text-right">{new Date(item.receivedDate).toLocaleDateString('en-IN')}</Text>
                <View className="flex-[1.6] flex-row flex-wrap justify-end gap-2 pl-2">
                  <Button
                    label="Vendor bills"
                    size="sm"
                    variant="secondary"
                    onPress={() => router.push(inventoryBillsHref({ q: item.vendorName }) as never)}
                  />
                  <Button
                    label="PDF"
                    size="sm"
                    variant="ghost"
                    onPress={() => void downloadReportPdf(`/inventory/pdf/grn/${item.id}`, `grn-${item.grnNumber}.pdf`)}
                  />
                </View>
              </View>
              <View className="px-4 pb-3">
                <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggle(item.id)} />
                {expanded ? <DocumentLines lines={grnLines(item)} /> : null}
              </View>
            </View>
          );
        }
        return (
          <Card className="mb-3 p-4">
          <View className="flex-row items-center justify-between">
            <Text className="text-sm font-bold text-text">{item.grnNumber}</Text>
            <Text className="text-xs text-muted">
              {new Date(item.receivedDate).toLocaleDateString('en-IN')}
            </Text>
          </View>
          <PartyLabel kind="vendor" name={item.vendorName} />
          <Text className="text-xs text-muted mt-1">
            {item.poNumber ? `PO ${item.poNumber}` : 'No PO'}
          </Text>
          <View className="mt-2">
            <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggle(item.id)} />
            {expanded ? <DocumentLines lines={grnLines(item)} /> : null}
          </View>
          {/* INVENTORY_HORIZONTAL_PLATFORM (Phase 9.3): printable GRN PDF. */}
          <View className="flex-row flex-wrap gap-2 mt-3">
            <Button
              label="Go to vendor bills"
              size="sm"
              variant="secondary"
              onPress={() => router.push(inventoryBillsHref({ q: item.vendorName }) as never)}
            />
            <Button
              label="PDF"
              size="sm"
              variant="ghost"
              onPress={() => void downloadReportPdf(`/inventory/pdf/grn/${item.id}`, `grn-${item.grnNumber}.pdf`)}
            />
          </View>
        </Card>
        );
      }}
      ListEmptyComponent={
        isLoading ? (
          <View className="gap-3">
            {[1, 2].map((i) => (
              <LoadingSkeleton key={i} className="rounded-xl h-20" />
            ))}
          </View>
        ) : query.trim() ? (
          <EmptyState
            title="No matching goods receipts"
            description="Try a different search term or clear the filters."
          />
        ) : (
          <EmptyState
            title="No goods receipts"
            description="Record a GRN against a purchase order to bring stock in. Every PO is fully received or cancelled."
            action={
              <Button label="Go to Purchase orders" variant="secondary" size="sm" onPress={onGoToOrders} />
            }
          />
        )
      }
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: inventoryPageListPadding(), flexGrow: 1 }}
    />
    </View>
  );
}

/** INVENTORY_HORIZONTAL_PLATFORM (Phase 4.2/4.3): low-stock reorder queue. */
function ReorderSection({
  listChrome,
  suggestions: allSuggestions,
  query,
  isLoading,
  ordering,
  itemLabel,
  onOrder,
}: {
  listChrome?: React.ReactNode;
  suggestions: ReorderSuggestion[];
  query: string;
  isLoading?: boolean;
  ordering: boolean;
  itemLabel: string;
  onOrder: (resourceIds: string[]) => Promise<void>;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const suggestions = useMemo(
    () => allSuggestions.filter((s) => matchesText([s.name, s.preferredVendor?.name], query)),
    [allSuggestions, query],
  );
  return (
    <FlatList
      className="flex-1"
      data={suggestions}
      keyExtractor={(s) => s.resourceId}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      ListHeaderComponent={
        <View className="pb-2">
          {listChrome}
          <Text className="text-xs text-muted">
            Items below their reorder point. Tap items, then “Order selected” to create an
            auto-approved purchase request + PO (preferred vendor, reorder qty).
          </Text>
          {suggestions.length > 0 ? (
            <View className="flex-row flex-wrap gap-2 mt-3">
              <Button
                label={`Order all (${suggestions.length})`}
                variant="accent"
                size="sm"
                disabled={ordering}
                onPress={() => void onOrder(suggestions.map((s) => s.resourceId))}
              />
              {selected.size > 0 ? (
                <Button
                  label={`Order selected (${selected.size})`}
                  variant="secondary"
                  size="sm"
                  disabled={ordering}
                  onPress={() => void onOrder([...selected])}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      }
      renderItem={({ item }) => {
        const isSelected = selected.has(item.resourceId);
        return (
          <Pressable
            onPress={() =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (next.has(item.resourceId)) next.delete(item.resourceId);
                else next.add(item.resourceId);
                return next;
              })
            }
            className={`mb-2 rounded-xl border ${isSelected ? 'border-primary bg-primary/5' : 'border-border bg-card'}`}
          >
            <View className="p-4">
              <View className="flex-row items-start justify-between gap-2">
                <View className="flex-1 min-w-0">
                  <Text className="text-sm font-bold text-text">{item.name}</Text>
                  <Text className="text-xs text-muted mt-0.5">
                    On hand {item.onHand} {item.unit} · reorder point {item.reorderPoint} · cost ₹{item.catalogRate}/unit
                  </Text>
                  <View className="flex-row flex-wrap gap-2 mt-2">
                    <Badge color="danger" label={`Suggested qty ${item.suggestedQty}`} />
                    {item.preferredVendor ? (
                      <Badge color="neutral" label={`Preferred: ${item.preferredVendor.name}`} />
                    ) : null}
                    {item.leadTimeDays ? <Badge color="neutral" label={`Lead ${item.leadTimeDays}d`} /> : null}
                  </View>
                </View>
                <View className={`w-5 h-5 rounded border items-center justify-center mt-1 ${isSelected ? 'bg-primary border-primary' : 'border-border'}`}>
                  {isSelected ? <Text className="text-white text-xs font-bold">✓</Text> : null}
                </View>
              </View>
            </View>
          </Pressable>
        );
      }}
      ListEmptyComponent={
        isLoading ? (
          <View className="gap-3">
            {[1, 2].map((i) => (
              <LoadingSkeleton key={i} className="rounded-xl h-20" />
            ))}
          </View>
        ) : (
          <EmptyState
            title="No reorder suggestions"
            description={`Every ${itemLabel.toLowerCase()} is above its reorder point. Set a reorder point on an item to get purchase suggestions here.`}
          />
        )
      }
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: inventoryPageListPadding(), flexGrow: 1 }}
    />
  );
}

function CreatePOModal({
  open,
  onClose,
  projectId,
  requisitions,
  initialRequisitionId,
  indentLabel,
  indentLabelPlural,
  itemLabel,
  flowLocked = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  flowLocked?: boolean;
  projectId: string;
  requisitions: Requisition[];
  initialRequisitionId?: string | null;
  indentLabel: string;
  indentLabelPlural: string;
  itemLabel: string;
  onSubmit: (input: {
    poNumber?: string;
    vendorName: string;
    requisitionId: string;
    lines: Array<{ resourceId: string; quantity: number; unit: string; rate: number }>;
  }) => Promise<void>;
}) {
  const { isPhone } = useViewport();
  const tableMode = !isPhone;
  const approved = requisitions.filter(indentAvailableForNewPo);
  const vendorsQ = useVendors();
  const vendors = ((vendorsQ.data ?? []) as PartyRow[]).filter((v) => v.isActive);
  const { data: resourceData } = useResources({ enabled: open });
  const resourcesById = useMemo(() => {
    const map = new Map<string, Resource>();
    for (const r of resourceData?.data ?? []) map.set(r.id, r);
    return map;
  }, [resourceData?.data]);
  const [requisitionId, setRequisitionId] = useState('');
  const [poNumber, setPoNumber] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [rates, setRates] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const formLocked = saving || flowLocked;
  const nextNumbers = useNextProcurementNumbers(projectId, open);

  const req = approved.find((r) => r.id === requisitionId);

  const prefillRatesForIndent = (target: Requisition | undefined) => {
    const next: Record<string, string> = {};
    target?.lines.forEach((l) => {
      if (!l.resourceId) return;
      const catalog = resourcesById.get(l.resourceId);
      const lineUnit = l.unit || catalog?.unit || 'nos';
      const baseCost = Number(l.resource?.costPrice ?? catalog?.costPrice ?? 0);
      const wac = Number(l.resource?.avgCost ?? catalog?.avgCost ?? 0);
      const buy = resolveBuyCost({
        resource: {
          unit: catalog?.unit || lineUnit,
          costPrice: baseCost > 0 ? baseCost : wac > 0 ? wac : null,
          units: catalog?.units ?? undefined,
        },
        unitName: lineUnit,
      });
      if (buy > 0) {
        next[l.resourceId] = String(buy);
      } else if (l.expectedRate != null && Number(l.expectedRate) > 0) {
        next[l.resourceId] = String(l.expectedRate);
      }
    });
    setRates(next);
  };

  // Prefill suggested PO number when the modal opens (user may still edit).
  useEffect(() => {
    if (open && nextNumbers.data?.po) {
      setPoNumber(nextNumbers.data.po);
    }
  }, [open, nextNumbers.data?.po]);

  // D3: when opened from an indent row CTA, preselect that indent and prefill
  // buy cost in the indent line unit (base cost × conversion when blank).
  useEffect(() => {
    if (open && initialRequisitionId) {
      setRequisitionId(initialRequisitionId);
      prefillRatesForIndent(approved.find((r) => r.id === initialRequisitionId));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialRequisitionId, resourcesById]);
  useEffect(() => {
    if (!open) {
      setRequisitionId('');
      setPoNumber('');
      setVendorId('');
      setVendorName('');
      setRates({});
      setError('');
    }
  }, [open]);

  const submit = async () => {
    setError('');
    if (!requisitionId || !vendorName) {
      setError(`Choose an approved ${indentLabel.toLowerCase()} and vendor.`);
      return;
    }
    if (!req) return;
    const lines = req.lines.map((l) => {
      if (!l.resourceId) throw new Error('Requisition line is missing a resource');
      return {
        resourceId: l.resourceId,
        quantity: Number(l.quantity),
        unit: l.unit,
        rate: Number(rates[l.resourceId] ?? 0) || 0,
      };
    });
    setSaving(true);
    try {
      await onSubmit({
        poNumber: poNumber.trim() || undefined,
        vendorName,
        requisitionId,
        lines,
      });
      setRequisitionId('');
      setPoNumber('');
      setVendorId('');
      setVendorName('');
      setRates({});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create PO');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open={open} onClose={onClose} title="New purchase order" closeDisabled={formLocked} fullScreen>
      <Text className="text-xs text-muted mb-3">
        Raise a PO against an approved {indentLabel.toLowerCase()}. Each{' '}
        {indentLabel.toLowerCase()} can have only one PO.
      </Text>
      {approved.length === 0 ? (
        <EmptyState
          title={`No ${indentLabelPlural.toLowerCase()} available`}
          description={`Only approved ${indentLabelPlural.toLowerCase()} without a purchase order can be ordered. Create a new ${indentLabel.toLowerCase()} first - it is approved instantly.`}
        />
      ) : (
        <>
          <Select
            label={`Approved ${indentLabel.toLowerCase()}`}
            value={requisitionId}
            onChange={(v) => {
              setRequisitionId(v ?? '');
              prefillRatesForIndent(approved.find((r) => r.id === v));
            }}
            options={approved.map((r) => ({ title: `${r.reqNumber} (${r.lines.length} lines)`, value: r.id }))}
            disabled={formLocked}
          />
          <View className="h-3" />
          <Input
            label="PO number"
            value={poNumber}
            onChangeText={setPoNumber}
            autoCapitalize="characters"
            placeholder={nextNumbers.data?.po ?? 'Auto'}
            editable={!formLocked}
          />
          <Text className="text-[11px] text-muted mt-1 mb-1">
            Suggested automatically - edit if you need a custom number.
          </Text>
          <View className="h-3" />
          {vendors.length > 0 ? (
            <Select
              label="Vendor (from Parties)"
              value={vendorId || undefined}
              onChange={(v) => {
                setVendorId(v ?? '');
                const party = vendors.find((p) => p.id === v);
                setVendorName(party?.name ?? '');
              }}
              options={vendors.map((v) => ({
                title: v.businessName ? `${v.name} · ${v.businessName}` : v.name,
                value: v.id,
                subtitle: [v.phone, v.gstin].filter(Boolean).join(' · ') || undefined,
              }))}
              placeholder="Choose a vendor"
              disabled={formLocked}
            />
          ) : (
            <Input
              label="Vendor name"
              value={vendorName}
              onChangeText={setVendorName}
              helper="Add vendors under Parties to pick them from a list next time."
              editable={!formLocked}
            />
          )}
          {req ? (
            <View className="mt-3">
              <Text className="text-sm font-bold text-text">Items</Text>
              <Text className="text-[11px] text-muted mb-2">
                Cost ₹ is what you pay the vendor (not the selling price).
              </Text>
              {tableMode ? (
                <View className="rounded-xl border border-border overflow-hidden bg-card">
                  <View className="flex-row items-center px-3 py-2 bg-surface border-b border-border gap-2">
                    <Text className="flex-[2.2] text-[11px] font-bold text-muted uppercase">{itemLabel}</Text>
                    <Text className="w-[88px] text-[11px] font-bold text-muted uppercase text-right">Qty</Text>
                    <Text className="w-[56px] text-[11px] font-bold text-muted uppercase">Unit</Text>
                    <Text className="w-[110px] text-[11px] font-bold text-muted uppercase">Cost ₹</Text>
                  </View>
                  {req.lines.map((l) => (
                    <View key={l.id} className="flex-row items-start px-3 py-2 gap-2 border-b border-border/60 last:border-b-0">
                      <Text className="flex-[2.2] text-sm text-text pt-2.5" numberOfLines={2}>
                        {l.resource?.name ?? l.resourceId}
                      </Text>
                      <Text className="w-[88px] text-sm text-text text-right pt-2.5">{Number(l.quantity)}</Text>
                      <Text className="w-[56px] text-xs text-muted pt-3">{l.unit}</Text>
                      <View className="w-[110px]">
                        <Input
                          compact
                          fullWidth
                          label=""
                          accessibilityLabel="Vendor cost"
                          placeholder="0"
                          value={rates[l.resourceId ?? ''] ?? ''}
                          onChangeText={(v) => {
                            if (l.resourceId) setRates((prev) => ({ ...prev, [l.resourceId]: v }));
                          }}
                          keyboardType="numeric"
                          editable={!formLocked}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              ) : (
                req.lines.map((l) => (
                  <View key={l.id} className="flex-row items-center mb-2 gap-2">
                    <Text className="flex-1 text-xs text-text" numberOfLines={1}>
                      {l.resource?.name ?? l.resourceId} ({l.quantity} {l.unit})
                    </Text>
                    <View className="w-24">
                      <Input
                        label=""
                        placeholder="Cost"
                        value={rates[l.resourceId ?? ''] ?? ''}
                        onChangeText={(v) => {
                          if (l.resourceId) setRates((prev) => ({ ...prev, [l.resourceId]: v }));
                        }}
                        keyboardType="numeric"
                        editable={!formLocked}
                      />
                    </View>
                  </View>
                ))
              )}
            </View>
          ) : null}
          {error ? <Text className="text-danger text-sm mt-2">{error}</Text> : null}
          <View className="h-4" />
          <Button
            label="Create purchase order"
            onPress={submit}
            loading={formLocked}
            disabled={formLocked}
            fullWidth
          />
        </>
      )}
    </ModalShell>
  );
}

function RecordGrnModal({
  open,
  onClose,
  projectId,
  requisitions,
  initialPurchaseOrderId,
  flowLocked = false,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  flowLocked?: boolean;
  projectId: string;
  requisitions: Requisition[];
  initialPurchaseOrderId?: string | null;
  onSubmit: (input: {
    grnNumber?: string;
    purchaseOrderId: string;
    receivedDate: Date;
    lines: Array<{
      resourceId: string;
      quantity: number;
      unit: string;
      batchCode?: string;
      // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.2): receipt lot dates.
      manufacturedAt?: Date;
      expiresAt?: Date;
    }>;
    // INVENTORY_HORIZONTAL_PLATFORM (Phase 5.1): landed costs.
    freightCost?: number;
    insuranceCost?: number;
    handlingCost?: number;
    customsCost?: number;
    landedCostAllocation?: 'QUANTITY' | 'VALUE';
    // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.6): receiving warehouse.
    locationId?: string;
  }) => Promise<void>;
}) {
  const { isPhone } = useViewport();
  const tableMode = !isPhone;
  // Locked rule: list only non-cancelled POs that are NOT yet fully received.
  const eligiblePos = allPurchaseOrders(requisitions).filter(poAvailableForNewGrn);
  const [poId, setPoId] = useState('');
  const [grnNumber, setGrnNumber] = useState('');
  const [receivedDate, setReceivedDate] = useState(todayDateOnly());
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 5.1): landed cost allocation.
  const [freight, setFreight] = useState('');
  const [insurance, setInsurance] = useState('');
  const [handling, setHandling] = useState('');
  const [customs, setCustoms] = useState('');
  const [allocation, setAllocation] = useState<'QUANTITY' | 'VALUE'>('QUANTITY');
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.6/9.6): receiving warehouse + per-line batch codes.
  const [batchCodes, setBatchCodes] = useState<Record<string, string>>({});
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.2): per-line mfg/expiry dates.
  const [batchMfg, setBatchMfg] = useState<Record<string, string>>({});
  const [batchExp, setBatchExp] = useState<Record<string, string>>({});
  const [locationId, setLocationId] = useState('');
  const { data: warehouses } = useWarehouses();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const formLocked = saving || flowLocked;
  const nextNumbers = useNextProcurementNumbers(projectId, open);

  const selectedPo = eligiblePos.find((po) => po.id === poId) ?? null;

  // Remaining qty per resource (PO line qty minus cumulative GRN receipts).
  const remaining = selectedPo ? poRemainingByResource(selectedPo) : new Map<string, number>();

  const onSelectPo = (id: string) => {
    setPoId(id);
    const po = eligiblePos.find((p) => p.id === id);
    if (!po) return;
    const rem = poRemainingByResource(po);
    const next: Record<string, string> = {};
    for (const l of po.lines) {
      const qty = rem.get(l.resourceId) ?? 0;
      if (qty > 0) next[l.resourceId] = String(qty);
    }
    setQuantities(next);
  };

  // Prefill suggested GRN number when the modal opens (user may still edit).
  useEffect(() => {
    if (open && nextNumbers.data?.grn) {
      setGrnNumber(nextNumbers.data.grn);
    }
  }, [open, nextNumbers.data?.grn]);

  // D4: when opened from a PO row CTA, preselect that PO and prefill remaining
  // quantities. Clear everything when the modal closes.
  useEffect(() => {
    if (open && initialPurchaseOrderId) {
      onSelectPo(initialPurchaseOrderId);
    }
  }, [open, initialPurchaseOrderId]);
  useEffect(() => {
    if (!open) {
      setPoId('');
      setGrnNumber('');
      setQuantities({});
      setError('');
      setReceivedDate(todayDateOnly());
      setBatchCodes({});
      setBatchMfg({});
      setBatchExp({});
      setLocationId('');
    }
  }, [open]);

  const submit = async () => {
    setError('');
    if (!poId) {
      setError('Choose a purchase order.');
      return;
    }
    if (!selectedPo) return;
    const lines = selectedPo.lines
      .map((l) => {
        const qty = Number(quantities[l.resourceId] ?? 0) || 0;
        return {
          resourceId: l.resourceId,
          quantity: qty,
          unit: l.unit,
          // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.3/9.6): per-line batch code.
          batchCode: batchCodes[l.resourceId]?.trim() || undefined,
          // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.2): per-line lot dates.
          ...(batchMfg[l.resourceId]?.trim() ? { manufacturedAt: new Date(batchMfg[l.resourceId]) } : {}),
          ...(batchExp[l.resourceId]?.trim() ? { expiresAt: new Date(batchExp[l.resourceId]) } : {}),
        };
      })
      .filter((l) => l.quantity > 0);
    if (lines.length === 0) {
      setError('Enter a quantity to receive for at least one line.');
      return;
    }
    setSaving(true);
    try {
      await onSubmit({
        grnNumber: grnNumber.trim() || undefined,
        purchaseOrderId: poId,
        receivedDate: new Date(receivedDate),
        lines,
        freightCost: freight === '' ? undefined : Number(freight),
        insuranceCost: insurance === '' ? undefined : Number(insurance),
        handlingCost: handling === '' ? undefined : Number(handling),
        customsCost: customs === '' ? undefined : Number(customs),
        landedCostAllocation: allocation,
        // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.6): receiving warehouse.
        locationId: locationId || undefined,
      });
      setPoId('');
      setGrnNumber('');
      setQuantities({});
      setFreight('');
      setInsurance('');
      setHandling('');
      setCustoms('');
      setBatchCodes({});
      setBatchMfg({});
      setBatchExp({});
      setLocationId('');
      setReceivedDate(todayDateOnly());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to record GRN');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open={open} onClose={onClose} title="Record goods receipt" closeDisabled={formLocked} fullScreen>
      <Text className="text-xs text-muted mb-3">
        Receiving stock updates the on-hand balance and logs a stock movement. Partial receipts
        are allowed until the PO is fully received.
      </Text>
      {eligiblePos.length === 0 ? (
        <EmptyState
          title="No POs awaiting receipt"
          description="Every purchase order is fully received or cancelled. Create a new PO to receive more stock."
        />
      ) : (
        <>
          <Select
            label="Purchase order"
            value={poId}
            onChange={(v) => onSelectPo(v ?? '')}
            options={eligiblePos.map((po) => ({
              title: `${po.poNumber} · ${po.vendorName ?? 'Vendor'}`,
              value: po.id,
            }))}
            disabled={formLocked}
          />
          <View className="h-3" />
          <Input
            label="GRN number"
            value={grnNumber}
            onChangeText={setGrnNumber}
            autoCapitalize="characters"
            placeholder={nextNumbers.data?.grn ?? 'Auto'}
            editable={!formLocked}
          />
          <Text className="text-[11px] text-muted mt-1 mb-1">
            Suggested automatically - edit if you need a custom number.
          </Text>
          <View className="h-3" />
          <DateField
            label="Received date"
            value={receivedDate}
            onChange={setReceivedDate}
            fullWidth
            disabled={formLocked}
          />
          {/* INVENTORY_HORIZONTAL_PLATFORM (Phase 8.6): receiving warehouse picker. */}
          <Select
            label="Receive into warehouse (optional)"
            value={locationId || undefined}
            onChange={(v) => setLocationId(v ?? '')}
            options={(warehouses ?? []).map((w: Warehouse) => ({ title: w.name, value: w.id }))}
            placeholder="Company default warehouse"
            disabled={formLocked}
          />
          {/* INVENTORY_HORIZONTAL_PLATFORM (Phase 8.3/9.6): per-line batch codes. */}
          {selectedPo ? (
            <View className="mt-3">
              <Text className="text-sm font-bold text-text">Items to receive</Text>
              <Text className="text-[11px] text-muted mb-2">
                Enter the quantity arriving now. Remaining is what is still open on this PO.
              </Text>
              {tableMode ? (
                <View className="rounded-xl border border-border overflow-hidden bg-card">
                  <View className="flex-row items-center px-3 py-2 bg-surface border-b border-border gap-1.5">
                    <Text className="flex-[1.8] text-[11px] font-bold text-muted uppercase">Item</Text>
                    <Text className="w-[72px] text-[11px] font-bold text-muted uppercase text-right">Left</Text>
                    <Text className="w-[80px] text-[11px] font-bold text-muted uppercase">Qty</Text>
                    <Text className="flex-1 text-[11px] font-bold text-muted uppercase">Batch</Text>
                    <Text className="w-[140px] text-[11px] font-bold text-muted uppercase">Mfg</Text>
                    <Text className="w-[140px] text-[11px] font-bold text-muted uppercase">Expiry</Text>
                  </View>
                  {selectedPo.lines.map((l) => {
                    const rem = remaining.get(l.resourceId) ?? 0;
                    if (rem <= 0) return null;
                    return (
                      <View key={l.id} className="flex-row items-start px-3 py-2 gap-1.5 border-b border-border/60 last:border-b-0">
                        <View className="flex-[1.8] min-w-0 pt-2">
                          <Text className="text-sm text-text" numberOfLines={2}>
                            {l.resource?.name ?? l.resourceId}
                          </Text>
                          <Text className="text-[11px] text-muted">{l.unit}</Text>
                        </View>
                        <Text className="w-[72px] text-xs text-muted text-right pt-3">{rem}</Text>
                        <View className="w-[80px]">
                          <Input
                            compact
                            fullWidth
                            label=""
                            accessibilityLabel="Receive quantity"
                            placeholder="Qty"
                            value={quantities[l.resourceId] ?? String(rem)}
                            onChangeText={(v) => setQuantities((prev) => ({ ...prev, [l.resourceId]: v }))}
                            keyboardType="numeric"
                            editable={!formLocked}
                          />
                        </View>
                        <View className="flex-1 min-w-0">
                          <Input
                            compact
                            fullWidth
                            label=""
                            accessibilityLabel="Batch code"
                            value={batchCodes[l.resourceId] ?? ''}
                            onChangeText={(v) => setBatchCodes((prev) => ({ ...prev, [l.resourceId]: v }))}
                            autoCapitalize="characters"
                            placeholder="LOT"
                            editable={!formLocked}
                          />
                        </View>
                        <View className="w-[140px]">
                          <DateField
                            compact
                            fullWidth
                            accessibilityLabel="Manufacture date"
                            value={batchMfg[l.resourceId] ?? ''}
                            onChange={(v) => setBatchMfg((prev) => ({ ...prev, [l.resourceId]: v }))}
                            maximumDate={receivedDate || undefined}
                            placeholder="Mfg"
                            clearable
                            disabled={formLocked}
                          />
                        </View>
                        <View className="w-[140px]">
                          <DateField
                            compact
                            fullWidth
                            accessibilityLabel="Expiry date"
                            value={batchExp[l.resourceId] ?? ''}
                            onChange={(v) => setBatchExp((prev) => ({ ...prev, [l.resourceId]: v }))}
                            minimumDate={batchMfg[l.resourceId] || receivedDate || undefined}
                            placeholder="Expiry"
                            clearable
                            disabled={formLocked}
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : (
                selectedPo.lines.map((l) => {
                  const rem = remaining.get(l.resourceId) ?? 0;
                  if (rem <= 0) return null;
                  return (
                    <View key={l.id} className="mb-2">
                      <View className="flex-row items-center mb-1 gap-2">
                        <Text className="flex-1 text-xs text-text" numberOfLines={1}>
                          {l.resource?.name ?? l.resourceId} (remaining {rem} {l.unit})
                        </Text>
                        <View className="w-24">
                          <Input
                            label=""
                            placeholder="Qty"
                            value={quantities[l.resourceId] ?? String(rem)}
                            onChangeText={(v) => setQuantities((prev) => ({ ...prev, [l.resourceId]: v }))}
                            keyboardType="numeric"
                            editable={!formLocked}
                          />
                        </View>
                      </View>
                      <Input
                        label="Batch / lot code (optional)"
                        value={batchCodes[l.resourceId] ?? ''}
                        onChangeText={(v) => setBatchCodes((prev) => ({ ...prev, [l.resourceId]: v }))}
                        autoCapitalize="characters"
                        placeholder="e.g. LOT-2026-A"
                        editable={!formLocked}
                      />
                      <FormRow className="mt-1">
                        <DateField
                          label="Mfg date (optional)"
                          value={batchMfg[l.resourceId] ?? ''}
                          onChange={(v) => setBatchMfg((prev) => ({ ...prev, [l.resourceId]: v }))}
                          maximumDate={receivedDate || undefined}
                          placeholder="Optional"
                          clearable
                          fullWidth
                          disabled={formLocked}
                        />
                        <DateField
                          label="Expiry date (optional)"
                          value={batchExp[l.resourceId] ?? ''}
                          onChange={(v) => setBatchExp((prev) => ({ ...prev, [l.resourceId]: v }))}
                          minimumDate={batchMfg[l.resourceId] || receivedDate || undefined}
                          placeholder="Optional"
                          clearable
                          fullWidth
                          disabled={formLocked}
                        />
                      </FormRow>
                    </View>
                  );
                })
              )}
            </View>
          ) : null}
          {/* INVENTORY_HORIZONTAL_PLATFORM (Phase 5.1): landed costs. */}
          <View className="mt-4 p-3 rounded-xl border border-border bg-surface">
            <Text className="text-sm font-bold text-text mb-1">Landed costs (optional)</Text>
            <Text className="text-[11px] text-muted mb-2">
              Extra acquisition costs are added to each item's unit cost (by quantity or by value)
              and update the weighted-average cost.
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <View className="flex-1 min-w-[130px]">
                <Input
                  label="Freight (₹)"
                  value={freight}
                  onChangeText={setFreight}
                  keyboardType="numeric"
                  placeholder="0"
                  editable={!formLocked}
                />
              </View>
              <View className="flex-1 min-w-[130px]">
                <Input
                  label="Insurance (₹)"
                  value={insurance}
                  onChangeText={setInsurance}
                  keyboardType="numeric"
                  placeholder="0"
                  editable={!formLocked}
                />
              </View>
              <View className="flex-1 min-w-[130px]">
                <Input
                  label="Handling (₹)"
                  value={handling}
                  onChangeText={setHandling}
                  keyboardType="numeric"
                  placeholder="0"
                  editable={!formLocked}
                />
              </View>
              <View className="flex-1 min-w-[130px]">
                <Input
                  label="Customs (₹)"
                  value={customs}
                  onChangeText={setCustoms}
                  keyboardType="numeric"
                  placeholder="0"
                  editable={!formLocked}
                />
              </View>
            </View>
            <Select
              label="Allocate by"
              value={allocation}
              onChange={(v) => v && setAllocation(v as 'QUANTITY' | 'VALUE')}
              options={[
                { title: 'Quantity (same per unit)', value: 'QUANTITY' },
                { title: 'Value (proportional to line value)', value: 'VALUE' },
              ]}
              disabled={formLocked}
            />
          </View>
          {error ? <Text className="text-danger text-sm mt-2">{error}</Text> : null}
          <View className="h-4" />
          <Button
            label="Record GRN"
            onPress={submit}
            loading={formLocked}
            disabled={formLocked}
            fullWidth
          />
        </>
      )}
    </ModalShell>
  );
}

