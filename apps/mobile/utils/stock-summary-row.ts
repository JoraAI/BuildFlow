import type { Resource } from '@/services/estimate.queries';
import type { StockBalanceLiteRow, StockSummaryRow } from '@/services/expansion.queries';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Merge item master fields with optional on-hand / expiry from balances lite. */
export function stockSummaryRowFromResource(
  r: Resource,
  lite?: Pick<StockBalanceLiteRow, 'balance' | 'reorderPoint' | 'nextExpiryAt'> | null,
): StockSummaryRow {
  const balance = lite ? Number(lite.balance) || 0 : 0;
  const reorderPoint =
    lite?.reorderPoint != null
      ? Number(lite.reorderPoint)
      : r.reorderPoint == null
        ? 0
        : Number(r.reorderPoint);
  const avgCost = Number(r.avgCost) || 0;
  return {
    resourceId: r.id,
    name: r.name,
    unit: r.unit,
    catalogRate: Number(r.rate) || 0,
    mrp: r.mrp == null ? null : Number(r.mrp),
    costPrice: r.costPrice == null ? null : Number(r.costPrice),
    sku: r.sku ?? null,
    itemCode: r.itemCode ?? null,
    barcode: r.barcode ?? null,
    reorderPoint,
    received: 0,
    issued: 0,
    balance,
    unitCost: avgCost,
    inventoryValue: round2(avgCost * balance),
    gstRate: Number(r.gstRate) || 0,
    trackingMode: r.trackingMode ?? 'NONE',
    nextExpiryAt: lite?.nextExpiryAt ?? null,
    activeBatchCount: undefined,
  };
}