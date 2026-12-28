/**
 * BuildFlow - Transaction engine hooks (INVENTORY_HORIZONTAL_PLATFORM Phase 2).
 * Sales orders, delivery challans, sales/purchase returns, credit/debit notes.
 * All gated by hasInventoryFeature('sales_orders') on the backend.
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  useInfiniteQuery,
  type InfiniteData,
} from '@tanstack/react-query';
import { INVENTORY_LIST_PAGE_SIZE } from '@buildflow/shared';
import { apiFetch, apiFetchList } from '@/lib/api-client';
import { inventoryLiveQueryOptions, INVENTORY_STOCK_POLL_MS } from '@/lib/inventory-live';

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
  status: 'DRAFT' | 'CONFIRMED' | 'DELIVERED' | 'INVOICED' | 'CANCELLED';
  orderDate: string;
  expectedDelivery?: string | null;
  notes?: string | null;
  subtotal: string;
  gstAmount: string;
  total: string;
  createdAt: string;
  /** Omitted on paginated list — use `useSalesOrder(id)` for full lines. */
  lineCount?: number;
  lines: SalesOrderLine[];
  deliveryChallans: DeliveryChallan[];
}

type SalesOrderApiRow = SalesOrder & { _count?: { lines: number } };

export function normalizeSalesOrder(row: SalesOrderApiRow): SalesOrder {
  const lineCount = row._count?.lines ?? row.lineCount ?? row.lines?.length ?? 0;
  const { _count, ...rest } = row;
  return {
    ...rest,
    lineCount,
    lines: rest.lines ?? [],
    deliveryChallans: rest.deliveryChallans ?? [],
  };
}

export function salesOrderLineCount(o: Pick<SalesOrder, 'lines' | 'lineCount'>): number {
  return o.lineCount ?? o.lines.length;
}

export interface DeliveryChallan {
  id: string;
  dcNumber: string;
  salesOrderId?: string | null;
  customerName: string;
  status: 'DRAFT' | 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';
  dispatchedAt?: string | null;
  deliveredAt?: string | null;
  notes?: string | null;
  createdAt: string;
  lineCount?: number;
  lines: Array<{
    id: string;
    resourceId: string;
    itemName: string;
    unit: string;
    quantity: string;
    rate: string;
  }>;
  salesOrder?: { id: string; soNumber: string } | null;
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
  lineCount?: number;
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
  lineCount?: number;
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

export const SALES_ORDERS_PAGE_SIZE = INVENTORY_LIST_PAGE_SIZE;

type SalesOrdersListResult = {
  data: SalesOrder[];
  meta: { page: number; limit: number; total: number; totalPages: number };
};

export function useSalesOrders() {
  return useQuery({
    queryKey: transactionKeys.salesOrders,
    queryFn: () => apiFetch<SalesOrder[]>('/inventory/transactions/sales-orders'),
    ...inventoryLiveQueryOptions(INVENTORY_STOCK_POLL_MS),
  });
}

export function useSalesOrdersInfinite(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useInfiniteQuery<
    SalesOrdersListResult,
    Error,
    InfiniteData<SalesOrdersListResult>,
    readonly [string, string, string, string, string],
    number
  >({
    queryKey: [...transactionKeys.salesOrders, 'infinite', search, status] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(SALES_ORDERS_PAGE_SIZE),
      });
      if (search) qs.set('search', search);
      if (status && status !== 'ALL') qs.set('status', status);
      const { data, meta } = await apiFetchList<SalesOrderApiRow>(
        `/inventory/transactions/sales-orders?${qs}`,
        { signal },
      );
      return { data: data.map(normalizeSalesOrder), meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last) => {
      const { page, totalPages } = last.meta;
      return page < totalPages ? page + 1 : undefined;
    },
    enabled: opts?.enabled !== false,
    ...inventoryLiveQueryOptions(INVENTORY_STOCK_POLL_MS),
  });
}

export function useSalesOrder(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...transactionKeys.salesOrders, 'detail', id] as const,
    queryFn: async () => {
      const row = await apiFetch<SalesOrderApiRow>(`/inventory/transactions/sales-orders/${id}`);
      return normalizeSalesOrder(row);
    },
    enabled: Boolean(id) && enabled,
    ...inventoryLiveQueryOptions(INVENTORY_STOCK_POLL_MS),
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
      lines: Array<{ resourceId: string; quantity: number; unit: string; rate: number; gstRate?: number }>;
    }) =>
      apiFetch<SalesOrder>('/inventory/transactions/sales-orders', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: transactionKeys.salesOrders }),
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
      // Cancelling an order that held an advance changes the cash book.
      void qc.invalidateQueries({ queryKey: ['ice-cream', 'cash-book'] });
    },
  });
}

export function useInvoiceFromSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input?: {
        invoiceNumber?: string;
        dueDate?: string;
        gstRate?: number;
        taxMode?: 'GST' | 'NON_GST';
        cgstRate?: number | null;
        sgstRate?: number | null;
        notes?: string;
      };
    }) =>
      apiFetch<{ id: string; invoiceNumber: string; salesOrderId?: string | null; creditLimitWarning?: string }>(
        `/inventory/transactions/sales-orders/${id}/invoice`,
        { method: 'POST', body: JSON.stringify(input ?? {}) },
      ),
    onSuccess: () => invalidateTransactions(qc),
  });
}

