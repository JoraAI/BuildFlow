/**
 * BuildFlow - Party master hooks (INVENTORY_HORIZONTAL_PLATFORM Phase 1.1).
 * Customers (AR) + Vendors (AP) - company-scoped, INVENTORY plan only.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Platform } from 'react-native';
import * as Sharing from 'expo-sharing';
import { apiFetch, apiDownload, type DownloadMimeType } from '@/lib/api-client';
import { toast } from '@/components/ui';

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

const ledgerXlsxMime: DownloadMimeType =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Download detailed party ledger Excel (statement + documents + per-payment rows). */
export async function downloadPartyLedgerExcel(
  kind: 'customer' | 'vendor',
  partyId: string,
  partyName: string,
): Promise<void> {
  const slug = partyName.replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 40);
  const path =
    kind === 'customer'
      ? `/inventory/parties/customers/${partyId}/ledger/export`
      : `/inventory/parties/vendors/${partyId}/ledger/export`;
  const filename = `${kind}-ledger-${slug}.xlsx`;
  try {
    const uri = await apiDownload(path, filename, ledgerXlsxMime);
    if (uri && (await Sharing.isAvailableAsync())) {
      try {
        await Sharing.shareAsync(uri, {
          mimeType: ledgerXlsxMime,
          UTI: 'org.openxmlformats.spreadsheetml.sheet',
        });
      } catch (shareErr) {
        const msg = shareErr instanceof Error ? shareErr.message : '';
        if (!/cancel|dismiss/i.test(msg)) throw shareErr;
      }
    }
    toast.success(Platform.OS === 'web' ? 'Excel download started' : 'Ledger Excel saved');
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Could not download ledger');
    throw e;
  }
}

function useList<T>(key: readonly unknown[], path: string, enabled = true) {
  return useQuery<T[]>({
    queryKey: key as readonly string[],
    queryFn: () => apiFetch<T[]>(path),
    enabled,
  });
}

/* ── Customers ─────────────────────────────────────────────────────── */

export function useCustomers() {
  return useList<PartyRow>(partyKeys.customers, '/inventory/parties/customers');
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
      void qc.invalidateQueries({ queryKey: ['b2b', 'buyers'] });
    },
  });
}

/* ── Vendors ───────────────────────────────────────────────────────── */

export function useVendors() {
  return useList<PartyRow>(partyKeys.vendors, '/inventory/parties/vendors');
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
