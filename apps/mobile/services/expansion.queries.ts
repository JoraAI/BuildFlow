/**
 * BuildFlow - React Query hooks for platform expansion features:
 * change orders, procurement, subcontract, portal, report schedules.
 */
import {
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { apiFetch, apiFetchList, type ApiListMeta } from '@/lib/api-client';
import { API_BASE_URL } from '@/constants';
import {
  invalidateProcurementLists,
  invalidateProcurementStock,
} from '@/lib/inventory-query-invalidation';
import type {
  CreateRequisitionInput,
  CreatePurchaseOrderInput,
  CreateGrnInput,
} from '@buildflow/shared';
import type { Role } from '@buildflow/shared';
import { inventoryStockQueryOptions } from '@/lib/inventory-live';

/* ------------------------------------------------------------------ */
/* Keys                                                                */
/* ------------------------------------------------------------------ */

export const expansionKeys = {
  requisitions: (projectId: string) => ['procurement', 'requisitions', projectId] as const,
  nextNumbers: (projectId: string) => ['procurement', 'next-numbers', projectId] as const,
  stock: (projectId: string) => ['procurement', 'stock', projectId] as const,
  stockSummary: (projectId: string) => ['procurement', 'stock', 'summary', projectId] as const,
  stockSummaryInfinite: (
    projectId: string,
    params: { search?: string; limit?: number; locationId?: string },
  ) => ['procurement', 'stock', 'summary', 'infinite', projectId, params] as const,
  stockBalancesLite: (projectId: string) => ['procurement', 'stock', 'balances', projectId] as const,
  stockMovements: (projectId: string, resourceId: string) =>
    ['procurement', 'stock', 'movements', projectId, resourceId] as const,
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.2): batch / expiry surfaces.
  resourceBatches: (resourceId: string) => ['inventory', 'stock', 'batches', resourceId] as const,
  expirySummary: ['inventory', 'stock', 'expiry-summary'] as const,
  portal: (token: string) => ['portal', token] as const,
};

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type ApprovalStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';

export interface RequisitionLine {
  id: string;
  resourceId: string;
  quantity: string;
  unit: string;
  boqItemId?: string | null;
  expectedRate?: string | null;
  rateSource?: string | null;
  resource?: { id: string; name: string; costPrice?: string | number | null; avgCost?: string | number | null };
  boqItem?: { itemCode: string; description: string } | null;
}

export interface PurchaseOrderLine {
  id: string;
  resourceId: string;
  quantity: string;
  unit: string;
  rate: string;
  resource: { id: string; name: string; unit: string };
}

export interface GoodsReceiptSummary {
  id: string;
  grnNumber: string;
  receivedDate: string;
  lines: Array<{ resourceId: string; quantity: string; unit: string }>;
}

export interface PurchaseOrderSummary {
  id: string;
  poNumber: string;
  status: string;
  vendorName?: string;
  vendorGstin?: string;
  totalAmount?: string;
  bills?: Array<{
    id: string;
    billNumber: string;
    status: string;
    total: string;
    attachmentUrl: string | null;
  }>;
  lines: PurchaseOrderLine[];
  goodsReceipts?: GoodsReceiptSummary[];
}

export interface Requisition {
  id: string;
  reqNumber: string;
  status: ApprovalStatus;
  notes: string | null;
  sourceType?: string | null;
  sourceRef?: string | null;
  createdAt: string;
  lines: RequisitionLine[];
  purchaseOrders?: PurchaseOrderSummary[];
}

export interface StockBalance {
  id: string;
  quantity: string;
  resource: { id: string; name: string; unit: string };
}

export interface StockLocation {
  id: string;
  name: string;
  balances: StockBalance[];
}

export interface StockSummaryRow {
  resourceId: string;
  name: string;
  unit: string;
  catalogRate?: number;
  mrp?: number | null;
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.7): vendor unit cost (null when
  // not captured). Read-only in checkout; prefills PO/GRN/receipt/reorder.
  costPrice?: number | null;
  // INVENTORY_UX_POLISH (M4): item master search keys for stock search.
  sku?: string | null;
  itemCode?: string | null;
  barcode?: string | null;
  /** Phase 1.5: low-stock threshold. */
  reorderPoint?: number;
  received: number;
  issued: number;
  balance: number;
  /** Phase 5.2: WAC unit cost + inventory value (balance × WAC). */
  unitCost?: number;
  inventoryValue?: number;
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.3): POS cart GST + tracking.
  gstRate?: number;
  trackingMode?: string;
  nextExpiryAt?: string | null;
  activeBatchCount?: number;
}

