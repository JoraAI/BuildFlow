import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, Modal, Pressable, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, Badge, Button, EmptyState, LoadingSkeleton, toast, BusyOverlay, useBusy } from '@/components/ui';
import { useAuthStore } from '@/stores/auth.store';
import { useViewport } from '@/hooks/useViewport';
import {
  useSalesOrders, useCreateSalesOrder, useSalesOrderAction, useInvoiceFromDeliveryChallan,
  useDeliveryChallans, useCreateDeliveryChallan, useChallanTransition, useChallanReturn,
  useSalesReturns, useCreateSalesReturn, useApproveSalesReturn,
  usePurchaseReturns, useCreatePurchaseReturn,
  useCreditNotes, useDebitNotes, useIssueCreditNote, useIssueDebitNote,
  type SalesOrder, type DeliveryChallan, type SalesReturn, type PurchaseReturn, type CreditNote, type DebitNote,
} from '@/services/sales.queries';
import {
  NewSalesOrderModal, NewChallanModal, SalesReturnModal, PurchaseReturnModal, DispatchChallanSheet, ChallanReturnModal,
} from '@/components/inventory/TransactionModals';
import { DispatchSheet, type DispatchSheetPreset } from '@/components/inventory/DispatchSheet';
import { ReadyToShipPanel } from '@/components/inventory/ReadyToShipPanel';
import { DispatchTripsBoard } from '@/components/inventory/DispatchTripsBoard';
import {
  challanTripLabel,
  challanVehicleDriverLabel,
  orderHasRemainingShipment,
  orderIsPartiallyShipped,
  orderHasUninvoicedShipments,
  orderIsPartiallyInvoiced,
  challanHasInvoice,
  shipmentBatchesForOrder,
} from '@/utils/sales-fulfillment';
import { formatDateTimeLabel } from '@/utils/datetime-field';
import { GstTaxModeToggle, type InvoiceTaxModeValue } from '@/components/inventory/GstTaxModeToggle';
import { useCompany } from '@/services/settings.queries';
import { useInventoryLanguage } from '@/components/inventory/InventoryLanguageProvider';
import { SegmentedTrack, type SegmentedTab } from '@/components/inventory/SegmentedTabs';
import { SalesSectionNav } from '@/components/inventory/SalesSectionNav';
import { InventoryFilterBar } from '@/components/inventory/InventoryFilterBar';
import { useInventoryListFilters } from '@/hooks/useInventoryListFilters';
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
import { CustomerPoUploadCard } from '@/components/inventory/CustomerPoUploadCard';
import { useInboundOrders } from '@/services/inbound-orders.queries';
import { isCustomerPoSalesSource, salesOrderSourceLabel } from '@/utils/inbound-po-labels';
import { confirmThenRun } from '@/utils/confirm';

type ChallanInvoiceConfirm = {
  challanId: string;
  customerName: string;
  label: string;
  deliverFirst?: boolean;
  focusDeliveryId?: string;
};

type Tab = 'orders' | 'schedule' | 'deliveries' | 'returns' | 'notes' | 'cash';
type DeliveriesView = 'ready' | 'trips' | 'challans';
/** Tabs rendered by the shared filtered list (schedule + cash have their own panels). */
type ListTab = Exclude<Tab, 'cash' | 'schedule'>;

const BASE_TABS: readonly SegmentedTab<Tab>[] = [
  { value: 'orders', label: 'Sales orders' },
  { value: 'schedule', label: 'Schedule' },
  { value: 'deliveries', label: 'Dispatch & challans' },
  { value: 'returns', label: 'Returns' },
  { value: 'notes', label: 'Credit/Debit notes' },
];

