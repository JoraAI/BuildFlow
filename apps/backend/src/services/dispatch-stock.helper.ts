/**
 * Shared stock OUT + SO deliveredQty updates for challan / delivery-run dispatch.
 */
import type { Prisma } from '@prisma/client';
import { allocateBatchOut, isBatchTracked } from './stock-batch.service';
import { loadUnitFactors, unitFactorKey, toBaseQty } from './company-unit.service';

const EPS = 0.000_5;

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
    const lineQty = Number(line.quantity);
    if (line.salesOrderLineId) {
      // Conditional increment is the concurrency guard: concurrent runs may
      // both have passed their preflight read, but only the transaction that
      // still fits inside the live PO balance can claim this quantity.
      const claimed = await tx.salesOrderLine.updateMany({
        where: {
          id: line.salesOrderLineId,
          quantity: { gte: lineQty },
        },
        data: { deliveredQty: { increment: lineQty } },
      });
      if (claimed.count !== 1) {
        throw new Error('Could not claim dispatched PO quantity; refresh and retry.');
      }
      const updatedLine = await tx.salesOrderLine.findUnique({
        where: { id: line.salesOrderLineId },
        select: { quantity: true, deliveredQty: true },
      });
      if (!updatedLine || Number(updatedLine.deliveredQty) > Number(updatedLine.quantity) + EPS) {
        throw new Error('Dispatch quantity exceeds the remaining PO quantity; refresh and retry.');
      }
    }

    const balance = await tx.stockBalance.findUnique({
      where: {
        locationId_resourceId: { locationId: opts.locationId, resourceId: line.resourceId },
      },
    });
    const onHand = balance ? Number(balance.quantity) : 0;
    const factor = unitFactors.get(unitFactorKey(line.resourceId, line.unit)) ?? 1;
    const stockQtyNeeded = toBaseQty(lineQty, factor);
    const stockQtyOut = !balance || onHand <= EPS ? 0 : Math.min(onHand, stockQtyNeeded);
    if (stockQtyOut <= EPS) continue;

    const res = byId.get(line.resourceId);
    if (isBatchTracked(res?.trackingMode)) {
      const allocations = await allocateBatchOut(tx, {
        locationId: opts.locationId,
        resourceId: line.resourceId,
        resourceName: res?.name ?? line.itemName,
        unit: res?.unit ?? line.unit,
        quantity: stockQtyOut,
        allowPartial: true,
      });
      const allocatedTotal = allocations.reduce((s, a) => s + a.quantity, 0);
      if (allocatedTotal <= EPS) continue;
      const balanceClaim = await tx.stockBalance.updateMany({
        where: { id: balance!.id, quantity: { gte: allocatedTotal } },
        data: { quantity: { decrement: allocatedTotal } },
      });
      if (balanceClaim.count !== 1) {
        // Another transaction consumed aggregate stock after the initial read.
        // Restore the lot reservations and let dispatch continue without stock-out.
        for (const alloc of allocations) {
          await tx.stockBatchBalance.updateMany({
            where: {
              locationId: opts.locationId,
              resourceId: line.resourceId,
              batchCode: alloc.batchCode,
            },
            data: { quantity: { increment: alloc.quantity } },
          });
        }
        continue;
      }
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
      // Conditional decrement prevents concurrent dispatches from driving the
      // aggregate balance negative. Stock shortage remains non-blocking: if
      // another transaction consumed some stock, retry with the live balance.
      let remainingOut = stockQtyOut;
      let deducted = 0;
      for (let attempt = 0; attempt < 3 && remainingOut > EPS; attempt += 1) {
        const current = await tx.stockBalance.findUnique({ where: { id: balance!.id } });
        const take = Math.min(Number(current?.quantity ?? 0), remainingOut);
        if (take <= EPS) break;
        const changed = await tx.stockBalance.updateMany({
          where: { id: balance!.id, quantity: { gte: take } },
          data: { quantity: { decrement: take } },
        });
        if (changed.count === 1) {
          deducted += take;
          remainingOut -= take;
        }
      }
      if (deducted > EPS) {
        await tx.stockMovement.create({
          data: {
            locationId: opts.locationId,
            resourceId: line.resourceId,
            quantity: deducted,
            type: 'OUT',
            referenceType: opts.referenceType,
            referenceId: opts.referenceId,
            notes: opts.referenceLabel,
            unitCost: Number(res?.avgCost ?? 0),
            inventoryValue: Math.round(Number(res?.avgCost ?? 0) * deducted * 100) / 100,
            batchCode: line.batchCode ?? null,
          },
        });
      }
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