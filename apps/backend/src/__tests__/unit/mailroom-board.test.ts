import {
  addCalendarDays,
  confirmMailroomDispatchSchema,
  parseDateOnlyToDate,
  shipBySla,
  worstSla,
} from '@buildflow/shared';
import {
  buildDispatchInvoiceMatchRows,
  buildMailroomBoardCardsForLaneForTest,
  buildAllMailroomBoardColumnsForTest,
  buildMailroomBoardExportSheets,
  invoiceLineMatchScore,
  mailroomIncomingPreviewFromExtract,
  mergeInvoiceExtractLines,
  mailroomLineInBoardColumn,
  mailroomBoardCardPassesFiltersForTest,
  parseDispatchInvoiceLinesFromText,
  isMailroomPoPriceAligned,
  projectedOutstandingLineIds,
  formatMailroomBoardCursor,
  parseMailroomBoardCursor,
} from '../../services/inbound-mailroom.service';
import { ApiError } from '../../utils/errors';
import { assertMailroomLaneTransition } from '../../services/mailroom-partial-hold.service';

/**
 * Mailroom board aggregation is integration-heavy; SLA bucketing is covered here
 * alongside packages/shared mailroom-sla tests.
 */
describe('confirmMailroomDispatchSchema', () => {
  const base = {
    fleetVehicleId: '00000000-0000-4000-8000-000000000001',
    matches: [{ salesOrderLineId: '00000000-0000-4000-8000-000000000002', quantity: 1 }],
  };

  it('accepts operation-level partial reason with ISO date-only expectedResolutionAt', () => {
    const parsed = confirmMailroomDispatchSchema.safeParse({
      ...base,
      partialReason: {
        reasonCategory: 'STOCK_UNAVAILABLE',
        explanation: 'Balance outstanding',
        expectedResolutionAt: '2026-12-22',
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects malformed expectedResolutionAt on partialReason', () => {
    const parsed = confirmMailroomDispatchSchema.safeParse({
      ...base,
      partialReason: {
        reasonCategory: 'STOCK_UNAVAILABLE',
        explanation: 'Balance outstanding',
        expectedResolutionAt: '22-12-2026',
      },
    });
    expect(parsed.success).toBe(false);
  });
});

describe('mailroom PO catalogue price validation', () => {
  it('accepts matching rates within the one-paisa tolerance', () => {
    expect(isMailroomPoPriceAligned(125.009, 125)).toBe(true);
    expect(isMailroomPoPriceAligned(125.02, 125)).toBe(false);
  });

  it('rejects missing, non-positive and non-finite catalogue or PO rates', () => {
    expect(isMailroomPoPriceAligned(125, 0)).toBe(false);
    expect(isMailroomPoPriceAligned(125, Number.NaN)).toBe(false);
    expect(isMailroomPoPriceAligned(Number.NaN, 125)).toBe(false);
    expect(isMailroomPoPriceAligned(Number.POSITIVE_INFINITY, 125)).toBe(false);
  });
});

describe('mailroom board SLA buckets', () => {
  const today = '2026-12-19';

  it('line-level SLA from promised ship-by', () => {
    const shipBy = addCalendarDays(today, 3);
    expect(shipBySla(shipBy, today)).toBe('ok');
    expect(shipBySla(today, today)).toBe('due_soon');
    expect(shipBySla(addCalendarDays(today, -1), today)).toBe('overdue');
  });

  it('board filters due soon and ship-by range on cards', () => {
    const base = {
      inboundId: 'in1',
      salesOrderId: 'so1',
      soNumber: 'SO-1',
      customerName: 'Acme',
      channel: 'EMAIL',
      externalPoNumber: null,
      receivedAt: '2026-12-01T00:00:00.000Z',
      shipBy: '2026-12-20',
      sla: 'due_soon' as const,
      lines: [
        {
          salesOrderLineId: 'ln1',
          itemName: 'Widget',
          remainingQty: 2,
          unit: 'nos',
          reservedQty: 0,
          shipBy: '2026-12-20',
          sla: 'due_soon' as const,
          mailroomLane: 'OPEN' as const,
          deliveredQty: 0,
          orderedQty: 2,
        },
      ],
      lineCount: 1,
      dispatchedLineQty: 0,
      remainingLineQty: 2,
      fulfillmentPercent: 0,
      hasDelayedLine: false,
    };
    expect(mailroomBoardCardPassesFiltersForTest(base, { dueSoonOnly: true })).toBe(true);
    expect(mailroomBoardCardPassesFiltersForTest(base, { overdueOnly: true })).toBe(false);
    expect(mailroomBoardCardPassesFiltersForTest(base, { shipByFrom: '2026-12-21' })).toBe(false);
    expect(mailroomBoardCardPassesFiltersForTest(base, { shipByTo: '2026-12-20' })).toBe(true);
  });

  it('card SLA is worst of line SLAs', () => {
    const lines = [
      shipBySla(addCalendarDays(today, 5), today),
      shipBySla(today, today),
    ];
    expect(worstSla(lines)).toBe('due_soon');
  });

  it('parses tax invoice table qty from PDF text (not PO remaining)', () => {
    const text = [
      '# Description HSN Qty Unit Rate Taxable',
      '1 Pipe Ringfit · M003606005 (M003606005) 39174000 1 nos ₹70 ₹70.00',
    ].join('\n');
    const textLines = parseDispatchInvoiceLinesFromText(text);
    expect(textLines).toHaveLength(1);
    expect(textLines[0]!.quantity).toBe(1);
    const merged = mergeInvoiceExtractLines(
      [{ description: 'Pipe Ringfit · M003606005', quantity: 10, unit: 'nos' }],
      textLines,
    );
    expect(merged[0]!.quantity).toBe(1);
    const open = [
      {
        salesOrderId: 'so1',
        salesOrderLineId: 'ln-1',
        itemName: 'Pipe Ringfit · M003606005',
        remainingQty: 10,
        unit: 'nos',
        customerId: null,
        customerName: 'A',
        soNumber: 'SO1',
        soStatus: 'CONFIRMED',
        resourceId: 'r1',
        reservedQty: 0,
        deliveredQty: 0,
        rate: 70,
      },
    ] as const;
    const rows = buildDispatchInvoiceMatchRows([...open], merged);
    expect(rows.find((r) => r.salesOrderLineId === 'ln-1')?.suggestedQty).toBe(1);
  });

  it('parses qty when pdf-parse splits the invoice table row across lines', () => {
    const text = [
      '# Description HSN Qty Unit Rate Taxable',
      '1 Pipe Ringfit · M003606005',
      '(M003606005)',
      'Std pkg 48',
      '3917',
      '4000',
      '1 nos n70 n70.00',
    ].join('\n');
    const textLines = parseDispatchInvoiceLinesFromText(text);
    expect(textLines).toHaveLength(1);
    expect(textLines[0]!.quantity).toBe(1);
    const merged = mergeInvoiceExtractLines(
      [{ description: 'Pipe Ringfit', quantity: 10, unit: 'nos' }],
      textLines,
    );
    expect(merged[0]!.quantity).toBe(1);
  });

  it('dispatch invoice rows select only matched packaging lines by default', () => {
    const open = [
      {
        salesOrderId: 'so1',
        salesOrderLineId: 'ln-tmt',
        itemName: 'TMT Bar Fe500 10mm',
        remainingQty: 2000,
        unit: 'kg',
        customerId: null,
        customerName: 'A',
        soNumber: 'SO1',
        soStatus: 'CONFIRMED',
        resourceId: 'r1',
        reservedQty: 0,
        deliveredQty: 0,
        rate: 1,
      },
      {
        salesOrderId: 'so1',
        salesOrderLineId: 'ln-erw',
        itemName: 'MS ERW Pipe 50mm NB',
        remainingQty: 120,
        unit: 'rmt',
        customerId: null,
        customerName: 'A',
        soNumber: 'SO1',
        soStatus: 'CONFIRMED',
        resourceId: 'r2',
        reservedQty: 0,
        deliveredQty: 0,
        rate: 1,
      },
    ] as const;
    const rows = buildDispatchInvoiceMatchRows([...open], [
      { description: 'TMT Bar Fe500 10mm (TMT-10MM)', quantity: 2000, unit: 'kg' },
    ]);
    expect(rows).toHaveLength(2);
    const tmt = rows.find((r) => r.salesOrderLineId === 'ln-tmt');
    const erw = rows.find((r) => r.salesOrderLineId === 'ln-erw');
    expect(tmt?.invoiceMatched).toBe(true);
    expect(erw?.invoiceMatched).toBe(false);
  });

  it('invoice line match prefers packaging SKU tokens in description', () => {
    expect(
      invoiceLineMatchScore('MS ERW Pipe 50mm NB (ERW-50)', 'MS ERW Pipe 50mm NB'),
    ).toBeGreaterThanOrEqual(0.75);
    expect(invoiceLineMatchScore('TMT Bar Fe500 10mm (TMT-10MM)', 'TMT Bar Fe500 10mm')).toBeGreaterThanOrEqual(
      0.75,
    );
  });

  it('incoming preview parses extract lines for mailroom cards', () => {
    const preview = mailroomIncomingPreviewFromExtract({
      customerName: 'Acme',
      externalPoNumber: 'PO-9',
      lines: [{ description: 'Widget A' }, { description: 'Widget B' }, { description: '  ' }],
    });
    expect(preview.customerName).toBe('Acme');
    expect(preview.externalPoNumber).toBe('PO-9');
    expect(preview.lineCount).toBe(3);
    expect(preview.itemPreview).toEqual(['Widget A', 'Widget B']);
  });

  it('omits fully shipped lines from Outstanding-items PO summary cards', () => {
    const inboundRow = {
      id: 'in-1',
      channel: 'UPLOAD',
      receivedAt: new Date('2026-12-15T12:00:00.000Z'),
      extractJson: { externalPoNumber: 'PO-42' },
      salesOrder: {
        id: 'so-1',
        soNumber: 'SO-42',
        customerName: 'Buyer',
        status: 'CONFIRMED',
        expectedDelivery: null,
        lines: [
          {
            id: 'line-done',
            itemName: 'Done item',
            unit: 'NOS',
            quantity: 10,
            deliveredQty: 10,
            rate: 100,
            mailroomLane: 'PARTIAL_DISPATCHED' as const,
            promisedShipBy: null,
            mailroomOpenAt: new Date('2026-12-15T12:00:00.000Z'),
          },
          {
            id: 'line-open',
            itemName: 'Open item',
            unit: 'NOS',
            quantity: 8,
            deliveredQty: 2,
            rate: 100,
            mailroomLane: 'PARTIAL_DISPATCHED' as const,
            promisedShipBy: null,
            mailroomOpenAt: new Date('2026-12-15T12:00:00.000Z'),
          },
        ],
      },
    };
    const openByLineId = new Map([
      [
        'line-done',
        {
          salesOrderLineId: 'line-done',
          salesOrderId: 'so-1',
          remainingQty: 0,
          reservedQty: 0,
          itemName: 'Done item',
        },
      ],
      [
        'line-open',
        {
          salesOrderLineId: 'line-open',
          salesOrderId: 'so-1',
          remainingQty: 6,
          reservedQty: 0,
          itemName: 'Open item',
        },
      ],
    ]);

    const cards = buildMailroomBoardCardsForLaneForTest(
      [inboundRow as never],
      openByLineId as never,
      'PARTIAL_DISPATCHED',
      '2026-12-25',
      3,
      new Map(),
    );
    expect(cards).toHaveLength(1);
    expect(cards[0]!.lines.map((l) => l.salesOrderLineId)).toEqual(['line-open']);
  });

  it('classifies mailroom lanes in bulk after partial dispatch quantities', () => {
    const { classifyMailroomLanesAfterDispatch } = require('../../services/inbound-mailroom.service');
    const r = classifyMailroomLanesAfterDispatch([
      { id: 'a', quantity: 10, deliveredQty: 10 },
      { id: 'b', quantity: 5, deliveredQty: 2 },
      { id: 'c', quantity: 3, deliveredQty: 0 },
    ]);
    expect(r.anyOutstanding).toBe(true);
    expect(r.dispatchedLineIds).toEqual(['a']);
    expect(r.partialLineIds.sort()).toEqual(['b', 'c']);
  });

  it('projects outstanding lines across the whole PO including unselected items', () => {
    const lines = [
      { id: 'pipe-a', quantity: 100, deliveredQty: 0 },
      { id: 'pipe-b', quantity: 50, deliveredQty: 0 },
      { id: 'pipe-c', quantity: 20, deliveredQty: 0 },
    ];
    const dispatch = new Map([
      ['pipe-a', 60],
      ['pipe-c', 20],
    ]);
    expect(projectedOutstandingLineIds(lines, dispatch).sort()).toEqual(['pipe-a', 'pipe-b']);
    const repeat = new Map([['pipe-a', 40]]);
    expect(
      projectedOutstandingLineIds(
        [{ id: 'pipe-a', quantity: 100, deliveredQty: 60 }],
        repeat,
      ),
    ).toEqual([]);
  });

  it('rejects dispatch above remaining PO quantity', () => {
    expect(() =>
      projectedOutstandingLineIds([{ id: 'x', quantity: 10, deliveredQty: 8 }], new Map([['x', 5]])),
    ).toThrow(/outstanding PO quantity/i);
  });

  it('allows OPEN → PACKAGING and rejects OPEN → PARTIAL_DISPATCHED lane patch', () => {
    expect(() => assertMailroomLaneTransition('OPEN', 'PACKAGING')).not.toThrow();
    expect(() => assertMailroomLaneTransition('PACKAGING', 'DISPATCHED')).not.toThrow();
    expect(() => assertMailroomLaneTransition('OPEN', 'PARTIAL_DISPATCHED')).toThrow(/Cannot move/i);
  });

  it('lists OPEN-lane lines on To be dispatched when open-shipment row is missing (WhatsApp)', () => {
    const inboundRow = {
      id: 'in-1',
      channel: 'WHATSAPP',
      receivedAt: new Date('2026-12-26T10:00:00Z'),
      extractJson: { externalPoNumber: 'WA-99' },
      salesOrder: {
        id: 'so-1',
        soNumber: 'SO-WA-1',
        customerName: 'WA Customer',
        status: 'CONFIRMED',
        expectedDelivery: null,
        lines: [
          {
            id: 'line-1',
            itemName: 'Cement bag',
            quantity: 10,
            deliveredQty: 0,
            unit: 'BAG',
            rate: 400,
            mailroomLane: 'OPEN',
            promisedShipBy: null,
          },
        ],
      },
    };
    const cols = buildAllMailroomBoardColumnsForTest(
      [inboundRow as never],
      new Map(),
      '2026-12-26',
      3,
      new Map(),
    );
    expect(cols.openPos).toHaveLength(1);
    expect(cols.openPos[0]!.salesOrderId).toBe('so-1');
    expect(cols.openPos[0]!.lines[0]!.remainingQty).toBe(10);
  });

  it('lists OPEN-lane email POs on To be dispatched when open-shipment row is missing', () => {
    const inboundRow = {
      id: 'in-2',
      channel: 'EMAIL',
      receivedAt: new Date('2026-12-26T11:00:00Z'),
      extractJson: { externalPoNumber: 'EM-1' },
      salesOrder: {
        id: 'so-em',
        soNumber: 'SO-EM-1',
        customerName: 'Email Customer',
        status: 'CONFIRMED',
        expectedDelivery: null,
        lines: [
          {
            id: 'line-em',
            itemName: 'Pipe',
            quantity: 4,
            deliveredQty: 0,
            unit: 'NOS',
            rate: 90,
            mailroomLane: 'OPEN',
            promisedShipBy: null,
          },
        ],
      },
    };
    const cols = buildAllMailroomBoardColumnsForTest(
      [inboundRow as never],
      new Map(),
      '2026-12-26',
      3,
      new Map(),
    );
    expect(cols.openPos).toHaveLength(1);
    expect(cols.openPos[0]!.channel).toBe('EMAIL');
  });

  it('splits partial vs fully dispatched board columns', () => {
    const partial = { mailroomLane: 'PARTIAL_DISPATCHED' as const, deliveredQty: 1 };
    expect(mailroomLineInBoardColumn('PARTIAL_DISPATCHED', partial, 9)).toBe(true);
    expect(mailroomLineInBoardColumn('DISPATCHED', partial, 9)).toBe(true);
    expect(mailroomLineInBoardColumn('PACKAGING', partial, 9)).toBe(false);
    const unpackaged = { mailroomLane: 'PACKAGING' as const, deliveredQty: 0 };
    expect(mailroomLineInBoardColumn('DISPATCHED', unpackaged, 9)).toBe(false);
    const onOutstanding = { mailroomLane: 'PARTIAL_DISPATCHED' as const, deliveredQty: 10 };
    expect(mailroomLineInBoardColumn('DISPATCHED', onOutstanding, 0)).toBe(true);
    expect(mailroomLineInBoardColumn('PARTIAL_DISPATCHED', onOutstanding, 0)).toBe(true);
    const done = { mailroomLane: 'DISPATCHED' as const, deliveredQty: 10 };
    expect(mailroomLineInBoardColumn('DISPATCHED', done, 0)).toBe(true);
    expect(mailroomLineInBoardColumn('PARTIAL_DISPATCHED', done, 0)).toBe(false);
  });

  it('keeps partial outstanding off Packing until returned from Partial Dispatched', () => {
    const stuckPacking = { mailroomLane: 'PACKAGING' as const, deliveredQty: 2 };
    expect(
      mailroomLineInBoardColumn('PACKAGING', stuckPacking, 8, { hasActivePartialHold: true }),
    ).toBe(false);
    expect(
      mailroomLineInBoardColumn('PARTIAL_DISPATCHED', stuckPacking, 8, {
        hasActivePartialHold: true,
      }),
    ).toBe(true);
    const backInPacking = { mailroomLane: 'PACKAGING' as const, deliveredQty: 2 };
    expect(mailroomLineInBoardColumn('PACKAGING', backInPacking, 8)).toBe(true);
    expect(mailroomLineInBoardColumn('PARTIAL_DISPATCHED', backInPacking, 8)).toBe(false);
  });

  it('builds five export sheets for workbook download', () => {
    const board = {
      openPos: [],
      yetToDispatch: [],
      partialDispatched: [],
      dispatched: [],
      needsReview: [],
    } as Parameters<typeof buildMailroomBoardExportSheets>[0];
    const sheets = buildMailroomBoardExportSheets(board, {}, { allStages: true });
    expect(sheets.map((s) => s.sheetName)).toEqual([
      'PO inbox',
      'To be dispatched',
      'Packing',
      'Outstanding items',
      'Dispatched',
    ]);
  });

  it('round-trips mailroom board pagination cursors', () => {
    const receivedAt = new Date('2026-12-20T10:00:00.000Z');
    const id = '11111111-1111-4111-8111-111111111111';
    const raw = formatMailroomBoardCursor(receivedAt, id);
    expect(parseMailroomBoardCursor(raw)).toEqual({ receivedAt, id });
  });

  it('rejects malformed mailroom board cursors', () => {
    expect(() => parseMailroomBoardCursor('not-a-cursor')).toThrow(ApiError);
  });

  it('auto-packaging idle threshold uses default ship-by window', () => {
    const received = parseDateOnlyToDate('2026-12-15');
    const cutoffForToday = parseDateOnlyToDate(addCalendarDays(today, -3));
    expect(received <= cutoffForToday).toBe(true);
    const fresh = parseDateOnlyToDate('2026-12-18');
    expect(fresh <= cutoffForToday).toBe(false);
  });
});