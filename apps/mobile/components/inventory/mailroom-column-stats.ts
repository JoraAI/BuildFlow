import type { MailroomBoard, MailroomPoCard } from '@/services/inbound-orders.queries';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';
import { cardsForColumn } from '@/components/inventory/mailroom-queue-lanes';
import type { MailroomIncomingRow } from '@/services/inbound-orders.queries';
import { MAILROOM_PARTIAL_DELAY_DAYS } from '@buildflow/shared';

export type MailroomColumnHeaderStats = {
  poCount: number;
  lineCount: number;
  remainingQty: number;
  delayedItemCount: number;
  agingItemCount: number;
};

export function partialAgingTier(outstandingDays: number): 'normal' | 'aging' | 'delayed' {
  if (outstandingDays > MAILROOM_PARTIAL_DELAY_DAYS) return 'delayed';
  if (outstandingDays >= 3) return 'aging';
  return 'normal';
}

function statsFromCards(cards: MailroomPoCard[]): Omit<MailroomColumnHeaderStats, 'poCount'> {
  let lineCount = 0;
  let remainingQty = 0;
  let delayedItemCount = 0;
  let agingItemCount = 0;
  for (const card of cards) {
    for (const line of card.lines) {
      lineCount += 1;
      remainingQty += Number(line.remainingQty) || 0;
      const hold = line.partialHold;
      if (!hold) continue;
      const tier = partialAgingTier(hold.outstandingDays);
      if (hold.delayed || tier === 'delayed') delayedItemCount += 1;
      else if (tier === 'aging') agingItemCount += 1;
    }
  }
  return { lineCount, remainingQty, delayedItemCount, agingItemCount };
}

export function mailroomColumnHeaderStats(
  columnId: MailroomColumnId,
  board: Pick<MailroomBoard, 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched'>,
  incoming: MailroomIncomingRow[],
): MailroomColumnHeaderStats {
  if (columnId === 'po') {
    return {
      poCount: incoming.length,
      lineCount: incoming.reduce((n, r) => n + (r.lineCount ?? 0), 0),
      remainingQty: 0,
      delayedItemCount: 0,
      agingItemCount: 0,
    };
  }
  const cards = cardsForColumn(columnId, board);
  return { poCount: cards.length, ...statsFromCards(cards) };
}