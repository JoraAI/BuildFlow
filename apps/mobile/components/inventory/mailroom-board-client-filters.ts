import type { MailroomBoard, MailroomIncomingRow } from '@/services/inbound-orders.queries';
import { cardsForColumn } from '@/components/inventory/mailroom-queue-lanes';

/** Count PO cards visible in selected columns (board already server-filtered). */
export function countVisibleMailroomCards(
  board: Pick<MailroomBoard, 'openPos' | 'yetToDispatch' | 'partialDispatched' | 'dispatched'>,
  incoming: MailroomIncomingRow[],
  columnIds: Array<'po' | 'to_be_dispatched' | 'packing' | 'dispatched' | 'partial_dispatched'>,
): number {
  let n = 0;
  for (const id of columnIds) {
    if (id === 'po') {
      n += incoming.length;
      continue;
    }
    n += cardsForColumn(id, board).length;
  }
  return n;
}