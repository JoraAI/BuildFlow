import {
  mailroomStockShortfallLineUnits,
  splitStockOutBaseAcrossChallanResourceLines,
} from '../../services/mailroom-dispatch-reconciliation.service';

function sumSplit(alloc: Map<string, number>): number {
  return [...alloc.values()].reduce((s, v) => s + v, 0);
}

describe('splitStockOutBaseAcrossChallanResourceLines', () => {
  it('allocates stock once across two identical resource lines in one challan', () => {
    const alloc = splitStockOutBaseAcrossChallanResourceLines(
      [
        { lineKey: 'line-a', dispatchQty: 6, unitFactor: 1 },
        { lineKey: 'line-b', dispatchQty: 4, unitFactor: 1 },
      ],
      8,
    );
    expect(alloc.get('line-a')).toBe(6);
    expect(alloc.get('line-b')).toBe(2);
    expect(sumSplit(alloc)).toBe(8);
  });

  it('each challan split is independent (same resource across challans)', () => {
    const lines = [{ lineKey: 'l1', dispatchQty: 5, unitFactor: 1 }];
    const dc1 = splitStockOutBaseAcrossChallanResourceLines(lines, 5);
    const dc2 = splitStockOutBaseAcrossChallanResourceLines(lines, 3);
    expect(dc1.get('l1')).toBe(5);
    expect(dc2.get('l1')).toBe(3);
  });

  it('handles partial stock OUT with sequential fill', () => {
    const alloc = splitStockOutBaseAcrossChallanResourceLines(
      [
        { lineKey: 'first', dispatchQty: 10, unitFactor: 1 },
        { lineKey: 'second', dispatchQty: 10, unitFactor: 1 },
      ],
      7,
    );
    expect(alloc.get('first')).toBe(7);
    expect(alloc.get('second')).toBe(0);
    expect(sumSplit(alloc)).toBe(7);
  });

  it('handles zero stock OUT', () => {
    const alloc = splitStockOutBaseAcrossChallanResourceLines(
      [{ lineKey: 'x', dispatchQty: 12, unitFactor: 1 }],
      0,
    );
    expect(alloc.get('x')).toBe(0);
    expect(sumSplit(alloc)).toBe(0);
  });

  it('converts dispatch need to base via pack factor before splitting', () => {
    const alloc = splitStockOutBaseAcrossChallanResourceLines(
      [
        { lineKey: 'case', dispatchQty: 2, unitFactor: 10 },
        { lineKey: 'pc', dispatchQty: 5, unitFactor: 1 },
      ],
      15,
    );
    expect(alloc.get('case')).toBe(15);
    expect(alloc.get('pc')).toBe(0);
  });

  it('batch-tracked lines still split aggregate OUT by line key order', () => {
    const alloc = splitStockOutBaseAcrossChallanResourceLines(
      [
        { lineKey: 'batch-line-2', dispatchQty: 3, unitFactor: 1 },
        { lineKey: 'batch-line-1', dispatchQty: 3, unitFactor: 1 },
      ],
      4,
    );
    expect(alloc.get('batch-line-1')).toBe(3);
    expect(alloc.get('batch-line-2')).toBe(1);
    expect(sumSplit(alloc)).toBe(4);
  });
});

describe('mailroomStockShortfallLineUnits', () => {
  it('reports no shortage when stock-out covers dispatch qty', () => {
    const r = mailroomStockShortfallLineUnits(10, 10, 1);
    expect(r.stockOutQty).toBe(10);
    expect(r.shortageQty).toBe(0);
  });

  it('converts base stock-out back to line units with pack factor', () => {
    const r = mailroomStockShortfallLineUnits(5, 50, 10);
    expect(r.stockOutQty).toBe(5);
    expect(r.shortageQty).toBe(0);
  });

  it('flags warehouse shortfall when dispatch exceeds stock-out', () => {
    const r = mailroomStockShortfallLineUnits(10, 4, 1);
    expect(r.stockOutQty).toBe(4);
    expect(r.shortageQty).toBe(6);
  });
});