/** Status chips per tab - values match the row `status` field for each list. */
const STATUS_TABS: Record<ListTab, readonly SegmentedTab<string>[]> = {
  orders: [
    { value: 'ALL', label: 'All' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'AWAITING', label: 'To ship' },
    { value: 'DELIVERED', label: 'Delivered' },
    { value: 'INVOICED', label: 'Invoiced' },
    { value: 'CANCELLED', label: 'Cancelled' },
  ],
  deliveries: [
    { value: 'ALL', label: 'All' },
    { value: 'DRAFT', label: 'Draft' },
    { value: 'DISPATCHED', label: 'Dispatched' },
    { value: 'NEEDS_INVOICE', label: 'Needs invoice' },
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
      { value: 'deliveries' as const, label: 'Dispatch' },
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
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchPreset, setDispatchPreset] = useState<DispatchSheetPreset | null>(null);
  const [deliveriesView, setDeliveriesView] = useState<DeliveriesView>('ready');
  const [dispatchChallan, setDispatchChallan] = useState<DeliveryChallan | null>(null);
  const [returnChallan, setReturnChallan] = useState<DeliveryChallan | null>(null);
  const [salesReturnOpen, setSalesReturnOpen] = useState(false);
  const [purchaseReturnOpen, setPurchaseReturnOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [challanInvoiceConfirm, setChallanInvoiceConfirm] = useState<ChallanInvoiceConfirm | null>(null);
  const [soInvoiceTaxMode, setSoInvoiceTaxMode] = useState<InvoiceTaxModeValue>('GST');
  const toggleExpanded = (id: string) => setExpandedId((cur) => (cur === id ? null : id));
  const approveSalesReturn = useApproveSalesReturn();
  const { data: company } = useCompany();
  const hasCompanyGstin = Boolean(company?.gstin?.trim());

  const orders = useSalesOrders();
  const inboundOrders = useInboundOrders();
  const inboundBySalesOrderId = useMemo(() => {
    const map = new Map<string, { id: string; status: string }>();
    for (const row of inboundOrders.data ?? []) {
      if (row.salesOrderId) map.set(row.salesOrderId, { id: row.id, status: row.status });
    }
    return map;
  }, [inboundOrders.data]);
  const challans = useDeliveryChallans();
  const salesReturns = useSalesReturns();
  const purchaseReturns = usePurchaseReturns();
  const creditNotes = useCreditNotes();
  const debitNotes = useDebitNotes();
  const issueCreditNote = useIssueCreditNote();
  const issueDebitNote = useIssueDebitNote();

  const createSO = useCreateSalesOrder();
  const soAction = useSalesOrderAction();
  const invoiceFromChallan = useInvoiceFromDeliveryChallan();
  const createChallan = useCreateDeliveryChallan();
  const challanTransition = useChallanTransition();
  const challanReturn = useChallanReturn();
  const createSalesReturn = useCreateSalesReturn();
  const createPurchaseReturn = useCreatePurchaseReturn();

  useEffect(() => {
    if (challanInvoiceConfirm) {
      setSoInvoiceTaxMode(hasCompanyGstin ? 'GST' : 'NON_GST');
    }
  }, [challanInvoiceConfirm, hasCompanyGstin]);

  const confirmChallanInvoice = () => {
    if (!challanInvoiceConfirm) return;
    const pending = challanInvoiceConfirm;
    const taxMode: InvoiceTaxModeValue = hasCompanyGstin ? soInvoiceTaxMode : 'NON_GST';
    void run(async () => {
      if (pending.deliverFirst) {
        await challanTransition.mutateAsync({ id: pending.challanId, action: 'deliver' });
      }
      const r = await invoiceFromChallan.mutateAsync({
        id: pending.challanId,
        input: { taxMode },
      });
      toast.success(`Invoice ${r.invoiceNumber} created for ${pending.label}`);
      if (r.creditLimitWarning) toast.warning(r.creditLimitWarning);
      setChallanInvoiceConfirm(null);
      router.push(
        (r.id
          ? inventoryInvoiceDetailHref(
              r.id,
              inventorySalesHref({
                tab: 'deliveries',
                focus: pending.focusDeliveryId ?? pending.challanId,
              }),
            )
          : inventoryInvoicesHref({ q: pending.customerName })) as never,
      );
    });
  };

  const openDispatch = (preset?: DispatchSheetPreset | null) => {
    setDispatchPreset(preset ?? null);
    setDispatchOpen(true);
  };

  const headerAction = () => {
    if (tab === 'orders') setSoOpen(true);
    else if (tab === 'deliveries') openDispatch(null);
  };
  const headerLabel =
    tab === 'orders' ? 'New order' : tab === 'deliveries' ? 'Dispatch' : undefined;

  const orderLines = (item: SalesOrder): PreviewLine[] =>
    item.lines.map((l) => ({
      key: l.id,
      name: l.itemName,
      qty: `${Number(l.deliveredQty)}/${Number(l.quantity)} ${l.unit} shipped`,
      meta: `₹${Number(l.amount).toFixed(2)}`,
    }));

  const shipmentHistoryBlock = (item: SalesOrder, expanded: boolean) => {
    if (!expanded) return null;
    const batches = [...item.deliveryChallans]
      .filter((d) => d.status !== 'CANCELLED')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (batches.length === 0) return null;
    return (
      <View className="mt-2 pt-2 border-t border-border/50">
        <Text className="text-[11px] font-semibold text-muted uppercase mb-1">Shipments</Text>
        {batches.map((d) => (
          <Text key={d.id} className="text-[11px] text-muted">
            {d.dcNumber} · {d.status}
            {d.dispatchedAt ? ` · ${formatDateTimeLabel(d.dispatchedAt)}` : ''}
            {challanHasInvoice(d) ? ' · Billed' : d.status !== 'DRAFT' && d.status !== 'CANCELLED' ? ' · Unbilled' : ''}
            {' · '}
            {d.lines.length} line(s)
          </Text>
        ))}
      </View>
    );
  };

  const customerPoUi = (item: SalesOrder) => {
    const poLabel = salesOrderSourceLabel(item.source);
    const inbox = inboundBySalesOrderId.get(item.id);
    const needsInbox =
      item.status === 'DRAFT' &&
      Boolean(inbox) &&
      (inbox!.status === 'NEEDS_REVIEW' || inbox!.status === 'FAILED');
    return { poLabel, needsInbox, inboxId: inbox?.id };
  };

  const deleteDraftSalesOrder = async (item: SalesOrder) => {
    const inbox = inboundBySalesOrderId.get(item.id);
    const ok = await confirmThenRun(
      'Delete draft order?',
      inbox
        ? `Remove draft ${item.soNumber} and delete the linked customer PO from PO inbox?`
        : `Remove draft ${item.soNumber}? This cannot be undone.`,
      async () => {
        await run(async () => {
          await soAction.mutateAsync({ id: item.id, action: 'cancel' });
          toast.success('Draft order deleted');
        });
      },
    );
    return ok;
  };

  const renderOrder = ({ item }: { item: SalesOrder }) => {
    const { poLabel, needsInbox, inboxId } = customerPoUi(item);
    const hasDraftChallan = item.deliveryChallans.some((d) => d.status === 'DRAFT');
    const partialShipped = orderIsPartiallyShipped(item);
    const partialInvoiced = orderIsPartiallyInvoiced(item);
    const canShip =
      (item.status === 'CONFIRMED' || item.status === 'DELIVERED') &&
      orderHasRemainingShipment(item) &&
      !hasDraftChallan;
    const expanded = expandedId === item.id;
    const linesPreview = (
      <View className={tableMode ? 'px-4 pb-3' : 'mt-2'}>
        <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggleExpanded(item.id)} />
        {expanded ? (
          <>
            <DocumentLines lines={orderLines(item)} />
            {shipmentHistoryBlock(item, true)}
          </>
        ) : null}
      </View>
    );

    if (tableMode) {
      return (
        <View className={`mb-2 rounded-xl border border-border bg-card overflow-hidden ${focusedClassName(item.id)}`}>
        <View className="flex-row items-center px-4 py-4">
          <Text className="flex-[1.2] text-sm font-mono font-semibold text-text">{item.soNumber}</Text>
          <Text className="flex-[1.4] text-sm text-text pr-2" numberOfLines={1}>{item.customerName}</Text>
          <View className="flex-1 flex-row flex-wrap gap-1">
            <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
            {partialShipped ? <Badge color="warning" label="Partial ship" /> : null}
            {partialInvoiced ? <Badge color="primary" label="Partial bill" /> : null}
            {poLabel ? <Badge color="neutral" label={poLabel} /> : null}
          </View>
          <Text className="flex-1 text-sm font-semibold text-text text-right">₹{Number(item.total).toFixed(2)}</Text>
          <View className="flex-[1.6] flex-row flex-wrap justify-end gap-2 pl-2">
            {needsInbox && inboxId ? (
              <Button
                label="Check in PO inbox"
                size="sm"
                variant="accent"
                onPress={() => router.push(`/inventory/inbound-orders?review=${inboxId}` as never)}
              />
            ) : null}
            {item.status === 'DRAFT' && !needsInbox ? (
              <Button label="Confirm" size="sm" variant="secondary" disabled={busy} onPress={() => void run(async () => {
                await soAction.mutateAsync({ id: item.id, action: 'confirm' });
                toast.success('Order confirmed');
              })} />
            ) : null}
            {item.status === 'DRAFT' ? (
              <Button
                label="Delete"
                size="sm"
                variant="ghost"
                disabled={busy}
                onPress={() => void deleteDraftSalesOrder(item)}
              />
            ) : null}
            {item.status === 'CONFIRMED' && hasDraftChallan ? (
              <Button
                label="Finish draft challan"
                size="sm"
                variant="secondary"
                onPress={() => {
                  setDeliveriesView('challans');
                  setTab('deliveries');
                }}
              />
            ) : null}
            {canShip ? (
              <Button
                label="Ship"
                size="sm"
                variant="accent"
                disabled={busy}
                onPress={() => openDispatch({ salesOrderId: item.id })}
              />
            ) : null}
            {orderHasUninvoicedShipments(item) ? (
              <Button
                label="Shipments"
                size="sm"
                variant="secondary"
                onPress={() => {
                  setTab('deliveries');
                  setDeliveriesView('challans');
                }}
              />
            ) : null}
            {item.status === 'INVOICED' || partialInvoiced ? (
              <Button
                label="Invoices"
                size="sm"
                variant="secondary"
                onPress={() => router.push(inventoryInvoicesHref({ q: item.customerName }) as never)}
              />
            ) : null}
            {(item.status === 'CONFIRMED' || item.status === 'DELIVERED') ? (
              <Button label="Cancel" size="sm" variant="secondary" disabled={busy} onPress={() => void run(async () => {
                await soAction.mutateAsync({ id: item.id, action: 'cancel' });
                toast.info('Order cancelled');
              })} />
            ) : null}
            <Button label="PDF" size="sm" variant="ghost" onPress={() => void downloadReportPdf(`/inventory/pdf/sales-orders/${item.id}`, `so-${item.soNumber}.pdf`)} />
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
            <Text className="text-sm font-bold text-text">{item.soNumber}</Text>
            <PartyLabel kind="customer" name={item.customerName} />
            <View className="flex-row flex-wrap gap-1 mt-1">
              <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
              {partialShipped ? <Badge color="warning" label="Partial ship" /> : null}
              {partialInvoiced ? <Badge color="primary" label="Partial bill" /> : null}
              {poLabel ? <Badge color="neutral" label={poLabel} /> : null}
            </View>
            <Text className="text-[11px] text-muted mt-0.5">Total ₹{Number(item.total).toFixed(2)}</Text>
            {needsInbox ? (
              <Text className="text-[11px] text-warning mt-0.5">Map items in PO inbox before confirming</Text>
            ) : null}
          </View>
        </View>
        {linesPreview}
        {item.notes?.includes('AUTO_STOCK_ISSUE') ? (
          <Text className="text-[11px] text-muted mt-1">Counter sale from stock issue - already invoiced</Text>
        ) : null}
        <View className="flex-row flex-wrap gap-2 mt-3">
          {needsInbox && inboxId ? (
            <Button
              label="Check in PO inbox"
              size="sm"
              variant="accent"
              onPress={() => router.push(`/inventory/inbound-orders?review=${inboxId}` as never)}
            />
          ) : null}
          {item.status === 'DRAFT' && !needsInbox ? (
            <Button label="Confirm" size="sm" variant="secondary" disabled={busy} onPress={() => void run(async () => {
              await soAction.mutateAsync({ id: item.id, action: 'confirm' });
              toast.success('Order confirmed');
            })} />
          ) : null}
          {item.status === 'DRAFT' ? (
            <Button
              label="Delete"
              size="sm"
              variant="ghost"
              disabled={busy}
              onPress={() => void deleteDraftSalesOrder(item)}
            />
          ) : null}
          {item.status === 'CONFIRMED' && hasDraftChallan ? (
            <Button
              label="Finish draft challan"
              size="sm"
              variant="secondary"
              onPress={() => {
                setDeliveriesView('challans');
                setTab('deliveries');
              }}
            />
          ) : null}
          {canShip ? (
            <Button
              label="Ship"
              size="sm"
              variant="accent"
              disabled={busy}
              onPress={() => openDispatch({ salesOrderId: item.id })}
            />
          ) : null}
          {orderHasUninvoicedShipments(item) ? (
            <Button
              label="Invoice shipments"
              size="sm"
              variant="secondary"
              disabled={busy}
              onPress={() => {
                setTab('deliveries');
                setDeliveriesView('challans');
              }}
            />
          ) : null}
          {item.status === 'INVOICED' || partialInvoiced ? (
            <Button
              label="Go to invoices"
              size="sm"
              variant="secondary"
              onPress={() => router.push(inventoryInvoicesHref({ q: item.customerName }) as never)}
            />
          ) : null}
          {item.status === 'CONFIRMED' || item.status === 'DELIVERED' ? (
            <Button label="Cancel" size="sm" variant="secondary" disabled={busy} onPress={() => void run(async () => {
              await soAction.mutateAsync({ id: item.id, action: 'cancel' });
              toast.info('Order cancelled');
            })} />
          ) : null}
          <Button label="PDF" size="sm" variant="ghost" onPress={() => void downloadReportPdf(`/inventory/pdf/sales-orders/${item.id}`, `so-${item.soNumber}.pdf`)} />
        </View>
      </Card>
    );
  };

  const challanBatchLabel = (item: DeliveryChallan): string | null => {
    if (!item.salesOrderId) return null;
    const so = ((orders.data ?? []) as SalesOrder[]).find((o) => o.id === item.salesOrderId);
    if (!so) return null;
    const n = shipmentBatchesForOrder(so);
    if (n <= 1) return null;
    const ordered = [...so.deliveryChallans]
      .filter((d) => d.status !== 'CANCELLED')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const idx = ordered.findIndex((d) => d.id === item.id);
    return idx >= 0 ? `Batch ${idx + 1} of ${n}` : null;
  };

  const renderChallan = ({ item }: { item: DeliveryChallan }) => {
    const batchLabel = challanBatchLabel(item);
    const tripLabel = challanTripLabel(item);
    const expanded = expandedId === item.id;
    const linesPreview = (
      <View className={tableMode ? 'px-4 pb-3' : 'mt-2'}>
        <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggleExpanded(item.id)} />
        {expanded ? (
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
          <Text className="flex-1 text-sm text-text text-right">{item.lines.length} line(s)</Text>
          <View className="flex-[1.6] flex-row flex-wrap justify-end gap-2 pl-2">
            {item.status === 'DRAFT' ? (
              <Button label="Dispatch (stock OUT)" size="sm" variant="accent" onPress={() => setDispatchChallan(item)} />
            ) : null}
            {item.status === 'DISPATCHED' || item.status === 'DELIVERED' ? (
              <>
                {item.status === 'DISPATCHED' ? (
                  <Button label="Return on-site" size="sm" variant="secondary" onPress={() => setReturnChallan(item)} />
                ) : null}
                {item.status === 'DISPATCHED' ? (
                  <Button label="Deliver" size="sm" variant="secondary" disabled={busy} onPress={() => void run(async () => {
                    await challanTransition.mutateAsync({ id: item.id, action: 'deliver' });
                    toast.success('Delivered');
                  })} />
                ) : null}
                {item.salesOrder && !challanHasInvoice(item) ? (
                  <Button
                    label="Invoice shipment"
                    size="sm"
                    variant="accent"
                    disabled={busy}
                    onPress={() =>
                      setChallanInvoiceConfirm({
                        challanId: item.id,
                        customerName: item.customerName,
                        label: item.dcNumber,
                        deliverFirst: item.status === 'DISPATCHED',
                        focusDeliveryId: item.id,
                      })
                    }
                  />
                ) : null}
                {challanHasInvoice(item) && item.invoice ? (
                  <Button
                    label="View invoice"
                    size="sm"
                    variant="secondary"
                    onPress={() =>
                      router.push(inventoryInvoicesHref({ focus: item.invoice!.id }) as never)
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
              {tripLabel ?? (item.salesOrder ? `From ${item.salesOrder.soNumber}` : 'No sales order')}
              {batchLabel ? ` · ${batchLabel}` : ''}
              {tripLabel && item.salesOrder ? ` · ${item.salesOrder.soNumber}` : ''}
            </Text>
            {item.dispatchedAt ? (
              <Text className="text-[11px] text-muted">
                Dispatched {formatDateTimeLabel(item.dispatchedAt)}
                {challanVehicleDriverLabel(item) ? ` · ${challanVehicleDriverLabel(item)}` : ''}
              </Text>
            ) : null}
            {item.tentativeDeliveryAt ? (
              <Text className="text-[11px] text-muted">
                Tentative reach {formatDateTimeLabel(item.tentativeDeliveryAt)}
              </Text>
            ) : null}
            {challanHasInvoice(item) ? (
              <Text className="text-[11px] text-primary">Billed · {item.invoice?.invoiceNumber}</Text>
            ) : item.status === 'DISPATCHED' || item.status === 'DELIVERED' ? (
              <Text className="text-[11px] text-warning">Unbilled shipment</Text>
            ) : null}
          </View>
          <Badge color={STATUS_COLOR[item.status] ?? 'neutral'} label={item.status} />
        </View>
        {linesPreview}
        <View className="flex-row flex-wrap gap-2 mt-3">
          {item.status === 'DRAFT' ? (
            <Button label="Dispatch (stock OUT)" size="sm" variant="accent" onPress={() => setDispatchChallan(item)} />
          ) : null}
          {item.status === 'DISPATCHED' || item.status === 'DELIVERED' ? (
            <>
              {item.status === 'DISPATCHED' ? (
                <Button label="Return on-site / Unsold" size="sm" variant="secondary" onPress={() => setReturnChallan(item)} />
              ) : null}
              {item.status === 'DISPATCHED' ? (
                <Button label="Deliver" size="sm" variant="secondary" disabled={busy} onPress={() => void run(async () => {
                  await challanTransition.mutateAsync({ id: item.id, action: 'deliver' });
                  toast.success('Delivered');
                })} />
              ) : null}
              {item.salesOrder && !challanHasInvoice(item) ? (
                <Button
                  label="Invoice shipment"
                  size="sm"
                  variant="accent"
                  disabled={busy}
                  onPress={() =>
                    setChallanInvoiceConfirm({
                      challanId: item.id,
                      customerName: item.customerName,
                      label: item.dcNumber,
                      deliverFirst: item.status === 'DISPATCHED',
                      focusDeliveryId: item.id,
                    })
                  }
                />
              ) : null}
              {challanHasInvoice(item) && item.invoice ? (
                <Button
                  label="View invoice"
                  size="sm"
                  variant="secondary"
                  onPress={() =>
                    router.push(inventoryInvoicesHref({ focus: item.invoice!.id }) as never)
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
        <ExpandHint expanded={expanded} count={item.lines.length} onPress={() => toggleExpanded(item.id)} />
        {expanded ? (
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
  const creditRows: NoteRow[] = (creditNotes.data ?? []).map((n: CreditNote) => ({ id: n.id, number: n.creditNoteNumber, party: n.customerName, status: n.status, total: n.total, kind: 'credit' as const }));
  const debitRows: NoteRow[] = (debitNotes.data ?? []).map((n: DebitNote) => ({ id: n.id, number: n.debitNoteNumber, party: n.vendorName, status: n.status, total: n.total, kind: 'debit' as const }));

  const loading =
    (tab === 'orders' && orders.isLoading) ||
    (tab === 'deliveries' && deliveriesView === 'challans' && challans.isLoading) ||
    (tab === 'deliveries' && deliveriesView === 'trips' && false) ||
    (tab === 'returns' && (salesReturns.isLoading || purchaseReturns.isLoading)) ||
    (tab === 'notes' && (creditNotes.isLoading || debitNotes.isLoading));

  const allDataForTab: any[] =
    tab === 'cash' || tab === 'schedule'
      ? []
      : tab === 'orders'
        ? (orders.data ?? [])
        : tab === 'deliveries'
          ? deliveriesView === 'challans'
            ? (challans.data ?? [])
            : []
          : tab === 'returns'
            ? [...(salesReturns.data ?? []), ...(purchaseReturns.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            : [...creditRows, ...debitRows].sort((a, b) => b.id.localeCompare(a.id));

  /** Searchable fields per tab - document number, party and free text. */
  const haystack = (row: any): Array<string | null | undefined> => {
    if (tab === 'orders') return [row.soNumber, row.customerName, row.notes];
    if (tab === 'deliveries') {
      const dc = row as DeliveryChallan;
      return [
        row.dcNumber,
        row.customerName,
        row.salesOrder?.soNumber,
        row.notes,
        dc.deliveryRun?.runNumber,
        dc.deliveryRunVehicle?.label,
        dc.deliveryRunVehicle?.code,
      ];
    }
    if (tab === 'returns') return [row.returnNumber, row.customerName, row.vendorName, row.reason];
    return [row.number, row.party];
  };

  const query = filters.debouncedQuery;
  const status = filters.status;
  const dataForTab = useMemo(
    () =>
      allDataForTab.filter((row) => {
        if (!matchesText(haystack(row), query)) return false;
        if (tab === 'orders' && status.toUpperCase() === 'ALL' && row.status === 'CANCELLED') {
          return false;
        }
        if (tab === 'orders' && status === 'AWAITING') {
          return orderHasRemainingShipment(row as SalesOrder);
        }
        if (tab === 'deliveries' && deliveriesView === 'challans' && status === 'NEEDS_INVOICE') {
          const dc = row as DeliveryChallan;
          return (
            (dc.status === 'DISPATCHED' || dc.status === 'DELIVERED') &&
            !challanHasInvoice(dc)
          );
        }
        return matchesStatus(row.status, status);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allDataForTab, query, status, tab, deliveriesView],
  );

  // Deep-link focus (e.g. after PO inbox confirm) must not hide the row behind a stale status chip.
  useEffect(() => {
    if (tab !== 'orders' || !filters.focusId) return;
    const all = (orders.data ?? []) as SalesOrder[];
    if (!all.some((o) => o.id === filters.focusId)) return;
    if (dataForTab.some((row) => row.id === filters.focusId)) return;
    if (filters.status && filters.status.toUpperCase() !== 'ALL') {
      filters.setStatus('ALL');
      return;
    }
    if (filters.query.trim()) {
      filters.setQuery('');
    }
  }, [tab, filters.focusId, filters.status, filters.query, filters.setStatus, filters.setQuery, orders.data, dataForTab]);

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

  const deliveriesSubTabs: readonly SegmentedTab<DeliveriesView>[] = isPhone
    ? [
        { value: 'ready', label: 'Ready' },
        { value: 'trips', label: 'Trips' },
        { value: 'challans', label: 'Challans' },
      ]
    : [
        { value: 'ready', label: 'Ready to ship' },
        { value: 'trips', label: 'Trip board' },
        { value: 'challans', label: 'Challan history' },
      ];

  const salesTitleBlock = (
    <View className="px-4 pt-4 pb-2 flex-row flex-wrap items-center justify-between gap-2">
      <View className="flex-1 min-w-[180px] mr-2">
        <Text className={`font-bold text-text ${isPhone ? 'text-xl' : 'text-2xl'}`}>
          {translate('inventory.page.sales', 'Sales')}
        </Text>
        <Text className="text-sm text-muted mt-0.5">
          Orders, dispatch, challans, and invoices — partial ship and bill per shipment.
        </Text>
      </View>
      {headerLabel ? (
        <Button label={headerLabel} variant="accent" size="sm" disabled={busy} onPress={headerAction} />
      ) : null}
    </View>
  );

  const salesSideNav = tableMode ? (
    <View className="w-52 shrink-0 border-r border-border bg-card min-h-0">
      <View className="px-3 pt-4 pb-2 border-b border-border">
        <Text className="text-xs font-bold text-muted uppercase">Sales</Text>
      </View>
      <SalesSectionNav tabs={[...TABS]} value={tab} onChange={setTab} vertical />
    </View>
  ) : null;

  const openChallanInvoice = (
    challanId: string,
    hint?: { dcNumber: string; customerName: string; status: string },
  ) => {
    const dc = (challans.data ?? []).find((c: DeliveryChallan) => c.id === challanId);
    const meta = dc ?? hint;
    if (!meta) {
      setTab('deliveries');
      setDeliveriesView('challans');
      return;
    }
    setChallanInvoiceConfirm({
      challanId,
      customerName: meta.customerName,
      label: dc?.dcNumber ?? hint!.dcNumber,
      deliverFirst: (dc?.status ?? hint!.status) === 'DISPATCHED',
      focusDeliveryId: challanId,
    });
  };

  const salesNavBlock =
    !tableMode ? (
      <View
        className={
          tab === 'deliveries'
            ? 'mx-4 mb-2 rounded-xl border border-border bg-card overflow-hidden'
            : ''
        }
      >
        <SalesSectionNav
          tabs={[...TABS]}
          value={tab}
          onChange={setTab}
          className={tab === 'deliveries' ? 'pb-0' : undefined}
        />
        {tab === 'deliveries' ? (
          <View className="px-3 pb-3 pt-2 border-t border-border/80">
            <SegmentedTrack
              tabs={[...deliveriesSubTabs]}
              value={deliveriesView}
              onChange={setDeliveriesView}
            />
          </View>
        ) : null}
      </View>
    ) : tableMode && tab === 'deliveries' ? (
      <View className="px-4 pb-3">
        <SegmentedTrack tabs={[...deliveriesSubTabs]} value={deliveriesView} onChange={setDeliveriesView} />
      </View>
    ) : null;

  const pageChrome = (
    <>
      {salesTitleBlock}
      {salesNavBlock}
    </>
  );

  return (
    <View className="flex-1 min-h-0 bg-surface">
      <BusyOverlay visible={busy} title={translate('inventory.page.sales', 'Sales')} />

      {tab === 'schedule' ? (
        <View className="flex-1 min-h-0 flex-row">
          {salesSideNav}
          <View className="flex-1 min-h-0">
            <InventoryScrollChrome slot="sticky">
              {pageChrome}
            </InventoryScrollChrome>
            <DeliveryScheduleView
              focusDate={filters.focusId}
              leadingChrome={<InventoryScrollChrome slot="scroll">{pageChrome}</InventoryScrollChrome>}
            />
          </View>
        </View>
      ) : tab === 'cash' ? (
        <View className="flex-1 min-h-0 flex-row">
          {salesSideNav}
          <View className="flex-1 min-h-0">
            <InventoryScrollChrome slot="sticky">
              {pageChrome}
              <View className="px-4 pb-2">
                <Text className="text-xs text-muted">
                  Cash in/out for today plus daily sales summary (collections by Cash / UPI / Bank).
                </Text>
              </View>
            </InventoryScrollChrome>
            <CashBookPanel
              leadingChrome={
                <InventoryScrollChrome slot="scroll">
                  {pageChrome}
                  <View className="px-4 pb-2">
                    <Text className="text-xs text-muted">
                      Cash in/out for today plus daily sales summary (collections by Cash / UPI / Bank).
                    </Text>
                  </View>
                </InventoryScrollChrome>
              }
            />
          </View>
        </View>
      ) : (
        <View className="flex-1 min-h-0 flex-row">
          {salesSideNav}
          <InventoryScreenList
            className="flex-1 min-w-0"
            listRef={listRef}
            chrome={
            <>
              {pageChrome}
              {tab === 'orders' ? (
                <View className="px-4 pb-2">
                  <CustomerPoUploadCard />
                  {orders.isError ? (
                    <Card className="p-3 mt-2 border border-danger/40">
                      <Text className="text-sm text-danger mb-2">
                        Could not load sales orders:{' '}
                        {orders.error instanceof Error ? orders.error.message : 'Request failed'}
                      </Text>
                      <Button label="Retry" size="sm" variant="secondary" onPress={() => void orders.refetch()} />
                    </Card>
                  ) : null}
                </View>
              ) : null}
              {tab === 'deliveries' && deliveriesView === 'ready' ? (
                <View className="px-4 pb-2">
                  <Button
                    label="Draft challan only"
                    size="sm"
                    variant="ghost"
                    onPress={() => setChallanOpen(true)}
                  />
                </View>
              ) : null}
              {tab === 'deliveries' && deliveriesView === 'ready' ? (
                <ReadyToShipPanel
                  query={filters.debouncedQuery}
                  onOpenDispatch={(opts) =>
                    openDispatch(opts ? { preselectLineIds: opts.preselectLineIds } : null)
                  }
                />
              ) : null}
              {tab === 'deliveries' && deliveriesView === 'trips' ? (
                <DispatchTripsBoard
                  onOpenDispatch={() => openDispatch(null)}
                  onInvoiceChallan={openChallanInvoice}
                />
              ) : null}
              <InventoryFilterBar
                query={filters.query}
                onQueryChange={filters.setQuery}
                placeholder={SEARCH_PLACEHOLDER[tab as ListTab]}
                statusTabs={
                  tab === 'deliveries' && (deliveriesView === 'ready' || deliveriesView === 'trips')
                    ? []
                    : STATUS_TABS[tab as ListTab]
                }
                status={filters.status}
                onStatusChange={filters.setStatus}
                resultCount={{
                  shown:
                    tab === 'deliveries' && (deliveriesView === 'ready' || deliveriesView === 'trips')
                      ? 0
                      : dataForTab.length,
                  total:
                    tab === 'deliveries' && (deliveriesView === 'ready' || deliveriesView === 'trips')
                      ? 0
                      : tab === 'orders' && filters.status.toUpperCase() === 'ALL'
                        ? allDataForTab.filter((row) => row.status !== 'CANCELLED').length
                        : allDataForTab.length,
                }}
                isFiltered={filters.isFiltered}
                onClear={filters.clearAll}
              />
            </>
          }
          data={loading ? [] : dataForTab}
          keyExtractor={(item) => item.id}
          renderItem={renderRow}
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
            tab === 'deliveries' && (deliveriesView === 'ready' || deliveriesView === 'trips')
              ? null
              : loading ? (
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
                  : tab === 'deliveries'
                    ? deliveriesView === 'ready'
                      ? 'Nothing ready to ship'
                      : 'No delivery challans yet'
                  : tab === 'returns' ? 'No returns yet'
                  : 'No credit/debit notes yet'
                }
                description={
                  tab === 'orders' ? 'Issue stock from Stock/materials to create a counter sale, or tap New order for the formal flow.'
                  : tab === 'deliveries'
                    ? deliveriesView === 'ready'
                      ? 'Confirm sales orders first. Open lines with remaining qty appear here.'
                      : 'Dispatch from Ready to ship, or save a draft challan before moving stock.'
                  : tab === 'returns' ? 'Record a return against an invoice or bill.'
                  : 'Notes are created automatically from returns.'
                }
              />
            )
          }
          />
        </View>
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
      {dispatchOpen ? (
        <DispatchSheet
          open={dispatchOpen}
          preset={dispatchPreset}
          onClose={() => {
            setDispatchOpen(false);
            setDispatchPreset(null);
          }}
          onInvoiceChallan={(c) => openChallanInvoice(c.id, c)}
          onViewChallans={() => {
            setTab('deliveries');
            setDeliveriesView('challans');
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
              toast.success('Dispatched — stock moved OUT');
              setDispatchChallan(null);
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
        visible={!!challanInvoiceConfirm}
        transparent
        animationType={isPhone ? 'slide' : 'fade'}
        onRequestClose={() => (busy ? undefined : setChallanInvoiceConfirm(null))}
      >
        <Pressable
          className={`flex-1 bg-black/40 ${isPhone ? 'justify-end' : 'items-center justify-center p-4'}`}
          onPress={() => (busy ? undefined : setChallanInvoiceConfirm(null))}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            className={`bg-card w-full overflow-hidden ${
              isPhone ? 'rounded-t-2xl' : 'rounded-2xl max-w-md'
            }`}
          >
            <View className="px-5 pt-4 pb-3 border-b border-border flex-row items-center justify-between">
              <Text className="text-base font-bold text-text">Invoice this shipment</Text>
              <Pressable onPress={() => (busy ? undefined : setChallanInvoiceConfirm(null))} className="p-1">
                <Text className="text-muted text-xl">×</Text>
              </Pressable>
            </View>
            <ScrollView className="px-5 py-4" keyboardShouldPersistTaps="handled">
              <Text className="text-sm text-muted mb-3">
                {challanInvoiceConfirm
                  ? `${challanInvoiceConfirm.label} · ${challanInvoiceConfirm.customerName}`
                  : ''}
              </Text>
              {challanInvoiceConfirm?.deliverFirst ? (
                <Text className="text-xs text-muted mb-2">Marks challan delivered, then creates draft invoice.</Text>
              ) : null}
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
                    onPress={() => setChallanInvoiceConfirm(null)}
                  />
                </View>
                <View className="flex-1">
                  <Button
                    label={challanInvoiceConfirm?.deliverFirst ? 'Deliver & invoice' : 'Create invoice'}
                    variant="accent"
                    loading={busy}
                    disabled={busy}
                    onPress={confirmChallanInvoice}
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
