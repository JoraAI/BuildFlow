/**
 * BuildFlow - React Query hooks for invoices, bills, and financial reports.
 */
import {
  useMutation,
  useQuery,
  useQueryClient,
  useInfiniteQuery,
  type InfiniteData,
} from '@tanstack/react-query';
import { INVENTORY_LIST_PAGE_SIZE, todayDateOnly } from '@buildflow/shared';
import { apiFetch, apiFetchList } from '@/lib/api-client';
import {
  appendSaleCollectionToCashBookDay,
  appendVendorPaymentToCashBookDay,
  refreshInventoryCashBook,
} from '@/lib/inventory-cash-book';

export const INVOICES_PAGE_SIZE = INVENTORY_LIST_PAGE_SIZE;
export const BILLS_PAGE_SIZE = INVENTORY_LIST_PAGE_SIZE;

type InvoiceListResult = {
  data: Invoice[];
  meta: { page: number; limit: number; total: number; totalPages: number };
};
type BillListResult = {
  data: Bill[];
  meta: { page: number; limit: number; total: number; totalPages: number };
};
import {
  invalidateProjectBoq,
  invalidateProjectCore,
  invalidateBillPaymentImpact,
  invalidateAnalyticsDashboard,
} from '@/lib/project-query-invalidation';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
export interface InvoiceLineItem {
  id: string;
  description: string;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
  gstRate: number;
  hsnSacCode?: string | null;
  resourceId?: string | null;
  previousQty?: number;
  currentQty?: number;
  cumulativeQty?: number;
  certifiedAmount?: number;
}

export type InvoiceType = 'STANDARD' | 'RUNNING_ACCOUNT' | 'MILESTONE';

export interface Invoice {
  id: string;
  projectId: string;
  invoiceNumber: string;
  clientName: string;
  clientGstin?: string | null;
  clientState?: string | null;
  clientAddress?: string | null;
  clientPhone?: string | null;
  invoiceDate: string;
  dueDate: string;
  status: 'DRAFT' | 'SENT' | 'PAID' | 'OVERDUE';
  invoiceType?: InvoiceType;
  raSequence?: number | null;
  milestoneLabel?: string | null;
  retentionPct?: number;
  retentionAmount?: number;
  previousCertifiedTotal?: number;
  currentCertifiedTotal?: number;
  cumulativeCertifiedTotal?: number;
  subtotal: number;
  discountPct?: number;
  discountAmount?: number;
  gstRate: number;
  gstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  /** GST tax invoice vs Bill of Supply. */
  taxMode?: 'GST' | 'NON_GST';
  cgstRate?: number | null;
  sgstRate?: number | null;
  tdsRate: number;
  tdsAmount: number;
  total: number;
  paidAmount: number;
  customerId?: string | null;
  notes?: string | null;
  lineItems?: InvoiceLineItem[];
}

export interface BillLineItem {
  resourceId?: string;
  description: string;
  hsnSacCode?: string | null;
  gstRate?: number;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
}

export interface BillLineInput {
  resourceId?: string;
  description: string;
  quantity?: number;
  unit?: string;
  rate?: number;
  amount: number;
  gstRate?: number;
  hsnSacCode?: string;
}

export interface Bill {
  id: string;
  projectId: string;
  billNumber: string;
  vendorName: string;
  vendorGstin?: string | null;
  billDate: string;
  dueDate?: string | null;
  status: 'DRAFT' | 'PENDING' | 'APPROVED' | 'PAID' | 'REJECTED';
  subtotal: number;
  gstAmount: number;
  tdsRate: number;
  tdsAmount: number;
  total: number;
  paidAmount: number;
  paidAt?: string | null;
  retentionAmount: number;
  advanceRecoveryAmount: number;
  workOrderId?: string | null;
  measurementId?: string | null;
  isRetentionRelease: boolean;
  category: 'MATERIAL' | 'LABOUR' | 'EQUIPMENT' | 'SUBCONTRACTOR' | 'OTHER';
  attachmentUrl?: string | null;
  approvedBy?: string | null;
  /** Snapshot lines from GRN/AI capture (when present). */
  lines?: BillLineItem[];
  /** Manual / snapshot notes (when present). */
  notes?: string | null;
}

export interface InvoiceInput {
  invoiceNumber?: string;
  clientName: string;
  clientGstin?: string;
  clientState?: string;
  clientAddress?: string;
  clientPhone?: string;
  invoiceDate: string;
  dueDate: string;
  projectId: string;
  gstRate?: number;
  taxMode?: 'GST' | 'NON_GST';
  cgstRate?: number | null;
  sgstRate?: number | null;
  customerId?: string;
  discountPct?: number;
  tdsEnabled?: boolean;
  notes?: string;
  invoiceType?: InvoiceType;
  raSequence?: number;
  milestoneLabel?: string;
  retentionPct?: number;
  lineItems: Array<{
    boqItemId?: string;
    resourceId?: string;
    description: string;
    quantity: number;
    unit: string;
    rate: number;
    gstRate?: number;
    hsnSacCode?: string;
    previousQty?: number;
    currentQty?: number;
    cumulativeQty?: number;
  }>;
}

