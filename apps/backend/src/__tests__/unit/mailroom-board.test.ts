import {
  addCalendarDays,
  confirmMailroomDispatchSchema,
  parseDateOnlyToDate,
  shipBySla,
  worstSla,
} from '@buildflow/shared';
import {
  buildDispatchInvoiceMatchRows,
  invoiceLineMatchScore,
  mailroomIncomingPreviewFromExtract,
  mergeInvoiceExtractLines,
  mailroomLineInBoardColumn,
  mailroomBoardCardPassesFiltersForTest,
  parseDispatchInvoiceLinesFromText,
  isMailroomPoPriceAligned,
} from '../../services/inbound-mailroom.service';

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

  it('auto-packaging idle threshold uses default ship-by window', () => {
    const received = parseDateOnlyToDate('2026-12-15');
    const cutoffForToday = parseDateOnlyToDate(addCalendarDays(today, -3));
    expect(received <= cutoffForToday).toBe(true);
    const fresh = parseDateOnlyToDate('2026-12-18');
    expect(fresh <= cutoffForToday).toBe(false);
  });
});