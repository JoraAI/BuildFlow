/**
 * Helpers for partial sales-order fulfillment (shipped vs ordered).
 */
import type { SalesOrder, SalesOrderLine } from '@/services/sales.queries';

export function lineRemainingQty(line: Pick<SalesOrderLine, 'quantity' | 'deliveredQty'>): number {
  const rem = Number(line.quantity) - Number(line.deliveredQty);
  return rem > 0.0001 ? rem : 0;
}

export function orderHasRemainingShipment(order: SalesOrder): boolean {
  if (order.status !== 'CONFIRMED' && order.status !== 'DELIVERED') return false;
  return order.lines.some((l) => lineRemainingQty(l) > 0);
}

/** Any line partially or fully shipped but order not necessarily complete. */
export function orderIsPartiallyShipped(order: SalesOrder): boolean {
  if (order.status !== 'CONFIRMED') return false;
  const anyShipped = order.lines.some((l) => Number(l.deliveredQty) > 0.0001);
  const anyOpen = order.lines.some((l) => lineRemainingQty(l) > 0);
  return anyShipped && anyOpen;
}

export function openLineCount(order: SalesOrder): number {
  return order.lines.filter((l) => lineRemainingQty(l) > 0).length;
}

/** Active challans linked to this SO (excludes cancelled). */
export function shipmentBatchesForOrder(order: SalesOrder): number {
  return order.deliveryChallans.filter((d) => d.status !== 'CANCELLED').length;
}