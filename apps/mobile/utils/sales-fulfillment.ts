/**
 * Helpers for partial sales-order fulfillment (shipped vs ordered).
 */
import type { DeliveryChallan, SalesOrder, SalesOrderLine } from '@/services/sales.queries';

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
  if (order.status !== 'CONFIRMED' && order.status !== 'DELIVERED') return false;
  const anyShipped = order.lines.some((l) => Number(l.deliveredQty) > 0.0001);
  const anyOpen = order.lines.some((l) => lineRemainingQty(l) > 0);
  return anyShipped && anyOpen;
}

export function challanHasInvoice(challan: Pick<DeliveryChallan, 'invoice'>): boolean {
  return Boolean(challan.invoice?.id);
}

export function orderHasUninvoicedShipments(order: SalesOrder): boolean {
  return order.deliveryChallans.some(
    (d) =>
      (d.status === 'DISPATCHED' || d.status === 'DELIVERED') &&
      !challanHasInvoice(d),
  );
}

export function orderIsPartiallyInvoiced(order: SalesOrder): boolean {
  if (order.status === 'INVOICED') return false;
  const invoiced = order.deliveryChallans.filter((d) => challanHasInvoice(d));
  const uninvoicedShipped = order.deliveryChallans.filter(
    (d) =>
      (d.status === 'DISPATCHED' || d.status === 'DELIVERED') &&
      !challanHasInvoice(d),
  );
  return invoiced.length > 0 && (uninvoicedShipped.length > 0 || orderHasRemainingShipment(order));
}

export function openLineCount(order: SalesOrder): number {
  return order.lines.filter((l) => lineRemainingQty(l) > 0).length;
}

/** Active challans linked to this SO (excludes cancelled). */
export function shipmentBatchesForOrder(order: SalesOrder): number {
  return order.deliveryChallans.filter((d) => d.status !== 'CANCELLED').length;
}

/** Ride + vehicle label for challan history (delivery-run dispatches). */
export function challanTripLabel(item: DeliveryChallan): string | null {
  const runNo = item.deliveryRun?.runNumber;
  const fleetPlate = item.deliveryRunVehicle?.fleetVehicle?.registrationNumber;
  const vehicle =
    fleetPlate ||
    item.deliveryRunVehicle?.label?.trim() ||
    item.deliveryRunVehicle?.code;
  const date = item.deliveryRun?.runDate?.slice(0, 10);
  const mode =
    item.deliveryRunVehicle?.transportMode === 'THIRD_PARTY'
      ? item.deliveryRunVehicle?.transporterName
        ? `Hired · ${item.deliveryRunVehicle.transporterName}`
        : 'Hired transport'
      : null;
  if (runNo && vehicle) {
    return `Ride ${runNo} · ${vehicle}${mode ? ` · ${mode}` : ''}${date ? ` · ${date}` : ''}`;
  }
  if (runNo) return `Ride ${runNo}`;
  return null;
}

export function challanVehicleDriverLabel(item: DeliveryChallan): string | null {
  const driver = item.deliveryRunVehicle?.driverName?.trim();
  return driver || null;
}