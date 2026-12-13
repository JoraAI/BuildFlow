/**
 * Sales order status vs shipped / invoiced quantities (partial fulfillment).
 */
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export function invoicedQtyForSoLine(
  lineId: string,
  resourceId: string,
  invoicedBySoLineId: Map<string, number>,
  invoicedByResourceId: Map<string, number>,
): number {
  if (invoicedBySoLineId.has(lineId)) return invoicedBySoLineId.get(lineId)!;
  return invoicedByResourceId.get(resourceId) ?? 0;
}

export async function syncSalesOrderStatusAfterInvoicing(
  tx: Tx,
  salesOrderId: string,
): Promise<void> {
  const so = await tx.salesOrder.findUnique({
    where: { id: salesOrderId },
    include: { lines: true },
  });
  if (!so || so.status === 'CANCELLED' || so.status === 'DRAFT') return;

  const invoiceLines = await tx.invoiceLineItem.findMany({
    where: {
      invoice: { salesOrderId, companyId: so.companyId },
    },
    select: { salesOrderLineId: true, resourceId: true, quantity: true },
  });

  const invoicedBySoLineId = new Map<string, number>();
  const invoicedByResourceId = new Map<string, number>();
  for (const il of invoiceLines) {
    const q = Number(il.quantity);
    if (il.salesOrderLineId) {
      invoicedBySoLineId.set(
        il.salesOrderLineId,
        (invoicedBySoLineId.get(il.salesOrderLineId) ?? 0) + q,
      );
    } else if (il.resourceId) {
      invoicedByResourceId.set(
        il.resourceId,
        (invoicedByResourceId.get(il.resourceId) ?? 0) + q,
      );
    }
  }

  const fullyInvoiced = so.lines.every((l) => {
    const invoiced = invoicedQtyForSoLine(l.id, l.resourceId, invoicedBySoLineId, invoicedByResourceId);
    return invoiced >= Number(l.quantity) - 0.0001;
  });
  const fullyShipped = so.lines.every(
    (l) => Number(l.deliveredQty) >= Number(l.quantity) - 0.0001,
  );

  let status: 'CONFIRMED' | 'DELIVERED' | 'INVOICED' = 'CONFIRMED';
  if (fullyInvoiced) status = 'INVOICED';
  else if (fullyShipped) status = 'DELIVERED';

  if (status !== so.status) {
    await tx.salesOrder.update({ where: { id: salesOrderId }, data: { status } });
  }
}