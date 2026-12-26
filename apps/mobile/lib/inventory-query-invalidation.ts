/** React Query invalidation for inventory procurement / stock mutations. */
import type { QueryClient } from '@tanstack/react-query';
import { partyKeys } from '@/services/party.queries';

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