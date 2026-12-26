import {
  applyMailroomDispatchOptimistic,
  applyMailroomLanePatchOptimistic,
} from '@/components/inventory/mailroom-board-optimistic';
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

  it('moves outstanding lines to packing and clears partial hold (matches server)', () => {
    const seed = baseBoard();
    const card = seed.openPos[0]!;
    const board = baseBoard();
    board.openPos = [];
    board.partialDispatched = [
      {
        ...card,
        lines: [
          {
            salesOrderLineId: 'line-1',
            itemName: 'Bulb',
            remainingQty: 5,
            unit: 'nos',
            reservedQty: 0,
            shipBy: '2026-01-04',
            sla: 'ok',
            mailroomLane: 'PARTIAL_DISPATCHED',
            deliveredQty: 5,
            orderedQty: 10,
            rate: 100,
            partialHold: {
              reasonCategory: 'STOCK_UNAVAILABLE',
              explanation: 'Short pick',
              partialSinceAt: '2026-01-02T00:00:00.000Z',
              outstandingDays: 1,
              delayed: false,
              expectedResolutionAt: null,
              assignedTo: null,
            },
          },
        ],
      },
    ];
    board.summary.openPoCount = 0;
    board.summary.partialDispatchedCount = 1;

    const next = applyMailroomLanePatchOptimistic(board, {
      lane: 'PACKAGING',
      salesOrderLineIds: ['line-1'],
      salesOrderIds: ['so-1'],
    });

    expect(next.partialDispatched).toHaveLength(0);
    expect(next.yetToDispatch).toHaveLength(1);
    expect(next.yetToDispatch[0]!.lines[0]!.mailroomLane).toBe('PACKAGING');
    expect(next.yetToDispatch[0]!.lines[0]!.partialHold).toBeUndefined();
    expect(next.summary.packingCount).toBe(1);
    expect(next.summary.partialDispatchedCount).toBe(0);
  });
});

describe('applyMailroomDispatchOptimistic', () => {
  it('moves checkout-style partial ship from packing to outstanding (all channels)', () => {
    const card = baseBoard().openPos[0]!;
    const board = baseBoard();
    board.openPos = [];
    board.yetToDispatch = [
      {
        ...card,
        channel: 'CHECKOUT',
        inboundId: null,
        lines: [
          { ...card.lines[0]!, mailroomLane: 'PACKAGING', orderedQty: 5, deliveredQty: 0, remainingQty: 5 },
        ],
      },
    ];
    board.summary.packingCount = 1;

    const next = applyMailroomDispatchOptimistic(board, {
      salesOrderId: 'so-1',
      matches: [{ salesOrderLineId: 'line-1', quantity: 2 }],
      partialReason: { reasonCategory: 'STOCK_UNAVAILABLE', explanation: 'Remainder' },
    });

    expect(next.yetToDispatch).toHaveLength(0);
    expect(next.partialDispatched).toHaveLength(1);
    expect(next.partialDispatched[0]!.lines[0]!.remainingQty).toBe(3);
    expect(next.dispatched.some((c) => c.salesOrderId === 'so-1')).toBe(true);
  });

  it('does not throw when cached board omits partialDispatched', () => {
    const card = baseBoard().openPos[0]!;
    const board = baseBoard();
    board.openPos = [];
    board.yetToDispatch = [
      {
        ...card,
        lines: [{ ...card.lines[0]!, mailroomLane: 'PACKAGING' as const }],
      },
    ];
    delete (board as { partialDispatched?: unknown }).partialDispatched;

    expect(() =>
      applyMailroomDispatchOptimistic(board, {
        salesOrderId: 'so-1',
        matches: [{ salesOrderLineId: 'line-1', quantity: 1 }],
      }),
    ).not.toThrow();
  });
});