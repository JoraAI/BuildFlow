/**
 * BuildFlow - Inventory GTM React Query hooks (INVENTORY_HORIZONTAL_PLATFORM Phase 9).
 *
 * 9.1 Customer price lists · 9.2 Quote → SO · 9.4 payment reminders · 9.3 PDFs.
 * All routes are inventory-gated server-side (construction → 403).
 */
import {
  useQuery,
  useMutation,
  useQueryClient,
  useInfiniteQuery,
  type InfiniteData,
} from '@tanstack/react-query';
import { INVENTORY_LIST_PAGE_SIZE } from '@buildflow/shared';
import { apiFetch, apiFetchList } from '@/lib/api-client';

export const QUOTES_PAGE_SIZE = INVENTORY_LIST_PAGE_SIZE;

const quoteKeys = {
  all: ['inventory', 'quotes'] as const,
  pipeline: ['inventory', 'quotes', 'pipeline'] as const,
  infinite: (opts: { search?: string; status?: string }) =>
    [...quoteKeys.all, 'infinite', opts.search ?? '', opts.status ?? 'ALL'] as const,
};

export interface QuotePipelineSummary {
  totalCount: number;
  totalValue: number;
  acceptedValue: number;
  pendingValue: number;
}

export function useQuotePipelineSummary() {
  return useQuery<QuotePipelineSummary>({
    queryKey: quoteKeys.pipeline,
    queryFn: () => apiFetch<QuotePipelineSummary>('/inventory/quotes/pipeline-summary'),
  });
}

export type QuotesListResult = { data: Quote[]; meta: { page: number; limit: number; total: number; totalPages: number } };

export interface PriceRow {
  id: string;
  customerId: string | null;
  customerName: string | null;
  resourceId: string;
  resourceName: string;
  unit: string;
  rate: number;
  scope: 'CUSTOMER' | 'DEFAULT';
}

export interface QuoteLine {
  id: string;
  resourceId: string;
  itemName: string;
  unit: string;
  quantity: number;
  rate: number;
  amount: number;
  gstRate: number;
}

export interface Quote {
  id: string;
  quoteNumber: string;
  customerId: string | null;
  customerName: string;
  status: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED';
  quoteDate: string;
  validUntil: string | null;
  subtotal: number;
  gstAmount: number;
  total: number;
  notes: string | null;
  salesOrderId: string | null;
  /** Present on paginated list rows; full lines load via `useQuoteDetail`. */
  lineCount?: number;
  lines: QuoteLine[];
}

export function quoteLineCount(q: Pick<Quote, 'lines' | 'lineCount'>): number {
  return q.lineCount ?? q.lines.length;
}

export function usePriceList() {
  return useQuery<PriceRow[]>({
    queryKey: ['inventory', 'price-list'],
    queryFn: () => apiFetch<PriceRow[]>('/inventory/price-list'),
  });
}

export function useUpsertPrice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { customerId?: string | null; resourceId: string; rate: number }) =>
      apiFetch<PriceRow>('/inventory/price-list', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['inventory', 'price-list'] }),
  });
}

export function useDeletePrice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ deleted: number }>(`/inventory/price-list/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['inventory', 'price-list'] }),
  });
}

/**
 * True price-list / role-MRP overrides for a customer (base-unit ₹).
 * ROLE_SKU and CATALOG are omitted so resolveSellRate can apply unit scaling
 * and distributor/customer role rates on the client.
 */
const PRICE_LIST_OVERRIDE_SOURCES = new Set(['CUSTOMER_PRICE', 'DEFAULT_PRICE', 'ROLE_MRP']);

export function useEffectiveRates(customerId?: string) {
  return useQuery<Record<string, number>>({
    queryKey: ['inventory', 'effective-rates', customerId ?? 'default'],
    queryFn: async () => {
      const q = customerId ? `?customerId=${encodeURIComponent(customerId)}` : '';
      const rows = await apiFetch<Array<{ resourceId: string; rate: number; source: string }>>(
        `/inventory/effective-rates${q}`,
      );
      const map: Record<string, number> = {};
      for (const r of rows) {
        if (PRICE_LIST_OVERRIDE_SOURCES.has(r.source) && r.rate > 0) {
          map[r.resourceId] = r.rate;
        }
      }
      return map;
    },
  });
}

export function useQuotes() {
  return useQuery<Quote[]>({
    queryKey: quoteKeys.all,
    queryFn: () => apiFetch<Quote[]>('/inventory/quotes'),
  });
}

export function useQuoteDetail(id: string | undefined, enabled = true) {
  return useQuery<Quote>({
    queryKey: [...quoteKeys.all, 'detail', id] as const,
    queryFn: () => apiFetch<Quote>(`/inventory/quotes/${id}`),
    enabled: Boolean(id) && enabled,
  });
}

export function useQuotesInfinite(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useInfiniteQuery<
    QuotesListResult,
    Error,
    InfiniteData<QuotesListResult>,
    ReturnType<typeof quoteKeys.infinite>,
    number
  >({
    queryKey: quoteKeys.infinite({ search, status }),
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const qs = new URLSearchParams({
        page: String(page),
        limit: String(QUOTES_PAGE_SIZE),
      });
      if (search) qs.set('search', search);
      if (status && status !== 'ALL') qs.set('status', status);
      const { data, meta } = await apiFetchList<Quote>(`/inventory/quotes?${qs}`, { signal });
      return { data, meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last) => {
      const { page, totalPages } = last.meta;
      return page < totalPages ? page + 1 : undefined;
    },
    enabled: opts?.enabled !== false,
  });
}

export function useCreateQuote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      quoteNumber?: string;
      customerId?: string;
      customerName: string;
      quoteDate?: string;
      validUntil?: string;
      notes?: string;
      lines: Array<{ resourceId: string; quantity: number; unit: string; rate: number; gstRate?: number }>;
    }) => apiFetch<Quote>('/inventory/quotes', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: quoteKeys.all });
      void qc.invalidateQueries({ queryKey: quoteKeys.pipeline });
    },
  });
}

function invalidateQuoteLists(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: quoteKeys.all });
  void qc.invalidateQueries({ queryKey: quoteKeys.pipeline });
}

export function useQuoteAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'send' | 'accept' | 'reject' }) =>
      apiFetch<Quote>(`/inventory/quotes/${id}/action`, { method: 'POST', body: JSON.stringify({ action }) }),
    onSuccess: (_d, v) => {
      invalidateQuoteLists(qc);
      void qc.invalidateQueries({ queryKey: [...quoteKeys.all, 'detail', v.id] as const });
    },
  });
}

export function useQuoteToSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ salesOrder: unknown; quote: Quote }>(`/inventory/quotes/${id}/sales-order`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: quoteKeys.all });
      void qc.invalidateQueries({ queryKey: quoteKeys.pipeline });
      // Phase 9.2: keep the Sales Orders tab in sync (transactionKeys.salesOrders).
      void qc.invalidateQueries({ queryKey: ['transactions', 'sales-orders'] });
    },
  });
}

export function useRemindInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ reminded: boolean }>(`/inventory/invoices/${id}/remind`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
}
