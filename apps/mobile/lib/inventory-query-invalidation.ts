/** React Query invalidation for inventory procurement / stock mutations. */
import type { QueryClient } from '@tanstack/react-query';
import { partyKeys } from '@/services/party.queries';
import type { Invoice, InvoicePaymentPatch } from '@/services/accounting.queries';

export function invalidateProcurementLists(qc: QueryClient, projectId: string) {
  void qc.invalidateQueries({ queryKey: ['procurement', 'requisitions', projectId] });
}

export function invalidateProcurementStock(qc: QueryClient, projectId: string) {
  void qc.invalidateQueries({ queryKey: ['procurement', 'stock', projectId] });
  void qc.invalidateQueries({ queryKey: ['procurement', 'stock', 'balances', projectId] });
  void qc.invalidateQueries({ queryKey: ['procurement', 'stock', 'summary', projectId] });
  void qc.invalidateQueries({ queryKey: ['procurement', 'stock', 'movements', projectId] });
}

export function invalidateProjectAccounting(qc: QueryClient, projectId: string) {
  void qc.invalidateQueries({ queryKey: ['invoices', 'list', projectId] });
  void qc.invalidateQueries({ queryKey: ['bills', 'list', projectId] });
  void qc.invalidateQueries({ queryKey: ['bills', 'summary', projectId] });
}

export function invalidateBillPaymentImpact(qc: QueryClient, projectId: string) {
  invalidateProjectAccounting(qc, projectId);
  void qc.invalidateQueries({ queryKey: ['inventory', 'analytics', 'dashboard'] });
  void qc.invalidateQueries({ queryKey: partyKeys.vendors });
  void qc.invalidateQueries({ queryKey: partyKeys.customers });
}

export function invalidateInventoryDashboard(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ['inventory', 'analytics', 'dashboard'] });
}

/** Apply payment response to detail + list caches so the invoice screen does not refetch immediately. */
export function patchInvoicePaymentCache(qc: QueryClient, patch: InvoicePaymentPatch) {
  qc.setQueryData<Invoice>(['invoices', 'detail', patch.id], (old) =>
    old
      ? {
          ...old,
          paidAmount: patch.paidAmount,
          status: patch.status,
          customerId: patch.customerId ?? old.customerId,
        }
      : old,
  );
  qc.setQueryData<Invoice[]>(['invoices', 'list', patch.projectId], (rows) => {
    if (!rows?.length) return rows;
    return rows.map((row) =>
      row.id === patch.id
        ? { ...row, paidAmount: patch.paidAmount, status: patch.status }
        : row,
    );
  });
}

/** Lighter side effects after invoice payment (avoids refetching entire party directories). */
export function invalidateInvoicePaymentSideEffects(
  qc: QueryClient,
  projectId: string,
  opts?: { customerId?: string | null },
) {
  void qc.invalidateQueries({ queryKey: ['b2b', 'cash-book'] });
  void qc.invalidateQueries({ queryKey: ['ice-cream', 'cash-book'] });
  void qc.invalidateQueries({
    queryKey: ['inventory', 'analytics', 'dashboard'],
    refetchType: 'none',
  });
  const customerId = opts?.customerId;
  if (customerId) {
    void qc.invalidateQueries({ queryKey: [...partyKeys.customers, customerId, 'ledger'] });
  }
  void qc.invalidateQueries({ queryKey: partyKeys.customers, refetchType: 'none' });
  void qc.invalidateQueries({ queryKey: partyKeys.vendors, refetchType: 'none' });
  void qc.invalidateQueries({ queryKey: ['invoices', 'list', projectId], refetchType: 'none' });
}