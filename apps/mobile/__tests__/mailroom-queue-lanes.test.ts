import { mailroomPoCardWithAllLines } from '@/components/inventory/mailroom-queue-lanes';
import type { MailroomBoardLine, MailroomPoCard } from '@/services/inbound-orders.queries';

function line(
  id: string,
  lane: MailroomBoardLine['mailroomLane'],
  remainingQty: number,
): MailroomBoardLine {
  return {
    salesOrderLineId: id,
    itemName: id,
    remainingQty,
    unit: 'nos',
    reservedQty: 0,
    shipBy: '2026-01-04',
    sla: 'ok',
    mailroomLane: lane,
    deliveredQty: 0,
    orderedQty: remainingQty,
    rate: 100,
  };
}

function poCard(
  salesOrderId: string,
  channel: MailroomPoCard['channel'],
  lines: MailroomBoardLine[],
): MailroomPoCard {
  return {
    inboundId: channel === 'CHECKOUT' ? null : `inb-${channel}`,
    salesOrderId,
    soNumber: 'SO-Q-1',
    customerName: 'Quote customer',
    channel,
    externalPoNumber: null,
    receivedAt: '2026-01-01T10:00:00.000Z',
    shipBy: '2026-01-04',
    sla: 'ok',
    lineCount: lines.length,
    dispatchedLineQty: 0,
    remainingLineQty: lines.reduce((s, l) => s + l.remainingQty, 0),
    fulfillmentPercent: 0,
    hasDelayedLine: false,
    lines,
  };
}

describe('mailroomPoCardWithAllLines', () => {
  it.each(['QUOTE', 'EMAIL', 'WHATSAPP'] as const)(
    'merges %s SO lines split across Open and Packing for dispatch modal seeding',
    (channel) => {
      const salesOrderId = `so-${channel}-multi`;
      const board = {
        openPos: [poCard(salesOrderId, channel, [line('line-open', 'OPEN', 2)])],
        yetToDispatch: [poCard(salesOrderId, channel, [line('line-pack', 'PACKAGING', 3)])],
        partialDispatched: [],
        dispatched: [],
      };

      const merged = mailroomPoCardWithAllLines(board, salesOrderId, 'packing');
      expect(merged?.channel).toBe(channel);
      expect(merged?.lines.map((l) => l.salesOrderLineId).sort()).toEqual(['line-open', 'line-pack']);
    },
  );
});