import { mergeMailroomBoardPages } from '@/components/inventory/mailroom-board-merge';
import type { MailroomBoard } from '@/services/inbound-orders.queries';

const emptySummary: MailroomBoard['summary'] = {
  totalActivePoCount: 0,
  incomingPoCount: 0,
  poCount: 0,
  openPoCount: 0,
  toBeDispatchedCount: 0,
  packagingPoCount: 0,
  packingCount: 0,
  partialDispatchedCount: 0,
  dispatchedPoCount: 0,
  openLineCount: 0,
  packagingLineCount: 0,
  partialLineCount: 0,
  dispatchedLineCount: 0,
  overduePartialItems: 0,
  overdueLineCount: 0,
  dueSoonCount: 0,
};

function boardSlice(partial: Partial<MailroomBoard>): MailroomBoard {
  return {
    summary: partial.summary ?? emptySummary,
    filterOptions: partial.filterOptions,
    needsReview: partial.needsReview ?? [],
    openPos: partial.openPos ?? [],
    yetToDispatch: partial.yetToDispatch ?? [],
    partialDispatched: partial.partialDispatched ?? [],
    dispatched: partial.dispatched ?? [],
    meta: partial.meta,
  };
}

describe('mergeMailroomBoardPages', () => {
  it('dedupes accepted cards and incoming rows when appending a page', () => {
    const base = boardSlice({
      needsReview: [{ id: 'in-1' } as MailroomBoard['needsReview'][0]],
      openPos: [{ salesOrderId: 'so-1' } as MailroomBoard['openPos'][0]],
    });
    const extra = boardSlice({
      needsReview: [
        { id: 'in-1' } as MailroomBoard['needsReview'][0],
        { id: 'in-2' } as MailroomBoard['needsReview'][0],
      ],
      openPos: [
        { salesOrderId: 'so-1' } as MailroomBoard['openPos'][0],
        { salesOrderId: 'so-2' } as MailroomBoard['openPos'][0],
      ],
    });
    const merged = mergeMailroomBoardPages(base, extra);
    expect(merged.needsReview.map((r) => r.id)).toEqual(['in-1', 'in-2']);
    expect(merged.openPos.map((c) => c.salesOrderId)).toEqual(['so-1', 'so-2']);
  });
});