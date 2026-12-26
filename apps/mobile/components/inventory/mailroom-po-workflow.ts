import type { MailroomPoCard } from '@/services/inbound-orders.queries';
import { isMailroomQueuedBoardChannel } from '@buildflow/shared';
import {
  mailroomLinesForDispatchModal,
  mailroomLineIdsForPoDrag,
} from '@/components/inventory/mailroom-line-ids';
import { mailroomPoCardWithAllLines, type MailroomBoardColumns } from '@/components/inventory/mailroom-queue-lanes';
import type { MailroomColumnId } from '@/components/inventory/mailroom-queue-lanes';

export type MailroomDispatchMovePreset = {
  card: MailroomPoCard;
  lineIds: string[];
};

/**
 * Resolve the card + preselected lines for packing → dispatched (all channels).
 */
export function mailroomDispatchMovePreset(
  board: MailroomBoardColumns | undefined,
  payload: { card: MailroomPoCard; lineIds: string[] },
  srcColumn: MailroomColumnId,
  moveKind: 'po' | 'line',
): MailroomDispatchMovePreset {
  const card =
    board != null
      ? mailroomPoCardWithAllLines(board, payload.card.salesOrderId, srcColumn) ?? payload.card
      : payload.card;
  const lineIds =
    moveKind === 'po' && srcColumn === 'packing'
      ? mailroomLineIdsForPoDrag(card, 'packing')
      : payload.lineIds;
  return { card, lineIds };
}

/** Optional inbound row for dispatch-proof upload (checkout has no inbox row). */
export function mailroomDispatchProofInboundId(card: MailroomPoCard): string | undefined {
  const id = card.inboundId?.trim();
  return id ? id : undefined;
}

export function mailroomDispatchSalesOrderId(card: MailroomPoCard): string {
  return card.salesOrderId;
}

/** Every channel on the accepted board uses the same drag + dispatch transitions. */
export function mailroomCardSupportsWorkflowTransitions(card: MailroomPoCard): boolean {
  return isMailroomQueuedBoardChannel(card.channel);
}

export function mailroomDispatchableLineCount(card: MailroomPoCard): number {
  return mailroomLinesForDispatchModal(card).length;
}