import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Badge, Button, EmptyState, LoadingSkeleton, toast, BusyOverlay, useBusy } from '@/components/ui';
import { useAuthStore } from '@/stores/auth.store';
import { useViewport } from '@/hooks/useViewport';
import {
  useSalesOrdersInfinite,
  useCreateSalesOrder,
  useSalesOrderAction,
  useInvoiceFromSalesOrder,
  useDeliveryChallansInfinite,
  useCreateDeliveryChallan,
  useChallanTransition,
  useChallanReturn,
  useSalesReturnsInfinite,
  useCreateSalesReturn,
  useApproveSalesReturn,
  usePurchaseReturnsInfinite,
  useCreatePurchaseReturn,
  useCreditNotesInfinite,
  useDebitNotesInfinite,
  useIssueCreditNote,
  useIssueDebitNote,
  type SalesOrder, type DeliveryChallan, type SalesReturn, type PurchaseReturn, type CreditNote, type DebitNote,
} from '@/services/sales.queries';
import {
  NewSalesOrderModal, NewChallanModal, SalesReturnModal, PurchaseReturnModal, DispatchChallanSheet, ChallanReturnModal,
} from '@/components/inventory/TransactionModals';
import { GstTaxModeToggle, type InvoiceTaxModeValue } from '@/components/inventory/GstTaxModeToggle';
import { useCompany } from '@/services/settings.queries';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { SegmentedTabsInline, type SegmentedTab } from '@/components/inventory/SegmentedTabs';
import { InventoryFilterBar } from '@/components/inventory/InventoryFilterBar';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
import { useInventoryServerSearch, inventorySearchHint } from '@/hooks/useInventoryServerSearch';
import { useFocusedRow } from '@/hooks/useFocusedRow';
import { matchesStatus, matchesText } from '@/utils/inventory-filters';
import {
  inventoryBillsHref,
  inventoryInvoiceDetailHref,
  inventoryInvoicesHref,
  inventorySalesHref,
} from '@/utils/navigation-paths';
import { downloadReportPdf } from '@/services/report-download';
import { CashBookPanel } from '@/components/inventory/CashBookPanel';
import { DeliveryScheduleView } from '@/components/inventory/DeliverySchedule';
import { DocumentLines, ExpandHint, PartyLabel, type PreviewLine } from '@/components/inventory/DocumentLinePreview';
import {
  InventoryScreenList,
  InventoryScrollChrome,
} from '@/components/inventory/InventoryScreenList';
import { RowActionsMenu } from '@/components/inventory/RowActionsMenu';
import { SalesOrderListRow } from '@/components/inventory/SalesOrderListRow';

type SoInvoiceConfirm = {
  salesOrderId: string;
  customerName: string;
  label: string;
  /** When set, deliver this challan before creating the invoice. */
  deliverChallanId?: string;
  /** Delivery focus id for post-nav (challan id). */
  focusDeliveryId?: string;
};

type Tab = 'orders' | 'schedule' | 'deliveries' | 'returns' | 'notes' | 'cash';
/** Tabs rendered by the shared filtered list (schedule + cash have their own panels). */
type ListTab = Exclude<Tab, 'cash' | 'schedule'>;

const BASE_TABS: readonly SegmentedTab<Tab>[] = [
  { value: 'orders', label: 'Sales orders' },
  { value: 'schedule', label: 'Schedule' },
  { value: 'deliveries', label: 'Deliveries' },
  { value: 'returns', label: 'Returns' },
  { value: 'notes', label: 'Credit/Debit notes' },
];

/** Status chips per tab - values match the row `status` field for each list. */
const STATUS_TABS: Record<ListTab, readonly SegmentedTab<string>[]> = {
  orders: [
    { value: 'ALL', label: 'All' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'DELIVERED', label: 'Delivered' },
    { value: 'INVOICED', label: 'Invoiced' },
    { value: 'CANCELLED', label: 'Cancelled' },
  ],
  deliveries: [
    { value: 'ALL', label: 'All' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'DISPATCHED', label: 'Dispatched' },
    { value: 'DELIVERED', label: 'Delivered' },
    { value: 'CANCELLED', label: 'Cancelled' },
  ],
  returns: [
    { value: 'ALL', label: 'All' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'ISSUED', label: 'Issued' },
    { value: 'VOID', label: 'Void' },
  ],
  notes: [
    { value: 'ALL', label: 'All' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'ISSUED', label: 'Issued' },
    { value: 'VOID', label: 'Void' },
  ],
};

/**
 * After invoicing a sales order, open the new invoice directly (Back returns to
 * this order). Falls back to the invoice list filtered by customer when the API
 * response has no invoice id.
 */
function invoiceHrefFromSalesOrder(
  invoiceId: string | undefined,
  order: { id: string; customerName: string },
): string {
  if (!invoiceId) return inventoryInvoicesHref({ q: order.customerName });
  return inventoryInvoiceDetailHref(invoiceId, inventorySalesHref({ tab: 'orders', focus: order.id }));
}

