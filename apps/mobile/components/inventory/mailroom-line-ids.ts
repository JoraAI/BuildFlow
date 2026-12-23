import type { MailroomColumnId } from '@/services/inbound-orders.queries';
import type { MailroomPoCard } from '@/services/inbound-orders.queries';

/** Line ids included when dragging a whole PO card from a given column. */
export function mailroomLineIdsForPoDrag(card: MailroomPoCard, sourceColumn: MailroomColumnId): string[] {
  switch (sourceColumn) {
    case 'to_be_dispatched':
      return card.lines.filter((l) => l.mailroomLane === 'OPEN').map((l) => l.salesOrderLineId);
    case 'packing':
      return card.lines
        .filter(
          (l) =>
            l.mailroomLane === 'PACKAGING' &&
            l.remainingQty > 0.0001 &&
            !l.partialHold,
        )
        .map((l) => l.salesOrderLineId);
    case 'partial_dispatched':
      if (card.lines.some((l) => l.mailroomLane === 'PARTIAL_DISPATCHED')) {
        return card.lines.map((l) => l.salesOrderLineId);
      }
      return card.lines
        .filter((l) => l.mailroomLane === 'PARTIAL_DISPATCHED' || l.remainingQty > 0.0001)
        .map((l) => l.salesOrderLineId);
    default:
      return card.lines.map((l) => l.salesOrderLineId);
  }
}

export function mailroomLineIdsForLineDrag(lineId: string): string[] {
  return [lineId];
}