export interface StockMovementRow {
  id: string;
  type: string;
  quantity: number;
  unit: string;
  createdAt: string;
  referenceType: string | null;
  referenceId: string | null;
  referenceLabel: string | null;
  locationName: string;
  /** Phase 1.3: adjustment audit. */
  reason: string | null;
  notes: string | null;
  /** INVENTORY_HORIZONTAL_PLATFORM (Phase 8.3): batch / lot code on history. */
  batchCode: string | null;
}

export interface PortalAccessResult {
  id: string;
  label: string;
  scopes: string[];
  expiresAt: string;
  token: string;
}

export interface PortalData {
  project: {
    id: string;
    name: string;
    code: string;
    status: string;
    clientName: string;
  };
  scopes: string[];
  label: string;
  expiresAt: string;
  progress?: {
    tasks: Array<{ id: string; name: string; status: string; progressPct: number; endDate: string | null }>;
    recentReports: Array<{ id: string; reportDate: string; workDone: string | null; weather: string | null }>;
  };
  invoices?: Array<{
    id: string;
    invoiceNumber: string;
    invoiceDate: string;
    dueDate: string;
    status: string;
    total: string;
    paidAmount: string;
  }>;
}

/* ------------------------------------------------------------------ */
/* PDF path helpers                                                    */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
/* Procurement                                                         */
/* ------------------------------------------------------------------ */

export function useRequisitions(projectId: string) {
  return useQuery({
    queryKey: expansionKeys.requisitions(projectId),
    queryFn: () => apiFetch<Requisition[]>(`/projects/${projectId}/procurement/requisitions`),
    enabled: !!projectId,
  });
}

export function useCreateRequisition(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRequisitionInput) =>
      apiFetch<Requisition>(`/projects/${projectId}/procurement/requisitions`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: expansionKeys.requisitions(projectId) });
    },
  });
}

