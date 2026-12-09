/**
 * Shared stock OUT + SO deliveredQty updates for challan / delivery-run dispatch.
 */
import type { Prisma } from '@prisma/client';
import { ApiError } from '../utils/errors';
import { allocateBatchOut, isBatchTracked } from './stock-batch.service';
import { loadUnitFactors, unitFactorKey, toBaseQty } from './company-unit.service';

export type DispatchStockLine = {
  resourceId: string;
  itemName: string;
  unit: string;
  quantity: number;
  salesOrderLineId?: string | null;
  batchCode?: string | null;
};

type Tx = Prisma.TransactionClient;

export async function applyDispatchStockOut(
  tx: Tx,
  opts: {
    companyId: string;
    locationId: string;
    referenceType: string;
    referenceId: string;
    referenceLabel: string;
    lines: DispatchStockLine[];
  },
): Promise<void> {
  const unitFactors = await loadUnitFactors(
    opts.companyId,
    opts.lines.map((l) => ({ resourceId: l.resourceId, unit: l.unit })),
  );
  const modes = await tx.resource.findMany({
    where: { id: { in: opts.lines.map((l) => l.resourceId) } },
    select: { id: true, trackingMode: true, avgCost: true, name: true, unit: true },
  });
  const byId = new Map(modes.map((r) => [r.id, r]));

  for (const line of opts.lines) {
    const balance = await tx.stockBalance.findUnique({
      where: {
        locationId_resourceId: { locationId: opts.locationId, resourceId: line.resourceId },
      },
    });
    const onHand = balance ? Number(balance.quantity) : 0;
    const lineQty = Number(line.quantity);
    const factor = unitFactors.get(unitFactorKey(line.resourceId, line.unit)) ?? 1;
    const stockQty = toBaseQty(lineQty, factor);
    if (!balance || onHand < stockQty) {
      throw ApiError.unprocessable(
        `${line.itemName}: insufficient stock for dispatch (need ${stockQty} base).`,
      );
    }
    const res = byId.get(line.resourceId);
    if (isBatchTracked(res?.trackingMode)) {
      const allocations = await allocateBatchOut(tx, {
        locationId: opts.locationId,
        resourceId: line.resourceId,
        resourceName: res?.name ?? line.itemName,
        unit: res?.unit ?? line.unit,
        quantity: stockQty,
      });
      await tx.stockBalance.update({
        where: { id: balance.id },
        data: { quantity: { decrement: stockQty } },
      });
      for (const alloc of allocations) {
        await tx.stockMovement.create({
          data: {
            locationId: opts.locationId,
            resourceId: line.resourceId,
            quantity: alloc.quantity,
            type: 'OUT',
            referenceType: opts.referenceType,
            referenceId: opts.referenceId,
            notes: `${opts.referenceLabel} (lot ${alloc.batchCode})`,
            unitCost: Number(res?.avgCost ?? 0),
            inventoryValue: Math.round(Number(res?.avgCost ?? 0) * alloc.quantity * 100) / 100,
            batchCode: alloc.batchCode,
          },
        });
      }
    } else {
      await tx.stockBalance.update({
        where: { id: balance.id },
        data: { quantity: { decrement: stockQty } },
      });
      await tx.stockMovement.create({
        data: {
          locationId: opts.locationId,
          resourceId: line.resourceId,
          quantity: stockQty,
          type: 'OUT',
          referenceType: opts.referenceType,
          referenceId: opts.referenceId,
          notes: opts.referenceLabel,
          unitCost: Number(res?.avgCost ?? 0),
          inventoryValue: Math.round(Number(res?.avgCost ?? 0) * stockQty * 100) / 100,
          batchCode: line.batchCode ?? null,
        },
      });
    }
    if (line.salesOrderLineId) {
      await tx.salesOrderLine.update({
        where: { id: line.salesOrderLineId },
        data: { deliveredQty: { increment: lineQty } },
      });
    }
  }
}

export async function markSalesOrdersDeliveredIfComplete(
  tx: Tx,
  salesOrderIds: string[],
): Promise<void> {
  const unique = [...new Set(salesOrderIds.filter(Boolean))];
  for (const soId of unique) {
    const soLines = await tx.salesOrderLine.findMany({ where: { salesOrderId: soId } });
    const allDelivered = soLines.every((l) => Number(l.deliveredQty) >= Number(l.quantity) - 0.0001);
    if (allDelivered) {
      await tx.salesOrder.update({ where: { id: soId }, data: { status: 'DELIVERED' } });
    }
  }
}
