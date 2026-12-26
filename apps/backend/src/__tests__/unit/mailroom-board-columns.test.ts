import {
  buildAllMailroomBoardColumnsForTest,
  buildMailroomBoardCardsForLaneForTest,
  mailroomLineInBoardColumn,
} from '../../services/inbound-mailroom.service';
import { todayDateOnly, DEFAULT_PO_SHIP_BY_DAYS } from '@buildflow/shared';

const today = todayDateOnly();
const defaultDays = DEFAULT_PO_SHIP_BY_DAYS;

const inboundFixture = [
  {
    id: 'in-1',
    channel: 'UPLOAD' as const,
    receivedAt: new Date('2026-01-01T10:00:00Z'),
    extractJson: { externalPoNumber: 'PO-1' },
    salesOrder: {
      id: 'so-1',
      soNumber: 'SO-1',
      customerName: 'Acme',
      status: 'CONFIRMED',
      expectedDelivery: null,
      lines: [
        {
          id: 'line-open',
          itemName: 'Bulb',
          unit: 'nos',
          mailroomLane: 'OPEN' as const,
          promisedShipBy: null,
          quantity: 10,
          rate: 100,
          deliveredQty: 0,
        },
        {
          id: 'line-pack',
          itemName: 'Wire',
          unit: 'nos',
          mailroomLane: 'PACKAGING' as const,
          promisedShipBy: null,
          quantity: 5,
          rate: 50,
          deliveredQty: 0,
        },
      ],
    },
  },
];

describe('mailroom board column builder', () => {
  it('keeps fully delivered sales orders on the Dispatched lane', () => {
    const deliveredFixture = [
      {
        id: 'in-delivered',
        channel: 'UPLOAD' as const,
        receivedAt: new Date('2026-01-15T10:00:00Z'),
        extractJson: { externalPoNumber: 'PO-DONE' },
        salesOrder: {
          id: 'so-delivered',
          soNumber: 'SO-DONE',
          customerName: 'Walk-in customer',
          status: 'DELIVERED',
          expectedDelivery: null,
          lines: [
            {
              id: 'line-shipped',
              itemName: 'Cable',
              unit: 'nos',
              mailroomLane: 'DISPATCHED' as const,
              promisedShipBy: null,
              quantity: 3,
              rate: 100,
              deliveredQty: 3,
            },
          ],
        },
      },
    ];
    const openByLineId = new Map();
    const cols = buildAllMailroomBoardColumnsForTest(
      deliveredFixture as never,
      openByLineId,
      today,
      defaultDays,
      new Map(),
    );
    expect(cols.dispatched.some((c) => c.salesOrderId === 'so-delivered')).toBe(true);
    expect(cols.yetToDispatch.some((c) => c.salesOrderId === 'so-delivered')).toBe(false);
  });

  it('single-pass columns match per-lane builder', () => {
    const openByLineId = new Map([
      [
        'line-open',
        {
          salesOrderId: 'so-1',
          soNumber: 'SO-1',
          customerId: null,
          customerName: 'Acme',
          salesOrderLineId: 'line-open',
          resourceId: 'res-1',
          itemName: 'Bulb',
          unit: 'nos',
          orderedQty: 10,
          deliveredQty: 0,
          reservedQty: 0,
          remainingQty: 10,
          rate: 100,
        },
      ],
      [
        'line-pack',
        {
          salesOrderId: 'so-1',
          soNumber: 'SO-1',
          customerId: null,
          customerName: 'Acme',
          salesOrderLineId: 'line-pack',
          resourceId: 'res-2',
          itemName: 'Wire',
          unit: 'nos',
          orderedQty: 5,
          deliveredQty: 0,
          reservedQty: 0,
          remainingQty: 5,
          rate: 50,
        },
      ],
    ]);
    const holds = new Map();

    const all = buildAllMailroomBoardColumnsForTest(
      inboundFixture as never,
      openByLineId,
      today,
      defaultDays,
      holds,
    );

    for (const lane of ['OPEN', 'PACKAGING', 'PARTIAL_DISPATCHED', 'DISPATCHED'] as const) {
      const perLane = buildMailroomBoardCardsForLaneForTest(
        inboundFixture as never,
        openByLineId,
        lane,
        today,
        defaultDays,
        holds,
      );
      const key =
        lane === 'OPEN'
          ? 'openPos'
          : lane === 'PACKAGING'
            ? 'yetToDispatch'
            : lane === 'PARTIAL_DISPATCHED'
              ? 'partialDispatched'
              : 'dispatched';
      expect(all[key].map((c) => c.salesOrderId)).toEqual(perLane.map((c) => c.salesOrderId));
      expect(all[key].flatMap((c) => c.lines.map((l) => l.salesOrderLineId))).toEqual(
        perLane.flatMap((c) => c.lines.map((l) => l.salesOrderLineId)),
      );
    }
  });

  it('exports mailroomLineInBoardColumn for tests', () => {
    expect(
      mailroomLineInBoardColumn('OPEN', { mailroomLane: 'OPEN', deliveredQty: 0 }, 5),
    ).toBe(true);
  });
});