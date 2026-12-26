import { applyMailroomLanePatchOptimistic } from '@/components/inventory/mailroom-board-optimistic';
import type { MailroomBoard } from '@/services/inbound-orders.queries';

function baseBoard(): MailroomBoard {
  return {
    summary: {
      totalActivePoCount: 1,
      incomingPoCount: 0,
      poCount: 0,
      openPoCount: 1,
      toBeDispatchedCount: 1,
      packagingPoCount: 0,
      packingCount: 0,
      partialDispatchedCount: 0,
      dispatchedPoCount: 0,
      openLineCount: 1,
      packagingLineCount: 0,
      partialLineCount: 0,
      dispatchedLineCount: 0,
      overduePartialItems: 0,
      overdueLineCount: 0,
      dueSoonCount: 0,
    },
    needsReview: [],
    openPos: [
      {
        inboundId: 'in-1',
        salesOrderId: 'so-1',
        soNumber: 'SO-1',
        customerName: 'Acme',
        channel: 'UPLOAD',
        externalPoNumber: 'PO-1',
        receivedAt: '2026-01-01T10:00:00.000Z',
        shipBy: '2026-01-04',
        sla: 'ok',
        lineCount: 1,
        dispatchedLineQty: 0,
        remainingLineQty: 10,
        fulfillmentPercent: 0,
        hasDelayedLine: false,
        lines: [
          {
            salesOrderLineId: 'line-1',
            itemName: 'Bulb',
            remainingQty: 10,
            unit: 'nos',
            reservedQty: 0,
            shipBy: '2026-01-04',
            sla: 'ok',
            mailroomLane: 'OPEN',
            deliveredQty: 0,
            orderedQty: 10,
            rate: 100,
          },
        ],
      },
    ],
    yetToDispatch: [],
    partialDispatched: [],
    dispatched: [],
  };
}

describe('applyMailroomLanePatchOptimistic', () => {
  it('moves card from open to packing on OPEN → PACKAGING patch', () => {
    const next = applyMailroomLanePatchOptimistic(baseBoard(), {
      lane: 'PACKAGING',
      salesOrderLineIds: ['line-1'],
      salesOrderIds: ['so-1'],
    });
    expect(next.openPos).toHaveLength(0);
    expect(next.yetToDispatch).toHaveLength(1);
    expect(next.yetToDispatch[0]!.lines[0]!.mailroomLane).toBe('PACKAGING');
    expect(next.summary.packingCount).toBe(1);
    expect(next.summary.toBeDispatchedCount).toBe(0);
  });
});