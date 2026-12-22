import type { MailroomBoard, MailroomIncomingRow, MailroomPoCard } from '@/services/inbound-orders.queries';
import type { MailroomBoardFilterState } from '@/components/inventory/MailroomBoardFilterBar';
import { partialAgingTier } from '@/components/inventory/mailroom-column-stats';

function cardMatchesShipByRange(card: MailroomPoCard, from: string, to: string): boolean {
  const ship = card.shipBy?.slice(0, 10) ?? '';
  if (from && ship < from) return false;
  if (to && ship > to) return false;
  return true;
}

function cardHasDueSoon(card: MailroomPoCard): boolean {
  if (card.sla === 'due_soon') return true;
  return card.lines.some((l) => l.remainingQty > 0.0001 && l.sla === 'due_soon');
}

function cardHasOverdueOutstanding(card: MailroomPoCard): boolean {
  if ((card.remainingLineQty ?? 0) <= 0.0001) return false;
  if (card.sla === 'overdue') return true;
  return card.lines.some((l) => l.remainingQty > 0.0001 && l.sla === 'overdue');
}

function cardHasPartialAging(card: MailroomPoCard): boolean {
  return card.lines.some((l) => {
    const hold = l.partialHold;
    if (!hold || l.remainingQty <= 0.0001) return false;
    const tier = partialAgingTier(hold.outstandingDays);
    return tier === 'aging' || tier === 'delayed' || hold.delayed;
  });
}

export function mailroomPoCardPassesClientFilters(
  card: MailroomPoCard,
  filters: MailroomBoardFilterState,
): boolean {
  if (filters.dueSoonOnly && !cardHasDueSoon(card)) return false;
  if (filters.overdueOnly && !cardHasOverdueOutstanding(card)) return false;
  if (filters.partialAgingOnly && !cardHasPartialAging(card)) return false;
  if (filters.shipByFrom || filters.shipByTo) {
    if (!cardMatchesShipByRange(card, filters.shipByFrom, filters.shipByTo)) return false;
  }
  return true;
}

export function filterMailroomBoardColumns(
  board: Pick<MailroomBoard, 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched'>,
  filters: MailroomBoardFilterState,
): typeof board {
  const f = (cards: MailroomPoCard[]) =>
    cards.filter((c) => mailroomPoCardPassesClientFilters(c, filters));
  return {
    openPos: f(board.openPos),
    yetToDispatch: f(board.yetToDispatch),
    partialDispatched: f(board.partialDispatched ?? []),
    dispatched: f(board.dispatched),
  };
}

export function countVisibleMailroomCards(
  board: Pick<MailroomBoard, 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched'>,
  incoming: MailroomIncomingRow[],
  columnIds: Array<'po' | 'to_be_dispatched' | 'packing' | 'dispatched' | 'partial_dispatched'>,
  filters: MailroomBoardFilterState,
): number {
  const filtered = filterMailroomBoardColumns(board, filters);
  let n = 0;
  for (const id of columnIds) {
    if (id === 'po') {
      n += incoming.length;
      continue;
    }
    if (id === 'to_be_dispatched') n += filtered.openPos.length;
    else if (id === 'packing') n += filtered.yetToDispatch.length;
    else if (id === 'partial_dispatched') n += filtered.partialDispatched.length;
    else if (id === 'dispatched') n += filtered.dispatched.length;
  }
  return n;
}