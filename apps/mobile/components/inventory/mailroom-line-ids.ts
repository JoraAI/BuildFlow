import type { MailroomBoardLine, MailroomColumnId, MailroomPoCard } from '@/services/inbound-orders.queries';

/** All SO lines the clerk may ship or leave outstanding (matches server projectedOutstandingLineIds). */
export function mailroomLinesForDispatchModal(card: MailroomPoCard): MailroomBoardLine[] {
  return card.lines.filter(
    (l) =>
      l.remainingQty > 0.0001 &&
      (l.mailroomLane === 'OPEN' ||
        l.mailroomLane === 'PACKAGING' ||
        l.mailroomLane === 'PARTIAL_DISPATCHED'),
  );
}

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