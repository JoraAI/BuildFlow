import type { MailroomBoard } from '@/services/inbound-orders.queries';

export type MailroomTailPageEntry = {
  filterKey: string;
  boardGeneration: number;
  lane: 'accepted' | 'incoming';
  page: MailroomBoard;
};

export type MailroomPageCursors = {
  hasMoreAccepted: boolean;
  hasMoreIncoming: boolean;
  acceptedNextCursor: string | null;
  incomingNextCursor: string | null;
};

export function cursorsFromBoard(board: MailroomBoard | undefined): MailroomPageCursors {
  const pageInfo = board?.meta?.pageInfo;
  return {
    hasMoreAccepted: pageInfo?.accepted?.hasMore ?? false,
    hasMoreIncoming: pageInfo?.incoming?.hasMore ?? false,
    acceptedNextCursor: pageInfo?.accepted?.nextCursor ?? null,
    incomingNextCursor: pageInfo?.incoming?.nextCursor ?? null,
  };
}

/** Drop tail pages when the live first page was refetched or filters changed. */
export function tailPagesAfterFirstPageSync(
  entries: MailroomTailPageEntry[],
  filterKey: string,
  boardGeneration: number,
): MailroomTailPageEntry[] {
  return entries.filter((e) => e.filterKey === filterKey && e.boardGeneration === boardGeneration);
}

export function shouldApplyLoadMoreResult(opts: {
  requestFilterKey: string;
  requestBoardGeneration: number;
  currentFilterKey: string;
  currentBoardGeneration: number;
}): boolean {
  return (
    opts.requestFilterKey === opts.currentFilterKey &&
    opts.requestBoardGeneration === opts.currentBoardGeneration
  );
}

export function appendTailPageEntry(
  entries: MailroomTailPageEntry[],
  entry: MailroomTailPageEntry,
): MailroomTailPageEntry[] {
  return [...entries, entry];
}

export function mergeBoardWithTailPages(
  firstPage: MailroomBoard,
  entries: MailroomTailPageEntry[],
  mergePages: (base: MailroomBoard, extra: MailroomBoard) => MailroomBoard,
): MailroomBoard {
  return entries.reduce((acc, entry) => mergePages(acc, entry.page), firstPage);
}

export function canStartLaneLoadMore(loading: boolean, cursor: string | null | undefined): boolean {
  return Boolean(cursor) && !loading;
}

export function cursorsAfterAcceptedPage(
  prev: MailroomPageCursors,
  page: MailroomBoard,
): MailroomPageCursors {
  return {
    ...prev,
    hasMoreAccepted: page.meta?.pageInfo?.accepted?.hasMore ?? false,
    acceptedNextCursor: page.meta?.pageInfo?.accepted?.nextCursor ?? null,
  };
}

export function cursorsAfterIncomingPage(
  prev: MailroomPageCursors,
  page: MailroomBoard,
): MailroomPageCursors {
  return {
    ...prev,
    hasMoreIncoming: page.meta?.pageInfo?.incoming?.hasMore ?? false,
    incomingNextCursor: page.meta?.pageInfo?.incoming?.nextCursor ?? null,
  };
}