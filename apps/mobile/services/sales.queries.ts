/**
 * BuildFlow - Transaction engine hooks (INVENTORY_HORIZONTAL_PLATFORM Phase 2).
 * Sales orders, delivery challans, sales/purchase returns, credit/debit notes.
 * All gated by hasInventoryFeature('sales_orders') on the backend.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { inventoryLiveQueryOptions, INVENTORY_LIST_POLL_MS } from '@/lib/inventory-live';

export interface SalesOrderLine {
  id: string;
  resourceId: string;
  itemName: string;
  unit: string;
  quantity: string;
  rate: string;
  amount: string;
  gstRate: string;
  deliveredQty: string;
}

export interface SalesOrder {
  id: string;
  soNumber: string;
  customerId?: string | null;
  customerName: string;
  source?: 'MANUAL' | 'B2B_APP' | 'WHATSAPP' | 'EMAIL' | 'UPLOAD' | string;
  status: 'DRAFT' | 'CONFIRMED' | 'DELIVERED' | 'INVOICED' | 'CANCELLED';
  orderDate: string;
  expectedDelivery?: string | null;
  notes?: string | null;
  subtotal: string;
  gstAmount: string;
  total: string;
  createdAt: string;
  lines: SalesOrderLine[];
  deliveryChallans: Array<
    DeliveryChallan & { invoice?: { id: string; invoiceNumber: string; status: string } | null }
  >;
}

export interface DeliveryChallan {
  id: string;
  dcNumber: string;
  salesOrderId?: string | null;
  customerName: string;
  status: 'DRAFT' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';
  dispatchedAt?: string | null;
  deliveredAt?: string | null;
  tentativeDeliveryAt?: string | null;
  notes?: string | null;
  createdAt: string;
  lines: Array<{
    id: string;
    resourceId: string;
    itemName: string;
    unit: string;
    quantity: string;
    rate: string;
  }>;
  salesOrder?: { id: string; soNumber: string } | null;
  deliveryRun?: { id: string; runNumber: string; runDate: string } | null;
  deliveryRunVehicle?: {
    id: string;
    code: string;
    label: string;
    driverName?: string | null;
    transportMode?: 'OWN' | 'THIRD_PARTY';
    transporterName?: string | null;
    fleetVehicle?: { id: string; registrationNumber: string; displayName?: string | null } | null;
  } | null;
  invoice?: { id: string; invoiceNumber: string; status: string } | null;
}

export interface SalesReturn {
  id: string;
  returnNumber: string;
  invoiceId?: string | null;
  customerName: string;
  returnDate: string;
  status: 'DRAFT' | 'ISSUED' | 'VOID';
  reason?: string | null;
  subtotal: string;
  gstAmount: string;
  total: string;
  createdAt: string;
  lines: Array<{
    id: string;
    resourceId: string;
    itemName: string;
    unit: string;
    quantity: string;
    returnKind: 'GOOD' | 'DAMAGED';
    rate: string;
    gstRate: string;
  }>;
  creditNote?: { id: string; creditNoteNumber: string } | null;
}

export interface PurchaseReturn {
  id: string;
  returnNumber: string;
  billId?: string | null;
  vendorName: string;
  returnDate: string;
  status: 'DRAFT' | 'ISSUED' | 'VOID';
  reason?: string | null;
  total: string;
  createdAt: string;
  lines: Array<{
    id: string;
    resourceId: string;
    itemName: string;
    unit: string;
    quantity: string;
    rate: string;
  }>;
  debitNote?: { id: string; debitNoteNumber: string } | null;
}

export interface CreditNote {
  id: string;
  creditNoteNumber: string;
  customerName: string;
  creditDate: string;
  status: 'DRAFT' | 'ISSUED' | 'VOID';
  total: string;
  createdAt: string;
  salesReturn?: { id: string; returnNumber: string } | null;
}

export interface DebitNote {
  id: string;
  debitNoteNumber: string;
  vendorName: string;
  debitDate: string;
  status: 'DRAFT' | 'ISSUED' | 'VOID';
  total: string;
  createdAt: string;
  purchaseReturn?: { id: string; returnNumber: string } | null;
}

const transactionKeys = {
  salesOrders: ['transactions', 'sales-orders'] as const,
  deliveryChallans: ['transactions', 'delivery-challans'] as const,
  openShipments: ['transactions', 'delivery-runs', 'open-shipments'] as const,
  deliveryRuns: ['transactions', 'delivery-runs', 'list'] as const,
  salesReturns: ['transactions', 'returns', 'sales'] as const,
  purchaseReturns: ['transactions', 'returns', 'purchase'] as const,
  creditNotes: ['transactions', 'notes', 'credit'] as const,
  debitNotes: ['transactions', 'notes', 'debit'] as const,
};

export function invalidateTransactions(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ['transactions'] });
  void qc.invalidateQueries({ queryKey: ['projects'] });
  void qc.invalidateQueries({ queryKey: ['invoices'] });
}

/* ── Sales orders ─────────────────────────────────────────────────── */

