import { mailroomDispatchMovePreset } from '@/components/inventory/mailroom-po-workflow';
import type { MailroomBoardColumns } from '@/components/inventory/mailroom-queue-lanes';
import type { MailroomPoCard } from '@/services/inbound-orders.queries';

function mixedLaneBoard(): MailroomBoardColumns {
  const openLine = {
    salesOrderLineId: 'line-open',
    itemName: 'Still open',
    remainingQty: 1,
    unit: 'nos',
    reservedQty: 0,
    shipBy: '2026-01-04',
    sla: 'ok' as const,
    mailroomLane: 'OPEN' as const,
    deliveredQty: 0,
    orderedQty: 1,
    rate: 100,
  };
  const packingLine = {
    ...openLine,
    salesOrderLineId: 'line-pack',
    itemName: 'In packing',
    remainingQty: 2,
    orderedQty: 2,
    mailroomLane: 'PACKAGING' as const,
  };
  const cardBase: MailroomPoCard = {
    inboundId: 'inb-1',
    salesOrderId: 'so-1',
    soNumber: 'SO-1',
    customerName: 'Customer',
    channel: 'WHATSAPP',
    externalPoNumber: 'PO-1',
    receivedAt: '2026-01-01T10:00:00.000Z',
    shipBy: '2026-01-04',
    sla: 'ok',
    lineCount: 2,
    dispatchedLineQty: 0,
    remainingLineQty: 3,
    fulfillmentPercent: 0,
    hasDelayedLine: false,
    lines: [packingLine],
  };
  return {
    openPos: [{ ...cardBase, lines: [openLine] }],
    yetToDispatch: [{ ...cardBase, lines: [packingLine] }],
    partialDispatched: [],
    dispatched: [],
  };
}

describe('mailroomDispatchMovePreset', () => {
  it('preselects only PACKAGING lines when moving a PO from packing (merged card)', () => {
    const board = mixedLaneBoard();
    const packingCard = board.yetToDispatch[0]!;
    const preset = mailroomDispatchMovePreset(
      board,
      { card: packingCard, lineIds: [] },
      'packing',
      'po',
    );
    expect(preset.lineIds).toEqual(['line-pack']);
    expect(preset.card.lines.map((l) => l.salesOrderLineId).sort()).toEqual(['line-open', 'line-pack']);
  });
});