/**
 * BuildFlow - Inventory analytics React Query hooks
 * (INVENTORY_HORIZONTAL_PLATFORM Phase 6).
 *
 * 6.1 Executive dashboard (Stock home cards).
 * 6.2 Stock health (dead/slow) + warehouse value reports.
 * 6.3 Margin report + purchase price history.
 *
 * All routes are inventory-gated server-side (construction → 403).
 */
import { useQuery } from '@tanstack/react-query';
import * as Sharing from 'expo-sharing';
import { apiDownload, apiFetch } from '@/lib/api-client';
import { inventoryLiveQueryOptions, INVENTORY_STOCK_POLL_MS } from '@/lib/inventory-live';

export const inventoryAnalyticsKeys = {
  dashboard: ['inventory', 'analytics', 'dashboard'] as const,
  stockHealth: (days: number, locationId?: string) =>
    ['inventory', 'analytics', 'stock-health', days, locationId ?? 'all'] as const,
  warehouseValue: ['inventory', 'analytics', 'warehouse'] as const,
  margin: ['inventory', 'analytics', 'margin'] as const,
  purchaseHistory: ['inventory', 'analytics', 'purchase-history'] as const,
  profitLoss: (from: string, to: string) =>
    ['inventory', 'analytics', 'profit-loss', from, to] as const,
  incomeExpenseSeries: (from: string, to: string, bucket: string) =>
    ['inventory', 'analytics', 'income-expense-series', from, to, bucket] as const,
};

export interface InventoryDashboard {
  inventoryValue: number;
  salesToday: number;
  purchasesToday: number;
  receivables: number;
  payables: number;
  lowStockCount: number;
  deadStockCount: number;
}

export interface StockHealthRow {
  resourceId: string;
  name: string;
  unit: string;
  onHand: number;
  unitCost: number;
  value: number;
  daysSinceLastOut: number | null;
  classification: 'ACTIVE' | 'SLOW' | 'DEAD';
}

export interface WarehouseValueRow {
  locationId: string;
  name: string;
  value: number;
  itemCount: number;
}

export interface MarginRow {
  resourceId: string;
  name: string;
  unit: string;
  qtySold: number;
  revenue: number;
  cogs: number;
  margin: number;
  marginPct: number;
  /** INVENTORY_HORIZONTAL_PLATFORM (Phase 8.4): 'BILLED' when resource-linked
   *  invoice lines exist (billed net), else 'CATALOG' (qty sold × catalog rate). */
  revenueSource?: 'BILLED' | 'CATALOG';
}

export interface PurchaseHistoryRow {
  resourceId: string;
  name: string;
  unit: string;
  lastBuyRate: number;
  lastBuyDate: string | null;
  currentWac: number;
  wacVsLastBuy: number;
}

export function useInventoryDashboard() {
  return useQuery<InventoryDashboard>({
    queryKey: inventoryAnalyticsKeys.dashboard,
    queryFn: () => apiFetch<InventoryDashboard>('/inventory/analytics/dashboard'),
    ...inventoryLiveQueryOptions(INVENTORY_STOCK_POLL_MS),
  });
}

export function useStockHealthReport(days: number, locationId?: string) {
  return useQuery<StockHealthRow[]>({
    queryKey: inventoryAnalyticsKeys.stockHealth(days, locationId),
    queryFn: () => {
      const params = new URLSearchParams({ days: String(days) });
      if (locationId) params.set('locationId', locationId);
      return apiFetch<StockHealthRow[]>(`/inventory/analytics/reports/stock-health?${params.toString()}`);
    },
  });
}

export function useWarehouseValueReport() {
  return useQuery<WarehouseValueRow[]>({
    queryKey: inventoryAnalyticsKeys.warehouseValue,
    queryFn: () => apiFetch<WarehouseValueRow[]>('/inventory/analytics/reports/warehouse'),
  });
}

export function useMarginReport() {
  return useQuery<MarginRow[]>({
    queryKey: inventoryAnalyticsKeys.margin,
    queryFn: () => apiFetch<MarginRow[]>('/inventory/analytics/reports/margin'),
  });
}

export function usePurchaseHistoryReport() {
  return useQuery<PurchaseHistoryRow[]>({
    queryKey: inventoryAnalyticsKeys.purchaseHistory,
    queryFn: () => apiFetch<PurchaseHistoryRow[]>('/inventory/analytics/reports/purchase-history'),
  });
}

export interface ProfitLossReport {
  from: string;
  to: string;
  sales: number;
  cogs: number;
  grossMargin: number;
  expenses: number;
  expensesByCategory: Record<string, number>;
  estimatedProfit: number;
  invoiceCount: number;
}

export type IncomeExpenseBucket = 'day' | 'week' | 'month';

export interface IncomeExpenseSeriesPoint {
  key: string;
  label: string;
  income: number;
  expenses: number;
}

export interface IncomeExpenseSeriesReport {
  from: string;
  to: string;
  bucket: IncomeExpenseBucket;
  points: IncomeExpenseSeriesPoint[];
}

export function useProfitLossReport(from: string, to: string, enabled = true) {
  return useQuery<ProfitLossReport>({
    queryKey: inventoryAnalyticsKeys.profitLoss(from, to),
    enabled: enabled && !!from && !!to,
    queryFn: () => {
      const params = new URLSearchParams({ from, to });
      return apiFetch<ProfitLossReport>(`/inventory/analytics/reports/profit-loss?${params}`);
    },
  });
}

export function useIncomeExpenseSeries(
  from: string,
  to: string,
  bucket: IncomeExpenseBucket,
  enabled = true,
) {
  return useQuery<IncomeExpenseSeriesReport>({
    queryKey: inventoryAnalyticsKeys.incomeExpenseSeries(from, to, bucket),
    enabled: enabled && !!from && !!to,
    queryFn: () => {
      const params = new URLSearchParams({ from, to, bucket });
      return apiFetch<IncomeExpenseSeriesReport>(
        `/inventory/analytics/reports/income-expense-series?${params}`,
      );
    },
  });
}

/** Download Excel for a named analytics report. */
export async function downloadInventoryExcel(
  report: 'pnl' | 'margin' | 'stock-health' | 'expenses',
  opts?: { from?: string; to?: string },
): Promise<void> {
  const params = new URLSearchParams({ report });
  if (opts?.from) params.set('from', opts.from);
  if (opts?.to) params.set('to', opts.to);
  const filename = `${report}-export.xlsx`;
  const mime =
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' as const;
  const uri = await apiDownload(
    `/inventory/analytics/export/excel?${params.toString()}`,
    filename,
    mime,
  );
  if (uri && (await Sharing.isAvailableAsync())) {
    try {
      await Sharing.shareAsync(uri, {
        mimeType: mime,
        UTI: 'org.openxmlformats.spreadsheetml.sheet',
      });
    } catch (shareErr) {
      const msg = shareErr instanceof Error ? shareErr.message : '';
      if (!/cancel|dismiss/i.test(msg)) throw shareErr;
    }
  }
}