/* ── Delivery challans ────────────────────────────────────────────── */

type TxListMeta = { page: number; limit: number; total: number; totalPages: number };

function normalizeLineRows<T extends { lines?: unknown[]; _count?: { lines: number }; lineCount?: number }>(
  row: T,
): T & { lines: NonNullable<T['lines']>; lineCount: number } {
  const lineCount = row._count?.lines ?? row.lineCount ?? row.lines?.length ?? 0;
  const { _count, ...rest } = row as T & { _count?: { lines: number } };
  return {
    ...rest,
    lines: (rest.lines ?? []) as NonNullable<T['lines']>,
    lineCount,
  } as T & { lines: NonNullable<T['lines']>; lineCount: number };
}

function buildTxListQuery(page: number, opts?: { search?: string; status?: string }) {
  const qs = new URLSearchParams({
    page: String(page),
    limit: String(SALES_ORDERS_PAGE_SIZE),
  });
  const search = opts?.search?.trim();
  if (search) qs.set('search', search);
  const status = opts?.status;
  if (status && status !== 'ALL') qs.set('status', status);
  return qs.toString();
}

export function useDeliveryChallansInfinite(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useInfiniteQuery<
    { data: DeliveryChallan[]; meta: TxListMeta },
    Error,
    InfiniteData<{ data: DeliveryChallan[]; meta: TxListMeta }>,
    readonly [string, string, string, string, string],
    number
  >({
    queryKey: [...transactionKeys.deliveryChallans, 'infinite', search, status] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const { data, meta } = await apiFetchList<DeliveryChallan & { _count?: { lines: number } }>(
        `/inventory/transactions/delivery-challans?${buildTxListQuery(page, { search, status })}`,
        { signal },
      );
      return { data: data.map(normalizeLineRows), meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last) => (last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined),
    enabled: opts?.enabled !== false,
    ...inventoryLiveQueryOptions(INVENTORY_STOCK_POLL_MS),
  });
}

export function useDeliveryChallans() {
  return useQuery({
    queryKey: transactionKeys.deliveryChallans,
    queryFn: () => apiFetch<DeliveryChallan[]>('/inventory/transactions/delivery-challans'),
  });
}

export function useCreateDeliveryChallan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { salesOrderId: string; notes?: string }) =>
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

/* ── Returns ──────────────────────────────────────────────────────── */

export function useSalesReturnsInfinite(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useInfiniteQuery({
    queryKey: [...transactionKeys.salesReturns, 'infinite', search, status] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const { data, meta } = await apiFetchList<SalesReturn & { _count?: { lines: number } }>(
        `/inventory/transactions/returns/sales?${buildTxListQuery(page, { search, status })}`,
        { signal },
      );
      return { data: data.map(normalizeLineRows), meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last: { meta: TxListMeta }) =>
      last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined,
    enabled: opts?.enabled !== false,
  });
}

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

export function usePurchaseReturnsInfinite(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useInfiniteQuery({
    queryKey: [...transactionKeys.purchaseReturns, 'infinite', search, status] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const { data, meta } = await apiFetchList<PurchaseReturn & { _count?: { lines: number } }>(
        `/inventory/transactions/returns/purchase?${buildTxListQuery(page, { search, status })}`,
        { signal },
      );
      return { data: data.map(normalizeLineRows), meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last: { meta: TxListMeta }) =>
      last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined,
    enabled: opts?.enabled !== false,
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

export function useCreditNotesInfinite(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useInfiniteQuery({
    queryKey: [...transactionKeys.creditNotes, 'infinite', search, status] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const { data, meta } = await apiFetchList<CreditNote>(
        `/inventory/transactions/notes/credit?${buildTxListQuery(page, { search, status })}`,
        { signal },
      );
      return { data, meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last: { meta: TxListMeta }) =>
      last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined,
    enabled: opts?.enabled !== false,
  });
}

export function useCreditNotes() {
  return useQuery({
    queryKey: transactionKeys.creditNotes,
    queryFn: () => apiFetch<CreditNote[]>('/inventory/transactions/notes/credit'),
  });
}

export function useDebitNotesInfinite(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useInfiniteQuery({
    queryKey: [...transactionKeys.debitNotes, 'infinite', search, status] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const { data, meta } = await apiFetchList<DebitNote>(
        `/inventory/transactions/notes/debit?${buildTxListQuery(page, { search, status })}`,
        { signal },
      );
      return { data, meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last: { meta: TxListMeta }) =>
      last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined,
    enabled: opts?.enabled !== false,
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
    ...inventoryLiveQueryOptions(INVENTORY_STOCK_POLL_MS),
  });
}

export function useUpcomingDeliveries(limit = 30) {
  return useQuery({
    queryKey: scheduleKeys.upcoming(limit),
    queryFn: () =>
      apiFetch<{ today: string; totalCount: number; overdueCount: number; orders: ScheduledOrder[] }>(
        `/inventory/transactions/sales-orders/schedule/upcoming?limit=${limit}`,
      ),
    ...inventoryLiveQueryOptions(INVENTORY_STOCK_POLL_MS),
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