export interface BillInput {
  billNumber?: string;
  vendorName: string;
  vendorId?: string;
  vendorGstin?: string;
  billDate: string;
  dueDate?: string;
  projectId: string;
  subtotal: number;
  gstAmount?: number;
  tdsRate?: number;
  tdsAmount?: number;
  category: Bill['category'];
  // PROC-B3/B5: Link to PO and optional vendor invoice attachment
  purchaseOrderId?: string;
  attachmentUrl?: string;
  // R10-B4: PO number hint from AI extract (service resolves to purchaseOrderId FK).
  poNumberHint?: string;
  notes?: string;
  lines?: BillLineInput[];
}

// ---------------------------------------------------------------------------
// Invoice hooks
// ---------------------------------------------------------------------------
export function useInvoices(projectId: string) {
  return useQuery({
    queryKey: ['invoices', 'list', projectId] as const,
    queryFn: () => apiFetch<Invoice[]>(`/projects/${projectId}/invoices`),
    enabled: !!projectId,
  });
}

export function useInvoicesInfinite(
  projectId: string,
  opts?: { status?: string; search?: string; enabled?: boolean },
) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status;
  return useInfiniteQuery<
    InvoiceListResult,
    Error,
    InfiniteData<InvoiceListResult>,
    readonly ['invoices', 'list', string, 'infinite', string, string],
    number
  >({
    queryKey: ['invoices', 'list', projectId, 'infinite', search, status ?? ''] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const qs = new URLSearchParams({ page: String(page), limit: String(INVOICES_PAGE_SIZE) });
      if (search) qs.set('search', search);
      if (status) qs.set('status', status);
      const { data, meta } = await apiFetchList<Invoice>(`/projects/${projectId}/invoices?${qs}`, {
        signal,
      });
      return { data, meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last) => {
      const { page, totalPages } = last.meta;
      return page < totalPages ? page + 1 : undefined;
    },
    enabled: !!projectId && opts?.enabled !== false,
  });
}

export function useInvoice(id: string) {
  return useQuery({
    queryKey: ['invoices', 'detail', id] as const,
    queryFn: () => apiFetch<Invoice>(`/invoices/${id}`),
    enabled: !!id,
  });
}

export function useCreateInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: InvoiceInput) =>
      apiFetch<Invoice>(`/projects/${input.projectId}/invoices`, {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['invoices', 'list', data.projectId] });
    },
  });
}

