import type { MailroomBoard } from '../../services/inbound-orders.queries';

/** Append a cursor page without duplicating PO cards or incoming inbox rows. */
export function mergeMailroomBoardPages(base: MailroomBoard, extra: MailroomBoard): MailroomBoard {
  const dedupeIncoming = (a: MailroomBoard['needsReview'], b: MailroomBoard['needsReview']) => {
    const seen = new Set(a.map((row) => row.id));
    return [...a, ...b.filter((row) => !seen.has(row.id))];
  };
  const dedupeCards = (a: MailroomBoard['openPos'], b: MailroomBoard['openPos']) => {
    const seen = new Set(a.map((card) => card.salesOrderId));
    return [...a, ...b.filter((card) => !seen.has(card.salesOrderId))];
  };
  return {
    summary: extra.summary,
    filterOptions: extra.filterOptions ?? base.filterOptions,
    needsReview: dedupeIncoming(base.needsReview, extra.needsReview),
    openPos: dedupeCards(base.openPos, extra.openPos),
    yetToDispatch: dedupeCards(base.yetToDispatch, extra.yetToDispatch),
    partialDispatched: dedupeCards(base.partialDispatched, extra.partialDispatched),
    dispatched: dedupeCards(base.dispatched, extra.dispatched),
    meta: extra.meta ?? base.meta,
  };
}