export function useSalesOrders() {
  return useQuery({
    queryKey: transactionKeys.salesOrders,
    queryFn: () => apiFetch<SalesOrder[]>('/inventory/transactions/sales-orders'),
    ...inventoryLiveQueryOptions(INVENTORY_LIST_POLL_MS),
  });
}

export function useCreateSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      customerId?: string;
      customerName: string;
      orderDate: string;
      expectedDelivery?: string;
      notes?: string;
      linkPoInbox?: boolean;
      lines: Array<{ resourceId: string; quantity: number; unit: string; rate: number; gstRate?: number }>;
    }) =>
      apiFetch<SalesOrder>('/inventory/transactions/sales-orders', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: transactionKeys.salesOrders });
      void qc.invalidateQueries({ queryKey: ['inbound-orders'] });
    },
  });
}

export function useSalesOrderAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      action,
      advanceRefunded,
      refundMethod,
    }: {
      id: string;
      action: 'confirm' | 'cancel';
      /** Cancel of an order holding an advance: was it refunded to the customer? */
      advanceRefunded?: boolean;
      refundMethod?: 'CASH' | 'UPI' | 'BANK';
    }) =>
      apiFetch<SalesOrder>(`/inventory/transactions/sales-orders/${id}/action`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          ...(advanceRefunded !== undefined ? { advanceRefunded } : {}),
          ...(advanceRefunded && refundMethod ? { refundMethod } : {}),
        }),
      }),
    onSuccess: () => {
      invalidateTransactions(qc);
      void qc.invalidateQueries({ queryKey: ['inbound-orders'] });
      void qc.invalidateQueries({ queryKey: ['inbound-orders', 'mailroom-board'] });
      // Cancelling an order that held an advance changes the cash book.
      void qc.invalidateQueries({ queryKey: ['b2b', 'cash-book'] });
    },
  });
}

export function useInvoiceFromDeliveryChallan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input?: {
        taxMode?: 'GST' | 'NON_GST';
        gstRate?: number;
        cgstRate?: number | null;
        sgstRate?: number | null;
        notes?: string;
      };
    }) =>
      apiFetch<{ id: string; invoiceNumber: string; salesOrderId?: string | null; creditLimitWarning?: string }>(
        `/inventory/transactions/delivery-challans/${id}/invoice`,
        { method: 'POST', body: JSON.stringify(input ?? {}) },
      ),
    onSuccess: () => {
      invalidateTransactions(qc);
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
}

/* ── Delivery challans ────────────────────────────────────────────── */

export function useDeliveryChallans() {
  return useQuery({
    queryKey: transactionKeys.deliveryChallans,
    queryFn: () => apiFetch<DeliveryChallan[]>('/inventory/transactions/delivery-challans'),
  });
}