export function useUpdateInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<InvoiceInput> }) =>
      apiFetch<Invoice>(`/invoices/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['invoices', 'detail', data.id] });
      qc.invalidateQueries({ queryKey: ['invoices', 'list', data.projectId] });
    },
  });
}

export function useSendInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<Invoice>(`/invoices/${id}/send`, { method: 'POST' }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['invoices', 'detail', data.id] });
      qc.invalidateQueries({ queryKey: ['invoices', 'list', data.projectId] });
      invalidateProjectBoq(qc, data.projectId);
      invalidateProjectCore(qc, data.projectId);
    },
  });
}

export function useRecordPayment() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({
      id,
      amount,
      method,
    }: {
      id: string;
      amount: number;
      method?: 'CASH' | 'BANK' | 'UPI' | 'CARD' | 'OTHER';
    }) =>
      apiFetch<Invoice>(`/invoices/${id}/record-payment`, {
        method: 'POST',
        body: JSON.stringify({
          amount,
          paymentDate: todayDateOnly(),
          ...(method ? { method } : {}),
        }),
      }),
    onSuccess: (data, variables) => {
      qc.invalidateQueries({ queryKey: ['invoices', 'detail', data.id] });
      qc.invalidateQueries({ queryKey: ['invoices', 'list', data.projectId] });
      appendSaleCollectionToCashBookDay(qc, {
        amount: variables.amount,
        method: variables.method ?? 'BANK',
        invoiceId: data.id,
        invoiceNumber: data.invoiceNumber,
      });
      void refreshInventoryCashBook(qc);
      invalidateProjectBoq(qc, data.projectId);
      invalidateProjectCore(qc, data.projectId);
      invalidateAnalyticsDashboard(qc);
    },
  });
}

// ---------------------------------------------------------------------------
// Bill hooks
// ---------------------------------------------------------------------------
export function useBills(projectId: string) {
  return useQuery({
    queryKey: ['bills', 'list', projectId] as const,
    queryFn: () => apiFetch<Bill[]>(`/projects/${projectId}/bills`),
    enabled: !!projectId,
  });
}

export function useBillsInfinite(
  projectId: string,
  opts?: { status?: string; search?: string; enabled?: boolean },
) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status;
  return useInfiniteQuery<
    BillListResult,
    Error,
    InfiniteData<BillListResult>,
    readonly ['bills', 'list', string, 'infinite', string, string],
    number
  >({
    queryKey: ['bills', 'list', projectId, 'infinite', search, status ?? ''] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const qs = new URLSearchParams({ page: String(page), limit: String(BILLS_PAGE_SIZE) });
      if (search) qs.set('search', search);
      if (status) qs.set('status', status);
      const { data, meta } = await apiFetchList<Bill>(`/projects/${projectId}/bills?${qs}`, { signal });
      return { data, meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last) => {
      const { page, totalPages } = last.meta;
      return page < totalPages ? page + 1 : undefined;
    },
    enabled: !!projectId && opts?.enabled !== false,
  });
}

export function useBill(id: string) {
  return useQuery({
    queryKey: ['bills', 'detail', id] as const,
    queryFn: () => apiFetch<Bill>(`/bills/${id}`),
    enabled: !!id,
  });
}

export function useBillSummary(projectId: string) {
  return useQuery({
    queryKey: ['bills', 'summary', projectId] as const,
    queryFn: () => apiFetch<Record<string, number>>(`/projects/${projectId}/bills/summary`),
    enabled: !!projectId,
  });
}

export function useCreateBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BillInput) =>
      apiFetch<Bill>(`/projects/${input.projectId}/bills`, { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['bills', 'list', data.projectId] });
      qc.invalidateQueries({ queryKey: ['bills', 'summary', data.projectId] });
    },
  });
}

export function useApproveBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<Bill>(`/bills/${id}/approve`, { method: 'POST' }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['bills', 'detail', data.id] });
      qc.invalidateQueries({ queryKey: ['bills', 'list', data.projectId] });
      qc.invalidateQueries({ queryKey: ['bills', 'summary', data.projectId] });
      invalidateBillPaymentImpact(qc, data.projectId);
    },
  });
}

export function useRejectBill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<Bill>(`/bills/${id}/reject`, { method: 'POST' }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['bills', 'detail', data.id] });
      invalidateBillPaymentImpact(qc, data.projectId);
    },
  });
}

export function useRecordBillPayment() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: ({
      id,
      amount,
      method,
    }: {
      id: string;
      amount: number;
      method?: 'CASH' | 'BANK' | 'UPI' | 'CARD' | 'OTHER';
    }) =>
      apiFetch<Bill>(`/bills/${id}/record-payment`, {
        method: 'POST',
        body: JSON.stringify({
          amount,
          paymentDate: todayDateOnly(),
          ...(method ? { method } : {}),
        }),
      }),
    onSuccess: (data, variables) => {
      qc.invalidateQueries({ queryKey: ['bills', 'detail', data.id] });
      appendVendorPaymentToCashBookDay(qc, {
        amount: variables.amount,
        method: variables.method ?? 'BANK',
        billId: data.id,
        billNumber: data.billNumber,
        vendorName: data.vendorName,
        category: data.category === 'MATERIAL' ? 'RAW_MATERIAL' : 'MISC',
      });
      void refreshInventoryCashBook(qc);
      invalidateBillPaymentImpact(qc, data.projectId);
    },
  });
}

export function usePayBill() {
  const qc = useQueryClient();
  return useMutation({
    networkMode: 'always',
    mutationFn: (id: string) => apiFetch<Bill>(`/bills/${id}/pay`, { method: 'POST' }),
    onSuccess: (data, billId) => {
      const before = qc.getQueryData<Bill>(['bills', 'detail', billId]);
      const amount = before
        ? Math.max(0, Math.round((data.paidAmount - before.paidAmount) * 100) / 100)
        : data.paidAmount;
      qc.invalidateQueries({ queryKey: ['bills', 'detail', data.id] });
      appendVendorPaymentToCashBookDay(qc, {
        amount,
        method: 'BANK',
        billId: data.id,
        billNumber: data.billNumber,
        vendorName: data.vendorName,
        category: data.category === 'MATERIAL' ? 'RAW_MATERIAL' : 'MISC',
      });
      void refreshInventoryCashBook(qc);
      invalidateBillPaymentImpact(qc, data.projectId);
    },
  });
}

// ---------------------------------------------------------------------------
// Financial report hooks
// ---------------------------------------------------------------------------
export function useProfitLoss(projectId: string) {
  return useQuery({
    queryKey: ['financials', 'pl', projectId] as const,
    queryFn: () => apiFetch<unknown>(`/projects/${projectId}/financials/pl`),
    enabled: !!projectId,
  });
}

export function useCashFlow(projectId: string) {
  return useQuery({
    queryKey: ['financials', 'cashflow', projectId] as const,
    queryFn: () =>
      apiFetch<{ months: Array<{ month: string; inflow: number; outflow: number; net: number }> }>(
        `/projects/${projectId}/financials/cashflow`,
      ),
    enabled: !!projectId,
  });
}

export interface EstimateVsActualRow {
  section: string;
  type: string;
  estimated: number;
  actual: number;
  variance: number;
  variancePct: number;
}

export interface EstimateVsActual {
  completionPct: number;
  sections: EstimateVsActualRow[];
  totalEstimated: number;
  totalActual: number;
  totalVariance: number;
  flagged: string[];
}

export function useEstimateVsActual(projectId: string) {
  return useQuery({
    queryKey: ['financials', 'estimate-vs-actual', projectId] as const,
    queryFn: () => apiFetch<EstimateVsActual>(`/projects/${projectId}/financials/estimate-vs-actual`),
    enabled: !!projectId,
  });
}

export interface CompanyDashboard {
  totalProjects: number;
  activeProjects: number;
  totalInvoiced: number;
  totalCollected: number;
  totalBilled: number;
  totalPaid: number;
  outstandingReceivable: number;
  outstandingPayable: number;
  projectSummaries: Array<{
    id: string;
    name: string;
    status: string;
    budget: number;
    billed: number;
    collected: number;
    variance: number;
  }>;
}

export function useCompanyDashboard() {
  return useQuery({
    queryKey: ['financials', 'company-dashboard'] as const,
    queryFn: () => apiFetch<CompanyDashboard>('/company/financials/dashboard'),
  });
}

export function useGstReport(from?: string, to?: string) {
  return useQuery({
    queryKey: ['financials', 'gst-report', from, to] as const,
    queryFn: () =>
      apiFetch<{
        rows: Array<{
          invoiceNumber: string;
          invoiceDate: string;
          clientGstin: string;
          clientName: string;
          taxableValue: number;
          cgst: number;
          sgst: number;
          igst: number;
          totalTax: number;
          invoiceValue: number;
        }>;
        totalTaxableValue: number;
        totalCgst: number;
        totalSgst: number;
        totalIgst: number;
        totalTax: number;
        totalInvoiceValue: number;
      // FIX (MOB-H9): Pass from/to as query params so the date range applies.
      }>(`/company/financials/gst-report${from || to ? `?from=${from ?? ''}&to=${to ?? ''}` : ''}`),
  });
}

export function useTdsReport(from?: string, to?: string) {
  return useQuery({
    queryKey: ['financials', 'tds-report', from, to] as const,
    queryFn: () =>
      apiFetch<{
        rows: Array<{
          billNumber: string;
          billDate: string;
          vendorName: string;
          vendorGstin: string;
          amountPaid: number;
          tdsRate: number;
          tdsAmount: number;
          category: string;
        }>;
        totalAmountPaid: number;
        totalTdsDeducted: number;
      // FIX (MOB-H9): Pass from/to as query params so the date range applies.
      }>(`/company/financials/tds-report${from || to ? `?from=${from ?? ''}&to=${to ?? ''}` : ''}`),
  });
}

// ---------------------------------------------------------------------------
// Bill extract hooks (PROC-B5/B9/B10)
// ---------------------------------------------------------------------------

export interface BillExtractDraft {
  vendorName: string;
  vendorGstin?: string;
  billNumber?: string;
  billDate?: string;
  dueDate?: string;
  subtotal: number;
  gstAmount: number;
  tdsAmount: number;
  category: string;
  poNumberHint?: string;
  confidence: number;
  notes?: string;
  filename?: string;
}

export function useExtractBill(projectId: string) {
  return useMutation({
    mutationFn: (input: { fileContent: string; filename: string; contentType: string }) =>
      apiFetch<{ draft: BillExtractDraft | null; notes: string }>(
        `/projects/${projectId}/bills/extract`,
        { method: 'POST', body: JSON.stringify(input) },
      ),
  });
}

export function useExtractBillBatch(projectId: string) {
  return useMutation({
    mutationFn: (files: Array<{ fileContent: string; filename: string; contentType: string }>) =>
      apiFetch<{ drafts: BillExtractDraft[]; notes: string }>(
        `/projects/${projectId}/bills/extract-batch`,
        { method: 'POST', body: JSON.stringify({ files }) },
      ),
  });
}

export function useBulkCreateBills(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (bills: BillInput[]) =>
      apiFetch<{ created: number; bills: Bill[] }>(
        `/projects/${projectId}/bills/bulk-create`,
        { method: 'POST', body: JSON.stringify({ bills }) },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['bills', 'list', projectId] });
      qc.invalidateQueries({ queryKey: ['bills', 'summary', projectId] });
    },
  });
}