export function useDeleteRequisition(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (requisitionId: string) =>
      apiFetch<{ success: boolean }>(
        `/projects/${projectId}/procurement/requisitions/${requisitionId}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: expansionKeys.requisitions(projectId) });
    },
  });
}

export function useSubmitRequisition(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (requisitionId: string) =>
      apiFetch<Requisition>(
        `/projects/${projectId}/procurement/requisitions/${requisitionId}/submit`,
        { method: 'POST', body: '{}' },
      ),
    onSuccess: (data) => {
      // Cache-patch the status so the badge updates instantly; refetch in
      // background (void so mutateAsync settles on HTTP success, not refetch).
      qc.setQueryData<Requisition[]>(expansionKeys.requisitions(projectId), (old: Requisition[] | undefined) =>
        old?.map((r) => (r.id === data.id ? { ...r, status: data.status } : r)),
      );
      void qc.invalidateQueries({ queryKey: expansionKeys.requisitions(projectId) });
    },
  });
}

export function useApproveRequisition(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (requisitionId: string) =>
      apiFetch<Requisition>(
        `/projects/${projectId}/procurement/requisitions/${requisitionId}/approve`,
        { method: 'POST', body: '{}' },
      ),
    onSuccess: (data) => {
      qc.setQueryData<Requisition[]>(expansionKeys.requisitions(projectId), (old: Requisition[] | undefined) =>
        old?.map((r) => (r.id === data.id ? { ...r, status: data.status } : r)),
      );
      void qc.invalidateQueries({ queryKey: expansionKeys.requisitions(projectId) });
    },
  });
}

export function useCreatePurchaseOrder(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePurchaseOrderInput) =>
      apiFetch(`/projects/${projectId}/procurement/purchase-orders`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    // PROCUREMENT_PICKER_PERF: a new PO only changes the requisition list
    // (the indent gains a PO and leaves the New PO picker). No stock refetch.
    // Important: void the invalidate - returning its Promise made mutateAsync
    // wait for the full list refetch, leaving the New PO modal stuck open.
    onSuccess: () => {
      void invalidateProcurementLists(qc, projectId);
      void qc.invalidateQueries({ queryKey: expansionKeys.nextNumbers(projectId) });
    },
  });
}

/** INVENTORY_HORIZONTAL_PLATFORM (Phase 4.4): approve a SUBMITTED inventory PO. */
export function useApprovePurchaseOrder(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (poId: string) =>
      apiFetch<PurchaseOrderSummary>(`/projects/${projectId}/procurement/purchase-orders/${poId}/approve`, {
        method: 'POST',
      }),
    onSuccess: () => {
      void invalidateProcurementLists(qc, projectId);
    },
  });
}

export function useNextProcurementNumbers(projectId: string, enabled = true) {
  return useQuery({
    queryKey: expansionKeys.nextNumbers(projectId),
    queryFn: () =>
      apiFetch<{ po: string; grn: string }>(`/projects/${projectId}/procurement/next-numbers`),
    enabled: !!projectId && enabled,
    staleTime: 0,
  });
}

export function useCreateGRN(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateGrnInput) =>
      apiFetch(`/projects/${projectId}/procurement/grn`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateProcurementLists(qc, projectId);
      void invalidateProcurementStock(qc, projectId);
      // Inventory auto-draft bills appear on GRN - refresh AP lists.
      void qc.invalidateQueries({ queryKey: ['bills', 'list', projectId] });
      void qc.invalidateQueries({ queryKey: ['bills', 'summary', projectId] });
      void qc.invalidateQueries({ queryKey: expansionKeys.nextNumbers(projectId) });
    },
  });
}

export function useStock(projectId: string) {
  return useQuery({
    queryKey: expansionKeys.stock(projectId),
    queryFn: () => apiFetch<StockLocation[]>(`/projects/${projectId}/procurement/stock`),
    enabled: !!projectId,
    ...inventoryStockQueryOptions(),
  });
}

export interface StockBalanceLiteRow {
  resourceId: string;
  balance: number;
  reorderPoint: number;
  nextExpiryAt: string | null;
}

export type StockBalancesLiteOpts = {
  locationId?: string;
  enabled?: boolean;
  resourceIds?: string[];
};

function stockBalancesLitePath(projectId: string, opts?: StockBalancesLiteOpts): string {
  const qs = new URLSearchParams();
  if (opts?.locationId) qs.set('locationId', opts.locationId);
  const ids = opts?.resourceIds?.filter(Boolean);
  if (ids?.length) qs.set('resourceIds', ids.join(','));
  const q = qs.toString();
  return `/projects/${projectId}/procurement/stock/balances${q ? `?${q}` : ''}`;
}

/** Full balance map, or a subset when `resourceIds` is set (max 100 per request). */
export function useStockBalancesLite(projectId: string, opts?: StockBalancesLiteOpts) {
  const locationId = opts?.locationId;
  const resourceIds = opts?.resourceIds;
  const enabled = opts?.enabled !== false;
  const idsKey = resourceIds?.length ? resourceIds.join(',') : 'all';
  return useQuery({
    queryKey: [...expansionKeys.stockBalancesLite(projectId), locationId ?? 'all', idsKey],
    queryFn: () =>
      apiFetch<StockBalanceLiteRow[]>(stockBalancesLitePath(projectId, { locationId, resourceIds })),
    enabled: !!projectId && enabled && (!resourceIds || resourceIds.length > 0),
    ...inventoryStockQueryOptions(),
  });
}

/** One balances request per loaded materials page (50 SKUs) as the user scrolls. */
export function useStockBalancesLitePerMaterialPages(
  projectId: string,
  pages: Array<{ data: Array<{ id: string }> }> | undefined,
  opts?: { locationId?: string; enabled?: boolean },
) {
  const locationId = opts?.locationId;
  const listEnabled = opts?.enabled !== false && !!projectId;
  const queries = useQueries({
    queries: (pages ?? []).map((page, pageIndex) => {
      const resourceIds = page.data.map((r) => r.id);
      return {
        queryKey: [
          ...expansionKeys.stockBalancesLite(projectId),
          locationId ?? 'all',
          'material-page',
          pageIndex,
          resourceIds.join(','),
        ],
        queryFn: () =>
          apiFetch<StockBalanceLiteRow[]>(
            stockBalancesLitePath(projectId, { locationId, resourceIds }),
          ),
        enabled: listEnabled && resourceIds.length > 0,
        staleTime: 5 * 60 * 1000,
      };
    }),
  });
  const stock = queries.flatMap((q) => q.data ?? []);
  const isLoading = queries.some((q) => q.isLoading);
  const refetchAll = async () => {
    await Promise.all(queries.map((q) => q.refetch()));
  };
  return { stock, isLoading, refetchAll };
}

export function useStockSummary(
  projectId: string,
  locationId?: string,
  opts?: { enabled?: boolean },
) {
  const enabled = opts?.enabled !== false && !!projectId;
  return useQuery({
    queryKey: [...expansionKeys.stockSummary(projectId), locationId ?? 'all'],
    queryFn: () =>
      apiFetch<StockSummaryRow[]>(
        `/projects/${projectId}/procurement/stock/summary${locationId ? `?locationId=${locationId}` : ''}`,
      ),
    enabled,
    ...inventoryStockQueryOptions(),
  });
}

export const STOCK_SUMMARY_PAGE_SIZE = 50;

export type StockSummaryPage = { data: StockSummaryRow[]; meta: ApiListMeta };

/** Stock home list: one `stock/summary` request per 50 rows when the user scrolls. */
export function useStockSummaryInfinite(
  projectId: string,
  opts?: {
    locationId?: string;
    search?: string;
    limit?: number;
    enabled?: boolean;
  },
) {
  const pageSize = Math.min(opts?.limit ?? STOCK_SUMMARY_PAGE_SIZE, 100);
  const search = opts?.search?.trim() ?? '';
  const locationId = opts?.locationId;

  return useInfiniteQuery<
    StockSummaryPage,
    Error,
    InfiniteData<StockSummaryPage>,
    ReturnType<typeof expansionKeys.stockSummaryInfinite>,
    number
  >({
    queryKey: expansionKeys.stockSummaryInfinite(projectId, {
      search,
      limit: pageSize,
      locationId: locationId ?? 'all',
    }),
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(pageSize),
      });
      if (locationId) qs.set('locationId', locationId);
      if (search) qs.set('search', search);
      const { data, meta } = await apiFetchList<StockSummaryRow>(
        `/projects/${projectId}/procurement/stock/summary?${qs}`,
        { signal },
      );
      return { data, meta };
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      const { page, totalPages } = lastPage.meta;
      return page < totalPages ? page + 1 : undefined;
    },
    staleTime: 5 * 60 * 1000,
    enabled: opts?.enabled !== false && !!projectId,
  });
}

export function useStockMovements(projectId: string, resourceId: string | undefined, locationId?: string) {
  return useQuery({
    queryKey: [...expansionKeys.stockMovements(projectId, resourceId ?? ''), locationId ?? 'all'],
    queryFn: () =>
      apiFetch<StockMovementRow[]>(
        `/projects/${projectId}/procurement/stock/movements?resourceId=${resourceId}&locationId=${locationId ?? ''}&limit=50`,
      ),
    enabled: !!projectId && !!resourceId,
    ...inventoryStockQueryOptions(),
  });
}

export interface StockIssueLineResult {
  movementId: string;
  resourceId: string;
  resourceName: string;
  unit: string;
  quantityIssued: number;
  quantityOnHand: number;
  unitPrice: number | null;
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.3): server FEFO lot allocations.
  allocations: Array<{ batchCode: string; quantity: number; expiresAt: string | null }> | null;
}

export interface StockIssueResult extends StockIssueLineResult {
  movementIds: string[];
  lines: StockIssueLineResult[];
  notes: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerAddress: string | null;
  draftInvoiceId: string | null;
}

export interface IssueStockInput {
  lines: Array<{
    resourceId: string;
    quantity: number;
    /** Transaction unit; omit = item base. Converted to base on the server. */
    unit?: string;
    unitPrice?: number;
  }>;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 2.5): optional party-master link.
  customerId?: string;
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 3.1): issue from a specific warehouse.
  locationId?: string;
  notes?: string;
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.2): authorized override to sell
  // EXPIRED lots (FEFO otherwise rejects expired-only stock).
  allowExpired?: boolean;
  /** GST tax invoice vs Bill of Supply for the auto draft invoice. */
  taxMode?: 'GST' | 'NON_GST';
  cgstRate?: number | null;
  sgstRate?: number | null;
}

export type ConfirmCheckoutMailroomResult = {
  salesOrderId: string;
  soNumber: string;
  draftInvoiceId: string;
};

export function useConfirmCheckoutMailroomSale(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: IssueStockInput) =>
      apiFetch<ConfirmCheckoutMailroomResult>(
        `/projects/${projectId}/procurement/stock/checkout-mailroom`,
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inbound-orders', 'mailroom-board'] });
      void qc.invalidateQueries({ queryKey: ['transactions', 'sales-orders'] });
      void qc.invalidateQueries({ queryKey: ['invoices', 'list', projectId] });
      void qc.invalidateQueries({ queryKey: expansionKeys.stockSummary(projectId) });
    },
  });
}

export function useIssueStock(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: IssueStockInput) =>
      apiFetch<StockIssueResult>(`/projects/${projectId}/procurement/stock/issue`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: expansionKeys.stockSummary(projectId) });
      void qc.invalidateQueries({ queryKey: expansionKeys.stock(projectId) });
      void qc.invalidateQueries({ queryKey: ['procurement', 'stock', 'movements', projectId] });
      void qc.invalidateQueries({ queryKey: ['invoices', 'list', projectId] });
      void qc.invalidateQueries({ queryKey: ['transactions', 'sales-orders'] });
      // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.3): a counter sale changes
      // lot balances, the executive dashboard, and expiry buckets.
      void qc.invalidateQueries({ queryKey: ['inventory', 'stock', 'batches'] });
      void qc.invalidateQueries({ queryKey: ['inventory', 'stock', 'expiry-summary'] });
      void qc.invalidateQueries({ queryKey: ['inventory', 'analytics', 'dashboard'] });
    },
  });
}

// INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.2): batch / expiry read surfaces
// (Kirana-vertical only; the backend `batch_expiry` gate returns 403 otherwise).

export interface ResourceBatchRow {
  id: string;
  locationId: string;
  locationName: string;
  batchCode: string;
  manufacturedAt: string | null;
  expiresAt: string | null;
  quantity: number;
  receivedAt: string;
  daysToExpiry: number | null;
  bucket: 'EXPIRED' | '0_30' | '31_60' | '61_90' | 'OVER_90' | null;
}

export function useResourceBatches(resourceId: string | undefined, locationId?: string) {
  return useQuery({
    queryKey: [...expansionKeys.resourceBatches(resourceId ?? ''), locationId ?? 'all'],
    queryFn: () =>
      apiFetch<ResourceBatchRow[]>(
        `/inventory/stock/batches?resourceId=${resourceId}${locationId ? `&locationId=${locationId}` : ''}`,
      ),
    enabled: !!resourceId,
  });
}

export function useUpdateBatchMetadata(resourceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; manufacturedAt?: string | null; expiresAt?: string | null }) =>
      apiFetch(`/inventory/stock/batches/${input.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          manufacturedAt: input.manufacturedAt || null,
          expiresAt: input.expiresAt || null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: expansionKeys.resourceBatches(resourceId) });
      qc.invalidateQueries({ queryKey: expansionKeys.expirySummary });
    },
  });
}