export function useCreateDeliveryChallan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      salesOrderId: string;
      notes?: string;
      lines?: Array<{ salesOrderLineId: string; quantity: number; batchCode?: string }>;
    }) =>
      apiFetch<DeliveryChallan>('/inventory/transactions/delivery-challans', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function useChallanTransition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, locationId }: { id: string; action: 'dispatch' | 'deliver'; locationId?: string }) =>
      apiFetch<DeliveryChallan & { draftInvoiceId?: string | null }>(
        `/inventory/transactions/delivery-challans/${id}/${action}`,
        {
          method: 'POST',
          // INVENTORY_HORIZONTAL_PLATFORM (Phase 8.6): dispatch from a specific warehouse.
          body: JSON.stringify(locationId ? { locationId } : {}),
        },
      ),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function useChallanReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      lines,
      locationId,
    }: {
      id: string;
      lines: Array<{ resourceId: string; quantity: number; reason?: string; returnKind?: 'GOOD' | 'DAMAGED' }>;
      locationId?: string;
    }) =>
      apiFetch<DeliveryChallan>(`/inventory/transactions/delivery-challans/${id}/return`, {
        method: 'POST',
        body: JSON.stringify({ lines, locationId }),
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

/* ── Delivery runs (multi-customer / multi-vehicle) ───────────────── */

export type OpenShipmentLine = {
  salesOrderId: string;
  soNumber: string;
  customerId: string | null;
  customerName: string;
  salesOrderLineId: string;
  resourceId: string;
  itemName: string;
  unit: string;
  orderedQty: number;
  deliveredQty: number;
  reservedQty: number;
  remainingQty: number;
  rate: number;
};

export type DeliveryRunVehicleRow = {
  id: string;
  code: string;
  label: string;
  driverName?: string | null;
  fleetVehicleId?: string | null;
  transportMode?: 'OWN' | 'THIRD_PARTY';
  transporterName?: string | null;
  plannedDepartAt?: string | null;
  plannedReturnAt?: string | null;
  fleetVehicle?: {
    id: string;
    registrationNumber: string;
    displayName?: string | null;
  } | null;
};

export type DeliveryRun = {
  id: string;
  runNumber: string;
  rideName: string;
  status: 'DRAFT' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';
  runDate: string;
  dispatchedAt?: string | null;
  notes?: string | null;
  vehicles: DeliveryRunVehicleRow[];
  lines: Array<{
    id: string;
    vehicleId: string;
    salesOrderId: string;
    salesOrderLineId: string;
    customerName: string;
    soNumber?: string;
    itemName: string;
    unit: string;
    quantity: string | number;
    tentativeDeliveryAt?: string | null;
  }>;
  challans?: Array<{
    id: string;
    dcNumber: string;
    customerName: string;
    status: string;
    dispatchedAt?: string | null;
    tentativeDeliveryAt?: string | null;
    salesOrderId?: string | null;
    invoice?: { id: string; invoiceNumber: string; status: string } | null;
  }>;
};

export type CreateDeliveryRunPayload = {
  /** Required on POST only; ignored on PATCH (immutable after create). */
  rideName?: string;
  runDate?: string;
  notes?: string;
  vehicles: Array<{
    code: string;
    label: string;
    driverName?: string | null;
    fleetVehicleId?: string;
    transportMode?: 'OWN' | 'THIRD_PARTY';
    transporterName?: string | null;
    plannedDepartAt?: string;
    plannedReturnAt?: string;
  }>;
  lines: Array<{
    salesOrderLineId: string;
    quantity: number;
    vehicleCode: string;
    batchCode?: string | null;
    tentativeDeliveryAt?: string;
  }>;
};

export function useOpenShipments(
  enabled = true,
  opts?: { refetchOnWindowFocus?: boolean },
) {
  return useQuery({
    queryKey: transactionKeys.openShipments,
    enabled,
    refetchOnWindowFocus: opts?.refetchOnWindowFocus ?? true,
    queryFn: () =>
      apiFetch<OpenShipmentLine[]>('/inventory/transactions/delivery-runs/open-shipments'),
  });
}

export function useDeliveryRuns(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: [...transactionKeys.deliveryRuns, from, to],
    enabled,
    retry: false,
    queryFn: () =>
      apiFetch<DeliveryRun[]>(
        `/inventory/transactions/delivery-runs?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
  });
}

export function useDeliveryRun(id: string | null) {
  return useQuery({
    queryKey: ['transactions', 'delivery-runs', id],
    enabled: Boolean(id),
    queryFn: () => apiFetch<DeliveryRun>(`/inventory/transactions/delivery-runs/${id}`),
  });
}

export function useDeliveryRunConflicts(
  params: { fleetVehicleId: string; from: string; to: string; excludeRunId?: string } | null,
) {
  return useQuery({
    queryKey: ['transactions', 'delivery-runs', 'conflicts', params],
    enabled: Boolean(params?.fleetVehicleId),
    queryFn: () => {
      const q = new URLSearchParams({
        fleetVehicleId: params!.fleetVehicleId,
        from: params!.from,
        to: params!.to,
      });
      if (params!.excludeRunId) q.set('excludeRunId', params!.excludeRunId);
      return apiFetch<
        Array<{ runId: string; runNumber: string; status: string; windowStart: string; windowEnd: string }>
      >(`/inventory/transactions/delivery-runs/conflicts?${q.toString()}`);
    },
  });
}

export function useCreateDeliveryRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateDeliveryRunPayload) =>
      apiFetch<DeliveryRun>('/inventory/transactions/delivery-runs', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function useUpdateDeliveryRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: CreateDeliveryRunPayload & { id: string }) =>
      apiFetch<DeliveryRun>(`/inventory/transactions/delivery-runs/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function useCancelDeliveryRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<DeliveryRun>(`/inventory/transactions/delivery-runs/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function useDispatchDeliveryRun() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, locationId, dispatchedAt }: { id: string; locationId?: string; dispatchedAt?: string }) =>
      apiFetch<DeliveryRun>(`/inventory/transactions/delivery-runs/${id}/dispatch`, {
        method: 'POST',
        body: JSON.stringify({
          ...(locationId ? { locationId } : {}),
          ...(dispatchedAt ? { dispatchedAt } : {}),
        }),
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function usePatchDeliveryRunTransport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...body
    }: {
      id: string;
      driverName?: string | null;
      fleetVehicleId?: string;
      label?: string;
      transportMode?: 'OWN' | 'THIRD_PARTY';
      transporterName?: string | null;
      plannedDepartAt?: string;
    }) =>
      apiFetch<DeliveryRun>(`/inventory/transactions/delivery-runs/${id}/transport`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function useDeliverDeliveryChallan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<DeliveryChallan>(`/inventory/transactions/delivery-challans/${id}/deliver`, {
        method: 'POST',
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function useUpdateChallanTentativeDelivery() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, tentativeDeliveryAt }: { id: string; tentativeDeliveryAt: string | null }) =>
      apiFetch<DeliveryChallan>(`/inventory/transactions/delivery-challans/${id}/tentative-delivery`, {
        method: 'PATCH',
        body: JSON.stringify({ tentativeDeliveryAt }),
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

/* ── Returns ──────────────────────────────────────────────────────── */

export function useSalesReturns() {
  return useQuery({
    queryKey: transactionKeys.salesReturns,
    queryFn: () => apiFetch<SalesReturn[]>('/inventory/transactions/returns/sales'),
  });
}

export interface ValidatedScanResult {
  resource: {
    id: string;
    name: string;
    unit: string;
    barcode?: string | null;
    sku?: string | null;
    itemCode?: string | null;
    catalogRate: number;
  };
  matchingLines: Array<{
    invoiceId: string;
    invoiceNumber: string;
    clientName: string;
    invoiceDate: string;
    invoiceLineItemId: string;
    dispatchedQty: number;
    rate: number;
    gstRate: number;
    amount: number;
  }>;
  totalDispatched: number;
  totalPreviouslyReturned: number;
  maxReturnable: number;
  isValidDispatch: boolean;
}

export function useValidateReturnScan() {
  return useMutation({
    mutationFn: (input: { barcode: string; invoiceId?: string; customerId?: string }) =>
      apiFetch<ValidatedScanResult>('/inventory/transactions/returns/validate-scan', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
  });
}

export function useApproveSalesReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ returnId, data }: { returnId: string; data?: { targetLocationId?: string; notes?: string } }) =>
      apiFetch<{ salesReturn: SalesReturn; approved: boolean }>(`/inventory/transactions/returns/sales/${returnId}/approve`, {
        method: 'POST',
        body: JSON.stringify(data ?? {}),
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function useCreateSalesReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      invoiceId: string;
      returnDate: string;
      reason?: string;
      targetLocationId?: string;
      status?: 'DRAFT' | 'PENDING_APPROVAL' | 'ISSUED';
      lines: Array<{
        resourceId: string;
        quantity: number;
        unit: string;
        rate: number;
        gstRate?: number;
        returnKind: 'GOOD' | 'DAMAGED';
      }>;
    }) =>
      apiFetch<{ salesReturn: SalesReturn; creditNoteId: string | null; invoiceAdjusted?: boolean }>(
        '/inventory/transactions/returns/sales',
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      ),
    onSuccess: () => invalidateTransactions(qc),
  });
}

export function usePurchaseReturns() {
  return useQuery({
    queryKey: transactionKeys.purchaseReturns,
    queryFn: () => apiFetch<PurchaseReturn[]>('/inventory/transactions/returns/purchase'),
  });
}

export function useCreatePurchaseReturn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      billId: string;
      returnDate: string;
      reason?: string;
      lines: Array<{ resourceId: string; quantity: number; unit: string; rate: number; gstRate?: number }>;
    }) =>
      apiFetch<{ purchaseReturn: PurchaseReturn; debitNoteId: string }>('/inventory/transactions/returns/purchase', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateTransactions(qc),
  });
}

/* ── Notes ────────────────────────────────────────────────────────── */

export function useCreditNotes() {
  return useQuery({
    queryKey: transactionKeys.creditNotes,
    queryFn: () => apiFetch<CreditNote[]>('/inventory/transactions/notes/credit'),
  });
}

export function useDebitNotes() {
  return useQuery({
    queryKey: transactionKeys.debitNotes,
    queryFn: () => apiFetch<DebitNote[]>('/inventory/transactions/notes/debit'),
  });
}

/** INVENTORY_HORIZONTAL_PLATFORM (Phase 5.4): issue a DRAFT note (DRAFT → ISSUED). */
export function useIssueCreditNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<CreditNote>(`/inventory/transactions/notes/credit/${id}/issue`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: transactionKeys.creditNotes }),
  });
}

export function useIssueDebitNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<DebitNote>(`/inventory/transactions/notes/debit/${id}/issue`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: transactionKeys.debitNotes }),
  });
}


/* ── Scheduled deliveries (checkout "delivery later") ──────────────── */

export interface ScheduledOrderLine {
  id: string;
  resourceId: string;
  itemName: string;
  unit: string;
  quantity: number;
  rate: number;
  amount: number;
  gstRate: number;
  deliveredQty: number;
}

export interface ScheduledOrder {
  id: string;
  soNumber: string;
  customerName: string;
  customerPhone: string | null;
  customerAddress: string | null;
  status: 'DRAFT' | 'CONFIRMED' | 'DELIVERED' | 'INVOICED' | 'CANCELLED';
  source: string;
  /** YYYY-MM-DD */
  expectedDelivery: string | null;
  orderDate: string;
  notes: string | null;
  isScheduledSale: boolean;
  subtotal: number;
  gstAmount: number;
  total: number;
  isOverdue: boolean;
  lines: ScheduledOrderLine[];
  invoice: {
    id: string;
    invoiceNumber: string;
    status: 'DRAFT' | 'SENT' | 'PAID' | 'OVERDUE';
    taxMode: 'GST' | 'NON_GST';
    total: number;
    paidAmount: number;
    balance: number;
  } | null;
}

export interface CreateScheduledSaleInput {
  lines: Array<{ resourceId: string; quantity: number; unit?: string; unitPrice?: number }>;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  notes?: string;
  taxMode?: 'GST' | 'NON_GST';
  cgstRate?: number | null;
  sgstRate?: number | null;
  /** YYYY-MM-DD (today or later). */
  deliveryDate: string;
  advanceAmount?: number;
  advanceMethod?: 'CASH' | 'UPI' | 'BANK';
}

export type ScheduledSaleResult = ScheduledOrder & { advancePaid: number; balanceDue: number };

const scheduleKeys = {
  range: (from: string, to: string) => ['transactions', 'schedule', 'range', from, to] as const,
  upcoming: (limit: number) => ['transactions', 'schedule', 'upcoming', limit] as const,
  committed: ['transactions', 'schedule', 'committed'] as const,
};

function invalidateAfterDeliveryChange(qc: ReturnType<typeof useQueryClient>) {
  invalidateTransactions(qc);
  void qc.invalidateQueries({ queryKey: ['procurement', 'stock'] });
  void qc.invalidateQueries({ queryKey: ['inventory', 'stock'] });
  void qc.invalidateQueries({ queryKey: ['inventory', 'analytics'] });
}

export function useScheduledOrders(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: scheduleKeys.range(from, to),
    queryFn: () =>
      apiFetch<{ today: string; orders: ScheduledOrder[] }>(
        `/inventory/transactions/sales-orders/schedule?from=${from}&to=${to}`,
      ),
    enabled,
    ...inventoryLiveQueryOptions(INVENTORY_LIST_POLL_MS),
  });
}

export function useUpcomingDeliveries(limit = 30) {
  return useQuery({
    queryKey: scheduleKeys.upcoming(limit),
    queryFn: () =>
      apiFetch<{ today: string; totalCount: number; overdueCount: number; orders: ScheduledOrder[] }>(
        `/inventory/transactions/sales-orders/schedule/upcoming?limit=${limit}`,
      ),
    ...inventoryLiveQueryOptions(INVENTORY_LIST_POLL_MS),
  });
}

/** Base-unit quantity already promised to confirmed (undelivered) orders, per item. */
export function useCommittedQuantities(enabled = true) {
  return useQuery({
    queryKey: scheduleKeys.committed,
    queryFn: () =>
      apiFetch<{ committed: Record<string, number> }>(
        '/inventory/transactions/sales-orders/schedule/committed',
      ),
    enabled,
    staleTime: 15_000,
  });
}

export function useCreateScheduledSale() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateScheduledSaleInput) =>
      apiFetch<ScheduledSaleResult>('/inventory/transactions/sales-orders/scheduled', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => invalidateAfterDeliveryChange(qc),
  });
}

export function useFulfillScheduledOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, locationId }: { id: string; locationId?: string }) =>
      apiFetch<{ salesOrderId: string; challanId: string; invoiceId: string | null }>(
        `/inventory/transactions/sales-orders/${id}/fulfill`,
        { method: 'POST', body: JSON.stringify(locationId ? { locationId } : {}) },
      ),
    onSuccess: () => invalidateAfterDeliveryChange(qc),
  });
}

export function useRescheduleSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, deliveryDate }: { id: string; deliveryDate: string }) =>
      apiFetch<ScheduledOrder>(`/inventory/transactions/sales-orders/${id}/delivery-date`, {
        method: 'PATCH',
        body: JSON.stringify({ deliveryDate }),
      }),
    onSuccess: () => invalidateAfterDeliveryChange(qc),
  });
}
