/**
 * Keep the inventory cash book UI in sync after invoice/bill payments.
 */
import type { QueryClient } from '@tanstack/react-query';
import { todayDateOnly } from '@buildflow/shared';
import type { CashBookDay, CashBookEntry } from '@/services/ice-cream.queries';

const cashBookKeyRoot = ['ice-cream', 'cash-book'] as const;

export function cashBookDayQueryKey(date: string) {
  return [...cashBookKeyRoot, date] as const;
}

export async function refreshInventoryCashBook(qc: QueryClient, date = todayDateOnly()) {
  await qc.invalidateQueries({ queryKey: cashBookKeyRoot });
  await qc.refetchQueries({ queryKey: cashBookDayQueryKey(date), type: 'active' });
}

function mapPaymentMode(method: string): string {
  if (method === 'UPI') return 'UPI';
  if (method === 'BANK') return 'BANK';
  if (method === 'OTHER') return 'OTHER';
  return 'CASH';
}

/** Immediate OUT row after vendor bill payment (skipped for CARD — no auto-post). */
export function appendVendorPaymentToCashBookDay(
  qc: QueryClient,
  opts: {
    date?: string;
    amount: number;
    method: string;
    billId: string;
    billNumber: string;
    vendorName: string;
    category?: string | null;
  },
) {
  if (opts.method === 'CARD') return;
  const date = opts.date ?? todayDateOnly();
  const description = `Payment for bill ${opts.billNumber} · ${opts.vendorName}`;
  const entry: CashBookEntry = {
    id: `local-vendor-pay-${opts.billId}-${Date.now()}`,
    entryDate: date,
    direction: 'OUT',
    entryType: 'VENDOR_PAYMENT',
    paymentMode: mapPaymentMode(opts.method),
    amount: opts.amount,
    description,
    reference: opts.billNumber,
    category: opts.category ?? null,
    categoryName: null,
    billId: opts.billId,
    invoiceId: null,
    customerId: null,
    vendorId: null,
    recordedByName: null,
    createdAt: new Date().toISOString(),
  };

  qc.setQueryData<CashBookDay>(cashBookDayQueryKey(date), (old: CashBookDay | undefined) => {
    if (!old) return old;
    const outTotal = Math.round((old.outTotal + opts.amount) * 100) / 100;
    const closing = Math.round((old.opening + old.inTotal - outTotal) * 100) / 100;
    return {
      ...old,
      outTotal,
      closing,
      entries: [...old.entries, entry],
    };
  });
}

/** Immediate IN row after invoice collection (skipped for CARD). */
export function appendSaleCollectionToCashBookDay(
  qc: QueryClient,
  opts: {
    date?: string;
    amount: number;
    method: string;
    invoiceId: string;
    invoiceNumber: string;
    description?: string;
  },
) {
  if (opts.method === 'CARD') return;
  const date = opts.date ?? todayDateOnly();
  const entry: CashBookEntry = {
    id: `local-sale-collect-${opts.invoiceId}-${Date.now()}`,
    entryDate: date,
    direction: 'IN',
    entryType: 'SALE_COLLECTION',
    paymentMode: mapPaymentMode(opts.method),
    amount: opts.amount,
    description: opts.description ?? `Collection for invoice ${opts.invoiceNumber}`,
    reference: opts.invoiceNumber,
    category: null,
    categoryName: null,
    invoiceId: opts.invoiceId,
    billId: null,
    customerId: null,
    vendorId: null,
    recordedByName: null,
    createdAt: new Date().toISOString(),
  };

  qc.setQueryData<CashBookDay>(cashBookDayQueryKey(date), (old: CashBookDay | undefined) => {
    if (!old) return old;
    const inTotal = Math.round((old.inTotal + opts.amount) * 100) / 100;
    const closing = Math.round((old.opening + inTotal - old.outTotal) * 100) / 100;
    return {
      ...old,
      inTotal,
      closing,
      entries: [...old.entries, entry],
    };
  });
}