export interface ExpiryBucketSummary {
  EXPIRED: number;
  '0_30': number;
  '31_60': number;
  '61_90': number;
  OVER_90: number;
  totalTrackedLots: number;
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.4): WAC values for the KPIs.
  EXPIRED_VALUE: number;
  '0_30_VALUE': number;
}

export function useExpirySummary() {
  return useQuery({
    queryKey: expansionKeys.expirySummary,
    queryFn: () => apiFetch<ExpiryBucketSummary>('/inventory/stock/expiry-summary'),
    ...inventoryStockQueryOptions(),
  });
}

export interface AdjustStockInput {
  resourceId: string;
  delta: number;
  reason:
    | 'DAMAGE'
    | 'LOSS'
    | 'THEFT'
    | 'EXPIRY'
    | 'STOCKTAKE'
    | 'OPENING_STOCK'
    | 'FOUND_STOCK'
    | 'CORRECTION'
    | 'OTHER';
  notes?: string;
  // INVENTORY_HORIZONTAL_PLATFORM (Phase 3.1): adjust a specific warehouse.
  locationId?: string;
}

export interface AdjustStockResult {
  movementId: string;
  resourceId: string;
  resourceName: string;
  unit: string;
  delta: number;
  previousOnHand: number;
  quantityOnHand: number;
  reason: string;
  notes: string | null;
}

