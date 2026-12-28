/**
 * BuildFlow - Party master hooks (INVENTORY_HORIZONTAL_PLATFORM Phase 1.1).
 * Customers (AR) + Vendors (AP) - company-scoped, INVENTORY plan only.
 */
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { INVENTORY_LIST_PAGE_SIZE } from '@buildflow/shared';
import { apiFetch, apiFetchList } from '@/lib/api-client';

export interface PartyRow {
  id: string;
  name: string;
  businessName?: string | null;
  gstin?: string | null;
  pan?: string | null;
  billingAddress?: string | null;
  shippingAddress?: string | null;
  phone?: string | null;
  email?: string | null;
  paymentTerms?: string | null;
  creditLimit?: string | number | null;
  buyerRole?: 'DISTRIBUTOR' | 'CUSTOMER' | null;
  tradeDiscountPct?: string | number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PartyInput {
  name: string;
  businessName?: string;
  gstin?: string;
  pan?: string;
  billingAddress?: string;
  shippingAddress?: string;
  phone?: string;
  email?: string;
  paymentTerms?: string;
  creditLimit?: number;
  buyerRole?: 'DISTRIBUTOR' | 'CUSTOMER';
  tradeDiscountPct?: number | null;
}

export const partyKeys = {
  customers: ['parties', 'customers'] as const,
  vendors: ['parties', 'vendors'] as const,
};

export interface LedgerEntry {
  date: string;
  type: 'INVOICE' | 'PAYMENT' | 'CREDIT_NOTE' | 'BILL' | 'DEBIT_NOTE';
  refNumber: string;
  amount: number;
  balance: number;
}

export interface PartyLedger {
  partyId: string;
  partyName: string;
  outstanding: number;
  entries: LedgerEntry[];
}

/** INVENTORY_HORIZONTAL_PLATFORM (Phase 5.3): party AR/AP ledger. */
export function useCustomerLedger(customerId: string) {
  return useQuery<PartyLedger>({
    queryKey: [...partyKeys.customers, customerId, 'ledger'] as const,
    queryFn: () => apiFetch<PartyLedger>(`/inventory/parties/customers/${customerId}/ledger`),
    enabled: !!customerId,
  });
}

export function useVendorLedger(vendorId: string) {
  return useQuery<PartyLedger>({
    queryKey: [...partyKeys.vendors, vendorId, 'ledger'] as const,
    queryFn: () => apiFetch<PartyLedger>(`/inventory/parties/vendors/${vendorId}/ledger`),
    enabled: !!vendorId,
  });
}

function buildPartyQuery(search?: string, status?: string, page?: number): string {
  const params = new URLSearchParams();
  const q = search?.trim();
  if (q) params.set('search', q);
  if (status === 'ACTIVE') params.set('active', 'true');
  if (status === 'INACTIVE') params.set('active', 'false');
  if (page != null) {
    params.set('page', String(page));
    params.set('limit', String(INVENTORY_LIST_PAGE_SIZE));
  } else {
    params.set('page', '1');
    params.set('limit', String(INVENTORY_LIST_PAGE_SIZE));
  }
  return `?${params.toString()}`;
}

type PartyListResult = {
  data: PartyRow[];
  meta: { page: number; limit: number; total: number; totalPages: number };
};

/* ── Customers ─────────────────────────────────────────────────────── */

export function useCustomersInfinite(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useInfiniteQuery<
    PartyListResult,
    Error,
    InfiniteData<PartyListResult>,
    readonly [string, string, string, string, string],
    number
  >({
    queryKey: [...partyKeys.customers, 'infinite', search, status] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const { data, meta } = await apiFetchList<PartyRow>(
        `/inventory/parties/customers${buildPartyQuery(search, status, page)}`,
        { signal },
      );
      return { data, meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last) => (last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined),
    enabled: opts?.enabled !== false,
  });
}

export function useCustomers(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useQuery<PartyRow[]>({
    queryKey: [...partyKeys.customers, search, status] as const,
    queryFn: async () => {
      const { data } = await apiFetchList<PartyRow>(
        `/inventory/parties/customers${buildPartyQuery(search, status, 1)}`,
      );
      return data;
    },
    enabled: opts?.enabled !== false,
  });
}

export function useCreateCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PartyInput) =>
      apiFetch<PartyRow>('/inventory/parties/customers', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: partyKeys.customers }),
  });
}

export function useUpdateCustomer(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<PartyInput>) =>
      apiFetch<PartyRow>(`/inventory/parties/customers/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: partyKeys.customers }),
  });
}

export function useDeleteCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<PartyRow>(`/inventory/parties/customers/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: partyKeys.customers });
      void qc.invalidateQueries({ queryKey: ['ice-cream', 'buyers'] });
    },
  });
}

/* ── Vendors ───────────────────────────────────────────────────────── */

export function useVendorsInfinite(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useInfiniteQuery<
    PartyListResult,
    Error,
    InfiniteData<PartyListResult>,
    readonly [string, string, string, string, string],
    number
  >({
    queryKey: [...partyKeys.vendors, 'infinite', search, status] as const,
    queryFn: async ({ pageParam, signal }) => {
      const page = typeof pageParam === 'number' ? pageParam : 1;
      const { data, meta } = await apiFetchList<PartyRow>(
        `/inventory/parties/vendors${buildPartyQuery(search, status, page)}`,
        { signal },
      );
      return { data, meta };
    },
    initialPageParam: 1,
    getNextPageParam: (last) => (last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined),
    enabled: opts?.enabled !== false,
  });
}

export function useVendors(opts?: { search?: string; status?: string; enabled?: boolean }) {
  const search = opts?.search?.trim() ?? '';
  const status = opts?.status ?? 'ALL';
  return useQuery<PartyRow[]>({
    queryKey: [...partyKeys.vendors, search, status] as const,
    queryFn: async () => {
      const { data } = await apiFetchList<PartyRow>(
        `/inventory/parties/vendors${buildPartyQuery(search, status, 1)}`,
      );
      return data;
    },
    enabled: opts?.enabled !== false,
  });
}

export function useCreateVendor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PartyInput) =>
      apiFetch<PartyRow>('/inventory/parties/vendors', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: partyKeys.vendors }),
  });
}

export function useUpdateVendor(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<PartyInput>) =>
      apiFetch<PartyRow>(`/inventory/parties/vendors/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: partyKeys.vendors }),
  });
}

export function useDeleteVendor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<PartyRow>(`/inventory/parties/vendors/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: partyKeys.vendors }),
  });
}