/** A return points back at the invoice (sales) or bill (purchase) it came from. */
function returnSourceHref(item: SalesReturn | PurchaseReturn): string {
  if ('customerName' in item) {
    const sales = item as SalesReturn;
    return sales.invoiceId
      ? inventoryInvoicesHref({ focus: sales.invoiceId })
      : inventoryInvoicesHref({ q: sales.customerName });
  }
  const purchase = item as PurchaseReturn;
  return purchase.billId
    ? inventoryBillsHref({ focus: purchase.billId })
    : inventoryBillsHref({ q: purchase.vendorName });
}

const SEARCH_PLACEHOLDER: Record<ListTab, string> = {
  orders: 'Search SO #, customer, notes…',
  deliveries: 'Search challan #, customer, SO #…',
  returns: 'Search return #, party, reason…',
  notes: 'Search note #, party…',
};

const STATUS_COLOR: Record<string, 'success' | 'warning' | 'neutral' | 'danger'> = {
  DRAFT: 'neutral',
  CONFIRMED: 'warning',
  DELIVERED: 'success',
  INVOICED: 'success',
  CANCELLED: 'danger',
  DISPATCHED: 'warning',
  ISSUED: 'success',
  VOID: 'danger',
};

export default function InventorySalesScreen() {
  const { translate } = useInventoryLanguage();
  const router = useRouter();
  const { busy, run } = useBusy();
  // Desktop/tablet get multi-line tables; phones keep the card list.
  const { isPhone, isTablet, isDesktop } = useViewport();
  const tableMode = isTablet || isDesktop;
  const projectId = useAuthStore((s) => s.user?.defaultProjectId ?? '');
  const TABS = useMemo(() => {
    const cash = { value: 'cash' as const, label: isPhone ? 'Cash' : 'Cash book' };
    if (!isPhone) return [...BASE_TABS, cash] as const;
    // Shorter labels so phone pills wrap cleanly without horizontal scroll.
    return [
      { value: 'orders' as const, label: 'Orders' },
      { value: 'schedule' as const, label: 'Schedule' },
      { value: 'deliveries' as const, label: 'Deliveries' },
      { value: 'returns' as const, label: 'Returns' },
      { value: 'notes' as const, label: 'Notes' },
      cash,
    ] as const;
  }, [isPhone]);
  const filters = useInventoryListFilters({ defaultTab: 'orders' });
  const tab = (TABS.some((t) => t.value === filters.tab) ? filters.tab : 'orders') as Tab;
  const setTab = filters.setTab;
  const [soOpen, setSoOpen] = useState(false);
  const [challanOpen, setChallanOpen] = useState(false);
  const [dispatchChallan, setDispatchChallan] = useState<DeliveryChallan | null>(null);
  const [returnChallan, setReturnChallan] = useState<DeliveryChallan | null>(null);
  const [salesReturnOpen, setSalesReturnOpen] = useState(false);
  const [purchaseReturnOpen, setPurchaseReturnOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [soInvoiceConfirm, setSoInvoiceConfirm] = useState<SoInvoiceConfirm | null>(null);
  const [soInvoiceTaxMode, setSoInvoiceTaxMode] = useState<InvoiceTaxModeValue>('GST');
  const toggleExpanded = (id: string) => setExpandedId((cur) => (cur === id ? null : id));
  const approveSalesReturn = useApproveSalesReturn();
  const { data: company } = useCompany();
  const hasCompanyGstin = Boolean(company?.gstin?.trim());

  const ordersServerSearch = useInventoryServerSearch(filters.query);
  const orders = useSalesOrdersInfinite({
    search: ordersServerSearch.apiSearchQuery,
    status: filters.status,
    enabled: tab === 'orders' && !ordersServerSearch.isSearchReloading,
  });
  const orderList = useMemo(
    () =>
      tab === 'orders' && ordersServerSearch.isSearchReloading
        ? []
        : (orders.data?.pages.flatMap((p) => p.data) ?? []),
    [orders.data?.pages, tab, ordersServerSearch.isSearchReloading],
  );
  const ordersTotal = orders.data?.pages[0]?.meta.total ?? orderList.length;
  const listSearch = filters.debouncedQuery;
  const listStatus = filters.status;
  const challans = useDeliveryChallansInfinite({
    search: listSearch,
    status: listStatus,
    enabled: tab === 'deliveries',
  });
  const salesReturns = useSalesReturnsInfinite({
    search: listSearch,
    status: listStatus,
    enabled: tab === 'returns',
  });
  const purchaseReturns = usePurchaseReturnsInfinite({
    search: listSearch,
    status: listStatus,
    enabled: tab === 'returns',
  });
  const creditNotes = useCreditNotesInfinite({
    search: listSearch,
    status: listStatus,
    enabled: tab === 'notes',
  });
  const debitNotes = useDebitNotesInfinite({
    search: listSearch,
    status: listStatus,
    enabled: tab === 'notes',
  });
  const challanList = useMemo(
    () => challans.data?.pages.flatMap((p) => p.data) ?? [],
    [challans.data?.pages],
  );
  const salesReturnList = useMemo(
    () => salesReturns.data?.pages.flatMap((p) => p.data) ?? [],
    [salesReturns.data?.pages],
  );
  const purchaseReturnList = useMemo(
    () => purchaseReturns.data?.pages.flatMap((p) => p.data) ?? [],
    [purchaseReturns.data?.pages],
  );
  const issueCreditNote = useIssueCreditNote();
  const issueDebitNote = useIssueDebitNote();

  const createSO = useCreateSalesOrder();
  const soAction = useSalesOrderAction();
  const invoiceFromSO = useInvoiceFromSalesOrder();
  const createChallan = useCreateDeliveryChallan();
  const challanTransition = useChallanTransition();
  const challanReturn = useChallanReturn();
  const createSalesReturn = useCreateSalesReturn();
  const createPurchaseReturn = useCreatePurchaseReturn();

  useEffect(() => {
    if (soInvoiceConfirm) {
      setSoInvoiceTaxMode(hasCompanyGstin ? 'GST' : 'NON_GST');
    }
  }, [soInvoiceConfirm, hasCompanyGstin]);

  const confirmSoInvoice = () => {
    if (!soInvoiceConfirm) return;
    const pending = soInvoiceConfirm;
    const taxMode: InvoiceTaxModeValue = hasCompanyGstin ? soInvoiceTaxMode : 'NON_GST';
    void run(async () => {
      if (pending.deliverChallanId) {
        await challanTransition.mutateAsync({ id: pending.deliverChallanId, action: 'deliver' });
      }
      const r = await invoiceFromSO.mutateAsync({
        id: pending.salesOrderId,
        input: { taxMode },
      });
      toast.success(
        pending.deliverChallanId
          ? `Delivered · Invoice ${r.invoiceNumber} created`
          : `Invoice ${r.invoiceNumber} created`,
      );
      if (r.creditLimitWarning) toast.warning(r.creditLimitWarning);
      setSoInvoiceConfirm(null);
      if (pending.focusDeliveryId) {
        router.push(
          (r.id
            ? inventoryInvoiceDetailHref(
                r.id,
                inventorySalesHref({ tab: 'deliveries', focus: pending.focusDeliveryId }),
              )
            : inventoryInvoicesHref({ q: pending.customerName })) as never,
        );
      } else {
        const order = orderList.find((o) => o.id === pending.salesOrderId);
        router.push(
          (order
            ? invoiceHrefFromSalesOrder(r.id, order)
            : inventoryInvoicesHref({ q: pending.customerName })) as never,
        );
      }
    });
  };

  const renderOrder = ({ item }: { item: SalesOrder }) => (
    <SalesOrderListRow
      item={item}
      expanded={expandedId === item.id}
      tableMode={tableMode}
      focusedClassName={focusedClassName(item.id)}
      busy={busy}
      run={run}
      onToggleExpand={() => toggleExpanded(item.id)}
      onInvoice={() =>
        setSoInvoiceConfirm({
          salesOrderId: item.id,
          customerName: item.customerName,
          label: item.soNumber,
        })
      }
      onOpenDeliveries={() => setTab('deliveries')}
      soAction={soAction}
      createChallan={createChallan}
    />
  );

  const renderChallan = ({ item }: { item: DeliveryChallan }) => {
    const expanded = expandedId === item.id;
    const linesPreview = (
      <View className={tableMode ? 'px-4 pb-3' : 'mt-2'}>
        <ExpandHint
          expanded={expanded}
          count={item.lineCount ?? item.lines.length}
          onPress={() => toggleExpanded(item.id)}
        />
        {expanded && item.lines.length > 0 ? (
          <DocumentLines
            lines={item.lines.map((l) => ({
              key: l.id,
              name: l.itemName,
              qty: `${Number(l.quantity)} ${l.unit}`,
              meta: `₹${Number(l.rate).toFixed(2)}`,
            }))}
          />
        ) : null}
      </View>
    );
    if (tableMode) {
      return (
        <View className={`mb-2 rounded-xl border border-border bg-card overflow-hidden ${focusedClassName(item.id)}`}>
        <View className="flex-row items-center px-4 py-4">
          <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.dcNumber}</Text>
          <Text className="flex-[1.4] text-sm text-text pr-2" numberOfLines={1}>{item.customerName}</Text>
          <View className="flex-1">
            <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
          </View>
          <Text className="flex-1 text-sm text-text text-right">
            {item.lineCount ?? item.lines.length} line(s)
          </Text>
          <View className="flex-[1.6] flex-row flex-wrap justify-end gap-2 pl-2">
            {item.status === 'DRAFT' ? (
              <Button label="Dispatch (stock OUT)" size="sm" variant="accent" onPress={() => setDispatchChallan(item)} />
            ) : null}
            {item.status === 'DISPATCHED' ? (
              <>
                <Button label="Return on-site" size="sm" variant="secondary" onPress={() => setReturnChallan(item)} />
                <Button label="Deliver" size="sm" variant="secondary" disabled={busy} onPress={() => void run(async () => {
                  await challanTransition.mutateAsync({ id: item.id, action: 'deliver' });
                  toast.success('Delivered');
                })} />
                {item.salesOrder ? (
                  <Button
                    label="Deliver & Invoice"
                    size="sm"
                    variant="accent"
                    disabled={busy}
                    onPress={() =>
                      setSoInvoiceConfirm({
                        salesOrderId: item.salesOrder!.id,
                        customerName: item.customerName,
                        label: item.dcNumber,
                        deliverChallanId: item.id,
                        focusDeliveryId: item.id,
                      })
                    }
                  />
                ) : null}
              </>
            ) : null}
            <Button label="PDF" size="sm" variant="ghost" onPress={() => void downloadReportPdf(`/inventory/pdf/delivery-challans/${item.id}`, `dc-${item.dcNumber}.pdf`)} />
          </View>
        </View>
        {linesPreview}
        </View>
      );
    }
    return (
      <Card className={`mb-2 p-4 ${focusedClassName(item.id)}`}>
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className="text-sm font-bold text-text">{item.dcNumber}</Text>
            <PartyLabel kind="customer" name={item.customerName} />
            <Text className="text-[11px] text-muted mt-0.5">
              {item.salesOrder ? `From ${item.salesOrder.soNumber}` : 'No sales order'}
            </Text>
          </View>
          <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
        </View>
        {linesPreview}
        <View className="flex-row flex-wrap gap-2 mt-3">
          {item.status === 'DRAFT' ? (
            <Button label="Dispatch (stock OUT)" size="sm" variant="accent" onPress={() => setDispatchChallan(item)} />
          ) : null}
          {item.status === 'DISPATCHED' ? (
            <>
              <Button label="Return on-site / Unsold" size="sm" variant="secondary" onPress={() => setReturnChallan(item)} />
              <Button label="Deliver" size="sm" variant="secondary" disabled={busy} onPress={() => void run(async () => {
                await challanTransition.mutateAsync({ id: item.id, action: 'deliver' });
                toast.success('Delivered');
              })} />
              {item.salesOrder ? (
                <Button
                  label="Deliver & Invoice"
                  size="sm"
                  variant="accent"
                  disabled={busy}
                  onPress={() =>
                    setSoInvoiceConfirm({
                      salesOrderId: item.salesOrder!.id,
                      customerName: item.customerName,
                      label: item.dcNumber,
                      deliverChallanId: item.id,
                      focusDeliveryId: item.id,
                    })
                  }
                />
              ) : null}
            </>
          ) : null}
          <Button label="PDF" size="sm" variant="ghost" onPress={() => void downloadReportPdf(`/inventory/pdf/delivery-challans/${item.id}`, `dc-${item.dcNumber}.pdf`)} />
        </View>
      </Card>
    );
  };

  const renderReturn = ({ item }: { item: SalesReturn | PurchaseReturn }) => {
    const isSales = 'customerName' in item;
    const party = isSales ? item.customerName : (item as PurchaseReturn).vendorName;
    const note = isSales ? (item as SalesReturn).creditNote : (item as PurchaseReturn).debitNote;
    const noteLabel = note ? ('creditNoteNumber' in note ? note.creditNoteNumber : note.debitNoteNumber) : null;
    const isPending = item.status === 'DRAFT';
    const expanded = expandedId === item.id;
    const linesPreview = (
      <View className={tableMode ? 'px-4 pb-3' : 'mt-2'}>
        <ExpandHint
          expanded={expanded}
          count={item.lineCount ?? item.lines.length}
          onPress={() => toggleExpanded(item.id)}
        />
        {expanded && item.lines.length > 0 ? (
          <DocumentLines
            lines={item.lines.map((l) => ({
              key: l.id,
              name: l.itemName,
              qty: `${Number(l.quantity)} ${l.unit}`,
              meta: 'rate' in l ? `₹${Number(l.rate).toFixed(2)}` : undefined,
            }))}
          />
        ) : null}
      </View>
    );

    if (tableMode) {
      return (
        <View className={`mb-2 rounded-xl border border-border bg-card overflow-hidden ${focusedClassName(item.id)}`}>
        <View className="flex-row items-center px-4 py-4">
          <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.returnNumber}</Text>
          <Text className="flex-[1.4] text-sm text-text pr-2" numberOfLines={1}>{party}</Text>
          <Text className="flex-1 text-sm text-muted">{isSales ? 'Sales return' : 'Purchase return'}</Text>
          <View className="flex-1">
            <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
          </View>
          <Text className="flex-1 text-sm font-semibold text-text text-right">₹{Number(item.total).toFixed(2)}</Text>
          <View className="flex-[1.6] flex-row justify-end gap-2 pl-2">
            {isSales && isPending ? (
              <Button
                label="Approve & Restock"
                size="sm"
                variant="accent"
                disabled={busy}
                onPress={() =>
                  void run(async () => {
                    await approveSalesReturn.mutateAsync({ returnId: item.id });
                    toast.success(`Sales return ${item.returnNumber} approved & stock restocked.`);
                  })
                }
              />
            ) : null}
            {note && 'creditNoteNumber' in note ? (
              <Button
                label="CN PDF"
                size="sm"
                variant="ghost"
                onPress={() =>
                  void downloadReportPdf(`/inventory/pdf/credit-notes/${note.id}`, `credit-note-${note.creditNoteNumber}.pdf`)
                }
              />
            ) : null}
            {note && 'debitNoteNumber' in note ? (
              <Button
                label="DN PDF"
                size="sm"
                variant="ghost"
                onPress={() =>
                  void downloadReportPdf(`/inventory/pdf/debit-notes/${note.id}`, `debit-note-${note.debitNoteNumber}.pdf`)
                }
              />
            ) : null}
            <Button
              label={isSales ? 'Invoices' : 'Vendor bills'}
              size="sm"
              variant="secondary"
              onPress={() => router.push(returnSourceHref(item) as never)}
            />
          </View>
        </View>
        {linesPreview}
        </View>
      );
    }
    return (
      <Card className={`mb-2 p-4 ${focusedClassName(item.id)}`}>
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className="text-sm font-bold text-text">{item.returnNumber}</Text>
            <PartyLabel kind={isSales ? 'customer' : 'vendor'} name={party} />
            <Text className="text-[11px] text-muted mt-0.5">
              {isSales ? 'Sales return' : 'Purchase return'} · ₹{Number(item.total).toFixed(2)}
              {noteLabel ? ` · ${noteLabel}` : ''}
            </Text>
          </View>
          <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
        </View>
        {linesPreview}
        <View className="flex-row flex-wrap gap-2 mt-3">
          {isSales && isPending ? (
            <Button
              label="Approve & Restock"
              size="sm"
              variant="accent"
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  await approveSalesReturn.mutateAsync({ returnId: item.id });
                  toast.success(`Sales return ${item.returnNumber} approved & restocked.`);
                })
              }
            />
          ) : null}
          {note && 'creditNoteNumber' in note ? (
            <Button
              label="Credit note PDF"
              size="sm"
              variant="ghost"
              onPress={() =>
                void downloadReportPdf(`/inventory/pdf/credit-notes/${note.id}`, `credit-note-${note.creditNoteNumber}.pdf`)
              }
            />
          ) : null}
          {note && 'debitNoteNumber' in note ? (
            <Button
              label="Debit note PDF"
              size="sm"
              variant="ghost"
              onPress={() =>
                void downloadReportPdf(`/inventory/pdf/debit-notes/${note.id}`, `debit-note-${note.debitNoteNumber}.pdf`)
              }
            />
          ) : null}
          <Button
            label={isSales ? 'Go to invoices' : 'Go to vendor bills'}
            size="sm"
            variant="secondary"
            onPress={() => router.push(returnSourceHref(item) as never)}
          />
        </View>
      </Card>
    );
  };

  const renderNote = ({ item }: { item: { id: string; number: string; party: string; status: string; total: string; kind: 'credit' | 'debit' } }) => {
    if (tableMode) {
      return (
        <View className={`mb-2 flex-row items-center rounded-xl border border-border bg-card px-4 py-4 ${focusedClassName(item.id)}`}>
          <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.number}</Text>
          <Text className="flex-[1.4] text-sm text-text pr-2" numberOfLines={1}>{item.party}</Text>
          <Text className="flex-1 text-sm text-muted">{item.kind === 'credit' ? 'Credit note' : 'Debit note'}</Text>
          <View className="flex-1">
            <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
          </View>
          <Text className="flex-1 text-sm font-semibold text-text text-right">₹{Number(item.total).toFixed(2)}</Text>
          <View className="flex-[1.6] flex-row justify-end gap-2 pl-2">
            <Button
              label="PDF"
              size="sm"
              variant="ghost"
              onPress={() =>
                void downloadReportPdf(
                  item.kind === 'credit'
                    ? `/inventory/pdf/credit-notes/${item.id}`
                    : `/inventory/pdf/debit-notes/${item.id}`,
                  `${item.kind === 'credit' ? 'credit' : 'debit'}-note-${item.number}.pdf`,
                )
              }
            />
            {item.status === 'DRAFT' ? (
              <Button
                label="Issue note"
                size="sm"
                variant="accent"
                disabled={busy}
                onPress={() => void run(async () => {
                  await (item.kind === 'credit' ? issueCreditNote : issueDebitNote).mutateAsync(item.id);
                  toast.success('Note issued - included in Tally export');
                })}
              />
            ) : null}
          </View>
        </View>
      );
    }
    return (
      <Card className={`mb-2 p-4 ${focusedClassName(item.id)}`}>
        <View className="flex-row items-start justify-between gap-2">
          <View className="flex-1 min-w-0">
            <Text className="text-sm font-bold text-text">{item.number}</Text>
            <Text className="text-xs text-muted">{item.party}</Text>
            <Text className="text-[11px] text-muted mt-0.5">Total ₹{Number(item.total).toFixed(2)}</Text>
          </View>
          <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
        </View>
        <View className="flex-row flex-wrap gap-2 mt-3">
          <Button
            label="PDF"
            size="sm"
            variant="ghost"
            onPress={() =>
              void downloadReportPdf(
                item.kind === 'credit'
                  ? `/inventory/pdf/credit-notes/${item.id}`
                  : `/inventory/pdf/debit-notes/${item.id}`,
                `${item.kind === 'credit' ? 'credit' : 'debit'}-note-${item.number}.pdf`,
              )
            }
          />
          {item.status === 'DRAFT' ? (
            <Button
              label="Issue note"
              size="sm"
              variant="accent"
              disabled={busy}
              onPress={() => void run(async () => {
                await (item.kind === 'credit' ? issueCreditNote : issueDebitNote).mutateAsync(item.id);
                toast.success('Note issued - included in Tally export');
              })}
            />
          ) : null}
          {item.status === 'DRAFT' ? (
            <Text className="text-[11px] text-muted w-full">
              Draft notes are not exported to Tally. Issue to finalise.
            </Text>
          ) : null}
        </View>
      </Card>
    );
  };

  type NoteRow = { id: string; number: string; party: string; status: string; total: string; kind: 'credit' | 'debit' };
  const creditRows: NoteRow[] = useMemo(
  () =>
    (creditNotes.data?.pages.flatMap((p) => p.data) ?? []).map((n: CreditNote) => ({
      id: n.id,
      number: n.creditNoteNumber,
      party: n.customerName,
      status: n.status,
      total: n.total,
      kind: 'credit' as const,
    })),
  [creditNotes.data?.pages],
);
  const debitRows: NoteRow[] = useMemo(
  () =>
    (debitNotes.data?.pages.flatMap((p) => p.data) ?? []).map((n: DebitNote) => ({
      id: n.id,
      number: n.debitNoteNumber,
      party: n.vendorName,
      status: n.status,
      total: n.total,
      kind: 'debit' as const,
    })),
  [debitNotes.data?.pages],
);

  const loading =
    (tab === 'orders' && orders.isLoading) ||
    (tab === 'deliveries' && challans.isLoading) ||
    (tab === 'returns' && (salesReturns.isLoading || purchaseReturns.isLoading)) ||
    (tab === 'notes' && (creditNotes.isLoading || debitNotes.isLoading));

  const allDataForTab: any[] =
    tab === 'cash' || tab === 'schedule'
      ? []
      : tab === 'orders'
        ? orderList
        : tab === 'deliveries'
          ? challanList
          : tab === 'returns'
            ? [...salesReturnList, ...purchaseReturnList].sort((a, b) =>
                b.createdAt.localeCompare(a.createdAt),
              )
            : [...creditRows, ...debitRows].sort((a, b) => b.id.localeCompare(a.id));

  /** Searchable fields per tab - document number, party and free text. */
  const haystack = (row: any): Array<string | null | undefined> => {
    if (tab === 'orders') return [row.soNumber, row.customerName, row.notes];
    if (tab === 'deliveries') return [row.dcNumber, row.customerName, row.salesOrder?.soNumber, row.notes];
    if (tab === 'returns') return [row.returnNumber, row.customerName, row.vendorName, row.reason];
    return [row.number, row.party];
  };

  const query = filters.debouncedQuery;
  const status = filters.status;
  const dataForTab = useMemo(() => {
    if (tab === 'orders') return orderList;
    if (tab === 'deliveries' || tab === 'returns' || tab === 'notes') return allDataForTab;
    return allDataForTab.filter((row) => matchesText(haystack(row), query) && matchesStatus(row.status, status));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allDataForTab, query, status, tab, orderList]);

  const { listRef, focusedClassName } = useFocusedRow<{ id: string }>({
    // On the Schedule tab `focus` is a delivery DATE (not a row id). Row focus
    // auto-clears the param after ~2.5s, which used to drop the date and send the
    // calendar back to today.
    focusId: tab === 'schedule' ? null : filters.focusId,
    data: dataForTab,
    clearFocus: filters.clearFocus,
  });

  const renderRow = ({ item }: { item: any }) => {
    if (tab === 'orders') return renderOrder({ item: item as SalesOrder });
    if (tab === 'deliveries') return renderChallan({ item: item as DeliveryChallan });
    if (tab === 'returns') return renderReturn({ item: item as SalesReturn | PurchaseReturn });
    return renderNote({ item });
  };

  const pageChrome = (
    <>
      <View className="px-4 pt-4 pb-2 flex-row flex-wrap items-center justify-between gap-2">
        <View className="flex-1 min-w-[180px] mr-2">
          <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>
            {translate('inventory.page.sales', 'Sales')}
          </Text>
          <Text className="text-sm text-muted mt-0.5">
            Sales order → delivery challan → invoice. Stock issues also appear here as invoiced counter sales.
          </Text>
        </View>
        <RowActionsMenu
          title="Sales actions"
          items={[
            ...(tab === 'orders'
              ? [
                  {
                    key: 'new-order',
                    label: 'New order',
                    icon: 'add-circle-outline' as const,
                    tone: 'accent' as const,
                    onPress: () => setSoOpen(true),
                  },
                ]
              : []),
            ...(tab === 'deliveries'
              ? [
                  {
                    key: 'new-challan',
                    label: 'New challan',
                    icon: 'add-circle-outline' as const,
                    tone: 'accent' as const,
                    onPress: () => setChallanOpen(true),
                  },
                ]
              : []),
          ]}
        />
      </View>

      <SegmentedTabsInline
        tabs={[...TABS]}
        value={tab}
        onChange={setTab}
        className="px-4 pb-2 gap-2"
      />
    </>
  );

  return (
    <View className="flex-1 min-h-0 bg-surface">
      <BusyOverlay visible={busy} title={translate('inventory.page.sales', 'Sales')} />

      {tab === 'schedule' ? (
        <View className="flex-1 min-h-0">
          <InventoryScrollChrome slot="sticky">
            {pageChrome}
          </InventoryScrollChrome>
          <DeliveryScheduleView
            focusDate={filters.focusId}
            leadingChrome={<InventoryScrollChrome slot="scroll">{pageChrome}</InventoryScrollChrome>}
          />
        </View>
      ) : tab === 'cash' ? (
        <View className="flex-1 min-w-0 min-h-0 w-full">
          <InventoryScrollChrome slot="sticky">{pageChrome}</InventoryScrollChrome>
          <CashBookPanel
            leadingChrome={
              <InventoryScrollChrome slot="scroll">{pageChrome}</InventoryScrollChrome>
            }
          />
        </View>
      ) : (
        <InventoryScreenList
          listRef={listRef}
          className="flex-1"
          chrome={
            <>
              {pageChrome}
              <InventoryFilterBar
                query={filters.query}
                onQueryChange={filters.setQuery}
                placeholder={SEARCH_PLACEHOLDER[tab as ListTab]}
                statusTabs={STATUS_TABS[tab as ListTab]}
                status={filters.status}
                onStatusChange={filters.setStatus}
                resultCount={{
                  shown: dataForTab.length,
                  total:
                    tab === 'orders'
                      ? ordersTotal
                      : tab === 'deliveries'
                        ? (challans.data?.pages[0]?.meta.total ?? dataForTab.length)
                        : tab === 'returns'
                          ? (salesReturns.data?.pages[0]?.meta.total ?? 0) +
                            (purchaseReturns.data?.pages[0]?.meta.total ?? 0)
                          : tab === 'notes'
                            ? (creditNotes.data?.pages[0]?.meta.total ?? 0) +
                              (debitNotes.data?.pages[0]?.meta.total ?? 0)
                            : dataForTab.length,
                }}
                searchHint={
                  tab === 'orders'
                    ? inventorySearchHint(
                        filters.query,
                        ordersServerSearch.isSearchBelowMin,
                        ordersServerSearch.isSearchReloading,
                      )
                    : undefined
                }
                isFiltered={filters.isFiltered}
                onClear={filters.clearAll}
              />
            </>
          }
          data={loading ? [] : dataForTab}
          keyExtractor={(item) => item.id}
          renderItem={renderRow}
          onEndReached={() => {
            if (tab === 'orders' && orders.hasNextPage && !orders.isFetchingNextPage) {
              void orders.fetchNextPage();
            }
            if (tab === 'deliveries' && challans.hasNextPage && !challans.isFetchingNextPage) {
              void challans.fetchNextPage();
            }
            if (tab === 'returns') {
              if (salesReturns.hasNextPage && !salesReturns.isFetchingNextPage) {
                void salesReturns.fetchNextPage();
              }
              if (purchaseReturns.hasNextPage && !purchaseReturns.isFetchingNextPage) {
                void purchaseReturns.fetchNextPage();
              }
            }
            if (tab === 'notes') {
              if (creditNotes.hasNextPage && !creditNotes.isFetchingNextPage) {
                void creditNotes.fetchNextPage();
              }
              if (debitNotes.hasNextPage && !debitNotes.isFetchingNextPage) {
                void debitNotes.fetchNextPage();
              }
            }
          }}
          onEndReachedThreshold={0.4}
          onScrollToIndexFailed={() => undefined}
          stickySubheader={
            tableMode && dataForTab.length > 0 ? (
              <View className="flex-row items-center px-4 py-2">
                <Text className="flex-[1.2] text-[11px] font-bold text-muted uppercase">Number</Text>
                <Text className="flex-[1.4] text-[11px] font-bold text-muted uppercase">Party</Text>
                <Text className="flex-1 text-[11px] font-bold text-muted uppercase">Status</Text>
                <Text className="flex-1 text-[11px] font-bold text-muted uppercase text-right">Total</Text>
                <Text className="flex-[1.6] text-[11px] font-bold text-muted uppercase text-right">Actions</Text>
              </View>
            ) : null
          }
          listHeader={
            tab === 'returns' ? (
              <View className="flex-row flex-wrap gap-2 pb-2">
                <Button
                  label="+ New sales return"
                  size="sm"
                  variant="accent"
                  onPress={() => setSalesReturnOpen(true)}
                />
                <Button
                  label="+ New purchase return"
                  size="sm"
                  variant="secondary"
                  onPress={() => setPurchaseReturnOpen(true)}
                />
              </View>
            ) : null
          }
          ListEmptyComponent={
            loading ? (
              <View className="gap-3">
                {[1, 2, 3].map((i) => (
                  <LoadingSkeleton key={i} className="rounded-xl h-16" />
                ))}
              </View>
            ) : filters.isFiltered ? (
              <EmptyState
                title="No matching records"
                description="Try a different search term or clear the filters."
              />
            ) : (
              <EmptyState
                title={
                  tab === 'orders' ? 'No sales orders yet'
                  : tab === 'deliveries' ? 'No delivery challans yet'
                  : tab === 'returns' ? 'No returns yet'
                  : 'No credit/debit notes yet'
                }
                description={
                  tab === 'orders' ? 'Issue stock from Stock/materials to create a counter sale, or tap New order for the formal flow.'
                  : tab === 'deliveries' ? 'Confirm a sales order, then create a challan.'
                  : tab === 'returns' ? 'Record a return against an invoice or bill.'
                  : 'Notes are created automatically from returns.'
                }
              />
            )
          }
        />
      )}

      {soOpen ? (
        <NewSalesOrderModal
          open={soOpen}
          onClose={() => setSoOpen(false)}
          onSubmit={async (input) => {
            await run(async () => {
              await createSO.mutateAsync(input);
              toast.success('Sales order created');
              setSoOpen(false);
            });
          }}
        />
      ) : null}
      {challanOpen ? (
        <NewChallanModal
          open={challanOpen}
          onClose={() => setChallanOpen(false)}
          onSubmit={async (input) => {
            await run(async () => {
              await createChallan.mutateAsync(input);
              toast.success('Challan created');
              setChallanOpen(false);
            });
          }}
        />
      ) : null}
      {dispatchChallan ? (
        <DispatchChallanSheet
          open
          dcNumber={dispatchChallan.dcNumber}
          onClose={() => setDispatchChallan(null)}
          onDispatch={async (locationId) => {
            await run(async () => {
              const r = await challanTransition.mutateAsync({
                id: dispatchChallan.id,
                action: 'dispatch',
                locationId,
              });
              toast.success(
                r.draftInvoiceId
                  ? 'Dispatched - stock moved OUT · draft invoice created'
                  : 'Dispatched - stock moved OUT',
              );
              setDispatchChallan(null);
              if (r.draftInvoiceId) {
                router.push(inventoryInvoicesHref({ focus: r.draftInvoiceId }) as never);
              }
            });
          }}
        />
      ) : null}
      {returnChallan ? (
        <ChallanReturnModal
          open={!!returnChallan}
          challan={returnChallan}
          onClose={() => setReturnChallan(null)}
          onSubmit={async (input) => {
            await run(async () => {
              await challanReturn.mutateAsync({
                id: returnChallan.id,
                lines: input.lines,
                locationId: input.locationId,
              });
              toast.success(`Challan ${returnChallan.dcNumber} returned items restocked (Stock IN)`);
              setReturnChallan(null);
            });
          }}
        />
      ) : null}
      {salesReturnOpen ? (
        <SalesReturnModal
          open={salesReturnOpen}
          projectId={projectId}
          onClose={() => setSalesReturnOpen(false)}
          onSubmit={async (input) => {
            await run(async () => {
              const r = await createSalesReturn.mutateAsync(input);
              toast.success(`Return ${r.salesReturn.returnNumber} recorded - draft credit note created`);
              setSalesReturnOpen(false);
              router.push(inventoryInvoicesHref({ focus: input.invoiceId }) as never);
            });
          }}
        />
      ) : null}
      {purchaseReturnOpen ? (
        <PurchaseReturnModal
          open={purchaseReturnOpen}
          projectId={projectId}
          onClose={() => setPurchaseReturnOpen(false)}
          onSubmit={async (input) => {
            await run(async () => {
              const r = await createPurchaseReturn.mutateAsync(input);
              toast.success(`Return ${r.purchaseReturn.returnNumber} recorded - draft debit note created`);
              setPurchaseReturnOpen(false);
              router.push(inventoryBillsHref({ focus: input.billId }) as never);
            });
          }}
        />
      ) : null}

      <Modal
        visible={!!soInvoiceConfirm}
        transparent
        animationType={isPhone ? 'slide' : 'fade'}
        onRequestClose={() => (busy ? undefined : setSoInvoiceConfirm(null))}
      >
        <Pressable
          className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
          onPress={() => (busy ? undefined : setSoInvoiceConfirm(null))}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            className={`bg-card w-full overflow-hidden ${
              isPhone ? 'rounded-t-2xl' : 'rounded-2xl max-w-md'
            }`}
          >
            <View className="px-5 pt-4 pb-3 border-b border-border flex-row items-center justify-between">
              <Text className="text-base font-bold text-text">
                {soInvoiceConfirm?.deliverChallanId ? 'Deliver & create invoice' : 'Create invoice'}
              </Text>
              <Pressable onPress={() => (busy ? undefined : setSoInvoiceConfirm(null))} className="p-1">
                <Text className="text-muted text-xl">×</Text>
              </Pressable>
            </View>
            <ScrollView className="px-5 py-4" keyboardShouldPersistTaps="handled">
              <Text className="text-sm text-muted mb-3">
                {soInvoiceConfirm
                  ? `${soInvoiceConfirm.label} · ${soInvoiceConfirm.customerName}`
                  : ''}
              </Text>
              <Text className="text-xs font-semibold text-muted mb-1.5">Tax type</Text>
              <GstTaxModeToggle
                value={soInvoiceTaxMode}
                lockedNonGst={!hasCompanyGstin}
                onChange={setSoInvoiceTaxMode}
                className="mb-4"
              />
              <View className="flex-row gap-2 mb-2">
                <View className="flex-1">
                  <Button
                    label="Cancel"
                    variant="ghost"
                    disabled={busy}
                    onPress={() => setSoInvoiceConfirm(null)}
                  />
                </View>
                <View className="flex-1">
                  <Button
                    label={
                      soInvoiceConfirm?.deliverChallanId ? 'Deliver & invoice' : 'Create invoice'
                    }
                    variant="accent"
                    loading={busy}
                    disabled={busy}
                    onPress={confirmSoInvoice}
                  />
                </View>
              </View>
              {isPhone ? <View className="h-4" /> : null}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