/** INVENTORY_HORIZONTAL_PLATFORM (Phase 1.3): stock adjustment. */
export function useAdjustStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AdjustStockInput) =>
      apiFetch<AdjustStockResult>('/inventory/stock/adjust', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['procurement', 'stock', 'summary'] });
      void qc.invalidateQueries({ queryKey: ['procurement', 'stock', 'movements'] });
    },
  });
}

export interface QuickVendorReceiptInput {
  vendorId?: string;
  vendorName?: string;
  invoiceNumber?: string;
  receivedDate: string;
  notes?: string;
  locationId?: string;
  lines: Array<{
    resourceId: string;
    quantity: number;
    /** Transaction unit; omit = item base. Converted to base for stock IN. */
    unit?: string;
    unitCost: number;
    batchCode?: string;
    manufacturedAt?: string;
    expiresAt?: string;
  }>;
}

export function useQuickVendorReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: QuickVendorReceiptInput) =>
      apiFetch('/inventory/stock/quick-receipt', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['procurement', 'stock'] });
      qc.invalidateQueries({ queryKey: ['inventory', 'stock'] });
      qc.invalidateQueries({ queryKey: ['inventory', 'analytics'] });
      qc.invalidateQueries({ queryKey: ['resources'] });
    },
  });
}

