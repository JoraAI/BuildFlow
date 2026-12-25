import { mergeMailroomBoardPages } from '@/components/inventory/mailroom-board-merge';
import {
  appendTailPageEntry,
  canStartLaneLoadMore,
  cursorsAfterAcceptedPage,
  cursorsAfterIncomingPage,
  mergeBoardWithTailPages,
  shouldApplyLoadMoreResult,
  tailPagesAfterFirstPageSync,
  type MailroomPageCursors,
} from '@/components/inventory/mailroom-board-pagination-state';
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

describe('mailroom board pagination lifecycle', () => {
  const page = (id: string) =>
    boardSlice({ openPos: [{ salesOrderId: id } as MailroomBoard['openPos'][0]] });

  it('drops tail pages from an old filter generation', () => {
    const entries = [
      {
        filterKey: '{"q":"a"}',
        boardGeneration: 1,
        lane: 'accepted' as const,
        page: page('so-old'),
      },
    ];
    const kept = tailPagesAfterFirstPageSync(entries, '{"q":"b"}', 2);
    expect(kept).toHaveLength(0);
  });

  it('ignores stale load-more responses after filter change', () => {
    expect(
      shouldApplyLoadMoreResult({
        requestFilterKey: '{"q":"a"}',
        requestBoardGeneration: 1,
        currentFilterKey: '{"q":"b"}',
        currentBoardGeneration: 2,
      }),
    ).toBe(false);
  });

  it('blocks rapid duplicate load-more while a lane request is in flight', () => {
    expect(canStartLaneLoadMore(true, 'cursor-abc')).toBe(false);
    expect(canStartLaneLoadMore(false, null)).toBe(false);
    expect(canStartLaneLoadMore(false, 'cursor-abc')).toBe(true);
  });

  it('advances accepted and incoming cursors independently from page meta', () => {
    const base: MailroomPageCursors = {
      hasMoreAccepted: true,
      hasMoreIncoming: true,
      acceptedNextCursor: 'a1',
      incomingNextCursor: 'i1',
    };
    const page = boardSlice({
      meta: {
        acceptedInboundTotal: 2,
        incomingTotal: 2,
        acceptedInboundLoaded: 1,
        incomingLoaded: 1,
        truncated: false,
        pageInfo: {
          accepted: { hasMore: false, nextCursor: null },
          incoming: { hasMore: true, nextCursor: 'i2' },
        },
      },
    });
    const afterAccepted = cursorsAfterAcceptedPage(base, page);
    expect(afterAccepted.hasMoreAccepted).toBe(false);
    expect(afterAccepted.acceptedNextCursor).toBeNull();
    expect(afterAccepted.incomingNextCursor).toBe('i1');

    const afterIncoming = cursorsAfterIncomingPage(base, page);
    expect(afterIncoming.incomingNextCursor).toBe('i2');
    expect(afterIncoming.acceptedNextCursor).toBe('a1');
  });

  it('merges accepted and incoming tail pages independently by append order', () => {
    const first = boardSlice({
      openPos: [{ salesOrderId: 'so-1' } as MailroomBoard['openPos'][0]],
      needsReview: [{ id: 'in-1' } as MailroomBoard['needsReview'][0]],
    });
    let entries = appendTailPageEntry([], {
      filterKey: '{}',
      boardGeneration: 0,
      lane: 'accepted',
      page: boardSlice({ openPos: [{ salesOrderId: 'so-2' } as MailroomBoard['openPos'][0]] }),
    });
    entries = appendTailPageEntry(entries, {
      filterKey: '{}',
      boardGeneration: 0,
      lane: 'incoming',
      page: boardSlice({ needsReview: [{ id: 'in-2' } as MailroomBoard['needsReview'][0]] }),
    });
    const merged = mergeBoardWithTailPages(first, entries, mergeMailroomBoardPages);
    expect(merged.openPos.map((c) => c.salesOrderId)).toEqual(['so-1', 'so-2']);
    expect(merged.needsReview.map((r) => r.id)).toEqual(['in-1', 'in-2']);
  });
});