export interface OpeningStockLine {
  resourceId?: string;
  sku?: string;
  itemCode?: string;
  name?: string;
  quantity: number;
  rate?: number;
  // INVENTORY_KIRANA_RETAIL_WHOLESALE (Phase 11.2): optional lot metadata.
  batchCode?: string;
  manufacturedAt?: string | Date;
  expiresAt?: string | Date;
}

export interface OpeningStockResult {
  applied: number;
  missed: number;
  lines: Array<{ resourceId: string; resourceName: string; unit: string; delta: number; quantityOnHand: number }>;
  unmatched: Array<{ key: string; reason: string }>;
}

/** INVENTORY_HORIZONTAL_PLATFORM (Phase 1.4): opening stock import. */
export function useImportOpeningStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { lines: OpeningStockLine[]; locationId?: string }) =>
      apiFetch<OpeningStockResult>('/inventory/stock/opening-stock', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['procurement', 'stock', 'summary'] });
      void qc.invalidateQueries({ queryKey: ['procurement', 'stock', 'movements'] });
      void qc.invalidateQueries({ queryKey: ['resources'] });
    },
  });
}

export async function fetchPortalData(token: string): Promise<PortalData> {
  const res = await fetch(`${API_BASE_URL}/portal/${token}`);
  const body = await res.json().catch(() => ({ success: false }));
  if (!res.ok || !body.success) {
    throw new Error(body.error?.message ?? 'Invalid or expired portal link');
  }
  return body.data as PortalData;
}

export interface SubPortalData {
  project: { id: string; name: string; code: string };
  subcontractor: { id: string; name: string };
  workOrder?: { id: string; woNumber: string; scope: string; contractValue: string; status: string };
  workOrders?: Array<{
    id: string;
    woNumber: string;
    scope: string;
    contractValue: string;
    status: string;
  }>;
  scopes: string[];
  label: string;
  expiresAt: string;
  payments?: Array<{
    id: string;
    billNumber: string;
    status: string;
    total: string;
    paidAmount: string;
  }>;
}

export async function fetchSubPortalData(token: string): Promise<SubPortalData> {
  const res = await fetch(`${API_BASE_URL}/portal/sub/${token}`);
  const body = await res.json().catch(() => ({ success: false }));
  if (!res.ok || !body.success) {
    throw new Error(body.error?.message ?? 'Invalid or expired portal link');
  }
  return body.data as SubPortalData;
}

export function useSubPortalData(token: string) {
  return useQuery({
    queryKey: ['sub-portal', token],
    queryFn: () => fetchSubPortalData(token),
    enabled: !!token,
    retry: false,
  });
}

export function usePortalData(token: string) {
  return useQuery({
    queryKey: expansionKeys.portal(token),
    queryFn: () => fetchPortalData(token),
    enabled: !!token,
    retry: false,
  });
}

/* ------------------------------------------------------------------ */
